// Old chats: the setting oldChats (with oldChatsDays) as cleanup.py keeps it, one choice for every agent and every copy of
// Talpy Den, and what the page under it shows (webview components/StoredChats.tsx: the app's settings page, VS Code's Old
// Chats tab): how many chats each agent has stored on a machine, their size, what a limit would free, and Delete Old
// Chats…, a run at once whatever the setting.
// - A change of the setting is taken in the window it was made in, one at a time, and asked first where it deletes sooner
//   than before, with what its first run deletes. The setting follows cleanup.py's choice (sync), which another copy may
//   have changed.
// - The page's asks are checked here (storedAsk); a machine is read as the page asks, never on a timer.
// - Whether to keep every chat is asked once (keepAsk: the app's setup, else a notification), while nothing is set and
//   an agent that deletes chats by itself is here (Claude Code).

import type { Backend } from "./agents/claudeCode/backend";
import { DEMO_ONLY } from "./clientWords";
import type { HostServices } from "./host";
import { noLinks } from "./notify";
import type { Settings } from "./settings";
import {
  chatsText, choiceOf, type CleanupCounts, cleanupOf, type CleanupOverride, type CleanupRun, type CleanupSetting, cleanupText, daysText, FOREVER_DAYS, overridesNote,
  plansText, sentence, type StoredRow, type StoredUnused,
} from "./shared/oldChats";
import { hostLabel } from "./shared/model";
import type { AccountsOn, HostMessage, WebviewMessage } from "./shared/types";

export type StoredAsk = Extract<WebviewMessage, { type: "storedChats" }>;
export type StoredTold = Extract<HostMessage, { type: "storedChats" }>;
export type StoredOn = { rows: StoredRow[]; unused: StoredUnused[]; run: CleanupRun | null };

export const LIMITS = [30, 90, 365] as const; // (the days the page offers to delete by, with the setting's own)
const HOST_ID = /^[^\s\0]{1,300}$/;
const STORED_MS = 300000; // (a machine's: every chat's files are looked at)
const DELETE_MS = 660000; // (cleanup.py waits 600 s for a host's)

const count = (v: unknown): number => (typeof v === "number" && Number.isFinite(v) && v > 0 ? v : 0);
const text = (v: unknown): string | undefined => (typeof v === "string" && v ? v : undefined);

// ---------------------------------------------------------------- cleanup.py's answers

export function cleanupSettingOf(r: Record<string, any> | null): CleanupSetting | null {
  return r && r.ok && (r.mode === "claude" || r.mode === "talpy") ? { mode: r.mode, days: Number(r.days) || 30 } : null;
}

export interface CleanupPreview { counts: CleanupCounts; overrides: CleanupOverride[]; risk: { days: number; chats: number; plans: number } | null }
export function cleanupPreviewOf(r: Record<string, any> | null): CleanupPreview | null {
  if (!r?.ok || !r.preview || typeof r.preview !== "object") return null;
  const risk = r.claudeRisk;
  return {
    counts: r.preview,
    overrides: Array.isArray(r.overrides) ? r.overrides.filter((o: any) => typeof o?.path === "string").map((o: any) => ({ path: o.path, days: Number(o.days) || 0 })) : [],
    risk: risk && typeof risk === "object" ? { days: Number(risk.days) || 30, chats: count(risk.chats), plans: count(risk.plans) } : null,
  };
}

export function storedOf(r: Record<string, any> | null): StoredOn | null {
  if (!r?.ok || !Array.isArray(r.rows) || !Array.isArray(r.unused)) return null;
  const rows = r.rows.filter((x: any) => typeof x?.agent === "string").map((x: any): StoredRow => ({
    agent: x.agent, name: text(x.name), account: text(x.account), hidden: x.hidden === true, chats: count(x.chats), bytes: count(x.bytes), keeps: text(x.keeps),
  }));
  return { rows, unused: r.unused.filter((u: any) => count(u?.days)), run: r.run && typeof r.run === "object" ? r.run : null };
}

