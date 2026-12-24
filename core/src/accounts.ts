// The Claude accounts on this computer or an SSH host (the widget's
// accounts.py; a host's through remote.py --accounts, over ssh, with nothing
// installed there): add one (a ~/.claude-NAME folder that Claude's own login
// signs in, in a terminal), log in or out, remove one, its claude-NAME
// command, and make one the default (accountSwitch.ts). The login is
// Claude's: the extension never sees it.
//
// Two ways in: Claude Accounts… and Add Account… (quick picks: VS Code's, and the app's command menu), and the
// Agents page's Claude card (listOn, act and addNamed, which page() runs for it), as the Plasma
// widget's Accounts page. Both run the same flows: Make Default (this computer's), Log Out… and Remove… ask first with
// a modal message, and what accounts.py says is said the same way; Make Default on an SSH host or container the window
// isn't on runs at once (accounts.py --default there), as the widget's does.

import type { AccountSwitch } from "./accountSwitch";
import { CLAUDE_CODE } from "./agents";
import { noteAdded } from "./agents/choices";
import type { Backend } from "./agents/claudeCode/backend";
import { DEMO_ONLY, demoOnly, wordsFor } from "./clientWords";
import type { Dashboard } from "./dashboard";
import type { HostServices, PickItem } from "./host";
import { noLinks } from "./notify";
import type { Place, TerminalPort } from "./ports";
import { type Settings, settingsOf } from "./settings";
import { ADD_AGENT_ON } from "./shared/agentsAt";
import { asWords } from "./shared/dialogs";
import { accountCan, accountDetail, accountNameProblem, containerOf, hostLabel, hostWhere, machineStatus, unnamed } from "./shared/model";
import type { AccountAct, AccountAdd, AccountInfo, AccountsOn, Group, HostMessage, WebviewMessage } from "./shared/types";

// (an account and its line moved where the Agents page reads them too: shared/types.ts, shared/model.ts)
export type { AccountInfo } from "./shared/types";
export { accountDetail } from "./shared/model";

// The accounts on a machine as accounts.py --list --check said them last: linked, ~/.claude there is a link (plain
// claude follows the default); canDefault, Make Default can point something there; canCheck, Claude's own login runs
// there (the claude command is found); version, Claude Code's there ("": where it's installed doesn't say)
export interface AccountsListed { accounts: AccountInfo[]; linked: boolean; canDefault: boolean; canCheck: boolean; version: string }

// The Accounts section's asks and answers (shared/types.ts accountsPage)
export type AccountsAsk = Extract<WebviewMessage, { type: "accountsPage" }>;
export type AccountsTold = Extract<HostMessage, { type: "accountsPage" }>;

const ACTS: readonly string[] = ["default", "login", "logout", "remove", "hide", "show", "command", "noCommand"] satisfies AccountAct[];
// (Claude's own folder, ~/.claude: the first account's, by its key)
const FIRST_ACCOUNT = ".claude";
// (a machine's id as the page names it: null, or a host's or a container's, which page() finds among those shown)
const HOST_ID = /^[^\s\0]{1,300}$/;

// A page's accountsPage, as one the core takes: a machine (null: this computer) and load, an act on an account by its
// key, or add with a name, the account to share settings with and the command switch; else null. Whether the host is
// one shown and the key one of its accounts is page()'s and act()'s to find
export function accountsAsk(m: unknown): AccountsAsk | null {
  if (!m || typeof m !== "object") return null;
  const r = m as Record<string, unknown>;
  if (r.type !== "accountsPage") return null;
  const host = r.host === null ? null : typeof r.host === "string" && HOST_ID.test(r.host) ? r.host : undefined;
  if (host === undefined) return null;
  if (r.act === "load") return { type: "accountsPage", act: "load", host };
  if (typeof r.act === "string" && ACTS.includes(r.act) && typeof r.key === "string" && r.key.length > 0 && r.key.length <= 200)
    return { type: "accountsPage", act: r.act as AccountAct, host, key: r.key };
  const add = r.add as Record<string, unknown> | null | undefined;
  if (r.act === "add" && add && typeof add === "object" && typeof add.name === "string" && add.name.length <= 100
      && typeof add.shareFrom === "string" && add.shareFrom.length <= 200 && typeof add.command === "boolean")
    return { type: "accountsPage", act: "add", host, add: { name: add.name, shareFrom: add.shareFrom, command: add.command } };
  return null;
}

