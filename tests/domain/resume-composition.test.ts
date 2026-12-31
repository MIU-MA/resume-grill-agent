import { test } from "node:test";
import assert from "node:assert/strict";
import {
  blankComposition, compositionInput, compositionName, compositionProfile, composeResumeText, seedComposition,
} from "../../src/domain/resume/composition.js";
import { parseResumeProfile } from "../../src/domain/resume/profile.js";
import { RESUME_TEMPLATES } from "../../src/domain/resume/template.js";

const specimen = [
  "林晓", "手机号：13800000000 | 邮箱：lin@example.com | 所在城市：上海 | GitHub：https://github.com/example | 作品集：https://portfolio.example.com",
  "", "个人简介", "软件工程专业，关注可访问性。", "", "专业技能", "TypeScript、React",
  "", "教育经历", "示例大学 | 软件工程 | 2022-09 — 2026-06", "学习编程。",
  "", "工作经历", "示例公司 | 实习 | 2025-09 — 至今", "参与开发。",
  "", "项目经历", "在线协作笔记 | 前端开发 | 2025-03 — 2025-06", "- 使用 React 开发。",
  "", "其他信息", "大学英语六级",
].join("\n");

test("独立字段按原版顺序生成正文，组合联系方式、日期和其他信息可再带入", () => {
  const value = seedComposition(specimen);
  assert.equal(value.extra, "大学英语六级");
  assert.equal(value.profile.city, "上海");
  assert.equal(value.profile.portfolio, "https://portfolio.example.com");
  assert.equal(value.experiences[2].description, "- 使用 React 开发。");
  assert.equal(value.experiences[1].end, "至今");
  assert.equal(composeResumeText({...value, experiences: [...value.experiences].reverse()}), specimen);
  assert.equal(compositionName(value.profile), "林晓-简历.pdf");
  assert.equal(compositionName({...value.profile, name: " |/:*?<> "}), "我的-简历.pdf");
  assert.equal(compositionProfile(value).experiences[2].evidence, "在线协作笔记 | 前端开发 | 2025-03 — 2025-06\n- 使用 React 开发。");
  assert.equal(compositionInput.parse({
    value: {...value, profile: {...value.profile, email: " lin@example.com "}}, template: "brilliant", photo: null,
  }).value.profile.email, "lin@example.com");
});

test("补充信息保留未识别的求职偏好和竞赛，不把已核对后删改的内容放回去", () => {
  const raw = specimen.replace("上海 |", "上海 | 每周到岗四天 |") + "\n竞赛经历\n程序设计大赛 | 团队二等奖";
  const parsed = seedComposition(raw);
  assert.match(parsed.extra, /每周到岗四天/);
  assert.match(parsed.extra, /竞赛经历\n程序设计大赛/);
  const updated = compositionProfile(parsed);
  updated.contact.name = "新姓名";
  updated.contact.email = "";
  updated.contact.city = "杭州";
  updated.experiences = updated.experiences.filter(e => e.kind !== "project");
  updated.experiences[1].organization = "更正后的公司";
  const edited = composeResumeText(seedComposition(raw, updated));
  assert.match(edited, /更正后的公司/);
  assert.match(edited, /每周到岗四天/);
  assert.match(edited, /所在城市：杭州/);
  assert.doesNotMatch(edited, /林晓|lin@example.com|上海|示例公司|在线协作笔记/);
  assert.match(edited, /程序设计大赛/);
  assert.equal(parseResumeProfile(specimen).experiences.at(-1)?.description, "- 使用 React 开发。");
});

test("表单保留未识别原文，不臆测城市、岗位或日期，不因无效联系方式丢弃正文", () => {
  const value = seedComposition("张三\n前端实习生 | 每周 4 天\n项目经历\n- 负责维护组件。\n证书\n英语六级");
  assert.equal(value.profile.city, "");
  assert.equal(value.experiences.length, 0);
  for (const line of ["前端实习生", "每周 4 天", "负责维护组件", "英语六级"]) assert.ok(value.extra.includes(line));
  const bad = seedComposition("张三\n邮箱：a..b@example.com\n项目经历\n- 负责维护组件。");
  assert.match(bad.extra, /a\.\.b@example.com/);
  assert.match(bad.extra, /负责维护组件/);
  const labelled = seedComposition("张三\n项目经历\n项目：协作笔记\n角色：前端开发\n参与功能测试。");
  assert.equal(labelled.extra, "");
  assert.equal(labelled.experiences[0].organization, "协作笔记");
});

test("新建简历不能只填联系方式，拦截超长内容、非法照片、非 HTTPS 作品集和不存在的模板", () => {
  const value = blankComposition();
  value.profile.name = "王小明";
  assert.throws(() => composeResumeText(value), /至少补充/);
  const draft = {value, template: "classic", photo: null};
  assert.equal(RESUME_TEMPLATES.length, 8);
  for (const {id} of RESUME_TEMPLATES) assert.equal(compositionInput.safeParse({...draft, template: id}).success, true);
  assert.equal(compositionInput.safeParse({...draft, template: "unknown"}).success, false);
  assert.equal(compositionInput.safeParse({...draft, photo: {position: "left", dataUrl: "https://example.com/photo"}}).success, false);
  assert.equal(compositionInput.safeParse({...draft, photo: {position: "left", dataUrl: "data:image/svg+xml;base64,Zm9v"}}).success, false);
  value.profile.portfolio = "http://example.com";
  assert.equal(compositionInput.safeParse(draft).success, false);
  value.profile.portfolio = "";
  value.skills = "前".repeat(11000);
  value.summary = "端".repeat(10000);
  assert.throws(() => composeResumeText(value), /20000/);
});
