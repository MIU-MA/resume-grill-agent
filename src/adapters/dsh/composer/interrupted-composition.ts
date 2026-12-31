import type { CompositionSeed } from "../../../domain/resume/composition.js";
import type { ResumePhoto } from "../../../domain/resume/template.js";

export type InterruptedComposition = CompositionSeed & { selected?: ResumePhoto | null };

// DSH replaces the client module as well as the panel on a plugin reload.
// The recovery copy lives on this document only, outside browser storage,
// DSH chat history and the saved resume database.
const lifetime = 15 * 60_000;
type Pending = Map<string, {draft: InterruptedComposition; expires: number; timer: ReturnType<typeof setTimeout>}>;
const handoff = Symbol.for("resume-grill.interrupted-composition.v1");
const page = (typeof document === "undefined" ? {} : document) as { [handoff]?: Pending };
const pending: Pending = page[handoff] ?? new Map();
if (!page[handoff]) Object.defineProperty(page, handoff, {value: pending});

export function rememberInterruptedComposition(sessionId: string, draft: InterruptedComposition) {
  if (!sessionId) return;
  takeInterruptedComposition(sessionId);
  const timer = setTimeout(() => pending.delete(sessionId), lifetime);
  pending.set(sessionId, {draft, expires: Date.now() + lifetime, timer});
}

export function takeInterruptedComposition(sessionId: string) {
  const entry = pending.get(sessionId);
  if (!entry) return;
  clearTimeout(entry.timer);
  pending.delete(sessionId);
  return Date.now() < entry.expires ? entry.draft : undefined;
}
