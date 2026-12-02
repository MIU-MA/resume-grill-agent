import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, writeFile, readFile, rm } from "node:fs/promises";
import { join, dirname, basename } from "node:path";
import { tmpdir } from "node:os";
import { Store } from "../../src/infrastructure/sqlite-store.js";
import { Workspace } from "../../src/core/workspace.js";
import { Tasks } from "../../src/core/tasks.js";
import { discoverRecruitingPage } from "../../src/infrastructure/careers/career-reader.js";
import { discoverCareers } from "../../src/infrastructure/careers/career-discovery.js";
import { discoverTencentCareers } from "../../src/infrastructure/careers/tencent-careers.js";
import {
  extractCareerEmails,
  isPublicAddress,
  readCareerPage,
} from "../../src/infrastructure/careers/public-page.js";

async function setup(t: any) {
  const home = await mkdtemp(join(tmpdir(), "resume-task-test-"));
  const store = new Store(home),
    workspace = new Workspace(store);
  t.after(async () => {
    store.close();
    if (
      dirname(home) === tmpdir() &&
      basename(home).startsWith("resume-task-test-")
    )
      await rm(home, { recursive: true, force: true, maxRetries: 5 });
  });
  const path = join(home, "resume.txt");
  await writeFile(path, "测试用户\n项目经历\n- 负责 Go API 开发与测试。");
  const resume = await workspace.importResume(path);
  return { store, workspace, resume };
}
const page = (
  role: string,
  company = "公司甲",
  email = "hr@example.com",
  jd = "杭州，负责 Go API 开发与测试。",
) =>
  extractCareerEmails(
    `<html><title>${company}</title><script type="application/ld+json">${JSON.stringify({ "@type": "JobPosting", title: role, hiringOrganization: { name: company }, description: jd })}</script><h1>${role}</h1><p>招聘邮箱：<a href="mailto:${email}">${email}</a></p></html>`,
    "https://example.com/jobs/1",
  );

test("官网按保存的期望薪资查找，逐职位核验广告报价并在准备时重新筛选", async (t) => {
  const f = await setup(t);
  const posting = (title: string, description: string, rate?: number, currency = "CNY") => ({
    "@type": "JobPosting", title, description: "负责 Go API 开发与测试。<p>" + description + "</p>",
    ...(rate && { baseSalary: { currency, value: { value: rate, unitText: "MONTH" } } }),
  });
  const source = "https://example.com/jobs";
  const html = '<script type="application/ld+json">' + JSON.stringify([
    posting("Go A", "福利补贴：20000元/月"),
    posting("Go B", "项目预算 20000元/月"),
    posting("Go C", "", 5000),
    posting("Go D", "日薪：250"),
    posting("Go E", "", 18000),
    posting("Go F", "薪资：面议；推荐职位；月薪：25000"),
    posting("Go G", "", 21000, "USD"),
  ]) + "</script>";
  const read = async () => extractCareerEmails(html, source);
  const tasks = new Tasks(f.workspace, read);
  const base = { resumeId: f.resume.id, directions: ["Go"], sources: [source] };
  const monthly = tasks.saveGoal({ ...base, salary: { period: "month", min: 15000 } });
  const run = await tasks.discover(monthly.id);
  assert.equal(run.candidates.length, 1);
  assert.equal(tasks.candidates(monthly.id)[0].job.role, "Go E");
  assert.ok(run.candidates[0].reasons.some((reason) => reason.includes("18000元/月")));
  assert.ok(run.notes.some((note) => note.includes("6 个岗位")));
  const daily = tasks.saveGoal({ ...base, salary: { period: "day", min: 240, max: 270 } });
  const dailyRun = await tasks.discover(daily.id);
  assert.equal(tasks.candidates(daily.id)[0].job.role, "Go D");
  const blocked = await tasks.prepareBatch(monthly.id, [{ jobId: dailyRun.candidates[0].jobId, keepOriginal: true }]);
  assert.equal(blocked.items[0].status, "blocked");
  await tasks.discover(tasks.saveGoal(base).id);
  assert.deepEqual(new Tasks(f.workspace).candidates(monthly.id).map(({ job }) => job.role), ["Go E"]);
});

test("官网同一页的薪资按职位卡片读取，不引用推荐职位报价", () => {
  const html = '<article><h2>Go 开发工程师</h2><h3>岗位职责</h3><p>维护 API</p><h3>薪资待遇</h3><p>20000元/月</p></article>' +
    '<article><h2>运维工程师</h2><h3>岗位职责</h3><p>运维部署</p><aside>薪资：30000元/月</aside></article>';
  const result = extractCareerEmails(html, "https://example.com/jobs");
  assert.match(result.jobs![0].jobDescription!, /20000元\/月/);
  assert.doesNotMatch(result.jobs![1].jobDescription!, /20000|30000/);
});

