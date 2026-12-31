import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { Boss } from "../../src/core/boss/session.js";
import { BossAutopilot, bossRunProgress } from "../../src/core/boss/autopilot.js";
import { BossDeliveries } from "../../src/core/boss/deliveries.js";
import { BossGroups } from "../../src/core/boss/groups.js";
import { operations } from "../../src/core/operations.js";
import { Tasks } from "../../src/core/tasks.js";
import { Workspace } from "../../src/core/workspace.js";
import type { BossExecutor } from "../../src/infrastructure/boss-executor/index.js";
import { Store } from "../../src/infrastructure/sqlite-store.js";
import type { LlmJsonRequest, LlmProvider } from "../../src/shared/llm-settings.js";

type Preview = {
  id: string;
  jobs: { url: string; company: string; title: string }[];
  images: { name: string; type: string; sha256: string }[];
};
function row(n: number) {
  return { url: "https://www.zhipin.com/job_detail/mock-" + n + ".html",
    company: "示例公司" + n, title: "Web 平台研发", description: "", salary: "20-25K" };
}
const jd = "工作地点：杭州。使用 React 开发 Web 应用，Vue 优先。";
const resumeText = "演示用户\n项目经历\n参与 Web 研发";
const positive = { verdict: "match", jdQuote: "使用 React 开发 Web 应用", resumeQuote: "参与 Web 研发" };

async function setup(t: TestContext) {
  const directory = await mkdtemp(join(tmpdir(), "boss-run-delivery-"));
  const store = new Store(directory);
  t.after(async () => {
    store.close();
    await rm(directory, { force: true, recursive: true });
  });
  const inspected: string[] = [];
  const modelRequests: LlmJsonRequest[] = [];
  const controls = {
    confirmations: 0, previews: 0, onPreview: () => {}, onConfirm: () => {}, wrongContact: false,
    searches: [] as string[],
    pages: [[row(0)]],
    judge: async (_input: LlmJsonRequest): Promise<unknown> => positive,
  };
  const llm: LlmProvider = {
    enabled: () => true,
    currentMeta: () => ({ model: "fixture", isLoopback: true }),
    completeJson: async (input) => { modelRequests.push(input); return { json: await controls.judge(input) }; },
    verify: async () => { throw new Error("Unexpected model connection"); },
  };
  const workspace = new Workspace(store, undefined, undefined, undefined, llm);
  const resume = await workspace.createResume("测试简历", resumeText);
  const job = workspace.addJob({
    company: row(0).company, role: row(0).title, sourceUrl: row(0).url, jd,
  });
  store.put("boss-evidence", {
    id: "boss-evidence:" + job.id, jobId: job.id, jdHash: createHash("sha256").update(job.jd).digest("hex"),
  });
  const tickets = new Map<string, Preview>();
  let page = 0;
  let query = "";
  const snapshot = () => ({ readId: "mock-scan-" + page, state: "ready", query, jobs: controls.pages[page] });
  new Boss(workspace).useExecutor({
    ready: true, browserSessionId: "fixture-session",
    async request(path: string, value: unknown) {
      if (path === "/search") {
        page = 0;
        query = (value as { query: string }).query;
        controls.searches.push(query);
        return snapshot();
      }
      if (path === "/jobs/next") {
        assert.equal((value as { readId: string }).readId, snapshot().readId);
        if (page === controls.pages.length - 1) return { status: "end" };
        page++;
        return { status: "page", page: snapshot() };
      }
      if (path === "/inspect-job") {
        const input = value as { readId: string; url: string };
        assert.equal(input.readId, snapshot().readId);
        const target = controls.pages[page].find((job) => job.url === input.url)!;
        inspected.push(target.url);
        return { ...target, kind: "detail", matched: true, truncated: false, blockers: [], description: jd };
      }
      const input = value as Preview;
      if (path === "/boss-batch/preview") {
        const id = "test-ticket-" + ++controls.previews;
        tickets.set(id, input);
        controls.onPreview();
        return { ...input, id, batchId: input.id, greetingMode: "platform", skipped: [], expiresAt: Date.now() + 60000 };
      }
      assert.equal(path, "/boss-batch/confirm");
      controls.confirmations++;
      controls.onConfirm();
      const ticket = tickets.get(input.id)!;
      const [target] = ticket.jobs;
      const steps = [
        { id: "contact", kind: "contact", value: controls.wrongContact ? "another job" : target.url },
        { id: "text", kind: "greeting", value: "招呼", source: "platform" },
        ...ticket.images.map((image, index) => ({ id: "image-" + index, kind: "image", value: image.sha256 })),
      ].map((step) => ({ ...step, state: "verified", receipt: step.id }));
      return { id: ticket.id, mode: "boss", state: "finished", createdAt: 1, updatedAt: 2,
        tasks: [{ ...target, state: "verified", steps }] };
    },
  } as unknown as BossExecutor);
  const tasks = new Tasks(workspace);
  const goal = tasks.saveGoal({ resumeId: resume.id, directions: ["前端开发"], preferences: "上海优先，杭州也考虑", limit: 1 });
  const auto = new BossAutopilot(workspace);
  return { deliveries: new BossDeliveries(workspace), controls, store, resume, job, directory, workspace,
    goal, auto, modelRequests, inspected };
}

