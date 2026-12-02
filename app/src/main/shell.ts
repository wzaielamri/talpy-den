// What only Electron does for the app's host (core/src/app/appShell.ts AppShell; every decision is AppHost's): which of
// its windows has the focus and their pages, the dashboard brought up, the file dialog, the clipboard, the browser
// (only on what safeExternal passes) and the file manager, the log.
// - focused: one of the app's windows has the focus, the dashboard's or a Talpy Chat window (chats.ts AppChats);
//   dashboardFocused: the dashboard's has it;
//   focusedTarget(): that window's page, undefined while it has none ready (one loading): AppHost then shows a toast in
//   the dashboard, not brought up.
// - The file dialogs over the window with the focus (a chat's attach, a picture's Save as, in its window), else the
//   dashboard's.
// - post: the app's messages to every page, the dashboard's and each chat window's; onDidOpenPage: each page that begins
//   loading, the dashboard's and each chat window's (what the host posts to it waits till it's ready).
// - view: the window's last view (the tray's from Task 9), for the command menu's context (Task 12).

import { type BrowserWindow, clipboard as systemClipboard, dialog, shell } from "electron";
import type { AppShell, AppTarget } from "../../../core/src/app/appShell";
import type { DialogTarget } from "../../../core/src/app/dialogs";
import { safeExternal } from "../../../core/src/app/links";
import { type Disposable, Emitter, type Event } from "../../../core/src/events";
import type { ChooseOptions, SaveOptions } from "../../../core/src/host";
import type { WindowView } from "../../../core/src/ports";
import type { AppHostMessage, AppShown } from "../../../core/src/shared/app";
import type { AppPages } from "./dashboard";
import type { Log, LogLevel } from "./log";
import type { AppPage } from "./pageWindow";

// What the shell reads the window's view from (main.ts's window port; Task 9: the tray)
export interface ViewSource { readonly view: WindowView | undefined; readonly onDidChangeView: Event<void> }

// Talpy Chat's windows, as the shell sees them (chats.ts AppChats)
export interface ChatWindows {
  readonly targets: AppPage[]; // their pages, those ready
  readonly focused: boolean; // one of them has the focus
  focusedTarget(): AppPage | undefined; // its page, once it's ready
  readonly focusedWindow: BrowserWindow | undefined;
  readonly onDidChangeFocus: Event<void>;
  readonly onDidLoadPage: Event<AppPage>; // a page began loading in one of them
}

export class ElectronShell implements AppShell, Disposable {
  private source: ViewSource | undefined;
  private following: Disposable | undefined;
  private readonly viewChanged = new Emitter<void>();
  readonly onDidChangeView = this.viewChanged.event;

  constructor(private readonly pages: AppPages, private readonly chats: ChatWindows, private readonly appLog: Log) {}

  get focused(): boolean {
    return this.pages.focused || this.chats.focused;
  }

  get dashboardFocused(): boolean {
    return this.pages.focused;
  }

  // (each change of which window has it: the dashboard's or a chat's)
  readonly onDidChangeFocus: Event<void> = (listener) => {
    const both = [this.pages.onDidChangeFocus(listener), this.chats.onDidChangeFocus(listener)];
    return { dispose: () => both.forEach((d) => d.dispose()) };
  };

  // (each page that begins loading: the dashboard's, a chat window's)
  readonly onDidOpenPage: Event<AppTarget> = (listener) => {
    const both = [this.pages.onDidLoadPage(listener), this.chats.onDidLoadPage(listener)];
    return { dispose: () => both.forEach((d) => d.dispose()) };
  };

  // (the dashboard's page alone; its own emitter's listeners are told in order, so after onDidOpenPage's)
  readonly onDidOpenDashboard: Event<AppTarget> = (listener) => this.pages.onDidLoadPage(listener);

  focusedTarget(): DialogTarget | undefined {
    if (this.pages.focused) return this.pages.target;
    return this.chats.focused ? this.chats.focusedTarget() : undefined;
  }

