import assert from "node:assert/strict";
import { test } from "node:test";
import { screenRequirements } from "../../src/domain/hr-screen.js";
import { bossDirectionList, bossDirectionOptions } from "../../src/domain/job-search.js";
import { bossHardExclusion, groundedBossFit, prioritizeBossRows, reviewEvidence, resolveBossReview } from "../../src/domain/boss-fit.js";

const job = { role: "前端开发实习生", company: "测试公司", jd: "使用 React 开发页面。要求每周到岗5天。" };
const directions = ["前端开发实习生"];
const conflict = { verdict: "requirement_conflict", jdQuote: "要求每周到岗5天", resumeQuote: "可每周到岗3天" } as const;

test("三档策略按原文证据分级放行，保留资格冲突和无效引文检查", () => {
  const evidence = {jdQuote: "使用 React 开发页面", resumeQuote: "参与 React 页面开发"};
  const matchingJob = {...job, jd: evidence.jdQuote};
  for (const strategy of ["precise", "balanced", "broad"] as const) {
    const decide = (verdict: "match" | "partial_match" | "adjacent_match") =>
      groundedBossFit({...evidence, verdict}, matchingJob, evidence.resumeQuote, directions, strategy);
    assert.equal(decide("match").skipKind, undefined);
    assert.equal(decide("partial_match").skipKind, strategy === "precise" ? "strategy" : undefined);
    assert.equal(decide("adjacent_match").skipKind, strategy === "precise" ? "strategy" : undefined);
    const adjacent = groundedBossFit({...evidence,verdict:"adjacent_match"}, {...matchingJob,role:"全栈开发实习生"},
      evidence.resumeQuote,directions,strategy);
    assert.equal(adjacent.skipKind, strategy === "broad" ? undefined : "strategy");
    assert.equal(groundedBossFit({...evidence, verdict: "match"}, job, evidence.resumeQuote + "\n可每周到岗3天", directions, strategy).skipKind, "mismatch");
    const mandatory = {...job, jd: evidence.jdQuote + "。必须每周到岗5天。"};
    assert.equal(groundedBossFit({...evidence, verdict: "match"}, mandatory, evidence.resumeQuote, directions, strategy).skipKind, "evidence");
    const mixed = {...job, jd: evidence.jdQuote + "。Vue 优先，必须每周到岗5天。"};
    assert.equal(groundedBossFit({...evidence, verdict: "match"}, mixed, evidence.resumeQuote + "\n可每周到岗3天", directions, strategy).skipKind, "mismatch");
    assert.equal(groundedBossFit({...evidence, verdict: "adjacent_match"}, matchingJob, "无引文", directions, strategy).skipKind, "invalid_review");
  }
});

test("确认资格冲突需要可比较的双侧事实，加分项或在读身份都不能证明冲突", () => {
  const actual = groundedBossFit(conflict, job, conflict.resumeQuote, directions);
  assert.equal(actual.skipKind, "mismatch");
  assert.match(actual.reason, /每周到岗/);
  for (const resumeQuote of ["本科在读", "", "可每周到岗3天以上"]) {
    assert.equal(groundedBossFit({...conflict, resumeQuote}, job, resumeQuote, directions).skipKind, "evidence");
  }
  for (const jd of ["要求每周到岗5天者优先。", "加分项：\n要求每周到岗5天。"]) {
    assert.equal(groundedBossFit(conflict, {...job, jd}, conflict.resumeQuote, directions).skipKind, "evidence");
  }
  assert.equal(groundedBossFit(conflict, {...job, jd: "使用 React 开发页面。"}, conflict.resumeQuote, directions).skipKind, "invalid_review");
  const role = { ...job, jd: "诚聘电话营销。联系客户，销售课程。" };
  const wrongRole = {verdict: "direction_conflict", jdQuote: "诚聘电话营销", resumeQuote: ""} as const;
  assert.equal(groundedBossFit(wrongRole, role, "", directions).skipKind, "mismatch");
  assert.equal(groundedBossFit({...wrongRole, jdQuote: "使用 React 开发页面"}, job, "", directions).skipKind, "evidence");
});

test("偏好只调整本页顺序，限定条件区分不符和未核实", () => {
  const rows = ["宁波", "上海", "北京", "上海"].map((description, i) => ({title: String(i), description}));
  assert.deepEqual(prioritizeBossRows(rows, "上海优先，宁波也考虑").map(r => r.title), ["1", "3", "0", "2"]);
  const goal = {directions, cities: [], exclude: [], preferences: "上海"};
  const other = {...job, jd: "工作地点：北海。使用 React 开发页面。"};
  assert.equal(bossHardExclusion(goal, other, ""), undefined);
  const strict = {...goal, cities: ["上海"]};
  assert.equal(bossHardExclusion(strict, other, "")?.kind, "constraint");
  assert.equal(bossHardExclusion(strict, job, "")?.kind, "evidence");
  assert.equal(bossHardExclusion(strict, {...job, jd: "工作地点：浦东新区。"}, "")?.kind, "evidence");
  assert.equal(bossHardExclusion(strict, {...job, jd: "工作地点：杭州市上海路。"}, "")?.kind, "constraint");
  const pay = {...goal, salary: {period: "day" as const, min: 300}};
  assert.equal(bossHardExclusion(pay, job, "面议")?.kind, "evidence");
  assert.equal(bossHardExclusion(pay, job, "100-200元/天")?.kind, "constraint");
});

