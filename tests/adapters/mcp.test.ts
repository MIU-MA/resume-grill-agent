import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve, dirname, basename } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { ApplicationFollowups } from "../../src/core/application-followups.js";
import { Workspace } from "../../src/core/workspace.js";
import { Store } from "../../src/infrastructure/sqlite-store.js";

test(
  "真实 stdio MCP：宿主能执行岗位改写到模拟投递并重启查询",
  { timeout: 60000 },
  async () => {
    const home = await mkdtemp(join(tmpdir(), "resume-agent-mcp-"));
    let client: Client | undefined;
    const connect = async () => {
      client = new Client({ name: "test-host", version: "1" });
      await client.connect(
        new StdioClientTransport({
          command: process.execPath,
          args: [resolve("dist/adapters/cli/main.js"), "serve"],
          env: {
            ...Object.fromEntries(
              Object.entries(process.env).filter(
                (entry): entry is [string, string] =>
                  typeof entry[1] === "string",
              ),
            ),
            RESUME_AGENT_HOME: home,
            RESUME_ALLOW_SEND: "0",
            RESUME_LLM_ENABLED: "0",
          },
          stderr: "pipe",
        }),
      );
      return client;
    };
    const call = async (name: string, args: Record<string, unknown>) => {
      const result = await client!.callTool({ name, arguments: args });
      assert.ok(!result.isError, JSON.stringify(result.content));
      return JSON.parse((result.content as Array<{ text: string }>)[0].text);
    };
    try {
      await connect();
      const tools = await client!.listTools();
      assert.equal(tools.tools.length, 35);
      assert.deepEqual(tools.tools.filter(tool => tool.name.includes("autopilot")).map(tool => tool.name).sort(),
        ["boss_autopilot_status", "boss_pause_autopilot"]);
      assert.equal(
        tools.tools.find((tool) => tool.name === "read_recruiting_site")
          ?.annotations?.openWorldHint,
        true,
      );
      assert.equal(
        tools.tools.find((tool) => tool.name === "read_job_detail")
          ?.annotations?.openWorldHint,
        true,
      );
      assert.ok(
        tools.tools
          .find((tool) => tool.name === "execute_application")
          ?.inputSchema.required?.includes("dryRun"),
      );
      assert.ok(!tools.tools.some((tool) => tool.name.includes("approve")));
      const source = join(home, "demo.md");
      await writeFile(source, "张三\n项目经历\n- 负责 Go API 开发与测试。");
      const resume = await call("import_resume", { path: source });
      const job = await call("add_job", {
        company: "示例公司",
        role: "Go",
        jd: "示例公司招聘 Go，负责 Go API 开发与测试。",
        sourceUrl: "https://example.com/job",
        recipient: "hr@example.com",
      });
      const screen = await call("hr_screen", {jobId:job.id});
      assert.equal(screen.recommended, resume.id);
      assert.equal(screen.rows.find((row: {label:string}) => row.label === "Go").state, "met");
      assert.ok(!JSON.stringify(screen).includes(home));
      const context = await call("review_context", {
        resumeId: resume.id,
        jobId: job.id,
      });
      const proposed = await call("propose_resume_changes", {
        resumeId: resume.id,
        jobId: job.id,
        plan: {
          company: job.company,
          role: job.role,
          sectionOrder: context.sections.map(
            (section: { id: string }) => section.id,
          ),
          changes: [],
          highlights: [],
          gaps: [],
        },
      });
      assert.equal(proposed.resumeId, resume.id);
      const goal = await call("save_search_goal", {
        resumeId: resume.id,
        directions: ["Go"],
      });
      const candidates = await call("goal_candidates", { goalId: goal.id });
      assert.equal(candidates[0].job.id, job.id);
      const batch = await call("prepare_application_batch", {
        goalId: goal.id,
        choices: [{ jobId: job.id, proposalId: proposed.id, accepted: [] }],
      });
      assert.equal(batch.items[0].status, "prepared");
      assert.equal(
        (
          await call("prepare_application_batch", {
            goalId: goal.id,
            choices: [{ jobId: job.id, proposalId: proposed.id, accepted: [] }],
          })
        ).id,
        batch.id,
      );
      const version = await call("save_resume_version", {
        resumeId: resume.id,
        jobId: job.id,
        accepted: [],
        plan: {
          company: job.company,
          role: job.role,
          sectionOrder: context.sections.map(
            (section: { id: string }) => section.id,
          ),
          changes: [],
          highlights: [],
          gaps: [],
        },
      });
      const draft = await call("prepare_application", {
        jobId: job.id,
        resumeId: version.id,
        recipient: "hr@example.com",
        subject: "应聘",
        body: "您好，附件是简历。",
      });
      assert.equal(
        (await call("preview_application", { id: draft.id })).digest,
        draft.digest,
      );
      const revised = await call("revise_application", {
        id: draft.id,
        digest: draft.digest,
        recipient: "edited@example.com",
        subject: "新的主题",
        body: "核对后的正文。",
      });
      assert.notEqual(revised.digest, draft.digest);
      assert.equal(revised.attachmentHash, draft.attachmentHash);
      assert.equal(
        (await call("preview_application", { id: draft.id })).status,
        "superseded",
      );
      assert.equal(
        (await call("execute_application", { id: revised.id, dryRun: true }))
          .status,
        "simulated",
      );
      await client!.close();
      const store = new Store(home);
      let submission;
      try {
        submission = new ApplicationFollowups(new Workspace(store)).recordWebsiteSubmission(job.id);
      } finally {
        store.close();
      }
      await connect();
      const saved = await call("list_workspace", {});
      assert.equal(saved.goals[0].id, goal.id);
      assert.equal(saved.batches[0].id, batch.id);
      assert.deepEqual(saved.websiteSubmissions, [submission]);
      const history = await call("application_history", {});
      assert.equal(history.find((item: { id: string }) => item.id === revised.id).status, "simulated");
      assert.deepEqual(history.filter((item: { channel?: string }) => item.channel === "website"),
        [{ ...submission, channel: "website" }]);
    } finally {
      await client?.close();
      if (
        dirname(home) === tmpdir() &&
        basename(home).startsWith("resume-agent-mcp-")
      )
        await rm(home, {
          recursive: true,
          force: true,
          maxRetries: 5,
          retryDelay: 100,
        });
    }
  },
);


