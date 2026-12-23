// A menu of choices under its button: the New chat dialog's (NewChatDialog.tsx: agent, machine, folder…), what an
// agent's new chats start with, there and in Settings → Agents (OptionChips), and what a chat is set to, over its reply
// box (chat/ChatOptions.tsx): one menu for every agent. Its rows are a
// list box the keyboard moves through (aria-activedescendant), from the button, or from the search box a long model
// list has over it. A model has a star: a press on it, or Alt+S on its row, lists it first from then on.

import type { ComponentChildren, JSX } from "preact";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import type { OptionKind } from "../../../core/src/shared/agentOptions";
import { choiceText, listOf, OPTION_KINDS } from "../../../core/src/shared/agentOptions";
import { CODICONS } from "../util/dialogs";
import { I, Icon, type IconName } from "../util/icons";
import { menuStep, type OptionRow, optionRows, type OptionsEntry, searchHint, WORDS } from "../util/newChat";

// A row: heading, the line over it ("": a plain line); checked: the one picked; problem: why it can't be picked now
// (shown in its place); star: whether it's starred, and what a press on its star does (on one that can't be picked too);
// rest: how many more there are after it, found by the search box
export interface MenuRow {
  key: string; label: string; detail?: string; icon?: IconName; checked?: boolean; problem?: string; heading?: string;
  star?: { on: boolean; toggle(): void };
  rest?: number;
  pick: () => void;
}

const TICK = CODICONS.check;
const off = (rows: readonly MenuRow[]) => rows.map((r) => r.problem !== undefined && !r.star); // (the rows ↑ ↓ pass over)

// Where the cursor starts: on the row picked, else on the first that can be (from: or the last)
export function firstActive(rows: readonly MenuRow[], from: "picked" | "first" | "last" = "picked"): number {
  const picked = rows.findIndex((r) => r.checked && r.problem === undefined);
  if (from === "picked" && picked >= 0) return picked;
  const step = from === "last" ? -1 : 1;
  const first = menuStep(rows.map((r) => r.problem !== undefined), -1, step);
  return first >= 0 ? first : menuStep(off(rows), -1, step);
}

// Where the row is that the cursor is on, by its key: it stays on it as the rows change (a model starred moves up, a
// machine's answer adds rows); none any more: -1
export const rowAt = (rows: readonly MenuRow[], key: string): number => rows.findIndex((r) => r.key === key);
export const keyAt = (rows: readonly MenuRow[], at: number): string => rows[at]?.key ?? "";

// A key while a menu is open: the cursor moved, its row picked or starred, or the menu closed. searching: its search
// box has the keyboard, and what's typed goes there. false: not a key of the menu's (Tab: its caller's)
export function menuKey(e: KeyboardEvent, rows: readonly MenuRow[], active: number, searching: boolean, act: { move(to: number): void; pick(row: MenuRow | undefined): void; close(): void }): boolean {
  if (e.key === "Tab") return false;
  if (e.altKey && e.code === "KeyS" && rows[active]?.star) rows[active].star!.toggle();
  else if (e.key === "Escape") act.close();
  else if (e.key === "ArrowDown" || e.key === "ArrowUp") act.move(menuStep(off(rows), active, e.key === "ArrowDown" ? 1 : -1));
  else if (!searching && (e.key === "Home" || e.key === "End")) act.move(menuStep(off(rows), -1, e.key === "Home" ? 1 : -1));
  else if (e.key === "Enter" || (!searching && e.key === " ")) act.pick(rows[active]);
  else if (searching || e.key.length !== 1) return true; // (typed into its search box; a modifier alone)
  e.preventDefault(); // (typed keys go nowhere while a menu without one is open)
  return true;
}

