import { test } from "node:test";
import * as assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { FEATURED, ownCommand, packageLaunches, registryAgent, registryAgents } from "../src/agents/acp/registry";

test("featured agents come first, in order, and all exist", () => {
  assert.deepEqual(registryAgents().slice(0, 9).map((a) => a.id), [...FEATURED]);
});

test("own commands", () => {
  assert.deepEqual(ownCommand(registryAgent("gemini")!), { bin: "gemini", args: ["--acp"] });
  assert.deepEqual(ownCommand(registryAgent("goose")!), { bin: "goose", args: ["acp"] }); // from binary cmd ./goose
  assert.deepEqual(ownCommand(registryAgent("mistral-vibe")!), { bin: "vibe-acp", args: [] });
  assert.deepEqual(ownCommand(registryAgent("cursor")!), { bin: "cursor-agent", args: ["acp"] });
  assert.equal(ownCommand(registryAgent("antigravity-acp")!), null); // SHARED_NAMES
});

test("npx launches are pinned and need a yes", () => {
  const [l] = packageLaunches(registryAgent("gemini")!);
  assert.equal(l.kind, "npx");
  assert.equal(l.needsYes, true);
  assert.deepEqual(l.argv, ["npx", "-y", "@google/gemini-cli@0.73.0", "--acp"]);
});

test("the legacy alias is gone; icons are data URLs or null", () => {
  assert.equal(registryAgent("opencode-v2"), undefined);
  for (const a of registryAgents()) assert.ok(a.icon === null || a.icon.startsWith("data:image/svg+xml;base64,"));
});

test("the tool's featured list is the core's", () => {
  const src = readFileSync(join(__dirname, "../../../tools/acp-registry.mjs"), "utf8");
  assert.deepEqual(JSON.parse(/const FEATURED = (\[[^\]]*\])/.exec(src)![1]), [...FEATURED]);
});
