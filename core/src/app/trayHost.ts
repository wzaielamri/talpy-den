// What the app does as its windows close, as the desktop has a tray for its icon or not
// (platform/linux/trayWatch.ts trayShown: the session bus asked at that moment, so a panel that came or went since the
// app started counts):
// - a tray: closing the dashboard hides it; it comes back from the icon (a click, or Open Talpy Den in its menu) or by
//   starting the app again, and the app quits from the icon's Quit Talpy Den (or the command menu's, Task 12). With
//   no window left (the dashboard never made: the autostart's --hidden; the last chat window closed), the app stays,
//   in the tray;
// - none (GNOME without the AppIndicator extension, a desktop with only an XEmbed tray; or the bus couldn't be asked):
//   closing the dashboard closes it, as closing any window closes only that one (starting the app again makes it
//   again), and the app quits when its last window closes, as it did before it had a tray: hidden, the dashboard
//   could come back only by starting the app again, and nothing would quit the app.
// Started with --hidden (the autostart entry's, firstStart.ts autostartEntry): no window while there's a tray (the app
// is in it); with none, the dashboard shows as at a plain start: an app with no window and no icon would run unseen.

import { trayShown } from "../platform/linux/trayWatch";

export type DashboardClose = "hide" | "close";
export type LastWindowClose = "stay" | "quit";

// env: the app's environment (its PATH, its session bus)
export async function dashboardCloses(env: Readonly<NodeJS.ProcessEnv>, gdbus = "gdbus"): Promise<DashboardClose> {
  return (await trayShown(env, gdbus)) ? "hide" : "close";
}

export async function lastWindowCloses(env: Readonly<NodeJS.ProcessEnv>, gdbus = "gdbus"): Promise<LastWindowClose> {
  return (await trayShown(env, gdbus)) ? "stay" : "quit";
}

// Whether the app starts with no window. argv: its command line (--hidden: the autostart entry's); a plain start
// doesn't ask the bus
export async function startsHidden(argv: readonly string[], env: Readonly<NodeJS.ProcessEnv>, gdbus = "gdbus"): Promise<boolean> {
  return argv.includes("--hidden") && (await trayShown(env, gdbus));
}
