import { readFile } from "node:fs/promises";
import { readPdfHeaderImages } from "../documents.js";
import type { ResumePhoto } from "../../domain/resume/template.js";

export async function sourcePhotos(path: string): Promise<ResumePhoto[]> {
  if (/\.pdf$/i.test(path)) {
    return (await readPdfHeaderImages(path, true)).map(({ bytes, position }) =>
      ({ position, dataUrl: "data:image/png;base64," + bytes.toString("base64") }));
  }
  if (!/\.docx$/i.test(path)) return [];
  const { default: JSZip } = await import("jszip");
  const zip = await JSZip.loadAsync(await readFile(path));
  const media = Object.values(zip.files).filter(item => !item.dir && /^word\/media\//i.test(item.name));
  if (media.length > 8 || media.some(file => !/\.(png|jpe?g)$/i.test(file.name)))
    throw new Error("Word 中的图片较多或格式不支持，请手动上传需要的照片。");
  const photos: ResumePhoto[] = [];
  for (const file of media) {
    // JSZip uses readable-stream v2, which does not implement Symbol.asyncIterator.
    const bytes = await new Promise<Buffer>((resolve, reject) => {
      const chunks: Buffer[] = [];
      let size = 0;
      const stream = file.nodeStream();
      stream.on("data", (chunk: Buffer) => {
        size += chunk.length;
        if (size > 1_500_000) {
          stream.pause();
          reject(new Error("Word 中的图片过大，请重新上传压缩后的照片。"));
          return;
        }
        chunks.push(chunk);
      });
      stream.once("error", reject);
      stream.once("end", () => resolve(Buffer.concat(chunks)));
    });
    const type = /\.png$/i.test(file.name) ? "png" : "jpeg";
    photos.push({ dataUrl: "data:image/" + type + ";base64," + bytes.toString("base64"), position: "right" });
  }
  return photos;
}
