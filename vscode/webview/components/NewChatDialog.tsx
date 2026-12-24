// The New Chat dialog, the app's and VS Code's (core/src/shared/newChat.ts: the core asks it for New Chat…, everywhere it
// starts one). Calm and compact, its choices as controls: in the title line the agent (each Claude account and each other
// agent ready on the machine picked, the default marked, Add Agent… last) and the machine (a menu where there are
// several); the task; the folder (the newest preselected; a menu of the others, Home and Choose a Folder… or Type a
// Folder…; none known yet: those two up front; the window's own, where the place picked always opens there), where it
// opens (Talpy Chat, Terminal, Claude Code: where there's a choice), and the model, effort and mode it starts with
// (the last chat's with that agent): those the agent offers, starred models first, then those used last. Start, or its ▾:
// a task with no window, now, after the usage limit resets or later (Claude's).
// Nothing ready on the machine picked: so, with Add Agent…. The core sent every choice and the words about what happens
// where; util/newChat.ts keeps what's picked, and the answer goes back once (DialogLayer: Shown).
// Keys: the layer hands it every key while it shows (none reaches the page): Enter in the task starts (Shift+Enter: a
// new line), Escape cancels (a menu open: closes it), Tab goes round task → folder → open in → the chips → Start →
// Cancel → the agent → the machine, ← → pick where it opens, ↓ opens a menu, ↑ ↓ Enter in it (ChoiceMenu.tsx). Over the
// dimmed page, as a modal message is; or drawn in place, as a page's own content (form.inPlace: VS Code's empty Talpy Chat
// view, newChat.tsx): nothing dimmed, no Cancel, Tab leaves it, and the task takes the keyboard only once the page has it.
// There a new form takes the place of the one answered; till the first is told (no machine), its title and task alone.

import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import type { OptionKind } from "../../../core/src/shared/agentOptions";
import { containerOf } from "../../../core/src/shared/model";
import type { NewChatPlace, NewChatWhen } from "../../../core/src/shared/newChat";
import type { NewChatOpen, Shown } from "../util/dialogState";
import { AGENT_ICON, I, Icon, type IconName, TalpyChatLogo } from "../util/icons";
import {
  accountOf, agentRows, answerFor, chipsOf, entryOf, folderLabel, folderPicked, followForm, initialState, laterChoices, machineLabel,
  nextForm, type NewChatState, noneReady, ownFolder, picked, placeHint, placeShown, searchHint, startProblem, taskHint, withChosen, withEntry, withMachine, WORDS,
} from "../util/newChat";
import { ChoiceMenu, choiceRows, firstActive, keyAt, menuKey, rowAt, type MenuRow } from "./ChoiceMenu";

type MenuId = "agent" | "machine" | "folder" | OptionKind | "later";

// (this computer, an SSH host, a container: each its icon, as in the lists)
const machineIcon = (id: string): IconName => (!id ? I.computer : containerOf(id) ? I.container : I.host);
const LINES_MAX = 8; // (the task box grows to this many lines, then scrolls; in a taller window to two fifths of it, REST left for the other rows)
const REST = 440;
const TASK_TOLD_MS = 300; // (the typing paused this long: the task so far is told)

