// The app's HostServices: what the core asks of the app, decided here and done through its shell (appShell.ts). It
// behaves as VS Code's window does, with differences only where the app has no VS Code:
// - Dialogs (picks, input boxes, message boxes, toasts) are drawn by the app's pages (dialogs.ts), in the window you
//   look at, else in the dashboard, brought up: a dialog asks for an answer, so it goes where you'll see it.
// - A toast (a message that isn't modal) shows in the window you look at, as VS Code's shows in its focused window
//   (a window of the app focused with no page yet: in the dashboard, not brought up). With no window of the app
//   focused, it's a desktop notification, its buttons the notification's actions (the app lives in the tray: a toast
//   there is one nobody sees), gone after the time its toast would show (TOAST_MS; a sticky one stays). With no
//   notification server, a toast in the dashboard, not brought up: it's there when you open it. A notification you
//   closed is no answer, as a toast closed is; one that expired stays open (DesktopNotifications). A chat's
//   notification (notice) is shown the same way, with the Plasma widget's touches on the desktop: one per chat (its
//   next one in place of the last, a waiting one withdrawn once the chat stops waiting), Talpy in a pose, and KDE's
//   reply field. Another agent's chat's waiting one still open as the app quits is closed then: its buttons would
//   answer nothing, and the core tells of that chat itself from then on, if no window is left (service/agentNotices.ts).
// - Away is the screen locked (awayMinutes' description in the app): inUse is "the screen isn't locked", since window
//   focus can't say you're there when the app is in the tray. VS Code's is a window in use.
// - The focus is any of the app's windows' (focused: a toast shows there, the window leads the notifications); you look
//   at the dashboard only while its own window has it (viewFocused: what finishes meanwhile counts as seen), not while
//   you're in a Talpy Chat window with the dashboard open behind it or on another screen.
// - The app has no folders open, no remote, no Claude Code panel to reload.
// - Open Settings shows the app's settings page (the dashboard's, vscode/webview/components/SettingsPage.tsx) in place of
//   VS Code's Settings editor. Its rows (appSettings) go to each page as it opens, and to every page after each change
//   of what the file says (a page's, another program's, a key set or unset with no value changed, the file broken or
//   fixed: one post a turn, whatever came in it) and as the page is shown. A page's value is written as VS Code's Settings editor writes one: refused with why where the setting
//   doesn't take it, and the setting reset where it's the default (===: a list never is). Defaults and words are those
//   where the app runs (desktop: schema.ts specIn; on GNOME with Wayland, Shortcut key's is none). A row of KDE Plasma's
//   alone (kdeOnly) is shown there only; a system row's value is the desktop's, which the page asks the session for
//   (settingRows.ts), so none is sent here and a page's is refused.
// - The app's commands: what the pages are told of them, the command menu's history and a command run are
//   appCommands.ts's (AppCommands); runCommand is the app's (commands.ts runAppCommand).
// - Show Log shows the app's log in the dashboard (its log panel): appLog.ts (AppLogView).
// - The chat area: kept by area (areaState.ts AreaKeeper) as the dashboard's page says it (appArea: from
//   that page alone), and told to the dashboard's page as it opens; Switch Dashboard and Chat Area (switchView, the
//   toolbar's first button) moves the view on: the dashboard's page told first, if it's there (it shows the view as its
//   Ctrl+B does, and lays itself out before the window's resize lands), then kept, which sizes the window (main.ts:
//   area.onDidChangeView). It never makes the dashboard's window: a page that opens later is told the area as it opens.
// - The app's colours: the theme they follow (theme: followTheme.ts ThemeFollower) goes to each page as it
//   opens and to every page on each change (appTheme), so the settings page can say which it is.
// What an app page posts that is the host's comes to receive (the shell routes it here, never to the session).

