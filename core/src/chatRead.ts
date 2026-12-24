// A chat's conversation as Talpy Chat reads it (pane.py --conversation), for every place that shows the chat: its own
// window (VS Code's tab or side bar view, the app's chat window) and, in the app, its tile in the chat area (each
// a Pane of chatPanes.ts). One read for all of them: the core reads a chat's conversation once while any of its
// surfaces is visible, and every surface gets the same result:
// - While any place shows the chat (its page ready, its surface visible), it's read once for each change, and every
//   place gets that answer: one that doesn't show it now too (its page keeps it, drawn once it's seen), one that opens
//   after it at once, with no read of its own. While none shows it, nothing is read: no look, no wait.
// - How far back it's read is what the place that wants the most wants (each place's own: Show Earlier doubles what it
//   sees, Latest takes its own back to the first length, leaving another's history as it is), so every place gets the
//   same answer; the stamp it has (--if-changed) and how far a window has shown it (--seen) are the chat's.
// - A bookmark further back than what's shown (--reach) is the place's that asked: its answer's reach (where to go, or
//   that it's gone) goes to that place alone; the others, and a place that opens later, get the conversation without it
//   (each keeps its own scroll).
// - The past view, a place's own: a bookmark further back than the newest LIMIT_MAX items (pane.py's reach says "far"),
//   or Show Earlier past them, shows the items around a message instead (pane.py --slice: read around where it is in
//   the file, once, as quick for a message 100,000 steps back as for one 100 back), PAST_ABOVE above a bookmark and
//   PAST_PAGE more at each Show Earlier or Show Later, LIMIT_MAX at most (the far end let go). Everything else in its
//   answers is the newest part's, read as ever (at LIMIT for it: it shows none of it): the working line, what it asks,
//   its context. Back at the newest (latest), or a bookmark in the newest part: the newest part again
// - Seen again after nobody saw it: read at once, asking what it did meanwhile (--away) for the places that show it now
//   (a place shown while another showed it all along has nothing to catch up on: no read). A place's first read asks
//   the same; a place nobody sees is never asked for.
// - load() is one read however many ask for it at once (a chat's window and its tile both told of the same change, by
//   the same emitter); a read under way when another is asked: once more, after it.
// - How it's read again as before, now for the chat rather than each place: the watcher (this computer's chats: pane.py
//   --conversation --wait, so what Claude writes shows at once), the looks (lookEvery), an SSH host's chat read when
//   its host's watcher says it was written there (loadWritten: at most once a gap, the last change of a burst too), its
//   turn beginning or ending (the dashboard's state).

import type { Backend } from "./agents/claudeCode/backend";
import type { ChatReader, ReadPlace } from "./chatReader";
import type { Dashboard } from "./dashboard";
import type { Disposable } from "./events";
import { findPaneRow } from "./shared/model";
import { madeOf, shownUpTo, sidesOf, stampFresher, type PaneItem } from "./shared/pane";

export const LIMIT = 120;
export const LIMIT_MAX = 2000;
export const PAST_ABOVE = 40; // (a bookmark the past view goes to: this many items above it)
export const PAST_PAGE = 500; // (Show Earlier, Show Later in the past view: this many more)

// A place's past view: the items around key (above it, below it), and whether the chat has more before and after
interface Past { key: string; items: Record<string, any>[]; earlier: boolean; later: boolean }

export type { ReadPlace };

// (what a reach's answer says of where to go: its asker's alone)
const REACHED = ["reach", "reached"];
const withoutReach = (answer: Record<string, any>) => Object.fromEntries(Object.entries(answer).filter(([k]) => !REACHED.includes(k)));

/** Show Earlier (earlier) or later in the past view, or into it from the newest part, from the items a place shows: the
 * items to read around the first one it shows (earlier) or its last, PAST_PAGE more that way, what it shows kept on the
 * other side up to LIMIT_MAX; none: no item to go from. ChatRead's and AcpRead's (agents/acp/read.ts) */
export function pastStep(items: readonly Record<string, any>[], earlier: boolean): { key: string; above: number; below: number } | null {
  const findable = (it: Record<string, any>) => typeof it.key === "string" && it.kind !== "made";
  let at = earlier ? items.findIndex(findable) : items.length - 1;
  if (!earlier) while (at >= 0 && !findable(items[at])) at--;
  if (at < 0) return null;
  const kept = Math.max(0, Math.min(earlier ? items.length - 1 - at : at, LIMIT_MAX - PAST_PAGE - 1));
  return earlier ? { key: items[at].key, above: PAST_PAGE, below: kept } : { key: items[at].key, above: kept, below: PAST_PAGE };
}

