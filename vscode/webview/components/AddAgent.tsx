// The Add Agent… window, over the Agents page (AgentsPage.tsx): one list to pick from, a coding agent (the ones
// installed there first, then the featured ones, Claude Code among them, a search box over them) or a model server; then what's left before a chat
// can start with it on the machine shown, step by step (Install › Sign in › Ready), ending with New Chat or Done. An
// agent is added as it's picked. Nothing is installed by Talpy Den itself: Install… opens a terminal with its maker's
// command, shown here first. The steps follow what the session tells (agentsPage, agentServers, accountsPage), asked
// again as the window gets the focus back after a terminal opened. Set Up… and Edit… on a card open it on their step.
// Its frame (Modal) is VS Code's modal box; the section's Command… dialog uses it too.

import type { ComponentChildren } from "preact";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import type { AccountsOn, AgentRow, WebviewMessage } from "../../../core/src/shared/types";
import { hostWhere } from "../../../core/src/shared/model";
import {
  ADD_BUTTON, ADD_COMMAND_NOTE, ADD_NOTE, addCommandLabel, type AccountsTold, canAdd, FIRST_ACCOUNT, FIRST_NOTE, nameLine, shareChoices, shareNote, sharePicked,
} from "../util/accountsPage";
import {
  ADD_AGENT, ADD_SERVER, addDetail, addOther, addRows, type AddAct, type AddRow, type AgentsTold, canInstallOpenCode, CHECKING, CLAUDE, CLAUDE_NAME, claudeRow, FEATURED_AGENTS, INSTALL_OPENED, installedOn, KEY_KEEP, KEY_PLACEHOLDER, MORE_AGENTS,
  NO_AGENT_FOUND, openCodeLine, SEARCH_AGENTS, SERVER_NOTE, type ServersTold, stepAt, stepButtons, stepOf, STEPS, stepWords, WORKING,
} from "../util/agentsPage";
import { CODICONS, WORDS } from "../util/dialogs";
import { withEscapes } from "../util/escapes";
import { AGENT_ICON, I, Icon } from "../util/icons";
import { menuStep } from "../util/newChat";
import { useReadAgain } from "../util/stores";
import { tabRound } from "./DialogLayer";
import { OpenCodeInstall } from "./ModelServers";

// Where the window is: its list; an agent's steps (its registry id); a model server's form (edit: one of yours); Claude
// Code's first account, or one more
export type AddAt = { step: "list" } | { step: "agent"; id: string } | { step: "server"; edit?: string } | { step: "claude" };

