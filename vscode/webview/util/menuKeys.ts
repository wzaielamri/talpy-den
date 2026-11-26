// The keys of VS Code's context menu, pure (components/ContextMenu.tsx acts on them). As VS Code 1.147's Menu and its
// ActionBar take them (vs/base/browser/ui/menu/menu and actionbar, read from the installed workbench bundle): ↑ ↓ move
// to the previous and the next item and wrap at the ends (from none: the first, the last), Home and End go to the
// first and the last, and so do PageUp and PageDown (the Menu's own, on Linux: `Home || PageUp`, `End || PageDown`),
// Enter and Space run the item that has the keyboard (its triggerKeys, Space on Linux), Escape closes the menu, and Tab
// does nothing: the Menu's keydown stops it (`equals(Tab) && preventDefault()`), the menu stays and its item too. Along
// a palette row (the chat menu's colours) ← → move from swatch to swatch and wrap, Home and End go to its ends.

// What a key does in a menu of `count` items with the keyboard on item `at` (-1: on none): the item to move to, "run"
// the one it's on, "close" the menu, or null (not its key)
export function menuStep(count: number, at: number, key: string): number | "close" | "run" | null {
  switch (key) {
    case "Escape":
      return "close";
    case "Enter":
    case " ":
      return at >= 0 && at < count ? "run" : null;
    case "ArrowDown":
      return count ? (at < 0 ? 0 : (at + 1) % count) : null;
    case "ArrowUp":
      return count ? (at < 0 ? count - 1 : (at - 1 + count) % count) : null;
    case "Home":
    case "PageUp":
      return count ? 0 : null;
    case "End":
    case "PageDown":
      return count ? count - 1 : null;
    default:
      return null; // (Tab among them: held, menuHolds)
  }
}

// The swatch a key moves to along a palette row of `count` swatches, from `at`, or null (not its key)
export function paletteStep(count: number, at: number, key: string): number | null {
  if (!count) return null;
  switch (key) {
    case "ArrowRight":
      return at < 0 ? 0 : (at + 1) % count;
    case "ArrowLeft":
      return at < 0 ? count - 1 : (at - 1 + count) % count;
    case "Home":
      return 0;
    case "End":
      return count - 1;
    default:
      return null;
  }
}

// The keys a menu holds while it's open (↑ ↓ Home End PageUp PageDown Enter Space Escape Tab), even when no item has the
// keyboard (Enter and Space then run nothing, and reach nothing else; Tab never moves the keyboard out of it)
export function menuHolds(key: string): boolean {
  return ["ArrowUp", "ArrowDown", "Home", "End", "PageUp", "PageDown", "Enter", " ", "Escape", "Tab"].includes(key);
}
