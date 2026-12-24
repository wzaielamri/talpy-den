// Talpy Chat in the secondary side bar, beside Claude Code's and Copilot's
// chats, where no file opens over it (talpyDen.chatPlace: "sideBar", the
// default; "tab": an editor tab for each chat, as it was. VS Code 1.106 and
// later lets an extension put a view there: an older one opens tabs). The view holds one
// chat at a time: the next one opened takes its place; Open in Editor Tab moves
// it to a tab of its own, Move to Side Bar back. A chat's page is written for an
// editor tab (a webview panel), so the view is handed to it as one (ViewSurface).

import * as vscode from "vscode";
import type { EmptyChatView } from "../../core/src/ports";
import { NOT_ON_WINDOWS } from "../../core/src/shared/model";

export const CHAT_VIEW = "talpyDen.chatView";
// (the view shows only while this is set: an older VS Code, which has no such bar, would list it under Explorer)
export const CHAT_VIEW_CONTEXT = "talpyDen.chatSideBar";
// (set while the view shows a chat: its title bar's Open in Editor Tab)
export const CHAT_VIEW_HAS_CHAT = "talpyDen.chatViewHasChat";
// The view opened, with the chat it shows or its empty page: Talpy's button in every editor's title bar
export const CHAT_OPEN = "talpyDen.openTalpyChat";
// The title bars' commands: the view's chat to a tab of its own (Open in Editor Tab), the chat tab in front to the
// view (Move to Side Bar)
export const CHAT_TO_TAB = "talpyDen.chatOpenInEditor";
export const CHAT_TO_SIDE = "talpyDen.chatMoveToSideBar";

// VS Code has a secondary side bar for extensions' views (as the Claude Code extension checks it)
export function sideBarSupported(version: string = vscode.version): boolean {
  const [major = 0, minor = 0] = version.split(".").map(Number);
  return major > 1 || (major === 1 && minor >= 106);
}

// Talpy Chat's view as the panel of the chat it shows. Closing the chat
// (dispose) gives the view back, it doesn't close it: whoever shows the next
// one (or the empty view's words) goes on with it.
export class ViewSurface implements vscode.WebviewPanel {
  readonly viewType = "talpyDen.chat";
  readonly options: vscode.WebviewPanelOptions = {};
  readonly viewColumn = undefined;
  iconPath: vscode.WebviewPanel["iconPath"] = undefined; // (a view's icon is its container's)
  private gone = new vscode.EventEmitter<void>();
  readonly onDidDispose = this.gone.event;
  private changed = new vscode.EventEmitter<vscode.WebviewPanelOnDidChangeViewStateEvent>();
  readonly onDidChangeViewState = this.changed.event;
  private watching: vscode.Disposable;
  private released = false;
  private focused = false; // (the page says: VS Code doesn't tell which view has the focus)

  constructor(private view: vscode.WebviewView, options: vscode.WebviewOptions) {
    view.webview.options = options;
    this.watching = view.onDidChangeVisibility(() => this.changed.fire({ webviewPanel: this }));
  }

  get webview(): vscode.Webview {
    return this.view.webview;
  }
  get visible(): boolean {
    return !this.released && this.view.visible;
  }
  // In front, with the focus (its keys go to it)
  get active(): boolean {
    return this.visible && this.focused;
  }
  // (the chat's name, after the view's own: "Talpy Chat  fix the tests")
  get title(): string {
    return this.view.description ?? "";
  }
  set title(text: string) {
    if (!this.released) this.view.description = text;
  }
  focus(on: boolean): void {
    this.focused = on;
  }
  reveal(): void {
    if (!this.released) this.view.show(false);
  }
  dispose(): void {
    if (this.released) return;
    this.released = true;
    this.watching.dispose();
    this.changed.dispose();
    this.gone.fire();
    this.gone.dispose();
  }
}

// The command the empty view's buttons run: a folder this window has open, by its URI, and the agent or account to
// start there at once, by its id (none: New Chat… opens in that folder)
export const NEW_CHAT_HERE = "talpyDen.newChatHere";

function escaped(text: string): string {
  return text.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
}

