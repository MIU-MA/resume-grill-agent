import type { ScreenRow } from "./hr-screen.js";

type ScreenedJob = {title: string; rows: ScreenRow[]};
const keyOf = (row: ScreenRow) => row.skillKeys?.join("|") ?? row.label;
const priority = {conflict:5, missing:4, review:3, improve:2, met:1, optional:0};

/** Count a requirement at most once per job, even if it is repeated in the duties and qualifications. */
export function recurringRequirements(samples: ScreenedJob[]) {
  type Group = { label:string; key:string; required:number; optional:number; gaps:number;
    evidence:{title:string; quote:string; state: ScreenRow["state"]}[] };
  const groups = new Map<string, Group>();
  for (const {title, rows} of samples) {
    const seen = new Map<string, ScreenRow>();
    for (const row of rows) {
      if (!row.skillKeys && !["每周到岗","实习时长","作品链接","毕业届别","学历","工作年限"].includes(row.label)) continue;
      const key = keyOf(row);
      const existing = seen.get(key);
      if (!existing || priority[existing.state] < priority[row.state]) seen.set(key,row);
    }
    for (const [key,row] of seen) {
      const group: Group = groups.get(key) ?? {key,label:row.label,required:0,optional:0,gaps:0,evidence:[]};
      if (row.state === "optional") group.optional++;
      else {
        group.required++;
        if (row.state !== "met") group.gaps++;
      }
      group.evidence.push({title,quote:row.jdQuote.slice(0,220),state:row.state});
      groups.set(key,group);
    }
  }
  return [...groups.values()].filter(g=>g.evidence.length>=2)
    .sort((a,b)=>b.gaps-a.gaps || b.required-a.required || b.optional-a.optional);
}

const topicQuestions: [RegExp,string][] = [
  [/性能优化|首屏|懒加载|虚拟滚动|渲染耗时|LCP|INP/i,"原来的瓶颈在哪？你改了哪段加载或渲染逻辑？用什么页面和测试条件验证？"],
  [/RAG|召回|向量检索|检索增强|重排|embedding|rerank/i,"检索、重排、生成中你负责哪一步？用哪些问题验证命中和回答质量？"],
  [/Agent|智能体|MCP|工具调用|函数调用|Tool Calling|LangGraph/i,"你接入了哪些工具？调用失败时怎么处理？用什么用例验证任务完成？"],
  [/React|Vue|组件|TypeScript|前端|状态管理|Pinia|Redux/i,"你负责哪个页面或组件？如何处理状态、类型或异常场景？结果怎样验证？"],
  [/大模型|LLM|提示词|Prompt/i,"模型解决什么任务？你如何设计输入、处理失败并核对输出？"],
  [/SQL|数据库|Redis|缓存/i,"原来的查询或缓存有什么问题？你做了什么调整，如何核对结果？"],
];

export function projectQuestion(before: string, labels: string[]) {
  const context = labels.join(" ") + " " + before;
  const outcome = /(?:从|由).{0,16}(?:降至|缩短至|提升到|增至)|(?:减少|提升|降低|节约|缩短|覆盖|支持).{0,6}\d|通过.{1,12}(?:测试|验收)|解决了|避免了|消除了/.test(before);
  const ownership = /只负责|参与|协助|配合|团队/.test(before) && !/本人|独立|我负责|具体负责/.test(before);
  if (ownership) return "这段经历中，你本人负责的模块、具体改动和验证方式分别是什么？";
  if (outcome) return "";
  return topicQuestions.find(([pattern])=>pattern.test(context))?.[1] ??
    "你具体做了什么？说明实现方法，以及能被验证的结果或交付物。";
}

export function nextActions(rows: ScreenRow[], recurring: ReturnType<typeof recurringRequirements>, missingTime: string[]) {
  const steps: {label:string; detail:string}[] = [];
  const add = (label:string,detail:string) => {
    if (!steps.some(s=>s.label===label)) steps.push({label,detail});
  };
  for (const row of rows) if (row.state === "conflict")
    add("核对" + row.label, "岗位写明「" + row.jdQuote + "」，简历写的是「" + row.resumeQuote + "」。先核实能否满足。");
  if (missingTime.length) add("补充实习信息", missingTime.join("、") + "还没识别到。只填你能确认的信息。");
  const counts = new Map(recurring.map(r=>[r.key,r.gaps]));
  const weak = rows.filter(r=>r.state !== "optional" && r.state !== "met" && r.state !== "conflict")
    .sort((a,b)=>(counts.get(keyOf(b)) ?? 0) - (counts.get(keyOf(a)) ?? 0) ||
      Number(b.label==="作品链接") - Number(a.label==="作品链接") || Number(b.state==="improve")-Number(a.state==="improve"));
  for (const row of weak) {
    if (row.note) add(row.label,row.note);
    else if (row.state === "improve") add(row.label,"只有技能提及，缺少可核对的项目实践。" + projectQuestion("",[row.label]));
    else if (row.skillKeys && row.state === "missing")
      add(row.label,"没找到直接证据。若确实做过，补一条能说明个人贡献的项目经历。");
  }
  return steps.slice(0,3);
}
