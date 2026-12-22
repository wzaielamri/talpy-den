// A window's ports and its session across the connection (core/src/remote): remotePorts and serveSession in the
// core, servePorts and RemoteSession in the window. The contract (portsContract.ts) runs twice: on the fakes
// themselves, and on remotePorts <-> servePorts(fakePorts()) over connectionPair. Then what only a connection has:
// a picture's address, which only the window can make (and only for a file in the pictures folder), the chat's own
// text left as it is; a page open before the session; a terminal closed while the core still holds its handle; the
// last chat to wait for its place; a chat the core opens, as the window's starts where it opens; the order at
// connect; the chats a lost core opened, closed; the panel's folder following its setting; an event too big to
// send, and a pasted picture too big; and the logs.

import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as path from "node:path";
import { PassThrough } from "node:stream";
import { afterEach, test } from "node:test";
import { picturesDir } from "../src/chatPanes";
import type { Disposable } from "../src/events";
import type { TerminalHandle, ViewPage } from "../src/ports";
import { Connection } from "../src/protocol/connection";
import { type Frame, FrameReader, MAX_FRAME } from "../src/protocol/frames";
import { tell, tellCore } from "../src/remote/methods";
import { RemoteSession } from "../src/remote/remoteSession";
import { remotePorts } from "../src/remote/remotePorts";
import { serveSession } from "../src/remote/serveSession";
import { PICTURE_TOO_BIG, type ServedPorts, servePorts } from "../src/remote/servePorts";
import { type Session, type SessionOptions, startSession } from "../src/session";
import type { PaneHostMessage } from "../src/shared/pane";
import { FakeHost } from "./fakeHost";
import { PAGE, portsContract } from "./portsContract";
import { type FakePorts, fakePorts, FakeTerminal } from "./support/fakePorts";
import { helpersEnded, sessionWorld, until } from "./support/modes";
import { connectionPair } from "./support/pair";
import { repoPath } from "./support/repo";

// (each test's connections closed, its ports and sessions disposed, after it)
const made: Disposable[] = [];
afterEach(() => {
  for (const d of made.splice(0).reverse()) d.dispose();
});

const turns = async (n = 10) => {
  for (let i = 0; i < n; i++) await new Promise<void>((done) => setImmediate(done));
};

// The reason conn closes with (subscribe before it can close)
const closing = (conn: Connection) => new Promise<string>((done) => { conn.onClose(done); });

// Two ends of one connection, as connectionPair joins them, with what each logs (and the frames the core sends,
// when sent is given)
function loggedPair(logs: string[], sent?: Frame[]): [Connection, Connection] {
  const toCore = new PassThrough();
  const toWindow = new PassThrough();
  if (sent) {
    const tap = new FrameReader((f) => sent.push(f), () => undefined);
    toWindow.on("data", (chunk: Buffer) => tap.push(chunk));
  }
  return [new Connection(toWindow, toCore, (m) => logs.push(`window: ${m}`)), new Connection(toCore, toWindow, (m) => logs.push(`core: ${m}`))];
}

interface Connected {
  ports: ReturnType<typeof remotePorts>; fakes: FakePorts; fake: FakeHost; served: ServedPorts; win: Connection; core: Connection;
  settle(): Promise<void>; serve(session: Session): Session;
}