// A box over the page, VS Code's modal look: its title, × and what's in it, its buttons at the bottom right. Tab goes
// round it, Escape and × close it, Enter in a one-line field presses its main button (a list's box picks its row itself);
// the keyboard starts on what has data-first, and is given back by who opened it
export function Modal({ title, about, onClose, children, buttons, at }: {
  title: string; about?: ComponentChildren; onClose(): void; children: ComponentChildren; buttons: ComponentChildren; at?: string;
}) {
  const box = useRef<HTMLDivElement>(null);
  const first = () => (box.current?.querySelector<HTMLElement>("[data-first]:not(:disabled)") ?? box.current?.querySelector<HTMLElement>(".dialog-buttons .btn:not(:disabled)"))?.focus();
  useLayoutEffect(first, [at]);
  // (the keyboard lost as what had it was switched off, a field while its server is asked, say: back there once it's on
  // again; as it went, a button of the step before: on the first)
  const had = useRef<HTMLElement | null>(null);
  const off = useRef(false);
  useLayoutEffect(() => {
    if (had.current?.isConnected && had.current.matches(":disabled")) return void (off.current = true);
    if (document.activeElement === document.body) {
      if (!had.current?.isConnected) first();
      else if (off.current) had.current.focus();
    }
    off.current = false;
  });
  // (from its first frame on: a key pressed as it opens is its own)
  useLayoutEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (!box.current?.contains(document.activeElement) && document.activeElement !== document.body) return; // (a dialog or a menu over it)
      if (e.key === "Tab" && !e.ctrlKey && !e.altKey && !e.metaKey && box.current) {
        e.stopPropagation();
        return tabRound(e, box.current, "textarea, input, select, button:not([tabindex='-1'])");
      }
      if (e.key === "Enter" && !e.isComposing && (e.target as HTMLElement).matches?.("input:is([type='text'], [type='password']):not([role='combobox'])")) {
        e.preventDefault();
        return box.current?.querySelector<HTMLButtonElement>(".dialog-buttons .btn:not(.secondary)")?.click(); // (off: nothing)
      }
      if (e.key !== "Escape" || e.defaultPrevented) return;
      e.preventDefault();
      e.stopPropagation();
      onClose();
    };
    window.addEventListener("keydown", key, true);
    return () => window.removeEventListener("keydown", key, true);
  }, [onClose]);
  return (
    <div class="dialog-layer with-modal agents-dialog">
      <div class="dialog-modal-block">
        <div class="dialog-shadow">
          <div ref={box} class="dialog-box add-agent" role="dialog" onFocusIn={(e) => void (had.current = e.target as HTMLElement)} aria-modal="true" aria-labelledby="agents-dialog-title">
            <div class="add-agent-head">
              <span class="dialog-message" id="agents-dialog-title">{title}</span>
              {about}
              <button type="button" class="dialog-tool" title={WORDS.close} aria-label={WORDS.close} tabIndex={-1} onClick={onClose}><Icon name={I.close} /></button>
            </div>
            <div class="add-agent-body">{children}</div>
            <div class="dialog-buttons-row"><div class="dialog-buttons">{buttons}</div></div>
          </div>
        </div>
      </div>
    </div>
  );
}

export interface AddProps {
  at: AddAt; go(at: AddAt): void; onClose(): void;
  host: string | null; on: readonly AccountsOn[]; onHost(host: string | null): void;
  told: AgentsTold | undefined; servers: ServersTold | null; accounts: AccountsTold | undefined;
  busy: boolean; fileBroken: boolean; post: (m: WebviewMessage) => void;
}

export function AddAgent(p: AddProps) {
  // (the machine it's for: this computer, or a host or container the view shows)
  const machine = p.on.length > 1 ? (
    <label class="add-agent-on">on <select class="setting-select" value={p.host ?? ""} onChange={(e) => p.onHost(e.currentTarget.value || null)}>
      {p.on.map((o) => <option key={o.host ?? ""} value={o.host ?? ""}>{o.label}</option>)}
    </select></label>
  ) : null;
  // (asked again as the window gets the focus back: what a terminal installed or signed in)
  const opened = useRef(false);
  useEffect(() => {
    const back = () => {
      if (!opened.current) return;
      p.post(p.at.step === "claude" ? { type: "accountsPage", act: "load", host: p.host } : { type: "agentsPage", act: "refresh", host: p.host });
    };
    addEventListener("focus", back);
    return () => removeEventListener("focus", back);
  }, [p.at, p.host]);
  const terminal = () => void (opened.current = true);
  if (p.at.step === "list") return <PickAgent {...p} />;
  if (p.at.step === "server") return <ServerForm {...p} edit={p.at.edit} machine={machine} />;
  if (p.at.step === "claude") return <ClaudeAccount {...p} machine={machine} onTerminal={terminal} />;
  const id = p.at.id;
  const row = p.told?.agents.find((r) => r.id === id);
  return row ? <AgentSteps key={`${id} ${p.host}`} {...p} row={row} machine={machine} onTerminal={terminal} />
    : <Modal title={ADD_AGENT} about={machine} onClose={p.onClose} buttons={<Cancel onClick={p.onClose} />}><div>{CHECKING}</div></Modal>;
}

const Cancel = ({ onClick, label = "Cancel" }: { onClick(): void; label?: string }) => <button type="button" class="btn secondary" onClick={onClick}>{label}</button>;