// The hosts and containers shown that answered their last check; the machines a page's "On:" offers: this computer first
type Shown = Pick<Dashboard, "demo" | "state">;
const answeringHosts = (dash: Shown) => (dash.demo ? [] : dash.state().hosts.filter((h) => h.result && !h.error));
export function machinesOn(dash: Shown): AccountsOn[] {
  return [
    { host: null, label: "This computer", container: false },
    ...answeringHosts(dash).map((h) => ({ host: h.name, label: hostLabel(h.name), container: !!containerOf(h.name) })),
  ];
}

type Item<T> = PickItem & { run?: T };

export class Accounts {
  private readonly settings: Settings; // (this window's)

  constructor(
    private host: HostServices,
    private backend: Backend,
    private dash: Dashboard,
    private terminals: TerminalPort,
    private switcher: AccountSwitch,
  ) {
    this.settings = settingsOf(host);
  }

  private linked = false; // ~/.claude is a link there: plain claude can follow the default
  private canDefault = false; // Make Default can point VS Code's Claude or plain claude somewhere there
  // (each machine's accounts as listed last, by its id, "" this computer's: what an act or an add of the settings
  // page's finds its account in, as the quick pick acts on the list it showed)
  private readonly listed = new Map<string, AccountsListed>();
  // (the settings page's: the list each machine waits for, one at a time; the machines an act or an add runs on)
  private readonly listing = new Map<string, Promise<AccountsListed | { problem: string }>>();
  private readonly acting = new Set<string>();

  // Where a terminal for host opens: here, in this window's host (Remote-SSH), or over ssh
  private place(host?: string): Place {
    if (!host) return { kind: "local" };
    return host === this.dash.currentHost ? { kind: "windowHost" } : { kind: "ssh", host };
  }

  private where(host?: string): string {
    return host ? ` ${hostWhere(host)}` : "";
  }

  private call(args: string[], host?: string): Promise<Record<string, any>> {
    return this.backend.accounts(host ? args : [...args, ...this.settings.configDirArgs()], host);
  }

  // The accounts of this computer (no host) or of an SSH host or container, Claude asked which are logged in
  // (accounts.py --list --check), or why not; kept as the machine's accounts listed last
  async listOn(host?: string): Promise<AccountsListed | { problem: string }> {
    const r = await this.call(["--list", "--check"], host);
    if (!r.ok || !Array.isArray(r.accounts))
      return { problem: `Couldn't list the Claude accounts${this.where(host)}: ${unnamed(host, r.message ?? "no answer")}` };
    const accounts = (r.accounts as unknown[]).filter((a): a is AccountInfo => !!a && typeof a === "object"
      && typeof (a as AccountInfo).key === "string" && typeof (a as AccountInfo).label === "string" && typeof (a as AccountInfo).folder === "string");
    const listed = { accounts, linked: r.linked === true, canDefault: r.canDefault !== false, canCheck: r.canCheck !== false, version: typeof r.version === "string" ? r.version : "" };
    this.listed.set(host ?? "", listed);
    return listed;
  }

  private async list(host?: string): Promise<AccountInfo[] | null> {
    const r = await this.host.progress({ where: "window", title: `Claude accounts${this.where(host)}…` }, () => this.listOn(host));
    if ("problem" in r) {
      this.fail(r.problem);
      return null;
    }
    this.linked = r.linked;
    this.canDefault = r.canDefault;
    return r.accounts;
  }

  // A machine's accounts as listed last, else listed now (none: why, said)
  private async known(host?: string, fail = this.fail): Promise<AccountsListed | null> {
    const listed = this.listed.get(host ?? "") ?? (await this.listOn(host));
    if (!("problem" in listed)) return listed;
    fail(listed.problem);
    return null;
  }

  // Why something didn't go, in a notification. What Add Agent… asks for too takes its own in its place (fail): its
  // window says it, over which no notification shows
  private readonly fail = (message: string): void => {
    this.host.log.warn(message);
    void this.host.message("error", noLinks(message));
  };

  // A login in a terminal of the host's (TerminalPort.run); one that didn't open is said (the app's: no terminal app
  // on the desktop, in jump.py's words). Whether it opened
  private async inTerminal(key: string, name: string, command: string, place: Place, fail = this.fail): Promise<boolean> {
    try {
      await this.terminals.run(key, name, command, place, { private: true });
      return true;
    } catch (e) {
      fail(`Couldn't open a terminal: ${e instanceof Error ? e.message : String(e)}`);
      return false;
    }
  }

