// Builds the app (Electron). With no flag:
// - dist/main.js, the main process (Node, CommonJS, electron external), and dist/preload.js, the pages' preload (one
//   CommonJS file, electron external: a sandboxed preload can require nothing else); the other coding agents' code
//   beside main.js and the core's (main-agents.js, talpy-den-core-agents.js), each loaded when an agent is first used
//   (core/build/agentsSplit.mjs);
// - dist/core/: Talpy Den's core as a process (talpy-den-core.js, core/src/service/main.ts), the Python backend in
//   code/ (package/contents/code/*.py, never a __pycache__), Talpy's poses for the desktop notifications in pets/
//   (package/contents/pets/notify-*.svg) and statusline-snippet.sh beside it (main.ts reads it at
//   path.join(codeDir, "..", "statusline-snippet.sh")): what the app runs in-process and what its core unit runs;
// - dist/ui/: the pages' files, served at talpy://ui/ (pages.ts): VS Code's bundles of the dashboard and Talpy Chat,
//   byte for byte (vscode/esbuild.mjs --webview --production, into out/vscode-ui: vscode/dist stays VS Code's own;
//   the pets are bundled into webview.js), their styles,
//   VS Code's theme as its webviews get it (vscode/webview/theme.css) and the app's pages (pages/*.html);
// - dist/tray/: the tray's icons, as build/trayIcons.mjs drew them (build/tray, made anew: an icon gone from there
//   doesn't stay);
// - the rpm's files that aren't committed (electron-builder.yml takes them; build/systemd, build/icons and build/doc
//   are git-ignored), written by every build, so the tests read what the rpm gets: build/systemd/, the core's units from
//   core/systemd (the socket unit as it is; the service's ExecStart naming the app's Electron and its
//   core, /opt/talpy-den/talpy-den and /opt/talpy-den/resources/core, and Environment=ELECTRON_RUN_AS_NODE=1 under
//   [Service]: test/rpm.test.ts checks nothing else differs), and build/icons/256x256.png, VS Code's icon
//   (vscode/media/icon.png), with its smaller sizes (build/hicolor/<n>x<n>.png, committed: rsvg-convert -w <n> -h <n>
//   ../vscode/media/icon.svg -o build/hicolor/<n>x<n>.png, made again when the icon changes), which electron-builder
//   installs in hicolor as talpy-den.png, each in its size's folder (notification servers and panels take the size
//   nearest theirs); and build/doc/copyright, the deb's /usr/share/doc/talpy-den/copyright (Debian's machine-readable
//   format, from LICENSE); and build/metainfo/, the AppStream file GNOME Software and Discover read
//   (/usr/share/metainfo/org.wzaielamri.talpyden.app.metainfo.xml), build/metainfo.xml with CHANGELOG.md's latest
//   releases (each one's Highlights as its notes) and the screenshots of this version's tag (main before it's released);
// - dist/licenses/: Talpy Den's LICENSE, and THIRD-PARTY-NOTICES.txt (tools/notices.mjs), each package bundled into
//   the app's files (its main process, preload and core, and VS Code's page bundles: an esbuild pass over their entries
//   as vscode/esbuild.mjs builds them, for its metafile) with its version, licence and licence text (and NOTICE) from
//   its node_modules folder, and the ACP agent registry's snapshot; a package with no licence file there stops the
//   build (electron-builder.yml: resources/licenses).
// --production (npm run rpm) also minifies the app's bundles (the pages' are VS Code's production ones either way).
// All three bundles are of one build (core/src/protocol/version.ts's BUILD, which the hello compares): buildId("..")
// (core/build/buildId.mjs), so the app and its core always match.
//
// --themes writes theme.css's palettes (vscode/webview/theme.css, between its markers), one for each of VS Code's own ten
// colour themes, from the VS Code installed here: it bundles build/themes.ts (with build/vscodeTheme.ts, which reads VS
// Code) into out/build and runs it on theme.css (docs/development.md says when).
//
// --tests bundles test/*.test.ts into out/test for `node --test`, electron replaced by test/electron-stub.ts, except
// the tests that drive real Electron, listed once in ELECTRON_TESTS (electron and playwright-core stay external:
// require("electron") is then the npm module that gives the binary's path, and Playwright isn't bundled); for
// session.test.ts, a core of another build (out/test/other-core/talpy-den-core.js), which refuses the app; the
// fake coding agent (core/test/support/fakeAcpAgent.ts, as out/test/fake-acp-agent.js), the test world's gemini
// command (test/support/world.ts); and a world its process leaves (test/support/worldLeft.ts, as
// out/test/world-left.js), for smoke.test.ts; and, for sealed.test.ts and pdf.test.ts, stand-ins that are hostile on purpose:
// in pdf.js's place in a PDF's worker (test/support/hostilePdf.ts, as out/test/hostile-worker.js) and in a sealed frame
// (test/support/hostileFrame.ts, as out/test/hostile-frame.js), both also with a seal that takes nothing away
// (unsealed-*.js), and a script with none (test/support/bare.ts, as out/test/bare.js).
import * as esbuild from "esbuild";
import { spawnSync } from "node:child_process";
import { chmodSync, copyFileSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { buildSplit } from "../core/build/agentsSplit.mjs";
import { buildCommit, buildId } from "../core/build/buildId.mjs";
import { writeNotices } from "../tools/notices.mjs";

// Paths below hold from any cwd
process.chdir(fileURLToPath(new URL(".", import.meta.url)));

// The tests that drive real Electron through Playwright (the app's smoke tests, the chat area's and its numbers'; the
// context menu's page; the tray's badge for a chat that finishes unseen; Hide This Computer; another agent's chat):
// every other test gets the Electron stub.
const ELECTRON_TESTS = ["smoke.test.ts", "area.test.ts", "budgets.test.ts", "contextMenu.test.ts", "newChat.test.ts", "chatPage.test.ts", "uiPages.test.ts", "trayBadge.test.ts", "thisComputer.test.ts",
                        "agents.test.ts", "sealed.test.ts", "pdf.test.ts"];
// (sealed/seal.ts with a seal that takes nothing away)
const NO_SEAL = { name: "no-seal", setup(build) {
  build.onLoad({ filter: /[\\/]sealed[\\/]seal\.ts$/ }, ({ path }) => ({ contents: readFileSync(path, "utf8").replace("export function seal(): void {", "$&\n  return;"), loader: "ts" }));
} };
const tests = process.argv.includes("--tests");
const themes = process.argv.includes("--themes");
const production = process.argv.includes("--production");
const define = { TALPY_DEN_BUILD: JSON.stringify(buildId("..")), TALPY_DEN_COMMIT: JSON.stringify(buildCommit("..")) };

const node = {
  absWorkingDir: process.cwd(),   // (esbuild reads the cwd when it loads, before the chdir above)
  bundle: true,
  logLevel: "warning",
  legalComments: "none",
  sourcemap: false,
  minify: production,
  platform: "node",
  format: "cjs",
  target: "node22",
  define,
};

// The Python backend in folder/code, and Talpy's poses for the desktop notifications in folder/pets
// (package/contents/pets/notify-*.svg: the core finds them beside its code, notify.ts poseIcon), each made anew (a
// script or a picture removed doesn't stay)
function backend(folder) {
  const code = join(folder, "code");
  rmSync(code, { recursive: true, force: true });
  mkdirSync(code, { recursive: true });
  const from = join("..", "package", "contents", "code");
  for (const entry of readdirSync(from, { withFileTypes: true })) {
    if (entry.isFile() && entry.name.endsWith(".py")) copyFileSync(join(from, entry.name), join(code, entry.name));
  }
  const pets = join(folder, "pets");
  rmSync(pets, { recursive: true, force: true });
  mkdirSync(pets, { recursive: true });
  const poses = join("..", "package", "contents", "pets");
  for (const name of readdirSync(poses).filter((f) => /^notify-[a-z]+\.svg$/.test(f))) copyFileSync(join(poses, name), join(pets, name));
}

// Where the rpm installs the app (electron-builder.yml: /opt/<productName>, its linux.executableName) and its core
// (extraResources: dist/core as resources/core)
const INSTALLED_ELECTRON = "/opt/talpy-den/talpy-den";
const INSTALLED_CORE = "/opt/talpy-den/resources/core";

// build/metainfo.xml filled in (see above): the 10 latest releases CHANGELOG.md has (## <version> (<date>)), newest
// first, each with its Highlights as plain text, and the screenshots of this version's tag once it's one of them
function metainfo() {
  const xml = (t) => t.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  // (Markdown to plain text: links' words, no **, * or `)
  const plain = (t) => t.replace(/\[([^\]]*)\]\([^)]*\)/g, "$1").replace(/\*\*|`/g, "").replace(/\*([^*]+)\*/g, "$1").trim();
  const releases = [];
  let notes = null;
  for (const line of readFileSync(join("..", "CHANGELOG.md"), "utf8").replace(/\r/g, "").split("\n")) {
    const heading = /^## (\d+\.\d+\.\d+) \((\d{4}-\d{2}-\d{2})\)$/.exec(line);
    if (heading) {
      if (releases.length === 10) break;
      releases.push({ version: heading[1], date: heading[2], notes: [] });
      notes = null;
    } else if (/^## /.test(line)) notes = null;
    else if (/^### /.test(line)) notes = line === "### Highlights" && releases.length ? releases[releases.length - 1].notes : null;
    else if (notes && /^- /.test(line)) notes.push(plain(line.slice(2)));
  }
  if (!releases.length) throw new Error("CHANGELOG.md: no release (## <version> (<date>))");
  const version = JSON.parse(readFileSync("package.json", "utf8")).version;
  const entries = releases.map((r) => [
    `    <release version="${r.version}" date="${r.date}">`,
    ...(r.notes.length ? ["      <description>", "        <ul>", ...r.notes.map((n) => `          <li>${xml(n)}</li>`), "        </ul>", "      </description>"] : []),
    `      <url type="details">https://github.com/wzaielamri/talpy-den/releases/tag/v${r.version}</url>`,
    "    </release>",
  ].join("\n"));
  const template = readFileSync(join("build", "metainfo.xml"), "utf8");
  if ((template.match(/^@RELEASES@$/gm) ?? []).length !== 1 || !template.includes("@REF@")) {
    throw new Error("build/metainfo.xml: no @RELEASES@ line, or no @REF@");
  }
  return template
    .replace(/^@RELEASES@$/m, () => entries.join("\n"))
    .replace(/@REF@/g, releases.some((r) => r.version === version) ? `v${version}` : "main");
}

