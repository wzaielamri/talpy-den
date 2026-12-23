// Talpy Chat's part for other coding agents' chats (chatPanes.ts: its agentOpen, sends, answers), loaded as the first
// of their chats opens or is driven (its code is the agents': a Claude-only window never loads it)

import * as fs from "node:fs";
import * as path from "node:path";
import { registryIdOf, type AcpAgentId } from "../../agents";
import { readBytes } from "../../cacheFile";
import type { ChatDriver, Picture } from "../../chatDriver";
import type { Dashboard } from "../../dashboard";
import type { ClientKind } from "../../protocol/hello";
import { hostWhere } from "../../shared/model";
import { oneLine, picturesIn, type Offers, type PaneChat, type SendHow, type SendResult } from "../../shared/pane";
import type { Answers, AskShown, ChatRef, Decision } from "../../shared/types";
import { agentInfo } from "../info";
import { adapterMissing, adapterText, foundKept } from "./find";
import type { AcpHost, SharedQuestion } from "./host";
import { chatIdOf, chatKeyOf } from "./ids";
import { fileLinks } from "./links";
import { machineKey, machineOf } from "./machine";
import { registryAgent } from "./registry";

// A picture an agent takes: each one this big at most, all of a message's together this big; by their names' endings
const PICTURE_MAX = 20 * 2 ** 20;
const PICTURES_MAX = 40 * 2 ** 20; // (all of them in one message)
const PICTURE_MIME: Record<string, string> = { ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp", ".gif": "image/gif" };
const NOTE_QUEUED = "Answered. Your note goes when the agent's turn ends.";

// Another agent's chat as the agents' host has it, or would once it's open: its key there, its machine (as the
// dashboard names it: "" this computer), agent, session id and folder (AgentOpens.chatOf)
export interface AgentChat { key: string; machine: string; agent: AcpAgentId; sessionId: string; cwd: string }

type Opened = { ok: boolean; message: string; final?: boolean };

// Another agent's chats being opened again from a window's Talpy Chat: what it asks of the window's panes (the agents'
// host as the session has it, the dashboard; a question asked before an open, the window's)
export class AgentOpens {
  // Another agent's chats being opened again, by their key in the agents' host: what came of each
  private readonly opening = new Map<string, Promise<Opened>>();

  constructor(private readonly p: { dash: Pick<Dashboard, "agentChatOf" | "agentLaunch">; ask(q: SharedQuestion): Promise<boolean>; client?: ClientKind }) {}

  // Another agent's chat as Talpy Den knows it (AgentChat): by its row's key (an agent's names its session id), else the
  // host's chat of its id, else the one of that id the dashboard knows (its record, the agent's own list: a Recap's or a
  // kept tile's id is route-safe, ids.ts chatIdOf, not always its session id). None: not one Talpy Den knows
  chatOf(chat: Pick<ChatRef, "key" | "host" | "profileDir" | "cwd"> & { chatId: string }, host: AcpHost | undefined): AgentChat | null {
    const agent = chat.profileDir as AcpAgentId, machine = chat.host ?? "", id = chat.chatId;
    const prefix = chatKeyOf(machineOf(machine), agent, "");
    if (chat.key.startsWith(prefix)) {
      const sessionId = chat.key.slice(prefix.length);
      if (sessionId && chatIdOf(sessionId) === id) return { key: chat.key, machine, agent, sessionId, cwd: chat.cwd ?? "" };
    }
    const open = host?.chats().find((c) => c.agent === agent && c.chatId === id && machineKey(c.machine) === machine);
    if (open) return { key: open.key, machine, agent, sessionId: open.state.sessionId, cwd: open.state.cwd };
    const known = this.p.dash.agentChatOf(machine, agent, id);
    return known ? { key: chatKeyOf(machineOf(machine), agent, known.sessionId), machine, agent, sessionId: known.sessionId, cwd: known.cwd || (chat.cwd ?? "") } : null;
  }

  // A known chat's open again in the agents' host (AcpHost.open: its history replayed, where the agent can): the one
  // under way (going), else one started now unless the host has the chat (at work, idle, stopped, opening; another
  // window's open too: none)
  open(host: AcpHost, known: AgentChat): { going?: Promise<Opened>; opening?: Promise<Opened> } {
    const going = this.opening.get(known.key);
    if (going) return { going, opening: going };
    if (host.chat(known.key)) return {};
    const opening = this.openAgentChat(host, known).catch((e: unknown) => ({ ok: false, message: e instanceof Error ? e.message : String(e) }));
    this.opening.set(known.key, opening);
    void opening.then(() => this.opening.get(known.key) === opening && this.opening.delete(known.key));
    return { opening };
  }

  // The name you give a known chat (AcpHost.rename; "": the agent's again), open here or not. False: its folder isn't
  // known, so it can't be kept
  rename(host: AcpHost, c: AgentChat, name: string): boolean {
    const known = this.p.dash.agentChatOf(c.machine, c.agent, chatIdOf(c.sessionId));
    const cwd = c.cwd || (known?.cwd ?? "");
    if (!cwd) return false;
    host.rename({ machine: c.machine, agent: c.agent, sessionId: c.sessionId, cwd, title: known?.title ?? null, lastAt: known?.lastAt ?? Date.now() }, name);
    return true;
  }

  // (open's: how its agent starts there, as the chat started, else as a new chat with it would)
  private async openAgentChat(host: AcpHost, c: AgentChat): Promise<Opened> {
    const launch = await this.p.dash.agentLaunch(c.machine, c.agent, c.sessionId);
    if (!launch) {
      const { name } = agentInfo(c.agent), where = c.machine ? hostWhere(c.machine) : "on this computer";
      const a = registryAgent(registryIdOf(c.agent));
      const bare = !!a && adapterMissing(foundKept(machineOf(c.machine), [a]) ?? [], a.id);
      return { ok: false, message: bare ? adapterText([name], where) : `${name} isn't installed ${where}.` };
    }
    const lastAt = this.p.dash.agentChatOf(c.machine, c.agent, chatIdOf(c.sessionId))?.lastAt;
    const r = await host.open(machineOf(c.machine), c.agent, c.sessionId, c.cwd, launch, { ask: (q) => this.p.ask(q), client: this.p.client, ...(lastAt ? { lastAt } : {}) });
    return { ok: r.ok, message: r.message, ...(r.final ? { final: true } : {}) };
  }
}

const FOLDERS_KEPT = 4; // (the newest: a folder may have 20000 files)

// What an agent's chat's box offers, as a Claude chat's does: its own / commands and your messages in it (its driver's, in
// memory), its folder's files after @, and your prompts there after your own of the chat (pane.py --complete for the
// folder on its machine, no chat named; kept as last read, for the chat's other page and while they're read again)
export class AgentFolders {
  private readonly kept = new Map<string, { files: string[]; linked: string[]; history: string[] }>();

  constructor(private readonly p: { pane(args: string[], timeout: number): Promise<Record<string, any>>; configDirArgs(): string[] }) {}

  // What it offers now, nothing read
  offers(driver: ChatDriver, chat: ChatRef): Offers {
    const own = driver.offers(chat), there = this.kept.get(folderKey(driver, chat));
    return there ? { ...own, files: there.files, history: [...new Set([...own.history, ...there.history])] } : own;
  }

  // ... its folder read again first (one that can't be: as it was)
  async read(driver: ChatDriver, chat: ChatRef): Promise<Offers> {
    const cwd = driver.folder(chat), host = chat.host ?? "", key = folderKey(driver, chat);
    if (cwd) {
      const r = await this.p.pane(["--complete", "-", "--cwd", cwd, ...(host ? ["--host", host] : this.p.configDirArgs())], host ? 60000 : 20000);
      if (r.ok) {
        const texts = (list: unknown) => (Array.isArray(list) ? list.filter((x): x is string => typeof x === "string") : []);
        this.kept.delete(key);
        const files = texts(r.files), none = Array.isArray(r.noLink) ? new Set(texts(r.noLink)) : null;
        this.kept.set(key, { files, linked: none ? files.filter((f) => !none.has(f)) : [], history: texts(r.history) });
        if (this.kept.size > FOLDERS_KEPT) this.kept.delete(this.kept.keys().next().value!);
      }
    }
    return this.offers(driver, chat);
  }

  // Those a message that names them goes with a link to, on a host or in a container (links.ts: here, it looks itself)
  linked(driver: ChatDriver, chat: ChatRef): readonly string[] {
    return this.kept.get(folderKey(driver, chat))?.linked ?? [];
  }
}

function folderKey(driver: ChatDriver, chat: ChatRef): string {
  return `${chat.host ?? ""}|${driver.folder(chat)}`;
}

// Your message to another agent's chat, through its driver: your pictures in it ([Image: path], as the box puts them:
// picturesIn) go with it, read from Talpy Den's pictures folder (dir), "[Image #1]" where each was; a path elsewhere
// stays as it is. Each is looked at before any is read: an agent that takes none, one gone, one too big, all of them
// too big together, refused first. The files it names go with it as links (links.ts; listed: AgentFolders.linked).
// What you wrote goes with it as its draft (the box gets it back should it not go)
export async function sendThrough(driver: ChatDriver, chat: ChatRef, text: string, how: SendHow, dir: string, listed: readonly string[] = []): Promise<SendResult> {
  const files = picturesIn(text).map((p) => ({ token: `[Image: ${p}]`, file: path.resolve(p), mime: PICTURE_MIME[path.extname(p).toLowerCase()] }))
    .filter((x) => !!x.mime && x.file.startsWith(dir + path.sep));
  if (files.length && !driver.takesPictures(chat)) return { ok: false, message: `${driver.name(chat)} doesn't take pictures.` };
  let total = 0;
  for (const x of files) {
    const st = await fs.promises.lstat(x.file).catch(() => null); // (the cache's: a link there may lead to any file of yours)
    if (!st?.isFile()) return { ok: false, message: `That picture isn't there anymore: ${path.basename(x.file)}` };
    if (st.size > PICTURE_MAX) return { ok: false, message: `That picture is too big (over ${PICTURE_MAX / 2 ** 20} MB).` };
    total += st.size;
    if (total > PICTURES_MAX) return { ok: false, message: `Those pictures are too big together (over ${PICTURES_MAX / 2 ** 20} MB).` };
  }
  const pictures: Picture[] = [];
  let said = text;
  for (const x of files) {
    const data = await readBytes(x.file, PICTURE_MAX);
    if (!data) return { ok: false, message: `That picture isn't there anymore: ${path.basename(x.file)}` };
    pictures.push({ mime: x.mime, data: data.toString("base64") });
    said = said.split(x.token).join(`[Image #${pictures.length}]`);
  }
  const links = await fileLinks(said, driver.folder(chat), chat.host ?? "", listed);
  return driver.send(chat, said, pictures, { how, draft: text, ...(links.length ? { files: links } : {}) });
}

// Another agent's answer, through its driver (by the ask shown: its id); one that didn't go is said on the dashboard's
// line, as Claude's. A No with a note (Deny, a reject choice of its own, a form declined): the note goes as your next
// message (send: the agent has no place for it in its answer), after its turn if it works on; one that doesn't go is
// said (warn: the answer went, the note didn't), and back in a box: the page's that answered (fromPage: it does
// that), else its Talpy Chat's (draftBack: opened for it where none is), as Claude's reply that didn't go
export async function answerThrough(driver: ChatDriver, chat: ChatRef, decision: Decision, shown: AskShown | null, note: string,
                                    answers: Answers | undefined, fromPage: boolean, p: {
                                      error(message: string): void;
                                      send(chat: ChatRef, text: string): Promise<SendResult>;
                                      draftBack(chat: ChatRef, text: string, message: string): void;
                                    }): Promise<{ ok: boolean; message: string; changed?: boolean; warn?: boolean }> {
  const { rejected, ...r } = await driver.answer(chat, decision, shown, answers);
  if (!r.ok) {
    p.error(`Couldn't answer ${chat.name || "the chat"}: ${r.message}`);
    return r;
  }
  if (!rejected || !note.trim()) return r;
  const sent = await p.send(chat, note);
  if (sent.ok) return sent.went ? r : { ...r, message: NOTE_QUEUED };
  p.error(`Couldn't send your note to ${chat.name || "the chat"}: ${sent.message}`);
  const message = `Answered, but your note wasn't sent: ${sent.message.replace(/\.$/, "")}. It's back in the box.`;
  if (!fromPage) p.draftBack(chat, note.trim(), message);
  return { ...r, message, warn: true };
}

// Another agent's messages waiting for its turn's end, as Talpy Chat's line shows Claude's (PaneChat.queued): the
// oldest, and how many more; none, none
export function agentQueued(texts: string[], key: string): PaneChat["queued"] {
  if (!texts.length) return null;
  const first = oneLine(texts[0]);
  return { id: `${key}#${texts.length}`, prompt: texts.length > 1 ? `${first} (and ${texts.length - 1} more)` : first, error: "", back: true,
           ...(texts.length > 1 ? { count: texts.length } : {}) };
}
