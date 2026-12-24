// Accounts and the account switch on their host alone (no vscode): what adding an account asks and where the
// wait for the accounts' list shows; the switch's ways to Claude Accounts, its reload offer and Make Default's
// setting. Account folders are a temporary home's, never yours. (Dictation's: dictation.core.test.ts.)

import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { test } from "node:test";
import { Accounts, accountsAsk, type AccountInfo, type AccountsAsk, type AccountsTold } from "../src/accounts";
import { AccountSwitch, type AccountsOpener } from "../src/accountSwitch";
import { lastAdded } from "../src/agents/choices";
import type { Backend } from "../src/agents/claudeCode/backend";
import { DEMO_ONLY } from "../src/clientWords";
import type { Dashboard } from "../src/dashboard";
import { demoState } from "../src/shared/demo";
import type { Group, ViewState } from "../src/shared/types";
import { FakeHost } from "./fakeHost";
import { FakeEditor, FakeTerminals } from "./support/fakePorts";

// This computer's one account, as accounts.py --list says it
const main: AccountInfo = {
  key: ".claude", label: "main", folder: "~/.claude", main: true, account: "Me", plan: "Pro", loggedIn: true, checked: true,
  method: "claude.ai", email: null, chats: 0, vscode: true, default: true, commandName: null, command: false, notRemovable: "",
};

// Add Account… on this computer: the list (accounts.py --list --check) while the window's status bar says so,
// the name asked, the settings and command picked, then the login in a terminal of its own
test("adding an account asks for its name and shows progress in the window", async () => {
  const fake = new FakeHost();
  const calls: string[][] = [];
  const backend = {
    accounts: async (args: string[]) => {
      calls.push(args.filter((a, i) => a !== "--config-dir" && args[i - 1] !== "--config-dir"));
      return args[0] === "--list" ? { ok: true, accounts: [main], linked: true }
        : { ok: true, message: "Added work.", key: ".claude-work", command: "claude-work-login" };
    },
  } as unknown as Backend;
  let refreshed = 0;
  const dash = { currentHost: undefined, refreshAll: () => void refreshed++, state: () => ({ hosts: [] }) } as unknown as Dashboard;
  const terminals = new FakeTerminals();
  fake.answer.input = () => " work ";
  fake.answer.pick = (items) => items.find((i) => i.label === "Claude's defaults, nothing shared" || i.label === "Add a claude-work command");
  await new Accounts(fake, backend, dash, terminals, {} as AccountSwitch).add();

  assert.deepEqual(fake.recorded.progress, [{ where: "window", title: "Claude accounts…" }]);
  assert.equal(fake.recorded.inputs.length, 1);
  const name = fake.recorded.inputs[0];
  assert.equal(name.title, "Add a Claude Account (1/3)");
  assert.equal(name.prompt, "Its name. The account's folder is ~/.claude-NAME.");
  assert.equal(name.validateInput?.("work"), null);
  assert.match(String(name.validateInput?.("main")), /is taken/);
  assert.deepEqual(fake.recorded.picks.map((p) => p.options?.title), ["Add a Claude Account (2/3): settings", "Add a Claude Account (3/3)"]);
  assert.deepEqual(calls, [["--list", "--check"], ["--add", "work", "--command", "--print-command"]]);
  assert.equal(refreshed, 1);
  assert.deepEqual(terminals.runs, [{ key: "login||.claude-work", name: "sign in to work", command: "claude-work-login", place: { kind: "local" }, opts: { private: true } }]);
  assert.deepEqual(fake.recorded.messages.map((m) => [m.level, m.text]), [
    ["info", "Added work."],
    ["info", "Sign in to work in the terminal: your browser opens, sign in there with the other account. Afterwards, Claude Accounts → work → Make Default makes it the account VS Code's Claude and plain claude run on."],
  ]);
});

