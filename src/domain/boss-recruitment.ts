import { z } from "zod";
import { pastInternship } from "./internship.js";
import { parseResumeStructure } from "./resume-structure.js";
import type { BossJobFacts } from "./boss-inspection.js";
import { matchesJobTitle } from "./job-search.js";
import { parseSalary } from "./salary.js";
import { educationTimelineEvidence, workTimelineEvidence } from "./resume-timeline.js";

export const bossRecruitmentFilter = z.enum(["all", "internship", "campus", "fulltime"]);
export type BossRecruitmentFilter = z.infer<typeof bossRecruitmentFilter>;
type RecruitmentKind = Exclude<BossRecruitmentFilter, "all"> | "unknown";

export const recruitmentLabels = {
  all: "全部",
  internship: "实习",
  campus: "校招",
  fulltime: "全职",
  unknown: "类型待核对",
} as const;

export type Recruitment = {
  kind: RecruitmentKind;
  evidence: { source: "title" | "list" | "jd" | "page"; quote: string }[];
  conflict: boolean;
  parttime?: true;
};

const normalize = (text: string) => text.normalize("NFKC");
export const bossDirection = (query: string) =>
  query.trim().replace(/\s*(?:日常实习|暑期实习|寒假实习|实习生?|校园招聘|校招|社会招聘|社招|全职|\bintern(?:ship)?)$/iu, "").trim() || query.trim();

export function bossSearchQuery(query: string, filter?: BossRecruitmentFilter) {
  if (!query || query.length > 118 || filter === undefined || filter === "all" || filter === "fulltime") return query;
  if (filter === "internship" && /实习|\bintern(?:ship)?\b/i.test(query)) return query;
  if (filter === "campus" && /校招|校园招聘/.test(query)) return query;
  return bossDirection(query) + recruitmentLabels[filter];
}

const clauses = (text: string) => text.split(/[\n。；;]/).map((line) => line.trim()).filter(Boolean);
const preferences = /优先|加分|更佳|者优|prefer(?:red|able)?\b/i;
const unrestricted = /不限|无要求|可放宽|非必须|不作要求|不强制/;
const cohort = "(?:20)?\\d{2}";
const cohortList = new RegExp(
  '(' + cohort + '(?:\\s*(?:届\\s*)?(?:[、,，/和或及]|[-–—~至到])\\s*' + cohort + ')*)\\s*届',
);
type Signal = "internship" | "campus" | "campusCohort" | "social" | "fulltime" | "parttime";
const parttimeAlternatives = /(?:兼职[^。；\n]{0,12}全职|全职[^。；\n]{0,12}兼职)/;
const pageInternship = /([1-7])\s*天\s*[/／]\s*周(?:\s*(\d+)\s*个?月)?/;
const pageExperience = /^(\d+)\s*(?:[-–—~至到]\s*\d+\s*年|年(?:及?以上|以上|\+))(?:经验)?$/;
const pageExperienceMaximum = /^(\d+)\s*年(?:以内|以下)(?:经验)?$/;
const pageExperienceAny = /^(?:经验不限|不限经验)$/;

