// Dialogs drawn by the page, for a host that has none of its own (the app: no VS Code to show them), fed by the
// core's dialog* messages (core/src/shared/dialogs.ts; core/src/app/dialogs.ts asks them) and answering through
// post, the page's own (it never loads env.ts, which Talpy Chat's page mustn't). They look and work as VS Code's
// own, in its theme's colours:
// - a pick list or an input box: VS Code's quick input, at the top; one at a time (a new one takes the place of the
//   one shown, which is dismissed, as VS Code's does); a click elsewhere dismisses it (unless ignoreFocusOut);
// - a modal message: VS Code's dialog over the dimmed page, its buttons in VS Code's order; one at a time, the next
//   waiting;
// - a message that isn't modal, and a task's progress: VS Code's toasts at the bottom right, the newest on top,
//   TOASTS_SHOWN at once (older ones wait for room); one with no action goes after TOAST_MS seen;
// - a status message, and a task's progress in the "window": VS Code's status bar text, at the bottom left.
// The keys are VS Code's: ↑ ↓ (PageUp, PageDown, Ctrl+Home, Ctrl+End) move the cursor past headings and round,
// Space ticks a row in a list of many (once ↓ took the keyboard there), Enter takes, Escape dismisses, Tab goes
// round the box; keys pressed in a box never reach the page's own. In VS Code a page never gets one, and this draws
// nothing. Nothing animates in or out; a busy bar and a spinner move in steps on the page's beat (pets/beat.ts),
// only while they're shown.

import type { ComponentChildren } from "preact";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import type { Dialog, DialogHostMessage, DialogPageMessage } from "../../../core/src/shared/dialogs";
import { cancelBeat, nextBeat } from "../pets/beat";
import {
  CODICONS, fuzzyMatch, inputMessage, modalButtons, nextActive, progressTransform, shownText, spinTurn, TOASTS_SHOWN, ToastClock, visibleRows, WORDS,
} from "../util/dialogs";
import { I, Icon, type IconName } from "../util/icons";
import { useReducedMotion } from "./BlinkDot";
import { GLYPH_BEATS } from "./TalpyIcon";

type Of<K extends Dialog["kind"]> = Extract<Dialog, { kind: K }>;
type Update = Extract<DialogHostMessage, { type: "dialogUpdate" }>;
type Post = (m: DialogPageMessage) => void;

// A pick list shown: what's typed, the row under the cursor and the rows ticked (item indices), and what the list
// does when it's drawn next (top: back to its top; active: the cursor's row in sight)
interface PickOpen { kind: "pick"; d: Of<"pick">; value: string; active?: number; ticked: number[]; keep: boolean; scroll: "top" | "active" | null }
// An input box shown: what's typed, its problem (the core's answer), and whether Enter waits for the core's check
interface InputOpen { kind: "input"; d: Of<"input">; value: string; problem: string | null; answering: boolean }
interface ToastOpen { d: Of<"message"> | Of<"progress">; clock: ToastClock; expanded: boolean }
interface StatusOpen { d: Of<"status"> | Of<"progress">; timer?: ReturnType<typeof setTimeout> }

const LEVEL_ICON: Record<Of<"message">["level"], IconName> = { info: CODICONS.info, warning: CODICONS.warning, error: CODICONS.error };
// (the codicons VS Code's own boxes draw: a checkbox's tick, a toast's chevron to unfold or fold it)
const TICK = CODICONS.check;
const CHEVRON = CODICONS["chevron-right"];
const ROW = 22; // (a row's height: 44 with its detail line, as VS Code's)

// A toast that goes by itself: a message with no action
const timed = (t: ToastOpen): boolean => t.d.kind === "message" && t.d.actions.length === 0;

// What's open, as the core told it, and what the page does with it; changed: draw again
class Shown {
  picker: PickOpen | InputOpen | undefined;
  modals: Of<"message">[] = [];
  toasts: ToastOpen[] = []; // (oldest first)
  status: StatusOpen[] = []; // (oldest first)
  focusBack: HTMLElement | null | undefined; // (where the keyboard was before a box took it: it goes back there)

  constructor(private readonly post: Post, readonly changed: () => void, private readonly inLayer: (n: Node | null) => boolean) {}

  told(m: DialogHostMessage): void {
    if (m.type === "dialog") this.open(m.dialog);
    else if (m.type === "dialogUpdate") this.update(m);
    else if (m.type === "dialogClose") this.close(m.id);
    else return;
    this.changed();
  }

