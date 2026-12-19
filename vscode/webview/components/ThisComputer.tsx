import { useRef } from "preact/hooks";
import { isAcp } from "../../../core/src/agents";
import { onItsRow, queuedFor } from "../../../core/src/shared/model";
import type { Group } from "../../../core/src/shared/types";
import { post } from "../env";
import { groupKeyOf, listKeys } from "../util/chat";
import { I, Icon } from "../util/icons";
import { useFlip } from "../util/motion";
import { useView } from "./context";
import { IconButton } from "./IconButton";
import { QueuedTasks } from "./QueuedTasks";
import { SessionRow } from "./SessionRow";

// This computer's head, while SSH hosts or containers show: its name and the machine's, and the eye that hides it
// (Hide This Computer: the hosts alone, and of this computer only its chats that run or wait for you) or, hidden, shows
// it again. lead: the first thing in the list (no Remote-SSH window's host above it), so no line sets it off from
// what's above; demo: the demo's made-up machines, no eye (nothing to hide there)
export function ThisComputerHead({ machine, hidden, lead, demo }: { machine: string; hidden: boolean; lead: boolean; demo: boolean }) {
  return (
    <div class={"host this-computer" + (lead ? " lead" : "")}>
      <div class="host-head">
        <Icon name={I.computer} class="host-icon" />
        <h2 class="host-name">This computer</h2>
        {machine ? <span class="host-machine small muted">{machine}</span> : null}
        <span class="spacer" />
        {demo ? null : hidden ? (
          <IconButton
            icon={I.showHidden}
            label="Show This Computer"
            title={"Show This Computer\nShows its accounts, chats, plans and memories again, here and in the Projects and Recap tabs."}
            onClick={() => post({ type: "showThisComputer" })}
          />
        ) : (
          <IconButton
            icon={I.hide}
            label="Hide This Computer"
            title={"Hide This Computer\nShows the SSH hosts and containers alone. This computer's chats that run or wait for you still show here, and still notify and count; nothing on it changes."}
            onClick={() => post({ type: "hideThisComputer" })}
          />
        )}
      </div>
    </div>
  );
}

// This computer hidden: its chats that run or wait for you (model.ts runsHere: a turn broken off by a limit, a Keep
// going chat waiting for its reset, an expired login…), a row each as under its account, then its queued tasks (the
// failed ones first, with Start now and Cancel), with nothing else of it (no account's head, pets, usage or lists).
// groups: every account of this computer (dashboardState keeps them), so a row says its account where there are two
// or more, whichever of them have chats now; and its agents', each chat saying whose it is, with no agent's heading
// over it (mixed), never as an account
export function HereRunning({ groups }: { groups: Group[] }) {
  const view = useView();
  const rowsRef = useRef<HTMLDivElement>(null);
  useFlip(rowsRef); // (a chat that moves slides there)
  const rows = groups.flatMap((g) => g.sessions.map((session) => ({ session, group: g })));
  const accounts = groups.filter((g) => !isAcp(g.agent)).length;
  const keys = listKeys(rows.map((r) => r.session));
  const queued = groups.filter((g) => queuedFor(view.status, g).some((t) => !onItsRow(t, g, view.status)));
  return (
    <div class="here-running">
      <div class="sessions" ref={rowsRef}>
        {rows.map(({ session, group }, i) => (
          <SessionRow key={keys[i].key} flip={keys[i].flip} session={session} group={group}
            showProfile={!isAcp(group.agent) && (accounts > 1 || group.profiles.length > 1)} mixed />
        ))}
        {rows.length === 0 && queued.length === 0 ? <div class="no-sessions muted">No running chats</div> : null}
      </div>
      {queued.map((g) => <QueuedTasks key={groupKeyOf(g)} group={g} failedFirst />)}
    </div>
  );
}
