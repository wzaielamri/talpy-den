// Talpy Chat on its host alone (no vscode): a chat's surface gets its first state once its page is ready,
// the + button's file dialog (pictures only for an SSH host's chat), the conversation's font following the
// editor's and the terminal's, and Open on a file Claude made. (The side questions panel's choices kept in
// the host's state: vscode/test/pane.test.ts, on VsCodeHost and VS Code's surfaces.)

import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { pathToFileURL } from "node:url";
import { test } from "node:test";
import type { Actions } from "../src/actions";
import type { Backend } from "../src/agents/claudeCode/backend";
import { ChatPanes } from "../src/chatPanes";
import type { Dashboard } from "../src/dashboard";
import { demoState } from "../src/shared/demo";
import { bareMenuFacts, chatMenu, chatMenuFacts } from "../src/shared/chatMenu";
import { chatRefOf } from "../src/shared/model";
import type { PaneItem } from "../src/shared/pane";
import type { ChatRef } from "../src/shared/types";
import { FakeHost } from "./fakeHost";
import { FakeEditor, FakeSurfaces, FakeTerminals } from "./support/fakePorts";

const NOW = 1_800_000_000_000;

const tick = () => new Promise((r) => setTimeout(r, 10));

// The core's ChatPanes over a FakeHost and FakeSurfaces; items: what a read of the conversation gives
const setup = (items: PaneItem[] = []) => {
  const fake = new FakeHost();
  const surfaces = new FakeSurfaces();
  const backend = {
    pane: async (args: string[]) => (args.includes("--wait") ? { ok: true, unchanged: true } : { ok: true, items, more: false, stamp: "s1" }),
  } as unknown as Backend;
  const state = demoState(NOW);
  const dash = {
    opened() {}, state: () => state, refresh: async () => undefined, pollHost: async () => undefined, setActionError() {}, setActionInfo() {},
    onState: () => ({ dispose() {} }), onLive: () => ({ dispose() {} }), liveHook: false,
  } as unknown as Dashboard;
  const actions = { canMoveToClaudeCode: () => false } as unknown as Actions;
  const panes = new ChatPanes(fake, backend, dash, surfaces, actions, new FakeTerminals(), new FakeEditor());
  return { fake, surfaces, panes, state };
};

test("opening a chat posts its first state to its surface", async () => {
  const { surfaces, panes, state } = setup();
  const row = state.status!.groups.flatMap((g) => g.sessions).find((s) => s.state !== "waiting")!;
  try {
    panes.open(chatRefOf(row));
    assert.equal(surfaces.opened.length, 1);
    const surface = surfaces.opened[0];
    assert.equal(surface.key, `|${row.chatId || row.sessionId}`);
    assert.equal(surface.title, row.name);
    assert.deepEqual(surface.page, { tab: "chat", local: true, scale: 1.15, split: true, font: "var(--vscode-editor-font-family, monospace)",
                                     suggest: true, side: { open: false, pick: "" }, fresh: false });
    assert.equal(surface.posts.length, 0, "nothing before its page is ready");
    surface.say({ type: "ready" });
    await tick();
    const first = surface.posts[0];
    assert.equal(first.type, "chat");
    if (first.type === "chat") assert.deepEqual([first.chat.chatId, first.chat.name, first.chat.host], [row.chatId || row.sessionId, row.name, ""]);
    assert.equal(surface.of("conversation").length, 1, "then its conversation");
    assert.deepEqual(surface.of("focusReply"), [{ type: "focusReply", asking: false }], "the cursor in its reply box");
  } finally {
    panes.dispose();
  }
});