// build/systemd and build/icons, made anew (see above), each file 0644 whatever the checkout's modes (fpm packs them
// as they are, and every user's manager reads the units)
function rpmFiles() {
  const write = (file, data) => {
    writeFileSync(file, data);
    chmodSync(file, 0o644);
  };
  const units = join("build", "systemd");
  rmSync(units, { recursive: true, force: true });
  mkdirSync(units, { recursive: true });
  const coreUnits = join("..", "core", "systemd");
  write(join(units, "talpy-den-core.socket"), readFileSync(join(coreUnits, "talpy-den-core.socket")));
  const template = readFileSync(join(coreUnits, "talpy-den-core.service"), "utf8");
  if ((template.match(/^ExecStart=.*@NODE@.*@CORE@.*$/gm) ?? []).length !== 1 || !/^\[Service\]$/m.test(template)) {
    throw new Error("core/systemd/talpy-den-core.service: no [Service] with one ExecStart naming @NODE@ and @CORE@");
  }
  // (the paths need no escaping in a unit: no space, %, $ or \)
  const service = template
    .replace(/^ExecStart=.*$/m, (line) => line.replace("@NODE@", INSTALLED_ELECTRON).replace("@CORE@", INSTALLED_CORE))
    .replace(/^\[Service\]$/m, "[Service]\nEnvironment=ELECTRON_RUN_AS_NODE=1");
  write(join(units, "talpy-den-core.service"), service);
  // the deb's /usr/share/doc/talpy-den/copyright (Debian's machine-readable format): LICENSE's MIT licence
  const license = readFileSync(join("..", "LICENSE"), "utf8").replace(/\r/g, "").trimEnd().split("\n");
  const notice = license.find((l) => /^Copyright /.test(l));
  if (license[0] !== "MIT License" || !notice) throw new Error("LICENSE: not the MIT licence with its Copyright line");
  rmSync(join("build", "doc"), { recursive: true, force: true });
  mkdirSync(join("build", "doc"), { recursive: true });
  write(join("build", "doc", "copyright"), [
    "Format: https://www.debian.org/doc/packaging-manuals/copyright-format/1.0/",
    "Upstream-Name: talpy-den",
    "Source: https://github.com/wzaielamri/talpy-den",
    "Comment: The packages bundled into the app, with their licenses, are listed in",
    " /opt/talpy-den/resources/licenses/THIRD-PARTY-NOTICES.txt; Electron's and Chromium's",
    " licenses are /opt/talpy-den/LICENSE.electron.txt and /opt/talpy-den/LICENSES.chromium.html.",
    "",
    "Files: *",
    `Copyright: ${notice.replace(/^Copyright (\(c\) )?/, "")}`,
    "License: MIT",
    // (the licence's text after its Copyright line, each line indented, an empty one " .")
    ...license.slice(license.indexOf(notice) + 1).join("\n").trim().split("\n").map((l) => (l.trim() ? ` ${l}` : " .")),
    "",
  ].join("\n"));
  rmSync(join("build", "metainfo"), { recursive: true, force: true });
  mkdirSync(join("build", "metainfo"), { recursive: true });
  write(join("build", "metainfo", "org.wzaielamri.talpyden.app.metainfo.xml"), metainfo());
  rmSync(join("build", "icons"), { recursive: true, force: true });
  mkdirSync(join("build", "icons"), { recursive: true });
  write(join("build", "icons", "256x256.png"), readFileSync(join("..", "vscode", "media", "icon.png")));
  for (const size of readdirSync(join("build", "hicolor")).filter((f) => /^\d+x\d+\.png$/.test(f))) {
    write(join("build", "icons", size), readFileSync(join("build", "hicolor", size)));
  }
}

