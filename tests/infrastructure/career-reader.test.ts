import assert from "node:assert/strict";
import { test } from "node:test";
import { discoverRecruitingPage, readRecruitingDetail } from "../../src/infrastructure/careers/career-reader.js";

const tencent = "https://careers.tencent.com/";
const unexpected = async (): Promise<never> => assert.fail("不应发起额外请求");
const pageTimeout = new Error("page.goto: Timeout 20000ms exceeded.\nCall log:\n\x1b[2m navigating to https://example.org/job");

test("腾讯列表首次读取超时可重试一次，重试沿用截止时间并扣减请求预算", async () => {
  const deadline = Date.now() + 15_000;
  const calls: number[] = [];
  const result = await discoverRecruitingPage(tencent, ["AI应用"], {
    tencent: async (_url, _terms, _read, options) => {
      assert.equal(options?.deadline, deadline);
      calls.push(options!.maxRequests!);
      if (calls.length === 1) throw new Error("读取招聘页超时，请手动填写邮箱");
      return { pagesRead: 1, listingRead: true, links: [], notes: ["官网查询返回 0 个岗位。"] };
    },
    static: unexpected, browser: unexpected,
  }, { deadline, maxPages: 3 });
  assert.deepEqual(calls, [3, 2]);
  assert.equal(result.pagesRead, 2);
  assert.equal(result.listingRead, true);
  assert.match(result.notes.join(""), /重试成功.*0 个岗位/);
});

test("腾讯接口和网页都超时时保留可用链接和失败原因，不显示浏览器调用日志", async () => {
  const link = { url: tencent + "jobdesc.html?postId=123", label: "Go 开发", kind: "job" as const, sourceUrl: tencent };
  let calls = 0;
  const result = await discoverRecruitingPage(tencent, ["产品经理"], {
    tencent: async () => { calls++; throw new Error("读取招聘页超时"); },
    static: async () => ({ pagesRead: 1, links: [link], notes: ["已读取原网页。"] }),
    browser: async () => { throw pageTimeout; },
  });
  assert.equal(calls, 2);
  assert.equal(result.pagesRead, 4);
  assert.deepEqual(result.links, [link]);
  assert.equal(result.partial, true);
  const notes = result.notes.join("");
  assert.match(notes, /腾讯官网岗位接口重试后仍超时.*已读取原网页.*动态招聘页加载超时/);
  assert.doesNotMatch(notes, /page\.goto|Call log|example\.org|\x1b/);
});

test("请求用尽、接口格式错误及详情页超时均不重试", async () => {
  for (const [url, failure] of [
    [tencent, "读取招聘页超时"],
    [tencent, "腾讯官网岗位接口未返回预期数据"],
    [tencent + "jobdesc.html?postId=123", "读取招聘页超时"],
  ]) {
    let calls = 0;
    const limited = url === tencent && failure.endsWith("超时");
    const request = discoverRecruitingPage(url, [], {
      tencent: async () => { calls++; throw new Error(failure); },
      static: async () => ({ pagesRead: 1, links: [], notes: [] }),
      browser: async () => { throw pageTimeout; },
    }, { deadline: Date.now() + 15_000, maxPages: limited ? 1 : 3 });
    if (limited) await assert.rejects(request, /接口读取超时.*读取限额/);
    else assert.match((await request).notes.join(""), /腾讯官网岗位接口读取(失败|超时)/);
    assert.equal(calls, 1);
  }
});

test("没有静态结果时，列表与详情也只向用户显示可读的超时提示", async () => {
  const tools = {
    static: async (): Promise<never> => { throw new Error("无法读取原页面"); },
    browser: async (): Promise<never> => { throw pageTimeout; },
    tencent: unexpected,
  };
  const url = "https://example.org/jobs";
  const message = "动态招聘页加载超时，请稍后重试或粘贴岗位正文。";
  await assert.rejects(discoverRecruitingPage(url, [], tools), { message });
  await assert.rejects(readRecruitingDetail(url, tools), { message });
});