test("本轮单岗发送在同一事务保存目标与执行意图，重复调用不会再次联系", async (t) => {
  const { deliveries, controls, store, resume, job } = await setup(t);
  const reserve = (delivery: { resumeId: string; jobId: string; id: string; digest: string }) => {
    assert.equal(delivery.resumeId, resume.id);
    assert.equal(delivery.jobId, job.id);
    store.put("test-intent", { id: "current-intent", deliveryId: delivery.id, digest: delivery.digest });
  };
  controls.onConfirm = () => {
    const intent = store.get<{ deliveryId: string; digest: string }>("test-intent", "current-intent");
    const current = deliveries.get(intent.deliveryId);
    assert.equal(current.digest, intent.digest);
    assert.equal(current.status, "submitting");
  };
  const results = await Promise.allSettled([
    deliveries.submitForRun(resume.id, job.id, reserve),
    deliveries.submitForRun(resume.id, job.id, reserve),
  ]);
  assert.equal(results.filter((r) => r.status === "fulfilled").length, 1);
  assert.equal(deliveries.list().length, 1);
  assert.equal(deliveries.list()[0].status, "finished");
  assert.equal(controls.confirmations, 1);
});

test("冻结期间本轮暂停，撤销事务并清理临时图片", async (t) => {
  const { deliveries, controls, store, directory, resume, job } = await setup(t);
  let active = true;
  controls.onPreview = () => { active = false; };
  await assert.rejects(deliveries.submitForRun(resume.id, job.id, (d) => {
    store.put("test-intent", { id: "current-intent", deliveryId: d.id });
    if (!active) throw new Error("本轮已停止");
  }), /已停止/);
  assert.equal(controls.confirmations, 0);
  assert.deepEqual(store.list("test-intent"), []);
  assert.deepEqual(deliveries.list(), []);
  assert.deepEqual(await readdir(join(directory, "boss-images")), []);
});

test("自动投递跳过人工待投记录，联系回执不匹配时禁止重试", async (t) => {
  const { deliveries, controls, workspace, resume, job } = await setup(t);
  const pending = await deliveries.prepare(resume.id, job.id);
  await assert.rejects(deliveries.submitForRun(resume.id, job.id, () => {}), /已有待投/);
  assert.equal(controls.previews, 1);
  assert.equal(controls.confirmations, 0);
  new BossGroups(workspace).removeStandalone(pending.id);
  controls.wrongContact = true;
  const outcome = await deliveries.submitForRun(resume.id, job.id, () => {});
  assert.equal(outcome.status, "uncertain");
  await assert.rejects(deliveries.submitForRun(resume.id, job.id, () => {}), /已有待投或执行记录/);
  assert.equal(controls.confirmations, 1);
});

test("人工移出待投后自动投递重新核对并冻结新任务，旧草稿不可复用", async (t) => {
  const f = await setup(t);
  const pending = await f.deliveries.prepare(f.resume.id, f.job.id);
  const run = async () => f.auto.wait((await f.auto.start(f.goal.id)).id);
  assert.equal((await run()).skipped, 1);
  assert.deepEqual(f.inspected, []);
  new BossGroups(f.workspace).removeStandalone(pending.id);
  assert.ok(f.deliveries.get(pending.id).withdrawnAt);
  const result = await run();
  assert.equal(result.sent, 1, result.note);
  assert.deepEqual(f.inspected, [f.job.sourceUrl]);
  const sent = f.deliveries.list().find(d => d.status === "finished")!;
  assert.equal(sent.url, pending.url);
  assert.notEqual(sent.id, pending.id);
  await assert.rejects(f.deliveries.confirm(pending.id, pending.digest), /过期或已执行/);
  assert.equal((await run()).skipped, 1);
  assert.equal(f.controls.confirmations, 1);
});

