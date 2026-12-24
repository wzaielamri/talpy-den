// Builds the extension (Node, for VS Code's local extension host: dist/extension.js, and the other coding agents'
// code in dist/extension-agents.js, which it loads when the window first uses an agent: core/build/agentsSplit.mjs)
// and the webview (browser). --production minifies and leaves out source maps;
// --webview builds only the webview's bundles (the app's build takes them:
// app/esbuild.mjs, into a folder of its own with --outdir <absolute path>, so
// dist/ stays VS Code's); --tests bundles test/*.test.ts into out/test for `node --test`; --harness
// bundles the dev pages' scripts (dev/*.tsx) into dev/out, to look at the
// webview with demo data in a browser.
//
// What draws a PDF or an SVG in a chat (webview/sealed/make.ts) is in scripts of their own, which a page has only once one
// is unfolded. The frame's: frame.js, as the app's pages load it into theirs (--webview), or its text and that text's hash
// (dist/frameText.js), for VS Code's, whose pages write it into theirs. The worker's that draws a PDF, Mozilla's pdf.js in
// it: its text, for the frame that starts it (pdfText.js), for the app's pages alone. VS Code draws no PDF: the .vsix has
// nothing of pdf.js.
//
// Every run first copies into vendor/ the parts of the widget (the rest of
// this repository) that the extension ships or bundles: the Python backend,
// Talpy (the pet), codeview.mjs, ansi.mjs (a command's colours), the icon table (icons.mjs), Talpy Chat's keys (keys.mjs), its search and folding (find.mjs), its New since … line (newsince.mjs) and the status-line snippet. They are changed
// where they are, never in vendor/, which isn't committed. --vendor only
// copies; --watch copies again when one of them changes. The extension's build writes THIRD-PARTY-NOTICES.txt
// beside package.json (the .vsix ships it); --notices FILE writes only that, to FILE; --sizes FILE only the sizes of
// the files it would write, in bytes by path, as JSON (with --production, the .vsix's: test/budgets.test.ts); --stage
// DIR the .vsix's files in DIR, as `npm run package` packs them (with --production), for `vsce package` there. Those
// three write nothing else: they don't copy into vendor/, they read it as the last build left it.
//
// The extension and the tests are of this build (core/src/protocol/version.ts's BUILD, which the hello with
// Talpy Den's core compares): buildId("..") (core/build/buildId.mjs), never "dev". The tests build also bundles
// the core as a process (core/src/service/main.ts) as out/test/talpy-den-core.js (and its agents' code beside it), of
// the same build, with the Python backend beside it in out/test/code (as core/esbuild.mjs does): coreClient.test.ts
// connects to it; and out/test/frameText.js, as the extension's in dist/, for sealed.test.ts.
import * as esbuild from "esbuild";
import { createHash } from "node:crypto";
import { copyFileSync, cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, watch as watchFolder, writeFileSync } from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { buildSplit } from "../core/build/agentsSplit.mjs";
import { buildId } from "../core/build/buildId.mjs";
import { writeNotices } from "../tools/notices.mjs";

// Paths below hold from any cwd
process.chdir(fileURLToPath(new URL(".", import.meta.url)));