// (under: a modal message is over it; one drawn in place: it's answered, the next form still to come)
export function NewChatDialog({ n, s, under }: { n: NewChatOpen; s: Shown; under: boolean }) {
  const form = n.d.form;
  const inPlace = !!form.inPlace;
  const looking = inPlace && !form.machines.length;
  const [st, setSt] = useState<NewChatState>(() => initialState(form));
  const [menu, setMenu] = useState<{ id: MenuId; on: string; query: string } | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const taskBox = useRef<HTMLTextAreaElement>(null);
  const typedBox = useRef<HTMLInputElement>(null);
  const focusTyped = useRef(false); // (Type a Folder… picked: its box takes the keyboard once it's drawn)
  const told = useRef(n.told); // (the chosen folders taken)
  const now = useRef({ st, menu });
  now.current = { st, menu };
  const entry = entryOf(form, st);
  const a = accountOf(form, st);
  const place = placeShown(a, st);
  const problem = startProblem(form, st);
  const later = laterChoices(form, st);
  const { hint: placeLine, note } = placeHint(form, st);
  const id = (part: string) => `new-chat-${n.d.id}-${part}`;

  // (its answer as it stands, for a dismissal that keeps the task: Shown)
  n.answer = () => answerFor(form, now.current.st, false);

  // The folder Choose a Folder… picked, as the core tells it: the folder now
  useLayoutEffect(() => {
    if (n.told === told.current) return;
    told.current = n.told;
    const chosen = n.chosen;
    if (chosen) setSt((x) => withChosen(x, chosen));
  }, [n.told]);

  // A newer form (a machine answered, a model starred): what's picked stays
  const wasForm = useRef({ n, form });
  useLayoutEffect(() => {
    const was = wasForm.current;
    wasForm.current = { n, form };
    if (was.form !== form) setSt((x) => (was.n === n ? followForm(form, x, was.form) : nextForm(form, x, was.form, !!was.n.started)));
  }, [form]);

  // The task so far, told as the typing pauses: kept should this page go (in place: what's picked too)
  const toldTask = useRef(st.task);
  const tell = (used = false) => {
    toldTask.current = now.current.st.task;
    s.newChatTyped(n, toldTask.current, inPlace ? { ...n.answer!(), ...(used ? { used } : {}) } : undefined);
  };
  useEffect(() => {
    if (inPlace ? !st.touched : st.task === toldTask.current) return;
    const t = setTimeout(tell, TASK_TOLD_MS);
    return () => clearTimeout(t);
  }, [inPlace ? st : st.task]);

  // In place: the keyboard in the task once the page has it and nothing in it does, never taken from the window; gone
  // elsewhere, a menu open closes, and what's there is told at once
  const leave = useRef(tell);
  leave.current = () => {
    setMenu(null);
    if (now.current.st.touched) tell();
  };
  useLayoutEffect(() => {
    if (!inPlace) return;
    const came = () => {
      if (document.hasFocus() && document.activeElement === document.body) taskBox.current?.focus();
    };
    const left = () => leave.current();
    came();
    window.addEventListener("focus", came);
    window.addEventListener("blur", left);
    return () => {
      window.removeEventListener("focus", came);
      window.removeEventListener("blur", left);
    };
  }, []);

  // The keyboard in the task as it shows, the caret at its end; again once a modal message over it is gone
  useLayoutEffect(() => {
    if (under || inPlace) return;
    const root = box.current;
    if (root && root.contains(document.activeElement)) return;
    const t = taskBox.current;
    if (!t) return;
    t.focus();
    t.setSelectionRange(t.value.length, t.value.length);
  }, [under]);

  // The task box as tall as its text, up to LINES_MAX lines, or more in a taller window
  useLayoutEffect(() => {
    const t = taskBox.current;
    if (!t) return;
    t.style.height = "";
    const line = parseFloat(getComputedStyle(t).lineHeight) || 18;
    const room = Math.max(line * LINES_MAX + (t.offsetHeight - t.clientHeight) + 8, Math.min(window.innerHeight * 0.4, window.innerHeight - REST));
    if (t.scrollHeight > t.clientHeight) t.style.height = `${Math.min(t.scrollHeight + (t.offsetHeight - t.clientHeight), room)}px`;
  }, [st.task]);

  // One it opens with (a chat's summary, Continue With…) shows from its first line: it's read before it's sent
  useLayoutEffect(() => {
    if (taskBox.current) taskBox.current.scrollTop = 0;
  }, []);

  useLayoutEffect(() => {
    if (!focusTyped.current) return;
    focusTyped.current = false;
    typedBox.current?.focus();
  });

  const set = (change: Partial<NewChatState>) => setSt((x) => picked(x, change));
  const start = (when: NewChatWhen) => {
    const cur = now.current.st;
    if (startProblem(form, cur, when)) return;
    s.newChatAnswered(n, answerFor(form, cur, true, when));
  };
  const cancel = () => s.newChatAnswered(n, answerFor(form, now.current.st, false));
  const addAgent = () => s.newChatAnswered(n, answerFor(form, now.current.st, false, "now", true));
  const typeFolder = () => {
    focusTyped.current = true;
    setSt((x) => picked(x, { folder: { kind: "typed", text: x.typed } }));
  };
  const chooseFolder = () => s.chooseFolder(n, now.current.st.entry);

  // Each menu's rows, as things stand (query: what's typed in its search box)
  const rows = (which: MenuId, query = ""): MenuRow[] => {
    switch (which) {
      case "agent": {
        const out: MenuRow[] = agentRows(form, st).map((r) => ({
          key: r.id, label: r.name, detail: r.detail || undefined, icon: AGENT_ICON, checked: r.checked, pick: () => setSt((x) => withEntry(form, x, r.id)),
        }));
        // (the machine still looked at: more may come; or an agent you added that waits for its adapter)
        const on = out.length ? form.machines.find((m) => m.id === st.machine) : undefined;
        for (const note of [on?.note, on?.needs]) if (note) out.push({ key: note, label: note, problem: "", pick: () => undefined });
        return [...out, { key: "add", label: WORDS.addAgent, ...(out.length ? { heading: "" } : {}), pick: addAgent }];
      }
      case "machine":
        return form.machines.map((m) => ({
          key: m.id || "-", label: m.label, detail: m.note || undefined, icon: machineIcon(m.id), checked: m.id === st.machine, pick: () => setSt((x) => withMachine(form, x, m.id)),
        }));
      case "folder": {
        const out: MenuRow[] = a.folders.map((f) => ({
          key: `f:${f.path}`, label: f.short, detail: f.note, icon: I.folder, checked: st.folder.kind === "listed" && st.folder.path === f.path,
          pick: () => set({ folder: { kind: "listed", path: f.path } }),
        }));
        const chosen = st.chosen?.machine === st.machine ? st.chosen.path : "";
        if (chosen && a.other === "choose" && !a.folders.some((f) => f.path === chosen)) {
          out.unshift({ key: "chosen", label: folderLabel(a, { ...st, folder: { kind: "chosen", path: chosen } })?.text ?? chosen, icon: I.folder,
                        checked: st.folder.kind === "chosen", pick: () => set({ folder: { kind: "chosen", path: chosen } }) });
        }
        if (a.home) out.push({ key: "home", label: WORDS.home, icon: I.home, checked: st.folder.kind === "home", pick: () => set({ folder: { kind: "home" } }) });
        const apart = out.length ? "" : undefined; // (a line over it, under the folders)
        out.push(a.other === "choose"
          ? { key: "choose", label: WORDS.chooseFolder, icon: I.chooseFolder, heading: apart, pick: chooseFolder }
          : { key: "type", label: WORDS.typeFolder, icon: I.edit, heading: apart, checked: st.folder.kind === "typed", pick: typeFolder });
        return out;
      }
      case "model":
      case "effort":
      case "mode":
        return entry ? choiceRows(which, entry, st[which], query, (v) => set({ [which]: v }), (model, on) => s.newChatStar(n, { entry: entry.id, model, on })) : [];
      case "later":
        return later.map((l) => ({ key: l.when, label: l.label, detail: l.problem || l.detail, ...(l.problem ? { problem: l.problem } : {}), pick: () => start(l.when) }));
    }
  };

  const openMenu = (which: MenuId, from: "picked" | "first" | "last" = "picked", query = "") => {
    if (inPlace && !menu && (which === "agent" || which === "machine")) tell(true);
    const list = rows(which, query);
    setMenu({ id: which, on: keyAt(list, firstActive(list, from)), query });
  };
  // (its button has the keyboard again: a search box in it had it)
  const closeMenu = (which: MenuId) => {
    setMenu(null);
    box.current?.querySelector<HTMLElement>(`[data-menu="${which}"]`)?.focus();
  };
  const toggleMenu = (which: MenuId) => (menu?.id === which ? closeMenu(which) : openMenu(which));
  const pickRow = (row: MenuRow | undefined) => {
    if (!row || row.problem !== undefined || !now.current.menu) return;
    closeMenu(now.current.menu.id);
    row.pick();
  };
  // (a search box over the menu: a long model list's)
  const searchOf = (which: MenuId) => (entry && which === "model" ? searchHint(which, entry) : "");

  // Every key while it shows (DialogLayer hands them over, none reaching the page)
  n.keys = (e: KeyboardEvent) => {
    const root = box.current;
    if (!root || e.isComposing || under) return;
    const target = e.target instanceof HTMLElement && root.contains(e.target) ? e.target : null;
    const open = now.current.menu;
    if (open) {
      const list = rows(open.id, open.query);
      const mine = menuKey(e, list, rowAt(list, open.on), !!searchOf(open.id), {
        move: (to) => setMenu({ ...open, on: keyAt(list, to) }), pick: pickRow, close: () => closeMenu(open.id),
      });
      if (!mine) {
        closeMenu(open.id);
        if (!inPlace) goRound(root, e);
      }
      return;
    }
    if (inPlace && (e.key === "Escape" || e.key === "Tab" || !target)) return; // (the page's, or VS Code's)
    if (e.key === "Escape") {
      e.preventDefault();
      cancel();
      return;
    }
    if (e.key === "Tab") return goRound(root, e);
    if (!target) {
      // (the keyboard elsewhere on the page, behind the dialog: into the task)
      e.preventDefault();
      taskBox.current?.focus();
      return;
    }
    if (e.key === "Enter") {
      const typing = target === taskBox.current || target === typedBox.current;
      if (typing && e.shiftKey) return; // (a new line)
      if (typing || e.ctrlKey || e.metaKey) {
        e.preventDefault();
        start("now");
      }
      return; // (a button: its own click)
    }
    if (target.getAttribute("role") === "radio" && ["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(e.key)) {
      e.preventDefault();
      const offered = a.places.map((p) => p.place);
      const at = offered.indexOf(place ?? offered[0]);
      const to = offered[(at + (e.key === "ArrowLeft" || e.key === "ArrowUp" ? -1 : 1) + offered.length) % offered.length];
      if (to) {
        set({ place: to });
        root.querySelector<HTMLElement>(`[data-place="${to}"]`)?.focus();
      }
      return;
    }
    const opens = target.dataset.menu as MenuId | undefined;
    if (opens && (e.key === "ArrowDown" || e.key === "ArrowUp")) {
      e.preventDefault();
      openMenu(opens, e.key === "ArrowUp" ? "last" : "picked");
    }
  };

  const menuFor = (which: MenuId, label: string) => {
    if (menu?.id !== which) return null;
    const hint = searchOf(which);
    const list = rows(which, menu.query);
    return <ChoiceMenu id={id(which)} label={label} rows={list} active={rowAt(list, menu.on)} onPick={pickRow} onHover={(to) => setMenu({ ...menu, on: keyAt(list, to) })}
      up={which === "later"} {...(hint ? { search: { hint, text: menu.query, onText: (query: string) => openMenu(which, "first", query) } } : {})} />;
  };
  // (a control whose menu the keyboard moves through from it: a combobox of the select-only kind)
  const cursor = menu ? rowAt(rows(menu.id, menu.query), menu.on) : -1;
  const menuButton = (which: MenuId) => ({
    "data-menu": which, role: "combobox" as const, "aria-haspopup": "listbox" as const, "aria-expanded": menu?.id === which,
    "aria-controls": menu?.id === which ? id(which) : undefined,
    "aria-activedescendant": menu?.id === which && cursor >= 0 ? id(`${which}-${cursor}`) : undefined,
    onClick: () => toggleMenu(which),
  });

  const shownFolder = folderLabel(a, st);
  const own = ownFolder(a, st);
  const none = st.folder.kind === "none";
  const typing = st.folder.kind === "typed";
  const typedWrong = typing && !!st.typed.trim() && !folderPicked(a, st);
  const starts = chipsOf(form, st);
  const nothing = noneReady(form, st);
  const machine = machineLabel(form, st);
  // (where it opens: shown where there's a choice, or something to say about it)
  const placeRow = a.places.length > 1 || (!!a.places.length && place !== "talpy") || !!note || a.off.length > 0;
  const hint = taskHint(form, st);
  const agentName = entry?.name ?? WORDS.noAgent;

  return (
    <div class={inPlace ? "new-chat-here" : "dialog-modal-block new-chat-block"} onMouseDown={(e) => {
      // (a press outside an open menu closes it; on the dimmed page, nothing else: what's typed stays)
      const t = e.target instanceof Element ? e.target : null;
      if (menu && !t?.closest(".nc-menu, [data-menu]")) setMenu(null);
      if (t && !t.closest(".new-chat")) e.preventDefault();
    }}>
      <div class="new-chat" ref={box} {...(inPlace ? { role: "form" as const } : { role: "dialog" as const, "aria-modal": "true" as const })} aria-labelledby={id("title")}>
        <div class="nc-head">
          <span class="nc-title" id={id("title")} title={form.title}>{form.title}</span>
          {looking ? null : <span class="nc-who">
            {form.fixed ? (
              <span class="nc-account nc-plain" title={agentName}><Icon name={AGENT_ICON} /><span class="nc-text">{agentName}</span></span>
            ) : (
              <span class="nc-wrap">
                <button type="button" class="nc-account nc-ghost" title={`${WORDS.agent}: ${agentName}${entry?.command ? `\n${entry.command}` : ""}`} aria-label={`${WORDS.agent}: ${agentName}`} {...menuButton("agent")}>
                  <Icon name={AGENT_ICON} />
                  <span class="nc-text">{agentName}</span>
                  <Icon name={I.unfolded} class="turned nc-chevron" />
                </button>
                {menuFor("agent", WORDS.agent)}
              </span>
            )}
            {form.machines.length > 1 && !form.fixed ? (
              <span class="nc-wrap">
                <button type="button" class="nc-account nc-ghost" title={`${WORDS.machine}: ${machine}`} aria-label={`${WORDS.machine}: ${machine}`} {...menuButton("machine")}>
                  <Icon name={machineIcon(st.machine)} />
                  <span class="nc-text">{machine}</span>
                  <Icon name={I.unfolded} class="turned nc-chevron" />
                </button>
                {menuFor("machine", WORDS.machine)}
              </span>
            ) : (
              <span class="nc-account nc-plain" title={machine}><Icon name={machineIcon(st.machine)} /><span class="nc-text">{machine}</span></span>
            )}
          </span>}
          {inPlace ? null : (
            <button type="button" class="dialog-tool nc-close" title={WORDS.close} aria-label={WORDS.close} tabIndex={-1} onClick={cancel}>
              <Icon name={I.close} />
            </button>
          )}
        </div>

        <textarea ref={taskBox} class="nc-task" rows={3} readOnly={inPlace && under} value={st.task} placeholder={hint} aria-label={hint}
          spellcheck={true} onInput={(e) => set({ task: (e.currentTarget as HTMLTextAreaElement).value })} />

        {entry?.problem ? <div class={"nc-note" + (entry.pending ? "" : " problem")} role="status">{entry.problem}</div> : null}
        {looking ? <div class="nc-hint nc-looking" role="status">{WORDS.looking}</div> : nothing ? (
          <div class="nc-control nc-nobody">
            <div class="nc-hint" role="status">{nothing}</div>
            <button type="button" class="nc-pick" onClick={addAgent}>{WORDS.addAgent}</button>
          </div>
        ) : null}

        <div class="nc-fields" style={nothing ? { display: "none" } : undefined}>
          {/* (the labels' column as wide as its widest label, shown or not) */}
          <Label id={id("folder-label")}>{WORDS.folder}</Label>
          <div class="nc-control">
            {own !== null ? (
              <span class="nc-account nc-plain nc-own"><Icon name={I.folder} /><span class="nc-text">{own}</span></span>
            ) : typing ? (
              <span class="nc-wrap nc-typed-row">
                <input ref={typedBox} class={"nc-typed" + (typedWrong ? " problem" : "")} type="text" value={st.typed} placeholder={WORDS.typedHint}
                  spellcheck={false} autocomplete="off" aria-labelledby={id("folder-label")} aria-invalid={typedWrong}
                  onInput={(e) => {
                    const text = (e.currentTarget as HTMLInputElement).value;
                    set({ typed: text, folder: { kind: "typed", text } });
                  }} />
                {a.folders.length || a.home ? (
                  <button type="button" class="nc-icon-button" title={WORDS.folder} aria-label={WORDS.folder} {...menuButton("folder")}>
                    <Icon name={I.unfolded} class="turned" />
                  </button>
                ) : null}
                {menuFor("folder", WORDS.folder)}
              </span>
            ) : none ? (
              <span class="nc-wrap nc-none">
                {a.other === "choose" ? (
                  <button type="button" class="nc-pick nc-prominent" onClick={chooseFolder}><Icon name={I.chooseFolder} />{WORDS.chooseFolder}</button>
                ) : (
                  <button type="button" class="nc-pick nc-prominent" onClick={typeFolder}><Icon name={I.edit} />{WORDS.typeFolder}</button>
                )}
                {a.home ? <button type="button" class="nc-pick" onClick={() => set({ folder: { kind: "home" } })}><Icon name={I.home} />{WORDS.home}</button> : null}
              </span>
            ) : (
              <span class="nc-wrap nc-grow">
                <button type="button" class="nc-pick nc-select" aria-labelledby={`${id("folder-label")} ${id("folder-value")}`} {...menuButton("folder")}>
                  <Icon name={shownFolder?.home ? I.home : I.folder} />
                  <span class="nc-text" id={id("folder-value")} title={folderPicked(a, st)?.path || undefined}>{shownFolder?.text ?? ""}</span>
                  <Icon name={I.unfolded} class="turned nc-chevron" />
                </button>
                {menuFor("folder", WORDS.folder)}
              </span>
            )}
            {typedWrong && own === null ? <div class="nc-note problem">{WORDS.typedProblem}</div> : null}
          </div>

          {placeRow ? (
            <>
              <Label id={id("place-label")}>{WORDS.openIn}</Label>
              <div class="nc-control">
                {a.places.length ? (
                  <div class="nc-seg" role="radiogroup" aria-labelledby={id("place-label")}>
                    {a.places.map((p) => (
                      <button type="button" key={p.place} role="radio" data-place={p.place} aria-checked={p.place === place} tabIndex={p.place === place ? 0 : -1}
                        class="nc-seg-item" title={WORDS.placeTitles[p.place]} onClick={() => set({ place: p.place })}>
                        <PlaceIcon place={p.place} />
                        <span>{WORDS.places[p.place]}</span>
                      </button>
                    ))}
                  </div>
                ) : null}
                {placeLine ? <div class="nc-hint">{placeLine}</div> : null}
                {note ? <div class="nc-note"><Icon name={I.terminal} />{note}</div> : null}
                {a.off.map((line) => <div class="nc-hint" key={line}>{line}</div>)}
              </div>
            </>
          ) : null}

          {place !== "panel" ? (
            <>
              <Label>{WORDS.startsWith}</Label>
              <div class="nc-control nc-chips">
                {starts.chips.map(({ kind, label, text }) => (
                  <span class="nc-wrap" key={kind}>
                    <button type="button" class="nc-chip" title={label} aria-label={`${label}: ${text}`} {...menuButton(kind)}>
                      <span class="nc-text">{text}</span>
                      <Icon name={I.unfolded} class="turned nc-chevron" />
                    </button>
                    {menuFor(kind, label)}
                  </span>
                ))}
                {starts.hint ? <div class="nc-hint">{starts.hint}</div> : null}
              </div>
            </>
          ) : null}
        </div>

        {looking ? null : <div class="nc-foot">
          <div class="nc-buttons">
            <span class="nc-wrap nc-split">
              <button type="button" class={"btn nc-start" + (later.length ? " joined" : "")} disabled={!!problem || (inPlace && under)}
                title={problem || undefined}
                onClick={() => start("now")}>{WORDS.start}</button>
              {later.length ? (
                <button type="button" class="btn nc-start-more" title={WORDS.startOther} aria-label={WORDS.startOther} disabled={!!problem || (inPlace && under)} {...menuButton("later")}>
                  <Icon name={I.unfolded} class="turned" />
                </button>
              ) : null}
              {menuFor("later", WORDS.startOther)}
            </span>
            {inPlace ? null : <button type="button" class="btn secondary" onClick={cancel}>{WORDS.cancel}</button>}
          </div>
          {problem && !nothing && !entry?.problem ? <span class="nc-why">{problem}</span> : null}
        </div>}
      </div>
    </div>
  );
}

// A row's label in the fields' first column, as wide as the widest label any form has (Starts with): the
// controls start at one place whatever is picked. (That label's words, unseen, under its own: the room it needs)
function Label({ id, children }: { id?: string; children?: string }) {
  return (
    <span class="nc-label" id={id}>
      {children}
      <span class="nc-label-room" aria-hidden="true">{WORDS.startsWith}</span>
    </span>
  );
}

// Where it opens, by its icon: Talpy Chat's own (in colour, as the Open In ▸ menu shows it), a terminal, a window
function PlaceIcon({ place }: { place: NewChatPlace }) {
  if (place === "talpy") return <TalpyChatLogo />;
  return <Icon name={place === "terminal" ? I.terminal : I.openWindow} />;
}

// Tab and Shift+Tab: round the dialog's controls (those with the keyboard's stop), never out of it
function goRound(root: HTMLElement, e: KeyboardEvent): void {
  if (e.ctrlKey || e.altKey || e.metaKey) return;
  e.preventDefault();
  const stops = [...root.querySelectorAll<HTMLElement>("button, textarea, input, [tabindex]")]
    .filter((el) => el.tabIndex >= 0 && !(el as HTMLButtonElement).disabled && el.offsetParent !== null);
  if (!stops.length) return;
  const at = stops.indexOf(document.activeElement as HTMLElement);
  stops[(at + (e.shiftKey ? -1 : 1) + stops.length) % stops.length]?.focus();
}
