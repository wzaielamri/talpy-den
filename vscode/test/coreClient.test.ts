// A VS Code window and Talpy Den's core (core/src/client/coreClient.ts). connectCore finds the core's socket and
// joins it, or says why it can't: null, and the window runs the core itself, in its own process. keepSession is the
// session the window's commands run through (the core's or the window's own), and it decides what happens when the
// core goes. (The same code for any kind of client, the app's too: core/test/coreClient.test.ts.)
//
// - Where a core is needed, it's the real one, under activate.py, in the test environment (./realCore.ts: a
//   made-up home with three made-up chats, its own XDG folders, a claude that fails, a gdbus and an ssh of the
//   test's own, first on PATH).
// - The machine's own core is never reached: each test gives its own XDG_RUNTIME_DIR or TALPY_DEN_CORE=off. A core is
//   killed by its pid only, and so is an activate.py.

import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as net from "node:net";
import * as path from "node:path";
import { test, type TestContext } from "node:test";
import * as vscode from "vscode";
import { type CoreLink, connectCore, keepSession, type LinkDrop, LOST_AGAIN_MS } from "../../core/src/client/coreClient";
import { Emitter } from "../../core/src/events";
import { Notifier } from "../../core/src/notify";
import { Connection } from "../../core/src/protocol/connection";
import { hearCore, tell } from "../../core/src/remote/methods";
import { MAX_FRAME } from "../../core/src/protocol/frames";
import { coreHello, welcome } from "../../core/src/protocol/hello";
import { BUILD } from "../../core/src/protocol/version";
import type { SessionCall, StartedSession } from "../../core/src/session";
import { demoState } from "../../core/src/shared/demo";
import type { HostMessage, RecentChat, Session as Chat, SessionState } from "../../core/src/shared/types";
import { FakeHost } from "../../core/test/fakeHost";
import { fakePorts } from "../../core/test/support/fakePorts";
import { sleep, until } from "../../core/test/support/modes";
import { repoPath } from "../../core/test/support/repo";
import { ChatSurfaces } from "../src/chatPane";
import { deactivate } from "../src/extension";
import { settingNames } from "../src/legacySettings";
import { PlanReview } from "../src/planReview";
import { Terminals } from "../src/terminals";
import { ViewHost } from "../src/view";
import { VsCodeEditor } from "../src/vscodeEditor";
import { VsCodeHost } from "../src/vscodeHost";
import { VsCodeWindow } from "../src/vscodeWindow";
import { activated, alive, type Core, EXT, environment, manifest, newRuntime, skip, startCore, startOf } from "./realCore";

const stub = vscode as unknown as typeof import("./vscode-stub");

const CODE = repoPath("package", "contents", "code");
const SETTING_KEYS = settingNames(manifest);
const OWN = "Runs Talpy Den's core in this window: ";

// runtime's talpy-den folder (made, with mode) and the core's socket in it
function socketIn(runtime: string, mode = 0o700): string {
  const folder = path.join(runtime, "talpy-den");
  fs.mkdirSync(folder);
  fs.chmodSync(folder, mode);
  return path.join(folder, "core.sock");
}

// The connections this process tries (node:net's connect and createConnection, where to): a test that must try
// none reads it
function connectsTried(t: TestContext): string[] {
  const tried: string[] = [];
  const real = require("node:net") as Record<string, (...args: unknown[]) => unknown>; // (the module itself: a bundle's import reads it at each call)
  for (const name of ["connect", "createConnection"]) {
    const original = real[name];
    real[name] = (...args: unknown[]) => {
      tried.push(JSON.stringify(args[0]));
      return original.apply(net, args);
    };
    t.after(() => {
      real[name] = original;
    });
  }
  return tried;
}

// A listener at socket that reads and never answers, with the connections it got (closed: the window hung up);
// closed when the test is done
async function silentListener(t: TestContext, socket: string): Promise<{ connections: net.Socket[]; closed: number }> {
  const connections: net.Socket[] = [];
  const state = { connections, closed: 0 };
  const server = net.createServer((s) => {
    connections.push(s);
    s.resume();
    s.on("close", () => void state.closed++);
  });
  await new Promise<void>((done) => server.listen(socket, done));
  t.after(() => {
    for (const s of connections) s.destroy();
    server.close();
  });
  return state;
}

// ---------------------------------------------------------------- a window

const quiet = { info() {}, warn() {}, error() {} } as unknown as vscode.LogOutputChannel;

interface Win {
  host: VsCodeHost;
  viewHost: ViewHost;
  window: VsCodeWindow;
  ports: { terminals: Terminals; editor: VsCodeEditor; chats: ChatSurfaces; pages: ViewHost; window: VsCodeWindow };
  log: string[]; // what the window's log got
}

// A VS Code window's own parts over the stub, as activate makes them (its session id: the stub's, from now on)
function vscodeWindow(t: TestContext, sessionId: string): Win {
  stub.env.sessionId = sessionId;
  const host = new VsCodeHost(quiet, SETTING_KEYS, stub.memento() as unknown as vscode.Memento);
  const viewHost = new ViewHost(EXT as never);
  const window = new VsCodeWindow(viewHost);
  const review = new PlanReview(() => [], window);
  const editor = new VsCodeEditor(host, review);
  const terminals = new Terminals(host, CODE);
  const chats = new ChatSurfaces(EXT as never, host);
  t.after(() => {
    for (const part of [terminals, review, window, viewHost, host]) part.dispose();
  });
  return { host, viewHost, window, ports: { terminals, editor, chats, pages: viewHost, window }, log: [] };
}

// connectCore's options for the window w, in env (the test environment, with what's given)
function options(w: Win, env: NodeJS.ProcessEnv, more: { build?: string; timeoutMs?: number } = {}) {
  return {
    env, build: BUILD, client: "vscode" as const, host: w.host, ports: w.ports, settingKeys: SETTING_KEYS, settingsQuery: "@ext:test.talpy-den",
    log: (m: string) => void w.log.push(m),
    environmentChanged: vscode.window.onDidChangeVisibleTextEditors, ...more,
  };
}

