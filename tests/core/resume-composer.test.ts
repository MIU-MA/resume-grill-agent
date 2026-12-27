import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createHash } from "node:crypto";
import { createCanvas } from "@napi-rs/canvas";
import JSZip from "jszip";
import { Workspace } from "../../src/core/workspace.js";
import { ResumeProfiles } from "../../src/core/resume-profiles.js";
import { ResumeComposer } from "../../src/core/resume-composer.js";
import { blankComposition, type CompositionInput } from "../../src/domain/resume-composition.js";
import { RESUME_TEMPLATES } from "../../src/domain/resume-template.js";
import { Store } from "../../src/infrastructure/sqlite-store.js";
import { openPdf } from "../../src/infrastructure/documents.js";
import { renderTemplatePdf } from "../../src/infrastructure/resume-pdf/resume-pdf.js";
import { sourcePhotos } from "../../src/infrastructure/resume-pdf/source-photos.js";

async function fixture(t: TestContext) {
  const home = await mkdtemp(join(tmpdir(), "rg-compose-"));
  const store = new Store(home);
  const workspace = new Workspace(store);
  t.after(async () => {
    store.close();
    await rm(home, {recursive: true, force: true});
  });
  return {home, store, workspace, composer: new ResumeComposer(workspace)};
}

function draft(): CompositionInput {
  const image = createCanvas(90, 120);
  const ctx = image.getContext("2d");
  ctx.fillStyle = "#567994";
  ctx.fillRect(0, 0, 90, 120);
  const value = blankComposition();
  value.profile = {...value.profile, name: "林晓", email: "lin@example.com", city: "上海"};
  value.experiences.push({
    id: "project-1", kind: "project", organization: "协作笔记", title: "前端开发",
    start: "2025-01", end: "2025-07", description: "- 使用 React 实现多人编辑。\n- 编写交互测试。",
  });
  value.summary = "软件工程专业。";
  value.skills = "TypeScript、React";
  value.extra = "英语六级";
  return {value, template: "typst", photo: {dataUrl: image.toDataURL("image/png"), position: "left"}};
}

test("预览不落库，生成的主简历与预览相同，资料、照片、模板随来源复用且不泄露到简历清单", async t => {
  const {store, workspace, composer} = await fixture(t);
  const input = draft();
  const initial = await composer.load();
  assert.deepEqual(initial, {value: blankComposition(), template: "classic", raw: "", photos: []});
  const {image, pdfHash} = await composer.preview(input);
  assert.equal(image.subarray(1, 4).toString(), "PNG");
  assert.equal(store.list("resume-composition").length, 0);
  assert.equal(workspace.listResumes().length, 0);
  await assert.rejects(composer.create({...input, template: "modern"}, pdfHash), /重新预览/);
  assert.equal(workspace.listResumes().length, 0);
  const saved = await composer.create(input, pdfHash);
  assert.equal(saved.name, "林晓-简历.pdf");
  assert.equal(saved.jobId, undefined);
  assert.equal(saved.parentId, undefined);
  assert.equal(saved.original, saved.pdf);
  assert.equal(saved.pdfHash, pdfHash);
  assert.equal(createHash("sha256").update(await readFile(saved.pdf!)).digest("hex"), pdfHash);
  assert.ok(!JSON.stringify(workspace.listResumes()).includes("data:image"));
  const expected = {value: input.value, template: input.template, photos: [input.photo], raw: saved.text};
  assert.deepEqual(await composer.load(), expected);
  assert.deepEqual(await composer.load(workspace.duplicateResume(saved.id).id), expected);
  const profile = new ResumeProfiles(workspace);
  const current = profile.current(saved.id)!;
  assert.ok(current.confirmedAt);
  assert.equal(current.data.experiences[0].description, input.value.experiences[0].description);
  profile.confirm(current.id, {
    ...current.data, contact: {...current.data.contact, city: "杭州", email: ""}, experiences: [],
  });
  const corrected = await composer.load(saved.id);
  assert.equal(corrected.value.profile.email, "");
  assert.equal(corrected.value.profile.city, "杭州");
  assert.deepEqual(corrected.value.experiences, []);
  assert.equal(corrected.value.extra, input.value.extra);
  assert.deepEqual(workspace.history(), []);
  workspace.trashResume(saved.id);
  await assert.rejects(composer.load(saved.id), /回收站/);
  assert.deepEqual(await composer.load(), initial);
});

