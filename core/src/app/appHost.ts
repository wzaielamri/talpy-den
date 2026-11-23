// The app's HostServices: what the core asks of the app, decided here and done through its shell (appShell.ts). It
// behaves as VS Code's window does, with differences only where the app has no VS Code:
// - Dialogs (picks, input boxes, message boxes, toasts) are drawn by the app's pages (dialogs.ts), in the window you
//   look at, else in the dashboard, brought up: a dialog asks for an answer, so it goes where you'll see it.
// - A toast (a message that isn't modal) shows in the window you look at, as VS Code's shows in its focused window
//   (a window of the app focused with no page yet: in the dashboard, not brought up). With no window of the app
//   focused, it's a desktop notification, its buttons the notification's actions (the app lives in the tray: a toast
//   there is one nobody sees), gone after the time its toast would show (TOAST_MS; a sticky one stays). With no
//   notification server, a toast in the dashboard, not brought up: it's there when you open it. A notification you
//   closed is no answer, as a toast closed is; one that expired stays open (DesktopNotifications).
// - Away is the screen locked (awayMinutes' description in the app): inUse is "the screen isn't locked", since window
//   focus can't say you're there when the app is in the tray. VS Code's is a window in use.
// - The app has no folders open, no remote, no Claude Code panel to reload.
// - Open Settings shows the app's settings page (the dashboard's, vscode/webview/components/SettingsPage.tsx) in place of
//   VS Code's Settings editor. Its rows (appSettings) go to each page as it opens, and to every page after each change
//   of what the file says (a page's, another program's, a key set or unset with no value changed, the file broken or
//   fixed: one post a turn, whatever came in it) and as the page is shown. A page's value is written as VS Code's Settings editor writes one: refused with why where the setting
//   doesn't take it, and the setting reset where it's the default (===: a list never is).
// - The app's commands (commands.ts): each page is told them (appCommands) as it opens, and again when what shows
//   changes (the window's context, as the tray's view has it, and the settings; its command menu's history): the command
//   menu's in the dashboard and in a chat window, the dashboard's toolbar and its … menu. A command a page runs goes to
//   runCommand (the app's: commands.ts runAppCommand); one run from the command menu is remembered first, the last
//   first, in the app's state, as VS Code keeps its command history for every window.
// - Show Log shows the app's log in the dashboard (its log panel): every line it keeps, then each new one as it comes.
// What an app page posts that is the host's comes to receive (the shell routes it here, never to the session).

import { randomUUID } from "node:crypto";
import { Emitter, type Disposable } from "../events";
import type {
  ChooseOptions, HostServices, InputOptions, MessageLevel, MessageOptions, PickItem, PickOptions, QuickPick, QuickPickOptions, WindowFolder,
} from "../host";
import type { LockState } from "../platform/linux/lock";
import type { Notices } from "../platform/linux/notifications";
import type { AppCommandItem, AppHostMessage, AppPageMessage } from "../shared/app";
import { isDialogPageMessage, TOAST_MS, toastSticky, type DialogHostMessage, type DialogPageMessage } from "../shared/dialogs";
import type { AppShell, AppTarget } from "./appShell";
import { type AppCommand, remember, shownCommands, viewTitle } from "./commands";
import { Dialogs, type DialogTarget } from "./dialogs";
import { safeExternal } from "./links";
import { defaultFor, problemWith, SETTINGS, specOf, type SettingSpec } from "./schema";
import type { SettingsFile } from "./settingsFile";
import type { StateFile } from "./stateFile";

export interface AppHostOptions {
  settings: SettingsFile;
  state: StateFile;
  notifications: Notices;
  lock: LockState;
  variables: NodeJS.ProcessEnv;
  runCommand?: (id: string) => void;
}

const SEPARATOR = " — "; // (the Notifier writes `${title} — ${body}`, and gives the title apart: MessageOptions.title)
const RECENT_COMMANDS = "app.recentCommands"; // (the state's key of the command menu's history)
const APP_NAME = "Talpy Den";

