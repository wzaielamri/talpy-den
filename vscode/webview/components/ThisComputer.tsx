import type { ChatFilter } from "../../../core/src/shared/machine";
import type { Group } from "../../../core/src/shared/types";
import { post } from "../env";
import { I, Icon } from "../util/icons";
import { IconButton } from "./IconButton";
import { MachineCount } from "./MachineBody";

// A tab that lists what's on each machine, this computer hidden: said, with the way back, in place of what it would list
// here (what: "its projects aren't")
export function HereHiddenLine({ what }: { what: string }) {
  return (
    <div class="here-hidden-line">
      <span class="muted">This computer is hidden, so {what} listed.</span>
      <IconButton icon={I.showHidden} class="text-btn" label="Show This Computer"
        title={"Show This Computer\nShows its accounts, chats, plans and memories again, here and in the Projects, Permissions and Recap tabs."}
        onClick={() => post({ type: "showThisComputer" })}>
        <span class="btn-words">Show This Computer</span>
      </IconButton>
    </div>
  );
}

// This computer's head, while SSH hosts or containers show: its name and the machine's, and the eye that hides it
// (Hide This Computer: the hosts alone, and of this computer only its chats that run or wait for you) or, hidden, shows
// it again. lead: the first thing in the list (no Remote-SSH window's host above it), so no line sets it off from
// what's above; demo: the demo's made-up machines, no eye (nothing to hide there); groups, filter: how many of its chats
// a filter keeps. tab "projects": over its projects, where hidden its own line has the way back (ProjectsView), no eye here
export function ThisComputerHead({ machine, hidden, lead, demo, groups, filter, tab }:
    { machine: string; hidden: boolean; lead: boolean; demo: boolean; groups?: Group[]; filter?: ChatFilter; tab?: "projects" }) {
  return (
    <div class={"host this-computer" + (lead ? " lead" : "")}>
      <div class="host-head">
        <Icon name={I.computer} class="host-icon" />
        <h2 class="host-name">This computer</h2>
        {machine ? <span class="host-machine small muted">{machine}</span> : null}
        {groups && filter ? <MachineCount groups={groups} filter={filter} /> : null}
        <span class="spacer" />
        {demo || (hidden && tab) ? null : hidden ? (
          <IconButton
            icon={I.showHidden}
            label="Show This Computer"
            title={"Show This Computer\nShows its chats, plans and memories again, here and in the Projects, Permissions and Recap tabs."}
            onClick={() => post({ type: "showThisComputer" })}
          />
        ) : (
          <IconButton
            icon={I.hide}
            label="Hide This Computer"
            title={`Hide This Computer\nShows the SSH hosts and containers alone. This computer's chats that run or wait for you still show ${tab ? "in the Chats tab" : "here"}, and still notify and count; nothing on it changes.`}
            onClick={() => post({ type: "hideThisComputer" })}
          />
        )}
      </div>
    </div>
  );
}
