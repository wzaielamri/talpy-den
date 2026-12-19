// An agent that isn't installed, set up where you meet it: the makers' install commands (installs.ts), the terminal's
// shown-first, press-Enter line (setup.ts), and New chat's offers of a missing agent with its ways in (offers.ts)
import { after, test } from "node:test";
import * as assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CLAUDE_CODE } from "../src/agents";
import { forgetFound, type Found } from "../src/agents/acp/find";
import { INSTALL_COMMANDS, installCommandOf, installPageOf } from "../src/agents/acp/installs";
import { AGENT_PATH, machineKey, type Machine } from "../src/agents/acp/machine";
import { AgentSearch, type SearchDeps } from "../src/agents/acp/offers";
import { FEATURED, ownCommand, packageLaunches, registryAgent, registryAgents, type Launch, type RegistryAgent } from "../src/agents/acp/registry";
import { installLine, installScript, lookedText, notInstalledText, openInstall } from "../src/agents/acp/setup";
import { runNote } from "../src/shared/newChat";
import { FakeTerminals } from "./support/fakePorts";

const tmp = mkdtempSync(join(tmpdir(), "acp-setup-"));
after(() => rmSync(tmp, { recursive: true, force: true }));

test("the install commands: each for an agent of the registry (or Claude Code), installing the very command Talpy Den looks for, from its maker's https page", () => {
  for (const [id, e] of Object.entries(INSTALL_COMMANDS)) {
    if (id === CLAUDE_CODE.id) {
      assert.equal(e.bin, "claude");
    } else {
      const a = registryAgent(id);
      assert.ok(a, `${id}: an agent of the registry`);
      assert.equal(e.bin, ownCommand(a!)?.bin, `${id}: installs the command looked for`);
    }
    assert.match(e.source, /^https:\/\/[a-z0-9.-]+\//, `${id}: its maker's page`);
    assert.doesNotMatch(e.command, /[\x00-\x1f\x7f]/, `${id}: one plain line`);
    assert.match(e.command, /^(npm install -g |curl -[A-Za-z]+ https:\/\/)/, `${id}: npm, or the maker's script`);
  }
  // (Codex's ACP command is codex-acp, the adapter's own package)
  assert.equal(installCommandOf("codex-acp")?.command, "npm install -g @agentclientprotocol/codex-acp");
  // every featured agent but Kimi Code has one; each agent without one still has a way in: its page, or its package
  assert.deepEqual(FEATURED.filter((id) => !installCommandOf(id)), ["kimi-code"]);
  for (const a of registryAgents()) assert.ok(installCommandOf(a.id) || installPageOf(a) || packageLaunches(a).length, `${a.id}: a way in`);
  assert.equal(installCommandOf("cursor"), undefined, "no command confirmed: Install Page");
  assert.equal(installCommandOf("toString"), undefined);
});

// sh runs the line with stdin as given, PATH a folder with a fake npm that notes it ran (and its words)
const runLine = (line: string, stdin: string, shell = "sh") => {
  const dir = mkdtempSync(join(tmp, "run-"));
  const bin = join(dir, "bin");
  mkdirSync(bin);
  writeFileSync(join(bin, "npm"), `#!/bin/sh\nprintf '%s\\n' "$*" > "${dir}/ran"\n`, { mode: 0o755 });
  const r = spawnSync(shell, ["-c", line], { input: stdin, encoding: "utf8", env: { PATH: `${bin}:/usr/bin:/bin`, HOME: join(dir, "home") } });
  return { out: r.stdout, err: r.stderr, ran: existsSync(join(dir, "ran")) ? spawnSync("cat", [join(dir, "ran")], { encoding: "utf8" }).stdout : null };
};

test("Install…'s terminal shows the maker's command first and runs it only once Enter is pressed: closed (no answer), it doesn't run", () => {
  const gemini = installCommandOf("gemini")!;
  const script = installScript("Gemini CLI", gemini, "on this computer");
  for (const shell of ["sh", "bash"]) {
    const shown = runLine(script, "", shell);
    assert.equal(shown.ran, null, `${shell}: no Enter, nothing runs`);
    assert.equal(shown.out, "Gemini CLI's install command, from https://github.com/google-gemini/gemini-cli:\n\n  npm install -g @google/gemini-cli\n\n" +
      "Press Enter to run it on this computer. Type anything else, or close this window, to cancel. ");
    assert.equal(runLine(script, "\n", shell).ran, "install -g @google/gemini-cli\n", `${shell}: Enter runs the table's command`);
    for (const typed of ["n\n", "no\n", "y\n", " \n"]) assert.equal(runLine(script, typed, shell).ran, null, `${shell}: ${JSON.stringify(typed)} typed: nothing runs`);
  }
  // this computer's: in a subshell, on an agent's PATH (your ~/.profile's and the agents' folders too)
  const { line, at } = installLine({ kind: "local" }, script, () => assert.fail("no ssh here"));
  assert.deepEqual(at, { kind: "local" });
  assert.match(line, /^\(td_login=.*\)$/s);
  assert.ok(!line.includes("unset SSH_AUTH_SOCK"), "your own variables kept here");
  assert.equal(runLine(line, "\n").ran, "install -g @google/gemini-cli\n");
  // the command, exactly the table's, after the Enter
  assert.ok(script.endsWith(`IFS= read -r td_go && [ -z "$td_go" ] && { ${gemini.command}; }`));
  // a machine's or a name's words that aren't plain stay out of the line
  const odd = installScript("x'; rm -rf ~; '", gemini, "on $(boom)");
  assert.ok(!odd.includes("boom") && !odd.includes("rm -rf"), odd);
  assert.equal(runLine(odd, "").out.includes("Its install command"), true);
});

test("Install…'s terminal on a host goes over ssh without agent or X forwarding, a container's through its exec; this computer's runs here", async () => {
  const terminals = new FakeTerminals();
  const lines: [string, string][] = [];
  const ports = {
    place: (h?: string) => (h ? { kind: "ssh" as const, host: h } : { kind: "local" as const }),
    sshLine: (place: { kind: string; host?: string }, command: string) => (lines.push([place.host ?? "", command]), `ssh -o ForwardX11=no -o ForwardAgent=no -t ${place.host} …`),
    terminals,
  };
  assert.equal(await openInstall(ports, "gemini", "Gemini CLI", "lab"), "");
  assert.equal(await openInstall(ports, "goose", "Goose", "docker:web@lab"), "");
  assert.equal(await openInstall(ports, CLAUDE_CODE.id, "Claude Code"), "");
  assert.equal(await openInstall(ports, "cursor", "Cursor"), "Talpy Den has no install command for Cursor.");
  assert.deepEqual(terminals.runs.map((r) => [r.key, r.name, r.place, r.opts]), [
    ["agent-install|lab|gemini", "install", { kind: "local" }, { private: true, agent: "Gemini CLI" }],
    ["agent-install|docker:web@lab|goose", "install", { kind: "local" }, { private: true, agent: "Goose" }],
    [`agent-install||${CLAUDE_CODE.id}`, "install", { kind: "local" }, { private: true, agent: "Claude Code" }],
  ]);
  // there: on the PATH an agent's start finds it on, no SSH agent's socket or X display
  assert.deepEqual(lines.map(([h, c]) => [h, c.startsWith(AGENT_PATH), c.endsWith(`IFS= read -r td_go && [ -z "$td_go" ] && { ${installCommandOf(h === "lab" ? "gemini" : "goose")!.command}; }`)]),
    [["lab", true, true], ["docker:web@lab", true, true]]);
  assert.match(lines[0][1], /Press Enter to run it on lab\. Type anything else, or close/);
  assert.match(lines[1][1], /Press Enter to run it in web on lab\. Type anything else, or close/);
  assert.match(terminals.runs[2].command, /IFS= read -r td_go && \[ -z "\$td_go" \] && \{ curl -fsSL https:\/\/claude\.ai\/install\.sh \| bash; \}\)$/);
});