test("结构化单端报价保留币种、周期和方向", () => {
  const jobs = [{ minValue: 17000 }, { maxValue: 20000 }].map((bound, i) => ({
    "@type": "JobPosting", title: "Go " + i, description: "开发 Go 服务",
    baseSalary: { currency: "CNY", value: { ...bound, unitText: "MONTH" } },
  }));
  const page = extractCareerEmails('<script type="application/ld+json">' + JSON.stringify(jobs) + "</script>", "https://example.com/jobs");
  assert.match(page.jobs![0].jobDescription!, /17000元\/月以上/);
  assert.match(page.jobs![1].jobDescription!, /20000元\/月以下/);
});

test("临时文件错误修复后可重试失败批次，并复用原批次编号", async (t) => {
  const f = await setup(t),
    tasks = new Tasks(f.workspace);
  const goal = tasks.saveGoal({ resumeId: f.resume.id, directions: ["Go"] });
  const job = f.workspace.addJob({
    company: "演示",
    role: "Go",
    jd: "负责 Go API 开发与测试。",
    sourceUrl: "https://example.com/retry",
    recipient: "hr@example.com",
  });
  const sections = f.workspace.reviewContext(f.resume.id, job.id).sections;
  const version = await f.workspace.saveVersion(
    f.resume.id,
    job.id,
    {
      company: "",
      role: "",
      sectionOrder: sections.map((s) => s.id),
      changes: [],
      highlights: [],
      gaps: [],
    },
    [],
  );
  const bytes = await readFile(version.pdf!);
  await rm(version.pdf!);
  const failed = await tasks.prepareBatch(goal.id, [
    { jobId: job.id, keepOriginal: true },
  ]);
  assert.equal(failed.items[0].status, "blocked");
  await writeFile(version.pdf!, bytes);
  const retry = await tasks.prepareBatch(goal.id, [
    { jobId: job.id, keepOriginal: true },
  ]);
  assert.equal(retry.id, failed.id);
  assert.equal(retry.items[0].status, "prepared");
  assert.equal(f.workspace.history().length, 1);
});

test("不同任务实例并发准备相同批次都等待最终结果，不返回中间态", async (t) => {
  const f = await setup(t),
    tasks = new Tasks(f.workspace),
    goal = tasks.saveGoal({ resumeId: f.resume.id, directions: ["Go"] });
  const job = f.workspace.addJob({
    company: "演示",
    role: "Go",
    jd: "负责 Go API 开发与测试。",
    sourceUrl: "https://example.com/concurrent",
    recipient: "hr@example.com",
  });
  const results = await Promise.all([
    tasks.prepareBatch(goal.id, [{ jobId: job.id, keepOriginal: true }]),
    new Tasks(f.workspace).prepareBatch(goal.id, [
      { jobId: job.id, keepOriginal: true },
    ]),
  ]);
  assert.equal(results[0].id, results[1].id);
  assert.ok(
    results.every(
      (b) => b.status === "prepared" && b.items[0].status === "prepared",
    ),
  );
  assert.equal(f.workspace.history().length, 1);
});

test("所选岗位顺序改变仍复用同一准备批次", async (t) => {
  const f = await setup(t),
    tasks = new Tasks(f.workspace),
    goal = tasks.saveGoal({ resumeId: f.resume.id, directions: ["Go"] });
  const jobs = ["a", "b"].map((key) =>
    f.workspace.addJob({
      company: "演示",
      role: "Go",
      jd: "负责 Go API 开发与测试。",
      sourceUrl: `https://example.com/order/${key}`,
      recipient: "hr@example.com",
    }),
  );
  const choices = jobs.map((job) => ({ jobId: job.id, keepOriginal: true }));
  const first = await tasks.prepareBatch(goal.id, choices),
    second = await tasks.prepareBatch(goal.id, [...choices].reverse());
  assert.equal(first.id, second.id);
  assert.equal(f.workspace.history().length, 2);
  assert.equal(f.store.list("batch").length, 1);
});

