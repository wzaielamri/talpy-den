// The app's colours follow your VS Code theme, and the desktop's dark or light too.
// Each of VS Code's own ten colour themes has
// its palette in theme.css (app/build/themes.ts writes them from an installed VS Code); the theme is chosen from VS
// Code's settings.json, read only, never written, and the desktop's dark, light or high contrast.
//
// The choice (chooseTheme), as VS Code 1.147's theme service decides it (out/vs/workbench/workbench.desktop.main.js, its
// ThemeConfiguration: getPreferredColorScheme, getColorThemeSettingId and the colorTheme getter; app/test/theme.test.ts
// reads them there), then the app's own rule:
// 1. High contrast: window.autoDetectHighContrast on and the desktop asking for high contrast. Then
//    workbench.preferredHighContrastColorTheme on a dark desktop, else workbench.preferredHighContrastLightColorTheme.
// 2. Auto detect: window.autoDetectColorScheme on. Then workbench.preferredDarkColorTheme on a dark desktop, else
//    workbench.preferredLightColorTheme (getColorThemeSettingId: the setting of the preferred scheme).
// 3. Else workbench.colorTheme, and (the app's own rule; VS Code keeps one theme whatever the desktop's mode) still by
//    the desktop's dark or light: a theme of the desktop's type as it is; one of the other type, its partner from the
//    same built-in family (THEME_PARTNERS); one that has no partner (an extension's, or one VS Code doesn't know), the
//    preferred theme of the desktop's type (workbench.preferredDarkColorTheme or workbench.preferredLightColorTheme).
// - A setting left out takes VS Code's registered default for it (SETTING_DEFAULTS), as a fresh VS Code does: no
//   workbench.colorTheme, or no settings file at all, is Dark 2026, or by the app's rule Light 2026 on a light
//   desktop. An id goes through VS Code's renames of old ids first (migrateThemeId), as its findThemeBySettingsId
//   takes it.
// - The theme so chosen isn't one of VS Code's own ten (a preferred theme from an extension): VS Code's registered
//   default for that setting, the desktop's type's (Dark 2026, Light 2026, Default High Contrast…), and why: VS Code
//   too falls back to its default of the type when it can't find the theme.
// Each AppTheme says how it was chosen (how, scheme, partnerOf, why), for the settings page's line.
// The desktop is read as VS Code's main process reads it on Linux (desktopOf: high contrast is a dark one).
// The app's Color theme setting (colorTheme: a desktop may have a dark panel and a light colour scheme, and the app
// is light there): Default, all of the above; Light or Dark, the same choice made for that mode in place of the
// desktop's dark or light (VS Code's theme where it's of that type, else its partner, else the preferred theme of that
// type, else VS Code's default for it; with Auto Detect Color Scheme on, the preferred theme of that type). High
// contrast stays the desktop's: asked for, it wins, its light or dark the setting's (AppTheme.forced says which).
//
// ThemeFollower reads the first of VS Code's settings files that exists (importSettings.ts vscodeFiles: Code, then
// Code - Insiders, Code - OSS, VSCodium; JSON with comments, stripJsonc: the default profile's; a profile's own
// settings aren't followed) and follows it: each edition's User folder is watched, as SettingsFile watches its own (a
// settings.json that's a link: its target's folder too), and the file read again 100 ms after the last change. VS Code installed, or started for the first time, while the app
// runs is noticed with no polling: the config folder ($XDG_CONFIG_HOME) is watched for an edition's folder, the
// edition's folder for its User folder, which is then followed. A file that isn't JSON: the settings last read this run
// stay, else VS Code's defaults; the log says so once. The desktop's changes come from the shell (nativeTheme's
// "updated": desktopChanged), the Color theme setting's from the app's settings (modeChanged). onDidChange tells each change of the theme chosen (or of how), never one that leaves it as
// it was. workbench.colorCustomizations and a theme's colours from an extension aren't followed: the app can't run VS
// Code's theme extensions.

