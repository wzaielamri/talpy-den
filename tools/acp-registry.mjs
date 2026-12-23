#!/usr/bin/env node
// Takes the snapshot of the public ACP agent registry that Talpy Den ships, core/src/agents/acp/registry.json:
// nothing fetches the registry at run time, so each release has the agents as they were when this last ran.
//
//   node tools/acp-registry.mjs           fetch the registry and the agents' icons, write the snapshot
//   node tools/acp-registry.mjs --check   write nothing; exit 1 naming any featured agent the registry lacks
//
// Per agent it keeps only what Talpy Den reads (core/src/agents/acp/registry.ts: RegistryAgent), and drops the
// registry's legacy alias opencode-v2. An agent whose fields aren't of the shapes it reads is left out, and a
// repository or website that isn't an https URL, each named on stderr. An agent's icon is shipped only when its
// maker's terms allow it (ICONS_SHIPPED), kept as a data:image/svg+xml;base64 URL when its answer (over https, from its
// URL itself: no redirect is followed) is an SVG of 1 byte to 16 KB, else null; an icon that can't be fetched this
// time (an HTTP error, a redirect, the network) stays as the snapshot had it. The others' icons are null: not fetched.
// A registry that can't be fetched (from its URL itself too: a redirect, whose hops could leave https, is an error) or
// read ends the run with a line saying so, nothing written. Node 18 or newer (its fetch); no dependencies.

import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const REGISTRY = "https://cdn.agentclientprotocol.com/registry/v1/latest/registry.json";
const OUT = join(dirname(fileURLToPath(import.meta.url)), "..", "core", "src", "agents", "acp", "registry.json");
// (core/src/agents/acp/registry.ts's FEATURED, in its order: core/test/acpRegistry.test.ts keeps the two equal)
const FEATURED = ["codex-acp", "gemini", "github-copilot-cli", "goose", "kimi-code", "mistral-vibe", "opencode", "pi-acp", "qwen-code"];
const DROPPED = new Set(["opencode-v2"]);
// The agents whose icon Talpy Den ships, by id: none. An icon is its maker's logo, their mark: the registry's license
// (Apache-2.0) grants no right to it (its section 6), and neither the registry nor the makers say it may be shipped. An
// agent goes here once its maker's terms allow it; until then the pages draw no icon for it (core/src/shared/pane.ts
// agentIconSrc: none)
const ICONS_SHIPPED = new Set([]);
const ICON_MAX = 16 * 1024;
const DATA = "data:image/svg+xml;base64,";
const TIMEOUT = 30_000;

const check = process.argv.includes("--check");

const isString = (v) => typeof v === "string";
const isStrings = (v) => Array.isArray(v) && v.every(isString);
// (names a shell takes as a variable's: registry.ts shows a launch's env as `env NAME=value …`)
const isEnv = (v) => v !== null && typeof v === "object" && !Array.isArray(v)
  && Object.entries(v).every(([k, x]) => /^[A-Za-z_][A-Za-z0-9_]*$/.test(k) && isString(x));
function isHttps(v) {
  if (!isString(v) || !/^https:\/\/\S+$/.test(v)) return false;
  try {
    return new URL(v).protocol === "https:";
  } catch {
    return false;
  }
}

// An error as one line: fetch's "fetch failed" with its cause
function reason(e) {
  const text = e instanceof Error ? e.message + (e.cause instanceof Error ? ` (${e.cause.message})` : "") : String(e);
  return text.replace(/\s+/g, " ").trim();
}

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
  if (a.icon !== undefined && !isString(a.icon)) return null;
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
  for (const field of ["repository", "website"]) {
    if (a[field] === undefined) continue;
    if (isHttps(a[field])) out[field] = a[field];
    else console.error(`${a.id}: ${field} left out (not an https URL)`);
  }
  return { ...out, icon: null, distribution, iconUrl: a.icon ?? null };
}

async function get(url, init = {}) {
  const res = await fetch(url, { ...init, signal: AbortSignal.timeout(TIMEOUT) });
  if (!res.ok) {
    await res.body?.cancel();
    throw new Error(`HTTP ${res.status}`);
  }
  return res;
}

// An answer's body, or null when it's over max bytes: its Content-Length says so, or it's read no further than that
async function capped(res, max) {
  if (Number(res.headers.get("content-length")) > max) {
    await res.body?.cancel();
    return null;
  }
  const chunks = [];
  let size = 0;
  for await (const chunk of res.body ?? []) {
    size += chunk.length;
    if (size > max) return null; // (leaving the loop cancels the rest)
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

// An icon the registry has but that isn't one to keep (the answer was something else); other errors are a fetch
// that failed this time
class Refused extends Error {}

// (the CDN answers each icon from its own URL, so a redirect, whose hops could leave https, is an error: "fetch
// failed (unexpected redirect)")
async function fetchIcon(url) {
  if (!isHttps(url)) throw new Refused("not https");
  const res = await get(url, { redirect: "error" });
  const type = (res.headers.get("content-type") ?? "").split(";")[0].trim().toLowerCase();
  if (type !== "image/svg+xml") {
    await res.body?.cancel();
    throw new Refused(`type ${type || "none"}`);
  }
  const body = await capped(res, ICON_MAX);
  if (!body) throw new Refused(`over ${ICON_MAX} bytes`);
  if (body.length === 0) throw new Refused("empty");
  return DATA + body.toString("base64");
}

// An agent's icon as a data URL; null when the registry has none, it isn't one Talpy Den ships or isn't one to keep;
// when it can't be fetched this time, the one the snapshot had (before), null for an agent new to it. Why on stderr.
async function icon(id, url, before) {
  if (!url || !ICONS_SHIPPED.has(id)) return null;
  try {
    return await fetchIcon(url);
  } catch (e) {
    if (!(e instanceof Refused) && before) {
      console.error(`${id}: icon not fetched (${reason(e)}), the snapshot's kept`);
      return before;
    }
    console.error(`${id}: icon left out (${reason(e)})`);
    return null;
  }
}

// The icons the snapshot has now, by agent id (none when it isn't there or can't be read)
function snapshotIcons() {
  try {
    const old = JSON.parse(readFileSync(OUT, "utf8"));
    return new Map(old.agents.filter((a) => isString(a?.id) && isString(a.icon) && a.icon.startsWith(DATA)).map((a) => [a.id, a.icon]));
  } catch {
    return new Map();
  }
}

let registry;
try {
  registry = await (await get(REGISTRY, { redirect: "error" })).json();
} catch (e) {
  console.error(`${REGISTRY}: ${reason(e)}`);
  process.exit(1);
}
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

const before = snapshotIcons();
await Promise.all(agents.map(async (a) => { a.icon = await icon(a.id, a.iconUrl, before.get(a.id)); }));
for (const a of agents) delete a.iconUrl;
const snapshot = { version: registry.version, fetchedAt: new Date().toISOString().slice(0, 10), agents };
mkdirSync(dirname(OUT), { recursive: true });
writeFileSync(OUT, JSON.stringify(snapshot, null, 2) + "\n");
console.log(`core/src/agents/acp/registry.json: ${agents.length} agents of the registry ${registry.version}, ${agents.filter((a) => a.icon).length} icons`);