test("编辑另存与岗位版本保留模板和照片，带入的是新正文，源文件未改", async t => {
  const {workspace, composer} = await fixture(t);
  const input = draft();
  const source = await composer.create(input);
  const original = await readFile(source.pdf!);
  const job = workspace.addJob({company: "示例", role: "前端", jd: "前端开发", sourceUrl: "https://example.com/job"});
  const nextText = source.text.replace("软件工程专业。", "关注交互设计。");
  const expected = await renderTemplatePdf(nextText, source.name, input.template, input.photo);
  for (const jobId of [undefined, job.id]) {
    const edited = await workspace.saveEditedResume(source.id, nextText, jobId);
    assert.equal(edited.compositionId, source.compositionId);
    assert.equal(edited.jobId, jobId);
    assert.equal(edited.headerPhoto, "copied");
    assert.ok((await readFile(edited.pdf!)).equals(expected));
    const seed = await composer.load(edited.id);
    assert.equal(seed.template, input.template);
    assert.equal(seed.value.summary, "关注交互设计。");
    assert.equal(seed.value.extra, input.value.extra);
    assert.equal(seed.value.profile.city, "上海");
    assert.deepEqual(seed.photos, [input.photo]);
  }
  assert.deepEqual(await readFile(source.pdf!), original);
  const photos = await sourcePhotos(source.original);
  assert.equal(photos.length, 1);
  assert.equal(photos[0].position, "left");
});

test("八套模板均生成可提取文字的单页 A4，过长内容与无效图片不产生残稿", async t => {
  const {workspace, composer, home} = await fixture(t);
  const input = draft();
  const outputs = new Set();
  for (const template of RESUME_TEMPLATES) {
    const resume = await composer.create({...input, template: template.id, photo: null});
    outputs.add(resume.pdfHash);
    const {task} = await openPdf(await readFile(resume.pdf!));
    try {
      const pdf = await task.promise;
      assert.equal(pdf.numPages, 1);
      const first = await pdf.getPage(1);
      const view = first.getViewport({scale: 1});
      assert.ok(Math.abs(view.width - 595.28) < .01 && Math.abs(view.height - 841.89) < .01);
      const text = (await first.getTextContent()).items.map(i => "str" in i ? i.str : "").join("").replace(/\s/g, "");
      for (const field of ["林晓", "TypeScript", "协作笔记", "编写交互测试", "英语六级"])
        assert.ok(text.includes(field), template.name + " 缺少 " + field);
    } finally {
      await task.destroy();
    }
  }
  assert.equal(outputs.size, 8);
  const before = (await readdir(home)).filter(name => name.endsWith(".pdf"));
  await assert.rejects(composer.create({...input, photo: {position:"left", dataUrl:"data:image/png;base64,YWJj"}}), /照片/);
  await assert.rejects(composer.create({...input, value: {...input.value, skills: "超出一页。\n".repeat(125)}}), /超出一页/);
  await assert.rejects(composer.create({...input, value: {...input.value, extra: "🦄"}}), /字体不支持/);
  assert.deepEqual((await readdir(home)).filter(name => name.endsWith(".pdf")), before);
  assert.equal(workspace.listResumes().length, 8);
});

test("Word 图片逐项限量读取，多张留给用户选择，不默认挑选", async t => {
  const {home} = await fixture(t);
  const docx = join(home, "源文件.docx");
  const data = draft().photo!.dataUrl;
  const zip = new JSZip();
  for (const i of [1, 2]) zip.file("word/media/image" + i + ".png", Buffer.from(data.split(",")[1], "base64"));
  await writeFile(docx, await zip.generateAsync({type: "nodebuffer", compression: "DEFLATE"}));
  const photos = await sourcePhotos(docx);
  assert.equal(photos.length, 2);
  assert.equal(photos[0].dataUrl, data);
  zip.file("word/media/huge.png", Buffer.alloc(1_500_001));
  await writeFile(docx, await zip.generateAsync({type: "nodebuffer", compression: "DEFLATE"}));
  await assert.rejects(sourcePhotos(docx), /图片过大/);
  zip.file("word/media/drawing.wmf", "invalid");
  await writeFile(docx, await zip.generateAsync({type: "nodebuffer", compression: "DEFLATE"}));
  await assert.rejects(sourcePhotos(docx), /格式不支持/);
});

test("同步官网资料失败时回滚整份简历，不遗留文件或投递记录", async t => {
  const {home, workspace, composer, store} = await fixture(t);
  const original = store.put.bind(store);
  t.mock.method(store, "put", (kind: string, row: {id: string}) => {
    if (kind === "resume-profile") throw new Error("模拟写入失败");
    return original(kind, row);
  });
  await assert.rejects(composer.create(draft()), /模拟写入失败/);
  assert.deepEqual(workspace.listResumes(), []);
  assert.deepEqual(store.list("resume-composition"), []);
  assert.equal((await readdir(home)).some(file => file.endsWith(".pdf")), false);
  assert.deepEqual(workspace.history(), []);
});
