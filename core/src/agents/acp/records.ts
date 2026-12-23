// The chats Talpy Den started with a coding agent: which agent on which machine, the agent's session id and Talpy
// Den's chat id for it, its folder and name (title: the agent's title, else your first message's first line; yours: the
// name you gave it, which its row shows instead), when it started and was last used, and how its agent started (launch: so it opens again as it
// started); nothing else of what was said in it. A chat is listed and opened again from here when its agent can't
// list its own. One file in Talpy Den's state folder,
// $XDG_STATE_HOME/talpy-den/agent-chats.json (recordsPath), 0600: a JSON array of these records, newest first, one a
// line.

import * as fs from "node:fs";
import * as path from "node:path";
import { isAcp, type AcpAgentId } from "../../agents";
import { sweepTemps, tempOf } from "../../app/stateFile";
import { chatIdOf } from "./ids";
import type { Launch } from "./registry";

export { RECORDS_FILE, recordsPath } from "./recordsPath";
export const RECORDS_PER_AGENT = 200; // newest lastAt kept per (machine, agent)
export const RECORDS_MAX = 2000; // newest lastAt kept in all
// The file's largest: a larger one reads as none (and is replaced at the next write), and a write keeps the newest
// records that fit (a record is a few hundred bytes, so RECORDS_MAX of them fit unless their texts are very long)
export const RECORDS_FILE_MAX = 2 * 1024 * 1024;
// A title (a chat's name) is kept as given, cut to this many characters (UTF-16 units; never half of a character)
export const TITLE_MAX = 200;
// The longest machine, agent id, session id or folder a record holds (a path's longest): a longer one isn't a record
const TEXT_MAX = 4096;
// A launch's most words and variables, and its most characters in all (as JSON): a larger one isn't kept (the record
// is, without it)
const LAUNCH_WORDS = 64, LAUNCH_VARS = 32, LAUNCH_MAX = 4096;
const LAUNCH_KINDS: readonly string[] = ["own", "npx", "uvx", "custom"];
const VAR_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;
// (a model server's agent: its id names the server, and nothing else of its start is recorded)
const SERVER_AGENT = "acp:server-";
// How often all() and the lookups look at the file (a stat) for another core's write, at most
const CHECK_MS = 2000;
// How often a write finds that another core wrote the file meanwhile and makes its change again on that, before it
// gives up (updateObjectFile's)
const TRIES = 6;

export interface ChatRecord {
  machine: string; // machineKey: "" this computer, else the host's or the container's ident
  agent: AcpAgentId;
  sessionId: string;
  chatId: string; // chatIdOf(sessionId)
  cwd: string;
  title: string | null;
  yours?: string; // the name you gave it (Rename…)
  startedAt: number; // ms since the epoch; 0: not known (a chat the agent had before Talpy Den did)
  lastAt: number;
  launch?: RecordedLaunch;
}

// How a chat's agent started: the launch's kind, its command's words and the environment overrides it started with
// (settings such as Goose's Ollama provider, model and address; never a key: a model server's chat has no launch here,
// its agent's id names the server, and its key is read from the keyring at each start)
export interface RecordedLaunch {
  kind: Launch["kind"];
  argv: string[];
  env: Record<string, string>;
}

const isText = (v: unknown, min: number): v is string => typeof v === "string" && v.length >= min && v.length <= TEXT_MAX;
const isTime = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v) && v >= 0;

export function cutTitle(title: string): string {
  if (title.length <= TITLE_MAX) return title;
  const high = title.charCodeAt(TITLE_MAX - 1);
  return title.slice(0, high >= 0xd800 && high <= 0xdbff ? TITLE_MAX - 1 : TITLE_MAX);
}

/** v as a launch of the listed fields only; null when it isn't one, or is larger than LAUNCH_MAX */
export function recordedLaunchOf(v: unknown): RecordedLaunch | null {
  if (!v || typeof v !== "object" || Array.isArray(v)) return null;
  const { kind, argv, env } = v as Record<string, unknown>;
  if (typeof kind !== "string" || !LAUNCH_KINDS.includes(kind) || !Array.isArray(argv) || !argv.length || argv.length > LAUNCH_WORDS
      || !argv.every((w) => typeof w === "string") || !argv[0] || !env || typeof env !== "object" || Array.isArray(env)) return null;
  const vars = Object.entries(env as Record<string, unknown>);
  if (vars.length > LAUNCH_VARS || !vars.every(([k, x]) => VAR_NAME.test(k) && typeof x === "string")) return null;
  const launch: RecordedLaunch = { kind: kind as Launch["kind"], argv: [...(argv as string[])], env: Object.fromEntries(vars) as Record<string, string> };
  return JSON.stringify(launch).length <= LAUNCH_MAX ? launch : null;
}

