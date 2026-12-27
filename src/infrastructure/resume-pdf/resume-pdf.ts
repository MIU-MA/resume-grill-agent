import { PDFDocument } from "pdf-lib";
import type { ResumePhoto, ResumeTemplateId } from "../../domain/resume-template.js";
import { embedResumeFont } from "../documents.js";
import { resumePdfSource } from "./resume-pdf-offsets.js";
import { drawResumePhoto } from "./resume-photo.js";
import { fitResumeToOnePage, type ResumePdfFit } from "./resume-pdf-fit.js";
import { renderStandardResume } from "./resume-pdf-standard.js";
import { isDesignedResumeTemplate, renderDesignedResume } from "./resume-pdf-designs.js";

export const RESUME_PAGE = { width: 595.28, height: 841.89, margin: 42 } as const
export type PdfTextBlock = { start: number; end: number; top: number; height: number; kind: 'name' | 'heading' | 'body' | 'blank'; fontSize?: number; left?: number; width?: number }
export type ResumePdfArtifact = { pages: Array<{ blocks: PdfTextBlock[]; width?: number; height?: number }> };

/** Preview and save render identical bytes, including the same embedded font and portrait. */
export async function renderTemplatePdf(rawText: string, sourceFile: string, template: ResumeTemplateId, photo?: ResumePhoto | null) {
  const source = resumePdfSource(rawText)
  const text = source.text
  if (!text) throw new Error('新稿正文不能为空。')
  if (text.length > 20000) throw new Error('新稿请控制在 20000 字以内。')
  const document = await PDFDocument.create()
  const {font} = await embedResumeFont(document, text, true)
  document.setTitle(sourceFile.replace(/\.[^.]*$/, ''))
  document.setCreator('Resume Grill')
  document.setProducer('Resume Grill')
  document.setCreationDate(new Date(0))
  document.setModificationDate(new Date(0))
  const first = document.addPage([RESUME_PAGE.width, RESUME_PAGE.height])
  const photoBox = await drawResumePhoto(document, first, photo)
  const render = (options: ResumePdfFit) => isDesignedResumeTemplate(template)
    ? renderDesignedResume(document, font, source, template, RESUME_PAGE, first, photoBox, options)
    : renderStandardResume(document, font, source, template, RESUME_PAGE, first, photoBox, options)
  const fit = fitResumeToOnePage(render)
  const pages = render(fit)
  if (pages.length !== 1 || document.getPageCount() !== 1) throw new Error('单页排版未完成，请重试预览。')
  return document.save();
}
