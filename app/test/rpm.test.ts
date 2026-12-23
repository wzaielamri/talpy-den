// The rpm (electron-builder.yml, `npm run rpm`): the app under /opt/talpy-den, its core run by the app's own Electron
// as Node (ELECTRON_RUN_AS_NODE) from plain files (resources/core, never the asar), and the core's units under
// /usr/lib/systemd/user, next to the Plasma widget with no file of its own.
// - On the files, with no build: the units the app's build writes (build/systemd, from core/systemd: every build of
//   esbuild.mjs writes them, npm test's and --production's, which the rpm takes) against core/systemd's, and
//   systemd-analyze verify on copies of them.
// - On a built rpm, when TALPY_DEN_RPM names one (`npm run rpm`, then
//   `TALPY_DEN_RPM=release/talpy-den-<version>.x86_64.rpm npm test`): what it installs (rpm -qlp, and its scripts,
//   which make /usr/bin/talpy-den), its Electron's fuses, what it needs, and its version.
// Each tool runs in an environment of its own, built from nothing: a made-up home and XDG folders, a runtime folder
// (0700), a session bus that isn't there, no display, and first on PATH stand-ins for claude, systemctl and the
// container engines. systemd-analyze verify loads the units offline (no user manager, no bus).

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { after, test } from "node:test";
import { engineStubs } from "../../core/test/support/engines";
import { asarFiles } from "./support/asar";
import { fuseWire, notNpmsElectron } from "./support/electronFiles";
import { APP_ID, autostartEntry, EXECUTABLE } from "../../core/src/app/firstStart";

const APP = path.resolve(__dirname, "..", ".."); // (app/: the tests' bundle is app/out/test)
const ROOT = path.resolve(APP, "..");
const CORE_UNITS = path.join(ROOT, "core", "systemd"); // (core/systemd's units, install.sh's templates)
const BUILT = path.join(APP, "build", "systemd"); // (the rpm's, as the app's build wrote them)
const SOCKET = "talpy-den-core.socket";
const SERVICE = "talpy-den-core.service";
const RPM = process.env.TALPY_DEN_RPM ? path.resolve(process.env.TALPY_DEN_RPM) : undefined;
const VSCODE_ONLY = " Also in Remote-SSH windows."; // (VS Code's description ends with it; the app has no such windows)
const NO_RPM = "TALPY_DEN_RPM names no built rpm (npm run rpm, then TALPY_DEN_RPM=release/talpy-den-<version>.x86_64.rpm npm test)";

const temp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "talpy-den-app-rpm-")));
after(() => fs.rmSync(temp, { recursive: true, force: true }));

// The tools' environment (see above)
const env: NodeJS.ProcessEnv = (() => {
  const home = path.join(temp, "home");
  const bin = path.join(temp, "bin");
  const runtime = path.join(temp, "run");
  fs.mkdirSync(home);
  fs.mkdirSync(bin);
  fs.mkdirSync(runtime, { mode: 0o700 });
  const ran = path.join(temp, "ran.log");
  const stub = (name: string) => fs.writeFileSync(path.join(bin, name), `#!/bin/sh\nprintf '${name} %s\\n' "$*" >> '${ran}'\nexit 1\n`, { mode: 0o755 });
  stub("claude");
  stub("systemctl");
  engineStubs(bin, path.join(temp, "engines.log"));
  return {
    PATH: [bin, "/usr/local/bin", "/usr/bin", "/bin", "/usr/sbin", "/sbin"].join(path.delimiter),
    HOME: home,
    XDG_CONFIG_HOME: path.join(home, ".config"),
    XDG_CACHE_HOME: path.join(home, ".cache"),
    XDG_DATA_HOME: path.join(home, ".local", "share"),
    XDG_STATE_HOME: path.join(home, ".local", "state"),
    XDG_RUNTIME_DIR: runtime,
    DBUS_SESSION_BUS_ADDRESS: "unix:path=/nonexistent/bus",
    TMPDIR: temp,
    LANG: "C.UTF-8",
  };
})();

function run(command: string, args: string[]): { status: number | null; stdout: string; stderr: string; error?: Error } {
  const r = spawnSync(command, args, { encoding: "utf8", env, cwd: temp, maxBuffer: 64 * 1024 * 1024 });
  return { status: r.status, stdout: r.stdout ?? "", stderr: r.stderr ?? "", error: r.error };
}

