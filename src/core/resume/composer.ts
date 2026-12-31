import { randomUUID, createHash } from "node:crypto";
import { writeFile, unlink } from "node:fs/promises";
import { join } from "node:path";
import {
  blankComposition, composeResumeText, compositionInput, compositionName, compositionProfile, seedComposition,
  type CompositionInput, type CompositionSeed,
} from "../../domain/resume/composition.js";
import { DEFAULT_RESUME_TEMPLATE } from "../../domain/resume/template.js";
import { renderTemplatePdf } from "../../infrastructure/resume-pdf/resume-pdf.js";
import { sourcePhotos } from "../../infrastructure/resume-pdf/source-photos.js";
import { rasterizeResume } from "../../infrastructure/resume-images.js";
import { ResumeProfiles, type ResumeProfile } from "./profiles.js";
import type { Resume, Workspace } from "../workspace.js";

type StoredComposition = CompositionInput & { id: string; sourceHash: string };
const hash = (input: string | Uint8Array) => createHash("sha256").update(input).digest("hex");

/** Layout and photo bytes stay in the private store, outside resume list and tool responses. */
export class ResumeComposer {
  constructor(private readonly workspace: Workspace) {}

  async load(sourceId?: string): Promise<CompositionSeed> {
    const { store } = this.workspace;
    const profiles = new ResumeProfiles(this.workspace);
    if (!sourceId) {
      const active = new Set(this.workspace.listResumes().filter(r => !r.jobId).map(r => r.id));
      sourceId = store.list<ResumeProfile>("resume-profile").find(p => p.confirmedAt && active.has(p.resumeId))?.resumeId;
    }
    if (!sourceId) return { value: blankComposition(), raw: "", template: DEFAULT_RESUME_TEMPLATE, photos: [] };
    const source = this.workspace.resume(sourceId);
    const saved = source.compositionId ? store.get<StoredComposition>("resume-composition", source.compositionId) : undefined;
    const profile = profiles.current(source.id);
    const sameText = saved?.sourceHash === hash(source.text);
    const current = profile?.confirmedAt ? profile.data : undefined;
    const raw = source.text;
    // Preserve multiline descriptions, explicitly cleared fields and the order of the original form.
    const originalForm = saved && sameText ? saved.value : undefined;
    const unchanged = originalForm && (!current || JSON.stringify(current) === JSON.stringify(compositionProfile(originalForm)));
    let value = unchanged ? originalForm : seedComposition(raw, current);
    if (originalForm && !unchanged)
      value = { ...originalForm, profile: value.profile, experiences: value.experiences };
    const seed: CompositionSeed = { raw, value, template: saved?.template ?? DEFAULT_RESUME_TEMPLATE, photos: [] };
    if (saved) seed.photos = saved.photo ? [saved.photo] : [];
    else {
      try {
        seed.photos = await sourcePhotos(source.original);
      } catch {
        seed.photoError = "原文件中的图片未能读取，请手动上传照片，或确认不放照片。";
      }
    }
    return seed;
  }

  private async render(input: CompositionInput) {
    const draft = compositionInput.parse(input);
    const text = composeResumeText(draft.value);
    const name = compositionName(draft.value.profile);
    const bytes = await renderTemplatePdf(text, name, draft.template, draft.photo);
    return { draft, name, text, bytes, pdfHash: hash(bytes) };
  }

  async preview(input: CompositionInput) {
    const { bytes, pdfHash } = await this.render(input);
    const { images } = await rasterizeResume(Buffer.from(bytes));
    return { image: images[0].bytes, pdfHash };
  }

  async create(input: CompositionInput, expectedPdfHash?: string): Promise<Resume> {
    const { draft, name, text, bytes, pdfHash } = await this.render(input);
    if (expectedPdfHash && expectedPdfHash !== pdfHash) throw new Error("排版结果已变化，请重新预览后生成。");
    const { store } = this.workspace;
    const id = randomUUID(), now = Date.now(), compositionId = randomUUID();
    const pdf = join(store.home, id + ".pdf");
    const item: Resume = {
      id, name, text, original: pdf, pdf, pdfHash, compositionId,
      sourcePages: 1, createdAt: now, updatedAt: now,
    };
    const sourceHash = hash(text);
    const profile: ResumeProfile = {
      id: randomUUID(), resumeId: id, sourceHash, data: compositionProfile(draft.value),
      createdAt: now, confirmedAt: now, userEdited: true, sourcePages: 1,
    };
    await writeFile(pdf, bytes, { flag: "wx", mode: 0o600 });
    try {
      store.transaction(() => {
        store.put("resume", item);
        store.put("resume-composition", { id: compositionId, sourceHash, ...draft });
        store.put("resume-profile", profile);
      });
    } catch (error) {
      await unlink(pdf).catch(() => {});
      throw error;
    }
    return item;
  }

  async renderVersion(source: Resume, text: string) {
    const saved = this.workspace.store.get<StoredComposition>("resume-composition", source.compositionId!);
    return {
      bytes: await renderTemplatePdf(text, source.name, saved.template, saved.photo),
      headerPhoto: saved.photo ? "copied" as const : undefined,
    };
  }
}
