// Talpy Den for VS Code. Runs on this computer only ("extensionKind":
// ["ui"]), also in Remote-SSH windows: it reads this computer's Claude Code
// files and reaches SSH hosts with this computer's ssh, so one view shows them
// all, whichever machine the window is connected to.
//
// Here: VS Code's own parts (the window's host, its ports, the commands, the
// links the widgets hand over); everything else is the window's session, the
// core's (core/src/session.ts), which every command reaches through run. That
// session is Talpy Den's core's, a process of its own, when its socket is there,
// else this window's own, run here as release 1 did (core/src/client/coreClient.ts
// keepSession): the parts register at once, and what comes before the session
// waits for it.

import * as path from "node:path";
import * as vscode from "vscode";
import { agentRunsRoot, markdownLinkFile } from "../../core/src/agentRun";
import { WorkerPool } from "../../core/src/agents/claudeCode/worker";
import { type KeptSession, keepSession } from "../../core/src/client/coreClient";
import { noLinks } from "../../core/src/notify";
import { BUILD } from "../../core/src/protocol/version";
import { startSession } from "../../core/src/session";
import { cacheDir, settingsOf } from "../../core/src/settings";
import { CHAT_KEYS } from "../../core/src/shared/pane";
import { openChangesLink } from "./changes";
import { ChatSurfaces } from "./chatPane";
import { NEW_CHAT_HERE } from "./chatSurface";
import { initDocs } from "./doc";
import { carryOverSettings, settingNames } from "./legacySettings";
import { PlanReview, planFileOf } from "./planReview";
import { registerPreview, setUpUsageBars } from "./statuslinePreview";
import { terminalLinkOf, Terminals } from "./terminals";
import { ViewHost } from "./view";
import { VsCodeEditor } from "./vscodeEditor";
import { VsCodeHost } from "./vscodeHost";
import { VsCodeWindow } from "./vscodeWindow";

/** Once: the settings of the first name (claudeStatus.*) become talpyDen.* */
async function carryOverOldSettings(context: vscode.ExtensionContext, log: vscode.LogOutputChannel): Promise<void> {
  const flag = "settingsCarriedOver";
  try {
    if (context.globalState?.get(flag)) return;
    const old = vscode.workspace.getConfiguration("claudeStatus");
    if (typeof old.inspect !== "function") return;
    const copied = await carryOverSettings(old, vscode.workspace.getConfiguration("talpyDen"), settingNames(context.extension.packageJSON), {
      global: vscode.ConfigurationTarget.Global,
      workspace: vscode.ConfigurationTarget.Workspace,
    });
    if (copied > 0) log.info(`Took over ${copied} setting(s) of Claude Status (claudeStatus.*)`);
    await context.globalState.update(flag, true);
  } catch (e) {
    log.warn(`Couldn't take over the old settings: ${(e as Error).message}`);
  }
}

// The window's session (deactivate closes its connection to the core)
let windowSession: KeptSession | undefined;

