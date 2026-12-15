// Signing in to a coding agent (core/src/agents/acp/auth.ts, the host's signIn and authState, the actions' sign-in):
// what an agent's initialize offers as ways to sign in (the agent's own, a command in a terminal, a variable to set),
// a start that needs a sign-in saying so with them, each way run, what auth/status says (its account's label for
// display, never in the log), an ask the agent sends as it signs in (no chat of its own), and the confirm a terminal's
// command needs. The agent is the fake one (test/support/fakeAcpAgent.ts, bundled as out/test/fake-acp-agent.js); no
// real terminal opens (FakeTerminals).

import * as assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import type { AccountSwitch } from "../src/accountSwitch";
import { Actions } from "../src/actions";
import { acpId } from "../src/agents";
import { authActions, type AuthAction } from "../src/agents/acp/auth";
import { AcpHost, type HostEvent } from "../src/agents/acp/host";
import { HERE, type Machine } from "../src/agents/acp/machine";
import { commandLine, type Launch } from "../src/agents/acp/registry";
import type { Backend } from "../src/agents/claudeCode/backend";
import type { Dashboard } from "../src/dashboard";
import { showControls } from "../src/shared/model";
import { terminalLine } from "../src/terminal";
import { FakeHost } from "./fakeHost";
import type { FakeScenario } from "./support/fakeAcpAgent";
import { FakeEditor, FakeTerminals } from "./support/fakePorts";

const FAKE = join(__dirname, "fake-acp-agent.js");
const root = mkdtempSync(join(tmpdir(), "talpy-den-acp-auth-"));
const hosts: AcpHost[] = [];
const GEMINI = acpId("gemini"); // ("Gemini CLI" in the registry)
const LAB: Machine = { kind: "remote", ident: "lab" };

const OAUTH = { id: "oauth", name: "Sign in with Google" };
const TTY = { id: "tty", name: "Log in", type: "terminal", args: ["--login"] };
const KEY = { id: "key", name: "API key", type: "env_var", vars: [{ name: "GEMINI_API_KEY" }] };
const METHODS = [OAUTH, TTY, KEY];

after(() => {
  for (const h of hosts) h.dispose();
  for (let n = 1; n <= made; n++) {
    const file = join(root, `record-${n}.jsonl`);
    if (!existsSync(file)) continue;
    for (const pid of recordOf(file).pids) if (alive(pid)) process.kill(pid, "SIGKILL");
  }
  rmSync(root, { recursive: true, force: true });
});

let made = 0;
interface Written { file: string; record: string }

function scenario(s: Omit<FakeScenario, "record">): Written {
  const n = ++made;
  const file = join(root, `scenario-${n}.json`);
  const record = join(root, `record-${n}.jsonl`);
  writeFileSync(file, JSON.stringify({ ...s, record }));
  return { file, record };
}

function recordOf(file: string): { pids: number[]; got: Record<string, any>[]; answered: unknown[] } {
  if (!existsSync(file)) return { pids: [], got: [], answered: [] };
  const lines = readFileSync(file, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l));
  const of = (key: string) => lines.filter((l) => key in l).map((l) => l[key]);
  return { pids: of("pid"), got: of("got"), answered: of("answered") };
}

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

const sleep = (ms: number) => new Promise<void>((done) => setTimeout(done, ms));

async function until(what: () => boolean, ms = 15000): Promise<void> {
  const end = Date.now() + ms;
  while (!what()) {
    if (Date.now() > end) assert.fail(`not within ${ms} ms`);
    await sleep(10);
  }
}

// The fake as your own command, its scenario in its environment
function launchOf(w: Written): Launch {
  return { kind: "custom", argv: [process.execPath, FAKE], env: { FAKE_ACP_SCENARIO: w.file }, needsYes: false, shown: "fake" };
}

let hostsMade = 0;

function hostOf() {
  const log: string[] = [];
  const events: HostEvent[] = [];
  const h = new AcpHost({
    env: { PATH: process.env.PATH ?? "", HOME: root },
    backendJson: async () => null,
    stateDir: join(root, `state-${++hostsMade}`),
    log: (m) => void log.push(m),
    openExternal: async () => true,
  });
  hosts.push(h);
  h.events((e) => void events.push(e));
  return { h, log, events };
}

