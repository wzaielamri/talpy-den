// The hello: the first frame on a connection, from the window to the core. It names the protocol and build the
// window speaks, the kind of client it is and what it subscribes to, and carries the window as it is now. The
// core answers welcome (its session for the window) or refused (why), then closes.
//
// What a client subscribes to: each kind of client gets a session, the whole state through its pages, then the
// changes. Its hello says so with subscribe: ["session"], so later subscriptions aren't a PROTOCOL bump. client is
// the kind of window: "vscode" (release 2's one kind) or "app" (release 3's, the desktop app), the protocol the same
// for both; the summary-only desktop parts (release 4) come in there too.

import type { Disposable } from "../events";
import type { WindowFolder } from "../host";
import type { ChatPlace } from "../ports";
import type { Connection } from "./connection";
import { shown } from "./frames";
import { PROTOCOL } from "./version";

export interface WindowHello {
  sessionId: string; remoteName?: string; remoteAuthority?: string; web: boolean; focused: boolean; inUse: boolean;
  viewFocused?: boolean; // (the app's: its dashboard's window has the focus; host.ts)
  folders: WindowFolder[];
  // every talpyDen key the window declares, as settings.get takes it ("reopenIn"): its value, and where it's set
  settings: Record<string, unknown>;
  inspect: Record<string, { global?: unknown; workspace?: unknown; workspaceFolder?: unknown }>;
  other: Record<string, unknown>; // OTHER_SETTINGS' values (host.ts), by full key ("editor.fontFamily")
  state: Record<string, unknown>; // what the window keeps (VS Code: globalState)
  variables: Record<string, string>; // helperEnv of its environment
  // its ports as they are now (servePorts.ts's snapshot): the editor's Claude Code members, whether a chat waits for
  // its place (PaneSurfaces.openLater) and where one opened now shows (PaneSurfaces.place), the dashboard's pages
  // open (a session adopts them)
  editor: { claudeCodeInstalled: boolean; localPanelConfigDir: string; localPanelProfileKey: string };
  chats: { openLater: boolean } & ChatPlace;
  pages: { id: string; editorTab: boolean; visible: boolean; ready: boolean }[];
}

// The kinds of client a core knows: a window of VS Code's, or of the app's
export type ClientKind = "vscode" | "app";

export interface Hello { t: "hello"; protocol: number; build: string; client: ClientKind; subscribe: ["session"]; settingsQuery: string; window: WindowHello }
export interface Welcome { t: "welcome"; protocol: number; build: string; session: string }
export interface Refused { t: "refused"; reason: string }

const CLIENTS: readonly string[] = ["vscode", "app"] satisfies readonly ClientKind[];
const SUBSCRIPTIONS: readonly string[] = ["session"];

// Waits on conn's handshake for one answer: settle's, or Error("closed: <reason>") if conn closes first, or
// timedOut()'s once timeoutMs passes. The listeners and the timer go with the answer.
function awaitHandshake<T>(
  conn: Connection,
  timeoutMs: number,
  settle: (f: Hello | Welcome | Refused, resolve: (v: T) => void, reject: (e: Error) => void) => void,
  timedOut: () => Error,
): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    if (conn.closed) return reject(new Error("closed: before the hello"));
    let done = false;
    const subscriptions: Disposable[] = [];
    const finish = (fn: () => void) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      for (const s of subscriptions) s.dispose();
      fn();
    };
    const timer = setTimeout(() => {
      const err = timedOut();
      finish(() => reject(err));
      conn.close(err.message);
    }, timeoutMs);
    subscriptions.push(
      conn.onClose((reason) => finish(() => reject(new Error(`closed: ${reason}`)))),
      conn.onHandshake((f) => settle(f, (v) => finish(() => resolve(v)), (e) => finish(() => reject(e)))),
    );
  });
}

