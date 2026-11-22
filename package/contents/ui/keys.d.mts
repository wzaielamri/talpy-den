// Types for keys.mjs, for the VS Code extension (TypeScript)

export type KeyWhere = "plasma" | "vscode" | "app";
export interface PaneKey {
    id: string;
    group: string;
    plasma: string;
    vscode: string;
    app?: string; // the app's own key, where it has one ("": none); else Plasma's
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
export function escTarget(open: Partial<Record<Exclude<EscTarget, "">, unknown>>): EscTarget;
