// The app's New chat dialog (core/src/shared/newChat.ts: the core asks it for New Chat… in the app, everywhere it starts
// one; VS Code keeps its quick pick). Calm and compact, its choices as controls: the agent (where another coding agent
// is offered: Claude, then each one, its icon plain, why it doesn't start right away; one that can't, greyed) and the
// account in the title line (a menu where there are several; another agent's: the machines it's on, why not where it
// isn't ready), the task,
// the folder (the newest preselected; a menu of the others, Home and Choose a Folder… or Type a Folder…; none known yet:
// those two up front), where it opens (Talpy Chat, Terminal, Claude Code: only those the account offers; another
// agent's: Talpy Chat), and the model, effort and mode it starts with, for this chat alone (Claude's). Start, or its ▾:
// a task with no window, now, after the usage limit resets or later (Claude's). An agent that asks you to sign in
// there: why, and its Sign In…; one not installed there (or Claude where claude isn't): its ways in, on a row of their
// own under Open in (Start held back until it can start). The core sent every choice and the words about what happens
// where; util/newChat.ts keeps what's picked, and the answer goes back once (DialogLayer: Shown).
// Keys: the layer hands it every key while it shows (none reaches the page): Enter in the task starts (Shift+Enter: a
// new line), Escape cancels (a menu open: closes it), Tab goes round task → folder → open in → the chips → Start →
// Cancel → the agent → the account, ← → pick where it opens, ↓ opens a menu, ↑ ↓ Enter in it. Over the dimmed page, as
// a modal message is.

import type { JSX } from "preact";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import type { NewChatPlace, NewChatSetup, NewChatSetupAct, NewChatWhen } from "../../../core/src/shared/newChat";
import { isAcp } from "../../../core/src/agents";
import { CODICONS } from "../util/dialogs";
import type { NewChatOpen, Shown } from "../util/dialogState";
import { AGENT_ICON, I, Icon, type IconName, TalpyChatLogo } from "../util/icons";
import {
  accountOf, agentChoices, agentOf, answerFor, chipText, folderLabel, folderPicked, followForm, initialState, laterChoices, machineChoices, menuStep, needsSignIn,
  type NewChatState, placeHint, placeShown, setupAsk, signInAnswer, startProblem, taskHint, withAccount, withAgent, WORDS,
} from "../util/newChat";

type MenuId = "agent" | "account" | "folder" | "model" | "effort" | "mode" | "later";
// A menu's row: heading, the line over it (the account menu's machines); checked: the one picked; problem: why it
// can't be picked now (shown in its place); picture: an agent's icon (null: none, its place kept; agent: another
// agent's, which has the generic one then)
interface MenuRow {
  key: string; label: string; detail?: string; icon?: IconName; picture?: string | null; agent?: boolean; checked?: boolean; problem?: string; heading?: string;
  pick: () => void;
}

const TICK = CODICONS.check;
const LINES_MAX = 8; // (the task box grows to this many lines, then scrolls)

