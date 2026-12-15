import { afterEach, beforeEach, mock, test } from "node:test";
import * as assert from "node:assert/strict";
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { HERE, machineKey, machineOf, runLine } from "../src/agents/acp/machine";
import type { MachineDeps } from "../src/agents/acp/machine";
import { findAgents, forgetFound, launchOf } from "../src/agents/acp/find";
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
  const d = deps({ PATH: "/usr/bin", HOME: "/home/u" });
  assert.deepEqual(await runLine(HERE, ["gemini", "--acp"], {}, d), {
    file: "gemini",
    args: ["--acp"],
    env: { PATH: "/usr/bin", HOME: "/home/u" },
  });
  assert.deepEqual((await runLine(HERE, ["gemini", "--acp"], { OLLAMA_HOST: OLLAMA }, d)).env, {
    PATH: "/usr/bin",
    HOME: "/home/u",
    OLLAMA_HOST: OLLAMA,
  });
  // (a command by its path: its folder first on PATH, so the node beside it is the one it gets)
  assert.equal((await runLine(HERE, [`${NVM}/gemini`, "--acp"], {}, d)).env.PATH, `${NVM}:/usr/bin`);
  assert.equal((await runLine(HERE, [`${NVM}/gemini`], {}, deps({}))).env.PATH, NVM);
  assert.equal(d.calls.length, 0);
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
  await runLine(lab, ["/opt/my tools/agent"], {}, d);
  assert.deepEqual(d.calls, [
    [["remote.py", "--agent-line", "lab", `env OLLAMA_HOST=${OLLAMA} gemini --acp`], 15000],
    [["remote.py", "--agent-line", "lab", "gemini --acp"], 15000],
    [["remote.py", "--agent-line", "docker:web", "env 'K=v w' 'my gemini'"], 15000],
    // (a command by its path: its folder first on the PATH there, "$PATH" the machine's own)
    [["remote.py", "--agent-line", "lab", `env PATH=${NVM}:"$PATH" OLLAMA_HOST=${OLLAMA} ${NVM}/gemini --acp`], 15000],
    [["remote.py", "--agent-line", "lab", `env PATH=${NVM}:"$PATH" ${NVM}/gemini --acp`], 15000],
    [["remote.py", "--agent-line", "lab", `env 'PATH=/opt/my tools':"$PATH" '/opt/my tools/agent'`], 15000],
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
  assert.deepEqual(d.calls, [[["remote.py", "--agent-which", "lab", "gemini", "goose", "opencode"], 85000]]);
  // the Agents page's list, then a start of one of them: one search; one not searched then: another
  assert.deepEqual(await findAgents(lab, [gemini], d), found);
  assert.deepEqual(await findAgents(lab, [goose, opencode], d), []);
  assert.equal(d.calls.length, 1);
  await findAgents(lab, [gemini, registryAgent("cursor")!], d);
  assert.deepEqual(d.calls.at(-1)![0], ["remote.py", "--agent-which", "lab", "cursor-agent", "gemini"]);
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
    shown: `env 'PATH=/opt/my tools':"$PATH" '/opt/my tools/gemini' --acp`,
  });
  assert.deepEqual(launchOf(gemini, found, []), launchOf(gemini, found, undefined));
  const npx = launchOf(gemini, undefined, undefined)!;
  assert.deepEqual(npx, packageLaunches(gemini)[0]);
  assert.equal(npx.kind, "npx");
  assert.equal(npx.needsYes, true);
  assert.equal(launchOf(goose, undefined, undefined), null);
});
