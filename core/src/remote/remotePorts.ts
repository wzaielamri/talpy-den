// The core's side of a window's ports (ports.ts) across the connection (the wire: methods.ts; the window's side:
// servePorts.ts): the SessionPorts a session in the core is given for a window. What a session reads at once (the
// editor's Claude Code members, whether a chat waits for its place, the pages open and how they are, a surface's
// visible and active) comes from a mirror of the window: its hello, kept current by its events. What it asks (a
// terminal, a file opened, the plan's comments) is a request the window answers. What it tells (a terminal's
// text, a post to a page or a chat, the window's view) is an event.
//
// Rules (ports.ts's contract, as the window's own ports keep it in-process):
// - Identity: a terminal, a chat's surface and a page cross as ids. The same terminal found again is the same
//   handle; one the window says closed is told (onDidClose), and its handle sends nothing more.
// - Chats: open() returns at once a surface as the window's starts where it opens (the mirror: chats.state's
//   place): in a tab of its own, visible and active (as a new VS Code panel is); in the side bar's view, as that is
//   now (hidden while the side bar is) and not in front. So a surface the core opens never says it's shown before
//   the window shows it. The window's surface.view, right after, says how it really is. openLater() reads the
//   mirror (chats.state): true, run waits for chats.ready (one at a time, the last asked: as VS Code's, a later
//   one drops it); run asks openLater again (ChatPanes.open does) and gets false, the window having just said the
//   place is made.
//   resourceUri(path) is RESOURCE + path, which only the window can turn into an address its page loads
//   (servePorts.ts: a conversation's pictures, only for a file in the pictures folder).
// - Pages: the hello's pages are open from the start (a page shown before the session began is adopted, with
//   ready as it was); page.open adds one. A "ready" message from a page makes it ready, as the window's host does.
// - The connection closed: the chats' surfaces and the pages close (onDidDispose, onDidClose), what waited for a
//   chat's place is dropped, claudePanelAvailable resolves false, and any other request rejects with the
//   connection's Error("closed: <reason>"). Terminals stay open: they're the window's.
// - Nothing here logs: what crosses carries chat text and paths.

import { type Disposable, Emitter, type Event } from "../events";
import type {
  ChatPage, ChatPlace, ChatWhere, EditorPort, PaneSurface, PaneSurfaces, Place, PlanComment, TerminalHandle, TerminalPort, ViewPage, ViewSurfaces,
  WindowPort,
} from "../ports";
import type { Comparison } from "../comparisons";
import type { Connection } from "../protocol/connection";
import type { WindowHello } from "../protocol/hello";
import type { SessionPorts } from "../session";
import type { PaneHostMessage, PaneMessage } from "../shared/pane";
import type { HostMessage } from "../shared/types";
import { call, hearCore, RESOURCE, tell, type WireChats, type WireEditor, type WirePage } from "./methods";

export function remotePorts(conn: Connection, hello: Pick<WindowHello, "editor" | "chats" | "pages">): SessionPorts & Disposable {
  const terminals = new RemoteTerminals(conn);
  const editor = new RemoteEditor(conn, hello.editor);
  const chats = new RemoteSurfaces(conn, hello.chats);
  const pages = new RemotePages(conn, hello.pages ?? []);
  const window: WindowPort = {
    show: (view) => tell(conn, "window.show", { view }),
    setUpUsageBars: () => tell(conn, "window.setUpUsageBars", {}),
  };
  const lost = conn.onClose(() => {
    chats.lost();
    pages.lost();
  });
  return {
    terminals,
    editor,
    chats,
    pages,
    window,
    dispose() {
      lost.dispose();
      for (const part of [terminals, editor, chats, pages]) part.dispose();
    },
  };
}

// ---------------------------------------------------------------- terminals

class RemoteTerminals implements TerminalPort, Disposable {
  private readonly handles = new Map<number, RemoteTerminal>(); // (the window's ids)
  private readonly closes = new Emitter<TerminalHandle>();
  private readonly subscriptions: Disposable[];
  readonly onDidClose: Event<TerminalHandle> = this.closes.event;

  constructor(private readonly conn: Connection) {
    this.subscriptions = [
      hearCore(conn, "terminal.closed", ({ handle }) => {
        const terminal = this.handles.get(handle);
        if (!terminal) return;
        this.handles.delete(handle);
        terminal.closed = true;
        this.closes.fire(terminal);
      }),
    ];
  }

  async find(ancestors: Set<number>, onWindowHost: boolean): Promise<TerminalHandle | undefined> {
    const id = await call(this.conn, "terminals.find", { ancestors: [...ancestors], onWindowHost });
    return typeof id === "number" ? this.handleOf(id) : undefined;
  }

