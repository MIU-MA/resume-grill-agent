# 来源与许可

- 新建简历表单、照片处理、模板选择、预览导航、`src/infrastructure/resume-pdf/` 的排版和 `plugin/resume-templates/` 的样张源自 [Resume Grill 8dfe177](https://github.com/MIU-MA/resume-grill/tree/8dfe1774b4f181db1fc77e0f87cd5dfb056bbf4e)，已适配原生 DSH 工作台与本机 Node 渲染。Copyright (c) 2026 Resume Grill contributors，MIT 许可见 LICENSE。
- 模板界面使用原项目的 Inter Latin 字体，许可见 `plugin/resume-templates/Inter-OFL.txt`。
- 模板界面的勾选、关闭和缩放等图标沿用 Lucide 的 SVG 路径，许可见 `plugin/resume-templates/Lucide-LICENSE.txt`。

- `src/domain/` 及 `src/infrastructure/careers/` 的招聘页面提取、链接规范化、来源目录与相关类型提取自 [Resume Grill](https://github.com/MIU-MA/resume-grill) 主分支提交 `04f723285a5fe87395d03b9636cb47ce1e3c3396`，调整 Node ESM 导入路径与格式，并裁剪无关协议字段。保留原 MIT 许可及版权声明，见 LICENSE。
- `src/infrastructure/boss-executor/` 的 BOSS 页面读取、批次回执与 ego 适配复用 Resume Grill 的 MIT 实现，并在本仓库增加独立执行入口及 Edge／Chrome 适配。保留原版权声明，见 LICENSE。
- `assets/NotoSansSC-Regular.ttf` 来自原项目使用的 Noto Sans SC 字体，许可见 `assets/OFL.txt`。仅用于生成中文 PDF。
- `src/infrastructure/documents.ts` 的独立 TrueType 子集处理参考原项目 `src/features/resume/lib/resume-pdf-font.ts`，避免中文子集缺字；仍保留原 MIT 版权声明。
- 依赖许可由各 npm 包附带。此仓库未复制原项目的数据库、用户文件、账号配置或未提交的 Go 实验代码。
