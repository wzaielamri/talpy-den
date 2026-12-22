// GitHub Copilot's plan usage on each machine, which its agent doesn't tell: asked of GitHub through its own command,
// gh, as you're signed in with it there (agentlimits.py), and kept by the agents' rows (rows.ts) for Copilot's groups.
// Nothing shows where gh isn't there or isn't signed in

import type { Group, Limits, LimitWindow } from "../../shared/types";

export const COPILOT = "acp:github-copilot-cli";
const MINUTE = 60_000;
export const IDLE_MS = 60 * MINUTE; // numbers this old are asked for again though no chat works there
const AGAIN_MS = MINUTE; // (never sooner than this after the last ask)
const FAILED_MS = [5, 10, 20, 40, 60].map((m) => m * MINUTE); // after one that failed, and the next…

interface Kept {
  login: string;
  limits: Limits | null; // (none yet, or nothing to show there)
  askedAt: number;
  failed: number; // (in a row)
  asking: boolean;
  worked: boolean; // a chat of its worked there, as last made
  wanted: boolean; // a turn ended, or you clicked Refresh: asked for again as soon as may be
}

// ask: agentlimits.py's answer on a machine ("": this computer); minutes: Fetch plan usage older than (0: only on
// Refresh); reaches: whether the machine is asked at all (a host that doesn't answer, or whose plan usage is off, isn't)
export interface CopilotLimitsPorts {
  ask(machine: string): Promise<unknown>;
  minutes(): number;
  reaches(machine: string): boolean;
  disposed(): boolean;
  update(): void;
}

export class CopilotLimits {
  private readonly kept = new Map<string, Kept>(); // by machine

  constructor(private readonly p: CopilotLimitsPorts) {}

  // Copilot's group on a machine with its plan's usage, as last read there; asked for again when it's time
  put(g: Group, machine: string, now: number): void {
    const k = this.kept.get(machine) ?? { login: "", limits: null, askedAt: 0, failed: 0, asking: false, worked: false, wanted: false };
    this.kept.set(machine, k);
    const works = g.sessions.some((s) => s.state === "working");
    if (k.worked && !works && this.p.minutes() > 0 && !k.failed) k.wanted = true;
    k.worked = works;
    if (this.due(k, now) && this.p.reaches(machine)) void this.read(k, machine, now);
    if (!k.limits?.windows.length) return;
    g.limits = { ...k.limits, windows: k.limits.windows.map((w) => (over(w, now) ? { ...w, pct: 0, used: 0, reset: true } : w)) };
    if (k.login) g.limitsLogin = k.login;
  }

  // Refresh: every machine's asked for again
  refresh(): void {
    for (const k of this.kept.values()) k.wanted = true;
  }

  // The hosts taken off the list are forgotten
  forgetHosts(shown: readonly string[]): void {
    for (const m of [...this.kept.keys()]) if (m && !shown.includes(m)) this.kept.delete(m);
  }

  private due(k: Kept, now: number): boolean {
    const age = now - k.askedAt;
    if (k.asking || age < AGAIN_MS) return false;
    if (k.wanted) return true;
    const minutes = this.p.minutes();
    if (minutes <= 0) return false;
    if (k.failed) return age >= FAILED_MS[Math.min(k.failed, FAILED_MS.length) - 1];
    if (k.limits?.windows.some((w) => over(w, now) && k.askedAt < w.resetsAt!)) return true;
    return age >= (k.worked ? minutes * MINUTE : IDLE_MS);
  }

  private async read(k: Kept, machine: string, now: number): Promise<void> {
    Object.assign(k, { asking: true, askedAt: now, wanted: false });
    const answer = readAnswer(await this.p.ask(machine).catch(() => null));
    k.asking = false;
    if (this.p.disposed() || this.kept.get(machine) !== k) return;
    if (!answer) {
      k.failed++; // (what it said before stays, with its age)
      return;
    }
    const had = !!k.limits?.windows.length;
    Object.assign(k, { failed: answer.limits ? 0 : FAILED_MS.length, login: answer.login, limits: answer.limits });
    if (had || answer.limits?.windows.length) this.p.update();
  }
}

// (its time to reset is over: nothing of the new month is known yet)
function over(w: LimitWindow, now: number): boolean {
  return !!w.resetsAt && w.resetsAt <= now;
}

const finite = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);

// agentlimits.py's answer: the login gh is signed in with and its limits (null: no gh there, or not signed in); null
// for none (not reached, or GitHub couldn't be asked)
export function readAnswer(raw: unknown): { login: string; limits: Limits | null } | null {
  const a = raw && typeof raw === "object" ? (raw as Record<string, any>) : {};
  if (a.ok !== true) return a.why === "no-gh" || a.why === "signed-out" ? { login: "", limits: null } : null;
  const windows: LimitWindow[] = (Array.isArray(a.limits?.windows) ? a.limits.windows : []).flatMap((w: Record<string, unknown> | null) =>
    w && typeof w.key === "string" && typeof w.label === "string" && finite(w.pct)
      ? [{ key: w.key, label: w.label, pct: w.pct, resetsAt: finite(w.resetsAt) ? w.resetsAt : null, reset: false,
           ...(finite(w.used) && finite(w.total) && typeof w.unit === "string" ? { used: w.used, total: w.total, unit: w.unit } : {}) }]
      : []);
  return { login: typeof a.login === "string" ? a.login.slice(0, 100) : "", limits: { updatedAt: finite(a.limits?.updatedAt) ? a.limits.updatedAt : Date.now(), windows } };
}
