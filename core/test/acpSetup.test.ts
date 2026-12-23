// An agent that isn't installed, set up where you meet it: the makers' install commands (installs.ts), the terminal's
// shown-first, press-Enter line (setup.ts), and New Chat's offers of a missing agent with its ways in (offers.ts)
import { after, test } from "node:test";
import * as assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CLAUDE_CODE } from "../src/agents";
import { findAgents, forgetFound, type Found } from "../src/agents/acp/find";
import { INSTALL_COMMANDS, installCommandOf, installPageOf, ownFolderCommand } from "../src/agents/acp/installs";
import { AGENT_PATH, HERE, machineKey, type Machine } from "../src/agents/acp/machine";
import { AgentSearch, type SearchDeps } from "../src/agents/acp/offers";
import { FEATURED, ownCommand, packageLaunches, registryAgent, registryAgents, type Launch, type RegistryAgent } from "../src/agents/acp/registry";
import { installLine, installScript, lookedText, notInstalledText, openInstall } from "../src/agents/acp/setup";
import { shellQuote } from "../src/shared/model";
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

// sh runs the line with stdin as given, PATH a folder with a fake npm that notes it ran (and its words) and says its
// global folder is prefix ("": one of yours; none: no npm there), and puts a gemini where it installs to; fails: it doesn't
const runLine = (line: string, stdin: string, o: { shell?: string; prefix?: string; none?: boolean; fails?: boolean } = {}) => {
  const dir = mkdtempSync(join(tmp, "run-"));
  const bin = join(dir, "bin"), home = join(dir, "home");
  mkdirSync(bin);
  mkdirSync(home);
  if (!o.none) {
    writeFileSync(join(bin, "npm"), `#!/bin/sh\n[ "$1" = config ] && { echo "${o.prefix || join(home, ".npm-global")}"; exit; }\nprintf '%s\\n' "$*" >> "${dir}/ran"\n` +
      (o.fails ? "echo EACCES; exit 243\n" : `[ "$3" = --prefix ] && to=$4 || to="${home}/.npm-global"\nmkdir -p "$to/bin"; printf '#!/bin/sh\\n' > "$to/bin/gemini"; chmod 755 "$to/bin/gemini"\n`), { mode: 0o755 });
  }
  const r = spawnSync(o.shell ?? "sh", ["-c", line], { input: stdin, encoding: "utf8", env: { PATH: `${bin}:/usr/bin:/bin`, HOME: home, SHELL: "/bin/cat" } });
  const ran = join(dir, "ran");
  return { out: r.stdout.replaceAll(home, "~"), err: r.stderr, status: r.status, ran: existsSync(ran) ? readFileSync(ran, "utf8").replaceAll(home, "~") : null };
};
const HEAD = "Gemini CLI's install command, from https://github.com/google-gemini/gemini-cli:\n\n  npm install -g @google/gemini-cli\n\n";
const ASK = "Press Enter to run it on this computer. Type anything else, or close this window, to cancel. ";

