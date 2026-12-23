// Dialogs drawn by the page, for a host that has none of its own (the app: no VS Code to show them), fed by the
// core's dialog* messages (core/src/shared/dialogs.ts; core/src/app/dialogs.ts asks them) and answering through
// post, the page's own (it never loads env.ts, which Talpy Chat's page mustn't). They look and work as VS Code's
// own, in its theme's colours:
// - a pick list or an input box: VS Code's quick input, at the top; one at a time (a new one takes the place of the
//   one shown, which is dismissed, as VS Code's does; the app's command menu too, either way: util/quickInput.ts); a
//   click elsewhere, or its focus gone (the window's, or to elsewhere on the page), dismisses it, as VS Code's quick
//   input hides when its focus tracker blurs (unless ignoreFocusOut);
// - a modal message: VS Code's dialog over the dimmed page, its buttons in VS Code's order; one at a time, the next
//   waiting; over everything, the command menu too (VS Code's modal block at 2575 over its quick input's 2550);
// - a message that isn't modal, and a task's progress: VS Code's toasts at the bottom right, the newest on top,
//   TOASTS_SHOWN at once (older ones wait for room); one with no action, folded, goes after its level's TOAST_MS,
//   counted from when it came while the page is visible (one with actions stays till it's answered: toastExpires);
//   each said as it comes through VS Code's alert region, as its notifications are (util/aria.ts); in a layer of their
//   own, under every dialog over the page (the Agents page's too, AddAgent.tsx), whose buttons they'd cover in a small
//   window, and none goes unseen there: they're still shown once it closes;
// - a status message, and a task's progress in the "window": VS Code's status bar text, at the bottom left;
// - the New Chat dialog (NewChatDialog.tsx), over the dimmed page as a modal message: its own keys. It's the one dialog VS
//   Code's pages draw too (the rest are VS Code's own there).
// The keys are VS Code's (its quick input's on Linux, read in the installed 1.147 bundle: quickInput.next and previous,
// pageNext and pagePrevious, first and last, nextSeparator and previousSeparator, each with the modifiers it's bound
// with): ↑ ↓ and Ctrl+↑ ↓ move the cursor past headings and round, PageUp and PageDown (with Ctrl or Alt too) a page,
// Ctrl+Home and Ctrl+End (with Alt too) to the first and the last, Alt+↑ ↓ and Ctrl+Alt+↑ ↓ from group to group (Shown's
// moveGroup); Space ticks a row in a list of many (once ↓ took the keyboard there), Enter takes, Escape dismisses, Tab
// goes round the box; keys pressed in a box never reach the page's own. In VS Code a page never gets one, and this draws
// nothing. Nothing animates in or out; a busy bar's bit and a spinner move smoothly on the compositor (Spinner.tsx
// useMoving), only while they're shown. Find a Chat in the app (inTitleBar) shows its field where the title bar's search
// box is, which opens it, with no title row (titleBarPlace).

import type { ComponentChildren } from "preact";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import type { Dialog, DialogHostMessage, DialogPageMessage } from "../../../core/src/shared/dialogs";
import { CODICONS, fuzzyMatch, inputMessage, modalButtons, PROGRESS_FRAMES, PROGRESS_MS, shownLabel, shownText, type TitleBarPlace, titleBarPlace, visibleRows,
  wheelScrolls, WORDS } from "../util/dialogs";
import { ariaAlert, ariaRegions } from "../util/aria";
import { type InputOpen, type Of, type PickOpen, Shown, type ToastOpen } from "../util/dialogState";
import { I, Icon, type IconName } from "../util/icons";
import { quickInputOpened, quickInputShown } from "../util/quickInput";
import { NewChatDialog } from "./NewChatDialog";
import { Spinner, useMoving } from "./Spinner";

const LEVEL_ICON: Record<Of<"message">["level"], IconName> = { info: CODICONS.info, warning: CODICONS.warning, error: CODICONS.error };
// (the codicons VS Code's own boxes draw: a checkbox's tick, a toast's chevron to unfold or fold it)
const TICK = CODICONS.check;
const CHEVRON = CODICONS["chevron-right"];
const ROW = 22; // (a row's height: 44 with its detail line, as VS Code's)
// (a toast as VS Code's NotificationsAlerts says a notification: its level's word first, nls "Error: {0}", "Warning:
// {0}", "Info: {0}")
const SAID: Record<Of<"message">["level"], string> = { error: "Error", warning: "Warning", info: "Info" };

