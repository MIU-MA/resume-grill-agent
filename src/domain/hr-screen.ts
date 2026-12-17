import { checkBossRequirements, classifyBossRecruitment, skillTerms } from "./boss-recruitment.js";
import type { BossJobFacts } from "./boss-inspection.js";
import { internshipFields, missingInternshipFields } from "./internship.js";
import { screeningClauses, skillEvidence, skillGroups, experienceSections as experience, projectAction as action, negated } from "./hr-evidence.js";
import { parseResumeStructure } from "./resume-structure.js";
import { tailoringSections, tailoringChangeKey } from "./resume-tailoring.js";
import { modelCanRewriteLine, rewriteFactProblem } from "./resume-tailoring-policy.js";

export type ScreeningJob = { role: string; jd: string; company: string; facts?: BossJobFacts };
export const screenLabels = {
  met: "满足", improve: "建议强化", missing: "待补充", optional: "非必需", conflict: "明确冲突", review: "待核实",
};
export type ScreenRow = { label: string; jdQuote: string; resumeQuote?: string; note?: string; skillKeys?: string[]; state: keyof typeof screenLabels };
const stripBullet = (value: string) => value.replace(/^(?:[-*•·●▪]|\d+[、.)])\s*/, "");
export function screenRequirements(job: ScreeningJob, text: string): ScreenRow[] {
  const {kind} = classifyBossRecruitment(job.role, "", job.jd, job.facts);
  const parts = screeningClauses(job.jd);
  const rows: ScreenRow[] = [];
  const requirements = checkBossRequirements(parts.filter(p => !p.extra).map(p => p.quote).join("\n"),
    text, [], kind, { title: job.role, facts: job.facts });
  for (const r of requirements) {
    const direct = !r.resumeBasis && r.resumeQuote && text.includes(r.resumeQuote);
    const state = !direct || r.status === "unknown"
      ? "review" : r.status === "matched" ? "met" : "conflict";
    rows.push({ label: r.label, jdQuote: r.quote, ...(direct && {resumeQuote: r.resumeQuote}), state: !r.resumeQuote ? "missing" : state });
  }
  const proof = skillEvidence(text);
  const skills = new Map<string, ScreenRow>();
  const other: ScreenRow[] = [];
  for (const {quote, extra} of parts) {
    const terms = skillGroups(quote);
    for (const group of terms) {
      const skillKeys = group.map(t => t.key).sort();
      const key = skillKeys.join("|");
      if (skills.has(key) && (extra || skills.get(key)!.state !== "optional")) continue;
      const hit = proof(group);
      skills.set(key, {label: group.map(t => t.label).join(" 或 "), jdQuote: quote, skillKeys,
        ...(hit && { resumeQuote: hit.line }), ...(hit?.note && {note:hit.note}),
        state: extra ? "optional" : !hit ? "missing" : hit.direct ? "met" : "improve"});
    }
    if (/项目链接|项目地址|作品集|仓库链接|作品链接|作品地址|代码链接|代码仓库|开源地址|demo\s*(?:链接|地址)|github\s*(?:地址|链接)/i.test(quote)) {
      const link = text.split(/\r?\n/).find(l => /https?:\/\/[^\s]+/i.test(l) &&
        /github\.com\/[^/\s]+\/[^/\s]+|gitee\.com\/[^/\s]+\/[^/\s]+|作品|项目|演示|demo|仓库/i.test(l));
      other.push({label:"作品链接", jdQuote:quote, ...(link && {resumeQuote:link}), state:extra?"optional":link?"review":"missing",
        note:link?"发现链接，请确认目标项目和访问权限。本地未打开链接。":"如有可展示的项目，补充仓库或演示地址，并标明本人负责的模块。"});
      continue;
    }
    if (!terms.length && !requirements.some(r => quote.includes(r.quote)) && quote.length >= 4 &&
        !/^[【\s]*(?:任职要求|岗位要求|岗位职责|工作职责|加分项|任职资格)[】：:\s]*$/.test(quote) &&
        /负责|需[具有]|要求|必须|熟悉|能够|掌握|经验|能力|优先|加分|善于|具备|协作|实习|到岗|require/i.test(quote)) {
      const verbatim = text.includes(quote) && !negated.test(quote);
      other.push({label: stripBullet(quote).slice(0, 28), jdQuote: quote, state: extra ? "optional" : "review",
        ...(verbatim && {resumeQuote: quote})});
    }
  }
  return [...new Map([...rows, ...skills.values(), ...other].map(row =>
    [JSON.stringify([row.label,row.jdQuote]),row])).values()];
}

export function rankMasters(job: ScreeningJob, masters: {id: string; name: string; text: string}[]) {
  const ranked = masters.map(({id, name, text}) => {
    const rows = screenRequirements(job, text);
    const count = (key: ScreenRow["state"]) => rows.filter(row => row.state === key).length;
    return {id, name, rows, met: count("met"), improve: count("improve"), conflicts: count("conflict"),
      gaps: count("missing") + count("review")};
  });
  // No invented pass probability. Optional requirements never cost a candidate a place.
  return ranked.sort((a,b) => a.conflicts - b.conflicts || b.met - a.met || b.improve - a.improve || a.gaps - b.gaps);
}

