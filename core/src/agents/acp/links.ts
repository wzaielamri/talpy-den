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
// nothing to your words (linksBack.ts).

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
