// The app's settings page (webview/components/SettingsPage.tsx) on a page of its own, to look at and render
// (dev/settings.html; bundle first with node esbuild.mjs --harness). The page is the dashboard's as the app makes it
// (settings.html: the shell "app"), sent what the app's host sends: the settings (appSettings: the schema, a few values
// set), the theme the app's colours are (appTheme) and Open Settings (appShow). ?theme= as harness.html's (the page's
// palette, theme.css); ?mode=dark|light: the Color theme setting set to it; ?q=: a search; ?scroll=N: scrolled down N px.
// What the page posts to the host is kept in window.hostPosts.

import "../webview/styles.css";
import "../webview/main";
import { SETTINGS } from "../../core/src/app/schema";
import type { AppHostMessage } from "../../core/src/shared/app";
import type { AppTheme } from "../../core/src/shared/theme";

const params = new URLSearchParams(location.search);
const send = (m: AppHostMessage) => window.postMessage(m, "*");

const mode = params.get("mode");
const values: Record<string, unknown> = { recentChats: 7, notifySound: false, sshHosts: ["build-server"], ...(mode ? { colorTheme: mode } : {}) };
const light = /light/.test(document.documentElement.dataset.theme ?? "");
const theme: AppTheme = mode === "dark" || (!mode && !light)
  ? { id: "Dark+", key: "dark-plus", kind: "dark", name: "Dark+", how: "yours", scheme: "dark", ...(mode ? { forced: "dark" as const } : {}) }
  : { id: "Light+", key: "light-plus", kind: "light", name: "Light+", how: "partner", scheme: "light", partnerOf: "Dark+", ...(mode ? { forced: "light" as const } : {}) };

setTimeout(() => {
  send({ type: "appSettings", settings: [...SETTINGS], values, set: Object.keys(values), broken: null, problems: {} });
  send({ type: "appTheme", theme });
  send({ type: "appShow", what: "settings", ...(params.get("q") ? { key: params.get("q")! } : {}) });
  const scroll = Number(params.get("scroll"));
  if (scroll) setTimeout(() => window.scrollTo(0, scroll), 100);
}, 50);
