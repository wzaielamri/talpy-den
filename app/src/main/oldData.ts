// Electron's own data as the app kept it before 2.0, in ~/.cache/talpy-den/electron: which running app is the one, and
// whom Chromium asks or ends at a start, were its lock's links' to say there, in a folder other programs may write in.
// It's in ~/.local/state now (main.ts), and nothing of the old folder is read or taken over: it's removed, once.
// - Only what's in that folder: each folder on the way is opened as a folder that's no link (from ~/.cache/talpy-den
//   on), and what's in it is named through that open folder (/proc/self/fd), so a link put there, even meanwhile, is
//   itself removed, never what it leads to.
// - Never while an app from before may run on it: its lock names a program that runs, or another computer (a home
//   folder two computers share); a later start looks again.

import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

const { O_RDONLY, O_DIRECTORY, O_NOFOLLOW } = fs.constants;

/** Whether the folder was there and is gone now */
export async function removeOldData(cache: string): Promise<boolean> {
  let talpy: fs.promises.FileHandle | undefined;
  try {
    talpy = await openFolder(cache);
    const old = path.join(within(talpy), "electron");
    if (await inUse(path.join(old, "SingletonLock"))) return false;
    await empty(old);
    await fs.promises.rmdir(old);
    return true;
  } catch {
    return false; // (none, a link, or something in it that can't be removed: left)
  } finally {
    await talpy?.close();
  }
}

const openFolder = (dir: string) => fs.promises.open(dir, O_RDONLY | O_DIRECTORY | O_NOFOLLOW);
const within = (folder: fs.promises.FileHandle) => `/proc/self/fd/${folder.fd}`;

async function empty(dir: string): Promise<void> {
  const folder = await openFolder(dir);
  try {
    for (const entry of await fs.promises.readdir(within(folder), { withFileTypes: true })) {
      const file = path.join(within(folder), entry.name);
      if (!entry.isDirectory()) await fs.promises.unlink(file);
      else {
        await empty(file);
        await fs.promises.rmdir(file);
      }
    }
  } finally {
    await folder.close();
  }
}

// Chromium's lock: a link that says <computer>-<process id>
async function inUse(lock: string): Promise<boolean> {
  const said = await fs.promises.readlink(lock).catch(() => null);
  const by = /^(.*)-(\d+)$/s.exec(said ?? "");
  if (!by) return false;
  if (by[1] !== os.hostname()) return true;
  try {
    process.kill(Number(by[2]), 0);
    return true;
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === "EPERM";
  }
}
