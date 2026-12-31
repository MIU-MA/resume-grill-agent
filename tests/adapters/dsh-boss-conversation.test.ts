import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { setImmediate } from "node:timers/promises";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { BossConversation, bossChatIntent } from "../../src/adapters/dsh/boss/conversation.js";
import { apply as applyClient, Card, cardToolNames, CommandSummary } from "../../src/adapters/dsh/client.js";
import { mount } from "../../src/adapters/dsh/host.js";
import { bossView } from "../../src/adapters/dsh/bridge/views.js";
import { operations } from "../../src/core/operations.js";
import { Boss } from "../../src/core/boss/session.js";
import { BossAutopilot } from "../../src/core/boss/autopilot.js";
import { Workspace } from "../../src/core/workspace.js";
import type { BossExecutor } from "../../src/infrastructure/boss-executor/index.js";
import { Store } from "../../src/infrastructure/sqlite-store.js";

test("只接收单独的投递指令，支持显式选目标和叫停", () => {
  const id = randomUUID();
  assert.deepEqual(bossChatIntent(`帮我去 boss 投简历 目标 ${id}`), { action: "start", goalId: id });
  assert.equal(bossChatIntent("帮我去BOSS投简历！")?.action, "start");
  assert.equal(bossChatIntent("停止 BOSS 投递")?.action, "stop");
  assert.equal(bossChatIntent("查看BOSS投递进度")?.action, "status");
  assert.deepEqual(bossChatIntent("去 BOSS 投前端开发，上海优先，广泛投递"), {
    action: "start", request: { directions: ["前端开发"], preferences: "上海优先" }, strategy: "broad",
  });
  assert.deepEqual(bossChatIntent("帮我去BOSS投简历，精准投递"), {action: "start", goalId: undefined, strategy: "precise"});
  assert.notEqual(bossChatIntent("能否去 BOSS 投前端开发，广泛投递")?.action, "start");
  for (const line of ["“帮我去BOSS投简历”", "能帮我去BOSS投简历吗？", "不要帮我去BOSS投简历", "帮我去BOSS投简历 目标 不存在", "/resume-grill 帮我去BOSS投简历"])
    assert.equal(bossChatIntent(line), undefined);
});

test("用户一句话指定职责、城市、软偏好和明确的限制", () => {
  assert.deepEqual(bossChatIntent("帮我在 BOSS 直聘投简历"), { action: "start", goalId: undefined });
  assert.deepEqual(bossChatIntent("用现有简历帮我投上海的前端岗位"), {
    action: "start", request: { directions: ["前端"], cities: ["上海"] },
  });
  assert.deepEqual(bossChatIntent("用我现有的简历去 BOSS 投前端开发，上海优先"), {
    action: "start", request: { directions: ["前端开发"], preferences: "上海优先" },
  });
  assert.deepEqual(bossChatIntent("请帮我在 BOSS 上投重庆的产品经理，排除外包，月薪不低于20K"), {
    action: "start", request: { directions: ["产品经理"], cities: ["重庆"], exclude: ["外包"],
      salary: {period: "month", min: 20000} },
  });
  assert.deepEqual(bossChatIntent("去BOSS投舟山市的机械工程师"), {
    action: "start", request: { directions: ["机械工程师"], cities: ["舟山"] },
  });
  assert.deepEqual(bossChatIntent("去BOSS投上海市场运营"), {
    action: "start", request: { directions: ["市场运营"], cities: ["上海"] },
  });
  for (const [title, suffix] of [["风控", "岗位"], ["量化策略", "职位"], ["个贷风控", "岗"]]) {
    assert.deepEqual(bossChatIntent(`用现有简历帮我投上海的${title}${suffix}`), {
      action: "start", request: { directions: [title], cities: ["上海"] },
    });
  }
});