function ok(command: string, args: string[]): string {
  const r = run(command, args);
  assert.equal(r.status, 0, `${command} ${args.join(" ")}: ${r.error?.message ?? r.stderr}`);
  return r.stdout;
}

// electron-builder.yml's values the paths come from (its top-level productName; linux's executableName)
function builderConfig(): { productName: string; executableName: string; text: string } {
  const text = fs.readFileSync(path.join(APP, "electron-builder.yml"), "utf8");
  const productName = /^productName: *(\S+) *$/m.exec(text)?.[1];
  const linux = /^linux:\n((?: {2}.*\n|\n)*)/m.exec(text)?.[1] ?? "";
  const executableName = /^ {2}executableName: *(\S+) *$/m.exec(linux)?.[1];
  assert.ok(productName && executableName, "electron-builder.yml names productName and linux.executableName");
  return { productName, executableName, text };
}

// A unit's sections: name → its lines (comments and blank lines left out)
function sections(unit: string): Map<string, string[]> {
  const out = new Map<string, string[]>();
  let current = "";
  for (const line of unit.split("\n").map((l) => l.trim())) {
    if (!line || line.startsWith("#")) continue;
    const head = /^\[(.+)\]$/.exec(line);
    if (head) out.set((current = head[1]), []);
    else out.get(current)?.push(line);
  }
  return out;
}

// ExecStart's words (each in "…" in the units)
function execStart(service: string): string[] {
  const line = sections(service).get("Service")?.find((l) => l.startsWith("ExecStart="));
  assert.ok(line, "the service has an ExecStart");
  return [...line.slice("ExecStart=".length).matchAll(/"([^"]*)"|(\S+)/g)].map((m) => m[1] ?? m[2]);
}

const read = (file: string) => fs.readFileSync(file, "utf8");
const sharedVersion = () => JSON.parse(read(path.join(ROOT, "package", "metadata.json"))).KPlugin.Version as string;

test("the core's service runs the app's Electron as Node on the app's core", () => {
  const { productName, executableName, text } = builderConfig();
  const service = read(path.join(BUILT, SERVICE));
  const prefix = `/opt/${productName}`;
  assert.deepEqual(execStart(service), [`${prefix}/${executableName}`, `${prefix}/resources/core/talpy-den-core.js`]);
  assert.equal(executableName, EXECUTABLE, "the binary is the one first start takes for the installed app's");
  assert.ok(sections(service).get("Service")?.includes("Environment=ELECTRON_RUN_AS_NODE=1"), "the service runs Electron as Node");
  // resources/core is dist/core, as plain files: extraResources, and left out of the asar
  assert.match(text, /^extraResources:\n {2}- from: dist\/core\n {4}to: core\n/m);
  assert.match(text, /^files:\n {2}- dist\/\*\*\n {2}- package\.json\n {2}- "!dist\/core\/\*\*"\n/m);
  assert.ok(fs.existsSync(path.join(APP, "dist", "core", "talpy-den-core.js")), "the build made dist/core/talpy-den-core.js");
  // (and the other coding agents' code beside it and beside main.js, each loaded when an agent is first used: in
  // resources/core, and in the asar with dist/**)
  for (const file of [["core", "talpy-den-core-agents.js"], ["main-agents.js"]]) assert.ok(fs.existsSync(path.join(APP, "dist", ...file)), `the build made dist/${file.join("/")}`);
});

// Talpy's poses for the desktop notifications, where the core looks for them (notify.ts: codeDir/../pets): with the
// core's build alone (core/esbuild.mjs) they'd be missing here, and every notification would keep the app's icon
test("the build puts the poses beside the core's code", () => {
  const pets = path.join(APP, "dist", "core", "pets");
  const poses = fs.readdirSync(path.join(ROOT, "package", "contents", "pets")).filter((f) => /^notify-[a-z]+\.svg$/.test(f));
  assert.deepEqual(poses.sort(), ["notify-error.svg", "notify-limit.svg", "notify-oncall.svg", "notify-sad.svg", "notify-trophy.svg"]);
  assert.deepEqual(fs.readdirSync(pets).sort(), poses, "dist/core/pets: the poses, nothing else of the widget's pets");
  assert.ok(fs.existsSync(path.join(pets, "..", "code", "talpy_den.py")), "beside code/");
});