// What a read needs of its window: pane.py, the dashboard (its state, an SSH host's watcher, live mode), whether
// replies are suggested (--suggest), this computer's extra Claude folders
export interface ReadDeps {
  backend: Pick<Backend, "pane">;
  dash: Pick<Dashboard, "state" | "onState" | "liveHook"> & { hostWatched?(host: string, chat?: string): boolean };
  suggest(): boolean;
  configDirArgs(): string[];
}

export class ChatRead implements ChatReader {
  chaseUntil = 0; // (an SSH host's chat you sent something: read every second till it shows)
  // (an SSH host's chat its host's watcher says was written there: read at most once per gap, 5 s or twice the last
  // read, and the last change of a burst too; loadWritten)
  writtenGap = 5000;
  private items: PaneItem[] = []; // (the newest part's, as last read)
  private readonly places = new Set<ReadPlace>();
  private stamp = "";
  private readonly wants = new Map<ReadPlace, number>(); // (how far back each place wants it read)
  private reaching: { place: ReadPlace; key: string } | null = null; // (a bookmark further back, read for at the next read)
  private readonly awayFor = new Set<ReadPlace>(); // (the places whose next answer says what it did meanwhile: --away)
  private readonly pasts = new Map<ReadPlace, Past>(); // (the places that show a past view)
  private readonly pastAsks = new Map<ReadPlace, number>(); // (each place's newest slice asked: one answered after another, or after latest, is dropped)
  private answer: Record<string, any> | null = null; // (the last good one, without a reach: a place that opens after it gets it)
  private failed: Record<string, any> | null = null; // (the newest read's failure, shown with it till one goes well)
  private seen = false; // (a place showed it, at the last look)
  private seenAgain = false; // (it was seen again just now, after nobody saw it)
  private asked: Promise<void> | null = null; // (a read asked for, about to start)
  private loading = false;
  private loadAgain = false;
  private lastReadMs = 0;
  private writtenReadAt = 0;
  private writtenTimer: NodeJS.Timeout | undefined;
  private timer: NodeJS.Timeout | undefined;
  private watching = false;
  private watchFailures = 0;
  private readonly stopWatch = new AbortController(); // (aborted when it goes: its wait ends then)
  private shownUpTo = 0; // (how far a window has shown it: pane.py --seen, kept for every window and front end)
  private lastState: string | undefined; // (its state when the dashboard last told one)
  private readonly stateWatch: Disposable;
  private disposed = false;

  constructor(readonly host: string, readonly chatId: string, private readonly deps: ReadDeps) {
    this.lastState = this.stateNow();
    // its turn began or ended, it asks something: the conversation now
    this.stateWatch = deps.dash.onState(() => {
      const now = this.stateNow();
      if (this.lastState !== undefined && now !== this.lastState && this.seen) void this.load();
      this.lastState = now;
    });
  }

  private stateNow(): string {
    return findPaneRow(this.deps.dash.state(), this.host, this.chatId, true, "").session?.state ?? "done"; // (a Claude chat's: never an agent's of its id)
  }

  get empty(): boolean {
    return this.places.size === 0;
  }

  // How far back it's read: as far as the place that wants the most wants it
  get limit(): number {
    return Math.max(LIMIT, ...this.wants.values());
  }

  // The files and Read steps its places show as made: the newest part's, and each past view's
  get made(): ReturnType<typeof madeOf> {
    return madeOf([...this.items, ...[...this.pasts.values()].flatMap((p) => p.items as PaneItem[])]);
  }

  // A place that shows the chat now (its first answer says what it did since a window last showed it); one whose page
  // is ready gets the last answer at once
  join(place: ReadPlace): void {
    this.places.add(place);
    this.wants.set(place, LIMIT);
    this.awayFor.add(place);
    this.placeReady(place);
  }

  leave(place: ReadPlace): void {
    const before = this.limit;
    this.places.delete(place);
    this.wants.delete(place);
    this.awayFor.delete(place);
    this.pasts.delete(place);
    this.pastAsks.delete(place);
    if (this.reaching?.place === place) this.reaching = null;
    if (this.limit !== before) this.stamp = ""; // (the next read at the length the others want)
    this.viewChanged();
  }

