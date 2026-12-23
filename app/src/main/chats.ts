// Talpy Chat's windows: each chat in a window of its own (VS Code: an editor tab, or Talpy Chat's view in the side bar:
// chatPane.ts ChatSurfaces), VS Code's chat page in it (pages/chat.html), as the session's PaneSurfaces; and each
// window's page, for the app's host, a DialogTarget (targets; focusedTarget, the focused window's).
// - open(key, title, page): a window of its own, "<title> — Talpy Chat", its page told { ...page, shell: "app" }. It's
//   shown and focused once it's drawn (ready-to-show), as a chat VS Code opens is the tab in front. Nothing waits for a
//   place (openLater: false).
// - Where it opens: where that chat's window was, also after the app restarted (core's placesKept.ts, by the chat's
//   key, never its name: its WindowPlace, pageWindow.ts); a chat with no kept place beside the dashboard while that's
//   shown and not maximized (core's beside.ts, as the widget's beside its popup);
//   else at the last chat window's size (ui.chatSize, 760×860 the first time), where the window manager puts it.
//   - On Wayland a window can't place itself: on KDE KWin's script puts it there (kwin.ts answers it with the place);
//     it's made at the kept size (the window's own, its title bar left out where KWin draws it: made at its frame's, it
//     grew by the title bar each time; or, beside the dashboard, the dashboard's height), so KWin only moves it. On
//     GNOME's Wayland the desktop places it, at the kept size.
//   - On X11 (KDE's or GNOME's) the window is made at the kept bounds (its place when it's on a screen still, kept
//     inside that screen's work area and no larger than it, as fitScreen keeps it: the screen may have changed since;
//     maximized again as it shows), or beside the dashboard. Where it is, kept as it moves or resizes (a second after
//     the last), and as it closes.
//   A chat that moves to a new id (rekeyed) takes its window's place along.
// - Its page as every window of the app has it (pageWindow.ts PageWindow): one per document (a reload closes the dialogs
//   drawn on the one before), a link it follows leaves it as it is, the renderer gone it loads again (three times a
//   minute at most, then not till its chat is opened again: reveal). What's posted to it waits till it's ready, also
//   what's posted before its first document began.
// - The surface (PaneSurface): visible is shown, not minimized and the screen not locked (a window opened to be shown
//   counts as shown from the start, till it shows or is hidden or minimized first: its chat is read as its page is
//   ready, not once it's drawn); active, focused;
//   onDidChangeView on each of show, hide, minimize, restore, focus and blur, and on each change of the lock (a
//   chat's beat and blinking dot then hold still). title sets the window's. reveal() restores, shows and focuses it;
//   dispose() closes it; closed (by you, Ctrl+W, or dispose), onDidDispose. resourceUri(path):
//   talpy://pictures/<the path>, which the protocol serves only inside the pictures folder (pages.ts pictureFile).
// - What the page says that's the surface's own, as VS Code's ChatSurface does it, never the core's: "focus" (nothing
//   to do: active is the window's focus) and "paste" (the window's native paste into the focused field, as VS Code's
//   editor.action.clipboardPasteAction: a picture too). The app's (its dialogs' answers) go to route, with its page.
// - The page's state (VS Code's setState) is kept by chat while the app runs, as VS Code keeps a panel's; not on disk.
// - The window's keys, before its page has them (keys.mjs's app column: "close", "chats"): Ctrl+W closes it; Ctrl+Tab
//   and Ctrl+Shift+Tab bring up the chat window core/src/app/windowCycle.ts names (Plasma's order; the dashboard isn't
//   one of them). The rest are the page's (chat/ChatView.tsx: Talpy Chat's keys, as VS Code's commands give them a tab).
// - While a modal message box of the app's host is open on its page (modal: AppHost.modalOpen), its keys and its close
//   (the window manager's) do nothing, as VS Code's dialog holds VS Code's keys and its tab's close; the session's
//   dispose and the app's Quit (quitting) close it all the same.
// - A page whose config says tile (the chat in a tile of the dashboard's chat area, the core's second Pane
//   for it) isn't a window: it's AppTiles' (tiles.ts), a surface in the dashboard's page.
// - One draft: what you type in a chat's box (its page says draftChanged, 150 ms after the last key, at once on a send
//   or a clear) is put in the box of its other places, its window and its tile, never told to the session; one that
//   opens later (a window, a tile) starts with it. Kept while one of its places is open, in memory only.

