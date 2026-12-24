// Talpy Chat reading a coding agent's chat: the conversation every place that shows it gets (its window's pane, its
// tile's), as ChatRead gives Claude's chats from pane.py, but from the ACP host's chat in memory (items.ts's items of
// its state), so nothing is read from a file or run.
// - A page of it, as pane.py has Claude's: the newest LIMIT items, Show Earlier twice as many (LIMIT_MAX at most), a
//   bookmark further back read back to it, the past view (chatRead.ts) around a message further back than that. All
//   of it is in memory: each answers at once.
// - Each item cut as pane.py cuts Claude's (its words at TEXT_CHARS, a step's title, input and output at DETAIL_CHARS
//   and DETAIL_LINES, its change at EDIT_DIFF_LINES), the changes of one answer at DIFF_BUDGET lines, the newest whole:
//   a chat's items can hold megabytes (a step's output, its changes).
// - Sent again as the host says the chat changed: once per TICK_MS at most (a reply streams in many small updates),
//   only while a place shows it (shown again: at once), and nothing when what it would send is what it sent.
// - Shown again after nobody saw it: what it did meanwhile (away.ts), read back to where you left it.
// - The files it made or names have lines, as Claude's do (made.ts: found where the chat runs, a moment after what names
//   them ended), and a picture it sent as its bytes, in memory (picture).
// - The host is told a window shows the chat (AcpHost.showing) from the first place's join till the last one leaves:
//   its agent's process doesn't end for being idle meanwhile.
// - A chat that closed (it left the host's list) keeps its conversation as it was then, closed, with nothing asked.
// - A chat being opened again (Recent chats: chatPanes.ts agentOpen) shows once the host has it (its history replayed
//   into it as it comes); one that couldn't be opened says why.
// - One the host hasn't had since Talpy Den started (a kept tile's, a window's restored): said closed, with its title
//   as Talpy Den knows it, and its Reopen (Conversation.reopen), which opens it as Recent chats does; a message does too.
//   One that didn't open says why beside its Reopen, unless trying again can't help (the agent can't reopen chats).
// - Its Review tab: the files its finished steps changed (items.ts reviewOf), each cut as pane.py cuts Claude's.
// The core loads this only as a chat of an agent opens in a pane (chatPanes.ts readFor).

import { homedir } from "node:os";
import type { AcpAgentId, Capabilities } from "../../agents";
import { LIMIT, LIMIT_MAX, PAST_ABOVE, PAST_PAGE, pastStep } from "../../chatRead";
import type { ChatReader, ReadPlace } from "../../chatReader";
import type { Disposable } from "../../events";
import { shortLine } from "../../shared/model";
import { CLOSED_CHAT, compactBy, linkShown, madeOf, type Asks, type ContextLeft, type Conversation, type PaneItem, type ReviewAnswer, type ReviewFile } from "../../shared/pane";
import type { PermissionAsk } from "../../shared/types";
import { agentInfo } from "../info";
import { awayOf, lastReplyOf, lookedAway } from "./away";
import { modelOption, shownOptions, type AcpChatState } from "./chat";
import type { AcpAsk, AcpChatView, AcpHost } from "./host";
import { chatKeyOf, ownKeyOf, profileDirOf } from "./ids";
import { moreChanges, reviewOf, toPaneItems, type ReviewedFile } from "./items";
import { machineKey, machineOf } from "./machine";
import { AcpMade } from "./made";
import { costOf, fileLabel, nameOf, permissionOf, planShown, rowText, saysLine } from "./status";

export const TICK_MS = 16; // (an animation frame: what the page draws at most)
/** pane.py's, by its names (a test reads them there): the items a page gets at first and at most; the items above a
 * message a bookmark goes to; a prompt's or a reply's words; a step's input and output, unfolded; an edit's change in
 * the chat, all the changes of one answer (the newest first: older ones keep a glimpse), and each of their lines */
