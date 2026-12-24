// Talpy Chat's chats in VS Code: each chat's page in an editor tab, or in
// Talpy Chat's view in the secondary side bar (talpyDen.chatPlace), where
// core/src/chatPanes.ts opens them (PaneSurfaces), and a chat moved from one
// to the other (Open in Editor Tab, Move to Side Bar). Here: the panels and the
// view, their page (its HTML, the files it may load), and what only VS Code
// does of what a page says (its paste; which chat the side bar's view has
// the focus for; where it is, for a move). What a chat shows, and what runs, is
// the core's.

import * as crypto from "node:crypto";
import * as vscode from "vscode";
import { picturesDir, videosDir } from "../../core/src/chatPanes";
import { Emitter, type Event } from "../../core/src/events";
import type { HostServices } from "../../core/src/host";
import type { ChatPage, ChatPlace, ChatWhere, PaneSurface, PaneSurfaces } from "../../core/src/ports";
import { type Settings, settingsOf } from "../../core/src/settings";
import { type PageKept, type PaneHostMessage, type PaneMessage, pageKeptOf } from "../../core/src/shared/pane";
import { CHAT_OPEN, CHAT_TO_SIDE, CHAT_TO_TAB, CHAT_VIEW, CHAT_VIEW_CONTEXT, CHAT_VIEW_HAS_CHAT, CHAT_VIEW_NEW, sideBarSupported, ViewSurface } from "./chatSurface";
import { NewChatPage, showNotHere } from "./newChatPage";
import { PageDialogs } from "./pageDialogs";

// Where the core's chats show: an editor tab each, or the side bar's view
export class ChatSurfaces implements PaneSurfaces {
  // ---------------------------------------------------------------- Talpy Chat in the side bar
  //
  // talpyDen.chatPlace "sideBar" (the default): a chat opens in Talpy Chat's view in the secondary side
  // bar, beside Claude Code's and Copilot's chats, where no file opens over it, instead of an editor tab
  // ("tab"): one chat at a time, the next one opened takes its place (chatSurface.ts: the view as the
  // panel a chat's surface has). That's the default place: the view is there either way (VS Code 1.106 or later), and a
  // chat goes to the other place, and back (a chat's menu: Open In ▸ Side Bar, Editor Tab; the view's title bar: Open
  // in Editor Tab; a tab's: Move to Side Bar): its surface moves (move), the same one, so the core's pane, its read and
  // its queue stay as they are, or one not open opens there (open's where).

  private sideView: vscode.WebviewView | undefined; // the view, once VS Code made it
  private side: ChatSurface | undefined; // the chat it shows
  private newChat: NewChatPage | undefined; // (none: New Chat, its content then)
  private held = false; // (the window has no session: hold)
  private readonly tabs = new Set<ChatSurface>(); // (the chats in tabs of their own)
  private sideNext: (() => void) | undefined; // (what opens once the view is made)
  private placing = false; // (a chat takes the view's place: no empty view in between)
  // (the tabs VS Code made for a chat, by its "<host>|<chat id>", for its Talpy Chat to take: chatEditor.ts)
  private readonly adopted = new Map<string, vscode.WebviewPanel>();
  private readonly settings: Settings; // (this window's)
  private readonly placeChanged = new Emitter<void>();
  // (whether openLater would wait, or where a chat opens, may have changed: the view made, shown, hidden or gone,
  // talpyDen.chatPlace changed)
  readonly onDidChangePlace: Event<void> = this.placeChanged.event;

  // ask: New Chat asked of the core for the view with no chat in it (session.ts newChatInView)
  constructor(private extensionUri: vscode.Uri, private host: HostServices, private readonly ask: () => void = () => undefined) {
    this.settings = settingsOf(host);
  }

