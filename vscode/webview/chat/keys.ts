// Whose a key is in a Talpy Chat view (ChatView.tsx). The reply box is one of several you type in: a prompt's note, a
// question's own words, the commit message, side questions, a subagent's chat, the find bar. The keys that send or clear
// what's in the reply box (Ctrl+Enter, Alt+Enter, Ctrl+Shift+Enter, Ctrl+L) reach the view from anywhere in it: VS Code
// binds them for the whole tab, the app for the window.

import { POPUPS } from "./scope";

// What the reply box's keys aren't for while the keyboard is in it: another text field, what the chat asks, a panel, a
// menu. (Not a pick list of the chat's own options, nor the header's buttons: the keys go to the reply box from there)
const OTHERS = `input:not([type=checkbox], [type=radio]), textarea, [contenteditable=true], .ask-box, .pane-side, .pane-bookmarks, ${POPUPS}`;

export function elsewhere(at: EventTarget | null, reply: Element | null): boolean {
  const el = at as Element | null;
  return !!el && el !== reply && typeof el.closest === "function" && !!el.closest(OTHERS);
}

// Whether the keyboard is in something beside or over the conversation, whose Enter and Esc aren't an answer to what the
// chat asks (its prompt, elsewhere on the screen)
export const asideOf = (at: EventTarget | null): boolean => {
  const el = at as Element | null;
  return typeof el?.closest === "function" && !!el.closest(`.pane-side, .pane-bookmarks, .pane-find, ${POPUPS}`);
};

// Enter as a box of its own sends: alone, or with Ctrl (Cmd on a Mac), which is the reply box's Send now anywhere else.
// Taken here, it goes no further: neither VS Code's command nor the app's runs, which would send the reply box's draft
export function ownEnter(e: KeyboardEvent): boolean {
  if (e.key !== "Enter" || e.isComposing || e.shiftKey || e.altKey) return false;
  e.preventDefault();
  e.stopPropagation();
  return true;
}
