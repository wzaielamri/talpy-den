// Signing in to a coding agent (core/src/agents/acp/auth.ts, the host's signIn and authState, the actions' sign-in):
// what an agent's initialize offers as ways to sign in (the agent's own, a command in a terminal, a variable to set),
// a start that needs a sign-in saying so with them, each way run, what auth/status says (its account's label for
// display, never in the log), an ask the agent sends as it signs in or starts (no chat of its own), a sign-in's time
// limit, the processes a sign-in retires, and the confirm a terminal's command needs. The agent is the fake one
// (test/support/fakeAcpAgent.ts, bundled as out/test/fake-acp-agent.js); no real terminal opens (FakeTerminals).

import * as assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import type { AccountSwitch } from "../src/accountSwitch";
import { Actions } from "../src/actions";
import { acpId } from "../src/agents";
import { authActions, type AuthAction, type SignInLink } from "../src/agents/acp/auth";
import { ID_CHARS } from "../src/agents/acp/chat";
import { AcpHost, type HostDeps, type HostEvent } from "../src/agents/acp/host";
import { AGENT_PATH, HERE, type Machine } from "../src/agents/acp/machine";
import { commandLine, type Launch } from "../src/agents/acp/registry";
import type { Backend } from "../src/agents/claudeCode/backend";
import type { Dashboard } from "../src/dashboard";
import { shellQuote, showControls } from "../src/shared/model";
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

function hostOf(more: Partial<HostDeps> = {}) {
  const log: string[] = [];
  const events: HostEvent[] = [];
  const h = new AcpHost({
    env: { PATH: process.env.PATH ?? "", HOME: root },
    backendJson: async () => null,
    stateDir: join(root, `state-${++hostsMade}`),
    log: (m) => void log.push(m),
    openExternal: async () => true,
    ...more,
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
    { id: "blank", name: "\u3164Sign\u00adin\u{e0020}now\u061c", type: "agent" },
    { id: "two", name: "Keys", type: "env_var", vars: [{ name: "A_KEY" }, { name: "B_KEY" }, { name: "A_KEY" }] },
    { id: "m".repeat(ID_CHARS + 1), name: "Long id", type: "agent" }, // (an id goes back to the agent: never cut, left out)
  ]), launch, HERE);
  assert.deepEqual(actions, [
    { kind: "agent", methodId: "noname", label: "noname" },
    { kind: "agent", methodId: "lines", label: "Sign in with Google" },
    { kind: "agent", methodId: "blank", label: "Sign in now" },
    { kind: "env", methodId: "two", label: "Keys", vars: ["A_KEY", "B_KEY"] },
  ]);
});

