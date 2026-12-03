// The app's settings page's Accounts section, last on the page (SettingsPage.tsx), as the Plasma widget's Accounts page:
// - its first row: whose accounts ("Accounts on this computer", or on an SSH host or container the view shows, picked
//   with its On drop-down when there are hosts), what an account is, the core's problem (a list that failed) or
//   Looking… till the list comes, and the widget's note when plain claude runs on another account than the default;
// - a row per account, as a setting's: its name with its Default tag, which Claude runs on it and its folder; its login
//   (its chats, hidden); Make Default, Log in… or Log out…, Hide or Show, Remove… (secondary buttons, as the rows the
//   core fills in); its claude-NAME command's checkbox, its value the core's;
// - Add an account: its name (its problem as it's typed), whose settings it shares, its command, and Add and Log In….
// Everything it shows is the window's session's (accountsPage, to the page that asked: core/src/accounts.ts), and
// every button is an ask of the session's, which runs the quick pick's own flows (Log out… and Remove… ask first, in
// the core's modal message box). It asks for the list as it comes into view (once each time the page is shown), as a
// machine is picked, and as the window gets the focus back with it in view (a login done in the browser and the
// terminal): never on a timer. While an act runs (its row says Working…), every button is off; the list comes again
// once it's done. It looks as the settings page's rows do (their row, button and checkbox styles).

import { useEffect, useRef, useState } from "preact/hooks";
import type { AccountAct, AccountInfo, WebviewMessage } from "../../../core/src/shared/types";
import {
  ACCOUNTS_SECTION, ADD_BUTTON, ADD_COMMAND_NOTE, ADD_NAME_NOTE, addCommandLabel, addNote, canAdd, type AccountsTold, type CardContext, cardButtons, cardCommand, cardLines,
  linkedNote, LOOKING, machineNote, machines, machineTitle, nameLine, ON_LABEL, shareChoices, shareNote, sharePicked, WORKING,
} from "../util/accountsPage";
import { CODICONS } from "../util/dialogs";
import { Icon } from "../util/icons";
import { shell } from "../util/shell";
import { createStore, useStore } from "../util/store";
import { words } from "../util/words";
import { Tag } from "./Tag";

// What the session last told of each machine's accounts, by its id ("" this computer's)
export const accountsTold = createStore<Record<string, AccountsTold>>({});
export function gotAccountsPage(m: AccountsTold): void {
  accountsTold.set({ ...accountsTold.get(), [m.host ?? ""]: m });
}

const TICK = CODICONS.check;

// (in view now: its box crosses the window's)
const inView = (el: Element | null) => {
  const box = el?.getBoundingClientRect();
  return !!box && box.height > 0 && box.bottom > 0 && box.top < innerHeight;
};