test("否定、询问、引用和不能完整解析的附加条件均不能授权", () => {
  for (const text of [
    "那就按这个改吧，工作台能直接启动，聊天也能一句话投，先别真投。",
    "用现有简历帮我投上海的前端岗位，先别真投", "用现有简历帮我投上海的前端岗位吗",
    "用现有简历帮我投上海的前端岗位，不要投递", "如果我说用现有简历帮我投上海的前端岗位",
    "“用现有简历帮我投上海的前端岗位”", "用现有简历帮我投上海的前端岗位\n这只是例子",
    "帮我去 BOSS 投前端，投完发邮件", "去 BOSS 投上海的前端岗位，只投杭州",
    "帮我去 BOSS 投前端开发，最多投一个", "帮我去BOSS投前端开发，只看全职",
    "用现有简历帮我投上海的前端岗位，暂时不要真正启动",
    "帮我去BOSS投先不投的前端岗位", "用现有简历帮我投不加班前端工程师",
    "去 BOSS 投前端开发，只投实习", "去 BOSS 投工资30K以上的机械工程师",
    "用现有简历帮我投几个岗位", "用现有简历帮我投这个职位", "去 BOSS 投上海的合适的岗位",
    "去 BOSS 投上海的三个风控岗位", "去 BOSS 投上海的远程风控岗位", "去 BOSS 投月入20K的岗位",
    "去 BOSS 投上海的岗位", "去 BOSS 投上海的两种职位",
    "去 BOSS 投上海的优质岗位", "去 BOSS 投符合心意的岗位",
  ]) assert.notEqual(bossChatIntent(text)?.action, "start", text);
  assert.equal(bossChatIntent("去 BOSS 投前端开发，只考虑每周到岗四天的岗位")?.action, "clarify");
});

test("DSH 只把实时用户 RPC 原话转入人工命令，不响应模型、旧消息、引用或恢复", async () => {
  const chat = new BossConversation({} as Workspace);
  const lines: string[] = [];
  const history: any[] = [];
  const session = {
    firstLiveSeq: 0,
    eventAt: (seq: number) => history[seq],
    snapshotEvents: (from: number, to: number) => history.slice(from, to),
  };
  const agent = { session, inject: () => {} };
  let listener!: (session: typeof agent.session, event: any) => void;
  let initiator: unknown;
  let root = true;
  chat.listen({
    agents: { roots: () => root ? [agent] : [], currentInitiator: () => initiator },
    commands: { execute: async (_agent, line) => { lines.push(line); } },
    on: (name, fn) => { assert.equal(name, "session/event"); listener = fn; return () => {}; },
  });
  const message = () => ({ id: randomUUID(), role: "user", source: { kind: "user", rpcId: randomUUID() },
    content: [{ type: "text", text: "帮我去BOSS投简历" }] });
  const insert = (item: any) => {
    const event = { seq: history.length, type: "agent/inbox/spliced", data: { inserted: [item] } };
    history.push(event);
    listener(session, event);
    return event;
  };
  const original = message();
  const origEvent = insert(original);
  listener(session, origEvent);
  insert(original);
  insert({ ...message(), source: { kind: "tool", rpcId: randomUUID() } });
  insert({ ...message(), source: { kind: "resume-grill", rpcId: randomUUID() } });
  insert({ ...message(), source: { kind: "user" } });
  insert({ ...message(), role: "assistant" });
  insert({ ...message(), content: [{ type: "text", text: "帮我去BOSS投简历" }, { type: "image" }] });
  initiator = agent;
  insert(message());
  initiator = undefined;
  root = false;
  insert(message());
  root = true;
  session.firstLiveSeq = history.length + 1;
  insert(message());
  listener(session, { ...origEvent, seq: history.length });
  insert({ ...message(), content: [{ type: "text", text: "停止BOSS投递" }] });
  insert({ ...message(), content: [{ type: "text", text: "用现有简历帮我投上海的前端岗位" }] });
  await setImmediate();
  assert.deepEqual(lines, ["/resume-grill 帮我去BOSS投简历", "/resume-grill 停止BOSS投递", "/resume-grill 用现有简历帮我投上海的前端岗位"]);
});