export function recommendedMaster(ranked: ReturnType<typeof rankMasters>) {
  const [a,b] = ranked;
  if (!a || a.conflicts || !(a.met + a.improve)) return;
  if (b && a.conflicts === b.conflicts && a.met === b.met && a.improve === b.improve && a.gaps === b.gaps) return;
  return a.id;
}

export type PdfReadability = { text: string; columns: number[]; sparse: number[]; pages: number };
export function atsReadability(text: string, pdf: PdfReadability | undefined, internship: boolean, isPdf: boolean) {
  const actual = pdf?.text ?? text;
  const parsed = parseResumeStructure(actual);
  const checks: {label: string; ok: boolean; detail: string}[] = [];
  const add = (label: string, ok: boolean, detail: string) => checks.push({label, ok, detail});
  const compact = (t: string) => t.replace(/\s/g, "");
  if (isPdf && !pdf) add("PDF 文字层", false, "无法核验文件，以下仅检查已保存的正文");
  if (pdf) {
    const size = compact(actual).length;
    const enough = size >= compact(text).length * .8 && !/�{2,}/.test(actual) && !pdf.sparse.length;
    add("PDF 文字层", enough, pdf.sparse.length ? "第 " + pdf.sparse.join("、") + " 页文字很少，可能依赖图片或 OCR" :
      pdf.pages + " 页，直接提取 " + size + " 字" + (enough ? "" : "，可能存在漏字或乱码"));
    add("阅读顺序", !pdf.columns.length, pdf.columns.length ? "第 " + pdf.columns.join("、") + " 页疑似双栏，请检查复制后的顺序" : "未发现明显并排文本");
  }
  const fields: [string, boolean, string][] = [
    ["教育经历", parsed.some(s => s.kind === "education") || /(?:大学|学院).{0,24}(?:本科|硕士|学士|博士)/.test(actual), "使用独立的教育经历标题并写明学历"],
    ["技能", parsed.some(s => s.kind === "skills") || skillTerms(actual).length > 0, "用文字列明技能和使用场景"],
    ["项目或工作经历", parsed.some(s => experience.has(s.kind)), "把项目经历或实习经历单独分节"],
  ];
  if (internship) {
    const missing = missingInternshipFields(actual);
    for (const [key,{label,hint}] of Object.entries(internshipFields)) fields.push([label,!missing.some(k=>k===key),hint]);
  }
  for (const [label, ok, hint] of fields) add(label, ok, ok ? "已识别" : hint);
  return checks;
}

export function projectLines(text: string, rows: ScreenRow[]) {
  const lines = tailoringSections(text).flatMap(section => !experience.has(section.kind) ? [] :
    section.lines.flatMap((before,lineIndex) => {
      if (before.length > 1200 || !action.test(before) || negated.test(before) || !modelCanRewriteLine(section,lineIndex)) return [];
      const location = {sectionId: section.id, lineIndex};
      const hits = rows.filter(r => r.resumeQuote === before && r.state !== "optional");
      return [{...location, key: tailoringChangeKey(location), before, hits}];
    }));
  return lines.sort((a,b) => b.hits.length - a.hits.length).slice(0, 8);
}

export function validRewrite(text: string, line: ReturnType<typeof projectLines>[number], after: string) {
  const section = tailoringSections(text).find(s => s.id === line.sectionId);
  if (!section || !after.trim() || after === line.before || /[\r\n]/.test(after) || negated.test(after)) return false;
  const known = new Set(skillTerms(line.before).map(t => t.key));
  const outputSkills = skillTerms(after);
  if (outputSkills.some(t => !known.has(t.key)) || (known.size && !outputSkills.length)) return false;
  if (/https?:\/\/|@|\[(?:PHONE|EMAIL|ID)_\d+\]|1[3-9]\d{9}/i.test(after)) return false;
  return !rewriteFactProblem(section, line.lineIndex, after, text);
}

/** Without a model, highlight a relevant independent sentence without changing its claims. */
export function localRewrite(before: string, labels: string[]) {
  const prefix = before.match(/^(?:[-*•·●▪]|\d+[、.)])\s*/)?.[0] ?? "";
  const parts = before.slice(prefix.length).split(/(?<=[。；;])/).filter(Boolean);
  const focus = parts.findIndex(p => labels.some(label => p.toLowerCase().includes(label.toLowerCase())));
  if (focus > 0 && !/^(?:因此|并|同时|其中|随后|从而|该|这|使(?!用))/.test(parts[focus])) {
    const [first] = parts.splice(focus, 1);
    return prefix + first + (/[。；;]$/.test(first) ? "" : "。") + parts.join("");
  }
  return before;
}
