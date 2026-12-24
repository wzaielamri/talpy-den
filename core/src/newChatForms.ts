// The New Chat dialog while it's open: its form (shared/newChat.ts), told again whenever what can start changes: a
// machine answers with its agents, an account comes in, a model is starred. What it listed and can't start any more
// stays listed, with why (gone), till it can again: it may be the one picked. Claude's accounts are the caller's; the
// other agents' entries are read as the search has them now (agents/newChat.ts entries), so this file needs none of
// their code.

import { Emitter } from "./events";
import type { NewChatForms } from "./host";
import { hostLabel } from "./shared/model";
import { type NewChatEntry, type NewChatForm, type NewChatMachine, listed, opensOnOf, starOf } from "./shared/newChat";

// Where the other agents' entries come from: the ones ready now, the machines looked at (as they are now), and what's
// still to come there
export interface OtherAgents {
  entries(): NewChatEntry[];
  readonly machines: readonly string[];
  noteOn(machine: string): string;
  adaptersOn(machine: string): string; // (which of its agents wait for their adapters: "Codex needs its adapter…")
}

// What it opens on: an entry (by its id: a function's, while it isn't known yet, ""), a machine, or (neither) the
// default. One asked for that isn't listed yet: none, on its machine, till it is (never another in its place)
// not: the entry it doesn't open on while another is ready there (the chat's own, for Continue With…). Where the default
// is the one used last: last, those, newest first, and added, the agent added last (its settings' key), for none used yet
export interface OpensOn { entry?: string | (() => string); machine?: string; not?: string; last?: readonly string[]; added?: string }

export class NewChatDialogForms implements NewChatForms {
  last: NewChatForm;
  private readonly changed = new Emitter<NewChatForm>();
  readonly onDidChange = this.changed.event;
  typed?: (task: unknown) => void; // (where the task typed is kept, should the dialog go: its caller's)

  constructor(private readonly base: Pick<NewChatForm, "title" | "plan" | "task" | "fixed" | "place" | "inPlace" | "kept">, private readonly claude: () => NewChatEntry[],
              private readonly others: OtherAgents | undefined, private readonly opensOn: OpensOn,
              private readonly star_: (entry: NewChatEntry, model: string, on: boolean) => Promise<void>,
              private readonly gone: (entry: NewChatEntry) => string) {
    this.last = this.made();
  }

  // What changed since, if anything the dialog shows did
  tell(): void {
    const next = this.made();
    if (JSON.stringify(next) === JSON.stringify(this.last)) return;
    this.last = next;
    this.changed.fire(next);
  }

  // A model starred in the dialog's list, or not any more
  star(raw: unknown): void {
    const s = starOf(raw, this.last);
    if (s) void this.star_(s.entry, s.model, s.on).then(() => this.tell(), () => undefined);
  }

  dispose(): void {
    this.changed.dispose();
  }

  private made(): NewChatForm {
    const last = this.last as NewChatForm | undefined; // (none yet: as it's made)
    const all = [...this.claude(), ...(this.others?.entries() ?? [])];
    // (one that can't start any more: where it was, after the one before it)
    last?.entries.forEach((e, i) => {
      if (all.some((x) => x.id === e.id)) return;
      all.splice(all.findIndex((x) => x.id === last.entries[i - 1]?.id) + 1, 0, { ...e, problem: this.gone(e), pending: undefined });
    });
    const ids = [...new Set([...(this.others?.machines ?? [""]), ...all.map((e) => e.machine)])];
    const on = this.opensOn;
    const entries = ids.flatMap((m) => listed(all.filter((e) => e.machine === m), on.last));
    const machine = on.machine ?? "";
    const opens = on.entry !== undefined ? this.asked(entries, on.entry) : this.byDefault(entries, last?.entry);
    const shown = opens?.machine ?? machine;
    const waits = on.entry !== undefined && !opens ? "Checking…" : "";
    const machines: NewChatMachine[] = [...new Set([...ids, shown])]
      .map((id) => {
        const needs = this.others?.adaptersOn(id);
        return { id, label: id ? hostLabel(id) : "This computer", note: this.others?.noteOn(id) || (id === shown ? waits : ""), ...(needs ? { needs } : {}) };
      });
    return { ...this.base, machines, entries, entry: opens?.id ?? "", machine: shown };
  }

  private asked(entries: readonly NewChatEntry[], entry: string | (() => string)): NewChatEntry | undefined {
    const id = typeof entry === "function" ? entry() : entry;
    return entries.find((e) => e.id === id);
  }

  // The default agent on the machine asked for (this computer), or the one used last (on any, none asked for; one that's
  // ready only later, only where it opened already), with none yet the one opensOnOf says there; else the one it opened on
  // (one to leave out: only while no other is ready); else as opensOnOf says
  private byDefault(entries: readonly NewChatEntry[], was: string | undefined): NewChatEntry | undefined {
    const { machine, not, last, added } = this.opensOn;
    const ready = entries.filter((e) => !e.problem);
    const used = last?.flatMap((id) => ready.find((e) => e.id === id && id !== not && (machine === undefined || e.machine === machine)) ?? [])
      .find((e) => !was || e.id === was || e.machine === (machine ?? ""));
    if (used) return used;
    const on = opensOnOf(ready, machine, not, added);
    const opened = entries.find((e) => e.id === was);
    if (on && (((last ? !opened?.problem : on.isDefault) && on.machine === (machine ?? "")) || was === not)) return on;
    return opened ?? on;
  }
}
