#!/usr/bin/env python3
"""Old chats and plans: how many are stored, and how long they're kept
(Settings → Chats → Old chats): not set (Talpy Den deletes nothing), all of
them, or the ones used in the last so many days.

Claude Code deletes what's older than its cleanupPeriodDays (30 by default)
when it starts, at most once a day: chats, the plans of an account's plans/
folder, undo history, finished background chats and its caches, by their
last change, starred or not, for good. Once you choose how long chats are
kept, cleanupPeriodDays is 3650 (Claude's own "~10 years") on every account,
here and on the SSH hosts and containers shown, and Talpy Den deletes once a
day what you haven't used for the days you picked, if you picked some, as
Claude would (the same files, by the same dates), but never:

  - a chat you starred, nor one that keeps going, has a go-on queued, or is
    open now (its process runs, or a Talpy Den window shows it), nor one
    you opened in Talpy Den in those days, nor one Claude Desktop still has
    (Claude's own exception);
  - a chat's undo history, files or folder while its chat stays;
  - a plan you starred, one a queued task carries out, nor one whose chat
    stays; an old plan goes to your Trash, not away for good;
  - a background chat that hasn't finished, or whose worker still runs.

What stays is read from the state folder again right before each chat
(td.kept_on, td.opened_on), and with it the choice itself: once a later one
keeps chats longer, the run stops there (still_chosen). A host's run goes in
parts of PART_S, each told anew what stays (--asker). Anything of it that can't
be read stops the run too.

Whoever cleans, a chat shared between accounts keeps its folders in a store
of Talpy Den's (sharing.py), which Claude Code doesn't know: once a day, what
the store has of a chat that no account has any more goes (once it's as old
as Claude's cleanup, or Talpy Den's, lets a chat be), and what it has of one
that's a single account's goes back to that account.

The other agents' chats (stores.py) go by the same days once the choice is for
every agent ("every", --every: the setting's own; an older copy's, and the
widget's, is for Claude's chats alone, and nothing of another agent is read,
changed or deleted for it then). They're for good, no Trash. Talpy Den's core
deletes them, once a day (--others-due), as it can ask the agents: Gemini CLI's
and pi's files and Codex's (codex delete) with --delete-chats, the rest by
asking the agent itself, between --free's looks at what may go. Gemini CLI also
deletes chats older than 30 days by itself: its general.sessionRetention.enabled
is off meanwhile, as cleanupPeriodDays is, and put back the same way
(cleanup-gemini.json).

Not set again, cleanupPeriodDays is put back as it was on each account where
Talpy Den changed it (cleanup-claude.json in the state folder notes what it
was), unless you changed it since.

The status check of one copy starts the daily run (talpy_den.cleanup_due,
start_cleanup): this computer first, then each SSH host and container that
answered a check in the last day, over ssh (its starred chats and plans are
kept here: they go with it). Each computer that shows a host leaves a note
there of what it keeps of it (the state folder's cleanup-kept/, talpy_den.py
note_kept: with its run, and with a status check once that changed), so what
one starred stays whichever computer's cleanup runs. A chat it deletes takes
its bookmarks in Talpy Chat along (kept here, a host's chat's too). Plans of a project's own
folder, memories, CLAUDE.md and what Claude keeps outside an account's
folder aren't touched.

    cleanup.py --status [--days N] [--config-dir DIR]...
                                                the setting, the last runs, and what a run would
                                                delete here now, at N days (nothing is deleted)
    cleanup.py --setting                        only the choice (no run, dry or not)
    cleanup.py --set claude | --set talpy DAYS [--every]
                                                choose (--every: for every agent's chats); it takes effect at once
    cleanup.py --stored [--host HOST] [--days N,…]
                                                how many chats each agent keeps here (or on HOST), their size, and
                                                what a run would delete at each of these days (nothing is deleted)
    cleanup.py --delete DAYS [--host HOST] [--choice AT]
                                                a run at DAYS, now and once, whatever the setting (Claude's chats).
                                                AT: the setting's as the run began ("at" of --setting and of
                                                --others-due), here and below: one chosen since that keeps chats
                                                longer stops it
    cleanup.py --others-due [--hosts HOSTS]     the other agents' daily run: on which of these machines it's due ("":
                                                here), noted as begun there
    cleanup.py --others DAYS [--host HOST] [--choice AT]
                                                what a run deletes of the other agents' chats at DAYS (nothing is deleted)
    cleanup.py --delete-chats AGENT [--days N] [--chats IDS] [--open IDS] [--own NAMES] [--host HOST]
                                                delete Gemini CLI's, pi's or Codex's: those not used for N days, or IDS
                                                ("more": it stopped after a while, and there are more)
    cleanup.py --free AGENT [--days N] --chats IDS [--open IDS] [--own NAMES] [--look] [--host HOST]
                                                which of IDS may go now, which stay and why, and which are gone
                                                (--open: more that stay; --own: the agent's processes Talpy Den started;
                                                --look: for a question, so the stars and colors of those gone stay)
    cleanup.py --others-ran RESULT [--host HOST]
                                                note what a run of the other agents' did
    cleanup.py --ask | --asked                  whether to ask, once, if every chat is to be kept; it was asked
    cleanup.py --run [--config-dir DIR]...      the run: here, then the SSH hosts and containers
    cleanup.py --place claude|DAYS [--every] [--keep-chats IDS] [--keep-plans SLUGS] [--dry-run] [--once] [--remote]
                 [--cleanup-note NOTE] [--asker JSON]
                                                one computer's (an SSH host's: run there over ssh;
                                                NOTE: what the asking computer keeps of it, left there; --asker: its
                                                time, and the chats it had open there and when, "now" and "opened")
    cleanup.py --uninstall                      Claude Code's own cleanup again, here and on the
                                                hosts Talpy Den changed it on (install.sh --uninstall)
"""

import contextlib
import fcntl
import json
import os
import re
import shutil
import stat
import sys
import time
from pathlib import Path

sys.dont_write_bytecode = True
if os.path.isfile(globals().get("__file__") or ""):  # (on an SSH host it comes on stdin, after talpy_den.py)
    sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))  # -I leaves the script dir off sys.path
import stores  # noqa: E402
import talpy_den as td  # noqa: E402

MODES = ("claude", "talpy")
DEFAULT_DAYS = 30  # (Claude Code's own)
MAX_DAYS = 3649
FOREVER = MAX_DAYS  # (every chat stays; the most days, so an older Talpy Den beside this one keeps them too)
UNUSED_DAYS = (30, 90, 365)  # what the stored chats' page says a limit would free
CLAUDE_KEEPS = 3650  # cleanupPeriodDays while Talpy Den cleans: Claude's "3650 for ~10 years"
SETTING_KEY = "cleanupPeriodDays"
CHANGED_FILE = td.CLEANUP_CHANGED_FILE  # (state folder: the settings files changed, and what they said before)
GEMINI_FILE = "cleanup-gemini.json"  # (there too: the same of Gemini CLI's)
GEMINI_SYSTEM = "/etc/gemini-cli/settings.json"  # (an administrator's: it wins over yours)
GEMINI_AGE = {"h": 1 / 24, "d": 1, "w": 7, "m": 30}  # (sessionRetention.maxAge's units, in days)
OTHERS_FILE = "cleanup-others.json"  # (there too: each machine's last run of the other agents' chats, "" this one's)
PART_S = 5  # of a host's run, or of --delete-chats, at most: it says there are more then
RUNS_FILE = "cleanup-runs.json"  # (cache: each place's last run, "" this computer's, as the settings show it)
HOSTS_FILE = "cleanup-hosts.json"  # (state folder: the SSH hosts and containers it kept Claude's from cleaning on)
# (loaded before this file on a host: the Trash, the shared chats' store, the other agents' chats)
HOST_MODULES = ("accounts.py", "sharing.py", "stores.py")
HOST_TIMEOUT = 600  # s a host's run may take (a first one with much to delete: not cut off halfway at the usual 60)
LOCK_NAME = "cleanup"
CHATS_LOCK = "cleanup-chats"  # (the other agents' chats': a run of Claude's, hosts and all, doesn't hold one of theirs up)
LOCK_WAIT_S = 10  # for another computer's part on a host: what stays was told as this one began
CLOCK_OFF_S = 86400  # a host whose clock is further from the asking computer's: which chats are old isn't known there
HOST_FRESH_S = 86400  # a host is cleaned when it answered a check in the last day
KEPT_NOTE_DAYS = 365  # a computer's note of what it keeps here (td.note_kept) goes when it wasn't written anew for so long
ERRORS_KEPT = 5
HEAD_BYTES = 16384  # read of a transcript's start, for its entrypoint
# A chat Claude Desktop keeps is Claude's own exception (entrypoint claude-desktop…, local-agent)
DESKTOP = re.compile(rb'"entrypoint"\s*:\s*"(?:claude-desktop[^"]*|local[-_]agent)"')
LEAD_ID = re.compile(r"^([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12})")
# A chat's id is a UUID: what else is in a project's folder (its memory/, …) is never taken for a chat
LOOK_AGAIN_S = 1  # how old a look at what's running may be when a chat is about to go
CHAT_ID = re.compile(r"^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$")
# The account folders Claude empties of what's older than its cleanupPeriodDays, and Talpy Den in its
# place: (folder, whether its entries are folders). An entry named after a chat (a chat's undo history,
# its environment, pictures, tasks, todos, log) goes with its chat, and stays while its chat does.
AGED = (("file-history", True), ("session-env", True), ("image-cache", True), ("tasks", True), ("uploads", True),
        ("todos", False), ("debug", False), ("shell-snapshots", False), ("paste-cache", False))
COMPANIONS = (".ccr-tip.json", ".precompact.json")  # (beside a transcript: Claude deletes them with it)
SET_ASIDE = re.compile(r"^([0-9a-fA-F-]{36})\.jsonl\.superseded-")  # (a transcript Claude Code put another in the place of)
# (on an SSH host this file comes on stdin after talpy_den.py: no __doc__ there)
USAGE = ("usage: cleanup.py --status [--days N] | --setting | --set claude | --set talpy DAYS [--every] | --run | --uninstall\n"
         "                  | --stored [--host HOST] [--days N,...] | --delete DAYS [--host HOST] | --ask | --asked\n"
         "                  | --others-due [--hosts HOSTS] | --others DAYS [--host HOST] | --others-ran RESULT [--host HOST]\n"
         "                  | --delete-chats AGENT | --free AGENT [--days N] [--chats IDS] [--open IDS] [--own NAMES] [--look] [--host HOST]\n"
         "                  [--choice AT] [--config-dir DIR]...\n"
         "       cleanup.py --place claude|DAYS [--every] [--keep-chats IDS] [--keep-plans SLUGS] [--cleanup-note NOTE] [--asker JSON]\n"
         "                  [--dry-run] [--once] [--remote]")


# ---------------------------------------------------------------- the setting

def setting_path(cache_root):
    return td.state_dir(cache_root) / td.CLEANUP_SETTING_FILE


