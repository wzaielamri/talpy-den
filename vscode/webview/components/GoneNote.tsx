// A chat area tile's chat that's gone (Task 21; spec, "A tile's chat: it is gone (deleted): the tile says so, with a
// Close button"): deleted while the area shows it (its view's note, full or card: chat/ChatView.tsx), or its machine
// off the list (the tile's body, its view closed: area/ChatArea.tsx). onClose: the tile's Close

import type { JSX } from "preact";
import { GONE_LINE } from "../../../core/src/shared/area";

export function GoneNote({ onClose }: { onClose?(): void }): JSX.Element {
  return (
    <div class="tile-gone" role="status">
      <span>{GONE_LINE}</span>
      {onClose ? <button type="button" class="btn secondary small" onClick={onClose}>Close</button> : null}
    </div>
  );
}
