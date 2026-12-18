// The app's session: keepSession (core/src/client/coreClient.ts) as a client of kind "app", as VS Code's window keeps
// its own. Talpy Den's core's when its socket is there, else run in the app's process as VS Code runs its own
// (startSession with a pool of Python workers and the screen's lock); the dashboard's messages wait for it meanwhile.
// Every setting of the schema is the window's (settingKeys), and Open Settings is the app's own page
// (settingsQuery "").
//
// A miss that a core of another build refused (an rpm upgrade leaves the old core running): when the core's unit is
// the app's own (`systemctl --user show -p FragmentPath talpy-den-core.service` names a file in /usr/lib/systemd/user/,
// where the rpm puts it), it's restarted once a run (`systemctl --user try-restart`, which waits for it), and the app
// tries once more. Any other miss (no socket, a core that doesn't answer) is no reason: a restart of the service starts
// no socket, and the once-a-run restart is kept for a refusal. install.sh's unit (under ~/.config) is left alone, as no
// unit at all is. keepSession asks only where it can help (a private runtime folder, TALPY_DEN_CORE not off). But a
// refusal while the app's own binary was replaced on disk (an rpm or deb upgrade while it ran: /proc/self/exe "…
// (deleted)") is the app's to fix, not the core's: the core is the new build already, so it isn't restarted, and
// updated() is told, once a run (the app offers to restart itself). No Electron here.
//
// The app's own session has coding agents of its own, as a VS Code window's does (startOwnSession): their host made when
// one is first used, with the app's environment and settings, and ended with that session (the app quitting asks
// first while they're at work: main.ts). The core joined later (retry) ends them too, so main.ts asks that only once
// none is at work.
//
// The desktop's fonts (Talpy Chat's Terminal font and Interface font) are found in the app's process and answered by its
// settings file, which a core across the connection hears as a VS Code window's other settings (followDesktopFonts).

import * as fs from "node:fs";
import { type AcpHost, agentHostOf } from "../../../core/src/agents/agentHost";
import { runProcess } from "../../../core/src/agents/claudeCode/backend";
import { WorkerPool } from "../../../core/src/agents/claudeCode/worker";
import { APP_UNITS } from "../../../core/src/app/firstStart";
import { SETTINGS } from "../../../core/src/app/schema";
import { SettingsFile } from "../../../core/src/app/settingsFile";
import { type KeptSession, keepSession, type Miss } from "../../../core/src/client/coreClient";
import type { Disposable, Event } from "../../../core/src/events";
import type { HostServices } from "../../../core/src/host";
import { DesktopFonts } from "../../../core/src/platform/linux/fonts";
import type { LockState } from "../../../core/src/platform/linux/lock";
import type { ViewSurfaces } from "../../../core/src/ports";
import { BUILD } from "../../../core/src/protocol/version";
import { type SessionPorts, startOwnSession, startSession } from "../../../core/src/session";
import { settingsOf } from "../../../core/src/settings";

const UNIT = "talpy-den-core.service";
// A core of another build refused the app (core/src/protocol/hello.ts refusal: another build, or protocol)
const OTHER_BUILD = /^(another build|protocol) /;

// The dashboard's pages, holding what they say while the app has no session (AppPages)
export interface HeldPages extends ViewSurfaces { holdMessages(on: boolean): void }

export interface AppSessionOptions {
  env: NodeJS.ProcessEnv; // the app's environment (read at each try: TALPY_DEN_CORE, XDG_RUNTIME_DIR)
  host: HostServices; // the app's (AppHost)
  ports: SessionPorts & { pages: HeldPages };
  codeDir: string; // the Python backend's folder
  lock: LockState; // the screen's lock (the app's LockWatch)
  log: (m: string) => void;
  updated?: () => void; // a core refused the app, which was replaced on disk as it ran: once a run
  replaced?: () => boolean; // whether the app's binary was replaced on disk (a test's; else replacedOnDisk)
  makeAgents?: () => AcpHost; // the own session's agents' host (a test's; else agentHostOf with the app's settings)
}

// Was the running binary replaced on disk (an upgrade unpacked a new one over it)? Linux says so in /proc/self/exe
export function replacedOnDisk(): boolean {
  try {
    return fs.readlinkSync("/proc/self/exe").endsWith(" (deleted)");
  } catch {
    return false;
  }
}