const authenticates = (w: Written) => recordOf(w.record).got.filter((m) => m.method === "authenticate").map((m) => m.params);

// ---------------------------------------------------------------- the ways to sign in

const own = (argv: string[], env: Record<string, string> = {}): Launch => ({ kind: "own", argv, env, needsYes: false, shown: commandLine(argv, env) });
const init = (authMethods: unknown) => ({ protocolVersion: 1, authMethods }) as never;

test("an agent's ways to sign in, in its order: its own, a command in a terminal, a variable to set", () => {
  const launch = own(["/usr/bin/gemini", "--acp"]);
  const argv = ["/usr/bin/gemini", "--acp", "--login"];
  assert.deepEqual(authActions(init(METHODS), launch, HERE), [
    { kind: "agent", methodId: "oauth", label: "Sign in with Google" },
    { kind: "terminal", methodId: "tty", label: "Log in", argv, env: {}, shown: "/usr/bin/gemini --acp --login" },
    { kind: "env", methodId: "key", label: "API key", vars: ["GEMINI_API_KEY"] },
  ]);
});

test("on a host the agent's own sign-in (its browser would open there) is its command in a terminal there", () => {
  const actions = authActions(init([OAUTH, { id: "vertex", name: "Vertex AI" }, TTY, KEY]), own(["/usr/bin/gemini", "--acp"]), LAB);
  assert.deepEqual(actions, [
    // (one, for both: the agent's own command, without its ACP arguments)
    { kind: "terminal", methodId: "oauth", label: "Sign in on lab in a terminal", argv: ["/usr/bin/gemini"], env: {}, shown: "/usr/bin/gemini" },
    { kind: "terminal", methodId: "tty", label: "Log in", argv: ["/usr/bin/gemini", "--acp", "--login"], env: {}, shown: "/usr/bin/gemini --acp --login" },
    { kind: "env", methodId: "key", label: "API key", vars: ["GEMINI_API_KEY"] },
  ]);
  // a package runner's: its package, without the ACP arguments; in a container, said so
  const npx: Launch = { kind: "npx", argv: ["npx", "-y", "@google/gemini-cli@0.73.0", "--acp"], env: {}, needsYes: true, shown: "" };
  assert.deepEqual(authActions(init([OAUTH]), npx, { kind: "remote", ident: "docker:web" })[0], {
    kind: "terminal", methodId: "oauth", label: "Sign in in web in a terminal", argv: ["npx", "-y", "@google/gemini-cli@0.73.0"], env: {}, shown: "npx -y @google/gemini-cli@0.73.0",
  });
  // an ACP adapter (nothing to take off its command) or your own command: a login shell there, to sign in by hand
  const shell = ["sh", "-c", 'exec "${SHELL:-/bin/sh}" -l'];
  for (const launch of [own(["/usr/local/bin/codex-acp"]), { ...own(["/opt/gemini", "--acp"]), kind: "custom" as const }])
    assert.deepEqual(authActions(init([OAUTH]), launch, LAB)[0], {
      kind: "terminal", methodId: "oauth", label: "Sign in on lab in a terminal", argv: shell, env: {}, shown: commandLine(shell),
    });
});

test("a terminal's command: the launch's environment and the method's (which wins), shown as it runs", () => {
  const launch = own(["/usr/bin/agent", "acp"], { A: "1", B: "2" });
  const [a] = authActions(init([{ id: "t", name: "Log in", type: "terminal", args: ["login", "--device"], env: { B: "3", NODE_OPTIONS: "--x" } }]), launch, HERE);
  const env = { A: "1", B: "3", NODE_OPTIONS: "--x" };
  assert.deepEqual(a, { kind: "terminal", methodId: "t", label: "Log in", argv: ["/usr/bin/agent", "acp", "login", "--device"], env, shown: commandLine(["/usr/bin/agent", "acp", "login", "--device"], env) });
  assert.equal(a.kind === "terminal" && a.shown, "env A=1 B=3 NODE_OPTIONS=--x /usr/bin/agent acp login --device");
});

