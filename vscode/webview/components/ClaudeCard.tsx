// Claude Code on the Agents page (AgentsPage.tsx), among the other agents: its version on the machine shown, a line
// per account (Sign In… or Sign Out…, and a menu with Make Default, its claude-NAME command, Hide or Show, Remove…), what
// its new chats start with (where it's installed) and Add Account… (Add Agent…'s window, on it). Everything it shows is the window's session's
// (accountsPage, to the page that asked: core/src/accounts.ts), and every button is an ask of the session's, which runs
// the quick pick's own flows (Sign Out… and Remove… ask first, in the core's modal message box). While an act runs (its
// line says Working…), every button is off; the list comes again once it's done.

import { useEffect, useState } from "preact/hooks";
import { CLAUDE_OPTIONS, type OptionKind } from "../../../core/src/shared/agentOptions";
import { hostWhere } from "../../../core/src/shared/model";
import type { AccountAct, AccountInfo, WebviewMessage } from "../../../core/src/shared/types";
import { accountLines, type AccountsTold, type CardContext, cardButtons, cardCommand, linkedNote } from "../util/accountsPage";
import { type AgentsTold, CHECKING, CLAUDE_NAME, WORKING } from "../util/agentsPage";
import { CODICONS } from "../util/dialogs";
import { AGENT_ICON, Icon } from "../util/icons";
import { shell } from "../util/shell";
import { createStore } from "../util/store";
import { words } from "../util/words";
import { OptionChips } from "./ChoiceMenu";
import { ContextMenu, type MenuEntry } from "./ContextMenu";
import { Tag } from "./Tag";

// What the session last told of each machine's accounts, by its id ("" this computer's)
export const accountsTold = createStore<Record<string, AccountsTold>>({});
export function gotAccountsPage(m: AccountsTold): void {
  accountsTold.set({ ...accountsTold.get(), [m.host ?? ""]: m });
}

// (above: the page's own problem line, which isn't said twice)
export function ClaudeCard({ host, told, claude, above, post, onAdd, onPick, onStar }: {
  host: string | null; told: AccountsTold | undefined; claude: AgentsTold["claude"] | undefined; above?: string; post: (m: WebviewMessage) => void; onAdd(): void;
  onPick(kind: OptionKind, value: string): void; onStar(model: string, on: boolean): void;
}) {
  const [acting, setActing] = useState<string | null>(null); // (the account an act was asked for)
  useEffect(() => {
    if (told && !told.busy) setActing(null);
  }, [told, host]);
  const accounts: AccountInfo[] = told?.accounts ?? [];
  const ctx: CardContext = { accounts, linked: !!told?.linked, canDefault: !!told?.canDefault, canCheck: told?.canCheck !== false, busy: !!told?.busy || acting !== null };
  const gone = !!told?.accounts && !told.canCheck;
  const note = told ? linkedNote(told) : "";
  return (
    <div class="agent-card" data-agent="claude-code" tabIndex={-1}>
      <div class="agent-card-title">
        <Icon name={AGENT_ICON} />
        <span class="agent-card-name">{CLAUDE_NAME}</span>
        <span class="agent-card-about">{told?.version}</span>
      </div>
      {told?.problem ? (told.problem === above ? null : <div class="agent-card-line error" role="alert">{told.problem}</div>)
        : !told?.accounts ? <div class="agent-card-line" aria-live="polite">{CHECKING}</div>
        : gone ? <div class="agent-card-line">Not installed {host ? hostWhere(host) : "on this computer"}</div>
        : accounts.length ? null : <div class="agent-card-line">Not signed in</div>}
      {accounts.map((a) => (
        <AccountLine key={a.key} account={a} ctx={ctx} working={acting === a.key} onAct={(act) => {
          setActing(a.key);
          post({ type: "accountsPage", act, host, key: a.key });
        }} />
      ))}
      {told?.failed ? <div class="agent-card-line error" role="alert">{told.failed}</div> : null}
      {note ? <div class="agent-card-line">{note}</div> : null}
      {claude && !gone ? <OptionChips id="agent-claude" name="Claude" entry={{ options: CLAUDE_OPTIONS, ...claude }} onPick={onPick} onStar={onStar} /> : null}
      {told?.accounts ? (
        <div class="setting-item-actions">
          <button type="button" class="btn secondary setting-item-action" disabled={ctx.busy} onClick={onAdd}>{gone ? "Set Up…" : accounts.length ? "Add Account…" : "Sign In…"}</button>
        </div>
      ) : null}
    </div>
  );
}

function AccountLine({ account: a, ctx, working, onAct }: { account: AccountInfo; ctx: CardContext; working: boolean; onAct(act: AccountAct): void }) {
  const [menu, setMenu] = useState<HTMLElement | null>(null);
  const lines = accountLines(a, shell);
  const buttons = cardButtons(a, ctx);
  const sign = buttons.find((b) => b.id === "login" || b.id === "logout")!;
  const command = cardCommand(a, ctx);
  const entry = (id: AccountAct): MenuEntry[] => buttons.filter((b) => b.id === id).map((b) => ({ id: b.id, label: b.label, disabled: !b.enabled, title: b.tip, run: () => onAct(b.id) }));
  return (
    <div class={"agent-account" + (a.hidden ? " hidden-account" : "")} data-account={a.key}>
      <div class="agent-account-words">
        <span class="agent-account-name">{lines.title}</span>
        {lines.tags.map((t) => <Tag key={t} text={t} title={words(shell).defaultTip} />)}
        <span class="agent-account-about">{lines.about}</span>
      </div>
      <button type="button" class="btn secondary small" disabled={!sign.enabled} title={sign.tip} onClick={() => onAct(sign.id)}>{sign.label}</button>
      <button type="button" class="icon-btn" title="More Actions..." aria-label={`More Actions... ${lines.title}`} aria-haspopup="menu" aria-expanded={!!menu}
        onClick={(e) => setMenu(menu ? null : e.currentTarget)}><Icon name={CODICONS.ellipsis} /></button>
      <span class="agent-account-detail" aria-live="polite">{working ? WORKING : lines.detail}</span>
      {menu ? (
        <ContextMenu label={lines.title} at={{ under: menu }} onClose={() => setMenu(null)} groups={[
          entry("default"),
          command ? [{ id: "command", label: command.label, checked: command.checked, disabled: !command.enabled, title: command.tip, run: () => onAct(command.act) }] : [],
          [...entry("hide"), ...entry("show"), ...entry("remove")],
        ].filter((g) => g.length)} />
      ) : null}
    </div>
  );
}
