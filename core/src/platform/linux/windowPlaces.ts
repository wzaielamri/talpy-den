// What KWin does for the app's windows, through a script of the app's (on KDE only, Wayland or X11): on Plasma's
// Wayland it puts them back where they were (release 4; the owner, after the tray hid the dashboard and brought it back
// elsewhere: "isn't it more intuitive to bring it back exactly where it was?"), and it tells the app which of them
// nobody sees (release 3b, Task 33), so those draw nothing.
// - Why KWin: a window the app hides (the dashboard to the tray; show()'s re-map for focus, app/src/main/pageWindow.ts)
//   is gone for KWin, as Chromium ends a window's toplevel as it hides it on Wayland and makes a new one as it shows
//   it, which KWin places as a new window. A window can't place itself on Wayland (Electron's place is always 0,0
//   there), KWin can: as the widget's chat pane is put beside its popup (jump.py's KWIN_PLACE_SCRIPT), a KWin script
//   puts the app's windows back. Not on X11, where Electron places its windows itself and a shown window keeps its
//   place (want.place: on Wayland only). And only KWin knows which windows you can see: Chromium 156 isn't told a
//   window was minimized by KWin (its task bar, a shortcut, the desktop's title bar), is on another desktop or
//   activity, hidden by Show Desktop, or covered by other windows (it reads Wayland's suspended state, but doesn't make
//   it the page's visibilityState).
// - The places (PLACES_SCRIPT, with want.place): when one of the app's windows goes (KWin's windowRemoved, as it hides
//   or closes), it keeps where KWin had it: its frame, its screen (by name), maximized, its tile, on all desktops or all
//   activities, kept above or below; as one comes (windowAdded, before it's drawn), it puts it back there: moved, not
//   resized (the app may have resized it meanwhile: a view switch while the dashboard was hidden), and then kept inside
//   its screen's work area as fitScreen does (app/src/main/windows.ts); maximized, it's maximized on that screen again
//   (Chromium asks for maximized itself as it shows a window it had maximized: restored, it goes to its screen's
//   corner, as KWin never saw it otherwise; a place to restore it to, given to KWin's setMaximize, isn't taken by a
//   window maximized already); tiled, put in its tile again (one on that screen). A screen that's gone, or a place
//   no longer on it: KWin places it as it would. Its desktop and activity are the ones you're on (it shows where you
//   brought it up), unless it was on all of them. What a nested KWin 6.8 (kwin_wayland --virtual) showed with
//   Electron 45: a hidden window is KWin's windowRemoved (its frame still there), a shown one windowAdded at KWin's own
//   place, and the move there lands before it's drawn.
// - The places the app keeps (release 3b, Task 36; with want.place and want.bus, Wayland's): a window the script's own
//   memory doesn't place (the dashboard the first time in this KWin, every chat window) waits for the app's answer to
//   its "added" (KWinAnswer: the place the app kept for its chat, by the chat's id, or for the dashboard, across
//   restarts; beside the dashboard, BESIDE_JS, for a chat with none), moved as it comes (callDBus's reply callback),
//   inside its screen's work area and no larger than it (the screen may have changed since); no answer (the app gone),
//   or {}: KWin's own place. It's held unseen (opacity 0) till it's there: KWin draws a new window where it placed it,
//   on the screen you're on, and the answer comes a few ms later, maybe for another screen (the owner, with two
//   screens: "it first pops on the main screen and quickly changes to the other"); shown once it's where it was put
//   (moved, or maximized on its screen), at once when the answer is KWin's own place, and HOLD_MS after it came at
//   most (KWin's QTimer; none, as in a KWin without it: not held). A place told has the window's own size too (client: its frame
//   less the title bar KWin draws), which the app makes the window at. The script tells the app where a
//   window is ("moved") as a move or resize ends, as it's maximized or tiled, or sent to another screen, and where it was
//   as it goes ("gone" with its place): one still open as the app quits keeps its last place. The answer comes a few
//   ms after KWin placed the window, and KWin can undo it a ms later, as the window acknowledges a configure that
//   carried KWin's place (the nested KWin 6.8 with Electron 45): moveTo puts it there again.
// - Who sees a window (the same script, with want.bus: the app's name on the session bus, appBus.ts, which answers
//   KWin's connection only): the script tells the app, in KWinWords (JSON, through callDBus, from KWin's own
//   connection: the owner of org.kde.KWin, as appBus.ts checks), of each window of the app's KWin has: "added" as it
//   comes (an Ask; "existing" for each one already there as the script starts, the app's windows shown before it
//   loaded), "gone" as it goes, and "seen" (a Tell, only on a change: a window starts seen) as it can't be seen, or
//   can again. A window can't be seen (SEEN_JS seenOf) when it's minimized, on another desktop (its screen's, with a
//   desktop per screen) and not on all, in another activity, hidden (Show Desktop hides every window), or covered all
//   over by the windows above it in KWin's stacking order: normal windows and dialogs that are themselves shown and
//   opaque (opacity 1: one KWin draws see-through leaves what's under it in sight), together, a strip thinner than 4 px
//   left showing between them counted as covered (covers: package/contents/ui/cover.mjs's, the widget's CoverWatch).
//   It's worked out again only on KWin's signals, as a loop over the windows above each of the app's: no timer, no
//   polling. KWin 6.8's scripts have no stacking order or Show Desktop signal on the workspace, nor a property for a
//   window hidden by Show Desktop (found at run time in the nested KWin, tools/kwin/nested.sh: the names the binary has
//   aren't all the scripts'), so it follows each window's own signals (stackingOrderChanged, frameGeometryChanged,
//   minimizedChanged, desktopsChanged, activitiesChanged, opacityChanged, hiddenChanged), the workspace's
//   windowAdded, windowRemoved, currentDesktopChanged and currentActivityChanged, and Show Desktop through each
//   window's hiddenByShowDesktopChanged and KWin's own showingDesktop, asked of org.kde.KWin through callDBus (its D-Bus
//   property; answered at once, its answer given to the callback). Till KWin answers, the desktop isn't taken as shown
//   (a window it hid comes back seen at once, and one it hides goes unseen once KWin says so): a window you look at is
//   never left unseen by an answer that doesn't come. A window closed stays in the stacking order for a moment
//   (KWin's deleted; its close animation): it covers nothing. Another program's window that meets none of the app's
//   (moved: before or after) changes nothing, so nothing is worked out again for it (a drag elsewhere on the screen, a
//   raise elsewhere, which tells each window whose place in the stack changed).
// - Whose windows: the app's process's (its pid: the Electron main process holds the Wayland connection, and sets
//   _NET_WM_PID on X11) whose app id (desktop file name, or resource class) is the app's. The dashboard is the one
//   titled as the dashboard is; a chat window, one whose title ends as a chat window's does. A chat window has no key
//   KWin could see but its title, which changes with the chat's name and which two chats of one name share: with the
//   app's word (want.bus) its place is the app's answer, by its chat; without it, a chat window is put back only when
//   it comes back at once, the same title (show()'s re-map for focus: the app hides and shows it), CHAT_BACK_MS at most
//   after it went, and one closed and opened again later is placed by KWin. The app finds which of its windows a KWin
//   window is by its title too (app/src/main/kwin.ts).
// - KWinPlaces: loaded once as the app starts, through gdbus, as jump.py loads its scripts: unloadScript (one of an
//   app that ended without unloading it; its answer also says KWin's scripting is there), loadScript of the script's
//   file, then its run. The file is written once into a private folder and kept while the script is loaded (KWin reads
//   it as it runs it, on a thread of its own: run answers before the script has run), removed as the app quits, when
//   the script is unloaded (a gdbus call that outlives the app's exit). KWin that comes back (org.kde.KWin's owner
//   changed, told by the bus's NameOwnerChanged that the tray's watch follows: owners) gets it loaded again (Electron
//   45 leaves as its compositor goes, "Lost connection to Wayland compositor", as the nested KWin showed: so only a
//   KWin that comes back under an app still running, X11's). No gdbus, no session bus, or no KWin scripting: said
//   once, and the windows are placed as new ones, and drawn as their own events say. The script calls the app only
//   while one of the app's windows is there (its pid's): one left loaded by an app that crashed calls no one.

