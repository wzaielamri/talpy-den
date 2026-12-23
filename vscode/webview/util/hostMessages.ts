// What a page's host posts to it: every page of Talpy Den's listens through here, in VS Code and in the app. In VS Code
// any other webview of the window, another extension's too, can post to a page (window.top's frames are in its reach), and
// so can a frame a page draws a file in. The extension's messages come from the page VS Code puts around each webview (its
// webview/browser/pre/index.html), which has the page's own origin, as no other extension's has; a sandboxed frame's is
// "null". (Its window can't be asked for: VS Code sets a webview's window.parent to the webview itself.) The app's preload
// posts to the page's own window.

export function fromHost(event: MessageEvent): boolean {
  return event.source === window || (event.origin === window.origin && event.origin !== "null");
}

/** heard gets what the page's host posts, from now on; what's returned ends that */
export function onHostMessage(heard: (message: unknown) => void): () => void {
  const listener = (event: MessageEvent) => {
    if (fromHost(event)) heard(event.data);
  };
  window.addEventListener("message", listener);
  return () => window.removeEventListener("message", listener);
}
