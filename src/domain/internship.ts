import { z } from "zod";
import { resumeSectionHeading } from "./resume-structure.js";

/** Only user-entered facts, never defaults taken from a JD. */
export const internshipInput = z.strictObject({
  graduation: z.string().regex(/^20\d{2}-(0[1-9]|1[0-2])$/).optional(),
  arrival: z.iso.date().optional(),
  days: z.number().int().min(1).max(7).optional(),
  months: z.number().int().min(1).max(36).optional(),
});
export type InternshipInfo = z.infer<typeof internshipInput>;
export const internshipFields = {
  graduation: {label:"毕业时间", hint:"补充预计毕业年月或届别"},
  arrival: {label:"到岗时间", hint:"写明最早能到岗的日期"},
  days: {label:"每周出勤", hint:"写明每周可到岗几天"},
  months: {label:"实习周期", hint:"写明可连续实习几个月"},
};
export type InternshipField = keyof InternshipInfo;
export const internshipKeys = Object.keys(internshipFields) as InternshipField[];

export const pastInternship = /曾经|去年|上段实习|上一份|上份实习|实习期间|上次实习/;

export function missingInternshipFields(text: string) {
  const upcoming = text.split(/\r?\n/).filter(line => !pastInternship.test(line)).join("\n");
  const present: Record<InternshipField,boolean> = {
    graduation: /(?:20)?\d{2}\s*届|20\d\d.{0,10}毕业|毕业.{0,8}20\d\d/.test(text),
    arrival: /(?:随时|立即|[一二三四五六七\d]+[周天日月]内?|[一二三四五六七\d]+月\d+日|\d{4}[-/.]\d{1,2}[-/.]\d{1,2})\s*(?:可|可以)?(?:到岗|入职)|(?:到岗|入职)(?:时间|日期)?[：:\s]*(?:随时|立即|20\d\d|\d{1,2}月)/.test(upcoming.replace(/每周.{0,8}?[一二两三四五六七\d]\s*天/g,"")),
    days: /每周.{0,14}[一二两三四五六七\d]\s*(?:天|个?工作日)|[1-7]\s*天\s*[/／]\s*周/.test(upcoming),
    months: /(?:可|能|计划|保证|连续|预计)(?:连续)?实习.{0,10}(?:个月|半年|\d月)|实习(?:时间|周期|时长)[：:\s]*.{0,8}(?:个月|半年)/.test(upcoming),
  };
  return internshipKeys.filter(k => !present[k]);
}

export function internshipLine(info: InternshipInfo) {
  const [year, month] = info.graduation?.split("-") ?? [];
  const [y,m,d] = info.arrival?.split("-") ?? [];
  return [
    year && "预计" + year + "年" + Number(month) + "月毕业",
    y && "最早" + y + "年" + Number(m) + "月" + Number(d) + "日到岗",
    info.days && "每周可到岗" + info.days + "天",
    info.months && "可连续实习" + info.months + "个月",
  ].filter(Boolean).join(" · ");
}

export function insertInternshipInfo(text: string, input: InternshipInfo) {
  const info = internshipInput.parse(input);
  const missing = missingInternshipFields(text);
  if (internshipKeys.some(k => info[k] !== undefined && !missing.includes(k)))
    throw new Error("简历中已有这项信息，请先在简历库核对原文，避免重复或冲突。");
  const line = internshipLine(info);
  if (!line) return text;
  const end = text.indexOf("\n");
  const first = end < 0 ? text : text.slice(0,end);
  if (resumeSectionHeading(first.trim())) return line + "\n" + text;
  return first + "\n" + line + (end < 0 ? "" : text.slice(end));
}