// The settings the app's settings page shows
const shownInApp = (spec: SettingSpec): boolean => !spec.clients || spec.clients.includes("app");

// A command as a page shows it
const itemOf = (c: AppCommand): AppCommandItem => ({ id: c.id, title: c.title, category: c.category, ...(c.icon ? { icon: c.icon } : {}) });

// A notification's summary and body from a toast's text: its title (MessageOptions.title, which the text starts with)
// and the rest after ` — `; with none, the app's name and all of the text (never cut where it holds a ` — `: a chat's
// name may)
function noticeText(text: string, title: string | undefined): { summary: string; body: string } {
  if (title && text.startsWith(title)) {
    const rest = text.slice(title.length);
    return { summary: title, body: rest.startsWith(SEPARATOR) ? rest.slice(SEPARATOR.length) : rest.trimStart() };
  }
  return { summary: APP_NAME, body: text };
}

// A scheme to name a refused link by in the log (never the rest of it)
function schemeOf(url: string): string {
  const scheme = /^([a-z][a-z0-9+.-]{0,31}):/i.exec(url);
  return scheme ? `a ${scheme[1].toLowerCase()}: link` : "a link with no scheme";
}

// A shell's page as the host's dialogs see it: what they post goes to the page (silent once it's gone), and its
// answers are what the shell routed to receive from it
class Page implements DialogTarget {
  private readonly received = new Emitter<DialogPageMessage>();
  private readonly closed = new Emitter<void>();
  private gone = false;
  readonly onDidReceive = this.received.event;
  readonly onDidClose = this.closed.event;

  constructor(private readonly target: DialogTarget) {}

  post(m: DialogHostMessage): void {
    if (!this.gone) this.target.post(m);
  }

  hear(m: DialogPageMessage): void {
    if (!this.gone) this.received.fire(m);
  }

  close(): void {
    if (this.gone) return;
    this.gone = true;
    this.closed.fire(undefined);
    this.received.dispose();
    this.closed.dispose();
  }
}

export class AppHost implements HostServices, Disposable {
  runCommand?: (id: string) => void; // set by the app once its session is there
  readonly settings: SettingsFile;
  readonly state: StateFile;
  readonly environment: HostServices["environment"];
  readonly focus: HostServices["focus"];
  readonly log: HostServices["log"];
  readonly clipboard: HostServices["clipboard"];
  readonly onDidChangeWorkspaceFolders = (() => ({ dispose: () => undefined })) as HostServices["onDidChangeWorkspaceFolders"];

  private readonly pages = new Map<DialogTarget, { page: Page; closing: Disposable }>();
  private readonly here: Dialogs; // (the window you look at, else the dashboard, brought up)
  private readonly quiet: Dialogs; // (the dashboard, not brought up)
  private readonly notifications: Notices;
  private readonly focusChanged = new Emitter<boolean>();
  private readonly useChanged = new Emitter<boolean>();
  private readonly subscriptions: Disposable[];
  private settingsTold: { timer: NodeJS.Immediate; problems: Record<string, string> } | undefined; // (a post of appSettings to come)
  private commandsTold = ""; // (the appCommands every page was last told, as JSON)
  private logPage: { page: AppTarget; closing: Disposable } | undefined; // (the dashboard's page showing the log: new lines follow)
  private logMore: { lines: string[]; timer: NodeJS.Immediate } | undefined; // (new lines to post, once this turn is over)
  private disposed = false;