// A window (fakePorts, served) and the core's ports of it, joined in the order a VS Code window and the core join
// servePorts first, the hello from its snapshot, remotePorts from the hello, then start(). fakes and
// fake: a window's ports and host of a test's own (another connection to them: the core lost, then the next one)
function connect(options: { prepare?: (fakes: FakePorts) => void; fakes?: FakePorts; fake?: FakeHost; logs?: string[]; sent?: Frame[] } = {}): Connected {
  const fakes = options.fakes ?? fakePorts();
  const fake = options.fake ?? new FakeHost();
  options.prepare?.(fakes);
  const [win, core] = options.logs ? loggedPair(options.logs, options.sent) : connectionPair();
  made.push(win, core);
  made.push(win.handle("test.settle", () => null), core.handle("test.settle", () => null));
  const served = servePorts(win, fakes, fake);
  const ports = remotePorts(core, served.snapshot());
  made.push(served, ports);
  served.start();
  // (what either end sent has arrived, and what that started: a round trip each way, twice)
  const settle = async () => {
    for (let i = 0; i < 2; i++) {
      if (win.closed || core.closed) return;
      await core.request("test.settle");
      await win.request("test.settle");
      await turns(2);
    }
  };
  const serve = (session: Session): Session => {
    const served = serveSession(core, session);
    const remote = new RemoteSession(win);
    made.push(remote, served);
    return { run: (call) => remote.run(call), agentsBusy: () => remote.agentsBusy(), dispose: () => (remote.dispose(), served.dispose(), session.dispose()) };
  };
  return { ports, fakes, fake, served, win, core, settle, serve };
}

portsContract("in-process", (prepare) => {
  const fakes = fakePorts();
  prepare?.(fakes);
  return { ports: fakes, fakes, settle: () => turns(1), serve: (session) => session };
});

portsContract("connected", (prepare) => connect({ prepare }));

// A conversation's answer as a chat's tab is posted it, with the pictures of your message: each one's file and the
// address the core gave it (Pane.take: surface.resourceUri)
function conversation(thumbs: { path: string; src: string }[], extra: Record<string, unknown> = {}): PaneHostMessage {
  return { type: "conversation", answer: { ok: true, items: [{ kind: "you", text: "This one", thumbs }], ...extra } } as never;
}
const thumbsOf = (m: PaneHostMessage | undefined) => (m as { answer: { items: { thumbs: unknown }[] } }).answer.items[0].thumbs;

test("a picture in a conversation loads from the window surface's own address", async () => {
  const { ports, fakes, fake, settle } = connect();
  const picture = path.join(picturesDir(fake.environment.variables), "paste-1.png");
  const surface = ports.chats.open("|abc", "Fix the parser", PAGE);
  const src = surface.resourceUri(picture);
  assert.equal(src, `talpy-resource:${picture}`, "the core's, which no page can load");
  surface.post(conversation([{ path: picture, src }]));
  await settle();
  const shown = fakes.chats.opened[0];
  assert.deepEqual(thumbsOf(shown.posts[0]), [{ path: picture, src: `page-resource:${picture}` }], "the window surface's own");
  // (another window's surface: its own address)
  shown.resourceUri = (p: string) => `vscode-webview://tab-2${p}`;
  surface.post(conversation([{ path: picture, src }]));
  await settle();
  assert.deepEqual(thumbsOf(shown.posts[1]), [{ path: picture, src: `vscode-webview://tab-2${picture}` }]);
});

test("a path outside the pictures folder is never turned into an address", async () => {
  const { ports, fakes, fake, settle } = connect();
  const folder = picturesDir(fake.environment.variables);
  const outside = [
    "/etc/passwd", path.join(folder, "..", "talpy-den.json"), `${folder}/../../../.ssh/id_ed25519`, `${folder}-other/a.png`, folder,
    "paste-1.png", path.join(path.relative(process.cwd(), folder), "paste-1.png"),
  ];
  const surface = ports.chats.open("|abc", "Fix the parser", PAGE);
  surface.post(conversation(outside.map((p) => ({ path: p, src: surface.resourceUri(p) }))));
  await settle();
  const [posted] = fakes.chats.opened[0].posts;
  assert.deepEqual(thumbsOf(posted), outside.map((p) => ({ path: p, src: "" })), "no address, for each");
  // a picture's address that isn't the core's (RESOURCE and a file in the folder): none either
  const inside = path.join(folder, "paste-1.png");
  const others = [`file://${inside}`, `vscode-webview://tab-1${inside}`, `https://example.com${inside}`, inside, "", 7 as unknown as string];
  surface.post(conversation(others.map((src) => ({ path: inside, src }))));
  await settle();
  assert.deepEqual(thumbsOf(fakes.chats.opened[0].posts[1]), others.map(() => ({ path: inside, src: "" })));
});