test("撤回标记不能绕过执行记录，预览期间新增的待投也会阻止自动提交", async (t) => {
  const f = await setup(t);
  const draft = await f.deliveries.prepare(f.resume.id, f.job.id);
  const submit = () => f.deliveries.submitForRun(f.resume.id, f.job.id, () => assert.fail("不能占用岗位"));
  for (const status of ["submitting", "running", "finished", "paused", "uncertain"] as const) {
    f.store.put("boss-delivery", { ...draft, status, withdrawnAt: Date.now() });
    await assert.rejects(submit(), /已有待投或执行记录/);
  }
  assert.equal(f.controls.previews, 1);
  f.store.put("boss-delivery", { ...draft, withdrawnAt: Date.now() });
  f.controls.onPreview = () => f.store.put("boss-delivery", { ...draft, id: "other-draft" });
  await assert.rejects(submit(), /已有待投或执行记录/);
  assert.equal(f.controls.previews, 2);
  assert.equal(f.controls.confirmations, 0);
});

test("本轮按多个结果页逐岗判断并投递，跳过历史记录、重复岗位和无依据判断", async (t) => {
  const f = await setup(t);
  f.controls.pages = [Array.from({ length: 9 }, (_, i) => row(i)),
    Array.from({ length: 8 }, (_, i) => row(i + 8))];
  const previous = await f.deliveries.prepare(f.resume.id, f.job.id);
  f.store.put("boss-delivery", { ...previous, status: "uncertain" });
  f.controls.judge = async ({ messages }) => {
    const input = JSON.parse(messages[1].content);
    assert.equal(input.job.jd, jd);
    assert.equal(input.resume, resumeText);
    assert.deepEqual(input.goal.directions, ["前端开发"]);
    assert.equal(input.goal.preferences, undefined);
    assert.ok(!messages[1].content.includes(f.goal.preferences!));
    if (input.job.company === row(1).company && !messages[0].content.includes("重新判断"))
      return { verdict: "requirement_conflict", jdQuote: "Vue 优先", resumeQuote: "" };
    if (input.job.company === row(2).company)
      return { ...positive, resumeQuote: "从未写在简历里的经历" };
    return positive;
  };
  const [a, b] = await Promise.all([
    f.auto.start(f.goal.id),
    new BossAutopilot(f.workspace).start({ directions: ["前端开发"] }),
  ]);
  assert.equal(a.id, b.id);
  const result = await f.auto.wait(a.id);
  assert.equal(result.status, "finished", result.note);
  assert.equal(result.sent, 14);
  assert.equal(result.skipped, 2);
  assert.equal(f.controls.confirmations, 14);
  assert.deepEqual(f.controls.searches, ["前端开发"]);
  assert.equal(f.modelRequests.length, 17);
  assert.equal(f.inspected.length, new Set(f.inspected).size);
  assert.ok(!f.inspected.includes(f.job.sourceUrl));
  const items = f.auto.details(a.id);
  assert.equal(items.length, 16);
  assert.equal(items.find((item) => item.url === row(1).url)?.status, "sent");
  assert.equal(items.find((item) => item.url === row(2).url)?.skipKind, "invalid_review");
  assert.deepEqual(Object.fromEntries(f.auto.skipSummary(a.id).map(g => [g.kind, g.count])), {invalid_review: 1, history: 1});
  assert.match(items.find((item) => item.url === row(2).url)?.reason ?? "", /原文/);
  assert.equal(items.find((item) => item.url === row(15).url)?.status, "sent");
});

