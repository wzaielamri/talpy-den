// Talpy Chat's windows: each chat in a window of its own (VS Code: an editor tab, or Talpy Chat's view in the side bar:
// chatPane.ts ChatSurfaces), VS Code's chat page in it (pages/chat.html), as the session's PaneSurfaces; and each
// window's page, for the app's host, a DialogTarget (targets; focusedTarget, the focused window's).
// - open(key, title, page): a window of its own, "<title> — Talpy Chat", at the last chat window's size (ui.chatSize,
//   760×860 the first time; the window manager places it), its page told { ...page, shell: "app" }. It's shown and
//   focused once it's drawn (ready-to-show), as a chat VS Code opens is the tab in front. Nothing waits for a place
//   (openLater: false).
// - Its page as every window of the app has it (windows.ts PageWindow): one per document (a reload closes the dialogs
//   drawn on the one before), a link it follows leaves it as it is, the renderer gone it loads again (three times a
//   minute at most, then not till its chat is opened again: reveal). What's posted to it waits till it's ready, also
//   what's posted before its first document began.
// - The surface (PaneSurface): visible is shown, not minimized and the screen not locked; active, focused;
//   onDidChangeView on each of show, hide, minimize, restore, focus and blur, and on each change of the lock (a
//   chat's beat and blinking dot then hold still). title sets the window's. reveal() restores, shows and focuses it;
//   dispose() closes it; closed (by you, Ctrl+W, or dispose), onDidDispose. resourceUri(path):
//   talpy://pictures/<the path>, which the protocol serves only inside the pictures folder (pages.ts pictureFile).
// - What the page says that's the surface's own, as VS Code's ChatSurface does it, never the core's: "focus" (nothing
//   to do: active is the window's focus) and "paste" (the window's native paste into the focused field, as VS Code's
//   editor.action.clipboardPasteAction: a picture too). The app's (its dialogs' answers) go to route, with its page.
// - The page's state (VS Code's setState) is kept by chat while the app runs, as VS Code keeps a panel's; not on disk.
// - The window's keys, before its page has them (Plasma's): Ctrl+W closes it; Ctrl+Tab brings up another chat window,
//   the one in front before this one first, as Alt+Tab goes, and pressed again within 1.5 s on through the same list,
//   round; Ctrl+Shift+Tab the other way (main.qml nextPaneWindow; the dashboard isn't one of them). While a modal
//   message box of the app's host is drawn on its page, neither does anything, as VS Code's dialog holds the window's
//   keys. The rest are the page's (chat.tsx: Talpy Chat's keys, as VS Code's commands give them a tab).

import type { BrowserWindow, Input } from "electron";
import type { DialogTarget } from "../../../core/src/app/dialogs";
import type { StateFile } from "../../../core/src/app/stateFile";
import { type Disposable, Emitter, type Event } from "../../../core/src/events";
import type { LockState } from "../../../core/src/platform/linux/lock";
import type { ChatPage, ChatPlace, PaneSurface, PaneSurfaces } from "../../../core/src/ports";
import type { AppPageMessage } from "../../../core/src/shared/app";
import type { PaneHostMessage, PaneMessage } from "../../../core/src/shared/pane";
import { bindingMatches } from "../../../package/contents/ui/keys.mjs";
import { SCHEME } from "./pages";
import { type AppPage, keptBounds, onPage, PageLoad, PageWindow, WAITING_MAX, type WindowBounds } from "./windows";

export const CHAT_SIZE: WindowBounds = { width: 760, height: 860 };
const SIZE_KEY = "ui.chatSize";
const WRITE_MS = 1000; // (the size: written this long after the last change)
const CYCLE_MS = 1500; // (Ctrl+Tab pressed again within this: on through the same list)

let fronts = 0; // (the order chat windows came in front in: ChatWindow.inFrontAt)

const NEVER: Event<never> = () => ({ dispose: () => undefined });

const windowTitle = (name: string) => `${name} — Talpy Chat`;

interface ChatWindowOptions {
  title: string;
  page: ChatPage;
  bounds: WindowBounds;
  state: unknown; // (the page's, as it set it last)
  lock: LockState;
  route(m: AppPageMessage, from: AppPage): void;
  log(m: string): void;
  keep(state: unknown): void; // the page set its state
  resized(win: BrowserWindow): void;
  key(event: { preventDefault(): void }, input: Input): void; // a key pressed in it, before its page has it
  closed(): void;
}

