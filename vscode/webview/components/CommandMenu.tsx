// The app's command menu: VS Code's command palette, for a page of the app (the dashboard's, a Talpy Chat window's),
// which has no VS Code to show one. In VS Code its pages never draw it (main.tsx and chat.tsx make it in the app only).
// - It opens on Ctrl+Shift+P (keys.mjs's app key "commands"), from the toolbar's … (Command Palette...), and when the
//   host shows it (appShow commands): util/appCommands.ts openCommandMenu. Ctrl+, runs Open Settings (keys.mjs's
//   "settings"), as VS Code's opens its settings.
// - What it lists is the host's (appCommands, as the page sets util/appCommands.ts's commandsTold: the commands the
//   window's context and the settings show; Talpy Chat's in a chat window, and in the dashboard's window while a tile of
//   its chat area has the keyboard: tileChat, as VS Code's palette follows the focus), as VS Code's palette lists them: "Category: Title", what's typed matched and its letters in
//   bold, the recently used first under "recently used", with Remove from Recently Used, the rest under "other
//   commands", "similar commands" last, and the key the app has for one (util/commandMenu.ts; VS Code 1.147's words).
// - It looks and works as VS Code's quick input (DialogLayer.tsx's, the same parts and styles, its progress bar's 2 px
//   too): at the top, the keyboard in its box; ↑ ↓ and Ctrl+↑ ↓ (PageUp, PageDown, Ctrl+Home, Ctrl+End, each with Alt
//   too, as VS Code 1.147's quick input binds them on Linux) move round the rows, Alt+↑ ↓ and Ctrl+Alt+↑ ↓ from group to
//   group (recently used, other commands, similar commands: dialogs.ts groupStep), Enter runs the one under the
//   cursor (appCommand, remembered by the host as run from the menu), Escape or a press elsewhere closes it, the
//   keyboard back where it was; so does the window losing the focus (VS Code's quick input hides as its focus tracker
//   blurs: workbench.quickOpen.closeOnFocusLost). Tab goes round what VS Code's quick input has (it has no Tab handler
//   of its own: the page's order there): the box, the list, the active row's Remove from Recently Used (its focused
//   row shows its buttons: .monaco-list-row.focused .quick-input-list-entry-action-bar); Enter or Space on that one
//   removes it. While it's open, the keys typed in it are its own: they reach none of the page's listeners
//   (util/popupKeys.ts; Escape closes it, not the find bar behind it nor a game). Nothing animates.
// - One quick input at a time, as VS Code's: a host's pick, input box or modal shown closes it (the keyboard in that
//   box), and it shown dismisses a host's pick (util/quickInput.ts).

import type { ComponentChildren } from "preact";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import type { AppCommandItem, AppPageMessage } from "../../../core/src/shared/app";
import { bindingMatches, bindingsOf } from "../../vendor/keys.mjs";
import { commandsTold, menuAsked, openCommandMenu } from "../util/appCommands";
import { appKeyOf, commandLabel, commandRows, keyParts, MENU_WORDS } from "../util/commandMenu";
import { groupStep, type Match } from "../util/dialogs";
import { I, Icon } from "../util/icons";
import { holdKeys } from "../util/popupKeys";
import { quickInputOpened, quickInputShown } from "../util/quickInput";
import { useStore } from "../util/store";

const MAC = typeof navigator !== "undefined" && /Mac/.test(navigator.platform);
const OPEN = bindingsOf("commands", "app");
const SETTINGS = bindingsOf("settings", "app");
const ROW = 22;

// The keys of the menu's binding, as VS Code's keybinding label draws them
export function KeyLabel({ binding }: { binding: string }) {
  const parts = keyParts(binding);
  return (
    <span class="monaco-keybinding" aria-hidden="true">
      {parts.flatMap((p, i) => [
        ...(i ? [<span key={`+${i}`} class="monaco-keybinding-key-separator">+</span>] : []),
        <span key={i} class="monaco-keybinding-key">{p}</span>,
      ])}
    </span>
  );
}

