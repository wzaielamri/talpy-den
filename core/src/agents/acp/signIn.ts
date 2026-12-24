// Signing in to a coding agent from a window (actions.ts agentSignIn: New Chat's Sign In…, the Agents page's), made as
// the first sign-in is asked for (its code is the agents', loaded then)

import type { AcpAgentId } from "../../agents";
import type { Dashboard } from "../../dashboard";
import type { HostServices } from "../../host";
import { noLinks } from "../../notify";
import type { TerminalHandle, TerminalPort } from "../../ports";
import { hostWhere, showControls, wordList } from "../../shared/model";
import { linkLine } from "../../shared/pane";
import type { Place } from "../../terminal";
import { agentInfo } from "../info";
import { keyStepOf, type AuthAction, type SignInLink } from "./auth";
import { RISKY_ENV } from "./consent";
import type { AcpHost } from "./host";
import { AGENT_PATH, lineInWindow, type Machine } from "./machine";
import { forClient } from "./opencode";

// What a sign-in asks of the window's actions: the window, its dashboard's line; where a machine's terminal runs
// (place) and its command line for an SSH host's (sshLine: terminal.ts terminalLine's); this window's terminals (the
// app's desktop terminal's end isn't seen: app); whether the window's session ended; a failure said (failSaying:
// logged in other words)
export interface SignInPorts {
  host: HostServices;
  dash: Pick<Dashboard, "setActionInfo" | "isVisible">;
  place(host?: string): Place;
  sshLine(place: Place, command: string): string;
  terminals: Pick<TerminalPort, "run" | "onDidClose">;
  app(): boolean;
  disposed(): boolean;
  fail(message: string): void;
  failSaying(message: string, logged: string): void;
}

// What a terminal's command sets, said before its yes: the variables' names, those that change how programs start apart
function setsSaid(env: Record<string, string>): string {
  const names = Object.keys(env), risky = names.filter((k) => RISKY_ENV.test(k));
  if (!names.length) return "";
  return `\n\nIt sets ${wordList(names)}.${risky.length ? ` ${wordList(risky)} ${risky.length === 1 ? "changes" : "change"} how programs start.` : ""}`;
}

export class AgentSignIns {
  private readonly linksShown = new Set<() => void>(); // (a sign-in's link prompts shown: each declined at dispose)

  constructor(private readonly p: SignInPorts) {}

  // Signing in to a coding agent (its id) on a machine (host: an SSH host or a container; none: this computer), one of
  // the ways its process there offered (AcpHost.signInActions, by methodId: what runs is the core's, never a page's),
  // through the agents' host (acp).
  // - agent: the agent signs in itself (its browser opens); a link it asks to open meanwhile is shown first, to open.
  //   With an API key, where the agent keeps one itself: how, first (auth.ts keyStepOf), and its own command in a
  //   terminal for it (Open Terminal, which shows the command).
  // - terminal: its command in Talpy Den's terminal for the machine (a host's or a container's as a chat's, closing
  //   once the command ended well, as a host's login does), after your yes to the command (shown with its control
  //   characters escaped) and the variables it sets ("… change how programs start" for those that do). The agent's
  //   processes there are retired as it opens and again as it closes (AcpHost.signIn), so its next start reads the
  //   new sign-in (the app's desktop terminal's end isn't seen: as it opens does).
  // - env: what to set (Talpy Den doesn't keep it).
  // A failure may hold the agent's words: said, never logged. quiet: what it came to is answered alone, for the page that
  // asked to say. Done in every case: a link shown meanwhile is declined
  // as this window's session ends (dispose), and the host's sign-in has a time limit.
  async run(acp: AcpHost, id: AcpAgentId, methodId: string, host?: string, quiet = false): Promise<{ ok: boolean; message: string }> {
    const name = agentInfo(id).name;
    const machine: Machine = host ? { kind: "remote", ident: host } : { kind: "here" };
    const a = acp.signInActions(machine, id).find((x) => x.methodId === methodId);
    if (!a) {
      const message = `${name} doesn't offer that sign-in anymore.`;
      if (!quiet) this.p.fail(message);
      return { ok: false, message };
    }
    if (a.kind === "terminal") {
      const run = "Run";
      const asked = await this.p.host.message("warning", `Sign in to ${name} in a terminal${host ? ` ${hostWhere(host)}` : ""}?`,
        { modal: true, detail: `It runs:\n${showControls(a.shown)}${setsSaid(a.env)}` }, run);
      if (asked !== run || this.p.disposed()) return { ok: false, message: "" };
      return this.inTerminal(acp, id, machine, a, host, quiet);
    }
    const key = keyStepOf(id, a, () => acp.lastLaunch(machine, id));
    if (key) {
      const terminal = "Open Terminal", go = "Continue";
      const asked = await this.p.host.message("info", `Sign in to ${name} with an API key`, {
        modal: true, detail: `${key.how} (see Coding agents → An API key, in the documentation).\n\nIf the key is there already, choose Continue.${
          key.own ? `\n\nOpen Terminal runs:\n${showControls(key.own.shown)}${setsSaid(key.own.env)}` : ""}`,
      }, ...(key.own ? [terminal] : []), go);
      if (this.p.disposed()) return { ok: false, message: "" };
      if (asked === terminal && key.own) return this.inTerminal(acp, id, machine, key.own, host, quiet);
      if (asked !== go) return { ok: false, message: "" };
    }
    const r = await acp.signIn(machine, id, a, a.kind === "agent" ? (l) => this.signInLink(name, l) : undefined);
    if (this.p.disposed()) return r; // (the window's gone)
    if (!r.ok) {
      const message = forClient(r.message, this.p.host.environment.client), logged = `Signing in to ${name} didn't work.`;
      if (quiet) this.p.host.log.warn(logged);
      else this.p.failSaying(message, logged);
      return { ok: false, message };
    }
    if (quiet) return r;
    if (a.kind === "agent") this.p.dash.setActionInfo(`Signed in to ${name}.`);
    else {
      this.p.dash.setActionInfo(r.message);
      if (!this.p.dash.isVisible()) void this.p.host.message("info", noLinks(r.message));
    }
    return r;
  }

