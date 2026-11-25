// A page nobody sees draws no caret. A focused field's caret blinks, a frame drawn twice a second where nothing else
// moves (Chromium on X11 keeps a window's focus under the lock screen's keyboard grab), and a caret made transparent
// blinks all the same (Chromium repaints it). So while the page's host says it isn't visible (main.tsx,
// chat/ChatView.tsx), the field with the focus is read-only, which has no caret; the focus stays where it is, and the
// field is as it was once the page is seen again (one read-only already stays so). Pure: the page hands its focused
// element.

import { createContext } from "preact";

// Whether anyone sees a Talpy Chat view (its shown: its tab in front, its tile in sight; Task 22), for what in it would
// move: a tool call's blinking dot (BlinkDot) holds still and asks for no beat while nobody does, as its working Talpy
// does. ChatView provides it, from what its host says, as it holds its focused field with FieldHold below
export const ViewSeen = createContext(true);

type Field = { readOnly: boolean };

const isField = (e: unknown): e is Field => !!e && typeof (e as { readOnly?: unknown }).readOnly === "boolean";

export class FieldHold {
  private held: Field | undefined; // (made read-only here)

  // active: the page's focused element (document.activeElement)
  seen(active: unknown, seen: boolean): void {
    if (seen) {
      if (this.held) this.held.readOnly = false;
      this.held = undefined;
      return;
    }
    if (this.held || !isField(active) || active.readOnly) return;
    active.readOnly = true;
    this.held = active;
  }
}
