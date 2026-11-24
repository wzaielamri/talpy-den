// The app's log as its host shows it (VS Code's Show Log: its Output view on the channel): the dashboard brought up
// with its log panel, every line the log keeps (appLog); then each new line, those of one turn in one post, to that
// page alone, while its panel shows. Its Back (appHide log), or the page gone, ends that: Show Log again sends every
// line again.

import type { Disposable } from "../events";
import type { AppShell, AppTarget } from "./appShell";

export class AppLogView implements Disposable {
  private page: { target: AppTarget; closing: Disposable } | undefined; // (the dashboard's page showing the log)
  private more: { lines: string[]; timer: NodeJS.Immediate } | undefined; // (new lines to post, once this turn is over)
  private disposed = false;
  private readonly logging: Disposable;

  constructor(private readonly shell: AppShell) {
    this.logging = shell.onDidLog((line) => this.logged(line));
  }

  dispose(): void {
    this.disposed = true;
    this.logging.dispose();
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

  // Its panel went (Back): no more lines
  hidden(): void {
    this.stop();
  }

  private stop(): void {
    if (this.more) clearImmediate(this.more.timer);
    this.more = undefined;
    this.page?.closing.dispose();
    this.page = undefined;
  }

  // A new line of the log: to the page showing it, with the others of this turn (none: nobody looks at the log)
  private logged(line: string): void {
    if (this.disposed || !this.page) return;
    if (this.more) {
      this.more.lines.push(line);
      return;
    }
    const target = this.page.target;
    const more = { lines: [line], timer: setImmediate(() => {
      if (this.more === more) this.more = undefined;
      if (!this.disposed && this.page?.target === target) target.post({ type: "appLog", lines: more.lines, more: true });
    }) };
    this.more = more;
  }
}
