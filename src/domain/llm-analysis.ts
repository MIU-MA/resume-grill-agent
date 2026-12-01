import { z } from "zod";
import {
  CONTACT_LABELS,
  experienceKinds,
  experienceLimit,
  resumeProfileSchema,
  type ContactKey,
  type ProfileExperience,
  type ResumeProfileData,
} from "./resume-profile.js";
import { parseResumeStructure } from "./resume-structure.js";
import type { ResumeRiskReport } from "./resume-risk-audit.js";
import { supportsFrontendClaim, type CapabilityEvidence, type JdGapAnalysis } from "./jd-gap-analysis.js";
import type { InterviewGrillPlan } from "./interview-grill.js";

export type AnalysisMeta = {
  mode: "rules" | "llm-hybrid";
  provider?: string;
  model?: string;
  cached?: boolean;
  fallbackReason?: string;
  generatedAt: number;
};

const brief = z.string().trim().min(1).max(1000);
const short = z.string().trim().min(1).max(200);
const notes = z.array(brief).max(12);
const compact = (s: string) => s.normalize("NFKC").replace(/\s+/g, "");
function contains(text: string, quote: string, min = 1) {
  const needle = compact(quote);
  return needle.length >= min && compact(text).includes(needle);
}
const unique = (items: string[]) => [...new Set(items)];

const CONTROL_CHARS = /[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/;
const FABRICATED_CLAIMS = [
  /百分之百|100%|(?:零|0)\s*故障|千万级|亿级|业界领先|行业领先/g,
  /(?:曾在|就职于|任职于)[^，。；;\s]{1,30}(?:实现|达成|完成|负责|主导)/g,
];
const STRICT_QUANT_CLAIM =
  /\d+(?:\.\d+)?\s*(?:%|倍|万\+?|亿|QPS|TPS|DAU|RPS)/gi;

type ProseOptions = {
  trusted?: readonly string[];
  /** Reject new percentages/scale figures absent from sources (for rewrites, summaries, and pitches). */
  forbidUngroundedMetrics?: boolean;
  maxLength?: number;
};

/**
 * Allows rich, project-specific LLM analytical prose while rejecting control chars,
 * fabricated employment/hyperbolic claims, and ungrounded quantitative metrics.
 */
function safeProse(
  value: string | undefined,
  sources: readonly string[],
  options: ProseOptions = {},
): string | undefined {
  if (!value) return;
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > (options.maxLength ?? 1000) || CONTROL_CHARS.test(trimmed)) {
    return;
  }
  if (options.trusted?.includes(trimmed)) return trimmed;

  const sourceMatch = (needle: string) =>
    sources.some((source) => contains(source, needle));

  for (const pattern of FABRICATED_CLAIMS) {
    pattern.lastIndex = 0;
    for (const match of trimmed.matchAll(pattern)) {
      if (!sourceMatch(match[0])) return;
    }
  }

  if (options.forbidUngroundedMetrics) {
    STRICT_QUANT_CLAIM.lastIndex = 0;
    for (const match of trimmed.matchAll(STRICT_QUANT_CLAIM)) {
      if (!sourceMatch(match[0])) return;
    }
  }

  return trimmed;
}

export const llmProfileResponseSchema = z.strictObject({
  contact: z
    .strictObject({
      name: z.string().max(100),
      phone: z.string().max(40),
      email: z.string().max(254),
      city: z.string().max(100),
      github: z.string().max(500),
      portfolio: z.string().max(500),
    })
    .partial()
    .optional(),
  experiences: z
    .array(
      z.strictObject({
        kind: z.enum(experienceKinds),
        organization: z.string().max(200).optional(),
        title: z.string().max(200).optional(),
        degree: z.string().max(50).optional(),
        award: z.string().max(200).optional(),
        start: z.string().max(40).optional(),
        end: z.string().max(40).optional(),
        expectedEnd: z.string().max(40).optional(),
        description: z.string().max(6000).optional(),
        evidenceLines: z.array(brief).min(1).max(40),
      }),
    )
    .max(experienceLimit),
});