function Steps({ names, at }: { names: readonly string[]; at: number }) {
  return (
    <ol class="add-agent-steps">
      {names.map((n, i) => <li key={n} class={(i ? "next " : "") + (i === at ? "now" : i < at ? "done" : "")} aria-current={i === at ? "step" : undefined}>{i + 1} {n}</li>)}
    </ol>
  );
}

// ---------------------------------------------------------------- the list

function PickAgent(p: AddProps) {
  const [query, setQuery] = useState("");
  const [picked, setPicked] = useState<string | null>(null); // (the row you went to; none: the list's first)
  const list = useRef<HTMLDivElement>(null);
  const { installed, first, more } = addRows([claudeRow(p.accounts), ...(p.told?.agents ?? [])], query);
  type Row = { key: string; label: string; detail: string; heading?: string; pick(): void };
  const agent = (r: AddRow): Row => ({ key: r.id, label: r.name, detail: addDetail(r), pick: () => {
    if (r.id === CLAUDE) return p.go({ step: "claude" });
    if (!r.added && !p.fileBroken) p.post({ type: "agentsPage", act: "add", host: p.host, agent: r.id });
    p.go({ step: "agent", id: r.id });
  } });
  const under = (group: Row[], heading: string): Row[] => group.map((r, i) => (i || !heading ? r : { ...r, heading }));
  const rows: Row[] = [
    ...under(installed.map(agent), installedOn(p.host)),
    ...under(first.map(agent), installed.length ? FEATURED_AGENTS : ""),
    ...(addOther(ADD_SERVER, query) ? [{ ...ADD_SERVER, key: "+server", pick: () => p.go({ step: "server" }) }] : []),
    ...under(more.map(agent), first.length ? MORE_AGENTS : ""),
  ];
  // (by its key: the machine's agents may come in above it while you're on it)
  const active = Math.max(0, rows.findIndex((r) => r.key === picked));
  useLayoutEffect(() => {
    list.current?.querySelector(`[data-row="${active}"]`)?.scrollIntoView({ block: "nearest" });
  }, [active, query]);
  const keys = (e: KeyboardEvent) => {
    const off = rows.map(() => false);
    if (e.key === "ArrowDown" || e.key === "ArrowUp") setPicked(rows[menuStep(off, active, e.key === "ArrowDown" ? 1 : -1)]?.key ?? null);
    else if (e.key === "Enter") rows[active]?.pick();
    else return;
    e.preventDefault();
  };
  return (
    <Modal title="Add Agent" onClose={p.onClose} buttons={<Cancel onClick={p.onClose} />} at="list">
      <input data-first type="text" class="setting-text-input add-agent-search" value={query} placeholder={SEARCH_AGENTS} aria-label={SEARCH_AGENTS} spellcheck={false} autocomplete="off"
        role="combobox" aria-expanded={true} aria-controls="add-agent-list" aria-activedescendant={rows[active] ? `add-agent-${active}` : undefined}
        onKeyDown={keys} onInput={(e) => {
          setQuery(e.currentTarget.value);
          setPicked(null);
        }} />
      <div class="add-agent-list" id="add-agent-list" role="listbox" aria-label="Agents" ref={list}>
        {rows.map((r, i) => (
          <>
            {r.heading ? <div key={`h-${r.key}`} class="nc-menu-heading">{r.heading}</div> : null}
            <div key={r.key} id={`add-agent-${i}`} data-row={i} data-agent={r.key} role="option" aria-selected={i === active} class={"nc-menu-row" + (i === active ? " active" : "")}
              onMouseMove={() => i !== active && setPicked(r.key)} onClick={r.pick}>
              <Icon name={AGENT_ICON} class="nc-menu-icon" />
              <span class="nc-menu-lines"><span class="nc-menu-label">{r.label}</span><span class="nc-menu-detail">{r.detail}</span></span>
            </div>
          </>
        ))}
        {rows.length ? null : <div class="nc-menu-none">{p.told ? NO_AGENT_FOUND : CHECKING}</div>}
      </div>
    </Modal>
  );
}

// ---------------------------------------------------------------- a coding agent