test("the words of a missing agent's ways in", () => {
  assert.equal(notInstalledText("Gemini CLI", ""), "Gemini CLI isn't installed on this computer.");
  assert.equal(notInstalledText("Gemini CLI", "lab"), "Gemini CLI isn't installed on lab.");
  assert.equal(notInstalledText("Goose", "docker:web@lab"), "Goose isn't installed in web on lab.");
  assert.equal(runNote("Gemini CLI", "0.73.0", "npx"), "Run with npx starts Gemini CLI 0.73.0 from the npm registry when a chat starts. npx keeps a copy in its cache; nothing else is installed.");
  assert.equal(runNote("Mistral Vibe", "2.0.0", "uvx"), "Run with uvx starts Mistral Vibe 2.0.0 from PyPI when a chat starts. uvx keeps a copy in its cache; nothing else is installed.");
  assert.equal(lookedText("gemini", ""), "Not found: Talpy Den looked for gemini on its PATH, in ~/.local/bin, ~/.npm-global/bin, ~/.bun/bin, " +
    "~/.opencode/bin, ~/.volta/bin and the Node folders of fnm and nvm.");
  assert.match(lookedText("gemini", "lab"), /^Not found on lab: Talpy Den looked for gemini on the PATH ~\/\.profile sets there, in ~\/\.local\/bin, /);
});

