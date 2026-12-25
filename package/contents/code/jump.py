#!/usr/bin/env python3
"""Bring a Claude Code session to the front, stop a background one, or start
a new chat (used by the Talpy Den widget).

    python3 -I jump.py SESSION_ID [--config-dir DIR]...
    python3 -I jump.py --job ID                  (the chat of a jobs file id, as a click on its row: for other
                                                  programs, e.g. Talpy Den Display)
    python3 -I jump.py --stop SESSION_ID [--profile PROFILE] [--busy] [--and-keep-off CHAT_ID] [--config-dir DIR]...
    python3 -I jump.py --interrupt SESSION_ID [--profile PROFILE]   (Ctrl+C in its tmux pane, Esc in a background chat)
                     (--stop, --interrupt, --dismiss, --hide chats: [--kept CHAT_ID], the chat that keeps going it
                      is, which then waits for its next usage limit, or, hidden, doesn't keep going any more)
    python3 -I jump.py --save-settings JSON --by WIDGET [--unless-default]   (settings the widgets share)
    python3 -I jump.py --new-chat PROFILE_DIRNAME [--cwd FOLDER] [--config-dir DIR]...
    python3 -I jump.py --new-chat PROFILE_DIRNAME --choose-folder   (ask for the folder first)
    python3 -I jump.py --new-chat PROFILE_DIRNAME [--cwd FOLDER | --choose-folder] --vscode
                                                 (in VS Code's Claude extension instead)
    python3 -I jump.py --remote-new-vscode HOST [--cwd FOLDER_ON_HOST] [--account CONFIG_DIR|-]   (the same on an SSH host;
                                     --account first has VS Code's Claude there run on that account)
    python3 -I jump.py --dismiss SESSION_ID      (hide a finished chat)
    python3 -I jump.py --undismiss-all [--here | --on HOST]   (show hidden ones again: this computer's, not other
                                                  agents' chats on hosts, --here or not; --on: only those on HOST)
    python3 -I jump.py --hide KIND ID            (hide a chat, a plan, a memory or a project: KIND
                                                  chats|plans|memories|projects, ID its id, slug, key or folder)
    python3 -I jump.py --show-hidden KIND        (show the hidden ones of KIND again)
    python3 -I jump.py --delete-chat CHAT_ID | --delete-plan SLUG [--profile PROFILE] [--describe]
    python3 -I jump.py --delete-memory KEY [--describe]
    python3 -I jump.py --move-plan SLUG [--profile PROFILE] [--into FOLDER | --back] [--no-setting]
                       [--if-exists keep|replace] [--describe]   (a plan into its project's plans folder, or
                                                  back into the account's; --describe: what it would do)
                                                 (to the Trash, from every account that has it;
                                                  --describe: the question to ask first, and what goes)
    python3 -I jump.py --resume SESSION_ID --profile PROFILE    (reopen a chat there)
    python3 -I jump.py --resume SESSION_ID --profile PROFILE --vscode   (in VS Code's Claude extension)
    python3 -I jump.py --resume SESSION_ID [--profile PROFILE] --print-command   (the command that reopens it)
    python3 -I jump.py --remote-resume-vscode HOST SESSION_ID [--cwd FOLDER_ON_HOST]   (the same on an SSH host)
    python3 -I jump.py --continue SESSION_ID --profile PROFILE  (share it if needed, reopen it there)
    python3 -I jump.py --share SESSION_ID                       (share it with every account)
    python3 -I jump.py --unshare SESSION_ID --profile PROFILE   (keep it only there)
    python3 -I jump.py --join SESSION_ID                        (make its copies that came apart one again)
    python3 -I jump.py --who SESSION_ID                         (the accounts that have it: "on")
    python3 -I jump.py --changes CHAT_ID [--profile PROFILE] [--turn] [--list]
                                                 (compare the files a chat changed in VS Code)
    python3 -I jump.py --phone MESSAGE [--device ID]   (to your phone, with KDE Connect)
    python3 -I jump.py --phone-targets [--device ID]    (the phones it would go to now)
    python3 -I jump.py --phone-devices           (the phones paired with KDE Connect)
    python3 -I jump.py --paste-image             (save the clipboard's picture for a new chat's task)
    python3 -I jump.py --save-image TYPE         (save a picture, base64 on stdin, of TYPE image/png, …)
    python3 -I jump.py --screenshot              (a region of the screen you pick, saved as a picture)
    python3 -I jump.py --attach PATH             (a dropped file: a picture is copied in as one, else named as is)
    python3 -I jump.py --pick-files [FOLDER]     (files to attach, from the desktop's file dialog: their paths)
    python3 -I jump.py --pick-folder PROFILE [--cwd FOLDER]
                                                 (a folder for a new chat in Talpy Chat, from the desktop's folder
                                                 dialog, or FOLDER: its path, short name and whether Claude trusts it;
                                                 one it doesn't: you're asked whether you trust it, or with FOLDER
                                                 the question to ask comes back)
    python3 -I jump.py --trust-folder PROFILE --cwd FOLDER
                                                 (trust FOLDER for Claude on that profile, after that question)
    python3 -I jump.py --copy-image PATH         (a PNG to the clipboard: wl-copy, else xclip)
    python3 -I jump.py --agent-run AGENT_ID --chat CHAT_ID [--profile PROFILE] [--no-open]
                                                 (a subagent's whole run, as a Markdown file)

Sharing is done by sharing.py; a chat that's open in a session isn't touched
(it can be open in one at a time).

`--stop` runs `claude stop <id>` for a background session: it's interrupted,
its conversation is kept, and `claude attach <id>` resumes it (one whose job
Claude Code has lost, its record gone while it runs on, has its process
ended instead: talpy_den.lost_background). A chat in a
terminal or in VS Code is stopped too (talpy_den.stop_chat): Claude quits,
its terminal stays open (VS Code's tab goes on with the next message), and
`claude --resume <id>` reopens it; only an idle one unless --busy (you were
told it's working or waiting). `--interrupt` presses Ctrl+C for a chat in tmux,
and Esc in a background chat (Talpy Chat's Stop: talpy_den.interrupt_background).

- terminal session: switch Konsole to the tab running it (or select its tmux
  pane) and raise that window; in VS Code's terminal, the Talpy Den
  extension (1.11 or newer) brings that terminal up too;
- VS Code session: raise the VS Code window of the project and reveal the
  conversation through the Claude extension's vscode:// link;
- background job: raise a terminal already attached to it, else open a new
  Konsole tab running `claude attach <id>`;
- a finished chat with no session or background job on that profile (a
  shared chat last used there): open a terminal running `claude --resume <id>`.

Windows are raised with a short KWin script: on Plasma Wayland that is the
way to activate another application's window. On GNOME the Talpy Den
extension raises them (it runs inside GNOME Shell and offers RaiseWindow on
D-Bus). Prints one JSON line, {"ok": bool, "message": str}.
"""

import ast
import base64
import json
import os
import re
import shlex
import shutil
import signal
import stat
import subprocess
import sys
import tempfile
import time
import urllib.parse
from pathlib import Path
from urllib.parse import urlencode

sys.dont_write_bytecode = True  # no __pycache__ inside the installed widget...
if sys.version_info >= (3, 8):  # ...but talpy_den.py compiled in the data folder, as poll.py does (never the cache)
    _compiled = Path(os.environ.get("XDG_DATA_HOME") or Path.home() / ".local" / "share") / "talpy-den" / "pycache"
    if _compiled.is_dir():
        sys.pycache_prefix = str(_compiled)
        sys.dont_write_bytecode = False
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))  # -I leaves the script dir off sys.path
import talpy_den as td  # noqa: E402
import sharing  # noqa: E402
import live  # noqa: E402  (the open requests' folder and rules: the widget's live.py --opens takes them)

KWIN_SCRIPT = """\
const want = %s;
let best = null, bestScore = -1;
for (const w of workspace.windowList()) {
    if (!w.normalWindow) continue;
    const rank = want.pids.indexOf(w.pid);
    if (rank < 0) continue;
    const hit = want.caption && w.caption.indexOf(want.caption) >= 0;
    if (want.require && !hit) continue;
    let score = 100 - rank;  // the nearest ancestor owning a window wins
    if (hit) score += 1000;
    if (want.prefer && w.caption.indexOf(want.prefer) >= 0) score += 500;
    if (score > bestScore) { best = w; bestScore = score; }
}
if (best) {
    if (best.minimized) best.minimized = false;
    if (!best.onAllDesktops && best.desktops.length && best.desktops.indexOf(workspace.currentDesktop) < 0)
        workspace.currentDesktop = best.desktops[0];
    workspace.activeWindow = best;
}
"""

# The chat pane's window (ChatPane.qml), put beside the widget's popup: a
# window can't place itself on Wayland, KWin can. The pane asks before it
# shows the window, and KWin puts it there as it appears (else it would show
# where KWin puts new windows first, then jump). Only one appearing: each
# chat has a window of its own, and the others open now are left where they
# are (the one asked about is hidden till KWin has answered). Its title,
# with * for the chat's name: that can change before it shows (and KWin adds
# " <2>" to a title that's taken).
# A new size takes the window a moment to draw, and KWin moves it only with
# it: a window that's just appearing is hidden till then (at most half a
# second), so it's only seen in place. (A window that never comes isn't
# waited for after 5 s; the next pane's script replaces this one.)
KWIN_PLACE_SCRIPT = """\
const want = %s;
const parts = want.caption.split("*"), before = parts[0], after = parts.slice(1).join("*");
let hidden = null, timer = null;
function fits(w) {
    return w.normalWindow && want.pids.indexOf(w.pid) >= 0 && w.caption.indexOf(before) === 0
           && w.caption.lastIndexOf(after) >= before.length;
}
function shown() {
    if (hidden) {
        hidden.window.frameGeometryChanged.disconnect(shown);
        hidden.window.opacity = hidden.opacity;
        hidden = null;
    }
}
function place(w) {
    const to = {x: want.x, y: want.y, width: want.width, height: want.height};
    const now = w.frameGeometry;
    if ((now.width !== to.width || now.height !== to.height) && typeof QTimer === "function") {
        hidden = {window: w, opacity: w.opacity};
        w.opacity = 0;
        w.frameGeometryChanged.connect(shown);
        timer = new QTimer();
        timer.singleShot = true;
        timer.interval = 500;
        timer.timeout.connect(shown);
        timer.start();
    }
    w.frameGeometry = to;
}
function added(w) {
    if (fits(w)) {
        workspace.windowAdded.disconnect(added);
        if (Date.now() - want.at < 5000)
            place(w);
    }
}
workspace.windowAdded.connect(added);
"""
KWIN_PLACE_NAME = "talpy-den-place"


# ---------------------------------------------------------------- helpers


def run(args, timeout=5):
    try:
        r = subprocess.run(args, capture_output=True, text=True, timeout=timeout)
        return r.returncode, r.stdout.strip()
    except (OSError, subprocess.TimeoutExpired):
        return 1, ""


def link_query(params):
    """The query of a vscode:// link. VS Code decodes it once before the
    extension's URLSearchParams decodes it again, so it's encoded twice: else
    an & in a prompt would end it there, and a + would become a space."""
    return urlencode(params).replace("%", "%25")


def dbus_call(dest, path, method, *args):
    """Call a session-bus method via gdbus; returns the first result value or None."""
    code, out = run(["gdbus", "call", "--session", "--dest", dest, "--object-path", path,
                     "--method", method, *[str(a) for a in args]])
    if code != 0:
        return None
    for text in (out, out.replace("(true,)", "(True,)").replace("(false,)", "(False,)")):
        try:
            value = ast.literal_eval(text)
        except (ValueError, SyntaxError):
            continue
        return value[0] if isinstance(value, tuple) and value else value
    return out


def dbus_children(dest, path):
    """Names of the child objects of path (gdbus also lists path itself, as "node /path")."""
    code, out = run(["gdbus", "introspect", "--session", "--dest", dest, "--object-path", path])
    if code != 0:
        return []
    names = (line.split()[1] for line in out.splitlines()
             if line.strip().startswith("node ") and len(line.split()) > 1)
    return [n for n in names if not n.startswith("/")]


def parent_pid(pid):
    try:
        stat = Path(f"/proc/{pid}/stat").read_text(encoding="utf-8", errors="replace")
        return int(stat[stat.rfind(")") + 2:].split()[1])
    except (OSError, ValueError, IndexError):
        return 0


def proc_name(pid):
    # (errors="replace": the kernel cuts a name at 15 bytes, also inside a
    # character, and any process on the system is looked at)
    try:
        return Path(f"/proc/{pid}/comm").read_text(encoding="utf-8", errors="replace").strip()
    except OSError:
        return ""


def ancestors(pid):
    """pid, its parent, grandparent, ... up to (not including) init."""
    chain = []
    while isinstance(pid, int) and pid > 1 and pid not in chain and len(chain) < 64:
        chain.append(pid)
        pid = parent_pid(pid)
    return chain


def raise_window(pids, caption="", require=False, prefer=""):
    """Activate the window owned by the nearest of pids (preferring one whose
    title has caption; only those if require; and then one that has prefer).
    KWin does it on Plasma; without KWin, the GNOME extension does."""
    want = {"pids": pids, "caption": caption, "require": require, "prefer": prefer}
    return raise_window_kwin(want) or raise_window_gnome(want)


def place_window(caption, x, y, width, height):
    """Put the window whose title is caption (* in it: any text), of the
    program that runs this (plasmashell), at x, y (width × height): KWin does it (the chat
    pane beside the popup). One that isn't there yet is put there as it
    appears: the script stays loaded, waiting for it (KWIN_PLACE_SCRIPT)."""
    want = {"pids": ancestors(os.getppid()), "caption": caption, "x": x, "y": y, "width": width, "height": height,
            "at": int(time.time() * 1000)}
    fd, path = tempfile.mkstemp(prefix="talpy-den-", suffix=".js")
    try:
        with os.fdopen(fd, "w") as f:
            f.write(KWIN_PLACE_SCRIPT % json.dumps(want))
        dbus_call("org.kde.KWin", "/Scripting", "org.kde.kwin.Scripting.unloadScript", KWIN_PLACE_NAME)
        script_id = dbus_call("org.kde.KWin", "/Scripting", "org.kde.kwin.Scripting.loadScript", path, KWIN_PLACE_NAME)
        if not isinstance(script_id, int) or script_id < 0:
            return False
        # (KWin answers once the script has run: the window can be shown then)
        return dbus_call("org.kde.KWin", f"/Scripting/Script{script_id}", "org.kde.kwin.Script.run") is not None
    finally:
        os.unlink(path)


def raise_window_kwin(want, script=KWIN_SCRIPT):
    fd, path = tempfile.mkstemp(prefix="talpy-den-", suffix=".js")
    name = f"talpy-den-jump-{os.getpid()}"
    try:
        with os.fdopen(fd, "w") as f:
            f.write(script % json.dumps(want))
        script_id = dbus_call("org.kde.KWin", "/Scripting", "org.kde.kwin.Scripting.loadScript", path, name)
        if not isinstance(script_id, int) or script_id < 0:
            return False
        dbus_call("org.kde.KWin", f"/Scripting/Script{script_id}", "org.kde.kwin.Script.run")
        time.sleep(0.2)
        return True
    finally:
        dbus_call("org.kde.KWin", "/Scripting", "org.kde.kwin.Scripting.unloadScript", name)
        os.unlink(path)


def on_gnome():
    """Is this a GNOME session (Ubuntu's says "ubuntu:GNOME")? Plasma says "KDE"."""
    desktops = os.environ.get("XDG_CURRENT_DESKTOP", "").split(":")
    return "GNOME" in desktops and "KDE" not in desktops


def raise_hint():
    return "is the Talpy Den extension enabled?" if on_gnome() else "is KWin scripting available?"


GNOME_RAISER = ("org.gnome.Shell", "/org/gnome/Shell/Extensions/TalpyDen",
                "org.gnome.Shell.Extensions.TalpyDen.RaiseWindow")


def raise_window_gnome(want):
    """Ask the Talpy Den GNOME Shell extension to raise the window (the
    same choice as KWIN_SCRIPT); False when it isn't running."""
    dest, path, method = GNOME_RAISER
    # gdbus reads its arguments as GVariant text: a quoted string literal
    # (JSON's escapes are GVariant's too) so the JSON isn't read as a dict
    argument = json.dumps(json.dumps(want, ensure_ascii=False), ensure_ascii=False)
    return dbus_call(dest, path, method, argument) is True


# ---------------------------------------------------------------- finding the session


def find_session(home, extra_dirs, session_id, profile_dir=None):
    """(profile, live session entry or None, job record or None, job id or None).

    profile_dir (e.g. ".claude-NAME") limits the search to one profile: a chat
    shared across profiles has the same id in each."""
    every = td.discover_profiles(home, extra_dirs)
    profiles = [p for p in every if not profile_dir or td.matches_profile(p, profile_dir)]
    # A live session is looked up in every profile: after ~/.claude was
    # switched, its file can still be in the profile it started on.
    for entry, runs_on, holder in td.live_entries_all(every):
        if profile_dir and not (td.matches_profile(runs_on, profile_dir) or td.matches_profile(holder, profile_dir)):
            continue
        if session_id in (entry.get("sessionId"), entry.get("jobId")) and entry.get("kind") in td.SESSION_KINDS \
                and not entry.get("spare") and not entry.get("parkedJobId"):
            job_id = entry.get("jobId") if isinstance(entry.get("jobId"), str) else None
            return runs_on, entry, read_job(runs_on, job_id) or read_job(holder, job_id), job_id
    for profile in profiles:  # a background job whose process is gone
        try:
            dirs = [d for d in (profile.path / "jobs").iterdir() if d.is_dir()]
        except OSError:
            continue
        for d in dirs:
            job = td.read_json(d / "state.json")
            if isinstance(job, dict) and session_id in (job.get("sessionId"), d.name):
                return profile, None, job, d.name
    return None, None, None, None


def find_chat(home, extra_dirs, session_id, profile_dir=None):
    """(profile, transcript) of a chat with no session or job: the first
    profile (or the one named) that has its transcript."""
    for profile in td.discover_profiles(home, extra_dirs):
        if profile_dir and not td.matches_profile(profile, profile_dir):
            continue
        path = td.transcript_path(profile, session_id)
        if path is not None:
            return profile, path
    return None, None


def live_entries(profile):
    try:
        files = sorted((profile.path / "sessions").glob("*.json"))
    except OSError:
        return []
    entries = (td.read_json(f) for f in files)
    return [e for e in entries if isinstance(e, dict) and td.is_alive(e)]


def read_job(profile, job_id):
    if not job_id or "/" in job_id:
        return None
    job = td.read_json(profile.path / "jobs" / job_id / "state.json")
    return job if isinstance(job, dict) else None


# ---------------------------------------------------------------- terminals


def konsole_pids():
    return [int(p) for p in os.listdir("/proc") if p.isdigit() and proc_name(int(p)) == "konsole"]


def konsole_tabs(konsole_pid):
    """[(session, shell pid, foreground pid, title)] of one Konsole process."""
    service = f"org.kde.konsole-{konsole_pid}"
    tabs = []
    for session in dbus_children(service, "/Sessions"):
        path = f"/Sessions/{session}"
        title = dbus_call(service, path, "org.kde.konsole.Session.title", 1)
        tabs.append((session, dbus_call(service, path, "org.kde.konsole.Session.processId"),
                     dbus_call(service, path, "org.kde.konsole.Session.foregroundProcessId"),
                     title if isinstance(title, str) else ""))
    return tabs


def show_konsole_tab(konsole_pid, session):
    """Make the tab current in its window and raise that window."""
    service = f"org.kde.konsole-{konsole_pid}"
    for window in dbus_children(service, "/Windows"):
        if session in (dbus_call(service, f"/Windows/{window}", "org.kde.konsole.Window.sessionList") or []):
            dbus_call(service, f"/Windows/{window}", "org.kde.konsole.Window.setCurrentSession", session)
    title = dbus_call(service, f"/Sessions/{session}", "org.kde.konsole.Session.title", 1)
    return raise_window([konsole_pid], title if isinstance(title, str) else "")


def process_children():
    """{parent pid: [child pids]} for every process."""
    children = {}
    for p in os.listdir("/proc"):
        if p.isdigit():
            children.setdefault(parent_pid(int(p)), []).append(int(p))
    return children


def descendants(pid, children):
    found, stack = [], [pid]
    while stack:
        for child in children.get(stack.pop(), []):
            found.append(child)
            stack.append(child)
    return found


def find_attached_tab(job_id, name, config_dir):
    """(konsole pid, session) of a tab showing this background job, or None.

    Looks at every process in a tab, not only Konsole's foreground one: when a
    tab runs `bash -c "... claude attach ..."` (as the widget opens them), the
    foreground process is that bash and Claude runs underneath it.
    `claude attach <id>` names the job on its command line; the agent view
    (plain `claude`) doesn't register itself, but sets the tab title to the
    session name, so a claude tab of the same profile titled with it counts.
    """
    children = process_children()
    by_title = None
    for k in konsole_pids():
        for session, shell, _fg, title in konsole_tabs(k):
            if not isinstance(shell, int):
                continue
            for pid in [shell, *descendants(shell, children)]:
                if proc_name(pid) != "claude":
                    continue
                argv = proc_cmdline(pid)
                if len(argv) >= 3 and argv[1] == "attach" and argv[2] in (job_id, name):
                    return k, session
                if by_title is None and name and name in title and proc_config_dir(pid) == config_dir:
                    by_title = (k, session)
    return by_title


def claude_pids():
    return [int(p) for p in os.listdir("/proc") if p.isdigit() and proc_name(int(p)) == "claude"]


def attach_clients(job_id, name, config_dir):
    """The `claude attach` processes showing this background job, in any
    terminal: by its id, or by its name on this profile. (Once attached, one
    runs on as `claude agents`, the job it shows picked in its environment.)"""
    pids = []
    for pid in claude_pids():
        argv = proc_cmdline(pid)
        if len(argv) >= 3 and argv[1] == "attach":
            what = argv[2]
        elif len(argv) >= 2 and argv[1] == "agents":
            what = td.process_environ_value(pid, "CLAUDE_AGENTS_SELECT")
        else:
            continue
        if what == job_id or (name and what == name and proc_config_dir(pid) == config_dir):
            pids.append(pid)
    return pids


def tmux_pane_of(pid):
    """The tmux pane a process runs in, as Claude's session entries name it
    (session:@window.%pane), or "" outside tmux."""
    socket = td.tmux_socket(pid)
    try:
        env = Path(f"/proc/{pid}/environ").read_bytes().split(b"\0")
    except OSError:
        return ""
    pane = next((e[10:].decode(errors="replace") for e in env if e.startswith(b"TMUX_PANE=")), "")
    if not socket or not pane:
        return ""
    code, out = run(["tmux", "-S", socket, "display-message", "-p", "-t", pane,
                     "#{session_name}:#{window_id}.#{pane_id}"])
    return out if code == 0 else ""


def proc_cmdline(pid):
    try:
        return Path(f"/proc/{pid}/cmdline").read_bytes().decode(errors="replace").split("\0")[:-1]
    except OSError:
        return []


def proc_config_dir(pid):
    """Resolved Claude config dir a process runs with."""
    return td.process_config_dir(pid)