  shownToasts(): ToastOpen[] {
    return this.toasts.slice(-TOASTS_SHOWN).reverse();
  }

  dispose(): void {
    for (const s of this.status) clearTimeout(s.timer);
  }

  // A dialog dismissed on the page (Escape, a click elsewhere, its X, its time up, another one in its place)
  dismiss(d: Dialog): void {
    if (d.kind === "message") this.post({ type: "dialogAnswer", id: d.id, index: null });
    else if (d.kind === "pick") this.post({ type: "dialogAnswer", id: d.id, ...(d.many ? { indices: null } : { index: null }) });
    else if (d.kind === "input") this.post({ type: "dialogAnswer", id: d.id, value: null });
    this.close(d.id);
  }

  // A title bar button pressed: its number
  button(d: Of<"pick">, index: number): void {
    if (this.picker?.d.id === d.id) this.post({ type: "dialogButton", id: d.id, index });
  }

  // A row clicked: the cursor on it, then ticked (a list of many) or taken
  clicked(p: PickOpen, index: number): void {
    p.active = index;
    this.activeTold(p);
    if (p.d.many) this.toggle(p, index);
    else this.accept(p);
  }

  // A message's button: its action (null: Cancel, OK, its X)
  act(d: Of<"message">, index: number | null): void {
    this.post({ type: "dialogAnswer", id: d.id, index });
    this.close(d.id);
  }

  typed(p: PickOpen | InputOpen, value: string): void {
    p.value = value;
    if (p.kind === "input") {
      if (p.d.validates) this.post({ type: "dialogValue", id: p.d.id, value });
    } else {
      // (as VS Code's: a list of one picks the first row shown; one of many keeps its cursor if it still shows)
      const rows = visibleRows(p.d.items, value, p.d);
      if (!p.d.many || p.active === undefined || !rows.includes(p.active)) p.active = nextActive(rows, p.d.items, undefined, 1);
      p.scroll = "top";
      if (p.d.live) this.post({ type: "dialogValue", id: p.d.id, value });
      this.activeTold(p);
    }
    this.changed();
  }

  // ↑ ↓: the cursor a row on (step), or (page) to a row a page on, or to the first or last (ends)
  move(p: PickOpen, step: 1 | -1, page = 0, ends = false): void {
    const rows = visibleRows(p.d.items, p.value, p.d);
    if (ends || page) {
      const choices = rows.filter((i) => !p.d.items[i].separator);
      if (!choices.length) return;
      const at = p.active === undefined ? -1 : choices.indexOf(p.active);
      const to = ends ? (step === 1 ? choices.length - 1 : 0) : Math.max(0, Math.min(choices.length - 1, (at < 0 ? 0 : at) + step * page));
      p.active = choices[to];
    } else p.active = nextActive(rows, p.d.items, p.active, step);
    p.scroll = "active";
    this.activeTold(p);
    this.changed();
  }

  // A row of a list of many ticked or not (all: every row shown, as its header's checkbox does)
  toggle(p: PickOpen, index: number | "all"): void {
    const rows = visibleRows(p.d.items, p.value, p.d).filter((i) => !p.d.items[i].separator);
    const ticked = new Set(p.ticked);
    if (index === "all") {
      const all = rows.length > 0 && rows.every((i) => ticked.has(i));
      for (const i of rows) if (all) ticked.delete(i); else ticked.add(i);
    } else if (ticked.has(index)) ticked.delete(index);
    else ticked.add(index);
    p.ticked = [...ticked].sort((a, b) => a - b);
    if (p.d.live) this.post({ type: "dialogSelection", id: p.d.id, version: p.d.version, indices: p.ticked });
    this.changed();
  }

  // Enter, a row clicked (of a list of one), OK: what's picked is taken. A quickPick stays till its caller closes it
  accept(p: PickOpen): void {
    const { d } = p;
    if (d.many) {
      this.post({ type: "dialogAnswer", id: d.id, indices: p.ticked.slice() });
      if (!d.live) this.close(d.id);
    } else if (d.live) {
      const picked = p.active === undefined ? [] : [p.active];
      if (picked.length) this.post({ type: "dialogSelection", id: d.id, version: d.version, indices: picked });
      this.post({ type: "dialogAnswer", id: d.id, indices: picked });
    } else if (p.active !== undefined) {
      this.post({ type: "dialogAnswer", id: d.id, index: p.active });
      this.close(d.id);
    }
    this.changed();
  }

