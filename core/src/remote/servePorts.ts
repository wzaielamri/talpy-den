// The window's side of its ports across the connection (the wire: methods.ts; the core's side: remotePorts.ts). It
// answers the core's requests with the window's own ports (VS Code: Terminals, VsCodeEditor, ChatSurfaces,
// ViewHost, VsCodeWindow), does what the core's events say, and tells the core what changes in the window, so
// remotePorts' mirror of it stays current.
//
// Order at connect, as serveHost's: servePorts is built first and answers requests at once, but holds
// its events till start(). The window sends its hello with snapshot()'s part (the editor's Claude Code members,
// whether a chat waits for its place, the pages open) and calls start() on the welcome. What changed between the
// snapshot and the welcome is sent after the hello, in order; what was held before the snapshot is in it already.
//
// What it does:
// - Terminals: each one handed over gets an id (the same terminal, the same id). One that closes is forgotten and
//   the core told (terminal.closed); a show or text for an id it no longer holds does nothing.
// - The editor: editor.changed whenever Claude Code's panel may have come or gone (onDidChangeClaudePanel), and
//   when the panel's folder changed with its setting (claudeCode.environmentVariables, through the host).
// - Chats: a surface the core opens (in a tab of its own when asked) is told as it is right after (surface.view), then
//   each view change (a move to the window's other place, surface.move, too), what its page says, and its close. chats.state whenever openLater would answer otherwise or the place a chat opens in
//   changed (made, shown or hidden: a chat that opens there then starts as it is); what waits for the place is
//   told ready once it's made (chats.state first). Before a conversation is posted, each of its pictures' addresses
//   (and a video's, as it's unfolded: the fields the core fills with resourceUri) becomes the surface's own address of
//   that file when it's one in the pictures folder (as the window's environment places it), else "": so a page never
//   loads any other of this computer's files. The rest of what's posted is the chat's own text, as it is. A picture the page pasted
//   that's too big to send is answered here, as the backend answers one too big to save.
// - Pages: those open now are in the snapshot, each one that opens after is told (page.open), then what it says,
//   its visibility and its close.
// - closeSurfaces(): the chats' surfaces this connection opened, closed (the core was lost). They stay
//   open otherwise, also once the connection closes or this is disposed.
// Nothing here is logged: what crosses carries chat text and paths.

import * as path from "node:path";
import { picturesDir, videosDir } from "../chatPanes";
import type { Disposable } from "../events";
import type { HostServices } from "../host";
import type { PaneSurface, TerminalHandle, ViewPage } from "../ports";
import type { Connection } from "../protocol/connection";
import type { WindowHello } from "../protocol/hello";
import type { SessionPorts } from "../session";
import type { PaneHostMessage, PaneMessage } from "../shared/pane";
import { type CoreEvents, handle, hear, RESOURCE, tellCore, type WindowEvents, type WireChats, type WireEditor, type WirePage } from "./methods";

export interface ServedPorts extends Disposable {
  snapshot(): Pick<WindowHello, "editor" | "chats" | "pages">; // the hello's part, as the ports are now
  start(): void; // send what changed since the snapshot (held until now), then each change as it comes
  closeSurfaces(): void; // the chat surfaces this connection opened, closed
}

// unsent: what to do when the event can't be sent (its frame can't be made: over MAX_FRAME), the connection open
type Send = <M extends keyof CoreEvents>(m: M, p: CoreEvents[M], unsent?: () => void) => void;

// The setting the editor's localPanelConfigDir follows (VS Code's claudePanel.ts: its CLAUDE_CONFIG_DIR)
const PANEL_SETTING = "claudeCode.environmentVariables";

// What the backend answers a picture too big to save (jump.py save_image, past IMAGE_MAX: 20 MiB), as the page is
// told it (ChatPanes' "picture" answer)
export const PICTURE_TOO_BIG = "That picture is too big (over 20 MB)";