import type { BrowserWindow, Input } from "electron";
import { type BesideWant, besideRect } from "../../../core/src/app/beside";
import type { DialogTarget } from "../../../core/src/app/dialogs";
import { chatPlaceKey, type KeptPlace, placesOf, type PlacesKept } from "../../../core/src/app/placesKept";
import type { StateFile } from "../../../core/src/app/stateFile";
import { nextWindow, type WindowCycle } from "../../../core/src/app/windowCycle";
import { type Disposable, Emitter, type Event } from "../../../core/src/events";
import { isKde } from "../../../core/src/platform/linux/desktop";
import type { LockState } from "../../../core/src/platform/linux/lock";
import type { ChatPage, ChatPlace, PaneSurface, PaneSurfaces } from "../../../core/src/ports";
import type { AppPageMessage } from "../../../core/src/shared/app";
import type { AppTiles } from "./tiles";
import type { PaneHostMessage, PaneMessage } from "../../../core/src/shared/pane";
import { bindingMatches, bindingsOf } from "../../../package/contents/ui/keys.mjs";
import { type AppPage, dashboardBounds, PageLoad, PageWindow, WAITING_MAX, type WindowPlace } from "./pageWindow";
import { SCHEME } from "./pages";
import { fitScreen, keptBounds, MIN_SIZE, onPage, onWayland, type WindowBounds, workAreaOf } from "./windows";

export const CHAT_SIZE: WindowBounds = { width: 760, height: 860 };
const SIZE_KEY = "ui.chatSize";
const WRITE_MS = 1000; // (the size: written this long after the last change)
// (a window not drawn yet is shown this long after it was made: a first open on a busy machine drew in 641 ms)
const SHOW_LATEST_MS = 750;
// The window's keys, as the ? list names them (keys.mjs app column): Ctrl+W; Ctrl+Tab, then Ctrl+Shift+Tab (back)
const CLOSE_KEYS = bindingsOf("close", "app");
const CHATS_KEYS = bindingsOf("chats", "app");

let fronts = 0; // (the order chat windows came in front in: ChatWindow.inFrontAt)

const NEVER: Event<never> = () => ({ dispose: () => undefined });

export const CHAT_TITLE_END = " — Talpy Chat"; // (how a chat window's title ends: the KWin script knows them by it, main.ts)
const windowTitle = (name: string) => `${name}${CHAT_TITLE_END}`;

interface ChatWindowOptions {
  chatKey: string; // (its chat's "<host>|<chat id>", another agent's "<host>|<profile>|<chat id>": placeKeyOf)
  title: string;
  page: ChatPage;
  bounds: WindowBounds;
  place(chat: ChatWindow): WindowPlace; // (its place, by its chat's key as it is then)
  maximize: boolean; // (maximized as it shows: its place was, on X11)
  moved(win: BrowserWindow): void; // (moved, resized, maximized or not, or closing)
  state: unknown; // (the page's, as it set it last)
  lock: LockState;
  route(m: AppPageMessage, from: AppPage): void;
  log(m: string): void;
  loaded(page: AppPage): void; // a page began loading in it (its target)
  keep(state: unknown): void; // the page set its state
  rekeyed(key: string): void; // its chat goes on under a new id (the core's Pane says: PaneSurface.rekeyed)
  held(): boolean; // a modal box of the app's host is open on its page, and the app isn't quitting
  resized(win: BrowserWindow): void;
  key(event: { preventDefault(): void }, input: Input): void; // a key pressed in it, before its page has it
  draft(text: string): void; // what's in its box changed (its page's draftChanged)
  closed(): void;
}

// One chat's window, as the core's ChatPanes uses it
class ChatWindow implements PaneSurface {
  inFrontAt = 0; // (when it last came in front, in fronts' order)
  chatKey: string; // (its chat's: as it opened, or the id the chat goes on under, AppChats.rekeyed)
  private readonly window: PageWindow<PageLoad>;
  private name: string;
  private early: unknown[] | undefined = []; // (posted before its first document began; undefined once it has)
  private closed = false;
  private letGo = false; // (closed by the session: a modal box doesn't keep it open)
  private opening = true; // (opened to be shown, and nothing of its view said yet: seen)
  private readonly received = new Emitter<PaneMessage>();
  private readonly changed = new Emitter<void>();
  private readonly gone = new Emitter<void>();
  readonly onDidReceive = this.received.event;
  readonly onDidChangeView = this.changed.event;
  readonly onDidDispose = this.gone.event;

