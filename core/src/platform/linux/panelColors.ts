// The colours of the desktop's panel, where the app's tray icon sits (app/src/main/tray.ts): the icon is drawn in the
// panel's own text colour, as the Plasma widget's panel icon is (the Plasma style's text colour), whatever colours the
// apps have. They can differ: Breeze Dark's panel over Breeze Light's apps (the owner's desktop, release 4), where an
// icon in the apps' colours (Electron's nativeTheme) was dark on a dark panel.
// - KDE (XDG_CURRENT_DESKTOP names it): the Plasma style is plasmarc's [Theme] name ("default", Breeze, when none is
//   set), read as KConfig cascades it: $XDG_CONFIG_HOME's file first, then $XDG_CONFIG_DIRS' (/etc/xdg), unless one of
//   these locks it (kiosk's [$i]: kconfigValue). Its colours are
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

// A KConfig group's keys; locked: those marked immutable ([$i], KDE's kiosk), whole: the group itself is ([Name][$i]):
// a more important file can't change them
export class KConfigGroup extends Map<string, string> {
  readonly locked = new Set<string>();
  whole = false;
}

// A KConfig file's groups; locked: the whole file is immutable ([$i] above its groups): no more important file is read
export class KConfigFile extends Map<string, KConfigGroup> {
  locked = false;
}

// (an option a key or a group has: [$i], [$e], [$ie]; a key's locale, [de], is dropped as the options are)
const LOCKS = /\[\$[a-z]*i[a-z]*\]/;

// A KConfig file's groups: { "Colors:Window": { ForegroundNormal: "252,252,252" } } (a key's [$e] and the like dropped,
// a [$i] noted: KConfigGroup)
export function parseKConfig(text: string): KConfigFile {
  const groups = new KConfigFile();
  let group: KConfigGroup | undefined;
  let first = true; // (no group yet: a [$i] there is the file's)
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    if (line.startsWith("[")) {
      if (first && /^(\[\$[a-z]+\])+$/.test(line)) {
        if (LOCKS.test(line)) groups.locked = true;
        continue;
      }
      first = false;
      // (a nested group, [a][b], is none of the ones read here)
      const m = /^\[([^\]]*)\]((?:\[\$[a-z]+\])*)$/.exec(line);
      group = m === null ? undefined : groups.get(m[1]) ?? groups.set(m[1], new KConfigGroup()).get(m[1]);
      if (group && LOCKS.test(m![2])) group.whole = true;
      continue;
    }
    const at = line.indexOf("=");
    if (!group || at < 1) continue;
    const name = line.slice(0, at).trim();
    const key = name.replace(/(\[[^\]]*\])+$/, "");
    if (group.has(key)) continue;
    group.set(key, line.slice(at + 1).trim());
    if (LOCKS.test(name.slice(key.length))) group.locked.add(key);
  }
  return groups;
}

// A key of a group as KConfig cascades it over a file's copies (files: the most important first, as configDirs lists
// their folders: configFiles): each copy read in turn from the least important, a later one's value over an earlier
// one's, till one locks it ([$i] on the key, its group or its file: KDE's kiosk), whose value then holds
export function kconfigValue(files: readonly KConfigFile[], group: string, key: string): string | undefined {
  let value: string | undefined;
  for (let i = files.length - 1; i >= 0; i--) {
    const g = files[i].get(group);
    const v = g?.get(key);
    if (v !== undefined) value = v;
    if (files[i].locked || (g && (g.whole || g.locked.has(key)))) break;
  }
  return value;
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

// A config file's copies, parsed, in the config folders' order (the most important first; one not there: no groups)
export async function configFiles(env: Env, name: string): Promise<KConfigFile[]> {
  return (await Promise.all(configDirs(env).map((dir) => readText(path.join(dir, name))))).map((text) => parseKConfig(text ?? ""));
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
  const globals = await configFiles(env, "kdeglobals");
  const own = new Map<string, string>();
  for (const key of keys) {
    const value = kconfigValue(globals, "Colors:Window", key);
    if (value !== undefined) own.set(key, value);
  }
  const fromGlobals = windowColors(own);
  if (fromGlobals) return fromGlobals;
  const scheme = kconfigValue(globals, "General", "ColorScheme");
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
    const name = kconfigValue(await configFiles(env, "plasmarc"), "Theme", "name") || "default";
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
