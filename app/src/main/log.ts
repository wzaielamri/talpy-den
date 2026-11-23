// The app's log: its own lines, its session's (HostServices.log, as AppHost hands them to the shell) and what its main
// process writes to the console (main.ts), in memory only: the last max lines (2000), which Show Log shows (Task 12).
// Nothing of it goes to stdout, stderr or a file (the plan's privacy rules: a line can carry a chat's name). Each line
// as VS Code's log output channel writes one: "<date> <time>.<ms> [<level>] <text>", its level VS Code's word for it
// (info, warning, error: the Output view reads a line by them).

import { Emitter, type Event } from "../../../core/src/events";

export type LogLevel = "info" | "warn" | "error";

const two = (n: number) => String(n).padStart(2, "0");

// (local time, as VS Code's log shows it)
function stamp(d: Date): string {
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())} ${two(d.getHours())}:${two(d.getMinutes())}:${two(d.getSeconds())}`
    + `.${String(d.getMilliseconds()).padStart(3, "0")}`;
}

export class Log {
  private readonly ring: string[] = [];
  private readonly added = new Emitter<string>();
  readonly onDidAdd: Event<string> = this.added.event; // (each line as it's added)

  constructor(private readonly max = 2000) {}

  line(level: LogLevel, text: string): void {
    const line = `${stamp(new Date())} [${level === "warn" ? "warning" : level}] ${text}`;
    this.ring.push(line);
    if (this.ring.length > this.max) this.ring.splice(0, this.ring.length - this.max);
    this.added.fire(line);
  }

  lines(): string[] {
    return [...this.ring];
  }
}