// host: the window's (its environment places the pictures folder; its settings, the panel's folder)
export function servePorts(conn: Connection, ports: SessionPorts, host: HostServices): ServedPorts {
  let started = false;
  let disposed = false;
  let held: (() => void)[] = [];
  const send: Send = (m, p, unsent) => {
    if (disposed) return;
    const go = () => {
      if (!tellCore(conn, m, p) && !conn.closed) unsent?.();
    };
    if (started) go();
    else held.push(go);
  };
  const pictures = [picturesDir(host.environment.variables), videosDir(host.environment.variables)]; // (and the videos a page plays)

  // ---- terminals: by id, both ways
  const terminals = new Map<number, TerminalHandle>();
  const terminalIds = new Map<TerminalHandle, number>();
  let nextTerminal = 1;
  const idOf = (terminal: TerminalHandle): number => {
    let id = terminalIds.get(terminal);
    if (id === undefined) {
      id = nextTerminal++;
      terminalIds.set(terminal, id);
      terminals.set(id, terminal);
    }
    return id;
  };

  // ---- the editor's Claude Code members, as last told
  const editorNow = (): WireEditor => ({
    claudeCodeInstalled: ports.editor.claudeCodeInstalled(),
    localPanelConfigDir: ports.editor.localPanelConfigDir(),
    localPanelProfileKey: ports.editor.localPanelProfileKey(),
  });
  let toldEditor = editorNow();
  // (always: the panel may have come or gone with nothing here changed, and the core checks it again)
  const tellEditor = (always: boolean) => {
    const now = editorNow();
    if (!always && Object.entries(now).every(([k, v]) => toldEditor[k as keyof WireEditor] === v)) return;
    toldEditor = now;
    send("editor.changed", now);
  };

  // ---- chats: the surfaces this connection opened, by the core's id
  interface Served { surface: PaneSurface; subscriptions: Disposable[] }
  const surfaces = new Map<number, Served>();
  const forget = (id: number) => {
    const served = surfaces.get(id);
    surfaces.delete(id);
    for (const s of served?.subscriptions.splice(0) ?? []) s.dispose();
  };
  const chatsNow = (): WireChats => {
    const { sideBar, sideShown, sideMade, sideCan } = ports.chats.place;
    return { openLater: ports.chats.opensLater, sideBar, sideShown, sideMade, sideCan: sideCan === true };
  };
  let toldChats = chatsNow();
  const tellChats = () => {
    const now = chatsNow();
    if (Object.entries(now).every(([k, v]) => toldChats[k as keyof WireChats] === v)) return;
    toldChats = now;
    send("chats.state", now);
  };
  // A page's message the core can't be sent: a picture it pasted (base64, as large as the page took it) gets the
  // answer the backend gives one too big to save, so the page doesn't wait for it; anything else is dropped (logged)
  const unreceived = (id: number, message: PaneMessage) => {
    const surface = surfaces.get(id)?.surface; // (still open)
    if (surface && message?.type === "picture" && typeof message.id === "string")
      surface.post({ type: "picture", id: message.id, path: "", error: PICTURE_TOO_BIG });
  };
  const openSurface = ({ id, key, title, page, where, dropped }: WindowEvents["chats.open"]) => {
    if (surfaces.has(id)) return;
    let surface: PaneSurface;
    try {
      surface = ports.chats.open(key, title, page, where === "tab" || where === "sideBar" ? where : undefined, typeof dropped === "string" ? dropped : undefined);
    } catch (err) {
      send("surface.closed", { id }); // (it didn't open: the core's is closed, not left open with nothing behind it)
      throw err;
    }
    const served: Served = { surface, subscriptions: [] };
    surfaces.set(id, served);
    const view = () => send("surface.view", { id, visible: surface.visible, active: surface.active, ...(surface.inSideBar ? { side: true } : {}) });
    served.subscriptions.push(
      surface.onDidReceive((message) => send("surface.receive", { id, message }, () => unreceived(id, message))),
      surface.onDidChangeView(view),
      surface.onDidDispose(() => {
        if (surfaces.get(id) !== served) return; // (the core's dispose, or closeSurfaces: forgotten already)
        forget(id);
        send("surface.closed", { id });
      }),
    );
    view(); // (the core took it as shown and in front)
  };

  // ---- pages, by the window's id
  const pages = new Map<string, { page: ViewPage; subscriptions: Disposable[] }>();
  const wire = (page: ViewPage): WirePage => ({ id: page.id, editorTab: page.editorTab, ...(page.agents ? { agents: true as const } : {}), visible: page.visible, ready: page.ready });
  const servePage = (page: ViewPage): boolean => {
    if (pages.has(page.id)) return false;
    const served = { page, subscriptions: [] as Disposable[] };
    pages.set(page.id, served);
    served.subscriptions.push(
      page.onDidReceive((message) => send("page.receive", { id: page.id, message })),
      page.onDidChangeVisible((visible) => send("page.visible", { id: page.id, visible })),
      page.onDidClose(() => {
        if (pages.get(page.id) !== served) return;
        pages.delete(page.id);
        for (const s of served.subscriptions.splice(0)) s.dispose();
        send("page.close", { id: page.id });
      }),
    );
    return true;
  };
  for (const page of ports.pages.pages) servePage(page);

  const subscriptions: Disposable[] = [
    // Terminals
    handle(conn, "terminals.find", async ({ ancestors, onWindowHost }) => {
      const terminal = await ports.terminals.find(new Set(ancestors), onWindowHost);
      return terminal ? idOf(terminal) : null;
    }),
    handle(conn, "terminals.run", async ({ key, name, command, place, opts }) => idOf(await ports.terminals.run(key, name, command, place, opts))),
    hear(conn, "terminal.show", ({ handle: id }) => terminals.get(id)?.show()),
    hear(conn, "terminal.sendText", ({ handle: id, text, addNewLine }) => terminals.get(id)?.sendText(text, addNewLine)),
    ports.terminals.onDidClose((terminal) => {
      const id = terminalIds.get(terminal);
      if (id === undefined) return;
      terminalIds.delete(terminal);
      terminals.delete(id);
      send("terminal.closed", { handle: id });
    }),

    // The editor
    handle(conn, "editor.openComparison", ({ comparison }) => ports.editor.openComparison(comparison)),
    handle(conn, "editor.showDoc", ({ path: file, options }) => ports.editor.showDoc(file, options)),
    handle(conn, "editor.editFile", ({ path: file, options }) => ports.editor.editFile(file, options)),
    handle(conn, "editor.saveEdits", ({ path: file }) => ports.editor.saveEdits(file)),
    handle(conn, "editor.planComments", ({ path: file }) => ports.editor.planComments(file)),
    handle(conn, "editor.claudePanelAvailable", () => ports.editor.claudePanelAvailable()),
    handle(conn, "editor.openPanelChat", ({ prompt }) => ports.editor.openPanelChat(prompt)),
    hear(conn, "editor.clearPlanComments", ({ path: file }) => ports.editor.clearPlanComments(file)),
    ports.editor.onDidChangeClaudePanel(() => tellEditor(true)),
    host.settings.watchOther([PANEL_SETTING])(() => tellEditor(false)),

    // Chats
    hear(conn, "chats.open", openSurface),
    hear(conn, "chats.openLater", ({ id, where }) => {
      const ready = () => {
        tellChats(); // (made: the core's openLater answers false before what waited goes on)
        send("chats.ready", { id });
      };
      if (!ports.chats.openLater(ready, where === "tab" || where === "sideBar" ? where : undefined)) ready();
    }),
    ports.chats.onDidChangePlace(tellChats),
    hear(conn, "surface.post", ({ id, message }) => {
      const served = surfaces.get(id);
      if (served) served.surface.post(withPictures(message, (file) => addressOf(file, pictures, served.surface)));
    }),
    hear(conn, "surface.reveal", ({ id }) => surfaces.get(id)?.surface.reveal()),
    // (the window's place for it: its view as it is then is told, surface.view)
    hear(conn, "surface.move", ({ id, where, dropped }) => {
      if (where === "tab" || where === "sideBar") surfaces.get(id)?.surface.moveTo?.(where, typeof dropped === "string" ? dropped : undefined);
    }),
    hear(conn, "surface.rekeyed", ({ id, key }) => surfaces.get(id)?.surface.rekeyed?.(key)),
    hear(conn, "surface.title", ({ id, title }) => {
      const served = surfaces.get(id);
      if (served) served.surface.title = title;
    }),
    hear(conn, "surface.dispose", ({ id }) => {
      const served = surfaces.get(id);
      if (!served) return;
      forget(id); // (first: its close isn't told back)
      served.surface.dispose();
    }),

    // Pages
    ports.pages.onDidOpen((page) => {
      if (servePage(page)) send("page.open", wire(page));
    }),
    hear(conn, "page.post", ({ id, message }) => pages.get(id)?.page.post(message)),

    // The window
    hear(conn, "window.show", ({ view }) => ports.window.show(view)),
    hear(conn, "window.setUpUsageBars", () => ports.window.setUpUsageBars()),
  ];

  return {
    snapshot() {
      if (!started) held = []; // (what was held is in the snapshot already)
      toldEditor = editorNow();
      toldChats = chatsNow();
      return { editor: { ...toldEditor }, chats: { ...toldChats }, pages: [...pages.values()].map(({ page }) => wire(page)) };
    },
    start() {
      if (started) return;
      started = true;
      for (const f of held.splice(0)) f();
    },
    closeSurfaces() {
      for (const [id, served] of [...surfaces]) {
        served.surface.dispose(); // (its close is told, while the connection lasts)
        forget(id);
      }
    },
    dispose() {
      disposed = true;
      for (const s of subscriptions.splice(0)) s.dispose();
      for (const served of surfaces.values()) for (const s of served.subscriptions.splice(0)) s.dispose();
      for (const served of pages.values()) for (const s of served.subscriptions.splice(0)) s.dispose();
      pages.clear();
      terminals.clear();
      terminalIds.clear();
      held = [];
    },
  };
}

