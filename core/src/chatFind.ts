// Talpy Chat's search (Ctrl+F) in the whole chat, not only what its page shows (2026-12-10, the owner: "i would expect
// it to go beyond the shown messages and go also before"). The page searches what it shows itself (find.mjs findIn);
// this finds the matches in what it doesn't: the items before the first one it shows, and, in the past view (where it
// doesn't show the newest), those after its last. They're read as the past view reads them (pane.py --slice: around
// where a message is in the file, FIND_PAGE items at a time), searched as the page searches (findIn), and told to the
// page as they're found, so its count says every match in the chat; going to one reads back to it (the page's reach).
// What's read is kept while the find bar is open, so other words, or the page reading further back, search it again
// at once (the chat before a message doesn't change), each page read searched once. One search at a time: a new one
// gives up the one before.

import type { FindItem } from "../../package/contents/ui/find.mjs";
import { findIn, type FindHit } from "./shared/pane";

export const FIND_PAGE = 2000; // (items read at a time: pane.py's PANE_ITEMS_MAX, the most a slice gives)
export const FIND_MAX = 100000; // (items kept at most: a chat longer than that is searched this far)
// (the page's first item a newer one, as Claude writes on: the few before it read first, on from what's kept)
export const FIND_ON = 200;
const BUDGET_MS = 8; // (searched a slice at a time: the core answers its windows meanwhile)

type Item = Record<string, any>;
// (pane.py --conversation --slice KEY --above N --below N's answer)
export type Slice = (key: string, above: number, below: number) => Promise<Record<string, any>>;
export interface FoundFar { id: number; before: FindHit[]; after: FindHit[]; done: boolean }

// A run of the chat's items read one after another: those up to a message, as far back as read (ends: from the
// chat's start), or those from a message on (ends: to its end)
interface Run { items: Item[]; at: Map<string, number>; ends: boolean }
// (a read: whether there's more to read, and how many items it added at the run's far end; -1: the run made anew)
interface Read { more: boolean; added: number }

// (a key pane.py --slice finds: as the past view's, chatRead.ts pastFrom)
const findable = (it: Item) => typeof it.key === "string" && it.kind !== "made";

function runOf(items: Item[], ends: boolean): Run {
  const at = new Map<string, number>();
  items.forEach((it, i) => typeof it.key === "string" && !at.has(it.key) && at.set(it.key, i));
  return { items, at, ends };
}
const moreIn = (run: Run) => !run.ends && run.items.length < FIND_MAX;
const nextTurn = () => new Promise<void>((done) => setImmediate(done));

export class ChatFinder {
  private back: Run | null = null;
  private ahead: Run | null = null;
  private asked = 0;

  constructor(private readonly slice: Slice, private readonly tell: (found: FoundFar) => void) {}

  // The matches of query (steps: as the Steps tab shows the items) before first and, if given, after last: told as
  // they're found, done at the end
  find(id: number, query: string, steps: boolean, first: string, last: string): void {
    const ask = ++this.asked;
    void this.run(ask, id, query, steps, first, last).catch(() => {
      if (ask === this.asked) this.tell({ id, before: [], after: [], done: true });
    });
  }

  // The bar closed (or the chat changed): what was read let go, a search on its way given up
  stop(): void {
    this.asked++;
    this.back = this.ahead = null;
  }

  private async run(ask: number, id: number, query: string, steps: boolean, first: string, last: string): Promise<void> {
    const live = () => ask === this.asked;
    let before: FindHit[] = [], after: FindHit[] = [];
    const told = (done: boolean) => live() && this.tell({ id, before, after, done });
    if (first) {
      let read: Read = this.back?.at.has(first) ? { more: moreIn(this.back), added: -1 } : await this.readBack(first, live);
      while (live()) {
        const run = this.back, end = run?.at.get(first);
        if (!run || end === undefined) break;
        before = read.added < 0 ? await this.search(run.items.slice(0, end), query, steps, live)
          : [...await this.search(run.items.slice(0, read.added), query, steps, live), ...before];
        if (!read.more || !live()) break;
        told(false);
        read = await this.readBack(first, live);
      }
    }
    if (last) {
      let read: Read = this.ahead?.at.has(last) ? { more: moreIn(this.ahead), added: -1 } : await this.readAhead(last, live);
      while (live()) {
        const run = this.ahead, start = run?.at.get(last);
        if (!run || start === undefined) break;
        after = read.added < 0 ? await this.search(run.items.slice(start + 1), query, steps, live)
          : [...after, ...await this.search(run.items.slice(run.items.length - read.added), query, steps, live)];
        if (!read.more || !live()) break;
        told(false);
        read = await this.readAhead(last, live);
      }
    }
    told(true);
  }

