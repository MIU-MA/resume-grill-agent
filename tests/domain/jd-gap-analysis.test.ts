import assert from "node:assert/strict";
import { test } from "node:test";
import { analyzeJdGap } from "../../src/domain/jd-gap-analysis.js";
import { mergeLlmJdGapAnalysis } from "../../src/domain/llm-analysis.js";

const role = "游戏前端开发工程师（AI 互动方向）";
const jd = [
  "保障游戏页面跨设备的体验一致性，开发小程序。",
  "维护基于 Electron 的桌面端内嵌页面。",
  "熟练掌握至少一种前端框架（Vue.js/React/Angular）。",
  "熟悉 JavaScript/TypeScript，具备模块化开发思维。",
  "熟悉移动端适配及前端性能优化（预加载、缓存机制）。",
  "理解 Prompt Engineering 与大模型 API 在页面中的使用。",
].join("\n");
const resume = "使用 React 和 TypeScript 开发选课页面，编写表单测试。";

test("游戏前端岗位按能力引用原文，React 项目与 Electron 缺口分别呈现", () => {
  const gap = analyzeJdGap(resume, jd, role);
  assert.equal(gap.primaryTrack, "frontend-client");
  assert.equal(gap.fitLevel, "partial_fit");
  assert.ok(!gap.secondaryTracks.some((track) => track.id === "platform-backend"));
  assert.deepEqual(gap.matchedCapabilities.map((c) => c.label).sort(),
    ["前端框架（React）", "前端脚本语言（TypeScript）"].sort());
  assert.ok(gap.matchedCapabilities.find((c) => c.label.includes("React"))?.jdQuote.includes("Vue.js/React/Angular"));
  const missing = gap.missingCapabilities.map((c) => c.key);
  for (const key of ["frontend-electron", "frontend-miniprogram", "frontend-device-compatibility", "frontend-performance", "prompt-engineering"])
    assert.ok(missing.includes(key), key);
  for (const key of ["backend-consistency", "platform-modularity", "data-access-perf", "prompt-guardrail-eval"])
    assert.ok(!missing.includes(key), key);
  for (const c of [...gap.matchedCapabilities, ...gap.missingCapabilities]) {
    assert.ok(jd.includes(c.jdQuote));
    if (c.resumeQuote) assert.ok(resume.includes(c.resumeQuote));
  }
  const desktop = analyzeJdGap("在 Electron 中实现窗口管理。", jd, role);
  assert.ok(desktop.matchedCapabilities.some((c) => c.key === "frontend-electron"));
  assert.ok(!desktop.matchedCapabilities.some((c) => c.label.includes("React")));
});

test("前端框架按 JD 指定项和可选项匹配，长句引用包含命中的原词", () => {
  const long = "负责业务页面".repeat(32) + "，使用全角 Ｒｅａｃｔ 开发。";
  const gap = analyzeJdGap(long, "熟悉 React 和 Vue，维护组件库。", "前端工程师");
  assert.ok(gap.matchedCapabilities.some((c) => c.label.includes("React") && c.resumeQuote?.includes("Ｒｅａｃｔ")));
  assert.ok(gap.missingCapabilities.some((c) => c.label.includes("Vue")));
  assert.ok(analyzeJdGap(resume, "熟悉 Vue.js 开发。").missingCapabilities.some((c) => c.label.includes("Vue")));
});

test("技术任选只作用于相邻的框架列表", () => {
  for (const jd of ["要求 React 和 Vue，工作地北京或上海。", "至少一种后端语言，另需 React 与 Vue。", "React 和 Vue 均为必需，兼容 PC/移动。"]) {
    const gap = analyzeJdGap(resume, jd);
    assert.ok(gap.matchedCapabilities.some((c) => c.label === "前端框架（React）"), jd);
    assert.ok(gap.missingCapabilities.some((c) => c.label === "前端框架（Vue）"), jd);
  }
  for (const jd of ["熟悉 React 或 Vue。", "至少一种主流前端框架（Vue、React、Angular）。", "熟悉 React、Vue、Angular 之一。"]) {
    const gap = analyzeJdGap(resume, jd);
    assert.equal(gap.matchedCapabilities.length, 1, jd);
    assert.equal(gap.missingCapabilities.length, 0, jd);
  }
  const mixed = analyzeJdGap(resume, "要求 React 和 Vue 或 Angular。");
  assert.ok(mixed.missingCapabilities.some((c) => c.label === "前端框架（Vue 或 Angular）"));
});

test("后端事务及服务端缓存保留，协作团队的前端技术数量不会覆盖岗位标题", () => {
  const jd = "保障订单最终一致性。优化服务端缓存。与 React、Vue、TypeScript 前端合作，支持 Electron 和小程序。";
  const gap = analyzeJdGap("维护交易数据一致性。实现订单服务端缓存。", jd, "后端开发工程师");
  assert.equal(gap.primaryTrack, "platform-backend");
  assert.ok(gap.matchedCapabilities.some((c) => c.key === "backend-consistency"));
  assert.ok(gap.matchedCapabilities.some((c) => c.key === "data-access-perf"));
  const frontendResume = "保障页面体验一致性。实现浏览器缓存。";
  const transferable = analyzeJdGap(frontendResume, jd, "后端开发工程师");
  assert.ok(!transferable.matchedCapabilities.some((c) => c.track === "platform-backend"));
  assert.equal(analyzeJdGap("", "开发 Electron 桌面应用，维护 React 页面。").primaryTrack, "frontend-client");
});

test("模型用新 key 关联 React 和 Electron 时保留缺口，允许独立的双向证据", () => {
  const mixedJd = jd + "\n为 Electron 页面编写表单测试。";
  const base = analyzeJdGap(resume, mixedJd, role);
  const result = mergeLlmJdGapAnalysis(resume, mixedJd, role, base, {
    fitSummary: "已有 Electron 桌面开发经验。",
    matchedCapabilities: [
      { key: "desktop-experience", label: "桌面开发", jdQuote: "基于 Electron 的桌面端内嵌页面", resumeQuote: resume },
      { key: "wrong-framework", label: "React", jdQuote: "基于 Electron 的桌面端内嵌页面", resumeQuote: resume },
      { key: "form-tests", label: "表单测试", jdQuote: "为 Electron 页面编写表单测试", resumeQuote: "编写表单测试" },
    ],
    missingCapabilities: [], recommendedPositioning: [], riskIsolations: [], semanticNotes: [],
  });
  assert.ok(result.missingCapabilities.some((c) => c.key === "frontend-electron"));
  assert.ok(!result.matchedCapabilities.some((c) => ["desktop-experience", "wrong-framework"].includes(c.key)));
  assert.ok(result.matchedCapabilities.some((c) => c.key === "form-tests"));
  assert.ok(!result.fitSummary.includes("已有 Electron"));
});