// ---------------------------------------------------------------- asked once

// The agents that delete chats by themselves here, and after how many days
export type SelfCleaning = { name: string; days: number }[];

// (null: no answer, or no reason to ask; again: asked before is no reason not to)
export async function keepAsk(backend: Pick<Backend, "cleanup">, dirs: string[], again = false): Promise<SelfCleaning | null> {
  const r = await backend.cleanup(["--ask", ...dirs]);
  if (!r?.ok || !Array.isArray(r.agents) || !(r.ask === true || (again && r.set === false))) return null;
  const agents = r.agents.filter((a: any) => typeof a?.name === "string" && a.name && count(a.days)).map((a: any) => ({ name: a.name as string, days: a.days as number }));
  return agents.length ? agents : null;
}
export const keepAsked = (backend: Pick<Backend, "cleanup">): Promise<unknown> => backend.cleanup(["--asked"]);
export const keepAll = (backend: Pick<Backend, "cleanup">, dirs: string[]): Promise<Record<string, any> | null> =>
  backend.cleanup(["--set", "talpy", String(FOREVER_DAYS), ...dirs], 120000);

// "Claude Code deletes chats that haven't been used for 30 days", "Claude Code and Gemini CLI delete…", or each with its own
export function cleaningText(agents: SelfCleaning): string {
  const [first, ...others] = agents;
  if (others.some((a) => a.days !== first.days))
    return `${first.name} deletes chats that haven't been used for ${daysText(first.days)}, ${others.map((a) => `${a.name} for ${daysText(a.days)}`).join(", ")}`;
  return `${[others.length ? agents.slice(0, -1).map((a) => a.name).join(", ") : "", agents[agents.length - 1].name].filter(Boolean).join(" and ")} ` +
    `${others.length ? "delete" : "deletes"} chats that haven't been used for ${daysText(first.days)}`;
}
export const KEEP_ALL_QUESTION = "Keep all your chats?";
export const keepAllDetail = (agents: SelfCleaning): string =>
  `${cleaningText(agents)}. Talpy Den can turn this off in ${agents.length > 1 ? "their" : "its"} settings, so chats are deleted only when you choose to. ` +
  "You can change this later with the Old chats setting.";
export const KEPT_ALL = "All chats are kept. You can change this with the Old chats setting.";

// The notification, for one whose setup ran before it was asked there (the app), and in VS Code
export async function askToKeep(host: Pick<HostServices, "message">, backend: Pick<Backend, "cleanup">, dirs: string[]): Promise<void> {
  const ask = await keepAsk(backend, dirs);
  if (!ask) return;
  await keepAsked(backend); // (once, also when it's never answered)
  const pick = await host.message("info", noLinks(`${cleaningText(ask)}. Keep all your chats instead?`), undefined, "Keep All", "Not Now");
  if (pick !== "Keep All") return;
  const r = await keepAll(backend, dirs);
  if (r?.ok) void host.message("info", KEPT_ALL);
  else void host.message("warning", noLinks(`Old chats: ${r?.message || "the setting couldn't be changed"}`));
}

// ---------------------------------------------------------------- the page's asks

export function storedAsk(m: unknown): StoredAsk | null {
  if (!m || typeof m !== "object") return null;
  const r = m as Record<string, unknown>;
  if (r.type !== "storedChats") return null;
  const host = r.host === null ? null : typeof r.host === "string" && HOST_ID.test(r.host) ? r.host : undefined;
  if (host === undefined) return null;
  if (r.act === "load") return { type: "storedChats", act: "load", host };
  if (r.act === "delete" && Number.isInteger(r.days) && (r.days as number) >= 1 && (r.days as number) < FOREVER_DAYS)
    return { type: "storedChats", act: "delete", host, days: r.days as number };
  return null;
}

