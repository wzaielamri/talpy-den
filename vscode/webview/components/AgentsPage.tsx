// The app's settings page's Agents section (SettingsPage.tsx, before Accounts), in the Accounts section's look:
// - its first row: whose agents ("Agents on this computer", or on a host or container the view shows, picked with its
//   On drop-down when there are hosts), what New chat offers, Refresh (the machine searched again now), Reset to
//   Default (talpyDen.agents changed: cleared, the featured agents offered), and the
//   core's problem (a search that failed) or Checking… while it's searched; what an act came to shows under the row
//   of the agent it was on (here when that row isn't drawn);
// - a row per agent, the featured ones first, the registry's others under More agents (folded): its icon, name,
//   In New chat where New chat offers it on that machine (Added where it's added but can't start there), version and
//   licence, the path of its command found (or your own command, or its runner, or Not installed), its
//   sign-in; Add or Remove, Allow… (a command found that may be another program), Sign In…, its ways in where it isn't
//   installed (Install… or Install Page; Run with npx or uvx, what that starts under it, or Don't Run with npx),
//   Command… (your own, on this computer);
// - the registry's version and date;
// - the model servers: yours (each its address, its key as the keyring said it, never the key, its models; Edit… and
//   Remove…, which the core asks about first), keys of servers no longer listed (Delete Keys…, asked first), OpenCode
//   on the machine shown (yours, Talpy Den's copy, or Install Talpy Den's Copy…, asked first), the local ones found, where those
//   are looked for, and the form to add one (its key a password field).
// Everything it shows is the window's session's (agentsPage and agentServers, to the page that asked: core/src/agents/
// agentsPage.ts), every button an ask the session checks again. It asks as it comes into view, once each time the
// page is shown, and as a machine is picked or Refresh is pressed: never on a timer. The model servers ask as they
// themselves come into view (their keys looked up, which may ask to unlock the keyring, their models asked for with
// them), never as the page is scrolled past the agents. While an act runs on a machine,
// its buttons are off; the list comes again once it's done. Text from the registry and the agents is drawn as text; a
// command, a path and an address with their hidden characters as escapes; an icon only as an <img> of its SVG data URL.

import type { ComponentChildren } from "preact";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import type { AgentRow, LocalAddresses, OpenCodeThere, ServerRow, WebviewMessage } from "../../../core/src/shared/types";
import {
  AGENTS_SECTION, agentButtons, agentsNote, type AgentButtonId, agentLines, agentLists, agentsTitle, type AgentsTold, CHECKING, buttonAsk, COMMAND_NOTE, commandWords, DELETE_KEYS,
  canInstallOpenCode, INSTALL_OPENCODE, INSTALLING, KEY_KEEP, KEY_PLACEHOLDER, keptNote, LOCAL_NAMES, LOCAL_TITLE, localEdited, localNote, machines, MORE_AGENTS, NO_KEYRING, offeredTag, ON_LABEL,
  openCodeLine, openCodeNote, OPENCODE_TITLE, orphanNote, REFRESH, registryLine, RESET, RESETTING, serverLines, SERVERS_NOTE, SERVERS_TITLE, type ServersTold, toldShown,
  trustDialog, WORKING,
} from "../util/agentsPage";
import { withEscapes } from "../util/escapes";
import { holdFocus, tabRound } from "./DialogLayer";
import { AGENT_ICON, I, Icon } from "../util/icons";
import { CODICONS, WORDS } from "../util/dialogs";
import { createStore, useStore } from "../util/store";
import { Tag } from "./Tag";

// What the session last told of each machine's agents, by its id ("" this computer's), and of the model servers
export const agentsTold = createStore<Record<string, AgentsTold>>({});
export const serversTold = createStore<ServersTold | null>(null);
export function gotAgentsPage(m: AgentsTold): void {
  agentsTold.set({ ...agentsTold.get(), [m.host ?? ""]: m });
}
export function gotAgentServers(m: ServersTold): void {
  serversTold.set(m);
}

// (the buttons that write a setting: off while the settings file can't be read)
const WRITES: readonly AgentButtonId[] = ["add", "remove", "command"];

