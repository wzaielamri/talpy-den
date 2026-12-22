import { useRef } from "preact/hooks";
import { isAcp } from "../../../core/src/agents";
import { capabilitiesOf, colorLeft, colorShown, fetchingUsage, markIdOf, hostLabel, machineStatus, noColorText, openListed, openRows, planUsageText, stateText } from "../../../core/src/shared/model";
import { agentIconSrc } from "../../../core/src/shared/pane";
import type { Group } from "../../../core/src/shared/types";
import { post } from "../env";
import { fiveHourOf, groupKeyOf, listKeys, sharedRef, stageChats } from "../util/chat";
import { AGENT_ICON, I, Icon } from "../util/icons";
import { shell } from "../util/shell";
import { fill, words } from "../util/words";
import { useStore } from "../util/store";
import { uiState } from "../util/ui";
import { AccountStage } from "./AccountStage";
import { useView } from "./context";
import { IconButton } from "./IconButton";
import { MemoryLine } from "./MemoryLine";
import { QueuedTasks } from "./QueuedTasks";
import { RecentChats } from "./RecentChats";
import { SessionRow, stateClass } from "./SessionRow";
import { StarredPlans } from "./StarredPlans";
import { useFlip } from "../util/motion";
import { Tag } from "./Tag";
import { UsageBar } from "./UsageBar";