export const PANE_CAPS = Object.freeze({
  PANE_ITEMS: LIMIT, PANE_ITEMS_MAX: LIMIT_MAX, REACH_ABOVE: 3, TEXT_CHARS: 20000, DETAIL_CHARS: 1200, DETAIL_LINES: 24,
  EDIT_DIFF_LINES: 40, DIFF_BUDGET: 600, DIFF_GLIMPSE: 6, DIFF_LINE_CHARS: 500,
});
/** talpy_den.py's, by its names: of a file's change in the Review tab */
export const REVIEW_CAPS = Object.freeze({ DIFF_LINES: 400, DIFF_CHARS: 60000 });
const { REACH_ABOVE, TEXT_CHARS, DETAIL_CHARS, DETAIL_LINES, EDIT_DIFF_LINES, DIFF_BUDGET, DIFF_GLIMPSE, DIFF_LINE_CHARS } = PANE_CAPS;
const { DIFF_LINES: REVIEW_LINES, DIFF_CHARS: REVIEW_CHARS } = REVIEW_CAPS;
const ASK_TAIL = 8000; // (of a reply: replies.py ASK_TAIL)
const ASKS = /[?？؟]/; // (its last paragraph asks something: replies.py QMARK, looked for before pane.py is)
const TITLE_CHARS = 72; // (a commit message's first line)
const NOT_OPEN = "This chat isn't open anymore.";
const NO_AGENTS = "Coding agents aren't available here.";

export interface AcpReadDeps {
  agentName: string;
  agentIcon: string | null;
  capabilities: Readonly<Capabilities>;
  title?: () => string | null; // (the chat's title as Talpy Den knows it, its record's: said while the host hasn't the chat)
  suggest?: () => boolean; // (Suggest replies is on)
  asks?: (reply: string) => Promise<Asks | null>; // (the question a reply ends with, as chips: pane.py --asks)
  named?: (said: string) => Promise<Record<string, any>>; // (the lines of the files it made or names: pane.py --named, where it runs)
}

// A place's past view: the items around key, and whether the chat has more before and after (chatRead.ts's)
interface Past { key: string; items: PaneItem[]; earlier: boolean; later: boolean }
// pane.py --slice's answer
type Slice = { ok: true; key: string; found: false } | { ok: true; key: string; found: true; items: PaneItem[]; earlier: boolean; later: boolean }
  | { ok: false; message: string };

const done = Promise.resolve();

// An ask as its chat's page shows it: a row's (permissionOf), with a link's whole address (linkShown) under its "Opens
// <host>", and all of a plan or of what it says; the notification, from the row's, has the host only, and their start
function askShown(ask: AcpAsk): PermissionAsk {
  const p = permissionOf(ask);
  return ask.url ? { ...p, link: linkShown(ask.url) } : ask.plan ? { ...p, plan: planShown(ask, true) }
    : ask.says ? { ...p, args: [...p.args!.slice(0, -1), saysLine(ask.says, true)] } : p;
}

export class AcpRead implements ChatReader {
  private readonly files: AcpMade | null;
  private readonly places = new Set<ReadPlace>();
  private readonly wants = new Map<ReadPlace, number>(); // (how far back each place wants it)
  private readonly pasts = new Map<ReadPlace, Past>();
  private answer: Conversation | null = null; // (the last one sent, without a reach)
  private view: AcpChatView | undefined; // (the chat as the host last had it: one that closed keeps its conversation)
  private seen = false; // (a place shows it)
  private timer: ReturnType<typeof setTimeout> | undefined;
  private shownToHost: Disposable | null = null;
  private readonly heard: Disposable;
  private disposed = false;
  private opens = 0; // (opens of it going on: opening)
  private failed: { message: string; final: boolean } | null = null; // (why the last one didn't open, while the host hasn't the chat)
  private asked: { reply: string; asks: Asks | null } | null = null; // (the last reply that ended with a question, by its entry and length: its chips)

  constructor(private readonly host: AcpHost, readonly chatKey: string, private readonly deps: AcpReadDeps) {
    this.heard = host.events((e) => {
      if (e.type === "changed" && e.chatKey === chatKey) this.soon();
    });
    this.files = deps.named ? new AcpMade(deps.named, () => this.soon()) : null;
  }

  // The files and pictures its places show lines of: the newest part's, and each past view's
  get made(): ReturnType<typeof madeOf> {
    return madeOf([...(this.answer?.items ?? []), ...[...this.pasts.values()].flatMap((p) => p.items)]);
  }