  // Its page ready (or it joined): the last answer, if there's one, with nothing to catch up on while another place
  // shows the chat; then read, if this is the first place that shows it
  placeReady(place: ReadPlace): void {
    if (!place.reading || !this.places.has(place)) return;
    if (this.answer) {
      if (this.seen) this.awayFor.delete(place);
      place.show(this.shownTo(place, this.answer));
    }
    if (this.failed) place.show(this.failed);
    this.viewChanged();
  }

  // A place shown or hidden (or ready, or gone): seen again after nobody saw it, read at once (what it did meanwhile
  // asked for the places that show it), then looked at again as it's read; nobody sees it: no more reads. A place
  // shown while another shows it (not as the chat is seen again: its places told at once, as by one emitter) has
  // nothing to catch up on
  viewChanged(place?: ReadPlace): void {
    const now = [...this.places].some((p) => p.reading && p.visible);
    if (now === this.seen) {
      if (now && place?.visible && !this.seenAgain) this.awayFor.delete(place);
      return;
    }
    this.seen = now;
    if (now && this.answer) {
      for (const p of this.places) if (p.reading && p.visible) this.awayFor.add(p);
      this.seenAgain = true;
      queueMicrotask(() => void (this.seenAgain = false));
    }
    if (now) void this.load().finally(() => this.schedule());
    else this.schedule();
  }

  // Show Earlier (a place's): read twice as far back as it sees now; at the most the newest part shows, or in the past
  // view, PAST_PAGE more before what it shows (the past view's first item kept in sight by the page)
  more(place: ReadPlace): Promise<void> {
    if (!this.places.has(place)) return Promise.resolve();
    const past = this.pasts.get(place);
    if (past) return past.earlier ? this.pastFrom(place, past.items, true) : Promise.resolve();
    if (this.limit >= LIMIT_MAX && this.answer?.ok && this.answer.more && Array.isArray(this.answer.items))
      return this.pastFrom(place, this.answer.items, true);
    this.wants.set(place, Math.min(LIMIT_MAX, this.limit * 2));
    this.stamp = "";
    return this.load();
  }

  // Show Later (the past view's): PAST_PAGE more after what it shows
  later(place: ReadPlace): Promise<void> {
    const past = this.pasts.get(place);
    return past?.later && this.places.has(place) ? this.pastFrom(place, past.items, false) : Promise.resolve();
  }

  // A bookmark further back than what a place shows: read far enough back to show it (pane.py --reach), where to go
  // told to that place alone; further back than LIMIT_MAX items, the past view around it. In the past view: the
  // newest part again if it's there, else the past view around it
  reach(place: ReadPlace, key: string): Promise<void> {
    if (!this.places.has(place)) return Promise.resolve();
    if (this.pasts.has(place)) {
      if (this.answer?.ok && Array.isArray(this.answer.items) && this.answer.items.some((it: Record<string, any>) => it.key === key)) {
        this.endPast(place);
        place.show({ ...this.answer, reach: key, reached: "here" });
        return Promise.resolve();
      }
      return this.slice(place, key, PAST_ABOVE, PAST_PAGE - PAST_ABOVE, key);
    }
    this.reaching = { place, key };
    this.stamp = "";
    return this.load();
  }

  // (Show Earlier or later in the past view, or into it from the newest part: from the first item it shows (earlier)
  // or its last, one pane.py finds, PAST_PAGE more that way, what it shows kept on the other side up to LIMIT_MAX)
  private pastFrom(place: ReadPlace, items: Record<string, any>[], earlier: boolean): Promise<void> {
    const step = pastStep(items, earlier);
    return step ? this.slice(place, step.key, step.above, step.below) : Promise.resolve();
  }

