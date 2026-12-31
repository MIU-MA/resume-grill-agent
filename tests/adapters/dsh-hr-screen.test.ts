import {createHash} from "node:crypto";
import assert from "node:assert/strict";
import {mkdtemp,rm} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {test, type TestContext} from "node:test";
import {createElement} from "react";
import {renderToStaticMarkup} from "react-dom/server";
import {Store} from "../../src/infrastructure/sqlite-store.js";
import {Workspace} from "../../src/core/workspace.js";
import {Boss} from "../../src/core/boss/session.js";
import {BossAutopilot} from "../../src/core/boss/autopilot.js";
import {operations} from "../../src/core/operations.js";
import {BossWorkbench} from "../../src/adapters/dsh/boss/BossWorkbench.js";
import {humanAction,restoreView} from "../../src/adapters/dsh/bridge/actions.js";
import type {BossExecutor} from "../../src/infrastructure/boss-executor/index.js";
import type {LlmJsonRequest} from "../../src/shared/llm-settings.js";
import {viewReference} from "../../src/adapters/dsh/bridge/card-model.js";
import {workspaceView} from "../../src/adapters/dsh/bridge/views.js";

const sample = {role:"前端开发实习生", jd:"使用 React 和 TypeScript 开发应用。Vue 优先。每周到岗 4 天。"};
const before = "参与用户调研。使用 React 和 TypeScript 实现对话页面。";
const after = "使用 React 和 TypeScript 实现对话页面，参与用户调研。";
async function setup(t:TestContext) {
  const home = await mkdtemp(join(tmpdir(),"rg-screen-"));
  const store = new Store(home);
  const calls:LlmJsonRequest[] = [];
  const ws = new Workspace(store,undefined,undefined,undefined,{
    enabled:()=>true,currentMeta:()=>({model:"fixture",isLoopback:false}),
    completeJson:async r=>{
      calls.push(r);
      const {lines} = JSON.parse(r.messages[1].content);
      return {json:{changes:[{key:lines[0].key,after},{key:lines[1].key,after:"主导 Kubernetes 上线，效率提升 98%"}]}};
    }, verify:async()=>{throw Error("不得联网");},
  });
  const pilot = new BossAutopilot(ws);
  t.after(async()=>{await pilot.shutdown();store.close();await rm(home,{recursive:true,force:true,maxRetries:5});});
  const web = await ws.createResume("页面开发","王同学\n教育经历\n示例大学 本科 2027届\n项目经历\n"+before+"\n维护内部组件库。\n技能\nReact");
  const ai = await ws.createResume("AI 应用","李同学\n项目经历\n使用 RAG 构建检索系统");
  return {ws,web,ai,pilot,store,calls};
}