def konsole_tab(konsole_pid, pids):
    """Switch Konsole to the tab whose shell is one of pids; returns its title or None."""
    for session, shell, _fg, title in konsole_tabs(konsole_pid):
        if shell in pids:
            service = f"org.kde.konsole-{konsole_pid}"
            for window in dbus_children(service, "/Windows"):
                if session in (dbus_call(service, f"/Windows/{window}", "org.kde.konsole.Window.sessionList") or []):
                    dbus_call(service, f"/Windows/{window}", "org.kde.konsole.Window.setCurrentSession", session)
            return title
    return None


def tmux_client_pids(pane, socket=None):
    """Select the tmux pane (session:@window.%pane) and return the pids of
    clients showing it. socket: its tmux server's ($TMUX of the chat's
    process; a chat in `tmux -L work` isn't on the default server)."""
    session = pane.split(":", 1)[0]
    target = pane.rsplit(".", 1)[-1] if "." in pane else pane
    tmux = ["tmux", *(["-S", socket] if socket else [])]
    run([*tmux, "select-window", "-t", target])
    run([*tmux, "select-pane", "-t", target])
    code, out = run([*tmux, "list-clients", "-F", "#{client_pid} #{session_name}"])
    pids = []
    for line in out.splitlines() if code == 0 else []:
        pid, _, name = line.partition(" ")
        if name == session and pid.isdigit():
            pids.append(int(pid))
    return pids


def jump_terminal(entry, what="session"):
    pids = ancestors(entry.get("pid"))
    if not pids:
        return False, f"This {what} has no running process to show"
    shown_by = [entry.get("pid")]  # the processes a terminal shows it in
    if isinstance(entry.get("tmux"), str) and entry["tmux"]:
        shown_by = tmux_client_pids(entry["tmux"], td.tmux_socket(entry.get("pid")))
        if not shown_by:
            return False, f"This {what} runs in a tmux session no terminal shows right now: attach to it to see it"
        pids = [p for c in shown_by for p in ancestors(c)]
    if any(proc_name(p).startswith("sshd") for p in pids):
        return False, f"This {what} runs in an SSH login to this computer: there's no window here to show"
    caption, vscode = "", None
    konsole = next((p for p in pids if proc_name(p) == "konsole"), None)
    if konsole:
        title = konsole_tab(konsole, pids)
        caption = title or ""
    else:  # VS Code's integrated terminal?
        vscode = next((proc_name(p) for p in pids if proc_name(p) in VSCODE_NAMES), None)
        if vscode:
            caption = os.path.basename(entry.get("cwd") or "")
    if not raise_window(pids, caption):
        return False, f"Couldn't raise the window of this {what} ({raise_hint()})"
    terminal = next((t for t in map(td.vscode_terminal, shown_by) if t), None) if vscode else None
    if terminal and show_vscode_terminal(vscode, terminal):
        return True, f"Switched to the VS Code terminal running this {what}"
    return True, f"Switched to the terminal running this {what}"


# ---------------------------------------------------------------- sessions on SSH hosts
#
# A session that runs on an SSH host but shows here: in a VS Code window
# connected to the host (Remote-SSH), or in a terminal tab running ssh.

VSCODE_NAMES = ("code", "codium", "code-oss", "code-insiders")


def vscode_main_pids():
    """VS Code's main processes (they own its windows)."""
    pids = []
    for p in os.listdir("/proc"):
        if p.isdigit() and proc_name(int(p)) in VSCODE_NAMES:
            argv = proc_cmdline(int(p))
            if argv and not any(a.startswith("--type=") for a in argv[1:]):
                pids.append(int(p))
    return pids


def ssh_target(argv):
    """The host an ssh command line connects to, or None (proxy -W helpers too)."""
    if not argv or os.path.basename(argv[0]) != "ssh" or "-W" in argv:
        return None
    takes_value = set("BbcDEeFIiJLlmOoPpQRSWw")
    i = 1
    while i < len(argv):
        a = argv[i]
        if a == "--":
            i += 1
            break
        if a.startswith("-") and len(a) > 1:
            # flags can come in a group (-tt, -Xp 2222): the first one that
            # takes a value takes the rest of the word, or the next word
            for n, letter in enumerate(a[1:], 1):
                if letter in takes_value:
                    if n == len(a) - 1:
                        i += 1  # its value is the next word
                    break
            i += 1
            continue
        break
    if i >= len(argv):
        return None
    target = argv[i]
    # (ssh takes the user up to the last @: user names can have one)
    return target.rsplit("@", 1)[-1].split(":", 1)[0] if not target.startswith("ssh://") else target[6:].split("@")[-1].split(":")[0].split("/")[0]


def host_names(host):
    """Names a host goes by: its ~/.ssh/config alias and HostName (of
    user@host: host's too, the name its ssh goes to: ssh_target)."""
    names = {host, host.rsplit("@", 1)[-1]}
    try:
        import remote
        for h in remote.ssh_hosts():
            if h["name"] in names and h["hostname"]:
                names.add(h["hostname"])
    except Exception:
        pass
    return names


def proc_env_value(pid, name):
    """A variable (bytes name) of a process's environment, or None."""
    try:
        env = Path(f"/proc/{pid}/environ").read_bytes().split(b"\0")
    except OSError:
        return None
    return next((e[len(name) + 1:].decode(errors="replace") for e in env if e.startswith(name + b"=")), None)


def typed_in_vscode(ssh, main):
    """Is this ssh one you ran in a terminal of VS Code (main), not
    Remote-SSH's? Its shells get TERM_PROGRAM=vscode, while the extension
    host that runs Remote-SSH's ssh has VS Code's own environment; and
    Remote-SSH's has a -D, also when it shows in a terminal. No telling for
    a VS Code started from one of those terminals: it counts then."""
    argv = proc_cmdline(ssh)
    return (proc_env_value(ssh, b"TERM_PROGRAM") == "vscode" and proc_env_value(main, b"TERM_PROGRAM") != "vscode"
            and not any(a.startswith("-D") for a in argv[1:]))


def vscode_connected_to(host):
    """(VS Code's main processes with a window connected to host, the caption
    of that window): Remote-SSH's ssh to it runs under them, and its title
    says "[SSH: <name>]" with the name that ssh went to (alias or HostName).
    A container's: the Dev Containers window attached to it (vscode_in_container)."""
    if is_container(host):
        return vscode_in_container(host)
    names = host_names(host)
    children = process_children()
    mains, caption = [], f"[SSH: {host}]"
    for main in vscode_main_pids():
        target = next((t for t in (ssh_target(proc_cmdline(pid)) for pid in descendants(main, children)
                                   if proc_name(pid) == "ssh" and not typed_in_vscode(pid, main)) if t in names), None)
        if target is not None:
            mains.append(main)
            # (a window of user@host is called so, though its ssh's target is the host alone)
            caption = f"[SSH: {host if target == host.rsplit('@', 1)[-1] else target}]" if len(mains) == 1 else caption
    return mains, caption


def jump_remote_vscode(host, session_id, folder="", allow=False):
    """Show a VS Code chat that runs on an SSH host: raise the VS Code window
    connected to that host (Remote-SSH puts "[SSH: host]" in its title) and
    reveal the conversation; open VS Code on the host if none is. With no
    window connected (or attached to a container), (None, the question)
    until you said yes for that host or container (allow: you say so now;
    remote.vscode_allowed)."""
    url = "vscode://anthropic.claude-code/open?" + link_query({"session": session_id})
    opener = shutil.which("xdg-open")
    if not opener:
        return False, "xdg-open is missing; can't hand the chat's link to VS Code"
    mains, caption = vscode_connected_to(host)
    if mains:
        raise_window(mains, caption, require=True, prefer=os.path.basename(folder.rstrip("/")))
        time.sleep(0.3)  # let VS Code see its window focused, so the link opens there
        open_link(opener, url)
        return True, f"Opened the conversation in VS Code ({remote_label(host)})"
    import remote
    if not remote.vscode_allowed(host, allow):
        return None, (f"Open VS Code attached to {remote_label(host)}? Dev Containers shares your SSH agent and Git credentials with it."
                      if is_container(host) else
                      f"Open VS Code connected to {host}? Its VS Code server can read your clipboard and open links here.")
    code = next((shutil.which(n) for n in VSCODE_NAMES if shutil.which(n)), None)
    if not code:
        return False, f"This chat runs in VS Code {remote_where(host)}, and VS Code isn't installed here"
    remote_folder = remote_folder_uri(host, folder) if folder.startswith("/") else None
    args = [code, "--folder-uri", remote_folder] if remote_folder else [code, "--remote", remote_authority(host)]
    start_app(args)
    # the link once the window has connected (VS Code passes it to the extension there)
    later(lambda: open_remote_vscode_chat(host, 10, prefer=os.path.basename(folder.rstrip("/")), link=url))
    return True, f"Opening VS Code {remote_where(host)}; the chat shows once it's connected"


def jump_remote_vscode_terminal(host, terminal, folder=""):
    """Show a chat that runs in a terminal of a VS Code window connected to
    host (terminal: the process that terminal started there): raise that
    window, then have the Talpy Den extension bring the terminal up."""
    mains, caption = vscode_connected_to(host)
    # (a container on an SSH host: its window's exec runs there, out of sight; it's the window
    # connected to that host whose title names the container)
    import remote
    there = remote.place(host).host if not mains and is_container(host) else None
    if there:
        mains = vscode_connected_to(there)[0]
    none = f"This chat runs in a VS Code terminal {remote_where(host)}, and no VS Code window here is connected to it"
    if not mains:
        return False, none
    if not raise_window(mains, caption, require=True, prefer=os.path.basename(folder.rstrip("/"))):
        return False, none if there else f"Couldn't raise the VS Code window ({raise_hint()})"
    if show_vscode_terminal(proc_name(mains[0]), terminal, host):
        return True, f"Switched to the VS Code terminal running this chat {remote_where(host)}"
    return True, f"Switched to the VS Code window connected to {remote_label(host)}"


def jump_remote_terminal(host, name="", vscode_terminal=None, folder=""):
    """Switch to the terminal tab here that runs ssh to host (the one whose
    title has the session's name, if several), or to the VS Code terminal
    that runs it there (vscode_terminal: the process that terminal started)."""
    if vscode_terminal:
        return jump_remote_vscode_terminal(host, vscode_terminal, folder)
    if is_container(host):
        return jump_container_terminal(host, name)
    names = host_names(host)
    children = process_children()
    best, best_score = None, -1
    for k in konsole_pids():
        for session, shell, _fg, title in konsole_tabs(k):
            if not isinstance(shell, int):
                continue
            if not any(proc_name(pid) == "ssh" and ssh_target(proc_cmdline(pid)) in names
                       for pid in [shell, *descendants(shell, children)]):
                continue
            score = 1 + (10 if name and name in (title or "") else 0)
            if score > best_score:
                best, best_score = (k, session), score
    if best is None:
        return False, (f"This chat runs in a terminal on {host}, but no terminal here has an ssh connection "
                       f"to {host} (it may run in tmux or on another computer)")
    if not show_konsole_tab(*best):
        return False, f"Couldn't raise the terminal window ({raise_hint()})"
    return True, f"Switched to the terminal with the ssh connection to {host}"


# ---------------------------------------------------------------- chats in containers
#
# A container (remote.py's ENGINE:NAME, ENGINE:NAME@HOST) shows its running
# chats where they run here: the terminal tab whose command execs into it
# (remote.py --attach becomes the engine's exec; one on an SSH host is an
# ssh to that host running the exec there), or the VS Code window of VS
# Code's Dev Containers attached to it (its extension host runs the
# engine's exec into it, by its id).

CONTAINER_ENGINES = ("docker", "podman", "nerdctl")
EXEC_VALUE_OPTIONS = {"-u", "--user", "-e", "--env", "-w", "--workdir", "--detach-keys", "--env-file"}
ENGINE_VALUE_OPTIONS = {"-H", "--host", "-c", "--context", "--config", "-l", "--log-level", "--url",
                        "--connection", "--namespace", "-n", "--root", "--runroot"}


def container_target(argv):
    """The container (its name or id) an engine's exec command line runs
    in, or None: `docker exec -it -u vscode -e TERM web sh -c …` -> "web"."""
    if not argv or os.path.basename(argv[0]) not in CONTAINER_ENGINES:
        return None
    i = 1
    while i < len(argv) and argv[i].startswith("-"):  # (the engine's own options: --context x, -H host)
        i += 2 if argv[i] in ENGINE_VALUE_OPTIONS else 1
    if i < len(argv) and argv[i] == "container":
        i += 1
    if i >= len(argv) or argv[i] != "exec":
        return None
    i += 1
    while i < len(argv):
        a = argv[i]
        if a == "--":
            i += 1
            break
        if not a.startswith("-") or a == "-":
            break
        i += 2 if a in EXEC_VALUE_OPTIONS else 1  # (--user=x, -it: one word)
    return argv[i] if i < len(argv) else None


def unposix(command):
    """A command as talpy_den.posix() wrapped it for a login shell (sh -c
    '…', or the printf of it), unwrapped: what sh runs."""
    try:
        words = shlex.split(command)
    except ValueError:
        return command
    if words[:2] != ["sh", "-c"] or len(words) != 3:
        return command
    escaped = re.fullmatch(r'eval "\$\(printf "(.*)"\)"', words[2], re.DOTALL)
    if escaped is None:
        return words[2]
    return re.sub(rb"\\([0-7]{3})", lambda m: bytes([int(m.group(1), 8)]), escaped.group(1).encode()).decode(
        errors="replace")


def ssh_remote_command(argv):
    """The command an ssh command line runs on its host (its words after the
    host), unwrapped (unposix), or ""."""
    if ssh_target(argv) is None:
        return ""
    takes_value = set("BbcDEeFIiJLlmOoPpQRSWw")
    i = 1
    while i < len(argv):
        a = argv[i]
        if a == "--":
            i += 1
            break
        if a.startswith("-") and len(a) > 1:
            for n, letter in enumerate(a[1:], 1):
                if letter in takes_value:
                    if n == len(a) - 1:
                        i += 1
                    break
            i += 1
            continue
        break
    return unposix(" ".join(argv[i + 1:]))


def container_names(ident):
    """(the place of a container id, the names it goes by in an exec: its
    name, its id and short id when known from its last listing)."""
    import remote
    p = remote.place(ident)
    names = {p.name}
    saved = td.read_json(remote.containers_file())
    users = saved.get("users") if isinstance(saved, dict) and isinstance(saved.get("users"), dict) else {}
    known = users.get(ident)
    cid = known.get("cid") if isinstance(known, dict) else None
    if isinstance(cid, str) and re.fullmatch(r"[0-9a-f]{12,64}", cid):
        names.update({cid, cid[:12]})
    return p, names


def runs_in_container(pid, p, names, children=None):
    """Whether process pid (or one under it) execs into the container: here,
    or (one on an SSH host) over ssh to its host."""
    procs = [pid, *descendants(pid, children)] if children is not None else [pid]
    for proc in procs:
        argv = proc_cmdline(proc)
        if p.host is None:
            if container_target(argv) in names:
                return True
        elif proc_name(proc) == "ssh" and ssh_target(argv) in host_names(p.host):
            try:
                inner = shlex.split(ssh_remote_command(argv))
            except ValueError:
                continue
            if container_target(inner) in names:
                return True
    return False


def jump_container_terminal(ident, name=""):
    """Switch to the terminal tab here running a chat in the container
    ident (the one whose title has the chat's name, if several)."""
    p, names = container_names(ident)
    children = process_children()
    best, best_score = None, -1
    for k in konsole_pids():
        for session, shell, _fg, title in konsole_tabs(k):
            if not isinstance(shell, int) or not runs_in_container(shell, p, names, children):
                continue
            score = 1 + (10 if name and name in (title or "") else 0)
            if score > best_score:
                best, best_score = (k, session), score
    if best is None:
        return False, (f"This chat runs in a terminal in {p.label}, but no terminal here is open in it "
                       f"(it may run in tmux there, or in a terminal of its own)")
    if not show_konsole_tab(*best):
        return False, f"Couldn't raise the terminal window ({raise_hint()})"
    return True, f"Switched to the terminal in {p.label}"


def vscode_in_container(ident):
    """(VS Code's main processes with a Dev Containers window attached to
    the container ident, the caption its title has): its extension host runs
    the engine's exec into it. One on an SSH host is the window's there, out
    of sight: its title says the container's name."""
    p, names = container_names(ident)
    children = process_children()
    mains = []
    if p.host is None:
        mains = [main for main in vscode_main_pids()
                 if any(container_target(proc_cmdline(pid)) in names for pid in descendants(main, children))]
    return mains, f"({p.name})"


def container_authority(ident):
    """VS Code's address of a container (Dev Containers' attached-container:
    the container's name in hex JSON; one on an SSH host: through it)."""
    import remote
    p = remote.place(ident)
    config = json.dumps({"containerName": "/" + p.name}, separators=(",", ":")).encode().hex()
    return f"attached-container+{config}" + (f"@ssh-remote+{p.host}" if p.host else "")


def container_folder_uri(ident, folder):
    return f"vscode-remote://{container_authority(ident)}{urllib.parse.quote(folder)}"


def is_container(ident):
    import remote
    try:
        return remote.place(ident).container
    except ValueError:
        return False


def jump_vscode(entry):
    ok, message = open_in_vscode(entry, CLAUDE_CODE_LINK + "open?" + link_query({"session": entry.get("sessionId", "")}))
    return ok, "Opened the conversation in VS Code" if ok else message


CLAUDE_CODE_LINK = "vscode://anthropic.claude-code/"


def open_in_vscode(entry, url):
    """Open a vscode:// link in the VS Code window of a chat's session entry:
    VS Code opens a link in the window focused last, so that one's raised
    first. (ok, message)"""
    pids = ancestors(entry.get("pid"))
    folder = os.path.basename(entry.get("cwd") or "")
    raise_window(pids, folder)  # VS Code titles end with "<folder> - Visual Studio Code"
    time.sleep(0.3)  # let VS Code see its window focused, so the link opens there
    opener = shutil.which("xdg-open")
    if not opener:
        return False, "xdg-open is missing; can't hand the chat's link to VS Code"
    open_link(opener, url)
    return True, ""


def open_vscode_link(home, extra_dirs, session_id, link, profile_dir=None):
    """Open a link of Claude Code's (a reply's: pane.py --send) in the VS Code
    window that runs the chat session_id (open_in_vscode; profile_dir's, with
    it open on two accounts), not in whichever was used last. (ok, message)"""
    if not link.startswith(CLAUDE_CODE_LINK):
        return False, "Not a link of Claude Code's"
    entry = (td.find_chat_entry(home, extra_dirs, session_id, profile_dir) or td.find_chat_entry(home, extra_dirs, session_id)) \
        if td.valid_id(session_id or "") else None
    return open_in_vscode(entry or {}, link)


# VS Code has no way to show one of its terminals from outside (and leaves it
# hidden when you closed the panel); the Talpy Den extension does it for
# this link, in the window it reaches: the one focused last.
TERMINAL_LINK = "vscode://wzaielamri.talpy-den/terminal"


def show_vscode_terminal(code, terminal, host=None):
    """Have the VS Code window just raised bring up its terminal whose
    process is terminal (on host, for a window connected to it). False when
    that needs a Talpy Den extension it hasn't (code: VS Code's command)."""
    opener = shutil.which("xdg-open")
    if not opener or not status_extension_since(code, STATUS_EXTENSION_TERMINALS):
        return False
    time.sleep(0.3)  # let VS Code see its window focused, so the link opens there
    link = TERMINAL_LINK + "?" + link_query({"pid": terminal, **({"host": host} if host else {})})
    open_link(opener, link)
    return True


# Shell commands for a profile (they live in the backend, which remote hosts run too)
service_config_dir = td.service_config_dir
job_config_dir = td.job_config_dir
config_dir_value = td.config_dir_value
folder_trusted = td.folder_trusted
claude_command = td.claude_command
attach_command = td.attach_command
resume_command = td.resume_command
short_folder = td.short_folder


def kde_terminal():
    """The terminal picked in System Settings > Default Applications, as the
    words of its command line; [] when that's Konsole or nothing is set."""
    path = Path(os.environ.get("XDG_CONFIG_HOME") or Path.home() / ".config") / "kdeglobals"
    try:
        lines = path.read_text(errors="replace").splitlines()
    except OSError:
        return []
    group = ""
    for line in lines:
        line = line.strip()
        if line.startswith("["):
            group = line
        elif group == "[General]" and line.startswith("TerminalApplication="):
            try:
                words = shlex.split(line.split("=", 1)[1])
            except ValueError:
                return []
            return [] if not words or Path(words[0]).name == "konsole" else words
    return []


def scope_prefix(name):
    """systemd-run options that start a program in a systemd scope of its own
    (named after it), or [] where that isn't possible.

    The widget runs inside plasmashell, so whatever it starts lands in
    plasmashell's systemd group, and restarting plasmashell (by hand, after an
    update or a crash) stops every process in that group: a chat running in a
    terminal the widget opened would be killed. KDE starts apps in scopes of
    their own for the same reason.
    """
    run = shutil.which("systemd-run")
    runtime = os.environ.get("XDG_RUNTIME_DIR") or f"/run/user/{os.getuid()}"
    if not run or not os.path.exists(os.path.join(runtime, "systemd", "private")):
        return []  # no systemd user manager here
    base = [run, "--user", "--scope", "--quiet", "--collect"]
    try:  # make sure it works now: if it failed later, the program wouldn't start at all
        if subprocess.run(base + ["--", "true"], stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL,
                          stderr=subprocess.DEVNULL, timeout=5).returncode != 0:
            return []
    except (OSError, subprocess.TimeoutExpired):
        return []
    unit = f"app-talpyden-{re.sub(r'[^A-Za-z0-9_.]', '_', name)}-{os.urandom(4).hex()}.scope"
    return base + [f"--unit={unit}", "--"]


def user_path():
    """Your own PATH, as it was, where the core gave the helpers another one
    (td.USER_PATH, helperEnv: PATH's absolute folders alone, so nothing a
    helper starts by name comes from its working folder); else None: the
    helpers run on yours (the widget, or yours was that already)."""
    return os.environ.get(td.USER_PATH)


def user_env():
    """The environment for a program you then use yourself (a terminal, VS
    Code, a link's app): td.user_environ, so the command a terminal runs and
    your shell after it find programs as you would; None where the helpers
    run on yours already (user_path: started as before)."""
    return None if user_path() is None and td.USER_UMASK not in os.environ else td.user_environ()


def open_link(opener, link):
    """Hand link to opener (xdg-open), with your environment and umask: the
    program it opens may be started by it."""
    with td.your_umask():
        subprocess.Popen([opener, link], stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
                         start_new_session=True, env=user_env())


def start_app(args, cwd=None):
    """Start a program that lives on by itself (a terminal, VS Code), in a
    systemd scope of its own where possible (see scope_prefix), on your own
    PATH (user_env) and with your umask. The program itself is looked up on
    the helper's."""
    env = user_env()
    if env is not None:
        args = [shutil.which(args[0]) or args[0]] + list(args[1:])
    prefix = scope_prefix(Path(args[0]).name)
    with td.your_umask():
        subprocess.Popen(prefix + list(args), cwd=cwd, stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL,
                         stderr=subprocess.DEVNULL, start_new_session=True, env=env)


