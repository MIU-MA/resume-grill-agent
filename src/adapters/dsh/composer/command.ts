import { z } from "zod";
import { ResumeComposer } from "../../../core/resume/composer.js";
import type { Workspace } from "../../../core/workspace.js";
import { compositionInput } from "../../../domain/resume/composition.js";
import { PreviewFiles } from "../../../infrastructure/preview-files.js";

const request = z.discriminatedUnion("action", [
  z.strictObject({ action: z.literal("load"), sourceId: z.uuid().optional() }),
  z.strictObject({ action: z.literal("preview"), draft: compositionInput }),
  z.strictObject({ action: z.literal("create"), draft: compositionInput, pdfHash: z.string().length(64).optional() }),
  z.strictObject({ action: z.literal("release"), id: z.uuid() }),
]);

export function composerCommand(workspace: Workspace, initiatedByAgent: () => unknown) {
  const service = new ResumeComposer(workspace);
  const files = new PreviewFiles(workspace.store.home);
  const execute = async (owner: string, raw: string) => {
    if (!owner || initiatedByAgent() || raw.length > 3_000_000)
      throw new Error("请在求职工作台新建简历。");
    const input = request.parse(JSON.parse(raw));
    if (input.action === "release") {
      await files.release(owner, input.id);
      return {};
    }
    if (input.action === "load") {
      const seed = await service.load(input.sourceId);
      return { file: await files.put(owner, Buffer.from(JSON.stringify(seed)), "json") };
    }
    if (input.action === "preview") {
      const { image, pdfHash } = await service.preview(input.draft);
      return { file: await files.put(owner, image, "png"), pdfHash };
    }
    return { resumeId: (await service.create(input.draft, input.pdfHash)).id };
  };
  return {
    close: () => files.close(),
    definition: {
      name: "resume-grill-compose",
      description: "从 Resume Grill 简历库填写资料并生成 PDF",
      // Do not persist the form fields or portrait in the DSH command log.
      recordInput: false,
      handler: async ({ rawInput, agent, signal }: { rawInput: string; agent: {id: string}; signal: AbortSignal }) => {
        try {
          signal.throwIfAborted();
          return { kind: "success", text: JSON.stringify(await execute(agent.id, rawInput)) };
        } catch (error) {
          const invalid = error instanceof z.ZodError || error instanceof SyntaxError;
          return { kind: "error", text: invalid ? "请在简历库检查新建简历的内容和照片后重试。"
            : error instanceof Error ? error.message : "生成简历失败，请重试。" };
        }
      },
    },
  };
}