/** v as a record of the listed fields only, its title cut (a launch that isn't one left out); null when it isn't one */
function recordOf(v: unknown): ChatRecord | null {
  if (!v || typeof v !== "object" || Array.isArray(v)) return null;
  const { machine, agent, sessionId, chatId, cwd, title, startedAt, lastAt } = v as Record<string, unknown>;
  if (!isText(machine, 0) || !isText(agent, 5) || !isAcp(agent as AcpAgentId) || !isText(sessionId, 1)
      || chatId !== chatIdOf(sessionId) || !isText(cwd, 1) || !(title === null || typeof title === "string")
      || !isTime(startedAt) || !isTime(lastAt)) return null;
  const launch = agent.startsWith(SERVER_AGENT) ? null : recordedLaunchOf((v as Record<string, unknown>).launch);
  const yours = (v as Record<string, unknown>).yours;
  return { machine, agent: agent as AcpAgentId, sessionId, chatId, cwd, title: title === null ? null : cutTitle(title),
           ...(typeof yours === "string" && yours ? { yours: cutTitle(yours) } : {}), startedAt, lastAt, ...(launch ? { launch } : {}) };
}

const keyOf = (machine: string, agent: string, sessionId: string): string => JSON.stringify([machine, agent, sessionId]);
const keyOfRecord = (r: ChatRecord): string => keyOf(r.machine, r.agent, r.sessionId);

/** Newest first; one record a chat (its newest); RECORDS_PER_AGENT a (machine, agent), RECORDS_MAX in all */
function kept(records: ChatRecord[]): ChatRecord[] {
  const seen = new Set<string>();
  const perAgent = new Map<string, number>();
  const out: ChatRecord[] = [];
  for (const r of [...records].sort((a, b) => b.lastAt - a.lastAt)) {
    if (out.length >= RECORDS_MAX) break;
    const key = keyOfRecord(r);
    const agent = JSON.stringify([r.machine, r.agent]);
    const n = perAgent.get(agent) ?? 0;
    if (seen.has(key) || n >= RECORDS_PER_AGENT) continue;
    seen.add(key);
    perAgent.set(agent, n + 1);
    out.push(r);
  }
  return out;
}

// Changes not in the file yet, by chat key (keyOf): the record put, or when it was removed. Changes to different chats
// don't depend on each other's order, and a chat's last change is the one that counts, so one a chat is enough.
type Removed = { removedAt: number };
type Pending = ReadonlyMap<string, ChatRecord | Removed>;

const isRemoved = (c: ChatRecord | Removed): c is Removed => "removedAt" in c;

// records with the changes made: a record of the file's newer than a change to its chat (another core's, its chat at
// work after this one put or removed it) kept over that change
function applied(records: ChatRecord[], pending: Pending): ChatRecord[] {
  if (pending.size === 0) return records;
  const put = [...pending.values()].filter((c): c is ChatRecord => !isRemoved(c));
  const removed = (r: ChatRecord) => {
    const c = pending.get(keyOfRecord(r));
    return !!c && isRemoved(c) && r.lastAt <= c.removedAt;
  };
  // (put first: of two with one lastAt, the one put is newer; kept() keeps a chat's newest)
  return kept([...put, ...records.filter((r) => !removed(r))]);
}

// A file's stamp: which file it is (device, inode), its size and its time of change, to its nanosecond. Each write is
// a new file renamed over the file, so another core's write gives a new stamp. null: there's no file; "!" and the
// error's code: it can't be looked at.
const stampOf = (s: fs.BigIntStats): string => `${s.dev}:${s.ino}:${s.size}:${s.mtimeNs}`;

function statStamp(file: string): string | null {
  try {
    return stampOf(fs.statSync(file, { bigint: true }));
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    return code === "ENOENT" ? null : `!${code}`;
  }
}

interface FileRead {
  records: ChatRecord[]; // those that are records, kept()
  stamp: string | null;
  problem: { cause: string; text: string } | null; // why it has none (not there aside: that's none and no problem)
  readable: boolean; // false: it can't be read, and isn't written over
}

// The file's records. One larger than RECORDS_FILE_MAX isn't read: it's none, like one that isn't JSON or a list. A
// parse error's own words aren't kept: they quote the file.
function readRecords(file: string): FileRead {
  const unreadable = (error: unknown): FileRead => {
    const code = (error as NodeJS.ErrnoException).code;
    // (its stamp: one no file has, so the next look at it tries again)
    return { records: [], stamp: `!${code}`, problem: { cause: `read:${code}`, text: `can't be read: ${(error as Error).message}` }, readable: false };
  };
  let fd: number;
  try {
    fd = fs.openSync(file, "r");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return { records: [], stamp: null, problem: null, readable: true };
    return unreadable(error);
  }
  let stamp: string;
  let text: string;
  try {
    const s = fs.fstatSync(fd, { bigint: true });
    stamp = stampOf(s);
    if (s.size > BigInt(RECORDS_FILE_MAX)) return { records: [], stamp, problem: { cause: "large", text: "is larger than 2 MB" }, readable: true };
    text = fs.readFileSync(fd, "utf8");
  } catch (error) {
    return unreadable(error);
  } finally {
    try {
      fs.closeSync(fd);
    } catch {
      // (what was read is what counts)
    }
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return { records: [], stamp, problem: { cause: "json", text: "isn't JSON" }, readable: true };
  }
  if (!Array.isArray(parsed)) return { records: [], stamp, problem: { cause: "list", text: "isn't a list" }, readable: true };
  return { records: kept(parsed.map(recordOf).filter((r): r is ChatRecord => r !== null)), stamp, problem: null, readable: true };
}

