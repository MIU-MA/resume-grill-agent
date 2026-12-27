import type { PDFDocument, PDFPage } from 'pdf-lib'
import type { ResumePhoto } from '../../domain/resume-template.js'

export type PdfPhotoBox = { left: number; width: number; height: number; textLeft: number; textWidth: number; bottom: number }
export async function drawResumePhoto(document: PDFDocument, page: PDFPage, photo?: ResumePhoto | null): Promise<PdfPhotoBox | undefined> {
  if (!photo) return
  if (!/^data:image\/(?:jpeg|png);base64,[A-Za-z\d+/=]+$/.test(photo.dataUrl) || photo.dataUrl.length > 2500000) throw new Error('照片数据无效，请重新上传。')
  const png = photo.dataUrl.startsWith('data:image/png')
  const bytes = Buffer.from(photo.dataUrl.slice(photo.dataUrl.indexOf(',') + 1), 'base64')
  if (png && (bytes.length < 24 || bytes.readUInt32BE(0) !== 0x89504e47 ||
      bytes.readUInt32BE(16) * bytes.readUInt32BE(20) > 40_000_000))
    throw new Error('照片尺寸过大或无法读取，请换一张图片。')
  const image = await (png ? document.embedPng(photo.dataUrl) : document.embedJpg(photo.dataUrl))
    .catch(() => { throw new Error('照片无法读取，请重新选择。') })
  if (!image.width || !image.height || image.width * image.height > 40_000_000)
    throw new Error('照片尺寸过大或无法读取，请换一张图片。')
  const margin = 42, width = 62, height = 83, gap = 18
  const left = photo.position === 'left' ? margin : page.getWidth() - margin - width
  const fitted = image.scaleToFit(width, height)
  page.drawImage(image, { x: left + (width - fitted.width) / 2, y: page.getHeight() - margin - height + (height - fitted.height) / 2, ...fitted })
  return { left, width, height, textLeft: photo.position === 'left' ? margin + width + gap : margin, textWidth: page.getWidth() - margin * 2 - width - gap, bottom: margin + height }
}
