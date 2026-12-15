// The chats Talpy Den started with a coding agent: which agent on which machine, the agent's session id and Talpy
// Den's chat id for it, its folder and title, and when it started and was last used; never what was said in it. A
// chat is listed and opened again from here when its agent can't list its own. One file in Talpy Den's state folder,
// $XDG_STATE_HOME/talpy-den/agent-chats.json (RECORDS_FILE), 0600: a JSON array of these records, newest first.

import * as fs from "node:fs";
import * as path from "node:path";
import { isAcp, type AcpAgentId } from "../../agents";
import { sweepTemps, tempOf } from "../../app/stateFile";
import { chatIdOf } from "./ids";

export const RECORDS_FILE = "agent-chats.json";
export const RECORDS_PER_AGENT = 200; // newest lastAt kept per (machine, agent)
// A title is the agent's text: kept as given, cut to this many characters (UTF-16 units; never half of a character)
export const TITLE_MAX = 200;
// The longest machine, agent id, session id or folder a record holds (a path's longest): a longer one isn't a record
const TEXT_MAX = 4096;

export interface ChatRecord {
  machine: string; // machineKey: "" this computer, else the host's or the container's ident
  agent: AcpAgentId;
  sessionId: string;
  chatId: string; // chatIdOf(sessionId)
  cwd: string;
  title: string | null;
  startedAt: number; // ms since the epoch
  lastAt: number;
}

const isText = (v: unknown, min: number): v is string => typeof v === "string" && v.length >= min && v.length <= TEXT_MAX;
const isTime = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v) && v >= 0;

function cut(title: string): string {
  if (title.length <= TITLE_MAX) return title;
  const high = title.charCodeAt(TITLE_MAX - 1);
  return title.slice(0, high >= 0xd800 && high <= 0xdbff ? TITLE_MAX - 1 : TITLE_MAX);
}

/** v as a record of the listed fields only, its title cut; null when it isn't one */
function recordOf(v: unknown): ChatRecord | null {
  if (!v || typeof v !== "object" || Array.isArray(v)) return null;
  const { machine, agent, sessionId, chatId, cwd, title, startedAt, lastAt } = v as Record<string, unknown>;
  if (!isText(machine, 0) || !isText(agent, 5) || !isAcp(agent as AcpAgentId) || !isText(sessionId, 1)
      || chatId !== chatIdOf(sessionId) || !isText(cwd, 1) || !(title === null || typeof title === "string")
      || !isTime(startedAt) || !isTime(lastAt)) return null;
  return { machine, agent: agent as AcpAgentId, sessionId, chatId, cwd, title: title === null ? null : cut(title), startedAt, lastAt };
}

const keyOf = (machine: string, agent: string, sessionId: string): string => JSON.stringify([machine, agent, sessionId]);

/** Newest first; one record a chat (its newest); RECORDS_PER_AGENT a (machine, agent) */
function kept(records: ChatRecord[]): ChatRecord[] {
  const seen = new Set<string>();
  const perAgent = new Map<string, number>();
  return [...records].sort((a, b) => b.lastAt - a.lastAt).filter((r) => {
    const key = keyOf(r.machine, r.agent, r.sessionId);
    const agent = JSON.stringify([r.machine, r.agent]);
    const n = perAgent.get(agent) ?? 0;
    if (seen.has(key) || n >= RECORDS_PER_AGENT) return false;
    seen.add(key);
    perAgent.set(agent, n + 1);
    return true;
  });
}

// The file's records (those that aren't records dropped), and why it has none: not JSON, not a list, or it can't be
// read (not there aside: that's none and no problem). A parse error's own words aren't kept: they quote the file.
function readRecords(file: string): { records: ChatRecord[]; problem: string | null; readable: boolean } {
  let text: string;
  try {
    text = fs.readFileSync(file, "utf8");
  } catch (error) {
    const missing = (error as NodeJS.ErrnoException).code === "ENOENT";
    return { records: [], problem: missing ? null : `can't be read: ${(error as Error).message}`, readable: missing };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return { records: [], problem: "isn't JSON", readable: true };
  }
  if (!Array.isArray(parsed)) return { records: [], problem: "isn't a list", readable: true };
  return { records: kept(parsed.map(recordOf).filter((r): r is ChatRecord => r !== null)), problem: null, readable: true };
}

