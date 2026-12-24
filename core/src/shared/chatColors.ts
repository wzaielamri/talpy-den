// A chat's one colour, everywhere it shows: its row's bar, its Talpy, the filter. The one you gave it in its menu
// (marks.json: model.ts chatMark), which also tints its row and frames its Talpy Chat; else one it gets by itself while
// it runs (giveColors), kept as long as it's listed.

import { chatMark, markIdOf } from "./model";
import { CHAT_COLORS, type ChatColor, type Session, type ShownColor, type Status } from "./types";

// Their names and values, the same on every theme: they stay apart from each other, light or dark
const COLOR_OF: Record<ShownColor, { name: string; hex: string }> = {
  red: { name: "Red", hex: "#e5534b" },
  orange: { name: "Orange", hex: "#e8913a" },
  yellow: { name: "Yellow", hex: "#c9a227" },
  green: { name: "Green", hex: "#4caf50" },
  cyan: { name: "Teal", hex: "#26a69a" },
  blue: { name: "Blue", hex: "#42a5f5" },
  purple: { name: "Purple", hex: "#7e57c2" },
  magenta: { name: "Pink", hex: "#ec407a" },
  gray: { name: "Gray", hex: "#8b919a" },
};
export const SHOWN_COLORS: readonly ShownColor[] = [...CHAT_COLORS, "gray"];

export function colorName(c: ShownColor): string {
  return COLOR_OF[c].name;
}

export function colorHex(c: ShownColor): string {
  return COLOR_OF[c].hex;
}

// A colour given to a chat, as it shows: Black and White (not offered any more) as gray
export function shownColor(c: ChatColor): ShownColor;
export function shownColor(c: ChatColor | null): ShownColor | null;
export function shownColor(c: ChatColor | null): ShownColor | null {
  return c === "black" || c === "white" ? "gray" : c;
}

// ---------------------------------------------------------------- the colours the running chats have

export interface GivenColor {
  color: ShownColor;
  picked: boolean; // you gave it this one
  pet: boolean; // it had a Talpy on its machine's stage then (ColorWant.pet)
}
export type ChatColors = ReadonlyMap<string, GivenColor>; // by the chat's key: colorKeyOf

// A running chat that's to have one
export interface ColorWant {
  key: string;
  from?: string; // the key it had before Claude moved it to the background under a new id
  picked: ShownColor | null;
  pet: boolean; // it has a Talpy on its machine's stage
}

// A chat on its machine, whichever account its row is under
export function colorKeyOf(s: Pick<Session, "sessionId" | "profileDir"> & { chatId?: string }, host?: string): string {
  return `${host ?? ""}|${markIdOf(s)}`;
}

// The colours of every machine's running chats (all of them, whatever the filter shows), from the ones they had; the very
// same map when nothing changed. A chat has the colour you picked, else it keeps its own; a new one gets one no other
// chat of its machine has, picked or not (nor another machine's, while there is one), and once each is taken, the one
// fewest of them have, of those as rare one no Talpy there wears. One it got by itself gives way only to a colour you
// pick for another chat there, and on the stage to a Talpy that wears it already, for a free one. Two you gave the same
// colour both have it
export function giveColors(had: ChatColors, machines: readonly (readonly ColorWant[])[]): ChatColors {
  const given = new Map<string, GivenColor>();
  const before = new Map<string, GivenColor>(); // (what each had, under whichever id)
  for (const chats of machines) {
    const listed = new Set(chats.map((c) => c.key));
    for (const c of chats) {
      const own = had.get(c.key) ?? (c.from !== undefined && !listed.has(c.from) ? had.get(c.from) : undefined);
      if (own) before.set(c.key, own);
      if (c.picked) given.set(c.key, { color: c.picked, picked: true, pet: c.pet });
      else if (own && !own.picked) given.set(c.key, { ...own, pet: c.pet });
    }
  }
  for (const chats of machines) {
    // (the colours the others here have, one for each; the ones their Talpys wear)
    const others = (key: string, pets = false) => chats.flatMap((c) => (c.key !== key && (!pets || c.pet) ? given.get(c.key)?.color ?? [] : []));
    const picks = new Set(chats.flatMap((c) => (c.picked && !(before.get(c.key)?.picked && before.get(c.key)!.color === c.picked) ? [c.picked] : [])));
    for (const { key, pet, picked } of chats) {
      const own = given.get(key);
      if (picked) continue;
      if (!own) {
        const everywhere = [...given.values()].map((g) => g.color);
        const color = free(key, everywhere) ?? free(key, others(key)) ?? rarest(key, others(key), others(key, true))!;
        given.set(key, { color, picked: false, pet });
        continue;
      }
      const twin = pet && others(key, true).includes(own.color);
      if (picks.has(own.color) || (twin && !before.get(key)?.pet)) {
        const color = free(key, others(key)) ?? (twin ? rarest(key, others(key), [], others(key, true)) : null) ?? own.color;
        given.set(key, { ...own, color });
      }
    }
  }
  const same = given.size === had.size && [...given].every(([key, g]) => {
    const was = had.get(key);
    return was?.color === g.color && was.picked === g.picked && was.pet === g.pet;
  });
  return same ? had : given;
}

// One that none of had is, the key's own first (it comes from the key); null: none left
function free(key: string, had: readonly ShownColor[]): ShownColor | null {
  return rarest(key, [], [], had);
}

// The one fewest of had are, of those as rare one that isn't worn, then the key's own first; never one of not (null:
// none left)
function rarest(key: string, had: readonly ShownColor[], worn: readonly ShownColor[], not: readonly ShownColor[] = []): ShownColor | null {
  let h = 0;
  for (let i = 0; i < key.length; i++) h = (h * 31 + key.charCodeAt(i)) >>> 0;
  let best: ShownColor | null = null;
  let least = Infinity;
  for (let n = 0; n < CHAT_COLORS.length; n++) {
    const color = CHAT_COLORS[(h + n) % CHAT_COLORS.length];
    if (not.includes(color)) continue;
    const often = had.filter((c) => c === color).length + (worn.includes(color) ? 0.5 : 0);
    if (often < least) [best, least] = [color, often];
  }
  return best;
}

// The colour a chat of host's (none: this computer's) shows: the one it has while it runs, else the one you gave it
export function colorOf(colors: ChatColors | undefined, status: Pick<Status, "marks"> | null | undefined,
                        s: Pick<Session, "sessionId" | "profileDir"> & { chatId?: string }, host?: string): ShownColor | null {
  return colors?.get(colorKeyOf(s, host))?.color ?? shownColor(chatMark(status, markIdOf(s), host).color);
}
