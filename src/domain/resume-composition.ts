import { z } from "zod";
import { CONTACT_LABELS, parseResumeProfile, resumeProfileSchema, type ResumeProfileData, type ProfileExperience } from "./resume-profile.js";
import { parseResumeStructure } from "./resume-structure.js";
import { RESUME_TEMPLATES, type ResumePhoto, type ResumeTemplateId } from "./resume-template.js";

export const compositionLabels = { ...CONTACT_LABELS, city: "所在城市" };
export const compositionKinds = { education: "教育经历", work: "工作 / 实习", project: "项目经历" } as const;
const experience = z.strictObject({
  id: z.string().min(1).max(100),
  kind: z.enum(["education", "work", "project"]),
  organization: z.string().trim().max(200),
  title: z.string().trim().max(200),
  start: z.string().trim().max(30),
  end: z.string().trim().max(30),
  description: z.string().trim().max(5000),
});
const composition = z.strictObject({
  profile: z.preprocess(input => {
    if (!input || typeof input !== "object" || Array.isArray(input)) return input;
    return Object.fromEntries(Object.entries(input).map(([key, value]) =>
      [key, typeof value === "string" ? value.trim() : value]));
  }, resumeProfileSchema.shape.contact),
  experiences: z.array(experience).max(30, "一份简历最多填写 30 段经历。"),
  summary: z.string().max(15000),
  skills: z.string().max(15000),
  extra: z.string().max(15000),
});
export type ResumeComposition = z.infer<typeof composition>;
export type CompositionExperience = ResumeComposition["experiences"][number];
export const compositionInput = z.strictObject({
  value: composition,
  template: z.enum(RESUME_TEMPLATES.map(t => t.id)),
  photo: z.strictObject({
    dataUrl: z.string().max(2_500_000).regex(/^data:image\/(?:jpeg|png);base64,[a-zA-Z0-9+/]+={0,2}$/, "请重新上传有效的照片。"),
    position: z.enum(["left", "right"]),
  }).nullable(),
});
export type CompositionInput = z.infer<typeof compositionInput>;
export type CompositionSeed = {
  value: ResumeComposition;
  template: ResumeTemplateId;
  raw: string;
  photos: ResumePhoto[];
  photoError?: string;
};
export const contactKeys = ["name", "phone", "email", "city", "github", "portfolio"] as const;

export function blankComposition(): ResumeComposition {
  return { profile: resumeProfileSchema.shape.contact.parse({}), experiences: [], summary: "", skills: "", extra: "" };
}

function filledEntry(item: CompositionExperience) {
  return Boolean(item.organization || item.title || item.description);
}
function headline(item: CompositionExperience) {
  return [item.organization, item.title, [item.start, item.end].filter(Boolean).join(" — ")].filter(Boolean).join(" | ");
}

/** Compose only fields visible for confirmation, in the original Resume Grill order. */
export function composeResumeText(draft: ResumeComposition) {
  const { profile, experiences, summary, skills, extra } = composition.parse(draft);
  const lines: string[] = [];
  if (profile.name.trim()) lines.push(profile.name.trim());
  const contacts = contactKeys.filter(key => key !== "name" && profile[key].trim());
  if (contacts.length) lines.push(contacts.map(key => compositionLabels[key] + "：" + profile[key].trim()).join(" | "));
  if (summary.trim()) lines.push("", "个人简介", summary.trim());
  if (skills.trim()) lines.push("", "专业技能", skills.trim());
  const headers = { education: "教育经历", work: "工作经历", project: "项目经历" };
  for (const kind of ["education", "work", "project"] as const) {
    const entries = experiences.filter(item => item.kind === kind && filledEntry(item));
    if (!entries.length) continue;
    lines.push("", headers[kind]);
    for (const item of entries) {
      lines.push(headline(item));
      if (item.description) lines.push(item.description);
    }
  }
  if (extra.trim()) lines.push("", "其他信息", extra.trim());
  if (!summary.trim() && !skills.trim() && !extra.trim() && !experiences.some(filledEntry))
    throw new Error("请至少补充一段经历、技能或简介。");
  const text = lines.join("\n").trim();
  if (text.length > 20000) throw new Error("简历请控制在 20000 字以内。");
  return text;
}

