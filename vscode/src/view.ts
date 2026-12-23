// The dashboard's pages in VS Code: the Activity Bar view's webview, and optionally an editor tab's; and the Agents
// page (Agents…, the app's Settings → Agents) in a tab of its own. All load the same page (its HTML here, its script
// dist/webview.js); what they show, and what's done with what they say, is the core's (core/src/dashboardPages.ts,
// through ViewSurfaces): the page only talks to the extension through messages (core/src/shared/types.ts), never to
// the network. Here also: the badge on the Activity Bar icon.

import * as crypto from "node:crypto";
import * as vscode from "vscode";
import { Emitter } from "../../core/src/events";
import type { ViewPage, ViewSurfaces } from "../../core/src/ports";
import { badgeOf } from "../../core/src/shared/model";
import type { AgentsAt } from "../../core/src/shared/agentsAt";
import type { HostMessage } from "../../core/src/shared/types";
import { firstOf, PageDialogs } from "./pageDialogs";

// A page in its webview (the view's or the editor tab's), as the core runs it: what it says is passed on, and
// whether it said "ready" kept (a core that starts later knows it's loaded); once its view or tab is gone,
// nothing more (its webview throws from then on). While held (the window has no session: hold), what it says
// waits, in order, for the session that comes (hold(false)); its "ready" doesn't wait: kept and passed on at once
// (a core whose hello said it wasn't ready yet hears it then). What it says of a dialog it draws (dialogs), and which
// page has the keyboard, is the window's: never the session's, never held
class WebviewPage implements ViewPage {
  readonly dialogs: PageDialogs;
  private closed = false;
  private held: unknown[] | undefined; // (undefined: not held)
  // (a session told it something: the next one has it ask again what the first may never have answered)
  private told = false;
  private received = new Emitter<unknown>();
  private visibility = new Emitter<boolean>();
  private gone = new Emitter<void>();
  readonly onDidReceive = this.received.event;
  readonly onDidChangeVisible = this.visibility.event;
  readonly onDidClose = this.gone.event;
  private listening: vscode.Disposable;

  // at: its view's or tab's visible (asked only while it's open), and brought to the front with the keyboard
  constructor(readonly id: string, readonly editorTab: boolean, readonly agents: boolean, private webview: vscode.Webview,
              private at: { visible(): boolean; show(): void }) {
    this.dialogs = new PageDialogs(agents ? "agents" : "dashboard", { tab: () => editorTab, visible: () => this.visible, show: () => at.show(), send: (m) => void webview.postMessage(m) });
    this.listening = webview.onDidReceiveMessage((m: unknown) => {
      if (this.dialogs.take(m)) return;
      const type = m && typeof m === "object" ? (m as { type?: unknown }).type : undefined;
      if (type === "focus") return;
      if (this.held && type !== "ready") this.held.push(m);
      else this.received.fire(m);
    });
  }

  get ready(): boolean {
    return this.dialogs.ready;
  }

  hold(on: boolean): void {
    if (on) {
      this.held ??= [];
      return;
    }
    const held = this.held ?? [];
    const next = this.held !== undefined && this.told;
    this.held = undefined;
    for (const m of held) {
      if (this.closed) return;
      this.received.fire(m);
    }
    if (next) this.post({ type: "readAgain" });
  }

  get visible(): boolean {
    return !this.closed && this.at.visible();
  }

  post(message: HostMessage): void {
    this.told = true;
    if (!this.closed) void this.webview.postMessage(message);
  }

  // Its view or tab was shown or hidden, or (a tab) brought to the front or not
  viewChanged(visible: boolean): void {
    if (!this.closed) this.visibility.fire(visible);
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    this.listening.dispose();
    this.dialogs.close();
    this.gone.fire(undefined);
    this.received.dispose();
    this.visibility.dispose();
    this.gone.dispose();
  }
}

// How long VS Code may take to make the side bar's view once it's asked for
const MADE_MS = 5000;

