// What the dashboard's page scrolls in: the document, as before (VS Code's view, and the app's dashboard alone); beside
// the chat area (the app's view "both", html.area-both: styles.css), the page's body, a column as wide as the dashboard,
// so its scrollbar is at the dashboard's edge, as VS Code's side bar has its own, and the chat area beside it never
// scrolls with it; and the body too in a window of the app's that draws its own title bar (html.app-titled), under the
// bar, so the bar never scrolls and the scrollbar starts under it. The dashboard's page reads and moves its scroll here,
// and hears it scroll, whichever it is.

const besideArea = () => {
  const html = document.documentElement.classList;
  return html.contains("area-both") || html.contains("app-titled");
};

// The element that scrolls the dashboard now
export function pageScroller(): Element {
  return besideArea() ? document.body : (document.scrollingElement ?? document.documentElement);
}

export function pageScrollTop(): number {
  return pageScroller().scrollTop;
}

export function pageScrollTo(top: number): void {
  pageScroller().scrollTop = top;
}

export function pageScrollBy(dy: number): void {
  pageScroller().scrollBy(0, dy);
}

// Whether it's scrolled as far down as it goes
export function pageAtEnd(): boolean {
  const el = pageScroller();
  return el.scrollTop >= el.scrollHeight - el.clientHeight - 1;
}

// The height of what shows of it, and of all of it
export function pageViewHeight(): number {
  return besideArea() ? document.body.clientHeight : window.innerHeight;
}

export function pageScrollHeight(): number {
  return pageScroller().scrollHeight;
}

// The width its scrollbar takes (none showing: 0): the window's, or beside the chat area the body's
export function pageScrollbarWidth(): number {
  return besideArea() ? document.body.offsetWidth - document.body.clientWidth : window.innerWidth - document.documentElement.clientWidth;
}

// fn on each scroll of the dashboard, the document's or the body's (an element's scroll doesn't reach the window)
export function onPageScroll(fn: () => void): () => void {
  const body = document.body;
  window.addEventListener("scroll", fn, { passive: true });
  body?.addEventListener("scroll", fn, { passive: true });
  return () => {
    window.removeEventListener("scroll", fn);
    body?.removeEventListener("scroll", fn);
  };
}
