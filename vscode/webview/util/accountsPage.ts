// The app's settings page's Accounts section (components/AccountsPage.tsx), as the Plasma widget's Accounts page
// (package/contents/ui/configAccounts.qml) has it, in the app's words: the machine it's on ("On:", this computer or an
// SSH host or container shown), a card per account (its name, its Default tag, which Claude runs on it, its folder, its
// login; Make Default, Log in… or Log out…, Hide or Show, Remove…; its claude-NAME command) and the Add an account form.
// What each button may do now is the core's (shared/model.ts accountCan, which the core checks again); here are only
// its words, its tooltip (the widget's) and whether it's off while an act runs. VS Code's page never shows it (its
// Claude Accounts… is a quick pick), so its words are the app's.

import { accountCan, accountLogin, accountMore, accountNameProblem, accountRuns, claudeCommandHint, containerOf, hostLabel } from "../../../core/src/shared/model";
import type { AccountAct, AccountInfo, AccountsOn, HostMessage, SettingChoice, WebviewMessage } from "../../../core/src/shared/types";
import type { Shell } from "./shell";

export type AccountsTold = Extract<HostMessage, { type: "accountsPage" }>;
export type AccountsAsk = Extract<WebviewMessage, { type: "accountsPage" }>;

// The section's title, in the sections' list too
export const ACCOUNTS_SECTION = "Accounts";
export const ON_LABEL = "On";
export const THIS_COMPUTER: AccountsOn = { host: null, label: "This computer", container: false };
export const LOOKING = "Looking…";
export const WORKING = "Working…";

// A card's lines: its name; its tags (outlined: the Default one); which Claude runs on it; its folder; its login, its
// chats and whether it's hidden (the widget's line, its words accountDetail's)
export interface CardLines { title: string; tags: string[]; runs: string; folder: string; detail: string }
export function cardLines(a: AccountInfo, shell: Shell): CardLines {
  return {
    title: a.label,
    tags: a.default ? ["Default"] : [],
    runs: accountRuns(a, shell).join(" · "),
    folder: a.folder,
    detail: [accountLogin(a, true), ...accountMore(a)].join(" · "),
  };
}

// What the card's buttons need of the machine's list: all its accounts, whether ~/.claude links (plain claude follows
// the default), whether Make Default can point something there, whether Claude's login runs there, whether an act runs
export interface CardContext { accounts: readonly AccountInfo[]; linked: boolean; canDefault: boolean; canCheck: boolean; busy: boolean }

export interface CardButton { id: AccountAct; label: string; enabled: boolean; tip: string }

// (the widget's words where it has them; the app has no panel, and Plasma's popup is its view)
const NO_CLAUDE = "Needs the claude command, which isn't found (on PATH, in ~/.local/bin, npm's or nvm's folders, nor in VS Code's Claude Code extension).";
const HIDE_TIP = "Leaves it out of the view and the accounts a chat can move to (in VS Code, the Plasma widget and GNOME too); Talpy Den stops reading it, which " +
  "makes its checks quicker, and it shows again while one of its chats runs. Its chats, history and memories stay as they are.";

// The card's buttons, always the same four in the same places (each card's line up): Make Default, Log in… or Log
// out…, Hide or Show, Remove…; each on as the widget's page offers it (accountCan) and no act runs, with the widget's
// tooltip, or why it's off
export function cardButtons(a: AccountInfo, ctx: CardContext): CardButton[] {
  const can = accountCan(a, ctx.accounts, ctx);
  const on = (ok: boolean) => ok && !ctx.busy;
  const plain = ctx.accounts.find((o) => o.main);
  const makeDefault: CardButton = {
    id: "default", label: "Make Default", enabled: on(can.default),
    tip: !a.loggedIn ? "Sign in first: an account that isn't signed in can't be the default."
      : a.default && !(ctx.linked && !a.main) ? "It's the default account."
      : ctx.accounts.length < 2 ? "It's the only account."
      : !ctx.canDefault ? "Plain claude stays on ~/.claude, a folder, so there's no default to change here."
      : a.default ? `Points plain claude (~/.claude) at it too: it runs on ${plain?.label ?? "another account"} now.`
      : ctx.linked ? "Lists it first; plain claude (~/.claude) runs on it. Not while a chat runs through ~/.claude: it would go on on this account."
      : "Lists it first. Plain claude stays on ~/.claude, a folder.",
  };
  const login: CardButton = a.loggedIn
    ? { id: "logout", label: "Sign Out…", enabled: on(can.logout),
        tip: a.chats > 0 ? "Close its chats first: they'd lose the login." : "Claude deletes this account's login (claude auth logout)." }
    : { id: "login", label: "Sign In…", enabled: on(can.login && ctx.canCheck),
        tip: ctx.canCheck ? "Opens a terminal with Claude's own login (claude auth login): sign in in your browser with the account for this folder." : `${NO_CLAUDE}\n${claudeCommandHint()}` };
  const shown = ctx.accounts.filter((o) => !o.hidden).length;
  const hide: CardButton = a.hidden
    ? { id: "show", label: "Show", enabled: on(can.show), tip: "Lists it in the view again, with its usage and recent chats." }
    : { id: "hide", label: "Hide", enabled: on(can.hide),
        tip: a.default ? "The default account is always shown." : shown < 2 ? "The other accounts are hidden: one is always shown." : HIDE_TIP };
  const remove: CardButton = { id: "remove", label: "Remove…", enabled: on(can.remove), tip: a.notRemovable || "Logs out and moves the folder to the Trash." };
  return [makeDefault, login, hide, remove];
}