def remote_folder_uri(host, folder):
    """VS Code's address of a folder on an SSH host or in a container (# ? %
    and spaces in a folder name would end or change it)."""
    return f"vscode-remote://{remote_authority(host)}{urllib.parse.quote(folder)}"


def remote_authority(host):
    """VS Code's remote of an SSH host (Remote-SSH) or a container (Dev Containers)."""
    return container_authority(host) if is_container(host) else f"ssh-remote+{host}"


def remote_caption(host):
    """What the title of a VS Code window connected to host has."""
    if is_container(host):
        import remote
        return f"({remote.place(host).name})"
    return f"[SSH: {host}]"


def remote_label(host):
    import remote
    return remote.label(host)


def remote_where(host):
    """on HOST, in foo (a container), in foo on HOST."""
    import remote
    return remote.where(host)


def open_terminal(cwd, command):
    """Open a terminal window running command, then an interactive shell.

    The command goes on the terminal's command line: Konsole refuses to have
    commands typed into its tabs over DBus ("security sensitive DBus API is
    disabled"). The trap keeps Ctrl+C from closing the window, and leaving
    Claude drops to a normal shell in the same window. The desktop's own
    terminal where it's known (terminal_args), else one any desktop may
    have. The terminal gets a systemd scope of its own (start_app), so
    restarting plasmashell doesn't kill the chat in it.
    """
    cwd = cwd if cwd and os.path.isdir(cwd) else str(Path.home())
    # The commands are POSIX shell: sh runs them whatever your shell is
    # (fish, nushell…), and then your shell takes over the window
    yours = os.environ.get("SHELL") or "/bin/bash"
    script = f"trap : INT; {command}; exec {shlex.quote(yours)}"
    args = terminal_args("/bin/sh", cwd, script)
    if not args:
        return False
    start_app(args, cwd=cwd)
    return True


def desktops():
    """The desktops XDG_CURRENT_DESKTOP names, in lower case (Ubuntu's GNOME
    says "ubuntu:GNOME", Cinnamon "X-Cinnamon")."""
    return [d.strip().lower() for d in os.environ.get("XDG_CURRENT_DESKTOP", "").split(":") if d.strip()]


# GNOME's terminals, the default first (xdg-terminal-exec runs the one you
# picked), each with the option after which its command line follows
GNOME_TERMINALS = (("xdg-terminal-exec", []), ("ptyxis", ["--new-window", "--"]),
                   ("gnome-terminal", ["--window", "--"]), ("kgx", ["--"]))

# Other desktops' own terminals (by their XDG_CURRENT_DESKTOP name), the same
# way: Xfce's, Cinnamon's (GNOME's terminal), MATE's, and Sway's default (foot)
DESKTOP_TERMINALS = {"xfce": (("xfce4-terminal", ["-x"]),), "x-cinnamon": (("gnome-terminal", ["--window", "--"]),),
                     "mate": (("mate-terminal", ["-x"]),), "sway": (("foot", []),)}

# The terminals any desktop may have, tried after its own: the one you
# picked (xdg-terminal-exec; Debian's x-terminal-emulator), then Konsole
# (None: its own options), GNOME's and xterm
ANY_TERMINALS = (("xdg-terminal-exec", []), ("x-terminal-emulator", ["-e"]), ("konsole", None),
                 ("gnome-terminal", ["--window", "--"]), ("xterm", ["-e"]))


def terminal_args(shell, cwd, script):
    """open_terminal's command line, or None without a terminal: the one
    picked in Plasma's System Settings, else Konsole, on Plasma (any other
    gets `-e`, as KDE does); GNOME's on GNOME; another desktop's own where
    it's known (DESKTOP_TERMINALS); then any of ANY_TERMINALS."""
    line = [shell, "-c", f"cd {shlex.quote(cwd)} && {script}"]
    names = desktops()
    if on_gnome():
        own = GNOME_TERMINALS
    elif "kde" in names:
        chosen = kde_terminal()
        if chosen and shutil.which(chosen[0]):
            return chosen + ["-e", *line]
        own = (("konsole", None),)
    else:
        own = next((DESKTOP_TERMINALS[n] for n in names if n in DESKTOP_TERMINALS), ())
    for name, options in (*own, *ANY_TERMINALS):
        path = shutil.which(name)
        if not path:
            continue
        if options is None:  # (Konsole starts in the folder itself)
            return [path, "--workdir", cwd, "-e", shell, "-c", script]
        return [path, *options, *line]
    return None


# ---------------------------------------------------------------- finding claude
#
# The desktop session's PATH often lacks claude's folder (~/.local/bin, an
# npm or nvm folder): installers add it in shell startup files the desktop
# never reads. So past PATH, claude is looked for where it's usually
# installed, and then on the PATH your login shell sets up.

NO_CLAUDE = ("Can't find the claude command: it isn't on the desktop's PATH, in ~/.local/bin or npm's or nvm's "
             "folders, on your login shell's PATH, nor in VS Code's Claude Code extension. Add its folder to PATH in "
             f"~/.profile, then log in again, or install Claude Code ({td.CLAUDE_INSTALL_PAGE})")


def claude_path(home):
    """Full path of the claude command, or None."""
    found = shutil.which("claude") or td.find_claude(home, ask_shell=True)
    return found if found != "claude" else None


def claude_in_terminal(home):
    """How a terminal we open runs claude: by name when it's on the PATH the
    terminal gets (yours, user_env: in one of its absolute folders), else by
    its full path; None if there's none."""
    yours = user_path()
    if yours is None:
        on_its_path = shutil.which("claude")
    else:
        on_its_path = shutil.which("claude", path=os.pathsep.join(d for d in yours.split(os.pathsep) if os.path.isabs(d)))
    return "claude" if on_its_path else claude_path(home)


def jump_job(profile, job_id, job, name, home=None):
    # A terminal already showing the job: bring that one up instead of
    # attaching a second client.
    for entry in live_entries(profile):
        if entry.get("parkedJobId") == job_id:
            return jump_terminal(entry, "background job")
    tab = find_attached_tab(job_id, name, profile.path.resolve())
    if tab and show_konsole_tab(*tab):
        return True, "Switched to the terminal showing this background job"
    # one attached in another terminal (VS Code's, GNOME's, a tmux pane)
    for pid in attach_clients(job_id, name, profile.path.resolve()):
        ok, message = jump_terminal({"pid": pid, "cwd": (job or {}).get("cwd"), "tmux": tmux_pane_of(pid)},
                                    "background job")
        if ok:
            return ok, message
    claude = claude_in_terminal(home or Path.home())
    if claude is None:
        return False, NO_CLAUDE
    if not open_terminal((job or {}).get("cwd"), attach_command(profile, job_id, home, job, claude)):
        return False, "No terminal found to open the background job in"
    return True, "Opened the background job in a terminal"


def kept_options(home, extra_dirs, session_id, profile):
    """claude's options for a chat on several accounts, to reopen as it last ran on any of them (td.kept_options)."""
    return td.kept_options(home, td.discover_profiles(home, extra_dirs), session_id, profile)


def resume_chat(profile, path, session_id, home, options=()):
    """Open a terminal that reopens a finished chat with `claude --resume` (options: more of claude's)."""
    claude = claude_in_terminal(home)
    if claude is None:
        return False, NO_CLAUDE
    folder = td.chat_folder(path)
    if not open_terminal(folder, resume_command(profile, session_id, home, folder, claude, options=options)):
        return False, "No terminal found to reopen the chat in"
    return True, "Reopened the chat in a terminal"


def jump(home, extra_dirs, session_id, profile_dir=None):
    profile, entry, job, job_id = find_session(home, extra_dirs, session_id, profile_dir)
    if profile is None:
        chat_profile, path = find_chat(home, extra_dirs, session_id, profile_dir)
        if chat_profile is not None:
            return resume_chat(chat_profile, path, session_id, home, kept_options(home, extra_dirs, session_id, chat_profile))
        return False, "That chat isn't running anymore"
    if entry is not None and entry.get("kind") == "interactive":
        if entry.get("entrypoint") == "claude-vscode":
            return jump_vscode(entry)
        return jump_terminal(entry)
    if job_id:
        name = (entry or {}).get("name") or (job or {}).get("name") or ""
        return jump_job(profile, job_id, job, name if isinstance(name, str) else "", home)
    return False, "Don't know how to open this chat"


# ---------------------------------------------------------------- a chat by its id in the jobs file
#
# jump.py --job ID: another program (Talpy Den Display, a desk screen) brings up a chat it read in the jobs file
# (place_jobs: "[<host>:]<profile>/<id>/<kind>[/<more>]"), doing what a click on its row in the widget does. The id
# comes from outside, so nothing of it becomes a command, an option or a path: it must have the shape place_jobs
# writes, in the few characters that can be in it (JOB_ID: no blank, quote, shell or glob character), and be one of
# the jobs file's; then it's only compared with what Talpy Den lists (a profile's name, a host's last answer). What
# runs is what a click runs, and a question Talpy Den asks first (VS Code on a host) is never answered for you.

JOB_ID_MAX = live.JOB_ID_MAX
JOB_ID = live.JOB_ID   # (one rule: the open requests' taker checks the same)
JOB_KINDS = ("live", "job", "chat")
JOB_NOT_LISTED = "That chat isn't listed anymore"
JOB_VSCODE_ASKS = "Open it from Talpy Den first: it asks before connecting VS Code"


def job_id_ok(job_id):
    """Whether job_id has a jobs file id's shape, [<host>:]<profile>/<id>/<kind>[/shared], in letters, digits and
    _ . @ : + - only (no blank, quote, backslash, shell or glob character), at most JOB_ID_MAX, without ".." and not
    starting with "-"."""
    return (isinstance(job_id, str) and len(job_id) <= JOB_ID_MAX and JOB_ID.fullmatch(job_id) is not None
            and ".." not in job_id and not job_id.startswith("-"))


def listed_jobs(home):
    """The jobs file's jobs by id (place_jobs, publish_jobs): what --job may bring up."""
    data = td.read_json(td.jobs_file_path(home, td.cache_dir(home)))
    jobs = data.get("jobs") if isinstance(data, dict) else None
    return {j["id"]: j for j in jobs if isinstance(j, dict) and isinstance(j.get("id"), str)} if isinstance(jobs, list) else {}


# A chat's Talpy Chat window (ChatPane.qml's title; no translations are shipped), found by KWin's window search: its
# krunner interface answers which windows have a text in their title, and activates the one asked for.
TALPY_CHAT_TITLE = "{} \u2014 Talpy Chat"
KWIN_WINDOWS = ["gdbus", "call", "--session", "--dest", "org.kde.KWin", "--object-path", "/WindowsRunner", "--method"]
KWIN_MATCH = re.compile(r"""\('(\d+_\{[0-9A-Fa-f-]+\})', (?:'((?:[^'\\]|\\.)*)'|"((?:[^"\\]|\\.)*)")""")


def window_matches(text):
    """[(id, title)] of the windows whose title has text, as KWin's window search finds them; [] without KWin."""
    code, out = run([*KWIN_WINDOWS, "org.kde.krunner1.Match", text])
    if code != 0:
        return []
    return [(m.group(1), re.sub(r"\\(.)", r"\1", m.group(2) if m.group(2) is not None else m.group(3)))
            for m in KWIN_MATCH.finditer(out)]


def raise_talpy_chat(name):
    """Bring the chat named name's Talpy Chat window to the front if it's open (its title exactly, or with the
    " <2>" KWin adds to a title that's taken); False if none is (or no KWin to ask)."""
    if not isinstance(name, str) or not name:
        return False
    want = TALPY_CHAT_TITLE.format(name)
    for window, title in window_matches(want):
        if title == want or re.fullmatch(re.escape(want) + r" <\d+>", title):
            return run([*KWIN_WINDOWS, "org.kde.krunner1.Run", window, ""])[0] == 0
    return False


def shared_extra_dirs(home):
    """The extra Claude folders the widgets were given (their shared settings' extraConfigDirs), as a click there
    passes them on with --config-dir."""
    shared = td.shared_settings(td.cache_dir(home)) or {}
    dirs = (shared.get("values") or {}).get("extraConfigDirs")
    return [d.strip() for d in dirs.split(",") if d.strip()] if isinstance(dirs, str) else []


def listed_host_session(job_id):
    """(host, session) of the SSH host's or container's chat whose jobs file id is job_id, from the hosts' last
    answers (only files whose name is a host name); None if none lists it."""
    import remote
    try:
        names = [f.stem for f in td.host_answers(td.cache_dir(Path.home())).glob("*.json")]
    except OSError:
        return None
    hosts = []
    for name in names:
        try:
            host = remote.check_host(name)
        except ValueError:
            continue
        if job_id.startswith(host + ":"):
            hosts.append(host)
    for host, saved in remote.last_answers(hosts).items():
        result = saved["answer"].get("result")
        for g in result.get("groups") or [] if isinstance(result, dict) else []:
            for s in g.get("sessions") or [] if isinstance(g, dict) else []:
                if isinstance(s, dict) and host + ":" + str(s.get("key") or "") == job_id:
                    return host, s
    return None


def show_host_session(host, session):
    """What a click on a host's chat does (the widget's remoteShow): its open command in a terminal (ssh to it),
    else its VS Code window, else the terminal here with the connection."""
    import remote
    folder = session.get("cwd") if isinstance(session.get("cwd"), str) else ""
    if isinstance(session.get("openCommand"), str) and session["openCommand"]:
        return remote.open_remote(host, session["openCommand"])
    if session.get("entrypoint") == "claude-vscode":
        if not td.valid_id(session.get("sessionId")):
            return False, JOB_NOT_LISTED
        ok, message = jump_remote_vscode(host, session["sessionId"], folder)
        return (False, JOB_VSCODE_ASKS) if ok is None else (ok, message)
    term = session.get("vscodeTerminal")
    term = int(term) if isinstance(term, (int, float)) and not isinstance(term, bool) else None
    name = session.get("name") if isinstance(session.get("name"), str) else ""
    return jump_remote_terminal(host, name, term, folder)


# A chat whose Talpy Chat window isn't open: Talpy Den's own front end does what a click on its row does (its
# Talpy Chat window, or its terminal, as its settings say). --job leaves it a request, a file of its own
# (live.OPEN_NAME, the id and the time only) in $XDG_RUNTIME_DIR/talpy-den/opens, and waits for it to be taken: the
# widget (live.py --opens offers it) takes it at once if it lists the chat, VS Code's leading window after 0.8 s
# when no widget did. Nobody takes it in time: --job takes its own back, so no window pops up later, and does it
# itself. Without a widget or a VS Code window running, there's no request and no wait.
OPEN_WAIT_S = 3.0
OPEN_LOOK_S = 0.05
TAKER_FRESH_MS = 60_000   # a widget whose last check is older than this (or 3 of its intervals) isn't running


def taker_alive(home):
    """Whether a Talpy Den front end that takes open requests runs: a widget that checked lately (instances.json),
    or the VS Code window that speaks for all (its leader file names a running process)."""
    cache, now = td.cache_dir(home), time.time() * 1000
    widgets = td.own_json(cache / "instances.json")
    for w in widgets.values() if isinstance(widgets, dict) else []:
        seen, every = (td.number(w.get("seen")), td.number(w.get("interval"))) if isinstance(w, dict) else (None, None)
        if seen is not None and now - seen <= max(TAKER_FRESH_MS, 3 * (every or 0)):
            return True
    leader = td.own_json(cache / "vscode-notify.json")
    pid = leader.get("pid") if isinstance(leader, dict) else None
    if isinstance(pid, int) and not isinstance(pid, bool) and pid > 0:
        try:
            os.kill(pid, 0)   # (no signal: only whether it's there)
            return True
        except PermissionError:
            return True
        except (OSError, OverflowError):   # (a number no process can have: a broken file)
            return False
    return False


def request_open(job_id):
    """Leave a request to bring up job_id: (its folder, its file's name), or None (no private folder for it).
    Written whole (a new file renamed into place), only you can read it."""
    folder = live.open_dir()
    if folder is None:
        return None
    name = "req-%s.json" % os.urandom(8).hex()
    tmp = os.path.join(folder, "tmp-%d-%s.json" % (os.getpid(), os.urandom(4).hex()))
    try:
        fd = os.open(tmp, os.O_WRONLY | os.O_CREAT | os.O_EXCL | getattr(os, "O_NOFOLLOW", 0), 0o600)
        with os.fdopen(fd, "w") as f:
            json.dump({"id": job_id, "at": int(time.time() * 1000)}, f)
        os.replace(tmp, os.path.join(folder, name))
    except OSError:
        try:
            os.unlink(tmp)
        except OSError:
            pass
        return None
    return folder, name


def offer_open(home, job_id):
    """Whether Talpy Den's front end took the request to bring up job_id in time (it takes it only if it lists that
    chat, and then does what a click on its row does); False: none did, and this request (only this one) is taken
    back."""
    if not taker_alive(home):
        return False
    made = request_open(job_id)
    if made is None:
        return False
    folder, name = made
    deadline = time.time() + OPEN_WAIT_S
    while time.time() < deadline:
        if not os.path.lexists(os.path.join(folder, name)):
            return True
        time.sleep(OPEN_LOOK_S)
    taken_back, _ = live.take_open(folder, name, time.time())
    return not taken_back   # (taken by a front end at the last moment: that one brings it up)


def jump_job_id(home, extra_dirs, job_id):
    """jump.py --job: bring up the chat whose jobs file id is job_id, as a click on its row does; (ok, message)."""
    if not job_id_ok(job_id):
        return False, "Not a chat id"
    listed = listed_jobs(home)
    if job_id not in listed:
        return False, JOB_NOT_LISTED
    # Open in its Talpy Chat window: that window, where you read it (not a new terminal on it).
    # What a click on its row in Talpy Den does, done by Talpy Den itself while it runs (an open Talpy Chat window
    # brought up with the cursor in its reply box); else its Talpy Chat window raised by KWin, if one is open.
    if offer_open(home, job_id):
        return True, "Opened in Talpy Den"
    if raise_talpy_chat(listed[job_id].get("name")):
        return True, "Switched to its Talpy Chat window"
    found = listed_host_session(job_id)
    if found:
        return show_host_session(*found)
    profile, sid, kind, *more = job_id.split("/")
    if ":" in profile or kind not in JOB_KINDS or more not in ([], ["shared"]) or not td.valid_id(sid):
        return False, JOB_NOT_LISTED  # (a host's that none lists, or not an id place_jobs writes)
    # The profile by its name only (never as a path), as Talpy Den found it.
    if not any(profile in (p.key, p.dirname) for p in td.discover_profiles(home, extra_dirs)):
        return False, JOB_NOT_LISTED
    return jump(home, extra_dirs, sid, profile)


def stop(home, extra_dirs, session_id, profile_dir=None, busy=False):
    """Stop a background session with `claude stop`, or a chat in a terminal
    or VS Code (its process quits; only an idle one unless busy). Either way
    the conversation is kept."""
    profile, entry, job, job_id = find_session(home, extra_dirs, session_id, profile_dir)
    if profile is None:
        return False, "That chat isn't running anymore"
    if not job_id:
        if entry is not None and entry.get("kind") == "interactive":
            return td.stop_chat(entry, busy_ok=busy, path=td.transcript_path(profile, entry.get("sessionId")))
        return False, "Only background chats and chats with a process can be stopped here"
    claude = claude_path(home)
    if not claude:
        return False, NO_CLAUDE
    return td.stop_background(profile, job_id, job, home, claude)


def stop_keep_off(home, extra_dirs, session_id, chat_id, profile_dir=None, busy=False):
    """Stop a chat that keeps going (stop) and turn Keep going off for it
    (keep_off), both under keep.json's lock: the copy that looks after the
    chats that keep going can't queue it again in between, and Keep going
    stays on when it wasn't stopped."""
    done = {}

    def change(data):
        done["ok"], done["message"] = stop(home, extra_dirs, session_id, profile_dir, busy)
        had = done["ok"] and any(k["chat"] == chat_id and not k["host"] for k in data["chats"])
        if had:
            data["chats"] = [k for k in data["chats"] if not (k["chat"] == chat_id and not k["host"])]
        return had
    td.change_keep(td.cache_dir(home), change)
    if not done["ok"]:
        return False, done["message"]
    _, off = keep_off(home, extra_dirs, chat_id)  # (off already: what's still queued for it, in words)
    return True, f"{done['message'].rstrip('.')}. {off}"


def interrupt(home, extra_dirs, session_id, profile_dir=None):
    """Interrupt a working chat in tmux (Ctrl+C in its pane), or a background
    one (Esc through Claude's background service: td.interrupt_background);
    it stays open."""
    profile, entry, _job, job_id = find_session(home, extra_dirs, session_id, profile_dir)
    if profile is None or entry is None:
        return False, "That chat isn't running anymore"
    if job_id:
        return td.interrupt_background(profile, entry)
    return td.interrupt_chat(entry)


def save_settings(home, values_json, by, unless_default=False):
    """Save a widget's settings for its other copies (talpy_den: several widgets at once)."""
    try:
        values = json.loads(values_json)
    except ValueError:
        return False, "The settings aren't JSON"
    if not isinstance(values, dict):
        return False, "The settings aren't a JSON object"
    return td.save_shared_settings(td.cache_dir(home), by, values, int(time.time() * 1000), unless_default)


class Task:
    """What a new chat starts with: your text and the plan it's about (the
    account's plan called slug), if any; and the model, reasoning effort and
    permission mode it runs with (None: Claude's own defaults)."""

    def __init__(self, text="", plan=None, plan_profile=None, model=None, effort=None, mode=None):
        self.text, self.plan, self.plan_profile = text or "", plan, plan_profile
        self.model, self.effort, self.mode = model or None, effort or None, mode or None

    def __bool__(self):
        return bool(self.text.strip() or self.plan)

    def options(self, home=None):
        """claude's options for its model, effort and permission mode; ValueError for a wrong one.
        A task naming a picture pasted into it (with home) gets the pictures' folder."""
        return td.chat_options(self.model, self.effort, self.mode) + (td.picture_options(home, self.text) if home else [])

    def prompt(self, home, profiles, fits=None):
        """Its first prompt (its plan cut until fits(prompt), see
        talpy_den.task_prompt); ValueError if its plan is gone."""
        path = None
        if self.plan:
            path = td.find_plan(profiles, self.plan, self.plan_profile, home)
            if path is None:
                raise ValueError("That plan isn't there anymore")
        return td.task_prompt(self.text, path, home, fits)


NO_TASK = Task()


def new_chat(home, extra_dirs, dirname, folder=None, task=NO_TASK):
    """Open a terminal with a new interactive chat on one profile (e.g.
    .claude-NAME); with a task, that's its first prompt, sent at once."""
    profiles = td.discover_profiles(home, extra_dirs)
    profile = next((p for p in profiles if td.matches_profile(p, dirname)), None)
    if profile is None:
        return False, f"No Claude profile called {dirname}"
    claude = claude_in_terminal(home)
    if claude is None:
        return False, NO_CLAUDE
    folder = folder if folder and os.path.isdir(folder) else str(home)
    prompt = task.prompt(home, profiles) if task else ""
    options = task.options(home)
    command = (td.task_command(profile, prompt, home, claude, options) if prompt
               else td.new_chat_command(profile, home, claude, options))
    if not open_terminal(folder, command):
        return False, "No terminal found to open the chat in"
    return True, f"Opened a new {profile.label} chat in {td.short_path(folder, home)}"


