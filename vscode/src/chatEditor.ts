// Talpy Chat in an editor tab VS Code made for a chat's resource (core/src/shared/chatDrag.ts: talpychat:/<id>.talpychat,
// its host's name before it), in the editor registered for it here, a read-only custom editor: a resource dropped on the
// editor area (what VS Code's editor area takes of a drag: ResourceURLs), where the drop put it (the editor group it was
// let go on, or a new one beside it: an edge), or a tab brought back as the window reloads. The tab VS Code made is
// handed to the chat's Talpy Chat (ChatSurfaces.adopt), which opens in it, or moves to it from the side bar or from
// another tab (the core's chatTab: ChatPanes.openInTab), its name the tab's (the webview's title, which VS Code shows
// before the resource's). A chat the core doesn't know (any more), or a made-up one: the tab closes.
// - Nothing on the dashboard drags a chat here: a drag that starts in a webview never reaches the workbench of its
//   window. Chromium refuses same-page cross-site drags (WebContentsViewDragSecurityInfo::IsValidDragTarget,
//   crbug.com/666858), and a webview is a frame of another site (vscode-webview://) in the workbench's page, so the
//   editor area showed no drop overlay and opened nothing (1.28.0's draggable names, with a real pointer in VS Code
//   1.149.1; CDP's Input.dispatchDragEvent skips that check). A native tree view's item can: its drag and drop
//   controller's handleDrag puts the resource in the drag as text/uri-list, which the editor area opens here (checked
//   the same way; the item's resourceUri alone opens nothing).
// - VS Code brings the tab back as the window reloads (a custom editor's, as a file's): the same, once the chat's first
//   check came (session.ts chatById waits for it).
// - The resource is nothing on disk, and no file system serves it: VS Code opens it in this editor all the same, and shows
//   no breadcrumbs over the tab (it shows them for what a file system serves: the resource's made-up name, otherwise).
// - Drops into Talpy Chat's view in the side bar can't be: VS Code keeps a webview from taking a drag that crossed the
//   workbench (only files from outside reach one).

import * as vscode from "vscode";
import { chatOfResource } from "../../core/src/shared/chatDrag";
import { placeKeyOf } from "../../core/src/shared/model";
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
      const key = placeKeyOf(chat.host, "", chat.id); // (a Claude chat's: its resource names no other agent)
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
