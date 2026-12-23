// The deb (electron-builder.yml's deb section, `npm run deb`): the rpm's files in the rpm's places (rpm.test.ts), the
// AppArmor profile Electron's sandbox needs on Ubuntu 24.04 and later, and its maintainer scripts.
// - On the files, with no build: the scripts are electron-builder's own, word for word between their markers, with
//   what the deb adds around them; and run under bash for each thing dpkg runs them for (with stand-ins for every
//   command they call, the stand-ins' folder the whole PATH, so nothing of the system is touched), they call what
//   they should: the link and the profile on configure, the core's restart on an upgrade, nothing in the old
//   package's postrm on an upgrade or a reinstall, the link's removal on a remove, the profile's on a purge.
// - On a built deb, when TALPY_DEN_DEB names one (`npm run deb`, then
//   `TALPY_DEN_DEB=release/talpy-den_<version>_amd64.deb npm test`): what it installs and with which modes, its control
//   fields (what it needs, its version), its scripts, units, desktop file, AppArmor profile and Electron's fuses (it
//   reads it with dpkg-deb and tar). docs/development.md has the container checks of a whole install, upgrade,
//   remove and purge on Ubuntu 24.04 and 26.04.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { after, test } from "node:test";
import { APP_ID, autostartEntry, EXECUTABLE } from "../../core/src/app/firstStart";
import { asarFiles } from "./support/asar";

const APP = path.resolve(__dirname, "..", ".."); // (app/: the tests' bundle is app/out/test)
const ROOT = path.resolve(APP, "..");
const BUILT = path.join(APP, "build", "systemd");
const METAINFO = path.join(APP, "build", "metainfo");
const TEMPLATES = path.join(APP, "node_modules", "app-builder-lib", "templates", "linux");
const SOCKET = "talpy-den-core.socket";
const SERVICE = "talpy-den-core.service";
const DEB = process.env.TALPY_DEN_DEB ? path.resolve(process.env.TALPY_DEN_DEB) : undefined;
const VSCODE_ONLY = " Also in Remote-SSH windows."; // (VS Code's description ends with it; the app has no such windows)
const NO_DEB = "TALPY_DEN_DEB names no built deb (npm run deb, then TALPY_DEN_DEB=release/talpy-den_<version>_amd64.deb npm test)";

const temp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "talpy-den-app-deb-")));
after(() => fs.rmSync(temp, { recursive: true, force: true }));

const read = (file: string) => fs.readFileSync(file, "utf8");

function run(command: string, args: string[], env: NodeJS.ProcessEnv): { status: number | null; stdout: string; stderr: string; error?: Error } {
  const r = spawnSync(command, args, { encoding: "utf8", env, cwd: temp, maxBuffer: 64 * 1024 * 1024 });
  return { status: r.status, stdout: r.stdout ?? "", stderr: r.stderr ?? "", error: r.error };
}

// The tools' environment for a built deb: a made-up home, no display, no session bus
const toolEnv: NodeJS.ProcessEnv = {
  PATH: ["/usr/local/bin", "/usr/bin", "/bin", "/usr/sbin", "/sbin"].join(path.delimiter),
  HOME: path.join(temp, "home"),
  TMPDIR: temp,
  LANG: "C.UTF-8",
  DBUS_SESSION_BUS_ADDRESS: "unix:path=/nonexistent/bus",
};
fs.mkdirSync(toolEnv.HOME!);

function ok(command: string, args: string[]): string {
  const r = run(command, args, toolEnv);
  assert.equal(r.status, 0, `${command} ${args.join(" ")}: ${r.error?.message ?? r.stderr}`);
  return r.stdout;
}

// electron-builder.yml: its productName, linux's executableName, and the deb section's lines
function builderConfig(): { productName: string; executableName: string; deb: string; text: string } {
  const text = read(path.join(APP, "electron-builder.yml"));
  const productName = /^productName: *(\S+) *$/m.exec(text)?.[1];
  const linux = /^linux:\n((?: {2}.*\n|\n)*)/m.exec(text)?.[1] ?? "";
  const executableName = /^ {2}executableName: *(\S+) *$/m.exec(linux)?.[1];
  const deb = /^deb:\n((?: {2}.*\n|\n)*)/m.exec(text)?.[1] ?? "";
  assert.ok(productName && executableName, "electron-builder.yml names productName and linux.executableName");
  assert.ok(deb, "electron-builder.yml has a deb section");
  return { productName, executableName, deb, text };
}

