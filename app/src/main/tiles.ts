// The chat area's tiles: a chat in a tile of the dashboard's window is a Talpy Chat view on the dashboard's
// page (vscode/webview/area/tiles.ts), not a window. Each is a PaneSurface for the session's ChatPanes (its Pane, beside
// the one of the chat's window if that's open too: AppChats hands it a page whose config says tile), in the dashboard's
// page (AppPages):
// - open(key, title, page): the page is told the tile's chat opened (tileOpen); it puts it in its layout if it isn't
//   there, and draws its view. What the Pane posts goes to the page under its key ({type: "tile", key, m}); reveal()
//   shows the window, then the page shows the tile (tileReveal: the area shown, the tile not under another maximized,
//   the keyboard in it); dispose() closes it on the page (tileClose: the session went; the page keeps it in its layout
//   and asks for it again once the session's back).
// - What the page says of its tiles comes here (AppPages hands isTilePageMessage messages to tileRoute before the
//   session's), never to the session: a tile's view's messages to its surface ("focus" and "paste" are the surface's
//   own, as a chat window's; "draftChanged" goes to AppChats: onDidChangeDraft), which tiles the page shows and which
//   one has the keyboard (tileView), a tile you closed (tileClose: its surface goes, and its Pane), and a tile that
//   followed its chat to a new id (tileKey: a new chat that started, one Claude moved; its surface goes on under that
//   key, onDidChangeKey telling AppChats, whose draft and window of it follow).
// - visible: the window shown and not minimized, the screen not locked, and the page shows the tile (tileView.seen:
//   not in the dashboard alone, nor under another maximized); active: the window shown with the focus, and the tile has
//   the keyboard. onDidChangeView on each change of either, and nothing else. A tile nobody sees isn't visible, so the
//   core reads nothing for it.
// - The app's session lost (the core gone, AppPages holding what the page says for the next): the page is told
//   (tileSessionLost), so a tile it asked for that the core never opened is asked for again.
// - Each surface is in the page it was told to (tileOpen): a page loaded again (a reload, the renderer gone) or gone
//   (the window closed for real) closes the surfaces that were in it, telling the page nothing: the new page asks for
//   its tiles from the layout it keeps. A tile opened while the window has no page (the app started hidden, the window
//   closed for real where there's no tray: Open Side by Side from a chat's window) has the window made, and is the
//   next page's: what it's told waits for that page, tileOpen first.

import { type Disposable, Emitter } from "../../../core/src/events";
import type { LockState } from "../../../core/src/platform/linux/lock";
import type { ChatPage, PaneSurface, ViewPage } from "../../../core/src/ports";
import type { TileHostMessage, TilePageMessage } from "../../../core/src/shared/area";
import type { PaneHostMessage, PaneMessage } from "../../../core/src/shared/pane";
import type { AppPages } from "./dashboard";
import { SCHEME } from "./pages";

const WAITING_MAX = 1000; // (what waits for a page, at most: as a page that isn't ready keeps, pageWindow.ts)

// A tile's surface: the dashboard's page under its key
class TileSurface implements PaneSurface {
  closed = false;
  page: ViewPage | null = null; // (the page it's in; none yet: the next one, its messages waiting meanwhile)
  waiting: TileHostMessage[] = [];
  seen = { visible: false, active: false }; // (as last told: onDidChangeView only on a change)
  readonly received = new Emitter<PaneMessage>();
  private readonly changed = new Emitter<void>();
  private readonly gone = new Emitter<void>();
  readonly onDidReceive = this.received.event;
  readonly onDidChangeView = this.changed.event;
  readonly onDidDispose = this.gone.event;

  // key: its chat's "<host>|<chat id>" (another agent's "<host>|<profile>|<chat id>": placeKeyOf), the one the page has it under (a tile that follows its chat to a new id: that
  // one, tileKey)
  constructor(public key: string, public title: string, private readonly owner: AppTiles) {}

