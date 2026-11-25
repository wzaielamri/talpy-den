// A page nobody sees draws no caret (webview/util/unseen.ts, which main.tsx and chat/ChatView.tsx call as their host says
// whether the page is visible). A focused field's caret blinks, a frame drawn twice a second where nothing else moves
// (Chromium on X11 keeps a window's focus under the lock screen's keyboard grab), and a caret made transparent blinks
// all the same (Chromium repaints it: measured in the app's smoke test). While the page isn't visible the field with
// the focus is read-only, which has no caret; the focus stays where it is, and the field is as it was once the page is
// seen again. How Chromium draws it: the app's smoke test.

import assert from "node:assert/strict";
import { test } from "node:test";
import { FieldHold } from "../webview/util/unseen";

test("while the page isn't visible the focused field is read-only, and as it was once it's seen", () => {
  const reply = { readOnly: false };
  const hold = new FieldHold();
  hold.seen(reply, false);
  assert.equal(reply.readOnly, true, "unseen: no caret");
  hold.seen(reply, false); // (told again)
  hold.seen(reply, true);
  assert.equal(reply.readOnly, false, "seen: as it was");
  // a field read-only already stays so; nothing focused, or no field: nothing to do
  const fixed = { readOnly: true };
  hold.seen(fixed, false);
  hold.seen(fixed, true);
  assert.equal(fixed.readOnly, true);
  hold.seen(null, false);
  hold.seen({ tagName: "BUTTON" }, false);
  hold.seen(null, true);
  // the focus moved meanwhile: the field held is the one given back
  hold.seen(reply, false);
  hold.seen({ readOnly: false }, true);
  assert.equal(reply.readOnly, false);
});
