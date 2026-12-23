"""install.sh in a made-up home: stand-ins for kpackagetool6, gdbus and
GNOME's tools only note how they were called, so nothing is installed for
real."""
import claude_guard  # noqa: F401  (first: no test runs the real claude)
import json
import os
import shutil
import stat
import subprocess
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
STUB = "#!/bin/sh\necho \"$(basename \"$0\") $*\" >> \"$STUB_LOG\"\n"


def unit_words(text):
    """The words of a unit's command line as systemd reads them: "…" quoted, \\ and \" escaped, %% and $$
    doubled."""
    words, word, i, quoted = [], None, 0, False
    while i < len(text):
        c = text[i]
        if quoted:
            if c == "\\":
                word += text[i + 1]
                i += 2
                continue
            if c == '"':
                quoted = False
                words.append(word)
                word = None
            else:
                word += c
        elif c == '"':
            quoted, word = True, ""
        elif not c.isspace():
            raise AssertionError("an unquoted word in %r" % text)
        i += 1
    if quoted:
        raise AssertionError("an unclosed quote in %r" % text)
    return [w.replace("%%", "%").replace("$$", "$") for w in words]


class InstallTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.home = Path(tmp.name) / "home"
        self.bin = Path(tmp.name) / "bin"
        self.log = Path(tmp.name) / "stubs.log"
        self.system_units = Path(tmp.name) / "system-units"
        self.home.mkdir()
        self.bin.mkdir()
        for name in ("kpackagetool6", "gdbus", "gnome-extensions", "gsettings"):
            self.stub(name, STUB)

    def stub(self, name, text):
        (self.bin / name).write_text(text)
        (self.bin / name).chmod(0o755)

    def install(self, *args, env=None, root=ROOT):
        # (TALPY_DEN_SYSTEM_UNITS: a folder of the test's, empty unless a test puts the app's unit there: never the
        # system's /usr/lib/systemd/user, where an installed app's core would change what install.sh does)
        env = {"HOME": str(self.home), "PATH": f"{self.bin}:{os.environ['PATH']}", "STUB_LOG": str(self.log),
               "XDG_CURRENT_DESKTOP": "KDE", "TALPY_DEN_SYSTEM_UNITS": str(self.system_units), **(env or {})}
        return subprocess.run(["bash", str(root / "install.sh"), "--yes", *args], capture_output=True, text=True,
                               env=env, stdin=subprocess.DEVNULL)

    def statusline(self, command, text):
        script = self.home / ".claude/statusline.sh"
        script.parent.mkdir(parents=True, exist_ok=True)
        script.write_text(text)
        script.chmod(0o750)
        (self.home / ".claude/settings.json").write_text('{"statusLine": {"type": "command", "command": "%s"}}' % command)
        return script

    def test_no_status_line_says_how_to_add_it(self):
        out = self.install()
        self.assertEqual(out.returncode, 0, out.stderr)
        self.assertIn("No Claude profile runs a status-line script", out.stdout)
        self.assertNotIn("not found:", out.stdout)

    def test_it_says_whose_chats_it_shows_and_asks_where_claude_code_isnt(self):
        env = {"HOME": str(self.home), "PATH": f"{self.bin}:{os.environ['PATH']}", "STUB_LOG": str(self.log),
               "XDG_CURRENT_DESKTOP": "KDE", "TALPY_DEN_SYSTEM_UNITS": str(self.system_units)}
        asked = subprocess.run(["bash", str(ROOT / "install.sh")], capture_output=True, text=True, env=env, stdin=subprocess.DEVNULL)
        self.assertEqual((asked.returncode, self.log.exists()), (0, False), asked.stderr)  # (nobody to say yes: nothing done)
        self.assertIn("The Plasma widget shows Claude Code's chats only", asked.stdout)
        self.assertIn("No Claude Code folder found here", asked.stdout)
        (self.home / ".claude").mkdir()
        self.assertNotIn("No Claude Code folder", self.install().stdout)

    def test_home_variable_and_no_last_newline(self):
        script = self.statusline("bash $HOME/.claude/statusline.sh", "#!/bin/bash\ninput=\"$(cat)\"")
        out = self.install()
        self.assertEqual(out.returncode, 0, out.stderr)
        text = script.read_text()
        self.assertTrue(text.startswith("#!/bin/bash\ninput=\"$(cat)\"\n# >>> talpy-den >>>\n"), text)
        self.assertEqual(stat.S_IMODE(script.stat().st_mode), 0o750)  # its mode kept
        self.assertEqual(len(list(script.parent.glob("statusline.sh.bak.*"))), 1)
        self.assertIn("already up to date", self.install().stdout)
        ran = subprocess.run(["bash", str(script)], input='{"session_id": "s1"}', capture_output=True, text=True,
                             env={**os.environ, "HOME": str(self.home)})
        self.assertEqual(ran.returncode, 0, ran.stderr)

    def test_a_script_without_the_sh_suffix(self):
        script = self.statusline("~/.claude/statusline.sh", "")
        script.rename(self.home / ".claude/statusline")
        (self.home / ".claude/statusline").write_text("#!/bin/sh\ninput=$(cat)\necho ok\n")
        (self.home / ".claude/settings.json").write_text('{"statusLine": {"command": "~/.claude/statusline"}}')
        self.install()
        self.assertIn("# >>> talpy-den >>>", (self.home / ".claude/statusline").read_text())

    def test_the_script_vs_codes_wrapper_runs_is_left_alone(self):
        wrapped = self.home / ".claude/statusline"
        wrapped.parent.mkdir(parents=True)
        wrapped.write_text("#!/bin/bash\ninput=$(cat)\necho ok\n")
        wrapper = self.home / ".local/share/talpy-den/statusline.sh"
        wrapper.parent.mkdir(parents=True)
        wrapper.write_text("#!/usr/bin/env bash\ninput=$(cat)\n# >>> talpy-den >>>\n# <<< talpy-den <<<\n")
        (self.home / ".claude/settings.json").write_text(json.dumps(
            {"statusLine": {"command": "%s '~/.claude/statusline'" % wrapper}}))
        self.install()
        self.assertEqual(wrapper.read_text().count("# >>> talpy-den >>>"), 1)
        self.assertNotIn("talpy-den", wrapped.read_text())

    def test_a_line_that_goes_on_isnt_the_place(self):
        script = self.statusline("~/.claude/statusline.sh", "#!/bin/sh\ninput=$(cat) && echo \"$input\"\n")
        out = self.install()
        self.assertIn("no 'input=$(cat)' line found", out.stderr)
        self.assertNotIn("talpy-den", script.read_text())

    def test_an_upgrade_replaces_the_snippet_and_hook_of_the_first_name(self):
        old = ("#!/bin/sh\ninput=$(cat)\n# >>> claude-widget >>>\n: old snippet\n# <<< claude-widget <<<\n")
        script = self.statusline("~/.claude/statusline.sh", old)
        hook = "python3 -I %s/.local/share/claude-widget/permission-hook.py" % self.home
        settings = json.loads((self.home / ".claude/settings.json").read_text())
        settings["hooks"] = {"PermissionRequest": [{"matcher": "*", "hooks": [{"type": "command", "command": hook}]}]}
        (self.home / ".claude/settings.json").write_text(json.dumps(settings))
        out = self.install()
        self.assertEqual(out.returncode, 0, out.stderr)
        text = script.read_text()
        self.assertNotIn("claude-widget", text)
        self.assertEqual(text.count("# >>> talpy-den >>>"), 1)
        settings = (self.home / ".claude/settings.json").read_text()
        self.assertNotIn("claude-widget", settings)
        self.assertEqual(settings.count("permission-hook.py"), 2)  # (one command: its check, then python3)
        self.assertIn(".local/share/talpy-den/permission-hook.py", settings)
        out = self.install("--uninstall")
        self.assertNotIn(">>>", script.read_text())

    def test_the_old_vs_code_extension_is_named_until_vs_code_uninstalled_it(self):
        extensions = self.home / ".vscode/extensions"
        (extensions / "wzaielamri.claude-status-1.15.2").mkdir(parents=True)
        hint = "The VS Code extension is now Talpy Den too"
        self.assertIn(hint, self.install().stdout)
        # (VS Code keeps an uninstalled one's folder until it starts again)
        (extensions / ".obsolete").write_text('{"wzaielamri.claude-status-1.15.2":true}')
        self.assertNotIn(hint, self.install().stdout)

    def test_uninstall_keeps_the_snippet_another_front_end_uses(self):
        script = self.statusline("~/.claude/statusline.sh", "#!/bin/sh\ninput=$(cat)\n")
        self.install()
        (self.home / ".vscode/extensions/wzaielamri.talpy-den-1.10.0").mkdir(parents=True)
        out = self.install("--uninstall")
        self.assertIn("Kept the status-line snippet: the VS Code extension still uses it.", out.stdout)
        self.assertIn("talpy-den", script.read_text())

    # Talpy Den's app (its package's core unit runs its Electron as Node: app_core) reads what the snippet saves and
    # answers what the hooks hand on, as set up by its first start: uninstalling the widget keeps them all
    def test_uninstall_keeps_the_snippet_and_hooks_the_app_uses(self):
        script = self.statusline("~/.claude/statusline.sh", "#!/bin/sh\ninput=$(cat)\n")
        self.install()  # (the snippet and, on Plasma, the permission and live hooks)
        self.system_units.mkdir()
        (self.system_units / "talpy-den-core.service").write_text("[Service]\nEnvironment=ELECTRON_RUN_AS_NODE=1\n")
        out = self.install("--uninstall")
        self.assertEqual(out.returncode, 0, out.stderr)
        self.assertIn("Kept the status-line snippet: Talpy Den's app still uses it.", out.stdout)
        self.assertIn("talpy-den", script.read_text())
        settings = (self.home / ".claude/settings.json").read_text()
        self.assertIn("permission-hook.py", settings)
        self.assertTrue((self.home / ".local/share/talpy-den/permission-hook.py").is_file())
        # (a unit there that isn't the app's: not a user of them)
        script = self.statusline("~/.claude/statusline.sh", "#!/bin/sh\ninput=$(cat)\n")
        self.install()
        (self.system_units / "talpy-den-core.service").write_text("[Service]\nExecStart=/usr/bin/node /x/talpy-den-core.js\n")
        out = self.install("--uninstall")
        self.assertNotIn("Kept the status-line snippet", out.stdout)
        self.assertNotIn("talpy-den", script.read_text())

    def test_the_permission_hook_with_plasma(self):
        self.statusline("~/.claude/statusline.sh", "#!/bin/sh\ninput=$(cat)\n")
        out = self.install()
        self.assertIn("Permission prompts can be answered from Talpy Den", out.stdout)
        settings = (self.home / ".claude/settings.json").read_text()
        self.assertIn(".local/share/talpy-den/permission-hook.py", settings)
        self.assertTrue((self.home / ".local/share/talpy-den/permission-hook.py").is_file())
        self.assertIn("the hook is up to date", self.install().stdout)  # (an upgrade keeps it, brought up to date)
        out = self.install("--uninstall")
        self.assertNotIn("permission-hook", (self.home / ".claude/settings.json").read_text())
        self.assertFalse((self.home / ".local/share/talpy-den/permission-hook.py").exists())

    @unittest.skipUnless(shutil.which("kwriteconfig6") and shutil.which("kreadconfig6"), "needs KDE's kwriteconfig6")
    def test_the_chat_panes_icon(self):
        rules = self.home / ".config/kwinrulesrc"
        rules.parent.mkdir(parents=True)
        mine = "[General]\ncount=1\nrules=mine\n\n[mine]\nDescription=my rule\n"
        rules.write_text(mine)
        out = self.install()
        self.assertIn("The chat pane shows Talpy in the taskbar", out.stdout)
        text = rules.read_text()
        self.assertIn("count=2\nrules=mine,talpy-den-chat-pane\n", text)
        self.assertIn("[talpy-den-chat-pane]\n", text)
        self.assertIn("title=— Talpy Chat\n", text)
        # (the rule matches the pane's title: the two can't drift apart)
        self.assertIn('"%1 — Talpy Chat"', (ROOT / "package/contents/ui/ChatPane.qml").read_text())
        self.assertIn("desktopfile=org.wzaielamri.talpyden.chat\ndesktopfilerule=2\n", text)
        self.assertIn("[mine]\nDescription=my rule\n", text)
        desktop = self.home / ".local/share/applications/org.wzaielamri.talpyden.chat.desktop"
        self.assertIn(f"Icon={self.home}/.local/share/plasma/plasmoids/org.wzaielamri.talpyden/contents/icons/talpy-chat.svg\n",
                      desktop.read_text())
        self.assertTrue((ROOT / "package/contents/icons/talpy-chat.svg").is_file())   # (Talpy Chat's icon: Talpa with a speech bubble)
        self.assertIn("org.kde.KWin.reconfigure", self.log.read_text())
        out = self.install()  # (an upgrade: the same rule, once)
        self.assertNotIn("The chat pane shows Talpy", out.stdout)
        self.assertIn("count=2\nrules=mine,talpy-den-chat-pane\n", rules.read_text())
        self.install("--uninstall")
        self.assertEqual(rules.read_text(), mine)
        self.assertFalse(desktop.exists())

    def test_widgets_of_the_first_name_stay_where_they_are_with_their_settings(self):
        rc = self.home / ".config/plasma-org.kde.plasma.desktop-appletsrc"
        rc.parent.mkdir(parents=True)
        layout = ("[Containments][2][Applets][7]\nimmutability=1\nplugin=org.wzaielamri.claudestatus\n\n"
                  "[Containments][2][Applets][7][Configuration][General]\nrecentChats=3\n\n"
                  "[Containments][2][Applets][8]\nplugin=org.kde.plasma.systemtray\n\n"
                  "[Containments][9][General]\nextraItems=org.kde.plasma.battery,org.wzaielamri.claudestatus\n"
                  "knownItems=org.wzaielamri.claudestatus,org.wzaielamri.talpyden\n\n"
                  "[Containments][9][Applets][10]\nplugin=org.wzaielamri.claudestatus\n"
                  "[Containments][9][Applets][11]\nplugin=org.wzaielamri.claudestatus.other\n")
        rc.write_text(layout)
        (self.home / ".local/share/plasma/plasmoids/org.wzaielamri.claudestatus").mkdir(parents=True)
        # plasmashell runs under systemd: stopped while its layout changes
        self.stub("systemctl", STUB + 'case "$*" in *stop*|*start*) grep -c claudestatus "$RC" >> "$STUB_LOG";; esac\n')
        out = self.install("--plasma", env={"RC": str(rc)})
        self.assertEqual(out.returncode, 0, out.stderr)
        self.assertIn("Your 2 Claude Status widget(s) are now Talpy Den", out.stdout)
        self.assertIn("Widget installed in place of Claude Status.", out.stdout)
        self.assertNotIn("add Talpy Den to your panel", out.stdout)
        self.assertEqual(rc.read_text(), layout.replace("plugin=org.wzaielamri.claudestatus\n", "plugin=org.wzaielamri.talpyden\n")
                         .replace("battery,org.wzaielamri.claudestatus", "battery,org.wzaielamri.talpyden")
                         .replace("knownItems=org.wzaielamri.claudestatus,org.wzaielamri.talpyden", "knownItems=org.wzaielamri.talpyden"))
        (backup,) = rc.parent.glob(rc.name + ".bak.*")
        self.assertEqual(backup.read_text(), layout)
        calls = [line for line in self.log.read_text().splitlines()
                 if line.startswith(("kpackagetool6", "systemctl --user st")) or line.isdigit()]
        self.assertEqual(calls, ["kpackagetool6 -t Plasma/Applet -i %s/package" % ROOT,
                                 "systemctl --user stop plasma-plasmashell.service", "5",
                                 "systemctl --user start plasma-plasmashell.service", "1",  # (.claudestatus.other)
                                 "kpackagetool6 -t Plasma/Applet -r org.wzaielamri.claudestatus"])
        # (what kpackagetool6 did) nothing of the first name left: nothing to move again
        (self.home / ".local/share/plasma/plasmoids/org.wzaielamri.claudestatus").rmdir()
        self.assertNotIn("Claude Status widget", self.install("--plasma", env={"RC": str(rc)}).stdout)
        self.assertEqual(len(list(rc.parent.glob(rc.name + ".bak.*"))), 1)

    def test_the_gnome_extension_of_the_first_name_leaves_its_settings(self):
        (self.home / ".local/share/gnome-shell/extensions/claude-status@wzaielamri.github.io").mkdir(parents=True)
        (self.home / "dconf").mkdir()
        (self.home / "dconf/claude-status").write_text("[/]\nshow-pet=false\n")
        self.stub("dconf", '#!/bin/sh\nf="$HOME/dconf/$(basename "$2")"\n'
                           'case "$1" in dump) cat "$f" 2>/dev/null;; load) cat > "$f";; esac\n')
        self.stub("gnome-shell", "#!/bin/sh\necho 'GNOME Shell 49.1'\n")
        self.stub("glib-compile-schemas", STUB)
        out = self.install("--gnome")
        self.assertEqual(out.returncode, 0, out.stderr)
        self.assertIn("Replaced the old Claude Status extension.", out.stdout)
        self.assertEqual((self.home / "dconf/talpy-den").read_text(), "[/]\nshow-pet=false\n")
        self.assertIn("gnome-extensions uninstall claude-status@wzaielamri.github.io", self.log.read_text())

    def test_gnome_45_to_48_refused(self):
        legacy = self.home / ".local/share/gnome-shell/extensions/claude-status@wzaielamri.github.io"
        legacy.mkdir(parents=True)
        self.stub("gnome-shell", "#!/bin/sh\necho 'GNOME Shell 46.0'\n")
        out = self.install("--gnome")
        self.assertEqual(out.returncode, 1)
        self.assertIn("GNOME Shell 46 isn't supported", out.stderr)
        log = self.log.read_text() if self.log.exists() else ""
        self.assertNotIn("gnome-extensions install", log)
        # the extension of the first name is left as it was
        self.assertTrue(legacy.is_dir())
        self.assertNotIn("claude-status", log)

    def test_a_failed_build_leaves_the_installed_extension(self):
        legacy = self.home / ".local/share/gnome-shell/extensions/claude-status@wzaielamri.github.io"
        legacy.mkdir(parents=True)
        self.stub("gnome-shell", "#!/bin/sh\necho 'GNOME Shell 43.9'\n")
        self.stub("glib-compile-schemas", "#!/bin/sh\nexit 1\n")
        self.stub("dconf", STUB)
        out = self.install("--gnome")
        self.assertNotEqual(out.returncode, 0)
        log = self.log.read_text() if self.log.exists() else ""
        self.assertTrue(legacy.is_dir())
        self.assertNotIn("Replaced the old Claude Status extension.", out.stdout)
        self.assertNotIn("claude-status", log)
        self.assertNotIn("gnome-extensions install", log)

    # (gnome/gnome43/port43.py, which install.sh runs there, needs Python 3.8;
    # the systems with GNOME 43 and 44 have 3.10 or newer)
    @unittest.skipIf(subprocess.run(["python3", "-c", "import sys; sys.exit(sys.version_info < (3, 8))"]).returncode,
                     "python3 is older than 3.8")
    def test_gnome_43_gets_the_converted_extension(self):
        legacy = self.home / ".local/share/gnome-shell/extensions/claude-status@wzaielamri.github.io"
        legacy.mkdir(parents=True)
        self.stub("gnome-shell", "#!/bin/sh\necho 'GNOME Shell 43.9'\n")
        self.stub("glib-compile-schemas", STUB)
        self.stub("dconf", STUB)
        out = self.install("--gnome")
        self.assertEqual(out.returncode, 0, out.stderr)
        self.assertIn("Replaced the old Claude Status extension.", out.stdout)
        log = self.log.read_text()
        self.assertIn("gnome-extensions uninstall claude-status@wzaielamri.github.io", log)
        self.assertIn("gnome-extensions install --force", log)
        built = ROOT / "gnome/build/talpy-den@wzaielamri.github.io"
        self.assertEqual(json.loads((built / "metadata.json").read_text())["shell-version"], ["43", "44"])
        self.assertTrue((built / "compat43prefs.js").is_file())

    # The core as a systemd user service. Stand-ins for systemctl, node and npm only note how they were
    # called (node also answers its version, and "builds" into a made-up folder): nothing runs for real,
    # and neither this checkout's core/dist nor the real user units are touched.
    def core_env(self, major="20"):
        self.dist = self.home.parent / "dist"
        self.units = self.home.parent / "config/systemd/user"
        self.core = self.home.parent / "data/talpy-den/core"
        for name in ("systemctl", "npm"):
            self.stub(name, STUB)
        self.stub("node", STUB + 'case "$1" in -p) echo "$STUB_NODE_MAJOR";; *esbuild.mjs)\n'
                          '  if [ -n "$STUB_BUILD_FAILS" ]; then exit 1; fi\n'
                          '  if [ -n "$STUB_BUILD_NOOP" ]; then exit 0; fi\n'
                          '  mkdir -p "$TALPY_DEN_CORE_DIST/code" && echo "// built $STUB_BUILD" > "$TALPY_DEN_CORE_DIST/talpy-den-core.js"\n'
                          '  if [ -z "$STUB_NO_AGENTS" ]; then echo "// agents $STUB_BUILD" > "$TALPY_DEN_CORE_DIST/talpy-den-core-agents.js"; fi\n'
                          '  if [ -z "$STUB_NO_PETS" ]; then mkdir -p "$TALPY_DEN_CORE_DIST/pets" && echo "<svg/>" > "$TALPY_DEN_CORE_DIST/pets/notify-oncall.svg"; fi\n'
                          '  echo "# $STUB_BUILD" > "$TALPY_DEN_CORE_DIST/code/pane.py";; esac\n')
        return {"STUB_NODE_MAJOR": major, "STUB_BUILD": "one", "TALPY_DEN_CORE_DIST": str(self.dist),
                "XDG_CONFIG_HOME": str(self.home.parent / "config"), "XDG_DATA_HOME": str(self.home.parent / "data"),
                "XDG_RUNTIME_DIR": str(self.home.parent / "run")}

    def calls(self, *prefixes):
        lines = self.log.read_text().splitlines() if self.log.exists() else []
        return [line for line in lines if line.startswith(prefixes)]

    def test_core_installs_bundle_code_and_units_and_starts_the_socket(self):
        env = self.core_env()
        out = self.install("--core", env=env)
        self.assertEqual(out.returncode, 0, out.stderr)
        self.assertEqual((self.core / "talpy-den-core.js").read_text(), "// built one\n")
        # (the other coding agents' code beside it, which it loads when a window first uses an agent)
        self.assertEqual((self.core / "talpy-den-core-agents.js").read_text(), "// agents one\n")
        self.assertEqual((self.core / "code/pane.py").read_text(), "# one\n")
        # (Talpy's poses for the app's desktop notifications, beside code/ where the core finds them)
        self.assertEqual((self.core / "pets/notify-oncall.svg").read_text(), "<svg/>\n")
        self.assertTrue((self.units / "talpy-den-core.socket").is_file())
        self.assertTrue((self.units / "talpy-den-core.service").is_file())
        self.assertEqual(self.calls("systemctl"), ["systemctl --user daemon-reload",
                                                   "systemctl --user enable --now talpy-den-core.socket"])
        self.assertNotIn("try-restart", self.log.read_text())  # (a first install: nothing to restart)
        self.assertNotIn("kpackagetool6", self.log.read_text())  # (the core only: no widget)

    def test_the_cores_packages_are_those_its_lock_file_names(self):
        # (a checkout updated since: npm's own note of what it installed is older than core/package-lock.json)
        env = self.core_env()
        checkout = self.home.parent / "checkout"
        shutil.copytree(str(ROOT / "core/systemd"), str(checkout / "core/systemd"))
        shutil.copy(str(ROOT / "install.sh"), str(checkout / "install.sh"))
        lock, noted = checkout / "core/package-lock.json", checkout / "core/node_modules/.package-lock.json"
        lock.write_text("{}")
        def installs():
            out = self.install("--core", env=env, root=checkout)
            self.assertEqual(out.returncode, 0, out.stderr)
            calls = self.calls("npm")
            self.log.unlink()
            return calls
        self.assertEqual(installs(), ["npm ci --ignore-scripts"])
        noted.parent.mkdir()
        noted.write_text("{}")
        os.utime(str(lock), (1000, 1000))
        self.assertEqual(installs(), [])
        os.utime(str(noted), (900, 900))
        self.assertEqual(installs(), ["npm ci --ignore-scripts"])

    def test_the_units_name_the_node_found_and_the_install_folder(self):
        env = self.core_env()
        self.install("--core", env=env)
        service = (self.units / "talpy-den-core.service").read_text()
        self.assertNotIn("@", service)
        self.assertIn(f'ExecStart="{self.bin}/node" "{self.core}/talpy-den-core.js"\n', service)
        self.assertIn("ListenStream=%t/talpy-den/core.sock", (self.units / "talpy-den-core.socket").read_text())

    # A core that can't start isn't started again and again: systemd counts its starts in a window of 60 s from
    # the first (5 at most), restarts a crash 1 s on (within the 3 s a window waits for it), and never restarts a
    # core that refused to start (exit 78: its folder isn't private, no XDG_RUNTIME_DIR, not systemd's socket)
    def test_the_service_unit_limits_its_starts(self):
        env = self.core_env()
        self.install("--core", env=env)
        unit, service = (self.units / "talpy-den-core.service").read_text().split("[Service]\n")
        self.assertTrue(unit.startswith("[Unit]\n"), unit)
        for line in ("StartLimitIntervalSec=60", "StartLimitBurst=5"):
            self.assertIn("\n%s\n" % line, unit)
        for line in ("Restart=on-failure", "RestartSec=1", "RestartPreventExitStatus=78"):
            self.assertIn("\n%s\n" % line, service)
        self.assertNotIn("RestartSec=2", service)

    # A stop or restart of the core ends the core alone (it ends its Python worker and gdbus itself): the ssh
    # connections its helpers opened (ControlMaster, kept a while by ControlPersist) are shared with VS Code's
    # terminals of SSH chats, which systemd's default (KillMode=control-group) would cut in every window
    def test_the_service_unit_stops_the_core_alone(self):
        env = self.core_env()
        self.install("--core", env=env)
        service = (self.units / "talpy-den-core.service").read_text()
        self.assertIn("\nKillMode=process\n", service)
        comment = service[:service.index("KillMode=process")].rsplit("\n\n", 1)[-1]
        self.assertIn("ControlMaster", comment)

    def test_core_without_node_18_installs_nothing_and_says_why(self):
        env = self.core_env(major="16")
        out = self.install("--core", env=env)
        self.assertNotEqual(out.returncode, 0)
        self.assertIn("Talpy Den's core needs Node 18 or newer; VS Code keeps running the core itself", out.stderr)
        self.assertFalse(self.units.exists())
        self.assertFalse(self.core.exists())
        self.assertEqual(self.calls("systemctl", "npm"), [])
        # (one installed before: it stays, and runs on)
        self.install("--core", env=self.core_env())
        out = self.install("--core", env={**env, "STUB_BUILD": "two"})
        self.assertNotEqual(out.returncode, 0)
        self.assertIn("Talpy Den's core needs Node 18 or newer; the installed core stays as it was", out.stderr)
        self.assertNotIn("VS Code keeps running", out.stderr)
        self.assertEqual((self.core / "talpy-den-core.js").read_text(), "// built one\n")

    def test_a_plain_install_upgrades_an_installed_core_and_restarts_it(self):
        env = self.core_env()
        self.install("--core", env=env)
        self.log.unlink()
        # (a build that made no poses: the core all the same, the app's notifications with the app's icon)
        out = self.install(env={**env, "STUB_BUILD": "two", "STUB_NO_PETS": "1"})
        self.assertEqual(out.returncode, 0, out.stderr)
        self.assertEqual((self.core / "talpy-den-core.js").read_text(), "// built two\n")
        self.assertEqual((self.core / "talpy-den-core-agents.js").read_text(), "// agents two\n")
        self.assertEqual((self.core / "code/pane.py").read_text(), "# two\n")
        self.assertFalse((self.core / "pets").exists())
        self.assertEqual(self.calls("systemctl --user"),
                         ["systemctl --user daemon-reload", "systemctl --user enable --now talpy-den-core.socket",
                          "systemctl --user is-active --quiet talpy-den-core.service",
                          "systemctl --user try-restart talpy-den-core.service"])
        self.assertIn("Talpy Den's core upgraded and restarted.", out.stdout)

    def test_an_upgrade_of_a_core_that_isnt_running_says_upgraded_alone(self):
        env = self.core_env()
        self.install("--core", env=env)
        self.log.unlink()
        self.stub("systemctl", STUB + 'case "$*" in *is-active*) exit 3;; esac\n')
        out = self.install("--core", env={**env, "STUB_BUILD": "two"})
        self.assertEqual(out.returncode, 0, out.stderr)
        self.assertIn("Talpy Den's core upgraded.", out.stdout)
        self.assertNotIn("restarted", out.stdout)
        self.assertNotIn("try-restart", self.log.read_text())

    def test_a_plain_install_leaves_the_core_alone_when_not_installed(self):
        env = self.core_env()
        out = self.install(env=env)
        self.assertEqual(out.returncode, 0, out.stderr)
        self.assertFalse(self.units.exists())
        self.assertFalse(self.core.exists())
        self.assertEqual(self.calls("systemctl", "npm", "node"), [])

    def test_uninstall_stops_and_removes_the_core(self):
        env = self.core_env()
        self.install("--core", env=env)
        self.log.unlink()
        out = self.install("--uninstall", "--core", env=env)
        self.assertEqual(out.returncode, 0, out.stderr)
        self.assertEqual(self.calls("systemctl", "kpackagetool6"),
                         ["systemctl --user disable --now talpy-den-core.socket talpy-den-core.service",
                          "systemctl --user daemon-reload"])
        self.assertFalse((self.units / "talpy-den-core.socket").exists())
        self.assertFalse((self.units / "talpy-den-core.service").exists())
        self.assertFalse(self.core.exists())
        # (a plain uninstall removes it too)
        self.install("--core", env=env)
        self.install("--uninstall", env=env)
        self.assertFalse(self.core.exists())
        self.assertFalse((self.units / "talpy-den-core.service").exists())

    # The app's package (the rpm) carries the core, its units in /usr/lib/systemd/user run by the app's own Electron
    # (ELECTRON_RUN_AS_NODE): --core installs nothing then, and a plain install upgrades no user core
    def test_core_leaves_the_apps_core_alone(self):
        env = self.core_env()
        self.system_units.mkdir()
        (self.system_units / "talpy-den-core.service").write_text(
            "[Service]\nEnvironment=ELECTRON_RUN_AS_NODE=1\nExecStart=\"/opt/talpy-den/talpy-den\" \"/opt/talpy-den/resources/core/talpy-den-core.js\"\n")
        out = self.install("--core", env=env)
        self.assertEqual(out.returncode, 0, out.stderr)
        self.assertIn("Talpy Den's app carries the core (its package installed it); nothing installed", out.stdout)
        self.assertFalse(self.units.exists())
        self.assertFalse(self.core.exists())
        self.assertEqual(self.calls("systemctl", "npm", "node"), [])
        # a user core installed before the app: a plain install leaves it as it is (the app's first start offers to
        # replace it)
        (self.system_units / "talpy-den-core.service").rename(self.system_units / "aside")
        self.install("--core", env=env)
        (self.system_units / "aside").rename(self.system_units / "talpy-den-core.service")
        self.log.unlink()
        out = self.install(env={**env, "STUB_BUILD": "two"})
        self.assertEqual(out.returncode, 0, out.stderr)
        self.assertIn("Talpy Den's app carries the core (its package installed it); nothing installed", out.stdout)
        self.assertEqual((self.core / "talpy-den-core.js").read_text(), "// built one\n")
        self.assertEqual(self.calls("systemctl --user", "npm", "node"), [])
        # a unit there that isn't the app's (no ELECTRON_RUN_AS_NODE): installed as before
        (self.system_units / "talpy-den-core.service").write_text("[Service]\nExecStart=/usr/bin/node /somewhere/talpy-den-core.js\n")
        out = self.install("--core", env={**env, "STUB_BUILD": "three"})
        self.assertEqual(out.returncode, 0, out.stderr)
        self.assertNotIn("carries the core", out.stdout)
        self.assertEqual((self.core / "talpy-den-core.js").read_text(), "// built three\n")

    def test_a_failed_core_build_leaves_the_installed_core(self):
        env = self.core_env()
        self.install("--core", env=env)
        out = self.install("--core", env={**env, "STUB_BUILD": "two", "STUB_BUILD_FAILS": "1"})
        self.assertNotEqual(out.returncode, 0)
        self.assertIn("installed core stays as it was", out.stderr)
        self.assertEqual((self.core / "talpy-den-core.js").read_text(), "// built one\n")
        self.assertEqual((self.core / "code/pane.py").read_text(), "# one\n")
        self.assertNotIn("try-restart", self.log.read_text())

    def test_a_failing_systemctl_is_not_reported_as_an_install(self):
        env = self.core_env()
        self.stub("systemctl", STUB + 'case "$*" in *enable*) exit 1;; esac\n')
        out = self.install("--core", env=env)
        self.assertNotEqual(out.returncode, 0)
        self.assertIn("Talpy Den's core was not installed: systemctl enable --now talpy-den-core.socket failed, so its files "
                      "were removed again.", out.stderr)
        self.assertNotIn("core installed", out.stdout)
        self.assertNotIn("upgraded and restarted", out.stdout)
        # (a first install that fails after the move leaves nothing behind)
        self.assertFalse(self.core.exists())
        self.assertFalse(Path(str(self.core) + ".new").exists())
        self.assertEqual(sorted(p.name for p in self.units.iterdir()) if self.units.exists() else [], [])
        self.stub("systemctl", STUB + 'exit 1\n')  # (the user manager isn't there at all)
        out = self.install("--core", env=env)
        self.assertNotEqual(out.returncode, 0)
        self.assertIn("systemctl daemon-reload failed, so its files were removed again.", out.stderr)
        self.assertFalse(self.core.exists())

    def test_a_plain_install_goes_on_when_the_core_upgrade_fails_and_says_so(self):
        env = self.core_env()
        self.install("--core", env=env)
        self.stub("systemctl", STUB + 'case "$*" in *try-restart*) exit 1;; esac\n')
        out = self.install(env={**env, "STUB_BUILD": "two"})
        self.assertEqual(out.returncode, 0, out.stderr)
        # (an upgrade that fails after the move: the new core is in place; what finishes it is said)
        self.assertIn("Talpy Den's core was upgraded only in part: systemctl try-restart failed. Its new files and units "
                      "are in place; to finish, run: systemctl --user daemon-reload && systemctl --user enable --now "
                      "talpy-den-core.socket && systemctl --user try-restart talpy-den-core.service", out.stderr)
        self.assertEqual((self.core / "talpy-den-core.js").read_text(), "// built two\n")
        self.assertNotIn("upgraded and restarted", out.stdout)
        self.assertIn("Widget installed", out.stdout)  # (the widget went on)

    # What an interrupted run left beside the core, and a move into place that fails
    def test_a_stage_left_by_an_interrupted_run_is_replaced(self):
        env = self.core_env()
        stage = Path(str(self.core) + ".new")
        (stage / "code").mkdir(parents=True)
        (stage / "talpy-den-core.js").write_text("// half copied\n")
        (stage / "stray.txt").write_text("left\n")
        out = self.install("--core", env=env)
        self.assertEqual(out.returncode, 0, out.stderr)
        self.assertEqual((self.core / "talpy-den-core.js").read_text(), "// built one\n")
        self.assertFalse((self.core / "stray.txt").exists())
        self.assertFalse(stage.exists())

    def test_a_move_into_place_that_fails_leaves_the_core_as_it_was(self):
        env = self.core_env()
        # (a mv that fails for the new core's folder only)
        self.stub("mv", '#!/bin/sh\ncase "$1" in *core.new) exit 1;; esac\nexec %s "$@"\n' % shutil.which("mv"))
        out = self.install("--core", env=env)
        self.assertNotEqual(out.returncode, 0)
        self.assertIn("Talpy Den's core was not installed or upgraded: moving the core into place failed.", out.stderr)
        self.assertFalse(self.core.exists())
        self.assertFalse(Path(str(self.core) + ".new").exists())
        self.assertFalse((self.units / "talpy-den-core.service").exists())
        (self.bin / "mv").unlink()
        self.install("--core", env=env)
        self.stub("mv", '#!/bin/sh\ncase "$1" in *core.new) exit 1;; esac\nexec %s "$@"\n' % shutil.which("mv"))
        out = self.install("--core", env={**env, "STUB_BUILD": "two"})
        self.assertNotEqual(out.returncode, 0)
        self.assertIn("moving the core into place failed. The installed core stays as it was.", out.stderr)
        self.assertEqual((self.core / "talpy-den-core.js").read_text(), "// built one\n")
        self.assertFalse(Path(str(self.core) + ".new").exists())
        self.assertFalse(Path(str(self.core) + ".old").exists())

    # An install interrupted between setting the installed core aside and moving the new one in leaves it only in
    # core.old: the next install puts it back first (and says so), never deletes it
    def test_a_core_left_aside_by_an_interrupted_install_is_put_back(self):
        env = self.core_env()
        self.install("--core", env=env)
        old = Path(str(self.core) + ".old")
        self.core.rename(old)
        out = self.install("--core", env={**env, "STUB_BUILD": "two", "STUB_BUILD_FAILS": "1"})
        self.assertNotEqual(out.returncode, 0)
        self.assertIn("put back the core an interrupted install had set aside", out.stdout)
        self.assertIn("The installed core stays as it was.", out.stderr)
        self.assertEqual((self.core / "talpy-den-core.js").read_text(), "// built one\n")
        self.assertFalse(old.exists())
        # (and the next install upgrades it as usual)
        out = self.install("--core", env={**env, "STUB_BUILD": "two"})
        self.assertEqual(out.returncode, 0, out.stderr)
        self.assertEqual((self.core / "talpy-den-core.js").read_text(), "// built two\n")

    # An upgrade whose units couldn't be written says so, and to run the install again, not that they're in place
    @unittest.skipIf(hasattr(os, "geteuid") and os.geteuid() == 0, "as root a file's mode doesn't stop a write")
    def test_an_upgrade_whose_units_cant_be_written_says_so(self):
        env = self.core_env()
        self.install("--core", env=env)
        (self.units / "talpy-den-core.socket").chmod(0o444)
        try:
            out = self.install("--core", env={**env, "STUB_BUILD": "two"})
        finally:
            (self.units / "talpy-den-core.socket").chmod(0o644)
        self.assertNotEqual(out.returncode, 0)
        self.assertIn("Talpy Den's core was upgraded only in part: writing the units failed. Its new files are in place, but not "
                      "its units: once that's fixed, run ./install.sh --core again.", out.stderr)
        self.assertNotIn("units are in place", out.stderr)

    # Node's path and the core's folder go into the unit quoted, \ and " escaped, % and $ doubled (systemd's
    # specifiers and variables), & kept as it is (bash 5.2's patsub_replacement would put the match there)
    def test_paths_with_spaces_percent_and_ampersand_go_into_the_unit_as_they_are(self):
        env = self.core_env()
        odd = self.home.parent / "odd bin % & $HOME"
        odd.mkdir()
        shutil.copy(self.bin / "node", odd / "node")
        data = self.home.parent / 'data 100% & $HOME "q" \\ more'

        env = {**env, "XDG_DATA_HOME": str(data)}
        out = self.install("--core", env={**env, "PATH": f"{odd}:{self.bin}:{os.environ['PATH']}"})
        self.assertEqual(out.returncode, 0, out.stderr)
        core = data / "talpy-den/core"
        line = [ln for ln in (self.units / "talpy-den-core.service").read_text().splitlines() if ln.startswith("ExecStart=")]
        self.assertEqual(len(line), 1)
        words = unit_words(line[0][len("ExecStart="):])
        self.assertEqual(words, [str(odd / "node"), str(core / "talpy-den-core.js")])
        self.assertTrue((core / "talpy-den-core.js").is_file())
        # (and systemd reads it so: its own check of the units, where it can run)
        if shutil.which("systemd-analyze"):
            Path(env["XDG_RUNTIME_DIR"]).mkdir(mode=0o700, exist_ok=True)
            out = subprocess.run(["systemd-analyze", "--user", "verify", str(self.units / "talpy-den-core.socket"),
                                  str(self.units / "talpy-den-core.service")], capture_output=True, text=True,
                                 env={"PATH": os.environ["PATH"], "HOME": str(self.home), "XDG_RUNTIME_DIR": env["XDG_RUNTIME_DIR"]})
            if not (out.returncode and "Failed to" in out.stderr):
                self.assertEqual(out.returncode, 0, out.stderr)

    def test_a_node_whose_path_a_unit_cant_run_is_refused(self):
        env = self.core_env()
        odd = self.home.parent / 'bin "q"'
        odd.mkdir()
        shutil.copy(self.bin / "node", odd / "node")
        out = self.install("--core", env={**env, "PATH": f"{odd}:{self.bin}:{os.environ['PATH']}"})
        self.assertNotEqual(out.returncode, 0)
        self.assertIn("which a unit can't run", out.stderr)
        self.assertFalse(self.core.exists())

    def test_a_node_that_isnt_an_absolute_path_is_refused(self):
        env = self.core_env()
        out = subprocess.run(["bash", "-c", 'node() { :; }; export -f node; exec bash "$0" --yes --core', str(ROOT / "install.sh")],
                             capture_output=True, text=True, stdin=subprocess.DEVNULL,
                             env={"HOME": str(self.home), "PATH": f"{self.bin}:{os.environ['PATH']}", "STUB_LOG": str(self.log),
                                  "TALPY_DEN_SYSTEM_UNITS": str(self.system_units), **env})
        self.assertNotEqual(out.returncode, 0)
        self.assertIn("isn't an absolute path", out.stderr)
        self.assertFalse(self.core.exists())

    # The runtime folder the socket goes in, made earlier with the umask's mode (0755), is made private
    def test_core_makes_an_open_runtime_folder_private(self):
        env = self.core_env()
        folder = Path(env["XDG_RUNTIME_DIR"]) / "talpy-den"
        folder.mkdir(parents=True)
        Path(env["XDG_RUNTIME_DIR"]).chmod(0o700)
        folder.chmod(0o755)
        out = self.install("--core", env=env)
        self.assertEqual(out.returncode, 0, out.stderr)
        self.assertEqual(stat.S_IMODE(folder.stat().st_mode), 0o700)
        self.assertIn(f"Made {folder} private (it was 755)", out.stdout)
        # (already private: nothing said; a symlink: left alone)
        out = self.install("--core", env=env)
        self.assertNotIn("private", out.stdout)
        folder.rmdir()
        elsewhere = self.home.parent / "elsewhere"
        elsewhere.mkdir(mode=0o755)
        elsewhere.chmod(0o755)
        folder.symlink_to(elsewhere)
        out = self.install("--core", env=env)
        self.assertEqual(stat.S_IMODE(elsewhere.stat().st_mode), 0o755)
        self.assertNotIn("private", out.stdout)

    # A full uninstall goes on to the widget when systemd's user manager isn't there
    def test_uninstall_goes_on_when_daemon_reload_fails(self):
        env = self.core_env()
        self.install("--core", env=env)
        self.stub("systemctl", STUB + 'exit 1\n')
        self.log.unlink()
        out = self.install("--uninstall", env=env)
        self.assertEqual(out.returncode, 0, out.stderr)
        self.assertFalse(self.core.exists())
        self.assertIn("kpackagetool6 -t Plasma/Applet -r org.wzaielamri.talpyden", self.log.read_text())

    def test_a_build_that_makes_nothing_does_not_install_a_stale_dist(self):
        env = self.core_env()
        self.install("--core", env=env)
        (self.dist / "code").mkdir(parents=True, exist_ok=True)  # (what an earlier build left)
        (self.dist / "talpy-den-core.js").write_text("// stale\n")
        (self.dist / "talpy-den-core-agents.js").write_text("// stale\n")
        out = self.install("--core", env={**env, "STUB_BUILD_NOOP": "1"})
        self.assertNotEqual(out.returncode, 0)
        self.assertIn("core was not installed or upgraded: the build (it made no bundle) failed.", out.stderr)
        self.assertIn("The installed core stays as it was.", out.stderr)
        self.assertEqual((self.core / "talpy-den-core.js").read_text(), "// built one\n")
        self.assertEqual((self.core / "talpy-den-core-agents.js").read_text(), "// agents one\n")
        self.assertNotIn("try-restart", self.log.read_text())
        # (a build that made the core but not its agents' file: not installed either, the stale one isn't taken)
        (self.dist / "talpy-den-core-agents.js").write_text("// stale\n")
        out = self.install("--core", env={**env, "STUB_BUILD": "two", "STUB_NO_AGENTS": "1"})
        self.assertNotEqual(out.returncode, 0)
        self.assertIn("core was not installed or upgraded: the build (it made no bundle) failed.", out.stderr)
        self.assertEqual((self.core / "talpy-den-core.js").read_text(), "// built one\n")
        self.assertEqual((self.core / "talpy-den-core-agents.js").read_text(), "// agents one\n")

    @unittest.skipUnless(shutil.which("systemd-analyze"), "needs systemd-analyze")
    def test_the_units_pass_systemd_analyze_verify(self):
        work = self.home.parent / "verify"
        work.mkdir()
        node = shutil.which("true")
        for name in ("talpy-den-core.socket", "talpy-den-core.service"):
            text = (ROOT / "core/systemd" / name).read_text().replace("@NODE@", node).replace("@CORE@", str(work))
            (work / name).write_text(text)
        (work / "talpy-den-core.js").write_text("")
        out = subprocess.run(["systemd-analyze", "--user", "verify", str(work / "talpy-den-core.socket"),
                              str(work / "talpy-den-core.service")], capture_output=True, text=True,
                             env={"PATH": os.environ["PATH"], "HOME": str(self.home),
                                  "XDG_RUNTIME_DIR": str(work)})
        if out.returncode and "Failed to" in out.stderr:
            self.skipTest("systemd-analyze can't run here: " + out.stderr.strip()[:200])
        self.assertEqual(out.returncode, 0, out.stderr)


if __name__ == "__main__":
    unittest.main()
