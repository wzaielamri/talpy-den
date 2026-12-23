import { agentContextText, agentFirstStartText, agentDetailKey, agentKidsFoldedKey, agentRunTitle, agentsEarlierKey, agentsListed, agentStatusText, agentSummary, plural, ranFor } from "../../../core/src/shared/model";
import type { AgentLine } from "../../../core/src/shared/model";
import { AGENT_OPEN_CHAT, AGENT_OPEN_CHAT_TIP } from "../../../core/src/shared/pane";
import type { Agent } from "../../../core/src/shared/types";
import { createContext } from "preact";
import { useContext } from "preact/hooks";
import { I, Icon } from "../util/icons";

// Open an agent's own chat (Talpy Chat's agent panel), for an agent's Open its chat (on its line, and unfolded): Talpy Chat opens its panel,
// a dashboard's or a card's row opens the chat's Talpy Chat on it. Given by the page that draws the tree, so a
// workflow's agents have it too (without one, which no page is today, its old Open the whole run)
export const AgentChatOpen = createContext<((agentId: string) => void) | null>(null);

// Unfolded under a subagent (click it): what it was asked, the calls it's on
// now (exact, each with how long it has run), its numbers, its last steps,
// its report, and Open its chat (its own conversation, live, in Talpy Chat's
// side panel, whose head opens its whole run as Markdown)
function AgentDetail({ agent: a, now, host, onOpenRun }: { agent: Agent; now: number; host?: string; onOpenRun: (agentId: string) => void }) {
  const openChat = useContext(AgentChatOpen);
  const summary = agentSummary(a);
  const steps = a.steps ?? [];
  const running = a.status === "running" ? (a.running ?? []) : [];
  return (
    <div class="agent-detail">
      {a.task ? (
        <div class="agent-task muted" title={a.task}>
          <span class="agent-label">Task:</span> {a.task}
        </div>
      ) : null}
      {running.length ? (
        <div>
          <span class="agent-label">Running now:</span>
          <ul class="agent-running" aria-label="Running now">
            {running.map((r, i) => (
              <li key={i}>
                <span class="call" title={r.line}>
                  ▸ {r.line}
                </span>
                {r.since ? <span class="ran muted">{ranFor(now - r.since)}</span> : null}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      {summary ? <div class="muted">{summary}</div> : null}
      {steps.length ? (
        <ul class="agent-steps" aria-label="Its last steps">
          {steps.map((step, i) => (
            <li key={i} class={a.status === "running" && i === steps.length - 1 ? "current" : ""} title={step}>
              ▸ {step}
            </li>
          ))}
        </ul>
      ) : null}
      {a.status === "done" && a.report ? (
        <div class="agent-report" title={a.report}>
          <span class="agent-label">Report:</span> {a.report}
        </div>
      ) : null}
      <div class="peek-actions">
        {openChat ? (
          <button type="button" class="link" title={AGENT_OPEN_CHAT_TIP} onClick={() => openChat(a.id)}>
            {AGENT_OPEN_CHAT}
          </button>
        ) : (
          <button type="button" class="link" title={agentRunTitle(host)} onClick={() => onOpenRun(a.id)}>
            Open the whole run
          </button>
        )}
      </div>
    </div>
  );
}

// A chat's subagents as a tree: what each one is doing; click one for more.
// Under a chat's row (SessionRow.tsx: its Agents tag) and in Talpy Chat's
// subagents' line (chat/ChatView.tsx AgentStrip), which keep what's unfolded
// (opened: by agentDetailKey) and open an agent's whole run (onOpenRun). There
// (earlier) it lists them as agentsListed does: on each level the newest first,
// the running ones before; past the 5 newest (the running ones counted, never
// hidden), a "Show N earlier subagents" line, which shows the others under it,
// indented, as a group of their own (kept in opened, by agentsEarlierKey), made
// only then; an agent that started others has a fold arrow before it, which
// folds them up under it (agentKidsFoldedKey). A workflow's phase gives its
// agents in its own order (WorkflowTree.tsx).
export function AgentTree({ tree, now, rowKey, host, opened, onToggle, onOpenRun, earlier = false }: {
  tree: Agent[]; now: number; rowKey: string; host?: string;
  opened: Readonly<Record<string, boolean>>; onToggle: (key: string) => void; onOpenRun: (agentId: string) => void; earlier?: boolean;
}) {
  const openChat = useContext(AgentChatOpen);
  const lines: AgentLine[] = earlier
    ? agentsListed(tree, (id) => !!opened[agentKidsFoldedKey(rowKey, id)], (parent) => !!opened[agentsEarlierKey(rowKey, parent)])
    : tree.map((a) => ({ agent: a, indent: a.depth, kids: 0, folded: false }));
  const indent = (n: number) => ({ paddingLeft: `calc(var(--td-gu) * 0.9 * ${n})` });
  return (
    <ul class="agents" aria-label="Subagents">
      {lines.map((line) => {
        if ("earlier" in line) {
          // (a level's earlier ones: "Show N earlier subagents", then, open, "N earlier subagents" over them)
          const key = agentsEarlierKey(rowKey, line.parent);
          const words = line.open ? plural(line.earlier, "1 earlier subagent", "%1 earlier subagents") : `Show ${plural(line.earlier, "1 earlier subagent", "%1 earlier subagents")}`;
          const of = line.parent ? tree.find((a) => a.id === line.parent) : undefined;   // (whose they are, for a screen reader)
          return (
            <li key={`${line.parent ?? ""}:earlier`} class="agents-earlier-line" style={indent(line.indent)}>
              <button type="button" class="agents-earlier" aria-expanded={line.open} onClick={() => onToggle(key)}
                aria-label={of ? `${words}, started by ${of.description || of.type}` : undefined}
                title={line.open ? "Fold them up again"
                  : `${line.parent ? "The subagents it started" : "The subagents of this chat"} that ended before these, each with the ones it started`}>
                <Icon name={I.folded} class={"chevron" + (line.open ? " open" : "")} />
                {words}
              </button>
            </li>
          );
        }
        const a = line.agent;
        const title = a.description || a.type;
        const key = agentDetailKey(rowKey, a.id);
        const open = !!opened[key];
        const context = agentContextText(a);
        const kind = a.type ? (a.model ? `${a.type} · ${a.model}` : a.type) : (a.model ?? ""); // (a workflow's agent: its model)
        return (
          <li key={a.id} class={`agent ag-${a.status}`} style={indent(line.indent)}>
            {line.kids ? (
              // (the ones it started: shown under it until folded up here)
              <button type="button" class="agent-twisty" aria-expanded={!line.folded} onClick={() => onToggle(agentKidsFoldedKey(rowKey, a.id))}
                title={`${line.folded ? "Show" : "Fold up"} ${plural(line.kids, "the subagent it started", "the %1 subagents it started")}`}
                aria-label={`${line.folded ? "Show" : "Fold up"} ${plural(line.kids, "the subagent it started", "the %1 subagents it started")}: ${title}`}>
                <Icon name={I.folded} class={"chevron" + (line.folded ? "" : " open")} />
              </button>
            ) : (
              <span class="agent-branch" aria-hidden="true">
                └
              </span>
            )}
            <span class="agent-dot" aria-hidden="true" />
            <div class="agent-main">
              <div class="agent-headrow">
                <button
                  type="button"
                  class="agent-head"
                  aria-expanded={open}
                  title={`${title}${a.activity ? "\n" + a.activity : ""}${agentFirstStartText(a) ? "\n" + agentFirstStartText(a) : ""}\n\nClick to ${open ? "fold it up again" : "see what it was asked, what it runs now, its last steps and its report"}.`}
                  onClick={() => onToggle(key)}
                >
                  <span class="agent-line">
                    <span class="agent-desc">{title}</span>
                    {a.description && kind ? <span class="agent-type">{kind}</span> : null}
                    <span class={"agent-status" + (a.status === "failed" ? " failed" : "")}>{agentStatusText(a, now)}</span>
                    <Icon name={I.folded} class={open ? "open" : ""} />
                  </span>
                  {/* (one at work keeps its second line, with nothing in it yet; one that's done with nothing to say has none) */}
                  {a.activity || context || a.status === "running" ? (
                    <span class="agent-line2">
                      <span class={"agent-activity" + (a.status === "running" && a.activity ? " doing" : "")}>
                        {a.status === "running" && a.activity ? `▸ ${a.activity}` : a.activity}
                      </span>
                      {context ? (
                        <span class="agent-context" title="Its context now: what its last request sent and got back, as Claude's agent list counts it">
                          {context}
                        </span>
                      ) : null}
                    </span>
                  ) : null}
                </button>
                {openChat ? (
                  // (Open its chat on its line, without unfolding it: its own conversation in Talpy Chat's side panel; as a
                  // row's buttons, over the line's end under the pointer or the keyboard, before the fold arrow)
                  <div class="row-actions">
                    <button type="button" class="icon-btn agent-open-chat" title={`${AGENT_OPEN_CHAT}\n${AGENT_OPEN_CHAT_TIP}`}
                      aria-label={`${AGENT_OPEN_CHAT}: ${title}`} onClick={() => openChat(a.id)}>
                      <Icon name={I.agentChat} />
                    </button>
                  </div>
                ) : null}
              </div>
              {open ? <AgentDetail agent={a} now={now} host={host} onOpenRun={onOpenRun} /> : null}
            </div>
          </li>
        );
      })}
    </ul>
  );
}