// The address a page loads a picture at, from the address the core gave it (RESOURCE and the file's path): the
// surface's own, for a file in the pictures folder, or in the one of the videos it plays; anything else, none ("")
function addressOf(src: unknown, folders: readonly string[], surface: PaneSurface): string {
  if (typeof src !== "string" || !src.startsWith(RESOURCE)) return "";
  const file = src.slice(RESOURCE.length);
  if (!path.isAbsolute(file)) return "";
  const resolved = path.resolve(file);
  return folders.some((f) => resolved.startsWith(f + path.sep)) ? surface.resourceUri(resolved) : "";
}

// message with its pictures' addresses made the window's: the fields the core fills with resourceUri (a conversation's
// items' thumbs, each one's src: Pane.show; and a video's, unfolded, where a picture's is a data: URL). The rest is
// the chat's own (your messages, Claude's text, a tool's output), left as it is, also where it starts with RESOURCE
// (inert: no page loads that)
function withPictures(message: PaneHostMessage, address: (src: unknown) => string): PaneHostMessage {
  if (message.type === "made" && message.src !== undefined && !/^data:/.test(message.src)) return { ...message, src: address(message.src) };
  if (message.type !== "conversation" || !Array.isArray(message.answer?.items)) return message;
  const { items } = message.answer;
  if (!items.some((item) => Array.isArray(item?.thumbs))) return message;
  const shown = items.map((item) => !Array.isArray(item?.thumbs) ? item
    : { ...item, thumbs: item.thumbs.map((thumb) => ({ ...thumb, src: address(thumb?.src) })) });
  return { ...message, answer: { ...message.answer, items: shown } };
}
