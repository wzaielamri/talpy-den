// The colours of the desktop's panel, where the app's tray icon sits (app/src/main/tray.ts): the icon is drawn in the
// panel's own text colour, as the Plasma widget's panel icon is (the Plasma style's text colour), whatever colours the
// apps have. They can differ: Breeze Dark's panel over Breeze Light's apps (the owner's desktop, release 4), where an
// icon in the apps' colours (Electron's nativeTheme) was dark on a dark panel.
// - KDE (XDG_CURRENT_DESKTOP names it): the Plasma style is plasmarc's [Theme] name ("default", Breeze, when none is
//   set), read as KConfig cascades it: $XDG_CONFIG_HOME's file first, then $XDG_CONFIG_DIRS' (/etc/xdg). Its colours are
//   its colors file's [Colors:Window] (ForegroundNormal, the text; BackgroundNormal; ForegroundNegative and
//   ForegroundPositive, the tray icon's badge's red and green, as the widget's Kirigami.Theme has them; with the tray
//   icon's Colored setting, its state's colour as the widget's stateColor: DecorationFocus at work (Kirigami's
//   focusColor), ForegroundNeutral when a chat needs you, ForegroundPositive on your turn, ForegroundInactive when
//   nothing runs (Plasma's disabledTextColor); a key the file doesn't give: Breeze's, as KDE's own defaults are), the style found first in
//   $XDG_DATA_HOME, then $XDG_DATA_DIRS (/usr/local/share, /usr/share), under plasma/desktoptheme/<name>/. A style with
//   no colors file (Breeze's own, "default") is drawn in the colour scheme's: kdeglobals' [Colors:Window] (cascaded as
//   plasmarc), else the scheme its [General] ColorScheme names (color-schemes/<name>.colors in the data folders), else
//   Breeze Light's, KDE's default.
// - GNOME: its top bar is dark whatever the theme: a light icon.
// - Elsewhere: not known (undefined: the tray takes nativeTheme's dark or light, as before).
// PanelWatch reads them once (asynchronously: nothing waits on a disk), then again 200 ms after the last change of
// plasmarc or kdeglobals in $XDG_CONFIG_HOME (the folder watched: KConfig writes a file anew and renames it), with no
// polling; onDidChange tells each change of what's read. A file that can't be read counts as not there.

import * as fs from "node:fs";
import * as path from "node:path";
import { Emitter, type Disposable, type Event } from "../../events";
import { configDirs, dataDirs } from "./xdg";

// dark: the panel is dark (a light icon); text: its text colour (#rrggbb), when it's known; negative, positive: its
// colours for what's wrong or needs you (red) and for what went well (green), the tray icon's badge's, when they're known;
// focus, neutral, disabled: its accent (blue), its colour for what needs a look (orange) and for what's off (grey), the
// Colored tray icon's for a chat at work, one that needs you and none running, when they're known
export interface PanelColors { dark: boolean; text?: string; negative?: string; positive?: string; focus?: string; neutral?: string; disabled?: string }

type Env = Readonly<NodeJS.ProcessEnv>;
type Rgb = [number, number, number];

const BREEZE_LIGHT = { text: [35, 38, 41] as Rgb, background: [239, 240, 241] as Rgb }; // (its [Colors:Window])
const DEBOUNCE_MS = 200;

// A KConfig file's groups: { "Colors:Window": { ForegroundNormal: "252,252,252" } } (a key's [$e] and the like dropped)
export function parseKConfig(text: string): Map<string, Map<string, string>> {
  const groups = new Map<string, Map<string, string>>();
  let group: Map<string, string> | undefined;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    if (line.startsWith("[")) {
      const name = /^\[([^\]]*)\]$/.exec(line)?.[1]; // (a nested group, [a][b], is none of the ones read here)
      group = name === undefined ? undefined : groups.get(name) ?? groups.set(name, new Map()).get(name);
      continue;
    }
    const at = line.indexOf("=");
    if (!group || at < 1) continue;
    const key = line.slice(0, at).trim().replace(/\[[^\]]*\]$/, "");
    if (!group.has(key)) group.set(key, line.slice(at + 1).trim());
  }
  return groups;
}

