// KWin's word on the app's windows (release 3b, Task 33): on KDE, KWin's script (core's windowPlaces.ts) tells the
// app, through the app's own name on the session bus (core's appBus.ts, which hears KWin's connection only), which of
// its windows nobody sees: minimized by KWin (its task bar, a shortcut, the title bar), on another desktop or activity,
// hidden by Show Desktop, or covered all over by other windows. Such a window draws nothing and nothing is read for it,
// as when it's hidden (pageWindow.ts: visible is false while KWin says so); seen again, it draws the newest at once.
// - Which window: KWin knows a window by its own id, the app by its PageWindow. "added" (as KWin gets a window of the
//   app's) is the window shown last, within SHOWN_MS, whose title is the caption (as KWin has it: runs of white space
//   as one space, none at either end) and that has no KWin id yet: Chromium
//   makes a window's toplevel as it shows it, so KWin's window comes a moment after the app's show. Two such windows of
//   one title (two chats of one name opened at once): neither is taken, as either could be it; both stay seen. None
//   shown that recently: the one window with that title and no KWin id that AppKWin never saw shown, when it's alone
//   (Task 36: the dashboard shown as the app starts is shown before AppKWin is there, the app's name on the bus coming a
//   moment later, so its show isn't heard). One AppKWin saw shown is never taken so: KWin's word for it may be on its
//   way still, and the window KWin means another of that title's.
//   "existing" (a window already there as the script starts: the app's shown before it loaded) is the one window
//   with that title and no KWin id, shown any time. "added" for a window the app has already (the script run again
//   in the same KWin): it's seen again, till the script says otherwise.
// - "seen": that window's viewed({ kwinSeen }); "gone" (hidden, closed): its KWin id forgotten, and it's seen again
//   (viewed({ kwinSeen: null })): a window shown again is a new one for KWin, seen till it says otherwise
//   (PageWindow does so too as it shows: the word that it went may come after the window was shown again).
// - The word from KWin lost (the bus's connection closed: onDidLose) or void (org.kde.KWin's owner changed: KWin gone
//   or restarted, onDidChangeKWin, heard on the bus in order with the new KWin's calls): every window counts as seen
//   again, and no KWin id is kept. A word for a window the app doesn't know (closed meanwhile) changes nothing.
// - Places (release 3b, Task 36; on Wayland, where KWin's script puts the app's windows): "added" is answered with
//   where that window goes (its WindowPlace, pageWindow.ts: the place kept for its key, the dashboard's or its chat's;
//   a chat window with none, beside the dashboard), unless it was there already as the script started (existing: {});
//   a window the script's own memory placed doesn't wait for the answer. "gone" and "moved" (a move or resize ended,
//   maximized, tiled, sent to another screen) keep where it is under its key, with the app's time: a window still open
//   as the app quits keeps its last place. A window the app closed is gone for the app before KWin's word that it went
//   comes (Electron's closed comes first): its key is held for that word (CLOSED_MAX at most, till the word's lost); so
//   is one show() maps anew (hidden and shown at once: KWin's word that its old window went comes after the show).
// - Nothing it hears is logged (a window's title is a chat's name): only that a word wasn't one it knows, once.
// - startKWin, as the app starts: on KDE only (placesWanted), the app's name on the session bus (AppBus.start, which
//   connects asynchronously), then AppKWin on it, then KWin's script with it (startPlaces: the windows shown
//   meanwhile come to the app as existing). No bus: the script for the places only (Wayland), and every window's view
//   as its own events say. Disposed as the app quits: the script unloaded first, so it calls no one after.

import type { Where } from "../../../core/src/app/placesKept";
import type { Disposable, Event } from "../../../core/src/events";
import { APP_BUS, AppBus } from "../../../core/src/platform/linux/appBus";
import { type KWinAnswer, kwinWord, type KWinWord, type OwnerChange, placesWanted, type PlacesWant, startPlaces } from "../../../core/src/platform/linux/windowPlaces";
import { mappedWindows, type ShownWindow, type WindowPlace, windowsShown } from "./pageWindow";

export const SHOWN_MS = 2000; // (a window KWin gets is one the app showed this long at most before)
const CLOSED_MAX = 32; // (closed windows whose word that they went is still to come: their places' keys held)

type Win = ShownWindow;

// A title as KWin's caption has it (Qt's simplified(): white space runs as one space, none at either end)
const simplified = (title: string) => title.replace(/\s+/g, " ").trim();

// What AppKWin uses of the app's bus name (a stand-in in the tests)
export type KWinBus = Pick<AppBus, "onTell" | "answer" | "onDidLose" | "onDidChangeKWin">;

export interface AppKWinOptions {
  bus: KWinBus;
  log(m: string): void;
  now?: () => number; // (the tests' clock)
}

export class AppKWin implements Disposable {
  private readonly windowOf = new Map<string, Win>(); // (by KWin's id)
  private readonly idOf = new Map<Win, string>();
  private readonly shownAt = new WeakMap<Win, number>();
  private readonly closes = new Map<Win, Disposable>(); // (a mapped window's close heard: one each, gone with its id)
  private readonly closed = new Map<string, Pick<WindowPlace, "key" | "kept">>(); // (by KWin's id: a closed window's place, for the word that it went)
  private readonly parts: Disposable[];
  private said = false;
  private readonly now: () => number;

