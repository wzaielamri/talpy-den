// Copilot CLI's chats that VS Code started. VS Code's Copilot keeps its chats in the Copilot CLI's own store too
// (~/.copilot/session-state/<id>/, under $COPILOT_HOME when that's set), each marked with a vscode.metadata.json, so
// the Copilot CLI lists them and can open them. VS Code runs them in its agent host while it's open, and that host says
// it runs in <VS Code's user data>/agent-host/local-endpoint/entries/*.json (Code, Code - Insiders, VSCodium and Code -
// OSS, installed or as a Flatpak). A chat VS Code started, opened here while such a host runs, would have two programs
// writing to it: the host (host.ts) asks you first.
// - Only whether the chat's vscode.metadata.json is there is looked at, and of each entry only its pid (whether that
//   process runs): its other fields (its connection token among them) are dropped as it's parsed, never kept, and
//   nothing else of either store is read. A few small files at most, on an open of such a chat alone.

import { readdir, readFile, stat } from "node:fs/promises";
import { isAbsolute, join } from "node:path";
import { homeOf } from "./machine";

// VS Code's builds by their user data folder's name, and the Flatpak each comes as
const PRODUCTS: readonly (readonly [folder: string, flatpak: string])[] = [
  ["Code", "com.visualstudio.code"],
  ["Code - Insiders", "com.visualstudio.code.insiders"],
  ["VSCodium", "com.vscodium.codium"],
  ["Code - OSS", "com.visualstudio.code-oss"],
];
const ENTRIES = join("agent-host", "local-endpoint", "entries");
const ENTRIES_MAX = 64; // entries looked at in a folder, at most
const ENTRY_BYTES = 64 * 1024; // a larger entry isn't one

/** The Copilot CLI's store: $COPILOT_HOME (an absolute path), else ~/.copilot */
export function copilotHome(env: Readonly<NodeJS.ProcessEnv>): string {
  const own = env.COPILOT_HOME;
  return own && isAbsolute(own) ? own : join(homeOf(env), ".copilot");
}

/** The user data folders VS Code's builds keep here: under $XDG_CONFIG_HOME (else ~/.config), then their Flatpaks' */
export function vsCodeDataFolders(env: Readonly<NodeJS.ProcessEnv>): string[] {
  const home = homeOf(env);
  const config = env.XDG_CONFIG_HOME && isAbsolute(env.XDG_CONFIG_HOME) ? env.XDG_CONFIG_HOME : join(home, ".config");
  return [...PRODUCTS.map(([folder]) => join(config, folder)), ...PRODUCTS.map(([folder, id]) => join(home, ".var", "app", id, "config", folder))];
}

/** Whether a session id can be one folder's name in the Copilot CLI's store (one that can't has no
 * vscode.metadata.json: VS Code didn't start it) */
export function sessionFolderOk(sessionId: string): boolean {
  return !!sessionId && sessionId !== "." && sessionId !== ".." && !/[/\\\0]/.test(sessionId) && sessionId.length <= 255;
}

/** Whether VS Code started this Copilot CLI chat (its vscode.metadata.json is there) and a VS Code agent host runs now
 * (an entry whose pid runs) */
export async function startedInOpenVsCode(sessionId: string, env: Readonly<NodeJS.ProcessEnv>): Promise<boolean> {
  if (!sessionFolderOk(sessionId)) return false;
  const marker = await stat(join(copilotHome(env), "session-state", sessionId, "vscode.metadata.json")).then((s) => s.isFile(), () => false);
  if (!marker) return false;
  for (const folder of vsCodeDataFolders(env)) if (await hostRunsIn(join(folder, ENTRIES))) return true;
  return false;
}

// Whether an entry in the folder names a process that runs
async function hostRunsIn(entries: string): Promise<boolean> {
  const names = await readdir(entries).catch(() => [] as string[]);
  for (const name of names.filter((n) => n.endsWith(".json")).sort().slice(0, ENTRIES_MAX)) {
    const pid = await pidOf(join(entries, name));
    if (pid !== null && runs(pid)) return true;
  }
  return false;
}

// An entry's pid, else null: none, or not a whole number past 1. Its other fields are dropped as it's parsed
async function pidOf(file: string): Promise<number | null> {
  try {
    const s = await stat(file);
    if (!s.isFile() || s.size > ENTRY_BYTES) return null;
    const entry: unknown = JSON.parse(await readFile(file, "utf8"), function (key, value) {
      return key === "" || (key === "pid" && this !== null && typeof this === "object" && !Array.isArray(this)) ? value : undefined;
    });
    const pid = entry && typeof entry === "object" ? (entry as { pid?: unknown }).pid : undefined;
    return typeof pid === "number" && Number.isSafeInteger(pid) && pid > 1 ? pid : null;
  } catch {
    return null;
  }
}

// Whether a process of that pid runs (one of another user's: it does, as far as this can tell)
function runs(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "EPERM";
  }
}