// shown: the settings page shown (a new at each time); post: to the window's session; hidden: a search leaves it out
// (kept, so the machine picked and the Add form stay; nothing is asked while it's hidden, never in view)
export function AccountsPage({ shown, post, hidden = false }: { shown: { at: number } | null; post: (m: WebviewMessage) => void; hidden?: boolean }) {
  const told = useStore(accountsTold);
  const [host, setHost] = useState<string | null>(null);
  const [acting, setActing] = useState<string | null>(null); // (the account an act was asked for, "add": the Add form's)
  const [name, setName] = useState("");
  const [share, setShare] = useState<string | null>(null);
  const [command, setCommand] = useState(true);
  const section = useRef<HTMLElement>(null);
  const asked = useRef<number | null>(null); // (the showing it was asked for in)
  const picked = useRef(host);
  picked.current = host;

  const now = told[host ?? ""];
  const on = machines(told, host);
  const accounts: AccountInfo[] = now?.accounts ?? [];
  const busy = !!now?.busy || acting !== null;
  const ctx: CardContext = { accounts, linked: !!now?.linked, canDefault: !!now?.canDefault, canCheck: now?.canCheck !== false, busy };
  const load = (h: string | null) => post({ type: "accountsPage", act: "load", host: h });

  // Asked as it comes into view, once each time the page is shown (accounts.py asks Claude about each account)
  useEffect(() => {
    const el = section.current;
    if (!shown || !el || asked.current === shown.at) return undefined;
    const seen = new IntersectionObserver((entries) => {
      if (!entries.some((e) => e.isIntersecting)) return;
      seen.disconnect();
      asked.current = shown.at;
      load(picked.current);
    });
    seen.observe(el);
    return () => seen.disconnect();
  }, [shown]);

  // The window focused again (a login done in a terminal and the browser) while it's in view: asked again
  useEffect(() => {
    if (!shown) return undefined;
    const back = () => {
      if (asked.current === shown.at && inView(section.current)) load(picked.current);
    };
    addEventListener("focus", back);
    return () => removeEventListener("focus", back);
  }, [shown]);

  // An act done (the session told the machine's list again, nothing running): its buttons on again; an account added
  // is in the list, so the form's name is emptied
  useEffect(() => {
    if (!now || now.busy || acting === null) return;
    if (acting === "add" && accounts.some((a) => a.folder === `~/.claude-${name.trim()}`)) setName("");
    setActing(null);
  }, [now]);

  // A machine picked that isn't one shown any more: this computer's
  useEffect(() => {
    if (host !== null && !on.some((o) => o.host === host)) pick(null);
  }, [on.map((o) => o.host).join("\n")]);

  const pick = (h: string | null) => {
    setHost(h);
    setActing(null);
    load(h);
  };
  const act = (id: string, m: WebviewMessage) => {
    setActing(id);
    post(m);
  };

  const shareFrom = sharePicked(share, accounts);
  const named = nameLine(name, accounts);
  const note = now ? linkedNote(now) : "";
  return (
    <section ref={section} class="settings-group accounts-page" data-section={ACCOUNTS_SECTION} hidden={hidden}>
      <h2 class="settings-group-title">{ACCOUNTS_SECTION}</h2>
      <div class="setting-item accounts-on" data-key="accounts.on">
        <div class="setting-item-title" id="accounts-on-title">
          <span class="setting-item-label">{machineTitle(host)}</span>
        </div>
        <div class="setting-item-description" id="accounts-on-description">{machineNote(host)}</div>
        {on.length > 1 ? (
          <div class="setting-item-value">
            <select class="setting-select" value={host ?? ""} aria-label={ON_LABEL} aria-describedby="accounts-on-description"
              onChange={(e) => pick(e.currentTarget.value || null)}>
              {on.map((o) => <option key={o.host ?? ""} value={o.host ?? ""}>{o.label}</option>)}
            </select>
          </div>
        ) : null}
        {now?.problem ? <div class="setting-item-validation-message" role="alert">{now.problem}</div>
          : !now?.accounts ? <div class="setting-item-said" aria-live="polite">{LOOKING}</div> : null}
        {note ? <div class="setting-item-said">{note}</div> : null}
      </div>
      {accounts.map((a) => (
        <AccountRow key={a.key} account={a} ctx={ctx} working={acting === a.key}
          onAct={(id) => act(a.key, { type: "accountsPage", act: id, host, key: a.key })} />
      ))}
      {now?.accounts ? (
        <>
          <div class="setting-item setting-item-text" data-key="accounts.add.name">
            <div class="setting-item-title" id="accounts-add-name-title">
              <span class="setting-item-category">Add an account: </span>
              <span class="setting-item-label">Name</span>
            </div>
            <div class="setting-item-description" id="accounts-add-name-description">{ADD_NAME_NOTE}</div>
            <div class="setting-item-value">
              <input type="text" class={"setting-text-input" + (named.problem ? " invalid-input" : "")} value={name} placeholder="e.g. work" maxLength={32}
                spellcheck={false} aria-labelledby="accounts-add-name-title" aria-describedby="accounts-add-name-description"
                aria-invalid={named.problem ? true : undefined} onInput={(e) => setName(e.currentTarget.value)} />
            </div>
            {named.problem ? <div class="setting-item-validation-message" role="alert">{named.text}</div> : <div class="setting-item-said">{named.text}</div>}
          </div>
          <div class="setting-item setting-item-enum" data-key="accounts.add.settings">
            <div class="setting-item-title" id="accounts-add-share-title">
              <span class="setting-item-category">Add an account: </span>
              <span class="setting-item-label">Settings</span>
            </div>
            <div class="setting-item-description" id="accounts-add-share-description">{shareNote(shareFrom)}</div>
            <div class="setting-item-value">
              <select class="setting-select" value={shareFrom} aria-labelledby="accounts-add-share-title" aria-describedby="accounts-add-share-description"
                onChange={(e) => setShare(e.currentTarget.value)}>
                {shareChoices(accounts).map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}
              </select>
            </div>
          </div>
          <div class="setting-item accounts-add-command" data-key="accounts.add.command">
            <div class="setting-item-title" id="accounts-add-command-title">
              <span class="setting-item-category">Add an account: </span>
              <span class="setting-item-label">Command</span>
            </div>
            <label class="setting-item-value-description">
              <span class="setting-checkbox">
                <input type="checkbox" class="setting-value-checkbox" checked={command} aria-labelledby="accounts-add-command-title"
                  aria-describedby="accounts-add-command-description" onChange={(e) => setCommand(e.currentTarget.checked)} />
                {command ? <Icon name={TICK} /> : null}
              </span>
              <span class="setting-item-description" id="accounts-add-command-description">
                {addCommandLabel(name, accounts)}. {ADD_COMMAND_NOTE}
              </span>
            </label>
            <div class="setting-item-actions">
              <button type="button" class="btn secondary setting-item-action" disabled={!canAdd(name, ctx)}
                onClick={() => act("add", { type: "accountsPage", act: "add", host, add: { name: name.trim(), shareFrom, command } })}>{ADD_BUTTON}</button>
            </div>
            <div class="setting-item-said" aria-live="polite">{acting === "add" ? WORKING : addNote(ctx.canCheck)}</div>
          </div>
        </>
      ) : null}
    </section>
  );
}