export interface OldChatsPorts {
  host: HostServices;
  backend: Pick<Backend, "cleanup">;
  settings: Settings;
  demo(): boolean;
  on(): AccountsOn[]; // the machines the page offers (accounts.ts)
}

export class OldChats {
  private chain: Promise<void> = Promise.resolve();
  private syncing = false; // (the settings changed by sync: not a choice of yours)
  private syncedAt = 0;
  private readonly last = new Map<string, StoredOn>(); // (each machine as it was read last)
  private readonly busy = new Set<string>(); // (the machines a run you asked for goes on on)

  constructor(private readonly p: OldChatsPorts) {}

  // The settings that changed, in the window they were changed in
  changed(keys: readonly string[]): void {
    const choice = keys.includes("oldChats");
    if (this.syncing || (!choice && !keys.includes("oldChatsDays"))) return;
    this.chain = this.chain.then(() => this.set(choice)).catch(() => undefined);
  }

  // choice: the choice itself changed (else only the days: they never switch it, whatever the setting says, which
  // another window or Plasma may have left behind)
  private async set(choice: boolean): Promise<void> {
    const { host, backend, settings } = this.p;
    if (this.p.demo() || !host.focus.focused) return;
    const dirs = settings.configDirArgs();
    const now = cleanupSettingOf(await backend.cleanup(["--setting"]));
    if (!now) return;
    if (!choice && (choiceOf(now) === "notSet" || settings.oldChats() !== "custom")) return;
    const want = cleanupOf(settings.oldChats(), settings.oldChatsDays());
    if (want.mode === now.mode && (want.mode === "claude" || want.days === now.days)) return;
    const preview = async (days?: number) => cleanupPreviewOf(await backend.cleanup(["--status", ...(days ? ["--days", String(days)] : []), ...dirs], 120000));
    if (want.mode === "claude") {
      const risk = (await preview())?.risk;
      if (risk && risk.chats + risk.plans > 0) {
        const pick = await host.message("warning", "Stop keeping old chats?", {
          modal: true,
          detail: `Without this setting, Claude Code deletes chats that haven't been used for ${daysText(risk.days)}, starred or not, when it starts. ` +
            `On this computer that's ${[risk.chats && chatsText(risk.chats), risk.plans && plansText(risk.plans)].filter((x) => x).join(" and ")}. They can't be restored.`,
        }, "Stop Keeping Them");
        if (pick !== "Stop Keeping Them") return void this.sync();
      }
    } else if (want.days < FOREVER_DAYS && (now.mode === "claude" || want.days < now.days)) {
      const first = await preview(want.days);
      const pick = await host.message("warning", `Delete chats that haven't been used for ${daysText(want.days)}?`, {
        modal: true,
        detail: `${deletesText(first?.counts, "this computer", " now")} From then on, Talpy Den checks once a day, for every agent, also on the SSH hosts and ` +
          "containers shown. Deleted chats can't be restored. Starred, open and queued chats are kept." +
          (first?.overrides.length ? `\n\n${overridesNote(first.overrides)}` : ""),
      }, "Delete");
      if (pick !== "Delete") return void this.sync();
    }
    const r = await backend.cleanup(["--set", ...(want.mode === "claude" ? ["claude"] : ["talpy", String(want.days)]), ...dirs], 120000);
    if (r?.ok) void host.message("info", noLinks(`${r.message}.`));
    else void host.message("warning", noLinks(`Old chats: ${r?.message || "the setting couldn't be changed"}`));
    void this.sync();
  }

  // As the window gets the focus, at most once a minute
  focused(): void {
    if (Date.now() - this.syncedAt > 60000) void this.sync();
  }

