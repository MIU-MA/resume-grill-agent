(() => {
  "use strict";

  const root = document.documentElement;
  const byId = (id) => document.getElementById(id);
  const all = (selector) => Array.from(document.querySelectorAll(selector));

  // 主题与窄屏导航共用顶栏，同一时间只展开一个菜单。
  const picker = document.querySelector(".theme-picker");
  const menu = byId("menu-btn");
  const nav = byId("navigation");
  const compact = matchMedia("(max-width: 1079px)");

  function setMenu(open) {
    menu.setAttribute("aria-expanded", String(open));
    menu.setAttribute("aria-label", open ? "关闭导航" : "打开导航");
    if (open) picker.open = false;
  }

  menu.addEventListener("click", () => setMenu(menu.getAttribute("aria-expanded") !== "true"));
  nav.addEventListener("click", () => setMenu(false));
  compact.addEventListener("change", () => setMenu(false));
  picker.addEventListener("toggle", () => {
    if (picker.open) setMenu(false);
  });
  function closeOutside(event) {
    if (!picker.contains(event.target)) picker.open = false;
    if (!nav.contains(event.target) && !menu.contains(event.target)) setMenu(false);
  }
  document.addEventListener("click", closeOutside);
  document.addEventListener("focusin", closeOutside);
  document.addEventListener("keydown", (event) => {
    if (event.key !== "Escape") return;
    if (picker.open) {
      picker.open = false;
      byId("theme-btn").focus();
    } else if (menu.getAttribute("aria-expanded") === "true") {
      setMenu(false);
      menu.focus();
    }
  });

  const modes = all(".theme-options button");
  function applyTheme(mode) {
    if (mode === "system") delete root.dataset.theme;
    else root.dataset.theme = mode;
    for (const button of modes) {
      const selected = button.dataset.mode === mode;
      button.setAttribute("aria-pressed", String(selected));
      if (selected) {
        const label = "主题设置，当前" + button.textContent.trim();
        byId("theme-btn").setAttribute("aria-label", label);
        byId("theme-btn").title = label;
        byId("theme-icon").setAttribute("href", button.querySelector("use").getAttribute("href"));
      }
    }
  }
  applyTheme(root.dataset.theme || "system");
  for (const button of modes) {
    button.addEventListener("click", () => {
      const mode = button.dataset.mode;
      applyTheme(mode);
      picker.open = false;
      byId("theme-btn").focus();
      try {
        if (mode === "system") localStorage.removeItem("rg-theme-mode");
        else localStorage.setItem("rg-theme-mode", mode);
      } catch { /* 禁用存储时仍允许本页切换。 */ }
    });
  }

  // 选项卡共用一套键盘和焦点规则。无脚本时保留全部截图和安装说明。
  function selectTab(tab) {
    for (const item of tab.parentElement.children) {
      const active = item === tab;
      item.setAttribute("aria-selected", String(active));
      item.tabIndex = active ? 0 : -1;
      byId(item.getAttribute("aria-controls")).hidden = !active;
    }
  }
  for (const group of all('[role="tablist"]')) {
    const tabs = Array.from(group.children);
    selectTab(group.querySelector('[aria-selected="true"]'));
    tabs.forEach((tab, index) => {
      tab.addEventListener("click", () => selectTab(tab));
      tab.addEventListener("keydown", (event) => {
        const last = tabs.length - 1;
        const positions = {
          ArrowRight: index === last ? 0 : index + 1,
          ArrowLeft: index === 0 ? last : index - 1,
          Home: 0, End: last,
        };
        const next = tabs[positions[event.key]];
        if (!next) return;
        event.preventDefault();
        selectTab(next);
        next.focus();
      });
    });
  }
  function openInstallGuide(tab) {
    selectTab(tab);
    tab.focus({ preventScroll: true });
    byId("install").scrollIntoView();
  }
  for (const link of all('a[href="#install"], a[data-install]')) {
    link.addEventListener("click", (event) => {
      if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
      if (link.dataset.install) {
        event.preventDefault();
        openInstallGuide(byId("install-" + link.dataset.install));
      } else selectTab(byId("install-dsh"));
    });
  }

  const anchors = all('.site-nav a[href^="#"]');
  const sections = anchors.map((link) => byId(link.hash.slice(1)));
  let marked = -1;
  function markSection() {
    const marker = Math.min(180, innerHeight / 3);
    const current = sections.findIndex((section) => {
      const { top, bottom } = section.getBoundingClientRect();
      return top <= marker && bottom > marker;
    });
    if (current === marked) return;
    marked = current;
    anchors.forEach((link, index) => {
      if (index === current) link.setAttribute("aria-current", "location");
      else link.removeAttribute("aria-current");
    });
  }
  window.addEventListener("scroll", markSection, { passive: true });
  window.addEventListener("resize", markSection);

  // 浏览器不能打开模态框时，原图链接仍可用。
  const dialog = byId("lightbox");
  const shots = all(".shot-button, .detail-shot");
  let opener;
  const view = dialog.querySelector(".lightbox-view");
  const picture = byId("lightbox-img");
  const feedback = view.querySelector(".shot-feedback");
  const message = byId("shot-message");
  const retry = byId("retry-shot");
  const size = byId("toggle-size");
  const less = byId("zoom-out");
  const more = byId("zoom-in");
  let current = 0;
  let shotRequest = 0;
  let scale = 1;
  let fit = 1;

  // 只改变浏览器内的显示尺寸。放大时保留中心位置，或直接对准点击处。
  function zoom(next, x = view.clientWidth / 2, y = view.clientHeight / 2) {
    const link = shots[current];
    const image = link.querySelector("img");
    const width = Number(image?.getAttribute("width") || link.dataset.width);
    const height = Number(image?.getAttribute("height") || link.dataset.height);
    const bounds = view.getBoundingClientRect();
    const start = picture.getBoundingClientRect();
    const focusX = (x + bounds.left - start.left) / scale;
    const focusY = (y + bounds.top - start.top) / scale;
    fit = Math.min(bounds.width / width, bounds.height / height, 1);
    scale = Math.min(2, Math.max(fit, next));
    picture.style.width = width * scale + "px";
    picture.style.aspectRatio = width + " / " + height;
    view.classList.toggle("full-size", scale > fit);
    size.textContent = scale > fit ? "适应窗口" : fit < 1 ? "查看原图" : "放大查看";
    size.title = "当前缩放 " + Math.round(scale * 100) + "%";
    less.disabled = scale <= fit;
    more.disabled = scale >= 2;
    view.scrollTo(focusX * scale - view.clientWidth / 2, focusY * scale - view.clientHeight / 2);
  }
  async function showShot(index) {
    const request = ++shotRequest;
    current = (index + shots.length) % shots.length;
    const link = shots[current];
    const image = link.querySelector("img");
    if (opener.closest("#screens")) selectTab(byId(link.closest("figure").getAttribute("aria-labelledby")));
    byId("lightbox-title").textContent = link.dataset.title;
    byId("shot-number").textContent = (current + 1) + " / " + shots.length;
    // 浏览器在新图加载时可能沿用上一帧。等本次选中的图片解码完再显示和缩放。
    picture.hidden = true;
    size.disabled = less.disabled = more.disabled = true;
    retry.hidden = true;
    feedback.hidden = false;
    message.textContent = "正在加载截图…";
    picture.alt = image?.alt || link.dataset.title;
    picture.src = link.href;
    if (!dialog.open) dialog.showModal();
    try {
      await picture.decode();
    } catch {
      if (request !== shotRequest || !dialog.open) return;
      message.textContent = "截图加载失败，可以重试或切换到其他截图。";
      retry.hidden = false;
      return;
    }
    if (request !== shotRequest || !dialog.open) return;
    feedback.hidden = true;
    picture.hidden = false;
    size.disabled = false;
    // 窄屏以原始大小定位到工作区，仍可滑动回左侧的 DSH 导航栏。
    const narrow = matchMedia("(max-width: 700px)").matches;
    zoom(narrow ? 1 : 0);
    view.scrollTo(narrow ? Number(link.dataset.startX || 0) : 0, 0);
  }
  for (const link of [...shots, ...all(".hero-capture, .feature-grid a")]) {
    const index = shots.findIndex((shot) => shot.getAttribute("href") === link.getAttribute("href"));
    if (index < 0) continue;
    link.setAttribute("aria-haspopup", "dialog");
    link.addEventListener("click", (event) => {
      if (!dialog.showModal || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
      event.preventDefault();
      opener = link;
      showShot(index);
    });
  }
  byId("lightbox-close").addEventListener("click", () => dialog.close());
  retry.addEventListener("click", () => {
    byId("lightbox-close").focus();
    showShot(current);
  });
  dialog.addEventListener("click", (event) => {
    if (event.target === dialog) dialog.close();
  });
  dialog.addEventListener("close", () => {
    if (dialog.open) return;
    shotRequest++;
    const target = opener?.getClientRects().length ? opener : shots[current];
    target.focus({ preventScroll: true });
    opener = null;
  });
  byId("prev-shot").addEventListener("click", () => showShot(current - 1));
  byId("next-shot").addEventListener("click", () => showShot(current + 1));
  dialog.addEventListener("keydown", (event) => {
    if (event.target === view && !picture.hidden && scale > fit) return;
    if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
      event.preventDefault();
      showShot(current + (event.key === "ArrowLeft" ? -1 : 1));
    }
  });
  function toggleZoom(x, y) {
    zoom(scale > fit ? 0 : fit < 1 ? 1 : 1.5, x, y);
  }
  less.addEventListener("click", () => zoom(scale / 1.35));
  more.addEventListener("click", () => zoom(scale * 1.35));
  size.addEventListener("click", () => toggleZoom());
  picture.addEventListener("click", (event) => {
    const bounds = view.getBoundingClientRect();
    toggleZoom(event.clientX - bounds.left, event.clientY - bounds.top);
  });
  window.addEventListener("resize", () => {
    if (dialog.open && !picture.hidden) zoom(scale === fit ? 0 : scale);
  });

  let toastTimer;
  function notify(message, duration) {
    const toast = byId("copy-toast");
    clearTimeout(toastTimer);
    toast.textContent = message;
    toast.hidden = false;
    toastTimer = setTimeout(() => { toast.hidden = true; }, duration);
  }
  async function copyCode(pre) {
    try {
      await navigator.clipboard.writeText(pre.textContent);
      return true;
    } catch {
      // file://、非安全上下文或被拒绝时，保留原文选区供手动复制。
      const selection = window.getSelection();
      const range = document.createRange();
      range.selectNodeContents(pre);
      selection.removeAllRanges();
      selection.addRange(range);
      try {
        if (!document.execCommand("copy")) return false;
        selection.removeAllRanges();
        return true;
      } catch {
        return false;
      }
    }
  }
  for (const button of all(".copy-trigger")) {
    const target = byId(button.dataset.target);
    button.addEventListener("click", async () => {
      if (await copyCode(target)) notify("已复制到剪贴板", 2000);
      else notify("浏览器未允许复制，请手动复制已选中的内容。", 5500);
    });
  }

  root.classList.add("js");
  function followGuideHash() {
    const pane = byId(location.hash.slice(1));
    if (pane?.matches(".inst-body")) openInstallGuide(byId(pane.getAttribute("aria-labelledby")));
  }
  window.addEventListener("hashchange", followGuideHash);
  followGuideHash();
  markSection();
})();