export function ChoiceMenu({ id, label, rows, active, onPick, onHover, up, search }: {
  id: string; label: string; rows: MenuRow[]; active: number; onPick: (row: MenuRow) => void; onHover: (i: number) => void; up?: boolean;
  search?: { hint: string; text: string; onText(text: string): void };
}) {
  const box = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const [flip, setFlip] = useState(!!up);
  // (over its button when there's no room under it and more over it, no higher than that room is; in a chat's view (its
  // tile, which cuts what's past it), over its button wherever it has room there, off the reply box; moved left as far as
  // it must to stay in the window, its scroll bar (or New Chat's, in a low one) left clear, again whenever its size
  // changes: a machine's line that comes in later, say, so the window never scrolls sideways; the active row in sight)
  useLayoutEffect(() => {
    input.current?.focus();
    const el = box.current;
    if (!el) return undefined;
    const r = el.getBoundingClientRect();
    const view = el.closest(".chat-view");
    const within = () => view?.getBoundingClientRect() ?? { top: 0, left: 0, bottom: window.innerHeight, right: (el.closest(".new-chat-block") ?? document.documentElement).clientWidth };
    const over = r.top - within().top - (el.parentElement?.offsetHeight ?? 0) - 8;
    const under = within().bottom - 8 - r.top;
    if (!up && (view || r.height > under)) {
      if (over > under || (view && over >= r.height)) setFlip(true);
      if (r.height > Math.max(over, under)) el.style.maxHeight = `${Math.max(over, under)}px`;
    }
    const inside = () => {
      el.style.transform = "";
      const now = el.getBoundingClientRect();
      const box = within();
      const past = now.right - (box.right - 8);
      if (past > 0) el.style.transform = `translateX(${-Math.min(past, Math.max(0, now.left - box.left - 8))}px)`;
    };
    inside();
    const sized = new ResizeObserver(inside);
    sized.observe(el);
    return () => sized.disconnect();
  }, []);
  useLayoutEffect(() => {
    box.current?.querySelector(`[data-row="${active}"]`)?.scrollIntoView({ block: "nearest" });
  }, [active]);
  const starred = rows.some((r) => r.star); // (a row with none keeps its place: the names line up)
  const lines: JSX.Element[] = [];
  rows.forEach((r, i) => {
    if (r.heading) lines.push(<div class="nc-menu-heading" key={`h-${r.key}`}>{r.heading}</div>);
    else if (r.heading === "") lines.push(<div class="nc-menu-separator" key={`s-${r.key}`} role="separator" />);
    const cannot = r.problem !== undefined;
    lines.push(
      <div key={r.key} id={`${id}-${i}`} data-row={i} role="option" aria-selected={!!r.checked} aria-disabled={cannot}
        class={"nc-menu-row" + (i === active ? " active" : "") + (cannot ? " disabled" : "")}
        onMouseMove={() => i !== active && (!cannot || !!r.star) && onHover(i)} onClick={() => onPick(r)}>
        <span class="nc-menu-tick">{r.checked ? <Icon name={TICK} /> : null}</span>
        {r.star ? (
          <button type="button" class={"nc-menu-star" + (r.star.on ? " on" : "")} tabIndex={-1} aria-pressed={r.star.on} aria-keyshortcuts="Alt+S"
            title={`${r.star.on ? WORDS.unstar : WORDS.star} (Alt+S)`} aria-label={`${r.star.on ? WORDS.unstar : WORDS.star}: ${r.label}`}
            onClick={(e) => {
              e.stopPropagation();
              r.star!.toggle();
            }}><Icon name={r.star.on ? "starFull" : "star"} /></button>
        ) : r.icon ? <Icon name={r.icon} class="nc-menu-icon" /> : starred ? <span class="nc-menu-star" /> : null}
        <span class="nc-menu-lines">
          <span class="nc-menu-label">{r.label}</span>
          {r.detail ? <span class="nc-menu-detail">{r.detail}</span> : null}
        </span>
      </div>,
    );
  });
  return (
    <div class={"nc-menu" + (flip ? " up" : "")} ref={box} onMouseDown={(e) => e.target !== input.current && e.preventDefault()}>
      {search ? (
        <input ref={input} class="nc-menu-search" type="text" value={search.text} placeholder={search.hint} aria-label={search.hint} spellcheck={false} autocomplete="off"
          role="combobox" aria-expanded={true} aria-controls={id} aria-activedescendant={active >= 0 ? `${id}-${active}` : undefined}
          onInput={(e) => search.onText((e.currentTarget as HTMLInputElement).value)} />
      ) : null}
      <div class="nc-menu-list" id={id} role="listbox" aria-label={label}>
        {lines}
        {search && !rows.length ? <div class="nc-menu-none">{WORDS.noModels}</div> : null}
        {search && rows.at(-1)?.rest ? <div class="nc-menu-none">{WORDS.rest(rows.at(-1)!.rest!)}</div> : null}
      </div>
    </div>
  );
}

// A menu's rows of its choices; star: a model starred, or not any more
export function menuRows(rows: readonly OptionRow[], pick: (value: string) => void, star: (model: string, on: boolean) => void): MenuRow[] {
  return rows.map((r) => ({
    key: r.value || "-", label: r.label, ...(r.detail ? { detail: r.detail } : {}), checked: r.checked, ...(r.section !== undefined ? { heading: r.section } : {}), ...(r.gone ? { problem: r.detail } : {}),
    ...(r.starred !== undefined ? { star: { on: r.starred, toggle: () => star(r.value, !r.starred) } } : {}),
    ...(r.rest ? { rest: r.rest } : {}),
    pick: () => pick(r.value),
  }));
}
// …of an agent's model, effort or mode menu
export const choiceRows = (kind: OptionKind, e: OptionsEntry, value: string, query: string, pick: (value: string) => void, star: (model: string, on: boolean) => void): MenuRow[] =>
  menuRows(optionRows(kind, e, value, query), pick, star);

// A button with its menu, one of a line of them: its name (what it sets), what it's set to, its tooltip where that says
// more than the name, and its rows for what's typed in the search box it has (hint)
export interface Chip { key: string; name: string; text: string; title?: string; hint?: string; rows(query: string): MenuRow[] }

