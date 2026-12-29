// Optional, offline browser check for the static site. No DSH, server or real clipboard.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import { chromium } from "playwright-core";

const { version } = JSON.parse(await readFile(new URL("../../package.json", import.meta.url), "utf8"));
const url = (process.argv[2] ? pathToFileURL(process.argv[2]) : new URL("../../website/index.html", import.meta.url)).href;
const widths = [320, 360, 390, 430, 520, 680, 700, 701, 768, 900, 901, 981, 1024, 1079, 1080, 1161, 1280, 1440, 1920];
const browser = await chromium.launch({ channel: process.env.RESUME_TEST_BROWSER, headless: true });
const errors = [];

async function open(options = {}, fragment = "") {
  const page = await browser.newPage({ reducedMotion: "reduce", offline: true, ...options });
  page.setDefaultTimeout(5000);
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("requestfailed", (request) => errors.push(request.failure()?.errorText + " " + request.url()));
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "clipboard", { value: {
      async writeText(text) { window.lastCopy = text; },
    } });
    document.execCommand = () => false;
  });
  await page.goto(url + fragment);
  return page;
}

async function checkLayout(page) {
  for (const width of widths) {
    await page.setViewportSize({ width, height: 800 });
    const issues = await page.evaluate(() => {
      const problems = [];
      if (document.documentElement.scrollWidth > innerWidth) problems.push("页面横向溢出");
      const header = document.querySelector("header");
      if (header.offsetHeight > 70) problems.push("顶栏换行");
      if (!document.querySelector(".site-nav").offsetWidth && !document.querySelector("#menu-btn").offsetWidth)
        problems.push("导航无入口");
      for (const el of document.querySelectorAll("button, pre, .hero-capture, .brand-link, .header-inner")) {
        if (el.clientWidth && el.scrollWidth > el.clientWidth + 1) problems.push(el.textContent.trim());
      }
      return problems;
    });
    assert.deepEqual(issues, [], "宽度 " + width + "px");
  }
}

async function checkPreview(page, width) {
  await page.setViewportSize({ width, height: 760 });
  await page.click("#tab-overview");
  await page.click(".shot-button:visible");
  const picture = page.locator("#lightbox-img");
  await picture.waitFor();
  assert.equal(await page.evaluate(() => document.activeElement.id), "lightbox-close");
  assert.equal(await page.evaluate(() => getComputedStyle(document.documentElement).overflow), "hidden");
  if (width <= 700) {
    assert.ok(await page.locator(".lightbox-view").evaluate((view) => view.scrollLeft > 0));
    assert.ok(await page.locator("#lightbox-img").evaluate((img) => img.width > innerWidth));
    await page.click("#toggle-size");
  }
  const size = () => page.locator("#lightbox-img").evaluate((img) => img.offsetWidth);
  const fitted = await size();
  await page.click("#zoom-in");
  assert.ok((await size()) > fitted);
  await page.click("#zoom-out");
  assert.equal(await size(), fitted);
  await page.click("#next-shot");
  await picture.waitFor();
  await page.keyboard.press("ArrowRight");
  await picture.waitFor();
  await page.click("#prev-shot");
  await picture.waitFor();
  assert.equal(await page.innerText("#lightbox-title"), "求职快开");
  assert.equal(await page.locator("#lightbox").evaluate((el) => el.scrollWidth <= el.clientWidth), true);
  await page.keyboard.press("Escape");
  await page.locator("#lightbox").waitFor({ state: "hidden" });
  await page.waitForFunction(() => document.activeElement.matches("#screen-overview .shot-button"));
}

