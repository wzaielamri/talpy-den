// What you allowed other coding agents, for the Permissions tab: your yeses to start one (consent.ts), and GitHub
// Copilot's own Always allow list on each machine (its permissions-config.json, read and written there by week.py: no
// other agent's list is documented), each taken back one by one.
//
// Copilot reads its list as a chat starts and writes it as you allow things, so a rule goes out of the file only while
// no Copilot runs there, or when you said to do it anyway:
// - Talpy Den's own Copilot there is ended first (AcpHost.without: none starts till the file is written); one with
//   nothing at work without a question. With chats at work you're asked: stop them, or wait till they're done. A wait
//   is this core's, not a window's (Waits): it goes on with every page closed, and is forgotten as the agents' host ends.
// - One outside Talpy Den (week.py looks for it there) is never stopped: you're asked to end it, or to go on anyway;
//   the list is read once more BACK_MS after that, and a rule that came back is said.
// Nothing is stopped or asked for a rule that isn't in the list as it is now.

import { acpId, isAcp, type AgentId } from "../../agents";
import { Emitter, type Disposable } from "../../events";
import { hostLabel, plural } from "../../shared/model";
import type { PermsData, RuleNote, RuleWait, WeekGrant } from "../../shared/types";
import { agentInfo } from "../info";
import { Consent, RISKY_ENV, type ListedYes } from "./consent";
import type { AcpChatView, AcpHost } from "./host";
import { machineOf } from "./machine";
import { COPILOT_CLI } from "./registry";
import { nameOf } from "./status";

export const COPILOT = acpId(COPILOT_CLI);
export const STOP_AND_REVOKE = "Stop and Revoke";
export const WHEN_DONE = "When They're Done";
export const CHECK_AGAIN = "Check Again";
export const REVOKE_ANYWAY = "Revoke Anyway";
export const BACK_MS = 10000;
const HELPER_MS = 90000;
const NAMED = 5; // chats a question names
const USED_MS = 5000, USED_STEP_MS = 100; // a request of the host's to the agent (its list of chats, a start): waited for
const NAME = "GitHub Copilot";

export type Answer = { ok: boolean; message: string }; // (message "": you canceled, or it waits)

// week.py's look at Copilot's list on a machine, and its answer to a revoke
interface Look { ok: boolean; message: string; running: boolean | null; rules: { id: string; title: string }[]; where: string; problem: string }

export interface AgentRulesPorts {
  helper(argv: string[], timeoutMs: number): Promise<Record<string, unknown> | null>; // (Backend.helperJson)
  host(): AcpHost | undefined; // the agents' host, once made (none made here)
  ask(text: string, detail: string, ...buttons: string[]): Promise<string | undefined>; // a modal question; undefined: Cancel
  consentFile: string;
  waits?: Waits; // (a test's own)
  backMs?: number; // (a test's shorter)
}

interface Waiting extends RuleWait {
  heard: Disposable;
  timer?: NodeJS.Timeout;
  soon: boolean;
}

const same = (id: string, machine: string) => (w: { id: string; host: string }) => w.id === id && w.host === machine;

// The revokes that wait for Copilot's chats to be done, and how they (and those done anyway) went: one of each core, so
// every window's Permissions tab shows them
export class Waits {
  private list: Waiting[] = [];
  private said: RuleNote[] = [];
  private readonly emitter = new Emitter<void>();
  readonly onChange = this.emitter.event;

  get waits(): RuleWait[] {
    return this.list.map(({ id, host, chats }) => ({ id, host, chats }));
  }

  get notes(): RuleNote[] {
    return [...this.said];
  }

