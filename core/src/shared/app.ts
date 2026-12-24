// What an app page (the dashboard's, a Talpy Chat window's) and the app's host (core/src/app/appHost.ts) say to each
// other: the dialogs the page draws for it (shared/dialogs.ts), and what only the app has (its settings page, its
// command menu, its log). Never the session's: the shell routes these to AppHost, and VS Code's pages never get one.

import type { SettingSpec } from "../app/schema";
import type { AreaState } from "./area";
import { type DialogHostMessage, type DialogPageMessage, isDialogPageMessage } from "./dialogs";
import type { AppTheme } from "./theme";

export type AppShown = "settings" | "commands" | "log";

// host -> page
export type AppHostMessage = DialogHostMessage
  // the settings page's rows: the app's settings, each one's value (the default where the file sets none), the keys the
  // file sets (inspect), why the file can't be read (broken: nothing is written to it), and why a value a page set was
  // refused, by key (nothing was written)
  | { type: "appSettings"; settings: SettingSpec[]; values: Record<string, unknown>; set: string[]; broken: string | null; problems: Record<string, string> }
  // the app's commands as the window's context and the settings show them (core/src/app/commands.ts): the command
  // menu's in the dashboard, and in a Talpy Chat window (Talpy Chat's too); the ids run from the menu lately, the last
  // first (VS Code's command history); the dashboard's toolbar, in order, and its … menu, by group
  | { type: "appCommands"; palette: AppCommandItem[]; inChat: AppCommandItem[]; recent: string[]; toolbar: AppCommandItem[]; menu: AppCommandItem[][] }
  | { type: "appShow"; what: AppShown; key?: string }
  // the app's log, every line it keeps; more: lines that came after those (each new one, once Show Log was asked)
  | { type: "appLog"; lines: string[]; more?: boolean }
  // the theme the app's colours follow (core/src/app/followTheme.ts: your VS Code theme, or why not): to each page as it
  // opens and to every page on each change, for the settings page's line
  | { type: "appTheme"; theme: AppTheme }
  // the chat area as the app keeps it (core/src/app/areaState.ts): to the dashboard's page as it opens, and after the
  // toolbar's Switch Dashboard and Chat Area; a chat window's page never gets it
  | { type: "appArea"; area: AreaState }
  // the dashboard's window took a new view and won't be resized for it (maximized, full screen, or at the view's size
  // already: app/src/main/dashboard.ts setView), so no resize will end the page's switch: it ends it now
  | { type: "viewSwitchFixed" }
  | WindowHostMessage;

// The app's own title bar (the Title bar setting's "Talpy Den's own", app/src/main/titleBar.ts): a window
// drawn without the desktop's frame tells its page how it is, once each change (focused, maximized: what its bar
// shows), and where the desktop's right-click on its bar's drag region was (the page's point), for the bar's menu
export type WindowHostMessage =
  | { type: "appWindow"; focused: boolean; maximized: boolean }
  | { type: "appWindowMenu"; x: number; y: number }
  | { type: "framesEnded" };

// What a page with its own title bar asks of its window (its buttons, its menu's items), as VS Code's custom title
// bar asks its native host (minimizeWindow, maximizeWindow, unmaximizeWindow, closeWindow): the window's own, never
// the app's host's nor the session's
export type WindowAct = "minimize" | "maximize" | "unmaximize" | "close";
export interface WindowPageMessage { type: "windowAct"; act: WindowAct }

const WINDOW_ACTS: ReadonlySet<string> = new Set<WindowAct>(["minimize", "maximize", "unmaximize", "close"]);

export function isWindowPageMessage(m: unknown): m is WindowPageMessage {
  const f = m && typeof m === "object" ? (m as { type?: unknown; act?: unknown }) : null;
  return f?.type === "windowAct" && typeof f.act === "string" && WINDOW_ACTS.has(f.act);
}

// What a page tells its window of the sealed frames it draws a PDF or an SVG in (vscode/webview/sealed/make.ts): whether
// any is at work, so the window looks how much memory they take (app/src/main/frameMemory.ts); and what the window
// says once it ended them for it
export interface FramesPageMessage { type: "framesDraw"; on: boolean }

export function isFramesPageMessage(m: unknown): m is FramesPageMessage {
  const f = m && typeof m === "object" ? (m as { type?: unknown; on?: unknown }) : null;
  return f?.type === "framesDraw" && typeof f.on === "boolean";
}

// What a window that draws its own title bar starts its page with (app/src/preload/preload.ts: the page's config's
// titleBar; none, the desktop's bar): how the window is as the page begins, so its first frame is right
export interface TitleBarStart { focused: boolean; maximized: boolean }

// A command as a page shows it: VS Code's id, title and category, and the codicon of its toolbar button
// (the … menu's: checked, a level's radio, the one picked; submenu: a submenu's commands, the submenu's id and label
// its own, running nothing itself)
export interface AppCommandItem { id: string; title: string; category: string; icon?: string; checked?: boolean; submenu?: AppCommandItem[] }

// page -> host
export type AppPageMessage = DialogPageMessage
  | { type: "appSetting"; key: string; value: unknown } // undefined: back to the default
  | { type: "appCommand"; id: string; palette?: boolean } // palette: run from the command menu, which remembers it
  | { type: "appForget"; id: string } // the command menu's Remove from Recently Used
  | { type: "appShow"; what: AppShown } // the page asks for it (its gear, Ctrl+Shift+P)
  | { type: "appHide"; what: AppShown } // the page put it away (its log panel's Back: the log stops following)
  | { type: "appArea"; area: AreaState }; // the dashboard's page changed its chat area (the view, Ctrl+B; the sash): the app keeps it

const SHOWN: ReadonlySet<string> = new Set<AppShown>(["settings", "commands", "log"]);

// Whether a page's message is the app host's (its dialogs' answers, the app's own), never the session's
export function isAppPageMessage(m: unknown): m is AppPageMessage {
  if (isDialogPageMessage(m)) return true;
  if (!m || typeof m !== "object") return false;
  const f = m as { type?: unknown; key?: unknown; id?: unknown; what?: unknown; palette?: unknown };
  switch (f.type) {
    case "appSetting":
      return typeof f.key === "string";
    case "appCommand":
      return typeof f.id === "string" && (f.palette === undefined || typeof f.palette === "boolean");
    case "appForget":
      return typeof f.id === "string";
    case "appShow":
    case "appHide":
      return typeof f.what === "string" && SHOWN.has(f.what);
    case "appArea": // (whether it's a whole layout is the app's to say: AreaKeeper refuses one that isn't, and logs it)
      return !!(m as { area?: unknown }).area && typeof (m as { area?: unknown }).area === "object";
    default:
      return false;
  }
}
