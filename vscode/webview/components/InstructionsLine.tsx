import { isAcp } from "../../../core/src/agents";
import { agentTag, ago, hostLabel } from "../../../core/src/shared/model";
import type { Group, Memory } from "../../../core/src/shared/types";
import { post } from "../env";
import { I, Icon, memoryIcon } from "../util/icons";
import { useWoken } from "../util/lazy";
import { rowClick } from "../util/rowClick";
import { shell } from "../util/shell";
import { fill, words } from "../util/words";
import { useView } from "./context";
import { IconButton } from "./IconButton";
import { Tag } from "./Tag";

// An agent's or an account's instructions (Claude's CLAUDE.md, OpenCode's AGENTS.md…), a line under its machine's
// Instructions: it opens in the Markdown preview, its ✎ (on hover) opens the file; one that isn't there yet says so, and
// what's read in its place, with Create…. An SSH host's opens only in a window connected to that host (the app's: in VS
// Code connected to it). groups: everyone who reads this one file; tag: whose it is
export function InstructionsLine({ memory: m, group, groups, tag }: { memory: Memory; group: Group; groups: readonly Group[]; tag: string }) {
  const view = useView();
  const [woken, wake] = useWoken(); // (its button: made the first time it shows)
  const host = group.host;
  const away = !!host && host !== view.hosts.find((h) => h.current)?.name; // (another machine's)
  const elsewhere = away && shell === "vscode"; // (its window can't open it)
  const edits = away ? fill(words(shell).editOnHost, hostLabel(host ?? "")) : words(shell).editHere; // (where its file opens to change it)
  const open = (edit?: boolean) => post({ type: "openMemory", groupId: group.id, memory: m.key, ...(host ? { host } : {}), ...(edit ? { edit } : {}) });
  const shared = groups.length > 1;
  const who = groups.every((g) => !isAcp(g.agent)) ? `on ${shared ? "the accounts that share it" : "this account"}` : `with ${groups.map((g) => agentTag(g, groups)).join(" and ")}`;
  const about = `${m.name}\nRead in every new chat ${who}.`;
  if (m.missing)
    return (
      <li class={"recent-item missing" + (tag ? " tagged" : "") + (elsewhere ? " unavailable" : "")}>
        <Icon name={memoryIcon(m.type)} class="line-icon" />
        <span class="recent-name muted" title={`${about}\nThere's none yet${m.instead ? `: ${m.instead} is read in its place` : ""}.\n${m.path}`}>{m.name}</span>
        {tag ? <Tag text={tag} title={tag} /> : null}
        <span class="recent-folder small muted">{m.instead ? `uses ${m.instead}` : "none yet"}</span>
        <button type="button" class="link" aria-disabled={elsewhere} title={elsewhere ? fill(words(shell).memoryOnHost, hostLabel(host)) : `Create ${m.name}\n${m.path}`}
          aria-label={`Create ${m.name}`} onClick={() => !elsewhere && open(true)}>
          Create…
        </button>
      </li>
    );
  return (
    <li class={"recent-item" + (tag ? " tagged" : "") + (elsewhere ? " unavailable" : "")} {...wake} {...rowClick(elsewhere ? null : () => open())}>
      <Icon name={memoryIcon(m.type)} class="line-icon" />
      <button type="button" class="link recent-name" aria-disabled={elsewhere}
        title={`${about}\n${m.path}\n\n${away ? fill(words(shell).memoryOnHost, hostLabel(host)) : "Click to read it."}`}
        onClick={() => !elsewhere && open()}>
        {m.name}
      </button>
      {tag ? <Tag text={tag} title={tag} /> : null}
      <span class="recent-folder small muted">{shared ? "shared" : ""}</span>
      <span class="star-mark" aria-hidden="true" />
      <span class="recent-ago small muted nowrap">{ago(view.now - m.updatedAt)}</span>
      {woken && !elsewhere ? (
        <div class="row-actions">
          <IconButton icon={I.edit} label={`Edit ${m.name}`} title={`Edit ${m.name}\nIt ${edits}.`} onClick={() => open(true)} />
        </div>
      ) : null}
    </li>
  );
}
