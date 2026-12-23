// Whose program listens at an address of this computer: a loopback port is anyone's to take, so on a computer with
// several users another one's program may answer at your model server's address while yours isn't running, and would be
// sent its key, or offered as your own Ollama. The kernel's own lists say it (/proc/net/tcp and tcp6: each listening
// socket's address and user), two small reads before the address is asked.

import { readFile } from "node:fs/promises";
import { endianness, userInfo } from "node:os";

const LISTEN = "0A"; // (the state column's)
const ANY4 = [0, 0, 0, 0], ANY6 = new Array<number>(16).fill(0), ONE6 = [...ANY6.slice(1), 1];
const MAPPED = [...ANY6.slice(6), 255, 255]; // (what an IPv4 address follows in an IPv6 socket's)

/** Whether another ordinary user's program listens where a loopback hostname (URL's own: servers.ts isLoopback) and
 * port are asked. Not yours, a user of your own containers (/etc/subuid) or a system one (root's, a service's, nobody);
 * false too when nothing listens there or it can't be told (no /proc: not Linux) */
export async function anotherUsers(hostname: string, port: number, me = process.getuid?.(), proc = "/proc/net", subuid = "/etc/subuid"): Promise<boolean> {
  if (me === undefined) return false;
  const [v4, v6] = await Promise.all(["tcp", "tcp6"].map(async (f) => listening(await readFile(`${proc}/${f}`, "latin1").catch(() => ""), port)));
  const at4 = (ip: number[]): number[][] => [[...of(v4, ip), ...of(v6, [...MAPPED, ...ip])], [...of(v4, ANY4), ...of(v6, [...MAPPED, ...ANY4])], of(v6, ANY6)];
  const at6 = [of(v6, ONE6), of(v6, ANY6)];
  // (a socket at that very address is the one that answers, else one at any address)
  const asked = hostname === "localhost" ? [at4([127, 0, 0, 1]), at6] : hostname === "[::1]" ? [at6] : [at4(hostname.split(".").map(Number))];
  const theirs = asked.flatMap((ways) => ways.find((uids) => uids.length) ?? []).filter((uid) => uid !== me && ordinary(uid));
  if (!theirs.length) return false;
  const own = ownRanges(await readFile(subuid, "utf8").catch(() => ""), me);
  return theirs.some((uid) => !own.some(([from, count]) => uid >= from && uid < from + count));
}

// (below 1000: root and the system's; 61184 to 65519: systemd's DynamicUser= services; 65534: nobody, whom a container
// sees for each user it has no name for)
const ordinary = (uid: number): boolean => uid >= 1000 && !(uid >= 61184 && uid <= 65534);

// The sockets listening on the port: address (the file's hex) → their users
function listening(text: string, port: number): Map<string, number[]> {
  const out = new Map<string, number[]>();
  const end = `:${port.toString(16).toUpperCase().padStart(4, "0")}`;
  for (const line of text.split("\n")) {
    if (!line.includes(end)) continue;
    const [, local, , state, , , , uid] = line.trim().split(/\s+/);
    if (state !== LISTEN || !local.endsWith(end) || !/^\d+$/.test(uid ?? "")) continue;
    const address = local.slice(0, -end.length);
    out.set(address, [...(out.get(address) ?? []), Number(uid)]);
  }
  return out;
}

// Those at an address: the file has each 4 bytes of it as one number of this computer's byte order
function of(sockets: Map<string, number[]>, ip: number[]): number[] {
  const bytes = Buffer.from(ip);
  if (endianness() === "LE") bytes.swap32();
  return sockets.get(bytes.toString("hex").toUpperCase()) ?? [];
}

// The user numbers your own containers' users have on this computer (/etc/subuid: name or number:first:how many)
function ownRanges(text: string, me: number): [number, number][] {
  let name = "";
  try {
    name = userInfo().username;
  } catch {
    // (no name for this user)
  }
  return text.split("\n").map((l) => l.trim().split(":")).filter(([who, from, count]) => (who === String(me) || (!!name && who === name)) && /^\d+$/.test(from ?? "") && /^\d+$/.test(count ?? ""))
    .map(([, from, count]) => [Number(from), Number(count)]);
}
