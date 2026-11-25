// The webview's entry: draws the dashboard from what the extension sends. In the app, its settings page and its log
// panel too, each in the dashboard's place while it shows (VS Code never sends appShow: its page never makes them), and
// its command menu (Ctrl+Shift+P; VS Code's page never draws it).
// In the app the dashboard's window shows the dashboard, the chat area beside it, or the chat area alone (Task 19b; VS
// Code never sends appArea, so its page stays the dashboard alone and never makes the area): <html> says which
// (area-dashboard, area-both, area-area: styles.css), the dashboard as wide as --dash-w beside the area, its sash's.
// Ctrl+B (keys.mjs "area") and the toolbar's Switch Dashboard and Chat Area go through them in turn. In the area alone
// nobody sees the dashboard: it's held as a panel holds it. The dashboard's two narrow rules follow its own width in
// both clients (html.dash-max-640, html.dash-max-480: set before the first draw, then by a ResizeObserver on #root).

// (first: the dialog layer's key listener is registered as its module loads, so it's the first of the page's, whatever
// order the page draws in; a box's keys must never reach the page's own listeners)
import { DialogLayer } from "./components/DialogLayer";
import { followMovedRows, gotRecentMore, setTab } from "./util/ui";
import { render } from "preact";
import type { AppHostMessage } from "../../core/src/shared/app";
import { AREA_VIEWS, type AreaView, nextView, withView } from "../../core/src/shared/area";
import type { HostMessage } from "../../core/src/shared/types";
import { bindingMatches, bindingsOf } from "../vendor/keys.mjs";
import { areaLayout, areaTold, changeArea, gotNewestLive, gotNewestState, tellAreaTo } from "./area/areaStore";
import { ChatArea, dashWidthIn } from "./area/ChatArea";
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
import { pageScrollbarWidth, pageScrollTo, pageScrollTop } from "./util/pageScroll";
import { shell } from "./util/shell";
import { FieldHold } from "./util/unseen";
import { hostVisible, limitsAnswer, liveViews, pageVisible, permsAnswer, projectsAnswer, petColorsVersion, readAgain, recapAgain, viewState, weekAnswer, weekRevokeAnswer, weekRuleAnswer } from "./util/stores";

const MAC = typeof navigator !== "undefined" && /Mac/.test(navigator.platform);
const AREA_KEYS = bindingsOf("area", "app"); // (Ctrl+B)

// (while nobody sees the page, the state and the live views are kept, not drawn: nothing on it changes; the chat area
// reads newestState, never held)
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

// Whether anyone sees the dashboard: its host says the page is visible, no panel of the app's is in its place, and
// the chat area isn't alone in the window
let hostSays = true;
function dashboardSeen(): void {
  const seen = hostSays && shownPanel === null && areaLayout.get().view !== "area";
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
  revealDashboard();
  if (shownPanel !== which) {
    scrolled[shownPanel ?? "dashboard"] = pageScrollTop();
    if (shownPanel === "log") logPutAway();
    (shownPanel ? panels[shownPanel]! : root).hidden = true;
    panel.hidden = false;
    shownPanel = which;
    pageScrollTo(scrolled[which]);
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
  scrolled[shownPanel] = pageScrollTop();
  if (shownPanel === "log") logPutAway();
  panel.hidden = true;
  root.hidden = false;
  shownPanel = null;
  settingsShown.set(null);
  logShown.set(false);
  dashboardSeen();
  pageScrollTo(scrolled.dashboard);
}

// ---------------------------------------------------------------- the chat area (the app's)

// The view shown (<html>'s class), the dashboard's scroll while the area alone hides it, and the area once it's made
let shownView: AreaView = "dashboard";
let dashScroll = 0;
let areaMade = false;
const html = document.documentElement;
const dashWidth = (px: number) => html.style.setProperty("--dash-w", `${px}px`);

// The area as the page has it now: its view's class, the dashboard's width beside it, the area made the first time
// it shows; the dashboard where it was scrolled to, seen or not
function showArea(): void {
  const area = areaLayout.get();
  const before = shownView;
  if (area.view !== before && before !== "area") dashScroll = pageScrollTop(); // (as it scrolls in the view it leaves)
  for (const v of AREA_VIEWS) html.classList.toggle(`area-${v}`, v === area.view);
  dashWidth(dashWidthIn(area, innerWidth));
  if (area.view !== "dashboard") makeArea();
  shownView = area.view;
  if (area.view === before) return;
  if (area.view !== "area") pageScrollTo(dashScroll);
  dashboardSeen();
}

function makeArea(): void {
  if (areaMade) return;
  areaMade = true;
  const el = document.createElement("div");
  el.id = "area";
  const dialogs = document.getElementById("dialogs"); // (under the dialogs and the command menu)
  if (dialogs) dialogs.before(el);
  else document.body.appendChild(el);
  render(<ChatArea onDashWidth={dashWidth} />, el);
}

// Ctrl+B and Switch Dashboard and Chat Area: the next view, told to the app (which sizes the window for it)
function switchView(): void {
  const area = areaLayout.get();
  changeArea(withView(area, nextView(area.view)));
}

// Something of the dashboard's asked for while the area is alone (a panel, a tab the host shows): the dashboard shows
// beside it again, as VS Code shows its side bar for a view of it
function revealDashboard(): void {
  if (areaLayout.get().view === "area") changeArea(withView(areaLayout.get(), "both"));
}

// The dashboard's narrow rules by its own width, its scrollbar's too (as the media rules they were had the window's):
// as wide as the window, or as --dash-w beside the area; hidden (the area alone, a panel in its place), as they were
const NARROW = [640, 480];
function narrowRules(rootWidth: number): void {
  if (rootWidth <= 0) return;
  const width = rootWidth + pageScrollbarWidth();
  for (const max of NARROW) html.classList.toggle(`dash-max-${max}`, width <= max);
}

// Listen before saying "ready": the first state comes right after it
window.addEventListener("message", (event: MessageEvent) => {
  const msg = event.data as HostMessage | AppHostMessage | null;
  if (!msg || typeof msg !== "object") return;
  switch (msg.type) {
    case "state":
      gotNewestState(msg.state); // (first: the area's, never held)
      held.gotState(msg.state);
      break;
    case "live":
      gotNewestLive(msg.live ?? {});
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
      revealDashboard();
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
    case "appArea":
      areaTold(msg.area);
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
  // (the dashboard's narrow rules by its width now, before it's first drawn, so the first frame is as the media rules
  // drew it; then as it changes)
  narrowRules(root.getBoundingClientRect().width);
  new ResizeObserver((entries) => narrowRules(entries[entries.length - 1].contentRect.width)).observe(root);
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
    // (the chat area: as the app tells it, each change made here told back; Ctrl+B anywhere in the window, as VS
    // Code's Toggle Primary Side Bar Visibility; the dashboard's width beside it kept inside the window)
    tellAreaTo(postApp);
    areaLayout.subscribe(showArea);
    window.addEventListener("keydown", (e) => {
      if (e.isComposing || e.defaultPrevented || !AREA_KEYS.some((b) => bindingMatches(b, e, MAC))) return;
      e.preventDefault();
      switchView();
    });
    window.addEventListener("resize", () => {
      if (shownView === "both") dashWidth(dashWidthIn(areaLayout.get(), innerWidth));
    });
  }
  post({ type: "ready" });
}

if (document.body) start();
else document.addEventListener("DOMContentLoaded", start, { once: true });