import { spawn } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { helperEnv, runProcess } from "../../agents/claudeCode/backend";
import { BESIDE_GAP, BESIDE_JS, type BesideWant } from "../../app/beside";
import { type Where, whereOf } from "../../app/placesKept";
import type { Disposable, Event } from "../../events";
import type { APP_BUS } from "./appBus";
import { isKde } from "./desktop";
import { gvariantString } from "./notifications";
import { privateDir } from "./runtime";

export const PLACES_NAME = "talpy-den-app-places"; // (the script's name in KWin)
export const KWIN = "org.kde.KWin";
export const CHAT_BACK_MS = 2000; // (a chat window that comes back this long at most after it went: put back)
export const COVER_SLACK = 4; // (a strip of a window thinner than this, left showing between the windows over it: covered)
export const HOLD_MS = 300; // (a window that waits for the app's answer is held unseen this long at most)
const CALL_MS = 5000;

// The app's windows, as the script knows them: the app's pid and id (its desktop file's name), the dashboard's title
// and the end of a chat window's; the app's name on the session bus, to tell it who sees its windows (null: nobody's
// told); and whether the script puts its windows back (Wayland's)
export interface PlacesWant { pid: number; id: string; dashboard: string; chat: string; bus: typeof APP_BUS | null; place: boolean }

