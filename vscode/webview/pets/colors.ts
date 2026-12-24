// The chats' colors, their pets' too. Each stage publishes its chats' (by pet
// key), those of the ones that have no pet on it as well, and which of them
// have one, so the list can draw a bar in the color next to each chat's row.

// Colors that stay apart from each other on light and dark themes
export const PALETTE = ["#e5534b", "#e8913a", "#c9a227", "#4caf50", "#26a69a", "#42a5f5", "#7e57c2", "#ec407a"];

const byStage = new Map<string, { colors: Record<string, string>; pets: string[] }>();
let merged: Record<string, string> | null = null;
const listeners = new Set<() => void>();
let notifying = false;

export function allPetColors(): Record<string, string> {
  if (!merged) {
    merged = {};
    for (const { colors } of byStage.values()) Object.assign(merged, colors);
  }
  return merged;
}

export function petColor(key: string): string {
  return allPetColors()[key] ?? "";
}

// Whether a chat has a pet of its own on a stage
export function hasPet(key: string): boolean {
  for (const { pets } of byStage.values()) if (pets.includes(key)) return true;
  return false;
}

export function setPetColors(stage: string, colors: Record<string, string>, pets: string[] = []): void {
  const was = byStage.get(stage) ?? { colors: {}, pets: [] };
  if (JSON.stringify([was.colors, was.pets]) === JSON.stringify([colors, pets])) return; // unchanged: don't make every row look again
  if (Object.keys(colors).length) byStage.set(stage, { colors, pets });
  else byStage.delete(stage);
  merged = null;
  // Once per task, after the stages are done updating
  if (notifying) return;
  notifying = true;
  queueMicrotask(() => {
    notifying = false;
    for (const fn of [...listeners]) fn();
  });
}

export function onColorsChanged(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

// A color for a chat: its own (from its key) unless another chat has it, one
// of here or, while there are colors left, one of another machine's stage
export function freeColor(key: string, here: Set<number>): number {
  let h = 0;
  for (let i = 0; i < key.length; i++) h = (h * 31 + key.charCodeAt(i)) >>> 0;
  const anywhere = new Set(Object.values(allPetColors()).map((c) => PALETTE.indexOf(c)));
  for (const used of [new Set([...here, ...anywhere]), here]) {
    let c = h % PALETTE.length;
    for (let n = 0; n < PALETTE.length; n++, c = (c + 1) % PALETTE.length) if (!used.has(c)) return c;
  }
  return h % PALETTE.length;
}

// Black or white text on a pet's color, whichever reads better on it: by WCAG's contrast, black from a luminance of
// 0.179 up
export function textOn(hex: string): string {
  const v = parseInt(hex.slice(1), 16);
  const lin = (shift: number) => {
    const c = ((v >> shift) & 255) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * lin(16) + 0.7152 * lin(8) + 0.0722 * lin(0) > 0.179 ? "black" : "white";
}