  /** revoke run once none of Copilot's chats on the machine works any more (its answer kept as a note; null: one began
   * again, so it waits on). Its host's end forgets it */
  add(id: string, machine: string, host: AcpHost, revoke: () => Promise<Answer | null>): void {
    this.cancel(id, machine);
    const at = machineOf(machine);
    const check = () => {
      if (w.soon || !this.list.includes(w)) return;
      w.soon = true;
      setImmediate(async () => {
        const chats = host.atWorkThere(at, COPILOT).length;
        if (chats !== w.chats) {
          w.chats = chats;
          this.emitter.fire();
        }
        if (!chats && this.list.includes(w)) {
          clearTimeout(w.timer);
          if (host.usedThere(at, COPILOT)) w.timer = setTimeout(check, 1000).unref(); // (its end isn't told)
          else {
            const answer = await revoke().catch((e: unknown): Answer => ({ ok: false, message: messageOf(e) }));
            if (answer && this.list.includes(w)) {
              this.drop(w);
              if (answer.message) this.note({ id, host: machine, ...answer });
              else this.emitter.fire();
            } else if (answer === null) w.timer = setTimeout(check, 1000).unref();
          }
        }
        w.soon = false;
      });
    };
    const w: Waiting = { id, host: machine, chats: host.atWorkThere(at, COPILOT).length, soon: false, heard: host.events(check) };
    this.list.push(w);
    this.emitter.fire();
    check();
  }

  cancel(id: string, machine: string): boolean {
    const w = this.list.find(same(id, machine));
    if (!w) return false;
    this.drop(w);
    this.emitter.fire();
    return true;
  }

  has(id: string, machine: string): boolean {
    return this.list.some(same(id, machine));
  }

  note(n: RuleNote): void {
    this.said = [...this.said.filter((s) => s.host !== n.host), n];
    this.emitter.fire();
  }

  /** What was said of the machine is old once another of its rules is revoked */
  clear(machine: string): void {
    if (!this.said.some((n) => n.host === machine)) return;
    this.said = this.said.filter((n) => n.host !== machine);
    this.emitter.fire();
  }

  private drop(w: Waiting): void {
    clearTimeout(w.timer);
    w.heard.dispose();
    this.list = this.list.filter((x) => x !== w);
  }
}

let ofThisCore: Waits | undefined;

export class AgentRules {
  private readonly consent: Consent;
  readonly waits: Waits;

  constructor(private readonly p: AgentRulesPorts) {
    this.consent = new Consent(p.consentFile);
    this.waits = p.waits ?? (ofThisCore ??= new Waits());
  }

  /** Your yeses to start an agent, as the tab's lines */
  yeses(): WeekGrant[] {
    return this.consent.list().map(yesLine);
  }

  /** The tab's data with Copilot's list on each machine (week.py's "copilot") among its lines, and your yeses */
  merged(data: PermsData): PermsData {
    const at = <T extends { granted?: WeekGrant[]; agentNotes?: string[] }>(source: T): T => {
      const { copilot, ...rest } = source as T & { copilot?: unknown };
      const { granted, notes } = listOf(copilot);
      return { ...rest, granted: [...(source.granted ?? []), ...granted], ...(notes.length ? { agentNotes: notes } : {}) } as unknown as T;
    };
    const yeses = this.yeses();
    return { ...at(data), ...(data.hosts ? { hosts: data.hosts.map(at) } : {}), ...(yeses.length ? { yeses } : {}) };
  }

  /** What the page asked taken back: a yes (machine ""), or a rule of Copilot's list on the machine */
  async revoke(id: string, machine: string): Promise<Answer> {
    const yes = machine === "" ? this.consent.list().find((y) => y.id === id) : undefined;
    if (yes) {
      try {
        const done = this.consent.revoke(id);
        return done ? { ok: true, message: `Revoked: ${yesLine(yes).title}` } : { ok: false, message: "That permission was already revoked" };
      } catch (e) {
        return { ok: false, message: `the permissions you gave couldn't be written: ${messageOf(e)}` };
      }
    }
    this.waits.clear(machine);
    try {
      return (await this.copilots(id, machine, { stop: new Set() })) ?? { ok: false, message: "" };
    } catch (e) {
      return { ok: false, message: messageOf(e) };
    }
  }

