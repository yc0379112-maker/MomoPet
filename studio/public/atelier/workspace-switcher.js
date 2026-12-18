// 顶层功能切换：桌面左侧导航，窄屏顶部横向导航。
(() => {
  const STORAGE_KEY = "bgx.activeWorkspace";
  const tabs = [...document.querySelectorAll(".workspace-tab")];
  const views = [...document.querySelectorAll("[data-workspace-view]")];
  const names = new Set(tabs.map((tab) => tab.dataset.workspace));

  function activate(name, { remember = true, focus = false } = {}) {
    const next = names.has(name) ? name : "generate";
    tabs.forEach((tab) => {
      const active = tab.dataset.workspace === next;
      tab.classList.toggle("is-active", active);
      tab.setAttribute("aria-selected", String(active));
      tab.tabIndex = active ? 0 : -1;
      if (active && focus) tab.focus({ preventScroll: true });
    });
    views.forEach((view) => { view.hidden = view.dataset.workspaceView !== next; });
    if (remember) localStorage.setItem(STORAGE_KEY, next);
    document.querySelector(".workspace-content")?.scrollTo({ top: 0, behavior: "auto" });
    window.scrollTo({ top: 0, behavior: "auto" });
    window.dispatchEvent(new CustomEvent("workspacechange", { detail: { workspace: next } }));
  }

  tabs.forEach((tab, index) => {
    tab.addEventListener("click", () => activate(tab.dataset.workspace));
    tab.addEventListener("keydown", (event) => {
      if (!["ArrowDown", "ArrowUp", "ArrowRight", "ArrowLeft", "Home", "End"].includes(event.key)) return;
      event.preventDefault();
      let nextIndex = index;
      if (event.key === "Home") nextIndex = 0;
      else if (event.key === "End") nextIndex = tabs.length - 1;
      else if (["ArrowDown", "ArrowRight"].includes(event.key)) nextIndex = (index + 1) % tabs.length;
      else nextIndex = (index - 1 + tabs.length) % tabs.length;
      activate(tabs[nextIndex].dataset.workspace, { focus: true });
    });
  });

  window.WorkspaceSwitcher = { activate };
  activate(localStorage.getItem(STORAGE_KEY) || "generate", { remember: false });
})();
