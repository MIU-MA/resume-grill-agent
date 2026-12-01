import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { Store } from "../../src/infrastructure/sqlite-store.js";
import { Workspace } from "../../src/core/workspace.js";
import { Careers, scanPositions } from "../../src/core/careers.js";
import { extractCareerEmails } from "../../src/infrastructure/careers/public-page.js";
import { readRecruitingDetail } from "../../src/infrastructure/careers/career-reader.js";
test("官网列表每次实时读取，JD 更新独立保存，不用邮箱或简历才能查看", async (t) => {
  const home = await mkdtemp(join(tmpdir(), "career-live-test-")),
    store = new Store(home),
    workspace = new Workspace(store);
  t.after(async () => {
    store.close();
    await rm(home, { recursive: true, force: true });
  });
  let calls = 0;
  const page = () => ({
    url: "https://example.com/jobs/1",
    title: "AI应用工程师",
    role: "AI应用工程师",
    company: "示例公司",
    emails: [],
    recommendedEmail: "",
    notes: [],
    jobDescription: calls === 1 ? "负责应用开发。" : "负责应用开发与测试。",
  });
  const careers = new Careers(
    workspace,
    async () => {
      calls++;
      return { links: [], pagesRead: 1, notes: [], pages: [page()] };
    },
    async () => page(),
  );
  await careers.scan("https://example.com/jobs");
  await careers.scan("https://example.com/jobs");
  assert.equal(calls, 2);
  assert.equal(store.list("career-scan").length, 2);
  assert.equal(store.list("job").length, 2);
  const current = await careers.read("https://example.com/jobs/1");
  assert.match(current.jd, /测试/);
  assert.equal(current.recipient, undefined);
  assert.equal(store.list("resume").length, 0);
  assert.equal(workspace.history().length, 0);
  const failed = await new Careers(workspace, async () => {
    throw new Error("公开接口不可用");
  }).scan("https://example.com/jobs");
  assert.equal(failed.error, "公开接口不可用");
  assert.equal(store.list("job").length, 2);
});

test("同一官网链接精确选择岗位，名单换序、重名或过期编号均不会误选", async t => {
  const url = "https://example.com/join/";
  const home = await mkdtemp(join(tmpdir(), "career-selection-"));
  const store = new Store(home);
  t.after(async () => {
    store.close();
    await rm(home, { recursive: true, force: true });
  });
  const workspace = new Workspace(store);
  const posting = (title: string, description: string) =>
    ({ "@type": "JobPosting", title, description, hiringOrganization: { name: "示例公司" } });
  let postings = [
    posting("AI 工程师", "负责训练模型并评估模型精度。"),
    posting("前端工程师", "负责实现 React 页面和浏览器性能优化。"),
  ];
  const page = () => extractCareerEmails(
    `<script type="application/ld+json">${JSON.stringify(postings)}</script>`, url,
  );
  const detail = () => readRecruitingDetail(url, {
    static: async () => page(),
    browser: async () => assert.fail("应保留静态多岗位列表"),
  });
  const careers = new Careers(workspace,
    async () => ({ links: [], pages: [page()], notes: [], pagesRead: 1 }), detail);
  const scan = await careers.scan(url);
  const positions = scan.positions!;
  assert.deepEqual(positions.map(p => p.role), ["AI 工程师", "前端工程师"]);
  assert.ok(positions.every(p => p.jobId));
  assert.deepEqual(scanPositions({ ...scan, positions: undefined }, store.list("job")), positions);
  const choice = await careers.readOrChoose(url);
  assert.ok("status" in choice && choice.status === "selection_required");
  assert.deepEqual(choice.positions, positions);
  await assert.rejects(careers.read(url), /选择具体岗位/);

  postings.reverse();
  const selected = await careers.read(url, positions[1]);
  assert.equal(selected.id, positions[1].jobId);
  assert.match(selected.jd, /React/);
  assert.doesNotMatch(selected.jd, /训练模型/);
  assert.equal((await careers.read(url, { role: selected.role })).id, selected.id);
  await assert.rejects(careers.read(url, { jobId: selected.id, role: "AI 工程师" }), /不符/);
  await assert.rejects(careers.read("https://example.com/other", { jobId: selected.id }), /不符/);

  const [ai] = positions;
  postings[1] = posting(ai.role, "负责训练模型并评估精度，维护评估工作流。");
  const expanded = await careers.read(url, ai);
  assert.match(expanded.jd, /评估工作流/);
  assert.notEqual(expanded.id, ai.jobId);
  assert.doesNotMatch(store.get<{ jd: string }>("job", ai.jobId!).jd, /评估工作流/);

  postings.push(posting("前端工程师", "维护小程序工程与组件。"));
  const duplicate = await careers.readOrChoose(url, { role: selected.role });
  assert.ok("status" in duplicate);
  assert.equal((await careers.read(url, { jobId: selected.id })).id, selected.id);
  postings = [postings[2]];
  const stale = await careers.readOrChoose(url, { jobId: selected.id });
  assert.ok("status" in stale && stale.status === "selection_required");
  assert.notEqual(stale.positions[0].jobId, selected.id);
  assert.deepEqual(store.list("application"), []);
});