test("ways to sign in read defensively: what isn't one is left out, names made one line", () => {
  const launch = own(["/usr/bin/gemini", "--acp"]);
  for (const methods of [undefined, null, "oauth", 3, {}]) assert.deepEqual(authActions(init(methods), launch, HERE), []);
  assert.deepEqual(authActions({ protocolVersion: 1 } as never, launch, HERE), []);
  assert.deepEqual(authActions(null as never, launch, HERE), []);
  const actions = authActions(init([
    null, "x", { name: "no id" }, { id: "" , name: "empty id" }, { id: 7, name: "number id" },
    { id: "odd", name: "Odd", type: "carrier_pigeon" }, // (a type Talpy Den doesn't know)
    { id: "args", name: "Bad args", type: "terminal", args: ["--ok", 3] },
    { id: "env", name: "Bad env", type: "terminal", env: { "A=B": "1" } },
    { id: "env2", name: "Bad env value", type: "terminal", env: { A: 1 } },
    { id: "novars", name: "No variable", type: "env_var", vars: [{ name: "1BAD" }, { label: "x" }, "GEMINI_API_KEY"] },
    { id: "noname", type: "agent" },
    { id: "lines", name: "Sign\nin\u202e  with\tGoogle  ", type: null },
    { id: "two", name: "Keys", type: "env_var", vars: [{ name: "A_KEY" }, { name: "B_KEY" }, { name: "A_KEY" }] },
  ]), launch, HERE);
  assert.deepEqual(actions, [
    { kind: "agent", methodId: "noname", label: "noname" },
    { kind: "agent", methodId: "lines", label: "Sign in with Google" },
    { kind: "env", methodId: "two", label: "Keys", vars: ["A_KEY", "B_KEY"] },
  ]);
});

test("a command's control characters (and those that reorder or hide text) are shown as escapes", () => {
  assert.equal(showControls("gemini --acp --login"), "gemini --acp --login");
  assert.equal(showControls("a\nb\rc\td\x1b[2Je\x7f"), "a\\nb\\rc\\td\\x1b[2Je\\x7f");
  assert.equal(showControls("x\u202eevil\u2066\u200b\u2028\ufeffy\u0085"), "x\\u202eevil\\u2066\\u200b\\u2028\\ufeffy\\x85");
  assert.equal(showControls("Grüße 日本"), "Grüße 日本");
});

// ---------------------------------------------------------------- the host

test("an agent that needs a sign-in: the start says so with its ways; signed in through the agent, a start works", async () => {
  const w = scenario({ needsAuth: true, authMethods: METHODS, turns: [[]] });
  const { h } = hostOf();
  const launch = launchOf(w);
  const r = await h.start({ machine: HERE, agent: GEMINI, cwd: root, launch });
  const argv = [...launch.argv, "--login"];
  assert.deepEqual(r, {
    ok: false, message: "Sign in to Gemini CLI first.", signIn: [
      { kind: "agent", methodId: "oauth", label: "Sign in with Google" },
      { kind: "terminal", methodId: "tty", label: "Log in", argv, env: launch.env, shown: commandLine(argv, launch.env) },
      { kind: "env", methodId: "key", label: "API key", vars: ["GEMINI_API_KEY"] },
    ],
  });
  assert.equal(r.ok, false);
  const ways = r.ok ? [] : r.signIn ?? [];
  assert.deepEqual(h.signInActions(HERE, GEMINI), ways, "kept for the agent and machine");
  assert.deepEqual(h.signInActions(LAB, GEMINI), []);
  assert.deepEqual(h.authState(HERE, GEMINI), { signedIn: false, label: null });

  assert.deepEqual(await h.signIn(HERE, GEMINI, ways[0]), { ok: true, message: "" });
  assert.deepEqual(authenticates(w), [{ methodId: "oauth" }]);
  assert.equal(h.authState(HERE, GEMINI).signedIn, true);
  const again = await h.start({ machine: HERE, agent: GEMINI, cwd: root, launch });
  assert.ok(again.ok, again.ok ? "" : again.message);
  assert.equal(recordOf(w.record).pids.length, 1, "the same process: it signed in");
});

