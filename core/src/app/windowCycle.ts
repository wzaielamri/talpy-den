// Ctrl+Tab in a Talpy Chat window of the app (app/src/main/chats.ts brings up the window it names), as Plasma's Talpy
// Chat has it (package/contents/ui/main.qml nextPaneWindow): the chat windows in a list made at the first press, the
// one pressed in first, then the others, the one in front last first, as Alt+Tab goes; the press brings up the one after
// the window it's pressed in (back, Ctrl+Shift+Tab: the one before), round. Pressed again within CYCLE_MS, it goes on
// through the same list, those of it still open; else, or from a window the list doesn't have, a list anew.

export const CYCLE_MS = 1500;

// The list made at the first press, and when the last press was (ms)
export interface WindowCycle<W> { readonly list: readonly W[]; readonly at: number }

// open: the chat windows open now; from: the one it's pressed in; now: when (ms); inFront(w): when w last came in front
// (any number that grows); cycle: the last press's. to: the window to bring up (undefined: fewer than two); cycle: to
// keep for the next press
export function nextWindow<W>(open: readonly W[], from: W, back: boolean, now: number, inFront: (w: W) => number,
                              cycle: WindowCycle<W> | undefined): { to: W | undefined; cycle: WindowCycle<W> } {
  let made = cycle;
  if (!made || now - made.at > CYCLE_MS || !made.list.includes(from)) {
    const others = open.filter((w) => w !== from).sort((a, b) => inFront(b) - inFront(a));
    made = { list: [from, ...others], at: now };
  }
  const list = made.list.filter((w) => open.includes(w));
  if (list.length < 2) return { to: undefined, cycle: made };
  const at = list.indexOf(from);
  return { to: list[(at + (back ? list.length - 1 : 1)) % list.length], cycle: { list: made.list, at: now } };
}
