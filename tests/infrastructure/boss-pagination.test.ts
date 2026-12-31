import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { EventEmitter } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runInNewContext } from "node:vm";
import { load, type Cheerio } from "cheerio";
import type { Element } from "domhandler";
import { Workspace } from "../../src/core/workspace.js";
import { Boss } from "../../src/core/boss/session.js";
import { Store } from "../../src/infrastructure/sqlite-store.js";
import { BossExecutor } from "../../src/infrastructure/boss-executor/index.js";
import { allowedBossSearch, firstPageSearchUrl, type BossBrowserReader } from "../../src/infrastructure/boss-executor/boss-reader.js";

const origin = "https://www.zhipin.com";
test("带筛选和来源参数的实际搜索页能回到第一页，导航保留所选筛选条件", () => {
  const current = new URL(origin + "/web/geek/jobs?city=101020100&query=旧&jobType=4&degree=202,203&ka=nav-job&page=2&pageNo=2#list");
  const target = firstPageSearchUrl(current, "前端 开发", true);
  assert.ok(allowedBossSearch(target));
  assert.deepEqual(Object.fromEntries(target.searchParams), {query: "前端 开发", city: "101020100", jobType: "4", degree: "202,203"});
  assert.equal(target.hash, "");
  assert.equal(allowedBossSearch(current), false);
  assert.equal(allowedBossSearch(new URL(origin + "/web/geek/jobs?query=前端&redirect=example")), false);
  assert.equal(allowedBossSearch(new URL("https://example.org/web/geek/jobs?query=前端")), false);
  assert.throws(() => firstPageSearchUrl(new URL(origin + "/web/geek/jobs?degree=invalid"), "前端", true), /筛选/);
});
test("同一轮切换前端实习等搜索词时，生成的每个第一页地址都通过导航校验",()=>{
  let current=new URL(origin+"/web/geek/jobs?city=101020100&jobType=4&query=旧&page=9&ka=nav#list");
  for(const query of ["前端开发实习生","Web 前端实习","全栈开发实习","AI应用开发实习","C++实习"]) {
    const next=new URL(firstPageSearchUrl(current,query,true).href);
    assert.ok(allowedBossSearch(next),query);
    assert.deepEqual(Object.fromEntries(next.searchParams),{query,city:"101020100",jobType:"4"});
    current=next;
  }
});

const card = (id: number) => `<li class="job-card-wrapper"><a href="/job_detail/${id}.html">
  <span class="job-name">开发 ${id}</span></a><span class="company-name">公司 ${id}</span></li>`;
const next = '<div class="options-pages"><a class="next">下一页</a></div>';
const end = '<div class="options-pages"><a class="next disabled">下一页</a></div>';

async function fixture(t: TestContext) {
  const home = await mkdtemp(join(tmpdir(), "boss-pagination-"));
  const store = new Store(home);
  const browser = {
    address: origin + "/web/geek/jobs?query=开发&city=100010000",
    html: card(1) + next,
    advances: 0,
    searches: 0,
    onAdvance() {},
  };
  browser.address = new URL(browser.address).href;
  const page = Object.assign(new EventEmitter(), {
    url: () => browser.address,
    isClosed: () => false,
    searchJobs(query: string, fromFirstPage: boolean) {
      assert.equal(query, "开发");
      assert.equal(fromFirstPage, true);
      browser.searches++;
      const address = new URL(browser.address);
      address.searchParams.delete("page");
      browser.address = address.href;
      browser.html = card(1) + next;
    },
    evaluate(fn: Function, arg?: unknown) {
      const $ = load(browser.html);
      function element(node: Cheerio<Element>): any {
        if (!node.length) return null;
        const advance = () => { browser.advances++; browser.onAdvance(); };
        return {
          href: new URL(node.attr("href") ?? "", browser.address).href,
          innerText: node.text(), textContent: node.text(),
          getClientRects: () => [1],
          getAttribute: (key: string) => node.attr(key),
          querySelector: (selector: string) => element(node.find(selector).first()),
          closest: (selector: string) => element(node.closest(selector).first()),
          matches: (selector: string) => node.is(selector),
          click: advance,
          scrollIntoView: advance,
        };
      }
      return runInNewContext(`(${fn.toString()})(arg)`, {
        arg, URL, location: new URL(browser.address), __name: (value: unknown) => value,
        getComputedStyle: () => ({ visibility: "visible" }),
        document: { readyState: "complete", body: { innerText: $("body").text() },
          querySelectorAll: (selector: string) => $(selector).toArray().map((el) => element($(el))),
        },
      });
    },
  });
  const reader = { isConnected: () => true, openBossPage: async () => page,
    close: async () => {} } as unknown as BossBrowserReader;
  const executor = new BossExecutor(home, async () => reader);
  const boss = new Boss(new Workspace(store));
  boss.useExecutor(executor);
  t.after(async () => { await executor.close(); store.close(); await rm(home, { recursive: true, force: true }); });
  await boss.browserConnect();
  return { boss, browser };
}

