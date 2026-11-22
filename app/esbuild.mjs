// Builds the app (Electron). With no flag:
// - dist/main.js, the main process (Node, CommonJS, electron external), and dist/preload.js, the pages' preload (one
//   CommonJS file, electron external: a sandboxed preload can require nothing else);
// - dist/core/: Talpy Den's core as a process (talpy-den-core.js, core/src/service/main.ts), the Python backend in
//   code/ (package/contents/code/*.py, never a __pycache__) and statusline-snippet.sh beside it (main.ts reads it at
//   path.join(codeDir, "..", "statusline-snippet.sh")): what the app runs in-process and what its core unit runs;
// - dist/ui/: the pages' files, served at talpy://ui/ (pages.ts): VS Code's bundles of the dashboard and Talpy Chat,
//   byte for byte (vscode/esbuild.mjs --webview --production, into out/vscode-ui: vscode/dist stays VS Code's own;
//   the pets are bundled into webview.js), their styles,
//   VS Code's theme as its webviews get it (vscode/webview/theme.css) and the app's pages (pages/*.html);
// - dist/tray/: the tray's icons, as build/trayIcons.mjs drew them (build/tray, made anew: an icon gone from there
//   doesn't stay).
// All three bundles are of one build (core/src/protocol/version.ts's BUILD, which the hello compares): buildId("..")
// (core/build/buildId.mjs), so the app and its core always match.
//
// --tests bundles test/*.test.ts into out/test for `node --test`, electron replaced by test/electron-stub.ts, except
// smoke.test.ts, which drives real Electron (electron and playwright-core stay external: require("electron") is then
// the npm module that gives the binary's path); and, for session.test.ts, a core of another build
// (out/test/other-core/talpy-den-core.js), which refuses the app.
import * as esbuild from "esbuild";
import { spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, readdirSync, rmSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { buildId } from "../core/build/buildId.mjs";

// Paths below hold from any cwd
process.chdir(fileURLToPath(new URL(".", import.meta.url)));

const tests = process.argv.includes("--tests");
const define = { TALPY_DEN_BUILD: JSON.stringify(buildId("..")) };

const node = {
  absWorkingDir: process.cwd(),   // (esbuild reads the cwd when it loads, before the chdir above)
  bundle: true,
  logLevel: "warning",
  legalComments: "none",
  sourcemap: false,
  platform: "node",
  format: "cjs",
  target: "node22",
  define,
};

// The Python backend in folder/code, made anew (a script removed from the backend doesn't stay)
function backend(folder) {
  const code = join(folder, "code");
  rmSync(code, { recursive: true, force: true });
  mkdirSync(code, { recursive: true });
  const from = join("..", "package", "contents", "code");
  for (const entry of readdirSync(from, { withFileTypes: true })) {
    if (entry.isFile() && entry.name.endsWith(".py")) copyFileSync(join(from, entry.name), join(code, entry.name));
  }
}

if (!tests) {
  await Promise.all([
    esbuild.build({ ...node, entryPoints: { main: "src/main/main.ts" }, outdir: "dist", external: ["electron"] }),
    esbuild.build({ ...node, entryPoints: { preload: "src/preload/preload.ts" }, outdir: "dist", platform: "browser", target: "chrome140", external: ["electron"] }),
    esbuild.build({ ...node, entryPoints: { "talpy-den-core": "../core/src/service/main.ts" }, outdir: "dist/core" }),
  ]);
  backend("dist/core");
  copyFileSync(join("..", "statusline-snippet.sh"), join("dist", "core", "statusline-snippet.sh"));
  // VS Code's pages, built as its package builds them, in a folder of the app's
  const built = resolve("out", "vscode-ui");
  rmSync(built, { recursive: true, force: true });
  const vscode = spawnSync(process.execPath, [join("..", "vscode", "esbuild.mjs"), "--webview", "--production", "--outdir", built], { stdio: "inherit" });
  if (vscode.status !== 0) process.exit(vscode.status ?? 1);
  rmSync("dist/ui", { recursive: true, force: true });
  mkdirSync("dist/ui", { recursive: true });
  for (const name of ["webview.js", "chat.js", "webview-style.css"]) copyFileSync(join(built, name), join("dist", "ui", name));
  copyFileSync(join("..", "vscode", "webview", "theme.css"), join("dist", "ui", "theme.css"));
  for (const name of readdirSync("pages").filter((f) => f.endsWith(".html"))) copyFileSync(join("pages", name), join("dist", "ui", name));
  rmSync("dist/tray", { recursive: true, force: true });
  mkdirSync("dist/tray", { recursive: true });
  for (const name of readdirSync(join("build", "tray")).filter((f) => f.endsWith(".png"))) copyFileSync(join("build", "tray", name), join("dist", "tray", name));
}

if (tests) {
  // The tests build starts clean: a moved or deleted test's old bundle would keep running.
  rmSync("out/test", { recursive: true, force: true });
  const files = readdirSync("test").filter((f) => f.endsWith(".test.ts"));
  const entry = (f) => ({ in: `test/${f}`, out: f.replace(/\.ts$/, "") });
  await Promise.all([
    esbuild.build({ ...node, entryPoints: files.filter((f) => f !== "smoke.test.ts").map(entry), outdir: "out/test", alias: { electron: "./test/electron-stub.ts" } }),
    esbuild.build({ ...node, entryPoints: files.filter((f) => f === "smoke.test.ts").map(entry), outdir: "out/test", external: ["electron", "playwright-core"] }),
    esbuild.build({ ...node, define: { TALPY_DEN_BUILD: JSON.stringify("another build") }, entryPoints: { "talpy-den-core": "../core/src/service/main.ts" }, outdir: "out/test/other-core" }),
  ]);
}