test("auth/status: the account's label, for display only; never in the log", async () => {
  const EMAIL = "me@example.com";
  const w = scenario({
    needsAuth: true, authMethods: [OAUTH], turns: [[{ say: "hi" }]],
    authStatus: { state: "authenticated", accounts: [{ label: "Google", email: "other@example.com" }, { label: "Google account", email: EMAIL, name: "Mia Example", active: true }] },
  });
  const { h, log, events } = hostOf();
  const launch = launchOf(w);
  const r = await h.start({ machine: HERE, agent: GEMINI, cwd: root, launch });
  assert.equal(r.ok, false);
  await until(() => recordOf(w.record).got.some((m) => m.method === "auth/status"));
  assert.deepEqual(h.authState(HERE, GEMINI), { signedIn: false, label: null });
  const s = await h.signIn(HERE, GEMINI, { kind: "agent", methodId: "oauth", label: "" });
  assert.equal(s.ok, true, s.message);
  await until(() => h.authState(HERE, GEMINI).label === EMAIL);
  assert.deepEqual(h.authState(HERE, GEMINI), { signedIn: true, label: EMAIL });
  assert.ok(events.some((e) => e.type === "agents"), "said");
  const started = await h.start({ machine: HERE, agent: GEMINI, cwd: root, launch, text: "hello" });
  assert.ok(started.ok);
  await until(() => h.chat(started.ok ? started.key : "")?.state.state === "idle");
  h.dispose();
  assert.ok(log.length > 0);
  for (const line of log) assert.ok(!line.includes("example.com") && !line.includes("Mia"), `logged: ${line}`);
  assert.ok(!JSON.stringify(events).includes("example.com"));
});