def load_setting(cache_root, strict=False):
    """{"mode": "claude" (not set: Talpy Den deletes nothing, each agent goes
    by its own rule) | "talpy", "days" (FOREVER: every chat stays), "every"
    (the choice is for every agent's chats, not Claude's alone), "pending"
    (Claude Code's own cleanup isn't back everywhere yet), "asked" (whether to
    keep every chat was asked once), "at"}. strict: for what deletes, or puts
    the agents' own cleanups back: OSError when it's there but can't be read
    (not set is what isn't there)."""
    path = setting_path(cache_root)
    data = td.read_json(path)
    data = data if isinstance(data, dict) else {}
    days = td.cleanup_days(data)
    if strict and (data.get("mode") not in MODES or data["mode"] == "talpy" and not days) and os.path.lexists(str(path)):
        raise OSError(f"The Old chats setting can't be read ({path}). Choose it again: until then nothing is deleted or changed")
    return {"mode": data.get("mode") if data.get("mode") in MODES else "claude",
            "days": days or DEFAULT_DAYS, "every": data.get("every") is True and data.get("mode") == "talpy",
            "pending": data.get("pending") is True,
            "asked": data.get("asked") is True, "at": int(td.number(data.get("at")) or 0)}


def change_setting(cache_root, change, chosen=True):
    """Change the setting under a lock (every copy may write it): change(s)
    changes it in place, or returns False to leave it. The setting after;
    chosen: a choice of yours ("at" says when: a run going on runs again),
    not a run's own note ("pending" done)."""
    state = td.state_dir(cache_root)
    td.private_dir(state)
    with open(str(state / "cleanup-setting.lock"), "a") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        s = load_setting(cache_root)
        if change(s) is not False:
            if chosen:
                s["at"] = int(time.time() * 1000)
            td.write_json_atomic(setting_path(cache_root), as_written(s), private=True)
        return s


def as_written(s):
    """The setting as its file has it: a limit apart from "days" (td.cleanup_days)."""
    return dict(s, days=FOREVER, limit=s["days"]) if s["days"] < FOREVER else s


def limit_apart(cache_root):
    """A choice from before 2.0, or made in such a copy beside this one, written as this one writes it: that copy would
    clean by it too, without what stays since. Its file keeps its time: it isn't a new choice, which a run is due for."""
    path = setting_path(cache_root)
    data = td.read_json(path)
    if not isinstance(data, dict) or data.get("mode") != "talpy" or td.cleanup_days(data) in (None, FOREVER) or data.get("days") == FOREVER:
        return
    with open(str(path.parent / "cleanup-setting.lock"), "a") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        at, s = os.stat(str(path)), load_setting(cache_root, strict=True)
        written = path.parent / ".cleanup-setting.new"
        td.write_json_atomic(written, as_written(s), private=True)
        os.utime(str(written), ns=(at.st_atime_ns, at.st_mtime_ns))
        os.replace(str(written), str(path))


def still_chosen(cache_root, days, at, every=False):
    """A run that deletes what wasn't used for days, begun with the choice of
    at, goes on: no later choice keeps chats longer (every: the other agents'
    chats). OSError when one does, or it can't be read."""
    s = load_setting(cache_root, strict=True)
    if s["at"] != at and not (s["mode"] == "talpy" and s["days"] <= days and (s["every"] or not every)):
        raise OSError("The Old chats setting was changed, so no more chats are deleted")


# ---------------------------------------------------------------- Claude Code's own cleanupPeriodDays

def changed_path(cache_root):
    return td.state_dir(cache_root) / CHANGED_FILE


def load_changed(cache_root):
    """{real settings.json path: {"had", "value", "made"}}: what each said
    before Talpy Den changed it. One that's a link by now is under the path
    of the file it leads to (one moved to another account:
    accounts.settings_note_follows)."""
    data = td.read_json(changed_path(cache_root))
    files = data.get("files") if isinstance(data, dict) else None
    files = {k: v for k, v in files.items() if isinstance(k, str) and k.startswith("/") and isinstance(v, dict)} \
        if isinstance(files, dict) else {}
    real = {k: os.path.realpath(k) for k in files}
    return {**{real[k]: v for k, v in files.items() if real[k] != k}, **{k: v for k, v in files.items() if real[k] == k}}


def save_changed(cache_root, files):
    td.private_dir(td.state_dir(cache_root))
    td.write_json_atomic(changed_path(cache_root), {"files": files}, private=True)


settings_files = td.claude_settings_files  # (each account's, once per real file: they often share one through links)


def read_settings(path):
    """(its JSON object, or None when it isn't one; whether the file is there)."""
    if not os.path.lexists(str(path)):
        return {}, False
    raw = td.read_plain(path, td.SETTINGS_MAX)
    try:
        text = raw.decode("utf-8") if raw is not None else None
        data = None if text is None else json.loads(text) if text.strip() else {}
    except (ValueError, RecursionError):
        data = None
    return (data if isinstance(data, dict) else None), True


write_settings = td.write_claude_settings  # (the one writer of Claude's settings: pane.py's hooks use it too)


def keep_claude_from_cleaning(home, cache_root, profiles):
    """cleanupPeriodDays 3650 in every account's settings, noting what each
    said before: the problems (one that isn't JSON is left as it is: Claude
    keeps cleaning there)."""
    changed, problems = load_changed(cache_root), []
    with td.claude_settings_lock(home):  # (read to written: a hook turned on meanwhile isn't lost)
        for path in settings_files(home, profiles):
            data, there = read_settings(path)
            if data is None:
                problems.append(f"{td.short_path(str(path), str(home))} isn't a JSON object: Claude Code keeps cleaning up there")
                continue
            if data.get(SETTING_KEY) == CLAUDE_KEEPS:
                continue
            # (noted first: a write that half fails is still put back; one noted before was changed since, by you)
            made = not there or (changed.get(str(path)) or {}).get("made") is True
            changed[str(path)] = {"had": SETTING_KEY in data, "value": data.get(SETTING_KEY), "made": made}
            save_changed(cache_root, changed)
            data[SETTING_KEY] = CLAUDE_KEEPS
            try:
                write_settings(path, data)
            except OSError as exc:
                problems.append(f"{td.short_path(str(path), str(home))}: {exc.strerror or exc}")
    return problems


def let_claude_clean(home, cache_root, profiles=()):
    """Put cleanupPeriodDays back where Talpy Den changed it (unless it was
    changed since): (problems, whether some are still left to put back).
    With one of those files gone, an account's (of profiles) that says 3650
    without a note may be that one, moved: it's told."""
    changed, left, problems = load_changed(cache_root), {}, []
    with td.claude_settings_lock(home):
        gone = [key for key in changed if not os.path.lexists(key)]
        for key, was in changed.items():
            put_back(home, key, was, left, problems)
        for path in settings_files(home, profiles) if gone else ():
            if str(path) not in changed and (read_settings(path)[0] or {}).get(SETTING_KEY) == CLAUDE_KEEPS:
                problems.append(f"{td.short_path(str(path), str(home))} says cleanupPeriodDays {CLAUDE_KEEPS}, and what it said "
                                "before Talpy Den's cleanup isn't known: set it yourself if Claude Code is to clean up there")
    if left != changed:
        save_changed(cache_root, left)
    return problems, bool(left)


def put_back(home, key, was, left, problems):
    """One settings file's cleanupPeriodDays as it was, unless it went or
    was changed since (left: the ones still to put back)."""
    path = Path(key)
    data, there = read_settings(path)
    if not there:
        return
    if data is None:
        problems.append(f"{td.short_path(key, str(home))} isn't a JSON object: put cleanupPeriodDays back yourself")
        left[key] = was
        return
    if data.get(SETTING_KEY) != CLAUDE_KEEPS:
        return  # (someone changed it since: theirs)
    if was.get("had"):
        data[SETTING_KEY] = was.get("value")
    else:
        data.pop(SETTING_KEY, None)
    try:
        if not data and was.get("made"):
            os.unlink(key)  # (Talpy Den made the file for it)
        else:
            write_settings(path, data)
    except OSError as exc:
        problems.append(f"{td.short_path(key, str(home))}: {exc.strerror or exc}")
        left[key] = was


# ---------------------------------------------------------------- Gemini CLI's own sessionRetention

def gemini_settings(home):
    """Gemini CLI's settings.json here; None when it isn't used here (no folder of its own)."""
    try:
        folder = stores.gemini_dir(str(home), os.environ)
    except stores.Unread:
        return None
    return Path(os.path.realpath(os.path.join(folder, "settings.json"))) if os.path.isdir(folder) else None


def gemini_used(home):
    """Whether Gemini CLI ran here: it has settings, or a project's folder. (Other programs make its folder too, to put
    their rules or extensions there.)"""
    path = gemini_settings(home)
    return path is not None and (os.path.lexists(str(path)) or td.is_dir(path.parent / "tmp"))


def retention_of(data):
    general = data.get("general") if isinstance(data, dict) else None
    found = general.get("sessionRetention") if isinstance(general, dict) else None
    return found if isinstance(found, dict) else {}


def gemini_days(home, back=False):
    """The days Gemini CLI's own cleanup keeps chats for here, None when it deletes none (or isn't used here). back: once
    what Talpy Den turned off is on again."""
    path = gemini_settings(home)
    if path is None:
        return None
    try:
        own = retention_of(stores.settings_of(str(path)))
        rule = {**({k: v for k, v in own.items() if k != "enabled"} if back else own), **retention_of(stores.settings_of(GEMINI_SYSTEM))}
    except stores.Unread:
        rule = {}  # (as Gemini goes on without them: by its own)
    if rule.get("enabled") is False:
        return None
    m = re.match(r"(\d+)([hdwm])$", rule["maxAge"]) if isinstance(rule.get("maxAge"), str) else None
    return max(1, int(int(m.group(1)) * GEMINI_AGE[m.group(2)])) if m else DEFAULT_DAYS


def load_gemini(cache_root):
    """What Gemini CLI's settings said before Talpy Den changed them: {"path", "made" (the file is Talpy Den's), "had":
    the keys that were there of general, sessionRetention and enabled, "value": enabled's}; {}: nothing is changed."""
    data = td.read_json(td.state_dir(cache_root) / GEMINI_FILE)
    return data if isinstance(data, dict) and isinstance(data.get("path"), str) and isinstance(data.get("had"), list) else {}


def save_gemini(cache_root, note):
    path = td.state_dir(cache_root) / GEMINI_FILE
    td.private_dir(path.parent)
    if note:
        td.write_json_atomic(path, note, private=True)
    else:
        with contextlib.suppress(FileNotFoundError):
            os.unlink(str(path))


def keep_gemini_from_cleaning(home, cache_root):
    """general.sessionRetention.enabled false in Gemini CLI's settings, noting what they said before: the problems."""
    path = gemini_settings(home)
    if path is None:
        return []
    name, before = td.short_path(str(path), str(home)), load_gemini(cache_root)
    if before and before["path"] != str(path):  # (GEMINI_CLI_HOME names another folder by now)
        let_gemini_clean(home, cache_root)
        before = {}
    with td.claude_settings_lock(home):
        data, there = read_settings(path)
        if data is None or not isinstance(data.get("general", {}), dict) or not isinstance(data.get("general", {}).get("sessionRetention", {}), dict):
            # (one with comments: written again it would lose them)
            return [f"{name} can't be changed (it has comments, or isn't JSON): Gemini CLI keeps deleting old chats there. "
                    "Set general.sessionRetention.enabled to false in it yourself"] if gemini_days(home) else []
        if retention_of(data).get("enabled") is not False:
            general = data.get("general", {})
            had = [k for k, there_too in (("general", "general" in data), ("sessionRetention", "sessionRetention" in general),
                                          ("enabled", "enabled" in retention_of(data))) if there_too]
            if before:  # (changed since, by you: the keys Talpy Den made are still its own)
                had = [k for k in had if k == "enabled" or k in before["had"]]
            save_gemini(cache_root, {"path": str(path), "made": not there or before.get("made") is True, "had": had,
                                     "value": retention_of(data).get("enabled")})
            data.setdefault("general", {}).setdefault("sessionRetention", {})["enabled"] = False
            try:
                write_settings(path, data)
            except OSError as exc:
                return [f"{name}: {exc.strerror or exc}"]
    days = gemini_days(home)
    return [f"{GEMINI_SYSTEM} has Gemini CLI delete chats after {days} days"] if days else []