test("重试中断的邮件批次会复用已完成草稿并补全剩余岗位", async (t) => {
  const f = await setup(t), tasks = new Tasks(f.workspace);
  const goal = tasks.saveGoal({ resumeId: f.resume.id, directions: ["Go"] });
  const jobs = ["first", "second"].map((name) => f.workspace.addJob({
    company: name,
    role: "Go",
    jd: "负责 Go API 开发与测试。",
    sourceUrl: `https://example.com/jobs/${name}`,
    recipient: `${name}@example.com`,
  }));
  const choices = jobs.map((job) => ({ jobId: job.id, keepOriginal: true }));
  const prepared = await tasks.prepareBatch(goal.id, choices);
  const original = prepared.items[0].applicationId;
  const saved = f.store.list<typeof prepared & { requestHash: string }>("batch")[0];
  // Simulate a host exiting after persisting one item (legacy batch without a PID).
  f.store.put("batch", { ...saved, status: "preparing", items: saved.items.slice(0, 1) });
  const recovered = await new Tasks(f.workspace).prepareBatch(goal.id, choices);
  assert.equal(recovered.id, prepared.id);
  assert.equal(recovered.status, "prepared");
  assert.equal(recovered.items.length, 2);
  assert.equal(recovered.items[0].applicationId, original);
  assert.equal(f.workspace.history().length, 2);
  assert.ok(f.workspace.history().every((app) => app.status === "prepared"));
});

test("失败的详情请求也计入十页预算，并标记部分读取", async (t) => {
  const f = await setup(t);
  let reads = 0;
  const tasks = new Tasks(f.workspace, async (url) => {
    reads++;
    if (url.includes("/detail/")) throw new Error("详情读取失败");
    return {
      ...page("产品经理"),
      url,
      links: [0, 1].map((i) => ({
        url: `https://example.com/detail/${reads}/${i}`,
        kind: "job" as const,
        label: "Go 开发",
        sourceUrl: url,
      })),
    };
  });
  const goal = tasks.saveGoal({
    resumeId: f.resume.id,
    directions: ["Go"],
    sources: Array.from(
      { length: 6 },
      (_, i) => `https://example.com/list/${i}`,
    ),
  });
  const result = await tasks.discover(goal.id);
  assert.equal(reads, 10);
  assert.equal(result.status, "partial");
  const one = tasks.saveGoal({
    resumeId: f.resume.id,
    directions: ["Go"],
    sources: ["https://example.com/list/single"],
  });
  assert.equal((await tasks.discover(one.id)).status, "partial");
});

test("腾讯搜索成功但 Posts 为 null 时记为已读，无需回退到网页", async (t) => {
  const { workspace, resume } = await setup(t);
  const source = "https://careers.tencent.com/";
  const tasks = new Tasks(workspace, undefined, (url, terms, _, limits) =>
    discoverRecruitingPage(url, terms, {
      tencent: (input, query, _read, options) => discoverTencentCareers(input, query, async () =>
        ({ Code: 200, Data: { Count: 0, Posts: null } }), options),
      static: async () => assert.fail("不应读取网页"),
      browser: async () => assert.fail("不应打开浏览器"),
    }, limits),
  );
  const goal = tasks.saveGoal({ resumeId: resume.id, directions: ["前端实习"], sources: [source] });
  const run = await tasks.discover(goal.id);
  assert.equal(run.status, "complete");
  assert.equal(run.sources[0].status, "read");
  assert.deepEqual(run.candidates, []);
  assert.match(run.notes.join(" "), /0 个在招岗位/);
  await assert.rejects(
    discoverTencentCareers(source, ["前端实习"], async () => ({ Code: 200, Data: { Count: 2, Posts: null } })),
    /未返回预期数据/,
  );
});

test("按目标找岗位复用腾讯接口与百度首屏列表", async (t) => {
  const f = await setup(t);
  const baidu = "https://talent.baidu.com/jobs/social-list";
  const tencent = "https://careers.tencent.com/";
  const calls: string[] = [];
  const tasks = new Tasks(f.workspace, readCareerPage, (url, keywords, _, limits) =>
    discoverRecruitingPage(url, keywords, {
      tencent: (input, terms, _read, options) => discoverTencentCareers(input, terms, async (address) => {
        calls.push(address);
        const post = { PostId: "123", RecruitPostName: "产品运营", Responsibility: "负责游戏运营。", LocationName: "深圳" };
        return { Code: 200, Data: address.includes("ByPostId") ? { ...post, Requirement: "熟悉社区运营。" } : { Count: 1, Posts: [post] } };
      }, options),
      static: (input, _read, options) => discoverCareers(input, async (address) => {
        assert.equal(address, baidu);
        return extractCareerEmails(`<div class="post-item__abc">
          <div class="post-title-content__abc"><span>产品运营（J123456）</span></div>
          <div class="post-subtitle__abc"><span>北京</span></div>
          <div class="post-content__abc"><p>负责产品运营。</p></div>
        </div>`, address);
      }, options),
      browser: async () => { throw new Error("此场景应直接读取公开数据"); },
    }, limits),
  );
  const goal = tasks.saveGoal({ resumeId: f.resume.id, directions: ["产品运营"], sources: [tencent, baidu] });
  const run = await tasks.discover(goal.id);
  assert.deepEqual(run.sources.map(({ status }) => status), ["read", "read"]);
  assert.ok(calls.some((url) => url.includes("ByPostId")));
  const [fromTencent, fromBaidu] = run.candidates.map(({ jobId }) => f.workspace.store.get<{ sourceUrl: string; jd: string }>("job", jobId));
  assert.match(fromTencent.jd, /熟悉社区运营/);
  assert.equal(fromBaidu.sourceUrl, baidu);
  assert.match(fromBaidu.jd, /北京[\s\S]*负责产品运营/);
});