  // A sign-in's command run in Talpy Den's terminal for the machine (you said yes to it)
  private async inTerminal(acp: AcpHost, id: AcpAgentId, machine: Machine, a: Extract<AuthAction, { kind: "terminal" }>, host: string | undefined, quiet: boolean): Promise<{ ok: boolean; message: string }> {
    const place = this.p.place(host);
    // (closes once its command ended well; stays when it didn't, with what it said: the line here for a host's or a
    // container's, the command there on the PATH an agent's start finds it on there, AGENT_PATH, which drops an SSH
    // agent's socket and an X display first, its ssh forwarding neither: the command may be a package's. The
    // window's own host's or container's terminal runs it there, in the home folder: lineInWindow)
    const line = place.kind === "ssh" ? this.p.sshLine(place, AGENT_PATH + a.shown)
      : place.kind === "windowHost" ? lineInWindow(a.shown) : a.shown;
    let terminal: TerminalHandle;
    try {
      terminal = await this.p.terminals.run(`agent-sign-in|${host ?? ""}|${id}|${a.methodId}`, "sign in", `${line} && exit`,
        place.kind === "ssh" ? { kind: "local" } : place, { private: true, agent: agentInfo(id).name });
    } catch (e) {
      const message = `Couldn't open a terminal: ${e instanceof Error ? e.message : String(e)}`;
      if (!quiet) this.p.fail(message);
      return { ok: false, message };
    }
    const restart = (): void => void acp.signIn(machine, id, a);
    restart();
    // (the app's desktop terminal's end isn't seen; a window gone as it opened waits for none)
    if (!this.p.app() && !this.p.disposed()) this.whenClosed(terminal, restart);
    return { ok: true, message: "" };
  }

  // A link an agent asks to open as it signs in (its device code's page, the code in its message): shown (its
  // message's lines as lines, any other control character escaped, as the link's), opened with your Open. Whether it
  // opened: not, once this window's session ended (dispose) or the sign-in did (l.over: done, timed out), whatever the
  // window does with its prompt
  private async signInLink(name: string, l: SignInLink): Promise<boolean> {
    if (this.p.disposed()) return false;
    const open = "Open";
    const message = l.message.split(/\r\n?|\n/).map(showControls).join("\n");
    const detail = [message, `${linkLine(l.url)}\n${showControls(l.url)}`].filter(Boolean).join("\n\n"); // (its host on its own first)
    let gone!: () => void;
    const ended = new Promise<undefined>((done) => (gone = () => done(undefined)));
    this.linksShown.add(gone);
    try {
      const over = l.over?.then(() => undefined, () => undefined) ?? ended;
      const asked = await Promise.race([this.p.host.message("info", `${name} asks you to open a page to sign in.`, { modal: true, detail }, open), ended, over]);
      return asked === open && !this.p.disposed() && (await this.p.host.openExternal(l.url));
    } finally {
      this.linksShown.delete(gone);
    }
  }

  // done once terminal closes (by you, or as its command ended); one listener for them all, made with the first and
  // let go of with the last
  private closing?: { dispose(): void };
  private readonly onClosed = new Map<TerminalHandle, () => void>();
  private whenClosed(terminal: TerminalHandle, done: () => void): void {
    this.onClosed.set(terminal, done);
    this.closing ??= this.p.terminals.onDidClose((closed) => {
      const then = this.onClosed.get(closed);
      if (!then) return;
      this.onClosed.delete(closed);
      if (!this.onClosed.size) {
        this.closing?.dispose();
        this.closing = undefined;
      }
      then();
    });
  }

  /** This window's session ended: a sign-in's link prompt still shown is declined, terminals' ends aren't waited for */
  dispose(): void {
    for (const gone of [...this.linksShown]) gone();
    this.closing?.dispose();
    this.closing = undefined;
    this.onClosed.clear();
  }
}
