// A chat's conversation as Talpy Chat reads it (pane.py --conversation), for every place that shows the chat: its own
// window (VS Code's tab or side bar view, the app's chat window) and, in the app, its tile in the chat area (Task 19c:
// each a Pane of chatPanes.ts). One read for all of them (Task 22, the 19c review's ruling: "the core reads a chat's
// conversation once while any of its surfaces is visible, and both surfaces get the same result"):
// - While any place shows the chat (its page ready, its surface visible), it's read once for each change, and every
//   place gets that answer: one that doesn't show it now too (its page keeps it, drawn once it's seen), one that opens
//   after it at once, with no read of its own. While none shows it, nothing is read: no look, no wait.
// - How far back it's read is what the place that wants the most wants (each place's own: Show earlier doubles what it
//   sees, Latest takes its own back to the first length, leaving another's history as it is), so every place gets the
//   same answer; the stamp it has (--if-changed) and how far a window has shown it (--seen) are the chat's.
// - A bookmark further back than what's shown (--reach) is the place's that asked: its answer's reach (where to go, or
//   that it's gone) goes to that place alone; the others, and a place that opens later, get the conversation without it
//   (each keeps its own scroll: the 22 review).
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
import type { Dashboard } from "./dashboard";
import type { Disposable } from "./events";
import { findPaneRow } from "./shared/model";
import { madeOf, shownUpTo, sidesOf, stampFresher } from "./shared/pane";

export const LIMIT = 120;
export const LIMIT_MAX = 2000;

// A place that shows the chat (a Pane: its window's, its tile's)
export interface ReadPlace {
  readonly visible: boolean; // (its surface shows it, and it isn't closed)
  readonly reading: boolean; // (its page listens, and it has a chat to read: not a new one that hasn't started)
  readonly profileDir: string;
  readonly startedAt: number; // (a new chat it started: its transcript may not be there for a moment)
  show(answer: Record<string, any>): void; // the conversation, to its page
  away(away: unknown): void; // what the chat did meanwhile, to its page
}

// (what a reach's answer says of where to go: its asker's alone)
const REACHED = ["reach", "reached"];
const withoutReach = (answer: Record<string, any>) => Object.fromEntries(Object.entries(answer).filter(([k]) => !REACHED.includes(k)));

// What a read needs of its window: pane.py, the dashboard (its state, an SSH host's watcher, live mode), whether
// replies are suggested (--suggest), this computer's extra Claude folders
export interface ReadDeps {
  backend: Pick<Backend, "pane">;
  dash: Pick<Dashboard, "state" | "onState" | "liveHook"> & { hostWatched?(host: string, chat?: string): boolean };
  suggest(): boolean;
  configDirArgs(): string[];
}

export class ChatRead implements Disposable {
  chaseUntil = 0; // (an SSH host's chat you sent something: read every second till it shows)
  // (an SSH host's chat its host's watcher says was written there: read at most once per gap, 5 s or twice the last
  // read, and the last change of a burst too; loadWritten)
  writtenGap = 5000;
  made: ReturnType<typeof madeOf> = madeOf([]); // (the files and Read steps the conversation shows as made)
  private readonly places = new Set<ReadPlace>();
  private stamp = "";
  private readonly wants = new Map<ReadPlace, number>(); // (how far back each place wants it read)
  private reaching: { place: ReadPlace; key: string } | null = null; // (a bookmark further back, read for at the next read)
  private readonly awayFor = new Set<ReadPlace>(); // (the places whose next answer says what it did meanwhile: --away)
  private answer: Record<string, any> | null = null; // (the last one shown, without a reach: a place that opens after it gets it)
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
    return findPaneRow(this.deps.dash.state(), this.host, this.chatId).session?.state ?? "done";
  }

  get empty(): boolean {
    return this.places.size === 0;
  }

  // How far back it's read: as far as the place that wants the most wants it
  get limit(): number {
    return Math.max(LIMIT, ...this.wants.values());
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
      place.show(this.answer);
    }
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

  // Show earlier (a place's): read twice as far back as it sees now
  more(place: ReadPlace): Promise<void> {
    if (!this.places.has(place)) return Promise.resolve();
    this.wants.set(place, Math.min(LIMIT_MAX, this.limit * 2));
    this.stamp = "";
    return this.load();
  }

  // A bookmark further back than what a place shows: read far enough back to show it (pane.py --reach), where to go
  // told to that place alone
  reach(place: ReadPlace, key: string): Promise<void> {
    if (!this.places.has(place)) return Promise.resolve();
    this.reaching = { place, key };
    this.stamp = "";
    return this.load();
  }

  // Back at the newest (a place's ↓ Latest, or a key past the last message): it wants it read as at first again, so
  // each read after is as quick as before (2000 items took 0.4 s a read, each time Claude wrote a line); its reach on
  // its way given up. Read again only if that shortens the read (another place may want more of it)
  latest(place: ReadPlace): Promise<void> {
    const reached = this.reaching?.place === place;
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
  // script there, 2026-11-22), else every 5 s, and every second just after you sent it something, till that shows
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
        ...(this.deps.suggest() ? ["--suggest"] : []), ...this.seenArgs(), ...(away.length ? ["--away"] : []),
        ...this.profileArgs(), ...(this.host ? ["--host", this.host] : this.deps.configDirArgs()),
      ], this.host ? 60000 : 30000);
      if (this.disposed) return;
      for (const p of away) {   // (asked once: what it did since, or nothing new since it showed)
        this.awayFor.delete(p);
        if (r.ok && !r.unchanged && this.places.has(p)) p.away(r.away ?? null);
      }
      if (r.ok && r.unchanged) return void this.watch(); // (seen again, nothing new: it waits on it again)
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
      reacher = reaching.place;
    }
    if (!r.ok) this.reaching = null;
    if (r.ok && !stampFresher(r.stamp, this.stamp, this.limit)) return false;
    if (r.ok && typeof r.stamp === "string") this.stamp = r.stamp;
    if (r.ok && Array.isArray(r.items)) {
      this.made = madeOf(r.items); // (what a place may unfold: madeOf)
      this.shownUpTo = shownUpTo(r.items, this.shownUpTo);
    }
    // (at the most a place shows: no Show earlier, it says so instead)
    const capped = r.ok && !!r.more && this.limit >= LIMIT_MAX;
    // (its side questions, each only as what it can be)
    const sides = r.ok && r.sides !== undefined
      ? { sides: sidesOf(r.sides), sidesV: typeof r.sidesV === "number" && Number.isFinite(r.sidesV) ? r.sidesV : 0 } : {};
    const answer = r.ok ? { ...r, more: !!r.more && !capped, capped, ...sides } : r;
    const shared = withoutReach(answer);
    this.answer = shared;
    for (const p of this.places) if (p.reading) p.show(p === reacher ? answer : shared);
    return true;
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
          ...this.seenArgs(), ...this.profileArgs(), ...this.deps.configDirArgs(),
        ], 70000, this.stopWatch.signal);
        if (this.disposed) return;
        if (!r.ok) {
          this.watchFailures += 1;
          await pause(5000);
          continue;
        }
        this.watchFailures = 0;
        const changed = !r.unchanged && typeof r.stamp === "string" && r.stamp !== stamp;
        // (one read for another length, Show earlier meanwhile: read again)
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