  // (the side bar's view the default place; hasSide: the view's there at all; sideFor: where a chat opened now, asked
  // where, goes: the view, or a tab)
  private inSideBar(): boolean {
    return this.settings.chatPlace() === "sideBar" && this.hasSide();
  }
  private hasSide(): boolean {
    return sideBarSupported();
  }
  private sideFor(where: ChatWhere | undefined): boolean {
    return where === "sideBar" ? this.hasSide() : where !== "tab" && this.inSideBar();
  }

  // The view's provider, the context keys it and its title bar show by (package.json: their "when"), and the title bars'
  // New Chat (the view's chat closed), Open in Editor Tab (the view's chat to a tab) and Move to Side Bar (the tab in front to the view), and Open Talpy Chat
  sideBar(): vscode.Disposable {
    const context = () => void vscode.commands.executeCommand("setContext", CHAT_VIEW_CONTEXT, this.hasSide());
    context();
    this.setSide(undefined, true);
    const made = [
      vscode.window.registerWebviewViewProvider(CHAT_VIEW, {
        resolveWebviewView: (view) => {
          this.sideView = view;
          // (shown or hidden: a chat that opens in it now starts so)
          const watching = view.onDidChangeVisibility(() => {
            if (this.sideView === view) this.placeChanged.fire(undefined);
          });
          view.onDidDispose(() => {
            watching.dispose();
            if (this.sideView === view) this.sideView = undefined;
            this.dropNewChat(view);
            this.side?.dispose();
            this.placeChanged.fire(undefined);
          });
          this.placeChanged.fire(undefined); // (before what waited for it goes on)
          const next = this.sideNext;
          this.sideNext = undefined;
          next?.();
          if (!this.side) this.showEmpty(view); // (nothing to show in it yet, or what opened has a tab already)
        },
      }, { webviewOptions: { retainContextWhenHidden: true } }),
      vscode.workspace.onDidChangeConfiguration((e) => {
        if (!e.affectsConfiguration("talpyDen.chatPlace")) return;
        this.placeChanged.fire(undefined); // (the next chat opens in the other place; the view and its chat stay)
      }),
      vscode.commands.registerCommand(CHAT_OPEN, () => vscode.commands.executeCommand(`${CHAT_VIEW}.focus`)),
      vscode.commands.registerCommand(CHAT_TO_TAB, () => {
        if (this.side) this.move(this.side, "tab");
      }),
      vscode.commands.registerCommand(CHAT_VIEW_NEW, () => this.closeSide()),
      vscode.commands.registerCommand(CHAT_TO_SIDE, () => {
        const tab = this.tabInFront();
        if (tab) this.move(tab, "sideBar");
      }),
    ];
    return { dispose: () => made.forEach((d) => d.dispose()) };
  }

  // The view with no chat in it: New Chat (newChatPage.ts), its page as New Chat's place while it's in sight, and whether
  // the window has no session now (nothing is asked for till it has one)
  private showEmpty(view: vscode.WebviewView): void {
    if (process.platform === "win32") return showNotHere(view);
    if (this.newChat?.view === view) return;
    this.newChat = new NewChatPage(view, this.extensionUri, this.ask);
    this.newChat.hold(this.held);
  }
  private dropNewChat(view: vscode.WebviewView): void {
    if (this.newChat?.view !== view) return;
    this.newChat.close();
    this.newChat = undefined;
  }
  get newChatView(): PageDialogs | undefined {
    return this.newChat?.target;
  }
  hold(on: boolean): void {
    this.held = on;
    this.newChat?.hold(on);
  }

  // New Chat in the view's title bar, Close Chat in its chat's ⋯: its chat closes, as when another opens there (it isn't
  // stopped, and a message it held still goes), and New Chat, in its place, has the keyboard
  private closeSide(): void {
    if (!this.side) return;
    this.side.dispose();
    this.sideView?.show(false);
  }

  // The view's chat (none: its empty view), and the context key its title bar's New Chat and Open in Editor Tab show by
  private setSide(surface: ChatSurface | undefined, tell = false): void {
    if (surface === this.side && !tell) return;
    const had = !!this.side;
    this.side = surface;
    if (tell || had !== !!surface) void vscode.commands.executeCommand("setContext", CHAT_VIEW_HAS_CHAT, !!surface);
  }