import { randomUUID } from "node:crypto";
import { homedir } from "node:os";
import { Emitter, type Disposable, type Event } from "../events";
import {
  type ChooseOptions, type HostServices, type InputOptions, type MessageLevel, type MessageOptions, type NewChatForms, type NoticeAnswer, type NoticeRequest, type PickItem,
  type PickOptions, type QuickPick, type QuickPickOptions, type SaveOptions, type WindowFolder,
} from "../host";
import { isKde } from "../platform/linux/desktop";
import type { LockState } from "../platform/linux/lock";
import type { Notices } from "../platform/linux/notifications";
import type { AppHostMessage, AppPageMessage } from "../shared/app";
import type { NewChatAnswer, NewChatForm } from "../shared/newChat";
import type { AppTheme } from "../shared/theme";
import { nextView, withView } from "../shared/area";
import { isDialogPageMessage, TOAST_MS, toastSticky, type DialogHostMessage, type DialogPageMessage } from "../shared/dialogs";
import { AppCommands } from "./appCommands";
import { AppLogView } from "./appLog";
import type { AppShell, AppTarget } from "./appShell";
import type { AreaKeeper } from "./areaState";
import type { SessionCall } from "../session";
import type { Running } from "./commands";
import { Dialogs, type DialogTarget } from "./dialogs";
import { safeExternal } from "./links";
import { type AppDesktop, defaultFor, problemWith, SETTINGS, specIn, specOf, type SettingSpec } from "./schema";
import type { SettingsFile } from "./settingsFile";
import type { StateFile } from "./stateFile";

export interface AppHostOptions {
  settings: SettingsFile;
  state: StateFile;
  notifications: Notices;
  lock: LockState;
  variables: NodeJS.ProcessEnv;
  area: AreaKeeper; // the chat area, as the app keeps it
  runCommand?: (id: string) => Running;
  theme?: { readonly theme: AppTheme; readonly onDidChange: Event<AppTheme> }; // the app's colours' (followTheme.ts ThemeFollower)
  desktop?: AppDesktop; // where the app runs: its settings' defaults and words there (schema.ts specIn), as its settings file's
}

const CHOOSE_FOLDER = "Choose Folder"; // (the folder dialog's title and button, for New chat's Choose a Folder…)
const SEPARATOR = " — "; // (the Notifier writes `${title} — ${body}`, and gives the title apart: MessageOptions.title)
const APP_NAME = "Talpy Den";

// The settings the app's settings page shows: the app's, and those of KDE Plasma's alone only there (env: the app's);
// never one a page of its own edits (ownPage)
const shownInApp = (spec: SettingSpec, env: Readonly<NodeJS.ProcessEnv>): boolean =>
  !spec.hidden && !spec.ownPage && (!spec.clients || spec.clients.includes("app")) && (!spec.kdeOnly || isKde(env));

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

// How long a desktop notification of a toast shows: as long as the toast would (0: a sticky one, till it's answered)
const expiryOf = (level: MessageLevel, actions: string[]): number => (toastSticky({ kind: "message", level, actions }) ? 0 : TOAST_MS[level]);

