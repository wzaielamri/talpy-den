// Old chats: the setting oldChats (with oldChatsDays) as cleanup.py keeps it, one choice for every agent and every copy of
// Talpy Den, and what the page under it shows (webview components/StoredChats.tsx: the app's settings page, VS Code's Old
// Chats tab): how many chats each agent has stored on a machine, their size, what a limit would free, and Delete Old
// Chats…, a run at once whatever the setting.
// - A change of the setting is taken in the window it was made in, one at a time, and asked first where it deletes sooner
//   than before, with what its first run deletes. The setting follows cleanup.py's choice (sync), which another copy may
//   have changed. It's for every agent's chats; one made before that, or by the Plasma widget, is for Claude's alone, and
//   nothing of another agent is deleted for it till you apply it to them (the page's Apply to Every Agent…).
// - The page's asks are checked here (storedAsk); a machine is read as the page asks, never on a timer.
// - Claude's chats cleanup.py deletes by itself (its daily run, --delete); the other agents' go through the core, which
//   asks the agents (agents/acp/deleteChats.ts): as you delete old ones, and once a day from the window that notifies
//   (daily), on this computer, then on each machine shown that answers.
// - A run goes by the choice it began with ("at", --choice): cleanup.py ends it before the next chat once a later choice
//   keeps chats longer.
// - Whether to keep every chat is asked once (keepAsk: the app's setup, else a notification), while nothing is set and
//   an agent that deletes chats by itself is here (Claude Code, Gemini CLI). A yes is for every agent's.

import type { ChatDeleter } from "./agents/acp/deleteChats";
import type { Backend } from "./agents/claudeCode/backend";
import { DEMO_ONLY } from "./clientWords";
import type { HostServices } from "./host";
import { noLinks } from "./notify";
import type { Settings } from "./settings";
import {
  type AgentsRun, bothRuns, byAgentText, chatsText, choiceOf, type CleanupCounts, cleanupOf, type CleanupOverride, type CleanupRun, type CleanupSetting, cleanupText, daysText,
  FOREVER_DAYS, keepsText, longerText, overridesNote, plansText, saidBy, sentence, stayedText, type StoredRow, type StoredUnused,
} from "./shared/oldChats";
import { hostLabel } from "./shared/model";
import type { AccountsOn, HostMessage, WebviewMessage } from "./shared/types";

export type StoredAsk = Extract<WebviewMessage, { type: "storedChats" }>;
export type StoredTold = Extract<HostMessage, { type: "storedChats" }>;
export type StoredOn = { rows: StoredRow[]; unused: StoredUnused[]; run: CleanupRun | null; others: AgentsRun | null; setting: CleanupSetting | null };

export const LIMITS = [30, 90, 365] as const; // (the days the page offers to delete by, with the setting's own)
const NO_AGENTS = "Only Claude Code's chats were deleted: the code for the other coding agents couldn't be loaded";
const HOST_ID = /^[^\s\0]{1,300}$/;
const STORED_MS = 300000; // (a machine's: every chat's files are looked at)
const DELETE_MS = 660000; // (cleanup.py waits 600 s for a host's)

const count = (v: unknown): number => (typeof v === "number" && Number.isFinite(v) && v > 0 ? v : 0);
const text = (v: unknown): string | undefined => (typeof v === "string" && v ? v : undefined);

// ---------------------------------------------------------------- cleanup.py's answers

export function cleanupSettingOf(r: Record<string, any> | null): CleanupSetting | null {
  return r && r.ok && (r.mode === "claude" || r.mode === "talpy") ? { mode: r.mode, days: Number(r.days) || 30, every: r.every === true } : null;
}

// risk: what Claude Code's own cleanup would delete once it's back; gemini: Gemini CLI's
export interface CleanupPreview {
  counts: CleanupCounts;
  overrides: CleanupOverride[];
  risk: { days: number; chats: number; plans: number } | null;
  gemini: { days: number; chats: number } | null;
}
export function cleanupPreviewOf(r: Record<string, any> | null): CleanupPreview | null {
  if (!r?.ok || !r.preview || typeof r.preview !== "object") return null;
  const risk = r.claudeRisk, gemini = r.geminiRisk;
  return {
    counts: r.preview,
    overrides: Array.isArray(r.overrides) ? r.overrides.filter((o: any) => typeof o?.path === "string").map((o: any) => ({ path: o.path, days: Number(o.days) || 0 })) : [],
    risk: risk && typeof risk === "object" ? { days: Number(risk.days) || 30, chats: count(risk.chats), plans: count(risk.plans) } : null,
    gemini: gemini && typeof gemini === "object" ? { days: Number(gemini.days) || 30, chats: count(gemini.chats) } : null,
  };
}