  // A picture the agent sent as its bytes, by the id its line has (its step), while a place shows that line
  picture(id: string): { name: string; mime: string; data: string } | null {
    const p = this.made.steps.has(id) ? this.view?.state.pictures.get(id) : undefined;
    return p && p.data !== null ? { name: p.name, mime: p.mime, data: p.data } : null;
  }

  get empty(): boolean {
    return this.places.size === 0;
  }

  // How far back it's made: as far as the place that wants the most wants it
  private get limit(): number {
    return Math.max(LIMIT, ...this.wants.values());
  }

  join(place: ReadPlace): void {
    this.places.add(place);
    this.wants.set(place, LIMIT);
    this.shownToHost ??= this.host.showing(this.chatKey);
    this.placeReady(place);
  }

  leave(place: ReadPlace): void {
    const before = this.limit;
    this.places.delete(place);
    this.wants.delete(place);
    this.pasts.delete(place);
    if (!this.places.size) this.letGo();
    this.viewChanged();
    if (this.limit !== before && this.seen) this.send(true); // (the others' length: as quick as they want it)
  }

  // Its page ready (or it joined): the conversation now if nobody saw it till now (to every place), else the last one
  // made (at most a tick old)
  placeReady(place: ReadPlace): void {
    if (!place.reading || !this.places.has(place)) return;
    if (!this.seen && this.see()) return;
    if (this.answer) place.show(this.shownTo(place, this.answer));
  }

  // Shown again after nobody saw it: made at once (what changed meanwhile); nobody sees it: nothing made (any place's
  // change: whether one shows it at all)
  viewChanged(_place?: ReadPlace): void {
    this.see();
  }

  // Show Earlier: twice as far back; at LIMIT_MAX, or in the past view, the past view PAST_PAGE further back
  more(place: ReadPlace): Promise<void> {
    if (!this.places.has(place)) return done;
    const past = this.pasts.get(place);
    if (past) {
      if (past.earlier) this.pastFrom(place, past.items, true);
    } else if (this.limit >= LIMIT_MAX && this.answer?.ok && this.answer.more && this.answer.items) {
      this.pastFrom(place, this.answer.items, true);
    } else {
      this.wants.set(place, Math.min(LIMIT_MAX, this.limit * 2));
      this.send(true);
    }
    return done;
  }

  // Show Later (the past view's): PAST_PAGE more after what it shows
  later(place: ReadPlace): Promise<void> {
    const past = this.pasts.get(place);
    if (past?.later && this.places.has(place)) this.pastFrom(place, past.items, false);
    return done;
  }

  // A bookmark further back than a place shows: far enough back to show it (and REACH_ABOVE above it), where to go told
  // to that place alone; further back than LIMIT_MAX items, the past view around it; not in the chat: said so. In the
  // past view: the newest part again if it's there, else the past view around it
  reach(place: ReadPlace, key: string): Promise<void> {
    if (!this.places.has(place)) return done;
    if (this.pasts.has(place)) {
      if (this.answer?.ok && this.answer.items?.some((it) => it.key === key)) {
        this.pasts.delete(place);
        place.show({ ...this.answer, reach: key, reached: "here" });
      } else this.slice(place, key, PAST_ABOVE, PAST_PAGE - PAST_ABOVE, key);
      return done;
    }
    const all = this.itemsNow();
    const at = all.findIndex((it) => it.key === key);
    if (at < 0) {
      place.show({ ...this.shownTo(place, this.answer ?? this.build()), reach: key, reached: "gone" });
      return done;
    }
    const need = all.length - at + REACH_ABOVE;
    if (need > LIMIT_MAX) {
      this.slice(place, key, PAST_ABOVE, PAST_PAGE - PAST_ABOVE, key);
      return done;
    }
    this.wants.set(place, reachLimit(this.limit, need));
    this.send(true, { place, key });
    return done;
  }

  // Back at the newest: the past view ended, and as far back as at first again
  latest(place: ReadPlace): Promise<void> {
    if (this.pasts.delete(place) && this.answer && place.reading) place.show(this.answer);
    if ((this.wants.get(place) ?? LIMIT) <= LIMIT) return done;
    const before = this.limit;
    this.wants.set(place, LIMIT);
    if (this.limit !== before) this.send(true);
    return done;
  }

