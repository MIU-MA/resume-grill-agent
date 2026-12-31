import { brandName } from "../ui/Branding.js";
import type { bossProgressView } from "./views.js";
import type { CompositionInput, CompositionSeed } from "../../../domain/resume/composition.js";

type PreviewFile = { id: string; path: string; size: number; sha256: string };
export type ComposerControls = {
  load: (sourceId: string | undefined, signal: AbortSignal) => Promise<CompositionSeed>;
  preview: (draft: CompositionInput, signal: AbortSignal) => Promise<{ url: string; pdfHash: string }>;
  create: (draft: CompositionInput, pdfHash?: string) => Promise<string>;
};

export type ReadBossProgress = () => Promise<ReturnType<typeof bossProgressView>>;

/** DSH 0.2.2 keeps main-view ownership on catalog entries, older hosts expose current. */
export function selectedSessionId(state: any): string | undefined {
  return (
    state.current ??
    (Object.values(state.byId ?? {}) as any[]).find(
      (item) => (item.retainedBy?.mainView ?? 0) > 0,
    )?.id
  );
}
export type ReadResumeImage = (
  image: { path: string; size: number; sha256: string },
  signal: AbortSignal,
) => Promise<string>;

export function nativeCommandError(input: unknown, message: string) {
  const action = (input as { action?: string } | null)?.action;
  if (typeof action !== "string" || !/invalid_union|invalid discriminator/i.test(message)) return message;
  if (action === "website-fill" && (
    /"discriminator"\s*:\s*"action"/i.test(message) ||
    /invalid discriminator value.*expected.*['"]workspace['"]/i.test(message)
  ))
    return `DSH 当前加载的 ${brandName} 后端还不支持官网代填。请完全退出 DSH 后重新打开；如果安装的是旧版插件包，请先更新插件。`;
  if (action === "prepare-direct-mail")
    return `请完全退出 DSH 后重开，以加载 ${brandName} 的邮箱投递入口。如使用旧版插件包，请先更新。`;
  if (action === "boss" || action.startsWith("boss-"))
    return "BOSS 界面与后端版本可能不同。请完全退出 DSH 后重新打开，再核对投递记录。";
  return message;
}

export function nativeControls(ctx: any, sessionId: string, surface?: string) {
  const readBytes = async ({ path, size, sha256 }: Omit<PreviewFile, "id">, signal: AbortSignal, composing = false) => {
    const limit = composing ? 20 : 5;
    const changed = composing ? "排版预览已变化，请重新预览。" : "投递简历图片已变化，请重新准备投递。";
    if (!Number.isInteger(size) || size <= 0 || size > limit * 1024 * 1024)
      throw new Error(composing ? "排版预览大小无效。" : "简历图片大小无效。");
    const files = ctx.remote.workspaceFiles;
    if (!files?.readBytes) throw new Error("当前 DSH 不支持文件预览。");
    const bytes = new Uint8Array(size);
    let version: string | undefined;
    for (let offset = 0; offset < size;) {
      signal.throwIfAborted();
      const length = Math.min(1024 * 1024, size - offset);
      const result = await files.readBytes(sessionId, path, {
        range: { offset, length },
      }, signal);
      if (!result.ok) throw new Error(composing ? "本机排版资料无法读取，请重试。" : "本机简历图片无法读取，请重新准备投递。");
      const { data, eof } = result.value;
      if (data.length !== length || (offset + length === size) !== eof ||
          (version !== undefined && result.value.version !== version))
        throw new Error(changed);
      version = result.value.version;
      bytes.set(data, offset);
      offset += length;
    }
    const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
    if (Array.from(digest, (byte) => byte.toString(16).padStart(2, "0")).join("") !== sha256)
      throw new Error(composing ? changed : "投递简历图片内容已变化。");
    signal.throwIfAborted();
    return bytes;
  };
  const readResumeImage: ReadResumeImage = async (file, signal) =>
    URL.createObjectURL(new Blob([await readBytes(file, signal)], { type: "image/png" }));
  const compose = async (request: unknown) => {
    const response = await ctx.remote.commands.execute(sessionId, "/resume-grill-compose " + JSON.stringify(request), []);
    if (!response.ok) throw new Error(response.error.message);
    const result = response.value?.result;
    if (result?.kind !== "success") throw new Error(result?.text ?? "工作台未返回排版结果。");
    return JSON.parse(result.text);
  };
  const transfer = async (file: PreviewFile, signal: AbortSignal) => {
    try {
      return await readBytes(file, signal, true);
    } finally {
      void compose({ action: "release", id: file.id }).catch(() => {});
    }
  };
  const composer: ComposerControls = {
    async load(sourceId, signal) {
      const { file } = await compose({ action: "load", sourceId });
      return JSON.parse(new TextDecoder().decode(await transfer(file, signal)));
    },
    async preview(draft, signal) {
      const { file, pdfHash } = await compose({ action: "preview", draft });
      const bytes = await transfer(file, signal);
      return { url: URL.createObjectURL(new Blob([bytes], { type: "image/png" })), pdfHash };
    },
    async create(draft, pdfHash) {
      return (await compose({ action: "create", draft, pdfHash })).resumeId;
    },
  };
  const act = async (input: unknown) => {
    const response = await ctx.remote.commands.execute(
      sessionId,
      `/resume-grill ${JSON.stringify({ ...(input as object), ...(surface ? { surface } : {}) })}`,
      [],
    );
    if (!response.ok) throw new Error(nativeCommandError(input, response.error.message));
    const result = response.value?.result;
    if (!result || result.kind !== "success")
      throw new Error(nativeCommandError(input, result?.text ?? "未收到操作结果。"));
    return JSON.parse(result.text);
  };
  return {
    composer,
    readResumeImage,
    act,
    readBossProgress: () => act({ action: "boss-autopilot-tick" }),
    ask: async (text: string) => {
      // A main panel unmounts the chat view. Retain and open its session while
      // submitting, rather than borrowing a scope that may be retiring.
      return ctx.sessions.using(sessionId, { source: "gateway" }, async () => {
        const conversation = ctx.sessions.scope(sessionId)?.get("conversation");
        if (!conversation)
          throw new Error("当前会话无法提交，请先打开一个会话。");
        return conversation.send(text);
      });
    },
  };
}
