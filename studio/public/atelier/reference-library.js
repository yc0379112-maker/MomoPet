// reference-library.js — 项目本地参考图库（磁盘持久化 + 旧 IndexedDB 自动迁移）

const ReferenceLibrary = (() => {
  const API_ROOT = "/reference-library";
  const LEGACY_DB_NAME = "blue-ground-reference-library";
  const LEGACY_IMAGE_STORE = "images";
  const LEGACY_CATEGORY_STORE = "categories";
  const MIGRATION_KEY = "bgx.referenceLibrary.diskMigrated.v1";
  let openPromise = null;

  async function api(path, options = {}) {
    let response;
    try {
      response = await fetch(`${API_ROOT}${path}`, {
        cache: "no-store",
        ...options,
        headers: options.body ? { "Content-Type": "application/json", ...(options.headers || {}) } : options.headers,
      });
    } catch (error) {
      // 网络层失败：file:// 直开页面或本地服务未启动/被关闭
      const hint = location.protocol === "file:"
        ? "参考图库需要本地服务支持。请关闭当前页面，改用桌面上的“蓝底工坊”快捷方式打开（http://127.0.0.1:8765），它会自动启动本地服务。"
        : "无法连接本地服务。请重新运行“蓝底工坊”启动脚本（或刷新页面，若刚才正在启动服务），再试一次。";
      throw new Error(hint);
    }
    const text = await response.text();
    let body = null;
    try { body = text ? JSON.parse(text) : null; } catch (_) {}
    if (!response.ok) throw new Error(body?.error || text || `参考图库请求失败（HTTP ${response.status}）`);
    return body;
  }

  function blobToDataUrl(blob) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.onerror = () => reject(reader.error || new Error("无法读取参考图"));
      reader.readAsDataURL(blob);
    });
  }

  async function fetchBlob(record) {
    if (record.blob) return record;
    const response = await fetch(record.url, { cache: "no-store" });
    if (!response.ok) throw new Error(`无法读取参考图“${record.name}”`);
    return { ...record, blob: await response.blob() };
  }

  function legacyRequest(request) {
    return new Promise((resolve, reject) => {
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error || new Error("旧图库读取失败"));
    });
  }

  async function readLegacySnapshot() {
    if (!window.indexedDB || typeof indexedDB.databases !== "function") return { categories: [], images: [] };
    const databases = await indexedDB.databases();
    if (!databases.some((item) => item.name === LEGACY_DB_NAME)) return { categories: [], images: [] };
    const db = await new Promise((resolve, reject) => {
      const request = indexedDB.open(LEGACY_DB_NAME, 1);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error || new Error("旧图库打开失败"));
    });
    try {
      if (!db.objectStoreNames.contains(LEGACY_IMAGE_STORE)) return { categories: [], images: [] };
      const stores = [LEGACY_IMAGE_STORE];
      if (db.objectStoreNames.contains(LEGACY_CATEGORY_STORE)) stores.push(LEGACY_CATEGORY_STORE);
      const tx = db.transaction(stores, "readonly");
      const images = await legacyRequest(tx.objectStore(LEGACY_IMAGE_STORE).getAll());
      const categories = stores.includes(LEGACY_CATEGORY_STORE)
        ? await legacyRequest(tx.objectStore(LEGACY_CATEGORY_STORE).getAll())
        : [];
      return { categories, images };
    } finally {
      db.close();
    }
  }

  async function migrateLegacy() {
    if (localStorage.getItem(MIGRATION_KEY) === "done") return;
    const legacy = await readLegacySnapshot();
    if (!legacy.categories.length && !legacy.images.length) {
      localStorage.setItem(MIGRATION_KEY, "done");
      return;
    }
    const serverState = await api("/state");
    const categoryMap = new Map();
    for (const category of legacy.categories) {
      const existing = serverState.categories.find((item) => item.id === category.id || item.name === category.name);
      if (existing) {
        categoryMap.set(category.id, existing.id);
        continue;
      }
      const created = await api("/categories", {
        method: "POST",
        body: JSON.stringify({ id: category.id, name: category.name, createdAt: category.createdAt }),
      });
      categoryMap.set(category.id, created.id);
      serverState.categories.push(created);
    }
    const existingIds = new Set(serverState.images.map((item) => item.id));
    for (const image of legacy.images) {
      if (existingIds.has(image.id) || !image.blob) continue;
      await api("/images", {
        method: "POST",
        body: JSON.stringify({
          id: image.id,
          name: image.name,
          type: image.type || image.blob.type || "image/png",
          categoryId: categoryMap.get(image.categoryId) || null,
          createdAt: image.createdAt,
          updatedAt: image.updatedAt,
          dataBase64: await blobToDataUrl(image.blob),
        }),
      });
    }
    localStorage.setItem(MIGRATION_KEY, "done");
  }

  async function open() {
    if (!openPromise) {
      openPromise = (async () => {
        await api("/state");
        try { await migrateLegacy(); }
        catch (error) { console.warn("旧参考图库自动迁移未完成：", error); }
        return true;
      })().catch((error) => {
        openPromise = null;
        throw error;
      });
    }
    return openPromise;
  }

  async function state() {
    await open();
    return api("/state");
  }

  async function listCategories() {
    const data = await state();
    return data.categories.sort((a, b) => a.name.localeCompare(b.name, "zh-CN"));
  }

  async function createCategory(name) {
    return api("/categories", { method: "POST", body: JSON.stringify({ name }) });
  }

  async function renameCategory(id, name) {
    return api(`/categories/${encodeURIComponent(id)}`, { method: "PATCH", body: JSON.stringify({ name }) });
  }

  async function deleteCategory(id) {
    return api(`/categories/${encodeURIComponent(id)}`, { method: "DELETE" });
  }

  async function listImages(categoryId = "all") {
    const data = await state();
    const selected = data.images
      .filter((record) => categoryId === "all" || (categoryId === "uncategorized" ? !record.categoryId : record.categoryId === categoryId))
      .sort((a, b) => b.createdAt - a.createdAt);
    return Promise.all(selected.map(fetchBlob));
  }

  async function addImages(files, categoryId = null) {
    const images = [...files].filter((file) => file?.type?.startsWith("image/"));
    if (!images.length) throw new Error("请选择图片文件");
    const records = [];
    for (const file of images) {
      const record = await api("/images", {
        method: "POST",
        body: JSON.stringify({
          name: file.name,
          type: file.type || "image/png",
          categoryId: categoryId && categoryId !== "uncategorized" ? categoryId : null,
          dataBase64: await blobToDataUrl(file),
        }),
      });
      records.push({ ...record, blob: file });
    }
    return records;
  }

  async function getImage(id) {
    const data = await state();
    const record = data.images.find((item) => item.id === id);
    return record ? fetchBlob(record) : null;
  }

  async function moveImage(id, categoryId) {
    return api(`/images/${encodeURIComponent(id)}`, {
      method: "PATCH",
      body: JSON.stringify({ categoryId: categoryId && categoryId !== "uncategorized" ? categoryId : null }),
    });
  }

  async function deleteImage(id) {
    return api(`/images/${encodeURIComponent(id)}`, { method: "DELETE" });
  }

  function toFile(record) {
    if (!record?.blob) throw new Error("参考图文件尚未加载");
    return new File([record.blob], record.name, {
      type: record.type || record.blob.type || "image/png",
      lastModified: record.updatedAt || record.createdAt || Date.now(),
    });
  }

  return {
    open, listCategories, createCategory, renameCategory, deleteCategory,
    listImages, addImages, getImage, moveImage, deleteImage, toFile,
    __version: "v2-project-disk",
  };
})();

window.ReferenceLibrary = ReferenceLibrary;
