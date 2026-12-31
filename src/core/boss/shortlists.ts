import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { z } from "zod";
import type { Workspace } from "../workspace.js";
import { Boss } from "./session.js";
import { BossDeliveries } from "./deliveries.js";
import { isGenericJobTitle, matchesJob } from "../../domain/job-search.js";
import {
  bossDirection,
  bossDirectionConflict,
  bossSkillEvidence,
  checkBossRequirements,
  classifyBossRecruitment,
  recruitmentLabels,
  type BossRecruitmentFilter,
  type BossRequirement,
  type Recruitment,
} from "../../domain/boss/recruitment.js";
import type { BossScan } from "../../domain/boss/contracts.js";
import { BossDetailError } from "../../domain/boss/inspection.js";
import type { Goal } from "../tasks.js";
import { matchSalary, salaryFilter, salaryPriority, type SalaryFilter } from "../../domain/salary.js";

const norm = (s: string) => s.normalize("NFKC").replace(/\s/g, "").toLowerCase();

export type BossShortlistItem = {
  url: string;
  title: string;
  company: string;
  salary?: string;
  jobId?: string;
  status: "candidate" | "needs_review" | "excluded" | "not_read";
  reasons: string[];
  evidence: string[];
  recruitment?: Recruitment;
  requirements?: BossRequirement[];
  skillMatches?: ReturnType<typeof bossSkillEvidence>;
};

export type BossShortlist = {
  id: string;
  goalId: string;
  scanId: string;
  resumeId?: string;
  recruitment?: BossRecruitmentFilter;
  salary?: SalaryFilter;
  createdAt: number;
  detailsRead: number;
  budget: number;
  items: BossShortlistItem[];
};

export class BossShortlists {
  constructor(readonly workspace: Workspace) {}

  async collect(goalId: string, scanId: string, budget = 5, recruitment: BossRecruitmentFilter = "all", salary?: SalaryFilter) {
    const goal = this.workspace.store.get<Goal>("goal", goalId);
    return this.collectForGoal(goal, scanId, budget, recruitment, salary ?? goal.salary);
  }

