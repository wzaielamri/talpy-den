import type { ComponentChildren } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import type { ChatFilter, Choice } from "../../../core/src/shared/machine";
import { hostWhere, thisWindowFirst } from "../../../core/src/shared/model";
import type { Group, PermsData, ViewState, WeekGrant, WeekRule } from "../../../core/src/shared/types";
import { GRANTED_FEW, grantedIntro, grantMeaning, grantMeta, grantOwners, grantShown, grantTag, ownLists, promptsNone, promptsShown, promptsText, promptsTitle, ruleMeaning, ruleMeta, waitText } from "../../../core/src/shared/week";
import { I, Icon, T } from "../util/icons";
import { post } from "../env";
import { useAsk } from "../util/ask";
import { useViewVisible } from "../util/petStage";
import { useStore } from "../util/store";
import { permsAnswer, ruleWaits, useReadAgain, weekRevokeAnswer, weekRuleAnswer } from "../util/stores";
import { FilterBar, useFilter } from "./FilterMenu";
import { MoreButton } from "./MoreButton";
import { Reading } from "./Reading";
import { Spinner } from "./Spinner";
import { Tag } from "./Tag";
import { HereHiddenLine } from "./ThisComputer";

const COPILOT = "acp:github-copilot-cli"; // (its list is the one that's read: what of it isn't listed is said)
const REFRESH_MS = 10 * 60000; // while the tab is in sight
const AGENT_DOCS = "https://github.com/wzaielamri/talpy-den/blob/main/docs/agents.md#";

