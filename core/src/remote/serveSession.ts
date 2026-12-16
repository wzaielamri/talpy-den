// The core's side of a window's session across the connection (the window's side: remoteSession.ts): the window's
// commands (session.run) run by its session here, each answered once it's done (a run that throws: an error reply
// with its message), and its question of the agents' chats at work (session.agentsBusy). Disposed, the session no
// longer answers; the session itself is its maker's to dispose (the core disposes it when its window's connection
// closes).

import type { Disposable } from "../events";
import type { Connection } from "../protocol/connection";
import type { Session } from "../session";
import { handleCore } from "./methods";

export function serveSession(conn: Connection, session: Session): Disposable {
  const run = handleCore(conn, "session.run", ({ call }) => session.run(call));
  const busy = handleCore(conn, "session.agentsBusy", () => session.agentsBusy());
  return { dispose: () => (run.dispose(), busy.dispose()) };
}
