// One color per chat (shared/chatColors.ts): the eight there are, and which one each running chat gets by itself
import assert from "node:assert/strict";
import { test } from "node:test";
import { type ChatColors, colorHex, colorName, type ColorWant, giveColors, SHOWN_COLORS, shownColor } from "../src/shared/chatColors";
import { CHAT_COLORS, type ShownColor } from "../src/shared/types";

const want = (key: string, over: Partial<ColorWant> = {}): ColorWant => ({ key, picked: null, pet: true, ...over });
const wants = (n: number, over: (i: number) => Partial<ColorWant> = () => ({})) => Array.from({ length: n }, (_, i) => want(`|c${i}`, over(i)));
const none: ChatColors = new Map();
const of = (c: ChatColors, ...keys: string[]) => keys.map((k) => c.get(k)?.color);
const all = (c: ChatColors) => [...c.values()].map((g) => g.color);

test("the eight colors, in their order; Black and White, not offered anymore, show gray", () => {
  assert.deepEqual(CHAT_COLORS.map((c) => [colorName(c), colorHex(c)]), [["Red", "#e5534b"], ["Orange", "#e8913a"], ["Yellow", "#c9a227"], ["Green", "#4caf50"],
    ["Teal", "#26a69a"], ["Blue", "#42a5f5"], ["Purple", "#7e57c2"], ["Pink", "#ec407a"]]);
  assert.deepEqual([shownColor("black"), shownColor("white"), shownColor("cyan"), shownColor(null)], ["gray", "gray", "cyan", null]);
  assert.deepEqual([SHOWN_COLORS.at(-1), colorName("gray"), colorHex("gray")], ["gray", "Gray", "#8b919a"]);
});

test("each chat gets a color no other listed one has, while one is free, and keeps it while it's listed", () => {
  const first = giveColors(none, [wants(5, (i) => (i === 0 ? { picked: "green" } : {}))]);
  assert.equal(first.get("|c0")!.color, "green");
  assert.equal(new Set(all(first)).size, 5);
  assert.equal(giveColors(first, [wants(5, (i) => (i === 0 ? { picked: "green" } : {}))]), first, "nothing changed: the very same");
  // (off the stage, in another order, others gone and new ones there: its own still)
  const then = giveColors(first, [[want("|new"), want("|c4", { pet: false }), want("|c2"), want("|c0", { picked: "green" })]]);
  assert.deepEqual(of(then, "|c4", "|c2", "|c0", "|c1"), [...of(first, "|c4", "|c2", "|c0"), undefined]);
  assert.equal(new Set(all(then)).size, 4);
  // (moved to the background under a new id: it takes its color along, unless the old one is listed still)
  assert.deepEqual(of(giveColors(first, [[want("|moved", { from: "|c3" })]]), "|moved"), of(first, "|c3"));
  const both = giveColors(first, [[want("|c3"), want("|moved", { from: "|c3" })]]);
  assert.deepEqual([of(both, "|c3"), new Set(all(both)).size], [of(first, "|c3"), 2]);
});

test("more chats than colors: they repeat, never on two pets", () => {
  const chats = wants(11, (i) => ({ pet: i < 8 }));
  const first = giveColors(none, [chats]);
  const worn = (c: ChatColors, on: ColorWant[]) => new Set(on.filter((x) => x.pet).map((x) => c.get(x.key)!.color)).size;
  assert.deepEqual([first.size, worn(first, chats)], [11, 8]);
  // (other chats take the stage: still no two alike, and who stays there keeps its own)
  const turned = wants(11, (i) => ({ pet: i > 2 }));
  const then = giveColors(first, [turned]);
  assert.equal(worn(then, turned), 8);
  const stay = turned.filter((_, i) => i > 2 && i < 8).map((x) => x.key);
  assert.deepEqual(of(then, ...stay), of(first, ...stay));
});

test("more chats than colors: the one fewest of its machine's chats have repeats, first of those as rare one no pet there wears", () => {
  const some = (n: number) => wants(n, (i) => ({ pet: i < 4 }));
  const first = giveColors(none, [some(8)]);
  const more = giveColors(first, [some(12)]);
  assert.deepEqual(of(more, "|c8", "|c9", "|c10", "|c11").sort(), of(first, "|c4", "|c5", "|c6", "|c7").sort());
  const twice = giveColors(more, [some(16)]);
  assert.deepEqual(CHAT_COLORS.map((c) => all(twice).filter((x) => x === c).length), CHAT_COLORS.map(() => 2));
  assert.deepEqual(of(twice, ...more.keys()), of(more, ...more.keys()), "the ones listed keep theirs");
  // (rarer than any other, though a pet wears it)
  const [once] = of(twice, "|c1");
  const left = some(16).filter((x) => x.key === "|c1" || twice.get(x.key)!.color !== once);
  assert.deepEqual(of(giveColors(twice, [[...left, want("|new")]]), "|new"), [once]);
});

test("a color you pick is its chat's at once; the one that had it by itself moves to a free one, one you gave it to keeps it", () => {
  const first = giveColors(none, [wants(3)]);
  const [c1, c2] = of(first, "|c1", "|c2") as ShownColor[];
  const picked = giveColors(first, [wants(3, (i) => (i === 0 ? { picked: c1 } : {}))]);
  assert.deepEqual(of(picked, "|c0", "|c2"), [c1, c2]);
  assert.ok(![c1, c2].includes(picked.get("|c1")!.color));
  // (the same color given to two chats: both keep it)
  const twice = giveColors(picked, [wants(3, (i) => (i < 2 ? { picked: c1 } : {}))]);
  assert.deepEqual(of(twice, "|c0", "|c1", "|c2"), [c1, c1, c2]);
  // (reset: one of its own again, no other's)
  const reset = giveColors(twice, [wants(3, (i) => (i === 1 ? { picked: c1 } : {}))]);
  assert.equal(new Set(all(reset)).size, 3);
  // (none free: the other one keeps the color it has)
  const eight = giveColors(none, [wants(8)]);
  const own = eight.get("|c5")!.color;
  const full = giveColors(eight, [[...wants(8), want("|c8", { picked: own, pet: false })]]);
  assert.deepEqual(of(full, "|c5", "|c8"), [own, own]);
});

test("another machine's chats have colors of their own, other ones while there are any", () => {
  const two = giveColors(none, [wants(4), wants(4).map((w) => ({ ...w, key: `box${w.key}` }))]);
  assert.equal(new Set(all(two)).size, 8);
  // (a color picked there moves none here)
  const here = of(two, "|c0", "|c1", "|c2", "|c3");
  const then = giveColors(two, [wants(4), wants(4, (i) => (i === 0 ? { picked: here[0] } : {})).map((w) => ({ ...w, key: `box${w.key}` }))]);
  assert.deepEqual(of(then, "|c0", "|c1", "|c2", "|c3"), here);
});