  // The items around key: the past view's, and what a search of the whole chat reads (chatFind.ts)
  sliceOf(key: string, above: number, below: number): Promise<Record<string, any>> {
    return Promise.resolve(this.sliceNow(key, above, below));
  }

  // Your message went (its item is in the host's state already)
  sent(): Promise<void> {
    this.send();
    return done;
  }

  readWhole(): Promise<void> {
    this.send(true);
    return done;
  }

  load(): Promise<void> {
    this.send();
    return done;
  }

  loadWritten(): void {} // (an SSH host's watcher speaks of Claude's chats: the host says when this one changed)

  // Its Review tab's answer: each file its finished steps changed, as pane.py gives Claude's (relative to its folder,
  // its counts, its first REVIEW_LINES lines). Undo and commit work from Claude's own backups: none here
  review(): ReviewAnswer {
    const v = this.host.chat(this.chatKey) ?? this.view;
    if (!v) return { ok: false, message: NOT_OPEN, files: [], tests: null, editedAt: null, repos: [] };
    const home = machineKey(v.machine) ? null : homedir();
    const files = reviewOf(v.state).map((f) => reviewFile(f, v.state.cwd, home));
    return { ok: true, message: shortLine(nameOf(v), TITLE_CHARS), files, tests: null, editedAt: null, repos: [], reviewedAt: null };
  }

  // A message's whole text, by its item's key (Copy on one shown cut: as the host keeps it); null: it isn't there
  textOf(key: string): string | null {
    const it = this.itemsNow().find((x) => x.key === key);
    return typeof it?.text === "string" ? it.text : null;
  }

  // The chat being opened again (chatPanes.ts agentOpen): nothing sent while the host hasn't it yet (its page says it
  // reads it), then the chat as it opens; one that didn't open: why, till the host has it
  opening(open: Promise<{ ok: boolean; message: string; final?: boolean }>): void {
    this.opens++;
    this.failed = null;
    const done = (failed: { message: string; final: boolean } | null) => {
      this.opens--;
      if (this.disposed) return;
      if (failed !== null && !this.host.chat(this.chatKey)) this.failed = failed;
      if (this.seen) this.send(true);
    };
    open.then((r) => done(r.ok ? null : { message: r.message, final: !!r.final }),
              (e: unknown) => done({ message: e instanceof Error ? e.message : String(e), final: false }));
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    clearTimeout(this.timer);
    this.timer = undefined;
    this.files?.dispose();
    this.heard.dispose();
    this.letGo();
    this.places.clear();
    this.wants.clear();
    this.pasts.clear();
  }

  // (whether a place shows it now; shown again: what it did meanwhile told, then made and sent, if it changed. Whether
  // it was sent)
  private see(): boolean {
    const shows = [...this.places].filter((p) => p.reading && p.visible);
    if (!!shows.length === this.seen) return false;
    this.seen = !!shows.length;
    const v = this.chatNow()?.view;
    if (!this.seen) {
      if (v) lookedAway(v.state, Date.now());
      return false;
    }
    this.files?.again();
    const away = v && awayOf(v.state, machineKey(v.machine) ? null : homedir(), Date.now());
    if (away) {
      const at = this.itemsNow();
      const need = at.length - at.findIndex((it) => it.key === away.stepKey) + REACH_ABOVE;
      for (const p of shows) {
        if (need <= LIMIT_MAX && need > this.wants.get(p)! && !this.pasts.has(p)) this.wants.set(p, reachLimit(LIMIT, need));
        p.away(away);
      }
    }
    return this.send();
  }

  private letGo(): void {
    this.shownToHost?.dispose();
    this.shownToHost = null;
  }

  // (the host said it changed: made once the tick is up, for every change till then; nobody looking, not at all)
  private soon(): void {
    if (this.disposed || this.timer || !this.seen) return;
    this.timer = setTimeout(() => {
      this.timer = undefined;
      if (this.seen) this.send();
    }, TICK_MS);
  }