import * as fs from "node:fs";
import * as path from "node:path";
import { Emitter, type Disposable, type Event } from "../events";
import type { AppTheme, ThemeKey, ThemeKind, ThemeScheme } from "../shared/theme";
import { stripJsonc, vscodeFiles } from "./importSettings";
import { LinkWatch } from "./settingsFile";

export type { AppTheme, PageTheme, ThemeKey, ThemeKind, ThemeScheme } from "../shared/theme";

// VS Code 1.147's built-in colour themes (extensions/theme-defaults/package.json contributes.themes): each one's id, as
// workbench.colorTheme names it; its label (package.nls.json); its uiTheme as a kind (vs-dark: dark, vs: light,
// hc-black: hc-dark, hc-light: hc-light); the key of its palette in theme.css; and its partner of the other type, as the
// package ships them: each label with its Dark and Light swapped (Dark+ and Light+, Dark Modern and Light Modern, Dark
// 2026 and Light 2026, Dark (Visual Studio) and Light (Visual Studio), Dark High Contrast and Light High Contrast)
const THEMES: Readonly<Record<string, { key: ThemeKey; kind: ThemeKind; label: string; partner: string }>> = {
  "Dark 2026": { key: "dark-2026", kind: "dark", label: "Dark 2026", partner: "Light 2026" },
  "Light 2026": { key: "light-2026", kind: "light", label: "Light 2026", partner: "Dark 2026" },
  "Dark+": { key: "dark-plus", kind: "dark", label: "Dark+", partner: "Light+" },
  "Light+": { key: "light-plus", kind: "light", label: "Light+", partner: "Dark+" },
  "Dark Modern": { key: "dark", kind: "dark", label: "Dark Modern", partner: "Light Modern" },
  "Light Modern": { key: "light", kind: "light", label: "Light Modern", partner: "Dark Modern" },
  "Visual Studio Dark": { key: "dark-vs", kind: "dark", label: "Dark (Visual Studio)", partner: "Visual Studio Light" },
  "Visual Studio Light": { key: "light-vs", kind: "light", label: "Light (Visual Studio)", partner: "Visual Studio Dark" },
  "Default High Contrast": { key: "hc-black", kind: "hc-dark", label: "Dark High Contrast", partner: "Default High Contrast Light" },
  "Default High Contrast Light": { key: "hc-light", kind: "hc-light", label: "Light High Contrast", partner: "Default High Contrast" },
};

// Each built-in theme's id and the key of its palette in theme.css
export const BUILT_IN_THEMES: Readonly<Record<string, ThemeKey>> = Object.fromEntries(Object.entries(THEMES).map(([id, t]) => [id, t.key]));

// Each built-in theme's partner of the other type, by id
export const THEME_PARTNERS: Readonly<Record<string, string>> = Object.fromEntries(Object.entries(THEMES).map(([id, t]) => [id, t.partner]));

// A built-in theme's kind and label (undefined: not one of VS Code's own)
export const themeKind = (id: string): ThemeKind | undefined => THEMES[id]?.kind;
export const themeLabel = (id: string): string | undefined => THEMES[id]?.label;

// The settings' defaults as VS Code registers them (workbench.desktop.main.js: the "workbench" and "window" sections'
// properties, registerConfiguration; its constants COLOR_THEME_DARK "Dark 2026", COLOR_THEME_LIGHT "Light 2026",
// COLOR_THEME_HC_DARK "Default High Contrast", COLOR_THEME_HC_LIGHT "Default High Contrast Light").
// workbench.colorTheme's is `isWeb ? COLOR_THEME_LIGHT : COLOR_THEME_DARK`: isWeb is false on the desktop. Auto Detect
// Color Scheme's is false (true only in the web's Agents window); Auto Detect High Contrast's true
export const SETTING_DEFAULTS = {
  "workbench.colorTheme": "Dark 2026",
  "workbench.preferredDarkColorTheme": "Dark 2026",
  "workbench.preferredLightColorTheme": "Light 2026",
  "workbench.preferredHighContrastColorTheme": "Default High Contrast",
  "workbench.preferredHighContrastLightColorTheme": "Default High Contrast Light",
  "window.autoDetectColorScheme": false,
  "window.autoDetectHighContrast": true,
} as const;
type ThemeSetting = Exclude<keyof typeof SETTING_DEFAULTS, `window.${string}`>;

