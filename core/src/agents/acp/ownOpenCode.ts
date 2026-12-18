// Your own OpenCode runs your model servers' chats only at a version whose config loading Talpy Den has read
// (OPENCODE_FLOOR or later, before OPENCODE_BEFORE): an older one doesn't read the variables that turn a project's own
// config off (opencode.ts NO_PROJECT_CONFIG), so a folder you open could point the server's provider elsewhere. Else
// Talpy Den's copy there runs them, and with no copy there the start is refused, saying so (opencode.ts ownRefusal).
// Its version is asked as a chat's start there runs (host.ts: after its command was allowed, beside the server's
// model list), never in a search, where a command found may not be OpenCode before your yes:
// - here `<path> --version`, run without a shell, VERSION_MS at most, its output capped, in Talpy Den's state folder,
//   in the environment an agent gets (machine.ts runLine: none of Talpy Den's or VS Code's variables), with a
//   project's OpenCode config off and colour off; Talpy Den's copy looked for under your home folder;
// - there remote.py --agent-version's line, which says Talpy Den's copy there too.
// What it said is kept per machine and path with the file's stamp (find.ts keepOwn; a link's is the program's behind
// it): the same file isn't asked again while the core runs. One that didn't say a version is asked again at the next
// start. New chat offers your model servers wherever your own OpenCode is found, whatever was kept: a start decides.

import { execFile } from "node:child_process";
import { constants } from "node:fs";
import { access, lstat, mkdir, stat } from "node:fs/promises";
import { hostWhere } from "../../shared/model";
import type { OwnOpenCode } from "../../shared/types";
import { COPY_DIR, copyPath, isCopyOn, keepOwn, ownKeptAt, ownStampKept, OPENCODE_VERSION } from "./find";
import { answerError, homeOf, HERE, runLine, type Machine, type MachineDeps } from "./machine";
import { NO_PROJECT_CONFIG, ownOpenCode, ownRefusal, ServerRunError, versionIn } from "./opencode";

export const VERSION_MS = 5000;
const VERSION_OUT = 16 * 1024;
// (remote.py --agent-version's line: as --agent-which's, find.ts WHICH_MS)
const THERE_MS = 85000;
const STAMP = /^[0-9:]{1,80}$/;

export interface OpenCodeDeps extends MachineDeps {
  stateDir: string;
  // (here: what `<path> --version` printed, "" for nothing or a failure; a test's own)
  versionOf?(path: string, env: NodeJS.ProcessEnv, cwd: string): Promise<string>;
}

/** The OpenCode a model server's chat starts with on m, its launch's program being path (OpenCode found there): path
 * when it's Talpy Den's copy, or your own at a version that may run it (why: ""); else Talpy Den's copy there, and why
 * your own isn't used (ownOpenCode's words). Neither: a ServerRunError saying so (ownRefusal) */
export async function openCodeFor(m: Machine, path: string, deps: OpenCodeDeps): Promise<{ path: string; why: string }> {
  if (isCopyOn(m, path, deps.env)) return { path, why: "" };
  const { checked, copy } = m.kind === "here" ? await checkHere(path, deps) : await checkThere(m, path, deps);
  if (checked.usable) return { path, why: "" };
  if (copy) return { path: copy, why: checked.why };
  throw new ServerRunError(ownRefusal(m.kind === "here" ? "on this computer" : hostWhere(m.ident), checked));
}

// Here: the file's stamp, its version (kept, or asked now), and Talpy Den's copy where your own can't be used
async function checkHere(path: string, deps: OpenCodeDeps): Promise<{ checked: OwnOpenCode; copy: string }> {
  const stamp = await stat(path).then((s) => `${Math.trunc(s.mtimeMs)}:${s.size}:${s.ino}`, () => "");
  let checked = ownKeptAt(HERE, path, stamp);
  if (!checked) {
    await mkdir(deps.stateDir, { recursive: true, mode: 0o700 }).catch(() => undefined);
    // (as an agent's process gets it, colour off: OpenCode colours its version where FORCE_COLOR asks, even with no terminal)
    const { env } = await runLine(HERE, [path, "--version"], { ...NO_PROJECT_CONFIG, NO_COLOR: "1" }, deps);
    delete env.FORCE_COLOR;
    const out = await (deps.versionOf ?? versionHere)(path, env, deps.stateDir).catch(() => "");
    checked = ownOpenCode(versionIn(out));
    keepOwn(HERE, path, checked.version ? stamp : "", checked);
  }
  if (checked.usable) return { checked, copy: "" };
  const copy = copyPath(homeOf(deps.env));
  return { checked, copy: (await runnableFile(copy)) ? copy : "" };
}

function versionHere(path: string, env: NodeJS.ProcessEnv, cwd: string): Promise<string> {
  return new Promise((resolve) => {
    execFile(path, ["--version"], { env, cwd, timeout: VERSION_MS, killSignal: "SIGKILL", maxBuffer: VERSION_OUT, windowsHide: true },
      (error, stdout) => resolve(error ? "" : String(stdout)));
  });
}

async function runnableFile(path: string): Promise<boolean> {
  try {
    await access(path, constants.X_OK);
    const s = await lstat(path);
    return s.isFile();
  } catch {
    return false;
  }
}

// There: remote.py --agent-version's line (one): the file's stamp, its version unless the stamp kept is still the
// file's, and Talpy Den's copy there. An answer "the same" with nothing kept any more (forgotten meanwhile: the Agents
// page's Refresh) is asked again without a stamp. No answer: a ServerRunError saying why
async function checkThere(m: Extract<Machine, { kind: "remote" }>, path: string, deps: OpenCodeDeps): Promise<{ checked: OwnOpenCode; copy: string }> {
  const ask = async (known: string) => {
    const r = (await deps.backendJson(["remote.py", "--agent-version", m.ident, path, ...(known ? ["--stamp", known] : []),
      ...(OPENCODE_VERSION ? ["--copy", "opencode", OPENCODE_VERSION] : [])], THERE_MS).catch(() => null)) as Record<string, unknown> | null;
    if (typeof r?.stamp !== "string") throw new ServerRunError(answerError(r, m.ident));
    const stamp = STAMP.test(r.stamp) ? r.stamp : "";
    return { r, stamp, kept: r.same === true ? ownKeptAt(m, path, stamp) : undefined };
  };
  const known = ownStampKept(m, path);
  let { r, stamp, kept: checked } = await ask(known);
  if (r.same === true && !checked && known) ({ r, stamp, kept: checked } = await ask(""));
  if (!checked) {
    checked = ownOpenCode(versionIn(typeof r.said === "string" ? r.said : ""));
    keepOwn(m, path, checked.version ? stamp : "", checked);
  }
  const tail = `/${[...COPY_DIR, OPENCODE_VERSION, "opencode"].join("/")}`;
  const copy = typeof r.copy === "string" && r.copy.startsWith("/") && r.copy.endsWith(tail) && !/[\0-\x1f]/.test(r.copy) ? r.copy : "";
  return { checked, copy };
}