// The action a desktop notification answered, if it's one of count (null: none, closed or expired)
const actionOf = (answer: unknown, count: number): number | null =>
  typeof answer === "number" && Number.isInteger(answer) && answer >= 0 && answer < count ? answer : null;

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
  private readonly shownInWindow = new Map<string, (() => void)[]>(); // (a chat's notices shown in a window, by key: each one's close)
  private readonly latestInWindow = new Map<string, object>(); // (a chat's latest notice for a window, by key, till it's answered)
  private readonly onDesktop = new Map<string, object>(); // (a chat's notification the desktop is asked to show, by key: the latest, till it answers)
  private readonly notifications: Notices;
  private readonly agentsWaiting = new Map<string, object>(); // (another agent's waiting notification open on the desktop, by key: its latest)
  private readonly focusChanged = new Emitter<boolean>();
  private readonly useChanged = new Emitter<boolean>();
  private readonly subscriptions: Disposable[];
  private settingsTold: { timer: NodeJS.Immediate; problems: Record<string, string> } | undefined; // (a post of appSettings to come)
  private readonly commands: AppCommands;
  private readonly logView: AppLogView;
  private readonly area: AreaKeeper;
  private readonly desktop: AppDesktop | undefined;
  private dashboardPage: AppTarget | undefined; // (the dashboard's page, from as it opens till it goes)
  private disposed = false;

  constructor(private readonly shell: AppShell, o: AppHostOptions) {
    this.settings = o.settings;
    this.state = o.state;
    this.notifications = o.notifications;
    this.area = o.area;
    this.desktop = o.desktop;
    this.commands = new AppCommands({ shell, state: o.state, settings: o.settings, message: (level, text, options) => this.message(level, text, options) });
    this.commands.run = o.runCommand;
    this.logView = new AppLogView(shell, o.lock);
    this.environment = { client: "app", web: false, sessionId: randomUUID(), variables: o.variables };
    const lock = o.lock;
    this.focus = {
      get focused() {
        return shell.focused;
      },
      get inUse() {
        return !lock.locked;
      },
      // (the dashboard's own window: a Talpy Chat window focused in front of it isn't looking at it)
      get viewFocused() {
        return shell.dashboardFocused;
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
        this.commands.opened(page);
        if (o.theme) page.post({ type: "appTheme", theme: o.theme.theme });
      }),
      // (the theme the app's colours follow: to every page on each change, as to each as it opens)
      o.theme?.onDidChange((theme) => {
        if (!this.disposed) shell.post({ type: "appTheme", theme });
      }) ?? { dispose: () => undefined },
      // (the chat area: to the dashboard's page as it opens, before the session's first state)
      shell.onDidOpenDashboard((page) => {
        this.dashboardPage = page;
        const gone = page.onDidClose(() => {
          gone.dispose();
          if (this.dashboardPage === page) this.dashboardPage = undefined;
        });
        page.post({ type: "appArea", area: this.area.area });
      }),
      o.settings.onDidChange(() => this.tellSettings()),
      o.settings.onDidChangeFile(() => this.tellSettings()),
      this.commands,
      this.logView,
    ];
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    for (const key of this.agentsWaiting.keys()) this.notifications.close(key, true); // (as the app quits: see the top)
    this.agentsWaiting.clear();
    for (const s of this.subscriptions) s.dispose();
    if (this.settingsTold) clearImmediate(this.settingsTold.timer);
    this.settingsTold = undefined;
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
        void this.commands.ran(m.id, m.palette === true);
        break;
      case "appForget":
        this.commands.forget(m.id);
        break;
      case "appShow":
        if (m.what === "log") void this.showLog();
        else {
          if (m.what === "settings") this.tellSettings();
          void this.shell.showDashboard({ what: m.what });
        }
        break;
      case "appHide":
        if (m.what === "log") this.logView.hidden(from);
        break;
      case "appArea":
        // (the dashboard's page's alone; one that isn't a whole layout: refused, and said in the log)
        if (from === this.dashboardPage) this.area.update(m.area);
        else this.shell.log("warn", "A chat area's layout came from a page that isn't the dashboard's: not taken");
        break;
    }
  }

  // Switch Dashboard and Chat Area: the next view (dashboard, both, the chat area, in turn). The dashboard's page is
  // told first, where it's there (not brought up, never made), so it shows the view as its Ctrl+B does before the
  // window takes the view's size; then it's kept
  async switchView(): Promise<void> {
    if (this.disposed) return;
    const next = withView(this.area.area, nextView(this.area.area.view));
    this.dashboardPage?.post({ type: "appArea", area: next });
    this.area.update(next);
  }

  async message<A extends string | { title: string }>(level: MessageLevel, text: string, options?: MessageOptions, ...actions: A[]): Promise<A | undefined> {
    if (options?.modal || this.focusedPage()) return this.here.message(level, text, options, ...actions);
    // (a window of the app has the focus, with no page to show it: the dashboard's, where it waits)
    if (this.shell.focused) return this.quiet.message(level, text, options, ...actions);
    const titles = actions.map((a) => (typeof a === "string" ? a : a.title));
    const answer = await this.notifications.show({
      ...noticeText(text, options?.title), actions: titles, expireMs: expiryOf(level, titles), ...(options?.open === undefined ? {} : { open: options.open }),
    });
    if (answer === "unshown") return this.quiet.message(level, text, options, ...actions);
    const index = actionOf(answer, actions.length);
    return index === null ? undefined : actions[index];
  }

  // A chat's notification, in the place of its last one, wherever that shows (one notification a chat: the last one's
  // buttons answer a prompt that's over): in the window you look at, the toast message would show there (no reply field:
  // VS Code's), and the desktop's notification of its key, if one is open, closed;
  // with no window of the app focused, the desktop's, with its key (the last one of it replaced), its pose and KDE's
  // reply field in place of Reply… where the server has one (DesktopNotifications)
  async notice(n: NoticeRequest): Promise<NoticeAnswer> {
    const items = n.actions.map((title) => ({ title })); // (objects: two of one title stay apart)
    const options = n.title ? { title: n.title } : undefined;
    const picked = (item: { title: string } | undefined): NoticeAnswer => {
      const index = item ? items.indexOf(item) : -1;
      return index < 0 ? null : { action: index };
    };
    this.closeInWindow(n.key);
    const inWindow = this.focusedPage() ? this.here : this.shell.focused ? this.quiet : undefined;
    if (inWindow) {
      this.onDesktop.delete(n.key); // (replaced: one the desktop is still asked for never shows on the dashboard)
      this.notifications.close(n.key);
      return picked(await this.closableNotice(inWindow, n, options, items));
    }
    // (Talpy Den's own Reply…, as the request marks it: never an action told by its title)
    const instead = n.reply && Number.isInteger(n.reply.instead) && n.reply.instead >= 0 && n.reply.instead < n.actions.length ? n.reply.instead : -1;
    const shown = {}; // (this notification, as the latest of its key)
    this.onDesktop.set(n.key, shown);
    if (n.agent && n.kind === "waiting") this.agentsWaiting.set(n.key, shown);
    else this.agentsWaiting.delete(n.key);
    const answer = await this.notifications.show({
      ...noticeText(n.text, n.title || undefined), actions: n.actions, expireMs: expiryOf(n.level, n.actions), key: n.key,
      ...(n.open === undefined ? {} : { open: n.open }),
      ...(n.icon ? { icon: n.icon } : {}),
      ...(n.reply ? { reply: { placeholder: n.reply.placeholder, submit: n.reply.submit, ...(instead >= 0 ? { instead } : {}) } } : {}),
    });
    const latest = this.onDesktop.get(n.key) === shown; // (not withdrawn, nor replaced, meanwhile)
    if (latest) this.onDesktop.delete(n.key);
    if (this.agentsWaiting.get(n.key) === shown) this.agentsWaiting.delete(n.key); // (answered, closed, replaced)
    // (no notification server: the dashboard's toast in its place, withdrawn as one in a window is)
    if (answer === "unshown") return latest ? picked(await this.closableNotice(this.quiet, n, options, items)) : null;
    if (answer !== null && typeof answer === "object") return typeof answer.reply === "string" ? { reply: answer.reply } : null;
    const index = actionOf(answer, n.actions.length);
    return index === null ? null : { action: index };
  }

  // A chat's notice as a toast in a window (dialogs: the one you look at, or the dashboard), its close kept by its key
  // till it's answered, for withdraw
  private async closableNotice<A extends { title: string }>(dialogs: Dialogs, n: NoticeRequest, options: MessageOptions | undefined, items: A[]): Promise<A | undefined> {
    let close: (() => void) | undefined;
    const latest = {};
    this.latestInWindow.set(n.key, latest);
    try {
      return await dialogs.closable(n.level, n.text, options, items, (c) => {
        close = c;
        // (replaced or withdrawn before its window had it: closed as soon as it's there)
        if (this.latestInWindow.get(n.key) !== latest) return queueMicrotask(c);
        this.shownInWindow.set(n.key, [...(this.shownInWindow.get(n.key) ?? []), c]);
      });
    } finally {
      if (this.latestInWindow.get(n.key) === latest) this.latestInWindow.delete(n.key);
      const left = (this.shownInWindow.get(n.key) ?? []).filter((c) => c !== close);
      if (left.length) this.shownInWindow.set(n.key, left);
      else this.shownInWindow.delete(n.key);
    }
  }

  // The notification of key closed, the desktop's and those in a window, if they're open (its chat no longer waits);
  // one the desktop is still asked for never shows in a window in its place
  withdraw(key: string): void {
    if (this.disposed) return;
    this.onDesktop.delete(key);
    this.agentsWaiting.delete(key);
    this.notifications.close(key);
    this.closeInWindow(key);
  }

  // The notices of key open in a window closed, each answered as dismissed
  private closeInWindow(key: string): void {
    for (const close of this.shownInWindow.get(key) ?? []) close();
    this.shownInWindow.delete(key);
    this.latestInWindow.delete(key);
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

  // New Chat…'s dialog, where you look (else the dashboard, brought up); its Choose a Folder… is the app's folder dialog,
  // from your home folder
  newChatDialog(form: NewChatForm, later?: NewChatForms): Promise<NewChatAnswer | undefined> {
    return this.here.newChat(form, async () =>
      (await this.shell.choose({ kind: "folder", defaultPath: homedir(), openLabel: CHOOSE_FOLDER, title: CHOOSE_FOLDER }))?.[0], later);
  }

  saveTo(options: SaveOptions): Promise<string | undefined> {
    return this.shell.saveTo(options);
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

  openFile(path: string): Promise<boolean> {
    return this.shell.openPath(path);
  }

  openInApp(path: string): Promise<boolean> {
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

  // The app's command run by a page (the app's: commands.ts runAppCommand), set once its session is there
  get runCommand(): ((id: string) => Running) | undefined {
    return this.commands.run;
  }

  set runCommand(run: ((id: string) => Running) | undefined) {
    this.commands.run = run;
  }

  // One of the tray's items (it has no page): its work, the command it is (id or call) else its label; one that fails is
  // said as the command menu says it (AppCommands)
  fromTray(item: { id?: string; call?: SessionCall; label: string }, work: () => Running): Promise<void> {
    return this.commands.fromTray(item, work);
  }

  // Show Log: the dashboard brought up with its log panel (AppLogView)
  showLog(): Promise<void> {
    return this.logView.show();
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

  // An app page's value for a setting: written when it's one the setting takes, else refused with why, and nothing
  // written (undefined: back to the default; the default itself, ===, too, as VS Code's Settings editor resets a
  // setting set back to it). Every page is told what is then, the change done or not (a value set as it was changes
  // nothing the file says, and the page drew it as you set it)
  private async setting(key: string, value: unknown): Promise<void> {
    const spec = specOf(key);
    // (a system row's key, reset too: refused, its value is the desktop's, which the core asks for: settingRows.ts)
    let problem = !spec || !shownInApp(spec, this.environment.variables) ? `${key} isn't a setting of the app`
      : value === undefined && !spec.system ? null : problemWith(spec, value);
    if (problem === null) {
      try {
        await this.settings.update(key, spec && value === defaultFor(specIn(spec, this.desktop), "app") ? undefined : value);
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

  // The settings page's rows as they are now, with problems: why a value a page set was refused, by key. A system row's
  // value isn't the file's: none is sent (the page asks the core for it, settingRows.ts), nor is it ever set
  private appSettings(problems: Record<string, string>): AppHostMessage {
    const broken = this.settings.broken; // (first: the file read again, if it changed)
    const settings = SETTINGS.filter((spec) => shownInApp(spec, this.environment.variables)).map((spec) => specIn(spec, this.desktop));
    const filed = settings.filter((spec) => !spec.system);
    const values = Object.fromEntries(filed.map((spec) => [spec.key, this.settings.get<unknown>(spec.key, undefined)]));
    const set = filed.filter((spec) => this.settings.inspect(spec.key) !== undefined).map((spec) => spec.key);
    return { type: "appSettings", settings, values, set, broken, problems };
  }
}
