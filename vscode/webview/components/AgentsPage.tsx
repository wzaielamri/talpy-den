// The Agents page: the app's Settings → Agents, before Chats (SettingsPage.tsx), and VS Code's Agents… tab (AgentsTab.tsx): the
// agents New Chat offers, one way for all of them.
// - Add Agent… (its window: AddAgent.tsx), the machine the section shows (On, when there are hosts or containers) and the
//   agent New Chat starts with;
// - by name, each agent you added (AgentCard) and, where a machine shown has it, Claude Code with its accounts
//   (ClaudeCard.tsx), then your model servers (ModelServers.tsx): each a card with how it is on that machine, what its new chats start with (the New chat dialog's
//   own menus, a model's star too) and its few buttons.
// Everything it shows is the window's session's (agentsPage, agentServers and accountsPage, to the page that asked), every
// button an ask the session checks again. It asks as it comes into view, once each time the page is shown, as a machine
// is picked, and as the window gets the focus back with it in view (a login done in a terminal and the browser): never on a timer.
// While an act runs on a machine, its buttons are off; the list comes again once it's done. Text from the registry and
// the agents is drawn as text, a command with its hidden characters as escapes; every agent has the same icon.

import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { agentUsageTitle } from "../../../core/src/shared/model";
import { byName } from "../../../core/src/shared/newChat";
import type { AgentRow, WebviewMessage } from "../../../core/src/shared/types";
import {
  ADD_AGENT, AGENTS_SECTION, agentButtons, type AgentButtonId, type AgentsAsk, agentState, type AgentsTold, usageLine, buttonAsk, CHECKING, CLAUDE, CLAUDE_NAME, claudeKnown, COMMAND_NOTE, commandWords, defaultAsk, machines, ON_LABEL,
  NO_AGENTS, startChoices, STARTS_LABEL, toldShown, WORKING,
} from "../util/agentsPage";
import { AGENT_ICON, Icon } from "../util/icons";
import { createStore, useStore } from "../util/store";
import { useReadAgain } from "../util/stores";
import { AddAgent, type AddAt, Modal } from "./AddAgent";
import { OptionChips } from "./ChoiceMenu";
import { accountsTold, ClaudeCard } from "./ClaudeCard";
import { holdFocus } from "./DialogLayer";
import { ModelServers, serversTold } from "./ModelServers";

// What the session last told of each machine's agents, by its id ("" this computer's)
export const agentsTold = createStore<Record<string, AgentsTold>>({});
export function gotAgentsPage(m: AgentsTold): void {
  agentsTold.set({ ...agentsTold.get(), [m.host ?? ""]: m });
}

// (the buttons that write a setting: off while the settings file can't be read)
const WRITES: readonly AgentButtonId[] = ["remove", "command"];

// (in view now: its box crosses the window's)
const inView = (el: Element | null) => {
  const box = el?.getBoundingClientRect();
  return !!box && box.height > 0 && box.bottom > 0 && box.top < innerHeight;
};