test("真实 HTML 提取按全栈别名筛选，排除条件及来源失败可追溯", async (t) => {
  const f = await setup(t);
  let reads = 0;
  const tasks = new Tasks(f.workspace, async (url) => {
    reads++;
    if (url.includes("failed")) throw new Error("source timed out");
    const result = page("Full Stack Developer");
    return { ...result, url };
  });
  const goal = tasks.saveGoal({
    resumeId: f.resume.id,
    directions: ["全栈"],
    cities: ["杭州"],
    sources: ["https://example.com/jobs/1", "https://failed.example/jobs"],
  });
  const run = await tasks.discover(goal.id);
  assert.equal(reads, 2);
  assert.equal(run.candidates.length, 1);
  assert.equal(run.candidates[0].locationVerified, true);
  assert.equal(run.sources[1].status, "failed");
  assert.match(run.sources[1].error!, /timed out/);
  const excluded = tasks.saveGoal({
    resumeId: f.resume.id,
    directions: ["全栈"],
    exclude: ["公司甲"],
    sources: ["https://example.com/jobs/1"],
  });
  assert.equal((await tasks.discover(excluded.id)).candidates.length, 0);
});

test("缺失邮箱、城市或修改核对逐项阻塞，合法岗位一次准备，重复请求不新增", async (t) => {
  const f = await setup(t),
    tasks = new Tasks(f.workspace);
  const goal = tasks.saveGoal({
    resumeId: f.resume.id,
    directions: ["Go"],
    cities: ["杭州"],
  });
  const base = {
    company: "公司甲",
    role: "Go 开发",
    jd: "杭州负责 Go API 开发与测试。",
  };
  const valid = f.workspace.addJob({
    ...base,
    sourceUrl: "https://example.com/good",
    recipient: "hr@example.com",
  });
  const noEmail = f.workspace.addJob({
    ...base,
    sourceUrl: "https://example.com/no-email",
  });
  const noCity = f.workspace.addJob({
    ...base,
    jd: "负责 Go API 开发与测试。",
    sourceUrl: "https://example.com/no-city",
    recipient: "hr@example.com",
  });
  const needsReview = f.workspace.addJob({
    ...base,
    sourceUrl: "https://example.com/review",
    recipient: "hr@example.com",
  });
  const choices = [
    { jobId: valid.id, keepOriginal: true },
    { jobId: noEmail.id, keepOriginal: true },
    { jobId: noCity.id, keepOriginal: true },
    { jobId: needsReview.id },
  ];
  const batch = await tasks.prepareBatch(goal.id, choices);
  assert.deepEqual(
    batch.items.map((i) => i.status),
    ["prepared", "blocked", "blocked", "blocked"],
  );
  assert.equal(batch.status, "needs_input");
  assert.match(batch.items[1].reason!, /邮箱/);
  assert.match(batch.items[2].reason!, /城市/);
  assert.match(batch.items[3].reason!, /修改建议/);
  assert.equal(f.workspace.history().length, 1);
  assert.equal(f.workspace.history()[0].status, "prepared");
  const again = await tasks.prepareBatch(goal.id, choices);
  assert.equal(again.id, batch.id);
  assert.equal(f.workspace.history().length, 1);
  assert.equal(
    f.store.db.prepare("SELECT COUNT(*) AS n FROM approvals").get()!.n,
    0,
  );
});