// An account, as a setting's row: its name, Default tag, which Claude runs on it and its folder on one line (the
// folder at its end, so the folders line up), its login under it, its four buttons, its command's checkbox
function AccountRow(p: { account: AccountInfo; ctx: CardContext; working: boolean; onAct(id: AccountAct): void }) {
  const a = p.account;
  const lines = cardLines(a, shell);
  const command = cardCommand(a, p.ctx);
  const id = `account-${a.key.replace(/[^A-Za-z0-9_-]/g, "_")}`;
  return (
    <div class={"setting-item accounts-account" + (a.hidden ? " hidden-account" : "")} data-account={a.key}>
      <div class="setting-item-title accounts-account-title" id={`${id}-title`}>
        <span class="setting-item-label">{lines.title}</span>
        {lines.tags.map((t) => <Tag key={t} text={t} title={words(shell).defaultTip} />)}
        {lines.runs ? <span class="accounts-account-runs">{lines.runs}</span> : null}
        <span class="accounts-account-folder">{lines.folder}</span>
      </div>
      <div class="setting-item-description" id={`${id}-description`}>{lines.detail}</div>
      <div class="setting-item-actions">
        {cardButtons(a, p.ctx).map((b) => (
          <button key={b.id} type="button" class="btn secondary setting-item-action" disabled={!b.enabled} title={b.tip}
            aria-describedby={`${id}-title`} onClick={() => p.onAct(b.id)}>{b.label}</button>
        ))}
      </div>
      {command ? (
        <label class="setting-item-value-description accounts-account-command" title={command.tip}>
          <span class="setting-checkbox">
            <input type="checkbox" class="setting-value-checkbox" checked={command.checked} disabled={!command.enabled}
              onChange={(e) => {
                e.currentTarget.checked = command.checked; // (the list says when it's done)
                p.onAct(command.act);
              }} />
            {command.checked ? <Icon name={TICK} /> : null}
          </span>
          <span class="setting-item-description">{command.label}</span>
        </label>
      ) : null}
      {p.working ? <div class="setting-item-said" aria-live="polite">{WORKING}</div> : null}
    </div>
  );
}