  constructor(private readonly shell: AppShell, o: AppHostOptions) {
    this.settings = o.settings;
    this.state = o.state;
    this.notifications = o.notifications;
    this.runCommand = o.runCommand;
    this.environment = { client: "app", web: false, sessionId: randomUUID(), variables: o.variables };
    const lock = o.lock;
    this.focus = {
      get focused() {
        return shell.focused;
      },
      get inUse() {
        return !lock.locked;
      },
      onDidChange: this.focusChanged.event,
      onDidChangeUse: this.useChanged.event,
    };
    this.log = {
      info: (m) => shell.log("info", m),
      warn: (m) => shell.log("warn", m),
      error: (m) => shell.log("error", m),
    };
    this.clipboard = { read: () => shell.clipboard.read(), write: (text) => shell.clipboard.write(text) };
    this.here = new Dialogs(async (modal) => {
      const focused = this.focusedPage();
      if (focused || !modal) return focused;
      return this.page(await shell.dashboardTarget(true));
    });
    this.quiet = new Dialogs(async () => this.page(await shell.dashboardTarget(false)));
    // (for one change of the focus, onDidChange before onDidChangeUse, as host.ts says; a lock change, the use alone)
    let focused = shell.focused;
    this.subscriptions = [
      shell.onDidChangeFocus(() => {
        if (shell.focused !== focused) {
          focused = shell.focused;
          this.focusChanged.fire(focused);
        }
        this.useChanged.fire(this.focus.inUse);
      }),
      lock.onDidChange(() => this.useChanged.fire(this.focus.inUse)),
      // (the settings page's rows and the commands: to each page as it opens; to every page after each change of the
      // file, and of what shows the commands)
      shell.onDidOpenPage((page) => {
        page.post(this.appSettings({}));
        page.post(this.appCommands());
      }),
      o.settings.onDidChange(() => {
        this.tellSettings();
        this.tellCommands();
      }),
      o.settings.onDidChangeFile(() => this.tellSettings()),
      shell.onDidChangeView(() => this.tellCommands()),
      shell.onDidLog((line) => this.logged(line)),
    ];
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    for (const s of this.subscriptions) s.dispose();
    if (this.settingsTold) clearImmediate(this.settingsTold.timer);
    this.settingsTold = undefined;
    if (this.logMore) clearImmediate(this.logMore.timer);
    this.logMore = undefined;
    this.logPage?.closing.dispose();
    this.logPage = undefined;
    this.here.dispose();
    this.quiet.dispose();
    for (const { page, closing } of this.pages.values()) {
      closing.dispose();
      page.close();
    }
    this.pages.clear();
    this.focusChanged.dispose();
    this.useChanged.dispose();
  }

  // A modal message box of the host's is open on target (the app's window keys and its close wait for it, as VS Code's
  // dialog holds VS Code's)
  modalOpen(target: DialogTarget): boolean {
    const page = this.pages.get(target)?.page;
    return !!page && (this.here.modalOn(page) || this.quiet.modalOn(page));
  }

  // A page's app message: a dialog's answer to its dialogs, the rest to what the app does with it
  receive(m: AppPageMessage, from: DialogTarget): void {
    if (this.disposed) return;
    if (isDialogPageMessage(m)) {
      this.pages.get(from)?.page.hear(m); // (none: no dialog of the host's is open there)
      return;
    }
    switch (m.type) {
      case "appSetting":
        void this.setting(m.key, m.value);
        break;
      case "appCommand":
        // (run from the command menu: remembered first, as VS Code's palette remembers a command it runs)
        if (m.palette) void this.recall(remember(this.recent(), m.id));
        if (this.runCommand) this.runCommand(m.id);
        else this.shell.log("warn", "A command came before the app's session was there");
        break;
      case "appForget":
        void this.recall(this.recent().filter((id) => id !== m.id));
        break;
      case "appShow":
        if (m.what === "log") void this.showLog();
        else {
          if (m.what === "settings") this.tellSettings();
          void this.shell.showDashboard({ what: m.what });
        }
        break;
    }
  }

  async message<A extends string | { title: string }>(level: MessageLevel, text: string, options?: MessageOptions, ...actions: A[]): Promise<A | undefined> {
    if (options?.modal || this.focusedPage()) return this.here.message(level, text, options, ...actions);
    // (a window of the app has the focus, with no page to show it: the dashboard's, where it waits)
    if (this.shell.focused) return this.quiet.message(level, text, options, ...actions);
    const titles = actions.map((a) => (typeof a === "string" ? a : a.title));
    const expireMs = toastSticky({ kind: "message", level, actions: titles }) ? 0 : TOAST_MS[level];
    const answer = await this.notifications.show({ ...noticeText(text, options?.title), actions: titles, expireMs });
    if (answer === "unshown") return this.quiet.message(level, text, options, ...actions);
    if (answer === null || !Number.isInteger(answer) || answer < 0 || answer >= actions.length) return undefined;
    return actions[answer];
  }

