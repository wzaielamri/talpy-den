import { afterEach, beforeEach, mock, test } from "node:test";
import * as assert from "node:assert/strict";
import { chmodSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AGENT_DIRS, agentDirs, HERE, machineKey, machineOf, runLine } from "../src/agents/acp/machine";
import type { MachineDeps } from "../src/agents/acp/machine";
import { askFirst, COPY_ID, copyPath, findAgents, forgetFound, foundKept, GENERIC_NAMES, launchOf, launchThere, lookAgain, openCodeIn, OPENCODE_VERSION, runnersKept, SHIM_GLOBS, SHIMMED } from "../src/agents/acp/find";
import { commandLine, packageLaunches, registryAgent } from "../src/agents/acp/registry";

const gemini = registryAgent("gemini")!;
const goose = registryAgent("goose")!; // binary only
const opencode = registryAgent("opencode")!;
const lab = machineOf("lab");
const OLLAMA = "http://127.0.0.1:11434";
const NVM = "/home/u/.nvm/versions/node/v20.11.0/bin";

let tmp = "";
beforeEach(() => {
  tmp = mkdtempSync(join(tmpdir(), "acp-find-"));
  forgetFound();
});
afterEach(() => {
  mock.timers.reset();
  rmSync(tmp, { recursive: true, force: true });
});

// deps whose backend answers with answer(argv), each call noted
function deps(env: NodeJS.ProcessEnv, answer: (argv: string[]) => unknown = () => null) {
  const calls: [string[], number][] = [];
  const d: MachineDeps = {
    env,
    backendJson: async (argv, timeoutMs) => {
      calls.push([argv, timeoutMs]);
      return answer(argv);
    },
  };
  return { ...d, calls };
}

// An executable file (or a plain one) at dir/name
function put(dir: string, name: string, runs = true): string {
  mkdirSync(dir, { recursive: true });
  const path = join(dir, name);
  writeFileSync(path, "#!/bin/sh\n");
  chmodSync(path, runs ? 0o755 : 0o644);
  return path;
}

test("machines and their keys", () => {
  assert.equal(machineKey(HERE), "");
  assert.deepEqual(machineOf(""), HERE);
  assert.deepEqual(machineOf("docker:web@lab"), { kind: "remote", ident: "docker:web@lab" });
  assert.equal(machineKey(machineOf("docker:web@lab")), "docker:web@lab");
});

test("a command here runs as it is, in the process env with the overrides", async () => {
  const home = join(tmp, "home"); // (with nothing installed)
  const d = deps({ PATH: "/usr/bin", HOME: home });
  assert.deepEqual(await runLine(HERE, ["gemini", "--acp"], {}, d), {
    file: "gemini",
    args: ["--acp"],
    env: { PATH: "/usr/bin", HOME: home },
  });
  assert.deepEqual((await runLine(HERE, ["gemini", "--acp"], { OLLAMA_HOST: OLLAMA }, d)).env, {
    PATH: "/usr/bin",
    HOME: home,
    OLLAMA_HOST: OLLAMA,
  });
  // (a command by its path: its folder first on PATH, so the node beside it is the one it gets)
  assert.equal((await runLine(HERE, [`${NVM}/gemini`, "--acp"], {}, d)).env.PATH, `${NVM}:/usr/bin`);
  assert.equal((await runLine(HERE, [`${NVM}/gemini`], {}, deps({ HOME: home }))).env.PATH, NVM);
  // (not one in a system folder: /usr/bin doesn't move before your own folders)
  assert.equal((await runLine(HERE, ["/usr/bin/gemini", "--acp"], {}, deps({ PATH: "/bin", HOME: home }))).env.PATH, "/bin");
  // (PATH's absolute folders alone: an empty or relative entry is the working folder; none left, the C library's own)
  assert.equal((await runLine(HERE, ["gemini", "--acp"], {}, deps({ PATH: ":/usr/bin:bin::./x:", HOME: home }))).env.PATH, "/usr/bin");
  assert.equal((await runLine(HERE, ["gemini", "--acp"], {}, deps({ PATH: "rel", HOME: home }))).env.PATH, "/usr/bin:/bin");
  assert.equal((await runLine(HERE, ["gemini", "--acp"], { PATH: ":/opt/x" }, d)).env.PATH, "/opt/x", "an override's too");
  assert.equal(d.calls.length, 0);
});