  // agreed: the chats you said to stop; anyway: also with a Copilot outside. waited: the agents' host of one that
  // waited, with no one there to answer (null while a chat works again; nothing changed where you'd have to be asked)
  private async copilots(id: string, machine: string, agreed: { stop: Set<string>; anyway?: boolean }, waited?: AcpHost): Promise<Answer | null> {
    const ask = !waited, began = waited ?? this.p.host();
    const at = machineOf(machine);
    const on = machine ? `on ${hostLabel(machine)}` : "on this computer";
    let look = await this.look(machine);
    let wait = false;
    for (;;) {
      if (!look.ok || look.problem) return { ok: false, message: look.problem || look.message || "no answer" };
      const rule = look.rules.find((r) => r.id === id);
      if (!rule) return { ok: false, message: `That rule isn't in ${look.where} any more` };
      const host = this.p.host();
      if (began && host !== began) return { ok: false, message: "Talpy Den is closing" }; // (the agents' host went meanwhile)
      const working = () => (host?.atWorkThere(at, COPILOT) ?? []).filter((c) => !agreed.stop.has(c.key));
      const now = working();
      if (now.length && !wait) {
        if (!ask) return null;
        const pick = await this.p.ask(`${plural(now.length, `%1 chat with ${NAME} is`, `%1 chats with ${NAME} are`)} at work ${on}`, atWorkDetail(now), STOP_AND_REVOKE, WHEN_DONE);
        if (pick === STOP_AND_REVOKE) for (const c of now) agreed.stop.add(c.key);
        else if (pick === WHEN_DONE) wait = true;
        else return null;
        continue;
      }
      if (look.running !== false && !agreed.anyway) {
        if (!ask) return { ok: false, message: `“${rule.title}” is still allowed: ${look.running ? `${NAME} also runs outside Talpy Den there` : CANT_TELL}. Revoke it again to choose.` };
        const pick = await this.p.ask(look.running ? `${NAME} also runs outside Talpy Den ${on}` : CANT_TELL, look.running ? OUTSIDE : MAY_RUN, CHECK_AGAIN, REVOKE_ANYWAY);
        if (pick === CHECK_AGAIN) look = await this.look(machine);
        else if (pick === REVOKE_ANYWAY) agreed.anyway = true;
        else return null;
        continue;
      }
      if (wait && host && now.length) {
        this.waits.add(id, machine, host, () => this.copilots(id, machine, { stop: new Set(), anyway: agreed.anyway }, host));
        return null;
      }
      wait = false; // (they were done as you answered)
      if (host && !(await this.unused(host, machine))) return { ok: false, message: `${NAME} is starting, or signing in, there: try again in a moment` };
      if (!ask && !this.waits.has(id, machine)) return null; // (canceled as it was about to)
      const write = (names: string[]) => this.p.helper(argvOf(machine, names, "--revoke", id, ...(agreed.anyway ? ["--anyway"] : [])), HELPER_MS);
      const r = host ? await host.without(at, COPILOT, () => !working().length && !host.usedThere(at, COPILOT) && (ask || this.waits.has(id, machine)), write) : await write([]);
      if (host && r === null && working().length + Number(host.usedThere(at, COPILOT))) continue; // (one began meanwhile)
      const running = runningOf(r?.running);
      const ok = r?.ok === true;
      if (!ok && r?.outside === true && !agreed.anyway) {
        look = { ...look, running };
        continue;
      }
      if (ok && running !== false) this.lookBack(id, machine, rule.title);
      return { ok, message: typeof r?.message === "string" && r.message ? r.message : ok ? `Revoked: ${rule.title}` : "the helper gave no answer" };
    }
  }

  // No request of the host's own to Copilot there under way (USED_MS at most: a list is read within it)
  private async unused(host: AcpHost, machine: string): Promise<boolean> {
    for (const end = Date.now() + USED_MS; host.usedThere(machineOf(machine), COPILOT); ) {
      if (Date.now() > end) return false;
      await new Promise((done) => setTimeout(done, USED_STEP_MS));
    }
    return true;
  }