test("工作台启动和默认设置只接受根会话的直接用户操作", async () => {
  const root = { session: { firstLiveSeq: 0, eventAt: () => undefined, snapshotEvents: () => [] }, inject: () => {} };
  let initiator: unknown;
  let command!: (args: {rawInput: string; agent: typeof root; signal: AbortSignal}) =>
    Promise<{kind: string; text: string}>;
  const workspace = { capabilities: ["boss"], store: { list: () => [] } } as unknown as Workspace;
  mount({
    agents: { roots: () => [root], currentInitiator: () => initiator },
    tools: { register: () => () => {} },
    commands: { register: spec => { command = spec.handler; return () => {}; } },
    systemPrompt: { section: () => () => {} },
    effect: effect => effect(),
  }, workspace);
  const invoke = (rawInput: string, agent = root) => command({rawInput, agent, signal: new AbortController().signal});
  for (const action of ["boss-autopilot-start", "boss-autopilot-default", "boss-autopilot-resume"]) {
    const input = {action, surface: "workbench"};
    initiator = root;
    assert.match((await invoke(JSON.stringify(input))).text, /主会话的 BOSS 工作台/);
    initiator = undefined;
    assert.match((await invoke(JSON.stringify(input), {...root})).text, /主会话的 BOSS 工作台/);
    assert.match((await invoke(JSON.stringify({...input, cardId: "old-card"}))).text, /主会话的 BOSS 工作台/);
    assert.match((await invoke(JSON.stringify({action}))).text, /主会话的 BOSS 工作台/);
  }
  assert.match((await invoke("用现有简历帮我投上海的前端岗位", {...root})).text, /DSH 主会话/);
  assert.match((await invoke("去 BOSS 投前端开发，只考虑每周到岗四天的岗位")).text, /请明确这轮/);
});

test("新版 DSH 通过实时主会话保存默认目标，服务缺失、子会话或旧身份不能授权", async t => {
  const directory = await mkdtemp(join(tmpdir(), "dsh-boss-root-"));
  const store = new Store(directory);
  t.after(async () => { store.close(); await rm(directory, {recursive: true, force: true}); });
  const workspace = new Workspace(store, undefined, undefined, ["boss"]);
  const resume = await workspace.createResume("主简历", "项目经历\n参与前端开发");
  const root = { session: { id: randomUUID(), firstLiveSeq: 0, eventAt: () => undefined, snapshotEvents: () => [] },
    inject: () => {} };
  const child = { ...root, session: { ...root.session, id: randomUUID() } };
  let initiator: unknown;
  let detached = false;
  let dispose!: () => void;
  let bind!: () => void;
  let command!: (args: {rawInput: string; agent: typeof root; signal: AbortSignal}) =>
    Promise<{kind: string; text: string}>;
  mount({
    agents: { get: id => [root, child].find(a => a.session.id === id), currentInitiator: () => initiator },
    inject(services, register) {
      assert.deepEqual(services, ["subagents"]);
      bind = () => register({
        subagents: { rootOf: () => {
          if (detached) throw new Error("no active runtime owner");
          return root;
        } },
        effect: fn => { dispose = fn(); },
      });
    },
    tools: { register: () => () => {} },
    commands: { register: spec => { command = spec.handler; return () => {}; } },
    systemPrompt: { section: () => () => {} },
    effect: effect => effect(),
  }, workspace);
  const invoke = (rawInput: string, agent = root) => command({rawInput, agent, signal: new AbortController().signal});
  const save = JSON.stringify({action:"boss-autopilot-default", surface:"workbench", strategy:"broad",
    target:{directions:["前端开发"], preferences:"上海优先", resumeId:resume.id}});
  const denied = /主会话的 BOSS 工作台/;
  assert.match((await invoke(save)).text, denied);
  bind();
  for (const action of ["boss-autopilot-start", "boss-autopilot-default", "boss-autopilot-resume"]) {
    const input = JSON.stringify({...JSON.parse(save), action});
    assert.match((await invoke(input, child)).text, denied);
    assert.match((await invoke(input, {...root})).text, denied);
    assert.match((await invoke(input, {...root, session:{...root.session}})).text, denied);
    initiator = root;
    assert.match((await invoke(input)).text, denied);
    initiator = undefined;
  }
  detached = true;
  assert.match((await invoke(save)).text, denied);
  detached = false;
  assert.equal(store.list("goal").length, 0);
  assert.equal((await invoke(save)).kind, "success");
  const view = bossView(workspace);
  assert.equal(view.defaultStrategy, "broad");
  assert.equal(view.goals.find(g => g.id === view.defaultGoalId)?.preferences, "上海优先");
  assert.match((await invoke("查看BOSS投递进度")).text, /没有 BOSS 自动投递记录/);
  assert.match((await invoke("查看BOSS投递进度", child)).text, /DSH 主会话/);
  dispose();
  assert.match((await invoke(save)).text, denied);
  assert.equal(store.list("boss-autopilot").length, 0);
});

