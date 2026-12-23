// What only the app's shell can do (Electron's: app/src/main/shell.ts), for the app's host (appHost.ts), which makes
// every decision: where a dialog or a notification goes, what an app page's message does. The shell only adapts: its
// windows and their focus, the file dialog, the clipboard, the browser and the file manager, its log.
//
// Its pages (the dashboard's, each Talpy Chat window's) are DialogTargets. What a page posts that is the host's (an
// AppPageMessage: its dialogs' answers, the app's own messages) the shell routes to AppHost.receive, never to the
// session, with the page's target as from (the same object focusedTarget and dashboardTarget give for that page); so a
// target's onDidReceive isn't listened to. A target's onDidClose fires when its page goes: its window
// closed, or the page loaded again (a reload: the dialogs it drew are gone with it); a reloaded page's target may be
// given again after, and its post is silent while it has no page. focusedTarget() is undefined while focused is true
// when the window with the focus has no page (one still loading, or none of the app's own): a toast then goes to the
// dashboard's page, not brought up, and a dialog to the dashboard brought up. onDidOpenPage fires as a page's document
// begins (a window made, a page loaded again), with its target: what's posted to it waits till its script is ready,
// and goes first (the settings page's rows follow every page, AppHost). onDidOpenDashboard fires after it for the
// dashboard's page alone (its chat area goes to it: AppHost).
//
// The app's session tells VS Code's windows it's there (notify.ts, app-notify.json), and they leave the notifications to
// it while it is. Connected to the core, that note carries the core's pid and the core's Notifier keeps it fresh, only
// while the app answers the core's pings (remoteHost.ts, every 20 s) and with when it last did: an app that hangs with
// its connection still open is left out within a minute, and VS Code's windows notify again.

import type { Event } from "../events";
import type { ChooseOptions, SaveOptions } from "../host";
import type { WindowView } from "../ports";
import type { AppHostMessage, AppShown } from "../shared/app";
import type { DialogTarget } from "./dialogs";

// A page of the app's as its host posts to it: its dialogs, and the app's own messages
export interface AppTarget extends DialogTarget { post(m: AppHostMessage): void }

export interface AppShell {
  readonly focused: boolean; // one of the app's windows has the focus
  readonly dashboardFocused: boolean; // the dashboard's window has it (not a Talpy Chat window)
  readonly onDidOpenPage: Event<AppTarget>; // a page began loading (the dashboard's, a Talpy Chat window's)
  readonly onDidOpenDashboard: Event<AppTarget>; // the dashboard's page began loading (after onDidOpenPage)
  readonly onDidChangeFocus: Event<void>; // (each change of which of its windows has it, or none)
  focusedTarget(): DialogTarget | undefined; // the page of the window with the focus
  dashboardTarget(bringUp: boolean): Promise<AppTarget>; // the dashboard's page (made if need be), its window shown and focused first when bringUp
  showDashboard(show?: { what: AppShown; key?: string }): Promise<void>; // shown and focused; what: one of its app panels, key: a setting's
  choose(options: ChooseOptions): Promise<string[] | undefined>;
  saveTo(options: SaveOptions): Promise<string | undefined>; // the save dialog, over the window with the focus, as choose
  clipboard: { read(): Promise<string>; write(text: string): Promise<void> };
  openUrl(url: string): Promise<boolean>; // given only what safeExternal passed
  openPath(path: string): Promise<boolean>; // this computer's file, in the system's default app for it; false: none opened it
  showItemInFolder(path: string): Promise<void>;
  log(level: "info" | "warn" | "error", text: string): void;
  post(m: AppHostMessage): void; // to every open app page (settings and commands follow every page)
  logLines(): string[]; readonly onDidLog: Event<string>; // the Log's, for appLog
  readonly view: WindowView | undefined; readonly onDidChangeView: Event<void>; // the tray's last view, for appCommands' context
  readonly dashboardShown: boolean; readonly onDidChangeDashboardShown: Event<void>; // the dashboard's window shows (not hidden, not minimized)
}