  // Enter in an input box: what's typed, which the core checks first when it validates (closed once it's taken)
  enter(p: InputOpen): void {
    if (p.answering) return;
    this.post({ type: "dialogAnswer", id: p.d.id, value: p.value });
    if (p.d.validates) p.answering = true;
    else this.close(p.d.id);
    this.changed();
  }

  // A toast's time up: gone, unless it's under the pointer or has the keyboard (held: then it's seen afresh)
  expire(now: number, held: (id: number) => boolean): void {
    for (const t of [...this.toasts]) {
      if (!timed(t) || t.clock.left(now) !== 0) continue;
      if (held(t.d.id)) t.clock.again(now);
      else this.dismiss(t.d);
    }
    this.changed();
  }

  private open(d: Dialog): void {
    if (this.find(d.id)) return;
    switch (d.kind) {
      case "message":
        if (d.modal) {
          this.holdFocus();
          this.modals.push(d);
        } else this.toasts.push({ d, clock: new ToastClock(Date.now(), false), expanded: false });
        break;
      case "pick":
      case "input":
        if (this.picker) this.dismiss(this.picker.d);
        this.holdFocus();
        this.picker = d.kind === "pick" ? pickOpen(d) : { kind: "input", d, value: d.value ?? "", problem: null, answering: false };
        break;
      case "status":
        this.status.push({ d, timer: setTimeout(() => {
          this.close(d.id);
          this.changed();
        }, Math.max(0, Math.min(d.ms, 2 ** 31 - 1))) });
        break;
      case "progress":
        if (d.where === "window") this.status.push({ d });
        else this.toasts.push({ d, clock: new ToastClock(Date.now(), false), expanded: false });
        break;
    }
  }

  private update(m: Update): void {
    const p = this.picker;
    if (!p || p.d.id !== m.id) return;
    if (p.kind === "input") {
      if (m.problem !== undefined) {
        p.problem = m.problem;
        if (m.problem) p.answering = false;
      }
      return;
    }
    const d = { ...p.d };
    if (m.keepScrollPosition !== undefined) p.keep = m.keepScrollPosition;
    if (m.items && typeof m.version === "number") {
      d.items = m.items;
      d.version = m.version;
      const rows = visibleRows(d.items, p.value, d);
      const kept = p.keep && p.active !== undefined && rows.includes(p.active) && !d.items[p.active].separator ? p.active : undefined;
      p.active = kept ?? nextActive(rows, d.items, undefined, 1);
      p.scroll = p.keep ? null : "top";
      if (d.many) p.ticked = [];
    }
    if (m.active && m.version === d.version && m.active.length) {
      p.active = m.active[0];
      p.scroll = "active";
    }
    if (m.selected && m.version === d.version && d.many) p.ticked = m.selected.slice().sort((a, b) => a - b);
    if (m.buttons) d.buttons = m.buttons;
    if (m.busy !== undefined) d.busy = m.busy;
    p.d = d;
  }

  private close(id: number): void {
    if (this.picker?.d.id === id) this.picker = undefined;
    this.modals = this.modals.filter((d) => d.id !== id);
    this.toasts = this.toasts.filter((t) => t.d.id !== id);
    for (const s of this.status) if (s.d.id === id) clearTimeout(s.timer);
    this.status = this.status.filter((s) => s.d.id !== id);
    // (no box left: the keyboard back where it was)
    if (!this.picker && !this.modals.length && this.focusBack !== undefined) {
      const back = this.focusBack;
      this.focusBack = undefined;
      if (back?.isConnected) back.focus();
    }
  }

  private find(id: number): boolean {
    return this.picker?.d.id === id || this.modals.some((d) => d.id === id) || this.toasts.some((t) => t.d.id === id) || this.status.some((s) => s.d.id === id);
  }

  private holdFocus(): void {
    if (this.focusBack !== undefined) return;
    const now = document.activeElement;
    this.focusBack = now instanceof HTMLElement && now !== document.body && !this.inLayer(now) ? now : null;
  }

  // (a quickPick's cursor, told as it moves: its activeItems)
  private activeTold(p: PickOpen): void {
    if (p.d.live && p.active !== undefined) this.post({ type: "dialogActive", id: p.d.id, version: p.d.version, indices: [p.active] });
  }
}