  // Whether openLater would wait now: the side bar its place, the view not made yet (read, nothing made)
  get opensLater(): boolean {
    return this.inSideBar() && !this.sideView;
  }

  // Where a chat opened now shows: the side bar's view, as it is (a chat opened in it while the side bar is hidden
  // starts hidden, open() shows it), once VS Code has made it; else a tab of its own
  get place(): ChatPlace {
    return { sideBar: this.inSideBar(), sideShown: !!this.sideView?.visible, sideMade: !!this.sideView, ...(this.hasSide() ? { sideCan: true } : {}) };
  }

  // With the side bar its place and the view not made yet, VS Code makes the view first (its focus
  // command) and run goes once it has: true, not now. Else false
  openLater(run: () => void, where?: ChatWhere): boolean {
    if (!this.sideFor(where) || this.sideView) return false;
    this.sideNext = run;
    void vscode.commands.executeCommand(`${CHAT_VIEW}.focus`);
    return true;
  }

  // A chat's page: the side bar's view as its panel, with the side bar its place or asked (where) (the chat that was
  // there closes: a message it held still goes); else, or with a tab asked, a tab of its own (dropped: the one VS Code
  // made for it where it was put, as that tab names the chat, maybe by an id it had before)
  open(key: string, title: string, page: ChatPage, where?: ChatWhere, dropped?: string): PaneSurface {
    const view = this.sideFor(where) ? this.sideView : undefined;
    const surface = new ChatSurface(key, view ? this.viewPanel(view) : this.tabPanel(title, dropped ?? key), page, this.extensionUri, this.host,
                                    () => !!this.side?.active, (s, to, d) => this.move(s, to, d), () => this.closeSide());
    surface.title = title; // (the view's too: the chat's name after its own)
    if (view) this.setSide(surface);
    else this.inTab(surface);
    return surface;
  }

  // Open in Editor Tab, Move to Side Bar (the title bars' buttons; a chat's menu, through the core: PaneSurface.moveTo):
  // the chat's surface to the other place, the same surface (one pane in the core: one read of its conversation, one
  // queue of what you send), its page loaded there again where it was (what it last said of its box, its tab and its
  // place in the conversation: ChatSurface.kept), the place it was in let go: the view to New Chat, the tab closed.
  // The side bar's chat, if another, closes as when a chat opens there. There already, or no side bar here: brought to
  // the front. The view not made yet: VS Code makes it first, as for a chat that opens there. droppedKey: as open's
  private move(surface: ChatSurface, where: ChatWhere, droppedKey?: string): void {
    if (surface.closed) return;
    if (where === "tab") {
      // (a tab VS Code made for it, where it was dropped: it moves there, from the side bar or from its tab)
      const key = droppedKey ?? surface.key;
      const dropped = this.adopted.get(key);
      if (surface !== this.side && !dropped) return surface.reveal();
      const was = surface.panelNow;
      const fromSide = surface === this.side;
      if (fromSide) this.setSide(undefined);
      surface.moveInto(this.tabPanel(surface.title, key));
      if (fromSide) this.inTab(surface);
      was.dispose(); // (the view let go: New Chat; or the tab it was in, closed)
      return;
    }
    if (surface === this.side || !this.hasSide()) return surface.reveal();
    const view = this.sideView;
    if (!view) {
      this.sideNext = () => this.move(surface, "sideBar");
      void vscode.commands.executeCommand(`${CHAT_VIEW}.focus`);
      return;
    }
    const was = surface.panelNow;
    this.tabs.delete(surface);
    surface.moveInto(this.viewPanel(view));
    this.setSide(surface);
    was.dispose(); // (its tab closes: the surface listens to it no more)
  }