function verifiedDate(value: string | undefined, evidence: string) {
  if (!value) return "";
  const date = compact(value);
  if (/^(?:至今|现在|present)$/i.test(date)) {
    return contains(evidence.toLowerCase(), date.toLowerCase()) ? value : "";
  }
  const normalized = (s: string) =>
    s
      .normalize("NFKC")
      .replace(
        /((?:19|20)\d{2})\s*[./年-]\s*(1[0-2]|0?[1-9])(?!\d)月?/g,
        (_, year, month) => year + "-" + month.padStart(2, "0"),
      );
  const target = normalized(date);
  if (!/^(?:19|20)\d{2}(?:-(?:0[1-9]|1[0-2]))?$/.test(target)) return "";
  return new RegExp("(?<!\\d)" + target + "(?!\\d)").test(normalized(evidence))
    ? target
    : "";
}

export function mergeLlmResumeProfile(
  rawText: string,
  baseline: ResumeProfileData,
  llmRaw: unknown,
): ResumeProfileData {
  const proposed = llmProfileResponseSchema.parse(llmRaw);
  const result = resumeProfileSchema.parse(baseline);
  const lines = rawText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  for (const key of Object.keys(CONTACT_LABELS) as ContactKey[]) {
    const value = proposed.contact?.[key];
    const line = value && lines.find((l) => contains(l, value));
    if (
      !line ||
      !value ||
      !resumeProfileSchema.shape.contact.safeParse({ [key]: value }).success
    )
      continue;
    result.contact[key] = value;
    result.contactEvidence[key] = line.slice(0, 2000);
  }
  for (const item of proposed.experiences) {
    const evidence = unique(
      item.evidenceLines.flatMap(
        (quote) => lines.find((l) => contains(l, quote)) ?? [],
      ),
    )
      .join("\n")
      .slice(0, 10000);
    if (!evidence) continue;
    const field = (s?: string) => (s && contains(evidence, s) ? s : "");
    const organization = field(item.organization);
    if (item.organization && !organization) continue;
    const entry: ProfileExperience = {
      id: "llm-experience-" + (result.experiences.length + 1),
      kind: item.kind,
      organization,
      title: field(item.title),
      degree: field(item.degree),
      award: field(item.award),
      start: verifiedDate(item.start, evidence),
      end: verifiedDate(item.end, evidence),
      expectedEnd: verifiedDate(item.expectedEnd, evidence),
      description: field(item.description),
      evidence,
    };
    if (!entry.organization && !entry.title && !entry.description) continue;
    const existing = result.experiences.find(
      (e) =>
        e.kind === entry.kind &&
        (e.evidence === evidence ||
          (organization &&
            contains(e.organization, organization) &&
            (!entry.start || !e.start || entry.start === e.start) &&
            (!entry.title || !e.title || contains(e.title, entry.title)))),
    );
    if (existing) {
      for (const k of [
        "title",
        "degree",
        "award",
        "start",
        "end",
        "expectedEnd",
        "description",
        "organization",
      ] as const) {
        if (!existing[k] && entry[k]) existing[k] = entry[k];
      }
      // A collapsed PDF header may contain both organization and title.
      if (
        organization &&
        entry.title &&
        contains(existing.organization, organization) &&
        contains(existing.organization, entry.title)
      )
        existing.organization = organization;
      existing.evidence = unique([
        ...existing.evidence.split("\n"),
        ...evidence.split("\n"),
      ])
        .join("\n")
        .slice(0, 10000);
    } else if (result.experiences.length < experienceLimit)
      result.experiences.push(entry);
  }
  return resumeProfileSchema.parse(result);
}

export const llmRiskAuditResponseSchema = z.strictObject({
  additionalFindings: z
    .array(
      z.strictObject({
        sectionId: short.optional(),
        lineIndex: z.number().int().nonnegative().optional(),
        quote: brief,
        severity: z.enum(["high", "medium"]),
        category: short,
        matchedTerm: short,
        reason: brief,
        suggestedReplacement: brief,
        interviewerChallenge: brief,
        weakPointAtLayer3: brief,
      }),
    )
    .max(24),
  dismissedMediumFindings: z
    .array(z.strictObject({ findingId: short, evidenceQuote: brief, reason: brief }))
    .max(24),
});

