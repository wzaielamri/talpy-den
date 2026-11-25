// Whether the page's theme is a light one, by its body's classes as VS Code's webview sets them (vscode-light, or
// vscode-high-contrast-light), as a store that follows them: VS Code changes them as its theme changes, the app's
// preload as the app's does (Task 23), with no reload. What draws its own colours by it (a command's output in Talpy
// Chat: ansi.mjs's palettes) takes it from here, so what's already on screen changes with the theme, and nothing else is
// drawn again. One MutationObserver for the page, made as the first asks. (Not env.ts: Talpy Chat's page has this too.)

import { createStore, type Store, useStore } from "./store";

type Body = { classList: { contains(name: string): boolean } };

export const lightBody = (body: Body): boolean => body.classList.contains("vscode-light") || body.classList.contains("vscode-high-contrast-light");

let light: Store<boolean> | undefined;

export function lightTheme(): Store<boolean> {
  if (!light) {
    const store = createStore(lightBody(document.body));
    new MutationObserver(() => store.set(lightBody(document.body))).observe(document.body, { attributes: true, attributeFilter: ["class"] });
    light = store;
  }
  return light;
}

// (a component: drawn again when the page's theme goes from light to dark or back)
export const useLightTheme = (): boolean => useStore(lightTheme());