  // What accounts.py said, as a message (and the dashboard looks again)
  private said(r: Record<string, any>, failure: string, host?: string, fail = this.fail): boolean {
    const message = String(r.message ?? "");
    if (r.ok) {
      if (message) void this.host.message("info", noLinks(message));
    } else fail(`${failure}: ${message || "no answer"}`);
    if (host) void this.dash.pollHost(host);
    else this.dash.refreshAll();
    return !!r.ok;
  }

  // The SSH hosts and containers the view shows that answered (a host down has no accounts to list; demo data's are made up)
  private shownHosts() {
    return answeringHosts(this.dash);
  }

  // This computer, or one of the SSH hosts the view shows
  private async machine(): Promise<{ host?: string } | undefined> {
    const hosts = this.shownHosts();
    if (!hosts.length) return {};
    const pick = await this.host.pick(
      [
        { label: "$(device-desktop) This computer", host: undefined as string | undefined },
        // (a container: its section's line, "podman · ubuntu:22.04 · on lab", as the hosts picker's)
        ...hosts.map((h) => ({
          label: `$(${containerOf(h.name) ? "package" : "server"}) ${hostLabel(h.name)}`,
          description: containerOf(h.name) ? (h.name === this.dash.currentHost ? "this window's container" : asWords(h.detail ?? ""))
            : h.name === this.dash.currentHost ? "this window's host" : "over ssh",
          host: h.name as string | undefined,
        })),
      ],
      { title: "Claude Accounts", placeHolder: "Whose accounts? A host's go over ssh; nothing is installed there" },
    );
    return pick ? { host: pick.host } : undefined;
  }

  async manage(): Promise<void> {
    if (demoOnly(this.dash, this.host)) return;
    const on = await this.machine();
    if (!on) return;
    const host = on.host;
    const accounts = await this.list(host);
    if (!accounts) return;
    const items: Item<() => Promise<void>>[] = [
      { label: "$(person-add) Add Account…", detail: "A ~/.claude-NAME folder, signed in with Claude's own login", run: () => this.add(accounts, host) },
      { label: `Accounts${host ? ` ${hostWhere(host)}` : " on this computer"}`, separator: true },
      ...accounts.map((a) => ({
        label: `$(${a.loggedIn ? "account" : "circle-slash"}) ${asWords(a.label)}`,
        description: asWords(a.folder),
        detail: asWords(accountDetail(a, this.host.environment.client)),
        run: () => this.actionsFor(a, host, accounts),
      })),
    ];
    const pick = await this.host.pick(items, {
      title: `Claude Accounts${this.where(host)}`,
      placeHolder: "Add an account, or pick one to sign in or out, make it the default, remove it, …",
    });
    if (pick?.run) await pick.run();
  }

  private async actionsFor(a: AccountInfo, host: string | undefined, all: AccountInfo[]): Promise<void> {
    const items: Item<() => Promise<void>>[] = [];
    if (!a.loggedIn)
      items.push({ label: "$(sign-in) Sign In…", detail: "A terminal with Claude's own login: sign in in your browser", run: () => this.login(a.key, host) });
    else if (this.canDefault && (!a.default || (this.linked && !a.main))) {
      const { claude, usage } = wordsFor(this.host);
      const app = this.host.environment.client === "app";
      items.push({
        label: "$(star-full) Make Default",
        detail: `Listed first${usage}` + (this.linked
          ? (app ? "; plain claude (~/.claude) runs on it" : `; ${claude} and plain claude (~/.claude) run on it`)
          : (app ? " (plain claude stays on ~/.claude, a folder)" : `; ${claude} runs on it (plain claude stays on ~/.claude, a folder)`)),
        run: () => this.makeDefault(a, host),
      });
    }
    if (a.commandName)
      items.push(
        a.command
          ? { label: `$(terminal) Remove the ${asWords(a.commandName)} Command`, run: () => this.command(a, false, host) }
          : {
              label: `$(terminal) Add a ${asWords(a.commandName)} Command`,
              detail: `In ~/.local/bin${this.where(host)}: runs Claude on this account in any terminal`,
              run: () => this.command(a, true, host),
            },
      );
    if (a.loggedIn)
      items.push({
        label: "$(sign-out) Sign Out…",
        detail: a.chats > 0 ? "Close its chats first: they'd lose the login" : "Claude deletes this account's login",
        run: () => this.logout(a, host),
      });
    // An account you don't use, out of the view (never the default, nor the last one shown)
    if (a.hidden)
      items.push({ label: "$(eye) Show", detail: "Listed in the view again, with its usage and recent chats", run: () => this.hide(a, false, host) });
    else if (!a.default && all.length > 1 && all.some((o) => o !== a && !o.hidden))
      items.push({
        label: "$(eye-closed) Hide",
        detail: `Out of ${wordsFor(this.host).hiddenFrom}; Talpy Den stops reading it, and it shows again while one of its chats runs`,
        run: () => this.hide(a, true, host),
      });
    items.push({ label: "$(trash) Remove…", detail: a.notRemovable ? asWords(a.notRemovable) : "Signs out and moves the folder to the Trash", run: () => this.remove(a, host) });
    const pick = await this.host.pick(items, { title: `${a.label} (${a.folder}${this.where(host)})`, placeHolder: accountDetail(a, this.host.environment.client) });
    if (pick?.run) await pick.run();
  }

