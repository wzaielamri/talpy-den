import { ago, containerOf, duration, hiddenCount, hostLabel } from "../../../core/src/shared/model";
import type { ChatFilter, Choice } from "../../../core/src/shared/machine";
import type { Group, HostState } from "../../../core/src/shared/types";
import { post } from "../env";
import { I, Icon } from "../util/icons";
import { shell } from "../util/shell";
import { words } from "../util/words";
import { useView } from "./context";
import { IconButton } from "./IconButton";
import { MachineBody, MachineCount } from "./MachineBody";
import { Tag } from "./Tag";
import { Spinner } from "./Spinner";

// What goes on there once Talpy Den is disconnected: a chat of Claude's runs in its background service there; another
// agent's in Talpy Den, over a line of its own, which Disconnect leaves open (remote.py's disconnect)
function goOn(groups: readonly Group[]): string {
  const others = groups.some((g) => g.agent && g.sessions.length);
  const claude = groups.some((g) => !g.agent);
  if (!others) return " Its chats go on there (Claude's background service runs them).";
  return claude ? " Its chats go on: Claude's in its background service there, the others while Talpy Den runs."
    : " Its chats go on while Talpy Den runs.";
}

// An SSH host or a container you picked: its heading, what's wrong with it, then its chats and lists (MachineBody.tsx).
// Its last good answer is kept when a check fails: Claude's shown
// dimmed, under the error. A stopped container says so, with Start (it isn't
// checked until Start or Refresh). Its other coding agents' chats: the core's
// own, as they are, never dimmed; before its first answer (or with none),
// those alone (agentsOnly).
export function HostSection({ host: h, groups, agents, filter }: { host: HostState; groups: Group[]; agents: readonly Choice[]; filter: ChatFilter }) {
  const view = useView();
  const now = view.now;
  const result = h.result;
  const agentsOnly = !!result?.agentsOnly;
  const stale = !h.ok && result !== null && !agentsOnly;
  const container = containerOf(h.name);
  const name = hostLabel(h.name);
  const stopped = !!h.stopped && !h.loading;
  // the machine's own name, when the ssh alias differs; a container's engine and image (· on its host)
  const machine = container ? h.detail ?? container.engine : result?.host && result.host.split(".")[0] !== h.name ? result.host : "";
  const updated =
    h.loading && (!result || agentsOnly)
      ? "connecting…"
      : !h.updatedAt
        ? ""
        : now - h.updatedAt < 60000
          ? "updated just now"
          : `updated ${duration(now - h.updatedAt)} ago`;
  const hidden = (["chats", "plans", "memories", "projects"] as const).reduce((n, kind) => n + hiddenCount(result, kind), 0);

  return (
    <section class={"host" + (stale ? " stale" : "")} aria-label={container ? `Container ${name}` : `SSH host ${h.name}`}>
      <div class="host-head">
        <Icon name={container ? I.container : I.host} class="host-icon" />
        <h2 class="host-name" title={name + (machine ? ` (${machine})` : "")}>
          {container ? container.name : h.name}
        </h2>
        {machine ? <span class="host-machine small muted">{machine}</span> : null}
        <MachineCount groups={groups} host={h.name} filter={filter} />
        {h.current ? (
          <Tag text="this window" title={`The ${container ? "container" : "host"} ${words(shell).thisWindow} is connected to`} />
        ) : null}
        <span class="spacer" />
        {h.loading ? <Spinner label={`Checking ${name}…`} /> : null}
        {updated ? <span class="host-updated small muted">{updated}</span> : null}
        {hidden > 0 ? (
          <IconButton
            icon={I.showHidden}
            label="Show Hidden Ones Again…"
            title={`Show Hidden Ones Again…\nThe chats, plans, memories or projects of ${name} you hid (${hidden})`}
            onClick={() => post({ type: "showHidden", host: h.name })}
          />
        ) : null}
        {h.loggedIn && h.current ? (
          <IconButton
            icon={I.signOut}
            label={`Disconnect from ${container?.host || h.name}`}
            title={`Disconnect from ${container?.host || h.name}\nCloses the connection you logged in with. To check ${name} again, log in again.${goOn(groups)} What one asks waits there till you're back.`}
            onClick={() => post({ type: "disconnectHost", host: h.name })}
          />
        ) : null}
        <IconButton
          icon={I.refresh}
          label={`Refresh ${name}`}
          title={`Refresh ${name}` + (stopped ? "\nNot checked while it's stopped: Refresh checks it once." : updated ? `\n${updated[0].toUpperCase() + updated.slice(1)}.` : "")}
          onClick={() => post({ type: "refresh", host: h.name })}
        />
        {/* (not this window's: a Disconnect, as it stops reading it and closes the connection to it, a container's
            host's when nothing else shown goes through it) */}
        {!h.current ? (
          <IconButton
            icon={I.signOut}
            label={`Disconnect from ${name}`}
            title={`Disconnect from ${name}\nStops checking it${container?.host ? ` and closes the connection to ${container.host} when nothing else shown uses it` : container ? "" : " and closes the connection to it"}.${goOn(groups)} What one asks waits till you pick it again with the hosts button.`}
            onClick={() => post({ type: "hideHost", host: h.name })}
          />
        ) : null}
      </div>

      {stopped ? (
        <div class="msg host-stopped">
          {`${name} is stopped.`}
          {stale && h.updatedAt ? ` Showing what it said ${ago(now - h.updatedAt)}.` : ""}{" "}
          <button
            type="button"
            class="link"
            title={`Start ${name}\nStarts the container (${container?.engine ?? "docker"} start), then shows its chats.`}
            onClick={() => post({ type: "startContainer", host: h.name })}
          >
            <Icon name={I.startNow} />Start
          </button>
        </div>
      ) : h.error ? (
        <div class="msg error">
          {stale && h.updatedAt
            ? `${h.error}${/[.!?]$/.test(h.error) ? "" : "."} Showing what it said ${ago(now - h.updatedAt)}.`
            : h.error}
          {h.login ? (
            <>
              {" "}
              <button
                type="button"
                class="link"
                title={`Opens a terminal where ssh asks for ${container?.host || h.name}'s password (or passphrase, one-time code, new host key): Talpy Den never sees it. The checks then go through the connection that login opened, until 30 minutes after their last check, until you log out, or until you disconnect.`}
                onClick={() => post({ type: "loginHost", host: h.name })}
              >
                Log In…
              </button>
            </>
          ) : null}
        </div>
      ) : null}

      {groups.length ? <MachineBody groups={groups} host={h.name} agents={agents} filter={filter} />
        : h.ok && result && !agentsOnly ? (
          <div class="muted host-empty" title={`Start one there with New Chat, with any agent installed ${container ? "in it" : "on it"}. Claude Code's chats there are found on their own (~/.claude, ~/.claude-*).`}>
            {container ? "No chats in this container yet" : "No chats on this host yet"}
          </div>
        ) : null}
    </section>
  );
}