  // The past view around key for a place (pane.py --slice): shown once read, with the newest part's answer for the
  // rest; reach: a bookmark gone to (the answer says where to go, or that it isn't in the chat any more)
  private async slice(place: ReadPlace, key: string, above: number, below: number, reach?: string): Promise<void> {
    const ask = (this.pastAsks.get(place) ?? 0) + 1;
    this.pastAsks.set(place, ask);
    const r = await this.sliceOf(key, above, below);
    if (this.disposed || !this.places.has(place) || this.pastAsks.get(place) !== ask) return;
    const base = this.answer?.ok ? this.answer : { ok: true, chatId: this.chatId };
    if (!r.ok || !r.found || !Array.isArray(r.items)) {
      // (not in the chat any more, or it couldn't be read: said to the page, the view as it was)
      if (reach) place.show({ ...this.shownTo(place, base), reach, reached: r.ok ? "gone" : "failed", ...(r.ok ? {} : { reachError: String(r.message ?? "") }) });
      return;
    }
    this.pasts.set(place, { key, items: r.items, earlier: !!r.earlier, later: !!r.later });
    if ((this.wants.get(place) ?? LIMIT) > LIMIT) { // (its newest part, which it doesn't show: as quick as at first)
      const before = this.limit;
      this.wants.set(place, LIMIT);
      if (this.limit !== before) {
        this.stamp = "";
        void this.load();
      }
    }
    place.show({ ...this.shownTo(place, base), ...(reach ? { reach, reached: "here" } : {}) });
  }

  // The items around key (pane.py --conversation --slice): the past view's, and what a search of the whole chat reads
  // (chatFind.ts) of what a place doesn't show
  sliceOf(key: string, above: number, below: number): Promise<Record<string, any>> {
    return this.deps.backend.pane([
      "--conversation", this.chatId, "--slice", key, "--above", String(above), "--below", String(below),
      "--by-name", ...this.profileArgs(), ...(this.host ? ["--host", this.host] : this.deps.configDirArgs()),
    ], this.host ? 60000 : 30000);
  }

  // What a place is shown of an answer: the newest part's, or its past view's items with the newest part's rest
  private shownTo(place: ReadPlace, answer: Record<string, any>): Record<string, any> {
    const past = this.pasts.get(place);
    if (!past || !answer.ok) return answer;
    return { ...withoutReach(answer), items: past.items, more: past.earlier, past: { key: past.key, later: past.later } };
  }

  // (the newest part again: a slice on its way dropped)
  private endPast(place: ReadPlace): void {
    this.pasts.delete(place);
    this.pastAsks.set(place, (this.pastAsks.get(place) ?? 0) + 1);
  }

  // Back at the newest (a place's ↓ Latest, or a key past the last message): it wants it read as at first again, so
  // each read after is as quick as before (2000 items took 0.4 s a read, each time Claude wrote a line); its reach on
  // its way given up. Read again only if that shortens the read (another place may want more of it)
  latest(place: ReadPlace): Promise<void> {
    const reached = this.reaching?.place === place;
    if (this.pasts.has(place) || this.pastAsks.has(place)) { // (the past view, or one on its way: the newest part again)
      const shown = this.pasts.has(place);
      this.endPast(place);
      if (shown && this.answer && place.reading) place.show(this.answer);
    }
    if ((this.wants.get(place) ?? LIMIT) <= LIMIT && !reached) return Promise.resolve();
    const before = this.limit;
    this.wants.set(place, LIMIT);
    if (reached) this.reaching = null;
    if (this.limit === before && !reached) return Promise.resolve();
    this.stamp = "";
    return this.load();
  }

  // Your message went: read now (the watcher has it already, as it's written; an SSH host's chat now); an SSH host's
  // chat (chase) every second for 10 s, till it shows, as Plasma does
  async sent(chase: boolean): Promise<void> {
    if (chase) this.chaseUntil = Date.now() + 10000;
    await this.load();
    if (this.chaseUntil) this.schedule();
  }

  // Read whole again (with or without how its turn ended: suggested replies turned on or off)
  readWhole(): Promise<void> {
    this.stamp = "";
    return this.load();
  }

  // Read it (once for every ask made before the next microtask: what tells its places of a change tells them all at
  // once, as an emitter does)
  load(): Promise<void> {
    if (this.disposed) return Promise.resolve();
    this.asked ??= new Promise<void>((done) => queueMicrotask(() => {
      this.asked = null;
      void this.read().finally(done);
    }));
    return this.asked;
  }

  // The conversation, again while it shows (often for this computer's chats; with live mode it's read at each step,
  // so this is a fallback)
  schedule(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = undefined;
    if (this.disposed || !this.seen) return; // (nobody sees it: the reading stops)
    this.timer = setTimeout(() => void this.load().finally(() => this.schedule()), this.lookEvery());
  }

