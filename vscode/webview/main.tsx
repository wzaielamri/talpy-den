// The webview's entry: draws the dashboard from what the extension sends. In the app, its settings page and its log
// panel too, each in the dashboard's place while it shows (VS Code never sends appShow: its page never makes them), and
// its command menu (Ctrl+Shift+P; VS Code's page never draws it).
// In the app the dashboard's window shows the dashboard, the chat area beside it, or the chat area alone (VS
// Code never sends appArea, so its page stays the dashboard alone and never makes the area): <html> says which
// (area-dashboard, area-both, area-area: styles.css), the dashboard as wide as --dash-w beside the area, its sash's.
// The page starts with the area as the app keeps it (its config's area), its view shown before its first frame; the
// app's appArea after that. Ctrl+B (keys.mjs "area") goes through them in turn, and the view switch (area/ViewSwitch.tsx: the
// toolbar's, the area's bar's, the right-click menu) shows one; while a switch waits for the window's size the dashboard keeps its width
// (area/layout.ts), till the window's resize lands or the app says none will (viewSwitchFixed: a maximized window). In the area alone nobody sees the dashboard: it's held as a panel holds it. The dashboard's two
// narrow rules follow its own width in both clients (html.dash-max-640, html.dash-max-480: set before the first draw,
// then by a ResizeObserver on #root).
// The chat area's tiles (area/tiles.ts): what the app says of them (tileOpen, tile, tileReveal, tileClose) goes
// there; at each state message the tiles the layout has that aren't drawn are asked for (the session gone and back,
// the page loaded again); Ctrl+W and Ctrl+Tab are the tile with the keyboard's.
// In a window of the app's with no frame of the desktop's (its config's titleBar: util/shell.ts), the page draws the
// window's title bar (components/TitleBar.tsx) across its top, before its first frame: <html> says so (app-titled), and
// the page scrolls in its body, under the bar (util/pageScroll.ts, styles.css html.app-titled).

// (first: the dialog layer's key listener is registered as its module loads, so it's the first of the page's, whatever
// order the page draws in; a box's keys must never reach the page's own listeners)
import { DialogLayer } from "./components/DialogLayer";
import { followMovedRows, gotRecentMore, setTab } from "./util/ui";
import { render } from "preact";
import type { AppHostMessage } from "../../core/src/shared/app";
import type { TileHostMessage } from "../../core/src/shared/area";
import { AREA_VIEWS, type AreaView, nextView, validArea, withView } from "../../core/src/shared/area";
import type { HostMessage } from "../../core/src/shared/types";
import { bindingMatches, bindingsOf } from "../vendor/keys.mjs";
import { zoomOf } from "../../core/src/shared/pane";
import { framesTold } from "./sealed/make";
import { areaLayout, areaTold, changeArea, gotNewestLive, gotNewestState, tellAreaTo } from "./area/areaStore";
import { ChatArea } from "./area/ChatArea";
import { ViewMenu } from "./area/ViewSwitch";
import { bothSizeIs, chatActAnswered, closeChatTile, focusedTile, followTiles, gotTileMessage, tileKeys, tilesOnState, tilesTalkTo } from "./area/tiles";
import { drawnWidth, SWITCH_WAIT_MS, type Switching, switchLanded, viewLayout } from "./area/layout";
import { App } from "./components/App";
import { gotDeleteAsk } from "./components/DeleteAsk";
import { gotMoveAsk } from "./components/MoveAsk";
import { CommandMenu } from "./components/CommandMenu";
import { dropLog, gotLog, LogPanel, logShown } from "./components/LogPanel";
import { gotAgentsPage } from "./components/AgentsPage";
import { AgentsTab, gotShowAgents } from "./components/AgentsTab";
import { gotAccountsPage } from "./components/ClaudeCard";
import { gotAgentServers } from "./components/ModelServers";
import { gotStoredChats, OldChatsTab } from "./components/StoredChats";
import { gotSettingRow, SettingsPage, settingsShown, settingsTold, themeTold } from "./components/SettingsPage";
import { TitleBar } from "./components/TitleBar";
import { followWindow } from "./components/WindowControls";
import { isDark, ownTab, post, postApp, postFrames, postTile, postWindow } from "./env";
import { pets } from "./pets";
import { beatShown } from "./pets/beat";
import { commandsTold, openCommandMenu } from "./util/appCommands";
import { HeldView } from "./util/heldView";
import { onHostMessage } from "./util/hostMessages";
import { inChat } from "./util/openChats";
import { pageScrollbarWidth, pageScrollTo, pageScrollTop } from "./util/pageScroll";
import { shell, titleBar } from "./util/shell";
import { boxesFollowText } from "./util/textDirection";
import { colorsOnState } from "./util/chatColors";
import { FieldHold } from "./util/unseen";
import { hostVisible, limitsAnswer, liveViews, pageVisible, permsAnswer, projectsAnswer, petsVersion, readAgain, recapAgain, ruleWaits, viewState, weekAnswer, weekRevokeAnswer, weekRuleAnswer } from "./util/stores";

