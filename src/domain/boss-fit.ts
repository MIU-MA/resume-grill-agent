import { z } from "zod";
import type { BossJobFacts } from "./boss-inspection.js";
import { bossDirectionConflict, checkBossRequirements, classifyBossRecruitment } from "./boss-recruitment.js";
import type { ScreenRow } from "./hr-screen.js";
import { screeningClauses, negated, projectAction } from "./hr-evidence.js";
import type { BossSkip } from "./boss-skip.js";
import { bossStrategies, type BossMatchStrategy } from "./boss-strategy.js";
import { cityNamePrefix, matchesJobTitle } from "./job-search.js";
import { matchSalary, type SalaryFilter } from "./salary.js";

export type BossFitGoal = {
  directions: string[];
  cities: string[];
  exclude: string[];
  salary?: SalaryFilter;
  preferences?: string;
};
export type BossFitJob = { role: string; company: string; jd: string; facts?: BossJobFacts };
const normalize = (text: string) => text.normalize("NFKC").toLowerCase().replace(/\s+/g, "");

/** A literal preference hit can move a card forward within its page. Keep every row and preserve ties. */
export function prioritizeBossRows<T extends { title: string; description: string }>(rows: T[], preference?: string): T[] {
  if (!preference?.trim()) return rows;
  const terms = preference.split(/[，,、；;\n]/).map(term => normalize(term).replace(/^(?:偏好|优先考虑)/, "").replace(/优先$/, ""))
    .filter(term => term.length >= 2 && !/也考虑|不限|不考虑|不要求/.test(term));
  const priority = (row: T) => {
    const card = normalize(row.title + "\n" + row.description);
    return terms.some(term => card.includes(term));
  };
  return rows.map(row => ({ row, preferred: priority(row) }))
    .sort((a, b) => Number(b.preferred) - Number(a.preferred)).map(entry => entry.row);
}

export function bossHardExclusion(goal: BossFitGoal, job: BossFitJob, listSalary: string): BossSkip | undefined {
  const text = normalize([job.company, job.role, job.jd].join("\n"));
  const excluded = goal.exclude.find(term => text.includes(normalize(term)));
  if (excluded) return { kind: "constraint", reason: "命中已保存的排除条件：" + excluded };
  if (goal.cities.length) {
    const addressLine = job.jd.match(/(?:工作地点|工作地址|工作城市|工作地)\s*[:：]\s*([^\r\n。；;]+)/)?.[1];
    const address = addressLine?.split(/[，,]/)[0];
    const locations = [job.facts?.city, address].filter((value): value is string => !!value?.trim());
    const matches = locations.map(place => place.split(/[、/／]/).some(part => {
      const cityPart = normalize(part).replace(/^[\p{Script=Han}]{2,8}省/u, "");
      return goal.cities.some(city => cityPart.startsWith(normalize(city).replace(/市$/, "")));
    }));
    if (!locations.length || !matches.every(Boolean)) {
      const target = goal.cities.join("、");
      const explicitCity = job.facts?.city.trim() || (address && (address.match(cityNamePrefix)?.[0] === address || /^[\p{Script=Han}]{2,10}市/u.test(address)));
      const uncertainLocation = /远程|不限|多地|全国|待定|待确认|待沟通|面议|另议|协商|可选|未[定知]|暂无|待分配/;
      if (explicitCity && address === addressLine && !matches.includes(true) && !locations.some(place => uncertainLocation.test(place)))
        return { kind: "constraint", reason: `岗位工作地点为「${locations.join(" / ")}」，限定城市为「${target}」` };
      return { kind: "evidence", reason: "无法从岗位工作地点核实限定城市：" + target };
    }
  }
  const pay = job.facts?.salary.trim() || listSalary;
  const salaryMatch = matchSalary(pay, goal.salary);
  if (salaryMatch === "outside") return { kind: "constraint", reason: `岗位薪资「${pay}」与限定范围没有交集` };
  if (salaryMatch === "different_period") return { kind: "evidence", reason: `岗位报价「${pay}」与限定薪资的计薪周期不同，无法直接比较` };
  if (salaryMatch === "unknown") return { kind: "evidence", reason: "岗位报价不足以核实限定薪资" + (pay ? `：「${pay}」` : "") };
}

export const bossFitResponse = z.strictObject({
  verdict: z.enum(["match", "partial_match", "adjacent_match", "direction_conflict", "requirement_conflict", "insufficient"]),
  jdQuote: z.string().trim().max(500),
  resumeQuote: z.string().trim().max(500),
});
type FitResponse = z.infer<typeof bossFitResponse>;
const referencedFit = z.strictObject({
  verdict: z.enum(["match","partial_match","adjacent_match"]),
  evidenceId: z.number().int().positive(),
});

function realTask(text: string) {
  return projectAction.test(text) && !negated.test(text) && !/计划|希望|期望|拟使用|求职意向|正在学习|准备学习/.test(text);
}

/** Offer exact source pairs as an alternative to retyping fragile multi-line quotes. */
export function reviewEvidence(rows: ScreenRow[], job: BossFitJob, resume: string) {
  return rows.flatMap(({state,skillKeys,jdQuote,resumeQuote}) => {
    if (!skillKeys || !resumeQuote || (state !== "met" && state !== "improve") || !realTask(resumeQuote) ||
        jdQuote.length > 500 || resumeQuote.length > 500 || !job.jd.includes(jdQuote) || !resume.includes(resumeQuote)) return [];
    return [{jdQuote,resumeQuote}];
  }).filter((p,i,all)=>all.findIndex(q=>q.jdQuote===p.jdQuote && q.resumeQuote===p.resumeQuote)===i)
    .slice(0,6).map((pair,i)=>({evidenceId:i+1,...pair}));
}

