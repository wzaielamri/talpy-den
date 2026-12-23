// The files a message to an agent names (@src/app.ts, as Talpy Chat's box puts them in), as links it goes with: ACP's
// resource_link, which every agent takes with a message's text. An agent may read such a file into the message at once,
// where the text alone has it look for it; the text stays as you typed it.
// - Only a file that's there, in the chat's folder: on this computer as the file system has it (a link in the folder
//   that leads out of it: none), on a host or in a container by the folder's files as Talpy Den last read them there
//   (listed: without what would have no link here, commands.py not_linked). Any other @word, a folder, a file elsewhere:
//   its text alone. A message may hold words that aren't yours (a summary Continue With… made), so a name in it never
//   points an agent out of the chat's own folder.
// - None for a file over LINK_BYTES: an agent may put a linked file whole into the message (goose does), and a long log
//   would fill the chat's context. From its name the agent reads the part it needs.
// - Each file once, LINKS_MAX of them.
// An agent gives them back as it repeats or replays your message, as links or as the text it made of them: that adds
// nothing to your words (isNamed, withoutLinks).

import * as fs from "node:fs";
import * as path from "node:path";
import { pathToFileURL } from "node:url";
import type { FileLink } from "../../chatDriver";
import { fileMentions } from "../../shared/pane";

export const LINKS_MAX = 50;
export const LINK_BYTES = 256 * 1024; // (commands.py's too)

export async function fileLinks(text: string, cwd: string, machine: string, listed: readonly string[] = []): Promise<FileLink[]> {
  const named = fileMentions(text);
  if (!named.length || !path.isAbsolute(cwd)) return [];
  const real = machine ? "" : await fs.promises.realpath(cwd).catch(() => "");
  const there = machine ? new Set(listed) : null;
  const isFile = there ? async (file: string) => there.has(path.relative(cwd, file)) : (file: string) => fileIn(real, file);
  const out = new Map<string, FileLink>();
  for (const names of named) {
    for (const name of names) {
      const file = path.resolve(cwd, name);
      if (!out.has(file) && !(await isFile(file))) continue;
      out.set(file, { uri: pathToFileURL(file).href, name: path.basename(file) });
      break;
    }
    if (out.size === LINKS_MAX) break;
  }
  return [...out.values()];
}

async function fileIn(folder: string, file: string): Promise<boolean> {
  try {
    const real = await fs.promises.realpath(file);
    if (!folder || !real.startsWith(folder.endsWith(path.sep) ? folder : folder + path.sep)) return false;
    const st = await fs.promises.stat(real);
    return st.isFile() && st.size <= LINK_BYTES;
  } catch {
    return false; // (not there)
  }
}

/** Whether an address an agent gives back with your message is a file's its words name */
export function isNamed(uri: string, words: string, cwd: string): boolean {
  const file = fileOf(uri);
  return !!file && filesNamed(words, cwd).has(file);
}

const READ = "\n--- Content from referenced files ---\nContent from @"; // (then the first one's path, ":" and its text)
const READS_MAX = 20;
const LOOK_CHARS = 64 * 1024; // of a message: as much as is kept of one (chat.ts MAX_TEXT)
const ADDRESS_CHARS = 8 * 1024;

/** A part of your message as an agent repeats or replays it, without the links it went with where the agent made text of
 * them. That's a part of its own (Kimi: the file's path; goose: its path and all it holds) or comes after your words:
 * "[@app.ts](file:///…)" (Codex), "\n[Context] file:///…" (pi), " @/…/app.ts" and after them all what the files hold
 * (Gemini CLI). "": it's nothing else. Only a link to a file your words name, in this part or before it (words), and each
 * once: any other is yours, as you typed it. Takes time by the text's length alone, however odd it is */
