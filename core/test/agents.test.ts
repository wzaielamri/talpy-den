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
  assert.equal(Object.keys(CLAUDE_CODE.capabilities).length, 14);
  assert.equal(CLAUDE_CODE.capabilities.reviewActs, true);   // (its Review tab's Diff, Open all, Commit and Mark Reviewed)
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

test("the shared capability sets can't be changed: frozen, and read-only in their types", () => {
  assert.ok(Object.isFrozen(CLAUDE_CODE) && Object.isFrozen(CLAUDE_CODE.capabilities) && Object.isFrozen(ACP_CAPABILITIES));
  // (npm run check fails if these compile; never called)
  const change = () => {
    // @ts-expect-error read-only
    capabilitiesOf({}).pictures = false;
    // @ts-expect-error read-only
    agentInfo("acp:gemini").capabilities.pictures = true;
  };
  void change;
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
  assert.equal(gemini.icon, null, "(its maker's logo isn't shipped)");
  assert.deepEqual(gemini.capabilities, ACP_CAPABILITIES);
  assert.deepEqual(agentInfo("acp:nobody"), { id: "acp:nobody", name: "nobody", icon: null, capabilities: ACP_CAPABILITIES });
});

test("agentNameOf: the name the core put on it, else the registry id, else Claude", () => {
  assert.equal(agentNameOf({}), "Claude");
  assert.equal(agentNameOf({ agent: "claude-code" }), "Claude");
  assert.equal(agentNameOf({ agent: "acp:gemini" }), "gemini");
  assert.equal(agentNameOf({ agent: "acp:gemini", agentName: "Gemini CLI" }), "Gemini CLI");
});

// The pages bundle core/src/shared/*, core/src/agents.ts and vscode/webview/**: the registry reached from there, by an
// import of it or of a file that imports it, would ship every agent's icon in every page.

