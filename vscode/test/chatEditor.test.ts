// A chat's resource dropped on VS Code's editor area (or its tab brought back as the window reloads): VS Code makes a tab
// of Talpy Chat's custom editor where it was let go (chatEditor.ts), and the chat's Talpy Chat takes it, as it opens, or
// moving there from the side bar or from its tab (the same pane: nothing read again). A chat the core doesn't open in
// it, or what isn't a chat's resource: the tab closes. The resource is nothing on disk, and no file system serves it.

import assert from "node:assert/strict";
import { test } from "node:test";
import * as vscode from "vscode";
import { host } from "./useHost";
import { ChatPanes } from "../../core/src/chatPanes";
import type { SessionCall } from "../../core/src/session";
import { chatResource } from "../../core/src/shared/chatDrag";
import { demoState } from "../../core/src/shared/demo";
import { chatRefOf } from "../../core/src/shared/model";
import { CHAT_EDITOR, chatEditor } from "../src/chatEditor";
import { ChatSurfaces } from "../src/chatPane";
import { VsCodeEditor } from "../src/vscodeEditor";
import { recorded, setVersion } from "./vscode-stub";

const NOW = 1_800_000_000_000;

type StubPanel = (typeof recorded.panels)[number] & { title: string; webview: { html: string; options: { enableScripts?: boolean } } };
interface EditorProvider {
  openCustomDocument(uri: unknown): { uri: { path: string } };
  resolveCustomEditor(document: { uri: { path: string } }, panel: unknown): Promise<void>;
}

test("a chat dropped on the editor area opens in the tab VS Code made there; one open already moves to it; no such chat, the tab closes", async () => {
  const state = demoState(NOW);
  const rows = state.status!.groups.flatMap((g) => g.sessions).filter((s) => s.state !== "waiting" && s.chatId);
  rows.forEach((s, i) => (s.chatId = `d0000000-0000-4000-8000-${String(i).padStart(12, "0")}`)); // (a chat's id, as Claude's are)
  const dash = {
    opened() {}, state: () => state, refresh: async () => undefined, pollHost: async () => undefined, setActionError() {}, setActionInfo() {},
    onState: () => ({ dispose() {} }), onLive: () => ({ dispose() {} }), liveHook: false,
  };
  const reads: string[][] = [];
  const backend = {
    pane: async (args: string[]) => {
      if (args[0] === "--conversation" && !args.includes("--wait")) reads.push(args);
      return args.includes("--wait") ? { ok: true, unchanged: true } : { ok: true, items: [], more: false, stamp: "s1" };
    },
  };
  const noWindow = { emptyChat: { folders: [] }, onDidChangeEmptyChat: () => ({ dispose() {} }) };
  const surfaces = new ChatSurfaces(vscode.Uri.file("/ext") as never, host, noWindow);
  const panes = new ChatPanes(host, backend as never, dash as never, surfaces, { canMoveToClaudeCode: () => false } as never,
                              { find: async () => undefined } as never, new VsCodeEditor(host));
  // (the core's chatTab, as session.ts runs it: the chat by its id, in a tab of its own)
  // (moved: a chat Claude moved to a new id since its tab named it, as the status's moved map follows it)
  const asked: SessionCall[] = [];
  const moved = new Map<string, string>();
  const editor = chatEditor(surfaces, async (call) => {
    asked.push(call);
    if (call.call !== "chatTab") return;
    const row = rows.find((s) => s.chatId === (moved.get(call.id) ?? call.id));
    if (row) panes.openInTab(chatRefOf(row), `${call.host}|${call.id}`);
  });
  setVersion("1.110.0");
  const side = surfaces.sideBar();
  const provider = recorded.customEditors.get(CHAT_EDITOR) as EditorProvider;
  const settle = () => new Promise((r) => setTimeout(r, 10));
  // (what VS Code does with a drop: the resource's document, and a tab of the editor's for it)
  const drop = async (resource: string | null) => {
    const document = provider.openCustomDocument({ scheme: "talpychat", path: resource!.slice("talpychat:".length) });
    const panel = vscode.window.createWebviewPanel(CHAT_EDITOR, "", vscode.ViewColumn.Active, {}) as unknown as StubPanel;
    await provider.resolveCustomEditor(document, panel);
    return panel;
  };
  try {
    assert.ok(provider, "its custom editor is registered");
    // a chat not open: its Talpy Chat in the tab made for it, no other tab
    const before = recorded.panels.length;
    const first = await drop(chatResource("", rows[0].chatId!));
    assert.deepEqual(asked, [{ call: "chatTab", host: "", id: rows[0].chatId }]);
    assert.equal(recorded.panels.length, before + 1, "the dropped tab only");
    assert.equal(first.disposed, false);
    assert.equal(first.title, rows[0].name);
    assert.match(first.webview.html, /chat\.js/);
    assert.equal(first.webview.options.enableScripts, true);
    first.receive({ type: "ready" });
    await settle();
    const read = reads.length;

    // dropped again, elsewhere (another group): it moves to the new tab, the same pane; the old tab closes
    const second = await drop(chatResource("", rows[0].chatId!));
    assert.deepEqual([first.disposed, second.disposed, second.title], [true, false, rows[0].name]);
    second.receive({ type: "ready" });
    await settle();
    assert.equal(reads.length, read, "the same pane: nothing read again");

    // a chat in the side bar's view: moved to the dropped tab, the view's empty page
    const view = { visible: true, webview: { options: {}, html: "", cspSource: "", asWebviewUri: (u: unknown) => u, postMessage: async () => true,
                                             onDidReceiveMessage: () => ({ dispose() {} }) },
                   onDidChangeVisibility: () => ({ dispose() {} }), onDidDispose: () => ({ dispose() {} }), show() {} };
    (recorded.viewProviders.get("talpyDen.chatView") as { resolveWebviewView(v: unknown): void }).resolveWebviewView(view);
    panes.openInSideBar(chatRefOf(rows[1]));
    assert.match(view.webview.html, /chat\.js/);
    const third = await drop(chatResource("", rows[1].chatId!));
    assert.equal(third.title, rows[1].name);
    assert.match(third.webview.html, /chat\.js/);
    assert.match(view.webview.html, /No chat here yet/);

    // a tab that names the chat by the id it had before (brought back as the window reloads, Claude having moved it to a
    // new one since): it opens in that tab, no other made
    third.dispose(); // (its chat closed: open nowhere now)
    await settle();
    const old = "d0000000-0000-4000-8000-0000000000aa";
    moved.set(old, rows[1].chatId!);
    const panels = recorded.panels.length;
    const fourth = await drop(chatResource("", old));
    assert.deepEqual([recorded.panels.length, fourth.disposed, fourth.title], [panels + 1, false, rows[1].name], "the dropped tab only, and it stays");
    assert.match(fourth.webview.html, /chat\.js/);
    // ... and dropped again by that old id while open: it moves to the new tab
    const fifth = await drop(chatResource("", old));
    assert.deepEqual([fourth.disposed, fifth.disposed, fifth.title], [true, false, rows[1].name]);

    // a chat the core opens nothing for, and what names no chat: their tabs close
    const none = await drop(chatResource("", "c0000000-0000-4000-8000-000000000009"));
    assert.equal(none.disposed, true);
    const bad = await drop("talpychat:/a/b/c.talpychat");
    assert.equal(bad.disposed, true);
    assert.equal(asked.length, 6, "nothing asked for what names no chat");
  } finally {
    setVersion("1.90.0");
    editor.dispose();
    side.dispose();
    panes.dispose();
  }
});