// connectCore's options for a test whose links are its own (keepSession's connect): a window that's never joined
const linksOnly = (env: NodeJS.ProcessEnv, log: (m: string) => void) => ({
  env, build: BUILD, client: "vscode" as const, host: new FakeHost(), ports: fakePorts(), settingKeys: SETTING_KEYS, settingsQuery: "@ext:test.talpy-den", log,
});

const envWith = (runtime: string | undefined, more: NodeJS.ProcessEnv = {}): NodeJS.ProcessEnv => {
  const env: NodeJS.ProcessEnv = { ...process.env, ...more };
  if (runtime === undefined) delete env.XDG_RUNTIME_DIR;
  else env.XDG_RUNTIME_DIR = runtime;
  return env;
};

// A dashboard page open in the window (an editor tab), shown, its script ready: what it was sent is in sent. (A
// window that shows nothing and isn't focused checks every 10 s or more: dashboard.ts paceMs)
function openPage(viewHost: ViewHost) {
  viewHost.openInEditor();
  const panel = stub.recorded.panels.at(-1)!;
  panel.show(true);
  panel.receive({ type: "ready" });
  return panel;
}

// Where a session took a ready page in what the page was sent, from index from on: all a ready page gets (the state,
// how it shows, the games' bests); -1 if none did
function sendAllAt(sent: unknown[], from: number): number {
  const kinds = (sent as HostMessage[]).map((m) => m.type);
  for (let i = kinds.length - 4; i >= from; i--) if (kinds.slice(i, i + 4).join(" ") === "state visible gameBest gameBest") return i;
  return -1;
}

const states = (sent: unknown[]) => (sent as HostMessage[]).filter((m): m is Extract<HostMessage, { type: "state" }> => m.type === "state");

// The made-up home's chats as the last state a page was sent lists them (none yet: [])
function listed(sent: unknown[]): RecentChat[] {
  return states(sent).at(-1)?.state.status?.groups.flatMap((g) => g.recent ?? []) ?? [];
}

// A live chat's state as the last state a page was sent has it
function chatState(sent: unknown[], name: string): SessionState | undefined {
  return states(sent).at(-1)?.state.status?.groups.flatMap((g) => g.sessions).find((s) => s.name === name)?.state;
}

// A session that records what it ran
function recording(): StartedSession & { runs: SessionCall[]; disposed: boolean } {
  const s = { runs: [] as SessionCall[], disposed: false, run: async (call: SessionCall) => void s.runs.push(call), agentsBusy: async () => ({ working: 0, waiting: 0 }),
              dispose: async () => void (s.disposed = true) };
  return s;
}

// ---------------------------------------------------------------- when there's no usable core

test("no socket: the window runs the core itself", async (t) => {
  // no talpy-den folder (the service isn't installed): known at once, the window's own session starts in
  // this process, before activate returns
  const runtime = newRuntime();
  const w = vscodeWindow(t, "window-no-folder");
  const own = recording();
  let tried = 0;
  let owns = 0;
  const session = keepSession({ ...options(w, envWith(runtime)), connect: async () => (tried++, null), inProcess: () => (owns++, own) });
  t.after(() => session.dispose());
  assert.deepEqual([tried, owns], [0, 1], "started at once, nothing tried");
  await session.run({ call: "refresh" });
  assert.deepEqual(own.runs, [{ call: "refresh" }]);
  assert.deepEqual(w.log, [`${OWN}no core socket (${path.join(runtime, "talpy-den")} isn't there)`]);
  assert.equal(await connectCore(options(w, envWith(runtime))), null);
  // the folder, but no socket in it (the socket unit stopped): at once too
  const socket = socketIn(runtime);
  w.log.length = 0;
  const started = Date.now();
  assert.equal(await connectCore(options(w, envWith(runtime))), null);
  assert.ok(Date.now() - started < 500);
  assert.deepEqual(w.log, [`${OWN}no core socket (${socket} isn't there)`]);
});

test("XDG_RUNTIME_DIR unset: in-process, and no path elsewhere is tried", async (t) => {
  const w = vscodeWindow(t, "window-no-runtime");
  const tried = connectsTried(t);
  for (const runtime of [undefined, "", "relative/run"]) {
    w.log.length = 0;
    assert.equal(await connectCore(options(w, envWith(runtime))), null);
    assert.deepEqual(w.log, [`${OWN}no XDG_RUNTIME_DIR (unset, or not an absolute path)`]);
  }
  assert.deepEqual(tried, []);
});

test("a socket folder others can read: never connected", async (t) => {
  const w = vscodeWindow(t, "window-open-folder");
  const tried = connectsTried(t);
  // the talpy-den folder 0755; the runtime folder 0755 with a private talpy-den folder in it
  const open = newRuntime();
  const inOpen = await silentListener(t, socketIn(open, 0o755));
  const openParent = newRuntime(0o755);
  const inOpenParent = await silentListener(t, socketIn(openParent));
  for (const [runtime, folder] of [[open, path.join(open, "talpy-den")], [openParent, openParent]]) {
    w.log.length = 0;
    assert.equal(await connectCore(options(w, envWith(runtime))), null);
    assert.deepEqual(w.log, [`${OWN}${folder} isn't a private folder of yours (no group or other bits), so its socket is never used`]);
  }
  await sleep(100);
  assert.deepEqual([inOpen.connections.length, inOpenParent.connections.length, tried.length], [0, 0, 0]);
});

