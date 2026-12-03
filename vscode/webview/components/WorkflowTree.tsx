import { agentsShown, formatTokens, plural, workflowCount, workflowElapsed, workflowEndText, workflowRatio, workflowTitle } from "../../../core/src/shared/model";
import type { WorkflowRun } from "../../../core/src/shared/types";
import { I, Icon, T } from "../util/icons";
import { AgentTree } from "./AgentTree";

// A chat's workflow run (Claude Code's Workflow tool: a script that starts subagents in phases), folded: a line in the
// spirit of Claude Code's own under its prompt, with a thin bar of its agents done (as the tasks' and subagents' line
// above it has, the bars one under the other), its name, the phase it's on and its count ("Review · 2/3": its agents
// done of those started, as Claude Code counts them), how it ended, and in the figures column how long it has run and
// its tokens. Narrow, the bar and the tokens give way first, then the phase's name, then its name (not its count).
// A click unfolds it (WorkflowTree). In Talpy Chat under its header (chat/ChatView.tsx: WorkflowStrip) and under a
// chat's row (SessionRow.tsx: its Workflow tag).
export function WorkflowLine({ run, now, open, onToggle }: { run: WorkflowRun; now: number; open: boolean; onToggle: () => void }) {
  const end = workflowEndText(run);
  const count = workflowCount(run);
  return (
    <button type="button" class={`wf-line wf-${run.state}`} aria-expanded={open} onClick={onToggle}
      title={`${workflowTitle(run, now)}\n\nClick to ${open ? "fold it up again" : "see its phases and what each of its agents is doing"}.`}>
      <Icon name={I.folded} class={"chevron" + (open ? " open" : "")} />
      <span class="wf-bar" aria-hidden="true">
        <span style={{ width: `${Math.round(workflowRatio(run) * 100)}%` }} />
      </span>
      <span class="wf-dot" aria-hidden="true" />
      <span class="wf-name">{run.name}</span>
      {run.phase ? <span class="wf-phase-now">{run.phase}</span> : null}
      {count || end ? <span class="wf-count">{(run.phase ? "· " : "") + [count, end].filter(Boolean).join(" · ")}</span> : null}
      <span class="wf-figures">
        {workflowElapsed(run, now)}
        {run.tokens ? <span class="wf-tokens"> · {formatTokens(run.tokens)} tokens</span> : null}
      </span>
    </button>
  );
}

// A phase's mark: done and failed as icons (green, red: the colour says something), at work, stopped (its run ended
// first) and not started yet as the task list's text marks
function PhaseMark({ state }: { state: string }) {
  if (state === "done") return <Icon name={I.done} tone={T.done} />;
  if (state === "failed") return <Icon name={I.failed} tone={T.failed} />;
  return <>{state === "running" ? "▸" : state === "stopped" ? "■" : "○"}</>;
}

// Its phase's agents shown or not (a click on the phase toggles it): kept with the open subagents, by row, run and
// phase, as a change from what it shows by itself (the phase it's on, one at work or one that failed: shown)
export function workflowPhaseKey(rowKey: string, runId: string, title: string): string {
  return `${rowKey}|wf|${runId}|phase|${title}`;
}

// A run unfolded: what its script says it does, then its phases in order, each with its mark, what the script says of
// it and its count; a click on one shows its agents under it, or folds them (the phase it's on, one at work and one
// that failed show theirs by themselves), the newest first, the ones at work before, as a chat's own subagents show
// (agentsShown, all of them: the workflow lists its newest 40 already; AgentTree.tsx: what each one does now; click one
// for its last steps and its whole run). Made only while it's unfolded.
export function WorkflowTree({ run, now, rowKey, host, opened, onToggle, onOpenRun }: {
  run: WorkflowRun; now: number; rowKey: string; host?: string;
  opened: Readonly<Record<string, boolean>>; onToggle: (key: string) => void; onOpenRun: (agentId: string) => void;
}) {
  return (
    <div class="wf-tree">
      {run.description ? <div class="wf-desc" title={run.description}>{run.description}</div> : null}
      <ul class="wf-phases" aria-label="Phases">
        {run.phases.map((p, i) => {
          const agents = agentsShown(run.agents.filter((a) => a.phase === p.title), true).shown; // (the newest first, the ones at work before)
          const key = workflowPhaseKey(rowKey, run.id, p.title);
          const open = agents.length > 0 && (p.running > 0 || p.state === "failed" || p.title === run.phase) !== !!opened[key];
          const counts = `${p.title}${p.detail ? ": " + p.detail : ""}\n` + (p.total ? `${p.done} of ${plural(p.total, "%1 agent", "%1 agents")} done` +
            (p.failed ? `, ${p.failed} failed` : "") + (p.running ? `, ${p.running} at work` : "") : "Not started yet");
          const inner = (
            <>
              {/* (in from its workflow as a chat's agents are from their line: the same branch) */}
              <span class="agent-branch wf-branch" aria-hidden="true">└</span>
              <span class="wf-mark"><PhaseMark state={p.state} /></span>
              <span class="wf-phase-title">{p.title}</span>
              {p.detail ? <span class="wf-phase-detail">{p.detail}</span> : null}
              <span class="wf-phase-count">{p.total ? `${p.done}/${p.total}` : ""}</span>
              {agents.length ? <Icon name={I.folded} class={open ? "open" : ""} /> : <span class="wf-fold-room" />}
            </>
          );
          return (
            <li key={i} class={`wf-phase wfp-${p.state}`}>
              {agents.length ? (
                <button type="button" class="wf-phase-line" aria-expanded={open} onClick={() => onToggle(key)}
                  title={`${counts}\n\nClick to ${open ? "fold its agents up" : "see its agents"}.`}>
                  {inner}
                </button>
              ) : (
                <div class="wf-phase-line" title={counts}>{inner}</div>
              )}
              {open ? <AgentTree tree={agents} now={now} rowKey={rowKey} host={host} opened={opened} onToggle={onToggle} onOpenRun={onOpenRun} /> : null}
            </li>
          );
        })}
      </ul>
      {run.agentsLeft ? <div class="wf-more">{plural(run.agentsLeft, "%1 more agent", "%1 more agents")} not listed: the ones at work and the newest are</div> : null}
    </div>
  );
}