function pickOpen(d: Of<"pick">): PickOpen {
  const ticked = !d.many ? [] : d.live ? (d.selected ?? []).slice() : d.items.flatMap((it, i) => (it.picked && !it.separator ? [i] : []));
  const rows = visibleRows(d.items, "", d);
  const active = d.active?.length ? d.active[0] : nextActive(rows, d.items, undefined, 1);
  return { kind: "pick", d, value: "", active, ticked: ticked.sort((a, b) => a - b), keep: false, scroll: "active" };
}

export function DialogLayer({ post }: { post: Post }) {
  const [, setDrawn] = useState(0);
  const layer = useRef<HTMLDivElement>(null);
  const shown = useRef<Shown>();
  if (!shown.current) shown.current = new Shown(post, () => setDrawn((n) => n + 1), (n) => !!n && !!layer.current?.contains(n));
  const s = shown.current;
  const toastEls = useRef(new Map<number, HTMLElement>());

  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      const m = event.data as DialogHostMessage | null;
      if (m && typeof m === "object" && typeof m.type === "string" && m.type.startsWith("dialog")) s.told(m);
    };
    // (a toast counts its time only while the page shows)
    const onVisibility = () => s.changed();
    window.addEventListener("message", onMessage);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      window.removeEventListener("message", onMessage);
      document.removeEventListener("visibilitychange", onVisibility);
      s.dispose();
    };
  }, []);

  // The keys of the box shown, before any of the page's own listeners (registered as it's made, ahead of theirs)
  useLayoutEffect(() => {
    const onKey = (e: KeyboardEvent) => keyDown(s, e, layer.current);
    // A click elsewhere: the pick list or input box dismissed (as VS Code's on losing the focus), and the click
    // does what it does; not with ignoreFocusOut, nor under a modal message
    const onPointer = (e: PointerEvent) => {
      const p = s.picker;
      if (!p || s.modals.length || p.d.ignoreFocusOut) return;
      const box = layer.current?.querySelector(".quick-input");
      if (box && e.target instanceof Node && box.contains(e.target)) return;
      s.dismiss(p.d);
      s.changed();
    };
    window.addEventListener("keydown", onKey, true);
    document.addEventListener("pointerdown", onPointer, true);
    return () => {
      window.removeEventListener("keydown", onKey, true);
      document.removeEventListener("pointerdown", onPointer, true);
    };
  }, []);

  // The toasts' time: counted while each shows and the page is visible; the next one up, then
  useEffect(() => {
    const now = Date.now();
    const visible = document.visibilityState !== "hidden";
    const showing = new Set(s.shownToasts().map((t) => t.d.id));
    let soonest = Infinity;
    for (const t of s.toasts) {
      if (!timed(t)) continue;
      t.clock.visible(now, visible && showing.has(t.d.id));
      const left = t.clock.left(now);
      if (left !== null) soonest = Math.min(soonest, left);
    }
    if (soonest === Infinity) return undefined;
    const timer = setTimeout(() => s.expire(Date.now(), (id) => {
      const el = toastEls.current.get(id);
      return !!el && (el.matches(":hover") || el.contains(document.activeElement));
    }), soonest);
    return () => clearTimeout(timer);
  });

  const modal = s.modals[0];
  const toasts = s.shownToasts();
  const windowProgress = s.status.filter((x) => x.d.kind === "progress");
  const message = [...s.status].reverse().find((x) => x.d.kind === "status");
  if (!s.picker && !modal && !toasts.length && !s.status.length) return null;
  return (
    <div class={"dialog-layer" + (windowProgress.length || message ? " with-status" : "")} ref={layer}>
      {windowProgress.length || message ? (
        <div class="dialog-status" role="status">
          {windowProgress.map((x) => (
            <span class="dialog-status-item" key={x.d.id}>
              <Spin />
              <span>{x.d.kind === "progress" ? x.d.title : ""}</span>
            </span>
          ))}
          {message && message.d.kind === "status" ? <StatusText key={message.d.id} text={message.d.text} /> : null}
        </div>
      ) : null}
      {toasts.length ? (
        <div class="dialog-toasts">
          {toasts.map((t) => (
            <Toast key={t.d.id} t={t} s={s} el={(el) => (el ? toastEls.current.set(t.d.id, el) : toastEls.current.delete(t.d.id))} />
          ))}
        </div>
      ) : null}
      {s.picker ? <QuickInput key={s.picker.d.id} p={s.picker} s={s} under={!!modal} /> : null}
      {modal ? <ModalBox key={modal.id} d={modal} s={s} /> : null}
    </div>
  );
}