// The file is read once, here; lookups answer from what this holds (copies: a caller can't change it), and only a
// put or a remove writes. A file that isn't JSON or a list reads as none and is replaced at the next write; one that
// can't be read is never written over. Nothing here throws: a problem goes to log (the file's path and why, never a
// chat's title or ids).
export class ChatRecords {
  private records: ChatRecord[] = [];
  private bySession = new Map<string, ChatRecord>();
  private byChat = new Map<string, ChatRecord>();

  constructor(private readonly file: string, private readonly log: (m: string) => void = () => undefined) {
    const read = readRecords(file);
    if (read.problem !== null) log(`agent chats: ${file} ${read.problem}; starting with none${read.readable ? " (the next write replaces it)" : ""}`);
    this.hold(read.records);
  }

  all(): ChatRecord[] {
    return this.records.map((r) => ({ ...r }));
  }

  /** Records r (in place of the chat's record, if it has one) */
  put(r: ChatRecord): void {
    const record = recordOf(r);
    if (!record) {
      this.log("agent chats: a record that isn't one wasn't kept");
      return;
    }
    const key = keyOf(record.machine, record.agent, record.sessionId);
    this.write((base) => [record, ...base.filter((b) => keyOf(b.machine, b.agent, b.sessionId) !== key)]);
  }

  remove(machine: string, agent: AcpAgentId, sessionId: string): void {
    const key = keyOf(machine, agent, sessionId);
    this.write((base) => {
      const next = base.filter((b) => keyOf(b.machine, b.agent, b.sessionId) !== key);
      return next.length < base.length ? next : null;
    });
  }

  bySessionId(machine: string, agent: AcpAgentId, sessionId: string): ChatRecord | undefined {
    const r = this.bySession.get(keyOf(machine, agent, sessionId));
    return r && { ...r };
  }

  byChatId(machine: string, agent: AcpAgentId, chatId: string): ChatRecord | undefined {
    const r = this.byChat.get(keyOf(machine, agent, chatId));
    return r && { ...r };
  }

  private hold(records: ChatRecord[]): void {
    this.records = records;
    this.bySession = new Map(records.map((r) => [keyOf(r.machine, r.agent, r.sessionId), r]));
    this.byChat = new Map(records.map((r) => [keyOf(r.machine, r.agent, r.chatId), r]));
  }

  // A write starts from the file as it is now, not from what this holds: each core that runs agents has one of these
  // (the app's service, each VS Code window's), and one's write keeps the others' records. `change` gives the records
  // after, or null for no change. Writes are synchronous: the file is small (no content; RECORDS_PER_AGENT records an
  // agent at most) and written only when a chat is recorded or removed, never per message; and a synchronous write
  // runs to its rename before another starts, so two quick puts can't interleave and lose one. The text goes to a temp
  // file beside it, created 0600 (never wider, at no moment), renamed over the file: a crash leaves the old file or
  // the new. A failed write leaves the file and what this holds as they were.
  private write(change: (base: ChatRecord[]) => ChatRecord[] | null): void {
    const base = readRecords(this.file);
    if (!base.readable) {
      this.log(`agent chats: ${this.file} ${base.problem}; not written over`);
      return;
    }
    const changed = change(base.records);
    if (changed === null) {
      this.hold(base.records);
      return;
    }
    const records = kept(changed);
    let temp: string | undefined;
    try {
      fs.mkdirSync(path.dirname(this.file), { recursive: true, mode: 0o700 });
      sweepTemps(this.file);
      temp = tempOf(this.file);
      fs.writeFileSync(temp, JSON.stringify(records, null, 2) + "\n", { mode: 0o600, flag: "wx" });
      fs.renameSync(temp, this.file);
    } catch (error) {
      if (temp !== undefined) try { fs.rmSync(temp, { force: true }); } catch { /* (nothing more to do) */ }
      this.log(`agent chats: ${this.file} can't be written: ${(error as Error).message}`);
      return;
    }
    this.hold(records);
  }
}