export function withoutLinks(text: string, words: string, cwd: string): string {
  if (!["file://", "@/", READ].some((x) => text.includes(x)) && !/^\s*(?:# )?\//.test(text)) return text;
  const file = fileAlone(text);
  if (file && filesNamed(words, cwd).has(file)) return "";
  for (let at = text.indexOf(READ), n = 0; at >= 0 && at < LOOK_CHARS && n < READS_MAX; at = text.indexOf(READ, at + 1), n++) {
    const typed = typedBefore(text, at, words, cwd), first = text.slice(at + READ.length, at + READ.length + ADDRESS_CHARS).split(":\n", 1)[0];
    const named = namedIn(typed, cwd);
    if ([first, decoded(first)].map((p) => path.resolve(cwd, p)).some((p) => named.has(p) || filesNamed(words, cwd).has(p))) return typed.trimEnd();
  }
  const typed = text.length > LOOK_CHARS ? text : typedBefore(text, text.length, words, cwd);
  return typed.length < text.trimEnd().length ? typed.trimEnd() : text;
}

// The file a part is about that's nothing but its path, or its path as a heading over a code block with its text
function fileAlone(text: string): string {
  const t = text.trim(), end = t.indexOf("\n");
  if (t.startsWith("/")) return end < 0 ? t : "";
  return t.startsWith("# /") && t.startsWith("\n```\n", end) && t.endsWith("\n```") ? t.slice(2, end) : "";
}

// text up to end without the links right before it; one to a file not named so far is yours, with all before it
function typedBefore(text: string, end: number, words: string, cwd: string): string {
  const links: { file: string; at: number; end: number }[] = [];
  for (let to = end; links.length < LINKS_MAX; ) {
    while (to && /\s/.test(text[to - 1])) to--;
    const link = linkBefore(text, to);
    if (!link || links.some((l) => l.file === link.file)) break; // (the same once more: the one you typed)
    links.unshift({ ...link, end: to });
    to = link.at;
  }
  let typed = text.slice(0, links[0]?.at ?? end);
  const named = namedIn(typed, cwd);
  for (const l of links) if (!named.has(l.file) && !filesNamed(words, cwd).has(l.file)) typed = text.slice(0, l.end);
  return typed;
}

// The link that ends there: its file, and where it starts
function linkBefore(text: string, end: number): { file: string; at: number } | null {
  const from = Math.max(0, end - ADDRESS_CHARS), part = text.slice(from, end);
  const address = part.endsWith(")") ? part.lastIndexOf("](file://") : -1;
  if (address >= 0 && !/\s/.test(part.slice(address))) {
    const file = fileOf(part.slice(address + 2, -1)), name = file && [`[@${path.basename(file)}`, `[${path.basename(file)}`].find((n) => part.endsWith(n, address));
    if (name) return { file, at: from + address - name.length };
  }
  let at = part.length;
  while (at && !/\s/.test(part[at - 1])) at--;
  const word = part.slice(at), before = part.slice(0, at);
  if (word.startsWith("@/") && (before ? before.endsWith(" ") : !from)) return { file: decoded(word.slice(1)), at: from + at };
  if (word.startsWith("file://") && (before.endsWith("\n[Context] ") || !from && before === "[Context] ")) return { file: fileOf(word), at: from + at - "[Context] ".length };
  return null;
}

function fileOf(uri: string): string {
  try {
    return uri.startsWith("file://") ? decodeURIComponent(new URL(uri).pathname) : "";
  } catch {
    return "";
  }
}

function decoded(address: string): string {
  try {
    return decodeURIComponent(address);
  } catch {
    return address;
  }
}

function namedIn(words: string, cwd: string): ReadonlySet<string> {
  return new Set(words.includes("@") ? fileMentions(words).flatMap((names) => names.map((n) => path.resolve(cwd, n))) : []);
}
// (your message's, kept: an agent can give back many links after it)
let kept = { words: "", cwd: "", files: namedIn("", "") };
function filesNamed(words: string, cwd: string): ReadonlySet<string> {
  if (words !== kept.words || cwd !== kept.cwd) kept = { words, cwd, files: namedIn(words, cwd) };
  return kept.files;
}