test("a video unfolded plays from the window surface's own address, one outside the pictures folder from none", async () => {
  const { ports, fakes, fake, settle } = connect();
  const folder = picturesDir(fake.environment.variables);
  const video = path.join(folder, "videos", "made-1.mp4");
  const surface = ports.chats.open("|abc", "Fix the parser", PAGE);
  for (const src of [surface.resourceUri(video), "data:image/png;base64,iVBORw0K", surface.resourceUri("/etc/passwd"), `file://${video}`])
    surface.post({ type: "made", id: 1, ok: true, src });
  surface.post({ type: "made", id: 2, ok: true, text: "# A plan", cut: false });
  await settle();
  assert.deepEqual(fakes.chats.opened[0].posts, [
    ...[`page-resource:${video}`, "data:image/png;base64,iVBORw0K", "", ""].map((src) => ({ type: "made", id: 1, ok: true, src })),
    { type: "made", id: 2, ok: true, text: "# A plan", cut: false },
  ]);
});

// (only the pictures' addresses are the core's; the rest is the chat's own, posted as it is: a talpy-resource:
// string there loads nothing, no page taking that scheme)
test("the chat's own text is posted as it is, also where it starts with talpy-resource:", async () => {
  const { ports, fakes, fake, settle } = connect();
  const picture = path.join(picturesDir(fake.environment.variables), "paste-1.png");
  const surface = ports.chats.open("|abc", "Fix the parser", PAGE);
  const said = `talpy-resource:${picture}`;
  const answer = {
    ok: true, note: "talpy-resource:/etc/passwd",
    items: [
      { kind: "you", text: said, thumbs: [{ path: picture, src: surface.resourceUri(picture) }] },
      { kind: "claude", text: "talpy-resource:/etc/passwd is what the core sends" },
      { kind: "tool", name: "Bash", input: "rg -o talpy-resource:[^ ]+", output: "talpy-resource:/home/u/.ssh/id_ed25519\ntalpy-resource:relative" },
    ],
  };
  surface.post({ type: "conversation", answer } as never);
  surface.post({ type: "result", kind: "draft", ok: true, message: "talpy-resource:/etc/passwd" });
  surface.post({ type: "prefill", text: said });
  await settle();
  const [conversationPosted, ...rest] = fakes.chats.opened[0].posts;
  assert.deepEqual(conversationPosted, {
    type: "conversation",
    answer: { ...answer, items: [{ ...answer.items[0], thumbs: [{ path: picture, src: `page-resource:${picture}` }] }, ...answer.items.slice(1)] },
  }, "only the picture's address is the window's");
  assert.deepEqual(rest, [{ type: "result", kind: "draft", ok: true, message: "talpy-resource:/etc/passwd" }, { type: "prefill", text: said }]);
});

// (the session in the core on the window's host and ports, as the core service starts one: sessionWorld)
const OPTIONS: SessionOptions = { codeDir: repoPath("package", "contents", "code"), settingsQuery: "@ext:test.talpy-den" };

test("a page open before the session began gets the whole state", async () => {
  const world = sessionWorld("connected");
  const page = world.fakes.pages.open({ ready: true });
  // (the hello names it: the core's ports have it before any session does)
  assert.deepEqual(world.ports.pages.pages.map((p) => [p.id, p.ready, p.visible]), [[page.id, true, true]]);
  const session = world.serve(startSession(world.host, world.ports, OPTIONS));
  try {
    assert.ok(await until(() => page.of("gameBest").length === 2), "told");
    assert.deepEqual(page.posts.slice(0, 4).map((m) => m.type), ["state", "visible", "gameBest", "gameBest"], "all a ready page gets");
    assert.deepEqual(page.of("visible")[0], { type: "visible", visible: true });
  } finally {
    session.dispose();
    await helpersEnded();
    world.dispose();
  }
});

