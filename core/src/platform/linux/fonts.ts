// The desktop's fonts, for Talpy Chat in the app (settings.ts chatFont: Chat font's "Terminal font" and "Interface font",
// as the Plasma widget's "terminal" and "desktop"), each a CSS font-family with its generic after it ("Hack", monospace),
// "" while it isn't known:
// - the terminal's: pane.py --terminal-font (Konsole's default profile, Yakuake's, or the terminal System Settings names,
//   from its own settings). Konsole's built-in profile names none: it shows the desktop's fixed-width font, which is
//   the one given then (also GNOME's terminals' own): kdeglobals' [General] fixed on KDE, org.gnome.desktop.interface
//   monospace-font-name on GNOME. Another terminal that names none shows fontconfig's monospace: none given (the page's);
// - the interface's: kdeglobals' [General] font on KDE, GNOME's org.gnome.desktop.interface font-name; elsewhere none
//   (the page's own).
// kdeglobals is read as KConfig cascades it ($XDG_CONFIG_HOME's first, then $XDG_CONFIG_DIRS', where Plasma's session
// puts its look-and-feel defaults), and a font no file names is KDE's own (Noto Sans, Hack), as KDE's apps show then.
// refresh reads them again, one at a time (an ask meanwhile shares the one under way), with nothing on the main thread
// but the asks (pane.py and gsettings run as processes, kdeglobals is read asynchronously). Nothing polls: the app asks
// again as one of its windows gains the focus, at most once a minute (refreshIfOlder), so a font changed in Konsole
// reaches the open chats. onDidChange tells the keys whose value changed, as SettingsFile.other answers them; a failed
// pane.py keeps what it found before, said once.

import * as fs from "node:fs";
import * as path from "node:path";
import { runProcess } from "../../agents/claudeCode/backend";
import { Emitter, type Disposable, type Event } from "../../events";
import { isGnome, isKde } from "./desktop";
import { parseKConfig } from "./panelColors";
import { configDirs } from "./xdg";

// The keys SettingsFile.other answers with them: the terminal's as VS Code's own terminal font, the interface's as one
// only the app has
export type DesktopFontKey = "terminal.integrated.fontFamily" | "talpyDen.app.uiFontFamily";
export const TERMINAL_FONT: DesktopFontKey = "terminal.integrated.fontFamily";
export const UI_FONT: DesktopFontKey = "talpyDen.app.uiFontFamily";

// KDE's own, when no kdeglobals names one (KFontSettingsData's defaults, Plasma 6)
const KDE_FONT = "Noto Sans";
const KDE_FIXED = "Hack";
const PANE_MS = 15000;
const GSETTINGS_MS = 5000;

type Env = Readonly<NodeJS.ProcessEnv>;

// A font family as a CSS font-family: quoted (\ and " escaped, control characters dropped), then the generic family a
// missing font falls back to; none: ""
export function cssFamily(family: string, generic: "monospace" | "sans-serif"): string {
  const name = family.replace(/[\u0000-\u001f\u007f]/g, "").trim();
  return name ? `"${name.replace(/[\\"]/g, (c) => `\\${c}`)}", ${generic}` : "";
}

// (Pango's style, variant, weight, stretch and gravity words, which come after the family in a font's name)
const PANGO_WORDS = new Set([
  "normal", "roman", "oblique", "italic", "small-caps", "all-small-caps", "petite-caps", "all-petite-caps", "unicase", "title-caps",
  "thin", "ultra-light", "extra-light", "light", "semi-light", "demi-light", "book", "regular", "medium", "semi-bold", "demi-bold",
  "bold", "ultra-bold", "extra-bold", "heavy", "black", "ultra-black", "extra-black", "ultra-heavy", "extra-heavy",
  "ultra-condensed", "extra-condensed", "condensed", "semi-condensed", "semi-expanded", "expanded", "extra-expanded",
  "ultra-expanded", "not-rotated", "south", "upside-down", "north", "rotated-left", "east", "rotated-right", "west",
]);