// ---------------------------------------------------------------- keys

function keyDown(s: Shown, e: KeyboardEvent, root: HTMLElement | null): void {
  if (e.isComposing) return;
  if (s.modals.length) return modalKey(s, e, root);
  const p = s.picker;
  const target = e.target instanceof Node ? e.target : null;
  const box = root?.querySelector<HTMLElement>(".quick-input");
  if (!p || !box || !target || !box.contains(target)) return; // (the keyboard in the page: its own keys)
  e.stopImmediatePropagation();
  const input = box.querySelector<HTMLInputElement>(".quick-input-box");
  const list = box.querySelector<HTMLElement>(".quick-input-list");
  const inList = !!list && document.activeElement === list;
  const plain = !e.ctrlKey && !e.altKey && !e.metaKey;
  switch (e.key) {
    case "Escape":
      e.preventDefault();
      s.dismiss(p.d);
      s.changed();
      return;
    case "Enter":
      e.preventDefault();
      if (p.kind === "input") s.enter(p);
      else s.accept(p);
      return;
    case "ArrowDown":
    case "ArrowUp": {
      if (p.kind !== "pick" || !plain) return;
      e.preventDefault();
      const rows = visibleRows(p.d.items, p.value, p.d).filter((i) => !p.d.items[i].separator);
      // (in the list of many, ↑ from its first row: back to what's typed, as VS Code's)
      if (inList && e.key === "ArrowUp" && rows[0] === p.active) return void input?.focus();
      s.move(p, e.key === "ArrowDown" ? 1 : -1);
      if (p.d.many) list?.focus();
      return;
    }
    case "PageDown":
    case "PageUp":
      if (p.kind !== "pick" || !plain) return;
      e.preventDefault();
      s.move(p, e.key === "PageDown" ? 1 : -1, Math.max(1, Math.floor((list?.clientHeight ?? ROW) / ROW) - 1));
      return;
    case "Home":
    case "End":
      if (p.kind !== "pick" || !(e.ctrlKey || e.metaKey) || e.altKey || e.shiftKey) return;
      e.preventDefault();
      s.move(p, e.key === "End" ? 1 : -1, 0, true);
      return;
    case " ":
      if (p.kind !== "pick" || !p.d.many) return;
      if (target instanceof Element && target.closest(".quick-input-check-all")) {
        e.preventDefault();
        s.toggle(p, "all");
      } else if (inList && p.active !== undefined) {
        e.preventDefault();
        s.toggle(p, p.active);
      }
      return;
    case "Tab": {
      if (e.ctrlKey || e.altKey || e.metaKey) return;
      e.preventDefault();
      const stops = [...box.querySelectorAll<HTMLElement>("input, button, .quick-input-list, [role='checkbox']")].filter((el) => el.offsetParent !== null);
      const at = stops.indexOf(document.activeElement as HTMLElement);
      stops[(at + (e.shiftKey ? -1 : 1) + stops.length) % stops.length]?.focus();
      return;
    }
    default:
      // (a key that types, pressed in the list: it types in the box)
      if (inList && plain && e.key.length === 1) input?.focus();
  }
}

// A modal message has every key while it shows: Escape dismisses, Enter presses the button with the keyboard, Tab
// and ← → go round its buttons
function modalKey(s: Shown, e: KeyboardEvent, root: HTMLElement | null): void {
  e.stopImmediatePropagation();
  const d = s.modals[0];
  const buttons = [...(root?.querySelectorAll<HTMLButtonElement>(".dialog-box .dialog-buttons button") ?? [])];
  const at = buttons.indexOf(document.activeElement as HTMLButtonElement);
  if (e.key === "Escape") {
    e.preventDefault();
    s.act(d, null);
    s.changed();
  } else if (e.key === "Enter") {
    e.preventDefault();
    buttons[at]?.click();
  } else if ((e.key === "Tab" && !e.ctrlKey && !e.altKey && !e.metaKey) || e.key === "ArrowLeft" || e.key === "ArrowRight") {
    e.preventDefault();
    const step = e.key === "Tab" ? (e.shiftKey ? -1 : 1) : e.key === "ArrowRight" ? 1 : -1;
    const n = buttons.length;
    const from = at >= 0 ? at : step === 1 ? -1 : n;   // (none has the keyboard: the first, or the last)
    if (n) buttons[(from + step + n) % n].focus();
  }
}