  // The tab Move to Side Bar moves: the chat tab in front (with the focus), else the one shown in the editor group in
  // front, else the one chat tab shown (a title bar's button is the tab its group shows)
  private tabInFront(): ChatSurface | undefined {
    const shown = [...this.tabs].filter((s) => !s.closed && s.visible);
    const column = vscode.window.tabGroups?.activeTabGroup?.viewColumn;
    return shown.find((s) => s.panelNow.active) ?? shown.find((s) => column !== undefined && s.panelNow.viewColumn === column)
      ?? (shown.length === 1 ? shown[0] : undefined);
  }

  // Each chat's page as a dialog's place (pageDialogs.ts)
  get dialogPages(): readonly PageDialogs[] {
    return [...this.tabs, ...(this.side ? [this.side] : [])].map((s) => s.dialogs);
  }

  // The side bar's view for a chat: the one it showed closes (a message it held still goes) without the empty view in
  // between, the view shown. Let go (its chat closed, or moved to a tab), New Chat, while no other took it
  private viewPanel(view: vscode.WebviewView): ViewSurface {
    this.placing = true;
    try {
      this.side?.dispose();
    } finally {
      this.placing = false;
    }
    this.dropNewChat(view);
    view.show(false);
    const panel = new ViewSurface(view, chatWebviewOptions(this.extensionUri, this.host.environment.variables));
    panel.onDidDispose(() => {
      if (this.placing) return; // (another chat takes its place now)
      if (this.side?.panelNow === panel) this.setSide(undefined);
      if (!this.side && this.sideView === view) this.showEmpty(view); // (closed with nothing after it)
    });
    return panel;
  }

  // A tab of its own: the one VS Code made for the chat where it was dropped (adopt), else one in the editor group in front
  private tabPanel(title: string, key: string): vscode.WebviewPanel {
    const dropped = this.adopted.get(key);
    if (dropped) {
      this.adopted.delete(key);
      return dropped;
    }
    const panel = vscode.window.createWebviewPanel("talpyDen.chat", title, vscode.ViewColumn.Active, {
      retainContextWhenHidden: true,
      ...chatWebviewOptions(this.extensionUri, this.host.environment.variables),
    });
    panel.iconPath = vscode.Uri.joinPath(this.extensionUri, "media", "talpy-chat.svg"); // (Talpa with a speech bubble, in colour: both themes)
    return panel;
  }

  // A tab VS Code made for a chat (chatEditor.ts: dropped on the editor area, or brought back as the window reloads), for
  // its Talpy Chat to take as it opens in a tab (open, or move: there already, it moves to it); its page may run
  // scripts and load what a tab's may. adopted: whether it's still waiting (not taken: the window closes it)
  adopt(key: string, panel: vscode.WebviewPanel): void {
    panel.webview.options = chatWebviewOptions(this.extensionUri, this.host.environment.variables);
    panel.iconPath = vscode.Uri.joinPath(this.extensionUri, "media", "talpy-chat.svg");
    this.adopted.set(key, panel);
    panel.onDidDispose(() => {
      if (this.adopted.get(key) === panel) this.adopted.delete(key);
    });
  }
  adoptedWaits(key: string, panel: vscode.WebviewPanel): boolean {
    if (this.adopted.get(key) !== panel) return false;
    this.adopted.delete(key);
    return true;
  }

  // (a chat in a tab: Move to Side Bar finds it, till it closes)
  private inTab(surface: ChatSurface): void {
    this.tabs.add(surface);
    surface.onDidDispose(() => this.tabs.delete(surface));
  }
}

// What the side bar's view lets a chat's page do, as a tab does (ChatSurfaces.open): run its script,
// load the extension's files, the pictures in your messages and a video you unfold (Talpy Den's folders of
// them, as the window's environment places them)
function chatWebviewOptions(uri: vscode.Uri, env: Readonly<NodeJS.ProcessEnv>): vscode.WebviewOptions {
  return { enableScripts: true, localResourceRoots: [vscode.Uri.joinPath(uri, "dist"), vscode.Uri.file(picturesDir(env)), vscode.Uri.file(videosDir(env))] };
}