test("重复启动同一搜索会从第一页开始，遇安全验证时保留现场", async (t) => {
  const { boss, browser } = await fixture(t);
  browser.address += "&page=2";
  browser.html = card(2) + end;
  assert.equal((await boss.search("开发")).jobs[0].title, "开发 2");
  assert.equal((await boss.search("开发", undefined, true)).jobs[0].title, "开发 1");
  browser.address = origin + "/web/passport/zp/security.html";
  const blocked = await boss.search("开发", undefined, true);
  assert.equal(blocked.state, "verification");
  assert.equal(browser.searches, 1);
});

test("按同一搜索的真实下一页按钮推进一次，末页和旧快照不会再点击", async (t) => {
  const { boss, browser } = await fixture(t);
  const first = await boss.search("开发");
  browser.onAdvance = () => { browser.address += "&page=2"; browser.html = card(2) + end; };
  const { scan } = await boss.nextPage(first.id);
  assert.deepEqual(scan?.jobs.map(({ title }) => title), ["开发 2"]);
  assert.notEqual(scan?.readId, first.readId);
  assert.match((await boss.nextPage(first.id)).note ?? "", /变化/);
  assert.equal((await boss.nextPage(scan!.id)).end, true);
  assert.equal(browser.advances, 1);
});

test("连续追加超过 30 条时保留窗口，只消费确实存在的岗位", async (t) => {
  const { boss, browser } = await fixture(t);
  const cards = Array.from({ length: 55 }, (_, i) => card(i + 1));
  const list = (n: number, control: string) => '<ul class="job-list-box">' + cards.slice(0, n).join("") + control + "</ul>";
  browser.html = list(30, '<button class="load-more">加载更多职位</button>');
  browser.onAdvance = () => { browser.html = list(55, '<span class="no-more">没有更多职位了</span>'); };
  const first = await boss.search("开发");
  const { scan } = await boss.nextPage(first.id);
  assert.equal(first.jobs.length, 30);
  assert.equal(scan?.jobs.length, 25);
  assert.equal(scan?.jobs[0].title, "开发 31");
  assert.equal((await boss.nextPage(scan!.id)).end, true);
  assert.equal(browser.advances, 1);
});

test("岗位快照、搜索条件变化或入口无法识别时停下", async (t) => {
  const { boss, browser } = await fixture(t);
  const first = await boss.search("开发");
  browser.html = card(2) + next;
  assert.match((await boss.nextPage(first.id)).note ?? "", /变化/);
  browser.html = card(2);
  const second = await boss.read();
  assert.match((await boss.nextPage(second.id)).note ?? "", /入口/);
  assert.equal(browser.advances, 0);
  browser.html = card(2) + next;
  const third = await boss.read();
  browser.onAdvance = () => {
    browser.address = browser.address.replace("100010000", "100020000");
    browser.html = card(3) + end;
  };
  assert.match((await boss.nextPage(third.id)).note ?? "", /变化/);
  assert.equal(browser.advances, 1);
});

test("翻页遇到登录验证时保留受阻的快照", async (t) => {
  const { boss, browser } = await fixture(t);
  const first = await boss.search("开发");
  browser.onAdvance = () => {
    browser.address = origin + "/web/passport/zp/security.html";
    browser.html = "";
  };
  const { scan } = await boss.nextPage(first.id);
  assert.equal(scan?.state, "verification");
  assert.match(scan?.blocked ?? "", /验证/);
  assert.equal(browser.advances, 1);
});

test("滚动列表一次未出现新卡片就停止，不重试操作也不报告到达末页", async (t) => {
  const { boss, browser } = await fixture(t);
  browser.html = '<ul class="job-list-box">' + card(1) + "</ul>";
  const first = await boss.search("开发");
  const result = await boss.nextPage(first.id);
  assert.match(result.note ?? "", /没有读到新的岗位/);
  assert.equal(result.end, undefined);
  assert.equal(browser.advances, 1);
});
