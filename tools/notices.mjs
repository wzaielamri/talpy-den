// THIRD-PARTY-NOTICES.txt, as the app's build (app/esbuild.mjs: dist/licenses) and the extension's
// (vscode/esbuild.mjs: beside its package.json, in the .vsix) write it, from one builder so the two can't drift: each
// package bundled into the files (a node_modules folder in an input's path of their esbuild metafiles) with its
// version, its license and its license's text as the package ships it, then its NOTICE file's text when it has one
// (Apache-2.0's section 4(d)); a package with no license file stops the build. And, when the files bundle it
// (core/src/agents/acp/registry.json), the snapshot of the ACP agent registry Talpy Den ships (tools/acp-registry.mjs
// takes it): where it's from, its license and the date it was taken.

import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const REGISTRY_FILE = join(ROOT, "core", "src", "agents", "acp", "registry.json");
// (tools/acp-registry.mjs's REGISTRY: where the snapshot is taken from, core/test/acpRegistry.test.ts keeps the two
// equal; the registry's own repository)
const REGISTRY_URL = "https://cdn.agentclientprotocol.com/registry/v1/latest/registry.json";
const REGISTRY_REPOSITORY = "https://github.com/agentclientprotocol/registry";
const RULE = "-".repeat(72);
const SDK = "@agentclientprotocol/sdk";

// The packages a metafile names (a node_modules folder in an input's path), by folder; and whether it bundles the
// registry's snapshot. cwd: the build's absWorkingDir (the inputs' paths are from it)
function inputsOf(metafile, cwd) {
  const packages = new Set();
  let registry = false;
  for (const input of Object.keys(metafile.inputs)) {
    if (input.includes(":")) continue; // (a plugin's module: agentsSplit.mjs's lookups)
    const file = resolve(cwd, input);
    const m = /^(.*node_modules\/(?:@[^/]+\/)?[^/]+)\//.exec(file.replace(/\\/g, "/"));
    if (m) packages.add(m[1]);
    if (file === REGISTRY_FILE) registry = true;
  }
  return { packages, registry };
}

// A package's notice: its name, version and license, its license's text, then its NOTICE file's text if it has one
function packageNotice(folder) {
  const pkg = JSON.parse(readFileSync(join(folder, "package.json"), "utf8"));
  const names = readdirSync(folder);
  const file = names.find((f) => /^(licen[cs]e|copying)(\.(md|txt))?$/i.test(f));
  if (!file) throw new Error(`${folder}: no licence file to ship with it`);
  const notice = names.find((f) => /^notice(\.(md|txt))?$/i.test(f));
  const license = typeof pkg.license === "string" ? pkg.license : pkg.license?.type ?? "see its license";
  const text = readFileSync(join(folder, file), "utf8").trim();
  const more = notice ? `\n\n${notice}:\n${readFileSync(join(folder, notice), "utf8").trim()}` : "";
  return { name: pkg.name, text: `${pkg.name} ${pkg.version} (${license})\n${RULE}\n${text}${more}\n` };
}

// The registry's snapshot (registry.json's version and fetchedAt). Its license is Apache-2.0, whose text the SDK's
// entry has in full (the two come into the files together: the agents' code)
function registryNotice() {
  const { version, fetchedAt } = JSON.parse(readFileSync(REGISTRY_FILE, "utf8"));
  if (typeof version !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(fetchedAt ?? "")) throw new Error(`${REGISTRY_FILE}: no version or fetchedAt`);
  return {
    name: "ACP agent registry",
    text: `ACP agent registry ${version}, snapshot of ${fetchedAt} (Apache-2.0)\n${RULE}\n`
      + `The coding agents' names, descriptions, versions, licenses, links and launch commands come from a snapshot of\n`
      + `the ACP agent registry, taken on ${fetchedAt} from ${REGISTRY_URL}\n`
      + `(${REGISTRY_REPOSITORY}). The registry is licensed under the Apache License, Version 2.0, whose\n`
      + `text is given in full above, with ${SDK}. Individual agents are subject to their own licenses.\n`,
  };
}

/** The notices' text: intro (its lines, as the file opens), then each package of the bundles (each { metafile, cwd })
 * by name, and the registry's snapshot last when they bundle it */
export function noticesOf(bundles, intro) {
  const packages = new Set();
  let registry = false;
  for (const b of bundles) {
    const found = inputsOf(b.metafile, b.cwd);
    for (const p of found.packages) packages.add(p);
    registry ||= found.registry;
  }
  const notices = [...packages].map(packageNotice).sort((a, b) => a.name.localeCompare(b.name));
  if (registry) {
    if (!notices.some((n) => n.name === SDK)) throw new Error(`the registry's snapshot is bundled without ${SDK}, whose license text its notice names`);
    notices.push(registryNotice());
  }
  return `${intro.trim()}\n\n${notices.map((n) => n.text).join(`\n${"=".repeat(72)}\n\n`)}`;
}

/** noticesOf written to file */
export function writeNotices(file, bundles, intro) {
  writeFileSync(file, noticesOf(bundles, intro));
}