test("a stale socket (nothing listening): in-process in under 500 ms", async (t) => {
  const runtime = newRuntime();
  const socket = socketIn(runtime);
  // (a socket file bound and never listened on, as a process that died leaves one)
  const made = spawnSync("python3", ["-I", "-c", "import socket, sys; socket.socket(socket.AF_UNIX).bind(sys.argv[1])", socket]);
  assert.equal(made.status, 0, String(made.stderr));
  const w = vscodeWindow(t, "window-stale");
  const started = Date.now();
  assert.equal(await connectCore(options(w, envWith(runtime))), null);
  assert.ok(Date.now() - started < 500, `${Date.now() - started} ms`);
  assert.deepEqual(w.log, [`${OWN}nothing listens on ${socket}`]);
});

test("a core that never answers: in-process after 3 s", async (t) => {
  const runtime = newRuntime();
  const socket = socketIn(runtime);
  const silent = await silentListener(t, socket);
  const w = vscodeWindow(t, "window-silent");
  const started = Date.now();
  assert.equal(await connectCore(options(w, envWith(runtime))), null);
  const took = Date.now() - started;
  assert.ok(took >= 2900 && took < 4000, `${took} ms`);
  assert.deepEqual(w.log, [`${OWN}the core didn't answer in 3000 ms`]);
  assert.equal(silent.connections.length, 1);
  assert.ok(await until(() => silent.closed === 1, 3000), "the window hung up");
});

test("another build: refused, in-process, the reason in the log", skip, async (t) => {
  const core = await startCore(t);
  const w = vscodeWindow(t, "window-other-build");
  assert.equal(await connectCore(options(w, envWith(core.runtime), { build: "0.0.1+other", timeoutMs: 20000 })), null);
  assert.deepEqual(w.log, [`${OWN}the core refused: another build (the core's ${BUILD}, the client's 0.0.1+other)`]);
  assert.ok(BUILD !== "dev" && BUILD !== "test", `the tests are of a build of their own: ${BUILD}`);
});

test("TALPY_DEN_CORE=off: in-process without trying", async (t) => {
  const runtime = newRuntime();
  const listener = await silentListener(t, socketIn(runtime));
  const tried = connectsTried(t);
  const w = vscodeWindow(t, "window-off");
  const env = envWith(runtime, { TALPY_DEN_CORE: "off" });
  assert.equal(await connectCore(options(w, env)), null);
  const own = recording();
  let connects = 0;
  const session = keepSession({ ...options(w, env), connect: async () => (connects++, null), inProcess: () => own });
  t.after(() => session.dispose());
  await session.run({ call: "refresh" });
  assert.deepEqual([connects, tried.length, listener.connections.length], [0, 0, 0]);
  assert.deepEqual(own.runs, [{ call: "refresh" }]);
  assert.deepEqual(w.log, [`${OWN}TALPY_DEN_CORE=off`, `${OWN}TALPY_DEN_CORE=off`]);
});

// ---------------------------------------------------------------- with a core

test("with the core running: connected, and the view shows its state", skip, async (t) => {
  const core = await startCore(t);
  const log: string[] = [];
  stub.env.sessionId = "window-connected";
  activated(t, { runtime: core.runtime }, log);
  void stub.recorded.commands.get("talpyDen.openInEditor")!();
  const page = stub.recorded.panels.at(-1)!;
  page.receive({ type: "ready" });
  assert.ok(await until(() => listed(page.sent).length === 3, 30000), `the core's session lists the made-up chats: ${log.join(" | ")}`);
  assert.ok(log.includes(`Connected to Talpy Den's core (build ${BUILD})`), log.join("\n"));
  assert.ok(!log.some((l) => l.startsWith(OWN)), log.join("\n"));
  assert.ok(core.journal.includes("Window #1 came: 1 open"), core.journal.join("\n"));
  // its commands run there
  const told = stub.recorded.messages.length;
  await stub.recorded.commands.get("talpyDen.toggleDemo")!();
  assert.ok(await until(() => stub.recorded.messages.slice(told).includes("Talpy Den shows made-up demo chats now.")));
  // deactivate closes the connection: its session in the core is gone
  deactivate();
  assert.ok(await until(() => core.journal.includes("Window #1 left: 0 open"), 10000), core.journal.join("\n"));
});