test("没有保存目标时，单次指令保留偏好，首次和复核均不给模型传偏好", async (t) => {
  const f = await setup(t);
  f.store.remove("goal", f.goal.id);
  const intent = { directions: ["前端平台"], cities: ["杭州"], preferences: "Vue 优先，也考虑 React" };
  f.controls.judge = async ({messages}) => !messages[0].content.includes("重新判断")
    ? {verdict: "insufficient", jdQuote: "Vue 优先", resumeQuote: ""} : positive;

  await assert.rejects(f.auto.start(), /目标|方向|岗位/);
  assert.deepEqual(f.controls.searches, []);
  const run = await f.auto.start(intent);
  const result = await f.auto.wait(run.id);

  assert.equal(result.status, "finished", result.note);
  assert.equal(result.sent, 1);
  assert.equal(result.goal.resumeId, f.resume.id);
  assert.deepEqual(f.controls.searches, intent.directions);
  assert.equal(f.modelRequests.length, 2);
  assert.deepEqual(JSON.parse(f.modelRequests[1].messages[1].content).goal, {directions: intent.directions});
  const { goal } = JSON.parse(f.modelRequests[0].messages[1].content);
  assert.deepEqual(goal.directions, intent.directions);
  assert.equal(goal.preferences, undefined);
  assert.ok(f.modelRequests.every(r=>!r.messages[1].content.includes(intent.preferences)));
  assert.deepEqual(result.goal.cities, intent.cities);
  assert.equal(result.goal.preferences, intent.preferences);
  assert.deepEqual(f.store.list("goal"), []);
  assert.deepEqual(f.store.list("boss-preferred-goal"), []);
});

test("没有主简历或有多份主简历时，临时指令不会猜测或发起搜索", async (t) => {
  const f = await setup(t);
  f.store.remove("goal", f.goal.id);
  f.workspace.trashResume(f.resume.id);
  const intent = { directions: ["前端"] };
  await assert.rejects(f.auto.start(intent), /简历/);

  f.workspace.restoreResume(f.resume.id);
  const other = f.workspace.duplicateResume(f.resume.id);
  await assert.rejects(f.auto.start(intent), /简历/);
  assert.deepEqual(f.controls.searches, []);
  assert.deepEqual(f.modelRequests, []);
  assert.equal(f.auto.status(), undefined);

  const chosen = await f.auto.start({ ...intent, resumeId: other.id });
  const result = await f.auto.wait(chosen.id);
  assert.equal(result.status, "finished", result.note);
  assert.equal(result.goal.resumeId, other.id);
  assert.equal(result.sent, 1);
});

test("保存默认目标不会开跑，临时方向沿用该简历的硬条件并保留原目标", async (t) => {
  const f = await setup(t);
  const saved = new Tasks(f.workspace).saveGoal({
    resumeId: f.resume.id, directions: ["Web 研发"], cities: ["杭州"],
    salary: { period: "month", min: 40000 }, exclude: ["劳务派遣"],
    preferences: "混合办公优先", skipAppliedCompanies: false,
  });
  f.workspace.duplicateResume(f.resume.id);
  f.auto.saveDefault(saved.id);
  assert.equal(f.auto.saveDefault({ directions: saved.directions }).id, saved.id);
  assert.deepEqual(f.controls.searches, []);
  assert.equal(f.auto.status(), undefined);
  const priorDefaults = f.store.list("boss-preferred-goal");
  assert.equal(priorDefaults.length, 1);
  const priorGoals = f.store.list("goal");
  assert.equal(priorGoals.length, 2);

  const run = await f.auto.start({ directions: ["前端平台"] });
  const result = await f.auto.wait(run.id);
  assert.equal(result.status, "finished", result.note);
  assert.deepEqual(result.goal.directions, ["前端平台"]);
  assert.equal(result.goal.resumeId, f.resume.id);
  assert.deepEqual(result.goal.cities, saved.cities);
  assert.deepEqual(result.goal.salary, saved.salary);
  assert.deepEqual(result.goal.exclude, saved.exclude);
  assert.equal(result.goal.skipAppliedCompanies, saved.skipAppliedCompanies);
  assert.equal(result.sent, 0);
  assert.match(f.auto.details(run.id)[0].reason, /薪资/);
  assert.equal(f.auto.details(run.id)[0].skipKind, "constraint");
  assert.deepEqual(f.store.list("goal"), priorGoals);
  assert.deepEqual(f.store.list("boss-preferred-goal"), priorDefaults);
});