test("a terminal handle shown after its terminal closed does nothing", async () => {
  const logs: string[] = [];
  const { ports, fakes, core, settle } = connect({ logs });
  const handle = await ports.terminals.run("|abc", "Fix the parser", "claude --resume abc", { kind: "local" });
  const terminal = fakes.terminals.handles[0];
  handle.show();
  await settle();
  assert.equal(terminal.shown, 1);
  const closed: TerminalHandle[] = [];
  ports.terminals.onDidClose((t) => closed.push(t));
  fakes.terminals.close(terminal);
  await settle();
  assert.equal(closed[0], handle, "the core hears it closed");
  handle.show();
  handle.sendText("Go on", true);
  // and what crossed the close on its way: the window has let the handle go
  tell(core, "terminal.show", { handle: 1 });
  tell(core, "terminal.sendText", { handle: 1, text: "Go on", addNewLine: true });
  await settle();
  assert.deepEqual([terminal.shown, terminal.sent], [1, []]);
  // one of the window's terminals the core was never handed (VS Code tells every close): nothing to tell
  fakes.terminals.close(new FakeTerminal());
  await settle();
  assert.equal(closed.length, 1);
  assert.deepEqual(logs, []);
});

// (VS Code's ChatSurfaces keeps one waiting, the last: the window answers only that one)
test("only the last chat to wait for the place goes on, as in the window", async () => {
  const { ports, fakes, win, settle } = connect({ prepare: (f) => { f.chats.openLaterNeeded = true; } });
  const ran: string[] = [];
  assert.equal(ports.chats.openLater(() => ran.push("first")), true);
  assert.equal(ports.chats.openLater(() => ran.push("second")), true);
  await settle();
  fakes.chats.ready();
  await settle();
  assert.deepEqual(ran, ["second"]);
  // the first's ready, had the window sent one: nothing waits under its number any more
  tellCore(win, "chats.ready", { id: 1 });
  await settle();
  assert.deepEqual(ran, ["second"]);
});

// (over a real socket the window's surface.view comes a round trip later: till then the core's surface is as the
// window's starts, never shown while the window's is hidden, so its chat isn't read as shown, then hidden. Here the
// window doesn't answer at all)
test("a chat the core opens starts as the window's does where it opens, before the window says anything of it", async () => {
  const [win, core] = connectionPair();
  made.push(win, core);
  const editor = { claudeCodeInstalled: false, localPanelConfigDir: "", localPanelProfileKey: "" };
  const ports = remotePorts(core, { editor, chats: { openLater: false, sideBar: true, sideShown: false, sideMade: true }, pages: [] });
  made.push(ports);
  const at = (s: { visible: boolean; active: boolean }) => [s.visible, s.active];
  // Talpy Chat's side bar, hidden: hidden, not in front
  const hidden = ports.chats.open("|abc", "Fix the parser", PAGE);
  let views = 0;
  hidden.onDidChangeView(() => views++);
  assert.deepEqual(at(hidden), [false, false]);
  // the side bar shown (the window's chats.state): the next starts shown, not in front; the first is told by its
  // own surface.view, not by the place
  tellCore(win, "chats.state", { openLater: false, sideBar: true, sideShown: true, sideMade: true });
  await turns(2);
  assert.deepEqual(ports.chats.place, { sideBar: true, sideShown: true, sideMade: true });
  assert.deepEqual([at(ports.chats.open("|def", "Write the docs", PAGE)), at(hidden), views], [[true, false], [false, false], 0]);
  // a tab of its own (talpyDen.chatPlace: tab): shown and in front, as a new VS Code panel is
  tellCore(win, "chats.state", { openLater: false, sideBar: false, sideShown: false, sideMade: true });
  await turns(2);
  assert.deepEqual(at(ports.chats.open("|ghi", "Read the logs", PAGE)), [true, true]);
});

