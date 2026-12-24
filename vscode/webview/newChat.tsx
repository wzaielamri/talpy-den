// The page of VS Code's Talpy Chat view with no chat in it (src/newChatPage.ts): New Chat itself (NewChatDialog.tsx), drawn
// in place. Its form comes from the core as every page's New Chat does (util/dialogState.ts); till the first one, its title
// and an empty task are there at once. The form answered stays drawn till the next comes.

import { render } from "preact";
import { useLayoutEffect, useRef, useState } from "preact/hooks";
import type { DialogHostMessage } from "../../core/src/shared/dialogs";
import { NewChatDialog } from "./components/NewChatDialog";
import { type NewChatOpen, Shown } from "./util/dialogState";
import { onHostMessage } from "./util/hostMessages";
import { boxesFollowText } from "./util/textDirection";

const api = acquireVsCodeApi();

const first = (): NewChatOpen => ({
  d: { kind: "newChat", id: 0, form: { title: "New Chat", plan: false, task: "", machines: [], entries: [], entry: "", machine: "", fixed: false, place: "talpy", inPlace: true } },
  chosen: null, told: 0,
});

function NewChatPage() {
  const [, draw] = useState(0);
  const shown = useRef<Shown>();
  shown.current ??= new Shown({ post: (m) => api.postMessage(m), changed: () => draw((n) => n + 1), now: () => Date.now(), visible: () => true, holdFocus: () => null });
  const s = shown.current;
  const drawn = useRef<NewChatOpen>();
  drawn.current = s.newChat ?? drawn.current ?? first();
  useLayoutEffect(() => {
    const deaf = onHostMessage((message) => {
      const m = message as DialogHostMessage | null;
      if (m && typeof m === "object" && typeof m.type === "string" && m.type.startsWith("dialog")) s.told(m);
    });
    const onKey = (e: KeyboardEvent) => drawn.current?.keys?.(e);
    window.addEventListener("keydown", onKey, true);
    api.postMessage({ type: "ready" });
    return () => {
      deaf();
      window.removeEventListener("keydown", onKey, true);
    };
  }, []);
  return <NewChatDialog n={drawn.current} s={s} under={!s.newChat && drawn.current.d.id > 0} />;
}

boxesFollowText();
render(<NewChatPage />, document.body);