/** The file's text: the newest of records that fit in RECORDS_FILE_MAX, one a line; and those records */
function fileOf(records: ChatRecord[]): { records: ChatRecord[]; text: string } {
  const lines: string[] = [];
  let size = "[\n\n]\n".length;
  for (const r of records) {
    const line = JSON.stringify(r);
    size += Buffer.byteLength(line, "utf8") + ",\n".length;
    if (size > RECORDS_FILE_MAX) break;
    lines.push(line);
  }
  return { records: records.slice(0, lines.length), text: lines.length ? `[\n${lines.join(",\n")}\n]\n` : "[]\n" };
}

/** A temp file of text, created 0600 (never wider) and flushed to the disk; its stamp, which the rename keeps */
function writeTemp(temp: string, text: string): string {
  const fd = fs.openSync(temp, "wx", 0o600);
  try {
    fs.writeFileSync(fd, text);
    fs.fsyncSync(fd);
    return stampOf(fs.fstatSync(fd, { bigint: true }));
  } finally {
    fs.closeSync(fd);
  }
}

// (a record a caller can change: its launch's words and variables its own too)
const copyOf = (r: ChatRecord): ChatRecord => (r.launch ? { ...r, launch: { ...r.launch, argv: [...r.launch.argv], env: { ...r.launch.env } } } : { ...r });

const same = (a: ChatRecord[], b: ChatRecord[]): boolean => JSON.stringify(a) === JSON.stringify(b);

export interface RecordsOptions {
  // A problem with the file, once a cause: its path and why, never a chat's title or ids; and the cause alone ("read:"
  // or "write:" and the error's code, "large", "json", "list", "invalid", "busy"), for a log that mustn't hold a path
  log?: (m: string, cause: string) => void;
  now?: () => number;
}

// What this holds is the file's records as last read or written, with the changes the file doesn't have yet; all()
// and the lookups answer from it (copies: a caller can't change it), and look at the file again (a stat) at most once
// in CHECK_MS, reading it only when another core changed it. Only a put or a remove writes. A file that isn't JSON or
// a list, or is too large, reads as none and is replaced at the next write; one that can't be read is never written
// over. Nothing here throws.
export class ChatRecords {
  private base: ChatRecord[] = [];
  private stamp: string | null = null; // the file's when it was last read or written
  private readonly pending = new Map<string, ChatRecord | Removed>();
  private records: ChatRecord[] = [];
  private bySession = new Map<string, ChatRecord>();
  private byChat = new Map<string, ChatRecord>();
  private checkedAt: number;
  private readonly logged = new Set<string>(); // (the causes logged since the file was last read or written well)
  private readonly log: (m: string, cause: string) => void;
  private readonly now: () => number;

  constructor(private readonly file: string, options: RecordsOptions = {}) {
    this.log = options.log ?? (() => undefined);
    this.now = options.now ?? Date.now;
    this.checkedAt = this.now();
    this.load();
  }

  all(): ChatRecord[] {
    this.fresh();
    return this.records.map(copyOf);
  }

  /** Records r (in place of the chat's record, if it has one) */
  put(r: ChatRecord): void {
    const record = recordOf(r);
    if (!record) return this.note("invalid", "a record that isn't one wasn't kept");
    this.change(keyOfRecord(record), record);
  }

  remove(machine: string, agent: AcpAgentId, sessionId: string): void {
    this.change(keyOf(machine, agent, sessionId), { removedAt: this.now() });
  }

  bySessionId(machine: string, agent: AcpAgentId, sessionId: string): ChatRecord | undefined {
    this.fresh();
    const r = this.bySession.get(keyOf(machine, agent, sessionId));
    return r && copyOf(r);
  }

  byChatId(machine: string, agent: AcpAgentId, chatId: string): ChatRecord | undefined {
    this.fresh();
    const r = this.byChat.get(keyOf(machine, agent, chatId));
    return r && copyOf(r);
  }

