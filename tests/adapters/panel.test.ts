import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, dirname, basename } from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { load } from "cheerio";
import { Store } from "../../src/infrastructure/sqlite-store.js";
import { Workspace } from "../../src/core/workspace.js";
import { Tasks } from "../../src/core/tasks.js";
import { startPanel } from "../../src/adapters/panel/server.js";
import type { Snapshot } from "../../src/adapters/panel/ui/api.js";
import { GoalWorkbench } from "../../src/adapters/panel/ui/GoalWorkbench.js";
import { ResumeLibrary } from "../../src/adapters/panel/ui/ResumeLibrary.js";

test("React 面板 API：来源校验、共享建议、PDF、冻结预览、确认后发送及记录", async (t) => {
  const home = await mkdtemp(join(tmpdir(), "resume-panel-test-"));
  const store = new Store(home);
  let sends = 0;
  const workspace = new Workspace(store, async (mail) => {
    sends++;
    return {
      accepted: [mail.recipient],
      response: "250 test",
      messageId: mail.messageId,
      acceptedAt: Date.now(),
    };
  });
  const panel = await startPanel(workspace, 0);
  const url = new URL(panel.url);
  const token = url.hash.slice(1);
  const origin = url.origin;
  t.after(async () => {
    await panel.close();
    store.close();
    if (
      dirname(home) === tmpdir() &&
      basename(home).startsWith("resume-panel-test-")
    )
      await rm(home, { recursive: true, force: true, maxRetries: 5 });
  });
  assert.equal(
    (
      await fetch(`${origin}/api/session`, {
        method: "POST",
        headers: { Origin: origin, "Content-Type": "application/json" },
        body: "{invalid-json",
      })
    ).status,
    400,
  );
  const session = await fetch(`${origin}/api/session`, {
    method: "POST",
    headers: { Origin: origin, "Content-Type": "application/json" },
    body: JSON.stringify({ token }),
  });
  const cookie = session.headers.get("set-cookie")!.split(";")[0];
  assert.match(session.headers.get("set-cookie")!, /HttpOnly/);
  const request = async (path: string, input?: unknown) =>
    fetch(`${origin}/api/${path}`, {
      headers: {
        Cookie: cookie,
        ...(input === undefined
          ? {}
          : { Origin: origin, "Content-Type": "application/json" }),
      },
      ...(input === undefined
        ? {}
        : { method: "POST", body: JSON.stringify(input) }),
    });
  assert.equal((await fetch(`${origin}/api/workspace`)).status, 401);
  assert.equal(
    (
      await fetch(`${origin}/api/send`, {
        method: "POST",
        headers: {
          Cookie: cookie,
          Origin: "https://evil.example",
          "Content-Type": "application/json",
        },
        body: "{}",
      })
    ).status,
    403,
  );
  const doc = await (
    await request("import", {
      name: "演示.txt",
      base64: Buffer.from(
        "演示用户\n项目经历\n- 负责 Go API 开发与测试。",
      ).toString("base64"),
    })
  ).json();
  const job = await (
    await request("jobs", {
      company: "示例公司",
      role: "Go",
      jd: "示例公司招聘 Go，负责 Go API 开发与测试。",
      sourceUrl: "https://example.com/job",
      recipient: "hr@example.com",
    })
  ).json();
  const context = workspace.reviewContext(doc.id, job.id);
  const section = context.sections.find((s) =>
    s.lines.some((line) => line.includes("Go")),
  )!;
  const index = section.lines.findIndex((line) => line.includes("Go"));
  const plan = {
    company: job.company,
    role: job.role,
    sectionOrder: context.sections.map((s) => s.id),
    changes: [
      {
        sectionId: section.id,
        lineIndex: index,
        after: "- 负责 Go API 开发，参与测试。",
        requirement: "Go API 开发与测试",
        reason: "写清测试工作。",
      },
    ],
    highlights: [],
    gaps: [],
  };
  workspace.propose(doc.id, job.id, plan);
  const state = await (await request("workspace")).json();
  assert.equal(state.proposals.length, 1);
  const version = await (
    await request("version", {
      resumeId: doc.id,
      jobId: job.id,
      plan,
      accepted: [`${section.id}:${index}`],
    })
  ).json();
  const pdf = await request(`pdf/${version.id}`);
  assert.equal(pdf.headers.get("content-type"), "application/pdf");
  assert.match(
    Buffer.from(await pdf.arrayBuffer()).toString("ascii", 0, 5),
    /^%PDF-/,
  );
  const draft = await (
    await request("prepare", {
      jobId: job.id,
      resumeId: version.id,
      recipient: "hr@example.com",
      subject: "应聘",
      body: "正文",
    })
  ).json();
  assert.equal(
    (await (await request("check", { id: draft.id })).json()).status,
    "simulated",
  );
  assert.equal(sends, 0);
  const old = Object.fromEntries(
    [
      "RESUME_ALLOW_SEND",
      "RESUME_SMTP_ADDRESS",
      "RESUME_SMTP_CODE",
      "RESUME_SMTP_PROVIDER",
    ].map((k) => [k, process.env[k]]),
  );
  try {
    delete process.env.RESUME_ALLOW_SEND;
    assert.equal(
      (
        await request("send", {
          id: draft.id,
          digest: draft.digest,
          acknowledged: true,
          confirmation: "发送",
        })
      ).status,
      400,
    );
    process.env.RESUME_ALLOW_SEND = "1";
    process.env.RESUME_SMTP_ADDRESS = "sender@example.com";
    process.env.RESUME_SMTP_CODE = "secret-test-value";
    process.env.RESUME_SMTP_PROVIDER = "unsupported";
    assert.equal(
      (await (await request("workspace")).json()).sendingEnabled,
      false,
    );
    assert.equal(
      (
        await request("send", {
          id: draft.id,
          digest: draft.digest,
          acknowledged: true,
          confirmation: "发送",
        })
      ).status,
      400,
    );
    assert.equal(sends, 0);
    assert.equal(workspace.preview(draft.id).status, "simulated");
    assert.equal(
      store.db.prepare("SELECT COUNT(*) AS n FROM approvals").get()!.n,
      0,
    );
    process.env.RESUME_SMTP_PROVIDER = "qq";
    assert.equal(
      (
        await request("send", {
          id: draft.id,
          digest: "wrong",
          acknowledged: true,
          confirmation: "发送",
        })
      ).status,
      400,
    );
    assert.equal(
      (
        await request("send", {
          id: draft.id,
          digest: draft.digest,
          acknowledged: false,
          confirmation: "发送",
        })
      ).status,
      400,
    );
    assert.equal(sends, 0);
    assert.equal(
      (
        await (
          await request("send", {
            id: draft.id,
            digest: draft.digest,
            acknowledged: true,
            confirmation: "发送",
          })
        ).json()
      ).status,
      "sent",
    );
    assert.equal(sends, 1);
    assert.equal(
      (
        await request("send", {
          id: draft.id,
          digest: draft.digest,
          acknowledged: true,
          confirmation: "发送",
        })
      ).status,
      400,
    );
    assert.equal(sends, 1);
    const text = await (await request("workspace")).text();
    assert.ok(!text.includes("secret-test-value"));
    assert.match(text, /250 test/);
  } finally {
    for (const [k, v] of Object.entries(old))
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
  }
  const html = await fetch(origin);
  assert.equal(html.status, 200);
  assert.match(await html.text(), /app.js/);
  assert.equal((await fetch(`${origin}/app.js`)).status, 200);

  await t.test("面板按岗位归属区分主简历，回收站不影响旧目标和投递记录", async () => {
    const copy = workspace.duplicateResume(doc.id);
    const goal = new Tasks(workspace).saveGoal({ resumeId: doc.id, directions: ["Go"] });
    const snapshot = async (): Promise<Snapshot> => {
      const response = await request("workspace");
      assert.equal(response.status, 200);
      return response.json();
    };
    const workbench = (data: Snapshot) => load(renderToStaticMarkup(createElement(GoalWorkbench, {
      data, busy: false, onRun: async () => {}, onRefresh: async () => data, onOpen: () => {},
    })));
    const active = await snapshot();
    const options = workbench(active)("select[name=resume] option");
    assert.deepEqual(options.map((_, el) => el.attribs.value).get().sort(), [doc.id, copy.id].sort());
    const library = load(renderToStaticMarkup(createElement(ResumeLibrary, {
      items: active.resumes, selected: "", busy: false, onSelect: () => {}, onImport: () => {},
    })));
    const label = (name: string) => library(".item").filter((_, el) =>
      library(el).find("strong").text() === name).find("small").text();
    assert.equal(label(copy.name), "主简历");
    assert.equal(label(version.name), "岗位版本");

    workspace.trashResume(doc.id);
    workspace.trashResume(version.id);
    const hidden = await snapshot();
    assert.deepEqual(hidden.resumes.map(r => r.id), [copy.id]);
    assert.equal(hidden.goals.find(g => g.id === goal.id)?.resumeId, doc.id);
    assert.equal(hidden.applications.find(a => a.id === draft.id)?.resumeId, version.id);
    const page = workbench(hidden);
    assert.match(page(".warning").text(), /恢复原主简历/);
    assert.equal(page("select[name=resume] option[selected]").attr("value"), "");
    assert.equal(page("select[name=resume] option:enabled").attr("value"), copy.id);
    assert.equal((await request(`pdf/${version.id}`)).status, 400);
    workspace.restoreResume(doc.id);
    workspace.restoreResume(version.id);
    assert.equal(workbench(await snapshot())("select[name=resume]").val(), doc.id);
    assert.equal((await request(`pdf/${version.id}`)).status, 200);
    assert.equal(sends, 1);
  });
});

