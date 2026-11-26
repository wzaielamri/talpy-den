// A middle click on a link opens nothing, as in VS Code's webview (pre/index.html handleAuxClick: "Prevent middle clicks
// opening a broken link in the browser", button 1 on an <a> with an href in the event's path, prevented). Every other
// click on a link goes as VS Code's does: the main process hands it to the browser (security.ts).

export interface AuxClick { button: number; composedPath(): unknown[]; preventDefault(): void }

// Whether event is a middle click on a link, prevented if so
export function middleClickOnLink(event: AuxClick): boolean {
  if (event.button !== 1) return false;
  for (const node of event.composedPath()) {
    const el = node as { tagName?: unknown; href?: unknown } | null;
    if (el && typeof el.tagName === "string" && el.tagName.toLowerCase() === "a" && el.href) {
      event.preventDefault();
      return true;
    }
  }
  return false;
}