test("Add Claude Account… where Claude Code isn't installed: said before anything is asked or made, with Add Agent… to install it", async () => {
  const fake = new FakeHost(), calls: string[][] = [];
  const backend = { accounts: async (args: string[]) => (calls.push(args), { ok: true, accounts: [], linked: false, canCheck: false }) } as unknown as Backend;
  const dash = { currentHost: undefined, state: () => ({ hosts: [] }) } as unknown as Dashboard;
  fake.answer.message = () => "Add Agent…";
  const accounts = new Accounts(fake, backend, dash, new FakeTerminals(), {} as AccountSwitch);
  await accounts.add();
  await accounts.add(undefined, "lab");
  assert.deepEqual(fake.recorded.messages.map((m) => [m.text, m.actions]),
    [["Claude Code isn't installed on this computer.", ["Add Agent…"]], ["Claude Code isn't installed on lab.", ["Add Agent…"]]]);
  assert.deepEqual([fake.recorded.settingsOpened, fake.recorded.inputs, calls.map((c) => c[0])], [["addAgent:", "addAgent:lab"], [], ["--list", "--list"]]);
});

test("an account's menu draws no icon from its command's name, a host's word", async () => {
  const fake = new FakeHost();
  const accounts = [false, true].map((command) => ({ ...main, key: `.claude-${command}`, label: String(command), default: false, commandName: "claude-$(check)", command }));
  const backend = { accounts: async () => ({ ok: true, accounts, linked: false }) } as unknown as Backend;
  const dash = { currentHost: undefined, state: () => ({ hosts: [] }) } as unknown as Dashboard;
  for (const { label } of accounts) {
    fake.answer.pick = (items) => items.find((i) => i.label.endsWith(label));
    await new Accounts(fake, backend, dash, new FakeTerminals(), {} as AccountSwitch).manage();
    const line = fake.recorded.picks.at(-1)!.items.find((i) => /Command$/.test(i.label));
    assert.match(line!.label, /^\$\(terminal\) (Add a|Remove the) claude-/);
    assert.doesNotMatch(line!.label, /\$\(check\)/);
  }
});

// The login's terminal doesn't open (the app's desktop with no terminal app): said, and no "log in in the terminal"
test("an account added whose login terminal doesn't open says so, and nothing about logging in there", async () => {
  const fake = new FakeHost();
  const backend = {
    accounts: async (args: string[]) => (args[0] === "--list" ? { ok: true, accounts: [main], linked: true }
      : { ok: true, message: "Added work.", key: ".claude-work", command: "claude-work-login" }),
  } as unknown as Backend;
  const dash = { currentHost: undefined, refreshAll: () => undefined, state: () => ({ hosts: [] }) } as unknown as Dashboard;
  const terminals = new FakeTerminals();
  terminals.refused = "No terminal found to run it in";
  fake.answer.input = () => "work";
  fake.answer.pick = (items) => items.find((i) => i.label === "Claude's defaults, nothing shared" || i.label === "No command");
  await new Accounts(fake, backend, dash, terminals, {} as AccountSwitch).add();
  assert.equal(terminals.runs.length, 1);
  assert.deepEqual(fake.recorded.messages.map((m) => [m.level, m.text]), [
    ["info", "Added work."],
    ["error", "Couldn't open a terminal: No terminal found to run it in"],
  ]);
  assert.deepEqual(fake.recorded.logs, ["warn Couldn't open a terminal: No terminal found to run it in"]);
});

// ---------------------------------------------------------------- the app's settings page's Accounts section

// A machine's accounts as accounts.py --list --check says them: the default (plain claude, ~/.claude), a second one
// logged in with its claude-NAME command not made yet, a third hidden and logged out
const acct = (key: string, more: Partial<AccountInfo> = {}): AccountInfo => ({
  ...main, key, label: key.replace(/^\.claude-?/, "") || "main", folder: `~/${key}`, main: false, vscode: false, default: false, ...more,
});
const three = (): AccountInfo[] => [
  main,
  acct(".claude-work", { account: "Work", plan: "Team", commandName: "claude-work", command: false }),
  acct(".claude-old", { loggedIn: false, account: null, plan: null, method: null, hidden: true, commandName: "claude-old", command: true }),
];

