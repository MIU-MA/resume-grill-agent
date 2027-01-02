import { createCanvas } from "@napi-rs/canvas";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { join } from "node:path";

const button = (scope, name) => scope.getByRole("button", { name, exact: true });
const field = (scope, name) => scope.getByLabel(name, { exact: true });

function samplePhoto() {
  const canvas = createCanvas(240, 320);
  const drawing = canvas.getContext("2d");
  drawing.fillStyle = "#d8e8f3";
  drawing.fillRect(0, 0, 240, 320);
  drawing.fillStyle = "#567994";
  for (const [y, radius] of [[114, 61], [310, 114]]) {
    drawing.beginPath();
    drawing.arc(120, y, radius, 0, Math.PI * 2);
    drawing.fill();
  }
  return { name: "示例.png", mimeType: "image/png", buffer: canvas.toBuffer("image/png") };
}

async function checkTemplates(picker) {
  const options = picker.locator("[data-template]");
  await options.first().waitFor();
  assert.equal(await options.count(), 8);
  const cropped = await options.evaluateAll(async items => {
    const problems = [];
    for (const item of items) {
      const image = item.querySelector("img");
      await image.decode();
      const bounds = item.getBoundingClientRect();
      const label = item.querySelector("small").getBoundingClientRect();
      if (label.bottom > bounds.bottom + 1 || label.right > bounds.right + 1 ||
          image.getBoundingClientRect().bottom > bounds.bottom + 1) problems.push(item.dataset.template);
    }
    return problems;
  });
  assert.deepEqual(cropped, [], "模板缩略图和文字必须完整放进各自的卡片");
}

