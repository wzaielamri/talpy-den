// The app's settings page's Accounts section (webview/util/accountsPage.ts, which components/AccountsPage.tsx draws), as
// the Plasma widget's Accounts page (configAccounts.qml) has it in the app's words: an account card's lines and tags,
// its buttons on and off with the widget's tooltips, and the Add form's name checked as it's typed. Pure: no page.

import assert from "node:assert/strict";
import { test } from "node:test";
import { claudeCommandHint } from "../../core/src/shared/model";
import type { AccountInfo } from "../../core/src/shared/types";
import {
  accountsMatch, addCommandLabel, type CardContext, cardButtons, cardCommand, cardLines, canAdd, linkedNote, machines, machineNote, machineTitle, nameLine,
  shareChoices, sharePicked,
} from "../webview/util/accountsPage";

const acct = (key: string, more: Partial<AccountInfo> = {}): AccountInfo => ({
  key, label: key.replace(/^\.claude-?/, "") || "main", folder: `~/${key}`, main: false, account: null, plan: null, loggedIn: true, checked: true,
  method: "claude.ai", email: null, chats: 0, vscode: false, default: false, commandName: null, command: false, notRemovable: "", ...more,
});
// This computer's: the default (plain claude, VS Code's Claude), one more logged in, one hidden and logged out
const personal = acct(".claude", { label: "personal", main: true, vscode: true, default: true, email: "alice@example.com", plan: "Max", chats: 1,
  notRemovable: "It's the default account: make another one the default first." });
const work = acct(".claude-work", { account: "Work", plan: "Team", commandName: "claude-work", command: true });
const old = acct(".claude-old", { loggedIn: false, method: null, hidden: true, commandName: "claude-old" });
const ctx = (more: Partial<CardContext> = {}): CardContext => ({ accounts: [personal, work, old], linked: true, canDefault: true, canCheck: true, busy: false, ...more });
const button = (a: AccountInfo, id: string, c = ctx()) => cardButtons(a, c).find((b) => b.id === id);

test("the card's lines and tags as the widget's", () => {
  // (the app's: plain claude alone; VS Code's Claude is VS Code's word, the default account's wherever VS Code is)
  assert.deepEqual(cardLines(personal, "app"),
    { title: "personal", tags: ["Default"], runs: "plain claude", folder: "~/.claude", detail: "alice@example.com · Max · 1 chat running" });
  assert.equal(cardLines(personal, "vscode").runs, "plain claude · VS Code's Claude");
  assert.deepEqual(cardLines(work, "app"), { title: "work", tags: [], runs: "", folder: "~/.claude-work", detail: "Work · Team" });
  assert.equal(cardLines(old, "app").detail, "Not signed in · hidden");
  assert.equal(cardLines(acct(".claude-api", { method: "console" }), "app").detail, "Signed in (console)");
  // each card's four buttons, in the same places (Log in… where Log out… is, Show where Hide is)
  assert.deepEqual(cardButtons(work, ctx()).map((b) => b.label), ["Make Default", "Sign Out…", "Hide", "Remove…"]);
  assert.deepEqual(cardButtons(old, ctx()).map((b) => b.label), ["Make Default", "Sign In…", "Show", "Remove…"]);
  // the command's switch: its value the core's, what clicking it asks
  assert.deepEqual(cardCommand(work, ctx()), { act: "noCommand", label: "claude-work command", checked: true, enabled: true,
    tip: "~/.local/bin/claude-work runs Claude on this account in any terminal." });
  assert.equal(cardCommand(old, ctx())?.act, "command");
  assert.equal(cardCommand(personal, ctx()), null, "no command name: no switch");
  // whose accounts, and the widget's note when plain claude runs on another account than the default
  assert.equal(machineTitle(null), "Accounts on this computer");
  assert.equal(machineTitle("docker:web@lab"), "Accounts on web on lab");
  assert.match(machineNote("lab"), /^On lab, over ssh: nothing is installed there/);
  assert.match(machineNote("docker:web@lab"), /^In web on lab: nothing is installed there/);
  assert.doesNotMatch(machineNote(null), /VS Code|popup|panel/);
  assert.equal(linkedNote({ accounts: [personal, work], linked: true }), "");
  assert.equal(linkedNote({ accounts: [{ ...personal, main: false }, { ...work, main: true }], linked: true }),
    "personal is the default account, but plain claude runs on work (~/.claude links there). Make Default on personal points plain claude there too.");
  // (On: the core's machines, else this computer)
  assert.deepEqual(machines({}, null), [{ host: null, label: "This computer", container: false }]);
});