// accounts.py (here, and on hosts through remote.py), as a backend: each machine's list, and what each other flag
// says; every call kept as it came (--config-dir dropped: this computer's settings add them)
function helper(lists: Record<string, AccountInfo[] | string> = { "": three() }) {
  const calls: { args: string[]; host?: string }[] = [];
  const backend = {
    accounts: async (args: string[], host?: string) => {
      calls.push({ args: args.filter((a, i) => a !== "--config-dir" && args[i - 1] !== "--config-dir"), ...(host ? { host } : {}) });
      if (args[0] === "--list") {
        const list = lists[host ?? ""];
        return typeof list === "string" || !list ? { ok: false, message: list ?? "no such host" }
          : { ok: true, accounts: list, linked: true, canDefault: true, canCheck: true, version: "2.1.347" };
      }
      if (args[0] === "--add") return { ok: true, message: `Added ${args[1]}.`, key: `.claude-${args[1]}`, command: `claude-${args[1]}-login` };
      if (args[0] === "--login") return { ok: true, command: `login ${args[1]}` };
      return { ok: true, message: `${args[0]} ${args[1]}: done.` };
    },
  } as unknown as Backend;
  return { backend, calls };
}

// The view's state: this computer's accounts as groups, and its hosts (lab, a container on it, one whose check failed)
function viewOf() {
  const groups = [{ id: "work", name: "work", title: "work", chatProfile: ".claude-work", profileKeys: [".claude-work"], sessions: [] } as unknown as Group];
  const host = (name: string, more = {}) => ({ name, loading: false, ok: true, error: "", result: { groups: [] }, updatedAt: 0, current: false, ...more });
  const polled: string[] = [];
  let refreshed = 0;
  const dash = {
    currentHost: undefined,
    refreshAll: () => void refreshed++,
    pollHost: async (h: string) => void polled.push(h),
    state: () => ({ status: { groups }, hosts: [host("lab"), host("docker:web@lab"), host("down", { ok: false, error: "unreachable", result: null })] }),
  } as unknown as Dashboard;
  return { dash, polled, refreshed: () => refreshed };
}

// The account switch's Make Default (accountSwitch.ts: the app's asks first), recorded
function switcher() {
  const switched: string[] = [];
  const sw = { switchTo: async (g: Group) => void switched.push(g.name), switchHost: async () => true } as unknown as AccountSwitch;
  return { sw, switched };
}

// This computer's (its settings' extra folders too) or a host's (over ssh, nothing added), Claude asked which are
// logged in; nothing shown meanwhile (the page says it's looking), and a failure is the answer, not a message
test("listOn gives the accounts of this computer or a host", async () => {
  const fake = new FakeHost({ client: "app" });
  const { backend, calls } = helper({ "": three(), lab: [main], down: "down: ssh: Could not resolve hostname down" }); // (as remote.py says it)
  const accounts = new Accounts(fake, backend, viewOf().dash, new FakeTerminals(), switcher().sw);
  assert.deepEqual(await accounts.listOn(), { accounts: three(), linked: true, canDefault: true, canCheck: true, version: "2.1.347" });
  assert.deepEqual(await accounts.listOn("lab"), { accounts: [main], linked: true, canDefault: true, canCheck: true, version: "2.1.347" });
  assert.deepEqual(await accounts.listOn("down"), { problem: "Couldn't list the Claude accounts on down: ssh: Could not resolve hostname down" });
  assert.deepEqual(calls, [{ args: ["--list", "--check"] }, { args: ["--list", "--check"], host: "lab" }, { args: ["--list", "--check"], host: "down" }]);
  assert.deepEqual([fake.recorded.progress, fake.recorded.messages], [[], []]);
});

