// The app's windows' places, kept across restarts: where each chat's window was,
// by the chat (its host and id, never its name: two chats of one name each have their own, and a renamed chat keeps
// its own), and the dashboard's, in the app's state file (ui.places). A place is where KWin had the window (its frame,
// its screen by name, maximized, full screen, on all desktops or activities, kept above or below: KWin's script tells
// it, core/src/platform/linux/windowPlaces.ts, as the window goes or as a move ends), or Electron's bounds on X11
// (app/src/main/chats.ts), with when it was kept (at).
// - At most PLACES_MAX chats: the one kept longest ago goes first. The dashboard's is never dropped. Nothing else drops
//   a chat's place: the app's main process has no list of chats to tell a gone chat by. A new chat's (its window's key
//   till it starts, UNSTARTED) is kept in memory only: no chat has that key after a restart.
// - One PlacesKept per state file (placesOf): the app's windows and KWin's word (app/src/main/kwin.ts) share it. It
//   reads the state once, then holds the places; each change is written at once (a move's end, a window that goes:
//   never more often than you move windows).

import type { Rect } from "./beside";
import type { StateFile } from "./stateFile";

export const PLACES_KEY = "ui.places";
export const PLACES_MAX = 50; // (chats' places kept; the dashboard's besides)

// Where a window is, as KWin's script tells it (maximize: KWin's maximizeMode, 1 vertically, 2 horizontally, 3 both;
// client: the window's own size, its frame less the title bar KWin draws, which the app makes it at on Wayland)
export interface Where {
  frame: Rect; screen: string; maximize: number; fullScreen: boolean;
  onAllDesktops: boolean; allActivities: boolean; keepAbove: boolean; keepBelow: boolean;
  client?: { width: number; height: number };
}

// A window's place as kept: where it was, and when (the app's clock, ms)
export interface KeptPlace extends Where { at: number }

export type PlaceKey = "dashboard" | `chat:${string}`; // (chat:<host>|<chat id or session id>, as the app's chat windows are keyed;
// another agent's chat chat:<host>|<profile>|<chat id>: shared/model.ts placeKeyOf)

export const chatPlaceKey = (chatKey: string): PlaceKey => `chat:${chatKey}`;

// (a new chat nothing started yet: the id ChatPanes.openNew gives it, "new-<ms>-<n>")
const UNSTARTED = /\|new-\d{10,}-\d+$/;

const finite = (n: unknown): n is number => typeof n === "number" && Number.isFinite(n);
const LIMIT = 1e6; // (a coordinate past this is no screen's)

// Where a window is, from what KWin's script said (or the state file held); undefined when it isn't one
export function whereOf(v: unknown): Where | undefined {
  if (!v || typeof v !== "object") return undefined;
  const p = v as Record<string, unknown>;
  const f = p.frame as Record<string, unknown> | null | undefined;
  if (!f || typeof f !== "object") return undefined;
  const { x, y, width, height } = f;
  if (!finite(x) || !finite(y) || !finite(width) || !finite(height) || width <= 0 || height <= 0) return undefined;
  if (Math.abs(x) > LIMIT || Math.abs(y) > LIMIT || width > LIMIT || height > LIMIT) return undefined;
  if (typeof p.screen !== "string" || !Number.isInteger(p.maximize) || (p.maximize as number) < 0 || (p.maximize as number) > 3) return undefined;
  const flag = (k: string) => p[k] === true;
  const c = p.client as Record<string, unknown> | null | undefined;
  const size = (n: unknown): n is number => finite(n) && n > 0 && n <= LIMIT;
  const client = c && typeof c === "object" && size(c.width) && size(c.height) ? { width: c.width, height: c.height } : undefined;
  return {
    frame: { x, y, width, height }, screen: p.screen.slice(0, 200), maximize: p.maximize as number, fullScreen: flag("fullScreen"),
    onAllDesktops: flag("onAllDesktops"), allActivities: flag("allActivities"), keepAbove: flag("keepAbove"), keepBelow: flag("keepBelow"),
    ...(client ? { client } : {}),
  };
}

// A kept place, as the state file holds it; undefined when it isn't one
export function keptPlace(v: unknown): KeptPlace | undefined {
  const where = whereOf(v);
  const at = (v as { at?: unknown } | undefined)?.at;
  return where && finite(at) ? { ...where, at } : undefined;
}

export class PlacesKept {
  private places: Record<string, KeptPlace> | undefined; // (read from the state once, at the first use)

  constructor(private readonly state: Pick<StateFile, "get" | "update">) {}

  get(key: PlaceKey): KeptPlace | undefined {
    const p = this.all()[key];
    return p ? { ...p, frame: { ...p.frame }, ...(p.client ? { client: { ...p.client } } : {}) } : undefined;
  }

  // Kept (written at once), the chats kept longest ago dropped past PLACES_MAX
  set(key: PlaceKey, p: KeptPlace): void {
    const kept = keptPlace(p);
    if (!kept) return;
    this.all()[key] = kept;
    this.prune();
  }

  // At most PLACES_MAX chats, the one kept longest ago dropped first; the dashboard's is never dropped. Written
  prune(): void {
    const all = this.all();
    const chats = Object.keys(all).filter((k) => k !== "dashboard" && !UNSTARTED.test(k)).sort((a, b) => all[b].at - all[a].at);
    for (const key of chats.slice(PLACES_MAX)) delete all[key];
    const kept = Object.fromEntries(Object.entries(all).filter(([k]) => !UNSTARTED.test(k)));
    void this.state.update(PLACES_KEY, kept).catch(() => undefined); // (a write that fails: the state says so)
  }

  private all(): Record<string, KeptPlace> {
    if (this.places) return this.places;
    const saved = this.state.get<unknown>(PLACES_KEY, undefined);
    const places: Record<string, KeptPlace> = {};
    if (saved && typeof saved === "object" && !Array.isArray(saved)) {
      for (const [key, value] of Object.entries(saved as Record<string, unknown>)) {
        const p = keptPlace(value);
        if (p && (key === "dashboard" || (key.startsWith("chat:") && key.length > 5 && !UNSTARTED.test(key)))) places[key] = p;
      }
    }
    this.places = places;
    return places;
  }
}

// The PlacesKept of a state file: one per file (AppChats', AppPages' and AppKWin's the same)
const ofState = new WeakMap<object, PlacesKept>();
export function placesOf(state: Pick<StateFile, "get" | "update">): PlacesKept {
  let kept = ofState.get(state);
  if (!kept) ofState.set(state, (kept = new PlacesKept(state)));
  return kept;
}
