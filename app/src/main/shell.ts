// What only Electron does for the app's host (core/src/app/appShell.ts AppShell; every decision is AppHost's): which of
// its windows has the focus and their pages, the dashboard brought up, the file dialog, the clipboard, the browser
// (only on what safeExternal passes) and the file manager, the log.
// - focused: one of the app's windows has the focus (the dashboard's; Talpy Chat's windows join in Task 8);
//   focusedTarget(): that window's page, undefined while it has none ready (one loading): AppHost then shows a toast in
//   the dashboard, not brought up.
// - view: the window's last view (the tray's from Task 9), for the command menu's context (Task 12).

import { clipboard as systemClipboard, dialog, shell } from "electron";
import type { AppShell } from "../../../core/src/app/appShell";
import type { DialogTarget } from "../../../core/src/app/dialogs";
import { safeExternal } from "../../../core/src/app/links";
import { type Disposable, Emitter, type Event } from "../../../core/src/events";
import type { ChooseOptions } from "../../../core/src/host";
import type { WindowView } from "../../../core/src/ports";
import type { AppHostMessage, AppShown } from "../../../core/src/shared/app";
import type { AppPage, AppPages } from "./dashboard";
import type { Log, LogLevel } from "./log";

// What the shell reads the window's view from (main.ts's window port; Task 9: the tray)
export interface ViewSource { readonly view: WindowView | undefined; readonly onDidChangeView: Event<void> }

export class ElectronShell implements AppShell, Disposable {
  private source: ViewSource | undefined;
  private following: Disposable | undefined;
  private readonly viewChanged = new Emitter<void>();
  readonly onDidChangeView = this.viewChanged.event;

  // chats: Talpy Chat windows' pages (Task 8)
  constructor(private readonly pages: AppPages, private readonly chats: () => AppPage[], private readonly appLog: Log) {}

  get focused(): boolean {
    return this.pages.focused;
  }

  get onDidChangeFocus(): Event<void> {
    return this.pages.onDidChangeFocus;
  }

  focusedTarget(): DialogTarget | undefined {
    return this.pages.focused ? this.pages.target : undefined;
  }

  async dashboardTarget(bringUp: boolean): Promise<DialogTarget> {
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
    const parent = this.pages.window;
    const chosen = parent && !parent.isDestroyed() ? await dialog.showOpenDialog(parent, shape) : await dialog.showOpenDialog(shape);
    return chosen.canceled || !chosen.filePaths.length ? undefined : chosen.filePaths;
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
    for (const page of this.chats()) page.post(m);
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
