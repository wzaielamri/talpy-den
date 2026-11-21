// Talpy Den for VS Code. Runs on this computer only ("extensionKind":
// ["ui"]), also in Remote-SSH windows: it reads this computer's Claude Code
// files and reaches SSH hosts with this computer's ssh, so one view shows them
// all, whichever machine the window is connected to.

import * as path from "node:path";
import * as vscode from "vscode";
import { Accounts } from "../../core/src/accounts";
import { AccountSwitch } from "../../core/src/accountSwitch";
import { Actions } from "../../core/src/actions";
import { Backend } from "../../core/src/agents/claudeCode/backend";
import { openChangesLink } from "./changes";
import { CHAT_KEYS, ChatSurfaces } from "./chatPane";
import { ChatPanes } from "../../core/src/chatPanes";
import { dictationModels } from "../../core/src/dictation";
import { answerPermissionsHere, liveModeHere } from "../../core/src/relay";
import { cacheDir, settingsOf } from "../../core/src/settings";
import { VsCodeEditor } from "./vscodeEditor";
import { VsCodeHost } from "./vscodeHost";
import { agentRunsRoot, markdownLinkFile } from "../../core/src/agentRun";
import { initDocs } from "./doc";
import { Dashboard } from "../../core/src/dashboard";
import { carryOverSettings, settingNames } from "./legacySettings";
import { noLinks, Notifier } from "../../core/src/notify";
import { findJobRef, OpenWatch } from "../../core/src/openRequests";
import { PlanReview, planFileOf } from "./planReview";
import { allGroups, countStates, duration, hiddenCount, type HiddenKind } from "../../core/src/shared/model";
import { NEW_CHAT_HERE } from "./chatSurface";
import { StatusBar } from "./statusBar";
import { registerPreview, setUpUsageBars } from "./statusline";
import { terminalLinkOf, Terminals } from "./terminals";
import { ViewHost } from "./view";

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