def let_gemini_clean(home, cache_root):
    """What Gemini CLI's settings said before Talpy Den changed them, put back unless they were changed since: the
    problems."""
    note = load_gemini(cache_root)
    if not note:
        return []
    path, had = Path(note["path"]), note["had"]
    name = td.short_path(note["path"], str(home))
    with td.claude_settings_lock(home):
        data, there = read_settings(path)
        if there and data is None:
            return [f"{name} can't be changed (it has comments, or isn't JSON): put general.sessionRetention back yourself"]
        if there and retention_of(data).get("enabled") is False:
            rule, general = retention_of(data), data["general"]
            if "enabled" in had:
                rule["enabled"] = note.get("value")
            else:
                del rule["enabled"]
            if not rule and "sessionRetention" not in had:
                del general["sessionRetention"]
            if not general and "general" not in had:
                del data["general"]
            try:
                if not data and note.get("made") is True:
                    os.unlink(str(path))
                else:
                    write_settings(path, data)
            except OSError as exc:
                return [f"{name}: {exc.strerror or exc}"]
        save_gemini(cache_root, {})
    return []


def changed_here(cache_root):
    """Whether an agent's own cleanup is still as Talpy Den changed it here."""
    return bool(load_changed(cache_root)) or bool(load_gemini(cache_root))


# ---------------------------------------------------------------- what else sets Claude's

MANAGED_SETTINGS = "/etc/claude-code"  # (managed-settings.json and managed-settings.d/*.json: they win over every other)


def claude_overrides(home, profiles):
    """[{"path", "days"}]: the settings besides the accounts' own that set a
    cleanupPeriodDays under 3650, which Claude Code cleans up by when it runs
    there: a project's .claude/settings.json or settings.local.json (of the
    folders it ran in), a managed one. Talpy Den doesn't change those (a
    repository's, an administrator's): it says so."""
    paths = [os.path.join(MANAGED_SETTINGS, "managed-settings.json")]
    paths += sorted(e.path for e in entries(os.path.join(MANAGED_SETTINGS, "managed-settings.d")) if e.name.endswith(".json"))
    for p in profiles:
        for folder in getattr(p, "project_folders", ()):
            paths += [os.path.join(folder, ".claude", "settings.json"), os.path.join(folder, ".claude", "settings.local.json")]
    found, seen = [], set()
    for path in paths:
        if not os.path.isfile(path):
            continue
        real = os.path.realpath(path)
        if real in seen:
            continue
        seen.add(real)
        data, _there = read_settings(Path(real))
        days = (data or {}).get(SETTING_KEY)
        if isinstance(days, (int, float)) and not isinstance(days, bool) and days < CLAUDE_KEEPS:
            found.append({"path": td.short_path(path, str(home)), "days": int(days)})
    return found


def claude_days(home, profiles):
    """[{"account", "days"}]: what Claude Code's own cleanup keeps on each account now."""
    out, seen = [], set()
    for p in profiles:
        real = os.path.realpath(str(p.path / "settings.json"))
        data, _there = read_settings(Path(real))
        days = (data or {}).get(SETTING_KEY)
        days = days if isinstance(days, (int, float)) and not isinstance(days, bool) and days >= 1 else DEFAULT_DAYS
        if (p.label, days) not in seen:
            seen.add((p.label, days))
            out.append({"account": p.label, "days": int(days)})
    return out


# ---------------------------------------------------------------- what stays

class Tally:
    """What a run did (or, dry, would do), as the settings show it."""

    def __init__(self):
        self.chats = self.jobs = self.files = self.plans = self.bytes = 0
        self.kept_chats = self.kept_plans = 0
        self.errors = []
        self.more = False  # (a part's end: PART_S)
        self.gone = []   # (the chats deleted: their bookmarks go too; not in what the settings show)
        self.seen = set()  # (what counted already: a chat or a file two accounts share is one)

    def error(self, text):
        if len(self.errors) < ERRORS_KEPT:
            self.errors.append(text)

    def first(self, key):
        """Is this chat (its id) or file (device and inode) one that hasn't counted yet?"""
        if key in self.seen:
            return False
        self.seen.add(key)
        return True

    def size(self, path):
        """size_of path, 0 for a file that counted already (another account's link to it)."""
        try:
            st = os.lstat(path)
        except OSError:
            return 0
        if stat.S_ISREG(st.st_mode) and st.st_nlink > 1 and not self.first((st.st_dev, st.st_ino)):
            return 0
        return size_of(path)

    def out(self):
        return {"chats": self.chats, "backgroundChats": self.jobs, "files": self.files, "plans": self.plans,
                "bytes": self.bytes, "keptChats": self.kept_chats, "keptPlans": self.kept_plans,
                "errors": self.errors, "goneChats": sorted(self.gone), **({"more": True} if self.more else {})}


kept_here = td.kept_on  # (cache_root, host): what stays on host ("": this computer), as kept on this computer


def kept_notes(cache_root, now):
    """[(path, its note, or None: it can't be read)] of what other computers
    keep of this one's chats and plans (td.note_kept), and the notes' paths
    that are too old to count (KEPT_NOTE_DAYS). OSError: whether there are
    any can't be told."""
    notes, old = [], []
    try:
        with os.scandir(str(td.state_dir(cache_root) / td.KEPT_NOTES_DIR)) as it:
            found = list(it)
    except FileNotFoundError:
        found = []
    for e in found:
        when = mtime_of(e)
        if not e.name.endswith(".json") or when is None:
            continue
        if now - when > KEPT_NOTE_DAYS * 86400:
            old.append(e.path)
            continue
        note = td.read_json(Path(e.path))
        good = isinstance(note, dict) and isinstance(note.get("chats"), list) and isinstance(note.get("plans"), list)
        notes.append((e.path, note if good else None))
    return notes, old


def kept_by_all(cache_root, now, cutoff=0):
    """(chat ids, plan slugs) that stay on this computer, whoever keeps them:
    kept_here, the chats open in Talpy Den or opened there since cutoff
    (td.opened_on; 0: ever), and what each computer that shows this one noted here.
    OSError when any of it can't be read: what it says stays isn't known then."""
    chats, plans = kept_here(cache_root)
    chats |= opened_since(td.opened_on(cache_root), cutoff)
    try:
        notes = kept_notes(cache_root, now)[0]
    except OSError as exc:
        notes = [(exc.filename or td.KEPT_NOTES_DIR, None)]
    for path, note in notes:
        if note is None:
            raise OSError(f"What another computer keeps here can't be read ({path}). No more chats are deleted until it can")
        chats |= {c for c in note["chats"] if isinstance(c, str)} | opened_since(note.get("opened"), cutoff)
        plans |= {p for p in note["plans"] if isinstance(p, str)}
    return chats, plans


def kept_stamp(cache_root):
    """Another one with every write to what kept_by_all reads, or to the setting: each is renamed into its folder, whose
    time moves on."""
    state = td.state_dir(cache_root)
    return [mtime_ns(state / name) for name in ("", td.OPEN_CHATS, td.KEPT_NOTES_DIR, td.CLEANUP_SETTING_FILE)]


def mtime_ns(path):
    try:
        return os.stat(str(path)).st_mtime_ns
    except OSError:
        return None


def opened_since(opened, cutoff):
    """The chats of opened ({id: ms}, td.opened_on) that were open at cutoff (s) or since."""
    return {c for c, at in opened.items() if (td.number(at) or 0) >= cutoff * 1000} if isinstance(opened, dict) else set()


def running(profiles):
    """(the chat ids of the sessions running now, the background jobs whose
    worker runs), from their processes (Claude's sessions/ and its service's
    roster.json); one that may run (td.may_run) counts."""
    chats, jobs = set(), set()
    for entry, _p, _h in td.live_entries_all(profiles, unsure=True):
        if td.valid_id(entry.get("sessionId") or ""):
            chats.add(entry["sessionId"])
        if isinstance(entry.get("jobId"), str):
            jobs.add(entry["jobId"])
    chats.update(td.starting_chats(profiles))  # (one just starting has no session yet)
    for p in profiles:
        roster = td.read_json(p.path / "daemon" / "roster.json")
        workers = roster.get("workers") if isinstance(roster, dict) else None
        for job, w in (workers.items() if isinstance(workers, dict) else ()):
            if isinstance(w, dict) and isinstance(w.get("pid"), int) and td.pid_alive(w["pid"]):
                jobs.add(job)
    return chats, jobs


class Used:
    """The chats in use, looked at again as the cleanup goes (LOOK_AGAIN_S, and with each change of what's kept): one
    opened, or moved to another account, since it began stays too. A chat goes under the same lock as sharing.py's
    changes (gone). goes_on: raises OSError once the run is to stop (still_chosen). part: it ends PART_S after its first
    delete."""

    def __init__(self, home, cache_root, profiles, cutoff, goes_on=None, part=False):
        import sharing  # (on an SSH host it's loaded before this file)
        self.cache_root, self.profiles, self.cutoff, self.goes_on, self.part = cache_root, profiles, cutoff, goes_on, part
        self.lock = lambda: sharing.one_at_a_time(sharing.store_root(Path(home)))
        self.at, self.end, self.chats, self.plans, self.stopped, self.more = 0, None, set(), set(), "", False
        self.stamp = None

    def over(self):
        """Asked right before each delete: does nothing more go (stopped: why; more: the part's end)? Else chats has the
        ones that are open, just starting, or moved within the days kept (not used there yet: its file is as old as it
        was), starred since, kept going or queued, here or on a computer that shows this one (its note)."""
        now = time.monotonic()
        self.end = self.end or now + PART_S
        self.more = self.more or self.part and now > self.end
        if not (self.stopped or self.more):
            try:
                stamp = kept_stamp(self.cache_root)
                if not self.at or now - self.at > LOOK_AGAIN_S or stamp != self.stamp:
                    if self.goes_on:
                        self.goes_on()
                    chats, self.plans = kept_by_all(self.cache_root, time.time(), self.cutoff)
                    self.chats = running(self.profiles)[0] | self.moved() | chats
                    self.at, self.stamp = time.monotonic(), stamp
            except OSError as exc:
                self.stopped = str(exc)
        return bool(self.stopped or self.more)

    def moved(self):
        return {chat for chat, m in td.load_moved_accounts(self.cache_root).items() if m["at"] / 1000 >= self.cutoff}


def lead_id(name):
    m = LEAD_ID.match(name)
    return m.group(1).lower() if m else None