  post(message: PaneHostMessage): void {
    if (!this.closed) this.owner.send(this, { type: "tile", key: this.key, m: message });
  }

  reveal(): void {
    if (!this.closed) this.owner.reveal(this);
  }

  get visible(): boolean {
    return !this.closed && this.owner.visibleOf(this.key);
  }

  get active(): boolean {
    return !this.closed && this.owner.activeOf(this.key);
  }

  // (as a chat window's: talpy://pictures/<the path>, which the protocol serves only inside the pictures folder)
  resourceUri(path: string): string {
    return `${SCHEME}://pictures/${encodeURIComponent(path)}`;
  }

  dispose(): void {
    this.owner.close(this, true);
  }

  // Its view changed: told when what it shows did
  viewed(): void {
    const now = { visible: this.visible, active: this.active };
    if (now.visible === this.seen.visible && now.active === this.seen.active) return;
    this.seen = now;
    this.changed.fire(undefined);
  }

  // Closed: told once, then nothing
  end(): void {
    this.closed = true;
    this.gone.fire(undefined);
    this.received.dispose();
    this.changed.dispose();
    this.gone.dispose();
  }
}

export class AppTiles implements Disposable {
  private readonly tiles = new Map<string, TileSurface>(); // (by key: the chat's "<host>|<chat id>")
  private seen = new Set<string>(); // (the page's last tileView)
  private focused: string | null = null;
  private disposed = false;
  private readonly disposables: Disposable[] = [];
  private readonly watched = new Map<ViewPage, Disposable>(); // (each dashboard page there, till it closes)
  private readonly drafted = new Emitter<{ key: string; text: string; from: PaneSurface }>();
  private readonly rekeyed = new Emitter<{ from: string; to: string }>();
  readonly onDidChangeDraft = this.drafted.event; // (what's in a tile's box changed: AppChats puts it in the chat's window)
  readonly onDidChangeKey = this.rekeyed.event; // (a tile followed its chat to a new id: AppChats' draft and window follow)

  // pages: the dashboard's window (its page, its view); lock: the screen's; log: the app's
  constructor(private readonly pages: AppPages, private readonly lock: LockState, private readonly log: (m: string) => void) {
    pages.tileRoute = (m) => this.receive(m);
    // (a page gone: the surfaces in it; a page loaded: those waiting for one are in it now)
    const watch = (page: ViewPage) => {
      if (this.watched.has(page)) return;
      this.watched.set(page, page.onDidClose(() => {
        this.watched.get(page)?.dispose();
        this.watched.delete(page);
        this.closeIn(page);
      }));
    };
    for (const page of pages.pages) watch(page);
    this.disposables.push(
      pages.onDidOpen((page) => {
        for (const surface of [...this.tiles.values()]) if (surface.page && surface.page !== page) this.close(surface, false);
        watch(page);
        for (const surface of [...this.tiles.values()]) {
          if (surface.page) continue;
          surface.page = page;
          const waited = surface.waiting;
          surface.waiting = [];
          for (const m of waited) this.send(surface, m);
        }
      }),
      pages.onDidChangeVisible(() => this.viewed()),
      pages.onDidLoseSession(() => this.pages.postTile({ type: "tileSessionLost" })),
      pages.onDidChangeFocus(() => this.viewed()),
      lock.onDidChange(() => this.viewed()),
    );
  }

  // A tile's surface in the dashboard's page (one per chat: another for the same key takes its place), the page told;
  // no page: the window made (not shown), the tile the page that loads in it
  open(key: string, title: string, page: ChatPage): PaneSurface & { readonly key: string } {
    const before = this.tiles.get(key);
    if (before) this.close(before, false);
    const surface = new TileSurface(key, title, this);
    surface.page = this.pages.pages[0] ?? null;
    surface.seen = { visible: surface.visible, active: surface.active };
    this.tiles.set(key, surface);
    this.send(surface, { type: "tileOpen", key, title, page });
    if (!surface.page) void this.pages.ready();
    return surface;
  }