  async run(key: string, name: string, command: string, place: Place,
            opts?: { private?: boolean; chatOn?: string; chatOnCheckedAt?: number; agent?: string }): Promise<TerminalHandle> {
    return this.handleOf(await call(this.conn, "terminals.run", { key, name, command, place, opts }));
  }

  dispose(): void {
    for (const s of this.subscriptions.splice(0)) s.dispose();
    this.handles.clear();
    this.closes.dispose();
  }

  // (the same terminal, the same handle)
  private handleOf(id: number): RemoteTerminal {
    let terminal = this.handles.get(id);
    if (!terminal) {
      terminal = new RemoteTerminal(id, this.conn);
      this.handles.set(id, terminal);
    }
    return terminal;
  }
}

class RemoteTerminal implements TerminalHandle {
  closed = false; // (the window said so: nothing more goes to it)

  constructor(private readonly id: number, private readonly conn: Connection) {}

  show(): void {
    if (!this.closed) tell(this.conn, "terminal.show", { handle: this.id });
  }

  sendText(text: string, addNewLine: boolean): void {
    if (!this.closed) tell(this.conn, "terminal.sendText", { handle: this.id, text, addNewLine });
  }
}

// ---------------------------------------------------------------- the window's own UI

class RemoteEditor implements EditorPort, Disposable {
  private told: WireEditor;
  private readonly panelChanged = new Emitter<void>();
  private readonly subscriptions: Disposable[];
  readonly onDidChangeClaudePanel: Event<void> = this.panelChanged.event;

  constructor(private readonly conn: Connection, editor: WireEditor) {
    this.told = { ...editor };
    this.subscriptions = [
      hearCore(conn, "editor.changed", (now) => {
        this.told = { ...now };
        this.panelChanged.fire(undefined);
      }),
    ];
  }

  dispose(): void {
    for (const s of this.subscriptions.splice(0)) s.dispose();
    this.panelChanged.dispose();
  }

  openComparison(comparison: Comparison): Promise<string> {
    return call(this.conn, "editor.openComparison", { comparison });
  }

  showDoc(path: string, options?: { onWindowHost?: boolean }): Promise<string> {
    return call(this.conn, "editor.showDoc", { path, options });
  }

  async editFile(path: string, options?: { onWindowHost?: boolean; unsaved?: boolean }): Promise<void> {
    await call(this.conn, "editor.editFile", { path, options });
  }

  async saveEdits(path: string): Promise<void> {
    await call(this.conn, "editor.saveEdits", { path });
  }

  async planComments(path: string): Promise<PlanComment[]> {
    const comments = await call(this.conn, "editor.planComments", { path });
    return Array.isArray(comments) ? comments : [];
  }

  clearPlanComments(path: string): void {
    tell(this.conn, "editor.clearPlanComments", { path });
  }

  // (no window to ask: no panel. The dashboard asks it from a timer, with nobody to catch a rejection)
  async claudePanelAvailable(): Promise<boolean> {
    try {
      return (await call(this.conn, "editor.claudePanelAvailable", {})) === true;
    } catch (err) {
      if (this.conn.closed) return false;
      throw err;
    }
  }

  claudeCodeInstalled(): boolean {
    return this.told.claudeCodeInstalled === true;
  }

  localPanelConfigDir(): string {
    return this.told.localPanelConfigDir ?? "";
  }

  localPanelProfileKey(): string {
    return this.told.localPanelProfileKey ?? "";
  }

  async openPanelChat(prompt?: string): Promise<void> {
    await call(this.conn, "editor.openPanelChat", { prompt });
  }
}

// ---------------------------------------------------------------- Talpy Chat's surfaces

class RemoteSurfaces implements PaneSurfaces, Disposable {
  private nextId = 1; // (of surfaces, and of what waits for the place)
  private readonly surfaces = new Map<number, RemoteSurface>();
  private readonly waiting = new Map<number, () => void>();
  private placeMade = false; // (a chats.ready's run is going: the window has just made the place)
  private later: boolean;
  private where: ChatPlace;
  private readonly placeChanged = new Emitter<void>();
  private readonly subscriptions: Disposable[];
  readonly onDidChangePlace: Event<void> = this.placeChanged.event;

