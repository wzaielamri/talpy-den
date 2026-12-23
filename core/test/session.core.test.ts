// A window's session, started in one call and driven through its calls (core/src/session.ts), on a FakeHost and
// fake ports in the test environment (support/modes.ts: a made-up home with three made-up chats, no real claude),
// with the repository's own Python backend. Each test runs in every mode: in-process, and connected (the session
// in a core across a connection, the window's commands through RemoteSession: support/modes.ts).
// (Demo mode is for looking only: a click in it does nothing, so the clicks here are on the made-up home's chats.)

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";
import { test } from "node:test";
import { acpId } from "../src/agents";
import type { AcpAsk, AcpChatView, AcpHost, HostEvent } from "../src/agents/acp/host";
import { newChatState, type TurnState } from "../src/agents/acp/chat";
import { HERE } from "../src/agents/acp/machine";
import type { Backend } from "../src/agents/claudeCode/backend";
import { Emitter } from "../src/events";
import { Dashboard } from "../src/dashboard";
import type { PickItem } from "../src/host";
import type { Notifier } from "../src/notify";
import type { ClientKind } from "../src/protocol/hello";
import { agentsBusyOf } from "../src/agents/acp/atWork";
import { type SessionEnd, type SessionOptions, startOwnSession, startSession, type Session } from "../src/session";
import { demoState } from "./support/claudeState";
import { allGroups, countStates } from "../src/shared/model";
import type { HostMessage, RecentChat, ViewState } from "../src/shared/types";
import type { FakeHost } from "./fakeHost";
import type { FakePage } from "./support/fakePorts";
import { helpers, helpersEnded, MODES, sessionWorld, sleep, testEnvironment, until, type SessionWorld } from "./support/modes";
import { repoPath } from "./support/repo";

const linuxOnly = { skip: process.platform !== "linux" && "chats are found through /proc" };
const OPTIONS: SessionOptions = { codeDir: repoPath("package", "contents", "code"), settingsQuery: "@ext:test.talpy-den" };

// A session started on a world's host and ports, as the window reaches it (world.serve), disposed once the test
// is done
function started(world: SessionWorld, sessions: Session[]): Session {
  const session = world.serve(startSession(world.host, world.ports, OPTIONS));
  sessions.push(session);
  return session;
}

// The made-up home's chats as the state a page was sent lists them (none yet: [])
function listed(posts: HostMessage[]): RecentChat[] {
  return lastState(posts)?.status?.groups.flatMap((g) => g.recent ?? []) ?? [];
}

// The states a page was sent, and the last one
function statesOf(posts: HostMessage[]): ViewState[] {
  return posts.filter((m): m is Extract<HostMessage, { type: "state" }> => m.type === "state").map((m) => m.state);
}
function lastState(posts: HostMessage[]): ViewState | undefined {
  return statesOf(posts).at(-1);
}

// ---------------------------------------------------------------- the app's window

// The made-up chats' ids (tools/bench/fake_chats.py CHATS) and their folder
const SHORT = "b0000000-0000-4000-8000-000000000001";
const LONG = "b0000000-0000-4000-8000-000000000002";
const BENCH_APP = "repos/bench-app";

// The made-up SSH host an app's window shows (appWorld): the demo's build-server, its chats left out, with one plan
// and one memory of the demo's (their paths are made up too: only jump.py, a stand-in, is handed them)
const LAB = "build-server";
const LAB_PLAN = "demo-plan-1";
const LAB_MEMORY = "demo-mem-1";

