// The keys of what a page of the app pops up over itself (its command menu, the toolbar's … menu) go to it before any
// of the page's own listeners, as VS Code's palette and menus take their keys before any webview gets one: one
// listener on the window's capture, registered as this module loads, hands a key whose target is inside the popup
// that's open (the last opened first) to it; one it takes reaches nothing else, one it leaves goes on as any key does
// (as VS Code's ActionBar stops only the keys it handles: Ctrl+Shift+P over the … menu still opens the command menu).
// The pages load DialogLayer.tsx first, so its listener stays the first: a box of the host's keeps its keys over
// everything, a popup's included.

export interface KeyHolder {
  inside(target: Node): boolean; // the key's target is in the popup
  key(e: KeyboardEvent): boolean; // what the popup does with it; true: taken (it reaches nothing else)
}

const holders: KeyHolder[] = [];

if (typeof window !== "undefined") {
  window.addEventListener("keydown", (e) => {
    const target = e.target instanceof Node ? e.target : null;
    const holder = target && [...holders].reverse().find((h) => h.inside(target));
    if (holder?.key(e)) e.stopImmediatePropagation();
  }, true);
}

// A popup takes its keys while it's open: undone when it closes
export function holdKeys(holder: KeyHolder): () => void {
  holders.push(holder);
  return () => {
    const at = holders.indexOf(holder);
    if (at >= 0) holders.splice(at, 1);
  };
}
