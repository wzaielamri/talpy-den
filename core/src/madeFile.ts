// A file a chat made or names, opened to look at it or to save a copy. An agent can give its name to another file at any
// moment, so what's checked is what was opened, and the copy is read from that, never from the name again: a plain file,
// opened without waiting (a pipe or a device never answers), of the kind its name says, which the name of the file a link
// leads to has to say too (a project's logo.png can lead to your keys). made.py's opened_as is the same, for what a chat's
// page shows. A file system that doesn't answer (a mount whose server is gone) is waited for ANSWER_MS, and two files at
// a time at most: each holds one of the few threads that all of the core's files go through, till it answers.

import * as fs from "node:fs";

const { O_RDONLY, O_WRONLY, O_CREAT, O_NONBLOCK = 0, O_NOCTTY = 0, O_NOFOLLOW = 0 } = fs.constants; // (Windows has not all of them)
export const ANSWER_MS = 5000;
const AT_ONCE = 2;
const PART = 1 << 20; // bytes of a copy at a time
const GONE = "it isn't there anymore";

export interface MadeFile {
  readonly real: string; // (its own path, where the name was a link)
  /** Whether it begins as a video (made.py begins_as_video): a player goes by what's in a file, and takes a text for a list of addresses to load */
  isVideo(): Promise<boolean>;
  /** Its content, as it was opened, written to a file; nothing where that's this file itself. A link there isn't followed (ELOOP) */
  copyTo(to: string): Promise<void>;
  close(): Promise<void>;
}

let looking = 0;
const turns: (() => void)[] = [];

/** file, opened and checked: kinds, the kinds it may be, by the end of its name. Why not, as a string */
export async function openMadeFile(file: string, kinds: readonly RegExp[]): Promise<MadeFile | string> {
  const kind = kinds.find((k) => k.test(file));
  if (!kind) return "it isn't a picture, a plan, a page, a PDF or a video";
  let late = false;
  const run = (async () => {
    if (looking >= AT_ONCE) await new Promise<void>((go) => turns.push(go));
    else looking += 1;
    try {
      if (late) return "";
      const opened = await openAs(file, kind);
      if (late && typeof opened !== "string") await opened.close();
      return opened;
    } finally {
      const next = turns.shift();
      if (next) next();
      else looking -= 1;
    }
  })();
  let timer: NodeJS.Timeout | undefined;
  const over = new Promise<string>((done) => {
    timer = setTimeout(() => {
      late = true;
      done("the drive or the server it's on doesn't answer");
    }, ANSWER_MS);
  });
  return Promise.race([run, over]).finally(() => clearTimeout(timer));
}

async function openAs(file: string, kind: RegExp): Promise<MadeFile | string> {
  const handle = await fs.promises.open(file, O_RDONLY | O_NONBLOCK | O_NOCTTY).catch(() => null);
  if (!handle) return GONE;
  const refused = async (why: string) => (await handle.close(), why);
  try {
    const st = await handle.stat({ bigint: true });
    if (!st.isFile()) return await refused("it isn't a plain file");
    // (its own name as the system has it, Linux's; else where file leads, while that's what was opened)
    const own = await fs.promises.readlink(`/proc/self/fd/${handle.fd}`).catch(() => "");
    const real = own || (await fs.promises.realpath(file));
    if (!kind.test(real) || (!own && !same(st, await fs.promises.lstat(real, { bigint: true })))) return await refused("it leads to a file of another kind");
    return {
      real,
      isVideo: async () => {
        const { buffer, bytesRead } = await handle.read(Buffer.alloc(8), 0, 8, 0);
        return bytesRead === 8 && (VIDEO_BOX.test(buffer.toString("latin1", 4)) || buffer.readUInt32BE(0) === EBML);
      },
      copyTo: async (to) => copy(handle, st, to),
      close: () => handle.close(),
    };
  } catch {
    return await refused(GONE);
  }
}

const same = (a: fs.BigIntStats, b: fs.BigIntStats): boolean => a.dev === b.dev && a.ino === b.ino;

// How a video begins: an MP4 or a MOV with one of its boxes (its name after its size), a WebM or an MKV with EBML's mark
const VIDEO_BOX = /^(ftyp|moov|mdat|wide|free|skip|pnot|uuid|styp)$/;
const EBML = 0x1a45dfa3;

// (as big as it was when opened, whatever is added meanwhile; one only you could read stays so. Emptied once it's known
// not to be the file itself; one that couldn't be written whole goes. Never through a link: an agent can put one at a name
// it expects you to save under, in a folder of its project's)
async function copy(from: fs.promises.FileHandle, st: fs.BigIntStats, to: string): Promise<void> {
  const out = await fs.promises.open(to, O_WRONLY | O_CREAT | O_NONBLOCK | O_NOFOLLOW, Number(st.mode) & 0o666);
  let whole = true;
  try {
    if (same(st, await out.stat({ bigint: true }))) return;
    await out.truncate(0);
    whole = false;
    const size = Number(st.size), part = Buffer.allocUnsafe(Math.min(PART, Math.max(1, size)));
    for (let at = 0; at < size; ) {
      const { bytesRead } = await from.read(part, 0, Math.min(part.length, size - at), at);
      if (!bytesRead) break;
      for (let n = 0; n < bytesRead; ) n += (await out.write(part, n, bytesRead - n, at + n)).bytesWritten;
      at += bytesRead;
    }
    whole = true;
  } finally {
    await out.close();
    if (!whole) await fs.promises.rm(to, { force: true }).catch(() => undefined);
  }
}