def new_chat_background(home, extra_dirs, dirname, folder=None, task=NO_TASK):
    """Start a task as a background session on one profile, in folder: (ok, message), ok None where nobody knows whether
    it started."""
    profiles = td.discover_profiles(home, extra_dirs)
    profile = next((p for p in profiles if td.matches_profile(p, dirname)), None)
    if profile is None:
        return False, f"No Claude profile called {dirname}"
    claude = claude_path(home)
    if claude is None:
        return False, NO_CLAUDE
    if not task:
        return False, "Write what Claude should do first"
    folder = folder if folder and os.path.isdir(folder) else str(home)
    # in a systemd scope of its own: Claude's background service may start
    # with it, and must outlive a restart of the desktop shell (start_app)
    ok, message, _job = td.start_background(profile, folder, task.prompt(home, profiles), home, claude,
                                            prefix=scope_prefix("claude"), options=task.options(home))
    return ok, td.may_have_started(message)["message"] if ok is None else message


def choose_folder(title, start):
    """Ask for a folder in the desktop's folder dialog (KDE's, else GTK's;
    on GNOME GTK's first), opening at start: (folder, "") or, cancelled or
    failed, (None, error or "")."""
    kde = ["kdialog", "--title", title, "--getexistingdirectory", str(start)]
    gtk = ["zenity", "--file-selection", "--directory", "--title", title, f"--filename={start}/"]
    args = next((a for a in ([gtk, kde] if on_gnome() else [kde, gtk]) if shutil.which(a[0])), None)
    if args is None:
        return None, f"No folder dialog found (install {'zenity' if on_gnome() else 'kdialog'})"
    r = subprocess.run(args, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, text=True)
    folder = r.stdout.strip()
    if r.returncode != 0 or not folder:
        return None, ""
    return folder, ""


def choose_files(title, start):
    """Files picked in the desktop's file dialog (KDE's, else GTK's; on GNOME
    GTK's first), opening at start: (paths, "") or (None, error); none
    picked (cancelled): ([], "")."""
    kde = ["kdialog", "--title", title, "--multiple", "--separate-output", "--getopenfilename", str(start)]
    gtk = ["zenity", "--file-selection", "--multiple", "--separator=\n", "--title", title, f"--filename={start}/"]
    args = next((a for a in ([gtk, kde] if on_gnome() else [kde, gtk]) if shutil.which(a[0])), None)
    if args is None:
        return None, f"No file dialog found (install {'zenity' if on_gnome() else 'kdialog'})"
    r = subprocess.run(args, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, text=True)
    if r.returncode != 0:
        return [], ""
    return [p for p in r.stdout.split("\n") if p.strip() and os.path.isfile(p)], ""


def pick_files(home, start):
    """--pick-files: (ok, message, {"paths"}) of the files to attach to a reply."""
    folder = start if start and os.path.isdir(start) else str(home)
    paths, error = choose_files("Attach to your reply", folder)
    if paths is None:
        return False, error, {}
    return True, "", {"paths": paths}


def shown_name(folder, home):
    """A folder's path for a question to answer, what breaks, reorders or
    hides text written as escapes (td.show_controls): a name may hold line
    breaks, and one you downloaded could say the question's answer itself, and
    push the rest of it out of sight."""
    return td.show_controls(td.short_folder(folder, home))


def trust_question(place, folder, home):
    """What to ask before a folder is trusted for Claude from here
    (td.trust_place's facts), in the words of Claude's own question."""
    def named(f):  # (in quotes only the end closes: what a name says is never read as Talpy Den's words)
        return "“" + shown_name(f, home).replace("”", "\\u201d") + "”"
    lines = [f"Claude doesn't trust {named(folder)} yet, and a chat in Talpy Chat runs in the background, "
             "where Claude can't ask you.",
             "Is this a project you created or one you trust? Trusting it lets Claude Code read, edit and run files there, "
             "and the folder's own Claude settings count from then on (hooks, MCP servers, permission rules: they can "
             "run programs)."]
    if place["repo"] and place["key"] != os.path.realpath(folder):
        lines.append(f"It's part of the repository at {named(place['key'])}: trusting it trusts that whole "
                     "repository.")
    if place["settings"]:
        lines.append(f"It has Claude settings of its own ({', '.join(place['settings'])}): look at them first if the project "
                     "isn't yours.")
    lines.append("Talpy Den's Permissions tab lists the folders you trust, each with Revoke.")
    return "\n\n".join(lines)


def ask_trust(title, question):
    """The trust question in a desktop dialog (KDE's, else GTK's; on GNOME
    GTK's first): "trust", "terminal" (open it in a terminal, where Claude
    asks itself) or None (cancelled, or no dialog to ask with: GTK's has two
    buttons, so closing it is the terminal there). Both may take the text for
    markup, and a backslash in it for an escape: a folder's name is neither,
    so it's given as markup with all of that written out."""
    import html
    yes, no = "Trust It, Open in Talpy Chat", "Open in a Terminal"
    text = html.escape(question, quote=False).replace("\\", "&#92;")
    kde = ["kdialog", "--title", title, "--warningyesnocancel", "<qt>" + text.replace("\n", "<br>") + "</qt>", "--yes-label", yes,
           "--no-label", no]
    gtk = ["zenity", "--question", "--icon=dialog-warning", "--title", title, "--text", text, "--ok-label", yes,
           "--cancel-label", no, "--width=520"]
    args = next((a for a in ([gtk, kde] if on_gnome() else [kde, gtk]) if shutil.which(a[0])), None)
    if args is None:
        return "terminal"
    code = subprocess.run(args, stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL).returncode
    if code == 0:
        return "trust"
    return "terminal" if code == 1 else None


def pick_folder(home, extra_dirs, profile_key, folder=None):
    """--pick-folder: (ok, message, {"path", "short", "trusted"}) of a folder
    for a new chat in Talpy Chat, picked in the desktop's folder dialog (it
    opens in your home folder), or folder (VS Code's own dialog picked it);
    cancelled: ok with no path. trusted: Claude trusts it on that profile
    (a background chat can't ask). One it doesn't trust yet, whose trust
    Claude can keep (not your home folder): picked in the desktop's dialog,
    you're asked here whether you trust it (trust_question: yes trusts it,
    td.trust_folder; cancelled: no path); for VS Code's, "trustQuestion" is
    what to ask (then --trust-folder)."""
    profile = next((p for p in td.discover_profiles(home, extra_dirs) if td.matches_profile(p, profile_key)), None)
    if profile is None:
        return False, f"No Claude profile called {profile_key}", {}
    error, here = "", not folder
    if not folder:
        folder, error = choose_folder(f"New Claude chat on {profile.label} in…", home)
    if folder is None:
        return not error, error, {}
    if not os.path.isdir(folder):
        return False, f"The folder {td.short_folder(folder, home)} isn't there", {}
    out = {"path": folder, "short": shown_name(folder, home), "trusted": td.folder_trusted(profile, folder, home)}
    place = None if out["trusted"] else td.trust_place(folder, home)
    if place is not None and not here:
        out["trustQuestion"] = trust_question(place, folder, home)
    elif place is not None:
        answer = ask_trust(f"Trust {out['short']}?", trust_question(place, folder, home))
        if answer is None:
            return True, "", {}
        if answer == "trust":
            ok, message = td.trust_folder(profile, folder, home)
            if not ok:
                return False, message, {}
            out["trusted"] = True
    return True, "", out


def trust_folder(home, extra_dirs, profile_key, folder):
    """--trust-folder: Claude's "do you trust this folder?" answered yes for
    folder on that profile (td.trust_folder), after the question
    --pick-folder gave: (ok, message)."""
    profile = next((p for p in td.discover_profiles(home, extra_dirs) if td.matches_profile(p, profile_key)), None)
    if profile is None:
        return False, f"No Claude profile called {profile_key}"
    if not folder or not os.path.isdir(folder):
        return False, f"The folder {td.short_folder(folder or '', home)} isn't there"
    if td.folder_trusted(profile, folder, home):
        return True, "Trusted already"
    return td.trust_folder(profile, folder, home)


# ---------------------------------------------------------------- pictures in a task
#
# Ctrl+V in a new chat's task field or a chat's reply, with no text on the
# clipboard: its picture is saved in the widget's cache
# (talpy_den.images_dir, yours alone) for the task or reply to name. The
# VS Code extension hands over what was pasted in its page (--save-image).

IMAGE_TYPES = {"image/png": ".png", "image/jpeg": ".jpg", "image/webp": ".webp", "image/gif": ".gif"}  # Claude's, best first
SVG_TYPE = "image/svg+xml"
IMAGE_MAX = 20 * 2 ** 20


def clipboard_tool():
    """How to read the clipboard: (list its types, read one type) as argument
    lists to finish with the type, or None and what to install."""
    if os.environ.get("WAYLAND_DISPLAY"):
        if shutil.which("wl-paste"):
            return (["wl-paste", "--list-types"], ["wl-paste", "--no-newline", "--type"]), ""
        return None, "To paste pictures, install wl-clipboard (it has wl-paste)"
    if shutil.which("xclip"):
        clip = ["xclip", "-selection", "clipboard", "-o", "-t"]
        return (clip + ["TARGETS"], clip), ""
    return None, "To paste pictures, install xclip"


def paste_image(home):
    """Save the picture on the clipboard in td.images_dir: (ok, message,
    {"path": its file}). Older pictures there are let go."""
    tool, missing = clipboard_tool()
    if tool is None:
        return False, missing, {}
    list_types, read_type = tool
    try:
        r = subprocess.run(list_types, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
                           timeout=5)
        offered = r.stdout.decode("utf-8", "replace").split()
        kind = next((t for t in IMAGE_TYPES if t in offered), None)
        if kind is None:
            return False, "There's no picture on the clipboard", {}
        r = subprocess.run(read_type + [kind], stdin=subprocess.DEVNULL, stdout=subprocess.PIPE,
                           stderr=subprocess.DEVNULL, timeout=10)
    except (OSError, subprocess.TimeoutExpired):
        return False, "Couldn't read the clipboard", {}
    if r.returncode != 0 or not r.stdout:
        return False, "Couldn't read the picture on the clipboard", {}
    return save_picture(home, r.stdout, kind)


def save_image(home, kind, data):
    """Save a picture handed over as base64 (data), of type kind, in
    td.images_dir: (ok, message, {"path": its file}). An SVG too: one an
    agent sent, saved to open it (none is pasted: chatPanes.ts PICTURE_TYPES)."""
    if kind not in IMAGE_TYPES and kind != SVG_TYPE:
        return False, "Claude takes PNG, JPEG, WebP and GIF pictures", {}
    try:
        picture = base64.b64decode((data or "").strip(), validate=True)
    except ValueError:
        picture = b""
    if not picture:
        return False, "That isn't a picture", {}
    if len(picture) > IMAGE_MAX:
        return False, f"That picture is too big (over {IMAGE_MAX // 2 ** 20} MB)", {}
    return save_picture(home, picture, kind)


def save_picture(home, picture, kind):
    """picture (bytes of type kind) as a new file in td.images_dir, yours
    alone: (ok, message, {"path"}). Older pictures there are let go."""
    stamp, n = time.strftime("%Y%m%d-%H%M%S"), 1
    with td.own_folder(td.cache_dir(home), "images") as folder:  # (yours alone: screenshots can show anything)
        td.let_go(folder, td.IMAGES_NAMES, td.IMAGES_KEEP_DAYS * 86400)
        while True:
            name = stamp + (f"-{n}" if n > 1 else "") + (".svg" if kind == SVG_TYPE else IMAGE_TYPES[kind])
            try:
                fd = os.open(name, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_CLOEXEC, 0o600, dir_fd=folder)
                break
            except FileExistsError:
                n += 1
    with os.fdopen(fd, "wb") as f:
        f.write(picture)
    return True, "", {"path": str(td.images_dir(home) / name)}


def screenshot_tool(path):
    """How to take a picture of a region you pick, saved to path: the
    command, or None and what to install."""
    out = str(path)
    if shutil.which("spectacle"):   # (Plasma)
        return ["spectacle", "--region", "--background", "--nonotify", "--output", out], ""
    if shutil.which("gnome-screenshot"):
        return ["gnome-screenshot", "--area", "--file", out], ""
    if os.environ.get("WAYLAND_DISPLAY") and shutil.which("grim") and shutil.which("slurp"):
        return ["sh", "-c", 'region=$(slurp) && grim -g "$region" "$1"', "sh", out], ""
    if shutil.which("maim"):
        return ["maim", "--select", out], ""
    return None, "To take a screenshot, install Spectacle (or GNOME Screenshot, or grim and slurp)"


def screenshot(home):
    """A region of the screen you pick, as a picture in td.images_dir: (ok,
    message, {"path"}); nothing if you cancel."""
    target = td.images_dir(home) / f".shot-{os.urandom(4).hex()}.png"
    with td.own_folder(td.cache_dir(home), "images"):
        pass   # (made: the tool writes there)
    cmd, missing = screenshot_tool(target)
    if cmd is None:
        return False, missing, {}
    try:
        subprocess.run(cmd, stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=300)
        picture = target.read_bytes() if target.is_file() else b""
    except (OSError, subprocess.TimeoutExpired):
        picture = b""
    finally:
        try:
            target.unlink()
        except OSError:
            pass
    if not picture:
        return False, "No screenshot taken", {}
    return save_picture(home, picture, "image/png")


def copy_image(home, path):
    """A PNG (the Recap's card) to the clipboard: (ok, message, {})."""
    try:
        data = Path(path).read_bytes()
    except OSError as exc:
        return False, f"Couldn't read {path}: {exc.strerror or exc}", {}
    if os.environ.get("WAYLAND_DISPLAY") and shutil.which("wl-copy"):
        cmd = ["wl-copy", "--type", "image/png"]
    elif shutil.which("xclip"):
        cmd = ["xclip", "-selection", "clipboard", "-t", "image/png", "-i"]
    else:
        return False, "To copy pictures, install wl-clipboard (or xclip)", {}
    try:
        # (wl-copy and xclip stay to serve the clipboard: they go on in the background)
        proc = subprocess.Popen(cmd, stdin=subprocess.PIPE, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
                                start_new_session=True)
        proc.stdin.write(data)
        proc.stdin.close()
    except OSError as exc:
        return False, f"Couldn't copy it: {exc}", {}
    return True, "Copied: paste it anywhere", {}


PICTURE_FILES = {".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp", ".gif": "image/gif"}


def attach_file(home, path):
    """A file dropped on a reply or a task: a picture is copied in (as a
    pasted one: td.images_dir, so a chat reads it without asking), any
    other file is named where it is: (ok, message, {"path", "picture"})."""
    try:
        p = Path(path).expanduser().resolve()
        if not p.is_file():
            return False, f"Not a file: {path}", {}
        kind = PICTURE_FILES.get(p.suffix.lower())
        if kind is None:
            return True, "", {"path": str(p), "picture": False}
        if p.stat().st_size > IMAGE_MAX:
            return False, f"That picture is too big (over {IMAGE_MAX // 2 ** 20} MB)", {}
        picture = p.read_bytes()
    except OSError as exc:
        return False, f"Couldn't read {path}: {exc.strerror or exc}", {}
    ok, message, out = save_picture(home, picture, kind)
    return ok, message, dict(out, picture=True)


# ---------------------------------------------------------------- tasks waiting for a usage limit
#
# A background task can wait until its account's usage limit resets
# (talpy_den: the queue); the widget starts it then with --start-queued.


def queue_task(home, extra_dirs, dirname, folder, task, start_at, host="", account="", scheduled=False):
    """Queue a task for a background session on the profile dirname (an SSH
    host's with host), in folder, to start at start_at (ms): when a usage
    limit resets, or (scheduled) at a time you picked."""
    if not task:
        return False, "Write what Claude should do first"
    plan_title = ""
    if not host:
        profiles = td.discover_profiles(home, extra_dirs)
        profile = next((p for p in profiles if td.matches_profile(p, dirname)), None)
        if profile is None:
            return False, f"No Claude profile called {dirname}"
        folder = folder if folder and os.path.isdir(folder) else str(home)
        why = td.untrusted(profile, folder, home)
        if why:
            return False, why
        if task.plan:
            path = td.find_plan(profiles, task.plan, task.plan_profile, home)
            if path is None:
                return False, "That plan isn't there anymore"
            plan_title = td.plan_title(path)
    entry = td.queue_entry(dirname, folder or "", task.text, start_at, host, account, task.plan, task.plan_profile,
                           plan_title, scheduled=scheduled, model=task.model, effort=task.effort, mode=task.mode)
    td.change_queue(td.cache_dir(home), add=entry)
    if scheduled:
        return True, f"Queued: it starts {start_time(start_at)}"
    return True, f"Queued: it starts {start_time(start_at)}, when the limit resets"  # (a weekly one: days away)


start_time = td.start_time  # when a queued task starts, in words


def chat_goes_on_where(home, extra_dirs, chat_id, profile_dir, folder):
    """The folder a chat of this computer goes on in by itself, in the
    background: (folder, None), or (None, why it can't)."""
    profile = next((p for p in td.discover_profiles(home, extra_dirs) if td.matches_profile(p, profile_dir)), None)
    if profile is None:
        return None, f"No Claude profile called {profile_dir}"
    path = td.transcript_path(profile, chat_id)
    if path is None:
        return None, "That chat isn't on this account anymore"
    if not (folder and os.path.isdir(folder)):
        folder = td.chat_folder(path) or str(home)
    if not td.folder_trusted(profile, folder, home):
        where = "your home folder" if Path(folder) == home else td.short_folder(folder, home)
        return None, (f"Claude doesn't trust {where}, and a background chat can't ask: this chat can't go on "
                      "by itself there. Continue it in a terminal after the reset")
    return folder, None


def queue_continue(home, extra_dirs, chat_id, profile_dir, folder, text, start_at, host="", account="", name="",
                   keep=False):
    """Queue going on with a chat a usage limit stopped, on the profile
    profile_dir (an SSH host's or a container's with host), to start at
    start_at (ms): then it goes on in the background, in its folder
    (td.continue_chat). keep: it keeps going from then on, after every limit, until you switch it off
    (keep_going)."""
    if not host:
        folder, why = chat_goes_on_where(home, extra_dirs, chat_id, profile_dir, folder)
        if folder is None:
            return False, why
    entry = td.queue_entry(profile_dir, folder or "", text, start_at, host, account, chat=chat_id, name=name)
    cache_root = td.cache_dir(home)
    for old in td.load_queue(cache_root):  # (queued twice: once is enough; not a reply waiting for its turn's end)
        if old.get("chat") == chat_id and (old.get("host") or "") == (host or "") and not old.get("afterTurn"):
            td.change_queue(cache_root, take=old["id"])
    td.change_queue(cache_root, add=entry)
    if keep:
        td.keep_chat(cache_root, profile_dir, chat_id, name, folder, host=host)
        return True, (f"Queued: it goes on {start_time(start_at)}, when the limit resets, and after every later limit too, "
                      "until you switch Keep Going off")
    return True, f"Queued: it goes on once, {start_time(start_at)}, when the limit resets"


def keep_going(home, extra_dirs, chat_id, profile_dir, folder, name="", host=""):
    """Have a chat (of this computer, or of host: an SSH host or a
    container) keep going: after every usage limit that stops
    it, it goes on by itself when that resets. (Whether a host's folder is
    one Claude trusts there is checked as it goes on, td.continue_chat.)"""
    if not td.valid_id(chat_id):
        return False, f"Not a chat: {chat_id}"
    if not host:
        folder, why = chat_goes_on_where(home, extra_dirs, chat_id, profile_dir, folder)
        if folder is None:
            return False, why
    td.keep_chat(td.cache_dir(home), profile_dir, chat_id, name, folder or "", host=host)
    return True, ("It keeps going: after every usage limit that stops it, it goes on by itself once the limit "
                  "resets, until you switch Keep Going off")


def keep_off(home, extra_dirs, chat_id, host=""):
    """A chat (host's) doesn't keep going any more. Its go-on that's queued
    stays (it shows beside it): that one is cancelled on its own (unqueue)."""
    cache_root = td.cache_dir(home)
    td.keep_chat(cache_root, "", chat_id, on=False, host=host)
    queued = next((t for t in td.load_queue(cache_root)
                   if t.get("chat") == chat_id and (t.get("host") or "") == (host or "") and not t.get("afterTurn")), None)
    if queued is not None:
        return True, f"It goes on {start_time(queued['startAt'])} as queued, but not after later limits"
    return True, "It won't go on by itself anymore"


def star(home, kind, item_id, host="", on=True):
    """Star a chat or a plan (kind "chats" or "plans") of this computer or
    of host, or (not on) not any more: its account lists it under Starred."""
    if not (td.valid_id(item_id) if kind == "chats" else td.PLAN_SLUG.match(item_id or "")):
        return False, f"Not a {'chat' if kind == 'chats' else 'plan'}: {item_id}"
    td.change_stars(td.cache_dir(home), kind, item_id, host, on)
    return True, ""


def mark(home, chat_id, color=None, notify=None, host="", hold=None):
    """A chat's colour (one of td.MARK_COLORS, "none": no colour), Notify
    me ("on" or "off") and hold (you put it aside while it needed you:
    {"kind": "done", "snooze" or "none", "until", "said", "ask", "held_at"},
    --hold's) of this computer's or of host's, only what's given: kept
    beside its star (td.change_mark), in this computer's status."""
    if not td.valid_id(chat_id):
        return False, f"Not a chat: {chat_id}"
    if color is None and notify is None and hold is None:
        return False, "Nothing to change: give --color, --notify or --hold"
    if color is not None and color != "none" and color not in td.MARK_COLORS:
        return False, f"Not a color: {color}"
    held = td.KEEP
    if hold is not None:
        held = None if hold["kind"] == "none" else td.valid_hold(
            {"kind": hold["kind"], "at": int(time.time() * 1000), "until": hold["until"], "said": hold["said"],
             "ask": hold["ask"]})
        if held is None and hold["kind"] != "none":
            return False, "Not a hold: --hold done or snooze takes --said, and only a snooze --until"
    td.change_mark(td.cache_dir(home), chat_id, host,  # (ValueError for a host that isn't one: said by main)
                   color=td.KEEP if color is None else None if color == "none" else color,
                   notify=td.KEEP if notify is None else notify == "on",
                   hold=held, held_at=hold["held_at"] if hold is not None else None)
    return True, ""


def requeue(home, extra_dirs, task_id, start_at):
    """A queued task waits on, until start_at (its account is at its usage
    limit when its time came: it starts after that resets instead). Noted
    when ("requeuedAt"): a chat's go-on is brought forward again only by
    newer usage or a newer stop (td.sooner_go_on), not by the numbers the
    front end had already weighed."""
    cache_root = td.cache_dir(home)
    entry = td.change_queue(cache_root, take=task_id)
    if entry is None:
        return True, ""
    # (a go-on that waited for its chat's background commands waits for the limit now: from its new time on)
    entry = {k: v for k, v in entry.items() if k not in ("dueAt", "waits")}
    td.change_queue(cache_root, put_back=dict(entry, startAt=start_at, error="", requeuedAt=int(time.time() * 1000)))
    return True, f"It waits for the usage limit: it starts {start_time(start_at)}"


