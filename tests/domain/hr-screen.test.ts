import assert from "node:assert/strict";
import { test } from "node:test";
import { atsReadability, rankMasters, recommendedMaster, screenRequirements } from "../../src/domain/hr-screen.js";
import { bossResponseStats } from "../../src/domain/boss-response.js";

const job = {role:"前端开发实习生",company:"样本",jd:"熟悉 React / TypeScript，具备前端性能优化经验。每周到岗 4 天。Vue 优先。"};
const text = "实习生\n项目经历\n使用 React 和 TypeScript 开发聊天页面。\n技能\n性能优化、React";

test("HR 初筛按项目证据、技能提及、未注明、非必需和实际冲突分别判断", () => {
  const rows = screenRequirements(job,text);
  const states = Object.fromEntries(rows.map(r => [r.label,r.state]));
  assert.deepEqual(states,{React:"met",TypeScript:"met",性能优化:"improve",每周到岗:"missing",Vue:"optional"});
  assert.ok(rows.every(r => job.jd.includes(r.jdQuote) && (!r.resumeQuote || text.includes(r.resumeQuote))));
  for (const [suffix,status] of [["每周可到岗4天","met"],["可每周到岗3天","conflict"],["不能保证每周到岗4天","missing"]]) {
    assert.equal(screenRequirements(job,text+"\n"+suffix).find(r=>r.label==="每周到岗")?.state,status);
  }
  const choice = screenRequirements({...job,jd:"熟悉 React 或 Vue。\n加分项：\n掌握 Python。"},text);
  assert.deepEqual(choice.map(r=>r.state),["met","optional"]);
  assert.equal(screenRequirements({...job,jd:"使用 Vue"},"项目经历\n从未使用过 Vue")[0].state,"missing");
});

test("同一 JD 的推荐不依赖文件名，同等证据、全无证据或明确冲突不擅选", () => {
  const a = {id:"1",name:"前端.pdf",text:"项目经历\n设计了基于 RAG 的问答系统"};
  const b = {id:"2",name:"后端.pdf",text};
  assert.equal(recommendedMaster(rankMasters(job,[a,b])),"2");
  assert.equal(recommendedMaster(rankMasters(job,[a])),undefined);
  assert.equal(recommendedMaster(rankMasters(job,[b,{...b,id:"3"}])),undefined);
  assert.equal(recommendedMaster(rankMasters(job,[{...b,text:text+"\n可每周到岗2天"}])),undefined);
  assert.equal(recommendedMaster(rankMasters({...job,jd:"熟悉 RAG"},[a,b])),"1");
});

test("ATS 对照 PDF 原始文字层和排版，OCR 正文不掩盖扫描件风险，实习时间只按明确文字识别", () => {
  const saved = text+"\n教育经历\n预计2027年6月毕业\n每周可到岗4天，可实习3个月";
  const checks = atsReadability(saved,{text:"",pages:1,sparse:[1],columns:[]},true,true);
  assert.equal(checks.find(r=>r.label==="PDF 文字层")?.ok,false);
  assert.equal(checks.find(r=>r.label==="技能")?.ok,false);
  const complete = atsReadability(saved,{text:saved,pages:2,sparse:[],columns:[2]},true,true);
  assert.deepEqual(complete.filter(r=>!r.ok).map(r=>r.label),["阅读顺序","到岗时间"]);
  assert.ok(!atsReadability(saved,undefined,false,false).some(r => r.label === "到岗时间"));
});

test("回复率按核验成功且人工记录的样本统计，排除未记录、待核实、其他渠道及重复记录", () => {
  const d = {id:"a",status:"finished",resumeId:"r1",resumeName:"同名简历"};
  const summary = bossResponseStats([d,d,{...d,id:"b"},{...d,id:"c",resumeId:"r2"},{...d,id:"d",status:"uncertain"}],[
    {channel:"boss",applicationId:"a",reply:true},{channel:"boss",applicationId:"b",reply:false},
    {channel:"mail",applicationId:"c",reply:true},{channel:"boss",applicationId:"d",reply:true},
  ],new Map([["a","precise"],["b","broad"]]));
  assert.deepEqual(summary.total,{id:"all",name:"全部",rate:50,sent:3,recorded:2,unrecorded:1,replies:1});
  assert.deepEqual(summary.resumes.map(r=>r.rate),[50,null]);
  assert.deepEqual(summary.strategies.map(r=>r.rate),[100,0,null]);
});