  /** How a chat's agent started (its record's launch); with no session id, how the agent's newest chat there with a
   * launch recorded started. None: no such record */
  launchOf(machine: string, agent: AcpAgentId, sessionId?: string): RecordedLaunch | undefined {
    this.fresh();
    const r = sessionId !== undefined ? this.bySession.get(keyOf(machine, agent, sessionId))
      : this.records.find((x) => x.machine === machine && x.agent === agent && x.launch);
    return r?.launch && copyOf(r).launch;
  }

  private change(key: string, change: ChatRecord | Removed): void {
    this.pending.delete(key); // (its newest last: the first ones go first below)
    this.pending.set(key, change);
    this.write();
    this.prune();
    this.hold();
  }

  // What waits for the file (it can't be written now) keeps to what a write would keep: the puts kept() keeps, the
  // RECORDS_MAX newest removes
  private prune(): void {
    if (this.pending.size <= RECORDS_PER_AGENT) return;
    const puts = new Set(kept([...this.pending.values()].filter((c): c is ChatRecord => !isRemoved(c))).map(keyOfRecord));
    let removes = [...this.pending.values()].filter(isRemoved).length;
    for (const [key, c] of this.pending) {
      if (isRemoved(c) ? removes-- > RECORDS_MAX : !puts.has(key)) this.pending.delete(key);
    }
  }

  private note(cause: string, message: string): void {
    if (this.logged.has(cause)) return;
    this.logged.add(cause);
    this.log(`agent chats: ${message}`, cause);
  }

  private hold(): void {
    this.records = applied(this.base, this.pending);
    this.bySession = new Map(this.records.map((r) => [keyOfRecord(r), r]));
    this.byChat = new Map(this.records.map((r) => [keyOf(r.machine, r.agent, r.chatId), r]));
  }

  // The file read again when it changed since it was last read or written (another core wrote it): looked at at most
  // once in CHECK_MS
  private fresh(): void {
    const now = this.now();
    if (now >= this.checkedAt && now - this.checkedAt < CHECK_MS) return;
    this.checkedAt = now;
    if (statStamp(this.file) !== this.stamp) this.load();
  }

  private load(): void {
    const read = readRecords(this.file);
    this.stamp = read.stamp;
    if (read.problem === null) this.logged.clear();
    else this.note(read.problem.cause, `${this.file} ${read.problem.text}; read as none${read.readable ? " (the next write replaces it)" : ", and not written over"}`);
    if (read.readable) this.base = read.records;
    this.hold();
  }

  // Writes what this holds to the file. A write starts from the file as it is now, not from what this holds: each
  // core that runs agents has one of these (the app's service, each VS Code window's), and one's write keeps the
  // others' records and removals. The text goes to a temp file beside the file, created 0600 and flushed to the disk;
  // then the file is looked at again (a stat), and when another core wrote it meanwhile the change is made again on
  // what it holds now (up to TRIES times), else the temp file is renamed over it. A crash leaves the old file or the
  // new one; another core's write is lost only when it lands between that last look and the rename, a few
  // instructions. Writes are synchronous: the file is small and written only when a chat is recorded or removed, never
  // per message, and one runs to its rename before the next starts, so two puts of one core can't interleave. A write
  // that fails or is refused keeps its changes here, where the lookups see them, and the next write takes them along;
  // its cause is logged once.
  private write(): void {
    let read = readRecords(this.file);
    for (let tries = 1; ; tries++) {
      this.stamp = read.stamp;
      if (!read.readable) {
        this.note(read.problem!.cause, `${this.file} ${read.problem!.text}; not written over (its changes are kept till it can be)`);
        return;
      }
      this.base = read.records;
      const { records, text } = fileOf(applied(read.records, this.pending));
      if (same(records, read.records)) {
        this.pending.clear(); // (nothing to write: the file has these changes already, or they change nothing)
        return;
      }
      let temp: string | undefined;
      try {
        fs.mkdirSync(path.dirname(this.file), { recursive: true, mode: 0o700 });
        sweepTemps(this.file);
        temp = tempOf(this.file);
        const written = writeTemp(temp, text);
        if (statStamp(this.file) === read.stamp) {
          fs.renameSync(temp, this.file);
          this.base = records;
          this.stamp = written;
          this.pending.clear();
          this.logged.clear();
          return;
        }
        fs.rmSync(temp, { force: true });
      } catch (error) {
        if (temp !== undefined) try { fs.rmSync(temp, { force: true }); } catch { /* (nothing more to do) */ }
        const message = (error as Error).message;
        this.note(`write:${(error as NodeJS.ErrnoException).code ?? message}`, `${this.file} can't be written: ${message}; its changes are kept till it can be`);
        return;
      }
      if (tries >= TRIES) {
        this.note("busy", `${this.file} kept changing while it was written (another program writes it); its changes are kept till the next write`);
        return;
      }
      read = readRecords(this.file);
    }
  }
}