// Each button of an account's card runs the quick pick's flow on it, found by its key among the accounts listed last:
// one flag of accounts.py each; Log Out… and Remove… ask first (a modal message, as the quick pick's), and Cancel does
// nothing; Make Default here is the account switch's (which asks), on a host accounts.py's there; what the widget's
// page wouldn't offer now (the default hidden, a command made already, a key that isn't one) does nothing
test("act runs accounts.py's flag for each act; logout and remove ask first and do nothing on Cancel", async () => {
  const fake = new FakeHost({ client: "app" });
  const { backend, calls } = helper({ "": three(), lab: [main, acct(".claude-team", { plan: "Team" })] });
  const view = viewOf();
  const terminals = new FakeTerminals();
  const { sw, switched } = switcher();
  const accounts = new Accounts(fake, backend, view.dash, terminals, sw);
  let answer: string | undefined;
  fake.answer.message = (_text, actions) => actions.find((a) => a === answer);
  await accounts.listOn();
  await accounts.listOn("lab");
  calls.length = 0;

  answer = undefined; // (Cancel)
  await accounts.act("logout", ".claude-work");
  await accounts.act("remove", ".claude-work");
  assert.deepEqual(calls, [], "cancelled: nothing runs");
  assert.deepEqual(fake.recorded.messages.map((m) => [m.level, m.text, m.options?.modal, m.actions]), [
    ["warning", "Sign out of work?", true, ["Sign Out"]],
    ["warning", "Remove work?", true, ["Remove"]],
  ]);
  assert.match(fake.recorded.messages[1].options?.detail ?? "", /^It signs out, then moves “[^“”]+” to the Trash with/, "the folder's name, in quotes");
  fake.recorded.messages.length = 0;
  answer = "Sign Out";
  await accounts.act("logout", ".claude-work");
  answer = "Remove";
  await accounts.act("remove", ".claude-work");
  await accounts.act("login", ".claude-old");
  await accounts.act("show", ".claude-old");
  await accounts.act("hide", ".claude-work");
  await accounts.act("command", ".claude-work");
  await accounts.act("noCommand", ".claude-old");
  await accounts.act("default", ".claude-work");
  await accounts.act("default", ".claude-team", "lab");
  // (not now: the default hidden, its command made already, Log In… on one logged in, a key that isn't one)
  for (const [act, key] of [["hide", ".claude"], ["command", ".claude-old"], ["login", ".claude-work"], ["default", ".claude-old"], ["logout", ".claude-old"],
    ["hide", ".claude-nobody"]] as const)
    await accounts.act(act, key);
  assert.deepEqual(calls, [
    { args: ["--logout", ".claude-work"] },
    { args: ["--remove", ".claude-work"] },
    { args: ["--login", ".claude-old", "--print-command"] },
    { args: ["--show", ".claude-old"] },
    { args: ["--hide", ".claude-work"] },
    { args: ["--command", ".claude-work"] },
    { args: ["--no-command", ".claude-old"] },
    { args: ["--default", ".claude-team"], host: "lab" },
  ]);
  assert.deepEqual(switched, ["work"], "this computer's Make Default: the account switch's");
  assert.deepEqual(terminals.runs.map((r) => [r.key, r.command, r.place.kind]), [["login||.claude-old", "login .claude-old", "local"]]);
  assert.deepEqual(fake.recorded.messages.map((m) => [m.level, m.text]), [
    ["warning", "Sign out of work?"], ["info", "--logout .claude-work: done."],
    ["warning", "Remove work?"], ["info", "--remove .claude-work: done."],
    ["info", "--show .claude-old: done."], ["info", "--hide .claude-work: done."], ["info", "--command .claude-work: done."],
    ["info", "--no-command .claude-old: done."], ["info", "--default .claude-team: done."],
  ]);
  assert.deepEqual(view.polled, ["lab"], "the host's accounts looked at again");
  // the first account: Sign In… on ~/.claude, only where there's no account yet
  const none = helper({ "": [], lab: [acct(".claude-team", { plan: "Team" })] });
  const first = new Accounts(fake, none.backend, view.dash, terminals, sw);
  await first.act("login", ".claude");
  await first.act("login", ".claude", "lab");
  assert.deepEqual(none.calls.filter((c) => c.args[0] !== "--list"), [{ args: ["--login", ".claude", "--print-command"] }]);
  assert.deepEqual([terminals.runs.at(-1)?.key, lastAdded(fake)], ["login||.claude", "claude-code"], "what New Chat opens on till one was used");
});

