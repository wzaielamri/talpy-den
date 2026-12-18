// The third-party notices (tools/notices.mjs, the one builder the extension's build and the app's share): each package
// bundled into the files, its version, its licence and its licence's text, then its NOTICE file's text when it has one;
// a package with no licence file stops the build; the ACP registry's snapshot last, when the files bundle it. The
// extension's THIRD-PARTY-NOTICES.txt as esbuild.mjs --notices writes it (its builds made for their metafiles alone), and
// the .vsix's files as `vsce ls` lists them (as `npm run package` packs them, under extension/), on a copy of what it
// reads: the notices and the agents' second file in it. Nothing is fetched; nothing is written outside a temp folder.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { after, test } from "node:test";
import { pathToFileURL } from "node:url";

const VSCODE = path.resolve(__dirname, "..", "..");
const ROOT = path.resolve(VSCODE, "..");
const RULE = "-".repeat(72);
const temp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "talpy-den-notices-")));
after(() => fs.rmSync(temp, { recursive: true, force: true }));

type Bundle = { metafile: { inputs: Record<string, unknown> }; cwd: string };
const noticesOf = async (bundles: Bundle[], intro: string): Promise<string> =>
  (await import(pathToFileURL(path.join(ROOT, "tools", "notices.mjs")).href)).noticesOf(bundles, intro);
const version = (folder: string) => JSON.parse(fs.readFileSync(path.join(folder, "package.json"), "utf8")).version as string;
const metafile = (...inputs: string[]) => ({ inputs: Object.fromEntries(inputs.map((i) => [i, { bytes: 1, imports: [] }])) });

// A node_modules folder of made-up packages: name → its files
function packages(files: Record<string, Record<string, string>>): string {
  const dir = fs.mkdtempSync(path.join(temp, "fixture-"));
  for (const [name, own] of Object.entries(files)) {
    const folder = path.join(dir, "node_modules", name);
    fs.mkdirSync(folder, { recursive: true });
    for (const [file, text] of Object.entries(own)) fs.writeFileSync(path.join(folder, file), text);
  }
  return dir;
}

test("a package's NOTICE file is given after its licence text; one with no licence file stops the build", async () => {
  const cwd = packages({
    "with-notice": { "package.json": JSON.stringify({ name: "with-notice", version: "1.2.3", license: "Apache-2.0" }), "LICENSE": "Apache licence text\n",
                     "NOTICE": "Copyright 2026 the With Notice authors\n", "index.js": "" },
    "@scope/plain": { "package.json": JSON.stringify({ name: "@scope/plain", version: "0.1.0", license: "MIT" }), "LICENSE.md": "MIT text\n", "index.js": "" },
    "no-licence": { "package.json": JSON.stringify({ name: "no-licence", version: "9.9.9", license: "MIT" }), "index.js": "" },
  });
  const text = await noticesOf([{ metafile: metafile("node_modules/with-notice/index.js", "node_modules/@scope/plain/index.js", "src/own.ts"), cwd }], "Intro line\n");
  assert.equal(text, `Intro line\n\n@scope/plain 0.1.0 (MIT)\n${RULE}\nMIT text\n\n${"=".repeat(72)}\n\n`
    + `with-notice 1.2.3 (Apache-2.0)\n${RULE}\nApache licence text\n\nNOTICE:\nCopyright 2026 the With Notice authors\n`, "by name; the NOTICE file's text after the licence's");
  await assert.rejects(noticesOf([{ metafile: metafile("node_modules/no-licence/index.js"), cwd }], ""), /no-licence: no licence file/);
});

test("the registry's snapshot: last, with where it's from, its licence and its date; never without the SDK's licence text", async () => {
  const snapshot = JSON.parse(fs.readFileSync(path.join(ROOT, "core", "src", "agents", "acp", "registry.json"), "utf8"));
  const core = path.join(ROOT, "core");
  const registry = "src/agents/acp/registry.json";
  const text = await noticesOf([{ metafile: metafile(registry, "node_modules/@agentclientprotocol/sdk/dist/acp.js"), cwd: core }], "Intro");
  const entries = text.split(`\n${"=".repeat(72)}\n\n`);
  assert.equal(entries.length, 2);
  const sdk = `@agentclientprotocol/sdk ${version(path.join(core, "node_modules", "@agentclientprotocol", "sdk"))} (Apache-2.0)`;
  assert.ok(entries[0].startsWith(`Intro\n\n${sdk}\n`), entries[0].slice(0, 200));
  assert.ok(entries[1].startsWith(`ACP agent registry ${snapshot.version}, snapshot of ${snapshot.fetchedAt} (Apache-2.0)\n${RULE}\n`), entries[1]);
  assert.match(entries[1], /https:\/\/cdn\.agentclientprotocol\.com\/registry\/v1\/latest\/registry\.json/);
  await assert.rejects(noticesOf([{ metafile: metafile(registry), cwd: core }], ""), /without @agentclientprotocol\/sdk/);
});

test("the extension's THIRD-PARTY-NOTICES.txt: Preact, the ACP SDK, zod, jsdiff and the registry's snapshot; in the .vsix with the agents' file", { timeout: 120000 }, () => {
  const file = path.join(temp, "THIRD-PARTY-NOTICES.txt");
  const built = spawnSync(process.execPath, ["esbuild.mjs", "--notices", file], { cwd: VSCODE, encoding: "utf8" });
  assert.equal(built.status, 0, built.stderr);
  const notices = fs.readFileSync(file, "utf8");
  const lines = notices.split("\n");
  const core = (name: string) => path.join(ROOT, "core", "node_modules", name);
  assert.ok(lines.includes(`preact ${version(path.join(VSCODE, "node_modules", "preact"))} (MIT)`), "Preact");
  assert.ok(lines.includes("@agentclientprotocol/sdk 2.15.0 (Apache-2.0)"), "the ACP SDK");
  assert.ok(lines.includes(`zod ${version(core("zod"))} (MIT)`), "zod");
  assert.ok(lines.includes(`diff ${version(core("diff"))} (BSD-3-Clause)`), "jsdiff");
  for (const name of ["@agentclientprotocol/sdk", "zod", "diff"]) assert.ok(notices.includes(fs.readFileSync(path.join(core(name), "LICENSE"), "utf8").trim()), `${name}'s licence text`);
  assert.match(notices, /\nACP agent registry \S+, snapshot of \d{4}-\d{2}-\d{2} \(Apache-2\.0\)\n/);
  // what vsce packs, from a copy of what it reads (the bundles' stand-ins: an empty file each)
  const copy = path.join(temp, "extension");
  fs.mkdirSync(path.join(copy, "dist"), { recursive: true });
  for (const name of ["package.json", ".vscodeignore", "README.md", "CHANGELOG.md", "LICENSE"]) fs.copyFileSync(path.join(VSCODE, name), path.join(copy, name));
  fs.copyFileSync(file, path.join(copy, "THIRD-PARTY-NOTICES.txt"));
  for (const name of ["extension.js", "extension-agents.js"]) fs.writeFileSync(path.join(copy, "dist", name), "");
  const ls = spawnSync(path.join(VSCODE, "node_modules", ".bin", "vsce"), ["ls", "--no-dependencies"], { cwd: copy, encoding: "utf8" });
  assert.equal(ls.status, 0, ls.stderr);
  const listed = ls.stdout.split("\n").map((l) => l.trim());
  for (const name of ["THIRD-PARTY-NOTICES.txt", "dist/extension.js", "dist/extension-agents.js"]) assert.ok(listed.includes(name), `${name} in the .vsix: ${listed.join(", ")}`);
});