def from_desktop(path):
    """Does Claude Desktop keep this chat (its entrypoint, at its start)?"""
    try:
        with open(path, "rb") as f:
            return DESKTOP.search(f.read(HEAD_BYTES)) is not None
    except OSError:
        return True  # (unread: it stays)


def size_of(path):
    """Bytes of a file, or of a folder and what's in it (links not followed)."""
    try:
        st = os.lstat(path)
    except OSError:
        return 0
    if not stat.S_ISDIR(st.st_mode):
        return st.st_size
    total, stack = 0, [path]
    while stack:
        try:
            with os.scandir(stack.pop()) as it:
                for e in it:
                    try:
                        if e.is_dir(follow_symlinks=False):
                            stack.append(e.path)
                        else:
                            total += e.stat(follow_symlinks=False).st_size
                    except OSError:
                        pass
        except OSError:
            pass
    return total


def remove(path):
    """Delete a file, a link (never what it points to) or a folder; True when it went."""
    try:
        st = os.lstat(path)
    except FileNotFoundError:
        return False
    if stat.S_ISDIR(st.st_mode):
        shutil.rmtree(path)
    else:
        os.unlink(path)
    return True


def entries(folder):
    """A folder's entries (none when it isn't one, or is a link: Claude
    doesn't sweep through one either)."""
    try:
        if os.path.islink(folder):
            return []
        with os.scandir(folder) as it:
            return list(it)
    except OSError:
        return []


def mtime_of(e):
    try:
        return e.stat(follow_symlinks=False).st_mtime
    except OSError:
        return None


# ---------------------------------------------------------------- one computer's cleanup

def sweep(home, cache_root, profiles, days, keep_chats, keep_plans, now, dry=False, goes_on=None, part=False):
    """Delete (dry: count) what Claude Code's cleanup would at days, but what
    stays (keep_chats, keep_plans: the asking computer's; kept_by_all; and
    the module's list): a Tally. The accounts you hid (accounts.py --hide)
    are left as they are. goes_on, part: Used's; what's left of a chat that
    went still goes once it stopped."""
    t = Tally()
    if days >= FOREVER:
        return t
    cutoff = now - days * 86400
    try:
        chats_kept, plans_kept = kept_by_all(cache_root, now, cutoff)
    except OSError as exc:
        t.error(str(exc))
        return t
    live_chats, live_jobs = running(profiles)  # (of every account: a chat shared with a hidden one stays too)
    everyone, profiles = profiles, td.shown_profiles(profiles, cache_root)
    used = Used(home, cache_root, everyone, cutoff, goes_on, part)
    keep = set(keep_chats) | chats_kept | live_chats | used.moved()
    roots, seen = [], set()
    for p in profiles:
        real = str(p.real)
        if real not in seen and td.is_dir(Path(real)):
            seen.add(real)
            roots.append(real)
    gone, stays = {}, set()  # chat id -> its project folder's name; the chats that stay
    for root in roots:
        sweep_chats(root, cutoff, keep, gone, stays, t, dry, used)
    for root in roots:
        # (one in a projects folder that's a link isn't looked at above, but it's there: what's named after it stays)
        stays |= {c for c in chats_of(root) if not dry or c not in gone}
    sweep_shared(home, everyone, cutoff, keep, gone, stays, t, dry, used)
    for root in roots:
        sweep_jobs(root, cutoff, keep | stays, live_jobs, t, dry, used)  # (a background chat's folder stays with its chat)
        sweep_aged(root, cutoff, keep | stays, gone, t, dry, used)
    noted = td.load_plan_projects(cache_root)  # (the chat that made each plan, as the status noted it)
    living = keep | stays  # (a plan stays while its chat does)
    plans = set(keep_plans) | plans_kept | {slug for slug, e in noted.items() if e.get("chat") in living}
    sweep_plans(home, roots, cutoff, plans, t, dry, lambda wanted: made_by_living(cache_root, everyone, set(gone) - living, wanted), used)
    t.more = used.more and not used.stopped
    if used.stopped:
        t.errors.insert(0, used.stopped)
    if not dry:
        # (one an account still has stays, with its bookmarks; one you hid too)
        there = stays | {c for p in everyone if p not in profiles for c in chats_of(p.real)}
        t.gone = [c for c in gone if c not in there]
    return t


def sweep_chats(root, cutoff, keep, gone, stays, t, dry, used):
    """An account's chats (projects/<project>/<id>.jsonl), with what's beside them. used: asked right before one goes."""
    for d in entries(os.path.join(root, "projects")):
        if used.stopped or used.more:
            return
        if not d.is_dir(follow_symlinks=False):
            continue
        listed = entries(d.path)
        names = {e.name for e in listed}
        aside = {}  # chat id -> the transcripts of it Claude Code set aside
        for e in listed:
            m = SET_ASIDE.match(e.name)
            if m and e.is_file(follow_symlinks=False):
                aside.setdefault(m.group(1), []).append(e)
        went = False
        for e in listed:
            if e.name.endswith(".jsonl") and e.is_file(follow_symlinks=False) and not td.side_copy(e.name):
                chat = e.name[:-6]
                if not CHAT_ID.match(chat):
                    continue
                when = mtime_of(e)
                if when is None or when >= cutoff or chat in keep or from_desktop(e.path):
                    stays.add(chat)
                    if when is not None and when < cutoff and chat in keep and t.first(("kept", chat)):
                        t.kept_chats += 1  # (old: it stays because it's starred, open, queued or keeps going)
                    continue
                parts = [e.path] + [os.path.join(d.path, chat + c) for c in COMPANIONS] + [os.path.join(d.path, chat)]
                parts += [old.path for old in aside.get(chat, ())]
                size = sum(t.size(x) for x in parts)
                try:
                    if not dry:
                        with used.lock():
                            if used.over():
                                break
                            if chat in used.chats or (td.mtime(Path(e.path)) or 0) >= cutoff:
                                keep.add(chat)
                                stays.add(chat)
                                continue
                            for x in parts:
                                remove(x)
                    t.chats += chat not in gone  # (once, however many accounts share it)
                    gone[chat] = d.name
                    went = True
                    t.bytes += size
                except OSError as exc:
                    t.error(f"chat {chat[:8]}: {exc.strerror or exc}")
            elif e.is_dir(follow_symlinks=False) and CHAT_ID.match(e.name) and e.name + ".jsonl" not in names:
                # (a chat's folder without its transcript: Claude's sweep goes by the folder's own date;
                # never memory/ nor any other folder that isn't named after a chat)
                when = mtime_of(e)
                if when is None or when >= cutoff or e.name in keep:
                    continue
                size = size_of(e.path)
                try:
                    if not dry:
                        if used.over():
                            break
                        if e.name in used.chats:
                            continue
                        remove(e.path)
                    t.files += 1
                    t.bytes += size
                except OSError as exc:
                    t.error(f"{e.name[:8]}: {exc.strerror or exc}")
        for chat, files in aside.items():  # (those of a chat that's gone already, by their own date)
            for e in files if chat + ".jsonl" not in names and chat not in keep else ():
                when, size = mtime_of(e), size_of(e.path)
                if when is None or when >= cutoff:
                    continue
                try:
                    if not dry:
                        if used.over():
                            break
                        if chat in used.chats:
                            continue
                        remove(e.path)
                        went = True
                    t.files += 1
                    t.bytes += size
                except OSError as exc:
                    t.error(f"{chat[:8]}: {exc.strerror or exc}")
        if not dry and went:
            try:
                os.rmdir(d.path)  # (a project folder this left empty: as Claude does)
            except OSError:
                pass


def sweep_shared(home, profiles, cutoff, keep, gone, stays, t, dry, used=None):
    """A chat shared between accounts (sharing.py) keeps its transcript's
    one more link and its folders in a store: they go with the chat, or once
    every account's copy is gone and they're old, with the accounts' links to
    them. profiles: every account."""
    import sharing  # (on an SSH host it's loaded before this file)
    for (d, chat), parts in sharing.stored_chats(sharing.store_root(Path(home))).items():
        if chat in keep or chat in stays or any(td.transcript_path(p, chat) is not None for p in profiles):
            continue  # (an account, a hidden one too, has it as a file of its own by now, with these folders)
        try:
            stats = [os.lstat(str(x)) for x in parts]
        except OSError:
            continue
        if any(stat.S_ISREG(st.st_mode) and st.st_nlink > 1 for st in stats) \
                or (chat not in gone and max(st.st_mtime for st in stats) >= cutoff):
            continue  # (an account still has it, or it's recent)
        if used and not dry and chat not in gone and (used.over() or chat in used.chats):
            continue
        links = [x for p in profiles for part in sharing.IN_ACCOUNT for x in [sharing.in_profile(p, d.name, chat, part)]]
        links += [x for p in profiles for x in p.real.glob("projects/*/" + chat)]
        links = [x for x in links if x.is_symlink() and sharing.target(x) in parts]
        size = sum(size_of(str(x)) for x in parts) if chat not in gone else 0  # (counted with its chat)
        try:
            if not dry:
                for x in parts + links:
                    remove(str(x))
                try:
                    os.rmdir(str(d))  # (a project's folder this left empty)
                except OSError:
                    pass
            if chat not in gone:
                t.files += 1
                t.bytes += size
        except OSError as exc:
            t.error(f"shared chat {chat[:8]}: {exc.strerror or exc}")


def tidy_store(home, profiles, days, now):
    """While Claude Code cleans up, the store of the chats shared between
    accounts, which it doesn't know: what's there of a chat Claude deleted
    from every account goes, by the most days an account keeps chats for."""
    t = Tally()
    sweep_shared(home, profiles, now - days * 86400, running(profiles)[0], {}, set(), t, False)
    return t.errors


def sweep_jobs(root, cutoff, keep, live_jobs, t, dry, used):
    """Background chats' folders (jobs/<id>): one that finished, old, whose
    worker doesn't run and whose chat doesn't stay (Claude's rules)."""
    for e in entries(os.path.join(root, "jobs")):
        if not e.is_dir(follow_symlinks=False) or e.name in live_jobs:
            continue
        state = os.path.join(e.path, "state.json")
        try:  # (Claude's service may replace or remove it meanwhile: that job is looked at next time)
            when = max(mtime_of(e) or 0, os.stat(state).st_mtime)
        except OSError:
            continue
        if when >= cutoff:
            continue
        job = td.read_json(Path(state))
        # (a routine, a self-waking or /loop job is "done" between its runs: it's never deleted, as Claude's isn't)
        if not isinstance(job, dict) or not td.job_finished(job) or td.is_recurring(job) or job.get("sessionId") in keep:
            continue
        size = size_of(e.path)
        try:
            if not dry:
                if used.over():
                    return
                if job.get("sessionId") in used.chats:
                    continue
                remove(e.path)
            t.jobs += 1
            t.bytes += size
        except OSError as exc:
            t.error(f"background chat {e.name}: {exc.strerror or exc}")


def chats_of(root):
    """The ids of the chats an account has a transcript of, its links to folders followed."""
    return {f.stem for f in Path(root).glob("projects/*/*.jsonl") if CHAT_ID.match(f.stem)}


def has_chat(root, chat):
    """Has the account still a transcript of the chat (another copy of it than the one that went)?"""
    return next(Path(root).glob(f"projects/*/{chat}.jsonl"), None) is not None