def user_stopped(home, extra_dirs, chat_id, host=""):
    """A front end stopped or interrupted a chat that keeps going (of host)
    another way than --stop or --interrupt (a host's stop command, Ctrl+C
    typed in its terminal): you took over, td.note_user_stop."""
    if not td.valid_id(chat_id):
        return False, f"Not a chat: {chat_id}"
    td.note_user_stop(td.cache_dir(home), [chat_id], host)
    return True, ""


def unqueue(home, extra_dirs, task_id, out=None):
    """A queued task cancelled: it doesn't start. task_id: its id, or several,
    a comma between (a chat's messages for when its turn ends). out (a dict)
    gets the text of your messages taken out, in their order (Talpy Chat's
    box gets it back): not of one that went meanwhile."""
    cache_root = td.cache_dir(home)
    ids, taken = set(task_id.split(",")), []

    def take(tasks):
        taken.extend(t for t in tasks if t["id"] in ids)
        for t in taken:
            tasks.remove(t)
        return bool(taken)
    td.change_queue(cache_root, edit=take)
    replies = [t for t in taken if t.get("afterTurn")]
    if replies and out is not None:
        out["text"] = "\n".join(t.get("prompt") or "" for t in replies)
    if replies and len(replies) == len(taken):  # (a reply for when its turn ends: keep going stays as it was)
        return True, "Canceled your messages" if len(replies) > 1 else "Canceled your message"
    for t in taken:
        if t.get("chat") and not t.get("afterTurn"):
            td.keep_chat(cache_root, "", t["chat"], on=False, host=t.get("host") or "")  # (else it would be queued again at once)
    return True, "Canceled the queued task" if taken else "It isn't queued anymore"


def background_named(commands):
    """A chat's background commands in words: “npm run dev” and “tail -f
    log” (and 2 more), or its background work when none could be named."""
    if not commands:
        return "its background work", "it"
    named = [f"“{c}”" for c in commands[:3]]
    more = len(commands) - len(named)
    words = (", ".join(named[:-1]) + " and " + named[-1]) if len(named) > 1 and not more else ", ".join(named)
    if more:
        words += f" and {more} more"
    return f"its background command{'s' if len(commands) > 1 else ''} {words}", "them" if len(commands) > 1 else "it"


def background_counted(commands):
    """The same for go-on.log: how many, never what they are (a command line
    can hold a password, and the log stays)."""
    if not commands:
        return "its background work"
    return "its background command" if len(commands) == 1 else f"its {len(commands)} background commands"


def go_on_waits(cache_root, entry, answer, due, now_ms, out, at=None):
    """A chat's go-on waits for its background commands (td.continue_chat's
    "waits" answer): back in the queue (at: the ids of the tasks before it there), tried again in
    a minute, saying so ("waits": the queue shows it, no error). The first
    time it's said ("notify": a notification) and logged (td.log_go_on)."""
    commands = answer.get("commands") or []
    what, it = background_named(commands)
    ends = answer.get("endsAt") or due + td.GO_ON_WAIT_MS

    def waits(what):
        return f"waits for {what} to finish before it goes on; {start_time(ends)} it ends {it}"
    note, chat = "W" + waits(what)[1:], f"“{entry.get('name') or entry['chat'][:8]}”"
    first = not entry.get("waits")
    td.change_queue(cache_root, put_back=dict(entry, startAt=now_ms + 60_000, dueAt=due, waits=note, error=""), after=at)
    if first:
        td.log_go_on(cache_root, f"{chat} {waits(background_counted(commands))}" + (f" · {entry['host']}" if entry.get("host") else ""))
    out.update(waits=note, notify=first)
    return True, f"{chat} {waits(what)}"


REFUSED_AGAIN_MS = 60_000      # a reply its chat's background service refused is tried again this much later
REFUSALS_BEFORE_LATER = 3      # and from this many refusals in a row on,
REFUSED_LATER_MS = 10 * 60_000  # this much later


def stopped_since(cache_root, entry):
    """Whether a try again of a chat that keeps going (why "retry": forced,
    it goes on whatever its newest turn) was queued before a stop of yours
    (td.note_user_stop: you took over): then it doesn't go on, and
    go-on.log says so. (The stop takes out the tries again that are queued;
    one a copy read before it can reach --start-queued after it.) Not a
    go-on after the usage cap: the cap paused the chat, as a limit does,
    and a limit's go-on stays through a stop (it says "Goes on at …")."""
    if not entry.get("chat") or entry.get("why") != "retry" or entry.get("afterTurn"):
        return False
    host = entry.get("host") or ""
    k = next((k for k in td.load_keep(cache_root)["chats"] if k["chat"] == entry["chat"] and k["host"] == host), None)
    if k is None or (td.number(k.get("stoppedAt")) or 0) <= (td.number(entry.get("createdAt")) or 0):
        return False
    td.log_go_on(cache_root, f"“{entry.get('name') or entry['chat'][:8]}” didn't try again: you stopped it since"
                             + (f" · {host}" if host else ""))
    return True


def refused_reply_stopped(cache_root, entry, at):
    """A reply for when its chat's turn ends that the chat's background
    service refused, so tried again by itself later (a try again, as a
    go-on's): a stop of yours since it was queued (a chat that keeps going,
    td.note_user_stop: you took over) means it isn't sent by itself any
    more. It carries your text, so it isn't dropped: it goes back where it
    was (at), waiting for you, Start It Now or Cancel It, and says why.
    (td.note_user_stop does that to the ones queued; this one a copy took
    out meanwhile.)"""
    if not entry.get("afterTurn") or not entry.get("refusals"):
        return False
    host = entry.get("host") or ""
    k = next((k for k in td.load_keep(cache_root)["chats"] if k["chat"] == entry.get("chat") and k["host"] == host), None)
    if k is None or (td.number(k.get("stoppedAt")) or 0) <= (td.number(entry.get("createdAt")) or 0):
        return False
    td.change_queue(cache_root, put_back=dict({k: v for k, v in entry.items() if k not in td.REFUSED_KEYS},
                                              error=td.STOPPED_REPLY), after=at)
    return True


BEFORE_IT_IN_PANEL = ("The chat is open in VS Code's Claude panel, and a message before this one waits to be pasted there: "
                      "Start It Now copies this one")


def to_panel(home, extra_dirs, cache_root, entry, answer, now):
    """A queued message (entry) whose chat is open in VS Code's Claude panel,
    which takes none from outside (pane.send's answer, how "vscode"): put in
    the clipboard, then the chat shown (the link). Only you can send it there,
    so it's none that went: it stays in the queue, waiting for you, with what
    this returns. One of the chat's that waits so already isn't pushed out of
    the clipboard by the next, unless you started that one (now)."""
    import pane
    of = lambda t: (t.get("chat"), t.get("host") or "")
    if not now and any(t.get("inPanel") and of(t) == of(entry) for t in td.load_queue(cache_root)):
        return BEFORE_IT_IN_PANEL
    answer = pane.copied_for_panel(answer, entry.get("prompt"))
    if not answer.get("ok"):
        return answer["message"]
    entry["inPanel"] = True
    opened, why = open_vscode_link(home, extra_dirs, entry.get("session") or entry["chat"], answer.get("link") or "", entry["profile"])
    return (answer.get("message") or "") + (" Then cancel it here." if opened else f" (Couldn't open the chat: {why})")


KEEP_LOOKS = ". Keep Going looks at it too, and tries again only if nothing new came of it"
ENDED_SENDING = "It was interrupted as it was sent, so it may have gone all the same: look at the chat before you send it again"
ENDED_STARTING = "It was interrupted as it started, so it may have started all the same: look for it in the list before you start it again"


def start_queued(home, extra_dirs, task_id, out=None, now=False):
    """Start a queued task now, in the background: (ok, message). It's taken
    out of the queue first, so of several copies of the widget only one
    starts it (the others get an empty message, as does a chat that went on
    already); one that fails to start goes back with the error, until you
    start or cancel it. A chat's go-on that waits for its background
    commands (go_on_waits) goes back too, and out (a dict) gets "waits" and
    "notify"; one that ended them to go on gets "ended" and "notify".
    now (Start It Now, --now): a chat's go-on doesn't wait for its
    background commands, it ends them at once (and says so). A message for
    when a chat's turn ends goes only once Claude's own turn is over there
    (pane.send's if_turn_over: what the chat runs in the background goes on,
    never ended for it); while its turn goes on after all it's back in the
    queue as it was, the message is empty and out gets "turnRuns" (a host's
    is tried again once the host has answered a newer check). One whose chat's
    background service refused it while the chat runs something in the
    background ("refused": why, in it and in out) is tried again a minute
    later by the same rule, and from REFUSALS_BEFORE_LATER refusals on every
    REFUSED_LATER_MS; one put back with an error waits for you, not for
    that. A go-on that Keep Going queued itself ("byKeep") and that nobody
    knows of isn't put back: Keep Going looks at the chat (td.kept_step).
    A task put back keeps its
    place (a chat's replies go in their order: change_queue). now: it goes
    as it is."""
    out = {} if out is None else out
    cache_root = td.cache_dir(home)
    where = []
    entry = td.change_queue(cache_root, take=task_id, where=where)
    if entry is None:
        return True, ""
    # (its host couldn't be reached at an earlier try: that says nothing of this one, which may start it all the same)
    entry.pop("unreachable", None)
    at = where   # (the ids of the tasks before it: one put back goes right after them, where it was)
    # (a try again, or a refused reply's next try, queued before a stop of yours: you took over)
    if stopped_since(cache_root, entry) or refused_reply_stopped(cache_root, entry, at):
        return True, ""
    now_ms = int(time.time() * 1000)
    # (its go-on's time, kept while it waits: it ends what keeps the chat busy this long after it)
    due = entry.get("dueAt") or min(entry.get("startAt") or now_ms, now_ms)
    # (started now by you: what keeps it busy ends at once; 1, not now: an SSH host's clock may be behind)
    ends_at = 1 if now else due + td.GO_ON_WAIT_MS
    answer = {}
    task = Task(entry.get("prompt") or "", entry.get("plan"), entry.get("planProfile"), entry.get("model"),
                entry.get("effort"), entry.get("mode"))
    try:
        if entry.get("afterTurn"):  # a message for when the chat's turn ended (pane.py --send --after-turn)
            how = entry.get("how") or "auto"
            args = ["--send", entry["chat"], "--profile", entry["profile"], "--text", task.text, "--how", how]
            if entry.get("session"):
                args += ["--session", entry["session"]]
            # (only once Claude's own turn is over, there and then: the status it was sent by is a moment
            # old; what it runs in the background goes on. Start It Now: as it is)
            if not now:
                args.append("--if-turn-over")
            import pane
            if entry.get("host"):
                answer = pane.host_vscode_link(pane.forward(entry["host"], args + (["--suggest"] if entry.get("suggest") else []), "--send"),
                                               (entry.get("session"), entry["chat"]), task.text)
            else:
                answer = pane.send(home, extra_dirs, entry["profile"], entry["chat"], task.text, entry.get("session"),
                                   how, claude_path(home), predict=entry.get("suggest") is True, if_turn_over=not now)
            if answer.get("turnRuns"):  # (its turn goes on after all, or it asks you: it waits on, as it was, but no
                # "Tries again at" from a refusal before: not what happened now; the count stays, for the backoff.
                # Its turn over, and only what it runs in the background going on: in a minute, since its row may
                # say it's idle all the while)
                back = {k: v for k, v in entry.items() if k != "refused"}
                if answer.get("runsOn"):
                    back["startAt"] = now_ms + REFUSED_AGAIN_MS
                td.change_queue(cache_root, put_back=back, after=at)
                out.update(turnRuns=True)
                return True, ""
            if answer.get("refused") and not now:
                # (its service refused it while the chat runs something in the background: never ended for it.
                # Tried again later by the same rule, its turn over: a minute later, from the third refusal on
                # every REFUSED_LATER_MS; never held until all it runs has ended, hours with a watch loop)
                why = answer.get("message") or "Claude's background service didn't take it"
                refusals = (entry.get("refusals") or 0) + 1
                wait = REFUSED_AGAIN_MS if refusals < REFUSALS_BEFORE_LATER else REFUSED_LATER_MS
                td.change_queue(cache_root, put_back=dict(entry, refusals=refusals, refused=why, startAt=now_ms + wait,
                                                          error=""), after=at)
                out.update(refused=why)
                return True, ""
            ok, message = bool(answer.get("ok")) and answer.get("how") != "ask", answer.get("message") or ""
            if ok and isinstance(answer.get("chat"), str):  # (it went on as a copy: those queued behind it go there)
                td.replies_follow_copy(cache_root, entry["chat"], answer["chat"], entry.get("host") or "")
            if ok and answer.get("how") == "vscode":
                ok, message = False, to_panel(home, extra_dirs, cache_root, entry, answer, now)
        elif entry.get("chat") and entry.get("host"):
            import remote
            # (before it starts: a status meanwhile mustn't queue it again, see keep_going)
            was = td.note_went_on(cache_root, entry["chat"], now_ms, entry["host"])
            answer = remote.continue_chat(entry["host"], entry["profile"], entry["chat"], entry.get("folder") or "",
                                          task.text, ends_at=ends_at, force=entry.get("why") in ("retry", "cap"),
                                          newest=entry.get("newest"))
            ok, message = bool(answer.get("ok")), answer.get("message") or ""
            if answer.get("waits") or not (ok or answer.get("maybe")) or not message:  # (it didn't go on: see this computer's, below)
                td.went_on_undone(cache_root, entry["chat"], now_ms, was, entry["host"])
                if answer.get("waits"):
                    return go_on_waits(cache_root, entry, answer, due, now_ms, out, at)
        elif entry.get("chat"):
            # (at once, before it starts: a status meanwhile mustn't queue it again, see keep_going)
            was = td.note_went_on(cache_root, entry["chat"], now_ms)
            claude = claude_path(home)
            # (Claude moved the chat to the background under a new id: its go-on, and keeping going, follow it)
            chat = td.continuation(home, extra_dirs, entry["profile"], entry["chat"])
            if chat != entry["chat"]:
                td.keep_moved(cache_root, entry["chat"], chat)  # (noted, it takes that along)
                entry = dict(entry, chat=chat)
                noted = td.note_went_on(cache_root, chat, now_ms)  # (one kept under its new id already)
                was = was if noted == now_ms else noted
            answer = (td.continue_chat(home, extra_dirs, entry["profile"], entry["chat"], entry.get("folder"), task.text,
                                       claude, prefix=scope_prefix("claude"), force=entry.get("why") in ("retry", "cap"),
                                       ends_at=ends_at, newest=entry.get("newest"))
                      if claude else {"ok": False, "message": NO_CLAUDE})
            ok, message = bool(answer.get("ok")), answer.get("message") or ""
            if answer.get("waits") or (ok and not message):
                # (it didn't go on: it waits, back in the queue, or went on by itself already; a
                # go-on noted would count as one that didn't take, and be tried again)
                waits = go_on_waits(cache_root, entry, answer, due, now_ms, out, at) if answer.get("waits") else None
                td.went_on_undone(cache_root, entry["chat"], now_ms, was)
                if waits:
                    return waits
        elif entry.get("host"):
            import remote
            answer = remote.task(entry["host"], entry["profile"], entry.get("folder") or "~", task.text, task.plan,
                                 task.plan_profile, background=True, model=task.model, effort=task.effort,
                                 mode=task.mode)
            ok, message = bool(answer.get("ok")), answer.get("message") or ""
        else:
            ok, message = new_chat_background(home, extra_dirs, entry["profile"], entry.get("folder"), task)
            answer = {"maybe": ok is None}
    except Exception as exc:  # (it goes back to the queue, saying why)
        ok, message = False, f"{type(exc).__name__}: {exc}"
    except BaseException:  # (ended as it started: stop_on_term, as you log out or a front end gives up on it)
        # (a go-on of a chat that keeps going isn't put back, to wait for you: that it went on is noted, so it's
        # tried again by itself once nothing new came of it, td.kept_step; else it would never go on again)
        if entry.get("chat") and not entry.get("afterTurn") and td.keeps_going(cache_root, entry["chat"], entry.get("host")) \
                and (entry.get("prompt") or "") in ("", td.RETRY_PROMPT):
            raise
        td.change_queue(cache_root, put_back=dict({k: v for k, v in entry.items() if k not in td.REFUSED_KEYS},
                                                  error=ENDED_SENDING if entry.get("afterTurn") else ENDED_STARTING), after=at)
        raise
    if not ok and answer.get("maybe"):  # (nobody knows whether it went: the front ends say so, and it waits for you)
        out.update(maybe=True)
        if entry.get("byKeep") and td.keeps_going(cache_root, entry["chat"], entry.get("host")):
            # (left in the queue, it'd hold up every later go-on of the chat, though this one may have arrived)
            td.note_not_known(cache_root, entry["chat"], entry.get("host") or "")
            return False, message + KEEP_LOOKS
    if not ok and entry.get("host") and answer.get("reached") is False:
        # (the host or the container couldn't be reached: it starts by itself once that answers again,
        # td.requeue_reached; anything else waits for you to start it again or cancel it)
        import remote
        td.change_queue(cache_root, put_back=dict(
            entry, unreachable=now_ms,
            error=f"{(message or 'It could not be reached').rstrip('.')}. It starts once {remote.label(entry['host'])} answers again"),
            after=at)
    elif not ok:
        # (it waits for you now, Start It Now or Cancel It: not to be tried again, as a refused one was)
        entry = {k: v for k, v in entry.items() if k not in ("refused", "refusals", "untilIdle")}
        td.change_queue(cache_root, put_back=dict(entry, error=message or "It didn't start"), after=at)
    elif entry.get("chat") and not message:
        return True, ""  # it went on already: nothing to start
    elif entry.get("chat") and "ended" in answer:  # (it waited for its background commands, then ended them)
        ended = answer.get("ended") or []
        before = f"“{entry.get('name') or entry['chat'][:8]}” " + ("started now: it ended " if now else "ended ")
        after = " and " + (message[0].lower() + message[1:] if message.startswith("Went on") else "went on: " + message)
        message = before + background_named(ended)[0] + after
        td.log_go_on(cache_root, before + background_counted(ended) + after + (f" · {entry['host']}" if entry.get("host") else ""))
        out.update(ended=ended, notify=True)
    return bool(ok), message or "Started"


def new_chat_choosing_folder(home, extra_dirs, dirname, start=None, task=NO_TASK):
    """Ask for a folder (the dialog opens in your home folder), then open a new
    chat on the profile there with start (new_chat, new_chat_vscode or
    new_chat_background). Cancelling the dialog does nothing."""
    start = start or new_chat
    profile = next((p for p in td.discover_profiles(home, extra_dirs) if td.matches_profile(p, dirname)), None)
    if profile is None:
        return False, f"No Claude profile called {dirname}"
    if start is not new_chat_vscode and claude_in_terminal(home) is None:
        return False, NO_CLAUDE
    folder, error = choose_folder(f"New Claude chat on {profile.label} in…", home)
    if folder is None:
        return (False, error) if error else (True, "")
    if not os.path.isdir(folder):
        return False, f"Not a folder: {folder}"
    return start(home, extra_dirs, dirname, folder, task)


# ---------------------------------------------------------------- new chats in VS Code

VSCODE_NEW_CHAT = "vscode://anthropic.claude-code/open"   # without a session: a new conversation


def vscode_chat_link(session_id):
    """The Claude extension's link that opens this chat (an open one is
    brought up; another one is resumed in a new tab)."""
    return VSCODE_NEW_CHAT + "?" + link_query({"session": session_id})


def later(task):
    """Run task in a process of its own once this script has answered (the
    widget waits until our output ends, so it mustn't inherit it)."""
    try:
        pid = os.fork()
    except OSError:
        return
    if pid:
        return
    try:
        os.setsid()
        devnull = os.open(os.devnull, os.O_RDWR)
        for fd in (0, 1, 2):
            os.dup2(devnull, fd)
        task()
    except Exception:
        pass
    finally:
        os._exit(0)


def open_vscode_chat(caption, wait, prefer="", link=VSCODE_NEW_CHAT):
    """After wait seconds (VS Code opening the folder): bring up its window
    whose title has caption, then hand the Claude extension its link (a new
    chat, or vscode_chat_link's). A vscode:// link goes to the VS Code window
    that was active last."""
    time.sleep(wait)
    raise_window(vscode_main_pids(), caption, require=True, prefer=prefer)
    time.sleep(0.3)  # let VS Code see its window focused, so the link opens there
    opener = shutil.which("xdg-open")
    if opener:
        open_link(opener, link)


REMOTE_CONNECT_WAIT = 90  # seconds a remote window may take to connect (a first server install, a slow host)


def open_remote_vscode_chat(host, wait, prefer="", link=VSCODE_NEW_CHAT, missed="the chat wasn't opened"):
    """After wait seconds (VS Code connecting to host): once its window
    connected to host is there (vscode_connected_to, asked every second up to
    REMOTE_CONNECT_WAIT), bring it up and hand the Claude extension its link
    (or Talpy Den's, its changes). A vscode:// link goes to the VS Code
    window that was active last, a window of this computer while that one
    isn't there: then it isn't opened, and a note says so (missed: what
    wasn't done)."""
    time.sleep(wait)
    deadline = time.monotonic() + REMOTE_CONNECT_WAIT
    while True:
        mains, caption = vscode_connected_to(host)
        if not mains and is_container(host):  # (one on an SSH host: its window's exec runs there, out of sight)
            import remote
            p = remote.place(host)
            mains = vscode_connected_to(p.host)[0] if p.host is not None else []
        if mains:
            break
        if time.monotonic() > deadline:
            import pane
            pane.show_note(f"VS Code didn't connect to {remote_label(host)} yet: {missed}", False)
            return
        time.sleep(1)
    raise_window(mains, caption, require=True, prefer=prefer)
    time.sleep(0.3)  # let VS Code see its window focused, so the link opens there
    opener = shutil.which("xdg-open")
    if opener:
        open_link(opener, link)


def vscode_for(home, extra_dirs, dirname):
    """(VS Code's command, the profile named dirname), when VS Code's Claude
    runs on that profile: VS Code's environment and settings decide which one
    (talpy_den.vscode_profile), so other profiles are refused. Else
    (None, why not)."""
    profiles = td.discover_profiles(home, extra_dirs)
    profile = next((p for p in profiles if td.matches_profile(p, dirname)), None)
    if profile is None:
        return None, f"No Claude profile called {dirname}"
    code, _ = td.vscode_app()
    if code is None:
        return None, "VS Code isn't installed"
    if not shutil.which("xdg-open"):
        return None, "xdg-open is missing; can't hand the chat to VS Code"
    _, there = td.vscode_profile(home, profiles)
    if there is None or there.real != profile.real:
        where = there.label if there is not None else "another Claude folder"
        return None, f"VS Code's Claude runs on {where}, not {profile.label}: switch its profile first"
    return code, profile


def start_vscode_chat(code, folder, link=VSCODE_NEW_CHAT):
    """Open folder in VS Code (or bring up its window), then the link there."""
    wait = 2.5 if vscode_main_pids() else 8   # a window of a running VS Code, or VS Code starting up
    start_app([code, folder])
    later(lambda: open_vscode_chat(os.path.basename(folder.rstrip("/")) or folder, wait, link=link))