export function CommandMenu({ post, inChat, tileChat }: { post: (m: AppPageMessage) => void; inChat: boolean; tileChat?: () => boolean }) {
  const told = useStore(commandsTold);
  const opens = useStore(menuAsked);
  const [open, setOpen] = useState(false);
  const [value, setValue] = useState("");
  const [active, setActive] = useState(0); // (the row under the cursor, of those shown)
  const box = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const back = useRef<(() => void) | null>(null); // (the keyboard back where it was)
  const keys = useRef<(e: KeyboardEvent) => void>(() => undefined); // (this draw's: its rows and cursor)
  const mine = useRef(0); // (its own showing, as util/quickInput.ts counts them: a host's box after it takes its place)

  // Ctrl+Shift+P and Ctrl+, wherever the keyboard is on the page (a box of the host's keeps its keys: DialogLayer's;
  // the menu's own, while it's open: util/popupKeys.ts)
  useLayoutEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.isComposing || e.defaultPrevented) return;
      if (OPEN.some((b) => bindingMatches(b, e, MAC))) {
        e.preventDefault();
        openCommandMenu();
      } else if (SETTINGS.some((b) => bindingMatches(b, e, MAC))) {
        e.preventDefault();
        post({ type: "appCommand", id: "talpyDen.openSettings" });
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  // Open: every key typed in it is its own, before any of the page's listeners
  useLayoutEffect(() => {
    if (!open) return undefined;
    // (every key: what's typed in it is the menu's alone)
    return holdKeys({ inside: (t) => !!box.current?.contains(t), key: (e) => {
      keys.current(e);
      return true;
    } });
  }, [open]);

  // Opened: empty, the cursor on the first row, the keyboard in it (where it was kept, to go back to)
  useEffect(() => {
    if (!opens) return;
    if (!open) {
      const at = document.activeElement;
      back.current = at instanceof HTMLElement && at !== document.body && !box.current?.contains(at) ? () => at.isConnected && at.focus() : null;
    }
    setValue("");
    setActive(0);
    setOpen(true);
    quickInputOpened("commands");
    mine.current = quickInputShown.get()?.n ?? 0;
  }, [opens]);
  useLayoutEffect(() => {
    if (open) input.current?.focus();
  }, [open, opens]);

  // A press elsewhere closes it, as VS Code's quick input does on losing the focus; so does the window's blur (the
  // keyboard back where it was, for when the window has it again); a box of the host's that takes the keyboard (a
  // pick, an input box, a modal) takes its place, the keyboard left in that box
  // (as it's drawn open, not a frame later: a box of the host's may come at once)
  useLayoutEffect(() => {
    if (!open) return undefined;
    const onPointer = (e: PointerEvent) => {
      if (box.current && e.target instanceof Node && box.current.contains(e.target)) return;
      setOpen(false);
    };
    const onBlur = () => {
      setOpen(false);
      const to = back.current;
      back.current = null;
      to?.();
    };
    const gaveWay = () => {
      const now = quickInputShown.get();
      if (!now || now.by !== "host" || now.n <= mine.current) return;
      setOpen(false);
      back.current = null;
    };
    gaveWay();
    const off = quickInputShown.subscribe(gaveWay);
    document.addEventListener("pointerdown", onPointer, true);
    window.addEventListener("blur", onBlur);
    return () => {
      document.removeEventListener("pointerdown", onPointer, true);
      window.removeEventListener("blur", onBlur);
      off();
    };
  }, [open]);

  // (the cursor's row in sight)
  useLayoutEffect(() => {
    if (open) list.current?.querySelector(".quick-input-row.active")?.scrollIntoView({ block: "nearest" });
  });

  if (!open) return null;
  // (a chat's commands: a chat window's, or a tile's with the keyboard, which keeps it while the menu is open)
  const chatHere = inChat || !!tileChat?.();
  const items: AppCommandItem[] = (chatHere ? told?.inChat : told?.palette) ?? [];
  const rows = commandRows(items, value, told?.recent ?? []);
  const at = rows.length ? Math.min(active, rows.length - 1) : -1;

  const close = (refocus = true) => {
    setOpen(false);
    if (refocus) back.current?.();
    back.current = null;
  };
  const run = (k: number) => {
    const row = rows[k];
    if (!row) return; // (No matching commands: nothing)
    close();
    post({ type: "appCommand", id: items[row.index].id, palette: true });
  };
  const move = (to: number) => setActive(rows.length ? ((to % rows.length) + rows.length) % rows.length : 0);
  // (the active row's button: Remove from Recently Used, the one a row has)
  const rowButton = () => list.current?.querySelector<HTMLButtonElement>(".quick-input-row.active .quick-input-row-button") ?? null;
  keys.current = (e: KeyboardEvent) => {
    if (e.isComposing) return;
    const plain = !e.metaKey && !e.shiftKey; // (Ctrl and Alt: as VS Code's quick input binds its keys)
    const page = Math.max(1, Math.floor((list.current?.clientHeight ?? ROW) / ROW) - 1);
    const onButton = !!document.activeElement && document.activeElement === rowButton();
    switch (e.key) {
      case "Escape":
        e.preventDefault();
        close();
        return;
      case "Enter":
      case " ":
        if (onButton) return; // (the button's own: it removes the row)
        if (e.key === " ") break;
        e.preventDefault();
        run(at);
        return;
      case "ArrowDown":
      case "ArrowUp":
        if (!plain) return;
        e.preventDefault();
        if (e.altKey) {
          const starts = rows.flatMap((row, k) => (k === 0 || row.heading ? [k] : []));
          setActive(Math.max(0, groupStep(starts, at, e.key === "ArrowDown" ? 1 : -1, rows.length - 1)));
        } else move(at + (e.key === "ArrowDown" ? 1 : -1));
        return;
      case "PageDown":
      case "PageUp":
        if (!plain) return;
        e.preventDefault();
        setActive(Math.max(0, Math.min(rows.length - 1, at + (e.key === "PageDown" ? page : -page))));
        return;
      case "Home":
      case "End":
        if (!e.ctrlKey || !plain) return;
        e.preventDefault();
        setActive(e.key === "End" ? Math.max(0, rows.length - 1) : 0);
        return;
      case "Tab": {
        if (e.ctrlKey || e.altKey || e.metaKey) return;
        e.preventDefault();
        // (round what VS Code's quick input has, in the page's order: the box, the list, the active row's button)
        const stops = [input.current, list.current, rowButton()].filter((el): el is HTMLInputElement | HTMLDivElement | HTMLButtonElement => !!el);
        const now = stops.indexOf(document.activeElement as HTMLInputElement);
        stops[(now + (e.shiftKey ? -1 : 1) + stops.length) % stops.length]?.focus();
        return;
      }
    }
    // (a key that types, pressed on the list or a row's button: it types in the box)
    if (document.activeElement !== input.current && e.key.length === 1 && !e.ctrlKey && !e.altKey && !e.metaKey) input.current?.focus();
  };
  const id = (part: string) => `command-menu-${part}`;
  return (
    <div class="dialog-layer command-menu">
      <div class="quick-input" role="dialog" aria-label={MENU_WORDS.title} ref={box}
        onMouseDown={(e) => {
          if (e.target instanceof Element && !e.target.closest("input, button")) e.preventDefault();
        }}>
        <div class="quick-input-header">
          <div class="quick-input-and-message">
            <div class="quick-input-filter">
              <input ref={input} class="quick-input-box" type="text" value={value} placeholder={MENU_WORDS.placeholder} spellcheck={false}
                autocomplete="off" role="combobox" aria-expanded={true} aria-autocomplete="list" aria-controls={id("list")}
                aria-activedescendant={at >= 0 ? id(`row-${at}`) : undefined}
                onInput={(e) => {
                  setValue((e.currentTarget as HTMLInputElement).value);
                  setActive(0);
                }} />
            </div>
          </div>
        </div>
        {/* (VS Code's quick input's progress bar, 2 px, done: nothing runs while it shows) */}
        <div class="dialog-progress" aria-hidden="true" />
        <div class="quick-input-list" id={id("list")} ref={list} role="listbox" tabIndex={-1}>
          {rows.length ? rows.map((row, k) => {
            const item = items[row.index];
            const binding = appKeyOf(item.id, chatHere, !inChat);
            return (
              <div key={item.id} id={id(`row-${k}`)} role="option" aria-selected={k === at}
                class={"quick-input-row" + (k === at ? " active" : "") + (row.heading && k > 0 ? " heading-border" : "")}
                onClick={() => run(k)}>
                <div class="quick-input-row-lines">
                  <div class="quick-input-row-line">
                    <span class="quick-input-label"><Marked text={commandLabel(item)} matches={row.matches} /></span>
                  </div>
                </div>
                {binding ? <span class="quick-input-keybinding"><KeyLabel binding={binding} /></span> : null}
                {row.heading ? <span class="quick-input-heading">{row.heading}</span> : null}
                {row.recent ? (
                  <button type="button" class="quick-input-row-button" title={MENU_WORDS.removeRecent} aria-label={MENU_WORDS.removeRecent}
                    onClick={(e) => {
                      e.stopPropagation();
                      post({ type: "appForget", id: item.id });
                      input.current?.focus();
                    }}>
                    <Icon name={I.close} />
                  </button>
                ) : null}
              </div>
            );
          }) : (
            <div class="quick-input-row active" role="option" aria-selected={true}>
              <span class="quick-input-label">{MENU_WORDS.noResults}</span>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

// A label with the letters that match in bold, as VS Code's quick pick shows them
function Marked({ text, matches }: { text: string; matches: readonly Match[] }) {
  if (!matches.length) return <>{text}</>;
  const parts: ComponentChildren[] = [];
  let at = 0;
  for (const m of matches) {
    if (m.start > at) parts.push(text.slice(at, m.start));
    parts.push(<span class="quick-input-highlight">{text.slice(m.start, m.end)}</span>);
    at = m.end;
  }
  parts.push(text.slice(at));
  return <>{parts}</>;
}
