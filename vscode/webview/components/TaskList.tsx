import { taskMark } from "../../../core/src/shared/model";

// A chat's tasks, one look wherever they show (a row's peek, PeekPanel.tsx; Talpy Chat's task strip, ChatView.tsx):
// ✓ done (muted, struck through), ▸ the one it's on (in the working colour), ○ to do; more: how many it leaves out
export function TaskList({ items, more = 0, class: cls }: { items: { subject: string; status: string }[]; more?: number; class: string }) {
  return (
    <ul class={cls} aria-label="Tasks">
      {items.map((t, i) => (
        <li key={i} class={`task task-${t.status}`}>
          <span class="task-mark" aria-hidden="true">
            {taskMark(t.status)}
          </span>
          <span class="task-subject" title={t.subject}>
            {t.subject}
          </span>
        </li>
      ))}
      {more > 0 ? <li class="task muted">+{more} more</li> : null}
    </ul>
  );
}
