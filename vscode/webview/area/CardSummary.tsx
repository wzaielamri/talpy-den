// A chat area card's summary, under its row (chat/ChatView.tsx's card; release 4, the owner: the card's last lines "feel
// like just copied text"): the conversation's last exchange as Talpy Chat draws it, small, and what the chat does now.
// - Your last message: one line, small and muted, after the › of yours (its whole text its tooltip).
// - Claude's last reply: its Markdown rendered as in the chat (headings, lists, code, bold, links: util/markdown.tsx, no
//   Copy buttons), after Claude's dot, from its start, in the room the card has; more than fits fades out at the foot
//   (a mask, only while it's cut), so no line ends cut off unseen.
// - In the order they came: a message you sent after the reply (it's on that now) comes after it.
// - What it does now (cardNow.ts): at work, what on; waiting for you, what it asks; a finished turn that
//   ended with a question, the question (while the reply is cut: else its last line says it). Framed in its state's
//   colour, at the summary's foot, over the reply box.
// Cheap: the reply's Markdown is made once per reply (useMemo on its text), its cut measured once per change and on
// each resize of its room (a ResizeObserver: nothing runs while nothing changes); a card nobody sees gets no new
// conversation (the tile's channel holds it: area/tiles.ts), so it draws nothing.

import { useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import type { PaneChat, PaneItem } from "../../../core/src/shared/pane";
import { Markdown } from "../util/markdown";
import { cardNow, lastExchange } from "./cardNow";

const oneLine = (text: string) => text.replace(/\s+/g, " ").trim();

export function CardSummary({ items, chat }: { items: readonly PaneItem[]; chat: PaneChat | null }) {
  const { you, reply, youAfter } = useMemo(() => lastExchange(items), [items]);
  const text = reply?.text ?? "";
  const body = useMemo(() => (text ? <Markdown text={text} /> : null), [text]);
  const now = cardNow(chat, items, reply);
  // (cut: the reply is taller than its room; measured as it changes and as the room does)
  const box = useRef<HTMLDivElement>(null);
  const [cut, setCut] = useState(false);
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return undefined;
    const measure = () => setCut(el.scrollHeight > el.clientHeight + 1);
    measure();
    const watch = new ResizeObserver(measure);
    watch.observe(el);
    return () => watch.disconnect();
  }, [body]);
  if (!you && !reply && !now) return <div class="card-summary" />;
  const yours = you ? (
    <div class="card-you" title={you.text}>
      <span class="card-you-mark" aria-hidden="true">›</span>
      <span class="card-you-text">{oneLine(you.text ?? "")}</span>
    </div>
  ) : null;
  return (
    <div class="card-summary">
      {youAfter ? null : yours}
      {reply ? (
        <div class={"card-reply" + (cut ? " cut" : "")} ref={box}>
          <span class="card-reply-dot" aria-hidden="true" />
          <div class="card-reply-body">{body}</div>
        </div>
      ) : null}
      {youAfter ? yours : null}
      {now && (now.tone !== "asks" || cut) ? (
        <div class={`card-now ${now.tone}`} role="status">
          <span class="card-now-label">{now.label}</span>
          {now.text ? <span class="card-now-text" title={now.text}>{now.text}</span> : null}
        </div>
      ) : null}
    </div>
  );
}
