import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { Workspace } from "../../src/core/workspace.js";
import { Store } from "../../src/infrastructure/sqlite-store.js";
import { composerCommand } from "../../src/adapters/dsh/composer/command.js";
import { nativeControls } from "../../src/adapters/dsh/bridge/controls.js";
import {
  rememberInterruptedComposition, takeInterruptedComposition,
} from "../../src/adapters/dsh/composer/interrupted-composition.js";
import { blankComposition, type CompositionInput } from "../../src/domain/resume/composition.js";

const draft: CompositionInput = {
  value: {...blankComposition(), skills: "React 组件开发", summary: "本地草稿中的测试内容"},
  photo: null, template: "classic",
};

test("被宿主打断的编辑仅可在同会话恢复一次，替换后不受旧定时器影响，逾时即清除", t => {
  t.mock.timers.enable({apis: ["setTimeout"]});
  const state = {value: draft.value, template: draft.template, raw: "", photos: [], selected: null};
  rememberInterruptedComposition("one", state);
  assert.equal(takeInterruptedComposition("two"), undefined);
  assert.deepEqual(takeInterruptedComposition("one"), state);
  assert.equal(takeInterruptedComposition("one"), undefined);
  rememberInterruptedComposition("one", state);
  rememberInterruptedComposition("two", state);
  t.mock.timers.tick(1000);
  const changed = {...state, value: {...draft.value, extra: "修改后"}};
  rememberInterruptedComposition("one", changed);
  t.mock.timers.tick(15 * 60_000 - 1000);
  assert.deepEqual(takeInterruptedComposition("one"), changed);
  assert.equal(takeInterruptedComposition("two"), undefined);
});

test("DSH 重新加载界面模块后，只有原页面与原会话能取回未提交的草稿", async t => {
  t.mock.timers.enable({apis: ["setTimeout", "Date"], now: 1_000});
  const old = Object.getOwnPropertyDescriptor(globalThis, "document");
  const page = {};
  const moduleFor = async (document: object, generation: number) => {
    Object.defineProperty(globalThis, "document", {configurable: true, value: document});
    const url = new URL("../../src/adapters/dsh/composer/interrupted-composition.ts", import.meta.url);
    url.searchParams.set("generation", String(generation));
    return import(url.href) as Promise<typeof import("../../src/adapters/dsh/composer/interrupted-composition.js")>;
  };
  t.after(() => {
    if (old) Object.defineProperty(globalThis, "document", old);
    else Reflect.deleteProperty(globalThis, "document");
  });
  const state = {value: draft.value, template: draft.template, raw: "", photos: [], selected: null};
  const initial = await moduleFor(page, 1);
  initial.rememberInterruptedComposition("a", state);
  const foreign = await moduleFor({}, 2);
  assert.equal(foreign.takeInterruptedComposition("a"), undefined);
  const restored = await moduleFor(page, 3);
  assert.notEqual(restored, initial);
  assert.equal(restored.takeInterruptedComposition("b"), undefined);
  assert.deepEqual(restored.takeInterruptedComposition("a"), state);
  assert.equal(initial.takeInterruptedComposition("a"), undefined);
  initial.rememberInterruptedComposition("a", state);
  t.mock.timers.setTime(16 * 60_000);
  assert.equal(restored.takeInterruptedComposition("a"), undefined, "挂起超过有效期也不恢复");
});

async function setup(t: TestContext) {
  const home = await mkdtemp(join(tmpdir(), "rg-native-composer-"));
  const store = new Store(home);
  const workspace = new Workspace(store);
  let agent = false;
  const command = composerCommand(workspace, () => agent);
  const invoke = (rawInput: string, id = "current") => command.definition.handler({
    rawInput, agent: {id}, signal: new AbortController().signal,
  });
  const pendingFiles = async () => (await readdir(home)).filter(n => n.startsWith("preview-"));
  t.after(async () => {
    await command.close();
    store.close();
    await rm(home, {recursive: true, force: true});
  });
  return {workspace, command, invoke, pendingFiles, asAgent: () => {agent = true;}};
}

