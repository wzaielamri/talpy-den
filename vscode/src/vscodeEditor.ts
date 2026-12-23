// EditorPort on VS Code: its changes view (changes.ts), Talpy Den's doc tab (doc.ts), an editor tab, the
// plan review's comments (planReview.ts) and Claude Code's panel (claudePanel.ts), each as the extension
// shows it. The core's paths become vscode.Uri here.

import * as vscode from "vscode";
import type { Comparison } from "../../core/src/comparisons";
import type { Event } from "../../core/src/events";
import type { HostServices } from "../../core/src/host";
import type { EditorPort, PlanComment } from "../../core/src/ports";
import { type Settings, settingsOf } from "../../core/src/settings";
import { openComparison } from "./changes";
import { claudePanelAvailable, localPanelConfigDir, localPanelProfileKey, openPanelChat } from "./claudePanel";
import { showDoc } from "./doc";
import type { PlanReview } from "./planReview";
import { windowHostFile } from "./remoteHost";

export class VsCodeEditor implements EditorPort {
  private readonly settings: Settings; // (the window's: the doc tab's font)

  // host: the window; planReview: your comments on plans (extension.ts's, whose comment commands add them); none: no comments
  constructor(private readonly host: HostServices, private readonly planReview?: PlanReview) {
    this.settings = settingsOf(host);
  }

  openComparison(c: Comparison): Promise<string> {
    return openComparison(c);
  }

  // (rendered in Talpy Den's tab, not VS Code's Markdown preview, which loads the web pictures it names; its
  // Open as text edits the file)
  async showDoc(path: string, options?: { onWindowHost?: boolean }): Promise<string> {
    try {
      return await showDoc(fileUri(path, options), this.settings);
    } catch (e) {
      return e instanceof Error ? e.message : String(e);
    }
  }

  // (unsaved: VS Code makes the file, and its folder, as you save it)
  async editFile(path: string, options?: { onWindowHost?: boolean; unsaved?: boolean }): Promise<void> {
    const uri = options?.unsaved ? vscode.Uri.from({ scheme: "untitled", path }) : fileUri(path, options);
    await vscode.window.showTextDocument(uri, { preview: false });
  }

  async saveEdits(path: string): Promise<void> {
    const uri = vscode.Uri.file(path);
    const doc = vscode.workspace.textDocuments.find((d) => d.uri.toString() === uri.toString());
    if (doc?.isDirty) await doc.save();
  }

  async planComments(path: string): Promise<PlanComment[]> {
    return (await this.planReview?.comments(path)) ?? [];
  }

  clearPlanComments(path: string): void {
    this.planReview?.clear(path);
  }

  claudePanelAvailable(): Promise<boolean> {
    return claudePanelAvailable();
  }

  // (the Claude Code extension installed, removed or, in a new folder, enabled)
  readonly onDidChangeClaudePanel: Event<void> = (listener) => vscode.extensions.onDidChange(() => listener());

  claudeCodeInstalled(): boolean {
    return !!vscode.extensions.getExtension("anthropic.claude-code");
  }

  localPanelConfigDir(): string {
    return localPanelConfigDir(this.host.environment.variables);
  }

  localPanelProfileKey(): string {
    return localPanelProfileKey(this.host.environment.variables);
  }

  openPanelChat(prompt?: string): Promise<void> {
    return openPanelChat(prompt);
  }
}

// A file of the window's host as the window names it (vscode-remote); this computer's, file: (in a Remote-SSH window
// too: this extension runs on this computer). A host's path is never opened as one of this computer
function fileUri(path: string, options?: { onWindowHost?: boolean }): vscode.Uri {
  if (!options?.onWindowHost) return vscode.Uri.file(path);
  const there = windowHostFile(vscode, path);
  if (!there) throw new Error("open a folder of that host in this window first");
  return there;
}
