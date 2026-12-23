// The ports a host gives the core (ports.ts), as core tests script them: each fake records what it was asked
// and lets a test drive its events (a page that says something, a chat's place made, Claude Code's panel come or
// gone). fakePorts() makes one of each.

import type { Comparison } from "../../src/comparisons";
import { Emitter } from "../../src/events";
import type {
  ChatPage, ChatPlace, ChatWhere, EditorPort, PaneSurface, PaneSurfaces, Place, PlanComment, TerminalHandle, TerminalPort, ViewPage, ViewSurfaces, WindowPort,
  WindowView,
} from "../../src/ports";
import type { SessionPorts } from "../../src/session";
import type { PaneHostMessage, PaneMessage } from "../../src/shared/pane";
import type { HostMessage } from "../../src/shared/types";

// ---------------------------------------------------------------- terminals

// A terminal a chat runs in: whether it was brought up, and what was typed into it
export class FakeTerminal implements TerminalHandle {
  shown = 0;
  sent: { text: string; addNewLine: boolean }[] = [];
  show(): void {
    this.shown++;
  }
  sendText(text: string, addNewLine: boolean): void {
    this.sent.push({ text, addNewLine });
  }
}

// The terminals a click starts, in order (handles: each one's terminal, the same index), and the terminals
// looked for (finds); found: the one a search finds (none by default: no terminal of the window runs the chat);
// close(): one closes (onDidClose), as the user closes it (its handle still records what it's asked, as a raw one
// would: what's asked of it after is the caller's to leave out); refused: why a run opens nothing (the app's desktop
// with no terminal app), which it rejects with once recorded (none: each opens)
export class FakeTerminals implements TerminalPort {
  runs: { key: string; name: string; command: string; place: Place; opts?: { private?: boolean; chatOn?: string; chatOnCheckedAt?: number; agent?: string } }[] = [];
  finds: { ancestors: number[]; onWindowHost: boolean }[] = [];
  handles: FakeTerminal[] = [];
  found: FakeTerminal | undefined;
  refused: string | undefined;
  private closes = new Emitter<TerminalHandle>();
  readonly onDidClose = this.closes.event;

  close(terminal: FakeTerminal): void {
    this.closes.fire(terminal);
  }

  async find(ancestors: Set<number>, onWindowHost: boolean): Promise<TerminalHandle | undefined> {
    this.finds.push({ ancestors: [...ancestors], onWindowHost });
    return this.found;
  }

  async run(key: string, name: string, command: string, place: Place,
            opts?: { private?: boolean; chatOn?: string; chatOnCheckedAt?: number; agent?: string }): Promise<TerminalHandle> {
    this.runs.push({ key, name, command, place, opts });
    if (this.refused !== undefined) throw new Error(this.refused);
    const handle = new FakeTerminal();
    this.handles.push(handle);
    return handle;
  }
}

// ---------------------------------------------------------------- the host's own UI

// What the core asked of the host's own UI (calls: by method, with its arguments, in order), and what each
// answers (answers: no Claude Code, no error, no comments, by default); panelChanged(): Claude Code's panel came
// or went (onDidChangeClaudePanel)
export class FakeEditor implements EditorPort {
  calls: { name: string; args: unknown[] }[] = [];
  answers = {
    comparison: "", // openComparison's error ("": it opened)
    doc: "", // showDoc's
    comments: [] as PlanComment[], // planComments'
    panelAvailable: false, // claudePanelAvailable
    codeInstalled: false, // claudeCodeInstalled
    panelConfigDir: "", // localPanelConfigDir
    panelProfileKey: "", // localPanelProfileKey
  };
  private panel = new Emitter<void>();
  readonly onDidChangeClaudePanel = this.panel.event;

  panelChanged(): void {
    this.panel.fire(undefined);
  }

  private call(name: string, ...args: unknown[]): void {
    this.calls.push({ name, args });
  }

  async openComparison(c: Comparison): Promise<string> {
    this.call("openComparison", c);
    return this.answers.comparison;
  }
  async showDoc(path: string, options?: { onWindowHost?: boolean }): Promise<string> {
    this.call("showDoc", path, options);
    return this.answers.doc;
  }
  async editFile(path: string, options?: { onWindowHost?: boolean }): Promise<void> {
    this.call("editFile", path, options);
  }
  async saveEdits(path: string): Promise<void> {
    this.call("saveEdits", path);
  }
  async planComments(path: string): Promise<PlanComment[]> {
    this.call("planComments", path);
    return this.answers.comments;
  }
  clearPlanComments(path: string): void {
    this.call("clearPlanComments", path);
  }
  async claudePanelAvailable(): Promise<boolean> {
    return this.answers.panelAvailable;
  }
  claudeCodeInstalled(): boolean {
    return this.answers.codeInstalled;
  }
  localPanelConfigDir(): string {
    return this.answers.panelConfigDir;
  }
  localPanelProfileKey(): string {
    return this.answers.panelProfileKey;
  }
  async openPanelChat(prompt?: string): Promise<void> {
    this.call("openPanelChat", prompt);
  }
}