test("不同岗位的建议不可混用，已提交和待核对记录不重复准备", async (t) => {
  const f = await setup(t),
    tasks = new Tasks(f.workspace);
  const goal = tasks.saveGoal({ resumeId: f.resume.id, directions: ["Go"] });
  const job = f.workspace.addJob({
    company: "公司甲",
    role: "Go",
    jd: "Go",
    sourceUrl: "https://example.com/1",
    recipient: "hr@example.com",
  });
  const other = f.workspace.addJob({
    company: "公司乙",
    role: "Go",
    jd: "Go",
    sourceUrl: "https://example.com/2",
    recipient: "hr@example.com",
  });
  const sections = f.workspace.reviewContext(f.resume.id, other.id).sections;
  const proposal = f.workspace.propose(f.resume.id, other.id, {
    company: "",
    role: "",
    sectionOrder: sections.map((s) => s.id),
    changes: [],
    highlights: [],
    gaps: [],
  });
  const invalid = await tasks.prepareBatch(goal.id, [
    { jobId: job.id, proposalId: proposal.id },
  ]);
  assert.match(invalid.items[0].reason!, /不一致/);
  const batch = await tasks.prepareBatch(goal.id, [
    { jobId: job.id, keepOriginal: true },
  ]);
  const a = f.workspace.preview(batch.items[0].applicationId!);
  f.store.put("application", { ...a, status: "uncertain" });
  assert.equal(
    tasks.candidates(goal.id).some((c) => c.job.id === job.id),
    false,
  );
  const duplicate = await tasks.prepareBatch(goal.id, [
    { jobId: job.id, keepOriginal: true, accepted: [] },
  ]);
  assert.equal(duplicate.items[0].applicationId, a.id);
});

test("网页读取拒绝内网地址，非法来源不能保存到求职目标", async (t) => {
  const f = await setup(t),
    tasks = new Tasks(f.workspace);
  for (const address of ["127.0.0.1", "10.0.0.1", "::1", "169.254.169.254"])
    assert.equal(isPublicAddress(address), false);
  await assert.rejects(readCareerPage("https://127.0.0.1/jobs"), /公网地址/);
  assert.throws(() =>
    tasks.saveGoal({
      resumeId: f.resume.id,
      directions: ["设计"],
      sources: ["http://example.com/jobs"],
    }),
  );
  assert.throws(() =>
    tasks.saveGoal({ resumeId: "missing", directions: ["设计"] }),
  );
});

test("同一招聘页的不同岗位分别保存，来源上限不隐藏未读取项目", async (t) => {
  const f = await setup(t);
  const base = {
    company: "公司甲",
    jd: "负责 Go API 开发与测试。",
    sourceUrl: "https://example.com/jobs",
    recipient: "hr@example.com",
  };
  const first = f.workspace.addJob({ ...base, role: "Go 开发" }),
    second = f.workspace.addJob({ ...base, role: "Go 测试开发" });
  assert.notEqual(first.id, second.id);
  const tasks = new Tasks(f.workspace, async (url) => ({
    ...page("Go 开发"),
    url,
  }));
  const goal = tasks.saveGoal({
    resumeId: f.resume.id,
    directions: ["Go"],
    sources: Array.from(
      { length: 7 },
      (_, i) => `https://example.com/jobs/${i}`,
    ),
    limit: 20,
  });
  const run = await tasks.discover(goal.id);
  assert.equal(run.sources.length, 7);
  assert.equal(
    run.sources.filter((source) => source.status === "read").length,
    6,
  );
  assert.equal(run.sources[6].status, "pending");
  assert.equal(run.status, "partial");
});

test("复用已生成 PDF 也不接受不存在的修改键", async (t) => {
  const f = await setup(t),
    tasks = new Tasks(f.workspace);
  const goal = tasks.saveGoal({ resumeId: f.resume.id, directions: ["Go"] });
  const job = f.workspace.addJob({
    company: "公司甲",
    role: "Go",
    jd: "负责 Go API 开发与测试。",
    sourceUrl: "https://example.com/job",
    recipient: "hr@example.com",
  });
  const sections = f.workspace.reviewContext(f.resume.id, job.id).sections;
  const proposal = f.workspace.propose(f.resume.id, job.id, {
    company: "",
    role: "",
    sectionOrder: sections.map((s) => s.id),
    changes: [],
    highlights: [],
    gaps: [],
  });
  const good = await tasks.prepareBatch(goal.id, [
    { jobId: job.id, proposalId: proposal.id },
  ]);
  assert.equal(good.items[0].status, "prepared");
  const bad = await tasks.prepareBatch(goal.id, [
    { jobId: job.id, proposalId: proposal.id, accepted: ["section-0:999"] },
  ]);
  assert.equal(bad.items[0].status, "blocked");
  assert.match(bad.items[0].reason!, /接受项/);
  assert.equal(f.workspace.history().length, 1);
});
