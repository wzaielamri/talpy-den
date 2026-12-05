// The app's commands as its host has them (AppHost hands it what a page says of them): what the pages are told, the
// command menu's history, and a command run.
// - Each page is told the commands (appCommands) as it opens, and every page again when what shows changes: the
//   window's context (the tray's view, AppShell.view), the settings, the history. Told only when that changed.
// - A command a page runs (appCommand) is one of the app's (commands.ts), else it's only logged. One run from the
//   command menu is remembered first, the last first, in the app's state (VS Code keeps its command history for every
//   window too); Remove from Recently Used (appForget) takes it out.
// - It runs through run (the app's: commands.ts runAppCommand on the session and the app's actions). One that fails is
//   said as VS Code says it: run from the command menu, "Command '<Category: Title>' resulted in an error" in an error
//   box with the error's message (its palette's dialogService.error); from the toolbar or the … menu, the error's
//   message in an error toast (its toolbars' notificationService.error). The tray has no page: one of its items that
//   fails is said as the command menu says it (by its command's name, else its label), in the window you look at, else
//   the dashboard, brought up (the host's modal). Each failure is also one [error] line in the log.

import { type Disposable } from "../events";
import type { HostServices, HostSettings } from "../host";
import type { AppCommandItem, AppHostMessage } from "../shared/app";
import type { AppShell, AppTarget } from "./appShell";
import type { SessionCall } from "../session";
import {
  type AppCommand, commandFailed, commandName, commandOf, commandOfCall, type MenuShown, remember, type Running, shownCommands, viewTitle,
} from "./commands";
import type { StateFile } from "./stateFile";

const RECENT_COMMANDS = "app.recentCommands"; // (the state's key of the command menu's history)

// A command as a page shows it
const itemOf = (c: AppCommand): AppCommandItem => ({ id: c.id, title: c.title, category: c.category, ...(c.icon ? { icon: c.icon } : {}) });
// (an item of the … menu: its command's, its check where it has one; a submenu, its commands)
const menuItemOf = (m: MenuShown): AppCommandItem => m.command
  ? { ...itemOf(m.command), ...(m.checked !== undefined ? { checked: m.checked } : {}) }
  : { id: m.id, title: m.title, category: "Talpy Den", submenu: (m.submenu ?? []).map(menuItemOf) };

// An error's message, as VS Code's toErrorMessage gives it
const messageOf = (error: unknown): string => (error instanceof Error ? error.message : typeof error === "string" ? error : "An unknown error occurred.");

export interface AppCommandsOptions {
  shell: AppShell;
  state: StateFile;
  settings: HostSettings;
  message: HostServices["message"]; // (the host's: a box or a toast where the host puts it)
}

export class AppCommands implements Disposable {
  run?: (id: string) => Running; // set by the app once its session is there
  private told = ""; // (the appCommands every page was last told, as JSON)
  private disposed = false;
  private readonly subscriptions: Disposable[];

  constructor(private readonly o: AppCommandsOptions) {
    this.subscriptions = [o.settings.onDidChange(() => this.tell()), o.shell.onDidChangeView(() => this.tell())];
  }

  dispose(): void {
    this.disposed = true;
    for (const s of this.subscriptions) s.dispose();
  }

  // A page that opens: told the commands as they are
  opened(page: AppTarget): void {
    page.post(this.message());
  }

  // A page ran a command (palette: from the command menu)
  async ran(id: string, palette: boolean): Promise<void> {
    const command = commandOf(id);
    if (!command) return this.o.shell.log("warn", `No command ${id} in the app`);
    if (palette) void this.recall(remember(this.recent(), id));
    if (!this.run) return this.o.shell.log("warn", "A command came before the app's session was there");
    try {
      await this.run(id);
    } catch (error) {
      this.failed(commandName(command), error, palette);
    }
  }

  // One of the tray's items (it has no page), the command it is (id or call) else its label, and its work: one that
  // fails is said as the command menu says it
  async fromTray(item: { id?: string; call?: SessionCall; label: string }, work: () => Running): Promise<void> {
    try {
      await work();
    } catch (error) {
      const command = (item.id !== undefined ? commandOf(item.id) : undefined) ?? (item.call ? commandOfCall(item.call) : undefined);
      this.failed(command ? commandName(command) : item.label, error, true);
    }
  }

  // A command that failed: a line in the log, and VS Code's box (box) or toast
  private failed(name: string, error: unknown, box: boolean): void {
    if (this.disposed) return;
    this.o.shell.log("error", `${commandFailed(name)}: ${messageOf(error)}`);
    if (box) void this.o.message("error", commandFailed(name), { modal: true, detail: messageOf(error) });
    else void this.o.message("error", messageOf(error));
  }

  // The command menu's Remove from Recently Used
  forget(id: string): void {
    void this.recall(this.recent().filter((r) => r !== id));
  }

  // Every page told the commands, when they changed since it was told them last
  tell(): void {
    if (this.disposed) return;
    const m = this.message();
    const told = JSON.stringify(m);
    if (told === this.told) return;
    this.told = told;
    this.o.shell.post(m);
  }

  // The command menu's history (the ids run from it lately, the last first)
  private recent(): string[] {
    const kept = this.o.state.get<unknown>(RECENT_COMMANDS, []);
    return Array.isArray(kept) ? kept.filter((id): id is string => typeof id === "string" && commandOf(id) !== undefined) : [];
  }

  // The history written, every page told
  private async recall(recent: string[]): Promise<void> {
    try {
      await this.o.state.update(RECENT_COMMANDS, recent.length ? recent : undefined);
    } catch (error) {
      this.o.shell.log("warn", `The command menu's history wasn't kept: ${messageOf(error)}`);
    }
    this.tell();
  }

  // The app's commands as they show now: by the window's context (the tray's view), the settings, the history
  private message(): Extract<AppHostMessage, { type: "appCommands" }> {
    const context = this.o.shell.view?.context ?? {};
    const { toolbar, menu } = viewTitle(context, this.o.settings);
    return {
      type: "appCommands",
      palette: shownCommands(context, this.o.settings, false).map(itemOf),
      inChat: shownCommands(context, this.o.settings, true).map(itemOf),
      recent: this.recent(),
      toolbar: toolbar.map(itemOf),
      menu: menu.map((group) => group.map(menuItemOf)),
    };
  }
}