// Add and Log In…: the name (trimmed), the account to share with and the command, as Add Account… asks them, then the
// login's terminal; a name with a problem, or an account to share with that isn't there, is refused with why
test("addNamed adds, then opens the login's terminal", async () => {
  const fake = new FakeHost({ client: "app" });
  const { backend, calls } = helper({ "": three(), lab: [main] });
  const terminals = new FakeTerminals();
  const accounts = new Accounts(fake, backend, viewOf().dash, terminals, switcher().sw);
  await accounts.addNamed({ name: " side ", shareFrom: ".claude-work", command: true });
  await accounts.addNamed({ name: "lab2", shareFrom: "", command: false }, "lab");
  await accounts.addNamed({ name: "work", shareFrom: "", command: false });
  await accounts.addNamed({ name: "side2", shareFrom: ".claude-gone", command: false });
  assert.deepEqual(calls, [
    { args: ["--list", "--check"] },
    { args: ["--add", "side", "--share-from", ".claude-work", "--command", "--print-command"] },
    { args: ["--list", "--check"], host: "lab" },
    { args: ["--add", "lab2", "--print-command"], host: "lab" },
  ]);
  assert.deepEqual(terminals.runs.map((r) => [r.key, r.name, r.command, r.place]), [
    ["login||.claude-side", "sign in to side", "claude-side-login", { kind: "local" }],
    ["login|lab|.claude-lab2", "sign in to lab2", "claude-lab2-login", { kind: "ssh", host: "lab" }],
  ]);
  assert.deepEqual(fake.recorded.messages.map((m) => [m.level, m.text]), [
    ["info", "Added side."],
    ["info", "Sign in to side in the terminal: your browser opens, sign in there with the other account. Afterwards, Make Default on its card makes it the account plain claude runs on."],
    ["info", "Added lab2."],
    ["info", "Sign in to lab2 on lab in the terminal: open the address Claude shows in your browser, sign in with the other account, and paste the code you get back. Afterwards, Make Default on its card makes it the account plain claude runs on."],
    ["error", "Couldn't add work: There's an account called work already"],
    ["error", "Couldn't add side2: the account to share settings with isn't there anymore"],
  ]);
});

// The section's asks: On: offers this computer and each host shown that answered (a container named as its section
// names it); a load lists the machine (two at once: one list); an act tells the page it runs (its buttons off), then
// lists again; a host that isn't shown is answered with why, and nothing runs for it
test("the Accounts section: the machines shown, a list per load, busy while an act runs, then listed again", async () => {
  const fake = new FakeHost({ client: "app" });
  const { backend, calls } = helper({ "": three(), lab: [main] });
  const accounts = new Accounts(fake, backend, viewOf().dash, new FakeTerminals(), switcher().sw);
  const told: AccountsTold[] = [];
  const tell = (m: AccountsTold) => void told.push(m);
  await Promise.all([accounts.page({ type: "accountsPage", act: "load", host: null }, tell), accounts.page({ type: "accountsPage", act: "load", host: null }, tell)]);
  const on = [{ host: null, label: "This computer", container: false }, { host: "lab", label: "lab", container: false }, { host: "docker:web@lab", label: "web on lab", container: true }];
  const listed = { type: "accountsPage", host: null, on, accounts: three(), linked: true, canDefault: true, canCheck: true, version: "2.1.347", busy: false };
  assert.deepEqual(told, [listed, listed]);
  assert.equal(calls.length, 1, "two loads at once: one list");

  told.length = 0;
  calls.length = 0;
  await accounts.page({ type: "accountsPage", act: "hide", host: null, key: ".claude-work" }, tell);
  assert.deepEqual(told.map((t) => [t.busy, t.accounts?.length]), [[true, 3], [false, 3]]);
  assert.deepEqual(calls.map((c) => c.args[0]), ["--hide", "--list"]);

  told.length = 0;
  calls.length = 0;
  await accounts.page({ type: "accountsPage", act: "load", host: "lab" }, tell);
  await accounts.page({ type: "accountsPage", act: "load", host: "down" }, tell);
  await accounts.page({ type: "accountsPage", act: "remove", host: "elsewhere", key: ".claude" }, tell);
  assert.deepEqual(told.map((t) => [t.host, t.accounts?.length ?? null, t.problem ?? ""]), [
    ["lab", 1, ""],
    ["down", null, "down didn't answer its last check"],
    ["elsewhere", null, "elsewhere isn't one of the hosts shown now"],
  ]);
  assert.deepEqual(calls, [{ args: ["--list", "--check"], host: "lab" }]);

  // one act at a time on a machine: a second there meanwhile does nothing, and a load says it runs; another machine
  // isn't held up
  let release = () => {};
  const held = new Promise<void>((done) => (release = done));
  const plain = backend.accounts.bind(backend);
  backend.accounts = async (args: string[], host?: string) => {
    if (args[0] === "--show") await held;
    return plain(args, host);
  };
  told.length = 0;
  calls.length = 0;
  const first = accounts.page({ type: "accountsPage", act: "show", host: null, key: ".claude-old" }, tell);
  await accounts.page({ type: "accountsPage", act: "hide", host: null, key: ".claude-work" }, tell);
  await accounts.page({ type: "accountsPage", act: "load", host: null }, tell);
  await accounts.page({ type: "accountsPage", act: "load", host: "lab" }, tell);
  release();
  await first;
  assert.deepEqual(told.map((t) => [t.host, t.busy]), [[null, true], [null, true], ["lab", false], [null, false]]);
  assert.deepEqual(calls.map((c) => [c.args[0], c.host ?? ""]), [["--list", ""], ["--list", "lab"], ["--show", ""], ["--list", ""]]);
});