export function resolveBossReview(value: unknown, evidence: ReturnType<typeof reviewEvidence>): FitResponse | undefined {
  const direct = bossFitResponse.safeParse(value);
  if (direct.success) return direct.data;
  const ref = referencedFit.safeParse(value);
  if (!ref.success) return;
  const pair = evidence.find(p=>p.evidenceId===ref.data.evidenceId);
  if (pair) return {verdict:ref.data.verdict,jdQuote:pair.jdQuote,resumeQuote:pair.resumeQuote};
}

// PDF line wraps and spaces frequently change in model output. Keep a contiguous source slice.
// Never stitch words across omitted content, accept punctuation edits, or pick an ambiguous occurrence.
function sourceQuote(source: string, quote: string) {
  if (!quote || source.includes(quote)) return quote;
  const needle = quote.replace(/\s+/g,"");
  if (needle.length < 2) return;
  const compact = source.replace(/\s+/g,"");
  const start = compact.indexOf(needle);
  if (start < 0 || compact.indexOf(needle,start+1) >= 0) return;
  let index = 0, from = 0;
  for (let i=0;i<source.length;i++) {
    if (/\s/.test(source[i])) continue;
    if (index===start) from=i;
    if (++index===start+needle.length) {
      const actual=source.slice(from,i+1);
      const boundaries = (s: string) => s.replace(/\s+/g," ").replace(/(?<![a-z0-9]) | (?![a-z0-9])/gi,"");
      if (actual.length <= 500 && boundaries(actual) === boundaries(quote)) return actual;
      return;
    }
  }
}

export type BossFit = { reason: string; jdQuote: string; resumeQuote: string; skipKind?: "mismatch" | "strategy" | "evidence" | "invalid_review"; retryable?: boolean };

function mandatoryClauses(jd: string) {
  return screeningClauses(jd).filter(p => !p.extra).map(p => p.quote).join("\n");
}

export function groundedBossFit(response: FitResponse | undefined, job: BossFitJob, resume: string,
  directions: string[], strategy: BossMatchStrategy = "balanced"): BossFit {
  const insufficient = (reason: string, jdQuote = "", resumeQuote = "", retryable = true): BossFit =>
    ({ skipKind: "evidence", reason, jdQuote, resumeQuote, retryable });
  const invalid = (reason: string): BossFit => ({ skipKind: "invalid_review", reason, jdQuote: "", resumeQuote: "", retryable: true });
  if (!response) return invalid("模型未返回可核实的结构化判断");
  const { verdict } = response;
  const jdQuote = sourceQuote(job.jd, response.jdQuote);
  const resumeQuote = sourceQuote(resume, response.resumeQuote);
  if (jdQuote === undefined || resumeQuote === undefined || jdQuote.length === 1 || resumeQuote.length === 1)
    return invalid("模型引文与岗位或简历原文不一致");
  const matched = verdict === "match" || verdict === "partial_match" || verdict === "adjacent_match";
  if (matched && (!jdQuote || !resumeQuote)) return invalid("模型给出的匹配判断缺少岗位或简历原文");
  const direction = bossDirectionConflict(job.jd, directions);
  if (direction && (matched || (verdict === "direction_conflict" && jdQuote &&
      (jdQuote.includes(direction) || direction.includes(jdQuote)))))
    return { skipKind: "mismatch", reason: "JD 明示的岗位方向与目标「" + directions.join("、") + "」不符", jdQuote: direction, resumeQuote: "" };

  const { kind } = classifyBossRecruitment(job.role, "", job.jd, job.facts);
  const requirements = checkBossRequirements(mandatoryClauses(job.jd), resume, [], kind);
  const conflict = requirements.find(r => r.status === "mismatch" && r.resumeQuote && !r.resumeBasis &&
    (matched ||
      (verdict === "requirement_conflict" && jdQuote.includes(r.quote) && resumeQuote &&
        (r.resumeQuote.includes(resumeQuote) || resumeQuote.includes(r.resumeQuote)))));
  if (conflict?.resumeQuote)
    return { skipKind: "mismatch", reason: "岗位与简历明确写出的" + conflict.label + "条件冲突", jdQuote: conflict.quote, resumeQuote: conflict.resumeQuote };
  const unknown = requirements.find(r => r.status === "unknown" &&
    ((matched && /必须|硬性要求|仅限|务必/.test(r.quote)) || (verdict === "insufficient" && jdQuote.includes(r.quote))));
  if (unknown)
    return insufficient("简历原文不足以核实岗位的" + unknown.label + "要求", unknown.quote, unknown.resumeQuote ?? "", false);
  if (matched) {
    const reason = {
      match: "方向与核心技能直接匹配", partial_match: "方向匹配，部分技能有对应经历", adjacent_match: "方向相近，有可迁移经历",
    }[verdict];
    const policy = bossStrategies[strategy];
    if (strategy === "balanced" && verdict === "adjacent_match" && matchesJobTitle(job.role,directions) &&
        realTask(resumeQuote) && screeningClauses(job.jd).some(c=>!c.extra && (c.quote.includes(jdQuote) || jdQuote.includes(c.quote))))
      return { reason: "岗位方向一致，已有可迁移的实践经历", jdQuote, resumeQuote };
    if (!policy.accepted.includes(verdict))
      return { skipKind: "strategy", reason: reason + "，未达到「" + policy.label + "」的要求", jdQuote, resumeQuote };
    return { reason, jdQuote, resumeQuote };
  }
  if (verdict === "insufficient") return insufficient("现有原文不足以确认岗位职责与简历经历匹配", jdQuote, resumeQuote);
  return insufficient("所引原文未能证实岗位方向或必备条件冲突", jdQuote, resumeQuote);
}