// shown: the settings page shown (a new at each time); adding: Add Agent… asked for from elsewhere (New chat), on a
// machine; post: to the window's session; hidden: a search leaves it out; fileBroken: the settings file can't be read, so
// what writes a setting is off (as every row of the page is)
export function AgentsPage({ shown, adding = null, post, hidden = false, fileBroken = false }: {
  shown: { at: number } | null; adding?: { host: string; at: number } | null; post: (m: WebviewMessage) => void; hidden?: boolean; fileBroken?: boolean;
}) {
  const told = useStore(agentsTold);
  const servers = useStore(serversTold);
  const accounts = useStore(accountsTold);
  const [host, setHost] = useState<string | null>(null);
  const [acting, setActing] = useState<string | null>(null);
  const [window_, setWindow] = useState<AddAt | null>(null);
  const [command, setCommand] = useState<AgentRow | null>(null);
  const section = useRef<HTMLElement>(null);
  const asked = useRef<number | null>(null);
  const picked = useRef(host);
  picked.current = host;
  // (the keyboard as a window opened: given back as it closes, after the page has drawn what its ask turned off)
  const back = useRef<(() => void) | null>(null);
  const open = window_ !== null || command !== null;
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
  const last = now ?? Object.values(told).at(-1); // (what's the same on every machine, while this one's is to come)
  const busy = !!now?.busy || acting !== null;
  const load = (h: string | null) => {
    post({ type: "agentsPage", act: "load", host: h });
    post({ type: "accountsPage", act: "load", host: h });
  };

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

  // Asked again: Refresh, or another session took the page over in the middle of an act, whose end is never told (its
  // buttons stayed off)
  useReadAgain(!!shown, () => {
    if (asked.current !== shown?.at) return;
    setStale(toldNow.current[picked.current ?? ""]);
    load(picked.current);
  });

  // The window focused again (a login done in a terminal and the browser) while it's in view: the accounts asked again
  useEffect(() => {
    if (!shown) return undefined;
    const again = () => {
      if (asked.current === shown.at && inView(section.current)) post({ type: "accountsPage", act: "load", host: picked.current });
    };
    addEventListener("focus", again);
    return () => removeEventListener("focus", again);
  }, [shown]);

  // The page put away: its window with it
  useEffect(() => {
    if (shown) return;
    setWindow(null);
    setCommand(null);
  }, [shown]);
  // Add Agent… asked for from elsewhere: on that machine
  useEffect(() => {
    if (!adding) return;
    pick(adding.host || null);
    setWindow({ step: "list" });
  }, [adding]);

  // An act done (the session told the machine's list again, nothing running): its buttons on again, the keyboard back
  // on the one it was on, else on its card (removed: on Add Agent…)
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
    if (host !== null && told[""] && !on.some((o) => o.host === host)) pick(null);
  }, [on.map((o) => o.host).join("\n")]);

  function pick(h: string | null) {
    setStale(toldNow.current[h ?? ""]);
    setHost(h);
    setActing(null);
    load(h);
  }
  const landing = (id: string) => () => section.current?.querySelector<HTMLElement>(`.agent-card[data-agent="${CSS.escape(id)}"]`)
    ?? section.current?.querySelector<HTMLElement>(".agents-add") ?? null;
  const openWindow = (at: AddAt, from: string) => {
    back.current = holdFocus(null, landing(from));
    setWindow(at);
  };
  const act = (r: AgentRow, id: AgentButtonId) => {
    if (id === "setUp") return openWindow({ step: "agent", id: r.id }, r.id);
    if (id === "command") {
      back.current = holdFocus(null, landing(r.id));
      return setCommand(r);
    }
    after.current = holdFocus(null, landing(r.id));
    setActing(r.id);
    post(buttonAsk(id, r, host));
  };
  const choose = (ask: Partial<AgentsAsk>) => post({ type: "agentsPage", host, ...ask } as AgentsAsk);

  const added = (now?.agents ?? last?.agents ?? []).filter((r) => r.added);
  const claude = claudeKnown(last, accounts);
  const starts = startChoices(last, accounts[""]?.accounts ?? [], claude);
  // (what an act came to: under its agent's card; else, that one not drawn or none named, under the first rows)
  const saidOn = now?.said && now.saidOn && added.some((r) => r.id === now.saidOn) ? now.saidOn : null;
  return (
    <section ref={section} class="settings-group agents-page" data-section={AGENTS_SECTION} hidden={hidden}>
      <h2 class="settings-group-title agents-title">
        <span>{AGENTS_SECTION}</span>
        <button type="button" class="btn agents-add" disabled={fileBroken} onClick={() => openWindow({ step: "list" }, "")}>{ADD_AGENT}</button>
      </h2>
      <div class="agents-picks" data-key="agents.on">
        {on.length > 1 ? (
          <label class="agents-pick"><span>{ON_LABEL}</span>
            <select class="setting-select agents-on" value={host ?? ""} onChange={(e) => pick(e.currentTarget.value || null)}>
              {on.map((o) => <option key={o.host ?? ""} value={o.host ?? ""}>{o.label}</option>)}
            </select>
          </label>
        ) : null}
        <label class="agents-pick"><span>{STARTS_LABEL}</span>
          <select class="setting-select agents-default" value={starts.picked} disabled={fileBroken || !last} onChange={(e) => post(defaultAsk(host, e.currentTarget.value))}>
            {starts.list.map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}
          </select>
        </label>
      </div>
      {now?.problem ? <div class="agent-card-line outside error" role="alert">{now.problem}</div> : null}
      {now?.said && !saidOn && !window_ ? <div class="agent-card-line outside" aria-live="polite">{now.said}</div> : null}
      {byName<{ name: string; row?: AgentRow }>([...(claude ? [{ name: CLAUDE_NAME }] : []), ...added.map((row) => ({ name: row.name, row }))]).map(({ row: r }) => {
        if (!r) return (
          <ClaudeCard key={CLAUDE} host={host} told={accounts[host ?? ""]} claude={last?.claude} above={now?.problem} post={post} onAdd={() => openWindow({ step: "claude" }, CLAUDE)}
            onPick={(kind, value) => choose({ act: "startsWith", key: CLAUDE, kind, value })} onStar={(model, starred) => choose({ act: "star", key: CLAUDE, model, on: starred })} />
        );
        const working = acting === r.id || now?.busy === r.id;
        return (
          <AgentCard key={r.id} agent={r} host={host} checking={!now || now.checking} failed={!!now?.problem} busy={busy} fileBroken={fileBroken}
            said={working ? (now?.busy === r.id && now.doing) || WORKING : saidOn === r.id ? now?.said : undefined} onAct={(id) => act(r, id)}
            onPick={(kind, value) => choose({ act: "startsWith", key: r.id, kind, value })} onStar={(model, starred) => choose({ act: "star", key: r.id, model, on: starred })} />
        );
      })}
      {claude || added.length || last?.servers.length || now?.problem ? null
        : <div class="agent-card-line outside" aria-live="polite">{last && accounts[host ?? ""] ? NO_AGENTS : CHECKING}</div>}
      <ModelServers shown={shown} names={last?.servers ?? []} told={servers} post={post} fileBroken={fileBroken}
        openCode={{ host, there: now?.opencode, checking: !now || now.checking }} onEdit={(id) => openWindow({ step: "server", edit: id }, "")} />
      {window_ ? <AddAgent at={window_} go={setWindow} onClose={() => setWindow(null)} host={host} on={on} onHost={pick} told={now} servers={servers} accounts={accounts[host ?? ""]}
        busy={busy} fileBroken={fileBroken} post={post} /> : null}
      {command ? <CommandDialog agent={command} onClose={() => setCommand(null)} onSave={(argv) => {
        setCommand(null);
        setActing(command.id);
        post({ type: "agentsPage", act: "command", host: null, agent: command.id, argv });
      }} /> : null}
    </section>
  );
}