test("DSH 粘贴初筛、按原文改写并另存主简历，恢复不写入、不投递，选新版保留目标与偏好",async t=>{
  const {ws,web,ai,pilot,store,calls}=await setup(t);
  const saved = pilot.saveDefault({resumeId:ai.id,directions:["前端实习"],cities:["杭州"],preferences:"远程优先",exclude:["中介"]},"precise");
  const first = await humanAction(ws,{action:"boss-screen",sample});
  assert.ok(first.kind==="boss" && first.screening);
  const report=first.screening;
  assert.equal(report.recommended,web.id);
  assert.equal(report.edits[0].after,"使用 React 和 TypeScript 实现对话页面。参与用户调研。");
  assert.ok(report.ats.find(c=>c.label==="PDF 文字层")?.ok);
  assert.equal(calls.length,0);
  const html=renderToStaticMarkup(createElement(BossWorkbench,{view:first,busy:false,run:async()=>{throw Error("渲染不执行");}}));
  for (const phrase of ["主简历对比","简历证据","非必需","ATS 可读性","选为本轮简历","按 JD 优化"]) assert.ok(html.includes(phrase));
  assert.ok(html.includes("正在核对 · " + web.name));
  assert.ok(html.includes("本轮发送 · " + ai.name));
  assert.deepEqual(viewReference(first),{action:"boss"});
  const alternate = await humanAction(ws,{action:"boss-screen",sample,resumeId:ai.id});
  assert.ok(alternate.kind==="boss" && alternate.screening?.resumeId===ai.id);
  const aiResult = await humanAction(ws,{action:"boss-screen",sample:{...sample,jd:sample.jd+" 联系 hr@example.com"},resumeId:web.id,rewrite:true});
  assert.ok(aiResult.kind==="boss" && aiResult.screening);
  assert.equal(calls.length,1);
  assert.ok(!calls[0].messages[1].content.includes("hr@example.com"));
  assert.ok(!calls[0].messages[1].content.includes("RAG"));
  assert.equal(aiResult.screening.edits.filter(c=>c.ai).length,1);
  assert.equal(aiResult.screening.edits[0].after,after);
  const key=report.edits[0].key;
  const save = {action:"boss-screen-save",sample,resumeId:web.id,fingerprint:report.fingerprint,
    accepted:[{key,after}],name:"前端版"};
  await assert.rejects(restoreView(ws,save),/只能查询/);
  await assert.rejects(humanAction(ws,{...save,sample:{...sample,jd:"不同 JD"}}),/已变化/);
  await assert.rejects(humanAction(ws,{...save,accepted:[{key,after:"主导开发并提升 99%"}]}),/未通过核对/);
  assert.equal(ws.listResumes().length,2);
  const result=await humanAction(ws,save);
  assert.ok(result.kind==="boss" && result.screening);
  const version=ws.resume(result.screening.resumeId);
  assert.equal(version.name,"前端版.pdf");
  assert.equal(version.parentId,web.id);
  assert.equal(version.jobId,undefined);
  assert.equal(version.text,web.text.replace(before,after));
  assert.equal(ws.resume(web.id).text,web.text);
  assert.equal(pilot.status(),undefined);
  assert.equal(pilot.defaultGoalId(),saved.id);
  assert.deepEqual(store.list("job"),[]);
  assert.deepEqual(store.list("boss-delivery"),[]);
  assert.ok(!operations(ws).some(op=>op.name.includes("screen") && !op.readOnly));
  const searches:string[]=[];
  new Boss(ws).useExecutor({ready:true,browserSessionId:"test",request:async(path:string,input:{query:string})=>{
    assert.equal(path,"/search"); searches.push(input.query);return {readId:"empty",query:input.query,state:"empty",jobs:[]};
  }} as unknown as BossExecutor);
  const started=await humanAction(ws,{action:"boss-autopilot-start",target:{goalId:saved.id,preferences:saved.preferences,resumeId:version.id}});
  assert.ok(started.kind==="boss" && started.automatic);
  const done=await pilot.wait(started.automatic.id);
  assert.equal(done.goal.resumeId,version.id);
  assert.deepEqual(done.goal.exclude,saved.exclude);
  assert.deepEqual(done.goal.cities,saved.cities);
  assert.equal(done.goal.preferences,saved.preferences);
  assert.equal(done.strategy,"precise");
  assert.deepEqual(searches,saved.directions);
  assert.equal(pilot.defaultGoalId(),saved.id);
});

test("从列表核对 JD 后初筛，仅复用已核实的详情并防止过期正文",async t=>{
  const {ws,store,calls,web}=await setup(t);
  const job={url:"https://www.zhipin.com/job_detail/fixture.html",title:sample.role,company:"示例",description:"",salary:"面议"};
  const boss = new Boss(ws);
  const requests:string[]=[];
  boss.useExecutor({ready:true,browserSessionId:"test",request:async(path:string)=>{
    requests.push(path);
    if(path==="/search")return {readId:"sample",state:"ready",query:"前端",jobs:[job]};
    if(path==="/inspect-job")return {...job,description:sample.jd,kind:"detail",matched:true,truncated:false,blockers:[]};
    throw Error("意外请求");
  }} as unknown as BossExecutor);
  const scan = await boss.search("前端");
  const res=await humanAction(ws,{action:"boss-screen-detail",scanId:scan.id,url:job.url});
  assert.ok(res.kind==="boss" && res.screening);
  assert.equal(res.screening.recommended,web.id);
  const jobId=res.screenJobs[0].id;
  const op=operations(ws).find(op=>op.name==="hr_screen")!;
  assert.ok(op.readOnly);
  const report=await op.run({jobId}) as typeof res.screening;
  assert.equal(report.recommended,web.id);
  assert.deepEqual(requests,["/search","/inspect-job"]);
  assert.equal(calls.length,0);
  store.put("job",{id:jobId,jd:"过期 JD"});
  await assert.rejects(humanAction(ws,{action:"boss-screen",sample:{jobId}}),/已变化/);
});

test("按人工记录统计核验投递的回复，按投递时的简历 ID 和策略分组，可更正或清空",async t=>{
  const {ws,store,web}=await setup(t);
  store.put("boss-delivery",{id:"delivery",resumeId:web.id,resumeName:web.name,status:"finished"});
  store.put("boss-autopilot",{id:"run",strategy:"balanced",status:"finished"});
  store.put("boss-autopilot-item",{id:"item",runId:"run",deliveryId:"delivery",status:"sent"});
  const save=async(revision:number,reply?:boolean)=>humanAction(ws,{action:"save-application-followup",channel:"boss",applicationId:"delivery",
    revision,data:{stage:"waiting",note:"",dueDate:"",reply}});
  const stats=()=>workspaceView(ws).bossResponses!;
  assert.equal(stats().total.rate,null);
  await save(0,true);
  assert.equal(stats().strategies[0].name,"均衡投递");
  assert.equal(stats().strategies[0].rate,100);
  assert.equal(stats().resumes[0].id, web.id);
  await save(1,false);
  assert.equal(stats().total.rate,0);
  await save(2);
  assert.equal(stats().total.unrecorded,1);
  assert.equal(stats().total.rate,null);
  assert.equal(store.get<{status:string}>("boss-delivery","delivery").status,"finished");
});