type OwnPage = "agents" | "oldChats"; // (a page in a tab of its own)

export class ViewHost implements ViewSurfaces, vscode.WebviewViewProvider, vscode.Disposable {
  static readonly viewId = "talpyDen.view";
  static readonly badgeId = "talpyDen.badge";
  private open = new Set<WebviewPage>(); // the pages open now
  private opened = new Emitter<ViewPage>();
  readonly onDidOpen = this.opened.event;
  private made = 0; // (the pages' ids)
  private holding = false; // (the window has no session: what the pages say waits)
  private panel: vscode.WebviewPanel | undefined; // (the dashboard's tab)
  private agentsPanel: { panel: vscode.WebviewPanel; page: WebviewPage } | undefined;
  private oldChatsPanel: vscode.WebviewPanel | undefined;
  private view: vscode.WebviewView | undefined;
  // The Activity Bar badge's: a tree view nobody sees (package.json: when
  // talpyDen.never) badges the container from startup; a webview view's badge
  // shows only once the view was opened. Once the view is there, the badge is
  // its own (the tree's cleared: a container adds up its views' numbers), so
  // it follows the view wherever you dragged it.
  private badgeTree: vscode.TreeView<never>;
  private badge: vscode.ViewBadge | undefined;

  constructor(private extensionUri: vscode.Uri) {
    this.badgeTree = vscode.window.createTreeView<never>(ViewHost.badgeId, { treeDataProvider: { getTreeItem: (e) => e, getChildren: () => [] } });
  }

  get pages(): readonly ViewPage[] {
    return [...this.open];
  }

  // Whether the window has no session now (core/src/client/coreClient.ts keepSession: till its first, and between a
  // lost core and the next): what the pages say meanwhile, also a page opened meanwhile, waits for the session that
  // comes
  holdMessages(on: boolean): void {
    this.holding = on;
    for (const page of [...this.open]) page.hold(on);
  }

  // The pages as a dialog's place (pageDialogs.ts), and the side bar's view brought up for one, made if it wasn't
  get dialogPages(): readonly PageDialogs[] {
    return [...this.open].map((p) => p.dialogs);
  }
  async sideBarDialogs(): Promise<PageDialogs | undefined> {
    const side = () => [...this.open].find((p) => !p.editorTab)?.dialogs;
    await vscode.commands.executeCommand(`${ViewHost.viewId}.focus`);
    if (!side()) await firstOf([this.opened.event], MADE_MS);
    return side();
  }

  dispose(): void {
    this.panel?.dispose();
    this.agentsPanel?.panel.dispose();
    this.oldChatsPanel?.dispose();
    this.badgeTree.dispose();
    this.opened.dispose();
  }

  resolveWebviewView(view: vscode.WebviewView): void {
    this.view = view;
    this.showBadge();
    const webview = view.webview; // (a disposed view's throws: onDidDispose)
    const page = this.setUp(webview, "view", { visible: () => view.visible, show: () => view.show(false) });
    view.onDidChangeVisibility(() => page.viewChanged(view.visible));
    view.onDidDispose(() => {
      page.close();
      this.view = undefined;
      this.showBadge();
    });
    this.opened.fire(page);
  }

  openInEditor(): void {
    if (this.panel) {
      this.panel.reveal();
      return;
    }
    this.panel = this.tab("talpyDen.panel", "Talpy Den", "tab", () => (this.panel = undefined)).panel;
  }

  // The Agents page, in its tab (brought to the front if it's open). at.add: with Add Agent… open on that machine
  showAgents(at: AgentsAt): void {
    if (this.agentsPanel) this.agentsPanel.panel.reveal();
    else this.agentsPanel = this.tab("talpyDen.agents", "Talpy Den: Agents", "agents", () => (this.agentsPanel = undefined));
    const { page } = this.agentsPanel;
    if (at.add !== undefined) void page.dialogs.shown().then((there) => there && page.post({ type: "showAgents", add: at.add }));
  }

