// Talpy Chat's page (VS Code's Talpy Chat tab, src/chatPane.ts; the app's chat window, app/pages/chat.html): one chat
// view (chat/ChatView.tsx) on the page's own channel, its window's messages (chat/scope.ts pageChannel). A page has one
// acquireVsCodeApi(): this calls it, and the view talks only through its channel. Over it the page's dialogs (every one of
// the app's; New Chat in VS Code) and, in the app, its command menu, Talpy Chat's commands in it.

// (first: the dialog layer's key listener is registered as its module loads, so it's the first of the page's, whatever
// order the page draws in; a box's keys must never reach the page's own listeners)
import { DialogLayer } from "./components/DialogLayer";
import { render } from "preact";
import type { AppHostMessage, AppPageMessage } from "../../core/src/shared/app";
import type { DialogPageMessage } from "../../core/src/shared/dialogs";
import { ChatView } from "./chat/ChatView";
import { pageChannel } from "./chat/scope";
import { CommandMenu } from "./components/CommandMenu";
import { followWindow } from "./components/WindowControls";
import { framesTold } from "./sealed/make";
import { commandsTold } from "./util/appCommands";
import { onHostMessage } from "./util/hostMessages";
import { keeping } from "./util/keptPlace";
import { shell, titleBar } from "./util/shell";
import { boxesFollowText } from "./util/textDirection";

const api = acquireVsCodeApi();
// (VS Code's page starts where it was: its webview's state, or the place it was moved from)
const channel = shell === "vscode" ? keeping(pageChannel(api), api, window.CLAUDE_CHAT) : pageChannel(api);

function start(): void {
  // (the app's window with no frame of the desktop's: Talpy Chat's bar is its title bar, chat/ChatView.tsx; the
  // window's state and the desktop's right-click on the bar, listened for before the page says "ready")
  if (titleBar) {
    document.documentElement.classList.add("chat-titled");
    followWindow((m) => api.postMessage(m));
  }
  // (the app's commands, for its command menu: listened for before the page says "ready")
  if (shell === "app") {
    framesTold((m) => api.postMessage(m));
    onHostMessage((message) => {
      const m = message as AppHostMessage | null;
      if (m && typeof m === "object" && m.type === "appCommands") commandsTold.set(m);
    });
  }
  boxesFollowText();
  const root = document.createElement("div");
  root.id = "root";
  document.body.appendChild(root);
  render(<ChatView channel={channel} config={window.CLAUDE_CHAT} place="page" />, root);
  // (dialogs the page draws, over it: every one of the app's; New Chat in VS Code. Its capture listener for keys must
  // stay the page's first: it is, registered as DialogLayer.tsx loads, not as this draws)
  const dialogs = document.createElement("div");
  dialogs.id = "dialogs";
  document.body.appendChild(dialogs);
  render(<DialogLayer post={(m: DialogPageMessage) => api.postMessage(m)} />, dialogs);
  // (the app's command menu, Talpy Chat's commands in it too: VS Code's own palette is VS Code's)
  if (shell === "app") {
    const commands = document.createElement("div");
    commands.id = "commands";
    document.body.appendChild(commands);
    render(<CommandMenu post={(m: AppPageMessage) => api.postMessage(m)} inChat={true} />, commands);
  }
}

if (document.body) start();
else document.addEventListener("DOMContentLoaded", start, { once: true });
