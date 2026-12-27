import { createHash, randomUUID } from "node:crypto";
import { writeFile, unlink } from "node:fs/promises";
import { join } from "node:path";

/** DSH command results are logged. Return a short-lived file reference instead of private content. */
export class PreviewFiles {
  private readonly leases = new Map<string, { owner: string; path: string; timer: NodeJS.Timeout }>();
  private closed = false;
  constructor(private readonly home: string) {}

  async put(owner: string, data: Buffer, extension: "json" | "png") {
    if (this.closed || data.length > 20 * 1024 * 1024) throw new Error("预览资料过大或会话已结束。");
    const id = randomUUID();
    const path = join(this.home, "preview-" + id + "." + extension);
    await writeFile(path, data, { flag: "wx", mode: 0o600 });
    if (this.closed) {
      await unlink(path).catch(() => {});
      throw new Error("预览会话已结束。");
    }
    const timer = setTimeout(() => void this.release(owner, id), 90_000).unref();
    this.leases.set(id, { owner, path, timer });
    return { id, path, size: data.length, sha256: createHash("sha256").update(data).digest("hex") };
  }

  async release(owner: string, id: string) {
    const entry = this.leases.get(id);
    if (!entry || entry.owner !== owner) return;
    clearTimeout(entry.timer);
    this.leases.delete(id);
    await unlink(entry.path).catch(() => {});
  }

  async close() {
    this.closed = true;
    await Promise.all([...this.leases].map(([id, { owner }]) => this.release(owner, id)));
  }
}