// A chat's page in its panel (an editor tab, or the side bar's view as one), as the core's ChatPanes uses it.
// Four things the page says are VS Code's alone, done here once (whoever listens) and not passed on: "paste", "keep"
// (where the page is: kept for the page a move loads), "closeChat" (the side bar's), and its answers to a dialog it draws
// (dialogs). onDidReceive
// passes on the rest, until it closes: "focus" too, which also tells the side bar's view whether its keys are this
// chat's (VS Code doesn't say which view has the focus). A move (moveInto) puts its page in another panel: the surface
// stays, its listeners with it
class ChatSurface implements PaneSurface {
  private panel!: vscode.WebviewPanel;
  private bound: vscode.Disposable[] = []; // (what it listens to its panel with)
  private kept: PageKept | undefined; // (where its page last said it was)
  private ended = false;
  private readonly received = new Emitter<PaneMessage>();
  private readonly viewChanged = new Emitter<void>();
  private readonly gone = new Emitter<void>();
  readonly onDidReceive: Event<PaneMessage> = this.received.event;
  // (focus moving between editors too: the core goes by visible)
  readonly onDidChangeView: Event<void> = this.viewChanged.event;
  readonly onDidDispose: Event<void> = this.gone.event;
  readonly dialogs = new PageDialogs("chat", {
    tab: () => !this.inSideBar, visible: () => this.visible, show: () => this.reveal(),
    send: (m) => void this.panel.webview.postMessage(m),
  });

  // key: its chat's "<host>|<chat id>" as it opened (a tab VS Code made for it: ChatSurfaces.adopt); page: what its page
  // starts with (loaded again on a move); sideFocused: the side bar's chat has the focus, so a tab's keys aren't its own
  // though it's the editor in front; mover: its surfaces' move (moveTo); closeSide: the side bar's chat closed (Close Chat)
  constructor(readonly key: string, panel: vscode.WebviewPanel, private page: ChatPage, private extensionUri: vscode.Uri,
              private host: HostServices,
              private sideFocused: () => boolean, private mover: (surface: ChatSurface, where: ChatWhere, dropped?: string) => void,
              private closeSide: () => void) {
    this.bind(panel);
    this.load();
  }

  // Its page in another panel: loaded there where it was (kept), the panel it was in no more listened to (its owner lets
  // it go), the core told how it shows now
  moveInto(panel: vscode.WebviewPanel): void {
    const title = this.title;
    for (const d of this.bound.splice(0)) d.dispose();
    this.dialogs.moved(); // (what it drew stays behind)
    this.bind(panel);
    this.title = title;
    this.load();
    this.viewChanged.fire(undefined);
  }

  get panelNow(): vscode.WebviewPanel {
    return this.panel;
  }
  get closed(): boolean {
    return this.ended;
  }

  // (what a panel it has left still says is nobody's: its listeners are let go, and a late one changes nothing)
  private bind(panel: vscode.WebviewPanel): void {
    this.panel = panel;
    this.bound = [
      panel.webview.onDidReceiveMessage((m: unknown) => {
        if (this.panel === panel) this.receive(m);
      }),
      panel.onDidChangeViewState(() => {
        if (this.panel === panel) this.viewChanged.fire(undefined);
      }),
      panel.onDidDispose(() => {
        if (this.panel === panel) this.end();
      }),
    ];
  }

  private load(): void {
    // (its chat's key, and this loading: the page takes the place its webview's state kept only when it's this chat's,
    // and before kept only when it's this same page loaded anew, webview/util/keptPlace.ts; inView: it's in the side bar)
    const page = { ...this.page, chat: this.key, load: crypto.randomUUID(), ...(this.kept ? { kept: this.kept } : {}), ...(this.inSideBar ? { inView: true } : {}) };
    this.panel.webview.html = chatHtml(this.panel.webview, this.extensionUri, page, this.host.environment.variables);
  }