test("pickFiles on an SSH host's chat offers pictures only and posts the picked paths", async () => {
  const { fake, surfaces, panes } = setup();
  fake.answer.choose = () => ["/home/me/shot.png", "/home/me/diagram.webp"];
  try {
    panes.open({ key: "h-1", chatId: "h-1", sessionId: "h-1", profileDir: ".claude", name: "on lab", host: "lab" } as ChatRef);
    const surface = surfaces.opened[0];
    assert.equal(surface.page.local, false);
    surface.say({ type: "pickFiles" });
    await tick();
    // (this computer's files, which go there, also in a window connected to it)
    assert.deepEqual(fake.recorded.choices, [{ kind: "file", many: true, openLabel: "Attach", title: "Attach to your reply", defaultPath: os.homedir(),
                                               filters: { Pictures: ["png", "jpg", "jpeg", "webp", "gif"] }, localOnly: true }]);
    assert.deepEqual(surface.of("picked"), [{ type: "picked", paths: ["/home/me/shot.png", "/home/me/diagram.webp"] }]);
  } finally {
    panes.dispose();
  }
});

test("pickFiles on this computer's chat offers any file of its folder; none picked, an empty list is posted", async () => {
  const { fake, surfaces, panes } = setup();
  try {
    panes.open({ key: "l-1", chatId: "l-1", sessionId: "l-1", profileDir: ".claude", name: "here", cwd: "/home/me/repo" } as ChatRef);
    surfaces.opened[0].say({ type: "pickFiles" });
    await tick();
    assert.deepEqual(fake.recorded.choices, [{ kind: "file", many: true, openLabel: "Attach", title: "Attach to your reply", defaultPath: "/home/me/repo",
                                               localOnly: true }]);
    assert.deepEqual(surfaces.opened[0].of("picked"), [{ type: "picked", paths: [] }], "(Escape: an empty list, as before)");
  } finally {
    panes.dispose();
  }
});

test("the conversation's font follows talpyDen.chatFont and the terminal's and the editor's fonts as they change", async () => {
  const { fake, surfaces, panes } = setup();
  try {
    panes.open({ key: "f-1", chatId: "f-1", sessionId: "f-1", profileDir: ".claude", name: "x" } as ChatRef);
    const surface = surfaces.opened[0];
    fake.setOther("terminal.integrated.fontFamily", "Iosevka Term");
    fake.setOther("editor.fontFamily", "Fira Code");
    fake.set("chatFont", "editor");
    fake.set("chatFont", "ui");
    fake.setOther("workbench.colorTheme", "Dark");   // (not a font: nothing)
    assert.deepEqual(surface.of("font").map((m) => m.family), ["Iosevka Term", "Iosevka Term", "Fira Code", ""]);
    panes.open({ key: "f-2", chatId: "f-2", sessionId: "f-2", profileDir: ".claude", name: "y" } as ChatRef);
    assert.equal(surfaces.opened[1].page.font, "", "the next chat's page starts with it");
  } finally {
    panes.dispose();
  }
});

test("Open on a file Claude made: a picture or a plan in the host's viewer, another file in its own app", async () => {
  const made = (key: string, path: string, type: string): PaneItem =>
    ({ kind: "made", key, of: key.split("/made/")[0], at: NOW, text: path, made: { type, name: path, size: null, path } }) as PaneItem;
  const { fake, surfaces, panes } = setup([made("w1/made/0", "/a/icon.svg", "picture"), made("w2/made/0", "/a/my report #2.pdf", "file"),
                                           made("p1/made/0", "/p/plans/x.md", "plan")]);
  try {
    panes.open({ key: "m-1", chatId: "m-1", sessionId: "m-1", profileDir: ".claude", name: "x" } as ChatRef);
    const surface = surfaces.opened[0];
    surface.say({ type: "ready" });
    await tick();
    for (const path of ["/a/icon.svg", "/a/my report #2.pdf", "/p/plans/x.md", "/etc/passwd"]) surface.say({ type: "openMade", path });
    await tick();
    assert.deepEqual(fake.recorded.files, ["/a/icon.svg", "/p/plans/x.md"]);
    assert.deepEqual(fake.recorded.external, [pathToFileURL("/a/my report #2.pdf").href], "(as a file: URL, its # and spaces kept)");
  } finally {
    panes.dispose();
  }
});