  constructor(private readonly conn: Connection, chats: Partial<WireChats> | undefined) {
    this.later = chats?.openLater === true;
    this.where = placeOf(chats);
    this.subscriptions = [
      hearCore(conn, "chats.state", (state) => {
        const where = placeOf(state);
        if ((state.openLater === true) === this.later && where.sideBar === this.where.sideBar && where.sideShown === this.where.sideShown
            && where.sideMade === this.where.sideMade && where.sideCan === this.where.sideCan) return;
        this.later = state.openLater === true;
        this.where = where;
        this.placeChanged.fire(undefined);
      }),
      hearCore(conn, "chats.ready", ({ id }) => {
        const run = this.waiting.get(id);
        if (!run) return;
        this.waiting.delete(id);
        this.placeMade = true;
        try {
          run();
        } finally {
          this.placeMade = false;
        }
      }),
      hearCore(conn, "surface.view", ({ id, visible, active, side }) => this.surfaces.get(id)?.toldView(visible, active, side === true)),
      hearCore(conn, "surface.receive", ({ id, message }) => this.surfaces.get(id)?.toldReceive(message)),
      hearCore(conn, "surface.closed", ({ id }) => this.surfaces.get(id)?.end(false)),
    ];
  }

  get opensLater(): boolean {
    return this.later;
  }

  get place(): ChatPlace {
    return { ...this.where };
  }

  open(key: string, title: string, page: ChatPage, where?: ChatWhere, dropped?: string): PaneSurface {
    const id = this.nextId++;
    // (as the window's starts: a tab shown and in front; the side bar's view as it is, not in front)
    // (the side bar's view not made yet, or a tab asked: the window opens a tab of its own; the side bar asked: there,
    // whatever the default, where the window has it)
    const { sideBar, sideShown, sideMade, sideCan } = this.where;
    const inSide = sideMade && (where === "sideBar" ? sideCan === true : sideBar && where !== "tab");
    const surface = new RemoteSurface(id, title, this.conn, () => this.surfaces.delete(id), inSide ? sideShown : true, !inSide, inSide);
    this.surfaces.set(id, surface); // (before it's told: the window's first answers may come as it is)
    tell(this.conn, "chats.open", { id, key, title, page, ...(where ? { where } : {}), ...(dropped ? { dropped } : {}) });
    return surface;
  }

  // (one waits at a time, the last asked, as VS Code's ChatSurfaces keeps it: the window answers only that one, so
  // those before it are dropped here. where "sideBar": the side bar's view whatever the default, waited for while the
  // window has it and hasn't made it; "tab": nothing waits)
  openLater(run: () => void, where?: ChatWhere): boolean {
    const waits = where === "sideBar" ? this.where.sideCan === true && !this.where.sideMade : where !== "tab" && this.later;
    if (!waits || this.placeMade) return false;
    const id = this.nextId++;
    this.waiting.clear();
    this.waiting.set(id, run);
    tell(this.conn, "chats.openLater", { id, ...(where ? { where } : {}) });
    return true;
  }

  // The window's gone: its surfaces with it, and what waited for its place
  lost(): void {
    this.waiting.clear();
    for (const surface of [...this.surfaces.values()]) surface.end(false);
  }

  dispose(): void {
    for (const s of this.subscriptions.splice(0)) s.dispose();
    this.waiting.clear();
    this.surfaces.clear();
    this.placeChanged.dispose();
  }
}

// The place a chat opens in, as the window said it (a field it didn't say: a tab of its own)
const placeOf = (chats: Partial<ChatPlace> | undefined): ChatPlace =>
  ({ sideBar: chats?.sideBar === true, sideShown: chats?.sideShown === true, sideMade: chats?.sideMade === true,
     ...(chats?.sideCan === true ? { sideCan: true } : {}) });

class RemoteSurface implements PaneSurface {
  private name: string;
  private disposed = false;
  private readonly received = new Emitter<PaneMessage>();
  private readonly viewChanged = new Emitter<void>();
  private readonly gone = new Emitter<void>();
  readonly onDidReceive: Event<PaneMessage> = this.received.event;
  readonly onDidChangeView: Event<void> = this.viewChanged.event;
  readonly onDidDispose: Event<void> = this.gone.event;

  // shown, front, side: as the window's starts where it opens (RemoteSurfaces.open), till the window's surface.view
  constructor(private readonly id: number, title: string, private readonly conn: Connection, private readonly forget: () => void,
              private shown: boolean, private front: boolean, private side: boolean) {
    this.name = title;
  }

  get visible(): boolean {
    return this.shown;
  }
  get inSideBar(): boolean {
    return this.side;
  }
  get active(): boolean {
    return this.front;
  }
  get title(): string {
    return this.name;
  }
  set title(title: string) {
    this.name = title;
    if (!this.disposed) tell(this.conn, "surface.title", { id: this.id, title });
  }

  post(message: PaneHostMessage): void {
    if (!this.disposed) tell(this.conn, "surface.post", { id: this.id, message });
  }

  reveal(): void {
    if (!this.disposed) tell(this.conn, "surface.reveal", { id: this.id });
  }