test("the core killed mid-session: the window reconnects and the view gets the state again", skip, async (t) => {
  const core = await startCore(t);
  const log: string[] = [];
  stub.env.sessionId = "window-killed";
  activated(t, { runtime: core.runtime }, log);
  void stub.recorded.commands.get("talpyDen.openInEditor")!();
  const page = stub.recorded.panels.at(-1)!;
  page.receive({ type: "ready" });
  assert.ok(await until(() => listed(page.sent).length === 3, 30000), log.join(" | "));
  // a chat's tab the core's session opened
  const panels = stub.recorded.panels.length;
  page.receive({ type: "open", chat: { key: listed(page.sent).find((c) => c.name === "Bench short chat")!.key } });
  assert.ok(await until(() => stub.recorded.panels.length > panels, 20000), "its chat's tab");
  const tab = stub.recorded.panels.at(-1)!;
  const sentBefore = page.sent.length;
  const first = core.kill();
  assert.ok(await until(() => tab.disposed, 10000), "the lost session's chat tab closed");
  assert.ok(await until(() => log.filter((l) => l === `Connected to Talpy Den's core (build ${BUILD})`).length === 2, 20000), log.join("\n"));
  // (killed with something of ours unread, its end comes as ECONNRESET)
  assert.ok(log.some((l) => /^Lost Talpy Den's core \(.+\): connecting again$/.test(l)), log.join("\n"));
  assert.ok(core.pid() !== undefined && core.pid() !== first, core.out.join("\n"));
  assert.ok(await until(() => listed(page.sent.slice(sentBefore)).length === 3, 30000), "the page got the whole state again");
  // and the window's commands reach the new core
  const told = stub.recorded.messages.length;
  await stub.recorded.commands.get("talpyDen.toggleDemo")!();
  assert.ok(await until(() => stub.recorded.messages.slice(told).includes("Talpy Den shows made-up demo chats now.")), "run by the new core's session");
  // (each core counts its windows from 1)
  assert.equal(core.journal.filter((l) => l === "Window #1 came: 1 open").length, 2, core.journal.join("\n"));
  assert.ok(!log.some((l) => l.startsWith(OWN)), log.join("\n"));
});

// Talpy Chat's view in the secondary side bar, as VS Code makes it for its provider: what's set on it (its
// description: the chat's name; its page), shown; sent: what its page was told, says: what its page says
function chatView() {
  const view = {
    sent: [] as unknown[],
    says: (_m: unknown): void => undefined,
    description: undefined as string | undefined,
    visible: true,
    webview: {
      options: {} as { enableScripts?: boolean }, html: "", cspSource: "vscode-webview:", asWebviewUri: (u: unknown) => u,
      postMessage: async (m: unknown) => (view.sent.push(m), true), onDidReceiveMessage: (l: (m: unknown) => void) => ((view.says = l), { dispose() {} }),
    },
    onDidChangeVisibility: () => ({ dispose() {} }),
    onDidDispose: () => ({ dispose() {} }),
    show() {},
  };
  return view;
}

test("the core killed with a chat in Talpy Chat's side bar: the view falls back to New Chat, and takes the next chat", skip, async (t) => {
  stub.setVersion("1.110.0"); // (a VS Code with the secondary side bar: Talpy Chat's place by default)
  t.after(() => stub.setVersion("1.90.0"));
  const core = await startCore(t);
  const log: string[] = [];
  stub.env.sessionId = "window-side-bar";
  activated(t, { runtime: core.runtime }, log);
  const side = chatView();
  (stub.recorded.viewProviders.get("talpyDen.chatView") as { resolveWebviewView(view: unknown): void }).resolveWebviewView(side);
  // New Chat to start with: its form is the core's, and after it's gone the next one's
  const forms = () => side.sent.flatMap((m) => ((m as { dialog?: { form?: { inPlace?: true; task: string } } }).dialog?.form ?? []));
  assert.match(side.webview.html, /newChat\.js/);
  side.says({ type: "ready" });
  assert.ok(await until(() => forms().length === 1, 30000), log.join(" | "));
  assert.equal(forms()[0].inPlace, true);
  void stub.recorded.commands.get("talpyDen.openInEditor")!();
  const page = stub.recorded.panels.at(-1)!;
  page.receive({ type: "ready" });
  assert.ok(await until(() => listed(page.sent).length === 3, 30000), log.join(" | "));
  const tabs = stub.recorded.panels.length;
  const openShort = () => page.receive({ type: "openPane", chat: { key: listed(page.sent).find((c) => c.name === "Bench short chat")!.key } });
  openShort();
  assert.ok(await until(() => side.description === "Bench short chat", 20000), "the chat in the side bar's view");
  assert.match(side.webview.html, /chat\.js/);
  const sentBefore = page.sent.length;
  core.kill();
  assert.ok(await until(() => /newChat\.js/.test(side.webview.html), 10000), "the lost session's chat gone from the view: New Chat");
  assert.equal(side.description, undefined);
  side.says({ type: "ready" });
  assert.ok(await until(() => log.filter((l) => l === `Connected to Talpy Den's core (build ${BUILD})`).length === 2, 20000), log.join("\n"));
  assert.ok(await until(() => forms().length === 2, 30000), log.join(" | "));
  // the next core's session opens a chat there again, once it has the chats (a click on one before that is one on
  // a chat it doesn't know yet)
  assert.ok(await until(() => {
    const taken = sendAllAt(page.sent, sentBefore);
    return taken >= 0 && listed(page.sent.slice(taken)).length === 3;
  }, 30000), "the page got the whole state again");
  openShort();
  assert.ok(await until(() => side.description === "Bench short chat", 20000), "the chat in the view again");
  assert.match(side.webview.html, /chat\.js/);
  assert.equal(stub.recorded.panels.length, tabs, "never in a tab");
});

test("the core gone for good with the dashboard open in the side bar and a tab: the window's own session takes both pages, which get the whole state again", skip, async (t) => {
  const core = await startCore(t);
  const log: string[] = [];
  stub.env.sessionId = "window-stopped";
  activated(t, { runtime: core.runtime }, log);
  // the dashboard in both its places: the side bar's view, and an editor tab
  const view = { sent: [] as unknown[], said: (_m: unknown) => undefined as void };
  (stub.recorded.viewProviders.get("talpyDen.view") as { resolveWebviewView(view: unknown): void }).resolveWebviewView({
    badge: undefined, visible: true,
    webview: { options: {}, html: "", cspSource: "vscode-webview:", asWebviewUri: (u: unknown) => u, postMessage: async (m: unknown) => (view.sent.push(m), true),
               onDidReceiveMessage: (l: (m: unknown) => void) => ((view.said = l), { dispose() {} }) },
    onDidChangeVisibility: () => ({ dispose() {} }), onDidDispose: () => ({ dispose() {} }),
  });
  view.said({ type: "ready" });
  void stub.recorded.commands.get("talpyDen.openInEditor")!();
  const page = stub.recorded.panels.at(-1)!;
  page.show(true);
  page.receive({ type: "ready" });
  assert.ok(await until(() => listed(page.sent).length === 3 && listed(view.sent).length === 3, 30000), log.join(" | "));
  assert.ok(log.includes(`Connected to Talpy Den's core (build ${BUILD})`), log.join("\n"));
  // the service stopped (as by systemctl --user stop, or ./install.sh --uninstall --core): its socket goes with it,
  // so the window's one more try finds no core
  const sentBefore = { page: page.sent.length, view: view.sent.length };
  const pid = core.pid()!;
  await core.stop();
  assert.ok(!alive(pid) && !fs.existsSync(path.join(core.runtime, "talpy-den", "core.sock")), "no core runs, and its socket is gone");
  assert.ok(await until(() => log.some((l) => l.startsWith(OWN)), 20000), log.join("\n"));
  // (in the log: lost, then the window's own, and never connected again; the window's own Python worker may say
  // it started in between)
  const lost = log.findIndex((l) => l.startsWith("Lost Talpy Den's core ("));
  assert.ok(lost >= 0 && log.slice(lost + 1).some((l) => l.startsWith(OWN)), log.join("\n"));
  assert.ok(!log.slice(lost + 1).some((l) => l.startsWith("Connected to Talpy Den's core")), log.join("\n"));
  // both pages, opened while connected, are the window's own session's now: all a ready page gets (the state, how
  // it shows, the games' bests: only a session that takes a ready page sends that), then the chats
  for (const [name, sent, from] of [["the editor tab", page.sent, sentBefore.page], ["the side bar's view", view.sent, sentBefore.view]] as const) {
    assert.ok(await until(() => {
      const taken = sendAllAt(sent, from);
      return taken >= 0 && listed(sent.slice(taken)).length === 3;
    }, 30000), `${name} got the whole state again: ${(sent.slice(from) as HostMessage[]).map((m) => m.type).join(" ")}`);
  }
  // what the page says reaches that session (a click opens the chat's tab), and so do the window's commands
  const tabs = stub.recorded.panels.length;
  page.receive({ type: "openPane", chat: { key: listed(page.sent).find((c) => c.name === "Bench short chat")!.key } });
  assert.ok(await until(() => stub.recorded.panels.length > tabs, 20000), "the chat's tab");
  const tab = stub.recorded.panels.at(-1)!;
  tab.show(true); // (shown, as VS Code shows a tab it opens: a chat nobody sees isn't read)
  tab.receive({ type: "ready" });
  assert.ok(await until(() => tab.sent.some((m) => (m as { type: string }).type === "conversation"), 30000), "its conversation");
  const told = stub.recorded.messages.length;
  await stub.recorded.commands.get("talpyDen.toggleDemo")!();
  assert.ok(await until(() => stub.recorded.messages.slice(told).includes("Talpy Den shows made-up demo chats now.")), "run by the window's own session");
  assert.equal(log.filter((l) => l.startsWith("Connected to Talpy Den's core")).length, 1, "never connected again");
});

// ---------------------------------------------------------------- notifications: one window speaks

// A live chat of the made-up home's account: a process standing in for claude (sleep), and its session file as
// Claude Code writes it (busy: working; waiting: it needs you). The process ends with the test
function liveChat(t: TestContext, name: string, sessionId: string): (status: "busy" | "waiting") => void {
  const child = spawn("sleep", ["300"], { env: { PATH: process.env.PATH, HOME: environment.home }, stdio: "ignore" });
  t.after(() => void child.kill());
  const procStart = startOf(child.pid!);
  const file = path.join(environment.home, ".claude", "sessions", `${child.pid}.json`);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  t.after(() => fs.rmSync(file, { force: true }));
  const startedAt = Date.now() - 60000;
  return (status) => fs.writeFileSync(file, JSON.stringify({
    pid: child.pid, procStart, kind: "interactive", entrypoint: "cli", sessionId, cwd: environment.home, name, startedAt, statusUpdatedAt: Date.now(),
    status, ...(status === "waiting" ? { waitingFor: "permission prompt" } : {}),
  }));
}

// An in-process window of another process, as far as notifying goes: a Notifier in this process on a host of its
// own (its session id; the same cache folder as the core's windows: this process's environment), focused or not
function inProcessWindow(t: TestContext) {
  const fake = new FakeHost();
  fake.environment.sessionId = "window-in-process";
  const notifier = new Notifier(fake, { sound() {} } as never, () => undefined);
  t.after(() => notifier.dispose());
  // what it does with a chat that waits, as the dashboard hands it over
  const notify = (name: string) => notifier.handle({
    notices: [{ key: name, kind: "waiting", title: `${name} needs your input`, body: "", session: { ...demoState(Date.now()).status!.groups[0].sessions[0], state: "waiting", name, permission: null } as Chat }],
    petEvents: [], sound: "", finished: [],
  });
  const told = (name: string) => fake.recorded.messages.filter((m) => m.text.includes(name)).length;
  return { fake, notify, told };
}

// The lead's file (the notifier's: who notifies), as it is now (none: nobody leads; it can go between a look and a
// read, as a lead is freed)
function lead(): { pid: number; session: string } | undefined {
  const file = path.join(environment.cache, "vscode-notify.json");
  try {
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw err;
  }
}

const toldInWindow = (name: string) => stub.recorded.messages.filter((m) => m.includes(name)).length;

// A connected window (the stub's), its page ready: the core's session for it
async function connectedWindow(t: TestContext, core: Core, sessionId: string): Promise<{ w: Win; link: CoreLink; page: ReturnType<typeof openPage> }> {
  const w = vscodeWindow(t, sessionId);
  const page = openPage(w.viewHost);
  const link = await connectCore(options(w, envWith(core.runtime), { timeoutMs: 20000 }));
  assert.ok(link, w.log.join("\n"));
  t.after(() => link.dispose());
  return { w, link, page };
}

test("an in-process window and a connected window: one notifies", skip, async (t) => {
  stub.setWindowFocused(false);
  t.after(() => stub.setWindowFocused(false));
  const core = await startCore(t);
  const own = inProcessWindow(t);
  const { page } = await connectedWindow(t, core, "window-notifies");
  // the connected window focused last: it notifies, the in-process one doesn't
  own.fake.setFocused(true);
  stub.setWindowFocused(true);
  assert.ok(await until(() => lead()?.pid === core.pid(), 10000), "the core's window leads");
  const a = liveChat(t, "Notify one", "44444444-4444-4444-8444-444444444441");
  a("busy");
  assert.ok(await until(() => chatState(page.sent, "Notify one") === "working", 30000), "seen working");
  a("waiting");
  assert.ok(await until(() => toldInWindow("Notify one") === 1, 30000), "the connected window notified");
  own.notify("Notify one");
  assert.equal(own.told("Notify one"), 0, "the in-process window didn't");
  // the in-process window focused last: it notifies, the connected one doesn't
  stub.setWindowFocused(false);
  own.fake.setFocused(false);
  own.fake.setFocused(true);
  // (the blur's note goes aside for a moment before it's the lead file: looked at until it's there)
  assert.ok(await until(() => lead()?.pid === process.pid, 10000), "the in-process window leads");
  const b = liveChat(t, "Notify two", "44444444-4444-4444-8444-444444444442");
  b("busy");
  assert.ok(await until(() => chatState(page.sent, "Notify two") === "working", 30000), "seen working");
  b("waiting");
  assert.ok(await until(() => chatState(page.sent, "Notify two") === "waiting", 30000), "seen waiting");
  await sleep(500); // (a notification would have come before the state that shows it: Dashboard's react, then emit)
  assert.equal(toldInWindow("Notify two"), 0, "the connected window didn't");
  own.notify("Notify two");
  assert.equal(own.told("Notify two"), 1, "the in-process window did");
});

test("the core's leading window closes: the in-process window takes over", skip, async (t) => {
  stub.setWindowFocused(false);
  t.after(() => stub.setWindowFocused(false));
  const core = await startCore(t);
  const own = inProcessWindow(t);
  const { link } = await connectedWindow(t, core, "window-leaves");
  own.fake.setFocused(true);
  stub.setWindowFocused(true);
  assert.ok(await until(() => lead()?.pid === core.pid(), 10000), "the core's window leads");
  own.notify("Notify three");
  assert.equal(own.told("Notify three"), 0, "while it's there, the in-process window doesn't notify");
  link.dispose(); // (the window closed; the core goes on for its other windows)
  assert.ok(await until(() => core.journal.some((l) => /^Window #\d+ left: 0 open$/.test(l)), 10000), core.journal.join("\n"));
  assert.ok(await until(() => lead() === undefined, 5000), "its lead is freed");
  assert.ok(core.pid() !== undefined, "the core still runs");
  own.notify("Notify three");
  assert.equal(own.told("Notify three"), 1, "the in-process window notifies");
  assert.ok(await until(() => lead()?.pid === process.pid, 10000), "the in-process window leads");
});

// ---------------------------------------------------------------- Remote-SSH

test("a Remote-SSH window connected: the core names its host", skip, async (t) => {
  const core = await startCore(t);
  stub.env.remoteName = "ssh-remote";
  stub.setWorkspaceFolders([{ name: "app", uri: vscode.Uri.from({ scheme: "vscode-remote", authority: "ssh-remote+lab", path: "/home/me/app" }) as never }]);
  t.after(() => {
    stub.env.remoteName = undefined;
    stub.setWorkspaceFolders(undefined);
  });
  const { w } = await connectedWindow(t, core, "window-ssh");
  assert.ok(await until(() => w.window.currentHost === "lab", 20000), `the window's host: ${w.window.currentHost}`);
});

// ---------------------------------------------------------------- losing the core

// A core of the test's own at runtime's socket, speaking the protocol: it welcomes each window, then does what
// welcomed says with its end of the connection
async function fakeCore(t: TestContext, runtime: string, welcomed: (conn: Connection) => void): Promise<{ accepted: number }> {
  const socket = socketIn(runtime);
  const state = { accepted: 0 };
  const server = net.createServer((s) => {
    state.accepted++;
    const conn = new Connection(s, s);
    t.after(() => conn.close("the test is done"));
    void coreHello(conn, BUILD, 5000).then(() => {
      welcome(conn, BUILD, `session-${state.accepted}`);
      welcomed(conn);
    }, () => undefined);
  });
  await new Promise<void>((done) => server.listen(socket, done));
  t.after(() => server.close());
  return state;
}

// (the window's host is read from its folders, its workspace file and its editors: VS Code says when its editors
// change, nothing when the host they name does, so the core is told the host again then)
test("the window's editors changed: the core is told its remote host as it is now", async (t) => {
  const runtime = newRuntime();
  const told: unknown[] = [];
  await fakeCore(t, runtime, (conn) => void conn.on("window.environment", (p) => told.push(p)));
  stub.env.remoteName = "ssh-remote";
  t.after(() => {
    stub.env.remoteName = undefined;
    stub.setVisibleTextEditors([]);
  });
  const w = vscodeWindow(t, "window-editors");
  const tried = connectsTried(t);
  const link = await connectCore(options(w, envWith(runtime)));
  assert.ok(link, w.log.join("\n"));
  assert.deepEqual(tried, [JSON.stringify({ path: path.join(runtime, "talpy-den", "core.sock") })], "connectsTried sees a connect (its control)");
  t.after(() => link.dispose());
  const file = (authority: string) => vscode.Uri.from({ scheme: "vscode-remote", authority, path: "/home/me/app/README.md" }) as never;
  stub.setVisibleTextEditors([file("ssh-remote+lab")]);
  stub.setVisibleTextEditors([file("ssh-remote+lab")]); // (the same host: nothing to tell)
  stub.setVisibleTextEditors([file("ssh-remote+gpu")]);
  assert.ok(await until(() => told.length === 2, 5000), JSON.stringify(told));
  assert.deepEqual(told, [{ remoteAuthority: "ssh-remote+lab" }, { remoteAuthority: "ssh-remote+gpu" }]);
});

// (the same, as the extension joins the core: activate hands VS Code's event to keepSession, environmentChanged)
test("activated and connected: the window's editors changed, the core is told its remote host", async (t) => {
  const runtime = newRuntime();
  const told: unknown[] = [];
  await fakeCore(t, runtime, (conn) => void conn.on("window.environment", (p) => told.push(p)));
  stub.env.remoteName = "ssh-remote";
  t.after(() => {
    stub.env.remoteName = undefined;
    stub.setVisibleTextEditors([]);
  });
  stub.env.sessionId = "window-activated-editors";
  const log: string[] = [];
  activated(t, { runtime }, log);
  assert.ok(await until(() => log.includes(`Connected to Talpy Den's core (build ${BUILD})`), 10000), log.join("\n"));
  stub.setVisibleTextEditors([vscode.Uri.from({ scheme: "vscode-remote", authority: "ssh-remote+lab", path: "/home/me/app/README.md" }) as never]);
  assert.ok(await until(() => told.length === 1, 5000), `told: ${told.length}`);
  assert.deepEqual(told, [{ remoteAuthority: "ssh-remote+lab" }]);
});

// (VS Code deactivates the extension as the window closes or reloads, or as the extension is turned off: the window's
// own session then closes the Talpy Chat tabs it opened, and so does a window connected to the core)
test("the window closing: the Talpy Chat tabs the core opened close, as the window's own session's do", async (t) => {
  const runtime = newRuntime();
  const closed: number[] = [];
  const page = { tab: "chat", local: true, scale: 1, split: false, font: "", suggest: true, side: { open: false, pick: "" }, fresh: false } as const;
  await fakeCore(t, runtime, (conn) => {
    hearCore(conn, "surface.closed", ({ id }) => void closed.push(id));
    tell(conn, "chats.open", { id: 7, key: "|abc", title: "Fix the parser", page });
  });
  const w = vscodeWindow(t, "window-closing");
  const tabs = stub.recorded.panels.length;
  const link = await connectCore(options(w, envWith(runtime)));
  assert.ok(link, w.log.join("\n"));
  assert.ok(await until(() => stub.recorded.panels.length > tabs, 5000), "the core's chat tab");
  const tab = stub.recorded.panels.at(-1)!;
  link.dispose();
  assert.equal(tab.disposed, true, "closed with the window's link");
  assert.ok(await until(() => closed.includes(7), 2000), "the core told, before the connection closed");
});

// A connection that closes as the window starts on it (its first events sent: here the page opened while it said
// hello): no link is handed out closed, whose drop nobody would hear; the window runs its own
test("a connection that closes as the window starts on it: no link, the window's own", async (t) => {
  const runtime = newRuntime();
  const socket = socketIn(runtime);
  const server = net.createServer((s) => {
    const conn = new Connection(s, s);
    t.after(() => conn.close("the test is done"));
    // (the welcome a moment after the hello: the window opens a page meanwhile)
    void coreHello(conn, BUILD, 5000).then(() => setTimeout(() => welcome(conn, BUILD, "session-1"), 300), () => undefined);
  });
  await new Promise<void>((done) => server.listen(socket, done));
  t.after(() => server.close());
  const w = vscodeWindow(t, "window-closes-as-it-starts");
  const tried = connectsTried(t);
  const joining = connectCore(options(w, envWith(runtime)));
  await sleep(100);
  openPage(w.viewHost);
  // (its first event, as it starts, ends the connection: as one whose outbox the core never reads)
  const notify = Connection.prototype.notify;
  Connection.prototype.notify = function (this: Connection) {
    this.close("the test closed it as it started");
    return false;
  };
  let link: CoreLink | null;
  try {
    link = await joining;
  } finally {
    Connection.prototype.notify = notify;
  }
  assert.ok(tried.length > 0, "(it did connect)");
  assert.equal(link, null);
  assert.deepEqual(w.log.filter((l) => !l.startsWith("Talpy Den's core connection: ")), [`${OWN}the connection closed as it began`]);
});

// A command on its way as the core goes: not run again (it may have run), and said in the log by its name only
test("a command cut off by the core going is said in the log", async (t) => {
  const runtime = newRuntime();
  await fakeCore(t, runtime, (conn) => void conn.handle("session.run", () => {
    conn.close("the test's core went");
    return new Promise(() => undefined);
  }));
  const w = vscodeWindow(t, "window-cut-off");
  const link = await connectCore(options(w, envWith(runtime)));
  assert.ok(link, w.log.join("\n"));
  t.after(() => link.dispose());
  await link.session.run({ call: "newChatHere", uri: "file:///home/someone/secret" });
  assert.ok(w.log.includes("Talpy Den's core went while a command ran (newChatHere); it isn't run again"), w.log.join("\n"));
  assert.ok(!w.log.join("\n").includes("secret"), "never what it carried");
});

// The core's reason for a close it said it made (CLOSING) is the core's own words: cut, as the connection's own
// lines cut what the other end sent
test("the core's own reason for a close is cut before it's logged", async (t) => {
  const runtime = newRuntime();
  await fakeCore(t, runtime, (conn) => void setTimeout(() => {
    conn.notify("closing", { reason: "r".repeat(300) });
    conn.close("the test's core closed it");
  }, 300));
  const w = vscodeWindow(t, "window-long-reason");
  const link = await connectCore(options(w, envWith(runtime)));
  assert.ok(link, w.log.join("\n"));
  const drops: LinkDrop[] = [];
  link.onDidDrop((d) => void drops.push(d));
  t.after(() => link.dispose());
  assert.ok(await until(() => drops.length === 1, 5000));
  assert.deepEqual([drops[0].said, drops[0].reason.length, drops[0].reason.endsWith("…")], [true, 201, true]);
});

test("a close for what the core couldn't send: the window's own core for good, without trying again", { timeout: 60000 }, async (t) => {
  const runtime = newRuntime();
  // (a core that can't send this window its view: too big for a frame, so it says why and closes)
  const fake = await fakeCore(t, runtime, (conn) => void conn.notify("window.show", { view: "x".repeat(MAX_FRAME) }, true));
  const w = vscodeWindow(t, "window-oversize");
  const own = recording();
  let connects = 0;
  let owns = 0;
  const session = keepSession({
    ...options(w, envWith(runtime)),
    connect: () => (connects++, connectCore(options(w, envWith(runtime)))),
    inProcess: () => (owns++, own),
  });
  t.after(() => session.dispose());
  assert.ok(await until(() => owns === 1, 20000), w.log.join("\n"));
  await session.run({ call: "refresh" });
  await sleep(300);
  assert.deepEqual([connects, fake.accepted, owns], [1, 1, 1], "never tried again");
  assert.deepEqual(own.runs, [{ call: "refresh" }]);
  const reason = `window.show not sent: a frame over the limit of ${MAX_FRAME} bytes`;
  assert.deepEqual(w.log.filter((l) => !l.startsWith("Talpy Den's core connection: ")), [
    `Connected to Talpy Den's core (build ${BUILD})`,
    `Lost Talpy Den's core: it closed the connection (${reason}); runs the core in this window from now on`,
  ]);
});

// A link to a core a test drops when it likes (a CoreLink as connectCore makes one)
function fakeLink(): CoreLink & { session: ReturnType<typeof recording>; drop(reason: string, said?: boolean): void; disposed: boolean } {
  const drops = new Emitter<LinkDrop>();
  const link = {
    session: recording(),
    onDidDrop: drops.event,
    disposed: false,
    drop: (reason: string, said = false) => drops.fire({ reason, said }),
    dispose: () => void (link.disposed = true),
  };
  return link;
}

test("the core lost: once more, else the window's own; lost again within a minute of the first loss, the window's own for good", async (t) => {
  const runtime = newRuntime();
  socketIn(runtime); // (the folder is there: the window tries)
  const links = [fakeLink(), fakeLink(), fakeLink(), fakeLink()];
  let connects = 0;
  let clock = 1_000_000;
  const waiting: boolean[] = [];
  const own = recording();
  const log: string[] = [];
  // (each connect answers a moment later, as the core does: the window's commands wait for it)
  let answer: () => void = () => undefined;
  const session = keepSession({
    ...linksOnly(envWith(runtime), (m) => void log.push(m)),
    connect: () => new Promise<CoreLink | null>((done) => (answer = () => done(links[connects++]))),
    inProcess: () => own,
    waiting: (on) => void waiting.push(on),
    now: () => clock,
  });
  t.after(() => session.dispose());
  const ran = session.run({ call: "refresh" });
  await sleep(10);
  assert.deepEqual(links[0].session.runs, [], "no session yet: the command waits");
  answer();
  await ran;
  assert.deepEqual(links[0].session.runs, [{ call: "refresh" }]);
  // lost: connects once more; a command meanwhile waits for it
  links[0].drop("the other end closed");
  assert.equal(links[0].disposed, true);
  const meanwhile = session.run({ call: "oldChats" });
  answer();
  await meanwhile;
  assert.deepEqual(links[1].session.runs, [{ call: "oldChats" }]);
  // lost again more than a minute after the first loss: once more (the minute counts from this loss now)
  clock += LOST_AGAIN_MS + 1;
  links[1].drop("the other end closed");
  answer();
  await session.run({ call: "pickHosts" });
  assert.deepEqual(links[2].session.runs, [{ call: "pickHosts" }]);
  // lost again within a minute of that loss: the window's own, for good
  clock += LOST_AGAIN_MS - 1;
  links[2].drop("the stream failed: EPIPE");
  await session.run({ call: "findChat" });
  assert.deepEqual(own.runs, [{ call: "findChat" }]);
  assert.equal(connects, 3, "not tried again");
  assert.deepEqual(waiting, [true, false, true, false, true, false, true, false], "each loss told, the window's own in its place too");
  assert.deepEqual(log, [
    "Lost Talpy Den's core (the other end closed): connecting again",
    "Lost Talpy Den's core (the other end closed): connecting again",
    "Lost Talpy Den's core again within a minute (the stream failed: EPIPE): runs the core in this window from now on",
  ]);
  session.dispose();
  assert.equal(own.disposed, true, "dispose ends the window's own session");
  assert.equal(links[3].disposed, false);
});

// "For good" is the core's having said why it closed (CLOSING), whatever its words: a reason that only reads like
// one it couldn't send is a loss like any other
test("the window's own for good when the core said why it closed, not by the reason's words", async () => {
  for (const [reason, said, again] of [["a line that isn't a JSON object", true, false], ["window.show not sent: not JSON", false, true]] as const) {
    const runtime = newRuntime();
    socketIn(runtime); // (the folder is there: the window tries)
    const links = [fakeLink(), fakeLink()];
    let connects = 0;
    let owns = 0;
    const log: string[] = [];
    const session = keepSession({
      ...linksOnly(envWith(runtime), (m) => void log.push(m)), connect: async () => links[connects++] ?? null, inProcess: () => (owns++, recording()),
    });
    await session.run({ call: "refresh" });
    links[0].drop(reason, said);
    await session.run({ call: "refresh" });
    assert.deepEqual([connects, owns], again ? [2, 0] : [1, 1], `${reason} (said: ${said})`);
    session.dispose();
  }
});

test("a reconnect that finds no core: the window's own; dispose closes the link to the core", async (t) => {
  const runtime = newRuntime();
  socketIn(runtime);
  const [first, second] = [fakeLink(), fakeLink()];
  const own = recording();
  let connects = 0;
  const session = keepSession({
    ...linksOnly(envWith(runtime), () => undefined), connect: async () => (connects++ === 0 ? first : null), inProcess: () => own,
  });
  t.after(() => session.dispose());
  await session.run({ call: "refresh" });
  first.drop("the other end closed");
  await session.run({ call: "oldChats" });
  assert.deepEqual([first.session.runs, own.runs, connects], [[{ call: "refresh" }], [{ call: "oldChats" }], 2]);
  // (a window that closes while connected: its link closed, nothing run after)
  const connected = keepSession({ ...linksOnly(envWith(runtime), () => undefined), connect: async () => second, inProcess: () => own });
  await connected.run({ call: "refresh" });
  connected.dispose();
  await connected.run({ call: "oldChats" });
  assert.deepEqual([second.disposed, second.session.runs], [true, [{ call: "refresh" }]]);
});
