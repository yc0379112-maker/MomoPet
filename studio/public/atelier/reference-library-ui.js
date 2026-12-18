// reference-library-ui.js — 参考图库界面与交互

const ReferenceLibraryUI = (() => {
  let categories = [];
  let previewUrls = [];
  let onUse = null;
  let notify = () => {};
  let initialized = false;

  const $ = (selector) => document.querySelector(selector);

  function askConfirm(opts) {
    if (window.UI && window.UI.confirm) return window.UI.confirm(opts);
    return Promise.resolve(window.confirm((opts && opts.message) || ""));
  }

  function revokePreviewUrls() {
    previewUrls.forEach((url) => URL.revokeObjectURL(url));
    previewUrls = [];
  }

  function showInlineError(error) {
    revokePreviewUrls();
    const list = $("#ref-library-list");
    list.replaceChildren();
    const message = document.createElement("div");
    message.className = "ref-library-error";
    message.setAttribute("role", "status");
    message.textContent = `参考图库不可用：${error.message || error}`;
    list.appendChild(message);
    notify(message.textContent, "error");
  }

  function categoryName(id) {
    return categories.find((category) => category.id === id)?.name || "未分类";
  }

  function buildCategoryOptions(selectedId) {
    const fragment = document.createDocumentFragment();
    const uncategorized = new Option("未分类", "uncategorized");
    uncategorized.selected = !selectedId;
    fragment.appendChild(uncategorized);
    categories.forEach((category) => {
      const option = new Option(category.name, category.id);
      option.selected = selectedId === category.id;
      fragment.appendChild(option);
    });
    return fragment;
  }

  function renderFilter() {
    const select = $("#ref-library-filter");
    const previous = select.value || "all";
    select.replaceChildren(new Option("全部分类", "all"), new Option("未分类", "uncategorized"));
    categories.forEach((category) => select.add(new Option(category.name, category.id)));
    select.value = [...select.options].some((option) => option.value === previous) ? previous : "all";
  }

  function renderCategoryManager() {
    const list = $("#ref-category-list");
    list.replaceChildren();
    if (!categories.length) {
      const empty = document.createElement("div");
      empty.className = "ref-category-empty";
      empty.textContent = "还没有自定义分类。新建后即可给图片归类。";
      list.appendChild(empty);
      return;
    }

    categories.forEach((category) => {
      const row = document.createElement("div");
      row.className = "ref-category-row";

      const input = document.createElement("input");
      input.type = "text";
      input.maxLength = 30;
      input.value = category.name;
      input.setAttribute("aria-label", `重命名分类 ${category.name}`);

      const save = document.createElement("button");
      save.type = "button";
      save.className = "btn btn-line btn-sm";
      save.textContent = "保存";
      save.onclick = async () => {
        try {
          await ReferenceLibrary.renameCategory(category.id, input.value);
          notify("分类名称已保存", "ok");
          await refreshAll();
        } catch (error) {
          notify(error.message, "error");
          input.focus();
        }
      };

      const remove = document.createElement("button");
      remove.type = "button";
      remove.className = "btn btn-line btn-sm ref-library-delete";
      remove.textContent = "删除";
      remove.onclick = async () => {
        if (!await askConfirm({ title: "删除分类", message: `删除分类“${category.name}”？分类内图片会移到“未分类”。`, danger: true, confirmText: "删除" })) return;
        try {
          await ReferenceLibrary.deleteCategory(category.id);
          notify("分类已删除，图片已移到未分类", "ok");
          await refreshAll();
        } catch (error) {
          notify(error.message, "error");
        }
      };

      row.append(input, save, remove);
      list.appendChild(row);
    });
  }

  async function renderGallery() {
    const list = $("#ref-library-list");
    const filter = $("#ref-library-filter").value || "all";
    revokePreviewUrls();
    list.replaceChildren();

    const images = await ReferenceLibrary.listImages(filter);
    if (!images.length) {
      const empty = document.createElement("div");
      empty.className = "ref-library-empty";
      empty.textContent = filter === "all"
        ? "图库还是空的。点击“上传到图库”，参考图会保存在当前项目的本地磁盘。"
        : `“${filter === "uncategorized" ? "未分类" : categoryName(filter)}”中还没有图片。`;
      list.appendChild(empty);
      return;
    }

    images.forEach((record) => {
      const card = document.createElement("article");
      card.className = "ref-library-card";

      const preview = document.createElement("button");
      preview.type = "button";
      preview.className = "ref-library-preview";
      preview.title = "点击加入上方生图参考图";
      preview.setAttribute("aria-label", `使用参考图 ${record.name}`);
      preview.onclick = async () => {
        try {
          await onUse?.(record);
        } catch (error) {
          notify(error.message || String(error), "error");
        }
      };

      const image = document.createElement("img");
      const previewUrl = URL.createObjectURL(record.blob);
      previewUrls.push(previewUrl);
      image.src = previewUrl;
      image.alt = record.name;
      image.loading = "lazy";
      const useHint = document.createElement("span");
      useHint.className = "ref-library-use";
      useHint.textContent = "加入生图参考";
      preview.append(image, useHint);

      const meta = document.createElement("div");
      meta.className = "ref-library-meta";
      const name = document.createElement("div");
      name.className = "ref-library-name";
      name.title = record.name;
      name.textContent = record.name;

      const actions = document.createElement("div");
      actions.className = "ref-library-card-actions";
      const categorySelect = document.createElement("select");
      categorySelect.title = "修改分类";
      categorySelect.setAttribute("aria-label", `修改 ${record.name} 的分类`);
      categorySelect.appendChild(buildCategoryOptions(record.categoryId));
      categorySelect.value = record.categoryId || "uncategorized";
      categorySelect.onchange = async () => {
        try {
          await ReferenceLibrary.moveImage(record.id, categorySelect.value);
          notify(`已移到“${categorySelect.options[categorySelect.selectedIndex].text}”`, "ok");
          await renderGallery();
        } catch (error) {
          notify(error.message, "error");
          categorySelect.value = record.categoryId || "uncategorized";
        }
      };

      const remove = document.createElement("button");
      remove.type = "button";
      remove.className = "btn btn-line btn-sm ref-library-delete";
      remove.textContent = "删除";
      remove.title = "从本地图库删除";
      remove.onclick = async () => {
        if (!confirm(`从参考图库删除“${record.name}”？`)) return;
        try {
          await ReferenceLibrary.deleteImage(record.id);
          notify("参考图已删除", "ok");
          await renderGallery();
        } catch (error) {
          notify(error.message, "error");
        }
      };

      actions.append(categorySelect, remove);
      meta.append(name, actions);
      card.append(preview, meta);
      list.appendChild(card);
    });
  }

  async function refreshAll() {
    categories = await ReferenceLibrary.listCategories();
    renderFilter();
    renderCategoryManager();
    await renderGallery();
  }

  async function uploadSelectedImages(files) {
    if (!files?.length) return;
    const filter = $("#ref-library-filter").value;
    const categoryId = filter !== "all" && filter !== "uncategorized" ? filter : null;
    try {
      const records = await ReferenceLibrary.addImages(files, categoryId);
      notify(`已保存 ${records.length} 张参考图${categoryId ? `到“${categoryName(categoryId)}”` : ""}`, "ok");
      await renderGallery();
      if (window.AssetBridge && records.length) {
        try {
          await window.AssetBridge.confirmFiles(records.map((record) => record.blob), {
            source: "jielan",
            origin: "reference",
            date: new Date().toISOString().slice(0, 10),
            product: categoryId ? categoryName(categoryId) : "未分类",
            position: `参考图库 · ${categoryId ? categoryName(categoryId) : "未分类"}`,
            title: "把本次上传的参考图加入素材库？",
          });
        } catch (_) {}
      }
    } catch (error) {
      notify(error.name === "QuotaExceededError" ? "浏览器存储空间不足，请删除部分参考图后重试" : error.message, "error");
    }
  }

  async function addCategory() {
    const input = $("#inp-new-ref-category");
    try {
      await ReferenceLibrary.createCategory(input.value);
      input.value = "";
      notify("分类已创建", "ok");
      await refreshAll();
      input.focus();
    } catch (error) {
      notify(error.message, "error");
      input.focus();
    }
  }

  function bind() {
    $("#btn-upload-library").onclick = () => $("#inp-library-images").click();
    $("#inp-library-images").onchange = async (event) => {
      await uploadSelectedImages(event.target.files);
      event.target.value = "";
    };
    $("#ref-library-filter").onchange = () => renderGallery().catch(showInlineError);
    $("#btn-manage-ref-categories").onclick = () => {
      renderCategoryManager();
      $("#modal-ref-categories").hidden = false;
      $("#inp-new-ref-category").focus();
    };
    $("#btn-close-ref-categories").onclick = () => $("#modal-ref-categories").hidden = true;
    $("#modal-ref-categories").onclick = (event) => {
      if (event.target === $("#modal-ref-categories")) $("#modal-ref-categories").hidden = true;
    };
    $("#btn-add-ref-category").onclick = addCategory;
    $("#inp-new-ref-category").addEventListener("keydown", (event) => {
      if (event.key === "Enter") {
        event.preventDefault();
        addCategory();
      }
    });
    window.addEventListener("beforeunload", revokePreviewUrls);
  }

  async function init(options = {}) {
    if (initialized) return;
    initialized = true;
    onUse = options.onUse;
    notify = options.toast || window.__toast || (() => {});
    bind();
    try {
      await ReferenceLibrary.open();
      await refreshAll();
    } catch (error) {
      showInlineError(error);
    }
  }

  return { init, refresh: refreshAll };
})();

window.ReferenceLibraryUI = ReferenceLibraryUI;
