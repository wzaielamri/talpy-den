// Your model servers on the Agents page (AgentsPage.tsx), each an agent of its own there: how many models it
// lists, whether its key is kept (never the key), what its new chats start with, Edit… (Add Agent…'s window, on it),
// Refresh Models and Remove… (the core asks first); then what's about all of them: OpenCode on the machine shown, which
// their chats run through, keys of servers no longer listed, and where the local servers answer. Their keys are looked up
// (the keyring may ask to be unlocked) and their models asked for as they come into view, once each time the page is
// shown, never as the page is only opened.

import { useEffect, useRef, useState } from "preact/hooks";
import type { LocalAddresses, OpenCodeThere, WebviewMessage } from "../../../core/src/shared/types";
import {
  type AgentsAsk, type AgentsTold, canInstallOpenCode, canUpdateOpenCode, CHECKING, DELETE_KEYS, INSTALL_OPENCODE, INSTALLING, keptNote, LOCAL_NAMES, LOCAL_TITLE, localEdited, localNote,
  NO_KEYRING, OPENCODE_NOTE, OPENCODE_TITLE, openCodeLine, orphanNote, serverLines, SERVERS_TITLE, type ServersTold, UPDATE_OPENCODE,
} from "../util/agentsPage";
import { withEscapes } from "../util/escapes";
import { AGENT_ICON, Icon } from "../util/icons";
import { createStore } from "../util/store";
import { useReadAgain } from "../util/stores";
import { OptionChips } from "./ChoiceMenu";

export const serversTold = createStore<ServersTold | null>(null);
export function gotAgentServers(m: ServersTold): void {
  serversTold.set(m);
}

// (OpenCode on the machine shown: as last found there, still checked there)
export interface OpenCodeShown { host: string | null; there: OpenCodeThere | undefined; checking: boolean }

export function ModelServers({ shown, names, told, post, fileBroken, openCode, onEdit }: {
  shown: { at: number } | null; names: AgentsTold["servers"]; told: ServersTold | null; post: (m: WebviewMessage) => void; fileBroken: boolean; openCode: OpenCodeShown; onEdit(id: string): void;
}) {
  const box = useRef<HTMLDivElement>(null);
  const asked = useRef<number | null>(null);
  useEffect(() => {
    const el = box.current;
    if (!shown || !el || asked.current === shown.at) return undefined;
    const seen = new IntersectionObserver((entries) => {
      if (!entries.some((e) => e.isIntersecting)) return;
      seen.disconnect();
      asked.current = shown.at;
      post({ type: "agentServers", act: "load" });
    });
    seen.observe(el);
    return () => seen.disconnect();
  }, [shown]);
  const [local, setLocal] = useState<LocalAddresses | null>(null);
  const busy = !!told?.busy || fileBroken; // (an edit writes the setting: off while the file can't be read)
  const checking = !told || told.checking;
  // (what you typed goes once it's saved: its own Save, not another act on your servers that ends meanwhile)
  const saving = useRef<"asked" | "busy" | null>(null);
  // (as the agents; a save under way then may not have been one: what you typed stays, to save again)
  useReadAgain(!!shown, () => {
    saving.current = null;
    if (asked.current === shown?.at) post({ type: "agentServers", act: "load" });
  });
  useEffect(() => {
    if (busy) return void (saving.current &&= "busy");
    if (saving.current !== "busy") return;
    saving.current = null;
    if (!told?.said) setLocal(null);
  }, [busy]);
  const edited = local && localEdited(local, told?.addresses);
  const addresses = edited ?? told?.addresses ?? null;
  const choose = (ask: Partial<AgentsAsk>) => post({ type: "agentsPage", host: openCode.host, ...ask } as AgentsAsk);
  const kept = keptNote(told?.kept ?? 0);
  return (
    <div ref={box}>
      {names.map(({ key, name }) => {
        const s = told?.servers.find((x) => x.agent === key);
        const lines = s ? serverLines(s, checking) : null;
        return (
          <div key={key} class="agent-card" data-agent={key} tabIndex={-1}>
            <div class="agent-card-title">
              <Icon name={AGENT_ICON} />
              <span class="agent-card-name">{name}</span>
              <span class="agent-card-about">{lines?.about ?? CHECKING}</span>
            </div>
            {lines ? <div class="agent-card-line" title={s!.url}>{lines.state}</div> : null}
            {lines?.problem ? <div class="agent-card-line error" role="alert">{lines.problem}</div> : null}
            {lines?.note ? <div class="agent-card-line">{lines.note}</div> : null}
            {s?.options && s.starts && s.options.models.length ? (
              <OptionChips id={`agent-${key}`} name={name} entry={{ options: s.options, starts: s.starts, starred: s.starred ?? [], recent: s.recent }}
                onPick={(kind, value) => choose({ act: "startsWith", key, kind, value })} onStar={(model, on) => choose({ act: "star", key, model, on })} />
            ) : null}
            <div class="setting-item-actions">
              <button type="button" class="btn secondary setting-item-action" disabled={busy || !s} onClick={() => onEdit(s!.id)}>Edit…</button>
              <button type="button" class="btn secondary setting-item-action" disabled={busy || checking} onClick={() => post({ type: "agentServers", act: "refresh" })}>Refresh Models</button>
              <button type="button" class="btn secondary setting-item-action" disabled={busy || !s} title="Asks first, then takes it off the list and deletes any key it has from the keyring."
                onClick={() => post({ type: "agentServers", act: "remove", id: s!.id })}>Remove…</button>
            </div>
          </div>
        );
      })}
      {told?.said ? <div class="agent-card-line outside" aria-live="polite">{told.said}</div> : null}
      {told && !told.keyring && names.length ? <div class="agent-card-line outside error" role="alert">{NO_KEYRING}</div> : null}
      {kept ? <div class="agent-card-line outside">{kept}</div> : null}
      {!fileBroken && told?.orphans ? (
        <div class="agent-card-line outside">
          {orphanNote(told.orphans)} <button type="button" class="btn secondary small" disabled={checking || busy} title={DELETE_KEYS.tip} onClick={() => post({ type: "agentServers", act: "sweep" })}>{DELETE_KEYS.text}</button>
        </div>
      ) : null}
      {names.length ? <OpenCodeRow shown={openCode} post={post} /> : null}
      <div class="setting-item agents-local" data-key="agents.localModels">
        <div class="setting-item-title">
          <span class="setting-item-category">{SERVERS_TITLE}: </span>
          <span class="setting-item-label">{LOCAL_TITLE}</span>
        </div>
        <div class="setting-item-description">Where Talpy Den looks for models on this computer: goose can use Ollama's, and Add Agent… offers each one found as a model server.</div>
        <div class="setting-item-said">{localNote(told?.local ?? [], checking)}</div>
        {addresses ? (
          <div class="agents-server-fields">
            {(["ollama", "lmstudio", "llamacpp"] as const).map((k) => (
              <label key={k} class="agents-local-field">
                <span>{LOCAL_NAMES[k]}</span>
                <input type="text" class="setting-text-input" value={addresses[k]} spellcheck={false} maxLength={2048} disabled={busy}
                  onInput={(e) => setLocal({ ...addresses, [k]: e.currentTarget.value })} />
              </label>
            ))}
          </div>
        ) : null}
        {edited ? (
          <div class="setting-item-actions">
            <button type="button" class="btn secondary setting-item-action" disabled={busy} onClick={() => {
              saving.current = "asked";
              post({ type: "agentServers", act: "local", local: edited });
            }}>Save</button>
          </div>
        ) : null}
      </div>
    </div>
  );
}

