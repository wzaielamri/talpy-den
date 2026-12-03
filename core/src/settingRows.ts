// The app's settings page's rows the core fills in (schema.ts choicesFrom, actions, system; VS Code's page never asks):
// - Phone device: its choices, the phones KDE Connect paired (jump.py --phone-devices), and Send a Test, a message to
//   the phone picked (jump.py --phone), as the Plasma widget's Notifications page has them;
// - Keyboard answers: whether pane.py's two global shortcuts are on (pane.py --shortcuts status|on|off: Plasma's,
//   on KDE only), its value the desktop's, never the settings file's: one switch for it here and in the widget;
// - SSH hosts: Pick SSH Hosts and Containers…, the session's pickHosts.
// The page asks (settingRow: load as the row comes into view, which for a row with buttons only, SSH hosts, just tells
// whether one runs; run for a button, set for a system row's switch) and every page is told the row as it is then, all
// of it (settingRow: its choices, its value, what the last ask came to, whether one runs). Nothing is asked again
// unless the page asks; one ask of a row runs at a time. What a choice means, what a button does and what a system row
// is are decided here, never on the page. A page's message is checked before anything runs.

import type { Backend } from "./agents/claudeCode/backend";
import { type SettingAction, type SettingSpec, specOf } from "./app/schema";
import type { HostServices } from "./host";
import { isKde } from "./platform/linux/desktop";
import type { SessionCall } from "./session";
import { settingsOf } from "./settings";
import type { HostMessage, SettingChoice, WebviewMessage } from "./shared/types";

// The test message Send a Test sends (the widget's words)
export const PHONE_TEST_TEXT = "Talpy Den: this is how chats that need you will show up here.";
// The phone choices' words (the widget's): every paired phone, one that isn't reachable, one set that isn't paired any
// more; and one set while the list isn't known (KDE Connect not there, or the list still coming)
export const ANY_PHONE = "Every paired phone that's reachable";
const NOT_REACHABLE = " (not reachable now)";
const NOT_PAIRED = "A phone no longer paired";
const PICKED = "The phone picked";
const SENDING = "Sending…";
const KEYS_UNKNOWN = "Couldn't ask about keyboard answers";

const PHONES_MS = 30000;   // (kdeconnect-cli waits up to 10 s for each of its two lists)
const TEST_MS = 60000;
const KEYS_MS = 30000;

export type RowAsk = Extract<WebviewMessage, { type: "settingRow" }>;
type RowTold = Extract<HostMessage, { type: "settingRow" }>;
type Row = Omit<RowTold, "type" | "key">;

// A page's settingRow, as one the core takes: a setting's key and an ask it has (load, run with one of its actions' ids,
// set with true or false); else null
export function rowAsk(m: unknown): RowAsk | null {
  if (!m || typeof m !== "object") return null;
  const r = m as Record<string, unknown>;
  if (r.type !== "settingRow" || typeof r.key !== "string" || !specOf(r.key)) return null;
  if (r.act === "load") return { type: "settingRow", key: r.key, act: "load" };
  if (r.act === "run" && (r.id === "phoneTest" || r.id === "pickHosts")) return { type: "settingRow", key: r.key, act: "run", id: r.id };
  if (r.act === "set" && typeof r.value === "boolean") return { type: "settingRow", key: r.key, act: "set", value: r.value };
  return null;
}

export class SettingRows {
  private readonly rows = new Map<string, Row>(); // (each row as last told)
  private readonly running = new Set<string>(); // (the rows an ask runs for)

  // host: the window (its settings, its environment: KDE or not); post: every page told a row; run: a call of the
  // window's session (pickHosts)
  constructor(
    private readonly host: HostServices,
    private readonly backend: Backend,
    private readonly post: (m: HostMessage) => void,
    private readonly run: (call: SessionCall) => Promise<void>,
  ) {}

  // A page's ask: done once its row is told what it came to (an ask of a row that isn't one of these, or one while
  // another runs for the row, does nothing)
  async hear(m: RowAsk): Promise<void> {
    const ask = rowAsk(m);
    const spec = ask ? specOf(ask.key) : undefined;
    if (!ask || !spec) return;
    // (a row with buttons and nothing else to load: whether one of its asks runs, even while it does, so a page that
    // was told busy by a session gone since, or never told, is told how it is)
    if (ask.act === "load" && !spec.choicesFrom && !spec.system) {
      if (spec.actions?.length) this.tell(spec.key, { busy: this.running.has(spec.key) });
      return;
    }
    if (this.running.has(spec.key)) return;
    if (spec.kdeOnly && !isKde(this.host.environment.variables)) return;
    const work = this.work(spec, ask);
    if (!work) return;
    this.running.add(spec.key);
    try {
      await work();
    } catch (error) {
      this.host.log.warn(`settings: ${spec.key}'s ${ask.act} failed: ${(error as Error).message}`);
      this.tell(spec.key, { busy: false });
    } finally {
      this.running.delete(spec.key);
    }
  }

