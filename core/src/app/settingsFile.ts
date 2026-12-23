// The app's settings ($XDG_CONFIG_HOME/talpy-den/settings.json): HostSettings over one JSON file, the schema's keys
// as VS Code names them. A value that isn't one its setting takes reads as the default, but a list of objects (Model
// servers) keeps the items it takes, the others said in the log by count (schema.ts itemsTaken); a file that isn't
// JSON is left alone (broken says why) and nothing writes over it. A change by another program is noticed by watching the
// folder, and a link's target's too (LinkWatch). onDidChange tells the keys whose value changed; onDidChangeFile, each change of what the file says (a key
// set or unset, a value, the file broken or fixed), also one that changes no value. Of other sections' keys it answers the
// desktop's fonts once it's given them (useDesktopFonts: Talpy Chat's Terminal font and Interface font), others their
// fallback.

import * as fs from "node:fs";
import * as path from "node:path";
import { Emitter, type Disposable, type Event } from "../events";
import type { HostSettings, SettingScope } from "../host";
import type { DesktopFontKey, DesktopFonts } from "../platform/linux/fonts";
import { type AppDesktop, defaultFor, entriesTaken, itemsTaken, problemWith, SETTINGS, type SettingClient, specIn, specOf } from "./schema";
import { xdgDir } from "../settings";
import { readObjectFile, updateObjectFile } from "./stateFile";

// What the settings file reads of the desktop's fonts (DesktopFonts)
export type DesktopFontSource = Pick<DesktopFonts, "terminal" | "ui" | "onDidChange">;
const FONT_KEYS: readonly DesktopFontKey[] = ["terminal.integrated.fontFamily", "talpyDen.app.uiFontFamily"];

export function settingsPath(env: Readonly<NodeJS.ProcessEnv>): string {
  return path.join(xdgDir(env, "XDG_CONFIG_HOME", ".config"), "talpy-den", "settings.json");
}

const DEBOUNCE_MS = 100;

// The file a write goes to: a link's target (a settings.json kept with dotfiles stays a link, as VS Code writes through
// one), also a link to no file yet; the path itself otherwise (and for a loop of links, which the write then refuses)
export function throughLinks(file: string, hops = 0): string {
  try {
    return fs.realpathSync(file);
  } catch { /* (no file yet, or a link to none) */ }
  if (hops >= 40) return file; // (Linux's own limit, MAXSYMLINKS)
  try {
    return throughLinks(path.resolve(path.dirname(file), fs.readlinkSync(file)), hops + 1);
  } catch {
    return file;
  }
}

// The file a link stands for, watched where it is: a program that writes through the link changes nothing in the link's
// own folder. changed: that file (or, as the system can't say which, one beside it) changed. No link: nothing watched
export class LinkWatch implements Disposable {
  private target = "";
  private watcher: fs.FSWatcher | undefined;

  constructor(private readonly file: string, private readonly changed: () => void, private readonly log: (m: string) => void) {
    this.arm();
  }

  // Its target now, watched (asked again as the link's folder changes: a link made since, or made anew)
  arm(): void {
    const target = this.linked();
    if (target === this.target && (this.watcher || !target)) return;
    this.dispose();
    this.target = target;
    const dir = path.dirname(target);
    if (!target || !fs.existsSync(dir)) return;
    try {
      const watcher = fs.watch(dir, (_event, name) => {
        if (name === null || String(name) === path.basename(target)) this.changed();
      });
      watcher.on("error", (e) => {
        this.log(`settings: watching ${dir} failed: ${e.message}`);
        if (this.watcher === watcher) this.dispose();
      });
      watcher.unref();
      this.watcher = watcher;
    } catch (error) {
      this.log(`settings: can't watch ${dir}: ${(error as Error).message}`);
    }
  }

  dispose(): void {
    this.watcher?.close();
    this.watcher = undefined;
  }

  private linked(): string {
    try {
      return fs.lstatSync(this.file).isSymbolicLink() ? throughLinks(this.file) : "";
    } catch {
      return "";
    }
  }
}

export class SettingsFile implements HostSettings, Disposable {
  private values: Record<string, unknown> = {};
  private problem: string | null = null;
  private seen = "";   // (the file's stat as last read)
  private readonly changed = new Emitter<string[]>();
  private readonly fileChanged = new Emitter<void>();
  private said = ""; // (what the file said, as last told: its values and why it can't be read)
  private leftOut = ""; // (the list items the values last read or written leave out, as said in the log)
  private watcher: fs.FSWatcher | undefined;
  private readonly linked: LinkWatch;
  private timer: NodeJS.Timeout | undefined;
  private fonts: DesktopFontSource | undefined; // (the desktop's, once taken: useDesktopFonts)
  private readonly othersChanged = new Emitter<string[]>();

