// The app's New chat dialog while it's open: its form (shared/newChat.ts), told again whenever what can start changes: a
// machine answers with its agents, a model is starred. Claude's accounts are the caller's; the other agents' entries are
// read as the search has them now (agents/newChat.ts entries), so this file needs none of their code.

import { Emitter } from "./events";
import type { NewChatForms } from "./host";
import { hostLabel } from "./shared/model";
import { type NewChatEntry, type NewChatForm, type NewChatMachine, starOf } from "./shared/newChat";

// Where the other agents' entries come from: the ones ready now, the machines looked at, and what's still to come there
export interface OtherAgents {
  entries(): NewChatEntry[];
  machines: readonly string[];
  noteOn(machine: string): string;
}

// What it opens on: an entry (by its id), a machine, or (neither) the default
export interface OpensOn { entry?: string; machine?: string }

export class NewChatDialogForms implements NewChatForms {
  last: NewChatForm;
  private readonly changed = new Emitter<NewChatForm>();
  readonly onDidChange = this.changed.event;

  constructor(private readonly base: Pick<NewChatForm, "title" | "plan" | "task" | "fixed" | "place">, private readonly claude: () => NewChatEntry[],
              private readonly others: OtherAgents | undefined, private readonly opensOn: OpensOn,
              private readonly star_: (entry: NewChatEntry, model: string, on: boolean) => Promise<void>) {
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
    const all = [...this.claude(), ...(this.others?.entries() ?? [])];
    const ids = [...new Set([...(this.others?.machines ?? [""]), ...all.map((e) => e.machine)])];
    const machines: NewChatMachine[] = ids.map((id) => ({ id, label: id ? hostLabel(id) : "This computer", note: this.others?.noteOn(id) ?? "" }));
    const entries = ids.flatMap((m) => all.filter((e) => e.machine === m));
    const on = this.opensOn;
    const there = on.machine === undefined ? entries : entries.filter((e) => e.machine === on.machine);
    const opens = entries.find((e) => e.id === on.entry)
      ?? there.find((e) => e.isDefault && e.machine === (on.machine ?? "")) ?? there.find((e) => e.machine === (on.machine ?? ""))
      ?? there.find((e) => e.isDefault) ?? there[0];
    return { ...this.base, machines, entries, entry: opens?.id ?? "", machine: opens?.machine ?? on.machine ?? "" };
  }
}
