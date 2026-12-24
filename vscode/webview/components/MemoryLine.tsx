import { ago, folderIn, hostLabel } from "../../../core/src/shared/model";
import type { Group, Memory } from "../../../core/src/shared/types";
import { post } from "../env";
import { deleteHint, hideHint } from "../util/chat";
import { I, Icon, T, memoryIcon } from "../util/icons";
import { shell } from "../util/shell";
import { fill, words } from "../util/words";
import { useWoken } from "../util/lazy";
import { rowClick } from "../util/rowClick";
import { useView } from "./context";
import { askDelete, DeleteAsk, deleteAskFor } from "./DeleteAsk";
import { Elided } from "./Elided";
import { IconButton } from "./IconButton";
import { Tag } from "./Tag";

// One of Claude's memories (<config>/projects/<folder>/memory, a project's): it
// opens in the Markdown preview, the edit button opens its file; it can be
// deleted or hidden. An SSH host's opens only in a window connected to
// that host (the app's: in VS Code connected to it, as Plasma's). In a
// project (project: its folder) the folder says only the part below the
// project's, and accountTag the account it's on when the project is on several.
export function MemoryLine({ memory: m, group, project, accountTag }: { memory: Memory; group: Group; project?: string; accountTag?: string }) {
  const view = useView();
  const [woken, wake] = useWoken(); // (its buttons: made the first time they show)
  const host = group.host;
  const away = !!host && host !== view.hosts.find((h) => h.current)?.name; // (another machine's)
  const elsewhere = away && shell === "vscode"; // (its window can't open it)
  const edits = away ? fill(words(shell).editOnHost, hostLabel(host ?? "")) : words(shell).editHere; // (where its file opens to change it)
  const ref = (edit?: boolean) => ({ type: "openMemory" as const, groupId: group.id, memory: m.key, ...(host ? { host } : {}), ...(edit ? { edit } : {}) });
  const openIt = elsewhere ? null : () => post(ref());
  // (in a project: only the part of its folder below the project's)
  const folder = project !== undefined ? folderIn(m.folder, project, m.folderShort) : m.folderShort || m.folder;
  const askKey = `memory|${host ?? ""}|${group.id}|${m.key}`; // (Delete?'s line)
  return (
    <>
    <li class={"recent-item" + (accountTag ? " tagged" : "") + (elsewhere ? " unavailable" : "")} {...wake} {...rowClick(openIt)}>
      <Icon name={memoryIcon(m.type)} class="line-icon" />
      <button
        type="button"
        class="link recent-name"
        aria-disabled={elsewhere}
        title={
          `${m.name}\n` +
          (m.description ? `${m.description}\n` : "") +
          (m.type ? `\nKind: ${m.type}` : "") +
          (m.folder ? `\nFolder: ${host ? `${hostLabel(host)}:` : ""}${m.folder}${m.folderGone ? " (not there anymore)" : ""}` : "") +
          (away ? `\n\n${fill(words(shell).memoryOnHost, hostLabel(host))}` : "\n\nClick to read it.")
        }
        onClick={() => openIt?.()}
      >
        {m.description || m.name}
      </button>
      {accountTag ? <Tag text={accountTag} title={accountTag} /> : null}
      {folder ? (
        <Elided text={folder} class="recent-folder small muted" title={m.folderGone ? `${m.folder} (not there anymore)` : m.folder} />
      ) : (
        <span class="recent-folder" title={m.folder || undefined} />
      )}
      <span class="star-mark" aria-hidden="true" />{/* (a starred chat's or plan's ★ stands here: its room, so the times line up) */}
      <span class="recent-ago small muted nowrap">{ago(view.now - m.updatedAt)}</span>
      {woken ? (
        <div class="row-actions">
          {elsewhere ? null : (
            <IconButton
              icon={I.edit}
              label="Edit This Memory"
              title={`Edit This Memory\nIts file ${edits}. What you change there is what Claude remembers; it reads it in new chats in that folder.`}
              onClick={() => post(ref(true))}
            />
          )}
          <IconButton icon={I.delete} tone={T.delete} label="Delete This Memory…" title={`Delete This Memory…\n${deleteHint("memory")}`} askFor={deleteAskFor(askKey)}
            onClick={() => askDelete(askKey, { kind: "memory", groupId: group.id, ...(host ? { host } : {}), id: m.key })} />
          <IconButton icon={I.hide} label="Hide This Memory" title={`Hide This Memory\n${hideHint("memories", host)}`}
            onClick={() => post({ type: "hide", kind: "memories", groupId: group.id, ...(host ? { host } : {}), id: m.key })} />
        </div>
      ) : null}
    </li>
    {woken ? <DeleteAsk itemKey={askKey} li /> : null}
    </>
  );
}