// The view with no chat in it, in the theme's colours (no script: its buttons are command links): a button for each
// agent or account that can start in the window's folder, the one New Chat… opens on first; with several folders, one for
// each, which opens New Chat… there; with one agent in all, New Chat in <folder> starts it. More… is New Chat… for
// anything else; nothing known to start: New Chat… alone. On Windows, where no chat can be started yet, that alone
export function emptyHtml({ folders, starts = [] }: EmptyChatView, windows = process.platform === "win32"): string {
  type Folder = EmptyChatView["folders"][number];
  const button = (text: string, tip: string, command: string, args: string[] = [], kind = "") =>
    `<a class="button${kind}" href="command:${command}${args.length ? `?${escaped(encodeURIComponent(JSON.stringify(args)))}` : ""}"${tip ? ` title="${escaped(tip)}"` : ""}>${escaped(text)}</a>`;
  const start = (f: Folder, s: { id: string; name: string }, text: string, kind = "") => button(text, `New chat with ${s.name} in ${f.path}`, NEW_CHAT_HERE, [f.uri, s.id], kind);
  const here = !starts.length ? []
    : starts.length === 1 ? folders.map((f) => start(f, starts[0], `New Chat in ${f.name}`))
    : folders.length === 1 ? starts.map((s, i) => start(folders[0], s, s.name, i ? " secondary" : ""))
    : folders.map((f) => button(`New Chat in ${f.name}…`, f.path, NEW_CHAT_HERE, [f.uri]));
  const heading = folders.length === 1 && starts.length > 1 ? `<p class="where" id="where">New chat in ${escaped(folders[0].name)}</p>\n` : "";
  const more = here.length ? button("More…", "New Chat… with any other agent, folder or machine", "talpyDen.newChat", [], " more") : button("New Chat…", "", "talpyDen.newChat");
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">
<style>
  body { margin: 0; padding: 16px; color: var(--vscode-descriptionForeground); font-family: var(--vscode-font-family); font-size: var(--vscode-font-size); line-height: 1.5; }
  strong { color: var(--vscode-foreground); }
  .starts { display: flex; flex-direction: column; gap: 8px; max-width: 300px; margin: 12px 0; }
  .button { display: block; box-sizing: border-box; padding: 4px 8px; border: 1px solid var(--vscode-button-border, transparent); border-radius: 2px; text-align: center;
            text-decoration: none; overflow-wrap: anywhere; /* (a narrow side bar: the folder's whole name, on two lines) */
            color: var(--vscode-button-foreground); background: var(--vscode-button-background); }
  .button:hover { background: var(--vscode-button-hoverBackground); }
  .button:focus { outline: 1px solid var(--vscode-focusBorder); outline-offset: 2px; }
  .where { margin: 12px 0 0; }
  .where + .starts { margin-top: 6px; }
  .button.secondary { color: var(--vscode-button-secondaryForeground); background: var(--vscode-button-secondaryBackground); }
  .button.secondary:hover { background: var(--vscode-button-secondaryHoverBackground); }
  .button.more { color: var(--vscode-textLink-foreground); background: none; border-color: transparent; }
  .button.more:hover { color: var(--vscode-textLink-activeForeground); text-decoration: underline; }
</style>
<title>Talpy Chat</title>
</head>
<body>
<p><strong>No chat here yet.</strong></p>
${windows ? `<p>${escaped(NOT_ON_WINDOWS)}.</p>` : `${heading}<div class="starts"${heading ? ' role="group" aria-labelledby="where"' : ""}>
${[...here, more].join("\n")}
</div>
<p>Or click a chat in Talpy Den's list: it opens here, one at a time. Open in Editor Tab, at the top, puts it in a tab of its own.</p>
<p>For an editor tab for each chat instead, set <em>Talpy Den: Chat Place</em> to <em>tab</em> in the settings.</p>`}
</body>
</html>`;
}

// The view with no chat in it: what to start (only set when it changes: a new page reloads the view)
export function emptyView(view: vscode.WebviewView, shown: EmptyChatView = { folders: [] }): void {
  view.description = undefined;
  const html = emptyHtml(shown);
  if (view.webview.options.enableScripts === false && view.webview.html === html) return;
  view.webview.options = { enableScripts: false, enableCommandUris: [NEW_CHAT_HERE, "talpyDen.newChat"] };
  view.webview.html = html;
}