  // The Agents page's buttons on an account (by its key, among the machine's accounts listed last), through the
  // quick pick's flows: Make Default (the app's asks first), Log In… (Claude's login in a terminal), Log Out… and
  // Remove… (ask first, and say why not while chats run or accounts.py won't let it go), Hide and Show, and its
  // claude-NAME command. One the widget's page wouldn't offer now (shared/model.ts accountCan) does nothing. With no
  // account there yet, Sign In… on ~/.claude is the first one's (Add Agent…'s Claude Code)
  async act(act: AccountAct, key: string, host?: string, fail = this.fail): Promise<void> {
    const listed = await this.known(host, fail);
    if (act === "login" && key === FIRST_ACCOUNT && listed && !listed.accounts.length && listed.canCheck) {
      await noteAdded(this.host, CLAUDE_CODE.id);
      return this.login(key, host, fail);
    }
    const a = listed?.accounts.find((o) => o.key === key);
    if (!listed || !a) return;
    if (act === "logout") return a.loggedIn ? this.logout(a, host) : undefined;
    if (act === "remove") return this.remove(a, host);
    if (!accountCan(a, listed.accounts, listed)[act]) return;
    switch (act) {
      case "default":
        return this.makeDefault(a, host);
      case "login":
        return this.login(a.key, host, fail);
      case "hide":
      case "show":
        return this.hide(a, act === "hide", host);
      case "command":
      case "noCommand":
        return this.command(a, act === "command", host);
    }
  }

