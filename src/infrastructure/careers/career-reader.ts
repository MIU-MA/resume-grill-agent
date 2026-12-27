import type { CareerDiscovery, CareerPage } from "./contracts.js";
import { sourceUrlSchema } from "./contracts.js";
import { matchesJobTitle, searchKeywords } from "../../domain/job-search.js";
import { discoverCareers } from "./career-discovery.js";
import { readCareerPage } from "./public-page.js";
import { discoverBrowserCareers } from "./browser-careers.js";
import {
  discoverTencentCareers,
  isTencentCareer,
  readTencentCareer,
  tencentDiscoveryTimeoutMs,
} from "./tencent-careers.js";

function timedOut(error: unknown) {
  return error instanceof Error && (error.name === "TimeoutError" ||
    /超时|达到时间限制|Timeout \d+ms exceeded|ETIMEDOUT/i.test(error.message));
}

function browserFailure(error: unknown) {
  if (timedOut(error)) return "动态招聘页加载超时，请稍后重试或粘贴岗位正文。";
  // Playwright call logs may contain control codes and the navigation URL.
  if (error instanceof Error && /^[\u4e00-\u9fff]/.test(error.message) && !/[\r\n\x1b]/.test(error.message))
    return error.message;
  return "动态招聘页未能加载，请稍后重试或粘贴岗位正文。";
}

export async function discoverRecruitingPage(
  input: string,
  keywords: string[] = [],
  tools = {
    static: discoverCareers,
    browser: discoverBrowserCareers,
    tencent: discoverTencentCareers,
  },
  limits?: { deadline: number; maxPages: number },
): Promise<CareerDiscovery> {
  sourceUrlSchema.parse(input);
  keywords = searchKeywords(keywords);
  let spent = 0;
  const notes: string[] = [];
  if (isTencentCareer(input)) {
    const deadline = Math.min(limits?.deadline ?? Infinity, Date.now() + tencentDiscoveryTimeoutMs);
    const budget = limits?.maxPages ?? Infinity;
    while (spent < Math.min(2, budget) && Date.now() < deadline) {
      try {
        const result = await tools.tencent(input, keywords, undefined, {
          deadline, maxRequests: budget - spent,
        });
        if (!spent) return result;
        return { ...result, pagesRead: spent + result.pagesRead,
          notes: ["腾讯官网岗位接口首次读取超时，重试成功。", ...result.notes] };
      } catch (error) {
        spent++;
        const timeout = timedOut(error);
        notes[0] = timeout ? (spent === 1 ? "腾讯官网岗位接口读取超时。" : "腾讯官网岗位接口重试后仍超时。")
          : "腾讯官网岗位接口读取失败。";
        // Only retry the initial public listing GET, once and within the original limits.
        if (!timeout || new URL(input).searchParams.has("postId")) break;
      }
    }
  }
  if (limits && (limits.maxPages <= spent || Date.now() >= limits.deadline))
    throw new Error(notes.join("") + "已达到招聘页读取限额");
  let initial: CareerDiscovery | undefined;
  let staticError: unknown;
  try {
    initial = await tools.static(input, undefined, limits && { ...limits, maxPages: 1 });
    if (notes.length) initial = { ...initial, notes: [...notes, ...initial.notes] };
  } catch (error) {
    staticError = error;
    /* A browser can read script-generated navigation and redirects. */
  }
  spent += Math.max(1, initial?.pagesRead ?? 0);
  const titles = [
    ...(initial?.pages ?? []).flatMap((page) => [
      page.role,
      ...(page.jobs ?? []).map((job) => job.role),
    ]),
    ...(initial?.links ?? [])
      .filter((link) => link.kind === "job")
      .map((link) => link.label),
  ].filter(Boolean);
  if (
    titles.length &&
    (!keywords.length ||
      titles.some((title) => matchesJobTitle(title, keywords)))
  )
    return { ...initial!, pagesRead: spent };
  if (limits && (limits.maxPages <= spent || Date.now() >= limits.deadline)) {
    if (initial) return { ...initial, pagesRead: spent, partial: true };
    throw staticError ?? new Error("已达到招聘页读取限额");
  }
  try {
    const rendered = await tools.browser(input, keywords, limits && {
      deadline: limits.deadline,
      maxPages: limits.maxPages - spent,
    });
    if (!initial) return { ...rendered, pagesRead: spent + rendered.pagesRead, notes: [...notes, ...rendered.notes] };
    return {
      ...rendered,
      pagesRead: spent + rendered.pagesRead,
      pages: [
        ...new Map(
          [...(initial?.pages ?? []), ...(rendered.pages ?? [])].map((page) => [
            `${page.url}\n${page.role}`,
            page,
          ]),
        ).values(),
      ],
      listingRead: initial?.listingRead || rendered.listingRead,
      partial: initial.partial || rendered.partial,
      links: [
        ...new Map(
          [...(initial?.links ?? []), ...rendered.links].map((link) => [
            link.url,
            link,
          ]),
        ).values(),
      ],
      notes: [...(initial?.notes ?? []), ...rendered.notes],
    };
  } catch (error) {
    if (initial)
      return {
        ...initial,
        pagesRead: Math.max(spent + 1, limits?.maxPages ?? 0),
        partial: true,
        notes: [
          ...initial.notes,
          browserFailure(error),
        ],
      };
    throw new Error(notes.join("") + browserFailure(error), { cause: error });
  }
}
export async function readRecruitingDetail(
  input: string,
  tools = { static: readCareerPage, browser: discoverBrowserCareers },
): Promise<CareerPage> {
  sourceUrlSchema.parse(input);
  if (isTencentCareer(input) && new URL(input).searchParams.has("postId"))
    return readTencentCareer(input);
  let original: CareerPage | undefined;
  try {
    original = await tools.static(input);
    if ((original.jobs?.length ?? 0) > 1 || original.jobs?.some(job => job.jobDescription))
      return original;
    if (original.role && original.jobDescription) return original;
  } catch {
    /* Use rendered detail. */
  }
  try {
    const result = await tools.browser(input, [], { detail: true });
    const [detail] = result.pages ?? [];
    if (detail) return detail;
    if (original) return original;
    throw new Error("招聘详情尚未加载出职责和要求，请重试此来源");
  } catch (error) {
    if (original)
      return {
        ...original,
        notes: [...original.notes, "动态详情未加载，保留原页面信息。"],
      };
    throw new Error(browserFailure(error), { cause: error });
  }
}
