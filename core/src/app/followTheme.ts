// The app's colours follow your VS Code theme (Task 23: the owner's answer to Q10, "follow my VS Code theme", and his
// ruling of 2026-11-25: the app follows the desktop's dark or light too). Each of VS Code's own ten colour themes has
// its palette in theme.css (app/build/themes.ts writes them from an installed VS Code); the theme is chosen from VS
// Code's settings.json, read only, never written, and the desktop's dark, light or high contrast.
//
// The choice (chooseTheme), as VS Code 1.147's theme service decides it (out/vs/workbench/workbench.desktop.main.js, its
// ThemeConfiguration: getPreferredColorScheme, getColorThemeSettingId and the colorTheme getter; app/test/theme.test.ts
// reads them there), then the owner's rule:
// 1. High contrast: window.autoDetectHighContrast on and the desktop asking for high contrast. Then
//    workbench.preferredHighContrastColorTheme on a dark desktop, else workbench.preferredHighContrastLightColorTheme.
// 2. Auto detect: window.autoDetectColorScheme on. Then workbench.preferredDarkColorTheme on a dark desktop, else
//    workbench.preferredLightColorTheme (getColorThemeSettingId: the setting of the preferred scheme).
// 3. Else workbench.colorTheme, and (the owner's rule; VS Code keeps one theme whatever the desktop's mode) still by
//    the desktop's dark or light: a theme of the desktop's type as it is; one of the other type, its partner from the
//    same built-in family (THEME_PARTNERS); one that has no partner (an extension's, or one VS Code doesn't know), the
//    preferred theme of the desktop's type (workbench.preferredDarkColorTheme or workbench.preferredLightColorTheme).
// - A setting left out takes VS Code's registered default for it (SETTING_DEFAULTS); an id goes through VS Code's
//   renames of old ids first (migrateThemeId), as its findThemeBySettingsId takes it.
// - The theme so chosen isn't one of VS Code's own ten (an extension's): Dark Modern on a dark desktop, Light Modern on a
//   light one, and why; no VS Code settings file at all, the same.
// The desktop is read as VS Code's main process reads it on Linux (desktopOf: high contrast is a dark one).
//
// ThemeFollower reads the first of VS Code's settings files that exists (importSettings.ts vscodeFiles: Code, then
// Code - Insiders, Code - OSS, VSCodium; JSON with comments, stripJsonc) and follows it: each edition's User folder that
// exists is watched, as SettingsFile watches its own, and the file read again 100 ms after the last change. A file
// that isn't JSON: the settings last read this run stay, else the fallback; the log says so once. The desktop's
// changes come from the shell (nativeTheme's "updated": desktopChanged). onDidChange tells each change of the theme
// chosen (or of why), never one that leaves it as it was. workbench.colorCustomizations and a theme's colours from an
// extension aren't followed: the app can't run VS Code's theme extensions.

import * as fs from "node:fs";
import * as path from "node:path";
import { Emitter, type Disposable, type Event } from "../events";
import type { AppTheme, ThemeKey, ThemeKind } from "../shared/theme";
import { stripJsonc, vscodeFiles } from "./importSettings";

export type { AppTheme, PageTheme, ThemeKey, ThemeKind } from "../shared/theme";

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

// Dark Modern on a dark desktop, Light Modern on a light one, and why
function fallback(desktop: Desktop, why: string, file?: string): AppTheme {
  const id = desktop.dark ? "Dark Modern" : "Light Modern";
  const theme = THEMES[id];
  return { id, key: theme.key, kind: theme.kind, name: theme.label, follows: "fallback", why, ...(file ? { file } : {}) };
}

// One of VS Code's own themes, VS Code's theme the app follows (why: why it isn't the one the settings name); else the
// fallback
function builtIn(id: string, desktop: Desktop, why?: string): AppTheme {
  const theme = THEMES[id];
  if (!theme) return fallback(desktop, `${id} isn't one of VS Code's own themes`);
  return { id, key: theme.key, kind: theme.kind, name: theme.label, follows: "vscode", ...(why ? { why } : {}) };
}