  // (closed: by you, by VS Code, or dispose(); said once)
  private end(): void {
    if (this.ended) return;
    this.ended = true;
    for (const d of this.bound.splice(0)) d.dispose();
    this.dialogs.close();
    this.gone.fire(undefined);
    for (const e of [this.received, this.viewChanged, this.gone]) e.dispose();
  }

  post(message: PaneHostMessage): void {
    if (!this.ended) void this.panel.webview.postMessage(message);
  }
  reveal(): void {
    if (!this.ended) this.panel.reveal();
  }
  moveTo(where: ChatWhere, dropped?: string): void {
    this.mover(this, where, dropped);
  }
  get visible(): boolean {
    return !this.ended && this.panel.visible;
  }
  get inSideBar(): boolean {
    return !this.ended && this.panel instanceof ViewSurface;
  }
  get active(): boolean {
    if (this.ended) return false;
    return this.panel instanceof ViewSurface ? this.panel.active : this.panel.active && !this.sideFocused();
  }
  get title(): string {
    return this.panel.title;
  }
  set title(text: string) {
    if (!this.ended) this.panel.title = text;
  }
  resourceUri(path: string): string {
    return this.panel.webview.asWebviewUri(vscode.Uri.file(path)).toString();
  }

  private receive(m: unknown): void {
    if (this.dialogs.take(m)) return;
    const type = m && typeof m === "object" ? (m as { type?: unknown }).type : undefined;
    if (type === "focus" && this.panel instanceof ViewSurface) this.panel.focus((m as { on?: unknown }).on === true);
    if (type === "paste") {
      // (the right-click menu's Paste in the reply box: what Ctrl+V runs there, so a picture on the
      // clipboard comes in as a pasted one)
      Promise.resolve(vscode.commands.executeCommand("editor.action.clipboardPasteAction"))
        .catch((e) => this.host.log.warn(`Talpy Chat's request failed: ${e instanceof Error ? e.message : String(e)}`));
    } else if (type === "closeChat") {
      if (this.inSideBar) this.closeSide();
    } else if (type === "keep") {
      this.kept = pageKeptOf((m as { place?: unknown }).place) ?? this.kept;
    } else this.received.fire(m as PaneMessage);
  }

  dispose(): void {
    if (!this.ended) this.panel.dispose();
  }
}

// Where a video a chat made plays from: VS Code's own address of Talpy Den's folder of them (chatWebviewOptions), which
// its service worker answers. Not all that cspSource allows, any name below vscode-cdn.net, which is the web's: a player
// loads the addresses a video names (a list of them, HLS). (The first part of its host, "file+", as *: a policy takes no +)
function videoSource(webview: vscode.Webview, env: Readonly<NodeJS.ProcessEnv>): string {
  return webview.asWebviewUri(vscode.Uri.file(videosDir(env))).toString().replace(/^(https:\/\/)[^./]+(?=\.)/, "$1*") + "/";
}

// A chat's page: its script and style from the extension's dist/, what it starts with (page, as
// window.CLAUDE_CHAT), nothing loaded from anywhere else
function chatHtml(webview: vscode.Webview, root: vscode.Uri, page: ChatPage & { chat: string; load: string; inView?: boolean },
                  env: Readonly<NodeJS.ProcessEnv>): string {
  const nonce = crypto.randomBytes(16).toString("base64");
  const asset = (...p: string[]) => webview.asWebviewUri(vscode.Uri.joinPath(root, ...p)).toString();
  const config = JSON.stringify(page);
  const csp = [
    "default-src 'none'",
    "base-uri 'none'",
    "form-action 'none'",
    `img-src ${webview.cspSource} data:`,
    `media-src ${videoSource(webview, env)}`,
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
<title>Talpy Chat</title>
</head>
<body class="chat-page">
<script nonce="${nonce}">window.CLAUDE_CHAT = ${config.replace(/</g, "\\u003c")};</script>
<script nonce="${nonce}" src="${asset("dist", "chat.js")}"></script>
</body>
</html>`;
}