test("未保存目标时，用户原话经挂载的命令启动一轮，工作台和恢复视图读取同一轮", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "dsh-boss-chat-"));
  const store = new Store(directory);
  t.after(async () => { store.close(); await rm(directory, {recursive: true, force: true}); });
  const workspace = new Workspace(store, undefined, undefined, ["boss"], {
    enabled: () => true, currentMeta: () => ({model: "fixture", isLoopback: true}),
    completeJson: async () => assert.fail("空搜索结果不应请求判断模型"),
    verify: async () => assert.fail("不应连接模型"),
  });
  const resume = await workspace.createResume("测试主简历", "项目经历\n使用测试数据进行风控分析");
  const requests: string[] = [];
  new Boss(workspace).useExecutor({
    ready: true, browserSessionId: "test-chat",
    async request(path: string, input: {query: string}) {
      requests.push(path);
      assert.equal(path, "/search");
      assert.equal(input.query, "风控");
      return {state: "empty", query: input.query, readId: "empty-search", jobs: []};
    },
  } as unknown as BossExecutor);

  const history: any[] = [];
  const session = {id: randomUUID(), firstLiveSeq: 0, eventAt: (seq: number) => history[seq],
    snapshotEvents: (from: number, to: number) => history.slice(from, to)};
  const worker = new BossAutopilot(workspace);
  let startedRun: string | undefined;
  const root = {session, inject() { startedRun = worker.status()?.id; }};
  let listen!: (source: typeof session, event: any) => void;
  let dispose!: () => void;
  type Result = {kind: string; text: string};
  let command!: (input: {rawInput: string; agent: typeof root; signal: AbortSignal}) => Promise<Result>;
  const calls: Promise<Result>[] = [];
  mount({
    agents: {get: id => id === session.id ? root : undefined, currentInitiator: () => undefined},
    inject: (_services, bind) => bind({subagents: {rootOf: () => root}, effect: fn => { dispose = fn(); }}),
    on: (_name, callback) => { listen = callback; return () => {}; },
    commands: {
      register(spec) { command = spec.handler; return () => {}; },
      async execute(agent, line, _attachments, signal) {
        assert.ok(line.startsWith("/resume-grill "));
        assert.strictEqual(agent, root);
        const result = command({rawInput: line.slice("/resume-grill ".length), agent, signal});
        calls.push(result);
        return result;
      },
    },
    tools: {register: () => () => {}}, systemPrompt: {section: () => () => {}}, effect: fn => fn(),
  }, workspace);
  const message = {id: randomUUID(), role: "user", source: {kind: "user", rpcId: randomUUID()},
    content: [{type: "text", text: "用现有简历帮我投上海的风控岗位"}]};
  const event = {seq: 0, type: "agent/inbox/spliced", data: {inserted: [message]}};
  history.push(event);
  listen(session, event);
  await setImmediate();
  assert.equal(calls.length, 1);
  assert.match((await calls[0]).text, /已完成.*风控.*已投 0/s);
  const run = worker.status()!;
  assert.equal(run.id, startedRun);
  assert.equal(run.goal.resumeId, resume.id);
  assert.deepEqual(run.goal.cities, ["上海"]);
  assert.deepEqual(store.list("goal"), []);
  const view = bossView(workspace).automatic!;
  const tick = await command({rawInput: JSON.stringify({action: "boss-autopilot-tick"}), agent: root, signal: new AbortController().signal});
  assert.deepEqual(JSON.parse(tick.text), view);
  assert.deepEqual([view.goal, view.status, view.sent], ["风控", "finished", 0]);

  session.firstLiveSeq = history.length;
  listen(session, event);
  const replay = {...event, seq: history.length};
  history.push(replay);
  listen(session, replay);
  const restored = await command({rawInput: JSON.stringify({action: "restore", reference: {action: "boss"}}),
    agent: root, signal: new AbortController().signal});
  await setImmediate();
  assert.deepEqual(JSON.parse(restored.text).automatic, view);
  const queued = {...event, seq: history.length, data: {inserted: [
    {...message, source: {kind: "user", rpcId: randomUUID()}},
  ]}};
  history.push(queued);
  listen(session, queued);
  dispose();
  await setImmediate();
  assert.equal(calls.length, 1);
  assert.equal(store.list("boss-autopilot").length, 1);
  assert.deepEqual(requests, ["/search"]);
});