export function compositionName(profile: ResumeComposition["profile"]) {
  const name = profile.name.trim().replace(/[\x00-\x1f<>:"/\\|?*]/g, "").trim();
  return (name || "我的") + "-简历.pdf";
}

/** Website autofill reads the user's fields, not a second guess from the laid-out PDF. */
export function compositionProfile(value: ResumeComposition): ResumeProfileData {
  const {profile, experiences} = composition.parse(value);
  const contactEvidence = Object.fromEntries(contactKeys.filter(key => profile[key]).map(key =>
    [key, key === "name" ? profile[key] : compositionLabels[key] + "：" + profile[key]]));
  return resumeProfileSchema.parse({
    contact: profile, contactEvidence,
    experiences: experiences.filter(filledEntry).map(item => ({
      ...item, evidence: [headline(item), item.description].filter(Boolean).join("\n"),
    })),
  });
}

function fromProfile(item: ProfileExperience): CompositionExperience[] {
  const { id, kind, organization, start, end, degree, expectedEnd, description } = item;
  if (kind === "competition" || kind === "campus") return [];
  const title = degree && !item.title.includes(degree) && !description.includes(degree)
    ? [item.title, degree].filter(Boolean).join(" · ") : item.title;
  const extra = expectedEnd && !description.includes(expectedEnd) ? "预计毕业：" + expectedEnd : "";
  return [{ id, kind, organization, title, start, end, description: [description, extra].filter(Boolean).join("\n") }];
}

const normalize = (text: string) => text.normalize("NFKC")
  .replace(/((?:19|20)\d{2})[年./-](\d{1,2})月?/g, (_, year, month) => year + month.padStart(2, "0"))
  .replace(/[^\p{L}\p{N}]/gu, "").toLowerCase();

function readSourceProfile(raw: string, header: string[]) {
  // The PDF composer places contact fields on one line. Do not split the
  // similarly delimited employer, role and date in an experience header.
  const headerLines = new Set(header);
  const text = raw.split(/\r?\n/).map(line => headerLines.has(line.trim())
    ? line.split(/[|｜]/).map(s => s.trim()).join("\n") : line).join("\n");
  let data: ResumeProfileData;
  try {
    data = parseResumeProfile(text);
  } catch {
    // A malformed address in an imported document must not block editing it.
    // Unrecognised lines remain in the visible supplemental field below.
    data = resumeProfileSchema.parse({contact: {}, contactEvidence: {}, experiences: []});
  }
  const links = header.flatMap(line => line.split(/[|｜]/))
    .map(s => s.trim().match(/^作品集\s*[:：]\s*(https:\/\/\S+)$/i)?.[1]).filter(Boolean);
  if (links.length === 1) {
    const result = resumeProfileSchema.shape.contact.safeParse({...data.contact, portfolio: links[0]});
    if (result.success) data.contact = result.data;
  }
  return data;
}

function representedContact(line: string, contacts: ResumeComposition["profile"][]) {
  const field = line.replace(/^(?:姓名|手机号|手机|电话|邮箱|现居城市|现居地|所在城市|GitHub|作品集)\s*[:：]\s*/i, "");
  return contacts.some(profile => contactKeys.some(key => {
    const value = profile[key].trim();
    if (!value) return false;
    return key === "phone" ? field.replace(/[ ()-]/g, "") === value.replace(/[ ()-]/g, "") : field === value;
  }));
}

/** Unparsed content stays visible for review. Never reinsert superseded confirmed values. */
export function seedComposition(raw: string, confirmed?: ResumeProfileData): ResumeComposition {
  const sections = parseResumeStructure(raw);
  const inferred = readSourceProfile(raw, sections.filter(s => s.kind === "general").flatMap(s => s.lines));
  const data = confirmed ?? inferred;
  const profile = data.contact;
  const experiences = data.experiences.flatMap(fromProfile);
  const content = (kind: string) => sections.filter(s => s.kind === kind).flatMap(s => s.lines).join("\n");
  const extra = sections.flatMap(section => {
    if (section.kind === "profile" || section.kind === "skills") return [];
    const kind = section.kind === "internship" || /^(?:工作.*实习经历|work and internship experience)$/i.test(section.title)
      ? "work" : section.kind;
    const entries = experiences.filter(e => e.kind === kind);
    if (confirmed && (entries.length || inferred.experiences.some(e => e.kind === kind && kind in compositionKinds))) return [];
    const represented = entries.map(e => normalize([headline(e), e.description, e.start, e.end, e.organization, e.title].join(" ")));
    const parts = section.lines.flatMap(line => kind === "general" ? line.split(/[|｜]/) : [line]);
    const rest = parts.map(line => line.trim()).filter(line => {
      if (!line) return false;
      if (kind === "general") return !representedContact(line, [profile, inferred.contact]);
      const key = normalize(line.replace(/^(?:学校|院校|公司|单位|雇主|项目名称|项目|专业|岗位|职位|角色)\s*[:：]\s*/, ""));
      return !key || !represented.some(entry => entry.includes(key));
    });
    if (!rest.length) return [];
    return [[...(section.title === "其他信息" ? [] : [section.title]), ...rest].join("\n")];
  }).join("\n\n");
  return {profile, experiences, summary: content("profile"), skills: content("skills"), extra};
}
