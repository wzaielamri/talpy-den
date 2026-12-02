// The app's theme, as its windows, its pages' preload and its settings page take it (Task 23: core/src/app/followTheme.ts
// chooses it from your VS Code theme and the desktop's dark or light). Pure: the preload bundles it.

// The key of a theme's palette in theme.css (html[data-theme="<key>"]): one for each of VS Code's own ten colour themes.
// "dark" and "light" are Dark Modern's and Light Modern's, as before Task 23 (the dev pages and the fallback use them)
export type ThemeKey = "dark-2026" | "light-2026" | "dark-plus" | "light-plus" | "dark" | "light" | "dark-vs" | "light-vs" | "hc-black" | "hc-light";

// A theme's type: its uiTheme in VS Code (vs-dark, vs, hc-black, hc-light)
export type ThemeKind = "dark" | "light" | "hc-dark" | "hc-light";

// The desktop's mode a theme is chosen for: its dark or light (the owner's rule, and Auto Detect Color Scheme), or its
// high contrast (Auto Detect High Contrast), dark or light, as VS Code's getPreferredColorScheme names them
export type ThemeScheme = "dark" | "light" | "hc-dark" | "hc-light";

export interface AppTheme {
  key: ThemeKey;
  kind: ThemeKind;
  id: string; // the theme's id, as workbench.colorTheme names it ("Dark+", "Default High Contrast")
  name: string; // its label, as VS Code shows it ("Dark+", "Dark High Contrast")
  // how it was chosen, as the settings page says it: your VS Code theme (workbench.colorTheme, of the desktop's
  // type); its partner of the desktop's type (partnerOf: the label of the one your settings name); the preferred theme
  // your settings name for the desktop's mode; VS Code's default theme for it (a setting left out, no settings at all)
  how: "yours" | "partner" | "preferred" | "default";
  scheme: ThemeScheme;
  partnerOf?: string;
  // why it isn't the theme your settings name, or why VS Code's default: "Monokai isn't one of VS Code's own themes",
  // "no VS Code settings found", "VS Code's settings file can't be read"
  why?: string;
  // the Color theme setting's Light or Dark, chosen for in place of the desktop's dark or light (none: Default, the
  // desktop's mode); high contrast, when the desktop asks for it, is still the desktop's
  forced?: "light" | "dark";
  file?: string; // the settings.json read
}

// What a page and its window are given of the theme: its palette, its type, and what VS Code's webview marks its body with
export type PageTheme = Pick<AppTheme, "key" | "kind" | "id" | "name">;

// The classes VS Code's webview puts on a page's body for each type of theme (src/vs/workbench/contrib/webview/browser/
// pre/index.html applyStyles: the workbench's fromTheme for the type, and vscode-high-contrast too for a light
// high-contrast theme, "backwards compatibility"); all four, which it takes off first
export const THEME_CLASSES = ["vscode-light", "vscode-dark", "vscode-high-contrast", "vscode-high-contrast-light"] as const;

export function themeClasses(kind: ThemeKind): string[] {
  switch (kind) {
    case "light":
      return ["vscode-light"];
    case "dark":
      return ["vscode-dark"];
    case "hc-dark":
      return ["vscode-high-contrast"];
    case "hc-light":
      return ["vscode-high-contrast-light", "vscode-high-contrast"];
  }
}