function AgentSteps({ row: r, machine, onTerminal, ...p }: AddProps & { row: AgentRow; machine: ComponentChildren; onTerminal(): void }) {
  const [on, setOn] = useState(false); // (went on without signing in here)
  const [asked, setAsked] = useState<AddAct | null>(null);
  const [said, setSaid] = useState({ text: "", at: "" }); // (what the last act came to, and on which step: the agents asked for again, as the window gets the focus back, say it no more)
  const checking = !p.told || p.told.checking;
  const step = stepOf(r, on);
  const looking = checking && step === "install" && !p.told?.agents.some((a) => a.found || a.command); // (nothing known there yet)
  const lines = stepWords(r, p.host, step);
  const act = (a: AddAct) => {
    if (a === "done") return p.onClose();
    if (a === "continue") return setOn(true);
    if (a === "newChat") {
      p.onClose();
      return p.post({ type: "agentsPage", act: "newChat", host: p.host, key: r.id });
    }
    setAsked(a);
    setSaid({ text: "", at: "" });
    if (a === "refresh") return p.post({ type: "agentsPage", act: "refresh", host: p.host });
    if (a === "install" || a === "installPage" || a === "signIn") onTerminal();
    p.post({ type: "agentsPage", act: a, host: p.host, agent: r.id });
  };
  useLayoutEffect(() => {
    if (p.told?.saidOn === r.id && p.told.said) setSaid({ text: p.told.said, at: step });
  }, [p.told]);
  const working = p.told?.busy === r.id;
  return (
    <Modal title={`Add ${r.name}`} about={machine} onClose={p.onClose} at={`${step} ${looking}`} buttons={(
      <>
        {step === "ready" ? null : <Cancel label="Close" onClick={p.onClose} />}
        {looking ? null : stepButtons(r, step, checking).slice().reverse().map((b) => (
          <button key={b.act} type="button" class={b.main ? "btn" : "btn secondary"} data-first={b.main ? "" : undefined} disabled={p.busy || b.off} title={b.tip} onClick={() => act(b.act)}>{b.label}</button>
        ))}
      </>
    )}>
      <Steps names={STEPS} at={stepAt(step)} />
      {looking ? <div aria-live="polite">{CHECKING}</div> : (
        <>
          <div class={step === "allow" ? "add-agent-warning" : ""}>
            {step === "allow" ? <Icon name={CODICONS.warning} class="warning" /> : null}<span>{withEscapes(lines.text)}</span>
          </div>
          {lines.command ? <code class="add-agent-command">{lines.command}</code> : null}
          {lines.note ? <div class="add-agent-note">{lines.note}</div> : null}
        </>
      )}
      <div class="add-agent-said" aria-live="polite">
        {p.told?.problem ?? (working ? p.told?.doing ?? WORKING : said.at === step && said.text ? said.text : asked === "install" && step === "install" ? INSTALL_OPENED : "")}
      </div>
    </Modal>
  );
}

// ---------------------------------------------------------------- a model server

const RESTARTED = {
  add: "Talpy Den restarted before it said the server was added. Add it again if it isn't listed.",
  edit: "Talpy Den restarted before it said this was saved. Save it again.",
  key: "Talpy Den restarted before it said the key was removed. Remove it again if it's still there.",
};