// A file's imports, each with whether esbuild keeps it: it erases `import type …`, `export type …` and braces whose
// every name is a `type …`; side-effect imports, import(…) and require(…) stay
// (minified too: `import{a}from"./x"`, `export*from"./x"`, `import"./x"`)
const FROM = /\b(?:import|export)(?=[\s{*])\s*(type(?:\s+|(?=[{*])))?((?:[\w$]+\s*,\s*)?(?:\{[^{}]*\}|\*(?:\s*as\s+[\w$]+)?)|[\w$]+)\s*from\s*["']([^"']+)["']/g;
const BARE = /(?:\bimport\s*\(\s*|\bimport\s*|\brequire\s*\(\s*)["']([^"']+)["']/g;
const REGISTRY = /agents\/(?:acp|info)(?:[/.]|$)/;

function importsIn(src: string): { spec: string; kept: boolean }[] {
  const typeNames = (clause: string) => {
    const names = /^\{([^{}]*)\}$/.exec(clause)?.[1].split(",").map((n) => n.trim()).filter(Boolean);
    return !!names?.length && names.every((n) => /^type\s/.test(n));
  };
  return [
    ...[...src.matchAll(FROM)].map(([, type, clause, spec]) => ({ spec, kept: !type && !typeNames(clause) })),
    ...[...src.matchAll(BARE)].map(([, spec]) => ({ spec, kept: true })),
  ];
}

test("the import finder sees the registry however it's imported, and which imports esbuild keeps", () => {
  const kept = [
    'import { registryAgent } from "../agents/acp/registry";',
    'import {\n  agentInfo,\n} from "./agents/info";',
    'const r = await import("../agents/acp/registry");',
    'const r = require("../agents/acp/registry");',
    'import "../agents/acp/registry";',
    'export * from "./agents/acp";',
    'export { agentInfo } from "./agents/info";',
    'import { type RegistryAgent, registryAgent } from "../agents/acp/registry";',
    'import info, { type AgentInfo } from "./agents/info";',
    'import{agentInfo}from"./agents/info";',
    'export*from"./agents/acp";',
    'import"../agents/acp/registry";',
  ];
  for (const line of kept) assert.ok(importsIn(line).some((i) => i.kept && REGISTRY.test(i.spec)), line);
  const typeOnly = [
    "import type { RegistryAgent } from '../agents/acp/registry';",
    'import type Info from "./agents/info";',
    'export type { RegistryAgent } from "../agents/acp/registry";',
    'import { type RegistryAgent, type Launch } from "../agents/acp/registry";',
    'import type{RegistryAgent}from"../agents/acp/registry";',
  ];
  for (const line of typeOnly) {
    const found = importsIn(line);
    assert.ok(found.length === 1 && REGISTRY.test(found[0].spec) && !found[0].kept, line);
  }
  // (a type-only statement doesn't swallow the one after it)
  assert.deepEqual(importsIn('export type { A } from "./a"\nimport { b } from "./agents/info"'), [
    { spec: "./a", kept: false },
    { spec: "./agents/info", kept: true },
  ]);
  for (const s of ["../agents", "./agents", "../agentsList", "./pane"]) assert.ok(!REGISTRY.test(s), s);
});

function sourceFiles(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? sourceFiles(path.join(dir, e.name)) : /\.tsx?$/.test(e.name) ? [path.join(dir, e.name)] : []);
}

test("no page imports the registry", () => {
  const files = [...sourceFiles(repoPath("core", "src", "shared")), repoPath("core", "src", "agents.ts")];
  assert.ok(files.length > 1, "found no files under core/src/shared");
  for (const f of files) {
    const bad = importsIn(fs.readFileSync(f, "utf8")).filter((i) => REGISTRY.test(i.spec)).map((i) => i.spec);
    assert.deepEqual(bad, [], `${f} imports ${bad.join(", ")}`);
  }
});

const SRC = repoPath("core", "src");
const ACP = path.join(SRC, "agents", "acp") + path.sep;
const INFO = path.join(SRC, "agents", "info.ts");
// What the walk reads; files elsewhere (the widget's .mjs, vscode/vendor's copies of them, pictures) import nothing of
// the core's, so a chain ends there
const PRELOAD = repoPath("app", "src", "preload");
const READ = [SRC, repoPath("vscode", "webview"), PRELOAD].map((d) => d + path.sep);

// (in esbuild's order: .tsx before .ts)
function resolved(p: string): string | undefined {
  return [p, `${p}.tsx`, `${p}.ts`, path.join(p, "index.tsx"), path.join(p, "index.ts")].find(
    (f) => fs.statSync(f, { throwIfNoEntry: false })?.isFile());
}

// The first chain of kept relative imports from a page's file to the registry or agents/info.ts, else null
function registryChain(pages: string[]): string[] | null {
  const via = new Map<string, string | null>(pages.map((f) => [f, null]));
  const queue = [...pages];
  for (const file of queue) {
    for (const { spec, kept } of importsIn(fs.readFileSync(file, "utf8"))) {
      if (!kept || !spec.startsWith(".")) continue;
      const p = path.resolve(path.dirname(file), spec);
      const to = resolved(p);
      const read = READ.some((d) => p.startsWith(d));
      assert.ok(to || !read, `${file}: found no ${spec}`); // (a walk that loses a file proves nothing)
      if (!to || via.has(to)) continue;
      via.set(to, file);
      if (to.startsWith(ACP) || to === INFO) {
        const chain = [to];
        for (let f = via.get(to); f; f = via.get(f)) chain.unshift(f);
        return chain.map((f) => path.relative(repoPath(), f));
      }
      if (read && /\.(?:tsx?|m?js)$/.test(to)) queue.push(to);
    }
  }
  return null;
}

test("no page reaches the registry through the imports esbuild keeps", () => {
  const pages = [
    ...sourceFiles(repoPath("core", "src", "shared")),
    repoPath("core", "src", "agents.ts"),
    ...sourceFiles(repoPath("vscode", "webview")),
    ...sourceFiles(PRELOAD), // (the app's preload runs in its pages too)
  ];
  const chain = registryChain(pages);
  assert.equal(chain, null, chain?.join(" → "));
});
