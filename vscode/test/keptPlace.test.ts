// Where VS Code's Talpy Chat page was (webview/util/keptPlace.ts): its box, its tab and its place in the conversation,
// in its webview's state. The side bar's view keeps that state from one chat to the next, so a page takes it only when
// it names its own chat; else the place its config brings.

import assert from "node:assert/strict";
import { test } from "node:test";
import type { PageKept, PaneHostMessage } from "../../core/src/shared/pane";
import { keeping } from "../webview/util/keptPlace";

const place = (draft: string): PageKept => ({ draft, tab: "chat", top: null });

// A webview: its state outlives its page, as the side bar's view keeps it
function webview() {
  let state: unknown;
  const posted: unknown[] = [];
  const api = { getState: () => state, setState: (s: unknown) => void (state = JSON.parse(JSON.stringify(s))), postMessage: (m: unknown) => void posted.push(m) };
  // (loading: which one of its surface's this is; the same given again: VS Code loads the same page anew)
  let loads = 0;
  const load = (chat: string, kept?: PageKept, loading = `load-${++loads}`) => {
    let hear: (m: PaneHostMessage) => void = () => undefined;
    const channel = keeping({ post: () => undefined, listen: (fn) => ((hear = fn), () => undefined) }, api, { chat, load: loading, ...(kept ? { kept } : {}) });
    const told = (chatId: string, host = "", profileDir = "") => hear({ type: "chat", chat: { host, profileDir, chatId } } as unknown as PaneHostMessage);
    return { channel, told };
  };
  return { load, posted, state: () => JSON.stringify(state) };
}

test("a chat opened in the side bar after another starts with an empty box, not the other's words", () => {
  const view = webview();
  const a = view.load("|a").channel;
  assert.equal(a.kept, null);
  a.keep!(place("to chat A: delete the staging table"));
  assert.deepEqual(view.posted, [{ type: "keep", place: place("to chat A: delete the staging table") }], "its surface keeps it too");
  assert.equal(view.load("|b").channel.kept, null);
  assert.doesNotMatch(view.state()!, /staging/, "and the other's words are gone from the state");
});

test("a chat moved there from its tab starts with its own words, whatever chat was there", () => {
  const view = webview();
  view.load("|a").channel.keep!(place("A's"));
  const page = view.load("|c", place("C's own words"), "c1").channel;
  assert.deepEqual(page.kept, place("C's own words"));
  // (the same page loaded again, its config as it was: the newer words, from the state)
  page.keep!(place("C's own words, and more"));
  assert.deepEqual(view.load("|c", place("C's own words"), "c1").channel.kept, place("C's own words, and more"));
});

test("a chat moved to a tab and back has what was typed in the tab, or sent there, not what the side bar had before", () => {
  const sideBar = webview();
  sideBar.load("|a").channel.keep!(place("fix the login"));
  const inTab = webview().load("|a", place("fix the login")).channel;
  inTab.keep!(place("fix the login page, and its tests"));
  assert.deepEqual(sideBar.load("|a", place("fix the login page, and its tests")).channel.kept,
                   place("fix the login page, and its tests"));
  assert.deepEqual(sideBar.load("|a", place("")).channel.kept, place(""), "sent in the tab: an empty box");
  // (loaded anew with no place of its surface's, as VS Code starts again: its own state)
  sideBar.load("|a").channel.keep!(place("and the docs"));
  assert.deepEqual(sideBar.load("|a").channel.kept, place("and the docs"));
});

test("a new chat that got its id, and a chat Claude moved to a new one, keep theirs", () => {
  const view = webview();
  const page = view.load("|new-1");
  page.channel.keep!(place("before it started"));
  page.told("a1");
  assert.deepEqual(view.load("|new-1").channel.kept, place("before it started"), "loaded again as it opened");
  assert.deepEqual(view.load("|a1").channel.kept, place("before it started"), "loaded again by its id");
  view.load("|a1").told("a2");
  assert.deepEqual(view.load("|a2").channel.kept, place("before it started"), "moved to a new id");
  // (the same id on another machine, or another agent's, is another chat)
  assert.equal(view.load("box|a2").channel.kept, null);
});

test("a page loaded again, or moved, still says of the words in its box that they may have been sent", () => {
  const view = webview();
  const asked: PageKept = { ...place("Run the tests"), may: { text: "Run the tests", message: "It may have been sent", known: ["m1"] } };
  view.load("|a").channel.keep!(asked);
  assert.deepEqual(view.load("|a").channel.kept, asked, "loaded again");
  assert.deepEqual(webview().load("|a", asked).channel.kept, asked, "in the tab it moved to");
});

test("a state of an earlier version, or none, is no chat's", () => {
  const view = webview();
  view.load("|a");
  for (const state of [{ kept: place("whose?") }, { chats: "|a", kept: place("whose?") }, { chats: ["|a"], kept: { draft: 3 } }, null, 7]) {
    let now: unknown = state;
    const api = { getState: () => now, setState: (s: unknown) => void (now = s), postMessage: () => undefined };
    assert.equal(keeping({ post: () => undefined, listen: () => () => undefined }, api, { chat: "|a" }).kept, null);
  }
});
