// Set Up Claude's Plan Usage Bars in VS Code: the core's flow (core/src/usageBars.ts), with the snippet the extension
// vendors (vendor/statusline-snippet.sh), and Show Changes in VS Code's diff editor, each file before and after
// (the proposed text through a content provider of its own scheme).

import * as fs from "node:fs";
import * as path from "node:path";
import * as vscode from "vscode";
import type { HostServices } from "../../core/src/host";
import type { Settings } from "../../core/src/settings";
import type { Change } from "../../core/src/statusline";
import { setUpUsageBars as setUp } from "../../core/src/usageBars";

class Preview implements vscode.TextDocumentContentProvider {
  static scheme = "talpy-den-preview";
  private texts = new Map<string, string>();
  private changed = new vscode.EventEmitter<vscode.Uri>();
  // (VS Code keeps a document that's open, or was till now: told, it asks for the text anew)
  readonly onDidChange = this.changed.event;
  provideTextDocumentContent(uri: vscode.Uri): string {
    return this.texts.get(uri.path) ?? "";
  }

  // A document's text at this path; its address
  set(at: string, text: string): vscode.Uri {
    const uri = vscode.Uri.from({ scheme: Preview.scheme, path: at });
    this.texts.set(at, text);
    this.changed.fire(uri);
    return uri;
  }
}

const preview = new Preview();

export function registerPreview(): vscode.Disposable {
  return vscode.workspace.registerTextDocumentContentProvider(Preview.scheme, preview);
}

// (exported for its test)
export async function showChanges(changes: Change[]): Promise<void> {
  for (const c of changes) {
    const name = path.basename(c.file);
    await vscode.commands.executeCommand(
      "vscode.diff",
      preview.set(`/before/${c.file}`, c.before),
      preview.set(`/after/${c.file}`, c.after),
      `${name} (proposed)`,
      { preview: false },
    );
  }
}

// (host, settings: the window's; the snippet read once jq is there, as before)
// (what it did, which the app's first start says, isn't VS Code's to say: the flow's own messages say it)
export async function setUpUsageBars(extensionUri: vscode.Uri, host: HostServices, settings: Settings, remove = false): Promise<void> {
  const snippet = () => fs.readFileSync(vscode.Uri.joinPath(extensionUri, "vendor", "statusline-snippet.sh").fsPath, "utf8");
  await setUp(host, snippet, settings, { remove, showChanges });
}
