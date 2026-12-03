// The app's settings page (webview/components/SettingsPage.tsx) on a page of its own, to look at and render
// (dev/settings.html; bundle first with node esbuild.mjs --harness). The page is the dashboard's as the app makes it
// (settings.html: the shell "app"), sent what the app's host sends: the settings (appSettings: the schema, a few values
// set), the theme the app's colours are (appTheme) and Open Settings (appShow). ?theme= as harness.html's (the page's
// palette, theme.css); ?mode=dark|light: the Color theme setting set to it; ?q=: a search; ?scroll=N: scrolled down N px.
// The rows the core fills in (core/src/settingRows.ts) are answered as the session would, with made-up phones (Pixel 8,
// reachable; Old tablet, not) and keyboard answers on; ?said=1: what Send a Test and keyboard answers said under them;
// ?wait=1: no answer (the rows as they wait). What the page posts is kept in window.hostPosts.

import "../webview/styles.css";
import "../webview/main";
import { SETTINGS } from "../../core/src/app/schema";
import type { AppHostMessage } from "../../core/src/shared/app";
import type { AppTheme } from "../../core/src/shared/theme";
import type { HostMessage } from "../../core/src/shared/types";

const params = new URLSearchParams(location.search);
const send = (m: AppHostMessage | HostMessage) => window.postMessage(m, "*");

const mode = params.get("mode");
const values: Record<string, unknown> = {
  recentChats: 7, notifySound: false, sshHosts: ["build-server"], phoneWhileAway: true, phoneDevice: "pixel-8", ...(mode ? { colorTheme: mode } : {}),
};
const light = /light/.test(document.documentElement.dataset.theme ?? "");
const theme: AppTheme = mode === "dark" || (!mode && !light)
  ? { id: "Dark+", key: "dark-plus", kind: "dark", name: "Dark+", how: "yours", scheme: "dark", ...(mode ? { forced: "dark" as const } : {}) }
  : { id: "Light+", key: "light-plus", kind: "light", name: "Light+", how: "partner", scheme: "light", partnerOf: "Dark+", ...(mode ? { forced: "light" as const } : {}) };

// (the session's answers to the rows the core fills in, as settingRows.ts gives them)
const said = params.get("said") === "1";
const rows: Record<string, Extract<HostMessage, { type: "settingRow" }>> = {
  phoneDevice: { type: "settingRow", key: "phoneDevice", busy: false, said: said ? "Sent to Pixel 8" : "", choices: [
    { value: "", label: "Every paired phone that's reachable" }, { value: "pixel-8", label: "Pixel 8" }, { value: "tablet", label: "Old tablet (not reachable now)" },
  ] },
  keyboardAnswers: { type: "settingRow", key: "keyboardAnswers", busy: false, value: true,
    said: said ? "Keyboard answers are on: Meta+Alt+Y allows the oldest prompt, Meta+Alt+N denies it" : "" },
};
const posts = (window as unknown as { hostPosts: unknown[] }).hostPosts;
posts.push = (...ms: unknown[]) => {
  for (const m of ms) {
    Array.prototype.push.call(posts, m);
    const ask = m as { type?: string; key?: string; act?: string };
    if (ask.type === "settingRow" && ask.act === "load" && ask.key && rows[ask.key] && params.get("wait") !== "1") setTimeout(() => send(rows[ask.key!]), 20);
  }
  return posts.length;
};

setTimeout(() => {
  send({ type: "appSettings", settings: [...SETTINGS], values, set: Object.keys(values), broken: null, problems: {} });
  send({ type: "appTheme", theme });
  send({ type: "appShow", what: "settings", ...(params.get("q") ? { key: params.get("q")! } : {}) });
  const scroll = Number(params.get("scroll"));
  if (scroll) setTimeout(() => window.scrollTo(0, scroll), 100);
}, 50);
