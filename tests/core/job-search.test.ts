import { test } from "node:test";
import assert from "node:assert/strict";
import { matchesJob } from "../../src/domain/job-search.js";
test("AI 应用开发能匹配岗位常用标题，不扩大到算法及其他职业", () => {
  for (const title of [
    "AI应用工程师",
    "大模型应用开发工程师",
    "AI Agent 开发工程师",
    "智能体开发工程师",
    "大模型工程师",
    "RAG 研发工程师",
    "LLM Engineer",
    "Applied AI Engineer",
  ])
    assert.equal(matchesJob(title, "", ["AI 应用开发"]), true, title);
  assert.equal(matchesJob("AI Agent 研发工程师", "", ["AI 应用架构师"]), true);
  for (const title of ["算法工程师", "数据分析师", "前端开发工程师"])
    assert.equal(
      matchesJob(title, "使用AI应用开发工具", ["AI 应用开发"]),
      false,
      title,
    );
});

test("后端、复合语言方向与带括号通用标题能稳定匹配，不误放跨职业岗位", () => {
  for (const title of [
    "后台开发工程师",
    "服务端研发工程师",
    "Java 开发工程师",
    "Golang 研发工程师",
    "后端架构师",
  ])
    assert.equal(matchesJob(title, "", ["后端开发"]), true, title);
  assert.equal(
    matchesJob("软件开发工程师（深圳-微信支付）", "负责高并发后台服务开发", ["后端开发"]),
    true,
  );
  assert.equal(
    matchesJob("高级研发工程师-基础架构", "负责后端微服务治理", ["后端开发"]),
    true,
  );
  for (const title of ["前端开发工程师", "算法工程师", "财务", "销售"])
    assert.equal(matchesJob(title, "对接后端接口", ["后端开发"]), false, title);

  // 复合方向词（语言 + 角色）
  for (const title of [
    "Golang 开发工程师",
    "后端开发工程师（Go）",
    "高级 Go 后台研发",
    "Go 服务端工程师",
  ])
    assert.equal(matchesJob(title, "", ["Go 后端开发"]), true, title);
  assert.equal(
    matchesJob("高级后台开发工程师", "使用 Golang 开发核心交易接口", ["Go 后端"]),
    true,
  );
  assert.equal(
    matchesJob("前端开发工程师", "需要对接 Go 后端接口", ["Go 后端"]),
    false,
  );

  // 前端技术栈标题匹配且保留芯片前端排除
  assert.equal(matchesJob("React 开发工程师", "", ["前端开发"]), true);
  assert.equal(matchesJob("Vue 研发工程师（杭州）", "", ["前端开发"]), true);
  assert.equal(matchesJob("芯片前端设计工程师", "", ["前端开发"]), false);
  assert.equal(matchesJob("Java 开发工程师", "", ["前端开发"]), false);
});