def vscode_task_link(prompt):
    """The Claude extension's link to a new conversation with prompt typed in
    (you send it), or to an empty one."""
    return VSCODE_NEW_CHAT + "?" + link_query({"prompt": prompt}) if prompt else VSCODE_NEW_CHAT


# A link is one argument (of xdg-open, then of VS Code), which can't pass 128 KB;
# in it, most characters but letters and digits take 5 (%25XX, per UTF-8 byte)
VSCODE_LINK_MAX = 120_000
TOO_LONG_FOR_VSCODE = "That task is too long to type into VS Code's chat: shorten it, or start it in a terminal"


def vscode_link_fits(prompt):
    return len(vscode_task_link(prompt)) <= VSCODE_LINK_MAX


def new_chat_vscode(home, extra_dirs, dirname, folder=None, task=NO_TASK):
    """Open folder in VS Code and a new chat in its Claude extension, when
    that runs on this profile (vscode_for); a task is typed into it."""
    code, profile = vscode_for(home, extra_dirs, dirname)
    if code is None:
        return False, profile
    prompt = task.prompt(home, td.discover_profiles(home, extra_dirs), vscode_link_fits) if task else ""
    if not vscode_link_fits(prompt):
        return False, TOO_LONG_FOR_VSCODE
    folder = folder if folder and os.path.isdir(folder) else str(home)
    start_vscode_chat(code, folder, vscode_task_link(prompt))
    return True, f"Opening a new {profile.label} chat in VS Code ({td.short_path(folder, home)})"


def resume_vscode(home, extra_dirs, session_id, profile_dir):
    """Reopen a finished chat in VS Code's Claude extension: VS Code opens
    the folder the chat started in (the window that has it comes up), else
    the one it last ran in, then the extension resumes the chat there. Only
    on the profile VS Code's Claude runs on (vscode_for)."""
    code, profile = vscode_for(home, extra_dirs, profile_dir)
    if code is None:
        return False, profile
    path = td.transcript_path(profile, session_id)
    if path is None:
        return False, f"That chat isn't on {profile.label}"
    folder = td.chat_folder(path)
    # (Claude's `cd`s move the last one into subfolders, which would get a
    # window of their own; not all of your home folder, though)
    started = td.start_folder(path)
    if started and started != str(home) and os.path.isdir(started):
        folder = started
    if not folder or not os.path.isdir(folder):
        return False, f"The chat's folder {folder or '(unknown)'} isn't there anymore; reopen it in a terminal"
    start_vscode_chat(code, folder, vscode_chat_link(session_id))
    return True, f"Reopening the chat in VS Code ({td.short_path(folder, home)})"


def remote_vscode(host, folder, link, what):
    """VS Code connected to an SSH host (Remote-SSH), in folder there or its
    home folder, then the link in its Claude extension once connected."""
    code, _ = td.vscode_app()
    if code is None:
        return False, f"VS Code isn't installed here, so it can't connect to {remote_label(host)}"
    if not shutil.which("xdg-open"):
        return False, "xdg-open is missing; can't hand the chat to VS Code"
    if folder.startswith("/"):
        start_app([code, "--folder-uri", remote_folder_uri(host, folder)])
    else:
        start_app([code, "--remote", remote_authority(host)])
    later(lambda: open_remote_vscode_chat(host, 10, prefer=os.path.basename(folder.rstrip("/")), link=link))
    return True, f"Opening VS Code {remote_where(host)}; {what} once it's connected"


def new_chat_remote_vscode(host, folder="", account=None, task=NO_TASK):
    """A new chat in VS Code connected to an SSH host (remote_vscode), with a
    task typed in (its plan fetched from the host). With account (a
    CLAUDE_CONFIG_DIR on the host, "-" for none), VS Code's Claude there
    first switches to that account, and stays on it: nothing opens when it
    can't (the chat would start on the other account)."""
    import remote
    prompt = task.text.strip()
    if task.plan:
        answer = remote.plan_text(host, task.plan, task.plan_profile)
        if not answer.get("ok"):
            return False, answer.get("message") or f"Couldn't get the plan from {remote_label(host)}"
        prompt = td.fitting_plan_prompt(task.text, answer.get("markdown") or "", answer.get("where") or task.plan,
                                        vscode_link_fits)
    if not vscode_link_fits(prompt):
        return False, TOO_LONG_FOR_VSCODE
    if account is not None:
        ok, message = remote.vscode_account(host, None if account == "-" else account)
        if not ok:
            return False, f"Couldn't switch VS Code's Claude {remote_where(host)}: {message}"
    return remote_vscode(host, folder, vscode_task_link(prompt), "the new chat starts")


def resume_remote_vscode(host, session_id, folder=""):
    """A finished chat of an SSH host, reopened in VS Code connected to it,
    in the chat's folder there (remote_vscode)."""
    return remote_vscode(host, folder, vscode_chat_link(session_id), "the chat shows")


# ---------------------------------------------------------------- your phone
#
# While you're away, the widget can send chats that need you to your phone
# with KDE Connect: `--phone MESSAGE [--device ID]` pings the phone named, or
# every paired phone that's reachable now (on the same network).
# kdeconnect-cli takes MESSAGE on its command line, which every user of the
# computer can read: the app sends it itself,
# over the session bus (core/src/platform/linux/kdeConnect.ts), to the
# phones `--phone-targets` names; `--phone-devices` lists the paired ones for
# the settings.


def kdeconnect_ids(*args):
    """The lines kdeconnect-cli prints for these options (its "0 devices found" goes to stderr)."""
    cli = shutil.which("kdeconnect-cli")
    if not cli:
        return None
    try:
        out = subprocess.run([cli, *args], stdin=subprocess.DEVNULL, stdout=subprocess.PIPE,
                             stderr=subprocess.DEVNULL, timeout=10).stdout.decode(errors="replace")
    except (OSError, subprocess.TimeoutExpired):
        return []
    return [line.strip() for line in out.splitlines() if line.strip()]


def phone_devices():
    """(ok, message, [{"id", "name", "reachable"}]) of the devices paired with KDE Connect."""
    paired = kdeconnect_ids("-l", "--id-name-only")
    if paired is None:
        return False, "KDE Connect isn't installed (kdeconnect-cli)", []
    reachable = set(kdeconnect_ids("-a", "--id-only") or [])
    devices = []
    for line in paired:
        ident, _, name = line.partition(" ")
        devices.append({"id": ident, "name": name.strip() or ident, "reachable": ident in reachable})
    return True, f"{len(devices)} paired device{'s' if len(devices) != 1 else ''}", devices


def phone_targets(device=None):
    """(ok, message, devices) of the phones a message goes to: the one named, else every reachable paired one."""
    ok, why, devices = phone_devices()
    if not ok:
        return False, why, []
    if device:
        targets = [d for d in devices if d["id"] == device]
        if not targets:
            return False, "That phone isn't paired with KDE Connect anymore", []
        if not targets[0]["reachable"]:
            return False, f"{targets[0]['name']} isn't reachable (is it on the same network?)", []
    else:
        targets = [d for d in devices if d["reachable"]]
        if not targets:
            return False, "No paired phone is reachable through KDE Connect right now", []
    return True, "", targets


def send_to_phone(message, device=None):
    """Ping the phone with message (the one named, else every reachable paired one)."""
    ok, why, targets = phone_targets(device)
    if not ok:
        return False, why
    sent = []
    for d in targets:
        try:
            done = subprocess.run([shutil.which("kdeconnect-cli"), "-d", d["id"], "--ping-msg", message],
                                  stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
                                  timeout=15).returncode == 0
        except (OSError, subprocess.TimeoutExpired):
            done = False
        if done:
            sent.append(d["name"])
    if not sent:
        return False, "KDE Connect couldn't send it"
    return True, "Sent to " + ", ".join(sent)


# ---------------------------------------------------------------- what a chat changed
#
# `--changes ID` compares the files a chat changed (talpy_den.chat_edits)
# with what they were before it: copies of the originals go to a folder of
# their own in the cache (named like the files, so VS Code highlights them),
# then VS Code shows them side by side. With the Talpy Den extension for
# VS Code (1.8 or newer) all of them open in one multi-file diff, through its
# vscode:// link; else each file opens with `code --diff`. `--turn` compares
# with what they were when you sent your last prompt; `--list` only prints
# the comparison (the VS Code extension opens it itself).

CHANGES_ONE_BY_ONE = 25  # files `code --diff` opens, at most
STATUS_EXTENSION = "wzaielamri.talpy-den"
STATUS_EXTENSION_CHANGES = (1, 8)  # its first version that opens CHANGES_LINK
STATUS_EXTENSION_TERMINALS = (1, 11)  # its first version that opens TERMINAL_LINK
CHANGES_LINK = "vscode://wzaielamri.talpy-den/changes"
CHANGES_FILE_MAX = td.CHANGES_FILE_MAX  # a file compared, at most
EXTENSION_FOLDERS = {"code": ".vscode", "code-insiders": ".vscode-insiders", "codium": ".vscode-oss",
                     "code-oss": ".vscode-oss"}


def git_original(path, missing=b""):
    """A file's content as of git's HEAD: missing (b"": new since) for a
    file git doesn't have there, None outside a git repository."""
    top = td.git_top(os.path.dirname(path))
    return None if top is None else td.git_committed(top, path, missing)


def read_bytes(path):
    """A plain file's content, else None (a pipe put there isn't waited for)."""
    return td.bytes_to_compare(path, None)[0]


def backup_content(profiles, sessions, name):
    """A file-history backup's content, from the folder of a session that wrote the chat."""
    for p in profiles:
        for sid in sessions:
            data = read_bytes(p.path / "file-history" / sid / name)
            if data is not None:
                return data
    return None


def changes_folder(home):
    """A new, empty folder for one comparison's copies (talpy_den's)."""
    return td.changes_folder(home)


def chat_comparison(home, extra_dirs, session_id, profile_dir=None, turn=False):
    """(ok, message, comparison) of what a chat changed: {"title", "folder",
    "items": [{"label", "path", "original", "created", "deleted"}]}, where
    original is a copy of the file before the chat (before its last turn),
    created means it didn't exist then and deleted that it's gone now."""
    profiles = td.discover_profiles(home, extra_dirs)
    ordered = sorted(profiles, key=lambda p: not (profile_dir and td.matches_profile(p, profile_dir)))
    path = next((t for t in (td.transcript_path(p, session_id) for p in ordered) if t is not None), None)
    if path is None:
        return False, "Can't find that chat's transcript", None
    rec = td.chat_edits(path)
    try:
        name, _, _ = td.read_chat_info(path, path.stat().st_size)
    except OSError:
        name = ""
    cwd = td.chat_folder(path) or ""
    skip = td.own_folders(profiles)
    if turn:
        if rec["snap"] is None:
            return False, "Claude kept no record of where the last turn started", None
        names = dict(rec["snapFiles"], **rec["turn"])  # each file's backup as of your last prompt
    else:
        names = {key: first[0] for key, first in rec["files"].items()}  # from before the chat first changed it
    wanted = {}
    for key, backup in names.items():
        full = td.absolute_path(key, cwd)
        if td.project_file(full, skip) and (backup is not False or full not in wanted):  # (named two ways: its backup)
            wanted[full] = backup
    told = {}
    if not turn:  # (what the chat's first Edit or Write of a file gave back, as the pane's review takes it)
        import pane
        unbacked = {full for full, backup in wanted.items() if backup is False}
        told = pane.tool_originals([path, *td.subagent_transcripts(path)], unbacked) if unbacked else {}
    folder, items, unknown, skipped = None, [], 0, 0
    for full in sorted(wanted):
        backup = wanted[full]
        created = backup is None
        if backup is None:
            original = b""  # it didn't exist yet
        elif backup is False:
            # no backup on record: what its first call gave back, else git's
            # last commit (a file git doesn't have may have been there before
            # the chat: unknown, not new)
            original, created = told[full] if full in told else (git_original(full, missing=None), False)
        else:
            original = backup_content(profiles, rec["sessions"], backup)
            if original is None:
                # Claude has removed the backup since. The file was there (it
                # was backed up): one git doesn't have wasn't empty, but unknown
                original = git_original(full, missing=None)
        if original is None:
            unknown += 1
            continue
        current, other = td.bytes_to_compare(full, CHANGES_FILE_MAX)
        if other:
            skipped += 1
            continue
        if current == original or (current is None and original == b"" and created):
            continue  # unchanged (or made and removed again)
        if folder is None:
            folder = changes_folder(home)
        copy = folder / str(len(items)) / os.path.basename(full)
        copy.parent.mkdir()
        copy.write_bytes(original)
        items.append({"label": td.file_label(full, cwd, home), "path": full, "original": str(copy),
                      "created": created,  # (one git has empty was there, empty)
                      "deleted": current is None})
    what = "in its last turn" if turn else "since it started"
    big = f"not compared here: over {CHANGES_FILE_MAX >> 20} MB, or not a plain file"
    if not items:
        more = "; ".join(([f"{unknown} with no earlier version to compare with"] if unknown else []) +
                         ([f"{skipped} {big}"] if skipped else []))
        return False, f"No changed files {what}" + (f" ({more})" if more else ""), None
    title = f"{name or 'Chat'}: {'last turn' if turn else 'all changes'}"
    message = f"{len(items)} changed file{'s' if len(items) != 1 else ''} {what}"
    if unknown:
        message += f"; {unknown} more with no earlier version to compare with"
    if skipped:
        message += f"; {skipped} more {big}"
    return True, message, {"title": title, "folder": cwd, "items": items}


def status_extension_opens_changes(code):
    """Has VS Code the Talpy Den extension, new enough for CHANGES_LINK?"""
    return status_extension_since(code, STATUS_EXTENSION_CHANGES)


def status_extension_since(code, since):
    """Has VS Code (code: its command) the Talpy Den extension, version
    since or newer?"""
    folder = EXTENSION_FOLDERS.get(os.path.basename(code or ""), ".vscode")
    installed = td.read_json(Path.home() / folder / "extensions" / "extensions.json")
    for ext in installed if isinstance(installed, list) else []:
        ident = ext.get("identifier") if isinstance(ext, dict) else None
        if isinstance(ident, dict) and str(ident.get("id", "")).lower() == STATUS_EXTENSION:
            try:
                version = tuple(int(x) for x in str(ext.get("version", "")).split(".")[:2])
            except ValueError:
                continue
            if version >= since:
                return True
    return False


def open_diffs(code, items):
    """One `code --diff ORIGINAL FILE` per file (in the window used last). A
    deleted file's side is an empty placeholder beside its original, made new
    (never through a link: the manifest comes from the cache, which another
    program may write); one there already is left as it is."""
    for item in items[:CHANGES_ONE_BY_ONE]:
        current = item["path"]
        if item.get("deleted"):
            current = os.path.join(os.path.dirname(item["original"]), "(deleted) " + os.path.basename(item["path"]))
            try:
                os.close(os.open(current, os.O_WRONLY | os.O_CREAT | os.O_EXCL | getattr(os, "O_NOFOLLOW", 0), 0o600))
            except OSError:
                pass  # (there already, or it can't be made: the diff shows what's there)
        with td.your_umask():
            subprocess.run([code, "--reuse-window", "--diff", item["original"], current], stdin=subprocess.DEVNULL,
                           stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=20, env=user_env())


def show_changes(home, extra_dirs, session_id, profile_dir=None, turn=False):
    """Open what a chat changed in VS Code (see chat_comparison)."""
    code, _ = td.vscode_app()
    if code is None:
        return False, "VS Code isn't installed: it shows the changes side by side"
    ok, message, comparison = chat_comparison(home, extra_dirs, session_id, profile_dir, turn)
    if not ok:
        return False, message
    return hand_over_comparison(code, comparison, message)


def inside(path, folder):
    """Is path (followed through links) inside folder?"""
    try:
        return os.path.realpath(path).startswith(os.path.realpath(folder) + os.sep)
    except (OSError, ValueError):
        return False


def open_comparison(manifest, allow=False):
    """Open a comparison the app wrote (its manifest: what --changes --list
    gave, as changes.json in the comparison's own folder) in VS Code. The
    manifest must be in the cache's changes folder, and so must its copies,
    and every path a whole one, as the VS Code extension takes them
    (comparisons.ts isComparison): another program may write there, and `code`
    takes a file named --install-extension=… for an option. An SSH
    host's or a container's ("host": pane.py --compare made it there) names
    its files and copies there, in a window connected to it
    (hand_over_remote_comparison; allow: as jump_remote_vscode's)."""
    code, _ = td.vscode_app()
    if code is None:
        return False, "VS Code isn't installed: a chat's changes open in VS Code's changes view"
    root = td.cache_dir(Path.home()) / "changes"
    comparison = td.own_json(Path(manifest)) if inside(manifest, root) else None
    items = comparison.get("items") if isinstance(comparison, dict) else None
    host = comparison.get("host") if isinstance(comparison, dict) else None
    import remote
    there = isinstance(host, str) and bool(remote.HOST_NAME.match(host))
    if not (isinstance(items, list) and items and isinstance(comparison.get("title"), str) and (host is None or there) and all(
            isinstance(i, dict) and all(isinstance(i.get(k), str) for k in ("label", "path", "original"))
            and i["path"].startswith("/") and i["original"].startswith("/")
            and (td.remote_copy(i["original"]) if there else inside(i["original"], root))
            for i in items)):
        return False, "That isn't one of Talpy Den's comparisons (they're kept for a day)"
    if not isinstance(comparison.get("folder"), str):
        comparison["folder"] = ""
    message = f"{len(items)} changed file{'s' if len(items) != 1 else ''}"
    if there:
        return hand_over_remote_comparison(code, comparison, message, Path(manifest), allow)
    return hand_over_comparison(code, comparison, message, Path(manifest))


def hand_over_remote_comparison(code, comparison, message, manifest, allow=False):
    """A comparison of an SSH host's or a container's chat: the Talpy Den
    extension's link to its manifest, in the VS Code window connected to it
    (raised; opened first, in the chat's folder there, once you said yes for
    that host or container: (None, the question) till then, as
    jump_remote_vscode asks), whose files are the host's. The extension runs
    here, in every window (extensionKind ui), and reads the manifest here."""
    host = comparison["host"]
    if not status_extension_opens_changes(code):
        return False, f"Comparing the files {remote_where(host)} in VS Code takes the Talpy Den extension for VS Code"
    if not shutil.which("xdg-open"):
        return False, "xdg-open is missing; can't hand the changes to VS Code"
    link = CHANGES_LINK + "?" + link_query({"file": str(manifest)})
    folder = comparison["folder"]
    prefer = os.path.basename(folder.rstrip("/"))
    missed = "the changes weren't shown"
    mains = vscode_connected_to(host)[0]
    if not mains and is_container(host):  # (one on an SSH host: its window's exec runs there, out of sight)
        import remote
        p = remote.place(host)
        mains = vscode_connected_to(p.host)[0] if p.host is not None else []
    if mains:
        open_remote_vscode_chat(host, 0, prefer=prefer, link=link, missed=missed)
        return True, f"Comparing {message} in VS Code ({remote_label(host)})"
    import remote
    if not remote.vscode_allowed(host, allow):
        return None, (f"Open VS Code attached to {remote_label(host)}? Dev Containers shares your SSH agent and Git credentials with it."
                      if is_container(host) else
                      f"Open VS Code connected to {host}? Its VS Code server can read your clipboard and open links here.")
    start_app([code, "--folder-uri", remote_folder_uri(host, folder)] if folder.startswith("/")
              else [code, "--remote", remote_authority(host)])
    later(lambda: open_remote_vscode_chat(host, 10, prefer=prefer, link=link, missed=missed))
    return True, f"Opening VS Code {remote_where(host)}; the changes show once it's connected"


def hand_over_comparison(code, comparison, message, manifest=None):
    """The comparison in VS Code (code: its command): with the Talpy Den
    extension (1.8 or newer), one changes view through its link to the
    comparison's manifest (written beside its copies, unless given), opened
    in the comparison's folder's window; else a `code --diff` per file, the
    first CHANGES_ONE_BY_ONE. message: what it compares, said in the answer."""
    folder = comparison["folder"]
    if status_extension_opens_changes(code) and shutil.which("xdg-open"):
        if manifest is None:
            manifest = Path(comparison["items"][0]["original"]).parent.parent / "changes.json"
            td.write_json_atomic(manifest, comparison)
        link = CHANGES_LINK + "?" + link_query({"file": str(manifest)})
        if folder and os.path.isdir(folder):
            start_vscode_chat(code, folder, link)  # the folder's window, then the link there
        else:
            open_link(shutil.which("xdg-open"), link)
        return True, f"Comparing {message} in VS Code"
    items = comparison["items"]
    later(lambda: open_diffs(code, items))
    if len(items) > CHANGES_ONE_BY_ONE:
        return True, f"Comparing {message} in VS Code (the first {CHANGES_ONE_BY_ONE}; " \
                     f"the Talpy Den extension for VS Code shows all of them in one view)"
    return True, f"Comparing {message} in VS Code"


def list_changes(home, extra_dirs, session_id, profile_dir=None, turn=False):
    """(ok, message, comparison) for the VS Code extension, which opens it itself."""
    return chat_comparison(home, extra_dirs, session_id, profile_dir, turn)


# ---------------------------------------------------------------- a subagent's run
#
# A subagent can't be opened in Claude Code from outside, so its whole run is
# saved as a Markdown file (talpy_den.agent_run) and opened in the app you
# use for those. The VS Code extension opens the file itself (--no-open).


def runs_folder(home):
    """The folder for saved runs; files older than a day are removed (once a day too: td.tidy_pictures)."""
    root = td.cache_dir(home)
    with td.own_folder(root, "agent-runs") as folder:
        td.let_go(folder, td.RUNS_NAMES, td.RUNS_KEEP_S)
    return root / "agent-runs"


def save_run(home, title, agent_id, markdown):
    """Write a subagent's run to a file named after it; its path."""
    name = " ".join(re.sub(r"[^\w .,()+!'-]+", " ", title or "").split())[:60].strip() or "Subagent"
    path = runs_folder(home) / f"{name} ({re.sub(r'[^A-Za-z0-9]', '', agent_id)[:8]}).md"
    td.write_atomic(path, markdown.encode("utf-8", "replace"), 0o600)  # (never through a link at its name)
    return path


def open_file(path):
    """Open a file in the app you use for its type; False without xdg-open."""
    opener = shutil.which("xdg-open")
    if opener is None:
        return False
    start_app([opener, str(path)])
    return True


# ---------------------------------------------------------------- Markdown files
#
# Plans and subagent runs are Markdown. They open to read, rendered: in
# Okular (it shows Markdown) where it's installed, else as a page in your
# browser (markdown_page.py, nothing but Python). The widget's setting
# markdownApp (shared with its other copies: settings.json) can also pick
# VS Code (rendered in the Talpy Den extension's own tab, 1.13 or newer;
# else its editor) or your own app for Markdown (often a text editor).

MARKDOWN_APPS = ("auto", "okular", "browser", "vscode", "default")
MARKDOWN_LINK = "vscode://wzaielamri.talpy-den/markdown"
STATUS_EXTENSION_MARKDOWN = (1, 13)  # its first version that opens MARKDOWN_LINK
MARKDOWN_PAGE_MAX = 8 * 1000 * 1000  # the most of a file as a page (a host's comes in at most this long)