  // The conversation now, to every place that reads it (a past view's place: its items, the rest the newest part's);
  // the same as sent last: nothing, unless asked for (force: Show Earlier, a reach, Latest). reach: where to go, told
  // to that place alone
  private send(force = false, reach?: { place: ReadPlace; key: string }): boolean {
    if (this.disposed || (this.opens && !this.host.chat(this.chatKey))) return false;
    const answer = this.build();
    if (!force && this.answer && same(answer, this.answer)) return false;
    this.answer = answer;
    for (const p of this.places) {
      if (!p.reading) continue;
      const shown = this.shownTo(p, answer);
      p.show(p === reach?.place ? { ...shown, reach: reach.key, reached: "here" } : shown);
    }
    return true;
  }

  // The chat as the host has it now (one that closed: as it was then)
  private chatNow(): { view: AcpChatView; live: boolean } | null {
    const live = this.host.chat(this.chatKey);
    if (live) this.view = live;
    return this.view ? { view: this.view, live: !!live } : null;
  }

  private itemsNow(): PaneItem[] {
    const v = this.chatNow()?.view;
    return v ? toPaneItems(v.state, this.deps.agentName, this.files?.lines) : [];
  }

  // The conversation: its newest items, as far back as its places want, and the rest as Claude's (shared/pane.ts
  // Conversation) with its agent's own: its name, icon, what it can do, its settings, what it asks
  private build(): Conversation {
    const now = this.chatNow();
    if (this.failed !== null && !now?.live) return this.failed.final ? { ok: false, message: this.failed.message } : this.closed(this.failed.message);
    if (!now) return this.closed(CLOSED_CHAT);
    const { view: v, live } = now;
    const st = v.state;
    this.files?.look(st, v.began ?? null);
    const all = toPaneItems(st, this.deps.agentName, this.files?.lines);
    const start = Math.max(0, all.length - this.limit);
    const closed = !live || st.state === "closed";
    return {
      ok: true,
      chatId: v.chatId,
      profileDir: profileDirOf(v.agent),
      name: nameOf(v),
      cwd: st.cwd,
      items: shownItems(all.slice(start)),
      more: start > 0,
      agent: v.agent,
      agentName: this.deps.agentName,
      agentIcon: this.deps.agentIcon,
      capabilities: v.offers?.image && !this.deps.capabilities.pictures ? Object.freeze({ ...this.deps.capabilities, pictures: true }) : this.deps.capabilities,
      mode: st.mode,
      configOptions: shownOptions(st),
      closed,
      permissions: closed ? [] : v.asks.map(askShown),
      context: contextOf(st),
      compact: compactBy(st.commands),
      options: { model: modelOf(st), effort: null, ultracode: false, next: false },
      ...(closed || v.queued.length ? {} : this.asksNow(st)),
    };
  }

  // Suggest replies: the question its last reply ends with, as chips, once its turn is over (at rest, and not one that
  // was stopped or failed), as Claude's chats have it. Worked out once a reply, never as one streams; it comes a moment
  // after the turn's end
  private asksNow(st: AcpChatState): Pick<Conversation, "ended" | "over" | "asks"> {
    if (!this.deps.asks || st.state !== "idle" || (st.ended !== null && st.ended !== "end_turn") || !this.deps.suggest?.()) return {};
    const reply = lastReplyOf(st);
    if (!reply || !ASKS.test(reply.text.slice(-ASK_TAIL).trimEnd().split(/\n\s*\n/).at(-1)!)) return {};
    const key = `${reply.id}/${reply.text.length}`;
    if (this.asked?.reply !== key) {
      const mine = (this.asked = { reply: key, asks: null as Asks | null });
      this.deps.asks(reply.text.slice(-ASK_TAIL)).then((asks) => {
        mine.asks = asks;
        if (asks && this.asked === mine && this.seen) this.send();
      }, () => undefined);
    }
    return this.asked!.asks ? { ended: "asked", over: true, asks: this.asked!.asks } : {};
  }

  // (it's closed: its Reopen, its title as Talpy Den knows it, and message: CLOSED_CHAT, or why it didn't open)
  private closed(message: string): Conversation {
    const title = rowText(this.deps.title?.());
    return { ok: false, reopen: true, message, ...(title ? { name: title } : {}) };
  }