async function checkShotLoading(page) {
  const picture = page.locator("#lightbox-img");
  const retry = page.locator("#retry-shot");
  const quick = page.locator("#screen-overview .detail-shot").first();
  await page.click(".hero-capture");
  await picture.waitFor();
  // Hold one decode to reproduce a slow switch from landscape to portrait, even with cached files.
  await picture.evaluate((img) => {
    img.decode = () => {
      delete img.decode;
      return new Promise((_, reject) => { window.rejectOldShot = reject; });
    };
  });
  await page.click("#next-shot");
  assert.equal(await page.innerText("#lightbox-title"), "求职快开");
  assert.ok(await picture.isHidden());
  assert.ok(await page.isDisabled("#zoom-in"));
  assert.match(await page.innerText("#shot-message"), /正在加载/);
  await page.click("#next-shot");
  await picture.waitFor();
  await page.evaluate(() => window.rejectOldShot(new Error("superseded")));
  assert.equal(await page.innerText("#lightbox-title"), "首次打开工作台");
  assert.ok(await picture.isVisible() && await retry.isHidden());

  // A broken PNG should be recoverable without closing the gallery.
  const src = await quick.getAttribute("href");
  await quick.evaluate((a) => { a.href = "data:image/png;base64,AA=="; });
  await page.click("#prev-shot");
  await retry.waitFor();
  assert.ok(await picture.isHidden());
  await quick.evaluate((a, href) => a.setAttribute("href", href), src);
  await retry.click();
  await picture.waitFor();
  assert.equal(await picture.evaluate((img) => img.currentSrc), await quick.evaluate((a) => a.href));
  assert.ok(await page.isEnabled("#zoom-in") && await retry.isHidden());
  await page.keyboard.press("Escape");
  await page.waitForFunction(() => document.activeElement.matches(".hero-capture"));
}

async function checkScreens(page) {
  assert.ok((await page.innerText(".hero-capture")).includes("v" + version), "请核对实机截图的插件版本");
  assert.ok((await page.innerText(".version-note")).includes("v" + version), "请核对下载提示与截图版本");
  assert.ok((await page.textContent("#pane-config")).includes("v" + version), "请核对源码打包说明");
  assert.deepEqual((await page.locator(".sc-tab").allTextContents()).map((s) => s.trim()),
    ["总览", "简历库", "招聘官网", "BOSS 投递", "邮箱投递", "投递记录"]);
  await page.click(".hero-capture");
  const shots = page.locator(".shot-button, .detail-shot");
  const count = await shots.count();
  assert.equal(new Set(await shots.evaluateAll((links) => links.map((a) => a.href))).size, count, "预览中有重复截图");
  for (let i = 0; i < count; i++) {
    const expected = await shots.nth(i).evaluate((link) => {
      const img = link.querySelector("img");
      return {
        name: link.dataset.title,
        url: link.href,
        width: Number(img?.getAttribute("width") || link.dataset.width),
        height: Number(img?.getAttribute("height") || link.dataset.height),
      };
    });
    await page.locator("#lightbox-img").waitFor();
    const actual = await page.locator("#lightbox-img").evaluate((img) => {
      return { name: document.getElementById("lightbox-title").textContent,
        url: img.currentSrc, width: img.naturalWidth, height: img.naturalHeight };
    });
    assert.deepEqual(actual, expected);
    await page.click("#next-shot");
  }
  await page.click("#lightbox-close");
  await page.waitForFunction(() => document.activeElement.matches(".hero-capture"));
  for (const link of await page.locator(".feature-grid a").all()) {
    await link.click();
    await page.locator("#lightbox-img").waitFor();
    assert.equal(await page.locator("#lightbox-img").evaluate((img) => img.currentSrc), await link.evaluate((el) => el.href));
    await page.keyboard.press("Escape");
    await page.waitForFunction(() => document.activeElement.matches(".feature-grid a"));
  }
  return count;
}