  private async look(machine: string): Promise<Look> {
    const r = await this.p.helper(argvOf(machine, this.p.host()?.namesThere(machineOf(machine), COPILOT) ?? []), HELPER_MS);
    const list = r?.copilot && typeof r.copilot === "object" ? (r.copilot as Record<string, unknown>) : null;
    const text = (v: unknown) => (typeof v === "string" ? v : "");
    return {
      ok: r?.ok === true && !!list, message: text(r?.message), running: runningOf(r?.running), where: text(list?.where), problem: text(list?.problem),
      rules: (Array.isArray(list?.rules) ? list.rules : []).flatMap((x: Record<string, unknown>) => (typeof x?.id === "string" ? [{ id: x.id, title: text(x.title) }] : [])),
    };
  }

  // A rule taken out while a Copilot outside ran (or may have): is it back?
  private lookBack(id: string, machine: string, title: string): void {
    setTimeout(() => {
      void this.look(machine).then((look) => {
        if (look.rules.some((r) => r.id === id))
          this.waits.note({ id, host: machine, ok: false, message: `“${title}” came back: a ${NAME} that runs there wrote its list again. End it there, then revoke the rule again.` });
      }, () => undefined);
    }, this.p.backMs ?? BACK_MS).unref();
  }
}

const CANT_TELL = "Talpy Den can't tell whether Copilot runs there";
const OUTSIDE = "In a terminal or in VS Code. It may write its list again as it was, and the rule would come back. End it there, then Check Again. Talpy Den doesn't stop it.";
const MAY_RUN = "One that runs may write its list again as it was, and the rule would come back.";

// Copilot's list as week.py read it on a machine, as the tab's lines, and what of it isn't listed
function listOf(copilot: unknown): { granted: WeekGrant[]; notes: string[] } {
  if (!copilot || typeof copilot !== "object") return { granted: [], notes: [] };
  const { rules, problem, more, where } = copilot as Record<string, unknown>;
  return {
    granted: (Array.isArray(rules) ? (rules as WeekGrant[]) : []).map((r) => ({ ...r, shared: false, added: false, agent: COPILOT, agentName: NAME })),
    notes: [
      ...(typeof problem === "string" && problem ? [`${NAME}'s own rules aren't listed: ${problem}.`] : []),
      ...(more === true ? [`${where} also has ${NAME}'s approvals for more than one repository. Talpy Den doesn't list them.`] : []),
    ],
  };
}

function atWorkDetail(chats: readonly AcpChatView[]): string {
  const names = chats.slice(0, NAMED).map((c) => `“${nameOf(c)}”`);
  const more = chats.length > NAMED ? `\nand ${chats.length - NAMED} more` : "";
  return `${names.join("\n")}${more}\n\nA rule can only be taken out while ${NAME} doesn't run there. Stopped chats keep their history and go on with your next message.`;
}

function argvOf(machine: string, names: readonly string[], ...more: string[]): string[] {
  return ["week.py", "--agent", COPILOT_CLI, ...more, ...names.flatMap((n) => ["--own", n]), ...(machine ? ["--on", machine] : [])];
}

const runningOf = (v: unknown): boolean | null => (typeof v === "boolean" ? v : null);
const messageOf = (e: unknown): string => (e instanceof Error ? e.message : String(e));

// A yes as a line: what may start, and that it counts everywhere
function yesLine(y: ListedYes): WeekGrant {
  const agent = acpId(y.agent) as AgentId;
  const name = isAcp(agent) ? agentInfo(agent).name : y.agent;
  const risky = y.env.filter((k) => RISKY_ENV.test(k));
  const env = risky.length ? `${risky.join(", ")} set` : "";
  const title = y.path ? `Start ${name} from ${y.path}`
    : y.kind === "npx" || y.kind === "uvx" ? `Run ${name} with ${y.kind}${env ? `, with ${env}` : ""}` : `Start ${name} with ${env}`;
  return {
    id: y.id, kind: "start", value: y.path ?? y.kind, title, place: `Talpy Den, on every machine${y.version && !y.path ? ` (version ${y.version})` : ""}`,
    where: "", shared: false, added: false, change: `makes Talpy Den ask you again before it starts ${name} that way`, agent, agentName: name,
  };
}