  async collectForGoal(goal: Goal, scanId: string, budget = 5, recruitment: BossRecruitmentFilter = "all", salary?: SalaryFilter) {
    z.number().int().min(1).max(10).parse(budget);
    if (salary) salaryFilter.parse(salary);
    const scan = this.workspace.store.get<BossScan>("boss-scan", scanId);
    const resume = this.workspace.resume(goal.resumeId);
    if (scan.blocked) throw new Error(scan.blocked);
    const rows = scan.jobs.map((row) => {
      const hint = classifyBossRecruitment(row.title, row.description);
      const item: BossShortlistItem = {
        url: row.url,
        title: row.title,
        company: row.company,
        ...(row.salary && { salary: row.salary }),
        status: "not_read",
        reasons: [],
        evidence: [],
        recruitment: hint,
      };
      return { row, item, kind: hint.kind, pay: matchSalary(row.salary, salary), priority: salaryPriority(row.salary, salary) };
    });
    const run: BossShortlist = {
      id: randomUUID(),
      goalId: goal.id,
      scanId,
      resumeId: resume.id,
      recruitment,
      ...(salary && { salary }),
      createdAt: Date.now(),
      detailsRead: 0,
      budget,
      items: rows.map(({ item }) => item),
    };
    const directions = goal.directions.map(bossDirection);
    const rank = (kind: Recruitment["kind"]) =>
      recruitment === "all" || kind === recruitment ? 0 : kind === "unknown" ? 1 : 2;
    rows.sort((a, b) => Number(rank(a.kind) === 2) - Number(rank(b.kind) === 2) ||
      a.priority - b.priority || rank(a.kind) - rank(b.kind));
    const boss = new Boss(this.workspace);
    const sent = new BossDeliveries(this.workspace).list().filter((d) => d.status !== "prepared");
    let stopped = false;
    let retried = false;
    const readDetail = async (url: string) => {
      try {
        return await boss.detail(scanId, url);
      } catch (error) {
        if (retried || !(error instanceof BossDetailError) || error.scope !== "transient") throw error;
        retried = true;
        await delay(250);
        return boss.detail(scanId, url);
      }
    };

    for (const { row, item, pay } of rows) {
      if (pay === "outside" || pay === "different_period") {
        item.status = "excluded";
        item.reasons.push(pay === "outside" ? "列表报价不在所选薪资范围" : "列表报价的计薪周期与筛选条件不同");
        continue;
      }
      if (sent.some((d) =>
        d.url === row.url || (goal.skipAppliedCompanies && norm(d.company) === norm(row.company)),
      )) {
        item.status = "excluded";
        item.reasons.push("已有投递或待核对记录");
        continue;
      }
      if (goal.exclude.some((t) => norm(row.company + row.title + row.description).includes(norm(t)))) {
        item.status = "excluded";
        item.reasons.push("命中已保存排除条件");
        continue;
      }
      if (!isGenericJobTitle(row.title) && !matchesJob(row.title, row.description, directions)) {
        item.status = "excluded";
        item.reasons.push("岗位名称与职责未匹配目标方向");
        continue;
      }
      if (!row.company.trim()) {
        item.status = "needs_review";
        item.reasons.push("列表未显示公司名称，暂无法核对岗位身份");
        continue;
      }
      if (stopped || run.detailsRead >= Math.min(budget, goal.limit)) {
        item.reasons.push(stopped ? "BOSS 会话需要重新核对，已暂停本次读取" : "已达到本次详情读取上限");
        continue;
      }
      try {
        run.detailsRead++;
        const job = await readDetail(row.url);
        item.jobId = job.id;
        if (job.facts?.salary.trim()) item.salary = job.facts.salary.trim();
        const detailPay = matchSalary(item.salary, salary);
        if (detailPay !== "match") {
          item.status = detailPay === "unknown" ? "needs_review" : "excluded";
          item.reasons.push(detailPay === "unknown" ? "薪资未披露或报价不足以确认，未加入待投"
            : detailPay === "different_period" ? "详情报价的计薪周期与筛选条件不同" : "详情报价不在所选薪资范围");
          continue;
        }
        item.recruitment = classifyBossRecruitment(job.role, row.description, job.jd, job.facts);
        const { kind, conflict, parttime } = item.recruitment;
        item.requirements = checkBossRequirements(job.jd, resume.text, goal.cities, kind, {
          title: job.role, facts: job.facts,
        });
        const otherRole = bossDirectionConflict(job.jd, directions);
        if (otherRole) {
          item.requirements.push({ label: "岗位职责", quote: otherRole, status: "mismatch" });
          item.reasons.push("JD 中写的招聘岗位与标题方向不一致");
        }
        item.skillMatches = bossSkillEvidence(job.jd, resume.text);
        item.evidence = [...new Set(item.skillMatches.map((match) => match.resumeQuote))].slice(0, 3);

        if (goal.exclude.some((t) => norm(job.company + job.role + job.jd).includes(norm(t))) ||
            !matchesJob(job.role, job.jd, directions)) {
          item.status = "excluded";
          item.reasons.push("完整 JD 不符合方向或排除条件");
          continue;
        }
        const mismatches = item.requirements.filter(({ status }) => status === "mismatch");
        const unknown = item.requirements.filter(({ status }) => status === "unknown");
        const differentType = recruitment !== "all" &&
          (parttime || (kind !== "unknown" && kind !== recruitment));
        item.status = differentType || mismatches.length ? "excluded"
          : kind === "unknown" || unknown.length ? "needs_review" : "candidate";

        if (differentType) item.reasons.push(`岗位类型为${parttime ? "兼职" : recruitmentLabels[kind]}，本轮搜索选了${recruitmentLabels[recruitment]}`);
        if (parttime && !differentType) item.reasons.push("岗位标为兼职，可手动加入待投");
        if (kind === "unknown" && !parttime)
          item.reasons.push(conflict ? "招聘类型的描述有冲突" : "完整 JD 和岗位名称未能确认招聘类型");
        if (mismatches.length) item.reasons.push([...new Set(mismatches.map(({ label }) => label))].join("、") + "与已知条件不符");
        if (unknown.length) item.reasons.push([...new Set(unknown.map(({ label }) => label))].join("、") + "缺少明确依据");
      } catch (error) {
        item.status = "needs_review";
        item.reasons.push(error instanceof BossDetailError ? error.message : "岗位核对失败，请单独检查。");
        stopped = error instanceof BossDetailError && error.scope === "session";
      } finally {
        this.workspace.store.put("boss-shortlist", run);
      }
    }
    this.workspace.store.put("boss-shortlist", run);
    return run;
  }
}