// (an icon from the registry: only an SVG data URL, drawn as an image, never as markup)
const iconOf = (icon: string | null) => (icon && icon.startsWith("data:image/svg+xml;base64,") ? icon : null);

// A dialog of the section's: Allow… or Command… on an agent
type Open = { kind: "trust" | "command"; agent: AgentRow } | null;

// shown: the settings page shown (a new at each time); post: to the window's session; hidden: a search leaves it out;
// fileBroken: the settings file can't be read, so what writes a setting is off (as every row of the page is)
export function AgentsPage({ shown, post, hidden = false, fileBroken = false }:
  { shown: { at: number } | null; post: (m: WebviewMessage) => void; hidden?: boolean; fileBroken?: boolean }) {
  const told = useStore(agentsTold);
  const servers = useStore(serversTold);
  const [host, setHost] = useState<string | null>(null);
  const [acting, setActing] = useState<string | null>(null);
  const [more, setMore] = useState(false);
  const [open, setOpen] = useState<Open>(null);
  const section = useRef<HTMLElement>(null);
  const asked = useRef<number | null>(null);
  const picked = useRef(host);
  picked.current = host;
  // (the keyboard as the dialog opened: given back as it closes, after the page has drawn what its ask turned off)
  const back = useRef<(() => void) | null>(null);
  useLayoutEffect(() => {
    if (open || !back.current) return;
    const give = back.current;
    back.current = null;
    give();
  }, [open]);

  // (a machine picked again, or the section asked again as the page shows: its last word shown as being checked, till
  // its answer to that comes)
  const [stale, setStale] = useState<AgentsTold | undefined>(undefined);
  const toldNow = useRef(told);
  toldNow.current = told;
  const kept = told[host ?? ""];
  const now = useMemo(() => toldShown(kept, stale), [kept, stale]);
  const on = machines(told, host);
  const rows = now?.agents ?? [];
  // (talpyDen.agents is the same on every machine: its last word, while this one's is to come)
  const offers = now ?? Object.values(told).at(-1);
  const busy = !!now?.busy || acting !== null;
  const load = (h: string | null, act: "load" | "refresh" = "load") => post({ type: "agentsPage", act, host: h });

  // Asked as it comes into view, once each time the page is shown
  useEffect(() => {
    const el = section.current;
    if (!shown || !el || asked.current === shown.at) return undefined;
    const seen = new IntersectionObserver((entries) => {
      if (!entries.some((e) => e.isIntersecting)) return;
      seen.disconnect();
      asked.current = shown.at;
      setStale(toldNow.current[picked.current ?? ""]);
      load(picked.current);
    });
    seen.observe(el);
    return () => seen.disconnect();
  }, [shown]);

  // An act done (the session told the machine's list again, nothing running): its buttons on again, the keyboard back
  // on the one it was on, else on its row (Add moves one from More agents to the top list, Remove one back: there, with
  // More agents folded, on More agents)
  const after = useRef<(() => void) | null>(null);
  useEffect(() => {
    if (now && !now.busy && acting !== null) setActing(null);
  }, [now]);
  useLayoutEffect(() => {
    if (acting !== null || !after.current) return;
    const give = after.current;
    after.current = null;
    give();
  }, [acting]);

  // A machine picked that isn't one shown any more: this computer's
  useEffect(() => {
    if (host !== null && !on.some((o) => o.host === host)) pick(null);
  }, [on.map((o) => o.host).join("\n")]);

  const pick = (h: string | null) => {
    setStale(told[h ?? ""]);
    setHost(h);
    setActing(null);
    load(h);
  };
  const rowOf = (id: string) => () => section.current?.querySelector<HTMLElement>(`.agents-agent[data-agent="${CSS.escape(id)}"]`) ?? null;
  // (its row, else, not drawn, More agents it went under, else the list's first row: never the page)
  const landing = (id: string) => () => rowOf(id)() ?? section.current?.querySelector<HTMLElement>(".agents-more-toggle")
    ?? section.current?.querySelector<HTMLElement>(".agents-agent") ?? null;
  const act = (agent: AgentRow, id: AgentButtonId) => {
    if (id === "trust" || id === "command") {
      back.current = holdFocus(null, landing(agent.id));
      return setOpen({ kind: id, agent });
    }
    after.current = holdFocus(null, landing(agent.id));
    setActing(agent.id);
    post(buttonAsk(id, agent, host));
  };
  const ask = (m: WebviewMessage, agent: string) => {
    setOpen(null);
    setActing(agent);
    post(m);
  };

  const { top, more: others } = agentLists(rows);
  // (what an act came to: under its agent's row, when that row is drawn; else under the first row)
  const drawn = [...top, ...(more ? others : [])];
  const saidOn = now?.said && now.saidOn && drawn.some((r) => r.id === now.saidOn) ? now.saidOn : null;
  const row = (inMore: boolean) => (r: AgentRow) => (
    <AgentItem key={r.id} agent={r} host={host} checking={!!now?.checking} failed={!!now?.problem} inMore={inMore} busy={busy} fileBroken={fileBroken}
      working={acting === r.id || now?.busy === r.id} doing={now?.busy === r.id ? now.doing : undefined} said={saidOn === r.id && !(acting === r.id || now?.busy === r.id) ? now?.said : undefined}
      onAct={(id) => act(r, id)} />
  );
  return (
    <section ref={section} class="settings-group agents-page" data-section={AGENTS_SECTION} hidden={hidden}>
      <h2 class="settings-group-title">{AGENTS_SECTION}</h2>
      <div class="setting-item agents-on" data-key="agents.on">
        <div class="setting-item-title">
          <span class="setting-item-label">{agentsTitle(host)}</span>
        </div>
        <div class="setting-item-description" id="agents-on-description">{agentsNote(offers?.agentsSet ?? "default", offers ? offers.agents.filter((r) => r.added).length : null)}</div>
        <div class="setting-item-value agents-on-value">
          {on.length > 1 ? (
            <select class="setting-select" value={host ?? ""} aria-label={ON_LABEL} aria-describedby="agents-on-description"
              onChange={(e) => pick(e.currentTarget.value || null)}>
              {on.map((o) => <option key={o.host ?? ""} value={o.host ?? ""}>{o.label}</option>)}
            </select>
          ) : null}
          <button type="button" class="btn secondary setting-item-action" disabled={!!now?.checking || busy} onClick={() => load(host, "refresh")}>{REFRESH}</button>
          {offers && offers.agentsSet !== "default" ? (
            <button type="button" class="btn secondary setting-item-action" disabled={busy || fileBroken} title={RESET.tip}
              onClick={() => {
                setActing(RESETTING);
                post({ type: "agentsPage", act: "reset", host });
              }}>{RESET.text}</button>
          ) : null}
        </div>
        {now?.problem ? <div class="setting-item-validation-message" role="alert">{now.problem}</div>
          : !now || now.checking ? <div class="setting-item-said" aria-live="polite">{CHECKING}</div> : null}
        {now?.said && !saidOn ? <div class="setting-item-said" aria-live="polite">{now.said}</div> : null}
      </div>
      {top.map(row(false))}
      {others.length ? (
        <div class="setting-item agents-more" data-key="agents.more">
          <button type="button" class="agents-more-toggle" aria-expanded={more} onClick={() => setMore(!more)}>
            <Icon name={I.folded} class={more ? "turned" : ""} />
            <span>{MORE_AGENTS} ({others.length})</span>
          </button>
        </div>
      ) : null}
      {more ? others.map(row(true)) : null}
      {now ? <div class="setting-item-said agents-registry">{registryLine(now.registry)}</div> : null}
      <ServersPart shown={shown} told={servers} post={post} fileBroken={fileBroken}
        openCode={{ host, there: now?.opencode, checking: !now || !!now.checking, several: on.length > 1 }} />
      {open ? <AgentDialog open={open} host={host} onClose={() => setOpen(null)} onAsk={(m) => ask(m, open.agent.id)} /> : null}
    </section>
  );
}

