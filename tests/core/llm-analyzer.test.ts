import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { Store } from "../../src/infrastructure/sqlite-store.js";
import { Workspace } from "../../src/core/workspace.js";
import { ResumeProfiles } from "../../src/core/resume/profiles.js";
import { auditResumeRisks } from "../../src/domain/resume/risk-audit.js";
import { parseResumeProfile } from "../../src/domain/resume/profile.js";
import type { LlmProvider } from "../../src/shared/llm-settings.js";
import { restoreView } from "../../src/adapters/dsh/bridge/actions.js";

async function fixture(t: TestContext, completeJson: LlmProvider["completeJson"]) {
  const home = await mkdtemp(join(tmpdir(), "resume-llm-test-"));
  const store = new Store(home);
  t.after(async () => { store.close(); await rm(home, { recursive: true, force: true, maxRetries: 5 }); });
  const provider: LlmProvider = {
    enabled: () => true, currentMeta: () => ({ provider: "custom", model: "offline-test" }),
    verify: async () => ({ connected: true, provider: "custom", model: "offline-test", latencyMs: 0, message: "ok" }),
    completeJson,
  };
  return { home, provider, store, ws: new Workspace(store, undefined, undefined, undefined, provider) };
}
const auditResponse = { additionalFindings: [], dismissedMediumFindings: [] };
test("SQLite cache survives restart, expires after seven days, coalesces callers and honors forceRefresh", async t => {
  let calls = 0;
  const { home, ws, store, provider } = await fixture(t, async () => {
    calls++; await delay(20); return { json: auditResponse, promptTokens: 52, completionTokens: 12 };
  });
  const text = "项目经历\n- 精通测试", baseline = auditResumeRisks(text);
  const results = await Promise.all(Array.from({ length: 5 }, () => ws.analyzer.enhanceRiskAudit(text, baseline)));
  assert.equal(calls, 1);
  assert.ok(results.every(r => r.analysisMeta?.mode === "llm-hybrid"));
  assert.equal(ws.analyzer.peekRisk(text, baseline).analysisMeta.cached, true);
  const newStore = new Store(home);
  try {
    const other = new Workspace(newStore, undefined, undefined, undefined, provider);
    assert.equal((await other.analyzer.enhanceRiskAudit(text, baseline)).analysisMeta.cached, true);
  } finally { newStore.close(); }
  assert.equal(calls, 1);
  await ws.analyzer.enhanceRiskAudit(text, baseline, { forceRefresh: true });
  assert.equal(calls, 2);
  const [row] = store.list<{ id: string; updatedAt: number }>("llm-analysis-cache");
  store.put("llm-analysis-cache", { ...row, updatedAt: Date.now() - 7 * 86400000 });
  assert.equal(ws.analyzer.peekRisk(text, baseline).analysisMeta.mode, "rules");
  await ws.analyzer.enhanceRiskAudit(text, baseline);
  assert.equal(calls, 3);
  const audits = store.listToolAudits();
  assert.equal(audits.length, 3);
  assert.deepEqual(audits[0].summary, { provider: "custom", model: "offline-test", cached: false, fallback: false, promptTokens: 52, completionTokens: 12 });
  assert.doesNotMatch(JSON.stringify(audits), /精通测试/);
});
test("oldest cache entries are evicted and concurrent distinct calls are bounded at two", async t => {
  let active = 0, peak = 0;
  const { ws, store } = await fixture(t, async () => {
    peak = Math.max(peak, ++active);
    await delay(15); active--; return { json: auditResponse };
  });
  store.transaction(() => {
    for (let i = 0; i < 500; i++) store.put("llm-analysis-cache", { id: "fixture-" + i, updatedAt: i });
  });
  await Promise.all(["one", "two", "three", "four"].map(text => ws.analyzer.enhanceRiskAudit(text, auditResumeRisks(text))));
  assert.equal(peak, 2);
  assert.equal(store.list("llm-analysis-cache").length, 500);
  assert.throws(() => store.get("llm-analysis-cache", "fixture-3"));
  assert.ok(store.get("llm-analysis-cache", "fixture-4"));
});
test("redacts resume, JD and baseline fields together, restores grounded profile and risk quotes", async t => {
  const sent: string[] = [];
  const phone = "13800138000", email = "test@example.org", id = "11010119900101001X";
  const text = "苏州 / 林宁\n" + phone + " " + email + " " + id;
  const { ws } = await fixture(t, async q => {
    const messages = q.messages.map(m => m.content).join("\n");
    sent.push(messages);
    const json = sent.length === 1 ? { contact: { email: "[EMAIL_1]", phone: "[PHONE_1]" }, experiences: [] }
      : { additionalFindings: [{ quote: "[EMAIL_1]", severity: "medium", category: "privacy", matchedTerm: "[EMAIL_1]",
        reason: "联系方式", suggestedReplacement: "核对公开范围", interviewerChallenge: "公开范围？", weakPointAtLayer3: "公开范围" }], dismissedMediumFindings: [] };
    return { json };
  });
  const data = await ws.analyzer.enhanceProfile(text, { ...parseResumeProfile(""), experiences: [] });
  assert.equal(data.data.contact.email, email); assert.equal(data.data.contact.phone, phone);
  const risk = await ws.analyzer.enhanceRiskAudit(text, auditResumeRisks(text));
  assert.equal(risk.findings[0].matchedTerm, email);
  const jd = "联系 " + email;
  const job = ws.addJob({ company: "测试", role: "分析", jd, sourceUrl: "https://example.org/jobs" });
  const resume = await ws.createResume("test.txt", text);
  await ws.reviewContextAsync(resume.id, job.id);
  for (const message of sent) {
    for (const pii of [phone, email, id]) assert.ok(!message.includes(pii));
    assert.match(message, /<UNTRUSTED_RESUME_[\da-f-]+>/);
  }
  assert.match(sent.join(" "), /<UNTRUSTED_JD_[\da-f-]+>/);
});
test("provider failures and schema errors return a fresh rules baseline and write only safe audit metadata", async t => {
  let attempt = 0;
  const { ws, store } = await fixture(t, async () => {
    if (attempt++ === 0) throw new Error("HTTP 500 Bearer fixture-secret private resume");
    if (attempt === 2) throw new Error("TimeoutError");
    return { json: { wrong: "private resume" } };
  });
  const text = "private resume", baseline = auditResumeRisks(text);
  for (let i = 0; i < 3; i++) {
    const { analysisMeta, ...data } = await ws.analyzer.enhanceRiskAudit(text, baseline);
    assert.deepEqual(data, baseline);
    assert.equal(analysisMeta.mode, "rules");
    assert.ok(analysisMeta.fallbackReason && analysisMeta.generatedAt > 0);
  }
  assert.deepEqual(store.list("llm-analysis-cache"), []);
  assert.equal(store.listToolAudits().length, 3);
  assert.doesNotMatch(JSON.stringify(store.listToolAudits()), /private resume|fixture-secret/);
});
test("async context feeds sync readers, restore spends nothing, and reparsing preserves confirmed edits", async t => {
  let calls = 0;
  const { ws } = await fixture(t, async q => {
    calls++;
    const prompt = q.messages[0].content;
    if (prompt.includes("dismissedMediumFindings")) return { json: auditResponse };
    if (prompt.includes("detectedTrackLabel")) return { json: { detectedTrackLabel: "数据工程", matchedCapabilities: [], missingCapabilities: [], recommendedPositioning: [], riskIsolations: [], semanticNotes: [] } };
    if (prompt.includes("pitch1MinSteps")) return { json: { topics: [] } };
    return { json: { contact: { name: "林宁" }, experiences: [] } };
  });
  const resume = await ws.createResume("test.txt", "林宁\n负责离线数仓");
  const job = ws.addJob({ company: "测试", role: "数据工程", jd: "建设离线数据仓库", sourceUrl: "https://example.org/jobs" });
  const ref = { action: "review", resumeId: resume.id, jobId: job.id };
  await restoreView(ws, ref);
  assert.equal(calls, 0);
  await ws.reviewContextAsync(resume.id, job.id);
  assert.equal(calls, 3);
  const sync = ws.reviewContext(resume.id, job.id);
  assert.equal(sync.interviewGrill.analysisMeta?.cached, true);
  assert.equal(sync.jdGapAnalysis.primaryTrackLabel, "数据工程");
  await restoreView(ws, ref);
  assert.equal(calls, 3);
  const profiles = new ResumeProfiles(ws);
  const draft = await profiles.draftAsync(resume.id);
  const data = structuredClone(draft.data);
  data.contact.name = "已人工校正";
  profiles.confirm(draft.id, data);
  assert.equal((await profiles.reparse(resume.id, { forceRefresh: true })).data.contact.name, "已人工校正");
});
