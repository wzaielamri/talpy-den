// Stand-ins for the container engines, first on PATH in every test environment (modes.ts testEnvironment, VS Code's
// activate.test.ts home, the app's smoke world), so no test runs the real podman, docker or nerdctl. Every session's
// dashboard lists this computer's containers as it starts (remote.py --hosts: talpy_den.py list_containers runs each
// engine on PATH), and the real rootless podman, run with a test's own XDG_RUNTIME_DIR, takes it for a reboot: it
// runs "system refresh" and leaves a pause process (catatonit) in the owner's systemd user manager, one per runtime
// folder. Each stand-in lists no container, answers --version, refuses anything else (exit 125), and notes each call
// in log, a line each ("<engine> <arguments>").

import * as fs from "node:fs";
import * as path from "node:path";

export const ENGINES = ["podman", "docker", "nerdctl"] as const;

// What each one is asked to list (talpy_den.py engine_containers): podman in one call, the others by id
export const LISTINGS: readonly string[] = ["podman ps -a --format json", "docker ps -a -q --no-trunc", "nerdctl ps -a -q --no-trunc"];

export function engineStubs(bin: string, log: string): void {
  for (const engine of ENGINES) {
    const list = engine === "podman" ? '  "ps -a --format json") echo "[]" ;;' : '  "ps -a -q --no-trunc") ;;';
    fs.writeFileSync(path.join(bin, engine), [
      "#!/bin/sh",
      `printf '${engine} %s\\n' "$*" >> '${log}'`,
      'case "$*" in',
      `  --version) echo "${engine} version 0.0.0 (a test's stand-in)" ;;`,
      list,
      `  *) echo "a test never runs the real ${engine} (core/test/support/engines.ts)" >&2; exit 125 ;;`,
      "esac",
    ].join("\n") + "\n", { mode: 0o755 });
  }
}