test("明确列出多个方向可共用本轮限定条件，分方向城市或含糊附加项需要核对",()=>{
  assert.deepEqual(bossChatIntent("去 BOSS 投前端开发实习生、全栈开发实习生，上海优先，广泛投递"),{
    action:"start",strategy:"broad",request:{directions:["前端开发实习生","全栈开发实习生"],preferences:"上海优先"},
  });
  for (const command of ["去 BOSS 投上海前端开发、杭州全栈开发","去 BOSS 投前端开发、别的也行",
    "去 BOSS 投前端开发、先别真正启动","去 BOSS 投前端开发、全栈开发吗"]) {
    assert.notEqual(bossChatIntent(command)?.action,"start");
  }
});

test("DSH 命令摘要与工具摘要覆盖自然语言 BOSS 指令、全部核对卡工具与卡片身份键", async (t) => {
  (globalThis as any).__NATIVE_CSS__ ??= "";
  const renderCommand = (node: unknown) =>
    renderToStaticMarkup(createElement(CommandSummary, { node }));

  assert.match(renderCommand({ args: "用现有简历帮我投上海的前端岗位" }), /正在处理 BOSS 投递指令/);
  const report = "已完成 · 前端（上海）\n跳过 2 个 · 地点不符\n已投 · 示例公司 / 前端开发：匹配";
  const successHtml = renderCommand({
    args: "用现有简历帮我投上海的前端岗位",
    outcome: { kind: "success", text: report },
  });
  assert.match(successHtml, /white-space:pre-wrap/);
  assert.match(successHtml, /跳过 2 个 · 地点不符/);
  assert.doesNotMatch(successHtml, /参数无效/);

  assert.match(
    renderCommand({
      args: "去 BOSS 投前端开发，只考虑每周到岗四天的岗位",
      outcome: { kind: "success", text: "请明确这轮要投的岗位和条件" },
    }),
    /请明确这轮要投的岗位和条件/,
  );
  assert.match(
    renderCommand({
      args: "查看 BOSS 投递进度",
      outcome: { kind: "error", text: "请先打开并连接 BOSS 浏览器。" },
    }),
    /role="alert".*求职操作未完成：请先打开并连接 BOSS 浏览器。/,
  );

  assert.equal(renderCommand({ args: "", outcome: { kind: "success", text: '{"kind":"workspace"}' } }), "<p>求职资料已更新。</p>");
  assert.match(
    renderCommand({
      args: JSON.stringify({ action: "prepare" }),
      outcome: { kind: "success", text: JSON.stringify({ kind: "application", application: { status: "prepared" } }) },
    }),
    /投递记录已更新：待确认，未发送/,
  );
  assert.equal(renderCommand({ args: JSON.stringify({ action: "boss-autopilot-tick" }), outcome: { kind: "success", text: "{}" } }), "");
  assert.equal(renderCommand({ args: JSON.stringify({ action: "restore" }), outcome: { kind: "success", text: "{}" } }), "");
  assert.equal(renderCommand({ args: JSON.stringify({ action: "workspace", surface: "workbench" }), outcome: { kind: "success", text: "{}" } }), "");
  assert.match(renderCommand({ args: "随意非JSON参数", outcome: { kind: "error", text: "Unexpected token" } }), /求职操作参数无效/);

  const registeredSlots: Array<{ name: string; key?: string; id?: string }> = [];
  applyClient({
    effect: (fn: () => unknown) => fn(),
    sessions: {
      list: { getSnapshot: () => ({ byId: {} }), subscribe: () => () => {} },
      retainAgentScope: () => () => {},
    },
    remote: { $on: () => () => {}, credentials: {}, commands: {}, workspaceFiles: {} },
    configForms: { get: () => ({ subscribe: () => () => {}, getSnapshot: () => ({ status: "loading", writable: false }), mutate: async () => false }) },
    layout: { closeRightbar() {}, selectPanel() {} },
    fileUpload: { upload: async () => ({ ok: false, error: { message: "unused" } }) },
    sidebarRight: { openResource() {}, openTab() {} },
    sidebarRightTabs: { register: () => () => {} },
    slots: {
      inject: (_name: string, register: () => unknown) => register(),
      register: (spec: { name: string; key?: string; id?: string }) => {
        registeredSlots.push(spec);
        return () => {};
      },
    },
  });
  const toolViewKeys = new Set(
    registeredSlots.filter((item) => item.name === "tool.call.toolview").map((item) => item.key),
  );
  const directory = await mkdtemp(join(tmpdir(), "dsh-client-tools-"));
  const store = new Store(directory);
  t.after(async () => {
    store.close();
    await rm(directory, { recursive: true, force: true });
  });
  const workspace = new Workspace(store);
  const cardless = new Set([
    "hr_screen",
    "save_resume_version",
    "execute_application",
    "application_history",
    "start_form_run",
    "plan_form_fill",
    "verify_form_fill",
    "application_form_context",
  ]);
  const expectedTools = operations(workspace)
    .map((op) => op.name)
    .filter((name) => !cardless.has(name));
  assert.equal(cardToolNames.length, 27);
  assert.deepEqual(new Set(cardToolNames), new Set(expectedTools));
  assert.deepEqual(toolViewKeys, new Set(expectedTools.map((name) => `resume_grill_${name}`)));

  const bossCard = Card({
    callId: "call-boss",
    block: { meta: { resumeGrill: { ...bossView(workspace), groupFocus: "group-1" } } },
    act: async () => null,
    ask: async () => undefined,
    openFile() {},
  });
  assert.equal(bossCard.key, "boss:group-1");
  const careerCard = Card({
    callId: "call-career",
    block: {
      meta: {
        resumeGrill: {
          v: 1,
          kind: "workspace",
          careerRead: { id: "job-42", company: "示例", role: "前端", jd: "React", sourceUrl: "https://example.com" },
        },
      },
    },
    act: async () => null,
    ask: async () => undefined,
    openFile() {},
  });
  assert.equal(careerCard.key, "career:job-42");
});
