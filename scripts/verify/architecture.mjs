import { isBuiltin } from "node:module";
import { posix } from "node:path";

const kebab = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/;
const layers = new Set(["core", "domain", "infrastructure", "adapters", "shared"]);
const dshEntries = new Set(["host.ts", "client.tsx"]);
const jsxEntries = new Set(["src/adapters/dsh/client.tsx", "src/adapters/panel/ui/main.tsx"]);

// Paths passed to these rules always use repository-relative forward slashes.
export function layoutIssue(path) {
  const parts = path.split("/");
  const file = parts.pop();
  const [root, layer] = parts;
  if (!parts.every((name) => kebab.test(name))) return "目录名使用 kebab-case";
  if (root !== "tests" && /\.(test|spec)\./.test(file)) return "测试放在 tests/ 下，避免混入插件构建";
  if (root === "src") {
    if (!layers.has(layer)) return "源码放入 domain、core、infrastructure、adapters 或 shared";
    if (parts.join("/") === "src/adapters/dsh" && !dshEntries.has(file))
      return "DSH 根目录只留 host.ts 和 client.tsx，其余文件按功能归组";
    if (parts.length === 2 && /^(core|domain)$/.test(layer) && /^(boss|resume)[.-]/.test(file))
      return "BOSS 和简历模块分别放入当前层的 boss/ 或 resume/ 目录";
  }
  if (root === "tests") {
    if (!layers.has(layer) && layer !== "scripts") return "测试按源码层或 scripts 归组";
    if (!file.endsWith(".test.ts")) return "测试文件以 .test.ts 结尾，确保 npm test 能发现";
  }
  if (file.endsWith(".tsx")) {
    if (!jsxEntries.has(path) && !/^[A-Z][a-zA-Z0-9]*\.tsx$/.test(file))
      return "React 组件文件名使用 PascalCase";
  } else if (!kebab.test(file.replace(/(?:\.(?:test|d))?\.[^.]+$/, ""))) {
    return "模块、脚本和样式文件名使用 kebab-case";
  }
}

const ioPackages = ["sqlite", "nodemailer", "playwright-core", "pdf-lib", "pdfjs-dist", "mammoth", "@napi-rs/canvas"];

function importIssue(file, target, spec, typeOnly, browser) {
  const [, layer, adapter] = file.split("/");
  const [, dependency, otherAdapter] = target?.split("/") ?? [];
  if (layer === "domain") {
    if (target && dependency !== "domain") return "domain 只引用本层源码";
    if (isBuiltin(spec) || ioPackages.some((name) => spec === name || spec.startsWith(name + "/")))
      return "domain 禁止导入 Node 内置模块或 I/O 库";
  }
  if (dependency === "adapters") {
    if (layer !== "adapters") return `${layer} 禁止反向依赖 adapters`;
    const cliServer = adapter === "cli" && ["mcp", "panel"].includes(otherAdapter);
    if (adapter !== otherAdapter && !cliServer) return "跨适配器复用请提取至共享层";
  }
  if (!typeOnly) {
    if (["shared", "infrastructure"].includes(layer) && dependency === "core")
      return "shared 和 infrastructure 只能引用 core 的类型";
    if (browser && (isBuiltin(spec) || dependency === "core" || dependency === "infrastructure"))
      return "浏览器运行时代码禁止导入 Node 内置模块或服务端实现";
  }
}

export function checkImports(modules) {
  const issues = [];
  // NodeNext imports use the emitted .js names. Match case even on Windows.
  const sources = new Map([...modules.keys()].map((file) => [
    file.replace(/\.tsx?$/, ".js").replace(/\.([mc])ts$/, ".$1js"), file,
  ]));
  const edges = new Map();
  const browser = new Set();
  for (const [file, imports] of modules) {
    if (file.endsWith(".tsx") || file.startsWith("src/adapters/panel/ui/") || file.startsWith("src/shared/ui/"))
      browser.add(file);
    edges.set(file, imports.map(({ spec, typeOnly }) => {
      const relative = spec.startsWith(".");
      const target = relative ? sources.get(posix.join(posix.dirname(file), spec)) : undefined;
      if (relative && !target) issues.push(`${file} -> ${spec} (请检查路径及大小写)`);
      return { spec, typeOnly, target };
    }));
  }
  // Follow runtime imports through .ts helpers, including cycles. Type imports stop here.
  for (const file of browser) {
    for (const { target, typeOnly } of edges.get(file)) {
      if (!typeOnly && target && !/^src\/(core|infrastructure)\//.test(target)) browser.add(target);
    }
  }
  for (const [file, imports] of edges) {
    for (const { spec, typeOnly, target } of imports) {
      const issue = importIssue(file, target, spec, typeOnly, browser.has(file));
      if (issue) issues.push(`${file} -> ${spec} (${issue})`);
    }
  }
  return issues;
}
