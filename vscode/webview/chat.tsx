// Talpy Chat's page (VS Code's Talpy Chat tab, src/chatPane.ts; the app's chat window, app/pages/chat.html): one chat
// view (chat/ChatView.tsx) on the page's own channel, its window's messages (chat/scope.ts pageChannel). A page has one
// acquireVsCodeApi(): this calls it, and the view talks only through its channel. Over it the page's dialogs (for a
// host with none of its own: the app's) and, in the app, its command menu, Talpy Chat's commands in it.

// (first: the dialog layer's key listener is registered as its module loads, so it's the first of the page's, whatever
// order the page draws in; a box's keys must never reach the page's own listeners)
import { DialogLayer } from "./components/DialogLayer";
import { render } from "preact";
import type { AppHostMessage, AppPageMessage } from "../../core/src/shared/app";
import type { DialogPageMessage } from "../../core/src/shared/dialogs";
import { pageKeptOf } from "../../core/src/shared/pane";
import { ChatView } from "./chat/ChatView";
import { type ChatChannel, pageChannel } from "./chat/scope";
import { CommandMenu } from "./components/CommandMenu";
import { followWindow } from "./components/WindowControls";
import { commandsTold } from "./util/appCommands";
import { shell, titleBar } from "./util/shell";

const api = acquireVsCodeApi();
const channel = shell === "vscode" ? keeping(pageChannel(api)) : pageChannel(api);

// VS Code's page keeps where it is (its box, its tab, its place in the conversation) as it changes: in its webview's
// state, which VS Code gives back to the page it loads anew (a tab moved into another window), and with its surface
// (src/chatPane.ts), for the page a move to the side bar or a tab loads (its config's kept). It starts where it was. The
// app's windows never load their page anew
function keeping(page: ChatChannel): ChatChannel {
  const state = api.getState() as { kept?: unknown } | undefined;
  const kept = pageKeptOf(state?.kept) ?? pageKeptOf(window.CLAUDE_CHAT.kept);
  if (kept) api.setState({ kept });
  return {
    ...page,
    kept,
    keep(place) {
      api.setState({ kept: place });
      api.postMessage({ type: "keep", place });
    },
  };
}

function start(): void {
  // (the app's window with no frame of the desktop's: Talpy Chat's bar is its title bar, chat/ChatView.tsx; the
  // window's state and the desktop's right-click on the bar, listened for before the page says "ready")
  if (titleBar) {
    document.documentElement.classList.add("chat-titled");
    followWindow((m) => api.postMessage(m));
  }
  // (the app's commands, for its command menu: listened for before the page says "ready")
  if (shell === "app") {
    window.addEventListener("message", (event: MessageEvent) => {
      const m = event.data as AppHostMessage | null;
      if (m && typeof m === "object" && m.type === "appCommands") commandsTold.set(m);
    });
  }
  const root = document.createElement("div");
  root.id = "root";
  document.body.appendChild(root);
  render(<ChatView channel={channel} config={window.CLAUDE_CHAT} place="page" />, root);
  // (dialogs the page draws for a host with none of its own, over it: VS Code never sends one. Its capture listener
  // for keys must stay the page's first: it is, registered as DialogLayer.tsx loads, not as this draws)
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
