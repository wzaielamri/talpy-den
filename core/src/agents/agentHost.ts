// The coding agents' host (acp/host.ts) as a core makes it: the core service's, shared by its windows, or a VS Code
// window's own. A core makes it when a window first uses an agent, and only then loads it, with what it alone
// brings (the ACP SDK, zod, diff, the agents' registry): a require() that the build turns into a file of its own
// (core/build/agentsSplit.mjs: <bundle>-agents.js beside the bundle), read only when it's called, so a core whose
// windows use only Claude Code never reads it (and starts nearly as fast as before they were there).

import { dirname } from "node:path";
import type { AcpHost } from "./acp/host";
import type { ModelServer } from "./acp/servers";
import { Backend, helperEnv } from "./claudeCode/backend";

export type { AcpHost };

/** A host (runsIn: a VS Code window's own, or the app's own with no core service; none: the core service's): agents run in this process's environment, Talpy Den's, VS Code's and Electron's variables left out
 * (helperEnv, then machine.ts runLine: the two VS Code ones helperEnv keeps too); remote.py (for an agent on a host or
 * in a container) through the Python backend in codeDir, with python's Python; the chats' record and the yeses to
 * commands in Talpy Den's state folder; a link an agent asks to open, through openExternal; your model servers (as
 * servers reads them: talpyDen.modelServers), their keys in the desktop keyring, for their agents */
export function agentHostOf(o: { codeDir: string; python: () => string; log(m: string): void; openExternal?(url: string): Promise<boolean>; servers?: () => ModelServer[];
                                  runsIn?: "vscode" | "app" }): AcpHost {
  const { AcpHost: Host } = require("./acp/host") as typeof import("./acp/host");
  const { recordsPath } = require("./acp/records") as typeof import("./acp/records");
  const { secretToolKeyring } = require("./acp/keyring") as typeof import("./acp/keyring");
  const { fetchJsonWith } = require("./acp/servers") as typeof import("./acp/servers");
  const env = helperEnv(process.env);
  let helpers: Backend | undefined;
  return new Host({
    env,
    backendJson: (argv, timeoutMs) => (helpers ??= new Backend(o.codeDir, o.python, env)).helperJson(argv, timeoutMs),
    stateDir: dirname(recordsPath(env)),
    log: o.log,
    openExternal: o.openExternal,
    servers: { servers: () => o.servers?.() ?? [], keyring: () => secretToolKeyring({ env }), fetchJson: () => fetchJsonWith() },
    ...(o.runsIn ? { runsIn: o.runsIn } : {}),
  });
}