export async function verifyResumeComposer({page, full, store, workspace, output}) {
  const count = store.list("resume").length;
  const sent = workspace.history().length;
  const proposals = store.list("proposal").length;
  const form = page.getByRole("dialog", {name: "新建简历", exact: true});
  const picker = page.getByRole("dialog", {name: "选择简历模板", exact: true});
  await button(full, "简历库").click();
  await full.locator(".rg-refresh:enabled").waitFor();
  if (await button(full, "返回清单").isVisible()) await button(full, "返回清单").click();
  await button(full, "新建简历").click();
  await field(form, "姓名").waitFor();
  if (await button(form, "从空白开始").isVisible()) await button(form, "从空白开始").click();
  await page.evaluate(() => document.fonts.ready);
  await form.screenshot({path: join(output, "dsh-create-resume.png")});
  await button(form, "更换简历模板").click();
  await checkTemplates(picker);
  for (const option of await picker.locator("[data-template]").all()) {
    await option.click();
    const alt = (await option.getAttribute("aria-label")).slice(2) + "完整样张";
    await picker.getByRole("img", {name: alt, exact: true}).evaluate(img => img.decode());
  }
  await page.keyboard.press("Escape");
  await picker.waitFor({state: "hidden"});
  await form.getByText("经典居中", {exact: true}).waitFor();
  await field(form, "姓名").fill("林晓");
  await button(form, "生成简历").click();
  await form.getByText("请至少补充一段经历、技能或简介。").waitFor();
  await field(form, "手机号").fill("13800000000");
  await field(form, "邮箱").fill("lin@example.com");
  await field(form, "所在城市").fill("上海");
  await field(form, "GitHub").fill("https://github.com/example");
  await field(form, "作品集").fill("https://portfolio.example.com");
  await field(form, "上传简历照片").setInputFiles(samplePhoto());
  await field(form, "照片位置").selectOption("left");
  const positions = await Promise.all([
    form.getByRole("img", {name: "简历照片", exact: true}), field(form, "照片位置"), button(form, "移除照片"),
  ].map(async el => {
    const box = await el.boundingBox();
    return box.y + box.height / 2;
  }));
  assert.ok(Math.max(...positions) - Math.min(...positions) < 1, "宽屏照片、位置和移除操作应对齐在同一行");
  await button(form, "添加一段经历").click();
  await field(form, "类型").selectOption("education");
  await field(form, "学校 / 公司 / 项目名称").fill("示例大学");
  await field(form, "专业 / 职位 / 项目角色").fill("软件工程 · 本科");
  await field(form, "开始时间（YYYY-MM）").fill("2022-09");
  await field(form, "结束时间（YYYY-MM 或至今）").fill("2026-06");
  await field(form, "经历内容").fill("主修数据结构、计算机网络和数据库系统。");
  await form.locator(".rg-compose-body").evaluate(el => { el.scrollTop = 0; });
  await form.screenshot({path: join(output, "dsh-create-experience.png")});
  await form.locator("summary").first().click();
  await button(form, "添加一段经历").click();
  const project = form.locator("details[open]").last();
  await field(project, "类型").selectOption("project");
  await field(project, "学校 / 公司 / 项目名称").fill("在线协作笔记");
  await field(project, "专业 / 职位 / 项目角色").fill("前端开发");
  await field(project, "开始时间（YYYY-MM）").fill("2025-03");
  await field(project, "结束时间（YYYY-MM 或至今）").fill("2025-06");
  await field(project, "经历内容").fill("- 使用 React 和 TypeScript 实现多人协作编辑。\n- 为编辑器补充键盘操作与冲突恢复测试。");
  await field(form, "个人简介").fill("软件工程专业，关注前端交互与可访问性。");
  await field(form, "专业技能").fill("TypeScript、React、CSS、Playwright");
  await field(form, "其他内容（证书、奖项等）").fill("大学英语六级");
  await button(form, "更换简历模板").click();
  await button(picker, "预览侧栏标题模板").click();
  await button(picker, "预览中文 Typst模板").click();
  const image = picker.getByRole("img", {name:"简历 PDF 第 1 页"});
  await image.evaluate(img => img.decode(), undefined, {timeout: 30000});
  const sizes = [{width: 568, height: 320}, {width: 320, height: 320}, {width: 390, height: 844}, page.viewportSize()];
  for (const size of sizes) {
    await page.setViewportSize(size);
    const visible = await picker.getByLabel("简历预览画布").evaluate(canvas => {
      const box = canvas.getBoundingClientRect();
      return box.height >= 80 && canvas.contains(document.elementFromPoint(
        box.x + box.width / 2, box.y + box.height / 2,
      ));
    });
    assert.ok(visible, `${size.width}×${size.height} 下模板列表和底栏不能遮挡简历预览`);
    await button(picker, "放大简历预览").click({timeout: 5000});
    await picker.getByText("110%", {exact: true}).waitFor();
    await button(picker, "适应宽度").click({timeout: 5000});
    await picker.getByText("100%", {exact: true}).waitFor();
  }
  await picker.screenshot({path: join(output, "dsh-template-preview.png")});
  assert.equal(store.list("resume").length, count, "预览不应创建简历");
  await button(picker, "使用中文 Typst模板").click();
  await button(form, "生成简历").click();
  await form.waitFor({state: "hidden"});
  await full.getByRole("region", {name:"简历查看与编辑", exact:true}).waitFor();
  const created = store.list("resume").find(r => r.name === "林晓-简历.pdf");
  assert.ok(created && !created.jobId && !created.parentId);
  assert.equal(createHash("sha256").update(await readFile(created.pdf)).digest("hex"), created.pdfHash);
  const draft = store.get("resume-composition", created.compositionId);
  assert.equal(draft.photo.position, "left");
  assert.equal(draft.template, "typst");
  assert.equal(store.list("resume-profile").find(p => p.resumeId === created.id).data.experiences.length, 2);
  await button(full, "新建简历").click();
  await field(form, "姓名").waitFor();
  assert.equal(await field(form, "姓名").inputValue(), "林晓");
  assert.equal(await field(form, "个人简介").inputValue(), "软件工程专业，关注前端交互与可访问性。");
  assert.equal(await field(form, "照片位置").inputValue(), "left");
  await form.getByText("中文 Typst", {exact: true}).waitFor();
  assert.equal(await form.locator(".rg-compose-experience").count(), 2);
  await form.getByText("对照当前简历原文").click();
  assert.equal(await form.locator("pre").innerText(), created.text);
  await button(form, "移除照片").click();
  await button(form, "取消").click();
  assert.equal(store.list("resume").length, count + 1, "取消不应重复生成");
  assert.equal(workspace.history().length, sent);
  assert.equal(store.list("proposal").length, proposals, "本机排版不能发起模型审查");
}