  async dashboardTarget(bringUp: boolean): Promise<AppTarget> {
    if (bringUp) await this.pages.show();
    return this.pages.ready();
  }

  async showDashboard(show?: { what: AppShown; key?: string }): Promise<void> {
    await this.pages.show();
    if (!show) return;
    const page = await this.pages.ready();
    page.post({ type: "appShow", what: show.what, ...(show.key !== undefined ? { key: show.key } : {}) });
  }

  async choose(options: ChooseOptions): Promise<string[] | undefined> {
    const properties: ("openFile" | "openDirectory" | "multiSelections")[] = [options.kind === "folder" ? "openDirectory" : "openFile"];
    if (options.many) properties.push("multiSelections");
    const filters = options.filters ? Object.entries(options.filters).map(([name, extensions]) => ({ name, extensions })) : undefined;
    const shape = { title: options.title, buttonLabel: options.openLabel, defaultPath: options.defaultPath, properties, filters };
    const parent = this.chats.focusedWindow ?? this.pages.window;
    const chosen = parent && !parent.isDestroyed() ? await dialog.showOpenDialog(parent, shape) : await dialog.showOpenDialog(shape);
    return chosen.canceled || !chosen.filePaths.length ? undefined : chosen.filePaths;
  }

  async saveTo(options: SaveOptions): Promise<string | undefined> {
    const filters = options.filters ? Object.entries(options.filters).map(([name, extensions]) => ({ name, extensions })) : undefined;
    const shape = { title: options.title, buttonLabel: options.saveLabel, defaultPath: options.defaultPath, filters,
                    properties: ["createDirectory", "showOverwriteConfirmation"] as ("createDirectory" | "showOverwriteConfirmation")[] };
    const parent = this.chats.focusedWindow ?? this.pages.window;
    const chosen = parent && !parent.isDestroyed() ? await dialog.showSaveDialog(parent, shape) : await dialog.showSaveDialog(shape);
    return chosen.canceled || !chosen.filePath ? undefined : chosen.filePath;
  }

  readonly clipboard = {
    read: async () => systemClipboard.readText(),
    write: async (text: string) => systemClipboard.writeText(text),
  };

  async openUrl(url: string): Promise<boolean> {
    const safe = safeExternal(url); // (AppHost passed it already: the one check, again where the browser opens)
    if (safe === null) return false;
    try {
      await shell.openExternal(safe);
      return true;
    } catch (error) {
      this.log("warn", `The browser didn't open a link (${error instanceof Error ? error.name : typeof error})`);
      return false;
    }
  }

  async openPath(path: string): Promise<void> {
    const failed = await shell.openPath(path);
    if (failed) this.log("warn", `A file didn't open: ${failed}`);
  }

  async showItemInFolder(path: string): Promise<void> {
    shell.showItemInFolder(path);
  }

  log(level: LogLevel, text: string): void {
    this.appLog.line(level, text);
  }

  post(m: AppHostMessage): void {
    this.pages.target?.post(m);
    for (const page of this.chats.targets) page.post(m);
  }

  logLines(): string[] {
    return this.appLog.lines();
  }

  get onDidLog(): Event<string> {
    return this.appLog.onDidAdd;
  }

  get view(): WindowView | undefined {
    return this.source?.view;
  }

  // (the dashboard's window shows: not hidden to the tray, not minimized; the log panel's lines follow it)
  get dashboardShown(): boolean {
    return this.pages.visible;
  }

  readonly onDidChangeDashboardShown: Event<void> = (listener) => this.pages.onDidChangeVisible(listener);

  // Where the view comes from (main.ts's window port, until Task 9's tray)
  followView(source: ViewSource): void {
    this.following?.dispose();
    this.source = source;
    this.following = source.onDidChangeView(() => this.viewChanged.fire(undefined));
    this.viewChanged.fire(undefined);
  }

  dispose(): void {
    this.following?.dispose();
    this.viewChanged.dispose();
  }
}