// A message a chat's tab held a moment (sent while Claude works, to be taken back) still goes when its tab closes
// first; its window's session closing first (the core outlives its windows) takes it along, as the window's
// own process did in release 1
test("a message held a moment goes after its tab closes, not after its window's session does", async () => {
  const sent: string[] = [];
  const held = (closeSession: boolean) => {
    const { panes, state } = setup();
    panes.send = async (_chat, text) => (sent.push(text), { ok: true, message: "" });
    const row = state.status!.groups.flatMap((g) => g.sessions)[0];
    panes.sendHeld(chatRefOf(row), closeSession ? "after the window" : "after the tab", "auto", Date.now() + 50);
    if (closeSession) panes.dispose();
    return panes;
  };
  const open = held(false);
  held(true);
  await new Promise((r) => setTimeout(r, 200));
  assert.deepEqual(sent, ["after the tab"]);
  open.dispose();
});

// A chat pane's page and the core: the chat menu in its header (chatAct, PaneChat.menu) and Rename's read of the
// commands. Panes over a backend that records what pane.py was asked, and actions that record each call
// (fails: the actions that say they failed, with why, as Actions' switches return it)
const menuSetup = (fails: Record<string, string> = {}) => {
  const fake = new FakeHost();
  // (an SSH host's message goes to pane.py in a file of its own, in the cache: the test's)
  const cache = fs.mkdtempSync(path.join(os.tmpdir(), "talpy-den-panes-"));
  fake.environment.variables.XDG_CACHE_HOME = cache;
  const surfaces = new FakeSurfaces();
  const asked: string[][] = [];
  const backend = {
    pane: async (args: string[]) => {
      asked.push(args.filter((a, i) => a !== "--config-dir" && args[i - 1] !== "--config-dir"));
      if (args[0] === "--complete") return { ok: true, commands: [{ name: "/rename", about: "Rename the chat", kind: "Claude", run: "here" }], files: [], history: [] };
      return args.includes("--wait") ? { ok: true, unchanged: true } : { ok: true, items: [], more: false, stamp: "s1" };
    },
  } as unknown as Backend;
  const state = demoState(NOW);
  const dash = {
    opened() {}, state: () => state, refresh: async () => undefined, pollHost: async () => undefined, setActionError() {}, setActionInfo() {},
    onState: () => ({ dispose() {} }), onLive: () => ({ dispose() {} }), liveHook: false, moreRecentChat: () => null,
  } as unknown as Dashboard;
  const calls: { name: string; args: unknown[] }[] = [];
  const actions = new Proxy({}, {
    get: (_t, name: string) => (name === "canMoveToClaudeCode" || name === "demoOnly" ? () => false
      : (...args: unknown[]) => (calls.push({ name, args }), Promise.resolve(name in fails ? { ok: false, message: fails[name] } : undefined))),
  }) as unknown as Actions;
  const panes = new ChatPanes(fake, backend, dash, surfaces, actions, new FakeTerminals(), new FakeEditor());
  const dispose = () => {
    panes.dispose();
    fs.rmSync(cache, { recursive: true, force: true });
  };
  return { fake, surfaces, asked, state, calls, panes, dispose };
};

test("a pane's chatAct runs for its own chat", async () => {
  const { surfaces, state, calls, panes, dispose } = menuSetup();
  const rows = state.status!.groups.flatMap((g) => g.sessions);
  try {
    panes.open(chatRefOf(rows[0]));
    const surface = surfaces.opened[0];
    surface.say({ type: "ready" });
    await tick();
    calls.length = 0;
    surface.say({ type: "chatAct", act: { act: "star", on: true } });
    surface.say({ type: "chatAct", act: { act: "notify", on: false } });
    // (a message names no chat: another chat's ref in it is nothing to it)
    surface.say({ type: "chatAct", chat: chatRefOf(rows[1]), act: { act: "hide" } });
    surface.say({ type: "chatAct", act: { act: "tile" } });
    await tick();
    assert.deepEqual(calls.map((c) => [c.name, c.args]), [
      ["star", ["chats", rows[0].chatId, undefined, true]],
      ["mark", [chatRefOf(rows[0]), { notify: false }]],
      ["dismiss", [chatRefOf(rows[0])]],
    ]);
  } finally {
    dispose();
  }
});

