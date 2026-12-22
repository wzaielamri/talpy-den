// The other agents' turns, for the Recap (week.py reads them, --agents): when each began and ended, in which chat, and
// when it waited for your answer. Claude Code's transcripts say this for its own chats; no other agent's chats are
// read, so the ACP host writes a line here as each turn ends (host.ts logTurn). One file in Talpy Den's state folder,
// $XDG_STATE_HOME/talpy-den/agent-turns.jsonl, 0600, on this computer for the chats on hosts and in containers too,
// with this computer's clock: a JSON object a line, oldest first. Nothing else of what was said is in it (the chat's
// name is its title, or your first message's first line, as its record has it: records.ts).
// - A line is one append (O_APPEND), so two cores may write at once. One that can't be written is dropped, and the log
//   says so once, in a fixed line: no path and nothing of the chat.
// - A file larger than TURNS_FILE_MAX keeps its newest half, at a core's first line. week.py takes out what's older than
//   30 days while the Recap's history is off, and deletes it with the rest of that history.

import * as fs from "node:fs";
import * as path from "node:path";
import type { AcpAgentId } from "../../agents";
import { sweepTemps, tempOf } from "../../app/stateFile";

export const TURNS_FILE = "agent-turns.jsonl";
export const TURNS_FILE_MAX = 20 * 1024 * 1024; // (a turn's line is about 300 bytes)
// The most waits (and pauses) a line has: the first ones
export const WAITS_MAX = 200;

export type Span = [from: number, to: number]; // ms since the epoch

export interface LoggedTurn {
  v: 1;
  machine: string; // machineKey: "" this computer, else the host's or the container's ident
  agent: AcpAgentId;
  name: string; // the agent's ("Gemini CLI"; a model server's agent: the name you gave the server)
  chat: string; // Talpy Den's chat id (ids.ts chatIdOf)
  title: string | null; // its record's
  cwd: string;
  start: number; // your message went to the agent
  end: number;
  waits: Span[]; // each time it waited for your answer
  pauses?: Span[]; // each PAUSE_MS or more with nothing from the agent (the computer slept): no work
  stop: string; // ACP's stop reason, "error" (it failed), or "ended" (its agent ended, or Talpy Den's core did)
}

export class TurnLog {
  private checked = false; // the file's size and last line, before this core's first line (and after one that failed)
  private failed = false; // (said in the log)

  constructor(private readonly file: string, private readonly log: (m: string) => void, private readonly max = TURNS_FILE_MAX) {}

  /** A turn's line, appended; never throws */
  add(turn: LoggedTurn): void {
    try {
      let line = JSON.stringify({ ...turn, waits: turn.waits.slice(0, WAITS_MAX), ...(turn.pauses ? { pauses: turn.pauses.slice(0, WAITS_MAX) } : {}) }) + "\n";
      if (!this.checked) {
        fs.mkdirSync(path.dirname(this.file), { recursive: true, mode: 0o700 });
        if (this.check()) line = "\n" + line;
        this.checked = true;
      }
      fs.appendFileSync(this.file, line, { mode: 0o600 });
    } catch (error) {
      const { code } = error as NodeJS.ErrnoException; // (never its message: it has the path)
      if (!this.failed) this.log(`agent turns: a turn can't be written for the Recap${code ? ` (${code})` : ""}`);
      this.failed = true;
      this.checked = false; // (a part of it may be there)
    }
  }

  // Cuts a file larger than max to its newest half, from a line's start; true: its last line was cut short (a core
  // that crashed as it wrote, a full disk), so the next one needs a line of its own. A file another core (or week.py)
  // replaced meanwhile is looked at again. A line another core appends between the last look and the rename is lost
  private check(): boolean {
    let fd: number;
    try {
      fd = fs.openSync(this.file, "r");
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return false;
      throw error;
    }
    try {
      const { size, ino } = fs.fstatSync(fd);
      if (!size) return false;
      if (size <= this.max) return bytes(fd, size - 1, size)[0] !== NEWLINE;
      sweepTemps(this.file);
      const temp = tempOf(this.file);
      try {
        const half = bytes(fd, size - Math.floor(this.max / 2), size);
        fs.writeFileSync(temp, half.subarray(half.indexOf(NEWLINE) + 1), { mode: 0o600 });
        const since = fs.fstatSync(fd).size;
        if (since > size) fs.appendFileSync(temp, bytes(fd, size, since));
        if (fs.statSync(this.file, { throwIfNoEntry: false })?.ino === ino) fs.renameSync(temp, this.file);
      } finally {
        fs.rmSync(temp, { force: true });
      }
    } finally {
      fs.closeSync(fd);
    }
    return this.check();
  }
}

function bytes(fd: number, from: number, to: number): Buffer {
  const into = Buffer.alloc(to - from);
  return into.subarray(0, fs.readSync(fd, into, 0, into.length, from));
}

const NEWLINE = 10;
