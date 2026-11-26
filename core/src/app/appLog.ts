// The app's log as its host shows it (VS Code's Show Log: its Output view on the channel): the dashboard brought up
// with its log panel, every line the log keeps (appLog); then each new line, those of one turn in one post, to that
// page alone, while its panel shows. Its Back (appHide log, from that page: another page's says nothing of it), or the
// page gone, ends that: Show Log again sends every line again. While nobody sees the dashboard (hidden to the tray,
// minimized, or the screen locked: the budget's rule, nothing drawn then), no line goes; seen again, every line goes
// again, the missed ones with them.

import type { Disposable } from "../events";
import type { LockState } from "../platform/linux/lock";
import type { AppShell, AppTarget } from "./appShell";
import type { DialogTarget } from "./dialogs";

export class AppLogView implements Disposable {
  private page: { target: AppTarget; closing: Disposable } | undefined; // (the dashboard's page showing the log)
  private more: { lines: string[]; timer: NodeJS.Immediate } | undefined; // (new lines to post, once this turn is over)
  private missed = false; // (a line came while nobody saw the dashboard)
  private disposed = false;
  private readonly listening: Disposable[];

  constructor(private readonly shell: AppShell, private readonly lock: LockState) {
    this.listening = [
      shell.onDidLog((line) => this.logged(line)),
      shell.onDidChangeDashboardShown(() => this.seenAgain()),
      lock.onDidChange(() => this.seenAgain()),
    ];
  }

  dispose(): void {
    this.disposed = true;
    for (const l of this.listening) l.dispose();
    this.stop();
  }

  // Show Log
  async show(): Promise<void> {
    const target = await this.shell.dashboardTarget(true);
    if (this.disposed) return;
    this.stop();
    const closing = target.onDidClose(() => {
      if (this.page?.target === target) this.stop();
    });
    this.page = { target, closing };
    target.post({ type: "appLog", lines: this.shell.logLines() });
    await this.shell.showDashboard({ what: "log" });
  }

  // A page put its log panel away (Back): no more lines, when it's the page showing the log
  hidden(from: DialogTarget): void {
    if (this.page?.target === from) this.stop();
  }

  private get seen(): boolean {
    return this.shell.dashboardShown && !this.lock.locked;
  }

  private stop(): void {
    if (this.more) clearImmediate(this.more.timer);
    this.more = undefined;
    this.missed = false;
    this.page?.closing.dispose();
    this.page = undefined;
  }

  // Seen again after lines were missed: every line again
  private seenAgain(): void {
    if (this.disposed || !this.page || !this.missed || !this.seen) return;
    this.missed = false;
    this.page.target.post({ type: "appLog", lines: this.shell.logLines() });
  }

  // A new line of the log: to the page showing it, with the others of this turn (none: nobody looks at the log; nobody
  // sees the dashboard: missed, sent when it's seen again)
  private logged(line: string): void {
    if (this.disposed || !this.page) return;
    if (!this.seen) {
      if (this.more) clearImmediate(this.more.timer);
      this.more = undefined;
      this.missed = true;
      return;
    }
    if (this.missed) return this.seenAgain(); // (seen, its lines missed: all of them, this one with them)
    if (this.more) {
      this.more.lines.push(line);
      return;
    }
    const target = this.page.target;
    const more = { lines: [line], timer: setImmediate(() => {
      if (this.more === more) this.more = undefined;
      if (this.disposed || this.page?.target !== target) return;
      // (hidden or locked in the turn it waited: missed, as a line logged then, and sent when it's seen again)
      if (!this.seen) this.missed = true;
      else target.post({ type: "appLog", lines: more.lines, more: true });
    }) };
    this.more = more;
  }
}
