# Resume Grill 静态展示页

直接用浏览器打开 `website/index.html`。页面只依赖同目录的 `styles.css`、`app.js` 和 `assets/`，不需要启动 DSH、面板或构建服务。静态托管时发布整个 `website/` 目录。

## 核对展示内容

- 页面展示的是 DSH 原生插件。独立网页版使用单独链接，MCP 与本机面板有各自的接入说明。
- 截图来自在隔离的 DSH Web Profile 中安装的 [v0.4.20 源码版本](https://github.com/MIU-MA/resume-grill-agent/tree/5057df66636eb5784d54a723e378812d0d02a144)。简历、联系人、岗位、跟进和模型回复均为演示数据，未联系招聘方。更新截图时请使用空白测试目录和虚构资料。
- 按 [工作台入口](../src/adapters/dsh/workbench.tsx) 和 [求职总览](../src/adapters/dsh/WorkspaceOverview.tsx) 核对六个默认页签和五项统计。停用模块会改变入口和统计项。核对 [BOSS](../docs/boss.md)、[DSH](../docs/dsh.md) 和 [MCP](../docs/mcp.md) 的操作说明及授权要求。
- `assets/screenshots/` 包括首屏局部截图、六张工作台全图和十张操作细节图。替换时同步核对图片尺寸、替代文字、图注和放大链接。细节图的 `data-width`、`data-height` 使用原图像素尺寸。
- 核对 [GitHub Releases](https://github.com/MIU-MA/resume-grill-agent/releases/latest) 和页面截图的版本。当前列出的 v0.4.18 发布包使用正文粘贴表单，v0.4.20 提供分项编辑与八套模板。发布新版后同步更新下载旁的说明、DSH 安装步骤、示例包名和源码链接。

## 离线回归检查

在仓库根目录安装项目依赖后，可在已获授权的环境中运行 `node scripts/verify/website.mjs`。它使用本机 Chromium 打开静态文件，检查版本、页签、图片、窄屏布局、键盘导航、主题、复制和禁用脚本的回退行为。测试模拟剪贴板，不启动 DSH 或访问外站。

使用本机 Edge 时可在 PowerShell 中运行

```powershell
$env:RESUME_TEST_BROWSER = "msedge"
node scripts/verify/website.mjs
```

在完成 [DSH 实机验证准备](../docs/dsh.md) 并获授权后，`npm run verify:dsh` 还会用隔离环境中实际渲染的工作台，对照展示页的页签顺序和首图统计说明。
