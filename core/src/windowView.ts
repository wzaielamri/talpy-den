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
// - Talpy Chat's view with no chat in it;
// - the app's tray menu: its chats (trayChats), and the Plasma widget's right-click items (trayMenu).

import * as path from "node:path";
import type { AccountShown } from "./accountSwitch";
import { windowFolders } from "./folders";
import type { WindowFolder } from "./host";
import type { StatusBarView, TrayChat, TrayMenuView, WindowView } from "./ports";
import type { Settings } from "./settings";
import { allGroups, chatMark, chatRefOf, markIdOf, claudeCodeGroup, claudeGroups, type FocusItem, focusLists, countStates, defaultGroup, type HiddenKind, hereChecked, hiddenCount, machineStatus, overallState, panelWindow, planAccount, tooltipLines, usageBarsWanted } from "./shared/model";
import type { GameName, Status, ViewState } from "./shared/types";

const HIDDEN_KINDS: HiddenKind[] = ["chats", "plans", "memories", "projects"];
const GAMES: GameName[] = ["peekaboo", "run", "dig"]; // (the widget's menu's order)

// What's hidden of each kind, here (not while this computer is hidden) and on the hosts shown (Show Hidden … Again's
// count), in HIDDEN_KINDS' order
function hiddenCounts(state: ViewState): { kind: HiddenKind; count: number }[] {
  const here = state.thisComputerHidden ? null : state.status;
  return HIDDEN_KINDS.map((kind) => ({ kind, count: hiddenCount(here, kind) + state.hosts.reduce((sum, h) => sum + hiddenCount(h.result, kind), 0) }));
}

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
  // (this computer's status unavailable: why, then, while the icon counts chats (another agent's, an SSH host's), what
  // it counts)
  const lines = hereChecked(state.status) || !state.errorText ? tooltipLines(groups, counts, state.hosts)
              : count ? [state.errorText, ...tooltipLines(groups, counts, state.hosts)] : [state.errorText];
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
    color: chatMark(state.status, markIdOf(i.session), i.group.host).color,
  });
  return [...focus.needs.map((i) => chat(i, "waiting")), ...focus.working.map((i) => chat(i, "working"))].slice(0, max);
}

// Whether a machine has Claude at all: an account, one you hid too, or its command, not signed in yet
function hasClaude(machine: Status): boolean {
  return claudeGroups(machine.groups).length > 0 || (machine.hiddenGroups?.length ?? 0) > 0 || machine.cli?.installed === true;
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
  // (how lively Talpy is, as the settings say it, an old Playful Talpy's too: the … menu's Talpy: Playful, Quiet or
  // Still, and the games only while he's playful)
  context["talpyDen.talpyLevel"] = state.settings.talpyLevel ?? "playful";
  // (Show Hidden … Again shows only when something of that kind is hidden here or on a host shown)
  for (const { kind, count } of hiddenCounts(state)) context[`talpyDen.hidden.${kind}`] = count > 0;
  // (Hide This Computer only while an SSH host or a container shows and this computer does too; Show This Computer
  // while it's hidden)
  context["talpyDen.canHideThisComputer"] = !state.demo && state.hosts.length > 0 && !state.thisComputerHidden;
  context["talpyDen.thisComputerHidden"] = !!state.thisComputerHidden;
  // (Send Feedback's button: plans in ~/.claude*, in talpyDen.extraConfigDirs' folders and in the projects' plans folders listed)
  context["talpyDen.planFolders"] = [...new Set([...settings.extraConfigDirs().map((d) => path.join(d, "plans")),
                                                 ...[...projectPlans].map((f) => path.dirname(f))])];
  // (Set Up Claude's Plan Usage Bars… in the view's ⋯ menu only while an account of the window's machine has no plan usage or
  // old numbers: usageBarsWanted; unsaid until its status is known, so the app's first start asks then as before)
  const machine = machineStatus(state, currentHost);
  if (machine && !machine.agentsOnly && !state.demo) {
    context["talpyDen.usageBarsWanted"] = usageBarsWanted(machine.groups, machine.generatedAt, settings.usageRefreshMinutes());
    context["talpyDen.planAccount"] = planAccount(machine.groups); // (the app's first start: why the bars aren't wanted)
    // (whether it has Claude at all: with none, the first start asks nothing about Claude's)
    context["talpyDen.claudeHere"] = hasClaude(machine);
  }
  // (what acts on Claude alone, Open Usage Page on claude.ai too, isn't in the menus nor in the command list while no
  // machine shown has Claude, as far as their checks said)
  const known = [state.status, ...state.hosts.map((h) => h.result)].filter((s): s is Status => !!s && !s.agentsOnly);
  context["talpyDen.noClaude"] = known.length > 0 && !known.some(hasClaude);
  // Talpy Chat's empty view: a new chat in each folder this window has open, on the default account of their
  // machine (named when it has more), or any other
  const groups = claudeGroups(machine?.groups ?? []);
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
    menu: trayMenu(state),
  };
}

// The rest of the tray's menu, the Plasma widget's right-click items (main.qml contextualActions): Show Hidden … Again
// for each kind with some hidden; the games with the pets shown and Talpy playful, and Talpy's level with the pets
// shown (as VS Code's ⋯ menu offers them); and the Default Account radios, as the widget's defaultChoices: this
// computer's accounts, when accounts.py --default can point something at one (canDefault) and there are two or more,
// each one logged in with a folder of its own, listed when more than one is (never the demo's made-up ones)
export function trayMenu(state: ViewState): TrayMenuView {
  // (the settings the state was made with: nothing more read)
  const showPet = state.settings.showPet !== false;
  const level = state.settings.talpyLevel ?? "playful";
  const status = state.status;
  const groups = !state.demo && status && status.canDefault === true && status.groups.length > 1 ? status.groups : [];
  const choices = groups.filter((g) => !g.loggedOut && g.chatProfile);
  return {
    hidden: hiddenCounts(state).filter((h) => h.count > 0),
    games: showPet && level === "playful" ? [...GAMES] : [],
    level: showPet ? level : null,
    accounts: choices.length > 1 ? choices.map((g) => ({ profile: g.chatProfile, title: g.title, isDefault: g.defaultHere === true })) : [],
  };
}