export function startAppSession(o: AppSessionOptions): KeptSession {
  const { env, host, ports, codeDir, lock, log } = o;
  const workers = new WorkerPool({ log });
  let restarted = false; // (once a run of the app)
  let told = false; // (updated: once a run)
  const afterMiss = async (miss: Miss): Promise<boolean> => {
    if (!miss.refused || !OTHER_BUILD.test(miss.refused)) return false;
    if (o.updated && (o.replaced ?? replacedOnDisk)()) {
      log("The app was updated on disk as it ran: the core is the new build, so it isn't restarted");
      if (!told) o.updated();
      told = true;
      return false;
    }
    if (restarted) return false;
    const shown = await runProcess("systemctl", ["--user", "show", "-p", "FragmentPath", UNIT], { timeoutMs: 10000, env });
    const fragment = /^FragmentPath=(.*)$/m.exec(shown.stdout)?.[1].trim() ?? "";
    if (shown.code !== 0 || !fragment) return false; // (no unit: nothing to restart)
    if (!fragment.startsWith(`${APP_UNITS}/`)) { // (the rpm's; install.sh's are under ~/.config/systemd/user)
      log(`${UNIT} isn't the app's own (${fragment}): not restarted`);
      return false;
    }
    restarted = true;
    log(`Restarting ${UNIT}, the app's own core (an upgrade can leave the old one running)`);
    const restart = await runProcess("systemctl", ["--user", "try-restart", UNIT], { timeoutMs: 30000, env });
    if (restart.code === 0) return true;
    log(`${UNIT} didn't restart (${restart.spawnError ? restart.spawnError.code ?? "no systemctl" : `systemctl exited ${restart.code}`})`);
    return false;
  };
  const fonts = followDesktopFonts(o);
  // (the own session's coding agents: run in the app's environment, remote.py with the Python of its settings, a link
  // an agent asks to open in your browser, your model servers as its settings list them)
  const settings = settingsOf(host);
  const makeAgents = o.makeAgents ?? ((): AcpHost => agentHostOf({
    codeDir, python: () => settings.python(), log, openExternal: (url) => host.openExternal(url), servers: () => settings.modelServers(), runsIn: "app",
  }));
  const kept = keepSession({
    env, build: BUILD, client: "app", host, ports, settingKeys: SETTINGS.map((s) => s.key), settingsQuery: "", log,
    inProcess: () => startOwnSession(makeAgents, (agents) => startSession(host, ports, { codeDir, settingsQuery: "", workers, lock, ...agents })),
    waiting: (on) => ports.pages.holdMessages(on),
    afterMiss,
  });
  return {
    get connected() {
      return kept.connected;
    },
    onDidChange: kept.onDidChange,
    run: (call) => kept.run(call),
    agentsBusy: () => kept.agentsBusy(),
    retry: () => kept.retry(),
    dispose(): void {
      kept.dispose();
      fonts.dispose();
      workers.dispose(); // (after the session, which runs its checks there)
    },
  };
}

// The core service turned on (the first start): the app joins it (KeptSession.retry), which ends the app's own session
// and its agents' chats with it; while one of them works or waits for you (the window's view: agentsAtWork), it joins
// once none does. One wait at a time; dispose: none
export function joinCoreWhenFree(o: { view: { readonly view: { agentsAtWork?: true } | undefined; readonly onDidChangeView: Event<void> };
                                      retry: () => Promise<void> | undefined; log: (m: string) => void }): { join(): Promise<void>; dispose(): void } {
  let waiting: Disposable | undefined;
  return {
    async join() {
      if (!o.view.view?.agentsAtWork) return o.retry();
      if (waiting) return;
      o.log("Talpy Den's core is on: the app joins it once its own agents' chats aren't working or waiting for you");
      waiting = o.view.onDidChangeView(() => {
        if (o.view.view?.agentsAtWork) return;
        waiting?.dispose();
        waiting = undefined;
        void o.retry();
      });
    },
    dispose() {
      waiting?.dispose();
      waiting = undefined;
    },
  };
}

// How often at most the desktop's fonts are found again as a window of the app gains the focus
export const FONTS_AGAIN_MS = 60000;

// The desktop's fonts, Talpy Chat's Terminal font and Interface font (core/src/platform/linux/fonts.ts), answered by the
// app's settings file as the terminal's and the interface's (the session's chats are told through it, in this process
// or the core's): found now, then again as a window of the app gains the focus, at most once a minute, so a font
// changed in Konsole reaches the open chats; only the one Chat font picks (none for Editor font: nothing read), and at
// once when Chat font picks another. Nothing for a host whose settings aren't the settings file (a test's).
// againMs: the gap (a test's shorter)
export function followDesktopFonts(o: Pick<AppSessionOptions, "env" | "host" | "codeDir" | "log">, againMs = FONTS_AGAIN_MS): Disposable {
  const { env, host, codeDir, log } = o;
  if (!(host.settings instanceof SettingsFile)) return { dispose() { /* (none) */ } };
  const settings = settingsOf(host);
  const wants = () => {
    const which = settings.chatFontSource();
    return { terminal: which === "terminal", ui: which === "ui" };
  };
  const fonts = new DesktopFonts({ env, python: () => settings.python(), codeDir, log, wants });
  const taken = host.settings.useDesktopFonts(fonts);
  const focused = host.focus.onDidChange((on) => {
    if (on) fonts.refreshIfOlder(againMs);
  });
  const picked = host.settings.onDidChange((keys) => {
    if (keys.includes("chatFont") && settings.chatFontSource() !== "editor") void fonts.refresh(true);
  });
  void fonts.refresh();
  return {
    dispose(): void {
      focused.dispose();
      picked.dispose();
      taken.dispose();
      fonts.dispose();
    },
  };
}