// A KConfig colour: "r,g,b" (",a" after it) or "#rrggbb"
export function parseColor(value: string | undefined): Rgb | undefined {
  if (!value) return undefined;
  const hex = /^#([0-9a-f]{6})$/i.exec(value.trim());
  if (hex) return [0, 2, 4].map((i) => parseInt(hex[1].slice(i, i + 2), 16)) as Rgb;
  const parts = value.split(",").map((p) => Number(p.trim()));
  if (parts.length < 3 || parts.length > 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return undefined;
  return [parts[0], parts[1], parts[2]];
}

const luminance = ([r, g, b]: Rgb) => {
  const lin = (c: number) => (c / 255 <= 0.03928 ? c / 255 / 12.92 : ((c / 255 + 0.055) / 1.055) ** 2.4);
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
};
const hexOf = (rgb: Rgb) => "#" + rgb.map((c) => c.toString(16).padStart(2, "0")).join("");

// (the state colours a [Colors:Window] group may give, by PanelColors' name)
const STATE_KEYS = { negative: "ForegroundNegative", positive: "ForegroundPositive", focus: "DecorationFocus", neutral: "ForegroundNeutral", disabled: "ForegroundInactive" } as const;

// The colours a [Colors:Window] group gives: its text, and whether it's light text on a dark ground (by the background
// where it's given, else by the text); its state colours where it gives them
function windowColors(group: Map<string, string> | undefined): PanelColors | undefined {
  const text = parseColor(group?.get("ForegroundNormal"));
  const ground = parseColor(group?.get("BackgroundNormal"));
  if (!text && !ground) return undefined;
  const dark = ground ? (text ? luminance(ground) < luminance(text) : luminance(ground) < 0.5) : luminance(text!) > 0.5;
  const colors: PanelColors = { dark, ...(text ? { text: hexOf(text) } : {}) };
  for (const [name, key] of Object.entries(STATE_KEYS)) {
    const rgb = parseColor(group?.get(key));
    if (rgb) colors[name as keyof typeof STATE_KEYS] = hexOf(rgb);
  }
  return colors;
}

async function readText(file: string): Promise<string | undefined> {
  try {
    return await fs.promises.readFile(file, "utf8");
  } catch {
    return undefined;
  }
}

// A key of a group as KConfig cascades a config file: the first of the config folders' files that has it
async function cascaded(env: Env, name: string, group: string, key: string): Promise<string | undefined> {
  for (const dir of configDirs(env)) {
    const value = parseKConfig((await readText(path.join(dir, name))) ?? "").get(group)?.get(key);
    if (value !== undefined) return value;
  }
  return undefined;
}

// The first of the data folders' files at rel that's there
async function firstData(env: Env, rel: string): Promise<string | undefined> {
  for (const dir of dataDirs(env)) {
    const text = await readText(path.join(dir, rel));
    if (text !== undefined) return text;
  }
  return undefined;
}

// The colour scheme's window colours: kdeglobals' (as it's cascaded), else the scheme it names, else Breeze Light's
async function schemeColors(env: Env): Promise<PanelColors> {
  const keys = ["ForegroundNormal", "BackgroundNormal", ...Object.values(STATE_KEYS)];
  const own = new Map<string, string>();
  for (const key of keys) {
    const value = await cascaded(env, "kdeglobals", "Colors:Window", key);
    if (value !== undefined) own.set(key, value);
  }
  const fromGlobals = windowColors(own);
  if (fromGlobals) return fromGlobals;
  const scheme = await cascaded(env, "kdeglobals", "General", "ColorScheme");
  if (scheme && !/[/\\]/.test(scheme)) {
    const named = windowColors(parseKConfig((await firstData(env, path.join("color-schemes", `${scheme}.colors`))) ?? "").get("Colors:Window"));
    if (named) return named;
  }
  return { dark: false, text: hexOf(BREEZE_LIGHT.text) }; // (its state colours: the tray's own, Breeze's)
}

const desktopNames = (env: Env) => (env.XDG_CURRENT_DESKTOP ?? "").toLowerCase().split(":");

// The panel's colours now (undefined: not known here)
export async function panelColors(env: Env): Promise<PanelColors | undefined> {
  const desktops = desktopNames(env);
  if (desktops.includes("kde")) {
    const name = (await cascaded(env, "plasmarc", "Theme", "name")) || "default";
    const style = /[/\\]/.test(name) || name.startsWith(".") ? undefined
      : await firstData(env, path.join("plasma", "desktoptheme", name, "colors"));
    return (style !== undefined ? windowColors(parseKConfig(style).get("Colors:Window")) : undefined) ?? schemeColors(env);
  }
  if (desktops.includes("gnome")) return { dark: true };
  return undefined;
}

// The panel's colours, followed
export interface PanelState {
  readonly colors: PanelColors | undefined;
  readonly onDidChange: Event<PanelColors | undefined>;
}

export class PanelWatch implements PanelState, Disposable {
  private now: PanelColors | undefined;
  private reading = 0; // (the latest read's number: an older one's answer is dropped)
  private watcher: fs.FSWatcher | undefined;
  private timer: NodeJS.Timeout | undefined;
  private disposed = false;
  private readonly changed = new Emitter<PanelColors | undefined>();
  readonly onDidChange: Event<PanelColors | undefined> = (listener) => this.changed.event(listener);

  // (log: a watch that fails, said once)
  constructor(private readonly env: Env, private readonly log: (m: string) => void = () => undefined) {
    void this.read();
    if (!desktopNames(env).includes("kde")) return;
    const dir = configDirs(env)[0];
    try {
      this.watcher = fs.watch(dir, (_event, name) => {
        const file = name === null ? null : String(name);
        if (file !== null && !file.startsWith("plasmarc") && !file.startsWith("kdeglobals")) return;
        if (this.timer) clearTimeout(this.timer);
        this.timer = setTimeout(() => {
          this.timer = undefined;
          void this.read();
        }, DEBOUNCE_MS);
        this.timer.unref();
      });
      this.watcher.on("error", (e) => {
        this.log(`The panel's colours: watching ${dir} failed: ${e.message}`);
        this.watcher?.close();
        this.watcher = undefined;
      });
      this.watcher.unref();
    } catch (error) {
      this.log(`The panel's colours: can't watch ${dir}: ${(error as Error).message}`);
    }
  }

  get colors(): PanelColors | undefined {
    return this.now;
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    if (this.timer) clearTimeout(this.timer);
    this.watcher?.close();
    this.changed.dispose();
  }

  private async read(): Promise<void> {
    const mine = ++this.reading;
    const next = await panelColors(this.env).catch(() => undefined);
    if (this.disposed || mine !== this.reading || JSON.stringify(next) === JSON.stringify(this.now)) return;
    this.now = next;
    this.changed.fire(next);
  }
}