test("here as on a host: nvm's, fnm's and Volta's folders after PATH, to find an agent and to run one", async () => {
  // (Talpy Den's service has a PATH without them: nvm sets its own in ~/.bashrc)
  const home = join(tmp, "home");
  const v18 = join(home, ".nvm", "versions", "node", "v18.20.0", "bin");
  const v20 = join(home, ".nvm", "versions", "node", "v20.11.0", "bin");
  const volta = join(home, ".volta", "bin");
  mkdirSync(v18, { recursive: true });
  mkdirSync(volta, { recursive: true });
  const stub = put(v20, "gemini");
  assert.deepEqual(await findAgents(HERE, [gemini], deps({ PATH: "", HOME: home })), [
    { agentId: "gemini", bin: "gemini", path: stub },
  ]);
  const npx = launchOf(gemini, undefined, undefined)!;
  const d = deps({ PATH: "/usr/bin", HOME: home });
  assert.equal((await runLine(HERE, npx.argv, npx.env, d)).env.PATH, ["/usr/bin", volta, v20, v18].join(":"));
  assert.equal((await runLine(HERE, [stub, "--acp"], {}, d)).env.PATH, [v20, "/usr/bin", volta, v18].join(":"));
  assert.equal((await runLine(HERE, npx.argv, {}, deps({ PATH: `${volta}:/usr/bin`, HOME: home }))).env.PATH,
    [volta, "/usr/bin", v20, v18].join(":"));
});

test("nvm's versions newest first, by number; other names left out", async () => {
  const home = join(tmp, "home");
  const node = join(home, ".nvm", "versions", "node");
  for (const v of ["v9.0.0", "v18.20.0", "v22.1.0", "v20.9.0", "v20.11.0", "lts", "v20"]) mkdirSync(join(node, v, "bin"), { recursive: true });
  assert.deepEqual(
    await agentDirs(home),
    ["v22.1.0", "v20.11.0", "v20.9.0", "v18.20.0", "v9.0.0"].map((v) => join(node, v, "bin")),
  );
  assert.deepEqual(await agentDirs(join(tmp, "nobody")), []);
});

test("the folders searched here are remote.py's for a host", () => {
  const src = readFileSync(join(__dirname, "../../../package/contents/code/remote.py"), "utf8");
  const tuple = /^AGENT_DIRS = \(([^)]*)\)/m.exec(src)![1];
  assert.deepEqual([...tuple.matchAll(/"([^"]*)"/g)].map((m) => m[1]), [...AGENT_DIRS]);
});

test("VS Code's stand-in for copilot isn't the Copilot CLI: looked past for the real one, else not installed; remote.py's patterns, the same", async () => {
  const home = join(tmp, "shimmed");
  const vscode = put(join(home, "code", "bin", "copilot-shim"), "copilot");
  const bin = join(home, "usr-bin"), extension = join(home, "Code", "User", "globalStorage", "github.copilot-chat", "copilotCli");
  mkdirSync(bin, { recursive: true });
  symlinkSync(vscode, join(bin, "copilot"));
  put(extension, "copilot");
  const copilot = registryAgent("github-copilot-cli")!;
  const d = deps({ PATH: `${extension}:${bin}`, HOME: home });
  assert.deepEqual(await findAgents(HERE, [copilot], d), []);
  const real = put(join(home, ".local", "bin"), "copilot");
  forgetFound();
  assert.deepEqual(await findAgents(HERE, [copilot], d), [{ agentId: "github-copilot-cli", bin: "copilot", path: real }]);
  // (a chat of before, recorded with the stand-in's path: opened with the real one)
  const l = await launchThere(HERE, "acp:github-copilot-cli", d, { recorded: { kind: "own", argv: [join(bin, "copilot"), "--acp"], env: {} } });
  assert.deepEqual(l?.argv, [real, "--acp"]);
  forgetFound();
  const src = readFileSync(join(__dirname, "../../../package/contents/code/remote.py"), "utf8");
  const tuple = /^AGENT_SHIMS = \(([^)]*)\)/m.exec(src)![1];
  assert.deepEqual([...tuple.matchAll(/"([^"]*)"/g)].map((m) => m[1]), [...SHIM_GLOBS]);
  assert.ok(src.includes(`AGENT_SHIMMED = "${SHIMMED}"`));
});