  constructor(private readonly o: ChatWindowOptions) {
    this.chatKey = o.chatKey;
    this.name = o.title;
    this.window = new PageWindow<PageLoad>({
      page: "chat", title: windowTitle(o.title), bounds: o.bounds, config: { ...o.page, shell: "app" }, state: o.state,
      load: (contents) => new PageLoad(contents),
      receive: (m) => this.receive(m),
      route: o.route,
      stopped: "A Talpy Chat window's page", again: "you open its chat again", log: o.log,
      place: o.place(this),
    });
    const win = this.window.win;
    const contents = win.webContents;
    const locking = o.lock.onDidChange(() => this.changed.fire(undefined));
    this.window.onDidLoad((page) => {
      const early = this.early ?? [];
      this.early = undefined;
      for (const m of early) page.send(m);
      o.loaded(page.target);
    });
    let wasActive = false;
    this.window.onDidChangeView(() => {
      this.opening = false; // (shown now, or hidden or minimized before it showed: as it is from here)
      if (this.active && !wasActive) this.inFrontAt = ++fronts;
      wasActive = this.active;
      this.changed.fire(undefined);
    });
    onPage(contents, "talpy:state", (_event, s) => o.keep(s));
    // shown once it's drawn (ready-to-show), or SHOW_LATEST_MS after it was made should that never come: GNOME without a
    // GPU (Chromium's software rendering) draws nothing in a window that hasn't shown, and the window stayed hidden for
    // good, the app kept running by it; its background is the theme's till then
    let shown = false;
    const showOnce = () => {
      clearTimeout(late);
      if (shown || win.isDestroyed()) return;
      shown = true;
      if (o.maximize) win.maximize();
      this.window.show();
    };
    const late = setTimeout(showOnce, SHOW_LATEST_MS);
    late.unref?.();
    win.once("ready-to-show", showOnce);
    win.on("resize", () => {
      o.resized(win);
      o.moved(win);
    });
    win.on("move", () => o.moved(win));
    win.on("maximize", () => o.moved(win));
    win.on("unmaximize", () => o.moved(win));
    // (the window manager's close: not while a modal box is open on its page; the session's or the app's, always)
    win.on("close", (event) => {
      if (!this.letGo && o.held()) event.preventDefault();
      else o.moved(win); // (where it was as it closes)
    });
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
    return (this.window.visible || (this.opening && !this.closed)) && !this.o.lock.locked;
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

  rekeyed(key: string): void {
    if (!this.closed) this.o.rekeyed(key);
  }

  dispose(): void {
    this.letGo = true;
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
    if (type === "draftChanged") {
      // (what's in its box: for its chat's other places, never the core's)
      const text = (m as { text?: unknown }).text;
      if (typeof text === "string") this.o.draft(text);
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
  private readonly drafts = new Map<string, string>(); // (what's in each chat's box, by its key, while it's open somewhere)
  private size: WindowBounds;
  private sizeTimer: ReturnType<typeof setTimeout> | undefined;
  private readonly places: PlacesKept; // (each chat's window's place, kept across restarts: the app's state's)
  private readonly placing = new Map<ChatWindow, KeptPlace>(); // (X11: where windows moved to, kept a second after the last)
  private placeTimer: ReturnType<typeof setTimeout> | undefined;
  private inFront: ChatWindow | undefined; // (the one with the focus, as last told)
  private cycle: WindowCycle<ChatWindow> | undefined; // (Ctrl+Tab's list, and when it was last pressed)
  private ending = false; // (the app quits: a modal box keeps no window open)
  private disposed = false;
  private readonly focusChanged = new Emitter<void>();
  private readonly pageLoaded = new Emitter<AppPage>();
  readonly onDidChangeFocus = this.focusChanged.event; // (which chat window has the focus, or none)
  readonly onDidLoadPage = this.pageLoaded.event; // (a chat window's page began loading: its target, posts to it waiting till it's ready)

  // route: what a page says that's the app's host's (AppHost.receive), with the page it came from; lock: the
  // screen's; o.modal: whether a modal box of the app's host is open on a page (AppHost.modalOpen); o.log: the app's;
  // o.tiles: the dashboard's chat area's tiles, where a tile's page goes
  constructor(private readonly state: StateFile, private readonly route: (m: AppPageMessage, from: DialogTarget) => void,
              private readonly lock: LockState,
              private readonly o: { modal?: (page: AppPage) => boolean; log?: (m: string) => void; tiles?: AppTiles } = {}) {
    this.size = keptBounds(state.get<unknown>(SIZE_KEY, undefined), CHAT_SIZE, false);
    this.places = placesOf(state);
    this.drafting = o.tiles?.onDidChangeDraft((e) => this.share(e.key, e.text, e.from));
    this.rekeying = o.tiles?.onDidChangeKey((e) => this.rekeyed(e.from, e.to));
  }

  private readonly drafting: { dispose(): void } | undefined;
  private readonly rekeying: { dispose(): void } | undefined;

  // A chat's window or tile followed it to a new id (a new chat that started, one Claude moved): its draft, its page's
  // state and its window's key follow it (the core's Pane did: ChatPanes.moved)
  private rekeyed(from: string, to: string): void {
    if (from === to) return;
    const draft = this.drafts.get(from);
    this.drafts.delete(from);
    if (draft !== undefined && !this.drafts.has(to)) this.drafts.set(to, draft);
    const state = this.states.get(from);
    this.states.delete(from);
    if (state !== undefined && !this.states.has(to)) this.states.set(to, state);
    for (const w of this.windows) if (w.chatKey === from) w.chatKey = to;
    // (its window's kept place too, unless the new id has one)
    const place = this.places.get(chatPlaceKey(from));
    if (place && !this.places.get(chatPlaceKey(to))) this.places.set(chatPlaceKey(to), place);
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

  // The app quits (before-quit): its chat windows close, a modal box open or not
  quitting(): void {
    this.ending = true;
  }

  open(key: string, title: string, page: ChatPage): PaneSurface {
    // (a tile of the dashboard's chat area: its surface is in the dashboard's page)
    if (page.tile && this.o.tiles) {
      const tile = this.o.tiles.open(key, title, page);
      tile.onDidDispose(() => this.placeGone(tile.key));
      this.draftTo(key, tile);
      return tile;
    }
    const kept = this.places.get(chatPlaceKey(key));
    const places = this.places;
    const beside = (): BesideWant => ({ width: this.size.width, minWidth: MIN_SIZE.width, minHeight: MIN_SIZE.height });
    const chat: ChatWindow = new ChatWindow({
      chatKey: key, title, page, bounds: this.boundsOf(kept, beside()), state: this.states.get(key), lock: this.lock, route: this.route,
      place: (w) => ({ get key() { return chatPlaceKey(w.chatKey); }, kept: places, get beside() { return beside(); } }),
      maximize: !onWayland() && !!kept && kept.maximize === 3,
      moved: () => this.moved(chat),
      log: (m) => this.o.log?.(m),
      loaded: (page) => {
        if (!this.disposed) this.pageLoaded.fire(page);
      },
      keep: (s) => void this.states.set(chat.chatKey, s),
      rekeyed: (to) => this.rekeyed(chat.chatKey, to),
      held: () => !this.ending && this.held(chat),
      resized: (win) => this.resized(win),
      key: (event, input) => this.key(chat, event, input),
      draft: (text) => this.share(chat.chatKey, text, chat),
      closed: () => this.closed(chat),
    });
    chat.onDidChangeView(() => this.focusMaybeChanged());
    this.windows.push(chat);
    this.draftTo(key, chat);
    return chat;
  }

  // What's in a chat's box, typed in one of its places (from): put in the others' (never told to the session)
  private share(key: string, text: string, from: PaneSurface): void {
    if (this.disposed) return;
    if (text) this.drafts.set(key, text);
    else this.drafts.delete(key);
    for (const place of this.placesOf(key)) if (place !== from) place.post({ type: "draftChanged", text });
  }

  // A chat's place that opens: its box as its others have it (posted before its page is ready: it waits for it)
  private draftTo(key: string, place: PaneSurface): void {
    const text = this.drafts.get(key);
    if (text) place.post({ type: "draftChanged", text });
  }

  private placesOf(key: string): PaneSurface[] {
    const tile = this.o.tiles?.surfaceOf(key);
    return [...this.windows.filter((w) => w.chatKey === key), ...(tile ? [tile] : [])];
  }

  // One of a chat's places closed: its draft goes once none is open
  private placeGone(key: string): void {
    if (!this.placesOf(key).length) this.drafts.delete(key);
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.ending = true;
    this.drafting?.dispose();
    this.rekeying?.dispose();
    this.drafts.clear();
    this.writeSize();
    for (const chat of [...this.windows]) chat.dispose();
    this.writePlaces();
    this.focusChanged.dispose();
    this.pageLoaded.dispose();
  }

  // Where a chat window opens (see above): its chat's kept place (its size; on X11 its place, when it's on a screen
  // still, fitted to it), else beside the dashboard (on X11; on Wayland its height, KWin's script places it), else the
  // last chat window's size
  private boundsOf(kept: KeptPlace | undefined, want: BesideWant): WindowBounds {
    const wayland = onWayland();
    const whole = (r: { x: number; y: number; width: number; height: number }) =>
      ({ x: Math.round(r.x), y: Math.round(r.y), width: Math.round(r.width), height: Math.round(r.height) });
    if (kept) {
      // (maximized or full screen on Wayland: KWin's script does it; its frame is the screen's, not the window's)
      if (wayland && (kept.maximize || kept.fullScreen)) return { ...this.size };
      const frame = whole(kept.frame);
      // (on Wayland the window's own size, KWin's title bar left out; a place kept before KWin told it: its frame's)
      if (wayland) return keptBounds(kept.client ? whole({ x: 0, y: 0, ...kept.client }) : frame, this.size, false);
      const b = keptBounds(frame, this.size, true);
      return b.x !== undefined && b.y !== undefined ? fitScreen({ x: b.x, y: b.y, width: b.width, height: b.height }) : b;
    }
    const anchor = dashboardBounds();
    if (!anchor) return { ...this.size };
    // (on Wayland only KWin's script puts it beside the dashboard: elsewhere, GNOME's, the window manager places it)
    if (wayland) return isKde(process.env) ? { width: this.size.width, height: Math.max(MIN_SIZE.height, Math.round(anchor.height)) } : { ...this.size };
    return besideRect(anchor, workAreaOf(whole(anchor)), want);
  }

  // On X11: where a chat window is, kept a second after it last moved or resized, and as it closes (Wayland's are
  // KWin's to tell: kwin.ts)
  private moved(chat: ChatWindow): void {
    const win = chat.win;
    if (onWayland() || win.isDestroyed()) return;
    const { x, y, width, height } = win.getNormalBounds();
    this.placing.set(chat, {
      frame: { x, y, width, height }, screen: "", maximize: win.isMaximized() ? 3 : 0, fullScreen: win.isFullScreen(),
      onAllDesktops: false, allActivities: false, keepAbove: false, keepBelow: false, at: Date.now(),
    });
    clearTimeout(this.placeTimer);
    // (the app quitting closes its windows: each written as it closes, no timer left)
    this.placeTimer = this.disposed ? undefined : setTimeout(() => this.writePlaces(), WRITE_MS);
  }

  private writePlaces(): void {
    clearTimeout(this.placeTimer);
    this.placeTimer = undefined;
    for (const [chat, place] of this.placing) this.places.set(chatPlaceKey(chat.chatKey), place);
    this.placing.clear();
  }

  // A modal box of the app's host is open on the chat window's page
  private held(chat: ChatWindow): boolean {
    const page = chat.target;
    return !!page && !!this.o.modal?.(page);
  }

  // A key pressed in a chat's window, before its page has it: Ctrl+W closes it; Ctrl+Tab and Ctrl+Shift+Tab bring up
  // another one. Not while a modal box is open on its page (taken from the page all the same)
  private key(from: ChatWindow, event: { preventDefault(): void }, input: Input): void {
    if (input.type !== "keyDown") return;
    const press = { key: input.key, code: input.code, ctrlKey: input.control, shiftKey: input.shift, altKey: input.alt, metaKey: input.meta };
    const chats = CHATS_KEYS.findIndex((b) => bindingMatches(b, press)); // (0: Ctrl+Tab; 1: Ctrl+Shift+Tab, back)
    if (chats < 0 && !CLOSE_KEYS.some((b) => bindingMatches(b, press))) return;
    event.preventDefault();
    if (this.held(from)) return;
    if (chats < 0) return from.dispose();
    const next = nextWindow(this.windows, from, chats > 0, Date.now(), (w) => w.inFrontAt, this.cycle);
    this.cycle = next.cycle;
    next.to?.reveal();
  }

  private closed(chat: ChatWindow): void {
    const at = this.windows.indexOf(chat);
    if (at >= 0) this.windows.splice(at, 1);
    this.placeGone(chat.chatKey);
    this.writeSize(); // (one changing as it closed)
    if (this.placing.has(chat)) this.writePlaces(); // (where it was as it closed)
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
