// A file's path in a reply, as code (`~/notes/design.md`): a click shows the file in the chat, unfolding its line
// (MadeLine: under the reply, or under the step that made it) and going to it; in VS Code a PDF opens in your PDF viewer,
// as a click on its line does. A document or a PDF the reply only names has no line till then (PaneItem.names): its name's
// click puts it under the reply, unfolded, and it goes again as it's folded. Only a file the conversation has either way,
// so a path an agent writes reads nothing by itself and starts no program.
import { useLayoutEffect, useRef } from "preact/hooks";
import { nameLine, type Named, type PaneItem } from "../../../core/src/shared/pane";
import { madeTip } from "../components/MadeLine";

// The path a word of a reply says: a line's number after it left out, "." and ".." worked out as made.py does. "": none
export function saidPath(word: string): string {
  if (word.length > 8192) return "";
  const said = word.trim().replace(/(:\d+([:-]\d+)*)$/, "");
  if (said.length > 4096 || !/\.\w{2,8}$/.test(said)) return "";
  if (!/(?:^|\/)\.{0,2}\//.test(said)) return said;
  const root = said.startsWith("/") ? "/" : "", out: string[] = [];
  for (const part of said.split("/")) {
    if (!part || part === ".") continue;
    if (part !== ".." || (!root && [undefined, "..", "~"].includes(out.at(-1)))) out.push(part);
    else out.pop();
  }
  return root + out.join("/");
}

const says = (f: { path: string; short?: string[] }, said: string) => f.path === said || !!f.short?.includes(said);

// The line of the file a reply (its key) names as word: its whole path, or how it's written from the home folder
// (~/notes/a.md) or the chat's (docs/a.md), as the line says (Made.short: never by its end alone, another file's can be
// the same); the reply's own line first, then one of those only its name opens, else the nearest above, else the nearest
// below. undefined: none
export function madeNamed(items: readonly PaneItem[], key: string, word: string): PaneItem | undefined {
  const said = saidPath(word);
  if (!said) return undefined;
  const named = (it: PaneItem) => it.kind === "made" && !!it.made && says(it.made, said);
  const at = items.findIndex((it) => it.kind === "claude" && String(it.key) === key);
  if (at < 0) return undefined;
  const own = items.slice(at + 1).find((it) => it.of === items[at].key && named(it));
  const only = own ? undefined : items[at].names?.find((n) => says(n, said));
  if (own || only) return own ?? nameLine(items[at], only!);
  for (let i = at - 1; i >= 0; i--) if (named(items[i])) return items[i];
  return items.slice(at + 1).find(named);
}

// The items with the lines you opened from their names (open: ItemRow.tsx foldKey), each after its reply and that one's
// own lines
export function withNamed(items: PaneItem[], open: Readonly<Record<string, boolean>>): PaneItem[] {
  const of = new Set(Object.keys(open).filter((k) => open[k] && k.includes("\0")).map((k) => k.slice(0, k.indexOf("\0"))));
  const opened = (it: PaneItem) => (it.names && of.has(it.key) ? it.names.filter((n) => open[`${it.key}\0${n.path}`]).map((n) => nameLine(it, n)) : []);
  if (!of.size || !items.some((it) => opened(it).length)) return items;
  const out: PaneItem[] = [];
  let after: PaneItem[] = [], under = "";
  for (const it of items) {
    if (after.length && !(it.kind === "made" && it.of === under)) {
      out.push(...after);
      after = [];
    }
    out.push(it);
    if (it.names) [after, under] = [opened(it), it.key];
  }
  return [...out, ...after];
}

// The names in the list's replies that open a file, marked at rest (data-shows: styles.css). A row's code is looked for
// only as the row is drawn; as the lines change, the words found in it are looked up again, and only in the rows they're for
const ROW = ".pane-claude[data-key]:not(.pane-asked)";
class Marks {
  private readonly rows = new Map<HTMLElement, [HTMLElement, string][]>();
  private lines: PaneItem[] = [];
  private listed = new Set<string>(); // (how a text can write the lines' files)
  private own = new Map<string, Named[]>(); // (a reply's names, by its key)

  constructor(private readonly list: HTMLElement) {}

  items(items: readonly PaneItem[]): void {
    const was = this.own, lines = items.filter((it) => it.kind === "made" && it.made);
    const other = lines.length !== this.lines.length || lines.some((it, i) => it !== this.lines[i]);
    this.own = new Map(items.flatMap((it) => (it.names ? [[String(it.key), it.names]] : [])));
    this.lines = lines;
    if (other) this.listed = new Set(lines.flatMap((it) => [it.made!.path, ...(it.made!.short ?? [])]));
    const changed = new Set([...was.keys(), ...this.own.keys()].filter((key) => was.get(key) !== this.own.get(key)));
    if (other || changed.size) for (const row of this.rows.keys()) if (other || changed.has(row.dataset.key!)) this.mark(row);
  }

  drawn(records: readonly MutationRecord[]): void {
    const rows = new Set<HTMLElement>();
    for (const r of records) {
      const row = (r.target instanceof Element ? r.target : r.target.parentElement)?.closest<HTMLElement>(ROW);
      if (row) rows.add(row);
      else for (const n of r.addedNodes) if (n instanceof HTMLElement && n.matches(ROW)) rows.add(n);
      if (r.target === this.list) for (const n of r.removedNodes) this.rows.delete(n as HTMLElement);
    }
    for (const row of rows) if (row.isConnected) this.read(row);
  }

  all(): void {
    for (const row of this.list.querySelectorAll<HTMLElement>(ROW)) this.read(row);
  }

  private read(row: HTMLElement): void {
    const said: [HTMLElement, string][] = [];
    for (const code of row.querySelectorAll<HTMLElement>("code")) {
      const path = code.closest("pre, a") ? "" : saidPath(code.textContent ?? "");
      if (path || code.dataset.shows !== undefined) said.push([code, path]);
    }
    this.rows.set(row, said);
    this.mark(row);
  }

  private mark(row: HTMLElement): void {
    const own = this.own.get(row.dataset.key!);
    for (const [code, path] of this.rows.get(row)!) {
      const shows = !!path && (this.listed.has(path) || !!own?.some((n) => says(n, path)));
      if (shows === (code.dataset.shows !== undefined)) continue;
      if (shows) code.dataset.shows = "";
      else {
        delete code.dataset.shows;
        code.removeAttribute("title");
      }
    }
  }
}

// On the list (its own listeners, so no row is drawn for it): the names that open a file marked, the whole path of the
// file in the tooltip. folds: a line opened from its name, which the name folds again
export function NamedFiles({ list, items, host, show, folds }: {
  list: { readonly current: HTMLElement | null }; items: readonly PaneItem[]; host: string; show: (it: PaneItem) => void; folds: (it: PaneItem) => boolean;
}) {
  const now = useRef({ items, host, show, folds });
  now.current = { items, host, show, folds };
  const marks = useRef<Marks | null>(null);
  useLayoutEffect(() => {
    const el = list.current;
    if (!el) return undefined;
    const its = (marks.current = new Marks(el));
    its.all();
    const watch = new MutationObserver((records) => its.drawn(records));
    watch.observe(el, { childList: true, characterData: true, subtree: true });
    const lineOf = (t: EventTarget | null): [HTMLElement, PaneItem] | null => {
      const code = t instanceof Element ? t.closest<HTMLElement>("code[data-shows]") : null;
      const row = code?.closest<HTMLElement>(ROW);
      const it = row ? madeNamed(now.current.items, row.dataset.key!, code!.textContent ?? "") : undefined;
      return it ? [code!, it] : null;
    };
    const over = (e: MouseEvent) => {
      const at = lineOf(e.target);
      if (at) at[0].title = madeTip(at[1].made!, now.current.host, now.current.folds(at[1]));
    };
    const click = (e: MouseEvent) => {
      if (e.button !== 0 || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey || !(document.getSelection()?.isCollapsed ?? true)) return;
      const it = lineOf(e.target)?.[1];
      if (it) now.current.show(it);
    };
    el.addEventListener("mouseover", over);
    el.addEventListener("click", click);
    return () => {
      watch.disconnect();
      el.removeEventListener("mouseover", over);
      el.removeEventListener("click", click);
    };
  }, []);
  useLayoutEffect(() => marks.current?.items(items), [items]);
  return null;
}