test("广泛投递仍会核对限定城市和薪资，信息不足归入待确认，明确冲突才跳过", async t => {
  const f = await setup(t);
  f.controls.pages = [[{...row(1), salary: "面议"}, row(2)]];
  const run = await f.auto.start({ directions: ["前端"], cities: ["杭州"], salary: { period: "month", min: 40000 } }, "broad");
  const result = await f.auto.wait(run.id);
  assert.equal(result.status, "finished", result.note);
  assert.equal(result.pending, 1);
  assert.equal(result.skipped, 1);
  assert.equal(bossRunProgress(result).browsed, 2);
  assert.equal(f.auto.skipSummary(run.id)[0].kind, "constraint");
  assert.match(f.auto.pendingItems(run.id)[0].reason, /薪资/);
  assert.equal(f.controls.confirmations, 0);
  assert.equal(f.modelRequests.length, 0);
});

test("按另一个已存目标启动只影响本轮，后续默认启动沿用原目标", async (t) => {
  const f = await setup(t);
  f.auto.saveDefault(f.goal.id);
  const other = new Tasks(f.workspace).saveGoal({ resumeId: f.resume.id, directions: ["数据工程"] });
  const explicit = await f.auto.start(other.id);
  assert.equal((await f.auto.wait(explicit.id)).goal.id, other.id);
  assert.equal(f.auto.defaultGoalId(), f.goal.id);

  const next = await f.auto.start();
  assert.equal((await f.auto.wait(next.id)).goal.id, f.goal.id);
  assert.deepEqual(f.controls.searches, ["数据工程", "前端开发"]);
});

test("临时指令可以指定本轮城市，切换主简历不会套用另一份的求职条件", async (t) => {
  const f = await setup(t);
  const saved = new Tasks(f.workspace).saveGoal({
    resumeId: f.resume.id, directions: ["Web"], cities: ["上海"], exclude: ["外包"],
  });
  f.auto.saveDefault(saved.id, "precise");

  const here = await f.auto.start({ directions: ["前端"], cities: ["杭州"] });
  assert.equal(here.strategy, "precise");
  assert.equal((await f.auto.wait(here.id)).sent, 1);
  assert.deepEqual(here.goal.cities, ["杭州"]);
  assert.deepEqual(here.goal.exclude, ["外包"]);

  f.controls.pages = [[row(1)]];
  const other = f.workspace.duplicateResume(f.resume.id);
  const separate = await f.auto.start({ directions: ["工程研发"], resumeId: other.id });
  assert.equal(separate.strategy, "balanced");
  const result = await f.auto.wait(separate.id);
  assert.equal(result.goal.resumeId, other.id);
  assert.deepEqual(result.goal.cities, []);
  assert.deepEqual(result.goal.exclude, []);
  assert.equal(result.sent, 1);
  assert.deepEqual(f.store.get("goal", saved.id), saved);
});

test("逐岗初筛可以提示更合适的简历，整轮模型和投递只使用用户选定的版本", async t => {
  const f = await setup(t);
  const alternative = await f.workspace.createResume("React 项目版", "项目经历\n使用 React 实现表单校验");
  const run = await f.auto.start(f.goal.id);
  const result = await f.auto.wait(run.id);
  assert.equal(result.status, "finished", result.note);
  assert.equal(result.lastScreen?.alternative, alternative.name);
  assert.equal(result.lastScreen?.rows.find(row => row.label === "React")?.state, "missing");
  assert.equal(result.lastScreen?.rows.find(row => row.label === "Vue")?.state, "optional");
  assert.equal(JSON.parse(f.modelRequests[0].messages[1].content).resume,f.resume.text);
  assert.equal(f.modelRequests.length,1);
  assert.equal(f.deliveries.list()[0].resumeId,f.resume.id);
  assert.equal(f.controls.confirmations,1);
});

test("本轮给出的回执属于其他岗位时立即暂停，查询记录不恢复执行", async (t) => {
  const f = await setup(t);
  f.controls.pages = [[row(1), row(2)]];
  f.controls.wrongContact = true;
  const run = await f.auto.start();
  assert.equal((await f.auto.wait(run.id)).status, "paused");
  assert.deepEqual(f.inspected, [row(1).url]);
  assert.equal(f.auto.details(run.id)[0].status, "needs_review");
  assert.equal(f.controls.confirmations, 1);
  const restored = new BossAutopilot(f.workspace);
  assert.equal(restored.status(run.id)?.sent, 0);
  assert.equal(f.deliveries.list()[0].status, "uncertain");
  assert.equal(f.controls.confirmations, 1);
});