// One Claude account: its pets, plan limits, chats (from every
// config folder logged into it), then your shortlists: Recent chats, ★ Starred
// chats and ★ Starred plans, and its CLAUDE.md. Its plans and memories are
// in their projects (the Projects tab). With group.host set, the account is
// on that SSH host and its actions run there.
// Under the colour filter (the header's Filter by Color: ui.colors) it shows only its chats of those colours, running,
// recent or starred (core's colorShown), its usage kept; with none left, one line says so.
// accounts: how many its machine has (with two or more, the default one is marked)
// Another coding agent's group (its chats on a machine): its own icon before its name, and none of what it can't have
// (plan limits, a default account)
export function GroupSection({ group: g, accounts = 1 }: { group: Group; accounts?: number }) {
  const rowsRef = useRef<HTMLDivElement>(null);
  useFlip(rowsRef); // (a chat that moves slides there)
  const view = useView();
  const now = view.now;
  const host = g.host;
  const key = groupKeyOf(g);
  const settings = view.settings;
  const multiProfile = g.profiles.length > 1;
  const limits = g.limits;
  // (limitsFrom: the newer numbers of the account's copy there, shareUsage; "" on a host's: this computer's, hidden)
  const from = g.limitsFrom === "" && host ? "this computer" : g.limitsFrom ?? "";
  const usageAge = limits ? planUsageText(limits, from, now, g.usageFetchAt) : "";
  const ui = useStore(uiState);
  const colors = ui.colors;
  const filtered = colors.length > 0;
  // (and the chats Talpy Chat has open that Claude doesn't run: a row each, Not running, after the others; out of
  // Recent chats and ★ Starred chats meanwhile. The dashboard lists every chat that's open, model.ts openRows)
  const machine = machineStatus(view, host)?.groups ?? [];
  const opened = openRows(view.open, machine, g, host);
  const rows = opened.length ? [...g.sessions, ...opened] : g.sessions;
  const sessions = filtered ? rows.filter((s) => colorShown(view.status, markIdOf(s), host, colors)) : rows;
  const noneLeft = filtered && !colorLeft(view.status, g, colors);
  const keys = listKeys(sessions, host); // (each row's own, also when one chat is on two rows)
  const can = capabilitiesOf(g);
  const icon = agentIconSrc(g.agentIcon);
  const newChat = newChatTip(g, host);

  return (
    <section class={"group" + (isAcp(g.agent) ? " agent-group" : "")} aria-label={(host ? hostLabel(host) + ": " : "") + g.title}>
      <div class="group-head">
        {/* (a host's name is in its section's head: not again before each of its accounts) */}
        {icon ? <img class="icon agent-img group-icon" src={icon} width={16} height={16} alt="" aria-hidden="true" />
          : isAcp(g.agent) ? <Icon name={AGENT_ICON} class="group-icon" /> : null}
        <h3 class="group-title" title={(host ? hostLabel(host) + ": " : "") + g.title}>
          {g.title}
        </h3>
        {g.defaultHere && accounts > 1 && can.accounts ? (
          <Tag
            text="Default"
            title={
              host
                ? `The default account on ${hostLabel(host)}: listed first; Claude Code there (its VS Code server) and plain claude there run on it.` +
                  fill(words(shell).defaultChangeHost, hostLabel(host))
                : words(shell).defaultTip + words(shell).defaultChange
            }
          />
        ) : null}
        <IconButton
          icon={I.newChat}
          label={newChat[0]}
          title={newChat.join("\n")}
          onClick={() => post(host ? { type: "newChat", groupId: g.id, host } : { type: "newChat", groupId: g.id })}
        />
        <span class="spacer" />
        {multiProfile ? <span class="small muted nowrap">{(g.profiles ?? []).join(" + ")}</span> : null}
      </div>

      {/* (another coding agent's on a host or in a container that isn't answering: it says so) */}
      {g.note ? <div class="group-note small muted">{g.note}</div> : null}

      {settings.showPet ? (
        <AccountStage
          stageKey={key}
          input={{ chats: stageChats(g), maxPets: settings.showPet ? settings.chatPets : 0, fiveHour: fiveHourOf(g) }}
        />
      ) : null}

      {/* Not signed in to an account (a new one, or signed out): Claude's own login, in a terminal */}
      {g.loggedOut ? (
        <div class="logged-out small">
          <Icon name={I.accountOut} />
          <span class="muted">Not signed in</span>
          {g.loginCommand ? (
            <>
              {" "}
              <button
                type="button"
                class="link"
                title={
                  host
                    ? `Opens a terminal with Claude's own login on ${hostLabel(host)} (over ssh): open the address it shows in your browser, sign in, and paste the code you get back.`
                    : "Opens a terminal with Claude's own login (claude auth login): sign in in your browser with the account for this folder. Talpy Den never sees the login."
                }
                onClick={() => post(host ? { type: "login", groupId: g.id, host } : { type: "login", groupId: g.id })}
              >
                Sign In…
              </button>
            </>
          ) : null}
        </div>
      ) : null}

      {/* Plan limits (from the status line); not where they show elsewhere (shareUsage) */}
      {g.limitsHidden || g.loggedOut || !can.planUsage ? null : limits && limits.windows.length ? (
        <>
          <div class="usage">
            {limits.windows.map((w) => (
              <UsageBar key={w.key} window={w} now={now} />
            ))}
          </div>
          {usageAge ? <div class="usage-age small muted">{usageAge}</div> : null}
        </>
      ) : (
        <div class="no-usage small muted">
          <span title="Plan limits come from Claude Code's status line. They update whenever a chat of this account gets a reply.">
            {fetchingUsage(null, now, g.usageFetchAt) ? "Fetching the plan usage…" : "No plan usage yet: shows after this account's next reply"}
          </span>
          {!host ? (
            <>
              {" "}
              <button
                type="button"
                class="link"
                title="Adds the snippet that reports plan usage to Claude Code's status line"
                onClick={() => post({ type: "setupUsageBars" })}
              >
                Set up…
              </button>
            </>
          ) : null}
        </div>
      )}

      <div class="sessions" ref={rowsRef}>
        {sessions.map((s, i) => (
          <SessionRow key={keys[i].key} flip={keys[i].flip} session={s} group={g} host={host} showProfile={multiProfile} />
        ))}
        {noneLeft ? <div class="no-sessions muted">{noColorText(colors)}</div>
          : rows.length === 0 && !filtered ? <div class="no-sessions muted">No running chats</div> : null}
      </div>

      {/* (filtered by colour: only its chats of those colours, then its recent and starred ones of them) */}
      {filtered ? null : <QueuedTasks group={g} />}

      {/* Chats shared with this account that are in use on another one:
          they're listed there, once, so here only a line points to them */}
      {(filtered ? [] : g.sharedHere ?? []).map((p) => (
        <div key={p.key} class="shared-line">
          <span class={`shared-glyph ${stateClass(p.state, p.reason)}`} aria-hidden="true">
            <Icon name={I.share} />
          </span>
          <button
            type="button"
            class="link shared-name"
            title={
              (p.copy
                ? `Shared chat, continued on ${p.profile} as a copy.\nNew messages are only in that copy. Click to go to it.`
                : p.state === "done"
                  ? `Shared chat, last used on ${p.profile}.\nIt's listed once, under the account it's used on. Click to go to it.`
                  : `Shared chat, open on ${p.profile}.\nIt's listed once, under the account it's used on. Click to go to it.`) +
              (p.stoppedHere ? "\nIts background chat on this account was stopped." : "")
            }
            onClick={() => post({ type: "open", chat: sharedRef(p, host) })}
          >
            {p.name}
          </button>
          <span class="shared-where small muted">
            {p.copy ? `copy on ${p.profile}` : `on ${p.profile}`} · {stateText(p, now)}
          </span>
          {/* (unshared from here: kept only on the account it's used on, asked first; also while it runs there, where it goes on) */}
          {p.copy ? null : (
            <div class="row-actions">
              <IconButton icon={I.moveTo} label={`Keep only on ${p.profile}…`}
                title={`Keep only on ${p.profile}…\nRemoves it from the other accounts, this one included.`}
                onClick={() => post({ type: "keepOnly", chat: sharedRef(p, host), profile: p.profile })} />
            </div>
          )}
        </div>
      ))}

      <RecentChats group={g} listed={openListed(view.open, machine, host)} />
      {filtered ? null : <StarredPlans group={g} />}
      {/* its CLAUDE.md: your instructions for every chat on it (read it, or edit it), a line as its folds' headings */}
      {!filtered ? (g.instructions ?? []).map((m) => <MemoryLine key={m.key} memory={m} group={g} />) : null}
    </section>
  );
}

// A group's New chat button: its label, then what it does. A Claude account's: a chat on it, in one of its folders, where
// you pick; another coding agent's: a chat with it, on this machine, in Talpy Chat
function newChatTip(g: Group, host: string | undefined): [string, string] {
  if (isAcp(g.agent))
    return [
      `New chat with ${g.title}`,
      (host
        ? `Lists the folders on ${hostLabel(host)}: start a new ${g.title} chat in one, in Talpy Chat.`
        : `Lists recent folders: start a new ${g.title} chat in one, in Talpy Chat.`) + " Write a task first and the chat starts with it.",
    ];
  return [
    `New chat on ${g.title}`,
    (host
      ? `Lists this account's folders on ${hostLabel(host)}: start a new Claude chat in one, in a terminal (over ssh), in the background or later.`
      : "Lists this account's recent folders: start a new Claude chat in one, in a terminal, in a Claude Code panel, in the background or later.") +
      " Write a task first and the chat starts with it, also in the background.",
  ];
}
