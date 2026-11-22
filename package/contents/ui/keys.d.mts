// Types for keys.mjs, for the VS Code extension (TypeScript)

export type KeyWhere = "plasma" | "vscode" | "app";
export interface PaneKey {
    id: string;
    group: string;
    plasma: string;
    vscode: string;
    app: string; // the app's ("": none): Plasma's, or one of its own
    what: string;
    commands?: [string, string][]; // [command, its default keybinding]
}
export type EscTarget = "" | "menu" | "big" | "list" | "find" | "bookmarks" | "help" | "ghost" | "stop";

export const KEY_GROUPS: readonly string[];
export const KEYS: readonly PaneKey[];
export const ESC_ORDER: readonly Exclude<EscTarget, "">[];
export function keyOf(id: string): PaneKey | null;
export function keyText(id: string, where: KeyWhere, mac?: boolean): string;
export function withKey(title: string, id: string, where: KeyWhere, mac?: boolean): string;
// (the fields of a page's KeyboardEvent it reads)
export interface KeyPress { key: string; code: string; ctrlKey: boolean; shiftKey: boolean; altKey: boolean; metaKey: boolean }
export function bindingMatches(binding: string, e: KeyPress, mac?: boolean): boolean;
export function bindingsOf(id: string, where: KeyWhere): string[];
export function escTarget(open: Partial<Record<Exclude<EscTarget, "">, unknown>>): EscTarget;