// OpenCode on the machine shown: yours, Talpy Den's copy, or Install Talpy Den's Copy… where there's neither, or yours is of a
// version a chat's start there found can't run your model servers' chats (asked first, by the core; off while the
// machine is checked again, there all the same, so the page doesn't move); Installing… while it runs there, then what
// it came to. Update Talpy Den's Copy… where the copy they use is older than the one installed now
function OpenCodeRow({ shown, post }: { shown: OpenCodeShown; post: (m: WebviewMessage) => void }) {
  const o = shown.there;
  const line = openCodeLine(o, shown.host, shown.checking);
  return (
    <div class="setting-item agents-opencode" data-key="agents.opencode">
      <div class="setting-item-title">
        <span class="setting-item-category">{SERVERS_TITLE}: </span>
        <span class="setting-item-label">{OPENCODE_TITLE}</span>
      </div>
      <div class="setting-item-description">{OPENCODE_NOTE}</div>
      <div class="setting-item-said">{line.text}</div>
      {line.path ? <div class="agents-where code agents-path" title={line.path}>{withEscapes(line.path)}</div> : null}
      <OpenCodeInstall shown={shown} post={post} update />
    </div>
  );
}

// Its button and what the install says (the Add Agent window's too, there no update)
export function OpenCodeInstall({ shown, post, update = false }: { shown: OpenCodeShown; post: (m: WebviewMessage) => void; update?: boolean }) {
  const o = shown.there;
  const button = canInstallOpenCode(o) ? INSTALL_OPENCODE : update && canUpdateOpenCode(o) ? UPDATE_OPENCODE : null;
  return (
    <>
      {button ? (
        <div class="setting-item-actions">
          <button type="button" class="btn secondary setting-item-action" disabled={o!.installing || shown.checking} title={button.tip}
            onClick={() => post({ type: "agentsPage", act: "installOpenCode", host: shown.host })}>{button.text}</button>
        </div>
      ) : null}
      {o?.installing ? <div class="setting-item-said" aria-live="polite">{INSTALLING}</div> : null}
      {o?.said && !o.installing ? <div class="setting-item-validation-message" role="alert">{o.said}</div> : null}
    </>
  );
}
