// The stored chats, under the app's Old chats setting (SettingsPage.tsx) and in VS Code's Old Chats tab: how many chats
// each agent has on a machine and their size, what each limit would delete there, and Delete Old Chats…, which deletes
// by the limit picked at once, whatever the setting (the core asks first: core/src/oldChats.ts); a choice made for Claude's
// chats alone says so, with Apply to Every Agent…. A machine is read as this comes into view, once each time the page is
// shown, and after a delete; never on a timer.

import { useEffect, useRef, useState } from "preact/hooks";
import { backText, chatsText, choiceText, cleanupText, daysText, keepsNotes, overridesNote, rowName, rowsShown, runText, sentence, sizeText, totalOf } from "../../../core/src/shared/oldChats";
import { clockText, dateText, hostLabel } from "../../../core/src/shared/model";
import type { HostMessage, WebviewMessage } from "../../../core/src/shared/types";
import { ON_LABEL, THIS_COMPUTER } from "../util/agentsPage";
import { createStore, useStore } from "../util/store";
import { hostVisible } from "../util/stores";

type Told = Extract<HostMessage, { type: "storedChats" }>;

// What the session last told of each machine, by its id ("" this computer)
export const storedTold = createStore<Record<string, Told>>({});
export function gotStoredChats(m: Told): void {
  storedTold.set({ ...storedTold.get(), [m.host ?? ""]: m });
}

const whenText = (ms: number) => `${dateText(ms)} ${clockText(ms)}`;

export function StoredChats({ shown, post, disabled = false }: { shown: { at: number } | null; post: (m: WebviewMessage) => void; disabled?: boolean }) {
  const told = useStore(storedTold);
  const [host, setHost] = useState<string | null>(null);
  const [days, setDays] = useState(90);
  const section = useRef<HTMLDivElement>(null);
  const picked = useRef(host);
  picked.current = host;
  const now = told[host ?? ""];
  const on = (now ?? Object.values(told).at(-1))?.on ?? [THIS_COMPUTER];
  const load = (h: string | null) => post({ type: "storedChats", act: "load", host: h });

  useEffect(() => {
    const el = section.current;
    if (!shown || !el) return undefined;
    const seen = new IntersectionObserver((entries) => {
      if (!entries.some((e) => e.isIntersecting)) return;
      seen.disconnect();
      load(picked.current);
    });
    seen.observe(el);
    return () => seen.disconnect();
  }, [shown]);

  const pick = (h: string | null) => {
    setHost(h);
    load(h);
  };
  const rows = now?.rows ? rowsShown(now.rows) : null;
  const total = totalOf(rows ?? []);
  const limits = now?.unused ?? [];
  const limit = limits.find((u) => u.days === days) ?? limits[0];
  const deletes = limit ? cleanupText(limit) : "";
  const notes = [...keepsNotes(rows ?? []), backText(limit), runText(now?.run, whenText, now?.others, host ? hostLabel(host) : undefined), overridesNote(now?.run?.overrides)].filter((x) => x);
  return (
    <div ref={section} class="stored-chats" data-key="storedChats">
      <div class="stored-head">
        <h3 class="stored-title">Stored chats</h3>
        {on.length > 1 ? (
          <label class="stored-on"><span>{ON_LABEL}</span>
            <select class="setting-select" value={host ?? ""} disabled={disabled} onChange={(e) => pick(e.currentTarget.value || null)}>
              {on.map((o) => <option key={o.host ?? ""} value={o.host ?? ""}>{o.label}</option>)}
            </select>
          </label>
        ) : null}
      </div>
      {now?.claudeOnly ? (
        <div class="stored-free stored-apply">
          <span>This choice applies to Claude's chats only.</span>
          <button type="button" class="btn secondary setting-item-action" disabled={disabled || now.busy || now.reading}
            onClick={() => post({ type: "storedChats", act: "apply", host: null })}>Apply to Every Agent…</button>
        </div>
      ) : null}
      {now?.problem ? <div class="agent-card-line error" role="alert">{now.problem}</div> : null}
      {rows ? (
        <table class="stored-table" aria-busy={now!.reading}>
          <thead><tr><th scope="col">Agent</th><th scope="col">Chats</th><th scope="col">Size</th></tr></thead>
          <tbody>
            {rows.map((r) => (
              <tr key={`${r.agent}|${r.account ?? ""}`}>
                <th scope="row">{rowName(r, rows)}{r.hidden ? <span class="stored-hidden">Hidden</span> : null}</th>
                {r.unread ? <td colSpan={2} class="stored-unread">Can't be read</td> : [<td key="n">{r.chats.toLocaleString("en-US")}</td>, <td key="s">{sizeText(r.bytes)}</td>]}
              </tr>
            ))}
            {rows.length ? null : <tr><td colSpan={3} class="stored-none">No chats are stored here.</td></tr>}
          </tbody>
          {rows.length > 1 ? <tfoot><tr><th scope="row">Total</th><td>{total.chats.toLocaleString("en-US")}</td><td>{sizeText(total.bytes)}</td></tr></tfoot> : null}
        </table>
      ) : now?.problem ? null : <div class="agent-card-line" aria-live="polite">Reading the stored chats…</div>}
      {rows && limit ? (
        <div class="stored-free">
          <label class="stored-limit"><span>Not used for</span>
            <select class="setting-select" value={String(limit.days)} disabled={disabled} onChange={(e) => setDays(Number(e.currentTarget.value))}>
              {limits.map((u) => <option key={u.days} value={String(u.days)}>{daysText(u.days)}</option>)}
            </select>
          </label>
          <button type="button" class="btn secondary setting-item-action" disabled={disabled || now!.busy || now!.reading || !deletes}
            onClick={() => post({ type: "storedChats", act: "delete", host, days: limit.days })}>{now!.busy ? "Deleting…" : "Delete Old Chats…"}</button>
          <div class="stored-deletes" aria-live="polite">{sentence(deletes) || "No chats to delete."}</div>
        </div>
      ) : null}
      {notes.map((n) => <div key={n} class="setting-item-note">{n}</div>)}
    </div>
  );
}

// VS Code's Old Chats tab: the setting as it is, with a way to change it, and the stored chats
export function OldChatsTab({ post }: { post: (m: WebviewMessage) => void }) {
  const told = useStore(storedTold);
  const visible = useStore(hostVisible);
  const [shown, setShown] = useState({ at: 1 });
  const was = useRef(visible);
  useEffect(() => {
    if (visible && !was.current) setShown((s) => ({ at: s.at + 1 }));
    was.current = visible;
  }, [visible]);
  const last = Object.values(told).at(-1);
  return (
    <main class="settings-page agents-tab old-chats-tab">
      <h2 class="settings-group-title">Old Chats</h2>
      <div class="setting-item">
        {last ? <div class="setting-item-description">{choiceText(last.choice, last.days)}</div> : null}
        <div class="setting-item-actions">
          <button type="button" class="btn secondary setting-item-action" onClick={() => post({ type: "openSettings", key: "oldChats" })}>Change the Old Chats Setting</button>
        </div>
        <StoredChats shown={shown} post={post} />
      </div>
    </main>
  );
}