  pick<T extends PickItem>(items: readonly T[], options?: PickOptions): Promise<T | undefined> {
    return this.here.pick(items, options);
  }

  pickMany<T extends PickItem>(items: readonly T[], options?: PickOptions): Promise<T[] | undefined> {
    return this.here.pickMany(items, options);
  }

  quickPick<T extends PickItem>(options: QuickPickOptions): QuickPick<T> {
    return this.here.quickPick(options);
  }

  input(options?: InputOptions): Promise<string | undefined> {
    return this.here.input(options);
  }

  choose(options: ChooseOptions): Promise<string[] | undefined> {
    return this.shell.choose(options);
  }

  // In the window you look at (VS Code: its status bar, or a toast); with none, the task runs and nothing shows
  progress<R>(options: { where: "window" | "notification"; title: string }, task: () => Promise<R>): Promise<R> {
    return this.here.progress(options, task);
  }

  // In the window you look at (VS Code: its status bar); with none, only the log
  statusMessage(text: string, ms: number): void {
    if (this.focusedPage()) this.here.statusMessage(text, ms);
    else this.shell.log("info", text);
  }

  async openExternal(url: string): Promise<boolean> {
    const safe = safeExternal(url);
    if (safe !== null) return this.shell.openUrl(safe);
    this.shell.log("warn", `Not opened in the browser: ${schemeOf(url)} (only http and https open there)`);
    return false;
  }

  openFile(path: string): Promise<void> {
    return this.shell.openPath(path);
  }

  revealFile(path: string): Promise<void> {
    return this.shell.showItemInFolder(path);
  }

  // The settings page, the settings told as they are now first (a change the folder's watch missed is in them)
  openSettings(query: string): Promise<void> {
    this.tellSettings();
    return this.shell.showDashboard({ what: "settings", key: query });
  }

  showView(): Promise<void> {
    return this.shell.showDashboard();
  }

  // Show Log: the dashboard brought up with its log panel, every line the log keeps; then each new line follows
  async showLog(): Promise<void> {
    const page = await this.shell.dashboardTarget(true);
    if (this.disposed) return;
    if (this.logPage?.page !== page) {
      this.logPage?.closing.dispose();
      const closing = page.onDidClose(() => {
        if (this.logPage?.page !== page) return;
        this.logPage = undefined;
        closing.dispose();
      });
      this.logPage = { page, closing };
    }
    if (this.logMore) clearImmediate(this.logMore.timer);
    this.logMore = undefined;
    page.post({ type: "appLog", lines: this.shell.logLines() });
    await this.shell.showDashboard({ what: "log" });
  }

  // (the app has no Claude Code panel: the account switched to is read as its chats run)
  async reloadWindow(): Promise<void> {
    this.shell.log("info", "nothing to reload in the app");
  }

  workspaceFolders(): readonly WindowFolder[] {
    return [];
  }

  // The page of the window with the focus, as the host's dialogs see it (none: no window of the app has it)
  private focusedPage(): Page | undefined {
    const target = this.shell.focused ? this.shell.focusedTarget() : undefined;
    return target && this.page(target);
  }

  // A shell's page as the host's dialogs see it: one for each page, until the page goes (closed, or reloaded: the next
  // dialog there gets a new one)
  private page(target: DialogTarget): Page {
    const known = this.pages.get(target);
    if (known) return known.page;
    const page = new Page(target);
    const closing = target.onDidClose(() => {
      if (this.pages.get(target)?.page !== page) return;
      this.pages.delete(target);
      closing.dispose();
      page.close();
    });
    this.pages.set(target, { page, closing });
    return page;
  }

