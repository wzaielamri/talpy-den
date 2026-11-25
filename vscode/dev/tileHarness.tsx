// The app's chat area with its tiles (webview/area/ChatArea.tsx: its tiles, their frames and cards, tiles.ts's
// messages) on a page of its own, for the app's test/area.test.ts (and to look at: dev/tileHarness.html, bundle first
// with node esbuild.mjs --harness). The page is the dashboard's window's as the app makes it (tileHarness.html: the
// shell "app", the chat area alone), with made-up messages where the app's would come: the layout (areaTold), the
// newest state (the demo's: this computer's chats and the SSH host build-server's), a tile's chat opened (tileOpen) and
// what its pane says (its chat, its conversation). What the page posts is kept in window.tiles.posted: to the app's
// AppTiles (a tile's view's messages, which tiles it shows) and to the core (openPane). A picture a tile's view posts is
// answered as the core does, its path on the chat's machine.

import "../webview/styles.css";
import { render } from "preact";
import type { AreaNode, AreaState, TilePageMessage } from "../../core/src/shared/area";
import { tileKey } from "../../core/src/shared/area";
import type { ChatMenuFacts } from "../../core/src/shared/chatMenu";
import { demoState } from "../../core/src/shared/demo";
import { chatRefOf } from "../../core/src/shared/model";
import type { Conversation, PaneChat, PaneHostMessage, PaneItem } from "../../core/src/shared/pane";
import type { ChatRef, ViewState, WebviewMessage } from "../../core/src/shared/types";
import { areaTold, gotNewestState } from "../webview/area/areaStore";
import { ChatArea } from "../webview/area/ChatArea";
import { followTiles, gotTileMessage, tilesOnState, tilesTalkTo } from "../webview/area/tiles";

type Posted = { to: "tiles"; m: TilePageMessage } | { to: "core"; m: WebviewMessage };

const NOW = Date.now();
const state = demoState(NOW);
// (the demo's chat on the SSH host build-server: its row, as a tile keeps it)
const hostSession = state.hosts.find((h) => h.name === "build-server")!.result!.groups[0].sessions.find((s) => s.sessionId === "demo-4")!;
const HOST_CHAT: ChatRef = chatRefOf(hostSession, "build-server");
// (and this computer's finished one, a chat Hide can take off the list)
const doneSession = state.status!.groups.flatMap((g) => g.sessions).find((s) => s.state === "done")!;
const DONE_CHAT: ChatRef = chatRefOf(doneSession);

const facts = (ref: ChatRef, patch: Partial<ChatMenuFacts> = {}): ChatMenuFacts => ({
  ref, fresh: false, color: null, notify: true, starred: false, keep: "none", kept: null, goOnAt: null, place: "", rename: false, share: false,
  moveAccount: false, moveToClaudeCode: false, remote: null, remoteCan: false, stop: null, working: false, hide: false, remove: false, ...patch,
});

// A tile's chat as its pane says it (core/src/chatPanes.ts pushChat), patched
function paneChat(ref: ChatRef, patch: Partial<PaneChat> = {}, menu: Partial<ChatMenuFacts> = {}): PaneChat {
  return {
    host: ref.host ?? "", chatId: ref.chatId || ref.sessionId, sessionId: ref.sessionId, profileDir: ref.profileDir, name: ref.name, cwd: "/srv/ranking",
    state: "idle", reason: "", stateText: "Idle · 2m", stateShort: "Idle", route: "tmux", busy: false, atWork: false, bgStop: false, activity: "",
    permission: null, changes: 0, reviewPending: false, reviewed: true, review: null, queued: null, canMove: false, where: "tmux", terminalApp: "",
    attached: null, profile: "team", shared: null, mode: "", plan: null, agents: null, tasks: null, fresh: null, starting: false,
    watchTrouble: "", menu: facts(ref, menu), ...patch,
  } as PaneChat;
}

// Its conversation: a prompt and Claude's reply (with turnEnd: how the turn ended, what Claude asked)
function conversation(turnEnd: Partial<Conversation> = {}): Conversation {
  const items: PaneItem[] = [
    { kind: "you", key: "u1", text: "Train it on last week's data and tell me the holdout score.", at: NOW - 600_000 },
    { kind: "claude", key: "m1", text: "Training is done.\n\nThe holdout score is **0.912**, up from 0.897.\n\n- precision 0.93\n- recall 0.89\n\nShall I commit the new weights?", at: NOW - 120_000 },
  ];
  return { ok: true, items, stamp: "s1", more: false, ...turnEnd } as Conversation;
}