const production = process.argv.includes("--production");
const watch = process.argv.includes("--watch");
const tests = process.argv.includes("--tests");
// The tests build starts clean: a moved or deleted test's old bundle would keep running.
if (tests) rmSync("out/test", { recursive: true, force: true });
const harness = process.argv.includes("--harness");
const onlyVendor = process.argv.includes("--vendor");
const onlyWebview = process.argv.includes("--webview");
// (--notices FILE: only THIRD-PARTY-NOTICES.txt, written to FILE, an absolute path)
const noticesAt = process.argv.indexOf("--notices");
const noticesTo = noticesAt >= 0 ? process.argv[noticesAt + 1] : undefined;
if (noticesAt >= 0 && !path.isAbsolute(noticesTo ?? "")) {
  console.error("vscode/esbuild.mjs: --notices takes an absolute path");
  process.exit(1);
}
// (--sizes FILE: the same, the files' sizes)
const sizesAt = process.argv.indexOf("--sizes");
const sizesTo = sizesAt >= 0 ? process.argv[sizesAt + 1] : undefined;
if (sizesAt >= 0 && !path.isAbsolute(sizesTo ?? "")) {
  console.error("vscode/esbuild.mjs: --sizes takes an absolute path");
  process.exit(1);
}
// (--stage DIR: the .vsix's files in DIR, an absolute path: the bundles in DIR/dist, the notices, and what the .vsix
// takes from here, its package.json with no prepublish script: they're built)
const stageAt = process.argv.indexOf("--stage");
const stageTo = stageAt >= 0 ? process.argv[stageAt + 1] : undefined;
if (stageAt >= 0 && !path.isAbsolute(stageTo ?? "")) {
  console.error("vscode/esbuild.mjs: --stage takes an absolute path");
  process.exit(1);
}
const outdirAt = process.argv.indexOf("--outdir");
const webviewOut = onlyWebview && outdirAt >= 0 ? process.argv[outdirAt + 1] : "dist";
// (--harness --outdir DIR: the dev pages' bundles there, not in dev/out: a test bundling them for itself, beside another
// test reading dev/out)
const harnessOut = harness && outdirAt >= 0 ? process.argv[outdirAt + 1] : "dev/out";
if (harness && harnessOut !== "dev/out" && !path.isAbsolute(harnessOut ?? "")) {
  console.error("vscode/esbuild.mjs: --outdir takes an absolute path");
  process.exit(1);
}
if (!webviewOut || (webviewOut !== "dist" && !path.isAbsolute(webviewOut))) {
  console.error("vscode/esbuild.mjs: --outdir takes an absolute path");
  process.exit(1);
}

// [folder in the repository, folder in vendor/, which of its files]
const VENDOR = [
  ["../package/contents/code", "code", (name) => name.endsWith(".py")],
  ["../package/contents/ui/talpy", "talpy", (name) => name.endsWith(".mjs") || name.endsWith(".d.mts")],
  ["../package/contents/ui", ".", (name) => /^(codeview|icons|ansi|keys|find|bookmarks|newsince|quote|sides)\.(mjs|d\.mts)$/.test(name)],
  ["..", ".", (name) => name === "statusline-snippet.sh"],
];

function vendor() {
  const keep = new Set();
  for (const [from, to, take] of VENDOR) {
    const folder = path.join("vendor", to);
    mkdirSync(folder, { recursive: true });
    keep.add(folder);
    for (const name of readdirSync(from).filter(take)) {
      const file = path.join(folder, name);
      keep.add(file);
      const data = readFileSync(path.join(from, name));
      // (an unchanged file isn't written: --watch would rebuild for nothing)
      if (!existsSync(file) || !readFileSync(file).equals(data)) writeFileSync(file, data);
    }
  }
  // What the widget no longer has, and a test run's __pycache__
  for (const [, to] of VENDOR) {
    const folder = path.join("vendor", to);
    for (const name of readdirSync(folder)) {
      if (!keep.has(path.join(folder, name))) rmSync(path.join(folder, name), { recursive: true, force: true });
    }
  }
}

// (its version and a hash of what the core runs: the same core sources give the same id here and in core/; under
// --watch, worked out again after each rebuild: watchWithBuildId)
const buildDefine = { TALPY_DEN_BUILD: JSON.stringify(buildId("..")) };

const common = {
  absWorkingDir: process.cwd(),   // (esbuild reads the cwd when it loads, before the chdir above)
  bundle: true,
  loader: { ".svg": "dataurl" },   // (an icon the webview imports: media/talpy-chat.svg)
  minify: production,
  sourcemap: production ? false : "linked",
  logLevel: "info",
  legalComments: "none",
};

// The pages' bundles (browser): the dashboard's (webview), Talpy Chat's tab (chat), the doc tab (doc), and their styles
const webview = {
  ...common,
  entryPoints: { webview: "webview/main.tsx", chat: "webview/chat.tsx", doc: "webview/doc.tsx", "webview-style": "webview/styles.css" },
  outdir: webviewOut,
  platform: "browser",
  format: "iife",
  target: "chrome114",
  jsx: "automatic",
  jsxImportSource: "preact",
};