// A template as electron-builder fills it in (FpmTarget's writeConfigFile: ${name} from its options)
function filled(template: string): string {
  const { productName, executableName } = builderConfig();
  const values: Record<string, string> = { executable: executableName, sanitizedProductName: productName };
  return template.replace(/\$\{([a-zA-Z]+)\}/g, (_, name: string) => {
    assert.ok(name in values, `the template's \${${name}} is one electron-builder fills in`);
    return values[name];
  });
}

const ours = (name: string) => read(path.join(APP, "build", name));
const theirs = (name: string) => read(path.join(TEMPLATES, name));
// the text between a template's "# --- <name> ---" marker and its "# --- end of <what> ---" marker
function between(text: string, start: string, end: string): string | undefined {
  const at = text.indexOf(`# --- ${start} ---\n`);
  const stop = text.indexOf(`# --- end of ${end} ---\n`);
  return at < 0 || stop < at ? undefined : text.slice(at + `# --- ${start} ---\n`.length, stop);
}
// a script's lines that do something (its #! line, no comments, no blank lines), outside its markers
function outside(text: string, markers: [string, string][]): string[] {
  let rest = text;
  for (const [start, end] of markers) {
    const inner = between(rest, start, end);
    assert.ok(inner !== undefined, `the markers ${start} / end of ${end}`);
    rest = rest.replace(`# --- ${start} ---\n${inner}# --- end of ${end} ---\n`, "@@electron-builder@@\n");
  }
  return rest.split("\n").filter((l) => l.startsWith("#!") || (l.trim() && !l.trim().startsWith("#")));
}