const posted: Posted[] = [];
tilesTalkTo(
  (m) => {
    posted.push({ to: "tiles", m });
    // (a picture its view sends: kept on the chat's machine, its path told back, as the core does)
    if (m.type === "tile" && m.m.type === "picture") {
      const id = (m.m as { id: string }).id;
      setTimeout(() => gotTileMessage({ type: "tile", key: m.key, m: { type: "picture", id, path: "/home/alice/.cache/talpy-den/pictures/pasted-1.png" } as PaneHostMessage }), 30);
    }
  },
  (m) => posted.push({ to: "core", m }),
);

const tileOf = (ref: ChatRef, card: boolean): AreaNode => ({ tile: { key: tileKey(ref), chat: ref, card } });

const api = {
  posted,
  HOST_CHAT,
  DONE_CHAT,
  // The area with these tiles (side by side), in a theme; its newest state the demo's (or none listed)
  start(o: { tiles: { chat: ChatRef; card: boolean }[]; theme?: "dark" | "light"; listed?: boolean }) {
    const theme = o.theme ?? "dark";
    document.documentElement.dataset.theme = theme;
    document.body.className = `vscode-${theme}`;
    const root: AreaNode | null = o.tiles.length === 0 ? null : o.tiles.length === 1 ? tileOf(o.tiles[0].chat, o.tiles[0].card)
      : { split: "row", sizes: o.tiles.map((_, i, all) => (i < all.length - 1 ? 1 / all.length : 1 - (all.length - 1) / all.length)), children: o.tiles.map((t) => tileOf(t.chat, t.card)) };
    const area: AreaState = { v: 1, view: "area", dashWidth: 440, root, maximized: null, active: null };
    areaTold(area);
    gotNewestState(o.listed === false ? { ...state, status: { ...state.status!, groups: [] }, hosts: state.hosts.map((h) => ({ ...h, result: h.result ? { ...h.result, groups: [] } : null })) } : state);
    render(<ChatArea onDashWidth={() => undefined} onSwitch={() => undefined} />, document.getElementById("area")!);
    followTiles();
  },
  // A tile's chat opened (its view drawn), and what its pane says first
  open(ref: ChatRef, chat: Partial<PaneChat> = {}, menu: Partial<ChatMenuFacts> = {}, turnEnd: Partial<Conversation> = {}) {
    const key = tileKey(ref);
    gotTileMessage({ type: "tileOpen", key, title: ref.name, page: { tab: "chat", local: false, shell: "app", tile: true } as never });
    api.chat(ref, chat, menu);
    gotTileMessage({ type: "tile", key, m: { type: "conversation", answer: conversation(turnEnd) } as PaneHostMessage });
  },
  // What its pane says of the chat now
  chat(ref: ChatRef, chat: Partial<PaneChat> = {}, menu: Partial<ChatMenuFacts> = {}) {
    gotTileMessage({ type: "tile", key: tileKey(ref), m: { type: "chat", chat: paneChat(ref, chat, menu) } });
  },
  // The newest state once Hide took a finished chat off its account's list, as the backend makes it
  // (talpy_den.py: the row dropped as hidden, then recent_chats lists the chats no row shows: it's a recent line)
  hide(ref: ChatRef) {
    const groups = state.status!.groups.map((g) => {
      const s = g.sessions.find((x) => (x.chatId || x.sessionId) === (ref.chatId || ref.sessionId));
      if (!s) return g;
      const line = { key: `${s.profileDir}/${s.sessionId}/recent`, sessionId: s.sessionId, name: s.name, cwd: s.cwd, cwdShort: s.cwdShort ?? s.cwd,
                     lastActive: NOW - 2 * 3_600_000, profile: s.profile ?? "", profileDir: s.profileDir, shared: false };
      return { ...g, sessions: g.sessions.filter((x) => x !== s), recent: [line, ...(g.recent ?? [])] };
    });
    gotNewestState({ ...state, status: { ...state.status!, groups } } as ViewState);
    tilesOnState();
  },
  // The newest state without the SSH host build-server (taken off the list)
  hostGone() {
    gotNewestState({ ...state, hosts: state.hosts.filter((h) => h.name !== "build-server") } as ViewState);
    tilesOnState();
  },
};
(window as unknown as { tiles: typeof api }).tiles = api;