test("a pane's chatAct is answered by its id, and a failure says why under its box, in that window", async () => {
  const { surfaces, state, panes, dispose } = menuSetup({ star: "Couldn't star it: no such chat" });
  const row = state.status!.groups.flatMap((g) => g.sessions)[0];
  try {
    panes.open(chatRefOf(row));
    const surface = surfaces.opened[0];
    surface.say({ type: "ready" });
    await tick();
    surface.say({ type: "chatAct", act: { act: "star", on: true }, id: 4 });
    surface.say({ type: "chatAct", act: { act: "notify", on: false }, id: 5 });
    surface.say({ type: "chatAct", act: { act: "tile" }, id: 6 });
    await tick();
    assert.deepEqual(surface.of("chatActDone").sort((a, b) => a.id - b.id), [{ type: "chatActDone", id: 4, ok: false }, { type: "chatActDone", id: 5, ok: true },
                                                 { type: "chatActDone", id: 6, ok: false }]);
    assert.deepEqual(surface.of("result").filter((m) => m.kind === "chatAct").map((m) => [m.ok, m.message]), [[false, "Couldn't star it: no such chat"]]);
  } finally {
    dispose();
  }
});

test("PaneChat carries its row's menu facts, bare where no list shows it", async () => {
  const { surfaces, state, panes, dispose } = menuSetup();
  const group = state.status!.groups[0];
  const row = group.sessions[0];
  const menuOf = (surface: (typeof surfaces.opened)[number]) => {
    const said = surface.of("chat").at(-1);
    return said?.type === "chat" ? said.chat.menu : undefined;
  };
  try {
    panes.open(chatRefOf(row));
    surfaces.opened[0].say({ type: "ready" });
    await tick();
    assert.deepEqual(menuOf(surfaces.opened[0]), chatMenuFacts({ session: row }, group, undefined, state));
    // a chat no list shows: its colour, its star, Notify me and where it opens
    const gone = { key: "x/gone/recent", sessionId: "gone", chatId: "gone", profileDir: ".claude", name: "Gone", kind: "chat", openCommand: "claude --resume gone" } as ChatRef;
    panes.open(gone);
    surfaces.opened[1].say({ type: "ready" });
    await tick();
    assert.deepEqual(menuOf(surfaces.opened[1]), bareMenuFacts(gone, state.status));
    // a new chat: nothing in it yet
    panes.openNew(group, { path: "/home/alice/app", short: "~/app" });
    surfaces.opened[2].say({ type: "ready" });
    await tick();
    const fresh = menuOf(surfaces.opened[2]);
    assert.equal(fresh?.fresh, true);
    assert.deepEqual(chatMenu(fresh!, "header", "app"), []);
  } finally {
    dispose();
  }
});

test("rename and the pane's completions read the commands the same way", async () => {
  const { fake, surfaces, asked, panes, dispose } = menuSetup();
  fake.answer.input = () => "Parser fix";
  try {
    for (const chat of [{ key: "k1", sessionId: "c1", chatId: "c1", profileDir: ".claude-work", name: "here" },
                        { key: "k2", sessionId: "c2", chatId: "c2", profileDir: ".claude", name: "on lab", host: "lab" }] as ChatRef[]) {
      panes.open(chat);
      const surface = surfaces.opened.at(-1)!;
      surface.say({ type: "ready" });
      await tick();
      asked.length = 0;
      surface.say({ type: "complete" });
      await tick();
      await panes.rename(chat);
      const reads = asked.filter((a) => a[0] === "--complete");
      assert.equal(reads.length, 2, chat.name);
      assert.deepEqual(reads[0], reads[1], chat.name);
      assert.deepEqual(reads[0], ["--complete", chat.chatId, "--profile", chat.profileDir, ...(chat.host ? ["--host", chat.host] : [])]);
      assert.deepEqual(surface.of("offers").at(-1)?.offers?.commands.map((c) => c.name), ["/rename"]);
    }
  } finally {
    dispose();
  }
});
