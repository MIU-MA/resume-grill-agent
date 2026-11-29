import { test } from "node:test";
import assert from "node:assert/strict";
import { mergeLlmResumeProfile, mergeLlmRiskAudit, mergeLlmJdGapAnalysis, mergeLlmInterviewGrill } from "../../src/domain/llm-analysis.js";
import { parseResumeProfile } from "../../src/domain/resume-profile.js";
import { auditResumeRisks } from "../../src/domain/resume-risk-audit.js";
import { analyzeJdGap } from "../../src/domain/jd-gap-analysis.js";
import { buildInterviewGrill } from "../../src/domain/interview-grill.js";

test("profile extracts split columns while rejecting unsupported fields, dates and organizations", () => {
  const text = "王宁 / 苏州\na@example.org\n星湖实验室\n数据分析师\n2021年9月 至今\n演示资料";
  const baseline = parseResumeProfile(text);
  const experience = { kind: "work", organization: "星湖实验室", title: "数据分析师", start: "2021-09", end: "至今",
    expectedEnd: "2028-06", award: "全国金奖", evidenceLines: ["星湖实验室", "数据分析师", "2021年9月 至今"] };
  const result = mergeLlmResumeProfile(text, baseline, { contact: { name: "王宁", city: "苏州", phone: "演示资料", email: "unknown@example.org" },
    experiences: [experience, { ...experience, organization: "虚构集团" }, { ...experience, evidenceLines: ["伪造依据"] }] });
  assert.deepEqual(result.contact, { ...baseline.contact, name: "王宁", city: "苏州" });
  assert.equal(result.experiences.length, 1);
  assert.deepEqual([result.experiences[0].start, result.experiences[0].end, result.experiences[0].expectedEnd, result.experiences[0].award],
    ["2021-09", "至今", "", ""]);
});

test("risk additions resolve to actual lines, dismissal requires evidence in the same section and preserves red lines", () => {
  const text = "项目经历\n- 精通服务部署，平台零故障\n- 基准测试记录了三次故障\n工作经历\n- 团队部署了集群";
  const baseline = auditResumeRisks(text);
  const high = baseline.findings.find(f => f.severity === "high")!, medium = baseline.findings.find(f => f.severity === "medium")!;
  const finding = { quote: "记录了三次故障", matchedTerm: "三次故障", severity: "medium", category: "contradiction", reason: "与零故障描述有冲突",
    suggestedReplacement: "明确统计周期", interviewerChallenge: "两个统计周期一致吗？", weakPointAtLayer3: "归因口径" };
  const dismiss = { findingId: medium.id, evidenceQuote: "基准测试记录了三次故障", reason: "有复测记录" };
  const result = mergeLlmRiskAudit(text, baseline, { additionalFindings: [finding, finding, { ...finding, quote: "全集团获奖" }],
    dismissedMediumFindings: [dismiss, { ...dismiss, findingId: high.id }] });
  assert.equal(result.findings.some(f => f.id === medium.id), false);
  assert.equal(result.findings.some(f => f.id === high.id), true);
  assert.equal(result.findings.filter(f => f.matchedTerm === "三次故障").length, 1);
  assert.deepEqual(result.summary, { highCount: 1, mediumCount: 1, totalFindings: 2 });
  for (const evidenceQuote of ["团队部署了集群", "三次", "伪造测试结果数据"])
    assert.deepEqual(mergeLlmRiskAudit(text, baseline, { additionalFindings: [], dismissedMediumFindings: [{ ...dismiss, evidenceQuote }] }), baseline);
});