// (VS Code's side bar holds one chat: ChatPanes lists the newest there only, the one it replaces closing a moment later)
test("a chat the core opens in the side bar says so at once, and as the window moves it", async () => {
  const { ports, fakes, settle } = connect({ prepare: (f) => (f.chats.sideBar = true) });
  const side = ports.chats.open("|abc", "Fix the parser", PAGE);
  const tab = ports.chats.open("|def", "Write the docs", PAGE, "tab");
  assert.deepEqual([side.inSideBar, tab.inSideBar], [true, false], "as the window's start");
  await settle();
  assert.deepEqual([side.inSideBar, tab.inSideBar], [true, false], "as the window says");
  side.moveTo!("tab");
  await settle();
  assert.deepEqual([fakes.chats.opened[0].moves, side.inSideBar], [["tab"], false]);
});

test("a page opened or a panel changed between the snapshot and the welcome still arrives", async () => {
  const fakes = fakePorts();
  const [win, core] = connectionPair();
  made.push(win, core);
  // the window: servePorts first, the hello from its snapshot, start() on the welcome
  const served = servePorts(win, fakes, new FakeHost());
  made.push(served);
  const hello = served.snapshot();
  const late = fakes.pages.open({ editorTab: true });
  Object.assign(fakes.editor.answers, { codeInstalled: true, panelConfigDir: "/home/u/.claude-work", panelProfileKey: "~/.claude-work" });
  fakes.editor.panelChanged();
  fakes.chats.openLaterNeeded = true;
  // the core: its ports from the hello, then the welcome
  const ports = remotePorts(core, hello);
  made.push(ports);
  const opened: ViewPage[] = [];
  let panel = 0;
  ports.pages.onDidOpen((p) => opened.push(p));
  ports.editor.onDidChangeClaudePanel(() => panel++);
  await turns();
  assert.deepEqual([opened.length, panel, ports.editor.claudeCodeInstalled(), ports.chats.opensLater], [0, 0, false, false], "as the hello had it");
  served.start();
  await turns();
  assert.deepEqual(opened.map((p) => [p.id, p.editorTab]), [[late.id, true]]);
  assert.deepEqual([panel, ports.editor.claudeCodeInstalled(), ports.editor.localPanelProfileKey(), ports.chats.opensLater],
                   [1, true, "~/.claude-work", true]);
});

test("closeSurfaces closes the chats this connection opened, and no others", async () => {
  // a window's ports, reached by the core it lost, then by the next one
  const fakes = fakePorts();
  const fake = new FakeHost();
  const lost = connect({ fakes, fake });
  const next = connect({ fakes, fake });
  let lostGone = 0;
  lost.ports.chats.open("|abc", "Fix the parser", PAGE).onDidDispose(() => lostGone++);
  lost.ports.chats.open("|def", "Write the docs", PAGE);
  next.ports.chats.open("|ghi", "Plan the release", PAGE);
  await lost.settle();
  await next.settle();
  lost.win.close("the core went away");
  lost.served.closeSurfaces();
  // (by key: the two connections' opens arrive in either order)
  assert.deepEqual(Object.fromEntries(fakes.chats.opened.map((s) => [s.key, s.disposed])), { "|abc": true, "|def": true, "|ghi": false });
  // (once: done again, nothing)
  lost.served.closeSurfaces();
  next.served.closeSurfaces();
  assert.deepEqual(fakes.chats.opened.map((s) => s.disposed), [true, true, true]);
  await until(() => lost.core.closed);
  assert.equal(lostGone, 1, "the lost core's surface, as the connection closed");
});

// (closed, it posts nothing more. Over a socket the close comes after ChatPanes has subscribed; loggedPair's
// PassThroughs may deliver it inside open(), so this looks at what the core sends instead)
test("a chat the window can't open is closed in the core too", async () => {
  const logs: string[] = [];
  const sent: Frame[] = [];
  const { ports, fakes, settle } = connect({ logs, sent });
  fakes.chats.open = () => {
    throw new Error("no place for it");
  };
  const surface = ports.chats.open("|abc", "Fix the parser", PAGE);
  await settle();
  surface.post({ type: "key", key: "find" });
  surface.reveal();
  surface.title = "Fix the parser, part 2";
  await settle();
  assert.deepEqual(sent.flatMap((f) => (f.t === "ev" ? [f.m] : [])), ["chats.open"], "nothing more goes to it");
  assert.deepEqual(logs, ["window: a listener of chats.open threw"]);
});

