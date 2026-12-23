import { isAcp } from "../../../core/src/agents";
import { agentNameOf, costLine, hostWhere, plural, recapText, recapTitle } from "../../../core/src/shared/model";
import { TaskList } from "./TaskList";
import type { ChatRef, Session } from "../../../core/src/shared/types";
import { post } from "../env";
import { useView } from "./context";

// Unfolded under a chat (click its peek line): your last prompt, its agent's
// last reply, its task list, its changed files to compare side by side, and
// its numbers (prompts, time worked, tool calls, tokens)
export function PeekPanel({ session: s, host, chat }: { session: Session; host?: string; chat: ChatRef }) {
  const peek = s.peek;
  const tasks = s.tasks;
  const changes = s.changes;
  const stats = s.stats;
  const now = useView().now;
  const elsewhere = host ? `Its files are ${hostWhere(host)}: compare them there.` : "";
  return (
    <div class="peek small">
      {peek?.recap?.text ? (
        <div class="peek-msg" title="Claude's recap of the chat, written when you came back to it">
          <span class="peek-who">Recap</span>
          <div class="peek-text">{peek.recap.text}</div>
        </div>
      ) : null}
      {peek?.prompt ? (
        <div class="peek-msg">
          <span class="peek-who">You</span>
          <div class="peek-text">{peek.prompt}</div>
        </div>
      ) : null}
      {peek?.reply ? (
        <div class="peek-msg">
          <span class="peek-who">{agentNameOf(s)}</span>
          <div class="peek-text peek-reply">{peek.reply}</div>
        </div>
      ) : null}
      {tasks?.items.length ? (
        <TaskList class="peek-tasks" items={tasks.items} more={tasks.total - tasks.items.length} />
      ) : null}
      {/* (another agent's chat: its changes are its steps' own, with no earlier files kept to compare) */}
      {changes && isAcp(s.agent) ? (
        <div class="peek-actions">
          <button type="button" class="link" title="Each file's changes in this chat, in Talpy Chat's Review tab" onClick={() => post({ type: "openPane", chat, tab: "review" })}>
            Review Changes ({plural(changes.count, "%1 file", "%1 files")})
          </button>
        </div>
      ) : changes ? (
        <div class="peek-actions">
          <button
            type="button"
            class="link"
            disabled={!!host}
            title={elsewhere || "Each file as it was before the chat and now, side by side in VS Code's changes view"}
            onClick={() => post({ type: "compareChanges", chat, turn: false })}
          >
            Compare Changes ({plural(changes.count, "%1 file", "%1 files")})
          </button>
          <button
            type="button"
            class="link"
            disabled={!!host}
            title={elsewhere || "Only what changed since your last prompt"}
            onClick={() => post({ type: "compareChanges", chat, turn: true })}
          >
            Last Turn
          </button>
        </div>
      ) : null}
      {isAcp(s.agent) && s.cost ? <div class="peek-recap muted">{costLine(s.cost, agentNameOf(s))}</div> : null}
      {stats ? (
        <div class="peek-recap muted" title={recapTitle(stats, now)}>
          {recapText(stats, s.costUsd)}
        </div>
      ) : null}
    </div>
  );
}