  // What an ask does for this row, or undefined: none it takes
  private work(spec: SettingSpec, ask: RowAsk): (() => Promise<void>) | undefined {
    switch (ask.act) {
      case "load":
        if (spec.choicesFrom === "phones") return () => this.phones(spec.key);
        if (spec.system && spec.key === "keyboardAnswers") return () => this.keyboardAnswers(spec.key, "status");
        return undefined;
      case "run": {
        const action: SettingAction | undefined = spec.actions?.find((a) => a.id === ask.id);
        if (action?.id === "phoneTest") return () => this.phoneTest(spec.key);
        if (action?.id === "pickHosts") return () => this.pickHosts(spec.key);
        return undefined;
      }
      case "set":
        if (spec.system && spec.key === "keyboardAnswers") return () => this.keyboardAnswers(spec.key, ask.value ? "on" : "off");
        return undefined;
    }
  }

  // Every page told the row, as it is now with change
  private tell(key: string, change: Row): void {
    const row = { ...this.rows.get(key), ...change };
    this.rows.set(key, row);
    this.post({ type: "settingRow", key, ...row });
  }

  // The phones KDE Connect paired, as the drop-down's choices: every reachable one first, then each one by its name (one
  // that isn't reachable now says so), then the one set if it isn't paired any more. While they come, the list as it was
  // (at first: the one set)
  private async phones(key: string): Promise<void> {
    const set = settingsOf(this.host).phoneDevice();
    const any: SettingChoice = { value: "", label: ANY_PHONE };
    this.tell(key, { busy: true, said: "", choices: this.rows.get(key)?.choices ?? [any, ...(set ? [{ value: set, label: PICKED }] : [])] });
    const r = await this.backend.action("jump.py", ["--phone-devices"], PHONES_MS);
    const devices = r.ok ? r.devices ?? [] : [];
    const now = settingsOf(this.host).phoneDevice(); // (as it is once they came)
    const choices: SettingChoice[] = [any, ...devices.map((d) => ({ value: d.id, label: d.reachable ? d.name : d.name + NOT_REACHABLE }))];
    if (now && !devices.some((d) => d.id === now)) choices.push({ value: now, label: r.ok ? NOT_PAIRED : PICKED });
    this.tell(key, { busy: false, said: r.ok ? "" : r.message || "Couldn't ask KDE Connect", choices });
  }

  // Send a Test: the widget's message to the phone picked (none: every paired one that's reachable); what it came to
  private async phoneTest(key: string): Promise<void> {
    this.tell(key, { busy: true, said: SENDING });
    const device = settingsOf(this.host).phoneDevice();
    const r = await this.backend.action("jump.py", ["--phone", PHONE_TEST_TEXT, ...(device ? ["--device", device] : [])], TEST_MS);
    this.tell(key, { busy: false, said: r.message || (r.ok ? "Sent" : "Couldn't send it") });
  }

  // Keyboard answers: whether they're on (status), or turned on or off, then whether they're on now; what turning them
  // came to (pane.py's words) under the row
  private async keyboardAnswers(key: string, how: "status" | "on" | "off"): Promise<void> {
    this.tell(key, { busy: true, said: "" });
    let said = "";
    if (how !== "status") {
      const r = await this.backend.pane(["--shortcuts", how], KEYS_MS);
      said = String(r.message ?? "");
    }
    const s = await this.backend.pane(["--shortcuts", "status"], KEYS_MS);
    const on = s.ok === true && typeof s.on === "boolean" ? s.on : undefined;
    this.tell(key, { busy: false, said: on === undefined ? said || KEYS_UNKNOWN : said, ...(on === undefined ? {} : { value: on }) });
  }

  // Pick SSH Hosts and Containers…: the session's picker (what it picks is written to sshHosts, which the page is told
  // as any setting); the row busy while it's open
  private async pickHosts(key: string): Promise<void> {
    this.tell(key, { busy: true });
    try {
      await this.run({ call: "pickHosts" });
    } finally {
      this.tell(key, { busy: false });
    }
  }
}