const alone = {
  ...common,
  minify: true,
  sourcemap: false,
  platform: "browser",
  format: "iife",
  target: "chrome114",
  legalComments: "none",
};
// A script that leaves the text of another (entry) for the page, as text(code) has it, on window[name]: outdir's file.js
// (the notices would miss a package in it, as its metafile hasn't what it was made from: the frame's has none, and the
// app's build looks at what draws a PDF itself)
const textFile = (outdir, file, name, entry, text) => ({
  ...alone,
  stdin: { contents: `import text from "script:text"; self.${name} = text;`, resolveDir: process.cwd() },
  outdir,
  entryNames: file,
  plugins: [{
    name: "script-text",
    setup(build) {
      build.onResolve({ filter: /^script:text$/ }, () => ({ path: "text", namespace: "script" }));
      build.onLoad({ filter: /.*/, namespace: "script" }, async () => {
        const made = await esbuild.build({ ...alone, entryPoints: [entry], write: false, metafile: true, logLevel: "warning" });
        return {
          contents: JSON.stringify(text(made.outputFiles[0].text)),
          loader: "json",
          watchFiles: Object.keys(made.metafile.inputs).map((from) => path.resolve(from)),
        };
      });
    },
  }],
});
const frameEntry = "webview/sealed/frame.ts";
const frame = (outdir) => ({ ...alone, entryPoints: { frame: frameEntry }, outdir });
const pdfText = (outdir) => textFile(outdir, "pdfText", "TALPY_PDF", "webview/sealed/draw.ts", (code) => code);
const frameText = (outdir) => textFile(outdir, "frameText", "TALPY_FRAME", frameEntry, (code) => ({ code, sha256: createHash("sha256").update(code).digest("base64") }));

const builds = onlyWebview
  ? [webview, pdfText(webviewOut), frame(webviewOut)]
  : harness
  ? [{
      ...common,
      entryPoints: readdirSync("dev").filter((f) => f.endsWith(".tsx")).map((f) => `dev/${f}`),
      outdir: harnessOut,
      platform: "browser",
      format: "iife",
      target: "chrome114",
      jsx: "automatic",
      jsxImportSource: "preact",
    }, pdfText(harnessOut), frameText(harnessOut), frame(harnessOut)]
  : tests
  ? [{
      ...common,
      sourcemap: false,
      define: buildDefine,
      // (core's tests build and run in core/)
      entryPoints: readdirSync("test").filter((f) => f.endsWith(".test.ts")).map((f) => ({ in: `test/${f}`, out: f.replace(/\.ts$/, "") })),
      outdir: "out/test",
      platform: "node",
      format: "cjs",
      target: "node18",
      jsx: "automatic",
      jsxImportSource: "preact",
      alias: { vscode: "./test/vscode-stub.ts" },
    }, {
      ...common,
      sourcemap: false,
      define: buildDefine,
      split: { entry: "../core/src/service/main.ts", outdir: "out/test", name: "talpy-den-core" },
      platform: "node",
      format: "cjs",
      target: "node18",
    }, frameText("out/test")]
  : [
      {
        ...common,
        // (the other coding agents' code in dist/extension-agents.js, loaded when the window first uses an agent:
        // core/build/agentsSplit.mjs; one file under --watch)
        split: { entry: "src/extension.ts", outdir: "dist", name: "extension" },
        define: buildDefine,
        platform: "node",
        format: "cjs",
        target: "node18",
        external: ["vscode"],
      },
      webview,
      { ...webview, entryPoints: { newChat: "webview/newChat.tsx" }, outdir: "dist" }, // (Talpy Chat's view with no chat in it: VS Code's alone)
      frameText("dist"),
    ];

// An esbuild build, or a split one (split: buildSplit's entry, outdir and name)
function build({ split, ...options }) {
  return split ? buildSplit(esbuild, options, split) : esbuild.build(options);
}
// (watched: one file, as esbuild watches one build)
const watched = ({ split, ...options }) => (split ? { ...options, entryPoints: { [split.name]: split.entry }, outdir: split.outdir } : options);

