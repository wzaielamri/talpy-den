// Talpy Chat's view with no chat in it: New Chat itself, drawn as the view's own content (webview/newChat.tsx draws it, the
// same component as over the dashboard; core/src/actions.ts newChatInView has its form and starts its chat). It's asked for
// as its page is there and in sight, and let go while it's hidden: what's typed and picked stays, with the page and with
// the core. On Windows, where no chat can be started yet, the words that say so, alone.

import * as crypto from "node:crypto";
import * as vscode from "vscode";
import { NOT_ON_WINDOWS } from "../../core/src/shared/model";
import { PageDialogs } from "./pageDialogs";

export class NewChatPage {
  private readonly dialogs = new PageDialogs("chat", {
    tab: () => false, visible: () => this.view.visible, show: () => undefined, send: (m) => void this.view.webview.postMessage(m),
  });
  private readonly listening: vscode.Disposable[];
  private held = false;

  // ask: New Chat asked of the core, for this page
  constructor(readonly view: vscode.WebviewView, extensionUri: vscode.Uri, private readonly ask: () => void) {
    const { webview } = view;
    view.description = undefined;
    webview.options = { enableScripts: true, localResourceRoots: [vscode.Uri.joinPath(extensionUri, "dist")] };
    this.listening = [
      webview.onDidReceiveMessage((m: unknown) => {
        if (!this.dialogs.take(m) && (m as { type?: unknown } | null)?.type === "ready") this.asked();
      }),
      view.onDidChangeVisibility(() => (view.visible ? this.asked() : this.dialogs.letGo())),
    ];
    webview.html = pageHtml(webview, extensionUri);
  }

  // The page as New Chat's place, while it's there and in sight
  get target(): PageDialogs | undefined {
    return this.dialogs.ready && this.dialogs.visible ? this.dialogs : undefined;
  }

  // Whether the window has no session now: asked for once it has one again
  hold(on: boolean): void {
    this.held = on;
    this.asked();
  }

  private asked(): void {
    if (!this.held && this.target) this.ask();
  }

  // (a chat takes the view, or it's gone)
  close(): void {
    for (const d of this.listening.splice(0)) d.dispose();
    this.dialogs.close();
  }
}

function pageHtml(webview: vscode.Webview, root: vscode.Uri): string {
  const nonce = crypto.randomBytes(16).toString("base64");
  const asset = (name: string) => webview.asWebviewUri(vscode.Uri.joinPath(root, "dist", name)).toString();
  const csp = [
    "default-src 'none'", "base-uri 'none'", "form-action 'none'",
    `img-src ${webview.cspSource} data:`, `style-src ${webview.cspSource} 'unsafe-inline'`, `font-src ${webview.cspSource}`, `script-src 'nonce-${nonce}'`,
  ].join("; ");
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta http-equiv="Content-Security-Policy" content="${csp}">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<link rel="stylesheet" href="${asset("webview-style.css")}">
<title>New Chat</title>
</head>
<body>
<script nonce="${nonce}" src="${asset("newChat.js")}"></script>
</body>
</html>`;
}

// The view on Windows
export function showNotHere(view: vscode.WebviewView): void {
  view.description = undefined;
  view.webview.options = { enableScripts: false };
  view.webview.html = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">
<style>
  body { margin: 0; padding: 16px; color: var(--vscode-descriptionForeground); font-family: var(--vscode-font-family); font-size: var(--vscode-font-size); line-height: 1.5; }
</style>
<title>Talpy Chat</title>
</head>
<body>
<p>${NOT_ON_WINDOWS}.</p>
</body>
</html>`;
}