export function mergeLlmRiskAudit(
  rawText: string,
  baseline: ResumeRiskReport,
  llmRaw: unknown,
): ResumeRiskReport {
  const proposed = llmRiskAuditResponseSchema.parse(llmRaw);
  const sections = parseResumeStructure(rawText);
  const locations = sections.flatMap((section, i) =>
    section.lines.map((line, lineIndex) => ({
      sectionId: "section-" + i,
      lineIndex,
      line,
      sectionTitle: section.title,
    })),
  );
  const sectionText = new Map(
    sections.map((s, i) => ["section-" + i, s.lines.join("\n")]),
  );
  // High-severity red-line findings can never be dismissed by LLM.
  const findings = baseline.findings.filter(
    (f) =>
      f.severity === "high" ||
      !proposed.dismissedMediumFindings.some(
        (d) =>
          d.findingId === f.id &&
          contains(sectionText.get(f.sectionId) ?? "", d.evidenceQuote, 6),
      ),
  );
  for (const [i, item] of proposed.additionalFindings.entries()) {
    if (findings.length >= 24) break;
    const hits = locations.filter(
      (l) => contains(l.line, item.quote) && contains(l.line, item.matchedTerm),
    );
    const location =
      hits.find(
        (l) => l.sectionId === item.sectionId && l.lineIndex === item.lineIndex,
      ) ?? (hits.length === 1 ? hits[0] : undefined);
    if (
      !location ||
      [...baseline.findings, ...findings].some(
        (f) =>
          f.sectionId === location.sectionId &&
          f.lineIndex === location.lineIndex &&
          (f.category === item.category ||
            contains(f.matchedTerm, item.matchedTerm) ||
            contains(item.matchedTerm, f.matchedTerm)),
      )
    )
      continue;
    const {
      category,
      severity,
      matchedTerm,
      reason,
      suggestedReplacement,
      interviewerChallenge,
      weakPointAtLayer3,
    } = item;
    findings.push({
      ...location,
      id: "llm-risk-" + (i + 1),
      severity,
      matchedTerm,
      reason:
        safeProse(reason, [rawText]) ?? `请核对「${matchedTerm}」的适用范围。`,
      suggestedReplacement:
        safeProse(suggestedReplacement, [rawText], {
          forbidUngroundedMetrics: true,
        }) ?? "仅保留有原文依据的描述，补充责任边界。",
      interviewerChallenge:
        safeProse(interviewerChallenge, [rawText]) ?? `如何验证「${matchedTerm}」？`,
      weakPointAtLayer3:
        safeProse(weakPointAtLayer3, [rawText]) ?? "需核对证据、适用条件与失效边界。",
      category:
        category === "overclaim_ownership" ||
        category === "unverified_metric" ||
        category === "ungrounded_buzzword"
          ? category
          : "semantic_risk",
    });
  }
  const highCount = findings.filter((f) => f.severity === "high").length;
  return {
    ...baseline,
    findings,
    summary: {
      highCount,
      mediumCount: findings.length - highCount,
      totalFindings: findings.length,
    },
  };
}

const capability = z.strictObject({ key: short, label: short, jdQuote: brief });
export const llmJdGapResponseSchema = z.strictObject({
  detectedTrackLabel: short.optional(),
  fitLevel: z.enum(["strong_fit", "partial_fit", "mismatch_warning"]).optional(),
  fitSummary: brief.optional(),
  matchedCapabilities: z
    .array(capability.extend({ resumeQuote: brief }))
    .max(30),
  missingCapabilities: z.array(capability).max(30),
  riskIsolations: notes,
  recommendedPositioning: notes,
  semanticNotes: notes,
});