// A watched build whose BUILD is the id of what it's built from now: a rebuild after which the id changed (the core's
// sources, the backend or the shared .mjs changed) starts again with the new one, so a window F5 starts connects
// only to a core of its own build, as a packaged one does
async function watchWithBuildId(options) {
  let id = buildDefine.TALPY_DEN_BUILD;
  let context;
  const start = async () => {
    await context?.dispose();
    context = await esbuild.context({
      ...options,
      define: { ...options.define, TALPY_DEN_BUILD: id },
      plugins: [...(options.plugins ?? []), {
        name: "build-id",
        setup(build) {
          build.onEnd(() => {
            const now = JSON.stringify(buildId(".."));
            if (now === id) return;
            id = now;
            void start();
          });
        },
      }],
    });
    await context.watch();
  };
  await start();
}

// The core's Python backend beside the tests' core (its __dirname/code), made anew
function coreCode() {
  const code = path.join("out", "test", "code");
  rmSync(code, { recursive: true, force: true });
  mkdirSync(code, { recursive: true });
  const backend = path.join("..", "package", "contents", "code");
  for (const entry of readdirSync(backend, { withFileTypes: true })) {
    if (entry.isFile() && entry.name.endsWith(".py")) copyFileSync(path.join(backend, entry.name), path.join(code, entry.name));
  }
}

// THIRD-PARTY-NOTICES.txt (tools/notices.mjs, which the app's build shares), in the .vsix beside package.json: each
// package the extension's files bundle (its own and the pages': results, their builds' metafiles) with its licence,
// and the ACP agent registry's snapshot
const NOTICES_INTRO = `
Talpy Den bundles these packages into its files, each with its version, its license and its license's text as the
package ships it (then its NOTICE file's, where it has one), and a snapshot of the ACP agent registry, last.`;
function notices(results, file) {
  writeNotices(file, results.flatMap((r) => (r.main ? [r.main, r.agents] : [r.metafile])).map((metafile) => ({ metafile, cwd: process.cwd() })), NOTICES_INTRO);
}

if (noticesTo || sizesTo || stageTo) {
  if (!existsSync("vendor")) {
    console.error("vscode/esbuild.mjs: --notices, --sizes and --stage read vendor/ as a build left it: build first (node esbuild.mjs --vendor)");
    process.exit(1);
  }
} else vendor();
if (onlyVendor) {
  // copied, nothing to build
} else if (noticesTo || sizesTo) {
  // (the notices or the sizes alone, written to an absolute path: the extension and the pages built only for their
  // metafiles)
  const results = await Promise.all(builds.map((options) => build({ ...options, write: false, metafile: true, logLevel: "warning" })));
  if (noticesTo) notices(results, noticesTo);
  if (sizesTo) {
    const outputs = results.flatMap((r) => (r.main ? [r.main, r.agents] : [r.metafile])).flatMap((m) => Object.entries(m.outputs));
    writeFileSync(sizesTo, JSON.stringify(Object.fromEntries(outputs.map(([file, o]) => [file, o.bytes]))) + "\n");
  }
} else if (stageTo) {
  const dist = path.join(stageTo, "dist");
  const results = await Promise.all(builds.map(({ split, ...options }) =>
    build({ ...options, metafile: true, logLevel: "warning", ...(split ? { split: { ...split, outdir: dist } } : { outdir: dist }) })));
  notices(results, path.join(stageTo, "THIRD-PARTY-NOTICES.txt"));
  const pkg = JSON.parse(readFileSync("package.json", "utf8"));
  delete pkg.scripts["vscode:prepublish"];
  writeFileSync(path.join(stageTo, "package.json"), JSON.stringify(pkg, null, 2) + "\n");
  for (const name of [".vscodeignore", "README.md", "CHANGELOG.md", "LICENSE"]) copyFileSync(name, path.join(stageTo, name));
  for (const name of ["media", "vendor"]) cpSync(name, path.join(stageTo, name), { recursive: true });
} else if (watch) {
  let again;
  for (const [from] of VENDOR) watchFolder(from, () => { clearTimeout(again); again = setTimeout(vendor, 100); });
  for (const options of builds.map(watched)) await (options.define ? watchWithBuildId(options) : (await esbuild.context(options)).watch());
} else {
  const results = await Promise.all(builds.map((options) => build({ ...options, metafile: true })));
  if (tests) coreCode();
  else if (!onlyWebview && !harness) notices(results, "THIRD-PARTY-NOTICES.txt");
}