// VS Code's renames of old ids (workbench.desktop.main.js: the function beside COLOR_THEME_DARK that its
// findThemeBySettingsId and migrateColorThemeSettings call)
export const THEME_RENAMES: Readonly<Record<string, string>> = {
  "Default Dark Modern": "Dark Modern",
  "Default Light Modern": "Light Modern",
  "Default Dark+": "Dark+",
  "Default Light+": "Light+",
  "Experimental Dark": "Dark 2026",
  "VS Code Dark": "Dark 2026",
  "Experimental Light": "Light 2026",
  "VS Code Light": "Light 2026",
};

export function migrateThemeId(id: string): string {
  return Object.prototype.hasOwnProperty.call(THEME_RENAMES, id) ? THEME_RENAMES[id] : id;
}

// The desktop's dark or light, and whether it asks for high contrast
export interface Desktop { dark: boolean; highContrast: boolean }

// The desktop as VS Code's main process reads it from Electron's nativeTheme on Linux (out/mainImpl.js getColorScheme:
// high contrast is a dark one; else shouldUseDarkColors)
export function desktopOf(native: { shouldUseDarkColors: boolean; shouldUseHighContrastColors: boolean }): Desktop {
  return native.shouldUseHighContrastColors ? { dark: true, highContrast: true } : { dark: native.shouldUseDarkColors, highContrast: false };
}

const isDark = (kind: ThemeKind) => kind === "dark" || kind === "hc-dark";

// The preferred theme's setting for each of the desktop's modes (VS Code's Ums, getColorThemeSettingId's)
const PREFERRED: Readonly<Record<ThemeScheme, ThemeSetting>> = {
  dark: "workbench.preferredDarkColorTheme",
  light: "workbench.preferredLightColorTheme",
  "hc-dark": "workbench.preferredHighContrastColorTheme",
  "hc-light": "workbench.preferredHighContrastLightColorTheme",
};

type Choice = Pick<AppTheme, "id" | "how" | "scheme" | "partnerOf" | "why">;

// The Color theme setting's values (schema.ts colorTheme): the desktop's mode, or always light, or always dark
export type ColorMode = "default" | "light" | "dark";
export const COLOR_MODES: readonly ColorMode[] = ["default", "light", "dark"];

// The setting's value as a mode (anything else: Default)
export function colorModeOf(value: unknown): ColorMode {
  return value === "light" || value === "dark" ? value : "default";
}

// The theme for VS Code's settings (null: no settings file), the desktop and the Color theme setting, in the order the
// header says
export function chooseTheme(settings: Readonly<Record<string, unknown>> | null, desktop: Desktop, mode: ColorMode = "default"): AppTheme {
  return themeFor(settings ?? {}, desktop, mode, settings ? undefined : "no VS Code settings found");
}

