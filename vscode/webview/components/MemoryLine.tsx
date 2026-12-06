import { ago, folderIn, hostLabel } from "../../../core/src/shared/model";
import type { Group, Memory } from "../../../core/src/shared/types";
import { post } from "../env";
import { deleteHint, hideHint } from "../util/chat";
import { I, Icon, T, memoryIcon } from "../util/icons";
import { shell } from "../util/shell";
import { fill, words } from "../util/words";
import { useWoken } from "../util/lazy";
import { useView } from "./context";
import { askDelete, DeleteAsk } from "./DeleteAsk";
import { Elided } from "./Elided";
import { IconButton } from "./IconButton";
import { Tag } from "./Tag";

// One of Claude's memories (<config>/projects/<folder>/memory, a project's),
// or an account's CLAUDE.md (type "account": your instructions for every
// chat on it, its own line under the account): it opens in the Markdown
// preview, the edit button opens its file; a memory can be deleted or
// hidden, CLAUDE.md not. An SSH host's opens only in a window connected to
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
  const account = m.type === "account";
  const ref = (edit?: boolean) => ({ type: "openMemory" as const, groupId: group.id, memory: m.key, ...(host ? { host } : {}), ...(edit ? { edit } : {}) });
  // (in a project: only the part of its folder below the project's)
  const folder = account ? "every folder" : project !== undefined ? folderIn(m.folder, project, m.folderShort) : m.folderShort || m.folder;
  const askKey = `memory|${host ?? ""}|${group.id}|${m.key}`; // (Delete?'s line)
  if (account && project === undefined) {
    // (an account's own line, under its folds: drawn as their headings are, ★ Starred plans, its ✎ on hover)
    const shared = /shared/.test(m.description ?? "");
    return (
      <div class={"recent instructions-line" + (elsewhere ? " unavailable" : "")} {...wake}>
        <button type="button" class="recent-toggle small" aria-disabled={elsewhere}
          title={"Instructions (CLAUDE.md)\nClaude reads these in every new chat on this account." + (shared ? "\nShared with your other accounts." : "") +
            (away ? `\n\n${fill(words(shell).memoryOnHost, hostLabel(host))}` : "\n\nClick to read them.")}
          onClick={() => !elsewhere && post(ref())}>
          <Icon name={memoryIcon(m.type)} />
          {shared ? "Instructions · shared" : "Instructions"}
        </button>
        {woken && !elsewhere ? (
          <div class="row-actions">
            <IconButton icon={I.edit} label="Edit instructions" title={`Edit instructions\nOpens CLAUDE.md ${edits}.`} onClick={() => post(ref(true))} />
          </div>
        ) : null}
      </div>
    );
  }
  return (
    <>
    <li class={"recent-item" + (elsewhere ? " unavailable" : "")} {...wake}>
      <Icon name={memoryIcon(m.type)} class="line-icon" />
      <button
        type="button"
        class="link recent-name"
        aria-disabled={elsewhere}
        title={
          `${m.name}\n` +
          (m.description ? `${m.description}\n` : "") +
          (m.type ? `\nKind: ${m.type}` : "") +
          (m.folder ? `\nFolder: ${host ? `${hostLabel(host)}:` : ""}${m.folder}${m.folderGone ? " (not there any more)" : ""}` : "") +
          (away ? `\n\n${fill(words(shell).memoryOnHost, hostLabel(host))}` : "\n\nClick to read it.")
        }
        onClick={() => !elsewhere && post(ref())}
      >
        {m.description || m.name}
      </button>
      {accountTag ? <Tag text={accountTag} /> : null}
      {folder ? (
        <Elided text={folder} class="recent-folder small muted" title={m.folderGone ? `${m.folder} (not there any more)` : m.folder} />
      ) : (
        <span class="recent-folder" title={m.folder || undefined} />
      )}
      <span class="star-mark" aria-hidden="true" />{/* (a starred chat's or plan's ★ stands here: its room, so the times line up) */}
      <span class="recent-ago small muted nowrap">{ago(view.now - m.updatedAt)}</span>
      {woken ? (
        <div class="row-actions">
          {elsewhere ? null : account ? (
            <IconButton
              icon={I.edit}
              label="Edit your instructions"
              title={`Edit your instructions\nIts CLAUDE.md ${edits}. Claude reads it in every new chat on this account.`}
              onClick={() => post(ref(true))}
            />
          ) : (
            <IconButton
              icon={I.edit}
              label="Edit this memory"
              title={`Edit this memory\nIts file ${edits}. What you change there is what Claude remembers; it reads it in new chats in that folder.`}
              onClick={() => post(ref(true))}
            />
          )}
          {account ? null : (
            <IconButton icon={I.delete} tone={T.delete} label="Delete this memory…" title={`Delete this memory…\n${deleteHint("memory")}`}
              onClick={() => askDelete(askKey, { kind: "memory", groupId: group.id, ...(host ? { host } : {}), id: m.key })} />
          )}
          {account ? null : (
            <IconButton icon={I.hide} label="Hide this memory" title={`Hide this memory\n${hideHint("memories", host)}`}
              onClick={() => post({ type: "hide", kind: "memories", groupId: group.id, ...(host ? { host } : {}), id: m.key })} />
          )}
        </div>
      ) : null}
    </li>
    {woken && !account ? <DeleteAsk itemKey={askKey} li /> : null}
    </>
  );
}
