// What's open in a page's dialog layer, as the core told it (core/src/shared/dialogs.ts), and what the page does with
// it: the state components/DialogLayer.tsx draws, pure (tested under node). The page hands it a DialogPage: how to
// post an answer, draw again, tell the time and whether the page shows, and keep the keyboard's place to put it back.

import type { Dialog, DialogHostMessage, DialogPageMessage } from "../../../core/src/shared/dialogs";
import type { NewChatAnswer, NewChatChosen, NewChatHeld, NewChatStar } from "../../../core/src/shared/newChat";
import { groupStep, nextActive, TOAST_MS, toastExpires, TOASTS_SHOWN, ToastClock, visibleRows } from "./dialogs";

export type Of<K extends Dialog["kind"]> = Extract<Dialog, { kind: K }>;
type Update = Extract<DialogHostMessage, { type: "dialogUpdate" }>;

export interface DialogPage {
  post(m: DialogPageMessage): void;
  changed(): void; // (draw again)
  now(): number;
  visible(): boolean; // (document.visibilityState)
  // Where the keyboard is now, outside the layer: a way to put it back there (null: nowhere to)
  holdFocus(): (() => void) | null;
  // A box that takes the keyboard shown (a pick, an input box, a modal message): the page's other quick input (the
  // app's command menu) gives way, as VS Code shows one quick input at a time and its modal over everything
  boxOpened?(kind: "pick" | "input" | "modal" | "newChat"): void;
}

// A pick list shown: what's typed, the row under the cursor and the rows ticked (item indices), and what the list
// does when it's drawn next (top: back to its top; active: the cursor's row in sight)
export interface PickOpen { kind: "pick"; d: Of<"pick">; value: string; active?: number; ticked: number[]; keep: boolean; scroll: "top" | "active" | null }
// An input box shown: what's typed, its problem (the core's answer), and whether Enter waits for the core's check
export interface InputOpen { kind: "input"; d: Of<"input">; value: string; problem: string | null; answering: boolean }
// A toast: its time, counted from when it came while the page shows; expanded: unfolded by its chevron
export interface ToastOpen { d: Of<"message"> | Of<"progress">; clock: ToastClock; expanded: boolean }
export interface StatusOpen { d: Of<"status"> | Of<"progress">; timer?: ReturnType<typeof setTimeout> }
// The New Chat dialog shown: the folder Choose a Folder… picked, told by the core (chosen, counted: told,
// for the dialog to take it once); answer: its answer as it stands, which the dialog sets (a dismissal sends it, go
// false, so the task typed is kept); keys: the dialog's own key handling, which the layer hands every key while it shows;
// started: Start was pressed (one drawn in place is there still, till the next one comes)
export interface NewChatOpen {
  d: Of<"newChat">; chosen: NewChatChosen | null; told: number; started?: boolean;
  answer?: () => NewChatAnswer; keys?: (e: KeyboardEvent) => void;
}

// Whether a toast goes once its time is up (an unfolded one, or one with actions, stays: toastExpires)
const expires = (t: ToastOpen): boolean => toastExpires(t.d, t.expanded);

export class Shown {
  picker: PickOpen | InputOpen | undefined;
  newChat: NewChatOpen | undefined;
  modals: Of<"message">[] = [];
  toasts: ToastOpen[] = []; // (oldest first)
  status: StatusOpen[] = []; // (oldest first)
  private restoreFocus: (() => void) | null | undefined; // (where the keyboard was before a box took it: put back there)

  constructor(private readonly page: DialogPage) {}

  changed(): void {
    this.page.changed();
  }

  told(m: DialogHostMessage): void {
    if (m.type === "dialog") this.open(m.dialog);
    else if (m.type === "dialogUpdate") this.update(m);
    else if (m.type === "dialogClose") this.close(m.id);
    else return;
    this.changed();
  }

