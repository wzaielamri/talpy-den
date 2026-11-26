// VS Code 1.147's live regions (vs/base/browser/ui/aria/aria.ts, read in workbench.desktop.main.js): one container off
// screen (.monaco-aria-container, position absolute at left -999em: styles.css) holding two alert regions (role alert,
// aria-atomic) and two status regions (aria-live polite, aria-atomic), there from the page's start. A message goes into
// one region of a pair, the other emptied (the same message again into the other one, so it's said again), at most
// 20000 characters, its visibility toggled so a screen reader reads it. What a page says goes there, not into a region
// inserted with its text already in it, which a screen reader often doesn't announce (the final review's 4b Minor 8):
// a toast (DialogLayer.tsx, as VS Code's NotificationsAlerts says a notification: alert, "Error: …", "Warning: …",
// "Info: …"), a tile's chat gone (GoneNote.tsx: status).

const MAX = 20000;
let regions: { alerts: [HTMLElement, HTMLElement]; statuses: [HTMLElement, HTMLElement] } | null = null;

// The container, made once: a page makes it as it starts (its dialog layer's first draw), so it's there before anything
// is said
export function ariaRegions(): void {
  if (regions || typeof document === "undefined" || !document.body) return;
  const box = document.createElement("div");
  box.className = "monaco-aria-container";
  const region = (cls: string, attrs: Record<string, string>) => {
    const el = document.createElement("div");
    el.className = cls;
    for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
    box.appendChild(el);
    return el;
  };
  const alert = () => region("monaco-alert", { role: "alert", "aria-atomic": "true" });
  const status = () => region("monaco-status", { "aria-live": "polite", "aria-atomic": "true" });
  regions = { alerts: [alert(), alert()], statuses: [status(), status()] };
  document.body.appendChild(box);
}

function say([one, two]: [HTMLElement, HTMLElement], text: string): void {
  const [to, other] = one.textContent !== text ? [one, two] : [two, one];
  other.textContent = "";
  to.textContent = text.length > MAX ? text.slice(0, MAX) : text;
  to.style.visibility = "hidden";
  to.style.visibility = "visible";
}

// Said at once (VS Code's alert)
export function ariaAlert(text: string): void {
  ariaRegions();
  if (regions) say(regions.alerts, text);
}

// Said when the screen reader is free (VS Code's status)
export function ariaStatus(text: string): void {
  ariaRegions();
  if (regions) say(regions.statuses, text);
}