// What KWin's script tells the app of one of its windows (id: KWin's for it, its internalId)
export type KWinWord =
  | { kind: "added"; id: string; caption: string; existing?: true } // (Ask, answered with a KWinAnswer)
  | { kind: "seen"; id: string; seen: boolean } // (Tell, only on a change)
  | { kind: "gone"; id: string; place?: Where } // (Tell; with places, where it was)
  | { kind: "moved"; id: string; place: Where }; // (Tell, with places: a move or resize ended, maximized, tiled, another screen)

// The app's answer to "added" (with places, for a window the script's own memory doesn't place): where it goes (the
// place the app kept for it), or beside the dashboard (a chat with none); {}: KWin's own place
export interface KWinAnswer { place?: Where; beside?: BesideWant }

// A word as the script says it (JSON, parsed), or undefined when it isn't one
export function kwinWord(v: unknown): KWinWord | undefined {
  if (!v || typeof v !== "object") return undefined;
  const w = v as Record<string, unknown>;
  if (typeof w.id !== "string" || !w.id) return undefined;
  if (w.kind === "added" && typeof w.caption === "string") return { kind: "added", id: w.id, caption: w.caption, ...(w.existing === true ? { existing: true } : {}) };
  if (w.kind === "seen" && typeof w.seen === "boolean") return { kind: "seen", id: w.id, seen: w.seen };
  const place = whereOf(w.place);
  if (w.kind === "gone") return { kind: "gone", id: w.id, ...(place ? { place } : {}) };
  if (w.kind === "moved" && place) return { kind: "moved", id: w.id, place };
  return undefined;
}

// Who sees a window, as the script works it out (seenOf), and covers, the same text in the script and in its tests:
// plain ES2017, no import. now: { desktop(w): the desktop you're on where w is, activity: yours, showingDesktop }
export const SEEN_JS = `\
const SLACK = ${COVER_SLACK};
function rectOf(g) {
    return {x: g.x, y: g.y, width: g.width, height: g.height};
}
function meets(a, b) {
    return a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
}
// The pieces of r that none of the rects covers, a strip thinner than slack dropped (cover.mjs's uncovered)
function uncovered(r, rects, slack) {
    let left = r.width > 0 && r.height > 0 ? [r] : [];
    for (let i = 0; i < rects.length && left.length > 0; i++) {
        const w = rects[i], next = [];
        for (let j = 0; j < left.length; j++) {
            const p = left[j], pr = p.x + p.width, pb = p.y + p.height, wr = w.x + w.width, wb = w.y + w.height;
            if (w.x >= pr || wr <= p.x || w.y >= pb || wb <= p.y) {
                next.push(p);
                continue;
            }
            const top = Math.max(p.y, w.y), bottom = Math.min(pb, wb);
            const cut = [{x: p.x, y: p.y, width: p.width, height: w.y - p.y}, {x: p.x, y: wb, width: p.width, height: pb - wb},
                         {x: p.x, y: top, width: w.x - p.x, height: bottom - top}, {x: wr, y: top, width: pr - wr, height: bottom - top}];
            for (let k = 0; k < cut.length; k++)
                if (cut[k].width >= slack && cut[k].height >= slack) next.push(cut[k]);
        }
        left = next;
    }
    return left;
}
// Whether the rects cover all of r (cover.mjs's covers)
function covers(rects, r, slack) {
    return rects.length > 0 && uncovered(r, rects, slack).length === 0;
}
function onDesktop(w, now) {
    if (w.onAllDesktops) return true;
    const current = now.desktop(w), on = w.desktops;
    for (let i = 0; i < on.length; i++)
        if (on[i] === current || (!!on[i] && !!current && on[i].id === current.id)) return true;
    return false;
}
function inActivity(w, now) {
    const on = w.activities;
    return !now.activity || !on || on.length === 0 || on.indexOf(now.activity) >= 0;
}
// Whether w, one of the app's windows, can be seen: shown, and not covered all over by the windows above it in windows
// (KWin's stacking order, the bottom one first) that hide what's under them
function seenOf(w, windows, now) {
    if (w.deleted || w.minimized || w.hidden || now.showingDesktop || !onDesktop(w, now) || !inActivity(w, now)) return false;
    let at = -1;
    for (let i = 0; i < windows.length; i++)
        if (windows[i] === w) { at = i; break; }
    if (at < 0) return true;
    const r = rectOf(w.frameGeometry), over = [];
    for (let i = at + 1; i < windows.length; i++) {
        const o = windows[i];
        if (o.deleted || o.minimized || o.hidden || !(o.normalWindow || o.dialog) || !(o.opacity >= 1)) continue;
        const g = rectOf(o.frameGeometry);
        if (meets(g, r) && onDesktop(o, now) && inActivity(o, now)) over.push(g);
    }
    return !covers(over, r, SLACK);
}
`;