  // (desktop: where the app runs, whose defaults it reads: schema.ts specIn; none, the schema's own)
  constructor(private readonly file: string, private readonly client: SettingClient, private readonly log: (m: string) => void,
              private readonly desktop?: AppDesktop) {
    this.load();
    this.said = JSON.stringify([this.values, this.problem]);
    const heard = () => {
      if (this.timer) clearTimeout(this.timer);
      this.timer = setTimeout(() => {
        this.timer = undefined;
        this.linked.arm();
        this.refresh();
      }, DEBOUNCE_MS);
      this.timer.unref();
    };
    try {
      fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });   // (a folder that exists keeps its mode)
      this.watcher = fs.watch(path.dirname(file), heard);
      this.watcher.on("error", (e) => log(`settings: watching ${path.dirname(file)} failed: ${e.message}`));
      this.watcher.unref();
    } catch (error) {
      log(`settings: can't watch ${path.dirname(file)}: ${(error as Error).message}`);
    }
    this.linked = new LinkWatch(file, heard, log);
  }

  get broken(): string | null {
    this.refresh();
    return this.problem;
  }

  readonly onDidChange: Event<string[]> = (listener) => this.changed.event(listener);
  // (what the file says changed: a key set by hand to its default, or unset, changes no value, nor does a file with
  // no key set that breaks; the settings page's bars, Reset and banner follow this)
  readonly onDidChangeFile: Event<void> = (listener) => this.fileChanged.event(listener);

  get<T>(key: string, fallback: T): T {
    this.refresh();
    const v = this.effective(key);
    return (v === undefined ? fallback : v) as T;
  }

  // The file is read again first (another program's edit is announced, and a broken file refuses), and again just
  // before the rename (updateObjectFile), so another program's keys set meanwhile are kept. A link is written through.
  // A system row's key is refused (problemWith's words): its value is the desktop's, never the file's
  async update(key: string, value: unknown, _scope?: SettingScope): Promise<void> {
    const spec = specOf(key);
    if (spec?.system) throw new Error(problemWith(spec, value) ?? `${key} isn't kept in the settings file`);
    this.refresh();
    if (this.problem !== null) throw new Error(this.problem);
    const before = this.snapshot();
    const written = updateObjectFile(throughLinks(this.file), (current) => {
      const next = { ...current };
      if (value === undefined) delete next[key];
      else next[key] = value;
      const ordered: Record<string, unknown> = {};
      for (const spec of SETTINGS) if (spec.key in next) ordered[spec.key] = next[spec.key];
      for (const k of Object.keys(next)) if (!(k in ordered)) ordered[k] = next[k];
      return ordered;
    }, (_text, problem) => { throw new Error(problem); });
    this.values = written;
    this.seen = this.stat();
    this.announce(before);
    this.saidChanged();
    this.sayLeftOut();
  }

  // (a system row's key, one written by hand: not the file's, so never said to be set)
  inspect(key: string): { global?: unknown } | undefined {
    this.refresh();
    if (specOf(key)?.system) return undefined;
    return Object.prototype.hasOwnProperty.call(this.values, key) && this.problem === null ? { global: this.values[key] } : undefined;
  }

  // The desktop's fonts (fonts.ts), from now on the two keys of other sections the app answers: the terminal's as VS
  // Code's terminal.integrated.fontFamily, the interface's as talpyDen.app.uiFontFamily (settings.ts chatFont). Those
  // known already are told as they're taken; let go (the Disposable), each that had a value is told again
  useDesktopFonts(fonts: DesktopFontSource): Disposable {
    this.fonts = fonts;
    const heard = fonts.onDidChange((keys) => {
      if (this.fonts === fonts) this.othersChanged.fire([...keys]);
    });
    const known = () => FONT_KEYS.filter((k) => this.fontOf(k) !== "");
    const told = known();
    if (told.length) this.othersChanged.fire(told);
    return {
      dispose: () => {
        heard.dispose();
        if (this.fonts !== fonts) return;
        const had = known();
        this.fonts = undefined;
        if (had.length) this.othersChanged.fire(had);
      },
    };
  }

  // Another section's key: the desktop's font for the two the app answers (once found; useDesktopFonts), else fallback
  other<T>(section: string, key: string, fallback: T): T {
    const full = `${section}.${key}`;
    const font = (FONT_KEYS as readonly string[]).includes(full) ? this.fontOf(full as DesktopFontKey) : "";
    return (font || fallback) as T;
  }
  async updateOther(_section: string, _key: string, _value: unknown): Promise<void> { /* (another program's setting: none here) */ }
  // (only the desktop's fonts change: the others are always their fallback)
  watchOther(keys: readonly string[]): Event<string[]> {
    return (listener) => this.othersChanged.event((changed) => {
      const touched = keys.filter((k) => changed.includes(k));
      if (touched.length) listener(touched);
    });
  }

  dispose(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = undefined;
    this.watcher?.close();
    this.watcher = undefined;
    this.linked.dispose();
    this.fileChanged.dispose();
    this.othersChanged.dispose();
  }

  private fontOf(key: DesktopFontKey): string {
    if (!this.fonts) return "";
    return key === "terminal.integrated.fontFamily" ? this.fonts.terminal() : this.fonts.ui();
  }

  // The value a key reads as: the file's when valid, else the schema's default for this client (where the app runs:
  // specIn); unknown keys as set; a system row's never the file's (its default: the core asks the desktop for what it is)
  private effective(key: string): unknown {
    const set = this.problem === null && Object.prototype.hasOwnProperty.call(this.values, key) ? this.values[key] : undefined;
    const known = specOf(key);
    if (!known) return set;
    const spec = specIn(known, this.desktop);
    if (spec.system) return defaultFor(spec, this.client);
    const taken = itemsTaken(spec, set);
    if (taken) return taken.items;
    const entries = entriesTaken(spec, set);
    if (entries) return entries.entries;
    return set !== undefined && problemWith(spec, set) === null ? set : defaultFor(spec, this.client);
  }

  private snapshot(): Map<string, string> {
    const keys = new Set<string>([...SETTINGS.map((s) => s.key), ...Object.keys(this.values)]);
    return new Map([...keys].map((k) => [k, JSON.stringify(this.effective(k)) ?? "undefined"] as const));
  }

  private announce(before: Map<string, string>): void {
    const after = this.snapshot();
    const keys = [...new Set([...before.keys(), ...after.keys()])].filter((k) => before.get(k) !== after.get(k));
    if (keys.length) this.changed.fire(keys);
  }

  private stat(): string {
    try {
      const s = fs.statSync(this.file);
      return `${s.ino}:${s.size}:${s.mtimeMs}`;
    } catch {
      return "";
    }
  }

  // Reads the file again when it changed since the last read, telling who listens which keys that changed
  private refresh(): void {
    if (this.stat() === this.seen) return;
    const before = this.snapshot();
    this.load();
    this.announce(before);
    this.saidChanged();
  }

  // What the file says changed since it was last told: told
  private saidChanged(): void {
    const said = JSON.stringify([this.values, this.problem]);
    if (said === this.said) return;
    this.said = said;
    this.fileChanged.fire(undefined);
  }

  private load(): void {
    this.seen = this.stat();
    const was = this.problem;
    const read = readObjectFile(this.file);
    this.values = read.values;
    this.problem = read.problem;
    this.report(was);
  }

  private report(was: string | null): void {
    if (this.problem !== null && this.problem !== was) this.log(`settings: ${this.problem}; defaults are used and nothing is written to it`);
    this.sayLeftOut();
  }

  // A list of objects' items it doesn't take: its key and how many, never what they hold, once for each change of what
  // the values leave out, the app's own writes included (once it writes a list with none left out, a hand edit that
  // leaves as many out as before is said again)
  private sayLeftOut(): void {
    const leftOut = this.problem !== null ? [] : SETTINGS.flatMap((spec) => {
      const dropped = itemsTaken(spec, this.values[spec.key])?.dropped ?? entriesTaken(spec, this.values[spec.key])?.dropped ?? 0;
      return dropped ? [`${spec.key}: ${dropped} item${dropped === 1 ? "" : "s"} it doesn't take ${dropped === 1 ? "is" : "are"} left out`] : [];
    });
    const said = leftOut.join("; ");
    if (said && said !== this.leftOut) this.log(`settings: ${said}`);
    this.leftOut = said;
  }
}
