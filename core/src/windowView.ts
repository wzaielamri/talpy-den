// What a window shows of Talpy Den outside its pages, worked out from the state, whole each time (WindowView,
// ports.ts); the host renders it (VS Code: vscodeWindow.ts):
// - the status bar item: Talpy, held still in the panel icon's pose for the state (the extension's icon font:
//   a spinner had VS Code redraw its window 60 times a second while a chat worked, about 8% of a core, under
//   other windows too); then the count of chats that need you (with the warning colour) or that work; then, with
//   two or more accounts, the one VS Code's Claude runs on (accountSwitch.ts; the app's: plain claude's), then the
//   5-hour usage: of that account, when it has numbers. Its hover links to changing the default account;
// - the Activity Bar badge: chats that need you, else chats that finished since you last looked (the app's tray icon
//   shows it too, and blinks while a chat that began to need you hasn't been seen);
// - the context keys the menus show by, the plans folders Send Feedback's button shows in, the plan files that
//   take comments;
// - Talpy Chat's view with no chat in it.

import * as path from "node:path";
import type { AccountShown } from "./accountSwitch";
import { windowFolders } from "./actions";
import type { WindowFolder } from "./host";
import type { StatusBarView, TrayChat, WindowView } from "./ports";
import type { Settings } from "./settings";
import { allGroups, chatMark, chatRefOf, claudeCodeGroup, type FocusItem, focusLists, countStates, defaultGroup, type HiddenKind, hiddenCount, machineStatus, overallState, panelWindow, tooltipLines } from "./shared/model";
import type { ViewState } from "./shared/types";

const HIDDEN_KINDS: HiddenKind[] = ["chats", "plans", "memories", "projects"];

// The status bar item; showUsage: the settings show the usage in it (talpyDen.showUsageInStatusBar)
export function statusBarView(state: ViewState, account: AccountShown | null, showUsage: boolean): StatusBarView {
  const groups = allGroups(state.status, state.hosts);
  const counts = countStates(groups);
  const overall = overallState(groups, counts);
  const count = overall === "waiting" ? counts.waiting : overall === "working" ? counts.working : 0;
  // (the account named first, so the usage next to it is its own: the app names plain claude's, which can be another
  // than VS Code's Claude's; else the account VS Code's Claude runs on: its chats are the ones here)
  const named = account?.group ?? claudeCodeGroup(groups, state.hosts, state.claudeCode);
  const usage = showUsage ? panelWindow(groups, named?.id) : null;
  let tail = account ? account.name : ""; // "work 42%"
  if (usage) {
    const pct = `${Math.round(usage.window.pct)}%`;
    // (another account's usage, when VS Code's has no numbers, says whose it is: "work · personal 42%")
    const own = !account || usage.group.id === account.group?.id;
    tail = own ? `${tail} ${pct}`.trim() : `${tail} · ${usage.group.name} ${pct}`;
  }
  const lines = !state.status && state.errorText ? [state.errorText] : tooltipLines(groups, counts, state.hosts);
  return {
    overall,
    count,
    tail,
    warning: overall === "waiting",
    // (the warning colour first: the usage's shows while nothing waits)
    usageHigh: overall !== "waiting" && !!usage && usage.window.pct >= 90,
    demo: state.demo,
    lines,
    // (the one link the hover can follow: switching accounts)
    ...(account ? { account: { tip: account.tip, link: account.link } } : {}),
    label: `Talpy Den: ${lines[0] ?? ""}` + (account ? `. ${account.tip}` : ""),
  };
}

// The tray's chats (the menu's section after Go to the Chat That Needs You): the chats that need you, the one waiting
// longest first, then those at work (longest first too, as the Focus view lists them); each chat once, max of them at most
export function trayChats(state: ViewState, max = 10): TrayChat[] {
  // (the Focus view's lists: each chat once, the ones that wait or work longest first)
  const focus = focusLists(allGroups(state.status, state.hosts));
  const chat = (i: FocusItem, st: "waiting" | "working"): TrayChat => ({
    ref: chatRefOf(i.session, i.group.host),
    name: i.session.name?.trim() || (i.session.chatId || i.session.sessionId).slice(0, 8),
    state: st,
    color: chatMark(state.status, i.session.chatId || i.session.sessionId, i.group.host).color,
  });
  return [...focus.needs.map((i) => chat(i, "waiting")), ...focus.working.map((i) => chat(i, "working"))].slice(0, max);
}

// The window's view. unseen: the chats that finished since you last looked (Dashboard.unseenCount), those that
// began to need you since then (Dashboard.unseenWaitingCount), and how many turns finished unseen so far
// (Dashboard.unseenFinishes; none given: 0); account:
// the one VS Code's Claude runs on, as the account switch shows it (none: one account); projectPlans: the files
// of the plans in projects' own plans folders the view lists; folders: those the window has open; currentHost:
// the SSH host or container it's on
export function windowView(state: ViewState, unseen: { finished: number; waiting: number; finishes?: number }, account: AccountShown | null, settings: Settings,
                           projectPlans: ReadonlySet<string>, folders: readonly WindowFolder[], currentHost?: string): WindowView {
  const waiting = countStates(allGroups(state.status, state.hosts)).waiting;
  // (Go to the Chat That Needs You shows in the view's ⋯ menu only while one does)
  const context: Record<string, unknown> = { "talpyDen.needsYou": waiting > 0 };
  // (Show Hidden … Again shows only when something of that kind is hidden here or on a host shown)
  for (const kind of HIDDEN_KINDS) {
    const n = hiddenCount(state.status, kind) + state.hosts.reduce((sum, h) => sum + hiddenCount(h.result, kind), 0);
    context[`talpyDen.hidden.${kind}`] = n > 0;
  }
  // (Send Feedback's button: plans in ~/.claude*, in talpyDen.extraConfigDirs' folders and in the projects' plans folders listed)
  context["talpyDen.planFolders"] = [...new Set([...settings.extraConfigDirs().map((d) => path.join(d, "plans")),
                                                 ...[...projectPlans].map((f) => path.dirname(f))])];
  // Talpy Chat's empty view: a new chat in each folder this window has open, on the default account of their
  // machine (named when it has more), or any other
  const groups = machineStatus(state, currentHost)?.groups ?? [];
  return {
    status: statusBarView(state, account, settings.showUsageInStatusBar()),
    badge: { waiting, finished: unseen.finished },
    blink: { unseen: unseen.waiting, finishes: unseen.finishes ?? 0, on: settings.trayBlink() },
    context,
    planFiles: [...projectPlans],
    currentHost,
    emptyChat: {
      folders: windowFolders(folders, currentHost, currentHost)
        .map((f) => ({ uri: f.uri, name: f.name, path: (currentHost ? `${currentHost}:` : "") + f.path })),
      account: groups.length > 1 ? defaultGroup(groups)?.title : undefined,
    },
    chats: trayChats(state),
  };
}