// The theme for VS Code's settings (null: no settings file) and the desktop, in the order the header says
export function chooseTheme(settings: Readonly<Record<string, unknown>> | null, desktop: Desktop): AppTheme {
  if (!settings) return fallback(desktop, "no VS Code settings found");
  // (a setting's value, as VS Code's getValue gives it: the file's, else its default; a theme's id, renamed)
  const on = (key: "window.autoDetectColorScheme" | "window.autoDetectHighContrast") => !!(settings[key] === undefined ? SETTING_DEFAULTS[key] : settings[key]);
  const theme = (key: ThemeSetting) => {
    const set = settings[key];
    return migrateThemeId(typeof set === "string" ? set : SETTING_DEFAULTS[key]);
  };
  const preferred = () => theme(desktop.dark ? "workbench.preferredDarkColorTheme" : "workbench.preferredLightColorTheme");
  if (on("window.autoDetectHighContrast") && desktop.highContrast) {
    return builtIn(theme(desktop.dark ? "workbench.preferredHighContrastColorTheme" : "workbench.preferredHighContrastLightColorTheme"), desktop);
  }
  if (on("window.autoDetectColorScheme")) return builtIn(preferred(), desktop);
  const id = theme("workbench.colorTheme");
  const own = THEMES[id];
  if (!own) return builtIn(preferred(), desktop, `${id} isn't one of VS Code's own themes`);
  if (isDark(own.kind) === desktop.dark) return builtIn(id, desktop);
  return builtIn(own.partner, desktop, `${own.label} is a ${isDark(own.kind) ? "dark" : "light"} theme`);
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
  private readonly watchers: fs.FSWatcher[] = [];
  private timer: NodeJS.Timeout | undefined;
  private disposed = false;
  private readonly changed = new Emitter<AppTheme>();
  readonly onDidChange: Event<AppTheme> = (listener) => this.changed.event(listener);

  constructor(private readonly env: Readonly<NodeJS.ProcessEnv>, desktop: Desktop, private readonly log: (m: string) => void) {
    this.desktop = { dark: desktop.dark, highContrast: desktop.highContrast };
    this.read();
    this.chosen = this.choose();
    for (const dir of new Set(vscodeFiles(env).map((file) => path.dirname(file)))) this.watch(dir);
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

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    if (this.timer) clearTimeout(this.timer);
    this.timer = undefined;
    for (const watcher of this.watchers) watcher.close();
    this.watchers.length = 0;
    this.changed.dispose();
  }

  private watch(dir: string): void {
    if (!fs.existsSync(dir)) return;
    try {
      const watcher = fs.watch(dir, () => {
        if (this.timer) clearTimeout(this.timer);
        this.timer = setTimeout(() => {
          this.timer = undefined;
          if (!this.disposed && this.read()) this.update();
        }, DEBOUNCE_MS);
        this.timer.unref();
      });
      watcher.on("error", (e) => this.log(`VS Code's theme: watching ${dir} failed: ${e.message}`));
      watcher.unref();
      this.watchers.push(watcher);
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
        this.log(`VS Code's settings (${file}) can't be read, not JSON: the app's colours stay ${this.last ? "those of the settings last read" : "Dark Modern or Light Modern, by the desktop's setting"}`);
      }
    }
    return true;
  }

  private choose(): AppTheme {
    const now = this.settings;
    if (now === null) return chooseTheme(null, this.desktop);
    const read = "values" in now ? now : this.last;
    if (!read) return fallback(this.desktop, "VS Code's settings file can't be read", now.file);
    return { ...chooseTheme(read.values, this.desktop), file: read.file };
  }

  private update(): void {
    const next = this.choose();
    if (JSON.stringify(next) === JSON.stringify(this.chosen)) return;
    this.chosen = next;
    this.log(`The app's colours: ${next.name}`);
    this.changed.fire(next);
  }
}