// Such a line, each button's menu driven by the keyboard and the mouse (the New chat dialog drives the same menus with
// its own keys). id: unique on the page; while a menu is open its keys are its own: none reaches the page (Enter, say,
// would answer what a chat asks)
export function MenuChips({ id, label, chips, className = "nc-chips", children }: { id: string; label: string; chips: Chip[]; className?: string; children?: ComponentChildren }) {
  const [menu, setMenu] = useState<{ key: string; on: string; query: string } | null>(null);
  const root = useRef<HTMLDivElement>(null);
  const openAt = (chip: Chip, query = "", from: "picked" | "first" = "picked") => {
    const rows = chip.rows(query);
    setMenu({ key: chip.key, on: keyAt(rows, firstActive(rows, from)), query });
  };
  const close = (key?: string) => {
    setMenu(null);
    if (key !== undefined) [...(root.current?.querySelectorAll<HTMLElement>("[data-kind]") ?? [])].find((el) => el.dataset.kind === key)?.focus();
  };
  const pick = (row: MenuRow | undefined) => {
    if (!row || row.problem !== undefined || !menu) return;
    close(menu.key);
    row.pick();
  };
  // (a press elsewhere closes it, and so does the keyboard gone elsewhere)
  useEffect(() => {
    if (!menu) return undefined;
    const away = (e: Event) => !(e.target instanceof Node && root.current?.contains(e.target)) && setMenu(null);
    document.addEventListener("mousedown", away);
    document.addEventListener("focusin", away);
    return () => {
      document.removeEventListener("mousedown", away);
      document.removeEventListener("focusin", away);
    };
  }, [!menu]);
  return (
    <div class={className} ref={root} role="group" aria-label={label} onKeyDown={(e) => {
      const chip = chips.find((c) => c.key === (menu ? menu.key : (e.target as HTMLElement).dataset?.kind));
      if (!chip) return;
      if (!menu) {
        if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
        e.preventDefault();
        openAt(chip);
        return;
      }
      const rows = chip.rows(menu.query);
      if (!menuKey(e, rows, rowAt(rows, menu.on), !!chip.hint, { move: (to) => setMenu({ ...menu, on: keyAt(rows, to) }), pick, close: () => close(menu.key) })) setMenu(null);
      else e.stopPropagation();
    }}>
      {children}
      {chips.map((chip) => {
        const open = menu?.key === chip.key ? menu : null;
        const list = open ? chip.rows(open.query) : [];
        const active = open ? rowAt(list, open.on) : -1;
        const said = `${chip.name}: ${chip.text}`;
        return (
          <span class="nc-wrap" key={chip.key}>
            <button type="button" class="nc-chip" data-kind={chip.key} title={chip.title ? `${said}\n${chip.title}` : chip.name} aria-label={said}
              role="combobox" aria-haspopup="listbox" aria-expanded={!!open} aria-controls={open ? `${id}-${chip.key}` : undefined}
              aria-activedescendant={open && !chip.hint && active >= 0 ? `${id}-${chip.key}-${active}` : undefined}
              onClick={() => (open ? close() : openAt(chip))}>
              <span class="nc-text">{chip.text}</span>
              <Icon name={I.unfolded} class="turned nc-chevron" />
            </button>
            {open ? <ChoiceMenu id={`${id}-${chip.key}`} label={chip.name} rows={list} active={active} onPick={pick} onHover={(to) => setMenu({ ...open, on: keyAt(list, to) })}
              {...(chip.hint ? { search: { hint: chip.hint, text: open.query, onText: (query: string) => openAt(chip, query, "first") } } : {})} /> : null}
          </span>
        );
      })}
    </div>
  );
}

// The chips of a new chat's model, effort and mode, as an agent offers them; tips: their tooltips' second lines
export function startChips(entry: OptionsEntry, onPick: (kind: OptionKind, value: string) => void, onStar: (model: string, on: boolean) => void, tips?: Record<OptionKind, string>): Chip[] {
  return OPTION_KINDS.filter((k) => listOf(entry.options, k).length || entry.starts[k]).map((kind) => ({
    key: kind, name: WORDS[kind], text: choiceText(kind, entry.options, entry.starts[kind]), hint: searchHint(kind, entry), ...(tips ? { title: tips[kind] } : {}),
    rows: (query: string) => choiceRows(kind, entry, entry.starts[kind], query, (v) => onPick(kind, v), onStar),
  }));
}

// What an agent's new chats start with (Settings → Agents); none known yet: said (hint)
export function OptionChips({ id, name, entry, onPick, onStar }: {
  id: string; name: string; entry: OptionsEntry; onPick(kind: OptionKind, value: string): void; onStar(model: string, on: boolean): void;
}) {
  const chips = startChips(entry, onPick, onStar);
  if (!chips.length) return <div class="nc-hint">{WORDS.afterFirst}</div>;
  return <MenuChips id={id} label={`New chats with ${name} start with`} chips={chips} />;
}