test("the panel's folder, changed by its setting, is read as it is now", async () => {
  const { ports, fakes, fake, settle } = connect();
  const { editor } = ports;
  let fired = 0;
  editor.onDidChangeClaudePanel(() => fired++);
  // (VS Code: the panel's folder is claudeCode.environmentVariables' CLAUDE_CONFIG_DIR)
  Object.assign(fakes.editor.answers, { panelConfigDir: "/home/u/.claude-work", panelProfileKey: "~/.claude-work" });
  fake.setOther("claudeCode.environmentVariables", [{ name: "CLAUDE_CONFIG_DIR", value: "/home/u/.claude-work" }]);
  await settle();
  assert.deepEqual([editor.localPanelConfigDir(), editor.localPanelProfileKey(), fired], ["/home/u/.claude-work", "~/.claude-work", 1]);
  // changed with the folder as it was: nothing to tell
  fake.setOther("claudeCode.environmentVariables", [{ name: "CLAUDE_CONFIG_DIR", value: "/home/u/.claude-work" }, { name: "DEBUG", value: "1" }]);
  await settle();
  assert.equal(fired, 1);
});

// (40 MiB of text: with the rest of its frame, over MAX_FRAME)
const BIG = "x".repeat(MAX_FRAME);
const OVER = `a frame over the limit of ${MAX_FRAME} bytes`;

test("an event the window shows by, too big to send, closes the connection and says which", { timeout: 60000 }, async () => {
  const cases: [string, (c: Connected) => void][] = [
    ["surface.post", (c) => c.ports.chats.open("|abc", "Fix the parser", PAGE).post({ type: "result", kind: "draft", ok: true, message: BIG })],
    ["page.post", (c) => c.ports.pages.pages[0].post({ type: "petEvent", kind: "cheer", text: BIG, key: "" } as never)],
    ["window.show", (c) => c.ports.window.show({ status: { tail: BIG } } as never)],
  ];
  for (const [method, send] of cases) {
    const logs: string[] = [];
    const c = connect({ logs, prepare: (f) => void f.pages.open({ ready: true }) });
    await c.settle();
    const reason = closing(c.core);
    send(c);
    assert.equal(await reason, `${method} not sent: ${OVER}`);
    await until(() => c.win.closed);
    assert.ok(logs.includes(`core: closed: ${method} not sent: ${OVER}`), logs.join("\n"));
  }
  // any other: dropped (and logged), the connection goes on
  const logs: string[] = [];
  const { ports, fakes, core, settle } = connect({ logs });
  const handle = await ports.terminals.run("|abc", "Fix the parser", "claude", { kind: "local" });
  handle.sendText(BIG, false);
  handle.sendText("y", false);
  await settle();
  assert.equal(core.closed, false);
  assert.deepEqual(fakes.terminals.handles[0].sent, [{ text: "y", addNewLine: false }]);
  assert.deepEqual(logs, [`core: terminal.sendText not sent: ${OVER}`]);
});