async function checkInstall(page) {
  const repo = "https://github.com/MIU-MA/resume-grill-agent";
  const tag = "v" + version;
  const filename = "resume-grill-agent-" + version + ".tgz";
  const release = repo + "/releases/tag/" + tag;
  const asset = repo + "/releases/download/" + tag + "/" + filename;
  const downloads = page.locator("a").filter({ hasText: /下载(?: DSH )?插件|\.tgz/ });
  assert.deepEqual(await downloads.evaluateAll((links) => links.map((a) => a.href)),
    Array(5).fill(asset), "桌面和移动导航、首屏、安装步骤与页脚应下载同一个正式包");
  assert.equal(await page.getAttribute(".version-note a:first-child", "href"), release);
  assert.equal(await page.getAttribute('#pane-dsh a[href*="/releases/tag/"]', "href"), release);
  assert.equal(await page.getAttribute("#pane-config a", "href"), repo + "/tree/" + tag);
  assert.ok((await page.textContent("#cmd-dsh")).includes(filename));
  const prompt = await page.textContent("#cmd-ai");
  assert.ok(prompt.includes(release) && prompt.includes(filename), "AI 安装提示词应对应正式版");
  await page.click(".version-note [data-install=config]");
  await page.locator("#pane-config").waitFor();
  await page.click(".hero-cta-row a[href='#install']");
  await page.locator("#pane-dsh").waitFor();
  await page.click("#pane-dsh [data-install=config]");
  await page.locator("#pane-config").waitFor();
  assert.equal(await page.evaluate(() => document.activeElement.id), "install-config");
  for (const tab of await page.locator(".inst-tab").all()) {
    await tab.click();
    const pane = page.locator("#" + await tab.getAttribute("aria-controls"));
    for (const copy of await pane.locator(".copy-trigger").all()) {
      await copy.click();
      const code = await page.textContent("#" + await copy.getAttribute("data-target"));
      assert.equal(await page.evaluate(() => window.lastCopy), code);
    }
  }
  const mcp = JSON.parse(await page.textContent("#cmd-mcp")).mcpServers["resume-grill"];
  assert.equal(mcp.args.at(-1), "serve");
  assert.equal(await page.textContent("#cmd-panel"),
    `$env:RESUME_AGENT_HOME = "${mcp.env.RESUME_AGENT_HOME}"\nnpm run panel`);
  await page.evaluate(() => {
    navigator.clipboard.writeText = async () => { throw new Error("denied"); };
  });
  await page.click('[data-target="cmd-build"]');
  assert.match(await page.innerText("#copy-toast"), /手动复制/);
  assert.equal(await page.evaluate(() => getSelection().toString()), await page.textContent("#cmd-build"));
}

try {
  const page = await open();
  const missing = await page.evaluate(() => {
    const ids = [...document.querySelectorAll("[id]")].map((el) => el.id);
    const refs = [...document.querySelectorAll('[href^="#"]')].map((el) => el.getAttribute("href").slice(1));
    return [...ids.filter((id, i) => ids.indexOf(id) !== i), ...refs.filter((id) => !ids.includes(id))];
  });
  assert.deepEqual(missing, []);
  await checkLayout(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.click("#menu-btn");
  await page.keyboard.press("Escape");
  assert.equal(await page.getAttribute("#menu-btn", "aria-expanded"), "false");
  await page.click("#menu-btn");
  await page.click(".site-nav a[href='#screens']");
  assert.equal(await page.isVisible("#navigation"), false);
  assert.ok(await page.evaluate(() => document.querySelector("#screens-title").getBoundingClientRect().top >= 60));
  await page.click("#theme-btn");
  await page.click("[data-mode=dark]");
  await page.reload();
  assert.equal(await page.getAttribute("html", "data-theme"), "dark");
  await page.click("#theme-btn");
  await page.click("[data-mode=system]");
  assert.equal(await page.getAttribute("html", "data-theme"), null);
  await page.click("#tab-overview");
  await page.keyboard.press("ArrowRight");
  assert.ok(await page.isVisible("#screen-resumes"));
  await page.keyboard.press("End");
  assert.ok(await page.isVisible("#screen-history"));
  for (const tab of await page.locator(".sc-tab").all()) {
    await tab.click();
    assert.equal(await page.locator(".showcase-figure:visible").count(), 1);
    await page.locator(".shot-button:visible img").evaluate(async (img) => {
      img.loading = "eager";
      await img.decode();
      if (img.naturalWidth !== Number(img.getAttribute("width")) ||
          img.naturalHeight !== Number(img.getAttribute("height"))) throw new Error(img.src);
    });
  }
  await checkPreview(page, 320);
  await checkPreview(page, 1440);
  const count = await checkScreens(page);
  await checkShotLoading(page);
  await checkInstall(page);
  await page.click("#install-dsh");
  await page.goto(url + "#pane-config");
  await page.locator("#pane-config").waitFor();
  // Open a cold link separately. Reloading during a hash navigation cancels Edge's favicon request.
  const direct = await open({}, "#pane-config");
  await direct.locator("#pane-config").waitFor();
  await direct.locator("header .brand-link img").evaluate((img) => img.decode());
  const fallback = await open({ javaScriptEnabled: false, viewport: { width: 320, height: 700 } });
  assert.equal(await fallback.locator(".inst-body:visible").count(), 4);
  assert.equal(await fallback.locator(".shot-button:visible").count(), 6);
  assert.equal(await fallback.locator(".copy-trigger:visible").count(), 0);
  assert.deepEqual(errors, []);
  console.log("Static website OK: " + widths.length + " widths, " + count + " native previews, navigation, themes, copy and no-JS fallback.");
} finally {
  await browser.close();
}