// The run of the other agents' chats, as it was noted (cleanup.py --others-ran)
export function agentsRunOf(r: any): AgentsRun | null {
  if (!r || typeof r !== "object" || !count(r.at) || !Array.isArray(r.agents)) return null;
  return {
    ok: r.ok === true, at: count(r.at), message: text(r.message), ...(r.longer ? { longer: r.longer } : {}),
    agents: r.agents.filter((a: any) => typeof a?.agent === "string").map((a: any) => ({
      agent: a.agent, name: text(a.name) ?? a.agent, chats: count(a.chats), bytes: count(a.bytes), problem: text(a.problem),
      ...(a.stay && typeof a.stay === "object" ? { stay: Object.fromEntries(Object.entries(a.stay).map(([why, n]) => [why, count(n)])) } : {}),
    })),
  };
}

// (added: the agents you added, by registry id: one of them is asked to delete its chats, where only it can)
export function storedOf(r: Record<string, any> | null, added: readonly string[] = []): StoredOn | null {
  if (!r?.ok || !Array.isArray(r.rows) || !Array.isArray(r.unused)) return null;
  const setting = r.setting && typeof r.setting === "object" ? cleanupSettingOf({ ...r.setting, ok: true }) : null;
  const rows = r.rows.filter((x: any) => typeof x?.agent === "string").map((x: any): StoredRow => {
    const cleans = setting?.mode === "talpy" && setting.every ? count(x.cleans) : 0;
    return {
      agent: x.agent, name: text(x.name), account: text(x.account), hidden: x.hidden === true, chats: count(x.chats), bytes: count(x.bytes), keeps: keepsText(text(x.cant), added.includes(x.agent)),
      ...(x.database === true ? { database: true } : {}), ...(text(x.unread) ? { unread: x.unread } : {}), ...(cleans ? { cleans } : {}), ...(count(x.undated) ? { undated: count(x.undated) } : {}),
    };
  });
  const deleted = new Map(rows.filter((x: StoredRow) => !x.keeps && x.name).map((x: StoredRow) => [x.agent, x.name!]));
  const unused = r.unused.filter((u: any) => count(u?.days)).map(({ others, ...u }: any): StoredUnused => {
    const of = (Array.isArray(others) ? others : []).filter((o: any) => deleted.has(o?.agent));
    const sum = (key: string) => of.reduce((t: number, o: any) => t + count(o[key]), 0), back = count(u.back) + sum("back");
    if (!sum("chats")) return { ...u, back };
    return { ...u, chats: count(u.chats) + sum("chats"), bytes: count(u.bytes) + sum("bytes"), back, ...(sum("worktrees") ? { worktrees: sum("worktrees") } : {}),
      by: [{ name: "Claude Code", chats: count(u.chats) + count(u.backgroundChats) }, ...of.flatMap((o: any) => (count(o.chats) ? [{ name: deleted.get(o.agent)!, chats: count(o.chats) }] : []))] };
  });
  return { rows, unused, run: r.run && typeof r.run === "object" ? r.run : null, others: agentsRunOf(r.others), setting };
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
  backend.cleanup(["--set", "talpy", String(FOREVER_DAYS), "--every", ...dirs], 120000);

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
  `${cleaningText(agents)}. Talpy Den can turn this off in ${agents.length > 1 ? "their" : "its"} settings and keep every agent's chats until you choose to delete them. ` +
  "You can change this later with the Old chats setting.";
export const KEPT_ALL = "Every agent's chats are kept. You can change this with the Old chats setting.";

// The notification, for one whose setup ran before it was asked there (the app), and in VS Code
export async function askToKeep(host: Pick<HostServices, "message">, backend: Pick<Backend, "cleanup">, dirs: string[]): Promise<void> {
  const ask = await keepAsk(backend, dirs);
  if (!ask) return;
  await keepAsked(backend); // (once, also when it's never answered)
  const pick = await host.message("info", noLinks(`${cleaningText(ask)}. Keep all your chats instead?`), undefined, "Keep All", "Not Now");
  if (pick !== "Keep All") return;
  const r = await keepAll(backend, dirs);
  if (r?.ok) void host.message("info", KEPT_ALL);
  else void host.message("warning", noLinks(`Old chats: ${saidBy(r, "the setting couldn't be changed")}`));
}

// ---------------------------------------------------------------- the page's asks

export function storedAsk(m: unknown): StoredAsk | null {
  if (!m || typeof m !== "object") return null;
  const r = m as Record<string, unknown>;
  if (r.type !== "storedChats") return null;
  const host = r.host === null ? null : typeof r.host === "string" && HOST_ID.test(r.host) ? r.host : undefined;
  if (host === undefined) return null;
  if (r.act === "load") return { type: "storedChats", act: "load", host };
  if (r.act === "apply") return host === null ? { type: "storedChats", act: "apply", host } : null;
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
  open(machine: string): readonly string[]; // the chats a window of this core shows there (Dashboard.openOn)
  deleter(): Pick<ChatDeleter, "old"> | null; // the other agents' chats deleted (its code loaded as it's first needed; null: it can't be)
}

export class OldChats {
  private chain: Promise<void> = Promise.resolve();
  private syncing = false; // (the settings changed by sync: not a choice of yours)
  private syncedAt = 0;
  private readonly last = new Map<string, StoredOn>(); // (each machine as it was read last)
  private claudeOnly = false; // (the choice is for Claude's chats alone, as it was read last)
  private readonly busy = new Set<string>(); // (the machines a run you asked for goes on on)

  constructor(private readonly p: OldChatsPorts) {}

  // The settings that changed, in the window they were changed in
  changed(keys: readonly string[]): void {
    const choice = keys.includes("oldChats");
    if (this.syncing || (!choice && !keys.includes("oldChatsDays"))) return;
    this.chain = this.chain.then(() => this.set(choice)).catch(() => undefined);
  }

  // The setting for every agent, asked first where it deletes something now that it didn't before
  private async sureOf(days: number, title: string, go: string): Promise<boolean> {
    const { host } = this.p;
    const [there, first] = await Promise.all([this.unusedAt(days), this.status(days)]);
    return go === await host.message("warning", title, {
      modal: true,
      detail: `${deletesText(there, "this computer", " now")} From then on, Talpy Den checks once a day, for every agent, also on the SSH hosts and ` +
        `containers shown. Deleted chats can't be restored. Starred, archived, open and queued chats are kept.${worktreesText(there)}` +
        (there?.longer ? ` ${longerText(there.longer, "this computer")}` : "") +
        (first?.overrides.length ? `\n\n${overridesNote(first.overrides)}` : ""),
    }, go);
  }

  private async status(days?: number): Promise<CleanupPreview | null> {
    return cleanupPreviewOf(await this.p.backend.cleanup(["--status", ...(days ? ["--days", String(days)] : []), ...this.p.settings.configDirArgs()], 120000));
  }

  // What the daily run at days deletes on this computer now, every agent's
  private async unusedAt(days: number): Promise<StoredUnused | undefined> {
    const got = storedOf(await this.p.backend.cleanup(["--stored", "--days", String(days), "--daily", ...this.p.settings.configDirArgs()], STORED_MS), this.added());
    return got?.unused.find((u) => u.days === days);
  }

  private added(): string[] {
    return Object.entries(this.p.settings.agents()).filter(([, on]) => on === true).map(([id]) => id);
  }

  private async take(want: CleanupSetting): Promise<void> {
    const { host, backend, settings } = this.p;
    const r = await backend.cleanup(["--set", ...(want.mode === "claude" ? ["claude"] : ["talpy", String(want.days), "--every"]), ...settings.configDirArgs()], 120000);
    if (r?.ok) void host.message("info", noLinks(`${r.message}.`));
    else void host.message("warning", noLinks(`Old chats: ${saidBy(r, "the setting couldn't be changed")}`));
    void this.sync();
    if (r && want.mode === "talpy" && want.days < FOREVER_DAYS) void this.daily(true);
  }

  // The page's Apply to Every Agent…: the choice as it is, made for Claude's chats alone, for every agent's
  private async applyToAll(): Promise<void> {
    const now = cleanupSettingOf(await this.p.backend.cleanup(["--setting"]));
    if (!now || now.mode !== "talpy" || now.every) return;
    const title = "Apply this choice to every agent?";
    const sure = now.days < FOREVER_DAYS ? await this.sureOf(now.days, title, "Apply")
      : "Apply" === await this.p.host.message("warning", title, {
        modal: true, detail: "Every agent's chats are kept until you delete them. Gemini CLI's own cleanup is turned off in its settings (general.sessionRetention).",
      }, "Apply");
    if (sure) await this.take(now);
  }

  // choice: the choice itself changed (else only the days: they never switch it, whatever the setting says, which
  // another window or Plasma may have left behind)
  private async set(choice: boolean): Promise<void> {
    const { host, backend, settings } = this.p;
    if (this.p.demo() || !host.focus.focused) return;
    const kept = await backend.cleanup(["--setting"]), unread = kept?.unread === true; // (cleanup.py's can't be read: any choice is a new one)
    const now = unread ? cleanupOf("notSet", 0) : cleanupSettingOf(kept);
    if (!now) return;
    if (!choice && (choiceOf(now) === "notSet" || settings.oldChats() !== "custom")) return;
    const want = cleanupOf(settings.oldChats(), settings.oldChatsDays());
    if (!unread && want.mode === now.mode && (want.mode === "claude" || want.days === now.days)) return;
    if (want.mode === "claude") {
      const back = await this.status();
      const risks = [
        ...(back?.risk && back.risk.chats + back.risk.plans > 0
          ? [`Claude Code deletes chats that haven't been used for ${daysText(back.risk.days)}: ${[back.risk.chats && chatsText(back.risk.chats), back.risk.plans && plansText(back.risk.plans)].filter((x) => x).join(" and ")}.`] : []),
        ...(back?.gemini?.chats ? [`Gemini CLI deletes chats that haven't been used for ${daysText(back.gemini.days)}: ${chatsText(back.gemini.chats)}.`] : []),
      ];
      if (risks.length) {
        const pick = await host.message("warning", "Stop keeping old chats?", {
          modal: true, detail: `Without this setting, agents delete old chats when they start, starred or not. On this computer:\n\n${risks.join("\n")}\n\nDeleted chats can't be restored.`,
        }, "Stop Keeping Them");
        if (pick !== "Stop Keeping Them") return void this.sync();
      }
    } else if (want.days < FOREVER_DAYS && (now.mode === "claude" || !now.every || want.days < now.days)
      && !(await this.sureOf(want.days, `Delete chats that haven't been used for ${daysText(want.days)}?`, "Delete"))) return void this.sync();
    await this.take(want);
  }

  // The other agents' old chats, once a day (--others-due says where it's due, and notes it, so one window asks for
  // each machine), while a limit is set for every agent. now: the limit was chosen in this window just now
  private dailyRuns = false;
  private dailyAgain = false; // (chosen while a run went on, which ends by it: what the new limit deletes goes after it)
  async daily(now = false): Promise<void> {
    if (this.p.demo() || (!now && ["notSet", "forever"].includes(this.p.settings.oldChats()))) return;
    if (this.dailyRuns) return void (this.dailyAgain ||= now);
    this.dailyRuns = true;
    try {
      const hosts = this.p.on().flatMap((o) => (o.host === null ? [] : [o.host]));
      const r = await this.p.backend.cleanup(["--others-due", ...(hosts.length ? ["--hosts", hosts.join(",")] : [])]);
      const due: unknown[] = r?.ok && Array.isArray(r.due) && count(r.days) ? r.due : [];
      for (const [i, m] of due.entries()) {
        // (chosen anew while the machine before was at it: no more by the choice of before)
        const now = i ? cleanupSettingOf(await this.p.backend.cleanup(["--setting"])) : null;
        if (i && !(now?.mode === "talpy" && now.every && now.days === count(r!.days))) return;
        if (typeof m === "string") await this.deleteOthers(m, count(r!.days), count(r!.at), true);
      }
    } catch {
      // (tomorrow again)
    } finally {
      this.dailyRuns = false;
    }
    if (!this.dailyAgain) return;
    this.dailyAgain = false;
    await this.daily(true);
  }

  // The other agents' chats not used for days deleted on a machine, and noted there as its last run. at: the choice's, as
  // the run began
  private async deleteOthers(machine: string, days: number, at: number, daily = false): Promise<AgentsRun> {
    const run = await this.p.deleter()?.old(machine, days, at, daily) ?? { ok: false, message: NO_AGENTS, agents: [] };
    await this.p.backend.cleanup(["--others-ran", JSON.stringify(run), ...on(machine || null)]);
    return run;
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
        others: got?.others ?? null, choice: this.p.settings.oldChats(), days: this.p.settings.oldChatsDays(),
        ...(this.claudeOnly ? { claudeOnly: true } : {}),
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
    if (ask.act === "apply") {
      await this.applyToAll();
      return tell(told(await this.read(null)));
    }
    if (!(await this.sure(ask))) return tell(told());
    const choice = await this.p.backend.cleanup(["--setting"]);
    if (!choice?.ok) return tell(told(ended(saidBy(choice, "The Old chats setting couldn't be read, so no chats were deleted"))));
    this.busy.add(id);
    tell(told());
    let problem: string | undefined;
    try {
      const open = this.p.open(id);
      const r = await this.p.backend.cleanup(["--delete", String(ask.days), "--choice", String(count(choice.at)), ...(open.length ? ["--open", open.join(",")] : []), ...on(ask.host), ...this.p.settings.configDirArgs()], DELETE_MS);
      if (r && typeof r.chats === "number") {
        // (then the other agents', a run that says what stayed)
        const others = await this.deleteOthers(id, ask.days, count(choice.at));
        const more = [stayedText(others), ...(!others.ok ? [`${(others.message ?? "").replace(/\.$/, "")}.`] : []), ...(r.ok ? [] : r.errors ?? [])].filter((x) => x);
        void this.p.host.message(more.length ? "warning" : "info", noLinks([sentence(cleanupText(bothRuns(r, others), true)) || "No chats were deleted.", ...more].join(" ")));
      }
      else problem = ended(saidBy(r, "The chats couldn't be deleted"));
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
    const got = storedOf(r, this.added());
    if (got) this.last.set(host ?? "", got);
    if (got?.setting) this.claudeOnly = got.setting.mode === "talpy" && !got.setting.every;
    return got ? text(r?.off) && ended(r!.off) : ended(saidBy(r, "The stored chats couldn't be read"));
  }

  private async sure(ask: Extract<StoredAsk, { act: "delete" }>): Promise<boolean> {
    const there = this.last.get(ask.host ?? "")?.unused.find((u) => u.days === ask.days);
    const pick = await this.p.host.message("warning", `Delete chats that haven't been used for ${daysText(ask.days)}?`, {
      modal: true,
      detail: `${deletesText(there, ask.host === null ? "this computer" : hostLabel(ask.host))} ` +
        `Deleted chats can't be restored. Starred, archived, open and queued chats are kept, and so are the chats of hidden accounts.${worktreesText(there)}`,
    }, "Delete");
    return pick === "Delete";
  }
}

const deletesText = (r: StoredUnused | undefined, place: string, when = ""): string => {
  const text = r ? cleanupText(r) : "deletes them for every agent", by = byAgentText(r?.by);
  return text ? `On ${place}, this ${text}${when}${by ? `: ${by}` : ""}.` : `On ${place}, no chats are deleted${when}.`;
};
const worktreesText = (r: StoredUnused | undefined): string =>
  r?.worktrees ? ` Mistral Vibe may also remove the ${r.worktrees === 1 ? "worktree it made for one of its chats" : `worktrees it made for ${r.worktrees} of its chats`}.` : "";
const ended = (words: string): string => words.replace(/\.?$/, ".");
const on = (host: string | null): string[] => (host === null ? [] : ["--host", host]);
