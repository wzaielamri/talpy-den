#!/usr/bin/env node
// Takes the snapshot of the public ACP agent registry that Talpy Den ships, core/src/agents/acp/registry.json:
// nothing fetches the registry at run time, so each release has the agents as they were when this last ran.
//
//   node tools/acp-registry.mjs           fetch the registry and the agents' icons, write the snapshot
//   node tools/acp-registry.mjs --check   write nothing; exit 1 naming any featured agent the registry lacks
//
// Per agent it keeps only what Talpy Den reads (core/src/agents/acp/registry.ts: RegistryAgent), and drops the
// registry's legacy alias opencode-v2. An agent whose fields aren't of the shapes it reads is left out, named on
// stderr. Each icon is kept as a data:image/svg+xml;base64 URL when its answer is an SVG of at most 16 KB, else
// null. Node 18 or newer (its fetch); no dependencies.

import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const REGISTRY = "https://cdn.agentclientprotocol.com/registry/v1/latest/registry.json";
const OUT = join(dirname(fileURLToPath(import.meta.url)), "..", "core", "src", "agents", "acp", "registry.json");
// (core/src/agents/acp/registry.ts's FEATURED, in its order: core/test/acpRegistry.test.ts keeps the two equal)
const FEATURED = ["gemini", "codex-acp", "opencode", "goose", "github-copilot-cli", "qwen-code", "mistral-vibe", "kimi-code", "pi-acp"];
const DROPPED = new Set(["opencode-v2"]);
const ICON_MAX = 16 * 1024;
const TIMEOUT = 30_000;

const check = process.argv.includes("--check");

const isString = (v) => typeof v === "string";
const isStrings = (v) => Array.isArray(v) && v.every(isString);
const isEnv = (v) => v !== null && typeof v === "object" && !Array.isArray(v) && Object.values(v).every(isString);

// The fields of an entry the core reads (of the given names), when each is of its shape (a package name that
// would read as an option isn't); else null
function entry(e, fields) {
  if (e === null || typeof e !== "object") return null;
  const out = {};
  for (const [name, ok] of fields) {
    if (e[name] === undefined) continue;
    if (!ok(e[name])) return null;
    out[name] = e[name];
  }
  return out;
}
const PACKAGE = [["package", (v) => isString(v) && v !== "" && !v.startsWith("-")], ["args", isStrings], ["env", isEnv]];
const BINARY = [["archive", isString], ["cmd", isString], ["args", isStrings], ["env", isEnv], ["sha256", isString]];

// An agent as the snapshot keeps it, without its icon yet (its URL in iconUrl); null when it doesn't fit
function agent(a) {
  if (a === null || typeof a !== "object") return null;
  if (![a.id, a.name, a.version, a.description, a.license].every(isString)) return null;
  for (const v of [a.repository, a.website, a.icon]) if (v !== undefined && !isString(v)) return null;
  const d = a.distribution ?? {};
  const distribution = {};
  for (const kind of ["npx", "uvx"]) {
    if (d[kind] === undefined) continue;
    const e = entry(d[kind], PACKAGE);
    if (!e || !e.package) return null;
    distribution[kind] = e;
  }
  if (d.binary !== undefined) {
    if (d.binary === null || typeof d.binary !== "object") return null;
    distribution.binary = {};
    for (const [platform, b] of Object.entries(d.binary)) {
      const e = entry(b, BINARY);
      if (!e || !e.archive || !e.cmd) return null;
      distribution.binary[platform] = e;
    }
  }
  if (!distribution.npx && !distribution.uvx && !distribution.binary) return null;
  const out = { id: a.id, name: a.name, version: a.version, description: a.description, license: a.license };
  if (a.repository !== undefined) out.repository = a.repository;
  if (a.website !== undefined) out.website = a.website;
  return { ...out, icon: null, distribution, iconUrl: a.icon ?? null };
}

async function get(url) {
  const res = await fetch(url, { signal: AbortSignal.timeout(TIMEOUT) });
  if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
  return res;
}

// An icon as a data URL: an https answer of type image/svg+xml, at most ICON_MAX bytes; else null, and why on stderr
async function icon(id, url) {
  if (!url) return null;
  let why;
  try {
    if (new URL(url).protocol !== "https:") why = "not https";
    else {
      const res = await get(url);
      const type = (res.headers.get("content-type") ?? "").split(";")[0].trim().toLowerCase();
      const body = Buffer.from(await res.arrayBuffer());
      if (type !== "image/svg+xml") why = `type ${type || "none"}`;
      else if (body.length > ICON_MAX) why = `${body.length} bytes`;
      else return "data:image/svg+xml;base64," + body.toString("base64");
    }
  } catch (e) {
    why = e instanceof Error ? e.message : String(e);
  }
  console.error(`${id}: icon left out (${why})`);
  return null;
}

const registry = await (await get(REGISTRY)).json();
if (!isString(registry?.version) || !Array.isArray(registry?.agents)) {
  console.error(`${REGISTRY}: not a registry (no version or agents)`);
  process.exit(1);
}
const agents = [];
for (const a of registry.agents) {
  if (DROPPED.has(a?.id)) continue;
  const kept = agent(a);
  if (kept) agents.push(kept);
  else console.error(`${isString(a?.id) ? a.id : "an agent"}: left out (its fields aren't of the shapes Talpy Den reads)`);
}

const missing = FEATURED.filter((id) => !agents.some((a) => a.id === id));
if (check) {
  if (missing.length) {
    console.error(`Featured agents the registry ${registry.version} lacks: ${missing.join(", ")}`);
    process.exit(1);
  }
  console.log(`The registry ${registry.version} has all ${FEATURED.length} featured agents (${agents.length} agents)`);
  process.exit(0);
}
if (missing.length) console.error(`Warning: featured agents the registry ${registry.version} lacks: ${missing.join(", ")}`);

await Promise.all(agents.map(async (a) => { a.icon = await icon(a.id, a.iconUrl); }));
for (const a of agents) delete a.iconUrl;
const snapshot = { version: registry.version, fetchedAt: new Date().toISOString().slice(0, 10), agents };
mkdirSync(dirname(OUT), { recursive: true });
writeFileSync(OUT, JSON.stringify(snapshot, null, 2) + "\n");
console.log(`core/src/agents/acp/registry.json: ${agents.length} agents of the registry ${registry.version}, ${agents.filter((a) => a.icon).length} icons`);