test("the units are core/systemd's but for ExecStart's paths and the Environment line", () => {
  assert.equal(read(path.join(BUILT, SOCKET)), read(path.join(CORE_UNITS, SOCKET)), "the socket unit is core/systemd's as it is");
  const template = read(path.join(CORE_UNITS, SERVICE)).split("\n");
  const built = read(path.join(BUILT, SERVICE)).split("\n");
  // the Environment line, under [Service], is the one line more
  const added = built.indexOf("Environment=ELECTRON_RUN_AS_NODE=1");
  assert.ok(added > built.indexOf("[Service]") && built.indexOf("[Service]") >= 0, "Environment= is under [Service]");
  assert.equal(built.filter((l) => l.startsWith("Environment=")).length, 1);
  const rest = built.filter((_, i) => i !== added);
  assert.equal(rest.length, template.length, "no other line is added or taken out");
  for (const [i, line] of template.entries()) {
    if (line.startsWith("ExecStart=")) {
      assert.equal(line, 'ExecStart="@NODE@" "@CORE@/talpy-den-core.js"', "core/systemd's ExecStart (the template install.sh fills in)");
      assert.equal(rest[i], 'ExecStart="/opt/talpy-den/talpy-den" "/opt/talpy-den/resources/core/talpy-den-core.js"');
    } else {
      assert.equal(rest[i], line, `line ${i + 1} is core/systemd's`);
    }
  }
  // readable by every user's manager (0644), whatever the checkout's modes
  for (const unit of [SOCKET, SERVICE]) assert.equal(fs.statSync(path.join(BUILT, unit)).mode & 0o777, 0o644, unit);
  // the icon in its sizes (256 px, VS Code's; 128, 64 and 48 px, notification servers' and panels'), each that size
  const icons = fs.readdirSync(path.join(APP, "build", "icons")).sort();
  assert.deepEqual(icons, ["128x128.png", "256x256.png", "48x48.png", "64x64.png"]);
  for (const icon of icons) {
    const file = path.join(APP, "build", "icons", icon);
    assert.equal(fs.statSync(file).mode & 0o777, 0o644, icon);
    const png = fs.readFileSync(file);
    const side = Number(icon.split("x")[0]);
    assert.deepEqual([png.readUInt32BE(16), png.readUInt32BE(20)], [side, side], `${icon}: its size (the PNG's header)`);
  }
  // core/systemd's limits and its kill mode, which the rpm's unit keeps
  const unit = sections(built.join("\n"));
  for (const line of ["StartLimitIntervalSec=60", "StartLimitBurst=5", "Requires=talpy-den-core.socket"]) assert.ok(unit.get("Unit")?.includes(line), line);
  for (const line of ["RestartSec=1", "RestartPreventExitStatus=78", "KillMode=process", "Restart=on-failure", "UMask=0077"]) {
    assert.ok(unit.get("Service")?.includes(line), line);
  }
});

test("the desktop entry's Comment is VS Code's description, without its sentence on VS Code's windows", () => {
  // (electron-builder writes linux.description as the Comment: electron-builder.yml can't read vscode/package.json)
  const { text } = builderConfig();
  const linux = /^linux:\n((?: {2}.*\n|\n)*)/m.exec(text)?.[1] ?? "";
  const description = /^ {2}description: (".*")$/m.exec(linux)?.[1];
  assert.ok(description, "electron-builder.yml has linux.description, in double quotes");
  const vscode = JSON.parse(read(path.join(ROOT, "vscode", "package.json"))).description;
  assert.equal(`${JSON.parse(description)}${VSCODE_ONLY}`, vscode);
});

// The app id the app's KWin script knows its windows by (core's windowPlaces.ts, given firstStart.ts's APP_ID): the one
// Electron gives its windows, its desktop file's name (package.json's desktopName, which syncDesktopName takes)
test("the app's id is its windows' app id, its desktop file's name", () => {
  assert.equal(JSON.parse(read(path.join(APP, "package.json"))).desktopName, `${APP_ID}.desktop`);
  assert.match(builderConfig().text, new RegExp(`^appId: ${APP_ID.replace(/\./g, "\\.")}$`, "m"));
});

