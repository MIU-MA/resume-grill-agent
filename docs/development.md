# 开发约定

项目采用单包分层结构。先确定代码的职责，再在对应层里找功能目录。DSH、MCP、CLI 和面板共用同一套业务流程。

```text
src/
  core/                 Workspace、求职任务与共用操作
  domain/               简历与岗位匹配的纯规则
  infrastructure/       SQLite、文档、SMTP、招聘页读取
  adapters/
    dsh/                原生插件、侧栏、邮箱设置与对话卡片
    mcp/                MCP 协议入口
    cli/                命令行入口
    panel/              可选面板的 HTTP 与 React 界面
  shared/               跨入口复用的组件、展示和路径工具
plugin/                 DSH 清单、图标、语言资源
scripts/
  build/                编译与前端打包
  release/              生成并检查安装包
  verify/               目录与分层检查、浏览器和 DSH 集成验证
tests/                  按源码层和 scripts 归组
docs/                  安装与开发文档
examples/              演示与 MCP 配置
skills/                供其他宿主加载的求职说明
assets/                字体及许可
```

## 改功能时从哪里找

| 需求 | 界面与宿主 | 流程与状态 | 纯规则 |
| --- | --- | --- | --- |
| 调整 BOSS 筛选与投递 | `adapters/dsh/boss/` | `core/boss/` | `domain/boss/` |
| 简历导入、分析与编写 | `adapters/dsh/resume/`、`composer/` | `core/resume/` | `domain/resume/` |
| 官网职位、投递与跟进 | `adapters/dsh/jobs/`、`applications/` | `core/careers.ts`、`core/application-followups.ts` | `domain/job-search.ts`、`domain/application-mail.ts` |

DSH 根目录仅保留公开入口 `host.ts` 和 `client.tsx`。页面导航和总览放 `workbench/`，宿主命令与卡片数据放 `bridge/`，配置放 `settings/`。单个功能使用的组件和辅助函数放在一起。多个 DSH 页面使用的组件放 `adapters/dsh/ui/`，其他入口也需要时再移到 `shared/ui/`。

## 文件命名

- 目录、普通模块、脚本和样式用小写短横线命名，如 `auto-prepare.ts`、`use-edit-draft.ts`。目录已经表达功能时，文件名写具体职责，如 `core/boss/session.ts` 和 `domain/boss/contracts.ts`。
- React 组件文件用 PascalCase，如 `BossTaskPanel.tsx`。保留 DSH 的 `client.tsx` 和面板的 `main.tsx` 入口。
- 测试按 `tests/<层>/<场景>.test.ts` 命名，如 `tests/domain/boss-fit.test.ts`。脚本的测试放 `tests/scripts/`。
- 源码相对导入使用编译后的扩展名，如 `./session.js`。路径大小写必须与磁盘一致。移动文件时同步检查构建脚本、动态加载、安装包清单和文档链接。

## 依赖边界

- `domain/` 只引用本层源码与纯计算、校验库。流程放 `core/`，文件、网络和邮件实现放 `infrastructure/`。后者与 `shared/` 只能通过类型引用 `core/`。
- 适配器处理协议、界面和用户动作。只有 CLI 负责组装其他入口。浏览器组件及其运行时依赖不能加载 Node 内置模块、`core/` 或 `infrastructure/`。只需要类型时使用 `import type`。
- BOSS 内置执行器位于 `infrastructure/boss-executor/`，构建时随插件打包。DSH 在人工连接时启动 ego 任务空间或 Edge／Chrome 专用实例。Edge／Chrome 通过子进程管道通信。任务、冻结附件和批次在 `core/boss/`，模型工具没有发送确认权限。
- `core/operations/` 按基础能力、邮件、官网填写、BOSS 提供工具与查询数据，由 `core/operations.ts` 统一组装。DSH 从 Profile 配置确定当前可用能力，并在人工命令和界面上使用同一选择。历史卡片恢复也经过命令校验。
- `plugin/` 不放业务源码；新增构建资源时同步更新清单和打包检查。
- `scripts/verify/` 的临时服务、固定模型响应和演示资料不能进入正式插件。
- 资料只写入指定数据目录；`dist/`、`artifacts/`、`.resume-agent/` 不进 Git。

## 常用命令

```bash
npm ci
npm run lint:arch
npm run check
npm test
npm run package:plugin
```

`npm run lint:arch` 检查 `src/`、`scripts/`、`tests/` 的命名和目录，以及源码的相对导入和分层依赖。Windows 和 Linux CI 都运行这项检查。变更约定时同步修改 [检查规则](../scripts/verify/architecture.mjs) 和 [测试](../tests/scripts/architecture.test.ts)。

`npm test` 先构建再运行全部递归测试。构建会检查并清理项目内的 `dist/`，避免迁移目录后的旧入口混入插件包。打包检查入口、前端、字体及数据排除规则，只将预构建运行文件写入 `artifacts/*.tgz`，不发布、不上传。

浏览器检查：`npm run verify:panel`；原生检查：设置 `DSH_COMMAND` 后 `npm run verify:dsh`。原生脚本可用 `RESUME_PLUGIN_SPEC` 指向预构建包。设置 `RESUME_VERIFY_BOSS_PREVIEW=1` 可用本地演示任务检查 BOSS 列表和附件预览，无需访问 BOSS。验证关闭真实发信，使用固定本地模型响应；Windows／Edge 专用脚本不作为所有系统的默认测试。

修改服务后运行类型检查、测试和构建；涉及入口或资源路径时还要验证安装包。SMTP 测试使用替代函数，不能复用历史单次授权发送新邮件。

构建后运行 `npm run verify:boss`，检查内置执行器的随包运行时、未连接状态与读写边界。完整队列边界由默认测试中的隔离执行器夹具覆盖。
