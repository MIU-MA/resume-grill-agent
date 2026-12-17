import { skillFamily, skillTerms } from "./boss-recruitment.js";
import { resumeSectionHeading } from "./resume-structure.js";

const optional = /优先|加分|更佳|可放宽|不限|非必[须需]|非硬性|不强制|不要求|无需|不作要求|有兴趣|有热情|有强烈兴趣|nice to have|prefer(?:red|able)?\b/i;
export const projectAction = /搭建|使用|采用|基于|用.{1,18}开发|负责|实现|重构|维护|构建|完成|设计|解决|降低|降至|缩短|开发了|接入|参与|编写|调试|部署|集成|封装|优化了|built|implemented|developed|designed|using/i;
export const experienceSections = new Set(["project", "work", "internship", "competition", "campus"]);
export const negated = /暂未|没有|未使用|不熟悉|未接触|未掌握|尚未|未曾|不了解|没用过|不会|不具备|从未|never used|no experience/i;

export function screeningClauses(jd: string) {
  let extra = false;
  return jd.split(/[\r\n。；;]/).map(s => s.trim()).filter(Boolean).flatMap(line => {
    const heading = line.replace(/^[\s\d.、)）(（•\-★【]+/,"");
    if (/^(?:加分项|优先条件|优先考虑|加分条件|额外优势|nice to have|preferred qualifications)\s*(?:[】：:]|$)/i.test(heading)) extra = true;
    if (/^(?:任职要求|岗位要求|任职资格|必备条件|硬性要求|实习要求|工作职责|岗位职责|required qualifications)\s*(?:[】：:]|$)/i.test(heading)) extra = false;
    // Preserve comma-separated lists (including graduation cohorts) within a requirement.
    return line.split(/[，,](?=\s*(?:需|会用|具备|有|能|可|懂|掌握|熟悉|了解|理解|精通|善于|擅长|使用|负责|要求|实习|连续|持续|每周|至少|必须|并|加分|不要求|最好|仅限|[a-zA-Z]+\s*优先|[\d一二三四五六七八九十]+\s*个?月[^，,]{0,8}优先))|(?<=优先|加分|更佳)[，,]|、(?=每周|实习期)/)
      .map(s => s.trim()).filter(Boolean).map(quote => ({quote, extra: extra || optional.test(quote)}));
  });
}

type Term = ReturnType<typeof skillTerms>[number];
export function skillGroups(quote: string): Term[][] {
  const text = quote.normalize("NFKC");
  const terms = skillTerms(text);
  const groups: Term[][] = [];
  // Keep “任选一门” local to the list it modifies, even when the same sentence has another list.
  const choice = /至少(?:一|1)(?:个|种|门|项|款)|(?:中|任|其中|选其)(?:的)?一(?:个|种|门|项|款)|任选|选一|均可|任意一|one of/i;
  const either = /^(?:或(?:者|是)?|or)$/i;
  let end = 0;
  const spans = terms.map(term => {
    const start = text.indexOf(term.label,end);
    const join = text.slice(end,start).trim();
    end = start + term.label.length;
    return {term,join,end};
  });
  for (let i=0; i<spans.length;) {
    let j=i+1;
    while (j<spans.length && (either.test(spans[j].join) || /^(?:、|,|\/|和|及)$/.test(spans[j].join))) j++;
    const prefix = spans[i].join.split(/[,、)；;]|掌握|熟悉|具备|了解|使用/).at(-1)!;
    const suffix = (spans[j]?.join ?? text.slice(spans[j-1].end)).split(/[,、]/)[0];
    const choose = /(?:one of|任选|任意一(?:项|种|门)?|至少(?:一|1)(?:个|种|门|项|款))[^,、)]{0,18}$/i.test(prefix) || choice.test(suffix);
    for (let k=i; k<j; k++) {
      const {term,join} = spans[k];
      if (k===i || (!choose && !either.test(join))) groups.push([term]);
      else if (!groups.at(-1)!.some(t=>t.key===term.key)) groups.at(-1)!.push(term);
    }
    i=j;
  }
  return groups;
}

type Proof = {line:string; direct:boolean; note?:string};
const connections = [
  {key:"性能优化",signal:/首屏|虚拟(?:列表|滚动)|按需加载|懒加载|代码分割|LCP|INP|白屏时间|渲染耗时/i,
    note:"有性能相关实践。补充瓶颈、你采用的办法和前后对比的测试条件。"},
  {key:"rag",signal:/向量检索|召回|重排|rerank|embedding|faiss|milvus|向量库/i,
    note:"有检索相关经历。确认是否将检索结果用于生成，写清你的环节及验证方法。"},
  {key:"agent",signal:/工具调用|函数调用|function calling|tool (?:use|calling)|工作流编排|LangGraph|MCP/i,
    note:"有工具或流程相关实践。若做过智能体，说明工具选择、执行反馈与失败处理。"},
  {key:"状态管理",signal:/\b(?:Redux|Zustand|Pinia|Vuex|MobX)\b/i,
    note:"列出了状态管理工具。补充管理了哪些状态、如何同步更新。"},
  {key:"组件化",signal:/封装.{0,12}组件|组件库|复用.{0,10}组件/,
    note:"有组件相关实践。补充抽象的场景、接口和复用范围。"},
  {key:"数据可视化",signal:/ECharts|AntV|D3\.js|图表|看板/i,
    note:"有可视化相关实践。说明图表展示的指标和用户用它解决的问题。"},
];

/** Choose one continuous source quote per skill. Nearby or related evidence stays explicitly weaker. */
export function skillEvidence(text: string) {
  const exact = new Map<string,Proof>(), related = new Map<string,Proof>();
  let section = "general";
  for (const source of text.split(/\r?\n/)) {
    const line = source.trim();
    const heading = resumeSectionHeading(line);
    if (heading) {section=heading.kind; continue;}
    if (!line || ["education","awards"].includes(section)) continue;
    const fragments = line.split(/[。；;]/).flatMap(s => s.split(/[，,](?=\s*(?:暂未|未|尚未|没有|不|没|从未|计划|正[在]?学习|使用|采用|基于|负责|掌握|熟悉|了解))/));
    for (const fragment of fragments) {
      if (!fragment.trim() || negated.test(fragment)) continue;
      const direct = (experienceSections.has(section) || section === "general" || section === "custom") &&
        projectAction.test(fragment) && !/计划|希望|期望|求职意向|拟使用|正在学习|学习中|学习使用|准备学习/.test(fragment);
      const evidence = {line:negated.test(line) ? fragment.trim() : line,direct};
      for (const {key} of skillTerms(fragment)) {
        for (const id of new Set([key,skillFamily(key)])) {
          if (!exact.has(id) || (!exact.get(id)!.direct && direct)) exact.set(id,evidence);
        }
      }
      if (direct) for (const {key,signal,note} of connections) {
        if (!related.has(key) && signal.test(fragment)) related.set(key,{...evidence,direct:false,note});
      }
    }
  }
  return (terms: Term[]) => {
    const hits = terms.map(t=>exact.get(t.key)).filter(hit=>!!hit);
    const direct = hits.find(hit=>hit.direct);
    if (direct) return direct;
    for (const term of terms) {
      const version = exact.get(skillFamily(term.key));
      if (version && term.key !== skillFamily(term.key) && !exact.has(term.key))
        return {line:version.line,direct:false,note:"有相关技术经历，原文未核实 JD 指定的版本。"};
      if (related.has(term.key)) return related.get(term.key);
    }
    return hits[0];
  };
}