test("a command on a host or in a container: remote.py's line, the overrides in its command", async () => {
  const line = ["ssh", "-o", "ServerAliveInterval=15", "-T", "lab", "sh -c 'gemini --acp'"];
  const d = deps({ PATH: "/usr/bin" }, () => ({ argv: line }));
  assert.deepEqual(await runLine(lab, ["gemini", "--acp"], { OLLAMA_HOST: OLLAMA }, d), {
    file: "ssh",
    args: line.slice(1),
    env: { PATH: "/usr/bin" }, // (ssh's own: the overrides are for the agent, there)
  });
  await runLine(lab, ["gemini", "--acp"], {}, d);
  await runLine(machineOf("docker:web"), ["my gemini"], { K: "v w" }, d);
  await runLine(lab, [`${NVM}/gemini`, "--acp"], { OLLAMA_HOST: OLLAMA }, d);
  await runLine(lab, [`${NVM}/gemini`, "--acp"], {}, d);
  await runLine(lab, ["/srv/two words/.nvm/versions/node/v20.11.0/bin/gemini"], {}, d);
  await runLine(lab, ["/home/u/.volta/bin/gemini"], {}, d);
  await runLine(lab, ["/home/u/.local/share/fnm/aliases/default/bin/gemini"], {}, d);
  await runLine(lab, ["/usr/bin/gemini", "--acp"], {}, d);
  await runLine(lab, ["/opt/my tools/agent"], {}, d);
  assert.deepEqual(d.calls, [
    [["remote.py", "--agent-line", "lab", `env OLLAMA_HOST=${OLLAMA} gemini --acp`], 25000],
    [["remote.py", "--agent-line", "lab", "gemini --acp"], 25000],
    [["remote.py", "--agent-line", "docker:web", "env 'K=v w' 'my gemini'"], 25000],
    // (a command in a Node version manager's folder: that folder first on the PATH there, "$PATH" the machine's own)
    [["remote.py", "--agent-line", "lab", `env PATH=${NVM}:"$PATH" OLLAMA_HOST=${OLLAMA} ${NVM}/gemini --acp`], 25000],
    [["remote.py", "--agent-line", "lab", `env PATH=${NVM}:"$PATH" ${NVM}/gemini --acp`], 25000],
    [["remote.py", "--agent-line", "lab", `env 'PATH=/srv/two words/.nvm/versions/node/v20.11.0/bin':"$PATH" '/srv/two words/.nvm/versions/node/v20.11.0/bin/gemini'`], 25000],
    [["remote.py", "--agent-line", "lab", `env PATH=/home/u/.volta/bin:"$PATH" /home/u/.volta/bin/gemini`], 25000],
    [["remote.py", "--agent-line", "lab", `env PATH=/home/u/.local/share/fnm/aliases/default/bin:"$PATH" /home/u/.local/share/fnm/aliases/default/bin/gemini`], 25000],
    // (any other: PATH as it is)
    [["remote.py", "--agent-line", "lab", "/usr/bin/gemini --acp"], 25000],
    [["remote.py", "--agent-line", "lab", "'/opt/my tools/agent'"], 25000],
  ]);
  // what a launch shows is the command that runs there
  const own = launchOf(gemini, { agentId: "gemini", bin: "gemini", path: `${NVM}/gemini` }, undefined)!;
  await runLine(lab, own.argv, own.env, d);
  assert.equal(d.calls.at(-1)![0][3], own.shown);
  assert.equal(own.shown, commandLine(own.argv, own.env));
  const failing = deps({}, () => ({ ok: false, message: "Can't reach lab: Connection timed out" }));
  await assert.rejects(runLine(lab, ["gemini"], {}, failing), /Can't reach lab/);
  await assert.rejects(runLine(lab, ["gemini"], {}, deps({}, () => ({ argv: [] }))), /lab/);
});

test("agents installed here: the first on PATH, without a shell, then the installers' folders", async () => {
  const home = join(tmp, "home");
  const first = put(join(tmp, "a"), "gemini");
  put(join(tmp, "b"), "gemini"); // (later on PATH)
  put(join(tmp, "a"), "goose", false); // (can't run)
  mkdirSync(join(tmp, "b", "opencode")); // (a folder)
  const own = put(join(home, ".opencode", "bin"), "opencode");
  const d = deps({ PATH: `relative:${join(tmp, "a")}::${join(tmp, "b")}`, HOME: home });
  assert.deepEqual(await findAgents(HERE, [gemini, goose, opencode], d), [
    { agentId: "gemini", bin: "gemini", path: first },
    { agentId: "opencode", bin: "opencode", path: own },
  ]);
  assert.equal(d.calls.length, 0);
});

// Talpy Den's copy of OpenCode (Install OpenCode): found with OpenCode's command, for your model servers' agents alone;
// the agent OpenCode is your own OpenCode or none
test("Talpy Den's copy of OpenCode never makes the agent OpenCode found: your servers' agents use your own OpenCode, else the copy; here and on a host", async () => {
  assert.equal(OPENCODE_VERSION, opencode.version);
  const home = join(tmp, "home");
  const d = deps({ PATH: join(tmp, "none"), HOME: home });
  assert.deepEqual(await findAgents(HERE, [opencode], d), []);
  // the copy alone: OpenCode isn't found; the servers' agents have the copy
  const copy = put(join(home, ".local", "share", "talpy-den", "agents", "opencode", OPENCODE_VERSION), "opencode");
  assert.equal(copy, copyPath(home));
  forgetFound();
  let found = await findAgents(HERE, [gemini, opencode], d);
  assert.deepEqual(found, [{ agentId: COPY_ID, bin: "talpy-den:opencode", path: copy }]);
  assert.deepEqual(openCodeIn(found), { path: copy, copy: true });
  assert.equal(await launchThere(HERE, "acp:opencode", d), null, "the agent OpenCode isn't there");
  assert.equal(askFirst(copy, HERE, d.env), false, "installed after your yes");
  // (a path of that shape under another folder than this computer's home is asked about like any other)
  for (const elsewhere of [join(tmp, "other", ".local", "share", "talpy-den", "agents", "opencode", OPENCODE_VERSION, "opencode"),
                           `/tmp/x/.local/share/talpy-den/agents/opencode/${OPENCODE_VERSION}/opencode`])
    assert.equal(askFirst(elsewhere, HERE, d.env), true, elsewhere);
  // (a link there isn't it, nor another version's)
  rmSync(copy);
  put(join(home, ".local", "share", "talpy-den", "agents", "opencode", "0.0.1"), "opencode");
  symlinkSync(join(home, ".local", "share", "talpy-den", "agents", "opencode", "0.0.1", "opencode"), copy);
  forgetFound();
  assert.deepEqual(await findAgents(HERE, [opencode], d), []);
  rmSync(copy);
  put(join(home, ".local", "share", "talpy-den", "agents", "opencode", OPENCODE_VERSION), "opencode");
  // (another version's: the newest of those your servers' chats may run; Talpy Den's own version changed, the copy stays)
  const versions = join(home, ".local", "share", "talpy-den", "agents", "opencode");
  for (const [version, used] of [["2.6.0", "2.6.0"], ["2.10.0", "2.10.0"], ["2.9.9", "2.10.0"], ["3.0.0", "2.10.0"], ["2.11.0-beta.1", "2.11.0-beta.1"], ["2.11.0", "2.11.0"]]) {
    put(join(versions, version), "opencode");
    forgetFound();
    assert.deepEqual((await findAgents(HERE, [opencode], d)).map((f) => f.path), [join(versions, used, "opencode")], version);
  }
  for (const name of readdirSync(versions)) if (name !== OPENCODE_VERSION) rmSync(join(versions, name), { recursive: true });
  // your own and the copy: OpenCode is yours, and so are the servers' agents'
  const own = put(join(home, ".opencode", "bin"), "opencode");
  forgetFound();
  found = await findAgents(HERE, [opencode], d);
  assert.deepEqual(found, [{ agentId: "opencode", bin: "opencode", path: own }, { agentId: COPY_ID, bin: "talpy-den:opencode", path: copy }]);
  assert.deepEqual(openCodeIn(found), { path: own, copy: false });
  assert.deepEqual((await launchThere(HERE, "acp:opencode", d))?.argv, [own, "acp"]);
  // (without OpenCode among the agents searched: no copy looked for)
  forgetFound();
  assert.deepEqual(await findAgents(HERE, [gemini], d), []);

  // on a host: --copy, and its answer
  const there = "/home/u/.local/share/talpy-den/agents/opencode/" + OPENCODE_VERSION + "/opencode";
  let answer: Record<string, unknown> = { found: { opencode: null }, copies: [there.replace(OPENCODE_VERSION, "0.0.1"), there] };
  const r = deps({}, () => answer);
  found = await findAgents(lab, [opencode], r);
  assert.deepEqual(r.calls[0][0], ["remote.py", "--agent-which", "lab", "opencode", "--copy", "opencode"]);
  assert.deepEqual(found, [{ agentId: COPY_ID, bin: "talpy-den:opencode", path: there }]);
  // (there: the copy that host's search found, under its home folder; not another host's, nor another path of that shape)
  assert.equal(askFirst(there, lab, {}), false);
  assert.equal(askFirst(there, machineOf("box"), {}), true);
  assert.equal(askFirst("/srv/x/.local/share/talpy-den/agents/opencode/" + OPENCODE_VERSION + "/opencode", lab, {}), true);
  assert.equal(await launchThere(lab, "acp:opencode", r), null);
  answer = { found: { opencode: "/usr/bin/opencode" }, copies: [there] };
  forgetFound();
  assert.deepEqual(openCodeIn(await findAgents(lab, [opencode], r)), { path: "/usr/bin/opencode", copy: false });
  // (an answer that isn't a copy's path: none)
  for (const odd of ["/etc/passwd", "relative/.local/share/talpy-den/agents/opencode/1/opencode", 42]) {
    answer = { found: { opencode: null }, copies: [odd] };
    forgetFound();
    assert.deepEqual(await findAgents(lab, [opencode], r), [], String(odd));
  }
});

// How an agent starts to open one of its chats or list them, with no launch of the chat's recorded: as New chat would
// start it (your own command here, its own command found there, an npx or uvx launch your yes covers once that runner
// is found); none of them: none
test("how an agent starts to reopen its chats with none recorded: New chat's order", async () => {
  const home = join(tmp, "home");
  const bin = put(join(tmp, "a"), "gemini");
  const yes = { allowed: () => true };
  assert.deepEqual(await launchThere(HERE, "acp:gemini", deps({ PATH: join(tmp, "a"), HOME: home })), launchOf(gemini, { agentId: "gemini", bin: "gemini", path: bin }, undefined));
  forgetFound();
  // (your own command first, though it's installed; here alone)
  assert.deepEqual(await launchThere(HERE, "acp:gemini", deps({ PATH: join(tmp, "a"), HOME: home }), { custom: ["my-gemini", "--acp"] }),
    launchOf(gemini, undefined, ["my-gemini", "--acp"]));
  forgetFound();
  assert.equal(await launchThere(HERE, "acp:gemini", deps({ PATH: join(tmp, "none"), HOME: home })), null, "not installed");
  forgetFound();
  // (its npx launch, once npx is found and your yes covers it)
  const npx = packageLaunches(gemini)[0];
  put(join(tmp, "runners"), "npx");
  assert.deepEqual(await launchThere(HERE, "acp:gemini", deps({ PATH: join(tmp, "runners"), HOME: home }), yes), npx);
  forgetFound();
  assert.equal(await launchThere(HERE, "acp:gemini", deps({ PATH: join(tmp, "runners"), HOME: home }), { allowed: () => false }), null, "no yes");
  forgetFound();
  assert.equal(await launchThere(HERE, "acp:gemini", deps({ PATH: join(tmp, "none"), HOME: home }), yes), null, "no npx");
  assert.equal(await launchThere(lab, "acp:gemini", deps({ HOME: home }, () => ({ ok: false, message: "unreachable" }))), null, "a host that can't be asked");
  assert.deepEqual(await launchThere(lab, "acp:gemini", deps({ HOME: home }, () => ({ found: { gemini: null, npx: "/usr/bin/npx" } })), yes), npx, "npx there");
  assert.equal(await launchThere(HERE, "acp:no-such-agent", deps({ HOME: home })), null);
});

// A chat opens again as it started (its record's launch), while that's there: your own command, though the agent's
// own is installed; its own command at its path, with its overrides (Goose on a local Ollama model); an npx launch, the
// registry's now. Gone (moved, removed): its own command where a search finds it now, its words and overrides kept;
// else New chat's order. An npx launch your yes no longer covers: the agent installed now, else that launch (its start
// says what to allow)
test("a chat reopens with the launch it started with, while that's there", async () => {
  const home = join(tmp, "home");
  const a = join(tmp, "a"), b = join(tmp, "b");
  const geminiBin = put(a, "gemini");
  const mine = put(join(tmp, "mine"), "my-gemini");
  const env = (PATH: string) => deps({ PATH, HOME: home });
  const custom = { kind: "custom" as const, argv: ["my-gemini", "--acp"], env: {} };
  assert.deepEqual(await launchThere(HERE, "acp:gemini", env(`${a}:${join(tmp, "mine")}`), { recorded: custom }),
    { kind: "custom", argv: ["my-gemini", "--acp"], env: {}, needsYes: false, shown: "my-gemini --acp" }, "your command, the agent's installed too");
  forgetFound();
  assert.deepEqual(await launchThere(HERE, "acp:gemini", env(a), { recorded: { ...custom, argv: [mine, "--acp"] } }),
    { kind: "custom", argv: [mine, "--acp"], env: {}, needsYes: false, shown: `${mine} --acp` }, "by its path");
  forgetFound();
  assert.deepEqual(await launchThere(HERE, "acp:gemini", env(a), { recorded: custom }),
    launchOf(gemini, { agentId: "gemini", bin: "gemini", path: geminiBin }, undefined), "your command gone: the agent's own");
  forgetFound();
  const gooseBin = put(b, "goose");
  const ollama = { GOOSE_PROVIDER: "ollama", GOOSE_MODEL: "qwen3", OLLAMA_HOST: OLLAMA };
  const goosed = { kind: "own" as const, argv: [gooseBin, "acp"], env: ollama };
  const asStarted = await launchThere(HERE, "acp:goose", env(a), { recorded: goosed });
  assert.deepEqual([asStarted?.kind, asStarted?.argv, asStarted?.env], ["own", [gooseBin, "acp"], ollama], "its path, its model");
  forgetFound();
  const moved = put(join(tmp, "c"), "goose");
  const there = await launchThere(HERE, "acp:goose", env(join(tmp, "c")), { recorded: { ...goosed, argv: [join(tmp, "gone", "goose"), "acp"] } });
  assert.deepEqual([there?.kind, there?.argv, there?.env], ["own", [moved, "acp"], ollama], "moved: where it is now, its model kept");
  forgetFound();
  assert.equal(await launchThere(HERE, "acp:goose", env(join(tmp, "none")), { recorded: { ...goosed, argv: [join(tmp, "gone", "goose"), "acp"] } }), null, "removed");
  forgetFound();
  const remote = await launchThere(lab, "acp:goose", deps({ HOME: home }, () => ({ found: { goose: "/opt/goose/bin/goose" } })), { recorded: goosed });
  assert.deepEqual(remote?.argv, ["/opt/goose/bin/goose", "acp"], "there: where its search finds it");
  // (an npx launch: the registry's, once npx is found; your yes asked)
  forgetFound();
  const npx = packageLaunches(gemini)[0];
  const runners = join(tmp, "runners");
  put(runners, "npx");
  const npxed = { kind: "npx" as const, argv: ["npx", "-y", "@google/gemini-cli@0.0.1", "--acp"], env: {} };
  assert.deepEqual(await launchThere(HERE, "acp:gemini", env(`${runners}:${a}`), { recorded: npxed, allowed: () => true }), npx, "the agent's installed too");
  forgetFound();
  assert.deepEqual(await launchThere(HERE, "acp:gemini", env(`${runners}:${a}`), { recorded: npxed, allowed: () => false }),
    launchOf(gemini, { agentId: "gemini", bin: "gemini", path: geminiBin }, undefined), "no yes any more: installed");
  forgetFound();
  assert.deepEqual(await launchThere(HERE, "acp:gemini", env(runners), { recorded: npxed, allowed: () => false }), npx, "no yes any more, nothing else: its start says so");
  forgetFound();
  assert.equal(await launchThere(HERE, "acp:gemini", env(join(tmp, "none")), { recorded: npxed, allowed: () => true }), null, "npx gone");
});

test("an empty or unset PATH finds nothing and doesn't throw", async () => {
  const home = join(tmp, "home");
  assert.deepEqual(await findAgents(HERE, [gemini, goose], deps({ HOME: home })), []);
  forgetFound();
  assert.deepEqual(await findAgents(HERE, [gemini, goose], deps({ PATH: "", HOME: home })), []);
});

test("PATH's relative and empty entries (this process's folder) aren't searched", async () => {
  put(join(tmp, "relative"), "gemini");
  put(tmp, "gemini");
  const cwd = process.cwd();
  process.chdir(tmp);
  try {
    const d = deps({ PATH: `relative::${join(tmp, "none")}:`, HOME: join(tmp, "home") });
    assert.deepEqual(await findAgents(HERE, [gemini], d), []);
  } finally {
    process.chdir(cwd);
  }
});

test("a search is kept 10 minutes per machine; Refresh forgets it", async () => {
  mock.timers.enable({ apis: ["Date"], now: 1_000_000 });
  const d = deps({ PATH: join(tmp, "a"), HOME: join(tmp, "home") });
  const stub = put(join(tmp, "a"), "gemini");
  const found = [{ agentId: "gemini", bin: "gemini", path: stub }];
  assert.deepEqual(await findAgents(HERE, [gemini], d), found);
  rmSync(stub);
  mock.timers.tick(9 * 60_000);
  assert.deepEqual(await findAgents(HERE, [gemini], d), found); // (not searched again)
  mock.timers.tick(60_000);
  assert.deepEqual(await findAgents(HERE, [gemini], d), []); // (10 minutes on)
  put(join(tmp, "a"), "gemini");
  assert.deepEqual(await findAgents(HERE, [gemini], d), []);
  forgetFound(lab); // (another machine's)
  assert.deepEqual(await findAgents(HERE, [gemini], d), []);
  forgetFound(HERE);
  assert.deepEqual(await findAgents(HERE, [gemini], d), found);
});

test("agents on a host: remote.py --agent-which, kept as here", async () => {
  const kimi = registryAgent("kimi")!; // (SHARED_NAMES: not looked for)
  const d = deps({}, () => ({ found: { gemini: "/home/u/.local/bin/gemini", goose: null, opencode: "opencode" } }));
  const found = [{ agentId: "gemini", bin: "gemini", path: "/home/u/.local/bin/gemini" }];
  assert.deepEqual(await findAgents(lab, [gemini, goose, opencode, kimi], d), found);
  assert.deepEqual(d.calls, [[["remote.py", "--agent-which", "lab", "gemini", "goose", "npx", "opencode", "--copy", "opencode"], 85000]]);
  // the Agents page's list, then a start of one of them: one search; one not searched then: another
  assert.deepEqual(await findAgents(lab, [gemini], d), found);
  assert.deepEqual(await findAgents(lab, [goose, opencode], d), []);
  assert.equal(d.calls.length, 1);
  await findAgents(lab, [gemini, registryAgent("cursor")!], d);
  assert.deepEqual(d.calls.at(-1)![0], ["remote.py", "--agent-which", "lab", "cursor-agent", "gemini", "npx"]);
  // asked at once by two: one search
  forgetFound(lab);
  const [x, y] = await Promise.all([findAgents(lab, [gemini, goose, opencode], d), findAgents(lab, [gemini, goose, opencode], d)]);
  assert.deepEqual([x, y], [found, found]);
  assert.equal(d.calls.length, 3);
  // a host it can't reach says so, and isn't kept
  const failing = deps({}, () => ({ ok: false, message: "Can't reach lab: Connection timed out" }));
  forgetFound();
  await assert.rejects(findAgents(lab, [gemini], failing), /Can't reach lab/);
  await assert.rejects(findAgents(lab, [gemini], failing), /Can't reach lab/);
  assert.equal(failing.calls.length, 2);
});

test("one agent looked for again while a search on that host is under way: the search's answer kept when it comes, with that agent's in it", async () => {
  let release: (v: unknown) => void = () => undefined;
  const held = new Promise((resolve) => (release = resolve));
  const d = deps({}, (argv) => (argv.includes("gemini") ? held : { found: { goose: "/usr/bin/goose" } }));
  const searching = findAgents(lab, [gemini, goose], d);
  assert.deepEqual(await lookAgain(lab, goose, d), [{ agentId: "goose", bin: "goose", path: "/usr/bin/goose" }]);
  release({ found: { gemini: "/home/u/.local/bin/gemini", goose: null } });
  await searching;
  await new Promise((done) => setImmediate(done));
  const both = [{ agentId: "gemini", bin: "gemini", path: "/home/u/.local/bin/gemini" }, { agentId: "goose", bin: "goose", path: "/usr/bin/goose" }];
  assert.deepEqual(foundKept(lab, [gemini, goose]), both);
  assert.deepEqual(await findAgents(lab, [gemini, goose], d), both);
  assert.equal(d.calls.length, 2, "nothing searched again");
});

// A host where agents a connection left may run (left.ts): searched again for those the answer kept didn't ask about,
// the search asking their watchers there to end them; those it says are gone forgotten
test("agents on a host where a connection left agents: searched again for each one not asked about yet, its token after --end; those gone there forgotten", async () => {
  const t = (n: number) => n.toString(16).padStart(32, "0");
  let gone: string[] = [];
  const d = deps({}, () => ({ found: { gemini: "/home/u/.local/bin/gemini", npx: null }, gone }));
  let left: string[] = [];
  const forgot: [string, string[]][] = [];
  const withLeft = { ...d, left: { of: (ident: string) => (ident === "lab" ? left : []), ended: (ident: string, tokens: readonly string[]) => void forgot.push([ident, [...tokens]]) } };
  const which = (...end: string[]) => ["remote.py", "--agent-which", "lab", "gemini", "npx", ...(end.length ? ["--end", ...end] : [])];
  forgetFound();
  await findAgents(lab, [gemini], withLeft);
  await findAgents(lab, [gemini], withLeft);
  assert.deepEqual(d.calls.map(([argv]) => argv), [which()], "none left: kept");
  left = [t(1), t(2)];
  await findAgents(lab, [gemini], withLeft);
  await findAgents(lab, [gemini], withLeft);
  assert.deepEqual(d.calls.slice(1).map(([argv]) => argv), [which(t(1), t(2))], "asked once: kept then");
  assert.deepEqual(forgot, [], "none gone there yet (their watchers end them)");
  // one more left (a phantom: a line that never reached there): searched again, with all; those gone forgotten
  left = [t(1), t(2), t(3)];
  gone = [t(2), t(3), t(9)];
  await findAgents(lab, [gemini], withLeft);
  assert.deepEqual(d.calls.at(-1)![0], which(t(1), t(2), t(3)));
  assert.deepEqual(forgot, [["lab", [t(2), t(3)]]], "only those it asked about");
  left = [t(1)];
  await findAgents(lab, [gemini], withLeft);
  assert.equal(d.calls.length, 3, "asked about already: kept");
  // the answer older than 10 minutes (or forgotten): asked again
  forgetFound(lab);
  gone = [t(1)];
  await findAgents(lab, [gemini], withLeft);
  assert.deepEqual([d.calls.at(-1)![0], forgot.at(-1)], [which(t(1)), ["lab", [t(1)]]]);
  left = [];
  await findAgents(lab, [gemini], withLeft);
  assert.equal(d.calls.length, 4, "none left: kept");
  await findAgents(machineOf("docker:web@lab"), [gemini], withLeft);
  assert.deepEqual(d.calls.at(-1)![0], ["remote.py", "--agent-which", "docker:web@lab", "gemini", "npx"], "another machine's: none");
});

// The package runners the agents asked about can start with (npx, uvx) are looked for in the same search, as their own
// commands are: what was found of them is kept with it
test("npx and uvx are looked for with the agents that can start with them; what was found is kept", async () => {
  const fast = registryAgent("fast-agent")!; // (uvx)
  const home = join(tmp, "home");
  const npx = put(join(tmp, "a"), "npx");
  const d = deps({ PATH: join(tmp, "a"), HOME: home });
  assert.equal(runnersKept(HERE), undefined, "nothing searched yet");
  await findAgents(HERE, [goose], d);
  assert.deepEqual(runnersKept(HERE), new Set(), "goose has no package launch: none looked for");
  forgetFound();
  await findAgents(HERE, [gemini, fast], d);
  assert.deepEqual(runnersKept(HERE), new Set(["npx"]));
  void npx;
  const r = deps({}, () => ({ found: { gemini: null, npx: "/usr/bin/npx", uvx: "/home/u/.local/bin/uvx" } }));
  await findAgents(lab, [gemini, fast], r);
  assert.deepEqual(r.calls[0][0], ["remote.py", "--agent-which", "lab", "gemini", "npx", "uvx"]);
  assert.deepEqual(runnersKept(lab), new Set(["npx", "uvx"]));
});

// A command found by a name other programs use too (pressly's goose, a migration tool, is goose as well), or outside
// the folders agents' installers use (on PATH: /usr/bin, /usr/local/bin), may not be the agent: its first start is
// asked about
test("a found command is asked about first when its name is generic or it's outside the agents' folders", () => {
  assert.deepEqual([...GENERIC_NAMES], ["goose", "kilo", "muse", "cortex", "devin", "junie", "harn"]);
  for (const path of ["/home/u/.local/bin/goose", "/home/u/.opencode/bin/kilo", "/usr/bin/junie", "/usr/local/bin/gemini", "/opt/tools/opencode",
                      "/usr/bin/copilot", "/home/u/bin/gemini", "/home/u/.nvm/versions/node/bin/gemini"])
    assert.equal(askFirst(path, HERE, { HOME: "/home/u" }), true, path);
  for (const path of ["/home/u/.local/bin/gemini", "/home/u/.npm-global/bin/copilot", "/home/u/.bun/bin/qwen", "/home/u/.opencode/bin/opencode",
                      "/home/u/.volta/bin/gemini", "/home/u/.local/share/fnm/aliases/default/bin/codex-acp", "/root/.nvm/versions/node/v20.11.0/bin/pi-acp"])
    assert.equal(askFirst(path, HERE, { HOME: "/home/u" }), false, path);
});

test("how an agent starts: your command, else the one installed, else npx/uvx, else none", () => {
  const found = { agentId: "gemini", bin: "gemini", path: "/opt/my tools/gemini" };
  assert.deepEqual(launchOf(gemini, found, ["my-gemini", "--acp", "--x y"]), {
    kind: "custom",
    argv: ["my-gemini", "--acp", "--x y"],
    env: {},
    needsYes: false,
    shown: "my-gemini --acp '--x y'",
  });
  assert.deepEqual(launchOf(gemini, found, undefined), {
    kind: "own",
    argv: ["/opt/my tools/gemini", "--acp"],
    env: {},
    needsYes: false,
    shown: "'/opt/my tools/gemini' --acp",
  });
  assert.deepEqual(launchOf(gemini, found, []), launchOf(gemini, found, undefined));
  const npx = launchOf(gemini, undefined, undefined)!;
  assert.deepEqual(npx, packageLaunches(gemini)[0]);
  assert.equal(npx.kind, "npx");
  assert.equal(npx.needsYes, true);
  assert.equal(launchOf(goose, undefined, undefined), null);
});
