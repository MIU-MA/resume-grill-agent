import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { cardAction, humanAction, restoreView } from "../../src/adapters/dsh/bridge/actions.js";
import { BossWorkbench } from "../../src/adapters/dsh/boss/BossWorkbench.js";
import { watchBossProgress } from "../../src/adapters/dsh/boss/progress.js";
import { setImmediate } from "node:timers/promises";
import { WorkbenchModelSettings } from "../../src/adapters/dsh/workbench/state.js";
import { bossView } from "../../src/adapters/dsh/bridge/views.js";
import { Boss } from "../../src/core/boss/session.js";
import { BossAutopilot } from "../../src/core/boss/autopilot.js";
import { Workspace } from "../../src/core/workspace.js";
import type { BossExecutor } from "../../src/infrastructure/boss-executor/index.js";
import { Store } from "../../src/infrastructure/sqlite-store.js";

test("每三秒只读一次，慢请求不重叠，暂停前和卸载后的旧结果不覆盖界面", async t => {
  t.mock.timers.enable({apis: ["setInterval"]});
  const first = Promise.withResolvers<null>();
  const last = Promise.withResolvers<null>();
  let reads = 0;
  let updates = 0;
  let revision = 0;
  const failures: boolean[] = [];
  const stop = watchBossProgress(async () => {
    reads++;
    if (reads === 1) return first.promise;
    if (reads === 2) throw new Error("暂时不可用");
    if (reads === 3) return null;
    return last.promise;
  }, () => revision, async () => { updates++; }, failed => failures.push(failed));
  t.mock.timers.tick(2999);
  assert.equal(reads, 0);
  t.mock.timers.tick(1);
  t.mock.timers.tick(3000);
  assert.equal(reads, 1);
  revision++;
  first.resolve(null);
  await setImmediate();
  assert.equal(updates, 0);
  t.mock.timers.tick(3000);
  await setImmediate();
  t.mock.timers.tick(3000);
  await setImmediate();
  assert.deepEqual(failures, [true, false]);
  t.mock.timers.tick(3000);
  stop();
  last.resolve(null);
  await setImmediate();
  t.mock.timers.tick(9000);
  assert.equal(updates, 1);
  assert.equal(reads, 4);
});