// The script KWin runs, with the app's windows' description in place of %WANT%
export const PLACES_SCRIPT = `\
// Talpy Den's app: its windows come back where they were, and the app is told which of them nobody sees
// (core/src/platform/linux/windowPlaces.ts)
const app = %WANT%;
%SEEN%
%BESIDE%
const GAP = ${BESIDE_GAP};
let dashboard = null, chat = null, placed = null; // (placed: the window the script's own memory placed last, as it came)
function mine(w) {
    return w.normalWindow && w.pid === app.pid && (w.desktopFileName === app.id || w.resourceClass === app.id);
}
function captionOf(w) {
    return String(typeof w.captionNormal === "string" ? w.captionNormal : w.caption);
}
function isChat(caption) {
    return caption.length > app.chat.length && caption.slice(-app.chat.length) === app.chat;
}
function rect(g) {
    return {x: g.x, y: g.y, width: g.width, height: g.height};
}
function screenNamed(name) {
    const screens = workspace.screens;
    for (let i = 0; i < screens.length; i++)
        if (screens[i].name === name) return screens[i];
    return null;
}
// (a place kept with no screen's name, Electron's on X11: the screen its middle is on)
function screenAt(f) {
    const screens = workspace.screens, cx = f.x + f.width / 2, cy = f.y + f.height / 2;
    for (let i = 0; i < screens.length; i++) {
        const g = screens[i].geometry;
        if (cx >= g.x && cx < g.x + g.width && cy >= g.y && cy < g.y + g.height) return screens[i];
    }
    return null;
}
function inside(r, s) {
    return r.x >= s.x && r.y >= s.y && r.x + r.width <= s.x + s.width && r.y + r.height <= s.y + s.height;
}
// Where w is: its frame, its screen (by name), maximized, full screen, on all desktops or activities, kept above or below;
// and its own size, the title bar KWin draws left out (client: the size the app makes it at, else it grew by its title
// bar each time it came back)
function whereOf(w) {
    const was = {frame: rect(w.frameGeometry), screen: w.output ? w.output.name : "", maximize: w.maximizeMode || 0,
                 fullScreen: !!w.fullScreen, onAllDesktops: !!w.onAllDesktops, allActivities: !!w.activities && w.activities.length === 0,
                 keepAbove: !!w.keepAbove, keepBelow: !!w.keepBelow};
    const c = w.clientGeometry;
    if (c && c.width > 0 && c.height > 0) was.client = {width: c.width, height: c.height};
    return was;
}
function gone(w) {
    if (!mine(w)) return;
    const caption = captionOf(w), was = whereOf(w);
    was.tile = w.tile || null;
    was.caption = caption;
    was.at = Date.now();
    if (caption === app.dashboard) dashboard = was;
    else if (isChat(caption) && !app.bus) chat = was; // (with the app's word, a chat window's place is its chat's: the app's)
}
// w moved to (its frame), and held there a moment: KWin can put a window it just placed back where it placed it, as the
// window acknowledges a configure KWin had sent with that place (seen in a nested KWin 6.8 with Electron 45: the
// app's answer, a few ms after the window came, undone a ms later). So it's put there again as that comes: when it's
// back at its frame from before, place and size, twice at most, within its next few moves; never once you move or
// resize it, it's maximized, full screen or tiled, or it went anywhere else (no timer): a later maximize whose corner
// is where KWin first put it is yours. (A frame within a pixel of one is it: KWin may put a window on the screen's
// pixels, scaled)
function sameRect(g, r) {
    return Math.abs(g.x - r.x) < 1 && Math.abs(g.y - r.y) < 1 && Math.abs(g.width - r.width) < 1 && Math.abs(g.height - r.height) < 1;
}
function moveTo(w, to) {
    const from = rect(w.frameGeometry);
    let moves = 4, again = 2;
    const check = function () {
        const g = w.frameGeometry;
        if (w.deleted || w.move || w.resize || w.maximizeMode || w.fullScreen || w.tile || --moves < 0 || !(sameRect(g, from) || sameRect(g, to))) {
            w.frameGeometryChanged.disconnect(check);
            return;
        }
        if (!sameRect(g, from) || again <= 0) return;
        again--;
        w.frameGeometry = {x: to.x, y: to.y, width: to.width, height: to.height};
    };
    w.frameGeometry = to;
    w.frameGeometryChanged.connect(check);
}
// w put where a window was (the script's own memory, or the place the app kept): moved there, not resized (the app
// may have resized it meanwhile), kept inside its screen's work area; maximized or full screen on that screen; in its
// tile; on all desktops or activities, kept above or below. Its screen gone, or the place no longer on it: KWin's own.
// fit (a place the app kept, maybe on a screen that has changed since): inside the work area whatever its size, and no
// larger than it, as the app's fitScreen keeps a window on X11; else (the dashboard put back in this KWin) kept inside
// only when its size changed, a place partly off the screen kept as you put it. What it gives back: whether w is there
// yet (a resize or a maximize lands as the window draws itself at its new size), or null, nothing to wait for
function putBack(w, was, fit) {
    const screen = was.screen ? screenNamed(was.screen) : screenAt(was.frame);
    if (!screen) return null;
    const area = workspace.clientArea(KWin.MaximizeArea, screen, workspace.currentDesktop), f = was.frame;
    if (f.x >= area.x + area.width || f.x + f.width <= area.x || f.y >= area.y + area.height || f.y + f.height <= area.y)
        return null;
    if (was.onAllDesktops) w.onAllDesktops = true;
    if (was.allActivities) w.activities = [];
    if (was.keepAbove) w.keepAbove = true;
    if (was.keepBelow) w.keepBelow = true;
    if (was.maximize || was.fullScreen) {
        if (w.output !== screen) workspace.sendClientToScreen(w, screen);
        if (was.maximize && w.maximizeMode !== was.maximize)
            w.setMaximize((was.maximize & 1) === 1, (was.maximize & 2) === 2);
        return function () { return w.output === screen && (!was.maximize || w.maximizeMode === was.maximize); };
    }
    const now = w.frameGeometry;
    const width = fit ? Math.min(now.width, area.width) : now.width, height = fit ? Math.min(now.height, area.height) : now.height;
    let x = f.x, y = f.y, there = null;
    if (fit || now.width !== f.width || now.height !== f.height) {
        x = Math.max(area.x, Math.min(x, area.x + area.width - width));
        y = Math.max(area.y, Math.min(y, area.y + area.height - height));
    }
    if (x !== now.x || y !== now.y || width !== now.width || height !== now.height) {
        const to = {x: x, y: y, width: width, height: height};
        moveTo(w, to);
        there = function () { return sameRect(w.frameGeometry, to); };
    }
    try {
        if (was.tile && inside(rect(was.tile.absoluteGeometry), screen.geometry)) was.tile.manage(w);
    } catch (e) {
        // (a tile that's gone: the window where it was)
    }
    return there;
}
// (the script's own memory: the dashboard where it went last; without the app's word, a chat window shown again at once
// where it went, by its title: two chats of one name can't be told apart by it, the app tells them apart by their ids)
function back(w) {
    if (!mine(w)) return;
    const caption = captionOf(w);
    let was = null;
    if (caption === app.dashboard) was = dashboard;
    else if (isChat(caption)) {
        if (chat && chat.caption === caption && Date.now() - chat.at <= app.chatMs) was = chat;
        chat = null;
    }
    if (!was) return;
    placed = w;
    putBack(w, was, false);
}
function finite(n) {
    return typeof n === "number" && isFinite(n);
}
// (beside the dashboard, shown and not maximized, as tall as it, on its screen's work area; else KWin's own place. As
// putBack: whether w is there yet, or null)
function besideDashboard(w, want) {
    if (!(want.width > 0) || !(want.minWidth > 0) || !(want.minHeight > 0)) return null;
    const all = workspace.stackingOrder;
    let d = null;
    for (let i = all.length - 1; i >= 0 && !d; i--)
        if (all[i] !== w && !all[i].deleted && mine(all[i]) && captionOf(all[i]) === app.dashboard) d = all[i];
    if (!d || d.minimized || d.hidden || d.maximizeMode || d.fullScreen || !d.output) return null;
    const area = workspace.clientArea(KWin.MaximizeArea, d.output, workspace.currentDesktop);
    const to = beside(rect(d.frameGeometry), rect(area), want, GAP), now = w.frameGeometry;
    if (to.x === now.x && to.y === now.y && to.width === now.width && to.height === now.height) return null;
    moveTo(w, to);
    return function () { return sameRect(w.frameGeometry, to); };
}
// The app's answer for one of its windows the script's memory didn't place: moved there as it comes (callDBus's
// reply), and shown once it's there. None (the app gone: KWin calls no callback), or {}: KWin's own place
function answered(w, reply) {
    if (w.deleted || watchedAt(w) < 0) return;
    let a = null, there = null;
    try {
        a = JSON.parse(reply);
    } catch (e) {
        a = null;
    }
    if (a && typeof a === "object") {
        const p = a.place, f = p && p.frame;
        if (f && finite(f.x) && finite(f.y) && f.width > 0 && f.height > 0 && typeof p.screen === "string") there = putBack(w, p, true);
        else if (a.beside && typeof a.beside === "object") there = besideDashboard(w, a.beside);
    }
    showWhen(w, there);
}
// One that waits for the app's answer, held unseen (opacity 0) as it comes, till it's where the answer put it: shown
// (its own opacity again) as there() says it's there, at once with nothing to wait for, HOLD_MS after it came at most
// (no answer: the app gone or busy; a place KWin doesn't give it); a KWin with no QTimer: not held. Gone meanwhile:
// let go as it is (its close drawn unseen)
const HOLD_MS = ${HOLD_MS};
const holds = []; // ({w, opacity: its own, there: whether it's there (null: no answer yet), check, timer})
function holdAt(w) {
    for (let i = 0; i < holds.length; i++)
        if (holds[i].w === w) return i;
    return -1;
}
function hold(w) {
    if (typeof QTimer !== "function" || holdAt(w) >= 0) return;
    const h = {w: w, opacity: w.opacity, there: null, timer: new QTimer()};
    h.check = function () {
        if (h.there && h.there()) unhold(w, true);
    };
    h.timer.singleShot = true;
    h.timer.interval = HOLD_MS;
    h.timer.timeout.connect(function () { unhold(w, true); });
    const signals = [w.frameGeometryChanged, w.maximizedChanged, w.outputChanged];
    for (let i = 0; i < signals.length; i++)
        if (signals[i]) signals[i].connect(h.check);
    holds.push(h);
    w.opacity = 0;
    h.timer.start();
}
// (shown: its own opacity again, unless something else gave it one meanwhile, a window rule's)
function unhold(w, shown) {
    const at = holdAt(w);
    if (at < 0) return;
    const h = holds.splice(at, 1)[0];
    h.timer.stop();
    const signals = [w.frameGeometryChanged, w.maximizedChanged, w.outputChanged];
    for (let i = 0; i < signals.length; i++)
        if (signals[i]) signals[i].disconnect(h.check);
    if (shown && !w.deleted && w.opacity === 0) w.opacity = h.opacity;
}
function showWhen(w, there) {
    const at = holdAt(w);
    if (at < 0) return;
    if (!there || there()) unhold(w, true);
    else holds[at].there = there;
}
if (app.place) {
    workspace.windowRemoved.connect(gone);
    workspace.windowAdded.connect(back);
}

// Who sees the app's windows, told to the app (app.bus)
const watched = []; // (the app's windows KWin has: {w, id, seen: as the app was told last; a window starts seen})
let showing = false, asking = false, askAgain = false; // (Show Desktop, as KWin said last; asked of it now; once more)
function say(method, word, answered) {
    if (answered) callDBus(app.bus.name, app.bus.path, app.bus.iface, method, JSON.stringify(word), answered);
    else callDBus(app.bus.name, app.bus.path, app.bus.iface, method, JSON.stringify(word));
}
function current() {
    const perScreen = typeof options === "object" && !!options && !!options.perOutputVirtualDesktops;
    const desktop = workspace.currentDesktop;
    return {desktop: function (w) { return perScreen && w.output ? workspace.currentDesktopForScreen(w.output) : desktop; },
            activity: workspace.currentActivity, showingDesktop: showing};
}
function look() {
    if (watched.length === 0) return;
    const windows = workspace.stackingOrder, now = current();
    for (let i = 0; i < watched.length; i++) {
        const x = watched[i], seen = seenOf(x.w, windows, now);
        if (seen === x.seen) continue;
        x.seen = seen;
        say("Tell", {kind: "seen", id: x.id, seen: seen});
    }
}
function watchedAt(w) {
    for (let i = 0; i < watched.length; i++)
        if (watched[i].w === w) return i;
    return -1;
}
function meetsWatched(r) {
    for (let i = 0; i < watched.length; i++)
        if (meets(r, rectOf(watched[i].w.frameGeometry))) return true;
    return false;
}
function moved(w, old) {
    if (watched.length === 0) return;
    if (watchedAt(w) < 0 && !!old && !meetsWatched(rectOf(old)) && !meetsWatched(rectOf(w.frameGeometry))) return;
    look();
}
// (w's place in the stack, minimized, desktops, activities, opacity or hidden changed: nothing to work out again when
// it's another program's window that meets none of the app's)
function changed(w) {
    if (watched.length === 0) return;
    if (watchedAt(w) < 0 && !meetsWatched(rectOf(w.frameGeometry))) return;
    look();
}
function askShowing() {
    if (asking) {
        askAgain = true;
        return;
    }
    asking = true;
    callDBus("org.kde.KWin", "/KWin", "org.freedesktop.DBus.Properties", "Get", "org.kde.KWin", "showingDesktop", function (v) {
        asking = false;
        const was = showing;
        showing = v === true;
        if (showing !== was) look();
        if (askAgain) {
            askAgain = false;
            askShowing();
        }
    });
}
function showDesktopToggled() {
    if (showing) {
        showing = false;
        look();
    }
    askShowing();
}
function follow(w) {
    const again = function () { changed(w); };
    w.frameGeometryChanged.connect(function (old) { moved(w, old); });
    w.stackingOrderChanged.connect(again);
    w.minimizedChanged.connect(again);
    w.desktopsChanged.connect(again);
    w.activitiesChanged.connect(again);
    w.opacityChanged.connect(again);
    w.hiddenChanged.connect(again);
    w.hiddenByShowDesktopChanged.connect(showDesktopToggled);
}
// (with places: where one of the app's windows is once a move or resize ends, it's maximized or tiled, or sent to
// another screen, so one still open as the app quits keeps its last place)
function tellMoves(w, x) {
    const tell = function () {
        if (!w.deleted && watchedAt(w) >= 0) say("Tell", {kind: "moved", id: x.id, place: whereOf(w)});
    };
    const signals = [w.interactiveMoveResizeFinished, w.maximizedChanged, w.tileChanged, w.outputChanged];
    for (let i = 0; i < signals.length; i++)
        if (signals[i]) signals[i].connect(tell);
}
function came(w, existing) {
    follow(w);
    if (!mine(w)) return;
    const x = {w: w, id: String(w.internalId), seen: true};
    watched.push(x);
    const word = {kind: "added", id: x.id, caption: captionOf(w)};
    if (existing) word.existing = true;
    // (with places, one that comes that the script's memory didn't place goes where the app answers, unseen till then)
    const waits = app.place && !existing && placed !== w;
    if (waits) hold(w);
    say("Ask", word, waits ? function (reply) { answered(w, reply); } : function () {});
    if (app.place) tellMoves(w, x);
    // (shown anew while the desktop showed: KWin ends Show Desktop as it shows it, but no window it hid may be left to
    // say so, the app's old one gone with none; seen till KWin says it still shows the desktop)
    if (showing) showDesktopToggled();
}
// (another program's window that comes or goes meeting none of the app's: nothing to work out again)
function went(w) {
    unhold(w, false);
    const at = watchedAt(w);
    if (at >= 0) {
        const word = {kind: "gone", id: watched.splice(at, 1)[0].id};
        if (app.place) word.place = whereOf(w);
        say("Tell", word);
    }
    if (at >= 0 || meetsWatched(rectOf(w.frameGeometry))) look();
}
if (app.bus) {
    const there = workspace.stackingOrder;
    for (let i = 0; i < there.length; i++)
        if (!there[i].deleted) came(there[i], true);
    workspace.windowAdded.connect(function (w) {
        came(w, false);
        if (mine(w) || meetsWatched(rectOf(w.frameGeometry))) look();
    });
    workspace.windowRemoved.connect(went);
    workspace.currentDesktopChanged.connect(look);
    workspace.currentActivityChanged.connect(look);
    look();
    askShowing();
}
`;

