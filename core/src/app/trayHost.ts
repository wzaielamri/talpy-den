// What the app does as its windows close, as the desktop has a tray for its icon or not
// (platform/linux/trayWatch.ts trayShown: the session bus asked at that moment, so a panel that came or went since the
// app started counts):
// - a tray: closing the dashboard hides it; it comes back from the icon (a click, or Open Talpy Den in its menu) or by
//   starting the app again, and the app quits from the icon's Quit Talpy Den (or the command menu's). With
//   no window left (the dashboard never made: the autostart's --hidden; the last chat window closed), the app stays,
//   in the tray;
// - none (GNOME without the AppIndicator extension, a desktop with only an XEmbed tray; or the bus couldn't be asked):
//   closing the dashboard closes it, as closing any window closes only that one (starting the app again makes it
//   again), and the app quits when its last window closes, as it did before it had a tray: hidden, the dashboard
//   could come back only by starting the app again, and nothing would quit the app.
// Started with --hidden (the autostart entry's, firstStart.ts autostartEntry): no window while there's a tray (the app
// is in it); with none, the dashboard shows as at a plain start: an app with no window and no icon would run unseen.
// Quit (the tray's, the command menu's) while coding agents' chats work or wait for you asks first (quitWithAgents); so
// does the last window closing with no tray while the app runs the core itself (its agents would end with it), and
// Restart Talpy Den, after an update, there.

import type { HostServices } from "../host";
import { trayShown } from "../platform/linux/trayWatch";
import type { AgentsBusy } from "../session";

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

// The arguments a restart starts the app with (argv: this one's command line): its own, but never hidden, as it was
// started at login: you asked for it in its window
export const restartArgs = (argv: readonly string[]): string[] => argv.slice(1).filter((a) => a !== "--hidden");

// Quit's question's buttons (the app's modal box draws Cancel too), and a restart's
export const KEEP_RUNNING = "Keep Running";
export const STOP_AND_QUIT = "Stop and Quit";
export const STOP_AND_RESTART = "Stop and Restart";
// How long Quit waits for the core at most: for its count (no answer: Quit as before), and for Stop and Quit's stop
export const QUIT_WAIT_MS = 2000;

// (what p gives, or undefined once ms passed, or as it fails)
async function within<T>(p: Promise<T> | T | undefined, ms: number): Promise<T | undefined> {
  let timer: NodeJS.Timeout | undefined;
  try {
    return await Promise.race([Promise.resolve(p).catch(() => undefined), new Promise<undefined>((done) => (timer = setTimeout(() => done(undefined), ms)))]);
  } finally {
    clearTimeout(timer);
  }
}

// "2 agent chats are working. Stop them, or keep them running in the background?"; kept false (the app runs the core
// itself, and its agents end with it): "2 agent chats are working. Stop them and quit?" (then: a restart's, "restart")
export function agentsQuestion({ working, waiting }: AgentsBusy, kept = true, then: "quit" | "restart" = "quit"): string {
  const chats = (n: number) => `${n} agent chat${n === 1 ? "" : "s"}`;
  const is = (n: number) => (n === 1 ? "is" : "are");
  const said = !waiting ? `${chats(working)} ${is(working)} working.`
             : !working ? `${chats(waiting)} ${is(waiting)} waiting for you.`
             : `${chats(working)} ${is(working)} working and ${waiting} ${is(waiting)} waiting for you.`;
  const them = working + waiting === 1 ? "it" : "them";
  return kept ? `${said} Stop ${them}, or keep ${them} running in the background?` : `${said} Stop ${them} and ${then}?`;
}

// Quit, asking first while coding agents' chats are at work (atWork: the window's view says so, WindowView.agentsAtWork;
// none, Quit asks nothing of the core). busy: the core's count of them (QUIT_WAIT_MS at most; none, or no answer: Quit
// as before). Asked in the app's modal box: Keep Running (the default) quits the app alone, the core keeps the chats
// and tells of them through the desktop's notifications; Stop and Quit stops each one first (stop: the session's
// stopAgents), then quits; Cancel, or the box closed, does nothing. Keep Running only where the chats outlive the app
// (kept: the session is Talpy Den's core service's); the app's own core ends with it, so there it asks Stop and Quit
// or Cancel. One question at a time: a Quit while it's open does nothing.
// restart: to start the app again in place of quitting (after an update), asked the same where its agents end with it;
// where they outlive it nothing is asked, the app that starts again has them
export function quitWithAgents(o: {
  host: Pick<HostServices, "message">;
  atWork: () => boolean;
  busy: () => Promise<AgentsBusy | undefined> | undefined;
  kept: () => boolean;
  stop: () => Promise<void> | undefined;
  quit: () => void;
  waitMs?: number;
}): (restart?: () => void) => Promise<void> {
  let asking = false;
  return async (restart) => {
    if (asking) return;
    const go = restart ?? o.quit;
    if (!o.atWork() || (restart && o.kept())) return go();
    asking = true;
    try {
      const waitMs = o.waitMs ?? QUIT_WAIT_MS;
      const busy = await within(o.busy(), waitMs);
      if (!busy || busy.working + busy.waiting <= 0) return go();
      const kept = o.kept();
      const stop = restart ? STOP_AND_RESTART : STOP_AND_QUIT;
      const choice = kept ? await o.host.message("warning", agentsQuestion(busy), { modal: true }, KEEP_RUNNING, stop)
        : await o.host.message("warning", agentsQuestion(busy, false, restart ? "restart" : "quit"), { modal: true }, stop);
      if (choice === stop) await within(o.stop(), waitMs);
      if (choice === KEEP_RUNNING || choice === stop) go();
    } finally {
      asking = false;
    }
  };
}
