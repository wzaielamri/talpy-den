import { useState } from "preact/hooks";
import { duration, hostLabel, keptChat, machineStatus, onAccount, onItsRow, queuedFor, queuedWhat, startText } from "../../../core/src/shared/model";
import type { Group, QueuedTask } from "../../../core/src/shared/types";
import { post } from "../env";
import { Icon, I, T } from "../util/icons";
import { useWoken } from "../util/lazy";
import { useView } from "./context";
import { IconButton } from "./IconButton";

// Tasks waiting for this account's usage limit to reset (the queue is
// this computer's, an SSH host's tasks included): when each starts, or why
// it didn't; start one now, or cancel it. Not a chat's go-on its row shows
// already (Goes on at …, which cancels it: onItsRow)
// failedFirst: those that didn't start first (under This computer while it's hidden: ThisComputer.tsx), as they wait for you
export function QueuedTasks({ group, failedFirst = false }: { group: Group; failedFirst?: boolean }) {
  const view = useView();
  const [asking, setAsking] = useState(""); // the task whose Cancel it asks first
  const listed = queuedFor(view.status, group).filter((t) => !onItsRow(t, group, view.status));
  const tasks = failedFirst ? [...listed.filter((t) => t.error), ...listed.filter((t) => !t.error)] : listed;
  if (!tasks.length) return null;
  return (
    <ul class="queued">
      {tasks.map((t) => (
        <QueuedLine key={t.id} task={t} asking={asking === t.id} ask={(on) => setAsking(on ? t.id : "")} />
      ))}
    </ul>
  );
}

// One queued task, a line as a recent chat's: its mark, what it is, and at its
// end its folder and when it starts; Start now and Cancel show on hover (or
// Tab, or a finger's hold), over that end. A failed one says why under it, a
// chat's go-on that waits for the chat's background commands until when.
function QueuedLine({ task: t, asking, ask }: { task: QueuedTask; asking: boolean; ask: (on: boolean) => void }) {
  const view = useView();
  const [woken, wake] = useWoken(); // (its buttons: made the first time they show)
  const what = queuedWhat(t, machineStatus(view, t.host));
  // (what you wrote for it is asked about first: it's gone with it; a kept chat's go-on stops it keeping going)
  const wrote = !t.chat || !!t.afterTurn;
  const kept = !!t.chat && !t.afterTurn && keptChat(view.status, t.chat, t.host) !== null;
  const folder = (t.host ? `${hostLabel(t.host)}:` : "") + (t.folder || "~");
  const on = onAccount(t.account, machineStatus(view, t.host));
  const how = t.waits && !t.error
    ? `${t.waits}.`
    : t.chat
    ? `The chat goes on in the background in ${folder}${on}, at ${startText(t.startAt, view.now)}, telling Claude that the limit has reset. A Claude that still has it open (in a terminal, or in the background) quits first; if it went on before then, nothing happens.`
    : t.scheduled
      ? `Starts in the background in ${folder}${on}, at ${startText(t.startAt, view.now)}: the time you picked.`
      : `Waits for the usage limit, then starts in the background in ${folder}${on}, at ${startText(t.startAt, view.now)}.`;
  // (its folder only with when it starts, as Plasma's)
  const when = t.error
    ? "didn't start"
    : t.waits
      ? "waits"
      : t.due || t.startAt <= view.now
      ? "starting…"
      : t.startAt - view.now > 12 * 3600_000
        ? `${t.folderShort || "~"} · starts ${startText(t.startAt, view.now)}`
        : `${t.folderShort || "~"} · starts in ${duration(t.startAt - view.now)}`;
  return (
    <li class={"queued-item" + (t.error ? " failed" : "")}>
      <div class="recent-item queued-line" {...wake}>
        <Icon name={t.error ? I.warning : I.goOnAt} class="queued-mark" />
        <span class="queued-what" tabIndex={0} title={`${what}\n\n${how}`}>
          {what.split("\n")[0]}
        </span>
        <span class="queued-when small nowrap" title={t.error || undefined}>
          {when}
        </span>
        {woken || asking ? (
          <div class={"row-actions" + (asking ? " shown" : "")}>
            <IconButton
              icon={I.startNow}
              label="Start it now"
              title={
                t.scheduled
                  ? "Start it now\nIn the background, without waiting for its time."
                  : t.waits
                    ? "Start it now\nEnds the commands it waits for at once and goes on in the background."
                    : "Start it now\nIn the background, without waiting for the limit to reset. While the limit lasts, Claude stops again at once."
                    + (t.chat ? " Commands it still runs in the background are ended first." : "")
              }
              onClick={() => post({ type: "startQueued", id: t.id, now: true })}
            />
            <IconButton icon={I.cancel} tone={T.cancel} label="Cancel it"
              title={"Cancel it\nIt doesn't start." + (kept ? " It stops keeping going after usage limits too." : "")
                + (wrote ? " It asks first: what you wrote for it is gone with it." : "")}
              onClick={() => (wrote ? ask(!asking) : post({ type: "unqueue", id: t.id }))} />
          </div>
        ) : null}
      </div>
      {t.error ? <div class="queued-error small">{t.error}</div> : null}
      {/* (a chat's go-on that waits for its background commands: until when, then it ends them) */}
      {!t.error && t.waits ? <div class="queued-note small">{t.waits}</div> : null}
      {asking ? (
        <div class="confirm queued-ask">
          <span>{t.afterTurn ? `Cancel your message to “${t.name || "the chat"}”? It isn't sent, and its text is gone.`
            : "Cancel this task? It doesn't start, and what you wrote for it is gone."}</span>
          <button type="button" class="btn secondary small" onClick={() => { ask(false); post({ type: "unqueue", id: t.id }); }}><Icon name={I.cancel} tone={T.cancel} />Cancel it</button>
          <button type="button" class="btn secondary small" onClick={() => ask(false)}>Keep it</button>
        </div>
      ) : null}
    </li>
  );
}