// The window's side: sends the hello, resolves with the core's welcome. Rejects Error("refused: <reason>"),
// Error("no answer in <n> ms") or Error("closed: <reason>"), and the connection is closed then. The window's
// handlers and listeners are in place before it's called: the core's first requests and events can come in the
// same chunk as the welcome, and a request with no handler yet is answered "unknown method".
export function clientHello(conn: Connection, hello: Omit<Hello, "t" | "protocol" | "build" | "subscribe">, build: string, timeoutMs: number): Promise<Welcome> {
  const answered = awaitHandshake<Welcome>(conn, timeoutMs, (f, resolve, reject) => {
    if (f.t === "refused") {
      const why = typeof f.reason === "string" ? shown(f.reason, 200) : "no reason"; // (the core's names each cut to 60)
      reject(new Error(`refused: ${why}`));
      conn.close(`refused: ${why}`);
    } else if (f.t !== "welcome") {
      conn.close(`a ${f.t} from the core`);
    } else if (typeof f.session !== "string" || typeof f.build !== "string" || typeof f.protocol !== "number") {
      conn.close("a malformed welcome");
    } else if (f.protocol !== PROTOCOL) {
      conn.close(`a welcome of protocol ${shown(f.protocol)} (the client's is ${PROTOCOL})`);
    } else if (f.build !== build) {
      conn.close(`a welcome of another build (the core's ${shown(f.build)}, the client's ${build})`);
    } else {
      resolve(f);
    }
  }, () => new Error(`no answer in ${timeoutMs} ms`));
  conn.send({ ...hello, t: "hello", protocol: PROTOCOL, build, subscribe: ["session"] });
  return answered;
}

// Why the core refuses this hello, if it does
function refusal(f: Hello, build: string): string | undefined {
  if (f.protocol !== PROTOCOL) return `protocol ${shown(f.protocol)} (the core's is ${PROTOCOL})`;
  // (release 2: a window of exactly the core's build only)
  if (f.build !== build) return `another build (the core's ${build}, the client's ${shown(f.build)})`;
  if (!CLIENTS.includes(f.client)) return `an unknown client ${JSON.stringify(shown(f.client))}`;
  const subscribe: unknown = f.subscribe;
  if (Array.isArray(subscribe)) {
    const unknown = subscribe.find((s) => typeof s !== "string" || !SUBSCRIPTIONS.includes(s));
    if (unknown !== undefined) return `an unknown subscription ${JSON.stringify(shown(unknown))}`;
  }
  if (!Array.isArray(subscribe) || subscribe.length !== 1) return "a hello that doesn't subscribe to [\"session\"]";
  const window: unknown = f.window;
  if (typeof f.settingsQuery !== "string" || typeof window !== "object" || window === null || Array.isArray(window)
    || typeof (window as { sessionId?: unknown }).sessionId !== "string") {
    return "a malformed hello";
  }
  return undefined;
}

// The core's side: resolves with the window's hello when it's of this protocol and build, a client and
// subscriptions this core knows, without answering it: the caller puts its handlers in place, then sends the
// welcome (welcome()). Otherwise it answers refused, closes and rejects Error("refused: <reason>"); a welcome or
// refusal where the hello should be is refused too. With no hello in timeoutMs the connection is closed: Error("no
// hello in <n> ms") (a request before the hello finds no handler, an event no listener: neither stands in for
// it); closed by the other end first, Error("closed: <reason>"). A hello that came before it was called (an await
// between making the connection and calling it) is still heard: the connection holds handshake frames for its
// first listener.
export function coreHello(conn: Connection, build: string, timeoutMs: number): Promise<Hello> {
  return awaitHandshake<Hello>(conn, timeoutMs, (f, resolve, reject) => {
    const why = f.t === "hello" ? refusal(f, build) : `a ${f.t} before the hello`;
    if (why === undefined) return resolve(f as Hello);
    reject(new Error(`refused: ${why}`));
    conn.send({ t: "refused", reason: why });
    conn.close(`refused: ${why}`);
  }, () => new Error(`no hello in ${timeoutMs} ms`));
}

export function welcome(conn: Connection, build: string, session: string): void {
  conn.send({ t: "welcome", protocol: PROTOCOL, build, session });
}