export function NewChatDialog({ n, s, under }: { n: NewChatOpen; s: Shown; under: boolean }) {
  const form = n.d.form;
  const [st, setSt] = useState<NewChatState>(() => initialState(form));
  const [menu, setMenu] = useState<{ id: MenuId; active: number } | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const taskBox = useRef<HTMLTextAreaElement>(null);
  const typedBox = useRef<HTMLInputElement>(null);
  const focusTyped = useRef(false); // (Type a Folder… picked: its box takes the keyboard once it's drawn)
  const told = useRef(n.told); // (the chosen folders taken)
  const now = useRef({ st, menu });
  now.current = { st, menu };
  const a = accountOf(form, st);
  const agent = agentOf(form, st);
  const choices = agentChoices(form, st);
  const machines = machineChoices(form, st);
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
    setSt((x) => ({ ...x, chosen, folder: { kind: "chosen", path: chosen } }));
  }, [n.told]);

  // A newer form (agents found meanwhile): what's picked stays, unless it can't start and one found now can; one that
  // says nothing can start (over): it closes as Cancel does, the task kept (the core says why)
  const wasForm = useRef(form);
  useLayoutEffect(() => {
    const was = wasForm.current;
    wasForm.current = form;
    if (form.over) cancel();
    else setSt((x) => followForm(form, x, was));
  }, [form]);

  // The keyboard in the task as it shows, the caret at its end; again once a modal message over it is gone
  useLayoutEffect(() => {
    if (under) return;
    const root = box.current;
    if (root && root.contains(document.activeElement)) return;
    const t = taskBox.current;
    if (!t) return;
    t.focus();
    t.setSelectionRange(t.value.length, t.value.length);
  }, [under]);

  // The task box as tall as its text, up to LINES_MAX lines
  useLayoutEffect(() => {
    const t = taskBox.current;
    if (!t) return;
    t.style.height = "";
    const line = parseFloat(getComputedStyle(t).lineHeight) || 18;
    const room = line * LINES_MAX + (t.offsetHeight - t.clientHeight) + 8;
    if (t.scrollHeight > t.clientHeight) t.style.height = `${Math.min(t.scrollHeight + (t.offsetHeight - t.clientHeight), room)}px`;
  }, [st.task]);

  useLayoutEffect(() => {
    if (!focusTyped.current) return;
    focusTyped.current = false;
    typedBox.current?.focus();
  });

  const set = (change: Partial<NewChatState>) => setSt((x) => ({ ...x, ...change }));
  const start = (when: NewChatWhen) => {
    const cur = now.current.st;
    if (startProblem(form, cur, when)) return;
    s.newChatAnswered(n, answerFor(form, cur, true, when));
  };
  const cancel = () => s.newChatAnswered(n, answerFor(form, now.current.st, false));
  const signIn = () => s.newChatAnswered(n, signInAnswer(form, now.current.st));
  const setUp = (act: NewChatSetupAct) => {
    const ask = setupAsk(form, now.current.st, act);
    if (ask) s.newChatSetup(n, ask);
  };
  // (the window back in focus, an agent or Claude picked that isn't installed there: that one looked for again there,
  // once for this focus)
  const formNow = useRef(form);
  formNow.current = form;
  useEffect(() => {
    const back = () => {
      const ask = setupAsk(formNow.current, now.current.st, "check", true);
      if (ask) s.newChatSetup(n, ask);
    };
    window.addEventListener("focus", back);
    return () => window.removeEventListener("focus", back);
  }, []);
  const typeFolder = () => {
    focusTyped.current = true;
    setSt((x) => ({ ...x, folder: { kind: "typed", text: x.typed } }));
  };
  const chooseFolder = () => s.chooseFolder(n);

  // Each menu's rows, as things stand
  const rows = (which: MenuId): MenuRow[] => {
    switch (which) {
      case "agent":
        return choices.map((c, i) => ({
          key: c.choice, label: c.name, picture: c.icon, agent: isAcp(c.agent), detail: c.why || undefined, problem: c.problem || undefined, checked: c.checked,
          ...(c.missing && !choices[i - 1]?.missing ? { heading: WORDS.notInstalled } : {}),
          pick: () => setSt((x) => withAgent(form, x, c.index)),
        }));
      case "account": {
        if (agent)
          return machines.map((m) => ({
            key: `m${m.index}`, label: m.label, detail: m.why || undefined, problem: m.problem || undefined, checked: m.checked,
            pick: () => setSt((x) => withAgent(form, x, m.index)),
          }));
        let machine = "";
        return form.accounts.map((acc, i) => {
          const heading = acc.machine !== machine ? acc.machine : undefined;
          machine = acc.machine;
          return { key: `a${i}`, label: acc.label, heading, checked: i === st.account, pick: () => setSt((x) => withAccount(form, x, i)) };
        });
      }
      case "folder": {
        const out: MenuRow[] = a.folders.map((f, i) => ({
          key: `f${i}`, label: f.short, detail: f.note, icon: I.folder, checked: st.folder.kind === "listed" && st.folder.index === i,
          pick: () => set({ folder: { kind: "listed", index: i } }),
        }));
        if (st.chosen && a.other === "choose" && !a.folders.some((f) => f.path === st.chosen)) {
          const chosen = st.chosen;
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
      case "mode": {
        const list = which === "model" ? form.models : which === "effort" ? form.efforts : form.modes;
        return list.map((c) => ({ key: c.value || "-", label: c.label, detail: c.detail, checked: st[which] === c.value, pick: () => set({ [which]: c.value }) }));
      }
      case "later":
        return later.map((l) => ({ key: l.when, label: l.label, detail: l.problem || l.detail, problem: l.problem, pick: () => start(l.when) }));
    }
  };

  const openMenu = (which: MenuId, from: "picked" | "first" | "last" = "picked") => {
    const list = rows(which);
    const off = list.map((r) => !!r.problem);
    const picked = list.findIndex((r) => r.checked && !r.problem);
    const active = from === "picked" && picked >= 0 ? picked : menuStep(off, -1, from === "last" ? -1 : 1);
    setMenu({ id: which, active });
  };
  const toggleMenu = (which: MenuId) => (menu?.id === which ? setMenu(null) : openMenu(which));
  const pickRow = (row: MenuRow | undefined) => {
    if (!row || row.problem) return;
    setMenu(null);
    row.pick();
  };

  // Every key while it shows (DialogLayer hands them over, none reaching the page)
  n.keys = (e: KeyboardEvent) => {
    const root = box.current;
    if (!root || e.isComposing || under) return;
    const target = e.target instanceof HTMLElement && root.contains(e.target) ? e.target : null;
    const open = now.current.menu;
    if (open) {
      const list = rows(open.id);
      const off = list.map((r) => !!r.problem);
      if (e.key === "Escape") {
        e.preventDefault();
        setMenu(null);
      } else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        e.preventDefault();
        setMenu({ ...open, active: menuStep(off, open.active, e.key === "ArrowDown" ? 1 : -1) });
      } else if (e.key === "Home" || e.key === "End") {
        e.preventDefault();
        setMenu({ ...open, active: menuStep(off, -1, e.key === "Home" ? 1 : -1) });
      } else if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        pickRow(list[open.active]);
      } else if (e.key === "Tab") {
        setMenu(null);
        goRound(root, e);
      } else if (e.key.length === 1) e.preventDefault(); // (typed keys go nowhere while a menu is open)
      return;
    }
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

  const menuFor = (which: MenuId, label: string) =>
    menu?.id === which ? <Menu id={id(which)} label={label} rows={rows(which)} active={menu.active} onPick={pickRow}
      onHover={(i) => setMenu({ id: which, active: i })} up={which === "later"} /> : null;
  // (a control whose menu the keyboard moves through from it: a combobox of the select-only kind)
  const menuButton = (which: MenuId) => ({
    "data-menu": which, role: "combobox" as const, "aria-haspopup": "listbox" as const, "aria-expanded": menu?.id === which,
    "aria-controls": menu?.id === which ? id(which) : undefined,
    "aria-activedescendant": menu?.id === which && menu.active >= 0 ? id(`${which}-${menu.active}`) : undefined,
    onClick: () => toggleMenu(which),
  });

  const shownFolder = folderLabel(a, st);
  const none = st.folder.kind === "none";
  const typing = st.folder.kind === "typed";
  const typedWrong = typing && !!st.typed.trim() && !folderPicked(a, st);
  const chips: ["model" | "effort" | "mode", string][] = [["model", WORDS.model], ["effort", WORDS.effort], ["mode", WORDS.mode]];
  // (the title line: Claude's account and its machine, or the machine another agent is on)
  const where = a.where && !agent ? ` ${a.where}` : "";
  const accountWord = agent ? WORDS.machine : WORDS.account;
  const accountIcon = agent ? (agent.machine ? I.host : I.computer) : a.where ? I.host : I.account;
  const accounts = agent ? machines.length : form.accounts.length;
  const claudeless = !agent && !form.accounts.length; // (Claude with no account: no folder or place, why under Start)
  const hint = taskHint(form, st);

  return (
    <div class="dialog-modal-block new-chat-block" onMouseDown={(e) => {
      // (a press outside an open menu closes it; on the dimmed page, nothing else: what's typed stays)
      const t = e.target instanceof Element ? e.target : null;
      if (menu && !t?.closest(".nc-menu, [data-menu]")) setMenu(null);
      if (t && !t.closest(".new-chat")) e.preventDefault();
    }}>
      <div class="new-chat" ref={box} role="dialog" aria-modal="true" aria-labelledby={id("title")}>
        <div class="nc-head">
          <span class="nc-title" id={id("title")}>{form.title}</span>
          {choices.length > 1 && !form.fixed ? (
            <span class="nc-wrap">
              <button type="button" class="nc-account nc-ghost" title={WORDS.agent} aria-label={`${WORDS.agent}: ${agent?.name ?? choices[0].name}`} {...menuButton("agent")}>
                {agent ? <AgentIcon src={agent.icon} agent /> : null}
                <span class="nc-text">{agent?.name ?? choices[0].name}</span>
                <Icon name={I.unfolded} class="turned nc-chevron" />
              </button>
              {menuFor("agent", WORDS.agent)}
            </span>
          ) : null}
          {claudeless ? null : accounts > 1 && !form.fixed ? (
            <span class="nc-wrap">
              <button type="button" class="nc-account nc-ghost" title={accountWord} aria-label={`${accountWord}: ${a.label}${where}`} {...menuButton("account")}>
                <Icon name={accountIcon} />
                <span class="nc-text">{a.label}{where}</span>
                <Icon name={I.unfolded} class="turned nc-chevron" />
              </button>
              {menuFor("account", accountWord)}
            </span>
          ) : (
            <span class="nc-account nc-plain"><Icon name={accountIcon} /><span class="nc-text">{a.label}{where}</span></span>
          )}
          <button type="button" class="dialog-tool nc-close" title={WORDS.close} aria-label={WORDS.close} tabIndex={-1} onClick={cancel}>
            <Icon name={I.close} />
          </button>
        </div>

        <textarea ref={taskBox} class="nc-task" rows={3} value={st.task} placeholder={hint} aria-label={hint}
          spellcheck={true} onInput={(e) => set({ task: (e.currentTarget as HTMLTextAreaElement).value })} />

        {claudeless && a.setup ? <div class="nc-control"><SetupWays setup={a.setup} onAct={setUp} /></div> : null}

        <div class="nc-fields" style={claudeless ? { display: "none" } : undefined}>
          {/* (the same rows in the same order whatever is picked: the folder, where it opens, then, for one not installed
              there, its ways in; the labels' column as wide as its widest label, shown or not) */}
          <Label id={id("folder-label")}>{WORDS.folder}</Label>
          <div class="nc-control">
            {typing ? (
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
            {typedWrong ? <div class="nc-note problem">{WORDS.typedProblem}</div> : null}
          </div>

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
            {a.setup ? null : a.blocked ? <div class="nc-note problem">{a.blocked}</div> : placeLine ? <div class="nc-hint">{placeLine}</div> : null}
            {needsSignIn(form, st) ? <button type="button" class="nc-pick" onClick={signIn}>{WORDS.signIn}</button> : null}
            {note ? <div class="nc-note"><Icon name={I.terminal} />{note}</div> : null}
            {a.setup ? null : a.off.map((line, i) => <div class="nc-hint" key={line} title={a.cliHint && i === a.off.length - 1 ? a.cliHint : undefined}>{line}</div>)}
          </div>

          {a.setup && !claudeless ? (
            <>
              <Label />
              <div class="nc-control nc-setup"><SetupWays setup={a.setup} onAct={setUp} /></div>
            </>
          ) : null}

          {place !== "panel" && !a.blocked && !agent ? (
            <>
              <Label>{WORDS.startsWith}</Label>
              <div class="nc-control nc-chips">
                {chips.map(([which, label]) => (
                  <span class="nc-wrap" key={which}>
                    <button type="button" class="nc-chip" title={label} aria-label={`${label}: ${chipText(which, form, st[which])}`} {...menuButton(which)}>
                      <span class="nc-text">{chipText(which, form, st[which])}</span>
                      <Icon name={I.unfolded} class="turned nc-chevron" />
                    </button>
                    {menuFor(which, label)}
                  </span>
                ))}
              </div>
            </>
          ) : null}
        </div>

        <div class="nc-foot">
          <div class="nc-buttons">
            <span class="nc-wrap nc-split">
              <button type="button" class={"btn nc-start" + (later.length ? " joined" : "")} disabled={!!problem}
                title={(problem && a.cliHint && problem === a.blocked ? `${problem}\n${a.cliHint}` : problem) || undefined}
                onClick={() => start("now")}>{WORDS.start}</button>
              {later.length ? (
                <button type="button" class="btn nc-start-more" title={WORDS.startOther} aria-label={WORDS.startOther} disabled={!!problem} {...menuButton("later")}>
                  <Icon name={I.unfolded} class="turned" />
                </button>
              ) : null}
              {menuFor("later", WORDS.startOther)}
            </span>
            <button type="button" class="btn secondary" onClick={cancel}>{WORDS.cancel}</button>
          </div>
          {problem && (!a.blocked || (claudeless && !a.setup)) ? <span class="nc-why">{problem}</span> : null}
        </div>
      </div>
    </div>
  );
}

// A row's label in the fields' first column, as wide as the widest label any form has (Claude's Starts with): the
// controls start at one place whatever is picked. (That label's words, unseen, under its own: the room it needs)
function Label({ id, children }: { id?: string; children?: string }) {
  return (
    <span class="nc-label" id={id}>
      {children}
      <span class="nc-label-room" aria-hidden="true">{WORDS.startsWith}</span>
    </span>
  );
}

// An agent's icon, plain (its own drawing in one colour: light on a dark theme, styles.css), only ever an image of a
// data: URL of an SVG; another agent (agent) with none, the generic one (AGENT_ICON); Claude's (none): nothing, or
// (slot) its place kept, so a menu's names line up
function AgentIcon({ src, class: cls, slot, agent }: { src: string | null; class?: string; slot?: boolean; agent?: boolean }) {
  if (src?.startsWith("data:image/svg+xml;base64,"))
    return <img class={"icon agent-img nc-agent-icon" + (cls ? " " + cls : "")} src={src} width={16} height={16} alt="" aria-hidden="true" />;
  if (agent) return <Icon name={AGENT_ICON} class={"nc-agent-icon" + (cls ? " " + cls : "")} />;
  return slot ? <span class={"icon" + (cls ? " " + cls : "")} aria-hidden="true" /> : null;
}

// An agent (or Claude) that isn't installed on the machine picked: so, in plain words, and its ways in: Install… (a
// terminal there with its maker's command) or Install Page, Run with npx or uvx (what that starts, under them), Check
// Again (where it looked, once one found nothing)
function SetupWays({ setup, onAct }: { setup: NewChatSetup; onAct(act: NewChatSetupAct): void }) {
  return (
    <>
      <div class="nc-hint">{setup.text}</div>
      <div class="nc-ways">
        {setup.install === "command" ? <button type="button" class="nc-pick" onClick={() => onAct("install")}>{WORDS.install}</button>
          : setup.install === "page" ? <button type="button" class="nc-pick" onClick={() => onAct("page")}>{WORDS.installPage}</button> : null}
        {setup.runner ? <button type="button" class="nc-pick" onClick={() => onAct("runner")}>{WORDS.runWith(setup.runner)}</button> : null}
        <button type="button" class="nc-pick" disabled={!!setup.checking} onClick={() => onAct("check")}>{setup.checking ? WORDS.checking : WORDS.checkAgain}</button>
      </div>
      {setup.runner && setup.runNote ? <div class="nc-hint">{setup.runNote}</div> : null}
      {setup.looked ? <div class="nc-hint" role="status">{setup.looked}</div> : null}
    </>
  );
}

// Where it opens, by its icon: Talpy Chat's own (in colour, as the Open in ▸ menu shows it), a terminal, a window
function PlaceIcon({ place }: { place: NewChatPlace }) {
  if (place === "talpy") return <TalpyChatLogo />;
  return <Icon name={place === "terminal" ? I.terminal : I.openWindow} />;
}

// A menu under its button (up: over it), its rows a list box the keyboard moves through from the button
// (aria-activedescendant); a press on a row picks it, the keyboard left on the button
function Menu({ id, label, rows, active, onPick, onHover, up }: {
  id: string; label: string; rows: MenuRow[]; active: number; onPick: (row: MenuRow) => void; onHover: (i: number) => void; up?: boolean;
}) {
  const list = useRef<HTMLDivElement>(null);
  const [flip, setFlip] = useState(!!up);
  // (over its button when there's no room under it and there is over it; moved left as far as it must to stay in the
  // window, its scroll bar left clear, again whenever its size changes: a machine's line that comes in later, say, so
  // the window never scrolls sideways; the active row in sight)
  useLayoutEffect(() => {
    const el = list.current;
    if (!el) return undefined;
    const r = el.getBoundingClientRect();
    const buttonTop = r.top - (el.parentElement?.offsetHeight ?? 0);
    if (!up && r.bottom > window.innerHeight - 8 && buttonTop - r.height > 8) setFlip(true);
    const inside = () => {
      el.style.transform = "";
      const now = el.getBoundingClientRect();
      const over = now.right - (document.documentElement.clientWidth - 8);
      if (over > 0) el.style.transform = `translateX(${-Math.min(over, Math.max(0, now.left - 8))}px)`;
    };
    inside();
    const sized = new ResizeObserver(inside);
    sized.observe(el);
    return () => sized.disconnect();
  }, []);
  useLayoutEffect(() => {
    list.current?.querySelector(`[data-row="${active}"]`)?.scrollIntoView({ block: "nearest" });
  }, [active]);
  const lines: JSX.Element[] = [];
  rows.forEach((r, i) => {
    if (r.heading) lines.push(<div class="nc-menu-heading" key={`h-${r.key}`}>{r.heading}</div>);
    else if (r.heading === "") lines.push(<div class="nc-menu-separator" key={`s-${r.key}`} role="separator" />);
    lines.push(
      <div key={r.key} id={`${id}-${i}`} data-row={i} role="option" aria-selected={!!r.checked} aria-disabled={!!r.problem}
        class={"nc-menu-row" + (i === active ? " active" : "") + (r.problem ? " disabled" : "")}
        onMouseMove={() => i !== active && !r.problem && onHover(i)} onClick={() => onPick(r)}>
        <span class="nc-menu-tick">{r.checked ? <Icon name={TICK} /> : null}</span>
        {r.icon ? <Icon name={r.icon} class="nc-menu-icon" /> : r.picture !== undefined ? <AgentIcon src={r.picture} class="nc-menu-icon" slot agent={r.agent} /> : null}
        <span class="nc-menu-lines">
          <span class="nc-menu-label">{r.label}</span>
          {r.detail ? <span class="nc-menu-detail">{r.detail}</span> : null}
        </span>
      </div>,
    );
  });
  return (
    <div class={"nc-menu" + (flip ? " up" : "")} id={id} ref={list} role="listbox" aria-label={label} onMouseDown={(e) => e.preventDefault()}>
      {lines}
    </div>
  );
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