test("review_context uses the opt-in provider without changing the MCP tool surface", async t => {
  const { InMemoryTransport } = await import("@modelcontextprotocol/sdk/inMemory.js");
  const { Store } = await import("../../src/infrastructure/sqlite-store.js");
  const { Workspace } = await import("../../src/core/workspace.js");
  const { createServer } = await import("../../src/adapters/mcp/server.js");
  const home = await mkdtemp(join(tmpdir(), "resume-mcp-llm-"));
  const store = new Store(home);
  const ws = new Workspace(store, undefined, undefined, undefined, {
    enabled: () => true, currentMeta: () => ({ provider: "custom", model: "mock" }),
    verify: async () => { throw new Error("unexpected verification"); },
    completeJson: async q => {
      const system = q.messages[0].content;
      const json = system.includes("dismissedMediumFindings") ? { additionalFindings: [], dismissedMediumFindings: [] }
        : system.includes("detectedTrackLabel") ? { matchedCapabilities: [], missingCapabilities: [], recommendedPositioning: [], riskIsolations: [], semanticNotes: [] }
        : { topics: [] };
      return { json };
    },
  });
  const server = createServer(ws), client = new Client({ name: "fixture", version: "1" });
  t.after(async () => { await client.close(); await server.close(); store.close(); await rm(home, { recursive: true, force: true, maxRetries: 5 }); });
  const [left, right] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(left), client.connect(right)]);
  const { tools } = await client.listTools();
  assert.equal(tools.length, 35);
  assert.ok(!tools.some(t => t.name.includes("approve")));
  const resume = await ws.createResume("fixture.txt", "测试经历");
  const job = ws.addJob({ company: "测试", role: "数据工程", jd: "分析测试数据", sourceUrl: "https://example.org/job" });
  const result = await client.callTool({ name: "review_context", arguments: { resumeId: resume.id, jobId: job.id } });
  const context = JSON.parse((result.content as { text: string }[])[0].text);
  for (const analysis of [context.riskAudit, context.jdGapAnalysis, context.interviewGrill])
    assert.equal(analysis.analysisMeta.mode, "llm-hybrid");
  assert.equal(store.listToolAudits().filter(a => a.caller === "mcp" && a.toolName.startsWith("llm_analyze_")).length, 3);
});
