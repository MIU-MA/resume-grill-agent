import { readdir, readFile } from "node:fs/promises";
import { relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { checkImports, layoutIssue } from "./architecture.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));

async function walk(dir) {
  const entries = await readdir(dir, { withFileTypes: true });
  const files = [];
  for (const entry of entries) {
    const full = resolve(dir, entry.name);
    if (entry.isDirectory()) files.push(...(await walk(full)));
    else if (/\.(?:[mc]?[jt]s|tsx|css)$/.test(entry.name)) files.push(full);
  }
  return files;
}

function isTypeOnlyImport(node) {
  if (ts.isImportDeclaration(node)) {
    const clause = node.importClause;
    if (!clause) return false;
    if (clause.isTypeOnly) return true;
    if (
      !clause.name &&
      clause.namedBindings &&
      ts.isNamedImports(clause.namedBindings) &&
      clause.namedBindings.elements.length > 0 &&
      clause.namedBindings.elements.every((el) => el.isTypeOnly)
    ) {
      return true;
    }
    return false;
  }
  if (ts.isExportDeclaration(node)) {
    const names = node.exportClause;
    return node.isTypeOnly || Boolean(
      names && ts.isNamedExports(names) && names.elements.length &&
      names.elements.every((el) => el.isTypeOnly)
    );
  }
  return false;
}

function extractSpecifiers(filePath, content) {
  const source = ts.createSourceFile(filePath, content, ts.ScriptTarget.Latest);
  const specs = [];
  const visit = (node) => {
    if (
      (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) &&
      node.moduleSpecifier &&
      ts.isStringLiteral(node.moduleSpecifier)
    ) {
      specs.push({
        spec: node.moduleSpecifier.text,
        typeOnly: isTypeOnlyImport(node),
      });
    } else if (
      ts.isCallExpression(node) &&
      node.expression.kind === ts.SyntaxKind.ImportKeyword &&
      node.arguments.length >= 1 &&
      ts.isStringLiteral(node.arguments[0])
    ) {
      specs.push({ spec: node.arguments[0].text, typeOnly: false });
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return specs;
}

const violations = [];
const modules = new Map();
const files = (await Promise.all(
  ["src", "scripts", "tests"].map((dir) => walk(resolve(root, dir))),
)).flat();
for (const file of files) {
  const path = relative(root, file).replaceAll("\\", "/");
  const issue = layoutIssue(path);
  if (issue) violations.push(`${path} (${issue})`);
  if (path.startsWith("src/")) {
    const imports = path.endsWith(".css") ? [] : extractSpecifiers(file, await readFile(file, "utf8"));
    modules.set(path, imports);
  }
}
violations.push(...checkImports(modules));
if (violations.length) {
  console.error("目录、命名与依赖检查失败");
  for (const item of violations) console.error("  - " + item);
  process.exit(1);
}
console.log(`目录、命名与依赖检查通过，共 ${files.length} 个文件，其中源码 ${modules.size} 个。`);
