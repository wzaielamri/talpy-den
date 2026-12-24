// A file saved where you picked (Save As…), or in your Pictures (the Recap's card). An agent can put a link in the place of
// any file or folder it works in, dated and owned as it likes, so a link on the way counts only in a folder above the one
// its chat started in (talpy_den.py real_way, which Undo and Commit go by), and here in your home folder and above it too
// (Pictures or Downloads on another disk), unless that's the chat's own. Written as a new file that then takes the name:
// another name of the file that was there (a hard link) keeps what it has.

import { randomBytes } from "node:crypto";
import * as fs from "node:fs";
import * as path from "node:path";
import { showControls } from "./shared/model";

const { O_WRONLY, O_CREAT, O_EXCL, O_RDONLY, O_DIRECTORY = 0, O_NOFOLLOW = 0 } = fs.constants; // (Windows has not all of them)
const O_PATH = 0x200000; // (Linux's, which Node doesn't name: a folder you may not list can be opened so)

export interface SavePlace {
  readonly home: string; // the home folder
  /** The folder its chat started in; "": not known, so no link counts; null: none here (an SSH host's chat, the Recap) */
  readonly started: () => Promise<string | null>;
}

/** A link that isn't followed. itself: it has the name picked, else it's a folder on the way */
export class LinkInPlace extends Error {
  constructor(link: string, to: string, readonly itself: boolean, home: string) {
    const shown = (p: string) => {
      const s = showControls(p === home || p.startsWith(home + path.sep) ? `~${p.slice(home.length)}` : p);
      return s.length <= 200 ? s : `${s.slice(0, 120)}…${s.slice(-79)}`;
    };
    super(`${shown(link)} is a link to ${shown(to)}. ${itself ? "Choose another name." : "Choose the folder it leads to instead."}`);
  }
}

const inside = (p: string, folder: string): boolean => p === folder || p.startsWith(folder.endsWith(path.sep) ? folder : folder + path.sep);
const realOr = (p: string): Promise<string> => fs.promises.realpath(p).catch(() => p);

// A folder's real path, the links on the way to it and the folders it goes through
async function way(folder: string): Promise<{ real: string; links: { in: string; link: string }[]; met: string[] }> {
  const parts = (p: string) => p.slice(path.parse(p).root.length).split(path.sep);
  const links: { in: string; link: string }[] = [], met: string[] = [], rest = parts(folder);
  let at = path.parse(folder).root;
  while (rest.length) {
    const name = rest.shift()!;
    if (!name || name === ".") continue;
    if (name === "..") {
      at = path.dirname(at);
      continue;
    }
    met.push(at);
    const here = path.join(at, name);
    if (!(await fs.promises.lstat(here).catch(() => null))?.isSymbolicLink()) {
      at = here;
      continue;
    }
    if (links.length >= 40) throw new Error("it leads through too many links"); // (the system's own limit)
    links.push({ in: at, link: here });
    const to = await fs.promises.readlink(here);
    if (path.isAbsolute(to)) at = path.parse(to).root;
    rest.unshift(...(path.isAbsolute(to) ? parts(to) : to.split(path.sep)));
  }
  return { real: at, links, met };
}

const above = (folder: string): string[] => (path.dirname(folder) === folder ? [] : [path.dirname(folder), ...above(path.dirname(folder))]);

async function realFolder(folder: string, place: SavePlace): Promise<string> {
  const { real, links } = await way(path.resolve(folder));
  if (!links.length) return real;
  const started = await place.started();
  const own = started ? await way(started) : null, home = await way(place.home);
  const count = new Set([home.real, ...home.met, ...above(home.real), ...(own ? [...own.met, ...above(own.real)] : [])].filter((f) => !own || !inside(f, own.real)));
  const not = started === "" ? links[0] : links.find((l) => !count.has(l.in));
  if (not) throw new LinkInPlace(not.link, await realOr(not.link), false, place.home);
  return real;
}

/** to, with what write puts in it; mode: its permission bits, where no file has that name yet. itself: the file that's
 *  copied, which stays as it is */
export async function saveFile(to: string, mode: number, write: (out: fs.promises.FileHandle) => Promise<void>, place: SavePlace, itself?: fs.BigIntStats): Promise<void> {
  const folder = await realFolder(path.dirname(to), place), name = path.basename(to);
  // (Linux: by the folder as it was opened, whatever is put in its place meanwhile)
  const linux = process.platform === "linux", held = linux ? await fs.promises.open(folder, O_PATH | O_RDONLY | O_DIRECTORY | O_NOFOLLOW) : null;
  try {
    const opened = held ? await fs.promises.readlink(`/proc/self/fd/${held.fd}`).catch(() => "") : "";
    if (opened && opened !== folder) throw new Error("the folder was changed right then. Try again.");
    const at = held && opened ? `/proc/self/fd/${held.fd}` : folder, file = path.join(at, name);
    const there = await fs.promises.lstat(file, { bigint: true }).catch(() => null);
    if (there?.isSymbolicLink()) throw new LinkInPlace(path.join(folder, name), await realOr(file), true, place.home);
    if (there && !there.isFile()) throw new Error("something that isn't a file has that name. Choose another name.");
    if (there && itself && there.dev === itself.dev && there.ino === itself.ino) return;
    const made = path.join(at, `.talpy-den-${randomBytes(8).toString("hex")}.tmp`);
    const out = await fs.promises.open(made, O_WRONLY | O_CREAT | O_EXCL | O_NOFOLLOW, mode);
    try {
      try {
        if (there) await out.chmod(Number(there.mode) & 0o777).catch(() => undefined); // (a disk without them)
        await write(out);
      } finally {
        await out.close();
      }
      await fs.promises.rename(made, file);
    } catch (e) {
      await fs.promises.rm(made, { force: true }).catch(() => undefined);
      throw e;
    }
  } finally {
    await held?.close();
  }
}