function ServerForm({ edit, machine, ...p }: AddProps & { edit: string | undefined; machine: ComponentChildren }) {
  const was = edit ? p.servers?.servers.find((s) => s.id === edit) : undefined;
  const [name, setName] = useState(was?.name ?? "");
  const [url, setUrl] = useState(was?.url ?? "");
  const [key, setKey] = useState("");
  const [added, setAdded] = useState<string | null>(null); // (the server added: its name)
  const asked = useRef<"save" | "key" | null>(null);
  const [mine, setMine] = useState(false); // (this form asked for something: what the last answer said is about it)
  const [lost, setLost] = useState(""); // (Talpy Den's core ended as it saved this: whether it did isn't known)
  const s = p.servers;
  useReadAgain(true, () => {
    if (!asked.current) return;
    setLost(RESTARTED[asked.current === "key" ? "key" : edit ? "edit" : "add"]);
    asked.current = null;
    p.post({ type: "agentServers", act: "load" });
  });
  useEffect(() => {
    if (!s) p.post({ type: "agentServers", act: "load" }); // (the local ones found, to offer them)
  }, []);
  useEffect(() => {
    if (!s || s.busy || !asked.current) return;
    const what = asked.current;
    asked.current = null;
    if ((s.said && !s.ok) || what === "key") return;
    if (edit) return p.onClose(); // (its note, if any, is on the page)
    setAdded(name.trim() || new URL(url.trim()).host);
  }, [s]);
  const busy = !!s?.busy || p.fileBroken;
  const failed = lost ? lost : mine && !s?.ok ? s?.said ?? "" : "";
  const post = (what: "save" | "key", m: WebviewMessage) => {
    asked.current = what;
    setMine(true);
    setLost("");
    p.post(m);
  };
  if (added !== null) {
    const o = p.told?.opencode;
    const needs = canInstallOpenCode(o) || !!o?.installing;
    return (
      <Modal title={`Add ${added}`} about={machine} onClose={p.onClose} at={`added ${needs}`} buttons={<button type="button" class="btn" data-first="" onClick={p.onClose}>Done</button>}>
        <Steps names={["Address", "OpenCode", "Ready"]} at={needs ? 1 : 2} />
        <div>{needs ? `${added} is added. Its chats run through OpenCode: install it, and New Chat lists ${added}.` : `${added} is ready ${p.host ? hostWhere(p.host) : "on this computer"}. New Chat lists it now.`}</div>
        {needs ? <div class="add-agent-note">{openCodeLine(o, p.host, !!p.told?.checking).text}</div> : null}
        <OpenCodeInstall shown={{ host: p.host, there: o, checking: !!p.told?.checking }} post={p.post} />
      </Modal>
    );
  }
  const locals = edit ? [] : (s?.local ?? []).filter((l) => !s!.servers.some((x) => x.url === l.url));
  const save = () => post("save", edit ? { type: "agentServers", act: "edit", id: edit, name, url, key: key || null } : { type: "agentServers", act: "add", name, url, key });
  const field = (label: string, input: ComponentChildren) => <label class="add-agent-field"><span>{label}</span>{input}</label>;
  return (
    <Modal title={edit ? `Edit ${was?.name ?? "Model Server"}` : "Add a Model Server"} onClose={p.onClose} at="server" buttons={(
      <>
        {edit && was?.key === "stored" ? <button type="button" class="btn secondary" disabled={busy} title="Asks first, then deletes its key from the keyring."
          onClick={() => post("key", { type: "agentServers", act: "edit", id: edit, name: was.name, url: was.url, key: "" })}>Remove Key</button> : null}
        <Cancel onClick={p.onClose} />
        <button type="button" class="btn" disabled={busy || !url.trim()} onClick={save}>{edit ? "Save" : "Add"}</button>
      </>
    )}>
      <div class="add-agent-note">{SERVER_NOTE}</div>
      {field("Address", <input data-first type="text" class="setting-text-input" value={url} placeholder="https://models.example.com/v1" maxLength={2048} spellcheck={false} disabled={busy}
        onInput={(e) => setUrl(e.currentTarget.value)} />)}
      {locals.map((l) => (
        <div key={l.url} class="add-agent-note">{l.name} answered on this computer. <button type="button" class="link" disabled={busy} onClick={() => {
          setUrl(l.url);
          if (!name.trim()) setName(l.name);
        }}>Use It</button></div>
      ))}
      {field("Name", <input type="text" class="setting-text-input" value={name} placeholder="As New Chat lists it" maxLength={120} spellcheck={false} disabled={busy} onInput={(e) => setName(e.currentTarget.value)} />)}
      {field("API key", <input type="password" class="setting-text-input" value={key} placeholder={edit ? KEY_KEEP : KEY_PLACEHOLDER} maxLength={8192} autocomplete="off" spellcheck={false} disabled={busy}
        onInput={(e) => setKey(e.currentTarget.value)} />)}
      <div class={"add-agent-said" + (failed && !busy ? " error" : "")} aria-live="polite">{s?.busy && !s.asking ? WORKING : failed}</div>
    </Modal>
  );
}