  // How often it looks: with the watcher, only for what it can't see, a moment it wasn't running. An SSH host's chat:
  // every minute while its host's watcher says when it's written there (dash.onHostChanged; each read sends the
  // script there), else every 5 s, and every second just after you sent it something, till that shows
  // (chaseUntil)
  lookEvery(): number {
    if (this.host) return this.deps.dash.hostWatched?.(this.host, this.chatId) ? 60000 : Date.now() < this.chaseUntil ? 1000 : 5000;
    return this.watchFailures === 0 && this.watching ? 15000 : this.deps.dash.liveHook ? 5000 : 1500;
  }

  // An SSH host's chat its host's watcher says was written there: read at most once every writtenGap, or twice as
  // long as the last read took, and the last change of a burst too. While Claude works it's written up to every 0.4 s,
  // and each read sends the script there (~216 KB) and brings the chat back. (A read asked for already covers it)
  loadWritten(): void {
    if (this.disposed || this.writtenTimer || this.asked) return;
    const wait = this.writtenReadAt + Math.max(this.writtenGap, 2 * this.lastReadMs) - Date.now();
    if (wait > 0) {
      // (unseen meanwhile: read when it's seen again, as viewChanged does)
      this.writtenTimer = setTimeout(() => ((this.writtenTimer = undefined), this.seen && this.loadWritten()), wait);
      return;
    }
    this.writtenReadAt = Date.now();
    void this.load();
  }

  private profileArgs(): string[] {
    const profile = [...this.places][0]?.profileDir;
    return profile ? ["--profile", profile] : [];
  }

  // (how far a window has shown it, with each read: pane.py keeps it before the read and its wait)
  private seenArgs(): string[] {
    return this.shownUpTo > 0 ? ["--seen", String(this.shownUpTo)] : [];
  }

  private async read(): Promise<void> {
    if (this.disposed) return;
    if (this.loading) {
      this.loadAgain = true; // (something changed while it was read: read it again then)
      return;
    }
    this.loading = true;
    // (what it did meanwhile: for the places that show it now and want it)
    const away = [...this.awayFor].filter((p) => this.places.has(p) && p.reading && p.visible);
    const asked = Date.now();
    try {
      const r = await this.deps.backend.pane([
        "--conversation", this.chatId, "--limit", String(this.limit),
        ...(this.reaching ? ["--reach", this.reaching.key] : this.stamp ? ["--if-changed", this.stamp] : []),
        ...(this.deps.suggest() ? ["--suggest"] : []), ...this.seenArgs(), ...(away.length ? ["--away", "--catch-up"] : []),
        "--by-name", ...this.profileArgs(), ...(this.host ? ["--host", this.host] : this.deps.configDirArgs()),
      ], this.host ? 60000 : 30000);
      if (this.disposed) return;
      if (r.ok) for (const p of away) {   // (asked till it's answered: what it did since, or nothing new since it showed)
        this.awayFor.delete(p);
        if (r.unchanged || !this.places.has(p)) continue;
        p.away(r.away ?? null);
        // (read back to where you left it, more than the newest LIMIT items ago: what it wants now, taken first, so
        // its stamp is one to show, as a reach's)
        if (r.away && typeof r.limit === "number" && r.limit > (this.wants.get(p) ?? LIMIT) && !this.pasts.has(p))
          this.wants.set(p, Math.min(LIMIT_MAX, r.limit));
      }
      if (r.ok && r.unchanged) {
        if (this.failed && this.answer) this.show(this.answer); // (one before it failed: the conversation as it is, its error gone)
        return void this.watch(); // (seen again, nothing new: it waits on it again)
      }
      // (a chat just started has no transcript for a moment: your message shows meanwhile)
      const started = Math.max(0, ...[...this.places].map((p) => p.startedAt));
      if (!r.ok && r.missing && started && Date.now() - started < 60000) return;
      if (this.take(r) && r.ok) this.chaseUntil = 0; // (something new: your message, or what Claude writes)
    } finally {
      this.loading = false;
      this.lastReadMs = Date.now() - asked;
      if (this.loadAgain) {
        this.loadAgain = false;
        if (!this.disposed) void this.read();
      }
    }
    void this.watch();
  }

