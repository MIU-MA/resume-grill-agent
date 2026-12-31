import type { ReadBossProgress } from "../bridge/controls.js";

/** At most one read at a time. A user command supersedes any outstanding snapshot. */
export function watchBossProgress(
  read: ReadBossProgress,
  revision: () => number | undefined,
  update: (progress: Awaited<ReturnType<ReadBossProgress>>, current: () => boolean) => Promise<void>,
  reportError: (failed: boolean) => void,
) {
  let live = true;
  let pending = false;
  const timer = setInterval(async () => {
    const version = revision();
    if (pending || version === undefined) return;
    pending = true;
    const current = () => live && revision() === version;
    try {
      const progress = await read();
      if (current()) await update(progress, current);
      if (current()) reportError(false);
    } catch {
      if (current()) reportError(true);
    } finally {
      pending = false;
    }
  }, 3000);
  return () => {
    live = false;
    clearInterval(timer);
  };
}