// ---------------------------------------------------------------- Talpy Chat's surfaces

// A chat's surface: what it was posted, how often it was brought to the front (revealed), and a way to say what
// its page says (say) or to close it. Shown or hidden, or brought to the front or not (visible, active, set as a
// test likes), it tells onDidChangeView, as VS Code's panel does
export class FakeSurface implements PaneSurface {
  posts: PaneHostMessage[] = [];
  revealed = 0;
  disposed = false;
  private front = false;
  private received = new Emitter<PaneMessage>();
  private changed = new Emitter<void>();
  private gone = new Emitter<void>();
  readonly onDidReceive = this.received.event;
  readonly onDidChangeView = this.changed.event;
  readonly onDidDispose = this.gone.event;

  moves: ChatWhere[] = []; // (moveTo's, in order: VS Code moves it and loads its page there again)
  droppedOn: (string | undefined)[] = []; // (the dropped tab each open or moveTo named, in order: a tab VS Code made for it)
  side = false; // (in the side bar's view: FakeSurfaces.open, moveTo)
  keys: string[] = []; // (rekeyed's, in order: the chat's new ids)

  // shown: on screen as it opens (a tab: yes; the side bar's view: as that is); where: as open was asked
  constructor(readonly key: string, public title: string, readonly page: ChatPage, private shown = true, readonly where?: ChatWhere) {}

  // (moved: shown there, as VS Code's surface is once moved)
  moveTo(where: ChatWhere, dropped?: string): void {
    if (this.disposed) return;
    this.moves.push(where);
    this.droppedOn.push(dropped);
    this.side = where === "sideBar";
    this.visible = true;
  }
  rekeyed(key: string): void {
    this.keys.push(key);
  }
  get inSideBar(): boolean {
    return !this.disposed && this.side;
  }

  get visible(): boolean {
    return this.shown;
  }
  set visible(on: boolean) {
    this.shown = on;
    this.changed.fire(undefined);
  }
  get active(): boolean {
    return this.front;
  }
  set active(on: boolean) {
    this.front = on;
    this.changed.fire(undefined);
  }

  post(message: PaneHostMessage): void {
    if (!this.disposed) this.posts.push(message);
  }
  reveal(): void {
    this.revealed++;
  }
  resourceUri(path: string): string {
    return `page-resource:${path}`;
  }
  say(message: unknown): void {
    this.received.fire(message as PaneMessage);
  }
  of<T extends PaneHostMessage["type"]>(type: T): Extract<PaneHostMessage, { type: T }>[] {
    return this.posts.filter((m): m is Extract<PaneHostMessage, { type: T }> => m.type === type);
  }
  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.gone.fire(undefined);
  }
}

// Where chats show: each one opened (opened); openLaterNeeded: the place they show in isn't made yet (VS Code:
// Talpy Chat's view in the side bar), so a chat waits until ready() makes it (one at a time, as VS Code's: the
// last to wait). sideBar: chats open in that one place (one at a time: the next takes its place), shown or not
// (sideShown: a chat opened while it's hidden starts hidden, and shows when it does); else each in a tab of its
// own, shown as it opens. A change of any of it is told (onDidChangePlace), before what waited goes on
export class FakeSurfaces implements PaneSurfaces {
  opened: FakeSurface[] = [];
  tilesShown = true; // (false: a tile opens unseen, as the app's does till its page shows it: set visible then)
  private waiting: (() => void) | undefined;
  private later = false;
  private side = false;
  private canSide = false; // (the side bar's view there, the default a tab: sideCan)
  private sideOn = true;
  private inSide: FakeSurface | undefined; // (the chat the side bar shows)
  // (set: the chat a new one replaces in the side bar is handed to it, to close later, as a window across the
  // connection tells its close a moment after the open; else it closes at once, in open)
  closesSideLater: ((was: FakeSurface | undefined) => void) | undefined;
  private placeChanged = new Emitter<void>();
  readonly onDidChangePlace = this.placeChanged.event;

  get openLaterNeeded(): boolean {
    return this.later;
  }
  set openLaterNeeded(needed: boolean) {
    if (needed === this.later) return;
    this.later = needed;
    this.placeChanged.fire(undefined);
  }
  get opensLater(): boolean {
    return this.later;
  }