  constructor(private readonly o: AppKWinOptions) {
    this.now = o.now ?? Date.now;
    this.parts = [
      windowsShown((w) => {
        // (a new window for KWin: its old id is another's, or none's; its key held for KWin's word that the old one went,
        // as a closed window's: show()'s re-map hides and shows it at once, and that word comes after)
        this.closing(w);
        this.shownAt.set(w, this.now());
      }),
      o.bus.onTell((word) => void this.heard(word)),
      o.bus.answer(async (word) => this.heard(word)),
      o.bus.onDidLose(() => this.lost()),
      o.bus.onDidChangeKWin(() => this.lost()),
    ];
  }

  dispose(): void {
    for (const part of this.parts) part.dispose();
    this.lost();
  }

  // A word from KWin's script, and the answer to it when it's an Ask
  private heard(said: unknown): KWinAnswer {
    const word = kwinWord(said);
    if (!word) {
      if (!this.said) this.o.log("KWin's script said something the app doesn't know: is it an older app's?");
      this.said = true;
      return {};
    }
    if (word.kind === "added") return this.added(word);
    const w = this.windowOf.get(word.id);
    if (word.kind === "gone") {
      if (!w) {
        // (closed by the app before KWin's word that it went: its place kept all the same)
        const closed = this.closed.get(word.id);
        this.closed.delete(word.id);
        if (closed && word.place) this.keep(closed, word.place);
        return {};
      }
      if (word.place) this.keep(w.place, word.place);
      this.forget(w);
      this.view(w, null);
    } else if (word.kind === "moved") {
      if (w) this.keep(w.place, word.place);
    } else if (w) {
      this.view(w, word.seen);
    }
    return {};
  }

  private added(word: Extract<KWinWord, { kind: "added" }>): KWinAnswer {
    const known = this.windowOf.get(word.id);
    if (known) {
      this.view(known, null); // (the script run again in the same KWin: seen, till it says)
      return {};
    }
    const now = this.now();
    const caption = simplified(word.caption);
    const titled = mappedWindows().filter((w) => !w.isClosed && !this.idOf.has(w) && simplified(w.title) === caption);
    const recent = word.existing ? titled : titled.filter((w) => now - (this.shownAt.get(w) ?? -Infinity) <= SHOWN_MS);
    // (none shown that recently: the one shown before AppKWin was, when it's alone; never one AppKWin saw shown, which
    // KWin has had since: its "added" may still be on its way, and this one another window's)
    const fits = recent.length > 0 ? recent : titled.filter((w) => !this.shownAt.has(w));
    if (fits.length !== 1) return {}; // (none, or two of one title: neither)
    const w = fits[0];
    this.windowOf.set(word.id, w);
    this.idOf.set(w, word.id);
    this.closes.set(w, w.onDidClose(() => this.closing(w)));
    return word.existing ? {} : this.answerFor(w.place);
  }

  // Where a window KWin just got goes: the place kept for it; a chat window with none, beside the dashboard; else
  // KWin's own place
  private answerFor(place: WindowPlace | undefined): KWinAnswer {
    if (!place) return {};
    const kept = place.kept.get(place.key);
    if (kept) {
      const { at: _at, ...where } = kept;
      return { place: where };
    }
    return place.beside ? { beside: { ...place.beside } } : {};
  }

  // Where a window is, as KWin's script told it, kept under its key with the app's time
  private keep(place: Pick<WindowPlace, "key" | "kept"> | undefined, where: Where): void {
    place?.kept.set(place.key, { ...where, at: this.now() });
  }

  // A mapped window closed, or mapped anew: its id forgotten, its place's key held for KWin's word that it went
  private closing(w: Win): void {
    const id = this.idOf.get(w);
    const place = w.place;
    if (id !== undefined && place) {
      this.closed.set(id, { key: place.key, kept: place.kept });
      for (const old of this.closed.keys()) {
        if (this.closed.size <= CLOSED_MAX) break;
        this.closed.delete(old);
      }
    }
    this.forget(w);
  }

  private forget(w: Win): void {
    this.closes.get(w)?.dispose();
    this.closes.delete(w);
    const id = this.idOf.get(w);
    if (id === undefined) return;
    this.idOf.delete(w);
    this.windowOf.delete(id);
  }

  // Every window seen again, no KWin id kept
  private lost(): void {
    this.closed.clear();
    const windows = [...this.idOf.keys()];
    for (const w of windows) this.forget(w);
    for (const w of windows) this.view(w, null);
  }

  private view(w: Win, seen: boolean | null): void {
    if (!w.isClosed && w.kwinSeen !== seen) w.viewed({ kwinSeen: seen });
  }
}

export interface StartKWinOptions {
  env: Readonly<NodeJS.ProcessEnv>;
  wayland: boolean;
  want: Omit<PlacesWant, "bus" | "place">;
  owners?: Event<OwnerChange>; // (the bus's names' owners, as the tray's watch hears them: KWin coming back)
  log(m: string): void;
  start?: typeof AppBus.start; // (the tests')
}

// On KDE: the app's name on the session bus, AppKWin on it, then KWin's script (see above); elsewhere nothing
export function startKWin(o: StartKWinOptions): Disposable {
  if (!placesWanted(o.wayland, o.env)) return { dispose: () => undefined };
  let disposed = false;
  let parts: Disposable[] = [];
  void (o.start ?? AppBus.start)(o.env, o.log).catch(() => null).then((bus) => {
    if (disposed) return bus?.dispose();
    const kwin = bus ? new AppKWin({ bus, log: o.log }) : undefined;
    const places = startPlaces(o.wayland, { want: { ...o.want, bus: bus ? APP_BUS : null }, env: o.env, log: o.log, owners: o.owners });
    parts = [places, kwin, bus].filter((p): p is NonNullable<typeof p> => !!p);
  });
  return {
    dispose: () => {
      disposed = true;
      for (const part of parts) part.dispose();
      parts = [];
    },
  };
}