test("authenticated panel exposes opt-in, verifies the model and falls back on forced refresh", async t => {
  const home = await mkdtemp(join(tmpdir(), "resume-panel-llm-"));
  const store = new Store(home);
  let enabled = false, calls = 0, fail = false;
  const workspace = new Workspace(store, undefined, undefined, undefined, {
    enabled: () => enabled,
    currentMeta: () => ({ provider: "ollama", model: "mock" }),
    verify: async () => ({ connected: true, provider: "ollama", model: "mock", latencyMs: 1, message: "ok" }),
    completeJson: async q => {
      calls++;
      if (fail) throw new Error("HTTP 500");
      return { json: q.messages[0].content.includes("dismissedMediumFindings")
        ? { additionalFindings: [], dismissedMediumFindings: [] } : { topics: [] } };
    },
  });
  const panel = await startPanel(workspace, 0);
  t.after(async () => { await panel.close(); store.close(); await rm(home, { recursive: true, force: true, maxRetries: 5 }); });
  const url = new URL(panel.url);
  const headers = { Origin: url.origin, "Content-Type": "application/json" };
  const session = await fetch(url.origin + "/api/session", { method: "POST", headers, body: JSON.stringify({ token: url.hash.slice(1) }) });
  const cookie = session.headers.get("set-cookie")!.split(";")[0];
  const request = (path: string, input?: unknown) => fetch(url.origin + "/api/" + path, { headers: { ...headers, Cookie: cookie },
    ...(input === undefined ? {} : { method: "POST", body: JSON.stringify(input) }) });
  assert.equal((await request("llm/test", {})).status, 400);
  const resume = await workspace.createResume("local-test.txt", "项目经历\n- 负责生产数据校验与失败重放流程");
  const args = { resumeId: resume.id };
  assert.equal((await (await request("audit", args)).json()).riskAudit.analysisMeta.mode, "rules");
  assert.equal(calls, 0);
  enabled = true;
  assert.equal((await (await request("workspace")).json()).llmEnabled, true);
  assert.equal((await (await request("llm/test", {})).json()).connected, true);
  assert.equal((await (await request("audit", args)).json()).riskAudit.analysisMeta.mode, "llm-hybrid");
  const grill = await (await request("grill", args)).json();
  assert.equal(grill.riskAudit.analysisMeta.cached, true);
  assert.equal(grill.interviewGrill.analysisMeta.mode, "llm-hybrid");
  assert.equal(calls, 2);
  fail = true;
  const refreshed = await (await request("grill", { ...args, forceRefresh: true })).json();
  assert.equal(refreshed.riskAudit.analysisMeta.mode, "rules");
  assert.ok(refreshed.interviewGrill.analysisMeta.fallbackReason);
  assert.equal(calls, 4);
});