// The card's claude-NAME command switch (none: the account has no command name), its value the core's
export function cardCommand(a: AccountInfo, ctx: CardContext): { act: AccountAct; label: string; checked: boolean; enabled: boolean; tip: string } | null {
  if (!a.commandName) return null;
  return {
    act: a.command ? "noCommand" : "command", label: `${a.commandName} command`, checked: a.command, enabled: !ctx.busy,
    tip: `~/.local/bin/${a.commandName} runs Claude on this account in any terminal.`,
  };
}

// The machine's row: its title, and what it says under it (a host's or a container's way in, then what an account is)
export function machineTitle(host: string | null): string {
  return host ? `Accounts on ${hostLabel(host)}` : "Accounts on this computer";
}
export function machineNote(host: string | null): string {
  const where = !host ? ""
    : containerOf(host) ? `In ${hostLabel(host)}: nothing is installed there, and its logins open in a terminal here, where you paste the code Claude gives you. `
    : `On ${host}, over ssh: nothing is installed there, and its logins open in a terminal here, where you paste the code Claude gives you. `;
  return where + "Each account is a Claude folder (~/.claude, ~/.claude-NAME) with a login, history and chats of its own. The default account is " +
    "listed first, and plain claude runs on it where ~/.claude is a link. A chat started with the + next to an account in the view runs on that account.";
}

// The widget's note when plain claude runs on another account than the default (~/.claude links there), else ""
export function linkedNote(told: Pick<AccountsTold, "accounts" | "linked">): string {
  const accounts = told.accounts ?? [];
  const chosen = accounts.find((a) => a.default);
  const plain = accounts.find((a) => a.main);
  if (!told.linked || !chosen || !plain || chosen.key === plain.key) return "";
  return `${chosen.label} is the default account, but plain claude runs on ${plain.label} (~/.claude links there). Make Default on ${chosen.label} points plain claude there too.`;
}

// The Add form's name, as it's typed: its problem (accountNameProblem: accounts.py's rules), or the folder it makes
export function nameLine(typed: string, accounts: readonly AccountInfo[]): { text: string; problem: boolean } {
  const name = typed.trim();
  if (!name) return { text: "Its folder will be ~/.claude-NAME", problem: false };
  const problem = accountNameProblem(name, accounts.map((a) => a.folder));
  return problem ? { text: problem, problem: true } : { text: `Folder: ~/.claude-${name}`, problem: false };
}

// Its Settings choices (the widget's): shared with each account, or Claude's defaults; the one picked, kept while it's
// one of them (else the first); and what it means
export function shareChoices(accounts: readonly AccountInfo[]): SettingChoice[] {
  return [...accounts.map((a) => ({ value: a.key, label: `Shared with ${a.label}` })), { value: "", label: "Claude's defaults, nothing shared" }];
}
export function sharePicked(picked: string | null, accounts: readonly AccountInfo[]): string {
  return picked !== null && (picked === "" || accounts.some((a) => a.key === picked)) ? picked : accounts[0]?.key ?? "";
}
export function shareNote(shareFrom: string): string {
  return shareFrom
    ? "Links settings.json (your status line, so the plan usage bars work), CLAUDE.md, keybindings and your own skills, agents and commands to that " +
      "account's: a change on one is a change on both. The login, MCP servers, plugins and the skills claude.ai syncs stay per account."
    : "A fresh folder: Claude starts with its defaults. Plan usage shows once Claude fetched it (/usage), or after you give the account a status " +
      "line and run install.sh again.";
}

// Its name's row's words
export const ADD_NAME_NOTE = "What the new account is called in the view, its folder and its command.";

// Its command switch's words, and the button's note
export function addCommandLabel(typed: string, accounts: readonly AccountInfo[]): string {
  const name = typed.trim();
  return name && !nameLine(name, accounts).problem ? `Add a claude-${name} command` : "Add a claude-NAME command";
}
export const ADD_COMMAND_NOTE = "In ~/.local/bin: runs Claude on the new account in any terminal.";
export const ADD_BUTTON = "Add and Sign In…";
export function addNote(canCheck: boolean): string {
  return canCheck
    ? "A terminal opens with Claude's own login: sign in in your browser with the other account. Claude keeps the login in the new folder; Talpy " +
      "Den never sees it. The account shows up in the view right away."
    : NO_CLAUDE;
}
// Whether Add and Sign In… is on: a name with no problem, Claude's login there, no act running
export function canAdd(typed: string, ctx: CardContext): boolean {
  return !!typed.trim() && !nameLine(typed, ctx.accounts).problem && ctx.canCheck && !ctx.busy;
}

// Whether a search finds the section (VS Code's search box: each word somewhere in its title or what it's about)
const ABOUT = "accounts: claude accounts on this computer or a host, sign in, sign out, log in, log out, login, make default, hide, show, remove, " +
  "add an account, claude-name command";
export function accountsMatch(query: string): boolean {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  return words.every((word) => ABOUT.includes(word));
}

// The machines "On:" offers: the core's last word, else this computer
export function machines(told: Record<string, AccountsTold>, host: string | null): AccountsOn[] {
  return (told[host ?? ""] ?? Object.values(told).at(-1))?.on ?? [THIS_COMPUTER];
}
