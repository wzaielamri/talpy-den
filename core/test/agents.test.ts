import { test } from "node:test";
import * as assert from "node:assert/strict";
import * as fs from "node:fs";
import * as path from "node:path";
import { ACP_CAPABILITIES, acpId, CLAUDE_CODE, isAcp, registryIdOf } from "../src/agents";
import { agentInfo } from "../src/agents/info";
import { agentNameOf, agentOf, capabilitiesOf } from "../src/shared/model";
import type { Group, Session } from "../src/shared/types";
import { repoPath } from "./support/repo";

test("a chat without an agent is Claude Code's", () => {
  assert.equal(agentOf({} as Session), "claude-code");
  assert.equal(agentOf({ agent: "claude-code" } as Session), "claude-code");
  assert.equal(agentOf({ agent: "acp:gemini" }), "acp:gemini");
});

test("a group without an agent has Claude Code's capabilities", () => {
  assert.deepEqual(capabilitiesOf({} as Group), CLAUDE_CODE.capabilities);
});

test("CLAUDE_CODE has every capability", () => {
  assert.equal(CLAUDE_CODE.id, "claude-code");
  assert.equal(CLAUDE_CODE.name, "Claude");
  assert.equal(CLAUDE_CODE.icon, null);
  assert.ok(Object.values(CLAUDE_CODE.capabilities).every((v) => v === true));
  assert.equal(Object.keys(CLAUDE_CODE.capabilities).length, 13);
});

test("an ACP agent answers permission asks and runs on hosts, and nothing else", () => {
  assert.deepEqual(Object.keys(ACP_CAPABILITIES).sort(), Object.keys(CLAUDE_CODE.capabilities).sort());
  const on = Object.entries(ACP_CAPABILITIES).filter(([, v]) => v).map(([k]) => k).sort();
  assert.deepEqual(on, ["permissionAnswers", "sshHosts"]);
});

test("an ACP agent's group has ACP's capabilities, unless the core put its own on it", () => {
  assert.deepEqual(capabilitiesOf({ agent: "acp:gemini" }), ACP_CAPABILITIES);
  const own = { ...ACP_CAPABILITIES, pictures: true };
  assert.deepEqual(capabilitiesOf({ agent: "acp:gemini", capabilities: own }), own);
});

test("agent kinds", () => {
  assert.equal(isAcp("claude-code"), false);
  assert.equal(isAcp("acp:goose"), true);
  assert.equal(isAcp(undefined), false);
  assert.equal(isAcp(null), false);
  assert.equal(acpId("gemini"), "acp:gemini");
  assert.equal(registryIdOf("acp:gemini"), "gemini");
});

test("agentInfo: Claude Code, a registry agent, an unknown one", () => {
  assert.deepEqual(agentInfo("claude-code"), CLAUDE_CODE);
  const gemini = agentInfo("acp:gemini");
  assert.equal(gemini.id, "acp:gemini");
  assert.equal(gemini.name, "Gemini CLI");
  assert.match(gemini.icon ?? "", /^data:image\/svg\+xml;base64,/);
  assert.deepEqual(gemini.capabilities, ACP_CAPABILITIES);
  assert.deepEqual(agentInfo("acp:nobody"), { id: "acp:nobody", name: "nobody", icon: null, capabilities: ACP_CAPABILITIES });
});

test("agentNameOf: the name the core put on it, else the registry id, else Claude", () => {
  assert.equal(agentNameOf({}), "Claude");
  assert.equal(agentNameOf({ agent: "claude-code" }), "Claude");
  assert.equal(agentNameOf({ agent: "acp:gemini" }), "gemini");
  assert.equal(agentNameOf({ agent: "acp:gemini", agentName: "Gemini CLI" }), "Gemini CLI");
});

// The pages bundle core/src/shared/* and core/src/agents.ts: an import of the registry there would ship every
// agent's icon in every page.
const IMPORTED = /(?:from\s+|import\s*\(\s*|import\s+|require\s*\(\s*)["']([^"']+)["']/g;
const REGISTRY = /agents\/(?:acp|info)(?:[/.]|$)/;

function imports(file: string): string[] {
  return [...fs.readFileSync(file, "utf8").matchAll(IMPORTED)].map((m) => m[1]);
}

test("the import finder sees the registry however it's imported", () => {
  const caught = [
    'import { registryAgent } from "../agents/acp/registry";',
    "import type { RegistryAgent } from '../agents/acp/registry';",
    'import {\n  agentInfo,\n} from "./agents/info";',
    'const r = await import("../agents/acp/registry");',
    'export * from "./agents/acp";',
  ];
  for (const line of caught) {
    const src = [...line.matchAll(IMPORTED)].map((m) => m[1]);
    assert.ok(src.some((s) => REGISTRY.test(s)), line);
  }
  for (const s of ["../agents", "./agents", "../agentsList", "./pane"]) assert.ok(!REGISTRY.test(s), s);
});

function tsFiles(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? tsFiles(path.join(dir, e.name)) : e.name.endsWith(".ts") ? [path.join(dir, e.name)] : []);
}

test("no page imports the registry", () => {
  const files = [...tsFiles(repoPath("core", "src", "shared")), repoPath("core", "src", "agents.ts")];
  assert.ok(files.length > 1, "found no files under core/src/shared");
  for (const f of files) {
    const bad = imports(f).filter((s) => REGISTRY.test(s));
    assert.deepEqual(bad, [], `${f} imports ${bad.join(", ")}`);
  }
});
