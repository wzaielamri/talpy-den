#!/usr/bin/env python3
"""Status backend for the Talpy Den Plasma widget.

Prints one JSON object describing every local Claude Code session (working,
waiting for input, idle), the plan-limit usage captured by the status line,
and token totals parsed from transcripts. Standard library only; the widget
runs it as `python3 -I talpy_den.py` every couple of seconds.

Data sources (per Claude config dir, e.g. ~/.claude, ~/.claude-NAME):
  <cfg>/sessions/<pid>.json       live session registry kept by Claude Code
  <cfg>/jobs/<id>/state.json      background jobs (also ones with no process)
  <cfg>/projects/**/*.jsonl       transcripts (token usage per message, and
                                  which chat a session shows: shared chats are
                                  hard-linked into several profiles)
  <cfg>/history.jsonl             prompt history (recent folders, last use)
  <account file>                  oauthAccount.accountUuid / organizationType /
                                  displayName, cachedUsageUtilization (Claude
                                  Code's own plan usage) and each folder's
                                  trust flag only
  ~/.cache/talpy-den/statusline/<cfg dirname>/<session_id>.json
                                  status-line input snapshots (rate limits,
                                  context window), written by statusline-snippet.sh
  ~/.cache/talpy-den/accounts.json
                                  profiles accounts.py logged out of

When an account's plan usage is old while one of its chats works (Claude's
VS Code panel runs no status line), it has Claude Code fetch it, the way
/usage does (refresh_usage; ~/.cache/talpy-den/usage-check.json notes when).
"""

import contextlib
import errno
import fcntl
import hashlib
import json
import math
import mmap
import os
import re
import select
import shlex
import stat
import sys
import time
from datetime import date, datetime, timedelta, timezone
from pathlib import Path

SNAPSHOT_MAX_AGE = 8 * 86400  # seconds a status-line snapshot is kept
SNAPSHOT_NAMES = re.compile(r"\.?[A-Za-z0-9_-]+\.(json|tmp)|\.[A-Za-z0-9_-]+\.[A-Za-z0-9]{6}")  # (statusline-snippet.sh's)
TOKEN_SCAN_INTERVAL = 60  # seconds between transcript scans
TOKEN_DAYS = 8  # days of per-message token records kept in the cache
STATS_DAYS = 30  # days of per-day sums kept for the stats (token_stats)
STATS_SHOWN_DAYS = 14  # days the stats show
CACHE_VERSION = 4  # token cache; 3 = keyed by the real profile folder, linked folders followed; 4 = a workflow's agents count to their chat
# (the stats' history, prompts and chatFolders were added without a new version: older
# copies of this script, e.g. a VS Code extension not updated yet, keep them as they are)

PLAN_NAMES = {
    "claude_free": "Free",
    "claude_pro": "Pro",
    "claude_max": "Max",
    "claude_team": "Team",
    "claude_enterprise": "Enterprise",
}
WINDOW_LABELS = {
    "five_hour": "5h",
    "seven_day": "7d",
    "seven_day_opus": "7d Opus",
    "seven_day_sonnet": "7d Sonnet",
    "spend_limit": "Spend",
}
WINDOW_ORDER = ["five_hour", "seven_day", "seven_day_opus", "seven_day_sonnet"]
STATE_ORDER = {"waiting": 0, "working": 1, "idle": 2, "done": 3}
# Why a session reports status "waiting" (Claude Code's waitingFor values) ->
# what it waits for. "dialog open" is left out on purpose: that is a dialog you
# opened yourself (/model, /effort, ...), and Claude Code's own terminal status
# doesn't count it as blocked either.
WAITING_REASONS = {
    "permission prompt": "permission",
    "goal proposal": "goal approval",
    "sandbox request": "network access",
    "worker request": "worker request",
    "input needed": "question",
}
FINISHED_JOB_STATES = ("done", "failed", "stopped")
KILLED_JOB_STATES = ("crashed", "resuming")  # its process was killed; Claude's service starts it again some 10 s later
SESSION_KINDS = ("interactive", "bg")  # not the daemon's own processes
# Everything Claude Code writes into these fields of its session and job files
# (read from the 2.1.304 binary). A value outside them is new: an unknown
# status counts as idle, an unknown kind isn't listed, so the check says so
# (unknown_values_text) instead of quietly showing chats wrong. (A new
# waitingFor shows as it is, with the chat waiting: you'd see that.)
KNOWN_VALUES = {
    "chat kind": ("interactive", "bg", "daemon", "daemon-worker"),
    "chat status": ("busy", "shell", "idle", "waiting"),
    "job state": ("starting", "working", "running", "blocked") + KILLED_JOB_STATES + FINISHED_JOB_STATES,
    "job tempo": ("active", "blocked", "idle"),
}
NOT_STARTED = "send a prompt to start"  # needs of a background session given no prompt yet
RECENT_JOB_MS = 5000
STARTING_JOB_MS = 60000  # a job started again whose process isn't there after this never came up
KEEP_DONE_HOURS = 24  # finished background jobs stay listed this long
SETTINGS_MAX = 4 << 20  # bytes of a settings file read at most (a project's is its repository's: a bigger one is skipped)


# ---------------------------------------------------------------- helpers


OWN_JSON_MAX = 128 << 20  # bytes of a file of Talpy Den's own in the cache read at most (the biggest, a Recap's, has a few MB)


def own_json(path, limit=OWN_JSON_MAX):
    """read_json of a file of Talpy Den's own in the cache, which other programs may be given: a plain file itself, no
    link to one, of a size that can't fill the memory, its numbers all JSON's (STRICT)."""
    return read_json(path, limit, link=False, decode=STRICT.decode)


def not_json(word):
    raise ValueError(f"{word} isn't JSON")


def finite_float(digits):
    value = float(digits)
    return value if math.isfinite(value) else not_json(digits)


# (Python's reader takes NaN and Infinity, which JSON doesn't have, and makes one of a number too big, 1e999: written
# on, they'd make all of what's sent to the front ends unreadable there. For what others may have written: a host's
# answers, the cache's files.)
STRICT = json.JSONDecoder(parse_constant=not_json, parse_float=finite_float)


def finite(value):
    """value (JSON) with null for each number JSON doesn't have."""
    if isinstance(value, dict):
        return {k: finite(v) for k, v in value.items()}
    if isinstance(value, (list, tuple)):
        return [finite(v) for v in value]
    return None if isinstance(value, float) and not math.isfinite(value) else value


def to_json(data, **how):
    """json.dumps, whose text every reader can read (finite)."""
    try:
        return json.dumps(data, allow_nan=False, **how)
    except ValueError:
        return json.dumps(finite(data), **how)


def read_json(path, limit=None, link=True, decode=json.loads):
    """path's JSON, or None: not there, not JSON (or nested deeper than json
    reads), or not a plain file of at most limit bytes (read_plain: a link
    to a device or a pipe is never read; link: a link to a plain file is)."""
    data = read_plain(path, limit, link=link)
    if data is None:
        return None
    try:
        return decode(data.decode("utf-8"))
    except (ValueError, RecursionError):  # (ValueError: not UTF-8 either)
        return None


# A file or folder changed less than this before it was read isn't kept by the caches a worker keeps between checks
# (_KEPT_JSON, _LISTED): another change within the same tick of the file system's clock would leave its stat as it
# was.
RACY_NS = 2_000_000_000

# The JSON files a check reads that are big, or read many times, kept between the checks a worker runs (worker.py):
# Claude's account files (.claude.json: its login, what it knows of each folder; Profile, trusted_folders) and the
# cache's links.json (LinkCache) and token caches (load_token_cache). A file's path -> (its stat: device, inode,
# size, mtime_ns; its JSON), read again once the file changed. What it holds is shared by every reader: none changes
# it (each makes a copy of what it changes; the token scan and trust_folder read their own).
_KEPT_JSON = {}


def kept_json(path, own=False):
    """read_json(path) (own: own_json), parsed once per change of the file (_KEPT_JSON). The same object each time:
    only to be read."""
    key = str(path)
    try:
        st = os.stat(key)
    except OSError:
        _KEPT_JSON.pop(key, None)
        return None
    stamp = (st.st_dev, st.st_ino, st.st_size, st.st_mtime_ns)
    kept = _KEPT_JSON.get(key)
    if kept is not None and kept[0] == stamp:
        return kept[1]
    data = own_json(path) if own else read_json(path)
    if time.time() * 1e9 - st.st_mtime_ns >= RACY_NS:
        _KEPT_JSON[key] = (stamp, data)
    else:
        _KEPT_JSON.pop(key, None)
    return data


# What a status check (main's) works out more than once and can't change within it (discover_profiles,
# config_dir_value, folder_trusted), kept from its start to its end (start_check, end_check); None outside one, where
# each call works it out again (an action can change what it reads: trust_folder, a new profile).
_ONE_CHECK = None


def start_check():
    """A status check begins: what once_a_check works out is kept till end_check."""
    global _ONE_CHECK
    _ONE_CHECK = {}
    _ROOTS.clear()


def end_check():
    global _ONE_CHECK
    _ONE_CHECK = None
    _ROOTS.clear()


def once_a_check(key, work):
    """work()'s answer, or the one it gave for key earlier in this status check (_ONE_CHECK)."""
    memo = _ONE_CHECK
    if memo is None:
        return work()
    if key not in memo:
        memo[key] = work()
    return memo[key]


def read_text(path):
    try:
        with open(path, encoding="utf-8") as f:
            return f.read()
    except (OSError, ValueError):  # ValueError: not UTF-8
        return None


def short_id(value):
    """Stable one-way id, so account UUIDs and paths never appear in the output."""
    return hashlib.sha256(value.encode()).hexdigest()[:12]


def private_dir(path):
    """Create the folder readable only by the user (a cache: it holds project paths; $XDG_RUNTIME_DIR/talpy-den:
    the core's socket goes there, and the core refuses a folder others can open). Each folder made on the way is
    0700 too, whatever the umask; one there already is left as it is, path itself made private."""
    path = Path(path)
    missing = []
    at = path
    while not os.path.lexists(str(at)) and at.parent != at:
        missing.append(at)
        at = at.parent
    for folder in reversed(missing):
        try:
            os.mkdir(str(folder), 0o700)
        except FileExistsError:
            pass
    if path.stat().st_mode & 0o077:
        os.chmod(str(path), 0o700)


def open_new(path, mode):
    """path as a new file, to write: its descriptor. What's there under that name goes first, a link too: nothing is
    written through one (in ~/.cache another program can have put it there, to a file of yours)."""
    flags = os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_CLOEXEC
    try:
        return os.open(str(path), flags, mode)
    except FileExistsError:
        os.unlink(str(path))
        return os.open(str(path), flags, mode)


def write_json_atomic(path, data, private=False):
    """Write path in one go (a new file, renamed over it); private: only you can read it, whatever the umask.
    The text is made whole first (json.dumps, the C encoder in one pass): json.dump into the file goes through the
    encoder in small chunks, about 7 times slower (158 ms against 22 for a 2.7 MB token cache), and a status check
    writes several caches of that size while a chat works."""
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_name(f".{path.name}.{os.urandom(8).hex()}.tmp")  # (a name nobody can put a link at before)
    text = to_json(data, separators=(",", ":"))
    try:
        with os.fdopen(open_new(tmp, 0o600 if private else 0o666), "w", encoding="utf-8") as f:
            f.write(text)
        os.replace(tmp, path)
    except BaseException:
        # (on a full disk every check, a new process, would leave one)
        try:
            os.unlink(tmp)
        except OSError:
            pass
        raise


# Talpy Den's folders in its cache folder that it empties of what's old. Other programs are sometimes given ~/.cache
# (a container sharing pip's downloads), and a link one of them puts there must not lead to your other files: below the
# cache folder none is followed, one found is replaced by a real folder, and what goes, goes through the folder's own
# descriptor and by the names Talpy Den gives there, so nothing put in its place meanwhile is touched either.
# (remote.put_image_script sends these three, and private_dir, to a host as text.)


@contextlib.contextmanager
def own_folder(root, *names):
    """A folder of Talpy Den's below root, its cache folder (names: the way there), made where it isn't there, yours
    alone (0700): its descriptor (with). OSError when it can't be."""
    private_dir(root)
    folder = os.open(str(root), os.O_RDONLY | os.O_DIRECTORY | os.O_CLOEXEC)
    try:
        for name in names:
            try:
                if stat.S_ISLNK(os.stat(name, dir_fd=folder, follow_symlinks=False).st_mode):
                    os.unlink(name, dir_fd=folder)
            except FileNotFoundError:
                pass
            try:
                os.mkdir(name, 0o700, dir_fd=folder)
            except FileExistsError:
                pass
            inner = os.open(name, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW | os.O_CLOEXEC, dir_fd=folder)
            os.close(folder)
            folder = inner
            st = os.fstat(folder)
            if os.getuid() not in (0, st.st_uid):
                raise PermissionError(1, "Not a folder of yours", name)
            if st.st_mode & 0o077:
                os.fchmod(folder, 0o700)
        yield folder
    finally:
        os.close(folder)


def own_dir(root, *names):
    """own_folder, made for what's written into it by its path next (no file is ever written through a link's folder)."""
    with own_folder(root, *names):
        pass


def touch_own(path, now=None):
    """Note a time as path's own (an empty file of Talpy Den's: made where it isn't there), never through a link nor
    waiting for a pipe. OSError when it can't be."""
    fd = os.open(str(path), os.O_CREAT | os.O_WRONLY | os.O_NOFOLLOW | os.O_NONBLOCK | os.O_CLOEXEC, 0o600)
    try:
        os.utime(fd, None if now is None else (now, now))
    finally:
        os.close(fd)


def let_go(folder, names, keep_s, since="st_mtime", now=None):
    """What's older than keep_s goes from folder (own_folder's), a folder in it with all that's in it: only names Talpy
    Den gives there (names, a pattern for the whole of one). since: st_ctime for what keeps a time of its own."""
    cutoff = (time.time() if now is None else now) - keep_s
    for name in os.listdir(folder):
        try:
            if names.fullmatch(name) and getattr(os.stat(name, dir_fd=folder, follow_symlinks=False), since) < cutoff:
                take_out(folder, name)
        except (OSError, RecursionError):
            pass


def take_out(folder, name):
    """Delete name from an open folder: a file, a link (never what it leads to) or a folder with all that's in it."""
    try:
        os.unlink(name, dir_fd=folder)
    except (IsADirectoryError, PermissionError):  # (EPERM: a folder, on macOS)
        inner = os.open(name, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW | os.O_CLOEXEC, dir_fd=folder)
        try:
            for n in os.listdir(inner):
                take_out(inner, n)
        finally:
            os.close(inner)
        os.rmdir(name, dir_fd=folder)


@contextlib.contextmanager
def real_folder(path, make=False):
    """The folder at path, a path without a link in it (os.path.realpath's): its descriptor (with). One that's a link by
    now, on the way too, isn't followed: OSError. What's written, renamed and removed by this descriptor goes nowhere
    else, whatever is put at path meanwhile: for a folder an agent can write to. make: what isn't there is made."""
    flags = os.O_DIRECTORY | os.O_NOFOLLOW | os.O_CLOEXEC
    way = getattr(os, "O_PATH", os.O_RDONLY)   # (a folder on the way may be one you can't list)
    folder = os.open("/", way | flags)
    try:
        for name in [n for n in str(path).split("/") if n]:
            if make:
                try:
                    os.mkdir(name, dir_fd=folder)
                except OSError:   # (it's there, or the open says what's wrong)
                    pass
            inner = os.open(name, way | flags, dir_fd=folder)
            os.close(folder)
            folder = inner
        yield folder
    finally:
        os.close(folder)


# Folders of git, agents and editors, which hold what they run (hooks, commands), and of your keys
RUN_FOLDERS = frozenset((".git", ".hg", ".svn", ".jj", ".codex", ".gemini", ".copilot", ".qwen", ".opencode", ".agents", ".cursor",
                         ".windsurf", ".vscode", ".zed", ".idea", ".husky", ".github", ".ssh", ".gnupg"))


def run_folder(name):
    """name as one of RUN_FOLDERS (a disk may take .GIT for it; .claude and an account's .claude-work are one), else ""."""
    name = name.lower()
    return ".claude" if name.startswith(".claude") else name if name in RUN_FOLDERS else ""


CLAUDE_WORKTREE = re.compile(r"/\.claude[^/]*/worktrees/[^/.][^/]*(?=/)")


def in_run_folder(path):
    """Is path in one of those folders (run_folder)? A project's file in a worktree of Claude's isn't."""
    return any(run_folder(n) for n in CLAUDE_WORKTREE.sub("", path).split("/"))


class NotFollowed(OSError):
    """A link that isn't followed (real_way): strerror names it and where it leads; there: ": ", and the place path leads
    to by it, where that's another ("")."""

    def __init__(self, link, path, home):
        def shown(p):
            p = show_controls(short_folder(p, home))
            return p if len(p) <= 200 else p[:120] + "…" + p[-79:]
        to, there = shown(os.path.realpath(link)), shown(os.path.realpath(path))
        self.there = ": " + there if there != to else ""
        super().__init__(errno.ELOOP, "%s is a link to %s" % (shown(link), to))


def way(path, link, last=True, met=None):
    """path's real path, link(its folder, the link) called for each link on the way (which may raise); last False: path
    itself isn't looked at. What isn't there has no links in it. met: each folder on the way, added."""
    rest, at, links = path.split("/"), "/", 0
    while rest:
        name = rest.pop(0)
        if name in ("", "."):
            continue
        if name == "..":
            at = os.path.dirname(at)
            continue
        here = os.path.join(at, name)
        if met is not None:
            met.add(at)
        if not rest and not last:
            return here
        try:
            is_link = stat.S_ISLNK(os.lstat(here).st_mode)
        except FileNotFoundError:
            return os.path.normpath(os.path.join(here, *rest))
        if not is_link:
            at = here
            continue
        link(at, here)
        to, links = os.readlink(here), links + 1
        if links > 40:   # (the system's own limit)
            raise OSError(errno.ELOOP, os.strerror(errno.ELOOP))
        rest = to.split("/") + rest
        at = "/" if to.startswith("/") else at
    return at


def real_way(path, own, home, last=True):
    """path's real path, for what writes, removes or commits it. A link on the way counts only when it stands in the home
    folder itself or in one above it, and never in own, the folder the chat started in (or a project), or below it: an
    agent can put one in the place of anything in a folder it was given, dated and owned as it likes. Any other:
    NotFollowed, as for one that leads into git's, an agent's or an editor's folder that path doesn't name. own None: it
    isn't known, so no link counts. last: as way's."""
    passed, yours = [], set()

    def link(at, here):
        if not passed:   # (seldom one: what it's judged by is looked up then)
            yours.add(way(str(home), lambda at, here: None, met=yours))
        passed.append(here)
        if own is None or at not in yours or inside(at, way(own, lambda at, here: None)):
            raise NotFollowed(here, path, home)
    real = way(path, link, last)
    named = {run_folder(n) for n in path.split("/")}
    if passed and any(run_folder(n) not in named for n in real.split("/") if run_folder(n)):
        raise NotFollowed(passed[-1], path, home)
    return real


def claude_settings_files(home, profiles):
    """Each Claude profile's settings.json, once per real file (also of a
    ~/.claude that Claude has had no chat in yet): the files Talpy Den
    changes (pane.py's hooks, cleanup.py's cleanupPeriodDays)."""
    seen, out = set(), []
    folders = [p.path for p in profiles]
    if (Path(home) / ".claude").is_dir():
        folders.append(Path(home) / ".claude")
    for folder in folders:
        real = os.path.realpath(str(folder / "settings.json"))
        if real not in seen:
            seen.add(real)
            out.append(Path(real))
    return out


def claude_settings_lock(home):
    """Held while a helper reads, changes and writes Claude's settings
    (with): a hook turned on while the cleanup writes cleanupPeriodDays
    mustn't lose either change."""
    return own_lock(cache_dir(Path(home)), "claude-settings")


def file_stamp(path, folder=None):
    """What tells that a file changed since, taken before it's read; None: it isn't there. (folder: as write_atomic's.)"""
    try:
        st = os.stat(path, dir_fd=folder, follow_symlinks=folder is None)
        return st.st_dev, st.st_ino, st.st_size, st.st_mtime_ns
    except OSError:
        return None


def settings_json(data):
    """data as the bytes of a settings file of Claude's, letters as they are.
    One with half an emoji in it (Claude cuts texts so, and writes the half
    as JSON's escape), which UTF-8 can't hold: every letter as an escape."""
    try:
        return (json.dumps(data, indent=2, ensure_ascii=False) + "\n").encode("utf-8")
    except UnicodeEncodeError:
        return (json.dumps(data, indent=2) + "\n").encode("ascii")


def write_claude_settings(path, data, was=False):
    """Write one of Claude's settings.json in one go (the real file, not a
    link to it: what it points to stays one), keeping its mode; its folder
    made if it isn't there. Under claude_settings_lock, read to written. was:
    its file_stamp from before it was read: changed since (Claude wrote it),
    it stays as it is (False)."""
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    return write_atomic(path, settings_json(data), was=was)


# A file system without hard links (exFAT, some network and container volumes) refuses one with one of these.
NO_LINKS = (errno.EPERM, errno.EOPNOTSUPP, errno.ENOTSUP, errno.ENOSYS, errno.EMLINK)


def write_atomic(path, data, mode=None, times=None, new=False, was=False, folder=None):
    """Write data (bytes) as path in one go, safely in a folder whose content
    isn't yours alone (a project, a repository: it can ship links): through
    a new file beside it (a random name, made by this call, never one a link
    was put at), renamed over path (new: linked as path, which mustn't be
    there: FileExistsError). mode: its permission bits (None: path's own,
    else 0o666 less the umask), given once it's written: till then only you
    can read it; times: its (atime_ns, mtime_ns). was: path's file_stamp from
    before it was read: changed since, it stays as it is (False). folder: an
    open one (real_folder), path the file's name in it."""
    path = str(path)
    at, name = os.path.split(path)
    if mode is None:
        try:
            st = os.stat(path, dir_fd=folder, follow_symlinks=folder is None)
            mode = None if stat.S_ISLNK(st.st_mode) else st.st_mode & 0o7777
        except OSError:
            pass
    if mode is None:
        mask = os.umask(0o077)
        os.umask(mask)
        mode = 0o666 & ~mask
    tmp = os.path.join(at, ".%s.%s.tmp" % (name, os.urandom(6).hex()))
    fd = os.open(tmp, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW | os.O_CLOEXEC, 0o600, dir_fd=folder)
    try:
        with os.fdopen(fd, "wb") as f:
            f.write(data)
            f.flush()  # (before the times: a write at close would change them)
            os.fchmod(f.fileno(), mode)
            if times is not None:
                os.utime(f.fileno(), ns=times)
        if was is not False and file_stamp(path, folder) != was:
            os.unlink(tmp, dir_fd=folder)
            return False
        if new:
            try:
                os.link(tmp, path, src_dir_fd=folder, dst_dir_fd=folder)
                os.unlink(tmp, dir_fd=folder)
            except OSError as exc:
                if exc.errno not in NO_LINKS:
                    raise
                os.close(os.open(path, os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o600, dir_fd=folder))  # (its name, taken for it)
                os.replace(tmp, path, src_dir_fd=folder, dst_dir_fd=folder)
        else:
            os.replace(tmp, path, src_dir_fd=folder, dst_dir_fd=folder)
    except BaseException:
        try:
            os.unlink(tmp, dir_fd=folder)
        except OSError:
            pass
        raise
    return True


def to_ms(value):
    """Epoch seconds, epoch milliseconds or an ISO-8601 string -> epoch ms."""
    if isinstance(value, bool) or value is None:
        return None
    if isinstance(value, (int, float)):
        return int(value if value > 1e12 else value * 1000) if math.isfinite(value) else None
    if isinstance(value, str):
        try:
            return int(datetime.fromisoformat(value.replace("Z", "+00:00")).timestamp() * 1000)
        except ValueError:
            return None
    return None


def local_day(timestamp):
    """ISO timestamp from a transcript -> local YYYY-MM-DD, or None."""
    ms = to_ms(timestamp)
    if ms is None:
        return None
    try:
        return datetime.fromtimestamp(ms / 1000).date().isoformat()
    except (OverflowError, OSError, ValueError):  # a date out of range
        return None


def short_path(path, home):
    if not path:
        return ""
    p, h = str(path), str(home)
    if p == h:
        return "~"
    if p.startswith(h + "/"):
        p = "~/" + p[len(h) + 1 :]
    parts = p.split("/")
    if len(parts) > 4:
        p = "…/" + "/".join(parts[-2:])
    return p


def strip_prefix(text, prefix):  # str.removeprefix needs Python 3.9; remote hosts may be older
    return text[len(prefix):] if text.startswith(prefix) else text


def number(value):
    return value if isinstance(value, (int, float)) and not isinstance(value, bool) \
        and (isinstance(value, int) or math.isfinite(value)) else None   # (an int is finite: isfinite raises on a huge one)


# ---------------------------------------------------------------- profiles


class Profile:
    """One Claude Code config dir (what CLAUDE_CONFIG_DIR points at)."""

    def __init__(self, path, home, aliases=()):
        self.path = path
        self.dirname = path.name
        try:
            self.real = path.resolve()
        except (OSError, RuntimeError):
            self.real = path
        # Rows and caches are keyed by the real folder: a link like ~/.claude
        # can be switched to another profile at any time.
        self.key = self.real.name
        # Other names of the same dir (e.g. ~/.claude linked to ~/.claude-NAME):
        # status-line snapshots are filed under whichever name a session used.
        # A snapshot filed under a link's name only counts if it's newer than
        # the link itself: before the link was last switched, that name meant
        # another profile.
        names = [path, *(a if isinstance(a, Path) else home / a for a in aliases), self.real]
        self.snapshot_sources = {}
        for p in names:
            try:
                since = p.lstat().st_mtime if p.is_symlink() else 0.0
            except OSError:
                since = 0.0
            self.snapshot_sources[p.name] = max(since, self.snapshot_sources.get(p.name, 0.0))
        self.snapshot_dirs = list(self.snapshot_sources)
        is_default = path == home / ".claude"
        name = (read_text(path / ".profile-name") or "").strip()
        self.custom_name = bool(name)
        if not name:
            # (~/.claude: "main", not "default", which marks the default account)
            name = "main" if is_default else strip_prefix(path.name, ".claude-").lstrip(".") or path.name
        self.label = name
        # Claude Code keeps account info in $CLAUDE_CONFIG_DIR/.claude.json, or
        # ~/.claude.json when running with the default config dir (read once
        # per change of the file: kept_json; nothing here changes it)
        data = kept_json(path / ".claude.json")
        if is_default and not (isinstance(data, dict) and data.get("oauthAccount")):
            data = kept_json(home / ".claude.json")
        data = data if isinstance(data, dict) else {}
        account = data.get("oauthAccount") if isinstance(data.get("oauthAccount"), dict) else {}
        self.account_id = account.get("accountUuid")
        self.api_key = bool(data.get("primaryApiKey"))   # (a Console login's: whether there's one, never the key)
        # and its own cache of the plan usage (what /usage fetches; for the
        # VS Code panel's chats refresh_usage has it fetched): for an account
        # whose status line hasn't run lately
        cache = data.get("cachedUsageUtilization")
        self.usage_cache = cache if isinstance(cache, dict) and cache.get("accountUuid") in (None, self.account_id) else None
        # and the folders Claude ran in (its "projects"), which it keeps when
        # it deletes their chats (cleanupPeriodDays): plan_folders
        projects = data.get("projects")
        self.project_folders = [f for f in projects if isinstance(f, str) and f.startswith("/")] \
            if isinstance(projects, dict) else []
        self.display_name = clean_text(account.get("displayName"), 40) or None
        org_type = account.get("organizationType") or ""
        self.plan = PLAN_NAMES.get(org_type) or (
            strip_prefix(org_type, "claude_").replace("_", " ").title() if org_type else None
        )
        self.plan_detail = plan_detail(self.plan, account)
        self.is_default = is_default


TIER_TIMES = re.compile(r"(?:^|_)(\d{1,3})x(?:$|_)")  # Max's "…_max_20x": 20 times Pro's usage


def plan_detail(plan, account):
    """The plan with its tier, as its limits differ by it: "Max 20×" (the
    rate-limit tier), "Team · standard seat" (the seat); else the plan."""
    if not plan:
        return None
    if plan == "Max":
        for field in ("organizationRateLimitTier", "userRateLimitTier"):
            m = TIER_TIMES.search(str(account.get(field) or ""))
            if m:
                return "Max %s×" % m.group(1)
    seat = str(account.get("seatTier") or "")
    for kind in ("premium", "standard"):
        if kind in seat:
            return "%s · %s seat" % (plan, kind)
    return plan


def is_profile_dir(path):
    """A Claude config folder: one Claude has run in, or a new one (made by
    accounts.py or another profile tool: .profile-name; Claude's .claude.json once
    you've started to log in)."""
    return is_dir(path) and (is_dir(path / "sessions") or is_dir(path / "projects")
                             or os.path.isfile(str(path / ".profile-name")) or os.path.isfile(str(path / ".claude.json")))


def discover_profiles(home, extra_dirs=()):
    """The profiles in home and extra_dirs, once a status check (once_a_check: its parts each ask), in a list of
    its own each time."""
    key = ("profiles", str(home), tuple(str(e) for e in extra_dirs))
    return list(once_a_check(key, lambda: find_profiles(home, extra_dirs)))


def find_profiles(home, extra_dirs=()):
    candidates = [home / ".claude", *sorted(home.glob(".claude-*"))]
    found = []
    for d in candidates:
        if is_profile_dir(d):
            found.append(d)
    for e in extra_dirs:
        d = Path(e).expanduser()
        if is_dir(d):
            found.append(d)
    if not found and is_dir(home / ".claude"):  # (signed in for the first time, no chat yet)
        data = kept_json(home / ".claude.json")
        if isinstance(data, dict) and data.get("oauthAccount"):
            found.append(home / ".claude")
    by_real = {}
    for d in found:
        by_real.setdefault(d.resolve(), []).append(d)
    # A folder found as itself and through a link (~/.claude) is named after
    # itself: the link can be switched to another profile at any time
    profiles = [Profile(dirs[0], home, dirs[1:])
                for dirs in (sorted(ds, key=lambda d: d.is_symlink()) for ds in by_real.values())]
    keys = set()
    for p in profiles:  # two folders of the same name (e.g. --config-dir /data/.claude): told apart
        if p.key in keys:
            p.key = f"{p.key}-{short_id(str(p.real))[:6]}"
        keys.add(p.key)
    # A lone ~/.claude isn't the "main" one of anything: name it the way Claude
    # knows you (the account's display name), unless .profile-name says otherwise.
    if len(profiles) == 1 and profiles[0].is_default and not profiles[0].custom_name:
        profiles[0].label = profiles[0].display_name or "Claude"
    return profiles


def matches_profile(profile, name):
    """Is name (a folder name like .claude-NAME, or a path) this profile?
    None or "" (no profile named) is none."""
    if not isinstance(name, str) or not name:
        return False
    if name in (profile.dirname, profile.key, *profile.snapshot_dirs):
        return True
    try:
        return Path(name).expanduser().resolve() == profile.real
    except (OSError, RuntimeError):
        return False


def is_dir(path):
    """Path.is_dir, also on Python 3.7-3.11 (an SSH host's), where a folder
    you may not read raises instead of saying no."""
    try:
        return path.is_dir()
    except OSError:
        return False


def logged_out_notes(cache_root):
    """Real folders of the profiles accounts.py logged out of: {path: ms}."""
    data = own_json(cache_root / "accounts.json")
    notes = data.get("loggedOut") if isinstance(data, dict) else None
    return notes if isinstance(notes, dict) else {}


def needs_login(profile, logged_out=()):
    """Isn't this profile logged in to a Claude account? Claude's logout
    takes oauthAccount out of its .claude.json. Without it, a profile may
    still use an API key (which the widget can't see), so only a new one
    (.profile-name, no chats yet) or one logged out here counts."""
    if profile.account_id is not None:
        return False
    return profile.custom_name or not is_dir(profile.path / "projects") or str(profile.real) in logged_out


# What has Claude Code run without a login: a key or token, or another provider's switch
NO_LOGIN_ENV = ("ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN", "CLAUDE_CODE_OAUTH_TOKEN",
                "CLAUDE_CODE_USE_BEDROCK", "CLAUDE_CODE_USE_VERTEX", "CLAUDE_CODE_USE_FOUNDRY")


def env_without_login(env):
    """Whether this environment (a dict) has Claude Code run without a login."""
    return any(str(env.get(k) or "").strip().lower() not in ("", "0", "false") for k in NO_LOGIN_ENV)


def starts_without_login(profile, logged_out=()):
    """For a profile that needs_login: whether its chats start all the same, on
    an API key, an apiKeyHelper, Bedrock or Vertex: its settings, its account
    file or this environment have one, or chats ran there and it wasn't logged
    out here (a key can also be where nothing here looks)."""
    kept = profile_settings(profile.path)
    return (profile.api_key or bool(kept and kept[5]) or env_without_login(os.environ)
            or (is_dir(profile.path / "projects") and str(profile.real) not in logged_out))


def group_profiles(profiles):
    """Profiles logged into the same account share plan limits -> one group."""
    groups = {}
    for p in profiles:
        groups.setdefault(p.account_id or f"dir:{p.path}", []).append(p)
    return list(groups.items())


# ---------------------------------------------------------------- sessions


def proc_stat(pid):
    """(state, start time) from /proc/<pid>/stat: fields 3 and 22 (starttime,
    as Claude stores in procStart), or None."""
    try:
        with open(f"/proc/{pid}/stat", encoding="utf-8", errors="replace") as f:
            stat = f.read()
    except OSError:
        return None
    fields = stat[stat.rfind(")") + 2 :].split()  # comm may contain spaces
    return (fields[0], fields[19]) if len(fields) > 19 else None


def proc_start_time(pid):
    """Field 22 (starttime) of /proc/<pid>/stat, as Claude stores in procStart."""
    found = proc_stat(pid)
    return found[1] if found else None


def is_alive(entry):
    """Is the session's process running? Not once it exited, also while its
    parent hasn't reaped it yet (a zombie: a chat just stopped is gone, not
    held by it), nor another process with its pid."""
    pid = entry.get("pid")
    if not isinstance(pid, int) or isinstance(pid, bool) or pid <= 0:
        return False
    found = proc_stat(pid)
    if found is None or found[0] in ("Z", "X"):
        return False
    expected = entry.get("procStart")
    return expected is None or str(expected) == found[1]  # guards against PID reuse


def no_proc():
    """Whether this system has no /proc (macOS), by which is_alive tells."""
    return os.name == "posix" and not os.path.exists("/proc/self/stat")


def may_run(entry):
    """is_alive, or, where nothing says so (no_proc), whether some process has
    the session's number: for what deletes, moves or starts a chat, which
    counts one that may be open as open."""
    return is_alive(entry) or no_proc() and pid_alive(entry.get("pid"))


def is_recurring(job):
    """Routines, self-waking jobs and /loop jobs finish a run without being done
    (Claude Code 2.1.300: GY + Vat)."""
    in_flight = job.get("inFlight") if isinstance(job.get("inFlight"), dict) else {}
    looped = any(isinstance(job.get(k), str) and job[k].strip().lower().startswith("/loop")
                 for k in ("intent", "initialPrompt"))
    return (job.get("routine") is not None or job.get("selfWake") is True
            or "session_cron" in (in_flight.get("kinds") or []) or looped)


def job_finished(job):
    return job.get("state") in FINISHED_JOB_STATES and job.get("tempo") != "active"


def note_unknown(ctx, record, job=False):
    """Note what a session entry (or a job's state.json) holds that Claude Code
    didn't write before (KNOWN_VALUES), for unknown_values_text."""
    unknown = getattr(ctx, "unknown", None)
    if unknown is None or not isinstance(record, dict):
        return
    if job:
        fields, version = [("job state", "state"), ("job tempo", "tempo")], record.get("cliVersion")
    else:
        fields, version = [("chat kind", "kind"), ("chat status", "status")], record.get("version")
    for what, key in fields:
        value = record.get(key)
        if value is not None and value not in KNOWN_VALUES[what]:
            unknown.setdefault((what, clean_text(str(value), 40)), version if isinstance(version, str) else "")


def unknown_values_text(unknown):
    """One line for the popup about the new values, or None."""
    if not unknown:
        return None
    versions = sorted({v for v in unknown.values() if v}, key=version_key)
    found = ", ".join(f'{what} "{value}"' for what, value in sorted(unknown))
    return (f"{'Claude Code ' + versions[-1] if versions else 'Claude Code'} writes something Talpy Den "
            f"doesn't know yet ({found}): some chats may show the wrong state until Talpy Den is updated.")


def session_state(entry, job=None):
    """Map a session (and its background-job record) to waiting/working/idle/done.

    Mirrors Claude Code 2.1: the `claude agents` rules for background jobs and
    the terminal status (OSC 7501) rules for interactive sessions.
    """
    status = entry.get("status")
    waiting = status == "waiting" and entry.get("waitingFor") != "dialog open"
    if status == "busy":
        return "working"
    if job is None:
        if status == "shell":  # turn over, but a background shell still runs
            return "working"
        return "waiting" if waiting else "idle"
    # Background job. The live status above wins over the job record, whose
    # state can lag behind (e.g. still "blocked" after you answered); a job
    # needs you only when its tempo says so or the session itself waits.
    if job_finished(job) and not (job.get("state") == "done" and is_recurring(job)):
        return "done"
    if job.get("needs") == NOT_STARTED and job.get("tempo") == "blocked":
        return "idle"  # dispatched without a prompt: nothing for Claude to do yet
    if job.get("tempo") == "blocked" or waiting:
        return "waiting"
    # Its turn is over: the session is idle and its job's tempo went idle as the turn ended. Claude
    # writes the tempo at every turn's end, but the outcome (state) only for a turn that ended by
    # itself, and not always "done": a turn you stopped keeps "working" (stopped while it thought,
    # nothing is written at all), and so does one whose summary says it goes on. A background task
    # that just ended leaves the session idle for 15–100 ms before its notification wakes it, still
    # counted in inFlight then; a recurring job between runs stays as it was.
    in_flight = job.get("inFlight") if isinstance(job.get("inFlight"), dict) else {}
    if status == "idle" and job.get("tempo") == "idle" and not (in_flight.get("tasks") or 0) \
            and not is_recurring(job):
        return "idle"
    return "working"


def turn_over(entry, job=None, ended=False):
    """Is a live session's own turn over, though it counts as at work
    (session_state "working") on what it runs in the background alone:
    shells, subagents, monitors, a recurring job's next runs? Claude takes a
    message in at its prompt then, as in a terminal, and they go on: a
    message queued for when the turn ends goes (pane.py turn_runs; the
    row's "turnOver"). ended: the newest entry of its transcript's main
    thread ends Claude's turn (turn_ended).

    Claude Code (2.1.330, its MY()) writes "busy" while a turn runs and also
    while a background subagent works after it (isLoading || delegatedActive),
    and "shell" when it's otherwise idle but a background shell runs. So a
    shell, or an idle session (a background job with tasks in flight, a
    recurring one between runs), says so itself; one just woken (its job's
    tempo active) only once its transcript says its turn ended too, as
    "busy" does. Not one that asks you something."""
    if session_state(entry, job) != "working":
        return False
    status = entry.get("status")
    if status == "shell":
        return True
    if status == "idle":
        return bool(ended) or not (isinstance(job, dict) and job.get("tempo") == "active")
    return status == "busy" and bool(ended)


def limit_ended(entry, job, peek):
    """Did a usage limit end the newest turn (peek: chat_peek) of a live
    session that counts as at work only on what it runs in the background
    (turn_over: a server it started, say)? Its chat is stopped then, as one
    that runs nothing is, until the limit resets. Not one that's "busy": a
    message you just sent it may not be in its transcript yet."""
    return ((peek or {}).get("stopped") or {}).get("kind") == "limit" and entry.get("status") != "busy" \
        and turn_over(entry, job, peek.get("turnEnded"))


def turn_ended(e):
    """Does this transcript entry, the newest of the main thread (user or
    assistant), end Claude's turn: a finished reply that calls no tool
    (stop_reason end_turn or stop_sequence), an API error or Claude Code's
    stand-in reply, or Claude's note that you interrupted it? (turns.py
    TurnSoFar.over's rule.) Also the output of a local command run after it
    (/compact, /model: <local-command-stdout>), which starts no turn. A reply
    that calls a tool or is still streaming, a tool's result, a prompt, a
    task's notification or the summary Claude compacts to mid-turn goes on
    with one."""
    if not isinstance(e, dict):
        return False
    msg = e.get("message") if isinstance(e.get("message"), dict) else {}
    if e.get("type") == "user":
        return interrupted_note(e) or (not e.get("isMeta") and not e.get("isCompactSummary")
                                       and message_text(msg).lstrip().startswith("<local-command-stdout>"))
    if e.get("type") != "assistant":
        return False
    if e.get("isApiErrorMessage") is True or msg.get("model") == "<synthetic>":
        return True
    content = msg.get("content")
    return msg.get("stop_reason") in ("end_turn", "stop_sequence") and not (
        isinstance(content, list) and any(isinstance(c, dict) and c.get("type") == "tool_use" for c in content))


def last_writer(path):
    """The entrypoint of a transcript's newest entry of its main thread, which Claude Code writes in each ("cli",
    "claude-vscode", …), or "": what last went on with the chat (a chat last open in VS Code's Claude panel says
    claude-vscode, and the panel can't open it again while it goes on in the background)."""
    try:
        size = path.stat().st_size
    except (OSError, AttributeError):
        return ""
    newest = next((e for e in tail_entries(path, size, PEEK_TAIL_BYTES)
                   if e["type"] in ("user", "assistant") and not e.get("isSidechain")), None)
    writer = newest.get("entrypoint") if newest else None
    return writer if isinstance(writer, str) else ""


JOB_RECORD_WAIT_S = 2.0
# (the copy Claude makes of a chat open in VS Code's Claude panel: Talpy Chat must follow it, or your next message
# copies the chat again; found at once as a rule)
PANEL_COPY_WAIT_S = 10.0


def job_chat(profile, job, wait=JOB_RECORD_WAIT_S):
    """The chat id of a background job claude --bg started (its record,
    jobs/<job>/state.json, names it; claude writes it before it answers, so
    a moment's wait at the most)."""
    if not valid_id(job or ""):
        return None
    deadline = time.time() + wait
    while True:
        record = read_json(profile.path / "jobs" / job / "state.json")
        chat = record.get("sessionId") if isinstance(record, dict) else None
        if isinstance(chat, str) and valid_id(chat) and chat.startswith(job):
            return chat
        if time.time() >= deadline:
            return None
        time.sleep(0.1)


def transcript_turn_ended(path):
    """turn_ended of the newest entry of a transcript's main thread (read
    from its end, more of it while there's none); False without one."""
    try:
        size = path.stat().st_size
    except (OSError, AttributeError):
        return False
    nbytes = PEEK_TAIL_BYTES
    while True:
        newest = next((e for e in tail_entries(path, size, nbytes)
                       if e["type"] in ("user", "assistant") and not e.get("isSidechain")), None)
        if newest is not None or nbytes >= size or nbytes >= PEEK_TAIL_MAX:
            return turn_ended(newest)
        nbytes *= 4


def runs_in_background(entry, job=None, ended=False):
    """Does a live session run something in the background that ending it
    would end: a shell (status "shell"; a shell its job's fan lists), its
    job's shells, subagents or monitors in flight (inFlight.tasks), or a
    recurring job's next runs? Also "busy" once its turn ended (ended: its
    transcript says so, turn_ended): a delegated task works then (Claude
    Code's MY()), a remote agent too, which its inFlight leaves out (2.1.330:
    sK's m() filters remote_agent, dream and post_turn_memory). (A message
    never stops such a session to go on with it: pane.py send_now.)"""
    if entry.get("status") == "shell" or (entry.get("status") == "busy" and ended):
        return True
    if not isinstance(job, dict):
        return False
    in_flight = job.get("inFlight") if isinstance(job.get("inFlight"), dict) else {}
    fan = job.get("fan") if isinstance(job.get("fan"), list) else []
    return bool(in_flight.get("tasks") or 0) or is_recurring(job) or any(
        isinstance(f, dict) and f.get("kind") == "shell" and not f.get("doneAt") for f in fan)


def live_job(profiles, entry):
    """A live session's job record (read_job, from the first of profiles
    with the newest), with the state fields some sessions write into their
    own entry laid over it; None for a session with neither."""
    job_id = entry.get("jobId") if valid_id(entry.get("jobId")) else None
    job = read_job(profiles, job_id) if job_id else None
    own = {k: entry[k] for k in ("state", "tempo", "needs", "detail") if k in entry}
    if own:
        job = {**(job or {}), **own}
    return job


def parked_job_state(job, present, now_ms, keep_done_ms=0, cut_off=lambda: False):
    """(state, reason) of a job record whose session process is gone, or None to hide it.

    Mirrors `claude agents --all`: the daemon retires idle workers, including
    jobs blocked on you, so a job can need input with no process running.
    Finished jobs (and jobs whose process died) stay listed for keep_done_ms.
    cut_off(): whether the chat's last turn hasn't ended, asked only of one
    whose process was killed (its job says the same of one at rest).
    """
    if job.get("needs") == NOT_STARTED:
        return None
    updated = to_ms(job.get("updatedAt"))
    recent_end = bool(keep_done_ms) and updated is not None and now_ms - updated <= keep_done_ms
    if job_finished(job):
        if not (job.get("state") == "done" and is_recurring(job)):
            return ("done", "" if job.get("state") == "done" else job["state"]) if recent_end else None
        # A recurring job between two runs isn't done (`claude agents` too)
        return ("waiting" if job.get("tempo") == "blocked" else "working"), ""
    created = to_ms(job.get("createdAt"))
    comes = updated is not None and now_ms - updated < STARTING_JOB_MS  # (its process may be on its way)
    if comes and job.get("state") == "starting":  # (started again, after it failed say)
        return "working", ""
    if job.get("state") in KILLED_JOB_STATES:
        if not comes and not recent_end:
            return None
        cut = cut_off()
        if cut and comes:
            return "working", ""
        return ("done", "failed" if cut else "") if recent_end else None
    if not present and not (created is not None and now_ms - created < RECENT_JOB_MS):
        exec_job = job.get("template") == "exec" and not job.get("respawnFlags")
        # (state "blocked" stays after you answer: with tempo "active" again,
        # the job went on working and its process died mid-task)
        if job.get("state") == "blocked" and job.get("tempo") != "active" and not exec_job:
            return "waiting", ""
        # its turn ended (tempo idle: stopped, or a summary that says it goes on) and the service let
        # its process go: settled, not died mid-task (a worker that dies mid-turn keeps tempo "active")
        if job.get("tempo") == "idle" and not exec_job:
            return ("done", "") if recent_end else None
        return ("done", "failed") if recent_end else None  # its process died mid-task
    return ("waiting" if job.get("tempo") == "blocked" else "working"), ""


def clean_text(value, limit=200):
    return " ".join(value.split())[:limit] if isinstance(value, str) else ""


# Characters that break a line, or reorder, hide or blank out text (core/src/shared/model.ts UNSEEN_CHARS), and bytes
# that aren't UTF-8
UNSEEN_CHARS = re.compile("[\x00-\x1f\x7f-\x9f\xad\u034f\u061c\u115f\u1160\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2069"
                          "\u3164\ufeff\uffa0\U000e0000-\U000e007f\udc80-\udcff]")
SHOWN_CONTROLS = {"\n": "\\n", "\r": "\\r", "\t": "\\t"}


def show_controls(text):
    """Text that isn't Talpy Den's own, its UNSEEN_CHARS written as escapes (as showControls in model.ts does)."""
    def shown(m):
        code = ord(m.group())
        if 0xdc80 <= code <= 0xdcff:
            code -= 0xdc00  # (os.fsdecode's, for a byte)
        return SHOWN_CONTROLS.get(m.group()) or ("\\x%02x" % code if code < 0x100 else "\\u%04x" % code if code < 0x10000 else "\\u{%x}" % code)
    return UNSEEN_CHARS.sub(shown, text)


def mtime(path):
    try:
        return path.stat().st_mtime
    except OSError:
        return None


NOT_IN_ID = re.compile(r"[/*?\[\0]")


def valid_id(value):
    # (nor a word that is a flag, "--screenshot": ids go on as words of jump.py's and remote.py's command lines; nor a
    # pattern: they go into globs too, where a host's "*" was any chat of this computer)
    return isinstance(value, str) and value != "" and value not in (".", "..") and not value.startswith("-") \
        and not NOT_IN_ID.search(value)


def valid_folder(value):
    """Is it an account's folder as a list names it (Profile.key: a folder's name, no path)? One that is a flag isn't taken,
    as with ids."""
    return isinstance(value, str) and value not in ("", ".", "..") and not value.startswith("-") \
        and "/" not in value and "\0" not in value


# The Claude folder a status-line snapshot is of (statusline-snippet.sh
# writes it into each one): snapshots are filed under the folder's name, which
# two folders can share (~/.claude and /data/.claude).
SNAPSHOT_FOLDER = "talpyDenConfigDir"


def snapshot_of(snap, reals):
    """Is a status-line snapshot one of these (real) Claude folders'? One of a
    folder of the same name isn't; one an older snippet wrote names no folder
    and counts, as it always did."""
    folder = snap.get(SNAPSHOT_FOLDER) if isinstance(snap, dict) else None
    if not isinstance(folder, str) or not folder.startswith("/"):
        return True
    return os.path.realpath(folder) in {str(r) for r in reals}


def snapshot_paths(snapshot_root, profile, ids):
    """(mtime, path) of this profile's status-line snapshots of these session
    ids, newest first, leaving out ones filed under a link's name before the
    link was last switched, and those of another folder of the same name."""
    found = []
    for name, since in profile.snapshot_sources.items():
        for sid in ids:
            if not valid_id(sid):
                continue
            path = snapshot_root / name / f"{sid}.json"
            t = mtime(path)
            if t is not None and t >= since and snapshot_of(own_json(path), [profile.real]):
                found.append((t, path))
    found.sort(reverse=True)
    return found


# ---------------------------------------------------------------- context left

# The context window of each model Claude Code knows (its own table, 2.1.318; the 5.6 models: Anthropic's list
# of models), by the name a transcript gives it ("claude-opus-5-5"; a date, a provider's prefix or "[1m]"
# around it: model_key)
CONTEXT_1M = 1000000
CONTEXT_WINDOWS = dict(
    {m: CONTEXT_1M for m in ("claude-opus-4-7", "claude-opus-4-8", "claude-opus-5", "claude-opus-5-5", "claude-opus-5-6",
                             "claude-sonnet-5", "claude-sonnet-5-5", "claude-sonnet-5-6", "claude-haiku-5-5",
                             "claude-fable-5", "claude-fable-5-1", "claude-fable-5-2")},
    # (200k, or 1M where it's chosen: "sonnet[1m]")
    **{m: 200000 for m in ("claude-opus-4", "claude-opus-4-1", "claude-opus-4-5", "claude-opus-4-6", "claude-sonnet-4",
                           "claude-sonnet-4-5", "claude-sonnet-4-6", "claude-haiku-4-5")})
# Claude Code compacts a chat on its own (auto-compact) at its window less the room it keeps for
# Claude's reply (the model's most output, at most 20k: every model above has more) and 13k more,
# and says it's close from 20k before that (2.1.318)
COMPACT_ROOM = 20000 + 13000
COMPACT_CLOSE = 20000
USAGE_READ = ("input_tokens", "cache_creation_input_tokens", "cache_read_input_tokens")
# The auto-compact window you can set (Claude Code 2.1.318): CLAUDE_CODE_AUTO_COMPACT_WINDOW
# ("200k", "1M", 200000) first, else autoCompactWindow in settings (modelSettings' for the model
# first; "auto": the model's own), from 100k to 1M; Claude compacts by it where it's below the
# model's window
COMPACT_WINDOW_ENV = "CLAUDE_CODE_AUTO_COMPACT_WINDOW"
COMPACT_WINDOW_MIN, COMPACT_WINDOW_MAX = 100000, 1000000
AUTO_COMPACT_1M = 400000   # where Claude Code 2.1.334 and later compacts a 1M-token model by itself ("auto")


def model_key(model):
    """The name Claude Code's table gives a model ("claude-opus-4-1") from the
    one a transcript or a provider gives it ("claude-opus-4-1-20250805",
    "us.anthropic.claude-sonnet-4-5-20250929-v1:0", "claude-sonnet-4-6[1m]"):
    family, version and minor version, no date; None for no Claude model."""
    i = model.find("claude-") if isinstance(model, str) else -1
    if i < 0:
        return None
    words = model[i:].split("[")[0].replace("@", "-").split("-")[:4]
    if len(words) < 3 or not words[2].isdigit():
        return None
    minor = words[3] if len(words) > 3 and words[3].isdigit() and len(words[3]) <= 2 else None
    return "-".join(words[:3]) + ("-" + minor if minor else "")


def context_window(model, used=0, told=None):
    """The context window of a chat on this model (tokens), None when it isn't
    known. told(): the window its status line gives (snapshot_window's), else
    Claude Code's table; 1M where that's chosen ([1m]) or the chat is past its
    model's own window already."""
    said = told() if told is not None else None
    if isinstance(said, int) and said > 0:
        return said
    window = CONTEXT_WINDOWS.get(model_key(model))
    if window is not None and window < CONTEXT_1M and ("[1m]" in model.lower() or used > window):
        return CONTEXT_1M
    return window


def context_left(usage, model, told=None, compact=None):
    """How full a chat's context is, from the token counts of Claude's last
    message (usage: all it read, cached or not, which its next one starts
    from): {"used", "window", "compactAt": where Claude compacts the chat,
    "left": % of it till then, "near": Claude Code says it's close}, or None
    when it can't be known (no counts, a model not known: context_window).
    compact: the auto-compact window you set (compact_window), when it's
    below the model's window."""
    if not isinstance(usage, dict):
        return None
    used = sum(n for n in (usage.get(k) for k in USAGE_READ) if isinstance(n, int) and not isinstance(n, bool) and n > 0)
    window = context_window(model, used, told) if used else None
    if window is not None and isinstance(compact, int) and 0 < compact < window:
        window = compact
    if window is None or window <= COMPACT_ROOM:
        return None
    at = window - COMPACT_ROOM
    return {"used": used, "window": window, "compactAt": at, "left": max(0, int((at - used) * 100 / at + 0.5)),
            "near": used >= at - COMPACT_CLOSE}


def compact_tokens(value):
    """An auto-compact window as Claude Code reads it ("200k", "1M", 200000;
    a bare 100 to 1000 in the env is thousands), kept from 100k to 1M; None
    for none or one it ignores."""
    if isinstance(value, bool):
        return None
    if isinstance(value, (int, float)):
        tokens = float(value)
    elif isinstance(value, str) and value.strip():
        text = value.strip()
        unit = {"m": 1e6, "k": 1e3}.get(text[-1].lower())
        try:
            tokens = float(text[:-1]) * unit if unit else float(text)
        except ValueError:
            return None
        if unit is None and 100 <= tokens <= 1000:
            tokens *= 1000
    else:
        return None
    if tokens != tokens or tokens < 1:  # (NaN)
        return None
    return int(round(min(COMPACT_WINDOW_MAX, max(COMPACT_WINDOW_MIN, tokens))))


# settings.json path -> ((mtime_ns, size), its env value, its setting, its modelSettings, whether it names the
# permission hook, its effort settings, whether it has Claude Code run without a login)
_COMPACT_SETTINGS = {}


def profile_settings(profile_path):
    """What the status reads of an account's settings.json, once a run per
    file and change: (CLAUDE_CODE_AUTO_COMPACT_WINDOW in its env,
    autoCompactWindow, modelSettings, whether its PermissionRequest hooks
    name Talpy Den's permission hook, its effort: account_effort's, whether it
    has an API key, its helper or another provider: env_without_login), or None
    (no settings)."""
    path = os.path.join(str(profile_path), "settings.json")
    try:
        st = os.stat(path)
    except OSError:
        return None
    stamp = (st.st_mtime_ns, st.st_size)
    kept = _COMPACT_SETTINGS.get(path)
    if kept is None or kept[0] != stamp:
        data = read_json(Path(path))
        data = data if isinstance(data, dict) else {}
        env = data.get("env") if isinstance(data.get("env"), dict) else {}
        models = data.get("modelSettings") if isinstance(data.get("modelSettings"), dict) else {}
        hooks = data.get("hooks") if isinstance(data.get("hooks"), dict) else {}
        relay = PERMISSION_HOOK_FILE in json.dumps(hooks.get("PermissionRequest") or [])
        no_login = bool(data.get("apiKeyHelper")) or env_without_login(env)
        kept = _COMPACT_SETTINGS[path] = (stamp, env.get(COMPACT_WINDOW_ENV), data.get("autoCompactWindow"), models, relay,
                                          (env.get("CLAUDE_CODE_EFFORT_LEVEL"), data.get("effortLevel")), no_login)
    return kept[1:]


def account_effort(profile_path, model):
    """The reasoning effort a chat on this model gets from the account's
    settings (its env's CLAUDE_CODE_EFFORT_LEVEL, the model's in
    modelSettings, else effortLevel), or None: Claude's own."""
    kept = profile_settings(profile_path)
    if kept is None:
        return None
    env_value, everywhere = kept[4]
    key = model_key(model)
    own = next((v.get("effortLevel") for k, v in kept[2].items()
                if isinstance(v, dict) and model_key(k if k.startswith("claude-") else "claude-" + k) == key), None) if key else None
    return next((e for e in (env_value, own, everywhere) if e in EFFORT_LEVELS), None)


def relay_in_settings(profile_path):
    """Whether the account's settings have Talpy Den's permission hook (on
    for every chat: "Answer permission prompts from Talpy Den")."""
    kept = profile_settings(profile_path)
    return bool(kept and kept[3])


def compact_window(profile_path, model):
    """The auto-compact window you set for a chat on this model in the
    account's settings (its env's CLAUDE_CODE_AUTO_COMPACT_WINDOW, else
    autoCompactWindow: the model's in modelSettings first), or None (Claude's
    own: the model's window). Read once a run per file and change."""
    kept = profile_settings(profile_path)
    if kept is None:
        return None
    env_value, setting, models = kept[:3]
    tokens = compact_tokens(env_value)
    if tokens is not None:
        return tokens
    key = model_key(model)
    own = next((v.get("autoCompactWindow") for k, v in models.items()
                if isinstance(v, dict) and "autoCompactWindow" in v and model_key(k if k.startswith("claude-") else "claude-" + k) == key),
               None) if key else None
    value = own if own is not None else setting
    return None if value == "auto" else compact_tokens(value) if not isinstance(value, str) else None


def counted_window(cw, setting=None):
    """The window a status-line snapshot's context_window (cw) counts the chat against when it's below the model's
    own: the auto-compact window (about 400K on a 1M model since Claude Code 2.1.334 unless you set another; its
    used_percentage counts against it since 2.1.336), worked out from that percentage and the tokens its last request
    read. Of the windows the percentage's rounding allows: setting (the one you set: compact_window) or 400K if
    there; else, from 5% up, the one round 50K step there or the quotient to 1K. None when it could be the model's
    window, one below Claude's least (100K), or can't be told (an older version's, too little used, odd numbers):
    then the window you set counts, if any."""
    pct, size, usage = number(cw.get("used_percentage")), cw.get("context_window_size"), cw.get("current_usage")
    if not isinstance(usage, dict) or pct is None or pct < 1 or isinstance(size, bool) or not isinstance(size, int) or size <= 0:
        return None
    used = sum(n for n in (usage.get(k) for k in USAGE_READ) if isinstance(n, int) and not isinstance(n, bool) and n > 0)
    try:
        low, high, cap = used * 100 / (pct + 0.5), used * 100 / (pct - 0.5), size * 0.95
    except OverflowError:   # (numbers no status line writes)
        return None
    if not used or high >= cap:
        return None
    for window in (setting, AUTO_COMPACT_1M):
        if isinstance(window, int) and not isinstance(window, bool) and low <= window <= high:
            return window
    if pct < 5:
        return None
    first, last = math.ceil(low / 50000) * 50000, math.floor(high / 50000) * 50000
    window = first if first == last else int(round(used * 100 / pct, -3))
    return window if window >= COMPACT_WINDOW_MIN else None


def snapshot_window(snapshot_root, profile, ids, model, setting=None):
    """(window, compact) from the newest status-line snapshot of these session ids, when it's of this model (Claude's
    last message's): its context window (context_window_size, or 1M for a model named with [1m]) and the one Claude
    compacts the chat by (counted_window, with setting, the auto-compact window you set, as its hint; else setting);
    else (None, setting). A snapshot of any run: the window a chat has doesn't change with its run."""
    for _, path in snapshot_paths(snapshot_root, profile, ids):
        snap = own_json(path)
        part = lambda key: snap.get(key) if isinstance(snap, dict) and isinstance(snap.get(key), dict) else {}
        named, size = part("model").get("id"), part("context_window").get("context_window_size")
        if not isinstance(named, str) or not isinstance(model, str) or named.split("[")[0] != model.split("[")[0]:
            return None, setting
        if isinstance(size, int) and not isinstance(size, bool) and size > 0:
            return size, counted_window(part("context_window"), setting) or setting
        return (CONTEXT_1M if "[1m]" in named.lower() else None), setting
    return None, setting


def reply_context(row, snapshot_root, profile, ids):
    """A row's context fill where no status line of this run gave it (an SSH
    host's or a container's chat, one in VS Code's Claude panel, an account
    whose status line isn't set up): from the token counts of its chat's
    newest reply (its peek's "usage"), as Talpy Chat's header counts it, the
    window from a snapshot of an earlier run if there's one."""
    usage = (row.get("peek") or {}).get("usage")
    if row.get("contextLeft") is not None or not isinstance(usage, dict):
        return
    model, used = usage.get("model"), usage.get("used")
    if not isinstance(model, str) or type(used) is not int:
        return
    told, compact = snapshot_window(snapshot_root, profile, ids, model, compact_window(profile.path, model))
    left = context_left({"input_tokens": used}, model, lambda: told, compact)
    if left:
        row["contextLeft"], row["contextNear"] = left["left"], left["near"]


def attach_snapshot(session, snapshot_root, profile, ids=None, since=None):
    """Add model, context fill and cost from the session's newest status-line
    snapshot; with since (ms), only one written since then: a run with no
    status line (VS Code's panel, a background session) shows nothing of an
    earlier run's."""
    ids = dict.fromkeys(ids or [session["sessionId"]])
    for t, path in snapshot_paths(snapshot_root, profile, ids):
        if since is not None and t * 1000 < since:
            return
        snap = own_json(path)
        if isinstance(snap, dict):
            part = lambda key: snap.get(key) if isinstance(snap.get(key), dict) else {}
            session["context"] = number(part("context_window").get("used_percentage"))
            # (what's left before Claude compacts it, as Talpy Chat's header says it: context_left)
            size, setting = part("context_window").get("context_window_size"), compact_window(profile.path, part("model").get("id"))
            left = context_left(part("context_window").get("current_usage"), part("model").get("id"),
                                (lambda: size) if isinstance(size, int) and not isinstance(size, bool) else None,
                                counted_window(part("context_window"), setting) or setting)
            session["contextLeft"] = left["left"] if left else None
            session["contextNear"] = bool(left and left["near"])
            model = part("model").get("display_name")
            session["model"] = model if isinstance(model, str) and model else None
            effort = part("effort").get("level")
            session["effort"] = effort if isinstance(effort, str) and effort else None
            session["costUsd"] = number(part("cost").get("total_cost_usd"))
            return


def make_session(profile, home, *, sid, pid, name, cwd, kind, entrypoint, state, reason,
                 waiting_for, detail, since, started_at):
    return {
        # A shared chat can be listed under two profiles with the same id, so
        # rows are told apart by profile + id + live/background-record.
        "key": f"{profile.key}/{sid}/{'live' if pid else 'job'}",
        "profileDir": profile.key,
        "sessionId": sid,
        "chatId": sid,
        "cleared": False,  # a background chat on the conversation it went on in after a /clear (cleared_to): sessionId is its first
        "pid": pid,
        "name": name or os.path.basename(cwd) or sid[:8],
        "cwd": cwd,
        "cwdShort": short_path(cwd, home),
        "profile": profile.label,
        "kind": kind,
        "entrypoint": entrypoint,
        "state": state,
        "reason": reason,
        "waitingFor": waiting_for,
        "detail": detail,
        "since": since,
        "startedAt": started_at,
        "context": None,
        "contextLeft": None,  # % left before Claude compacts it (context_left), as Talpy Chat's header says it
        "contextNear": False,
        "model": None,
        "effort": None,  # the reasoning effort, from the status line (low … max)
        "costUsd": None,
        "agents": None,
        "workflows": None,  # its workflow runs (WorkflowCache.session_workflows)
        "shared": None,
        "tmux": False,  # runs in a tmux pane: it can be interrupted (Esc)
        # working on what it runs in the background alone, its own turn over (turn_over): a message
        # queued for when the turn ends goes now
        "turnOver": False,
        "bgStop": False,  # a live background session Talpy Chat's Stop can interrupt (interrupt_background)
        "remoteControl": None,  # the claude.ai/code page of a live chat with Remote Control on (remote_control_link)
        "remoteSwitch": False,  # a live background session Talpy Den can turn Remote Control on and off in
        "remoteRisk": None,  # …its Claude Code's version, when Remote Control can lose messages there (remote_risk)
        "hooked": False,  # a background chat whose prompts Talpy Den's permission hook answers (finish_row)
        "terminalApp": None,  # the terminal it runs in otherwise, by name (Konsole, kitty…): terminal_name
        "attached": None,  # a background session shown in a terminal (claude attach): {"in", "app"} (attached_in)
        "peek": None,  # what it's doing, your last prompt, Claude's last reply (chat_peek)
        "changes": None,  # the files it changed: {"count", "files"} (ChatCache.changes)
        "tasks": None,  # its task list: {"done", "total", "current", "items"} (task_progress)
        "stats": None,  # its recap: prompts, tool calls, tokens, time worked (stats_summary)
        "plan": None,  # the plan it made: {"slug", "title", "path", "updatedAt"} (plan_of)
        # other chats with a process that changed some of the same files (note_overlaps)
        "overlaps": None,
        "stopped": None,  # what stopped it: a usage limit, the login, the network, an old Claude Code (stopped_by, limit_stop)
        "reply": "background",  # how it takes a message from the chat pane (reply_route)
        "review": None,  # a chat that changed files: {"editedAt", "tests"} (TestsCache.review)
        "permission": None,  # what it asks while it waits for a permission (note_permissions)
        "live": None,  # what it does now, step by step, from the live hook (note_live)
        "workingOn": "",  # a working background chat: what it's on, in Claude's own words (working_on)
    }


WORKING_ON_FRESH_MS = 3 * 60_000  # a job's detail older than this says nothing about now
WORKING_ON_CHARS = 120


def working_on(job, now_ms):
    """What a working background chat is on, in Claude's words: its job's
    detail, which Claude updates during the turn ("Checking which parts of
    the test run finished", "fixing the narrow layout before the
    release"); "" unless the job says it works and its record changed in the
    last WORKING_ON_FRESH_MS (one still "blocked" keeps your last message
    as its detail, and a long command writes nothing new)."""
    if not isinstance(job, dict) or job.get("state") != "working":
        return ""
    at = to_ms(job.get("updatedAt"))
    if at is None or now_ms - at > WORKING_ON_FRESH_MS:
        return ""
    return clean_text(job.get("detail"), WORKING_ON_CHARS)


def process_config_dir(pid):
    """The Claude config dir a running process uses right now (its
    CLAUDE_CONFIG_DIR, else ~/.claude of its HOME), with links resolved."""
    try:
        with open(f"/proc/{pid}/environ", "rb") as f:
            env = f.read().split(b"\0")
    except OSError:
        return None
    values = {}
    for item in env:
        key, sep, value = item.partition(b"=")
        if sep and key in (b"CLAUDE_CONFIG_DIR", b"HOME"):
            values[key] = value.decode(errors="replace")
    folder = values.get(b"CLAUDE_CONFIG_DIR") or (values[b"HOME"] + "/.claude" if values.get(b"HOME") else None)
    if not folder:
        return None
    try:
        return Path(folder).expanduser().resolve()
    except (OSError, RuntimeError):
        return None


# {a sessions folder: {file name: the entry last read of it}}, for session_entry
_SESSION_ENTRIES = {}


def session_entry(path, last):
    """The entry of a session file, or None. Claude writes it at every change,
    also in place, and a check runs right then: one caught half written, of a
    process that runs, is read again a moment later, and is as it was last
    read (last) if it still isn't whole. (Else the chat's row went for one
    check, and one that waits for you notified again.)"""
    entry = read_json(path)
    if entry is None and path.stem.isdigit() and is_alive({"pid": int(path.stem)}):
        time.sleep(0.005)
        entry = read_json(path)
        return last if entry is None else entry
    return entry


def live_entries_all(profiles, unsure=False):
    """[(entry, profile it runs on, profile whose sessions/ holds the entry)]
    of every live session process (unsure: of each that may run, may_run).

    A process started with a link name (CLAUDE_CONFIG_DIR=~/.claude) follows
    the link when it's switched to another profile: its next status write
    lands in the other profile's sessions/, and the old file stays behind
    until the process exits. So the same process (same pid, start time and
    file name) can show up in two profiles: keep its newest entry, under the
    profile its config dir points to now.
    """
    by_real = {p.real: p for p in profiles}
    best, order = {}, []
    for p in profiles:
        try:
            files = sorted((p.path / "sessions").glob("*.json"))
        except OSError:
            continue
        last, now = _SESSION_ENTRIES.get(str(p.path)) or {}, {}
        _SESSION_ENTRIES[str(p.path)] = now
        for f in files:
            entry = session_entry(f, last.get(f.name))
            if not isinstance(entry, dict) or not (may_run if unsure else is_alive)(entry):
                continue
            now[f.name] = entry
            key = (entry.get("pid"), str(entry.get("procStart")), f.stem)
            stamp = max(number(entry.get("statusUpdatedAt")) or 0, number(entry.get("updatedAt")) or 0,
                        int((mtime(f) or 0) * 1000))
            if key not in best:
                order.append(key)
            if key not in best or stamp > best[key][2]:
                best[key] = (entry, p, stamp)
    result = []
    for key in order:
        entry, holder, _ = best[key]
        runs_on = by_real.get(process_config_dir(entry["pid"]))
        result.append((entry, runs_on or holder, holder))
    return result


def read_job(profiles, job_id):
    """A job's state.json, from the first of profiles that has it (newest wins
    when several do: a job written through a switched link can leave a copy)."""
    if not valid_id(job_id):
        return None
    best = None
    for p in profiles:
        job = read_json(p.path / "jobs" / job_id / "state.json")
        if isinstance(job, dict) and (best is None or (to_ms(job.get("updatedAt")) or 0) > (to_ms(best.get("updatedAt")) or 0)):
            best = job
    return best


def live_row(entry, profile, holder, home, ctx):
    """The row of a live session process, or None for processes that aren't sessions."""
    # Pre-warmed spares, terminals parked on a background job and the daemon's
    # own processes are not sessions (`claude agents` hides them).
    if entry.get("spare") or entry.get("parkedJobId") or entry.get("kind") not in SESSION_KINDS:
        return None
    # nor is the widget's own fetch of the plan usage (refresh_usage)
    if is_usage_check(entry.get("cwd"), getattr(ctx, "usage_check", None)):
        return None
    job_id = entry.get("jobId") if valid_id(entry.get("jobId")) else None

    def word(key):  # (anything but text is none: a chat's odd entry would make a host's whole answer unreadable)
        return entry[key] if isinstance(entry.get(key), str) else ""
    # Background jobs keep their lifecycle (state, tempo, what they need, a
    # one-line detail) in jobs/<jobId>/state.json; some sessions write the same
    # fields into their own entry.
    job = live_job(list(dict.fromkeys([profile, holder])), entry)
    note_unknown(ctx, job, job=True)
    state = session_state(entry, job)
    waiting_for = word("waitingFor") if entry.get("status") == "waiting" else ""
    if state == "waiting":
        reason = WAITING_REASONS.get(waiting_for, waiting_for)
        detail = clean_text((job or {}).get("needs"))
    elif state == "done":
        outcome = (job or {}).get("state")
        reason = outcome if outcome in ("failed", "stopped") else ""
        detail = clean_text((job or {}).get("detail"))
    else:
        reason = "background shell" if entry.get("status") == "shell" else ""
        detail = ""
    cwd = entry.get("cwd") if isinstance(entry.get("cwd"), str) else ""
    sid = entry.get("sessionId") if valid_id(entry.get("sessionId")) else ""
    row = make_session(
        profile, home, sid=sid, pid=entry.get("pid"), name=word("name"),
        cwd=cwd, kind=entry.get("kind"), entrypoint=word("entrypoint"), state=state,
        reason=reason, waiting_for=waiting_for, detail=detail,
        since=number(entry.get("statusUpdatedAt")) or number(entry.get("startedAt")),
        started_at=number(entry.get("startedAt")))
    row["tmux"] = isinstance(entry.get("tmux"), str) and bool(entry["tmux"])
    row["workingOn"] = working_on(job, time.time() * 1000) if state == "working" else ""
    row["bgStop"] = row["kind"] == "bg" and job_id is not None and bg_stop_known(entry.get("version"))
    row["remoteControl"] = remote_control_link(entry)
    row["remoteSwitch"] = row["bgStop"] and bool(sid)
    row["remoteRisk"] = remote_risk(entry.get("version")) if row["remoteSwitch"] else None
    if not row["tmux"] and row["entrypoint"] != "claude-vscode" and row["kind"] != "bg":
        row["terminalApp"] = terminal_name(row["pid"]) or None
    row = finish_row(row, job, job_id, profile, ctx, alive=True)
    if row["state"] == "working" and limit_ended(entry, job, row["peek"]):
        stop = row["peek"]["stopped"]
        runs = "A command still runs in the background" if entry.get("status") == "shell" else "Its background work still runs"
        row.update(state="idle", workingOn="", stopped=dict(stop, text=f"{stop['text']} · {runs}"))
    # (its turn over, what it runs in the background going on: by its status, else its transcript's end)
    row["turnOver"] = row["state"] == "working" and turn_over(entry, job, (row["peek"] or {}).get("turnEnded"))
    return row


def job_dirs(profile):
    try:
        return sorted(d for d in (profile.path / "jobs").iterdir() if d.is_dir())
    except OSError:
        return []


def newest_job_records(profiles):
    """{job id: real folder of the profile with the job's newest record}. A
    job written through a switched link leaves a copy of its record in the
    other profile; only the newest one counts, even when it's too old to be
    listed (else the stale copy, e.g. still "blocked", would be)."""
    newest = {}
    for p in profiles:
        for d in job_dirs(p):
            job = read_json(d / "state.json")
            if isinstance(job, dict):
                t = to_ms(job.get("updatedAt")) or 0
                if d.name not in newest or t > newest[d.name][0]:
                    newest[d.name] = (t, p.real)
    return {job_id: real for job_id, (_, real) in newest.items()}


def service_workers(profile):
    """The background service's workers by job id, each a list of what its files say of it ({"pid", "procStart", …}):
    its status file's (daemon.status.json), then its roster's (daemon/roster.json), one there only with its process's
    start (a pid alone could be another process's now). 2.1.345's supervisor left the status file's list empty while
    its roster listed them. worker_running reads them."""
    found = {}
    for path, stamped in ((profile.path / "daemon.status.json", False), (profile.path / "daemon" / "roster.json", True)):
        data = read_json(path)
        workers = data.get("workers") if isinstance(data, dict) else None
        for job_id, entry in workers.items() if isinstance(workers, dict) else ():
            if isinstance(entry, dict) and (not stamped or entry.get("procStart") is not None):
                found.setdefault(job_id, []).append(entry)
    return found


def worker_running(workers, job_id):
    """Whether a worker of this job the service lists (service_workers) is running: either file's, as one can lag."""
    return any(is_alive(entry) for entry in workers.get(job_id, ()))


def parked_rows(profile, home, live_jobs, ctx, newest=None):
    """Background jobs with no session process: blocked on you, or recently finished."""
    roster = service_workers(profile)
    rows = []
    for d in job_dirs(profile):
        if d.name in live_jobs or (newest is not None and newest.get(d.name, profile.real) != profile.real):
            continue
        job = read_json(d / "state.json")
        if not isinstance(job, dict):
            continue
        note_unknown(ctx, job, job=True)
        try:
            row = parked_row(profile, home, ctx, d, job, roster)
        except Exception as exc:  # one odd record mustn't hide the others
            getattr(ctx, "errors", []).append(f"{profile.label}: job {d.name}: {type(exc).__name__}: {exc}")
            continue
        if row is not None:
            rows.append(row)
    return rows


def parked_row(profile, home, ctx, d, job, roster):
    """The row of one background job with no session process, or None."""
    sid = job["sessionId"] if valid_id(job.get("sessionId")) else d.name
    parked = parked_job_state(job, worker_running(roster, d.name), ctx.now_ms, ctx.keep_done_ms,
                              lambda: (last_turn(transcript_path(profile, sid)) or {"ended": True})["ended"] is False)
    if parked is None:
        return None
    state, reason = parked
    name = next((job[k] for k in ("name", "displayIntent", "intent")
                 if isinstance(job.get(k), str) and job[k].strip()), "")
    detail = job.get("needs") if state == "waiting" else job.get("detail") if state == "done" else ""
    if job.get("state") in KILLED_JOB_STATES:  # (its detail: "SIGKILL (137); respawning")
        detail = "its process ended in the middle of a turn" if reason else ""
    row = make_session(
        profile, home, sid=sid,
        pid=None, name=clean_text(name, 80), cwd=job.get("cwd") if isinstance(job.get("cwd"), str) else "",
        kind="bg", entrypoint="", state=state, reason=reason, waiting_for="",
        detail=clean_text(detail),
        since=to_ms(job.get("updatedAt")), started_at=to_ms(job.get("createdAt")))
    row = finish_row(row, job, d.name, profile, ctx, alive=False)
    if state == "done" and job.get("linkScanPath") and not any(
            transcript_path(p, i) is not None for p in ctx.profiles for i in dict.fromkeys((row["chatId"], row["sessionId"]))):
        return None  # (a finished one whose chat had a transcript and it's gone, deleted say: nothing to show)
    return None if handed_over(profile, row["chatId"], ctx.profiles) else row


def without_taken_over(rows):
    """An account's rows without the background records (no process) whose
    conversation another background job took on after they started:
    resumed under the id it went on in after a /clear, it's a job of its
    own (claude --bg --resume finds a job by the id's first 8 characters
    only), and the old record stays, "blocked" say, though nothing of it
    runs or will. Its updatedAt says nothing here: Claude Code writes a new
    one for much that isn't news (the service's sweeps, a respawn), so an
    old record whose updatedAt came after the other job started stayed
    listed beside it, both rows the one conversation. Its createdAt (its
    process's start, for a row with one) isn't rewritten."""
    started = {}
    for s in rows:
        if s.get("jobId") and s.get("startedAt"):
            cid = chat_id(s)
            started[cid] = max(started.get(cid, 0), s["startedAt"])
    return [s for s in rows if s["pid"] is not None or not s.get("jobId")
            or started.get(chat_id(s), 0) <= (s.get("startedAt") or s["since"] or 0)]


def waiting_since(s):
    """When a waiting row's chat began to wait, which places it among the
    chats that need you (the one asking longest first). A background job
    that needs you says so in its record (no waitingFor: no prompt its
    process shows), and Claude Code rewrites that record for much that isn't
    news (its colour, its folder, its tasks in flight, a scan of its links,
    the service's sweeps, a respawn), each time with a new updatedAt: two
    such rows swapped places at every check. The newest entry of its
    transcript's main thread (its peek's "at") moves only when the chat says
    something new. A prompt its process shows (waitingFor) keeps its status
    time, and a row with no transcript its record's."""
    at = (s.get("peek") or {}).get("at")
    if s["state"] != "waiting" or s.get("waitingFor") or not s.get("jobId") or not at:
        return s["since"]
    return at


def finish_row(row, job, job_id, profile, ctx, alive):
    """Which conversation the row shows, whether it's shared, its status-line
    snapshot and its subagents."""
    row["jobId"] = job_id
    row["reply"] = reply_route(row)
    row["jobSessionId"] = job["sessionId"] if isinstance(job, dict) and valid_id(job.get("sessionId")) else None
    # (a background chat whose prompts Talpy Den answers: the hook Talpy Chat gave it, in what Claude wakes it
    # with, or the one for every chat in its account's settings; it has no terminal of its own to ask in)
    row["hooked"] = row["kind"] == "bg" and (
        bool(isinstance(job, dict) and hook_settings(job.get("respawnFlags"))) or relay_in_settings(profile.path))
    row["chatId"], row["shared"] = chat_link(row, job, profile, ctx)
    # (only the run that's going on now: a chat resumed or gone on keeps its id)
    attach_snapshot(row, ctx.snapshot_root, profile, [row["sessionId"], row["chatId"], row["jobSessionId"]],
                    since=row["startedAt"])
    if ctx.agents is not None:  # a session continuing a chat shows that chat's agents
        row["agents"] = ctx.agents.session_agents(profile, row["chatId"], alive=alive,
                                                  since=row["startedAt"] if alive else None)
    chats = getattr(ctx, "chats", None)
    if chats is not None:
        path = transcript_path(profile, row["chatId"])
        row["peek"] = chats.peek(path)
        if row["peek"] and not (row["peek"].get("mode") and row["peek"].get("ultracode")) and path is not None:
            # (its newest entries name none: a chat in the Claude Code panel names its mode at its first
            # prompt only, and Claude notes ultracode again only every few prompts)
            rec = chats.edits(path)
            if rec.get("mode") and not row["peek"].get("mode"):
                row["peek"] = dict(row["peek"], mode=rec["mode"])
            if rec.get("ultra") and not row["peek"].get("ultracode"):
                row["peek"] = dict(row["peek"], ultracode=True)
        # (a background chat's mode as it is now: its job's options, which Claude rewrites as it changes, Shift+Tab
        # in it say; its transcript names it only with your next message)
        saved = job_mode(job) if row["kind"] == "bg" and row["peek"] else None
        if saved and saved != row["peek"].get("mode"):
            row["peek"] = dict(row["peek"], mode=saved)
        peek = row["peek"] or {}
        if row.get("workingOn") and row["workingOn"] == clean_text(peek.get("prompt"), WORKING_ON_CHARS):
            # (a message you sent while it works is its job's detail at first: your words, not Claude's)
            row["workingOn"] = ""
        if row["model"] is None:  # (no status line in this run: the model of its newest reply)
            row["model"] = peek.get("model")
        reply_context(row, ctx.snapshot_root, profile, [row["sessionId"], row["chatId"], row["jobSessionId"]])
        row["plan"] = plan_of(profile, peek.get("slug"), ctx)
        went_on = (CONTINUE_PROMPT[:30], RETRY_PROMPT[:30])
        if row["name"].startswith(went_on) and path is not None and getattr(ctx, "links", None) is not None:
            # a chat that went on by itself is named after that message: its own name instead
            try:
                own = ctx.links.chat_info(path, path.stat())[0]
            except OSError:
                own = ""
            if own and not own.startswith(went_on):
                row["name"] = clean_text(own, 80)
        if row["plan"] is not None:
            row["plan"]["edited"] = plan_edited(row["plan"]["updatedAt"], mtime(path) if path is not None else None)
        if peek.get("stopped") and row["state"] == "waiting" and not row["waitingFor"] \
                and isinstance(job, dict) and job.get("tempo") == "blocked":
            # a background session a usage limit stopped is "blocked" ("rate
            # limited — wait and retry"): it waits for the limit, not for you;
            # so is one the network blocked ("login required — run /login" for
            # a Cloudflare 403 page) or that needs a newer Claude Code: no
            # answer of yours helps, the stop's line says what does
            row["state"], row["reason"], row["detail"] = "idle", "", ""
        # (one that works again, or waits for you, got past it)
        row["stopped"] = dict(peek["stopped"]) if peek.get("stopped") and row["state"] in ("idle", "done") else None
        workflows = getattr(ctx, "workflows", None)
        if workflows is not None and ctx.agents is not None and path is not None:
            # (a chat's runs are in its folder, beside its transcript; its agents' as its other subagents')
            row["workflows"] = workflows.session_workflows(path.parent / path.stem, ctx.agents, alive,
                                                           row["startedAt"] if alive else None, ctx.now_ms, ctx.keep_done_ms)
        files = chats.changed_files(path, row["cwd"], ctx.own_folders)
        row["changes"] = chats.changes(path, row["cwd"], ctx.home, ctx.own_folders, files)
        tests = getattr(ctx, "tests", None)
        row["review"] = tests.review(path) if files and tests is not None else None
        if files and isinstance(getattr(ctx, "changed", None), dict):
            ctx.changed[row["key"]] = set(files)
        row["tasks"] = task_progress(ctx.profiles, [row["sessionId"], row["chatId"], row.get("jobSessionId")])
        row["stats"] = chats.stats(path)
        if row["agents"] and path is not None:
            subs = {sub.name[len("agent-"):-len(".jsonl")]: sub for sub in subagent_transcripts(path)}
            for agent in row["agents"]["tree"]:
                st = chats.edits(subs[agent["id"]])["stats"] if agent["id"] in subs else None
                summary = stats_summary(st) if st else None
                if summary:
                    agent["toolCalls"] = sum(n for name, n in st["tools"].items() if name != "SubagentHandback")
                    agent["tokens"] = summary["tokens"]["total"]
    return row


# ---------------------------------------------------------------- subagents

AGENT_TAIL_BYTES = 65536
AGENT_TAIL_ENTRIES = 40  # conversation entries read from the end (its status needs the last few, its steps more)
AGENT_TAIL_MIN = 8  # read further back (up to PEEK_TAIL_MAX) until this many are found
AGENT_CACHE_VERSION = 7  # bump when agent_progress() reads transcripts differently (3: the model; 4: running calls, context; 5: a failed agent's context; 6: "started" is its current run's start, kept with how far it read; 7: the background shells a finished one leaves open)
AGENT_TREE_LIMIT = 30
AGENT_STEPS = 6  # its last tool calls a row shows
AGENT_TASK_CHARS = 600
AGENT_REPORT_CHARS = 1500
RUNNING_LINE_CHARS = 160  # how much of a running call's command an unfolded agent shows
CONTEXT_KEYS = USAGE_READ + ("output_tokens",)  # an agent's context: its newest reply's request, both ways
FORK_BOILERPLATE_END = "</fork-boilerplate>"  # a fork's first prompt: Claude's rules for forks, then its directive


def short_text(value, limit=70):
    text = " ".join(str(value).split())
    return text if len(text) <= limit else text[: limit - 1] + "…"


def describe_tool(block, limit=60):
    """What a tool call is doing, in a few words: "Bash: npm test", "Edit:
    parser.py" (limit: how much of a command or description it keeps)."""
    name = block.get("name") or "tool"
    inp = block.get("input") if isinstance(block.get("input"), dict) else {}
    if name.startswith("mcp__"):
        parts = name.split("__")
        name = f"{parts[1]}: {parts[2]}" if len(parts) >= 3 else name
    if name == "Bash" and inp.get("command"):
        return f"Bash: {short_text(inp['command'], limit)}"
    for key in ("file_path", "notebook_path", "path"):
        if inp.get(key):
            return f"{name}: {os.path.basename(str(inp[key]).rstrip('/')) or inp[key]}"
    for key in ("description", "pattern", "query", "url", "skill", "prompt"):
        if inp.get(key):
            return f"{name}: {short_text(inp[key], limit)}"
    return name


# A tool call in words, as Claude's own lists say it ("Reading week.py",
# "Running the tests"): the line under an agent and a chat's "what it's
# doing". The exact call (describe_tool) stays in their steps. A call's own
# description (Bash, Agent, Monitor) is Claude's order for it ("Run the
# tests"): its first word goes in the -ing form when it's a plain verb of
# INTENT_VERBS, else it's left as written ("Git status" isn't "Gitting").
# live_hook.py keeps a copy (intent), for the live line.
INTENT_CHARS = 90
INTENT_VERBS = frozenset((
    "add", "apply", "build", "capture", "check", "clean", "commit", "compare", "compile", "compute", "confirm",
    "convert", "copy", "count", "create", "delete", "download", "explore", "export", "extract", "fetch", "find",
    "fix", "generate", "get", "grab", "import", "inspect", "install", "kill", "launch", "list", "load", "look",
    "make", "measure", "merge", "move", "open", "print", "publish", "pull", "push", "read", "rebase", "record",
    "reload", "remove", "render", "replay", "restart", "review", "run", "save", "scan", "search", "see", "set",
    "show", "start", "stop", "tag", "take", "test", "trace", "try", "update", "upload", "use", "verify", "wait",
    "watch", "write"))
INTENT_DOUBLE = frozenset(("commit", "get", "grab", "run", "scan", "set", "stop", "tag"))  # runs → running
INTENT_FILE = {"Read": "Reading", "Edit": "Editing", "MultiEdit": "Editing", "Write": "Writing",
               "NotebookEdit": "Editing notebook"}
INTENT_SEARCH = {"Glob": ("pattern", "Finding"), "Grep": ("pattern", "Searching for"),
                 "WebFetch": ("url", "Fetching"), "WebSearch": ("query", "Searching the web for")}
INTENT_DESCRIBED = ("Bash", "Agent", "Task", "Monitor")


def ing_form(text):
    """An order in the -ing form: "Run the tests" → "Running the tests";
    text that doesn't start with a verb of INTENT_VERBS as it is."""
    first, sep, rest = text.partition(" ")
    word = first.lower()
    if word not in INTENT_VERBS:
        return text
    if word in INTENT_DOUBLE:
        ing = word + word[-1] + "ing"
    elif word.endswith("e") and not word.endswith(("ee", "ye", "oe")):
        ing = word[:-1] + "ing"
    else:
        ing = word + "ing"
    return (ing.capitalize() if first[:1].isupper() else ing) + sep + rest


def tool_intent(block):
    """What a tool call does, in words: "Running the tests", "Reading
    week.py", "Searching for tipChatAct"; describe_tool's words for a tool
    it has none for."""
    name = block.get("name") or "tool"
    inp = block.get("input") if isinstance(block.get("input"), dict) else {}
    described = inp.get("description")
    if name in INTENT_DESCRIBED and isinstance(described, str) and described.strip():
        return short_text(ing_form(" ".join(described.split())), INTENT_CHARS)
    if name == "Bash" and isinstance(inp.get("command"), str) and inp["command"].strip():
        return "Running " + short_text(inp["command"], 60)
    path = inp.get("file_path") or inp.get("notebook_path")
    if name in INTENT_FILE and isinstance(path, str) and path:
        return short_text(f"{INTENT_FILE[name]} {os.path.basename(path.rstrip('/')) or path}", INTENT_CHARS)
    key, verb = INTENT_SEARCH.get(name, (None, None))
    if key and isinstance(inp.get(key), str) and inp[key].strip():
        return short_text(f"{verb} {inp[key]}", INTENT_CHARS)
    return describe_tool(block)


def report_line(text, limit=90):
    """First line of an agent's report, without markdown decoration."""
    for line in (text or "").splitlines():
        line = line.replace("**", "").strip().lstrip("#*>-| ").strip()
        if line:
            return short_text(line, limit)
    return "finished"


def model_label(model):
    """claude-opus-5-5 -> "Opus 5.5", claude-haiku-4-5-20251001 -> "Haiku 4.5"
    (a model id as transcripts record it); None for none or a stand-in."""
    if not isinstance(model, str) or not model.startswith("claude"):
        return None
    words = [w for w in re.split(r"[-_]", model.split("[")[0])[1:] if not (w.isdigit() and len(w) >= 6)]
    family = next((w for w in words if w.isalpha()), None)
    version = ".".join(w for w in words if w.isdigit())
    if family is None:
        return model
    return f"{family.capitalize()} {version}".strip()


def transcript_model(entries):
    """The model of the newest assistant entry (not a stand-in like <synthetic>)."""
    for e in entries:
        msg = e.get("message") if isinstance(e.get("message"), dict) else {}
        label = model_label(msg.get("model")) if e.get("type") == "assistant" else None
        if label:
            return label
    return None


def agent_progress(path, finished=False):
    """(status, activity, last timestamp ms, model, {"steps", "report"}) from
    the end of a subagent transcript.

    Done = it handed its report back (a SubagentHandback call) or its last entry
    is a final answer (end_turn); failed = it ended on an API error (e.g. a
    usage limit); stopped = interrupted. Otherwise it's still working: on a
    tool call (shown) or thinking about tool results, unless Claude says it
    finished (finished: its meta.json). Steps are its last tool calls
    ("Bash: npm test"), oldest first; the report is what it handed back, as
    plain text ("" until it's done).
    """
    status, activity, ts, recent, report = agent_status(path, finished)
    detail = {"steps": agent_steps(recent), "report": tidy_text(plain_text(report), AGENT_REPORT_CHARS),
              "running": running_calls(recent)[0] if status == "running" else [], "context": context_size(recent)}
    return status, activity, ts, transcript_model(recent), detail


def running_calls(recent):
    """The tool calls of an agent's newest reply with no result yet (each
    block of a reply is an entry of its own, with the reply's message id;
    one without an id is a reply of its own), from recent (newest first):
    ([{"line": the call as describe_tool says it, "since": when it was
    made (ms)}] oldest first, the newest call's block or None). Claude runs
    a reply's calls as they stream in, so a quick call's result can come
    between the reply's blocks, before a call made earlier is back."""
    done, found, seen, reply = set(), [], False, None
    for e in recent:
        msg, blocks = blocks_of(e)
        if e["type"] == "user":
            done.update(c.get("tool_use_id") for c in blocks if c.get("type") == "tool_result")
            continue
        mid = msg.get("id") if isinstance(msg.get("id"), str) and msg.get("id") else None
        if seen and (mid is None or mid != reply):
            break
        seen, reply = True, mid
        ts = to_ms(e.get("timestamp"))
        found[:0] = [(c, ts) for c in blocks if c.get("type") == "tool_use"
                     and c.get("name") != "SubagentHandback" and c.get("id") not in done]
    return ([{"line": describe_tool(c, RUNNING_LINE_CHARS), "since": ts} for c, ts in found],
            found[-1][0] if found else None)


def context_size(recent):
    """An agent's context now, as Claude's agent list counts it: what the
    request of its newest reply sent and got back (tokens), or None.
    Claude's stand-ins (an API error's <synthetic> reply, with no tokens)
    are passed over, as Claude's own count does."""
    for e in recent:
        msg = blocks_of(e)[0] if e["type"] == "assistant" else {}
        usage = msg.get("usage")
        if isinstance(usage, dict) and msg.get("model") != "<synthetic>" and e.get("isUnmetered") is not True:
            n = sum(usage.get(k) for k in CONTEXT_KEYS if isinstance(usage.get(k), int))
            if n:
                return n
    return None


# ---------------------------------------------------------------- background shells

# A Bash call Claude ran in the background (run_in_background), or moved there after its timeout, in a transcript: its
# start is a tool result whose toolUseResult has "backgroundTaskId" (the Bash call it answers: the command and its
# description); its end the task notification Claude queues as it ends (a queue-operation, the attachment or a prompt:
# "<task-notification><task-id>ID</task-id>…", written at once, mid-turn too; a subagent's pass through its chat's
# queue, so the chat's transcript has them too) or a TaskStop (or the older KillShell) result, which gets none. The
# words are found with mmap's find and only the lines they're on are parsed (shells.py: a chat's own, for Talpy Chat's
# working line; AgentCache: a subagent's, while it waits for them).
SHELL_START = b'"backgroundTaskId":"'
SHELL_NOTE = b"<task-id>"
SHELL_STOPS = (b"Successfully stopped task: ", b"Successfully killed shell: ")
SHELLS_KEPT_VERSION = 1
SHELL_COMMAND_MAX = 20_000   # characters of a command kept (and shown, folded, on the Steps tab)
SHELL_ENDS_KEPT = 2000   # the newest ends of a chat's transcript kept (shell_ends)


def shell_line_at(mm, pos):
    """The transcript line pos is on, parsed (None: not JSON), and where it starts."""
    start = mm.rfind(b"\n", 0, pos) + 1
    end = mm.find(b"\n", pos)
    try:
        return json.loads(mm[start:end if end >= 0 else len(mm)]), start
    except (ValueError, RecursionError):
        return None, start


def shell_started(mm, pos):
    """(id, {"command", "description", "started"}) of the start whose
    "backgroundTaskId" is at pos, or None (the words in a text: not one)."""
    e, start = shell_line_at(mm, pos)
    result = e.get("toolUseResult") if isinstance(e, dict) else None
    shell = result.get("backgroundTaskId") if isinstance(result, dict) else None
    if not isinstance(shell, str) or not shell:
        return None
    content = (e.get("message") or {}).get("content") if isinstance(e.get("message"), dict) else None
    use = next((c.get("tool_use_id") for c in content if isinstance(c, dict) and c.get("type") == "tool_result")
               if isinstance(content, list) else (), None)
    command, description = "", ""
    if isinstance(use, str) and use:
        at = mm.rfind(b'"id":"' + use.encode() + b'"', 0, start)
        call, _ = shell_line_at(mm, at) if at >= 0 else (None, 0)
        blocks = (call.get("message") or {}).get("content") if isinstance(call, dict) and isinstance(call.get("message"), dict) else None
        for b in blocks if isinstance(blocks, list) else ():
            if isinstance(b, dict) and b.get("id") == use and isinstance(b.get("input"), dict):
                command = b["input"].get("command") if isinstance(b["input"].get("command"), str) else ""
                description = b["input"].get("description") if isinstance(b["input"].get("description"), str) else ""
    return shell, {"command": command[:SHELL_COMMAND_MAX], "description": description[:300],
                   "started": to_ms(e.get("timestamp")) or 0}


def shell_ended(mm, pos, stop):
    """The id of the shell an end at pos says is over (stop: a TaskStop's or
    KillShell's result, else a task notification), or None."""
    e, start = shell_line_at(mm, pos)
    if not isinstance(e, dict):
        return None
    if stop:
        result = e.get("toolUseResult")
        shell = (result.get("task_id") or result.get("shell_id")) if isinstance(result, dict) else None
        return shell if isinstance(shell, str) else None
    # (Claude's own note: queued, taken in as an attachment, or a prompt of its text, which 2.1.341 heads with a
    # line of its own and marks as the note's (origin); not a tool's output that has the words in it)
    note = e.get("content") if e.get("type") == "queue-operation" else \
        (e.get("attachment") or {}).get("prompt") if e.get("type") == "attachment" and isinstance(e.get("attachment"), dict) else \
        (e.get("message") or {}).get("content") if e.get("type") == "user" and isinstance(e.get("message"), dict) else None
    if isinstance(note, list):
        note = "".join(b["text"] for b in note if isinstance(b, dict) and b.get("type") == "text" and isinstance(b.get("text"), str))
    if not isinstance(note, str):
        return None
    begins = note.find("<task-notification>")
    origin = e.get("origin") if isinstance(e.get("origin"), dict) else {}
    if begins < 0 or (note[:begins].strip() and origin.get("kind") != "task-notification"):
        return None
    # (the id at pos, in a note of the line: a prompt may join several notes, each with its own)
    opened = mm.rfind(b"<task-notification>", start, pos)
    if opened < 0 or mm.find(b"</task-notification>", opened, pos) >= 0:
        return None
    close = mm.find(b"</task-id>", pos, pos + 200)
    return mm[pos + len(SHELL_NOTE):close].decode("utf-8", "replace").strip() if close > pos else None


def shell_named(mm, pos, shells):
    """Does the <task-id> at pos name one of shells (before its line is parsed)?"""
    close = mm.find(b"</task-id>", pos, pos + 200)
    return close > pos and mm[pos + len(SHELL_NOTE):close].decode("utf-8", "replace").strip() in shells


def find_all_in(mm, word, start, end):
    at = mm.find(word, start, end)
    while at >= 0:
        yield at
        at = mm.find(word, at + len(word), end)


def read_open_shells(path, kept=None):
    """(shells, kept): {id: {"command", "description", "started"}} of the shells the transcript at path leaves open,
    read from where kept (what an earlier read gave, or None) says it ended; kept: where this one ends, for the next
    (None when the file can't be read)."""
    try:
        st = os.stat(path)
    except OSError:
        return {}, None
    if not isinstance(kept, dict) or kept.get("v") != SHELLS_KEPT_VERSION or kept.get("ino") != st.st_ino \
            or not isinstance(kept.get("at"), int) or not 0 <= kept["at"] <= st.st_size or not isinstance(kept.get("open"), dict):
        kept = {"v": SHELLS_KEPT_VERSION, "ino": st.st_ino, "at": 0, "open": {}}   # (new, or another file now: from its start)
    shells, at = dict(kept["open"]), kept["at"]
    if st.st_size <= at:
        return shells, kept
    try:
        with open(path, "rb") as f, mmap.mmap(f.fileno(), 0, access=mmap.ACCESS_READ) as mm:
            end = mm.rfind(b"\n", at) + 1   # (whole lines: the last one may be half written)
            if end <= at:
                return shells, kept
            events = [(p, "start") for p in find_all_in(mm, SHELL_START, at, end)]
            since = at if shells else events[0][0] if events else end   # (ends: only of a shell open, or started)
            events += [(p, "note") for p in find_all_in(mm, SHELL_NOTE, since, end)] \
                + [(p, "stop") for word in SHELL_STOPS for p in find_all_in(mm, word, since, end)]
            for pos, kind in sorted(events):   # (in the order they were written)
                if kind == "start":
                    found = shell_started(mm, pos)
                    if found:
                        shells[found[0]] = found[1]
                elif shells and (kind == "stop" or shell_named(mm, pos, shells)):   # (parsed only when it may end one)
                    shells.pop(shell_ended(mm, pos, kind == "stop"), None)
    except (OSError, ValueError):
        return shells, None
    return shells, {"v": SHELLS_KEPT_VERSION, "ino": st.st_ino, "at": end, "open": shells}


def open_shells(path, kept_path=None):
    """{id: {"command", "description", "started"}} of the shells the
    transcript at path leaves open, read from where kept_path says the last
    read ended (None: all of it, nothing kept)."""
    kept = own_json(kept_path) if kept_path is not None else None
    shells, now = read_open_shells(path, kept)
    if kept_path is not None and now is not None and now != kept:
        try:
            own_dir(kept_path.parent.parent, kept_path.parent.name)
            write_json_atomic(kept_path, now, private=True)
        except OSError:
            pass
    return shells


def shell_ends(path, kept_path):
    """The ids of the background shells whose end the chat's transcript at path says (its own and its subagents':
    theirs pass through its queue), read from where kept_path says the last read ended (its newest SHELL_ENDS_KEPT)."""
    try:
        st = os.stat(path)
    except OSError:
        return set()
    kept = own_json(kept_path)   # ({"v", "ino", "at": where the whole lines read end, "ended"}; else from its start)
    if not isinstance(kept, dict) or kept.get("v") != SHELLS_KEPT_VERSION or kept.get("ino") != st.st_ino \
            or not isinstance(kept.get("at"), int) or not 0 <= kept["at"] <= st.st_size or not isinstance(kept.get("ended"), list):
        kept = {"v": SHELLS_KEPT_VERSION, "ino": st.st_ino, "at": 0, "ended": []}
    ended, at = [e for e in kept["ended"] if isinstance(e, str)], kept["at"]
    if st.st_size <= at:
        return set(ended)
    try:
        with open(path, "rb") as f, mmap.mmap(f.fileno(), 0, access=mmap.ACCESS_READ) as mm:
            end = mm.rfind(b"\n", at) + 1
            if end <= at:
                return set(ended)
            seen = set(ended)
            ends = [(p, False) for p in find_all_in(mm, SHELL_NOTE, at, end)] \
                + [(p, True) for word in SHELL_STOPS for p in find_all_in(mm, word, at, end)]
            for pos, stop in sorted(ends):
                shell = shell_ended(mm, pos, stop)
                if shell and shell not in seen:
                    seen.add(shell)
                    ended.append(shell)
    except (OSError, ValueError):
        return set(ended)
    ended = ended[-SHELL_ENDS_KEPT:]
    try:
        own_dir(kept_path.parent.parent, kept_path.parent.name)
        write_json_atomic(kept_path, {"v": SHELLS_KEPT_VERSION, "ino": st.st_ino, "at": end, "ended": ended}, private=True)
    except OSError:
        pass
    return set(ended)


def shell_list(shells):
    """[{"id", "line", "started"}] of open shells (read_open_shells'), oldest first: its description, else its
    command's first line."""
    return sorted(({"id": k, "line": short_text(v.get("description") or (v.get("command") or "").strip().split("\n", 1)[0],
                                                RUNNING_LINE_CHARS), "started": v.get("started") or 0}
                   for k, v in shells.items() if isinstance(v, dict)), key=lambda s: s["started"])


def agent_shells(path):
    """shell_list of the background shells a subagent's transcript leaves open (all of it read)."""
    return shell_list(read_open_shells(path)[0])


def shells_waited_for(shells, main_path, kept_path, since, ends=None):
    """Those of a subagent's open shells (shell_list) that its chat runs now: started in its process (since: when
    it started, ms; None: not known), and with no end in the chat's own transcript (main_path: ends a finished
    agent doesn't get; ends: shell_ends' read of it, if made already)."""
    shells = [s for s in shells if since is None or (s.get("started") or 0) >= since - 1000]
    if not shells:
        return []
    ends = shell_ends(main_path, kept_path) if ends is None else ends
    return [s for s in shells if s["id"] not in ends]


def waiting_text(shells):
    """An agent's activity while it waits for its background shells."""
    return f"waiting for its background command: {shells[0]['line']}" if len(shells) == 1 else \
        f"waiting for its {len(shells)} background commands"


def agent_status(path, finished=False):
    """agent_progress without the model and steps, plus the entries it
    looked at (newest first) and the report in full."""
    status, activity, ts, recent, report = agent_end(path)
    if status == "running" and finished:  # an end it doesn't know (e.g. out of output tokens)
        return "done", report_line(report) if report else "finished", ts, recent, report
    return status, activity, ts, recent, report


def agent_end(path):
    """agent_status, without what Claude says about it."""
    try:
        size = path.stat().st_size
    except OSError:
        return "running", "", None, [], ""
    nbytes = AGENT_TAIL_BYTES
    while True:  # more of it while big tool results fill the end
        entries = [e for e in tail_entries(path, size, nbytes) if e["type"] != "last-prompt"]
        recent = entries[:AGENT_TAIL_ENTRIES]
        if len(recent) >= AGENT_TAIL_MIN or nbytes >= size or nbytes >= PEEK_TAIL_MAX:
            break
        nbytes *= 4
    if nbytes >= size and len(entries) <= AGENT_TAIL_ENTRIES:
        # the whole run: what came before its first user entry is a fork's
        # copy of the call that started it, not something it did
        users = [i for i, e in enumerate(recent) if e["type"] == "user"]
        recent = recent[:users[-1] + 1] if users else []
    if not recent:
        return "running", "starting…", None, recent, ""
    ts = to_ms(recent[0].get("timestamp"))
    newest = recent[0]
    if newest["type"] == "user":
        text = message_text(newest.get("message")).strip()
        if text.startswith("[Request interrupted"):
            return "stopped", "interrupted", ts, recent, ""
        origin = newest.get("origin") if isinstance(newest.get("origin"), dict) else {}
        if origin.get("kind") == "coordinator" and text:  # the main chat sent it more to do
            return "running", "reading a message from its chat…", ts, recent, ""
    for e in recent:
        msg, content = blocks_of(e)
        if e["type"] == "user":
            if e is recent[0]:
                continue  # tool results just came back; look at what it ran
            return "running", "thinking…", ts, recent, ""
        if e.get("isApiErrorMessage") is True:
            return "failed", short_text(message_text(msg) or "API error", 90), ts, recent, ""
        uses = [c for c in content if c.get("type") == "tool_use"]
        if uses and uses[-1].get("name") == "SubagentHandback":
            report = (uses[-1].get("input") or {}).get("message")
            report = report if isinstance(report, str) else ""
            return "done", report_line(report), ts, recent, report
        if uses:
            label = tool_intent(uses[-1])
            if e is not recent[0]:
                # results came back: of all its calls (parallel ones), or one still runs
                newest_call = running_calls(recent)[1]
                label = tool_intent(newest_call) if newest_call is not None else f"{label} (thinking about the result)"
            return "running", label, ts, recent, ""
        if msg.get("stop_reason") == "end_turn":
            report = final_answer(recent, e)
            return "done", report_line(report), ts, recent, report
        return "running", "writing…", ts, recent, ""
    return "running", "thinking…", ts, recent, ""


def final_answer(recent, last):
    """The text of an agent's final answer: every text block of the reply
    that ends with entry last (each block is an entry of its own)."""
    msg_id = (last.get("message") or {}).get("id")
    parts = []
    for e in recent[next(i for i, e in enumerate(recent) if e is last):]:
        msg, blocks = blocks_of(e)
        if e["type"] != "assistant" or (e is not last and (msg_id is None or msg.get("id") != msg_id)):
            break
        parts[:0] = [c["text"] for c in blocks if c.get("type") == "text" and isinstance(c.get("text"), str)]
    return "\n\n".join(p for p in parts if p.strip())


def agent_steps(recent):
    """The last AGENT_STEPS tool calls among recent (newest first), oldest first."""
    steps = []
    for e in recent:
        if e["type"] == "assistant":
            steps += [describe_tool(c) for c in reversed(blocks_of(e)[1])
                      if c.get("type") == "tool_use" and c.get("name") != "SubagentHandback"]
            if len(steps) >= AGENT_STEPS:
                break
    return steps[:AGENT_STEPS][::-1]


def agent_task(path):
    """The task an agent was given: its transcript's first prompt (for a
    fork, the directive after Claude's rules for forks), or ""."""
    try:
        with open(path, "rb") as f:
            for n, line in enumerate(f):
                if n >= 50:
                    break
                if not USER_LINE.search(line):
                    continue
                try:
                    e = json.loads(line)
                except (ValueError, RecursionError):
                    continue
                if not isinstance(e, dict) or e.get("type") != "user":
                    continue
                text = message_text(e.get("message"))
                if FORK_BOILERPLATE_END in text:
                    text = re.sub(r"^\s*Your directive:\s*", "", text.split(FORK_BOILERPLATE_END, 1)[1])
                return text.strip()
    except OSError:
        pass
    return ""


def starts_a_run(e):
    """Whether a transcript entry is a prompt that gives an agent work: a user
    entry with text of its own, not a tool result, a system reminder, an
    interruption note or a compaction summary. (Queued messages Claude Code
    adds inside a run are attachments, not user entries.)"""
    if e.get("type") != "user" or e.get("isCompactSummary"):
        return False
    text = message_text(e.get("message")).strip()
    if not text or text.startswith("[Request interrupted"):
        return False
    origin = e.get("origin") if isinstance(e.get("origin"), dict) else {}
    return origin.get("kind") == "coordinator" or bool(not e.get("isMeta") and your_words(text))


AGENT_PENDING_MAX = 64


def agent_runs(path, state=None, offset=0):
    """(first ts, start of its current run, state, offset) of a subagent
    transcript, read from byte offset on with the state of the read before
    ({"idle", "pending", "run"}) so a transcript that grew is read only where
    it did. The run starts at the first prompt, or at a later one that came
    once the agent had stopped (a reply with no tool call waiting, e.g. when
    its chat sent it a message to go on); text added inside a run (a reminder,
    a queued message, a second entry of the first prompt) doesn't restart it."""
    state = state or {"first": None, "run": None, "idle": False, "pending": []}
    pending = set(state["pending"])
    try:
        with open(path, "rb") as f:
            f.seek(offset)
            while True:
                line = f.readline()
                if not line.endswith(b"\n"):  # (the end, or an entry not written whole yet)
                    break
                offset += len(line)
                if not (USER_LINE.search(line) or ASSISTANT_LINE.search(line)):
                    if state["first"] is None:
                        try:
                            state["first"] = to_ms(json.loads(line).get("timestamp"))
                        except (ValueError, AttributeError, RecursionError):
                            pass
                    continue
                try:
                    e = json.loads(line)
                except (ValueError, RecursionError):
                    continue
                if not isinstance(e, dict):
                    continue
                ts = to_ms(e.get("timestamp"))
                if state["first"] is None:
                    state["first"] = ts
                content = e.get("message", {}).get("content") if isinstance(e.get("message"), dict) else None
                blocks = [c for c in content if isinstance(c, dict)] if isinstance(content, list) else []
                if e.get("type") == "assistant":
                    if state["run"] is not None:  # (before its first prompt: a fork's copy of the call that started it)
                        pending.update(c["id"] for c in blocks if c.get("type") == "tool_use" and isinstance(c.get("id"), str))
                        state["idle"] = not pending
                elif e.get("type") == "user":
                    pending.difference_update(c.get("tool_use_id") for c in blocks if c.get("type") == "tool_result")
                    origin = e.get("origin") if isinstance(e.get("origin"), dict) else {}
                    # (a message from its chat is an explicit go-on, even after a call that never got its result:
                    # the agent was killed on it. A plain prompt only counts once the agent has stopped.)
                    if starts_a_run(e) and ts is not None and (
                            state["run"] is None or origin.get("kind") == "coordinator" or (state["idle"] and not pending)):
                        state["run"], state["idle"] = ts, False
                        if origin.get("kind") == "coordinator":
                            pending.clear()
    except OSError:
        pass
    state["pending"] = sorted(pending)[-AGENT_PENDING_MAX:]  # (a real agent never has so many calls waiting)
    return state["first"], state["run"] if state["run"] is not None else state["first"], state, offset


def first_start(a):
    """When an agent row first started: where it sits among its siblings, so a
    resumed agent's row doesn't jump (its "started" is its current run's)."""
    return a.get("firstStarted") or a["started"] or 0


class AgentCache:
    """Remembers each subagent transcript's progress by (size, mtime) between polls,
    so only transcripts that changed are read again."""

    PARENT_RETRY_S = 60  # how soon to look again for a nested agent's parent that wasn't found

    def __init__(self, path):
        self.path = path
        data = own_json(path)
        ok = isinstance(data, dict) and data.get("version") == AGENT_CACHE_VERSION
        self.old = data if ok else {}
        self.old_files = data.get("files", {}) if ok else {}
        self.old_parents = data.get("parents", {}) if ok else {}
        self.files, self.parents, self.changed = {}, {}, not ok
        # Parents looked for in vain (agent id: when), so their siblings'
        # transcripts aren't all read again on every check
        misses = data.get("misses") if ok else None
        self.misses = {k: t for k, t in misses.items() if isinstance(t, (int, float))} if isinstance(misses, dict) else {}
        # What an unfolded agent shows (its task, last steps and report) is
        # kept in a file of its own: older copies of this script (a VS Code
        # extension not updated yet) rewrite agents.json without it.
        self.details_path = path.with_name("agent-details.json")
        details = own_json(self.details_path)
        ok = isinstance(details, dict) and details.get("version") == 1
        self.old_details_data = details if ok else {}
        self.old_details = details.get("files", {}) if ok else {}
        self.details, self.details_changed = {}, not ok
        self.ends = {}  # (chat_ends: a chat's transcript's ends, read once a check)

    def progress(self, transcript, finished=False):
        """(status, activity, last ts, started ts (of its current run), model, {"task", "steps",
        "report"}, first started ts) of a subagent transcript (finished: Claude says it is)."""
        try:
            st = transcript.stat()
        except OSError:
            return "running", "starting…", None, None, None, {"task": "", "steps": [], "report": ""}, None
        key = str(transcript)
        old, old_detail = self.old_files.get(key), self.old_details.get(key)
        fresh = lambda rec, n: isinstance(rec, list) and len(rec) == n and rec[0] == st.st_size and rec[1] == st.st_mtime_ns
        # "running" from before it finished (or from an older copy of this
        # script, which took an agent that died on an API error for one at
        # work) is read again once
        if fresh(old, 11) and fresh(old_detail, 3) and not (finished and old[2] == "running"):
            self.files[key], self.details[key] = old, old_detail
            return (*old[2:7], old_detail[2], old[7])
        status, activity, ts, model, detail = agent_progress(transcript, finished)
        if model is None and old and len(old) == 11:
            model = old[6]  # its newest entries are tool results; the model came earlier
        # what it read of the transcript before, if it only grew (a resume adds a prompt at its end)
        # (transcripts only grow: a file replaced by a larger one at the same path isn't noticed)
        state, offset = (old[9], old[8]) if old and len(old) == 11 and isinstance(old[9], dict) and old[8] <= st.st_size else (None, 0)
        first, started, state, offset = agent_runs(transcript, state, offset)
        known = old_detail[2] if isinstance(old_detail, list) and len(old_detail) == 3 and isinstance(old_detail[2], dict) else {}
        # read again while empty: the first look may come before its first prompt is written
        task = known["task"] if isinstance(known.get("task"), str) and known["task"] else \
            tidy_text(plain_text(agent_task(transcript)), AGENT_TASK_CHARS)
        detail = {"task": task, **detail}
        # (one that ended its turn may still wait for what it runs in the background, session_agents: its shells
        # read from where the last read ended, whatever it does)
        _, shells = read_open_shells(transcript, old[10] if old and len(old) == 11 else None)
        entry = [st.st_size, st.st_mtime_ns, status, activity, ts, started, model, first, offset, state, shells]
        self.changed = self.changed or entry != old
        self.files[key], self.details[key] = entry, [st.st_size, st.st_mtime_ns, detail]
        self.details_changed = True
        return status, activity, ts, started, model, detail, first

    def shells(self, transcript):
        """The background shells a subagent's transcript leaves open (shell_list), as progress read it."""
        entry = self.files.get(str(transcript))
        kept = entry[10] if isinstance(entry, list) and len(entry) == 11 else None
        return shell_list(kept["open"]) if isinstance(kept, dict) and isinstance(kept.get("open"), dict) else []

    def forget_shells(self, transcript, ids):
        """Shells found over elsewhere (its chat's transcript says they ended, or its process ended): not looked
        up again (the read's place stays: the agent's own file isn't read for them again)."""
        entry = self.files.get(str(transcript))
        kept = entry[10] if isinstance(entry, list) and len(entry) == 11 else None
        if isinstance(kept, dict) and isinstance(kept.get("open"), dict) and ids & set(kept["open"]):
            entry[10] = dict(kept, open={k: v for k, v in kept["open"].items() if k not in ids})
            self.changed = True

    def chat_ends(self, main_path, kept_path):
        """shell_ends of a chat's transcript, read once a check (each of its agents asks)."""
        try:
            st = main_path.stat()
            key = (str(main_path), st.st_size, st.st_mtime_ns)
        except OSError:
            return set()
        if key not in self.ends:
            self.ends[key] = shell_ends(main_path, kept_path)
        return self.ends[key]

    def parent(self, agent_dir, agent_id, tool_use_id):
        """Which other agent of the session started this one (nested agents), if any."""
        if agent_id in self.old_parents:
            self.parents[agent_id] = self.old_parents[agent_id]
            return self.parents[agent_id]
        now = time.time()
        if 0 <= now - self.misses.get(agent_id, 0) < self.PARENT_RETRY_S:
            return None
        needle = f'"{tool_use_id}"'.encode()
        for other in agent_dir.glob("agent-*.jsonl"):
            other_id = other.name[len("agent-"):-len(".jsonl")]
            if other_id == agent_id:
                continue
            try:
                if needle in other.read_bytes():
                    self.parents[agent_id] = other_id
                    self.misses.pop(agent_id, None)
                    self.changed = True
                    return other_id
            except OSError:
                continue
        self.misses[agent_id] = int(now)
        self.changed = True
        return None

    def session_agents(self, profile, session_id, alive, since=None):
        """Subagents of one session as counts plus a display-ordered tree, or
        None. since: when the session's process started (ms), if it runs."""
        if not valid_id(session_id):
            return None
        agents = []
        for agent_dir in (profile.path / "projects").glob(f"*/{session_id}/subagents"):
            for meta_path in agent_dir.glob("agent-*.meta.json"):
                meta = read_json(meta_path)
                if not isinstance(meta, dict):
                    continue
                agent_id = meta_path.name[len("agent-"):-len(".meta.json")]
                status, activity, ts, started, model, detail, first = self.progress(agent_dir / f"agent-{agent_id}.jsonl",
                                                                              meta.get("finished") is True)
                # its session ended before it finished, or the process that ran
                # it did (a resumed chat keeps its id, and its agents' folder)
                if status == "running" and (not alive or (since and ts is not None and ts < since)):
                    status = "stopped"
                # one that ended its turn while what it runs in the background still runs: at work, waiting for it
                transcript = agent_dir / f"agent-{agent_id}.jsonl"
                left = self.shells(transcript) if status == "done" and alive else []
                waits = []
                if left:
                    main = agent_dir.parent.parent / f"{session_id}.jsonl"
                    ends = self.chat_ends(main, self.path.parent / "shells" / f"{session_id}.ends.json")
                    waits = shells_waited_for(left, main, None, since, ends)
                    # (the others are over: ended, or from a process before this one)
                    self.forget_shells(transcript, {s["id"] for s in left} - {s["id"] for s in waits})
                if waits:
                    status, activity = "running", waiting_text(waits)
                depth = meta.get("spawnDepth") if isinstance(meta.get("spawnDepth"), int) else 1
                parent = None
                if depth > 1 and isinstance(meta.get("toolUseId"), str):
                    parent = self.parent(agent_dir, agent_id, meta["toolUseId"])
                if started is None:
                    try:
                        started = int(meta_path.stat().st_mtime * 1000)
                    except OSError:
                        pass
                agents.append({
                    "id": agent_id,
                    "parent": parent,
                    "type": str(meta.get("agentType") or "agent"),
                    "description": short_text(meta.get("description") or "", 80),
                    "background": meta.get("requestShape") == "background",
                    "status": status,
                    "activity": activity,
                    "started": started,  # when its current run began: the prompt that began it (Claude's agent list counts so)
                    "firstStarted": first if first != started else None,  # its first start, when a resume began a later run
                    "updated": ts,
                    "model": model,  # e.g. "Haiku 4.5", from its replies
                    "task": detail["task"],  # what it was asked to do
                    "steps": detail["steps"],  # its last tool calls, oldest first
                    "report": detail["report"] if status == "done" else "",  # what it handed back
                    # its calls with no result yet: [{"line", "since"}] (running_calls), only while it runs
                    "running": [{"line": w["line"], "since": w["started"]} for w in waits] if waits
                    else (detail.get("running") or []) if status == "running" else [],
                    "context": detail.get("context"),  # its context now, in tokens (context_size)
                    "toolCalls": None,  # how many tool calls and tokens so far (finish_row)
                    "tokens": None,
                })
        if not agents:
            return None
        counts = {k: sum(a["status"] == k for a in agents) for k in ("running", "done", "stopped", "failed")}
        # Display order: depth-first from the session's own agents, oldest first.
        children = {}
        ids = {a["id"] for a in agents}
        for a in sorted(agents, key=lambda a: (first_start(a), a["id"])):
            children.setdefault(a["parent"] if a["parent"] in ids else None, []).append(a)
        tree = []

        def walk(parent, depth):
            for a in children.get(parent, []):
                tree.append({**a, "depth": depth})
                walk(a["id"], depth + 1)
        walk(None, 0)
        if len(tree) > AGENT_TREE_LIMIT:  # keep every running one, then the newest
            keep = {a["id"] for a in tree if a["status"] == "running"}
            for a in sorted(tree, key=lambda a: -first_start(a)):
                if len(keep) >= AGENT_TREE_LIMIT:
                    break
                keep.add(a["id"])
            tree = [a for a in tree if a["id"] in keep]
        return {**counts, "total": len(agents), "tree": tree}

    def save(self):
        now = time.time()
        data = {"version": AGENT_CACHE_VERSION, "files": self.files, "parents": self.parents,
                "misses": {k: t for k, t in self.misses.items() if 0 <= now - t < CACHE_KEEP_S}}
        kept = keep_unused(self.old, data, ("files", "parents"), now)
        if self.changed or kept or set(self.files) != set(self.old_files):
            try:
                write_json_atomic(self.path, data)
            except OSError:
                pass
        details = {"version": 1, "files": self.details}
        kept = keep_unused(self.old_details_data, details, ("files",), now)
        if self.details_changed or kept or set(self.details) != set(self.old_details):
            try:
                write_json_atomic(self.details_path, details)
            except OSError:
                pass


# ---------------------------------------------------------------- workflows
#
# Claude Code's Workflow tool runs a script that starts subagents in phases.
# A chat keeps each run under its folder, projects/<proj>/<id>/:
# subagents/workflows/<runId>/journal.jsonl (a line per agent call started,
# per result, per failure: no end mark, no times), each agent's
# agent-<id>.jsonl and .meta.json beside it, workflows/scripts/<name>-<runId>.js
# (the script, its `export const meta = {name, description, phases}` first)
# and, once the run ended, workflows/<runId>.json (Claude's snapshot of it: how
# it ended, when it started, how long it ran, its tokens). Claude Code's own
# line for a run ("○ name ━━━── 2/3 · 1h17m · ↓ 911.5k tokens") counts its
# agents done of those started, and its tokens as each agent's newest request,
# both ways (context_size), summed.

WORKFLOW_CACHE_VERSION = 1
WORKFLOWS_LISTED = 5  # a chat's runs listed: every running one, then the newest that ended
WORKFLOW_AGENTS_LISTED = 40  # a run's agents listed: every running one, then the newest
WORKFLOW_SCRIPT_HEAD = 16384  # how much of a run's script is read: its meta comes first
WORKFLOW_SNAPSHOT_MAX = 16 << 20  # a bigger snapshot isn't read (its result can be big): its end counts as done
WORKFLOW_PHASES_MAX = 24
WORKFLOW_KEYS_MAX = 2000  # agent calls a journal is read for (a real run has far fewer)
JOURNAL_LINE_MAX = 65536  # of a longer journal line (a big result), its start is read, the rest skipped
WORKFLOW_RUN = re.compile(r"^wf_[A-Za-z0-9_-]{1,64}$")
WORKFLOW_STATES = {"completed": "done", "failed": "failed", "killed": "stopped", "paused": "stopped"}
# a result's or a failure's start, as Claude writes it (its result, which can be big, is never parsed)
JOURNAL_END_HEAD = re.compile(rb'^\{"type":"(result|failed)","key":"([^"\\]{1,200})","agentId":"([^"\\]{0,100})"')
JS_STRING = r"""('(?:[^'\\\n]|\\.)*'|"(?:[^"\\\n]|\\.)*"|`(?:[^`\\$]|\\.|\$(?!\{))*`)"""
JS_STRING_AT = re.compile(JS_STRING, re.S)
JS_ESCAPES = {"n": "\n", "t": "\t", "r": "\r", "b": "\b", "f": "\f", "v": "\v", "0": "\0", "\n": ""}


def js_string(literal):
    """A JavaScript string literal's text: its quotes off, its escapes read."""
    def unescape(m):
        c = m.group(1)
        if c[0] in "ux" and len(c) > 1:
            try:
                return chr(int(c[2:-1] if c[1] == "{" else c[1:], 16))
            except ValueError:
                return c
        return JS_ESCAPES.get(c, c)
    return re.sub(r"\\(u\{[0-9a-fA-F]{1,6}\}|u[0-9a-fA-F]{4}|x[0-9a-fA-F]{2}|.)", unescape, literal[1:-1], flags=re.S)


def js_closing(text, start):
    """Where the bracket at start closes in JavaScript source (strings and
    comments passed over), or -1."""
    depth, i, n = 0, start, len(text)
    while i < n:
        c = text[i]
        if c in "'\"`":
            m = JS_STRING_AT.match(text, i)
            if not m:
                return -1
            i = m.end()
            continue
        if text.startswith("//", i):
            j = text.find("\n", i)
            i = n if j < 0 else j
            continue
        if text.startswith("/*", i):
            j = text.find("*/", i + 2)
            i = n if j < 0 else j + 2
            continue
        if c in "[{(":
            depth += 1
        elif c in "]})":
            depth -= 1
            if depth == 0:
                return i
        i += 1
    return -1


def workflow_meta(text):
    """(name, description, [[title, detail]]) of a workflow script's
    `export const meta = {…}`, a literal read without running it ("" and []
    for what it doesn't say)."""
    m = re.search(r"\bmeta\s*=\s*\{", text)
    if not m:
        return "", "", []
    start = m.end() - 1
    end = js_closing(text, start)
    body = text[start:end + 1] if end > 0 else text[start:]
    phases = []
    p = re.search(r"\bphases\s*:\s*\[", body)
    if p:
        a = p.end() - 1
        b = js_closing(body, a)
        block = body[a:b + 1] if b > 0 else body[a:]
        body = body[:p.start()] + (body[b + 1:] if b > 0 else "")
        i = 1
        while len(phases) < WORKFLOW_PHASES_MAX:
            o = block.find("{", i)
            c = js_closing(block, o) if o >= 0 else -1
            if c < 0:
                break
            item = block[o:c + 1]
            title = re.search(r"\btitle\s*:\s*" + JS_STRING, item, re.S)
            detail = re.search(r"\bdetail\s*:\s*" + JS_STRING, item, re.S)
            if title:
                phases.append([short_text(js_string(title.group(1)), 60),
                               short_text(js_string(detail.group(1)), 200) if detail else ""])
            i = c + 1
    name = re.search(r"\bname\s*:\s*" + JS_STRING, body, re.S)
    description = re.search(r"\bdescription\s*:\s*" + JS_STRING, body, re.S)
    return (short_text(js_string(name.group(1)), 80) if name else "",
            short_text(js_string(description.group(1)), 300) if description else "", phases)


def journal_record(calls, line, whole):
    """One journal line into calls ({key: [agent id, label, phase, "started" |
    "done" | "failed"]}, in the order they first started); whole: the line
    read whole (else only its start, of a big result)."""
    m = JOURNAL_END_HEAD.match(line)
    if m:
        kind, key, agent = m.group(1).decode(), m.group(2).decode("utf-8", "replace"), m.group(3).decode("utf-8", "replace")
        rec = {}
    elif whole:
        try:
            rec = json.loads(line)
        except (ValueError, RecursionError):
            return
        if not isinstance(rec, dict):
            return
        kind, key, agent = rec.get("type"), rec.get("key"), rec.get("agentId")
    else:
        return
    if kind not in ("started", "result", "failed") or not isinstance(key, str) or not isinstance(agent, str):
        return
    call = calls.get(key)
    if call is None and len(calls) >= WORKFLOW_KEYS_MAX:
        return
    if kind == "started":
        label, phase = rec.get("label"), rec.get("phase")
        # (started again: a retry of the same call, by a new agent; it keeps its place)
        calls[key] = [agent, short_text(label, 80) if isinstance(label, str) else "",
                      short_text(phase, 60) if isinstance(phase, str) else "", "started"]
    elif call is None:  # (a result with no start: a skipped call)
        calls[key] = [agent, "", "", "done" if kind == "result" else "failed"]
    else:
        call[0] = agent or call[0]
        call[3] = "done" if kind == "result" else "failed"


def read_journal(path, calls, offset):
    """A run's journal read from byte offset on into calls (journal_record):
    the offset it got to. Of a long line only its start is read."""
    try:
        f = open(path, "rb")
    except OSError:
        return offset
    with f:
        f.seek(offset)
        while True:
            line = f.readline(JOURNAL_LINE_MAX)
            whole = line.endswith(b"\n")
            if not whole:
                if len(line) < JOURNAL_LINE_MAX:
                    break  # (the end, or a line not written whole yet)
                while True:  # (a big result: on to its end)
                    more = f.readline(JOURNAL_LINE_MAX)
                    if more.endswith(b"\n") or len(more) < JOURNAL_LINE_MAX:
                        break
                if not more.endswith(b"\n"):
                    break
            offset = f.tell()
            journal_record(calls, line, whole)
    return offset


def workflow_snapshot(path):
    """What Claude's snapshot of a run that ended says: {"state", "startedAt",
    "endedAt", "tokens", "done", "failed", "total", "name", "phases"}, or
    None (none, or too big to read)."""
    data = read_json(path, WORKFLOW_SNAPSHOT_MAX)
    if not isinstance(data, dict):
        return None
    status = data.get("status")
    state = WORKFLOW_STATES.get(status) if isinstance(status, str) else None
    state = state or ("failed" if data.get("error") else "done")
    started = to_ms(data.get("startTime")) or to_ms(data.get("timestamp"))
    took = data.get("durationMs")
    took = took if isinstance(took, (int, float)) and not isinstance(took, bool) and took >= 0 else None
    ended = started + int(took) if started is not None and took is not None else to_ms(data.get("timestamp"))
    rows = {}  # (an agent's newest row: Claude keeps one per agent, by its index)
    progress = data.get("workflowProgress")
    for r in progress if isinstance(progress, list) else []:
        if isinstance(r, dict) and r.get("type") == "workflow_agent":
            rows[repr(r.get("index"))] = r
    count = data.get("agentCount")
    count = count if isinstance(count, int) and not isinstance(count, bool) else 0
    tokens = data.get("totalTokens")
    phases = data.get("phases")
    return {
        "state": state, "startedAt": started, "endedAt": ended,
        "tokens": tokens if isinstance(tokens, int) and not isinstance(tokens, bool) else None,
        "done": sum(r.get("state") == "done" for r in rows.values()),
        "failed": sum(r.get("state") == "error" for r in rows.values()),
        "total": max(count, len(rows)),
        "name": short_text(data["workflowName"], 80) if isinstance(data.get("workflowName"), str) else "",
        "phases": [[short_text(p["title"], 60), short_text(p["detail"], 200) if isinstance(p.get("detail"), str) else ""]
                   for p in (phases if isinstance(phases, list) else [])[:WORKFLOW_PHASES_MAX]
                   if isinstance(p, dict) and isinstance(p.get("title"), str)],
    }


def same_phase(a, b):
    """Whether two phase names are one phase, as Claude Code matches them: the
    same whatever the case, or one the other's start."""
    a, b = a.lower().strip(), b.lower().strip()
    if not a or not b:
        return a == b
    return a == b or a.startswith(b) or b.startswith(a)


def workflow_phases(declared, rows, running):
    """A run's phases ([{"title", "detail", "state", "done", "failed",
    "running", "total"}]): the script's, in its order, then any other an agent
    names; and the one it's on (the last with an agent at work, else the last
    with agents; "" for none). running: whether the run still runs."""
    phases = [{"title": t, "detail": d, "done": 0, "failed": 0, "running": 0, "total": 0} for t, d in declared]
    for r in rows:
        name = r["phase"] or "Agents"
        phase = next((p for p in phases if same_phase(p["title"], name)), None)
        if phase is None:
            if len(phases) >= WORKFLOW_PHASES_MAX:
                phase = phases[-1]
            else:
                phase = {"title": name, "detail": "", "done": 0, "failed": 0, "running": 0, "total": 0}
                phases.append(phase)
        r["phase"] = phase["title"]
        phase["total"] += 1
        if r["status"] in ("done", "failed", "running"):
            phase[r["status"]] += 1
    for p in phases:
        p["state"] = ("waiting" if not p["total"] else "running" if p["running"]
                      else ("failed" if p["failed"] else "done") if p["done"] + p["failed"] == p["total"]
                      else "running" if running else "stopped")
    now = [p for p in phases if p["running"]] or [p for p in phases if p["total"]]
    return phases, now[-1]["title"] if now else ""


class WorkflowCache:
    """Remembers what each workflow run's files said, by their (size, mtime),
    between checks: a journal is read on from where it was, a script's meta
    and a run's snapshot once, and a run that ended is kept whole, so a check
    whose files didn't change reads nothing (each agent's transcript goes
    through the AgentCache, which reads one again only once it changed)."""

    def __init__(self, path):
        self.path = path
        data = own_json(path)
        ok = isinstance(data, dict) and data.get("version") == WORKFLOW_CACHE_VERSION
        self.old = data if ok else {}
        self.old_runs = data["runs"] if ok and isinstance(data.get("runs"), dict) else {}
        self.runs, self.changed = {}, not ok

    def session_workflows(self, chat_dir, agents, alive, since, now_ms, keep_ms):
        """A chat's workflow runs (chat_dir: projects/<proj>/<id>): {"running",
        "total", "runs": [run]} or None. Every running one, and those that ended
        within keep_ms (the newest WORKFLOWS_LISTED of them all listed).
        agents: the AgentCache; alive, since: as session_agents."""
        try:
            dirs = [d for d in (chat_dir / "subagents" / "workflows").iterdir() if WORKFLOW_RUN.match(d.name)]
        except OSError:
            return None
        runs, kept_from = [], now_ms - keep_ms
        for d in dirs:
            try:
                run = self.run(d, chat_dir, agents, alive, since, kept_from)
            except OSError:
                continue
            if run is None:
                continue
            if run["state"] == "running" or (run["endedAt"] or 0) >= kept_from:
                runs.append(run)
            else:  # (one that ended before: only what tells it did, so the cache doesn't keep old runs whole)
                was = self.runs[str(d)]
                self.runs[str(d)] = {"jsig": was["jsig"], "ssig": was["ssig"], "endedAt": run["endedAt"]}
                self.changed = True
        if not runs:
            return None
        runs.sort(key=lambda r: (r["state"] != "running", -(r["startedAt"] or 0), r["id"]))
        running = sum(r["state"] == "running" for r in runs)
        return {"running": running, "total": len(runs), "runs": runs[:max(WORKFLOWS_LISTED, running)]}

    def run(self, run_dir, chat_dir, agents, alive, since, kept_from=None):
        """One run, as session_workflows lists it (OSError: no journal), or
        None for one that ended before kept_from (ms) and didn't change since."""
        key, run_id = str(run_dir), run_dir.name
        old = self.old_runs.get(key)
        st = (run_dir / "journal.jsonl").stat()
        jsig = [st.st_size, st.st_mtime_ns]
        snap_path = chat_dir / "workflows" / f"{run_id}.json"
        try:
            sst = snap_path.stat()
            ssig = [sst.st_size, sst.st_mtime_ns]
        except OSError:
            ssig = None
        if isinstance(old, dict) and isinstance(old.get("endedAt"), int) and kept_from is not None \
                and old["endedAt"] < kept_from and old.get("jsig") == jsig and old.get("ssig") == ssig:
            self.runs[key] = old
            return None
        old = old if isinstance(old, dict) and isinstance(old.get("calls"), dict) else None
        final = old.get("final") if old else None
        if isinstance(final, dict) and old.get("jsig") == jsig and old.get("ssig") == ssig:
            # ended, and nothing of it changed since: as it was (one its chat's process left behind, until that
            # chat, back, works on it)
            if ssig is not None or not (alive and (since is None or (final.get("updatedAt") or 0) >= since)):
                self.runs[key] = old
                return final
        entry = old or {}
        calls, offset = entry.get("calls") or {}, entry.get("offset")
        if not isinstance(offset, int) or offset > st.st_size:  # (a journal only grows: one that didn't is read anew)
            calls, offset = {}, 0
        if entry.get("jsig") != jsig:
            offset = read_journal(run_dir / "journal.jsonl", calls, offset)
        # the script's meta, read again only when it changed (an edit before a resume)
        script = entry.get("script") if isinstance(entry.get("script"), list) and len(entry.get("script")) == 6 else None
        scripts = chat_dir / "workflows" / "scripts"
        if script:
            found = scripts / script[0]
        else:
            found = next(iter(sorted(scripts.glob(f"*-{run_id}.js"))), None) if scripts.is_dir() else None
        script_ms = None
        if found is not None:
            try:
                fst = found.stat()
                script_ms = int(fst.st_mtime * 1000)
                if not script or script[1:3] != [fst.st_size, fst.st_mtime_ns]:
                    head = read_plain(found, WORKFLOW_SCRIPT_HEAD, head=True)
                    meta = workflow_meta(head.decode("utf-8", "replace")) if head is not None else ("", "", [])
                    script = [found.name, fst.st_size, fst.st_mtime_ns, *meta]
            except OSError:
                script = None
        snap = entry.get("snap") if entry.get("ssig") == ssig and "snap" in entry else (
            workflow_snapshot(snap_path) if ssig is not None else None)
        snap = snap if isinstance(snap, dict) else None
        ended = snap is not None
        rows = []
        for call in calls.values():
            agent_id, label, phase, said = call[:4]
            if agent_id and AGENT_ID.match(agent_id) and not (label and phase) and len(call) == 4:
                meta = read_json(run_dir / f"agent-{agent_id}.meta.json")
                meta = meta if isinstance(meta, dict) else {}
                call[1] = label or short_text(str(meta.get("description") or ""), 80)
                call[2] = phase or short_text(str(meta.get("workflowPhase") or ""), 60)
                call.append(str(meta["model"]).capitalize() if isinstance(meta.get("model"), str) and meta["model"] else "")
                label, phase = call[1], call[2]
            if agent_id and AGENT_ID.match(agent_id):
                status, activity, ts, started, model, detail, first = agents.progress(
                    run_dir / f"agent-{agent_id}.jsonl", said == "done")
            else:  # (a call skipped: no agent ran it)
                status, activity, ts, started, model, detail, first = "done", "skipped", None, None, None, {}, None
            status = "done" if said == "done" else "failed" if said == "failed" else status
            rows.append({
                "id": agent_id, "parent": None, "depth": 0, "type": "", "description": label or agent_id, "phase": phase,
                "status": status, "activity": activity, "started": started,
                "firstStarted": first if first != started else None, "updated": ts,
                "model": model or (call[4] if len(call) > 4 else "") or None,
                "steps": detail.get("steps") or [], "running": (detail.get("running") or []) if status == "running" else [],
                "context": detail.get("context"),
            })
        last = max([st.st_mtime_ns // 1_000_000] + [r["updated"] for r in rows if r["updated"]])
        state = snap["state"] if ended else "running"
        if state == "running" and (not alive or (since and last < since)):
            state = "stopped"  # (its chat's process ended before it did, or a process before this one ran it)
        if state != "running":
            for r in rows:
                if r["status"] == "running":
                    r["status"], r["running"] = "stopped", []
        starts = [t for t in [script_ms] + [r["firstStarted"] or r["started"] for r in rows] if t]
        started_at = (snap or {}).get("startedAt") or (min(starts) if starts else last)
        declared = (script[5] if script else []) or (snap or {}).get("phases") or []
        phases, now = workflow_phases(declared, rows, state == "running")
        contexts = [r["context"] for r in rows if isinstance(r["context"], int)]
        listed = rows
        if len(rows) > WORKFLOW_AGENTS_LISTED:  # every running one, then the newest
            keep = {id(r) for r in rows if r["status"] == "running"}
            for r in sorted(rows, key=lambda r: -(r["started"] or 0)):
                if len(keep) >= WORKFLOW_AGENTS_LISTED:
                    break
                keep.add(id(r))
            listed = [r for r in rows if id(r) in keep]
        run = {
            "id": run_id,
            "name": (script[3] if script else "") or (snap or {}).get("name") or run_id,
            "description": script[4] if script else "",
            "state": state,  # running, done, failed or stopped
            "startedAt": started_at,
            "endedAt": None if state == "running" else ((snap or {}).get("endedAt") or last),
            "updatedAt": last,  # its newest step
            # its tokens as Claude Code's line counts them: each agent's newest request, summed (Claude's own, once it ended)
            "tokens": snap["tokens"] if ended and snap["tokens"] is not None else (sum(contexts) if contexts else None),
            # its agents done of those started, as Claude Code's line counts them, and those that failed
            "done": snap["done"] if ended else sum(r["status"] == "done" for r in rows),
            "failed": snap["failed"] if ended else sum(r["status"] == "failed" for r in rows),
            "total": snap["total"] if ended else len(rows),
            "phase": now,  # the phase it's on (the last one it got to, once it ended)
            "phases": phases,
            "agents": listed,  # as session_agents' tree (no task or report: its whole run has them), each with its phase
            "agentsLeft": len(rows) - len(listed),
        }
        self.runs[key] = {"jsig": jsig, "ssig": ssig, "offset": offset, "calls": calls, "script": script,
                          "snap": snap, "final": run if state != "running" else None}
        self.changed = self.changed or self.runs[key] != old
        return run

    def save(self):
        now = time.time()
        data = {"version": WORKFLOW_CACHE_VERSION, "runs": self.runs}
        kept = keep_unused(self.old, data, ("runs",), now)
        if self.changed or kept or set(self.runs) != set(self.old_runs):
            try:
                write_json_atomic(self.path, data)
            except OSError:
                pass


# ---------------------------------------------------------------- a subagent's whole run, to read
#
# Claude Code has no way to open a subagent from outside (its terminal shows
# an agent's run when you pick it with the keys, VS Code's link only opens
# chats), and a subagent isn't a chat you can resume. So the widget renders
# its transcript as Markdown: the task, every step (its text, each tool call
# with its input and the start of its result, messages the main chat sent it)
# and its report.

AGENT_ID = re.compile(r"^[A-Za-z0-9_-]{1,100}$")
RUN_RESULT_LINES = 25
RUN_RESULT_CHARS = 2500
RUN_INPUT_LINES = 40
RUN_INPUT_CHARS = 4000
RUN_THINKING_CHARS = 2000


def fenced(text, lang=""):
    """text as a fenced code block, with a fence longer than any run of backticks in it."""
    longest = max([len(m) for m in re.findall(r"`{3,}", text)] + [2])
    mark = "`" * (longest + 1)
    return f"{mark}{lang}\n{text.rstrip()}\n{mark}"


def code_span(text):
    """text as inline code, with more backticks around it than in it."""
    text = str(text)
    ticks = "`" * (max([len(m) for m in re.findall(r"`+", text)] + [0]) + 1)
    pad = " " if text.startswith("`") or text.endswith("`") else ""
    return f"{ticks}{pad}{text}{pad}{ticks}"


FENCE_LINE = re.compile(r"^ {0,3}(`{3,}|~{3,})")


def closed_fences(markdown):
    """Claude's Markdown with a code block it left open closed at its end (a
    reply cut off mid-block), so the rest of the page stays Markdown."""
    open_fence = None
    for line in markdown.splitlines():
        m = FENCE_LINE.match(line)
        if not m:
            continue
        mark = m.group(1)
        if open_fence is None:
            open_fence = mark
        elif mark[0] == open_fence[0] and len(mark) >= len(open_fence) and not line.strip()[len(mark):].strip():
            open_fence = None
    return markdown if open_fence is None else f"{markdown}\n{open_fence}"


def clipped(text, lines, chars):
    """(the start of text: at most lines lines and chars characters, a note
    on what was left out or "")."""
    text = text.rstrip()
    all_lines = text.splitlines()
    kept = "\n".join(all_lines[:lines])[:chars].rstrip()
    if len(kept) >= len(text):
        return text, ""
    rest = len(all_lines) - len(kept.splitlines())
    return kept, (f"… {rest} more line{'s' if rest != 1 else ''}" if rest > 0 else "… cut short")


def clipped_block(text, lines, chars, lang=""):
    kept, note = clipped(text, lines, chars)
    return fenced(kept, lang) + (f"\n*{note}*" if note else "")


def quoted(text):
    return "\n".join("> " + line if line.strip() else ">" for line in text.strip().splitlines())


def clock(ms, with_day=False):
    if ms is None:
        return ""
    return datetime.fromtimestamp(ms / 1000).strftime("%Y-%m-%d %H:%M" if with_day else "%H:%M:%S")


def spoken_duration(ms):
    """2h 5m, 3m 12s, 40s"""
    s = max(0, int(ms // 1000))
    if s >= 3600:
        return f"{s // 3600}h {s % 3600 // 60}m"
    return f"{s // 60}m {s % 60}s" if s >= 60 else f"{s}s"


def token_count(n):
    """45.2k, 1.3M (by what it rounds to: 999,960 is 1.0M, not 1000.0k)"""
    return f"{n / 1e6:.1f}M" if n >= 999_950 else f"{n / 1e3:.1f}k" if n >= 1e3 else str(n)


def tool_call_md(block):
    """A tool call: its name and what it was asked, in Markdown."""
    name = block.get("name") or "tool"
    inp = block.get("input") if isinstance(block.get("input"), dict) else {}
    shown = name.split("__", 2)[-1] if name.startswith("mcp__") else name
    head = f"**▸ {shown}**"
    if name == "Bash":
        desc = f" · {inp['description']}" if isinstance(inp.get("description"), str) else ""
        return f"{head}{desc}\n\n" + clipped_block(str(inp.get("command", "")), RUN_INPUT_LINES, RUN_INPUT_CHARS, "bash")
    path = next((inp[k] for k in ("file_path", "notebook_path") if isinstance(inp.get(k), str)), None)
    if name in ("Edit", "MultiEdit") and path:
        edits = inp.get("edits") if isinstance(inp.get("edits"), list) else [inp]
        diff = "\n\n".join(
            "\n".join(["- " + l for l in str(e.get("old_string", "")).splitlines()]
                      + ["+ " + l for l in str(e.get("new_string", "")).splitlines()])
            for e in edits if isinstance(e, dict))
        return f"{head} {code_span(path)}\n\n" + clipped_block(diff, RUN_INPUT_LINES, RUN_INPUT_CHARS, "diff")
    if name == "Write" and path:
        return f"{head} {code_span(path)}\n\n" + clipped_block(str(inp.get("content", "")), RUN_INPUT_LINES, RUN_INPUT_CHARS)
    if name == "Agent":
        what = " · ".join(str(inp[k]) for k in ("subagent_type", "description") if isinstance(inp.get(k), str))
        prompt = clipped(str(inp.get("prompt", "")), RUN_INPUT_LINES, RUN_INPUT_CHARS)
        return f"{head}{' · ' + what if what else ''}\n\n" + quoted(prompt[0] + (f"\n\n*{prompt[1]}*" if prompt[1] else ""))
    if path:
        return f"{head} {code_span(path)}"
    simple = {k: v for k, v in inp.items() if isinstance(v, (str, int, float, bool))}
    if len(simple) == len(inp) and len(inp) <= 3 and all(len(str(v)) <= 120 and "\n" not in str(v) for v in inp.values()):
        return head + "".join(f" · {k}: {code_span(v)}" for k, v in inp.items())
    return f"{head}\n\n" + clipped_block(json.dumps(inp, indent=2, ensure_ascii=False), RUN_INPUT_LINES, RUN_INPUT_CHARS, "json")


def tool_result_md(block):
    """A tool's result (the start of it), in Markdown."""
    content = block.get("content")
    if isinstance(content, list):
        parts = []
        for c in content:
            if isinstance(c, dict) and c.get("type") == "text" and isinstance(c.get("text"), str):
                parts.append(c["text"])
            elif isinstance(c, dict) and c.get("type") == "image":
                parts.append("(an image)")
        content = "\n".join(parts)
    text = content if isinstance(content, str) else ""
    label = "Error" if block.get("is_error") else "Result"
    if not text.strip():
        return f"*{label}: nothing*"
    return f"*{label}:*\n\n" + clipped_block(text, RUN_RESULT_LINES, RUN_RESULT_CHARS)


def agent_run_markdown(path, meta, parent_name="", cwd="", home=None):
    """(title, Markdown) of a subagent's whole run, from its transcript."""
    status, activity, last_ts, recent, report = agent_status(path, meta.get("finished") is True)
    title = short_text(meta.get("description") or meta.get("agentType") or "Subagent", 80)
    steps, task, tools, started, model = [], None, 0, None, transcript_model(recent)
    tokens = new_stats()
    try:
        f = open(path, "rb")
    except OSError:
        return title, f"# {title}\n\nIts transcript can't be read."
    with f:
        for line in f:
            if not (USER_LINE.search(line) or ASSISTANT_LINE.search(line)):
                continue
            try:
                e = json.loads(line)
            except (ValueError, RecursionError):
                continue
            if not isinstance(e, dict) or e.get("type") not in ("user", "assistant"):
                continue
            if task is None and e["type"] == "assistant":
                continue  # a fork's copy of the call that started it
            fold_stats(tokens, e)
            ts = to_ms(e.get("timestamp"))
            started = started if started is not None else ts
            msg, blocks = blocks_of(e)
            if e["type"] == "user":
                if task is None:  # its first prompt: the task
                    task = message_text(msg)
                    if FORK_BOILERPLATE_END in task:
                        task = re.sub(r"^\s*Your directive:\s*", "", task.split(FORK_BOILERPLATE_END, 1)[1])
                    continue
                for c in blocks:
                    if c.get("type") == "tool_result":
                        steps.append(tool_result_md(c))
                text = message_text(msg).strip()
                origin = e.get("origin") if isinstance(e.get("origin"), dict) else {}
                if origin.get("kind") != "coordinator":
                    text = "" if e.get("isMeta") else your_words(text)
                if text:
                    steps.append(f"**{clock(ts)} · Message from the main chat**\n\n" + quoted(text))
                continue
            for c in blocks:
                kind = c.get("type")
                if kind == "text" and isinstance(c.get("text"), str) and c["text"].strip():
                    steps.append(f"**{clock(ts)} · Claude**\n\n{closed_fences(c['text'].strip())}")
                elif kind == "thinking" and isinstance(c.get("thinking"), str) and c["thinking"].strip():
                    thought, note = clipped(c["thinking"], 10 ** 6, RUN_THINKING_CHARS)
                    steps.append(quoted(f"*Thinking:* {thought}" + (f" *{note}*" if note else "")))
                elif kind == "tool_use" and c.get("name") != "SubagentHandback":
                    tools += 1
                    steps.append(f"{clock(ts)} " + tool_call_md(c))
    summary = stats_summary(tokens)
    facts = [f"{meta.get('agentType') or 'agent'} agent"]
    if model:
        facts.append(model)
    if meta.get("requestShape") == "background":
        facts.append("in the background")
    if status == "done":
        facts.append(f"done after {spoken_duration((last_ts or 0) - (started or 0))}" if started and last_ts else "done")
    elif status == "failed":
        facts.append(f"failed: {activity}")
    elif status == "stopped":
        facts.append("stopped")
    else:
        facts.append(f"not finished · last step: {activity}" if activity else "not finished")
    facts.append(f"{tools} tool call{'s' if tools != 1 else ''}")
    if summary and summary["tokens"]["total"]:
        facts.append(f"{token_count(summary['tokens']['total'])} tokens")
    where = [f"A subagent of “{parent_name}”" if parent_name else "A subagent"]
    if cwd:
        where.append(f"in {short_path(cwd, home) if home else cwd}")
    if started:
        where.append(f"started {clock(started, with_day=True)}")
    out = [f"# {title}", " · ".join(facts), " · ".join(where),
           "## Task", (task or "").strip() or "*(none recorded)*", "## Steps"]
    out += steps or ["*None yet.*"]
    out.append("## Report")
    if status == "done":
        out.append(closed_fences(report.strip()) or "*It finished without a report.*")
    elif status in ("failed", "stopped"):
        out.append("*None: it " + ("ended on an error" if status == "failed" else "was interrupted") + " before it had one.*")
    else:
        out.append(f"*None yet: it hadn't finished at {clock(int(time.time() * 1000))} (or its chat stopped it). "
                   "Open it again for what it has done since.*")
    out.append(f"---\n*Transcript: {code_span(path)}*")
    return title, "\n\n".join(part for part in out if part) + "\n"


def find_agent_transcript(profiles, chat_id, agent_id, profile_key=None):
    """(profile, transcript) of a chat's subagent, or (None, None)."""
    if not (isinstance(chat_id, str) and AGENT_ID.match(chat_id) and isinstance(agent_id, str) and AGENT_ID.match(agent_id)):
        return None, None
    for p in sorted(profiles, key=lambda p: p.key != profile_key):
        for path in p.path.glob(f"projects/*/{chat_id}/subagents/agent-{agent_id}.jsonl"):
            return p, path
        # (one of a workflow's agents: in its run's folder)
        for path in p.path.glob(f"projects/*/{chat_id}/subagents/workflows/wf_*/agent-{agent_id}.jsonl"):
            return p, path
    return None, None


def agent_run(home, extra_dirs, chat_id, agent_id, profile_key=None):
    """(ok, message, title, Markdown) of a chat's subagent (agent_run_markdown)."""
    profiles = discover_profiles(home, extra_dirs)
    profile, path = find_agent_transcript(profiles, chat_id, agent_id, profile_key)
    if path is None:
        return False, "Can't find that subagent's transcript", None, None
    meta = read_json(path.with_name(f"agent-{agent_id}.meta.json"))
    folder = next(d for d in path.parents if d.name == "subagents")  # (a workflow's agents are a level or two deeper)
    parent = folder.parent.parent / f"{chat_id}.jsonl"
    try:
        name, cwd, _ = read_chat_info(parent, parent.stat().st_size)
    except OSError:
        name, cwd = "", ""
    title, markdown = agent_run_markdown(path, meta if isinstance(meta, dict) else {}, name, cwd, home)
    return True, f"The run of “{title}”", title, markdown


# ---------------------------------------------------------------- what a chat is doing, and what it changed
#
# A peek at a chat without switching to it, from the end of its transcript:
# its newest step (a tool call, thinking, writing), your last prompt and
# Claude's last reply. Each content block of a reply is an entry of its own,
# all with the reply's message id. Also from there (as Claude Code 2.1.304
# writes them):
#   - Claude's recap of the chat: a `system` record of subtype `away_summary`,
#     written when you come back to a chat after a while ("You asked …; Next
#     step: …"; /config turns them off). It counts while nothing was said
#     after it.
#   - the permission mode (default, plan, auto, acceptEdits, …): the newest
#     `permission-mode` record, or the one your last prompt carries.
#   - whether ultracode is on (2.1.312: /effort's ultracode, /ultracode on):
#     the newest `attachment` record of type ultra_effort_enter (on) or
#     ultra_effort_exit (off), which Claude adds with your next prompt.
#   - the chat's slug: its plan, if it made one, is <cfg>/plans/<slug>.md.
#   - what stopped it: a reply that is an API error saying a usage limit was
#     hit ("You've hit your session limit · resets 7:10pm (UTC)",
#     the limit named as Claude names each plan window), the login expired,
#     the request was blocked before it reached Anthropic's API (a network
#     block) or Claude Code is too old for the model (stopped_by).
#
# The files it changed: before a chat first edits a file, Claude backs it up
# as <cfg>/file-history/<session id>/<name>@v<n> and records that in the
# transcript (a `file-history-delta`, or in older versions a
# `file-history-snapshot` update); a backup name of null means the file
# didn't exist yet. Each of your prompts gets a `file-history-snapshot` with
# every tracked file's backup as of that prompt, which is where the last turn
# started. Changes made with Bash (sed, scripts) aren't tracked, and a file a
# chat edited with no backup on record (e.g. in a subagent) is compared with
# git's HEAD (jump.py --changes).

PEEK_TAIL_BYTES = 262144
PEEK_TAIL_MAX = 4 << 20  # the last lines can be big tool results
PEEK_REPLY_CHARS = 1500
PEEK_PROMPT_CHARS = 300
PEEK_LINE = re.compile(rb'"type":\s*"(?:user|assistant|last-prompt)"')
PEEK_MORE_LINE = re.compile(rb'"type":\s*"(?:user|assistant|last-prompt|system|permission-mode)"')
ULTRA_LINE = re.compile(rb'"type":\s*"ultra_effort_(?:enter|exit)"')  # (of all attachments, only these are read)
PEEK_ADDED = ("recap", "mode", "slug", "stopped", "ultracode", "model", "usage", "turnEnded",  # a cached peek without them (an older copy's) is read again
              "stopRule", "recapRule")
RECAP_RULE = 2  # the peek's "recapRule": 2, its recap read without either note (RECAP_NOTE); a cached peek of a lower one is read again
STOP_RULE = 2  # the peek's "stopRule": the stops stopped_by knows (2: the network block, Claude Code too old); a cached peek of a lower one is read again
RECAP_NOTE = re.compile(r"\((?:disable|turn off) recaps in /config\)\s*$")   # (2.1.326 on: "turn off")
# Claude's names for the plan windows in "You've hit your … limit" (its
# rate-limit types: five_hour is the session limit, the 5-hour limit since
# Claude Code 2.1.312)
LIMIT_NAMES = (("session limit", "five_hour"), ("5-hour limit", "five_hour"), ("weekly limit", "seven_day"),
               ("Opus limit", "seven_day_opus"), ("Sonnet limit", "seven_day_sonnet"),
               ("Fable limit", "seven_day_overage_included"))
LIMIT_STARTS = ("You've hit your ", "You've reached your ")
OUT_OF_USAGE = ("You're out of usage credits", "Your org is out of usage")
LOGIN_ENDED = ("Login expired", "OAuth token revoked", "Anthropic profile login expired", "Not logged in", "Invalid API key")
# (the API refused the login: Claude Code writes its 401 as "API Error: 401 …", "Please run /login · API Error: 401 …" before)
LOGIN_REFUSED = re.compile(r"^(?:Please run /login · )?API Error: 401\b|\bOAuth token has expired\b")
# The request was blocked before it reached Anthropic's API: the firewall in front of it (Cloudflare) refused the network
# it came from (an unsupported region, a VPN, proxy or hosting network), and signing in again changes nothing. Claude Code
# 2.1.334 and later say so (apiError "network_edge_blocked", in these words); before, or where its check misses it, the
# 403 names Cloudflare's block page and is filed as a login ("Please run /login · API Error: 403 Attention Required! |
# Cloudflare", its job's needs "login required — run /login").
NETWORK_BLOCKED = "API Error: Request blocked before it reached Anthropic's API"
CLOUDFLARE_403 = re.compile(r"\bAPI Error: 403\b.*(?:cloudflare|Attention Required!|Sorry, you have been blocked"
                            r"|Just a moment\.\.\.|error code:? ?1\d{3}\b)", re.I)
# The API refused this Claude Code for the model (a 400, apiError "claude_code_version_too_old"): only `claude update`
# helps, a retry can't (Claude Code's own rule of 2.1.337, with the words of an older one)
TOO_OLD = re.compile(r"\bClaude Code (?:\S+ does not support this model; version \S+ or newer is required"
                     r"|version \S+ or newer is required|\S+ is older than the minimum version required by your organization"
                     r"|\S+ or later is required for your organization)")
PLAN_SLUG = re.compile(r"^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$")  # a plan's file name (<slug>.md)
EDIT_TOOLS = ("Edit", "Write", "MultiEdit", "NotebookEdit")
EDIT_LINE = re.compile(rb'"name":\s*"(?:Edit|Write|MultiEdit|NotebookEdit)"')
RESULT_ID = re.compile(rb'"tool_use_id":\s*"([^"\\]+)"')  # (a gateway to another model can make long ids)
SESSION_ID_FIELD = re.compile(rb'"sessionId":\s*"([0-9A-Za-z_-]{1,80})"')
EDITS_WAITING = 200  # edit calls without a result yet that are kept, the newest
EDIT_RECORDS = "done:"  # before the key of a transcript's kept edits (file_key): older copies count a refused edit too
CHANGES_LISTED = 12  # file names a row carries (its tooltip lists them)
CHAT_CACHE_VERSION = 1  # its records got "stats" without a new version (older copies keep them); one without is read again
USER_LINE = re.compile(rb'"type":\s*"user"')
ASSISTANT_LINE = re.compile(rb'"type":\s*"assistant"')


def message_text(msg):
    """The text of a transcript message: a string, or its text blocks."""
    content = msg.get("content") if isinstance(msg, dict) else None
    if isinstance(content, str):
        return content
    if isinstance(content, list):
        return "\n".join(c["text"] for c in content
                         if isinstance(c, dict) and c.get("type") == "text" and isinstance(c.get("text"), str))
    return ""


# What the Claude Code panel (VS Code, JetBrains) puts in front of a prompt
# sent from it, each a text block of its own: the file open in the editor
# (<ide_opened_file>), the lines selected there (<ide_selection>). Claude
# reads them; they aren't what you typed.
IDE_NOTE = re.compile(r"\s*<(ide_[a-z_]+)>.*?</\1>\s*", re.S)


def typed_part(text):
    """text without the editor's notes before it (IDE_NOTE): what you typed
    in a prompt sent from the Claude Code panel, "" when it's a note alone."""
    while text.lstrip().startswith("<ide_"):
        note = IDE_NOTE.match(text)
        if note is None:
            break
        text = text[note.end():]
    return text


# The marks Claude Code puts around a long paste of yours (2.1.357: from about
# 900 characters or 8 lines on), in what it sends to Claude and in the chat's
# file: <pasted_content id="2feb">, the text, </pasted_content id="2feb">, each
# on a line of its own, an empty line before the first (its end names the id
# too). Talpy Den's own message to a chat in a terminal is a paste there.
PASTE_MARK = re.compile(r'<(/?)pasted_content id="([0-9A-Za-z]{1,32})"(?: path="[^"\n]*")?>')


def unmarked(text):
    """text without the marks around what you pasted (PASTE_MARK), each paste on
    lines of its own. Only a mark and its own end go: one alone, and the marks
    inside a paste, are text. One walk through it, however many there are."""
    if "<pasted_content " not in text:
        return text
    marks = list(PASTE_MARK.finditer(text))
    ends = {}
    for i, m in enumerate(marks):
        if m.group(1):
            ends.setdefault(m.group(2), []).append(i)
    for each in ends.values():
        each.reverse()   # (the next one last: taken off as the walk passes it)
    parts, at, i = [], 0, 0
    while i < len(marks):
        mark, left = marks[i], ends.get(marks[i].group(2), ())
        while left and left[-1] <= i:
            left.pop()
        if mark.group(1) or not left:
            i += 1
            continue
        end = marks[left[-1]]
        parts += [text[at:mark.start()].rstrip("\n"), text[mark.end():end.start()].strip("\n")]
        at, i = end.end(), left[-1] + 1
    if not parts:
        return text
    parts.append(text[at:].lstrip("\n"))
    return "\n".join(p for p in parts if p)


def your_words(text):
    """What a message of yours says (unmarked), "" for a note of Claude Code's
    own: one that begins with a tag, which isn't the mark of a paste."""
    text = text.strip()
    said = unmarked(text)
    if text.startswith("<") and (said == text or not PASTE_MARK.match(text)):
        return ""
    return said.strip()


def human_prompt(e):
    """What you typed or pasted, if this transcript entry is a prompt of yours
    (not a tool result, a command's output or a note of Claude Code's own); one
    sent from the Claude Code panel without the editor's notes before it."""
    if e.get("type") != "user" or e.get("isMeta") or e.get("isCompactSummary") or e.get("isSidechain"):
        return None
    msg = e.get("message") if isinstance(e.get("message"), dict) else {}
    if isinstance(msg.get("content"), list) and any(
            isinstance(c, dict) and c.get("type") == "tool_result" for c in msg["content"]):
        return None
    text = typed_part(message_text(msg)).strip()
    if text.startswith("[Request interrupted"):
        return None
    return your_words(text) or None


def blocks_of(e):
    msg = e.get("message") if isinstance(e.get("message"), dict) else {}
    content = msg.get("content")
    return msg, [c for c in content if isinstance(c, dict)] if isinstance(content, list) else []


def tail_entries(path, size, nbytes, more=False):
    """Conversation entries (and last-prompt records) from the last nbytes
    of a transcript, newest first; more: system and permission-mode records
    too, and ultracode's attachments."""
    try:
        with open(path, "rb") as f:
            f.seek(max(0, size - nbytes))
            lines = f.read(min(size, nbytes)).splitlines()
    except OSError:
        return []
    if size > nbytes:
        lines = lines[1:]  # probably cut in the middle
    pattern = PEEK_MORE_LINE if more else PEEK_LINE
    kinds = ("user", "assistant", "last-prompt") + (("system", "permission-mode", "attachment") if more else ())
    entries = []
    for line in reversed(lines):
        if not pattern.search(line) and not (more and ULTRA_LINE.search(line)):
            continue
        try:
            e = json.loads(line)
        except (ValueError, RecursionError):
            continue
        if isinstance(e, dict) and e.get("type") in kinds:
            entries.append(e)
    return entries


def step_text(convo):
    """What the chat is doing, from its newest entry: "Bash: npm test",
    "thinking…", "writing…"; "" once its reply is finished."""
    newest = convo[0]
    msg, blocks = blocks_of(newest)
    if newest["type"] == "user":
        if human_prompt(newest) is None:  # tool results came back: what it ran
            prev = next((e for e in convo[1:] if e["type"] == "assistant"), None)
            uses = [c for c in blocks_of(prev)[1] if c.get("type") == "tool_use"] if prev else []
            if uses:
                return f"{tool_intent(uses[-1])} (thinking about the result)"
        return "thinking…"
    uses = [c for c in blocks if c.get("type") == "tool_use"]
    if uses:
        return tool_intent(uses[-1])
    if isinstance(msg.get("stop_reason"), str):
        return ""
    return "writing…" if any(c.get("type") == "text" for c in blocks) else "thinking…"


MARKDOWN_EMPHASIS = re.compile(r"(\*\*|__|`)(.+?)\1")


def plain_text(markdown):
    """Claude's markdown, readable as plain text: no heading marks, code
    fences or emphasis markers; bullets as •."""
    out = []
    for line in markdown.splitlines():
        stripped = line.strip()
        if stripped.startswith("```"):
            continue
        line = re.sub(r"^(\s*)#{1,6}\s+", r"\1", line)
        line = re.sub(r"^(\s*)[-*]\s+", r"\1• ", line)
        out.append(MARKDOWN_EMPHASIS.sub(r"\2", line))
    return "\n".join(out)


def tidy_text(text, limit):
    text = re.sub(r"\n{3,}", "\n\n", "\n".join(line.rstrip() for line in text.strip().splitlines()))
    return text if len(text) <= limit else text[: limit - 1].rstrip() + "…"


def peek_from(entries):
    """(peek, whether it's complete) from transcript entries, newest first:
    complete once your last prompt is among them, or Claude's reply since it
    plus the last-prompt record."""
    convo = [e for e in entries if e["type"] in ("user", "assistant") and not e.get("isSidechain")]
    last_prompt = next((PASTE_MARK.sub("", e["lastPrompt"]) for e in entries   # (its end can be cut off, a mark with it)
                        if e["type"] == "last-prompt" and isinstance(e.get("lastPrompt"), str)), "")
    reply_id, parts, prompt = None, [], None
    for e in convo:
        prompt = human_prompt(e)
        if prompt is not None:
            break
        if e["type"] != "assistant":
            continue
        msg, blocks = blocks_of(e)
        texts = [c["text"] for c in blocks
                 if c.get("type") == "text" and isinstance(c.get("text"), str) and c["text"].strip()]
        if not texts:
            continue
        mid = msg.get("id") if isinstance(msg.get("id"), str) else id(e)
        if reply_id is None:
            reply_id = mid
        if mid == reply_id:
            parts[:0] = texts  # older blocks of the same reply come first
    reply = tidy_text(plain_text("\n\n".join(parts)), PEEK_REPLY_CHARS)
    asked = prompt if prompt is not None else last_prompt
    # The newest turn: a prompt of yours or a reply (not tool results or notes)
    turn = next((e for e in convo if e["type"] == "assistant" or human_prompt(e) is not None), None)
    peek = {
        "activity": step_text(convo) if convo else "",
        "prompt": short_text(asked, PEEK_PROMPT_CHARS) if asked.strip() else "",
        "reply": reply,
        "replyLine": report_line(reply, 160) if reply else "",
        "at": to_ms(convo[0].get("timestamp")) if convo else None,
        "recap": recap_of(entries),
        "mode": mode_of(entries),
        "ultracode": ultracode_of(entries),
        "slug": next((e["slug"] for e in entries if isinstance(e.get("slug"), str) and PLAN_SLUG.match(e["slug"])), None),
        "stopped": stopped_by(turn) if turn is not None else None,
        "model": transcript_model(convo),
        "usage": reply_usage(entries),
        "turnEnded": turn_ended(convo[0]) if convo else False,   # (its newest entry ends Claude's turn: turn_over)
        "stopRule": STOP_RULE,   # (the stops "stopped" was read with: ChatCache.peek reads an older one again)
        "recapRule": RECAP_RULE,   # (the notes its recap was read without: the same)
    }
    return peek, prompt is not None or (bool(parts) and bool(last_prompt))


def reply_usage(entries):
    """How full a chat's context is from its newest reply of Claude's own, of
    transcript entries newest first: {"model": its model id, "used": the
    tokens it read, cached or not, which the next one starts from}, as
    Talpy Chat's header counts it (turns.TurnSoFar: not an API error or
    Claude Code's stand-in reply); None when there's none, or the chat was
    compacted since (known once Claude says something again)."""
    for e in entries:
        if e.get("isSidechain"):
            continue
        if e.get("type") == "system" and e.get("subtype") == "compact_boundary":
            return None
        msg = e.get("message") if isinstance(e.get("message"), dict) else {}
        if e.get("type") != "assistant" or e.get("isApiErrorMessage") or msg.get("model") == "<synthetic>":
            continue
        usage, model = msg.get("usage"), msg.get("model")
        if not isinstance(usage, dict) or not isinstance(model, str):
            return None
        used = sum(n for n in (usage.get(k) for k in USAGE_READ) if type(n) is int and n > 0)
        return {"model": model, "used": used} if used else None
    return None


def names_mode(e):
    """The permission mode an entry names: a mode change, or an entry of
    yours (a prompt, also one VS Code's panel begins with a note of the file
    open there), or None."""
    if e.get("type") not in ("permission-mode", "user") or e.get("isSidechain") or e.get("isMeta"):
        return None
    mode = e.get("permissionMode")
    return mode if isinstance(mode, str) and mode else None


def mode_of(entries):
    """The chat's permission mode (newest first entries), e.g. "plan", or None."""
    return next((m for m in map(names_mode, entries) if m), None)


def ultracode_of(entries):
    """Whether ultracode is on in the chat (newest first entries), as Claude
    noted it with your last prompt since it changed."""
    for e in entries:
        kind = e.get("attachment").get("type") if e["type"] == "attachment" and isinstance(e.get("attachment"), dict) else None
        if kind in ("ultra_effort_enter", "ultra_effort_exit"):
            return kind == "ultra_effort_enter"
    return False


def recap_of(entries):
    """{"text", "at"} of Claude's recap of the chat (newest first entries), if
    nothing was said after it: a prompt of yours or a reply makes it old."""
    for e in entries:
        if e["type"] == "system" and e.get("subtype") == "away_summary":
            text = RECAP_NOTE.sub("", e["content"]).strip() if isinstance(e.get("content"), str) else ""
            return {"text": tidy_text(text, PEEK_REPLY_CHARS), "at": to_ms(e.get("timestamp"))} if text else None
        if (e["type"] == "assistant" and not e.get("isSidechain")) or human_prompt(e) is not None:
            return None
    return None


def stopped_by(e):
    """What stopped a chat whose newest turn is the entry e: {"kind": "limit"
    (a usage limit; window: the plan window, e.g. "five_hour", if Claude
    named it), "login" (it expired, or the API refused it), "network" (the
    request was blocked before it reached Anthropic's API: a VPN or network
    issue, not the login, though Claude Code may say "Please run /login") or
    "update" (Claude Code is too old for the model), "text": Claude's
    message, "at", and "resets": when that limit resets, if Claude noted
    it}, or None. Any other API error (the connection lost, a 403 that
    isn't a block page) is no stop: Keep going retries it (last_turn)."""
    if e.get("type") != "assistant" or e.get("isApiErrorMessage") is not True:
        return None
    text = " ".join(message_text(e.get("message")).split())
    kind, window = None, None
    start = next((s for s in LIMIT_STARTS if text.startswith(s)), None)
    if start is not None:
        rest = text[len(start):]
        kind, window = "limit", next((w for name, w in LIMIT_NAMES if rest.startswith(name)), None)
    elif text.startswith(OUT_OF_USAGE):
        kind = "limit"
    elif e.get("apiError") == "network_edge_blocked" or NETWORK_BLOCKED in text or CLOUDFLARE_403.search(text):
        kind = "network"
        text = strip_prefix(text, "Please run /login · ")  # (not a login problem)
    elif e.get("apiError") == "claude_code_version_too_old" or TOO_OLD.search(text):
        kind = "update"
    elif text.startswith(LOGIN_ENDED) or LOGIN_REFUSED.search(text):
        kind = "login"
    if kind is None:
        return None
    stop = {"kind": kind, "window": window, "text": short_text(text, 160), "at": to_ms(e.get("timestamp"))}
    # (the error notes the account's limit it hit: its rate-limit type and when it resets)
    quota = e.get("quotaLimits") if kind == "limit" and isinstance(e.get("quotaLimits"), dict) else {}
    if window is None and quota.get("rateLimitType") in {w for _, w in LIMIT_NAMES}:
        stop["window"] = quota["rateLimitType"]
    resets = to_ms(quota.get("resetsAt"))
    if resets:
        stop["resets"] = resets
    return stop


def chat_peek(path):
    """{"activity", "prompt", "reply", "replyLine", "at", "recap", "mode", "ultracode",
    "slug", "stopped", "model", "usage", "turnEnded"} of a chat, read from the end of its transcript (more
    of it while that isn't enough)."""
    try:
        size = path.stat().st_size
    except (OSError, AttributeError):
        return None
    nbytes = PEEK_TAIL_BYTES
    while True:
        peek, complete = peek_from(tail_entries(path, size, nbytes, more=True))
        if complete or nbytes >= size or nbytes >= PEEK_TAIL_MAX:
            return peek
        nbytes *= 4


def new_edits():
    """What a chat changed so far (fold_edits):
    files: {path: [backup name, version]} with each file's first backup; the
        name is None for a file the chat created, False when no backup is on
        record (an edit tool call that was carried out is all there is);
    waits: {id: path} of its edit tool calls without a result yet
        (EDITS_WAITING at most): one that's refused or fails changes nothing;
    snap: id of your newest prompt's snapshot; snapFiles: {path: backup name}
        as of that prompt; turn: {path: backup name} of files first backed up
        since then;
    sessions: session ids whose file-history folders hold its backups;
    stats: what the chat did (fold_stats);
    mode: its permission mode, the newest one named (fold_mode);
    ultra: whether ultracode is on, as the newest note of it says (fold_ultra; None: none)."""
    return {"files": {}, "waits": {}, "snap": None, "snapFiles": {}, "turn": {}, "sessions": [], "stats": new_stats(), "mode": None,
            "ultra": None}


def new_stats():
    """A chat's numbers so far: your prompts, its tool calls by name, tokens
    [input, output, cacheRead, cacheWrite] (cur: the reply being read, whose
    blocks repeat its usage), first and last entry (ms), and how long Claude
    worked: each turn from your prompt to its last step (busyMs, plus the turn
    open now: turnStart … turnLast)."""
    return {"prompts": 0, "tools": {}, "tokens": [0, 0, 0, 0], "cur": None, "first": None, "last": None,
            "busyMs": 0, "turnStart": None, "turnLast": None, "started": False}


def fold_stats(st, e):
    """Fold one transcript entry into a chat's numbers (new_stats). What
    comes before its first user entry isn't its own: a fork starts with a
    copy of the call that started it (the parent's reply, usage and all)."""
    if not st.get("started", True):  # (numbers kept from before this rule: started)
        if e.get("type") != "user":
            return
        st["started"] = True
    ts = to_ms(e.get("timestamp"))
    if ts is not None:
        st["first"] = ts if st["first"] is None else min(st["first"], ts)
        st["last"] = ts if st["last"] is None else max(st["last"], ts)
    if human_prompt(e) is not None:
        st["prompts"] += 1
        if st["turnStart"] is not None and st["turnLast"] is not None and st["turnLast"] > st["turnStart"]:
            st["busyMs"] += st["turnLast"] - st["turnStart"]
        st["turnStart"], st["turnLast"] = ts, None
        return
    if e.get("type") != "assistant":
        return
    msg, blocks = blocks_of(e)
    if ts is not None and st["turnStart"] is not None:
        st["turnLast"] = ts
    for c in blocks:
        if c.get("type") == "tool_use" and isinstance(c.get("name"), str):
            name = c["name"].split("__")[-1] if c["name"].startswith("mcp__") else c["name"]
            st["tools"][name] = st["tools"].get(name, 0) + 1
    u = msg.get("usage")
    if not isinstance(u, dict):
        return
    vals = [int(number(u.get(k)) or 0) for k in (
        "input_tokens", "output_tokens", "cache_read_input_tokens", "cache_creation_input_tokens")]
    mid = msg.get("id") or e.get("requestId") or e.get("uuid")
    if st["cur"] and st["cur"][0] == mid:
        st["cur"] = [mid] + [max(a, b) for a, b in zip(st["cur"][1:], vals)]
    else:
        if st["cur"]:
            st["tokens"] = [a + b for a, b in zip(st["tokens"], st["cur"][1:])]
        st["cur"] = [mid] + vals


def stats_summary(main, others=()):
    """A chat's recap, for its row: {"prompts", "toolCalls", "tools": [[name,
    count]] most used first, "tokens": {"input", "output", "cacheRead",
    "cacheWrite", "total"}, "workedMs", "startedAt", "lastAt"}; its subagents'
    (others) tool calls and tokens included."""
    tokens, tools = [0, 0, 0, 0], {}
    for st in (main,) + tuple(others):
        cur = st["cur"][1:] if st.get("cur") else [0, 0, 0, 0]
        tokens = [a + b + c for a, b, c in zip(tokens, st["tokens"], cur)]
        for name, n in st["tools"].items():
            tools[name] = tools.get(name, 0) + n
    worked = main["busyMs"]
    if main["turnStart"] is not None and main["turnLast"] is not None and main["turnLast"] > main["turnStart"]:
        worked += main["turnLast"] - main["turnStart"]
    if not (main["prompts"] or sum(tokens) or tools):
        return None
    keys = ("input", "output", "cacheRead", "cacheWrite")
    return {
        "prompts": main["prompts"],
        "toolCalls": sum(tools.values()),
        "tools": sorted(([n, c] for n, c in tools.items()), key=lambda nc: (-nc[1], nc[0]))[:5],
        "tokens": dict(zip(keys, tokens), total=sum(tokens)),
        "workedMs": worked,
        "startedAt": main["first"],
        "lastAt": main["last"],
    }


def backup_target(key, backup):
    """The file a backup record is about (absolute, or relative to the chat's folder)."""
    if not isinstance(key, str) or not key:
        return None
    parent = backup.get("realParentDir") if isinstance(backup, dict) else None
    if isinstance(parent, str) and parent.startswith("/"):
        return os.path.join(parent, os.path.basename(key))
    return key


def backup_name(backup):
    name = backup.get("backupFileName") if isinstance(backup, dict) else None
    return name if isinstance(name, str) and valid_id(name) else None


def note_backup(rec, path, backup):
    version = backup.get("version") if isinstance(backup, dict) and isinstance(backup.get("version"), int) else 0
    first = rec["files"].get(path)
    if first is None or first[0] is False or version < first[1]:
        rec["files"][path] = [backup_name(backup), version]


def fold_edits(rec, e):
    """Fold one transcript entry into rec (new_edits)."""
    kind = e.get("type")
    if kind == "file-history-snapshot":
        snap = e.get("snapshot") if isinstance(e.get("snapshot"), dict) else {}
        tracked = snap.get("trackedFileBackups") if isinstance(snap.get("trackedFileBackups"), dict) else {}
        found = {}
        for key, backup in tracked.items():
            path = backup_target(key, backup)
            if path:
                found[path] = backup
        mid = e.get("messageId") or snap.get("messageId")
        if not e.get("isSnapshotUpdate"):
            rec["snap"], rec["snapFiles"], rec["turn"] = mid, {p: backup_name(b) for p, b in found.items()}, {}
        elif mid == rec["snap"]:
            for path, backup in found.items():
                if path not in rec["snapFiles"] and path not in rec["turn"]:
                    rec["turn"][path] = backup_name(backup)
        for path, backup in found.items():
            note_backup(rec, path, backup)
    elif kind == "file-history-delta":
        path = backup_target(e.get("trackingPath"), e.get("backup"))
        if path:
            if rec["snap"] is not None and e.get("snapshotMessageId") == rec["snap"] and path not in rec["turn"]:
                rec["turn"][path] = backup_name(e.get("backup"))
            note_backup(rec, path, e.get("backup"))
    elif kind == "assistant":
        for c in blocks_of(e)[1]:
            if c.get("type") == "tool_use" and c.get("name") in EDIT_TOOLS and isinstance(c.get("input"), dict):
                path = c["input"].get("file_path") or c["input"].get("notebook_path")
                if isinstance(path, str) and path.startswith("/") and isinstance(c.get("id"), str):
                    rec["waits"][c["id"]] = os.path.normpath(path)
                    if len(rec["waits"]) > EDITS_WAITING:
                        del rec["waits"][next(iter(rec["waits"]))]
    elif kind == "user":
        for tid, done in tool_results(e):
            path = rec["waits"].pop(tid, None)
            if path is not None and done:
                rec["files"].setdefault(path, [False, 0])


def tool_results(e):
    """[(a tool call's id, whether it was carried out)] of the results in a user entry: not when you, a rule or a hook
    refused it, it was interrupted or it failed (is_error)."""
    return [(c["tool_use_id"], not c.get("is_error")) for c in blocks_of(e)[1]
            if c.get("type") == "tool_result" and isinstance(c.get("tool_use_id"), str)]


def has_result(line, *waits):
    """Does a transcript's line have the result of one of the calls in waits ({its id: …} each, or None)? (Its ids are
    looked up, not each call looked for: one whose result never came would be, in every line after it.)"""
    return b'"tool_result"' in line \
        and any(i in w for i in (m.group(1).decode("utf-8", "replace") for m in RESULT_ID.finditer(line)) for w in waits if w)


def result_entry(line):
    """A transcript's line of tool results as an entry, up to what it says beside its message (toolUseResult, for an edit
    the whole file), which isn't read. ValueError when it can't be."""
    end = line.find(b'"toolUseResult":')
    if end > 0:
        try:
            e = json.loads(line[:end].rstrip(b", ") + b"}")
            if tool_results(e):
                return e
        except ValueError:   # (another order)
            pass
    e = json.loads(line)
    return e if isinstance(e, dict) else {}


def fold_mode(rec, e):
    """The permission mode an entry names (names_mode; a chat in VS Code's
    Claude Code panel names it at its first prompt only)."""
    mode = names_mode(e)
    if mode:
        rec["mode"] = mode


def fold_ultra(rec, e):
    """Whether ultracode is on, if the entry notes it (ultracode_of; Claude
    notes it again only every few prompts, so the end of a transcript may not)."""
    kind = e["attachment"].get("type") if e.get("type") == "attachment" and isinstance(e.get("attachment"), dict) else None
    if kind in ("ultra_effort_enter", "ultra_effort_exit"):
        rec["ultra"] = kind == "ultra_effort_enter"


def mode_named_at(path):
    """When you sent the last prompt in the mode a transcript names last (ms), or None: a record of a mode alone
    says no time (one that repeats the mode, as a session ends, says nothing new)."""
    mode = at = None
    try:
        with open(path, "rb") as f:
            for line in f:
                if b'"permissionMode"' not in line:
                    continue
                try:
                    e = json.loads(line)
                except (ValueError, RecursionError):
                    continue
                named = names_mode(e) if isinstance(e, dict) else None
                if named:
                    at = to_ms(e.get("timestamp")) or (at if named == mode else None)
                    mode = named
    except OSError:
        return None
    return at


def scan_mode(path, end):
    """The newest permission mode the transcript names up to byte offset end, or None."""
    return scan_named(path, end)["mode"]


def scan_named(path, end):
    """{"mode", "ultra"}: the newest permission mode and ultracode note the
    transcript has up to byte offset end (fold_mode, fold_ultra; None: none)."""
    rec = {"mode": None, "ultra": None}
    try:
        with open(path, "rb") as f:
            read = 0
            for line in f:
                read += len(line)
                if read > end:
                    break
                mode, ultra = b'"permissionMode"' in line, ULTRA_LINE.search(line)
                if mode or ultra:
                    try:
                        e = json.loads(line)
                    except (ValueError, RecursionError):
                        continue
                    if isinstance(e, dict):
                        fold_mode(rec, e)
                        fold_ultra(rec, e)
    except OSError:
        pass
    return rec


def scan_edits(path, rec, start=0, sessions=None):
    """Fold the transcript's lines from byte offset start into rec; returns
    the offset read up to (a half-written last line is left for next time).
    With a sessions set, the session ids its entries name are added to it."""
    offset = start
    try:
        with open(path, "rb") as f:
            f.seek(start)
            for line in f:
                if not line.endswith(b"\n"):
                    break
                if sessions is not None:
                    m = SESSION_ID_FIELD.search(line)
                    if m:
                        sessions.add(m.group(1).decode())
                edits = b'"file-history-' in line or EDIT_LINE.search(line)
                talk = ASSISTANT_LINE.search(line) or (USER_LINE.search(line) and b'"tool_result"' not in line)
                mode = b'"permissionMode"' in line
                ultra = ULTRA_LINE.search(line)
                if rec["waits"] and has_result(line, rec["waits"]):
                    try:
                        fold_edits(rec, result_entry(line))
                    except (ValueError, RecursionError):
                        pass
                if not talk and not rec["stats"].get("started", True) and USER_LINE.search(line):
                    rec["stats"]["started"] = True  # a fork's first entry: tool results, then its directive
                if edits or talk or mode or ultra:
                    try:
                        e = json.loads(line)
                    except (ValueError, RecursionError):
                        e = None
                    if isinstance(e, dict):
                        if edits:
                            fold_edits(rec, e)
                        if edits or talk:
                            fold_stats(rec["stats"], e)
                        if mode:
                            fold_mode(rec, e)
                        if ultra:
                            fold_ultra(rec, e)
                offset += len(line)
    except OSError:
        pass
    return offset


def merge_edits(rec, other):
    """Add the files another transcript (a subagent's) changed to rec's."""
    for path, first in other["files"].items():
        mine = rec["files"].get(path)
        if mine is None or (mine[0] is False and first[0] is not False):
            rec["files"][path] = list(first)


def subagent_transcripts(path):
    """A chat's subagent transcripts: projects/<proj>/<id>/subagents/agent-*.jsonl, sorted (as
    Path.glob finds them; the folder listed again only once it changed: listed_folder). (Its folder's
    path made as a str: a check asks it twice for each chat it lists, mostly of a folder that isn't there.)"""
    return sorted(listed_folder(os.path.join(os.path.dirname(str(path)), path.stem, "subagents"), subagent_file))


def subagent_file(folder, entry):
    """A folder's entry (os.DirEntry) named agent-*.jsonl: its Path; else None."""
    name = entry.name
    return folder / name if name.startswith("agent-") and name.endswith(".jsonl") else None


def chat_edits(path):
    """Everything a chat changed (new_edits), subagents included, read in full."""
    rec, sessions = new_edits(), {path.stem}
    scan_edits(path, rec, 0, sessions)
    for sub in subagent_transcripts(path):
        other = new_edits()
        scan_edits(sub, other)
        merge_edits(rec, other)
    rec["sessions"] = sorted(s for s in sessions if valid_id(s))
    return rec


def file_label(path, cwd, home):
    """A changed file's name as a row shows it: relative to the chat's folder, else ~/…"""
    if cwd and (path + "/").startswith(cwd.rstrip("/") + "/") and path != cwd:
        return path[len(cwd.rstrip("/")) + 1:]
    return short_path(path, home)


def absolute_path(path, cwd):
    """A path from a backup record, made absolute (they can be relative to the chat's folder)."""
    if path.startswith("/"):
        return path
    return os.path.normpath(os.path.join(cwd, path)) if cwd else None


def project_file(path, skip):
    """Is this changed file part of the chat's work, not in one of Claude's own folders (skip)?"""
    return path is not None and not any(path == s or path.startswith(s + "/") for s in skip)


def changed_paths(rec, cwd, skip):
    """The absolute paths of the files in rec, minus those in Claude's own folders."""
    return sorted({a for a in (absolute_path(p, cwd) for p in rec["files"]) if project_file(a, skip)})


TASKS_LISTED = 20


def task_number(task):
    try:
        return (0, int(task.get("id")))
    except (TypeError, ValueError):
        return (1, str(task.get("id")))


def tasks_listed(tasks):
    """The tasks a chat's list shows, in its order: what it's on, then what's
    open, then what's done, each by number (another agent's plan has the same
    order: status.ts tasksOf). At most TASKS_LISTED, and what's left out is
    what was done first: an open one is only when there are more of those."""
    on = [t for t in tasks if t.get("status") == "in_progress"]
    done = [t for t in tasks if t.get("status") == "completed"]
    rest = (on + [t for t in tasks if t.get("status") not in ("in_progress", "completed")])[:TASKS_LISTED]
    return rest + done[max(0, len(done) - (TASKS_LISTED - len(rest))):]


def task_progress(profiles, ids):
    """A chat's task list (Claude's TaskCreate/TaskUpdate keep it as
    <cfg>/tasks/<session id>/<n>.json), or None: {"done", "total", "current"
    (what it's on, e.g. "Running the tests"), "items": [{"subject", "status"}]
    (tasks_listed)}, status being pending, in_progress or completed.

    Only the folder written last counts: a chat moved or shared to another
    account keeps its old account's folder with the list it had there, and
    Claude empties a folder once every task in it is done; the stale list
    of the other account isn't the chat's (seen 2026-12-06: a moved chat's
    finished list showed as the old account's "1/3")."""
    newest, when = None, None
    for sid in dict.fromkeys(i for i in ids if valid_id(i)):
        for p in profiles:
            folder = p.path / "tasks" / sid
            try:
                # (the folder's own time changes as a task file is added or
                # removed; .highwatermark as a task is made)
                t = max([folder.stat().st_mtime] + [f.stat().st_mtime for f in folder.glob(".highwatermark")])
            except OSError:
                continue
            if when is None or t > when:
                newest, when = folder, t
    if newest is None:
        return None
    try:
        files = sorted(newest.glob("*.json"))
    except OSError:
        return None
    tasks = [t for t in map(read_json, files)
             if isinstance(t, dict) and isinstance(t.get("subject"), str) and t.get("status") != "deleted"]
    if not tasks:
        return None
    tasks.sort(key=task_number)
    current = next((t for t in tasks if t.get("status") == "in_progress"), None)
    return {
        "done": sum(t.get("status") == "completed" for t in tasks),
        "total": len(tasks),
        "current": clean_text((current.get("activeForm") or current["subject"]) if current else "", 120),
        "items": [{"subject": clean_text(t["subject"], 120), "status": str(t.get("status") or "pending")}
                  for t in tasks_listed(tasks)],
    }


def own_folders(profiles):
    """Folders a chat writes to that aren't its project: Claude's config
    folders (plans, memory) and its scratchpads (/tmp/claude-<uid>)."""
    skip = {f"/tmp/claude-{os.getuid()}"}
    for p in profiles:
        skip.update((str(p.path).rstrip("/"), str(p.real).rstrip("/")))
    return sorted(skip)


CACHE_KEEP_S = 2 * 86400  # a cache entry no copy of this script used for this long is dropped
SEEN_EVERY_S = 3600  # how often an entry's last use is written down


def keep_unused(old, new, sections, now):
    """Put the entries of the cache old that this copy didn't use into new.

    Other copies of this script share the cache file but may list other
    chats (a widget with other settings, the VS Code extension, a poll from
    another computer): when each saved only the entries it used, they kept
    reading each other's transcripts from the start. new["seen"] notes when
    each entry was last used (in whole hours or so); one that no copy used
    for CACHE_KEEP_S is dropped. Whether that changed anything to save."""
    seen_old = old.get("seen") if isinstance(old.get("seen"), dict) else {}
    seen, changed = {}, False
    for section in sections:
        old_entries = old.get(section) if isinstance(old.get(section), dict) else {}
        was = seen_old.get(section) if isinstance(seen_old.get(section), dict) else {}
        noted = seen[section] = {}
        for key in new[section]:
            t = was.get(key)
            if isinstance(t, (int, float)) and 0 <= now - t < SEEN_EVERY_S:
                noted[key] = t
            else:
                noted[key] = int(now)
                changed = True
        for key, value in old_entries.items():
            if key in new[section]:
                continue
            t = was.get(key)
            t = t if isinstance(t, (int, float)) else now  # from a copy that doesn't note it
            if now - t < CACHE_KEEP_S:
                new[section][key] = value
                noted[key] = int(t)
            else:
                changed = True
    new["seen"] = seen
    return changed


class ChatCache:
    """What the widget read from the listed chats' transcripts, kept between
    polls in chats.json: each one's peek (read again when the file changed)
    and the files it changed (only what was appended is read)."""

    def __init__(self, path):
        self.path = path
        data = own_json(path)
        ok = isinstance(data, dict) and data.get("version") == CHAT_CACHE_VERSION
        self.old = data if ok else {}
        self.data = {"version": CHAT_CACHE_VERSION, "peeks": {}, "edits": {}}
        self.changed = not ok

    def _old(self, section, key):
        return self.data[section].get(key) or self.old.get(section, {}).get(key)

    def peek(self, path):
        try:
            st = path.stat()
        except (OSError, AttributeError):
            return None
        key = file_key(st)
        old = self._old("peeks", key)
        # (an older copy of this script reads no recap, mode, slug or stop, or fewer stops: read it again)
        if isinstance(old, list) and len(old) == 3 and old[0] == st.st_size and old[1] == st.st_mtime_ns \
                and (not isinstance(old[2], dict) or (all(k in old[2] for k in PEEK_ADDED)
                                                      and (number(old[2]["stopRule"]) or 0) >= STOP_RULE
                                                      and (number(old[2]["recapRule"]) or 0) >= RECAP_RULE)):
            self.data["peeks"][key] = old
            return old[2]
        peek = chat_peek(path)
        self.data["peeks"][key] = [st.st_size, st.st_mtime_ns, peek]
        self.changed = True
        return peek

    def edits(self, path):
        """new_edits of one transcript, reading only what was appended since last time."""
        try:
            st = path.stat()
        except OSError:
            return new_edits()
        key = EDIT_RECORDS + file_key(st)
        old = self._old("edits", key)
        if isinstance(old, dict) and isinstance(old.get("size"), int) and old["size"] <= st.st_size \
                and isinstance(old.get("rec"), dict) and all(isinstance(old["rec"].get(k), dict) for k in ("stats", "waits")):
            size, rec = old["size"], old["rec"]
            # An older copy of this script (1.8 and before) reads on without
            # counting what "stats" counts, but keeps the key: count from
            # where it was counted last (reading the edits again is harmless)
            counted = rec.get("statsAt")
            if isinstance(counted, int) and 0 <= counted < size:
                size = counted
        else:
            size, rec = 0, new_edits()
        if "mode" not in rec or "ultra" not in rec:   # (kept by an older copy of this script: from what was read, once)
            rec = json.loads(json.dumps(rec))
            rec.update(scan_named(path, size))
            self.changed = True
        if size < st.st_size:
            rec = json.loads(json.dumps(rec))  # a copy: the old one may be kept as is
            size = scan_edits(path, rec, size)
            rec["statsAt"] = size
            self.changed = True
        self.data["edits"][key] = {"size": size, "rec": rec}
        return rec

    def stats(self, path):
        """The chat's recap (stats_summary), subagents included, or None."""
        if path is None:
            return None
        main = self.edits(path).get("stats") or new_stats()
        return stats_summary(main, [self.edits(sub).get("stats") or new_stats() for sub in subagent_transcripts(path)])

    def changed_files(self, path, cwd, skip):
        """The absolute paths of the files a chat changed, subagents included."""
        if path is None:
            return []
        rec = new_edits()
        merge_edits(rec, self.edits(path))
        for sub in subagent_transcripts(path):
            merge_edits(rec, self.edits(sub))
        return changed_paths(rec, cwd, skip)

    def changes(self, path, cwd, home, skip, paths=None):
        """{"count", "files"} of the files a chat changed (paths: changed_files,
        if known), or None."""
        paths = self.changed_files(path, cwd, skip) if paths is None else paths
        if not paths:
            return None
        labels = sorted(file_label(p, cwd, home) for p in paths)
        return {"count": len(paths), "files": labels[:CHANGES_LISTED]}

    def save(self):
        sections = ("peeks", "edits")
        kept = keep_unused(self.old, self.data, sections, time.time())
        if self.changed or kept or any(set(self.data[s]) != set(self.old.get(s, {})) for s in sections):
            try:
                write_json_atomic(self.path, self.data)
            except OSError:
                pass


# ---------------------------------------------------------------- permission prompts
#
# A chat waiting for a permission shows what it asks (the command, the file
# and the change) and, where the widget can answer, Allow Once, Always Allow
# and Deny. Without the hook, what it asks comes from the transcript: its
# oldest tool call without a result (pending_tool), and a chat in tmux can be
# answered with keys (pane.py --keys). With the hook (permission_hook.py,
# pane.py --relay on), each request is in the cache (permission_requests)
# and the widget's answer goes back through it (pane.py --answer).
#
# Claude's multiple-choice questions (its AskUserQuestion tool) ask for a
# permission the same way, and the hook gets them too: the chat waits for
# "input needed" then, and its "questions" can be answered through the hook
# only (an allow that carries the answers, as Claude's own dialog sends them).

DIFF_LINES = 400  # of one file's diff, in the review (and of an edit a prompt asks for)
DIFF_CHARS = 60000
DIFF_FILE_MAX = 2 << 20  # a file a prompt's change is compared with, at most (bigger: not read)
DIFF_COMPARE_LINES = 4000  # of a change, compared line by line (difflib's time grows with their square)
PERMISSIONS = "permissions"
REQUEST_NAME = re.compile(r"\d+-[0-9a-f]{8}\.json")  # (permission_hook.py's; its answer's is .answer.json)
REQUEST_MAX_AGE_MS = 86400_000
ASK_TOOL = "AskUserQuestion"
QUESTION_CHARS = 2000  # of a question, an option's label or its description
# A chat leaving plan mode (its ExitPlanMode call) asks the same way, with
# its plan: approve it (and maybe accept edits from then on) or keep
# planning, with what to change (pane.py --decision approve|approve-edits|keep;
# verified on Claude Code 2.1.311: an allow must carry the call's input, a
# setMode in updatedPermissions sets the mode, a deny's message is the feedback)
PLAN_TOOL = "ExitPlanMode"
PLAN_CHARS = 60000  # of a plan, in the row
ARG_CHARS, ARG_KEYS = 1200, 24  # of what a prompt with no command or change asks with ("args"; the pane's tool details' caps)
NO_SANDBOX = "dangerouslyDisableSandbox"  # (a command's input, true: it asks to run outside Claude Code's sandbox)


def file_size(path):
    try:
        return os.path.getsize(path)
    except OSError:
        return 0


NOT_PLAIN = "something that isn't a plain file"


def bytes_to_compare(path, limit, head=False, link=True):
    """A file a change is shown against: (its content, "") when it's a
    plain file of at most limit bytes (None: any size; head: a bigger one's
    first limit bytes), else (None, what it is: "a file of 18 MB",
    "something that isn't a plain file"); (None, "") when there's none.
    (Opened without waiting, so a pipe put there is never read. link: a link
    to a plain file is read as one; else it counts as nothing there.)"""
    try:
        fd = os.open(path, os.O_RDONLY | os.O_NONBLOCK | getattr(os, "O_CLOEXEC", 0) | getattr(os, "O_NOCTTY", 0)
                     | (0 if link else os.O_NOFOLLOW))
    except (OSError, ValueError):  # (ValueError: a NUL in the path)
        return None, ""
    try:
        st = os.fstat(fd)
    except OSError:
        st = None
    if st is None or st.st_mode & 0o170000 != 0o100000:  # (stat.S_ISREG; a folder: fdopen would refuse it)
        os.close(fd)
        return None, "" if st is None else NOT_PLAIN
    with os.fdopen(fd, "rb") as f:
        try:
            if limit is None:
                return f.read(), ""
            if head:
                return f.read(limit), ""
            data = f.read(st.st_size + 1) if st.st_size <= limit else b""  # (not a buffer of limit: sized as the file)
            if st.st_size < len(data) <= limit:  # (it grew meanwhile)
                data += f.read(limit + 1 - len(data))
        except OSError:
            return None, ""
        if st.st_size > limit or len(data) > limit:
            return None, "a file of %d MB" % max(1, round(max(st.st_size, len(data)) / (1 << 20)))
        return data, ""


def read_plain(path, limit=None, head=False, link=True):
    """path's content when it's a plain file (or, with link, a link to one) of at most
    limit bytes (None: any size; head: a bigger one's first limit bytes),
    else None: the reader of every file a repository, a chat or a host can
    name, so a link to a device, a pipe or a socket is never read nor
    waited for (bytes_to_compare)."""
    return bytes_to_compare(path, limit, head, link)[0]


def text_to_compare(path):
    """bytes_to_compare of a file a prompt's change is shown against (at most DIFF_FILE_MAX), as text."""
    data, other = bytes_to_compare(path, DIFF_FILE_MAX)
    return (None, other) if data is None else (data.decode("utf-8", "replace"), "")


HUNK_LINE = re.compile(r"^@@ -(\d+)(,\d+)? \+(\d+)(,\d+)? @@")


def edit_diff(name, inp, current, limit=DIFF_LINES):
    """The lines of a unified diff of the change an Edit, MultiEdit, Write or
    NotebookEdit call asks for (current: the file's text now, for Write and
    for an Edit's line numbers); the first limit of them (None: all)."""
    import difflib
    import itertools
    if name == "Edit":
        old, new = inp.get("old_string"), inp.get("new_string")
        pairs = [(old, new)] if isinstance(old, str) and isinstance(new, str) else []
    elif name == "MultiEdit":
        pairs = [(e.get("old_string"), e.get("new_string")) for e in inp.get("edits") or []
                 if isinstance(e, dict) and isinstance(e.get("old_string"), str) and isinstance(e.get("new_string"), str)]
    elif name == "Write":
        pairs = [(current or "", inp.get("content"))] if isinstance(inp.get("content"), str) else []
    elif name == "NotebookEdit":
        pairs = [("", inp.get("new_source"))] if isinstance(inp.get("new_source"), str) else []
    else:
        pairs = []
    out = []
    for old, new in pairs:
        # (difflib's time grows with the square of what it compares: only the
        # lines between those both start and end with are, and 2 of those
        # around them; a change longer than DIFF_COMPARE_LINES shows its new
        # lines, with a note)
        a, b = old.splitlines(), new.splitlines()
        head, most = 0, min(len(a), len(b))
        while head < most and a[head] == b[head]:
            head += 1
        tail = 0
        while tail < most - head and a[-1 - tail] == b[-1 - tail]:
            tail += 1
        top, cut = max(0, head - 2), max(0, tail - 2)
        a, b = a[top:len(a) - cut], b[top:len(b) - cut]
        if not a or not b or len(a) + len(b) > DIFF_COMPARE_LINES:
            def span(n):
                return "1" if n == 1 else "%d,%d" % (n > 0, n)  # (as difflib writes it)
            note = ["Too long to compare here: %d new lines in place of %d" % (len(b), len(a))] if a and b else []
            diff = itertools.chain(["@@ -%s +%s @@" % (span(len(a)), span(len(b)))] + note if a or b else [],
                                   ("-" + line for line in a if not b), ("+" + line for line in b))
        else:
            diff = difflib.unified_diff(a, b, lineterm="", n=2)
            next(diff, None), next(diff, None)  # (its --- and +++ lines)
        # The @@ lines at the file's line numbers: a Write's are; an Edit's
        # are the change's own, moved to where its text is in the file
        # (current), else left out ("@@ @@")
        shift = top if name == "Write" else None
        if name == "Edit" and current and old and old in current:
            shift = current[:current.index(old)].count("\n") + top
        for line in diff:
            if limit is not None and len(out) >= limit:
                return out
            m = HUNK_LINE.match(line)
            if m:
                line = "@@ @@" if shift is None else "@@ -%d%s +%d%s @@" % (
                    int(m.group(1)) + shift, m.group(2) or "", int(m.group(3)) + shift, m.group(4) or "")
            out.append(line)
    return out


def question_view(inp):
    """The questions of an AskUserQuestion call: [{"question", "header",
    "multiSelect", "options": [{"label", "description"}]}]."""
    def text(value):
        return value[:QUESTION_CHARS] if isinstance(value, str) else ""
    out = []
    for q in inp.get("questions") or [] if isinstance(inp, dict) else []:
        if not isinstance(q, dict) or not text(q.get("question")):
            continue
        options = [{"label": text(o.get("label")), "description": text(o.get("description"))}
                   for o in q.get("options") or [] if isinstance(o, dict) and text(o.get("label"))]
        out.append({"question": text(q["question"]), "header": text(q.get("header")),
                    "multiSelect": q.get("multiSelect") is True, "options": options})
    return out


def ask_key(tool, inp):
    """The exact call a prompt asks about, as a key: a hash of its tool and
    its input as canonical JSON. A prompt the hook relays (its tool_input)
    and one read from the transcript (its tool_use's input) have the same
    key when they're about the same call, whatever ids each one has: the
    front ends compare it where their ids can't be (shared/pane.ts sameAsk),
    never the one line two calls can share ("Edit: config.py")."""
    data = json.dumps([tool or "", inp], sort_keys=True, separators=(",", ":"), default=str)
    return hashlib.sha256(data.encode("utf-8", "surrogatepass")).hexdigest()[:32]


def permission_view(tool, inp, cwd, suggestions=()):
    """What a permission prompt asks, as the pane and the row show it:
    {"tool", "line" (one line), "key" (the exact call: ask_key), "command"
    (a Bash command), "file", "diff" (lines), "args" (the rest of what it
    asks with, "key: value", when there's no command or change to show: an
    MCP tool's, a page's; beside a command, that it asks to run outside the
    sandbox), "always" (what Always Allow lets through, or ""),
    "questions" (Claude's multiple-choice questions: question_view)}."""
    inp = inp if isinstance(inp, dict) else {}
    view = {"tool": tool or "", "line": describe_tool({"name": tool, "input": inp}), "key": ask_key(tool, inp), "command": "",
            "file": "", "diff": [], "args": [], "always": "", "questions": [], "plan": None}
    if tool == PLAN_TOOL:
        view["plan"] = plan_view(inp)
        view["line"] = "Plan: " + view["plan"]["title"] if view["plan"]["title"] else "A plan, ready to start"
        return view
    if tool == ASK_TOOL:
        view["questions"] = question_view(inp)
        if view["questions"]:
            view["line"] = short_text(view["questions"][0]["question"], 120)
        return view
    if tool == "Bash" and isinstance(inp.get("command"), str):
        view["command"] = inp["command"]
        if inp.get(NO_SANDBOX) is True:
            view["args"] = tool_args({NO_SANDBOX: True})
    path = inp.get("file_path") or inp.get("notebook_path")
    if isinstance(path, str) and path:
        view["file"] = file_label(path, cwd or "", Path.home())
        current, other = None, ""
        if tool in ("Write", "Edit"):
            current, other = text_to_compare(path)
        view["diff"] = edit_diff(tool, inp, current or "")
        if tool == "Write" and other and view["diff"]:
            # (its new text: under the @@ line, so a row's few lines show it)
            view["diff"].insert(1, "Replaces %s, not compared here: the new text" % other)
            del view["diff"][DIFF_LINES:]
    if not view["command"] and not view["diff"]:
        view["args"] = tool_args(inp, skip=("file_path", "notebook_path") if view["file"] else ())
    kept, view["always"] = always_allow(suggestions)
    view["alwaysLabel"] = always_label(kept, tool)
    return view


def tool_args(inp, skip=()):
    """A tool call's input as "key: value" lines (a list or an object as
    JSON), each value cut at ARG_CHARS, the first ARG_KEYS of them; the last
    says how many more there are."""
    out = []
    for key, value in inp.items():
        if key in skip or value is None or value == "":
            continue
        if len(out) == ARG_KEYS:
            out.append("… %d more" % (sum(1 for k, v in inp.items() if k not in skip and v not in (None, "")) - ARG_KEYS))
            break
        if not isinstance(value, str):
            try:
                value = json.dumps(value, ensure_ascii=False)
            except (TypeError, ValueError):
                value = str(value)
        out.append("%s: %s" % (key, value if len(value) <= ARG_CHARS else value[:ARG_CHARS - 1] + "…"))
    return out


# What Always Allow lets through, by what Claude suggests: the kinds Talpy
# Den says in words (a mode that lets more through; a rule that allows, a
# folder), and where each goes (a suggestion for anywhere else isn't sent)
ALWAYS_MODES = {"acceptEdits": "all edits (accept edits mode)", "bypassPermissions": "everything (bypass permissions mode)",
                "auto": "what auto mode finds safe"}
ALWAYS_WHERE = {"session": "in this chat", "cliArg": "in this chat",
                "localSettings": "in this project (.claude/settings.local.json)",
                "projectSettings": "in this project (.claude/settings.json, shared through git)",
                "userSettings": "in every project (your user settings)"}


def always_allow(suggestions):
    """(the suggestions Always Allow sends, what they let through in words:
    "all edits (accept edits mode) and access to ~/other, in this chat",
    "Bash(git push:*) in this project (.claude/settings.local.json)"; ""
    when there's none). Only those the words name are sent (pane.py
    decision_of), so the button says all it does."""
    kept, groups = [], {}
    for s in suggestions or ():
        if not isinstance(s, dict) or s.get("destination") not in ALWAYS_WHERE:
            continue
        if s.get("type") == "setMode" and s.get("mode") in ALWAYS_MODES:
            words = [ALWAYS_MODES[s["mode"]]]
        elif s.get("type") == "addRules" and s.get("behavior") == "allow":
            rules = [r for r in s.get("rules") or () if isinstance(r, dict) and isinstance(r.get("toolName"), str)
                     and r["toolName"] and isinstance(r.get("ruleContent") or "", str)]
            s = dict(s, rules=rules)
            words = [short_text("%s(%s)" % (r["toolName"], r["ruleContent"]) if r.get("ruleContent") else r["toolName"], 120)
                     for r in rules]
        elif s.get("type") == "addDirectories":
            s = dict(s, directories=[d for d in s.get("directories") or () if isinstance(d, str) and d])
            home = str(Path.home())  # (the folder whole, from ~ on: which one must be clear)
            words = ["access to " + short_text("~" + d[len(home):] if d == home or d.startswith(home + "/") else d, 200)
                     for d in s["directories"]]
        else:
            continue
        if words:
            kept.append(s)
            groups.setdefault(ALWAYS_WHERE[s["destination"]], []).extend(words)
    text = []
    for where, words in groups.items():
        what = words[0] if len(words) == 1 else ", ".join(words[:-1]) + " and " + words[-1] + ","
        text.append("%s %s" % (what, where))
    return kept, "; ".join(text)


# What the Always Allow button reads when it does more than allow what's
# asked from now on: it changes the chat's mode (Claude's own second choice
# for an edit is "Yes, allow all edits during this session", its accept
# edits mode: the chat's mode tag changes with it, and commands still ask)
ALWAYS_LABELS = {"acceptEdits": "Allow All Edits", "bypassPermissions": "Allow Everything", "auto": "Switch to Auto Mode"}


def always_label(kept, tool=None):
    """The Always Allow button's words for the suggestions it sends
    (always_allow's): the mode it changes the chat to, said as what that
    lets through ("Allow All Edits"), else "" (Always Allow: a rule, a
    folder). With no suggestions (a prompt answered with keys in its
    terminal, where the button is Claude's second choice): an edit's is
    "Allow All Edits" too."""
    for s in kept:
        if s.get("type") == "setMode":
            return ALWAYS_LABELS.get(s.get("mode"), "")
    return ALWAYS_LABELS["acceptEdits"] if not kept and tool in EDIT_TOOLS else ""


def plan_view(inp):
    """The plan of an ExitPlanMode call: {"text" (Markdown), "cut" (longer
    than PLAN_CHARS), "file" (its plan file), "title" (its first heading or
    line)}; the text from the plan file when the call doesn't carry it."""
    text = inp.get("plan") if isinstance(inp.get("plan"), str) else ""
    path = inp.get("planFilePath") if isinstance(inp.get("planFilePath"), str) else ""
    if not text.strip() and path:
        # (its start only, from a plain file: enough to tell it's longer than PLAN_CHARS)
        data = read_plain(path, PLAN_CHARS * 4 + 4, head=True)
        text = data.decode("utf-8", "replace") if data is not None else ""
    title = ""
    for line in text.splitlines():
        line = line.strip().lstrip("#").strip()
        if line:
            title = short_text(line, 100)
            break
    return {"text": text[:PLAN_CHARS], "cut": len(text) > PLAN_CHARS, "file": path, "title": title}


def pending_tool(path):
    """The oldest tool call of a chat's last turn that has no result yet
    (the one a permission prompt is about while the chat waits: open_tools),
    or None."""
    calls = open_tools(path)
    return calls[0] if calls else None


def open_tools(path):
    """The tool calls of a chat's last turn that have no result yet, oldest
    first (several when Claude made them in one reply: which of them a
    permission prompt is about isn't written down). Claude Code (2.1.314)
    runs a reply's calls in their order, one that may change something only
    once every call before it is done and alone (its tool queue's
    canExecuteTool and processQueue); calls that only read (Read, Grep, …)
    can run, and ask, together. So the oldest open call is the one that
    asks, unless reads run side by side."""
    try:
        size = path.stat().st_size
        with open(path, "rb") as f:
            f.seek(max(0, size - PEEK_TAIL_BYTES))
            lines = f.read(min(size, PEEK_TAIL_BYTES)).split(b"\n")
    except (OSError, AttributeError):
        return []
    if size > PEEK_TAIL_BYTES:
        lines = lines[1:]
    answered, calls = set(), []
    for line in reversed(lines):
        if not PEEK_LINE.search(line):
            continue
        try:
            e = json.loads(line)
        except (ValueError, RecursionError):
            continue
        if not isinstance(e, dict) or e.get("isSidechain") or e.get("type") not in ("user", "assistant"):
            continue
        _, blocks = blocks_of(e)
        if e["type"] == "user":
            if human_prompt(e) is not None:
                break
            answered.update(c.get("tool_use_id") for c in blocks if c.get("type") == "tool_result")
            continue
        calls += [c for c in reversed(blocks) if c.get("type") == "tool_use" and c.get("id") not in answered]
    return calls[::-1]


def tool_use_id(value):
    """A tool call's id (a tool_use block's, or one a request names), or None."""
    return value if isinstance(value, str) and value else None


def pending_permission(path, cwd):
    """permission_view of what a waiting chat asks, from its transcript, or
    None; "toolUse": the id of the tool call it's about; "sure": whether
    that's certain (the only call open, and not a subagent's: what one of
    those asks is in its own transcript)."""
    calls = open_tools(path) if path is not None else []
    if not calls:
        return None
    use = calls[0]
    return dict(permission_view(use.get("name"), use.get("input"), cwd), toolUse=tool_use_id(use.get("id")),
                sure=len(calls) == 1 and use.get("name") not in SUBAGENT_TOOLS)


def chat_tool_use(home, extra_dirs, session_id, profile_key=None):
    """The id of the tool call a running chat asks about now: pending_tool of
    the transcript its row shows (finish_row's chatId, which note_permissions
    reads), found as find_chat_entry finds the chat; None when it asks
    nothing (or isn't running), or when two accounts' Claudes have it open
    (either could have asked: note_permissions)."""
    profiles = discover_profiles(home, extra_dirs)
    if open_twice(profiles, session_id):
        return None
    for entry, runs_on, holder in live_entries_all(profiles):
        if entry.get("sessionId") != session_id or entry.get("kind") not in SESSION_KINDS \
                or entry.get("spare") or entry.get("parkedJobId"):
            continue
        if profile_key and profile_key not in (runs_on.key, holder.key):
            continue
        job_id = entry.get("jobId") if valid_id(entry.get("jobId")) else None
        job = read_job(dict.fromkeys([runs_on, holder]), job_id) if job_id else None
        row = {"sessionId": session_id, "cwd": entry.get("cwd") if isinstance(entry.get("cwd"), str) else ""}
        ctx = Context(profiles=profiles, links=LinkCache(cache_dir(home) / "links.json"))
        chat, _ = chat_link(row, job, runs_on, ctx)
        use = pending_tool(transcript_path(runs_on, chat))
        return tool_use_id(use.get("id")) if use else None
    return None


def requests_dir(cache_root):
    """Where the permission hook writes its requests and reads your answers:
    the state folder (state_dir), never the cache."""
    return state_dir(cache_root) / PERMISSIONS


def names_in(folder):
    """os.listdir(folder), [] when there's none."""
    try:
        return os.listdir(folder)
    except OSError:
        return []


def request_dirs(cache_root, old=False):
    """requests_dir; on an SSH host's or a container's own run (old), then
    the cache's permissions/, where a copy of the hook older than this one
    still writes there (until it's turned on again there): what it asks
    still shows, and your answer goes beside it (a link there isn't followed,
    as own_folder has it: a stale request is deleted). Never here, where the hook
    is brought up to date at each check (refresh_hooks): whoever may write
    ~/.cache (a container given it) could plant a request in it, which a
    waiting chat would show instead of its own, and refuse its answer."""
    theirs = Path(cache_root) / PERMISSIONS
    return [requests_dir(cache_root)] + ([theirs] if old and not os.path.islink(str(theirs)) else [])


def pid_alive(pid):
    if not isinstance(pid, int) or pid <= 1:
        return False
    try:
        os.kill(pid, 0)
    except (ProcessLookupError, OverflowError):
        return False
    except OSError:
        return True
    return True


def permission_requests(cache_root, now_ms=None, old=False):
    """{(session id, its Claude's pid): its newest open request} of the
    requests the hook wrote (relayed), whose hook still waits; the files of
    the others are removed. By process too: a shared chat open on two
    accounts is one id, and what one Claude asks the other doesn't.
    The newest: a prompt answered in the chat leaves its hook waiting until
    the chat stops waiting, so when the chat asks again at once, the older
    request is one it doesn't show any more. old: an SSH host's run, which
    reads an older hook's folder too (request_dirs)."""
    now_ms = int(time.time() * 1000) if now_ms is None else now_ms
    out = {}
    for folder, name in [(d, n) for d in request_dirs(cache_root, old) for n in sorted(names_in(d))]:
        if not REQUEST_NAME.fullmatch(name):
            continue
        path = folder / name
        req = read_json(path)
        stale = not isinstance(req, dict) or not pid_alive(req.get("hookPid")) \
            or now_ms - (req.get("at") or 0) > REQUEST_MAX_AGE_MS
        if stale:
            for p in (path, folder / (name[:-5] + ".answer.json")):
                try:
                    p.unlink()
                except OSError:
                    pass
            continue
        sid = req.get("sessionId")
        if not valid_id(sid or ""):
            continue
        who = (sid, req.get("pid") if isinstance(req.get("pid"), int) else None)
        if who not in out or req.get("at", 0) >= out[who].get("at", 0):
            out[who] = req
    return out


def request_of(requests, s, pids):
    """What the row s's own Claude asks (permission_requests), or None. One
    by a process none of the listed rows is (pids: theirs; a hook whose
    Claude it couldn't tell notes the shell it ran in) is its too."""
    own = requests.get((s["sessionId"], s.get("pid")))
    if own is not None:
        return own
    return max((r for (sid, pid), r in requests.items() if sid == s["sessionId"] and pid not in pids),
               key=lambda r: r.get("at") or 0, default=None)


def request_view(req):
    """A relayed request as a row carries it: permission_view plus its id."""
    view = permission_view(req.get("tool"), req.get("input"), req.get("cwd") or "", req.get("suggestions"))
    view["request"] = req.get("id")
    view["toolUse"] = tool_use_id(req.get("toolUse"))  # (if Claude named the call: 2.1.311 doesn't)
    return view


def note_permissions(groups, ctx, requests):
    """A chat waiting for a permission (or with a question for you) gets
    "permission": what it asks (request_view, or pending_permission without
    the hook), "answer": how the widget can answer it ("hook", "keys" in
    tmux, or ""; a question: "hook" or "") and "toolUse": the id of the tool
    call it's about, or None (pane.py --keys --expect checks it's still the
    one asked about before it presses a key). Without the hook, one open on
    two accounts at once has none: both Claudes write its transcript, so what
    it says is asked may be the other's."""
    pids = {s["pid"] for g in groups for s in g["sessions"] if s.get("pid") is not None} if requests else ()
    for g in groups:
        for s in g["sessions"]:
            s["permission"] = None
            wait = s.get("waitingFor")
            if s["state"] != "waiting" or wait not in PERMISSION_WAITS:
                continue
            req = request_of(requests, s, pids)
            if req is not None:
                if wait != QUESTION_WAIT or req.get("tool") == ASK_TOOL:
                    view = request_view(req)
                    s["permission"] = dict(view, answer="hook", toolUse=view.get("toolUse"))
                continue
            if open_twice(ctx.profiles, s["sessionId"]):
                continue
            profile = next((p for p in ctx.profiles if p.key == s.get("profileDir")), None)
            path = transcript_path(profile, s.get("chatId") or s["sessionId"]) if profile is not None else None
            view = pending_permission(path, s.get("cwd") or "")
            if view is not None and (wait != QUESTION_WAIT or view["tool"] == ASK_TOOL):
                question, sure = view["tool"] == ASK_TOOL, view.pop("sure", False)
                # (not a plan: its dialog differs by account; nor a call that may not be the one asked
                # about: the keys would answer whatever Claude shows)
                keys = s.get("tmux") and not question and view["tool"] != PLAN_TOOL and sure
                if keys:
                    # (Always Allow with keys: an edit's second choice alone, "Yes, allow all edits during this
                    # session", which the button says; a command's names what Claude picked there, unseen here)
                    view["always"] = KEYS_ALWAYS if view["tool"] in EDIT_TOOLS else ""
                    view["alwaysLabel"] = view["alwaysLabel"] if view["always"] else ""
                s["permission"] = dict(view, request=None, answer="keys" if keys else "", toolUse=view.get("toolUse"))


QUESTION_WAIT = "input needed"  # (also an MCP server's question: only AskUserQuestion's count)
# What Always Allow lets through when it's an edit's keys: Claude's "Yes, allow all edits during this session" (pane.py
# answer_with_keys presses it alone), as always_allow says a setMode for the session
KEYS_ALWAYS = "%s %s" % (ALWAYS_MODES["acceptEdits"], ALWAYS_WHERE["session"])
SUBAGENT_TOOLS = ("Agent", "Task")  # (a subagent's call: "Task" in older Claude Code)
PERMISSION_WAITS = ("permission prompt", QUESTION_WAIT)


# ---------------------------------------------------------------- live mode
#
# The live hook (live_hook.py, which pane.py --live on puts in Claude's
# settings) folds each chat's events into its live file,
# ~/.cache/talpy-den/live/<session id>.json, as they happen: what the
# chat does now, its last steps, its running subagents, what it said last.
# A running chat's row carries it ("live"), and the widget follows the files
# between two checks (live.py --wait; the VS Code extension: fs.watch).

LIVE = "live"
LIVE_HOOK_FILE = "live-hook.py"
PERMISSION_HOOK_FILE = "permission-hook.py"
LIVE_FIELDS = ("state", "doing", "asks", "at", "turnAt", "steps", "agents", "said", "saidAt", "failed")
# The hooks' copies (pane.py --relay/--live on) and the files they're copies of
HOOK_SOURCES = {PERMISSION_HOOK_FILE: "permission_hook.py", LIVE_HOOK_FILE: "live_hook.py"}
HOOK_REVISION = re.compile(rb"^HOOK_REVISION = ([0-9]+)", re.M)
HOOK_GUARD = "] || exit 0;"  # (in the hooks' commands, once each: pane.hook_command)


# Where an organization's managed settings are (Linux, macOS): claude reads
# managed-settings.json there, and each .json file of managed-settings.d
MANAGED_SETTINGS_DIRS = ("/etc/claude-code", "/Library/Application Support/ClaudeCode")


def managed_hooks_only(dirs=None):
    """Do managed settings let only their own hooks run (allowManagedHooksOnly),
    or none (disableAllHooks)? Then a hook Talpy Den gives one chat (claude
    --settings: Talpy Chat's permission hook) doesn't run, so Talpy Chat
    can't answer what a background chat it started asks."""
    for folder in MANAGED_SETTINGS_DIRS if dirs is None else dirs:
        if not os.path.isdir(folder):
            continue
        files = [os.path.join(folder, "managed-settings.json")]
        drop_ins = os.path.join(folder, "managed-settings.d")
        try:
            files += sorted(os.path.join(drop_ins, n) for n in os.listdir(drop_ins) if n.endswith(".json"))
        except OSError:
            pass
        for name in files:
            data = read_json(Path(name))
            if isinstance(data, dict) and (data.get("allowManagedHooksOnly") is True or data.get("disableAllHooks") is True):
                return True
    return False


def shared_store(home):
    """Where the chats shared between accounts keep their files (sharing.py)."""
    data = os.environ.get("XDG_DATA_HOME", "")
    base = Path(data) if os.path.isabs(data) else Path(home) / ".local/share"
    # (the folder keeps its first name: each shared chat's profile links point into it)
    return base / "claude-status" / "shared-chats"


def hooks_dir(home):
    """Where pane.py --relay/--live on keeps the hooks' copies that Claude's settings name."""
    return Path(os.environ.get("XDG_DATA_HOME") or home / ".local" / "share") / "talpy-den"


def safe_folder(folder):
    """Make folder (0700, with its parents) for a file Claude runs as you (a
    hook's copy) or one that answers for you (a request's answer), and say
    whether it's safe there: a folder of yours, not a link, that nobody else
    may write in (an XDG_DATA_HOME or XDG_STATE_HOME on shared space, as
    some sites set them: anyone's file there would run, or answer, as you).
    One of yours that others may write in (made under a looser umask) is
    made 0700; what's in it is checked by whoever reads it (place_hook).
    None when it is, else why not."""
    import stat
    try:
        Path(folder).mkdir(mode=0o700, parents=True, exist_ok=True)
        st = os.lstat(str(folder))
    except OSError as exc:
        return f"couldn't make {folder}: {exc.strerror or exc}"
    if not stat.S_ISDIR(st.st_mode) or st.st_uid != os.getuid():
        return f"{folder} isn't a folder of yours"
    if st.st_mode & 0o077:
        try:
            os.chmod(str(folder), 0o700)
        except OSError as exc:
            return f"others may write in {folder}: {exc.strerror or exc}" if st.st_mode & 0o022 else None
    return None


def own_file(path):
    """Whether path is a plain file of yours that nobody else may write (not
    a link): one put in a folder others could write in before is not."""
    import stat
    try:
        st = os.lstat(str(path))
    except OSError:
        return False
    return stat.S_ISREG(st.st_mode) and st.st_uid == os.getuid() and not st.st_mode & 0o022


def home_id(home):
    """Which home folder this is, on which running system, in 12 characters
    (no path in it): the same in a container that shares your home (a
    Toolbox, a Distrobox, a folder bind-mounted) as here, whose ~/.claude*,
    hook copies and requests are this computer's. "" when unknown."""
    try:
        with open("/proc/sys/kernel/random/boot_id", encoding="ascii") as f:
            boot = f.read().strip()
        st = os.stat(str(home))
    except (OSError, ValueError):
        return ""
    return hashlib.sha1(f"{boot}:{st.st_dev}:{st.st_ino}".encode()).hexdigest()[:12]


def live_hook_on(home):
    """Whether the live hook is on (pane.py --live on keeps its copy here)."""
    return (hooks_dir(home) / LIVE_HOOK_FILE).is_file()


def hook_revision(code):
    """A hook's version (its HOOK_REVISION line; 1 for one from before that line)."""
    m = HOOK_REVISION.search(code)
    return int(m.group(1)) if m else 1


def refresh_hooks(home, code_dir=None):
    """Bring the hooks that are on up to date: a copy older than the hook
    next to this file (code_dir) is replaced by it, so what a new version of
    a hook fixes reaches the settings that already name it. Only ever newer
    (several front ends of other versions may run this), never one that's
    off. The names of the copies that changed."""
    if code_dir is None:
        here = globals().get("__file__")
        if not here or not os.path.isfile(here):
            return []  # (on an SSH host this file comes on stdin, without the hooks)
        code_dir = Path(here).resolve().parent
    changed = []
    for name, source in HOOK_SOURCES.items():
        target = hooks_dir(home) / name
        try:
            with open(target, "rb") as f:
                installed = f.read()
                mode = os.fstat(f.fileno()).st_mode & 0o777
            with open(Path(code_dir) / source, "rb") as f:
                new = f.read()
        except OSError:
            continue  # off (no copy), or no hook here to take it from
        if hook_revision(new) <= hook_revision(installed):
            continue
        try:
            write_atomic(target, new, mode)
            changed.append(name)
        except OSError:
            pass
    return changed


def upgrade_hook_settings(home, extra_dirs=()):
    """Settings whose hook commands an older version wrote (with no check that
    the hook's copy is there: pane.hook_command) get today's
    (pane.upgrade_hooks). Looked for cheaply first: today's command names
    its copy twice and HOOK_GUARD once."""
    here = globals().get("__file__")
    if not here or not os.path.isfile(here):
        return 0  # (on an SSH host this file comes on stdin, without pane.py)
    names = [n.encode() for n in HOOK_SOURCES]
    for folder in [p.path for p in discover_profiles(home, extra_dirs)] + [home / ".claude"]:
        try:
            with open(folder / "settings.json", "rb") as f:
                text = f.read()
        except OSError:
            continue
        hooks = sum(text.count(n) for n in names)
        if hooks and hooks != 2 * text.count(HOOK_GUARD.encode()):
            code = str(Path(here).resolve().parent)
            if code not in sys.path:
                sys.path.insert(0, code)
            import pane
            return pane.upgrade_hooks(home, extra_dirs)
    return 0


def live_view_ok(view):
    """Whether a live file has the shape the hook gives one (live.py has the same check): what draws it counts on that, and
    another program may write in ~/.cache."""
    return all(isinstance(view.get(k), (str, type(None))) for k in ("state", "doing", "asks", "said", "failed")) \
        and all(isinstance(view.get(k), (int, float, type(None))) for k in ("at", "turnAt", "saidAt")) \
        and all(isinstance(view.get(k), (list, type(None))) and all(isinstance(x, dict) for x in view.get(k) or ())
                for k in ("steps", "agents"))


def live_view(cache_root, sid, pid):
    """A running chat's live file as its row carries it, or None (none, or
    another process's: the chat went on in another one)."""
    if not valid_id(sid or "") or not pid:
        return None
    view = own_json(cache_root / LIVE / (sid + ".json"))
    if not isinstance(view, dict) or view.get("state") == "ended" or view.get("pid") not in (None, pid) or not live_view_ok(view):
        return None
    return {k: view.get(k) for k in LIVE_FIELDS}


def note_live(groups, cache_root):
    for g in groups:
        for s in g["sessions"]:
            s["live"] = live_view(cache_root, s["sessionId"], s["pid"])


def reply_route(row):
    """How a chat takes a message: "tmux" (typed into its pane), "vscode"
    (its VS Code tab's input), "background" (a live background session
    takes it in through Claude's service, reply_to_background; else claude
    --bg --resume: a chat with no process) or "terminal" (a terminal
    that takes no text from outside: going on in the background or the
    clipboard)."""
    if not row.get("pid") or row.get("kind") == "bg":
        return "background"
    if row.get("entrypoint") == "claude-vscode":
        return "vscode"
    return "tmux" if row.get("tmux") else "terminal"


# ---------------------------------------------------------------- tests after the last edit, reviewed chats
#
# A finished chat that changed files is "to review" until you mark it
# reviewed (reviewed.json: {"chats": {"[host|]chat id": when}}), or again
# once it changes files after that. Its row says whether tests ran after its
# last edit and how they went: a Bash command that looks like a test run
# (is_test_run), and its result (an exit code other than 0 is an error).

REVIEWED = "reviewed.json"
REVIEWED_KEEP_MS = 60 * 86400_000
TESTS_CACHE_VERSION = 2  # bump when scan_tests reads transcripts differently (2: a subagent's own)
# (a file per version: with one, an older widget next to a newer app would have both read every transcript again at each check)
TESTS_CACHE = f"tests-{TESTS_CACHE_VERSION}.json"
# A test tool run as the command (not one installed, looked up or named):
# the tool, a tool's test verb ("go test"), a build tool's test target, a
# package's test script; after cd …&&, env, timeout, uv run, npx, python -m…
TEST_TOOLS = frozenset(("pytest", "py.test", "unittest", "nose2", "tox", "nox", "jest", "vitest", "mocha", "ava",
                        "karma", "rspec", "phpunit", "ctest", "bats"))
TEST_VERBS = {"go": ("test",), "cargo": ("test", "nextest"), "deno": ("test",), "bun": ("test",), "node": ("--test",),
              "dotnet": ("test",), "mix": ("test",), "swift": ("test",), "meson": ("test",), "ninja": ("test",),
              "playwright": ("test",), "cypress": ("run",)}
TEST_TARGETS = frozenset(("make", "zig", "mvn", "mvnw", "gradle", "gradlew"))
TEST_WRAPPERS = frozenset(("env", "time", "timeout", "nice", "nohup", "sudo", "command", "exec", "xvfb-run",
                           "dbus-run-session", "stdbuf", "npx", "bunx", "pnpx", "uvx", "if", "then", "else", "do",
                           "while", "until", "!"))
TEST_LAUNCHERS = frozenset((("uv", "run"), ("poetry", "run"), ("pipenv", "run"), ("pdm", "run"), ("hatch", "run"),
                            ("rye", "run"), ("conda", "run"), ("npm", "exec"), ("pnpm", "exec"), ("pnpm", "dlx"),
                            ("yarn", "exec"), ("yarn", "dlx"), ("bundle", "exec")))
# ... or a test file run directly: ./run-tests.sh, python3 tests/test_week.py, gjs -m tests/test_logic.js
SCRIPT_RUNNER = re.compile(r"(?:python|pypy)[\d.]*|nodejs|node|gjs|bash|sh|zsh|dash|ksh|ruby|perl|php|tsx|ts-node")
SOURCE_FILE = re.compile(r"\.(?:py|[cm]?js|[cm]?ts|sh|bash|rb|pl|php)$")
INFO_ONLY = frozenset(("--version", "-V", "--help", "-h"))
SHELL_SPLIT = re.compile(r"&&|\|\||\$\(|[;|&()`]")
REDIRECT = re.compile(r"\d{0,9}[<>]&\d*-?")
ASSIGNMENT = re.compile(r"[A-Za-z_][A-Za-z0-9_]*=")
BASH_LINE = re.compile(rb'"name":\s*"Bash"')


def review_key(chat_id, host=""):
    return f"{host}|{chat_id}" if host else chat_id


def load_reviewed(cache_root):
    """{review_key: when} of the chats marked reviewed (0: marked not
    reviewed, also if their last edit came before reviewed_since)."""
    data = own_json(cache_root / REVIEWED)
    chats = data.get("chats") if isinstance(data, dict) else None
    return {k: v for k, v in chats.items() if isinstance(v, (int, float))} if isinstance(chats, dict) else {}


def reviewed_since(cache_root, now_ms):
    """Since when chats are to review: what they changed before the widget
    first looked isn't (else every chat that ever changed a file would be)."""
    data = own_json(cache_root / REVIEWED)
    if isinstance(data, dict) and isinstance(data.get("since"), (int, float)):
        return data["since"]
    try:
        private_dir(cache_root)
        write_json_atomic(cache_root / REVIEWED, {"since": now_ms, "chats": load_reviewed(cache_root)})
    except OSError:
        pass
    return now_ms


def new_tests():
    """A transcript's last edit (editAt, ms) and its newest test run
    ({"command", "ok": True/False, "at"}), with the test runs and the edits
    that have no result yet (pending: {tool id: [command, at]}, waits: {tool
    id: at}, EDITS_WAITING at most)."""
    return {"editAt": None, "run": None, "pending": {}, "waits": {}}


# (one left open: to the line's end, so a line of many is still read once)
QUOTED = re.compile(r"""'[^']*'|"(?:[^"\\]|\\.)*(?:"|\\?$)""")


def is_test_run(command):
    """Does a Bash command run tests? Its first line, quotes left out (not
    a script it pipes in, nor a commit message that names a test tool), each
    command of it."""
    if not isinstance(command, str):
        return False
    line = REDIRECT.sub(" ", QUOTED.sub("''", command.split("\n", 1)[0]))
    return any(runs_tests(part.split()) for part in SHELL_SPLIT.split(line))


def test_file(path):
    name = path.rsplit("/", 1)[-1].lower()
    return "test" in name and name != "test"  # (not the shell's test)


def runs_tests(words):
    """Do these words (one command) run tests (is_test_run)?"""
    i = 0
    while i < len(words):  # past VAR=… and what runs the command
        name = words[i].rsplit("/", 1)[-1]
        if ASSIGNMENT.match(words[i]):
            i += 1
        elif name in TEST_WRAPPERS or tuple(words[i:i + 2]) in TEST_LAUNCHERS:
            i += 1 if name in TEST_WRAPPERS else 2
            while i < len(words) and (words[i].startswith("-") or ASSIGNMENT.match(words[i])
                                      or (name == "timeout" and words[i][:1].isdigit())):
                i += 1
        else:
            break
    if i >= len(words):
        return False
    name, args = words[i].rsplit("/", 1)[-1], words[i + 1:]
    if args and set(args) <= INFO_ONLY:  # (pytest --version)
        return False
    if name in TEST_TOOLS or (args and args[0] in TEST_VERBS.get(name, ())):
        return True
    if name in ("npm", "pnpm", "yarn", "bun"):
        script = args[1:] if args[:1] == ["run"] else args
        return bool(script) and (script[0].startswith("test") or (name in ("pnpm", "yarn") and script[0] in TEST_TOOLS))
    if name in TEST_TARGETS:
        return any(a == "test" or a.endswith(":test") or (name == "make" and re.match(r"(?:test|check)\b", a))
                   for a in args if not a.startswith("-"))
    if SCRIPT_RUNNER.fullmatch(name):
        if name.startswith(("python", "pypy")) and "-c" in args:
            return False
        if name.startswith(("python", "pypy")) and "-m" in args:
            j = args.index("-m")
            module = args[j + 1] if j + 1 < len(args) else ""
            return "test" in module.rsplit(".", 1)[-1] or module in TEST_TOOLS
        script = next((a for a in args if not a.startswith("-") and ("/" in a or SOURCE_FILE.search(a))), None)
        return script is not None and test_file(script)
    return "/" in words[i] and test_file(words[i])


def fold_tests(rec, e):
    kind = e.get("type")
    at = to_ms(e.get("timestamp"))
    if kind == "assistant":
        for c in blocks_of(e)[1]:
            if c.get("type") != "tool_use" or not isinstance(c.get("input"), dict):
                continue
            if c.get("name") in EDIT_TOOLS and isinstance(c.get("id"), str):
                waits = rec.setdefault("waits", {})   # (a record of an older copy has none)
                waits[c["id"]] = at
                if len(waits) > EDITS_WAITING:
                    del waits[next(iter(waits))]
            elif c.get("name") == "Bash" and is_test_run(c["input"].get("command")) and isinstance(c.get("id"), str):
                rec["pending"][c["id"]] = [short_text(c["input"]["command"].split("\n", 1)[0], 120), at]
    elif kind == "user":
        for tid, done in tool_results(e):
            if tid in rec["pending"]:
                command, started = rec["pending"].pop(tid)
                rec["run"] = {"command": command, "ok": done, "at": at or started}
            elif tid in rec.get("waits", ()):
                asked = rec["waits"].pop(tid)
                if done and (rec["editAt"] is None or (asked or 0) >= rec["editAt"]):
                    rec["editAt"] = asked


def scan_tests(path, rec, start=0, agent=False):
    """Fold a transcript's lines from byte offset start into rec (new_tests);
    returns the offset read up to. agent: it's a subagent's own, whose every
    entry is a side chain's (one in the chat's own is a copy of that)."""
    offset = start
    try:
        with open(path, "rb") as f:
            f.seek(start)
            for line in f:
                if not line.endswith(b"\n"):
                    break
                offset += len(line)
                call = ASSISTANT_LINE.search(line) and (EDIT_LINE.search(line) or BASH_LINE.search(line))
                if not call and not ((rec["pending"] or rec.get("waits")) and has_result(line, rec["pending"], rec.get("waits"))):
                    continue
                try:
                    e = json.loads(line) if call else result_entry(line)
                except (ValueError, RecursionError):
                    continue
                if isinstance(e, dict) and (agent or not e.get("isSidechain")):
                    fold_tests(rec, e)
    except OSError:
        pass
    return offset


def merge_tests(recs):
    """{"editAt", "run"} of a chat from its transcript's and its subagents'
    (newest edit; newest run), run None if it came before the last edit."""
    edit = max((r["editAt"] for r in recs if r["editAt"] is not None), default=None)
    runs = [r["run"] for r in recs if r["run"]]
    run = max(runs, key=lambda r: r.get("at") or 0) if runs else None
    if run is not None and edit is not None and (run.get("at") or 0) < edit:
        run = None
    return {"editAt": edit, "run": run}


def chat_tests(path):
    """merge_tests of a chat, read in full (pane.py --review)."""
    recs = []
    for p in [path] + subagent_transcripts(path):
        rec = new_tests()
        scan_tests(p, rec, agent=p is not path)
        recs.append(rec)
    return merge_tests(recs)


class TestsCache:
    """new_tests of the transcripts of listed and recent chats that changed
    files, kept between polls in TESTS_CACHE (only what was appended is read)."""

    def __init__(self, path):
        self.path = path
        data = own_json(path)
        ok = isinstance(data, dict) and data.get("version") == TESTS_CACHE_VERSION
        self.old = data if ok and isinstance(data.get("files"), dict) else {}
        self.data = {"version": TESTS_CACHE_VERSION, "files": {}}
        self.changed = not ok

    def rec(self, path, agent=False):
        try:
            st = path.stat()
        except OSError:
            return new_tests()
        key = file_key(st)
        old = self.data["files"].get(key) or self.old.get("files", {}).get(key)
        if isinstance(old, list) and len(old) == 2 and isinstance(old[0], int) and old[0] <= st.st_size \
                and isinstance(old[1], dict) and all(k in old[1] for k in ("editAt", "run", "pending")):
            size, rec = old
        else:
            size, rec = 0, new_tests()
        if size < st.st_size:
            rec = json.loads(json.dumps(rec))
            size = scan_tests(path, rec, size, agent)
            self.changed = True
        self.data["files"][key] = [size, rec]
        return rec

    def review(self, path):
        """{"editedAt", "tests"} of a chat (merge_tests), or None."""
        if path is None:
            return None
        merged = merge_tests([self.rec(path)] + [self.rec(p, agent=True) for p in subagent_transcripts(path)])
        return {"editedAt": merged["editAt"], "tests": merged["run"]} if merged["editAt"] is not None else None

    def save(self):
        kept = keep_unused(self.old, self.data, ("files",), time.time())
        if self.changed or kept or set(self.data["files"]) != set(self.old.get("files", {})):
            try:
                write_json_atomic(self.path, self.data)
            except OSError:
                pass


# ---------------------------------------------------------------- shared chats
#
# A chat shared across profiles is one transcript file hard-linked into each
# profile's projects/ folder (as sharing.py does). Every row knows which
# conversation it shows (chatId: the transcript it writes) and how that
# relates to a shared chat:
#   - the shared chat itself, maybe through a background session of its own
#     whose own file holds no messages (`continues`);
#   - a copy: Claude forked the shared chat into a transcript of its own, which
#     starts with the shared chat's history (`forkOf`);
#   - nothing to do with it (a new conversation).


def transcript_path(profile, session_id):
    """A chat's transcript in a profile, or None: the newest, where Claude left an older one behind under the project
    folder the chat was in before."""
    if not valid_id(session_id):
        return None
    found = list(profile.path.glob(f"projects/*/{session_id}.jsonl"))
    return max(found, key=lambda path: mtime(path) or 0) if len(found) > 1 else found[0] if found else None


def chat_folder(path):
    """The folder a chat last ran in (the last "cwd" in its transcript),
    read from the end (further back while the last lines are huge ones)."""
    try:
        size = path.stat().st_size
    except OSError:
        return None
    nbytes = PEEK_TAIL_BYTES
    while True:
        try:
            with open(path, "rb") as f:
                f.seek(max(0, size - nbytes))
                lines = f.read(min(size, nbytes)).splitlines()
        except OSError:
            return None
        for line in reversed(lines[1:] if size > nbytes else lines):  # the first may be cut
            if b'"cwd"' not in line:
                continue
            try:
                cwd = json.loads(line).get("cwd")
            except (ValueError, AttributeError, RecursionError):
                continue
            if isinstance(cwd, str) and cwd.startswith("/"):
                return cwd
        if nbytes >= size or nbytes >= PEEK_TAIL_MAX:
            return None
        nbytes *= 4


def start_folder(path):
    """The folder a chat started in (its first "cwd"), when Claude Code files
    it under that folder (projects/<the folder, mangled>); later ones follow
    Claude's `cd`s."""
    try:
        with open(path, "rb") as f:
            head = f.read(PEEK_TAIL_BYTES)
    except OSError:
        return None
    for line in head.splitlines():  # (a cut last line doesn't parse)
        if b'"cwd"' not in line:
            continue
        try:
            cwd = json.loads(line).get("cwd")
        except (ValueError, AttributeError, RecursionError):
            continue
        if isinstance(cwd, str) and cwd.startswith("/"):
            return cwd if mangle(cwd) == path.parent.name else None
    return None


def shared_info(session_id, profile, all_profiles):
    """Is this chat shared across profiles? Returns {"profiles": [labels],
    "openIn": label holding it open or None}, or None."""
    own = transcript_path(profile, session_id)
    try:
        st = own.stat() if own else None
    except OSError:
        return None
    if st is None or st.st_nlink < 2:
        return None
    labels = [profile.label]
    for other in all_profiles:
        if other is profile:
            continue
        for t in other.path.glob(f"projects/*/{session_id}.jsonl"):
            try:
                o = t.stat()
            except OSError:
                continue
            if (o.st_dev, o.st_ino) == (st.st_dev, st.st_ino) and other.label not in labels:
                labels.append(other.label)
    if len(labels) < 2:
        return None
    return {"profiles": labels, "openIn": shared_holder(session_id, all_profiles)}


MESSAGE_LINE = re.compile(rb'"type":\s*"(?:user|assistant)"')


def has_own_messages(profile, session_id):
    """Does this session's own transcript hold any conversation?"""
    path = transcript_path(profile, session_id)
    if path is None:
        return False
    try:
        with open(path, "rb") as f:
            return any(MESSAGE_LINE.search(line) for line in f)
    except OSError:
        return False


def file_key(st):
    return f"{st.st_dev}:{st.st_ino}"


class LinkCache:
    """What the widget learned about transcripts, kept between polls in
    links.json, so big shared transcripts are only read where they grew:

    - for each shared transcript: its `continued-in` records (Claude writes one
      when the chat moves on to another session) and where its last finished
      reply is, which tells whether the chat moved on (Claude's own rule);
    - for each other transcript: the uuid of its first entry, and whether a
      shared transcript holds that entry (then it's a copy of that chat);
    - for each transcript: the chat it continues, when Claude moved that one
      to the background under a new id (moved_from).
    """

    VERSION = 2

    def __init__(self, path):
        self.path = path
        data = kept_json(path, own=True)  # (old is only read: what changes is copied into data first)
        ok = isinstance(data, dict) and data.get("version") == self.VERSION
        self.old = data if ok else {}
        self.data = {"version": self.VERSION, "transcripts": {}, "firstUuid": {}, "holds": {}, "chats": {}, "moved": {}}
        self.changed = not ok

    def _keep(self, section, key, value):
        if self.old.get(section, {}).get(key) != value:
            self.changed = True
        self.data[section][key] = value

    def transcript(self, path):
        """{"size", "conts": [[session id, offset]], "final": offset} of a
        shared transcript, scanning only what was appended since last time."""
        try:
            st = path.stat()
        except OSError:
            return None
        key = file_key(st)
        rec = self.data["transcripts"].get(key) or self.old.get("transcripts", {}).get(key)
        if not (isinstance(rec, dict) and isinstance(rec.get("size"), int) and rec["size"] <= st.st_size):
            rec = {"size": 0, "conts": [], "final": -1}
        if rec["size"] < st.st_size:
            rec = dict(rec, conts=list(rec["conts"]))
            try:
                with open(path, "rb") as f:
                    f.seek(rec["size"])
                    chunk = f.read(st.st_size - rec["size"])
            except OSError:
                chunk = b""
            end = chunk.rfind(b"\n")  # never consume a half-written last line
            if end >= 0:
                offset = rec["size"]
                for line in chunk[:end + 1].splitlines(keepends=True):
                    if b'"continued-in"' in line or b'"stop_reason":"' in line:
                        try:
                            e = json.loads(line)
                        except (ValueError, RecursionError):
                            e = None
                        if isinstance(e, dict):
                            if e.get("type") == "continued-in" and valid_id(e.get("continuedInSessionId")):
                                rec["conts"].append([e["continuedInSessionId"], offset])
                            elif finished_reply(e):
                                rec["final"] = offset
                    offset += len(line)
                rec["size"] = offset
        self._keep("transcripts", key, rec)
        return rec

    def first_uuid(self, path, st=None):
        """uuid of the first entry that has one ('' if none in the first 256 KB)."""
        try:
            st = path.stat() if st is None else st
        except OSError:
            return ""
        key = file_key(st)
        cached = self.data["firstUuid"].get(key, self.old.get("firstUuid", {}).get(key))
        if isinstance(cached, str) and cached:
            self._keep("firstUuid", key, cached)
            return cached
        found = ""
        try:
            with open(path, "rb") as f:
                head = f.read(262144)
        except OSError:
            head = b""
        for line in head.splitlines()[:-1] if not head.endswith(b"\n") else head.splitlines():
            if b'"uuid"' not in line:
                continue
            try:
                e = json.loads(line)
            except (ValueError, RecursionError):
                continue
            if isinstance(e, dict) and isinstance(e.get("uuid"), str) and e["uuid"]:
                found = e["uuid"]
                break
        self._keep("firstUuid", key, found)
        return found

    def holds(self, shared_path, uuid):
        """Does this shared transcript contain the entry with this uuid? Once
        known it stays true; a copy's first entry is in the chat before the
        copy exists, so a no stays a no too (per file)."""
        try:
            st = shared_path.stat()
        except OSError:
            return False
        key = f"{uuid}|{file_key(st)}"
        cached = self.data["holds"].get(key, self.old.get("holds", {}).get(key))
        if isinstance(cached, bool):
            self._keep("holds", key, cached)
            return cached
        found = False
        try:
            with open(shared_path, "rb") as f, mmap.mmap(f.fileno(), 0, access=mmap.ACCESS_READ) as m:
                found = m.find(f'"uuid":"{uuid}"'.encode()) >= 0
        except (OSError, ValueError):
            pass
        self._keep("holds", key, found)
        return found

    def moved_from(self, path, st=None):
        """The chat this transcript continues, or "": closing a chat's terminal
        makes Claude move it to the background under a new id, its transcript
        a copy of the chat's history whose entries keep the old id in
        `session_id` (snake case; `sessionId` is the new one). The copy is at
        its top: the first entry with a `session_id` names another chat, and
        the last such entry before its own entries the chat it moved from
        (a chat moved twice carries both). Read once (and then only what
        was added while it's all copied entries): no `session_id` in its
        first MOVED_HEAD_LINES lines, or its own first, isn't a moved chat.
        Nor is one whose first such entry isn't in the chat it names, when
        that one's transcript is there: `session_id` is the id the process
        that wrote an entry started with, so after /clear (or /resume) in a
        chat the new conversation's entries carry the old id too, but they
        are new, not copied."""
        try:
            st = path.stat() if st is None else st
        except OSError:
            return ""
        key = file_key(st)
        rec = self.data["moved"].get(key) or self.old.get("moved", {}).get(key)
        if not (isinstance(rec, dict) and isinstance(rec.get("size"), int) and rec["size"] <= st.st_size
                and isinstance(rec.get("from"), str) and rec.get("copied") is not None
                and (not rec["from"] or not rec.get("done") or "at" in rec)):
            rec = {"size": 0, "lines": 0, "from": "", "done": False, "copied": False}
        if not rec.get("done") and rec["size"] < st.st_size:
            rec = dict(rec)
            own = path.stem
            try:
                with open(path, "rb") as f:
                    f.seek(rec["size"])
                    for line in f:
                        if not line.endswith(b"\n"):
                            break  # (never a half-written last line)
                        rec["size"] += len(line)
                        rec["lines"] += 1
                        if b'"session_id"' in line:
                            try:
                                e = json.loads(line)
                            except (ValueError, RecursionError):
                                e = None
                            sid = e.get("session_id") if isinstance(e, dict) else None
                            if valid_id(sid) and sid == own:
                                rec["done"] = True  # its own entries begin (or it never moved)
                                rec["at"] = to_ms(e.get("timestamp")) or 0  # (moved_at)
                            elif valid_id(sid) and not rec["copied"] and not self.copied(path, sid, e.get("uuid")):
                                rec["from"], rec["done"] = "", True  # (new entries: /clear, /resume)
                            elif valid_id(sid):
                                rec["from"], rec["copied"] = sid, True
                        if not rec["done"] and not rec["from"] and rec["lines"] >= MOVED_HEAD_LINES:
                            rec["done"] = True  # (no copied entries at its top)
                        if rec["done"]:
                            break
            except OSError:
                pass
        self._keep("moved", key, rec)
        return rec["from"]

    def moved_at(self, path, st):
        """When Claude moved the chat moved_from names to this transcript (ms):
        at its first own entry, else (none yet) when it was written last."""
        rec = self.data["moved"].get(file_key(st)) or {}
        return rec.get("at") or int(st.st_mtime * 1000)

    def went_its_way(self, st):
        """Has the copy moved_from looked at entries of its own?"""
        return bool((self.data["moved"].get(file_key(st)) or {}).get("at"))

    def copied(self, path, chat, uuid):
        """Can this entry of a transcript be a copy of the chat's: it's in
        that chat's transcript (in the same folder, else another one of the
        account's: Claude moves a transcript when its chat changes folder),
        or that's gone, so it can't be told."""
        source = path.with_name(f"{chat}.jsonl")
        if not source.exists():
            try:
                source = next(path.parent.parent.glob(f"*/{chat}.jsonl"), None)
            except OSError:
                source = None
            if source is None:
                return True
        return isinstance(uuid, str) and bool(uuid) and self.holds(source, uuid)

    def chat_info(self, path, st):
        """(name, cwd, has messages) of a transcript, read again only when it grew."""
        key = file_key(st)
        cached = self.data["chats"].get(key, self.old.get("chats", {}).get(key))
        if isinstance(cached, list) and len(cached) == 4 and cached[0] == st.st_size:
            self._keep("chats", key, cached)
            return cached[1], cached[2], cached[3]
        name, cwd, messages = read_chat_info(path, st.st_size)
        self._keep("chats", key, [st.st_size, name, cwd, messages])
        return name, cwd, messages

    def save(self):
        sections = ("transcripts", "firstUuid", "holds", "chats", "moved")
        kept = keep_unused(self.old, self.data, sections, time.time())
        if self.changed or kept or any(set(self.data[s]) != set(self.old.get(s, {})) for s in sections):
            try:
                write_json_atomic(self.path, self.data)
            except OSError:
                pass


MOVED_HEAD_LINES = 400  # a moved chat's copied entries are at its top (LinkCache.moved_from)
MOVED_SCAN_DAYS = 14  # transcripts changed this long ago aren't read for it (chat_moves)


def went_on(links, old, new):
    """Did a chat go on itself after Claude copied it (old, new: their
    transcripts): its newest prompt or reply isn't in the copy."""
    size, nbytes = file_size(old), PEEK_TAIL_BYTES
    while True:
        last = next((e for e in tail_entries(old, size, nbytes) if e.get("type") in ("user", "assistant")
                     and isinstance(e.get("uuid"), str)), None)
        if last is not None or nbytes >= size or nbytes >= PEEK_TAIL_MAX:
            return last is not None and not links.holds(new, last["uuid"])
        nbytes *= 4


def is_itself(links, profiles, old, new, st, note, find=transcript_path):
    """Is a chat (old: its id) still the chat it was, though Claude copied it
    (new: the copy's transcript, st: its stat): accounts share it and it went
    on since (went_on), or you moved it to an account, or kept it only there,
    after the copy was made (note: load_moved_accounts' of it), and that
    account doesn't have the copy. find: where an account has a chat's
    transcript (a check has them all listed, chat_moves)."""
    there = [(p, path) for p in profiles for path in [find(p, old)] if path is not None]
    if note is not None and note["at"] > links.moved_at(new, st) and any(
            p.key == note["profile"] and find(p, new.stem) is None for p, _ in there):
        return True
    return (len(there) > 1 or any(links_of(path) > 1 for _, path in there)) and any(went_on(links, path, new) for _, path in there)


def links_of(path):
    """How many names a file has (0: it's gone)."""
    try:
        return path.stat().st_nlink
    except OSError:
        return 0


def own_move(profile, chat, moves):
    """moved_chat for a chat of an account: one it shares and Claude copied on
    another account stays the chat it is here, where the copy isn't."""
    new = moved_chat(chat, moves)
    if new == chat or profile is None or transcript_path(profile, new) is not None:
        return new
    path = transcript_path(profile, chat)
    return chat if path is not None and links_of(path) > 1 else new


def chat_moves(ctx):
    """{chat id: the id it moved to}, of the chats Claude moved to the
    background under a new id (LinkCache.moved_from), the newest move of
    each, not one that's still a chat of its own (is_itself); read from the transcripts changed in the last MOVED_SCAN_DAYS,
    once per check."""
    found = getattr(ctx, "moves", None)
    if found is not None:
        return found
    moves, copies, itself = {}, {}, set()
    since = ctx.now_ms / 1000 - MOVED_SCAN_DAYS * 86400
    for t, _p, f, st in all_transcripts(ctx):  # (newest first)
        if t < since:
            break
        old = ctx.links.moved_from(f, st)
        if old and old != f.stem and old not in moves:
            moves[old] = f.stem
            copies[old] = (f, st)
    notes = load_moved_accounts(cache_dir(ctx.home)) if copies else {}
    at, wanted = {}, set(copies) | {new.stem for new, _ in copies.values()}
    for _t, p, f, _st, sid, _folder in transcript_rows(ctx) if copies else ():
        if sid in wanted:
            at.setdefault((p.key, sid), f)  # (the newest, as transcript_path)
    for old, (new, st) in copies.items():
        if is_itself(ctx.links, ctx.profiles, old, new, st, notes.get(old), lambda p, sid: at.get((p.key, sid))):
            del moves[old]
            itself.add(old)
            if ctx.links.went_its_way(st):
                itself.add(new.stem)
    ctx.itself = itself  # (chats of their own, though they begin alike: recent_chats)
    ctx.moves = moves
    return moves


def begins_with_entry(ctx, path):
    """The first entry of a transcript, by which a chat and its copies are
    known as one; its own id for one that's still a chat of its own (is_itself)."""
    chat_moves(ctx)
    return path.stem if path.stem in ctx.itself else ctx.links.first_uuid(path)


def move_copies(ctx):
    """The chats of chat_moves that are still there for other accounts, which
    share them: what Claude made of them is a copy, and they may go on."""
    moves = chat_moves(ctx)
    return sorted({f.stem for _, _, f, st in all_transcripts(ctx) if st.st_nlink > 1 and f.stem in moves}) if moves else []


def moved_chat(chat, moves):
    """The id a chat goes on under now: where it moved to, and on (chat_moves)."""
    seen = {chat}
    while chat in moves and moves[chat] not in seen:
        chat = moves[chat]
        seen.add(chat)
    return chat


def continuation(home, extra_dirs, profile_key, chat):
    """The id a chat of this computer goes on under now (on the account
    asked for: own_move), read from the transcripts in its folder (and links.json, where the status
    checks keep what they read of them), or chat itself."""
    profiles = discover_profiles(home, extra_dirs)
    profile = next((p for p in profiles if matches_profile(p, profile_key)), None) if profile_key else None
    folders = []
    for p in ([profile] if profile is not None else []) + profiles:
        path = transcript_path(p, chat)
        if path is not None and path.parent not in folders:
            folders.append(path.parent)
    if not folders:
        return chat
    links = LinkCache(cache_dir(home) / "links.json")
    since = time.time() - MOVED_SCAN_DAYS * 86400
    moves, copies, found = {}, {}, []
    for folder in folders:
        try:
            files = [f for f in folder.glob("*.jsonl") if not side_copy(f.name)]
        except OSError:
            continue
        for f in files:
            try:
                st = f.stat()
            except OSError:
                continue
            if valid_id(f.stem) and st.st_mtime >= since:
                found.append((st.st_mtime, f, st))
    for _, f, st in sorted(found, key=lambda c: -c[0]):
        old = links.moved_from(f, st)
        if old and old != f.stem and old not in moves:
            moves[old] = f.stem
            copies[old] = (f, st)
    if chat in moves and is_itself(links, profiles, chat, *copies[chat], load_moved_accounts(cache_dir(home)).get(chat)):
        return chat
    return own_move(profile, chat, moves)


def finished_reply(e):
    """Claude's test for a finished assistant reply (its transcript `I()`)."""
    msg = e.get("message")
    return (e.get("type") == "assistant" and e.get("isApiErrorMessage") is not True
            and isinstance(msg, dict) and isinstance(msg.get("stop_reason"), str))


def shared_transcripts(folder, ctx):
    """Shared (hard-linked) transcripts in a project folder, by name. A status
    check takes them from its list of every transcript (all_transcripts, made
    before its rows), once per check; else the folder is read."""
    listed = getattr(ctx, "transcripts", None)
    if listed is not None:
        by_folder = getattr(ctx, "shared_files", None)
        if by_folder is None:
            by_folder = ctx.shared_files = {}
            for _t, _p, f, st in listed:
                if st.st_nlink > 1:
                    by_folder.setdefault(f.parent, []).append(f)
            for files in by_folder.values():
                files.sort()
        return by_folder.get(folder, [])
    try:
        files = sorted(f for f in folder.glob("*.jsonl") if not side_copy(f.name))
    except OSError:
        return []
    out = []
    for t in files:
        try:
            if t.stat().st_nlink > 1:
                out.append(t)
        except OSError:
            continue
    return out


def project_folders(profile, ids, cwd):
    """Project folders (projects/<key>) a session's transcripts can be in."""
    folders = []
    for sid in ids:
        path = transcript_path(profile, sid)
        if path is not None:
            folders.append(path.parent)
    if cwd:
        folders.append(profile.path / "projects" / re.sub(r"[^A-Za-z0-9]", "-", cwd))
    return list(dict.fromkeys(f for f in folders if f.is_dir()))


def continued_from(profile, ids, cwd, ctx):
    """The shared chat whose `continued-in` record names one of these ids (a
    background session that took the chat over gets an id of its own)."""
    wanted = {i for i in ids if valid_id(i)}
    for folder in project_folders(profile, ids, cwd):
        for t in shared_transcripts(folder, ctx):
            rec = ctx.links.transcript(t)
            if rec and any(c[0] in wanted for c in rec["conts"]) and t.stem not in wanted:
                return t.stem
    return None


def copied_from(profile, session_id, ctx):
    """The shared chat this session's transcript is a copy of: Claude forked it
    and the copy starts with the chat's history (its first entry's uuid is in
    the shared transcript)."""
    path = transcript_path(profile, session_id)
    if path is None:
        return None
    uuid = ctx.links.first_uuid(path)
    if not uuid:
        return None
    for t in shared_transcripts(path.parent, ctx):
        if t != path and ctx.links.holds(t, uuid):
            return t.stem
    return None


def chat_link(row, job, profile, ctx):
    """(chatId, shared info or None) of a row.

    chatId is the conversation the row shows: its own transcript, or the one
    its background job went on in after a /clear (cleared_to), or, when its
    own file holds no messages, the chat it took over (the job's
    resumeSessionId, else the chat whose `continued-in` record names it).
    """
    own = row["sessionId"]
    job = job if isinstance(job, dict) else {}
    chat, continues = own, None
    now_on = cleared_to(job, own, profile)
    row["cleared"] = now_on is not None
    if now_on is not None:
        chat = now_on
    elif not has_own_messages(profile, own):
        target = job.get("resumeSessionId") if valid_id(job.get("resumeSessionId")) else None
        if target == own:
            target = None
        if target is None:
            target = continued_from(profile, [own, job.get("sessionId")], row["cwd"], ctx)
        if target is not None:
            chat, continues = target, target
    info = shared_info(chat, profile, ctx.profiles)
    if info:
        if continues:
            info["continues"] = continues
        return chat, info
    # Not shared itself: a copy of a shared chat? The job may name it; else
    # its history gives it away.
    origin = None
    for k in ("forkParentSessionId", "resumeSessionId"):
        candidate = job.get(k)
        if valid_id(candidate) and candidate != chat and transcript_path(profile, candidate) is not None:
            origin = candidate
            break
    if origin is None or not shared_info(origin, profile, ctx.profiles):
        origin = copied_from(profile, chat, ctx)
    if origin is not None:
        info = next((i for i in (shared_info(origin, p, ctx.profiles) for p in ctx.profiles) if i), None)
        if info:
            return chat, {**info, "forkOf": origin, "forkOn": profile.label}
    return chat, None


def cleared_to(job, own, profile):
    """The conversation a background job went on in under another id than
    the row's own, or None: when its session moves to another conversation
    (/clear in it), Claude writes that one's id to resumeSessionId and its
    transcript to linkScanPath together, and reads the job as that
    conversation from then on (resumeSessionId ?? sessionId). Not a job
    whose resumeSessionId names the chat it started from (a fork), which
    writes a transcript of its own."""
    now_on = job.get("resumeSessionId")
    scan = job.get("linkScanPath")
    if not valid_id(now_on) or now_on == own or not isinstance(scan, str) \
            or os.path.basename(scan) != now_on + ".jsonl":
        return None
    return now_on if transcript_path(profile, now_on) is not None else None


def handed_over(profile, chat, profiles):
    """The chat isn't this profile's any more: it has no transcript of it, and
    another profile has (a shared chat kept only there, sharing.py's
    --unshare). A background record of it left here is stale."""
    if transcript_path(profile, chat) is not None:
        return False
    return any(p.real != profile.real and transcript_path(p, chat) is not None for p in profiles)


def chat_id(session):
    """The conversation a row shows (a background session that took a chat
    over has an id of its own but is that chat)."""
    return session.get("chatId") or session["sessionId"]


def moved_to(chat, ctx):
    """Session id a chat moved on to, by Claude's own rule: its transcript's
    last `continued-in` record comes after its last finished reply."""
    for p in ctx.profiles:
        path = transcript_path(p, chat)
        if path is None:
            continue
        rec = ctx.links.transcript(path)
        if rec:
            after = [c[0] for c in rec["conts"] if c[1] > rec["final"]]
            return after[-1] if after else None
    return None


def chat_activity(chat, ids, ctx):
    """{profile: last time (ms) this chat was used there}, from the status-line
    snapshots, the prompt history and a sharing hook's lock."""
    seen = {}
    ids = [i for i in dict.fromkeys([chat, *ids]) if valid_id(i)]
    for p in ctx.profiles:
        snaps = snapshot_paths(ctx.snapshot_root, p, ids)
        times = [int(snaps[0][0] * 1000)] if snaps else []
        last_prompt = max((ctx.prompts.get(p.real, {}).get(i, 0) for i in ids), default=0)
        if last_prompt:
            times.append(last_prompt)
        if times:
            seen[p] = max(times)
    holder = lock_holder(chat, ctx.profiles)
    if holder is not None:
        p, when = holder
        seen[p] = max(seen.get(p, 0), when)
    return seen


REHOME_SLACK_MS = 60_000


def place_chats(groups, ctx):
    """List each conversation once.

    - A chat that moved on to a copy of itself (Claude's `continued-in` rule)
      isn't listed: the copy is, and accounts sharing the chat get a link to it.
    - A chat that runs somewhere is listed there; its finished background
      records elsewhere are left out (the row notes them as stopped copies).
    - A finished shared chat is listed under the account it was used on last.
      If that account has no record of it (e.g. you used it in a terminal
      there), the newest record moves there as a finished chat ("chat").
    """
    by_profile = {p.key: p for p in ctx.profiles}
    group_of = {key: g for g in groups for key in g["profileKeys"]}
    ctx.moved_on = set()
    rows = {}
    for g in groups:
        for s in g["sessions"]:
            rows.setdefault(chat_id(s) or s["key"], []).append((g, s))

    def is_record(s):  # a finished background record with no process
        return s["state"] == "done" and s["pid"] is None

    def note_stopped(keep, gone):
        for _, k in keep:
            for _, s in gone:
                if s["kind"] == "bg" and s["profile"] != k["profile"]:
                    if k["shared"] is not None:
                        stopped = k["shared"].setdefault("stoppedCopies", [])
                        if s["profile"] not in stopped:
                            stopped.append(s["profile"])

    def drop(entries):
        for g, s in entries:
            if g is not None:
                g["sessions"] = [x for x in g["sessions"] if x is not s]

    # A shared chat that moved on to a listed copy of itself
    forks = {}
    for g in groups:
        for s in g["sessions"]:
            if s["shared"] and s["shared"].get("forkOf"):
                forks.setdefault(s["shared"]["forkOf"], []).append(s)
    for chat, entries in list(rows.items()):
        if not any(s["shared"] and not s["shared"].get("forkOf") for _, s in entries) or chat not in forks:
            continue
        target = moved_to(chat, ctx)
        if target is None:  # it didn't move on (a fork's jobSessionId is often None too)
            continue
        copy = next((f for f in forks[chat] if target in (f["sessionId"], f.get("jobSessionId"))), None)
        if copy is None:
            continue
        if all(is_record(s) for _, s in entries):
            copy["shared"]["movedHere"] = True
            ctx.moved_on.add(chat)
            drop(entries)
            note_stopped([(None, copy)], entries)
            del rows[chat]

    # A finished shared chat that moved on to a chat listed anyway: its copy
    # was shared too, so it's a shared chat of its own rather than a copy
    listed = {i: s for g in groups for s in g["sessions"]
              for i in (s["sessionId"], s.get("jobSessionId"), chat_id(s)) if i}
    for chat, entries in list(rows.items()):
        if not any(s["shared"] for _, s in entries) or not all(is_record(s) for _, s in entries):
            continue
        target = moved_to(chat, ctx)
        if target is None or target == chat or target not in listed or chat_id(listed[target]) == chat:
            continue
        ctx.moved_on.add(chat)
        drop(entries)
        del rows[chat]

    for chat, entries in rows.items():
        shared = next((s["shared"] for _, s in entries if s["shared"] and not s["shared"].get("forkOf")), None)
        active = [(g, s) for g, s in entries if not is_record(s)]
        noted = None
        if shared is not None and chat in (getattr(ctx, "moved_accounts", None) or {}):
            noted = moved_account(chat, chat_activity(
                chat, [i for _, s in entries for i in (s["sessionId"], s.get("jobSessionId"))], ctx), ctx)
        if noted is not None:
            # (not its background record on the account it left, nor one that says it needs you: that
            # Claude was stopped for the move)
            active = [(g, s) for g, s in active if s["pid"] is not None or s["state"] == "working"
                      or s["profileDir"] == noted[0].key]
        if shared is not None and any(s["pid"] is not None or s["state"] == "working" for _, s in active):
            # A shared chat that runs in a session on one account isn't also
            # listed for a background job on another that has stopped (at its
            # usage limit, say) and has no process now: that's the chat's old copy
            active = [(g, s) for g, s in active if s["pid"] is not None or s["kind"] != "bg" or s["state"] == "working"]
        if active:
            stale = [(g, s) for g, s in entries if not any(s is t for _, t in active)]
            drop(stale)
            note_stopped(active, stale)
            continue
        entries = sorted(entries, key=lambda e: -(e[1]["since"] or 0))
        newest_g, newest = entries[0]
        if shared is None:
            drop(entries[1:])
            continue
        # Finished everywhere: which account used it last?
        seen = chat_activity(chat, [i for _, s in entries for i in (s["sessionId"], s.get("jobSessionId"))], ctx)
        for g, s in entries:
            p = by_profile.get(s["profileDir"])
            if p is not None:
                seen[p] = max(seen.get(p, 0), s["since"] or 0)
        listed = {by_profile.get(s["profileDir"]) for _, s in entries}
        home = max(seen, key=lambda p: seen[p]) if seen else None
        if noted is not None:
            home = noted[0]
            seen[home] = max(seen.get(home, 0), noted[1])
        if home is None or home in listed or home.key not in group_of \
                or noted is None and seen[home] - max((seen.get(p, 0) for p in listed if p is not None), default=0) < REHOME_SLACK_MS:
            keep_p = home if home in listed else by_profile.get(newest["profileDir"])
            keep = next(((g, s) for g, s in entries if s["profileDir"] == getattr(keep_p, "key", None)), entries[0])
            if noted is not None and keep[1]["profileDir"] == noted[0].key:
                keep[1]["movedAt"] = noted[1]
            gone = [e for e in entries if e[1] is not keep[1]]
            drop(gone)
            note_stopped([keep], gone)
            continue
        # Last used on an account with no record of it: list it there
        moved = dict(newest, shared=dict(newest["shared"]) if newest["shared"] else None)
        moved.update({
            "key": f"{home.key}/{chat}/chat", "profileDir": home.key, "profile": home.label,
            "sessionId": chat, "chatId": chat, "pid": None, "kind": "chat", "entrypoint": "",
            "state": "done", "reason": "", "waitingFor": "", "detail": "", "since": seen[home],
            "startedAt": None, "jobId": None, "jobSessionId": None,
            "context": None, "contextLeft": None, "contextNear": False, "model": None, "effort": None, "costUsd": None,
            "formerIds": [i for _, s in entries for i in (s["sessionId"], s.get("jobSessionId")) if i],
            **({"movedAt": noted[1]} if noted is not None else {}),
        })
        ids = [chat, *(i for _, s in entries for i in (s["sessionId"], s.get("jobSessionId")))]
        attach_snapshot(moved, ctx.snapshot_root, home, ids)
        reply_context(moved, ctx.snapshot_root, home, ids)
        drop(entries)
        if moved["shared"] is not None:
            moved["shared"].pop("stoppedCopies", None)
        note_stopped([(None, moved)], entries)
        group_of[home.key]["sessions"].append(moved)


def follow_moved(groups, ctx):
    """A chat Claude moved to the background under a new id (chat_moves) is
    that one now: a row of its old id with no process isn't listed (a
    process still on the old id is a chat at work, and stays), nor is the
    old id among the recent chats. Nor is one whose background process lives
    on idle there, shown in no terminal (Claude's service keeps one for
    hours): a Talpy Chat window on it would stay on the old copy, and what it
    sends or picks would go there."""
    moves = chat_moves(ctx)
    if not moves:
        return
    left = lambda s: s.get("kind") == "bg" and s["state"] not in ("working", "waiting")
    rows = [s for g in groups for s in g["sessions"]]
    if any(s["pid"] is not None and chat_id(s) in moves and left(s) for s in rows):
        clients, reals = attach_clients(), {p.key: p.real for p in ctx.profiles}
        bg = [s for s in rows if s.get("kind") == "bg"]
        left = lambda s, idle=left: idle(s) and not attached_in(s, bg, clients, reals)
    for g in groups:
        g["sessions"] = [s for s in g["sessions"] if chat_id(s) not in moves or s["pid"] is not None and not left(s)]
    ctx.moved_on = set(getattr(ctx, "moved_on", None) or ()) | set(moves)


def note_moved(groups, ctx):
    """The row of a chat Claude moved to the background under a new id
    (chat_moves) says so: "movedFrom": {"id": the id it had, "at": when
    (ms; its background job's start, else None)}."""
    back = {new: old for old, new in chat_moves(ctx).items()}
    if not back:
        return
    for g in groups:
        for s in g["sessions"]:
            cid = chat_id(s)
            if cid not in back:
                continue
            job = read_job(ctx.profiles, cid[:8])
            at = to_ms(job.get("createdAt")) if isinstance(job, dict) and job.get("sessionId") == cid else None
            s["movedFrom"] = {"id": back[cid], "at": at}


def list_kept(groups, ctx, kept):
    """A chat that keeps going (kept: keep.json's entries) stays listed until
    it's let go, with or without a process, as a background one: one whose
    terminal was closed has no row of its own, so it gets one (kind "chat",
    under the id it goes on under now), with what stopped it."""
    moves = chat_moves(ctx)
    listed = {i for g in groups for s in g["sessions"] for i in (s["sessionId"], s.get("chatId"), s.get("jobSessionId")) if i}
    group_of = {key: g for g in groups for key in g["profileKeys"]}
    for k in kept:
        chat = moved_chat(k["chat"], moves)
        if chat in listed:
            continue
        mine = [p for p in ctx.profiles if matches_profile(p, k["profile"])]
        profile, path = next(((p, transcript_path(p, chat)) for p in mine + ctx.profiles
                              if p.key in group_of and transcript_path(p, chat) is not None), (None, None))
        if path is None:
            continue
        try:
            st = path.stat()
        except OSError:
            continue
        name, cwd, _ = ctx.links.chat_info(path, st)
        cwd = cwd or (k.get("folder") if isinstance(k.get("folder"), str) else "")
        row = make_session(profile, ctx.home, sid=chat, pid=None, name=clean_text(name or k.get("name") or "", 80),
                           cwd=cwd, kind="chat", entrypoint="", state="done", reason="", waiting_for="", detail="",
                           since=int(st.st_mtime * 1000), started_at=None)
        row["key"] = f"{profile.key}/{chat}/chat"
        group_of[profile.key]["sessions"].append(finish_row(row, None, None, profile, ctx, alive=False))
        listed.add(chat)


def kept_turns(home, extra_dirs, kept, moves):
    """How each chat here that keeps going from the computer that asks
    stands (an SSH host's or a container's run, --kept-chats): {its id (as
    it goes on now, moves): {"turn": last_turn} (with "starting": True,
    job_starting), {"gone": True} or, with its account not found here now,
    {"away": True}}."""
    profiles = discover_profiles(home, extra_dirs)
    out = {}
    for k in kept:
        chat = moved_chat(k["chat"], moves)
        mine = [p for p in profiles if matches_profile(p, k["profile"])]
        path = next((t for t in (transcript_path(p, chat) for p in mine + profiles) if t is not None), None)
        out[chat] = {"turn": last_turn(path)} if path is not None else {"gone" if mine else "away": True}
        if path is not None and job_starting(profiles, chat, time.time() * 1000):
            out[chat]["starting"] = True
    return out


def link_shared_elsewhere(groups):
    """A shared chat is listed once. Give every other account it's shared with
    a pointer to it (`sharedHere`), unless that account lists the chat itself
    or a copy of it. A chat that moved on to a copy points to the copy."""
    for g in groups:
        g["sharedHere"] = []
    listed = {chat_id(s) for g in groups for s in g["sessions"]}
    pointed = set()  # (account, chat): a chat listed twice (open on two accounts) gets one pointer
    for g in groups:
        for s in g["sessions"]:
            info = s["shared"]
            if not info:
                continue
            copy = bool(info.get("forkOf"))
            if copy and not (info.get("movedHere") and info["forkOf"] not in listed):
                continue
            chat = info["forkOf"] if copy else chat_id(s)
            for h in groups:
                if h is g or not set(h["profiles"]) & set(info["profiles"]):
                    continue
                if any(chat_id(t) == chat or (t["shared"] or {}).get("forkOf") == chat for t in h["sessions"]):
                    continue
                if (id(h), chat) in pointed:
                    continue
                pointed.add((id(h), chat))
                h["sharedHere"].append({
                    "key": f"{s['key']}/shared",
                    "sessionId": s["sessionId"],
                    "name": s["name"],
                    "cwdShort": s["cwdShort"],
                    "state": s["state"],
                    "reason": s["reason"],
                    "since": s["since"],
                    "profile": s["profile"],
                    "profileDir": s["profileDir"],
                    "copy": copy,
                    "stoppedHere": any(p in h["profiles"] for p in info.get("stoppedCopies", [])),
                })


# Hooks can hold a shared chat to one session at a time: the session using it
# writes ~/.local/state/claude-shared-chats/lock-<id> on each prompt and tool
# call. The widget doesn't install such hooks; where they are set up, their
# lock tells it who has the chat open and where it was used last.


def lock_path(session_id):
    state = Path(os.environ.get("XDG_STATE_HOME") or Path.home() / ".local/state") / "claude-shared-chats"
    return state / f"lock-{session_id}"


def read_lock(session_id):
    """(pid, start, config dir, mtime) from a shared chat's lock
    (`<pid>-<start> <config dir>`), or None."""
    if not valid_id(session_id):
        return None
    path = lock_path(session_id)
    text = read_text(path)
    if not text:
        return None
    holder, _, folder = text.strip().partition(" ")
    pid, _, start = holder.partition("-")
    if not pid.isdigit() or not folder:
        return None
    return int(pid), start or None, folder, mtime(path)


def profile_of(folder, all_profiles):
    try:
        real = Path(folder).resolve()
    except (OSError, RuntimeError):
        return None
    return next((p for p in all_profiles if p.real == real), None)


def shared_holder(session_id, all_profiles, unsure=False):
    """Profile whose session holds a shared chat open, from its lock, if that
    process is still alive (unsure: or may be, may_run)."""
    lock = read_lock(session_id)
    if lock is None or not (may_run if unsure else is_alive)({"pid": lock[0], "procStart": lock[1]}):
        return None
    p = profile_of(lock[2], all_profiles)
    return p.label if p else None


def lock_holder(session_id, all_profiles):
    """(profile, ms) of the last session that used a shared chat: the lock is
    rewritten on each prompt and tool call, and stays after the session ends."""
    lock = read_lock(session_id)
    if lock is None or lock[3] is None:
        return None
    p = profile_of(lock[2], all_profiles)
    return (p, int(lock[3] * 1000)) if p else None


# ---------------------------------------------------------------- chats moved to another account
#
# A chat shared between accounts is one file: nothing in it says which account
# goes on with it. Where you moved it to (sharing.py's give_to, or kept it
# only on) is noted in moved-chats.json, on the machine the chat is on: from
# then on it's listed there and goes on there (its next message, a go-on, a
# queued reply), before anything was said there too, until it's used on
# another account again (a prompt or a status line of it there).

MOVED_ACCOUNTS_FILE = "moved-chats.json"
MOVED_ACCOUNTS_KEPT = 500  # the newest moves noted


def load_moved_accounts(cache_root):
    """{chat id: {"profile": the key of the account it was moved to, "at":
    when (ms), "ran": {"model"?, "effort"?}, what it had run with till then}}"""
    data = read_json(state_dir(cache_root) / MOVED_ACCOUNTS_FILE)
    ran = lambda m: {k: v for k, v in m["ran"].items() if k in ("model", "effort") and isinstance(v, str)} \
        if isinstance(m.get("ran"), dict) else {}
    return {c: {"profile": m["profile"], "at": int(number(m.get("at")) or 0), "ran": ran(m)} for c, m in data.items()
            if valid_id(c) and isinstance(m, dict) and isinstance(m.get("profile"), str) and m["profile"]} \
        if isinstance(data, dict) else {}


def note_moved_account(cache_root, chat_id, profile_key, now_ms=None, ran=None):
    """You moved a chat of this machine to the account profile_key (ran: the
    model and effort it had run with: ran_with)."""
    state = state_dir(cache_root)
    private_dir(state)
    with open(state / "moved-chats.lock", "a") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        moved = load_moved_accounts(cache_root)
        moved[chat_id] = {"profile": profile_key, "at": int(time.time() * 1000) if now_ms is None else now_ms,
                          "ran": {k: v for k, v in (ran or {}).items() if k in ("model", "effort") and v}}
        newest = sorted(moved, key=lambda c: -moved[c]["at"])[:MOVED_ACCOUNTS_KEPT]
        write_json_atomic(state / MOVED_ACCOUNTS_FILE, {c: moved[c] for c in newest}, private=True)


def moved_account(chat, seen, ctx):
    """(the profile a chat was moved to, when), while it still has the chat
    and no other was used for it since (seen: chat_activity's), else None."""
    note = (getattr(ctx, "moved_accounts", None) or {}).get(chat)
    p = next((q for q in ctx.profiles if q.key == note["profile"]), None) if note else None
    if p is None or transcript_path(p, chat) is None \
            or any(at > note["at"] + REHOME_SLACK_MS for q, at in seen.items() if q.real != p.real):
        return None
    return p, note["at"]


def open_chats(profiles, chat_id, profile=None, unsure=False):
    """[(entry, profile it runs on)] of each Claude that has a chat open: a
    shared one can be open on two accounts at once. A background job that
    went on in it after a /clear has it open too (cleared_to), under its
    first id. Where profile has it open, its own alone: what you do in that
    account's row is for it. unsure: each that may have it open (may_run)."""
    def has_it(entry, *on):
        if entry.get("sessionId") == chat_id:
            return True
        job = read_job(dict.fromkeys(on), entry.get("jobId")) if entry.get("kind") == "bg" else None
        return job is not None and cleared_to(job, entry.get("sessionId"), on[0]) == chat_id
    found = [(entry, runs_on) for entry, runs_on, holder in live_entries_all(profiles, unsure)
             if entry.get("kind") in SESSION_KINDS and not entry.get("spare") and has_it(entry, runs_on, holder)]
    return [f for f in found if profile is not None and f[1].real == profile.real] or found


def open_twice(profiles, chat_id, unsure=False):
    """Why a chat's Claude isn't ended to go on with it elsewhere: Claudes on
    two accounts have it open, and the other would still. None: they don't."""
    on = list({p.real: p.label for _, p in open_chats(profiles, chat_id, unsure=unsure)}.values())
    return f"It's open on {', '.join(on[:-1])} and {on[-1]}. Exit it on one of them first." if len(on) > 1 else None


def account_of(home, profiles, chat, profile):
    """The profile a chat goes on with when profile is asked for: the one it
    was moved to since (moved_account; a window, a queued go-on or a chat
    that keeps going may still name the one it was on; never one you hid),
    or, moved once, the one it's open on now, profile first; else profile."""
    cache_root = cache_dir(home)
    moved = load_moved_accounts(cache_root)
    if chat not in moved:
        return profile
    running = open_chats(profiles, chat, profile)
    if running:
        return running[0][1]
    profiles = shown_profiles(profiles, cache_root)
    ctx = Context(profiles=profiles, snapshot_root=cache_root / "statusline", moved_accounts=moved,
                  prompts={p.real: last_prompts(history_tail(p)) for p in profiles})
    found = moved_account(chat, chat_activity(chat, [], ctx), ctx)
    return found[0] if found else profile


def ran_on(home, profiles, chat_id):
    """The account a chat ran on last, or was moved to since, of those that have it, or None."""
    root = cache_dir(home)
    note = load_moved_accounts(root).get(chat_id)

    def when(p):
        times = [t for t, _ in snapshot_paths(root / "statusline", p, [chat_id])[:1]]
        times.append(mtime(p.path / "jobs" / chat_id[:8] / "state.json") or 0)
        return max(times + ([note["at"] / 1000] if note and note["profile"] == p.key else []))
    return max((p for p in profiles if transcript_path(p, chat_id) is not None), key=when, default=None)


def ran_with(home, profile, chat_id, settings=False):
    """{"mode", "model", "effort"} a chat last ran with on an account (None:
    not known): its background job's saved options (Claude rewrites them on a
    mode change, /model and /effort in it), or, when it ran in a terminal
    after the job, the model and effort its status line named since and the
    mode of your prompts since (latest_mode); else its
    transcript and its status line. "ultracode" where the chat noted it as
    on. settings: with no effort known, the one the account's settings give
    it (account_effort), for a chat that goes on on another account."""
    path = transcript_path(profile, chat_id)
    if path is None:
        return {"mode": None, "model": None, "effort": None}
    state = profile.path / "jobs" / chat_id[:8] / "state.json"
    job = read_json(state)
    flags = saved_flags(job.get("respawnFlags")) if isinstance(job, dict) and job.get("sessionId") == chat_id else {}
    peek = chat_peek(path) or {}
    model, effort = chat_model(home, profile, chat_id, path)
    if peek.get("ultracode") and effort in (None, "xhigh"):
        effort = ULTRACODE   # (the status line says xhigh for it)
    snaps = snapshot_paths(cache_dir(home) / "statusline", profile, [chat_id]) if flags else []
    if snaps and snaps[0][0] > (mtime(state) or 0):
        saved = flags.get("model")
        if model and saved and saved.split("[")[0] not in model:   # (an alias of the same model stays the alias)
            flags["model"] = model
        flags["effort"] = effort or flags.get("effort")
    mode = peek.get("mode") or scan_mode(path, file_size(path))
    if flags.get("mode") and mode:
        mode = latest_mode(flags["mode"], mtime(state), mode, path, bool(snaps and snaps[0][0] > (mtime(state) or 0)))
    return {"mode": mode or flags.get("mode"), "model": flags.get("model") or model,
            "effort": flags.get("effort") or effort or (account_effort(profile.path, model or flags.get("model")) if settings else None)}


ASKS_MORE = ("default", "manual", "plan", "dontAsk", "acceptEdits", "auto", "bypassPermissions")  # (first to last)


def latest_mode(saved, saved_at, named, path, terminal):
    """The permission mode a chat was in last: the one its background job saved (at saved_at, seconds) or the one its
    transcript names; when which came last isn't known (terminal: it may have run in one since), the one that asks more."""
    if saved == named:
        return saved
    named_at = mode_named_at(path)
    if named_at is not None and saved_at is not None:
        if named_at > saved_at * 1000:
            return named
        if not terminal:
            return saved
    return min((saved, named), key=lambda m: ASKS_MORE.index(m) if m in ASKS_MORE else len(ASKS_MORE))


def ran_last(home, profiles, chat_id, profile):
    """What a chat on more than one account, or moved to this one, last ran
    with, on whichever of them that was (ran_with), so it goes on the same on
    profile, whose own settings and older job would change it; None: it's
    profile's alone, and goes on there as Claude has it."""
    path = transcript_path(profile, chat_id)
    if path is None:
        return None
    # (its file is each account's: linked, or in a projects folder they share; seen first, as most chats are one account's)
    several = linked(path) or any(p.real != profile.real and same_path(p.path / "projects", profile.path / "projects") for p in profiles)
    others = [p for p in profiles if p.real != profile.real and same_path(transcript_path(p, chat_id), path)] if several else []
    if not others and chat_id not in load_moved_accounts(cache_dir(home)):
        return None
    return ran_with(home, ran_on(home, [profile, *others], chat_id) or profile, chat_id, settings=True)


def linked(path):
    """Whether a file has more than one name (a shared chat's, on each account)."""
    try:
        return os.stat(path).st_nlink > 1
    except OSError:
        return False


def same_path(a, b):
    try:
        return a is not None and b is not None and os.path.samefile(a, b)
    except OSError:
        return False


def kept_options(home, profiles, chat_id, profile):
    """claude's options that reopen a chat on profile as it last ran on
    another of its accounts (ran_last), or none: a chat of profile's alone."""
    ran = ran_last(home, profiles, chat_id, profile)
    return go_on_options(ran["mode"], ran["model"], ran["effort"]) if ran else []


def account_title(profiles, profile):
    """An account's name as its group in the status has it: "work · Max"."""
    members = next((m for _, m in group_profiles(profiles) if any(p.real == profile.real for p in m)), [profile])
    named = next((p for p in members if not p.is_default), members[0])
    plan = next((p.plan for p in members if p.plan), None)
    return f"{named.label} · {plan}" if plan else named.label


def chat_changed_account(cache_root, chat, profile_key, account="", host="", moved_ms=None):
    """A chat (of host's) goes on with another account now: that it keeps
    going, and its queued go-ons and replies, go with it. Left on the old
    one, a go-on would take the chat back there, on that account's plan, and
    end the Claude that has it open on the new one. moved_ms: you moved it,
    now: what waited for the old account's limit waits no longer, a message
    for its turn's end too, nor one its background service there refused (one
    due while the new account is at its own limit waits for that: jump.py
    --requeue)."""
    host = host or ""

    def keep(data):
        k = next((k for k in data["chats"] if k["chat"] == chat and k["host"] == host), None)
        if k is None or k["profile"] == profile_key:
            return False
        k["profile"] = profile_key
        if moved_ms:
            k["movedAt"] = moved_ms  # (a host's answer from before says where it was: look_after_host_kept)
        if moved_ms and k.get("cappedUntil"):
            k["cappedUntil"] = min(k["cappedUntil"], moved_ms - 60_000)  # (it goes on at once: kept_step)
        return True

    def queued(tasks):
        mine = [t for t in tasks if t.get("chat") == chat and (t.get("host") or "") == host and t.get("profile") != profile_key]
        for t in mine:
            t.update(profile=profile_key, account=account or profile_key)
            if moved_ms and t.get("why") != "retry" and number(t.get("startAt")):
                t["startAt"] = min(t["startAt"], moved_ms)
                t.pop("requeuedAt", None)
        return bool(mine)
    # (looked at first: no file written, nor a lock taken, for a chat that neither keeps going nor waits)
    if any(k["chat"] == chat and k["host"] == host for k in load_keep(cache_root)["chats"]):
        change_keep(cache_root, keep)
    if any(t.get("chat") == chat and (t.get("host") or "") == host for t in load_queue(cache_root)):
        change_queue(cache_root, edit=queued)


# ---------------------------------------------------------------- recent chats

RECENT_CHATS = 5
RECENT_CHECKED = 200  # past an account's first page, how many more of its chats are counted one by one (then by file)
TITLE_READ_BYTES = 65536
TITLE_KINDS = (("custom-title", "customTitle"), ("agent-name", "agentName"), ("ai-title", "aiTitle"),
               ("summary", "summary"))


def read_chat_info(path, size):
    """(name, cwd, has messages) of a transcript, from its first and last 64 KB.
    The name is what you renamed the chat to, else its session name, else
    Claude's title for it, else its first prompt."""
    try:
        with open(path, "rb") as f:
            head = f.read(TITLE_READ_BYTES)
            if size > 2 * TITLE_READ_BYTES:
                f.seek(size - TITLE_READ_BYTES)
            tail = f.read() if size > TITLE_READ_BYTES else b""
    except OSError:
        return "", "", False
    lines = head.splitlines()[:-1 if len(head) == TITLE_READ_BYTES else None]
    if tail:
        lines += tail.splitlines()[1:]
    found, cwd, first_prompt, messages = {}, "", "", False
    for line in lines:
        if not line.startswith(b"{"):
            continue
        try:
            e = json.loads(line)
        except (ValueError, RecursionError):
            continue
        if not isinstance(e, dict):
            continue
        kind = e.get("type")
        for name, field in TITLE_KINDS:
            if kind == name and isinstance(e.get(field), str) and e[field].strip():
                found[name] = e[field]
        if kind in ("user", "assistant"):
            messages = True
            if isinstance(e.get("cwd"), str) and e["cwd"].startswith("/"):
                cwd = e["cwd"]
            if kind == "user" and not first_prompt and not e.get("isMeta"):
                content = e["message"].get("content") if isinstance(e.get("message"), dict) else None
                if isinstance(content, list):  # (its first words: after the editor's notes of a Claude Code panel's)
                    content = next((t for t in (typed_part(c["text"]) for c in content if isinstance(c, dict)
                                                and c.get("type") == "text" and isinstance(c.get("text"), str)) if t.strip()), "")
                elif isinstance(content, str):
                    content = typed_part(content)
                if isinstance(content, str):
                    first_prompt = your_words(content)
    name = next((found[k] for k, _ in TITLE_KINDS if k in found), first_prompt)
    return clean_text(name, 80), cwd, messages


def note_apart(groups, ctx):
    """The rows of chats whose copies came apart ("apart": the labels of the
    accounts with another file of the same id than the row's account:
    Claude writes a transcript anew now and then, and a shared chat's other
    accounts keep the file it had; sharing.join_copies). An account's file is
    its newest one, as sharing.copies takes it: Claude leaves an older one
    behind when a chat changes folders."""
    files = {}  # {chat: {profile's key: (profile, (device, inode)) of its newest file}}
    for _, p, _, st, sid, _ in transcript_rows(ctx):  # (newest first)
        files.setdefault(sid, {}).setdefault(p.key, (p, (st.st_dev, st.st_ino)))
    split = {sid: by_key for sid, by_key in files.items() if len(by_key) > 1 and len({at for _, at in by_key.values()}) > 1}
    if not split:
        return
    for g in groups:
        for row in (*g["sessions"], *g.get("recent", []), *g.get("starred", [])):
            by_key = split.get(row.get("chatId") or row["sessionId"], {})
            mine = by_key.get(row["profileDir"])
            others = [p.label for p, at in by_key.values() if mine is not None and at != mine[1]]
            if others:
                row["apart"] = list(dict.fromkeys(others))


def note_open_twice(groups):
    """The rows of a chat Claude has open on two accounts at once: each says
    where else ("alsoOn": those accounts' labels)."""
    rows = {}
    for g in groups:
        for s in g["sessions"]:
            if s.get("pid") is not None:
                rows.setdefault(s.get("chatId") or s["sessionId"], []).append(s)
    for same in rows.values():
        for s in same:
            others = list(dict.fromkeys(o["profile"] for o in same if o["profileDir"] != s["profileDir"]))
            if others:
                s["alsoOn"] = others


def count_chats(groups):
    """{state: how many chats}: one listed twice (open on two accounts, or
    in two terminals) counts once, by its most urgent row."""
    states = {}
    for g in groups:
        for s in g["sessions"]:
            chat = s.get("chatId") or s["sessionId"]
            if chat not in states or STATE_ORDER[s["state"]] < STATE_ORDER[states[chat]]:
                states[chat] = s["state"]
    return {state: sum(1 for s in states.values() if s == state) for state in STATE_ORDER}


def recent_chats(groups, ctx, limit=RECENT_CHATS, starred=frozenset()):
    """Each account's latest chats that aren't listed as a session already
    (group["recent"]: the first limit of them; group["recentCount"]: how many
    there are, for "Show N More"), and of those its starred ones (ids in
    starred), however old (group["starred"]). A chat shared across accounts
    shows up under the one it was used on last; of a chat and its copies
    (its id again, where Claude wrote it anew on one account; same first entry), only the newest (a starred older one under Starred
    only); a shared chat that moved on to a
    listed copy, not at all. Past the first limit the chats are only
    counted: the next RECENT_CHECKED of an account by the same rules (what's
    read of them is kept in links.json), the ones after those by their
    files, so a check stays as quick with thousands of chats (the count of
    an account with that many may only be a little high)."""
    listed = {i for g in groups for s in g["sessions"] for i in (s["sessionId"], s.get("chatId"), s.get("jobSessionId")) if i}
    listed |= getattr(ctx, "moved_on", set())
    by_key = {p.key: p for p in ctx.profiles}
    group_of = {key: g for g in groups for key in g["profileKeys"]}
    # (each one's id once: past the first page, every bit of work per chat counts)
    candidates = [(t, p, f, st, sid) for t, p, f, st, sid, _folder in transcript_rows(ctx)
                  if p.key in group_of and sid not in listed]
    for g in groups:
        g["recent"], g["starred"], g["recentCount"] = [], [], 0
    wanted = set(starred)  # (starred chats not found yet)
    if limit <= 0 and not wanted:
        return
    seen, firsts, itself = set(), set(), getattr(ctx, "itself", ())
    checked = {id(g): limit + RECENT_CHECKED for g in groups}
    # A listed chat's older copies (they start with the same entry) are that
    # chat, e.g. one that moved on to a background session listed now
    for g in groups:
        for s in g["sessions"]:
            p = by_key.get(s.get("profileDir"))
            path = transcript_path(p, chat_id(s)) if p is not None else None
            first = ctx.links.first_uuid(path) if path is not None else ""
            if first:
                firsts.add(first)
    for t, p, f, st, sid in candidates:
        star = sid in wanted
        if limit <= 0 and not star:
            continue
        inode = (st.st_dev, st.st_ino)
        if inode in seen or sid in seen:
            continue
        seen.add(inode)
        if not star and group_of[p.key]["recentCount"] >= checked[id(group_of[p.key])]:
            seen.add(sid)
            group_of[p.key]["recentCount"] += 1  # (by its file)
            continue
        name, cwd, messages = ctx.links.chat_info(f, st)
        if not messages:
            continue
        seen.add(sid)
        first = ctx.links.first_uuid(f, st)
        copy = bool(first) and first in firsts and sid not in itself  # an older copy of a chat already listed: only under Starred, if starred
        if copy and not star:
            continue
        firsts.add(first)
        shared = st.st_nlink > 1 and shared_info(sid, p, ctx.profiles)
        if shared and moved_to(sid, ctx) in listed:
            continue  # it moved on to a session listed already
        home, noted = p, None
        if shared:  # under the account it was moved to, or that used it last
            seen_at = chat_activity(sid, [], ctx)
            noted = moved_account(sid, seen_at, ctx)
            if noted or seen_at:
                home = noted[0] if noted else max(seen_at, key=lambda q: seen_at[q])
                if home.key not in group_of:
                    home, noted = p, None
        g = group_of[home.key]
        if limit > 0 and not copy:
            g["recentCount"] += 1
        room = len(g["recent"]) < limit and not copy
        if not room and not star:
            continue
        chat = {
            "key": f"{home.key}/{sid}/recent",
            "sessionId": sid,
            "name": name or sid[:8],
            "cwd": cwd,
            "cwdShort": short_path(cwd, ctx.home),
            "lastActive": int(t * 1000),
            "profile": home.label,
            "profileDir": home.key,
            "shared": bool(shared),
            "sharedOn": shared["profiles"] if shared else [],
            "starred": star,
            **({"movedAt": noted[1]} if noted else {}),
            **recent_extras(ctx, f, g, cwd, noted[1] if noted else None),
        }
        if room:
            g["recent"].append(chat)
        if star:
            wanted.discard(sid)
            g["starred"].append(dict(chat, key=f"{home.key}/{sid}/starred"))


def recent_extras(ctx, path, group, cwd="", moved_at=None):
    """A recent chat's recap and what stopped it, from the end of its
    transcript; the files it changed and its review (TestsCache.review).
    moved_at: when you moved it to this account (limit_stop)."""
    chats = getattr(ctx, "chats", None)
    peek = (chats.peek(path) if chats is not None else None) or {}
    stopped = peek.get("stopped")
    files = chats.changed_files(path, cwd, ctx.own_folders) if chats is not None else []
    tests = getattr(ctx, "tests", None)
    return {"recap": peek.get("recap"),
            "stopped": limit_stop(stopped, group.get("limits"), ctx.now_ms, moved_at=moved_at) if stopped else None,
            "model": peek.get("model"),
            "changes": chats.changes(path, cwd, ctx.home, ctx.own_folders, files) if files else None,
            "review": tests.review(path) if files and tests is not None else None}


# ---------------------------------------------------------------- usage limits that stopped chats


# (a reset more than a day out comes with its day: "resets Oct 30, 7pm", and
# its year when that isn't this one: "resets Jan 2, 2027, 9am")
RESET_IN_TEXT = re.compile(r"\bresets (?:([A-Z][a-z]{2}) (\d{1,2}),(?: (\d{4}),)? )?(\d{1,2})(?::(\d{2}))?\s*([ap]m)\b"
                           r"(?:\s*\(([A-Z][\w+-]*(?:/[\w+-]+)*)\))?", re.IGNORECASE)
MONTHS = ("jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec")


def named_zone(name):
    """The time zone Claude's message names (the one it ran in), or None: this
    computer's own, none named, or one Python can't tell (zoneinfo came with
    3.9, and costs more to load than a check should wait: only for another)."""
    if not name:
        return None
    if name.upper() in ("UTC", "ETC/UTC", "GMT"):
        return timezone.utc
    if name == (os.environ.get("TZ") or os.path.realpath("/etc/localtime").partition("/zoneinfo/")[2]):
        return None
    try:
        from zoneinfo import ZoneInfo
        return ZoneInfo(name)
    except (ImportError, KeyError, ValueError, OSError):
        return None


def reset_from_text(text, at_ms):
    """When "… · resets 7:10pm (UTC)" (or "resets Oct 30, 7pm") in
    Claude's message is (in the zone it names, else this machine's local
    time), after at_ms when it names no day; None if it names no time of day."""
    m = RESET_IN_TEXT.search(text or "")
    if not m or not at_ms:
        return None
    month, day, year = m.group(1), m.group(2), m.group(3)
    hour = int(m.group(4)) % 12 + (12 if m.group(6).lower() == "pm" else 0)
    minute = int(m.group(5) or 0)
    if minute > 59 or (month and month.lower() not in MONTHS):
        return None
    then = datetime.fromtimestamp(at_ms / 1000, named_zone(m.group(7)))
    try:
        reset = then.replace(hour=hour, minute=minute, second=0, microsecond=0)
        if month:
            reset = reset.replace(year=int(year or then.year), month=MONTHS.index(month.lower()) + 1, day=int(day))
    except ValueError:  # (no such day)
        return None
    if reset <= then and not month:
        reset += timedelta(days=1)
    return int(reset.timestamp() * 1000)


LIMIT_PCT = 95  # a plan window this full is at its limit (the widget's limitReset, limit_reset)
# A window read after a chat stopped on its limit counts as reset early only
# below this: a reading not far below the limit says little (seen: four
# stops at 93%, each read after its stop, each went on at once)
FREED_PCT = 50


def freed_early(stopped, limits):
    """Whether the account's plan window of the limit that stopped a chat
    (stopped_by's), read after it stopped, is well below its limit
    (FREED_PCT): it reset before its time (Anthropic resets a window early
    now and then). With the reset Claude noted ("resets"), only when that's
    this window's (not another account's of that name: a shared chat that
    ran there then)."""
    at, read = stopped.get("at") or 0, number((limits or {}).get("updatedAt"))
    if not stopped.get("window") or not at or read is None or read <= at:
        return False
    w = next((w for w in (limits or {}).get("windows") or []
              if isinstance(w, dict) and w.get("key") == stopped["window"]), None)
    if w is None or w.get("reset") or number(w.get("pct")) is None:
        return False
    if stopped.get("resets") and not same_window(stopped["resets"], w.get("resetsAt")):
        return False
    return w["pct"] < FREED_PCT


def new_window_since(stopped, limits):
    """Whether the account's plan window of the limit that stopped a chat
    started after it stopped: an early reset can start a new window, with a
    reset other than the one Claude noted."""
    w = next((w for w in (limits or {}).get("windows") or []
              if isinstance(w, dict) and w.get("key") == stopped.get("window")), None) if stopped.get("window") else None
    hours = window_hours(w["key"]) if w is not None else None
    return bool(w is not None and not w.get("reset") and number(w.get("resetsAt")) and hours
                and (stopped.get("at") or 0) < w["resetsAt"] - hours * 3600_000)


def limit_stop(stopped, limits, now_ms, shared=True, early=True, moved_at=None):
    """A copy of what stopped a chat (stopped_by), with when the usage limit
    it hit resets ("resetsAt") or whether it has since ("over"): from the
    account's plan window of that limit (a window that started after the
    chat stopped is a new one; one read since below its limit reset early,
    freed_early, then "freedEarly"), else from the time in Claude's message.
    When it resets as Claude noted it with the stop ("resets") comes first:
    that is the window of the account the chat ran on then, unless this
    account's window of it started since and the chat runs on this account
    only (shared False: not shared between accounts). early False: a window
    read below its limit doesn't count (a go-on that did hit it again).
    One it hit before you moved it to this account (moved_at) was the other
    account's ("moved"): it can go on here."""
    s = dict(stopped, resetsAt=None, over=False)
    if s.get("kind") != "limit":
        return s
    if moved_at and (s.get("at") or 0) <= moved_at:
        s["over"] = s["moved"] = True
        return s
    if isinstance(s.get("resets"), int):
        if s["resets"] <= now_ms or (not shared and new_window_since(s, limits)):
            s["over"] = True
        elif early and freed_early(s, limits):
            s["over"] = s["freedEarly"] = True
        s["resetsAt"] = None if s["over"] else s["resets"]
        return s
    at = s.get("at") or 0
    w = next((w for w in (limits or {}).get("windows", []) if w.get("key") == s.get("window")), None) \
        if s.get("window") else None
    known = False
    if w is not None and w.get("reset"):
        ended = w.get("endedAt")
        if ended is None or at < ended:  # (else that window was over before the chat stopped: says nothing)
            s["over"], known = True, True
    elif w is not None and w.get("resetsAt"):
        hours = window_hours(w["key"])
        if hours and at < w["resetsAt"] - hours * 3600_000:
            s["over"] = True
        elif early and freed_early(s, limits):
            s["over"] = s["freedEarly"] = True
        else:
            s["resetsAt"] = w["resetsAt"]
        known = True
    if not known:
        guess = reset_from_text(s.get("text"), at)
        if guess is not None:
            s["over"] = guess <= now_ms
            s["resetsAt"] = None if s["over"] else guess
    return s


def note_limit_stops(group, now_ms):
    """The account's chats that a usage limit stopped: when it resets."""
    for s in group["sessions"]:
        if s.get("stopped"):
            s["stopped"] = limit_stop(s["stopped"], group.get("limits"), now_ms, shared=bool(s.get("shared")),
                                      moved_at=s.get("movedAt"))


def note_limit_hits(group):
    """A plan window one of the account's chats hit the limit of after its
    usage was last read is full, whatever that read said (VS Code's panel
    runs no status line: its chats use up a window with no new numbers)."""
    limits = group.get("limits")
    if not limits:
        return
    for s in group["sessions"] + group.get("recent", []):
        stopped = s.get("stopped") or {}
        at = stopped.get("at")
        if stopped.get("kind") != "limit" or not at or at <= limits["updatedAt"]:
            continue
        if s.get("shared") and s.get("startedAt") and at < s["startedAt"]:
            continue  # (a shared chat, or a copy, may have hit another account's limit before it came here)
        if s.get("movedAt") and at <= s["movedAt"]:
            continue  # (moved here since: it hit the limit of the account it left)
        for w in limits["windows"]:
            hours = window_hours(w["key"])
            if w["key"] != stopped.get("window") or w["reset"] or not w["resetsAt"] or not hours \
                    or not w["resetsAt"] - hours * 3600_000 <= at < w["resetsAt"]:
                continue  # (a limit of a window that's over since)
            if stopped.get("resets") and not same_window(stopped["resets"], w["resetsAt"]):
                continue  # (another account's window: a shared chat that ran there then)
            w["pct"] = max(w["pct"], 100.0)
            if w.get("forecast"):
                w["forecast"] = dict(w["forecast"], fullAt=None, atReset=max(w["forecast"]["atReset"], w["pct"]))


# ---------------------------------------------------------------- chats changing the same files
#
# Two chats that can still change files (each has a process) and changed
# some of the same ones may overwrite each other's work: each row names the
# other chat and those files (from what the widget reads of what a chat
# changed: Claude's backups and its edit tool calls, subagents included).

OVERLAP_FILES = 8  # file names a row carries per other chat
CHANGED_FILES = 1000  # a chat's changed files named for the core's agents (changed_files_of)


def changed_files_of(groups, changed):
    """{row key: the files it changed, whole paths} of the chats with a process
    (--changed-files: Talpy Den's core asks while another coding agent's chat
    on this machine has changed files, for the same warning between the two)."""
    return {s["key"]: sorted(changed[s["key"]])[:CHANGED_FILES] for g in groups for s in g["sessions"]
            if s.get("pid") is not None and changed.get(s["key"])}


def note_overlaps(groups, changed, home):
    """Set "overlaps" on the rows of chats with a process that changed the
    same files as another such chat: [{"key", "name", "sessionId", "chatId",
    "profileDir", "count", "files"}]. changed: row key -> absolute paths."""
    rows = [s for g in groups for s in g["sessions"] if s.get("pid") is not None and changed.get(s["key"])]
    named = {}  # row key -> the chats it names (one listed twice, once)
    for i, a in enumerate(rows):
        for b in rows[i + 1:]:
            if (a.get("chatId") or a["sessionId"]) == (b.get("chatId") or b["sessionId"]):
                continue  # one chat listed twice
            both = changed[a["key"]] & changed[b["key"]]
            if not both:
                continue
            for row, other in ((a, b), (b, a)):
                chat = other.get("chatId") or other["sessionId"]
                if chat in named.setdefault(row["key"], set()):
                    continue
                named[row["key"]].add(chat)
                row["overlaps"] = (row.get("overlaps") or []) + [{
                    "key": other["key"], "name": other["name"], "sessionId": other["sessionId"], "chatId": chat,
                    "profileDir": other["profileDir"], "count": len(both),
                    "files": sorted(file_label(p, row["cwd"], home) for p in both)[:OVERLAP_FILES],
                }]


# ---------------------------------------------------------------- tasks waiting for a usage limit
#
# A task for a background session can wait until the usage limit of its
# account resets: it's kept in ~/.local/state/talpy-den/queue.json (an SSH
# host's too: they start from here, over ssh), and every status lists it
# ("due" once its time has come). A widget (or the VS Code extension) then
# starts it with jump.py --start-queued, which takes it out of the queue
# first, so of several copies only one starts it.

QUEUE_PROMPT_MAX = 100_000


def load_queue(cache_root):
    data = read_json(state_dir(cache_root) / "queue.json")
    tasks = data.get("tasks") if isinstance(data, dict) else None
    return [t for t in tasks if isinstance(t, dict) and valid_id(t.get("id"))] if isinstance(tasks, list) else []


def failed_message(task):
    """Is a queued task a message of yours for when its chat's turn ends
    that failed? It waits for you alone, and holds up no go-on of the chat."""
    return bool(task.get("afterTurn") and task.get("error"))


def change_queue(cache_root, add=None, take=None, put_back=None, once=False, edit=None, where=None, after=None):
    """Change queue.json under a lock: add a task (once: unless a go-on of
    the same chat is queued already), take one out by its id (returned), or
    put one back (e.g. with the error it got); edit(tasks) changes the
    tasks in place and says whether it did. The task taken out, or None.
    where (a list): gets the ids of the tasks before the one taken out;
    after (those ids): one put back goes right after the last of them still
    queued, where it was, before any added since (a chat's replies for when
    its turn ends go in their order: one queued while another was out being
    sent comes after it, the same moment or not); else at the end."""
    state = state_dir(cache_root)
    private_dir(state)
    with open(state / "queue.lock", "a") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        tasks = load_queue(cache_root)
        taken = None
        if edit is not None and edit(tasks):
            write_json_atomic(state / "queue.json", {"tasks": tasks})
        if take is not None:
            place = next((i for i, t in enumerate(tasks) if t["id"] == take), None)
            if place is not None:
                if where is not None:
                    where.extend(t["id"] for t in tasks[:place])
                taken = tasks.pop(place)
                tasks = [t for t in tasks if t["id"] != take]
        if put_back is not None:
            tasks = [t for t in tasks if t["id"] != put_back["id"]]
            before = set(after) if after is not None else None
            place = len(tasks) if before is None else max((i + 1 for i, t in enumerate(tasks) if t["id"] in before),
                                                           default=0)
            tasks.insert(place, put_back)
        if add is not None and once and add.get("chat") and any(
                t.get("chat") == add["chat"] and (t.get("host") or "") == (add.get("host") or "")
                and not failed_message(t) for t in tasks):
            add = None
        if add is not None:
            tasks.append(add)
        if add is not None or taken is not None or put_back is not None:
            write_json_atomic(state / "queue.json", {"tasks": tasks})
        return taken


QUEUE_LATEST_MS = 253_370_764_800_000  # (the year 9999: no date can say a later one, which a host's answer may name)


def queue_entry(profile, folder, prompt, start_at, host="", account="", plan=None, plan_profile=None,
                plan_title="", now_ms=None, chat=None, name="", scheduled=False, why="", model=None, effort=None,
                mode=None):
    """A task to queue (checked), or ValueError. With chat (its id), it goes
    on with that chat (one a usage limit stopped: continue_chat), named name;
    why: "retry" (its turn broke off) or "cap" (stopped at the usage cap) goes
    on whatever its newest turn is (keep_going). scheduled: it starts at a
    time you picked, not when a limit resets. model, effort, mode: a new
    chat's (chat_options)."""
    chat_options(model, effort, mode)  # (checked)
    if not isinstance(profile, str) or not profile or not isinstance(folder, str):
        raise ValueError("A queued task needs an account and a folder")
    if chat is not None and not valid_id(chat):
        raise ValueError(f"Not a chat id: {chat}")
    if not (prompt or "").strip() and not plan and chat is None:
        raise ValueError("Write what Claude should do first")
    if len(prompt or "") > QUEUE_PROMPT_MAX:
        raise ValueError("That task is too long")
    if plan is not None and not PLAN_SLUG.match(plan):
        raise ValueError(f"Not a plan name: {plan}")
    if not isinstance(start_at, int) or not 0 < start_at < QUEUE_LATEST_MS:
        raise ValueError("A queued task needs the time it starts at")
    now_ms = int(time.time() * 1000) if now_ms is None else now_ms
    return {
        "id": os.urandom(4).hex(), "host": host or "", "profile": profile,
        "account": account if account and isinstance(account, str) else profile,
        "folder": folder, "prompt": (prompt or "").strip(), "plan": plan, "planProfile": plan_profile,
        "planTitle": plan_title or "", "startAt": start_at, "createdAt": now_ms, "error": "",
        "chat": chat, "name": clean_text(name, 80) if chat else "", "scheduled": bool(scheduled) and chat is None,
        "why": why if chat and why in ("retry", "cap") else "",
        "model": (model or None) if chat is None else None, "effort": (effort or None) if chat is None else None,
        "mode": (mode or None) if chat is None else None,
    }


def start_time(at_ms, now=None):
    """When a queued task starts, in words: "at 14:30" today, "tomorrow at
    09:00", else its day ("on Fri 24 Oct at 09:00"); on the 12-hour clock
    where the app or VS Code says so (TALPY_DEN_CLOCK=12h: "at 2:30 PM")."""
    at = datetime.fromtimestamp(at_ms / 1000)
    days = (at.date() - datetime.fromtimestamp(time.time() if now is None else now).date()).days
    if os.environ.get("TALPY_DEN_CLOCK") == "12h":
        clock = f"{at.hour % 12 or 12}:{at.minute:02d} {'AM' if at.hour < 12 else 'PM'}"
    else:
        clock = at.strftime("%H:%M")
    if days <= 0:
        return f"at {clock}"
    if days == 1:
        return f"tomorrow at {clock}"
    return f"on {at.strftime('%a')} {at.day} {at.strftime('%b')} at {clock}"


def queued_tasks(cache_root, now_ms):
    """The queued tasks as the status lists them: each with "due" (its time
    has come, and it didn't fail to start) and "folderShort"."""
    out = []
    for t in load_queue(cache_root):
        t = {"chat": None, "name": "", "scheduled": False, **t}
        t["due"] = not t.get("error") and isinstance(t.get("startAt"), (int, float)) and t["startAt"] <= now_ms
        if t.get("afterTurn"):  # (a message for when its turn ends: the widget sees that, and sends it)
            t["due"] = False
        t["folderShort"] = short_path(t["folder"], Path.home()) if not t.get("host") else t.get("folder") or "~"
        out.append(t)
    return out


# ---------------------------------------------------------------- chats that keep going
#
# A chat can keep going: whenever a usage limit stops it, it goes on a minute
# after the limit resets, after every limit, until you switch Keep going off
# (jump.py --keep-off; ■'s Stop and Turn Keep Going Off; cancelling its
# queued go-on), hide the chat, or it's deleted (here or there). Nothing lets
# it go by itself: a turn that ends by itself (an orchestrating chat ends its
# turn while its subagents work), one you interrupted and weeks of nothing new
# leave it kept, and a chat that's idle hits no limit, so that costs nothing
# (it resets every time, not only once). Only a usage
# limit (or the usage cap) stopping it makes it go on: a turn you stopped
# (■ Stop ends its process mid-turn) or interrupted is you taking over, and it
# goes on again only after its next limit. Such chats
# are kept in ~/.cache/talpy-den/keep.json (an SSH host's and a container's
# too, with their "host": they go on from here, over ssh, as queued tasks
# there do), and the status run of the copy that notifies looks after them
# (look_after_kept; a host's chats from its last answer, see
# look_after_host_kept): it
# queues each go-on (started like one you queued), brings one queued already
# forward when what stops the chat is gone sooner (its limit reset early, or a
# later stop on a limit that resets sooner: sooner_go_on), tries again after a pause
# when one didn't take (nothing new in the chat a while after it went on) or
# when the turn broke off on an API error that isn't a limit (the connection
# lost), a few times with longer pauses.
#
# With a usage cap (--usage-cap N), it also stops what an account has at work
# once one of its plan windows reaches N%, once in that window: the chats
# that keep going go on after the window resets, and queued tasks wait for it.

KEEP_TAKE_MS = 5 * 60_000  # a go-on that leaves nothing new in its chat after this long didn't take
KEEP_RETRY_MINUTES = (2, 5, 15, 30, 60)  # the pauses before each try again; then it gives up
TURN_ENDS = ("end_turn", "stop_sequence", "max_tokens")  # a reply's stop_reason that ends its turn
RETRY_PROMPT = "Your last turn broke off (an API error): go on where you stopped."
# An SSH host's or a container's id (remote.py's HOST_NAME: ENGINE:NAME[@HOST] for a container)
HOST_IDENT = re.compile(r"^[A-Za-z0-9_.@][A-Za-z0-9_.@:-]*$")
# A host's last answer older than this says too little about its chats that keep going
KEEP_HOST_STALE_MS = 15 * 60_000
ACCOUNT_AWAY = "Its account can't be found here now (its folder isn't there, or isn't in the settings): it can go on once it is"


def load_keep(cache_root):
    """{"chats": the chats that keep going, "capped": {account|window: when
    that window resets}, for the windows the usage cap stopped chats in
    ("cappedBy": {account|window: {"by": the copy, "pct": its cap, "at": when}}),
    "looked": {"at", "by", "cap"}: the copy that last looked after them}."""
    data = read_json(state_dir(cache_root) / "keep.json")
    data = data if isinstance(data, dict) else {}
    chats = data.get("chats") if isinstance(data.get("chats"), list) else []
    capped = data.get("capped") if isinstance(data.get("capped"), dict) else {}
    chats = [k for k in chats if isinstance(k, dict) and valid_id(k.get("chat"))
             and isinstance(k.get("profile"), str) and k["profile"]
             and (not k.get("host") or (isinstance(k["host"], str) and HOST_IDENT.match(k["host"])))]
    for k in chats:
        k["host"] = k.get("host") or ""  # (this computer's)
    looked = data.get("looked") if isinstance(data.get("looked"), dict) else {}
    capped = {w: at for w, at in capped.items() if isinstance(w, str) and number(at) is not None}
    by = data.get("cappedBy") if isinstance(data.get("cappedBy"), dict) else {}
    return {"chats": chats,
            "capped": capped,
            # (the copy whose cap set each, and that cap: it releases its own once its cap doesn't hold it)
            "cappedBy": {w: {"by": v.get("by") if isinstance(v.get("by"), str) else "", "pct": int(number(v.get("pct")) or 0),
                             "at": int(number(v.get("at")) or 0)}
                         for w, v in by.items() if w in capped and isinstance(v, dict)},
            # (the copy that looked after them last, when, with what usage cap: look_after_kept)
            "looked": {"at": int(number(looked.get("at")) or 0), "by": looked.get("by") if isinstance(looked.get("by"), str) else "",
                       "cap": int(number(looked.get("cap")) or 0)}}


def change_keep(cache_root, change, wait=True):
    """Change keep.json under a lock: change(data) changes it in place and
    says whether it did. False (nothing done) when another copy has the lock
    and wait is False: it looks after the chats right now."""
    state = state_dir(cache_root)
    private_dir(state)
    with open(state / "keep.lock", "a") as lock:
        try:
            fcntl.flock(lock, fcntl.LOCK_EX | (0 if wait else fcntl.LOCK_NB))
        except BlockingIOError:
            return False
        data = load_keep(cache_root)
        if change(data):
            write_json_atomic(state / "keep.json", data)
        return True


def keep_chat(cache_root, profile_key, chat_id, name="", folder="", on=True, now_ms=None, host=""):
    """Have a chat of this computer (or of host: an SSH host or a
    container) keep going, or (not on) not any more."""
    now_ms = int(time.time() * 1000) if now_ms is None else now_ms
    host = host or ""
    if host and not HOST_IDENT.match(host):
        raise ValueError(f"Not a host: {host!r}")

    def change(data):
        had = any(k["chat"] == chat_id and k["host"] == host for k in data["chats"])
        if on and had:
            return False
        data["chats"] = [k for k in data["chats"] if not (k["chat"] == chat_id and k["host"] == host)]
        if on:
            data["chats"].append({"chat": chat_id, "profile": profile_key, "host": host, "name": clean_text(name, 80),
                                  "folder": folder or "", "since": now_ms, "wentOnAt": None, "tries": 0,
                                  "note": "", "error": "", "errorAt": None, "cappedUntil": None, "stoppedAt": None})
        return on or had
    change_keep(cache_root, change)


def note_went_on(cache_root, chat_id, now_ms=None, host=""):
    """A go-on of a chat that keeps going (of host's) has started: something
    new should show in it soon (look_after_kept checks). Its wentOnAt
    before (None when it isn't kept, or never went on), for went_on_undone."""
    now_ms = int(time.time() * 1000) if now_ms is None else now_ms
    was = []

    def change(data):
        k = next((k for k in data["chats"] if k["chat"] == chat_id and k["host"] == (host or "")), None)
        if k is None:
            return False
        was.append(k.get("wentOnAt"))
        k.update(wentOnAt=now_ms, note="", cappedUntil=None)
        return True
    change_keep(cache_root, change)
    return was[0] if was else None


def note_not_known(cache_root, chat_id, host="", now_ms=None):
    """Nobody knows whether the go-on Keep Going started for this chat (of
    host's) arrived: its "maybeAt", when that was said. The chat is looked at
    once it can't arrive any more (kept_step), and goes on again only if
    nothing new came of it."""
    now_ms = int(time.time() * 1000) if now_ms is None else now_ms

    def change(data):
        k = next((k for k in data["chats"] if k["chat"] == chat_id and k["host"] == (host or "")), None)
        if k is not None:
            k["maybeAt"] = now_ms
        return k is not None
    change_keep(cache_root, change)


def not_known(k):
    """When it was said that nobody knows whether the last go-on of the chat
    that keeps going k arrived (note_not_known), or 0: not of an earlier one."""
    at = number(k.get("maybeAt")) or 0
    return at if at >= (k.get("wentOnAt") or 0) else 0


def own_go_on(entry, k, turn):
    """A go-on (queue_entry) that Keep Going queues itself: "byKeep", so one
    that may have arrived isn't put back for you (jump.py --start-queued).
    One that tries again after such a one goes on only while the chat's
    newest turn is the one looked at now (turn, by its machine's clock):
    "newest", continue_chat's."""
    entry["byKeep"] = True
    if entry["why"] == "retry" and not_known(k):
        entry["newest"] = int(number(turn.get("at")) or 0)
    return entry


def job_starting(profiles, chat_id, now_ms):
    """Is Claude just starting this chat's background job? Its state is
    "starting" for a moment then, maybe before its process is there. Not one
    that has said so for KEEP_TAKE_MS: it never came up."""
    job = read_job(profiles, chat_id[:8])
    return job is not None and job.get("state") == "starting" and now_ms - (to_ms(job.get("updatedAt")) or 0) < KEEP_TAKE_MS


def went_on_undone(cache_root, chat_id, noted, was, host=""):
    """A go-on noted at noted (note_went_on) didn't go on after all: it waits
    for the chat's background commands, or the chat went on by itself. Its
    wentOnAt goes back to was, unless a later go-on noted another time: a
    go-on noted that never started would count as one that didn't take."""
    def change(data):
        k = next((k for k in data["chats"] if k["chat"] == chat_id and k["host"] == (host or "")), None)
        if k is None or k.get("wentOnAt") != noted:
            return False
        k["wentOnAt"] = was
        return True
    change_keep(cache_root, change)


# A refused reply's keys (jump.py --start-queued: tried again by itself), and what one says once a stop of
# yours means it waits for you instead (note_user_stop)
REFUSED_KEYS = ("refused", "refusals", "untilIdle")
STOPPED_REPLY = "You stopped the chat after its background service refused this: it waits for you, Start It Now or Cancel It"


def note_user_stop(cache_root, chats, host="", now_ms=None):
    """You stopped or interrupted a chat that keeps going (■ Stop, Interrupt,
    Talpy Chat's Stop, a host's stop command: chats, the ids it may be kept
    under, the chat's and the session's that had it open; of host). That's
    you taking over: its "stoppedAt" is noted, so a turn it broke off, a
    go-on with nothing new after it or an API error before the stop doesn't
    go on again (kept_step), and its try again that's queued is taken out
    (one read before this that starts after it: jump.py --start-queued drops
    it); a reply of it its background service refused waits for you instead
    of trying again by itself. It goes on after its next usage limit. Whether one was kept (no
    write at all for a chat that isn't)."""
    now_ms = int(time.time() * 1000) if now_ms is None else now_ms
    ids, host = {c for c in chats if valid_id(c or "")}, host or ""
    if not ids or not any(k["chat"] in ids and k["host"] == host for k in load_keep(cache_root)["chats"]):
        return False
    noted = []

    def change(data):
        for k in data["chats"]:
            if k["chat"] in ids and k["host"] == host:
                k["stoppedAt"] = now_ms
                noted.append(k["chat"])
        return bool(noted)
    change_keep(cache_root, change)

    def edit(tasks):
        mine = [t for t in tasks if t.get("chat") in noted and (t.get("host") or "") == host]
        retries = [t for t in mine if t.get("why") == "retry" and not t.get("afterTurn")]
        for t in retries:
            tasks.remove(t)
        # (a reply for when its turn ends that its background service refused, tried again by itself: it
        # carries your text, so it isn't dropped; it waits for you, Start It Now or Cancel It)
        refused = [t for t in mine if t.get("afterTurn") and t.get("refusals") and not t.get("error")]
        for t in refused:
            for key in REFUSED_KEYS:
                t.pop(key, None)
            t["error"] = STOPPED_REPLY
        return bool(retries or refused)
    if noted:
        change_queue(cache_root, edit=edit)
    return bool(noted)


def stop_keeping(cache_root, which, host=""):
    """The chats of host that which picks (by keep.json's entry) don't keep
    going any more, and a go-on of theirs that's queued is cancelled: (how
    many kept going, how many go-ons)."""
    host = host or ""
    kept = [k["chat"] for k in load_keep(cache_root)["chats"] if k["host"] == host and which(k)]
    if not kept:
        return 0, 0
    for chat in kept:
        keep_chat(cache_root, "", chat, on=False, host=host)
    taken = []

    def edit(tasks):
        for t in [t for t in tasks if t.get("chat") in kept and (t.get("host") or "") == host and not t.get("afterTurn")]:
            tasks.remove(t)
            taken.append(t)
        return bool(taken)
    change_queue(cache_root, edit=edit)
    return len(kept), len(taken)


def stop_keeping_hidden(cache_root, chats, host=""):
    """A chat you hid (chats: the ids it may be kept under; of host) doesn't
    keep going any more (stop_keeping): out of sight, nothing of it goes on
    by itself. In words ("" when it didn't keep going)."""
    ids = {c for c in chats if valid_id(c or "")}
    kept, taken = stop_keeping(cache_root, lambda k: k["chat"] in ids, host)
    return "" if not kept else "It won't go on by itself anymore" + (": its queued go-on is canceled" if taken else "")


def stop_keeping_account(cache_root, ours, host=""):
    """The same for the chats of an account you hid (ours: whether a key of
    keep.json's is that account's)."""
    kept, taken = stop_keeping(cache_root, lambda k: ours(k["profile"]), host)
    if not kept:
        return ""
    return ("Its chat that keeps going won't go on by itself anymore" if kept == 1
            else f"Its {kept} chats that keep going won't go on by themselves anymore") + (
        "" if not taken else ": the queued go-on is canceled" if taken == 1 else ": their queued go-ons are canceled")


def account_removed(cache_root, gone, others):
    """What keeps going, and what's queued, for the chats of an account you
    removed: a chat another account has too (others) goes on there
    (chat_changed_account); the rest won't go on by itself anymore. A
    sentence of the latter, or ""."""
    chats = {k["chat"] for k in load_keep(cache_root)["chats"] if not k["host"] and matches_profile(gone, k["profile"])}
    chats |= {t["chat"] for t in load_queue(cache_root)
              if t.get("chat") and not t.get("host") and matches_profile(gone, t.get("profile") or "")}
    for chat in sorted(chats):
        there = next((p for p in others if transcript_path(p, chat) is not None), None)
        if there is not None:
            chat_changed_account(cache_root, chat, there.key, account_title(others, there))
    return stop_keeping_account(cache_root, lambda key: matches_profile(gone, key))


def keeps_going(cache_root, chat, host=""):
    """Does this chat (of host's) keep going?"""
    return any(k["chat"] == chat and k["host"] == (host or "") for k in load_keep(cache_root)["chats"])


def kept_chats(cache_root, moves=None):
    """The chats that keep going, as the status lists them (this computer's
    each under the id it goes on under now: moves, chat_moves; a host's
    follow theirs as its answers say, look_after_host_kept)."""
    return [dict({f: k.get(f) for f in ("chat", "profile", "host", "name", "since", "wentOnAt", "tries", "note", "error")},
                 chat=k["chat"] if k["host"] else moved_chat(k["chat"], moves or {}))
            for k in load_keep(cache_root)["chats"]]


def keep_moved(cache_root, old, new, host=""):
    """A chat that keeps going (host's) goes on under a new id (Claude moved
    it to the background): keep.json follows it (once, if both are kept)."""
    def change(data):
        k = next((k for k in data["chats"] if k["chat"] == old and k["host"] == host), None)
        if k is None or old == new:
            return False
        if any(x["chat"] == new and x["host"] == host for x in data["chats"]):
            data["chats"].remove(k)
        else:
            k["chat"] = new
        return True
    change_keep(cache_root, change)


def follow_queue(cache_root, moves, names):
    """This computer's queued go-ons follow their chats: one Claude moved
    to the background goes on under its new id (moves), and each is named
    as its chat is now (names: {chat id: name})."""
    def edit(tasks):
        changed = False
        for t in tasks:
            if not t.get("chat") or t.get("host"):
                continue
            chat = moved_chat(t["chat"], moves)
            name = clean_text(names.get(chat) or "", 80) or t.get("name") or ""
            if (chat, name) != (t["chat"], t.get("name") or ""):
                if chat != t["chat"]:
                    queued_for(t, chat)
                t["name"] = name
                changed = True
        return changed
    change_queue(cache_root, edit=edit)


def queued_for(task, chat):
    """A queued task is for this chat now: also one that goes to the session
    that had its chat open (a reply, "session"), which stays the one it was
    (open in VS Code's Claude panel still, say)."""
    task["chat"] = chat
    if task.get("session"):
        task["session"] = None


def replies_follow_copy(cache_root, chat, copy, host=""):
    """The replies queued for when a chat's turn ends, once the one before
    them went on as a copy (Claude's new chat, or yours of one open in VS
    Code's Claude panel): they're for that copy, at once, not from the next
    status on (follow_queue, follow_host_moves), as the next one goes
    before that and would make a copy of its own."""
    def edit(tasks):
        behind = [t for t in tasks if t.get("afterTurn") and t.get("chat") == chat and (t.get("host") or "") == (host or "")]
        for t in behind:
            queued_for(t, copy)
        return bool(behind)
    if valid_id(copy or "") and copy != chat:
        change_queue(cache_root, edit=edit)


def follow_host_moves(cache_root, host, moved, starred, kept, copies=()):
    """An SSH host's (or a container's) chats Claude moved to the background
    there under a new id (its answer's "moved": {old id: new id}): what's
    kept of them here follows them, as this computer's do (collect,
    look_after_kept), their stars, bookmarks, colours and Notify me, keeping
    going and queued go-ons and replies. starred, kept: that host's (starred_of, keep.json's
    entries), as read for the check. copies: those still there for the host's
    other accounts (move_copies there). Once per answer, and only when one of
    them moved."""
    moved = {old: new for old, new in moved.items() if valid_id(old) and valid_id(new) and old != new} \
        if isinstance(moved, dict) else {}
    if not moved:
        return
    try:  # (one listing of its folder; a bookmark file that couldn't move yet does at the next answer)
        bookmarks_moved(cache_root, moved, host, copies if isinstance(copies, list) else ())
    except OSError:
        pass
    seen_moved(cache_root, moved, host)   # (how far a Talpy Chat window showed it: "Since you last looked")
    try:  # (its colour and Notify me, read here: remote.py's check doesn't; one that can't move yet does at the next answer)
        marks_moved(cache_root, moved, host)
    except OSError:
        pass
    for old in [c for c in starred["chats"] if c in moved]:
        change_stars(cache_root, "chats", moved_chat(old, moved), host, on=True)
        change_stars(cache_root, "chats", old, host, on=False)
    for k in [k for k in kept if k["chat"] in moved]:
        keep_moved(cache_root, k["chat"], moved_chat(k["chat"], moved), host)

    def edit(tasks):
        mine = [t for t in tasks if (t.get("host") or "") == host and t.get("chat")]
        changed = False
        for t in [t for t in mine if t["chat"] in moved]:
            queued_for(t, moved_chat(t["chat"], moved))
            changed = True
            if not t.get("afterTurn") and any(x is not t and x["chat"] == t["chat"] and not x.get("afterTurn") for x in mine):
                tasks.remove(t)  # (a go-on of it under its new id is queued already)
                mine.remove(t)
        return changed
    change_queue(cache_root, edit=edit)


def newest_turn(path):
    """The entry of a chat's newest turn, from the end of its transcript: a
    prompt of yours, a reply or Claude's note that you interrupted it (not
    tool results or notes), or None."""
    try:
        size = path.stat().st_size
    except (OSError, AttributeError):
        return None
    nbytes = PEEK_TAIL_BYTES
    while True:
        turn = next((e for e in tail_entries(path, size, nbytes) if not e.get("isSidechain")
                     and (e["type"] == "assistant" or human_prompt(e) is not None or interrupted_note(e))), None)
        if turn is not None or nbytes >= size or nbytes >= PEEK_TAIL_MAX:
            return turn
        nbytes *= 4


def last_turn(path):
    """How a chat's newest turn (newest_turn) stands: {"kind":
    "prompt" (no reply yet), "reply", "limit", "login", "network", "update"
    (stopped_by), "error" (another API error: the connection lost, say) or
    "interrupted" (Claude's note that you interrupted it), "at", "ended":
    whether the turn is over}, or None."""
    turn = newest_turn(path)
    if turn is None:
        return None
    at = to_ms(turn.get("timestamp")) or 0
    if turn["type"] != "assistant":
        if human_prompt(turn) is None:  # (you pressed Esc: the turn is over, you took over)
            return {"kind": "interrupted", "at": at, "ended": True}
        return {"kind": "prompt", "at": at, "ended": False}
    stop = stopped_by(turn)
    if stop is not None:
        return dict(stop, at=stop.get("at") or at, ended=True)
    msg = turn.get("message") if isinstance(turn.get("message"), dict) else {}
    if turn.get("isApiErrorMessage") is True:
        return {"kind": "error", "at": at, "text": short_text(" ".join(message_text(msg).split()), 160), "ended": True}
    return {"kind": "reply", "at": at, "ended": msg.get("stop_reason") in TURN_ENDS}


def interrupted_note(e):
    """Is this entry Claude's note that you interrupted the turn ("[Request
    interrupted by user]", "… for tool use]")?"""
    return (e.get("type") == "user" and not e.get("isMeta")
            and message_text(e.get("message")).lstrip().startswith("[Request interrupted"))


KEEP_HOST_CLOCK_MS = 5000  # a host's times on this computer's clock may be this far off (its answer's offset)


def held_elsewhere(row):
    """Whether a running chat is open in a Claude Code panel, or in a session
    it was resumed in: ending that isn't up to Talpy Den. (After a /clear, a
    background chat's session has another id than its conversation, too:
    that's the chat itself.)"""
    return row.get("entrypoint") == "claude-vscode" or row.get("sessionId") != row.get("chatId") and not row.get("cleared")


def kept_step(k, turn, row, queued, limits, now_ms, margin=0):
    """What to do now about the chat that keeps going k (keep.json's entry,
    changed in place: tries, note, error), whose newest turn is turn
    (last_turn), whose row in the status (its process) is row, and whose
    account's plan limits are limits: ("go on", when, why, prompt) to queue
    its go-on, or None (nothing for now). Never that it's done: it keeps
    going until you switch it off (see above). A stop of yours ("stoppedAt",
    note_user_stop) is you taking over: nothing before it goes on again
    (margin: how far after the stop a step still counts as before it, a
    host's, whose times are put on this computer's clock). After a go-on
    that nobody knows of (not_known) nothing is decided on how the chat
    stood before that one can't arrive any more: KEEP_TAKE_MS after it was
    given up, longer than one here or on a host takes."""
    k["note"] = ""
    if queued:
        return None  # its go-on waits (or couldn't start, and says why)
    if row is not None and row.get("state") in ("working", "waiting"):
        return None  # at work, or waiting for you
    if not_known(k) and now_ms - not_known(k) <= KEEP_TAKE_MS:
        return None  # its last go-on may arrive yet
    live = row is not None and row.get("pid") is not None
    in_tab = live and held_elsewhere(row)

    def go(start, why="", prompt=""):
        if in_tab:
            k["note"] = ("It's open in a Claude Code panel: it can't go on by itself while that's open"
                         if row.get("entrypoint") == "claude-vscode" else
                         "It's open in a chat it was resumed in: it can't go on by itself while that one is open")
            return None
        return "go on", int(start), why, prompt

    def again(why, prompt="", retry="retry"):
        tries = k.get("tries") or 0
        if in_tab:
            return go(now_ms)  # (says why it can't)
        if tries >= len(KEEP_RETRY_MINUTES):
            k.update(error=f"Gave up after {tries} tries: {why}", errorAt=now_ms)
            return None
        k["tries"] = tries + 1
        return go(now_ms + KEEP_RETRY_MINUTES[tries] * 60_000, retry, prompt)

    if k.get("cappedUntil"):  # the usage cap stopped it: on once that window resets
        return go(max(k["cappedUntil"] + 60_000, now_ms), "cap")
    if turn is None:
        return None
    at, went, stopped = turn["at"], k.get("wentOnAt") or 0, number(k.get("stoppedAt")) or 0
    stopped = stopped + margin if stopped else 0
    if k.get("error"):
        if at <= (k.get("errorAt") or 0):
            return None  # it gave up; something new in the chat starts it over
        k.update(error="", errorAt=None, tries=0)
    if turn["kind"] == "limit" and at > went:
        s = kept_limit(k, turn, row, limits, now_ms)
        if not s.get("resetsAt") and not s.get("over"):
            # when it resets isn't known (out of usage credits, a limit with no
            # window on record): on after a pause, longer each time it hits it
            return again(turn.get("text") or "a usage limit", retry="")
        k["tries"] = 0
        k["earlyWindow"] = turn.get("window") if s.get("freedEarly") else None
        return go(s["resetsAt"] + 60_000 if not s["over"] else now_ms)
    if turn["kind"] == "login":
        k["note"] = "Its account's login has expired: sign in again, then it can go on"
        return None
    if turn["kind"] == "update":  # (a retry can't work)
        k["note"] = "Its Claude Code is too old for this model: update it (claude update), then it can go on"
        return None
    if turn["kind"] in ("error", "network") and at > went:
        # (a request blocked on its way to Anthropic goes through once the network lets it: retried as an
        # error, after a pause longer each time; one before a stop of yours: you took over)
        return again(turn.get("text") or "an API error", RETRY_PROMPT) if at > stopped else None
    if went and at <= went:
        # nothing new since it went on: that didn't take (unless you stopped it since: its prompt may
        # not have been written yet, over ssh a while)
        return again("it didn't go on") if now_ms - went > KEEP_TAKE_MS and stopped < went else None
    if not turn["ended"] and not live and stopped < at:
        # a turn with no process to finish it, and no stop of yours since: its process ended in it
        # (Claude crashed, it was killed, the machine went down)
        return again("its turn broke off") if now_ms - at > KEEP_TAKE_MS else None
    # A turn that ended by itself, one you interrupted (Esc: Claude's note) or stopped (■ Stop ends its
    # process mid-turn: stoppedAt), or nothing new: on after its next limit, never before (2026-11-22:
    # a Stop went on again a few minutes later)
    return None


def kept_limit(k, turn, row, limits, now_ms):
    """limit_stop for the newest stop (turn) of the chat that keeps going k:
    its window's reset early counts, unless a go-on that started by it
    ("earlyWindow") hit that window again within KEEP_TAKE_MS (the reading
    was stale: then the reset Claude noted); a window started since counts
    for a chat whose row says it isn't shared between accounts."""
    window, went = turn.get("window") or "", k.get("wentOnAt") or 0
    early = not (window and k.get("earlyWindow") == window and went and (turn.get("at") or 0) - went < KEEP_TAKE_MS)
    return limit_stop(turn, limits, now_ms, shared=row is None or bool(row.get("shared")), early=early)


def cap_window(group, cap, now_ms):
    """The account's plan window that's at or past cap percent (of several,
    the one that resets last), or None."""
    best = None
    for w in ((group.get("limits") or group.get("accountLimits") or {}).get("windows") or []):
        pct, at = number(w.get("pct")), number(w.get("resetsAt"))
        if pct is not None and pct >= cap and at and at > now_ms and not w.get("reset") \
                and (best is None or at > best["resetsAt"]):
            best = w
    return best


def hold_over(mark, at, by, groups, keeper, cap, now_ms):
    """Whether the hold of a window a usage cap reached (keep.json's capped
    mark account|window, held until at; by: who set it, with what cap, when)
    is over: its time came; the copy that set it (keeper, looking now with
    cap) has its cap off or set to another value; or that window has really
    reset, as this copy reads it (groups): read as reset, another window (a
    reset that isn't the hold's), or below FREED_PCT in a reading newer than
    the hold. Never on a reading that only dips below the cap (2026-11-22:
    88, 83, 88 within 5 s; with a cap of 85 the 83 let the next 88 stop a chat
    you had started again)."""
    if at <= now_ms:
        return True
    if by.get("by") == keeper and (cap or 0) != (by.get("pct") or 0):
        return True
    keys, _, key = mark.rpartition("|")
    g = next((g for g in groups if "|".join(g.get("profileKeys") or []) == keys), None)
    limits = ((g.get("limits") or g.get("accountLimits")) if g else None) or {}
    w = next((w for w in limits.get("windows") or [] if isinstance(w, dict) and w.get("key") == key), None)
    if w is None:
        return False
    if w.get("reset") or (number(w.get("resetsAt")) and not same_window(w["resetsAt"], at)):
        return True
    read = number(limits.get("updatedAt"))
    return number(w.get("pct")) is not None and w["pct"] < FREED_PCT and read is not None and read > (by.get("at") or 0)


def note_held_caps(groups, cache_root, now_ms):
    """The windows a usage cap holds (keep.json's "capped": set by the copy
    that looks after the chats that keep going, the one with the lowest cap,
    look_skipped): an account whose own cap (note_caps) doesn't hold one
    until as late is marked at the cap till then (group["cap"], with
    "held"), so every front end's queued tasks and go-ons wait for it
    (limitReset), whatever its own cap."""
    data = load_keep(cache_root)
    for g in groups:
        keys = "|".join(g.get("profileKeys") or [])
        best = None
        for mark, at in data["capped"].items():
            if mark.rpartition("|")[0] == keys and at > now_ms and (best is None or at > best[1]):
                best = (mark, at)
        mine = g.get("cap")
        if best is None or (mine and mine["resetsAt"] >= best[1]):
            continue
        key = best[0].rpartition("|")[2]
        g["cap"] = {"pct": (data["cappedBy"].get(best[0]) or {}).get("pct") or 0,
                    "label": WINDOW_LABELS.get(key, key.replace("_", " ")), "key": key, "resetsAt": int(best[1]),
                    "held": True}


def note_caps(groups, cap, now_ms):
    """Mark each account whose plan window is at the usage cap: group["cap"]
    = {"pct", "label", "key", "resetsAt"} (queued tasks wait for it), else None."""
    for g in groups:
        w = cap_window(g, cap, now_ms) if cap else None
        g["cap"] = {"pct": cap, "label": w.get("label") or "", "key": w.get("key") or "", "resetsAt": int(w["resetsAt"])} \
            if w else None


KEEP_LOOK_MS = 20_000  # a copy that looked after them this recently keeps doing it: the others leave it
KEEP_LOOK_STAMP_MS = 10_000  # how often the one that looks says so in keep.json


def look_skipped(data, keeper, cap, now_ms):
    """Whether this copy (keeper; with its usage cap) leaves looking after
    the chats that keep going to another one (keep.json's data, under its
    lock): the Plasma widget's copy and VS Code's window that notify both
    run the check. One that looked within KEEP_LOOK_MS keeps it, unless this
    one has a lower cap (none counts as above 100%): the lower cap wins.
    Else this one notes itself (data changed in place)."""
    def level(c):
        return c if c and c > 0 else 101
    looked = data.get("looked") or {}
    if looked.get("by") != keeper and abs(now_ms - (looked.get("at") or 0)) < KEEP_LOOK_MS \
            and level(looked.get("cap")) <= level(cap):
        return True
    if looked.get("by") != keeper or looked.get("cap") != (cap or 0) or now_ms - (looked.get("at") or 0) >= KEEP_LOOK_STAMP_MS:
        data["looked"] = {"at": now_ms, "by": keeper, "cap": cap or 0}
    return False


def look_after_kept(home, cache_root, extra_dirs, groups, now_ms, cap=0, moves=None, keeper=""):
    """Look after the chats that keep going, and stop the chats at work at
    the usage cap (see above). groups: this computer's accounts, as the
    status lists them. moves: the chats Claude moved to the background
    under a new id (chat_moves): a kept chat and its queued go-on follow
    it there, and each keeps the name its chat has now. keeper: which copy
    looks (Plasma's widget, VS Code's window): one at a time, look_skipped.
    A queued go-on
    that can start sooner than it's queued for is brought forward
    (sooner_go_on, bring_forward). Nothing when another copy is at it
    right now."""
    moves = moves or {}
    requeue_reached(cache_root)
    profiles = discover_profiles(home, extra_dirs)
    rows = {}
    for g in groups:
        for s in g.get("sessions", []):
            for i in (s.get("sessionId"), s.get("chatId")):
                if i and (i not in rows or s.get("pid") is not None):
                    rows[i] = s
    names = {i: s["name"] for i, s in rows.items() if isinstance(s.get("name"), str) and s["name"].strip()}
    follow_queue(cache_root, moves, names)
    follow_accounts(cache_root, profiles, groups)
    queued = {}  # {(host, chat): its queued task, a go-on before a reply waiting for its turn's end}
    for t in load_queue(cache_root):
        if t.get("chat") and not failed_message(t):
            key = (t.get("host") or "", t["chat"])
            if key not in queued or queued[key].get("afterTurn"):
                queued[key] = t
    # (each host with chats that keep going: its last answer, read once)
    answers = {k["host"]: host_answer_for_keep(cache_root, k["host"]) for k in load_keep(cache_root)["chats"] if k["host"]}
    adds, stops, sooner, follow = [], [], [], []

    def change(data):
        before_looked = dict(data.get("looked") or {})
        if look_skipped(data, keeper, cap, now_ms):
            return False
        changed = data.get("looked") != before_looked
        for mark, at in list(data["capped"].items()):
            if hold_over(mark, at, data["cappedBy"].get(mark) or {}, groups, keeper, cap, now_ms):
                del data["capped"][mark]
                data["cappedBy"].pop(mark, None)
                changed = True
        for g in groups:
            w = g.get("cap")
            mark = "|".join(g.get("profileKeys") or []) + "|" + (w["key"] if w else "")
            if not w or w.get("held") or mark in data["capped"]:
                continue
            data["capped"][mark] = w["resetsAt"]
            data["cappedBy"][mark] = {"by": keeper, "pct": cap or 0, "at": now_ms}
            changed = True
            for s in g.get("sessions", []):
                if s.get("pid") is not None and s.get("state") == "working":
                    stops.append(s)
                    for k in data["chats"]:
                        if k["chat"] in (s.get("chatId"), s.get("sessionId")):
                            k["cappedUntil"] = w["resetsAt"]
        for k in list(data["chats"]):
            if k["host"]:  # (an SSH host's or a container's)
                before = dict(k)
                try:
                    changed = look_after_host_kept(data, k, answers.get(k["host"]), queued, adds, now_ms, sooner, follow) or changed
                except Exception:   # (an odd answer of that host's: the other chats go on all the same)
                    k.clear()
                    k.update(before, note=f"{host_words(before['host'])} sent an answer Talpy Den can't read: "
                                          "it can go on once it sends one it can")
                    changed = changed or k != before
                continue
            before = dict(k)
            chat = own_move(next((p for p in profiles if matches_profile(p, k["profile"])), None), k["chat"], moves)
            if chat != k["chat"]:  # (Claude moved it to the background under a new id: it keeps going there)
                if any(x is not k and x["chat"] == chat for x in data["chats"]):
                    data["chats"].remove(k)
                    changed = True
                    continue
                k["chat"] = chat
            if names.get(chat) and names[chat] != k.get("name"):
                k["name"] = clean_text(names[chat], 80)  # (as it's called now)
            profile = next((p for p in profiles if matches_profile(p, k["profile"])), None)
            path = transcript_path(profile, k["chat"]) if profile is not None else None
            g = next((g for g in groups if k["profile"] in (g.get("profileKeys") or [])), None)
            turn, row, task = last_turn(path) if path is not None else None, rows.get(k["chat"]), queued.get(("", k["chat"]))
            if job_starting(profiles, k["chat"], now_ms):
                row = dict(row or {}, state="working")  # (at work, though no process says so yet)
            step = None if path is None else kept_step(
                k, turn, row, task is not None, (g.get("limits") or g.get("accountLimits")) if g else None, now_ms)
            if profile is None:  # (not mounted now, or a folder only another front end has in its settings)
                k["note"] = ACCOUNT_AWAY
            elif path is None:  # (its transcript is gone: the chat was deleted)
                data["chats"].remove(k)
                changed = True
            elif step is not None:
                _, start, why, prompt = step
                adds.append(own_go_on(queue_entry(k["profile"], k.get("folder") or "", prompt, int(start), chat=k["chat"],
                                                  account=(g.get("title") or "") if g else "", name=k.get("name") or "",
                                                  why=why, now_ms=now_ms), k, turn or {}))
                k["cappedUntil"] = None
            elif task is not None:
                # (what a copy with a lower usage cap holds: its window's reset, keep.json's "capped")
                mine = "|".join((g or {}).get("profileKeys") or [])
                held = max((at for mark, at in data["capped"].items() if mark.rpartition("|")[0] == mine and at > now_ms),
                           default=None)
                when = sooner_go_on(k, task, turn, row, g, now_ms, held=held)
                if when is not None:
                    sooner.append((task, when))
            changed = changed or k != before
        return changed

    if not change_keep(cache_root, change, wait=False):
        return
    for entry in adds:
        change_queue(cache_root, add=entry, once=True)
    for args in follow:
        chat_changed_account(cache_root, *args)
    if sooner:
        bring_forward(cache_root, sooner, now_ms)
    if stops:
        in_background(lambda: stop_all(home, extra_dirs, stops))


def follow_accounts(cache_root, profiles, groups):
    """This computer's chats that keep going, and their queued go-ons and
    replies, follow their chats to another account (chat_changed_account):
    one open on another account now (reopened there by hand; groups: the
    accounts as the status lists them) and no more on its own, and one its
    account doesn't have any more while another does (kept only there). One
    moved from Talpy Den went along with the move."""
    chats = {k["chat"]: k["profile"] for k in load_keep(cache_root)["chats"] if not k["host"]}
    for t in load_queue(cache_root):
        if t.get("chat") and not t.get("host"):
            chats.setdefault(t["chat"], t.get("profile") or "")
    if not chats:
        return
    open_on = {}  # {chat: {the key of each profile a Claude has it open on: its session}}
    for s in (s for g in groups for s in g.get("sessions", []) if s.get("pid") is not None and s.get("shared")):
        open_on.setdefault(s.get("chatId") or s.get("sessionId"), {})[s.get("profileDir")] = s.get("sessionId")
    for chat, was in chats.items():
        own = next((p for p in profiles if matches_profile(p, was)), None)
        if own is None:
            continue
        there = None
        if transcript_path(own, chat) is None:
            there = next((p for p in profiles if transcript_path(p, chat) is not None), None)
        elif open_on.get(chat) and own.key not in open_on[chat]:
            key, session = next(iter(open_on[chat].items()))
            # (as it is now: moved since the status looked, it stays where you moved it)
            there = next((p for _, p in open_chats(profiles, session) if p.key == key), None)
        if there is not None:
            chat_changed_account(cache_root, chat, there.key, account_title(profiles, there))


GO_ON_SOONER_MS = 120_000  # a queued go-on is brought forward by more than this only (two readings of one reset differ a little)


def limit_reset(group, now_ms, offset=0):
    """When the usage limit an account is at resets, (ms, label of its
    window), or None: the latest of its plan windows at LIMIT_PCT or more,
    or of one at the usage cap, else of its chats a limit stopped. As the
    widget's and VS Code's limitReset, by which a queued task whose time
    came waits on (jump.py --requeue). offset: what to add to its times
    for this computer's clock (an SSH host's, a container's)."""
    best = None
    limits = group.get("limits") or group.get("accountLimits") or {}
    for w in limits.get("windows") or []:
        pct, at = number(w.get("pct")), number(w.get("resetsAt"))
        if pct is not None and pct >= LIMIT_PCT and at and (best is None or at + offset > best[0]):
            best = (int(at + offset), w.get("label") or "")
    cap = group.get("cap") if isinstance(group.get("cap"), dict) else {}
    if number(cap.get("resetsAt")) and (best is None or cap["resetsAt"] + offset > best[0]):
        best = (int(cap["resetsAt"] + offset), cap.get("label") or "")
    if best is None:
        for s in group.get("sessions") or []:
            stop = s.get("stopped") if isinstance(s, dict) else None
            at = number(stop.get("resetsAt")) if isinstance(stop, dict) and stop.get("kind") == "limit" \
                and not stop.get("over") else None
            if at and (best is None or at + offset > best[0]):
                best = (int(at + offset), "")
    return best if best is not None and best[0] > now_ms else None


def sooner_go_on(k, task, turn, row, group, now_ms, offset=0, held=None):
    """When the queued go-on (task) of the chat that keeps going k can
    start, if that's sooner than it's queued for: (ms, why in words), or
    None. What frees the chat is its newest stop (turn: last_turn, on this
    computer's clock), on a usage limit, newer than its last go-on: a minute
    after that limit resets, or now that it's over (its window, read since,
    below its limit: limit_stop), so a later stop on a limit that resets
    sooner moves it earlier too. Never before its account (group, as the
    status lists it; offset: what to add to its times) is off its limits
    (limit_reset): a go-on doesn't start into a limit. Not a go-on that
    tries again (why "retry") or waits for the usage cap ("cap"), one that
    failed or waits for the chat's background commands, nor while the
    chat is at work or waiting for you, or open where it can't go on by
    itself (kept_step says why). One a front end sent back to wait for its
    account's limit (jump.py --requeue: "requeuedAt"), only by usage read
    or a stop since: the numbers it weighed then would bring it back, and
    it would go back and forth. held: when the usage cap of a copy with a
    lower one holds the account's window (keep.json's "capped"): not before
    then either. k (keep.json's entry) notes a window read as reset early
    that brings it forward ("earlyWindow", kept_limit)."""
    if not isinstance(task, dict) or task.get("afterTurn") or task.get("why") or task.get("error") \
            or task.get("waits") or number(task.get("startAt")) is None:
        return None
    if row is not None and (row.get("state") in ("working", "waiting") or row.get("pid") is not None and held_elsewhere(row)):
        return None
    if not isinstance(turn, dict) or turn.get("kind") != "limit" or (turn.get("at") or 0) <= (k.get("wentOnAt") or 0):
        return None  # (no limit stops it now: it goes as queued, and finds nothing to do, continue_chat)
    group = group or {}
    limits = shifted(group.get("limits") or group.get("accountLimits"), offset)
    requeued = number(task.get("requeuedAt"))
    if requeued and requeued >= max(turn["at"], number((limits or {}).get("updatedAt")) or 0):
        return None
    s = kept_limit(k, turn, row, limits, now_ms)
    window = turn.get("window") or ""
    what = WINDOW_LABELS.get(window, window.replace("_", " ")) + " limit" if window else "usage limit"
    if s["over"]:
        start, why = now_ms, f"the {what} that stopped it is over"
    elif s["resetsAt"]:
        start, why = s["resetsAt"] + 60_000, f"the {what} that stopped it resets then"
    else:
        return None  # (when it resets isn't known)
    busy = limit_reset(group, now_ms, offset)
    if busy is not None and busy[0] + 60_000 > start:
        start = busy[0] + 60_000
        why = f"its account is at its {busy[1]} limit until then" if busy[1] else "its account is at a usage limit until then"
    if held and held + 60_000 > start:
        start, why = held + 60_000, "its account is at the usage cap until then"
    if start + GO_ON_SOONER_MS >= task["startAt"]:
        return None
    k["earlyWindow"] = window if s.get("freedEarly") and start == now_ms else k.get("earlyWindow")
    return int(start), why


def bring_forward(cache_root, sooner, now_ms):
    """Bring queued go-ons forward (sooner: [(the task as read, (when,
    why))]), each unless it changed since it was read (it started, or a
    front end sent it back to wait), and say so in go-on.log, a line each."""
    said = []

    def edit(tasks):
        for read, (start, why) in sooner:
            t = next((t for t in tasks if t["id"] == read["id"]), None)
            if t is None or t.get("startAt") != read["startAt"] or t.get("requeuedAt") != read.get("requeuedAt"):
                continue
            t["startAt"] = start
            t.pop("requeuedAt", None)
            said.append(f"“{t.get('name') or t['chat'][:8]}” goes on "
                        + ("now" if start <= now_ms else start_time(start, now_ms / 1000))
                        + f" instead of {start_time(read['startAt'], now_ms / 1000)}: {why}"
                        + (f" · {t['host']}" if t.get("host") else ""))
        return bool(said)
    change_queue(cache_root, edit=edit)
    for line in said:
        log_go_on(cache_root, line)


def requeue_reached(cache_root):
    """A queued go-on (or task) of an SSH host or a container that couldn't
    start because that couldn't be reached ("unreachable": when; jump.py
    --start-queued) starts by itself once it has answered since (its last
    answer, host_answer_for_keep, is newer): its error goes, so it's due."""
    waiting = [t for t in load_queue(cache_root) if t.get("host") and number(t.get("unreachable"))]
    if not waiting:
        return
    answers = {h: host_answer_for_keep(cache_root, h) for h in {t["host"] for t in waiting}}

    def edit(tasks):
        changed = False
        for t in tasks:
            seen = answers.get(t.get("host") or "")
            if number(t.get("unreachable")) and seen and seen["at"] > t["unreachable"]:
                t.pop("unreachable")
                t["error"] = ""
                changed = True
        return changed
    change_queue(cache_root, edit=edit)


def host_answers(cache_root):
    """The folder of each host's and container's last answer (remote.py remember_answer), <host>.json: with what Talpy
    Den acts on (state_dir), as a click runs the commands in it there."""
    return state_dir(cache_root) / "hosts"


def host_answer_for_keep(cache_root, host):
    """host's last status answer, as remote.py keeps it (host_answers,
    whichever copy of the widget asked): {"at": when it came, on this
    computer's clock; "offset": what to add to the host's times for this
    computer's; "result": the status there}, or None."""
    if not HOST_IDENT.match(host or ""):
        return None
    try:
        saved = own_json(host_answers(cache_root) / (host + ".json"))
    except (OSError, ValueError):
        return None
    answer = saved.get("answer") if isinstance(saved, dict) else None
    result = answer.get("result") if isinstance(answer, dict) and answer.get("ok") else None
    if not isinstance(result, dict) or not isinstance(result.get("groups"), list):
        return None
    return {"at": int(number(saved.get("at")) or 0), "offset": int(number(saved.get("offset")) or 0), "result": result}


HOST_ANSWER_MS = 45_000  # how long a host's answer can take (remote.STATUS_TIMEOUT)


def host_words(host):
    """How a note names an SSH host or a container (as remote.py's label)."""
    m = re.match(r"^(?:docker|podman|nerdctl):([^@]+)(?:@(.+))?$", host)
    return host if not m else (f"{m.group(1)} on {m.group(2)}" if m.group(2) else m.group(1))


def shifted(turn_or_limits, offset):
    """A host's last turn (last_turn) or plan limits with their times on
    this computer's clock (offset: answer's "offset")."""
    if not isinstance(turn_or_limits, dict) or not offset:
        return turn_or_limits
    out = dict(turn_or_limits)
    for f in ("at", "resets", "updatedAt"):
        if isinstance(out.get(f), (int, float)) and not isinstance(out.get(f), bool) and out[f]:
            out[f] = int(out[f] + offset)
    if isinstance(out.get("windows"), list):
        out["windows"] = [dict(w, **{f: int(w[f] + offset) for f in ("resetsAt", "endedAt")
                                     if isinstance(w.get(f), (int, float)) and not isinstance(w.get(f), bool) and w[f]})
                          for w in out["windows"] if isinstance(w, dict)]
    return out


def look_after_host_kept(data, k, seen, queued, adds, now_ms, sooner=None, follow=None):
    """look_after_kept for k, a chat of an SSH host or a container that
    keeps going: as its last answer (seen: host_answer_for_keep) says it
    stands. The host's status run looks up how each of its chats that keep
    going stands (--kept-chats: "keptTurns", kept_turns) and lists them
    while they keep going; all is judged as of when that answer came, so an
    answer from before a go-on never counts as one that didn't take. A go-on
    goes in the queue for host (adds), as one you queue there; one queued
    already that can start sooner goes in sooner (sooner_go_on). One open on
    another account there now, and no more on its own, goes on with that one
    (as follow_accounts does here); follow gets chat_changed_account's
    arguments for what's queued for it. queued: {(host, chat): its queued
    task}. Changes keep.json's data in place; whether it did."""
    before = dict(k)
    if seen is None or now_ms - seen["at"] > KEEP_HOST_STALE_MS:
        k["note"] = (f"Talpy Den hasn't heard from {host_words(k['host'])} for a while: "
                     "it can go on once that answers again")
        return k != before
    result = seen["result"]
    old = k["chat"]
    chat = moved_chat(old, result.get("moved") if isinstance(result.get("moved"), dict) else {})
    if chat != k["chat"]:  # (Claude moved it to the background there under a new id: it keeps going there)
        if any(x is not k and x["chat"] == chat and x["host"] == k["host"] for x in data["chats"]):
            data["chats"].remove(k)
            return True
        k["chat"] = chat
    turns = result.get("keptTurns") if isinstance(result.get("keptTurns"), dict) else {}
    if not isinstance(turns.get(chat), dict):
        return k != before  # (an answer from before it was kept: no word on it yet)
    if turns[chat].get("gone"):  # (its transcript is gone there)
        data["chats"].remove(k)
        return True
    if turns[chat].get("away"):
        k["note"] = ACCOUNT_AWAY
        return k != before
    groups = [g for g in result["groups"] if isinstance(g, dict)]
    rows, open_on = {}, []
    for s in (s for g in groups for s in g.get("sessions") or [] if isinstance(s, dict)):
        for i in (s.get("sessionId"), s.get("chatId")):
            if i and (i not in rows or s.get("pid") is not None):
                rows[i] = s
        if s.get("pid") is not None and s.get("shared") and chat in (s.get("sessionId"), s.get("chatId")) \
                and isinstance(s.get("profileDir"), str) and s["profileDir"]:
            open_on.append(s["profileDir"])
    # (not by an answer that may have been asked before you moved it: it stays where you moved it)
    if open_on and k["profile"] not in open_on and seen["at"] >= (number(k.get("movedAt")) or 0) + HOST_ANSWER_MS:
        k["profile"] = open_on[0]
        if follow is not None:
            title = next((g.get("title") for g in groups if open_on[0] in (g.get("profileKeys") or [])), None)
            follow.append((chat, open_on[0], title if isinstance(title, str) else "", k["host"]))
    g = next((g for g in groups if k["profile"] in (g.get("profileKeys") or [])), None)
    if rows.get(chat) and isinstance(rows[chat].get("name"), str) and rows[chat]["name"].strip():
        k["name"] = clean_text(rows[chat]["name"], 80)  # (as it's called now)
    offset = seen["offset"]
    limits = (g.get("limits") or g.get("accountLimits")) if g else None
    turn = shifted(turns[chat].get("turn"), offset)
    # (its go-on queued under the id it had counts too, until remote.py's check follows it: follow_host_moves)
    task = queued.get((k["host"], chat)) or queued.get((k["host"], old))
    if turns[chat].get("starting"):
        rows[chat] = dict(rows.get(chat) or {}, state="working")  # (at work, though no process says so yet)
    step = kept_step(k, turn, rows.get(chat), task is not None, shifted(limits, offset), seen["at"], KEEP_HOST_CLOCK_MS)
    if step is not None:
        _, start, why, prompt = step
        adds.append(own_go_on(queue_entry(k["profile"], k.get("folder") or "", prompt, int(start), host=k["host"],
                                          account=(g.get("title") or "") if g else "", chat=chat, name=k.get("name") or "",
                                          why=why, now_ms=now_ms), k, turns[chat].get("turn") or {}))
    elif task is not None and sooner is not None:
        when = sooner_go_on(k, task, turn, rows.get(chat), g, now_ms, offset)
        if when is not None:
            sooner.append((task, when))
    return k != before


def stop_all(home, extra_dirs, sessions):
    """Stop these chats at work, as the stop button does where they run (an
    interrupt in tmux: the chat stays open there)."""
    profiles = discover_profiles(home, extra_dirs)
    for s in sessions:
        try:
            if s.get("kind") == "bg" and valid_id(s.get("jobId")):
                profile = next((p for p in profiles if matches_profile(p, s.get("profileDir") or "")), None)
                if profile is not None:
                    stop_background(profile, s["jobId"], read_job([profile], s["jobId"]), home)
            elif s.get("tmux"):
                interrupt_chat_by_id(home, extra_dirs, s["sessionId"], s.get("profileDir"))
            else:
                stop_chat_by_id(home, extra_dirs, s["sessionId"], s.get("profileDir"), busy_ok=True)
        except Exception:  # (on with the others)
            pass


def in_background(task):
    """Run task in a process of its own once this one has answered (the
    widget waits until the status's output ends: it mustn't inherit it)."""
    try:
        pid = os.fork()
    except OSError:
        return
    if pid:
        return
    end_check()  # (it outlives the check)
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


# ---------------------------------------------------------------- plans
#
# A chat in plan mode writes its plan to <cfg>/plans/<slug>.md, the slug
# being the chat's (its transcript's entries carry it). A plan shared, like a
# chat, is hard-linked into several profiles until Claude writes it anew on
# one (sharing.py). Each account lists its plans, newest first, with the chat
# that made each one where it's still there.

PLANS_LISTED = 8
PLAN_TITLE_BYTES = 4096


def plan_path(profile, slug):
    return profile.path / "plans" / f"{slug}.md" if isinstance(slug, str) and PLAN_SLUG.match(slug) else None


def plan_title(path):
    """A plan's first heading (in its first 4 KB), else ''."""
    try:
        with open(path, "rb") as f:
            head = f.read(PLAN_TITLE_BYTES)
    except OSError:
        return ""
    for line in head.decode("utf-8", "replace").splitlines():
        line = line.strip()
        if line.startswith("#"):
            return clean_text(line.lstrip("#").strip(), 120)
    return ""


def project_wins(project_path, account_path):
    """Whether a project's plan counts over an account's of the same name:
    two files of one name are one plan, the newer one (a chat that wrote its
    plan in the account's plans/ writes it into its project's plans folder
    once the project names one, and the old file stays). A tie goes to the
    account's (as before projects' plans were listed); a missing file loses."""
    ours, theirs = mtime(Path(project_path)) if project_path else None, mtime(Path(account_path)) if account_path else None
    return ours is not None and (theirs is None or ours > theirs)


def plan_of(profile, slug, ctx=None):
    """{"slug", "title", "path", "updatedAt", "inProject"} of the plan a chat
    made on this profile (with ctx: the one in a project's plans folder
    where there's none here or it's newer: project_wins), or None."""
    path, folder = plan_path(profile, slug), None
    if path is not None and ctx is not None:
        found, where = project_plan_of(ctx, slug)
        if found is not None and project_wins(found, path):
            path, folder = found, where
    try:
        st = path.stat() if path is not None else None
    except OSError:
        st = None
    if st is None or not path.is_file():
        return None
    return {"slug": slug, "title": plan_title(path) or slug, "path": str(path), "updatedAt": int(st.st_mtime * 1000),
            "inProject": folder is not None}


def plan_edited(plan_ms, transcript_mtime):
    """Was the plan changed after its chat last did anything (so not by
    Claude: by you, e.g. with the widget's edit button)?"""
    return isinstance(transcript_mtime, (int, float)) and plan_ms / 1000 > transcript_mtime + 2


class SlugCache:
    """Each transcript's slug (the name of the plan it would write), read from
    its end and kept in plans.json until the transcript grows."""

    VERSION = 2  # 2: an entry's own slug alone, not a tool call's argument of that name

    def __init__(self, path):
        self.path = path
        data = own_json(path)
        ok = isinstance(data, dict) and data.get("version") == self.VERSION
        self.old = data if ok else {}
        self.data = {"version": self.VERSION, "slugs": {}}
        self.changed = not ok

    def slug(self, path, st):
        """The transcript's newest slug, reading only what was appended since last time."""
        key = file_key(st)
        cached = self.data["slugs"].get(key, self.old.get("slugs", {}).get(key))
        size, slug = 0, ""
        if isinstance(cached, list) and len(cached) == 2 and isinstance(cached[0], int) \
                and 0 <= cached[0] <= st.st_size and isinstance(cached[1], str):
            size, slug = cached
        if size < st.st_size:
            slug = transcript_slug(path, st.st_size, size) or slug
            self.changed = True
        self.data["slugs"][key] = [st.st_size, slug]
        return slug or None

    def cached(self, st):
        """The slug noted for this transcript as it is, without reading it; None if there's none."""
        key = file_key(st)
        cached = self.data["slugs"].get(key, self.old.get("slugs", {}).get(key))
        if not (isinstance(cached, list) and len(cached) == 2 and cached[0] == st.st_size and isinstance(cached[1], str)):
            return None
        self.data["slugs"][key] = cached
        return cached[1] or None

    def save(self):
        kept = keep_unused(self.old, self.data, ("slugs",), time.time())
        if self.changed or kept or set(self.data["slugs"]) != set(self.old.get("slugs", {})):
            try:
                write_json_atomic(self.path, self.data)
            except OSError:
                pass


SLUG_LINE = re.compile(rb'"slug":\s*"[A-Za-z0-9][A-Za-z0-9_-]{0,127}"')


def newest_slug(chunk):
    """The newest slug in these lines of a transcript, or None. An entry's own
    alone: a tool call's argument may be called slug too (the name of a page
    it writes), and that names no plan. Only lines with one are parsed, from
    the last one back."""
    end = len(chunk)
    for m in reversed(list(SLUG_LINE.finditer(chunk))):
        if m.start() >= end:
            continue  # (in the line looked at last)
        stop = chunk.find(b"\n", m.end())
        end = chunk.rfind(b"\n", 0, m.start()) + 1
        try:
            entry = json.loads(chunk[end:stop if stop >= 0 else len(chunk)])
        except (ValueError, RecursionError):
            continue  # (cut off, or not whole yet)
        slug = entry.get("slug") if isinstance(entry, dict) else None
        if isinstance(slug, str) and PLAN_SLUG.match(slug):
            return slug
    return None


def transcript_slug(path, size, start=0):
    """The newest slug in a transcript's lines after byte start, looking at
    its last 64 KB first, then more (up to 1 MB) while there's none; None if
    there's none."""
    nbytes = 65536
    while True:
        try:
            with open(path, "rb") as f:
                if start:
                    f.seek(start - 1)
                    if f.read(1) != b"\n":
                        start = 0  # (its last line was half written then)
                begin = max(start, size - nbytes)
                f.seek(begin)
                chunk = f.read(size - begin)
        except OSError:
            return None
        slug = newest_slug(chunk)
        if slug:
            return slug
        if begin <= start or nbytes >= 1 << 20:
            return None
        nbytes *= 4


# A plan file a chat wrote itself (a progress log it was asked to keep in
# ~/.claude/plans, say) has no slug in any transcript. Its chat is the newest
# one that wrote the file (itself or by its subagents): the file_path of its
# Write, Edit or MultiEdit call, or what >, >> or tee writes to in its Bash
# call, by its full path (/home/you/.claude/plans/x.md, ~/.claude/plans/x.md,
# $HOME/...). A chat that only reads the file or names it, or quotes such a
# call in a tool's output (its quotes are escaped there), isn't its chat.
# It's looked for only by the Projects tab (week.py --projects: PlanWrites
# in its context) and only for the plans no slug matched and no project was
# noted for, in every transcript (you may have changed the file since its
# chat last did anything), the newest first. Each is read once, then only
# where it grew, at most PLAN_WRITES_BUDGET bytes in all at a time (the
# rest the next time: a first look at a long history stays quick). Once
# found, the chat is noted as a slug's would be.

PLAN_FILE = re.compile(rb"/plans/([A-Za-z0-9][A-Za-z0-9_-]{0,127})\.md(?![A-Za-z0-9_-])")
PATH_STOPS = frozenset(b" \t\r\n\"'`<>|;&()[],=*?\\:")  # (what ends a path in a command or a JSON string)
WRITE_CALL = re.compile(rb'"name"\s*:\s*"(?:Write|Edit|MultiEdit)"\s*,\s*"input"\s*:\s*\{')
BASH_CALL = re.compile(rb'"name"\s*:\s*"Bash"\s*,\s*"input"\s*:\s*\{')
FILE_PATH_VALUE = re.compile(rb'"file_path"\s*:\s*"$')
COMMAND_VALUE = re.compile(rb'"command"\s*:\s*"')
TO_FILE = re.compile(rb"(?:>|[\s|]tee(?:\s+-a)?)\s*(?:\\\"|')?$")  # (a shell command's end before the file it writes, "quoted" or 'quoted')
PLAN_FOLDER_BYTES = 1024  # the longest folder before /plans/ that counts
WRITE_CALL_BYTES = 61440  # how far before the file its Bash call may start
PLAN_WRITES_CHUNK = 1 << 20  # a transcript is read 1 MB at a time
PLAN_WRITES_OVERLAP = 65536  # read again before where a read ended (a call it cut)
PLAN_WRITES_KEPT = 100  # a transcript's last ones kept
PLAN_WRITES_BUDGET = 512 << 20  # the most a look reads (the rest: the next one)


def unescaped_quote(b, start):
    """Whether the bytes b have a " after start that no backslash escapes
    (the end of the JSON string they're in)."""
    q = b.find(b'"', start)
    while q >= 0:
        n = 0
        while q - n > start and b[q - n - 1] == 0x5C:
            n += 1
        if n % 2 == 0:
            return True
        q = b.find(b'"', q + 1)
    return False


def written_plan(buf, m, whole, home):
    """The full path of the plan file that a tool call in the bytes buf
    writes at the match m (PLAN_FILE), or None (home: the home folder,
    bytes). whole: buf starts where its file does (else a folder cut at its
    start is none)."""
    i = m.start()
    lo, j = max(0, i - PLAN_FOLDER_BYTES), i
    while j > lo and buf[j - 1] not in PATH_STOPS:
        j -= 1
    if j == lo and (lo > 0 or not whole):
        return None
    folder = buf[j:i]
    for prefix in (b"${HOME}", b"$HOME", b"~"):
        if folder == prefix or folder.startswith(prefix + b"/"):
            folder = home + folder[len(prefix):]
            break
    if not folder.startswith(b"/"):
        return None
    start = max(0, j - WRITE_CALL_BYTES)
    before = buf[buf.rfind(b"\n", start, j) + 1 or start:j]  # (the call's own line: a transcript's entry)
    k = before.rfind(b'"name"')  # (the nearest tool call's name: one quoted in a string has its quotes escaped)
    if k < 0:
        wrote = False
    elif FILE_PATH_VALUE.search(before[-64:]):
        wrote = WRITE_CALL.match(before, k) is not None
    elif TO_FILE.search(before[-24:]) and BASH_CALL.match(before, k):
        c = COMMAND_VALUE.search(before, k)
        wrote = c is not None and not unescaped_quote(before, c.end())
    else:
        wrote = False
    return os.path.normpath(folder.decode("utf-8", "replace") + "/plans/" + m.group(1).decode("ascii") + ".md") \
        if wrote else None


def plan_writes(path, start, end, home, found=()):
    """found, then the plan files a transcript's tool calls write
    (written_plan) in its bytes start..end, read PLAN_WRITES_CHUNK at a
    time (from a little before start: a call the last read cut): [path],
    each once, the one written last at the end, at most the last
    PLAN_WRITES_KEPT. None if it can't be read."""
    out = dict.fromkeys(found)
    pos = max(0, start - PLAN_WRITES_OVERLAP)
    try:
        with open(path, "rb") as f:
            f.seek(pos)
            tail = b""
            while pos < end:
                chunk = f.read(min(PLAN_WRITES_CHUNK, end - pos))
                if not chunk:
                    break
                buf = tail + chunk
                whole = pos - len(tail) == 0
                for m in PLAN_FILE.finditer(buf):
                    wrote = written_plan(buf, m, whole, home)
                    if wrote is not None:
                        out.pop(wrote, None)
                        out[wrote] = None
                pos += len(chunk)
                tail = buf[-PLAN_WRITES_OVERLAP:]
    except OSError:
        return None
    return list(out)[-PLAN_WRITES_KEPT:]


class PlanWrites:
    """The plan files each transcript's tool calls write (plan_writes), kept
    in plan-writes.json so a transcript is read once, then only where it
    grew, at most PLAN_WRITES_BUDGET bytes in all (budget) for one look:
    {file key: [bytes read, [paths]]}, a few dozen bytes for each
    transcript Claude keeps; an entry no look used for CACHE_KEEP_S (its
    transcript deleted, or no plan to look for) is dropped (keep_unused)."""

    VERSION = 1

    def __init__(self, path, home):
        self.path, self.home = path, os.fsencode(str(home))
        data = own_json(path)
        ok = isinstance(data, dict) and data.get("version") == self.VERSION and isinstance(data.get("files"), dict)
        self.old = data if ok else {}
        self.data = {"version": self.VERSION, "files": {}}
        self.changed = not ok
        self.budget = PLAN_WRITES_BUDGET

    def paths(self, f, st):
        """The plan files the transcript f (its stat st) writes (as far as
        it was read, once the budget is spent)."""
        key = file_key(st)
        cached = self.data["files"].get(key) or self.old.get("files", {}).get(key)
        size, found = 0, []
        if isinstance(cached, list) and len(cached) == 2 and isinstance(cached[0], int) \
                and 0 <= cached[0] <= st.st_size and isinstance(cached[1], list) \
                and all(isinstance(p, str) for p in cached[1]):
            size, found = cached
        if size < st.st_size and self.budget > 0:
            self.budget -= st.st_size - size
            more = plan_writes(f, size, st.st_size, self.home, found)
            if more is not None:
                size, found = st.st_size, more
                self.changed = True
        self.data["files"][key] = [size, found]
        return found

    def save(self):
        kept = keep_unused(self.old, self.data, ("files",), time.time())
        if self.changed or kept or set(self.data["files"]) != set(self.old.get("files", {})):
            try:
                write_json_atomic(self.path, self.data, private=True)
            except OSError:
                pass


def all_transcripts(ctx):
    """[(mtime, profile, path, stat)] of every chat transcript, newest first
    (once per check): projects/*/*.jsonl in each profile's folder, as
    Path.glob finds them and in its order. Its folders are listed through
    listed_folder: one no chat was added to or removed from since the last
    check isn't listed again. Each transcript is stat'ed every time (a turn
    appended changes the file, not its folder). With each one's id and
    folder: transcript_rows."""
    found = getattr(ctx, "transcripts", None)
    if found is not None:
        return found
    rows = []
    for p in ctx.profiles:
        for folder in listed_folder(p.path / "projects", project_folder):
            for path, f, sid, at in listed_folder(folder, transcript_file):
                try:
                    st = os.stat(path)
                except OSError:
                    continue
                rows.append((st.st_mtime, p, f, st, sid, at))
    rows.sort(key=lambda c: -c[0])
    ctx.transcript_rows = rows
    ctx.transcripts = found = [r[:4] for r in rows]
    return found


def transcript_rows(ctx):
    """all_transcripts with each one's id and its folder (a str): [(mtime,
    profile, path, stat, id, folder)], for the loops over every one of them
    (made with the list, so no Path is asked again)."""
    rows = getattr(ctx, "transcript_rows", None)
    if rows is None:  # (a list all_transcripts didn't make)
        rows = ctx.transcript_rows = [(t, p, f, st, f.stem, at[:at.rfind("/")])
                                      for t, p, f, st in all_transcripts(ctx) for at in (str(f),)]
    return rows


def project_folder(folder, entry):
    """A folder's entry (os.DirEntry) that's a folder, or a link (to one, or to nothing yet: what it
    names may come later, as a disk mounted, which leaves the parent's listing as it was): its Path;
    else None. A link to nothing lists as no chats (listed_folder), and isn't kept."""
    try:
        return folder / entry.name if entry.is_dir() or entry.is_symlink() else None
    except OSError:
        return None


def transcript_file(folder, entry):
    """A folder's entry (os.DirEntry) that's a chat's transcript by its name (<id>.jsonl, not a side
    question's part: side_copy): (its path, its Path, its id, the folder's path); else None."""
    name = entry.name
    if not name.endswith(".jsonl") or side_copy(name):
        return None
    stem = name[:-len(".jsonl")]  # (Path.stem; a name that's only ".jsonl": none, so no id)
    if not valid_id(stem) or "." in stem:
        return None
    return entry.path, folder / name, stem, str(folder)


# The folders a check listed, kept between the checks a worker runs (worker.py): a folder's path -> (its stat
# when listed: device, inode, mtime_ns; the pick it was listed with; what that picked; every entry's path). Listed
# again once its mtime changes (a file added, removed or renamed in it; a turn appended changes only the file); one
# changed less than RACY_NS before isn't kept. Its stat is taken from the folder opened (close-to-open: on NFS, an
# open asks the server, while a stat can answer from the attribute cache for up to a minute). A folder gone from its
# parent's listing is forgotten when that's listed again, if the parent's last listing was kept: one that wasn't (it
# had changed within RACY_NS), or a deleted chat's subagents folder (no listing names it), stays, unused. What stays
# is bounded by the worker's life: the core replaces it after 1,800 checks.
_LISTED = {}
_O_DIRECTORY = getattr(os, "O_DIRECTORY", 0)


def listed_folder(folder, pick):
    """What pick(folder, entry) gives for each entry os.scandir lists in folder (a Path, or a str made
    one when it's listed), in its order, but None; [] when it can't be listed. Kept by the folder's stat
    (_LISTED): the same answer each time it hasn't changed."""
    key = str(folder)
    kept = _LISTED.get(key)
    try:  # (the folder opened, not just stat'ed: on NFS an open asks the server, a stat may answer from a minute-old cache)
        fd = os.open(key, os.O_RDONLY | _O_DIRECTORY)
        try:
            st = os.fstat(fd)
        finally:
            os.close(fd)
        stamp = (st.st_dev, st.st_ino, st.st_mtime_ns)
    except OSError:
        st = stamp = None
    if kept is not None and kept[0] == stamp and kept[1] is pick:
        return kept[2]
    picked, paths, listed = [], set(), st is not None
    if listed:
        folder = Path(key) if isinstance(folder, str) else folder
        try:
            with os.scandir(key) as entries:
                for entry in entries:
                    paths.add(entry.path)
                    item = pick(folder, entry)
                    if item is not None:
                        picked.append(item)
        except OSError:
            picked, paths, listed = [], set(), False
    if kept is not None:  # (the listings of its entries that are gone, forgotten)
        for path in kept[3] - paths:
            _LISTED.pop(path, None)
        _LISTED.pop(key, None)
    if listed and time.time() * 1e9 - st.st_mtime_ns >= RACY_NS:
        _LISTED[key] = (stamp, pick, picked, paths)
    return picked


def account_plans(group, ctx, limit=PLANS_LISTED, starred=frozenset(), hidden=frozenset(), left_out=None):
    """The plans of an account's profiles, newest first: [{"key", "slug",
    "title", "path", "profileDir", "profile", "updatedAt", "shared", "chatId",
    "cwd", "cwdShort", "starred", "inProject", "projectFolder"}], the chat
    being the one that made it (where it's still there; None else), cwd its
    folder (else the one noted while it was there; "": no project known),
    projectFolder the folder that chat started in. With the plans in the
    projects' plans folders listed under this account (project_plan_owner):
    inProject, their project's folder as cwd, not shared (every account
    reads them). The first limit of them, then the starred ones (slugs in
    starred) that are older. The ones you hid (slugs in hidden) are left
    out, their slugs added to the set left_out."""
    by_key = {p.key: p for p in ctx.profiles}
    found, seen = [], set()
    for key in group["profileKeys"]:
        p = by_key.get(key)
        try:
            files = list(p.path.glob("plans/*.md")) if p is not None else []
        except OSError:
            continue
        for f in files:
            try:
                st = f.stat()
            except OSError:
                continue
            if not PLAN_SLUG.match(f.stem) or not f.is_file() or (st.st_dev, st.st_ino) in seen:
                continue
            seen.add((st.st_dev, st.st_ino))
            found.append((st.st_mtime, p, f, st, None))
    keys = set(group["profileKeys"])
    link_project_plans(ctx, None if limit > 0 else set(starred))
    found = [c for c in found if not counted_elsewhere(ctx, c[2], None)]
    for t, folder, f, st in project_plan_files(ctx):
        owner = project_plan_owner(ctx, f.stem, folder)
        if owner in keys and owner in by_key and not counted_elsewhere(ctx, f, folder):
            found.append((t, by_key[owner], f, st, folder))
    found.sort(key=lambda c: -c[0])
    if left_out is not None:
        left_out.update(c[2].stem for c in found if c[2].stem in hidden)
    found = [c for c in found if c[2].stem not in hidden]
    found = [c for i, c in enumerate(found) if i < limit or c[2].stem in starred]
    plans = []
    for t, p, f, st, folder in found:
        plans.append({
            "key": f"{p.key}/{f.stem}/project/plan" if folder else f"{p.key}/{f.stem}/plan",
            "slug": f.stem,
            "title": plan_title(f) or f.stem,
            "path": str(f),
            "profileDir": p.key,
            "profile": p.label,
            "updatedAt": int(t * 1000),
            # linked into another profile's plans too (sharing.py)
            "shared": folder is None and st.st_nlink > 1
                      and any(q.real != p.real and same_file(plan_path(q, f.stem), st) for q in ctx.profiles),
            "chatId": None, "chatProfileDir": None, "cwd": "", "cwdShort": "", "edited": False,
            "starred": f.stem in starred,
            "inProject": folder is not None,  # (in a project's plans folder: every account reads it)
            "projectFolder": folder or "",
        })
    if plans:
        find_plan_chats(plans, ctx)
    for pl in plans:
        if pl["inProject"]:  # (its project is where it is)
            pl["cwd"], pl["cwdShort"] = pl["projectFolder"], short_path(pl["projectFolder"], ctx.home)
    return plans


def counted_elsewhere(ctx, path, folder):
    """Whether another file of the plan's name is the one that counts
    (project_wins): an account's plan (folder None) a project's newer one
    of that name, a project's plan another project's newer one or an
    account's newer one. Two files of one name are one plan: one line,
    and every action takes the file it shows."""
    slug = path.stem
    project, where = project_plan_of(ctx, slug)
    if folder is None:
        return project is not None and project_wins(project, path)
    if project is not None and project != path:
        return True
    return any(not project_wins(path, plan_path(p, slug)) for p in ctx.profiles)


def same_file(path, st):
    try:
        other = path.stat() if path is not None else None
    except OSError:
        return False
    return other is not None and (other.st_dev, other.st_ino) == (st.st_dev, st.st_ino)


def find_plan_chats(plans, ctx):
    """The chat that made each plan: the newest transcript with its slug. It
    was active when the plan was written, so only transcripts changed since
    the oldest plan's time are read; older ones count with the slug noted
    for them then (a plan you changed since is newer than its chat). With
    the context's PlanWrites (the Projects tab), a plan (with its "path")
    no slug matched and no project was noted for has the chat that wrote
    its file (find_written_plan_chats)."""
    slugs = getattr(ctx, "slugs", None)
    if slugs is None:
        return
    noted, dirs = plan_projects_of(ctx), getattr(ctx, "plan_dirs", None)

    def found(pl, t, p, f, st):
        _, cwd, _ = ctx.links.chat_info(f, st)
        start = dirs.start_folder(f"{p.key}/{f.parent.name}", f) if dirs is not None else ""
        pl["chatId"], pl["chatProfileDir"] = f.stem, p.key
        pl["cwd"], pl["cwdShort"] = cwd, short_path(cwd, ctx.home) if cwd else ""
        pl["projectFolder"] = start or cwd
        pl["edited"] = plan_edited(pl["updatedAt"], t)
        noted.note(pl["slug"], cwd, start or cwd, f.stem, p.key)  # (it keeps its project once the chat is gone)

    wanted = {pl["slug"]: pl for pl in plans}
    oldest = min(pl["updatedAt"] for pl in plans) / 1000 - 60
    for t, p, f, st in all_transcripts(ctx):
        if not wanted:
            break
        slug = slugs.slug(f, st) if t >= oldest else slugs.cached(st)
        pl = wanted.pop(slug, None) if slug else None
        if pl is not None:
            found(pl, t, p, f, st)
    # The ones whose chat wasn't found: the folder noted while it was there,
    # and that chat if it's still there (a plan moved under another name)
    by_id, unknown = None, []
    for pl in wanted.values():
        e = noted.get(pl["slug"])
        if e is None:
            unknown.append(pl)
            continue
        pl["cwd"], pl["cwdShort"] = e["cwd"], short_path(e["cwd"], ctx.home)
        pl["projectFolder"] = e.get("project") or e["cwd"]
        if valid_id(e.get("chat")):
            if by_id is None:
                by_id = {f.stem: (t, p) for t, p, f, _st in reversed(all_transcripts(ctx))}
            t, p = by_id.get(e["chat"], (None, None))
            if p is not None:
                pl["chatId"], pl["chatProfileDir"] = e["chat"], p.key
                pl["edited"] = plan_edited(pl["updatedAt"], t)
    writes = getattr(ctx, "plan_writes", None)
    if unknown and writes is not None:
        find_written_plan_chats(unknown, ctx, writes, found)


def find_written_plan_chats(plans, ctx, writes, found):
    """The chat of each plan (with its "path") that no slug matched: the
    newest one that wrote its file (PlanWrites: by its own calls or its
    subagents'; the same file, whichever link or name it's written by).
    found(plan, mtime, profile, transcript, stat) takes it."""
    by_file = {}
    for pl in plans:
        try:
            st = os.stat(pl["path"]) if pl.get("path") else None
        except OSError:
            st = None
        if st is not None:
            by_file[(st.st_dev, st.st_ino)] = pl
    named = {}  # (each path written: its file, stat once)
    for t, p, f, st in all_transcripts(ctx):  # (newest first)
        if not by_file:
            break
        for g in [f] + subagent_transcripts(f):
            try:
                g_st = st if g is f else g.stat()
            except OSError:
                continue
            for path in writes.paths(g, g_st):
                key = named.get(path, 0)
                if key == 0:
                    try:
                        s = os.stat(path)
                        key = (s.st_dev, s.st_ino)
                    except OSError:
                        key = None
                    named[path] = key
                pl = by_file.pop(key, None) if key is not None else None
                if pl is not None:
                    found(pl, t, p, f, st)


# ---------------------------------------------------------------- plans in projects
#
# Claude writes a plan to <cfg>/plans/<slug>.md unless the setting
# plansDirectory names a folder inside the project (relative to the folder
# the chat started in; one that leads out of it counts as none). It takes
# the setting from the project's .claude/settings.local.json (in a git
# repository, the one in the repository's main folder: Claude reads it
# there), else the project's .claude/settings.json, else the account's
# settings.json (then it's for every project). Talpy Den lists the plans in
# that folder of each project chats started in (and of each folder Claude
# keeps in its list of projects, once their chats are deleted:
# plan_folders), and in the project's .claude/plans (where Move to Project
# puts a plan when the project names no folder), each once: under the
# account whose chat made it, else the one with the newest chat there, with
# the project's folder. What it read of
# each project (the folder each projects/ folder is for, its git
# repository, its settings, its plan folders) is kept in plan-dirs.json:
# Claude writes a plan while a chat runs, so a check looks again at the
# projects with a chat in the last hour (and one a plan was just noted or
# moved to), the others every 10 minutes; it lists the plan folders that
# are there each time.
#
# A plan keeps its project once its chat is deleted: the folder of the chat
# that made it is noted the first time they're matched (plan-projects.json).

PLANS_SETTING = "plansDirectory"
PROJECT_PLANS_DIR = os.path.join(".claude", "plans")  # (Move to Project, where the project names no folder)
LOCAL_SETTINGS = os.path.join(".claude", "settings.local.json")
PROJECT_SETTINGS = os.path.join(".claude", "settings.json")
PLAN_DIRS_CHECK_S = 3600  # the folder a plansDirectory value names is looked up again after this long
PROJECT_RECHECK_S = 600  # a project with no chat lately: its settings and folders are looked at again after this long
PROJECT_ACTIVE_S = 3600  # one with a chat this recent: at each check
START_FOLDER_BYTES = 262144


def inside(path, folder):
    """Is path folder or inside it (both normalised)?"""
    return path == folder or path.startswith(folder.rstrip("/") + "/")


def stat_inside(path, folder):
    """When path (folder or a place inside it, both normalised) stays inside
    folder once the links on its way are followed: its os.stat, or None
    where it isn't there (what's made there is a folder of its own); False
    when it leads out. An lstat for each part below folder (the last is its
    stat), the real paths only when one of them is a link."""
    if not inside(path, folder):
        return False
    there, st = folder, None
    for part in path[len(folder):].split("/"):
        if not part:
            continue
        there = os.path.join(there, part)
        try:
            st = os.lstat(there)
        except OSError:
            return None
        if st.st_mode & 0o170000 == 0o120000:  # (stat.S_ISLNK)
            if not inside(os.path.realpath(path), os.path.realpath(folder)):
                return False
            st = None
            break
    if st is None:
        try:
            return os.stat(path)
        except OSError:
            return None
    return st


def plans_dir_in(project, value):
    """The folder (absolute) a plansDirectory value names for the project
    folder, or None where Claude takes the account's plans/ instead: empty,
    not text, a backslash in it, or out of the project, also through a link
    (Claude's own check: the nearest part of it that is there, followed,
    stays inside the project)."""
    if not isinstance(value, str) or not value or "\\" in value or not project.startswith("/"):
        return None
    root = os.path.normpath(project)
    target = os.path.normpath(os.path.join(root, value))
    if not inside(target, root):
        return None
    real_root = os.path.realpath(root)
    there = target
    while not os.path.exists(there):
        up = os.path.dirname(there)
        if up == there:
            return None
        there = up
    return target if inside(os.path.realpath(there), real_root) else None


def canonical_git_root(folder):
    """The main folder of the git repository folder is in (of a worktree:
    its repository's), or "" outside one."""
    d = os.path.normpath(folder)
    while True:
        git = os.path.join(d, ".git")
        if os.path.isdir(git):
            return d
        if os.path.isfile(git):
            main = str(main_repository(Path(d)))   # (d itself: a submodule, or one that repository doesn't name)
            return main if os.path.isdir(os.path.join(main, ".git")) else d
        up = os.path.dirname(d)
        if up == d:
            return ""
        d = up


def first_cwd(path):
    """The folder a chat started in: its transcript's first cwd (in its first 256 KB), or ''."""
    try:
        with open(path, "rb") as f:
            head = f.read(START_FOLDER_BYTES)
    except OSError:
        return ""
    for line in head.splitlines():
        if b'"cwd"' not in line:
            continue
        try:
            e = json.loads(line)
        except (ValueError, RecursionError):
            continue
        cwd = e.get("cwd") if isinstance(e, dict) else None
        if isinstance(cwd, str) and cwd.startswith("/"):
            return cwd
    return ""


class PlanDirs:
    """What the checks learned about the projects' plan folders, kept in
    plan-dirs.json: the folder each projects/<name> folder is for (its
    chats' first cwd), each project's plan folders (project_dirs), the
    folders its plansDirectory values name (looked up again after
    PLAN_DIRS_CHECK_S), and plansDirectory of each settings file (read
    again once the file changed). save=False: read it, never write it (the
    actions)."""

    VERSION = 1
    SECTIONS = ("folders", "dirs", "settings", "projects")

    def __init__(self, path, save=True):
        self.path, self.saving = path, save
        data = own_json(path)
        ok = isinstance(data, dict) and data.get("version") == self.VERSION \
            and all(isinstance(data.get(s), dict) for s in self.SECTIONS)
        self.old = data if ok else {}
        self.data = {"version": self.VERSION, **{s: {} for s in self.SECTIONS}}
        self.changed = not ok
        self.users = {}  # (a profile's own settings.json: read once per check)

    def _get(self, section, key):
        value = self.data[section].get(key)
        return self.old.get(section, {}).get(key) if value is None else value

    def _keep(self, section, key, value):
        if self.old.get(section, {}).get(key) != value:
            self.changed = True
        self.data[section][key] = value

    def start_folder(self, key, transcript):
        """The folder projects/<name> is for (key: "<profile key>/<name>"), from one of its transcripts."""
        cached = self._get("folders", key)
        folder = cached if isinstance(cached, str) and cached else first_cwd(transcript)
        if folder:
            self._keep("folders", key, folder)
        return folder

    def _checked(self, section, key, now, look):
        cached = self._get(section, key)
        if isinstance(cached, list) and len(cached) == 2 and isinstance(cached[0], str) \
                and isinstance(cached[1], (int, float)) and 0 <= now - cached[1] < PLAN_DIRS_CHECK_S:
            self._keep(section, key, cached)
            return cached[0]
        found = look()
        self._keep(section, key, [found, int(now)])
        return found

    def project_dirs(self, folder, now, again, look):
        """A project's plan folders (look(): project_plan_dirs), as last
        looked up unless that's PROJECT_RECHECK_S old, or again."""
        cached = self._get("projects", folder)
        ok = isinstance(cached, list) and len(cached) == 2 and isinstance(cached[0], list) \
            and all(isinstance(d, str) for d in cached[0]) and isinstance(cached[1], (int, float))
        if ok and not again and 0 <= now - cached[1] < PROJECT_RECHECK_S:
            self._keep("projects", folder, cached)
            return cached[0]
        found = look()
        # (the same as before: kept as it was, so a project at work doesn't make each check write the file)
        self._keep("projects", folder, cached if ok and again and cached[0] == found else [found, int(now)])
        return found

    def plans_dir(self, folder, value, now):
        """plans_dir_in(folder, value), or None."""
        if not isinstance(value, str) or not value:
            return None
        return self._checked("dirs", f"{folder}\n{value}", now, lambda: plans_dir_in(folder, value) or "") or None

    def setting(self, path):
        """(whether it's there, its value) of plansDirectory in a settings file."""
        try:
            st = os.stat(path)
        except OSError:
            return False, None
        stamp = [st.st_mtime_ns, st.st_size]
        cached = self._get("settings", path)
        if not (isinstance(cached, list) and len(cached) == 4 and cached[:2] == stamp):
            data = read_json(path, SETTINGS_MAX)
            there = isinstance(data, dict) and PLANS_SETTING in data
            value = data[PLANS_SETTING] if there and isinstance(data[PLANS_SETTING], str) else None
            cached = stamp + [there, value]
        self._keep("settings", path, cached)
        return bool(cached[2]), cached[3] if isinstance(cached[3], str) else None

    def user_setting(self, profile):
        if profile.key not in self.users:
            self.users[profile.key] = self.setting(str(profile.path / "settings.json"))
        return self.users[profile.key]

    def save(self):
        if not self.saving:
            return
        kept = keep_unused(self.old, self.data, self.SECTIONS, time.time())
        if self.changed or kept or any(set(self.data[s]) != set(self.old.get(s, {})) for s in self.SECTIONS):
            try:
                write_json_atomic(self.path, self.data, private=True)
            except OSError:
                pass


def plan_dirs_of(ctx):
    """The context's PlanDirs (one that's only read, where it has none)."""
    dirs = getattr(ctx, "plan_dirs", None)
    if dirs is None:
        dirs = ctx.plan_dirs = PlanDirs(cache_dir(ctx.home) / "plan-dirs.json", save=False)
    return dirs


def folder_settings(ctx, folder, has_claude=None):
    """[(where it comes from: "local" or "project", its value)] of the
    plansDirectory a project folder's own settings set, the one Claude takes
    first: its settings.local.json (in a git repository's main folder: Claude
    reads it there), its settings.json. has_claude False: the folder has no
    .claude (its own files aren't looked for)."""
    dirs = plan_dirs_of(ctx)
    if has_claude is None:
        has_claude = os.path.isdir(os.path.join(folder, ".claude"))
    root = canonical_git_root(folder)
    base = root if root and root != os.path.normpath(str(ctx.home)) else folder
    out = []
    if has_claude or base != folder:
        there, value = dirs.setting(os.path.join(base, LOCAL_SETTINGS))
        if there:
            out.append(("local", value))
    if has_claude:
        there, value = dirs.setting(os.path.join(folder, PROJECT_SETTINGS))
        if there:
            out.append(("project", value))
    return out


def project_settings(ctx, folder, profile):
    """(where it comes from: "local", "project", "user" or "", its value) of
    plansDirectory for the account's chats in the project folder, as Claude
    reads it: the project's settings.local.json, else its settings.json,
    else the account's own."""
    own = folder_settings(ctx, folder)
    if own:
        return own[0]
    there, value = plan_dirs_of(ctx).user_setting(profile)
    return ("user", value) if there else ("", None)


def own_settings(project, home, doing="change a rule"):
    """project's settings.local.json by its real path, for what writes it; ValueError saying why not: a link leads to it
    (a repository can ship one, to an account's settings.json, say) that doesn't count (real_way)."""
    project = os.path.normpath(str(project))
    path = os.path.join(project, LOCAL_SETTINGS)
    try:
        return real_way(path, project, home)
    except NotFollowed as exc:
        raise ValueError("%s: Talpy Den doesn't %s through a link. Open the file it leads to and change it there%s" % (exc.strerror, doing, exc.there))
    except OSError as exc:
        raise ValueError("%s: %s" % (short_folder(path, home), exc.strerror or exc))


def local_settings_file(ctx, folder):
    """The project's .claude/settings.local.json that Claude reads (in a git
    repository: the one in its main folder)."""
    root = canonical_git_root(folder)
    return os.path.join(root if root and root != os.path.normpath(str(ctx.home)) else folder, LOCAL_SETTINGS)


def project_plan_dirs(ctx, folder, keys=None):
    """[plans folder] of a project: where its plansDirectory puts the plans
    of the chats there of each account (of the profile keys; None: all),
    and its .claude/plans (not the home folder's: there it's ~/.claude's
    own). A project without a .claude costs a stat, or two in a git
    repository's subfolder."""
    dirs, now = plan_dirs_of(ctx), time.time()
    try:
        os.stat(os.path.join(folder, ".claude"))
        has_claude = True
    except OSError:
        has_claude = False
    own = folder_settings(ctx, folder, has_claude)
    values = [own[0][1]] if own else [v for there, v in (dirs.user_setting(p) for p in ctx.profiles
                                                          if keys is None or p.key in keys) if there]
    out = []
    for value in values:
        d = dirs.plans_dir(folder, value, now)
        if d and d not in out:
            out.append(d)
    if has_claude and os.path.normpath(folder) != os.path.normpath(str(ctx.home)):
        d = os.path.join(folder, PROJECT_PLANS_DIR)
        if d not in out:
            out.append(d)
    return out


def start_folders(ctx):
    """{folder: (when its newest chat changed, that chat's profile, the
    profile keys of its chats)} of the folders chats started in, but
    Claude's own and Talpy Den's (once per check)."""
    found = getattr(ctx, "start_folders", None)
    if found is not None:
        return found
    dirs, newest = plan_dirs_of(ctx), {}
    for t, p, f, _st, _sid, folder in transcript_rows(ctx):  # (newest first)
        key = (p.key, folder)
        if key not in newest:
            newest[key] = (t, p, f, folder[folder.rfind("/") + 1:])
    skip = not_projects(ctx)
    found = {}
    for (key, _d), (t, p, f, name) in newest.items():
        folder = dirs.start_folder(f"{key}/{name}", f)
        if not folder or any(inside(folder, s) for s in skip):
            continue
        if folder not in found:
            found[folder] = (t, p, {p.key})
        else:
            keys = found[folder][2] | {p.key}
            found[folder] = (t, p, keys) if t > found[folder][0] else found[folder][:2] + (keys,)
    ctx.start_folders = found
    return found


def not_projects(ctx):
    """Folders a chat runs in that aren't projects: Claude's own and Talpy Den's."""
    skip = list(getattr(ctx, "own_folders", None) or own_folders(ctx.profiles))
    if getattr(ctx, "usage_check", None):
        skip.append(ctx.usage_check)
    return skip


def plan_folders(ctx):
    """start_folders, and the folders Claude ran in that no chat here
    started in any more: Claude deletes a chat after cleanupPeriodDays (30
    by default) but keeps the folder in its list of projects (.claude.json's
    "projects": Profile.project_folders), so a project's plans folder is
    still read once its chats are gone. {folder: (when its newest chat
    changed (0: there's none), a profile that ran there, the profile keys
    that did)}, once per check; nothing more is read than the profiles'
    .claude.json, which every check reads anyway."""
    found = getattr(ctx, "plan_folders_found", None)
    if found is not None:
        return found
    found = dict(start_folders(ctx))
    known, more = {os.path.normpath(f) for f in found}, {}
    for p in ctx.profiles:
        for folder in getattr(p, "project_folders", ()):
            folder = os.path.normpath(folder)
            if folder in more:
                more[folder][2].add(p.key)
            elif folder not in known:
                more[folder] = (0, p, {p.key})
    if more:
        skip = not_projects(ctx)
        found.update((f, v) for f, v in more.items() if not any(inside(f, s) for s in skip))
    ctx.plan_folders_found = found
    return found


def project_plan_files(ctx):
    """[(mtime, project folder, path, stat)] of the plans in the projects'
    plan folders (project_plan_dirs of plan_folders), newest first, each
    file once; never an account's own plans/, a folder that leads out of
    its project through a link, nor a plan that is a link (a repo can ship
    them: to ~/.claude, a private key) (once per check)."""
    found = getattr(ctx, "project_plan_files", None)
    if found is not None:
        return found
    found, dirs_seen, seen, accounts = [], set(), set(), set()
    for p in ctx.profiles:
        try:
            st = os.stat(str(p.real / "plans"))
            accounts.add((st.st_dev, st.st_ino))
        except OSError:
            pass
    dirs, now = plan_dirs_of(ctx), time.time()
    noted = {}  # (a project a plan was noted for or moved to lately: looked at again)
    for e in list(plan_projects_of(ctx).plans.values()) + list(plan_projects_of(ctx).new.values()):
        if isinstance(e.get("at"), (int, float)) and e["at"] / 1000 > noted.get(e.get("project"), 0):
            noted[e.get("project")] = e["at"] / 1000
    for folder, (t, _p, keys) in sorted(plan_folders(ctx).items()):  # (a project before the ones inside it)
        again = t >= now - PROJECT_ACTIVE_S or noted.get(folder, 0) >= now - PROJECT_RECHECK_S
        for d in dirs.project_dirs(folder, now, again, lambda: project_plan_dirs(ctx, folder, keys)):
            if d in dirs_seen:
                continue
            dirs_seen.add(d)
            try:
                st = stat_inside(os.path.normpath(d), os.path.normpath(folder))  # (not one that leads out through a link)
                if not st or (st.st_dev, st.st_ino) in accounts:
                    continue
                entries = list(os.scandir(d))
            except OSError:
                continue
            for e in entries:
                if not e.name.endswith(".md") or not PLAN_SLUG.match(e.name[:-3]):
                    continue
                try:
                    if e.is_symlink():
                        continue
                    st = e.stat()
                except OSError:
                    continue
                if not stat_is_file(st) or (st.st_dev, st.st_ino) in seen:
                    continue
                seen.add((st.st_dev, st.st_ino))
                found.append((st.st_mtime, folder, Path(e.path), st))
    found.sort(key=lambda c: -c[0])
    ctx.project_plan_files = found
    return found


def stat_is_file(st):
    return st.st_mode & 0o170000 == 0o100000  # (stat.S_ISREG)


def project_plan_of(ctx, slug, folder=None):
    """(path, project folder) of the newest plan called slug in a project's
    plans folder (in folder's, if one is there), or (None, None)."""
    if folder is None:  # (the newest of each name, once per check)
        newest = getattr(ctx, "project_plan_newest", None)
        if newest is None:
            newest = {}
            for _t, d, f, _st in project_plan_files(ctx):
                newest.setdefault(f.stem, (f, d))
            ctx.project_plan_newest = newest
        return newest.get(slug, (None, None))
    hits = [(f, d) for _t, d, f, _st in project_plan_files(ctx) if f.stem == slug]
    return next(((f, d) for f, d in hits if d == folder), hits[0] if hits else (None, None))


def project_plan_owner(ctx, slug, folder):
    """The profile key a project's plan is listed under: of the chat that
    made it (as noted), else of the newest chat in the project, else of an
    account that ran there (plan_folders)."""
    keys = {p.key for p in ctx.profiles}
    noted = plan_projects_of(ctx).get(slug)
    if noted and noted.get("profile") in keys:
        return noted["profile"]
    _t, p, _keys = plan_folders(ctx).get(folder, (0, None, ()))
    return p.key if p is not None else ctx.profiles[0].key


class PlanProjects:
    """The folder of the chat that made each plan, noted when they're
    matched (plan-projects.json, changed under a lock: every copy of Talpy
    Den writes it), so a plan keeps its project once its chat is deleted:
    {slug: {"cwd": the chat's folder, "project": the folder it started in,
    "chat": its id, "profile": its profile key, "at": when}}."""

    FILE = "plan-projects.json"

    def __init__(self, cache_root, save=True):
        self.root, self.saving = cache_root, save
        self.plans = load_plan_projects(cache_root)
        self.new = {}

    def get(self, slug):
        return self.new.get(slug) or self.plans.get(slug)

    def note(self, slug, cwd, project, chat, profile):
        if not cwd:
            return
        entry = {"cwd": cwd, "project": project or cwd, "chat": chat or "", "profile": profile or ""}
        old = self.get(slug)
        if old is None or any(old.get(k) != v for k, v in entry.items()):
            self.new[slug] = dict(entry, at=int(time.time() * 1000))

    def save(self):
        if self.new and self.saving:
            try:
                change_plan_projects(self.root, put=self.new)
            except OSError:
                pass
        self.plans.update(self.new)
        self.new = {}


def plan_projects_of(ctx):
    found = getattr(ctx, "plan_projects", None)
    if found is None:
        found = ctx.plan_projects = PlanProjects(cache_dir(ctx.home), save=False)
    return found


def load_plan_projects(cache_root):
    data = own_json(cache_root / PlanProjects.FILE)
    plans = data.get("plans") if isinstance(data, dict) else None
    if not isinstance(plans, dict):
        return {}
    return {s: e for s, e in plans.items() if isinstance(s, str) and PLAN_SLUG.match(s) and isinstance(e, dict)
            and isinstance(e.get("cwd"), str) and e["cwd"].startswith("/")}


def change_plan_projects(cache_root, put=None, forget=(), rename=None):
    """Note plans' projects (put: {slug: entry}), forget some, or carry one
    over to another name (rename: (old, new)), under a lock."""
    private_dir(cache_root)
    with own_lock(cache_root, "plan-projects"):
        plans = load_plan_projects(cache_root)
        before = dict(plans)
        plans.update(put or {})
        for slug in forget:
            plans.pop(slug, None)
        if rename and rename[0] in plans:
            plans[rename[1]] = plans.pop(rename[0])
        if plans != before:
            write_json_atomic(cache_root / PlanProjects.FILE, {"plans": plans}, private=True)


def link_project_plans(ctx, wanted=None):
    """Match the projects' plans (of the slugs wanted; None: all) that have
    no noted project to the chats that made them, once per check: then each
    is listed under its chat's account (project_plan_owner)."""
    done = getattr(ctx, "project_plans_linked", None)
    if done is None:
        done = ctx.project_plans_linked = set()
    noted = plan_projects_of(ctx)
    todo = [{"slug": f.stem, "updatedAt": int(t * 1000), "chatId": None, "path": str(f)}
            for t, _d, f, _st in project_plan_files(ctx)
            if f.stem not in done and (wanted is None or f.stem in wanted) and noted.get(f.stem) is None]
    done.update(pl["slug"] for pl in todo)
    if todo:
        find_plan_chats(todo, ctx)


def find_project_plan(profiles, slug, home, cache_root=None, every=False):
    """(path, project folder) of a plan in a project's plans folder, for an
    action (the caches only read), or (None, None); every: [(path, project
    folder)] of each file of that name in one, newest first."""
    if not (isinstance(slug, str) and PLAN_SLUG.match(slug)) or home is None:
        return [] if every else (None, None)
    root = cache_dir(home) if cache_root is None else cache_root
    ctx = Context(home=home, profiles=profiles, plan_dirs=PlanDirs(root / "plan-dirs.json", save=False),
                  plan_projects=PlanProjects(root, save=False))
    if every:
        return [(f, d) for _t, d, f, _st in project_plan_files(ctx) if f.stem == slug]
    return project_plan_of(ctx, slug)


# ---------------------------------------------------------------- memories
#
# Claude keeps what it learns about you and your projects as memories: one
# Markdown file each, in <cfg>/projects/<folder>/memory/ (MEMORY.md is their
# index), with a name, a description and a type (user, feedback, project,
# reference) at the top. Each account lists its memories, newest first,
# after its own CLAUDE.md: your instructions for every chat on it (type
# "account"; often one file linked into each account's folder).

MEMORIES_LISTED = 30
MEMORY_HEAD_BYTES = 2048
MEMORY_FIELD = re.compile(r"^\s*(name|description|type):\s*(.*?)\s*$")


def memory_head(path):
    """{"name", "description", "type"} from the top of a memory file."""
    try:
        with open(path, "rb") as f:
            head = f.read(MEMORY_HEAD_BYTES).decode("utf-8", "replace")
    except OSError:
        return {}
    lines = head.splitlines()
    if not lines or lines[0].strip() != "---":
        return {}
    out = {}
    for line in lines[1:]:
        if line.strip() == "---":
            break
        m = MEMORY_FIELD.match(line)
        if m and m.group(1) not in out:
            value = m.group(2)
            if len(value) >= 2 and value[0] == value[-1] and value[0] in "\"'":
                value = value[1:-1].replace('\\"', '"').replace("\\\\", "\\")
            out[m.group(1)] = value
    return out


def project_folder_of(project):
    """The folder a projects/<key> folder is for: Claude names it after the
    folder, every character but letters and digits made a "-", so it's
    found step by step on disk (the longest name that fits first); "" when
    it isn't there any more."""
    rest, path = project.name[1:] if project.name.startswith("-") else project.name, "/"
    while rest:
        try:
            names = sorted(os.listdir(path), key=len, reverse=True)
        except OSError:
            return ""
        step = next((n for n in names if (rest == mangle(n) or rest.startswith(mangle(n) + "-"))
                     and os.path.isdir(os.path.join(path, n))), None)
        if step is None:
            return ""
        path, rest = os.path.join(path, step), rest[len(mangle(step)) + 1:]
    return path


def mangle(name):
    """The name Claude files a folder's chats under: a "-" for all but letters
    and digits, two for one past U+FFFF (an emoji), two units in JavaScript."""
    return re.sub(r"[^A-Za-z0-9]", lambda m: "--" if m.group() > "\uffff" else "-", name)


MEMORY_CWD_BYTES = 65536  # read of a transcript's first lines for the folder its chat ran in
MEMORY_CWD_FILES = 3


def memory_folder(project):
    """(folder, gone) of the memories in a projects/<key> folder: the folder
    it's for on disk (project_folder_of), else, when that was renamed, moved
    or deleted (gone), the one a chat filed there ran in, as the first lines
    of its transcript name it, else the key read back ("-" as "/")."""
    folder = project_folder_of(project)
    if folder:
        return folder, False
    try:
        transcripts = sorted(f for f in project.glob("*.jsonl") if not side_copy(f.name))[:MEMORY_CWD_FILES]
    except OSError:
        transcripts = []
    for path in transcripts:
        try:
            with open(path, "rb") as f:
                read = 0
                while read < MEMORY_CWD_BYTES:
                    line = f.readline(MEMORY_CWD_BYTES - read)
                    if not line:
                        break
                    read += len(line)
                    if b'"cwd"' not in line:
                        continue
                    try:
                        e = json.loads(line)
                    except (ValueError, RecursionError):
                        continue
                    cwd = e.get("cwd") if isinstance(e, dict) else None
                    if isinstance(cwd, str) and cwd.startswith("/") and mangle(cwd) == project.name:
                        return cwd, True
        except OSError:
            continue
    return "/" + (project.name[1:] if project.name.startswith("-") else project.name).replace("-", "/"), True


def memory_key(profile, path):
    """The key a memory file is listed by: <profile>/<project>/<name>/memory."""
    return f"{profile.key}/{path.parent.parent.name}/{path.stem}/memory"


def memory_via_link(path):
    """Whether a projects/<folder>/memory/<name>.md is reached through a link
    (the file, its memory/ or its projects/<folder>)."""
    try:
        return any(x.is_symlink() for x in (path, path.parent, path.parent.parent))
    except OSError:
        return False


def account_memories(group, ctx, limit=MEMORIES_LISTED, hidden=frozenset(), left_out=None):
    """The memories of an account's profiles, newest first: [{"key", "name",
    "description", "type", "path", "folder", "folderShort", "folderGone"
    (that folder isn't there any more: memory_folder), "profileDir",
    "profile", "updatedAt"}]. The ones you hid (keys in hidden) are left
    out, their keys added to the set left_out."""
    by_key = {p.key: p for p in ctx.profiles}
    ways = {}   # {(device, inode): [(mtime, profile, path)]}: each file, the ways it's reached
    for key in group["profileKeys"]:
        p = by_key.get(key)
        try:
            files = list(p.path.glob("projects/*/memory/*.md")) if p is not None else []
        except OSError:
            continue
        for f in files:
            try:
                st = f.stat()
            except OSError:
                continue
            if f.name != "MEMORY.md" and f.is_file():
                ways.setdefault((st.st_dev, st.st_ino), []).append((st.st_mtime, p, f))
    folders = {}

    def folder_of(project):
        if project not in folders:
            folders[project] = memory_folder(project)
        return folders[project]

    # A file reached more than one way (one projects/<folder>'s memory/ linked
    # to another's, either way round: kept for the chats of a folder that was
    # renamed, or shared by two) is listed once: by a folder that's still there,
    # else by the way that isn't through a link
    found = [min(c, key=lambda w: (folder_of(w[2].parent.parent)[1], memory_via_link(w[2]))) if len(c) > 1 else c[0]
             for c in ways.values()]
    found.sort(key=lambda c: -c[0])
    out = account_instructions(group, ctx)
    if hidden:
        hid = {m["key"] for m in out if m["key"] in hidden} | {memory_key(p, f) for _, p, f in found
                                                                  if memory_key(p, f) in hidden}
        if left_out is not None:
            left_out.update(hid)
        out = [m for m in out if m["key"] not in hid]
        found = [c for c in found if memory_key(c[1], c[2]) not in hid]
    for t, p, f in found[:limit]:
        head = memory_head(f)
        folder, gone = folder_of(f.parent.parent)
        out.append({
            "key": memory_key(p, f),
            "name": clean_text(head.get("name") or f.stem, 120),
            "description": clean_text(head.get("description"), 300),
            "type": head.get("type") if head.get("type") in ("user", "feedback", "project", "reference") else "",
            "path": str(f),
            "folder": folder,
            "folderShort": short_path(folder, ctx.home) if folder else "",
            "folderGone": gone,
            "profileDir": p.key,
            "profile": p.label,
            "updatedAt": int(t * 1000),
        })
    return out


def account_instructions(group, ctx):
    """The account's CLAUDE.md (each of its profiles', once), as memories."""
    by_key = {p.key: p for p in ctx.profiles}
    out, seen = [], set()
    for key in group["profileKeys"]:
        p = by_key.get(key)
        f = p.path / "CLAUDE.md" if p is not None else None
        try:
            st = f.stat() if f is not None else None
        except OSError:
            st = None
        if st is None or not f.is_file() or (st.st_dev, st.st_ino) in seen:
            continue
        seen.add((st.st_dev, st.st_ino))
        # (linked to a file outside the account's folder, or into another's: shared)
        shared = f.is_symlink() or st.st_nlink > 1
        out.append({
            "key": f"{p.key}/CLAUDE.md/memory", "name": "CLAUDE.md",
            "description": "Your instructions for every chat on this account" + (" (shared with other accounts)" if shared else ""),
            "type": "account", "path": str(f), "folder": "", "folderShort": "", "folderGone": False, "profileDir": p.key,
            "profile": p.label, "updatedAt": int(st.st_mtime * 1000), "file": f"{st.st_dev}:{st.st_ino}",
        })
    return out


# The file of your instructions each other coding agent reads in every chat, as
# its maker's docs name it: agent (its id in the ACP registry) -> the variable
# that moves its folder, that folder, and the names it looks for there, the
# first it finds; a new one gets the last. (OpenCode runs the model servers'
# chats too. An agent whose docs name none isn't here)
AGENT_INSTRUCTIONS = {
    "gemini": ("GEMINI_CLI_HOME", "", (".gemini/GEMINI.md",)),
    "codex-acp": ("CODEX_HOME", ".codex", ("AGENTS.override.md", "AGENTS.md")),
    "opencode": ("XDG_CONFIG_HOME", ".config", ("opencode/AGENTS.md",)),
    "goose": ("XDG_CONFIG_HOME", ".config", ("goose/AGENTS.md", "goose/.goosehints")),
    "github-copilot-cli": ("COPILOT_HOME", ".copilot", ("copilot-instructions.md",)),
    "qwen-code": ("QWEN_HOME", ".qwen", ("QWEN.md",)),
    "mistral-vibe": ("VIBE_HOME", ".vibe", ("AGENTS.md",)),
    "kimi-code": ("KIMI_CODE_HOME", ".kimi-code", ("AGENTS.md",)),
    "pi-acp": ("PI_CODING_AGENT_DIR", ".pi/agent", ("AGENTS.override.md", "AGENTS.md")),
}


def agent_files(groups, ctx, env=None):
    """The other agents' instructions on this machine (AGENT_INSTRUCTIONS), and
    the CLAUDE.md an account doesn't have: where each is, when it changed and
    which file it is on the disk (account_instructions), or, with none yet,
    where a new one goes. For the app and VS Code, which list them with the
    agents they show."""
    if env is None:
        env = os.environ if ctx.home == Path.home() else {}

    def one(agent, paths, **more):
        for f in paths:
            try:
                st = f.stat()
            except OSError:
                continue
            if f.is_file():
                return {"agent": agent, "name": f.name, "path": str(f), "updatedAt": int(st.st_mtime * 1000),
                        "file": f"{st.st_dev}:{st.st_ino}", **more}
        return {"agent": agent, "name": paths[-1].name, "path": str(paths[-1]), "updatedAt": None, **more}

    out = []
    for agent, (var, folder, names) in AGENT_INSTRUCTIONS.items():
        moved = env.get(var)
        base = Path(moved) if moved and os.path.isabs(moved) else ctx.home / folder
        out.append(one(agent, [base / n for n in names]))
        # (with none of its own, OpenCode reads Claude's)
        if agent == "opencode" and out[-1]["updatedAt"] is None and (ctx.home / ".claude/CLAUDE.md").is_file():
            out[-1]["instead"] = "~/.claude/CLAUDE.md"
    by_key = {p.key: p for p in ctx.profiles}
    for g in groups:
        main = by_key.get(g.get("chatProfile"))
        if main is not None and not g.get("instructions"):
            out.append(one("claude-code", [main.path / "CLAUDE.md"], profileDir=main.key))
    return out


def memory_file(profiles, path):
    """path, when it's a memory file of one of the profiles (projects/*/memory/*.md,
    or its CLAUDE.md), else None."""
    try:
        real = Path(path).resolve()
    except (OSError, RuntimeError):
        return None
    if real.suffix != ".md" or not real.is_file():
        return None
    for p in profiles:
        projects = p.real / "projects"
        try:
            projects = projects.resolve()  # (it may be a link to a folder elsewhere, e.g. on another disk)
        except (OSError, RuntimeError):
            pass
        if real.parent.name == "memory" and real.parent.parent.parent == projects:
            return real
        if Path(path) in (p.path / "CLAUDE.md", p.real / "CLAUDE.md"):
            return Path(path)  # (by its own name: it may be a link to a shared file)
    return None


# ---------------------------------------------------------------- feedback on a plan
#
# You change a plan (its file) or comment on its lines (VS Code), then send
# that to the chat that made it, which revises the plan in plan mode. What
# you changed is told apart from what Claude wrote by Claude's own version
# of the plan, rebuilt from the chat's transcript (claude_plan): what it
# last wrote to the file (Write), with its edits since (Edit, MultiEdit),
# or the plan it presented (ExitPlanMode's "plan"), counting only the tool
# calls that went through.

PLAN_FEEDBACK_MAX = 90_000  # characters of a message
# ...and bytes of it once shell-quoted: the command that reopens its chat has
# it in one argument, of 128 KB at most (a character can take 3 bytes or 4)
PLAN_FEEDBACK_BYTES = 120_000
PLAN_TOOLS = ("Write", "Edit", "MultiEdit", "ExitPlanMode")


def claude_plan(transcript, slug):
    """The plan <slug>.md as Claude last wrote it, from its transcript; None
    when that can't be told (no full version, or an edit that doesn't fit)."""
    text, pending = None, {}
    name_end = f"/{slug}.md"  # (in <cfg>/plans, or a project's plansDirectory)
    try:
        with open(transcript, encoding="utf-8", errors="replace") as f:
            for line in f:
                if name_end not in line and not any(i in line for i in pending):
                    continue
                try:
                    e = json.loads(line)
                except (ValueError, RecursionError):
                    continue
                content = (e.get("message") or {}).get("content") if isinstance(e.get("message"), dict) else None
                for c in content if isinstance(content, list) else []:
                    if not isinstance(c, dict):
                        continue
                    if c.get("type") == "tool_use" and c.get("name") in PLAN_TOOLS and isinstance(c.get("input"), dict):
                        inp = c["input"]
                        where = inp.get("planFilePath") if c["name"] == "ExitPlanMode" else inp.get("file_path")
                        if isinstance(where, str) and where.endswith(name_end) and isinstance(c.get("id"), str):
                            pending[c["id"]] = (c["name"], inp)
                    elif c.get("type") == "tool_result" and c.get("tool_use_id") in pending:
                        name, inp = pending.pop(c["tool_use_id"])
                        if c.get("is_error") and name != "ExitPlanMode":
                            continue  # (refused: the file didn't change; a plan you didn't approve still is the file)
                        text = apply_plan_tool(text, name, inp)
    except OSError:
        return None
    return text


def plan_chat(profiles, slug, limit=2000):
    """(profile, transcript) of the chat that made a plan: the newest chat
    with its slug at its end (entries carry it), else (None, None)."""
    found = []
    for p in profiles:
        try:
            files = [f for f in p.path.glob("projects/*/*.jsonl") if not side_copy(f.name)]
        except OSError:
            continue
        for f in files:
            if not valid_id(f.stem):
                continue
            try:
                found.append((f.stat().st_mtime, p, f))
            except OSError:
                pass
    found.sort(key=lambda c: -c[0])
    needle = re.compile(rb'"slug":\s*"' + re.escape(slug.encode()) + rb'"')
    for _, p, f in found[:limit]:
        try:
            with open(f, "rb") as fh:
                fh.seek(max(0, fh.seek(0, 2) - 65536))
                if needle.search(fh.read()):
                    return p, f
        except OSError:
            continue
    return None, None


def apply_plan_tool(text, name, inp):
    """The plan after one of Claude's tool calls on it (None: lost track)."""
    if name == "ExitPlanMode":
        return inp["plan"] if isinstance(inp.get("plan"), str) and inp["plan"].strip() else text
    if name == "Write":
        return inp["content"] if isinstance(inp.get("content"), str) else None
    edits = inp.get("edits") if name == "MultiEdit" else [inp]
    for ed in edits if isinstance(edits, list) else [None]:
        old, new = (ed or {}).get("old_string"), (ed or {}).get("new_string")
        if text is None or not isinstance(old, str) or not isinstance(new, str) or old not in text:
            return None
        if new == "" and not old.endswith("\n") and old + "\n" in text:
            old += "\n"  # (as Claude's Edit does: what it takes out goes with the end of its line)
        text = text.replace(old, new) if ed.get("replace_all") else text.replace(old, new, 1)
    return text


def plan_feedback(plan, original, comments=(), home=None):
    """The message that gives Claude your feedback on a plan (a path): what
    you changed in it (a diff from original, Claude's version; None when that
    isn't known) and your comments [{"from", "to", "quote", "text"}] on its
    lines; "" when there's nothing to say."""
    import difflib

    def size(text):
        return len(shlex.quote(text).encode("utf-8", "replace"))

    with open(plan, encoding="utf-8", errors="replace") as f:
        current = f.read()
    where = short_folder(str(plan), home)
    parts = []
    if original is not None and original != current:
        diff = "".join(difflib.unified_diff(original.splitlines(True), current.splitlines(True),
                                            "the plan as you wrote it", "the plan as I changed it", n=2))
        if len(diff) > PLAN_FEEDBACK_MAX // 2 or size(diff) > PLAN_FEEDBACK_BYTES // 2:
            diff = diff[:PLAN_FEEDBACK_MAX // 2]
            while size(diff) > PLAN_FEEDBACK_BYTES // 2:
                diff = diff[:len(diff) * 9 // 10]
            diff += "\n… (more changes: read the file)\n"
        parts.append(f"I changed the plan file. My changes:\n\n```diff\n{diff.rstrip()}\n```")
    elif original is None:
        parts.append(f"I changed the plan file: read {where} again for my changes.")
    for i, c in enumerate(c for c in comments if isinstance(c, dict) and str(c.get("text") or "").strip()):
        first, last = c.get("from"), c.get("to")
        lines = (f"line {first}" if first == last else f"lines {first}–{last}") if isinstance(first, int) else "the plan"
        quote = "\n".join("> " + l for l in str(c.get("quote") or "").strip("\n").splitlines()[:12])
        parts.append(f"Comment {i + 1}, on {lines}:\n" + (quote + "\n" if quote else "") + str(c["text"]).strip())
    if not parts:
        return ""
    head = (f"Here is my feedback on your plan ({where}). Revise the plan with it, and stay in plan mode: "
            "show me the revised plan before you change anything else.")
    message = (head + "\n\n" + "\n\n".join(parts))[:PLAN_FEEDBACK_MAX]
    while size(message) > PLAN_FEEDBACK_BYTES:
        message = message[:len(message) * 9 // 10]
    return message


# ---------------------------------------------------------------- finding a chat
#
# Every chat whose name, folder or one of your prompts (history.jsonl) has
# all the words you look for, newest first. Transcripts are only read for
# their names (kept in links.json), so this is quick after the first time.

FIND_LIMIT = 30
HISTORY_ALL_BYTES = 16 << 20
SNIPPET_CHARS = 140


def history_all(profile):
    """The entries of a profile's prompt history (its last 16 MB)."""
    path = profile.path / "history.jsonl"
    try:
        size = path.stat().st_size
        with open(path, "rb") as f:
            f.seek(max(0, size - HISTORY_ALL_BYTES))
            lines = f.read().splitlines()
    except OSError:
        return []
    if size > HISTORY_ALL_BYTES:
        lines = lines[1:]
    entries = []
    for line in lines:
        try:
            e = json.loads(line)
        except (ValueError, RecursionError):
            continue
        if isinstance(e, dict):
            entries.append(e)
    return entries


def snippet(text, words):
    """The part of text around the first of words it has, on one line."""
    flat = " ".join(text.split())
    low = flat.casefold()
    at = min((i for i in (low.find(w) for w in words) if i >= 0), default=0)
    start = max(0, at - SNIPPET_CHARS // 3)
    part = flat[start:start + SNIPPET_CHARS]
    return ("…" if start > 0 else "") + part + ("…" if start + SNIPPET_CHARS < len(flat) else "")


class FindContext:
    """What both of Find a Chat's searches read (find_chats, find_replies): the profiles, the check's Context (its
    transcripts and links.json), your prompts by chat (history_all) and when each chat was used last on each account,
    and each account's id and name."""

    def __init__(self, home, cache_root, extra_dirs):
        self.home = home
        self.profiles = profiles = discover_profiles(home, extra_dirs)
        self.ctx = Context(home=home, profiles=profiles, links=LinkCache(cache_root / "links.json"), now_ms=int(time.time() * 1000),
                           plan_dirs=PlanDirs(cache_root / "plan-dirs.json"), plan_projects=PlanProjects(cache_root, save=False),
                           moved_accounts=load_moved_accounts(cache_root))
        self.prompts, self.used = {}, {}
        for p in profiles:
            for e in history_all(p):
                sid, text = e.get("sessionId"), e.get("display")
                if valid_id(sid) and isinstance(text, str) and text.strip():
                    self.prompts.setdefault(sid, []).append(text)
                    self.used[(p.real, sid)] = max(self.used.get((p.real, sid), 0), number(e.get("timestamp")) or 0)
        self.accounts = {}
        for gid, members in group_profiles(profiles):
            named = next((p for p in members if not p.is_default), members[0])
            plan = next((p.plan for p in members if p.plan), None)
            for p in members:
                self.accounts[p.key] = (short_id(gid), f"{named.label} · {plan}" if plan else named.label)

    def chats(self):
        """(mtime, profile, path, stat, id, name, cwd, your prompts) of each chat with messages, newest first, each
        transcript once (a shared chat's links once)."""
        seen = set()
        for t, p, f, st in all_transcripts(self.ctx):
            inode = (st.st_dev, st.st_ino)
            if inode in seen:
                continue
            seen.add(inode)
            name, cwd, messages = self.ctx.links.chat_info(f, st)
            if messages:
                yield t, p, f, st, f.stem, name, cwd, self.prompts.get(f.stem, [])

    def row(self, t, p, st, sid, name, cwd, match):
        """A chat found, under the account it was used on last when it's shared."""
        home_p = p
        if st.st_nlink > 1:  # a shared chat: under the account it was used on last
            holders = [q for q in self.profiles if same_file(transcript_path(q, sid), st)]
            home_p = max(holders or [p], key=lambda q: self.used.get((q.real, sid), 0))
            noted = moved_account(sid, {q: self.used.get((q.real, sid), 0) for q in holders}, self.ctx)
            home_p = noted[0] if noted and noted[0] in holders else home_p
        gid, account = self.accounts.get(home_p.key, ("", home_p.label))
        return {
            "key": f"{home_p.key}/{sid}/found",
            "sessionId": sid,
            "name": name or sid[:8],
            "cwd": cwd,
            "cwdShort": short_path(cwd, self.home),
            "lastActive": int(t * 1000),
            "profile": home_p.label,
            "profileDir": home_p.key,
            "groupId": gid,
            "account": account,
            "shared": st.st_nlink > 1,
            "match": match,
        }


def find_chats(home, cache_root, extra_dirs, query, limit=FIND_LIMIT):
    """{"ok", "results": [...], "more", "projects", "plans", "memories"}: the
    chats with every word of query in their name, folder or one of your
    prompts, newest first; and the project folders, plans and memories with
    them (find_more)."""
    words = [w.casefold() for w in query.split()]
    if not words:
        return {"ok": True, "results": [], "more": False}
    fc = FindContext(home, cache_root, extra_dirs)
    ctx = fc.ctx
    results, firsts, more = [], set(), False
    for t, p, f, st, sid, name, cwd, said in fc.chats():
        if not all(w in "\n".join([name, cwd, *said]).casefold() for w in words):
            continue
        # of a chat and its copies (Claude's forks start with its entries), the newest
        first = begins_with_entry(ctx, f)
        if first and first in firsts:
            continue
        firsts.add(first)
        if len(results) >= limit:
            more = True
            break
        hit = next((s for s in reversed(said) if all(w in s.casefold() for w in words)), None) \
            or next((s for s in reversed(said) if any(w in s.casefold() for w in words)), None)
        results.append(fc.row(t, p, st, sid, name, cwd, snippet(hit, words) if hit and hit.strip() != name.strip() else ""))
    # (generatedAt: an SSH host's times go on the asking computer's clock)
    found = {"ok": True, "results": results, "more": more, "generatedAt": int(time.time() * 1000),
             **find_more(ctx, words, fc.accounts)}
    ctx.links.save()
    ctx.plan_dirs.save()
    return found


# Find a Chat's second search: Claude's replies. Each transcript's reply text is kept in the cache folder's find-replies/
# (ReplyTexts), so only the first search reads the transcripts, and later ones only what was appended since.
REPLIES_SEP = "\x1e"  # after each reply in a chat's reply text
REPLY_KEY_SEP = "\x1f"  # between a reply's key and its text
REPLY_FILES, REPLY_PARTS = re.compile(r".+_\d+\.txt"), re.compile(r"\..+\.(part|tmp)")  # (ReplyTexts' files, and those on their way)
REPLY_HEAD = 21  # a reply text file's first line: how much of its transcript it has read (b"%020d\n")
# (a search of Claude's replies answers with what it read by then, "partial": the core waits 180 s for this computer's,
# 170 s for an SSH host's, and the next search goes on from where this one stopped)
FIND_REPLIES_BUDGET = 140


def reply_texts(lines):
    """(key, text) of each of Claude's replies in lines (whole lines of a transcript, as bytes): its assistant entries'
    text blocks (message_text), not what its tools did, nor Claude Code's own error entries (isApiErrorMessage: a usage
    limit, an overloaded API, which Talpy Chat shows as notes); its key Talpy Chat's for it (pane.py: its message's id,
    else its entry's uuid), to go to it, "" for one it couldn't go to (BOOKMARK_KEY's rule, which the core's checks)."""
    clean = str.maketrans(REPLIES_SEP + REPLY_KEY_SEP, "  ")
    texts = []
    for line in lines:
        if not ASSISTANT_LINE.search(line):
            continue
        try:
            e = json.loads(line)
        except (ValueError, RecursionError):
            continue
        if not isinstance(e, dict) or e.get("type") != "assistant" or e.get("isSidechain") or e.get("isApiErrorMessage"):
            continue
        msg = e.get("message")
        text = message_text(msg).strip()
        if text:
            mid = msg.get("id") if isinstance(msg, dict) else None
            key = mid if isinstance(mid, str) else e.get("uuid") if isinstance(e.get("uuid"), str) else ""
            texts.append((key if BOOKMARK_KEY.fullmatch(key) else "", text.translate(clean)))
    return texts


class ReplyTexts:
    """The text of Claude's replies in each transcript (reply_texts: each one's key, REPLY_KEY_SEP, its text,
    REPLIES_SEP), kept in folder/<chat id>_<inode>.txt (only your user can read them: the replies' text): its first line
    how much of the transcript it has read (REPLY_HEAD), then the text. Only what was appended since is read, a line at
    a time (whole lines: never a half-written last one); a transcript that got shorter (written anew) is read again from
    its start. A search that went through every transcript removes the text of those that are gone (prune): each one
    it saw is kept (keep), the chats the first search finds too, whose text it doesn't read."""

    def __init__(self, folder):
        self.folder = folder
        self.seen = set()

    def keep(self, path, st):
        name = f"{path.stem}_{st.st_ino}.txt"
        self.seen.add(name)
        return name

    def _kept(self, cache, st):
        """(how much of the transcript it has read, the text kept) of cache; (0, b"") for none, or for a transcript
        that got shorter since."""
        done, body = 0, b""
        data = read_plain(cache, 2 * st.st_size + 4096, link=False) or b""  # (a transcript's replies are no longer than it)
        head = data[:REPLY_HEAD]
        if len(head) == REPLY_HEAD and head.endswith(b"\n") and head[:-1].isdigit():
            done, body = int(head), data[REPLY_HEAD:]
        return (0, b"") if done > st.st_size else (done, body)

    def cached(self, path, st):
        """The text kept of the transcript, nothing read (a search out of time)."""
        return self._kept(self.folder / self.keep(path, st), st)[1].decode("utf-8", "replace")

    def text(self, path, st):
        cache = self.folder / self.keep(path, st)
        done, body = self._kept(cache, st)
        if done < st.st_size:
            at = done
            try:
                with open(path, "rb") as f:
                    f.seek(done)

                    def whole_lines():
                        nonlocal at
                        while at < st.st_size:
                            line = f.readline(st.st_size - at)
                            if not line.endswith(b"\n"):
                                return
                            at += len(line)
                            yield line

                    added = "".join(k + REPLY_KEY_SEP + t + REPLIES_SEP for k, t in reply_texts(whole_lines()))
            except OSError:
                added, at = "", done
            if at > done:
                data = added.encode("utf-8", "replace")
                fresh = not done
                body += data
                self._save(cache, at, body if fresh else data, fresh)
        return body.decode("utf-8", "replace")

    def _save(self, cache, done, text, fresh):
        head = b"%020d\n" % done
        try:
            own_dir(self.folder.parent, self.folder.name)
            if fresh or not cache.exists():
                write_atomic(cache, head + text, 0o600)
            else:  # (killed between the two writes: the text is read again next time, which only repeats it)
                # (never through a link another program put at its name, nor into a pipe)
                with open(os.open(str(cache), os.O_RDWR | os.O_NOFOLLOW | os.O_NONBLOCK | os.O_CLOEXEC), "r+b") as f:
                    end = f.seek(0, os.SEEK_END)
                    try:
                        f.write(text)
                        f.flush()
                    except OSError:  # (a disk that's full: no cut record left behind, the head as it was)
                        f.truncate(end)
                        raise
                    f.seek(0)
                    f.write(head)
        except OSError:
            pass

    def prune(self):
        """The text files of transcripts that are gone (not seen by a search that saw them all), and parts left by a
        search that was stopped mid-write, an hour old."""
        try:
            with own_folder(self.folder.parent, self.folder.name) as folder:
                let_go(folder, REPLY_PARTS, 3600)
                for name in os.listdir(folder):
                    if name not in self.seen and REPLY_FILES.fullmatch(name):
                        take_out(folder, name)
        except OSError:
            pass


def reader_gone(fd=1):
    """Whether what reads this process's answer has gone: the core stopped the search (you typed on, or closed Find a
    Chat), or, on an SSH host, its ssh ended (with no terminal there, nothing tells the host's python3 otherwise)."""
    try:
        p = select.poll()
        p.register(fd, select.POLLERR | select.POLLHUP)
        return any(ev & (select.POLLERR | select.POLLHUP | select.POLLNVAL) for _, ev in p.poll(0))
    except (OSError, ValueError, AttributeError):
        return False


@contextlib.contextmanager
def replies_lock(folder, deadline):
    """One search of Claude's replies at a time reads transcripts into folder (a new one waits for the one before, which
    stops as nobody reads its answer any more: reader_gone); yields whether it got the lock before deadline."""
    fd = None
    try:
        with own_folder(folder.parent, folder.name):
            fd = os.open(str(state_dir(folder.parent) / "find-replies.lock"), os.O_WRONLY | os.O_CREAT | os.O_CLOEXEC, 0o600)
    except OSError:
        yield True   # (no lock to be had: as before)
        return
    try:
        while True:
            try:
                fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
                got = True
                break
            except OSError:
                if time.monotonic() > deadline or reader_gone():
                    got = False
                    break
                time.sleep(0.05)
        yield got
    finally:
        os.close(fd)


def find_replies(home, cache_root, extra_dirs, query, limit=FIND_LIMIT, budget=FIND_REPLIES_BUDGET):
    """{"ok", "results": [...], "more", "partial"}: Find a Chat's second search, of Claude's replies: the chats the
    first (find_chats) doesn't find, nor a copy of one it finds (a chat Claude moved to the background goes on under a
    new id), whose words not in their name, folder or your prompts are all in one of Claude's replies (not spread over
    several: in long chats, most words are somewhere); those with the words as typed in one reply first, then the
    others, each newest first. Each one's match is from the newest reply that has them, around the words as typed
    where it has them so ("replyKey": that reply's key in Talpy Chat, to go to it); "inReplies" says where it was
    found. partial: not every transcript was read within budget seconds (a first search of a long history), or the one
    who asked has gone (reader_gone): the next search goes on from there."""
    words = [w.casefold() for w in query.split()]
    if not words:
        return {"ok": True, "results": [], "more": False}
    phrase = " ".join(words)
    deadline = time.monotonic() + budget
    fc = FindContext(home, cache_root, extra_dirs)
    ctx = fc.ctx
    folder = cache_root / "find-replies"   # (not replies/: the suggested replies keep theirs there, replies.py)
    texts = ReplyTexts(folder)
    found, firsts, direct, partial = [], set(), set(), False
    with replies_lock(folder, deadline) as locked:
        partial = not locked
        for t, p, f, st, sid, name, cwd, said in fc.chats():
            known = "\n".join([name, cwd, *said]).casefold()
            rest = [w for w in words if w not in known]
            if not rest:  # (the first search's, and its copies)
                texts.keep(f, st)
                direct.add(begins_with_entry(ctx, f))
                continue
            if not partial and time.monotonic() > deadline:
                partial = True   # (out of time: what's kept is still searched, no transcript read any more)
            if reader_gone():
                partial = True   # (nobody's waiting for the answer any more)
                break
            text = texts.cached(f, st) if partial else texts.text(f, st)
            low = text.casefold()
            if not all(w in low for w in rest):
                continue
            best = None
            for record in reversed(text.split(REPLIES_SEP)[:-1]):  # (the newest first)
                key, _, reply = record.rpartition(REPLY_KEY_SEP)
                flat = " ".join(reply.casefold().split())
                if all(w in flat for w in rest):
                    rank = 0 if phrase in flat else 1
                    if best is None or rank < best[0]:
                        best = (rank, reply, key)
                    if rank == 0:
                        break
            if best is None:
                continue
            # of a chat and its copies (Claude's forks start with its entries), the newest
            first = begins_with_entry(ctx, f)
            if first and first in firsts:
                continue
            firsts.add(first)
            key = best[2] if BOOKMARK_KEY.fullmatch(best[2]) else ""
            row = dict(fc.row(t, p, st, sid, name, cwd, snippet(best[1], [phrase] if best[0] == 0 else rest)), replyKey=key)
            found.append((best[0], -t, first, row))
        if not partial:
            texts.prune()
    found = [c for c in found if not c[2] or c[2] not in direct]
    found.sort(key=lambda c: (c[0], c[1]))
    results = [dict(row, inReplies=True) for _, _, _, row in found[:limit]]
    ctx.links.save()
    return {"ok": True, "results": results, "more": len(found) > limit, **({"partial": True} if partial else {}),
            "generatedAt": int(time.time() * 1000)}

FIND_MORE_LIMIT = 10
FIND_TEXT_BYTES = 200_000


def find_more(ctx, words, accounts):
    """{"projects", "plans", "memories"} with every word: the folders chats
    ran in (by their path; the newest chat's account), the plans (title or
    text) and Claude's memories (name, description or text), newest first."""
    def has(*texts):
        text = "\n".join(t for t in texts if t).casefold()
        return all(w in text for w in words)

    def body(path):
        try:
            with open(path, "rb") as f:
                return f.read(FIND_TEXT_BYTES).decode("utf-8", "replace")
        except OSError:
            return ""

    folders, seen = {}, set()
    for t, p, f, st in all_transcripts(ctx):
        if (st.st_dev, st.st_ino) in seen:  # (a chat shared between accounts: once)
            continue
        seen.add((st.st_dev, st.st_ino))
        _, cwd, messages = ctx.links.chat_info(f, st)
        if not cwd or not messages:
            continue
        entry = folders.get(cwd)
        if entry is None:
            if not has(short_path(cwd, ctx.home), cwd):
                folders[cwd] = None
                continue
            gid, account = accounts.get(p.key, ("", p.label))
            folders[cwd] = {"folder": cwd, "folderShort": short_path(cwd, ctx.home), "lastActive": int(t * 1000),
                            "chats": 0, "profileDir": p.key, "profile": p.label, "groupId": gid, "account": account}
        if folders[cwd] is not None:
            folders[cwd]["chats"] += 1
    projects = [e for e in folders.values() if e is not None][:FIND_MORE_LIMIT]

    plans, seen, by_key = [], set(), {p.key: p for p in ctx.profiles}
    files = []
    for p in ctx.profiles:
        try:
            files += [(p, f, None) for f in p.path.glob("plans/*.md")]
        except OSError:
            continue
    # (a project's: under the account its chat was on, else its newest chat's)
    files += [(by_key.get(project_plan_owner(ctx, f.stem, d)), f, d) for _t, d, f, _st in project_plan_files(ctx)]
    for p, f, folder in files:
        try:
            st = f.stat()
        except OSError:
            continue
        if p is None or not PLAN_SLUG.match(f.stem) or (st.st_dev, st.st_ino) in seen \
                or counted_elsewhere(ctx, f, folder):
            continue
        seen.add((st.st_dev, st.st_ino))
        title = plan_title(f) or f.stem
        if has(title, body(f)):
            gid, account = accounts.get(p.key, ("", p.label))
            plans.append({"key": f"{p.key}/{f.stem}/project/plan" if folder else f"{p.key}/{f.stem}/plan",
                          "slug": f.stem, "title": title, "path": str(f),
                          "profileDir": p.key, "profile": p.label, "groupId": gid, "account": account,
                          "updatedAt": int(st.st_mtime * 1000), "inProject": folder is not None,
                          "cwd": folder or "", "cwdShort": short_path(folder, ctx.home) if folder else ""})
    plans.sort(key=lambda x: -x["updatedAt"])

    memories = []
    for gid, members in group_profiles(ctx.profiles):
        for m in account_memories({"profileKeys": [p.key for p in members]}, ctx, limit=1000):
            if has(m["name"], m["description"], body(m["path"])):
                memories.append({**m, "groupId": short_id(gid), "account": accounts.get(m["profileDir"], ("", m["profile"]))[1]})
    memories.sort(key=lambda x: -x["updatedAt"])
    return {"projects": projects, "plans": plans[:FIND_MORE_LIMIT], "memories": memories[:FIND_MORE_LIMIT]}


# ---------------------------------------------------------------- opening sessions
#
# Shell commands that reopen, stop or start a chat with the right
# CLAUDE_CONFIG_DIR (used by jump.py here and by the widget for remote hosts).


def service_config_dir(profile):
    """CLAUDE_CONFIG_DIR value of the background service running for this profile, if any.

    The service is keyed by the config-dir *path* (its socket lives in
    /tmp/cc-daemon-<uid>/<sha256(path)[:8]>) but locks the real folder. When a
    folder has two names (~/.claude linked to ~/.claude-NAME), a client
    using the other name waits forever at "Starting background service...".
    """
    status = read_json(profile.path / "daemon.status.json")
    if not isinstance(status, dict):
        return None
    pid = status.get("supervisorPid")
    if not is_alive({"pid": pid, "procStart": status.get("supervisorProcStart")}):
        return None
    try:
        env = Path(f"/proc/{pid}/environ").read_bytes().split(b"\0")
    except OSError:
        return None
    value = next((e[len(b"CLAUDE_CONFIG_DIR="):].decode(errors="replace") for e in env
                  if e.startswith(b"CLAUDE_CONFIG_DIR=")), None)
    return value or str(Path.home() / ".claude")  # unset means the default path


def job_config_dir(profile, job):
    """The CLAUDE_CONFIG_DIR a background job was started with (its state.json
    providerEnv), if that is a name of this profile's folder."""
    env = (job or {}).get("providerEnv")
    value = env.get("CLAUDE_CONFIG_DIR") if isinstance(env, dict) else None
    if not isinstance(value, str) or not value:
        return None
    try:
        return value if Path(value).resolve() == profile.path.resolve() else None
    except OSError:
        return None


def names_profile(value, profile):
    """Does the config dir name value lead to this profile's folder now?"""
    try:
        return Path(value).expanduser().resolve() == profile.path.resolve()
    except (OSError, RuntimeError):
        return False


def config_dir_value(profile, home=None, job=None, for_job=False):
    """CLAUDE_CONFIG_DIR to run claude with for this profile, or None to unset it.

    Always named explicitly (a terminal's shell may export another one): the
    running service's own name if one runs, else the name the job was started
    with (a service started under another name of the folder leaves the job's
    worker and the service apart), else ~/.claude when it links to this
    profile (what terminals and VS Code use with linked profiles), else the
    profile's folder. Only a plain (unlinked) ~/.claude runs without the
    variable: its account file is ~/.claude.json, which Claude reads only
    when CLAUDE_CONFIG_DIR is unset.

    A service started as ~/.claude keeps that name after you switch the link
    to another profile. Attaching to or stopping one of its jobs (for_job)
    still goes through it; a new or resumed chat is this profile's, so it
    gets a name that still leads here (else it would open on the account the
    link points to now).

    A chat's (no job) is worked out once a status check (once_a_check: one
    for each command a row has).
    """
    if job is None:
        key = ("config dir", str(profile.path), str(home or Path.home()), for_job)
        return once_a_check(key, lambda: profile_config_dir(profile, home, None, for_job))
    return profile_config_dir(profile, home, job, for_job)


def profile_config_dir(profile, home=None, job=None, for_job=False):
    """config_dir_value, worked out now."""
    default = (home or Path.home()) / ".claude"
    if profile.is_default and not profile.path.is_symlink():
        return None
    service = service_config_dir(profile)
    if service is not None and not for_job and not names_profile(service, profile):
        service = None
    path = service or job_config_dir(profile, job)
    if path is None:
        linked_here = default.is_symlink() and default.resolve() == profile.path.resolve()
        path = str(default if linked_here else profile.path.resolve())
    return path


def trusted_folders(profile, home=None):
    """The folders Claude's "do you trust this folder?" question was answered
    yes for (in this profile's account file, read once per change of it:
    kept_json)."""
    projects = (account_file(profile, home, kept=True)[1] or {}).get("projects")
    if not isinstance(projects, dict):
        return set()
    return {k for k, v in projects.items() if isinstance(v, dict) and v.get("hasTrustDialogAccepted") is True}


def account_file(profile, home=None, kept=False):
    """(the file Claude keeps this profile's account in, with what it knows
    of each folder: its trust; its content, or None): the profile's own
    .claude.json, or the home folder's for ~/.claude itself with none.
    kept: its content as kept_json keeps it, only to be read; else read
    now, a copy of its own (trust_folder changes it)."""
    home = home or Path.home()

    def read(path):  # (None for one that isn't what Claude writes)
        data = kept_json(path) if kept else read_json(path)
        return data if isinstance(data, dict) else None
    path = profile.path / ".claude.json"
    data = read(path)
    if profile.is_default and not profile.path.is_symlink() and not (data or {}).get("projects"):
        return home / ".claude.json", read(home / ".claude.json")
    return path, data


# A folder's entry in that file as Claude starts it (2.1.322), before anything is kept there
NEW_PROJECT = {"allowedTools": [], "mcpContextUris": [], "mcpServers": {}, "enabledMcpjsonServers": [],
               "disabledMcpjsonServers": [], "hasTrustDialogAccepted": False,
               "hasClaudeMdExternalIncludesApproved": False, "hasClaudeMdExternalIncludesWarningShown": False}
# Claude settings a folder can have of its own, which count once it's trusted (hooks, MCP servers, rules)
TRUST_SETTINGS = (".claude/settings.json", ".claude/settings.local.json", ".mcp.json")


def trust_place(folder, home=None):
    """What trusting folder for Claude means: {"key": the folder Claude keeps
    it under (its git repository's, the main one's for a worktree: the whole
    repository is trusted with it; else the folder itself), "repo": whether
    that's a repository's, "settings": the Claude settings of its own it has
    there (TRUST_SETTINGS)}; None for one whose trust Claude never keeps (your
    home folder: it asks there every time) or that isn't a folder."""
    home = home or Path.home()
    if not isinstance(folder, str) or not folder.startswith("/") or not os.path.isdir(folder):
        return None
    path = Path(os.path.realpath(folder))  # (as Claude's own folder is, once it runs there)
    root = git_root(path)
    repo = root is not None and root != home
    key = main_repository(root) if repo else path
    if home in (path, key):
        return None
    found = [name for base in dict.fromkeys((key, path)) for name in TRUST_SETTINGS if (base / name).is_file()]
    return {"key": str(key), "repo": repo, "settings": list(dict.fromkeys(found))}


def trust_folder(profile, folder, home=None):
    """Answer Claude's "do you trust this folder?" with yes for folder on
    this profile, where its own dialog keeps it (the folder's entry in the
    account file: hasTrustDialogAccepted), so a chat can start there in the
    background, where Claude can't ask: (ok, message). Only once you said
    so (jump.py's question: pick_folder, --trust-folder); the Permissions
    tab lists it, with Revoke."""
    home = home or Path.home()
    place = trust_place(folder, home)
    if place is None:
        return False, "Claude keeps no trust for that folder (your home folder: it asks there every time, in a terminal)"
    with claude_settings_lock(home):
        for _ in range(3):
            before = {p: file_stamp(p) for p in (profile.path / ".claude.json", home / ".claude.json")}
            path, data = account_file(profile, home)
            real = Path(os.path.realpath(str(path)))  # (a link stays a link: its file changes)
            if (data is None and before[path] is not None) or not isinstance((data or {}).get("projects", {}), dict):
                return False, f"{short_folder(str(path), home)} isn't JSON Talpy Den can change: trust the folder in a terminal"
            data = data or {}
            projects = data.setdefault("projects", {})
            entry = projects.get(place["key"])
            if isinstance(entry, dict):
                entry["hasTrustDialogAccepted"] = True
            else:
                projects[place["key"]] = dict(NEW_PROJECT, hasTrustDialogAccepted=True)
            try:
                if not write_claude_settings(real, data, before[path]):
                    continue  # (Claude wrote it meanwhile: read again, so nothing of that is lost)
            except OSError as exc:
                return False, f"Couldn't write {short_folder(str(path), home)}: {exc}"
            return True, "Trusted"
    return False, "Claude kept writing its account file: try again"


def git_root(folder):
    """The nearest of folder (a Path) and the folders above it that has a .git, or None. (With os.path:
    a check asks it for every chat it lists a command for, and pathlib's steps cost more than the stats.)"""
    at = str(folder)
    while True:
        if os.path.exists(os.path.join(at, ".git")):
            return Path(at)
        up = os.path.dirname(at)
        if up == at:
            return None
        at = up


# Git runs programs that a repository's settings name (a file watcher, hooks, the way to a remote), and it takes any
# folder with a HEAD, objects/ and refs/ for a repository: one among a clone's files brings such settings along. So
# Talpy Den's git calls run in the folder that has the .git, never in a file's own, take only a .git for a repository
# (git before 2.38 doesn't know that setting) and start no file watcher.
# (nor does it tidy up after a commit: that throws away what a repository doesn't use, in any other whose packs a link in
# it leads to. Your own git does it the next time.)
GIT_COMMITTING = ("-c", "core.fsmonitor=false", "-c", "gc.auto=0", "-c", "maintenance.auto=false")
GIT_SETTINGS = ("-c", "safe.bareRepository=explicit", *GIT_COMMITTING, "-c", "core.hooksPath=/dev/null")
# (one that only reads runs no hook either and fetches nothing: what a partial clone lacks isn't there; the second for
# git before 2.44)
GIT_READING = {"GIT_NO_LAZY_FETCH": "1", "GIT_ALLOW_PROTOCOL": "", "GIT_OPTIONAL_LOCKS": "0"}


def git(top, *args, data=None, timeout=20, reading=True, literal=True):
    """(exit code, stdout, stderr) of git in top (git_root's or git_top's), the code None when it didn't run. Paths are
    names, not patterns (literal=False for a command that takes none and refuses the option: check-ignore). reading:
    False for one that makes a commit, with the repository's hooks, as when you type it (one may use a bare repository:
    git hands its settings on to them)."""
    import shutil
    import subprocess
    command = ["git", *(GIT_SETTINGS if reading else GIT_COMMITTING),
               *(("--literal-pathspecs",) if literal else ()), "-C", str(top), *args]
    if not shutil.which("git"):
        return None, b"", b"git isn't installed"
    try:
        with subprocess.Popen(command, stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
                              env=dict(os.environ, **GIT_READING) if reading else None) as run:
            try:
                out, err = run.communicate(data or b"", timeout=timeout)
            except subprocess.TimeoutExpired:   # (asked to end first: killed at once, it leaves its index.lock, and no git works there)
                run.terminate()
                try:
                    run.wait(5)
                except subprocess.TimeoutExpired:
                    run.kill()
                return None, b"", b"it took longer than %d seconds, so it was stopped" % timeout
            except BaseException:
                run.kill()
                raise
    except (OSError, ValueError, subprocess.SubprocessError) as exc:   # (ValueError: a NUL in a path)
        return None, b"", os.fsencode(str(exc))
    return run.returncode, out, err


def git_top(folder):
    """The top folder of the repository that folder is in, as git names it, or None."""
    at = git_root(os.path.realpath(folder)) if os.path.isdir(folder) else None
    if at is None:
        return None
    code, out, _ = git(at, "rev-parse", "--show-toplevel", timeout=5)
    top = os.fsdecode(out).rstrip("\n")
    return top if code == 0 and top and os.path.lexists(os.path.join(top, ".git")) else None


def git_committed(top, path, missing=b""):
    """A file's content as of the last commit of the repository at top: missing for one that isn't there. None, not
    known, in a folder that holds what git, an agent or an editor runs: an agent can commit anything as that."""
    real = os.path.realpath(path)
    if in_run_folder(path) or in_run_folder(real):
        return None
    rel = os.path.relpath(real, os.path.realpath(top))
    code, out, _ = git(top, "cat-file", "blob", f"HEAD:{rel}", timeout=10)
    return None if code is None else out if code == 0 else missing


def main_repository(root):
    """The folder Claude keeps a git repository's settings and trust under:
    for a worktree of another repository (its .git a file naming a folder in
    that one's .git/worktrees, which names it back) that repository's, else
    root itself."""
    at = str(root)
    own = os.path.join(at, ".git")
    text = git_line(own)  # (a repository's own .git is a folder: None)
    if not text or not text.startswith("gitdir:"):
        return root
    try:
        gitdir = os.path.normpath(os.path.join(at, text[7:].strip()))
        common, back = git_line(os.path.join(gitdir, "commondir")), git_line(os.path.join(gitdir, "gitdir"))
        if common is None or back is None:
            return root
        common, back = os.path.normpath(os.path.join(gitdir, common)), os.path.normpath(os.path.join(gitdir, back))
        if os.path.dirname(gitdir) != os.path.join(common, "worktrees") \
                or back != own and os.path.realpath(back) != os.path.join(os.path.realpath(at), ".git"):
            return root
        return Path(os.path.dirname(common) if os.path.basename(common) == ".git" else common)
    except (OSError, ValueError):  # (ValueError: a NUL in a path)
        return root


class NotItsRepository(NotFollowed):
    """A .git that leads to a repository which doesn't belong to its folder (own_repository): strerror says how."""

    def __init__(self, said):
        self.there = ""
        OSError.__init__(self, errno.ELOOP, said)


def own_repository(at, home):
    """Raises NotFollowed unless what a commit writes at the folder at (git_root's) stays in the repository that's its
    own: an agent can make a .git that leads to any other. It's a folder, or a file naming a worktree's or a submodule's,
    which names at back; git works in at itself; and nothing a commit writes is behind a link in it. (Hooks and settings
    are the repository's own business: they run as when you commit there yourself.)"""
    def shown(path):
        return show_controls(short_folder(path, home))

    def out(*args):
        return os.fsdecode(git(at, *args, timeout=5)[1])
    at = os.path.realpath(at)
    git_file = os.path.join(at, ".git")
    if os.path.islink(git_file):
        raise NotFollowed(git_file, git_file, home)
    says = out("rev-parse", "--git-dir", "--git-common-dir", "--show-toplevel").split("\n")
    if len(says) != 4:
        raise NotItsRepository("git can't work with %s" % shown(git_file))
    # (--git-common-dir: said back by a git that has no worktrees yet, before 2.5)
    gitdir, common, top = (os.path.realpath(os.path.join(at, p)) for p in (says[0], says[0] if says[1][:2] == "--" else says[1], says[2]))
    if top != at:
        raise NotItsRepository("git works in %s there, not in %s" % (shown(top), shown(at)))
    if os.path.isdir(git_file):
        its_own = gitdir == common == git_file
    elif gitdir != common:   # (a worktree's)
        back = git_line(os.path.join(gitdir, "gitdir"))
        its_own = os.path.dirname(gitdir) == os.path.join(common, "worktrees") and back and os.path.realpath(os.path.join(gitdir, back)) == git_file
    else:   # (a submodule's)
        back = out("config", "--get", "core.worktree")[:-1]
        its_own = back and os.path.realpath(os.path.join(gitdir, back)) == at
    if not its_own:
        raise NotItsRepository("%s names %s, which doesn't name it back" % (shown(git_file), shown(common)))
    branch = out("symbolic-ref", "-q", "HEAD")[:-1] or "HEAD"
    with os.scandir(os.path.join(common, "objects")) as found:   # (its folders, packs among them: 258 at most)
        linked = ["objects/" + o.name for o in found if o.is_symlink()]
    for base, names in ((gitdir, ("HEAD", "index", "COMMIT_EDITMSG", "MERGE_RR", "logs/HEAD")),
                        (common, ("objects", *linked, "packed-refs", "reftable", branch, "logs/" + branch))):
        for path in (os.path.join(base, name) for name in names):
            if os.path.realpath(path) != path:
                raise NotFollowed(path, path, home)


def git_line(path):
    """What a git file (.git, commondir, gitdir) says, from its start; None
    when it isn't a plain file (a project unpacked from an archive can link
    one to a device or a pipe: never read), or has a NUL in it (no path has)."""
    data = read_plain(path, 4096, head=True)
    return data.decode("utf-8", "replace").strip() if data is not None and b"\0" not in data else None


def folder_trusted(profile, folder, home=None, trusted=None):
    """Has Claude's trust question been answered yes for folder, or (as
    Claude looks) for a folder above it, within its git repository if it's in
    one, or for the repository a worktree belongs to (Claude asks once for a
    repository and its worktrees: a chat that went on in one of its own, in
    .claude/worktrees, is trusted there)? Claude never saves it for the home
    folder, so it asks there every time. trusted: trusted_folders(profile),
    if read already; else it's worked out once a status check
    (once_a_check: each chat's row asks for its folder)."""
    if trusted is None and isinstance(folder, str):
        key = ("trusted", str(profile.path), folder, str(home or Path.home()))
        return once_a_check(key, lambda: folder_trusted(profile, folder, home, trusted_folders(profile, home)))
    trusted = trusted_folders(profile, home) if trusted is None else trusted
    if not trusted or not isinstance(folder, str) or not folder.startswith("/"):
        return False
    path = Path(folder)
    if path == (home or Path.home()):
        return False
    root = git_root(path)
    if root is not None and root != (home or Path.home()) and str(main_repository(root)) in trusted:
        return True
    top, at = str(root) if root is not None else None, str(path)
    while True:  # (path and the folders above it, up to its repository's)
        if at in trusted:
            return True
        up = os.path.dirname(at)
        if at == top or up == at:
            return False
        at = up


# Claude refuses attach, stop, logs, rm and --bg ("'attach' is disabled by
# CLAUDE_CODE_DISABLE_AGENT_VIEW") while this is set: a desktop may have it
# for every program, and new chats in terminals get it (new_chat_command)
NO_AGENT_VIEW = "CLAUDE_CODE_DISABLE_AGENT_VIEW"


def config_env(profile, home=None, job=None, for_job=False):
    """Shell words that set (or unset) CLAUDE_CONFIG_DIR for this profile;
    for a background session's command (for_job), without NO_AGENT_VIEW."""
    value = config_dir_value(profile, home, job, for_job)
    if for_job:
        return f"env -u {NO_AGENT_VIEW} " + ("-u CLAUDE_CONFIG_DIR" if value is None else f"CLAUDE_CONFIG_DIR={shlex.quote(value)}")
    return "env -u CLAUDE_CONFIG_DIR" if value is None else f"CLAUDE_CONFIG_DIR={shlex.quote(value)}"


def claude_words(claude):
    """Shell words that run claude: its name or path, with its folder first on
    PATH when Node lives there too (an npm install under nvm runs
    `#!/usr/bin/env node`, and a terminal's shell may not have that folder)."""
    folder = os.path.dirname(claude)
    if folder and os.path.isfile(os.path.join(folder, "node")):
        return f'PATH={shlex.quote(folder)}:"$PATH" {shlex.quote(claude)}'
    return shlex.quote(claude)


def claude_command(profile, args, home=None, job=None, folder=None, claude="claude", for_job=False):
    """Shell command running claude with args on this profile, in folder."""
    command = (f"{config_env(profile, home, job, for_job)} {claude_words(claude)} "
               f"{' '.join(shlex.quote(a) for a in args)}")
    if isinstance(folder, str) and folder and not folder_trusted(profile, folder, home):
        # The question that comes up has "No, exit" preselected: say what it is
        note = (f"Claude will ask whether you trust {short_folder(folder, home)} before it reopens this chat. "
                "Choose \"Yes, I trust this folder\" to continue; \"No, exit\" (preselected) closes it.")
        command = f"printf '%s\\n\\n' {shlex.quote(note)}; {command}"
    return command


def attach_command(profile, job_id, home=None, job=None, claude="claude"):
    """Shell command that attaches to a background job of this profile."""
    return claude_command(profile, ["attach", job_id], home, job, (job or {}).get("cwd"), claude, for_job=True)


def resume_command(profile, session_id, home=None, folder=None, claude="claude", options=()):
    """Shell command that reopens a finished chat on this profile (options:
    claude's, for its model, effort and permission mode)."""
    return claude_command(profile, ["--resume", session_id, *options], home, None, folder, claude)


def reopen_command(profile, session_id, home, folder, claude, profiles):
    """resume_command, with a chat on several accounts reopened as it last
    ran on any of them (kept_options)."""
    return resume_command(profile, session_id, home, folder, claude, kept_options(home, profiles, session_id, profile))


MODEL_NAME = re.compile(r"^[A-Za-z][A-Za-z0-9._\[\]-]{0,79}$")  # an alias (opus, sonnet, fable) or a model's full name
EFFORT_LEVELS = ("low", "medium", "high", "xhigh", "max")
# claude --effort ultracode: xhigh with ultracode on (Claude Code 2.1.312+; a
# chat woken with it notes ultra_effort_enter at its next message, and one
# woken with --effort xhigh after it ultra_effort_exit: live-checked, 2.1.318)
ULTRACODE = "ultracode"
# claude --permission-mode's ("manual" is newer Claude's name for "default",
# which older ones on SSH hosts know only by that)
PERMISSION_MODES = ("default", "acceptEdits", "plan", "auto", "dontAsk", "bypassPermissions")


def chat_options(model=None, effort=None, mode=None):
    """claude's options for a new chat's model, reasoning effort and
    permission mode (none for Claude's own defaults); ValueError for one
    that isn't."""
    words = []
    if model:
        if not MODEL_NAME.match(model):
            raise ValueError(f"Not a model name: {model}")
        words += ["--model", model]
    if effort:
        if effort not in EFFORT_LEVELS + (ULTRACODE,):
            raise ValueError(f"Not an effort level: {effort} (it's low, medium, high, xhigh, max or ultracode)")
        words += ["--effort", effort]
    if mode:
        mode = "default" if mode == "manual" else mode
        if mode not in PERMISSION_MODES:
            raise ValueError(f"Not a permission mode: {mode} (it's {', '.join(PERMISSION_MODES)})")
        words += ["--permission-mode", mode]
    return words


# A picture pasted into a new chat's task is saved in the cache's images/
# (jump.py --paste-image; an SSH host's chat gets a copy in the host's,
# remote.py --put-image), and the task names it: [Image: /…/images/NAME.png].
# Outside the chat's folder, Claude would ask before it opens it: a chat whose
# task names one starts with that folder added. Pictures go after
# IMAGES_KEEP_DAYS, by when their chats have long read them (a task waits a
# week at most): as another is pasted, and once a day (tidy_pictures).
IMAGES_KEEP_DAYS = 30
# (pasted here, one pasted elsewhere for a chat on this host: -h2; those in a chat: pane.prompt_pictures; those a chat
# made: made.keep_copy; a screenshot on its way; and any not whole yet)
IMAGES_NAMES = re.compile(r"(\d{8}-\d{6}(-\d+)?(-h\d+)?|chat-[0-9A-Za-z-]*-\d+|made-[0-9a-f]{24}|\.shot-[0-9a-f]+)"
                          r"\.(png|jpg|webp|gif|svg)(\.part)?|\..+\.tmp")


def images_dir(home):
    return cache_dir(home) / "images"


# Where a chat's page plays a video from (made.py to_play): not in the cache folder, which other programs are given now
# and then (state_dir's reason), as a name there can be your own file's; nor in images/, which chats may read
VIDEOS_KEEP_S = 86400
VIDEOS_NAMES = re.compile(r"made-[0-9a-f]{24}\.(mp4|m4v|webm|mov|mkv)(\.\d+\.part)?")


def videos_dir(home):
    """$XDG_STATE_HOME/talpy-den/videos, else under ~/.local/state, as the core's videosDir finds it for the page."""
    state = os.environ.get("XDG_STATE_HOME") or ""
    return (Path(state) if os.path.isabs(state) else Path(home) / ".local" / "state") / "talpy-den" / "videos"


def tidy_videos(home):
    """The names and copies there older than VIDEOS_KEEP_S go (by when each got its name: a video's own time is when it
    was filmed), and so does what an older version kept in images/videos."""
    with own_folder(videos_dir(home).parent, "videos") as folder:
        let_go(folder, VIDEOS_NAMES, VIDEOS_KEEP_S, since="st_ctime")
    if os.path.lexists(str(images_dir(home) / "videos")):
        with own_folder(cache_dir(home), "images") as folder:
            take_out(folder, "videos")


TIDY_STAMP = "pictures-tidied"  # (in the cache: touched as a look starts)
# What was read of the commands a chat left running (shells.py running, AgentCache): read again from the transcript
# once it's gone
SHELLS_KEEP_DAYS = 30
SHELLS_NAMES = re.compile(r"[0-9A-Za-z_-]+(\.ends)?\.json|\..+\.tmp")


# A host's or container's last answer (remote.remember_answer: written at each check it answers) and what it was told
# of the chats kept for it (remote.cleanup_noted: again each month) go once nothing wrote them this long: it's off the
# list (its answer goes at once where the front end says so: remote.forget_answer), or it hasn't answered since
ANSWERS_KEEP_S = 30 * 86400
NOTED_KEEP_S = 60 * 86400
ANSWERS_NAMES = re.compile(r"[^.].*\.json|\..+\.tmp")


def tidied(home):
    """[(folder's parent, its name, the names Talpy Den gives there, how long they're kept)] tidy_pictures looks at."""
    cache, state = cache_dir(home), state_dir(cache_dir(home))
    return [(cache, "images", IMAGES_NAMES, IMAGES_KEEP_DAYS * 86400), (cache, "shells", SHELLS_NAMES, SHELLS_KEEP_DAYS * 86400),
            (cache, "changes", CHANGES_NAMES, CHANGES_KEEP_S), (cache, "agent-runs", RUNS_NAMES, RUNS_KEEP_S),
            (state, "hosts", ANSWERS_NAMES, ANSWERS_KEEP_S), (state, "cleanup-noted", ANSWERS_NAMES, NOTED_KEEP_S)]


def tidy_due(home, now):
    """Is a day's look at what's kept for a time (tidy_pictures) due? A check that runs by itself asks: one stat, but
    once a day. Without one, a picture or a comparison's copy would go only as another is made, and Talpy Chat keeps
    some there by itself (those of a chat you open, a host's)."""
    stamp = cache_dir(home) / TIDY_STAMP
    try:
        if abs(now - os.stat(str(stamp)).st_mtime) < 86400:
            return False
    except OSError:
        pass
    try:
        private_dir(cache_dir(home))
        touch_own(stamp, now)
    except OSError:
        return False  # (it would be asked every check)
    return any(os.path.lexists(str(p)) for p in (videos_dir(home), *(root / name for root, name, _, _ in tidied(home))))


def tidy_pictures(home):
    """Old pictures go, the videos' names (tidy_videos), what was read of chats' shells, the copies of a comparison,
    the runs and plans you opened, and the answers of hosts that are off the list (tidied: each by its own time)."""
    if os.path.lexists(str(videos_dir(home))) or os.path.lexists(str(images_dir(home) / "videos")):
        tidy_videos(home)
    for root, name, names, keep_s in tidied(home):
        if os.path.lexists(str(root / name)):
            try:
                with own_folder(root, name) as folder:
                    let_go(folder, names, keep_s)
            except OSError:
                pass  # (one that can't be read holds up no other)


# A comparison of a chat's changes (VS Code's changes view): the copies of its
# files from before the chat, in a folder of their own under the cache's
# changes folder, removed after a day (jump.py --changes here, pane.py
# --compare on an SSH host or in a container, for a VS Code window connected to it)
CHANGES_KEEP_S = 86400
CHANGES_NAMES = re.compile(r"\d{8}-\d{6}-[a-z0-9_]{8}")
CHANGES_FILE_MAX = 50 << 20  # a file compared, at most (VS Code's diff view stops at 50 MB too)
# Subagents' runs you open (jump.runs_folder): save_run's, a page of a Markdown file (markdown_page), a host's plan
# (remote.open_plan), and any not whole yet
RUNS_KEEP_S = 86400
RUNS_NAMES = re.compile(r".{1,60} \([A-Za-z0-9]{0,8}\)\.md|plan-[A-Za-z0-9_.-]+\.md|[A-Za-z0-9_.-]{1,80}\.html|\..+\.tmp")


def changes_folder(home):
    """A new, empty folder for one comparison's copies; older ones are removed."""
    root = cache_dir(home)
    with own_folder(root, "changes") as folder:
        let_go(folder, CHANGES_NAMES, CHANGES_KEEP_S)
        name = time.strftime("%Y%m%d-%H%M%S-") + os.urandom(4).hex()
        os.mkdir(name, 0o700, dir_fd=folder)
    return root / "changes" / name


def remote_copy(path):
    """Is path a comparison's copy as a host makes it (changes_folder there):
    absolute, under a talpy-den/changes folder, with no .. in it? A
    comparison of a host's chat names its files there (jump.py and the VS
    Code extension open them in a window connected to it)."""
    parts = path.split("/") if isinstance(path, str) else []
    return path.startswith("/") and ".." not in parts and "/talpy-den/changes/" in path


def picture_options(home, text):
    """claude's options for a chat whose task names a pasted picture: leave to
    read what's in the pictures folder, and nothing more (a Read rule, "//" an
    absolute path; one word: --allowedTools RULE would take the prompt as a
    second rule). Not --add-dir: since Claude Code 2.1.326 a folder added so
    has to be trusted, as a chat's folder is: `claude --bg` refuses ("Added
    folder not trusted: …") and a terminal's claude asks first, and nobody
    starts Claude in Talpy Den's pictures folder to trust it."""
    folder = str(images_dir(home))
    return [f"--allowedTools=Read(/{folder}/**)"] if folder + os.sep in (text or "") else []


def new_chat_command(profile, home=None, claude="claude", options=()):
    """Shell command starting a new chat on this profile (options: claude's,
    e.g. chat_options'). With background sessions around, plain `claude` opens
    the agent view (where a task becomes a new background session): ask for a
    normal chat."""
    return (f"CLAUDE_CODE_DISABLE_AGENT_VIEW=1 {config_env(profile, home)} {claude_words(claude)}"
            + "".join(" " + shlex.quote(w) for w in options))


def login_command(profile, home=None, claude="claude"):
    """Shell command logging this profile in to a Claude account: Claude's
    own `claude auth login`, which keeps the login in the profile's folder."""
    folder = short_folder(str(profile.path), home)
    whose = f"({folder})" if profile.label == "Claude" else f"for {profile.label} ({folder}) with the account this folder is for"
    note = (f"Sign in to Claude {whose}. Claude opens your browser; where it can't (over ssh), open the address "
            "it shows and paste the code you get back here.")
    return f"printf '%s\\n\\n' {shlex.quote(note)}; {config_env(profile, home)} {claude_words(claude)} auth login"


def stop_command(profile, job_id, home=None, job=None, claude="claude"):
    """Shell command stopping a background job (its conversation is kept)."""
    return f"{config_env(profile, home, job, for_job=True)} {claude_words(claude)} stop {shlex.quote(job_id)}"


def short_folder(folder, home=None):
    home = str(home or Path.home())
    return "~" + folder[len(home):] if folder == home or folder.startswith(home + "/") else folder


# ---------------------------------------------------------------- starting a task
#
# A new chat can start with a task, its first prompt (maybe about one of the
# account's plans): in a terminal (`claude "<task>"`, which sends it at once),
# or in the background (`claude --bg "<task>"`: Claude's background service
# runs it and it's listed right away). The background needs the folder
# trusted already: Claude refuses otherwise ("Workspace not trusted"), and
# always in the home folder.

TASK_PLAN_MAX = 100_000  # bytes of a plan that go into a prompt
# ...as long as the prompt fits in one argument (128 KB) once quoted for an
# SSH host's terminal: in the host's command, its sh -c (posix) and the ssh line
TASK_ARG_MAX = 120_000
TASK_PLAN_CUT = "\n\n(The plan goes on in that file.)"
BACKGROUND_WAIT = 60  # seconds `claude --bg` gets (it may start Claude's background service first)
# (seconds a host gets for it: the login shell there is asked for claude too; the front ends give up after 120)
HOST_BACKGROUND_WAIT = BACKGROUND_WAIT + 50
NO_BG_ANSWER = "Claude didn't answer in time"   # (start_background: the chat may have started, or gone on, all the same)
# Your own PATH, as it was, where the core runs the helpers on PATH's absolute
# folders alone (its helperEnv: nothing a helper looks up by name comes from
# its working folder). What a helper starts for you (Claude Code, a terminal,
# an editor, VS Code) runs on yours, as in 1.32.0: Claude's Bash tool, hooks
# and MCP servers find what you would
USER_PATH = "TALPY_DEN_USER_PATH"


def user_environ():
    """The environment for a program a helper starts for you: the helper's,
    with your own PATH back (USER_PATH) and that variable left out, so
    nothing started from it hands an old copy on; the helper's as it is
    where there's none (the widget's helpers run on your PATH)."""
    env = dict(os.environ)
    yours = env.pop(USER_PATH, None)
    if yours is not None:
        env["PATH"] = yours
    env.pop(USER_UMASK, None)
    return env


# Your umask, where the core service's own is 0077 (its helperEnv: your user manager's); else the one a run had
# before it made its own files private (private_umask)
USER_UMASK = "TALPY_DEN_USER_UMASK"
YOUR_UMASK = [None]


def private_umask():
    """From now on this run's files are yours alone (cache files), whatever
    your umask, which is kept for what it starts for you (your_umask)."""
    was = os.umask(0o077)
    if was != 0o077 or YOUR_UMASK[0] is None:   # (a second time in one process: the first's)
        YOUR_UMASK[0] = was


@contextlib.contextmanager
def your_umask():
    """What's started in here has your own umask, not this run's private one
    or the core service's: Claude and every command it runs, a terminal, VS
    Code make files in your projects as your other programs do. (Around the
    start alone: the umask is the whole process's.)"""
    given = os.environ.get(USER_UMASK) or ""
    mask = int(given, 8) if re.fullmatch("0?[0-7]{3}", given) else YOUR_UMASK[0]
    if mask is None:
        yield
        return
    was = os.umask(mask)
    try:
        yield
    finally:
        os.umask(was)


def program_for_you(program):
    """program (a name or a path) to start on your own PATH (user_environ):
    the full path Talpy Den's own lookup finds on the helper's PATH, never
    one your PATH would find in the working folder (FileNotFoundError when
    there's none); as it is where the helpers run on your PATH, or it's a
    full path already."""
    if USER_PATH not in os.environ or os.path.isabs(program):
        return program
    import errno
    import shutil
    found = shutil.which(program) if os.sep not in program else None
    if not found or not os.path.isabs(found):
        raise FileNotFoundError(errno.ENOENT, os.strerror(errno.ENOENT), program)
    return found


def not_run(exc):
    """Why a program didn't run or didn't finish (an OSError, or subprocess's TimeoutExpired), in words with no command of
    ours and no path: a chat's page shows them."""
    if isinstance(exc, OSError):   # (its strerror has the path in it too, up to Python 3.7)
        return os.strerror(exc.errno) if exc.errno else type(exc).__name__
    return f"it took longer than {exc.timeout:g} s"


# What a Claude session puts into the environment of what it runs: a claude
# started with them would count as part of that session
SESSION_ENV = ("CLAUDECODE", "CLAUDE_CODE_CHILD_SESSION", "CLAUDE_CODE_ENTRYPOINT", "CLAUDE_CODE_EXECPATH",
               "CLAUDE_CODE_MESSAGING_SOCKET", "CLAUDE_CODE_MESSAGING_TOKEN", "CLAUDE_CODE_SESSION_ATTENDED",
               "CLAUDE_CODE_SESSION_ID", "CLAUDE_EFFORT", "CLAUDE_PID", "CLAUDE_JOB_DIR",
               # (2.1.345's: the chat's Remote Control link, its notes folder and how it starts its children)
               "CLAUDE_CODE_BRIDGE_SESSION_ID", "CLAUDE_CODE_CHILD_NOTES_DIR", "CLAUDE_CODE_HOST_SHORT_TEMP_DIRS",
               "CLAUDE_CODE_STARTER_READS_FOLDER_SETTINGS")
SHORT_ID = re.compile(r"\b([0-9a-f]{8})\b")
ONE_WORD = re.compile(r"[A-Za-z][A-Za-z0-9_-]*")


def find_plan(profiles, slug, profile_key=None, home=None):
    """The plan file <cfg>/plans/<slug>.md (on the profile profile_key, else
    any), or (with home) the one called slug in a project's plans folder
    (find_project_plan) where there's none or it's newer (project_wins: the
    one the plan's line shows), or None."""
    found = None
    for p in profiles:
        if profile_key and not matches_profile(p, profile_key):
            continue
        path = plan_path(p, slug)
        if path is not None and path.is_file():
            found = path
            break
    project = find_project_plan(profiles, slug, home)[0] if home is not None else None
    return project if project is not None and project_wins(project, found) else found


def task_prompt(text, plan=None, home=None, fits=None):
    """A task's first prompt: what you wrote, and the plan (a path) it's
    about, cut until fits(prompt) (fits_in_a_terminal by default)."""
    text = (text or "").strip()
    if plan is None:
        return text
    with open(plan, "rb") as f:
        data = f.read(TASK_PLAN_MAX + 1)
    body, where = data[:TASK_PLAN_MAX].decode("utf-8", "replace"), short_folder(str(plan), home)
    return fitting_plan_prompt(text, body, where, fits or fits_in_a_terminal, len(data) > TASK_PLAN_MAX)


def fits_in_a_terminal(prompt):
    """Does prompt fit in one argument once quoted for an SSH host's terminal?"""
    quoted = shlex.quote(posix(prompt_word(prompt)))  # (each quote makes a ' 4 more characters, and posix more)
    return len(quoted.encode("utf-8", "replace")) <= TASK_ARG_MAX


def fitting_plan_prompt(text, body, where, fits, cut=False):
    """plan_prompt, with the plan cut at a line's end (and saying so) until fits(prompt)."""
    while True:
        prompt = plan_prompt(text, body.rstrip() + TASK_PLAN_CUT if cut else body, where)
        if fits(prompt) or not body:
            return prompt
        shorter = body[:len(body) * 9 // 10]
        body, cut = shorter[:shorter.rfind("\n") + 1] or shorter, True  # at a line's end


def plan_prompt(text, body, where):
    """A first prompt about a plan: your text (else "Implement this plan."),
    then the plan, which is saved as where."""
    return f"{(text or '').strip() or 'Implement this plan.'}\n\nThe plan (saved as {where}):\n\n{body.strip()}\n"


def prompt_arg(prompt):
    """The prompt as an argument claude takes as its prompt, not an option
    nor, one word alone, one of its commands (`claude update`, `claude doctor`)."""
    return " " + prompt if prompt.startswith("-") or ONE_WORD.fullmatch(prompt) else prompt


def prompt_word(prompt):
    return shlex.quote(prompt_arg(prompt))


# What every login shell (sh, bash, zsh, fish, csh, tcsh) leaves as it is in
# a single-quoted word, and sh in a double-quoted one (not {: a Mac's sh, bash 3.2, makes two commands of the {a,b} in posix's)
POSIX_PLAIN = frozenset("ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789 +,-./:;=?@_^~#&|<>()[]}*")


def posix(command):
    """command for an SSH host's login shell, run by sh: the commands the
    widget builds (`cd … 2>/dev/null; VAR=… claude …`) are POSIX shell, and
    the login shell may be fish or csh, which read a single-quoted word their
    own way (fish: a backslash before another or a '; csh: no newline,
    !history). So it goes as one word with none of that in it: sh's printf
    makes the characters other than POSIX_PLAIN from octal escapes."""
    data = command.encode()
    if all(chr(b) in POSIX_PLAIN for b in data) and not command.startswith("-"):
        return "sh -c " + shlex.quote(command)
    escaped = "".join(chr(b) if chr(b) in POSIX_PLAIN and (i or b != ord("-")) else "\\%03o" % b
                      for i, b in enumerate(data))
    return "sh -c " + shlex.quote('eval "$(printf "%s")"' % escaped)


def task_command(profile, prompt, home=None, claude="claude", options=()):
    """Shell command starting a chat on this profile with prompt sent as its first message."""
    return f"{new_chat_command(profile, home, claude, options)} {prompt_word(prompt)}"


UNTRUSTED = "Claude doesn't trust "   # (how start_background says it: a folder Claude hasn't been told it may trust)


def untrusted(profile, folder, home=None):
    """Why a background chat can't run in folder on profile (Claude
    doesn't trust it yet, and can't ask there), or None."""
    home = home or Path.home()
    if folder_trusted(profile, folder, home):
        return None
    if Path(folder) == home:   # (never kept: a chat started there in a terminal once changes nothing)
        return (f"{UNTRUSTED}your home folder for good: it asks each time it starts there, and a background chat can't "
                "ask. Use a terminal for a chat there, or pick a project folder")
    return (f"{UNTRUSTED}{short_folder(folder, home)} yet, and a background chat can't ask: start a chat there "
            "in a terminal once (Claude asks whether you trust it), or pick a project folder")


def background_unready(profile, folder, home, claude="claude"):
    """Why `claude --bg` can't start in folder on profile, or None: the
    folder is gone, Claude doesn't trust it (and can't ask there), or there's
    no claude command, or one too old. It starts nothing: a caller that ends
    a chat's Claude for it to go on there asks first, so none is ended for
    nothing."""
    if not os.path.isdir(folder):
        return f"The folder {short_folder(folder, home)} isn't there"
    why = untrusted(profile, folder, home)
    if why:
        return why
    if claude_missing(claude):
        return no_claude()
    version = claude_version(claude, user_environ().get("PATH"))
    return claude_too_old(version, claude) if version and version_key(version) < BG_FROM else None


def start_background(profile, folder, prompt, home=None, claude="claude", wait=BACKGROUND_WAIT, prefix=(),
                     resume=None, options=(), notes=None):
    """Start a background session on this profile in folder, with prompt:
    (ok, message, its short id or None); ok None: claude gave no answer in
    time, so nobody knows whether it started. prefix: words claude runs behind,
    e.g. systemd-run's, so a background service it starts lives on its own
    (not in the widget's group of processes, which a restart of the desktop
    shell ends: jump.scope_prefix). resume: the id of a chat it goes on
    with (claude --bg --resume: the same chat, if nothing has it open).
    options: claude's, e.g. chat_options' (going on with a chat: only
    go_on_options', else Claude would start a copy of it). notes: a list
    that gets the notes claude printed (say, that it started a copy).
    prompt None, going on with a chat (resume): woken with no message, idle
    till one comes (Claude 2.1.318: "idle — send a prompt to start")."""
    import subprocess
    home = home or Path.home()
    if prompt is None and not resume or prompt is not None and not prompt.strip():
        return False, "Write what Claude should do first", None
    why = background_unready(profile, folder, home, claude)
    if why:
        return False, why, None
    try:
        claude = program_for_you(claude)
    except OSError as exc:
        return False, f"Couldn't run claude: {not_run(exc)}", None
    env = {k: v for k, v in user_environ().items() if k not in SESSION_ENV and k != NO_AGENT_VIEW}
    value = config_dir_value(profile, home, for_job=True)  # through the service's own name
    if value is None:
        env.pop("CLAUDE_CONFIG_DIR", None)
    else:
        env["CLAUDE_CONFIG_DIR"] = value
    folder_bin = os.path.dirname(claude)
    if folder_bin and os.path.isfile(os.path.join(folder_bin, "node")):
        env["PATH"] = folder_bin + os.pathsep + env.get("PATH", "")
    argv = [*prefix, claude, "--bg", *(["--resume", resume] if resume else []), *options,
            *([prompt_arg(prompt)] if prompt is not None else [])]
    try:
        # (yours, also for the background service it may start, which every later background chat comes from)
        with your_umask():
            r = subprocess.run(argv, cwd=folder, env=env, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE,
                               stderr=subprocess.PIPE, timeout=wait)
    except OSError as exc:
        return False, f"Couldn't run claude: {not_run(exc)}", None
    except subprocess.TimeoutExpired:
        return None, NO_BG_ANSWER, None
    out = (r.stdout or b"").decode("utf-8", "replace")
    err = (r.stderr or b"").decode("utf-8", "replace")
    if r.returncode != 0:
        lines = [l.strip() for l in (err + "\n" + out).splitlines() if l.strip()]
        return False, lines[-1] if lines else f"claude --bg failed (exit code {r.returncode})", None
    found = SHORT_ID.findall(out)
    job = found[-1] if found else None
    if notes is not None:
        notes.extend(l.strip() for l in err.splitlines() if l.strip().startswith("note:"))
    return True, (f"Started in the background on {profile.label}" + (f" ({job})" if job else "")), job


def run_task(home, extra_dirs, background, folder, profile_key, text, plan_slug=None, plan_profile=None,
             claude=None, model=None, effort=None, mode=None):
    """A task on the profile profile_key in folder (here or on an SSH host,
    --start-task / --task-command), with that model, effort and permission
    mode: started in
    the background, or the shell command that starts it in a terminal.
    {"ok", "message", "id" | "command"}; "maybe": nobody knows whether it
    started."""
    profiles = discover_profiles(home, extra_dirs)
    profile = next((p for p in profiles if matches_profile(p, profile_key)), None)
    if profile is None:
        return {"ok": False, "message": f"No Claude profile called {profile_key}"}
    options = chat_options(model, effort, mode) + picture_options(home, text)
    plan = None
    if plan_slug:
        plan = find_plan(profiles, plan_slug, plan_profile, home)
        if plan is None:
            return {"ok": False, "message": "That plan isn't there anymore"}
    prompt = task_prompt(text, plan, home)
    folder = folder if isinstance(folder, str) and folder.startswith("/") else str(home)
    claude = claude or find_claude(home, ask_shell=True)
    if background:
        ok, message, job = start_background(profile, folder, prompt, home, claude, options=options)
        return may_have_started(message) if ok is None else {"ok": ok, "message": message, "id": job}
    command = (task_command(profile, prompt, home, claude, options) if prompt
               else new_chat_command(profile, home, claude, options))
    return {"ok": True, "message": "", "command": in_folder(folder, command)}


CONTINUE_PROMPT = "The usage limit has reset: go on where you stopped."
# What's said when nobody knows whether it went (what: who gave no answer; there: " there", on a host)
MAY_HAVE_STARTED = "{what}: the chat may have started{there}, so look for it in the list before you send it again"
MAY_HAVE_GONE = "{what}: your message may have been sent{there}, so look at the chat before you send it again"
MAY_HAVE_GONE_ON = "{what}: it may have gone on{there}, so look at the chat before you start it again"


def may_have_started(what, there=""):
    """A new chat's answer when nobody knows whether it started."""
    return {"ok": False, "maybe": True, "message": MAY_HAVE_STARTED.format(what=what, there=there)}


def may_have_gone_on(what, text, there=""):
    """A go-on's answer when nobody knows whether it went (text: your message, if it had one)."""
    said = MAY_HAVE_GONE if (text or "").strip() not in ("", RETRY_PROMPT) else MAY_HAVE_GONE_ON
    return {"ok": False, "maybe": True, "message": said.format(what=what, there=there)}


# The permission modes a chat goes on in, as it was. Not bypassPermissions:
# Claude refuses to start a background session in it unless you accepted it
# in a way it counts (and a go-on that doesn't start is worse than one that
# asks before it acts).
GO_ON_MODES = ("default", "manual", "acceptEdits", "plan", "auto", "dontAsk")


def go_on_options(mode, model=None, effort=None):
    """claude's options for going on with a chat in the background (claude
    --bg --resume) as a background session of its own: its permission mode,
    model and reasoning effort (None: not known), so that session saves them
    (respawnFlags) and goes on with them each time it's woken. With none,
    the first go-on keeps the chat's mode, but the session saves only the
    model the account's settings name, and a later wake comes back in
    Claude's default mode and effort. Not for a background session of it
    that's there and settled: Claude wakes that one with the options it
    saved, and any given here would start a copy of it."""
    mode = "default" if mode == "manual" else mode
    return (["--permission-mode", mode] if mode in GO_ON_MODES else []) + chat_options(model, effort)


SAVED_OPTIONS = {"--permission-mode": "mode", "--model": "model", "-m": "model", "--effort": "effort"}


def saved_flags(flags):
    """{"mode", "model", "effort"}: those a background job's saved options
    (its state.json's respawnFlags, what Claude wakes it with) name."""
    found = {}
    if not isinstance(flags, list):
        return found
    for i, flag in enumerate(flags):
        name, eq, value = flag.partition("=") if isinstance(flag, str) else ("", "", "")
        if name not in SAVED_OPTIONS:
            continue
        if not eq:
            value = flags[i + 1] if i + 1 < len(flags) and isinstance(flags[i + 1], str) else ""
        if value and not value.startswith("-"):
            found[SAVED_OPTIONS[name]] = value
    return found


def chat_model(home, profile, chat_id, path=None):
    """(model, effort) a chat last ran on, each None when not known: the
    model of its last reply (path: its transcript), e.g. "claude-opus-5-5",
    as its newest status-line snapshot names it if that's the same model (it
    may say which context window, [1m]); the effort as that snapshot names
    it (where its row's tag takes it from: attach_snapshot). One moved to
    this account that hasn't run here since: as it ran before (what the move
    noted: note_moved_account)."""
    model, effort = last_model(path) if path is not None else None, None
    snaps = snapshot_paths(cache_dir(home) / "statusline", profile, [chat_id])
    note = load_moved_accounts(cache_dir(home)).get(chat_id)
    if note and note["profile"] == profile.key and note["ran"] and not (snaps and snaps[0][0] * 1000 > note["at"]):
        named, effort, snaps = note["ran"].get("model"), note["ran"].get("effort"), []
        if named and (model is None or named.split("[")[0] == model):
            model = named
    for _, snap_path in snaps:
        snap = own_json(snap_path)
        if isinstance(snap, dict):
            part = lambda key: snap.get(key) if isinstance(snap.get(key), dict) else {}
            named, effort = part("model").get("id"), part("effort").get("level")
            if isinstance(named, str) and (model is None or named.split("[")[0] == model):
                model = named
            break
    return (model if isinstance(model, str) and MODEL_NAME.match(model) else None,
            effort if effort in EFFORT_LEVELS + (ULTRACODE,) else None)


def last_model(path):
    """The model of a chat's last reply (not a stand-in like <synthetic>), or None."""
    try:
        size = path.stat().st_size
    except (OSError, AttributeError):
        return None
    nbytes = PEEK_TAIL_BYTES
    while True:
        for e in tail_entries(path, size, nbytes):
            msg = e.get("message") if isinstance(e.get("message"), dict) else {}
            if e["type"] == "assistant" and not e.get("isSidechain") and model_label(msg.get("model")):
                return msg["model"]
        if nbytes >= size or nbytes >= PEEK_TAIL_MAX:
            return None
        nbytes *= 4


def replace_options(flags, model=None, effort=None, mode=None):
    """claude's options (a job's respawnFlags) with the model, effort and
    permission mode given in place of the ones they name (None: as they
    are; "": none, so Claude's default)."""
    drop = ({"--model", "-m"} if model is not None else set()) | ({"--effort"} if effort is not None else set()) \
        | ({"--permission-mode"} if mode is not None else set())
    out, i = [], 0
    while i < len(flags):
        name = flags[i].partition("=")[0] if isinstance(flags[i], str) else ""
        if name in drop:
            i += 1 if "=" in flags[i] else 2
            continue
        out.append(flags[i])
        i += 1
    return out + chat_options(model or None, effort or None, mode or None)


# A model, effort or permission mode picked in Talpy Chat (a mode: from its
# tag) for a chat with no background job of its own (it last ran in a
# terminal, now closed: chatpick.py): its next wake from here goes on with
# them (go_on_with), and its job has them from then on
PICKED_FILE = "chat-options.json"
PICKED_KEYS = ("model", "effort", "mode")


def picked_options(home, chat_id):
    """{"model"?, "effort"?, "mode"?} picked for a chat's next wake, or {}."""
    data = read_json(state_dir(cache_dir(home)) / PICKED_FILE)
    got = data.get(chat_id) if isinstance(data, dict) else None
    return {k: v for k, v in got.items() if k in PICKED_KEYS and isinstance(v, str)} \
        if isinstance(got, dict) else {}


def keep_picked(home, chat_id, model=None, effort=None, drop=False, mode=None):
    """Keep a chat's picked model, effort and permission mode (None: as they
    are; "": Claude's default) for its next wake, or drop them (it woke with
    them)."""
    path = state_dir(cache_dir(home)) / PICKED_FILE
    data = read_json(path)
    data = data if isinstance(data, dict) else {}
    if drop:
        if chat_id not in data:
            return
        data.pop(chat_id)
    else:
        now = dict(data[chat_id]) if isinstance(data.get(chat_id), dict) else {}
        now.update({k: v for k, v in (("model", model), ("effort", effort), ("mode", mode)) if v is not None})
        data[chat_id] = dict(now, at=int(time.time() * 1000))
    write_json_atomic(path, data, private=True)


def has_settings_flag(flags):
    """Do claude's options name settings of their own (--settings)?"""
    return any(f == "--settings" or f.startswith("--settings=") for f in flags if isinstance(f, str))


def hook_settings(flags):
    """The settings of its own (--settings) a background job's saved options
    (respawnFlags) give it when they're Talpy Chat's permission hook for it
    (they name PERMISSION_HOOK_FILE), or None: a copy Claude makes of that
    chat is given them too, so its prompts still reach Talpy Chat. Settings
    of your own aren't carried."""
    if not isinstance(flags, list):
        return None
    for i, flag in enumerate(flags):
        if not isinstance(flag, str):
            continue
        name, eq, value = flag.partition("=")
        if name != "--settings":
            continue
        if not eq:
            value = flags[i + 1] if i + 1 < len(flags) and isinstance(flags[i + 1], str) else ""
        if PERMISSION_HOOK_FILE in value:
            return value
    return None


def saved_options(state_path, chat_id, mode, model, effort, settings=None, over=False):
    """Have a chat's background job (its state.json) wake in its permission
    mode, on its model and effort: those its saved options (respawnFlags)
    lack are added (a copy Claude made of a chat saves only the model its
    account's settings name, though it runs in the chat's mode), as Claude
    adds them itself on a mode change, /model and /effort in it; the ones it
    has are its own and stay. settings: settings of its own (claude
    --settings, JSON: Talpy Chat's permission hook for it), added when it has
    none. over: those given are in place of its own (the job of an account the
    chat was moved back to, or that shares it: it has run elsewhere since). Only while it's
    settled (no process has it) and in the shape it should have. Whether its
    options carry them now."""
    job = read_json(state_path)
    flags = job.get("respawnFlags") if isinstance(job, dict) and job.get("sessionId") == chat_id else None
    if not isinstance(flags, list) or not all(isinstance(f, str) for f in flags):
        return False
    was = flags
    mode = "default" if mode == "manual" else mode
    if over:
        own = saved_flags(flags)
        flags = replace_options(flags, *(v if v != own.get(k, v) else None for k, v in
                                         (("model", model), ("effort", effort), ("mode", mode if mode in GO_ON_MODES else None))))
    have = saved_flags(flags)
    add = (["--permission-mode", mode] if mode in GO_ON_MODES and "mode" not in have else []) \
        + chat_options(None if "model" in have else model, None if "effort" in have else effort) \
        + (["--settings", settings] if settings and not has_settings_flag(flags) else [])
    if flags + add != was:
        try:
            write_atomic(state_path, json.dumps(dict(job, respawnFlags=flags + add)).encode("utf-8"))
        except OSError:
            return False
    return True


WAKE_WAIT = 8  # seconds a wake that waited for another one gives that one's session to show
_WAKES = {}  # (chat id, thread) -> how many times that thread holds wake_lock for it


@contextlib.contextmanager
def wake_lock(home, chat_id):
    """One wake of a chat at a time: claude --bg --resume while another
    wake's session isn't listed yet, or is held by Claude's background
    service, starts a copy (Talpy Chat's window in Plasma and its tab in VS
    Code sending to one stopped chat within a second or two, Keep going, a
    queued go-on). An flock on <state>/wake-<chat id>.lock around the wake
    (pane.py send, continue_chat), which the thread holding it takes again
    without waiting (send's continue_chat). Yields whether it waited for
    another: that one may just have woken the chat, so the caller looks for
    its session first (wake_settle) and replies to it. No lock (nothing
    waits) when its file can't be made, or for what isn't a chat id."""
    import threading
    key = (chat_id, threading.get_ident())
    if _WAKES.get(key) or not valid_id(chat_id or "") or len(chat_id) < 36:
        _WAKES[key] = _WAKES.get(key, 0) + 1
        try:
            yield False
        finally:
            _WAKES[key] -= 1
            if not _WAKES[key]:
                del _WAKES[key]
        return
    fd = None
    try:
        state = state_dir(cache_dir(home))
        private_dir(state)
        fd = os.open(str(state / f"wake-{chat_id}.lock"), os.O_CREAT | os.O_RDWR | getattr(os, "O_CLOEXEC", 0), 0o600)
    except OSError:
        pass
    waited = False
    if fd is not None:
        try:
            fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except OSError:
            waited = True
            fcntl.flock(fd, fcntl.LOCK_EX)
    _WAKES[key] = 1
    try:
        yield waited
    finally:
        del _WAKES[key]
        if fd is not None:
            os.close(fd)  # (lets go of the lock; the file stays, a few bytes a chat, as the hook's requests do)


def wake_settle(home, extra_dirs, chat_id, wait=WAKE_WAIT):
    """After waiting for another wake of a chat (wake_lock): wait (at most
    wait seconds) for a session that has it open to be listed, as Claude
    lists a chat it just woke a moment after claude --bg answers. Whether
    one is."""
    deadline = time.time() + wait
    profiles = discover_profiles(home, extra_dirs)
    while True:
        if any(e.get("sessionId") == chat_id and not e.get("spare") for e, _, _ in live_entries_all(profiles, unsure=True)):
            return True
        if time.time() >= deadline:
            return False
        time.sleep(0.1)


def continue_chat(home, extra_dirs, profile_key, chat_id, folder=None, text="", claude=None, prefix=(),
                  wait=None, force=False, ends_at=None, settings=None, branch=False, newest=None):
    """Go on with a chat a usage limit stopped, now that the limit has reset
    (a queued one: jump.py --start-queued; here or on an SSH host,
    --continue-chat): in the background on its account, with text (else
    CONTINUE_PROMPT) as your next message, in its permission mode, on its
    model and effort (go_on_options). A background session that has it
    open idle (or whose turn the limit ended, at work on its background
    commands alone) takes the message in where it is (reply_to_background):
    a terminal that shows it stays on it. Else a session that has it open
    idle ends first (end_for_handover), then claude --bg --resume goes on
    with the same chat, once Claude's background service has let go of it.
    {"ok", "message", "id"}; ok with no message when it went on
    already (its newest turn isn't the limit's any more): nothing to do;
    "maybe": nobody knows whether it went on, so it isn't tried again here.
    force: go on whatever its newest turn (a chat that keeps going whose turn
    broke off, or that the usage cap stopped). newest (ms, by this
    machine's clock): only while nothing newer than its turn of that time
    came and it isn't starting: else there's nothing to do (one tried
    again after a go-on nobody knows of, own_go_on).
    ends_at (ms): a session whose turn the limit ended but that's at work on
    its background commands (background_work) is waited for until then:
    {"ok": False, "waits": True, "commands", "endsAt"}; from then on they're
    ended first (end_background_work), and its answer names them ("ended").
    settings: settings of its own it goes on with (claude --settings, JSON:
    Talpy Chat's permission hook for it), unless its background job has some
    already: written into the job's saved options when it's woken (any
    option given would start a copy), else given. None given, a copy Claude
    makes of it gets the hook its job saved (hook_settings).
    branch: a chat open in VS Code's Claude panel goes on as a copy. The
    panel takes no message from outside and isn't ended here, so claude
    --bg --resume makes Claude branch the chat, as it does for any chat
    another process has open; the panel keeps the original, and the copy
    is answer["chat"].
    One wake of a chat at a time (wake_lock): one that came while another
    woke it waits for that one's session (wake_settle), and takes the
    message in there or leaves it at work."""
    with wake_lock(home, chat_id) as waited:
        if waited:
            wake_settle(home, extra_dirs, chat_id)
        return go_on_with(home, extra_dirs, profile_key, chat_id, folder, text, claude, prefix, wait, force,
                          ends_at, settings, branch, newest)


def go_on_with(home, extra_dirs, profile_key, chat_id, folder, text, claude, prefix, wait, force, ends_at,
               settings, branch=False, newest=None):
    """continue_chat's go-on, under its lock."""
    profiles = discover_profiles(home, extra_dirs)
    profile = next((p for p in profiles if matches_profile(p, profile_key)), None)
    if profile is None:
        return {"ok": False, "message": f"No Claude profile called {profile_key}"}
    profile = account_of(home, profiles, chat_id, profile)
    # (Claude moved it to the background under a new id: it goes on there, never as the old id
    # again, which would be a second copy of the conversation at work)
    now_id = continuation(home, extra_dirs, profile.key, chat_id)
    moved, chat_id = now_id != chat_id, now_id
    if moved:
        profile = next((p for p in [profile] + profiles if transcript_path(p, chat_id) is not None), profile)
    path = transcript_path(profile, chat_id)
    if path is None:
        return {"ok": False, "message": "That chat isn't on this account anymore"}
    peek = chat_peek(path) or {}
    limited = (peek.get("stopped") or {}).get("kind") == "limit"
    if not force and not limited:
        return {"ok": True, "message": ""}
    if newest is not None and (((last_turn(path) or {}).get("at") or 0) > newest
                               or job_starting(profiles, chat_id, time.time() * 1000)):
        return {"ok": True, "message": ""}  # (something came since, or is about to: nothing to do)
    if moved and not limited and any(
            e.get("sessionId") == chat_id and session_state(e) in ("working", "waiting")
            for e, _, _ in live_entries_all(profiles, unsure=True)):
        return {"ok": True, "message": ""}  # (where it moved to, it's at work: nothing to do)
    # (its newest entries name none: a chat in the Claude Code panel names it at its first prompt only)
    mode = peek.get("mode") or scan_mode(path, file_size(path))
    if not (isinstance(folder, str) and os.path.isdir(folder)):
        folder = chat_folder(path) or str(home)
    claude = claude or find_claude(home, ask_shell=True)
    prompt = (text or "").strip() or CONTINUE_PROMPT
    # (a background session that has it open takes the message in, as `claude agents` answers one: it goes
    # on where it is, its background commands too, and a terminal attached to it isn't ended. Not one
    # that asks you something, or at work on more than the background commands a limit left running)
    live = live_background(profiles, chat_id, profile)
    if live is not None and (session_state(live[0]) == "idle" or limited and session_state(live[0]) == "working"):
        entry, runs_on = live
        ok, why = reply_to_background(runs_on, entry["jobId"], prompt)
        if ok:
            return {"ok": True, "message": f"Went on in its background chat on {runs_on.label} ({entry['jobId']})",
                    "id": entry["jobId"]}
        if ok is None:   # (never ended and started again with it, which would send it twice)
            return may_have_gone_on(why, text)
    # (branch: open in VS Code's Claude panel, which keeps it; Claude goes on with a copy)
    in_panel = branch and any(e.get("entrypoint") == "claude-vscode" for e, _ in open_chats(profiles, chat_id, profile))
    twice = None if in_panel else open_twice(profiles, chat_id)
    if twice:
        return {"ok": False, "message": twice}
    # (what would keep it from going on said before anything is ended for it)
    why = background_unready(profile, folder, home, claude)
    if why:
        return {"ok": False, "message": why, **({"trust": folder} if why.startswith(UNTRUSTED) else {})}
    busy = background_work(profiles, chat_id) if limited and ends_at is not None and not in_panel else None
    if busy is not None:
        entry, runs_on, commands = busy
        if time.time() * 1000 < ends_at:
            return {"ok": False, "waits": True, "commands": commands, "endsAt": int(ends_at),
                    "message": "It waits for its background commands to finish"}
        ok, message = end_background_work(home, entry, runs_on, claude)
        if not ok:
            return {"ok": False, "message": f"Couldn't end its background commands: {message}"}
    elif not in_panel:
        ok, message = end_for_handover(home, profiles, chat_id, claude)
        if not ok:
            return {"ok": False, "message": message}
    # (claude --bg --resume starts a copy while a process still has the chat open, or while Claude's
    # background service still holds its session: the one it would wake, and the one that was stopped)
    state = profile.path / "jobs" / chat_id[:8] / "state.json"
    record = read_json(state)
    saved = record.get("daemonShort") if isinstance(record, dict) else None
    shorts = {chat_id[:8]} | {s for s in (saved, live[0]["jobId"] if live else None) if valid_id(s)}
    services = [profile] + ([live[1]] if live and live[1] is not profile else [])
    held = lambda: bool(open_chats(profiles, chat_id, unsure=True)) or daemon_holds(services, sorted(shorts))
    deadline = time.time() + (0 if in_panel else END_WAIT if wait is None else wait)   # (the panel never lets go)
    holding = held()
    while holding is not False and time.time() < deadline:   # (None: its service doesn't say; asked again)
        time.sleep(0.2)
        holding = held()
    settled = not holding
    # The options a background job of it saved (respawnFlags) are its own (Claude rewrites them on
    # a mode change, /model and /effort in it): they win, and its transcript and status line only
    # fill in what they lack. A job of it that's settled is woken with them, given none here (any
    # would start a copy), once what they lack is added to them (saved_options: a copy Claude made
    # saved only the model the settings name, and woken with that it comes back in the default
    # mode and effort). One still held after the wait, or another chat's under its short id, is
    # copied by Claude whatever is given: the copy is given the job's own (and a picture your
    # message names can be opened then).
    # A chat on several accounts goes on as it last ran on any of them: that one's options come before
    # the ones this account's job saved when it was here before (ran_last).
    own_job = isinstance(record, dict) and record.get("sessionId") == chat_id
    ran = ran_last(home, profiles, chat_id, profile) or ran_with(home, profile, chat_id)
    mode, model, effort = ran["mode"] or mode, ran["model"], ran["effort"]
    # (a model, effort or mode you picked for it while it had no job of its own: "" is Claude's default)
    picked = picked_options(home, chat_id)
    if "model" in picked:
        model = picked["model"] or None
    if "effort" in picked:
        effort = picked["effort"] or None
    if picked.get("mode"):
        mode = picked["mode"]
    wakes = own_job and settled
    if settings is None and own_job and not wakes:
        settings = hook_settings(record.get("respawnFlags"))   # (a copy of a chat Talpy Chat hooked keeps the hook)
    carried = not wakes or not (mode or model or effort or settings) \
        or saved_options(state, chat_id, mode, model, effort, settings, over=True)
    options = [] if wakes else go_on_options(mode, model, effort) + (["--settings", settings] if settings else []) \
        + picture_options(home, text)
    notes, copied_to = [], None
    ok, message, job = start_background(profile, folder, prompt, home, claude, prefix=prefix, resume=chat_id,
                                        options=options, notes=notes)
    if ok and picked:
        keep_picked(home, chat_id, drop=True)   # (they're in its job now)
    if ok:
        named = (model_label(model) or (model.capitalize() if model.isalpha() else model)) if model else None
        how = " · ".join(w for w in (named, effort) if w) if carried else ""
        message = f"Went on in the background on {profile.label}" + (f" ({how})" if how else f" ({job})" if job else "")
        if not carried:
            message += ", with the model and effort Claude saved for it"
        said = any("started a copy" in n for n in notes)
        if job and not chat_id.startswith(job):
            # (a job that isn't the chat's own: Claude's copy, whose record names the copy's chat, waited for when
            # Claude said it started one; Talpy Chat goes on with that one)
            copy = job_chat(profile, job, PANEL_COPY_WAIT_S if in_panel else JOB_RECORD_WAIT_S if said else 0)
            copied_to = copy if copy and copy != chat_id else None
        if job and (said or copied_to):
            # (still held after the wait, or its job ended a moment too late: the latter's copy runs
            # in its mode, but saved only the model; its next go-on adds the rest, saved_options)
            message += f", as a copy ({job})"
    answer = may_have_gone_on(message, text) if ok is None else {"ok": ok, "message": message, "id": job}
    if ok and copied_to:
        answer["chat"] = copied_to   # (the copy: Talpy Chat goes on with it, so the next message isn't copied again)
    if ok and branch:
        answer["branched"] = bool(in_panel or said or copied_to)   # (else the panel had let go of it: the chat itself)
    if not ok and message.startswith(UNTRUSTED):
        answer["trust"] = folder   # (the folder it'd go on in: Talpy Chat asks whether you trust it, pane.trust_ask)
    if busy is not None:
        answer["ended"] = busy[2]
    return answer


def plan_markdown(home, extra_dirs, slug, profile_key=None):
    """{"ok", "title", "markdown", "path"} of a plan (--plan-text, for an SSH
    host's plan opened here)."""
    path = find_plan(discover_profiles(home, extra_dirs), slug, profile_key, home)
    if path is None:
        return {"ok": False, "message": "That plan isn't there anymore"}
    with open(path, "rb") as f:
        markdown = f.read(TASK_PLAN_MAX * 10).decode("utf-8", "replace")
    return {"ok": True, "message": "", "title": plan_title(path) or slug, "markdown": markdown, "path": str(path),
            "where": short_folder(str(path), home)}


# ---------------------------------------------------------------- stopping and interrupting chats
#
# A chat with a process of its own (in a terminal, or in VS Code's Claude
# panel) can be stopped from the widget, whatever it's doing; one in tmux can
# be interrupted too.
#
# Stopping: Claude gets the signal its own host would send and shuts down
# cleanly. In a terminal that's SIGTERM, as when the terminal closes: the
# current step is cut off, the terminal stays open, and `claude --resume`
# reopens the chat. VS Code's panel runs Claude in print mode, where SIGINT
# cancels the turn and exits with code 0: the panel takes that like its own
# stop button (the tab says "Interrupted") and starts Claude again with the
# next message; SIGTERM would show an error there. Commands it was running
# that outlive it are ended too (the panel's Claude leaves them behind), and
# a Claude that hangs on is killed after END_WAIT seconds.
#
# Interrupting (tmux only): Ctrl+C, sent to its pane as if pressed there,
# which does what the stop button of VS Code's Claude tab does: the turn stops
# and so do its subagents, background ones too (Esc would leave those
# running), while the chat stays open, a draft you typed included. Other
# terminals take no input from outside.

END_WAIT = 10  # seconds Claude gets to shut down before it's killed
LEFTOVER_WAIT = 3  # seconds its leftover commands get after SIGTERM


def process_gone(entry):
    """Has the session's process exited (an unreaped zombie counts: is_alive)?"""
    return not is_alive(entry)


def process_tree(pid):
    """[(pid, start time)] of every process below pid."""
    children = {}
    try:
        names = [n for n in os.listdir("/proc") if n.isdigit()]
    except OSError:
        return []
    for name in names:
        try:
            with open(f"/proc/{name}/stat", encoding="utf-8", errors="replace") as f:
                stat = f.read()
            fields = stat[stat.rfind(")") + 2:].split()
            children.setdefault(int(fields[1]), []).append((int(name), fields[19]))
        except (OSError, ValueError, IndexError):
            continue
    found, todo = [], [pid]
    while todo:
        for child in children.get(todo.pop(), []):
            found.append(child)
            todo.append(child[0])
    return found


def end_leftovers(tree, wait=LEFTOVER_WAIT):
    """End what's left of a stopped chat's processes (same pid and start time
    as before, so never a newcomer with a reused pid): SIGTERM, then SIGKILL.
    Returns how many were still running."""
    import signal
    alive = lambda: [p for p in tree if not process_gone({"pid": p[0], "procStart": p[1]})]
    left = alive()
    for pid, _ in left:
        try:
            os.kill(pid, signal.SIGTERM)
        except OSError:
            pass
    deadline = time.time() + wait
    while alive() and time.time() < deadline:
        time.sleep(0.1)
    for pid, _ in alive():
        try:
            os.kill(pid, signal.SIGKILL)
        except OSError:
            pass
    return len(left)


def stop_chat(entry, busy_ok=False, wait=END_WAIT, path=None):
    """Stop the process of a chat (see above): (ok, message). Unless busy_ok
    (you were told it's working or waiting), only an idle one: a chat that got
    back to work since you asked isn't touched. path: its transcript, where
    one a usage limit stopped counts as idle too, as its row says it
    (limit_ended): what it runs in the background ends with it."""
    import signal
    if entry.get("kind") != "interactive":
        return False, "Only chats in a terminal or in VS Code can be stopped this way"
    state = session_state(entry)
    if not busy_ok and state != "idle" and not (path is not None and limit_ended(entry, None, chat_peek(path))):
        return False, ("It's working again" if state == "working" else "It's waiting for you now") + ", so it wasn't stopped"
    sig = signal.SIGINT if entry.get("entrypoint") == "claude-vscode" else signal.SIGTERM
    return end_process(entry, sig, wait, "Stopped; the chat is kept",
                       f"It hadn't quit after {wait} s, so it was killed; the chat is kept")


def end_process(entry, sig, wait, stopped, killed_words):
    """End a session's process: sig, a kill if it hasn't quit after wait
    seconds, then the commands it leaves behind. (ok, message): stopped or
    killed_words, and the commands ended."""
    import signal
    if process_gone(entry):
        return True, "It had quit already"
    tree = process_tree(entry["pid"])
    try:
        os.kill(entry["pid"], sig)
    except ProcessLookupError:
        return True, "It had quit already"
    except OSError as exc:
        return False, f"Couldn't stop it: {exc}"
    deadline = time.time() + wait
    while not process_gone(entry) and time.time() < deadline:
        time.sleep(0.1)
    killed = not process_gone(entry)
    if killed:  # checked again just before: the pid mustn't be someone else's by now
        try:
            os.kill(entry["pid"], signal.SIGKILL)
        except OSError:
            pass
    leftovers = end_leftovers(tree)
    message = killed_words if killed else stopped
    if leftovers:
        message += f" (and {leftovers} command{'s' if leftovers > 1 else ''} it was running ended)"
    return True, message


def tmux_socket(pid):
    """The socket of the tmux server a process runs under ($TMUX), or None."""
    try:
        with open(f"/proc/{pid}/environ", "rb") as f:
            env = f.read().split(b"\0")
    except OSError:
        return None
    value = next((e[5:].decode(errors="replace") for e in env if e.startswith(b"TMUX=")), "")
    socket = value.split(",", 1)[0]
    return socket if socket.startswith("/") else None


def parent_pid(pid):
    try:
        with open(f"/proc/{pid}/stat", encoding="utf-8", errors="replace") as f:
            stat = f.read()
        return int(stat[stat.rfind(")") + 2:].split()[1])
    except (OSError, ValueError, IndexError):
        return 0


def is_vscode_terminal_host(pid):
    """Is pid VS Code's terminal host: one of VS Code's own processes on a
    desktop, `node … --type=ptyHost` in the VS Code server of a host that a
    Remote-SSH window works on?"""
    try:
        with open(f"/proc/{pid}/comm", encoding="utf-8", errors="replace") as f:
            if f.read().strip() in {c for c, _ in VSCODE_APPS}:
                return True
        with open(f"/proc/{pid}/cmdline", "rb") as f:
            return b"--type=ptyHost" in f.read().split(b"\0")
    except OSError:
        return False


def vscode_terminal(pid):
    """The process a VS Code terminal started, that pid runs under, or None
    when it runs in no VS Code terminal. VS Code's extensions know a terminal
    by that process (its processId), so the Talpy Den extension can bring
    the chat's terminal up, even with the panel closed."""
    child, seen = None, set()
    while isinstance(pid, int) and pid > 1 and pid not in seen and len(seen) < 64:
        if child is not None and is_vscode_terminal_host(pid):
            return child
        seen.add(pid)
        child, pid = pid, parent_pid(pid)
    return None


# The terminal a chat runs in, by name (the chat pane's tag says it): its
# process name (the first 15 characters) -> its name
TERMINAL_NAMES = {
    "konsole": "Konsole", "yakuake": "Yakuake", "kitty": "kitty", "wezterm-gui": "WezTerm", "wezterm-mux-ser": "WezTerm",
    "gnome-terminal-": "GNOME Terminal", "ptyxis-agent": "Ptyxis", "ptyxis": "Ptyxis", "kgx": "Console",
    "alacritty": "Alacritty", "foot": "foot", "footclient": "foot", "ghostty": "Ghostty", "xterm": "xterm",
    "uxterm": "xterm", "urxvt": "urxvt", "urxvtd": "urxvt", "rxvt": "rxvt", "st": "st", "tilix": "Tilix",
    "terminator": "Terminator", "xfce4-terminal": "Xfce Terminal", "mate-terminal": "MATE Terminal",
    "lxterminal": "LXTerminal", "qterminal": "QTerminal", "terminology": "Terminology", "deepin-terminal": "Deepin Terminal",
    "cool-retro-term": "Cool Retro Term", "tabby": "Tabby", "hyper": "Hyper", "rio": "Rio", "contour": "Contour",
    "warp": "Warp", "blackbox": "Black Box", "screen": "GNU screen", "zellij": "Zellij",
}


def process_name(pid):
    try:
        with open(f"/proc/{pid}/comm", encoding="utf-8", errors="replace") as f:
            return f.read().strip()
    except OSError:
        return ""


def terminal_name(pid):
    """The name of the terminal pid runs in (Konsole, kitty, GNOME Terminal…;
    "VS Code" for a terminal of VS Code), from the processes it runs under, or
    "": none known (tmux, over SSH, a service)."""
    child, seen = None, set()
    while isinstance(pid, int) and pid > 1 and pid not in seen and len(seen) < 64:
        if child is not None and is_vscode_terminal_host(pid):
            return "VS Code"
        comm = process_name(pid)
        if not comm:
            return ""
        if comm.startswith("tmux") or comm in ("sshd", "sshd-session"):
            return ""
        if child is not None and comm in TERMINAL_NAMES:
            return TERMINAL_NAMES[comm]
        seen.add(pid)
        child, pid = pid, parent_pid(pid)
    return ""


_attaching = [0.0, []]   # (when looked for, [(pid, what it attaches to)]): once a check


STARTING_S = 60  # how long a Claude that opens a chat may take to say so


def starting_chats(profiles):
    """{chat id: [profiles]} of the Claudes that were just started to open a chat (`claude --resume <id>`) and have no
    session file yet, by which every other look knows them: two on one chat in that moment would split it."""
    found = {}
    try:
        with open("/proc/uptime", encoding="ascii") as f:
            up = float(f.read().split()[0])
        names, tick = os.listdir("/proc"), os.sysconf("SC_CLK_TCK")
    except (OSError, ValueError, IndexError):  # (not Linux: not known)
        return found
    for name in names:
        if not name.isdigit():
            continue
        try:
            with open(f"/proc/{name}/cmdline", "rb") as f:
                argv = [a.decode(errors="replace") for a in f.read().split(b"\0")]
        except OSError:
            continue
        chats = [i for i in (a[9:] if a.startswith("--resume=") else a for a in argv) if valid_id(i)]
        # (Claude itself, or node with its cli.js: not the terminal or the shell it was started in)
        if not chats or not any(re.search(r"(^|/)(claude|cli\.js)$", a) for a in argv[:2]) and process_name(int(name)) != "claude":
            continue
        stat = proc_stat(int(name))
        if stat is None or stat[0] in ("Z", "X") or up - int(stat[1]) / tick > STARTING_S or own_session(int(name)):
            continue
        folder = process_config_dir(int(name))
        p = next((p for p in profiles if folder and str(p.real) == os.path.realpath(folder)), None)
        for chat in chats if p is not None else ():
            found.setdefault(chat, []).append(p)
    return found


def attach_clients():
    """The terminals that show a background session on this machine: [(pid,
    the session it was opened for: its id or name, or "", the title of its
    tab, or "")], looked for once a second at most. One shows it as `claude
    attach <id>`, which runs on as the agent view (`claude agents`, the
    session it was opened for in CLAUDE_AGENTS_SELECT), or as a plain
    `claude` with no session of its own (the agent view too). An agent view
    can switch to another session: where the terminal says its tab's title
    (Konsole, Yakuake, tmux), Claude Code titles the tab with that session's
    name (shown_row)."""
    if time.monotonic() - _attaching[0] < 1:
        return _attaching[1]
    found = []
    try:
        names = os.listdir("/proc")
    except OSError:
        names = []
    for name in names:
        if not name.isdigit() or process_name(int(name)) != "claude":
            continue
        pid = int(name)
        try:
            with open(f"/proc/{pid}/cmdline", "rb") as f:
                argv = [a.decode(errors="replace") for a in f.read().split(b"\0")]
        except OSError:
            continue
        sub = argv[1] if len(argv) > 1 else ""
        if sub == "attach" and len(argv) >= 3 and argv[2]:
            opened = argv[2]
        elif sub == "agents" or (sub in ("", "--continue") and not own_session(pid)):
            opened = process_environ_value(pid, "CLAUDE_AGENTS_SELECT")
        else:
            continue
        title = tab_title(pid)
        if title or opened:
            found.append((pid, opened, title))
    _attaching[0], _attaching[1] = time.monotonic(), found
    return found


def own_session(pid):
    """Is pid a chat of its own (a session file under its config folder)?"""
    folder = process_config_dir(pid)
    return bool(folder) and os.path.isfile(os.path.join(folder, "sessions", f"{pid}.json"))


TITLE_MARKS = re.compile(r"^[^\w(\[]+")   # (what Claude and the terminal put before the title: a spinner, a state, an icon)


def tab_title(pid):
    """The title of the terminal tab pid runs in, where the terminal says it
    (Konsole and Yakuake over D-Bus, tmux), without the marks before it, or ""."""
    service, session = process_environ_value(pid, "KONSOLE_DBUS_SERVICE"), process_environ_value(pid, "KONSOLE_DBUS_SESSION")
    title = ""
    try:
        import shutil
        import subprocess
        if re.fullmatch(r"[:\w.-]+", service) and re.fullmatch(r"/Sessions/\d+", session) and shutil.which("busctl"):
            r = subprocess.run(["busctl", "--user", "--json=short", "call", service, session, "org.kde.konsole.Session",
                                "title", "i", "1"], stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, timeout=2)
            if r.returncode == 0:
                title = json.loads(r.stdout.decode("utf-8", "replace"))["data"][0]
        elif tmux_socket(pid) and process_environ_value(pid, "TMUX_PANE") and shutil.which("tmux"):
            r = subprocess.run(["tmux", "-S", tmux_socket(pid), "display-message", "-p", "-t",
                                process_environ_value(pid, "TMUX_PANE"), "#{pane_title}"],
                               stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, timeout=2)
            if r.returncode == 0:
                title = r.stdout.decode("utf-8", "replace").strip()
    except (OSError, ValueError, KeyError, IndexError, TypeError, subprocess.TimeoutExpired):
        return ""
    return TITLE_MARKS.sub("", title if isinstance(title, str) else "").strip()


def process_environ_value(pid, key):
    """One variable of a process's environment (as it started), or ""."""
    try:
        with open(f"/proc/{pid}/environ", "rb") as f:
            data = f.read()
    except OSError:
        return ""
    prefix = key.encode() + b"="
    return next((e[len(prefix):].decode(errors="replace") for e in data.split(b"\0") if e.startswith(prefix)), "")


def shown_row(pid, opened, title, rows, reals):
    """The background session (of rows) a terminal shows (attach_clients),
    or None. The one it was opened for: by its id, else by its name on the
    profile it runs on (reals: profile key -> its real folder). Its tab's
    title says which one the agent view switched to, whichever profile, when
    exactly one is called that; of several with that name, the one it was
    opened for if it's one of them (else none: no guess); a title no session
    has (the terminal's own, e.g. Konsole's "%d : %n") leaves the one it was
    opened for."""
    first = None
    if opened:
        found = [r for r in rows if opened in (r.get("jobId"), r.get("sessionId"), r.get("chatId"))]
        if not found:
            here = process_config_dir(pid)
            found = [r for r in rows if r["name"] == opened and here is not None and reals.get(r["profileDir"]) == here]
        first = found[0] if len(found) == 1 else None
    named = [r for r in rows if title and r["name"] == title]
    if len(named) == 1:
        return named[0]
    if named:
        return first if any(r is first for r in named) else None
    return first


def attached_in(row, rows, clients, reals):
    """Where a background session (row, one of rows) is shown: {"in": "tmux",
    "vscode" (a VS Code terminal) or "terminal", "app": the terminal's name or
    ""}, or None: nowhere."""
    for pid, opened, title in clients:
        if shown_row(pid, opened, title, rows, reals) is not row:
            continue
        if tmux_socket(pid):
            return {"in": "tmux", "app": ""}
        app = terminal_name(pid)
        return {"in": "vscode", "app": ""} if app == "VS Code" else {"in": "terminal", "app": app}
    return None


def note_attached(groups, profiles):
    """Each running background session's "attached" (attached_in), once all
    of them are listed: a tab's title is looked up among them all."""
    rows = [s for g in groups for s in g["sessions"] if s.get("kind") == "bg"]
    if not any(s["pid"] for s in rows):
        return
    clients = attach_clients()
    reals = {p.key: p.real for p in profiles}
    for s in rows:
        if s["pid"] and clients:
            s["attached"] = attached_in(s, rows, clients, reals)


TMUX_MODE = "Its tmux pane is scrolled back, which keeps keys from Claude, and it didn't leave that: press q there, then try again"


def leave_tmux_mode(run, target):
    """Bring a chat's tmux pane out of copy mode, where a turn of the mouse
    wheel puts it (or another mode of tmux's): keys sent to it go to the mode,
    never to Claude, and tmux says they went. Before each key Talpy Den
    presses there. run(args): tmux's (ok, output). (ok, why not)"""
    for leave in (["send-keys", "-t", target, "-X", "cancel"], ["copy-mode", "-t", target, "-q"], None):  # (-q: any mode, tmux 3.2)
        ok, mode = run(["display-message", "-p", "-t", target, "#{pane_in_mode}"])
        if not ok or mode.strip() in ("", "0"):
            return ok, "" if ok else mode
        if leave:
            run(leave)
    return False, TMUX_MODE


# What Talpy Den does in the prompt of a chat in tmux, noted in its state folder while that chat's Claude runs:
# <pid>.json, what it typed there and didn't send (pane.py left_in_prompt); <pid>.sent.json, the last message it sent
# there ("said": pane.py fingerprint, "at") and its last Stop there ("stopped"), epoch ms: such a message, back in the
# prompt, is Talpy Den's to clear (pane.py stopped_message), another one isn't
TYPED_DIR = "typed"


def typed_dir(home=None):
    return state_dir(cache_dir(Path(home or Path.home()))) / TYPED_DIR


def tidy_typed(folder, old):
    """Drop TYPED_DIR's notes of a Claude that's gone, and what waits unsent longer than old seconds."""
    for file in folder.iterdir():
        pid, _, kind = file.name.partition(".")
        gone = pid.isdigit() and not pid_alive(int(pid))
        if gone or kind != "sent.json" and time.time() - file.stat().st_mtime > old:
            file.unlink()


def typed_note(entry, home=None):
    """What TYPED_DIR's note says of the last message sent and the last Stop in a chat's prompt, {} without one."""
    note = read_json(typed_dir(home) / f"{entry.get('pid')}.sent.json")
    return {k: v for k, v in note.items() if isinstance(v, str if k == "said" else int)} if isinstance(note, dict) else {}


def note_typed(entry, home=None, **what):
    """Add to that note ("said" and "at", or "stopped")."""
    try:
        folder = typed_dir(home)
        private_dir(folder)
        write_json_atomic(folder / f"{entry['pid']}.sent.json", {**typed_note(entry, home), **what}, private=True)
    except OSError:
        pass


NO_TMUX_ANSWER = "tmux didn't answer"


def tmux_failed(why):
    """What's said when a tmux command failed (why: tmux's own words, or the exception it was run with), without the
    command or where tmux has its socket."""
    if isinstance(why, OSError):
        return f"tmux didn't start: {not_run(why)}"
    return "tmux: " + re.sub(r" (?:on|to) /\S+", "", why) if isinstance(why, str) else NO_TMUX_ANSWER


def interrupt_chat(entry):
    """Interrupt a working or waiting chat in tmux: Ctrl+C in its pane, as if
    you pressed it there (the turn and its subagents stop; the chat stays).
    Only while it works: at an idle prompt a second Ctrl+C would end Claude.
    (ok, message)"""
    import shutil
    import subprocess
    pane = entry.get("tmux")
    if not isinstance(pane, str) or not pane:
        return False, "It doesn't run in tmux, so it can't be interrupted from here; stop it instead"
    state = session_state(entry)
    if state not in ("working", "waiting"):
        return False, "It isn't working anymore, so there's nothing to interrupt"
    if entry.get("status") == "shell":  # its turn is over: Claude is at its prompt
        return False, "Its turn is over (only a background command still runs), so a Ctrl+C would land at its prompt"
    tmux = shutil.which("tmux", path=os.pathsep.join([os.environ.get("PATH", ""), "/usr/bin", "/usr/local/bin", "/bin"]))
    if tmux is None:
        return False, "tmux isn't installed here"
    socket = tmux_socket(entry["pid"])
    target = pane.rsplit(".", 1)[-1] if "." in pane else pane  # its pane id, e.g. %3

    def run(args):
        try:
            r = subprocess.run([tmux, *(["-S", socket] if socket else []), *args], stdin=subprocess.DEVNULL,
                               capture_output=True, text=True, timeout=10)
        except (OSError, subprocess.TimeoutExpired) as exc:
            return False, tmux_failed(exc)
        lines = [l for l in (r.stderr + "\n" + r.stdout).splitlines() if l.strip()]
        if r.returncode != 0:
            return False, tmux_failed(lines[-1].strip() if lines else f"exit {r.returncode}")
        return True, r.stdout
    ok, said = leave_tmux_mode(run, target)
    if ok:
        ok, said = run(["send-keys", "-t", target, "C-c"])
    if not ok:
        return False, said
    note_typed(entry, stopped=int(time.time() * 1000))
    return True, "Interrupted (Ctrl+C in its tmux pane); the chat stays open there"


def find_chat_entry(home, extra_dirs, session_id, profile_key=None):
    """The live session entry of a chat with a process (terminal or VS Code),
    found by its session id and the profile it's listed under (a shared chat
    can run on two), or None."""
    found = find_chat_live(home, extra_dirs, session_id, profile_key)
    return found[0] if found else None


def find_chat_live(home, extra_dirs, session_id, profile_key=None):
    """find_chat_entry's entry, with the profile it runs on: (entry, profile), or None."""
    for entry, runs_on, holder in live_entries_all(discover_profiles(home, extra_dirs)):
        if entry.get("sessionId") != session_id or entry.get("kind") not in SESSION_KINDS \
                or entry.get("spare") or entry.get("parkedJobId"):
            continue
        if profile_key and profile_key not in (runs_on.key, holder.key):
            continue
        return entry, runs_on
    return None


def stop_chat_by_id(home, extra_dirs, session_id, profile_key=None, busy_ok=False, wait=END_WAIT):
    found = find_chat_live(home, extra_dirs, session_id, profile_key)
    if found is None:
        return False, "That chat isn't running anymore"
    entry, runs_on = found
    return stop_chat(entry, busy_ok, wait, transcript_path(runs_on, session_id))


def interrupt_chat_by_id(home, extra_dirs, session_id, profile_key=None):
    """Interrupt a working chat: Ctrl+C in its tmux pane (interrupt_chat), or
    Esc into a background session (interrupt_background)."""
    found = find_chat_live(home, extra_dirs, session_id, profile_key)
    return interrupt_live(*found) if found else (False, "That chat isn't running anymore")


def interrupt_live(entry, runs_on):
    """interrupt_chat_by_id for a live session's entry, on the profile it runs on."""
    return interrupt_background(runs_on, entry) if entry.get("kind") == "bg" else interrupt_chat(entry)


# ---------------------------------------------------------------- Claude's background service
#
# Claude runs the background sessions of a Claude folder under one service,
# which answers on a Unix socket, /tmp/cc-daemon-<uid>/<sha256(the
# CLAUDE_CONFIG_DIR it runs with)[:8]>/control.sock: a JSON request a line,
# a JSON answer a line (Claude 2.1.316, read from its own client). Talpy Den
# asks it two things, as Claude's own commands do:
# - "has": does it still hold a session? claude --bg --resume asks it, and
#   starts a copy of the chat (a new id, without the options its session
#   saved) while it does, which it still can a moment after claude stop;
# - "reply": a message into a live background session, the way `claude
#   agents` answers one (queued while it works). A session of Claude Code
#   2.1.287 or later gets it from the service on a socket of its own, into
#   the main chat's queue, never typed at its prompt: one of its agents shown
#   in its terminal doesn't get it (2.1.335, checked live; an older session's
#   is typed in at its prompt, where such an agent would). The
#   session goes on where it is: the same id, its options, its background
#   commands, and a terminal that shows it (claude attach) stays on it, where
#   claude stop would end that terminal's attach. A reply shows the
#   service's key, daemon/control.key in the Claude folder.
# Neither is documented: a service that can't be asked, or answers otherwise
# than these expect, leaves Talpy Den doing what it did before (claude stop,
# then claude --bg --resume). One that has a message and gives no answer may
# have put it in: that's said, and nothing is stopped or started again for it.

DAEMON_TMP = Path("/tmp")
DAEMON_PROTO = 1
DAEMON_WAIT = 5  # seconds the service gets to answer
DAEMON_ANSWER_MAX = 1 << 20
DAEMON_KEY_MAX = 4096
# a reply refused for a moment (a session starting or restarting) is tried again, as Claude does
DAEMON_RETRY_CODES = ("ESTARTING", "ENOREPLY", "ERESPAWNING")
DAEMON_RETRIES = 10
DAEMON_RETRY_GAP = 0.2
LATE_SERVICE = "Claude's background service didn't answer in time"


def daemon_socket(profile):
    """The control socket of the background service running for this profile, or None."""
    value = service_config_dir(profile)
    if not value:
        return None
    return DAEMON_TMP / f"cc-daemon-{os.getuid()}" / hashlib.sha256(value.encode()).hexdigest()[:8] / "control.sock"


def peer_uid(sock):
    """The user id of the process at the other end of a connected Unix
    socket (SO_PEERCRED), or None where the system can't say."""
    import socket
    import struct
    opt = getattr(socket, "SO_PEERCRED", None)
    if opt is None:
        return None
    try:
        return struct.unpack("iII", sock.getsockopt(socket.SOL_SOCKET, opt, struct.calcsize("iII")))[1]
    except (OSError, struct.error):
        return None


def daemon_ask(profile, request):
    """The answer (a dict) of this profile's background service to request;
    {} when it was asked and gave none within DAEMON_WAIT, or none that can
    be read: it may do it all the same; None when it wasn't asked. Only a
    service of yours is: the socket's folder is in the shared /tmp, where
    another user could have made it first (your message and the service's
    key go in the request)."""
    import socket
    path = daemon_socket(profile)
    if path is None:
        return None
    data, asked = b"", False
    try:
        with socket.socket(socket.AF_UNIX, socket.SOCK_STREAM) as s:
            s.settimeout(DAEMON_WAIT)
            s.connect(str(path))
            uid = peer_uid(s)
            if (os.lstat(str(path)).st_uid if uid is None else uid) != os.getuid():
                return None
            s.sendall((json.dumps(dict(request, proto=DAEMON_PROTO)) + "\n").encode())
            asked = True   # (it has the whole line: one cut off says nothing to it)
            while b"\n" not in data and len(data) < DAEMON_ANSWER_MAX:
                chunk = s.recv(65536)
                if not chunk:
                    break
                data += chunk
    except OSError:
        return {} if asked else None
    try:
        answer = json.loads(data.split(b"\n", 1)[0].decode("utf-8", "replace"))
    except ValueError:
        return {}
    return answer if isinstance(answer, dict) else {}


def daemon_holds(profiles, shorts):
    """Does the background service of one of profiles still hold a session
    of one of these short ids (its "has": there, or restarting)? False
    when there's none, None when one gives no answer: ask it again."""
    held = False
    for profile in profiles:
        for short in shorts:
            answer = daemon_ask(profile, {"op": "has", "short": short})
            if answer == {}:
                held = None
                break
            if answer and answer.get("ok") and answer.get("op") == "has" \
                    and (answer.get("present") or answer.get("alive")):
                return True
    return held


def daemon_key(profile):
    """The key of this profile's background service (daemon/control.key in
    the Claude folder): "" when there's none, None when it isn't one Talpy
    Den knows (too long)."""
    key_path = profile.path / "daemon" / "control.key"
    try:
        if key_path.stat().st_size > DAEMON_KEY_MAX:
            return None
        return key_path.read_text(encoding="utf-8", errors="replace").strip()
    except OSError:
        return ""


def reply_to_background(profile, job_id, text):
    """Your message into a live background session (job_id: its short id),
    through its service's reply: (ok, message). Not ok when the service
    isn't there or won't take it (it says why); ok None when it has it and
    didn't answer in time: it may have gone."""
    key = daemon_key(profile)
    if key is None:
        return False, "Claude's background service has a key Talpy Den doesn't know"
    if not key or not valid_id(job_id) or not (text or "").strip():
        return False, "Claude's background service can't be asked"
    answer = None
    for attempt in range(DAEMON_RETRIES):
        if attempt:
            time.sleep(DAEMON_RETRY_GAP)
        answer = daemon_ask(profile, {"op": "reply", "short": job_id, "text": text, "auth": key})
        if not answer:
            return (False, "Claude's background service didn't answer") if answer is None else (None, LATE_SERVICE)
        if answer.get("ok") and answer.get("op") == "reply":
            return True, "Sent"
        if answer.get("code") not in DAEMON_RETRY_CODES:
            break
    error = answer.get("error") if isinstance(answer, dict) else None
    return False, f"Claude's background service didn't take it: {error}" if isinstance(error, str) and error \
        else "Claude's background service didn't take it"


# ---------------------------------------------------------------- Claude's agent view
#
# A chat's terminal can show one of its subagents in place of the chat (↓ to
# its agents list, Enter on one): what's typed there goes to that agent, Esc
# stops that agent, and the view stays when no terminal shows the chat (a
# background chat's too). Under the prompt's box, the agents list then has
# main's dot hollow (◯ main; ● on the one shown), and the empty prompt says
# "Message @<agent>…". The list opened (↓) has Claude's mark on one of its
# lines (❯ ● main), its tasks opened say "enter to view", and Esc then only
# closes them (Claude Code 2.1.335, checked live). Talpy Den reads it on a
# tmux pane's screen (pane.py tmux_type) and on what a background session
# draws again as it's attached to (attach_screen: Stop, Remote Control), and
# types nothing into an agent.

SCREEN_RULE = re.compile(r"^\s*─{8,}")
AGENT_VIEW_MAIN = re.compile(r"^\s*(?:❯\s*)?◯ main(?:\s|$)")
AGENT_VIEW_PROMPT = re.compile(r"^\s*❯\s*Message @\S.*…\s*$")
FOOT_FOCUSED = re.compile(r"^\s*❯\s*[●◯] |↑/↓ to select|\benter to view\b")
FRAME_CLEAR, FRAME_END = "\x1b[2J", "\x1b[?2026l"   # (Claude's whole screen drawn again: a clear, then that frame's end)


def screen_foot(screen):
    """(the prompt's box, what's under it): the lines of a chat's screen
    between its last two rules, and under the last. Only these are read:
    what the chat says above can't look like Claude's own lines."""
    lines = [line for line in screen.splitlines() if line.strip()]
    rules = [i for i, line in enumerate(lines) if SCREEN_RULE.match(line)]
    if not rules:
        return [], []
    return (lines[rules[-2] + 1:rules[-1]] if len(rules) > 1 else []), lines[rules[-1] + 1:]


def agent_view_on_screen(screen):
    """Whether a chat's screen shows one of its agents (Claude's agent view)
    in place of the chat: under the prompt's box, the agents list with main
    not the one shown (◯ main), or in the box an agent's empty prompt
    ("Message @general-purpose…")."""
    box, under = screen_foot(screen)
    return any(AGENT_VIEW_MAIN.match(line) for line in under) or any(AGENT_VIEW_PROMPT.match(line) for line in box)


def foot_focused(screen):
    """Whether what's under a chat's prompt's box has the keys (↓: its
    agents list, Claude's mark on one of its lines, or its tasks: "↑/↓ to
    select", "enter to view"), where Esc only gives them back."""
    return any(FOOT_FOCUSED.search(line) for line in screen_foot(screen)[1])


def whole_frame(shown):
    """Is the screen a session draws again as it's attached to all there in
    shown (bytes: the terminal's output)?"""
    at = shown.rfind(FRAME_CLEAR.encode())
    return at >= 0 and shown.find(FRAME_END.encode(), at) >= 0


def attach_screen(shown, after=False):
    """The screen a background session drew again as it was attached to
    (shown: the terminal's output, bytes), as text, a line a row: its last
    whole frame (whole_frame), drawn with the cursor moves Claude uses (CR,
    LF, ESC[n A B C D G, ESC[r;c H) and its erases (ESC[n K, ESC[n J),
    colours and the rest left out. None when it isn't all there. after: with
    what it changed since, as it drew it (Claude redraws only what changed,
    each change from the top left: ESC[H)."""
    raw = shown.decode("utf-8", "replace")
    at = raw.rfind(FRAME_CLEAR)
    end = raw.find(FRAME_END, at) if at >= 0 else -1
    if at < 0 or end < 0:
        return None
    part, rows, r, c, pos = raw[at:len(raw) if after else end], {}, 0, 0, 0
    for m in ANSI_CODES.finditer(part + "\x1b[m"):
        for ch in part[pos:m.start()]:
            if ch == "\r":
                c = 0
            elif ch == "\n":
                r += 1
            elif ch >= " ":
                rows.setdefault(r, {})[c] = ch
                c += 1
        pos = m.end()
        code = m.group()
        if code.startswith("\x1b[") and code[-1] in "ABCDGHf" and "?" not in code:
            nums = [int(p) if p.isdigit() else 0 for p in code[2:-1].split(";")]
            n = nums[0] or 1
            if code[-1] == "A":
                r = max(0, r - n)
            elif code[-1] == "B":
                r += n
            elif code[-1] == "C":
                c += n
            elif code[-1] == "D":
                c = max(0, c - n)
            elif code[-1] == "G":
                c = n - 1
            else:
                r, c = n - 1, ((nums[1] if len(nums) > 1 else 0) or 1) - 1
        elif code.startswith("\x1b[") and code[-1] in "KJ" and "?" not in code:
            how = int(code[2:-1]) if code[2:-1].isdigit() else 0
            line = rows.get(r, {})
            for col in [col for col in line if (col >= c if how == 0 else col <= c if how == 1 else True)]:
                del line[col]
            if code[-1] == "J":   # (and the rows under it, above it, or all)
                for row in [row for row in rows if (row > r if how == 0 else row < r if how == 1 else True)]:
                    rows[row] = {}
    return "\n".join("".join(row.get(i, " ") for i in range(max(row) + 1)) if row else ""
                     for row in (rows.get(i, {}) for i in range(max(rows) + 1 if rows else 0)))


def read_frame(s, shown, wait):
    """shown, with what the session shows next on s till the screen it draws
    again for an attach is all there (whole_frame; Claude sends it a few ms
    after its answer), for at most wait s: bytes."""
    import socket
    end = time.monotonic() + wait
    while not whole_frame(shown) and time.monotonic() < end:
        s.settimeout(max(0.01, end - time.monotonic()))
        try:
            chunk = s.recv(65536)
        except socket.timeout:
            break
        if not chunk:
            break
        shown += chunk
    return shown


# ---------------------------------------------------------------- Stop in a background chat
#
# Talpy Chat's Stop for a background session: what Claude does now stops,
# as when Esc is pressed in its terminal ("[Request interrupted by user]";
# the chat stays and takes your next message). The service has no interrupt
# of its own, so Talpy Den attaches to the session for a moment, as `claude
# attach` does (its "attach" request; after the service's answer, every byte
# goes into the session as typed), types one Esc and lets go. It attaches at
# the size the session's terminal has now (read from the worker's tty), so
# a terminal attached to it isn't resized; once it lets go, the service gives
# that terminal back what it had (Claude 2.1.318, checked live and in its
# code). Undocumented: only on the Claude Code versions it was checked on
# (BG_STOP_FROM up to BG_STOP_BEFORE: a row's "bgStop", or no Stop button),
# and nothing is typed unless the service answers as expected, nor while
# the screen it draws again for the attach shows one of its agents or its
# agents or tasks list open (Claude's agent view, above: Esc would stop
# that agent, or only close the list).

BG_STOP_FROM = (2, 1, 318)
BG_STOP_BEFORE = (2, 2)
BG_STOP_ACK_WAIT = 3  # seconds the service gets to answer the attach
BG_STOP_FRAME_WAIT = 0.5  # for the session's screen, drawn again for the attach (Claude's own client types only after it)
BG_STOP_LINGER = 0.2  # after the Esc, before letting go
# One Stop at a time a chat: two Esc in a row open Claude's rewind menu, where
# a background chat would sit with nobody to see it (two front ends, say)
BG_STOP_GAP = 2  # seconds
# What Talpy Den says it is as a terminal: true colour, no theme of its own
# (the session keeps its own), no browser (Claude 2.1.318 drops the session's
# BROWSER while it's attached, and gives it back as it lets go)
BG_STOP_CAPS = {"imark": False, "terminal": None, "mux": None, "ssh": False, "colorLevel": 3}
# Its terminal shows one of its agents, or has its agents or tasks list open (Claude's agent view, above): Esc would
# stop that agent, or only close the list. Nothing is typed
BG_STOP_AGENT_VIEW = ("Its terminal shows one of its agents: Stop would stop that agent, not the chat. "
                      "Switch it back to the main chat (claude attach), then stop it")
BG_STOP_LIST_OPEN = ("Its terminal has its agents or tasks list open: Stop would only close it. "
                     "Close it there (claude attach, then Esc), then stop it")


def bg_stop_known(version):
    """Is version ("2.1.318": a session's, or its job's) one of the Claude
    Code versions Talpy Chat's Stop was checked on?"""
    if not isinstance(version, str) or not re.fullmatch(r"\d+\.\d+\.\d+", version):
        return False
    return BG_STOP_FROM <= version_key(version) < BG_STOP_BEFORE


def tty_size(pid):
    """(columns, rows) of the terminal a process reads from (its pty), or
    None: read with TIOCGWINSZ, nothing goes through it."""
    import struct
    import termios
    try:
        fd = os.open(f"/proc/{int(pid)}/fd/0", os.O_RDONLY | os.O_NOCTTY | os.O_NONBLOCK)
    except (OSError, TypeError, ValueError):
        return None
    try:
        if not os.isatty(fd):
            return None
        rows, cols = struct.unpack("HHHH", fcntl.ioctl(fd, termios.TIOCGWINSZ, b"\0" * 8))[:2]
    except (OSError, struct.error):
        return None
    finally:
        os.close(fd)
    return (cols, rows) if cols > 0 and rows > 0 else None


def stop_turn(job_id, now=None, forget=False):
    """May a Stop type its Esc into this job now (none did in the last
    BG_STOP_GAP s)? Noted for the next one, in the cache folder (stops: the
    last few, locked while read and written); True where it can't be kept.
    forget: one that typed nothing after all is forgotten."""
    now = time.time() if now is None else now
    root = cache_dir(Path.home())
    path = root / "stops.json"
    try:
        with own_lock(root, "stops"):
            seen = own_json(path)
            seen = {k: t for k, t in (seen.items() if isinstance(seen, dict) else ())
                    if isinstance(t, (int, float)) and 0 <= now - t < BG_STOP_GAP}
            if forget:
                seen.pop(job_id, None)
            elif job_id in seen:
                return False
            else:
                seen[job_id] = now
            private_dir(root)
            write_json_atomic(path, seen, private=True)
    except OSError:
        pass
    return True


def interrupt_background(profile, entry):
    """Talpy Chat's Stop for a live background session (entry: its session
    file's, profile: the one it runs on): one Esc typed into it through a
    moment's attach (above). (ok, message)"""
    job_id, version = entry.get("jobId"), entry.get("version")
    if not valid_id(job_id):
        return False, "Talpy Den can't stop this background chat: stop it in a terminal (Esc)"
    if not bg_stop_known(version):
        which = f"Claude Code {version}" if isinstance(version, str) and version else "this Claude Code"
        return False, f"Talpy Den can't stop a background chat of {which} yet: open it in a terminal and press Esc there"
    if entry.get("status") == "shell":
        return False, "Its turn is over (only a background command still runs), so there's nothing to stop"
    if session_state(entry) != "working":
        return False, "It isn't working anymore, so there's nothing to stop"
    size = tty_size(entry.get("pid"))
    if size is None:
        return False, ("Talpy Den can't read the size of its terminal (a terminal that shows it would be resized): "
                       "open it in a terminal and press Esc there")
    key, path = daemon_key(profile), daemon_socket(profile)
    if not key or path is None:
        return False, "Claude's background service can't be asked"
    if not stop_turn(job_id):
        return False, "It was stopped a moment ago"
    ok, said = esc_through_attach(path, key, job_id, size)
    if not ok:
        stop_turn(job_id, forget=True)   # (nothing typed: the next Stop may go at once)
    return ok, said


def attach_session(s, path, key, job_id, size):
    """Attach s (a Unix socket) to a background session for a moment, as
    `claude attach` does (path: the service's socket): (answer, what the
    session showed with it), or (None, why not). Every byte sent on s after
    this goes into the session as typed."""
    import uuid
    request = {"proto": DAEMON_PROTO, "op": "attach", "short": job_id, "auth": key, "cols": size[0], "rows": size[1],
               "attachId": str(uuid.uuid4()), "caps": dict(BG_STOP_CAPS)}
    s.settimeout(BG_STOP_ACK_WAIT)
    s.connect(str(path))
    uid = peer_uid(s)  # (only a service of yours: it gets the key)
    if (os.lstat(str(path)).st_uid if uid is None else uid) != os.getuid():
        return None, "Claude's background service didn't answer"
    s.sendall((json.dumps(request) + "\n").encode())
    data = b""
    while b"\n" not in data and len(data) < DAEMON_ANSWER_MAX:
        chunk = s.recv(65536)
        if not chunk:
            break
        data += chunk
    line, _, shown = data.partition(b"\n")
    try:
        answer = json.loads(line.decode("utf-8", "replace"))
    except ValueError:
        answer = None
    if not isinstance(answer, dict) or answer.get("ok") is not True or answer.get("op") != "attach":
        error = answer.get("error") if isinstance(answer, dict) else None
        return None, (f"Claude's background service didn't take it: {error}" if isinstance(error, str) and error
                      else "Claude's background service didn't take it")
    return answer, shown


def esc_through_attach(path, key, job_id, size):
    """interrupt_background's attach (path: the service's socket): (ok, message)."""
    import socket
    try:
        with socket.socket(socket.AF_UNIX, socket.SOCK_STREAM) as s:
            answer, shown = attach_session(s, path, key, job_id, size)
            if answer is None:
                return False, shown
            worker = answer.get("workerCliVersion")
            if worker and not bg_stop_known(worker):
                return False, f"Talpy Den can't stop a background chat of Claude Code {worker} yet: open it in a terminal and press Esc there"
            if answer.get("booting"):
                return False, "It's starting: stop it in a moment"
            # (its screen, drawn again for the attach, as `claude attach` waits for it: where Esc would go. Not
            # all there in time: as before, Esc)
            screen = attach_screen(read_frame(s, shown, BG_STOP_FRAME_WAIT))
            if screen is not None and agent_view_on_screen(screen):
                return False, BG_STOP_AGENT_VIEW
            if screen is not None and foot_focused(screen):
                return False, BG_STOP_LIST_OPEN
            s.sendall(b"\x1b")
            # (a moment for it to go in, then let go: the service gives an attached terminal back its own)
            end = time.monotonic() + BG_STOP_LINGER
            try:
                while time.monotonic() < end:
                    s.settimeout(max(0.01, end - time.monotonic()))
                    if not s.recv(65536):
                        break
            except OSError:
                pass
    except OSError:
        return False, "Claude's background service didn't answer"
    return True, "Stopped (Esc in the background chat): it takes your next message"


# ---------------------------------------------------------------- Remote Control
#
# Claude Code's Remote Control: claude.ai/code and the Claude app show a
# chat that runs here and take your messages for it. A session that has it
# on names its claude.ai session in its session file (bridgeSessionId,
# "session_…"; null once it's off), whose page is REMOTE_CONTROL_URL + that
# id (Claude 2.1.327, checked live: the link its terminal prints). Talpy Den
# turns it on or off in a live background session as you would in its
# terminal: it attaches for a moment, as Stop does, and types
# /remote-control, key by key, then Enter. /remote-control is one of
# Claude's immediate commands, so typed it runs at once, also while Claude
# works (its turn goes on); the service's reply would paste it, and a paste
# waits in Claude's queue till the turn ends. Before it types, Talpy Den
# reads Claude's prompt in what the session shows (its whole screen, drawn
# again for the attach): something typed there would go out with the
# command, so then it types nothing; nor when that screen shows one of its
# agents (Claude's agent view, above: typed there, it goes to that agent).
# - on: it connects. The first time in a Claude profile (its config's
#   remoteDialogSeen unset), Claude asks first, in a dialog of its own:
#   "1. Enable Remote Control" (the mark on it) and "2. Never mind", once
#   it has checked the account, which can take a moment (Claude 2.1.337).
#   So Talpy Den reads what the session shows till that dialog is there or
#   the chat is on (its session file), presses ↑ till the mark is on
#   Enable Remote Control, then Enter; Esc if it never gets there. Your
#   click on Turn On Remote Control is that answer: its tooltip says what
#   the dialog does. Answered, Claude doesn't ask again in that profile;
# - off: with it on, the command opens Claude's dialog instead:
#   "Disconnect this session", "Show QR code" (not always), "Continue", the
#   mark on Continue. Talpy Den presses ↑ till the mark is on "Disconnect
#   this session" (read from what the session shows), then Enter; Esc if it
#   never gets there, so nothing else is picked. (on, if it was on after
#   all: the mark on Continue, Enter picks it, nothing changes.)
# Also while the chat waits for your reply to what it asked (its job
# blocked, its prompt free). Never while a prompt or dialog of Claude's is
# open (the session's status waiting: a permission, a question): it takes
# every key, and Enter answers it (checked live: "1. Yes" picked, Remote
# Control still off). One at a time a chat (stop_turn, as Stop). Undocumented, as
# Stop: only on the Claude Code versions it was checked on (bg_stop_known: a
# row's "remoteSwitch"). Before 2.1.346 Claude Code could write a chat's
# transcript anew from what claude.ai had of it, once the Claude app opened
# it: what was typed in a terminal since was lost, on every account the chat
# is shared with (its changelog; remote_risk: a row's "remoteRisk"). So the
# front ends ask before they turn it on there.

REMOTE_CONTROL_URL = "https://claude.ai/code/"
RC_COMMAND = "/remote-control"
RC_SAFE_FROM = (2, 1, 346)
RC_WAIT = 6  # seconds for the session to say it's on or off
RC_LOOK = 0.15  # between looks at its session file
RC_FRAME_QUIET = 0.15  # what the session shows after a key: read till it's this long quiet
RC_FRAME_MAX = 1.0  # …or this long in all
RC_TYPE_GAP = 0.02  # between the command's keys (typed, as a person does: not a paste)
RC_UPS = 4  # ↑ pressed at most, looking for Disconnect (or Enable Remote Control)
RC_MARK = "❯"  # (❯: Claude's prompt, and the mark on a dialog's choice)
RC_DISCONNECT = "Disconnect"
RC_CONTINUE = "Continue"
RC_ENABLE = "Enable Remote Control"  # (the first time in a profile: Claude's question, with "Never mind")
RC_NEVER = "Never mind"
ANSI_CODES = re.compile(r"\x1b(?:\[[0-?]*[ -/]*[@-~]|\][^\x07\x1b]*(?:\x07|\x1b\\)|[@-Z\\-_])")


def remote_risk(version):
    """A session's Claude Code version when a chat can lose messages there
    with Remote Control on (above), else None."""
    return version if bg_stop_known(version) and version_key(version) < RC_SAFE_FROM else None


def remote_control_link(entry):
    """The claude.ai/code page of a live session that has Remote Control on
    (entry: its session file's), or None."""
    bridge = entry.get("bridgeSessionId") if isinstance(entry, dict) else None
    if isinstance(bridge, str) and re.fullmatch(r"session_[A-Za-z0-9_-]{1,100}", bridge):
        return REMOTE_CONTROL_URL + bridge
    return None


def rc_marked(shown, word=RC_DISCONNECT):
    """Is the mark on word (a dialog's choice) in what a session showed
    (bytes: the terminal's output)? Its last mark is the dialog's (the
    screen is drawn top to bottom, a changed line again). Spaces don't
    count, nor a choice's number ("1. ")."""
    text = ANSI_CODES.sub("", shown.decode("utf-8", "replace"))
    at = text.rfind(RC_MARK)
    if at < 0:
        return False
    choice = re.sub(r"^\d+\.", "", re.sub(r"\s+", "", text[at + 1:at + 80]))
    return choice.startswith(re.sub(r"\s+", "", word))


def rc_asks(shown):
    """Is the mark on a choice of Claude's question of the first time in a
    profile (Enable Remote Control, Never mind) in what a session showed?
    (Its mark, not the words alone: a chat's answer can have them.)"""
    return rc_marked(shown, RC_ENABLE) or rc_marked(shown, RC_NEVER)


def rc_prompt_empty(shown):
    """Is Claude's prompt empty in what a session showed as it was attached
    to (bytes: its whole screen, drawn again)? None when that can't be told
    (not the whole screen, no prompt): its last mark, then nothing typed up
    to the line under the prompt (Claude 2.1.327: "❯\\xa0\\r───").

    An empty prompt can show a placeholder: a queued message's hint ("Press
    up to edit queued messages"), a suggested reply, an example. Claude
    draws it dim, its first letter maybe as the cursor, and only while
    nothing is typed (2.1.327's gn: dim(text), or cursor(text[0]) +
    dim(text[1:])); what you type is drawn plainly. So nothing typed = no
    letter drawn plainly, but for a cursor letter that starts a dim one."""
    raw = shown.decode("utf-8", "replace")
    if "\x1b[2J" not in raw:
        return None
    at = raw.rfind(RC_MARK)
    end = raw.find("─", at + 1) if at >= 0 else -1
    if at < 0 or end < 0:
        return None
    letters = []  # (letter, dim, as the cursor) of what's drawn after the mark
    dim = cursor = False
    pos, part = 0, raw[at + 1:end]
    for m in ANSI_CODES.finditer(part + "\x1b[m"):
        letters += [(c, dim, cursor) for c in part[pos:m.start()] if not c.isspace()]
        pos = m.end()
        code = m.group()
        if not (code.startswith("\x1b[") and code.endswith("m")):
            continue
        params = [int(p) if p.isdigit() else 0 for p in code[2:-1].split(";")]
        i = 0
        while i < len(params):
            p = params[i]
            if p in (38, 48, 58):  # a colour: 5;n or 2;r;g;b follow (a 2 there isn't dim)
                if p == 48:
                    cursor = True
                i += 3 if i + 1 < len(params) and params[i + 1] == 5 else 5
                continue
            if p == 0:
                dim = cursor = False
            elif p == 2:
                dim = True
            elif p == 22:
                dim = False
            elif p == 7:
                cursor = True
            elif p in (27, 49):
                cursor = False
            i += 1
    plain = [k for k, (_, faint, _) in enumerate(letters) if not faint]
    if not plain:
        return True
    # a placeholder with the cursor on its first letter
    return plain == [0] and letters[0][2] and len(letters) > 1


def rc_read(s, quiet=RC_FRAME_QUIET, most=RC_FRAME_MAX):
    """What the session shows next on s, read till it's quiet: bytes."""
    import socket
    got, end = b"", time.monotonic() + most
    while time.monotonic() < end:
        s.settimeout(max(0.01, min(quiet, end - time.monotonic())))
        try:
            chunk = s.recv(65536)
        except socket.timeout:
            break
        if not chunk:
            break
        got += chunk
    return got


def remote_control_through_attach(path, key, job_id, size, on, turned=None, end=None):
    """remote_control_live's keys (path: the service's socket): (ok, message).
    on: Claude's question of the first time is waited for till end (a
    time.monotonic(); else RC_WAIT from now) or till turned() says the chat
    is on (or gone)."""
    import socket
    unknown = ("Claude's Remote Control dialog didn't look as Talpy Den knows it: "
               f"turn it {'on' if on else 'off'} in a terminal (claude attach, then /remote-control)")
    try:
        with socket.socket(socket.AF_UNIX, socket.SOCK_STREAM) as s:
            answer, shown = attach_session(s, path, key, job_id, size)
            if answer is None:
                return False, shown
            worker = answer.get("workerCliVersion")
            if worker and not bg_stop_known(worker):
                return False, (f"Talpy Den can't turn Remote Control {'on' if on else 'off'} in a background chat of Claude Code "
                               f"{worker} yet: open it in a terminal and type /remote-control there")
            if answer.get("booting"):
                return False, "It's starting: try again in a moment"
            shown += rc_read(s)
            screen = attach_screen(shown)
            if screen is not None and agent_view_on_screen(screen):   # (typed there, it would go to that agent)
                return False, ("Its terminal shows one of its agents, where /remote-control would be typed in place of "
                               "the chat. Switch it back to the main chat (claude attach), then turn Remote Control "
                               f"{'on' if on else 'off'}")
            empty = rc_prompt_empty(shown)
            if empty is None:
                return False, "Talpy Den can't see its prompt: open it in a terminal (claude attach) and type /remote-control there"
            if not empty:
                return False, ("Something is typed in its prompt, and would go out with the command: "
                               "open it in a terminal (claude attach) to send or clear it first")
            for ch in RC_COMMAND:
                s.sendall(ch.encode())
                time.sleep(RC_TYPE_GAP)
            rc_read(s)   # (the commands it offers for what's typed)
            s.sendall(b"\r")
            shown = rc_read(s)
            if on:
                if rc_marked(shown, RC_CONTINUE):   # (it was on after all: its dialog, Continue picked, nothing changes)
                    s.sendall(b"\r")
                    rc_read(s, most=BG_STOP_LINGER)
                    return True, "Remote Control is on"
                # (the first time in a profile Claude asks, once it has checked the account: a moment later)
                end = time.monotonic() + RC_WAIT if end is None else end
                while not rc_asks(shown) and time.monotonic() < end and not (turned and turned()):
                    shown += rc_read(s)
                if not rc_asks(shown):
                    return True, "Remote Control is turning on"
                # (a key only while the question shows: ↑ or Esc in the prompt would recall a message, or stop Claude)
                for _ in range(RC_UPS + 1):
                    if rc_marked(shown, RC_ENABLE):
                        s.sendall(b"\r")
                        rc_read(s, most=BG_STOP_LINGER)
                        return True, "Remote Control is turning on"
                    if not rc_asks(shown):
                        return False, unknown
                    s.sendall(b"\x1b[A")
                    shown = rc_read(s)
                s.sendall(b"\x1b")   # (Esc there is Never mind: nothing is turned on)
                rc_read(s, most=BG_STOP_LINGER)
                return False, unknown
            for _ in range(RC_UPS + 1):
                if rc_marked(shown):
                    s.sendall(b"\r")
                    rc_read(s, most=BG_STOP_LINGER)
                    return True, "Remote Control is off"
                s.sendall(b"\x1b[A")
                shown = rc_read(s)
            s.sendall(b"\x1b")   # (it never got there: nothing is picked, the dialog closes)
            rc_read(s, most=BG_STOP_LINGER)
            return False, unknown
    except OSError:
        return False, "Claude's background service didn't answer"


def rc_watch(home, extra_dirs, session_id, profile_key, done, wait=RC_WAIT):
    """The session's entry once done(entry) says so (looked at every RC_LOOK
    s, for up to wait s), else its last entry (None: it isn't running)."""
    end, entry = time.monotonic() + wait, None
    while True:
        found = find_chat_live(home, extra_dirs, session_id, profile_key)
        entry = found[0] if found else None
        if entry is None or done(entry) or time.monotonic() >= end:
            return entry
        time.sleep(RC_LOOK)


def remote_control_live(home, extra_dirs, entry, runs_on, on, profile_key=None, wait=RC_WAIT):
    """Turn Remote Control on (on) or off in a live background session
    (entry: its session file's, runs_on: the profile it runs on), as
    described above: (ok, message, its claude.ai/code page or None)."""
    sid, job_id, version = entry.get("sessionId"), entry.get("jobId"), entry.get("version")
    link = remote_control_link(entry)
    if on and link:
        return True, "Remote Control is on", link
    if not on and not link:
        return True, "Remote Control is off", None
    if entry.get("kind") != "bg" or not valid_id(job_id) or not valid_id(sid):
        return False, (f"Talpy Den turns Remote Control {'on' if on else 'off'} in a background chat: "
                       "in its terminal, type /remote-control"), link
    if not bg_stop_known(version):
        which = f"Claude Code {version}" if isinstance(version, str) and version else "this Claude Code"
        return False, (f"Talpy Den can't turn Remote Control {'on' if on else 'off'} in a background chat of {which} yet: "
                       "open it in a terminal and type /remote-control there"), link
    if entry.get("status") == "waiting":   # (a prompt or dialog of Claude's is open: it takes every key, Enter answers it)
        return False, ("A dialog of Claude's is open in it: close it first (claude attach)" if entry.get("waitingFor") == "dialog open"
                       else "It waits for your answer to its prompt: answer it first (till then Claude's dialog takes every key)"), link
    size = tty_size(entry.get("pid"))
    if size is None:
        return False, ("Talpy Den can't read the size of its terminal (a terminal that shows it would be resized): "
                       "open it in a terminal and type /remote-control there"), link
    key, path = daemon_key(runs_on), daemon_socket(runs_on)
    if not key or path is None:
        return False, "Claude's background service can't be asked", link
    if not stop_turn(job_id):   # (one at a time a chat, as Stop)
        return False, "Talpy Den is at it already", link
    end = time.monotonic() + wait

    def turned():
        found = find_chat_live(home, extra_dirs, sid, profile_key)
        return found is None or remote_control_link(found[0]) is not None

    ok, said = remote_control_through_attach(path, key, job_id, size, on, turned, end)
    if not ok:
        return False, said, link
    # (on: what's left of the wait, which Claude's question may have taken some of; off: the wait)
    now = rc_watch(home, extra_dirs, sid, profile_key, lambda e: (remote_control_link(e) is not None) == on,
                   max(0.0, end - time.monotonic()) if on else wait)
    page = remote_control_link(now) if now else None
    if on:
        return True, ("Remote Control is on" if page else "Remote Control is turning on"), page
    return (True, "Remote Control is off", None) if page is None else (False, "Remote Control is still on", page)


# ---------------------------------------------------------------- Permission mode in a background chat
#
# A click on a background chat's mode tag picks its permission mode. Claude
# Code has no request that sets a running session's mode from outside (its
# SDK's set_permission_mode is for claude -p; the background service has
# none, nor a slash command). In its terminal Shift+Tab goes to the next
# mode: Manual, Accept edits, Plan, Bypass permissions (only in a session
# started with it allowed: --dangerously-skip-permissions,
# --allow-dangerously-skip-permissions), Auto (only where Claude offers auto
# mode), then Manual again; Don't ask goes to Manual and isn't in the round
# (Claude Code 2.1.337's cycle). Talpy Den presses Shift+Tab in a live
# background session as you would, through a moment's attach (as Stop
# does), and reads Claude's line under the prompt after each press ("⏸
# manual mode on", "⏵⏵ accept edits on", "⏸ plan mode on", "⏵⏵ auto mode
# on"…: Claude redraws that line at once) till it says the mode picked.
# Back at a mode it went through, the one picked isn't one Claude offers in
# the chat: it stops there. Claude takes Shift+Tab at once, also while it
# works, and goes through the modes between, a moment each, as with your
# presses. Claude saves the new mode in its job's options at once
# (respawnFlags' --permission-mode: a row reads it there, job_mode); its
# transcript names it with your next message. Nothing is pressed while a
# prompt or dialog of Claude's is open (the session's status waiting:
# Shift+Tab is one of its keys there), nor while the screen shows one of its
# agents or its lists have the keys (above), nor where Claude's line says no
# mode. One at a time a chat. Undocumented, as Stop: only on the Claude Code
# versions it was checked on (bg_stop_known).

MODE_KEY = b"\x1b[Z"  # Shift+Tab, as a terminal sends it
MODE_WAIT = 1.5  # seconds for Claude to say the next mode after a press
MODE_ROUND = 6  # presses at most: once round Claude's modes (5 at most), and back
MODE_WORDS = {"manual mode": "default", "accept edits": "acceptEdits", "plan mode": "plan", "auto mode": "auto",
              "bypass permissions": "bypassPermissions", "don't ask": "dontAsk"}
MODE_LINE = re.compile(r"(?:^|\s)(?:⏸|⏵⏵)\s*(" + "|".join(map(re.escape, MODE_WORDS)) + r") on\b")
MODE_TITLES = {"default": "Manual mode", "acceptEdits": "Accept edits", "plan": "Plan mode", "auto": "Auto mode",
               "bypassPermissions": "Bypass permissions", "dontAsk": "Don't ask"}
LIVE_MODES = ("default", "acceptEdits", "plan", "auto", "bypassPermissions")  # (Shift+Tab's round)
MODE_NOT_OFFERED = {
    "auto": "Claude doesn't offer auto mode in this chat (Shift+Tab skips it)",
    "bypassPermissions": ("Claude offers bypass permissions only in a chat started with it allowed "
                          "(--dangerously-skip-permissions or --allow-dangerously-skip-permissions)"),
}


def mode_on_screen(screen):
    """The permission mode Claude's line under a chat's prompt says ("⏸
    manual mode on", "⏵⏵ auto mode on"…), or None."""
    for line in reversed(screen_foot(screen)[1]):
        m = MODE_LINE.search(line)
        if m:
            return MODE_WORDS[m.group(1)]
    return None


def job_mode(job):
    """The permission mode a background job's saved options name
    (respawnFlags' --permission-mode: Claude rewrites it as the mode
    changes), or None."""
    mode = saved_flags(job.get("respawnFlags")).get("mode") if isinstance(job, dict) else None
    mode = "default" if mode == "manual" else mode
    return mode if mode in PERMISSION_MODES else None


def mode_through_attach(path, key, job_id, size, want):
    """mode_live's presses (path: the service's socket): (ok, message)."""
    import socket
    title = MODE_TITLES[want]
    try:
        with socket.socket(socket.AF_UNIX, socket.SOCK_STREAM) as s:
            answer, shown = attach_session(s, path, key, job_id, size)
            if answer is None:
                return False, shown
            worker = answer.get("workerCliVersion")
            if worker and not bg_stop_known(worker):
                return False, (f"Talpy Den can't change the mode of a background chat of Claude Code {worker} yet: "
                               "open it in a terminal (claude attach) and press Shift+Tab there")
            if answer.get("booting"):
                return False, "It's starting: try again in a moment"
            shown = read_frame(s, shown, BG_STOP_FRAME_WAIT)
            screen = attach_screen(shown)
            if screen is not None and agent_view_on_screen(screen):
                return False, ("Its terminal shows one of its agents: switch it back to the main chat (claude attach), "
                               "then change its mode")
            if screen is not None and foot_focused(screen):
                return False, "Its terminal has its agents or tasks list open: close it there (claude attach, then Esc) first"
            now = mode_on_screen(screen) if screen is not None else None
            if now is None:
                return False, "Talpy Den can't see its mode: open it in a terminal (claude attach) and press Shift+Tab there"
            if now == want:
                return True, f"It's in {title.lower()} already"
            start, seen = now, {now}
            for _ in range(MODE_ROUND):
                if now == want:
                    rc_read(s, most=BG_STOP_LINGER)
                    return True, f"Switched to {title.lower()}"
                s.sendall(MODE_KEY)
                end, was = time.monotonic() + MODE_WAIT, now
                while now == was and time.monotonic() < end:
                    got = rc_read(s, quiet=0.05, most=max(0.01, end - time.monotonic()))
                    if got:
                        shown += got
                        now = mode_on_screen(attach_screen(shown, after=True) or "") or now
                if now == was:
                    return False, (f"Its mode didn't change from {MODE_TITLES.get(now, now).lower()}: open it in a "
                                   "terminal (claude attach) and press Shift+Tab there")
                if now in seen:   # (round, and not there: back where it began, or at a mode it went through)
                    rc_read(s, most=BG_STOP_LINGER)
                    said = MODE_NOT_OFFERED.get(want, f"Claude doesn't offer {title.lower()} in this chat")
                    return False, f"{said}, so its mode is as it was" if now == start \
                        else f"{said}. It's in {MODE_TITLES[now].lower()} now"
                seen.add(now)
            return False, f"Its mode didn't get to {title.lower()}: it's in {MODE_TITLES.get(now, now).lower()} now"
    except OSError:
        return False, "Claude's background service didn't answer"


def mode_live(entry, runs_on, want):
    """Set a live background session's permission mode (entry: its session
    file's, runs_on: the profile it runs on), as described above: (ok, message)."""
    job_id, version = entry.get("jobId"), entry.get("version")
    if want not in LIVE_MODES:
        return False, f"Shift+Tab doesn't switch a running chat to {MODE_TITLES.get(want, want).lower()}"
    if entry.get("kind") != "bg" or not valid_id(job_id):
        return False, "In its terminal, Shift+Tab changes its mode"
    if not bg_stop_known(version):
        which = f"Claude Code {version}" if isinstance(version, str) and version else "this Claude Code"
        return False, (f"Talpy Den can't change the mode of a background chat of {which} yet: "
                       "open it in a terminal (claude attach) and press Shift+Tab there")
    if entry.get("status") == "waiting":   # (a prompt or dialog of Claude's is open: Shift+Tab is one of its keys)
        return False, ("A dialog of Claude's is open in it: close it first (claude attach)" if entry.get("waitingFor") == "dialog open"
                       else "It waits for your answer to its prompt: answer it first")
    size = tty_size(entry.get("pid"))
    if size is None:
        return False, ("Talpy Den can't read the size of its terminal (a terminal that shows it would be resized): "
                       "open it in a terminal (claude attach) and press Shift+Tab there")
    key, path = daemon_key(runs_on), daemon_socket(runs_on)
    if not key or path is None:
        return False, "Claude's background service can't be asked"
    lock = f"mode:{job_id}"
    if not stop_turn(lock):   # (one at a time a chat)
        return False, "Talpy Den is changing its mode already"
    try:
        return mode_through_attach(path, key, job_id, size, want)
    finally:
        stop_turn(lock, forget=True)


def live_background(profiles, chat_id, profile=None):
    """(entry, profile it runs on) of the background session that has a chat
    open now (profile's own, where that has it open: open_chats), or None.
    One that may be: its service says whether it has it."""
    for entry, runs_on in open_chats(profiles, chat_id, profile, unsure=True):
        if entry.get("kind") == "bg" and valid_id(entry.get("jobId")) and not entry.get("parkedJobId"):
            return entry, runs_on
    return None


def stop_background(profile, job_id, job=None, home=None, claude=None):
    """Stop a background session with `claude stop` (its conversation is
    kept): (ok, message)."""
    import subprocess
    home = home or Path.home()
    claude = claude or find_claude(home, ask_shell=True)
    try:
        claude = program_for_you(claude)
    except OSError as exc:
        return False, f"claude stop didn't finish: {not_run(exc)}"
    env = {k: v for k, v in user_environ().items() if k != NO_AGENT_VIEW}
    value = config_dir_value(profile, home, job, for_job=True)
    if value is None:
        env.pop("CLAUDE_CONFIG_DIR", None)
    else:
        env["CLAUDE_CONFIG_DIR"] = value
    folder = os.path.dirname(claude)
    if folder and os.path.isfile(os.path.join(folder, "node")):  # an npm install under nvm needs its node
        env["PATH"] = os.pathsep.join([folder, env.get("PATH", "")])
    try:
        with your_umask():
            r = subprocess.run([claude, "stop", job_id], env=env, cwd=str(home), stdin=subprocess.DEVNULL,
                               capture_output=True, text=True, timeout=60)
    except (OSError, subprocess.TimeoutExpired) as exc:
        return False, f"claude stop didn't finish: {not_run(exc)}"
    lines = [l.strip() for l in (r.stdout + "\n" + r.stderr).splitlines() if l.strip()]
    if r.returncode != 0:
        lost = lost_background(profile, job_id)
        if lost is not None:
            import signal
            return end_process(lost, signal.SIGTERM, END_WAIT,
                               "Stopped: Claude Code had lost track of this background chat, so its process was ended",
                               "Claude Code had lost track of this background chat and its process didn't quit, "
                               "so it was killed")
        return False, lines[-1] if lines else f"claude stop failed (exit {r.returncode})"
    return True, lines[-1] if lines else "Stopped"


def lost_background(profile, job_id):
    """The live entry of a background session whose job Claude Code has lost
    (its jobs/<id> record gone, say deleted with the chat's files, while its
    process runs on: claude stop and claude attach say "No job matching", and
    `claude agents` doesn't list it), or None."""
    if read_job([profile], job_id) is not None:
        return None
    for entry, _runs_on, _holder in live_entries_all([profile]):
        if entry.get("jobId") == job_id and entry.get("kind") == "bg" \
                and not entry.get("spare") and not entry.get("parkedJobId"):
            return entry
    return None


IN_VSCODE = "It's open in VS Code's Claude: close its tab there first"


def end_for_handover(home, profiles, chat_id, claude=None):
    """Before a chat continues on another account (say a usage limit stopped
    it here): end the session that has it open, if it's idle. A chat in a
    terminal quits as with the stop button, a background session is stopped
    (claude stop); one in VS Code's Claude isn't touched (its tab would start
    it again with your next message), nor one of two that have it open
    (open_twice), nor one in a terminal that may still run but that nothing
    tells for sure (may_run: its process number could be another program's
    now). (ok, message); ok if none has it open."""
    twice = open_twice(profiles, chat_id, unsure=True)
    if twice:
        return False, twice
    for entry, runs_on in open_chats(profiles, chat_id, unsure=True):
        if entry.get("entrypoint") == "claude-vscode":
            return False, IN_VSCODE
        if session_state(entry) != "idle" and entry.get("status") != "shell":  # (a shell: its turn is over, below)
            return False, "It's at work again, so it stays where it is"
        # (idle by its session file, but its job may still have tasks in flight, a shell in its fan: stopping
        # it would end them)
        if runs_in_background(entry, live_job(profiles, entry)):
            return False, "It runs something in the background, so it stays where it is"
        job_id = entry.get("jobId")
        if entry.get("kind") == "bg" and valid_id(job_id):
            return stop_background(runs_on, job_id, read_job([runs_on], job_id), home, claude)
        if entry.get("kind") == "interactive":
            if may_run(entry) and not is_alive(entry):
                return False, f"It may still be open on {runs_on.label}: exit it there first"
            return stop_chat(entry)
        return False, "It's open where Talpy Den can't end it"
    return True, "Nothing had it open"


# ---------------------------------------------------------------- a go-on kept waiting by background commands
#
# A chat a usage limit stopped can still look at work: Claude counts the
# commands it runs in the background (a server it started, say) as work, so
# its session says busy until they end, though its turn ended at the limit.
# A background session takes the go-on in all the same (reply_to_background),
# and they run on. A chat in a terminal can't take a message from outside,
# nor a background session whose service won't (nor claude --bg --resume a
# chat whose session is live), and ending it would end them: such a go-on
# waits for them (the queue tries again each minute), and GO_ON_WAIT_MS
# after its time ends them and goes on.

GO_ON_WAIT_MS = 15 * 60_000  # how long a go-on waits for a chat's background commands, then ends them
GO_ON_LOG_LINES = 200  # cache_dir/go-on.log keeps this many lines,
GO_ON_LOG_DAYS = 30    # none older than this


def claude_shell_command(argv):
    """The command a shell that Claude started runs (bash -c 'source
    <snapshot> … && eval '<command>' …'), from its argv, or None."""
    script = argv[-1] if len(argv) >= 3 and "-c" in argv[1:-1] else ""
    at = script.find("eval ")
    if "shell-snapshots" not in script or at < 0:
        return None
    lexer = shlex.shlex(script[at + 5:], posix=True)
    lexer.whitespace_split = True
    try:
        command = lexer.get_token()
    except ValueError:
        return None
    return command or None


def background_commands(entry, profile):
    """The commands a chat's session runs in the background, named short: a
    background session's from its job (state.json's fan: its shells not
    done yet), else the shells Claude started below its process."""
    names = []
    job_id = entry.get("jobId")
    if entry.get("kind") == "bg" and valid_id(job_id):
        job = read_job([profile], job_id) or {}
        fan = job.get("fan") if isinstance(job.get("fan"), list) else []
        names = [f["label"] for f in fan if isinstance(f, dict) and f.get("kind") == "shell" and not f.get("doneAt")
                 and isinstance(f.get("label"), str) and f["label"].strip()]
    if not names and isinstance(entry.get("pid"), int) and is_alive(entry):
        for pid, _ in process_tree(entry["pid"]):
            try:
                with open(f"/proc/{pid}/cmdline", "rb") as f:
                    argv = [a.decode("utf-8", "replace") for a in f.read().split(b"\0") if a]
            except OSError:
                continue
            command = claude_shell_command(argv)
            if command:
                names.append(command)
    return [short_text(next((l for l in n.splitlines() if l.strip()), n), 60) for n in names]


def background_work(profiles, chat_id):
    """The session that has a chat open and is at work, as one whose turn a
    usage limit ended is on its background commands alone: (entry, profile
    it runs on, [its commands, named short]), or None. Not one in VS Code's
    Claude (its tab isn't Talpy Den's to end)."""
    for entry, runs_on in open_chats(profiles, chat_id):
        if entry.get("parkedJobId") or entry.get("entrypoint") == "claude-vscode":
            continue
        if session_state(entry) == "working":
            return entry, runs_on, background_commands(entry, runs_on)
    return None


def end_background_work(home, entry, profile, claude=None):
    """End a chat's session and the commands it runs in the background: a
    background session is stopped (claude stop), a chat in a terminal quits
    as with the stop button; what's left of its commands after that is
    ended too (end_leftovers). (ok, message)."""
    tree = process_tree(entry["pid"]) if isinstance(entry.get("pid"), int) and is_alive(entry) else []
    job_id = entry.get("jobId")
    if entry.get("kind") == "bg" and valid_id(job_id):
        ok, message = stop_background(profile, job_id, read_job([profile], job_id), home, claude)
        if ok:
            deadline = time.time() + END_WAIT
            while not process_gone(entry) and time.time() < deadline:
                time.sleep(0.2)
            end_leftovers(tree)
        return ok, message
    if entry.get("kind") == "interactive":
        return stop_chat(entry, busy_ok=True)
    return False, "It's open where Talpy Den can't end it"


def log_go_on(cache_root, text, now=None):
    """A dated line in cache_dir/go-on.log, of the go-ons that waited for a
    chat's background commands (the last GO_ON_LOG_LINES lines of the last
    GO_ON_LOG_DAYS days are kept)."""
    now = time.time() if now is None else now
    stamp, oldest = (datetime.fromtimestamp(at).strftime("%Y-%m-%d %H:%M:%S") for at in (now, now - GO_ON_LOG_DAYS * 86400))
    path = cache_root / "go-on.log"
    private_dir(cache_root)
    old = (read_plain(path, 4 << 20, link=False) or b"").decode("utf-8", "replace").splitlines()
    keep = [line for line in old[-(GO_ON_LOG_LINES - 1):] if line[:len(oldest)] >= oldest]
    keep.append(f"{stamp}  {' '.join(text.split())}")
    try:
        write_atomic(path, ("\n".join(keep) + "\n").encode("utf-8", "replace"), 0o600)
    except OSError:
        pass


# ---------------------------------------------------------------- several widgets at once
#
# The Plasma widget can run twice, e.g. on a panel and in the system tray.
# Each copy says it's there on every status check (--instance). The copy
# that has been running longest sends the notifications and plays the sounds,
# so they come once. Settings are shared: a copy saves them on every change
# (jump.py --save-settings) and the others take them over at their next check;
# a new copy takes over what the others use.

INSTANCE_GRACE_MS = 15000  # a copy not heard from for 3 of its check intervals plus this has gone


def elect_notifier(cache_root, instance, interval_ms, now_ms):
    """Note that this copy of the widget is running; is it the one that notifies?"""
    path = cache_root / "instances.json"
    private_dir(cache_root)
    with own_lock(cache_root, "instances"):
        data = own_json(path)
        seen = {}
        for key, v in (data.items() if isinstance(data, dict) else []):
            # (a copy noted "in the future" was noted before the clock was set back: it counts as gone, too,
            # or a copy that has closed would stay the one that notifies until the clock catches up)
            if isinstance(v, dict) and number(v.get("seen")) is not None and number(v.get("since")) is not None \
                    and abs(now_ms - v["seen"]) <= 3 * (number(v.get("interval")) or 2000) + INSTANCE_GRACE_MS:
                seen[key] = v
        me = seen.get(instance)
        seen[instance] = {"since": me["since"] if me else now_ms, "seen": now_ms, "interval": interval_ms}
        write_json_atomic(path, seen)
    first = min(seen.items(), key=lambda kv: (kv[1]["since"], kv[0]))[0]
    return first == instance


# ---------------------------------------------------------------- the jobs file
#
# The chats and their states, for other programs: a status bar, a desk
# display, a script (docs/how-it-works.md#the-jobs-file). Each check writes
# its own machine's: the copy that does the once-a-computer work (it notifies,
# or VS Code's leading window, or GNOME's copy) this computer's after its
# check, each SSH host's and container's check (remote.py --status) that
# place's, or takes them out when it couldn't reach it. Under a lock, as two
# checks can end at once; only when something changed, and in one go (a new
# file renamed over it): whoever reads it always gets a whole one, and can wait
# for that rename (inotify's IN_MOVED_TO on its folder) instead of reading it
# again and again.

JOBS_FILE_VERSION = 1
JOBS_HOST_FRESH_MS = 15 * 60_000  # a place nothing checks any more: its chats go once its last answer is this old


def jobs_file_path(home, cache_root):
    """$XDG_RUNTIME_DIR/talpy-den/jobs.json: private, in memory, gone when you log out. The runtime folder is
    your login's, so a check for another home than your account's (a sandbox, the tests) keeps its file in
    its own cache folder, as does a system without that folder."""
    import pwd
    runtime = os.environ.get("XDG_RUNTIME_DIR")
    try:
        own_home = Path(pwd.getpwuid(os.getuid()).pw_dir).resolve() == Path(home).resolve()
    except (KeyError, OSError):
        own_home = False
    if runtime and own_home and os.path.isdir(runtime):
        return Path(runtime) / "talpy-den" / "jobs.json"
    return cache_root / "jobs.json"


def place_jobs(groups, host="", where="local", offset_ms=0, holds=None, now_ms=0):
    """The jobs file's entries for the chats of groups (a status check's): of this computer (host ""), else
    of the SSH host or container host (where: "ssh", or its engine), their times put on this computer's
    clock (offset_ms: how far its clock is from this one's). Only what a status shows: no prompts, replies
    or what a chat asks. A chat you put aside (holds: held_chats's, of this place) is in it as its row shows
    it while its hold still holds at now_ms (hold_now, by the chat's first row, as the core's applyHolds):
    done, or idle snoozed (the core's shownState), not waiting."""
    jobs, verdicts = [], {}
    for g in groups if isinstance(groups, list) else []:
        for s in g.get("sessions") or [] if isinstance(g, dict) else []:
            if not isinstance(s, dict):
                continue
            state = s.get("state")
            chat = (s.get("chatId") or s.get("sessionId")) if holds else None
            hold = holds.get(chat) if isinstance(chat, str) else None
            if hold:
                if chat not in verdicts:
                    verdicts[chat] = hold_now(hold, s, now_ms)
                if verdicts[chat] == "on":
                    state = "done" if hold["kind"] == "done" else "idle"
            if state not in STATE_ORDER:
                continue
            since, started = number(s.get("since")), number(s.get("startedAt"))
            jobs.append({"id": (host + ":" if host else "") + str(s.get("key") or ""), "name": s.get("name") or "",
                         "state": state, "since": int(since + offset_ms) if since is not None else None,
                         "startedAt": int(started + offset_ms) if started is not None else None,
                         "account": g.get("name") or "", "folder": s.get("cwdShort") or "",
                         "host": host, "where": where})
    return jobs


def place_accounts(groups, host="", where="local", offset_ms=0):
    """The jobs file's accounts of groups (a status check's), each with its plan's usage: the windows as the
    widget shows them (one past its reset at 0%), their resets on this computer's clock. Its id is the
    account's (a one-way hash), the same on every machine it's logged in on."""
    accounts = []
    for g in groups if isinstance(groups, list) else []:
        if not isinstance(g, dict):
            continue
        limits = g.get("limits") if isinstance(g.get("limits"), dict) else {}
        windows = []
        for w in limits.get("windows") or []:
            if isinstance(w, dict) and isinstance(w.get("key"), str) and number(w.get("pct")) is not None:
                resets = number(w.get("resetsAt"))
                windows.append({"key": w["key"], "label": w.get("label") or w["key"], "pct": w["pct"],
                                "resetsAt": int(resets + offset_ms) if resets is not None else None})
        accounts.append({"id": str(g.get("id") or ""), "name": g.get("name") or "", "plan": g.get("plan") or "",
                         "host": host, "where": where, "windows": windows})
    return accounts


def place_fresh(cache_root, host, now_ms):
    """Whether the place's chats stay in the jobs file: this computer's always (its own check takes them
    out), an SSH host's or container's while its last answer (remote.py's, hosts/<host>.json) is fresh."""
    if not host:
        return True
    if not isinstance(host, str) or "/" in host or host.startswith("."):
        return False
    try:
        return now_ms - (host_answers(cache_root) / (host + ".json")).stat().st_mtime * 1000 <= JOBS_HOST_FRESH_MS
    except OSError:
        return False


def publish_jobs(path, cache_root, host, jobs, now_ms, accounts=None):
    """Put host's jobs and accounts (place_jobs' and place_accounts'; host "" for this computer; None: none,
    as its check failed) in the jobs file in place of its last ones, keeping the other places' while they're
    fresh, and write it if anything changed; True when it wrote. This computer's come first, then each
    place's by its name."""
    private_dir(cache_root)
    with own_lock(cache_root, "jobs"):
        old = own_json(path)
        old = old if isinstance(old, dict) and old.get("version") == JOBS_FILE_VERSION else None

        def merged(key, mine):
            last = old.get(key) if old is not None else None
            last = last if isinstance(last, list) else []
            others = [e for e in last if isinstance(e, dict) and e.get("host", "") != host
                      and place_fresh(cache_root, e.get("host", ""), now_ms)]
            return last, sorted(list(mine or []) + others, key=lambda e: (e.get("host", "") != "", e.get("host", "")))
        last_jobs, new_jobs = merged("jobs", jobs)
        last_accounts, new_accounts = merged("accounts", accounts)
        if old is not None and "accounts" in old and new_jobs == last_jobs and new_accounts == last_accounts:
            return False
        private_dir(path.parent)
        write_json_atomic(path, {"version": JOBS_FILE_VERSION, "updatedAt": now_ms, "jobs": new_jobs,
                                 "accounts": new_accounts}, private=True)
        return True


def config_defaults(main_xml=None):
    """{key: default} of the widget's settings (contents/config/main.xml)."""
    import xml.etree.ElementTree as ET
    path = main_xml or Path(__file__).resolve().parent.parent / "config" / "main.xml"
    try:
        root = ET.parse(str(path)).getroot()
    except (OSError, ET.ParseError):
        return {}
    ns = {"k": "http://www.kde.org/standards/kcfg/1.0"}
    defaults = {}
    for entry in root.iterfind(".//k:entry", ns):
        kind, text = entry.get("type"), (entry.findtext("k:default", "", ns) or "").strip()
        defaults[entry.get("name")] = (text == "true" if kind == "Bool" else int(text) if kind == "Int" and text
                                       else 0 if kind == "Int" else text)
    return defaults


def shared_settings(cache_root):
    """The settings the widgets share: {"at", "by", "values"}, or None."""
    data = read_json(state_dir(cache_root) / "settings.json")
    if not isinstance(data, dict) or not isinstance(data.get("values"), dict) or number(data.get("at")) is None:
        return None
    return {"at": data["at"], "by": str(data.get("by") or ""), "values": data["values"]}


def save_shared_settings(cache_root, by, values, now_ms, unless_default=False):
    """Save a widget's settings for the others (only known keys). With
    unless_default, settings that are all defaults (a widget nobody set up
    yet) aren't saved: they mustn't replace what another one uses."""
    defaults = config_defaults()
    values = {k: v for k, v in values.items() if k in defaults} if defaults else dict(values)
    if unless_default and defaults and all(values.get(k, d) == d for k, d in defaults.items()):
        return False, "Nothing set up yet"
    state = state_dir(cache_root)
    private_dir(state)
    write_json_atomic(state / "settings.json", {"at": now_ms, "by": by, "values": values}, private=True)  # (your SSH hosts are in it)
    return True, "Settings saved"


# ---------------------------------------------------------------- old chats
# Who deletes old chats and plans: Claude Code's own cleanup (its
# cleanupPeriodDays), or Talpy Den's in its place, which keeps what you
# starred (cleanup.py). One copy asks whether Talpy Den's daily run is due,
# in its status check: the one that notifies (--instance elected it, VS
# Code's --keep-going window) or GNOME's (--cleanup-check). Most checks
# that's two stats; a due run starts on its own, in the background, and
# the check doesn't wait for it.

CLEANUP_SETTING_FILE = "cleanup.json"  # (in the state folder: what's deleted is decided there, never in the cache)
CLEANUP_CHANGED_FILE = "cleanup-claude.json"  # (there too: what each settings.json said before it, cleanup.load_changed)
CLEANUP_STAMP = "cleanup-ran"  # (in the state folder: touched as a run starts)
CLEANUP_FOUND = "cleanup-found"  # (there too: when a run that comes long after the last one was first found due)
CLEANUP_EVERY_S = 86400
CLEANUP_LATE_S = 3 * CLEANUP_EVERY_S
CLEANUP_FOUND_S = 31 * CLEANUP_EVERY_S  # (such a note counts for so long: a computer used once a month cleans up too)


KEPT_FILES = ("stars.json", "keep.json", "queue.json", "hidden.json")  # (in the state folder: what the cleanup spares by)
KEEP_ALL_DAYS = 3649  # (cleanup.json's days with "Keep all")


def cleanup_days(data):
    """The days cleanup.json (data) keeps chats for, None when they can't be read. A limit is under "limit", and "days"
    says "Keep all" beside it: a copy from before 2.0 beside this one would clean by it too, but without what stays since.
    It writes the file without "limit": a choice made there counts as it is."""
    days = data.get("limit") if data.get("days") == KEEP_ALL_DAYS and "limit" in data else data.get("days")
    return days if isinstance(days, int) and not isinstance(days, bool) and 1 <= days <= KEEP_ALL_DAYS else None


IN_USE_UNREAD = "Which chats are in use can't be told (%s can't be read). No more chats are deleted until it can"


LEFT_EMPTY_S = 30 * 86400
LEFT_EMPTY = ". The file is empty: if %s isn't running, you can delete it"


def left_empty(path):
    """Whether a file has nothing in it, as a power cut leaves one."""
    data = read_plain(path, 65536)
    return data is not None and not data.strip(b"\0 \t\r\n")


def read_sure(path, gone=False, whose="Claude Code"):
    """The JSON object of a file another program (whose) writes, None when there's none. One that's there but isn't read as
    one (caught half written: looked at again) is an OSError: what it says isn't known then, for what deletes. gone: the
    process that writes it is gone, so one left empty says nothing once it's LEFT_EMPTY_S old."""
    for wait in (0, 0.02, 0.1):
        time.sleep(wait)
        data = read_json(path)
        if isinstance(data, dict):
            return data
        if not os.path.lexists(str(path)):
            return None
    empty = left_empty(path)
    if empty and gone and time.time() - (mtime(path) or time.time()) > LEFT_EMPTY_S:
        return None
    raise OSError(IN_USE_UNREAD % path + (LEFT_EMPTY % whose if empty else ""))


def kept_on(cache_root, host=""):
    """(chat ids, plan slugs) that stay on host ("": this computer; None: on
    any machine) whoever cleans up, as kept on this computer: starred, keeping
    going, a queued go-on or plan. OSError when one of KEPT_FILES is there but
    can't be read: what stays isn't known then, and nothing may go."""
    state = state_dir(cache_root)
    for name in KEPT_FILES:
        path = state / name
        if not os.path.lexists(path) and not os.path.exists(state / (STATE_MOVED if name in STATE_FILES else STATE_MOVED_LISTS)):
            path = cache_root / name  # (it couldn't be moved)
            unread = name in STATE_FILES or not isinstance(read_json(path, link=False), dict)
        else:
            unread = not isinstance(read_json(path), dict)
        if unread and os.path.lexists(path):
            raise OSError(f"What you starred, hid or keep going can't be read ({path}). No more chats are deleted until it can")
    # (and what an older version beside this one starred since: that can only keep more)
    stars = [load_stars(cache_root, older) for older in (False, True)]
    chats, plans = ({i["id"] for s in stars for i in s[kind] if host is None or i["host"] == host} for kind in STAR_KINDS)
    chats |= {k["chat"] for k in load_keep(cache_root)["chats"] if host is None or k["host"] == host}
    for t in load_queue(cache_root):
        if host is not None and (t.get("host") or "") != host:
            continue
        if valid_id(t.get("chat") or ""):
            chats.add(t["chat"])
        if isinstance(t.get("plan"), str) and PLAN_SLUG.match(t["plan"]):
            plans.add(t["plan"])
    # (a claude-acp chat is the Claude chat of its id: chatIdKey)
    chats |= {c[len(CLAUDE_ACP):] for c in chats if c.startswith(CLAUDE_ACP)}
    return chats, plans


# When you last had each chat in front of you, by review_key (opened.json), and the chats Talpy Chat has open, a file for
# each process that shows some (open-chats/<pid>-<word>.json: {"pid", "start": its procStart, "at", "open": [keys], "was":
# {key: when it was last open}}, as it opens and closes one and once an hour; an empty one: it couldn't be written).
# core/src/openedChats.ts writes both (the app and VS Code), in the state folder, and note_opened the first for the widget's
# Talpy Chat: a chat open there, or opened within the days kept, isn't an old one, whichever agent's.
OPENED = "opened.json"
OPEN_CHATS = "open-chats"
CLAUDE_ACP = "acp:claude-acp|"


def opened_on(cache_root, host="", since=0):
    """{chat id: when it was last open in Talpy Den, ms (now: it's open)} of the chats on host ("": this computer; None: on
    any machine). OSError when any of it is there but can't be read: whether a chat may go isn't known then. since (s): a
    process's note that wasn't written since says nothing that counts, read or not, once the process is gone, nor does one
    left empty that's LEFT_EMPTY_S old."""
    state, now, out = state_dir(cache_root), int(time.time() * 1000), {}

    def add(key, at):
        if isinstance(key, str) and type(at) in (int, float):
            where, _, chat = ("", "", key) if key.startswith("acp:") or "|" not in key else key.partition("|")
            if host in (None, where) and (AGENT_CHAT.fullmatch(chat) if chat.startswith("acp:") else valid_id(chat) and "," not in chat):
                for c in (chat, chat[len(CLAUDE_ACP):]) if chat.startswith(CLAUDE_ACP) else (chat,):
                    out[c] = max(int(at), out.get(c, 0))

    def refuse(path):
        raise OSError(f"Which chats are open, or were opened last, can't be read ({path}). No more chats are deleted until it can"
                      + (LEFT_EMPTY % "Talpy Den" if left_empty(path) else ""))

    path = state / OPENED
    data = read_json(path)
    if isinstance(data, dict) and isinstance(data.get("chats"), dict):
        for key, at in data["chats"].items():
            add(key, at)
    elif os.path.lexists(str(path)):
        refuse(path)
    for _again in range(3):
        try:
            names = [n for n in os.listdir(str(state / OPEN_CHATS)) if n.endswith(".json")]
        except FileNotFoundError:
            return out
        except OSError:
            refuse(state / OPEN_CHATS)
        went = False
        for path in (state / OPEN_CHATS / n for n in names):
            data = read_json(path)
            if data is None and not os.path.lexists(str(path)):
                went = True  # (a process that began took over what an ended one had: listed again)
                continue
            if not (isinstance(data, dict) and isinstance(data.get("open"), list) and isinstance(data.get("was"), dict)
                    and type(data.get("at")) is int):
                pid = re.match(r"\d+", path.name)
                at, ended = mtime(path) or 0, not (pid and may_run({"pid": int(pid.group())}))
                if ended and (at < since or at < time.time() - LEFT_EMPTY_S and left_empty(path)):
                    continue
                refuse(path)
            at = now if may_run({"pid": data.get("pid"), "procStart": data.get("start")}) else data["at"]
            for key in data["open"]:
                add(key, at)
            for key, was in data["was"].items():
                add(key, was)
        if not went:
            return out
    refuse(state / OPEN_CHATS)


OPENED_AGAIN_MS = 3600_000  # (a chat still open: noted anew once an hour at most, here and on a host)


def note_opened(cache_root, chat, host="", now_ms=None):
    """A window without the core (the Plasma widget's Talpy Chat: pane.py) shows a chat: its mark in OPENED, moved on once
    an hour. One that isn't as written is left as it is."""
    now_ms = int(time.time() * 1000) if now_ms is None else now_ms
    path, key = state_dir(cache_root) / OPENED, review_key(chat, host)

    def marks():
        data = read_json(path)
        if data is None and not os.path.lexists(str(path)):
            return {}
        return data["chats"] if isinstance(data, dict) and isinstance(data.get("chats"), dict) else None

    noted = marks()
    if noted is None or not valid_id(chat) or now_ms - (number(noted.get(key)) or 0) < OPENED_AGAIN_MS:
        return
    with own_lock(cache_root, "opened"):
        noted = marks()
        if noted is not None:
            write_json_atomic(path, {"chats": {**noted, key: now_ms}}, private=True)


# A machine that several computers show (an SSH host, a container) has one
# note of each: what that computer keeps of the chats and plans there
# (kept_on), so the cleanup one of them runs there spares what another
# starred (cleanup.kept_by_all). A computer sends its note with its own
# cleanup's run, and with a status check once it changed (--cleanup-note),
# or once the machine has it no more (--cleanup-noted).
# opened: the chats it had open there, and when last (opened_on).
# days, every: how long it keeps chats (Old chats), and whether every agent's.
# computer, name: a word for the computer, the same in each of its notes (computer_word), and its name, for whose choice it is.
# (by and computer are made from its computer-id and its machine: one set up with a copy of its home folder has that id too)
KEPT_NOTES_DIR = "cleanup-kept"  # (in the state folder there)
KEPT_NOTE_BY = re.compile(r"^[0-9a-f]{32}$")  # (a random word: which computer, and which name it has the machine under)
KEPT_NOTE_NAME = re.compile(r"[\w.-]{1,64}")
KEPT_NOTE_RACE_MS = 600_000
COMPUTER_ID = "computer-id"  # (state folder: a random word, this computer's own; it never leaves it)


def machine_id(files=("/etc/machine-id", "/var/lib/dbus/machine-id")):
    """What this computer has and no other: its machine id, else its name (as the core's computerId has it)."""
    return next((said.strip() for said in map(read_text, files) if KEPT_NOTE_BY.match(said or "")), os.uname().nodename)


def computer_word(cache_root, host=""):
    """The word this computer's notes have for it, whatever name they have the machine under (host: the one its note on that
    host goes by); "" while it has made none."""
    own = read_text(state_dir(cache_root) / COMPUTER_ID) or ""
    return hashlib.sha256(f"{own}|{machine_id()}|{host}".encode()).hexdigest()[:32] if KEPT_NOTE_BY.match(own) else ""


def note_kept(cache_root, text):
    """Keep a computer's note ({"by", "at": its time, "chats", "plans",
    "opened", "days", "every", "computer", "name"}, JSON), in place of its
    last one; one with nothing in it goes. Whether it's kept."""
    try:
        note = json.loads(text)
        by, at, chats, plans, opened = note["by"], int(note["at"]), note["chats"], note["plans"], note.get("opened") or {}
        if not KEPT_NOTE_BY.match(by) or not isinstance(chats, list) or not isinstance(plans, list) or not isinstance(opened, dict):
            return False
        path = state_dir(cache_root) / KEPT_NOTES_DIR / (by + ".json")
        last = read_json(path)
        if isinstance(last, dict) and 0 < (number(last.get("at")) or 0) - at < KEPT_NOTE_RACE_MS:
            return True  # (a check that began before that one, and got here after it)
        days = cleanup_days({"days": note.get("days")})
        who = {k: note[k] for k, is_one in (("computer", KEPT_NOTE_BY), ("name", KEPT_NOTE_NAME))
               if isinstance(note.get(k), str) and is_one.fullmatch(note[k])}
        if chats or plans or opened or days:
            private_dir(path.parent)
            write_json_atomic(path, {"at": at, "chats": chats, "plans": plans, **who, **({"opened": opened} if opened else {}),
                                     **({"days": days, "every": note.get("every") is True} if days else {})}, private=True)
        elif os.path.lexists(str(path)):
            os.unlink(str(path))
        return True
    except (OSError, ValueError, KeyError, TypeError):
        return False


def note_there(cache_root, by):
    """Whether the note of the computer that goes by this word is kept here (one left empty is sent anew)."""
    path = state_dir(cache_root) / KEPT_NOTES_DIR / (by + ".json")
    return bool(KEPT_NOTE_BY.match(by)) and os.path.lexists(str(path)) and not left_empty(path)


def cleanup_went_by(stamp):
    """The time the last daily run took for now, s (cleanup_by): when it ran, but for how far behind that it was (note_cleanup)."""
    behind = read_plain(stamp, 16) or b""
    return (mtime(stamp) or 0.0) - (int(behind) if re.fullmatch(rb"[0-9]{1,9}", behind) else 0)


def note_cleanup(stamp, now, by=None):
    """Note in the stamp that a daily run begins, and what it takes for now (by; None: now)."""
    write_atomic(stamp, b"%d" % max(0, now - (by or now)), 0o600)
    touch_own(stamp, now)


def cleanup_by(now, ran, chosen, found, days):
    """The time a daily run that's due takes for now, for how old a chat is; 0: it waits. One that comes long after the time
    the last one went by (ran) looks just as one does once the clock is ahead, when every chat would be old. It waits a day
    from when that was first found (found; 0: only now). One that isn't so late takes no more than a day for gone since that
    time, so with a clock that stays ahead the runs after it aren't earlier either. A run right after a choice (chosen) goes
    by the clock: what it deletes was shown and confirmed. All in s, but the days chats are kept for: of a short limit, a
    clock ahead by two thirds makes one used the day before old."""
    if now - max(ran, chosen) < min(CLEANUP_LATE_S, (days or CLEANUP_LATE_S) * CLEANUP_EVERY_S * 2 / 3):
        return now if chosen > ran else min(now, ran + CLEANUP_EVERY_S)
    return now if CLEANUP_EVERY_S <= now - found <= CLEANUP_FOUND_S else 0


def cleanup_due(cache_root, now):
    """Whether a run of cleanup.py is due (0: no; else what it takes for now,
    cleanup_by): the setting changed since the last one, or a day went by while Talpy Den cleans (or still has Claude Code's own
    cleanup to put back somewhere: "pending"), or while chats are shared
    between accounts (whoever cleans: their store, cleanup.tidy_store)?"""
    state = state_dir(cache_root)
    stamp, first = state / CLEANUP_STAMP, state / CLEANUP_FOUND
    changed = mtime(state / CLEANUP_SETTING_FILE) or 0.0  # (0: never set, Claude Code's own cleanup)
    changed = changed if changed <= now else 0.0  # (chosen while the clock was ahead: not due at each check till then)
    ran = mtime(stamp) or 0.0
    if ran >= changed and abs(now - ran) < CLEANUP_EVERY_S:  # (a clock set back doesn't hold it off for long)
        return 0
    data = read_json(state / CLEANUP_SETTING_FILE)
    due = isinstance(data, dict) and (data.get("mode") == "talpy" or data.get("pending") is True) \
        or shares_chats(Path.home()) or bool(names_in(host_answers(cache_root)))  # (a host may: cleanup.has_store)
    try:  # (asked again in a day, or once the setting changes)
        private_dir(state)
        found = mtime(first) or 0.0 if due else 0.0
        by = cleanup_by(now, cleanup_went_by(stamp), changed, found, cleanup_days(data) if isinstance(data, dict) else None) if due else 0
        if due and not by:
            if not 0 <= now - found < CLEANUP_EVERY_S:
                touch_own(first, now)
            return 0
        if found:
            os.unlink(str(first))
        note_cleanup(stamp, now, by)
    except OSError:
        return 0  # (it would be asked every check)
    return by


def shares_chats(home):
    """Whether the store of the chats shared between accounts has any."""
    return bool(names_in(shared_store(home)))


def start_cleanup(cache_root, extra_dirs=(), by=None):
    """Start cleanup.py --run in the background, on its own (not a child the
    check waits for; by: cleanup_by's): whether it started. The stamp first,
    so a check right after a change of the setting doesn't start another. Not
    on an SSH host, where this file comes on stdin: the computer that asks
    runs it there."""
    here = globals().get("__file__")
    script = os.path.join(os.path.dirname(os.path.abspath(here)), "cleanup.py") if here else ""
    if not script or not os.path.isfile(script):
        return False
    stamp = state_dir(cache_root) / CLEANUP_STAMP
    try:
        private_dir(stamp.parent)
        note_cleanup(stamp, time.time(), by)
    except OSError:
        pass
    import subprocess
    subprocess.Popen([sys.executable or "python3", "-I", script, "--run", *(["--by", str(int(by * 1000))] if by else []),
                      *("--config-dir=" + str(d) for d in extra_dirs)],
                     stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
                     start_new_session=True, close_fds=True, cwd=str(Path.home()))
    return True


# ---------------------------------------------------------------- prompt history

RECENT_PROJECTS = 6
HISTORY_TAIL_BYTES = 65536


def history_tail(profile):
    """Entries at the end of a profile's prompt history (history.jsonl)."""
    path = profile.path / "history.jsonl"
    try:
        size = path.stat().st_size
        with open(path, "rb") as f:
            f.seek(max(0, size - HISTORY_TAIL_BYTES))
            lines = f.read().splitlines()
    except OSError:
        return []
    if size > HISTORY_TAIL_BYTES:
        lines = lines[1:]  # probably cut in the middle
    entries = []
    for line in lines:
        try:
            e = json.loads(line)
        except (ValueError, RecursionError):
            continue
        if isinstance(e, dict):
            entries.append(e)
    return entries


def last_prompts(entries):
    """{session id: when you last sent it a prompt (ms)}."""
    last = {}
    for e in entries:
        sid, ts = e.get("sessionId"), number(e.get("timestamp"))
        if valid_id(sid) and ts:
            last[sid] = max(last.get(sid, 0), int(ts))
    return last


def recent_projects(histories, home):
    """Folders recently chatted in, newest first, from the profiles' prompt
    history (for "new chat in…"), each with when that was (lastUsed, ms).
    Skips folders that are gone and scratch folders inside Claude's own
    config dirs."""
    last_used = {}
    for entries in histories:
        for e in entries:
            folder, ts = e.get("project"), number(e.get("timestamp"))
            if isinstance(folder, str) and folder.startswith("/") and ts:
                last_used[folder] = max(last_used.get(folder, 0), ts)
    result = []
    for folder in sorted(last_used, key=lambda f: -last_used[f]):
        if any(part.startswith(".claude") for part in Path(folder).parts) or not os.path.isdir(folder):
            continue
        result.append({"path": folder, "short": short_path(folder, home), "lastUsed": int(last_used[folder])})
        if len(result) >= RECENT_PROJECTS:
            break
    return result


# ---------------------------------------------------------------- plan limits

CACHE_TTL_UNITS = {"s": 1000, "m": 60_000, "h": 3600_000}


def cache_ttl_ms(ttl):
    """A prompt cache's ttl as the status line gives it ("5m", "1h") in ms, or None."""
    if isinstance(ttl, str) and len(ttl) > 1 and ttl[-1] in CACHE_TTL_UNITS and ttl[:-1].isdigit():
        return int(ttl[:-1]) * CACHE_TTL_UNITS[ttl[-1]]
    return None


def limits_read_at(snap, mtime_ms):
    """When a status-line snapshot's plan usage (rate_limits) was read, in ms.
    Claude Code has it from the chat's last reply, and draws the status line
    again later with the same numbers: an idle chat's an hour after that
    reply, when its prompt cache goes cold. The snapshot written then is new,
    its numbers aren't (one at 32% after another chat's 100%). Its
    prompt_cache says when the last request went: expires_at less its ttl;
    without that (an older Claude Code), when the snapshot was written."""
    cache = snap.get("prompt_cache") if isinstance(snap, dict) else None
    if isinstance(cache, dict):
        expires, ttl = to_ms(number(cache.get("expires_at"))), cache_ttl_ms(cache.get("ttl"))
        if expires is not None and ttl is not None:
            return min(mtime_ms, expires - ttl)
    return mtime_ms


def snapshot_files(snapshot_root, profiles):
    """(mtime, path) of these profiles' status-line snapshots, newest first,
    leaving out ones filed under a link's name before the link was switched."""
    since = {}
    for p in profiles:
        for name, t in p.snapshot_sources.items():
            since[name] = max(t, since.get(name, t))
    files = []
    for name, t0 in since.items():
        try:
            with os.scandir(snapshot_root / name) as it:
                for e in it:
                    if e.name.endswith(".json") and not e.name.startswith("."):
                        try:
                            t = e.stat().st_mtime
                        except OSError:  # gone since it was listed (pruned by another copy): not the rest of the folder
                            continue
                        if t >= t0:
                            files.append((t, Path(e.path)))
        except OSError:
            continue
    files.sort(reverse=True)
    return files


def prune_snapshots(snapshot_root, now):
    if not names_in(snapshot_root):
        return   # (no status line of yours writes any)
    try:
        with own_folder(snapshot_root.parent, snapshot_root.name) as folder:
            accounts = os.listdir(folder)
    except OSError:
        return
    for account in accounts:
        try:
            with own_folder(snapshot_root.parent, snapshot_root.name, account) as folder:
                let_go(folder, SNAPSHOT_NAMES, SNAPSHOT_MAX_AGE, now=now)
        except OSError:
            continue


ENDED_WINDOWS_LOOKBACK = 12  # readings looked through for a window the newest one lacks


def limit_window(key, pct, resets_at, now_ms):
    """A plan window as the widget shows it; one past its reset is at 0%."""
    resets = to_ms(resets_at)
    reset = resets is not None and resets <= now_ms
    return {
        "key": key,
        "label": WINDOW_LABELS.get(key, key.replace("_", " ")),
        "pct": 0.0 if reset else float(pct),
        "resetsAt": None if reset else resets,
        "reset": reset,
        "endedAt": resets if reset else None,  # when the window that's over ended
    }


def in_window_order(windows):
    rank = {k: i for i, k in enumerate(WINDOW_ORDER)}
    return sorted(windows, key=lambda w: rank.get(w["key"], len(rank)))


def cached_usage_limits(profiles, now_ms):
    """The group's plan windows from Claude Code's own usage cache (the newest
    of its profiles'), or None."""
    best = None
    for p in profiles:
        cache = getattr(p, "usage_cache", None)
        at = number(cache.get("fetchedAtMs")) if isinstance(cache, dict) else None
        usage = cache.get("utilization") if at is not None else None
        if not isinstance(usage, dict) or (best is not None and at <= best["updatedAt"]):
            continue
        windows = [limit_window(key, usage[key]["utilization"], usage[key].get("resets_at"), now_ms)
                   for key in WINDOW_ORDER
                   if isinstance(usage.get(key), dict) and number(usage[key].get("utilization")) is not None]
        if windows:
            best = {"updatedAt": int(at), "windows": in_window_order(windows)}
    return best


def with_ended_windows(limits, older, now_ms):
    """Claude Code reports a weekly window only once there's usage in it, so
    the first replies after a reset come without it. A window the newest
    reading leaves out, that an older one had and that has ended since (within
    its own length), is shown as reset: at 0%, not gone."""
    have = {w["key"] for w in limits["windows"]}
    extra = []
    for windows in older:
        for w in windows:
            hours = window_hours(w["key"])
            if w["reset"] and w["key"] not in have and hours and now_ms - w["endedAt"] < hours * 3600_000:
                have.add(w["key"])
                extra.append(w)
    if not extra:
        return limits
    return {**limits, "windows": in_window_order(limits["windows"] + extra)}


def plan_limits(snapshot_root, profiles, now_ms):
    """Rate-limit windows of the group: from its newest reading, a status-line
    snapshot's (as of when it was read: limits_read_at, not when the snapshot
    was written) or Claude Code's own usage cache's. (An account used only in
    VS Code's panel, which runs no status line, had numbers from the last
    time a terminal chat ran on it.)"""
    cached = cached_usage_limits(profiles, now_ms)
    cached_at = cached["updatedAt"] if cached is not None else None
    readings = []  # [(when read, windows)], as the snapshots come (newest written first)
    newest = None
    for mtime, path in snapshot_files(snapshot_root, profiles):
        t = int(mtime * 1000)  # (a snapshot's numbers were read when it was written, or before)
        if cached_at is not None and t <= cached_at and (newest is None or newest <= cached_at):
            break  # (the cache's are newer than all the rest)
        if newest is not None and t <= newest and len(readings) > ENDED_WINDOWS_LOOKBACK:
            break  # (none of the rest is newer, and with_ended_windows has enough)
        snap = own_json(path)
        limits = snap.get("rate_limits") if isinstance(snap, dict) else None
        if not isinstance(limits, dict) or not limits or not snapshot_of(snap, [p.real for p in profiles]):
            continue  # (no plan usage in it, or another account's folder of the same name)
        windows = [limit_window(key, w["used_percentage"], w.get("resets_at"), now_ms)
                   for key, w in limits.items()
                   if isinstance(w, dict) and number(w.get("used_percentage")) is not None]
        if not windows:
            continue
        at = limits_read_at(snap, t)
        readings.append((at, windows))
        newest = at if newest is None else max(newest, at)
    readings.sort(key=lambda r: -r[0])  # (stable: of two read at once, the one written last first)
    if not readings or (cached_at is not None and cached_at >= readings[0][0]):
        return cached
    found = {"updatedAt": readings[0][0], "windows": in_window_order(readings[0][1])}
    older = [windows for _, windows in readings[1:ENDED_WINDOWS_LOOKBACK + 1]]
    if cached is not None:
        older.append(cached["windows"])
    return with_ended_windows(found, older, now_ms)


# ---------------------------------------------------------------- usage forecast
#
# Where a plan window's usage is heading at your pace. The status line only
# says how much is used now, so the checks keep a few points of each window
# (usage.json); the pace is the last hour's in the 5-hour window, and the
# window's so far in the weekly ones (or while there's no hour on record).

WINDOW_HOURS = {"five_hour": 5, "seven_day": 168, "seven_day_opus": 168, "seven_day_sonnet": 168}
PACE_LOOKBACK_MS = {"five_hour": 3600_000}
FORECAST_MIN_MS = 15 * 60_000  # too early in a window to tell its pace
USAGE_POINT_EVERY_MS = 10 * 60_000  # an unchanged value is still noted this often
USAGE_POINTS_KEPT = 300
USAGE_HISTORY_VERSION = 1
# The windows that ended are kept a while longer (usage-past.json), for looking
# back at how your limits went: thinned to a point per step of their usage
# (the time each step was first seen), and only while the Recap keeps its
# history (history.json, the setting "Keep a history beyond Claude's 30 days")
USAGE_PAST_FILE = "usage-past.json"
USAGE_PAST_VERSION = 1
USAGE_PAST_DAYS = 90
USAGE_PAST_STEP = {"five_hour": 5}  # percent; 1 in the weekly windows
# {"keep": false} once you turn the history off (week.py); "since": when it was
# last turned on or off or deleted (ms), for the SSH hosts and containers (history_setting)
HISTORY_SETTING_FILE = "history.json"


def history_file(cache_root):
    """history.json, in the state folder (state_dir): it reaches the SSH hosts
    and containers, which delete their plan's windows by it, so what's in the
    cache mustn't decide it. One an older version kept in the cache moves
    there the first time (.moved-history notes it, as move_to_state does)."""
    state = state_dir(cache_root)
    path = state / HISTORY_SETTING_FILE
    mark = state / ".moved-history"
    if not os.path.exists(mark):
        old = Path(cache_root) / HISTORY_SETTING_FILE
        try:
            private_dir(state)
            if os.path.lexists(old):
                if not os.path.lexists(path):
                    data = read_plain(old)  # (a plain file only, as ours is)
                    if data is not None:
                        write_atomic(path, data, 0o600, new=True)
                os.unlink(old)
            os.close(os.open(str(mark), os.O_CREAT | os.O_WRONLY, 0o600))
        except OSError:
            pass
    return path


def history_kept(cache_root):
    """Does the Recap keep its history (the setting is on unless turned off)?"""
    data = read_json(history_file(cache_root))
    return not (isinstance(data, dict) and data.get("keep") is False)


def history_setting(cache_root):
    """(keep, since): history_kept, and when it was last turned on or off or
    deleted (ms; None: never), what came before going with it."""
    data = read_json(history_file(cache_root))
    data = data if isinstance(data, dict) else {}
    since = data.get("since")
    return data.get("keep") is not False, since if isinstance(since, int) and since > 0 else None


def follow_history(cache_root, history):
    """An SSH host's or a container's usage-past.json follows the history
    setting of the computer that asks (history: its (keep, since), sent with
    the status check): off, it goes; written before since, it holds only
    windows from before then, and goes too (save_usage_past keeps none of those)."""
    keep, since = history
    path = cache_root / USAGE_PAST_FILE
    t = mtime(path)
    if t is not None and (not keep or (since is not None and t * 1000 < since)):
        try:
            path.unlink()
        except OSError:
            pass


def good_points(points):
    """The [ms, percent] pairs of a window's points as the cache has them: what's of another shape (another program may
    write in ~/.cache) is left out."""
    return [p for p in points if isinstance(p, list) and len(p) == 2 and number(p[0]) is not None and number(p[1]) is not None] \
        if isinstance(points, list) else []


def trimmed_points(points):
    """A window's points down to USAGE_POINTS_KEPT: first the repeats inside a
    run of one value (the run's first and last point stay, so it draws the
    same), then the oldest. Only a weekly window gets this long, and its
    pace doesn't use the points."""
    if len(points) <= USAGE_POINTS_KEPT:
        return points
    kept = [p for i, p in enumerate(points)
            if i == 0 or i == len(points) - 1 or not (points[i - 1][1] == p[1] == points[i + 1][1])]
    return kept[-USAGE_POINTS_KEPT:]


def past_points(key, points):
    """An ended window's points as usage-past.json keeps them: the first, the
    first one at each step up (5% in the 5-hour window, 1% in the weekly
    ones), any that went down, and the last value it reached."""
    step = USAGE_PAST_STEP.get(key, 1)
    kept = []
    for p in points:
        if not kept or p[1] >= kept[-1][1] + step or p[1] < kept[-1][1]:
            kept.append(p)
    if kept and points[-1][1] != kept[-1][1]:
        kept.append(points[-1])
    return kept


def save_usage_past(cache_root, ended, now_ms, history=None):
    """Add the windows that ended to usage-past.json and drop the ones older
    than USAGE_PAST_DAYS; with the history off there's none (the file goes).
    history: (keep, since) of the computer that asks (follow_history), else
    this one's setting."""
    path = cache_root / USAGE_PAST_FILE
    keep, since = history if history is not None else (history_kept(cache_root), None)
    if not keep:
        try:
            path.unlink()
        except OSError:
            pass
        return
    data = own_json(path)
    past = data.get("windows") if isinstance(data, dict) and data.get("version") == USAGE_PAST_VERSION else None
    past = [w for w in past if isinstance(w, dict) and number(w.get("resetsAt")) is not None
            and isinstance(w.get("group"), str) and isinstance(w.get("key"), str)] if isinstance(past, list) else []
    have = {(w.get("group"), w.get("key"), round(w["resetsAt"] / 120_000)): w for w in past}
    for w in ended:
        k = (w["group"], w["key"], round(w["resetsAt"] / 120_000))
        kept = have.get(k)
        if kept is None:
            have[k] = w
            past.append(w)
            continue
        # (one ended again, as when its reset time was off for a moment: its
        # readings joined, the plan it was first kept with stays)
        points = {p[0]: p[1] for p in good_points(kept.get("points")) + w["points"]}
        kept["points"] = past_points(w["key"], [[t, points[t]] for t in sorted(points)])
        kept["plan"] = kept.get("plan") or w.get("plan")
    cutoff = max(now_ms - USAGE_PAST_DAYS * 86400_000, since or 0)
    past = sorted((w for w in past if w["resetsAt"] >= cutoff), key=lambda w: w["resetsAt"])
    write_json_atomic(path, {"version": USAGE_PAST_VERSION, "windows": past}, private=True)


def window_hours(key):
    return WINDOW_HOURS.get(key) or (168 if str(key).startswith("seven_day") else None)


def same_window(a, b):
    """Two resets_at of the same window (they may differ by a few seconds)."""
    return isinstance(a, (int, float)) and isinstance(b, (int, float)) and abs(a - b) < 120_000


class UsageHistory:
    """Each account's plan usage over its current windows: {group id:
    {window key: {"resetsAt", "points": [[ms, percent], …]}}}, in usage.json.
    A window that ends goes on to usage-past.json: {"windows": [{"group",
    "key", "plan", "resetsAt", "points"}]}, oldest first."""

    def __init__(self, path):
        self.path = path
        data = own_json(path)
        ok = isinstance(data, dict) and data.get("version") == USAGE_HISTORY_VERSION and isinstance(data.get("groups"), dict)
        self.groups = {gid: {key: dict(rec, points=good_points(rec.get("points"))) if isinstance(rec, dict) else rec
                             for key, rec in windows.items()}
                       for gid, windows in data["groups"].items() if isinstance(windows, dict)} if ok else {}
        self.changed = False
        self.ended = []  # the windows that ended in this check, for usage-past.json
        self.now_ms = None
        self.history = None  # (keep, since) from the computer that asks (save_usage_past)

    def end(self, gid, key, rec, plan):
        """A window that's over (a new one began, or it reset a day ago)."""
        if not isinstance(rec, dict) or not isinstance(rec.get("resetsAt"), (int, float)) or not window_hours(key):
            return
        points = rec["points"]
        if points:
            self.ended.append({"group": gid, "key": key, "plan": plan, "resetsAt": rec["resetsAt"],
                               "points": past_points(key, points)})

    def points(self, gid, window):
        rec = (self.groups.get(gid) or {}).get(window["key"])
        if not isinstance(rec, dict) or not same_window(rec.get("resetsAt"), window.get("resetsAt")):
            return []
        return rec["points"]

    def record(self, gid, limits, now_ms, plan=None):
        """Note the group's usage as of its newest status-line snapshot (plan:
        its plan's name, kept with the windows that end)."""
        t = limits["updatedAt"]
        self.now_ms = now_ms
        if not isinstance(self.groups.get(gid), dict):
            self.groups[gid] = {}
        group = self.groups[gid]
        for w in limits["windows"]:
            if w["reset"] or not w["resetsAt"] or not window_hours(w["key"]):
                continue
            rec = group.get(w["key"])
            if not isinstance(rec, dict) or not same_window(rec.get("resetsAt"), w["resetsAt"]):
                self.end(gid, w["key"], rec, plan)  # (the window before, if there was one)
                rec = {"resetsAt": w["resetsAt"], "points": []}
            points = rec["points"]
            if points and t < points[-1][0] - 60_000:  # the clock was set back: those points are "from the future"
                points[:] = [p for p in points if p[0] <= t]
            last = points[-1] if points else None
            if last is None or (t > last[0] and (w["pct"] != last[1] or t - last[0] >= USAGE_POINT_EVERY_MS)):
                points.append([t, w["pct"]])
                points[:] = trimmed_points(points)
                group[w["key"]] = rec
                self.changed = True
        for key in [k for k, rec in group.items() if not isinstance(rec, dict)
                    or not isinstance(rec.get("resetsAt"), (int, float)) or rec["resetsAt"] < now_ms - 86400_000]:
            self.end(gid, key, group[key], plan)
            del group[key]  # a window that ended a day ago
            self.changed = True

    def save(self):
        if self.changed:
            try:
                write_json_atomic(self.path, {"version": USAGE_HISTORY_VERSION, "groups": self.groups})
            except OSError:
                pass
        if self.ended:
            try:
                save_usage_past(self.path.parent, self.ended, self.now_ms or int(time.time() * 1000), self.history)
            except OSError:
                pass
            self.ended = []


def usage_forecast(window, points, now_ms):
    """Where a plan window is heading at your pace, or None while that can't be told:
    evenPct: where an even pace through the window would be by now;
    rate: percent per hour; atReset: where it would be when the window resets;
    fullAt: when it would run out (ms), if that's before it resets;
    basis: "hour" (the last hour's pace) or "window" (the window's so far)."""
    hours = window_hours(window["key"])
    resets = window.get("resetsAt")
    if not hours or not resets or window.get("reset") or resets <= now_ms:
        return None
    length = hours * 3600_000
    start = resets - length
    elapsed = now_ms - start
    if elapsed < FORECAST_MIN_MS:
        return None
    pct = window["pct"]
    rate, basis = pct / (elapsed / 3600_000), "window"
    look = PACE_LOOKBACK_MS.get(window["key"])
    if look and now_ms - look > start:
        before = [p for p in points if p[0] <= now_ms - look]
        if before and now_ms > before[-1][0]:  # its pace since then (the point may be older than an hour)
            rate, basis = max(0.0, (pct - before[-1][1]) / ((now_ms - before[-1][0]) / 3600_000)), "hour"
    full_at = None
    if pct >= 100:
        at_reset = pct
    else:
        at_reset = pct + rate * (resets - now_ms) / 3600_000
        if rate > 0:
            when = now_ms + (100 - pct) / rate * 3600_000
            if when < resets:
                full_at = int(when)
    return {"evenPct": round(min(100.0, 100.0 * elapsed / length), 1), "rate": round(rate, 2),
            "atReset": round(min(at_reset, 999.0), 1), "fullAt": full_at, "basis": basis}


# ---------------------------------------------------------------- plan usage, fetched
#
# Claude's VS Code panel runs no status line, and Claude Code refreshes its
# own copy of the plan usage (cachedUsageUtilization) only when /usage runs:
# an account used only in the panel kept the numbers of its last terminal
# chat for days. So while one of its chats works (or ended a turn lately) and
# its newest numbers are older than the interval you set (--usage-refresh N
# minutes, 5 unless you set it; 0: never), a check has Claude Code fetch them,
# the way /usage does: `claude -p /usage` uses no tokens and saves no chat.
# Its hooks are off (the live hook would note it as a chat), and it runs in a
# folder of its own, whose session isn't listed (live_row), reading only your
# own settings: none of a folder's (-p skips the trust question, so settings
# put there, an apiKeyHelper or env, would apply), and no MCP server. At most
# once per interval per profile, whichever copy of the widget checks
# (usage-check.json).

USAGE_REFRESH_MINUTES = 5  # the interval unless you set one
USAGE_REFRESH_MAX_MINUTES = 60
# A chat whose turn ended up to the interval and this much ago still counts
# as at work: its last turn's usage is fetched once after the turn
USAGE_ACTIVE_MARGIN_MS = 5 * 60_000
USAGE_REFRESH_LIMIT = 60  # seconds the fetch may take (then it's ended)
# Refresh (--fetch-usage): an account's plan usage older than this is
# fetched now, chat at work or not, at most this often
USAGE_NOW_MS = 60_000
USAGE_CHECK_DIR = "usage-check"  # the folder it runs in, in the cache
USAGE_CHECK_SETTINGS = '{"disableAllHooks":true}'
# After the fetch: the empty projects/<folder>/memory/ Claude makes for the
# folder it runs in goes again ($1: that projects/<folder>; then the command)
USAGE_CHECK_SCRIPT = 'd=$1; shift; "$@"; rmdir "$d/memory" "$d" 2>/dev/null; exit 0'


def is_usage_check(cwd, folder=None):
    """Is cwd the folder the plan-usage fetches run in (folder: this
    computer's; another copy's cache may be elsewhere, but its folder has
    the same names)?"""
    if not isinstance(cwd, str) or not cwd:
        return False
    cwd = os.path.normpath(cwd)
    return cwd == (str(folder) if folder else None) or cwd.endswith("/talpy-den/" + USAGE_CHECK_DIR)


def chat_at_work(row, now_ms, every_ms):
    """Does a chat use the plan now: a process at work (not one whose turn
    is over while a background shell runs), or one whose turn ended in the
    last every_ms (the interval) + USAGE_ACTIVE_MARGIN_MS?"""
    if row.get("pid") is None:
        return False
    if row["state"] == "working" and row.get("reason") != "background shell":
        return True
    return now_ms - (row.get("since") or 0) < every_ms + USAGE_ACTIVE_MARGIN_MS


def usage_refresh_profile(members, limits, rows, now_ms, every_ms):
    """The profile of an account (members) whose plan usage Claude Code
    should fetch now, or None: when its newest numbers (limits, as
    plan_limits gives them) are older than every_ms (the interval), or there
    are none, the first of its profiles with a chat at work (rows: {real
    folder: its rows}). Only a profile logged in to a Claude account counts:
    its oauthAccount, and its login in .credentials.json (which isn't opened)."""
    if limits and now_ms - limits["updatedAt"] < every_ms:
        return None
    for p in members:
        if p.account_id is None or not os.path.isfile(str(p.path / ".credentials.json")):
            continue
        if any(chat_at_work(s, now_ms, every_ms) for s in rows.get(p.real, ())):
            return p
    return None


def usage_now_profile(members, limits, now_ms):
    """Refresh: the profile of an account whose plan usage Claude Code should
    fetch now, chat at work or not (its numbers are older than USAGE_NOW_MS,
    or there are none), or None: its first profile logged in to a Claude
    account."""
    if limits and now_ms - limits["updatedAt"] < USAGE_NOW_MS:
        return None
    return next((p for p in members if p.account_id is not None
                 and os.path.isfile(str(p.path / ".credentials.json"))), None)


def fetch_usage_now(home, cache_root, extra_dirs=(), now=None):
    """Refresh: have Claude Code fetch the plan usage of every account logged
    in whose numbers are older than USAGE_NOW_MS, chat at work or not:
    {"ok", "started": the profiles it was started for}."""
    now_ms = int((time.time() if now is None else now) * 1000)
    profiles = discover_profiles(home, extra_dirs)
    logged_out = logged_out_notes(cache_root)
    due = []
    for _gid, members in group_profiles(profiles):
        if all(needs_login(p, logged_out) for p in members):
            continue
        asked = usage_now_profile(members, plan_limits(cache_root / "statusline", members, now_ms), now_ms)
        if asked is not None:
            due.append(asked)
    return {"ok": True, "started": [p.label for p in refresh_usage(home, cache_root, due, now_ms, USAGE_NOW_MS)]}


def usage_fetches(cache_root):
    """{profile key (its real folder): when a fetch of its plan usage started}."""
    data = own_json(cache_root / "usage-check.json")
    started = data.get("started") if isinstance(data, dict) else None
    return {k: t for k, t in started.items() if number(t) is not None} if isinstance(started, dict) else {}


def claim_usage_refresh(cache_root, key, now_ms, every_ms):
    """Is it this check's turn to fetch the plan usage of the profile key (its
    real folder)? Not when any copy of the widget did in the last every_ms
    (the interval), or when another one is deciding right now; when it is,
    it's noted."""
    private_dir(cache_root)
    with own_lock(cache_root, "usage-check", wait=False) as held:
        if not held:
            return False
        data = own_json(cache_root / "usage-check.json")
        started = data.get("started") if isinstance(data, dict) else None
        started = {k: t for k, t in (started.items() if isinstance(started, dict) else ())
                   if number(t) is not None and now_ms - t < 86400_000}  # (a day on, forgotten)
        last = started.get(key)
        if last is not None and 0 <= now_ms - last < every_ms:  # (the clock set back: not)
            return False
        started[key] = now_ms
        write_json_atomic(cache_root / "usage-check.json", {"started": started})
        return True


def usage_refresh_command(profile, home, claude, folder):
    """(argv, env) of the command that has Claude Code fetch this profile's
    plan usage, run in folder: `claude -p /usage`, without hooks or a saved
    chat, ended after USAGE_REFRESH_LIMIT seconds (with timeout, if there is
    one); the empty memory folder Claude makes for folder goes after it."""
    import shutil
    env = {k: v for k, v in os.environ.items() if k not in SESSION_ENV}
    value = config_dir_value(profile, home)
    if value is None:
        env.pop("CLAUDE_CONFIG_DIR", None)
    else:
        env["CLAUDE_CONFIG_DIR"] = value
    folder_bin = os.path.dirname(claude)
    if folder_bin and os.path.isfile(os.path.join(folder_bin, "node")):
        env["PATH"] = folder_bin + os.pathsep + env.get("PATH", "")
    timeout = shutil.which("timeout")
    limit = [timeout, "-k", "10", str(USAGE_REFRESH_LIMIT)] if timeout else []
    projects = profile.path / "projects" / mangle(str(folder))
    argv = ["/bin/sh", "-c", USAGE_CHECK_SCRIPT, "sh", str(projects), *limit,
            claude, "-p", "/usage", "--no-session-persistence", "--setting-sources", "user", "--strict-mcp-config",
            "--settings", USAGE_CHECK_SETTINGS, "--output-format", "json"]
    return argv, env


def spawn_detached(argv, cwd, env):
    """Start argv on its own, not waited for (the check answers at once):
    nothing of ours open in it, in a session of its own. A check is a short
    process, so once it's gone, init takes it over and reaps it."""
    import subprocess
    return subprocess.Popen(argv, cwd=cwd, env=env, stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL,
                            stderr=subprocess.DEVNULL, start_new_session=True)


def refresh_usage(home, cache_root, due, now_ms, every_ms):
    """Have Claude Code fetch the plan usage of the profiles due
    (usage_refresh_profile's), each unless another check did in the last
    every_ms: the profiles it was started for. Nothing without a claude
    command (looked for as the status check does: cached_find_claude)."""
    if not due:
        return []
    claude = cached_find_claude(home, cache_root, now_ms / 1000)
    if claude is None:
        return []
    folder = cache_root / USAGE_CHECK_DIR
    own_dir(cache_root, USAGE_CHECK_DIR)
    started = []
    for p in due:
        if not claim_usage_refresh(cache_root, str(p.real), now_ms, every_ms):
            continue
        argv, env = usage_refresh_command(p, home, claude, folder)
        spawn_detached(argv, str(folder), env)
        started.append(p)
    return started


# ---------------------------------------------------------------- token totals


def empty_token_cache():
    return {"version": CACHE_VERSION, "scannedAt": 0, "files": {}, "messages": {}}


def transcript_files(profile):
    """(path, reached through a linked folder) of every transcript under the
    profile's projects/. Linked folders are followed: a shared chat's folder
    (its subagents) is a link into the shared store."""
    out, seen, stack = [], set(), [(profile.real / "projects", False)]
    while stack:
        folder, linked = stack.pop()
        try:
            real = os.path.realpath(folder)
            if real in seen:
                continue
            seen.add(real)
            with os.scandir(folder) as it:
                entries = list(it)
        except OSError:
            continue
        for e in entries:
            try:
                if e.is_dir():
                    stack.append((Path(e.path), linked or e.is_symlink()))
                elif e.name.endswith(".jsonl") and e.is_file() and not side_copy(e.name):
                    out.append((Path(e.path), linked))
            except OSError:
                continue
    return out


def token_cache_path(cache_root, profile):
    # Named after the real folder: ~/.claude can be switched between profiles. A file per CACHE_VERSION: copies of
    # different versions on one machine would throw each other's away, and read every transcript again each time
    return cache_root / f"tokens-{profile.key}-v{CACHE_VERSION}-{short_id(str(profile.real))[:8]}.json"


TOKEN_CACHE_KEEP_S = 7 * 86400  # another profile's token cache, not updated for this long, goes
TOKEN_CACHE_NAME = re.compile(r"^tokens-.+-[0-9a-f]{8}\.json$")  # token_cache_path's names, an older version's too
OLDEST_TOKEN_CACHE_NAME = re.compile(r"^tokens-\.claude[A-Za-z0-9_.-]*\.json$")  # (the first ones': no hash at the end)


def prune_token_caches(cache_root, profiles, now=None):
    """Delete token caches of profiles that are gone (or of an older version).
    Another copy of this script may watch other profiles (its own extra
    config dirs), so a cache this copy doesn't know is only deleted once no
    copy has updated it for a while. Nothing but what has such a name."""
    keep = {token_cache_path(cache_root, p).name for p in profiles}
    now = time.time() if now is None else now
    try:
        files = list(cache_root.glob("tokens-*.json"))
    except OSError:
        return
    for f in files:
        ours = TOKEN_CACHE_NAME.match(f.name)
        if f.name in keep or not (ours or OLDEST_TOKEN_CACHE_NAME.match(f.name)):
            continue
        if not ours or now - (mtime(f) or now) > TOKEN_CACHE_KEEP_S:
            try:
                f.unlink()
            except OSError:
                pass


def scan_transcripts(profile, cache, now):
    """Incrementally read new transcript lines into cache["messages"].

    messages: {message id: [day, model, input, output, cacheRead, cacheWrite,
    shared, project folder, chat id]}, shared = 1 when the transcript is
    hard-linked elsewhere or sits in a linked folder (a chat shared with
    another profile: it counts on both accounts). Claude writes one line per
    content block, each repeating the message's usage (the last one sometimes
    with the final output count), so lines are merged by message id with an
    element-wise max. Messages are kept TOKEN_DAYS; their per-day sums
    (history, for the stats) STATS_DAYS, read back that far on a cache's first scan.
    """
    days_back = TOKEN_DAYS if "history" in cache else STATS_DAYS
    cutoff_day = (date.fromtimestamp(now) - timedelta(days=days_back - 1)).isoformat()
    cutoff_mtime = now - days_back * 86400
    if "history" in cache:
        messages, old_files = {k: v for k, v in cache["messages"].items() if v[0] >= cutoff_day}, cache["files"]
    else:  # a cache from before the stats: read everything again, STATS_DAYS back
        messages, old_files = {}, {}
    files = {}
    # each chat's tokens count for the folder it started in (Claude may cd elsewhere)
    started_in = cache.get("chatFolders") if isinstance(cache.get("chatFolders"), dict) else {}

    def add(line, shared, chat):
        if b'"usage"' not in line:
            return
        try:
            e = json.loads(line)
        except (ValueError, RecursionError):
            return
        if not isinstance(e, dict) or e.get("type") != "assistant" or not isinstance(e.get("message"), dict):
            return
        m = e["message"]
        u = m.get("usage")
        if not isinstance(u, dict):
            return
        day = local_day(e.get("timestamp"))
        if day is None or day < cutoff_day:
            return
        vals = [int(number(u.get(k)) or 0) for k in (
            "input_tokens", "output_tokens", "cache_read_input_tokens", "cache_creation_input_tokens")]
        if not any(vals):
            return
        key = m.get("id") or e.get("requestId") or e.get("uuid")
        if not isinstance(key, str) or not key:
            return
        prev = messages.get(key)
        cwd = e.get("cwd") if isinstance(e.get("cwd"), str) else ""
        if cwd:
            cwd = started_in.setdefault(chat, cwd)
        if prev:
            vals = [max(a, b) for a, b in zip(prev[2:6], vals)]
            day = prev[0]
            shared = shared or bool(prev[6])
            cwd = cwd or (prev[7] if len(prev) > 7 else "")
        model = m.get("model") if isinstance(m.get("model"), str) and m.get("model") else "unknown"
        messages[key] = [day, model, *vals, int(shared), cwd, chat]

    shared_chats = set()  # the chats whose transcripts are shared now
    below = len(profile.real.parts) + 1  # (projects/)
    for path, linked in transcript_files(profile):
        try:
            st = path.stat()
        except OSError:
            continue
        parts = path.parts[below:]  # <project>/<chat>.jsonl, or <project>/<chat>/subagents/… (a workflow's agents: deeper)
        chat = parts[1] if len(parts) > 3 and parts[2] == "subagents" else path.stem
        if st.st_nlink > 1 or linked:
            shared_chats.add(chat)
        rec = old_files.get(str(path))
        offset = 0
        if rec and rec.get("ino") == st.st_ino and rec.get("offset", 0) <= st.st_size:
            offset = rec["offset"]
        if offset == 0 and st.st_mtime < cutoff_mtime:
            offset = st.st_size  # untouched for longer than we keep data
        elif offset < st.st_size:
            try:
                with open(path, "rb") as f:  # line by line: a first scan can be 50 MB
                    f.seek(offset)
                    for line in f:
                        if not line.endswith(b"\n"):
                            break  # never consume a half-written last line
                        add(line, st.st_nlink > 1 or linked, chat)
                        offset += len(line)
            except OSError:
                pass
        files[str(path)] = {"offset": offset, "ino": st.st_ino}

    for v in messages.values():  # shared after its messages were read: the other account counts them all, too
        if len(v) > 8 and not v[6] and v[8] in shared_chats:
            v[6] = 1

    stats_from = (date.fromtimestamp(now) - timedelta(days=STATS_DAYS - 1)).isoformat()
    history = {d: v for d, v in (cache.get("history") or {}).items() if d >= stats_from}
    history.update(day_history(messages))  # days still in messages: summed again
    keep_from = (date.fromtimestamp(now) - timedelta(days=TOKEN_DAYS - 1)).isoformat()
    messages = {k: v for k, v in messages.items() if v[0] >= keep_from}
    cache["files"], cache["messages"], cache["scannedAt"], cache["history"] = files, messages, now, history
    listed = {v[8] for v in messages.values() if len(v) > 8} | {c for h in history.values() for c in h.get("chats", [])}
    cache["chatFolders"] = {c: f for c, f in started_in.items() if c in listed}
    cache["days"], cache["daysAt"] = day_totals(messages), now
    cache["prompts"] = scan_prompts(profile, cache.get("prompts"), stats_from)
    return cache


def day_history(messages):
    """Messages summed per day for the stats: {day: {"models": {model:
    [input, output, cacheRead, cacheWrite, messages]}, "projects": {folder:
    [tokens, output]}, "chats": [chat ids], "shared": {chat id: {"models",
    "projects"}}: the part of those in chats shared with other profiles, so
    the stats count them once when the messages are gone (count_once)}}."""
    out = {}
    for day, model, *rest in messages.values():
        vals = rest[:4]
        shared = len(rest) > 4 and bool(rest[4])
        project = rest[5] if len(rest) > 5 else ""
        chat = rest[6] if len(rest) > 6 else ""
        h = out.setdefault(day, {"models": {}, "projects": {}, "chats": [], "shared": {}})
        for sums in [h] + ([h["shared"].setdefault(chat, {"models": {}, "projects": {}})] if shared and chat else []):
            row = sums["models"].setdefault(model, [0, 0, 0, 0, 0])
            for i, v in enumerate(vals):
                row[i] += v
            row[4] += 1
            if project:
                pr = sums["projects"].setdefault(project, [0, 0])
                pr[0] += sum(vals)
                pr[1] += vals[1]
        if chat and chat not in h["chats"]:
            h["chats"].append(chat)
    return out


def count_once(histories):
    """Several profiles' day_history with each chat counted once on each day:
    a chat that more than one of them has on a day (one transcript linked
    into each) is taken out of all but one, by its sums kept apart ("shared";
    one with none kept apart, e.g. read before the chat was shared, is the
    one that counts it)."""
    out = [dict(h) for h in histories]
    for day in {d for h in histories for d in h}:
        holders = {}
        for i, h in enumerate(histories):
            if isinstance(h.get(day), dict):
                for chat in h[day].get("chats") or []:
                    holders.setdefault(chat, []).append(i)
        for chat, held in holders.items():
            apart = [i for i in held if isinstance((histories[i][day].get("shared") or {}).get(chat), dict)]
            if len(held) < 2 or not apart:
                continue
            keep = next((i for i in held if i not in apart), apart[0])
            for i in apart:
                if i != keep:
                    out[i][day] = without(out[i][day], histories[i][day]["shared"][chat])
    return out


def without(h, part):
    """A day of day_history with the sums of part (its "shared" of a chat) taken out."""
    h = dict(h, models=dict(h.get("models") or {}), projects=dict(h.get("projects") or {}))
    for section, size in (("models", 5), ("projects", 2)):
        for key, row in (part.get(section) or {}).items():
            have = h[section].get(key)
            if isinstance(have, list) and len(have) == size and isinstance(row, list) and len(row) == size:
                h[section][key] = [max(0, a - b) for a, b in zip(have, row)]
    return h


def scan_prompts(profile, rec, stats_from):
    """Your prompts per day and folder, from the profile's history.jsonl
    (read where it grew): {"offset", "ino", "days": {day: {folder: count}}}."""
    path = profile.real / "history.jsonl"
    rec = rec if isinstance(rec, dict) and isinstance(rec.get("days"), dict) else {"offset": 0, "ino": None, "days": {}}
    try:
        st = path.stat()
    except OSError:
        return {"offset": 0, "ino": None, "days": {}}
    offset = rec.get("offset", 0) if rec.get("ino") == st.st_ino and rec.get("offset", 0) <= st.st_size else 0
    days = {d: v for d, v in rec["days"].items() if d >= stats_from} if offset else {}
    if offset < st.st_size:
        try:
            with open(path, "rb") as f:
                f.seek(offset)
                chunk = f.read()
        except OSError:
            chunk = b""
        end = chunk.rfind(b"\n")
        if end >= 0:
            for line in chunk[:end].splitlines():
                try:
                    e = json.loads(line)
                except (ValueError, RecursionError):
                    continue
                day = local_day(e.get("timestamp")) if isinstance(e, dict) else None
                if day is None or day < stats_from:
                    continue
                folder = e.get("project") if isinstance(e.get("project"), str) else ""
                by_folder = days.setdefault(day, {})
                by_folder[folder] = by_folder.get(folder, 0) + 1
            offset += end + 1
    return {"offset": offset, "ino": st.st_ino, "days": days}


def token_stats(caches, now, home, shown=STATS_SHOWN_DAYS):
    """The last days of an account, for its stats: {"days": [{"day", "total",
    "output", "messages", "chats", "prompts"}] oldest first, "projects":
    [{"name", "path", "total", "output", "prompts"}] busiest first, "models":
    [{"model", "total"}], "sum": {"total", "output", "chats", "prompts",
    "activeDays"}}, or None before any history is kept."""
    if not any(isinstance(c.get("history"), dict) for c in caches):
        return None
    today = date.fromtimestamp(now)
    names = [(today - timedelta(days=i)).isoformat() for i in range(shown - 1, -1, -1)]
    first = names[0]
    days = {d: {"day": d, "total": 0, "output": 0, "messages": 0, "chats": set(), "prompts": 0} for d in names}
    projects, models = {}, {}
    histories = [cache.get("history") or {} for cache in caches]
    if len(caches) > 1:  # the days the caches still have messages of: each message once
        recent = day_history(merged_messages(caches))
        histories = count_once([{d: h for d, h in history.items() if d not in recent} for history in histories])
        histories.append(recent)
    for history in histories:
        for day, h in history.items():
            if day < first or day not in days or not isinstance(h, dict):
                continue
            d = days[day]
            for model, row in (h.get("models") or {}).items():
                if isinstance(row, list) and len(row) == 5:
                    d["total"] += sum(row[:4])
                    d["output"] += row[1]
                    d["messages"] += row[4]
                    models[model] = models.get(model, 0) + sum(row[:4])
            for folder, sums in (h.get("projects") or {}).items():
                if isinstance(sums, list) and len(sums) == 2:
                    p = projects.setdefault(folder, {"total": 0, "output": 0, "prompts": 0})
                    p["total"] += sums[0]
                    p["output"] += sums[1]
            d["chats"].update(h.get("chats") or [])
    for cache in caches:  # each profile's own prompts (its history.jsonl)
        for day, by_folder in ((cache.get("prompts") or {}).get("days") or {}).items():
            if day in days and isinstance(by_folder, dict):
                for folder, n in by_folder.items():
                    days[day]["prompts"] += n
                    projects.setdefault(folder, {"total": 0, "output": 0, "prompts": 0})["prompts"] += n
    chats = set()
    for d in days.values():
        chats |= d["chats"]
        d["chats"] = len(d["chats"])
    rows = [days[n] for n in names]
    top = sorted(((f, p) for f, p in projects.items() if f and p["total"]), key=lambda fp: (-fp[1]["total"], -fp[1]["prompts"]))
    return {
        "days": rows,
        "projects": [{"name": "~" if short_path(f, home) == "~" else os.path.basename(f.rstrip("/")) or f,
                      "path": short_path(f, home), **p} for f, p in top[:6]],
        "models": [{"model": model_label(m) or m, "total": t}
                   for m, t in sorted(models.items(), key=lambda mt: -mt[1]) if t],
        "sum": {"total": sum(d["total"] for d in rows), "output": sum(d["output"] for d in rows),
                "chats": len(chats), "prompts": sum(d["prompts"] for d in rows),
                "activeDays": sum(1 for d in rows if d["messages"] or d["prompts"])},
    }


def day_totals(messages):
    """The messages summed per day and model: {day: {model: [input, output,
    cacheRead, cacheWrite, messages, shared tokens]}}. Kept with the cache, so
    a status check (every 2 s) adds up a few rows, not every message of the
    week (thousands for a busy week)."""
    days = {}
    for day, model, *rest in messages.values():
        vals, shared = rest[:4], bool(rest[4]) if len(rest) > 4 else False
        row = days.setdefault(day, {}).setdefault(model, [0, 0, 0, 0, 0, 0])
        for i, v in enumerate(vals):
            row[i] += v
        row[4] += 1
        if shared:
            row[5] += sum(vals)
    return days


def load_token_cache(cache_root, profile, now, lock_held):
    """A profile's token cache, as kept_json keeps it (only to be read); scanned again when that's due and
    this check holds the lock, in a copy read for it (the scan changes what it's given)."""
    path = token_cache_path(cache_root, profile)

    def valid(cache):
        return cache if isinstance(cache, dict) and cache.get("version") == CACHE_VERSION else empty_token_cache()
    cache = valid(kept_json(path, own=True))
    since = now - (number(cache.get("scannedAt")) or 0)
    # a scan "from the future" (the clock was set back since) is due too
    if lock_held and (since >= TOKEN_SCAN_INTERVAL or since < -TOKEN_SCAN_INTERVAL):
        cache = scan_transcripts(profile, valid(own_json(path)), now)
        try:
            write_json_atomic(path, cache)
        except OSError:
            pass
    return cache


def merged_messages(caches):
    """The messages of several profiles' caches, each once: profiles logged
    into one account can hold the same message (a chat shared between them,
    or a copy of one)."""
    merged = {}
    for cache in caches:
        for key, value in (cache.get("messages") or {}).items():
            merged.setdefault(key, value)
    return merged


def token_totals(caches, now):
    today = date.fromtimestamp(now).isoformat()
    week_start = (date.fromtimestamp(now) - timedelta(days=6)).isoformat()
    keys = ("input", "output", "cacheRead", "cacheWrite")

    def zero():
        return dict(dict.fromkeys(keys, 0), total=0, messages=0, shared=0)

    totals = {"today": zero(), "week": zero()}
    models = {}
    if len(caches) > 1:
        sums = [day_totals(merged_messages(caches))]
    else:
        sums = []
        for cache in caches:
            days = cache.get("days")
            if not isinstance(days, dict) or cache.get("daysAt") != cache.get("scannedAt"):
                # saved before the sums were kept, or rescanned by an older version
                days = day_totals(cache["messages"])
            sums.append(days)
    for days in sums:
        for day, by_model in days.items():
            if day < week_start or not isinstance(by_model, dict):
                continue
            buckets = [totals["week"]] + ([totals["today"]] if day == today else [])
            for model, row in by_model.items():
                if not isinstance(row, list) or len(row) != 6:
                    continue
                vals, count, shared = row[:4], row[4], row[5]
                for b in buckets:
                    for k, v in zip(keys, vals):
                        b[k] += v
                    b["total"] += sum(vals)
                    b["messages"] += count
                    b["shared"] += shared
                models[model] = models.get(model, 0) + sum(vals)
    totals["models"] = [{"model": m, "total": t} for m, t in sorted(models.items(), key=lambda x: -x[1])]
    return totals


class ScanLock:
    """Non-blocking lock so overlapping polls don't scan transcripts twice."""

    def __init__(self, path):
        self.path, self.fd, self.held = path, None, False

    def __enter__(self):
        try:
            self.path.parent.mkdir(parents=True, exist_ok=True)
            self.fd = os.open(self.path, os.O_CREAT | os.O_RDWR, 0o600)
            fcntl.flock(self.fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
            self.held = True
        except OSError:
            self.held = False
        return self

    def __exit__(self, *exc):
        if self.fd is not None:
            os.close(self.fd)


# ---------------------------------------------------------------- dismissed sessions


_ROOTS = set()  # (the cache folders own_root looked at in this run, or this status check: start_check)


def cache_dir(home):
    return own_root(Path(os.environ.get("XDG_CACHE_HOME") or home / ".cache") / "talpy-den")


def own_root(root):
    """root, Talpy Den's cache folder, looked at once a run (and once a status check): a link there is followed only
    when the folder was one, to the same place, at the first run that noted it (note_root). Else another program put
    it there (it may be given ~/.cache alone, and names a folder of yours it can't write in itself): it goes, and a
    folder of our own takes its place."""
    key = str(root)
    if key in _ROOTS:
        return root
    _ROOTS.add(key)
    try:
        if stat.S_ISLNK(os.lstat(key).st_mode):
            note = read_json(state_dir(root) / ROOT_NOTE, 65536)
            if not isinstance(note, dict) or note.get("link") != os.path.realpath(key):
                os.unlink(key)
                os.mkdir(key, 0o700)
    except OSError:
        pass
    return root


# What Talpy Den acts on by itself is kept apart from the cache: other
# programs are sometimes given ~/.cache (a container sharing pip's
# downloads), and must not be able to queue a task, keep a chat going, change
# the settings every copy takes over, the rules the Permissions tab undoes,
# which user Talpy Den works as in a container or the containers VS Code may
# attach to, nor answer a permission prompt, nor silence a chat's
# notifications (marks.json: Notify me), name the claude command to run
# (claude.json) or what a click runs on a host (hosts/), change the code sent
# there (packed/), nor take away what keeps a chat from the cleanup (stars.json,
# hidden.json, opened.json, open-chats/, cleanup-noted/). STATE_FILES are those an older version kept in the cache, which
# the first check moves (move_to_state), STATE_LISTS those moved since 2.0;
# marks.json was always kept in state, so it's never taken from the cache, and
# LEFT_BEHIND, what names something to run or is worked out again anyway, is
# deleted there, never taken either.
# Every lock is in state too (own_lock): one held for good, or a pipe under
# its name, would stop every check.
STATE_FILES = ("queue.json", "keep.json", "settings.json", "rules.json", "containers.json")
STATE_LISTS = ("stars.json", "hidden.json")
LEFT_BEHIND = ("claude.json", "hosts", "packed", "cleanup-noted", "cleanup-ran", "dictation")
STATE_MOVED, STATE_MOVED_LISTS = ".moved", ".moved-lists"  # (once each: the marks that they were)
ROOT_NOTE = "cache-folder.json"  # (what the cache folder was then: {"link": where the link to it leads, or null})
_STATE = {}  # (state_dir's answers)


def state_dir(cache_root):
    """The folder of what Talpy Den acts on (STATE_FILES, the permission
    hook's requests), beside the cache folder: $XDG_STATE_HOME/talpy-den for
    the usual cache when that's set, else ~/.local/state/talpy-den for
    ~/.cache/talpy-den (<home>/.local/state/<name> for any <home>/.cache/<name>),
    state/<name> in the folder of any other cache folder <name> (as the
    permission hook finds it). What an older version kept in the cache moves
    there the first time (move_to_state)."""
    key = (str(cache_root), os.environ.get("XDG_CACHE_HOME"), os.environ.get("XDG_STATE_HOME"), os.environ.get("HOME"))
    state = _STATE.get(key)  # (worked out once a run)
    if state is None:
        cache_root = Path(cache_root)
        usual = Path(os.environ.get("XDG_CACHE_HOME") or Path.home() / ".cache") / "talpy-den"
        if os.environ.get("XDG_STATE_HOME") and cache_root == usual:
            state = Path(os.environ["XDG_STATE_HOME"]) / "talpy-den"
        elif cache_root.parent.name == ".cache":
            state = cache_root.parent.parent / ".local" / "state" / cache_root.name
        else:
            state = cache_root.parent / "state" / cache_root.name
        _STATE[key] = state
        if not os.path.exists(state / STATE_MOVED_LISTS):
            move_to_state(cache_root, state)
    return state


def move_to_state(cache_root, state):
    """What an older version kept in the cache moves to state, at the first
    check (STATE_FILES: STATE_MOVED notes it; STATE_LISTS: STATE_MOVED_LISTS;
    so one put in the cache later is never taken): under a lock, so two checks
    starting at once move them once and anything else needing them waits until
    they're there. A file already in state stays; the cache's copy goes either
    way, but for STATE_LISTS': an older version still in use beside this one
    (a desktop widget's) goes by it, so it's kept up with (keep_list)."""
    names = (() if os.path.exists(state / STATE_MOVED) else STATE_FILES) + STATE_LISTS
    there = [n for n in names if os.path.lexists(cache_root / n)]
    try:  # (made now, with nothing to move too: only what an older version left is ever taken)
        private_dir(state)
        fd = os.open(str(state / ".moved.lock"), os.O_CREAT | os.O_RDWR | getattr(os, "O_CLOEXEC", 0), 0o600)
    except OSError:
        return
    try:
        fcntl.flock(fd, fcntl.LOCK_EX)
        if os.path.exists(state / STATE_MOVED_LISTS):
            return
        failed = set()  # (one that couldn't be read or written: its mark waits, and the next check tries again)
        for name in there:
            if name in STATE_FILES and os.path.exists(state / STATE_MOVED):  # (moved while this one waited)
                continue
            old, new = cache_root / name, state / name
            try:
                if not os.path.lexists(new):
                    data = read_plain(old, OWN_JSON_MAX, link=False)  # (a plain file only, as one of ours is)
                    if data is not None:
                        write_atomic(new, data, 0o600, new=True)
                    elif stat.S_ISREG(os.lstat(old).st_mode) and os.lstat(old).st_size <= OWN_JSON_MAX:
                        raise OSError("it can't be read")
                if name not in STATE_LISTS:
                    os.unlink(old)
            except FileNotFoundError:  # (gone meanwhile)
                pass
            except OSError:
                failed.add(name)
        note_root(cache_root, state)
        leave_behind(cache_root)
        for mark, moved in ((STATE_MOVED, STATE_FILES), (STATE_MOVED_LISTS, STATE_LISTS)):
            if not failed.intersection(moved):
                os.close(os.open(str(state / mark), os.O_CREAT | os.O_WRONLY, 0o600))
    except OSError:
        pass
    finally:
        os.close(fd)


def note_root(cache_root, state):
    """Note what the cache folder is now, for own_root: a folder (or nothing yet), or a link and where it leads (you
    may keep it on another disk)."""
    link = os.path.realpath(str(cache_root)) if os.path.islink(str(cache_root)) else None
    write_atomic(state / ROOT_NOTE, json.dumps({"link": link}).encode(), 0o600)


def leave_behind(cache_root):
    """LEFT_BEHIND and the locks kept in the cache until now go from there."""
    try:
        with own_folder(cache_root) as folder:
            for name in os.listdir(folder):
                if name in LEFT_BEHIND or name.endswith(".lock"):
                    try:
                        take_out(folder, name)
                    except (OSError, RecursionError):
                        pass
    except OSError:
        pass


def state_refused(state, exc):
    """What to say when the state folder can't be written: a program run with sudo made ~/.local/state first, so it's
    root's, or it's read-only."""
    why = f"Talpy Den can't write to its folder {short_path(state, Path.home())} ({exc.strerror or exc})"
    if exc.errno not in (errno.EACCES, errno.EPERM):
        return why
    return f'{why}. If it isn\'t yours, take it back: sudo chown -R "$USER" {shlex.quote(str(state.parent))}'


@contextlib.contextmanager
def own_lock(cache_root, name, wait=True):
    """Held (with) while name's file is read, changed and written: every copy of Talpy Den does. In the state folder,
    never the cache. wait: for the one that holds it; else whether it's held now is what with gives."""
    state = state_dir(cache_root)
    try:
        private_dir(state)
        fd = os.open(str(state / (name + ".lock")), os.O_CREAT | os.O_RDWR | getattr(os, "O_CLOEXEC", 0), 0o600)
    except OSError as exc:
        raise OSError(state_refused(state, exc)) from exc
    try:
        try:
            fcntl.flock(fd, fcntl.LOCK_EX | (0 if wait else fcntl.LOCK_NB))
            held = True
        except BlockingIOError:
            held = False
        yield held
    finally:
        os.close(fd)  # (the lock goes with it)


def adopt_legacy_dirs(home):
    """The folders an earlier version kept under its first name, claude-widget
    (in the cache and in ~/.local/share), move to talpy-den. A link stays under
    the old name: Claude's settings (the hooks) and the status-line snippet
    still name it until the next ./install.sh brings them up to date."""
    cache_dir(home)  # (looked at first: nothing moves through a link another program put in its place)
    for base in (Path(os.environ.get("XDG_CACHE_HOME") or home / ".cache"),
                 Path(os.environ.get("XDG_DATA_HOME") or home / ".local" / "share")):
        old, new = base / "claude-widget", base / "talpy-den"
        try:
            if old.is_symlink() or not old.is_dir():
                continue
            new.mkdir(parents=True, exist_ok=True)
            os.chmod(new, 0o700)
            for child in list(old.iterdir()):
                if not os.path.lexists(new / child.name):
                    os.rename(child, new / child.name)
            old.rmdir()  # (not while something is left in it: then it stays as it was)
            os.symlink(new, old)
        except OSError:
            continue


# ---------------------------------------------------------------- starred chats and plans
#
# Chats and plans you starred stay at hand: each account lists its starred
# ones however old they are (group["starred"], group["starredPlans"]). The
# stars are this computer's (stars.json in the state folder, as Talpy Den's
# cleanup keeps what's in it; an SSH host's under its name): the status run on a host gets that host's from here
# (remote.status: --starred-chats, --starred-plans).

STAR_KINDS = ("chats", "plans")


def kept_list(cache_root, name, older=False):
    """One of STATE_LISTS: {} when there's none. older: the cache's, which a
    version before 2.0 still in use beside this one (a desktop widget's is
    updated on its own) shows, changes and cleans up old chats by."""
    if not older:
        state = state_dir(cache_root)
        # (the cache's as long as it couldn't be moved: the state folder can't be written, the disk is full)
        older = not os.path.lexists(state / name) and not os.path.exists(state / STATE_MOVED_LISTS)
    data = read_json(cache_root / name, OWN_JSON_MAX, link=False) if older else read_json(state / name)
    return data if isinstance(data, dict) else {}


def keep_list(cache_root, name, data, older=False):
    """Write it. Each change goes to both places: without it there, that older version's daily cleanup would delete a
    chat you starred here."""
    try:
        write_json_atomic((cache_root if older else state_dir(cache_root)) / name, data, private=True)
    except OSError:
        if not older:
            raise


def load_stars(cache_root, older=False):
    """{"chats": [{"id", "host"}], "plans": [{"id", "host"}]}: what you
    starred, in the order you did ("host": "" for this computer's). older:
    as a version beside this one that keeps them in the cache has it."""
    data = kept_list(cache_root, "stars.json", older)
    valid = {"chats": valid_id, "plans": lambda v: isinstance(v, str) and bool(PLAN_SLUG.match(v))}
    out = {}
    for kind in STAR_KINDS:
        items = data.get(kind) if isinstance(data.get(kind), list) else []
        out[kind] = [{"id": i["id"], "host": i.get("host") or ""} for i in items
                     if isinstance(i, dict) and valid[kind](i.get("id")) and isinstance(i.get("host") or "", str)]
    return out


def change_stars(cache_root, kind, item_id, host="", on=True):
    """Star a chat or a plan (kind "chats" or "plans"), or (not on) not any
    more, under a lock: every copy of the widget writes stars.json."""
    private_dir(cache_root)
    with own_lock(cache_root, "stars"):
        for older in (False, True):
            stars = load_stars(cache_root, older)
            items = [i for i in stars[kind] if (i["id"], i["host"]) != (item_id, host or "")]
            if on:
                items.append({"id": item_id, "host": host or ""})
            if items != stars[kind]:
                stars[kind] = items
                keep_list(cache_root, "stars.json", stars, older)


def starred_of(stars, host=""):
    """{"chats": ids, "plans": slugs} starred of this computer (or of host)."""
    return {kind: {i["id"] for i in stars[kind] if i["host"] == (host or "")} for kind in STAR_KINDS}


# ---------------------------------------------------------------- a chat's colour and Notify me
#
# Kept with its star: a chat's colour (the one you gave it in its menu:
# MARK_COLORS, core/src/shared/types.ts CHAT_COLORS, and the two older versions
# offered besides) and Notify me (on unless switched off: then the chat never notifies, whatever
# the notification settings say). They're this computer's, an SSH host's and a
# container's chats' too (with their "host", kept here as their stars are), in
# marks.json in the state folder, not the cache: Notify me changes what Talpy
# Den does, and a program given ~/.cache mustn't silence a chat. jump.py --mark
# changes them; this computer's status lists them ("marks": marked_chats), so
# every client of the core shows the same. (The Plasma widget ignores them
# until its list becomes the thin one.)
#
# A chat that needs you can be put aside there too (its menu's Mark as Done
# and Snooze): its "hold" ({"kind": "done" or "snooze", "at": when, "until": a
# snooze's end or None, "said": a word for what it had said, "ask": the tool
# use it asked about or None}). The core decides with it (it counts as done or
# snoozed while the chat waits as it did then: core/src/holds.ts) and clears
# it once the chat changes or its snooze ends (--hold none --held-at AT).

MARK_COLORS = ("red", "orange", "yellow", "green", "cyan", "blue", "purple", "magenta", "black", "white")
KEEP = object()  # (change_mark: leave this part as it is)
HOLD_KINDS = ("done", "snooze")
HOLD_SAID = re.compile(r"^[0-9a-f]{8}$")  # (model.ts holdSaid: FNV-1a, 8 hex digits)
TOOL_USE_ID = re.compile(r"^[A-Za-z0-9_-]{1,120}$")


def valid_hold(hold):
    """A chat's hold as marks.json keeps it (the core's ChatHold), or None for
    one that isn't one."""
    if not isinstance(hold, dict) or hold.get("kind") not in HOLD_KINDS or not whole_ms(hold.get("at")):
        return None
    until, said, ask = hold.get("until"), hold.get("said"), hold.get("ask")
    if until is not None and (hold["kind"] != "snooze" or not whole_ms(until)):
        return None
    if not isinstance(said, str) or not HOLD_SAID.match(said):
        return None
    if ask is not None and not (isinstance(ask, str) and TOOL_USE_ID.match(ask)):
        return None
    return {"kind": hold["kind"], "at": hold["at"], "until": until, "said": said, "ask": ask}


UTF16_UNITS = "utf-16-le" if sys.byteorder == "little" else "utf-16-be"  # (a str's UTF-16 code units, as uint16s)


def hold_said(session):
    """What a waiting chat (a status row) had said, in a word: the core's holdSaid (model.ts), FNV-1a (32 bits)
    over your last prompt, Claude's last reply line and what it needs, a line each, 8 hex digits. Over UTF-16
    code units, as JavaScript's charCodeAt counts them (a character past U+FFFF is two; a lone surrogate one)."""
    peek = session.get("peek") if isinstance(session.get("peek"), dict) else {}
    text = "\n".join("" if v is None else v if isinstance(v, str) else str(v)
                     for v in (peek.get("prompt"), peek.get("replyLine"), session.get("detail")))
    h = 0x811C9DC5
    for unit in memoryview(text.encode(UTF16_UNITS, "surrogatepass")).cast("H"):
        h = ((h ^ unit) * 0x01000193) & 0xFFFFFFFF
    return "%08x" % h


def hold_now(hold, session, now_ms):
    """A hold put on a chat (valid_hold's) by its status row, at now_ms, as the core's holdNow (model.ts) has it:
    "on" while the chat waits as it did then; "changed" once it doesn't (it went on or ended, it said something
    new, it asks another permission); "ended" once a snooze's time came."""
    if session.get("state") != "waiting" or hold_said(session) != hold.get("said"):
        return "changed"
    permission = session.get("permission") if isinstance(session.get("permission"), dict) else {}
    ask = permission.get("toolUse")
    if hold.get("ask") and ask and ask != hold["ask"]:
        return "changed"
    return "ended" if hold.get("kind") == "snooze" and hold.get("until") is not None and now_ms >= hold["until"] else "on"


def held_chats(marks, host=""):
    """{chat id: hold} of the chats put aside of host ("": this computer), of marked_chats's list (this
    computer's status's "marks"): place_jobs's holds."""
    return {m["chat"]: m["hold"] for m in marks if isinstance(m, dict) and m.get("hold") and isinstance(m.get("chat"), str)
            and (m.get("host") or "") == host} if isinstance(marks, list) else {}


def host_holds(cache_root, groups, host):
    """held_chats of host's chats (an SSH host's or a container's answer, groups), from marks.json, read only
    when one of them waits: only a waiting chat can be put aside."""
    if not any(isinstance(s, dict) and s.get("state") == "waiting"
               for g in (groups if isinstance(groups, list) else []) if isinstance(g, dict)
               for s in (g.get("sessions") if isinstance(g.get("sessions"), list) else [])):
        return {}
    return held_chats(marked_chats(cache_root), host)


def load_marks(cache_root):
    """{"chats": [{"id", "host", "color"?, "notify"?, "hold"?}]}: each chat's
    colour (MARK_COLORS), "notify": False when Notify me is off, and its hold
    (valid_hold: you put it aside), in the order they were first given
    ("host": "" for this computer's). Valid entries only, and none that says
    nothing (no colour, Notify me on, no hold)."""
    data = read_json(state_dir(cache_root) / "marks.json")
    data = data if isinstance(data, dict) else {}
    items = data.get("chats") if isinstance(data.get("chats"), list) else []
    out, seen = [], set()
    for i in items:
        if not isinstance(i, dict) or not valid_id(i.get("id")):
            continue
        host = i.get("host") or ""
        if not isinstance(host, str) or (host and not HOST_IDENT.match(host)) or (i["id"], host) in seen:
            continue
        entry = {"id": i["id"], "host": host}
        if i.get("color") in MARK_COLORS:
            entry["color"] = i["color"]
        if i.get("notify") is False:
            entry["notify"] = False
        hold = valid_hold(i.get("hold"))
        if hold:
            entry["hold"] = hold
        if len(entry) > 2:
            seen.add((i["id"], host))
            out.append(entry)
    return {"chats": out}


def change_marks(cache_root, change):
    """Change marks.json under a lock (marks.lock in the state folder: every
    copy of Talpy Den writes it): change(chats) changes load_marks's list in
    place and says whether it did."""
    state = state_dir(cache_root)
    private_dir(state)
    with open(state / "marks.lock", "a") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        marks = load_marks(cache_root)
        if change(marks["chats"]):
            write_json_atomic(state / "marks.json", marks)


def change_mark(cache_root, chat_id, host="", color=KEEP, notify=KEEP, hold=KEEP, held_at=None):
    """A chat's colour (one of MARK_COLORS, or None: none), Notify me (a
    bool) and hold (valid_hold's, or None: none; held_at: only the hold put
    at that time is taken off, so one put since stays) of this computer's or
    of host's, only what's given (KEEP: as it is). An entry with no colour,
    Notify me on and no hold is taken out. ValueError, and nothing written,
    for what isn't a chat, a host, a colour or a hold."""
    host = host or ""
    if not valid_id(chat_id):
        raise ValueError(f"Not a chat: {chat_id!r}")
    if host and not HOST_IDENT.match(host):
        raise ValueError(f"Not a host: {host!r}")
    if color is not KEEP and color is not None and color not in MARK_COLORS:
        raise ValueError(f"Not a color: {color!r}")
    if notify is not KEEP and not isinstance(notify, bool):
        raise ValueError(f"Notify Me is on or off: {notify!r}")
    if hold is not KEEP and hold is not None and valid_hold(hold) != hold:
        raise ValueError(f"Not a hold: {hold!r}")

    def change(chats):
        at = next((n for n, m in enumerate(chats) if (m["id"], m["host"]) == (chat_id, host)), None)
        entry = dict(chats[at]) if at is not None else {"id": chat_id, "host": host}
        if color is not KEEP:
            entry.pop("color", None)
            if color:
                entry["color"] = color
        if notify is not KEEP:
            entry.pop("notify", None)
            if not notify:
                entry["notify"] = False
        if hold is not KEEP and (held_at is None or (entry.get("hold") or {}).get("at") == held_at):
            entry.pop("hold", None)
            if hold:
                entry["hold"] = hold
        if at is not None and entry == chats[at]:
            return False
        if at is None and len(entry) == 2:
            return False
        if at is None:
            chats.append(entry)
        elif len(entry) == 2:
            del chats[at]
        else:
            chats[at] = entry
        return True
    change_marks(cache_root, change)


def marks_moved(cache_root, moved, host=""):
    """Chats of this computer (or of host) Claude moved to the background
    under a new id (moved: {old id: new id}, chat_moves or a host's answer):
    their colour and Notify me follow them, once. One the chat was given
    under its new id since (all a page knows of it) is the one kept."""
    host = host or ""
    if not any(m["host"] == host and m["id"] in moved for m in load_marks(cache_root)["chats"]):
        return

    def change(chats):
        changed = False
        for m in [m for m in chats if m["host"] == host and m["id"] in moved]:
            new = moved_chat(m["id"], moved)
            if new == m["id"]:
                continue
            if any(x["id"] == new and x["host"] == host for x in chats):
                chats.remove(m)
            else:
                m["id"] = new
            changed = True
        return changed
    change_marks(cache_root, change)


def forget_mark(cache_root, chat_id, host=""):
    """A deleted chat (of host's) loses its colour and Notify me, as its
    star (forget_deleted)."""
    host = host or ""
    if not any((m["id"], m["host"]) == (chat_id, host) for m in load_marks(cache_root)["chats"]):
        return

    def change(chats):
        chats[:] = [m for m in chats if (m["id"], m["host"]) != (chat_id, host)]
        return True
    change_marks(cache_root, change)


def marked_chats(cache_root, moves=None):
    """The chats' colours, Notify me and holds, as this computer's status lists them
    ("marks": [{"chat", "host", "color"?, "notify"?, "hold"?}]): this computer's each
    under the id it goes on under now (moves, chat_moves); an SSH host's as
    kept (its answers move them: follow_host_moves). Of two that come to one
    chat, the one given under its own id."""
    out = {}
    for m in load_marks(cache_root)["chats"]:
        chat = m["id"] if m["host"] else moved_chat(m["id"], moves or {})
        if (chat, m["host"]) in out and chat != m["id"]:
            continue
        out[(chat, m["host"])] = dict({k: v for k, v in m.items() if k != "id"}, chat=chat)
    return list(out.values())


# Another coding agent's chat (its profile and id, "acp:<agent>|<chat id>", as the core keeps its marks: a claude-acp
# chat has the id of the Claude chat it is, and each keeps its own); its Hide on an SSH host or in a container, with
# its machine after an "@" (as remote.py names it, HOST_NAME: "lab", "podman:web@lab")
AGENT_CHAT = re.compile(r"acp:[A-Za-z0-9._-]{1,80}\|[A-Za-z0-9_][A-Za-z0-9_-]{0,79}")  # (matched whole: fullmatch)
AGENT_HIDDEN = re.compile(AGENT_CHAT.pattern + r"(?:@[A-Za-z0-9_.@][A-Za-z0-9_.@:-]{0,252})?")


def agent_chat_marks(stars, dismissed):
    """Another coding agent's chats you starred or hid, kept here by their
    profile and id (AGENT_CHAT) as a Claude chat's are by its id (a Hide
    on a host or in a container, with its machine: AGENT_HIDDEN), of the
    stars and hidden chats a check read (load_stars, load_dismissed): this
    computer's status lists them for the core, which lists those chats
    ("agentStars": [{"chat", "host"}], "agentHidden": {chat: when}), each
    only when there are some (none: the status as it was before agents)."""
    out = {}
    starred = [{"chat": i["id"], "host": i["host"]} for i in stars["chats"] if i["id"].startswith("acp:") and AGENT_CHAT.fullmatch(i["id"])]
    hidden = {i: t for i, t in dismissed.items() if isinstance(i, str) and i.startswith("acp:") and AGENT_HIDDEN.fullmatch(i)
              and isinstance(t, (int, float)) and not isinstance(t, bool)}
    if starred:
        out["agentStars"] = starred
    if hidden:
        out["agentHidden"] = hidden
    return out


# ---------------------------------------------------------------- bookmarked messages
#
# Talpy Chat's bookmarks: the messages of a chat you bookmarked, listed on its
# side to go back to. A chat's are a file of their own in the widget's cache
# (bookmarks/<chat>.json; an SSH host's or a container's chat's under
# host-<short_id(host)>/, kept here as stars are), each with its message's key
# (pane.py's item key), when it was written and its first BOOKMARK_TEXT
# characters, so the list can show one before it's loaded. v grows with every
# change, so a front end can tell a newer list from an older one.

BOOKMARKS_DIR = "bookmarks"
BOOKMARKS_MAX = 100  # a chat's bookmarks at most
BOOKMARK_TEXT = 140  # characters of a message's text kept with its bookmark
BOOKMARK_KEY = re.compile(r"^[A-Za-z0-9_.:@-]{1,200}$")  # (matched whole: fullmatch, as $ lets a last \n by)
BOOKMARKS_READ = 256 << 10  # bytes of a file read at most (100 of the longest keys and texts, written as JSON escapes)
BOOKMARK_KINDS = ("you", "claude")
BOOKMARK_FULL = "A chat keeps up to %d bookmarks: remove one first" % BOOKMARKS_MAX


def bookmark_key_ok(key):
    """A message's key a bookmark can be of: never a message on its way (pending-N) nor a word that is a flag."""
    return isinstance(key, str) and bool(BOOKMARK_KEY.fullmatch(key)) and not key.startswith(("pending-", "-"))


def bookmark_text(text):
    """A message's text as its bookmark keeps it: on one line, its first BOOKMARK_TEXT characters (… where cut)."""
    text = " ".join(text.split()) if isinstance(text, str) else ""
    return text if len(text) <= BOOKMARK_TEXT else text[:BOOKMARK_TEXT - 1].rstrip() + "…"


def bookmarks_folder(cache_root, host=""):
    """Where a computer's bookmark files are: a host's under the hash of its name, never the name itself."""
    folder = Path(cache_root) / BOOKMARKS_DIR
    return folder / ("host-" + short_id(host)) if host else folder


def bookmarks_path(cache_root, chat, host=""):
    """A chat's bookmark file, or None for something that isn't a chat id."""
    if not valid_id(chat) or "\0" in chat:
        return None
    return bookmarks_folder(cache_root, host) / (chat + ".json")


def whole_ms(value):
    return value if isinstance(value, int) and not isinstance(value, bool) and value > 0 else 0


def load_bookmarks(cache_root, chat, host=""):
    """(marks, v): a chat's bookmarks, in the chat's order ((at, made)), each
    {"key", "kind", "at", "text", "made"} ("from": the chat it came along
    from, which has the message too: bookmarks_moved), and its file's version; ([], 0)
    when it has none (no file: one failed open). Malformed ones are left out."""
    path = bookmarks_path(cache_root, chat, host)
    data = own_json(path, BOOKMARKS_READ) if path is not None else None
    if not isinstance(data, dict):
        return [], 0
    marks, seen, key_ok = [], set(), BOOKMARK_KEY.fullmatch
    for m in data.get("marks") if isinstance(data.get("marks"), list) else ():  # (read at every look at the chat)
        key = m.get("key") if type(m) is dict else None
        if type(key) is not str or key in seen or not key_ok(key) or key[0] == "-" or key.startswith("pending-") \
                or m.get("kind") not in BOOKMARK_KINDS:
            continue
        seen.add(key)
        at, made, text = m.get("at"), m.get("made"), m.get("text")
        marks.append({"key": key, "kind": m["kind"], "at": at if type(at) is int and at > 0 else 0,
                      "text": text if type(text) is str and len(text) <= BOOKMARK_TEXT and "\n" not in text
                      else bookmark_text(text), "made": made if type(made) is int and made > 0 else 0})
        if m.get("from") is not None and valid_id(m["from"]):
            marks[-1]["from"] = m["from"]
        if len(marks) == BOOKMARKS_MAX:
            break
    marks.sort(key=lambda m: (m["at"], m["made"]))
    return marks, whole_ms(data.get("v")) or 1


def copied_to(path):
    """The chat a bookmark (or side-question) file's entries were copied to (bookmarks_moved), or ""."""
    data = own_json(path, max(BOOKMARKS_READ, SIDES_READ))
    to = data.get("to") if isinstance(data, dict) else None
    return to if valid_id(to) else ""


def save_bookmarks(cache_root, chat, host, marks, v, to=None):
    """Write a chat's bookmark file (in folders only you can open, a file only you can read; in one go).
    to: the chat they were copied to (copied_to; None: as the file says)."""
    to = copied_to(bookmarks_path(cache_root, chat, host)) if to is None else to
    own_dir(cache_root, *bookmarks_folder(cache_root, host).relative_to(cache_root).parts)
    data = {"chat": chat, "host": host or "", "v": v, "marks": marks, **({"to": to} if to else {})}
    write_json_atomic(bookmarks_path(cache_root, chat, host), data, private=True)


@contextlib.contextmanager
def bookmarks_lock(cache_root):
    """Every copy of pane.py and of the status check changes bookmark files under it."""
    private_dir(Path(cache_root))
    with own_lock(cache_root, "bookmarks"):
        yield


def change_bookmark(cache_root, chat, host, key, on, kind="", at=0, text="", now_ms=None):
    """Bookmark a chat's message (on: of kind "you" or "claude", written at
    at ms, its text), or not any more: (ok, what went wrong, the chat's
    bookmarks now, their v). Adding one twice keeps one, removing one that
    isn't there is done. A file whose last bookmark went stays (v only ever
    grows: forget_bookmarks alone deletes it)."""
    if bookmarks_path(cache_root, chat, host) is None:
        return False, f"Not a chat: {chat}", [], 0
    if not bookmark_key_ok(key) or (on and kind not in BOOKMARK_KINDS):
        return (False, "Which message?") + load_bookmarks(cache_root, chat, host)
    now_ms = int(time.time() * 1000) if now_ms is None else now_ms
    with bookmarks_lock(cache_root):
        marks, v = load_bookmarks(cache_root, chat, host)
        if bool(on) == any(m["key"] == key for m in marks):
            return True, "", marks, v
        if on and len(marks) >= BOOKMARKS_MAX:
            return False, BOOKMARK_FULL, marks, v
        new = [m for m in marks if m["key"] != key]
        if on:
            new.append({"key": key, "kind": kind, "at": whole_ms(at), "text": bookmark_text(text), "made": now_ms})
            new.sort(key=lambda m: (m["at"], m["made"]))
        try:
            save_bookmarks(cache_root, chat, host, new, max(v + 1, now_ms))
        except OSError as exc:
            return False, exc.strerror or str(exc), marks, v
        return True, "", new, max(v + 1, now_ms)


def bookmarks_answer(result, cache_root, chat, host=""):
    """Add a chat's bookmarks to pane.py's answer (bookmarks, bookmarksV) when it has a bookmark file."""
    marks, v = load_bookmarks(cache_root, chat, host)
    if v > 0:
        result["bookmarks"] = marks
        result["bookmarksV"] = v
    return result


_COPIED = set()  # (what bookmarks_moved copied already, or found copied, by this process: their files aren't read again)


def bookmarks_moved(cache_root, moves, host="", copies=()):
    """The bookmarks of chats Claude moved to the background under a new id
    (moves: chat_moves, or a host's) go with them: merged into the file of
    the id each goes on under (moved_chat; its own bookmarks win), the old
    file deleted; their side questions too (sides_moved). Those of a chat
    that's still there for other accounts (copies: move_copies) are copied,
    once, and stay with it too. Each that came along says from which chat
    ("from"), whose transcript has the messages a compacted copy left out.
    One listing of each folder when none moved."""
    copies = {old for old in copies if isinstance(old, str)}
    try:
        names = set(os.listdir(sides_folder(cache_root, host)))
    except OSError:
        names = set()
    olds = [(old, moved_chat(old, moves)) for old in moves if old + ".json" in names]
    olds = [(old, new) for old, new in olds if new != old and sides_path(cache_root, old, host) is not None
            and sides_path(cache_root, new, host) is not None and ("sides", str(cache_root), host, old, new) not in _COPIED]
    if olds:
        sides_moved(cache_root, olds, host, copies)
    try:
        names = set(os.listdir(bookmarks_folder(cache_root, host)))
    except OSError:
        return
    olds = [(old, moved_chat(old, moves)) for old in moves if old + ".json" in names]
    olds = [(old, new) for old, new in olds if new != old and bookmarks_path(cache_root, old, host) is not None
            and bookmarks_path(cache_root, new, host) is not None and ("marks", str(cache_root), host, old, new) not in _COPIED]
    if not olds:
        return
    now_ms = int(time.time() * 1000)
    with bookmarks_lock(cache_root):
        for old, new in olds:
            old_marks, old_v = load_bookmarks(cache_root, old, host)
            if old in copies and copied_to(bookmarks_path(cache_root, old, host)) == new:
                _COPIED.add(("marks", str(cache_root), host, old, new))
                continue
            if old_v:
                marks, v = load_bookmarks(cache_root, new, host)
                keep = {m["key"]: m for m in marks}
                for m in sorted(old_marks, key=lambda m: -m["made"]):  # (the newest first, up to the cap)
                    if len(keep) >= BOOKMARKS_MAX:
                        break
                    keep.setdefault(m["key"], dict(m, **{"from": m.get("from") or old}))
                merged = sorted(keep.values(), key=lambda m: (m["at"], m["made"]))
                save_bookmarks(cache_root, new, host, merged, max(max(v, old_v) + 1, now_ms))
            if old in copies:
                if old_v:
                    save_bookmarks(cache_root, old, host, old_marks, old_v, to=new)
                _COPIED.add(("marks", str(cache_root), host, old, new))
                continue
            forget_bookmarks(cache_root, old, host)


def forget_bookmarks(cache_root, chat, host=""):
    """A deleted chat's bookmarks go (its file), and its side questions (forget_sides)."""
    forget_sides(cache_root, chat, host)
    path = bookmarks_path(cache_root, chat, host)
    if path is None:
        return
    try:
        os.unlink(path)
    except OSError:  # (none: Python 3.7 has no missing_ok; nor anything else, a delete goes on)
        pass


# ---------------------------------------------------------------- side questions
#
# Talpy Chat's side questions (Claude's /btw, beside the chat): asked about a
# chat without adding to it, answered by a copy of it Claude doesn't keep
# (side.py). A chat's are a file of their own in the widget's cache
# (side-questions/<chat>.json; an SSH host's or a container's chat's under
# host-<short_id(host)>/, kept here as bookmarks are), so they stay to read
# again; they go when the chat is deleted and move with it (bookmarks_moved,
# forget_bookmarks). Each: {"id", "q": the question, "at": when asked (ms),
# "pick": the model picked ("" the chat's own, or SIDE_PICKS), "model": the
# one that answered, "a": the answer, "done": when it came (ms), "error": why
# none came, "synthetic": Claude's stand-in for an answer, "since": the key of
# the message it was asked from (Ask from here, Explain this), "from": the part
# of the chat that answered it, side.part_of's {key, text, at, tokens, of}; no
# "from": all of it, "folded": shown folded to its question, in every window}. One on its way has
# no "done" ("pending" true as read); one that waited longer than a helper
# can (SIDE_LOST_MS: its helper died) reads as failed. v grows with every
# change, as bookmarks'.

SIDES_DIR = "side-questions"
SIDES_MAX = 50           # a chat's side questions at most (the oldest answered ones go first)
SIDE_TEXT = 20000        # characters of a question kept (a quote of the chat with it)
SIDE_ANSWER = 60000      # characters of an answer kept
SIDES_READ = 8 << 20     # bytes of a file read at most (SIDES_MAX of the longest, written as JSON escapes)
SIDE_ID = re.compile(r"^[0-9a-f]{12}$")
SIDE_PICKS = ("sonnet", "haiku")   # the smaller models a side question can be answered on ("": the chat's own)
SIDE_WAIT_S = 240        # how long side.py waits for an answer
SIDE_LOST_MS = (SIDE_WAIT_S + 150) * 1000   # (an SSH host's: its wait, the way there and back)
SIDE_LOST = "No answer came: ask again"
SIDE_HISTORY = 6         # earlier answers a new question goes with (Claude's /btw takes them: follow-ups)
SIDE_HISTORY_TEXT = 30000   # characters of them at most, the newest first
# A side question asked from a message on (side.write_part) reads a part of the chat written beside it
# for a moment, as a transcript under an id that starts so: every reader of transcripts skips it (a
# chat that isn't one: its entries are the chat's, it would count twice, or look moved there)
SIDE_COPY_PREFIX = "51de51de-c0de-4"


def side_copy(name):
    """Whether a transcript's file name (or id) is a side question's part of a chat (SIDE_COPY_PREFIX)."""
    return isinstance(name, str) and name.startswith(SIDE_COPY_PREFIX)


def sides_folder(cache_root, host=""):
    """Where a computer's side-question files are: a host's under the hash of its name, never the name itself."""
    folder = Path(cache_root) / SIDES_DIR
    return folder / ("host-" + short_id(host)) if host else folder


def sides_path(cache_root, chat, host=""):
    """A chat's side-question file, or None for something that isn't a chat id."""
    if not valid_id(chat) or "\0" in chat:
        return None
    return sides_folder(cache_root, host) / (chat + ".json")


def side_pick(value):
    """A model picked for side questions: "" (the chat's own) or one of SIDE_PICKS; None for one that isn't."""
    value = (value or "").strip().lower() if isinstance(value, str) or value is None else None
    return value if value == "" or value in SIDE_PICKS else None


def side_since_ok(key):
    """A message's key a side question can be asked from (as a bookmark's: pane.py's item key)."""
    return isinstance(key, str) and bool(BOOKMARK_KEY.fullmatch(key.replace("/", "."))) and not key.startswith("-")


def side_part(part):
    """The part of a chat that answered a side question, as kept (side.part_of's), or None."""
    if type(part) is not dict or not side_since_ok(part.get("key")):
        return None
    num = lambda v: v if type(v) is int and v >= 0 else 0
    text = part.get("text") if type(part.get("text")) is str else ""
    return {"key": part["key"], "text": short_text(" ".join(text.split()), 60), "at": num(part.get("at")),
            "tokens": num(part.get("tokens")), "of": num(part.get("of"))}


def side_item(s, now_ms):
    """One side question as read (malformed: None)."""
    if type(s) is not dict or type(s.get("id")) is not str or not SIDE_ID.fullmatch(s["id"]) \
            or type(s.get("q")) is not str or not s["q"].strip():
        return None
    at, done = whole_ms(s.get("at")), whole_ms(s.get("done"))
    item = {"id": s["id"], "q": s["q"][:SIDE_TEXT], "at": at, "pick": side_pick(s.get("pick")) or "",
            "model": s["model"] if type(s.get("model")) is str else ""}
    if side_since_ok(s.get("since")):
        item["since"] = s["since"]
    if s.get("folded") is True:
        item["folded"] = True
    part = side_part(s.get("from"))
    if part is not None:
        item["from"] = part
    if done:
        item["done"] = done
        if type(s.get("a")) is str and s["a"]:
            item["a"] = s["a"][:SIDE_ANSWER]
            if s.get("synthetic") is True:
                item["synthetic"] = True
        else:
            item["error"] = s["error"] if type(s.get("error")) is str and s["error"] else SIDE_LOST
    elif now_ms - at > SIDE_LOST_MS:   # (its helper is gone: what it would have written never comes)
        item.update(done=at + SIDE_LOST_MS, error=SIDE_LOST)
    else:
        item["pending"] = True
    return item


def load_sides(cache_root, chat, host="", now_ms=None):
    """(items, v): a chat's side questions, oldest first, and its file's
    version; ([], 0) when it has none. Malformed ones are left out."""
    path = sides_path(cache_root, chat, host)
    data = own_json(path, SIDES_READ) if path is not None else None
    if not isinstance(data, dict):
        return [], 0
    now_ms = int(time.time() * 1000) if now_ms is None else now_ms
    items, seen = [], set()
    for s in data.get("items") if isinstance(data.get("items"), list) else ():
        item = side_item(s, now_ms)
        if item is not None and item["id"] not in seen:
            seen.add(item["id"])
            items.append(item)
    items.sort(key=lambda s: s["at"])
    return items[-SIDES_MAX:], whole_ms(data.get("v")) or 1


def save_sides(cache_root, chat, host, items, v, to=None):
    """Write a chat's side-question file (in folders only you can open, a file only you can read; in one go).
    to: as save_bookmarks'."""
    to = copied_to(sides_path(cache_root, chat, host)) if to is None else to
    own_dir(cache_root, *sides_folder(cache_root, host).relative_to(cache_root).parts)
    kept = [{k: val for k, val in s.items() if k != "pending"} for s in items]
    write_json_atomic(sides_path(cache_root, chat, host), {"chat": chat, "host": host or "", "v": v, "items": kept,
                                                             **({"to": to} if to else {})}, private=True)


@contextlib.contextmanager
def sides_lock(cache_root):
    """Every copy of pane.py (a question on its way, one removed) changes side-question files under it."""
    private_dir(Path(cache_root))
    with own_lock(cache_root, "side-questions"):
        yield


def change_sides(cache_root, chat, host, edit, now_ms=None):
    """edit(items) changes a chat's side questions in place (False: nothing
    to write): (ok, what went wrong, the items now, their v)."""
    if sides_path(cache_root, chat, host) is None:
        return False, f"Not a chat: {chat}", [], 0
    now_ms = int(time.time() * 1000) if now_ms is None else now_ms
    with sides_lock(cache_root):
        items, v = load_sides(cache_root, chat, host, now_ms)
        if edit(items) is False:
            return True, "", items, v
        try:
            save_sides(cache_root, chat, host, items, max(v + 1, now_ms))
        except OSError as exc:
            return (False, exc.strerror or str(exc)) + load_sides(cache_root, chat, host, now_ms)
        return True, "", [dict(s) for s in items], max(v + 1, now_ms)


def ask_side(cache_root, chat, host, question, pick="", now_ms=None, since=None):
    """A side question on its way (pending, until finish_side): (ok, what
    went wrong, the new item, the items now, their v). The oldest answered
    ones go past SIDES_MAX."""
    question = (question or "").strip()
    pick = side_pick(pick)
    if not question:
        return False, "Write your question first", None, [], 0
    if pick is None:
        return False, "Not a model side questions can use", None, [], 0
    if len(question) > SIDE_TEXT:
        return False, f"That's too long for a side question (up to {SIDE_TEXT} characters)", None, [], 0
    now_ms = int(time.time() * 1000) if now_ms is None else now_ms
    item = {"id": os.urandom(6).hex(), "q": question, "at": now_ms, "pick": pick, "model": "", "pending": True}
    if since is not None:
        if not side_since_ok(since):
            return False, "Which message?", None, [], 0
        item["since"] = since

    def edit(items):
        items.append(item)
        while len(items) > SIDES_MAX:
            done = next((s for s in items if not s.get("pending")), None)
            items.remove(done if done is not None else items[0])
    ok, said, items, v = change_sides(cache_root, chat, host, edit, now_ms)
    return ok, said, item if ok else None, items, v


def finish_side(cache_root, chat, host, side_id, answer=None, error="", model="", synthetic=False, now_ms=None,
                part=None):
    """A side question's answer (or why none came) written in: (items, v),
    with the part of the chat that answered it (side.part_of's; None: all of
    it). One removed meanwhile stays removed."""
    now_ms = int(time.time() * 1000) if now_ms is None else now_ms

    def edit(items):
        s = next((s for s in items if s["id"] == side_id), None)
        if s is None:
            return False
        s.pop("pending", None)
        s.pop("error", None)
        s.update(done=now_ms, model=model if isinstance(model, str) else "")
        s.pop("from", None)
        if side_part(part) is not None:
            s["from"] = side_part(part)
        if isinstance(answer, str) and answer.strip():
            s["a"] = answer[:SIDE_ANSWER]
            if synthetic:
                s["synthetic"] = True
        else:
            s["error"] = error or SIDE_LOST
    return change_sides(cache_root, chat, host, edit, now_ms)[2:]


def fold_side(cache_root, chat, host, side_id, on=True):
    """Fold a side question to its question line ("all": every one of the chat's), or unfold it: kept in
    the file, so every window (VS Code's too) and the next one show it so: (ok, what went wrong, the items
    now, their v)."""
    if side_id != "all" and not (isinstance(side_id, str) and SIDE_ID.fullmatch(side_id)):
        return (False, "Which side question?") + load_sides(cache_root, chat, host)

    def edit(items):
        changed = False
        for s in items:
            if (side_id == "all" or s["id"] == side_id) and bool(s.get("folded")) != bool(on):
                if on:
                    s["folded"] = True
                else:
                    s.pop("folded", None)
                changed = True
        return changed
    return change_sides(cache_root, chat, host, edit)


def marks_stamp(cache_root, chat, host=""):
    """What a window's look at a chat depends on besides its transcript: when its side questions and its
    bookmarks last changed (their files' times, 0 for none), so a window sees what another window, or VS
    Code, did to them without the chat changing (pane.py --conversation's stamp)."""
    out = []
    for path in (sides_path(cache_root, chat, host), bookmarks_path(cache_root, chat, host)):
        try:
            out.append(str(path.stat().st_mtime_ns) if path is not None else "0")
        except OSError:
            out.append("0")
    return ".".join(out)


def remove_side(cache_root, chat, host, side_id):
    """Remove a side question ("all": every one of the chat's): (ok, what went wrong, the items now, their v)."""
    if side_id != "all" and not (isinstance(side_id, str) and SIDE_ID.fullmatch(side_id)):
        return (False, "Which side question?") + load_sides(cache_root, chat, host)

    def edit(items):
        keep = [s for s in items if side_id != "all" and s["id"] != side_id]
        if len(keep) == len(items):
            return False
        items[:] = keep
    return change_sides(cache_root, chat, host, edit)


def side_history(items, before_id=None):
    """The earlier answers a new side question goes with, as Claude's
    side_question takes them ([{"question", "response", "part": the key of
    the part of the chat it was about, "" for all of it}], oldest first: the
    copy keeps those about its own part, side.same_part): the newest
    SIDE_HISTORY answered ones before before_id, up to SIDE_HISTORY_TEXT
    characters."""
    answered = []
    for s in items:
        if s["id"] == before_id:
            break
        if s.get("a") and not s.get("synthetic"):
            answered.append({"question": s["q"], "response": s["a"], "part": (s.get("from") or {}).get("key", "")})
    kept, size = [], 0
    for h in reversed(answered[-SIDE_HISTORY:]):
        size += len(h["question"]) + len(h["response"])
        if size > SIDE_HISTORY_TEXT:
            break
        kept.append(h)
    return kept[::-1]


def sides_answer(result, cache_root, chat, host=""):
    """Add a chat's side questions to pane.py's answer (sides, sidesV) when it has a file of them."""
    items, v = load_sides(cache_root, chat, host)
    if v > 0:
        result["sides"] = items
        result["sidesV"] = v
    return result


def sides_moved(cache_root, olds, host="", copies=()):
    """The side questions of chats Claude moved to the background under a new
    id (olds: [(old, new)], as bookmarks_moved found them) go with them:
    merged into the new id's file, the old file deleted (of a chat in
    copies: copied, once, as its bookmarks)."""
    now_ms = int(time.time() * 1000)
    with sides_lock(cache_root):
        for old, new in olds:
            old_items, old_v = load_sides(cache_root, old, host, now_ms)
            if old in copies and copied_to(sides_path(cache_root, old, host)) == new:
                _COPIED.add(("sides", str(cache_root), host, old, new))
                continue
            if old_v:
                items, v = load_sides(cache_root, new, host, now_ms)
                ids = {s["id"] for s in items}
                merged = sorted(items + [s for s in old_items if s["id"] not in ids], key=lambda s: s["at"])
                save_sides(cache_root, new, host, merged[-SIDES_MAX:], max(max(v, old_v) + 1, now_ms))
            if old in copies:
                if old_v:
                    save_sides(cache_root, old, host, old_items, old_v, to=new)
                _COPIED.add(("sides", str(cache_root), host, old, new))
                continue
            forget_sides(cache_root, old, host)


def forget_sides(cache_root, chat, host=""):
    """A deleted chat's side questions go (its file)."""
    path = sides_path(cache_root, chat, host)
    if path is None:
        return
    try:
        os.unlink(path)
    except OSError:
        pass


# ---------------------------------------------------------------- when you last looked at a chat
# Talpy Chat's "Since you last looked" (pane.py --conversation --seen / --away):
# when a Talpy Chat window last showed each chat, on the clock of the computer
# the chat runs on (its transcript's times are). Chat ids and times only, the
# newest SEEN_MAX; a chat deleted, its mark goes; moved, it goes along.
SEEN = "seen.json"
SEEN_MAX = 500


def load_seen(cache_root):
    """{review_key: ms} of the chats a Talpy Chat window showed."""
    data = own_json(Path(cache_root) / SEEN)
    chats = data.get("chats") if isinstance(data, dict) else None
    return {k: v for k, v in chats.items() if type(v) is int and v > 0} if isinstance(chats, dict) else {}


def seen_mark(cache_root, chat, host=""):
    """When a Talpy Chat window last showed the chat (ms), 0 if never."""
    return load_seen(cache_root).get(review_key(chat, host), 0) if valid_id(chat) else 0


@contextlib.contextmanager
def seen_lock(cache_root):
    private_dir(Path(cache_root))
    with own_lock(cache_root, "seen"):
        yield


def change_seen(cache_root, edit):
    """Change seen.json under its lock (edit changes the dict, says whether it did)."""
    with seen_lock(cache_root):
        chats = load_seen(cache_root)
        if not edit(chats):
            return
        if len(chats) > SEEN_MAX:
            chats = dict(sorted(chats.items(), key=lambda kv: kv[1])[-SEEN_MAX:])
        write_json_atomic(Path(cache_root) / SEEN, {"chats": chats}, private=True)


def mark_seen(cache_root, chat, host, at):
    """A Talpy Chat window showed the chat at at (ms); a mark only moves on."""
    if not valid_id(chat) or "\0" in chat or type(at) is not int or at <= 0:
        return
    key = review_key(chat, host)

    def edit(chats):
        if chats.get(key, 0) >= at:
            return False
        chats[key] = at
        return True
    try:
        change_seen(cache_root, edit)
    except OSError:
        pass


def forget_seen(cache_root, chats, host=""):
    """Deleted chats' marks go, here and in OPENED."""
    keys = {review_key(c, host) for c in chats if isinstance(c, str) and valid_id(c)}
    if not keys:
        return
    forget_opened(cache_root, keys)
    if not any(k in keys for k in load_seen(cache_root)):
        return
    try:
        change_seen(cache_root, lambda marks: [marks.pop(k) for k in keys if k in marks] != [])
    except OSError:
        pass


def forget_opened(cache_root, keys):
    path = state_dir(cache_root) / OPENED
    data = read_json(path)
    chats = data.get("chats") if isinstance(data, dict) else None
    if not isinstance(chats, dict) or not any(k in chats for k in keys):
        return
    try:
        write_json_atomic(path, {"chats": {k: v for k, v in chats.items() if k not in keys}}, private=True)
    except OSError:
        pass


def seen_moved(cache_root, moves, host=""):
    """A chat Claude moved to the background goes on under its new id (moved_chat): its mark too."""
    marks = load_seen(cache_root)
    olds = [(old, moved_chat(old, moves)) for old in moves if review_key(old, host) in marks]
    olds = [(old, new) for old, new in olds if new != old and valid_id(new)]
    if not olds:
        return

    def edit(chats):
        for old, new in olds:
            at = chats.pop(review_key(old, host), 0)
            chats[review_key(new, host)] = max(at, chats.get(review_key(new, host), 0))
        return True
    try:
        change_seen(cache_root, edit)
    except OSError:
        pass


def load_dismissed(cache_root):
    """Finished sessions the user removed from the widget's list: {session id: when}."""
    data = own_json(cache_root / "dismissed.json")
    sessions = data.get("sessions") if isinstance(data, dict) else None
    return dict(sessions) if isinstance(sessions, dict) else {}


def save_dismissed(cache_root, sessions):
    write_json_atomic(cache_root / "dismissed.json", {"sessions": sessions})


DISMISSED_KEEP_MS = 30 * 86400_000  # a removed session not seen again for this long is forgotten


def change_dismissed(cache_root, add=None, forget=(), now_ms=None):
    """Change dismissed.json (add a session id, or forget some)
    under a lock: every copy of this script and jump.py write it. The
    sessions removed now."""
    private_dir(cache_root)
    with own_lock(cache_root, "dismissed"):
        sessions = load_dismissed(cache_root)
        before = dict(sessions)
        for i in forget:
            sessions.pop(i, None)
        if add is not None:
            sessions[add] = int(time.time() * 1000) if now_ms is None else now_ms
        if sessions != before or not (cache_root / "dismissed.json").exists():
            save_dismissed(cache_root, sessions)
        return sessions


# ---------------------------------------------------------------- hidden plans, memories and projects
#
# Hide (the × on a line) leaves a chat, a plan, a memory or a project out of
# its list, on this computer (an SSH host's on that host: remote.py --hide);
# Show Hidden … Again brings that kind back. Chats are kept in dismissed.json
# (above), the others in hidden.json: a plan by its slug, a memory by its
# key, a project by its folder. Nothing of Claude's is touched. An account
# is hidden from the settings' Accounts page (accounts.py --hide), by its
# folder's name (Profile.key), in hidden.json too: hide_accounts.

HIDE_KINDS = ("chats", "plans", "memories", "projects")
HIDDEN_KINDS = ("plans", "memories", "projects", "accounts")  # (what hidden.json keeps)
HIDE_WORDS = {"chats": ("chat", "chats"), "plans": ("plan", "plans"), "memories": ("memory", "memories"),
              "projects": ("project", "projects")}
HIDDEN_ID_MAX = 4096


def row_over(s):
    """A chat's row that Hide takes out of the list: a finished one, or one
    no process runs that something stopped (stopped_by: a usage limit, the
    login, the network, a Claude Code too old for the model), or that
    waits for you (a background chat Claude's service let go of: it waits
    for you to go on with it, and nothing of it runs; one whose Claude runs
    and asks you something has no Hide). It comes back once it runs again."""
    return s["state"] == "done" or (s.get("pid") is None and (
        s["state"] == "waiting" or s["state"] == "idle" and bool(s.get("stopped"))))


def hidden_id_ok(kind, item_id):
    if kind == "chats":
        return valid_id(item_id)
    if kind == "plans":
        return isinstance(item_id, str) and bool(PLAN_SLUG.match(item_id))
    return (isinstance(item_id, str) and 0 < len(item_id) <= HIDDEN_ID_MAX and "\n" not in item_id
            and (kind != "projects" or item_id.startswith("/")) and (kind != "accounts" or "/" not in item_id))


def load_hidden(cache_root, older=False):
    """{"plans": {slug: when}, "memories": {key: when}, "projects": {folder: when},
    "accounts": {folder name: when}}: what you hid (older: as load_stars)."""
    data = kept_list(cache_root, "hidden.json", older)
    out = {}
    for kind in HIDDEN_KINDS:
        items = data.get(kind) if isinstance(data.get(kind), dict) else {}
        out[kind] = {i: t for i, t in items.items() if hidden_id_ok(kind, i)}
    return out


def change_hidden(cache_root, kind, add=None, forget=(), clear=False, now_ms=None):
    """Change what's hidden of kind ("plans", "memories", "projects",
    "accounts") under a lock: every copy of Talpy Den writes hidden.json.
    What's hidden of it now."""
    private_dir(cache_root)
    with own_lock(cache_root, "hidden"):
        now = {}
        for older in (True, False):
            hidden = load_hidden(cache_root, older)
            now = dict(hidden[kind]) if not clear else {}
            for i in forget:
                now.pop(i, None)
            if add is not None:
                now[add] = int(time.time() * 1000) if now_ms is None else now_ms
            if now != hidden[kind]:
                hidden[kind] = now
                keep_list(cache_root, "hidden.json", hidden, older)
        return now


def hide_item(cache_root, kind, item_id, kept=None):
    """Hide a chat, a plan, a memory or a project (kind chats, plans,
    memories, projects): (ok, message). A chat that keeps going (by its id,
    or kept: the chat its row's session, another one it was resumed in, is)
    doesn't any more, and its queued go-on is cancelled (stop_keeping_hidden)."""
    if kind not in HIDE_KINDS:
        return False, "Only chats, plans, memories and projects can be hidden"
    one = HIDE_WORDS[kind][0]
    if not hidden_id_ok(kind, item_id):
        return False, f"Not a {one}: {item_id}"
    if kind == "chats":
        change_dismissed(cache_root, add=item_id)
        words = stop_keeping_hidden(cache_root, [item_id, kept])
        if words:
            return True, f"Hid this chat. {words}"
    else:
        change_hidden(cache_root, kind, add=item_id)
    return True, f"Hid this {one}"


def show_hidden(cache_root, kind, on=""):
    """Show the hidden chats (plans, memories, projects) again: (ok,
    message). on: of the chats, only those of a machine ("" this computer;
    a host or a container: other agents' chats there, which are kept here
    with their machine, AGENT_HIDDEN)."""
    if kind not in HIDE_KINDS:
        return False, "Only chats, plans, memories and projects can be hidden"
    one, many = HIDE_WORDS[kind]
    ids = load_dismissed(cache_root) if kind == "chats" else load_hidden(cache_root)[kind]
    if kind == "chats":
        ids = [i for i in ids if (i.partition("@")[2] if AGENT_HIDDEN.fullmatch(i) else "") == on]
    count = len(ids)
    if not count:
        return True, f"No {one} was hidden"
    if kind == "chats":
        change_dismissed(cache_root, forget=ids)
    else:
        change_hidden(cache_root, kind, clear=True)
    return True, f"Showing {count} hidden {one if count == 1 else many} again"


# ---------------------------------------------------------------- hidden accounts
#
# An account you don't use can be hidden (accounts.py --hide): nothing of
# it is read any more, so every check is quicker, and nothing of it changes
# (its chats, history and memories stay as they are). The status leaves it
# out of "groups" (the popup, the right-click menu's default accounts,
# Continue on…, the new-chat picker, VS Code's status bar item, …) and lists
# it in "hiddenGroups" by its name only, for what manages accounts (VS
# Code's Make Default); the Recap, the Projects tab and the daily cleanup of
# old chats leave it out too (shown_profiles). One with a chat going on
# (account_in_use: a few small files are all a check reads of it) is read
# as before, marked "hidden": nothing at work goes out of sight. The
# default account is never hidden (once an account is the default, its
# hide is forgotten), nor is every account.


def account_in_use(profile, now_ms):
    """Whether a chat of profile goes on: a live session process (Claude
    open on it), or a background job at work or blocked on you (as
    parked_job_state has them; one that finished doesn't count)."""
    try:
        files = list((profile.path / "sessions").glob("*.json"))
    except OSError:
        files = []
    if any(isinstance(entry, dict) and is_alive(entry) for entry in map(read_json, files)):
        return True
    roster = service_workers(profile)
    for d in job_dirs(profile):
        job = read_json(d / "state.json")
        state = parked_job_state(job, worker_running(roster, d.name), now_ms, 0, lambda: True) if isinstance(job, dict) else None
        if state is not None and state[0] != "done":
            return True
    return False


def accounts_left_out(profiles, home, cache_root, remote=False, now_ms=None):
    """(the profiles of the accounts you hid that a check leaves out unread,
    those it reads all the same: a chat of theirs goes on). Never the
    default account's (its hide is forgotten), nor every profile."""
    hidden = load_hidden(cache_root)["accounts"]
    out = [p for p in profiles if p.key in hidden]
    if not out:
        return [], []
    try:
        default = default_profile(home, profiles, remote, cache_root)[3]
    except Exception:  # VS Code's settings are only one of the reasons
        default = plain_profile(home, profiles)
    if default is not None:
        is_default = [p for p in out if p.real == default.real or (default.account_id and p.account_id == default.account_id)]
        if is_default:
            try:
                change_hidden(cache_root, "accounts", forget=[p.key for p in is_default])
            except OSError:
                pass  # (the next check forgets it)
            out = [p for p in out if p not in is_default]
    now_ms = int(time.time() * 1000) if now_ms is None else now_ms
    in_use = [p for p in out if account_in_use(p, now_ms)]
    out = [p for p in out if p not in in_use]
    return (out, in_use) if len(out) < len(profiles) else ([], [])


def shown_profiles(profiles, cache_root):
    """profiles without the accounts you hid (the Recap, the Projects tab,
    the cleanup of old chats); all of them if that leaves none."""
    hidden = load_hidden(cache_root)["accounts"]
    shown = [p for p in profiles if p.key not in hidden]
    return shown or profiles


def hidden_groups(profiles, logged_out):
    """The groups of the accounts a check left out, by their names only (for
    Make Default: the VS Code extension's switch needs its folder)."""
    out = []
    for gid, members in group_profiles(profiles):
        named = next((p for p in members if not p.is_default), members[0])
        plan = next((p.plan for p in members if p.plan), None)
        out.append({
            "hidden": True, "loggedOut": all(needs_login(p, logged_out) for p in members), "id": short_id(gid),
            "name": named.label, "plan": plan, "planDetail": next((p.plan_detail for p in members if p.plan), None),
            "title": f"{named.label} · {plan}" if plan else named.label,
            "profiles": [p.label for p in members], "profileKeys": [p.key for p in members],
            "chatProfile": named.key, "shareProfile": named.key,
            "sessions": [], "limits": None, "tokens": None, "stats": None, "projects": [], "sharedHere": [],
            "recent": [], "starred": [], "plans": [], "starredPlans": [], "memories": [], "instructions": [],
        })
    return out


def queued_for_plan(cache_root, slug, host=""):
    """The queued tasks that carry out the plan slug (of host: the queue is kept here)."""
    return [t for t in load_queue(cache_root) if t.get("plan") == slug and (t.get("host") or "") == (host or "")]


def plan_tasks_go(tasks):
    """What Delete's question adds for a plan's queued tasks (queued_for_plan): they go with it."""
    if not tasks:
        return ""
    return " So does the task queued to carry it out." if len(tasks) == 1 else \
        f" So do the {len(tasks)} tasks queued to carry it out."


def forget_deleted(cache_root, kind, item_id, host=""):
    """A chat, a plan or a memory was deleted (sharing.delete_chat, …):
    the stars, a chat's bookmarks, colour and Notify me, the queue, keep
    going and what's hidden here forget it (of host: its stars, bookmarks,
    marks, queued tasks and keep going, kept here; the rest is the host's). A plan's queued tasks go too,
    as a chat's go-ons (Delete's question says so: plan_tasks_go)."""
    if kind in ("chats", "plans"):
        change_stars(cache_root, kind, item_id, host, on=False)
    if kind == "plans" and queued_for_plan(cache_root, item_id, host):
        def drop(tasks):
            tasks[:] = [t for t in tasks if not (t.get("plan") == item_id and (t.get("host") or "") == (host or ""))]
            return True
        change_queue(cache_root, edit=drop)
    if kind == "chats":
        for t in load_queue(cache_root):
            if t.get("chat") == item_id and (t.get("host") or "") == (host or ""):
                change_queue(cache_root, take=t["id"])
        keep_chat(cache_root, "", item_id, on=False, host=host)
        forget_bookmarks(cache_root, item_id, host)
        forget_seen(cache_root, [item_id], host)
        forget_mark(cache_root, item_id, host)
    if host:
        return
    if kind == "chats":
        change_dismissed(cache_root, forget=[item_id])
    else:
        change_hidden(cache_root, kind, forget=[item_id])
    if kind == "plans":
        change_plan_projects(cache_root, forget=[item_id])


# ---------------------------------------------------------------- main


# What a check keeps in the cache of what it read (transcripts, plan folders): read again when it's gone. Another
# program may write in ~/.cache, and a file there of the right version but another shape would have every check fail
# the same way for good: one that fails so (SectionErrors.odd) runs again without them (sound_check), once an hour at
# most (a failure of another cause mustn't have each check read everything again)
READ_CACHES = re.compile(r"(agents|agent-details|chats|links|plans|plan-dirs|plan-writes|workflows|tests-\d+)\.json")
CACHES_FORGOTTEN = "caches-forgotten"  # (state folder: touched as they went)
FORGET_AGAIN_S = 3600
ODD_SHAPE = (TypeError, AttributeError, LookupError, ValueError)


class SectionErrors(list):
    """A check's errors, in words. odd: one was over data of another shape than expected."""
    odd = False

    def append(self, text):
        self.odd = self.odd or isinstance(sys.exc_info()[1], ODD_SHAPE)
        super().append(text)


def forget_caches(cache_root, tokens):
    """READ_CACHES go (tokens: the token caches too), unless they did within FORGET_AGAIN_S: whether they did."""
    stamp = state_dir(cache_root) / CACHES_FORGOTTEN
    try:
        if abs(time.time() - (mtime(stamp) or 0)) < FORGET_AGAIN_S:
            return False
        private_dir(stamp.parent)
        touch_own(stamp)
    except OSError:
        return False
    for name in names_in(cache_root):
        if READ_CACHES.fullmatch(name) or (tokens and TOKEN_CACHE_NAME.match(name)):
            try:
                os.unlink(str(cache_root / name))
            except OSError:
                pass
    return True


def sound_check(cache_root, check):
    """check() (a collect), and once more without READ_CACHES when what one of them holds may have failed it."""
    failed = None
    try:
        result = check()
        if not getattr(result["errors"], "odd", False):
            return result
        tokens = any(": tokens: " in e for e in result["errors"])
    except ODD_SHAPE as exc:
        failed, tokens = exc, True
    if forget_caches(cache_root, tokens):
        start_check()
        return check()
    if failed is not None:
        raise failed
    return result


class Context:
    """What one poll knows, handed to the row builders."""

    def __init__(self, **kw):
        self.__dict__.update(kw)


def collect(home, cache_root, extra_dirs=(), with_tokens=True, now=None, keep_done_hours=KEEP_DONE_HOURS,
            recent=RECENT_CHATS, plans=PLANS_LISTED, usage_cap=0, starred=None, usage_refresh=0,
            memories=MEMORIES_LISTED, kept=None, history=None, remote=False, changed_files=False):
    """remote: an SSH host's or a container's own check (which account is
    the default there: default_profile). starred: {"chats", "plans"} starred here (starred_of), else this
    computer's from the cache. kept: chats here that keep going from the
    computer that asks (an SSH host's run: --kept-chats), listed as this
    computer's own (list_kept). history: the Recap's history setting
    (keep, since) of the computer that asks (--no-history, --history-since:
    the plan windows kept here follow it, follow_history), else this one's. usage_refresh: have Claude Code fetch the plan
    usage of an account whose numbers are older than this many minutes while
    one of its chats works, at most that often (refresh_usage; 0: never; the
    status check does). changed_files: with the files each running chat
    changed (changed_files_of)."""
    refresh_ms = max(0, usage_refresh) * 60_000
    now = time.time() if now is None else now
    now_ms = int(now * 1000)
    snapshot_root = cache_root / "statusline"
    profiles = discover_profiles(home, extra_dirs)
    counts = dict.fromkeys(STATE_ORDER, 0)
    errors, groups = SectionErrors(), []
    try:
        private_dir(cache_root)
    except OSError as exc:
        errors.append(f"cache: {exc}")
    # The accounts you hid aren't read (accounts_left_out)
    try:
        unread, in_use = accounts_left_out(profiles, home, cache_root, remote, now_ms)
    except Exception as exc:
        errors.append(f"hidden accounts: {exc}")
        unread, in_use = [], []
    profiles = [p for p in profiles if p not in unread]

    histories = {p.real: history_tail(p) for p in profiles}
    ctx = Context(
        home=home, profiles=profiles, snapshot_root=snapshot_root, now_ms=now_ms,
        keep_done_ms=int(keep_done_hours * 3600_000),
        agents=AgentCache(cache_root / "agents.json"), workflows=WorkflowCache(cache_root / "workflows.json"),
        links=LinkCache(cache_root / "links.json"),
        chats=ChatCache(cache_root / "chats.json"), slugs=SlugCache(cache_root / "plans.json"), changed={},
        tests=TestsCache(cache_root / TESTS_CACHE),
        plan_dirs=PlanDirs(cache_root / "plan-dirs.json"), plan_projects=PlanProjects(cache_root),
        own_folders=own_folders(profiles),
        prompts={real: last_prompts(entries) for real, entries in histories.items()},
        errors=errors, unknown={}, usage_check=str(cache_root / USAGE_CHECK_DIR),
        moved_accounts=load_moved_accounts(cache_root),
    )
    due = []  # the profiles whose plan usage Claude Code fetches now (refresh_usage)
    with ScanLock(state_dir(cache_root) / "tokens.lock") as lock:
        # read with the lock: the check holding it is the one that writes it
        usage = UsageHistory(cache_root / "usage.json")
        usage.history = history
        if lock.held:
            prune_snapshots(snapshot_root, now)
            if with_tokens:
                prune_token_caches(cache_root, profiles, now)

        all_transcripts(ctx)  # (once per check, now: the rows find shared chats in it, shared_transcripts)
        # Every live session process, under the profile it runs on now
        rows = {p.real: [] for p in profiles}
        live_jobs = set()
        try:
            live = live_entries_all(profiles)
        except Exception as exc:  # internal format: fail soft
            errors.append(f"sessions: {exc}")
            live = []
        for entry, profile, holder in live:
            note_unknown(ctx, entry)
            if valid_id(entry.get("jobId")):
                live_jobs.add(entry["jobId"])
            try:
                row = live_row(entry, profile, holder, home, ctx)
            except Exception as exc:
                errors.append(f"{profile.label}: chats: {exc}")
                continue
            if row is not None:
                rows[profile.real].append(row)
        # Background jobs with no process; a job held by two profiles (written
        # through a switched link) is listed once, from its newest record
        newest_job = {}
        newest = newest_job_records(profiles)
        for p in profiles:
            try:
                for row in parked_rows(p, home, live_jobs, ctx, newest):
                    prev = newest_job.get(row["jobId"])
                    if prev is None or (row["since"] or 0) > (prev[1]["since"] or 0):
                        newest_job[row["jobId"]] = (p, row)
            except Exception as exc:
                errors.append(f"{p.label}: background jobs: {exc}")
        for p, row in newest_job.values():
            rows[p.real].append(row)
        for real in rows:
            rows[real] = without_taken_over(rows[real])

        logged_out = logged_out_notes(cache_root)
        for gid, members in group_profiles(profiles):
            named = next((p for p in members if not p.is_default), members[0])
            plan = next((p.plan for p in members if p.plan), None)
            detail = next((p.plan_detail for p in members if p.plan), None)
            group = {
                # not logged in to an account: "Log In…" (accounts.py --login chatProfile)
                "loggedOut": all(needs_login(p, logged_out) for p in members),
                "id": short_id(gid),
                "name": named.label,
                "plan": plan,
                "planDetail": detail,  # with its tier: "Max 20×", "Team · standard seat"
                "title": f"{named.label} · {plan}" if plan else named.label,
                "profiles": [p.label for p in members],
                "profileKeys": [p.key for p in members],
                "sessions": [row for p in members for row in rows[p.real]],
                "limits": None,
                "tokens": None,
                "stats": None,  # the last days: per-day tokens, chats and prompts, busiest folders (token_stats)
                # for "new chat": the profile folder name jump.py --new-chat takes
                "chatProfile": named.key,
                # for sharing a chat with this account: the profile it goes to (jump.py --profile)
                "shareProfile": named.key,
                "projects": recent_projects([histories[p.real] for p in members], home),
            }
            if group["loggedOut"] and any(starts_without_login(p, logged_out) for p in members):
                group["noLogin"] = True  # (its chats start all the same: New Chat lists it)
            if any(p in in_use for p in members):
                group["hidden"] = True  # (one you hid: shown while a chat of it is listed)
            # (a task can start in the background only where Claude trusts the folder)
            trusted = trusted_folders(named, home)
            for project in group["projects"]:
                project["trusted"] = folder_trusted(named, project["path"], home, trusted)
            try:
                # a logged-out account's last status lines are no one's plan usage now
                group["limits"] = None if group["loggedOut"] else plan_limits(snapshot_root, members, now_ms)
                stale = (usage_refresh_profile(members, group["limits"], rows, now_ms, refresh_ms)
                         if refresh_ms else None)
                if stale is not None and not group["loggedOut"]:
                    due.append(stale)
                if group["limits"]:
                    if lock.held:
                        usage.record(group["id"], group["limits"], now_ms, plan=detail)
                    for w in group["limits"]["windows"]:
                        w["forecast"] = usage_forecast(w, usage.points(group["id"], w), now_ms)
            except Exception as exc:
                errors.append(f"{group['title']}: limits: {exc}")
            if with_tokens:
                try:
                    caches = [load_token_cache(cache_root, p, now, lock.held) for p in members]
                    group["tokens"] = token_totals(caches, now)
                    group["stats"] = token_stats(caches, now, home)
                except Exception as exc:
                    errors.append(f"{group['title']}: tokens: {exc}")
            groups.append(group)
        usage.save()  # only this check noted anything (lock.held): others mustn't write it now
        if history is not None:
            follow_history(cache_root, history)

    try:
        refresh_usage(home, cache_root, due, now_ms, refresh_ms)
    except Exception as exc:
        errors.append(f"fetching plan usage: {exc}")
    # (an account's fetch on its way: its numbers say so until they come)
    fetches = usage_fetches(cache_root)
    for g in groups:
        # (claimed under whichever of its folders fetches: usage_refresh_profile, usage_now_profile)
        at = [fetches.get(str(p.real)) for p in profiles if p.key in g.get("profileKeys", ())]
        g["usageFetchAt"] = max((t for t in at if t is not None), default=None)
    try:
        place_chats(groups, ctx)
    except Exception as exc:
        errors.append(f"shared chats: {exc}")
    try:
        follow_moved(groups, ctx)
    except Exception as exc:
        errors.append(f"chats moved to the background: {exc}")
    try:
        list_kept(groups, ctx, [k for k in load_keep(cache_root)["chats"] if not k["host"]] + list(kept or []))
    except Exception as exc:
        errors.append(f"chats that keep going: {exc}")
    try:
        note_moved(groups, ctx)
    except Exception as exc:
        errors.append(f"chats moved to the background: {exc}")
    try:
        note_attached(groups, profiles)
    except Exception as exc:
        errors.append(f"background chats in terminals: {exc}")
    # Removed from the list by the user: hidden while finished; one that runs
    # again comes back (and is forgotten).
    dismissed = load_dismissed(cache_root)
    try:
        # (a chat you hid that Claude moved to the background under a new id: hidden there too)
        moves = chat_moves(ctx)
        for old in [i for i in dismissed if i in moves]:
            dismissed = change_dismissed(cache_root, add=moved_chat(old, moves), forget=[old], now_ms=dismissed[old])
    except Exception as exc:
        errors.append(f"hidden chats moved to the background: {exc}")
    try:
        # (a chat Claude moved to the background under a new id: its bookmarks go with it, in the check
        # whose answer tells a window it moved; one listing of a folder while a chat moved lately)
        moves = chat_moves(ctx)
        if moves:
            bookmarks_moved(cache_root, moves, copies=move_copies(ctx))
            seen_moved(cache_root, moves)   # (and when a Talpy Chat window last showed it)
    except Exception as exc:
        errors.append(f"bookmarks of moved chats: {exc}")
    forget, dismissed_rows = set(), 0
    for g in groups:
        shown = []
        for s in g["sessions"]:
            # a record moved to the account the chat was used on last keeps
            # the ids it had where it was removed
            former = s.pop("formerIds", None) or []
            ids = [i for i in (s["sessionId"], s.get("chatId"), *former) if i in dismissed]
            if ids and row_over(s):
                dismissed_rows += 1
            else:
                forget.update(ids)  # it runs again: it comes back (and is forgotten)
                # (a background job's since is when it asked, not its record's newest write: only now, after
                # newest_job, without_taken_over and place_chats, which go by the record's own time)
                s["since"] = waiting_since(s)
                shown.append(s)
        # The chats that need you first (the one asking longest first), the
        # others in the order they started, the newest last: a row (and its
        # pet) moves only when its chat starts or stops needing you
        g["sessions"] = sorted(shown, key=lambda s: (0, s["since"] or 0, s["key"]) if s["state"] == "waiting"
                               else (1, s.get("startedAt") or s["since"] or 0, s["key"]))
    # Only another copy of this script (with other settings) may list a
    # removed session now: forget it only after a long while
    forget.update(i for i, t in dismissed.items() if not isinstance(t, (int, float)) or now_ms - t > DISMISSED_KEEP_MS)
    link_shared_elsewhere(groups)
    for g in groups:  # (after place_chats: a row moved to another account goes by that one's limits)
        note_limit_stops(g, now_ms)
    try:
        note_overlaps(groups, ctx.changed, home)
    except Exception as exc:
        errors.append(f"chats changing the same files: {exc}")
    try:
        note_permissions(groups, ctx, permission_requests(cache_root, now_ms, old=remote))
    except Exception as exc:
        errors.append(f"permission prompts: {exc}")
    try:
        note_live(groups, cache_root)
    except Exception as exc:
        errors.append(f"live mode: {exc}")
    stars = None  # (this computer's, as read: another agent's chats' are listed from them, agent_chat_marks)
    try:
        if starred is None:
            stars = load_stars(cache_root)
            starred = starred_of(stars)
            # (a starred chat Claude moved to the background under a new id: the star follows it)
            for old in [c for c in starred["chats"] if c in chat_moves(ctx)]:
                change_stars(cache_root, "chats", moved_chat(old, ctx.moves), on=True)
                change_stars(cache_root, "chats", old, on=False)
        starred = dict(starred, chats={moved_chat(c, chat_moves(ctx)) for c in starred["chats"]})
    except Exception as exc:
        errors.append(f"starred chats and plans: {exc}")
        starred = {kind: set() for kind in STAR_KINDS}
    agent_marks = {}
    if not remote:
        try:  # (another coding agent's chats' stars and Hide, an SSH host's too: the core lists those chats)
            agent_marks = agent_chat_marks(stars or {"chats": []}, dismissed)
        except Exception as exc:
            errors.append(f"other coding agents' stars and hidden chats: {exc}")
    hidden = load_hidden(cache_root)  # (the plans, memories and projects you hid: left out)
    left_out = {"plans": set(), "memories": set()}
    try:
        # a finished session you removed from the list is still one of your
        # recent chats: it shows there
        recent_chats(groups, ctx, recent, starred["chats"])
    except Exception as exc:
        errors.append(f"recent chats: {exc}")
        for g in groups:
            g.setdefault("recent", [])
            g.setdefault("starred", [])
    try:
        note_apart(groups, ctx)
    except Exception as exc:
        errors.append(f"copies of a chat: {exc}")
    for g in groups:
        for s in g["sessions"]:
            s["starred"] = (s.get("chatId") or s["sessionId"]) in starred["chats"]
        note_limit_hits(g)  # (of its listed chats and its recent ones)
        try:
            listed = account_plans(g, ctx, plans, starred["plans"], hidden["plans"], left_out["plans"])
            g["plans"] = listed[:max(0, plans)]
            g["starredPlans"] = [dict(pl, key=pl["key"][:-len("/plan")] + "/starred") for pl in listed if pl["starred"]]
        except Exception as exc:
            errors.append(f"{g['title']}: plans: {exc}")
            g["plans"], g["starredPlans"] = [], []
        try:
            g["memories"] = account_memories(g, ctx, memories, hidden["memories"], left_out["memories"])
            # its CLAUDE.md: your instructions for every chat on it (its own line, hidden or not)
            g["instructions"] = account_instructions(g, ctx)
        except Exception as exc:
            errors.append(f"{g['title']}: memories: {exc}")
            g["memories"], g["instructions"] = [], []
    note_open_twice(groups)
    counts = count_chats(groups)
    ctx.agents.save()
    ctx.workflows.save()
    ctx.links.save()
    ctx.chats.save()
    ctx.slugs.save()
    ctx.tests.save()
    ctx.plan_dirs.save()
    ctx.plan_projects.save()
    if forget:
        try:
            change_dismissed(cache_root, forget=forget)
        except OSError:
            pass
    new_values = unknown_values_text(ctx.unknown)
    if new_values:
        errors.append(new_values)
    if counts["waiting"]:
        overall = "waiting"
    elif counts["working"]:
        overall = "working"
    elif any(s["state"] in ("idle", "done") and s["pid"] is not None for g in groups for s in g["sessions"]):
        overall = "idle"
    else:
        overall = "none"  # finished jobs kept for the record don't count as running
    try:
        queue = queued_tasks(cache_root, now_ms)
    except (OSError, ValueError) as exc:
        errors.append(f"queued tasks: {exc}")
        queue = []
    note_caps(groups, usage_cap, now_ms)  # (an account at the usage cap: g["cap"])
    if not remote:   # (or at another copy's lower one, which holds its window: keep.json)
        try:
            note_held_caps(groups, cache_root, now_ms)
        except (OSError, ValueError) as exc:
            errors.append(f"usage cap: {exc}")
    return {
        "ok": True,
        "generatedAt": now_ms,
        "overall": overall,
        "queue": queue,  # tasks waiting for a usage limit to reset (queued_tasks)
        "keep": [],  # the chats that keep going (kept_chats, after look_after_kept)
        "marks": [],  # the chats' colours and Notify me (marked_chats): this computer's status only
        # {chat id: the id it goes on under}: chats Claude moved to the background under a new id (chat_moves)
        "moved": {old: moved_chat(old, ctx.moves) for old in getattr(ctx, "moves", None) or {}},
        "movedCopies": move_copies(ctx) if getattr(ctx, "moves", None) else [],
        "counts": counts,
        "groups": groups,
        **({"sharedStore": True} if remote and shares_chats(home) else {}),  # (cleanup.hosts_to_visit)
        "hiddenGroups": hidden_groups(unread, logged_out),  # (the accounts you hid, not read: names only)
        "dismissed": dismissed_rows,  # (the finished chats you hid: Show Hidden Chats Again)
        # what you hid of the others (Show Hidden Plans / Memories / Projects Again)
        "hiddenPlans": len(left_out["plans"]),
        "hiddenMemories": len(left_out["memories"]),
        "hiddenProjects": len(hidden["projects"]),  # (the Projects tab leaves them out: week.py --projects)
        "canShare": True,  # jump.py shares chats between this computer's profiles (sharing.py)
        "reviewed": load_reviewed(cache_root),  # {review_key: when}: chats marked reviewed (pane.py --reviewed)
        "reviewedSince": reviewed_since(cache_root, now_ms),  # (what chats changed before isn't to review)
        "liveHook": live_hook_on(home),  # rows' "live" follow each step (the widget then checks less often)
        "agentFiles": agent_files(groups, ctx),  # (the other agents' instructions: the app's and VS Code's)
        "errors": errors,
        **({"changed": changed_files_of(groups, ctx.changed)} if changed_files else {}),
        **agent_marks,  # (another coding agent's chats starred or hidden here: this computer's status, when there are some)
    }


# ---------------------------------------------------------------- VS Code
#
# "New chat in VS Code" starts a chat in VS Code's Claude extension. The
# extension runs Claude with VS Code's environment plus its own
# claudeCode.environmentVariables setting, so those decide the account (the
# Claude config folder), not the widget: it only offers the button on the
# account VS Code will use.

VSCODE_APPS = (("code", "Code"), ("code-insiders", "Code - Insiders"), ("codium", "VSCodium"),
               ("code-oss", "Code - OSS"))


def vscode_app():
    """(command, settings folder name) of the installed VS Code, or (None, None)."""
    import shutil
    for command, folder in VSCODE_APPS:
        path = shutil.which(command)
        if path:
            return path, folder
    return None, None


def jsonc(text):
    """Parse a VS Code settings file: JSON with comments and trailing commas."""
    out, i, n = [], 1 if text.startswith("\ufeff") else 0, len(text)  # (after a byte order mark)
    while i < n:
        c = text[i]
        if c == '"':
            j = i + 1
            while j < n and text[j] != '"':
                j += 2 if text[j] == "\\" else 1
            out.append(text[i:j + 1])
            i = j + 1
        elif text.startswith("//", i):
            j = text.find("\n", i)
            i = n if j < 0 else j
        elif text.startswith("/*", i):
            j = text.find("*/", i + 2)
            i = n if j < 0 else j + 2
        elif c == ",":
            j = jsonc_skip(text, i + 1)
            if j >= n or text[j] not in "}]":  # (a trailing comma goes; one in a string stays)
                out.append(c)
            i += 1
        else:
            out.append(c)
            i += 1
    return json.loads("".join(out))


def jsonc_skip(text, i):
    """The index of text's next character from i that isn't space or a comment."""
    n = len(text)
    while i < n:
        if text[i] in " \t\r\n":
            i += 1
        elif text.startswith("//", i):
            j = text.find("\n", i)
            i = n if j < 0 else j + 1
        elif text.startswith("/*", i):
            j = text.find("*/", i + 2)
            i = n if j < 0 else j + 2
        else:
            break
    return i


def jsonc_string_end(text, i):
    """The end of the string that starts at text[i] (a quote)."""
    j = i + 1
    while j < len(text) and text[j] != '"':
        j += 2 if text[j] == "\\" else 1
    return j + 1


def jsonc_value_end(text, i):
    """The end of the value that starts at text[i]."""
    n, depth = len(text), 0
    while i < n:
        c = text[i]
        if c == '"':
            i = jsonc_string_end(text, i)
            if depth == 0:
                return i
            continue
        if text.startswith("//", i) or text.startswith("/*", i):
            if depth == 0:
                return i
            i = jsonc_skip(text, i)
            continue
        if c in "[{":
            depth += 1
        elif c in "]}":
            if depth == 0:
                return i
            depth -= 1
            if depth == 0:
                return i + 1
        elif depth == 0 and (c == "," or c in " \t\r\n"):
            return i
        i += 1
    return n


def jsonc_set(text, key, value):
    """text (a VS Code settings file: JSON with comments) with its top-level
    key set to value, and everything else (comments, order, layout) as it
    was: the edit VS Code makes when you change one setting."""
    n = len(text)
    eol = "\r\n" if "\r\n" in text else "\n"  # (new lines end as the file's do)
    i = jsonc_skip(text, 1 if text.startswith("\ufeff") else 0)  # (a byte order mark stays)
    if i >= n or text[i] != "{":
        raise ValueError("not a JSON object")
    i = jsonc_skip(text, i + 1)
    first, last_end = i, None
    while i < n and text[i] != "}":
        if text[i] != '"':
            raise ValueError(f"unexpected {text[i]!r} at {i}")
        key_end = jsonc_string_end(text, i)
        name = json.loads(text[i:key_end])
        colon = jsonc_skip(text, key_end)
        if colon >= n or text[colon] != ":":
            raise ValueError(f"no : after {name!r}")
        start = jsonc_skip(text, colon + 1)
        end = jsonc_value_end(text, start)
        if name == key:
            line_start = text.rfind("\n", 0, i) + 1
            indent = text[line_start:i] if not text[line_start:i].strip() else ""
            return text[:start] + json.dumps(value, indent=indent or 4).replace("\n", eol + indent) + text[end:]
        last_end = end
        i = jsonc_skip(text, end)
        if i < n and text[i] == ",":
            i = jsonc_skip(text, i + 1)
    if i >= n:
        raise ValueError("no closing }")
    # Not there yet: after the last setting, indented like the first one
    line_start = text.rfind("\n", 0, first) + 1
    indent = text[line_start:first] if last_end is not None and not text[line_start:first].strip() else "    "
    member = f'"{key}": ' + json.dumps(value, indent=indent).replace("\n", eol + indent)
    if last_end is None:
        return text[:i].rstrip() + eol + indent + member + eol + text[i:]
    after = jsonc_skip(text, last_end)
    if after < n and text[after] == ",":  # a trailing comma already
        return text[:after + 1] + eol + indent + member + text[after + 1:]
    return text[:last_end] + "," + eol + indent + member + text[last_end:]


def config_dir_in_settings(path):
    """CLAUDE_CONFIG_DIR from the Claude extension's environmentVariables
    setting in a VS Code settings file, or None."""
    try:
        settings = jsonc(path.read_text(encoding="utf-8", errors="replace"))
    except (OSError, ValueError):
        return None
    entries = settings.get("claudeCode.environmentVariables") if isinstance(settings, dict) else None
    for e in entries if isinstance(entries, list) else []:
        if isinstance(e, dict) and e.get("name") == "CLAUDE_CONFIG_DIR" and isinstance(e.get("value"), str) and e["value"]:
            return e["value"]
    return None


def vscode_setting_config_dir(home, settings_folder):
    """CLAUDE_CONFIG_DIR from VS Code's user settings, or None."""
    config = Path(os.environ.get("XDG_CONFIG_HOME") or home / ".config")
    return config_dir_in_settings(config / settings_folder / "User" / "settings.json")


# On an SSH host, VS Code's server keeps the host's own settings ("Remote
# [SSH: host]"): the Claude extension's environmentVariables is a machine
# setting, so windows connected to the host read it there, never from the
# settings on your computer. Per VS Code app: its server's folder.
VSCODE_SERVERS = {"Code": ".vscode-server", "Code - Insiders": ".vscode-server-insiders", "VSCodium": ".vscodium-server"}


def vscode_server_settings(home, server):
    return home / server / "data" / "Machine" / "settings.json"


def vscode_server_config_dir(home):
    """CLAUDE_CONFIG_DIR VS Code's Claude runs with on this host (the first
    VS Code server whose settings set it), or None."""
    for server in VSCODE_SERVERS.values():
        value = config_dir_in_settings(vscode_server_settings(home, server))
        if value is not None:
            return value
    return None


def set_config_dir_setting(path, value, home):
    """claudeCode.environmentVariables in the VS Code settings file at path
    gets CLAUDE_CONFIG_DIR=value (None: none): (ok, why not). Only that entry
    changes; the file's comments, other settings and layout stay (jsonc_set),
    and its permissions too."""
    shown = short_path(str(path), home)
    try:
        with open(str(path), encoding="utf-8", newline="") as f:  # (its line ends as they are)
            text = f.read()
    except FileNotFoundError:
        text = ""
    except (OSError, ValueError) as exc:
        return False, f"Can't read {shown}: {exc}"
    try:
        settings = jsonc(text) if text.strip() else {}
        if not isinstance(settings, dict):
            raise ValueError("not a JSON object")
        old = settings.get("claudeCode.environmentVariables")
        entries = [e for e in (old if isinstance(old, list) else [])
                   if not (isinstance(e, dict) and e.get("name") == "CLAUDE_CONFIG_DIR")]
        if value:
            entries.append({"name": "CLAUDE_CONFIG_DIR", "value": value})
        new = jsonc_set(text if text.strip() else "{\n}\n", "claudeCode.environmentVariables", entries)
        # it says what it said before, but for this setting
        if jsonc(new) != {**settings, "claudeCode.environmentVariables": entries}:
            raise ValueError("the change came out wrong")
    except ValueError as exc:
        return False, f"{shown} couldn't be changed ({exc}): switch the account in VS Code"
    # a link (to your dotfiles, say) stays one: the file it points to changes
    target = Path(os.path.realpath(str(path)))
    try:
        target.parent.mkdir(parents=True, exist_ok=True)
        write_atomic(target, new.encode("utf-8"), None if target.exists() else 0o600)
    except (OSError, UnicodeEncodeError) as exc:
        return False, f"Can't write {shown}: {exc}"
    return True, ""


def set_vscode_server_config_dir(home, value, server=".vscode-server", extra_dirs=()):
    """Have VS Code's Claude on this host run with CLAUDE_CONFIG_DIR=value
    (None: without it, on a plain ~/.claude), in the settings of its VS Code
    server: (ok, message). Only one of this host's Claude folders. The Claude
    extension follows the change (new chats, its panels)."""
    if server not in VSCODE_SERVERS.values():
        return False, f"Not a VS Code server folder: {server}"
    profiles = discover_profiles(home, extra_dirs)
    try:
        real = (Path(value).expanduser() if value else home / ".claude").resolve()
    except (OSError, RuntimeError):
        real = None
    profile = next((p for p in profiles if p.real == real), None)
    if profile is None:
        return False, f"{value or '~/.claude'} isn't a Claude folder on this host"
    ok, why = set_config_dir_setting(vscode_server_settings(home, server), value, home)
    return (True, f"VS Code's Claude runs on {profile.label} here now") if ok else (False, why)


def set_vscode_user_config_dir(home, value):
    """Have VS Code's Claude on this computer run with CLAUDE_CONFIG_DIR=value
    (None: without it) from now on, in VS Code's user settings: (ok,
    message). The Claude extension starts new chats with it; a window's
    Claude Code panel follows once the window reloads."""
    command, folder = vscode_app()
    if command is None:
        return False, "VS Code isn't installed"
    config = Path(os.environ.get("XDG_CONFIG_HOME") or home / ".config")
    return set_config_dir_setting(config / folder / "User" / "settings.json", value, home)


def vscode_running_config_dir():
    """(VS Code runs, CLAUDE_CONFIG_DIR in its environment or None). Only the
    main process counts: helpers run as node (ELECTRON_RUN_AS_NODE) inherit
    the extensions' environment."""
    names = {Path(c).name for c, _ in VSCODE_APPS}
    try:
        pids = [p for p in os.listdir("/proc") if p.isdigit()]
    except OSError:
        return False, None
    for pid in pids:
        try:
            if Path(f"/proc/{pid}/comm").read_text(encoding="utf-8", errors="replace").strip() not in names:
                continue
            argv = Path(f"/proc/{pid}/cmdline").read_bytes().split(b"\0")
            env = dict(item.partition(b"=")[::2] for item in Path(f"/proc/{pid}/environ").read_bytes().split(b"\0") if item)
        except OSError:
            continue
        if any(a.startswith(b"--type=") for a in argv) or b"ELECTRON_RUN_AS_NODE" in env:
            continue
        value = env.get(b"CLAUDE_CONFIG_DIR")
        return True, value.decode(errors="replace") if value else None
    return False, None


VSCODE_CHECK_INTERVAL = 30  # seconds between looks at VS Code (see cached_vscode_lookup)


def vscode_lookup(home):
    """(VS Code installed, the CLAUDE_CONFIG_DIR its Claude would run with or None)."""
    command, settings_folder = vscode_app()
    if command is None:
        return False, None
    value = vscode_setting_config_dir(home, settings_folder)
    if value is None:
        running, env_value = vscode_running_config_dir()
        # not running: the widget starts it, with its own environment
        value = env_value if running else os.environ.get("CLAUDE_CONFIG_DIR")
    return True, value


# VS Code's extensions folders, each app's (its product.json dataFolderName, under home): VS Code's, Insiders', and
# VSCodium's and Code - OSS's (both ".vscode-oss")
VSCODE_DATA_FOLDERS = (".vscode", ".vscode-insiders", ".vscode-oss")
CLAUDE_CODE_EXTENSION = re.compile(r"anthropic\.claude-code-\d", re.IGNORECASE)


def vscode_extension_folders(home):
    """Where VS Code keeps its extensions, as its environment service finds them (extensionsPath: VSCODE_EXTENSIONS, else
    VSCODE_PORTABLE's extensions, else ~/<its data folder>/extensions), each app's."""
    folders = []
    if os.environ.get("VSCODE_EXTENSIONS"):
        folders.append(Path(os.environ["VSCODE_EXTENSIONS"]))
    if os.environ.get("VSCODE_PORTABLE"):
        folders.append(Path(os.environ["VSCODE_PORTABLE"]) / "extensions")
    return folders + [home / data / "extensions" for data in VSCODE_DATA_FOLDERS]


def claude_code_installed(home):
    """Whether VS Code's Claude Code extension (anthropic.claude-code) is installed: a folder named after it and a
    version (anthropic.claude-code-<version>[-<platform>]) in VS Code's or VSCodium's extensions folders. Only the
    folders' names are read, never what's in them."""
    for folder in vscode_extension_folders(home):
        try:
            entries = list(os.scandir(str(folder)))
        except OSError:
            continue
        for entry in entries:
            try:
                if CLAUDE_CODE_EXTENSION.match(entry.name) and entry.is_dir():
                    return True
            except OSError:
                continue
    return False


def vscode_stamp(home):
    """When VS Code's settings files and the folders on PATH last changed: a
    new setting, or VS Code just installed, counts at once."""
    config = Path(os.environ.get("XDG_CONFIG_HOME") or home / ".config")
    settings = [config / folder / "User" / "settings.json" for _, folder in VSCODE_APPS]
    folders = [Path(d) for d in os.environ.get("PATH", "").split(os.pathsep) if d]
    return [mtime(p) for p in settings + folders]


def cached_vscode_lookup(home, cache_root, now):
    """vscode_lookup, redone at most every VSCODE_CHECK_INTERVAL seconds or when
    VS Code's settings or the folders on PATH change: it searches PATH and
    maybe every process, too much to repeat in a status check every 2 s. Kept
    for each PATH: VS Code gives its helpers your shell's, the desktop its own
    another, and with one answer each copy of Talpy Den would find it out of
    date at every check. (Not in vscode.json: an older copy's one answer.)"""
    path = cache_root / "vscode-lookups.json"
    stamp = vscode_stamp(home)
    place = "\0".join(os.environ.get(name) or "" for name in ("PATH", "XDG_CONFIG_HOME"))
    key = hashlib.sha256(os.fsencode(place)).hexdigest()[:12]
    fresh = lambda e: isinstance(e, dict) and 0 <= now - (number(e.get("at")) or 0) < VSCODE_CHECK_INTERVAL
    saved = own_json(path)
    saved = {k: e for k, e in saved.items() if fresh(e)} if isinstance(saved, dict) else {}
    if key in saved and saved[key].get("stamp") == stamp:
        value = saved[key].get("value")
        return saved[key].get("installed") is True, value if isinstance(value, str) else None
    installed, value = vscode_lookup(home)
    try:
        private_dir(cache_root)
        write_json_atomic(path, dict(saved, **{key: {"at": now, "stamp": stamp, "installed": installed, "value": value}}))
    except OSError:
        pass
    return installed, value


def vscode_profile(home, profiles, remote=False, cache_root=None):
    """(VS Code installed, the profile a new chat in VS Code's Claude would
    use or None). On an SSH host (remote) the VS Code server's Claude uses what its
    server's settings say, else the host's ~/.claude; whether VS Code is
    installed is up to the other side."""
    installed, value = None, None
    if remote:
        value = vscode_server_config_dir(home)
    else:
        installed, value = (cached_vscode_lookup(home, cache_root, time.time()) if cache_root is not None
                            else vscode_lookup(home))
        if not installed:
            return False, None
    try:
        real = (Path(value).expanduser() if value else home / ".claude").resolve()
    except (OSError, RuntimeError):
        return installed, None
    return installed, next((p for p in profiles if p.real == real), None)


def plain_profile(home, profiles):
    """The profile plain `claude` runs on: ~/.claude, or the one it links to."""
    try:
        real = (home / ".claude").resolve()
    except (OSError, RuntimeError):
        return None
    return next((p for p in profiles if p.real == real), None)


def default_profile(home, profiles, remote=False, cache_root=None):
    """(VS Code installed, the profile VS Code's Claude runs on, plain
    claude's, the default account). The default is VS Code's Claude's where
    VS Code is (accounts.py --default points ~/.claude there too), else
    plain claude's: the same on every front end."""
    installed, vscode = vscode_profile(home, profiles, remote, cache_root)
    plain = plain_profile(home, profiles)
    return installed, vscode, plain, vscode or plain


def add_vscode(result, home, extra_dirs=(), remote=False, cache_root=None):
    """Which account a new chat in VS Code would be on (result["vscode"] =
    {installed, on (its label), claudeCode (its Claude Code extension here)}, each group's vscodeHere), plain claude's
    (plainHere) and the default account (defaultHere, default_profile),
    which is listed first."""
    installed, profile, plain, default = default_profile(home, discover_profiles(home, extra_dirs), remote, cache_root)
    # (claudeCode: VS Code's Claude Code extension here, for a panel to open a chat in; on an SSH host, None: up to the
    # VS Code server there)
    result["vscode"] = {"installed": installed, "on": profile.label if profile else None,
                        "claudeCode": None if remote else claude_code_installed(home)}
    # (whether accounts.py --default can point anything elsewhere: VS Code's
    # Claude, or plain claude through a ~/.claude link)
    result["canDefault"] = bool(installed) or (home / ".claude").is_symlink()
    for g in result.get("groups", []) + result.get("hiddenGroups", []):
        keys = g.get("profileKeys", [])
        g["vscodeHere"] = profile is not None and profile.key in keys
        g["plainHere"] = plain is not None and plain.key in keys
        g["defaultHere"] = default is not None and default.key in keys
    result.get("groups", []).sort(key=lambda g: not g["defaultHere"])  # (stable: the others keep their order)


# ---------------------------------------------------------------- containers
#
# Docker, Podman and nerdctl containers, shown like SSH hosts: remote.py
# lists this computer's with list_containers, and an SSH host's by running
# this file there (--list-containers). The running ones and those active in
# the last N days are listed. Talpy Den runs its checks inside one with the
# engine's exec (remote.py).

CONTAINER_DAYS = 30  # containers active this many days ago are still listed
# Engines with Docker's command line, the one listing the most first: a
# `docker` that's one of the others (Fedora's podman-docker, a link to
# nerdctl) is the same containers, listed once
CONTAINER_ENGINES = ("podman", "docker", "nerdctl")
ENGINE_TITLES = {"docker": "Docker", "podman": "Podman", "nerdctl": "nerdctl"}
CONTAINER_LIST_TIMEOUT = 6  # seconds an engine may take to list its containers
CONTAINER_NAME = re.compile(r"^[A-Za-z0-9][A-Za-z0-9_.-]*$")
CONTAINER_RUNNING = ("running", "paused", "restarting")
# One `docker container inspect` gives what the list shows: it takes a Go
# template. (The id goes in quotes as it is, a hex string: Podman takes .Id
# for its .ID only on its own, not in {{json .Id}}.)
CONTAINER_TEMPLATE = ('{"id":"{{.Id}}","name":{{json .Name}},"state":{{json .State.Status}},'
                      '"started":{{json .State.StartedAt}},"finished":{{json .State.FinishedAt}},'
                      '"created":{{json .Created}},"image":{{json .Config.Image}},"labels":{{json .Config.Labels}},'
                      '"mounts":[{{range $i, $m := .Mounts}}{{if $i}},{{end}}{{json $m.Destination}}{{end}}]}')
DEVCONTAINER_FOLDER = "devcontainer.local_folder"
DEVCONTAINER_CONFIG = "devcontainer.config_file"
# Containers made for you to work in, as you, with your home folder mounted
TOOLBOX_LABELS = (("manager", "distrobox"), ("com.github.containers.toolbox", "true"))


def container_time(value):
    """ms since the epoch of a container's time (seconds since the epoch, or
    Docker's RFC 3339 with nanoseconds), or None: none, or a broken one such
    as Docker's 0001-01-01 for never or a time in the future."""
    if isinstance(value, bool):
        return None
    if isinstance(value, (int, float)):
        seconds = float(value)
    elif isinstance(value, str) and value:
        m = re.match(r"(\d{4})-(\d\d)-(\d\d)[T ](\d\d):(\d\d):(\d\d)(\.\d+)?\s*(Z|[+-]\d\d:?\d\d)?", value)
        if not m:
            return None
        try:
            stamp = datetime(*(int(m.group(i)) for i in range(1, 7)))
        except ValueError:
            return None
        seconds = (stamp - datetime(1970, 1, 1)).total_seconds() + float(m.group(7) or 0)
        zone = m.group(8)
        if zone and zone != "Z":
            sign = -1 if zone[0] == "+" else 1
            seconds += sign * (int(zone[1:3]) * 3600 + int(zone[-2:]) * 60)
    else:
        return None
    if seconds < 31536000 or seconds > time.time() + 86400:  # (before 1971, or ahead of the clock)
        return None
    return int(seconds * 1000)


def short_image(image):
    """docker.io/library/ubuntu:22.04 -> ubuntu:22.04; an image id -> its first 12 digits."""
    image = image if isinstance(image, str) else ""
    if image.startswith("sha256:"):
        return image[7:19]
    if re.fullmatch(r"[0-9a-f]{64}", image):
        return image[:12]
    for prefix in ("docker.io/library/", "docker.io/", "localhost/"):
        if image.startswith(prefix):
            return image[len(prefix):]
    return image


def devcontainer_user(labels):
    """The user VS Code's Dev Containers works as in a container
    (remoteUser in its devcontainer.metadata label, the last one wins), or ""."""
    try:
        metadata = json.loads((labels or {}).get("devcontainer.metadata") or "[]")
    except (ValueError, RecursionError):
        return ""
    if isinstance(metadata, dict):
        metadata = [metadata]
    user = ""
    for part in metadata if isinstance(metadata, list) else []:
        if isinstance(part, dict) and isinstance(part.get("remoteUser"), str) and part["remoteUser"]:
            user = part["remoteUser"]
    return user


def root_user(user):
    """Whether a container's user (NAME, UID, NAME:GROUP or UID:GID) is root:
    "" (exec's default: root, unless the image says otherwise), root or 0."""
    name = user.split(":")[0].strip() if isinstance(user, str) else ""
    return name in ("", "root") or (name.isdigit() and int(name) == 0)


def container_user(labels, own="", you=None):
    """The user Talpy Den works as in a container, "" for its own (exec's
    default). Labels only ever drop root: a container whose own user (own,
    its Config.User) isn't root is worked in as that; one that runs as root
    as VS Code's Dev Containers' user in a dev container, or you (you: your
    login name, this computer's by default) in a Toolbox or Distrobox (made
    for you to work in, with your home folder); never as root from a label."""
    if not root_user(own):
        return ""
    labels = labels or {}
    user = devcontainer_user(labels)
    if not user and any(labels.get(k) == v for k, v in TOOLBOX_LABELS):
        if you is None:
            try:
                import pwd
                you = pwd.getpwuid(os.getuid()).pw_name
            except (ImportError, KeyError):
                you = ""
        user = you
    return "" if root_user(user) else user


def engine_clone(path, cache):
    """The engine a `docker` command really is ("podman" for Fedora's
    podman-docker or a link to podman, "nerdctl" likewise), or "docker".
    Asked once per version of the file (its path and time), kept in cache."""
    try:
        real = os.path.realpath(path)
        mtime = os.stat(real).st_mtime_ns
    except OSError:
        return "docker"
    base = os.path.basename(real)
    if base in CONTAINER_ENGINES and base != "docker":  # (a link to podman)
        return base
    known = cache.get(real)
    if isinstance(known, dict) and known.get("mtime") == mtime and known.get("engine") in CONTAINER_ENGINES:
        return known["engine"]
    engine = "docker"
    try:
        with open(real, "rb") as f:
            head = f.read(4096)
    except OSError:
        head = b""
    if head.startswith(b"#!"):  # (a script: Fedora's says exec /usr/bin/podman "$@")
        m = re.search(rb"\bexec\s+(?:\S*/)?(podman|nerdctl)\b", head)
        engine = m.group(1).decode() if m else "docker"
    else:
        import subprocess
        try:
            r = subprocess.run([path, "--version"], stdin=subprocess.DEVNULL, stdout=subprocess.PIPE,
                               stderr=subprocess.DEVNULL, timeout=CONTAINER_LIST_TIMEOUT)
            words = r.stdout.decode(errors="replace").lower()
            engine = next((e for e in ("podman", "nerdctl") if e in words), "docker")
        except (OSError, subprocess.SubprocessError):
            pass
    cache[real] = {"mtime": mtime, "engine": engine}
    return engine


def change_containers_file(cache_root, change):
    """change(saved) on cache_root's containers.json (the users in
    containers, the hosts' container lists, which engine `docker` is), under
    a lock: two checks at once don't lose each other's. Only you can read it
    (in the state folder: it says which user to work as in a container)."""
    state = state_dir(cache_root)
    path = state / "containers.json"
    private_dir(state)
    fd = os.open(str(state / ".containers.lock"), os.O_CREAT | os.O_RDWR, 0o600)
    try:
        fcntl.flock(fd, fcntl.LOCK_EX)
        saved = read_json(path)
        saved = saved if isinstance(saved, dict) else {}
        change(saved)
        write_json_atomic(path, saved, private=True)
        os.chmod(str(path), 0o600)
    finally:
        os.close(fd)


def container_engines(cache_root):
    """({engine: its command} of the container engines installed here, each
    once; the engine the `docker` command really is, or ""): engine_clone,
    what it found is kept in containers.json."""
    import shutil
    found = {e: shutil.which(e) for e in CONTAINER_ENGINES}
    found = {e: p for e, p in found.items() if p}
    really = ""
    if "docker" in found:
        saved = read_json(state_dir(cache_root) / "containers.json")
        saved = saved if isinstance(saved, dict) else {}
        clones = saved.get("engines") if isinstance(saved.get("engines"), dict) else {}
        before = json.dumps(clones, sort_keys=True)
        really = engine_clone(found["docker"], clones)
        if json.dumps(clones, sort_keys=True) != before:
            def keep(saved):
                engines = saved.get("engines") if isinstance(saved.get("engines"), dict) else {}
                engines.update(clones)
                saved["engines"] = engines
            try:
                change_containers_file(cache_root, keep)
            except OSError:
                pass
        if really != "docker":
            del found["docker"]
            found.setdefault(really, found.get(really) or shutil.which(really) or "")
            found = {e: p for e, p in found.items() if p}
    return found, really


def engine_trouble(engine, text, timed_out=False):
    """Why an engine couldn't list its containers, in plain words."""
    title = ENGINE_TITLES.get(engine, engine)
    low = text.lower()
    if timed_out:
        return "%s didn't answer within %d s." % (title, CONTAINER_LIST_TIMEOUT)
    if "permission denied" in low and ("socket" in low or "daemon" in low):
        return "You can't use %s's socket: add yourself to its group (docker), then log in again." % title
    if "cannot connect to the docker daemon" in low or "is the docker daemon running" in low \
            or "cannot connect to podman" in low or "connection refused" in low:
        return "%s isn't running." % title
    lines = [line.strip() for line in text.splitlines() if line.strip()]
    return "%s: %s" % (title, lines[-1][:200] if lines else "it couldn't list its containers")


def engine_containers(engine, command, home):
    """(the containers of one engine, a sentence when it couldn't list them).
    Podman lists everything in one call; Docker and nerdctl name them, then
    one inspect says the rest."""
    import subprocess

    def run(args):
        r = subprocess.run([command, *args], stdin=subprocess.DEVNULL, stdout=subprocess.PIPE,
                           stderr=subprocess.PIPE, timeout=CONTAINER_LIST_TIMEOUT)
        return r.returncode, r.stdout.decode(errors="replace"), r.stderr.decode(errors="replace")

    out = []
    try:
        if engine == "podman":
            code, stdout, stderr = run(["ps", "-a", "--format", "json"])
            if code != 0:
                return [], engine_trouble(engine, stderr or stdout)
            for c in json.loads(stdout or "[]") or []:
                if not isinstance(c, dict) or c.get("IsInfra"):  # (a pod's own)
                    continue
                names = c.get("Names") or []
                out.append({"name": names[0] if isinstance(names, list) and names else "",
                            "cid": c.get("Id") or "", "state": (c.get("State") or "").lower(),
                            "image": c.get("Image") or "", "labels": c.get("Labels") or {},
                            "mounts": [m for m in c.get("Mounts") or [] if isinstance(m, str)],
                            "times": [c.get("StartedAt"), c.get("ExitedAt"), c.get("Created")]})
        else:
            code, stdout, stderr = run(["ps", "-a", "-q", "--no-trunc"])
            if code != 0:
                return [], engine_trouble(engine, stderr or stdout)
            ids = [i for i in stdout.split() if re.fullmatch(r"[0-9a-f]{12,64}", i)]
            if ids:
                code, stdout, stderr = run(["container", "inspect", "--format", CONTAINER_TEMPLATE, *ids])
                if code != 0 and not stdout.strip():
                    return [], engine_trouble(engine, stderr)
                for line in stdout.splitlines():
                    try:
                        c = json.loads(line)
                    except (ValueError, RecursionError):
                        continue
                    if not isinstance(c, dict):
                        continue
                    out.append({"name": (c.get("name") or "").lstrip("/"), "cid": c.get("id") or "",
                                "state": (c.get("state") or "").lower(), "image": c.get("image") or "",
                                "labels": c.get("labels") or {},
                                "mounts": [m for m in c.get("mounts") or [] if isinstance(m, str)],
                                "times": [c.get("started"), c.get("finished"), c.get("created")]})
    except subprocess.TimeoutExpired:
        return [], engine_trouble(engine, "", timed_out=True)
    except (OSError, ValueError) as exc:
        return [], engine_trouble(engine, str(exc))
    return out, None


def list_containers(cache_root, home, days=CONTAINER_DAYS, picked=(), now=None):
    """This computer's containers: {"containers": [...], "notes": [...]},
    the running ones first, then the newest. A stopped one is listed when it
    was active (started, stopped or made) in the last days days (0: only the
    running ones), and a picked one (a name, or engine:name) always. The
    engines are asked at once, each for at most CONTAINER_LIST_TIMEOUT s:
    one that hangs holds up only itself. notes: an engine that couldn't
    list them, and why ({"engine", "message"}). viaDocker: the `docker`
    command reaches it (Docker's, or Podman's for a docker that is Podman)."""
    import threading
    now = time.time() * 1000 if now is None else now
    picked = set(picked)
    engines, docker_is = container_engines(cache_root)
    answers = {}

    def ask(engine, command):
        answers[engine] = engine_containers(engine, command, home)

    threads = [threading.Thread(target=ask, args=item, daemon=True) for item in engines.items()]
    for t in threads:
        t.start()
    for t in threads:
        t.join(CONTAINER_LIST_TIMEOUT + 2)
    listed, notes, home_text = [], [], str(home)
    for engine in engines:
        found, trouble = answers.get(engine, ([], engine_trouble(engine, "", timed_out=True)))
        if trouble:
            notes.append({"engine": engine, "message": trouble})
        for c in found:
            name = c["name"]
            if not isinstance(name, str) or not CONTAINER_NAME.match(name):
                continue
            ident = engine + ":" + name
            running = c["state"] in CONTAINER_RUNNING
            active = max([t for t in (container_time(v) for v in c["times"]) if t is not None] or [0]) or None
            wanted = running or ident in picked or name in picked
            if not wanted and days > 0 and active is not None and active >= now - days * 86400000:
                wanted = True
            if not wanted:
                continue
            labels = c["labels"] if isinstance(c["labels"], dict) else {}
            folder = labels.get(DEVCONTAINER_FOLDER) if isinstance(labels.get(DEVCONTAINER_FOLDER), str) else ""
            config = labels.get(DEVCONTAINER_CONFIG) if isinstance(labels.get(DEVCONTAINER_CONFIG), str) else ""
            listed.append({
                "id": ident, "engine": engine, "name": name, "image": short_image(c["image"]),
                "state": c["state"] or "unknown", "running": running, "activeAt": active,
                "folder": folder, "folderShort": short_folder(folder, home) if folder else "",
                "devcontainer": bool(folder or config), "configFile": config,
                "viaDocker": engine == docker_is,
                "sharesHome": home_text in c["mounts"], "cid": c["cid"],
            })
    listed.sort(key=lambda c: (not c["running"], -(c["activeAt"] or 0), c["id"]))
    return {"containers": listed, "notes": notes}


# ---------------------------------------------------------------- remote hosts
#
# The widget runs this script on an SSH host (`ssh host python3 … --remote`
# with the script on stdin, compressed: remote.PYTHON; nothing is installed there). In that mode every row
# also carries the shell command that opens it on the host, so the widget can
# run it in a local terminal as `ssh -t host <command>`.

REMOTE_MARK = "@@talpy-den@@"


# Each row a list shows gets a "rev": a short hash of what it says, so the
# widget's lists keep a row as it is while its rev stays (a check that changes
# one chat runs that row's bindings again, not every row's), and the answer
# a "stamp" first: a hash of it all but its time and the usage forecasts,
# which drift with it, so a check that says nothing new is known from its
# first line (the widget compared two copies of the whole answer).
ROW_LISTS = ("sessions", "recent", "starred", "starredPlans", "instructions")


def add_revs(result):
    for group in result.get("groups") or []:
        for name in ROW_LISTS:
            for row in group.get(name) or []:
                if isinstance(row, dict):
                    row.pop("rev", None)
                    try:
                        body = json.dumps(row, sort_keys=True)
                    except TypeError:   # (keys of mixed kinds can't be sorted: as they are)
                        body = json.dumps(row)
                    row["rev"] = hashlib.sha1(body.encode()).hexdigest()[:12]


STAMP_SKIP = (re.compile(r'"generatedAt": *\d+'), re.compile(r'"forecast": *\{[^{}]*\}'))


def stamped(text):
    """The answer's JSON text with "stamp" as its first key (an object's)."""
    if not text.startswith("{") or text.startswith("{}"):
        return text
    key = text
    for skip in STAMP_SKIP:
        key = skip.sub("", key)
    return '{"stamp": "%s", %s' % (hashlib.sha1(key.encode()).hexdigest()[:16], text[1:])
# Where claude is often installed besides PATH: Claude's installer, its old
# local install, npm, bun, ~/bin, Volta, pnpm, mise and asdf; then nvm's
# Node versions (newest first) and the system-wide places
CLAUDE_PLACES = (".local/bin", ".claude/local", ".npm-global/bin", ".bun/bin", "bin", ".volta/bin",
                 ".local/share/pnpm", ".local/share/mise/shims", ".asdf/shims")
SYSTEM_PLACES = ("/usr/local/bin", "/home/linuxbrew/.linuxbrew/bin", "/opt/homebrew/bin")  # check-public: ok (Homebrew's prefix)


def version_key(name):
    """v20.11.1 -> (20, 11, 1)"""
    return tuple(int(n) for n in re.findall(r"\d+", name))


def claude_places(home):
    nvm = sorted((home / ".nvm/versions/node").glob("*/bin"), key=lambda p: version_key(p.parent.name), reverse=True)
    return [str(home / d) for d in CLAUDE_PLACES] + [str(p) for p in nvm] + list(SYSTEM_PLACES)


def login_shell_path(home):
    """PATH as your login shell sets it up (from ~/.profile, ~/.bashrc,
    ~/.zshrc and the like, where installers add their folders), or "".
    `env` prints it the same way whatever the shell."""
    import subprocess
    shell = os.environ.get("SHELL") or "/bin/sh"
    try:
        r = subprocess.run([shell, "-l", "-i", "-c", "env"], cwd=str(home), stdin=subprocess.DEVNULL,
                           stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, timeout=10)
    except (OSError, ValueError, subprocess.SubprocessError):
        return ""
    lines = r.stdout.decode(errors="replace").splitlines()
    return next((line[len("PATH="):] for line in reversed(lines) if line.startswith("PATH=")), "")


# Claude Code's version, read from where it's installed, never by running it (a send stays as quick as it was): the
# native installer's command is a link to ~/.local/share/claude/versions/<version>, npm's lives in its package,
# whose package.json says it. Talpy Den's background starts (claude --bg, a new chat, a go-on, a message to a chat
# that isn't open) need BG_FROM or newer: the oldest Claude its wakes and copies were checked on (2.1.310 to 2.1.337);
# an older one (2.1.168 on an SSH host, 2026-12) copied the chat at each message, a new chat every time, and the
# newest models refuse it (API Error 400: "version 2.1.280 or newer is required")
CLAUDE_PACKAGE = "@anthropic-ai/claude-code"
VERSION_NAME = re.compile(r"\d+\.\d+\.\d+")
BG_FROM = (2, 1, 310)


def claude_version(claude, path=None):
    """The version of the claude command claude (a path, or a name looked up on path, a PATH), "2.1.337", or None
    when where it's installed doesn't say."""
    import shutil
    found = claude if os.sep in claude else shutil.which(claude, path=path)
    if not found:
        return None
    real = os.path.realpath(found)
    if VERSION_NAME.fullmatch(os.path.basename(real)):
        return os.path.basename(real)
    bundled = bundled_version(real)
    if bundled:
        return bundled
    folder = os.path.dirname(real)
    for _ in range(3):  # (cli.js in the package's folder, or a bin/ under it)
        package = read_json(Path(folder) / "package.json")
        if isinstance(package, dict) and package.get("name") == CLAUDE_PACKAGE:
            v = package.get("version")
            return v if isinstance(v, str) and VERSION_NAME.fullmatch(v) else None
        folder = os.path.dirname(folder)
    return None


def this_machine():
    """This machine by name (an SSH host's own, where this runs there)."""
    import socket
    return socket.gethostname().split(".")[0] or "this computer"


def claude_missing(claude):
    """Whether claude, as find_claude gives it, is no command at all (its "claude": none found anywhere)."""
    import shutil
    return claude == "claude" and not shutil.which(claude)


def no_claude():
    """Why nothing starts where there's no claude command (find_claude found none)."""
    return (f"Can't find the claude command on {this_machine()}: it isn't on PATH, in ~/.local/bin or npm's or nvm's "
            "folders, on your login shell's PATH, nor in VS Code's Claude Code extension. Add its folder to PATH in "
            f"~/.profile there, then log in again, or install Claude Code ({CLAUDE_INSTALL_PAGE})")


def claude_too_old(version, claude=None):
    """Why a background start isn't made with a claude of version (older than BG_FROM); claude: its path (the Claude
    Code extension's own is updated with the extension)."""
    here = this_machine()
    if claude and bundled_version(os.path.realpath(claude)):
        return (f"The claude that comes with the Claude Code extension on {here} is {version}: Talpy Den's background "
                f"chats need {'.'.join(map(str, BG_FROM))} or newer (an older one starts a copy of the chat at each "
                "message, and the newest models refuse it). Update the extension there, or install Claude Code's "
                f"claude command ({CLAUDE_INSTALL_PAGE}), then send it again")
    return (f"Claude Code on {here} is {version}: Talpy Den's background chats need {'.'.join(map(str, BG_FROM))} "
            "or newer (an older one starts a copy of the chat at each message, and the newest models refuse it). "
            "Run `claude update` there, then send it again")


# The claude that comes with VS Code's Claude Code extension, the one its panel runs: each installed version is a
# folder anthropic.claude-code-<version>-<platform> in VS Code's extensions folder (a VS Code server's on an SSH host or
# in a container), with Claude Code's own native command in resources/native-binary (2.1.336). Talpy Den runs it when
# there's no claude command (PATH, the usual places, the login shell's): background chats, new chats in Talpy Chat,
# Keep going and the usage numbers then work with the extension alone. The newest version for this machine's platform
CLAUDE_INSTALL_PAGE = "https://code.claude.com/docs/en/setup"
BUNDLED_CLAUDE = ("resources", "native-binary", "claude.exe" if os.name == "nt" else "claude")
EXTENSION_VERSION = re.compile(r"anthropic\.claude-code-(\d+\.\d+\.\d+)(?:-([a-z0-9]+-[a-z0-9]+))?\Z", re.IGNORECASE)


def extension_folders(home):
    """Every extensions folder of VS Code's apps here: the desktop apps' and their servers'."""
    return vscode_extension_folders(home) + [home / server / "extensions" for server in VSCODE_SERVERS.values()]


def own_platforms():
    """This machine's names in VS Code's platform-specific extensions ("linux-x64", "alpine-x64", "darwin-arm64")."""
    import platform
    machine = platform.machine().lower()
    arch = {"x86_64": "x64", "amd64": "x64", "aarch64": "arm64", "armv7l": "armhf"}.get(machine, machine)
    systems = {"darwin": ("darwin",), "win32": ("win32",)}.get(sys.platform, ("linux", "alpine"))
    return {f"{s}-{arch}" for s in systems}


def bundled_claude(home):
    """The path of the newest claude a Claude Code extension here comes with (BUNDLED_CLAUDE), or None. Only the
    extensions folders' names are read, and the command's own file looked at."""
    best, best_key, platforms = None, None, None
    for folder in extension_folders(home):
        try:
            entries = list(os.scandir(str(folder)))
        except OSError:
            continue
        for entry in entries:
            m = EXTENSION_VERSION.match(entry.name)
            if not m:
                continue
            if m.group(2):  # (a home shared by machines of other kinds: another's extension doesn't run here)
                platforms = platforms or own_platforms()
                if m.group(2).lower() not in platforms:
                    continue
            key = version_key(m.group(1))
            if best_key is not None and key <= best_key:
                continue
            command = os.path.join(entry.path, *BUNDLED_CLAUDE)
            if os.path.isfile(command) and os.access(command, os.X_OK):
                best, best_key = command, key
    return best


def bundled_version(path):
    """The version of the Claude Code extension whose claude path is (bundled_claude's layout), or None: path isn't
    one."""
    parts = Path(path).parts
    if len(parts) < 5 or parts[-3:-1] != BUNDLED_CLAUDE[:2]:
        return None
    m = EXTENSION_VERSION.match(parts[-4])
    return m.group(1) if m else None


def find_claude(home, ask_shell=False, bundled=True):
    """Absolute path of the claude command, or "claude" if it isn't found.

    The desktop session and commands run over ssh don't read the shell
    startup files that usually put claude's folder on PATH. So after PATH
    come the usual install places and, with ask_shell (it starts your login
    shell: only for a click, never for a status check), its PATH; then (bundled)
    the claude that comes with the Claude Code extension (bundled_claude)."""
    import shutil
    found = shutil.which("claude", path=os.pathsep.join([os.environ.get("PATH", ""), *claude_places(home)]))
    if not found and ask_shell:
        shell_path = absolute_folders(login_shell_path(home), home)
        found = shutil.which("claude", path=shell_path) if shell_path else None
    if not found and bundled:
        found = bundled_claude(home)
    return found or "claude"


def absolute_folders(search_path, home):
    """search_path's absolute folders, in order, with a leading ~ or ~/ in
    home (as bash reads one as it looks a command up, and the core's
    absolutePath; home: an absolute one, else yours); any other entry left
    out: a "." or an empty one is whatever folder this runs in, ~user or a
    ~ elsewhere isn't the home folder."""
    home = str(home) if home and os.path.isabs(str(home)) else os.path.expanduser("~")
    folders = []
    for d in search_path.split(os.pathsep):
        if os.path.isabs(d):
            folders.append(d)
        elif (d == "~" or d.startswith("~/")) and os.path.isabs(home):
            folders.append(in_home(home, d[1:]))
    return os.pathsep.join(folders)


def in_home(home, rest):
    """home and rest (what follows a leading ~: "", or "/…") as one path, as
    the core's path.join makes it: "~//tools" is home's tools, never /tools;
    "." and ".." and repeated slashes made plain, a trailing slash kept."""
    joined = home + "/" + rest if rest else home
    plain = os.path.normpath(joined)
    if plain.startswith("//"):  # (POSIX keeps a leading "//" as it is; path.join doesn't)
        plain = "/" + plain.lstrip("/")
    return plain + "/" if joined.endswith("/") and plain != "/" else plain


CLAUDE_SHELL_CHECK_INTERVAL = 3600  # seconds between asking the login shell (see cached_find_claude)


def cached_find_claude(home, cache_root, now):
    """find_claude for a status check: the claude command's path, or None.
    When it's on neither PATH nor the usual places, your login shell's PATH
    is asked at most once an hour (it starts your shell); a find is checked
    again on every call (it may have been removed). Without one, the Claude
    Code extension's (bundled_claude), looked for again only when an
    extensions folder changed (an extension installed, updated or removed:
    a stat of each) or the one kept is gone."""
    found = find_claude(home, bundled=False)
    if found != "claude":
        return found
    state = state_dir(cache_root)  # (never the cache: it names a program to run)
    path = state / "claude.json"
    saved = read_json(path)
    saved = saved if isinstance(saved, dict) else {}
    kept = dict(saved)
    if 0 <= now - (number(saved.get("at")) or 0) < CLAUDE_SHELL_CHECK_INTERVAL:
        found = saved.get("path")
        found = found if isinstance(found, str) and os.path.isabs(found) and os.access(found, os.X_OK) else None
    else:
        found = find_claude(home, ask_shell=True, bundled=False)
        found = None if found == "claude" else found
        kept.update(at=now, path=found)
    bundled = None
    if found is None:
        stamp = [mtime(f) for f in extension_folders(home)]
        bundled = saved.get("bundled")
        if (saved.get("stamp") != stamp or bundled is not None
                and not (isinstance(bundled, str) and os.access(bundled, os.X_OK))):
            bundled = bundled_claude(home)
            kept.update(stamp=stamp, bundled=bundled)
    if kept != saved:
        try:
            private_dir(state)
            write_json_atomic(path, kept, private=True)
        except OSError:
            pass
    return found or (bundled if isinstance(bundled, str) else None)


def in_folder(folder, command):
    """command, run in folder when it exists (ssh starts in the home folder)."""
    if isinstance(folder, str) and folder.startswith("/"):
        return f"cd {shlex.quote(folder)} 2>/dev/null; {command}"
    return command


def add_remote_commands(result, home, extra_dirs=(), claude=None):
    """Shell commands that open, stop or start chats on this host (claude:
    the claude command's path, if it's been looked for already)."""
    claude = claude or find_claude(home)
    profiles = {p.key: p for p in discover_profiles(home, extra_dirs)}
    reopen = lambda p, chat_id, cwd: reopen_command(p, chat_id, home, cwd, claude, profiles.values())
    result["claude"] = claude
    for g in result.get("hiddenGroups", []):  # (what VS Code's Make Default there needs of it)
        named = profiles.get(g.get("chatProfile"))
        g["configDir"] = config_dir_value(named, home) if named is not None else None
    for g in result.get("groups", []):
        named = profiles.get(g.get("chatProfile"))
        # what VS Code's Claude there needs to run on this account (jump.py
        # --remote-new-vscode --account, the VS Code extension's switch)
        g["configDir"] = config_dir_value(named, home) if named is not None else None
        g["loginCommand"] = (in_folder(str(home), login_command(named, home, claude))
                             if named is not None and g.get("loggedOut") else None)
        if named is not None:
            chat = new_chat_command(named, home, claude)
            g["homeChatCommand"] = in_folder(str(home), chat)
            for project in g.get("projects", []):
                project["newChatCommand"] = in_folder(project["path"], chat)
        for s in g["sessions"]:
            p = profiles.get(s["profileDir"])
            s["openCommand"] = s["stopCommand"] = None
            # a chat in the terminal of a VS Code window connected to this
            # host: that window shows it (jump.py --remote-terminal --vscode-terminal)
            s["vscodeTerminal"] = (vscode_terminal(s["pid"]) if s["pid"] is not None
                                   and s["entrypoint"] != "claude-vscode" else None)
            if p is None:
                continue
            if s.get("jobId"):
                job = read_job([p], s["jobId"]) or {}
                s["openCommand"] = in_folder(job.get("cwd") or s["cwd"], attach_command(p, s["jobId"], home, job, claude))
                if s["pid"] is not None:
                    s["stopCommand"] = stop_command(p, s["jobId"], home, job, claude)
            elif s["kind"] == "chat":
                s["openCommand"] = in_folder(s["cwd"], reopen(p, s["chatId"], s["cwd"]))
            elif s["entrypoint"] == "claude-vscode":  # (in a terminal there instead of VS Code)
                s["terminalCommand"] = in_folder(s["cwd"], reopen(p, s["chatId"], s["cwd"]))
        for c in g.get("recent", []) + g.get("starred", []):  # (★ Starred: copies of their own)
            p = profiles.get(c["profileDir"])
            c["openCommand"] = in_folder(c["cwd"], reopen(p, c["sessionId"], c["cwd"])) if p else None
        for pl in g.get("plans", []) + g.get("starredPlans", []):  # its chat, reopened
            p = profiles.get(pl.get("chatProfileDir"))
            pl["openCommand"] = (in_folder(pl["cwd"], reopen(p, pl["chatId"], pl["cwd"]))
                                 if p is not None and pl.get("chatId") else None)
    rows = {s["key"]: s for g in result.get("groups", []) for s in g["sessions"]}
    for g in result.get("groups", []):
        for h in g.get("sharedHere", []):  # a link opens the chat's own row
            target = rows.get(h["key"][:-len("/shared")]) if h["key"].endswith("/shared") else None
            h["openCommand"] = target["openCommand"] if target else None


def add_found_commands(result, home, extra_dirs=()):
    """The commands reopening the chats --find (or --find-replies) found on this host."""
    claude = find_claude(home)
    profiles = {p.key: p for p in discover_profiles(home, extra_dirs)}
    for c in result.get("results", []):
        p = profiles.get(c["profileDir"])
        c["openCommand"] = in_folder(c["cwd"], reopen_command(p, c["sessionId"], home, c["cwd"], claude, profiles.values())) if p else None


USAGE = """usage: talpy_den.py [--config-dir DIR]... [--done-hours H] [--recent N] [--plans N] [--memories N] [--no-tokens] [--changed-files] [--pretty] [--remote [--local]]
                    [--usage-refresh N] [--no-history | --history-since MS]
       talpy_den.py --fetch-usage [--config-dir DIR]...
       talpy_den.py --dismiss SESSION_ID | --undismiss-all
       talpy_den.py --hide chats|plans|memories|projects ID | --show-hidden chats|plans|memories|projects
       talpy_den.py --end SESSION_ID [--profile PROFILE] [--busy] [--config-dir DIR]...
       talpy_den.py --interrupt SESSION_ID [--profile PROFILE] [--config-dir DIR]...
       talpy_den.py --agent-run AGENT_ID --chat CHAT_ID [--profile PROFILE] [--config-dir DIR]...
       talpy_den.py --vscode-account CONFIG_DIR|- [--vscode-server FOLDER]
       talpy_den.py --find QUERY | --find-replies QUERY [--limit N] [--remote]
       talpy_den.py --start-task|--task-command FOLDER --profile PROFILE [--prompt TEXT]
                        [--plan SLUG [--plan-profile PROFILE]] [--model MODEL] [--effort LEVEL]
                        [--permission-mode MODE] [--remote]
       talpy_den.py --plan-text SLUG [--profile PROFILE] [--remote]
       talpy_den.py --continue-chat CHAT_ID --profile PROFILE [--folder F] [--prompt TEXT] [--remote]
       talpy_den.py --list-containers DAYS [--picked NAME,...] [--remote]
  --config-dir DIR  extra Claude config dir (repeatable)
  --done-hours H    keep finished background jobs listed for H hours (default 24, 0 = never)
  --recent N        list each account's N latest other chats (default 5, 0 = none) and count them all
  --plans N         list each account's N latest plans (default 8, 0 = none; the starred ones always)
  --memories N      list each account's N latest memories (default 30, 0 = none; its CLAUDE.md always,
                    as "instructions")
  --find QUERY      the chats with every word of QUERY in their name, folder or your prompts
  --find-replies QUERY   the other chats with them in one of Claude's replies (the words not in their name, folder
                    or your prompts), the words as typed first, newest first (QUERY -: on stdin); what it read in
                    140 s at most ("partial": the next search goes on from there)
  --start-task F    start a background session in folder F with the prompt (and plan)
  --task-command F  the shell command that starts a chat in folder F with the prompt (and plan)
  --plan-text SLUG  a plan's Markdown
  --continue-chat ID  go on with a chat a usage limit stopped, in the background (the limit has reset)
  --list-containers DAYS  the Docker, Podman and nerdctl containers here: the running ones and those
                    active in the last DAYS days (0: only the running ones), and the --picked ones always
  --ends-at MS      with --continue-chat: wait for the chat's background commands until MS, then end them
  --force           with --continue-chat: go on whatever its newest turn (a chat that keeps going: its
                    turn broke off)
  --newest MS       with --continue-chat: only while its newest turn is the one of MS (this machine's clock)
  --cleanup-note JSON  (an SSH host's status) what the computer that asks keeps of the chats there (note_kept)
  --cleanup-noted WORD (an SSH host's status) whether that computer's note is still there ("cleanupNoted")
  --kept-chats C/P,…  (an SSH host's status, asked from the computer that keeps them) these chats (id/
                    profile) keep going: they stay listed, and "keptTurns" says how each stands
  --no-tokens       skip transcript token totals
  --changed-files   the files each running chat changed too ("changed": {row key: paths})
  --no-history, --history-since MS  (an SSH host's status, asked from the computer that keeps the
                    setting) the Recap keeps no history there, or kept none from before MS: the plan
                    windows that ended kept here (usage-past.json) follow it
  --pretty          indent the JSON output
  --remote          for the widget on another machine: add the shell commands that open
                    each chat here, and print the JSON after a marker line
  --local           with --remote: this computer's status for its VS Code extension (VS Code's
                    account is this computer's VS Code's, not a VS Code server's)
  --dismiss ID      hide a finished chat (--undismiss-all shows them again)
  --hide KIND ID    hide a chat, a plan (its slug), a memory (its key) or a project (its
                    folder) from its list (--show-hidden KIND shows that kind again)
  --end ID          stop a chat in a terminal or VS Code (it's kept); only an idle one
                    unless --busy (you were told it's working or waiting)
  --interrupt ID    interrupt a working chat in tmux (Ctrl+C in its pane), or a background one (Esc)
  --agent-run ID    a subagent's whole run (of the chat --chat), as Markdown in the JSON
  --vscode-account  VS Code's Claude on this host runs with that CLAUDE_CONFIG_DIR (- for
                    none: a plain ~/.claude), in its VS Code server's settings (on an SSH host)
  --instance ID     this copy of the widget (with --interval-ms N, how often it checks):
                    says whether it sends the notifications, and the shared settings; the
                    one that does looks after the chats that keep going (look_after_kept)
  --keep-going      look after the chats that keep going (the VS Code window that notifies); and,
                    as --cleanup-check, start Talpy Den's daily cleanup of old chats once it's due
  --keeper NAME     (with --keep-going) the copy that asks, for look_after_kept: one copy at a time
  --cleanup-check   (GNOME's copy, which needs no electing) start that cleanup once it's due
  --usage-cap N     stop what an account has at work once one of its plan windows reaches N%
  --usage-refresh N while one of an account's chats works, have Claude Code fetch its plan usage
                    once it's more than N minutes old, at most every N minutes (default 5, 0 = never;
                    Claude's VS Code panel runs no status line)
  --fetch-usage     (Refresh) have Claude Code fetch the plan usage of every account whose numbers
                    are over a minute old, now, chat at work or not; prints {"ok", "started"}"""


STDIN_TEXTS_MAX = 8 * 1024 * 1024


def stdin_texts(args, flags, stream=None):
    """A helper's arguments with the texts of its --stdin-texts at their end
    ([flag, text, …]): your own words (a message, a new chat's task) come on
    stdin so, a JSON object of these flags and their texts, never in the
    command line, which every user of the computer can read
    (/proc/<pid>/cmdline); as remote.py sends them to a host (TEXT_ARGS).
    The flag comes last; elsewhere the word is another's value.
    None when stdin isn't such an object."""
    if args[-1:] != ["--stdin-texts"]:
        return args
    try:
        data = (stream or sys.stdin).read(STDIN_TEXTS_MAX + 1)
        given = json.loads(data) if len(data) <= STDIN_TEXTS_MAX else None
    except (OSError, ValueError, RecursionError):
        return None
    if not isinstance(given, dict) or not given or any(k not in flags or not isinstance(v, str) for k, v in given.items()):
        return None
    # (half an emoji, where a text was cut, becomes a "?": no program could be given it)
    return args[:-1] + [
        part for k, v in given.items() for part in (k, v.encode("utf-8", "replace").decode())]


def main(argv=None):
    # Hand-rolled instead of argparse, which alone costs ~10 ms of startup on
    # every poll.
    args = stdin_texts(sys.argv[1:] if argv is None else list(argv), ("--prompt",))
    if args is None:
        sys.exit(USAGE)
    config_dirs, with_tokens, pretty, done_hours = [], True, False, KEEP_DONE_HOURS
    changed_files = False
    recent, remote, local, dismiss, undismiss = RECENT_CHATS, False, False, None, False
    hide_kind, hide_id, show_kind = None, None, None
    end, interrupt, profile_key, busy, instance, interval_ms = None, None, None, False, None, 2000
    agent_run_id, chat_id, plans, find, find_limit = None, None, PLANS_LISTED, None, FIND_LIMIT
    find_in_replies = None
    memories = MEMORIES_LISTED
    task_folder, task_action, prompt, plan_slug, plan_profile, plan_text = None, None, "", None, None, None
    continue_id, continue_folder, continue_ends_at, continue_newest = None, None, None, None
    vscode_account, vscode_server = None, VSCODE_SERVERS["Code"]
    keep_going, usage_cap, model, effort, mode = False, 0, None, None, None
    keeper = ""
    cleanup_check = False  # (--cleanup-check: GNOME's one copy asks whether Talpy Den's cleanup of old chats is due)
    usage_refresh = USAGE_REFRESH_MINUTES
    fetch_usage = False
    starred_chats, starred_plans = set(), set()
    kept_here, continue_force = [], False  # (--kept-chats: an SSH host's chats that keep going, from the computer that asks)
    history = None  # (--no-history, --history-since: the Recap's history setting, from the computer that asks)
    cleanup_note = None  # (--cleanup-note: what the computer that asks keeps of this host's chats, note_kept)
    cleanup_by = None  # (--cleanup-noted: whether its note is still here, note_there)
    container_days, picked = None, []
    while args:
        arg = args.pop(0)
        if arg == "--config-dir" and args:
            config_dirs.append(args.pop(0))
        elif arg == "--end" and args:
            end = args.pop(0)
        elif arg == "--interrupt" and args:
            interrupt = args.pop(0)
        elif arg == "--agent-run" and args:
            agent_run_id = args.pop(0)
        elif arg == "--chat" and args:
            chat_id = args.pop(0)
        elif arg == "--find" and args:
            find = args.pop(0)
        elif arg == "--find-replies" and args:
            find_in_replies = args.pop(0)
        elif arg in ("--start-task", "--task-command") and args:
            task_action, task_folder = arg, args.pop(0)
        elif arg == "--continue-chat" and args:
            continue_id = args.pop(0)
        elif arg == "--force":
            continue_force = True
        elif arg == "--kept-chats" and args:
            for item in args.pop(0).split(","):
                chat, _, profile = item.partition("/")
                if valid_id(chat) and profile:
                    kept_here.append({"chat": chat, "profile": profile, "host": "", "name": "", "folder": ""})
        elif arg == "--folder" and args:
            continue_folder = args.pop(0)
        elif arg == "--ends-at" and args:
            try:
                continue_ends_at = int(args.pop(0))
            except ValueError:
                sys.exit(USAGE)
        elif arg == "--newest" and args:
            try:
                continue_newest = int(args.pop(0))
            except ValueError:
                sys.exit(USAGE)
        elif arg == "--prompt" and args:
            prompt = args.pop(0)
        elif arg == "--model" and args:
            model = args.pop(0)
        elif arg == "--effort" and args:
            effort = args.pop(0)
        elif arg == "--permission-mode" and args:
            mode = args.pop(0)
        elif arg == "--plan" and args:
            plan_slug = args.pop(0)
        elif arg == "--plan-profile" and args:
            plan_profile = args.pop(0)
        elif arg == "--plan-text" and args:
            plan_text = args.pop(0)
        elif arg == "--busy":
            busy = True
        elif arg == "--vscode-account" and args:
            vscode_account = args.pop(0)
        elif arg == "--vscode-server" and args:
            vscode_server = args.pop(0)
        elif arg == "--profile" and args:
            profile_key = args.pop(0)
        elif arg == "--instance" and args:
            instance = args.pop(0)
        elif arg == "--interval-ms" and args:
            try:
                interval_ms = max(1000, int(args.pop(0)))
            except ValueError:
                sys.exit(USAGE)
        elif arg == "--done-hours" and args:
            try:
                done_hours = max(0.0, float(args.pop(0)))
            except ValueError:
                sys.exit(USAGE)
        elif arg in ("--recent", "--plans", "--memories", "--limit") and args:
            try:
                n = max(0, int(args.pop(0)))
            except ValueError:
                sys.exit(USAGE)
            if arg == "--recent":
                recent = n
            elif arg == "--plans":
                plans = n
            elif arg == "--memories":
                memories = n
            else:
                find_limit = max(1, n)
        elif arg == "--remote":
            remote = True
        elif arg == "--local":
            local = True
        elif arg in ("--starred-chats", "--starred-plans") and args:
            (starred_chats if arg == "--starred-chats" else starred_plans).update(i for i in args.pop(0).split(",") if i)
        elif arg == "--dismiss" and args:
            dismiss = args.pop(0)
        elif arg == "--undismiss-all":
            undismiss = True
        elif arg == "--hide" and len(args) >= 2:
            hide_kind, hide_id = args.pop(0), args.pop(0)
        elif arg == "--show-hidden" and args:
            show_kind = args.pop(0)
        elif arg.startswith("--config-dir="):
            config_dirs.append(arg.partition("=")[2])
        elif arg == "--no-tokens":
            with_tokens = False
        elif arg == "--changed-files":
            changed_files = True
        elif arg == "--no-history":
            history = (False, None)
        elif arg == "--history-since" and args and args[0].isdigit():
            history = (True, int(args.pop(0)))
        elif arg == "--pretty":
            pretty = True
        elif arg == "--keep-going":
            keep_going = True
        elif arg == "--keeper" and args:
            keeper = args.pop(0)  # (with --keep-going: which copy looks, look_after_kept)
        elif arg == "--cleanup-note" and args:
            cleanup_note = args.pop(0)
        elif arg == "--cleanup-noted" and args:
            cleanup_by = args.pop(0)
        elif arg == "--cleanup-check":
            cleanup_check = True
        elif arg == "--usage-cap" and args and args[0].isdigit():
            usage_cap = min(100, int(args.pop(0)))
        elif arg == "--usage-refresh" and args and args[0].isdigit():
            usage_refresh = min(USAGE_REFRESH_MAX_MINUTES, int(args.pop(0)))
        elif arg == "--fetch-usage":
            fetch_usage = True
        elif arg == "--list-containers" and args and args[0].isdigit():
            container_days = int(args.pop(0))
        elif arg == "--picked" and args:
            picked = [p for p in args.pop(0).split(",") if p]
        else:
            sys.exit(USAGE)
    private_umask()  # cache files are private to the user
    home = Path.home()
    adopt_legacy_dirs(home)
    cache_root = cache_dir(home)
    if (agent_run_id is None) != (chat_id is None):
        sys.exit(USAGE)
    if (task_action is not None or continue_id is not None) and not profile_key:
        sys.exit(USAGE)
    if container_days is not None:
        try:
            result = dict(list_containers(cache_root, home, container_days, picked), ok=True, message="")
        except Exception as exc:
            result = {"ok": False, "message": f"{type(exc).__name__}: {exc}"}
    elif fetch_usage:
        try:
            result = fetch_usage_now(home, cache_root, config_dirs)
        except Exception as exc:
            result = {"ok": False, "message": f"{type(exc).__name__}: {exc}"}
    elif find is not None or find_in_replies is not None:
        try:
            if find is not None:
                result = find_chats(home, cache_root, config_dirs, find, find_limit)
            else:   # ("-": the words on stdin, not in the process list)
                words = sys.stdin.read().strip() if find_in_replies == "-" else find_in_replies
                result = find_replies(home, cache_root, config_dirs, words, find_limit)
            if remote:
                add_found_commands(result, home, config_dirs)
        except Exception as exc:
            result = {"ok": False, "message": f"{type(exc).__name__}: {exc}"}
    elif plan_text is not None:
        try:
            result = plan_markdown(home, config_dirs, plan_text, profile_key)
        except Exception as exc:
            result = {"ok": False, "message": f"{type(exc).__name__}: {exc}"}
    elif continue_id is not None:
        try:
            result = continue_chat(home, config_dirs, profile_key, continue_id, continue_folder, prompt,
                                   force=continue_force, ends_at=continue_ends_at, newest=continue_newest)
        except Exception as exc:
            result = {"ok": False, "message": f"{type(exc).__name__}: {exc}"}
    elif task_action is not None:
        try:
            result = run_task(home, config_dirs, task_action == "--start-task", task_folder, profile_key, prompt,
                              plan_slug, plan_profile, model=model, effort=effort, mode=mode)
        except Exception as exc:
            result = {"ok": False, "message": f"{type(exc).__name__}: {exc}"}
    elif agent_run_id is not None:
        try:
            ok, message, title, markdown = agent_run(home, config_dirs, chat_id, agent_run_id, profile_key)
        except Exception as exc:
            ok, message, title, markdown = False, f"{type(exc).__name__}: {exc}", None, None
        result = {"ok": ok, "message": message, "title": title, "markdown": markdown}
    elif end is not None or interrupt is not None:
        try:
            ok, message = (stop_chat_by_id(home, config_dirs, end, profile_key, busy) if end is not None
                           else interrupt_chat_by_id(home, config_dirs, interrupt, profile_key))
        except Exception as exc:
            ok, message = False, f"{type(exc).__name__}: {exc}"
        result = {"ok": ok, "message": message}
    elif vscode_account is not None:
        ok, message = set_vscode_server_config_dir(home, None if vscode_account == "-" else vscode_account,
                                                   vscode_server, config_dirs)
        result = {"ok": ok, "message": message}
    elif dismiss is not None or undismiss or hide_kind is not None or show_kind is not None:
        try:
            if dismiss is not None or hide_kind is not None:
                ok, message = hide_item(cache_root, "chats" if dismiss is not None else hide_kind,
                                        dismiss if dismiss is not None else hide_id)
            else:
                ok, message = show_hidden(cache_root, "chats" if undismiss else show_kind)
            result = {"ok": ok, "message": message}
        except OSError as exc:
            result = {"ok": False, "message": str(exc)}
    else:
        start_check()
        try:
            result = sound_check(cache_root, lambda: collect(
                home, cache_root, config_dirs, with_tokens=with_tokens, keep_done_hours=done_hours,
                recent=recent, plans=plans, memories=memories, changed_files=changed_files,
                usage_cap=usage_cap if not remote or local else 0,
                # (on an SSH host: the host's stars, from the computer that asks)
                starred={"chats": starred_chats, "plans": starred_plans} if remote and not local else None,
                usage_refresh=usage_refresh, kept=kept_here if remote and not local else None,
                history=history if remote and not local else None, remote=remote and not local))
            try:
                add_vscode(result, home, config_dirs, remote and not local, cache_root)
            except Exception as exc:
                result["errors"].append(f"VS Code: {exc}")
            # Whether chats can open in a terminal here: the widget greys
            # that out when there's no claude command (and when unsure, doesn't)
            claude = None
            try:
                claude = cached_find_claude(home, cache_root, time.time())
                # (and whether a hook given to one chat runs: Talpy Chat answers a background chat through it;
                # bundled: it's the one that comes with the Claude Code extension, bundled_claude)
                result["cli"] = {"installed": claude is not None, "hooks": not managed_hooks_only(),
                                 "bundled": claude is not None and bundled_version(claude) is not None}
            except Exception as exc:
                result["errors"].append(f"claude command: {exc}")
            result["homeId"] = home_id(home)
            if instance is not None:
                try:
                    result["notifier"] = elect_notifier(cache_root, instance, interval_ms, int(time.time() * 1000))
                    result["sharedSettings"] = shared_settings(cache_root)
                except (OSError, ValueError) as exc:
                    result["errors"].append(f"other widgets: {exc}")
            if not remote or local:  # (this computer's chats: an SSH host's keep going from here, not there)
                try:
                    if keep_going or result.get("notifier") is True:
                        look_after_kept(home, cache_root, config_dirs, result["groups"], int(time.time() * 1000),
                                        usage_cap, result.get("moved"),
                                        keeper=("plasma:" + instance) if instance is not None else keeper)
                except Exception as exc:
                    result["errors"].append(f"chats that keep going: {exc}")
                try:   # (listed whatever the look did: their rows say that they keep going)
                    result["keep"] = kept_chats(cache_root, result.get("moved"))
                except Exception as exc:
                    result["errors"].append(f"chats that keep going: {exc}")
                try:  # (a chat Claude moved: its colour and Notify me go with it in the file, as its star)
                    marks_moved(cache_root, result.get("moved") or {})
                except Exception as exc:
                    result["errors"].append(f"chats' colors and Notify Me: {exc}")
                try:  # (listed whatever the move did, each under the id it goes on under: a quiet chat stays quiet;
                    # an SSH host's chats' too, kept here as their stars)
                    result["marks"] = marked_chats(cache_root, result.get("moved"))
                except Exception as exc:
                    result["errors"].append(f"chats' colors and Notify Me: {exc}")
            if (not remote or local) and (keep_going or cleanup_check or result.get("notifier") is True):
                try:  # (this computer's chats and accounts for other programs: the jobs file, when they changed;
                    # a chat you put aside as its row shows it, by the marks listed above)
                    now_ms = int(time.time() * 1000)
                    publish_jobs(jobs_file_path(home, cache_root), cache_root, "",
                                 place_jobs(result["groups"], holds=held_chats(result.get("marks")), now_ms=now_ms),
                                 now_ms, place_accounts(result["groups"]))
                except Exception as exc:
                    result["errors"].append(f"jobs file: {exc}")
                try:  # (old chats: Talpy Den's daily cleanup, when it's the one that cleans, cleanup.py)
                    by = cleanup_due(cache_root, time.time())
                    if by:
                        start_cleanup(cache_root, config_dirs, by)
                except Exception as exc:
                    result["errors"].append(f"old chats: {exc}")
            if (remote or keep_going or cleanup_check or result.get("notifier") is True) and tidy_due(home, time.time()):
                in_background(lambda: tidy_pictures(home))  # (a process of its own: the check doesn't wait for it)
            if remote and not local and kept_here:  # (how each stands: the computer that asks keeps them going)
                try:
                    result["keptTurns"] = kept_turns(home, config_dirs, kept_here, result.get("moved") or {})
                except Exception as exc:
                    result["errors"].append(f"chats that keep going: {exc}")
            if remote and not local and (cleanup_note is not None or cleanup_by is not None):
                result["cleanupNoted"] = note_there(cache_root, cleanup_by) if cleanup_note is None else note_kept(cache_root, cleanup_note)
            if remote:
                result["host"] = os.uname().nodename
                result["home"] = str(home)
                # (none here: looked for once, by the check above)
                add_remote_commands(result, home, config_dirs, claude or ("claude" if "cli" in result else None))
            try:  # (a widget updated since the hooks went on: their copies too, and their commands)
                refresh_hooks(home)
                upgrade_hook_settings(home, config_dirs)
            except Exception as exc:
                result["errors"].append(f"hooks: {exc}")
        except Exception as exc:  # the widget must always get parseable output
            result = {"ok": False, "error": f"{type(exc).__name__}: {exc}", "generatedAt": int(time.time() * 1000)}
        finally:
            end_check()
    # ASCII only: a lone surrogate (half an emoji cut off in a title) can't be
    # written as UTF-8, and a host's locale may not be UTF-8 at all
    try:
        if result.get("ok") and "groups" in result:
            add_revs(result)
        text = to_json(result, indent=2 if pretty and not remote else None)
        if not pretty and result.get("ok") and "groups" in result:
            text = stamped(text)
    except (TypeError, ValueError) as exc:
        text = json.dumps({"ok": False, "error": f"{type(exc).__name__}: {exc}", "generatedAt": int(time.time() * 1000)})
    if remote:
        # Login scripts on the host may print things first: the JSON follows a marker
        sys.stdout.write("\n" + REMOTE_MARK + " ")
    sys.stdout.write(text + "\n")


if __name__ == "__main__":
    main()