test("Make Default is off on the default, and while canDefault is false", () => {
  assert.deepEqual(button(work, "default"), { id: "default", label: "Make Default", enabled: true,
    tip: "Lists it first; plain claude (~/.claude) runs on it. Not while a chat runs through ~/.claude: it would go on on this account." });
  assert.equal(button(work, "default", ctx({ linked: false }))?.tip, "Lists it first. Plain claude stays on ~/.claude, a folder.");
  assert.deepEqual([button(personal, "default")?.enabled, button(personal, "default")?.tip], [false, "It's the default account."]);
  assert.deepEqual([button(work, "default", ctx({ canDefault: false }))?.enabled, button(work, "default", ctx({ canDefault: false }))?.tip],
    [false, "Plain claude stays on ~/.claude, a folder, so there's no default to change here."]);
  assert.equal(button(old, "default")?.enabled, false, "not logged in");
  assert.equal(button(work, "default", ctx({ busy: true }))?.enabled, false, "while an act runs");
  // (the default while plain claude runs on another account, ~/.claude a link: on, to point plain claude at it)
  const chosen = { ...personal, main: false };
  assert.equal(button(chosen, "default", ctx({ accounts: [chosen, { ...work, main: true }] }))?.enabled, true);
  assert.equal(button(chosen, "default", ctx({ accounts: [chosen, { ...work, main: true }], linked: false }))?.enabled, false);
});

test("Log out… is off while chats run on it, with the widget's tip", () => {
  assert.deepEqual(button(personal, "logout"), { id: "logout", label: "Sign Out…", enabled: false, tip: "Close its chats first: they'd lose the login." });
  assert.deepEqual(button(work, "logout"), { id: "logout", label: "Sign Out…", enabled: true, tip: "Claude deletes this account's login (claude auth logout)." });
  assert.equal(button(old, "login")?.enabled, true);
  assert.deepEqual([button(old, "login", ctx({ canCheck: false }))?.enabled, button(old, "login", ctx({ canCheck: false }))?.tip],
    [false, "Needs the claude command, which isn't found (on PATH, in ~/.local/bin, npm's or nvm's folders, nor in VS Code's Claude Code extension).\n" +
            claudeCommandHint()]);
  // Remove…: off where accounts.py won't let it go, saying why
  assert.deepEqual([button(personal, "remove")?.enabled, button(personal, "remove")?.tip], [false, personal.notRemovable]);
  assert.deepEqual([button(work, "remove")?.enabled, button(work, "remove")?.tip], [true, "Logs out and moves the folder to the Trash."]);
});

test("Hide is off on the default and on the last one shown", () => {
  assert.deepEqual([button(personal, "hide")?.enabled, button(personal, "hide")?.tip], [false, "The default account is always shown."]);
  assert.equal(button(work, "hide")?.enabled, true);
  assert.match(button(work, "hide")?.tip ?? "", /^Leaves it out of the view and the accounts a chat can move to \(in VS Code, the Plasma widget and GNOME too\)/);
  // (work the last one shown, the default hidden by an older backend: one is always shown)
  const alone = ctx({ accounts: [{ ...personal, hidden: true, default: false }, work] });
  assert.deepEqual([button(work, "hide", alone)?.enabled, button(work, "hide", alone)?.tip], [false, "The other accounts are hidden: one is always shown."]);
  assert.deepEqual(button(old, "show"), { id: "show", label: "Show", enabled: true, tip: "Lists it in the view again, with its usage and recent chats." });
});

test("the name's problem as you type", () => {
  const accounts = [personal, work];
  assert.deepEqual(nameLine("", accounts), { text: "Its folder will be ~/.claude-NAME", problem: false });
  assert.deepEqual(nameLine(" side ", accounts), { text: "Folder: ~/.claude-side", problem: false });
  assert.deepEqual(nameLine("work", accounts), { text: "There's an account called work already", problem: true });
  assert.deepEqual(nameLine("main", accounts).problem, true);
  assert.deepEqual(nameLine("2nd", accounts), { text: "Up to 32 letters, digits, - and _, starting with a letter", problem: true });
  assert.equal(addCommandLabel("side", accounts), "Add a claude-side command");
  assert.equal(addCommandLabel("work", accounts), "Add a claude-NAME command");
  const c = ctx({ accounts });
  assert.deepEqual([canAdd("side", c), canAdd("work", c), canAdd("  ", c), canAdd("side", { ...c, busy: true }), canAdd("side", { ...c, canCheck: false })],
    [true, false, false, false, false]);
  // its settings: shared with each account (the first, the default, picked till another is), or Claude's defaults
  assert.deepEqual(shareChoices(accounts).map((c) => [c.value, c.label]),
    [[".claude", "Shared with personal"], [".claude-work", "Shared with work"], ["", "Claude's defaults, nothing shared"]]);
  assert.deepEqual([sharePicked(null, accounts), sharePicked("", accounts), sharePicked(".claude-work", accounts), sharePicked(".claude-gone", accounts)],
    [".claude", "", ".claude-work", ".claude"]);
  // (a search finds the section by its words)
  assert.deepEqual(["", "account", "log out", "sign out", "default", "phone"].map(accountsMatch), [true, true, true, true, true, false]);
});
