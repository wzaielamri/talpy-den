// The Claude Code config folders (profiles) on this computer, as the window's settings name them.

import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import type { Settings } from "../../settings";

// (home: the window's home folder, homeOf its environment; none: this process's)
export function profileDirs(settings: Settings, home = os.homedir()): string[] {
  const dirs = [path.join(home, ".claude")];
  try {
    for (const name of fs.readdirSync(home).sort()) if (name.startsWith(".claude-")) dirs.push(path.join(home, name));
  } catch {
    // no home listing
  }
  dirs.push(...settings.extraConfigDirs());
  const seen = new Set<string>();
  return dirs.filter((d) => {
    try {
      const st = fs.statSync(d);
      const real = fs.realpathSync(d);
      // (a new one: .profile-name, or Claude's .claude.json once you've started to log in)
      const isProfile =
        st.isDirectory() && ["sessions", "projects", "settings.json", ".profile-name", ".claude.json"].some((f) => fs.existsSync(path.join(d, f)));
      if (!isProfile || seen.has(real)) return false;
      seen.add(real);
      return true;
    } catch {
      return false;
    }
  });
}