  get place(): ChatPlace {
    return { sideBar: this.side, sideShown: this.sideOn, sideMade: !this.later, ...(this.side || this.canSide ? { sideCan: true } : {}) };
  }
  get sideCan(): boolean {
    return this.side || this.canSide;
  }
  set sideCan(on: boolean) {
    if (on === this.canSide) return;
    this.canSide = on;
    this.placeChanged.fire(undefined);
  }
  get sideBar(): boolean {
    return this.side;
  }
  set sideBar(on: boolean) {
    if (on === this.side) return;
    this.side = on;
    this.placeChanged.fire(undefined);
  }
  get sideShown(): boolean {
    return this.sideOn;
  }
  // (the side bar shown or hidden: its chat with it)
  set sideShown(on: boolean) {
    if (on === this.sideOn) return;
    this.sideOn = on;
    if (this.inSide && !this.inSide.disposed) this.inSide.visible = on;
    this.placeChanged.fire(undefined);
  }

  // (the side bar its place but not made yet, or a tab asked: a tab of its own, as VS Code's ChatSurfaces opens)
  open(key: string, title: string, page: ChatPage, where?: ChatWhere, dropped?: string): PaneSurface {
    const inSide = !this.later && (where === "sideBar" ? this.sideCan : this.side && where !== "tab");
    const surface = new FakeSurface(key, title, page, page.tile && !this.tilesShown ? false : inSide ? this.sideOn : true, where);
    surface.droppedOn.push(dropped);
    if (inSide) {
      if (this.closesSideLater) this.closesSideLater(this.inSide);
      else this.inSide?.dispose();
      this.inSide = surface;
      surface.side = true;
    }
    this.opened.push(surface);
    return surface;
  }

  openLater(run: () => void, where?: ChatWhere): boolean {
    if (!this.openLaterNeeded || where === "tab") return false;
    this.waiting = run;
    return true;
  }

  // The place is made: what waited for it goes on
  ready(): void {
    this.openLaterNeeded = false;
    const run = this.waiting;
    this.waiting = undefined;
    run?.();
  }
}

// ---------------------------------------------------------------- the dashboard's pages

// One page of the dashboard: what it was posted (posts; of: those of one type), and a way to have it say
// something (say: "ready" marks it ready, as a host does), be shown or hidden (show) or closed (close)
export class FakePage implements ViewPage {
  posts: HostMessage[] = [];
  closed = false;
  private received = new Emitter<unknown>();
  private visibility = new Emitter<boolean>();
  private gone = new Emitter<void>();
  readonly onDidReceive = this.received.event;
  readonly onDidChangeVisible = this.visibility.event;
  readonly onDidClose = this.gone.event;

  constructor(readonly id: string, readonly editorTab: boolean, public visible: boolean, public ready: boolean, readonly agents = false) {}

  post(message: HostMessage): void {
    if (!this.closed) this.posts.push(message);
  }
  of<T extends HostMessage["type"]>(type: T): Extract<HostMessage, { type: T }>[] {
    return this.posts.filter((m): m is Extract<HostMessage, { type: T }> => m.type === type);
  }
  say(message: unknown): void {
    if (this.closed) return;
    if (message && typeof message === "object" && (message as { type?: unknown }).type === "ready") this.ready = true;
    this.received.fire(message);
  }
  show(visible: boolean): void {
    this.visible = visible;
    this.visibility.fire(visible);
  }
  close(): void {
    if (this.closed) return;
    this.closed = true;
    this.visible = false;
    this.gone.fire(undefined);
  }
}

// The pages open (pages), and open(): another one comes (the side bar's view by default, shown, its script not
// ready yet)
export class FakePages implements ViewSurfaces {
  pages: FakePage[] = [];
  private opened = new Emitter<ViewPage>();
  readonly onDidOpen = this.opened.event;
  private made = 0;

  // (agents: the Agents page, a tab)
  open(opts: { editorTab?: boolean; ready?: boolean; visible?: boolean; agents?: boolean } = {}): FakePage {
    const editorTab = opts.editorTab ?? opts.agents ?? false;
    const page = new FakePage(`${editorTab ? "tab" : "view"}-${++this.made}`, editorTab, opts.visible ?? true, opts.ready ?? false, opts.agents);
    this.pages.push(page);
    page.onDidClose(() => void (this.pages = this.pages.filter((p) => p !== page)));
    this.opened.fire(page);
    return page;
  }
}

// ---------------------------------------------------------------- the window

// What the window was shown, in order, and how often the usage bars' setup was asked for
export class FakeWindow implements WindowPort {
  shown: WindowView[] = [];
  usageBars = 0;
  show(view: WindowView): void {
    this.shown.push(view);
  }
  setUpUsageBars(): void {
    this.usageBars++;
  }
}

// A session's ports (session.ts SessionPorts), each a fake
export interface FakePorts extends SessionPorts {
  terminals: FakeTerminals;
  editor: FakeEditor;
  chats: FakeSurfaces;
  pages: FakePages;
  window: FakeWindow;
}

export function fakePorts(): FakePorts {
  return { terminals: new FakeTerminals(), editor: new FakeEditor(), chats: new FakeSurfaces(), pages: new FakePages(), window: new FakeWindow() };
}