def sweep_aged(root, cutoff, stays, gone, t, dry, used):
    """The other folders Claude's cleanup empties (AGED): what's named after
    a chat goes with it and stays with it; the rest by its own date."""
    for name, folders in AGED:
        for e in entries(os.path.join(root, name)):
            if name == "debug" and e.name == "latest":
                continue
            chat = lead_id(e.name)
            if e.is_symlink():  # (a shared chat's undo history in the store: its link goes with this account's copy)
                if chat in gone and not dry and not has_chat(root, chat):
                    try:
                        os.unlink(e.path)
                    except OSError:
                        pass
                continue
            if (e.is_dir(follow_symlinks=False) if folders else e.is_file(follow_symlinks=False)) is not True:
                continue
            if chat is not None and chat in stays:
                continue
            if chat not in gone:
                when = mtime_of(e)
                if when is None or when >= cutoff or not dry and (used.over() or chat in used.chats):
                    continue
            size = size_of(e.path)
            try:
                if not dry:
                    remove(e.path)
                t.files += 1
                t.bytes += size
            except OSError as exc:
                t.error(f"{name}/{e.name[:20]}: {exc.strerror or exc}")


def made_by_living(cache_root, profiles, gone, wanted):
    """Of the plans wanted (their names), those that a chat that stays (not
    one of gone) made: its transcript carries the name (td.transcript_slug,
    kept as the status keeps it, and as it is now: what's kept is in the
    cache). The status notes the chat of the newest plans only, those it
    lists: an older one's may be in use all the same."""
    slugs, found = td.SlugCache(Path(cache_root) / "plans.json"), set()
    for p in profiles:
        for f in p.real.glob("projects/*/*.jsonl"):
            if found == wanted:
                break
            if f.stem in gone or td.side_copy(f.name):
                continue
            try:
                st = f.stat()
                found |= {slugs.slug(f, st), td.transcript_slug(f, st.st_size)} & wanted
            except OSError:
                continue
    slugs.save()
    return found


def sweep_plans(home, roots, cutoff, keep, t, dry, made_by, used):
    """The accounts' own plans (plans/*.md) to the Trash, once each (a plan
    shared between accounts is one file, linked: the other links go).
    made_by: asked for those of the plans about to go that a chat that
    stays made (made_by_living)."""
    by_file, seen = {}, set()
    for root in roots:
        folder = os.path.join(root, "plans")
        real = os.path.realpath(folder)
        if real in seen:
            continue
        seen.add(real)
        for e in entries(real):
            if not e.is_file(follow_symlinks=False):
                continue
            when = mtime_of(e)
            if when is None or when >= cutoff:
                continue
            if ".md.tmp." in e.name:  # (one Claude left half written)
                try:
                    if not dry and not used.over():
                        os.unlink(e.path)
                except OSError:
                    pass
                continue
            slug = e.name[:-3] if e.name.endswith(".md") else ""
            if not td.PLAN_SLUG.match(slug):
                continue
            try:
                st = e.stat(follow_symlinks=False)
            except OSError:
                continue
            by_file.setdefault((st.st_dev, st.st_ino), []).append(Path(e.path))
    wanted = {paths[0].stem for paths in by_file.values()} - keep
    keep = keep | made_by(wanted) if wanted else keep
    for paths in by_file.values():
        if paths[0].stem in keep:
            t.kept_plans += 1  # (old: it stays because it's starred, queued or its chat stays)
            continue
        if dry:
            t.plans += 1
            continue
        if used.over():
            return
        if paths[0].stem in used.plans:
            continue
        import accounts  # (the Trash: on an SSH host it's loaded before this file)
        why = accounts.trash_problem(paths[0], home)
        if why:
            t.error(f"plan {paths[0].stem}: {why}")
            continue
        try:
            accounts.move_to_trash(paths[0], home)
            for other in paths[1:]:
                os.unlink(str(other))
            t.plans += 1
        except (OSError, ValueError, accounts.subprocess.SubprocessError) as exc:
            t.error(f"plan {paths[0].stem}: {exc}")


def settle_store(home, profiles):
    """A chat of one account whose folders are still in the store gets them
    back (sharing.settle): what went wrong."""
    import sharing
    try:
        return sharing.settle(profiles, sharing.store_root(Path(home)))[1]
    except OSError as exc:
        return [f"shared chats: {exc.strerror or exc}"]


def place(home, cache_root, profiles, mode, days, keep_chats, keep_plans, now, dry=False, once=False, every=False, goes_on=None,
          part=False, off=""):
    """One computer's run: Talpy Den's cleanup (mode "talpy": Claude's kept
    from cleaning first, but not once: a run you asked for, whatever the
    setting), or Claude Code's own put back ("claude"). every: Gemini CLI's
    kept from cleaning too; its chats, and the other agents', aren't deleted
    here (delete_chats). goes_on, part: sweep's. off: why nothing is deleted
    here (clock_off)."""
    out = {"ok": True, "at": int(now * 1000), "mode": mode, "days": days, "message": "", "dry": dry}
    with contextlib.suppress(OSError):  # (a folder that can't be listed: kept_by_all says it, where that matters)
        for path in [] if dry or off else kept_notes(cache_root, now)[1]:  # (of a computer that hasn't shown this one for a year)
            os.unlink(path)
    if mode == "claude":
        problems, left = ([], bool(load_changed(cache_root))) if dry else let_claude_clean(home, cache_root, profiles)
        problems += [] if dry else let_gemini_clean(home, cache_root)
        left = left or bool(load_gemini(cache_root))
        store = [] if dry else tidy_store(home, profiles, max([a["days"] for a in claude_days(home, profiles)] or [DEFAULT_DAYS]), now)
        store += [] if dry else settle_store(home, profiles)
        return dict(out, ok=not problems, raised=left, errors=problems, message="; ".join(problems), store=store)
    problems = [] if dry or once else keep_claude_from_cleaning(home, cache_root, profiles)
    problems += keep_gemini_from_cleaning(home, cache_root) if every and not (dry or once) else []
    problems += [] if dry else settle_store(home, profiles)
    t = sweep(home, cache_root, profiles, FOREVER if off else days, keep_chats, keep_plans, now, dry, goes_on, part)
    for p in ([off] if off else []) + problems:
        t.error(p)
    return dict(out, ok=not t.errors, raised=changed_here(cache_root), overrides=claude_overrides(home, profiles),
                **t.out())