  // (findIn a slice at a time, the core free between them)
  private async search(items: Item[], query: string, steps: boolean, live: () => boolean): Promise<FindHit[]> {
    let next = 0, hits: FindHit[] = [];
    while (next >= 0 && live()) {
      const r = findIn(items as FindItem[], query, steps, next, BUDGET_MS, hits);
      hits = r.hits;
      next = r.next;
      if (next >= 0) await nextTurn();
    }
    return hits;
  }

  // The items up to first: read anew when it isn't in what's kept (on from what's kept when they meet), else one
  // page further back
  private async readBack(first: string, live: () => boolean): Promise<Read> {
    const run = this.back;
    if (!run || !run.at.has(first)) {
      // (newer than what was read before, as Claude writes on: the chat before a message doesn't change, so on from it,
      // the few before it read first)
      for (const above of run ? [FIND_ON, FIND_PAGE] : [FIND_PAGE]) {
        const r = await this.slice(first, above, 0);
        if (!live()) return { more: false, added: 0 };
        if (!r.ok || !r.found || !Array.isArray(r.items)) {
          this.back = null;
          return { more: false, added: 0 };
        }
        const page: Item[] = r.items;
        const j = page.findIndex(findable);
        const at = j >= 0 && run ? run.at.get(page[j].key) : undefined;
        if (at !== undefined && run) this.back = runOf([...run.items.slice(0, at), ...page.slice(j)], run.ends);
        else if (above === FIND_PAGE || !r.earlier) this.back = runOf(page, !r.earlier);
        else continue;
        return { more: moreIn(this.back), added: -1 };
      }
      return { more: false, added: 0 };
    }
    const from = moreIn(run) ? run.items.findIndex(findable) : -1;
    if (from < 0) return { more: false, added: 0 };
    const r = await this.slice(run.items[from].key, FIND_PAGE, 0);
    if (!live()) return { more: false, added: 0 };
    const page: Item[] = r.ok && r.found && Array.isArray(r.items) ? r.items : [];
    const j = page.findIndex((it) => it.key === run.items[from].key);
    const added = j > 0 ? page.slice(0, j).filter((it) => !run.at.has(it.key)) : []; // (what's kept, kept: a step's made line)
    if (!added.length) return { more: false, added: 0 }; // (couldn't be read, or nothing before it: as far as it goes)
    this.back = runOf([...added, ...run.items], !r.earlier);
    return { more: moreIn(this.back), added: added.length };
  }

  // The items from last on (the past view's: up to the chat's end), as readBack
  private async readAhead(last: string, live: () => boolean): Promise<Read> {
    const run = this.ahead;
    if (!run || !run.at.has(last)) {
      const r = await this.slice(last, 0, FIND_PAGE);
      if (!live()) return { more: false, added: 0 };
      if (!r.ok || !r.found || !Array.isArray(r.items)) {
        this.ahead = null;
        return { more: false, added: 0 };
      }
      this.ahead = runOf(r.items, !r.later);
      return { more: moreIn(this.ahead), added: -1 };
    }
    let to = moreIn(run) ? run.items.length - 1 : -1;
    while (to >= 0 && !findable(run.items[to])) to--;
    if (to < 0) return { more: false, added: 0 };
    const r = await this.slice(run.items[to].key, 0, FIND_PAGE);
    if (!live()) return { more: false, added: 0 };
    const page: Item[] = r.ok && r.found && Array.isArray(r.items) ? r.items : [];
    const j = page.findIndex((it) => it.key === run.items[to].key);
    const added = j >= 0 ? page.slice(j + 1).filter((it) => !run.at.has(it.key)) : [];
    if (!added.length) return { more: false, added: 0 };
    this.ahead = runOf([...run.items, ...added], !r.later);
    return { more: moreIn(this.ahead), added: added.length };
  }
}