// The script for the app's windows (every character past ASCII escaped: the file is read as it is)
export function placesScript(want: PlacesWant): string {
  const json = JSON.stringify({ pid: want.pid, id: want.id, dashboard: want.dashboard, chat: want.chat, chatMs: CHAT_BACK_MS, bus: want.bus, place: want.place })
    .replace(/[\u007f-\uffff]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`);
  return PLACES_SCRIPT.replace("%SEEN%", () => SEEN_JS).replace("%BESIDE%", () => BESIDE_JS).replace("%WANT%", () => json);
}

// What the app's windows want of KWin's script: on KDE only (Wayland or X11); their places on Wayland only (X11's
// windows keep their places themselves). Undefined elsewhere (GNOME, another desktop: no KWin)
export function placesWanted(wayland: boolean, env: Readonly<NodeJS.ProcessEnv>): { place: boolean } | undefined {
  return isKde(env) ? { place: wayland } : undefined;
}

// A bus name's owner changed (the bus's NameOwnerChanged): its new owner, "" once it has none
export interface OwnerChange { name: string; owner: string }

export interface PlacesOptions {
  want: Omit<PlacesWant, "place">; // (place: Wayland's, placesWanted)
  env: Readonly<NodeJS.ProcessEnv>; // (the app's: its PATH, its session bus, XDG_RUNTIME_DIR)
  log(m: string): void;
  owners?: Event<OwnerChange>; // (the bus's names' owners, as they change: KWin coming back)
  gdbus?: string;
  dir?: string; // (where the script's folder is made: XDG_RUNTIME_DIR when it's private, else the temporary folder)
}

// KWin's script for the app's windows, on KDE when it has something to do (placesWanted: places on Wayland; with the
// app's bus name, who sees them, on X11 too); undefined elsewhere, where nothing's asked
export function startPlaces(wayland: boolean, o: PlacesOptions): KWinPlaces | undefined {
  const wanted = placesWanted(wayland, o.env);
  return wanted && (wanted.place || o.want.bus) ? new KWinPlaces({ ...o, want: { ...o.want, place: wanted.place } }) : undefined;
}

// (what KWinPlaces loads: the script for want, place said)
type LoadOptions = Omit<PlacesOptions, "want"> & { want: PlacesWant };

export class KWinPlaces implements Disposable {
  private folder: string | undefined; // (the script's file's, once written)
  private loading = false;
  private again = false; // (KWin came back while it was loading: loaded once more after)
  private loaded = false; // (loaded and run in the KWin there is)
  private said = false;
  private disposed = false;
  private readonly following: Disposable | undefined;
  readonly done: Promise<void>; // (the first load finished, loaded or not: the tests')

  constructor(private readonly o: LoadOptions) {
    this.following = o.owners?.((change) => {
      if (change.name !== KWIN || this.disposed) return;
      this.loaded = false; // (gone with the KWin it was loaded in)
      if (change.owner) void this.load();
    });
    this.done = this.load();
  }

  get isLoaded(): boolean {
    return this.loaded;
  }

  // Unloaded (a call that outlives the app's exit), its file removed
  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.following?.dispose();
    if (this.loaded || this.loading) this.unloadLater();
    this.loaded = false;
    if (this.folder) fs.rmSync(this.folder, { recursive: true, force: true });
    this.folder = undefined;
  }

  // Loaded and run, one load at a time (one asked meanwhile: once more after)
  private async load(): Promise<void> {
    if (this.loading) {
      this.again = true;
      return;
    }
    this.loading = true;
    try {
      do {
        this.again = false;
        await this.loadOnce();
      } while (this.again && !this.disposed);
    } finally {
      this.loading = false;
    }
  }

  private async loadOnce(): Promise<void> {
    if (this.disposed) return;
    const cleared = await this.call("/Scripting", "org.kde.kwin.Scripting.unloadScript", gvariantString(PLACES_NAME));
    if (this.disposed) return;
    if (cleared.code !== 0) return this.cannot(cleared.spawnError ? "no gdbus" : "no KWin scripting on the session bus");
    const file = this.scriptFile();
    if (!file) return this.cannot("its script couldn't be written");
    const loaded = await this.call("/Scripting", "org.kde.kwin.Scripting.loadScript", gvariantString(file), gvariantString(PLACES_NAME));
    const id = /^\((-?\d+),\)$/.exec(loaded.stdout.trim())?.[1];
    if (this.disposed) return;
    if (loaded.code !== 0 || id === undefined || Number(id) < 0) return this.cannot("KWin didn't load its script");
    const ran = await this.call(`/Scripting/Script${id}`, "org.kde.kwin.Script.run");
    if (this.disposed) return;
    if (ran.code !== 0) return this.cannot("KWin didn't run its script");
    this.loaded = true;
  }

  private call(objectPath: string, method: string, ...args: string[]) {
    return runProcess(this.o.gdbus ?? "gdbus", ["call", "--session", "--dest", KWIN, "--object-path", objectPath, "--method", method, ...args],
      { timeoutMs: CALL_MS, env: this.o.env });
  }

  // The script's file, written once (mode 0600, in a folder of its own, 0700)
  private scriptFile(): string | undefined {
    try {
      if (!this.folder) {
        const runtime = this.o.env.XDG_RUNTIME_DIR;
        const base = this.o.dir ?? (runtime && path.isAbsolute(runtime) && privateDir(runtime) ? runtime : os.tmpdir());
        const folder = fs.mkdtempSync(path.join(base, "talpy-den-places-"));
        this.folder = folder;
        fs.writeFileSync(path.join(folder, "places.js"), placesScript(this.o.want), { mode: 0o600 });
      }
      return path.join(this.folder, "places.js");
    } catch {
      return undefined;
    }
  }

  // (the app quits: its exit doesn't wait for KWin's answer)
  private unloadLater(): void {
    try {
      const child = spawn(this.o.gdbus ?? "gdbus", ["call", "--session", "--dest", KWIN, "--object-path", "/Scripting", "--method",
        "org.kde.kwin.Scripting.unloadScript", gvariantString(PLACES_NAME)], { detached: true, stdio: "ignore", env: helperEnv(this.o.env) });
      child.on("error", () => undefined);
      child.unref();
    } catch {
      // (no gdbus: nothing was loaded)
    }
  }

  private cannot(why: string): void {
    if (this.said) return;
    this.said = true;
    this.o.log(`The app's windows aren't put back where they were by KWin (${why}): KWin places them as new ones`);
  }
}
