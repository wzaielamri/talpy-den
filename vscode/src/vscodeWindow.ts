// The window's own (core/src/ports.ts WindowPort): what it shows of Talpy Den outside the dashboard's pages, as
// the core works it out (core/src/windowView.ts), rendered the VS Code way: the status bar item (statusBar.ts),
// the Activity Bar badge (view.ts), the context keys package.json's menus show by, the plan files the plan
// review takes comments on and Send Feedback sends (planReview.ts), and Talpy Chat's empty view (chatPane.ts).

import * as vscode from "vscode";
import { Emitter, type Event } from "../../core/src/events";
import type { EmptyChatView, WindowPort, WindowView } from "../../core/src/ports";
import { StatusBar } from "./statusBar";
import type { ViewHost } from "./view";

export class VsCodeWindow implements WindowPort, vscode.Disposable {
  private readonly statusBar = new StatusBar(); // (Talpy Den's one status bar item)
  private shown: WindowView | undefined;
  private files: ReadonlySet<string> = new Set();
  private readonly emptyChanged = new Emitter<void>();
  // (what Talpy Chat's empty view offers changed: it's shown again)
  readonly onDidChangeEmptyChat: Event<void> = this.emptyChanged.event;

  // view: the dashboard's pages, whose badge is the window's
  constructor(private readonly view: ViewHost) {}

  show(next: WindowView): void {
    const last = this.shown;
    this.shown = next;
    this.statusBar.render(next.status);
    this.view.setBadge(next.badge.waiting, next.badge.finished);
    // (each key that changed; the first view sets them all)
    for (const [key, value] of Object.entries(next.context)) {
      if (!last || JSON.stringify(value) !== JSON.stringify(last.context[key])) void vscode.commands.executeCommand("setContext", key, value);
    }
    this.files = new Set(next.planFiles);
    if (!last || JSON.stringify(next.emptyChat) !== JSON.stringify(last.emptyChat)) this.emptyChanged.fire(undefined);
  }

  setUpUsageBars(): void {
    void vscode.commands.executeCommand("talpyDen.setupUsageBars");
  }

  // The plans in projects' own plans folders the view lists (their files take comments and feedback too)
  get planFiles(): ReadonlySet<string> {
    return this.files;
  }

  // What Talpy Chat's view offers while no chat is in it (none shown yet: New chat… only)
  get emptyChat(): EmptyChatView {
    return this.shown?.emptyChat ?? { folders: [] };
  }

  // The SSH host or container the window is on, as last shown
  get currentHost(): string | undefined {
    return this.shown?.currentHost;
  }

  dispose(): void {
    this.statusBar.dispose();
    this.emptyChanged.dispose();
  }
}