  // The toasts shown, the newest first (older ones wait for room)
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
    else if (d.kind === "newChat") this.dropNewChat();
    this.close(d.id);
  }

  // Another quick input shown in its place (the app's command menu: VS Code's quick input shows one at a time, the new
  // one replacing the one shown): the pick or input box (or the New chat dialog) dismissed, the keyboard left where the
  // new one has it
  giveWay(): void {
    if (!this.picker && !this.newChat) return;
    this.dropPicker();
    this.dropNewChat();
    if (!this.modals.length) this.restoreFocus = undefined;
    this.changed();
  }

  // The New chat dialog's Start (go) or Cancel: its answer, and it's gone
  newChatAnswered(n: NewChatOpen, answer: NewChatAnswer): void {
    if (this.newChat !== n) return;
    n.started = answer.go;
    this.post({ type: "dialogAnswer", id: n.d.id, newChat: answer });
    this.close(n.d.id);
    this.changed();
  }

  // Its Choose a Folder…: the host's folder dialog, for the entry picked (the folder comes back as the dialog's chosen)
  chooseFolder(n: NewChatOpen, entry: string): void {
    if (this.newChat === n) this.post({ type: "dialogChoose", id: n.d.id, entry });
  }

  // The task typed in it so far (newChat: one drawn in place's whole answer): kept by the core should this page go before
  // it's answered
  newChatTyped(n: NewChatOpen, task: string, newChat?: NewChatHeld): void {
    if (this.newChat === n) this.post({ type: "dialogValue", id: n.d.id, value: task, ...(newChat ? { newChat } : {}) });
  }

  // A model starred in its list, or not any more (told back as a newer form)
  newChatStar(n: NewChatOpen, star: NewChatStar): void {
    if (this.newChat === n) this.post({ type: "dialogStar", id: n.d.id, star });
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
      // (a value typed while Enter's check is on its way: Enter takes this one, its own check to come)
      p.answering = false;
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

  // Alt+↓ ↑ (and Ctrl+Alt): the cursor from group to group, as VS Code's quick pick list (dialogs.ts groupStep; a
  // group's first row is the list's first and each one a heading is over)
  moveGroup(p: PickOpen, step: 1 | -1): void {
    const rows = visibleRows(p.d.items, p.value, p.d);
    const choices = rows.filter((i) => !p.d.items[i].separator);
    const starts = choices.flatMap((i, k) => (k === 0 || p.d.items[rows[rows.indexOf(i) - 1]]?.separator ? [k] : []));
    const to = groupStep(starts, p.active === undefined ? -1 : choices.indexOf(p.active), step, choices.length - 1);
    if (to < 0) return;
    p.active = choices[to];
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

  // Enter in an input box: what's typed, which the core checks first when it validates (closed once it's taken; a
  // problem, or another value typed meanwhile, frees Enter again)
  enter(p: InputOpen): void {
    if (p.answering) return;
    this.post({ type: "dialogAnswer", id: p.d.id, value: p.value });
    if (p.d.validates) p.answering = true;
    else this.close(p.d.id);
    this.changed();
  }

  // A toast unfolded by its chevron (its source shown; it stays while it is), or folded again: its time from then
  fold(t: ToastOpen): void {
    t.expanded = !t.expanded;
    if (!t.expanded) t.clock.again(this.page.now());
    this.changed();
  }

  // The toasts' time counted to now (each from when it came, while the page shows): in how long the next one that
  // goes is up (null: none to count now)
  nextUp(now: number): number | null {
    const visible = this.page.visible();
    let soonest: number | null = null;
    for (const t of this.toasts) {
      t.clock.visible(now, visible);
      if (!expires(t)) continue;
      const left = t.clock.left(now);
      if (left !== null && (soonest === null || left < soonest)) soonest = left;
    }
    return soonest;
  }

  // A toast's time up: gone, unless it's under the pointer or has the keyboard (held: then it's seen afresh, as VS
  // Code's starts its time again)
  expire(now: number, held: (id: number) => boolean): void {
    for (const t of [...this.toasts]) {
      if (!expires(t) || t.clock.left(now) !== 0) continue;
      if (held(t.d.id)) t.clock.again(now);
      else this.dismiss(t.d);
    }
    this.changed();
  }

  private post(m: DialogPageMessage): void {
    this.page.post(m);
  }

  private open(d: Dialog): void {
    if (this.find(d.id)) return;
    switch (d.kind) {
      case "message":
        if (d.modal) {
          this.holdFocus();
          this.modals.push(d);
          this.page.boxOpened?.("modal");
        } else this.toasts.push(this.toast(d, TOAST_MS[d.level]));
        break;
      case "pick":
      case "input":
        // (one shown already: dismissed, the keyboard given back only once the last box closes, not between the two;
        // the New chat dialog too: one quick input at a time)
        this.dropPicker();
        this.dropNewChat();
        this.holdFocus();
        this.picker = d.kind === "pick" ? pickOpen(d) : { kind: "input", d, value: d.value ?? "", problem: null, answering: false };
        this.page.boxOpened?.(d.kind);
        break;
      case "newChat":
        this.dropPicker();
        this.dropNewChat();
        this.holdFocus();
        this.newChat = { d, chosen: null, told: 0 };
        this.page.boxOpened?.("newChat");
        break;
      case "status":
        this.status.push({ d, timer: setTimeout(() => {
          this.close(d.id);
          this.changed();
        }, Math.max(0, Math.min(d.ms, 2 ** 31 - 1))) });
        break;
      case "progress":
        if (d.where === "window") this.status.push({ d });
        else this.toasts.push(this.toast(d, TOAST_MS.info));
        break;
    }
  }

  // (its time counted from now, while the page shows)
  private toast(d: ToastOpen["d"], ms: number): ToastOpen {
    const now = this.page.now();
    return { d, clock: new ToastClock(now, this.page.visible(), ms), expanded: false };
  }

  private update(m: Update): void {
    const n = this.newChat;
    if (n && n.d.id === m.id) {
      if (m.chosen && typeof m.chosen === "object") {
        n.chosen = m.chosen;
        n.told++;
      }
      if (m.form && typeof m.form === "object") n.d = { ...n.d, form: m.form }; // (newer: what's picked stays, NewChatDialog)
      return;
    }
    const p = this.picker;
    if (!p || p.d.id !== m.id) return;
    if (p.kind === "input") {
      if (m.problem !== undefined) {
        p.problem = m.problem;
        p.answering = false; // (the core's answer: Enter can be pressed again)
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
    if (this.newChat?.d.id === id) this.newChat = undefined;
    this.modals = this.modals.filter((d) => d.id !== id);
    this.toasts = this.toasts.filter((t) => t.d.id !== id);
    for (const s of this.status) if (s.d.id === id) clearTimeout(s.timer);
    this.status = this.status.filter((s) => s.d.id !== id);
    // (no box left: the keyboard back where it was)
    if (!this.picker && !this.newChat && !this.modals.length && this.restoreFocus !== undefined) {
      const back = this.restoreFocus;
      this.restoreFocus = undefined;
      back?.();
    }
  }

  // The pick or input box shown dismissed (its null answer) without giving the keyboard back: another box takes it
  private dropPicker(): void {
    const p = this.picker;
    if (!p) return;
    this.post(p.kind === "input" ? { type: "dialogAnswer", id: p.d.id, value: null } : { type: "dialogAnswer", id: p.d.id, ...(p.d.many ? { indices: null } : { index: null }) });
    this.picker = undefined;
  }

  // The New chat dialog shown dismissed without giving the keyboard back (another box takes it): its answer as it
  // stands, go false, so the task typed is kept for next time (none: dismissed with nothing)
  private dropNewChat(): void {
    const n = this.newChat;
    if (!n) return;
    const answer = n.answer?.();
    this.post({ type: "dialogAnswer", id: n.d.id, ...(answer ? { newChat: { ...answer, go: false } } : { index: null }) });
    this.newChat = undefined;
  }

  private find(id: number): boolean {
    return this.picker?.d.id === id || this.newChat?.d.id === id || this.modals.some((d) => d.id === id) || this.toasts.some((t) => t.d.id === id) || this.status.some((s) => s.d.id === id);
  }

  private holdFocus(): void {
    if (this.restoreFocus === undefined) this.restoreFocus = this.page.holdFocus();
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