test("用户在模型尚未返回时停止本轮，迟到的判断不能发起投递", async (t) => {
  const f = await setup(t);
  const started = Promise.withResolvers<void>();
  const answer = Promise.withResolvers<void>();
  f.controls.judge = async () => {
    started.resolve();
    await answer.promise;
    return positive;
  };
  const run = await f.auto.start();
  await started.promise;
  f.auto.stop();
  answer.resolve();
  assert.equal((await f.auto.wait(run.id)).status, "ended");
  assert.equal(f.controls.previews, 0);
  assert.equal(f.controls.confirmations, 0);
  const names = operations(f.workspace).map((o) => o.name).filter((n) => n.includes("boss"));
  assert.deepEqual(names.filter((n) => /start|confirm|execute|send/.test(n)), []);
});

test("暂停保留同一轮、模型结果和位置，继续后只提交一次并分开统计待确认", async t => {
  const f = await setup(t);
  const analyzing = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  f.controls.pages = [[row(1), row(2), row(3)]];
  f.controls.judge = async ({messages}) => {
    const input = JSON.parse(messages[1].content);
    if (input.job.company === row(1).company) {
      analyzing.resolve();
      await release.promise;
      return {...positive, verdict: "partial_match"};
    }
    if (input.job.company === row(2).company) return {...positive, verdict: "insufficient"};
    return {...positive, verdict: "adjacent_match"};
  };
  const run = await f.auto.start(undefined, "balanced");
  await analyzing.promise;
  assert.match(f.auto.status()!.note, /正在分析 · 示例公司1 · Web 平台研发/);
  const paused = f.auto.setPaused(run.id, true);
  assert.equal(paused.status, "holding");
  release.resolve();
  await delay(35);
  assert.equal(f.controls.previews, 0);
  assert.equal((await f.auto.start(f.goal.id, "broad")).id, run.id);
  assert.deepEqual(bossRunProgress(f.auto.status()!), bossRunProgress(paused));
  assert.equal(f.auto.setPaused(run.id, false).strategy, "balanced");
  const complete = await f.auto.wait(run.id);
  assert.equal(complete.status, "finished", complete.note);
  assert.equal(complete.sent, 1);
  assert.equal(complete.skipped, 1);
  assert.equal(complete.pending, 1);
  assert.equal(bossRunProgress(complete).browsed, 3);
  assert.equal(f.auto.pendingItems(run.id)[0].company, row(2).company);
  assert.equal(f.auto.skipSummary(run.id)[0].kind, "strategy");
  assert.deepEqual(f.inspected, [row(1).url, row(2).url, row(3).url]);
  assert.equal(f.controls.confirmations, 1);
  assert.ok(f.modelRequests.every(r => r.messages[0].content.includes("均衡投递")));
  assert.throws(() => f.auto.setPaused(run.id, false), /已结束/);
});

test("预览阶段暂停可在同一会话重建未提交的预览", async t => {
  const f = await setup(t);
  const previewed = Promise.withResolvers<void>();
  f.controls.onPreview = () => {
    if (f.controls.previews === 1) {
      f.auto.setPaused(f.auto.status()!.id, true);
      previewed.resolve();
    }
  };
  const run = await f.auto.start(undefined, "broad");
  await previewed.promise;
  await delay(80);
  assert.equal(f.controls.confirmations, 0);
  assert.equal(f.auto.status()?.status, "holding");
  f.auto.setPaused(run.id, false);
  const done = await f.auto.wait(run.id);
  assert.equal(done.sent, 1, done.note);
  assert.equal(f.controls.confirmations, 1);
  assert.equal(f.deliveries.list().length, 1);
});