  // What the Agents page's Claude card asks (DashboardPages), answered to it
  // (tell): the machines it offers ("On:": this computer, and each SSH host and container the view shows that answered),
  // and the accounts on the one it shows, listed again for each load (as the section comes into view, a machine
  // picked, the window focused again after a login in the browser: never on a timer) and after each act or add, which
  // runs one at a time on a machine (busy, its buttons off, till it's done and listed again; another machine's, picked
  // meanwhile, aren't). A host that isn't shown is answered with why; nothing runs for it. The answer to an add or a
  // sign-in says why it didn't go (failed, "": it did)
  async page(ask: AccountsAsk, tell: (m: AccountsTold) => void): Promise<void> {
    const on = this.on();
    const host = ask.host ?? undefined;
    const id = host ?? "";
    const answer = (got: AccountsListed | { problem: string } | undefined, busy: boolean): AccountsTold => {
      const listed = got && !("problem" in got) ? got : undefined;
      return {
        type: "accountsPage", host: ask.host, on: this.on(), accounts: listed?.accounts ?? null, linked: listed?.linked ?? false,
        canDefault: listed?.canDefault ?? false, canCheck: listed?.canCheck ?? true, version: listed?.version ?? "", busy, ...(got && "problem" in got ? { problem: got.problem } : {}),
      };
    };
    if (this.dash.demo) return tell(answer({ problem: DEMO_ONLY }, false)); // (nothing is listed or done, here or on a host)
    if (ask.host !== null && !on.some((o) => o.host === ask.host))
      return tell(answer({ problem: `${hostLabel(ask.host)} ${this.dash.state().hosts.some((h) => h.name === ask.host) ? "didn't answer its last check" : "isn't one of the hosts shown now"}` }, false));
    if (ask.act === "load") {
      const listed = await this.listingOn(host, false);
      return tell(answer(listed, this.acting.has(id)));
    }
    if (this.acting.has(id)) return; // (one at a time on a machine: the page's buttons are off meanwhile)
    this.acting.add(id);
    const told = ask.act === "add" || ask.act === "login";
    let failed = "";
    const fail = (message: string): void => {
      this.host.log.warn(message);
      failed = message;
    };
    try {
      tell(answer(this.listed.get(id), true));
      if (ask.act === "add") await this.addNamed(ask.add, host, fail);
      else await this.act(ask.act, ask.key, host, told ? fail : undefined);
    } catch (e) {
      fail(`accounts: ${ask.act} failed: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      this.acting.delete(id);
    }
    tell({ ...answer(await this.listingOn(host, true), false), ...(told ? { failed } : {}) });
  }

  // The machines the settings page's "On:" offers
  private on(): AccountsOn[] {
    return machinesOn(this.dash);
  }

  // A machine's accounts listed for the settings page: one list at a time for it (a load while one runs gets that
  // one's answer); fresh, after an act: a new one, once the one running is done (it may have begun before the act)
  private listingOn(host: string | undefined, fresh: boolean): Promise<AccountsListed | { problem: string }> {
    const id = host ?? "";
    const running = this.listing.get(id);
    if (running && !fresh) return running;
    const next = (running ?? Promise.resolve()).then(() => this.listOn(host))
      .catch((e: unknown) => ({ problem: `Couldn't list the Claude accounts${this.where(host)}: ${e instanceof Error ? e.message : String(e)}` }));
    this.listing.set(id, next);
    void next.then(() => {
      if (this.listing.get(id) === next) this.listing.delete(id);
    });
    return next;
  }

  async add(known?: AccountInfo[], host?: string): Promise<void> {
    if (demoOnly(this.dash, this.host)) return;
    const accounts = known ?? (await this.list(host));
    if (!accounts) return;
    // (no Claude Code there to sign in with: said before anything is asked or made; Add Agent… installs it)
    if (this.listed.get(host ?? "")?.canCheck === false) {
      const install = await this.host.message("info", noLinks(`Claude Code isn't installed ${host ? hostWhere(host) : "on this computer"}.`), {}, "Add Agent…");
      return install ? this.host.openSettings(`${ADD_AGENT_ON}${host ?? ""}`) : undefined;
    }
    const folders = accounts.map((a) => a.folder);
    const name = (
      await this.host.input({
        title: `Add a Claude Account${this.where(host)} (1/3)`,
        prompt: "Its name. The account's folder is ~/.claude-NAME.",
        placeHolder: "e.g. work",
        validateInput: (v) => accountNameProblem(v.trim(), folders) || null,
      })
    )?.trim();
    if (!name) return;
    const share = await this.host.pick(
      [
        ...accounts.map((a) => ({ label: `Shared with ${asWords(a.label)}`, description: asWords(a.folder), key: a.key })),
        { label: "Claude's defaults, nothing shared", description: "a fresh folder", key: "" },
      ],
      {
        title: `Add a Claude Account${this.where(host)} (2/3): settings`,
        placeHolder:
          "Shared: settings.json (your status line), CLAUDE.md, keybindings, your own skills, agents, commands and rules are linked. The login, MCP servers, plugins stay per account.",
      },
    );
    if (!share) return;
    const command = await this.host.pick(
      [
        { label: `Add a claude-${name} command`, description: "in ~/.local/bin: runs Claude on the account in any terminal", on: true },
        { label: "No command", on: false },
      ],
      { title: `Add a Claude Account${this.where(host)} (3/3)` },
    );
    if (!command) return;
    await this.added(name, share.key, command.on, host);
  }

  // The Agents page's Add and Log In…: what Add Account… asks for, given at once (a name with no problem, an account
  // of the machine's to share settings with, or "" for none), then added and its login opened, as add() does (its
  // message names the card's Make Default, not the quick pick's)
  async addNamed(add: AccountAdd, host?: string, fail = this.fail): Promise<void> {
    const listed = await this.known(host, fail);
    if (!listed) return;
    const name = add.name.trim();
    const problem = accountNameProblem(name, listed.accounts.map((a) => a.folder));
    if (problem) return fail(`Couldn't add ${name || "the account"}: ${problem}`);
    if (add.shareFrom && !listed.accounts.some((a) => a.key === add.shareFrom))
      return fail(`Couldn't add ${name}: the account to share settings with isn't there anymore`);
    await this.added(name, add.shareFrom, add.command, host, true, fail);
  }

  // add()'s and addNamed()'s last two steps: the account added (accounts.py --add), then its login in a terminal; onPage:
  // added from the settings page's Accounts section, where its Make Default is on its card
  private async added(name: string, shareFrom: string, command: boolean, host?: string, onPage = false, fail = this.fail): Promise<void> {
    const r = await this.call(
      ["--add", name, ...(shareFrom ? ["--share-from", shareFrom] : []), ...(command ? ["--command"] : []), "--print-command"],
      host,
    );
    if (!this.said(r, `Couldn't add ${name}`, host, fail) || typeof r.command !== "string") return;
    await noteAdded(this.host, CLAUDE_CODE.id);
    if (!(await this.inTerminal(`login|${host ?? ""}|${r.key}`, `sign in to ${name}`, r.command, this.place(host), fail))) return;
    void this.host.message("info",
      noLinks(
        (host
          ? `Sign in to ${name} ${hostWhere(host)} in the terminal: open the address Claude shows in your browser, sign in with the other account, and paste the code you get back.`
          : `Sign in to ${name} in the terminal: your browser opens, sign in there with the other account.`) +
          (onPage ? " Afterwards, Make Default on its card makes it the account " : ` Afterwards, Claude Accounts → ${name} → Make Default makes it the account `) +
          (this.host.environment.client === "app" ? "plain claude runs on." : `${wordsFor(this.host).claude} and plain claude run on.`),
      ),
    );
  }

  private async login(key: string, host?: string, fail = this.fail): Promise<void> {
    const r = await this.call(["--login", key, "--print-command"], host);
    if (!r.ok || typeof r.command !== "string") return fail(`Couldn't sign in: ${String(r.message ?? "no answer")}`);
    await this.inTerminal(`login|${host ?? ""}|${key}`, "sign in", r.command, this.place(host), fail);
  }

  private async logout(a: AccountInfo, host?: string): Promise<void> {
    if (a.chats > 0) return this.fail(`${a.chats === 1 ? "A chat runs" : `${a.chats} chats run`} on ${a.label}: close them first, they'd lose the login.`);
    const ok = await this.host.message("warning",
      `Sign out of ${a.label}${this.where(host)}?`,
      { modal: true, detail: "Claude deletes its login (claude auth logout). Its chats and history stay, and Sign In signs it in again, also with another account." },
      "Sign Out",
    );
    if (ok === "Sign Out") this.said(await this.call(["--logout", a.key], host), `Couldn't sign out of ${a.label}`, host);
  }

  private async remove(a: AccountInfo, host?: string): Promise<void> {
    if (a.notRemovable) return this.fail(`${a.label}${this.where(host)} isn't removed: ${a.notRemovable}`);
    const ok = await this.host.message("warning",
      `Remove ${a.label}${this.where(host)}?`,
      {
        modal: true,
        detail: `It signs out, then moves “${a.folder.replace(/”/g, "\\u201d")}” to the Trash${host ? ` of ${hostLabel(host)}` : ""} with its chats, history and settings (restore it from there if you change your mind). Chats shared with your other accounts stay on them.${a.handOver ? ` ${a.handOver}` : ""}`,
      },
      "Remove",
    );
    if (ok === "Remove") this.said(await this.call(["--remove", a.key], host), `Couldn't remove ${a.label}`, host);
  }

  private async hide(a: AccountInfo, hide: boolean, host?: string): Promise<void> {
    this.said(await this.call([hide ? "--hide" : "--show", a.key], host), `Couldn't ${hide ? "hide" : "show"} ${a.label}`, host);
  }

  private async command(a: AccountInfo, on: boolean, host?: string): Promise<void> {
    this.said(await this.call([on ? "--command" : "--no-command", a.key], host), `Couldn't change ${a.commandName}`, host);
  }

  // This computer's default: VS Code's Claude and plain claude (the switch,
  // which reloads the window; the app's, accounts.py --default). This window's
  // host: Claude Code there (a machine setting) and the host's ~/.claude.
  // Another host: accounts.py there does it all, its VS Code server's settings included.
  private async makeDefault(a: AccountInfo, host?: string): Promise<void> {
    const status = machineStatus(this.dash.state(), host);
    // (a hidden one too: made the default, it shows again)
    const group: Group | undefined = [...(status?.groups ?? []), ...(status?.hiddenGroups ?? [])].find((g) =>
      g.profileKeys.includes(a.key),
    );
    if (!host || host === this.dash.currentHost) {
      if (!group) return this.fail(`${a.label} isn't in the list yet: try again in a moment.`);
      if (host) {
        if (await this.switcher.switchHost({ ...group, host }, true))
          void this.host.message("info", noLinks(`${a.label} is the default account ${hostWhere(host)} now.`));
        return;
      }
      return this.switcher.switchTo(group);
    }
    this.said(await this.call(["--default", a.key], host), `Couldn't make ${a.label} the default`, host);
  }
}
