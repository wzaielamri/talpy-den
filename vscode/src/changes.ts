// What a chat changed, side by side in VS Code's changes view (several files
// in one editor). The widget's backend (jump.py --changes) finds the files
// and copies what they were before the chat (or before its last turn) into
// the cache; the Plasma and GNOME widgets hand such a comparison over with
// vscode://wzaielamri.talpy-den/changes?file=<its changes.json>. An SSH host's
// or a container's chat is compared there (pane.py --compare): its manifest,
// here, names the host, and its files and copies are the host's, opened in a
// window connected to it (jump.py raises that window and hands it the link;
// the extension runs here, in every window: extensionKind ui).

import * as path from "node:path";
import * as vscode from "vscode";
import { readPlain } from "../../core/src/cacheFile";
import { cacheDir } from "../../core/src/settings";
import { inside, isComparison, remoteCopy, type Comparison } from "../../core/src/comparisons";
import { noLinks } from "../../core/src/notify";
import { hostWhere } from "../../core/src/shared/model";
import { windowHostFile } from "./remoteHost";

const COMPARISON_MAX = 16 << 20; // bytes of a comparison's file
const ONE_BY_ONE = 25; // diffs opened one by one where the changes view is missing

// (VS Code: one window to an extension host process, whose environment is the window's: VsCodeHost)
export function changesRoot(root = cacheDir(process.env)): string {
  return path.join(root, "changes");
}

// The comparison file a changes link names, if it's one of the backend's
export function manifestOf(uri: { path: string; query: string }, root = changesRoot()): string | null {
  if (uri.path.replace(/\/+$/, "") !== "/changes") return null;
  const file = new URLSearchParams(uri.query).get("file");
  return file && path.isAbsolute(file) && inside(file, root) ? file : null;
}

export function readComparison(file: string, root = changesRoot()): Comparison | null {
  try {
    const c: unknown = JSON.parse(readPlain(file, COMPARISON_MAX) ?? "");
    // its copies come from the same place (a host's: its own cache's changes folder)
    return isComparison(c) && c.items.every((i) => (c.host ? remoteCopy(i.original) : inside(i.original, root))) ? c : null;
  } catch {
    return null;
  }
}

// vscode.changes' resource list: [the file, before, now]; a created file has
// no "before", a deleted one no "now". uri: a path as the window names it
// (a host's comparison: the host's file, through the window's connection to it)
export function changesResources(c: Comparison, uri: (file: string) => vscode.Uri = (f) => vscode.Uri.file(f)):
    [vscode.Uri, vscode.Uri | undefined, vscode.Uri | undefined][] {
  return c.items.map((i) => [
    uri(i.path),
    i.created ? undefined : uri(i.original),
    i.deleted ? undefined : uri(i.path),
  ]);
}

// Opens it; the error to report, or "" when it opened. A host's, only in a window connected to a host (to that one:
// jump.py raised it before it handed the link over, and the core opens it here only in a window that is)
export async function openComparison(c: Comparison): Promise<string> {
  if (c.host && !windowHostFile(vscode, "/")) return `its files are ${hostWhere(c.host)}: open it from a VS Code window connected to it`;
  const uri = (file: string) => (c.host && windowHostFile(vscode, file)) || vscode.Uri.file(file);
  try {
    await vscode.commands.executeCommand("vscode.changes", c.title, changesResources(c, uri));
    return "";
  } catch (e) {
    // a VS Code without the changes view: a diff per file
    try {
      for (const i of c.items.slice(0, ONE_BY_ONE)) {
        if (i.deleted) await vscode.commands.executeCommand("vscode.open", uri(i.original));
        else await vscode.commands.executeCommand("vscode.diff", uri(i.original), uri(i.path), `${i.label} (${c.title})`);
      }
      return "";
    } catch (e2) {
      return e2 instanceof Error ? e2.message : String(e2 ?? e);
    }
  }
}

// The widgets' link: vscode://wzaielamri.talpy-den/changes?file=…
export async function openChangesLink(uri: vscode.Uri, log: vscode.LogOutputChannel): Promise<void> {
  const file = manifestOf(uri);
  const comparison = file ? readComparison(file) : null;
  if (!comparison) {
    log.warn(`Ignored a link that isn't a comparison of Talpy Den's: ${uri.toString()}`);
    void vscode.window.showErrorMessage("Talpy Den: that link doesn't name one of Talpy Den's comparisons (they're kept for a day).");
    return;
  }
  const error = await openComparison(comparison);
  if (error) void vscode.window.showErrorMessage(noLinks(`Talpy Den: couldn't show the changes: ${error}`));
}