// ---------------------------------------------------------------- New chat's offers

const gemini = registryAgent("gemini")!; // npx
const cursor = registryAgent("cursor")!; // a binary alone, no command confirmed

// A search of agents on machines, each answering found (none: nothing), runners found there, your yeses (allowed), and
// what looking again for one agent finds (again: by machine key), each look noted
const searchOf = (agents: string[], machines: string[], o: { found?: Record<string, Found[]>; runners?: Record<string, string[]>; again?: Record<string, Found[] | null> } = {}) => {
  forgetFound();
  const yes = new Set<string>();
  const looks: string[] = [];
  const searches: string[] = [];
  const deps: SearchDeps = {
    env: { PATH: "", HOME: join(tmp, "nohome") }, backendJson: async () => null,
    signedOut: () => false,
    find: async (m) => (searches.push(machineKey(m)), o.found?.[machineKey(m)] ?? []),
    runners: (m) => new Set(o.runners?.[machineKey(m)] ?? []),
    allowed: (a, l) => yes.has(`${a.id}|${a.version}|${l.kind}`),
    allow: (a, l) => void yes.add(`${a.id}|${a.version}|${l.kind}`),
    lookAgain: async (m: Machine, a: RegistryAgent) => {
      looks.push(`${machineKey(m)}|${a.id}`);
      const f = o.again?.[machineKey(m)];
      if (f === null) throw new Error("no answer");
      return f ?? [];
    },
  };
  const search = new AgentSearch(agents.map((id) => `acp:${id}` as never), undefined, machines, deps);
  return { search, yes, looks, searches };
};
const answered = async (s: AgentSearch) => {
  while (s.busy) await new Promise((r) => setTimeout(r, 1));
};
const setupRows = (s: AgentSearch) => s.offers().map((o) => [o.id, o.machine, o.ready, o.setup && { ...o.setup, runner: o.setup.runner?.kind }]);