if (themes) {
  const run = 'import { writeThemeCss } from "./build/themes"; writeThemeCss(process.argv[2]);';
  await esbuild.build({ ...node, stdin: { contents: run, resolveDir: process.cwd(), loader: "ts", sourcefile: "themes-run.ts" }, outfile: "out/build/themes.js" });
  const written = spawnSync(process.execPath, [join("out", "build", "themes.js"), join("..", "vscode", "webview", "theme.css")], { stdio: "inherit" });
  process.exit(written.status ?? 1);
}

// dist/licenses (see above, and tools/notices.mjs, which the extension's build shares): metafiles, the app's own
// bundles' (their cwd: app/)
async function licenses(metafiles) {
  // (VS Code's pages, as vscode/esbuild.mjs bundles them: webview.js, chat.js, what draws a PDF, its frame, their styles)
  const pages = await esbuild.build({
    absWorkingDir: resolve("..", "vscode"), bundle: true, write: false, metafile: true, logLevel: "warning", outdir: "out",
    entryPoints: { webview: "webview/main.tsx", chat: "webview/chat.tsx", pdf: "webview/sealed/draw.ts", frame: "webview/sealed/frame.ts", "webview-style": "webview/styles.css" },
    loader: { ".svg": "dataurl" }, platform: "browser", format: "iife", target: "chrome114", jsx: "automatic", jsxImportSource: "preact",
  });
  rmSync(join("dist", "licenses"), { recursive: true, force: true });
  mkdirSync(join("dist", "licenses"), { recursive: true });
  copyFileSync(join("..", "LICENSE"), join("dist", "licenses", "LICENSE"));
  writeNotices(join("dist", "licenses", "THIRD-PARTY-NOTICES.txt"), [
    ...metafiles.map((metafile) => ({ metafile, cwd: process.cwd() })),
    { metafile: pages.metafile, cwd: resolve("..", "vscode") },
  ], NOTICES_INTRO);
}

