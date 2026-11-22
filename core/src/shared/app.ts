// What an app page (the dashboard's, a Talpy Chat window's) and the app's host (core/src/app/appHost.ts) say to each
// other: the dialogs the page draws for it (shared/dialogs.ts), and what only the app has (its settings page, its
// command menu, its log). Never the session's: the shell routes these to AppHost, and VS Code's pages never get one.

import type { SettingSpec } from "../app/schema";
import { type DialogHostMessage, type DialogPageMessage, isDialogPageMessage } from "./dialogs";

export type AppShown = "settings" | "commands" | "log";

// host -> page
export type AppHostMessage = DialogHostMessage
  // the settings page's rows: the app's settings, each one's value (the default where the file sets none), the keys the
  // file sets (inspect), why the file can't be read (broken: nothing is written to it), and why a value a page set was
  // refused, by key (nothing was written)
  | { type: "appSettings"; settings: SettingSpec[]; values: Record<string, unknown>; set: string[]; broken: string | null; problems: Record<string, string> }
  | { type: "appCommands"; items: { id: string; title: string; category: string; toolbar?: number }[] }
  | { type: "appShow"; what: AppShown; key?: string }
  | { type: "appLog"; lines: string[] };

// page -> host
export type AppPageMessage = DialogPageMessage
  | { type: "appSetting"; key: string; value: unknown } // undefined: back to the default
  | { type: "appCommand"; id: string }
  | { type: "appShow"; what: AppShown }; // the page asks for it (its gear, Ctrl+Shift+P)

const SHOWN: ReadonlySet<string> = new Set<AppShown>(["settings", "commands", "log"]);

// Whether a page's message is the app host's (its dialogs' answers, the app's own), never the session's
export function isAppPageMessage(m: unknown): m is AppPageMessage {
  if (isDialogPageMessage(m)) return true;
  if (!m || typeof m !== "object") return false;
  const f = m as { type?: unknown; key?: unknown; id?: unknown; what?: unknown };
  switch (f.type) {
    case "appSetting":
      return typeof f.key === "string";
    case "appCommand":
      return typeof f.id === "string";
    case "appShow":
      return typeof f.what === "string" && SHOWN.has(f.what);
    default:
      return false;
  }
}