test("初筛只合并相邻备选技能，单列作品链接，不把基础技能算入任选项", () => {
  const jd="需要 HTML、CSS 和 JavaScript，熟悉 React 或 Vue 中的一种。要提供项目仓库链接。";
  const partial="项目经历\n使用 React 实现搜索页面。";
  const rows=screenRequirements({...job,jd},partial);
  assert.deepEqual(rows.map(r=>[r.label,r.state]),[["HTML","missing"],["CSS","missing"],["JavaScript","missing"],
    ["React 或 Vue","met"],["作品链接","missing"]]);
  const separated=screenRequirements({...job,jd:"掌握 HTML、CSS 和 JavaScript 并了解 React/Vue 中的一种。"},partial);
  assert.deepEqual(separated.map(r=>r.state),["missing","missing","missing","met"]);
  const link="https://github.com/example/fixture";
  const row=screenRequirements({...job,jd},partial+"\n"+link).find(r=>r.label==="作品链接");
  assert.equal(row?.resumeQuote,link);
  assert.equal(row?.state,"review");
  assert.match(row?.note??"",/未打开/);
});

test("实习最低周期与更长优先周期分开，技能别名和任选列表保留证据", () => {
  const jd="掌握 Python / Go / Java 中至少一门，熟悉 LLM 工具调用。每周 4–5 天，连续实习至少 4 个月，6 个月及以上优先。";
  const resume="项目经历\n使用 Python 实现 Tool Calling。\n每周可到岗4天，可连续实习4个月";
  const rows=screenRequirements({...job,jd},resume);
  const state=(name:string)=>rows.find(r=>r.label===name)?.state;
  assert.equal(state("每周到岗"),"met");
  assert.equal(state("实习时长"),"met");
  assert.equal(state("Python 或 Go 或 Java"),"met");
  assert.equal(state("工具调用"),"met");
  assert.equal(state("LLM"),"missing");
  assert.ok(rows.some(r=>r.jdQuote.includes("6 个月") && r.state==="optional"));
  const past = atsReadability("去年实习期间每周到岗5天，可连续实习6个月",undefined,true,false);
  assert.ok(past.filter(c=>["每周出勤","实习周期"].includes(c.label)).every(c=>!c.ok));
  for (const [fact,want] of [["可连续实习3个月","conflict"],["可连续实习至少3个月","review"],
    ["去年可连续实习3个月","missing"],["不能保证连续实习4个月","missing"]]) {
    assert.equal(screenRequirements({...job,jd},fact).find(r=>r.label==="实习时长")?.state,want);
  }
});

test("简历的版本、否定和相关实践不会被误报为直接满足", () => {
  const jd="掌握 HTML5、CSS3，熟悉 Vue3，理解 TypeScript。有 React 实践经验优先。";
  const resume="项目经历\n用 Vue 3 和 TS 开发组件，尚未接触 React。\n技能\nHTML5、CSS3";
  const rows=screenRequirements({...job,jd},resume);
  assert.deepEqual(Object.fromEntries(rows.map(r=>[r.label,r.state])),{Vue3:"met",TypeScript:"met",HTML5:"improve",CSS3:"improve",React:"optional"});
  assert.equal(rows.find(r=>r.label==="React")?.resumeQuote,undefined);
  assert.equal(screenRequirements({...job,jd:"熟悉 Vue3。"},"项目经历\n使用 Vue2 开发管理页面")[0].state,"improve");
  const proof="使用 React 实现列表虚拟滚动，首屏加载从 4 秒降至 2 秒。";
  const related=screenRequirements({...job,jd:"具备性能优化经验。"},"项目经历\n"+proof)[0];
  assert.equal(related.state,"improve");
  assert.equal(related.resumeQuote,proof);
  assert.match(related.note??"",/测试条件/);
  assert.equal(screenRequirements({...job,jd:"掌握 RAG。"},"项目经历\n负责向量检索和重排")[0].state,"improve");
});

test("括号里的同类库或工具按组择一，性能调优接受同义表述",()=>{
  const jd="熟悉至少一种组件库（Ant Design / Element Plus / MUI 等）。使用至少一种编程助手（如 Cursor、Codex）。具备性能调优经验。";
  const resume="项目经历\n使用 AntD 开发后台，使用 Codex 编写测试。负责首页性能优化。";
  const rows=screenRequirements({...job,jd},resume);
  assert.deepEqual(rows.map(r=>[r.label,r.state]),[
    ["Ant Design 或 Element Plus 或 MUI","met"],["Cursor 或 Codex","met"],["性能调优","met"]]);
});

test("毕业届别有起止范围时，不把之后毕业的学生误判为冲突",()=>{
  const state=(jd:string,year:number)=>screenRequirements({...job,jd},"教育经历\n某大学 "+year+"届本科生")
    .find(row=>row.label==="毕业届别")?.state;
  for(const jd of ["2028 届及以后毕业","仅限 2028 届或之后毕业","6. 2028届及以后毕业，本科及以上学历在读"]) {
    assert.equal(state(jd,2029),"met");
    assert.equal(state(jd,2028),"met");
    assert.equal(state(jd,2027),"conflict");
  }
  assert.equal(state("面向 2028 届及以前毕业的同学",2027),"met");
  assert.equal(state("面向 2028 届",2029),"conflict");
  assert.equal(state("面向 2028 届以后",2028),"review");
});