  // Old Chats, in its tab
  showOldChats(): void {
    if (this.oldChatsPanel) this.oldChatsPanel.reveal();
    else this.oldChatsPanel = this.tab("talpyDen.oldChats", "Talpy Den: Old Chats", "oldChats", () => (this.oldChatsPanel = undefined)).panel;
  }

  // A page in an editor tab of its own; closed: once its tab is
  private tab(viewType: string, title: string, kind: "tab" | OwnPage, closed: () => void): { panel: vscode.WebviewPanel; page: WebviewPage } {
    const panel = vscode.window.createWebviewPanel(viewType, title, vscode.ViewColumn.Active, {
      enableScripts: true,
      retainContextWhenHidden: true,
      localResourceRoots: this.roots(),
    });
    panel.iconPath = vscode.Uri.joinPath(this.extensionUri, "media", "talpy.svg");
    const webview = panel.webview; // (a closed panel's throws: onDidDispose)
    const page = this.setUp(webview, kind, { visible: () => panel.visible, show: () => panel.reveal() });
    panel.onDidChangeViewState(() => page.viewChanged(panel.visible));
    panel.onDidDispose(() => {
      page.close();
      closed();
    });
    this.opened.fire(page);
    return { panel, page };
  }

  // The count on the Activity Bar icon: chats that need you, else chats that
  // finished since you last looked (model.badgeOf)
  setBadge(waiting: number, finished: number): void {
    const badge = badgeOf(waiting, finished);
    if (badge?.value === this.badge?.value && badge?.tooltip === this.badge?.tooltip) return;
    this.badge = badge;
    this.showBadge();
  }

  private showBadge(): void {
    if (this.view) this.view.badge = this.badge;
    this.badgeTree.badge = this.view ? undefined : this.badge;
  }

  private roots(): vscode.Uri[] {
    return [vscode.Uri.joinPath(this.extensionUri, "dist"), vscode.Uri.joinPath(this.extensionUri, "vendor", "pets")];
  }

  private setUp(webview: vscode.Webview, kind: "view" | "tab" | OwnPage, at: { visible(): boolean; show(): void }): WebviewPage {
    webview.options = { enableScripts: true, localResourceRoots: this.roots() };
    const own = kind === "agents" || kind === "oldChats";
    webview.html = this.html(webview, { editorTab: kind !== "view", ...(own ? { page: kind } : {}) });
    const page = new WebviewPage(`${kind}-${++this.made}`, kind !== "view", own, webview, at);
    if (this.holding) page.hold(true);
    this.open.add(page);
    page.onDidClose(() => this.open.delete(page));
    return page;
  }

  private html(webview: vscode.Webview, start: { editorTab: boolean; page?: OwnPage }): string {
    const nonce = crypto.randomBytes(16).toString("base64");
    const asset = (...p: string[]) => webview.asWebviewUri(vscode.Uri.joinPath(this.extensionUri, ...p)).toString();
    const config = JSON.stringify(start);
    // Scripts run only with the nonce, and nothing loads from outside the
    // extension. Styles may also be set inline (the pets move by element
    // styles).
    const csp = [
      "default-src 'none'",
      "base-uri 'none'",
      "form-action 'none'",
      `img-src ${webview.cspSource} data:`,
      `style-src ${webview.cspSource} 'unsafe-inline'`,
      `font-src ${webview.cspSource}`,
      `script-src 'nonce-${nonce}'`,
    ].join("; ");
    return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta http-equiv="Content-Security-Policy" content="${csp}">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<link rel="stylesheet" href="${asset("dist", "webview-style.css")}">
<title>Talpy Den</title>
</head>
<body>
<script nonce="${nonce}">window.TALPY_DEN = ${config.replace(/</g, "\\u003c")};</script>
<script nonce="${nonce}" src="${asset("dist", "webview.js")}"></script>
</body>
</html>`;
  }
}