test("a link the agent asks to open as it signs in (no chat of its own): shown by the sign-in, accepted once opened", async () => {
  const url = "https://example.com/device";
  const w = scenario({ needsAuth: true, authMethods: [OAUTH], authAsk: { message: "Enter the code ABCD-1234", url }, turns: [[]] });
  const { h } = hostOf();
  const launch = launchOf(w);
  await h.start({ machine: HERE, agent: GEMINI, cwd: root, launch });
  const asked: unknown[] = [];
  const s = await h.signIn(HERE, GEMINI, { kind: "agent", methodId: "oauth", label: "" }, async (l) => (asked.push(l), true));
  assert.deepEqual(s, { ok: true, message: "" });
  assert.deepEqual(asked, [{ message: "Enter the code ABCD-1234", url }]);
  assert.deepEqual(recordOf(w.record).answered, [{ action: "accept" }]);
  assert.equal((await h.start({ machine: HERE, agent: GEMINI, cwd: root, launch })).ok, true);

  // not opened: declined, and the sign-in fails, saying the agent's words
  const w2 = scenario({ needsAuth: true, authMethods: [OAUTH], authAsk: { message: "Open it", url }, turns: [[]] });
  const two = hostOf();
  await two.h.start({ machine: HERE, agent: GEMINI, cwd: root, launch: launchOf(w2) });
  const s2 = await two.h.signIn(HERE, GEMINI, { kind: "agent", methodId: "oauth", label: "" }, async () => false);
  assert.equal(s2.ok, false);
  assert.match(s2.message, /^Gemini CLI didn't sign in: /);
  assert.deepEqual(recordOf(w2.record).answered, [{ action: "decline" }]);
});

test("an ask of no chat that can't be shown is declined: a form as it signs in (said), anything outside a sign-in", async () => {
  const w = scenario({ needsAuth: true, authMethods: [OAUTH], authAsk: { message: "Your key", properties: { key: { type: "string" } } }, turns: [[]] });
  const { h } = hostOf();
  await h.start({ machine: HERE, agent: GEMINI, cwd: root, launch: launchOf(w) });
  const s = await h.signIn(HERE, GEMINI, { kind: "agent", methodId: "oauth", label: "" }, async () => true);
  assert.equal(s.ok, false);
  assert.match(s.message, /\nGemini CLI asked for something Talpy Den can't show here: sign in in a terminal instead\.$/);
  assert.deepEqual(recordOf(w.record).answered, [{ action: "decline" }]);

  // a link as a chat starts (no sign-in under way): declined, nothing opened
  const w2 = scenario({ newAsk: { message: "Open it", url: "https://example.com/" }, turns: [[]] });
  const two = hostOf();
  const r = await two.h.start({ machine: HERE, agent: GEMINI, cwd: root, launch: launchOf(w2) });
  assert.equal(r.ok, true);
  assert.deepEqual(recordOf(w2.record).answered, [{ action: "decline" }]);
});

test("a terminal's sign-in, or a variable set: the agent's idle processes there end, so its next start reads it", async () => {
  const w = scenario({ needsAuth: true, authMethods: METHODS, turns: [[]] });
  const { h } = hostOf();
  const launch = launchOf(w);
  const r = await h.start({ machine: HERE, agent: GEMINI, cwd: root, launch });
  const ways = r.ok ? [] : r.signIn ?? [];
  const [first] = recordOf(w.record).pids;
  assert.ok(alive(first));
  assert.deepEqual(await h.signIn(HERE, GEMINI, ways[1]), { ok: true, message: "" });
  await until(() => !alive(first));
  assert.deepEqual(h.authState(HERE, GEMINI), { signedIn: null, label: null }, "not known till it starts again");
  await h.start({ machine: HERE, agent: GEMINI, cwd: root, launch });
  assert.equal(recordOf(w.record).pids.length, 2, "a new process");
  const [, second] = recordOf(w.record).pids;
  assert.deepEqual(await h.signIn(HERE, GEMINI, ways[2]), { ok: true, message: "Set GEMINI_API_KEY and start again. Talpy Den doesn't keep it." });
  await until(() => !alive(second));
  assert.deepEqual(await h.signIn(LAB, GEMINI, { kind: "env", methodId: "k", label: "", vars: ["A_KEY", "B_KEY"] }),
    { ok: true, message: "Set A_KEY, B_KEY on lab and start again. Talpy Den doesn't keep them." });
  assert.equal(authenticates(w).length, 0, "never authenticate: a terminal's method isn't the agent's");
});

test("the agent's own sign-in with no start of it yet: said", async () => {
  const { h } = hostOf();
  assert.deepEqual(await h.signIn(HERE, GEMINI, { kind: "agent", methodId: "oauth", label: "" }), { ok: false, message: "Start a chat with Gemini CLI first." });
  assert.deepEqual(h.authState(HERE, GEMINI), { signedIn: null, label: null });
});

// ---------------------------------------------------------------- the actions

// Actions over a FakeHost with a stand-in for the agents' host: its ways to sign in (by machine key) and what its
// signIn was asked (and answers); made: whether the actions asked for the host at all
function actionsOf(o: { ways?: Record<string, AuthAction[]>; answer?: { ok: boolean; message: string }; currentHost?: string; visible?: boolean } = {}) {
  const fake = new FakeHost();
  const terminals = new FakeTerminals();
  const errors: string[] = [];
  const infos: string[] = [];
  const dash = {
    demo: false, currentHost: o.currentHost, isVisible: () => o.visible !== false,
    setActionError: (m: string) => void errors.push(m), setActionInfo: (m: string) => void infos.push(m),
  } as unknown as Dashboard;
  const backend = { codeDir: "/opt/talpy/code" } as unknown as Backend;
  const actions = new Actions(fake, terminals, new FakeEditor(), backend, dash, {} as AccountSwitch);
  const signIns: { machine: Machine; agent: string; a: AuthAction; link: boolean }[] = [];
  let links: ((l: { message: string; url: string }) => Promise<boolean>) | undefined;
  let made = 0;
  const acp = {
    signInActions: (m: Machine) => o.ways?.[m.kind === "here" ? "" : m.ident] ?? [],
    signIn: async (machine: Machine, agent: string, a: AuthAction, link?: (l: { message: string; url: string }) => Promise<boolean>) => {
      signIns.push({ machine, agent, a, link: !!link });
      links = link;
      return o.answer ?? { ok: true, message: "" };
    },
  } as unknown as AcpHost;
  actions.agents = () => (made++, acp);
  return { fake, terminals, errors, infos, actions, signIns, link: () => links, made: () => made };
}

const TERMINAL: AuthAction = {
  kind: "terminal", methodId: "tty", label: "Log in", argv: ["/usr/bin/gemini", "--acp", "--login\nrm -rf ~"], env: { GEMINI_CLI_IDE: "1", NODE_OPTIONS: "--x" },
  shown: commandLine(["/usr/bin/gemini", "--acp", "--login\nrm -rf ~"], { GEMINI_CLI_IDE: "1", NODE_OPTIONS: "--x" }),
};

test("a terminal's sign-in asks first, showing the command (escaped) and the variables it sets; then runs it there", async () => {
  const t = actionsOf({ ways: { "": [TERMINAL] } });
  t.fake.answer.message = () => undefined; // (dismissed)
  assert.deepEqual(await t.actions.agentSignIn(GEMINI, "tty"), { ok: false, message: "" });
  const [asked] = t.fake.recorded.messages;
  assert.deepEqual([asked.level, asked.text, asked.options, asked.actions], [
    "warning", "Sign in to Gemini CLI in a terminal?",
    { modal: true, detail: `It runs:\n${showControls(TERMINAL.kind === "terminal" ? TERMINAL.shown : "")}\n\nIt sets GEMINI_CLI_IDE, NODE_OPTIONS. NODE_OPTIONS: This changes how programs start.` },
    ["Run"],
  ]);
  assert.ok(!asked.options?.detail?.includes("--login\nrm"), "no line break hides part of it");
  assert.deepEqual([t.terminals.runs, t.signIns], [[], []], "nothing ran");

  t.fake.answer.message = () => "Run";
  assert.deepEqual(await t.actions.agentSignIn(GEMINI, "tty"), { ok: true, message: "" });
  const shown = TERMINAL.kind === "terminal" ? TERMINAL.shown : "";
  assert.deepEqual(t.terminals.runs, [{ key: `agent-sign-in||${GEMINI}|tty`, name: "sign in to Gemini CLI", command: `${shown} && exit`, place: { kind: "local" }, opts: { private: true } }]);
  // its processes end as it opens (what started before holds the sign-in as it was), and again as it closes
  assert.deepEqual(t.signIns.map((s) => [s.machine, s.agent, s.a.methodId]), [[HERE, GEMINI, "tty"]]);
  t.terminals.close(t.terminals.handles[0]);
  assert.deepEqual(t.signIns.map((s) => s.a.methodId), ["tty", "tty"]);
  t.terminals.close(t.terminals.handles[0]);
  assert.equal(t.signIns.length, 2, "once");
});

test("a terminal's sign-in on a host: ssh's line there, in a terminal here that closes once it ended well", async () => {
  const onLab: AuthAction = { kind: "terminal", methodId: "oauth", label: "Sign in on lab in a terminal", argv: ["/usr/bin/gemini"], env: {}, shown: "/usr/bin/gemini" };
  const t = actionsOf({ ways: { lab: [onLab] } });
  t.fake.answer.message = () => "Run";
  assert.equal((await t.actions.agentSignIn(GEMINI, "oauth", "lab")).ok, true);
  assert.equal(t.fake.recorded.messages[0].text, "Sign in to Gemini CLI in a terminal on lab?");
  assert.equal(t.fake.recorded.messages[0].options?.detail, "It runs:\n/usr/bin/gemini");
  const line = terminalLine({ kind: "ssh", host: "lab" }, "/usr/bin/gemini", "python3", "/opt/talpy/code", t.fake.environment.variables);
  assert.deepEqual(t.terminals.runs.map((r) => [r.command, r.place]), [[`${line} && exit`, { kind: "local" }]]);
  assert.deepEqual(t.signIns.map((s) => s.machine), [LAB]);
  // the window's own host (Remote-SSH): its terminal runs there
  const w = actionsOf({ ways: { lab: [onLab] }, currentHost: "lab" });
  w.fake.answer.message = () => "Run";
  await w.actions.agentSignIn(GEMINI, "oauth", "lab");
  assert.deepEqual(w.terminals.runs.map((r) => [r.command, r.place]), [["/usr/bin/gemini && exit", { kind: "windowHost" }]]);
});

test("the agent's own sign-in: a link it asks to open is shown first; a failure is said, its words not logged", async () => {
  const t = actionsOf({ ways: { "": [{ kind: "agent", methodId: "oauth", label: "Sign in with Google" }] } });
  assert.deepEqual(await t.actions.agentSignIn(GEMINI, "oauth"), { ok: true, message: "" });
  assert.deepEqual(t.signIns.map((s) => [s.a.kind, s.link]), [["agent", true]]);
  assert.deepEqual(t.infos, ["Signed in to Gemini CLI."]);
  // the link: Open opens it
  t.fake.answer.message = () => "Open";
  assert.equal(await t.link()!({ message: "Enter the code ABCD-1234", url: "https://example.com/device" }), true);
  assert.deepEqual(t.fake.recorded.external, ["https://example.com/device"]);
  const [asked] = t.fake.recorded.messages;
  assert.deepEqual([asked.text, asked.options, asked.actions],
    ["Gemini CLI asks you to open a page to sign in.", { modal: true, detail: "Enter the code ABCD-1234\n\nhttps://example.com/device" }, ["Open"]]);
  t.fake.answer.message = () => undefined;
  assert.equal(await t.link()!({ message: "Go to the page\r\nand enter \x1b[8mABCD", url: "https://example.com/\u202edevice" }), false, "not opened");
  assert.equal(t.fake.recorded.external.length, 1);
  assert.equal(t.fake.recorded.messages[1].options?.detail, "Go to the page\nand enter \\x1b[8mABCD\n\nhttps://example.com/\\u202edevice", "its lines as lines, other controls escaped");

  const failing = actionsOf({ ways: { "": [{ kind: "agent", methodId: "oauth", label: "" }] }, answer: { ok: false, message: "Gemini CLI didn't sign in: me@example.com isn't allowed" } });
  assert.equal((await failing.actions.agentSignIn(GEMINI, "oauth")).ok, false);
  assert.deepEqual(failing.errors, ["Gemini CLI didn't sign in: me@example.com isn't allowed"]);
  assert.ok(!failing.fake.recorded.logs.some((l) => l.includes("example.com")), "not logged");
});

test("a variable to set: said; a way the agent doesn't offer, or no agents' host: refused", async () => {
  const t = actionsOf({ ways: { "": [{ kind: "env", methodId: "key", label: "API key", vars: ["GEMINI_API_KEY"] }] }, answer: { ok: true, message: "Set GEMINI_API_KEY and start again. Talpy Den doesn't keep it." } });
  assert.equal((await t.actions.agentSignIn(GEMINI, "key")).ok, true);
  assert.deepEqual(t.infos, ["Set GEMINI_API_KEY and start again. Talpy Den doesn't keep it."]);
  assert.equal(t.terminals.runs.length, 0);

  const other = actionsOf();
  assert.equal(other.made(), 0, "the agents' host isn't asked for till a sign-in");
  assert.deepEqual(await other.actions.agentSignIn(GEMINI, "nope"), { ok: false, message: "Gemini CLI doesn't offer that sign-in any more." });
  assert.deepEqual(other.errors, ["Gemini CLI doesn't offer that sign-in any more."]);
  assert.equal(other.signIns.length, 0);
  assert.deepEqual(await other.actions.agentSignIn("claude-code", "x"), { ok: false, message: "" }, "not a coding agent's");

  const none = actionsOf();
  none.actions.agents = () => undefined;
  assert.deepEqual(await none.actions.agentSignIn(GEMINI, "oauth"), { ok: false, message: "Coding agents aren't available here." });
});
