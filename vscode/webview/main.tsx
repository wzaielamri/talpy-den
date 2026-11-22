// The webview's entry: draws the dashboard from what the extension sends. In the app, its settings page too, in the
// dashboard's place while it shows (VS Code never sends appShow: its page never makes it).

// (first: the dialog layer's key listener is registered as its module loads, so it's the first of the page's, whatever
// order the page draws in; a box's keys must never reach the page's own listeners)
import { DialogLayer } from "./components/DialogLayer";
import { followMovedRows, gotRecentMore, setTab } from "./util/ui";
import { render } from "preact";
import type { AppHostMessage } from "../../core/src/shared/app";
import type { HostMessage } from "../../core/src/shared/types";
import { App } from "./components/App";
import { gotDeleteAsk } from "./components/DeleteAsk";
import { gotMoveAsk } from "./components/MoveAsk";
import { SettingsPage, settingsShown, settingsTold } from "./components/SettingsPage";
import { isDark, post, postApp } from "./env";
import { pets } from "./pets";
import { beatShown } from "./pets/beat";
import { HeldView } from "./util/heldView";
import { FieldHold } from "./util/unseen";
import { hostVisible, limitsAnswer, liveViews, pageVisible, permsAnswer, projectsAnswer, petColorsVersion, readAgain, recapAgain, viewState, weekAnswer, weekRevokeAnswer, weekRuleAnswer } from "./util/stores";

// (while nobody sees the page, the state and the live views are kept, not drawn: nothing on it changes)
const held = new HeldView({
  state: (state) => {
    liveViews.set(state.live ?? {});
    followMovedRows(state);
    viewState.set(state);
  },
  live: (live) => liveViews.set(live),
});

// (while nobody sees the page, the focused field has no caret to blink)
const fields = new FieldHold();

// Whether anyone sees the dashboard: its host says the page is visible, and the app's settings page isn't in its place
let hostSays = true;
function dashboardSeen(): void {
  const seen = hostSays && settingsShown.get() === null;
  hostVisible.set(seen);
  held.visible(seen); // (seen again: the newest state drawn)
}

// The app's settings page (SettingsPage.tsx): made the first time it's asked for, then shown in the dashboard's place
// (hidden, as it was, its pets still), each at its own scroll; Back brings the dashboard back
let settingsPage: HTMLElement | undefined;
const scrolled = { dashboard: 0, settings: 0 };
function showSettings(key: string | undefined): void {
  const root = document.getElementById("root");
  if (!root) return;
  if (!settingsPage) {
    settingsPage = document.createElement("div");
    settingsPage.id = "settings";
    settingsPage.hidden = true;
    root.after(settingsPage);
    render(<SettingsPage post={postApp} onBack={hideSettings} />, settingsPage);
  }
  if (settingsPage.hidden) {
    scrolled.dashboard = window.scrollY;
    root.hidden = true;
    settingsPage.hidden = false;
    window.scrollTo(0, scrolled.settings);
  }
  settingsShown.set({ key, at: performance.now() });
  dashboardSeen();
}
function hideSettings(): void {
  const root = document.getElementById("root");
  if (!root || !settingsPage || settingsPage.hidden) return;
  scrolled.settings = window.scrollY;
  settingsPage.hidden = true;
  root.hidden = false;
  settingsShown.set(null);
  dashboardSeen();
  window.scrollTo(0, scrolled.dashboard);
}

// Listen before saying "ready": the first state comes right after it
window.addEventListener("message", (event: MessageEvent) => {
  const msg = event.data as HostMessage | AppHostMessage | null;
  if (!msg || typeof msg !== "object") return;
  switch (msg.type) {
    case "state":
      held.gotState(msg.state);
      break;
    case "live":
      held.gotLive(msg.live ?? {});
      break;
    case "petEvent":
      pets.dispatchPetEvent(msg.kind, msg.text, msg.key);
      break;
    case "playWithTalpy":
      pets.play(msg.game);
      break;
    case "gameBest":
      pets.setBest(msg.game, msg.best);
      break;
    case "visible":
      hostSays = !!msg.visible;
      dashboardSeen();
      fields.seen(document.activeElement, !!msg.visible); // (no caret blinks meanwhile)
      beatShown(!!msg.visible); // (nothing moves while another view is in front)
      break;
    case "showTab":
      setTab(msg.tab);
      break;
    case "readAgain": {
      const store = msg.recap ? recapAgain : readAgain;
      store.set(store.get() + 1);
      break;
    }
    case "week":
      weekAnswer.set(msg);
      break;
    case "limits":
      limitsAnswer.set(msg);
      break;
    case "weekRule":
      weekRuleAnswer.set(msg);
      break;
    case "weekRevoke":
      weekRevokeAnswer.set(msg);
      break;
    case "perms":
      permsAnswer.set(msg);
      break;
    case "recentMore":
      gotRecentMore(msg);
      break;
    case "projects":
      projectsAnswer.set(msg);
      break;
    case "deleteAsk":
      gotDeleteAsk(msg.key, msg.ok, msg.question, msg.message);
      break;
    case "moveAsk":
      gotMoveAsk(msg.key, msg.ok, msg.answer, msg.message);
      break;
    // (the app's own: its settings page, in place of VS Code's Settings editor)
    case "appSettings":
      settingsTold.set(msg);
      break;
    case "appShow":
      if (msg.what === "settings") showSettings(msg.key);
      break;
  }
});

document.addEventListener("visibilitychange", () => pageVisible.set(document.visibilityState !== "hidden"));
pets.onColorsChanged(() => petColorsVersion.set(petColorsVersion.get() + 1));

function start(): void {
  // VS Code swaps the body's theme class when the theme changes, and its
  // colors (the html element's style) also from one dark theme to another
  pets.setDark(isDark());
  const themed = new MutationObserver(() => pets.setDark(isDark()));
  themed.observe(document.body, { attributes: true, attributeFilter: ["class"] });
  themed.observe(document.documentElement, { attributes: true, attributeFilter: ["style"] });

  const root = document.createElement("div");
  root.id = "root";
  document.body.appendChild(root);
  render(<App />, root);
  // (dialogs the page draws for a host with none of its own, over it: VS Code never sends one. Its capture listener
  // for keys must stay the page's first: it is, registered as DialogLayer.tsx loads, not as this draws)
  const dialogs = document.createElement("div");
  dialogs.id = "dialogs";
  document.body.appendChild(dialogs);
  render(<DialogLayer post={post} />, dialogs);
  post({ type: "ready" });
}

if (document.body) start();
else document.addEventListener("DOMContentLoaded", start, { once: true });
