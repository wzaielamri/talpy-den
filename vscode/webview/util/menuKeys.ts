// The keys of VS Code's context menu, pure (components/ContextMenu.tsx acts on them). As the ActionBar of VS Code 1.147
// takes them (vs/base/browser/ui/menu/menu, read from the installed workbench bundle): ↑ ↓ move to the previous and the
// next item and wrap at the ends, Home and End go to the first and the last, Enter and Space run the item that has the
// keyboard, Escape and Tab close the menu. Along a palette row (the chat menu's colours) ← → move from swatch to swatch
// and wrap, Home and End go to its ends.

// What a key does in a menu of `count` items with the keyboard on item `at` (-1: on none): the item to move to, "run"
// the one it's on, "close" the menu, or null (not its key)
export function menuStep(count: number, at: number, key: string): number | "close" | "run" | null {
  switch (key) {
    case "Escape":
    case "Tab":
      return "close";
    case "Enter":
    case " ":
      return at >= 0 && at < count ? "run" : null;
    case "ArrowDown":
      return count ? (at < 0 ? 0 : (at + 1) % count) : null;
    case "ArrowUp":
      return count ? (at < 0 ? count - 1 : (at - 1 + count) % count) : null;
    case "Home":
      return count ? 0 : null;
    case "End":
      return count ? count - 1 : null;
    default:
      return null;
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

// The keys a menu holds while it's open (↑ ↓ Home End Enter Space Escape Tab), even when no item has the keyboard
// (Enter and Space then run nothing, and reach nothing else)
export function menuHolds(key: string): boolean {
  return ["ArrowUp", "ArrowDown", "Home", "End", "Enter", " ", "Escape", "Tab"].includes(key);
}
