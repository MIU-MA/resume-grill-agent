import assert from "node:assert/strict";
import { test } from "node:test";
import { checkImports, layoutIssue } from "../../scripts/verify/architecture.mjs";

test("保留插件和面板入口，组件、模块、样式与测试按各自约定命名", () => {
  for (const file of [
    "src/adapters/dsh/host.ts", "src/adapters/dsh/client.tsx",
    "src/adapters/dsh/jobs/JobRevision.tsx", "src/adapters/dsh/workbench/native.css",
    "src/adapters/panel/ui/main.tsx", "src/adapters/panel/ui/css.d.ts",
    "src/core/boss/auto-prepare.ts", "src/domain/resume/profile.ts",
    "tests/domain/boss-fit.test.ts", "scripts/verify/arch-lint.mjs",
  ]) assert.equal(layoutIssue(file), undefined, file);
  for (const file of [
    "src/job.ts", "src/misc/job.ts", "src/adapters/dsh/JobCard.tsx",
    "src/adapters/dsh/jobs/job-card.tsx", "src/adapters/dsh/JobSearch/list.ts",
    "src/core/boss.ts", "src/domain/resume-profile.ts", "src/shared/useDraft.ts",
    "src/domain/job.test.ts", "tests/boss.test.ts", "tests/domain/boss.spec.ts", "scripts/verify/check_ui.mjs",
  ]) assert.ok(layoutIssue(file), file);
});

test("CLI 可以启动 MCP 和面板服务，不能引用 DSH 宿主", () => {
  const issues = checkImports(new Map([
    ["src/adapters/cli/main.ts", [
      { spec: "../mcp/server.js" }, { spec: "../panel/server.js" }, { spec: "../dsh/host.js" },
    ]],
    ["src/adapters/mcp/server.ts", []],
    ["src/adapters/panel/server.ts", []],
    ["src/adapters/dsh/host.ts", []],
  ]));
  assert.equal(issues.length, 1);
  assert.match(issues[0], /dsh\/host\.js/);
});

test("检查路径大小写，并区分各层允许的类型依赖与运行时依赖", () => {
  const issues = checkImports(new Map([
    ["src/core/workspace.ts", [{ spec: "../adapters/dsh/host.js" }]],
    ["src/adapters/dsh/host.ts", [{ spec: "../panel/server.js" }]],
    ["src/adapters/panel/server.ts", []],
    ["src/infrastructure/smtp.ts", [{ spec: "../core/workspace.js", typeOnly: true }]],
    ["src/domain/resume/profile.ts", [{ spec: "fs/promises" }, { spec: "../../core/workspace.js" }]],
    ["src/core/tasks.ts", [{ spec: "./Workspace.js" }]],
  ]));
  assert.equal(issues.length, 5);
  assert.match(issues.join("\n"), /Workspace\.js .*大小写/);
  assert.ok(!issues.some((message: string) => message.includes("smtp.ts")));
});

test("沿浏览器组件的运行时依赖找到间接导入，跳过类型并容许循环", () => {
  const issues = checkImports(new Map([
    ["src/adapters/dsh/client.tsx", [{ spec: "./bridge/controls.js" }]],
    ["src/adapters/dsh/bridge/controls.ts", [
      { spec: "../client.js" }, { spec: "./views.js", typeOnly: true },
      { spec: "node:fs" }, { spec: "../../../core/workspace.js" },
    ]],
    ["src/adapters/dsh/bridge/views.ts", [{ spec: "node:path" }]],
    ["src/core/workspace.ts", [{ spec: "node:crypto" }]],
  ]));
  assert.equal(issues.length, 2);
  for (const issue of issues) assert.match(issue, /controls\.ts .*浏览器/);
});