const gap = { matchedCapabilities: [], missingCapabilities: [], recommendedPositioning: [], riskIsolations: [], semanticNotes: [] };
test("general occupations use bilateral quotes, downgrade unsupported matches and drop invented JD requirements", () => {
  for (const role of ["数据工程", "移动端", "推荐算法"]) {
    const jd = role + "：建设离线数据仓库，维护质量校验流程", text = "负责建设离线数据仓库";
    const c = { key: "warehouse", label: "离线数据仓库", jdQuote: "建设离线数据仓库", resumeQuote: "负责建设离线数据仓库" };
    const result = mergeLlmJdGapAnalysis(text, jd, role, analyzeJdGap(text, jd, role), { ...gap, detectedTrackLabel: role,
      matchedCapabilities: [c, { ...c, key: "quality", jdQuote: "质量校验流程", resumeQuote: "虚构质量工作" }, { ...c, key: "invalid", jdQuote: "不存在的要求" }] });
    assert.equal(result.primaryTrackLabel, role);
    assert.deepEqual(result.matchedCapabilities.map(v => v.key), ["warehouse"]);
    assert.deepEqual(result.missingCapabilities.map(v => v.key), ["quality"]);
  }
});
test("a plausible pair of quotes cannot override deterministic cross-track guards", () => {
  for (const role of ["CUDA 算子优化", "分布式存储"]) {
    const text = "负责外部模型接口集成", jd = role + "工程师";
    const baseline = analyzeJdGap(text, jd, role);
    const result = mergeLlmJdGapAnalysis(text, jd, role, baseline, { ...gap, fitLevel: "strong_fit", fitSummary: "完全匹配",
      matchedCapabilities: [{ key: "fake-match", label: role, jdQuote: jd, resumeQuote: text }] });
    assert.equal(result.fitLevel, "mismatch_warning");
    assert.deepEqual(result.riskIsolations, baseline.riskIsolations);
    assert.equal(result.matchedCapabilities.length, 0);
    assert.ok(!result.fitSummary.includes("完全匹配"));
  }
});
test("grill verifies quotes, keeps specific questions first and backfills distinct baseline topics", () => {
  const text = "项目经历\n- 负责源端事件重放流程，记录每一次批处理失败。\n- 设计校验账单流水的工具，保存差异用于回归测试。";
  const baseline = buildInterviewGrill({ resumeText: text, riskAudit: auditResumeRisks(text) });
  assert.ok(baseline.topics.length >= 2);
  const { id, ...topic } = baseline.topics[0];
  const question = { ...topic, layer2TradeOff: "为什么选择「源端事件重放流程」？" };
  const result = mergeLlmInterviewGrill(text, baseline, { topics: [question, question, { ...question, quote: "优化量化算子" }], doNotSayAddons: ["勿猜测处理规模"] });
  assert.equal(result.topics[0].layer2TradeOff, question.layer2TradeOff);
  assert.equal(result.topics.length, baseline.topics.length);
  assert.deepEqual(result.doNotSayList, [...baseline.doNotSayList, "勿猜测处理规模"]);
  assert.throws(() => mergeLlmInterviewGrill(text, baseline, { topics: [], unexpected: true }));
});

test("grounded quotes do not authorize invented claims in prose, pitches, labels or interview answers", () => {
  const text = "项目经历\n- 负责整理校验记录，核对交易明细并保留证据。";
  const invented = "曾在虚构集团实现百分之百准确率";
  const risk = mergeLlmRiskAudit(text, auditResumeRisks(text), { additionalFindings: [{
    severity: "medium", category: "semantic", quote: "核对交易明细", matchedTerm: "交易明细",
    reason: invented, suggestedReplacement: invented, interviewerChallenge: invented, weakPointAtLayer3: invented,
  }], dismissedMediumFindings: [] });
  const baseline = buildInterviewGrill({ resumeText: text, riskAudit: risk });
  const { id, ...topic } = baseline.topics[0];
  const result = mergeLlmInterviewGrill(text, baseline, { topics: [{ ...topic, sectionTitle: invented, conservativeMetricReply: invented,
    layer1FactCheck: invented }], pitch1MinSteps: [invented, invented, invented], doNotSayAddons: [invented] });
  assert.ok(!JSON.stringify([risk, result]).includes(invented));
  const jd = "岗位要求核对交易明细";
  const analysis = mergeLlmJdGapAnalysis(text, jd, "数据分析", analyzeJdGap(text, jd), {
    ...gap, matchedCapabilities: [{ key: "ledger", label: invented, jdQuote: "核对交易明细", resumeQuote: "核对交易明细" }],
    semanticNotes: [invented, "简历中的「核对交易明细」可用于讨论岗位要求「核对交易明细」。"],
    riskIsolations: [invented], recommendedPositioning: [invented], fitSummary: invented,
  });
  assert.equal(analysis.semanticNotes?.length, 1);
  assert.ok(!JSON.stringify(analysis).includes(invented));
});

