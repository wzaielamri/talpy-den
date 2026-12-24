// The running chats' colours (core's chatColors.ts), given as each state comes and before anything of it is drawn, to all of
// each machine's chats: what the page shows of them then (the filter, Focus, a machine folded, a chat area alone)
// changes none. The rows, their Talpys and the filter read them here; they only change with a state, which draws the
// page anyway.

import { type ChatColors, colorHex, colorKeyOf, colorOf, type ColorWant, giveColors, shownColor } from "../../../core/src/shared/chatColors";
import { machineRows } from "../../../core/src/shared/machine";
import { chatMark, markIdOf } from "../../../core/src/shared/model";
import type { Group, Session, ShownColor, Status, ViewState } from "../../../core/src/shared/types";
import { stageChats } from "./chat";

let colors: ChatColors = new Map();

export function chatColors(): ChatColors {
  return colors;
}

// (with no pets, only the colours you gave show)
export function colorsOnState(state: ViewState): void {
  const { showPet, chatPets } = state.settings;
  const machines = showPet && chatPets > 0 ? [state.status, ...state.hosts.map((h) => h.result)] : [];
  colors = giveColors(colors, machines.map((m, i) => wantsOf(state.status, m?.groups ?? [], i ? state.hosts[i - 1].name : undefined, chatPets)));
}

function wantsOf(status: Status | null, groups: readonly Group[], host: string | undefined, maxPets: number): ColorWant[] {
  const mine = host ? groups.map((g) => ({ ...g, host })) : groups;
  return stageChats(machineRows(mine, undefined, host)).map(({ session: s }, i) => ({
    key: colorKeyOf(s, host),
    ...(s.movedFrom?.id ? { from: colorKeyOf({ sessionId: s.movedFrom.id, profileDir: s.profileDir }, host) } : {}),
    picked: shownColor(chatMark(status, markIdOf(s), host).color),
    pet: i < maxPets,
  }));
}

// The colour a chat shows (null: none), and whether you gave it: only then its row is tinted in it
export function colorOfChat(status: Status | null | undefined, s: Pick<Session, "sessionId" | "profileDir"> & { chatId?: string }, host?: string): { color: ShownColor | null; picked: boolean } {
  return { color: colorOf(colors, status, s, host), picked: chatMark(status, markIdOf(s), host).color !== null };
}

// (its value, for its Talpy)
export function hexOfChat(status: Status | null | undefined, s: Session, host?: string): string {
  const { color } = colorOfChat(status, s, host);
  return color ? colorHex(color) : "";
}
