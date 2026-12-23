// What a Mac has of Apple's developer tools, told by files alone. Until they're installed, macOS' /usr/bin/python3 is a
// stand-in: started, it opens a window that asks to install them, again at each start. So it's never started before a
// file says they're there.

import { existsSync, readdirSync } from "node:fs";
import { normalize } from "node:path";

export const NO_PYTHON_ON_MAC =
  "This Mac has no Python yet. Run xcode-select --install in a terminal, or install Python 3.7 or newer and set talpyDen.pythonPath.";

// (the command line tools, a folder chosen with xcode-select, or any Xcode)
const TOOLS = ["/Library/Developer/CommandLineTools", "/var/db/xcode_select_link"];

function applications(): string[] {
  try {
    return readdirSync("/Applications");
  } catch {
    return [];
  }
}

/** Whether file is Apple's stand-in for Python, with no developer tools behind it (env: DEVELOPER_DIR names them too) */
export function applePython(file: string, exists: (path: string) => boolean = existsSync, env: Readonly<NodeJS.ProcessEnv> = process.env,
                            apps: () => string[] = applications): boolean {
  return normalize(file) === "/usr/bin/python3" && !env.DEVELOPER_DIR && !TOOLS.some(exists) && !apps().some((name) => /^Xcode.*\.app$/.test(name));
}
