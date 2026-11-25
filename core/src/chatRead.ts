// A chat's conversation as Talpy Chat reads it (pane.py --conversation), for every place that shows the chat: its own
// window (VS Code's tab or side bar view, the app's chat window) and, in the app, its tile in the chat area (Task 19c:
// each a Pane of chatPanes.ts). One read for all of them (Task 22, the 19c review's ruling: "the core reads a chat's
// conversation once while any of its surfaces is visible, and both surfaces get the same result"):
// - While any place shows the chat (its page ready, its surface visible), it's read once for each change, and every
//   place gets that answer: one that doesn't show it now too (its page keeps it, drawn once it's seen), one that opens
//   after it at once, with no read of its own. While none shows it, nothing is read: no look, no wait.
// - What a read asks is the chat's, so its places can't ask for different answers: how far back (Show earlier doubles
//   it, a bookmark's --reach, Latest back at the first length), the stamp it has (--if-changed), how far a window has
//   shown it (--seen).
// - Seen again after nobody saw it: read at once, asking what it did meanwhile (--away) for the places that show it now
//   (a place shown while another showed it all along has nothing to catch up on: no read). A place's first read asks
//   the same.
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
  awayNext: boolean; // (its next answer says what the chat did since a window last showed it: --away)
  show(answer: Record<string, any>): void; // the conversation, to its page
  away(away: unknown): void; // what the chat did meanwhile, to its page
}

// What a read needs of its window: pane.py, the dashboard (its state, an SSH host's watcher, live mode), whether
// replies are suggested (--suggest), this computer's extra Claude folders
export interface ReadDeps {
  backend: Pick<Backend, "pane">;
  dash: Pick<Dashboard, "state" | "onState" | "liveHook"> & { hostWatched?(host: string, chat?: string): boolean };
  suggest(): boolean;
  configDirArgs(): string[];
}

export class ChatRead implements Disposable {
  stamp = "";
  limit = LIMIT;
  reachKey = ""; // (a bookmark further back than what's shown, read far enough back for at the next read)
  chaseUntil = 0; // (an SSH host's chat you sent something: read every second till it shows)
  // (an SSH host's chat its host's watcher says was written there: read at most once per gap, 5 s or twice the last
  // read, and the last change of a burst too; loadWritten)
  writtenGap = 5000;
  made: ReturnType<typeof madeOf> = madeOf([]); // (the files and Read steps the conversation shows as made)
  private readonly places = new Set<ReadPlace>();
  private answer: Record<string, any> | null = null; // (the last one shown: a place that opens after it gets it)
  private seen = false; // (a place showed it, at the last look)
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

  // A place that shows the chat now; one whose page is ready gets the last answer at once
  join(place: ReadPlace): void {
    this.places.add(place);
    this.placeReady(place);
  }

  leave(place: ReadPlace): void {
    this.places.delete(place);
    this.viewChanged();
  }

  // Its page ready (or it joined): the last answer, if there's one, with nothing to catch up on while another place
  // shows the chat; then read, if this is the first place that shows it
  placeReady(place: ReadPlace): void {
    if (!place.reading || !this.places.has(place)) return;
    if (this.answer) {
      if (this.seen) place.awayNext = false;
      place.show(this.answer);
    }
    this.viewChanged();
  }

  // A place shown or hidden (or ready, or gone): seen again after nobody saw it, read at once (what it did meanwhile
  // asked for the places that show it), then looked at again as it's read; nobody sees it: no more reads
  viewChanged(): void {
    const now = [...this.places].some((p) => p.reading && p.visible);
    if (now === this.seen) return;
    this.seen = now;
    if (now && this.answer) for (const p of this.places) if (p.reading && p.visible) p.awayNext = true;
    if (now) void this.load().finally(() => this.schedule());
    else this.schedule();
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
    const away = [...this.places].filter((p) => p.reading && p.awayNext);
    const asked = Date.now();
    try {
      const r = await this.deps.backend.pane([
        "--conversation", this.chatId, "--limit", String(this.limit),
        ...(this.reachKey ? ["--reach", this.reachKey] : this.stamp ? ["--if-changed", this.stamp] : []),
        ...(this.deps.suggest() ? ["--suggest"] : []), ...this.seenArgs(), ...(away.length ? ["--away"] : []),
        ...this.profileArgs(), ...(this.host ? ["--host", this.host] : this.deps.configDirArgs()),
      ], this.host ? 60000 : 30000);
      if (this.disposed) return;
      for (const p of away) {   // (asked once: what it did since, or nothing new since it showed)
        p.awayNext = false;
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

  // A read's answer, or the watcher's (not one read before what's shown: stampFresher), to every place
  private take(r: Record<string, any>): boolean {
    // (a reach's answer was read for the limit it needed: taken first, so its stamp is one to show; not one given up
    // since, back at the newest: "latest")
    if (r.ok && typeof r.reach === "string" && r.reach === this.reachKey && typeof r.limit === "number" && r.limit > 0) {
      this.limit = Math.min(LIMIT_MAX, r.limit);
      this.reachKey = "";
    }
    if (!r.ok) this.reachKey = "";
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
    this.answer = answer;
    for (const p of this.places) if (p.reading) p.show(answer);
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