// An agent, as a setting's row: its icon and name, its version and licence; where it is; its sign-in; its buttons
// (failed: the machine's last check failed; inMore: listed under More agents)
function AgentItem(p: { agent: AgentRow; host: string | null; checking: boolean; failed: boolean; inMore: boolean; busy: boolean; fileBroken: boolean;
                        working: boolean; doing?: string; said?: string; onAct(id: AgentButtonId): void }) {
  const r = p.agent;
  const lines = agentLines(r, p.host, p.checking, p.inMore);
  const tag = offeredTag(r, p.host, p.failed);
  const icon = iconOf(r.icon);
  const id = `agent-${r.id.replace(/[^A-Za-z0-9_-]/g, "_")}`;
  return (
    <div class={"setting-item agents-agent" + (r.added ? " added" : "")} data-agent={r.id} tabIndex={-1}>
      <div class="setting-item-title agents-agent-title" id={`${id}-title`}>
        {icon ? <img class="agent-img agents-icon" src={icon} alt="" /> : <Icon name={AGENT_ICON} class="agents-icon" />}
        <span class="setting-item-label">{lines.title}</span>
        {tag ? <Tag text={tag.text} title={tag.tip} /> : null}
        <span class="agents-about">{lines.about}</span>
      </div>
      {r.description ? <div class="setting-item-description">{r.description}</div> : null}
      <div class={"agents-where" + (r.found || r.command ? " code" : "")} title={lines.where}>{withEscapes(lines.where)}</div>
      {lines.note ? <div class="setting-item-description">{lines.note}</div> : null}
      {lines.signIn ? <div class="setting-item-description">{lines.signIn}</div> : null}
      <div class="setting-item-actions">
        {agentButtons(r, p.host, p.busy).map((b) => (
          <button key={b.id} type="button" class="btn secondary setting-item-action" disabled={!b.enabled || (p.fileBroken && WRITES.includes(b.id))} title={b.tip}
            aria-describedby={`${id}-title`} onClick={() => p.onAct(b.id)}>{b.label}</button>
        ))}
      </div>
      {p.working ? <div class="setting-item-said" aria-live="polite">{p.doing ?? WORKING}</div> : null}
      {p.said ? <div class="setting-item-said" aria-live="polite">{p.said}</div> : null}
    </div>
  );
}