  // What a place is shown of an answer: the newest part's, or its past view's items with the newest part's rest
  private shownTo(place: ReadPlace, answer: Conversation): Conversation {
    const past = this.pasts.get(place);
    if (!past || !answer.ok) return answer;
    const { reach: _reach, reached: _reached, reachError: _error, ...rest } = answer; // (where to go: its asker's alone)
    return { ...rest, items: past.items, more: past.earlier, past: { key: past.key, later: past.later } };
  }

  // (Show Earlier or later in the past view, or into it from the newest part: chatRead.ts pastStep)
  private pastFrom(place: ReadPlace, items: PaneItem[], earlier: boolean): void {
    const step = pastStep(items, earlier);
    if (step) this.slice(place, step.key, step.above, step.below);
  }

  // The past view around key for a place, with the newest part's answer for the rest (its newest part, which it doesn't
  // show now, made as at first); reach: a bookmark gone to (where to go, or that it isn't in the chat any more)
  private slice(place: ReadPlace, key: string, above: number, below: number, reach?: string): void {
    const r = this.sliceNow(key, above, below);
    const base = this.answer ?? this.build();
    if (!r.ok || !r.found) {
      if (reach) place.show({ ...this.shownTo(place, base), reach, reached: r.ok ? "gone" : "failed", ...(r.ok ? {} : { reachError: r.message }) });
      return;
    }
    this.pasts.set(place, { key, items: r.items, earlier: r.earlier, later: r.later });
    // (its newest part as at first again: the others' as they want it, this place's past view sent with it)
    const before = this.limit;
    this.wants.set(place, LIMIT);
    if (this.limit !== before) this.send(true, reach ? { place, key: reach } : undefined);
    else place.show({ ...this.shownTo(place, base), ...(reach ? { reach, reached: "here" } : {}) });
  }

  // (pane.py --slice's answer: above items before key and below after it, LIMIT_MAX at most each way)
  private sliceNow(key: string, above: number, below: number): Slice {
    if (!this.chatNow()) return { ok: false, message: NOT_OPEN };
    const all = this.itemsNow();
    const n = all.findIndex((it) => it.key === key);
    if (n < 0) return { ok: true, key, found: false };
    const most = (x: number) => (Number.isFinite(x) ? Math.max(0, Math.min(LIMIT_MAX, Math.floor(x))) : 0);
    const lo = Math.max(0, n - most(above)), hi = Math.min(all.length, n + most(below) + 1);
    return { ok: true, key, found: true, items: shownItems(all.slice(lo, hi)), earlier: lo > 0, later: hi < all.length };
  }
}

/** The read of an agent's chat a pane shows: the host's chat by its key (its row's, or the one Talpy Den knows the chat
 * by: chatPanes.ts agentChatOf), else found by the pane's chat id (a chat the Recap or a kept tile names by its id),
 * else the key a chat of that id would have; title: its title as Talpy Den knows it (its record's). Without the agents'
 * host (none in this window), a read that says so */
export function acpReadOf(host: AcpHost | undefined, place: { host: string; profileDir: string; chatIdNow: string; chatKey: string } & Pick<AcpReadDeps, "title" | "suggest" | "asks" | "named">): ChatReader {
  if (!host) return new NoAgents();
  const agent = place.profileDir as AcpAgentId;
  const key = ownKeyOf(place.chatKey, place.host, agent)
    || (host.chats().find((c) => c.agent === agent && c.chatId === place.chatIdNow && machineKey(c.machine) === place.host)?.key
      ?? chatKeyOf(machineOf(place.host), agent, place.chatIdNow));
  const info = agentInfo(agent);
  return new AcpRead(host, key, { agentName: info.name, agentIcon: info.icon, capabilities: info.capabilities, ...(place.title ? { title: place.title } : {}),
                                   ...(place.suggest ? { suggest: place.suggest } : {}), ...(place.asks ? { asks: place.asks } : {}), ...(place.named ? { named: place.named } : {}) });
}

