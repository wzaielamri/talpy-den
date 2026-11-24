// The webview's entry: draws the dashboard from what the extension sends. In the app, its settings page and its log
// panel too, each in the dashboard's place while it shows (VS Code never sends appShow: its page never makes them), and
// its command menu (Ctrl+Shift+P; VS Code's page never draws it).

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
import { CommandMenu } from "./components/CommandMenu";
import { dropLog, gotLog, LogPanel, logShown } from "./components/LogPanel";
import { SettingsPage, settingsShown, settingsTold } from "./components/SettingsPage";
import { isDark, post, postApp } from "./env";
import { pets } from "./pets";
import { beatShown } from "./pets/beat";
import { commandsTold, openCommandMenu } from "./util/appCommands";
import { HeldView } from "./util/heldView";
import { shell } from "./util/shell";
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

// The app's panels in the dashboard's place: its settings page (SettingsPage.tsx) and its log (LogPanel.tsx)
type Panel = "settings" | "log";
let shownPanel: Panel | null = null;

// Whether anyone sees the dashboard: its host says the page is visible, and no panel of the app's is in its place
let hostSays = true;
function dashboardSeen(): void {
  const seen = hostSays && shownPanel === null;
  hostVisible.set(seen);
  held.visible(seen); // (seen again: the newest state drawn)
}

// A panel: made the first time it's asked for, then shown in the dashboard's place (hidden, as it was, its pets still),
// each at its own scroll; Back brings the dashboard back
const panels: Partial<Record<Panel, HTMLElement>> = {};
const scrolled: Record<Panel | "dashboard", number> = { dashboard: 0, settings: 0, log: 0 };
function showPanel(which: Panel, key?: string): void {
  const root = document.getElementById("root");
  if (!root) return;
  let panel = panels[which];
  if (!panel) {
    panel = document.createElement("div");
    panel.id = which;
    panel.hidden = true;
    root.after(panel);
    panels[which] = panel;
    render(which === "settings" ? <SettingsPage post={postApp} onBack={hidePanel} /> : <LogPanel onBack={hidePanel} />, panel);
  }
  if (shownPanel !== which) {
    scrolled[shownPanel ?? "dashboard"] = window.scrollY;
    if (shownPanel === "log") logPutAway();
    (shownPanel ? panels[shownPanel]! : root).hidden = true;
    panel.hidden = false;
    shownPanel = which;
    window.scrollTo(0, scrolled[which]);
  }
  settingsShown.set(which === "settings" ? { key, at: performance.now() } : null);
  logShown.set(which === "log");
  dashboardSeen();
}
// The log put away (Back, or the settings in its place): the host stops sending lines, and the panel drops its own
function logPutAway(): void {
  postApp({ type: "appHide", what: "log" });
  dropLog();
}
function hidePanel(): void {
  const root = document.getElementById("root");
  const panel = shownPanel && panels[shownPanel];
  if (!root || !shownPanel || !panel) return;
  scrolled[shownPanel] = window.scrollY;
  if (shownPanel === "log") logPutAway();
  panel.hidden = true;
  root.hidden = false;
  shownPanel = null;
  settingsShown.set(null);
  logShown.set(false);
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
    // (the app's own: its settings page, in place of VS Code's Settings editor; its log, in place of VS Code's Output
    // view; its commands, for its toolbar and its command menu)
    case "appSettings":
      settingsTold.set(msg);
      break;
    case "appLog":
      gotLog(msg);
      break;
    case "appCommands":
      commandsTold.set(msg);
      break;
    case "appShow":
      if (msg.what === "settings" || msg.what === "log") showPanel(msg.what, msg.key);
      else if (msg.what === "commands") openCommandMenu();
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
  // (the app's command menu, over the page: VS Code's own palette is VS Code's)
  if (shell === "app") {
    const commands = document.createElement("div");
    commands.id = "commands";
    document.body.appendChild(commands);
    render(<CommandMenu post={postApp} inChat={false} />, commands);
  }
  post({ type: "ready" });
}

if (document.body) start();
else document.addEventListener("DOMContentLoaded", start, { once: true });