// The keys of a box shown go to it before any of the page's own listeners, whatever order the page renders in: one
// listener on the window, in its capture phase, registered as this module loads (the pages import it before their code
// runs, and nothing registers a key listener as it loads), handing each key to the layer drawn (none: nothing). It
// must stay the first: a box's keys never reach the page, as in VS Code
let keysTo: ((e: KeyboardEvent) => void) | null = null;
if (typeof window !== "undefined") window.addEventListener("keydown", (e) => keysTo?.(e), true);

// (ids the boxes' parts are named by, for the screen reader: a row, the list, a message)
const partId = (d: Dialog, part: string) => `dialog-${d.id}-${part}`;

export function DialogLayer({ post }: { post: (m: DialogPageMessage) => void }) {
  const [, setDrawn] = useState(0);
  const layer = useRef<HTMLDivElement>(null);
  const shown = useRef<Shown>();
  if (!shown.current)
    shown.current = new Shown({
      post,
      changed: () => setDrawn((n) => n + 1),
      now: () => Date.now(),
      visible: () => document.visibilityState !== "hidden",
      // (the page's element that has the keyboard, not the layer's: it gets it back once no box is left)
      holdFocus: () => holdFocus(layer.current),
      // (a box that takes the keyboard: the app's command menu gives way, util/quickInput.ts)
      boxOpened: () => quickInputOpened("host"),
    });
  const s = shown.current;
  const toastEls = useRef(new Map<number, HTMLElement>());
  const said = useRef(new Set<number>()); // (the toasts said already)

  // (listening as it's drawn, which a layout effect is, in render(): before the page says "ready", after which a host
  // may post a dialog at once, as the app's first start does; an effect would listen only after the next frame, and a
  // dialog posted before then would be lost, its caller waiting for an answer that never comes)
  useLayoutEffect(() => {
    const onMessage = (event: MessageEvent) => {
      const m = event.data as DialogHostMessage | null;
      if (m && typeof m === "object" && typeof m.type === "string" && m.type.startsWith("dialog")) s.told(m);
    };
    // (a toast counts its time only while the page shows)
    const onVisibility = () => s.changed();
    window.addEventListener("message", onMessage);
    document.addEventListener("visibilitychange", onVisibility);
    // (the page's live regions, there before anything is said: util/aria.ts)
    ariaRegions();
    // (the app's command menu shown: the pick or input box gives way, the keyboard left in the menu)
    const off = quickInputShown.subscribe(() => {
      if (quickInputShown.get()?.by === "commands") s.giveWay();
    });
    return () => {
      window.removeEventListener("message", onMessage);
      document.removeEventListener("visibilitychange", onVisibility);
      off();
      s.dispose();
    };
  }, []);
  useLayoutEffect(followLeaving, []);

  // (each toast said once, as it comes)
  useEffect(() => {
    for (const t of s.toasts) {
      if (said.current.has(t.d.id)) continue;
      said.current.add(t.d.id);
      ariaAlert(`${SAID[t.d.kind === "message" ? t.d.level : "info"]}: ${t.d.kind === "message" ? t.d.text : t.d.title}`);
    }
    for (const id of said.current) if (!s.toasts.some((t) => t.d.id === id)) said.current.delete(id);
  });

  // The keys of the box shown (keysTo: ahead of the page's own listeners)
  useLayoutEffect(() => {
    const onKey = (e: KeyboardEvent) => keyDown(s, e, layer.current);
    keysTo = onKey;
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
    document.addEventListener("pointerdown", onPointer, true);
    // Its focus gone: the window's, or to another element of the page: dismissed, as
    // VS Code's quick input hides when its focus tracker blurs (QuickInputController: `ee.onDidBlur(() => { !ui.
    // ignoreFocusOut && !options.ignoreFocusOut() && this.hide(1) })`, workbench.quickOpen.closeOnFocusLost on by
    // default); not with ignoreFocusOut, nor under a modal message (which takes the keyboard from it)
    const lost = (p: PickOpen | InputOpen | undefined) => {
      if (!p || s.picker !== p || s.modals.length || p.d.ignoreFocusOut) return;
      s.dismiss(p.d);
      s.changed();
    };
    const onBlur = () => lost(s.picker);
    const onFocusOut = (e: FocusEvent) => {
      const box = layer.current?.querySelector(".quick-input");
      const p = s.picker;
      if (!box || !(e.target instanceof Node) || !box.contains(e.target)) return;
      // (where the focus went, once it's there: another element of the page, not the layer)
      setTimeout(() => {
        const now = document.activeElement;
        if (now && now !== document.body && !layer.current?.contains(now)) lost(p);
      }, 0);
    };
    window.addEventListener("blur", onBlur);
    document.addEventListener("focusout", onFocusOut, true);
    return () => {
      if (keysTo === onKey) keysTo = null;
      document.removeEventListener("pointerdown", onPointer, true);
      window.removeEventListener("blur", onBlur);
      document.removeEventListener("focusout", onFocusOut, true);
    };
  }, []);

  // The toasts' time (each from when it came, while the page shows): the next one up, then
  useEffect(() => {
    const soonest = s.nextUp(Date.now());
    if (soonest === null) return undefined;
    const timer = setTimeout(() => s.expire(Date.now(), (id) => {
      const el = toastEls.current.get(id);
      return !!el && (el.matches(":hover") || el.contains(document.activeElement) || !!document.querySelector("[aria-modal=true]"));
    }), soonest);
    return () => clearTimeout(timer);
  });

  const modal = s.modals[0];
  const toasts = s.shownToasts();
  const windowProgress = s.status.filter((x) => x.d.kind === "progress");
  const message = [...s.status].reverse().find((x) => x.d.kind === "status");
  if (!s.picker && !s.newChat && !modal && !toasts.length && !s.status.length) return null;
  const status = windowProgress.length > 0 || !!message;
  return (
    <>
      {toasts.length ? (
        <div class={"dialog-layer dialog-toast-layer" + (status ? " with-status" : "")}>
          <div class="dialog-toasts">
            {toasts.map((t) => (
              <Toast key={t.d.id} t={t} s={s} el={(el) => (el ? toastEls.current.set(t.d.id, el) : toastEls.current.delete(t.d.id))} />
            ))}
          </div>
        </div>
      ) : null}
      <div class={"dialog-layer" + (modal ? " with-modal" : "")} ref={layer}>
        {status ? (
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
        {s.picker ? <QuickInput key={s.picker.d.id} p={s.picker} s={s} under={!!modal} /> : null}
        {s.newChat ? <NewChatDialog key={s.newChat.d.id} n={s.newChat} s={s} under={!!modal} /> : null}
        {modal ? <ModalBox key={modal.id} d={modal} s={s} /> : null}
      </div>
    </>
  );
}

// ---------------------------------------------------------------- what a box over the page shares

// The page's element that has the keyboard as a box opens (none: the body, or an element inside the box), and how to
// give it back as the box closes: focused again while it's on the page and not off, else fallback's (the Agents page's
// dialog: its agent's row, when the button that opened it is off now)
export function holdFocus(inside: Element | null, fallback?: () => HTMLElement | null): (() => void) | null {
  const at = document.activeElement === document.body && leftAt ? leftAt : document.activeElement;
  if (!(at instanceof HTMLElement) || at === document.body || inside?.contains(at)) return null;
  return () => {
    if (at.isConnected && !(at as HTMLButtonElement).disabled) at.focus();
    else fallback?.()?.focus();
  };
}

// In VS Code a page is a frame: its element with the keyboard loses it for good as the keyboard goes to VS Code itself (the
// Command Palette, from which New Chat… is run), so what had it then is kept till something else on the page gets it, or a
// click on the page
let leftAt: HTMLElement | null = null;
export function followLeaving(): () => void {
  let out: HTMLElement | null = null;
  const onOut = (e: FocusEvent) => {
    out = e.target instanceof HTMLElement ? e.target : null;
    setTimeout(() => (out = null), 0);
  };
  const onBlur = () => void (leftAt = out ?? leftAt);
  const forget = () => void (leftAt = null);
  document.addEventListener("focusout", onOut, true);
  window.addEventListener("blur", onBlur);
  document.addEventListener("focusin", forget, true);
  document.addEventListener("pointerdown", forget, true);
  return () => {
    document.removeEventListener("focusout", onOut, true);
    window.removeEventListener("blur", onBlur);
    document.removeEventListener("focusin", forget, true);
    document.removeEventListener("pointerdown", forget, true);
    forget();
  };
}

// Tab and Shift+Tab go round a box's controls (stops: those shown and not off), never out of it to the page under it
export function tabRound(e: KeyboardEvent, box: Element, stops: string): void {
  e.preventDefault();
  const all = [...box.querySelectorAll<HTMLElement>(stops)].filter((el) => el.offsetParent !== null && !(el as HTMLButtonElement).disabled);
  const at = all.indexOf(document.activeElement as HTMLElement);
  all[(at + (e.shiftKey ? -1 : 1) + all.length) % all.length]?.focus();
}

// ---------------------------------------------------------------- keys

function keyDown(s: Shown, e: KeyboardEvent, root: HTMLElement | null): void {
  if (e.isComposing) return;
  if (s.modals.length) return modalKey(s, e, root);
  // (the New chat dialog has every key while it shows, over the dimmed page, as a modal message has: its own handling)
  if (s.newChat) {
    e.stopImmediatePropagation();
    return s.newChat.keys?.(e);
  }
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
      if (e.target instanceof HTMLButtonElement) return; // (a button's, Fold all in Find a Chat's field: it presses it)
      e.preventDefault();
      if (p.kind === "input") s.enter(p);
      else s.accept(p);
      return;
    case "ArrowDown":
    case "ArrowUp": {
      if (p.kind !== "pick" || e.metaKey || e.shiftKey) return;
      e.preventDefault();
      if (e.altKey) {
        s.moveGroup(p, e.key === "ArrowDown" ? 1 : -1);
        if (p.d.many) list?.focus();
        return;
      }
      const rows = visibleRows(p.d.items, p.value, p.d).filter((i) => !p.d.items[i].separator);
      // (in the list of many, ↑ from its first row: back to what's typed, as VS Code's)
      if (inList && e.key === "ArrowUp" && rows[0] === p.active) return void input?.focus();
      s.move(p, e.key === "ArrowDown" ? 1 : -1);
      if (p.d.many) list?.focus();
      return;
    }
    case "PageDown":
    case "PageUp":
      if (p.kind !== "pick" || e.metaKey || e.shiftKey) return;
      e.preventDefault();
      s.move(p, e.key === "PageDown" ? 1 : -1, Math.max(1, Math.floor((list?.clientHeight ?? ROW) / ROW) - 1));
      return;
    case "Home":
    case "End":
      if (p.kind !== "pick" || !(e.ctrlKey || e.metaKey) || e.shiftKey) return;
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
    case "Tab":
      if (e.ctrlKey || e.altKey || e.metaKey) return;
      return tabRound(e, box, "input, button, .quick-input-list, [role='checkbox']");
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

// (a button in a field's end: 20 px, its field's 22 less its border)
const INLINE_BUTTON = 20;

// Where the title bar's search box is (the app's command centre: TitleBar.tsx), if the page has one shown
function titleBox(): DOMRect | null {
  if (!document.documentElement.classList.contains("app-titled")) return null;
  const r = document.querySelector<HTMLElement>(".command-center")?.getBoundingClientRect();
  return r && r.width > 0 && r.height > 0 ? r : null;
}

// Find a Chat's place: its field where the title bar's search box is, measured before it's first drawn (no shift),
// again as that box moves or changes its size (the window resized); null: no box to take the place of (VS Code's
// place, at the top)
function useTitleBarPlace(on: boolean): TitleBarPlace | null {
  const at = (): TitleBarPlace | null => {
    const box = on ? titleBox() : null;
    return box ? titleBarPlace(box, document.documentElement.clientWidth) : null;
  };
  const [place, setPlace] = useState(at);
  useLayoutEffect(() => {
    if (!on) return undefined;
    // (a new place only when it moved: the list isn't drawn again for nothing, as the box is first observed)
    const again = (): void => setPlace((was) => {
      const now = at();
      return was && now && (Object.keys(now) as (keyof TitleBarPlace)[]).every((k) => was[k] === now[k]) ? was : now;
    });
    window.addEventListener("resize", again);
    const box = document.querySelector(".command-center");
    const sized = box && typeof ResizeObserver === "function" ? new ResizeObserver(again) : null;
    if (box) sized?.observe(box);
    return () => {
      window.removeEventListener("resize", again);
      sized?.disconnect();
    };
  }, [on]);
  return place;
}

function placeStyle(p: TitleBarPlace): Record<string, string> {
  return {
    left: `${p.left}px`, top: `${p.top}px`, width: `${p.width}px`, transform: "none",
    "--qi-pad": `${p.pad}px`, "--qi-field-x": `${p.fieldX}px`, "--qi-field-w": `${p.fieldWidth}px`, "--qi-field-h": `${p.fieldHeight}px`,
  };
}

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
  // (Find a Chat in the app: in the title bar's search box's place, its buttons in its field, no title row; where there's
  // no such box, as any pick list)
  const place = useTitleBarPlace(d.kind === "pick" && !!d.inTitleBar);
  const inTitle = !!place;
  const buttonsShown = buttons.map((b) => {
    const icon = CODICONS[b.icon];
    return (
      <button type="button" class="quick-input-button" key={b.index} title={b.tooltip} aria-label={b.tooltip}
        onClick={() => d.kind === "pick" && s.button(d, b.index)}>
        {icon ? <Icon name={icon} /> : b.tooltip}
      </button>
    );
  });
  const many = p.kind === "pick" && p.d.many;
  const problem = p.kind === "input" ? p.problem : null;
  const rows = p.kind === "pick" ? visibleRows(p.d.items, p.value, p.d) : [];
  const choices = p.kind === "pick" ? rows.filter((i) => !p.d.items[i].separator) : [];
  const allTicked = p.kind === "pick" && choices.length > 0 && choices.every((i) => p.ticked.includes(i));
  return (
    // (a press on what takes no keyboard keeps it where it is: in the box, or the list a row's press gives it to)
    <div class={"quick-input" + (place ? " in-title" : "")} role="dialog"
      aria-label={title ?? (d.kind === "pick" ? d.placeHolder : d.prompt)} style={place ? placeStyle(place) : undefined}
      onMouseDown={(e) => {
        if (e.target instanceof Element && !e.target.closest("input, button, [tabindex]")) e.preventDefault();
      }}>
      {!inTitle && (title || buttons.length) ? (
        <div class="quick-input-titlebar">
          <div class="quick-input-side" />
          <div class="quick-input-title">{title ?? ""}</div>
          <div class="quick-input-side right">{buttonsShown}</div>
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
              style={inTitle && buttons.length ? { paddingRight: `${6 + INLINE_BUTTON * buttons.length}px` } : undefined}
              {...(p.kind === "pick"
                ? { role: "combobox", "aria-expanded": choices.length > 0, "aria-autocomplete": "list", "aria-controls": partId(d, "list"),
                    "aria-activedescendant": p.active !== undefined && choices.includes(p.active) ? partId(d, `row-${p.active}`) : undefined }
                : { "aria-describedby": partId(d, "message") })}
              onInput={(e) => s.typed(p, (e.currentTarget as HTMLInputElement).value)} />
            {many && p.kind === "pick" ? <span class="quick-input-count">{WORDS.selected(p.ticked.length)}</span> : null}
            {inTitle && buttons.length ? <div class="quick-input-inline">{buttonsShown}</div> : null}
          </div>
          {p.kind === "input" ? (
            <div id={partId(d, "message")} class={"quick-input-message" + (problem ? " problem" : "")} aria-live="polite">{problem || inputMessage(p.d.prompt)}</div>
          ) : null}
        </div>
        {many && p.kind === "pick" ? <button type="button" class="btn quick-input-ok" onClick={() => s.accept(p)}>{WORDS.ok}</button> : null}
      </div>
      {p.kind === "pick" ? <BusyBar busy={!!p.d.busy} /> : null}
      {/* (how many rows show, said as it changes, as VS Code's quick pick says it: for the screen reader alone) */}
      {p.kind === "pick" ? <div class="dialog-unseen" aria-live="polite">{WORDS.results(choices.length)}</div> : null}
      {p.kind === "pick" && choices.length ? (
        <div class="quick-input-list" id={partId(d, "list")} ref={list} role="listbox" tabIndex={-1} aria-multiselectable={many}>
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
  const label = shownLabel(item.label);
  const own = item.icon ? CODICONS[item.icon] : undefined;
  const description = item.description ? shownText(item.description).text : "";
  const detail = item.detail ? shownText(item.detail).text : "";
  return (
    <div class={"quick-input-row" + (active ? " active" : "") + (detail ? " with-detail" : "") + (border ? " heading-border" : "")
      + (item.heading ? ` heading-${item.heading}` : "")}
      style={item.indent ? { "--qi-indent": String(item.indent) } : undefined}
      id={partId(p.d, `row-${index}`)} data-index={index} role="option" aria-selected={p.d.many ? ticked : active}
      onClick={() => s.clicked(p, index)}>
      {p.d.many ? <span class={"quick-input-check" + (ticked ? " on" : "")} aria-hidden="true">{ticked ? <Icon name={TICK} /> : null}</span> : null}
      <div class="quick-input-row-lines">
        <div class="quick-input-row-line">
          {own ? <Icon name={own} class="quick-input-icon" /> : null}
          {label.icons.map((l, i) => <Icon key={i} name={l.icon} class={"quick-input-icon" + (l.turned ? " turned" : "")} />)}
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
  const message = useRef<HTMLDivElement>(null); // (its text, which scrolls in a short window)
  useLayoutEffect(() => primary.current?.focus(), []);
  const answer = (index: number | null) => {
    s.act(d, index);
    s.changed();
  };
  return (
    <div class="dialog-modal-block" onWheel={(e) => {
      const text = message.current;
      if (!text || !(e.target instanceof Node) || !text.contains(e.target) || !wheelScrolls(e.deltaY, text)) e.preventDefault();
    }}>
      {/* (VS Code's .dialog-shadow: the dialog's own shadow, around its box) */}
      <div class="dialog-shadow">
        <div class="dialog-box" role="alertdialog" aria-modal="true" aria-labelledby={partId(d, "text")}
          aria-describedby={d.detail ? partId(d, "detail") : undefined}>
          <div class="dialog-toolbar-row">
            <button type="button" class="dialog-tool" title={WORDS.close} aria-label={WORDS.close} tabIndex={-1} onClick={() => answer(null)}>
              <Icon name={I.close} />
            </button>
          </div>
          <div class="dialog-message-row" ref={message}>
            <span class={"dialog-icon " + d.level}><Icon name={LEVEL_ICON[d.level]} /></span>
            <div class="dialog-message-container">
              <div class="dialog-message" id={partId(d, "text")}>{d.text}</div>
              {d.detail ? <div class="dialog-message-detail" id={partId(d, "detail")}>{d.detail}</div> : null}
            </div>
          </div>
          <div class="dialog-buttons-row">
            <div class="dialog-buttons">
              {modalButtons(d.actions, d.close).map((b) => (
                <button type="button" key={`${b.index}`} ref={b.primary ? primary : undefined} class={b.primary ? "btn" : "btn secondary"}
                  onClick={() => answer(b.index)}>{b.label}</button>
              ))}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- a toast

function Toast({ t, s, el }: { t: ToastOpen; s: Shown; el: (el: HTMLElement | null) => void }) {
  const d = t.d;
  const actions = d.kind === "message" ? d.actions : [];
  // (one with actions is always unfolded; another folds to a line, its chevron unfolding it: its source, Talpy Den,
  // shows then, as on every toast VS Code gives a source; unfolded, it stays till it's folded again or closed)
  const expanded = actions.length > 0 || t.expanded;
  const level = d.kind === "message" ? d.level : "info";
  const text = d.kind === "message" ? d.text : d.title;
  // (said as it comes through VS Code's alert region: DialogLayer, util/aria.ts)
  return (
    <div class="dialog-toast" ref={el}>
      <div class="dialog-toast-main">
        <span class={"dialog-toast-icon " + level}><Icon name={LEVEL_ICON[level]} /></span>
        <div class={"dialog-toast-message" + (expanded ? " expanded" : "")}>{text}</div>
        <div class="dialog-toast-toolbar">
          {!actions.length ? (
            <button type="button" class="dialog-tool" title={t.expanded ? WORDS.collapse : WORDS.expand} aria-label={t.expanded ? WORDS.collapse : WORDS.expand}
              aria-expanded={t.expanded} onClick={() => s.fold(t)}>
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

// VS Code's infinite progress bar: its bit crossing it smoothly from the left while it's busy (Spinner.tsx useMoving)
function BusyBar({ busy }: { busy: boolean }) {
  const bit = useRef<HTMLDivElement>(null);
  useMoving(bit, PROGRESS_FRAMES, PROGRESS_MS, { on: busy, fromNow: true });
  return (
    <div class={"dialog-progress" + (busy ? " busy" : "")} aria-hidden="true">
      <div class="dialog-progress-bit" ref={bit} />
    </div>
  );
}

// A task's spinner in the status line (VS Code's sync~spin, turned smoothly: Spinner.tsx)
function Spin() {
  return (
    <Spinner class="dialog-spin">
      <Icon name={I.refresh} />
    </Spinner>
  );
}
