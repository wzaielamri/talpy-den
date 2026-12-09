import { useRef } from "preact/hooks";
import type { Group } from "../../../core/src/shared/types";
import { post } from "../env";
import { listKeys } from "../util/chat";
import { I, Icon } from "../util/icons";
import { useFlip } from "../util/motion";
import { IconButton } from "./IconButton";
import { SessionRow } from "./SessionRow";

// This computer's head, while SSH hosts or containers show: its name and the machine's, and the eye that hides it
// (Hide This Computer: the hosts alone, and of this computer only its chats that run) or, hidden, shows it again. lead:
// the first thing in the list (no Remote-SSH window's host above it), so no line sets it off from what's above; demo:
// the demo's made-up machines, no eye (nothing to hide there)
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
            title={"Show This Computer\nIts accounts, chats, plans and memories again, here and in the Projects and Recap tabs."}
            onClick={() => post({ type: "showThisComputer" })}
          />
        ) : (
          <IconButton
            icon={I.hide}
            label="Hide This Computer"
            title={"Hide This Computer\nShows the SSH hosts and containers alone. This computer's running chats still show here, and still notify and count; nothing on it changes."}
            onClick={() => post({ type: "hideThisComputer" })}
          />
        )}
      </div>
    </div>
  );
}

// This computer hidden: its chats that run, a row each as under its account, with nothing else of it (no account's
// head, pets, usage or lists); the account a row is on, where it has two or more
export function HereRunning({ groups }: { groups: Group[] }) {
  const rowsRef = useRef<HTMLDivElement>(null);
  useFlip(rowsRef); // (a chat that moves slides there)
  const rows = groups.flatMap((g) => g.sessions.map((session) => ({ session, group: g })));
  const keys = listKeys(rows.map((r) => r.session));
  return (
    <div class="sessions here-running" ref={rowsRef}>
      {rows.map(({ session, group }, i) => (
        <SessionRow key={keys[i].key} flip={keys[i].flip} session={session} group={group}
          showProfile={groups.length > 1 || group.profiles.length > 1} />
      ))}
      {rows.length === 0 ? <div class="no-sessions muted">No running chats</div> : null}
    </div>
  );
}
