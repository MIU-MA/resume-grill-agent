import assert from "node:assert/strict";
import { test } from "node:test";
import { matchesJobTitle } from "../../src/domain/job-search.js";
import { discoverCareers } from "../../src/infrastructure/careers/career-discovery.js";
import { discoverRecruitingPage } from "../../src/infrastructure/careers/career-reader.js";
import { extractCareerEmails } from "../../src/infrastructure/careers/public-page.js";

const url = "https://www.greensnowai.com/job/";

test("绿雪官网的段落列表保留复合标题，按实习岗位搜索能直接读到对应正文", async () => {
  const title = "前端实习生 / 前端开发工程师";
  const description = "优先考虑熟悉 Electron 开发，或对桌面端应用、Web 前端工程化、交互体验优化有兴趣和实践经验的候选人。";
  const html = `<main><div class="entry-content">
    <p class="wp-block-paragraph">目前开放岗位包括：</p>
    <p class="wp-block-paragraph">${title}<br>${description}</p>
    <p class="wp-block-paragraph">后端实习生 / 后端开发工程师（Java / Python 方向）<br>希望你具备良好的后端开发基础。</p>
    <p class="wp-block-paragraph">用户增长岗位<br>希望你熟悉用户增长、渠道拓展、数据分析。</p>
    <p>请将简历发送至我们的招聘邮箱：<a href="mailto:hr@example.com">hr@example.com</a><br>邮件标题建议注明：应聘岗位 + 姓名 + 可到岗时间。</p>
    </div></main>`;
  const result = await discoverRecruitingPage(url, ["前端实习生"], {
    static: (input, _, options) =>
      discoverCareers(input, async () => extractCareerEmails(html, url), options),
    browser: async () => assert.fail("岗位正文已包含在原网页"),
    tencent: async () => assert.fail("非腾讯来源"),
  });
  assert.equal(result.pagesRead, 1);
  const page = result.pages![0];
  assert.equal(page.role, "");
  assert.equal(page.recommendedEmail, "hr@example.com");
  assert.deepEqual(page.jobs?.map(job => job.role), [
    title, "后端实习生 / 后端开发工程师（Java / Python 方向）", "用户增长岗位",
  ]);
  const frontend = page.jobs![0];
  assert.equal(frontend.jobDescription, description);
  assert.equal(frontend.company, "绿雪智能");
  assert.equal(matchesJobTitle(frontend.role, ["前端开发工程师"]), true);
  assert.equal(frontend.recommendedEmail, "");
});

test("仅在明确的招聘段落内读取可见标题和正文，分区结束后停止", () => {
  const html = `<p>软件开发工程师<br>这是一篇技术文章。</p>
    <h2>招聘岗位</h2><ul>
    <li style="display:none">旧岗位<br>已关闭。</li>
    <li><strong>测试工程师</strong><br>设计测试用例。<br>参与版本验收。</li>
    <li>市场部<br>联系方式。</li>
    <li>技术经理<br>其他正文。</li></ul>
    <footer><p>目前开放岗位包括：</p><p>后端工程师<br>其他站点。</p></footer>`;
  const page = extractCareerEmails(html, "https://example.com/jobs");
  assert.deepEqual(page.jobs?.map(job => [job.role, job.jobDescription]), [
    ["测试工程师", "设计测试用例。\n参与版本验收。"],
  ]);
});