// One chat's window, as the core's ChatPanes uses it
class ChatWindow implements PaneSurface {
  inFrontAt = 0; // (when it last came in front, in fronts' order)
  private readonly window: PageWindow<PageLoad>;
  private name: string;
  private early: unknown[] | undefined = []; // (posted before its first document began; undefined once it has)
  private closed = false;
  private readonly received = new Emitter<PaneMessage>();
  private readonly changed = new Emitter<void>();
  private readonly gone = new Emitter<void>();
  readonly onDidReceive = this.received.event;
  readonly onDidChangeView = this.changed.event;
  readonly onDidDispose = this.gone.event;

  constructor(private readonly o: ChatWindowOptions) {
    this.name = o.title;
    this.window = new PageWindow<PageLoad>({
      page: "chat", title: windowTitle(o.title), bounds: o.bounds, config: { ...o.page, shell: "app" }, state: o.state,
      load: (contents) => new PageLoad(contents),
      receive: (m) => this.receive(m),
      route: o.route,
      stopped: "A Talpy Chat window's page", again: "you open its chat again", log: o.log,
    });
    const win = this.window.win;
    const contents = win.webContents;
    const locking = o.lock.onDidChange(() => this.changed.fire(undefined));
    this.window.onDidLoad((page) => {
      const early = this.early ?? [];
      this.early = undefined;
      for (const m of early) page.send(m);
    });
    let wasActive = false;
    this.window.onDidChangeView(() => {
      if (this.active && !wasActive) this.inFrontAt = ++fronts;
      wasActive = this.active;
      this.changed.fire(undefined);
    });
    onPage(contents, "talpy:state", (_event, s) => o.keep(s));
    win.once("ready-to-show", () => this.window.show());
    win.on("resize", () => o.resized(win));
    contents.on("before-input-event", (event, input) => o.key(event, input));
    this.window.onDidClose(() => {
      this.closed = true;
      locking.dispose();
      o.closed();
      this.gone.fire(undefined);
      this.received.dispose();
      this.changed.dispose();
      this.gone.dispose();
    });
  }

  get win(): BrowserWindow {
    return this.window.win;
  }

  // Its page, once it's ready
  get target(): AppPage | undefined {
    const page = this.window.page;
    return page?.ready ? page.target : undefined;
  }

  // A modal message box is drawn on its page
  get modal(): boolean {
    return !!this.window.page?.modal;
  }

  post(message: PaneHostMessage): void {
    if (this.closed) return;
    const page = this.window.page;
    if (page) page.send(message);
    else if (this.early && this.early.length < WAITING_MAX) this.early.push(message);
  }

  reveal(): void {
    this.window.show();
  }

  get visible(): boolean {
    return this.window.visible && !this.o.lock.locked;
  }

  get active(): boolean {
    return this.window.focused;
  }

  get title(): string {
    return this.name;
  }

  set title(text: string) {
    this.name = text;
    if (!this.closed) this.window.win.setTitle(windowTitle(text));
  }

  resourceUri(path: string): string {
    return `${SCHEME}://pictures/${encodeURIComponent(path)}`;
  }

  dispose(): void {
    this.window.close();
  }

  private receive(m: unknown): void {
    const type = m && typeof m === "object" ? (m as { type?: unknown }).type : undefined;
    if (type === "focus") return; // (active is the window's focus)
    if (type === "paste") {
      // (the right-click menu's Paste in the reply box: what Ctrl+V does there, so a picture on the clipboard comes in
      // as a pasted one)
      const contents = this.window.win.webContents;
      if (!contents.isDestroyed()) contents.paste();
      return;
    }
    this.received.fire(m as PaneMessage);
  }
}

export class AppChats implements PaneSurfaces, Disposable {
  readonly opensLater = false;
  readonly place: ChatPlace = { sideBar: false, sideShown: true, sideMade: true };
  readonly onDidChangePlace: Event<void> = NEVER;
  private readonly windows: ChatWindow[] = []; // (open, in the order they opened)
  private readonly states = new Map<string, unknown>(); // (each chat's page's, by its key)
  private size: WindowBounds;
  private sizeTimer: ReturnType<typeof setTimeout> | undefined;
  private inFront: ChatWindow | undefined; // (the one with the focus, as last told)
  private cycle: { list: ChatWindow[]; at: number } | undefined; // (Ctrl+Tab's list, and when it was last pressed)
  private disposed = false;
  private readonly focusChanged = new Emitter<void>();
  readonly onDidChangeFocus = this.focusChanged.event; // (which chat window has the focus, or none)