def clock_off(asker, now):
    """On a host: why nothing may go by its age there, "" when it may: its clock is far from that of the computer that
    asks (asker: --asker), and which of the two is right isn't known."""
    theirs = td.number(asker.get("now"))
    apart = now - theirs / 1000 if theirs else 0
    if abs(apart) <= CLOCK_OFF_S:
        return ""
    return "The clock there is %d days %s this computer's, so no chats are deleted there" % (abs(apart) // 86400, "ahead of" if apart > 0 else "behind")


# ---------------------------------------------------------------- the run: here, then the hosts

def load_runs(cache_root):
    data = td.own_json(Path(cache_root) / RUNS_FILE)
    return {k: v for k, v in data.items() if isinstance(k, str) and isinstance(v, dict)} if isinstance(data, dict) else {}


def raised_hosts(cache_root):
    """The SSH hosts and containers where Talpy Den kept Claude's cleanup
    from cleaning (or may have: one is noted before it's asked), in the
    state folder: a cache cleared mustn't leave one so for good."""
    data = td.read_json(td.state_dir(cache_root) / HOSTS_FILE)
    hosts = data.get("hosts") if isinstance(data, dict) else None
    return {h for h in hosts if isinstance(h, str) and h} if isinstance(hosts, list) else set()


def save_raised_hosts(cache_root, hosts):
    td.private_dir(td.state_dir(cache_root))
    td.write_json_atomic(td.state_dir(cache_root) / HOSTS_FILE, {"hosts": sorted(hosts)}, private=True)


def hosts_to_visit(cache_root, mode, now):
    """The SSH hosts and containers a run goes to: those that answered a
    check in the last day (Talpy Den's cleanup; Claude's: of those, the ones
    with chats shared between their accounts), and those Talpy Den kept
    Claude's from cleaning on (Claude's: to put it back). Talpy Den's goes
    nowhere on the word of a file's name alone: one whose answer can't be
    read isn't visited."""
    import remote
    hosts = [] if mode == "talpy" else [h for h in raised_hosts(cache_root) if remote.HOST_NAME.match(h)]
    for f in entries(str(td.host_answers(cache_root))):
        host = f.name[:-5] if f.name.endswith(".json") else ""
        when = mtime_of(f)
        if host and host not in hosts and remote.HOST_NAME.match(host) and when is not None and now - when < HOST_FRESH_S \
                and (answered(f.path) if mode == "talpy" else has_store(f.path)):
            hosts.append(host)
    return sorted(hosts)


def answered(path):
    """Whether path holds a host's answer to a status check (remote.remember_answer)."""
    found = td.read_json(Path(path))
    answer = found.get("answer") if isinstance(found, dict) else None
    return isinstance(answer, dict) and answer.get("ok") is True and isinstance(answer.get("result"), dict) \
        and isinstance(answer["result"].get("groups"), list)


def has_store(path):
    """Whether a host's last answer says chats are shared between accounts there."""
    found = td.read_json(Path(path))
    for key in ("answer", "result", "sharedStore"):  # (remote.remember_answer)
        found = found.get(key) if isinstance(found, dict) else None
    return found is True


def on_host(host, cache_root, mode, days, dry=False, once=False, every=False, action=(), goes_on=None):
    """A host's run, over ssh, a part at a time (host_part), what stays told
    anew with each; goes_on: asked before each (sweep's). What all of them did."""
    done = {}
    while True:
        try:
            if goes_on:
                goes_on()
        except OSError as exc:
            return dict(done, ok=False, message=str(exc))
        r = host_part(host, cache_root, mode, days, dry, once, every, action)
        more = mode == "talpy" and r.pop("more", False)
        did = any(r.get(k) for k in COUNTS)
        done = added(done, r) if done else r
        if not more or not did:
            return done


COUNTS = ("chats", "backgroundChats", "files", "plans", "bytes")


def added(before, r):
    """What a run did before and what it did since (r), as one."""
    both = dict(before, **r)
    for k in COUNTS:
        if k in before:
            both[k] = before[k] + (r.get(k) or 0)
    for k in ("errors", "goneChats"):
        if k in before:
            both[k] = before[k] + [x for x in r.get(k) or [] if x not in before[k]]
    both.get("errors", [])[ERRORS_KEPT:] = []
    return both


def host_part(host, cache_root, mode, days, dry, once, every, action):
    """One run there (its starred chats and plans are kept here, and which
    ones are open in Talpy Den: they go with it, and stay noted there for the
    other computers' runs). mode "stored": only what's stored there, days the
    limits asked about; "others": action there, one of the other agents'
    chats'."""
    import remote
    try:
        chats, plans = kept_here(cache_root, host)
        opened = td.opened_on(cache_root, host)
    except OSError as exc:
        if mode != "claude" and (days or mode != "others"):  # (Claude Code's put back deletes none; a chat you picked goes all the same)
            return {"ok": False, "message": str(exc)}
        chats, plans, opened = set(), set(), {}
    args = list(action) if mode == "others" else ["--stored", "--days", str(days)] if mode == "stored" \
        else ["--place", "claude" if mode == "claude" else str(days)] + (["--every"] if every else [])
    if chats:
        args += ["--keep-chats", ",".join(sorted(chats))]
    if plans:
        args += ["--keep-plans", ",".join(sorted(plans))]
    if dry:
        args.append("--dry-run")
    if once:
        args.append("--once")
    note = "" if dry or mode in ("stored", "others") else remote.cleanup_note(host, always=True)
    if note:
        args += ["--cleanup-note", note]
    if mode != "claude":
        args += ["--asker", json.dumps({"now": int(time.time() * 1000), "opened": opened})]
    answer = remote.host_answer(host, args, name="cleanup.py", also=HOST_MODULES, timeout=HOST_TIMEOUT)
    if answer.pop("cleanupNoted", False):
        remote.cleanup_noted(host, note)
    return answer


def forget_bookmarks(cache_root, chats, host=""):
    """The bookmarks of the chats a run deleted (here, or on host: kept here) go too, as a deleted chat's do,
    their colour and Notify me (talpy_den.forget_mark), and when a Talpy Chat window last showed them
    (talpy_den.forget_seen)."""
    chats = [c for c in chats if isinstance(c, str) and td.valid_id(c)] if isinstance(chats, list) else []
    for chat in chats:
        td.forget_bookmarks(cache_root, chat, host)
        td.forget_mark(cache_root, chat, host)
    td.forget_seen(cache_root, chats, host)


def run(home, cache_root, extra_dirs=(), now=None, wait=False):
    """The run (one at a time: another that's running says so, unless wait):
    this computer, then the hosts; again when the setting changed meanwhile,
    which stops what's going on by the choice of before where the new one
    keeps chats longer (still_chosen). One that can't be read changes nothing."""
    td.private_dir(Path(cache_root))
    with td.own_lock(cache_root, LOCK_NAME, wait) as held:
        if not held:
            return {"ok": False, "message": "A cleanup is running already"}
        did = {}  # {place: what this run did there last}
        for _again in range(3):
            at = now if now is not None else time.time()
            runs = load_runs(cache_root)
            try:
                setting = load_setting(cache_root, strict=True)
            except OSError as exc:
                runs[""] = dict(runs.get("") or {}, ok=False, at=int(at * 1000), message=str(exc))
                td.write_json_atomic(Path(cache_root) / RUNS_FILE, runs)
                return {"ok": False, "message": str(exc), "runs": runs}

            def goes_on(s=setting):
                if s["mode"] == "talpy":
                    still_chosen(cache_root, s["days"], s["at"])

            def told(there, r, runs=runs):  # (with what a round before this one deleted there)
                before = {k: v for k, v in did.get(there, {}).items() if k in COUNTS and k in r}
                runs[there] = did[there] = added(before, r)
            profiles = td.discover_profiles(home, extra_dirs)
            unread = ""
            try:
                try:
                    chats, plans = kept_here(cache_root)
                except OSError as exc:
                    if setting["mode"] == "talpy":  # (Claude Code's put back deletes nothing)
                        unread = str(exc)
                        raise
                    chats, plans = set(), set()
                r = place(home, cache_root, profiles, setting["mode"], setting["days"], chats, plans, at, every=setting["every"], goes_on=goes_on)
                forget_bookmarks(cache_root, r.pop("goneChats", None))
                told("", r)
            except Exception as exc:  # (written down: the settings say why)
                runs[""] = {"ok": False, "at": int(at * 1000), "message": unread or f"{type(exc).__name__}: {exc}",
                            "raised": changed_here(cache_root)}
            raised = raised_hosts(cache_root)
            for host in [] if unread else hosts_to_visit(cache_root, setting["mode"], at):
                try:
                    goes_on()
                except OSError:  # (chosen anew: the round after this one goes by that)
                    break
                before = runs.get(host) or {}
                if setting["mode"] == "talpy" and host not in raised:
                    raised.add(host)  # (noted first: an answer lost on its way still gets it put back)
                    save_raised_hosts(cache_root, raised)
                answer = on_host(host, cache_root, setting["mode"], setting["days"], every=setting["every"], goes_on=goes_on)
                if isinstance(answer.get("raised"), bool):  # (it got there and says how Claude's stands)
                    (raised.add if answer["raised"] else raised.discard)(host)
                    save_raised_hosts(cache_root, raised)
                forget_bookmarks(cache_root, answer.pop("goneChats", None), host)
                if answer.get("ok") or "raised" in answer:
                    told(host, {k: v for k, v in answer.items() if k != "reached"})
                else:  # (not reached, or it failed there: what it did before stays known)
                    runs[host] = dict(before, ok=False, at=int(at * 1000), message=answer.get("message") or "no answer")
            if setting["mode"] == "talpy" or setting["pending"]:  # (else only the shared chats' store was looked at)
                td.write_json_atomic(Path(cache_root) / RUNS_FILE, runs)
            if setting["mode"] == "claude" and setting["pending"] and not raised and not changed_here(cache_root):
                change_setting(cache_root, lambda s: s.update(pending=False) if s["at"] == setting["at"] else False,
                               chosen=False)
            if load_setting(cache_root)["at"] == setting["at"]:
                break
        return {"ok": all(r.get("ok") for r in runs.values()), "message": "", "runs": runs}


def set_mode(home, cache_root, extra_dirs, mode, days=None, start=True, every=False):
    """Choose who cleans: Claude's own cleanup is kept from cleaning (or put
    back) here at once, the rest in the background run. every: the choice is
    for every agent's chats (else for Claude's alone, whatever it was before),
    so Gemini CLI's own is kept from cleaning too, till nothing is set again."""
    if mode not in MODES:
        return {"ok": False, "message": f"Claude or Talpy Den, not {mode}"}
    if days is not None and not (isinstance(days, int) and 1 <= days <= MAX_DAYS):
        return {"ok": False, "message": f"Between 1 and {MAX_DAYS} days"}

    def change(s):
        s["mode"] = mode
        if days is not None:
            s["days"] = days
        s["every"] = every and mode == "talpy"
        s["pending"] = mode == "claude"
    s = change_setting(cache_root, change)
    profiles = td.discover_profiles(home, extra_dirs)
    problems = keep_claude_from_cleaning(home, cache_root, profiles) if mode == "talpy" else let_claude_clean(home, cache_root, profiles)[0]
    # (a choice for Claude's chats alone leaves Gemini's as it is: put back, it would delete chats nobody was asked about)
    problems += let_gemini_clean(home, cache_root) if mode == "claude" else keep_gemini_from_cleaning(home, cache_root) if s["every"] else []
    if start:
        td.start_cleanup(cache_root, extra_dirs)
    if mode == "claude":
        message = "Talpy Den no longer deletes old chats, and each agent's own cleanup is as it was before"
    elif s["days"] >= FOREVER:
        message = "All chats are kept"
    else:
        message = ("Chats not used for %d %s are now deleted once a day. Starred chats stay, and old plans go to the Trash"
                   % (s["days"], "day" if s["days"] == 1 else "days"))
    return {"ok": not problems, "message": "; ".join(problems) if problems else message, "mode": s["mode"], "days": s["days"],
            "every": s["every"]}


def ask(home, cache_root, profiles):
    """Whether to ask, once, if every chat is to be kept ("ask"): nothing is
    set ("set": whether something is), it wasn't asked before, and an agent
    used here deletes chats by itself ("agents": which, and after how many
    days; Claude Code: the soonest of the accounts shown). "days": the soonest
    of all."""
    s = load_setting(cache_root, strict=True)
    shown = [p for p in td.shown_profiles(profiles, cache_root) if td.is_dir(p.real)]
    days = min([a["days"] for a in claude_days(home, shown)] or [CLAUDE_KEEPS])
    agents = [{"name": "Claude Code", "days": days}] if days < CLAUDE_KEEPS else []
    gemini = gemini_days(home) if gemini_used(home) else None
    agents += [{"name": "Gemini CLI", "days": gemini}] if gemini and gemini < CLAUDE_KEEPS else []
    return {"ok": True, "ask": s["mode"] == "claude" and not s["asked"] and bool(agents), "set": s["mode"] != "claude",
            "days": min([a["days"] for a in agents] or [CLAUDE_KEEPS]), "agents": agents}


# ---------------------------------------------------------------- what's stored

def stored(home, cache_root, profiles, days=(), keep_chats=(), keep_plans=(), now=None, opened=None):
    """How many chats each agent keeps here and the room they take ("rows":
    Claude's an account each, one two accounts share at the first), and what
    a run would delete at each of the days ("unused": Claude's, and beside it
    each other agent's, "others"). opened: the asking computer's (td.opened_on).
    Nothing is deleted."""
    now = now if now is not None else time.time()
    shown = {str(p.real) for p in td.shown_profiles(profiles, cache_root)}
    rows, seen, t = [], set(), Tally()
    for p in profiles:
        root = str(p.real)
        if root in seen or not td.is_dir(p.real):
            continue
        seen.add(root)
        chats, size = stored_in(home, root, t)
        rows.append({"agent": "claude", "account": p.label, "hidden": root not in shown, "chats": chats, "bytes": size})
    unused, found = [], stores.stores(home)
    for d in sorted({d for d in days if d < FOREVER}):
        cutoff = now - d * 86400
        keep = set(keep_chats) | opened_since(opened, cutoff)
        u = dict(sweep(home, cache_root, profiles, d, keep, keep_plans, now, dry=True).out(), days=d)
        with contextlib.suppress(OSError):  # (said by Claude's: Tally's errors)
            keep |= kept_by_all(cache_root, now, cutoff)[0] if found else set()
        u.pop("goneChats")
        u["others"] = [others_old(s, cutoff, stores.kept_ids(keep)) for s in found if not s.unread]
        unused.append(u)
    return {"ok": True, "rows": rows + [others_row(home, s) for s in found], "unused": unused}


def others_row(home, s):
    """Another agent's row. cant: why none of its chats can be deleted here ("ask": only by asking the agent itself,
    which Talpy Den's core does)."""
    row = {"agent": s.agent, "name": s.name, "chats": len(s.chats), "bytes": s.size}
    if s.unread:
        row["unread"] = s.unread
    if s.agent in stores.DATABASES:
        row["database"] = True
    days = gemini_days(home) if s.agent == "gemini" else None
    if days and days < CLAUDE_KEEPS:
        row["cleans"] = days  # (by itself, after so many days)
    cant = "never" if s.agent in stores.NEVER else "old" if s.old else \
        "missing" if s.agent in stores.BY_COMMAND and not stores.codex_command(home) else \
        "ask" if s.agent not in stores.BY_FILE + stores.BY_COMMAND else ""
    return dict(row, cant=cant) if cant else row


def others_old(s, cutoff, keep):
    """How many of another agent's chats a run would delete, the bytes that frees (none known in a database), and how
    many old ones stay. worktrees: how many of them Mistral Vibe made a worktree for."""
    go, stay = stores.old(s, cutoff, keep)
    out = {"agent": s.agent, "chats": len(go), "bytes": sum(c.size for c in go), "kept": len(stay)}
    worktrees = sum(c.id in s.worktrees for c in go)
    return dict(out, worktrees=worktrees) if worktrees else out


def stored_in(home, root, t):
    """(the chats an account has, the bytes of what a run would look at of it), each once (t: Tally)."""
    chats, size = 0, 0
    for d in entries(os.path.join(root, "projects")):
        for e in entries(d.path) if d.is_dir(follow_symlinks=False) else ():
            chat = e.name[:-6] if e.name.endswith(".jsonl") else None
            if chat and CHAT_ID.match(chat):
                chats += t.first(("chat", chat))
            elif lead_id(e.name) is None:  # (its memory/, …: not a chat's)
                continue
            size += t.size(e.path)
    size += sum(t.size(e.path) for name, _folders in AGED + (("jobs", True),) for e in entries(os.path.join(root, name)))
    return chats, size


def delete_once(home, cache_root, profiles, days, host="", now=None, at=None):
    """What a run deletes at days, now and once, here or on host: the
    setting stays as it is (at: its, as you asked for the run; one chosen
    since that keeps chats longer stops it)."""
    now = now if now is not None else time.time()
    at = at if at is not None else load_setting(cache_root, strict=True)["at"]

    def goes_on():
        still_chosen(cache_root, days, at)
    with td.own_lock(cache_root, LOCK_NAME, True):
        if host:
            r = on_host(host, cache_root, "talpy", days, once=True, goes_on=goes_on)
        else:
            chats, plans = kept_here(cache_root)
            r = place(home, cache_root, profiles, "talpy", days, chats, plans, now, once=True, goes_on=goes_on)
        forget_bookmarks(cache_root, r.pop("goneChats", None), host)
        if "chats" in r:  # (it ran)
            runs = load_runs(cache_root)
            runs[host] = {k: v for k, v in r.items() if k != "reached"}
            td.write_json_atomic(Path(cache_root) / RUNS_FILE, runs)
    return r


# ---------------------------------------------------------------- the other agents' chats

def load_others(cache_root):
    """{machine ("": this computer): what its last run of the other agents' chats did ("at", "asked": when it began)}."""
    data = td.read_json(td.state_dir(cache_root) / OTHERS_FILE)
    return {k: v for k, v in data.items() if isinstance(v, dict)} if isinstance(data, dict) else {}


def change_others(cache_root, change):
    """change(runs) changes them in place, under a lock; what it returns."""
    with td.own_lock(cache_root, "cleanup-others"):
        runs = load_others(cache_root)
        out = change(runs)
        td.write_json_atomic(td.state_dir(cache_root) / OTHERS_FILE, runs, private=True)
        return out


def others_due(cache_root, hosts, now=None):
    """The other agents' daily run: {"days", "due": the machines it's due on, of this one ("") and hosts}, noted as
    begun there, so another window's core that asks doesn't begin it too. None while the choice isn't for every agent, or
    keeps every chat, nor yet where it comes long after the last (td.cleanup_waits). "at": the choice's, for --choice."""
    s, now = load_setting(cache_root, strict=True), now if now is not None else time.time()
    out = {"ok": True, "message": "", "days": s["days"], "at": s["at"], "due": []}
    if s["mode"] != "talpy" or not s["every"] or s["days"] >= FOREVER:
        return out
    chosen_at = s["at"] / 1000 if s["at"] <= now * 1000 else 0  # (one chosen while the clock was ahead isn't due each time)

    def due(runs):
        for machine in ["", *hosts]:
            row = dict(runs.get(machine) or {})
            asked, found = ((td.number(row.get(k)) or 0) / 1000 for k in ("asked", "found"))
            # (a clock set back doesn't hold it off for long)
            if asked >= chosen_at and abs(now - asked) < td.CLEANUP_EVERY_S:
                continue
            if td.cleanup_waits(now, asked, chosen_at, found):
                if not 0 <= now - found < td.CLEANUP_EVERY_S:
                    runs[machine] = dict(row, found=int(now * 1000))
                continue
            row.pop("found", None)
            runs[machine] = dict(row, asked=int(now * 1000))
            out["due"].append(machine)
    change_others(cache_root, due)
    return out


def others_ran(cache_root, host, result):
    """Note what a run of the other agents' chats did on a machine (the core's: it asks each agent)."""
    result = json.loads(result)
    if not isinstance(result, dict):
        raise ValueError("not a run's result")
    change_others(cache_root, lambda runs: runs.update({host: dict(result, asked=(runs.get(host) or {}).get("asked", 0),
                                                                  at=int(time.time() * 1000))}))
    return {"ok": True, "message": ""}


def others(home, cache_root, days, keep, now=None, goes_on=None):
    """What a run deletes of the other agents' chats at days: each agent with some that are old ("chats": how many; "ids":
    [its id, its folder] where the agent itself is asked to delete them)."""
    now = now if now is not None else time.time()
    if goes_on:
        goes_on()
    keep = stores.kept_ids(keep | kept_by_all(cache_root, now, now - days * 86400)[0])
    out = []
    for s in stores.stores(home):
        row = others_row(home, s)
        if s.unread:
            out.append(dict(row, chats=0, kept=0))
            continue
        old = others_old(s, now - days * 86400, keep)
        if old["chats"] or old["kept"]:
            go = stores.old(s, now - days * 86400, keep)[0] if row.get("cant") == "ask" else []
            out.append(dict(row, **old, **({"ids": [[stores.session_of(s, c), stores.folder_of(s, c)] for c in go]} if go else {})))
    return {"ok": True, "message": "", "agents": out}


def chosen(home, cache_root, agent, days, chats, keep, names, goes_on=None):
    """(an agent's chats here, those of them asked about, what may go now: stores.Look). chats: their ids as Talpy Den
    has them (None: all that weren't used for days). keep: what stays, with what's kept here (none for a chat you delete
    yourself: days None). goes_on: asked with each look (still_chosen)."""
    now = time.time()
    s = stores.store_of(agent, home)
    if s and s.unread:
        raise OSError(s.unread)
    cutoff = now - days * 86400 if days else None

    def kept():
        if goes_on:
            goes_on()
        return stores.kept_ids(keep | (kept_by_all(cache_root, time.time(), cutoff)[0] if days else set()))
    look = stores.Look(s, home, cutoff, kept, lambda: kept_stamp(cache_root), names) if s else None
    if s and chats is None:
        found = stores.old(s, cutoff, kept())[0]
    else:
        found = [c for c in s.chats if stores.chat_id_of(stores.session_of(s, c)) in chats] if s else []
        found = [stores.closer(s, c) for c in found]
    return s, found, look


def free(home, cache_root, agent, days, chats, keep, names, goes_on=None):
    """Of chats (ids as Talpy Den has them): "free", the ones that may go now; "gone", the ones that aren't there; "why",
    what the others stay for."""
    s, found, look = chosen(home, cache_root, agent, days, chats, keep, names, goes_on)
    there = {stores.chat_id_of(stores.session_of(s, c)): c for c in found}
    why = {i: look.why(c) for i, c in there.items()}
    return {"ok": True, "message": "", "free": [i for i in there if not why[i]], "gone": sorted(chats - set(there)),
            "why": {i: w for i, w in why.items() if w}, "bytes": {i: there[i].size for i in there}}


@contextlib.contextmanager
def chats_lock(cache_root, wait):
    """One part of the other agents' at a time. wait: on a host, where what stays was told as this began, not for long."""
    end = time.monotonic() + LOCK_WAIT_S
    while True:
        with td.own_lock(cache_root, CHATS_LOCK, wait) as held:
            if held:
                yield
                return
        if time.monotonic() > end:
            raise OSError("Another computer is deleting old chats there")
        time.sleep(0.2)


def delete_chats(home, cache_root, agent, days, chats, keep, names, goes_on=None, wait=True):
    """Delete another agent's chats for good (Gemini CLI's, pi's, Codex's): each looked at again right before, and counted
    once it's gone. "more": it stopped after PART_S."""
    out = {"ok": True, "message": "", "chats": 0, "bytes": 0, "gone": [], "why": {}, "errors": [], "more": False}
    if agent not in stores.BY_FILE + stores.BY_COMMAND:
        return dict(out, ok=False, message=f"{stores.NAMES.get(agent, agent)} deletes its chats itself")
    with chats_lock(cache_root, wait):
        s, found, look = chosen(home, cache_root, agent, days, chats, keep, names, goes_on)
        out["gone"] = sorted((chats or set()) - {stores.chat_id_of(c.id) for c in found})
        command = stores.codex_command(home) if found and agent in stores.BY_COMMAND else None
        problem = stores.codex_problem(command) if found and agent in stores.BY_COMMAND else ""
        end = time.monotonic() + PART_S
        for chat in found:
            if time.monotonic() > end:
                out["more"] = True
                break
            try:
                why = look.why(chat) or problem
            except (OSError, ValueError, RuntimeError) as exc:  # (what's kept can't be read any more: said with what's gone already)
                return dict(out, ok=False, message=str(exc))
            said = "" if why else stores.by_command(command, chat) if command else stores.by_file(chat)
            if why or stores.still(chat):
                out["why"][stores.chat_id_of(chat.id)] = why or "refused"
                if said and len(out["errors"]) < ERRORS_KEPT:
                    out["errors"].append(f"{s.name}: {said}")
                continue
            out["gone"].append(stores.chat_id_of(chat.id))
            out["chats"] += 1
            out["bytes"] += chat.size
        with contextlib.suppress(OSError, ValueError, RuntimeError):  # (as above: these stay)
            for chat in s.loose if s and chats is None and not out["more"] else ():
                if not look.why(chat):
                    stores.by_file(chat)
                    out["bytes"] += 0 if stores.still(chat) else chat.size
    return out


def forget_others(cache_root, agent, gone, host=""):
    """What Talpy Den keeps of the chats of another agent that are gone (star, colour, Notify me, hidden, when it was last
    shown), here for this computer and each host. A model server's chats are OpenCode's, under another agent's name."""
    gone = set(gone)

    def is_gone(chat_id):
        who, _, chat = chat_id.rpartition("|")
        return chat in gone and (who == "acp:" + agent or agent == "opencode" and who.startswith("acp:server-"))
    marks = [m["id"] for m in td.load_marks(cache_root)["chats"] if m["host"] == host and is_gone(m["id"])]
    stars = [i["id"] for older in (False, True) for i in td.load_stars(cache_root, older)["chats"] if i["host"] == host and is_gone(i["id"])]
    for chat_id in stars:
        td.change_stars(cache_root, "chats", chat_id, host, on=False)
    for chat_id in marks:
        td.forget_mark(cache_root, chat_id, host)
    hidden = [i for i in td.load_dismissed(cache_root) if td.AGENT_HIDDEN.fullmatch(i) and i.partition("@")[2] == host
              and is_gone(i.partition("@")[0])]
    if hidden:
        td.change_dismissed(cache_root, forget=hidden)
    td.forget_seen(cache_root, ["acp:%s|%s" % (agent, chat) for chat in gone], host)


def others_action(home, cache_root, action, agent, days, chats, keep, names, host="", at=None, remote_run=False, forget=True):
    """--others, --free and --delete-chats, here or on host, with what this computer keeps of that machine's chats. at:
    the choice they go by (still_chosen), which a host's own run (remote_run) knows nothing of. forget: what's gone is
    forgotten here too."""
    goes_on = (lambda: still_chosen(cache_root, days, at, True)) if days and at is not None and not remote_run else None
    if host:
        args = [action] + ([agent] if agent else [str(days)]) + (["--days", str(days)] if agent and days else [])
        args += (["--chats", ",".join(sorted(chats))] if chats is not None else []) + (["--own", ",".join(sorted(names))] if names else [])
        args += ["--open", ",".join(sorted(keep))] if keep else []
        r = on_host(host, cache_root, "others", days, action=args, goes_on=goes_on)
    elif action == "--others":
        r = others(home, cache_root, days, keep, goes_on=goes_on)
    elif action == "--free":
        r = free(home, cache_root, agent, days, chats, keep, names, goes_on)
    else:
        r = delete_chats(home, cache_root, agent, days, chats, keep, names, goes_on, wait=not remote_run)
    if forget and agent and isinstance(r.get("gone"), list):
        forget_others(cache_root, agent, [i for i in r["gone"] if isinstance(i, str)], host)
    return r


def status(home, cache_root, extra_dirs=(), now=None, days=None):
    """The setting, the last runs, Claude Code's own setting on each account,
    and what a run would delete here now at the days set, or days ("preview",
    "previewDays"; nothing is deleted)."""
    now = now if now is not None else time.time()
    setting = load_setting(cache_root, strict=True)
    profiles = td.discover_profiles(home, extra_dirs)
    try:
        chats, plans = kept_here(cache_root)
    except OSError:
        chats, plans = set(), set()  # (the preview says it: kept_by_all)
    days = days if days is not None else setting["days"]
    preview = sweep(home, cache_root, profiles, days, chats, plans, now, dry=True).out()
    risk = None  # (Talpy Den's: what Claude Code's own cleanup would delete here, once it's back)
    if setting["mode"] == "talpy":
        back = claude_days_back(cache_root)
        at = preview if back == days else sweep(home, cache_root, profiles, back, chats, plans, now, dry=True).out()
        risk = {"days": back, "chats": at["chats"] + at["keptChats"], "plans": at["plans"] + at["keptPlans"]}
    gemini_risk = None  # (as Claude's: what Gemini CLI's own would, starred or not)
    back = gemini_days(home, True) if load_gemini(cache_root) else None
    if back:
        store = stores.store_of("gemini", home)
        gemini_risk = {"days": back, "chats": sum(c.at < now - back * 86400 for c in store.chats) if store else 0}
    try:
        ran = os.stat(str(td.state_dir(cache_root) / td.CLEANUP_STAMP)).st_mtime
    except OSError:
        ran = None
    return {"ok": True, "mode": setting["mode"], "days": setting["days"], "defaultDays": DEFAULT_DAYS,
            "maxDays": MAX_DAYS, "pending": setting["pending"], "claudeDays": claude_days(home, profiles),
            "runs": load_runs(cache_root), "checkedAt": int(ran * 1000) if ran else None, "preview": preview,
            "previewDays": days, "claudeRisk": risk, "geminiRisk": gemini_risk, "overrides": claude_overrides(home, profiles)}


def claude_days_back(cache_root):
    """The days Claude Code's own cleanup keeps once it's put back: the
    fewest of what the accounts said before (30 where they said nothing)."""
    days = [was.get("value") if was.get("had") and isinstance(was.get("value"), int) and was.get("value") >= 1
            else DEFAULT_DAYS for was in load_changed(cache_root).values()]
    return min(days) if days else DEFAULT_DAYS


def ids(text, check):
    return {i for i in text.split(",") if i and check(i)}


def main(argv=None):
    args = sys.argv[1:] if argv is None else list(argv)
    config_dirs, action, value, days, limits, keep_chats, keep_plans = [], None, None, None, (), set(), set()
    dry, once, remote_run, note, host = False, False, False, None, ""
    every, agent, chats, opened, names, hosts = False, "", None, set(), set(), []
    at, asker, look = None, {}, False
    usage = USAGE
    while args:
        arg = args.pop(0)
        if arg == "--config-dir" and args:
            config_dirs.append(args.pop(0))
        elif arg.startswith("--config-dir="):
            config_dirs.append(arg.partition("=")[2])
        elif arg in ("--status", "--setting", "--run", "--uninstall", "--stored", "--ask", "--asked", "--others-due"):
            action = arg
        elif arg == "--every":
            every = True
        elif arg == "--others" and args and args[0].isdigit() and 1 <= int(args[0]) < FOREVER:
            action, days = arg, int(args.pop(0))
        elif arg in ("--free", "--delete-chats") and args and args[0] in stores.NAMES:
            action, agent = arg, args.pop(0)
        elif arg == "--others-ran" and args:
            action, value = arg, args.pop(0)
        elif arg == "--hosts" and args:
            hosts = [h for h in args.pop(0).split(",") if h]
        elif arg == "--chats" and args:
            chats = ids(args.pop(0), stores.CHAT_ID.fullmatch)
        elif arg == "--open" and args:
            opened = ids(args.pop(0), stores.CHAT_ID.fullmatch)
        elif arg == "--look":
            look = True
        elif arg == "--choice" and args and args[0].isdigit():
            at = int(args.pop(0))
        elif arg == "--asker" and args:
            asker = json.loads(args.pop(0))
        elif arg == "--own" and args:
            names = ids(args.pop(0), str.isalnum)
        elif arg == "--days" and args and all(d.isdigit() and 1 <= int(d) <= MAX_DAYS for d in args[0].split(",")):
            limits = tuple(int(d) for d in args.pop(0).split(","))
            days = limits[0]
        elif arg == "--delete" and args and args[0].isdigit() and 1 <= int(args[0]) < FOREVER:
            action, days = arg, int(args.pop(0))
        elif arg == "--host" and args and args[0]:
            host = args.pop(0)
        elif arg in ("--set", "--place") and args:
            action, value = arg, args.pop(0)
            if arg == "--set" and value == "talpy" and args and args[0].isdigit():
                days = int(args.pop(0))
        elif arg == "--keep-chats" and args:
            keep_chats = ids(args.pop(0), td.valid_id)
        elif arg == "--keep-plans" and args:
            keep_plans = ids(args.pop(0), lambda s: bool(td.PLAN_SLUG.match(s)))
        elif arg == "--cleanup-note" and args:
            note = args.pop(0)
        elif arg == "--dry-run":
            dry = True
        elif arg == "--once":
            once = True
        elif arg == "--remote":
            remote_run = True
        else:
            sys.exit(usage)
    if action is None or agent and not days and not chats:  # (never every chat of an agent, for want of a word)
        sys.exit(usage)
    os.umask(0o077)
    home = Path.home()
    cache_root = td.cache_dir(home)
    off = clock_off(asker, time.time()) if remote_run else ""
    if remote_run and days and action != "--stored" or action == "--place" and value.isdigit():
        keep_chats |= opened_since(asker.get("opened"), time.time() - (days or int(value)) * 86400)
    if action in ("--setting", "--others-due", "--run"):
        with contextlib.suppress(OSError):
            limit_apart(cache_root)
    try:
        if action == "--status":
            result = status(home, cache_root, config_dirs, days=days)
        elif action == "--setting":  # (only the choice: no run, dry or not)
            try:
                s = load_setting(cache_root, strict=True)
                result = {"ok": True, "mode": s["mode"], "days": s["days"], "every": s["every"], "at": s["at"], "pending": s["pending"],
                          "maxDays": MAX_DAYS}
            except OSError as exc:
                result = {"ok": False, "message": str(exc), "unread": True}  # (you can still choose anew)
        elif action == "--ask":
            result = ask(home, cache_root, td.discover_profiles(home, config_dirs))
        elif action == "--asked":
            load_setting(cache_root, strict=True)  # (one that can't be read is left alone)
            change_setting(cache_root, lambda s: s.update(asked=True), chosen=False)
            result = {"ok": True, "message": ""}
        elif action == "--stored":
            limits = limits or UNUSED_DAYS
            if host:
                result = on_host(host, cache_root, "stored", ",".join(str(d) for d in limits))
            else:
                if not remote_run:  # (a host's are kept on the computer that asks, and come with its ask)
                    keep_chats, keep_plans = kept_here(cache_root)
                result = stored(home, cache_root, td.discover_profiles(home, config_dirs), limits, keep_chats, keep_plans, opened=asker.get("opened"))
            if not remote_run:
                result["run"], result["others"] = load_runs(cache_root).get(host), load_others(cache_root).get(host)
                with contextlib.suppress(OSError):
                    s = load_setting(cache_root, strict=True)
                    result["setting"] = {"mode": s["mode"], "days": s["days"], "every": s["every"]}
        elif action == "--delete":
            result = delete_once(home, cache_root, td.discover_profiles(home, config_dirs), days, host, at=at)
        elif action == "--set":
            result = set_mode(home, cache_root, config_dirs, value, days, every=every)
        elif action == "--others-due":
            result = others_due(cache_root, hosts)
        elif action == "--others-ran":
            result = others_ran(cache_root, host, value)
        elif action in ("--others", "--free", "--delete-chats"):
            if days and not remote_run:
                at = at if at is not None else load_setting(cache_root, strict=True)["at"]
            if days and off:
                raise OSError(off)
            # (a chat you delete yourself may be starred, and open)
            result = others_action(home, cache_root, action, agent, days, chats, opened | (keep_chats if days else set()), names, host,
                                   at, remote_run, not look)
        elif action == "--run":
            result = run(home, cache_root, config_dirs, wait=True)  # (Delete Old Chats… may hold it: not till tomorrow then)
        elif action == "--uninstall":
            before = load_setting(cache_root)
            unread = not isinstance(td.read_json(setting_path(cache_root)), dict)
            if not os.path.exists(str(setting_path(cache_root))) or (before["mode"] == "claude" and not before["pending"] and not unread):
                result = {"ok": True, "message": ""}  # (Claude Code's own cleanup: nothing to put back)
            else:
                set_mode(home, cache_root, config_dirs, "claude", start=False)
                result = run(home, cache_root, config_dirs, wait=True)
                left = (["this computer"] if changed_here(cache_root) else []) + sorted(raised_hosts(cache_root))
                result["message"] = ("Claude Code cleans up old chats again" if not left else
                                     "Claude Code cleans up old chats again, but not yet on " + ", ".join(left)
                                     + ": choose its cleanup in Talpy Den's settings there, or set cleanupPeriodDays back yourself")
        else:
            if value != "claude" and not (value.isdigit() and 1 <= int(value) <= MAX_DAYS):
                sys.exit(usage)
            mode, n = ("claude", DEFAULT_DAYS) if value == "claude" else ("talpy", int(value))
            noted = note is not None and not dry and td.note_kept(cache_root, note)
            result = place(home, cache_root, td.discover_profiles(home, config_dirs), mode, n, keep_chats, keep_plans,
                           time.time(), dry, once, every, part=remote_run and not dry, off=off if mode == "talpy" and n < FOREVER else "")
            if noted:
                result["cleanupNoted"] = True
    except Exception as exc:  # (the front ends and the computer that asks must get an answer)
        result = {"ok": False, "message": str(exc) if type(exc) is OSError and exc.errno is None else f"{type(exc).__name__}: {exc}"}
    text = json.dumps(result)
    if remote_run:
        sys.stdout.write("\n" + td.REMOTE_MARK + " ")
    sys.stdout.write(text + "\n")


if __name__ == "__main__":
    main()