test("Install…'s terminal shows the maker's command first and runs it only once Enter is pressed: closed (no answer), it doesn't run; then says how it ended", () => {
  const gemini = installCommandOf("gemini")!;
  const script = installScript("Gemini CLI", gemini, "on this computer");
  for (const shell of ["sh", "bash"]) {
    const shown = runLine(script, "", { shell });
    assert.equal(shown.ran, null, `${shell}: no Enter, nothing runs`);
    assert.equal(shown.out, HEAD + ASK);
    const done = runLine(script, "\n", { shell });
    assert.equal(done.ran, "install -g @google/gemini-cli\n", `${shell}: Enter runs the table's command`);
    assert.equal(done.out, `${HEAD}${ASK}\nGemini CLI is installed: ~/.npm-global/bin/gemini\n`);
    for (const typed of ["n\n", "no\n", "y\n", " \n"]) assert.equal(runLine(script, typed, { shell }).ran, null, `${shell}: ${JSON.stringify(typed)} typed: nothing runs`);
  }
  assert.ok(runLine(script, "\n", { fails: true }).out.endsWith(`${ASK}EACCES\n\nThe install command ended with an error (exit status 243).\n`));
  // this computer's: in a subshell, on an agent's PATH (your ~/.profile's and the agents' folders too)
  const { line, at } = installLine({ kind: "local" }, script, () => assert.fail("no ssh here"));
  assert.deepEqual(at, { kind: "local" });
  assert.match(line, /^\(td_login=.*\)$/s);
  assert.ok(!line.includes("unset SSH_AUTH_SOCK"), "your own variables kept here");
  assert.equal(runLine(line, "\n").ran, "install -g @google/gemini-cli\n");
  // the window's own host's: in the home folder there, not the window's (a repository's own .npmrc or packages)
  assert.deepEqual(installLine({ kind: "windowHost" }, script, () => assert.fail("no ssh here")), { line: `(cd || exit; ${AGENT_PATH}${script})`, at: { kind: "windowHost" } });
  // a machine's or a name's words that aren't plain stay out of the line
  const odd = installScript("x'; rm -rf ~; '", gemini, "on $(boom)");
  assert.ok(!odd.includes("boom") && !odd.includes("rm -rf"), odd);
  assert.equal(runLine(odd, "").out.includes("Its install command"), true);
});

test("an npm install where npm's global folder isn't yours to write to goes to ~/.local, said first; with no npm there, that's said and nothing runs", { skip: process.getuid?.() === 0 }, () => {
  const script = installScript("Gemini CLI", installCommandOf("gemini")!, "on this computer");
  const r = runLine(script, "\n", { prefix: "/usr" }); // (root's)
  assert.equal(r.ran, "install -g --prefix ~/.local @google/gemini-cli\n");
  assert.ok(r.out.startsWith(`${HEAD.replace("install -g ", 'install -g --prefix "$HOME/.local" ')}Your account can't write to npm's global folder on this computer, so this installs it in ~/.local instead.\n\n`), r.out);
  assert.ok(r.out.endsWith("\nGemini CLI is installed: ~/.local/bin/gemini\n"));
  assert.equal(ownFolderCommand(installCommandOf("pi-acp")!.command), 'npm install -g --prefix "$HOME/.local" @earendil-works/pi-coding-agent && npm install -g --prefix "$HOME/.local" pi-acp');
  assert.equal(ownFolderCommand(installCommandOf("goose")!.command), null, "a maker's script has a folder of its own");
  // (npm looked for on the PATH there, which this computer's own npm may be on: a script with a PATH of its own)
  const none = runLine(`PATH=/nowhere; ${script}`, "\n", { none: true });
  assert.equal(none.out, "Gemini CLI's install command needs npm, which comes with Node.js, and npm isn't found on this computer. Install Node.js there first.\n");
});

