// The window's side of its session across the connection (the core's side: serveSession.ts): the Session a
// window's commands run through when its session is the core's. run is answered once the core's run is done, and
// rejects as it does; agentsBusy, as the core counts them. Once the connection has closed, a call does nothing, as one
// after dispose (the session it reached is gone with the core; CoreLink makes the next one). dispose stops the calls;
// the connection is its owner's to close (coreClient.ts's CoreLink).

import type { Connection } from "../protocol/connection";
import type { AgentsBusy, Session, SessionCall } from "../session";
import { callCore } from "./methods";

export class RemoteSession implements Session {
  private disposed = false;

  // cutOff: told of a call the connection's close cut off as it ran (it isn't run again: it may have run)
  constructor(private readonly conn: Connection, private readonly cutOff: (call: SessionCall) => void = () => undefined) {}

  async run(call: SessionCall): Promise<void> {
    if (this.disposed || this.conn.closed) return;
    try {
      await callCore(this.conn, "session.run", { call });
    } catch (err) {
      if (this.conn.closed) return this.cutOff(call); // (the core went while it ran)
      throw err;
    }
  }

  // (the connection closed, or the core's answer failed: none, as a window that quits then asks nothing)
  async agentsBusy(): Promise<AgentsBusy> {
    if (this.disposed || this.conn.closed) return { working: 0, waiting: 0 };
    try {
      return await callCore(this.conn, "session.agentsBusy", {});
    } catch {
      return { working: 0, waiting: 0 };
    }
  }

  dispose(): void {
    this.disposed = true;
  }
}
