// What the app does when its dashboard is closed, as the desktop has a tray for its icon or not
// (platform/linux/trayWatch.ts trayShown: the session bus asked at that moment, so a panel that came or went since the
// app started counts):
// - a tray: the dashboard hides; it comes back from the icon (a click, or Open Talpy Den in its menu) or by starting
//   the app again, and the app quits from the icon's Quit Talpy Den (or the command menu's, Task 12);
// - none (GNOME without the AppIndicator extension, a desktop with only an XEmbed tray; or the bus couldn't be asked):
//   the app quits, as it did before it had a tray, since a hidden dashboard could come back only by starting the app
//   again, and nothing would quit it.

import { trayShown } from "../platform/linux/trayWatch";

export type DashboardClose = "hide" | "quit";

// env: the app's environment (its PATH, its session bus)
export async function dashboardCloses(env: Readonly<NodeJS.ProcessEnv>, gdbus = "gdbus"): Promise<DashboardClose> {
  return (await trayShown(env, gdbus)) ? "hide" : "quit";
}