function validTrackLabel(label: string | undefined, sources: readonly string[]) {
  if (!label) return;
  const clean = safeProse(label, sources, {
    forbidUngroundedMetrics: true,
    maxLength: 60,
  });
  if (!clean || /[\r\n@]|https?:\/\//i.test(clean) || clean.length < 2) return;
  return clean;
}

export function mergeLlmJdGapAnalysis(
  resumeText: string,
  jd: string,
  role: string,
  baseline: JdGapAnalysis,
  llmRaw: unknown,
): JdGapAnalysis {
  const p = llmJdGapResponseSchema.parse(llmRaw);
  const sources = [resumeText, jd, role];
  const matched = new Map(baseline.matchedCapabilities.map((c) => [c.key, c]));
  const missing = new Map(baseline.missingCapabilities.map((c) => [c.key, c]));
  let unsupportedFrontendMatch = false;
  const isolated =
    baseline.fitLevel === "mismatch_warning" &&
    ["ai-perf", "distributed-storage"].includes(baseline.primaryTrack) &&
    !baseline.matchedCapabilities.some((c) => c.track === baseline.primaryTrack);
  for (const c of [...p.matchedCapabilities, ...p.missingCapabilities]) {
    if (!contains(jd, c.jdQuote, 4) || matched.has(c.key)) continue;
    if ("resumeQuote" in c && typeof c.resumeQuote === "string" &&
        !supportsFrontendClaim(c.key, c.label, c.jdQuote, c.resumeQuote)) {
      unsupportedFrontendMatch = true;
      continue;
    }
    const safeLabel =
      safeProse(c.label, sources, {
        forbidUngroundedMetrics: true,
        maxLength: 80,
      }) ?? c.jdQuote.slice(0, 80);
    const item: CapabilityEvidence = {
      key: c.key,
      label: safeLabel,
      jdQuote: c.jdQuote,
      track: "general",
    };
    const guard = missing.get(c.key);
    // A new model-generated key must not bypass a protected rule for the same JD passage.
    const protectedQuote = baseline.missingCapabilities.some(
      (g) =>
        ["ai-perf", "distributed-storage"].includes(g.track) &&
        (g.key === c.key ||
          contains(g.jdQuote, c.jdQuote) ||
          contains(c.jdQuote, g.jdQuote)),
    );
    if (
      [...matched.values()].some(
        (m) =>
          compact(m.jdQuote) === compact(c.jdQuote) &&
          m.resumeQuote &&
          "resumeQuote" in c &&
          typeof c.resumeQuote === "string" &&
          compact(m.resumeQuote) === compact(c.resumeQuote),
      )
    )
      continue;
    if (
      !isolated &&
      !protectedQuote &&
      "resumeQuote" in c &&
      typeof c.resumeQuote === "string" &&
      contains(resumeText, c.resumeQuote, 4)
    ) {
      matched.set(c.key, { ...item, resumeQuote: c.resumeQuote });
      missing.delete(c.key);
    } else if (!guard) missing.set(c.key, item);
  }
  const allowSemanticTrackOverride =
    !isolated &&
    (baseline.primaryTrack === "general" ||
      (baseline.primaryTrack === "platform-backend" &&
        baseline.matchedCapabilities.length +
          baseline.missingCapabilities.length <=
          1));
  const detectedLabel = allowSemanticTrackOverride
    ? validTrackLabel(p.detectedTrackLabel, sources)
    : undefined;
  const label = detectedLabel ?? baseline.primaryTrackLabel;
  let fitLevel = baseline.fitLevel;
  if (
    allowSemanticTrackOverride &&
    p.fitLevel &&
    matched.size + missing.size > 0
  ) {
    if (p.fitLevel === "strong_fit")
      fitLevel =
        matched.size > 0 && matched.size / (matched.size + missing.size) >= 0.6
          ? "strong_fit"
          : matched.size
            ? "partial_fit"
            : "mismatch_warning";
    else fitLevel = matched.size === 0 && missing.size ? "mismatch_warning" : p.fitLevel;
  }
  const changed =
    fitLevel !== baseline.fitLevel ||
    label !== baseline.primaryTrackLabel ||
    matched.size !== baseline.matchedCapabilities.length ||
    missing.size !== baseline.missingCapabilities.length;
  const fallbackSummary = changed
    ? `${label}：已核对 ${matched.size} 项能力，${missing.size} 项缺少简历证据。`
    : baseline.fitSummary;
  const llmSummary = !isolated && !unsupportedFrontendMatch
    ? safeProse(p.fitSummary, sources, {
        forbidUngroundedMetrics: true,
        maxLength: 300,
      })
    : undefined;
  const semanticNotes = isolated
    ? []
    : unique(
        p.semanticNotes.flatMap((note) => {
          const clean = safeProse(note, sources, {
            forbidUngroundedMetrics: true,
            maxLength: 300,
          });
          return clean ? [clean] : [];
        }),
      ).slice(0, 6);
  const safeRiskIsolations = p.riskIsolations.flatMap((item) => {
    const clean = safeProse(item, sources, { maxLength: 300 });
    return clean ? [clean] : [];
  });
  const safePositioning = isolated
    ? []
    : p.recommendedPositioning.flatMap((item) => {
        const clean = safeProse(item, sources, {
          forbidUngroundedMetrics: true,
          maxLength: 300,
        });
        return clean ? [clean] : [];
      });
  return {
    ...baseline,
    primaryTrackLabel: label,
    fitLevel,
    fitSummary: llmSummary ?? fallbackSummary,
    matchedCapabilities: [...matched.values()],
    missingCapabilities: [...missing.values()],
    riskIsolations: unique([...baseline.riskIsolations, ...safeRiskIsolations]),
    recommendedPositioning: unique([
      ...baseline.recommendedPositioning,
      ...safePositioning,
    ]),
    semanticNotes,
  };
}

export const llmInterviewGrillResponseSchema = z.strictObject({
  topics: z
    .array(
      z.strictObject({
        source: z.enum(["risk", "tailored", "experience"]),
        sectionTitle: short,
        quote: brief,
        layer1FactCheck: brief,
        layer2TradeOff: brief,
        layer3StressAndFailure: brief,
        antiBsChallenge: brief,
        weakPointAtLayer3: brief,
        conservativeMetricReply: brief.optional(),
      }),
    )
    .max(5),
  pitch1MinSteps: z.array(brief).min(3).max(5).optional(),
  doNotSayAddons: z.array(brief).max(4).optional(),
});

export function mergeLlmInterviewGrill(
  resumeText: string,
  baseline: InterviewGrillPlan,
  llmRaw: unknown,
): InterviewGrillPlan {
  const p = llmInterviewGrillResponseSchema.parse(llmRaw);
  const verified = p.topics.filter(
    (t) =>
      contains(resumeText, t.quote, 6) ||
      baseline.topics.some((b) => b.quote === t.quote),
  );
  const sections = parseResumeStructure(resumeText);
  const sources = [resumeText];
  const safeTopics = verified.map((t) => {
    const previous = baseline.topics.find(
      (b) => compact(b.quote) === compact(t.quote),
    );
    const trustedFor = (
      key:
        | "layer1FactCheck"
        | "layer2TradeOff"
        | "layer3StressAndFailure"
        | "antiBsChallenge"
        | "weakPointAtLayer3"
        | "conservativeMetricReply",
    ) => (previous ? [previous[key]] : []);
    return {
      source: t.source,
      sectionTitle:
        previous?.sectionTitle ??
        sections.find((s) => contains(s.lines.join("\n"), t.quote))?.title ??
        "简历原文",
      quote: t.quote,
      layer1FactCheck:
        safeProse(t.layer1FactCheck, sources, {
          trusted: trustedFor("layer1FactCheck"),
        }) ?? `请说明「${t.quote}」的本人贡献。`,
      layer2TradeOff:
        safeProse(t.layer2TradeOff, sources, {
          trusted: trustedFor("layer2TradeOff"),
        }) ?? `围绕「${t.quote}」，有哪些替代方案与取舍？`,
      layer3StressAndFailure:
        safeProse(t.layer3StressAndFailure, sources, {
          trusted: trustedFor("layer3StressAndFailure"),
        }) ?? `「${t.quote}」在异常或高压场景下如何恢复？`,
      antiBsChallenge:
        safeProse(t.antiBsChallenge, sources, {
          trusted: trustedFor("antiBsChallenge"),
        }) ?? `如何验证「${t.quote}」的真实落地细节？`,
      weakPointAtLayer3:
        safeProse(t.weakPointAtLayer3, sources, {
          trusted: trustedFor("weakPointAtLayer3"),
        }) ?? "需核对适用边界与失效条件。",
      conservativeMetricReply:
        safeProse(t.conservativeMetricReply, sources, {
          trusted: trustedFor("conservativeMetricReply"),
          forbidUngroundedMetrics: true,
        }) ?? "仅引用可核对的实测数据。",
    };
  });
  const seen = new Set<string>();
  const topics = [...safeTopics, ...baseline.topics]
    .filter((t) => {
      const key = compact(t.quote).slice(0, 48);
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .slice(0, 5)
    .map((t, i) => ({
      ...t,
      id: "grill-" + (i + 1),
      conservativeMetricReply:
        t.conservativeMetricReply ?? "仅引用可核对的实测数据。",
    }));
  const steps = p.pitch1MinSteps
    ?.map((s) =>
      safeProse(s, sources, {
        trusted: baseline.pitch1MinOutline.steps,
        forbidUngroundedMetrics: true,
        maxLength: 260,
      }),
    )
    .filter((s): s is string => Boolean(s));
  const addons =
    p.doNotSayAddons
      ?.map((s) =>
        safeProse(s, sources, {
          trusted: baseline.doNotSayList,
          forbidUngroundedMetrics: true,
          maxLength: 240,
        }),
      )
      .filter((s): s is string => Boolean(s)) ?? [];
  return {
    ...baseline,
    topics,
    pitch1MinOutline: {
      ...baseline.pitch1MinOutline,
      steps:
        steps && steps.length >= 3 ? steps : baseline.pitch1MinOutline.steps,
    },
    doNotSayList: unique([...baseline.doNotSayList, ...addons]).slice(0, 10),
  };
}