// ---------------------------------------------------------------- Claude Code: its first account, or one more

const SIGN_IN_OPENED = "A terminal opened with Claude's login. Sign in there, then come back here.";

function ClaudeAccount({ machine, onTerminal, ...p }: AddProps & { machine: ComponentChildren; onTerminal(): void }) {
  const [name, setName] = useState("");
  const [share, setShare] = useState<string | null>(null);
  const [command, setCommand] = useState(true);
  const [added, setAdded] = useState<string | null>(null); // (the account added: its folder)
  const [failed, setFailed] = useState(""); // (why the last add or sign-in from here didn't go)
  const [opened, setOpened] = useState(false); // (it went: its login's terminal is open)
  const asked = useRef(false);
  const ask = (m: WebviewMessage) => {
    asked.current = true;
    setFailed("");
    setOpened(false);
    onTerminal();
    p.post(m);
  };
  const t = p.accounts;
  const accounts = t?.accounts ?? [];
  const where = p.host ? hostWhere(p.host) : "on this computer";
  const ctx = { accounts, linked: !!t?.linked, canDefault: !!t?.canDefault, canCheck: t?.canCheck !== false, busy: !!t?.busy };
  useLayoutEffect(() => {
    if (!asked.current || t?.failed === undefined) return;
    asked.current = false;
    setFailed(t.failed);
    setOpened(!t.failed);
  }, [t]);
  const load = () => p.post({ type: "accountsPage", act: "load", host: p.host });
  const account = added ? accounts.find((a) => a.folder === added) : undefined;
  const steps = (at: number) => <Steps names={STEPS} at={at} />;
  // (Claude's own folder, with no name to give: the first account there)
  const first = added ? added === FIRST_ACCOUNT.folder : t?.accounts ? !accounts.length : !p.told?.claude.known;
  const title = first ? `Add ${CLAUDE_NAME}` : "Add a Claude Account";
  if (!t?.accounts) {
    return (
      <Modal title={title} about={machine} onClose={p.onClose} at={`checking ${!!t?.problem}`} buttons={(
        <>
          <Cancel onClick={p.onClose} />
          {t?.problem ? <button type="button" class="btn" data-first="" onClick={load}>Check Again</button> : null}
        </>
      )}>
        <div class={t?.problem ? "error" : ""} aria-live="polite">{t?.problem ?? CHECKING}</div>
      </Modal>
    );
  }
  if (!t.canCheck) {
    const cmd = p.told?.claude.install ?? "";
    return (
      <Modal title={title} about={machine} onClose={p.onClose} at="install" buttons={(
        <>
          <Cancel label="Close" onClick={p.onClose} />
          <button type="button" class="btn secondary" onClick={load}>Check Again</button>
          <button type="button" class="btn" data-first="" onClick={() => {
            onTerminal();
            p.post({ type: "agentsPage", act: "install", host: p.host, agent: CLAUDE });
          }}>Install…</button>
        </>
      )}>
        {steps(0)}
        <div>{CLAUDE_NAME} isn't installed {where}.</div>
        <code class="add-agent-command">{cmd}</code>
        <div class="add-agent-said" aria-live="polite">{p.told?.said ?? ""}</div>
      </Modal>
    );
  }
  if (account) {
    const name = first ? CLAUDE_NAME : `Claude (${account.label})`;
    return (
      <Modal title={`Add ${name}`} about={machine} onClose={p.onClose} at={`added ${account.loggedIn}`} buttons={account.loggedIn ? (
        <>
          <Cancel label="Done" onClick={p.onClose} />
          <button type="button" class="btn" data-first="" onClick={() => {
            p.onClose();
            p.post({ type: "agentsPage", act: "newChat", host: p.host, key: CLAUDE, account: account.key });
          }}>New Chat</button>
        </>
      ) : (
        <>
          <Cancel label="Close" onClick={p.onClose} />
          <button type="button" class="btn secondary" disabled={!!t?.busy} onClick={load}>Check Again</button>
          {opened ? null : <button type="button" class="btn" data-first="" disabled={!!t?.busy} onClick={() => ask({ type: "accountsPage", act: "login", host: p.host, key: account.key })}>Sign In…</button>}
        </>
      )}>
        {steps(account.loggedIn ? 2 : 1)}
        <div>{account.loggedIn ? `${name} is ready ${where}. New Chat lists it now.` : !opened ? `${name} isn't signed in yet.` : first ? SIGN_IN_OPENED : `Sign in with ${account.label} in the terminal that opened, then come back here.`}</div>
        {account.loggedIn ? null : <Said busy={!!t?.busy} failed={failed} />}
      </Modal>
    );
  }
  if (first) {
    return (
      <Modal title={title} about={machine} onClose={p.onClose} at="first" buttons={(
        <>
          <Cancel label="Close" onClick={p.onClose} />
          <button type="button" class="btn secondary" disabled={t.busy} onClick={load}>Check Again</button>
          <button type="button" class="btn" data-first="" disabled={t.busy} onClick={() => {
            setAdded(FIRST_ACCOUNT.folder);
            ask({ type: "accountsPage", act: "login", host: p.host, key: FIRST_ACCOUNT.key });
          }}>Sign In…</button>
        </>
      )}>
        {steps(1)}
        <div>{CLAUDE_NAME} is installed {where}.</div>
        <div class="add-agent-note">{FIRST_NOTE}</div>
        <Said busy={t.busy} failed={failed}>{opened ? SIGN_IN_OPENED : ""}</Said>
      </Modal>
    );
  }
  const named = nameLine(name, accounts);
  const from = sharePicked(share, accounts);
  return (
    <Modal title={title} about={machine} onClose={p.onClose} at="name" buttons={(
      <>
        <Cancel onClick={p.onClose} />
        <button type="button" class="btn" disabled={!canAdd(name, ctx)} onClick={() => {
          setAdded(`~/.claude-${name.trim()}`);
          ask({ type: "accountsPage", act: "add", host: p.host, add: { name: name.trim(), shareFrom: from, command } });
        }}>{ADD_BUTTON}</button>
      </>
    )}>
      <div class="add-agent-note">{ADD_NOTE}</div>
      <label class="add-agent-field"><span>Name</span><input data-first type="text" class={"setting-text-input" + (named.problem ? " invalid-input" : "")} value={name} placeholder="e.g. work" maxLength={32}
        spellcheck={false} aria-invalid={named.problem ? true : undefined} onInput={(e) => setName(e.currentTarget.value)} /></label>
      <div class={"add-agent-note" + (named.problem ? " error" : "")}>{named.text}</div>
      <label class="add-agent-field"><span>Settings</span><select class="setting-select" value={from} onChange={(e) => setShare(e.currentTarget.value)}>
        {shareChoices(accounts).map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}
      </select></label>
      <div class="add-agent-note">{shareNote(from)}</div>
      <label class="setting-item-value-description">
        <span class="setting-checkbox">
          <input type="checkbox" class="setting-value-checkbox" checked={command} onChange={(e) => setCommand(e.currentTarget.checked)} />
          {command ? <Icon name={CODICONS.check} /> : null}
        </span>
        <span class="setting-item-description">{addCommandLabel(name, accounts)}. {ADD_COMMAND_NOTE}</span>
      </label>
      <Said busy={t.busy} failed={failed} />
    </Modal>
  );
}

const Said = ({ busy, failed, children = "" }: { busy: boolean; failed: string; children?: string }) =>
  <div class={"add-agent-said" + (failed && !busy ? " error" : "")} aria-live="polite">{busy ? WORKING : failed || children}</div>;
