// What the app's host told a page of its commands (appCommands: main.tsx and chat.tsx set it from their messages), for
// the dashboard's toolbar (AppToolbar.tsx) and the command menu (CommandMenu.tsx), and the command menu asked open
// (each ask a count: Ctrl+Shift+P, the toolbar's Command Palette..., the host's appShow commands).

import type { AppHostMessage } from "../../../core/src/shared/app";
import { createStore } from "./store";

export type CommandsTold = Extract<AppHostMessage, { type: "appCommands" }>;

export const commandsTold = createStore<CommandsTold | null>(null);
export const menuAsked = createStore(0);

export function openCommandMenu(): void {
  menuAsked.set(menuAsked.get() + 1);
}