function recruitmentSignal(text: string, source: Recruitment["evidence"][number]["source"]) {
  const title = source === "title";
  const signals = new Set<Signal>();
  const parttime = title ? /^(?:兼职|日结)|[（(\s·](?:可)?兼职|兼职$/
    : /(?:岗位|职位|工作)(?:类型|性质|形式)\s*[:：]?\s*兼职|^(?:兼职岗位|按日结算)$/;
  if (parttimeAlternatives.test(text) || parttime.test(text))
    signals.add("parttime");
  if (title
    ? /实习(?!经验|经历)|\bintern(?:ship)?\b/i.test(text)
    : /(?:招|招聘|招募|招收).{0,12}实习(?!经验|经历)|(?:岗位|职位|工作|用工)(?:类型|性质|形式)\s*[:：]?\s*(?:全职)?实习|(?:^|本岗位[:：为 ]?)(?:日常|暑期|寒假)?实习生\s*$|实习(?:周期|时长)\s*[:：]|(?:可|能|至少|需)实习\s*[\d一二三四五六半]|实习可转正/i.test(text))
    signals.add("internship");
  if (!signals.has("internship") && /校(?:园招聘|招)|(?:应届毕业生|应届生)专项/.test(text) &&
      !/(?:接受|不限|非|不走).{0,8}校(?:园招聘|招)|校(?:园招聘|招)(?:经验|经历)/.test(text))
    signals.add("campus");
  if (!/接受|可投|优先|不限/.test(text) && cohortList.test(text) &&
      (title || /面向|仅限|限招|招聘|应届|毕业生|^\s*(?:20)?\d{2}/.test(text)))
    signals.add("campusCohort");
  if (/社招|社会招聘/.test(text) && !/标准|同等|流程|区别|不接受|非社招/.test(text)) signals.add("social");
  if (!signals.has("internship") && (title ? /全职|\bfull[ -]time\b/i.test(text)
    : /(?:岗位|职位|用工|工作)(?:类型|性质|形式)\s*[:：]?\s*全职|(?:本岗位|本职位)(?:为|是)全职|^\s*(?:正式)?全职(?:岗位|工作)?\s*$/i.test(text)))
    signals.add("fulltime");
  return signals;
}

export function classifyBossRecruitment(title: string, list: string, jd?: string, facts?: BossJobFacts): Recruitment {
  const evidence: Recruitment["evidence"] = [];
  const groups = [
    { source: "title", texts: [title] },
    { source: "jd", texts: clauses(jd ?? "") },
    { source: "list", texts: clauses(list) },
  ] as const;
  const signals = new Set<Signal>();
  const primary = new Set<Signal>();
  for (const { source, texts } of groups) {
    for (const quote of texts) {
      const text = normalize(quote);
      if (!quote) continue;
      const found = recruitmentSignal(text, source);
      if (!found.size) continue;
      if ([...found].some((signal) => !signals.has(signal)))
        evidence.push({ source, quote });
      for (const signal of found) {
        signals.add(signal);
        if (source !== "list") primary.add(signal);
      }
    }
  }
  if (facts && pageInternship.test(facts.experience)) {
    if (!signals.has("internship")) evidence.push({ source: "page", quote: facts.experience });
    signals.add("internship");
    primary.add("internship");
  }
  const conflict = (signals.has("internship") && (signals.has("campus") || signals.has("social") || signals.has("fulltime"))) ||
    (signals.has("campus") && signals.has("social")) ||
    (signals.has("parttime") && (signals.size > 1 || parttimeAlternatives.test(normalize(jd ?? ""))));
  const confirmed = jd === undefined ? signals : primary;
  // Regular monthly salary and a platform work-experience band can establish the type together.
  // An explicit label or a competing student, contract or part-time signal takes precedence.
  const exp = facts ? normalize(facts.experience).trim() : "";
  const regularWork = facts && !signals.size &&
    (pageExperience.test(exp) || pageExperienceMaximum.test(exp) || pageExperienceAny.test(exp)) &&
    parseSalary(facts.salary)?.period === "month" &&
    !/实习岗位|在校生|应届生专项|非全职|兼职|劳务承揽|项目制|短期用工|小时工|劳务派遣/.test(normalize(title + "\n" + (jd ?? "")));
  if (regularWork) evidence.push({ source: "page", quote: `${facts.experience} · ${facts.salary}` });
  const kind = conflict || confirmed.has("parttime") || (!confirmed.size && !regularWork) ? "unknown"
    : confirmed.has("internship") ? "internship"
    : confirmed.has("campus") || (confirmed.has("campusCohort") && !confirmed.has("social")) ? "campus"
    : "fulltime";
  return {
    kind,
    evidence,
    conflict,
    ...(confirmed.has("parttime") && !conflict ? { parttime: true } : {}),
  };
}

export function bossDirectionConflict(jd: string, directions: string[]) {
  for (const quote of clauses(jd).slice(0, 4)) {
    const role = normalize(quote).match(
      /^(?:现招聘|招聘|招募|诚聘|招收|本岗位为)\s*[:：]?\s*(文员|行政助理|客服|销售(?:顾问|代表|专员)?|保险顾问|直播主播|电话营销)(?=[，,、。\s]|$)/,
    )?.[1];
    if (role && !matchesJobTitle(role, directions)) return quote;
  }
}

export type BossRequirement = {
  label: string;
  quote: string;
  status: "matched" | "mismatch" | "unknown";
  source?: "title" | "page";
  resumeQuote?: string;
  resumeBasis?: string;
};

const degree = /大专|专科|本科|学士|硕士|研究生|博士/;
function degreeRank(text: string) {
  if (/博士/.test(text)) return 4;
  if (/硕士|研究生/.test(text)) return 3;
  if (/本科|学士/.test(text)) return 2;
  if (/大专|专科/.test(text)) return 1;
  return 0;
}
const chineseNumbers: Record<string, number> = { 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9, 十: 10 };
const number = (text: string) => chineseNumbers[text] ?? Number(text);
const years = /(\d+(?:\.\d+)?|[一二两三四五六七八九十])\s*(?:[-–—~至到]\s*\d+\s*)?年/;
const workExperience = /(?:工作|从业|开发|岗位|行业)(?:年限|经验)|(?:^|\s)经验(?:要求)?\s*[:：]/;
const weekDays = /每周\s*(?:可以|可|至少|最少|不少于|不低于|能|到岗|出勤|实习|时间|保证|工作|≥|>=|：|:|\s)*([1-7一二两三四五六七])\s*(?:[-–—~至到]\s*[1-7一二两三四五六七]\s*)?(?:个?完整工作日|个?工作日|天)/;
const duration = /(\d+|[一二两三四五六七八九十])\s*(?:[-–—~至到]\s*\d+\s*)?个?月|半年/;

function findResumeValue(lines: string[], pattern: RegExp, convert: (match: RegExpMatchArray) => number) {
  for (const quote of lines) {
    const match = normalize(quote).match(pattern);
    if (match) {
      const suffix = match.input!.slice(match.index! + match[0].length);
      const lowerBound = /至少|不少于|不低于/.test(match[0]) || /^\s*(?:及?以上|起步|\+)/.test(suffix);
      return { value: convert(match), quote, lowerBound };
    }
  }
}

const asYear = (text: string) => text.length === 2 ? 2000 + Number(text) : Number(text);

export function checkBossRequirements(
  jd: string,
  resume: string,
  cities: string[],
  kind: RecruitmentKind,
  context?: { title: string; facts?: BossJobFacts },
): BossRequirement[] {
  const resumeLines = resume.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  const cohortLines = resumeLines.flatMap((quote) => {
    const text = normalize(quote);
    const match = text.match(/\b((?:20)?\d{2})\s*届(?:毕业生|应届生|本科|硕士|博士|学生|[，,。；; ]|$)/)
      ?? text.match(/(?:预计|计划)\s*(20\d\d)\s*年(?:\s*\d{1,2}\s*月)?\s*毕业/);
    return match ? [{ value: asYear(match[1]), quote }] : [];
  });
  const sections = parseResumeStructure(resume);
  const inferredGraduation = !cohortLines.length ? educationTimelineEvidence(sections, degreeRank) : undefined;
  const graduation = new Set(cohortLines.map(({ value }) => value)).size === 1
    ? cohortLines[0] : inferredGraduation;
  const educationLines = sections.filter((section) => section.kind === "education")
    .flatMap((section) => section.lines);
  const highest = resumeLines.find((line) => /^最高学历\s*[:：]/.test(line) && degree.test(line));
  const education = [...educationLines, ...resumeLines.filter((line) => /^(?:最高)?学历\s*[:：]|20\d\d\s*届(?:本科|硕士|博士)/.test(line))]
    .map((quote) => ({ value: degreeRank(quote), quote }))
    .filter(({ value }) => value > 0)
    .sort((a, b) => b.value - a.value)[0];
  const explicitExperience = findResumeValue(
    resumeLines,
    /^(?:全职|正式|相关)?工作(?:年限|经验)\s*[:：]\s*(\d+(?:\.\d+)?)\s*年|^(\d+(?:\.\d+)?)\s*年(?:及?以上|\+)?(?:全职|正式)?工作经验/,
    (match) => Number(match[1] ?? match[2]),
  );
  const timeline = !explicitExperience ? workTimelineEvidence(sections) : undefined;
  const experience = explicitExperience ?? timeline;
  const availability = resumeLines.filter(line => !pastInternship.test(line) && !/不可|无法|不能|未确定|不保证/.test(line));
  const daysAvailable = findResumeValue(availability,
    /(?:(?:可|保证|能够|计划)(?:每周|到岗[：:\s]*每周)|每周(?:可以|可|能|保证)|^每周(?:到岗|出勤|实习))\s*(?:到岗|出勤|实习|至少|不少于|不低于|\s)*([1-7一二两三四五六七])\s*(?:天|个?工作日)/, match => number(match[1]));
  const monthsAvailable = findResumeValue(availability,
    /(?:(?:可|能够|计划|保证)(?:连续)?实习|实习(?:周期|时长)[：:\s]*)\s*(?:至少|不少于|不低于)?\s*(?:(\d+|[一二两三四五六七八九十])\s*个?月(?!份|底|初|中|\s*\d+日)|半年)/, match => match[1] ? number(match[1]) : 6);
  const results: BossRequirement[] = [];
  const minimum = (label: string, quote: string, required: number, known?: { value: number; quote: string; lowerBound?: boolean }, canExclude = true, source?: BossRequirement["source"]) => {
    const status = !known ? "unknown" : known.value >= required ? "matched" : canExclude && !known.lowerBound ? "mismatch" : "unknown";
    results.push({ label, quote, status, source, ...(known ? { resumeQuote: known.quote } : {}),
      ...(timeline && known === timeline ? { resumeBasis: `按不重叠的工作时间合计 ${timeline.months} 个月` } : {}) });
  };
  const checkCohort = (quote: string, values: number[], range: boolean, source?: BossRequirement["source"]) => {
    const bound = values.length === 1 && normalize(quote).match(/届\s*(?:以及|及|或|及其)\s*(?:以|之)(后|前)/);
    const ambiguous = !bound && /届\s*(?:以|之)[前后]|届\s*(?:及|或)?以[上下]/.test(quote);
    const matches = (year: number) => {
      if (bound) return bound[1] === "后" ? year >= values[0] : year <= values[0];
      return range ? year >= values[0] && year <= values[1] : values.includes(year);
    };
    const status = !graduation || ambiguous ? "unknown" : matches(graduation.value) ? "matched" : inferredGraduation ? "unknown" : "mismatch";
    results.push({ label: "毕业届别", quote, source, status,
      ...(graduation ? { resumeQuote: graduation.quote } : {}),
      ...(inferredGraduation ? { resumeBasis: `按教育经历结束时间推定为 ${inferredGraduation.value} 届` } : {}) });
  };
  const exactExperience = !!explicitExperience && !/年\s*(?:及?以上|\+|起)/.test(explicitExperience.quote);

  for (const quote of clauses(jd)) {
    const parts = quote.split(/[，,](?!\s*(?:20)?\d{2}\s*届)/).map((part) => part.trim());
    for (const part of parts) {
      const text = normalize(part);
      if (preferences.test(text) || unrestricted.test(text)) continue;
      const cohorts = text.match(cohortList);
      if (cohorts && /面向|限|招聘|毕业生|应届|届\s*(?:以及|及|或|及其)\s*(?:以|之)[前后]|^\s*(?:20)?\d{2}/.test(text) &&
          !/接受|可投/.test(text)) {
        const values = [...cohorts[1].matchAll(new RegExp(cohort, "g"))].map(([value]) => asYear(value));
        const range = values.length === 2 && /[-–—~至到]/.test(cohorts[1]);
        checkCohort(part, values, range);
      }
      if (degree.test(text) && /学历(?:要求)?\s*[:：]|(?:大专|专科|本科|学士|硕士|研究生|博士)(?:学历|及以上|以上)|(?:要求|需为|仅限).{0,5}(?:大专|本科|硕士|博士)/.test(text)) {
        const levels = [...text.matchAll(/大专|专科|本科|学士|硕士|研究生|博士/g)].map(([name]) => degreeRank(name));
        const alternatives = /或|\/|、/.test(text);
        const needsAward = /已取得|已获得|已毕业/.test(text);
        const known = needsAward && !/已取得|已获得|已毕业/.test(education?.quote ?? "") ? undefined : education;
        minimum("学历", part, alternatives ? Math.min(...levels) : degreeRank(text), known, Boolean(highest));
      }
      if (workExperience.test(text) && !/实习(?:工作)?经验/.test(text)) {
        const required = text.match(years);
        if (required && !/以内|以下|不超过|毕业|或/.test(text))
          minimum("工作年限", part, number(required[1]), experience, exactExperience);
        else if (required || /必须|要求|需具备/.test(text))
          results.push({ label: "工作经验", quote: part, status: "unknown" });
      }
      const days = kind === "internship" && text.match(weekDays);
      if (days && !/以内|最多|不超过|或者|或每周/.test(text)) minimum("每周到岗", part, number(days[1]), daysAvailable);
      else if (kind === "internship" && /每周.*[\d一二三四五六七].*天/.test(text))
        results.push({ label: "每周到岗", quote: part, status: "unknown" });
      const months = kind === "internship" && /实习|^(?:至少|不少于|连续|持续)/.test(text) && !/实习经验|实习经历|实习背景/.test(text) &&
        !/\d月(?:份|前|后|底|初|中|可|能|到岗|入职|开始|\d+日)|\d{4}年\s*\d+月/.test(text) && text.match(duration);
      if (months && !/试用期|到岗时间|开始日期/.test(text)) {
        if (/以内|以下|不超过|最多|或/.test(text))
          results.push({ label: "实习时长", quote: part, status: "unknown" });
        else minimum("实习时长", part, months[1] ? number(months[1]) : 6, monthsAvailable);
      }
    }
  }
  if (context && kind === "campus" && !/接受|可投|不限|优先/.test(context.title)) {
    const title = normalize(context.title);
    const compact = title.match(cohortList);
    const ranges = compact && /[-–—~至到]/.test(compact[1]);
    const cohorts = ranges
      ? [...compact[1].matchAll(new RegExp(cohort, "g"))]
      : [...title.matchAll(new RegExp(`(${cohort})\\s*(?:届|(?=校招))`, "g"))];
    if (cohorts.length)
      checkCohort(context.title, cohorts.map((value) => asYear(ranges ? value[0] : value[1])), !!ranges, "title");
  }
  const facts = context?.facts;
  if (facts) {
    const pageDegree = degreeRank(facts.education);
    if (pageDegree && !unrestricted.test(facts.education))
      minimum("学历", facts.education, pageDegree, education, Boolean(highest), "page");
    const pageYears = facts.experience.match(pageExperience);
    if (kind !== "internship" && pageYears)
      minimum("工作年限", facts.experience, Number(pageYears[1]), experience, exactExperience, "page");
    const maxYears = facts.experience.match(pageExperienceMaximum);
    if (kind !== "internship" && maxYears)
      results.push({
        label: "工作年限", quote: facts.experience, source: "page",
        status: !experience ? "unknown" : experience.value > Number(maxYears[1]) ? "mismatch" : exactExperience ? "matched" : "unknown",
        ...(experience ? { resumeQuote: experience.quote } : {}),
        ...(timeline ? { resumeBasis: `按不重叠的工作时间合计 ${timeline.months} 个月` } : {}),
      });
    const internship = kind === "internship" && facts.experience.match(pageInternship);
    if (internship) {
      minimum("每周到岗", facts.experience, Number(internship[1]), daysAvailable, true, "page");
      if (internship[2]) minimum("实习时长", facts.experience, Number(internship[2]), monthsAvailable, true, "page");
    }
  }
  if (cities.length) {
    const location = jd.match(/(?:工作地点|工作地址|工作城市|工作地)\s*[:：]\s*([^\r\n。；;]+)/);
    const value = normalize(location?.[1].split(/[，,](?=\s*(?:团队|总部|出差|要求|办公时间))/)[0] ?? facts?.city ?? "");
    const matches = cities.some((city) => value.includes(normalize(city)));
    const flexible = /远程|全国|不限|可选|待定|多地|出差|总部/.test(value);
    results.push({
      label: "工作地点",
      quote: location?.[0] ?? facts?.city ?? "",
      status: matches ? "matched" : value && !flexible ? "mismatch" : "unknown",
      ...(!location && facts?.city ? { source: "page" as const } : {}),
    });
  }
  return results;
}

const technology = /\b(?:go|golang|java|javascript|typescript|ts|js|python|rust|swift|kotlin|react(?:\.js)?(?:\s*(?:1[6-9]|20))?|vue(?:\.js)?(?:\s*[23])?|angular|svelte|next\.js|node\.?js|sql|mysql|postgresql|sqlite|redis|docker|kubernetes|k8s|git|linux|nginx|restful|grpc|html5?|css3?|spring(?:\s+boot)?|flask|django|fastapi|graphql|mongodb|elasticsearch|kafka|pytorch|tensorflow|llm|rag|spark|hadoop|excel|figma|selenium|playwright|sse|webpack|vite|websocket|langchain|langgraph|agent|mcp|embedding|rerank|transformers?|redux|pinia|vuex|ant\s*design|antd|element\s*plus|mui|echarts|antv|three\.js|vitest|jest|cypress|tool\s+(?:use|calling)|function\s+calling|workflow|prompt(?:\s+engineering)?|cursor|codex|claude\s+code)\b|c\+\+|c#|大语言模型|大模型|智能体|工具调用|函数调用|向量检索|检索增强生成|提示词|流式渲染|工作流编排|组件化|状态管理|数据可视化|数据分析|统计建模|自动化测试|性能优化|性能调优|需求分析|用户研究|跨境电商/gi;
const aliases: Record<string, string> = {
  golang: "go", nodejs: "node.js", ts: "typescript", js: "javascript", 大模型: "llm", 大语言模型:"llm",
  智能体: "agent", "antdesign":"antd", "toolcalling":"工具调用", "tooluse":"工具调用", "functioncalling":"函数调用",
  "性能调优":"性能优化", "检索增强生成":"rag", "prompt":"提示词", "promptengineering":"提示词", "workflow":"工作流编排",
};
const skillKey = (text: string) => {
  const key = normalize(text).toLowerCase().replace(/\s+/g,"").replace(/^(vue|react)\.js/, "$1");
  return aliases[key] ?? key;
};
export const skillFamily = (key: string) => key.replace(/^(react|vue|html|css)\d+$/, "$1");
export function skillTerms(text: string) {
  return (normalize(text).match(technology) ?? []).map(label => ({ key: skillKey(label), label }));
}
export function bossSkillEvidence(jd: string, resume: string) {
  const requirements = new Map<string, string>();
  for (const quote of clauses(jd)) {
    for (const term of normalize(quote).match(technology) ?? []) {
      const key = skillKey(term);
      if (!requirements.has(key)) requirements.set(key, quote);
    }
  }
  const matches = new Map<string, { skill: string; quote: string; resumeQuote: string }>();
  for (const resumeQuote of resume.split(/\r?\n/).map((line) => line.trim()).filter(Boolean)) {
    if (/暂无|未掌握|未接触|尚未|没有相关/.test(resumeQuote)) continue;
    for (const term of normalize(resumeQuote).match(technology) ?? []) {
      const key = skillKey(term);
      const quote = requirements.get(key) ?? requirements.get(skillFamily(key));
      if (quote && !matches.has(key)) matches.set(key, { skill: term, quote, resumeQuote });
    }
  }
  return [...matches.values()];
}