test("实习信息可单独确认保存，拒绝覆盖和非法日期，另存后重新核对",async t=>{
  const {ws,web,pilot,store,calls}=await setup(t);
  const first=await humanAction(ws,{action:"boss-screen",sample,resumeId:web.id});
  assert.ok(first.kind==="boss" && first.screening);
  assert.deepEqual(first.screening.timeFields,["arrival","days","months"]);
  assert.match(first.screening.edits[0].question,/本人/);
  const availability={arrival:"2027-02-01",days:4,months:5};
  const save={action:"boss-screen-save",sample,resumeId:web.id,fingerprint:first.screening.fingerprint,
    name:"前端实习",accepted:[],availability};
  await assert.rejects(humanAction(ws,{...save,availability:{graduation:"2028-06"}}),/已有这项信息/);
  for(const invalid of [{days:8},{months:0},{arrival:"2027-02-29"},{days:3.5},{extra:"忽略核对"},{}]){
    await assert.rejects(humanAction(ws,{...save,availability:invalid}));
  }
  assert.equal(ws.listResumes().length,2);
  const updated=await humanAction(ws,save);
  assert.ok(updated.kind==="boss" && updated.screening);
  const version=ws.resume(updated.screening.resumeId);
  assert.equal(version.parentId,web.id);
  assert.equal(version.text.split("\n")[1],"最早2027年2月1日到岗 · 每周可到岗4天 · 可连续实习5个月");
  assert.deepEqual(updated.screening.timeFields,[]);
  assert.equal(updated.screening.rows.find(r=>r.label==="每周到岗")?.state,"met");
  assert.equal(ws.resume(web.id).text,web.text);
  assert.equal(calls.length,0);
  assert.equal(pilot.status(),undefined);
  assert.deepEqual(store.list("boss-delivery"),[]);
});

test("多岗位只按已核实且不重复的 JD 计数，保留加分项和原句，不干扰当前推荐",async t=>{
  const {ws,web,store,calls}=await setup(t);
  function job(slug:string,jd:string,verified=true) {
    const saved=ws.addJob({company:"模拟"+slug,role:sample.role,jd,sourceUrl:"https://www.zhipin.com/job_detail/"+slug+".html"});
    if(verified) store.put("boss-evidence",{id:"boss-evidence:"+saved.id,jobId:saved.id,jdHash:createHash("sha256").update(jd).digest("hex")});
    return saved.id;
  }
  const jd="要求 TS。使用 TS 开发页面。Vue 优先。每周到岗 5 天。";
  const a=job("a",jd),b=job("b",jd),c=job("a","熟悉 Rust。"),unverified=job("d","掌握 PHP。",false);
  const query={action:"boss-screen",sample,resumeId:web.id};
  await assert.rejects(humanAction(ws,{...query,compareJobIds:[unverified]}));
  await assert.rejects(humanAction(ws,{...query,compareJobIds:Array(10).fill(a)}));
  const first=await humanAction(ws,{...query,compareJobIds:[a,b,a,c]});
  assert.ok(first.kind==="boss" && first.screening);
  assert.equal(first.screening.recommended,web.id);
  const {comparison}=first.screening;
  assert.deepEqual(comparison.ids,[a]);
  assert.equal(comparison.total,2);
  assert.deepEqual(comparison.recurring.map(r=>[r.label,r.required,r.optional,r.gaps]),
    [["每周到岗",2,0,2],["TypeScript",2,0,0],["Vue",0,2,0]]);
  assert.ok(comparison.recurring.every(r=>r.evidence.length===2 && jd.includes(r.evidence[1].quote)));
  const html=renderToStaticMarkup(createElement(BossWorkbench,{view:first,busy:false,run:async()=>{throw Error("渲染不执行");}}));
  for (const phrase of ["投递前优先检查","补充实习信息","对照更多岗位","证据待补 2 份","加分 2 份"]) assert.ok(html.includes(phrase),phrase);
  const current=job("e",sample.jd);
  const op=operations(ws).find(op=>op.name==="hr_screen")!;
  const report=await op.run({jobId:current,compareJobIds:[a,b,c]}) as typeof first.screening;
  assert.deepEqual(report.comparison.recurring.map(r=>r.gaps),[2,0,0]);
  assert.equal(calls.length,0);
  assert.deepEqual(store.list("boss-delivery"),[]);
});
