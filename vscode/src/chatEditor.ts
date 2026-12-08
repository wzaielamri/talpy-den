// Talpy Chat in an editor tab you put it in: a chat's name on the dashboard dragged onto the editor area. The row says
// what it drags as a resource (core/src/shared/chatDrag.ts: talpychat:/<id>.talpychat, its host's name before it), which
// VS Code's editor area opens (what it takes of a drag: ResourceURLs) in the editor registered for it here, a read-only
// custom editor, where the drop put it: the editor group it was let go on, or a new one beside it (an edge). The tab VS
// Code made is handed to the chat's Talpy Chat (ChatSurfaces.adopt), which opens in it, or moves to it from the side bar
// or from another tab (the core's chatTab: ChatPanes.openInTab), its name the tab's (the webview's title, which VS Code
// shows before the resource's). A chat the core doesn't know (any more), or a made-up one: the tab closes.
// - VS Code brings the tab back as the window reloads (a custom editor's, as a file's): the same, once the chat's first
//   check came (session.ts chatById waits for it).
// - The resource is nothing on disk, and no file system serves it: VS Code opens it in this editor all the same, and shows
//   no breadcrumbs over the tab (it shows them for what a file system serves: the resource's made-up name, otherwise).
// - Drops into Talpy Chat's view in the side bar can't be: VS Code keeps a webview from taking a drag that crossed the
//   workbench (only files from outside reach one).

import * as vscode from "vscode";
import { chatOfResource } from "../../core/src/shared/chatDrag";
import type { SessionCall } from "../../core/src/session";
import type { ChatSurfaces } from "./chatPane";

export const CHAT_EDITOR = "talpyDen.chatEditor";

// run: the window's session's (its core's, across the connection when it's there)
export function chatEditor(surfaces: ChatSurfaces, run: (call: SessionCall) => Promise<void>): vscode.Disposable {
  return vscode.window.registerCustomEditorProvider(CHAT_EDITOR, {
    openCustomDocument: (uri) => ({ uri, dispose: () => undefined }),
    resolveCustomEditor: async (document, panel) => {
      const chat = chatOfResource(document.uri.path);
      if (!chat) return panel.dispose();
      const key = `${chat.host}|${chat.id}`;
      panel.title = "Talpy Chat"; // (till its chat's name, as its page loads)
      surfaces.adopt(key, panel);
      try {
        await run({ call: "chatTab", host: chat.host, id: chat.id });
      } finally {
        if (surfaces.adoptedWaits(key, panel)) panel.dispose(); // (not taken: no such chat)
      }
    },
  }, { webviewOptions: { retainContextWhenHidden: true }, supportsMultipleEditorsPerDocument: false });
}