  // What the page says of its tiles
  receive(m: TilePageMessage): void {
    if (this.disposed) return;
    if (m.type === "tileView") {
      this.seen = new Set(m.seen);
      this.focused = m.focused;
      this.viewed();
      return;
    }
    const surface = this.tiles.get(m.key);
    if (!surface) return;
    if (m.type === "tileClose") return this.close(surface, false);
    if (m.type === "tileKey") {
      // (the page's tile followed its chat to a new id: its surface under that key, as the core's Pane has it already;
      // one of that key there already isn't taken over)
      if (this.tiles.has(m.to)) return;
      this.tiles.delete(m.key);
      surface.key = m.to;
      this.tiles.set(m.to, surface);
      if (this.focused === m.key) this.focused = m.to;
      if (this.seen.delete(m.key)) this.seen.add(m.to);
      this.rekeyed.fire({ from: m.key, to: m.to });
      return;
    }
    const said = m.m;
    if (said.type === "focus") return; // (active is the page's tileView)
    if (said.type === "paste") {
      // (the right-click menu's Paste in its box: the window's native paste into the focused field, a picture too)
      const contents = this.pages.window?.webContents;
      if (contents && !contents.isDestroyed()) contents.paste();
      return;
    }
    if (said.type === "draftChanged") {
      if (typeof said.text === "string") this.drafted.fire({ key: surface.key, text: said.text, from: surface });
      return;
    }
    surface.received.fire(said);
  }

  surfaceOf(key: string): PaneSurface | undefined {
    return this.tiles.get(key);
  }

  dispose(): void {
    if (this.disposed) return;
    this.closeAll();
    this.disposed = true;
    if (this.pages.tileRoute) this.pages.tileRoute = undefined;
    for (const d of this.disposables.splice(0)) d.dispose();
    for (const d of this.watched.values()) d.dispose();
    this.watched.clear();
    this.drafted.dispose();
    this.rekeyed.dispose();
  }

  // ---- the surfaces'

  // To the page a surface is in (the page there now: one that went, its surfaces closed with it), or waiting for the
  // page that loads
  send(surface: TileSurface, m: TileHostMessage): void {
    if (this.disposed) return;
    if (!surface.page) {
      if (surface.waiting.length < WAITING_MAX) surface.waiting.push(m);
      return;
    }
    if (this.pages.pages[0] === surface.page) this.pages.postTile(m);
  }

  reveal(surface: TileSurface): void {
    void this.pages.show().catch((e: unknown) => this.log(`The dashboard didn't show: ${e instanceof Error ? e.message : String(e)}`));
    this.send(surface, { type: "tileReveal", key: surface.key });
  }

  visibleOf(key: string): boolean {
    return this.pages.visible && !this.lock.locked && this.seen.has(key);
  }

  // (a hidden window has no keyboard, whatever it said last)
  activeOf(key: string): boolean {
    return this.pages.visible && this.pages.focused && this.focused === key;
  }

  // A tile's surface closed; tell: the page is told (the core closed it; one still waiting for a page: nothing to tell),
  // else it said so itself, or it's gone
  close(surface: TileSurface, tell: boolean): void {
    if (surface.closed) return;
    if (this.tiles.get(surface.key) === surface) this.tiles.delete(surface.key);
    if (tell && surface.page) this.send(surface, { type: "tileClose", key: surface.key });
    surface.waiting = [];
    surface.end();
  }

  // (a page went: the surfaces in it, and what it said of them)
  private closeIn(page: ViewPage): void {
    this.seen = new Set();
    this.focused = null;
    for (const surface of [...this.tiles.values()]) if (surface.page === page) this.close(surface, false);
  }

  private closeAll(): void {
    for (const surface of [...this.tiles.values()]) this.close(surface, false);
  }

  private viewed(): void {
    for (const surface of [...this.tiles.values()]) surface.viewed();
  }
}