  // A read's answer, or the watcher's (not one read before what's shown: stampFresher), to every place; where a reach
  // goes, to the place that asked alone
  private take(r: Record<string, any>): boolean {
    // (a reach's answer was read for the limit it needed: what its place wants now, taken first, so its stamp is one to
    // show; not one given up since, back at the newest: "latest")
    const reaching = this.reaching;
    let reacher: ReadPlace | null = null;
    if (r.ok && reaching && typeof r.reach === "string" && r.reach === reaching.key && typeof r.limit === "number" && r.limit > 0) {
      if (this.places.has(reaching.place)) this.wants.set(reaching.place, Math.min(LIMIT_MAX, r.limit));
      this.reaching = null;
      // (further back than the newest part goes: the past view around it, where to go said with it)
      if (r.reached === "far" && this.places.has(reaching.place))
        void this.slice(reaching.place, reaching.key, PAST_ABOVE, PAST_PAGE - PAST_ABOVE, reaching.key);
      else reacher = reaching.place;
    }
    if (!r.ok) this.reaching = null;
    if (r.ok && !stampFresher(r.stamp, this.stamp, this.limit)) return false;
    if (r.ok && typeof r.stamp === "string") this.stamp = r.stamp;
    if (r.ok && Array.isArray(r.items)) {
      this.items = r.items; // (what a place may unfold: made)
      this.shownUpTo = shownUpTo(r.items, this.shownUpTo);
    }
    // (its side questions, each only as what it can be)
    const sides = r.ok && r.sides !== undefined
      ? { sides: sidesOf(r.sides), sidesV: typeof r.sidesV === "number" && Number.isFinite(r.sidesV) ? r.sidesV : 0 } : {};
    const answer = r.ok ? { ...r, more: !!r.more, ...sides } : r;
    this.show(withoutReach(answer), reacher, answer);
    return true;
  }

  // An answer to every place (whole: the reach's, to the place it's for), kept for the ones that open after it: a good one
  // in place of the last, and of a failure since; a failure beside it
  private show(shared: Record<string, any>, reacher: ReadPlace | null = null, whole = shared): void {
    if (shared.ok) this.answer = shared;
    this.failed = shared.ok ? null : shared;
    for (const p of this.places) if (p.reading) p.show(p === reacher ? whole : this.shownTo(p, shared));
  }

  // The watcher: a chat of this computer is read the moment its transcript changes (pane.py --conversation --wait: it
  // waits for that, up to 50 s, then again), so your message and what Claude writes show at once, not at the next
  // look. Not for an SSH host's: its host's watcher says when it's written there (dash.onHostChanged), so the script
  // goes there once per change, not with every look. Three failures in a row: looks only
  private async watch(): Promise<void> {
    if (this.watching || this.host || this.disposed || !this.stamp || this.watchFailures >= 3) return;
    this.watching = true;
    try {
      // (a pause that doesn't keep VS Code's extension host, or a test, from ending)
      const pause = (ms: number) => new Promise<void>((done) => setTimeout(done, ms).unref?.());
      while (!this.disposed && this.seen && this.stamp && this.watchFailures < 3) {
        const limit = this.limit;
        const stamp = this.stamp;
        const asked = Date.now();
        const r = await this.deps.backend.pane([
          "--conversation", this.chatId, "--limit", String(limit), "--if-changed", stamp, "--wait", "50", ...(this.deps.suggest() ? ["--suggest"] : []),
          ...this.seenArgs(), "--by-name", ...this.profileArgs(), ...this.deps.configDirArgs(),
        ], 70000, this.stopWatch.signal);
        if (this.disposed) return;
        if (!r.ok) {
          this.watchFailures += 1;
          await pause(5000);
          continue;
        }
        this.watchFailures = 0;
        const changed = !r.unchanged && typeof r.stamp === "string" && r.stamp !== stamp;
        // (one read for another length, Show Earlier meanwhile: read again)
        if (changed && !this.take(r)) void this.load();
        // (an answer at once is paced: a change that came meanwhile, the next ask a moment later; nothing new, a
        // pane.py that doesn't wait, an old one on the way: in 5 s. Never again and again)
        const spent = Date.now() - asked;
        if (spent < 250) await pause(changed ? 250 - spent : 5000);
      }
    } finally {
      this.watching = false;
    }
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.places.clear();
    if (this.timer) clearTimeout(this.timer);
    this.timer = undefined;
    if (this.writtenTimer) clearTimeout(this.writtenTimer);
    this.writtenTimer = undefined;
    this.stopWatch.abort(); // (its wait for news ends now, not up to 50 s on)
    this.stateWatch.dispose();
  }
}