  // route: what a page says that's the app's host's (AppHost.receive), with the page it came from; lock: the
  // screen's; log: the app's
  constructor(private readonly state: StateFile, private readonly route: (m: AppPageMessage, from: DialogTarget) => void,
              private readonly lock: LockState, private readonly log: (m: string) => void = () => undefined) {
    this.size = keptBounds(state.get<unknown>(SIZE_KEY, undefined), CHAT_SIZE, false);
  }

  // The open chat windows' pages, those ready
  get targets(): AppPage[] {
    return this.windows.flatMap((w) => (w.target ? [w.target] : []));
  }

  // A chat window has the focus
  get focused(): boolean {
    return this.windows.some((w) => w.active);
  }

  // The focused chat window's page, once it's ready
  focusedTarget(): AppPage | undefined {
    return this.windows.find((w) => w.active)?.target;
  }

  // The focused chat window (the file dialog's parent)
  get focusedWindow(): BrowserWindow | undefined {
    return this.windows.find((w) => w.active)?.win;
  }

  openLater(_run: () => void): boolean {
    return false;
  }

  open(key: string, title: string, page: ChatPage): PaneSurface {
    const chat: ChatWindow = new ChatWindow({
      title, page, bounds: { ...this.size }, state: this.states.get(key), lock: this.lock, route: this.route, log: this.log,
      keep: (s) => void this.states.set(key, s),
      resized: (win) => this.resized(win),
      key: (event, input) => this.key(chat, event, input),
      closed: () => this.closed(chat),
    });
    chat.onDidChangeView(() => this.focusMaybeChanged());
    this.windows.push(chat);
    return chat;
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.writeSize();
    for (const chat of [...this.windows]) chat.dispose();
    this.focusChanged.dispose();
  }

  // A key pressed in a chat's window, before its page has it (Plasma's keys for windows): Ctrl+W closes it; Ctrl+Tab and
  // Ctrl+Shift+Tab bring up another one. Not while a modal box is drawn on its page (taken from the page all the same)
  private key(from: ChatWindow, event: { preventDefault(): void }, input: Input): void {
    if (input.type !== "keyDown") return;
    const press = { key: input.key, code: input.code, ctrlKey: input.control, shiftKey: input.shift, altKey: input.alt, metaKey: input.meta };
    const tab = bindingMatches("ctrl+tab", press) || bindingMatches("ctrl+shift+tab", press);
    if (!tab && !bindingMatches("ctrl+w", press)) return;
    event.preventDefault();
    if (from.modal) return;
    if (tab) this.another(from, press.shiftKey);
    else from.dispose();
  }

  // Plasma's Ctrl+Tab (main.qml nextPaneWindow): the chat windows, this one first, then the others, the one in front
  // last first, as Alt+Tab goes; the one after this one in it brought up (back: the one before), round. Pressed again
  // within CYCLE_MS, on through the same list (those of it still open)
  private another(from: ChatWindow, back: boolean): void {
    const now = Date.now();
    if (!this.cycle || now - this.cycle.at > CYCLE_MS || !this.cycle.list.includes(from)) {
      const others = this.windows.filter((w) => w !== from).sort((a, b) => b.inFrontAt - a.inFrontAt);
      this.cycle = { list: [from, ...others], at: now };
    }
    const list = this.cycle.list.filter((w) => this.windows.includes(w));
    if (list.length < 2) return;
    this.cycle.at = now;
    list[(list.indexOf(from) + (back ? list.length - 1 : 1)) % list.length].reveal();
  }

  private closed(chat: ChatWindow): void {
    const at = this.windows.indexOf(chat);
    if (at >= 0) this.windows.splice(at, 1);
    this.writeSize(); // (one changing as it closed)
    this.focusMaybeChanged();
  }

  private focusMaybeChanged(): void {
    const now = this.windows.find((w) => w.active);
    if (now === this.inFront) return;
    this.inFront = now;
    if (!this.disposed) this.focusChanged.fire(undefined);
  }

  // A chat window's size changed: the next one's, written a moment after the last change
  private resized(win: BrowserWindow): void {
    if (win.isDestroyed()) return;
    const { width, height } = win.getNormalBounds();
    this.size = keptBounds({ width, height }, this.size, false);
    clearTimeout(this.sizeTimer);
    this.sizeTimer = setTimeout(() => this.writeSize(), WRITE_MS);
  }

  private writeSize(): void {
    if (!this.sizeTimer) return;
    clearTimeout(this.sizeTimer);
    this.sizeTimer = undefined;
    void this.state.update(SIZE_KEY, { width: this.size.width, height: this.size.height }).catch(() => undefined);
  }
}