// An agent you added: its name and version, how it is on the machine, what its new chats start with, its buttons
// (failed: the machine's last check failed)
function AgentCard(p: { agent: AgentRow; host: string | null; checking: boolean; failed: boolean; busy: boolean; fileBroken: boolean; said?: string;
                        onAct(id: AgentButtonId): void; onPick: Parameters<typeof OptionChips>[0]["onPick"]; onStar: Parameters<typeof OptionChips>[0]["onStar"] }) {
  const r = p.agent;
  const state = agentState(r, p.host, p.checking, p.failed);
  const id = `agent-${r.id.replace(/[^A-Za-z0-9_-]/g, "_")}`;
  return (
    <div class="agent-card" data-agent={r.id} tabIndex={-1}>
      <div class="agent-card-title" id={`${id}-title`} title={r.description}>
        <Icon name={AGENT_ICON} />
        <span class="agent-card-name">{r.name}</span>
        <span class="agent-card-about">{r.version}</span>
      </div>
      <div class="agent-card-line" title={state.tip} aria-live="polite">{state.text}</div>
      {r.usage ? <div class="agent-card-line" title={agentUsageTitle(r.usage, Date.now())}>{usageLine(r.usage)}</div> : null}
      {r.options && r.starts && !state.problem && state.text !== CHECKING
        ? <OptionChips id={id} name={r.name} entry={{ options: r.options, starts: r.starts, starred: r.starred ?? [], recent: r.recent }} onPick={p.onPick} onStar={p.onStar} /> : null}
      <div class="setting-item-actions">
        {agentButtons(r, p.host, p.busy, p.checking).map((b) => (
          <button key={b.id} type="button" class="btn secondary setting-item-action" disabled={!b.enabled || (p.fileBroken && WRITES.includes(b.id))} title={b.tip}
            aria-describedby={`${id}-title`} onClick={() => p.onAct(b.id)}>{b.label}</button>
        ))}
      </div>
      {p.said ? <div class="agent-card-line" aria-live="polite">{p.said}</div> : null}
    </div>
  );
}

// Command…: your own command for the agent on this computer, one word a line
function CommandDialog({ agent: r, onClose, onSave }: { agent: AgentRow; onClose(): void; onSave(argv: string[]): void }) {
  const [text, setText] = useState(r.own.join("\n"));
  const words = commandWords(text);
  const title = `Command for ${r.name}`;
  return (
    <Modal title={title} onClose={onClose} buttons={(
      <>
        <button type="button" class="btn secondary" onClick={onClose}>Cancel</button>
        <button type="button" class="btn" disabled={!!words.problem} onClick={() => onSave(words.argv)}>Save</button>
      </>
    )}>
      <div class="add-agent-note" id="agents-command-note">{COMMAND_NOTE}</div>
      <textarea data-first class={"setting-textarea agents-command-input" + (words.problem ? " invalid-input" : "")} rows={4} value={text} spellcheck={false} aria-label={title}
        aria-describedby="agents-command-note" placeholder={"/opt/agent/bin/agent\n--acp"} onInput={(e) => setText(e.currentTarget.value)} />
      {words.problem ? <div class="setting-item-validation-message" role="alert">{words.problem}</div> : null}
    </Modal>
  );
}