// The family of a font as Pango names it (GNOME's settings: "Cantarell Bold 11", "Fira Code, Noto Color Emoji 12px"):
// its family list's first, the size, the style words, the variations (@) and features (#) after it left out
export function pangoFamily(description: string): string {
  const words = description.trim().split(/\s+/).filter(Boolean);
  while (words.length > 1 && /^[@#]/.test(words[words.length - 1])) words.pop();
  if (words.length > 1 && /^\d+(\.\d+)?(px)?$/i.test(words[words.length - 1])) words.pop();
  while (words.length > 1 && PANGO_WORDS.has(words[words.length - 1].toLowerCase())) words.pop();
  return (words.join(" ").split(",").map((f) => f.trim()).find(Boolean) ?? "");
}

// A string as gsettings prints it ('Cantarell 11', or "…" when it holds a '), unquoted; else ""
function gvariantString(text: string): string {
  const m = /^(['"])((?:[^\\]|\\.)*)\1$/.exec(text.trim());
  return m ? m[2].replace(/\\(.)/g, "$1") : "";
}

// The family of a font as Qt writes it in kdeglobals ("Noto Sans,10,-1,5,400,0,0,0,0,0"); none: undefined
function qtFamily(value: string | undefined): string | undefined {
  const family = value?.split(",")[0].trim();
  return family || undefined;
}

async function readText(file: string): Promise<string> {
  try {
    return await fs.promises.readFile(file, "utf8");
  } catch {
    return "";
  }
}

// The desktop's interface and fixed-width families ("": not known here)
interface Families { ui: string; fixed: string }

// KDE's: kdeglobals' [General] font and fixed, as KConfig cascades them, else KDE's own
async function kdeFamilies(env: Env): Promise<Families> {
  let ui: string | undefined;
  let fixed: string | undefined;
  for (const dir of configDirs(env)) {
    if (ui !== undefined && fixed !== undefined) break;
    const general = parseKConfig(await readText(path.join(dir, "kdeglobals"))).get("General");
    ui ??= qtFamily(general?.get("font"));
    fixed ??= qtFamily(general?.get("fixed"));
  }
  return { ui: ui ?? KDE_FONT, fixed: fixed ?? KDE_FIXED };
}

// GNOME's: org.gnome.desktop.interface's font-name and monospace-font-name
async function gnomeFamilies(env: Env): Promise<Families> {
  const get = async (key: string) => {
    const r = await runProcess("gsettings", ["get", "org.gnome.desktop.interface", key], { timeoutMs: GSETTINGS_MS, env });
    return r.code === 0 ? pangoFamily(gvariantString(r.stdout)) : "";
  };
  const [ui, fixed] = await Promise.all([get("font-name"), get("monospace-font-name")]);
  return { ui, fixed };
}

// pane.py's answer: the terminal's family ("": it names none) and which terminal it is; or why there's none
type Terminal = { family: string; terminal: string } | { trouble: string };

export interface DesktopFontsOptions {
  env: Env; // the app's environment (its desktop, home and XDG folders; pane.py runs with it)
  python: () => string; // the Python to run pane.py with (settings.ts python(), at each ask)
  codeDir: string; // the Python backend's folder (pane.py's)
  log: (m: string) => void;
}

export class DesktopFonts implements Disposable {
  private found = { terminal: "", ui: "" };
  private running: Promise<void> | undefined;
  private started = -Infinity; // (when the last ask began: Date.now())
  private said = ""; // (the last trouble said: each said once)
  private disposed = false;
  private readonly changed = new Emitter<DesktopFontKey[]>();
  readonly onDidChange: Event<DesktopFontKey[]> = (listener) => this.changed.event(listener);

  constructor(private readonly o: DesktopFontsOptions) {}

  terminal(): string {
    return this.found.terminal;
  }

  ui(): string {
    return this.found.ui;
  }

  // Both found again (the one under way, if one is)
  refresh(): Promise<void> {
    if (this.disposed) return Promise.resolve();
    if (this.running) return this.running;
    this.started = Date.now();
    const run = this.find().finally(() => {
      if (this.running === run) this.running = undefined;
    });
    this.running = run;
    return run;
  }

  // Found again when the last ask began ms ago or longer (none under way)
  refreshIfOlder(ms: number): void {
    if (!this.disposed && !this.running && Date.now() - this.started >= ms) void this.refresh();
  }

  dispose(): void {
    this.disposed = true;
    this.changed.dispose();
  }

  private async find(): Promise<void> {
    const env = this.o.env;
    const [terminal, desktop] = await Promise.all([
      this.terminalOf(),
      isKde(env) ? kdeFamilies(env) : isGnome(env) ? gnomeFamilies(env) : Promise.resolve<Families>({ ui: "", fixed: "" }),
    ]);
    if (this.disposed) return;
    if ("trouble" in terminal) {
      if (terminal.trouble !== this.said) this.o.log(`The terminal's font: pane.py --terminal-font ${terminal.trouble}; the one found before is kept`);
      this.said = terminal.trouble;
    } else {
      this.said = "";
    }
    const next = {
      terminal: "trouble" in terminal ? this.found.terminal
        : cssFamily(terminal.family || (terminal.terminal === "konsole" ? desktop.fixed : ""), "monospace"),
      ui: cssFamily(desktop.ui, "sans-serif"),
    };
    const keys: DesktopFontKey[] = [];
    if (next.terminal !== this.found.terminal) keys.push(TERMINAL_FONT);
    if (next.ui !== this.found.ui) keys.push(UI_FONT);
    this.found = next;
    if (keys.length) this.changed.fire(keys);
  }

  private async terminalOf(): Promise<Terminal> {
    const r = await runProcess(this.o.python(), ["-I", path.join(this.o.codeDir, "pane.py"), "--terminal-font"], { timeoutMs: PANE_MS, env: this.o.env });
    if (r.spawnError) return { trouble: `didn't start (${r.spawnError.code ?? r.spawnError.message})` };
    if (r.timedOut) return { trouble: "took too long" };
    try {
      const answer = JSON.parse(r.stdout.trim().split("\n").pop() || "") as { ok?: unknown; family?: unknown; terminal?: unknown };
      if (answer.ok === true && typeof answer.family === "string" && typeof answer.terminal === "string") return { family: answer.family, terminal: answer.terminal };
    } catch {
      // (said below)
    }
    return { trouble: `gave no answer (exit ${r.code})` };
  }
}
