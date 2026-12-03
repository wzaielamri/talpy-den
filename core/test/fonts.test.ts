// The desktop's fonts, for Talpy Chat in the app (core/src/platform/linux/fonts.ts): the terminal's from pane.py (its
// Konsole profile, or the desktop's fixed-width font for Konsole's built-in one), the interface's from kdeglobals on KDE
// or gsettings on GNOME, each a CSS font-family with its generic. Each test has a made-up home and system folders of its
// own, and a stand-in gsettings: nothing here reads the machine's own desktop settings.

import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { after, test } from "node:test";
import { cssFamily, DesktopFonts, pangoFamily } from "../src/platform/linux/fonts";
import { repoPath } from "./support/repo";

const CODE = repoPath("package", "contents", "code");
const root = fs.mkdtempSync(path.join(os.tmpdir(), "talpy-den-fonts-"));
after(() => fs.rmSync(root, { recursive: true, force: true }));

const made: DesktopFonts[] = [];
after(() => made.forEach((f) => f.dispose()));

let n = 0;
// A desktop: its own home, XDG folders (the user's and the system's), its files written (by path from the world's root:
// "config/kdeglobals", "data/konsole/Mine.profile", "sys/config/kdeglobals"), and a gsettings that answers gnome's keys
// (org.gnome.desktop.interface's, as gsettings prints them) and notes each ask
function world(desktop: string, files: Record<string, string> = {}, gnome: Record<string, string> = {}) {
  const dir = path.join(root, `w${++n}`);
  const bin = path.join(dir, "bin");
  fs.mkdirSync(bin, { recursive: true });
  const asked = path.join(dir, "gsettings.log");
  const cases = Object.entries(gnome).map(([key, value]) => `  *" ${key}") printf '%s\\n' ${JSON.stringify(value)} ;;`);
  fs.writeFileSync(path.join(bin, "gsettings"), ["#!/bin/sh", `echo "$*" >> '${asked}'`, 'case "$*" in', ...cases, "  *) exit 1 ;;", "esac", ""].join("\n"), { mode: 0o755 });
  const env: NodeJS.ProcessEnv = {
    PATH: [bin, "/usr/local/bin", "/usr/bin", "/bin"].join(path.delimiter), LANG: "C.UTF-8",
    HOME: path.join(dir, "home"), XDG_CONFIG_HOME: path.join(dir, "config"), XDG_DATA_HOME: path.join(dir, "data"),
    XDG_CONFIG_DIRS: path.join(dir, "sys", "config"), XDG_DATA_DIRS: path.join(dir, "sys", "data"), XDG_CURRENT_DESKTOP: desktop,
  };
  const write = (rel: string, text: string) => {
    fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
    fs.writeFileSync(path.join(dir, rel), text);
  };
  fs.mkdirSync(env.HOME!, { recursive: true });
  for (const [rel, text] of Object.entries(files)) write(rel, text);
  const lines: string[] = [];
  const fonts = new DesktopFonts({ env, python: () => "python3", codeDir: CODE, log: (m) => void lines.push(m) });
  made.push(fonts);
  const gsettings = () => (fs.existsSync(asked) ? fs.readFileSync(asked, "utf8").split("\n").filter(Boolean) : []);
  return { env, write, fonts, lines, gsettings, dir };
}

const MINE = "[Desktop Entry]\nDefaultProfile=Mine.profile\n";
const profile = (font: string) => `[General]\nName=Mine\n\n[Appearance]\nColorScheme=Breeze\nFont=${font},12,-1,5,400,0,0,0,0,0\n`;