  // A new line of the log: to the page showing it, with the others of this turn (none: nobody asked for the log)
  private logged(line: string): void {
    if (this.disposed || !this.logPage) return;
    if (this.logMore) {
      this.logMore.lines.push(line);
      return;
    }
    const more = { lines: [line], timer: setImmediate(() => {
      this.logMore = undefined;
      if (!this.disposed) this.logPage?.page.post({ type: "appLog", lines: more.lines, more: true });
    }) };
    this.logMore = more;
  }

  // The command menu's history (the ids run from it lately, the last first), and the history written, every page told
  private recent(): string[] {
    const kept = this.state.get<unknown>(RECENT_COMMANDS, []);
    return Array.isArray(kept) ? kept.filter((id): id is string => typeof id === "string") : [];
  }

  private async recall(recent: string[]): Promise<void> {
    try {
      await this.state.update(RECENT_COMMANDS, recent.length ? recent : undefined);
    } catch (error) {
      this.shell.log("warn", `The command menu's history wasn't kept: ${(error as Error).message}`);
    }
    this.tellCommands();
  }

  // The app's commands as they show now: by the window's context (the tray's view), the settings, the history
  private appCommands(): Extract<AppHostMessage, { type: "appCommands" }> {
    const context = this.shell.view?.context ?? {};
    const { toolbar, menu } = viewTitle(context, this.settings);
    return {
      type: "appCommands",
      palette: shownCommands(context, this.settings, false).map(itemOf),
      inChat: shownCommands(context, this.settings, true).map(itemOf),
      recent: this.recent(),
      toolbar: toolbar.map(itemOf),
      menu: menu.map((group) => group.map(itemOf)),
    };
  }

  // Every page told the commands, when they changed since it was told them last
  private tellCommands(): void {
    if (this.disposed) return;
    const m = this.appCommands();
    const told = JSON.stringify(m);
    if (told === this.commandsTold) return;
    this.commandsTold = told;
    this.shell.post(m);
  }

  // An app page's value for a setting: written when it's one the setting takes, else refused with why, and nothing
  // written (undefined: back to the default; the default itself, ===, too, as VS Code's Settings editor resets a
  // setting set back to it). Every page is told what is then, the change done or not (a value set as it was changes
  // nothing the file says, and the page drew it as you set it)
  private async setting(key: string, value: unknown): Promise<void> {
    const spec = specOf(key);
    let problem = !spec || !shownInApp(spec) ? `${key} isn't a setting of the app` : value === undefined ? null : problemWith(spec, value);
    if (problem === null) {
      try {
        await this.settings.update(key, spec && value === defaultFor(spec, "app") ? undefined : value);
      } catch (error) {
        problem = (error as Error).message;
      }
    }
    this.tellSettings(problem === null ? {} : { [key]: problem });
  }

  // Every page told the settings page's rows, once this turn is over (what changed in it, and why each value a page set
  // in it was refused, in one post)
  private tellSettings(problems: Record<string, string> = {}): void {
    if (this.disposed) return;
    if (this.settingsTold) {
      Object.assign(this.settingsTold.problems, problems);
      return;
    }
    const told = { problems: { ...problems }, timer: setImmediate(() => {
      this.settingsTold = undefined;
      if (!this.disposed) this.shell.post(this.appSettings(told.problems));
    }) };
    this.settingsTold = told;
  }

  // The settings page's rows as they are now, with problems: why a value a page set was refused, by key
  private appSettings(problems: Record<string, string>): AppHostMessage {
    const broken = this.settings.broken; // (first: the file read again, if it changed)
    const settings = SETTINGS.filter(shownInApp);
    const values = Object.fromEntries(settings.map((spec) => [spec.key, this.settings.get<unknown>(spec.key, undefined)]));
    const set = settings.filter((spec) => this.settings.inspect(spec.key) !== undefined).map((spec) => spec.key);
    return { type: "appSettings", settings: [...settings], values, set, broken, problems };
  }
}
