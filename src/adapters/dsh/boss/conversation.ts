import { randomUUID } from "node:crypto";
import { z } from "zod";
import { BossAutopilot, bossRunProgress, type BossAutopilotRun } from "../../../core/boss/autopilot.js";
import { bossRunLabels, bossStrategies } from "../../../domain/boss/strategy.js";
import type { Workspace } from "../../../core/workspace.js";
import { bossSkipLabels } from "../../../domain/boss/skip.js";
import { bossChatIntent } from "./chat-intent.js";
export { bossChatIntent } from "./chat-intent.js";

type InboxMessage = {
  id?: string;
  role?: string;
  source?: { kind?: string; rpcId?: string };
  content?: { type?: string; text?: string }[];
};
type SessionEvent = {
  seq: number;
  type: string;
  data: { inserted?: InboxMessage[]; removedCount?: number; source?: InboxMessage["source"] };
};
type Session = {
  id?: string;
  firstLiveSeq: number;
  eventAt(seq: number): SessionEvent | undefined;
  snapshotEvents(from: number, to: number): readonly SessionEvent[];
};
type Agent = {
  session: Session;
  inject(message: unknown): void;
};
type Subagents = { rootOf(agent: Agent): Agent };
export type BossChatContext = {
  agents?: { roots?(): Agent[]; get?(id: string): Agent | undefined; currentInitiator(): unknown };
  inject?: (services: string[], bind: (scope: {
    subagents: Subagents;
    effect(fn: () => () => void): unknown;
  }) => void) => unknown;
  on?: (name: "session/event", listen: (session: Session, event: SessionEvent) => void) => () => void;
  commands: { execute?: (agent: Agent, line: string, attachments: never[], signal: AbortSignal) => Promise<unknown> };
};

// DSH 0.3 delegates root identity to the subagents service. The live agent
// registry also contains children, so a registry lookup alone cannot authorize.
export function bindBossUserRoot(ctx: BossChatContext) {
  const agents = ctx.agents;
  let subagents: Subagents | undefined;
  if (agents && typeof agents.roots !== "function") {
    ctx.inject?.(["subagents"], scope => {
      const service = scope.subagents;
      subagents = service;
      scope.effect(() => () => {
        if (subagents === service) subagents = undefined;
      });
    });
  }
  return (session: Session): Agent | undefined => {
    if (!agents || !session) return;
    try {
      if (agents.currentInitiator()) return;
      if (typeof agents.roots === "function") return agents.roots().find(root => root.session === session);
      if (!subagents || !session.id) return;
      const agent = agents.get?.(session.id);
      if (agent?.session === session && subagents.rootOf(agent) === agent) return agent;
    } catch {
      // A detached agent or disposed service cannot establish user authority.
      return;
    }
  };
}

function runSummary(run?: BossAutopilotRun) {
  if (!run) return "当前没有 BOSS 自动投递记录。";
  const state = bossRunLabels[run.status];
  const { strategy, browsed, pending } = bossRunProgress(run);
  const mode = strategy ? " · " + bossStrategies[strategy].label : "";
  const preference = run.goal.preferences ? " · 本轮偏好：" + run.goal.preferences : "";
  return `BOSS 自动投递${state}。${run.resumeName} · ${run.goal.directions.join("、")}${mode}${preference}。已浏览 ${browsed} 个，已投 ${run.sent} 个，待确认 ${pending} 个，已跳过 ${run.skipped} 个。${run.note}`;
}

export class BossConversation {
  private readonly worker: BossAutopilot;
  private readonly lifetime = new AbortController();

  constructor(workspace: Workspace) {
    this.worker = new BossAutopilot(workspace);
  }

  private report(run?: BossAutopilotRun) {
    const summary = runSummary(run);
    if (!run) return summary;
    const rows = this.worker.details(run.id);
    if (!rows.length) return summary;
    const label = { sent: "已投", skipped: "跳过", pending: "待确认", selected: "已选中", submitting: "等待回执", needs_review: "待核实" };
    const sample = rows.slice(0, 8).map(item =>
      `${item.skipKind ? bossSkipLabels[item.skipKind] : label[item.status]} · ${item.company} / ${item.role}：${item.reason}`);
    if (rows.length > sample.length) sample.push("可让助手按页列出其余岗位和理由。");
    const groups = this.worker.skipSummary(run.id).map(group => group.label + " " + group.count + " 个");
    return [summary, ...(groups.length ? [groups.join("，")] : []), ...sample].join("\n");
  }

  async command(intent: NonNullable<ReturnType<typeof bossChatIntent>>, signal: AbortSignal, agent: Agent) {
    this.lifetime.signal.throwIfAborted();
    signal.throwIfAborted();
    if (intent.action === "status") return this.report(this.worker.status());
    if (intent.action === "stop") return runSummary(this.worker.stop());
    if (intent.action === "clarify") return intent.message;
    const run = await this.worker.start(intent.request ?? intent.goalId, intent.strategy);
    const summary = runSummary(run);
    // A native slash command releases the composer immediately. Plain user text
    // already has its own chat turn, so its command row can display the final result.
    if (signal !== this.lifetime.signal) return summary;
    this.lifetime.signal.throwIfAborted();
    agent.inject({ id: randomUUID(), role: "user", source: {
      kind: "resume-grill", form: "notice", summary: "BOSS 自动投递状态",
    }, content: [{ type: "text", text: summary }] });
    return this.report(await this.worker.wait(run.id));
  }

  listen(ctx: BossChatContext, userRoot = bindBossUserRoot(ctx)) {
    if (!ctx.on || !ctx.agents || !ctx.commands.execute) return () => {};
    const dispatched = new WeakMap<Session, number>();
    return ctx.on("session/event", (session, event) => {
      // session.prompt mints a user source with rpcId. Restored logs do not emit
      // live inserts. Requeueing an existing message does emit another splice.
      if (event.type !== "agent/inbox/spliced" || event.data.inserted?.length !== 1 || event.data.removedCount ||
          event.seq < session.firstLiveSeq || event.seq <= (dispatched.get(session) ?? -1)) return;
      const [message] = event.data.inserted;
      if (message.role !== "user" || message.source?.kind !== "user" || !z.uuid().safeParse(message.source.rpcId).success ||
          message.content?.length !== 1 || message.content[0].type !== "text") return;
      const text = message.content[0].text;
      if (!text || !bossChatIntent(text) || session.eventAt(event.seq) !== event) return;
      const agent = userRoot(session);
      if (!agent) return;
      const rpcId = message.source.rpcId;
      const seen = session.snapshotEvents(0, event.seq).some(prior =>
        (prior.type === "agent/inbox/spliced" && prior.data.inserted?.some(m => m.source?.rpcId === rpcId)) ||
        (prior.type === "user/message" && prior.data.source?.rpcId === rpcId));
      if (seen) return;
      dispatched.set(session, event.seq);
      // Host observers run inside Session.append. Dispatch after it commits.
      queueMicrotask(() => {
        if (this.lifetime.signal.aborted || userRoot(session) !== agent) return;
        void ctx.commands.execute!(agent, `/resume-grill ${text.trim()}`, [], this.lifetime.signal).catch(() => {
          // The command registry records command/done with the failure in this session.
        });
      });
    });
  }

  async shutdown() {
    this.lifetime.abort();
    await this.worker.shutdown();
  }
}
