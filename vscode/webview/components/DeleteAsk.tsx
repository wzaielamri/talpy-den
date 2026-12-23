// Under a chat's, a plan's or a memory's line once its Delete… button is
// clicked (askDelete): what goes to the Trash and on which accounts (the
// backend's --describe), with Delete and Cancel; or why it can't be deleted
// (open in a chat, gone, the account's CLAUDE.md). As Plasma's DeleteAsk.qml
// and every other question: the question in orange, its buttons beside it.
// Cancel, Esc or a click anywhere else lets it be, and Cancel has the
// keyboard, so Enter never deletes it.

import type { DeleteTarget } from "../../../core/src/shared/types";
import { post } from "../env";
import { useAsk } from "../util/ask";
import { I, Icon, T } from "../util/icons";
import { deleteAsk } from "../util/stores";
import { useStore } from "../util/store";

// (its line's Delete… button's askFor: not the Move… button's of the same line)
export const deleteAskFor = (key: string): string => `delete ${key}`;

// The line's Delete… button: the question under it (again: the question goes)
export function askDelete(key: string, what: DeleteTarget): void {
  if (deleteAsk.get()?.key === key) {
    deleteAsk.set(null);
    return;
  }
  deleteAsk.set({ key, what, busy: true, question: "", message: "" });
  post({ type: "deleteDescribe", key, ...what });
}

// (the extension's answer, for the line that asked it if it still does)
export function gotDeleteAsk(key: string, ok: boolean, question: string, message: string): void {
  const a = deleteAsk.get();
  if (!a || a.key !== key || !a.busy) return; // (cancelled, or another one asked meanwhile)
  deleteAsk.set({ ...a, busy: false, question: ok ? question : "", message: ok ? "" : message || "It can't be deleted." });
}

// li: in a list of lines (a recent chat's, a plan's, a memory's), a line of its own under it
const close = () => deleteAsk.set(null);

export function DeleteAsk({ itemKey, li }: { itemKey: string; li?: boolean }) {
  const a = useStore(deleteAsk);
  const open = !!a && a.key === itemKey;
  const no = useAsk(deleteAskFor(itemKey), open, open && !a.busy, close);
  if (!open) return null;
  const body = a.busy ? (
    <div class="delete-ask small muted" role="status" data-ask-for={deleteAskFor(itemKey)}>Looking at what it would delete…</div>
  ) : a.question ? (
    <div class="confirm delete-ask" data-ask-for={deleteAskFor(itemKey)}>
      <span role="alert">{a.question}</span>
      <button type="button" class="btn secondary small" onClick={() => { close(); post({ type: "delete", ...a.what }); }}>
        <Icon name={I.delete} tone={T.delete} />Delete
      </button>
      <button type="button" class="btn secondary small" ref={no} onClick={close}>Cancel</button>
    </div>
  ) : (
    <div class="delete-ask delete-ask-no" data-ask-for={deleteAskFor(itemKey)}>
      <span class="error" role="alert">{a.message}</span>
      <button type="button" class="btn secondary small" ref={no} onClick={close}>OK</button>
    </div>
  );
  return li ? <li class="delete-ask-item">{body}</li> : body;
}
