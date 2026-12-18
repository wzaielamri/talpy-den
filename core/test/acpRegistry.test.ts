import { test } from "node:test";
import * as assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { FEATURED, ownCommand, packageLaunches, registryAgent, registryAgents } from "../src/agents/acp/registry";
import type { RegistryAgent } from "../src/agents/acp/registry";

test("featured agents come first, in order, and all exist", () => {
  assert.deepEqual(registryAgents().slice(0, 9).map((a) => a.id), [...FEATURED]);
});

test("own commands", () => {
  assert.deepEqual(ownCommand(registryAgent("gemini")!), { bin: "gemini", args: ["--acp"] });
  assert.deepEqual(ownCommand(registryAgent("goose")!), { bin: "goose", args: ["acp"] }); // from binary cmd ./goose
  assert.deepEqual(ownCommand(registryAgent("opencode")!), { bin: "opencode", args: ["acp"] }); // from ./opencode
  assert.deepEqual(ownCommand(registryAgent("mistral-vibe")!), { bin: "vibe-acp", args: [] });
  assert.deepEqual(ownCommand(registryAgent("cursor")!), { bin: "cursor-agent", args: ["acp"] });
  assert.equal(ownCommand(registryAgent("antigravity-acp")!), null); // SHARED_NAMES
  assert.equal(ownCommand(registryAgent("kimi")!), null); // SHARED_NAMES: kimi-code's `kimi acp`
});

test("npx launches are pinned and need a yes", () => {
  const pkg = registryAgent("gemini")!.distribution.npx!.package;
  assert.match(pkg, /^@google\/gemini-cli@\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/);
  const [l] = packageLaunches(registryAgent("gemini")!);
  assert.equal(l.kind, "npx");
  assert.equal(l.needsYes, true);
  assert.deepEqual(l.argv, ["npx", "-y", pkg, "--acp"]);
  assert.equal(l.shown, `npx -y ${pkg} --acp`);
});

test("a launch's env is in the line it shows", () => {
  const fast = registryAgent("fast-agent")!; // uvx, with FAST_AGENT_MODEL in its env
  const [l] = packageLaunches(fast);
  assert.equal(l.kind, "uvx");
  assert.deepEqual(l.env, fast.distribution.uvx!.env);
  assert.equal(l.shown, `env FAST_AGENT_MODEL=${fast.distribution.uvx!.env!.FAST_AGENT_MODEL} ${l.argv.join(" ")}`);
  const quoted: RegistryAgent = { ...fast, distribution: { npx: { package: "p@1.0.0", args: ["a b"], env: { K: "v w" } } } };
  assert.equal(packageLaunches(quoted)[0].shown, "env 'K=v w' npx -y p@1.0.0 'a b'");
});

test("the snapshot can't be changed through what it hands out", () => {
  const gemini = registryAgent("gemini")!;
  assert.ok(Object.isFrozen(gemini) && Object.isFrozen(gemini.distribution.npx!.args));
  assert.ok(Object.isFrozen(registryAgents()[0]));
});

// (an icon is its maker's logo: shipped only for the agents the tool names, whose makers' terms allow it; none yet)
test("the legacy alias is gone; icons are data URLs, only the ones whose terms allow shipping them, else null", () => {
  assert.equal(registryAgent("opencode-v2"), undefined);
  const src = readFileSync(join(__dirname, "../../../tools/acp-registry.mjs"), "utf8");
  const shipped = new Set<string>(JSON.parse(/const ICONS_SHIPPED = new Set\((\[[^\]]*\])\)/.exec(src)![1]));
  for (const a of registryAgents()) {
    assert.ok(a.icon === null || /^data:image\/svg\+xml;base64,[A-Za-z0-9+/=]+$/.test(a.icon), a.id);
    assert.ok(a.icon === null || shipped.has(a.id), `${a.id}: an icon whose terms aren't known`);
  }
});

test("the tool's featured list is the core's", () => {
  const src = readFileSync(join(__dirname, "../../../tools/acp-registry.mjs"), "utf8");
  assert.deepEqual(JSON.parse(/const FEATURED = (\[[^\]]*\])/.exec(src)![1]), [...FEATURED]);
});

// (the third-party notices say where the snapshot is from: where the tool takes it)
test("the notices name the registry's address the tool takes the snapshot from", () => {
  const tool = readFileSync(join(__dirname, "../../../tools/acp-registry.mjs"), "utf8");
  const notices = readFileSync(join(__dirname, "../../../tools/notices.mjs"), "utf8");
  const url = /^const REGISTRY = ("[^"]+");$/m.exec(tool)?.[1];
  assert.ok(url?.startsWith('"https://'), "the tool's REGISTRY");
  assert.equal(/^const REGISTRY_URL = ("[^"]+");$/m.exec(notices)?.[1], url);
});

// (the registry and the icons from their own https URLs: no redirect followed, whose hops could leave https)
test("the tool follows no redirect", () => {
  const tool = readFileSync(join(__dirname, "../../../tools/acp-registry.mjs"), "utf8");
  assert.deepEqual([...tool.matchAll(/(?<![.\w])get\(([^)]*)\)/g)].map((m) => m[1]).filter((a) => !a.startsWith("url, init")), ['url, { redirect: "error" }', 'REGISTRY, { redirect: "error" }']);
});