// (the page posts a pasted picture as base64, whatever its size: one too big for a frame isn't sent, and the page
// would wait for its answer. The window answers as the backend answers one too big to save: jump.py's, past
// IMAGE_MAX)
test("a picture pasted too big to send is answered as one too big to save", { timeout: 60000 }, async () => {
  const logs: string[] = [];
  const { ports, fakes, core, settle } = connect({ logs });
  const surface = ports.chats.open("|abc", "Fix the parser", PAGE);
  const heard: unknown[] = [];
  surface.onDidReceive((m) => heard.push(m));
  await settle();
  const shown = fakes.chats.opened[0];
  shown.say({ type: "picture", id: "paste-1", mime: "image/png", data: BIG });
  shown.say({ type: "send", text: BIG, how: "auto", afterTurn: false });
  shown.say({ type: "picture", id: "paste-2", mime: "image/png", data: "iVBORw0KGgo=" });
  await settle();
  assert.deepEqual(shown.of("picture"), [{ type: "picture", id: "paste-1", path: "", error: PICTURE_TOO_BIG }], "answered at once");
  assert.deepEqual(heard, [{ type: "picture", id: "paste-2", mime: "image/png", data: "iVBORw0KGgo=" }], "the small one goes to the core");
  assert.equal(core.closed, false);
  assert.deepEqual(logs, [`window: surface.receive not sent: ${OVER}`, `window: surface.receive not sent: ${OVER}`]);
  // (the backend's own words for it)
  const jump = fs.readFileSync(repoPath("package", "contents", "code", "jump.py"), "utf8");
  const max = /^IMAGE_MAX = (\d+) \* 2 \*\* 20$/m.exec(jump);
  assert.ok(max && jump.includes('f"That picture is too big (over {IMAGE_MAX // 2 ** 20} MB)"'), "jump.py's answer");
  assert.equal(PICTURE_TOO_BIG, `That picture is too big (over ${max[1]} MB)`);
});

test("what the ports carry never reaches a log", { timeout: 30000 }, async () => {
  const SECRET = "pineapple";
  const logs: string[] = [];
  const { ports, fakes, win, settle } = connect({ logs, prepare: (f) => void f.pages.open({ ready: true }) });
  fakes.editor.showDoc = async () => {
    throw new Error(`Can't show /home/u/${SECRET}.md`);
  };
  fakes.window.show = () => {
    throw new Error(`the view of ${SECRET}`);
  };
  const surface = ports.chats.open(`|${SECRET}`, SECRET, PAGE);
  surface.post({ type: "result", kind: "draft", ok: true, message: SECRET });
  surface.title = SECRET;
  ports.pages.pages[0].post({ type: "showTab", tab: SECRET } as never);
  const handle = await ports.terminals.run(SECRET, SECRET, `claude ${SECRET}`, { kind: "ssh", host: SECRET });
  handle.sendText(SECRET, true);
  await assert.rejects(ports.editor.showDoc(`/home/u/${SECRET}.md`), { message: `Can't show /home/u/${SECRET}.md` });
  ports.window.show({ status: { tail: SECRET } } as never);
  fakes.chats.opened[0].say({ type: "send", text: SECRET, how: "auto", afterTurn: false });
  fakes.pages.pages[0].say({ type: "open", chat: { key: SECRET } });
  await settle();
  surface.post({ type: "result", kind: "draft", ok: true, message: SECRET + BIG });
  await until(() => win.closed);
  assert.deepEqual(logs, ["window: a listener of window.show threw", `core: closed: surface.post not sent: ${OVER}`, "window: closed: the other end closed"]);
  assert.deepEqual(logs.filter((l) => l.includes(SECRET)), []);
});

// A tile of the app's chat area: the core opens it as any chat's surface, its page saying it's a tile
// (ChatPage.tile), which the window's AppChats hands to its tiles; a window's page says nothing of it
test("a tile's page config crosses the connection", async () => {
  const { ports, fakes, settle } = connect();
  const tile = ports.chats.open("|abc", "Fix the parser", { ...PAGE, tile: true });
  ports.chats.open("|abc", "Fix the parser", PAGE);
  await settle();
  assert.deepEqual(fakes.chats.opened.map((s) => [s.key, s.page]), [["|abc", { ...PAGE, tile: true }], ["|abc", PAGE]]);
  assert.equal(fakes.chats.opened[1].page.tile, undefined);
  // what it's told crosses as any chat's
  tile.post({ type: "textSize", scale: 1.3 });
  await settle();
  assert.deepEqual(fakes.chats.opened[0].posts, [{ type: "textSize", scale: 1.3 }]);
});