const analyze = run("systemd-analyze", ["--version"]);
// What the rpm requires besides the libraries Electron links (its depends replaces electron-builder's own list):
// python3, jq, gdbus (glib2), systemd, and secret-tool, which keeps your model servers' keys in the desktop keyring
// (Fedora's libsecret ships it)
const RPM_NEEDS = ["python3", "jq", "glib2", "systemd", "libsecret"];
test("the rpm's depends list python3, jq, glib2, systemd and libsecret", () => {
  const rpm = /^rpm:\n((?: {2}.*\n|\n)*)/m.exec(builderConfig().text)?.[1] ?? "";
  const depends = /^ {2}depends:\n((?: {4}- .*\n)+)/m.exec(rpm)?.[1].split("\n").filter(Boolean).map((l) => l.replace(/^ {4}- /, "")) ?? [];
  for (const name of RPM_NEEDS) assert.ok(depends.includes(name), `it depends on ${name}`);
});

// (electron-builder's own download of Electron is checked only against a list in the same GitHub release: whoever can
// change the one changes the other)
test("the packages take npm's Electron, whose install.js checks it against the npm package's checksums, and run that first", () => {
  assert.match(builderConfig().text, /^electronDist: node_modules\/electron\/dist$/m);
  const scripts = JSON.parse(read(path.join(APP, "package.json"))).scripts as Record<string, string>;
  for (const name of ["rpm", "deb"]) assert.ok(scripts[name].startsWith("node node_modules/electron/install.js && "), `npm run ${name}: ${scripts[name]}`);
  // what each package is compared with below: a changed, a missing and an added file are found, the binary's fuses and
  // the app's own files aren't
  const made = (dir: string, files: Record<string, string>) => {
    for (const [name, text] of Object.entries(files)) {
      fs.mkdirSync(path.dirname(path.join(temp, dir, name)), { recursive: true });
      fs.writeFileSync(path.join(temp, dir, name), text);
    }
    return path.join(temp, dir);
  };
  const binary = (fuses: string, code: string) => `${code}dL7pKGdnNz796PbbjQWNKmHXBZaB9tsX\u0001\u0004${fuses}end`;
  const dist = made("npms", { electron: binary("1111", "code"), LICENSE: "MIT", "libffmpeg.so": "av", "locales/en-US.pak": "en" });
  const packaged = { "talpy-den": binary("1010", "code"), "LICENSE.electron.txt": "MIT", "libffmpeg.so": "av", "locales/en-US.pak": "en",
                     "resources/app.asar": "app", "resources/core/talpy-den-core.js": "core" };
  assert.deepEqual(notNpmsElectron(made("packaged", packaged), dist, "talpy-den"), []);
  const { "locales/en-US.pak": _, ...without } = packaged;
  assert.deepEqual(notNpmsElectron(made("tampered", { ...without, "talpy-den": binary("1010", "evil"), "libffmpeg.so": "ax", "libx.so": "x" }), dist, "talpy-den"),
    ["libffmpeg.so: changed", "libx.so: not Electron's", "locales/en-US.pak: not there", "talpy-den: changed"]);
});

test("the units pass systemd-analyze verify", { skip: analyze.status === 0 ? false : `systemd-analyze can't run here (${analyze.error?.message ?? analyze.stderr.trim()})` }, () => {
  // copies whose ExecStart names a real file: this Node for the app's Electron, the app's own build of the core
  const units = path.join(temp, "units");
  fs.mkdirSync(units);
  fs.copyFileSync(path.join(BUILT, SOCKET), path.join(units, SOCKET));
  const core = path.join(APP, "dist", "core");
  fs.writeFileSync(path.join(units, SERVICE), read(path.join(BUILT, SERVICE))
    .replace('"/opt/talpy-den/talpy-den"', JSON.stringify(process.execPath))
    .replace('"/opt/talpy-den/resources/core/', `"${core}/`));
  assert.ok(read(path.join(units, SERVICE)).split("\n").includes(`ExecStart="${process.execPath}" "${core}/talpy-den-core.js"`));
  const r = run("systemd-analyze", ["--user", "--man=no", "--generators=no", "verify", path.join(units, SOCKET), path.join(units, SERVICE)]);
  assert.deepEqual([r.status, r.stdout + r.stderr], [0, ""]);
});

// ---------------------------------------------------------------- a built rpm