// The Permissions tab: on each machine, in the Chats tab's order, the
// permissions you gave, every agent's in one list: every rule and mode that
// lets Claude's chats there go without asking, GitHub Copilot's own Always
// allow list, and (on this computer) your yeses in Talpy Den to start an
// agent, each to revoke; then, where there's a Claude account, the permission
// prompts of Claude's you answered in the last 7 days with the rules that would
// have let the most of them through (talpyDen.recapRules can leave those out). The extension runs the
// widget's week.py --permissions for it (only while this tab is open): read
// from the settings and the chats' transcripts, no tokens used.
export function PermsView({ state }: { state: ViewState }) {
  const visible = useViewVisible();
  const answer = useStore(permsAnswer);
  const { filter, choices } = useFilter(state, "perms");
  const [busy, setBusy] = useState(true); // asked, and its answer hasn't come
  // the change being written (host|id): one settings write at a time, every
  // section's buttons wait for it (as Plasma's)
  const [change, setChange] = useState("");
  // which kind of change was the last: only its message shows (as Plasma's one message)
  const [last, setLast] = useState<"rule" | "revoke" | "">("");
  // (any answer ends it: also one for a host whose section went meanwhile)
  const ruleAnswer = useStore(weekRuleAnswer);
  const revokeAnswer = useStore(weekRevokeAnswer);
  useEffect(() => setChange(""), [ruleAnswer, revokeAnswer]);
  const hereHidden = !!state.thisComputerHidden;

  function ask() {
    setBusy(true);
    post({ type: "perms" });
  }

  // Ask when the tab is in sight (and as this computer is hidden or shown again), again every 10 minutes and at the
  // view's Refresh
  useEffect(() => {
    if (!visible) return;
    ask();
    const timer = setInterval(ask, REFRESH_MS);
    return () => clearInterval(timer);
  }, [visible, hereHidden]);
  // (another session took the tab over in the middle of a change, whose end is never told: the list says how it went)
  useReadAgain(visible, () => {
    setChange("");
    ask();
  });
  // A rule that waited went, or came back: read again (by what's said: each answer brings the waits along)
  const said = useStore(ruleWaits);
  const news = said && JSON.stringify(said.notes);
  const known = useRef(news);
  useEffect(() => {
    const first = known.current === null;
    if (news === known.current) return;
    known.current = news;
    if (!first && visible) ask();
  }, [news]);
  useEffect(() => {
    if (answer) setBusy(false);
  }, [answer]);

  // (a read that failed says why above what was read before, as Plasma's)
  const lastData = useRef<PermsData | null>(null);
  if (answer?.data) lastData.current = answer.data;
  const data = answer?.data ?? lastData.current;
  const reading = busy && !data && !answer?.error;
  if (!data)
    return (
      <div class="week">
        {reading ? <Reading text="Reading your settings and the chats of the last 7 days." /> : null}
        {answer?.error ? <div class="msg error" role="alert">Couldn't read your permissions: {answer.error}</div> : null}
      </div>
    );

  // each machine's, in the Chats tab's order: a Remote-SSH window's host, this computer, then the others
  const { first, rest } = thisWindowFirst(state.hosts);
  const read = data.hosts ?? [];
  const at = (hosts: { name: string }[]) => hosts.flatMap((h) => read.filter((r) => r.host === h.name));
  const own = data.granted ?? [];
  const here = { host: "", ok: true, error: "", prompts: data.prompts, granted: [...own.filter((g) => !g.agent), ...(data.yeses ?? []), ...own.filter((g) => g.agent)], agentNotes: data.agentNotes };
  const machines = [...at(first), here, ...at(rest), ...read.filter((r) => !state.hosts.some((h) => h.name === r.host))]
    .filter((m) => !filter.machines.length || filter.machines.includes(m.host));
  const groupsOn = (host: string): Group[] => (host ? state.hosts.find((h) => h.name === host)?.result?.groups : state.status?.groups) ?? [];
  const all = [...groupsOn(""), ...state.hosts.flatMap((h) => groupsOn(h.name))];
  const owners = grantOwners(all, [here, ...read].flatMap((m) => m.granted ?? []));
  const many = owners.some((o) => !o.id.startsWith("claude|"));
  const granted = { filter, owners, many, reload: ask, change, setChange: (key: string) => { setChange(key); if (key) setLast("revoke"); }, said: last === "revoke" };
  return (
    <div class={"week" + (busy ? " busy" : "")}>
      <FilterBar filter={filter} choices={choices} />
      {answer?.error ? <div class="msg error" role="alert">Couldn't read your permissions: {answer.error}</div> : null}
      {machines.map((src) =>
        !src.ok ? (
          <div key={src.host} class="msg error" role="alert">Couldn't read the permissions {hostWhere(src.host)}: {src.error || "no answer"}</div>
        ) : !src.host && hereHidden ? (
          <div key="" class="week">
            <HereHiddenLine what="its permissions aren't" />
            {/* (they count on every machine, so they show all the same: under a heading of their own) */}
            {data.yeses?.some((y) => grantShown(y, filter)) ? <Granted {...granted} title="Agents you allowed to start" granted={data.yeses} host="" /> : null}
          </div>
        ) : (
          <div key={src.host} class="week">
            {src.error ? <div class="msg">{src.error}</div> : null}
            <Granted {...granted} title={"Permissions you gave" + (src.host ? ` ${hostWhere(src.host)}` : first.length ? " on this computer" : "")}
              intro granted={src.granted ?? []} host={src.host} notes={src.agentNotes} own={ownLists(groupsOn(src.host), filter)} />
            {promptsShown(src.prompts, groupsOn(src.host), filter) ? (
              <Prompts prompts={src.prompts ?? null} host={src.host} many={many} rules={state.settings.recapRules !== false} reload={ask} change={change}
                setChange={(key) => { setChange(key); if (key) setLast("rule"); }} said={last === "rule"} />
            ) : null}
          </div>
        ))}
      <div class="week-foot small muted">
        Read from your settings and the chats {hereHidden ? "" : "on this computer"}
        {hereHidden ? "on the SSH hosts shown" : data.hosts?.length ? " and on the SSH hosts shown" : ""}, without using any tokens.
      </div>
    </div>
  );
}

// Allow…'s and Revoke's question, under its rule (children: the button that goes on), as every question: Cancel has the
// keyboard, Escape or a press elsewhere lets it be (util/ask.ts)
function RuleAsk({ askFor, change, busy, onYes, onClose, children }: { askFor: string; change: string; busy: boolean; onYes: () => void; onClose: () => void; children: ComponentChildren }) {
  const no = useAsk(askFor, true, true, onClose);
  return (
    <div class="confirm week-rule-ask" data-ask-for={askFor}>
      <span role="alert">This {change}.</span>
      <div class="confirm-buttons">
        <button type="button" class="btn secondary small" disabled={busy} onClick={onYes}>{children}</button>
        <button type="button" class="btn secondary small" ref={no} onClick={onClose}>Cancel</button>
      </div>
    </div>
  );
}

// The permission prompts you answered, and the rules that would have let
// the most of them through (written only when you allow one; the settings
// can leave them out)
function Prompts({ prompts: p, host, many, rules: suggest, reload, change: busyKey, setChange, said }: {
  prompts: PermsData["prompts"] | null; host: string; many: boolean; rules: boolean; reload: () => void;
  change: string; setChange: (key: string) => void; said: boolean;
}) {
  const ruleAnswer = useStore(weekRuleAnswer);
  const [asking, setAsking] = useState("");
  const seen = useRef(ruleAnswer); // (one from before the tab showed is old news)
  useEffect(() => {
    if (!ruleAnswer || ruleAnswer === seen.current) return;
    seen.current = ruleAnswer;
    if (ruleAnswer.host !== host) return; // (the section it's for reads them all again, once)
    setChange("");
    reload();
  }, [ruleAnswer]);
  if (!p) return null;
  const rules = suggest ? p.rules : [];
  const busy = !!busyKey;

  function change(rule: WeekRule, allow: boolean) {
    setAsking("");
    setChange(`${host}|${rule.id}`);
    post(allow
      ? { type: "weekRule", allow: true, kind: rule.kind, value: rule.value, project: rule.project, id: "", host }
      : { type: "weekRule", allow: false, kind: "", value: "", project: "", id: rule.id, host });
  }

  return (
    <section class="week-section">
      <h2>{promptsTitle(host, many)}</h2>
      <div>{p.answered ? promptsText(p) : promptsNone(host)}</div>
      {p.byTool.length ? <div class="small muted">For: {p.byTool.map(([tool, n]) => `${tool} ${n}`).join(" · ")}</div> : null}
      {rules.length ? (
        <div class="small muted">
          These rules would have let the most of them through. One you allow goes into the .claude/settings.local.json of the
          folder the chats started in (not shared through git), and only chats started there follow it.
        </div>
      ) : null}
      <ul class="week-rules">
        {rules.map((r) => (
          <li key={r.id} class="week-rule">
            <Icon name={I[ruleMeaning(r)]} class="week-rule-icon" />
            <span class="week-rule-text">
              <span>{r.title}</span>
              <span class="small muted">{ruleMeta(r)}</span>
            </span>
            {busyKey === `${host}|${r.id}` ? <Spinner label="Writing it…" />
              : r.state === "allowed" ? <span class="small muted">Allowed now</span>
              : r.state === "added" ? (
                <button type="button" class="btn secondary small" disabled={busy} onClick={() => change(r, false)}
                  title={"Take this rule back\nYou allowed it here: Undo removes it from the file it went into, as it was before."}><Icon name={I.undo} />Undo</button>
              ) : (
                <button type="button" class="btn secondary small" disabled={busy} data-ask-for={`rule ${r.id}`} aria-expanded={asking === r.id}
                  onClick={() => setAsking(asking === r.id ? "" : r.id)}>Allow</button>
              )}
            {asking === r.id && r.state !== "allowed" && r.state !== "added" ? (
              <RuleAsk askFor={`rule ${r.id}`} change={r.change} busy={busy} onClose={() => setAsking("")} onYes={() => change(r, true)}>
                <Icon name={I.allow} tone={T.allow} />Allow
              </RuleAsk>
            ) : null}
          </li>
        ))}
      </ul>
      {said && ruleAnswer?.message && ruleAnswer.host === host ? (
        <div class={"small" + (ruleAnswer.ok ? "" : " error")} role="status">{ruleAnswer.ok ? ruleAnswer.message : `Nothing changed: ${ruleAnswer.message}`}</div>
      ) : null}
    </section>
  );
}

// The agents whose permissions are set in them alone, each name a link to its part of the documentation, where it has one
function OwnLists({ agents }: { agents: ReturnType<typeof ownLists> }) {
  return (
    <div class="small muted">
      What {agents.map(({ name, part }, i) => [
        i ? (i === agents.length - 1 ? " and " : ", ") : "",
        part ? <a key={name} class="link" href={AGENT_DOCS + part} title="Open this agent's part of the documentation">{name}</a> : name,
      ])} may do without asking is set in {agents.length === 1 ? agents[0].name : "each agent"} itself; Talpy Den doesn't list it yet.
    </div>
  );
}

// The permissions you gave on a machine, every agent's (each with whose it is, once there's more than one), each to
// revoke (it asks first). One of GitHub Copilot's list may wait for its chats to be done (ruleWaits): it says so, with
// Cancel. notes: what isn't listed, and why; own: the agents there that keep a list of their own Talpy Den doesn't read
function Granted({ title, intro, granted, host, notes, own, filter, owners, many, reload, change: busyKey, setChange, said }: {
  title: string; intro?: true; granted: WeekGrant[]; host: string; notes?: string[]; own?: ReturnType<typeof ownLists>; filter: ChatFilter; owners: readonly Choice[]; many: boolean;
  reload: () => void; change: string; setChange: (key: string) => void; said: boolean;
}) {
  const answer = useStore(weekRevokeAnswer);
  const waits = useStore(ruleWaits);
  const [asking, setAsking] = useState("");
  const [all, setAll] = useState(false);
  const seen = useRef(answer); // (as in Prompts)
  useEffect(() => {
    if (!answer || answer === seen.current) return;
    seen.current = answer;
    if (answer.host !== host) return;
    setChange("");
    reload();
  }, [answer]);
  const busy = !!busyKey;

  function revoke(g: WeekGrant, cancel = false) {
    setAsking("");
    setChange(`${host}|${g.id}`);
    post({ type: "weekRevoke", id: g.id, host, ...(g.agent ? { agent: g.agent } : {}), ...(cancel ? { cancel: true as const } : {}) });
  }

  const kept = granted.filter((g) => grantShown(g, filter));
  const waitOf = (g: WeekGrant) => (g.agent ? waits?.waits.find((w) => w.id === g.id && w.host === host) : undefined);
  const shown = all ? kept : kept.filter((g, i) => i < GRANTED_FEW || waitOf(g)); // (one that waits always shows: its Cancel)
  // (how one that waited went, or that it came back; not beside the answer just given)
  const news = (waits?.notes ?? []).filter((n) => n.host === host && !(said && answer?.message && answer.host === host && answer.message === n.message));
  return (
    <section class="week-section">
      <h2>{title}</h2>
      {intro ? <div class="small muted">{kept.length || !granted.length ? grantedIntro(kept, host, many) : "Nothing here matches the filter."}</div> : null}
      <ul class="week-rules">
        {shown.map((g) => {
          const tag = grantTag(g, owners);
          const wait = waitOf(g);
          return (
            <li key={g.id} class="week-rule">
              <Icon name={I[grantMeaning(g)]} tone={T[grantMeaning(g)]} class="week-rule-icon" />
              <span class="week-rule-text">
                <span>{g.title}</span>
                <span class="small muted">{tag ? <Tag text={tag} /> : null}{tag ? " " : ""}{grantMeta(g)}</span>
                {wait ? <span class="small week-rule-wait" role="status">{waitText(wait.chats)}</span> : null}
              </span>
              {busyKey === `${host}|${g.id}` ? <Spinner label="Writing it…" />
                : g.shared ? (
                  g.managed ? <span class="small muted" title={"Set by your administrator\nIt's in /etc/claude-code: it can't be changed here."}>Administrator's</span>
                  : <span class="small muted" title={"Shared through git\nThis folder's .claude/settings.json is shared with whoever uses its repository: change it there."}>In git</span>
                ) : wait ? (
                  <button type="button" class="btn secondary small" disabled={busy} title={"Cancel\nThe rule stays in GitHub Copilot's list."} onClick={() => revoke(g, true)}>Cancel</button>
                ) : (
                  <button type="button" class="btn secondary small" disabled={busy} data-ask-for={`grant ${g.id}`} aria-expanded={asking === g.id}
                    onClick={() => setAsking(asking === g.id ? "" : g.id)}>Revoke</button>
                )}
              {asking === g.id && !wait && !g.shared ? (
                <RuleAsk askFor={`grant ${g.id}`} change={g.change} busy={busy} onClose={() => setAsking("")} onYes={() => revoke(g)}>
                  <Icon name={I.undo} />Revoke
                </RuleAsk>
              ) : null}
            </li>
          );
        })}
      </ul>
      {shown.length < kept.length ? (
        <MoreButton shown={shown.length} count={kept.length} size={kept.length} title={`${shown.length} of ${kept.length} show.`} onClick={() => setAll(true)} />
      ) : null}
      {notes?.length && (!filter.agents.length || filter.agents.includes(COPILOT)) ? notes.map((n) => <div key={n} class="small muted">{n}</div>) : null}
      {own?.length ? <OwnLists agents={own} /> : null}
      {said && answer?.message && answer.host === host ? (
        <div class={"small" + (answer.ok ? "" : " error")} role="status">{answer.ok ? answer.message : `Nothing changed: ${answer.message}`}</div>
      ) : null}
      {news.map((n) => <div key={n.id} class={"small" + (n.ok ? "" : " error")} role="status">{n.message}</div>)}
    </section>
  );
}