test("同一段写了最低时长和较长优先时长，自动投递只核对最低要求", () => {
  const evidence={verdict:"match",jdQuote:"使用 React 开发页面",resumeQuote:"参与 React 页面开发"} as const;
  const mixed={...job,jd:evidence.jdQuote+"。每周 4–5 天，连续实习至少 4 个月，6 个月及以上优先。"};
  const check=(months:number)=>groundedBossFit(evidence,mixed,evidence.resumeQuote+"\n每周可到岗4天，可连续实习"+months+"个月",directions);
  assert.equal(check(4).skipKind,undefined);
  assert.equal(check(3).skipKind,"mismatch");
  const resume=evidence.resumeQuote+"\n每周可到岗3天，可连续实习至少4个月";
  assert.equal(groundedBossFit(evidence,mixed,resume,directions).skipKind,"mismatch");
  const uncertain=evidence.resumeQuote+"\n每周可到岗3天以上，可连续实习4个月";
  assert.equal(groundedBossFit(evidence,mixed,uncertain,directions).skipKind,undefined);
});

test("均衡允许同方向跨框架迁移，但关键词、否定句、加分项或个人计划不自动升级",()=>{
  const task="使用 React 实现后台数据表格";
  const profile="使用 Vue 实现订单列表分页和异常恢复";
  const role={...job,jd:task+"。有 Node.js 经验优先。"};
  const review=(resumeQuote:string,jdQuote=task)=>groundedBossFit({verdict:"adjacent_match",jdQuote,resumeQuote},role,resumeQuote,directions);
  assert.equal(review(profile).skipKind,undefined);
  for (const quote of ["技能：Vue","没有使用 Vue 做过项目","计划使用 Vue 搭建网站"])
    assert.equal(review(quote).skipKind,"strategy");
  assert.equal(review(profile,"有 Node.js 经验优先").skipKind,"strategy");
  const strict={...role,jd:task+"。必须每周到岗5天。"};
  const verdict={verdict:"adjacent_match",jdQuote:task,resumeQuote:profile} as const;
  assert.equal(groundedBossFit(verdict,strict,profile,directions).skipKind,"evidence");
  assert.equal(groundedBossFit(verdict,strict,profile+"\n每周可到岗3天",directions).skipKind,"mismatch");
});

test("引文允许唯一空白差异并还原原句，不接受改写、歧义、数字拼接或无效编号",()=>{
  const experience="使用 React\n实现后台页面";
  const jd="负责 React 页面开发";
  const input={...job,jd};
  const verdict={verdict:"partial_match",jdQuote:"负责React页面开发",resumeQuote:"使用React实现后台页面"} as const;
  const result=groundedBossFit(verdict,input,experience,directions);
  assert.equal(result.skipKind,undefined);
  assert.equal(result.jdQuote,jd);
  assert.equal(result.resumeQuote,experience);
  for(const source of [experience+"\n"+experience,"使用 React 独立实现后台页面","使用 React，不负责后台页面"]) {
    assert.equal(groundedBossFit(verdict,input,source,directions).skipKind,"invalid_review");
  }
  assert.equal(groundedBossFit({...verdict,resumeQuote:"负责12个项目"},input,"负责1 2个项目",directions).skipKind,"invalid_review");
  const text="项目经历\n使用 React 实现前端搜索";
  const pairs=reviewEvidence(screenRequirements(input,text),input,text);
  assert.deepEqual(pairs,[{evidenceId:1,jdQuote:jd,resumeQuote:"使用 React 实现前端搜索"}]);
  const reference={verdict:"partial_match",evidenceId:1};
  const verified=resolveBossReview(reference,pairs);
  assert.equal(groundedBossFit(verified,input,text,directions).skipKind,undefined);
  assert.equal(groundedBossFit(verified,input,"不同简历",directions).skipKind,"invalid_review");
  for(const bad of [{...reference,evidenceId:0},{...reference,evidenceId:2},{...reference,verdict:"insufficient"},
    {...reference,jdQuote:jd},{...reference,send:true}]) assert.equal(resolveBossReview(bad,pairs),undefined);
  assert.deepEqual(reviewEvidence(screenRequirements(input,"技能\nReact"),input,"技能\nReact"),[]);
});

test("搜索词建议保留实习范围，显式扩充后去重",()=>{
  const {same,related}=bossDirectionOptions("前端开发实习生");
  assert.ok(same.includes("Web前端实习") && related.includes("全栈开发实习"));
  assert.ok([...same,...related].every(q=>q.endsWith("实习")));
  assert.deepEqual(bossDirectionList("前端开发实习生","Web 前端实习","web前端实习","全栈实习"),["前端开发实习生","Web 前端实习","全栈实习"]);
  assert.deepEqual(bossDirectionOptions("非典型岗位"),{same:[],related:[]});
});
