"""No test runs the real claude, nor Plasma's kscreen-doctor.

The real claude is usually on PATH (~/.local/bin), and find_claude(ask_shell=True)
asks your login shell for it besides. So a test that reaches a command line
without a fake claude of its own would start the real one: once, a background
service for a test's temporary config folder. Every test module imports this
first: from then on PATH starts with a claude that only notes it ran and
fails, and SHELL is a login shell whose PATH has only that one. A test that
sets PATH or SHELL itself (a fake bin, the find_claude tests) still gets its
own, and child processes inherit the guard.

Each test that runs the guard's claude fails, naming what it was asked.

Nor does a test ask your desktop about its screens: kscreen-doctor (Talpy
Chat's scroller asks it for the screen's refresh rate, code/screen_rate.py) is
the guard's too, first on PATH, and one that runs it fails the same way. A
test that needs one puts its own first on PATH.

No test reaches your desktop's session either: your display (DISPLAY,
WAYLAND_DISPLAY) is taken out of the environment, the session bus's address is
one that isn't there (unix:path=/nonexistent/bus: taken out, libdbus and GDBus
would look for your bus at $XDG_RUNTIME_DIR/bus), and XDG_RUNTIME_DIR is a
folder of the tests' own (yours has your bus's, your display's and your sound
server's sockets), removed after. So nothing a test starts (Qt runs offscreen;
one that needs a bus starts its own, dbus-run-session) can find them.

Nor do they share or reach your folders: XDG_CACHE_HOME, XDG_STATE_HOME,
XDG_DATA_HOME and XDG_CONFIG_HOME are taken out (set, they'd put every test's
cache and queue in one folder, on another filesystem than its temporary home),
and so is every CLAUDE* variable (CLAUDE_CONFIG_DIR is your real config
folder; the prefix takes CLAUDECODE, which Claude Code's shells set, too) and
every VSCODE_* one (VSCODE_EXTENSIONS would name your extensions folder, and
VSCODE_IPC_HOOK_CLI lets a code command open things in your running window).
HOME is a made-up empty home of the guard's own, so a test that forgets to set
it never reads or plants anything in yours. A test that needs one sets it
itself.

What's taken out is out of /proc/self/environ too, which code reads for a
process (talpy_den.service_config_dir): os.environ.pop can't change that, so
the guard starts the run again (os.execve, the same command line) with them
out, once (TALPY_DEN_TEST_GUARD marks the run that's clean). A run of
`unittest discover` and one of a single module are both started so.

Temporary files go to the guard's own folder under /tmp, its path resolved
(no link in it: tests compare the paths they made with resolved ones), short
and with no .claude in it (tempfile.tempdir and TMPDIR, for children too),
removed at the end with the rest of it."""
import atexit
import os
import shutil
import sys
import tempfile
import unittest
from pathlib import Path


MARK = "TALPY_DEN_TEST_GUARD"
DROPPED = ("DISPLAY", "WAYLAND_DISPLAY", "XAUTHORITY", "XDG_CACHE_HOME", "XDG_STATE_HOME", "XDG_DATA_HOME", "XDG_CONFIG_HOME")


def _taken_out(name):
    return name.startswith(("CLAUDE", "VSCODE_")) or name in DROPPED


def _clean_run():
    """The run started again, once, with what the guard takes out out of its environment (see above). Before the guard
    makes anything: an exec runs no atexit."""
    if os.environ.get(MARK) == "1":
        return
    try:
        argv = [os.fsdecode(a) for a in Path("/proc/self/cmdline").read_bytes().split(b"\0")[:-1]]
    except OSError:
        argv = []
    env = {k: v for k, v in os.environ.items() if not _taken_out(k)}
    env[MARK] = "1"
    if not argv:   # (no /proc: out of os.environ alone)
        os.environ.clear()
        os.environ.update(env)
        return
    sys.stdout.flush()
    sys.stderr.flush()
    os.execve(sys.executable, argv, env)


def _install():
    _clean_run()
    # (resolved, under /tmp: see above; its name short, as a test's ssh control sockets go in a folder of a temporary
    # folder there, whose path may have 49 characters: remote.SOCKET_DIR_MAX)
    folder = Path(os.path.realpath(tempfile.mkdtemp(prefix="tdg-", dir="/tmp")))
    atexit.register(shutil.rmtree, str(folder), True)
    tempfile.tempdir = str(folder)
    os.environ["TMPDIR"] = str(folder)
    home = folder / "home"
    home.mkdir()
    os.environ["HOME"] = str(home)
    log, bin_dir = folder / "ran.log", folder / "bin"
    bin_dir.mkdir()
    log.touch()
    claude = bin_dir / "claude"
    claude.write_text('#!/bin/sh\nprintf "%%s\\n" "$*" >> "%s"\n'
                      'echo "a test ran claude outside its own fake bin (tests/claude_guard.py)" >&2\n'
                      'exit 97\n' % log)
    shell = folder / "login-shell"
    # asked for its PATH as find_claude asks (talpy_den.login_shell_path), it knows only the guard's
    # claude; anything else (tmux's panes, a terminal's script) gets a plain sh
    shell.write_text('#!/bin/sh\n[ "$*" = "-l -i -c env" ] && exec echo "PATH=%s:/usr/bin:/bin"\n'
                     'exec /bin/sh "$@"\n' % bin_dir)
    doctor = bin_dir / "kscreen-doctor"
    doctor.write_text('#!/bin/sh\nprintf "kscreen-doctor %%s\\n" "$*" >> "%s"\n'
                      'echo "a test ran kscreen-doctor outside its own fake bin (tests/claude_guard.py)" >&2\n'
                      'exit 97\n' % log)
    for exe in (claude, shell, doctor):
        exe.chmod(0o755)
    os.environ["PATH"] = os.pathsep.join([str(bin_dir), os.environ.get("PATH", "")])
    os.environ["SHELL"] = str(shell)
    for k in [k for k in os.environ if _taken_out(k)]:
        os.environ.pop(k, None)
    run_dir = folder / "run"
    run_dir.mkdir(mode=0o700)
    os.environ["XDG_RUNTIME_DIR"] = str(run_dir)
    os.environ["DBUS_SESSION_BUS_ADDRESS"] = "unix:path=/nonexistent/bus"

    run = unittest.TestCase.run

    def guarded(self, result=None):
        before = len(ran())
        outcome = run(self, result)
        new = ran()[before:]
        if new and result is not None:
            try:
                raise AssertionError("ran claude or kscreen-doctor outside the test's own fake bin: " + "; ".join(new))
            except AssertionError:
                result.addFailure(self, sys.exc_info())
        return outcome

    unittest.TestCase.run = guarded
    return folder, log, claude


def ran():
    """What the guard's claude was asked so far, a line per run."""
    try:
        return LOG.read_text().splitlines()
    except OSError:
        return []


def forget():
    """For a test that runs the guard on purpose."""
    LOG.write_text("")


FOLDER, LOG, CLAUDE = _install()