def markdown_app(home):
    """What the widget's settings pick for Markdown files ("auto" when nothing)."""
    shared = td.shared_settings(td.cache_dir(home)) or {}
    app = (shared.get("values") or {}).get("markdownApp")
    return app if app in MARKDOWN_APPS else "auto"


def markdown_page(home, path):
    """A Markdown file as an HTML page in the cache (runs_folder: removed
    after a day), to read in a browser. OSError for one that's too big, or
    no file (a pipe in its place would never end)."""
    import markdown_page as mp
    with os.fdopen(os.open(path, os.O_RDONLY | os.O_NONBLOCK | os.O_CLOEXEC), "rb") as f:
        if not stat.S_ISREG(os.fstat(f.fileno()).st_mode):
            raise OSError("it isn't a file")
        data = f.read(MARKDOWN_PAGE_MAX + 1)
    if len(data) > MARKDOWN_PAGE_MAX:
        raise OSError("it's more than %d MB" % (MARKDOWN_PAGE_MAX // 10 ** 6))
    text = data.decode("utf-8", "replace").replace("\r\n", "\n").replace("\r", "\n")
    page = runs_folder(home) / (re.sub(r"[^A-Za-z0-9_.-]", "_", Path(path).stem)[:80] + ".html")
    td.write_atomic(page, mp.page(text).encode("utf-8", "replace"), 0o600)
    return page


def open_markdown(path, home=None, app=None):
    """Open a Markdown file to read, as markdown_app says (app: one of
    MARKDOWN_APPS in its place, the app's own setting): (ok, message)."""
    home = home or Path.home()
    app = app if app in MARKDOWN_APPS else markdown_app(home)
    okular = shutil.which("okular")
    if app in ("auto", "okular") and okular:
        start_app([okular, str(path)])
        return True, ""
    if app == "vscode":
        code, _ = td.vscode_app()
        opener = shutil.which("xdg-open")
        # (the extension's link shows plans and the runs saved here, nothing
        # else: a memory or a CLAUDE.md opens as a file)
        shown = Path(path).parent.name == "plans" or Path(path).parent == td.cache_dir(home) / "agent-runs"
        if code and opener and shown and status_extension_since(code, STATUS_EXTENSION_MARKDOWN):
            start_app([opener, MARKDOWN_LINK + "?" + link_query({"path": str(path)})])
            return True, ""
        if code:
            start_app([code, str(path)])
            return True, ""
    if app == "default":
        if open_file(path):
            return True, ""
    # (also when the app picked isn't there)
    if not shutil.which("xdg-open"):
        return False, f"Saved it as {path}, but there's no xdg-open to show it with"
    try:
        page = markdown_page(home, path)
    except OSError as exc:
        return False, f"Couldn't make a page of {path}: {exc}"
    open_file(page)
    return True, ""


MARKDOWN_VIEWERS = ("okular",)  # apps for Markdown files that only show them


def default_app(mime):
    """The desktop entry of your app for a type of file (xdg-mime), or ""."""
    tool = shutil.which("xdg-mime")
    if tool is None:
        return ""
    try:
        r = subprocess.run([tool, "query", "default", mime], stdin=subprocess.DEVNULL, capture_output=True,
                           text=True, timeout=10)
    except (OSError, subprocess.TimeoutExpired):
        return ""
    return r.stdout.strip() if r.returncode == 0 else ""


def edit_markdown(path, home=None, app=None):
    """Open a Markdown file itself, to change it: in VS Code when the
    settings pick it for Markdown (app: one of MARKDOWN_APPS in their place,
    the app's own setting), else in your app for Markdown files, or your app
    for text files when that one only shows them (Okular)."""
    home = home or Path.home()
    if (app if app in MARKDOWN_APPS else markdown_app(home)) == "vscode":
        code, _ = td.vscode_app()
        if code:
            start_app([code, str(path)])
            return True, ""
    launcher = shutil.which("gtk-launch")
    if launcher and any(v in default_app("text/markdown").lower() for v in MARKDOWN_VIEWERS):
        editor = default_app("text/plain")
        if editor and not any(v in editor.lower() for v in MARKDOWN_VIEWERS):
            start_app([launcher, editor, str(path)])
            return True, ""
    if open_file(path):
        return True, ""
    return False, f"There's no xdg-open to open {path} with"


def show_agent_run(home, extra_dirs, chat_id, agent_id, profile_dir=None, open_it=True):
    """Save a chat's subagent's run as Markdown and open it: (ok, message, file)."""
    ok, message, title, markdown = td.agent_run(home, extra_dirs, chat_id, agent_id, profile_dir)
    if not ok:
        return False, message, None
    path = save_run(home, title, agent_id, markdown)
    if open_it:
        ok, why = open_markdown(path, home)
        if not ok:
            return False, why, str(path)
    return True, message, str(path)


# ---------------------------------------------------------------- shared chats


def resume(home, extra_dirs, session_id, profile_dir=None):
    """Reopen a chat on a profile in a new terminal (claude --resume)."""
    profile, path = find_chat(home, extra_dirs, session_id, profile_dir)
    if profile is None:
        return False, "That chat isn't on this account"
    return resume_chat(profile, path, session_id, home, kept_options(home, extra_dirs, session_id, profile))


def resume_command_of(home, extra_dirs, session_id, profile_dir=None):
    """The same, but hand back the command that reopens it instead of opening
    a terminal (the VS Code extension runs it in one of its own, for a chat
    the Recap names that its status has no command for): (ok, message,
    command or None)."""
    profile, path = find_chat(home, extra_dirs, session_id, profile_dir)
    if profile is None:
        return False, "That chat isn't on this account", None
    claude = claude_in_terminal(home)
    if claude is None:
        return False, NO_CLAUDE, None
    folder = td.chat_folder(path)
    return True, "", td.in_folder(folder, resume_command(profile, session_id, home, folder, claude,
                                                         kept_options(home, extra_dirs, session_id, profile)))


def continue_on(home, extra_dirs, session_id, profile_dir, end_first=False):
    """Continue a chat on another account: share it with that account if it
    doesn't have it yet, then reopen it there in a terminal. end_first: a
    session that has it open idle here (one a usage limit stopped) quits first."""
    said = []
    target, there = sharing.give_to(td.discover_profiles(home, extra_dirs), session_id, profile_dir,
                                    sharing.store_root(home), end_first, home, said)
    if target is None:
        return False, there
    ok, message = resume_chat(target, there, session_id, home, sharing.moved_options(target, session_id, home))
    return ok, sharing.with_more(message, said)


def continue_command(home, extra_dirs, session_id, profile_dir, end_first=False):
    """The same, but hand back the command that reopens it there instead of
    opening a terminal (the VS Code extension runs it in one of its own):
    (ok, message, command or None)."""
    claude = claude_in_terminal(home)
    if claude is None:
        return False, NO_CLAUDE, None
    return sharing.continue_command(td.discover_profiles(home, extra_dirs), session_id, profile_dir,
                                    sharing.store_root(home), home, claude, end_first)


# ---------------------------------------------------------------- plans


def open_plan(home, extra_dirs, slug, profile_dir=None):
    """Open a plan file (open_markdown: rendered to read; with your own app
    for Markdown, a change you make there is the plan's)."""
    path = td.find_plan(td.discover_profiles(home, extra_dirs), slug, profile_dir, home)
    if path is None:
        return False, "That plan isn't there anymore"
    ok, why = open_markdown(path, home)
    if not ok:
        return False, why
    return True, f"Opened the plan {td.plan_title(path) or slug}"


def edit_plan(home, extra_dirs, slug, profile_dir=None):
    """Open a plan's Markdown file itself, to change it (edit_markdown)."""
    path = td.find_plan(td.discover_profiles(home, extra_dirs), slug, profile_dir, home)
    if path is None:
        return False, "That plan isn't there anymore"
    ok, why = edit_markdown(path, home)
    return (True, f"Opened the plan's file {td.short_folder(str(path), home)}") if ok else (False, why)


def open_memory(home, extra_dirs, path, edit=False):
    """One of Claude's memories (a file of a profile's projects/*/memory):
    rendered to read, or (edit) itself, to change it."""
    found = td.memory_file(td.discover_profiles(home, extra_dirs), path)
    if found is None:
        return False, "That isn't one of Claude's memories (anymore)"
    ok, why = (edit_markdown if edit else open_markdown)(found, home)
    return (True, "") if ok else (False, why)


def edit_remote_file(host, path):
    """Open a file of an SSH host (Remote-SSH) or a container (Dev
    Containers) in VS Code, to change it."""
    import remote
    container = is_container(host)
    code, _ = td.vscode_app()
    if code is None:
        return False, ("Changing a file in a container needs VS Code (with Dev Containers)" if container
                       else "Changing a file of an SSH host needs VS Code (with Remote - SSH)")
    if not path.startswith("/"):
        return False, f"Not a path {remote_where(host)}: {path}"
    start_app([code, "--file-uri", remote_folder_uri(remote.check_host(host), path)])
    return True, f"Opened {path} {remote_where(host)} in VS Code"


# ---------------------------------------------------------------- feedback on a plan


def send_plan_feedback(home, extra_dirs, slug, profile_dir, chat_id, comments=(), print_command=False):
    """Send your feedback on a plan (what you changed in its file, your
    comments on its lines: td.plan_feedback) to the chat that made it, which
    revises the plan in plan mode. A chat with no process reopens in a
    terminal in plan mode with it (print_command: the command that does, for
    VS Code's terminal); one idle in tmux gets it typed into its pane; else
    it goes to the clipboard and the chat comes up, to paste it there (with
    print_command, the caller does both); not once it's in the prompt there,
    unsent (that's what it says then). (ok, message, extra): extra's
    "how" is "resumed", "typed" or "clipboard", with "text" and "copied", and
    "profile", the account whose Claude has it open. A shared chat gets it on
    the account it goes on with (td.account_of)."""
    profiles = td.discover_profiles(home, extra_dirs)
    plan = td.find_plan(profiles, slug, profile_dir, home)
    if plan is None:
        return False, "That plan isn't there anymore", {}
    chat_profile, transcript = (find_chat(home, extra_dirs, chat_id) if chat_id != "-"
                                else td.plan_chat(profiles, slug))
    if transcript is None:
        return False, "The chat that made it isn't there anymore: carry the plan out in a new chat instead", {}
    chat_id = transcript.stem
    asked = next((p for p in profiles if profile_dir and td.matches_profile(p, profile_dir)), None)
    on = td.account_of(home, profiles, chat_id, asked if asked and td.transcript_path(asked, chat_id) else chat_profile)
    if td.transcript_path(on, chat_id) is not None:
        chat_profile, transcript = on, td.transcript_path(on, chat_id)
    text = td.plan_feedback(plan, td.claude_plan(transcript, slug), comments, home)
    if not text:
        return False, "Nothing to send: the plan is as Claude wrote it, and there are no comments", {}
    entry, runs_on = next(((e, p) for e, p in td.open_chats(profiles, chat_id, chat_profile) if not e.get("parkedJobId")),
                          (None, None))
    if entry is None:
        claude = claude_in_terminal(home)
        if claude is None:
            return False, NO_CLAUDE, {}
        folder = td.chat_folder(transcript)
        # (a background session keeps its own options: flags would start a copy of it)
        mode = [] if was_background(profiles, chat_id) else ["--permission-mode", "plan"]
        command = td.claude_command(chat_profile, ["--resume", chat_id, *mode, td.prompt_arg(text)], home, None, folder, claude)
        if print_command:
            return True, "Reopening the chat in plan mode with your feedback", {"how": "resumed",
                                                                               "command": td.in_folder(folder, command)}
        if not open_terminal(folder, command):
            return False, "No terminal found to reopen the chat in", {}
        return True, "Reopened the chat in plan mode with your feedback", {"how": "resumed"}
    state, hint = td.session_state(entry), ""
    if entry.get("kind") == "interactive" and entry.get("tmux") and state == "idle":
        import pane
        ok, why = tmux_paste(entry, text)
        if ok:
            return True, "Sent your feedback to the chat (typed into its tmux pane)", {"how": "typed"}
        if pane.waits_there(why):
            return False, why, {}
        hint = pane.then_paste(why)
    hint = hint or ("Choose to keep planning there, then paste it" if state == "waiting"
                    else "Paste it into the chat (Ctrl+Shift+V in a terminal)")
    if print_command:
        return True, hint, {"how": "clipboard", "text": text, "copied": False, "profile": runs_on.key}
    copied = copy_to_clipboard(text)
    # the session that has it open, on the account it runs on (a shared
    # chat's transcript is in several: by the first, a second claude --resume
    # of it would start)
    jump(home, extra_dirs, chat_id, runs_on.key)
    return True, f"Your feedback is in the clipboard. {hint}." if copied else hint, \
        {"how": "clipboard", "text": "" if copied else text, "copied": copied}


def was_background(profiles, chat_id):
    """Did the chat run as a background session (a job record names it)?"""
    for p in profiles:
        job = td.read_json(p.path / "jobs" / chat_id[:8] / "state.json")
        if isinstance(job, dict) and job.get("sessionId") == chat_id:
            return True
    return False


def tmux_paste(entry, text):
    """Paste text into the tmux pane of a chat and send it (Enter): (ok, message)."""
    import pane
    return pane.tmux_type(entry, text)


def copy_to_clipboard(text):
    """Put text on the clipboard (wl-copy on Wayland, else xclip or xsel): whether it worked."""
    tools = ([["wl-copy"]] if os.environ.get("WAYLAND_DISPLAY") else []) \
        + [["xclip", "-selection", "clipboard"], ["xsel", "--clipboard", "--input"]]
    for args in tools:
        exe = shutil.which(args[0])
        if exe is None:
            continue
        try:  # (they stay on to hand it out: not with our output, which the widget waits for)
            r = subprocess.run([exe, *args[1:]], input=text.encode(), stdout=subprocess.DEVNULL,
                               stderr=subprocess.DEVNULL, timeout=5)
        except (OSError, subprocess.TimeoutExpired):
            continue
        if r.returncode == 0:
            return True
    return False


def share_plan(home, extra_dirs, slug, profile_dir=None, to=None):
    """Share a plan (from profile_dir's copy) with every profile, or only with to."""
    return sharing.plan_sharing(td.discover_profiles(home, extra_dirs), slug, profile_dir, True, to, home)


def unshare_plan(home, extra_dirs, slug, profile_dir):
    """Keep a shared plan on profile_dir only."""
    return sharing.plan_sharing(td.discover_profiles(home, extra_dirs), slug, profile_dir, False, home=home)


def share(home, extra_dirs, session_id, profile_dir=None):
    """Share a chat with every profile (from profile_dir's copy, if given)."""
    return sharing.share_with_all(td.discover_profiles(home, extra_dirs), session_id, sharing.store_root(home),
                                  profile_dir, home)


def unshare(home, extra_dirs, session_id, profile_dir):
    """Make a shared chat a normal chat of one profile again; the others lose it."""
    return sharing.keep_only_on(td.discover_profiles(home, extra_dirs), session_id, profile_dir,
                                sharing.store_root(home), home)


def who_has(home, extra_dirs, session_id):
    """The accounts that have a chat (sharing.who_has)."""
    return True, "", {"on": sharing.who_has(td.discover_profiles(home, extra_dirs), session_id, home)}


def join_copies(home, extra_dirs, session_id, profile_dir=None):
    """Make the copies of a chat that came apart one again (sharing.join)."""
    return sharing.join(td.discover_profiles(home, extra_dirs), session_id, sharing.store_root(home), home)


def dismiss(home, extra_dirs, session_id, kept=None):
    """Hide a finished chat from its list. Nothing of Claude's is touched.
    kept: the chat that keeps going it is (its row's session may be another
    one it was resumed in): it doesn't any more (td.hide_item)."""
    return td.hide_item(td.cache_dir(home), "chats", session_id, kept)


def undismiss_all(home, extra_dirs, _session_id=None):
    on = _session_id[1:] if _session_id and _session_id.startswith("@") else ""
    return td.show_hidden(td.cache_dir(home), "chats", on)


def move_plan(home, extra_dirs, slug, profile_dir=None, into=None, back=False, setting=True, if_exists=None,
              describe=False):
    """Move a plan into a project's plans folder, or back into an account's
    (sharing.move_plan), or (describe) say what that would do; a starred one
    stays starred under the name it gets (keep both): (ok, message, the
    rest of its answer)."""
    answer = sharing.move_plan(td.discover_profiles(home, extra_dirs), home, slug, profile_dir, into, back, setting,
                               if_exists, describe)
    if answer["ok"] and not describe:
        follow_plan(td.cache_dir(home), slug, answer.get("slug") or slug)
    return answer.pop("ok"), answer.pop("message"), answer


def follow_plan(cache_root, slug, new_slug, host=""):
    """A plan moved under another name (keep both): starred, it's starred
    under it too, and a queued task that carries it out takes it by that
    name (the queue is kept here, an SSH host's tasks too)."""
    if new_slug == slug:
        return
    if slug in td.starred_of(td.load_stars(cache_root), host)["plans"]:
        td.change_stars(cache_root, "plans", new_slug, host, on=True)

    def rename(tasks):
        mine = [t for t in tasks if t.get("plan") == slug and (t.get("host") or "") == (host or "")]
        for t in mine:
            t["plan"] = new_slug
        return bool(mine)
    td.change_queue(cache_root, edit=rename)


def delete_item(home, extra_dirs, kind, item, profile_dir=None, describe=False):
    """Delete a chat, a plan or a memory (kind chat, plan, memory) to the
    Trash, or (describe) say what would go (sharing.delete): (ok, message,
    the rest of its answer)."""
    answer = sharing.delete(td.discover_profiles(home, extra_dirs), kind, item, profile_dir,
                            sharing.store_root(home), home, describe)
    return answer.pop("ok"), answer.pop("message"), answer


USAGE = ("usage: jump.py [--stop [--busy] | --interrupt] SESSION_ID [--profile PROFILE] [--config-dir DIR]...\n"
         "       jump.py --job ID   (a jobs file id: what a click on its row does)\n"
         "       jump.py --save-settings JSON --by WIDGET [--unless-default]\n"
         "       jump.py --new-chat PROFILE_DIRNAME [--cwd FOLDER | --choose-folder] [--vscode | --bg]\n"
         "               [--prompt TEXT] [--plan SLUG [--plan-profile PROFILE]] [--config-dir DIR]...\n"
         "               [--model MODEL] [--effort LEVEL] [--permission-mode MODE]   (also with --queue)\n"
         "       jump.py --resume|--continue|--unshare SESSION_ID --profile PROFILE\n"
         "       jump.py --resume SESSION_ID [--profile PROFILE] --print-command   (the command that reopens it)\n"
         "       jump.py --continue SESSION_ID --profile PROFILE [--end-first] [--print-command]\n"
         "               (share it and reopen it there, or print the command; --end-first: quit an idle Claude that has it open first)\n"
         "       jump.py --continue SESSION_ID --profile PROFILE --describe   (whether it could be)\n"
         "       jump.py --open-plan|--edit-plan|--share-plan|--unshare-plan SLUG [--profile PROFILE] [--to PROFILE]\n"
         "       jump.py --remote-edit HOST PATH   (a file of an SSH host, in VS Code)\n"
         "       jump.py --open-memory|--edit-memory PATH\n"
         "       jump.py --plan-feedback SLUG --profile PROFILE --chat CHAT_ID|- [--comments JSON] [--print-command]\n"
         "               (- : the chat whose slug it is)\n"
         "       jump.py --queue PROFILE [--cwd FOLDER | --choose-folder] --at MS [--prompt TEXT] [--plan SLUG [--plan-profile P]]\n"
         "               [--host HOST] [--account TITLE] [--scheduled]\n"
         "               (a background task that starts at MS: a limit's reset, or --scheduled: a time you picked)\n"
         "       jump.py --queue-continue CHAT_ID --profile PROFILE --at MS [--cwd FOLDER] [--prompt TEXT] [--name NAME]\n"
         "               [--host HOST] [--account TITLE] [--keep]\n"
         "               (go on with a chat a usage limit stopped, at MS; --keep: and after every later limit, until --keep-off)\n"
         "       jump.py --keep-going CHAT_ID --profile PROFILE [--cwd FOLDER] [--name NAME] [--host HOST]\n"
         "               | --keep-off CHAT_ID [--host HOST] | --user-stopped CHAT_ID [--host HOST]\n"
         "               (--user-stopped: you stopped it another way: it goes on after its next limit only)\n"
         "       jump.py --stop SESSION_ID [--profile PROFILE] [--busy] --and-keep-off CHAT_ID   (and Keep going off)\n"
         "       jump.py --stop|--interrupt|--dismiss SESSION_ID ... --kept CHAT_ID   (of a chat that keeps going)\n"
         "               (a chat goes on by itself after every usage limit, until --keep-off)\n"
         "       jump.py --unqueue TASK_ID[,TASK_ID]... | --start-queued TASK_ID [--now]\n"
         "               (--now: Start It Now; a chat's go-on ends the background commands it waits for at once)\n"
         "       jump.py --star|--unstar CHAT_ID [--host HOST]   (starred: listed under the account's Starred)\n"
         "       jump.py --mark CHAT_ID [--color red|orange|yellow|green|cyan|blue|purple|magenta|black|white|none] [--notify on|off]\n"
         "               [--hold done|snooze|none [--until MS] [--said WORD] [--ask TOOL_USE] [--held-at MS]]\n"
         "               [--host HOST]   (its colour, Notify me and hold, only what's given; off: it never notifies;\n"
         "               a hold: you put it aside while it needed you, until --until; --held-at: only that hold goes)\n"
         "       jump.py --hide chats|plans|memories|projects ID | --show-hidden chats|plans|memories|projects\n"
         "       jump.py --delete-chat CHAT_ID | --delete-plan SLUG [--profile PROFILE] [--describe]\n"
         "       jump.py --delete-memory KEY [--describe]   (to the Trash; --describe: the question to ask first)\n"
         "       jump.py --move-plan SLUG [--profile PROFILE] [--into FOLDER | --back] [--no-setting]\n"
         "               [--if-exists keep|replace] [--describe]\n"
         "       jump.py --star-plan|--unstar-plan SLUG [--host HOST]\n"
         "       jump.py --requeue TASK_ID --at MS   (it waits on until MS)\n"
         "       jump.py --share|--join|--who SESSION_ID\n"
         "       jump.py --remote-vscode HOST SESSION_ID [--cwd FOLDER_ON_HOST] [--allow-vscode]\n"
         "       jump.py --remote-terminal HOST [--name SESSION_NAME] [--vscode-terminal PID [--cwd FOLDER_ON_HOST]]\n"
         "       jump.py --vscode-link SESSION_ID LINK [--profile PROFILE_DIR] [--config-dir DIR]...\n"
         "       jump.py --remote-new-vscode HOST [--cwd FOLDER_ON_HOST] [--account CONFIG_DIR|-]\n"
         "               [--prompt TEXT] [--plan SLUG [--plan-profile PROFILE]]\n"
         "       jump.py --resume SESSION_ID --profile PROFILE --vscode\n"
         "       jump.py --remote-resume-vscode HOST SESSION_ID [--cwd FOLDER_ON_HOST]\n"
         "       jump.py --changes CHAT_ID [--profile PROFILE] [--turn] [--list]\n"
         "       jump.py --phone MESSAGE [--device ID]\n"
         "       jump.py --phone-targets [--device ID]\n"
         "       jump.py --phone-devices\n"
         "       jump.py --paste-image\n"
         "       jump.py --agent-run AGENT_ID --chat CHAT_ID [--profile PROFILE] [--no-open]\n"
         "       jump.py --run-in-terminal LINE [--cwd DIR]   (LINE in your terminal app, then your shell; DIR: home)\n"
         "       jump.py --show-markdown PATH [--markdown-app auto|okular|browser|vscode|default]   (to read)\n"
         "       jump.py --edit-markdown PATH [--markdown-app auto|okular|browser|vscode|default]   (to change it)\n"
         "       jump.py --open-comparison MANIFEST [--allow-vscode]   (a comparison --changes --list or, a host's,\n"
         "                                     pane.py --compare gave, in VS Code)")


def stop_on_term(signum, frame):
    """Given up on (e.g. a folder dialog nobody answered): exiting through
    Python ends what subprocess.run runs (the dialog) too."""
    sys.exit(128 + signum)


# What may come on stdin (td.stdin_texts): your own words (a task, comments on a plan), a chat's (a text to your phone, what it
# had said when you put it aside) and a line for a terminal, which may hold a task
STDIN_TEXTS = ("--prompt", "--comments", "--phone", "--said", "--ask", "--run-in-terminal")


def main(argv=None):
    if argv is None:
        signal.signal(signal.SIGTERM, stop_on_term)
    td.private_umask()   # (what it makes is yours alone; what it starts has your own umask)
    args = td.stdin_texts(sys.argv[1:] if argv is None else list(argv), STDIN_TEXTS)
    if args is None:
        sys.exit(USAGE)
    if args[:1] == ["--job"]:  # --job ID, and nothing else: no other option is reachable through it
        if len(args) != 2:
            sys.exit(USAGE)
        ok, message = jump_job_id(Path.home(), shared_extra_dirs(Path.home()), args[1])
        print(json.dumps({"ok": bool(ok), "message": message}))
        return
    if args[:1] == ["--place-window"] and len(args) == 3:  # --place-window CAPTION X,Y,W,H
        try:
            x, y, w, h = (int(float(v)) for v in args[2].split(","))
        except ValueError:
            sys.exit(USAGE)
        ok = place_window(args[1], x, y, w, h)
        print(json.dumps({"ok": bool(ok), "message": "" if ok else "KWin didn't take it"}))
        return
    # --vscode-link SESSION_ID LINK [--profile PROFILE_DIR] [--config-dir DIR]...
    if args[:1] == ["--vscode-link"] and len(args) >= 3:
        on, dirs = (args[4], args[5:]) if args[3:4] == ["--profile"] and len(args) > 4 else (None, args[3:])
        if len(dirs) % 2 or any(d != "--config-dir" for d in dirs[::2]):
            sys.exit(USAGE)
        ok, message = open_vscode_link(Path.home(), dirs[1::2], args[1], args[2], on)
        print(json.dumps({"ok": ok, "message": message}))
        return
    extra, session_id, action, folder, profile_dir = [], None, jump, None, None
    remote_host, name_arg, choose, vscode, print_command = None, "", False, False, False
    busy, settings_json, settings_by, unless_default = False, None, "", False
    turn, listing, device, devices = False, False, None, None
    agent_id, open_it, run_file, account, vscode_terminal = None, True, None, None, None
    task, background, end_first, to = Task(), False, False, None
    start_at, queue_host, account_title, scheduled, keep = None, "", "", False, False
    start_now = False
    feedback_plan, comments, extra_out, hide_kind, describe = None, [], {}, None, False
    keep_off_chat = None
    kept_chat = None  # (--kept: the chat that keeps going a stop, an interrupt or a hide is of, td.note_user_stop)
    into, back, setting, if_exists = None, False, True, None
    allow_vscode = False
    run_line, markdown_choice = None, None  # (--run-in-terminal's line; --markdown-app's app)
    mark_color, mark_notify = None, None  # (--mark's --color and --notify: only what's given changes)
    mark_hold = None  # (--mark's --hold, with its --until, --said, --ask and --held-at)
    while args:
        arg = args.pop(0)
        if arg == "--config-dir" and args:
            extra.append(args.pop(0))
        elif arg == "--prompt" and args:
            task.text = args.pop(0)
        elif arg == "--plan" and args:
            task.plan = args.pop(0)
        elif arg == "--plan-profile" and args:
            task.plan_profile = args.pop(0)
        elif arg == "--model" and args:
            task.model = args.pop(0) or None
        elif arg == "--effort" and args:
            task.effort = args.pop(0) or None
        elif arg == "--permission-mode" and args:
            task.mode = args.pop(0) or None
        elif arg == "--bg":
            background = True
        elif arg == "--queue" and args:
            action, session_id = queue_task, args.pop(0)  # the profile
        elif arg == "--queue-continue" and args:
            action, session_id = queue_continue, args.pop(0)  # the chat
        elif arg in ("--keep-going", "--keep-off") and args:
            action, session_id = (keep_going if arg == "--keep-going" else keep_off), args.pop(0)  # the chat
        elif arg == "--user-stopped" and args:
            action, session_id = user_stopped, args.pop(0)  # the chat that keeps going
        elif arg == "--kept" and args:
            kept_chat = args.pop(0)
        elif arg == "--requeue" and args:
            action, session_id = requeue, args.pop(0)  # the task's id
        elif arg in ("--star", "--unstar", "--star-plan", "--unstar-plan") and args:
            action, session_id = arg, args.pop(0)  # the chat, or the plan's slug
        elif arg == "--mark" and args:
            action, session_id = arg, args.pop(0)  # the chat
        elif arg == "--color" and args:
            mark_color = args.pop(0)
        elif arg == "--notify" and args and args[0] in ("on", "off"):
            mark_notify = args.pop(0)
        elif arg == "--hold" and args and args[0] in ("done", "snooze", "none"):
            mark_hold = dict(mark_hold or {"until": None, "said": None, "ask": None, "held_at": None}, kind=args.pop(0))
        elif arg in ("--until", "--held-at") and args and args[0].isdigit() and mark_hold is not None:
            mark_hold[arg[2:].replace("-", "_")] = int(args.pop(0))
        elif arg in ("--said", "--ask") and args and mark_hold is not None:
            mark_hold[arg[2:]] = args.pop(0)
        elif arg in ("--unqueue", "--start-queued") and args:
            action, session_id = (unqueue if arg == "--unqueue" else start_queued), args.pop(0)  # the task's id
        elif arg == "--now":
            start_now = True  # (with --start-queued: Start It Now ends what a chat's go-on waits for at once)
        elif arg == "--at" and args and args[0].isdigit():
            start_at = int(args.pop(0))
        elif arg == "--scheduled":
            scheduled = True
        elif arg == "--keep":
            keep = True
        elif arg in ("--open-memory", "--edit-memory") and args:
            action, session_id = arg, args.pop(0)  # the memory's file
        elif arg == "--plan-feedback" and args:
            action, feedback_plan = send_plan_feedback, args.pop(0)
        elif arg == "--comments" and args:
            try:
                comments = json.loads(args.pop(0))
            except ValueError:
                sys.exit(USAGE)
            if not isinstance(comments, list):
                sys.exit(USAGE)
        elif arg == "--host" and args and args[0]:
            queue_host = args.pop(0)
        elif arg == "--account" and args and action in (queue_task, queue_continue):
            account_title = args.pop(0)
        elif arg == "--end-first":
            end_first = True
        elif arg == "--to" and args:
            to = args.pop(0)
        elif arg in ("--open-plan", "--edit-plan", "--share-plan", "--unshare-plan") and args:
            action = {"--open-plan": open_plan, "--edit-plan": edit_plan, "--share-plan": share_plan,
                      "--unshare-plan": unshare_plan}[arg]
            session_id = args.pop(0)  # the plan's slug
        elif arg == "--print-command":
            print_command = True
        elif arg == "--profile" and args:
            profile_dir = args.pop(0)
        elif arg == "--stop":
            action = stop
        elif arg == "--busy":
            busy = True
        elif arg == "--and-keep-off" and args:
            keep_off_chat = args.pop(0)  # (with --stop: the chat that keeps going)
        elif arg == "--interrupt":
            action = interrupt
        elif arg == "--changes":
            action = show_changes
        elif arg == "--phone" and args:
            action, session_id = send_to_phone, args.pop(0)  # the message
        elif arg == "--device" and args:
            device = args.pop(0)
        elif arg == "--agent-run" and args:
            action, agent_id = show_agent_run, args.pop(0)
        elif arg == "--chat" and args:
            session_id = args.pop(0)
        elif arg == "--no-open":
            open_it = False
        elif arg == "--phone-devices":
            action, session_id = phone_devices, "-"
        elif arg == "--phone-targets":
            action, session_id = phone_targets, "-"
        elif arg == "--paste-image":
            action, session_id = paste_image, "-"
        elif arg == "--save-image" and args:
            action, image_type, session_id = save_image, args.pop(0), "-"
        elif arg == "--copy-image" and args:
            action, attach_path, session_id = copy_image, args.pop(0), "-"
        elif arg == "--screenshot":
            action, session_id = screenshot, "-"
        elif arg == "--attach" and args:
            action, attach_path, session_id = attach_file, args.pop(0), "-"
        elif arg == "--pick-files":
            action, session_id = pick_files, "-"
            attach_path = args.pop(0) if args and not args[0].startswith("--") else ""
        elif arg == "--pick-folder" and args:
            action, attach_path, session_id = pick_folder, args.pop(0), "-"
        elif arg == "--trust-folder" and args:
            action, attach_path, session_id = trust_folder, args.pop(0), "-"
        elif arg == "--turn":
            turn = True
        elif arg == "--list":
            listing = True
        elif arg == "--save-settings" and args:
            action, settings_json, session_id = save_settings, args.pop(0), session_id or "-"
        elif arg == "--by" and args:
            settings_by = args.pop(0)
        elif arg == "--unless-default":
            unless_default = True
        elif arg == "--new-chat":
            action = new_chat
        elif arg == "--choose-folder":
            choose = True
        elif arg == "--vscode":
            vscode = True
        elif arg == "--dismiss":
            action = dismiss
        elif arg == "--undismiss-all":
            action, session_id = undismiss_all, session_id or "-"
        elif arg == "--here" and action is undismiss_all:
            session_id = "@"
        elif arg == "--on" and args and action is undismiss_all:
            session_id = "@" + args.pop(0)
        elif arg == "--hide" and len(args) >= 2:
            action, hide_kind, session_id = arg, args.pop(0), args.pop(0)
        elif arg == "--show-hidden" and args:
            action, hide_kind, session_id = arg, args.pop(0), "-"
        elif arg in ("--delete-chat", "--delete-plan", "--delete-memory") and args:
            action, session_id = arg, args.pop(0)  # the chat, the plan's slug or the memory's key
        elif arg == "--move-plan" and args:
            action, session_id = move_plan, args.pop(0)  # the plan's slug
        elif arg == "--into" and args:
            into = args.pop(0)
        elif arg == "--back":
            back = True
        elif arg == "--no-setting":
            setting = False
        elif arg == "--if-exists" and args and args[0] in sharing.IF_EXISTS:
            if_exists = args.pop(0)
        elif arg == "--describe":
            describe = True
        elif arg == "--allow-vscode":
            allow_vscode = True
        elif arg == "--run-in-terminal" and args:
            action, run_line, session_id = arg, args.pop(0), "-"
        elif arg in ("--show-markdown", "--edit-markdown", "--open-comparison") and args:
            action, session_id = arg, args.pop(0)  # the Markdown file, or the comparison's manifest
        elif arg == "--markdown-app" and args and args[0] in MARKDOWN_APPS:
            markdown_choice = args.pop(0)
        elif arg in ("--remote-vscode", "--remote-resume-vscode", "--remote-edit") and len(args) >= 2:
            # (the chat's id, or the file, is the word after HOST: a host's id that is a flag isn't taken for one)
            action, remote_host, session_id = arg, args.pop(0), args.pop(0)
            if arg != "--remote-edit" and not td.valid_id(session_id):
                sys.exit(USAGE)
        elif arg in ("--remote-terminal", "--remote-new-vscode") and args:
            action, remote_host = arg, args.pop(0)
        elif arg == "--name" and args:
            name_arg = args.pop(0)
        elif arg == "--vscode-terminal" and args and args[0].isdigit():
            vscode_terminal = int(args.pop(0))
        elif arg in ("--resume", "--continue", "--share", "--unshare", "--join", "--who"):
            action = {"--resume": resume, "--continue": continue_on, "--share": share, "--unshare": unshare,
                      "--join": join_copies, "--who": who_has}[arg]
        elif arg == "--cwd" and args:
            folder = args.pop(0)
        elif arg == "--account" and args:
            account = args.pop(0)
        elif session_id is None and not arg.startswith("-"):
            session_id = arg
        else:
            sys.exit(USAGE)
    if action in ("--remote-terminal", "--remote-new-vscode"):
        session_id = session_id or "-"
    if vscode_terminal and action != "--remote-terminal":
        sys.exit(USAGE)
    if not session_id or (action in (continue_on, unshare, unshare_plan, queue_continue, keep_going) and not profile_dir):
        sys.exit(USAGE)
    if print_command and (action not in (continue_on, send_plan_feedback, resume) or (action is resume and vscode)):
        sys.exit(USAGE)
    if (action is send_plan_feedback) != (feedback_plan is not None) or (comments and action is not send_plan_feedback):
        sys.exit(USAGE)
    if (task or background) and action not in (new_chat, "--remote-new-vscode", queue_task, queue_continue):
        sys.exit(USAGE)
    if (action in (queue_task, queue_continue, requeue)) != (start_at is not None) \
            or (queue_host and action not in (queue_task, queue_continue, keep_going, keep_off, user_stopped, "--star",
                                              "--unstar", "--star-plan", "--unstar-plan", "--mark")):
        sys.exit(USAGE)
    if (mark_color is not None or mark_notify is not None or mark_hold is not None) and action != "--mark":
        sys.exit(USAGE)
    if action is queue_continue and (task.plan or background):
        sys.exit(USAGE)
    if (scheduled and action is not queue_task) or (keep and action is not queue_continue):
        sys.exit(USAGE)
    if choose and (action not in (new_chat, queue_task) or queue_host):
        sys.exit(USAGE)
    if (background and vscode) or (end_first and action is not continue_on) or (to and action is not share_plan):
        sys.exit(USAGE)
    if vscode and action is resume and not profile_dir:
        sys.exit(USAGE)
    if (turn or listing) and action is not show_changes:
        sys.exit(USAGE)
    if not open_it and action is not show_agent_run:
        sys.exit(USAGE)
    if describe and action not in ("--delete-chat", "--delete-plan", "--delete-memory", move_plan, continue_on):
        sys.exit(USAGE)
    if (into is not None or back or not setting or if_exists is not None) and action is not move_plan or (into and back):
        sys.exit(USAGE)
    if keep_off_chat is not None and action is not stop:
        sys.exit(USAGE)
    if kept_chat is not None and (action not in (stop, interrupt, dismiss, "--hide") or not td.valid_id(kept_chat)):
        sys.exit(USAGE)
    if markdown_choice is not None and action not in ("--show-markdown", "--edit-markdown"):
        sys.exit(USAGE)
    command, comparison = None, None
    try:
        if action is send_plan_feedback:
            ok, message, extra_out = send_plan_feedback(Path.home(), extra, feedback_plan, profile_dir, session_id,
                                                        comments, print_command)
            command = extra_out.pop("command", None)
        elif describe and action is continue_on:
            home = Path.home()
            ok, message = sharing.could_give(td.discover_profiles(home, extra), session_id, profile_dir, sharing.store_root(home))
        elif print_command and action is resume:
            ok, message, command = resume_command_of(Path.home(), extra, session_id, profile_dir)
        elif print_command:
            ok, message, command = continue_command(Path.home(), extra, session_id, profile_dir, end_first)
        elif action is continue_on:
            ok, message = continue_on(Path.home(), extra, session_id, profile_dir, end_first)
        elif action is share_plan:
            ok, message = share_plan(Path.home(), extra, session_id, profile_dir, to)
        elif action is queue_task and choose:
            ok, message = new_chat_choosing_folder(
                Path.home(), extra, session_id,
                lambda home, extra_dirs, dirname, chosen, task: queue_task(home, extra_dirs, dirname, chosen, task, start_at,
                                                                          account=account_title, scheduled=scheduled), task)
        elif action is queue_task:
            ok, message = queue_task(Path.home(), extra, session_id, folder, task, start_at, queue_host, account_title,
                                     scheduled)
        elif action is queue_continue:
            ok, message = queue_continue(Path.home(), extra, session_id, profile_dir, folder, task.text, start_at,
                                         queue_host, account_title, name_arg, keep)
        elif action is keep_going:
            ok, message = keep_going(Path.home(), extra, session_id, profile_dir, folder, name_arg, queue_host)
        elif action is keep_off:
            ok, message = keep_off(Path.home(), extra, session_id, queue_host)
        elif action is user_stopped:
            ok, message = user_stopped(Path.home(), extra, session_id, queue_host)
        elif action is start_queued:
            ok, message = start_queued(Path.home(), extra, session_id, extra_out, now=start_now)
        elif action is unqueue:
            ok, message = unqueue(Path.home(), extra, session_id, extra_out)
        elif action is requeue:
            ok, message = requeue(Path.home(), extra, session_id, start_at)
        elif action in ("--star", "--unstar", "--star-plan", "--unstar-plan"):
            ok, message = star(Path.home(), "plans" if action.endswith("plan") else "chats", session_id, queue_host,
                               on=action.startswith("--star"))
        elif action == "--mark":
            ok, message = mark(Path.home(), session_id, mark_color, mark_notify, queue_host, mark_hold)
        elif action in (open_plan, edit_plan, unshare_plan):
            ok, message = action(Path.home(), extra, session_id, profile_dir)
        elif action in ("--delete-chat", "--delete-plan", "--delete-memory"):
            ok, message, extra_out = delete_item(Path.home(), extra, action[len("--delete-"):], session_id, profile_dir,
                                                 describe)
        elif action is who_has:
            ok, message, extra_out = who_has(Path.home(), extra, session_id)
        elif action is move_plan:
            ok, message, extra_out = move_plan(Path.home(), extra, session_id, profile_dir, into, back, setting,
                                               if_exists, describe)
        elif action == "--hide":
            ok, message = td.hide_item(td.cache_dir(Path.home()), hide_kind, session_id, kept_chat)
        elif action is dismiss:
            ok, message = dismiss(Path.home(), extra, session_id, kept_chat)
        elif action == "--show-hidden":
            ok, message = td.show_hidden(td.cache_dir(Path.home()), hide_kind)
        elif action == "--remote-edit":
            ok, message = edit_remote_file(remote_host, session_id)
        elif action == "--run-in-terminal":
            ok = open_terminal(folder or str(Path.home()), run_line)
            message = "" if ok else "No terminal found to run it in"
        elif action == "--show-markdown":
            ok, message = open_markdown(session_id, app=markdown_choice)
        elif action == "--edit-markdown":
            ok, message = edit_markdown(session_id, app=markdown_choice)
        elif action == "--open-comparison":
            ok, message = open_comparison(session_id, allow_vscode)
            if ok is None:  # (a host's: no window connected to it yet, asked first)
                ok, extra_out = False, {"ask": "vscode"}
        elif action in ("--open-memory", "--edit-memory"):
            ok, message = open_memory(Path.home(), extra, session_id, action == "--edit-memory")
        elif action == "--remote-vscode":
            ok, message = jump_remote_vscode(remote_host, session_id, folder or "", allow_vscode)
            if ok is None:  # (no window there yet: asked first)
                ok, extra_out = False, {"ask": "vscode"}
        elif action == "--remote-terminal":
            ok, message = jump_remote_terminal(remote_host, name_arg, vscode_terminal, folder or "")
        elif action == "--remote-new-vscode":
            ok, message = new_chat_remote_vscode(remote_host, folder or "", account, task)
        elif action == "--remote-resume-vscode":
            ok, message = resume_remote_vscode(remote_host, session_id, folder or "")
        elif action is resume and vscode:
            ok, message = resume_vscode(Path.home(), extra, session_id, profile_dir)
        elif action is stop and keep_off_chat is not None:
            ok, message = stop_keep_off(Path.home(), extra, session_id, keep_off_chat, profile_dir, busy)
        elif action is stop:
            ok, message = stop(Path.home(), extra, session_id, profile_dir, busy)
            if ok:   # (you took over: it goes on after its next limit only, td.note_user_stop)
                td.note_user_stop(td.cache_dir(Path.home()), [session_id, kept_chat])
        elif action is send_to_phone:
            ok, message = send_to_phone(session_id, device)
        elif action is phone_targets:
            ok, message, devices = phone_targets(device)
        elif action is phone_devices:
            ok, message, devices = phone_devices()
        elif action is paste_image:
            ok, message, extra_out = paste_image(Path.home())
        elif action is save_image:
            ok, message, extra_out = save_image(Path.home(), image_type, sys.stdin.read())
        elif action is screenshot:
            ok, message, extra_out = screenshot(Path.home())
        elif action is copy_image:
            ok, message, extra_out = copy_image(Path.home(), attach_path)
        elif action is attach_file:
            ok, message, extra_out = attach_file(Path.home(), attach_path)
        elif action is pick_files:
            ok, message, extra_out = pick_files(Path.home(), attach_path)
        elif action is pick_folder:
            ok, message, extra_out = pick_folder(Path.home(), extra, attach_path, folder)
        elif action is trust_folder:
            ok, message = trust_folder(Path.home(), extra, attach_path, folder)
        elif action is show_agent_run:
            ok, message, run_file = show_agent_run(Path.home(), extra, session_id, agent_id, profile_dir, open_it)
        elif action is show_changes and listing:
            ok, message, comparison = list_changes(Path.home(), extra, session_id, profile_dir, turn)
        elif action is show_changes:
            ok, message = show_changes(Path.home(), extra, session_id, profile_dir, turn)
        elif action is save_settings:
            ok, message = save_settings(Path.home(), settings_json, settings_by, unless_default)
        elif action is new_chat:
            start = new_chat_vscode if vscode else new_chat_background if background else new_chat
            ok, message = (new_chat_choosing_folder(Path.home(), extra, session_id, start, task) if choose
                           else start(Path.home(), extra, session_id, folder, task))
            if ok is None:  # (in the background: Claude gave no answer in time)
                ok, extra_out = False, {"maybe": True}
        elif action in (jump, interrupt, resume, continue_on, share, unshare, join_copies):
            ok, message = action(Path.home(), extra, session_id, profile_dir)
            if ok and action is interrupt:   # (as a stop: you took over)
                td.note_user_stop(td.cache_dir(Path.home()), [session_id, kept_chat])
        else:
            ok, message = action(Path.home(), extra, session_id)
    except ValueError as exc:  # e.g. a task's plan that's gone: says why
        ok, message = False, str(exc)
    except Exception as exc:  # report, don't crash: the widget shows the message
        ok, message = False, f"{type(exc).__name__}: {exc}"
    print(json.dumps({"ok": ok, "message": message, **({"command": command} if command else {}),
                      **({"comparison": comparison} if comparison else {}),
                      **({"devices": devices} if devices is not None else {}),
                      **({"file": run_file} if run_file else {}), **extra_out}))


if __name__ == "__main__":
    main()