  // The settings show the choice cleanup.py keeps
  async sync(): Promise<void> {
    if (this.p.demo()) return;
    this.syncedAt = Date.now();
    const now = cleanupSettingOf(await this.p.backend.cleanup(["--setting"]).catch(() => null));
    if (!now) return;
    const { host, settings } = this.p, choice = choiceOf(now);
    this.syncing = true;
    try { // (the days first: a change of the choice read with the days of before could set those)
      if (choice === "custom" && now.days !== settings.oldChatsDays()) await host.settings.update("oldChatsDays", now.days, "global");
      if (choice !== settings.oldChats() || settings.oldChatsOlder()) await host.settings.update("oldChats", choice, "global");
    } catch {
      // (it can't be written: the settings stay as they are)
    } finally {
      this.syncing = false;
    }
  }

  // The page's ask, told to the page that asked
  async hear(ask: StoredAsk, tell: (m: StoredTold) => void): Promise<void> {
    const id = ask.host ?? "";
    const told = (problem?: string, reading = false): StoredTold => {
      const got = this.last.get(id);
      return {
        type: "storedChats", host: ask.host, on: this.p.on(), rows: got?.rows ?? null, unused: got?.unused ?? [], run: got?.run ?? null,
        choice: this.p.settings.oldChats(), days: this.p.settings.oldChatsDays(),
        busy: this.busy.has(id), reading, ...(problem ? { problem } : {}),
      };
    };
    if (this.p.demo()) return tell(told(DEMO_ONLY));
    if (ask.host !== null && !this.p.on().some((o) => o.host === ask.host)) return tell(told(`${hostLabel(ask.host)} isn't connected.`));
    if (this.busy.has(id)) return tell(told());
    if (ask.act === "load") {
      tell(told(undefined, true));
      return tell(told(await this.read(ask.host)));
    }
    if (!(await this.sure(ask))) return tell(told());
    this.busy.add(id);
    tell(told());
    let problem: string | undefined;
    try {
      const r = await this.p.backend.cleanup(["--delete", String(ask.days), ...on(ask.host), ...this.p.settings.configDirArgs()], DELETE_MS);
      if (r && typeof r.chats === "number") {
        void this.p.host.message(r.ok ? "info" : "warning", noLinks([sentence(cleanupText(r, true)) || "No chats were deleted.", ...(r.ok ? [] : r.errors ?? [])].join(" ")));
      }
      else problem = r?.message || "The chats couldn't be deleted.";
      problem = (await this.read(ask.host)) ?? problem;
    } finally {
      this.busy.delete(id);
    }
    tell(told(problem));
  }

  // A machine read anew: what went wrong, if it did
  private async read(host: string | null): Promise<string | undefined> {
    const own = this.p.settings.oldChats() === "custom" ? [this.p.settings.oldChatsDays()] : [];
    const days = [...new Set([...LIMITS, ...own])].sort((a, b) => a - b).join(",");
    const r = await this.p.backend.cleanup(["--stored", "--days", days, ...on(host), ...this.p.settings.configDirArgs()], STORED_MS);
    const got = storedOf(r);
    if (got) this.last.set(host ?? "", got);
    return got ? undefined : r?.message || "The stored chats couldn't be read.";
  }

  private async sure(ask: Extract<StoredAsk, { act: "delete" }>): Promise<boolean> {
    const there = this.last.get(ask.host ?? "")?.unused.find((u) => u.days === ask.days);
    const pick = await this.p.host.message("warning", `Delete chats that haven't been used for ${daysText(ask.days)}?`, {
      modal: true,
      detail: `${deletesText(there, ask.host === null ? "this computer" : hostLabel(ask.host))} ` +
        "Deleted chats can't be restored. Starred, open and queued chats are kept, and so are the chats of hidden accounts.",
    }, "Delete");
    return pick === "Delete";
  }
}

const deletesText = (r: CleanupCounts | undefined, place: string, when = ""): string => {
  const text = r ? cleanupText(r) : "deletes them for every agent";
  return text ? `On ${place}, this ${text}${when}.` : `On ${place}, no chats are deleted${when}.`;
};
const on = (host: string | null): string[] => (host === null ? [] : ["--host", host]);
