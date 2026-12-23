// An AppShell a core test drives (core/src/app/appShell.ts; Electron's is app/src/main/shell.ts): which of its pages
// has the focus, the dashboard's page and a Talpy Chat window's, what each was posted; what the shell was asked is
// in `recorded`. A page's messages go to `route` (AppHost.receive), as the app's preload and ipcMain route them. With
// a desktop's notifications (FakeNotices) and a screen lock (FakeLock) a test drives too.

import assert from "node:assert/strict";
import type { AppShell, AppTarget } from "../../src/app/appShell";
import type { DialogTarget } from "../../src/app/dialogs";
import { Emitter } from "../../src/events";
import type { ChooseOptions, SaveOptions } from "../../src/host";
import type { LockState } from "../../src/platform/linux/lock";
import type { Notice, Notices, NoticeShown } from "../../src/platform/linux/notifications";
import type { WindowView } from "../../src/ports";
import type { AppHostMessage, AppPageMessage } from "../../src/shared/app";
import type { Dialog, DialogPageMessage } from "../../src/shared/dialogs";

// A page of the app's, as its user would use it: say (a message the page posts), reload, close
export class FakePage implements AppTarget {
  posts: AppHostMessage[] = [];
  private readonly received = new Emitter<DialogPageMessage>(); // (never fires: the page's messages go to route)
  private readonly closed = new Emitter<void>();
  readonly onDidReceive = this.received.event;
  readonly onDidClose = this.closed.event;

  constructor(readonly name: string, private readonly shell: FakeShell) {}

  post(m: AppHostMessage): void {
    this.posts.push(m);
  }

  // What the page posts, routed by the shell
  say(m: AppPageMessage): void {
    assert.ok(this.shell.route, "(the shell routes a page's messages once the host is there)");
    this.shell.route(m, this);
  }

  // The page loaded again (its window stays): what it drew is gone, as when it closes
  reload(): void {
    this.closed.fire(undefined);
  }

  close(): void {
    this.closed.fire(undefined);
  }

  dialogs<K extends Dialog["kind"]>(kind: K): Extract<Dialog, { kind: K }>[] {
    return this.posts.flatMap((m) => (m.type === "dialog" && m.dialog.kind === kind ? [m.dialog as Extract<Dialog, { kind: K }>] : []));
  }

  // The last dialog of a kind it was asked to show
  last<K extends Dialog["kind"]>(kind: K): Extract<Dialog, { kind: K }> {
    const shown = this.dialogs(kind);
    assert.ok(shown.length, `no ${kind} shown on the ${this.name} page`);
    return shown[shown.length - 1];
  }

  closes(id: number): number {
    return this.posts.filter((m) => m.type === "dialogClose" && m.id === id).length;
  }
}

type Show = Parameters<AppShell["showDashboard"]>[0];

export class FakeShell implements AppShell {
  readonly dashboard = new FakePage("dashboard", this);
  readonly chat = new FakePage("chat", this); // (a Talpy Chat window's)
  route?: (m: AppPageMessage, from: DialogTarget) => void;
  recorded = {
    dashboardTargets: [] as boolean[], // (each dashboardTarget asked: whether it was brought up)
    shown: [] as Show[],
    chosen: [] as ChooseOptions[],
    saved: [] as SaveOptions[],
    urls: [] as string[],
    paths: [] as string[],
    revealed: [] as string[],
    logs: [] as string[], // "<level>: <text>"
    posts: [] as AppHostMessage[],
  };
  answer: { choose?: (o: ChooseOptions) => string[] | undefined; saveTo?: (o: SaveOptions) => string | undefined } = {};
  clip = "";
  view: WindowView | undefined = undefined;
  dashboardShown = true; // (its window shows: not hidden to the tray, not minimized)
  private focusedPage: FakePage | "no page" | undefined;
  private readonly focusChanged = new Emitter<void>();
  private readonly logged = new Emitter<string>();
  private readonly viewChanged = new Emitter<void>();
  private readonly pageOpened = new Emitter<AppTarget>();
  private readonly dashboardOpened = new Emitter<AppTarget>();
  private readonly dashboardChanged = new Emitter<void>();
  readonly onDidChangeDashboardShown = this.dashboardChanged.event;
  readonly onDidChangeFocus = this.focusChanged.event;
  readonly onDidOpenPage = this.pageOpened.event;
  readonly onDidOpenDashboard = this.dashboardOpened.event;
  readonly onDidLog = this.logged.event;
  readonly onDidChangeView = this.viewChanged.event;