  // (the window makes the address its page loads, for a file in the pictures folder only)
  resourceUri(path: string): string {
    return `${RESOURCE}${path}`;
  }

  // (the window moves it, and says how it shows then: surface.view)
  moveTo(where: ChatWhere, dropped?: string): void {
    if (!this.disposed) tell(this.conn, "surface.move", { id: this.id, where, ...(dropped ? { dropped } : {}) });
  }

  rekeyed(key: string): void {
    if (!this.disposed) tell(this.conn, "surface.rekeyed", { id: this.id, key });
  }

  dispose(): void {
    this.end(true);
  }

  // What the window tells
  toldView(visible: boolean, active: boolean, side: boolean): void {
    if (this.disposed || (visible === this.shown && active === this.front && side === this.side)) return;
    this.shown = visible === true;
    this.front = active === true;
    this.side = side;
    this.viewChanged.fire(undefined);
  }
  toldReceive(message: PaneMessage): void {
    if (!this.disposed) this.received.fire(message);
  }

  // Closed: by the core (the window's told), or by the window, or with it (onDidDispose, at once, once)
  end(byCore: boolean): void {
    if (this.disposed) return;
    this.disposed = true;
    this.forget();
    if (byCore) tell(this.conn, "surface.dispose", { id: this.id });
    this.gone.fire(undefined);
    for (const e of [this.received, this.viewChanged, this.gone]) e.dispose();
  }
}

// ---------------------------------------------------------------- the dashboard's pages

class RemotePages implements ViewSurfaces, Disposable {
  private readonly open = new Map<string, RemotePage>(); // (in the order they opened)
  private readonly opened = new Emitter<ViewPage>();
  private readonly subscriptions: Disposable[];
  readonly onDidOpen: Event<ViewPage> = this.opened.event;

  constructor(private readonly conn: Connection, pages: readonly WirePage[]) {
    for (const page of pages) this.add(page);
    this.subscriptions = [
      hearCore(conn, "page.open", (page) => {
        if (this.open.has(page.id)) return;
        this.opened.fire(this.add(page));
      }),
      hearCore(conn, "page.receive", ({ id, message }) => this.open.get(id)?.toldReceive(message)),
      hearCore(conn, "page.visible", ({ id, visible }) => this.open.get(id)?.toldVisible(visible)),
      hearCore(conn, "page.close", ({ id }) => this.open.get(id)?.toldClosed()),
    ];
  }

  get pages(): readonly ViewPage[] {
    return [...this.open.values()];
  }

  // The window's gone: its pages with it
  lost(): void {
    for (const page of [...this.open.values()]) page.toldClosed();
  }

  dispose(): void {
    for (const s of this.subscriptions.splice(0)) s.dispose();
    this.open.clear();
    this.opened.dispose();
  }

  private add(page: WirePage): RemotePage {
    const made = new RemotePage(page, this.conn, () => this.open.delete(page.id));
    this.open.set(page.id, made);
    return made;
  }
}

class RemotePage implements ViewPage {
  readonly id: string;
  readonly editorTab: boolean;
  readonly agents: boolean;
  private shown: boolean;
  private isReady: boolean;
  private closed = false;
  private readonly received = new Emitter<unknown>();
  private readonly visibility = new Emitter<boolean>();
  private readonly gone = new Emitter<void>();
  readonly onDidReceive: Event<unknown> = this.received.event;
  readonly onDidChangeVisible: Event<boolean> = this.visibility.event;
  readonly onDidClose: Event<void> = this.gone.event;

  constructor(page: WirePage, private readonly conn: Connection, private readonly forget: () => void) {
    this.id = page.id;
    this.editorTab = page.editorTab === true;
    this.agents = page.agents === true;
    this.shown = page.visible === true;
    this.isReady = page.ready === true;
  }

  get visible(): boolean {
    return this.shown;
  }
  get ready(): boolean {
    return this.isReady;
  }

  post(message: HostMessage): void {
    if (!this.closed) tell(this.conn, "page.post", { id: this.id, message });
  }

  // What the window tells
  toldReceive(message: unknown): void {
    if (this.closed) return;
    if (message && typeof message === "object" && (message as { type?: unknown }).type === "ready") this.isReady = true;
    this.received.fire(message);
  }
  toldVisible(visible: boolean): void {
    if (this.closed) return;
    this.shown = visible === true;
    this.visibility.fire(this.shown);
  }
  toldClosed(): void {
    if (this.closed) return;
    this.closed = true;
    this.shown = false;
    this.forget();
    this.gone.fire(undefined);
    for (const e of [this.received, this.visibility, this.gone]) e.dispose();
  }
}