// What a window says that would name VS Code as where you are, in the app (or offer what only VS Code has)
const VSCODE_HERE = /VS Code('s)? Claude|VS Code window|Claude Code extension isn't installed|Reload Window/;

// The app's python in these tests: a stand-in that notes each helper it was asked ($TALPY_ASKED: its words a line,
// apart by \x1f) and answers jump.py and accounts.py itself, so nothing opens (no terminal, VS Code or viewer) and no
// account changes (accounts.py runs for real with $TALPY_REAL_ACCOUNTS set: in the made-up home), and remote.py for
// the made-up host ($TALPY_HOST_STATUS: its check; $TALPY_HOST_FIND: its search). The rest runs the repository's
// backend.
let standIn: string | undefined;
function appPython(): string {
  if (standIn) return standIn;
  const python = path.join(testEnvironment().root, "python3-app");
  fs.writeFileSync(python, [
    "#!/bin/sh",
    `printf '%s\\037' "$@" >> "$TALPY_ASKED"; printf '\\n' >> "$TALPY_ASKED"`,
    'case "$2" in',
    `  */accounts.py) [ -n "$TALPY_REAL_ACCOUNTS" ] && exec python3 "$@"; echo '{"ok": true, "message": ""}'; exit 0 ;;`,
    `  */jump.py) echo '{"ok": true, "message": ""}'; exit 0 ;;`,
    '  */remote.py)',
    '    case "$3" in',
    '      --status) cat "$TALPY_HOST_STATUS" ;;',
    '      --find) cat "$TALPY_HOST_FIND" ;;',
    `      --last) echo '{"ok": true, "last": {}}' ;;`,
    `      --containers) echo '{"ok": true, "containers": [], "notes": []}' ;;`,
    `      --hosts) echo '{"ok": true, "hosts": [], "containers": []}' ;;`,
    `      *) echo '{"ok": false, "message": "not in this test"}' ;;`,
    "    esac",
    "    exit 0 ;;",
    "esac",
    'exec python3 "$@"',
  ].join("\n") + "\n", { mode: 0o755 });
  return (standIn = python);
}

// The made-up host's check and search, as remote.py would answer them (now)
function labAnswers(dir: string): { status: string; find: string } {
  const demo = demoState(Date.now());
  const result = structuredClone(demo.hosts.find((h) => h.name === LAB)!.result!);
  const mine = demo.status!.groups[0];
  const plan = mine.plans!.find((p) => p.key === LAB_PLAN)!;
  const memory = mine.memories!.find((m) => m.key === LAB_MEMORY)!;
  const [team] = result.groups;
  Object.assign(team, { sessions: [], recent: [], plans: [{ ...plan, profile: team.name }], memories: [{ ...memory, profile: team.name }] });
  result.counts = { waiting: 0, working: 0, idle: 0, done: 0, limit: 0 };
  result.overall = "idle";
  const status = path.join(dir, "status.json");
  const find = path.join(dir, "find.json");
  fs.writeFileSync(status, JSON.stringify({ ok: true, result }) + "\n");
  fs.writeFileSync(find, JSON.stringify({ ok: true, generatedAt: Date.now(), results: [], more: false, projects: [], plans: [],
                                          memories: [{ ...memory, profile: team.name, groupId: team.id, account: team.title }] }) + "\n");
  return { status, find };
}

// What an app's window asked a script (jump.py, accounts.py…): each run's words after the script's path, in order
function askedOf(log: string, script: string): string[][] {
  if (!fs.existsSync(log)) return [];
  return fs.readFileSync(log, "utf8").split("\n").filter(Boolean).map((l) => l.split("\x1f").slice(0, -1))
    .filter((words) => path.basename(words[1] ?? "") === script).map((words) => words.slice(2));
}

// Every text a window was given to show: its messages (with their details and buttons), its pick lists' and input
// boxes' words, its status bar messages, and the dashboard's own lines (its pages' states: actionError, actionInfo)
function shownTexts(fake: FakeHost, page: FakePage): string[] {
  const item = (i: PickItem) => [i.label, i.description, i.detail];
  return [
    ...fake.recorded.messages.flatMap((m) => [m.text, m.options?.detail, ...m.actions]),
    ...fake.recorded.picks.flatMap((p) => [p.options?.title, p.options?.placeHolder, ...p.items.flatMap(item)]),
    ...fake.recorded.quickPicks.flatMap((q) => [q.options.title, q.options.placeHolder, ...q.items.flatMap(item)]),
    ...fake.recorded.inputs.flatMap((i) => [i.title, i.prompt, i.placeHolder]),
    ...fake.recorded.newChats.flatMap((f) => [f.title, ...f.machines.map((m) => m.note), ...f.entries.flatMap(({ name, account: a }) => [
      name, a.needsTask, a.otherTalpy, ...a.off, ...a.places.flatMap((p) => [p.hint, p.task]), ...[...a.folders, ...(a.home ? [a.home] : [])].map((x) => x.talpy),
    ])]),
    ...fake.recorded.status,
    ...statesOf(page.posts).flatMap((s) => [s.actionError, s.actionInfo]),
  ].filter((t): t is string => typeof t === "string" && t !== "");
}

// A process of its own, outside any window of the test (its parent gone), listed as the made-up chat id's: a chat
// running elsewhere (its session file, as Claude writes one). end: it's ended (by pid) and its file goes
function runningChat(id: string): { end(): void } {
  const env = testEnvironment();
  const started = spawnSync("sh", ["-c", "sleep 600 >/dev/null 2>&1 & echo $!"], { encoding: "utf8" });
  const pid = Number(started.stdout.trim());
  if (!(pid > 0)) throw new Error(`no process: ${started.stderr}`);
  const file = path.join(env.home, ".claude", "sessions", `${pid}.json`);
  fs.writeFileSync(file, JSON.stringify({ pid, sessionId: id, cwd: path.join(env.home, BENCH_APP), kind: "interactive", entrypoint: "cli",
                                          status: "idle", startedAt: Date.now() }));
  return {
    end() {
      try {
        process.kill(pid, "SIGKILL");
      } catch {
        // (gone already)
      }
      fs.rmSync(file, { force: true });
    },
  };
}

// The timers and watchers this process has: its timers and file watches that keep it running
// (process.getActiveResourcesInfo), and every inotify watch it has (fs.watch, also one that doesn't keep it
// running, as the session's don't), from /proc
function resources(): { timeouts: number; fsEvents: number; watches: number } {
  const active = process.getActiveResourcesInfo();
  let watches = 0;
  for (const fd of fs.readdirSync("/proc/self/fdinfo")) {
    try {
      watches += fs.readFileSync(`/proc/self/fdinfo/${fd}`, "utf8").split("\n").filter((l) => l.startsWith("inotify wd:")).length;
    } catch {
      // (closed meanwhile)
    }
  }
  return { timeouts: active.filter((r) => r === "Timeout").length, fsEvents: active.filter((r) => r.startsWith("FSEvent")).length, watches };
}

// The window that notifies names itself to talpy_den.py as the copy that looks after the chats that keep going
// (--keeper): by its session alone, so it's the same name in-process, connected, and connected again after the core
// restarted (another core, another pid) or after a fall back in-process: a usage cap's hold it set stays its own
// (talpy_den.py hold_over), and a cap it changes still releases it
test("the keeper's name is the window's own: in-process, connected, after a core restart and a fall back", async () => {
  const first = sessionWorld("in-process");
  const window = { fake: first.fake, fakes: first.fakes };
  const keepers: string[] = [];
  for (const world of [first, sessionWorld("connected", window), sessionWorld("connected", window), sessionWorld("in-process", window)]) {
    const calls: string[][] = [];
    const backend = { status: async (args: string[]) => (calls.push(args), { status: demoState(Date.now()).status! }) } as unknown as Backend;
    const dash = new Dashboard(world.host, world.ports.editor, backend, { handle() {}, isLeader: () => true } as unknown as Notifier);
    try {
      await dash.refresh();
      assert.equal(calls.length, 1);
      keepers.push(calls[0][calls[0].indexOf("--keeper") + 1]);
    } finally {
      dash.dispose();
      world.dispose();
    }
  }
  const name = `vscode:${first.fake.environment.sessionId}`;
  assert.match(name, /^vscode:window-\d+$/);
  assert.deepEqual(keepers, [name, name, name, name]);
});

// A coding agents' host that holds these chats (key, state; a waiting one with an ask open), and notes each chat it's told
// to stop (cancel) and whether it was ended (dispose)
function agentsHostOf(chats: [string, TurnState, ("toGo" | undefined)?][]) {
  const events = new Emitter<HostEvent>();
  const cancelled: string[] = [];
  let disposed = 0;
  const views = chats.map(([key, state, toGo]): AcpChatView => {
    const st = newChatState(key, "/tmp", Date.now());
    st.state = state;
    const ask: AcpAsk = { id: `ask-${key}`, chatKey: key, toolCallId: null, title: "Run it?", kind: "execute", options: [], diff: [], command: "", at: Date.now() };
    return { key, machine: HERE, agent: acpId("gemini"), chatId: key, state: st, asks: state === "waiting" ? [ask] : [], queued: toGo ? ["go on"] : [],
             handedBack: 0, process: "running", offers: null, ...(toGo ? { toGo: true as const } : {}) };
  });
  const host = {
    events: events.event,
    chats: () => views,
    givesHistory: () => undefined,
    chat: (key: string) => views.find((v) => v.key === key),
    cancel: async (key: string) => void cancelled.push(key),
    dispose: () => void disposed++,
  } as unknown as AcpHost;
  return { host, events, cancelled, disposed: () => disposed };
}

// VS Code's window on its own core (no core service): its agents' host is its own session's, made at the first call that
// needs it and ended with that session, so a window that joins the core later (its own session ends, cut off) leaves
// none of its agents running where no window shows them
test("a window's own agents' host is made at its first use and ends with its own session", async () => {
  const agents = agentsHostOf([["w1", "working"]]);
  let made = 0;
  let given: Parameters<Parameters<typeof startOwnSession>[1]>[0] | undefined;
  const ended: (SessionEnd | undefined)[] = [];
  const own = startOwnSession(() => (made++, agents.host), (o) => {
    given = o;
    return { run: async () => undefined, agentsBusy: async () => agentsBusyOf(o.agentsIfMade?.()), dispose: async (end) => void ended.push(end) };
  });
  const told: AcpHost[] = [];
  given!.onAgentsMade!((h) => told.push(h));
  assert.deepEqual([given!.agentsOwn, given!.agentsIfMade!(), made], [true, undefined, 0], "its own; none made for a look");
  assert.deepEqual(await own.agentsBusy(), { working: 0, waiting: 0 });
  assert.equal(given!.agents!(), agents.host);
  assert.equal(given!.agents!(), agents.host);
  assert.deepEqual([made, told.length, await own.agentsBusy()], [1, 1, { working: 1, waiting: 0 }], "made once, and told");
  await own.dispose("cut off"); // (the window joined the core: KeptSession.retry)
  assert.deepEqual([ended, agents.disposed()], [["cut off"], 1], "the session ended, then its agents");
  assert.deepEqual([given!.agents!(), given!.agentsIfMade!(), made], [undefined, undefined, 1], "none made after");
});

for (const mode of MODES) {
  // (each test's sessions, disposed once it's done, the helpers they started ended, then its worlds: nothing of one
  // test is on its way in the next)
  const sessions: Session[] = [];
  const worlds: SessionWorld[] = [];
  const newWorld = (client: ClientKind = "vscode") => {
    const made = sessionWorld(mode, undefined, client);
    worlds.push(made);
    return made;
  };
  // An app's window (client "app") on the stand-in python (appPython), with the made-up host shown, no window raiser
  // on the desktop (XDG_CURRENT_DESKTOP empty), and clicks that open the chat itself, not its tab; asked: what it
  // asked a script. vscode: VS Code is on this computer (a code command on the window's PATH, a stand-in nothing runs)
  // with its Claude Code extension (a folder of its name in the made-up home's ~/.vscode/extensions; the window's
  // VSCODE_* variables never reach its helpers: helperEnv)
  const appWorld = (opts: { vscode?: boolean } = {}) => {
    const world = newWorld("app");
    const dir = fs.mkdtempSync(path.join(testEnvironment().root, "app-"));
    const log = path.join(dir, "asked");
    const lab = labAnswers(dir);
    world.fake.values.set("pythonPath", appPython());
    world.fake.values.set("sshHosts", [LAB]);
    world.fake.values.set("clickOpens", "terminal");
    const variables = world.fake.environment.variables;
    Object.assign(variables, { TALPY_ASKED: log, TALPY_HOST_STATUS: lab.status, TALPY_HOST_FIND: lab.find, XDG_CURRENT_DESKTOP: "" });
    if (opts.vscode) {
      const bin = path.join(dir, "bin");
      fs.mkdirSync(bin);
      fs.writeFileSync(path.join(bin, "code"), "#!/bin/sh\nexit 1\n", { mode: 0o755 });
      variables.PATH = [bin, variables.PATH ?? ""].join(path.delimiter);
      fs.mkdirSync(path.join(testEnvironment().home, ".vscode", "extensions", "anthropic.claude-code-2.0.37-linux-x64"), { recursive: true });
    }
    return { world, asked: (script: string) => askedOf(log, script) };
  };
  const done = async () => {
    for (const s of sessions.splice(0)) s.dispose();
    await helpersEnded();
    for (const w of worlds.splice(0)) w.dispose();
  };

  test(`${mode}: dispose stops its timers and watchers`, linuxOnly, async () => {
    const before = resources();
    const world = newWorld();
    const session = started(world, sessions);
    try {
      // (its checks begin once Python works: then the chats' folders are watched)
      assert.ok(await until(() => resources().watches > before.watches), "its watchers watch");
      await world.settle();
      assert.ok(resources().timeouts > before.timeouts, "its timers run");
    } finally {
      session.dispose();
    }
    await world.settle(); // (what it asked before it was disposed has answered)
    world.dispose(); // (connected: its connection too)
    const left = () => {
      const now = resources();
      return now.timeouts <= before.timeouts && now.fsEvents <= before.fsEvents && now.watches <= before.watches;
    };
    assert.ok(await until(left, 10000), `left over: ${JSON.stringify({ before, after: resources() })}`);
  });

  // (a part that throws as the session is built: what was made before it is undone, in reverse, and the throw
  // goes on to the caller)
  test(`${mode}: a session that fails as it starts leaves no timer or watcher behind`, linuxOnly, async () => {
    const before = resources();
    const world = newWorld();
    // (the last thing it does as it starts: show the window's status)
    Object.defineProperty(world.ports.window, "show", { value: () => {
      throw new Error("no status bar here");
    } });
    assert.throws(() => startSession(world.host, world.ports, OPTIONS), /no status bar here/);
    await world.settle();
    world.dispose();
    const left = () => {
      const now = resources();
      return now.timeouts <= before.timeouts && now.fsEvents <= before.fsEvents && now.watches <= before.watches;
    };
    assert.ok(await until(left, 10000), `left over: ${JSON.stringify({ before, after: resources() })}`);
  });

  test(`${mode}: a click on a chat the state lists opens its pane and posts its first state`, linuxOnly, async () => {
    const world = newWorld();
    const page = world.fakes.pages.open({ ready: true });
    started(world, sessions);
    try {
      assert.ok(await until(() => listed(page.posts).length === 3), "the made-up chats are listed");
      const chat = listed(page.posts).find((c) => c.name === "Bench short chat")!;
      page.say({ type: "open", chat: { key: chat.key } }); // (clickOpensPane: on, as by default)
      assert.ok(await until(() => world.fakes.chats.opened.length > 0), "its pane");
      assert.equal(world.fakes.chats.opened.length, 1);
      const surface = world.fakes.chats.opened[0];
      assert.equal(surface.key, `|${chat.sessionId}`);
      assert.equal(surface.title, "Bench short chat");
      assert.equal(surface.posts.length, 0, "nothing before its page is ready");
      surface.say({ type: "ready" });
      assert.ok(await until(() => surface.of("conversation").length > 0), "its conversation");
      const first = surface.posts[0];
      assert.equal(first.type, "chat");
      if (first.type === "chat") assert.deepEqual([first.chat.chatId, first.chat.name, first.chat.host], [chat.sessionId, "Bench short chat", ""]);
      const { answer } = surface.of("conversation")[0];
      assert.ok(answer.ok && answer.items?.some((i) => i.kind === "you"), "read from the made-up transcript");
      assert.deepEqual(world.fakes.terminals.runs, [], "no terminal: its pane");
    } finally {
      await done();
    }
  });

  // (VS Code's Open In ▸ in a chat's menu: where the window has Talpy Chat's side bar, which the view says with where
  // chats open by default, and again as that changes)
  test(`${mode}: the view says where a chat opens by default while the window has Talpy Chat's side bar`, linuxOnly, async () => {
    const world = newWorld();
    world.fakes.chats.sideBar = true;
    const page = world.fakes.pages.open({ ready: true });
    started(world, sessions);
    try {
      assert.ok(await until(() => lastState(page.posts)?.settings.chatPlace === "sideBar"), "in the side bar");
      world.fakes.chats.sideCan = true;
      world.fakes.chats.sideBar = false;
      assert.ok(await until(() => lastState(page.posts)?.settings.chatPlace === "tab"), "tabs by default: told at once");
      world.fakes.chats.sideCan = false;
      assert.ok(await until(() => lastState(page.posts)?.settings.chatPlace === undefined), "no side bar: none");
    } finally {
      await done();
    }
  });

  // A chat's tab waits for news of its chat (pane.py --conversation … --wait 50: up to 50 s); the window's session
  // closing ends that wait at once, so a core that stays (the service) keeps no helper of a window that's gone
  test(`${mode}: dispose ends a chat's wait for news`, linuxOnly, async () => {
    const world = newWorld();
    const page = world.fakes.pages.open({ ready: true });
    const session = started(world, sessions);
    const waits = () => helpers(true).filter((pid) => !helpers().includes(pid));
    try {
      assert.ok(await until(() => listed(page.posts).length === 3), "the made-up chats are listed");
      page.say({ type: "open", chat: { key: listed(page.posts).find((c) => c.name === "Bench short chat")!.key } });
      assert.ok(await until(() => world.fakes.chats.opened.length > 0), "its pane");
      world.fakes.chats.opened[0].say({ type: "ready" });
      assert.ok(await until(() => waits().length > 0), "its tab waits for news");
      await sleep(1000); // (its first look may answer at once: then it waits again)
      assert.ok(waits().length > 0, "and goes on waiting");
      session.dispose();
      assert.ok(await until(() => waits().length === 0, 3000), "the wait ended with its session");
    } finally {
      await done();
    }
  });

  // The tray's chat items run it: as a click on the chat's row (the page's "open"): its pane, or the chat itself
  test(`${mode}: openChat opens the chat as a click on its row`, linuxOnly, async () => {
    const world = newWorld();
    const page = world.fakes.pages.open({ ready: true });
    const session = started(world, sessions);
    try {
      assert.ok(await until(() => listed(page.posts).length === 3), "the made-up chats are listed");
      const chat = listed(page.posts).find((c) => c.name === "Bench short chat")!;
      await session.run({ call: "openChat", chat: { key: chat.key, sessionId: chat.sessionId, chatId: chat.sessionId, name: chat.name } as never });
      assert.ok(await until(() => world.fakes.chats.opened.length > 0), "its pane");
      assert.equal(world.fakes.chats.opened[0].title, "Bench short chat");
    } finally {
      await done();
    }
  });

  // VS Code's chat tab (a chat's resource dropped on the editor area, or the tab brought back as the window reloads:
  // chatEditor.ts): the chat by its id, in a tab of its own; one open already moves there; an id no list has opens nothing
  test(`${mode}: chatTab opens the chat by its id in a tab of its own`, linuxOnly, async () => {
    const world = newWorld();
    const page = world.fakes.pages.open({ ready: true });
    const session = started(world, sessions);
    try {
      // (asked before the first check came, as a tab brought back at the window's start is: it waits for it)
      const asked = session.run({ call: "chatTab", host: "", id: SHORT });
      assert.ok(await until(() => world.fakes.chats.opened.length > 0), "its pane");
      await asked;
      const pane = world.fakes.chats.opened[0];
      assert.deepEqual([pane.title, pane.where, pane.key], ["Bench short chat", "tab", `|${SHORT}`]);
      await session.run({ call: "chatTab", host: "", id: SHORT });
      assert.deepEqual([world.fakes.chats.opened.length, pane.moves], [1, ["tab"]], "open already: the same pane, moved to the tab");
      await session.run({ call: "chatTab", host: "", id: "c0000000-0000-4000-8000-000000000009" });
      await session.run({ call: "chatTab", host: "nowhere", id: LONG });
      await session.run({ call: "chatTab", host: 7, id: LONG } as never);
      await new Promise((r) => setTimeout(r, 200));
      assert.equal(world.fakes.chats.opened.length, 1, "no such chat, no such host, no host: nothing opens");
      assert.ok(listed(page.posts).length === 3);
    } finally {
      await done();
    }
  });

  // The app's tray item with Open chats in the chat area: its tile (made and shown), not a window
  test(`${mode}: the app's openChat opens the chat where Open chats in says`, linuxOnly, async () => {
    const world = newWorld("app");
    world.fake.values.set("chatOpensIn", "area");
    const page = world.fakes.pages.open({ ready: true });
    const session = started(world, sessions);
    try {
      assert.ok(await until(() => listed(page.posts).length === 3), "the made-up chats are listed");
      const chat = listed(page.posts).find((c) => c.name === "Bench short chat")!;
      await session.run({ call: "openChat", chat: { key: chat.key, sessionId: chat.sessionId, chatId: chat.sessionId, name: chat.name } as never });
      assert.ok(await until(() => world.fakes.chats.opened.length > 0), "its pane");
      assert.deepEqual([world.fakes.chats.opened[0].page.tile, world.fakes.chats.opened[0].revealed], [true, 1], "in a tile, shown");
    } finally {
      await done();
    }
  });

  // The tray's item names a chat as its menu was built: it's found again in the core's own state, as
  // a page's click is (by its row's key, else its id), so a ref gone stale (another name, an old command) isn't acted
  // on; a chat no list has any more opens nothing
  test(`${mode}: openChat acts on the chat as the core knows it now, not on the ref it was given`, linuxOnly, async () => {
    const world = newWorld();
    const page = world.fakes.pages.open({ ready: true });
    const session = started(world, sessions);
    try {
      assert.ok(await until(() => listed(page.posts).length === 3), "the made-up chats are listed");
      const chat = listed(page.posts).find((c) => c.name === "Bench short chat")!;
      await session.run({ call: "openChat", chat: { key: chat.key, sessionId: chat.sessionId, chatId: chat.sessionId, name: "an old name", openCommand: "echo stale" } as never });
      assert.ok(await until(() => world.fakes.chats.opened.length > 0), "its pane");
      assert.equal(world.fakes.chats.opened[0].title, "Bench short chat", "the chat as the core knows it");
      // its row's key changed since (it ended: "…/recent"): found by its id
      await session.run({ call: "openChat", chat: { key: "an/old/key", sessionId: chat.sessionId, chatId: chat.sessionId, name: "an old name" } as never });
      await new Promise((r) => setTimeout(r, 200));
      assert.equal(world.fakes.chats.opened.length, 1, "the same chat: its pane, brought up");
      await session.run({ call: "openChat", chat: { key: "gone/x/chat", sessionId: "gone-id", chatId: "gone-id", name: "gone" } as never });
      await new Promise((r) => setTimeout(r, 200));
      assert.equal(world.fakes.chats.opened.length, 1, "a chat no list has: nothing opens");
    } finally {
      await done();
    }
  });

  // A pane's header act across the connection too: answered by its id (chatActDone), to that pane
  test(`${mode}: a pane's chatAct is answered by its id`, linuxOnly, async () => {
    const world = newWorld();
    const page = world.fakes.pages.open({ ready: true });
    started(world, sessions);
    try {
      assert.ok(await until(() => listed(page.posts).length === 3), "the made-up chats are listed");
      page.say({ type: "open", chat: { key: listed(page.posts).find((c) => c.name === "Bench short chat")!.key } });
      assert.ok(await until(() => world.fakes.chats.opened.length === 1), "its pane");
      const pane = world.fakes.chats.opened[0];
      pane.say({ type: "ready" });
      pane.say({ type: "chatAct", act: { act: "tile" }, id: 3 }); // (no chat area here: not taken)
      pane.say({ type: "chatAct", act: { act: "window" }, id: 4 });
      assert.ok(await until(() => pane.of("chatActDone").length === 2), JSON.stringify(pane.of("chatActDone")));
      assert.deepEqual(pane.of("chatActDone").sort((a, b) => a.id - b.id), [{ type: "chatActDone", id: 3, ok: false }, { type: "chatActDone", id: 4, ok: true }]);
    } finally {
      await done();
    }
  });

  test(`${mode}: chatKey goes to the pane in front`, linuxOnly, async () => {
    const world = newWorld();
    const page = world.fakes.pages.open({ ready: true });
    const session = started(world, sessions);
    try {
      assert.ok(await until(() => listed(page.posts).length === 3), "the made-up chats are listed");
      for (const name of ["Bench short chat", "Bench long chat"]) page.say({ type: "open", chat: { key: listed(page.posts).find((c) => c.name === name)!.key } });
      assert.ok(await until(() => world.fakes.chats.opened.length === 2), "their panes");
      const [short, long] = world.fakes.chats.opened;
      short.say({ type: "ready" });
      long.say({ type: "ready" });
      long.active = true; // (in front, with the focus)
      await session.run({ call: "chatKey", key: "find" });
      assert.deepEqual([short.of("key"), long.of("key")], [[], [{ type: "key", key: "find" }]]);
      long.active = false;
      await session.run({ call: "chatKey", key: "find" });
      assert.equal(long.of("key").length + short.of("key").length, 1, "no pane in front: none");
    } finally {
      await done();
    }
  });

  test(`${mode}: nextChat with nothing waiting shows the view`, linuxOnly, async () => {
    const world = newWorld();
    const session = started(world, sessions);
    try {
      await world.settle(); // (the first check: none of the made-up chats runs)
      await session.run({ call: "nextChat" });
      assert.equal(world.fake.recorded.views, 1);
      assert.deepEqual([world.fakes.terminals.runs, world.fakes.chats.opened], [[], []]);
    } finally {
      await done();
    }
  });

  test(`${mode}: toggleDemo says so in an info message, and the window view shows the demo's waiting count and badge`, linuxOnly, async () => {
    const world = newWorld();
    const session = started(world, sessions);
    const messages = () => world.fake.recorded.messages.map((m) => [m.level, m.text]);
    try {
      await world.settle();
      await session.run({ call: "toggleDemo" });
      assert.deepEqual(messages(), [["info", "Talpy Den shows made-up demo chats now."]]);
      const demo = demoState(Date.now());
      const waiting = countStates(allGroups(demo.status, demo.hosts)).waiting;
      assert.ok(waiting > 0);
      const shown = world.fakes.window.shown.at(-1)!;
      assert.deepEqual([shown.status.demo, shown.status.overall, shown.status.count, shown.badge.waiting], [true, "waiting", waiting, waiting]);
      assert.equal(shown.context["talpyDen.needsYou"], true);
      await session.run({ call: "toggleDemo" });
      assert.deepEqual(messages().at(-1), ["info", "Talpy Den shows your chats again."]);
      assert.deepEqual([world.fakes.window.shown.at(-1)!.status.demo, world.fakes.window.shown.at(-1)!.badge.waiting], [false, 0]);
    } finally {
      await done();
    }
  });

  test(`${mode}: answerOldest with nothing waiting says why in an info message`, linuxOnly, async () => {
    const world = newWorld();
    const session = started(world, sessions);
    try {
      await session.run({ call: "answerOldest", decision: "allow" });
      assert.deepEqual(world.fake.recorded.messages.map((m) => [m.level, m.text]), [["info", "Talpy Den: No chat waits for a permission"]]);
      assert.deepEqual(world.fake.recorded.status, [], "no status bar message");
    } finally {
      await done();
    }
  });

  // Two windows of one process: the one focused last leads, and only it asks week.py --monday-recap (its
  // first ask a minute after it starts: the timers mocked, the helpers real). The python both run with notes
  // what each window asked, and answers the Monday recap itself (due, made-up numbers)
  test(`${mode}: the Monday recap is asked only by the leader`, linuxOnly, async (t) => {
    const env = testEnvironment();
    const python = path.join(env.root, "python3-asked");
    const recap = { ok: true, due: true, workedMs: 7_200_000, chats: 3, youMs: 1_800_000, prompts: 12, project: "bench-app", workedBefore: 3_600_000 };
    fs.writeFileSync(python, [
      "#!/bin/sh",
      `printf '%s\\n' "$*" >> "$TALPY_ASKED"`,
      // (whether to keep all chats: asked before, so the recap is all that's said)
      `case "$2 $3" in */week.py\\ --monday-recap) echo '${JSON.stringify(recap)}'; exit ;; */cleanup.py\\ --ask) echo '{"ok": true, "ask": false}'; exit ;; esac`,
      'exec python3 "$@"',
    ].join("\n") + "\n", { mode: 0o755 });
    const [a, b] = [newWorld(), newWorld()];
    const asked = (w: SessionWorld) => path.join(env.root, `${w.fake.environment.sessionId}.asked`);
    for (const w of [a, b]) {
      w.fake.values.set("pythonPath", python);
      w.fake.environment.variables.TALPY_ASKED = asked(w);
      w.fake.answer.message = (_text, actions) => actions.find((x) => x === "Open the Recap");
    }
    const page = a.fakes.pages.open({ ready: true });
    t.mock.timers.enable({ apis: ["setTimeout", "setInterval"] });
    started(a, sessions);
    started(b, sessions);
    try {
      b.fake.setFocused(true);
      a.fake.setFocused(true); // (focused last: a leads)
      await a.settle();
      // (the first checks, then a minute on: each in its own step, so no helper's timeout comes due meanwhile)
      t.mock.timers.tick(59_999);
      await a.settle();
      t.mock.timers.tick(1);
      await a.settle();
      const recapAsked = (w: SessionWorld) => fs.readFileSync(asked(w), "utf8").split("\n").filter((l) => l.includes("week.py --monday-recap"));
      assert.equal(recapAsked(a).length, 1, "the leader asked");
      assert.deepEqual(recapAsked(b), [], "the other window didn't");
      const said = `Your week with Claude: Claude worked 2h 0m over 3 chats; you, 30m and 12 prompts. `
        + "Most of it in bench-app. 100% more than the week before.";
      assert.deepEqual(a.fake.recorded.messages.map((m) => [m.level, m.text, m.actions]), [["info", said, ["Open the Recap"]]]);
      assert.deepEqual(b.fake.recorded.messages, []);
      // Open the Recap: the view on its Recap tab
      assert.deepEqual(page.of("showTab").at(-1), { type: "showTab", tab: "week" });
      assert.deepEqual([a.fake.recorded.views, b.fake.recorded.views], [1, 0]);
    } finally {
      await done();
    }
  });

  // The lead is a window's, counted while its session lives: once one is disposed, another of the process
  // takes it at its next check (which asks whether it leads: the one that notifies looks after the chats that
  // keep going)
  test(`${mode}: after a session's dispose another session leads`, linuxOnly, async () => {
    const [a, b] = [newWorld(), newWorld()];
    const one = started(a, sessions);
    const two = started(b, sessions);
    // (none: free, as a leading window's dispose leaves it till the next window claims it)
    const lead = (): string | undefined => {
      const file = path.join(testEnvironment().cache, "vscode-notify.json");
      return fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, "utf8")).session : undefined;
    };
    try {
      b.fake.setFocused(true);
      a.fake.setFocused(true); // (focused last: a leads)
      await a.settle();
      await two.run({ call: "refresh" });
      await b.settle();
      assert.equal(lead(), a.fake.environment.sessionId, "a leads, b doesn't take it");
      one.dispose();
      await two.run({ call: "refresh" });
      assert.ok(await until(() => lead() === b.fake.environment.sessionId, 15000), "b leads");
    } finally {
      await done();
    }
  });

  // The app's window goes through what VS Code's says in its own words, and checks that none of it names VS Code
  // as where you are: the account switch (one account here), a chat running elsewhere with no raiser, a host's plan
  // and memory, Find a Chat's memory of a host, and the time a task queued for later starts
  test(`${mode}: an app session never says this VS Code window or VS Code's Claude`, linuxOnly, async () => {
    const { world, asked } = appWorld();
    const page = world.fakes.pages.open({ ready: true });
    const session = started(world, sessions);
    const running = runningChat(SHORT);
    const shown = () => lastState(page.posts);
    // (the made-up chat that runs: a row of its own, not a recent chat)
    const row = () => shown()?.status?.groups.flatMap((g) => g.sessions).find((s) => s.sessionId === SHORT && s.pid);
    try {
      assert.ok(await until(() => !!row() && !!shown()?.hosts.find((h) => h.name === LAB)?.ok), "the running chat and the host");
      await session.run({ call: "switchAccount" });
      assert.deepEqual(world.fake.recorded.messages.map((m) => [m.text, m.actions]), [
        ["There's one Claude account on this computer. Add another one (a ~/.claude-NAME folder, signed in with Claude's own login) to switch between them.", ["Add Account…"]],
      ]);
      // a chat running elsewhere (XDG_CURRENT_DESKTOP empty: nothing here brings its window up)
      page.say({ type: "open", chat: { key: row()!.key } });
      assert.ok(await until(() => asked("jump.py").some((a) => a[0] === SHORT)), "jump.py brings it up, as Plasma's");
      // the host's plan, to change it, and its memory
      page.say({ type: "openPlan", groupId: "demo-team", host: LAB, plan: LAB_PLAN, edit: true });
      page.say({ type: "openMemory", groupId: "demo-team", host: LAB, memory: LAB_MEMORY });
      assert.ok(await until(() => asked("jump.py").filter((a) => a[0] === "--remote-edit").length === 2), "both open in VS Code connected to it");
      // Find a Chat: the host's memory
      const finding = session.run({ call: "findChat" });
      assert.ok(await until(() => world.fake.recorded.quickPicks.length === 1));
      const qp = world.fake.recorded.quickPicks[0];
      qp.type("runInBand");
      const found = () => qp.items.find((i) => i.label.startsWith("$(note) Run the tests"));
      assert.ok(await until(() => !!found()), "its memory is found");
      qp.accept(found());
      await finding;
      assert.ok(await until(() => asked("jump.py").filter((a) => a[0] === "--remote-edit").length === 3), "picked, it opens in VS Code too");
      // New Chat…: its dialog, a task to start later, in a folder chosen there: the day, then the time (none given)
      world.fake.answer.newChat = (form) => ({ go: true, machine: form.machine, entry: form.entry, task: "Fix the flaky test", folder: { kind: "chosen", path: "/srv/app" },
                                               place: form.place, when: "schedule", ...form.entries[0].starts });
      world.fake.answer.pick = (items) => items[0];
      world.fake.answer.input = () => undefined;
      await session.run({ call: "newChat" });
      assert.equal(world.fake.recorded.newChats.length, 1, "the app's dialog, not the quick pick");
      assert.equal(world.fake.recorded.inputs.at(-1)?.prompt,
        "The time it starts, e.g. 14:30. It starts in the background then (or as soon as Talpy Den runs again).");
      await world.settle();
      const said = shownTexts(world.fake, page);
      assert.ok(said.length > 10, "(it said things)");
      assert.deepEqual(said.filter((t) => VSCODE_HERE.test(t)), []);
      assert.deepEqual(world.fake.recorded.reloads, 0);
    } finally {
      running.end();
      await done();
    }
  });

  // There's no terminal of the app's own: a chat opens where Plasma's opens it (jump.py: its window brought up, or
  // reopened in the desktop's terminal app), whatever openIn (a VS Code setting, kept in a file the app shares) says
  test(`${mode}: in the app, chats open in the desktop's terminal whatever openIn says`, linuxOnly, async () => {
    const { world, asked } = appWorld();
    world.fake.values.set("openIn", "vscode");
    const page = world.fakes.pages.open({ ready: true });
    started(world, sessions);
    try {
      assert.ok(await until(() => listed(page.posts).length === 3), "the made-up chats are listed");
      page.say({ type: "open", chat: { key: listed(page.posts).find((c) => c.name === "Bench long chat")!.key } });
      assert.ok(await until(() => asked("jump.py").length > 0), "jump.py opens it");
      assert.deepEqual(asked("jump.py"), [[LONG, "--profile", ".claude"]]);
      assert.deepEqual([world.fakes.terminals.runs, world.fakes.chats.opened], [[], []], "no terminal of the window's, no tab");
    } finally {
      await done();
    }
  });

  // No Claude Code panel to switch: Default Claude Account… makes the account the default, as Plasma's Default
  // Account and Claude Accounts → Make Default do (accounts.py --default: plain claude where ~/.claude is a link, and
  // VS Code's Claude where VS Code is), asked first as in VS Code; no reload, no setting of VS Code's written here
  test(`${mode}: in the app, Default Claude Account makes the default for plain claude`, linuxOnly, async () => {
    const work = path.join(testEnvironment().home, ".claude-work");
    fs.mkdirSync(work);
    fs.writeFileSync(path.join(work, ".profile-name"), "work\n");
    const { world, asked } = appWorld();
    const page = world.fakes.pages.open({ ready: true });
    const session = started(world, sessions);
    try {
      assert.ok(await until(() => (lastState(page.posts)?.status?.groups.length ?? 0) === 2), "both accounts are listed");
      world.fake.answer.pick = (items) => items.find((i) => /^work\b/.test(i.label));
      world.fake.answer.message = (text) => (text === "Make work the default account?" ? "Make Default" : undefined);
      await session.run({ call: "switchAccount" });
      const [pick] = world.fake.recorded.picks;
      assert.deepEqual([pick.options?.title, pick.options?.placeHolder],
        ["Default Claude Account", "Listed first; plain claude (~/.claude, where it's a link) runs on it"]);
      assert.deepEqual(asked("accounts.py").filter((a) => a[0] === "--default"), [["--default", ".claude-work"]]);
      const asks = world.fake.recorded.messages.filter((m) => m.options?.modal);
      assert.deepEqual(asks.map((m) => [m.text, m.options?.detail, m.actions]),
        [["Make work the default account?", "It's listed first. Plain `claude` stays on ~/.claude, a folder.", ["Make Default"]]]);
      assert.deepEqual([world.fake.recorded.reloads, world.fake.recorded.updates], [0, []], "no reload, no setting");
      assert.deepEqual(shownTexts(world.fake, page).filter((t) => VSCODE_HERE.test(t)), []);
    } finally {
      fs.rmSync(work, { recursive: true, force: true });
      await done();
    }
  });

  // The tray's Default Account radios: a click makes that account the default, as the widget's Default
  // Account does (accounts.py --default with its folder), through the account switch, which asks first as the app's
  // Default Claude Account… does; an account gone since the menu was made: nothing; the default one's radio (Electron
  // clicks a radio that's checked already): nothing, as the widget's, neither asked nor said
  test(`${mode}: makeDefault switches to that account as the widget does`, linuxOnly, async () => {
    const work = path.join(testEnvironment().home, ".claude-work");
    fs.mkdirSync(work);
    fs.writeFileSync(path.join(work, ".profile-name"), "work\n");
    const { world, asked } = appWorld();
    const page = world.fakes.pages.open({ ready: true });
    const session = started(world, sessions);
    try {
      assert.ok(await until(() => (lastState(page.posts)?.status?.groups.length ?? 0) === 2), "both accounts are listed");
      const already = lastState(page.posts)!.status!.groups.find((g) => g.defaultHere);
      assert.equal(already?.chatProfile, ".claude", "~/.claude is the default");
      const said = world.fake.recorded.messages.length;
      await session.run({ call: "makeDefault", profile: ".claude" });
      assert.deepEqual([asked("accounts.py").filter((a) => a[0] === "--default"), world.fake.recorded.messages.slice(said)], [[], []]);
      world.fake.answer.message = (text) => (text === "Make work the default account?" ? "Make Default" : undefined);
      await session.run({ call: "makeDefault", profile: ".claude-work" });
      assert.deepEqual(asked("accounts.py").filter((a) => a[0] === "--default"), [["--default", ".claude-work"]]);
      assert.deepEqual(world.fake.recorded.messages.filter((m) => m.options?.modal).map((m) => m.text), ["Make work the default account?"]);
      // (an account no longer listed: nothing asked, nothing run)
      await session.run({ call: "makeDefault", profile: ".claude-gone" });
      assert.deepEqual([asked("accounts.py").filter((a) => a[0] === "--default").length, world.fake.recorded.messages.filter((m) => m.options?.modal).length], [1, 1]);
    } finally {
      fs.rmSync(work, { recursive: true, force: true });
      await done();
    }
  });

  // Talpy's level in the tray's More: the setting talpyLevel, as the … menu's Make Talpy Playful,
  // Quiet and Still write it; the window's view follows (the tray's menu: no games unless he's playful, the level checked;
  // the context key the menus show by)
  test(`${mode}: setTalpyLevel sets talpyLevel`, linuxOnly, async () => {
    const world = newWorld("app");
    const session = started(world, sessions);
    try {
      assert.ok(await until(() => world.fakes.window.shown.at(-1)?.menu.level === "playful"), "the pets and their games, as by default");
      assert.deepEqual(world.fakes.window.shown.at(-1)!.menu.games, ["peekaboo", "run", "dig"]);
      await session.run({ call: "setTalpyLevel", level: "still" });
      assert.deepEqual(world.fake.recorded.updates.map((u) => [u.section, u.key, u.value]), [["talpyDen", "talpyLevel", "still"]]);
      assert.ok(await until(() => world.fakes.window.shown.at(-1)!.menu.level === "still"), "the tray's view follows");
      assert.deepEqual([world.fakes.window.shown.at(-1)!.menu.games, world.fakes.window.shown.at(-1)!.context["talpyDen.talpyLevel"]], [[], "still"]);
      await session.run({ call: "setTalpyLevel", level: "quiet" });
      assert.equal(world.fake.values.get("talpyLevel"), "quiet");
      await session.run({ call: "setTalpyLevel", level: "loud" as never });
      assert.equal(world.fake.values.get("talpyLevel"), "quiet", "a level it doesn't take: nothing written");
    } finally {
      await done();
    }
  });

  // Open Usage Page on claude.ai in the tray's More: the page, in the browser (the host's link opener)
  test(`${mode}: openUsagePage opens claude.ai's usage page`, linuxOnly, async () => {
    const world = newWorld("app");
    const session = started(world, sessions);
    try {
      await session.run({ call: "openUsagePage" });
      assert.deepEqual(world.fake.recorded.external, ["https://claude.ai/settings/usage"]);
    } finally {
      await done();
    }
  });

  // What accounts.py --default says, the app shows, as Plasma does: run for real here (the made-up home, with VS Code
  // on this computer and its settings in the test's own config folder), it moves VS Code's Claude too, a program the
  // app does change where VS Code is, and says so in its own words
  test(`${mode}: in the app, Default Claude Account shows what accounts.py did, VS Code's Claude too`, linuxOnly, async () => {
    const env = testEnvironment();
    const work = path.join(env.home, ".claude-work");
    fs.mkdirSync(work);
    fs.writeFileSync(path.join(work, ".profile-name"), "work\n");
    const settings = path.join(env.home, ".config", "Code", "User", "settings.json");
    fs.mkdirSync(path.dirname(settings), { recursive: true });
    fs.writeFileSync(settings, JSON.stringify({ "claudeCode.environmentVariables": [{ name: "CLAUDE_CONFIG_DIR", value: path.join(env.home, ".claude") }] }));
    const { world, asked } = appWorld({ vscode: true });
    world.fake.environment.variables.TALPY_REAL_ACCOUNTS = "1";
    world.fake.values.set("sshHosts", []);
    const page = world.fakes.pages.open({ ready: true });
    const session = started(world, sessions);
    try {
      assert.ok(await until(() => (lastState(page.posts)?.status?.groups.length ?? 0) === 2), "both accounts are listed");
      world.fake.answer.pick = (items) => items.find((i) => /^work\b/.test(i.label));
      world.fake.answer.message = (text) => (text === "Make work the default account?" ? "Make Default" : undefined);
      await session.run({ call: "switchAccount" });
      assert.deepEqual(asked("accounts.py").filter((a) => a[0] === "--default"), [["--default", ".claude-work"]]);
      assert.deepEqual(world.fake.recorded.messages.filter((m) => m.level === "info").map((m) => m.text), [
        "work is the default account: VS Code's Claude (new chats there; a window's Claude Code panel once the window reloads) runs on it; "
          + "plain claude stays on ~/.claude (a folder, not a link): run claude-work for this account",
      ]);
      assert.match(fs.readFileSync(settings, "utf8"), /\.claude-work/, "VS Code's setting, in the test's own config folder");
      assert.deepEqual([world.fake.recorded.reloads, world.fake.recorded.updates], [0, []], "no reload, no setting of the window's");
    } finally {
      fs.rmSync(work, { recursive: true, force: true });
      fs.rmSync(settings, { force: true });
      await done();
    }
  });

  // Reopen in a Claude Code panel, with VS Code on this computer (its Claude on the made-up account): a chat that
  // isn't running reopens in VS Code's Claude Code panel through jump.py, as Plasma's openChatsIn "vscode" does, never
  // in a panel of the window's; the New Chat dialog's Claude Code starts one there too (jump.py --new-chat --vscode), in
  // the folder picked in it (the app has none open)
  test(`${mode}: in the app, Click opens claudeCode resumes the chat in VS Code through jump.py, and starts a new one there`, linuxOnly, async () => {
    const env = testEnvironment();
    const settings = path.join(env.home, ".config", "Code", "User", "settings.json");
    fs.mkdirSync(path.dirname(settings), { recursive: true });
    fs.writeFileSync(settings, JSON.stringify({ "claudeCode.environmentVariables": [{ name: "CLAUDE_CONFIG_DIR", value: path.join(env.home, ".claude") }] }));
    const { world, asked } = appWorld({ vscode: true });
    world.fake.values.set("clickOpens", "claudeCode");
    world.fake.values.set("sshHosts", []); // (this computer's account alone: New Chat… asks for none)
    const page = world.fakes.pages.open({ ready: true });
    const session = started(world, sessions);
    try {
      assert.ok(await until(() => listed(page.posts).length === 3 && lastState(page.posts)?.claudeCode.available === true), "VS Code's Claude is there");
      assert.deepEqual(lastState(page.posts)?.claudeCode, { available: true, profileKey: ".claude" });
      page.say({ type: "open", chat: { key: listed(page.posts).find((c) => c.name === "Bench short chat")!.key } });
      assert.ok(await until(() => asked("jump.py").length > 0), "jump.py reopens it");
      assert.deepEqual(asked("jump.py"), [["--resume", SHORT, "--profile", ".claude", "--vscode"]]);
      // (the made-up account has no project folder of its own yet: one chosen in the dialog's Choose a Folder…)
      world.fake.answer.newChat = (form) => ({ go: true, machine: form.machine, entry: form.entry, task: "", folder: { kind: "chosen", path: path.join(env.home, BENCH_APP) },
                                               place: "panel", when: "now", ...form.entries[0].starts });
      await session.run({ call: "newChat" });
      const { account } = world.fake.recorded.newChats[0].entries[0];
      assert.deepEqual([account.folders, account.places.map((p) => p.place)], [[], ["talpy", "terminal", "panel"]],
        "offered as VS Code offers it");
      assert.deepEqual([world.fake.recorded.picks, world.fake.recorded.choices], [[], []], "nothing asked next");
      assert.deepEqual(asked("jump.py")[1], ["--new-chat", ".claude", "--cwd", path.join(env.home, BENCH_APP), "--vscode"]);
      assert.deepEqual([world.fakes.terminals.runs, world.fakes.editor.calls.filter((c) => c.name === "openPanelChat")], [[], []], "no terminal, no panel");
    } finally {
      fs.rmSync(settings, { force: true });
      await done();
    }
  });

  // An SSH host's plan or memory, to change, goes to VS Code connected to the host, as Plasma's does (jump.py
  // --remote-edit): VS Code says "change it from a VS Code window connected to it"
  test(`${mode}: in the app, a host's plan opens for editing through jump.py --remote-edit`, linuxOnly, async () => {
    const { world, asked } = appWorld();
    const page = world.fakes.pages.open({ ready: true });
    started(world, sessions);
    try {
      assert.ok(await until(() => !!lastState(page.posts)?.hosts.find((h) => h.name === LAB)?.ok), "the host answered");
      page.say({ type: "openPlan", groupId: "demo-team", host: LAB, plan: LAB_PLAN, edit: true });
      assert.ok(await until(() => asked("jump.py").length === 1));
      page.say({ type: "openMemory", groupId: "demo-team", host: LAB, memory: LAB_MEMORY, edit: true });
      assert.ok(await until(() => asked("jump.py").length === 2));
      assert.deepEqual(asked("jump.py"), [
        ["--remote-edit", LAB, "/home/alice/.claude/plans/brave-green-otter.md"],
        ["--remote-edit", LAB, "/home/alice/.claude/projects/-home-alice-projects-webapp/memory/test-command.md"],
      ]);
      assert.deepEqual(statesOf(page.posts).map((s) => s.actionError).filter(Boolean), [], "nothing failed");
    } finally {
      await done();
    }
  });

  // Quit's question (the app's: core/src/app/trayHost.ts): the coding agents' chats at work, those working on a turn (or
  // opening with a message that goes once it's open: a turn about to start) and those waiting for you; none while no
  // window used an agent, and nothing made for the asking. stopAgents stops each one at work as its Stop does (a waiting
  // one's ask answered cancelled with it; an opening one's message handed back), the others left as they
  // are, the host kept. The window's view says while one is at work, so a Quit with none asks nothing of the core
  test(`${mode}: the agents' chats at work counted and stopped for Quit; none made for the asking`, linuxOnly, async () => {
    const world = newWorld();
    const agents = agentsHostOf([["w1", "working"], ["w2", "working"], ["a1", "waiting"], ["i1", "idle"], ["s1", "starting"], ["s2", "starting", "toGo"]]);
    const madeNow = new Emitter<AcpHost>();
    let made = 0;
    let host: AcpHost | undefined;
    const session = world.serve(startSession(world.host, world.ports, { ...OPTIONS, agents: () => (made++, host), agentsIfMade: () => host,
                                                                         onAgentsMade: madeNow.event }));
    sessions.push(session);
    try {
      assert.deepEqual(await session.agentsBusy(), { working: 0, waiting: 0 }, "no agents' host: none at work");
      await session.run({ call: "stopAgents" });
      assert.equal(made, 0, "nothing made for the asking");
      assert.ok(world.fakes.window.shown.length > 0 && world.fakes.window.shown.every((v) => !v.agentsAtWork), "the view says none at work");
      host = agents.host; // (a window used an agent)
      madeNow.fire(host);
      assert.deepEqual(await session.agentsBusy(), { working: 3, waiting: 1 });
      assert.ok(await until(() => world.fakes.window.shown.at(-1)?.agentsAtWork === true), "the view says one is at work");
      await session.run({ call: "stopAgents" });
      assert.deepEqual(agents.cancelled.sort(), ["a1", "s2", "w1", "w2"], "each one at work stopped, the idle one and one opening with nothing to send not");
      assert.deepEqual([made, agents.disposed()], [0, 0], "the host kept");
    } finally {
      await done();
    }
  });

  // Quit's check follows the agents' host's own changes: a message queued as a chat opens (toGo: a turn about to start)
  // puts that chat at work though no row the dashboard shows changes, and the window's view says so at once; a change
  // that leaves what's at work as it was takes that back in no view; once nothing is to go, the view says none again.
  // (The view may be shown again meanwhile for its own reasons: the first status comes when Python has answered)
  test(`${mode}: a chat about to start a turn as it opens turns the view's agentsAtWork on, and off again`, linuxOnly, async () => {
    const world = newWorld();
    const agents = agentsHostOf([["s1", "starting"], ["i1", "idle"]]);
    const session = world.serve(startSession(world.host, world.ports, { ...OPTIONS, agents: () => agents.host, agentsIfMade: () => agents.host }));
    sessions.push(session);
    try {
      assert.ok(await until(() => world.fakes.window.shown.length > 0));
      await world.settle();
      assert.ok(world.fakes.window.shown.every((v) => !v.agentsAtWork), "opening, nothing to go: none at work");
      const s1 = agents.host.chat("s1") as { -readonly [K in keyof AcpChatView]: AcpChatView[K] };
      s1.queued = ["go on"];
      s1.toGo = true; // (a message sent as it opens)
      agents.events.fire({ type: "changed", chatKey: "s1" });
      assert.ok(await until(() => world.fakes.window.shown.at(-1)?.agentsAtWork === true, 2000), "about to start a turn: at work");
      const shows = world.fakes.window.shown.length;
      agents.events.fire({ type: "changed", chatKey: "s1" }); // (still at work)
      agents.events.fire({ type: "changed", chatKey: "i1" }); // (another chat, still idle)
      await world.settle();
      assert.ok(world.fakes.window.shown.slice(shows).every((v) => v.agentsAtWork === true), "nothing changed: at work all along");
      s1.queued = [];
      delete s1.toGo; // (it went back to the box: Stop and Quit)
      agents.events.fire({ type: "changed", chatKey: "s1" });
      assert.ok(await until(() => world.fakes.window.shown.at(-1)?.agentsAtWork === undefined, 2000), "none at work again");
    } finally {
      await done();
    }
  });
}