  get focused(): boolean {
    return this.focusedPage !== undefined;
  }

  get dashboardFocused(): boolean {
    return this.focusedPage !== undefined && this.focusedPage === this.dashboard;
  }

  // The window of page gets the focus (none: no window of the app has it; "no page": a window of the app whose page
  // isn't there, as one still loading)
  focus(page: FakePage | "no page" | undefined): void {
    this.focusedPage = page;
    this.focusChanged.fire(undefined);
  }

  // The dashboard's window hidden (to the tray, or minimized) or shown again
  showsDashboard(shown: boolean): void {
    this.dashboardShown = shown;
    this.dashboardChanged.fire(undefined);
  }

  // The window's view changed (the tray's, from the session)
  setView(view: WindowView | undefined): void {
    this.view = view;
    this.viewChanged.fire(undefined);
  }

  // A page of the app's began loading (its window made, or loaded again): the dashboard's is told so too, after
  open(page: FakePage): void {
    this.pageOpened.fire(page);
    if (page === this.dashboard) this.dashboardOpened.fire(page);
  }

  focusedTarget(): DialogTarget | undefined {
    return this.focusedPage === "no page" ? undefined : this.focusedPage;
  }

  // (brought up: shown, and focused)
  async dashboardTarget(bringUp: boolean): Promise<AppTarget> {
    this.recorded.dashboardTargets.push(bringUp);
    if (bringUp && this.focusedPage !== this.dashboard) this.focus(this.dashboard);
    return this.dashboard;
  }

  async showDashboard(show?: Show): Promise<void> {
    this.recorded.shown.push(show);
  }

  async choose(options: ChooseOptions): Promise<string[] | undefined> {
    this.recorded.chosen.push(options);
    return this.answer.choose?.(options);
  }

  async saveTo(options: SaveOptions): Promise<string | undefined> {
    this.recorded.saved.push(options);
    return this.answer.saveTo?.(options);
  }

  readonly clipboard = {
    read: async (): Promise<string> => this.clip,
    write: async (text: string): Promise<void> => {
      this.clip = text;
    },
  };

  async openUrl(url: string): Promise<boolean> {
    this.recorded.urls.push(url);
    return true;
  }

  async openPath(file: string): Promise<boolean> {
    this.recorded.paths.push(file);
    return true;
  }

  async showItemInFolder(file: string): Promise<void> {
    this.recorded.revealed.push(file);
  }

  log(level: "info" | "warn" | "error", text: string): void {
    this.recorded.logs.push(`${level}: ${text}`);
    this.logged.fire(text);
  }

  post(m: AppHostMessage): void {
    this.recorded.posts.push(m);
  }

  logLines(): string[] {
    return this.recorded.logs.slice();
  }
}

// The desktop's notifications as a test answers them (answer: the action's index, a reply field's text, null for
// closed or expired, "unshown" for no notification server); closed: the keys close was called with
export class FakeNotices implements Notices {
  shown: Notice[] = [];
  closed: string[] = [];
  answer: (n: Notice) => NoticeShown | Promise<NoticeShown> = () => null;

  async show(n: Notice): Promise<NoticeShown> {
    this.shown.push(n);
    return this.answer(n);
  }

  // (one closed as the process ends: noted so)
  close(key: string, atExit = false): void {
    this.closed.push(atExit ? `${key} (at exit)` : key);
  }

  async inlineReply(): Promise<boolean> {
    return true;
  }

  dispose(): void {
    // (nothing open)
  }
}

export class FakeLock implements LockState {
  locked = false;
  private readonly changed = new Emitter<boolean>();
  readonly onDidChange = this.changed.event;

  set(locked: boolean): void {
    this.locked = locked;
    this.changed.fire(locked);
  }
}
