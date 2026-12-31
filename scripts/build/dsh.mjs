import { build } from "esbuild";
import { readFile, readdir } from "node:fs/promises";
const portrait = await readFile("plugin/branding/ds-chan.webp");
const inter = await readFile("plugin/resume-templates/InterVariable-latin.woff2");
const samples = Object.fromEntries(await Promise.all(
  (await readdir("plugin/resume-templates")).filter(name => name.endsWith(".webp")).sort().map(async name =>
    [name, "data:image/webp;base64," + (await readFile("plugin/resume-templates/" + name)).toString("base64")]),
));
const { version } = JSON.parse(await readFile("package.json", "utf8"));
await build({
  entryPoints: ["src/adapters/dsh/client.tsx"],
  outfile: "dist/adapters/dsh/client.js",
  bundle: true,
  platform: "browser",
  format: "cjs",
  jsx: "automatic",
  external: ["react", "react/jsx-runtime"],
  define: {
    __RESUME_SAMPLES__: JSON.stringify(samples),
    __RESUME_GRILL_VERSION__: JSON.stringify(version),
    __DS_CHAN__: JSON.stringify(`data:image/webp;base64,${portrait.toString("base64")}`),
    __NATIVE_CSS__: JSON.stringify(await readFile("src/adapters/dsh/workbench/native.css", "utf8")),
    __COMPOSER_CSS__: JSON.stringify((await readFile("src/adapters/dsh/composer/composer.css", "utf8"))
      .replace("__INTER_WOFF2__", inter.toString("base64"))),
    "process.env.NODE_ENV": '"production"',
  },
  banner: {
    js: 'window.__ModuleLoader__.load({id:"resume-grill-agent",factory:(require)=>{var module={exports:{}};var exports=module.exports;',
  },
  footer: { js: "return module.exports;}});" },
});