// ---------------------------------------------------------------- the quick input

function QuickInput({ p, s, under }: { p: PickOpen | InputOpen; s: Shown; under: boolean }) {
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const selected = useRef(false);
  // (the keyboard in it as it shows, and again once a modal message over it is gone; an input's value all selected
  // as it shows, as VS Code's)
  useLayoutEffect(() => {
    if (under) return;
    const box = input.current;
    if (!box) return;
    box.focus();
    if (p.kind === "input" && !selected.current) box.select();
    selected.current = true;
  }, [under]);
  // (the list where it should be after this draw: at its top, or the cursor's row in sight)
  useLayoutEffect(() => {
    if (p.kind !== "pick" || !p.scroll || !list.current) return;
    if (p.scroll === "top") list.current.scrollTop = 0;
    if (p.active !== undefined) list.current.querySelector(`[data-index="${p.active}"]`)?.scrollIntoView({ block: "nearest" });
    p.scroll = null;
  });
  const d = p.d;
  const title = d.title;
  const buttons = d.kind === "pick" ? d.buttons ?? [] : [];
  const many = p.kind === "pick" && p.d.many;
  const problem = p.kind === "input" ? p.problem : null;
  const rows = p.kind === "pick" ? visibleRows(p.d.items, p.value, p.d) : [];
  const choices = p.kind === "pick" ? rows.filter((i) => !p.d.items[i].separator) : [];
  const allTicked = p.kind === "pick" && choices.length > 0 && choices.every((i) => p.ticked.includes(i));
  return (
    // (a press on what takes no keyboard keeps it where it is: in the box, or the list a row's press gives it to)
    <div class="quick-input" role="dialog" aria-label={title ?? (d.kind === "pick" ? d.placeHolder : d.prompt)}
      onMouseDown={(e) => {
        if (e.target instanceof Element && !e.target.closest("input, button, [tabindex]")) e.preventDefault();
      }}>
      {title || buttons.length ? (
        <div class="quick-input-titlebar">
          <div class="quick-input-side" />
          <div class="quick-input-title">{title ?? ""}</div>
          <div class="quick-input-side right">
            {buttons.map((b) => {
              const icon = CODICONS[b.icon];
              return (
                <button type="button" class="quick-input-button" key={b.index} title={b.tooltip} aria-label={b.tooltip}
                  onClick={() => d.kind === "pick" && s.button(d, b.index)}>
                  {icon ? <Icon name={icon} /> : b.tooltip}
                </button>
              );
            })}
          </div>
        </div>
      ) : null}
      <div class="quick-input-header">
        {many && p.kind === "pick" ? (
          <span class={"quick-input-check quick-input-check-all" + (allTicked ? " on" : "")} role="checkbox" aria-checked={allTicked} tabIndex={0}
            title={WORDS.toggleAll} aria-label={WORDS.toggleAll} onClick={() => s.toggle(p, "all")}>
            {allTicked ? <Icon name={TICK} /> : null}
          </span>
        ) : null}
        <div class="quick-input-and-message">
          <div class="quick-input-filter">
            <input ref={input} class={"quick-input-box" + (problem ? " problem" : "")} type={p.kind === "input" && p.d.password ? "password" : "text"}
              value={p.value} placeholder={d.placeHolder ?? ""} spellcheck={false} autocomplete="off" aria-invalid={!!problem}
              onInput={(e) => s.typed(p, (e.currentTarget as HTMLInputElement).value)} />
            {many && p.kind === "pick" ? <span class="quick-input-count">{WORDS.selected(p.ticked.length)}</span> : null}
          </div>
          {p.kind === "input" ? (
            <div class={"quick-input-message" + (problem ? " problem" : "")} aria-live="polite">{problem || inputMessage(p.d.prompt)}</div>
          ) : null}
        </div>
        {many && p.kind === "pick" ? <button type="button" class="btn quick-input-ok" onClick={() => s.accept(p)}>{WORDS.ok}</button> : null}
      </div>
      {p.kind === "pick" ? <BusyBar busy={!!p.d.busy} /> : null}
      {p.kind === "pick" && choices.length ? (
        <div class="quick-input-list" ref={list} role="listbox" tabIndex={-1} aria-multiselectable={many}>
          {rows.map((index, k) => {
            const item = p.d.items[index];
            if (item.separator) return null;
            const before = k > 0 ? rows[k - 1] : undefined;
            const heading = before !== undefined && p.d.items[before].separator ? p.d.items[before] : undefined;
            return (
              <Row key={`${p.d.version}:${index}`} p={p} s={s} index={index} heading={heading?.label}
                border={!!heading && k > 1} />
            );
          })}
        </div>
      ) : null}
    </div>
  );
}