// The rpm's units, its desktop file, its AppStream file and /opt/talpy-den, taken out of its payload once (into a folder
// of the test's: path.join(it, file))
let unpacked: string | undefined;
function payload(rpm: string): string {
  if (unpacked) return unpacked;
  const into = path.join(temp, "payload");
  fs.rmSync(into, { recursive: true, force: true }); // (a try that failed: the next test's says why again)
  fs.mkdirSync(into);
  ok("sh", ["-c", 'cd "$1" && rpm2cpio "$2" | cpio -idm --quiet "./usr/lib/systemd/user/*" "./usr/share/applications/*" "./usr/share/metainfo/*" "./opt/talpy-den/*"',
    "sh", into, rpm]);
  return (unpacked = into);
}

// (@electron/fuses's FuseV1Options: the fuses electron-builder.yml sets)
const FUSES = { runAsNode: 0, enableNodeOptionsEnvironmentVariable: 2, enableNodeCliInspectArguments: 3, onlyLoadAppFromAsar: 5, grantFileProtocolExtraPrivileges: 7 };

// A desktop entry's [Desktop Entry] keys
function entry(text: string): Map<string, string> {
  const lines = sections(text).get("Desktop Entry") ?? [];
  return new Map(lines.map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1)]));
}

test("the rpm carries the app, the core and its units, and nothing of the widget", { skip: RPM ? false : NO_RPM }, () => {
  const rpm = RPM!;
  const files = ok("rpm", ["-qlp", rpm]).split("\n").filter(Boolean);
  const fileOf = (file: string) => read(path.join(payload(rpm), file));
  const backend = fs.readdirSync(path.join(ROOT, "package", "contents", "code")).filter((f) => f.endsWith(".py"));
  for (const file of [
    "/opt/talpy-den/talpy-den",
    "/opt/talpy-den/chrome-sandbox",
    "/opt/talpy-den/resources/app.asar",
    "/opt/talpy-den/resources/core/talpy-den-core.js",
    "/opt/talpy-den/resources/core/talpy-den-core-agents.js",
    "/opt/talpy-den/resources/core/statusline-snippet.sh",
    "/opt/talpy-den/resources/core/pets/notify-oncall.svg",
    ...backend.map((f) => `/opt/talpy-den/resources/core/code/${f}`),
    "/usr/share/applications/org.wzaielamri.talpyden.app.desktop",
    "/usr/share/icons/hicolor/256x256/apps/talpy-den.png",
    "/usr/share/icons/hicolor/128x128/apps/talpy-den.png",
    "/usr/share/icons/hicolor/64x64/apps/talpy-den.png",
    "/usr/share/icons/hicolor/48x48/apps/talpy-den.png",
    `/usr/lib/systemd/user/${SOCKET}`,
    `/usr/lib/systemd/user/${SERVICE}`,
    "/usr/share/metainfo/org.wzaielamri.talpyden.app.metainfo.xml",
  ]) {
    assert.ok(files.includes(file), `the rpm has ${file}`);
  }
  // the main process and its agents' code in the asar
  const asar = asarFiles(path.join(payload(rpm), "opt/talpy-den/resources/app.asar"));
  for (const file of ["/dist/main.js", "/dist/main-agents.js"]) assert.ok(asar.includes(file), `the asar has ${file}`);
  // its AppStream file is the app's build's
  assert.equal(fileOf("/usr/share/metainfo/org.wzaielamri.talpyden.app.metainfo.xml"), read(path.join(APP, "build", "metainfo", "org.wzaielamri.talpyden.app.metainfo.xml")));
  // its units are the app's build's, and ExecStart's paths are the rpm's own files
  assert.equal(fileOf(`/usr/lib/systemd/user/${SERVICE}`), read(path.join(BUILT, SERVICE)));
  assert.equal(fileOf(`/usr/lib/systemd/user/${SOCKET}`), read(path.join(CORE_UNITS, SOCKET)));
  for (const file of execStart(fileOf(`/usr/lib/systemd/user/${SERVICE}`))) assert.ok(files.includes(file), `ExecStart's ${file} is in the rpm`);
  // each file readable by every user (the app, its core and its units run as the user), whatever the modes were
  const entries = ok("rpm", ["-qp", "--queryformat", "[%{FILEMODES:perms} %{FILEUSERNAME}:%{FILEGROUPNAME} %{FILENAMES}\n]", rpm]).split("\n").filter(Boolean);
  assert.deepEqual(entries.filter((l) => !/^[-d]r..r..r.. root:root /.test(l)), []);
  // its folders are /opt/talpy-den and every one below it, the rpm's own (0755), so an erase leaves none; and none of
  // the system's (systemd's, hicolor's, applications)
  const below = new Set(["/opt/talpy-den"]);
  for (const f of files.filter((f) => f.startsWith("/opt/talpy-den/"))) for (let d = path.dirname(f); d !== "/opt"; d = path.dirname(d)) below.add(d);
  const folders = entries.filter((l) => l.startsWith("d"));
  assert.deepEqual(folders.map((l) => l.slice(l.indexOf(" /") + 1)).sort(), [...below].sort());
  assert.deepEqual(folders.filter((l) => !l.startsWith("drwxr-xr-x root:root /opt/talpy-den")), []);
  // only the app's own places: nothing under the widget's, GNOME Shell's or a home, and no update feed
  const own = ["/opt/talpy-den/", "/usr/share/applications/", "/usr/share/icons/hicolor/", "/usr/share/metainfo/", "/usr/lib/systemd/user/", "/usr/lib/.build-id/"];
  assert.deepEqual(files.filter((f) => !own.some((dir) => f.startsWith(dir) || `${f}/` === dir)), []);
  assert.deepEqual(files.filter((f) => /^\/(home|root)\/|\/plasma|gnome-shell|\/\.local\//.test(f)), []);
  assert.deepEqual(files.filter((f) => /\/(app-update\.yml|package-type)$/.test(f)), []);
  assert.deepEqual(files.filter((f) => f.startsWith("/usr/lib/systemd/user/")).sort(), [`/usr/lib/systemd/user/${SERVICE}`, `/usr/lib/systemd/user/${SOCKET}`]);
  // /usr/bin/talpy-den: made by its after-install script, so not in its list
  const scripts = ok("rpm", ["-qp", "--scripts", rpm]);
  const scriptlet = (name: string) => new RegExp(`^${name} scriptlet .*\\n([\\s\\S]*?)(?=^\\w+ scriptlet |$(?![\\s\\S]))`, "m").exec(scripts)?.[1] ?? "";
  assert.ok(scriptlet("postinstall").includes("ln -sf '/opt/talpy-den/talpy-den' '/usr/bin/talpy-den'"), `its after-install links /usr/bin/talpy-den:\n${scripts}`);
  // and only an erase takes it away (build/rpm-after-remove.tpl): rpm runs the old package's postuninstall with 1 on an
  // upgrade or a reinstall, after the new one's postinstall, so it stops before it removes anything
  const postuninstall = scriptlet("postuninstall").split("\n").filter((l) => l.trim() && !l.trim().startsWith("#"));
  assert.deepEqual(postuninstall.slice(0, 3), ['if [ "$1" != 0 ]; then', "    exit 0", "fi"], `its after-remove runs only on an erase:\n${scripts}`);
  assert.ok(postuninstall.includes("    update-alternatives --remove 'talpy-den' '/opt/talpy-den/talpy-den'"), "then removes the link");
  assert.ok(postuninstall.some((l) => l.includes("stop talpy-den-core.socket talpy-den-core.service")), "and stops the core in each user manager");
  // its desktop entry: VS Code's words but the sentence on its windows, an icon the rpm installs (the one the autostart
  // entry names too: firstStart.ts), and the binary first start knows as the installed app's (its EXECUTABLE, talpy-den)
  const desktop = entry(fileOf("/usr/share/applications/org.wzaielamri.talpyden.app.desktop"));
  const vscode = JSON.parse(read(path.join(ROOT, "vscode", "package.json")));
  assert.equal(desktop.get("Name"), "Talpy Den");
  assert.equal(`${desktop.get("Comment")}${VSCODE_ONLY}`, vscode.description);
  // (the windows' own class, as X11 shows it: Electron's WM_CLASS from desktopName, the desktop file's name, which
  // Chromium also gives as the Wayland app id; talpy-den is only Chromium's hidden 10 x 10 leader window's, as seen in
  // a Fedora 45 container)
  assert.equal(desktop.get("StartupWMClass"), "org.wzaielamri.talpyden.app");
  assert.equal(desktop.get("Icon"), entry(autostartEntry("/opt/talpy-den/talpy-den")).get("Icon"));
  assert.ok(files.some((f) => new RegExp(`^/usr/share/icons/hicolor/[^/]+/apps/${desktop.get("Icon")}\\.(png|svg)$`).test(f)), "its Icon is in hicolor");
  const exec = desktop.get("Exec")?.split(" ")[0] ?? "";
  assert.ok(files.includes(exec), `Exec's ${exec} is in the rpm`);
  assert.equal(path.basename(exec), EXECUTABLE, "the binary first start takes for the installed app's (firstStart.ts)");
});

test("its Electron's fuses: Node for the core; no inspector, NODE_OPTIONS or file: privileges; the app from its asar alone", { skip: RPM ? false : NO_RPM }, () => {
  const packaged = fuseWire(path.join(payload(RPM!), "opt", "talpy-den", "talpy-den"));
  // (the tests' npm Electron keeps its own: Playwright's _electron needs its inspector, smoke.test.ts)
  const stock = fuseWire(path.join(APP, "node_modules", "electron", "dist", "electron"));
  assert.equal(stock[FUSES.enableNodeCliInspectArguments], "1", "the npm Electron's inspector fuse is on");
  const fuse = (wire: string) => Object.fromEntries(Object.entries(FUSES).map(([name, i]) => [name, wire[i]]));
  assert.deepEqual(fuse(packaged), {
    runAsNode: "1", enableNodeOptionsEnvironmentVariable: "0", enableNodeCliInspectArguments: "0", onlyLoadAppFromAsar: "1", grantFileProtocolExtraPrivileges: "0",
  });
  // every other fuse as Electron has it
  const others = (wire: string) => [...wire].filter((_, i) => !Object.values(FUSES).includes(i)).join("");
  assert.equal(packaged.length, stock.length);
  assert.equal(others(packaged), others(stock));
});

test("its Electron is npm's, which was checked as it was installed: every file, byte for byte but the binary's fuses", { skip: RPM ? false : NO_RPM }, () => {
  assert.deepEqual(notNpmsElectron(path.join(payload(RPM!), "opt", "talpy-den"), path.join(APP, "node_modules", "electron", "dist"), "talpy-den"), []);
});

test("it needs python3, jq, glib2, systemd and libsecret, and the libraries Electron links", { skip: RPM ? false : NO_RPM }, () => {
  const needs = ok("rpm", ["-qp", "--requires", RPM!]).split("\n").map((l) => l.trim());
  for (const name of [...RPM_NEEDS, "gtk3", "nss", "mesa-libgbm", "alsa-lib"]) assert.ok(needs.includes(name), `it requires ${name}`);
});

// Built anywhere (the release's on Ubuntu, whose rpm 6 makes format 6 by default), it's in the format Fedora's own
// rpmbuild makes: 4 (an rpm too old to know the tag RPMFORMAT reads only that one)
test("its package format is Fedora's, 4", { skip: RPM ? false : NO_RPM }, () => {
  assert.match(builderConfig().text, /^ {4}- --rpm-rpmbuild-define\n {4}- _rpmformat 4$/m);
  const format = spawnSync("rpm", ["-qp", "--queryformat", "%{RPMFORMAT}", RPM!], { encoding: "utf8" });
  if (format.status === 0) assert.equal(format.stdout, "4");
  else assert.match(format.stderr, /unknown tag/i, format.stderr);
});

test("its version is the shared one", { skip: RPM ? false : NO_RPM }, () => {
  const version = sharedVersion();
  assert.equal(JSON.parse(read(path.join(APP, "package.json"))).version, version);
  assert.equal(ok("rpm", ["-qp", "--queryformat", "%{NAME} %{VERSION}", RPM!]), `talpy-den ${version}`);
});

// An upgrade or a reinstall while the core runs: the rpm's after-install is electron-builder's own,
// word for word, then marks the core's service for a restart in every user manager, as Fedora's
// %systemd_user_postun_with_restart does (systemd's file trigger on /usr/lib/systemd/user restarts it as the
// transaction ends), so an old core never runs the new build's Python
test("the rpm's after-install is electron-builder's, then marks the user core for restart on an upgrade", () => {
  assert.match(builderConfig().text, /^ {2}afterInstall: build\/rpm-after-install\.tpl$/m);
  const ours = read(path.join(APP, "build", "rpm-after-install.tpl"));
  const theirs = read(path.join(APP, "node_modules", "app-builder-lib", "templates", "linux", "after-install.tpl")).replace(/^#!.*\n/, "");
  const between = /^# --- electron-builder's after-install\.tpl ---\n([\s\S]*)^# --- end of electron-builder's after-install\.tpl ---\n/m.exec(ours)?.[1];
  assert.equal(between, theirs, "electron-builder's, word for word");
  assert.doesNotMatch(ours, /%/, "no % for rpmbuild to expand as a macro (a comment's too)");
  const after = ours.slice(ours.indexOf("# --- end of electron-builder's after-install.tpl ---")).split("\n").filter((l) => l.trim() && !l.startsWith("#"));
  assert.deepEqual(after, [
    'if [ "$1" -ge 2 ] && [ -x /usr/lib/systemd/systemd-update-helper ]; then',
    "    /usr/lib/systemd/systemd-update-helper mark-restart-user-units talpy-den-core.service || :",
    "fi",
  ]);
});

// The licences: Talpy Den's LICENSE, and a notice for each package bundled into the app's files (the
// pages' Preact, and any other the bundles' metafiles name) with its licence text from node_modules, in
// resources/licenses (electron-builder.yml's extraResources: dist/licenses, which every build writes)
test("the build writes Talpy Den's licence and each bundled package's, for the rpm's resources/licenses", () => {
  const text = builderConfig().text;
  assert.match(text, /^ {2}- from: dist\/licenses\n {4}to: licenses$/m, "extraResources carries them");
  assert.match(text, /^ {2}- "!dist\/licenses\/\*\*"$/m, "not in the asar too");
  const dir = path.join(APP, "dist", "licenses");
  assert.equal(read(path.join(dir, "LICENSE")), read(path.join(ROOT, "LICENSE")));
  const notices = read(path.join(dir, "THIRD-PARTY-NOTICES.txt"));
  const preact = JSON.parse(read(path.join(ROOT, "vscode", "node_modules", "preact", "package.json")));
  assert.match(notices, new RegExp(`^preact ${preact.version.replace(/\./g, "\\.")} \\(MIT\\)$`, "m"));
  assert.ok(notices.includes(read(path.join(ROOT, "vscode", "node_modules", "preact", "LICENSE")).trim()), "Preact's licence text");
  // the other coding agents' packages (in the core's and main's agents' files): the ACP SDK, zod and jsdiff, each with
  // its licence's text; and the registry's snapshot they bundle, with where it's from and when
  const core = (name: string) => path.join(ROOT, "core", "node_modules", name);
  assert.match(notices, /^@agentclientprotocol\/sdk 2\.15\.0 \(Apache-2\.0\)$/m);
  for (const [name, license] of [["zod", "MIT"], ["diff", "BSD-3-Clause"]]) {
    const version = JSON.parse(read(path.join(core(name), "package.json"))).version as string;
    assert.ok(notices.split("\n").includes(`${name} ${version} (${license})`), `${name} ${version} (${license})`);
  }
  for (const name of ["@agentclientprotocol/sdk", "zod", "diff"]) assert.ok(notices.includes(read(path.join(core(name), "LICENSE")).trim()), `${name}'s licence text`);
  const registry = JSON.parse(read(path.join(ROOT, "core", "src", "agents", "acp", "registry.json"))) as { version: string; fetchedAt: string };
  assert.ok(notices.split("\n").includes(`ACP agent registry ${registry.version}, snapshot of ${registry.fetchedAt} (Apache-2.0)`), "the registry's snapshot");
  assert.ok(notices.includes("https://cdn.agentclientprotocol.com/registry/v1/latest/registry.json"), "where it's from");
});

test("the rpm carries the licences and its after-install marks the core for restart", { skip: RPM ? false : NO_RPM }, () => {
  const rpm = RPM!;
  const files = ok("rpm", ["-qlp", rpm]).split("\n").filter(Boolean);
  for (const name of ["LICENSE", "THIRD-PARTY-NOTICES.txt"]) {
    const file = `/opt/talpy-den/resources/licenses/${name}`;
    assert.ok(files.includes(file), `the rpm has ${file}`);
    assert.equal(read(path.join(payload(rpm), file)), read(path.join(APP, "dist", "licenses", name)));
  }
  const scripts = ok("rpm", ["-qp", "--scripts", rpm]);
  // (once, ours: rpmbuild expands a %macro even in a comment, so the template names none)
  const runs = scripts.split("\n").filter((l) => l.includes("mark-restart-user-units") && !l.trim().startsWith("#"));
  assert.deepEqual(runs, ["    /usr/lib/systemd/systemd-update-helper mark-restart-user-units talpy-den-core.service || :"], scripts);
});
