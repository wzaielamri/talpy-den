import type { Tone } from "../../vendor/icons.mjs";
import { keptTitle } from "../../../core/src/shared/model";
import type { KeptChat, SharedInfo } from "../../../core/src/shared/types";
import { I, Icon, T, type IconName } from "../util/icons";

// Whether tests ran after a chat's last edit and how they went: its icon
// green or red (icons.mjs TONES), the tag itself plain (model.testsText)
export function TestsTag({ tests }: { tests: { text: string; title: string; ok: boolean | null } }) {
  return tests.ok === null ? <Tag text={tests.text} title={tests.title} />
    : <Tag icon={tests.ok ? I.done : I.failed} tone={tests.ok ? T.done : T.failed} text={tests.text} title={tests.title} />;
}

// Small outlined label next to a chat's name: its profile, "VS Code", …
// (icon: one before its text, as big as the buttons')
export function Tag(props: {
  text: string;
  icon?: IconName;
  tone?: Tone; // its icon colored, not the tag (icons.mjs TONES)
  title?: string;
  active?: boolean; // outlined in the accent color
  warning?: boolean; // outlined and written in the error color
  caution?: boolean; // outlined and written in the warning color (it's close to something: the context to its compaction)
  pressed?: boolean;
  onClick?: () => void;
}) {
  const cls = "tag" + (props.icon ? " with-icon" : "") + (props.active ? " active" : "") + (props.warning ? " warning" : "") + (props.caution ? " caution" : "");
  const words = props.icon && props.text ? <span class="tag-words">{props.text}</span> : props.text; // (its icon says it alone where Talpy Chat's header is short of room)
  if (props.onClick)
    return (
      <button type="button" class={cls + " clickable"} title={props.title} aria-pressed={props.pressed} onClick={props.onClick}>
        {props.icon ? <Icon name={props.icon} tone={props.tone} /> : null}
        {words}
      </button>
    );
  return (
    <span class={cls} title={props.title}>
      {props.icon ? <Icon name={props.icon} tone={props.tone} /> : null}
      {words}
    </span>
  );
}

// A shared chat's tag (a dashboard row's, Talpy Chat's header's): title, what sharedTagTitle says of it. onClick: its
// menu's Share or Move to Another Account…, where the menu offers it (share: a chat no Claude has open, which that
// list can also keep on one account); without it, why it can't move now (the menu's moveWhy), if it could later
export function SharedTag({ shared, title, share, why, onClick }: { shared: SharedInfo; title: string; share: boolean; why?: string | null; onClick?: () => void }) {
  const more = onClick ? (share ? "Click to move or share it." : "Click to move it to another account.")
    : why ? `Move to Another Account: ${why.charAt(0).toLowerCase()}${why.slice(1)}.` : "";
  return <Tag icon={I.share} text={shared.forkOf ? "Shared copy" : "Shared"} onClick={onClick} title={title + (more ? `\n${more}` : "")} />;
}

// A chat that keeps going after every usage limit (a row's, Talpy Chat's header's): a click switches it off
export function KeptTag({ kept, onOff }: { kept: KeptChat; onOff: () => void }) {
  return <Tag icon={I.keepGoing} text={"Keeps going" + (kept.error ? " (gave up)" : kept.note ? " (can't go on now)" : "")}
    active={!kept.error} warning={!!kept.error || !!kept.note} title={keptTitle(kept)} onClick={onOff} />;
}
