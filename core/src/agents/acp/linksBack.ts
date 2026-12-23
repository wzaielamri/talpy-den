// The links a message to an agent went with (links.ts), as the agent gives them back when it repeats or replays the
// message: as links, or as the text it made of them. Nothing of them is added to your words. With nothing of Node's, as
// chat.ts, which reads them so

import { fileMentions } from "../../shared/pane";

/** Whether an address an agent gives back with your message is a file's its words name */
export function isNamed(uri: string, words: string, cwd: string): boolean {
  const file = fileOf(uri);
  return !!file && filesNamed(words, cwd).has(file);
}

const READ = "\n--- Content from referenced files ---\nContent from @"; // (then the first one's path, ":" and its text)
const READS_MAX = 20, BACK_MAX = 50; // (links.ts LINKS_MAX)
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
    if ([first, decoded(first)].map((p) => resolved(cwd, p)).some((p) => named.has(p) || filesNamed(words, cwd).has(p))) return typed.trimEnd();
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
  for (let to = end; links.length < BACK_MAX; ) {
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
    const file = fileOf(part.slice(address + 2, -1)), name = file.slice(file.lastIndexOf("/") + 1);
    const before = name && [`[@${name}`, `[${name}`].find((n) => part.endsWith(n, address));
    if (before) return { file, at: from + address - before.length };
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

// (as path.resolve has it)
function resolved(cwd: string, name: string): string {
  const out: string[] = [];
  for (const part of (name.startsWith("/") ? name : `${cwd}/${name}`).split("/")) {
    if (part === "..") out.pop();
    else if (part && part !== ".") out.push(part);
  }
  return `/${out.join("/")}`;
}

function namedIn(words: string, cwd: string): ReadonlySet<string> {
  return new Set(words.includes("@") ? fileMentions(words).flatMap((names) => names.map((n) => resolved(cwd, n))) : []);
}
// (your message's, kept: an agent can give back many links after it)
let kept = { words: "", cwd: "", files: namedIn("", "") };
function filesNamed(words: string, cwd: string): ReadonlySet<string> {
  if (words !== kept.words || cwd !== kept.cwd) kept = { words, cwd, files: namedIn(words, cwd) };
  return kept.files;
}