// (settings: as read, {} for none; mode: the setting's, which stands for the desktop's dark or light; missing: why
// there are none to read)
function themeFor(settings: Readonly<Record<string, unknown>>, real: Desktop, mode: ColorMode, missing?: string): AppTheme {
  const desktop: Desktop = mode === "default" ? real : { dark: mode === "dark", highContrast: real.highContrast };
  // (a setting's value, as VS Code's getValue gives it: the file's, else its default; a theme's id, renamed, and
  // whether it's the file's own or VS Code's default)
  const on = (key: "window.autoDetectColorScheme" | "window.autoDetectHighContrast") => !!(settings[key] === undefined ? SETTING_DEFAULTS[key] : settings[key]);
  const theme = (key: ThemeSetting, how: "yours" | "preferred", scheme: ThemeScheme, why?: string): Choice => {
    const set = settings[key];
    return typeof set === "string"
      ? { id: migrateThemeId(set), how, scheme, why }
      : { id: SETTING_DEFAULTS[key], how: "default", scheme, why };
  };
  const scheme: ThemeScheme = desktop.dark ? "dark" : "light";
  let chosen: Choice;
  if (on("window.autoDetectHighContrast") && desktop.highContrast) {
    const hc: ThemeScheme = desktop.dark ? "hc-dark" : "hc-light";
    chosen = theme(PREFERRED[hc], "preferred", hc);
  } else if (on("window.autoDetectColorScheme")) {
    chosen = theme(PREFERRED[scheme], "preferred", scheme);
  } else {
    const yours = theme("workbench.colorTheme", "yours", scheme);
    const own = THEMES[yours.id];
    if (!own) chosen = theme(PREFERRED[scheme], "preferred", scheme, `${yours.id} isn't one of VS Code's own themes`);
    else if (isDark(own.kind) === desktop.dark) chosen = yours;
    else if (yours.how === "default") chosen = { id: own.partner, how: "default", scheme }; // (Light 2026: VS Code's default light theme)
    else chosen = { id: own.partner, how: "partner", scheme, partnerOf: own.label };
  }
  // (one VS Code doesn't ship: VS Code's default for that mode, as VS Code falls back to its default of the type)
  if (!THEMES[chosen.id]) chosen = { id: SETTING_DEFAULTS[PREFERRED[chosen.scheme]], how: "default", scheme: chosen.scheme, why: `${chosen.id} isn't one of VS Code's own themes` };
  const t = THEMES[chosen.id];
  const why = chosen.why ?? missing;
  return {
    id: chosen.id, key: t.key, kind: t.kind, name: t.label, how: chosen.how, scheme: chosen.scheme,
    ...(chosen.partnerOf ? { partnerOf: chosen.partnerOf } : {}), ...(why ? { why } : {}), ...(mode === "default" ? {} : { forced: mode }),
  };
}

const DEBOUNCE_MS = 100;

// A file's identity and stat as last read ("" when it isn't there)
function statOf(file: string): string {
  try {
    const s = fs.statSync(file);
    return `${s.ino}:${s.size}:${s.mtimeMs}`;
  } catch {
    return "";
  }
}

export class ThemeFollower implements Disposable {
  private desktop: Desktop;
  private settings: { file: string; values: Record<string, unknown> } | { file: string; broken: true } | null = null; // (null: no file)
  private last: { file: string; values: Record<string, unknown> } | undefined; // (the settings last read this run)
  private seen: string | undefined; // (which file, and its stat, as last read)
  private brokenSaid = false;
  private chosen: AppTheme;
  private readonly watchers = new Map<string, fs.FSWatcher>(); // (by the folder watched)
  private readonly links: LinkWatch[]; // (each edition's settings.json that's a link)
  private timer: NodeJS.Timeout | undefined;
  private disposed = false;
  private readonly changed = new Emitter<AppTheme>();
  readonly onDidChange: Event<AppTheme> = (listener) => this.changed.event(listener);

  // (mode: the Color theme setting's, as the app's settings have it now)
  constructor(private readonly env: Readonly<NodeJS.ProcessEnv>, desktop: Desktop, private readonly log: (m: string) => void, private mode: ColorMode = "default") {
    this.desktop = { dark: desktop.dark, highContrast: desktop.highContrast };
    this.read();
    this.chosen = this.choose();
    this.links = vscodeFiles(env).map((file) => new LinkWatch(file, () => this.heard(), (m) => log(`VS Code's theme: ${m}`)));
    this.arm();
  }

  get theme(): AppTheme {
    return this.chosen;
  }

  // The desktop's dark, light or high contrast changed (the shell's nativeTheme "updated")
  desktopChanged(desktop: Desktop): void {
    if (this.disposed) return;
    this.desktop = { dark: desktop.dark, highContrast: desktop.highContrast };
    this.update();
  }

  // The Color theme setting changed (the app's settings file: main.ts follows its colorTheme)
  modeChanged(mode: ColorMode): void {
    if (this.disposed || mode === this.mode) return;
    this.mode = mode;
    this.update();
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    if (this.timer) clearTimeout(this.timer);
    this.timer = undefined;
    for (const watcher of this.watchers.values()) watcher.close();
    this.watchers.clear();
    for (const link of this.links) link.dispose();
    this.changed.dispose();
  }

