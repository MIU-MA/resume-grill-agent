import { randomUUID } from "node:crypto";
import type { Job, Workspace } from "./workspace.js";
import { z } from "zod";
import { isBossSource, requireCompanyWebsite } from "../domain/boss/contracts.js";
import {
  discoverRecruitingPage,
  readRecruitingDetail,
} from "../infrastructure/careers/career-reader.js";
import {
  sourceUrlSchema,
  type CareerDiscovery,
  type CareerPage,
} from "../infrastructure/careers/contracts.js";
export const careerSelector = {
  jobId: z.uuid().optional(),
  role: z.string().trim().min(1).max(200).optional(),
};
type Selector = { jobId?: string; role?: string };
export type CareerPosition = {
  url: string;
  company: string;
  role: string;
  jobId?: string;
  linkOnly?: boolean;
  summary?: string;
};
export type CareerSelection = {
  status: "selection_required";
  message: string;
  positions: CareerPosition[];
};
export type CareerScan = {
  id: string;
  url: string;
  fetchedAt: number;
  result?: CareerDiscovery;
  positions?: CareerPosition[];
  error?: string;
};
function pageRows(page: CareerPage) {
  if (isBossSource(page.url)) return [];
  const rows = page.jobs?.length ? page.jobs : [{
    role: page.role, company: page.company, jobDescription: page.jobDescription,
    recommendedEmail: page.recommendedEmail, emailAmbiguous: page.emails.length !== 1,
  }];
  return rows.filter(row => row.role).map(row => ({
    sourceUrl: page.url,
    company: row.company || page.company,
    role: row.role,
    jd: row.jobDescription ?? "",
    ...(row.recommendedEmail && !row.emailAmbiguous ? { recipient: row.recommendedEmail } : {}),
  }));
}
type PageRow = ReturnType<typeof pageRows>[number];

function samePosition(row: PageRow, job: Job) {
  return row.sourceUrl === job.sourceUrl && row.role === job.role &&
    row.company === job.company;
}
function sameJob(row: PageRow, job: Job) {
  return samePosition(row, job) && row.jd === job.jd && row.recipient === job.recipient;
}
function position(row: PageRow, job?: Job): CareerPosition {
  return { url: row.sourceUrl, company: row.company, role: row.role, ...(job && { jobId: job.id }) };
}
/** Older scans contain the parsed rows, but did not store their workspace IDs. */
export function scanPositions(scan: CareerScan, saved: Job[]) {
  return scan.positions ?? (scan.result?.pages ?? []).flatMap(page =>
    pageRows(page).map(row => position(row, saved.find(job => sameJob(row, job)))),
  );
}
/** The same bounded live readers used by the web workbench, independent of email and resume selection. */
export class Careers {
  constructor(
    readonly workspace: Workspace,
    readonly discover = discoverRecruitingPage,
    readonly detail = readRecruitingDetail,
  ) {}
  private positions(rows: PageRow[]) {
    const unique = new Map<string, CareerPosition>();
    for (const row of rows) {
      const item = position(row, row.jd.trim() ? this.workspace.addJob(row) : undefined);
      if (rows.some(other => other !== row && other.sourceUrl === row.sourceUrl && other.role === row.role))
        item.summary = row.jd.slice(0, 180);
      unique.set(item.jobId ?? JSON.stringify([item.url, item.company, item.role]), item);
    }
    return [...unique.values()];
  }
  async scan(url: string, keywords: string[] = []) {
    requireCompanyWebsite(url);
    url = sourceUrlSchema.parse(url);
    const scan: CareerScan = { id: randomUUID(), url, fetchedAt: Date.now() };
    try {
      scan.result = await this.discover(url, keywords);
      scan.positions = this.positions((scan.result.pages ?? []).flatMap(pageRows));
    } catch (e) {
      scan.error = e instanceof Error ? e.message : "读取失败";
    }
    scan.fetchedAt = Date.now();
    this.workspace.store.put("career-scan", scan);
    return scan;
  }
  async readOrChoose(url: string, selector: Selector = {}): Promise<Job | CareerSelection> {
    requireCompanyWebsite(url);
    url = sourceUrlSchema.parse(url);
    const saved = selector.jobId ? this.workspace.store.get<Job>("job", selector.jobId) : undefined;
    if (saved && (saved.sourceUrl !== url || (selector.role && selector.role !== saved.role)))
      throw new Error("岗位编号与所选官网链接或岗位名称不符，请重新选择。");
    const page = await this.detail(url);
    requireCompanyWebsite(page.url);
    const rows = pageRows(page);
    const matches = saved ? rows.filter(row => sameJob(row, saved))
      : selector.role ? rows.filter(row => row.role === selector.role) : rows;
    if (saved && matches.length) return saved;
    if (saved) {
      const named = rows.filter(row => samePosition(row, saved));
      // A detail page can expand a listing excerpt. Preserve the selected
      // source/company/title when both the live and saved identity are unique.
      if (named.length === 1 && named[0].jd.trim() &&
          !this.workspace.store.list<Job>("job").some(job => job.id !== saved.id && samePosition(job, saved)))
        return this.workspace.addJob(named[0]);
    } else if (matches.length === 1 && matches[0].jd.trim()) {
      return this.workspace.addJob(matches[0]);
    }
    if (rows.length && matches.length !== 1) {
      return {
        status: "selection_required",
        message: matches.length > 1 ? "此链接包含多个岗位，请选择具体岗位。"
          : "所选岗位已变动或未找到，请从官网当前岗位中重新选择。",
        positions: this.positions(rows),
      };
    }
    const links = page.links?.filter(link => link.kind === "job" && link.url !== page.url && !isBossSource(link.url));
    if (!rows.length && links?.length) return {
      status: "selection_required",
      message: "此页面提供岗位列表，请选择具体岗位链接。",
      positions: links.map(link => ({ url: link.url, role: link.label, company: page.company, linkOnly: true })),
    };
    throw new Error("官网没有返回该岗位可用的职责与任职要求，请重试或粘贴 JD。");
  }
  async read(url: string, selector?: Selector) {
    const result = await this.readOrChoose(url, selector);
    if ("status" in result) throw new Error(`${result.message} ${result.positions.map(p => p.role).join("、")}`);
    return result;
  }
}