test("已提交后暂停会完成本岗回执核验，继续时不重发且只处理剩余岗位", async t => {
  const f = await setup(t);
  const submitted = Promise.withResolvers<void>();
  f.controls.pages = [[row(1), row(2)]];
  f.controls.onConfirm = () => {
    if (f.controls.confirmations === 1) {
      f.auto.setPaused(f.auto.status()!.id, true);
      submitted.resolve();
    }
  };
  const run = await f.auto.start();
  await submitted.promise;
  await delay(20);
  const held = f.auto.status()!;
  assert.equal(held.status, "holding", held.note);
  assert.equal(held.sent, 1);
  assert.equal(held.currentDeliveryId, undefined);
  assert.deepEqual(f.inspected, [row(1).url]);
  f.auto.setPaused(run.id, false);
  const result = await f.auto.wait(run.id);
  assert.equal(result.status, "finished", result.note);
  assert.equal(result.sent, 2);
  assert.equal(f.controls.confirmations, 2);
  assert.deepEqual(f.inspected, [row(1).url, row(2).url]);
});

test("暂停中结束本轮或切换会话都不能继续提交", async t => {
  const f = await setup(t);
  const first = await f.auto.start();
  f.auto.setPaused(first.id, true);
  f.auto.stop(first.id);
  assert.equal((await f.auto.wait(first.id)).status, "ended");
  assert.throws(() => f.auto.setPaused(first.id, false), /已结束/);
  const second = await f.auto.start();
  f.auto.setPaused(second.id, true);
  new Boss(f.workspace).useExecutor({ready: true, browserSessionId: "new-session"} as BossExecutor);
  assert.throws(() => f.auto.setPaused(second.id, false), /会话已变化/);
  assert.equal((await f.auto.wait(second.id)).status, "paused");
  assert.equal(f.controls.confirmations, 0);
});

test("原目标追加方向会实际逐个搜索，同一岗位跨关键词只联系一次，编号仅限当轮这份简历",async t=>{
  const f=await setup(t);
  const front=await f.workspace.createResume("前端版","项目经历\n使用 React 开发数据展示组件");
  const target=f.auto.saveDefault({directions:["前端实习"],resumeId:front.id,cities:["杭州"],
    exclude:["中介"],preferences:"上海优先",salary:{period:"month",min:18000}},"balanced");
  const expanded={goalId:target.id,preferences:"上海优先",extraDirections:["Web前端实习","全栈开发实习","前端实习"]};
  f.controls.pages=[[{...row(8),title:"Web前端实习生"}]];
  f.controls.judge=async({messages})=>{
    const data=JSON.parse(messages[1].content);
    assert.deepEqual(data.goal,{directions:["前端实习","Web前端实习","全栈开发实习"]});
    assert.deepEqual(data.evidence,[{evidenceId:1,jdQuote:"使用 React 开发 Web 应用",resumeQuote:"使用 React 开发数据展示组件"}]);
    assert.ok(!messages[1].content.includes("上海优先") && !messages[1].content.includes(resumeText));
    return {verdict:"adjacent_match",evidenceId:1};
  };
  const run=await f.auto.start(expanded);
  const done=await f.auto.wait(run.id);
  assert.deepEqual(done.goal.cities,target.cities);
  assert.deepEqual(done.goal.exclude,target.exclude);
  assert.deepEqual(done.goal.salary,target.salary);
  assert.equal(done.goal.preferences,target.preferences);
  assert.equal(done.status,"finished",done.note);
  assert.deepEqual(f.controls.searches,["前端实习","Web前端实习","全栈开发实习"]);
  assert.equal(done.sent,1);
  assert.equal(f.controls.confirmations,1);
  assert.deepEqual(f.inspected,[row(8).url]);
  assert.equal(f.auto.details(done.id)[0].resumeQuote,"使用 React 开发数据展示组件");
  assert.equal(f.auto.defaultGoalId(),target.id);
  assert.deepEqual(f.store.get("goal",target.id),target);
  await assert.rejects(f.auto.start({...expanded,extraDirections:Array.from({length:8},(_,i)=>"方向"+i)}));
  const saved=f.auto.saveDefault(expanded);
  assert.deepEqual(saved.directions,done.goal.directions);
  assert.equal(f.controls.confirmations,1);
});

test("错误的证据编号复核仍无效时不联系，不用本地初筛代替语义判断",async t=>{
  const f=await setup(t);
  f.controls.judge=async()=>({verdict:"match",evidenceId:99});
  const run=await f.auto.start(undefined,"broad");
  const done=await f.auto.wait(run.id);
  assert.equal(done.skipped,1);
  assert.equal(f.auto.details(run.id)[0].skipKind,"invalid_review");
  assert.equal(f.modelRequests.length,2);
  assert.equal(f.controls.confirmations,0);
});