const NOTICES_INTRO = `
Talpy Den bundles these packages into its files, each with its version, its license and its license's text as the
package ships it (then its NOTICE file's, where it has one), and a snapshot of the ACP agent registry, last.
Electron's and Chromium's licenses are LICENSE.electron.txt and LICENSES.chromium.html, beside the app.`;

if (!tests) {
  const [main, preload, core] = await Promise.all([
    buildSplit(esbuild, { ...node, external: ["electron"] }, { entry: "src/main/main.ts", outdir: "dist", name: "main" }),
    esbuild.build({ ...node, metafile: true, entryPoints: { preload: "src/preload/preload.ts" }, outdir: "dist", platform: "browser", target: "chrome140", external: ["electron"] }),
    buildSplit(esbuild, node, { entry: "../core/src/service/main.ts", outdir: "dist/core", name: "talpy-den-core" }),
  ]);
  const bundles = [main.main, main.agents, preload.metafile, core.main, core.agents];
  backend("dist/core");
  copyFileSync(join("..", "statusline-snippet.sh"), join("dist", "core", "statusline-snippet.sh"));
  // VS Code's pages, built as its package builds them, in a folder of the app's
  const built = resolve("out", "vscode-ui");
  rmSync(built, { recursive: true, force: true });
  const vscode = spawnSync(process.execPath, [join("..", "vscode", "esbuild.mjs"), "--webview", "--production", "--outdir", built], { stdio: "inherit" });
  if (vscode.status !== 0) process.exit(vscode.status ?? 1);
  // (the notices after the pages' build: it copies the widget's files into vscode/vendor, which the pages import and a
  // fresh clone doesn't have yet)
  await licenses(bundles);
  rmSync("dist/ui", { recursive: true, force: true });
  mkdirSync("dist/ui", { recursive: true });
  for (const name of ["webview.js", "chat.js", "pdfText.js", "frame.js", "webview-style.css"]) copyFileSync(join(built, name), join("dist", "ui", name));
  copyFileSync(join("..", "vscode", "webview", "theme.css"), join("dist", "ui", "theme.css"));
  for (const name of readdirSync("pages").filter((f) => f.endsWith(".html"))) copyFileSync(join("pages", name), join("dist", "ui", name));
  rmSync("dist/tray", { recursive: true, force: true });
  mkdirSync("dist/tray", { recursive: true });
  for (const name of readdirSync(join("build", "tray")).filter((f) => f.endsWith(".png"))) copyFileSync(join("build", "tray", name), join("dist", "tray", name));
  rpmFiles();
}