test("the deb's after-install is electron-builder's, then restarts a running core on an upgrade or a reinstall", () => {
  const { deb } = builderConfig();
  assert.match(deb, /^ {2}afterInstall: build\/deb-after-install\.tpl$/m);
  const script = ours("deb-after-install.tpl");
  assert.equal(between(script, "electron-builder's after-install.tpl", "electron-builder's after-install.tpl"),
    theirs("after-install.tpl").replace(/^#!.*\n/, ""), "electron-builder's, word for word");
  assert.deepEqual(outside(script, [["electron-builder's after-install.tpl", "electron-builder's after-install.tpl"]]), [
    "#!/bin/bash",
    "@@electron-builder@@",
    'if [ "$1" = configure ] && [ -n "$2" ] && [ -z "${DPKG_ROOT:-}" ] && [ -d /run/systemd/system ]; then',
    "    export SYSTEMD_BUS_TIMEOUT=15s",
    "    policy=0",
    "    if [ -x /usr/sbin/policy-rc.d ]; then /usr/sbin/policy-rc.d talpy-den-core.service restart >/dev/null 2>&1 || policy=$?; fi",
    "    for unit in $(systemctl list-units --no-legend --plain 'user@*.service' 2>/dev/null); do",
    "        [[ $unit =~ ^user@([0-9]+)\\.service$ ]] || continue",
    "        uid=${BASH_REMATCH[1]}",
    '        systemctl --quiet --user --machine "$uid@" daemon-reload >/dev/null 2>&1 || true',
    '        [ "$policy" = 101 ] || systemctl --quiet --user --machine "$uid@" try-restart talpy-den-core.service >/dev/null 2>&1 || true',
    "    done",
    "fi",
    "exit 0",
  ]);
  // (not deb-systemd-invoke --user restart: init-system-helpers 1.66 to 1.69 keep a unit it restarted for one user on
  // its list for the users after, so it would start the core of users whose core doesn't run)
  assert.ok(!script.split("\n").some((l) => !l.startsWith("#") && l.includes("deb-systemd-invoke")));
  // (electron-builder's part loads the profile resources/apparmor-profile is: its own template's, for the binary)
  assert.ok(theirs("after-install.tpl").includes("APPARMOR_PROFILE_SOURCE='/opt/${sanitizedProductName}/resources/apparmor-profile'"));
});

test("the deb's after-remove is electron-builder's in two parts: the link's on a remove, the profile's on a purge", () => {
  const { deb } = builderConfig();
  assert.match(deb, /^ {2}afterRemove: build\/deb-after-remove\.tpl$/m);
  const script = ours("deb-after-remove.tpl");
  const text = theirs("after-remove.tpl").replace(/^#!.*\n/, "");
  const original = text.endsWith("\n") ? text : `${text}\n`; // (its last line ends where our marker begins)
  const cut = original.indexOf("\nAPPARMOR_PROFILE_DEST=");
  assert.ok(cut > 0, "electron-builder's after-remove names the profile after the link");
  const link = between(script, "electron-builder's after-remove.tpl: its link part", "its link part");
  const profile = between(script, "electron-builder's after-remove.tpl: its profile part", "its profile part");
  assert.equal(link, original.slice(0, cut), "the link part, word for word");
  assert.equal(profile, original.slice(cut), "the profile part, word for word");
  assert.equal((link ?? "") + (profile ?? ""), original, "the two parts are the whole of it");
  assert.deepEqual(outside(script, [
    ["electron-builder's after-remove.tpl: its link part", "its link part"],
    ["electron-builder's after-remove.tpl: its profile part", "its profile part"],
  ]), [
    "#!/bin/bash",
    'if [ "$1" = remove ]; then',
    "@@electron-builder@@",
    "policy=0",
    "if [ -x /usr/sbin/policy-rc.d ]; then /usr/sbin/policy-rc.d talpy-den-core.service stop >/dev/null 2>&1 || policy=$?; fi",
    'if [ "$policy" != 101 ] && [ -z "${DPKG_ROOT:-}" ] && [ -d /run/systemd/system ]; then',
    "    export SYSTEMD_BUS_TIMEOUT=15s",
    "    for unit in $(systemctl list-units --no-legend --plain 'user@*.service' 2>/dev/null); do",
    "        [[ $unit =~ ^user@([0-9]+)\\.service$ ]] || continue",
    "        uid=${BASH_REMATCH[1]}",
    '        systemctl --quiet --user --machine "$uid@" stop talpy-den-core.socket talpy-den-core.service >/dev/null 2>&1 || true',
    '        systemctl --quiet --user --machine "$uid@" daemon-reload >/dev/null 2>&1 || true',
    "    done",
    "fi",
    "fi",
    'if [ "$1" = purge ]; then',
    "@@electron-builder@@",
    "    rm -f /var/cache/apparmor/*/'${executable}'",
    "fi",
    "exit 0",
  ]);
});

// The scripts run as dpkg runs them, each command they call a stand-in that notes its words: the stand-ins' folder is
// the whole PATH (bash's builtins aside, and /usr/bin/ischroot and /usr/sbin/policy-rc.d, which the scripts call by
// their paths, where they're there, and which only answer). systemctl's lists two running user managers.
const commands = ["update-alternatives", "rm", "readlink", "ln", "unshare", "chmod", "update-mime-database", "update-desktop-database",
  "apparmor_status", "apparmor_parser", "cp", "systemctl"];
const MANAGERS = ["user@1000.service loaded active running User Manager for UID 1000", "user@1001.service loaded active running User Manager for UID 1001"]; // check-public: ok (systemd unit names)
function maintainer(script: string, args: string[], apparmor: boolean, env: Record<string, string> = {}): { status: number | null; calls: string[]; stderr: string } {
  const dir = fs.mkdtempSync(path.join(temp, "script-"));
  const bin = path.join(dir, "bin");
  const log = path.join(dir, "calls.log");
  fs.mkdirSync(bin);
  for (const name of commands) {
    const status = name === "apparmor_status" && !apparmor ? 1 : 0;
    const says = name === "systemctl" ? `[[ " $* " == *" list-units "* ]] && printf '%s\\n' ${MANAGERS.map((m) => `'${m}'`).join(" ")}\n` : "";
    fs.writeFileSync(path.join(bin, name), `#!/bin/bash\nprintf '%s\\n' "${name} $*" >> '${log}'\n${says}exit ${status}\n`, { mode: 0o755 });
  }
  fs.writeFileSync(path.join(dir, "script"), filled(script), { mode: 0o755 });
  const r = run("/bin/bash", [path.join(dir, "script"), ...args], { PATH: bin, LANG: "C.UTF-8", ...env });
  const calls = fs.existsSync(log) ? read(log).split("\n").filter(Boolean) : [];
  return { status: r.status, calls, stderr: r.stderr };
}
const systemdRuns = fs.existsSync("/run/systemd/system");
const inChroot = fs.existsSync("/usr/bin/ischroot") && spawnSync("/usr/bin/ischroot").status === 0;
// (a policy-rc.d that answers 101, as a container image's does, forbids restarting a service now)
const restartsForbidden = fs.existsSync("/usr/sbin/policy-rc.d") && spawnSync("/usr/sbin/policy-rc.d", ["talpy-den-core.service", "restart"]).status === 101;
const stopsForbidden = fs.existsSync("/usr/sbin/policy-rc.d") && spawnSync("/usr/sbin/policy-rc.d", ["talpy-den-core.service", "stop"]).status === 101;
// (electron-builder's part always reads the link: bash expands the `readlink` in its test before it tests anything;
// where the app is installed already, the rpm's or the deb's link is there, and the readlink stand-in's empty answer
// makes it remove that link before it registers its own)
const linked = (() => { try { return fs.lstatSync("/usr/bin/talpy-den").isSymbolicLink() && fs.existsSync("/usr/bin/talpy-den"); } catch { return false; } })();
const LINK = ["readlink /usr/bin/talpy-den", ...(linked ? ["rm -f /usr/bin/talpy-den"] : []),
  "update-alternatives --install /usr/bin/talpy-den talpy-den /opt/talpy-den/talpy-den 100"];

test("the postinst: the link, chrome-sandbox not setuid, the profile only where AppArmor is on, the core's restart only on an upgrade", () => {
  const script = ours("deb-after-install.tpl");
  // a first install, AppArmor off (or not there): no profile, no restart
  const first = maintainer(script, ["configure", ""], false);
  assert.equal(first.status, 0, first.stderr);
  assert.deepEqual(first.calls, [
    ...LINK, "unshare --user true", "chmod 0755 /opt/talpy-den/chrome-sandbox", "update-mime-database /usr/share/mime",
    "update-desktop-database /usr/share/applications", "apparmor_status --enabled",
  ]);
  // an upgrade, AppArmor on: the profile checked, copied and loaded, then in each running user manager the units read
  // again and the core restarted where it runs (try-restart), unless a policy-rc.d forbids it
  const upgrade = maintainer(script, ["configure", "1.24.2"], true);
  assert.equal(upgrade.status, 0, upgrade.stderr);
  assert.deepEqual(upgrade.calls, [
    ...first.calls,
    "apparmor_parser --skip-kernel-load --debug /opt/talpy-den/resources/apparmor-profile",
    "cp -f /opt/talpy-den/resources/apparmor-profile /etc/apparmor.d/talpy-den",
    ...(inChroot ? [] : ["apparmor_parser --replace --write-cache --skip-read-cache /etc/apparmor.d/talpy-den"]),
    ...(systemdRuns ? [
      "systemctl list-units --no-legend --plain user@*.service",
      ...["1000", "1001"].flatMap((uid) => [
        `systemctl --quiet --user --machine ${uid}@ daemon-reload`,
        ...(restartsForbidden ? [] : [`systemctl --quiet --user --machine ${uid}@ try-restart talpy-den-core.service`]),
      ]),
    ] : []),
  ]);
  assert.ok(!first.calls.some((c) => c.startsWith("systemctl")), "a first install restarts nothing");
  // dpkg installing into another root (DPKG_ROOT), and undoing an upgrade (the old package's postinst abort-upgrade):
  // electron-builder's part alone, no user manager touched, wherever the test runs
  const notHere = upgrade.calls.filter((c) => !c.startsWith("systemctl"));
  for (const [args, env] of [[["configure", "1.24.2"], { DPKG_ROOT: "/elsewhere" }], [["abort-upgrade", "1.24.3"], {}]] as const) {
    const r = maintainer(script, [...args], true, env);
    assert.deepEqual([r.status, r.calls], [0, notHere], `postinst ${args.join(" ")} ${JSON.stringify(env)}`);
  }
});

test("the postrm: nothing on an upgrade or a reinstall, the link and the core on a remove, the profile on a purge", () => {
  const script = ours("deb-after-remove.tpl");
  for (const action of [["upgrade", "1.24.3"], ["failed-upgrade", "1.24.3"], ["abort-install"], ["abort-upgrade", "1.24.2"], ["disappear", "other", "1.0"]]) {
    const r = maintainer(script, action, true);
    assert.deepEqual([r.status, r.calls], [0, []], `postrm ${action.join(" ")} does nothing`);
  }
  // a remove: the link, then in each running user manager the core stopped and the units read again (its files are
  // gone: not-found units go), unless a policy-rc.d forbids it; into another root (DPKG_ROOT), the link alone
  const remove = maintainer(script, ["remove"], true);
  const link = "update-alternatives --remove talpy-den /opt/talpy-den/talpy-den";
  assert.deepEqual([remove.status, remove.calls], [0, [link, ...(systemdRuns && !stopsForbidden ? [
    "systemctl list-units --no-legend --plain user@*.service",
    ...["1000", "1001"].flatMap((uid) => [
      `systemctl --quiet --user --machine ${uid}@ stop talpy-den-core.socket talpy-den-core.service`,
      `systemctl --quiet --user --machine ${uid}@ daemon-reload`,
    ]),
  ] : [])]]);
  const elsewhere = maintainer(script, ["remove"], true, { DPKG_ROOT: "/elsewhere" });
  assert.deepEqual([elsewhere.status, elsewhere.calls], [0, [link]]);
  const purge = maintainer(script, ["purge"], true);
  assert.equal(purge.status, 0, purge.stderr);
  // (the profile's unload and removal run only where it was put: on this machine, only if the deb is installed here)
  const profile = fs.existsSync("/etc/apparmor.d/talpy-den")
    ? ["apparmor_status --enabled", ...(inChroot ? [] : ["apparmor_parser --remove /etc/apparmor.d/talpy-den"]), "rm -f /etc/apparmor.d/talpy-den"]
    : [];
  assert.deepEqual(purge.calls.slice(0, -1), profile);
  assert.match(purge.calls.at(-1) ?? "", /^rm -f \/var\/cache\/apparmor\/(\*|[^ ]+)\/talpy-den( |$)/, "then its compiled copy in AppArmor's cache");
  assert.ok(!purge.calls.some((c) => c.startsWith("update-alternatives")), "the link went with the remove");
});

test("the deb needs python3, jq, gdbus, systemd, secret-tool and the libraries Electron links; one list for Ubuntu 24.04 and later", () => {
  const { deb } = builderConfig();
  const depends = /^ {2}depends:\n((?: {4}- .*\n)+)/m.exec(deb)?.[1].split("\n").filter(Boolean).map((l) => l.replace(/^ {4}- /, "").replace(/^"(.*)"$/, "$1")) ?? [];
  // (libsecret-tools: secret-tool, which keeps your model servers' keys in the desktop keyring)
  for (const name of ["python3", "jq", "libglib2.0-bin", "systemd", "libsecret-tools", "libgbm1", "libgtk-3-0", "libnss3", "xdg-utils"]) {
    assert.ok(depends.includes(name), `it depends on ${name}`);
  }
  // ALSA's own library first: liboss4-salsa-asound2 provides libasound2 too, without the symbols Electron needs, and
  // apt took it on a bare Ubuntu 24.04 (the core then dies: "undefined symbol: snd_device_name_get_hint")
  assert.ok(depends.includes("libasound2t64 | libasound2"), "libasound2t64 | libasound2");
  // (the others by their names without t64, which Ubuntu 24.04's t64 libraries provide: one deb for 24.04 and later)
  assert.deepEqual(depends.filter((d) => /t64$/.test(d)), []);
  assert.match(deb, /^ {2}synopsis: \S/m, "a short description");
  assert.match(deb, /^ {2}packageCategory: utils$/m, "a Section");
  // no Recommends: electron-builder's default, libappindicator3-1, isn't in Ubuntu 24.04 or later, and Electron's tray
  // speaks StatusNotifierItem over D-Bus itself
  assert.match(deb, /^ {2}recommends: \[\]$/m, "recommends: []");
  // the copyright file Debian's policy asks for (esbuild.mjs writes it from LICENSE, 0644)
  assert.match(deb, /^ {4}- build\/doc\/copyright=\/usr\/share\/doc\/talpy-den\/copyright$/m);
  // the AppStream file, in the deb and the rpm alike
  const appstream = /^ {4}- build\/metainfo\/org\.wzaielamri\.talpyden\.app\.metainfo\.xml=\/usr\/share\/metainfo\/org\.wzaielamri\.talpyden\.app\.metainfo\.xml$/gm;
  assert.equal(read(path.join(APP, "electron-builder.yml")).match(appstream)?.length, 2, "in the rpm's and the deb's fpm mappings");
});

// The AppStream file (GNOME Software, Discover), as every build writes it (esbuild.mjs, from build/metainfo.xml and
// CHANGELOG.md): the desktop file's id, the latest releases newest first with their notes, each release's page; and
// valid, pedantic notes too, where this system has appstreamcli (CI's deb job installs it)
const appstreamcli = ["/usr/bin/appstreamcli"].find((p) => fs.existsSync(p));
test("its AppStream file: the desktop file's id, CHANGELOG.md's releases, valid", () => {
  const file = path.join(METAINFO, "org.wzaielamri.talpyden.app.metainfo.xml");
  const xml = read(file);
  const desktop = JSON.parse(read(path.join(APP, "package.json"))).desktopName as string;
  assert.equal(/<id>([^<]*)<\/id>/.exec(xml)?.[1], desktop.replace(/\.desktop$/, ""));
  assert.equal(/<launchable type="desktop-id">([^<]*)<\/launchable>/.exec(xml)?.[1], desktop);
  assert.doesNotMatch(xml, /@[A-Z]+@/, "every placeholder filled in");
  const released = [...read(path.join(ROOT, "CHANGELOG.md")).matchAll(/^## (\d+\.\d+\.\d+) \((\d{4}-\d{2}-\d{2})\)$/gm)].slice(0, 10);
  assert.deepEqual([...xml.matchAll(/<release version="([^"]*)" date="([^"]*)">/g)].map((m) => [m[1], m[2]]), released.map((m) => [m[1], m[2]]));
  assert.ok(xml.includes(`<url type="details">https://github.com/wzaielamri/talpy-den/releases/tag/v${released[0][1]}</url>`));
  // (the latest release's Highlights, as plain text: no Markdown left)
  const notes = /<release version="[^"]*" date="[^"]*">\s*<description>([\s\S]*?)<\/description>/.exec(xml)?.[1] ?? "";
  assert.match(notes, /<li>[^<]+<\/li>/);
  assert.doesNotMatch(notes, /\*|`|\]\(/);
  if (appstreamcli) {
    const r = run(appstreamcli, ["validate", "--pedantic", "--no-net", file], toolEnv);
    assert.equal(r.status, 0, r.stdout + r.stderr);
    assert.doesNotMatch(r.stdout, /^[EWIP]: /m, r.stdout);
  }
});

// ---------------------------------------------------------------- a built deb

// Its files taken out once into a folder of the test's (path.join(it, file)), and its control files into another
let unpacked: string | undefined;
function payload(deb: string): string {
  if (unpacked) return unpacked;
  const into = path.join(temp, "payload");
  fs.mkdirSync(into);
  ok("sh", ["-c", 'dpkg-deb --fsys-tarfile "$2" | tar -x -C "$1" ./opt/talpy-den/talpy-den ./opt/talpy-den/resources/app.asar ./opt/talpy-den/resources/apparmor-profile ./usr/lib/systemd/user ./usr/share/applications' +
    ' ./usr/share/metainfo',
    "sh", into, deb]);
  return (unpacked = into);
}
let controls: string | undefined;
function control(deb: string): string {
  if (controls) return controls;
  const into = path.join(temp, "control");
  ok("dpkg-deb", ["-e", deb, into]);
  return (controls = into);
}

// (rpm.test.ts's: an Electron binary's fuse wire, and the fuses electron-builder.yml sets)
const SENTINEL = "dL7pKGdnNz796PbbjQWNKmHXBZaB9tsX";
function fuseWire(binary: string): string {
  const data = fs.readFileSync(binary);
  const at = data.indexOf(SENTINEL);
  assert.ok(at >= 0 && data.indexOf(SENTINEL, at + 1) < 0, `${binary} has one fuse wire`);
  const wire = at + SENTINEL.length;
  assert.equal(data[wire], 1, "fuse wire version 1");
  return data.subarray(wire + 2, wire + 2 + data[wire + 1]).toString("latin1");
}
const FUSES = { runAsNode: 0, enableNodeOptionsEnvironmentVariable: 2, enableNodeCliInspectArguments: 3, onlyLoadAppFromAsar: 5, grantFileProtocolExtraPrivileges: 7 };

function entry(text: string): Map<string, string> {
  const lines = text.split("\n").map((l) => l.trim()).filter((l) => l && !l.startsWith("#") && !l.startsWith("["));
  return new Map(lines.map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1)]));
}

test("the deb carries the app, the core, its units and the AppArmor profile, in the rpm's places, readable by all", { skip: DEB ? false : NO_DEB }, () => {
  const deb = DEB!;
  // dpkg-deb -c: "<mode> <owner>/<group> <size> <date> <time> ./<path>"
  const entries = ok("dpkg-deb", ["-c", deb]).split("\n").filter(Boolean).map((l) => {
    const [mode, owner] = l.split(/\s+/);
    return { mode, owner, file: l.slice(l.indexOf(" ./") + 2).replace(/\/$/, "").replace(/ -> .*$/, "") || "/" };
  });
  const files = entries.map((e) => e.file);
  const backend = fs.readdirSync(path.join(ROOT, "package", "contents", "code")).filter((f) => f.endsWith(".py"));
  for (const file of [
    "/opt/talpy-den/talpy-den",
    "/opt/talpy-den/chrome-sandbox",
    "/opt/talpy-den/resources/app.asar",
    "/opt/talpy-den/resources/apparmor-profile",
    "/opt/talpy-den/resources/core/talpy-den-core.js",
    "/opt/talpy-den/resources/core/talpy-den-core-agents.js",
    "/opt/talpy-den/resources/core/statusline-snippet.sh",
    "/opt/talpy-den/resources/core/pets/notify-oncall.svg",
    "/opt/talpy-den/resources/licenses/LICENSE",
    "/opt/talpy-den/resources/licenses/THIRD-PARTY-NOTICES.txt",
    ...backend.map((f) => `/opt/talpy-den/resources/core/code/${f}`),
    "/usr/share/applications/org.wzaielamri.talpyden.app.desktop",
    "/usr/share/icons/hicolor/256x256/apps/talpy-den.png",
    "/usr/share/icons/hicolor/128x128/apps/talpy-den.png",
    "/usr/share/icons/hicolor/64x64/apps/talpy-den.png",
    "/usr/share/icons/hicolor/48x48/apps/talpy-den.png",
    `/usr/lib/systemd/user/${SOCKET}`,
    `/usr/lib/systemd/user/${SERVICE}`,
    "/usr/share/doc/talpy-den/copyright",
    "/usr/share/metainfo/org.wzaielamri.talpyden.app.metainfo.xml",
  ]) {
    assert.ok(files.includes(file), `the deb has ${file}`);
  }
  assert.equal(read(path.join(payload(deb), "usr/share/metainfo/org.wzaielamri.talpyden.app.metainfo.xml")), read(path.join(METAINFO, "org.wzaielamri.talpyden.app.metainfo.xml")), "its AppStream file is the build's");
  // the main process and its agents' code in the asar
  const asar = asarFiles(path.join(payload(deb), "opt/talpy-den/resources/app.asar"));
  for (const file of ["/dist/main.js", "/dist/main-agents.js"]) assert.ok(asar.includes(file), `the asar has ${file}`);
  // root's, and readable by every user (the app, its core and its units run as the user), whatever the checkout's modes
  assert.deepEqual(entries.filter((e) => e.owner !== "0/0" || !/^[-d]r..r..r..$/.test(e.mode)).map((e) => `${e.mode} ${e.owner} ${e.file}`), []);
  // and writable by root alone: a checkout made with umask 002 must not give the group or everyone a root-run file
  assert.deepEqual(entries.filter((e) => e.mode[5] === "w" || e.mode[8] === "w").map((e) => `${e.mode} ${e.file}`), []);
  // chrome-sandbox isn't setuid in the package: the postinst makes it so only where user namespaces don't work
  assert.equal(entries.find((e) => e.file === "/opt/talpy-den/chrome-sandbox")?.mode, "-rwxr-xr-x");
  // only the app's own places (and their parent folders), nothing under the widget's, GNOME Shell's or a home; no
  // update feed. (/usr/share/doc/talpy-den: fpm's changelog.gz)
  const own = ["/opt/talpy-den", "/usr/share/applications/", "/usr/share/icons/hicolor/", "/usr/share/metainfo/", "/usr/lib/systemd/user/", "/usr/share/doc/talpy-den"];
  const parents = new Set(own.flatMap((dir) => { const out: string[] = []; for (let d = path.dirname(dir.replace(/\/$/, "")); d !== "/"; d = path.dirname(d)) out.push(d); return out; }));
  const strays = files.filter((f) => f !== "/" && !parents.has(f) && !own.some((dir) => f === dir.replace(/\/$/, "") || f.startsWith(dir.endsWith("/") ? dir : `${dir}/`)));
  assert.deepEqual(strays, []);
  assert.deepEqual(files.filter((f) => /^\/(home|root|etc)\/|\/plasma|gnome-shell|\/\.local\//.test(f)), []);
  assert.deepEqual(files.filter((f) => /\/(app-update\.yml|package-type)$/.test(f)), []);
  assert.deepEqual(files.filter((f) => f.startsWith("/usr/lib/systemd/user/") && f !== "/usr/lib/systemd/user").sort(), [`/usr/lib/systemd/user/${SERVICE}`, `/usr/lib/systemd/user/${SOCKET}`]);
  // its units are the app's build's, and ExecStart's paths are the deb's own files
  assert.equal(read(path.join(payload(deb), "usr/lib/systemd/user", SERVICE)), read(path.join(BUILT, SERVICE)));
  assert.equal(read(path.join(payload(deb), "usr/lib/systemd/user", SOCKET)), read(path.join(BUILT, SOCKET)));
  const exec = /^ExecStart=(.*)$/m.exec(read(path.join(BUILT, SERVICE)))?.[1].match(/"([^"]*)"/g)?.map((w) => w.slice(1, -1)) ?? [];
  assert.equal(exec.length, 2);
  for (const file of exec) assert.ok(files.includes(file), `ExecStart's ${file} is in the deb`);
});

test("its desktop entry and its AppArmor profile", { skip: DEB ? false : NO_DEB }, () => {
  const desktop = entry(read(path.join(payload(DEB!), "usr/share/applications", `${APP_ID}.desktop`)));
  const vscode = JSON.parse(read(path.join(ROOT, "vscode", "package.json")));
  assert.equal(desktop.get("Name"), "Talpy Den");
  assert.equal(`${desktop.get("Comment")}${VSCODE_ONLY}`, vscode.description);
  assert.equal(desktop.get("StartupWMClass"), APP_ID);
  assert.equal(desktop.get("Icon"), entry(autostartEntry("/opt/talpy-den/talpy-den")).get("Icon"));
  assert.equal(path.basename(desktop.get("Exec")?.split(" ")[0] ?? ""), EXECUTABLE);
  // the app starts with Electron's sandbox (main.ts: app.enableSandbox()): never --no-sandbox, the profile lets it work
  assert.doesNotMatch(desktop.get("Exec") ?? "", /--no-sandbox/);
  // the profile: electron-builder's template for this binary, user namespaces allowed and nothing else confined
  const profile = read(path.join(payload(DEB!), "opt/talpy-den/resources/apparmor-profile"));
  assert.equal(profile, filled(theirs("apparmor-profile.tpl")));
  assert.match(profile, /^abi <abi\/4\.0>,$/m);
  assert.match(profile, /^profile "talpy-den" "\/opt\/talpy-den\/talpy-den" flags=\(unconfined\) \{$/m);
  assert.match(profile, /^ {2}userns,$/m);
});

const parser = ["/usr/sbin/apparmor_parser", "/sbin/apparmor_parser"].find((p) => fs.existsSync(p));
test("its AppArmor profile passes this system's apparmor_parser (a dry run, nothing loaded)", { skip: !DEB ? NO_DEB : parser ? false : "no apparmor_parser here" }, () => {
  const r = run(parser!, ["--skip-kernel-load", "--skip-cache", "--debug", path.join(payload(DEB!), "opt/talpy-den/resources/apparmor-profile")], toolEnv);
  assert.equal(r.status, 0, r.stderr);
});

test("its control fields: its name and the shared version, what it needs, and its scripts as built", { skip: DEB ? false : NO_DEB }, () => {
  const field = (name: string) => ok("dpkg-deb", ["-f", DEB!, name]).trim();
  const version = JSON.parse(read(path.join(ROOT, "package", "metadata.json"))).KPlugin.Version as string;
  assert.equal(JSON.parse(read(path.join(APP, "package.json"))).version, version);
  assert.deepEqual([field("Package"), field("Version"), field("Architecture"), field("Section")], ["talpy-den", version, "amd64", "utils"]);
  const depends = field("Depends").split(",").map((d) => d.trim());
  for (const name of ["python3", "libglib2.0-bin", "systemd", "libsecret-tools", "libasound2t64 | libasound2", "libgbm1"]) assert.ok(depends.includes(name), `Depends: ${name}`);
  assert.ok(field("Description").split("\n")[0].trim(), "a short description");
  assert.equal(field("Recommends"), "", "no Recommends");
  // its copyright file: Debian's machine-readable format, the MIT licence of LICENSE
  const copyright = ok("sh", ["-c", 'dpkg-deb --fsys-tarfile "$1" | tar -xO ./usr/share/doc/talpy-den/copyright', "sh", DEB!]);
  assert.match(copyright, /^Format: https:\/\/www\.debian\.org\/doc\/packaging-manuals\/copyright-format\/1\.0\/$/m);
  assert.match(copyright, /^Files: \*$/m);
  assert.match(copyright, /^License: MIT$/m);
  assert.equal(copyright, read(path.join(APP, "build", "doc", "copyright")));
  assert.equal(path.basename(DEB!), `talpy-den_${version}_amd64.deb`);
  // its postinst and postrm are the templates as electron-builder fills them in, nothing else of the deb's own
  const dir = control(DEB!);
  assert.equal(read(path.join(dir, "postinst")), filled(ours("deb-after-install.tpl")));
  assert.equal(read(path.join(dir, "postrm")), filled(ours("deb-after-remove.tpl")));
  assert.deepEqual(fs.readdirSync(dir).sort(), ["control", "md5sums", "postinst", "postrm"]);
});

test("its Electron's fuses are the rpm's: Node for the core; no inspector, NODE_OPTIONS or file: privileges; the app from its asar alone", { skip: DEB ? false : NO_DEB }, () => {
  const packaged = fuseWire(path.join(payload(DEB!), "opt", "talpy-den", "talpy-den"));
  const stock = fuseWire(path.join(APP, "node_modules", "electron", "dist", "electron"));
  const fuse = (wire: string) => Object.fromEntries(Object.entries(FUSES).map(([name, i]) => [name, wire[i]]));
  assert.deepEqual(fuse(packaged), {
    runAsNode: "1", enableNodeOptionsEnvironmentVariable: "0", enableNodeCliInspectArguments: "0", onlyLoadAppFromAsar: "1", grantFileProtocolExtraPrivileges: "0",
  });
  const others = (wire: string) => [...wire].filter((_, i) => !Object.values(FUSES).includes(i)).join("");
  assert.equal(others(packaged), others(stock));
});
