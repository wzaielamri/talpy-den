// Reading and writing below Talpy Den's cache folder (settings.ts cacheDir). Other programs are sometimes given ~/.cache
// (a container sharing pip's downloads), so any name there may be a link to a file of yours that such a program can't
// reach, a pipe nobody writes to, or a device: a file is read only as a plain one of a bounded size, none of those
// followed or waited for, and written only under a name nobody can work out, then renamed over what's there. (The
// backend's: talpy_den.py read_plain and open_new)

import { randomUUID } from "node:crypto";
import * as fs from "node:fs";

const PLAIN = fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK;
const NOTE_MAX = 4096; // bytes of a small note (which window notifies, when one was last in use)

/** file's text; null: it isn't there, isn't a plain file (a link to one neither), or has more than max bytes */
export function readPlain(file: string, max: number): string | null {
  let fd: number | undefined;
  try {
    fd = fs.openSync(file, PLAIN);
    const st = fs.fstatSync(fd);
    if (!st.isFile() || st.size > max) return null;
    const bytes = Buffer.alloc(st.size + 1); // (one more: a file that grew meanwhile isn't read half)
    let n = 0;
    for (let got = 1; got && n < bytes.length; n += got) got = fs.readSync(fd, bytes, n, bytes.length - n, n);
    return n > st.size ? null : bytes.toString("utf8", 0, n);
  } catch {
    return null;
  } finally {
    if (fd !== undefined) fs.closeSync(fd);
  }
}

/** readPlain's bytes, without waiting for them */
export async function readBytes(file: string, max: number): Promise<Buffer | null> {
  let f: fs.promises.FileHandle | undefined;
  try {
    f = await fs.promises.open(file, PLAIN);
    const st = await f.stat();
    if (!st.isFile() || st.size > max) return null;
    const bytes = Buffer.alloc(st.size + 1);
    let n = 0;
    for (let got = 1; got && n < bytes.length; n += got) got = (await f.read(bytes, n, bytes.length - n, n)).bytesRead;
    return n > st.size ? null : bytes.subarray(0, n);
  } catch {
    return null;
  } finally {
    await f?.close().catch(() => undefined);
  }
}

/** A small note's JSON (a plain file's); throws where there's none */
export function readNote(file: string): any {
  return JSON.parse(readPlain(file, NOTE_MAX) ?? "");
}

/** A name beside file nobody can work out */
export const asideName = (file: string): string => `${file}.${process.pid}.${randomUUID()}`;

/** A new file under such a name, only you can read; its name */
export function writeAside(file: string, text: string): string {
  const aside = asideName(file);
  try {
    fs.writeFileSync(aside, text, { mode: 0o600, flag: "wx" });
  } catch (e) {
    dropAside(aside);
    throw e;
  }
  return aside;
}

export function dropAside(aside: string): void {
  try {
    fs.rmSync(aside, { force: true });
  } catch {
    // (nothing more to do)
  }
}

/** file written whole, aside and then renamed over what's there: who reads it meanwhile has the old or the new one */
export function writeOver(file: string, text: string): void {
  const aside = writeAside(file, text);
  try {
    fs.renameSync(aside, file);
  } catch (e) {
    dropAside(aside);
    throw e;
  }
}