export function activate(context: vscode.ExtensionContext): void {
  const log = vscode.window.createOutputChannel("Talpy Den", { log: true });
  // (its state: the extension's globalState, for every window)
  const host = new VsCodeHost(log, settingNames(context.extension.packageJSON), context.globalState);
  context.subscriptions.push(host);
  const settings = settingsOf(host); // (this window's)
  void carryOverOldSettings(context, log);
  const backend = new Backend(context.extensionPath, () => settings.python(), host.environment.variables);
  initDocs(context.extensionUri); // (plans, runs and memories open in Talpy Den's own tab)
  // Notifications open chats through the actions, which need the dashboard
  let actions: Actions | undefined;
  const notifier = new Notifier(host, backend, (chat) => void actions?.open(chat));
  // (the plans in projects' own plans folders the view lists: their files take comments and feedback too)
  const projectPlans = (): Set<string> => {
    const groups = dash.state().status?.groups ?? [];
    return new Set([...groups.flatMap((g) => [...(g.plans ?? []), ...(g.starredPlans ?? [])]), ...(dash.projectsRead()?.projects ?? []).flatMap((p) => p.plans)]
      .filter((p) => p.inProject).map((p) => p.path));
  };
  const review = new PlanReview(() => settings.extraConfigDirs(), projectPlans); // (your comments on plans: plan feedback sends them)
  // VS Code's own UI as the core asks for it: the dashboard and the actions (Claude Code's panel, the doc tab,
  // the changes view, the plan review's comments)
  const editor = new VsCodeEditor(host, review);
  const dash = new Dashboard(host, editor, backend, notifier);
  const terminals = new Terminals((sshHost, since) => dash.hostCheckedSince(sshHost, since), (sshHost, command) => backend.attachLine(sshHost, command));
  const statusBar = new StatusBar(host); // (Talpy Den's one status bar item; the account it names comes from account)
  // (Add Account… and Claude Accounts… open the accounts, made below with this switch: found when clicked)
  const account: AccountSwitch = new AccountSwitch(host, editor, dash, { add: () => accounts.add(), manage: () => accounts.manage() }, backend);
  const answerOldest = async (decision: "allow" | "deny"): Promise<void> => {
    const r = await backend.pane(["--oldest", decision], 20000);
    const message = String(r.message ?? "");
    if (r.ok) void vscode.window.setStatusBarMessage(`$(check) ${message}`, 5000);
    else void vscode.window.showInformationMessage(noLinks(`Talpy Den: ${message || "Couldn't answer"}`));
    dash.refreshAll();
  };
  actions = new Actions(host, terminals, editor, backend, dash, account);
  const accounts = new Accounts(host, backend, dash, terminals, account);
  const view = new ViewHost(context.extensionUri, host, dash, actions, context.globalState);
  // The Monday recap: once a week, the last 7 days in a few words; Open the
  // Recap shows the view on its Recap tab (week.py marks the week: the widget
  // and other windows don't show it again)
  const mondayRecap = async (): Promise<void> => {
    if (!notifier.isLeader() || !vscode.workspace.getConfiguration("talpyDen").get<boolean>("mondayRecap", true)) return;
    // (with the SSH hosts the Recap counts, so its numbers match the Recap it opens)
    const r = await backend.mondayRecap([...dash.answeringHosts().flatMap((h) => ["--host", h]), ...settings.configDirArgs()]);
    if (!r?.ok || !r.due) return;
    const n = (k: number, one: string) => `${k} ${one}${k === 1 ? "" : "s"}`;
    const parts = [`Claude worked ${duration(r.workedMs)} over ${n(r.chats, "chat")}; you, ${duration(r.youMs)} and ${n(r.prompts, "prompt")}.`];
    if (r.project) parts.push(`Most of it in ${r.project}.`);
    if (r.workedBefore > 0) {
      const change = Math.round(((r.workedMs - r.workedBefore) / r.workedBefore) * 100);
      parts.push(change >= 0 ? `${change}% more than the week before.` : `${-change}% less than the week before.`);
    }
    const choice = await vscode.window.showInformationMessage(noLinks(`Your week with Claude: ${parts.join(" ")}`), "Open the Recap");
    if (choice === "Open the Recap") {
      view.showTab("week");
      await vscode.commands.executeCommand("talpyDen.view.focus");
    }
  };
  const mondayTimer = setInterval(() => void mondayRecap(), 30 * 60000);
  const mondayFirst = setTimeout(() => void mondayRecap(), 60000);
  context.subscriptions.push({ dispose: () => (clearInterval(mondayTimer), clearTimeout(mondayFirst)) });
  const a = actions;
  const hiddenShown = new Map<HiddenKind, number>(); // (what the context keys say)
  let needsYouShown = false;
  // (Send Feedback's button: plans in ~/.claude*, in talpyDen.extraConfigDirs' folders and in the projects' plans folders listed)
  let planFoldersSet: string | null = null;   // (what the context key says: set the first time, then on a change)
  const planFolders = () => {
    const folders = [...new Set([...settings.extraConfigDirs().map((d) => path.join(d, "plans")), ...[...projectPlans()].map((f) => path.dirname(f))])];
    if (folders.join("\n") === planFoldersSet) return;
    planFoldersSet = folders.join("\n");
    void vscode.commands.executeCommand("setContext", "talpyDen.planFolders", folders);
  };
  planFolders();
  context.subscriptions.push(vscode.workspace.onDidChangeConfiguration((e) => e.affectsConfiguration("talpyDen.extraConfigDirs") && planFolders()));
  context.subscriptions.push(dash.onState(() => planFolders()));
  // each chat's tab: its conversation, a reply box, what it asks, its review (the side questions panel's pick
  // and whether it's open kept in the host's state)
  const surfaces = new ChatSurfaces(context.extensionUri, host, dash);
  const panes = new ChatPanes(host, backend, dash, surfaces, actions, terminals, editor);
  context.subscriptions.push(surfaces.sideBar()); // (Talpy Chat's view in the secondary side bar: talpyDen.chatPlace)
  view.panes = panes;
  notifier.panes = panes;
  // Another program asked that a chat be brought up (jump.py --job: Talpy Den Display's tap) and no Plasma widget
  // took it: what a click on its row does here (the view's "open"), in the window that speaks for all, and only
  // for a chat this window lists (else it's left for jump.py) (openRequests.ts)
  const jobChat = (jobId: string) => {
    const state = dash.state();
    return state.demo || !actions || actions.demoOnly() ? null : findJobRef(state.status, state.hosts, jobId);
  };
  const openWatch = new OpenWatch((jobId) => jobChat(jobId) !== null, (jobId) => {
    const chat = jobChat(jobId);
    if (!chat || !actions) return;
    if (settings.clickOpensPane()) panes.open(chat, "chat");
    else void actions.open(chat);
  }, () => notifier.isLeader(), host.environment.variables);
  openWatch.start();
  context.subscriptions.push(openWatch);
  actions.panes = panes;
  panes.openPermissions = async () => {
    view.showTab("perms");
    await vscode.commands.executeCommand("talpyDen.view.focus");
  };

  // Send Feedback to Claude, for a plan's file (the editor's, or the active one)
  const sendFeedback = (uri?: vscode.Uri) => {
    const target = uri instanceof vscode.Uri ? uri : vscode.window.activeTextEditor?.document.uri;
    const file = target ? planFileOf(target, settings.extraConfigDirs(), projectPlans()) : null;
    if (!file) return void vscode.window.showInformationMessage("Talpy Den: open a plan's file first (✎ next to a plan).");
    const state = dash.state();
    const groups = state.status?.groups ?? [];
    // (the status lists the starred plans; the Projects tab, as last read, every one)
    const listed = [...groups.flatMap((g) => [...(g.plans ?? []), ...(g.starredPlans ?? [])]), ...(dash.projectsRead()?.projects ?? []).flatMap((p) => p.plans)]
      .find((p) => p.path === file.file);
    const row = groups.flatMap((g) => g.sessions).find((s) => s.plan?.path === file.file);
    void a.sendPlanFeedback(
      listed ?? {
        slug: file.slug,
        path: file.file,
        profileDir: row?.profileDir ?? path.dirname(path.dirname(file.file)),
        chatId: row ? row.chatId : null,
        title: row?.plan?.title,
      },
    );
  };

  context.subscriptions.push(
    log,
    terminals,
    notifier,
    dash,
    view,
    statusBar,
    registerPreview(),
    vscode.window.registerWebviewViewProvider(ViewHost.viewId, view, { webviewOptions: { retainContextWhenHidden: true } }),
    dash.onState((state) => {
      statusBar.update(state, account.update(state));
      const waiting = countStates(allGroups(state.status, state.hosts)).waiting;
      view.setBadge(waiting, dash.unseenCount());
      // (Go to the Chat That Needs You shows in the view's ⋯ menu only while one does)
      if ((waiting > 0) !== needsYouShown) {
        needsYouShown = waiting > 0;
        void vscode.commands.executeCommand("setContext", "talpyDen.needsYou", needsYouShown);
      }
      // (Show Hidden … Again shows only when something of that kind is hidden here or on a host shown)
      for (const kind of ["chats", "plans", "memories", "projects"] as HiddenKind[]) {
        const n = hiddenCount(state.status, kind) + state.hosts.reduce((sum, h) => sum + hiddenCount(h.result, kind), 0);
        if (n !== hiddenShown.get(kind)) void vscode.commands.executeCommand("setContext", `talpyDen.hidden.${kind}`, n > 0);
        hiddenShown.set(kind, n);
      }
    }),
    dash.onUnseen(() => {
      const state = dash.state();
      view.setBadge(countStates(allGroups(state.status, state.hosts)).waiting, dash.unseenCount());
    }),
    review,
    vscode.commands.registerCommand("talpyDen.planComment.add", (reply: vscode.CommentReply) => review.add(reply)),
    vscode.commands.registerCommand("talpyDen.planComment.delete", (thread: vscode.CommentThread) => review.remove(thread)),
    vscode.commands.registerCommand("talpyDen.sendPlanFeedback", sendFeedback),
    vscode.commands.registerCommand("talpyDen.switchAccount", () => account.switch()),
    vscode.commands.registerCommand("talpyDen.accounts", () => accounts.manage()),
    vscode.commands.registerCommand("talpyDen.addAccount", () => accounts.add()),
    vscode.commands.registerCommand("talpyDen.nextChat", () => a.nextChat()),
    vscode.commands.registerCommand("talpyDen.talpyChatNeedsYou", () => a.nextChat(true)),
    // Talpy Chat's keys (keys.mjs): each a command, bound only while a chat tab has the focus;
    // the tab in front does it (Esc and ? are the page's own: Stop and the list have no key here)
    ...Object.entries(CHAT_KEYS).map(([command, key]) => vscode.commands.registerCommand(command, () => void panes.key(key))),
    // Keyboard answers: the chat that has waited longest for a permission (a
    // plan: approve it, or keep planning), through the hook (pane.py --oldest)
    vscode.commands.registerCommand("talpyDen.allowOldest", () => answerOldest("allow")),
    vscode.commands.registerCommand("talpyDen.denyOldest", () => answerOldest("deny")),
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
        if (await terminals.showLinked(link, dash.currentHost)) return;
        log.warn(`No terminal of this window runs that chat: ${uri.toString()}`);
        void vscode.window.showWarningMessage("Talpy Den: this window has no terminal running that chat.");
      },
    }),
    vscode.commands.registerCommand("talpyDen.refresh", () => view.refresh()),
    vscode.commands.registerCommand("talpyDen.forgetRecapHistory", () => dash.forgetRecapHistory()),
    vscode.commands.registerCommand("talpyDen.oldChats", () => dash.showOldChats()),
    vscode.commands.registerCommand("talpyDen.pickHosts", () => a.pickHosts()),
    vscode.commands.registerCommand("talpyDen.openInEditor", () => view.openInEditor()),
    vscode.commands.registerCommand("talpyDen.newChat", () => a.newChat()),
    // (the empty Talpy Chat view's "New chat in <folder>": a folder this window has open, by its URI)
    vscode.commands.registerCommand(NEW_CHAT_HERE, (uri?: unknown) => a.newChatHere(typeof uri === "string" ? uri : undefined)),
    vscode.commands.registerCommand("talpyDen.findChat", () => a.findChat()),
    vscode.commands.registerCommand("talpyDen.showRemoved", () => a.showHidden("chats")),
    vscode.commands.registerCommand("talpyDen.showHiddenPlans", () => a.showHidden("plans")),
    vscode.commands.registerCommand("talpyDen.showHiddenMemories", () => a.showHidden("memories")),
    vscode.commands.registerCommand("talpyDen.showHiddenProjects", () => a.showHidden("projects")),
    vscode.commands.registerCommand("talpyDen.setupUsageBars", () => setUpUsageBars(context.extensionUri, settings)),
    vscode.commands.registerCommand("talpyDen.removeUsageBars", () => setUpUsageBars(context.extensionUri, settings, true)),
    // a game with the big Talpy, by name (the view's … menu: one entry a game);
    // the old id (before there were two) still starts either, so a keybinding
    // to it goes on working (not in the menus)
    ...([["talpyDen.runWithTalpy", "run"], ["talpyDen.digWithTalpy", "dig"], ["talpyDen.playPeekaboo", "peekaboo"],
      ["talpyDen.playWithTalpy", undefined]] as const).map(
      ([id, game]) =>
        vscode.commands.registerCommand(id, async () => {
          view.showTab("chats");
          await vscode.commands.executeCommand("talpyDen.view.focus");
          view.playWithTalpy(game);
        }),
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
    vscode.commands.registerCommand("talpyDen.toggleDemo", () => {
      const on = dash.toggleDemo();
      void vscode.window.showInformationMessage(on ? "Talpy Den shows made-up demo chats now." : "Talpy Den shows your chats again.");
    }),
    vscode.commands.registerCommand("talpyDen.showLog", () => log.show()),
    vscode.commands.registerCommand("talpyDen.answerPermissions", () => answerPermissionsHere(host, backend, dash)),
    vscode.commands.registerCommand("talpyDen.liveMode", () => liveModeHere(host, backend, dash)),
    vscode.commands.registerCommand("talpyDen.dictationModels", () => dictationModels(host, backend)),
    // (the replies hidden with a chip's Don't suggest this: suggested again)
    vscode.commands.registerCommand("talpyDen.suggestHiddenReplies", async () => {
      const r = await backend.pane(["--hide-reply", "-", "--off"], 20000);
      void vscode.window.showInformationMessage(noLinks(r.ok ? "Talpy Den: the replies you hid are suggested again."
                                                             : `Talpy Den: ${String(r.message ?? "That didn't work")}`));
    }),
    panes,
  );
  statusBar.update(dash.state(), account.update(dash.state()));
  void dash.start();
}

export function deactivate(): void {
  // everything is in context.subscriptions
}
