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
// unit at all is. keepSession asks only where it can help (a private runtime folder, TALPY_DEN_CORE not off). No
// Electron here.

import { runProcess } from "../../../core/src/agents/claudeCode/backend";
import { WorkerPool } from "../../../core/src/agents/claudeCode/worker";
import { APP_UNITS } from "../../../core/src/app/firstStart";
import { SETTINGS } from "../../../core/src/app/schema";
import { type KeptSession, keepSession, type Miss } from "../../../core/src/client/coreClient";
import type { HostServices } from "../../../core/src/host";
import type { LockState } from "../../../core/src/platform/linux/lock";
import type { ViewSurfaces } from "../../../core/src/ports";
import { BUILD } from "../../../core/src/protocol/version";
import { type SessionPorts, startSession } from "../../../core/src/session";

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
}

export function startAppSession(o: AppSessionOptions): KeptSession {
  const { env, host, ports, codeDir, lock, log } = o;
  const workers = new WorkerPool({ log });
  let restarted = false; // (once a run of the app)
  const afterMiss = async (miss: Miss): Promise<boolean> => {
    if (restarted || !miss.refused || !OTHER_BUILD.test(miss.refused)) return false;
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
  const kept = keepSession({
    env, build: BUILD, client: "app", host, ports, settingKeys: SETTINGS.map((s) => s.key), settingsQuery: "", log,
    inProcess: () => startSession(host, ports, { codeDir, settingsQuery: "", workers, lock }),
    waiting: (on) => ports.pages.holdMessages(on),
    afterMiss,
  });
  return {
    get connected() {
      return kept.connected;
    },
    onDidChange: kept.onDidChange,
    run: (call) => kept.run(call),
    retry: () => kept.retry(),
    dispose(): void {
      kept.dispose();
      workers.dispose(); // (after the session, which runs its checks there)
    },
  };
}