test("Install…'s terminal on this computer calls an agent installed only where Talpy Den finds it: in a folder ~/.profile alone puts on the PATH, it says so", async () => {
  const dir = mkdtempSync(join(tmp, "own-"));
  const bin = join(dir, "bin"), home = join(dir, "home");
  const PATH = `${bin}:/usr/bin:/bin`;
  mkdirSync(bin);
  mkdirSync(home);
  writeFileSync(join(home, ".profile"), 'PATH="$HOME/.npm-packages/bin:$PATH"\n');
  const install = async (to: string, path = PATH) => {
    writeFileSync(join(bin, "npm"), `#!/bin/sh\n[ "$1" = config ] && { echo ${shellQuote(to)}; exit; }\nto=${shellQuote(to)}\nmkdir -p "$to/bin"; printf '#!/bin/sh\\n' > "$to/bin/gemini"; chmod 755 "$to/bin/gemini"\n`, { mode: 0o755 });
    const terminals = new FakeTerminals();
    await openInstall({ place: () => ({ kind: "local" }), sshLine: () => assert.fail("no ssh here"), terminals, path: () => path }, "gemini", "Gemini CLI");
    const r = spawnSync("sh", ["-c", terminals.runs[0].command], { input: "\n", encoding: "utf8", env: { PATH: path, HOME: home, SHELL: "/bin/cat" } });
    forgetFound();
    const found = await findAgents(HERE, [gemini], { env: { PATH: path, HOME: home }, backendJson: async () => null });
    return { said: r.stdout.slice(r.stdout.indexOf(ASK) + ASK.length).replaceAll(home, "~"), found: found.map((f) => f.path.replace(home, "~")) };
  };
  assert.deepEqual(await install(join(home, ".npm-packages")), { found: [], said: "\nThe install command finished: ~/.npm-packages/bin/gemini\n" +
    "Talpy Den doesn't look in that folder. Add it to the PATH your desktop session starts with, then sign out and in again.\n" });
  // (a folder of its own PATH, whatever its name)
  assert.deepEqual(await install(join(home, "it's $(here)"), `${bin}:${join(home, "it's $(here)")}/bin:/usr/bin:/bin`),
    { found: ["~/it's $(here)/bin/gemini"], said: "\nGemini CLI is installed: ~/it's $(here)/bin/gemini\n" });
  assert.deepEqual(await install(join(home, ".npm-global")), { found: ["~/.npm-global/bin/gemini"], said: "\nGemini CLI is installed: ~/.npm-global/bin/gemini\n" });
});

test("Install…'s terminal on a host stays at a shell there once it ran, whatever it came to, and closes when cancelled; OpenCode's says what works from here", () => {
  const entry = { command: "true", bin: "gemini", source: "https://example.org/" };
  const script = installScript("OpenCode", entry, "on lab", { there: true, failed: "Another way." });
  const ran = runLine(script, "\nstill here\n");   // (the shell there: cat, given what's typed next)
  assert.ok(ran.out.endsWith("The install command finished, but Talpy Den doesn't find gemini on lab.\nAnother way.\n\nThis is a shell on lab now. Type exit to close it.\nstill here\n"), ran.out);
  assert.equal(ran.status, 0, "its terminal here closes with it");
  const cancelled = runLine(script, "n\nstill here\n");
  assert.deepEqual([cancelled.status, cancelled.out.includes("shell")], [0, false]);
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
  assert.equal(await openInstall(ports, "opencode", "OpenCode", "docker:web@lab"), "");
  assert.equal(await openInstall(ports, CLAUDE_CODE.id, "Claude Code"), "");
  assert.equal(await openInstall(ports, "cursor", "Cursor"), "Talpy Den has no install command for Cursor.");
  assert.deepEqual(terminals.runs.map((r) => [r.key, r.name, r.place, r.opts]), [
    ["agent-install|lab|gemini", "install", { kind: "local" }, { private: true, agent: "Gemini CLI" }],
    ["agent-install|docker:web@lab|opencode", "install", { kind: "local" }, { private: true, agent: "OpenCode" }],
    [`agent-install||${CLAUDE_CODE.id}`, "install", { kind: "local" }, { private: true, agent: "Claude Code" }],
  ]);
  // there: on the PATH an agent's start finds it on, no SSH agent's socket or X display; its terminal here closes after
  assert.deepEqual(lines.map(([h, c]) => [h, c.startsWith(AGENT_PATH), c.includes("This is a shell"), c.includes("can send a copy of OpenCode from this computer")]),
    [["lab", true, true, false], ["docker:web@lab", true, true, true]]);
  assert.equal(terminals.runs[0].command, "ssh -o ForwardX11=no -o ForwardAgent=no -t lab … && exit");
  assert.match(lines[0][1], /Press Enter to run it on lab\. Type anything else, or close/);
  assert.match(lines[1][1], /Press Enter to run it in web on lab\. Type anything else, or close/);
  assert.match(terminals.runs[2].command, /\[ -z "\$td_go" \]; then \{ curl -fsSL https:\/\/claude\.ai\/install\.sh \| bash; \};/);
  assert.ok(!terminals.runs[2].command.includes("This is a shell"), "here its terminal stays at yours");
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