test("the terminal's from pane.py, the interface's from kdeglobals or gsettings, each with its generic", async () => {
  // KDE: Konsole's default profile's font; the interface's, kdeglobals' [General] font
  const kde = world("KDE", {
    "config/konsolerc": MINE, "data/konsole/Mine.profile": profile("DejaVu Sans Mono"),
    "config/kdeglobals": "[General]\nfont=Noto Sans,10,-1,5,400,0,0,0,0,0,0,0,0,0,0,1\nfixed=Hack,10,-1,5,400,0,0,0,0,0\n",
  });
  assert.deepEqual([kde.fonts.terminal(), kde.fonts.ui()], ["", ""], "not known till found");
  await kde.fonts.refresh();
  assert.deepEqual([kde.fonts.terminal(), kde.fonts.ui()], ['"DejaVu Sans Mono", monospace', '"Noto Sans", sans-serif']);
  // Konsole's built-in profile (none named): the desktop's fixed-width font, as Konsole shows it; kdeglobals cascaded
  // (the system's, then KDE's own when none says)
  const builtIn = world("KDE", { "sys/config/kdeglobals": "[General]\nfixed=Source Code Pro,10\nfont[$i]=Inter,10\n" });
  await builtIn.fonts.refresh();
  assert.deepEqual([builtIn.fonts.terminal(), builtIn.fonts.ui()], ['"Source Code Pro", monospace', '"Inter", sans-serif']);
  const none = world("KDE");
  await none.fonts.refresh();
  assert.deepEqual([none.fonts.terminal(), none.fonts.ui()], ['"Hack", monospace', '"Noto Sans", sans-serif'], "KDE's own");
  assert.deepEqual([...kde.gsettings(), ...builtIn.gsettings(), ...none.gsettings()], [], "no gsettings on KDE");
  // a terminal other than Konsole that names no font: its own (monospace), not the desktop's
  const kitty = world("KDE", { "config/kdeglobals": "[General]\nTerminalApplication=kitty\nfixed=Hack,10\n", "config/kitty/kitty.conf": "font_size 11\n" });
  await kitty.fonts.refresh();
  assert.equal(kitty.fonts.terminal(), "");
  // GNOME: org.gnome.desktop.interface's fonts, as Pango names them; the terminal's (none named): the monospace one
  const gnome = world("ubuntu:GNOME", {}, { "font-name": "'Cantarell Bold 11'", "monospace-font-name": "'Adwaita Mono 10'" });
  await gnome.fonts.refresh();
  assert.deepEqual([gnome.fonts.terminal(), gnome.fonts.ui()], ['"Adwaita Mono", monospace', '"Cantarell", sans-serif']);
  assert.deepEqual(gnome.gsettings().sort(), ["get org.gnome.desktop.interface font-name", "get org.gnome.desktop.interface monospace-font-name"]);
  // GNOME with a Konsole profile: Konsole's
  gnome.write("config/konsolerc", MINE);
  gnome.write("data/konsole/Mine.profile", profile("Fira Code"));
  await gnome.fonts.refresh();
  assert.equal(gnome.fonts.terminal(), '"Fira Code", monospace');
  // elsewhere: the terminal's from its own settings, no interface font (the page's own)
  const other = world("sway", { "config/konsolerc": MINE, "data/konsole/Mine.profile": profile("Iosevka Term") });
  await other.fonts.refresh();
  assert.deepEqual([other.fonts.terminal(), other.fonts.ui()], ['"Iosevka Term", monospace', ""]);
  assert.deepEqual(other.gsettings(), []);
  assert.deepEqual([kde, builtIn, none, kitty, gnome, other].flatMap((w) => w.lines), [], "nothing to say");
});

test("a family with a quote is escaped", () => {
  assert.equal(cssFamily('My "Mono" \\ Font', "monospace"), '"My \\"Mono\\" \\\\ Font", monospace');
  assert.equal(cssFamily("Bad\nName\u0000", "sans-serif"), '"BadName", sans-serif', "(no line break or control character)");
  assert.equal(cssFamily("  ", "monospace"), "", "none: none");
  // Pango's names (GNOME's settings): the family list's first, its style and size left out
  assert.equal(pangoFamily("Noto Sans Semi-Bold Italic 10.5"), "Noto Sans");
  assert.equal(pangoFamily("Fira Code, Noto Color Emoji 12px"), "Fira Code");
  assert.equal(pangoFamily("Monospace"), "Monospace");
});

test("refresh runs one pane.py at a time and fires only on a change", async () => {
  const w = world("sway");
  const ran = path.join(w.dir, "python.log");
  const answer = path.join(w.dir, "answer.json");
  const python = path.join(w.dir, "bin", "python");
  fs.writeFileSync(answer, JSON.stringify({ ok: true, family: "Hack", terminal: "konsole" }));
  fs.writeFileSync(python, `#!/bin/sh\necho "$*" >> '${ran}'\nsleep 0.3\ncat '${answer}'\n`, { mode: 0o755 });
  const lines: string[] = [];
  const fonts = new DesktopFonts({ env: w.env, python: () => python, codeDir: CODE, log: (m) => void lines.push(m) });
  made.push(fonts);
  const runs = () => fs.readFileSync(ran, "utf8").split("\n").filter(Boolean);
  const heard: string[][] = [];
  fonts.onDidChange((keys) => void heard.push(keys));
  await Promise.all([fonts.refresh(), fonts.refresh()]);
  assert.deepEqual(runs(), [`-I ${path.join(CODE, "pane.py")} --terminal-font`], "one for both");
  assert.deepEqual(heard, [["terminal.integrated.fontFamily"]]);
  assert.equal(fonts.terminal(), '"Hack", monospace');
  await fonts.refresh();
  assert.equal(runs().length, 2);
  assert.deepEqual(heard.length, 1, "the same: nothing told");
  fonts.refreshIfOlder(60000);
  assert.equal(runs().length, 2, "found less than a minute ago: not asked again");
  // a font changed in Konsole: found at the next ask, and told
  fs.writeFileSync(answer, JSON.stringify({ ok: true, family: "JetBrains Mono", terminal: "konsole" }));
  fonts.refreshIfOlder(0);
  fonts.refreshIfOlder(0);
  await fonts.refresh();
  assert.equal(runs().length, 3, "the one under way, shared");
  assert.deepEqual(heard, [["terminal.integrated.fontFamily"], ["terminal.integrated.fontFamily"]]);
  assert.equal(fonts.terminal(), '"JetBrains Mono", monospace');
  // pane.py failing: what was found stays, said once
  fs.writeFileSync(answer, "Traceback: no\n");
  await fonts.refresh();
  await fonts.refresh();
  assert.equal(fonts.terminal(), '"JetBrains Mono", monospace');
  assert.equal(heard.length, 2);
  assert.equal(lines.length, 1, lines.join("\n"));
  assert.match(lines[0], /^The terminal's font: pane\.py --terminal-font /);
  // once disposed, nothing more runs
  fonts.dispose();
  fonts.refreshIfOlder(0);
  await fonts.refresh();
  assert.equal(runs().length, 5);
});