// Add Agent…'s window says itself why an add or a sign-in it asked for didn't go, as no notification shows over it: the
// answer has it, and no notification comes
test("an add or a sign-in a page asked for says to that page why it didn't go, in no notification", async () => {
  const fake = new FakeHost({ client: "app" });
  const { backend } = helper({ "": three() });
  const terminals = new FakeTerminals();
  const accounts = new Accounts(fake, backend, viewOf().dash, terminals, switcher().sw);
  const ask = async (m: object): Promise<string | undefined> => {
    const told: AccountsTold[] = [];
    await accounts.page({ type: "accountsPage", host: null, ...m } as Parameters<Accounts["page"]>[0], (t) => void told.push(t));
    assert.equal(told[0].failed, undefined, "none while it runs");
    return told.at(-1)!.failed;
  };
  const side = { act: "add", add: { name: "side", shareFrom: "", command: false } };
  assert.equal(await ask(side), "");
  terminals.refused = "no terminal app found";
  fake.recorded.messages.length = 0;
  assert.equal(await ask(side), "Couldn't open a terminal: no terminal app found");
  assert.equal(await ask({ act: "login", key: ".claude-old" }), "Couldn't open a terminal: no terminal app found");
  assert.equal(await ask({ act: "add", add: { ...side.add, shareFrom: ".claude-gone" } }), "Couldn't add side: the account to share settings with isn't there anymore");
  const plain = backend.accounts.bind(backend);
  backend.accounts = async (args: string[], host?: string) => (args[0] === "--list" ? plain(args, host) : { ok: false, message: "the disk is full" });
  assert.equal(await ask(side), "Couldn't add side: the disk is full");
  assert.equal(await ask({ act: "login", key: ".claude-old" }), "Couldn't sign in: the disk is full");
  assert.deepEqual(fake.recorded.messages.map((m) => m.level), ["info"], "said that it was added, alone");
  // (a card's own buttons say it in one, as before)
  assert.equal(await ask({ act: "hide", key: ".claude-work" }), undefined);
  assert.deepEqual(fake.recorded.messages.map((m) => m.text).slice(1), ["Couldn't hide work: the disk is full"]);
});

// What a page's accountsPage may be: a machine (null, or a host's id) with load, an act on a key, or add with its three
test("a page's accountsPage is taken only as one of the section's asks", () => {
  assert.deepEqual(accountsAsk({ type: "accountsPage", act: "load", host: null, extra: 1 }), { type: "accountsPage", act: "load", host: null });
  assert.deepEqual(accountsAsk({ type: "accountsPage", act: "logout", host: "lab", key: ".claude-work" }),
    { type: "accountsPage", act: "logout", host: "lab", key: ".claude-work" });
  assert.deepEqual(accountsAsk({ type: "accountsPage", act: "add", host: null, add: { name: "x", shareFrom: "", command: true, more: 1 } }),
    { type: "accountsPage", act: "add", host: null, add: { name: "x", shareFrom: "", command: true } });
  for (const odd of [null, "accountsPage", { type: "accountsPage", act: "load" }, { type: "accountsPage", act: "load", host: "" },
    { type: "accountsPage", act: "load", host: "a b" }, { type: "accountsPage", act: "delete", host: null, key: ".claude" },
    { type: "accountsPage", act: "hide", host: null }, { type: "accountsPage", act: "hide", host: null, key: "" },
    { type: "accountsPage", act: "add", host: null, add: { name: "x", shareFrom: "", command: "yes" } }, { type: "accountsPage", act: "add", host: null }])
    assert.equal(accountsAsk(odd), null, JSON.stringify(odd));
});