const MAC = typeof navigator !== "undefined" && /Mac/.test(navigator.platform);
const AREA_KEYS = bindingsOf("area", "app"); // (Ctrl+B)
const FIND_KEYS = bindingsOf("findChat", "app"); // (Ctrl+P)

// (while nobody sees the page, the state and the live views are kept, not drawn: nothing on it changes; the chat area
// reads newestState, never held)
const held = new HeldView({
  state: (state) => {
    liveViews.set(state.live ?? {});
    followMovedRows(state);
    // (Zoom: VS Code's view, its text; the app zooms its windows itself)
    if (shell === "vscode") document.documentElement.style.setProperty("--td-zoom", String(zoomOf(state.settings.zoom)));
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
    // (the settings page: a value to the app's host; a row the core fills in to the window's session)
    render(which === "settings" ? <SettingsPage post={postApp} postCore={post} onBack={hidePanel} /> : <LogPanel onBack={hidePanel} />, panel);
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

// The view shown (<html>'s class), the dashboard's scroll while the area alone hides it, the area once it's made, the
// dashboard's width as drawn (--dash-w), and a switch waiting for the window's size
let shownView: AreaView = "dashboard";
let dashScroll = 0;
let areaMade = false;
let drawnColumn = 0;
let switching: (Switching & { timer: ReturnType<typeof setTimeout> }) | null = null;
// (the dashboard's width as its sash's drag has it, null: none under way; a change of the layout meanwhile keeps it)
let sashWidth: number | null = null;
// (the window's width as each view was last seen at rest, the app keeping each view's size: what a switch's resize
// lands at, so one of a switch before it landing late ends no other: area/layout.ts switchLanded)
const restWidth: Partial<Record<AreaView, number>> = {};
const html = document.documentElement;
const dashWidth = (px: number) => {
  drawnColumn = px;
  html.style.setProperty("--dash-w", `${px}px`);
};

// The dashboard's width and whether it's held as a column (a switch to it waiting for the window to shrink), as the
// view, the window and a switch under way have it
function layOut(): void {
  const layout = viewLayout(areaLayout.get(), innerWidth, switching, sashWidth);
  html.classList.toggle("area-switching", layout.held);
  dashWidth(layout.dashWidth);
}

// The switch's resize landed, or none came in time: the window's layout as it is
function switched(): void {
  if (!switching) return;
  clearTimeout(switching.timer);
  switching = null;
  layOut();
}

// The area as the page has it now: its view's class, the dashboard's width beside it, the area made the first time
// it shows; the dashboard where it was scrolled to, seen or not. first: as the page starts (no switch)
function showArea(first = false): void {
  const area = areaLayout.get();
  const before = shownView;
  const changed = area.view !== before;
  if (changed && !first) {
    if (before !== "area") dashScroll = pageScrollTop(); // (as it scrolls in the view it leaves)
    const drawn = switching && before === "dashboard" ? drawnColumn : drawnWidth(area, before, innerWidth, drawnColumn);
    // (the window's width as it begins, when no switch waited then: none of another's resizes is on its way)
    const width = switching ? undefined : innerWidth;
    clearTimeout(switching?.timer);
    switching = { from: before, drawn, width, timer: setTimeout(switched, SWITCH_WAIT_MS) };
  }
  for (const v of AREA_VIEWS) html.classList.toggle(`area-${v}`, v === area.view);
  layOut();
  if (area.view !== "dashboard") makeArea();
  shownView = area.view;
  if (!changed && !first) return;
  if (area.view !== "area" && !first) pageScrollTo(dashScroll);
  dashboardSeen();
}

function makeArea(): void {
  if (areaMade) return;
  areaMade = true;
  // (the shell's ground between the dashboard's and the area's cards follows the window's focus, as VS Code's title bar
  // part sets its --modern-ui-shell-background: modernUI.shellBackground, inactiveShellBackground: styles.css)
  const focusIs = (focused: boolean) => html.classList.toggle("area-unfocused", !focused);
  focusIs(document.hasFocus());
  addEventListener("focus", () => focusIs(true));
  addEventListener("blur", () => focusIs(false));
  const el = document.createElement("div");
  el.id = "area";
  const dialogs = document.getElementById("dialogs"); // (under the dialogs and the command menu)
  if (dialogs) dialogs.before(el);
  else document.body.appendChild(el);
  render(<ChatArea onDashWidth={dashDragged} />, el);
}

// The dashboard's sash dragged: its width as the drag has it (drawn at once), null as it ends (the area's kept width
// then, which its end gave it)
function dashDragged(px: number | null): void {
  sashWidth = px;
  if (px === null) layOut();
  else dashWidth(px);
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
onHostMessage((message) => {
  const msg = message as HostMessage | AppHostMessage | TileHostMessage | null;
  if (!msg || typeof msg !== "object") return;
  // (the app's: the window won't take the view's size, a maximized one keeps it; the switch ends at once, the layout the
  // window's as it is)
  switch (msg.type) {
    case "viewSwitchFixed":
      return switched();
    case "chatActDone":
      chatActAnswered(msg.id, msg.ok === true);
      break;
    case "state":
      colorsOnState(msg.state);
      gotNewestState(msg.state); // (first: the area's, never held)
      held.gotState(msg.state);
      if (shell === "app") tilesOnState(); // (a tile not drawn asked for: the page began, the session's back)
      break;
    case "live":
      gotNewestLive(msg.live ?? {});
      held.gotLive(msg.live ?? {});
      break;
    case "inChat":
      inChat.set(msg.chat ?? null);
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
    case "ruleWaits":
      ruleWaits.set(msg);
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
    // (the Agents page: the app's settings page's section, VS Code's tab)
    case "accountsPage":
      gotAccountsPage(msg);
      break;
    case "agentsPage":
      gotAgentsPage(msg);
      break;
    case "storedChats":
      gotStoredChats(msg);
      break;
    case "agentServers":
      gotAgentServers(msg);
      break;
    case "showAgents": // (VS Code's asked for)
      gotShowAgents(msg);
      break;
    // (the app's own: its settings page, in place of VS Code's Settings editor; its log, in place of VS Code's Output
    // view; its commands, for its toolbar and its command menu)
    case "appSettings":
      settingsTold.set(msg);
      break;
    case "settingRow": // (a row of the settings page the core fills in: the session's)
      gotSettingRow(msg);
      break;
    case "appLog":
      gotLog(msg);
      break;
    case "appTheme": // (the theme the app's colours follow: the settings page's line)
      themeTold.set(msg.theme);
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
    // (the chat area's tiles: the app's AppTiles)
    case "tileOpen":
    case "tile":
    case "tileReveal":
    case "tileClose":
    case "tileSessionLost":
      if (shell === "app") gotTileMessage(msg);
      break;
    case "closeTile":
      // (Hide or Delete closed its chat: its tile too)
      if (shell === "app" && typeof msg.key === "string") closeChatTile(msg.key);
      break;
  }
});

document.addEventListener("visibilitychange", () => pageVisible.set(document.visibilityState !== "hidden"));
pets.onPetsChanged(() => petsVersion.set(petsVersion.get() + 1));

function start(): void {
  // VS Code swaps the body's theme class when the theme changes, and its
  // colors (the html element's style) also from one dark theme to another
  pets.setDark(isDark());
  const themed = new MutationObserver(() => pets.setDark(isDark()));
  themed.observe(document.body, { attributes: true, attributeFilter: ["class"] });
  themed.observe(document.documentElement, { attributes: true, attributeFilter: ["style"] });

  // (the app's window's own title bar: the page laid out under it from the start, the area too)
  if (shell === "app" && titleBar) html.classList.add("app-titled");
  boxesFollowText();
  const root = document.createElement("div");
  root.id = "root";
  document.body.appendChild(root);
  // (the app's: the chat area as the app keeps it, its view shown before the first frame; each change made here told
  // back. The rest of the app's below, once the page's layers are made)
  if (shell === "app") {
    tellAreaTo(postApp);
    framesTold(postFrames);
    tilesTalkTo(postTile, post);
    const told = (window as { TALPY_DEN?: { area?: unknown; bothSize?: { width?: unknown; height?: unknown } } }).TALPY_DEN;
    const kept = validArea(told?.area);
    const both = told?.bothSize;
    if (both && typeof both.width === "number" && typeof both.height === "number") bothSizeIs({ width: both.width, height: both.height });
    if (kept) areaTold(kept);
    showArea(true);
    restWidth[shownView] = innerWidth;
    if (both && typeof both.width === "number" && restWidth.both === undefined) restWidth.both = both.width;
    areaLayout.subscribe(() => showArea());
  }
  // (the app's window's own title bar, across its top, the page under it from its first frame; its title as the area
  // is, which the page has now)
  if (shell === "app" && titleBar) {
    followWindow(postWindow);
    const bar = document.createElement("div");
    bar.id = "titlebar";
    document.body.prepend(bar);
    render(<TitleBar onFind={() => post({ type: "findChat" })} />, bar);
  }
  // (the dashboard's narrow rules by its width now, before it's first drawn, so the first frame is as the media rules
  // drew it; then as it changes)
  narrowRules(root.getBoundingClientRect().width);
  new ResizeObserver((entries) => narrowRules(entries[entries.length - 1].contentRect.width)).observe(root);
  render(ownTab === "agents" ? <AgentsTab post={post} /> : ownTab === "oldChats" ? <OldChatsTab post={post} /> : <App />, root);
  // (VS Code doesn't say which view has the keyboard: the page does, so a dialog shows on the one you're in,
  // vscode/src/pageDialogs.ts)
  if (shell === "vscode") {
    const focused = () => post({ type: "focus", on: true });
    addEventListener("focus", focused);
    if (document.hasFocus()) focused();
  }
  // (dialogs the page draws, over it: every one of the app's; New Chat in VS Code, whose own boxes show the rest. Its
  // capture listener for keys must stay the page's first: it is, registered as DialogLayer.tsx loads, not as this draws)
  const dialogs = document.createElement("div");
  dialogs.id = "dialogs";
  document.body.appendChild(dialogs);
  render(<DialogLayer post={post} />, dialogs);
  // (the app's command menu, over the page: VS Code's own palette is VS Code's)
  if (shell === "app") {
    const commands = document.createElement("div");
    commands.id = "commands";
    document.body.appendChild(commands);
    render(<CommandMenu post={postApp} inChat={false} tileChat={() => focusedTile() !== null} />, commands);
    // (the views' right-click menu, on the chat area's ground and bar and the dashboard's empty space: area/ViewSwitch.tsx)
    const viewMenu = document.createElement("div");
    viewMenu.id = "view-menu";
    document.body.appendChild(viewMenu);
    render(<ViewMenu />, viewMenu);
    // (Ctrl+B anywhere in the window, as VS Code's Toggle Primary Side Bar Visibility, once a press; the window's
    // size: a switch's landed, else the dashboard's width beside the area kept inside the window)
    window.addEventListener("keydown", (e) => {
      if (e.isComposing || e.defaultPrevented) return;
      // (Ctrl+W, Ctrl+Tab: the tile with the keyboard's; in the dashboard's part, nothing of the tiles')
      if (tileKeys(e)) return e.preventDefault();
      // (Ctrl+P anywhere in the window: Find a Chat, the title bar's search box, as VS Code's Quick Open)
      if (FIND_KEYS.some((b) => bindingMatches(b, e, MAC))) {
        e.preventDefault();
        if (!e.repeat) post({ type: "findChat" });
        return;
      }
      // (the dashboard's part, not a tile's, whose Talpy Chat has its own: Ctrl+F finds a chat, Ctrl+= Ctrl+- Ctrl+0 zoom)
      if (e.ctrlKey && !e.altKey && !e.metaKey && focusedTile() === null) {
        const zoom = e.key === "=" || e.key === "+" ? 1 : e.key === "-" ? -1 : e.key === "0" ? 0 : null;
        if (zoom !== null) {
          e.preventDefault();
          post({ type: "zoom", step: zoom });
          return;
        }
        if (!e.shiftKey && e.key.toLowerCase() === "f") {
          e.preventDefault();
          if (!e.repeat) post({ type: "findChat" });
          return;
        }
      }
      if (!AREA_KEYS.some((b) => bindingMatches(b, e, MAC))) return;
      e.preventDefault();
      if (!e.repeat) switchView();
    });
    followTiles();
    window.addEventListener("resize", () => {
      if (switching && !switchLanded(shownView, switching, innerWidth, restWidth)) return;
      restWidth[shownView] = innerWidth;
      // (both's size as it is now: what a tile added from the dashboard alone is placed for, area/tiles.ts)
      if (shownView === "both") bothSizeIs({ width: innerWidth, height: innerHeight });
      if (switching) switched();
      else if (shownView === "both") layOut();
    });
  }
  post({ type: "ready" });
}

if (document.body) start();
else document.addEventListener("DOMContentLoaded", start, { once: true });