// A read where there's no agents' host: each place told why there's nothing to show
class NoAgents implements ChatReader {
  readonly made = madeOf([]);
  private readonly places = new Set<ReadPlace>();
  get empty(): boolean {
    return this.places.size === 0;
  }
  join(place: ReadPlace): void {
    this.places.add(place);
    this.placeReady(place);
  }
  leave(place: ReadPlace): void {
    this.places.delete(place);
  }
  placeReady(place: ReadPlace): void {
    if (place.reading && this.places.has(place)) place.show({ ok: false, message: NO_AGENTS });
  }
  viewChanged(): void {}
  more = () => done;
  later = () => done;
  reach = () => done;
  latest = () => done;
  sent = () => done;
  readWhole = () => done;
  load = () => done;
  loadWritten(): void {}
  sliceOf(): Promise<Record<string, any>> {
    return Promise.resolve({ ok: false, message: NO_AGENTS });
  }
  review(): ReviewAnswer {
    return { ok: false, message: NO_AGENTS, files: [], tests: null, editedAt: null, repos: [] };
  }
  textOf(): string | null {
    return null;
  }
  dispose(): void {
    this.places.clear();
  }
}

// Whether two answers are alike, as their JSON would be: the same values, arrays and objects. From an array's end, where
// a chat changes (a reply streaming in: found at its last item), and by reference first (its settings, its items' words:
// the state's own), so no answer is made into text to compare
function same(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== "object" || typeof b !== "object" || a === null || b === null) return false;
  if (Array.isArray(a)) {
    if (!Array.isArray(b) || a.length !== b.length) return false;
    for (let i = a.length - 1; i >= 0; i--) if (!same(a[i], b[i])) return false;
    return true;
  }
  if (Array.isArray(b)) return false;
  const x = a as Record<string, unknown>, y = b as Record<string, unknown>;
  const keys = Object.keys(x);
  if (keys.length !== Object.keys(y).length) return false;
  for (const k of keys) if (!(k in y) || !same(x[k], y[k])) return false;
  return true;
}

// pane.py's reach_limit: the limit that shows need items, doubled as Show Earlier doubles it, LIMIT_MAX at most
function reachLimit(limit: number, need: number): number {
  let n = Math.max(limit, LIMIT);
  while (n < need && n < LIMIT_MAX) n = Math.min(LIMIT_MAX, n * 2);
  return n;
}

// Its context as Claude's context tag reads it: used of its window, as its row's percent (status.ts sessionOf); the
// agent's own compacting isn't known, so it's at the window's end. What the chat cost so far, where it says
function contextOf(st: AcpChatState): ContextLeft | null {
  const u = st.usage, cost = costOf(st);
  if (!u || !(u.size > 0) || !Number.isFinite(u.used) || !Number.isFinite(u.size)) return null;
  const used = Math.min(100, Math.max(0, Math.round((u.used / u.size) * 100)));
  return { used: u.used, window: u.size, compactAt: u.size, left: 100 - used, near: false, ...(cost ? { cost } : {}) };
}

// The model its settings say it uses now (chat.ts modelOption): that option's value
function modelOf(st: AcpChatState): string | null {
  const o = modelOption(st);
  return o && typeof o.value === "string" ? o.value : null;
}

// Items as an answer has them: each cut (shownItem), their changes DIFF_BUDGET lines in all, the newest whole, an older
// one its first DIFF_GLIMPSE lines and how many more (pane.py within_budget)
function shownItems(items: PaneItem[]): PaneItem[] {
  const out = items.map(shownItem);
  let left: number = DIFF_BUDGET;
  for (let i = out.length - 1; i >= 0; i--) {
    const diff = out[i].diff;
    if (!diff?.length) continue;
    if (diff.length > left) {
      const keep = Math.min(diff.length, Math.max(left, DIFF_GLIMPSE));
      let more = 0;
      for (let j = keep; j < diff.length; j++) if (!diff[j].startsWith("@@")) more++;
      out[i] = { ...out[i], diff: more ? [...diff.slice(0, keep), `… (${more} more lines)`] : diff.slice(0, keep) };
    }
    left = Math.max(0, left - diff.length);
  }
  return out;
}