// The section's dialog over the page, VS Code's modal look: its words (Allow…'s: the command in them, its hidden
// characters as escapes, with a warning, read out with its question as New chat's are), Cancel then its buttons, each
// asking for the machine shown (host); Escape, × or Cancel closes it, asking nothing. Modal as the page's other boxes are
// (DialogLayer): Tab and Shift+Tab go round its controls (× isn't one, as there), and the keyboard goes back where it was
// as it closes (AgentsPage)
function AgentDialog({ open, host, onClose, onAsk }: { open: NonNullable<Open>; host: string | null; onClose(): void; onAsk(m: WebviewMessage): void }) {
  const r = open.agent;
  const first = useRef<HTMLButtonElement | HTMLTextAreaElement | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const [text, setText] = useState(open.kind === "command" ? commandText(r) : "");
  useLayoutEffect(() => first.current?.focus(), []);
  // (Escape closes it wherever the keyboard is: a click on its words takes the focus off its buttons; Tab stays in it)
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key === "Tab" && !e.ctrlKey && !e.altKey && !e.metaKey && box.current) {
        e.stopPropagation();
        return tabRound(e, box.current, "textarea, button:not([tabindex='-1'])");
      }
      if (e.key !== "Escape") return;
      e.preventDefault();
      e.stopPropagation();
      onClose();
    };
    window.addEventListener("keydown", key, true);
    return () => window.removeEventListener("keydown", key, true);
  }, []);
  const words = commandWords(text);
  let title: string;
  let body: ComponentChildren;
  let buttons: { label: string; primary?: boolean; disabled?: boolean; go(): void }[];
  if (open.kind === "trust") {
    const d = trustDialog(r, host);
    title = d.title;
    body = <div class="dialog-message-detail" id="agents-dialog-detail">{d.text}</div>;
    buttons = [{ label: d.button, primary: true, go: () => onAsk(buttonAsk("trust", r, host)) }];
  } else {
    title = `Command for ${r.name}`;
    body = (
      <>
        <div class="dialog-message-detail" id="agents-command-note">{COMMAND_NOTE}</div>
        <textarea ref={(el) => void (first.current = el)} class={"setting-textarea agents-command-input" + (words.problem ? " invalid-input" : "")}
          rows={4} value={text} spellcheck={false} aria-label={title} aria-describedby="agents-command-note" placeholder={"/opt/agent/bin/agent\n--acp"}
          onInput={(e) => setText(e.currentTarget.value)} />
        {words.problem ? <div class="setting-item-validation-message" role="alert">{words.problem}</div> : null}
      </>
    );
    buttons = [{ label: "Save", primary: true, disabled: !!words.problem, go: () => onAsk({ type: "agentsPage", act: "command", host: null, agent: r.id, argv: words.argv }) }];
  }
  return (
    <div class="dialog-layer with-modal agents-dialog">
      <div class="dialog-modal-block">
        <div class="dialog-shadow">
          <div ref={box} class="dialog-box" role={open.kind === "trust" ? "alertdialog" : "dialog"} aria-modal="true" aria-labelledby="agents-dialog-title"
            aria-describedby={open.kind === "trust" ? "agents-dialog-detail" : undefined}>
            <div class="dialog-toolbar-row">
              <button type="button" class="dialog-tool" title={WORDS.close} aria-label={WORDS.close} tabIndex={-1} onClick={onClose}>
                <Icon name={I.close} />
              </button>
            </div>
            <div class="dialog-message-row">
              {open.kind === "trust" ? <span class="dialog-icon warning"><Icon name={CODICONS.warning} /></span> : null}
              <div class="dialog-message-container">
                <div class="dialog-message" id="agents-dialog-title">{withEscapes(title)}</div>
                {body}
              </div>
            </div>
            <div class="dialog-buttons-row">
              {/* (in the order of the app's other questions, VS Code's on Linux: Cancel first, the main button last) */}
              <div class="dialog-buttons">
                <button type="button" class="btn secondary" onClick={onClose}>Cancel</button>
                {buttons.map((b, i) => (
                  <button key={b.label} type="button" class={b.primary ? "btn" : "btn secondary"} disabled={b.disabled}
                    ref={i === 0 && open.kind !== "command" ? (el) => void (first.current = el) : undefined} onClick={b.go}>{b.label}</button>
                ))}
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

// (your own command as the dialog's box shows it: a word a line)
const commandText = (r: AgentRow) => r.own.join("\n");

// OpenCode on the machine the agents are shown for (host): as last found there, still checked there, other machines to pick
type OpenCodeShown = { host: string | null; there: OpenCodeThere | undefined; checking: boolean; several: boolean };

// The model servers: keys of servers no longer listed, yours (right under the heading), the form to add or edit one,
// the local ones found and where those are looked for, then OpenCode on the machine shown, which runs them
function ServersPart({ shown, told, post, fileBroken, openCode }:
  { shown: { at: number } | null; told: ServersTold | null; post: (m: WebviewMessage) => void; fileBroken: boolean; openCode: OpenCodeShown }) {
  const [editing, setEditing] = useState<ServerRow | null>(null);
  const head = useRef<HTMLDivElement>(null);
  const asked = useRef<number | null>(null);

  // Asked as its own first row comes into view, once each time the page is shown
  useEffect(() => {
    const el = head.current;
    if (!shown || !el || asked.current === shown.at) return undefined;
    const seen = new IntersectionObserver((entries) => {
      if (!entries.some((e) => e.isIntersecting)) return;
      seen.disconnect();
      asked.current = shown.at;
      post({ type: "agentServers", act: "load" });
    });
    seen.observe(el);
    return () => seen.disconnect();
  }, [shown]);
  const [name, setName] = useState("");
  const [url, setUrl] = useState("");
  const [key, setKey] = useState("");
  const [local, setLocal] = useState<LocalAddresses | null>(null);
  const busy = !!told?.busy || fileBroken; // (an edit writes the setting: off while the file can't be read)
  const checking = !told || !!told.checking; // (nothing told yet: asked, its answer to come)
  const servers = told?.servers ?? [];
  const found = told?.local ?? [];
  const addresses = local ?? told?.addresses ?? null;

  // (an edit done: the form emptied; not by Remove Key, which changes nothing of what the form shows, asked or not)
  const wasBusy = useRef(false);
  const keepForm = useRef(false);
  useEffect(() => {
    if (wasBusy.current && !busy) {
      if (!told?.said && !keepForm.current) {
        setEditing(null);
        setName("");
        setUrl("");
        setKey("");
        setLocal(null);
      }
      keepForm.current = false;
    }
    wasBusy.current = busy;
  }, [busy]);

  const edit = (s: ServerRow) => {
    setEditing(s);
    setName(s.name);
    setUrl(s.url);
    setKey("");
  };
  const save = () => {
    if (editing) post({ type: "agentServers", act: "edit", id: editing.id, name, url, key: key || null });
    else post({ type: "agentServers", act: "add", name, url, key });
    setKey("");
  };
  return (
    <>
      <div ref={head} class="setting-item agents-servers" data-key="agents.servers">
        <div class="setting-item-title">
          <span class="setting-item-category">{AGENTS_SECTION}: </span>
          <span class="setting-item-label">{SERVERS_TITLE}</span>
        </div>
        <div class="setting-item-description">{SERVERS_NOTE}</div>
        <div class="setting-item-actions">
          <button type="button" class="btn secondary setting-item-action" disabled={!told || checking || busy}
            onClick={() => post({ type: "agentServers", act: "refresh" })}>Refresh Models</button>
        </div>
        {told && !told.keyring ? <div class="setting-item-validation-message" role="alert">{NO_KEYRING}</div> : null}
        {told?.said ? <div class="setting-item-said" aria-live="polite">{told.said}</div> : null}
        {keptNote(told?.kept ?? 0) ? <div class="setting-item-said">{keptNote(told?.kept ?? 0)}</div> : null}
        {!fileBroken && told?.orphans ? (
          <>
            <div class="setting-item-said">{orphanNote(told.orphans)}</div>
            <div class="setting-item-actions">
              <button type="button" class="btn secondary setting-item-action" disabled={checking || busy} title={DELETE_KEYS.tip}
                onClick={() => post({ type: "agentServers", act: "sweep" })}>{DELETE_KEYS.text}</button>
            </div>
          </>
        ) : null}
      </div>
      {servers.map((s) => (
        <ServerItem key={s.id} server={s} checking={checking}>
          <button type="button" class="btn secondary setting-item-action" disabled={busy} onClick={() => edit(s)}>Edit…</button>
          <button type="button" class="btn secondary setting-item-action" disabled={busy}
            title="Asks first, then takes it off the list and deletes any key it has from the keyring." onClick={() => post({ type: "agentServers", act: "remove", id: s.id })}>Remove…</button>
        </ServerItem>
      ))}
      <div class="setting-item setting-item-text agents-server-form" data-key="agents.servers.add">
        <div class="setting-item-title">
          <span class="setting-item-category">{SERVERS_TITLE}: </span>
          <span class="setting-item-label">{editing ? `Edit ${editing.name}` : "Add a server"}</span>
        </div>
        <div class="agents-server-fields">
          <input type="text" class="setting-text-input" value={name} placeholder="Name" aria-label="Name" maxLength={120} spellcheck={false} disabled={busy}
            onInput={(e) => setName(e.currentTarget.value)} />
          <input type="text" class="setting-text-input" value={url} placeholder="https://…/v1" aria-label="Address" maxLength={2048} spellcheck={false} disabled={busy}
            onInput={(e) => setUrl(e.currentTarget.value)} />
          <input type="password" class="setting-text-input" value={key} placeholder={editing ? KEY_KEEP : KEY_PLACEHOLDER} aria-label="Key" disabled={busy}
            maxLength={8192} autocomplete="off" spellcheck={false} onInput={(e) => setKey(e.currentTarget.value)} />
        </div>
        <div class="setting-item-actions">
          <button type="button" class="btn secondary setting-item-action" disabled={busy || !url.trim()} onClick={save}>{editing ? "Save" : "Add"}</button>
          {editing ? (
            <>
              <button type="button" class="btn secondary setting-item-action" disabled={busy} title="Asks first, then deletes its key from the keyring."
                onClick={() => {
                  keepForm.current = true;
                  post({ type: "agentServers", act: "edit", id: editing.id, name: editing.name, url: editing.url, key: "" });
                }}>Remove Key</button>
              <button type="button" class="btn secondary setting-item-action" disabled={busy} onClick={() => {
                setEditing(null);
                setName("");
                setUrl("");
                setKey("");
              }}>Cancel</button>
            </>
          ) : null}
        </div>
        {busy && !told?.asking ? <div class="setting-item-said" aria-live="polite">{WORKING}</div> : null}
      </div>
      <div class="setting-item agents-local" data-key="agents.localModels">
        <div class="setting-item-title">
          <span class="setting-item-category">{SERVERS_TITLE}: </span>
          <span class="setting-item-label">{LOCAL_TITLE}</span>
        </div>
        <div class="setting-item-description">{localNote(found, checking)}</div>
        {addresses ? (
          <div class="agents-server-fields">
            {(["ollama", "lmstudio", "llamacpp"] as const).map((k) => (
              <label key={k} class="agents-local-field">
                <span>{LOCAL_NAMES[k]}</span>
                <input type="text" class="setting-text-input" value={addresses[k]} spellcheck={false} maxLength={2048} disabled={busy}
                  onInput={(e) => setLocal(localEdited({ ...addresses, [k]: e.currentTarget.value }, told?.addresses))} />
              </label>
            ))}
          </div>
        ) : null}
        {local ? (
          <div class="setting-item-actions">
            <button type="button" class="btn secondary setting-item-action" disabled={busy}
              onClick={() => post({ type: "agentServers", act: "local", local })}>Save</button>
          </div>
        ) : null}
      </div>
      {found.map((s) => <ServerItem key={s.local} server={s} checking={checking} />)}
      <OpenCodeItem shown={openCode} post={post} />
    </>
  );
}

// OpenCode on the machine shown: yours, Talpy Den's copy, or Install Talpy Den's Copy… where there's neither, or yours is of a
// version a chat's start there found can't run your model servers' chats (asked first, by the core; off while the
// machine is checked again, there all the same, so the page doesn't move); Installing… while it runs there, then what
// it came to
function OpenCodeItem({ shown, post }: { shown: OpenCodeShown; post: (m: WebviewMessage) => void }) {
  const o = shown.there;
  const line = openCodeLine(o, shown.host, shown.checking);
  const installing = !!o?.installing;
  const canInstall = canInstallOpenCode(o);
  return (
    <div class="setting-item agents-opencode" data-key="agents.opencode">
      <div class="setting-item-title">
        <span class="setting-item-category">{SERVERS_TITLE}: </span>
        <span class="setting-item-label">{OPENCODE_TITLE}</span>
      </div>
      <div class="setting-item-description">{openCodeNote(shown.several)}</div>
      <div class="agents-where">{line.text}</div>
      {line.path ? <div class="agents-where code agents-path" title={line.path}>{withEscapes(line.path)}</div> : null}
      {canInstall ? (
        <div class="setting-item-actions">
          <button type="button" class="btn secondary setting-item-action" disabled={installing || shown.checking} title={INSTALL_OPENCODE.tip}
            onClick={() => post({ type: "agentsPage", act: "installOpenCode", host: shown.host })}>{INSTALL_OPENCODE.text}</button>
        </div>
      ) : null}
      {installing ? <div class="setting-item-said" aria-live="polite">{INSTALLING}</div> : null}
      {o?.said && !installing ? <div class="setting-item-validation-message" role="alert">{o.said}</div> : null}
    </div>
  );
}

// A server, as a setting's row: its name and address, its key as the keyring said it, its models or why not
function ServerItem({ server, checking, children }: { server: ServerRow; checking: boolean; children?: ComponentChildren }) {
  const lines = serverLines(server, checking);
  return (
    <div class="setting-item agents-server" data-server={server.id || server.local}>
      <div class="setting-item-title agents-agent-title">
        <span class="setting-item-label">{lines.title}</span>
        <span class="agents-about">{withEscapes(lines.url)}</span>
      </div>
      {lines.key ? <div class="setting-item-description">{lines.key}</div> : null}
      {lines.models ? <div class="setting-item-description agents-models">{lines.models}</div> : null}
      {lines.problem ? <div class="setting-item-validation-message">{lines.problem}</div> : null}
      {children ? <div class="setting-item-actions">{children}</div> : null}
    </div>
  );
}