function Row({ p, s, index, heading, border }: { p: PickOpen; s: Shown; index: number; heading?: string; border: boolean }) {
  const item = p.d.items[index];
  const query = p.value.trim();
  const active = p.active === index;
  const ticked = p.ticked.includes(index);
  const label = shownText(item.label);
  const own = item.icon ? CODICONS[item.icon] : undefined;
  const description = item.description ? shownText(item.description).text : "";
  const detail = item.detail ? shownText(item.detail).text : "";
  return (
    <div class={"quick-input-row" + (active ? " active" : "") + (detail ? " with-detail" : "") + (border ? " heading-border" : "")}
      data-index={index} role="option" aria-selected={p.d.many ? ticked : active}
      onClick={() => s.clicked(p, index)}>
      {p.d.many ? <span class={"quick-input-check" + (ticked ? " on" : "")} aria-hidden="true">{ticked ? <Icon name={TICK} /> : null}</span> : null}
      <div class="quick-input-row-lines">
        <div class="quick-input-row-line">
          {own ? <Icon name={own} class="quick-input-icon" /> : null}
          {label.icon ? <Icon name={label.icon} class={"quick-input-icon" + (label.turned ? " turned" : "")} /> : null}
          <span class="quick-input-label"><Highlighted text={label.text} query={query} /></span>
          {description ? (
            <span class="quick-input-description">{p.d.matchOnDescription ? <Highlighted text={description} query={query} /> : description}</span>
          ) : null}
        </div>
        {detail ? <div class="quick-input-detail">{p.d.matchOnDetail ? <Highlighted text={detail} query={query} /> : detail}</div> : null}
      </div>
      {heading ? <span class="quick-input-heading">{heading}</span> : null}
    </div>
  );
}

// A text with what matches what's typed in bold, as VS Code's quick pick shows it
function Highlighted({ text, query }: { text: string; query: string }) {
  const matches = query ? fuzzyMatch(query, text) : null;
  if (!matches?.length) return <>{text}</>;
  const parts: ComponentChildren[] = [];
  let at = 0;
  for (const m of matches) {
    if (m.end <= m.start) continue;
    if (m.start > at) parts.push(text.slice(at, m.start));
    parts.push(<span class="quick-input-highlight">{text.slice(m.start, m.end)}</span>);
    at = m.end;
  }
  parts.push(text.slice(at));
  return <>{parts}</>;
}

// ---------------------------------------------------------------- a modal message