if (tests) {
  // The tests build starts clean: a moved or deleted test's old bundle would keep running.
  rmSync("out/test", { recursive: true, force: true });
  const files = readdirSync("test").filter((f) => f.endsWith(".test.ts"));
  const entry = (f) => ({ in: `test/${f}`, out: f.replace(/\.ts$/, "") });
  await Promise.all([
    esbuild.build({ ...node, entryPoints: files.filter((f) => !ELECTRON_TESTS.includes(f)).map(entry), outdir: "out/test", alias: { electron: "./test/electron-stub.ts" } }),
    esbuild.build({ ...node, entryPoints: [...files.filter((f) => ELECTRON_TESTS.includes(f)).map(entry), { in: "test/support/worldLeft.ts", out: "world-left" }], outdir: "out/test",
                    external: ["electron", "playwright-core"] }),
    buildSplit(esbuild, { ...node, define: { TALPY_DEN_BUILD: JSON.stringify("another build") } }, { entry: "../core/src/service/main.ts", outdir: "out/test/other-core", name: "talpy-den-core" }),
    esbuild.build({ ...node, entryPoints: { "fake-acp-agent": "../core/test/support/fakeAcpAgent.ts" }, outdir: "out/test" }),
    ...[false, true].map((unsealed) => esbuild.build({
      ...node, entryPoints: { [unsealed ? "unsealed-worker" : "hostile-worker"]: "../vscode/webview/sealed/draw.ts", [unsealed ? "unsealed-frame" : "hostile-frame"]: "test/support/hostileFrame.ts" },
      outdir: "out/test", platform: "browser", format: "iife", target: "chrome114", alias: { "pdfjs-dist": "./test/support/hostilePdf.ts", "pdfjs-dist/build/pdf.worker.mjs": "./test/support/hostilePdf.ts" },
      plugins: unsealed ? [NO_SEAL] : [],
    })),
    esbuild.build({ ...node, entryPoints: { bare: "test/support/bare.ts" }, outdir: "out/test", platform: "browser", format: "iife", target: "chrome114" }),
  ]);
}