test("工作台就绪时可以直接开跑，选目标、保存和恢复不启动", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "boss-workbench-start-"));
  const store = new Store(directory);
  let modelEnabled = false;
  const workspace = new Workspace(store, undefined, undefined, undefined, {
    enabled: () => modelEnabled,
    currentMeta: () => ({model: "fixture", isLoopback: true}),
    completeJson: async () => { throw new Error("空结果页无需模型调用"); },
    verify: async () => { throw new Error("无需连接模型"); },
  });
  const auto = new BossAutopilot(workspace);
  t.after(async () => {
    await auto.shutdown();
    store.close();
    await rm(directory, { recursive: true, force: true });
  });
  const resume = await workspace.createResume("工作台测试主简历", "测试用户\n经历\n开发前端界面");
  const draft = {directions: ["前端研发"], resumeId: resume.id, cities: ["杭州"], preferences: "混合办公优先"};
  const save = {action: "boss-autopilot-default", target: draft, strategy: "precise"};
  const start = {action: "boss-autopilot-start", target: draft};
  const render = (workbench: boolean) => renderToStaticMarkup(createElement(
    WorkbenchModelSettings.Provider, { value: () => { throw new Error("点击前不得读取模型表单"); } },
    createElement(BossWorkbench, {
      view: bossView(workspace), workbench, busy: false,
      run: async () => { throw new Error("渲染时不得执行操作"); },
    }),
  ));
  const unconfigured = render(true);
  assert.match(unconfigured, /求职方向/);
  assert.match(unconfigured, /aria-pressed="true"[^>]*>均衡投递/);
  assert.match(unconfigured, /广泛投递/);
  assert.match(unconfigured, /浏览器未连接.*模型未启用.*模型设置.*求职方向/s);
  assert.match(unconfigured, /广泛投递<span>也投相近方向/);
  assert.match(unconfigured, /<button[^>]*disabled=""[^>]*>让 Agent 自动投递/);
  assert.match(unconfigured, /启用岗位判断模型/);
  assert.match(unconfigured, /<button[^>]*aria-expanded="false"[^>]*>模型设置<\/button>/);
  assert.match(unconfigured, /打开 BOSS 浏览器/);
  assert.match(unconfigured, /手工准备与核对/);
  assert.doesNotMatch(render(false), /让 Agent 自动投递|保存为默认目标/);

  const saved = await humanAction(workspace, { ...save, expectedDefaultGoalId: null });
  assert.ok(saved.kind === "boss" && saved.defaultGoalId);
  const reference = {action: "boss"};
  await restoreView(workspace, reference);
  for (const command of [save, start]) await assert.rejects(restoreView(workspace, command), /只能查询/);
  for (const command of [save, start])
    await assert.rejects(humanAction(workspace, {...command, expectedDefaultGoalId: null}), /默认求职目标已变更/);
  assert.equal(auto.status(), undefined);
  const selected = render(true);
  assert.match(selected, /前端研发/);
  assert.match(selected, /追加搜索方向/);
  assert.match(selected, /Web前端/);
  assert.match(selected, /全栈开发/);
  assert.match(selected, /本轮逐个搜索 · 前端研发。/);
  assert.match(selected, /偏好只影响排序/);
  assert.match(selected, /工作台测试主简历/);
  assert.match(selected, /限定城市：杭州/);
  assert.match(selected, /可放宽的偏好（选填）<input[^>]*value="混合办公优先"/);
  assert.match(selected, /aria-pressed="true"[^>]*>精准投递/);
  const searches: string[] = [];
  const searching = Promise.withResolvers<void>();
  const allowResults = Promise.withResolvers<void>();
  modelEnabled = true;
  new Boss(workspace).useExecutor({
    ready: true, browserSessionId: "test-only",
    async request(path: string, input: {query: string}) {
      assert.equal(path, "/search");
      searches.push(input.query);
      searching.resolve();
      await allowResults.promise;
      return {readId: "test-only", state: "empty", query: input.query, jobs: []};
    },
  } as unknown as BossExecutor);
  assert.match(render(true), /<button type="button" class="rg-primary">让 Agent 自动投递/);
  assert.doesNotMatch(render(true), /刷新投递进度/);
  assert.match(render(true), />模型设置<\/button>/);
  assert.deepEqual(searches, []);
  const existing = await humanAction(workspace, {...start, target: saved.defaultGoalId});
  assert.ok(existing.kind === "boss" && existing.automatic);
  await searching.promise;
  try {
    const before = auto.status()!;
    assert.equal(before.status, "running");
    assert.equal(before.strategy, "precise");
    assert.match(render(true), /正在搜索 · 前端研发/);
    assert.match(render(true), /已运行 \d\d:\d\d/);
    assert.match(render(true), /已浏览.*已投递.*待确认.*已跳过/s);
    assert.match(render(true), /暂停投递.*结束本轮/s);
    const progress = {action: "boss-autopilot-progress"};
    const beforeCards = store.list("dsh-card");
    const views = await Promise.all([humanAction(workspace, progress), cardAction(workspace, "session", "card", progress),
      restoreView(workspace, reference), humanAction(workspace, progress)]);
    for (const view of views) {
      assert.ok(view?.kind === "boss" && view.automatic?.id === before.id);
      assert.equal(view.automatic.status, "running");
      assert.equal(view.automatic.preferences, draft.preferences);
    }
    assert.match(render(true), /本轮偏好：混合办公优先/);
    await assert.rejects(humanAction(workspace, {action: "boss-autopilot-stop", runId: saved.defaultGoalId}), /上一轮/);
    assert.deepEqual(store.get("boss-autopilot", before.id), before);
    const pause = {action: "boss-autopilot-pause", runId: before.id};
    const resume = {action: "boss-autopilot-resume", runId: before.id};
    await humanAction(workspace, pause);
    assert.equal(auto.status()?.status, "holding");
    assert.match(render(true), /继续投递/);
    assert.doesNotMatch(render(false), />继续投递</);
    await assert.rejects(restoreView(workspace, resume), /只能查询/);
    await assert.rejects(cardAction(workspace, "session", "card", resume), /工作台/);
    assert.equal(auto.status()?.status, "holding");
    await humanAction(workspace, resume);
    assert.equal(auto.status()?.status, "running");
    assert.deepEqual(store.list("dsh-card"), beforeCards);
    assert.deepEqual(searches, draft.directions);
  } finally {
    allowResults.resolve();
  }
  const first = await auto.wait(auto.status()!.id);
  assert.equal(first.status, "finished", first.note);
  assert.equal(first.goal.id, saved.defaultGoalId);
  const newDirection = "产品前端";
  await humanAction(workspace, {...start, expectedDefaultGoalId: saved.defaultGoalId, target: {...draft, directions: [newDirection]}});
  const second = await auto.wait(auto.status()!.id);
  assert.equal(second.status, "finished", second.note);
  assert.notEqual(first.id, second.id);
  assert.equal(second.goal.resumeId, resume.id);
  assert.deepEqual(searches, [...draft.directions, newDirection]);
  await restoreView(workspace, reference);
  assert.deepEqual(searches, [...draft.directions, newDirection]);
  assert.equal(second.sent, 0);
  const statusCard = render(false);
  assert.match(statusCard, /已完成/);
  assert.doesNotMatch(statusCard, /刷新投递进度|暂停投递|继续投递|结束本轮/);
  assert.doesNotMatch(statusCard, /让 Agent 自动投递|保存为默认目标|模型设置/);
  const skipped = {runId: second.id, status: "skipped", role: "前端实习生", company: "示例公司", url: ""};
  for (let i = 0; i < 31; i++) {
    store.put("boss-autopilot-item", {...skipped, id: "legacy-" + i, reason: "模型判断缺少可核实的原文依据", jobId: "old-job"});
  }
  store.put("boss-autopilot-item", {...skipped, id: "old-reject", jobId: "old-job", reason: "旧版给出的结论"});
  store.put("boss-autopilot-item", {...skipped, id: "unread", reason: "岗位详情读取失败"});
  store.put("boss-autopilot-item", {...skipped, id: "history", reason: "已有其他渠道的投递记录"});
  store.put("boss-autopilot", {...second, reviewed: 32, skipped: 34});
  const groups = auto.skipSummary(second.id);
  assert.deepEqual(Object.fromEntries(groups.map(g => [g.kind, g.count])), {evidence: 31, legacy: 1, unread: 1, history: 1});
  assert.equal(groups.find(g => g.kind === "evidence")?.examples.length, 10);
  assert.ok(auto.details(second.id, 30).some(item => item.skipKind === "legacy"));
  const restored = await restoreView(workspace, reference);
  assert.ok(restored.kind === "boss" && restored.automatic?.skipGroups.length === 4);
  const breakdown = render(false);
  assert.match(breakdown, /判断依据不足 · 31 个/);
  assert.match(breakdown, /旧版模型判断（未复核） · 1 个/);
  assert.match(breakdown, /岗位详情未核实 · 1 个/);
  assert.match(breakdown, /示例公司 · 前端实习生/);
  assert.deepEqual(searches, [...draft.directions, newDirection]);
});