function ModalBox({ d, s }: { d: Of<"message">; s: Shown }) {
  const primary = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => primary.current?.focus(), []);
  const answer = (index: number | null) => {
    s.act(d, index);
    s.changed();
  };
  return (
    <div class="dialog-modal-block" onWheel={(e) => e.preventDefault()}>
      <div class="dialog-box" role="alertdialog" aria-modal="true" aria-label={d.text}>
        <div class="dialog-toolbar-row">
          <button type="button" class="dialog-tool" title={WORDS.close} aria-label={WORDS.close} tabIndex={-1} onClick={() => answer(null)}>
            <Icon name={I.close} />
          </button>
        </div>
        <div class="dialog-message-row">
          <span class={"dialog-icon " + d.level}><Icon name={LEVEL_ICON[d.level]} /></span>
          <div class="dialog-message-container">
            <div class="dialog-message">{d.text}</div>
            {d.detail ? <div class="dialog-message-detail">{d.detail}</div> : null}
          </div>
        </div>
        <div class="dialog-buttons-row">
          <div class="dialog-buttons">
            {modalButtons(d.actions).map((b) => (
              <button type="button" key={`${b.index}`} ref={b.primary ? primary : undefined} class={b.primary ? "btn" : "btn secondary"}
                onClick={() => answer(b.index)}>{b.label}</button>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- a toast

function Toast({ t, s, el }: { t: ToastOpen; s: Shown; el: (el: HTMLElement | null) => void }) {
  const message = useRef<HTMLDivElement>(null);
  const [cut, setCut] = useState(false);
  const d = t.d;
  const actions = d.kind === "message" ? d.actions : [];
  // (one with actions is always unfolded; another folds to a line, a chevron unfolding it when it's cut)
  const expanded = actions.length > 0 || t.expanded;
  useLayoutEffect(() => {
    const m = message.current;
    setCut(!!m && !expanded && m.scrollWidth > m.clientWidth);
  });
  const level = d.kind === "message" ? d.level : "info";
  const text = d.kind === "message" ? d.text : d.title;
  return (
    <div class="dialog-toast" ref={el} role={actions.length ? "dialog" : "alert"} aria-label={text}>
      <div class="dialog-toast-main">
        <span class={"dialog-toast-icon " + level}><Icon name={LEVEL_ICON[level]} /></span>
        <div class={"dialog-toast-message" + (expanded ? " expanded" : "")} ref={message}>{text}</div>
        <div class="dialog-toast-toolbar">
          {!actions.length && (cut || t.expanded) ? (
            <button type="button" class="dialog-tool" title={t.expanded ? WORDS.collapse : WORDS.expand} aria-label={t.expanded ? WORDS.collapse : WORDS.expand}
              onClick={() => {
                t.expanded = !t.expanded;
                s.changed();
              }}>
              <Icon name={CHEVRON} class={t.expanded ? "turned" : "turned-up"} />
            </button>
          ) : null}
          {d.kind === "message" ? (
            <button type="button" class="dialog-tool" title={WORDS.clear} aria-label={WORDS.clear} onClick={() => {
              s.act(d, null);
              s.changed();
            }}>
              <Icon name={I.close} />
            </button>
          ) : null}
        </div>
      </div>
      {expanded ? (
        <div class="dialog-toast-details">
          <span class="dialog-toast-source">{WORDS.source}</span>
          {d.kind === "message" ? (
            <div class="dialog-toast-buttons">
              {actions.map((a, i) => (
                <button type="button" key={i} class={i === 0 ? "btn" : "btn secondary"} title={a} onClick={() => {
                  s.act(d, i);
                  s.changed();
                }}>{a}</button>
              ))}
            </div>
          ) : null}
        </div>
      ) : null}
      {d.kind === "progress" ? <BusyBar busy /> : null}
    </div>
  );
}

// ---------------------------------------------------------------- the status line

function StatusText({ text }: { text: string }) {
  const shown = shownText(text);
  return (
    <span class="dialog-status-item">
      {shown.icon ? <Icon name={shown.icon} /> : null}
      <span>{shown.text}</span>
    </span>
  );
}

// ---------------------------------------------------------------- what moves

// VS Code's infinite progress bar: its bit moved on the page's beat, every GLYPH_BEATS beats, while it's busy (still
// with less motion asked for)
function BusyBar({ busy }: { busy: boolean }) {
  const bit = useRef<HTMLDivElement>(null);
  const still = useReducedMotion();
  useEffect(() => {
    const el = bit.current;
    if (!el || !busy || still) return undefined;
    const since = performance.now();
    let wish = 0;
    let stopped = false;
    const step = (): void => {
      wish = nextBeat((now) => {
        if (stopped) return;
        el.style.transform = progressTransform(now - since);
        step();
      }, false, GLYPH_BEATS);
    };
    el.style.transform = progressTransform(0);
    step();
    return () => {
      stopped = true;
      cancelBeat(wish);
      el.style.transform = "";
    };
  }, [busy, still]);
  return (
    <div class={"dialog-progress" + (busy ? " busy" : "")} aria-hidden="true">
      <div class="dialog-progress-bit" ref={bit} />
    </div>
  );
}

// A task's spinner in the status line (VS Code's sync~spin), turned in steps on the page's beat
function Spin() {
  const box = useRef<HTMLSpanElement>(null);
  const still = useReducedMotion();
  useEffect(() => {
    const el = box.current;
    if (!el || still) return undefined;
    const since = performance.now();
    let wish = 0;
    let stopped = false;
    const step = (): void => {
      wish = nextBeat((now) => {
        if (stopped) return;
        el.style.transform = `rotate(${spinTurn(now - since)}deg)`;
        step();
      }, false, GLYPH_BEATS);
    };
    step();
    return () => {
      stopped = true;
      cancelBeat(wish);
      el.style.transform = "";
    };
  }, [still]);
  return (
    <span class="dialog-spin" ref={box} aria-hidden="true">
      <Icon name={I.refresh} />
    </span>
  );
}
