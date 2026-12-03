// A conversation's items as they come again (core/src/chatPanes.ts: the chat read again at each of its steps, every
// item in each message a new object, as postMessage copies it): each item with the same content as the one shown under
// its key stays the object shown, so its row (chat/ItemRow.tsx) sees it's the same and draws nothing, and what's worked
// out once per item (its folds) holds. A working chat's new step draws its own row, not the whole conversation.

import type { PaneItem } from "../../../core/src/shared/pane";

// next, with each item equal to prev's of the same key (every field the same) replaced by prev's object. Always a new
// list, as a message's was: the view reads the conversation again as it did (where you read, the list's end)
export function reuseItems(prev: readonly PaneItem[], next: readonly PaneItem[]): PaneItem[] {
  if (!prev.length) return [...next];
  const was = new Map<string, PaneItem>();
  for (const it of prev) was.set(String(it.key), it);
  return next.map((it) => {
    const old = was.get(String(it.key));
    return old !== undefined && same(old, it) ? old : it;
  });
}

// (the same value: JSON's kinds, as a message brings them; a field more or less is a change)
function same(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== "object" || typeof b !== "object" || a === null || b === null) return false;
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) if (!same(a[i], b[i])) return false;
    return true;
  }
  const x = a as Record<string, unknown>, y = b as Record<string, unknown>;
  const keys = Object.keys(x);
  if (keys.length !== Object.keys(y).length) return false;
  for (const k of keys) if (!Object.prototype.hasOwnProperty.call(y, k) || !same(x[k], y[k])) return false;
  return true;
}