  // Each edition's User folder watched where it's there (its settings.json in it), its edition's folder not then;
  // else its edition's folder, for its User folder to come; and the config folder, for an edition's folder to come (VS
  // Code installed, or started for the first time): each, once it's there, while it's the one to watch
  private arm(): void {
    const users = vscodeFiles(this.env).map((file) => path.dirname(file));
    const editions = users.map((user) => path.dirname(user));
    const config = path.dirname(editions[0]);
    const names = editions.map((edition) => path.basename(edition));
    for (const [dir, watcher] of this.watchers) {
      if (fs.existsSync(dir)) continue;
      watcher.close(); // (gone, VS Code removed: watched again once it's there again)
      this.watchers.delete(dir);
    }
    this.watch(config, (name) => name === null || names.includes(name));
    users.forEach((user, i) => {
      if (fs.existsSync(user)) {
        this.unwatch(editions[i]);
        this.watch(user, () => true);
      } else this.watch(editions[i], (name) => name === null || name === "User");
    });
    for (const link of this.links) link.arm();
  }

  // Something watched changed: the settings read again, 100 ms after the last
  private heard(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      this.timer = undefined;
      if (this.disposed) return;
      this.arm();
      if (this.read()) this.update();
    }, DEBOUNCE_MS);
    this.timer.unref();
  }

  private unwatch(dir: string): void {
    this.watchers.get(dir)?.close();
    this.watchers.delete(dir);
  }

  // dir watched, if it's there and isn't yet; a change of an entry that matters (by its name; null: unknown) reads the
  // settings again, 100 ms after the last
  private watch(dir: string, matters: (name: string | null) => boolean): void {
    if (this.watchers.has(dir) || !fs.existsSync(dir)) return;
    try {
      const watcher = fs.watch(dir, (_event, name) => {
        if (matters(name === null ? null : String(name))) this.heard();
      });
      watcher.on("error", (e) => {
        this.log(`VS Code's theme: watching ${dir} failed: ${e.message}`);
        watcher.close();
        this.watchers.delete(dir); // (watched again once it's there again: the folder above's next change)
      });
      watcher.unref();
      this.watchers.set(dir, watcher);
    } catch (error) {
      this.log(`VS Code's theme: can't watch ${dir}: ${(error as Error).message}`);
    }
  }

  // The first of VS Code's settings files that exists, read again when it (or which one it is) changed: whether it did
  private read(): boolean {
    const file = vscodeFiles(this.env).find((f) => fs.existsSync(f));
    const seen = file ? `${file}\n${statOf(file)}` : "";
    if (seen === this.seen) return false;
    this.seen = seen;
    if (!file) {
      this.settings = null;
      return true;
    }
    let values: Record<string, unknown> | undefined;
    try {
      const parsed: unknown = JSON.parse(stripJsonc(fs.readFileSync(file, "utf8").replace(/^\uFEFF/, "")));
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) values = parsed as Record<string, unknown>;
    } catch {
      // (said below)
    }
    if (values) {
      this.settings = this.last = { file, values };
      this.brokenSaid = false;
    } else {
      this.settings = { file, broken: true };
      if (!this.brokenSaid) {
        this.brokenSaid = true;
        this.log(`VS Code's settings (${file}) can't be read, not JSON: the app's colours stay ${this.last ? "those of the settings last read" : "VS Code's default theme's"}`);
      }
    }
    return true;
  }

  private choose(): AppTheme {
    const now = this.settings;
    if (now === null) return chooseTheme(null, this.desktop, this.mode);
    const read = "values" in now ? now : this.last;
    if (!read) return { ...themeFor({}, this.desktop, this.mode, "VS Code's settings file can't be read"), file: now.file };
    return { ...chooseTheme(read.values, this.desktop, this.mode), file: read.file };
  }

  private update(): void {
    const next = this.choose();
    if (JSON.stringify(next) === JSON.stringify(this.chosen)) return;
    this.chosen = next;
    this.log(`The app's colours: ${next.name}`);
    this.changed.fire(next);
  }
}
