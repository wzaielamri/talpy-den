// A chat area tile's chat that's gone (Task 21; spec, "A tile's chat: it is gone (deleted): the tile says so, with a
// Close button"): deleted while the area shows it (its view's note, full or card: chat/ChatView.tsx), or its machine
// off the list (the tile's body, its view closed: area/ChatArea.tsx). onClose: the tile's Close

import type { JSX } from "preact";
import { useEffect } from "preact/hooks";
import { GONE_LINE } from "../../../core/src/shared/area";
import { ariaStatus } from "../util/aria";

// (said through VS Code's polite status region as it shows, not by a region inserted with its text: util/aria.ts)
export function GoneNote({ onClose }: { onClose?(): void }): JSX.Element {
  useEffect(() => ariaStatus(GONE_LINE), []);
  return (
    <div class="tile-gone">
      <span>{GONE_LINE}</span>
      {onClose ? <button type="button" class="btn secondary small" onClick={onClose}>Close</button> : null}
    </div>
  );
}
