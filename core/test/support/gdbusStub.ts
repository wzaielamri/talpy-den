// A gdbus of a test's own (notifications.test.ts, agentNotices.test.ts): what the desktop's notifications
// (core/src/platform/linux/notifications.ts) run, standing in for the session bus's notification server. Nothing here
// reaches the session bus or shows anything on the desktop.

import * as fs from "node:fs";
import * as path from "node:path";
import { testEnvironment } from "./modes";

export interface Stub { bin: string; signals: string; calls(): string[][]; env: NodeJS.ProcessEnv }

// A gdbus that notes each run's arguments (one line each, \x1f between them); its Notify calls answer ids 7, 8, 9…
// (one that replaces an id: that id, as the spec says), unless the test wrote a failure (half a second late while the
// test wrote slow, and id n's only once it removed hold-n); GetCapabilities answers a server's list, with inline-reply
// once the test wrote inline; CloseNotification answers nothing, and notes the id it closed as it's done (half a second
// late while the test wrote slow-close: a close cut off on its way notes none). Its monitor notes its pid, says what
// gdbus monitor says first, then follows signals (and ends with its parent). env: the test environment with this bin
// first on PATH.
// One run at a time notes its arguments and takes its id (flock), so the calls' ids follow their order, as a server
// never gives two calls one id: two Notify calls on their way at once, under load, once read the same id, and every id
// the test named after them was off by one
export function stubGdbus(): Stub {
  const bin = fs.mkdtempSync(path.join(testEnvironment().root, "gdbus-"));
  const signals = path.join(bin, "signals");
  const argv = path.join(bin, "argv");
  fs.writeFileSync(signals, "");
  fs.writeFileSync(argv, "");
  fs.writeFileSync(path.join(bin, "gdbus"), [
    "#!/bin/sh",
    `exec 9>> '${bin}/lock'; flock 9`,
    `{ for a in "$@"; do printf '%s\\037' "$a"; done; printf '\\n'; } >> '${argv}'`,
    'case "$1" in',
    `  call) if [ -f '${bin}/fail' ]; then echo 'Error: GDBus.Error:org.freedesktop.DBus.Error.ServiceUnknown: The name is not activatable' >&2; exit 1; fi`,
    '        case "$8" in',
    `          *.GetCapabilities) exec 9>&-; if [ -f '${bin}/inline' ]; then echo "(['actions', 'body', 'body-markup', 'inline-reply', 'persistence'],)";`,
    "                             else echo \"(['actions', 'body', 'body-markup', 'persistence'],)\"; fi; exit 0 ;;",
    `          *.CloseNotification) exec 9>&-; if [ -f '${bin}/slow-close' ]; then sleep 0.5; fi; printf '%s\\n' "$9" >> '${bin}/closed'; echo '()'; exit 0 ;;`,
    "        esac",
    '        r=${10#uint32 }',
    `        if [ "$r" != 0 ]; then n=$r; else n=$(cat '${bin}/id' 2>/dev/null || echo 6); n=$((n + 1)); echo "$n" > '${bin}/id'; fi; exec 9>&-`,
    `        if [ -f '${bin}/slow' ]; then sleep 0.5; fi`,
    `        while [ -f '${bin}/hold-'$n ]; do sleep 0.02; done`, // (the answer of id n held while the test holds it)
    `        echo "(uint32 $n,)" ;;`,
    `  monitor) exec 9>&-; echo $$ > '${bin}/monitor-pid'`,
    "           echo 'Monitoring signals on object /org/freedesktop/Notifications owned by org.freedesktop.Notifications'",
    "           echo 'The name org.freedesktop.Notifications is owned by :1.42'",
    `           exec tail --pid="$PPID" -n +1 -f '${signals}' ;;`,
    "  *) exit 1 ;;",
    "esac",
  ].join("\n") + "\n", { mode: 0o755 });
  // (whole lines only: a run writes its line a word at a time, and a line read while it's written would be cut short)
  const calls = () => fs.readFileSync(argv, "utf8").split("\n").slice(0, -1).filter(Boolean).map((line) => line.split("\x1f").slice(0, -1));
  return { bin, signals, calls, env: { ...process.env, PATH: `${bin}${path.delimiter}${process.env.PATH}` } };
}

export const callsOf = (stub: Stub, method: string) => stub.calls().filter((args) => args[0] === "call" && args[7] === `org.freedesktop.Notifications.${method}`);
export const notifyCalls = (stub: Stub) => callsOf(stub, "Notify");
export const closeCalls = (stub: Stub) => callsOf(stub, "CloseNotification").map((args) => args[8]);
// A button's click as gdbus monitor says it: key, the button's place ("0": the first), as the keys the last Notify of
// that id gave its buttons (nth: that Notify's, where the ids started over), each with the notification's own word (any
// other key, as "default": as it is)
export const invoked = (stub: Stub, id: number, key: string, nth?: number): string => {
  let last = 6;
  const calls = notifyCalls(stub);
  const of = nth === undefined ? calls.filter((args) => (Number(args[9].slice("uint32 ".length)) || ++last) === id).at(-1) : calls[nth];
  const own = new RegExp(`'([0-9a-f]{16}-${key})'`).exec(of?.[13] ?? "")?.[1];
  return `/org/freedesktop/Notifications: org.freedesktop.Notifications.ActionInvoked (uint32 ${id}, '${own ?? key}')\n`;
};
// Notify's actions without their keys' words
export const plainKeys = (actions: string): string => actions.replace(/\b[0-9a-f]{16}-(?=\d)/g, "");
// (the closes done: each to its end, none cut off on its way)
export const closesDone = (stub: Stub): string[] => {
  try {
    return fs.readFileSync(path.join(stub.bin, "closed"), "utf8").split("\n").filter(Boolean);
  } catch {
    return [];
  }
};