// This computer's accounts as the status says them: a group per account, its folder's name its profile key
const account = (name: string, more: Partial<Group> = {}) =>
  ({ id: name, name, title: name, chatProfile: `.claude-${name}`, profileKeys: [`.claude-${name}`], sessions: [], ...more }) as unknown as Group;

// A temporary home with these account folders (settings.json: a profile), and no CLAUDE_CONFIG_DIR, until the
// test ends
function tempHome(t: { after(fn: () => void): void }, names: string[]): string {
  const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "talpy-den-switch-")));
  for (const n of names) {
    fs.mkdirSync(path.join(home, n));
    fs.writeFileSync(path.join(home, n, "settings.json"), "{}");
  }
  const saved = { HOME: process.env.HOME, CLAUDE_CONFIG_DIR: process.env.CLAUDE_CONFIG_DIR };
  process.env.HOME = home;
  delete process.env.CLAUDE_CONFIG_DIR;
  t.after(() => {
    for (const [k, v] of Object.entries(saved)) if (v === undefined) delete process.env[k]; else process.env[k] = v;
    fs.rmSync(home, { recursive: true, force: true });
  });
  return home;
}

// claudeCode.environmentVariables with the panel on dir, and a variable of the user's own
const panelOn = (dir: string) => [{ name: "FOO", value: "1" }, { name: "CLAUDE_CONFIG_DIR", value: dir }];

// Add Account… and Claude Accounts… in the switch open the accounts' own dialogs (extension.ts hands them in)
test("the account switch's Add Account… and Claude Accounts… open the accounts", async (t) => {
  const home = tempHome(t, [".claude-work"]);
  const fake = new FakeHost();
  fake.others.set("claudeCode.environmentVariables", panelOn(path.join(home, ".claude-work")));
  const opened: string[] = [];
  const opener: AccountsOpener = { add: async () => void opened.push("add"), manage: async () => void opened.push("manage") };
  let groups = [account("work")];
  let hiddenGroups: Group[] = [];
  const dash = { state: () => ({ status: { groups, hiddenGroups } }) } as unknown as Dashboard;
  const editor = new FakeEditor();
  editor.answers.codeInstalled = true;
  editor.answers.panelProfileKey = ".claude-work";
  fake.answer.message = (_text, actions) => actions[0];
  const sw = new AccountSwitch(fake, editor, dash, opener);

  await sw.switch(); // one account: Add Account…
  hiddenGroups = [account("personal")];
  await sw.switch(); // the other one hidden: Claude Accounts…
  assert.deepEqual(fake.recorded.messages.map((m) => [m.level, m.actions]), [["info", ["Add Account…"]], ["info", ["Claude Accounts…"]]]);
  groups = [account("work"), account("personal")];
  hiddenGroups = [];
  const addRow = "$(person-add) Add Account…";
  fake.answer.pick = (items) => items.find((i) => i.label === addRow);
  await sw.switch(); // the list's last row
  assert.deepEqual(fake.recorded.picks[0].items.map((i) => [i.label, !!i.separator]),
    [["work", false], ["personal", false], ["", true], [addRow, false]]);
  assert.deepEqual(opened, ["add", "manage", "add"]);

  editor.answers.codeInstalled = false;
  await sw.switch();
  assert.equal(fake.recorded.messages.at(-1)?.text, "The Claude Code extension isn't installed, so there's no VS Code Claude to switch.");
  assert.equal(opened.length, 3);
});

// Another window (or a hand edit) moved the panel to another account: this window's panel runs on the old one
// until it reloads, so Reload Window is offered, once
test("a panel switched to another account elsewhere offers to reload the window", async (t) => {
  const home = tempHome(t, [".claude-work", ".claude-personal"]);
  const fake = new FakeHost();
  fake.others.set("claudeCode.environmentVariables", panelOn(path.join(home, ".claude-work")));
  const editor = new FakeEditor();
  editor.answers.panelProfileKey = ".claude-work";
  const state = { demo: false, status: { groups: [account("work"), account("personal")] }, hosts: [] } as unknown as ViewState;
  const sw = new AccountSwitch(fake, editor, {} as Dashboard, {} as AccountsOpener);
  assert.equal(sw.update(state)?.name, "work");
  assert.equal(fake.recorded.messages.length, 0);

  fake.setOther("claudeCode.environmentVariables", panelOn(path.join(home, ".claude-personal")));
  editor.answers.panelProfileKey = ".claude-personal";
  fake.answer.message = () => "Reload Window";
  assert.equal(sw.update(state)?.name, "personal");
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(fake.recorded.messages.map((m) => [m.level, m.text, m.actions]),
    [["info", "VS Code's Claude runs on personal now. Reload this window so its Claude Code panel does too.", ["Reload Window"]]]);
  assert.equal(fake.recorded.reloads, 1);
  sw.update(state);
  assert.equal(fake.recorded.messages.length, 1, "offered once");
});

