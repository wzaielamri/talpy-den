// What VS Code shows in its own UI, handed to the desktop's apps, as the Plasma widget does, for a window with no
// VS Code (the app): a plan, a subagent's run or a memory opens to read in the app the markdownApp setting picks
// (jump.py --show-markdown: Okular, a page in your browser, VS Code or your app for Markdown), or to change in your
// editor (--edit-markdown); a chat's changes open in VS Code's changes view (--open-comparison: the Talpy Den
// extension's link, else a diff per file). There's no Claude Code panel, and no editor of the app's holds a plan's
// text or your comments on its lines.

import * as fs from "node:fs";
import * as path from "node:path";
import type { Backend } from "../../agents/claudeCode/backend";
import { type Comparison, inside } from "../../comparisons";
import type { Event } from "../../events";
import type { HostServices } from "../../host";
import type { EditorPort, PlanComment } from "../../ports";
import { cacheDir, settingsOf } from "../../settings";

const NEVER: Event<void> = () => ({ dispose: () => undefined });

// The manifest of a comparison the backend made (jump.py --changes --list): changes.json beside its copies, in the
// comparison's own folder (as --changes writes it), so it goes when that folder does, after a day; null when its
// copies aren't in the cache's changes folder (vscode/src/changes.ts takes no other) or that folder is no
// comparison's own
function manifestOf(c: Comparison, changesRoot: string): string | null {
  if (!c.items.length || !c.items.every((i) => inside(i.original, changesRoot))) return null;
  const folder = path.dirname(path.dirname(c.items[0].original));
  return inside(folder, changesRoot) ? path.join(folder, "changes.json") : null;
}

// Written aside and renamed over it: VS Code may read it as it's written again (one file of the same comparison)
function writeAtomic(file: string, text: string): void {
  const tmp = path.join(path.dirname(file), `.${path.basename(file)}.${process.pid}.tmp`);
  try {
    fs.writeFileSync(tmp, text, { mode: 0o600 });
    fs.renameSync(tmp, file);
  } catch (e) {
    fs.rmSync(tmp, { force: true });
    throw e;
  }
}

export class DesktopEditor implements EditorPort {
  // host: the app's window (its settings: markdownApp; its environment: the cache); backend: its jump.py hands over
  constructor(
    private readonly host: HostServices,
    private readonly backend: Backend,
  ) {}

  // In VS Code's changes view, as the Plasma widget opens one; jump.py's message when it can't, else ""
  async openComparison(c: Comparison): Promise<string> {
    const manifest = manifestOf(c, path.join(cacheDir(this.host.environment.variables), "changes"));
    if (!manifest) return "that isn't one of Talpy Den's comparisons";
    try {
      writeAtomic(manifest, JSON.stringify(c));
    } catch (e) {
      return e instanceof Error ? e.message : String(e);
    }
    const answer = await this.backend.action("jump.py", ["--open-comparison", manifest]);
    return answer.ok ? "" : answer.message;
  }

  // (onWindowHost: never, the app has no remote window)
  async showDoc(file: string, _options?: { onWindowHost?: boolean }): Promise<string> {
    const answer = await this.backend.action("jump.py", ["--show-markdown", file, "--markdown-app", settingsOf(this.host).markdownApp()]);
    return answer.ok ? "" : answer.message;
  }

  async editFile(file: string, _options?: { onWindowHost?: boolean }): Promise<void> {
    const answer = await this.backend.action("jump.py", ["--edit-markdown", file, "--markdown-app", settingsOf(this.host).markdownApp()]);
    if (!answer.ok) throw new Error(answer.message);
  }

  // (no editor of the app holds unsaved text: the file is all there is)
  async saveEdits(_file: string): Promise<void> {}

  async planComments(_file: string): Promise<PlanComment[]> {
    return [];
  }

  clearPlanComments(_file: string): void {}

  async claudePanelAvailable(): Promise<boolean> {
    return false;
  }

  readonly onDidChangeClaudePanel: Event<void> = NEVER;

  claudeCodeInstalled(): boolean {
    return false;
  }

  localPanelConfigDir(): string {
    return "";
  }

  localPanelProfileKey(): string {
    return "";
  }

  // (never asked: with no panel nothing offers it)
  async openPanelChat(_prompt?: string): Promise<void> {
    this.host.log.info("A chat in Claude Code's panel was asked for, but the app has no Claude Code panel");
  }
}