test("preserves rich project-specific LLM prose and semantic track labels while blocking ungrounded rewrite metrics", () => {
  const resume = [
    "工作经历",
    "2024.07 - 至今 示例科技",
    "- 负责 Flink 实时计算作业与 Kafka 削峰链路，采用 SQLite WAL 持久化本地任务状态。",
    "- 独立扛起全公司核心交易中台重构，显著改善系统稳定性。",
  ].join("\n");
  const jd = "负责实时流计算链路开发，熟练使用 Flink 与 Kafka 进行流批一体处理与延迟监控。";

  // 1. Rich semantic risk reason + conservative rewrite preserved, ungrounded metric rewrite blocked
  const risk = mergeLlmRiskAudit(resume, auditResumeRisks(resume), {
    additionalFindings: [
      {
        quote: "独立扛起全公司核心交易中台重构",
        matchedTerm: "独立扛起全公司核心交易中台重构",
        severity: "high",
        category: "overclaim_ownership",
        reason: "2024 年 7 月起工作资历较短，却声称独立扛起全公司核心交易中台重构，存在明显主导度夸大。",
        suggestedReplacement: "改为「参与交易核心链路模块重构与稳定性优化」，并写清个人负责的子模块边界。",
        interviewerChallenge: "你在该交易中台重构中独立决策了哪些接口与状态机变更？线上灰度回滚方案由谁评审？",
        weakPointAtLayer3: "追问跨团队协作与非本人负责子系统细节时容易暴露边界不清。",
      },
      {
        quote: "采用 SQLite WAL 持久化本地任务状态",
        matchedTerm: "SQLite WAL",
        severity: "medium",
        category: "semantic_risk",
        reason: "单机存储未说明并发写锁上限。",
        suggestedReplacement: "补充压测吞吐提升 80% 并支撑千万级并发。",
        interviewerChallenge: "SQLite WAL 在多进程写并发下的 BUSY 退避策略是什么？",
        weakPointAtLayer3: "高并发写锁争用下的退避与降级策略。",
      },
    ],
    dismissedMediumFindings: [],
  });
  const overclaim = risk.findings.find((f) => f.matchedTerm.includes("独立扛起"))!;
  assert.ok(overclaim.reason.includes("2024 年 7 月"));
  assert.ok(overclaim.suggestedReplacement.includes("参与交易核心链路模块重构"));
  assert.ok(overclaim.interviewerChallenge.includes("灰度回滚方案"));
  const walFinding = risk.findings.find((f) => f.matchedTerm === "SQLite WAL")!;
  assert.ok(!walFinding.suggestedReplacement.includes("80%"));
  assert.ok(!walFinding.suggestedReplacement.includes("千万级"));

  // 2. Semantic track label (not verbatim in JD/role) + natural fitSummary + semanticNotes preserved
  const gapRes = mergeLlmJdGapAnalysis(
    resume,
    jd,
    "高级研发",
    analyzeJdGap(resume, jd, "高级研发"),
    {
      detectedTrackLabel: "数据工程 / 实时流计算",
      fitLevel: "strong_fit",
      fitSummary: "候选人具备 Flink 实时计算与 Kafka 削峰实战经验，与岗位实时流计算方向高度契合。",
      matchedCapabilities: [
        {
          key: "stream-processing",
          label: "Flink 实时流计算与 Kafka 削峰",
          jdQuote: "熟练使用 Flink 与 Kafka 进行流批一体处理",
          resumeQuote: "负责 Flink 实时计算作业与 Kafka 削峰链路",
        },
      ],
      missingCapabilities: [
        {
          key: "latency-monitoring",
          label: "实时延迟监控体系",
          jdQuote: "延迟监控",
        },
      ],
      riskIsolations: [],
      recommendedPositioning: ["重点展开 Flink Checkpoint 与 Kafka 消费背压治理细节。"],
      semanticNotes: ["Kafka 削峰链路经验可直接迁移到流批一体吞吐治理场景。"],
    },
  );
  assert.equal(gapRes.primaryTrackLabel, "数据工程 / 实时流计算");
  assert.ok(gapRes.fitSummary.includes("Flink 实时计算"));
  assert.equal(
    gapRes.matchedCapabilities.find((c) => c.key === "stream-processing")?.label,
    "Flink 实时流计算与 Kafka 削峰",
  );
  assert.ok(gapRes.semanticNotes?.[0].includes("流批一体"));

  // 3. Project-specific 3-layer interview grill preserved
  const grillBase = buildInterviewGrill({ resumeText: resume, riskAudit: risk, jdGapAnalysis: gapRes });
  const grill = mergeLlmInterviewGrill(resume, grillBase, {
    topics: [
      {
        source: "experience",
        sectionTitle: "工作经历",
        quote: "负责 Flink 实时计算作业与 Kafka 削峰链路，采用 SQLite WAL 持久化本地任务状态。",
        layer1FactCheck: "请拆解你的 Flink 作业拓扑、Checkpoint 间隔与 Kafka 分区消费策略。",
        layer2TradeOff: "为什么本地任务状态选用 SQLite WAL 而不是 RocksDB 或外部 Redis？",
        layer3StressAndFailure: "当上游流量突增 10 倍导致 Kafka 积压与 WAL 文件膨胀时，如何避免反压雪崩？",
        antiBsChallenge: "请具体说出 Checkpoint 对齐失败或 SQLITE_BUSY 发生时的恢复代码路径。",
        weakPointAtLayer3: "说不清精确一次语义与本地状态恢复之间的边界。",
      },
    ],
  });
  assert.ok(grill.topics[0].layer2TradeOff.includes("SQLite WAL"));
  assert.ok(grill.topics[0].layer3StressAndFailure.includes("反压雪崩"));
});