// Make Default on this computer: Claude Code's setting written globally (VS Code's user settings) with the
// account's folder, its other variables kept; 300 ms later the window reloads, its panel on that account
test("making another account the default writes Claude Code's setting globally and reloads the window", async (t) => {
  const home = tempHome(t, [".claude-work", ".claude-personal"]);
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const fake = new FakeHost();
  fake.others.set("claudeCode.environmentVariables", panelOn(path.join(home, ".claude-work")));
  const editor = new FakeEditor();
  editor.answers.panelProfileKey = ".claude-work";
  const groups = [account("work"), account("personal")];
  const dash = { state: () => ({ status: { groups } }), refreshAll() {} } as unknown as Dashboard;
  fake.answer.message = (_text, actions) => (actions.includes("Make Default") ? "Make Default" : undefined);
  const sw = new AccountSwitch(fake, editor, dash, {} as AccountsOpener);
  await sw.switchTo(groups[1]);

  const asked = fake.recorded.messages[0];
  assert.deepEqual([asked.level, asked.text, asked.options?.modal, asked.actions], ["warning", "Make personal the default account?", true, ["Make Default"]]);
  assert.match(asked.options?.detail ?? "", /this window reloads/);
  assert.deepEqual(fake.recorded.updates, [{ section: "claudeCode", key: "environmentVariables", value: panelOn(path.join(home, ".claude-personal")), scope: "global" }]);
  // (its own switch: no Reload Window offered as well)
  sw.update({ demo: false, status: { groups }, hosts: [] } as unknown as ViewState);
  assert.equal(fake.recorded.messages.length, 1);
  assert.equal(fake.recorded.reloads, 0);
  t.mock.timers.tick(300);
  assert.equal(fake.recorded.reloads, 1);
});

// Demo data on: its accounts and its SSH host are made up. Claude Accounts…, Add Account…, the settings page's Accounts
// section and the default account's switch say so, as every other action does; nothing is asked here or of a host
test("with demo data on, the accounts and the default account's switch say so and do nothing", async () => {
  const fake = new FakeHost();
  const calls: unknown[] = [], state = demoState(1_800_000_000_000);
  const backend = { accounts: async (...args: unknown[]) => (calls.push(args), { ok: false, message: "x" }) } as unknown as Backend;
  const dash = { demo: true, currentHost: "build-server", state: () => state, refreshAll: () => void calls.push("refreshAll"), pollHost: async () => void calls.push("pollHost") } as unknown as Dashboard;
  const sw = new AccountSwitch(fake, new FakeEditor(), dash, { add: async () => undefined, manage: async () => undefined }, backend);
  const accounts = new Accounts(fake, backend, dash, new FakeTerminals(), sw);
  const group = state.status!.groups[0];
  for (const act of [() => accounts.manage(), () => accounts.add(), () => sw.switch(), () => sw.switchTo(group), () => sw.switchHost(group, true)]) {
    const said = fake.recorded.messages.length;
    await act();
    assert.deepEqual(fake.recorded.messages.slice(said).map((m) => m.text), [DEMO_ONLY], String(act));
  }
  const told: unknown[] = [];
  for (const ask of [{ act: "load", host: null }, { act: "load", host: "build-server" }, { act: "logout", host: "build-server", key: ".claude" }] as const)
    await accounts.page({ type: "accountsPage", ...ask } as AccountsAsk, (t) => told.push([t.on.map((o) => o.host), t.accounts, t.problem, t.busy]));
  assert.deepEqual(told, Array(3).fill([[null], null, DEMO_ONLY, false]));
  assert.deepEqual([calls, fake.recorded.picks, fake.recorded.inputs], [[], [], []]);
});