test("已保存目标可单独编辑偏好，临时改动和清空保留所选目标其余条件", async t => {
  const directory = await mkdtemp(join(tmpdir(), "boss-preference-edit-"));
  const store = new Store(directory);
  t.after(async () => { store.close(); await rm(directory, {recursive: true, force: true}); });
  const workspace = new Workspace(store, undefined, undefined, undefined, {
    enabled: () => true, currentMeta: () => ({model: "fixture", isLoopback: true}),
    completeJson: async () => { throw new Error("空列表"); }, verify: async () => { throw new Error("无需验证"); },
  });
  const auto = new BossAutopilot(workspace);
  const resume = await workspace.createResume("测试", "前端项目经历");
  const base = auto.saveDefault({resumeId: resume.id, directions: ["前端"], cities: ["杭州"], exclude: ["外包"], preferences: "远程优先"});
  const other = auto.saveDefault({resumeId: resume.id, directions: ["产品"], cities: ["上海"], preferences: "弹性工时"});
  new Boss(workspace).useExecutor({ready: true, browserSessionId: "fixture", request: async () =>
    ({readId: "fixture", state: "empty", query: "前端", jobs: []})} as unknown as BossExecutor);
  const target = {goalId: base.id, preferences: "混合办公"};
  const view = await humanAction(workspace, {action: "boss-autopilot-start", target});
  assert.ok(view.kind === "boss" && view.automatic);
  const run = await auto.wait(view.automatic.id);
  assert.equal(run.goal.preferences, target.preferences);
  assert.deepEqual(run.goal.cities, base.cities);
  assert.deepEqual(run.goal.exclude, base.exclude);
  assert.equal(run.status, "finished");
  assert.equal(auto.defaultGoalId(), other.id);
  const cleared = auto.saveDefault({...target, preferences: ""});
  assert.equal(cleared.preferences, undefined);
  assert.deepEqual(cleared.directions, base.directions);
  assert.deepEqual(store.get("goal", base.id), base);
  const observer = {...run, status: "running"};
  store.put("boss-autopilot", observer);
  assert.equal(auto.status(run.id)?.status, "running");
  store.put("boss-autopilot", {...observer, createdAt: 0});
  assert.equal(auto.status(run.id)?.status, "paused");
  assert.deepEqual(store.get("boss-autopilot", run.id), {...observer, createdAt: 0});
});
