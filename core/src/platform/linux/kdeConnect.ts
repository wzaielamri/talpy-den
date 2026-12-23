// A text to your phone through KDE Connect, on a connection of the core's own to the session bus: kdeconnect-cli takes
// it on its command line only, which every user of the computer can read while it runs (a chat's name, what it asks, a
// reply's line). As kdeconnect-cli's --ping-msg: sendPing of the phone's ping plugin

import type { Answer, PhoneDevice } from "../../agents/claudeCode/backend";
import { SessionBus } from "./dbus";

const SERVICE = "org.kde.kdeconnect";
const PING_MS = 15000;

// targets: the phones it goes to (jump.py's: the one picked, else every paired one that's reachable), asked for once
// there's a connection. null: no session bus to connect to
export async function pingPhones(text: string, targets: () => Promise<Answer>, env: Readonly<NodeJS.ProcessEnv>,
                                 connect: typeof SessionBus.connect = SessionBus.connect): Promise<Answer | null> {
  const bus = await connect(env, () => undefined);
  if (!bus) return null;
  try {
    const found = await targets();
    if (!found.ok) return found;
    const sent: string[] = [];
    for (const d of found.devices ?? []) if (await ping(bus, d, text)) sent.push(d.name);
    return sent.length ? { ok: true, message: `Sent to ${sent.join(", ")}` } : { ok: false, message: "KDE Connect couldn't send it" };
  } finally {
    bus.dispose();
  }
}

async function ping(bus: SessionBus, d: PhoneDevice, text: string): Promise<boolean> {
  try {
    const r = await bus.call(SERVICE, `/modules/kdeconnect/devices/${d.id}/ping`, `${SERVICE}.device.ping`, "sendPing", "s", [text], PING_MS);
    return r.type === "return";
  } catch {
    return false; // (no answer, or an id that's no object's)
  }
}