test("DSH 表单禁止代理调用且不记录输入，非法请求不回显简历内容", async t => {
  const {command, workspace, invoke, asAgent} = await setup(t);
  assert.equal(command.definition.recordInput, false);
  for (const raw of [
    JSON.stringify({action: "create", draft, approval: true}),
    JSON.stringify({action: "create", draft: {...draft, template:"bad"}}),
    JSON.stringify({action: "execute", draft}),
    "invalid" + draft.value.summary,
  ]) {
    const response = await invoke(raw);
    assert.equal(response.kind, "error");
    assert.ok(!response.text.includes(draft.value.summary));
  }
  asAgent();
  for (const action of ["load", "create", "preview"]) {
    const response = await invoke(JSON.stringify({action, draft}));
    assert.equal(response.kind, "error");
    assert.match(response.text, /在求职工作台/);
  }
  assert.equal(workspace.listResumes().length, 0);
  assert.deepEqual(workspace.history(), []);
});

test("DSH 只返回临时文件引用，其他会话不能释放该引用，关闭插件清理未读取文件", async t => {
  const {command, invoke, pendingFiles} = await setup(t);
  const saved = await invoke(JSON.stringify({action:"create", draft}));
  const {resumeId} = JSON.parse(saved.text);
  assert.ok(resumeId);
  const source = await invoke(JSON.stringify({action: "load", sourceId: resumeId}));
  assert.ok(!source.text.includes(draft.value.summary));
  const {file} = JSON.parse(source.text);
  const release = JSON.stringify({action: "release", id: file.id});
  await invoke(release, "someone-else");
  assert.equal(JSON.parse(await readFile(file.path, "utf8")).value.summary, draft.value.summary);
  await invoke(release);
  assert.deepEqual(await pendingFiles(), []);
  await invoke(JSON.stringify({action: "load"}));
  assert.equal((await pendingFiles()).length, 1);
  await command.close();
  assert.deepEqual(await pendingFiles(), []);
});

test("宿主和客户端通过校验过的临时文件预览，读取中止或被改动时也会清理", async t => {
  const {workspace, invoke, pendingFiles} = await setup(t);
  let tamper = false;
  const releases: Promise<unknown>[] = [];
  const controls = nativeControls({remote: {
    commands: {
      async execute(id: string, line: string) {
        const [command, ...parts] = line.split(" ");
        assert.equal(command, "/resume-grill-compose");
        const raw = parts.join(" ");
        const pending = invoke(raw, id);
        if (JSON.parse(raw).action === "release") releases.push(pending);
        const result = await pending;
        assert.ok(!result.text.includes(draft.value.summary));
        return {ok: true, value: {result}};
      },
    },
    workspaceFiles: {
      async readBytes(id: string, path: string, {range}: {range: {offset: number; length: number}}) {
        const all = await readFile(path);
        const end = range.offset + range.length;
        const data = all.subarray(range.offset, end);
        if (tamper) data[0] ^= 1;
        return {ok:true, value: {data, version: id, eof: end === all.length}};
      },
    },
  }}, "current", "workbench").composer;
  const signal = new AbortController().signal;
  const preview = await controls.preview(draft, signal);
  assert.match(preview.url, /^blob:/);
  URL.revokeObjectURL(preview.url);
  assert.equal(workspace.listResumes().length, 0);
  const id = await controls.create(draft, preview.pdfHash);
  assert.equal(workspace.resume(id).pdfHash, preview.pdfHash);
  assert.deepEqual((await controls.load(id, signal)).value, draft.value);
  tamper = true;
  await assert.rejects(controls.load(id, signal), /预览已变化/);
  await assert.rejects(controls.load(id, AbortSignal.abort()), {name: "AbortError"});
  await Promise.all(releases);
  assert.deepEqual(await pendingFiles(), []);
  assert.deepEqual(workspace.history(), []);
});