test("a missing agent is offered on each machine that answered without it, with its ways in: Install… or Install Page, Run with npx where npx is found", async () => {
  const { search } = searchOf(["gemini", "cursor", "goose"], ["", "lab", "box"], {
    found: { lab: [{ agentId: "goose", bin: "goose", path: "/home/u/.local/bin/goose" }] }, runners: { "": ["npx"] },
  });
  await answered(search);
  assert.deepEqual(setupRows(search), [
    ["acp:gemini", "", false, { install: "command", page: installPageOf(gemini), runner: "npx", checking: false }],
    ["acp:gemini", "lab", false, { install: "command", page: installPageOf(gemini), runner: undefined, checking: false }],
    ["acp:gemini", "box", false, { install: "command", page: installPageOf(gemini), runner: undefined, checking: false }],
    ["acp:cursor", "", false, { install: "page", page: installPageOf(cursor), runner: undefined, checking: false }],
    ["acp:cursor", "lab", false, { install: "page", page: installPageOf(cursor), runner: undefined, checking: false }],
    ["acp:cursor", "box", false, { install: "page", page: installPageOf(cursor), runner: undefined, checking: false }],
    ["acp:goose", "", false, { install: "command", page: installPageOf(registryAgent("goose")!), runner: undefined, checking: false }],
    ["acp:goose", "lab", true, undefined],
    ["acp:goose", "box", false, { install: "command", page: installPageOf(registryAgent("goose")!), runner: undefined, checking: false }],
  ]);
  assert.equal(search.nothingToPick, false, "a missing agent with a way in can be picked");
  assert.equal(search.offers()[0].why, "Not installed on this computer");
});

test("Run with npx keeps your yes (the Agents page's own) and the agent can start at once; Check Again looks for that agent there alone", async () => {
  const { search, yes, looks, searches } = searchOf(["gemini", "goose"], ["", "lab"], {
    runners: { "": ["npx"] }, again: { lab: [{ agentId: "goose", bin: "goose", path: "/home/u/.local/bin/goose" }] },
  });
  await answered(search);
  let told = 0;
  search.onDidChange(() => told++);
  assert.equal(await search.allowRunner("acp:gemini"), true);
  assert.deepEqual([...yes], [`gemini|${gemini.version}|npx`]);
  const g = search.offers().find((o) => o.id === "acp:gemini" && !o.machine)!;
  assert.deepEqual([g.ready, g.setup, (g.launch as Launch).kind], [true, undefined, "npx"]);
  assert.equal(told, 1);

  const at = search.offers().findIndex((o) => o.id === "acp:goose" && o.machine === "lab");
  await search.checkAgain("acp:goose", "lab", true);
  assert.deepEqual(looks, ["lab|goose"], "one look, that agent there");
  assert.deepEqual(searches.sort(), ["", "lab"], "never a whole search again");
  const goose = search.offers()[at];
  assert.deepEqual([goose.id, goose.machine, goose.ready, goose.command], ["acp:goose", "lab", true, "/home/u/.local/bin/goose"], "found: ready, in its place");
});

test("Check Again that finds nothing says where it looked (asked for); one as the window got the focus back says nothing; a machine that doesn't answer, said", async () => {
  const { search, looks } = searchOf(["gemini"], ["", "lab"], { again: { lab: null } });
  await answered(search);
  await search.checkAgain("acp:gemini", "", false);
  assert.equal(search.offers()[0].setup?.looked, undefined);
  await search.checkAgain("acp:gemini", "", true);
  assert.equal(search.offers()[0].setup?.looked, lookedText("gemini", ""));
  await search.checkAgain("acp:gemini", "lab", true);
  assert.equal(search.offers()[1].setup?.looked, "lab didn't answer.");
  assert.deepEqual(looks, ["|gemini", "|gemini", "lab|gemini"]);
  // a machine that didn't answer the search, or an agent not offered: nothing looked for
  await search.checkAgain("acp:nobody", "", true);
  assert.equal(looks.length, 3);
});

test("while Check Again runs, the offer says so, and a second one isn't started", async () => {
  const { search, looks } = searchOf(["gemini"], [""]);
  await answered(search);
  const one = search.checkAgain("acp:gemini", "", true);
  assert.equal(search.offers()[0].setup?.checking, true);
  await search.checkAgain("acp:gemini", "", true);
  await one;
  assert.deepEqual([looks.length, search.offers()[0].setup?.checking], [1, false]);
});