export function activate(context: vscode.ExtensionContext): void {
  const log = vscode.window.createOutputChannel("Talpy Den", { log: true });
  const settingKeys = settingNames(context.extension.packageJSON);
  // (its state: the extension's globalState, for every window)
  const host = new VsCodeHost(log, settingKeys, context.globalState);
  context.subscriptions.push(host);
  const settings = settingsOf(host); // (this window's)
  void carryOverOldSettings(context, log);
  const codeDir = path.join(context.extensionPath, "vendor", "code"); // (the Python backend: esbuild.mjs copies it there)
  initDocs(context.extensionUri); // (plans, runs and memories open in Talpy Den's own tab)
  // The session's ports, VS Code's: the dashboard's pages (the side bar's view, an editor tab), and what the
  // window shows outside them (its status bar item, the badge, the context keys, the plan files that take
  // comments, Talpy Chat's empty view); VS Code's own UI as the core asks for it (Claude Code's panel, the doc
  // tab, the changes view, the plan review's comments); its terminals; and each chat's tab (its conversation,
  // a reply box, what it asks, its review)
  const viewHost = new ViewHost(context.extensionUri);
  const window = new VsCodeWindow(viewHost);
  const review = new PlanReview(() => settings.extraConfigDirs(), window); // (your comments on plans: plan feedback sends them)
  const editor = new VsCodeEditor(host, review);
  const terminals = new Terminals(host, codeDir);
  const surfaces = new ChatSurfaces(context.extensionUri, host, window);
  context.subscriptions.push(surfaces.sideBar()); // (Talpy Chat's view in the secondary side bar: talpyDen.chatPlace)
  // The window's Python worker for its status checks when it runs the core itself (one Python that stays, not
  // one every 2 s; started at the first check, ended with the window)
  const workers = new WorkerPool({ log: (m) => log.info(m) });
  // The window's session: the core's when its socket is there, else its own (what Open Settings shows: Talpy
  // Den's own). Until it's there, what the dashboard's pages say waits for it
  const ports = { terminals, editor, chats: surfaces, pages: viewHost, window };
  const settingsQuery = `@ext:${context.extension.id}`;
  const session = keepSession({
    env: process.env, build: BUILD, client: "vscode", host, ports, settingKeys, settingsQuery, log: (m) => log.info(m),
    environmentChanged: vscode.window.onDidChangeVisibleTextEditors,
    inProcess: () => startSession(host, ports, { codeDir, settingsQuery, workers }),
    waiting: (on) => viewHost.holdMessages(on),
  });
  windowSession = session;

  // Send Feedback to Claude, for a plan's file (the editor's, or the active one)
  const sendFeedback = (uri?: vscode.Uri) => {
    const target = uri instanceof vscode.Uri ? uri : vscode.window.activeTextEditor?.document.uri;
    const plan = target ? planFileOf(target, settings.extraConfigDirs(), window.planFiles) : null;
    if (!plan) return void vscode.window.showInformationMessage("Talpy Den: open a plan's file first (✎ next to a plan).");
    void session.run({ call: "sendPlanFeedback", file: plan.file, slug: plan.slug });
  };

  context.subscriptions.push(
    log,
    session,
    workers, // (after the session, which runs its checks there)
    terminals,
    viewHost,
    window,
    registerPreview(),
    vscode.window.registerWebviewViewProvider(ViewHost.viewId, viewHost, { webviewOptions: { retainContextWhenHidden: true } }),
    review,
    vscode.commands.registerCommand("talpyDen.planComment.add", (reply: vscode.CommentReply) => review.add(reply)),
    vscode.commands.registerCommand("talpyDen.planComment.delete", (thread: vscode.CommentThread) => review.remove(thread)),
    vscode.commands.registerCommand("talpyDen.sendPlanFeedback", sendFeedback),
    vscode.commands.registerCommand("talpyDen.switchAccount", () => session.run({ call: "switchAccount" })),
    vscode.commands.registerCommand("talpyDen.accounts", () => session.run({ call: "accounts" })),
    vscode.commands.registerCommand("talpyDen.addAccount", () => session.run({ call: "addAccount" })),
    vscode.commands.registerCommand("talpyDen.nextChat", () => session.run({ call: "nextChat" })),
    vscode.commands.registerCommand("talpyDen.talpyChatNeedsYou", () => session.run({ call: "nextChat", needsYou: true })),
    // Talpy Chat's keys (keys.mjs): each a command, bound only while a chat tab has the focus;
    // the tab in front does it (Esc and ? are the page's own: Stop and the list have no key here)
    ...Object.entries(CHAT_KEYS).map(([command, key]) => vscode.commands.registerCommand(command, () => void session.run({ call: "chatKey", key }))),
    // Keyboard answers: the chat that has waited longest for a permission (a
    // plan: approve it, or keep planning), through the hook (pane.py --oldest)
    vscode.commands.registerCommand("talpyDen.allowOldest", () => session.run({ call: "answerOldest", decision: "allow" })),
    vscode.commands.registerCommand("talpyDen.denyOldest", () => session.run({ call: "answerOldest", decision: "deny" })),
    // the Plasma and GNOME widgets hand over what a chat changed (changes.ts)
    // and which terminal a chat runs in (terminals.ts)
    vscode.window.registerUriHandler({
      handleUri: async (uri) => {
        if (uri.path.replace(/\/+$/, "") === "/markdown") {
          // a plan or a subagent's run, in Talpy Den's tab for Markdown (doc.ts)
          const file = markdownLinkFile(uri, undefined, settings.extraConfigDirs(), agentRunsRoot(cacheDir(host.environment.variables)));
          if (!file) {
            log.warn(`Ignored a link that isn't a plan or a run of Talpy Den's: ${uri.toString()}`);
            return;
          }
          const error = await editor.showDoc(file);
          if (error) void vscode.window.showErrorMessage(noLinks(`Talpy Den: couldn't show ${file}: ${error}`));
          return;
        }
        const link = terminalLinkOf(uri);
        if (!link) return openChangesLink(uri, log);
        // (the host the window is on, as it last showed)
        if (await terminals.showLinked(link, window.currentHost)) return;
        log.warn(`No terminal of this window runs that chat: ${uri.toString()}`);
        void vscode.window.showWarningMessage("Talpy Den: this window has no terminal running that chat.");
      },
    }),
    vscode.commands.registerCommand("talpyDen.refresh", () => session.run({ call: "refresh" })),
    vscode.commands.registerCommand("talpyDen.forgetRecapHistory", () => session.run({ call: "forgetRecapHistory" })),
    vscode.commands.registerCommand("talpyDen.oldChats", () => session.run({ call: "oldChats" })),
    vscode.commands.registerCommand("talpyDen.pickHosts", () => session.run({ call: "pickHosts" })),
    vscode.commands.registerCommand("talpyDen.openInEditor", () => viewHost.openInEditor()),
    vscode.commands.registerCommand("talpyDen.newChat", () => session.run({ call: "newChat" })),
    // (the empty Talpy Chat view's "New chat in <folder>": a folder this window has open, by its URI)
    vscode.commands.registerCommand(NEW_CHAT_HERE, (uri?: unknown) => session.run({ call: "newChatHere", uri: typeof uri === "string" ? uri : undefined })),
    vscode.commands.registerCommand("talpyDen.findChat", () => session.run({ call: "findChat" })),
    vscode.commands.registerCommand("talpyDen.showRemoved", () => session.run({ call: "showHidden", kind: "chats" })),
    vscode.commands.registerCommand("talpyDen.showHiddenPlans", () => session.run({ call: "showHidden", kind: "plans" })),
    vscode.commands.registerCommand("talpyDen.showHiddenMemories", () => session.run({ call: "showHidden", kind: "memories" })),
    vscode.commands.registerCommand("talpyDen.showHiddenProjects", () => session.run({ call: "showHidden", kind: "projects" })),
    vscode.commands.registerCommand("talpyDen.setupUsageBars", () => setUpUsageBars(context.extensionUri, host, settings)),
    vscode.commands.registerCommand("talpyDen.removeUsageBars", () => setUpUsageBars(context.extensionUri, host, settings, true)),
    // a game with the big Talpy, by name (the view's … menu: one entry a game);
    // the old id (before there were two) still starts either, so a keybinding
    // to it goes on working (not in the menus)
    ...([["talpyDen.runWithTalpy", "run"], ["talpyDen.digWithTalpy", "dig"], ["talpyDen.playPeekaboo", "peekaboo"],
      ["talpyDen.playWithTalpy", undefined]] as const).map(
      ([id, game]) => vscode.commands.registerCommand(id, () => session.run({ call: "play", game })),
    ),
    // Playful Talpy on or off (the view's … menu shows the one that changes it)
    vscode.commands.registerCommand("talpyDen.playfulOn", () =>
      vscode.workspace.getConfiguration("talpyDen").update("playfulTalpy", true, vscode.ConfigurationTarget.Global)),
    vscode.commands.registerCommand("talpyDen.playfulOff", () =>
      vscode.workspace.getConfiguration("talpyDen").update("playfulTalpy", false, vscode.ConfigurationTarget.Global)),
    vscode.commands.registerCommand("talpyDen.openUsagePage", () =>
      vscode.env.openExternal(vscode.Uri.parse("https://claude.ai/settings/usage")),
    ),
    vscode.commands.registerCommand("talpyDen.openSettings", () =>
      vscode.commands.executeCommand("workbench.action.openSettings", `@ext:${context.extension.id}`),
    ),
    vscode.commands.registerCommand("talpyDen.toggleDemo", () => session.run({ call: "toggleDemo" })),
    vscode.commands.registerCommand("talpyDen.showLog", () => log.show()),
    vscode.commands.registerCommand("talpyDen.answerPermissions", () => session.run({ call: "answerPermissions" })),
    vscode.commands.registerCommand("talpyDen.liveMode", () => session.run({ call: "liveMode" })),
    vscode.commands.registerCommand("talpyDen.dictationModels", () => session.run({ call: "dictationModels" })),
    // (the replies hidden with a chip's Don't suggest this: suggested again)
    vscode.commands.registerCommand("talpyDen.suggestHiddenReplies", () => session.run({ call: "suggestHiddenReplies" })),
  );
}

export function deactivate(): void {
  // (the connection to the core closed first; everything else is in context.subscriptions)
  windowSession?.dispose();
  windowSession = undefined;
}