test("a command's control characters (and those that reorder or hide text) are shown as escapes", () => {
  assert.equal(showControls("gemini --acp --login"), "gemini --acp --login");
  assert.equal(showControls("a\nb\rc\td\x1b[2Je\x7f"), "a\\nb\\rc\\td\\x1b[2Je\\x7f");
  assert.equal(showControls("x\u202eevil\u2066\u200b\u2028\ufeffy\u0085"), "x\\u202eevil\\u2066\\u200b\\u2028\\ufeffy\\x85");
  assert.equal(showControls("Grüße 日本"), "Grüße 日本");
  // soft hyphen, Arabic letter mark, combining grapheme joiner, Mongolian vowel separator, Hangul fillers, tags
  assert.equal(showControls("a\u00adb\u061cc\u034fd\u180ee\u115f\u1160\u3164\uffa0f\u{e0041}\u{e007f}g"),
    "a\\xadb\\u061cc\\u034fd\\u180ee\\u115f\\u1160\\u3164\\uffa0f\\u{e0041}\\u{e007f}g");
  assert.equal(showControls("😀 \u{1f600}"), "😀 😀", "other characters beyond the first plane as they are");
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

// The Agents page's Sign in…: the agent's ways, its process started for them when it hasn't run there yet
test("signInWays: an agent not run yet is started for its ways; one that ran gives those it offered", async () => {
  const w = scenario({ needsAuth: true, authMethods: [OAUTH], turns: [[]] });
  const { h } = hostOf();
  const launch = launchOf(w);
  assert.deepEqual(await h.signInWays(HERE, GEMINI, launch), { ok: true, ways: [{ kind: "agent", methodId: "oauth", label: "Sign in with Google" }] });
  assert.equal(recordOf(w.record).pids.length, 1, "started once");
  assert.deepEqual(await h.signInWays(HERE, GEMINI, launch), { ok: true, ways: [{ kind: "agent", methodId: "oauth", label: "Sign in with Google" }] });
  assert.equal(recordOf(w.record).pids.length, 1, "not again");
  assert.deepEqual(await h.signIn(HERE, GEMINI, { kind: "agent", methodId: "oauth", label: "Sign in with Google" }), { ok: true, message: "" });
  // a package runner's launch without your yes: not started
  const npx: Launch = { kind: "npx", argv: ["npx", "-y", "x"], env: {}, needsYes: true, shown: "npx -y x" };
  assert.deepEqual(await h.signInWays(LAB, GEMINI, npx), { ok: false, message: "Allow this command first: Run with npx, in the app's Settings → Agents." });
});

test("Run with npx's check starts the agent once and says its version, or why it didn't start; Sign Out where the agent offers it, not while a chat of it works", async () => {
  const go = join(root, "sign-out-go");
  const w = scenario({ loadSession: true, logout: true, authStatus: { state: "authenticated" }, turns: [[{ untilFile: go }, { say: "Done" }]] });
  const { h } = hostOf();
  assert.deepEqual([h.canSignOut(HERE, GEMINI), h.givesHistory(HERE, GEMINI)], [false, undefined], "not started yet: not known");
  assert.deepEqual(await h.signOut(HERE, GEMINI), { ok: false, message: "Gemini CLI doesn't offer to sign out." });
  assert.deepEqual(await h.checkStart(HERE, GEMINI, launchOf(w)), { ok: true, version: "1.0.0" });
  await until(() => h.authState(HERE, GEMINI).signedIn === true);
  assert.deepEqual([h.canSignOut(HERE, GEMINI), h.givesHistory(HERE, GEMINI), h.chats().length, recordOf(w.record).pids.length], [true, true, 0, 1], "started once, with no chat");
  const r = await h.start({ machine: HERE, agent: GEMINI, cwd: root, launch: launchOf(w), text: "Go" });
  assert.ok(r.ok);
  assert.match((await h.signOut(HERE, GEMINI)).message, /^A chat with Gemini CLI is at work there\. /);
  writeFileSync(go, "");
  await until(() => h.chat(r.key)?.state.state !== "working");
  assert.deepEqual(await h.signOut(HERE, GEMINI), { ok: true, message: "" });
  assert.equal(recordOf(w.record).got.filter((m) => m.method === "logout").length, 1);
  assert.equal(h.authState(HERE, GEMINI).signedIn, false);
  await until(() => recordOf(w.record).pids.every((pid) => !alive(pid)));   // (its next start reads that it's signed out)
  const broken = await hostOf().h.checkStart(HERE, GEMINI, { ...launchOf(w), argv: [join(root, "nothing-here")] });
  assert.equal(broken.ok, false);
  assert.match(broken.ok ? "" : broken.message, /Gemini CLI/);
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
  const asked: SignInLink[] = [];
  const s = await h.signIn(HERE, GEMINI, { kind: "agent", methodId: "oauth", label: "" }, async (l) => (asked.push(l), true));
  assert.deepEqual(s, { ok: true, message: "" });
  assert.deepEqual(asked.map(({ message, url }) => ({ message, url })), [{ message: "Enter the code ABCD-1234", url }]);
  assert.equal(await asked[0].over, false, "(its sign-in over: the prompt with it)");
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
  const form = { message: "Your key", properties: { key: { type: "string" } } };
  const w = scenario({ needsAuth: true, authMethods: [OAUTH], authAsk: form, turns: [[]] });
  const { h } = hostOf();
  await h.start({ machine: HERE, agent: GEMINI, cwd: root, launch: launchOf(w) });
  const s = await h.signIn(HERE, GEMINI, { kind: "agent", methodId: "oauth", label: "" }, async () => true);
  assert.equal(s.ok, false);
  assert.match(s.message, /^Gemini CLI didn't sign in: .*\nGemini CLI asked for something Talpy Den can't show here\.$/, "no terminal sign-in to point to");
  assert.deepEqual(recordOf(w.record).answered, [{ action: "decline" }]);

  // with a terminal sign-in offered: pointed to
  const wt = scenario({ needsAuth: true, authMethods: [OAUTH, TTY], authAsk: form, turns: [[]] });
  const t = hostOf();
  await t.h.start({ machine: HERE, agent: GEMINI, cwd: root, launch: launchOf(wt) });
  const st = await t.h.signIn(HERE, GEMINI, { kind: "agent", methodId: "oauth", label: "" }, async () => true);
  assert.match(st.message, /\nGemini CLI asked for something Talpy Den can't show here\. Use its terminal sign-in instead\.$/);

  // a link as the sign-in runs, with nothing to show it (no link given): declined, said
  const wl = scenario({ needsAuth: true, authMethods: [OAUTH], authAsk: { message: "Open it", url: "https://example.com/device" }, turns: [[]] });
  const l = hostOf();
  await l.h.start({ machine: HERE, agent: GEMINI, cwd: root, launch: launchOf(wl) });
  const sl = await l.h.signIn(HERE, GEMINI, { kind: "agent", methodId: "oauth", label: "" });
  assert.equal(sl.ok, false);
  assert.match(sl.message, /\nGemini CLI asked for something Talpy Den can't show here\.$/);
  assert.deepEqual(recordOf(wl.record).answered, [{ action: "decline" }]);

  // one scoped to another request (its requestId isn't the sign-in's): not the sign-in's, declined, not said
  const wo = scenario({ needsAuth: true, authMethods: [OAUTH], authAsk: { message: "Open it", url: "https://example.com/device", requestId: 999 }, turns: [[]] });
  const o = hostOf();
  await o.h.start({ machine: HERE, agent: GEMINI, cwd: root, launch: launchOf(wo) });
  let shown = 0;
  const so = await o.h.signIn(HERE, GEMINI, { kind: "agent", methodId: "oauth", label: "" }, async () => (shown++, true));
  assert.equal(so.ok, false);
  assert.ok(!so.message.includes("can't show"), so.message);
  assert.equal(shown, 0, "not shown");
  assert.deepEqual(recordOf(wo.record).answered, [{ action: "decline" }]);

  // a link with a user name or password in it: declined, not shown
  const wu = scenario({ needsAuth: true, authMethods: [OAUTH], authAsk: { message: "Open it", url: "https://example.com@evil.example/device" }, turns: [[]] });
  const u = hostOf();
  await u.h.start({ machine: HERE, agent: GEMINI, cwd: root, launch: launchOf(wu) });
  let shownU = 0;
  assert.equal((await u.h.signIn(HERE, GEMINI, { kind: "agent", methodId: "oauth", label: "" }, async () => (shownU++, true))).ok, false);
  assert.equal(shownU, 0, "not shown");
  assert.deepEqual(recordOf(wu.record).answered, [{ action: "decline" }]);

  // a link as a chat starts (no sign-in under way): declined, nothing opened
  const w2 = scenario({ newAsk: { message: "Open it", url: "https://example.com/" }, turns: [[]] });
  const two = hostOf();
  const r = await two.h.start({ machine: HERE, agent: GEMINI, cwd: root, launch: launchOf(w2) });
  assert.equal(r.ok, true);
  assert.deepEqual(recordOf(w2.record).answered, [{ action: "decline" }]);
});

test("an ask of no chat as a chat starts: declined, and a start that fails says the agent asked for it", async () => {
  const form = { message: "Your key", properties: { key: { type: "string" } } };
  const w = scenario({ needsAuth: true, authMethods: [OAUTH, TTY], newAsk: form, turns: [[]] });
  const { h } = hostOf();
  const r = await h.start({ machine: HERE, agent: GEMINI, cwd: root, launch: launchOf(w) });
  assert.equal(r.ok, false);
  assert.equal(r.ok ? "" : r.message, "Sign in to Gemini CLI first.\nGemini CLI asked for something Talpy Den can't show here. Use its terminal sign-in instead.");
  assert.deepEqual(recordOf(w.record).answered, [{ action: "decline" }]);
  // no terminal sign-in offered: none pointed to
  const w2 = scenario({ needsAuth: true, authMethods: [OAUTH], newAsk: form, turns: [[]] });
  const two = hostOf();
  const r2 = await two.h.start({ machine: HERE, agent: GEMINI, cwd: root, launch: launchOf(w2) });
  assert.equal(r2.ok ? "" : r2.message, "Sign in to Gemini CLI first.\nGemini CLI asked for something Talpy Den can't show here.");
  // nothing asked: nothing said
  const w3 = scenario({ needsAuth: true, authMethods: [OAUTH], turns: [[]] });
  const r3 = await hostOf().h.start({ machine: HERE, agent: GEMINI, cwd: root, launch: launchOf(w3) });
  assert.equal(r3.ok ? "" : r3.message, "Sign in to Gemini CLI first.");
});

test("a sign-in the agent never answers: over after its time limit, its process ended; another can start", async () => {
  const w = scenario({ needsAuth: true, authMethods: [OAUTH], authHangs: true, turns: [[]] });
  const { h } = hostOf({ signInTimeoutMs: 300 });
  await h.start({ machine: HERE, agent: GEMINI, cwd: root, launch: launchOf(w) });
  const oauth: AuthAction = { kind: "agent", methodId: "oauth", label: "" };
  const first = h.signIn(HERE, GEMINI, oauth);
  await until(() => authenticates(w).length === 1);
  assert.deepEqual(await h.signIn(HERE, GEMINI, oauth), { ok: false, message: "Signing in to Gemini CLI is under way." });
  assert.deepEqual(await first, { ok: false, message: "Signing in to Gemini CLI timed out." });
  const [pid] = recordOf(w.record).pids;
  await until(() => !alive(pid));
  // tried again: a new process, not refused as under way
  assert.deepEqual(await h.signIn(HERE, GEMINI, oauth), { ok: false, message: "Signing in to Gemini CLI timed out." });
  assert.equal(recordOf(w.record).pids.length, 2);
});

test("a sign-in that times out while a chat works on its process: kept, its link declined, a retry signs in there", async () => {
  const url = "https://example.com/device";
  const w = scenario({ loadSession: true, authMethods: [OAUTH], authAsk: { message: "Enter the code", url }, turns: [[{ waitCancel: true }]] });
  const { h } = hostOf({ signInTimeoutMs: 300 });
  const started = await h.start({ machine: HERE, agent: GEMINI, cwd: root, launch: launchOf(w), text: "go" });
  assert.ok(started.ok);
  const key = started.ok ? started.key : "";
  await until(() => h.chat(key)?.state.state === "working");
  const oauth: AuthAction = { kind: "agent", methodId: "oauth", label: "" };
  const never = () => new Promise<boolean>(() => undefined); // (a link prompt nobody answers)
  assert.deepEqual(await h.signIn(HERE, GEMINI, oauth, never), { ok: false, message: "Signing in to Gemini CLI timed out." });
  await until(() => recordOf(w.record).answered.length === 1);
  assert.deepEqual(recordOf(w.record).answered, [{ action: "decline" }], "the link still shown: declined");
  const [pid] = recordOf(w.record).pids;
  assert.ok(alive(pid));
  assert.equal(h.chat(key)?.state.state, "working", "the chat works on");
  // a retry: accepted, on the same process
  assert.deepEqual(await h.signIn(HERE, GEMINI, oauth, async () => true), { ok: true, message: "" });
  assert.equal(authenticates(w).length, 2);
  assert.deepEqual(recordOf(w.record).pids, [pid]);
  // a chat only shown (its turn stopped) doesn't keep it
  await h.cancel(key);
  await until(() => h.chat(key)?.state.state !== "working");
  const showing = h.showing(key);
  assert.deepEqual(await h.signIn(HERE, GEMINI, oauth, never), { ok: false, message: "Signing in to Gemini CLI timed out." });
  await until(() => !alive(pid));
  showing.dispose();
});

// (a start or a list under way on its process keeps it too: its request isn't cut off)
test("a sign-in that times out while a start is under way on its process: kept, the start answered", async () => {
  const w = scenario({ authMethods: [OAUTH], authHangs: true, newDelayMs: 600, turns: [[]] });
  const { h } = hostOf({ signInTimeoutMs: 300 });
  await h.signInWays(HERE, GEMINI, launchOf(w));
  const oauth: AuthAction = { kind: "agent", methodId: "oauth", label: "" };
  const start = h.start({ machine: HERE, agent: GEMINI, cwd: root, launch: launchOf(w) });
  await until(() => recordOf(w.record).got.some((m) => m.method === "session/new"));
  assert.deepEqual(await h.signIn(HERE, GEMINI, oauth), { ok: false, message: "Signing in to Gemini CLI timed out." });
  const r = await start;
  assert.equal(r.ok ? "" : r.message, "");
  assert.equal(recordOf(w.record).pids.length, 1);
});

test("a start the agent refused for a sign-in before one worked doesn't say signed out over it", async () => {
  const w = scenario({ needsAuth: true, authMethods: [OAUTH], newDelayMs: 500, turns: [[]] });
  const { h } = hostOf();
  const launch = launchOf(w);
  // (the first start: so the sign-in knows how to start the agent; it's refused)
  assert.equal((await h.start({ machine: HERE, agent: GEMINI, cwd: root, launch })).ok, false);
  assert.equal(h.authState(HERE, GEMINI).signedIn, false);
  const late = h.start({ machine: HERE, agent: GEMINI, cwd: root, launch });
  await until(() => recordOf(w.record).got.filter((m) => m.method === "session/new").length === 2);
  assert.deepEqual(await h.signIn(HERE, GEMINI, { kind: "agent", methodId: "oauth", label: "" }), { ok: true, message: "" });
  const r = await late;
  assert.equal(r.ok ? "" : r.message, "Sign in to Gemini CLI first.", "(it asked before the sign-in)");
  assert.equal(h.authState(HERE, GEMINI).signedIn, true, "the sign-in is newer");
});

test("a terminal's sign-in, or a variable set on a host: the agent's idle processes there end, so its next start reads it", async () => {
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
  // a variable here: Talpy Den's own environment, which its agents' get as it starts (so ending them does nothing): the
  // core's restart (the core service's: the app's leaves it running; a VS Code window's own: VS Code's)
  const see = " (see Coding agents → A variable for an agent, in the documentation).";
  assert.deepEqual(await h.signIn(HERE, GEMINI, ways[2]), { ok: true, message: `Set GEMINI_API_KEY in Talpy Den's environment, then restart Talpy Den's core${see}` });
  const own = new AcpHost({ env: { PATH: process.env.PATH ?? "", HOME: root }, backendJson: async () => null, stateDir: join(root, "state-own-window"), log: () => undefined, runsIn: "vscode" });
  assert.deepEqual(await own.signIn(HERE, GEMINI, ways[2]), { ok: true, message: `Set GEMINI_API_KEY in VS Code's environment, then restart VS Code${see}` });
  own.dispose();
  // (the app's own core, with no core service: the app's environment, read as it starts)
  const app = new AcpHost({ env: { PATH: process.env.PATH ?? "", HOME: root }, backendJson: async () => null, stateDir: join(root, "state-own-app"), log: () => undefined, runsIn: "app" });
  assert.deepEqual(await app.signIn(HERE, GEMINI, ways[2]),
    { ok: true, message: `Set GEMINI_API_KEY in the environment Talpy Den starts from, then quit and reopen Talpy Den${see}` });
  app.dispose();
  await sleep(200);
  assert.ok(alive(second), "kept");
  assert.deepEqual(await h.signIn(LAB, GEMINI, { kind: "env", methodId: "k", label: "", vars: ["A_KEY", "B_KEY"] }),
    { ok: true, message: "Set A_KEY and B_KEY in ~/.profile on lab, then start a chat again." });
  assert.deepEqual(await h.signIn({ kind: "remote", ident: "docker:web" }, GEMINI, { kind: "env", methodId: "k", label: "", vars: ["A_KEY"] }),
    { ok: true, message: "Set A_KEY in ~/.profile in web, then start a chat again." });
  assert.equal(authenticates(w).length, 0, "never authenticate: a terminal's method isn't the agent's");
});

test("a terminal's sign-in spares a process a chat works or asks on till it's done; a chat only shown keeps none", async () => {
  const ask = { toolCallId: "t1", options: [{ optionId: "yes", name: "Allow", kind: "allow_once" }] };
  const wShown = scenario({ loadSession: true, authMethods: METHODS, turns: [[{ say: "hi" }]] });
  const wAsking = scenario({ loadSession: true, authMethods: METHODS, turns: [[{ ask }, { say: "done" }]] });
  const { h, events } = hostOf();
  const shown = await h.start({ machine: HERE, agent: GEMINI, cwd: root, launch: launchOf(wShown), text: "hello" });
  assert.ok(shown.ok);
  const shownKey = shown.ok ? shown.key : "";
  await until(() => h.chat(shownKey)?.state.state === "idle");
  const showing = h.showing(shownKey);
  const asking = await h.start({ machine: HERE, agent: GEMINI, cwd: root, launch: launchOf(wAsking), text: "go" });
  assert.ok(asking.ok);
  const askingKey = asking.ok ? asking.key : "";
  await until(() => (h.chat(askingKey)?.asks.length ?? 0) === 1);
  const [shownPid] = recordOf(wShown.record).pids;
  const [askingPid] = recordOf(wAsking.record).pids;

  const tty = h.signInActions(HERE, GEMINI).find((a) => a.methodId === "tty")!;
  assert.deepEqual(await h.signIn(HERE, GEMINI, tty), { ok: true, message: "" });
  await until(() => !alive(shownPid));
  await sleep(200);
  assert.ok(alive(askingPid), "its chat asks: spared");
  assert.equal(h.chat(askingKey)?.asks.length, 1);
  // a start meanwhile gets a new process (the one asking holds the sign-in it started with)
  assert.ok((await h.start({ machine: HERE, agent: GEMINI, cwd: root, launch: launchOf(wAsking) })).ok);
  assert.equal(recordOf(wAsking.record).pids.length, 2);
  const [, fresh] = recordOf(wAsking.record).pids;
  // answered: its turn ends, then its process
  const askId = (events.find((e) => e.type === "ask") as { ask: { id: string } }).ask.id;
  assert.deepEqual(h.answer(askId, "yes"), { ok: true, message: "" });
  await until(() => !alive(askingPid));
  assert.ok(alive(fresh));
  showing.dispose();
});

test("the agent's own sign-in with no start of it yet: said", async () => {
  const { h } = hostOf();
  assert.deepEqual(await h.signIn(HERE, GEMINI, { kind: "agent", methodId: "oauth", label: "" }), { ok: false, message: "Start a chat with Gemini CLI first." });
  assert.deepEqual(h.authState(HERE, GEMINI), { signedIn: null, label: null });
});

// ---------------------------------------------------------------- the actions

// Actions over a FakeHost with a stand-in for the agents' host: its ways to sign in (by machine key) and what its
// signIn was asked (and answers); made: whether the actions asked for the host at all
function actionsOf(o: { ways?: Record<string, AuthAction[]>; answer?: { ok: boolean; message: string }; currentHost?: string; visible?: boolean; client?: "app" } = {}) {
  const fake = new FakeHost({ client: o.client });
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
  let links: ((l: SignInLink) => Promise<boolean>) | undefined;
  let made = 0;
  const acp = {
    signInActions: (m: Machine) => o.ways?.[m.kind === "here" ? "" : m.ident] ?? [],
    lastLaunch: () => own(["/usr/bin/gemini", "--acp"]),
    signIn: async (machine: Machine, agent: string, a: AuthAction, link?: (l: SignInLink) => Promise<boolean>) => {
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

// With an API key, where the agent keeps one itself: how, before its way is taken; Open Terminal runs the agent's own
// command there, Continue signs in as before (the key is there), closing it neither
test("a sign-in with an API key says the agent's own place for it first, its own command in a terminal for it", async () => {
  const key: AuthAction = { kind: "agent", methodId: "gemini-api-key", label: "Gemini API key" };
  const codex: AuthAction = { kind: "agent", methodId: "api-key", label: "API Key" };
  const t = actionsOf({ ways: { "": [key, codex, { kind: "agent", methodId: "oauth", label: "Google" }] } });
  t.fake.answer.message = () => undefined; // (dismissed)
  assert.deepEqual(await t.actions.agentSignIn(GEMINI, "gemini-api-key"), { ok: false, message: "" });
  const [asked] = t.fake.recorded.messages;
  assert.deepEqual([asked.text, asked.options, asked.actions], ["Sign in to Gemini CLI with an API key", { modal: true, detail:
    "Run gemini in a terminal once, type /auth, choose Use Gemini API key and paste it. Gemini CLI keeps it in your keychain, and Talpy Den's chats use it. " +
    "Or set GEMINI_API_KEY (see Coding agents → An API key, in the documentation).\n\nIf the key is there already, choose Continue.\n\nOpen Terminal runs:\n/usr/bin/gemini" }, ["Open Terminal", "Continue"]]);
  assert.deepEqual([t.terminals.runs, t.signIns], [[], []]);
  t.fake.answer.message = () => "Open Terminal";
  assert.deepEqual(await t.actions.agentSignIn(GEMINI, "gemini-api-key"), { ok: true, message: "" });
  assert.deepEqual(t.terminals.runs.map((r) => r.command), ["/usr/bin/gemini && exit"]);
  assert.deepEqual(t.signIns.map((s) => s.a.kind), ["terminal"], "its processes start again with the key");
  t.fake.answer.message = () => "Continue";
  assert.equal((await t.actions.agentSignIn(acpId("codex-acp"), "api-key")).ok, true);
  const said = t.fake.recorded.messages.at(-1)!;
  assert.match(said.options!.detail!, /pipe it to codex login --with-api-key.* Or set CODEX_API_KEY or OPENAI_API_KEY /);
  assert.deepEqual([said.actions, t.signIns.at(-1)!.a], [["Continue"], codex], "its command there speaks only ACP: no terminal");
  // (another way of the agent's, or another agent's key: as before, nothing said first)
  const before = t.fake.recorded.messages.length;
  await t.actions.agentSignIn(GEMINI, "oauth");
  assert.deepEqual([t.fake.recorded.messages.length, t.signIns.at(-1)!.a.methodId], [before, "oauth"]);
});

test("a terminal's sign-in asks first, showing the command (escaped) and the variables it sets; then runs it there", async () => {
  const t = actionsOf({ ways: { "": [TERMINAL] } });
  t.fake.answer.message = () => undefined; // (dismissed)
  assert.deepEqual(await t.actions.agentSignIn(GEMINI, "tty"), { ok: false, message: "" });
  const [asked] = t.fake.recorded.messages;
  assert.deepEqual([asked.level, asked.text, asked.options, asked.actions], [
    "warning", "Sign in to Gemini CLI in a terminal?",
    { modal: true, detail: `It runs:\n${showControls(TERMINAL.kind === "terminal" ? TERMINAL.shown : "")}\n\nIt sets GEMINI_CLI_IDE and NODE_OPTIONS. NODE_OPTIONS changes how programs start.` },
    ["Run"],
  ]);
  assert.ok(!asked.options?.detail?.includes("--login\nrm"), "no line break hides part of it");
  assert.deepEqual([t.terminals.runs, t.signIns], [[], []], "nothing ran");

  t.fake.answer.message = () => "Run";
  assert.deepEqual(await t.actions.agentSignIn(GEMINI, "tty"), { ok: true, message: "" });
  const shown = TERMINAL.kind === "terminal" ? TERMINAL.shown : "";
  assert.deepEqual(t.terminals.runs, [{ key: `agent-sign-in||${GEMINI}|tty`, name: "sign in", command: `${shown} && exit`, place: { kind: "local" }, opts: { private: true, agent: "Gemini CLI" } }]);   // (VS Code's: "Gemini CLI: sign in")
  // its processes end as it opens (what started before holds the sign-in as it was), and again as it closes
  assert.deepEqual(t.signIns.map((s) => [s.machine, s.agent, s.a.methodId]), [[HERE, GEMINI, "tty"]]);
  t.terminals.close(t.terminals.handles[0]);
  assert.deepEqual(t.signIns.map((s) => s.a.methodId), ["tty", "tty"]);
  t.terminals.close(t.terminals.handles[0]);
  assert.equal(t.signIns.length, 2, "once");

  // more variables that change how programs start: said of them all
  const two: AuthAction = { kind: "terminal", methodId: "t2", label: "", argv: ["/usr/bin/gemini"], env: { PATH: "/x", NODE_OPTIONS: "--y" }, shown: "env PATH=/x NODE_OPTIONS=--y /usr/bin/gemini" };
  const p = actionsOf({ ways: { "": [two] } });
  p.fake.answer.message = () => undefined;
  await p.actions.agentSignIn(GEMINI, "t2");
  assert.match(p.fake.recorded.messages[0].options?.detail ?? "", /\n\nIt sets PATH and NODE_OPTIONS\. PATH and NODE_OPTIONS change how programs start\.$/);
});

test("a terminal's sign-in: one listener for the terminals' ends, let go of with the last; none in the app or once the window's gone", async () => {
  const t = actionsOf({ ways: { "": [TERMINAL] } });
  t.fake.answer.message = () => "Run";
  let listening = 0;
  const real = t.terminals.onDidClose;
  Object.defineProperty(t.terminals, "onDidClose", {
    value: (cb: (h: unknown) => void) => {
      listening++;
      const d = real(cb as never);
      return { dispose: () => (listening--, d.dispose()) };
    },
  });
  await t.actions.agentSignIn(GEMINI, "tty");
  await t.actions.agentSignIn(GEMINI, "tty");
  assert.equal(listening, 1);
  t.terminals.close(t.terminals.handles[0]);
  assert.equal(listening, 1, "one still open");
  t.terminals.close(t.terminals.handles[1]);
  assert.equal(listening, 0);
  await t.actions.agentSignIn(GEMINI, "tty");
  assert.equal(listening, 1);
  t.actions.dispose();
  assert.equal(listening, 0, "let go of with the window's session");
  t.terminals.close(t.terminals.handles[2]);
  assert.equal(t.signIns.length, 5, "(two each, the last one's end not waited for)");
  // (the window gone as its terminal opened: none made then)
  const late = actionsOf({ ways: { "": [TERMINAL] } });
  late.fake.answer.message = () => "Run";
  let lateListening = 0;
  const lateReal = late.terminals.onDidClose;
  Object.defineProperty(late.terminals, "onDidClose", { value: (cb: (h: unknown) => void) => (lateListening++, lateReal(cb as never)) });
  const run = late.terminals.run.bind(late.terminals);
  Object.defineProperty(late.terminals, "run", { value: async (...a: Parameters<typeof run>) => (late.actions.dispose(), run(...a)) });
  await late.actions.agentSignIn(GEMINI, "tty");
  assert.equal(lateListening, 0);

  const app = actionsOf({ ways: { "": [TERMINAL] }, client: "app" });
  app.fake.answer.message = () => "Run";
  assert.equal((await app.actions.agentSignIn(GEMINI, "tty")).ok, true);
  assert.equal(app.signIns.length, 1, "as it opens");
  app.terminals.close(app.terminals.handles[0]);
  assert.equal(app.signIns.length, 1, "its end isn't seen there: not waited for");
});

test("a terminal's sign-in on a host: ssh's line there (on the PATH a start finds agents on there, forwarding no SSH agent and no X11), in a terminal here that closes once it ended well", async () => {
  const onLab: AuthAction = { kind: "terminal", methodId: "oauth", label: "Sign in on lab in a terminal", argv: ["/usr/bin/gemini"], env: {}, shown: "/usr/bin/gemini" };
  const t = actionsOf({ ways: { lab: [onLab] } });
  t.fake.environment.variables.XDG_RUNTIME_DIR = root; // (ssh's connection folder goes there, not into yours)
  t.fake.answer.message = () => "Run";
  assert.equal((await t.actions.agentSignIn(GEMINI, "oauth", "lab")).ok, true);
  assert.equal(t.fake.recorded.messages[0].text, "Sign in to Gemini CLI in a terminal on lab?");
  assert.equal(t.fake.recorded.messages[0].options?.detail, "It runs:\n/usr/bin/gemini");
  const line = terminalLine({ kind: "ssh", host: "lab" }, AGENT_PATH + "/usr/bin/gemini", "python3", "/opt/talpy/code", t.fake.environment.variables, false);
  assert.deepEqual(t.terminals.runs.map((r) => [r.command, r.place]), [[`${line} && exit`, { kind: "local" }]]);
  // (whatever ~/.ssh/config says for lab: the command may be a package's; Claude's own terminals there stay as they were)
  assert.match(line, /^ssh .* -o ForwardX11=no -o ForwardAgent=no -t lab 'sh -c /);
  assert.doesNotMatch(terminalLine({ kind: "ssh", host: "lab" }, "claude", "python3", "/opt/talpy/code", t.fake.environment.variables), /Forward(Agent|X11)/);
  assert.deepEqual(t.signIns.map((s) => s.machine), [LAB]);
  // the window's own host (Remote-SSH): its terminal runs there, the command on AGENT_PATH too (no SSH agent's
  // socket, no X display, whatever the window's connection forwards), in a subshell: the terminal's shell keeps its own; and in the
  // home folder, as a start does, not the window's: npx would run a copy of the package that the repository opened has
  const w = actionsOf({ ways: { lab: [onLab] }, currentHost: "lab" });
  w.fake.answer.message = () => "Run";
  await w.actions.agentSignIn(GEMINI, "oauth", "lab");
  assert.deepEqual(w.terminals.runs.map((r) => [r.command, r.place]), [[`(cd || exit; ${AGENT_PATH}/usr/bin/gemini) && exit`, { kind: "windowHost" }]]);
  const home = mkdtempSync(join(tmpdir(), "talpy-den-window-host-"));
  try {
    const shown = execFileSync("/bin/sh", ["-c", w.terminals.runs[0].command.replace(/^\((.*)\/usr\/bin\/gemini\) && exit$/s, "($1pwd; env) && echo \"kept $SSH_AUTH_SOCK $DISPLAY in $PWD\"")],
      { encoding: "utf8", cwd: "/usr", env: { HOME: home, PATH: "/usr/bin:/bin", SSH_AUTH_SOCK: "/tmp/agent.sock", DISPLAY: ":0", XAUTHORITY: "/tmp/xauth" } });
    assert.doesNotMatch(shown, /^(SSH_AUTH_SOCK|DISPLAY|XAUTHORITY)=/m);
    assert.equal(shown.split("\n")[0], home);
    assert.match(shown, /^kept \/tmp\/agent\.sock :0 in \/usr$/m);
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
  // a container: remote.py's attach line for an agent's sign-in (an ssh to a container's host forwards nothing
  // either), in a terminal here
  const shown = "npx -y @google/gemini-cli@0.73.0";
  const onWeb: AuthAction = { kind: "terminal", methodId: "oauth", label: "Sign in in web in a terminal", argv: shown.split(" "), env: {}, shown };
  const c = actionsOf({ ways: { "docker:web": [onWeb] } });
  c.fake.answer.message = () => "Run";
  assert.equal((await c.actions.agentSignIn(GEMINI, "oauth", "docker:web")).ok, true);
  assert.equal(c.fake.recorded.messages[0].text, "Sign in to Gemini CLI in a terminal in web?");
  assert.deepEqual(c.terminals.runs.map((r) => [r.command, r.place]),
    [[`python3 -I /opt/talpy/code/remote.py --attach-agent docker:web ${shellQuote(AGENT_PATH + shown)} && exit`, { kind: "local" }]]);
  assert.deepEqual(c.signIns.map((s) => s.machine), [{ kind: "remote", ident: "docker:web" }]);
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
    ["Gemini CLI asks you to open a page to sign in.", { modal: true, detail: "Enter the code ABCD-1234\n\nOpens example.com\nhttps://example.com/device" }, ["Open"]]);
  t.fake.answer.message = () => undefined;
  assert.equal(await t.link()!({ message: "Go to the page\r\nand enter \x1b[8mABCD", url: "https://example.com/\u202edevice" }), false, "not opened");
  assert.equal(t.fake.recorded.external.length, 1);
  assert.equal(t.fake.recorded.messages[1].options?.detail, "Go to the page\nand enter \\x1b[8mABCD\n\nOpens example.com\nhttps://example.com/\\u202edevice", "its lines as lines, other controls escaped");

  // the sign-in ends (it timed out) while the link is shown: declined, and an Open after it opens nothing
  let press!: (v: string | undefined) => void;
  t.fake.message = (() => new Promise<string | undefined>((done) => (press = done))) as typeof t.fake.message;
  let end!: () => void;
  const stale = t.link()!({ message: "Enter the code", url: "https://example.com/late", over: new Promise<void>((done) => (end = done)) });
  await sleep(10);
  end();
  assert.equal(await stale, false);
  press("Open");
  await sleep(10);
  assert.equal(t.fake.recorded.external.length, 1);

  // the window's session ends while the link is shown: declined
  t.fake.message = (() => new Promise(() => undefined)) as typeof t.fake.message;
  const pending = t.link()!({ message: "Enter the code", url: "https://example.com/device" });
  await sleep(10);
  t.actions.dispose();
  assert.equal(await pending, false);
  assert.equal(await t.link()!({ message: "Enter the code", url: "https://example.com/device" }), false, "(none shown after)");
  assert.equal(t.fake.recorded.external.length, 1);

  const failing = actionsOf({ ways: { "": [{ kind: "agent", methodId: "oauth", label: "" }] }, answer: { ok: false, message: "Gemini CLI didn't sign in: me@example.com isn't allowed" } });
  assert.equal((await failing.actions.agentSignIn(GEMINI, "oauth")).ok, false);
  assert.deepEqual(failing.errors, ["Gemini CLI didn't sign in: me@example.com isn't allowed"]);
  // (asked for by a page, which says it: answered alone)
  assert.deepEqual(await failing.actions.agentSignIn(GEMINI, "oauth", undefined, true), { ok: false, message: "Gemini CLI didn't sign in: me@example.com isn't allowed" });
  assert.equal(failing.errors.length, 1);
  assert.ok(!failing.fake.recorded.logs.some((l) => l.includes("example.com")), "not logged");
});

test("a variable to set: said; a way the agent doesn't offer, or no agents' host: refused", async () => {
  const said = "Set GEMINI_API_KEY in Talpy Den's environment, then restart Talpy Den's core (see Coding agents → A variable for an agent, in the documentation).";
  const t = actionsOf({ ways: { "": [{ kind: "env", methodId: "key", label: "API key", vars: ["GEMINI_API_KEY"] }] }, answer: { ok: true, message: said } });
  assert.equal((await t.actions.agentSignIn(GEMINI, "key")).ok, true);
  assert.deepEqual(t.infos, [said]);
  assert.deepEqual([await t.actions.agentSignIn(GEMINI, "key", undefined, true), t.infos.length], [{ ok: true, message: said }, 1], "a page says it itself");
  assert.equal(t.terminals.runs.length, 0);

  const other = actionsOf();
  assert.equal(other.made(), 0, "the agents' host isn't asked for till a sign-in");
  assert.deepEqual(await other.actions.agentSignIn(GEMINI, "nope"), { ok: false, message: "Gemini CLI doesn't offer that sign-in anymore." });
  assert.deepEqual(other.errors, ["Gemini CLI doesn't offer that sign-in anymore."]);
  assert.equal(other.signIns.length, 0);
  assert.deepEqual(await other.actions.agentSignIn("claude-code", "x"), { ok: false, message: "" }, "not a coding agent's");

  const none = actionsOf();
  none.actions.agents = () => undefined;
  assert.deepEqual(await none.actions.agentSignIn(GEMINI, "oauth"), { ok: false, message: "Coding agents aren't available here." });
});