// An item cut as pane.py cuts Claude's: a message's, a reply's or a note's words at TEXT_CHARS; a step's title, input
// and output at DETAIL_LINES lines and DETAIL_CHARS, its change at EDIT_DIFF_LINES lines (each DIFF_LINE_CHARS), its
// files at DETAIL_LINES. One with nothing to cut: as it is (the item's lines are shared: never changed)
function shownItem(it: PaneItem): PaneItem {
  if (it.kind !== "tool") return it.text === undefined || it.text.length <= TEXT_CHARS ? it : { ...it, text: clip(it.text, TEXT_CHARS) };
  const out: PaneItem = { ...it };
  if (it.name !== undefined) out.name = clip(it.name, DETAIL_CHARS, DETAIL_LINES);
  if (it.line !== undefined) out.line = clip(it.line, DETAIL_CHARS, DETAIL_LINES);
  if (it.input !== undefined) out.input = clip(it.input, DETAIL_CHARS, DETAIL_LINES);
  if (it.output !== undefined) out.output = clip(it.output, DETAIL_CHARS, DETAIL_LINES);
  if (it.diff) out.diff = capped(it.diff);
  if (it.locations && it.locations.length > DETAIL_LINES) out.locations = it.locations.slice(0, DETAIL_LINES);
  return out;
}

// pane.py's clip: text cut to lines lines and chars characters, its end's spaces left out, "\n…" where it was cut;
// one with nothing to cut as it is. Only as much of it is looked at as is kept
function clip(text: string, chars: number, lines = Infinity): string {
  if (text.length <= chars && lines === Infinity) return text;
  const t = text.trimEnd();
  let end = t.length;
  let cut = false;
  if (lines !== Infinity) {
    let i = -1;
    for (let n = 0; n < lines; n++) {
      i = t.indexOf("\n", i + 1);
      if (i < 0 || i > chars) break;
    }
    if (i >= 0 && i <= chars) {
      end = i;
      cut = true;
    }
  }
  if (end > chars) {
    let at = chars - 1;
    const c = t.charCodeAt(at - 1);
    if (c >= 0xd800 && c <= 0xdbff) at--; // (never half a character)
    return t.slice(0, at).trimEnd() + "\n…";
  }
  return cut ? t.slice(0, end) + "\n…" : text;
}

// pane.py's capped: an edit's change as the chat shows it, its first EDIT_DIFF_LINES lines (each DIFF_LINE_CHARS) and
// how many more
function capped(lines: string[]): string[] {
  if (lines.length <= EDIT_DIFF_LINES && lines.every((l) => l.length <= DIFF_LINE_CHARS)) return lines;
  const shown = lines.slice(0, EDIT_DIFF_LINES).map((l) => (l.length > DIFF_LINE_CHARS ? l.slice(0, DIFF_LINE_CHARS) : l));
  if (lines.length > EDIT_DIFF_LINES) shown.push(`… (${lines.length - EDIT_DIFF_LINES} more lines)`);
  return shown;
}

// A file of the Review tab as pane.py gives Claude's: its name (in the chat's folder, else as the dashboard shortens a
// path), its lines added and taken out, its first REVIEW_LINES lines (REVIEW_CHARS in all, each DIFF_LINE_CHARS) and
// how many more; what the chat made, new; the changes its step had past what's kept, said after all that (never among
// the lines cut). An agent keeps no backup: no earlier version to say, nothing binary
function reviewFile(f: ReviewedFile, cwd: string, home: string | null): ReviewFile {
  let added = 0, removed = 0, size = 0, more = 0;
  const diff: string[] = [];
  for (const l of f.diff) {
    if (l.startsWith("+")) added++;
    else if (l.startsWith("-")) removed++;
    if (diff.length >= REVIEW_LINES || size > REVIEW_CHARS) {
      more++;
      continue;
    }
    diff.push(l.length > DIFF_LINE_CHARS ? l.slice(0, DIFF_LINE_CHARS) : l);
    size += diff[diff.length - 1].length;
  }
  if (more) diff.push(`… (${more} more lines)`);
  if (f.notShown) diff.push(moreChanges(f.notShown));
  return { label: fileLabel(f.path, cwd, home), path: f.path, added, removed, diff, created: !!f.created, deleted: false, binary: false, unknown: false };
}
