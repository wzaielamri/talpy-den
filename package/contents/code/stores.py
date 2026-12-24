#!/usr/bin/env python3
"""The chats the other coding agents keep on this computer, for Settings →
Chats → Old chats (cleanup.py: --stored, --others, --free, --delete-chats): how
many there are, the room they take, which are old, and which may go now.

Everything is read from the agents' own files and databases, in the folders
their variables and settings name. No agent is started for it and nothing is
left in an agent's folder. What can't be read is said, never taken for none.

  Codex           sessions/YYYY/MM/DD/ and archived_sessions/ of ~/.codex (CODEX_HOME): rollout-<time>-<id>.jsonl,
                  after a revert …-<id>_<second id>.jsonl beside it; a subagent's is a file of its own
  Gemini CLI      tmp/<project>/chats/ of ~/.gemini (GEMINI_CLI_HOME): session-<time>-<8 of the id>.jsonl, the
                  same chat in two folders where Gemini renamed the project's
  GitHub Copilot  session-state/<id>/events.jsonl of ~/.copilot (COPILOT_HOME)
  goose           sessions.db (GOOSE_PATH_ROOT, XDG_DATA_HOME)
  Kimi Code       sessions/<workspace>/<id>/state.json of ~/.kimi-code (KIMI_CODE_HOME)
  Mistral Vibe    logs/session/ of ~/.vibe (VIBE_HOME, session_logging.save_dir): unified/<id>/ or session_<time>_<id>/
  OpenCode        opencode.db (OPENCODE_DB, XDG_DATA_HOME); the chats on your model servers too
  pi              sessions/<folder>/<time>_<id>.jsonl of ~/.pi/agent (PI_CODING_AGENT_DIR, …_SESSION_DIR, sessionDir)
  Qwen Code       projects/<folder>/chats/<id>.jsonl of ~/.qwen (QWEN_RUNTIME_DIR, runtimeOutputDir, QWEN_HOME)

On an SSH host it's loaded from cleanup.py's script (HOST_MODULES), after talpy_den.py."""

import collections
import contextlib
import hashlib
import itertools
import json
import os
import re
import shutil
import sqlite3
import stat
import subprocess
import sys

sys.dont_write_bytecode = True
if os.path.isfile(globals().get("__file__") or ""):
    sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import talpy_den as td  # noqa: E402

# (in the order the page shows them: by name)
NAMES = collections.OrderedDict((
    ("codex-acp", "Codex"), ("gemini", "Gemini CLI"), ("github-copilot-cli", "GitHub Copilot"), ("goose", "goose"),
    ("kimi-code", "Kimi Code"), ("mistral-vibe", "Mistral Vibe"), ("opencode", "OpenCode"), ("pi-acp", "pi ACP"),
    ("qwen-code", "Qwen Code")))
DATABASES = ("goose", "opencode")  # (one file has every chat: deleting makes room in it, and it stays as large)
BY_FILE = ("gemini", "pi-acp")  # (their chats are plain files with no index: deleted here)
BY_COMMAND = ("codex-acp",)
NEVER = ("github-copilot-cli",)  # (only its own /session command deletes one whole)
UUID = r"[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}"
ROLLOUT = re.compile(r"rollout-\d{4}-\d\d-\d\dT\d\d-\d\d-\d\d-(%s)(?:_%s)?\.jsonl(?:\.zst)?$" % (UUID, UUID))
GEMINI_FILE = re.compile(r"session-.*\.jsonl?$")
GEMINI_OWN = re.compile(r"\d")  # (what's in the id a folder there is a chat's own by: memory, plans, checkpoints, … have none)
GEMINI_EMPTY = 1 << 16  # bytes: a larger file is a chat's, whatever is in it
PLAIN_ID = re.compile(r"[A-Za-z0-9_-]+")
CHAT_ID = re.compile(r"[A-Za-z0-9_][A-Za-z0-9_-]{0,79}")
HEAD = 1 << 20  # bytes: of a chat's first line, at most
EARLIEST = 1577836800  # s: 2020, before each of these agents. A time before it isn't one
CODEX_DELETES = (0, 140, 0)  # (the first version with codex delete)
CODEX_WAIT_S = 60

# id: as the agent names it. at: last used, or put there, s. size: bytes, 0 in a database. files: what it's told by, the
# ones whose dates count first. rest: what else goes with it. stays: why it's never deleted, "" if it may be ("?": closer
# says; "undated": when it was last used isn't understood, so it isn't old). date: last used, by its own date. archived: at
# the agent, as its store says (Kimi Code's and Mistral Vibe's: closer); such a chat never goes for being old.
Chat = collections.namedtuple("Chat", "id at size files rest stays date archived", defaults=(False,))


class Unread(Exception):
    """An agent's store can't be read (or not all of it): how many it has isn't known."""


class Store:
    """An agent's chats on this computer: root (its folder or file), chats, size (all of it). unread: why it can't be
    told. loose: files of chats that never began (Gemini CLI starts one with every start), no chats to count: they go
    once they're old. old: OpenCode 1.x's, which can't delete a chat for another program. times: a database's files'
    (mtime_ns), as they were before it was read. near, worktrees: closer's."""

    def __init__(self, agent, root):
        self.agent, self.name, self.root = agent, NAMES[agent], root
        self.chats, self.loose, self.size, self.unread, self.old = [], [], 0, "", False
        self.times, self.near, self.worktrees = {}, {}, set()


def chat_id_of(session):
    """Talpy Den's name for the agent's chat, as its stars and marks have it (ids.ts chatIdOf)."""
    if CHAT_ID.fullmatch(session):
        return session
    return "x" + hashlib.sha256(session.encode("utf-8", "surrogatepass")).hexdigest()[:40]


# ---------------------------------------------------------------- reading

def listed(folder):
    """A folder's entries, none when there's no such folder. Unread when it can't be listed."""
    try:
        with os.scandir(folder) as it:
            return list(it)
    except (FileNotFoundError, NotADirectoryError):
        return []
    except OSError as exc:
        raise Unread("%s: %s" % (folder, exc.strerror or exc))


def folders(folder):
    return [e for e in listed(folder) if e.is_dir(follow_symlinks=False)]


def inside(folder, name):
    """The entries of folder's own folder of that name: none through a link, which may lead out of the agent's."""
    path = os.path.join(folder, name)
    st = stat_of(path)
    return listed(path) if st and stat.S_ISDIR(st.st_mode) else []


def stat_of(path):
    try:
        return os.lstat(path)
    except OSError:
        return None


def mtime_ns(path):
    try:
        return str(os.stat(str(path)).st_mtime_ns)  # (a string: more digits than a number of the core's holds)
    except OSError:
        return ""


def mtime(path):
    st = stat_of(path)
    return st.st_mtime if st else 0


def later(st):
    """When a file (its stat) was last changed, or put where it is: one back from the Trash or a backup has its old date,
    and isn't old."""
    return max(st.st_mtime, st.st_ctime)


def size_of(path):
    """Bytes of a file, or of a folder and what's in it (links not followed), as cleanup.py counts Claude's."""
    st = stat_of(path)
    return 0 if st is None else tree_size(path) if stat.S_ISDIR(st.st_mode) else st.st_size


def tree_size(folder):
    total, stack = 0, [folder]
    while stack:
        try:
            with os.scandir(stack.pop()) as it:
                for e in it:
                    with contextlib.suppress(OSError):
                        if e.is_dir(follow_symlinks=False):
                            stack.append(e.path)
                        else:
                            total += e.stat(follow_symlinks=False).st_size
        except OSError:
            pass
    return total


def object_in(raw):
    """The JSON object of raw bytes ({}: none)."""
    try:
        found = json.loads(raw.decode("utf-8", "replace"))
    except (ValueError, RecursionError):
        return {}
    return found if isinstance(found, dict) else {}


def first_line(path):
    """The JSON object of a plain file's first line ({}: none)."""
    try:  # (O_NONBLOCK: a pipe isn't waited for)
        with open(os.open(path, os.O_RDONLY | os.O_NONBLOCK | os.O_CLOEXEC), "rb") as f:
            return object_in(f.readline(HEAD)) if stat.S_ISREG(os.fstat(f.fileno()).st_mode) else {}
    except OSError:
        return {}


def json_file(path):
    """A small JSON file's object ({}: none)."""
    return object_in(td.read_plain(path, HEAD, head=True) or b"")


def head_of(path, limit=4096):
    return (td.read_plain(path, limit, head=True) or b"").decode("utf-8", "replace")


# (a string or a comment that never ends goes on to the file's end: read once, not once more from each quote in it)
STRING = r'"(?:\\.|[^"\\])*(?:"|\\?\Z)'
STRING_OR_COMMENT = re.compile(r'(%s|/\*(?!.*?\*/).*)|//[^\n]*|/\*.*?\*/' % STRING, re.S)
LAST_COMMA = re.compile(r'(%s)|,(\s*[}\]])' % STRING, re.S)
VIBE_SAVES = re.compile(r"""save_dir\s*=\s*(?:"([^"\\]+)"|'([^']+)')""")
VERSION = re.compile(rb"(?<!\d)(\d{1,9})\.(\d{1,9})\.(\d{1,9})")


def settings_of(path):
    """A settings file's object, with comments or not ({}: none there). Unread when it isn't one: what it says of
    where the chats are isn't known then."""
    if not os.path.lexists(path):
        return {}
    raw = td.read_plain(path, td.SETTINGS_MAX)
    text = raw.decode("utf-8", "replace") if raw is not None else ""
    for plain in (True, False):
        if not plain:
            text = STRING_OR_COMMENT.sub(lambda m: m.group(1) or " ", text)
            text = LAST_COMMA.sub(lambda m: m.group(1) or m.group(2), text)
        try:
            data = json.loads(text) if raw is not None else None
        except (ValueError, RecursionError):
            continue
        if isinstance(data, dict):
            return data
    raise Unread("%s can't be read" % path)


def seconds(value):
    """A time an agent wrote (s or ms since the epoch, or ISO 8601), in s; 0 when it isn't understood as one."""
    at = (td.to_ms(value) or 0) / 1000
    return at if at >= EARLIEST else 0


def times(said, *keys):
    """(the latest of the times an agent wrote under these keys, "undated" when one of them isn't understood)."""
    found = [seconds(said[k]) for k in keys if said.get(k) is not None]
    return max(found or [0]), "" if all(found) else "undated"


def database(path, *questions):
    """The rows of the first of questions the database can answer, read only. One nobody writes is opened "immutable":
    SQLite would leave a -wal and a -shm in the agent's folder. Unread: it can't be asked."""
    try:
        live = os.path.getsize(path + "-wal") > 0
    except OSError:
        live = False
    name = path.replace("%", "%25").replace("?", "%3f").replace("#", "%23")
    why = "no table of chats"
    try:
        with contextlib.closing(sqlite3.connect("file:%s?%s" % (name, "mode=ro" if live else "immutable=1"), uri=True, timeout=2)) as db:
            for i, sql in enumerate(questions):
                try:
                    return i, db.execute(sql).fetchall()
                except sqlite3.Error as exc:
                    why = str(exc)
    except sqlite3.Error as exc:
        why = str(exc)
    raise Unread("%s: %s" % (path, why))


# ---------------------------------------------------------------- where each keeps them

def under(value, home):
    """A folder a variable or a setting names, "~" for the home folder. Unread when it isn't a whole path: it depends
    on the folder the agent is started in."""
    path = os.path.join(home, value[2:]) if value.startswith("~/") else home if value == "~" else value
    if not os.path.isabs(path):
        raise Unread("its folder is given as %s, which depends on where it's started" % value)
    return path


def config_dir(home, env, variable, folder):
    return under(env[variable], home) if env.get(variable) else os.path.join(home, folder)


def codex_dir(home, env):
    return config_dir(home, env, "CODEX_HOME", ".codex")


def gemini_dir(home, env):
    return os.path.join(config_dir(home, env, "GEMINI_CLI_HOME", ""), ".gemini")


def copilot_dir(home, env):
    return os.path.join(config_dir(home, env, "COPILOT_HOME", ".copilot"), "session-state")


def goose_dir(home, env):
    if env.get("GOOSE_PATH_ROOT"):
        return os.path.join(under(env["GOOSE_PATH_ROOT"], home), "data", "sessions")
    return os.path.join(data_dir(home, env), "goose", "sessions")


def data_dir(home, env):
    data = env.get("XDG_DATA_HOME") or ""
    return data if os.path.isabs(data) else os.path.join(home, ".local", "share")


def kimi_dir(home, env):
    return config_dir(home, env, "KIMI_CODE_HOME", ".kimi-code")


def vibe_dir(home, env):
    base = config_dir(home, env, "VIBE_HOME", ".vibe")
    table = ""
    for line in map(str.strip, head_of(os.path.join(base, "config.toml"), HEAD).split("\n")):
        own = VIBE_SAVES.match(line) if table == "[session_logging]" else None
        if own:
            return under(own.group(1) or own.group(2), home)
        table = line if line.startswith("[") else table
    return os.path.join(base, "logs", "session")


def opencode_file(home, env):
    data = os.path.join(data_dir(home, env), "opencode")
    if env.get("OPENCODE_DB"):
        return os.path.join(data, env["OPENCODE_DB"])
    path = os.path.join(data, "opencode.db")
    if not os.path.isfile(path):  # (a build of another channel has one of its own)
        others = [e.path for e in listed(data) if re.match(r"opencode-[\w.-]+\.db$", e.name)]
        path = max(others, key=mtime) if others else path
    return path


def pi_dir(home, env):
    base = config_dir(home, env, "PI_CODING_AGENT_DIR", os.path.join(".pi", "agent"))
    own = env.get("PI_CODING_AGENT_SESSION_DIR") or settings_of(os.path.join(base, "settings.json")).get("sessionDir")
    return under(own, home) if isinstance(own, str) and own else os.path.join(base, "sessions")


def qwen_dir(home, env):
    base = config_dir(home, env, "QWEN_HOME", ".qwen")
    own = env.get("QWEN_RUNTIME_DIR")
    if not own:
        advanced = settings_of(os.path.join(base, "settings.json")).get("advanced")
        own = advanced.get("runtimeOutputDir") if isinstance(advanced, dict) else None
    return under(own, home) if isinstance(own, str) and own else base


WHERE = {"codex-acp": codex_dir, "gemini": gemini_dir, "github-copilot-cli": copilot_dir, "goose": goose_dir,
         "kimi-code": kimi_dir, "mistral-vibe": vibe_dir, "opencode": opencode_file, "pi-acp": pi_dir, "qwen-code": qwen_dir}


# ---------------------------------------------------------------- each agent's chats

def codex(store, home, env):
    files, archived = collections.defaultdict(list), set()
    for top in ("sessions", "archived_sessions"):
        for e in deep(os.path.join(store.root, top), 3):
            m = ROLLOUT.match(e.name)
            if m:
                files[m.group(1)].append((e.path, e.stat(follow_symlinks=False)))
                if top == "archived_sessions":
                    archived.add(m.group(1))
    subagents, used = codex_rows(store.root, home, env) if files else (set(), {})
    for chat, found in files.items():
        size = sum(st.st_size for _p, st in found)
        store.size += size
        if chat not in subagents:  # (a subagent's goes with the chat that started it)
            at, date = (max(times + [used.get(chat, 0)]) for times in ([later(st) for _p, st in found], [st.st_mtime for _p, st in found]))
            # (one its database doesn't have is looked at closely: codex_near)
            store.chats.append(Chat(chat, at, size, [p for p, _st in found], [], "?" if chat not in used else "" if used[chat] else "undated", date,
                                    chat in archived))


def deep(folder, depth):
    """Each file in a folder and in the ones up to depth levels below it."""
    for e in listed(folder):
        if e.is_dir(follow_symlinks=False):
            if depth:
                yield from deep(e.path, depth - 1)
        elif e.is_file(follow_symlinks=False):
            yield e


def codex_rows(root, home, env):
    """(the ids of the chats its subagents had, when it says each was last used), of its database."""
    base = under(env["CODEX_SQLITE_HOME"], home) if env.get("CODEX_SQLITE_HOME") else root
    found = [(int(m.group(1)), e.path) for e in listed(base) for m in [re.match(r"state_(\d+)\.sqlite$", e.name)] if m]
    if not found:
        return set(), {}
    try:
        rows = database(max(found)[1], "select id, updated_at, source, agent_path from threads",
                        "select id, updated_at, source, null from threads")[1]
    except Unread:
        return set(), {}  # (each file's first line says it too: codex_first)
    return ({r[0] for r in rows if r[3] is not None or "subagent" in str(r[2])}, {r[0]: seconds(r[1]) for r in rows})


def gemini(store, home, env):
    """The same chat may be in two folders (a project's old name and its new one): it's one, with both files."""
    found = {}
    for project in folders(os.path.join(store.root, "tmp")):
        chats = inside(project.path, "chats")
        if not chats:
            continue
        beside = {place: {e.name for e in inside(project.path, place)} for place in ("", "logs", "tool-outputs")}
        beside["chats"] = {e.name for e in chats if e.is_dir(follow_symlinks=False)}
        for e in chats:
            if not GEMINI_FILE.match(e.name) or not e.is_file(follow_symlinks=False):
                continue
            st = e.stat(follow_symlinks=False)
            chat, kind, began = gemini_file(e.path, st.st_size)
            if kind == "subagent":
                continue
            one = found.setdefault(chat or e.path, {"files": [], "rest": [], "size": 0, "at": 0, "date": 0, "began": False})
            one["files"].append(e.path)
            one["size"] += st.st_size
            one["at"], one["date"] = max(one["at"], later(st)), max(one["date"], st.st_mtime)
            one["began"] |= began
            one["rest"] += gemini_rest(project.path, chat, beside) if chat else []
    for chat, one in found.items():
        size = one["size"] + sum(size_of(p) for p in one["rest"])
        store.size += size
        (store.chats if one["began"] else store.loose).append(
            Chat(chat, one["at"], size, one["files"], one["rest"], "unread" if chat in one["files"] else "", one["date"]))


def gemini_file(path, size):
    """(its chat's id, its kind, whether it has a message of yours or an answer: not one only started, which Gemini's own
    list leaves out). An older file is a single object, not one a line."""
    try:
        with open(path, "rb") as f:
            raw = f.read(size if size < GEMINI_EMPTY else 8192)
    except OSError:
        return None, None, True
    if path.endswith("l"):
        line, more, rest = raw.partition(b"\n")
        head = object_in(line) if more else first_line(path)
        chat, kind = head.get("sessionId"), head.get("kind")
        began = size >= GEMINI_EMPTY or not head or any(is_said(line) for line in rest.splitlines())
    else:
        head, began = raw.decode("utf-8", "replace"), True
        chat, kind = (m.group(1) if m else None for m in (re.search(r'"%s"\s*:\s*"([^"\\]*)"' % k, head) for k in ("sessionId", "kind")))
    return (chat if isinstance(chat, str) and PLAIN_ID.fullmatch(chat) else None), kind, began


def is_said(line):
    """Whether a line of a chat's file is more than what Gemini writes as it starts: its notes, and where it is."""
    if line.startswith(b'{"$set"') or not line.strip():
        return b'"messages"' in line  # (all of them anew)
    said = object_in(line)
    return said.get("type") != "user" or "<session_context>" not in json.dumps(said.get("content"))[:80]


def gemini_rest(project, chat, beside):
    """What else a project's folder has of a chat, and of its subagents' (as Gemini deletes one). beside: the names in its
    folders."""
    out, ones = [], [chat]
    if chat in beside["chats"]:
        own = os.path.join(project, "chats", chat)
        out.append(own)
        ones += [n for n, kind in (os.path.splitext(e.name) for e in listed(own)) if kind in (".json", ".jsonl") and PLAIN_ID.fullmatch(n)]
    for one in ones:
        if "session-%s.jsonl" % one in beside["logs"]:
            out.append(os.path.join(project, "logs", "session-%s.jsonl" % one))
        if "session-" + one in beside["tool-outputs"]:
            out.append(os.path.join(project, "tool-outputs", "session-" + one))
        if one in beside[""] and GEMINI_OWN.search(one):
            out.append(os.path.join(project, one))
    return out


def copilot(store, home, env):
    for d in folders(store.root):
        log = stat_of(os.path.join(d.path, "events.jsonl"))
        if log is None:
            continue
        size = tree_size(d.path)
        store.size += size
        store.chats.append(Chat(d.name, later(log), size, [d.path], [], "", log.st_mtime))


def goose(store, home, env):
    path = os.path.join(store.root, "sessions.db")
    measured(store, path)
    ask = "select s.id, max(m.created_timestamp), %s from sessions s join messages m on m.session_id = s.id " \
          "where s.session_type in ('user', 'scheduled', 'acp') group by s.id"
    # (a goose without the column can't delete chats when asked either: its chats are counted, and taken for archived)
    rows = database(path, ask % "s.archived_at is not null", ask % "1")[1]
    store.chats = [in_database(r[0], r[1], archived=r[2]) for r in rows]


def measured(store, path):
    """A database's size, and when it was last written: before it's read."""
    both = (path, path + "-wal")
    store.size, store.times = sum(size_of(p) for p in both), {p: mtime_ns(p) for p in both}


def in_database(chat, value, stays="", archived=False):
    at = seconds(value)
    return Chat(str(chat), at, 0, [], [], stays if at else "undated", at, bool(archived))


def kimi(store, home, env):
    for workspace in folders(os.path.join(store.root, "sessions")):
        for d in folders(workspace.path) if not workspace.name.startswith(".") else ():
            state = os.path.join(d.path, "state.json")
            st = stat_of(state)
            if st is None:
                continue
            size = tree_size(d.path)
            store.size += size
            store.chats.append(Chat(d.name, later(st), size, [state], [d.path], "", st.st_mtime))


def vibe(store, home, env):
    for d in folders(store.root) + folders(os.path.join(store.root, "unified")):
        meta = os.path.join(d.path, "meta.json")
        if not d.name.startswith("session_") and os.path.dirname(d.path) == store.root:
            continue  # (its plugins, its locks)
        st, size = stat_of(meta), tree_size(d.path)
        if st is not None:
            store.chats.append(Chat(d.name, later(st), size, [meta], [d.path], "", st.st_mtime))
        if st is not None or d.name.startswith("child-"):  # (a subagent's, of a chat beside it)
            store.size += size


def opencode(store, home, env):
    measured(store, store.root)
    if not os.path.isfile(store.root):
        return
    columns = "select id, max(time_updated, coalesce(time_viewed, 0), coalesce(time_busy, 0), coalesce(time_idle, 0)), " \
              "coalesce(time_busy, 0) > coalesce(time_idle, 0), parent_id, time_archived is not null from session_v2"
    which, rows = database(store.root, columns, "select id, time_updated, 0, parent_id, time_archived is not null from session_v2",
                           "select id, time_updated, 0, parent_id, 0 from session")
    store.old = which == 2
    parents, found = {r[0]: r[3] for r in rows}, {r[0]: [r[1]] for r in rows if r[3] is None}
    work, archived = set(), {r[0] for r in rows if r[4]}
    for chat, at, busy, _parent, _archived in rows:  # (a subagent's use is the use of the chat that started it, which it goes with)
        for _level in range(len(rows)):
            if parents.get(chat) is None:
                break
            chat = parents[chat]
        if chat in found:
            found[chat].append(at)
            work |= {chat} if busy else set()
    store.chats = [in_database(chat, 0 if any(not seconds(at) for at in used) else max(used, key=seconds), "work" if chat in work else "",
                               chat in archived) for chat, used in found.items()]


def pi(store, home, env):
    for e in deep(store.root, 1):
        head = first_line(e.path) if e.name.endswith(".jsonl") else {}
        if head.get("type") == "session" and isinstance(head.get("id"), str):
            st = e.stat(follow_symlinks=False)
            store.size += st.st_size
            store.chats.append(Chat(head["id"], later(st), st.st_size, [e.path], [], "", st.st_mtime))


def qwen(store, home, env):
    kept = os.path.join(config_dir(home, env, "QWEN_HOME", ".qwen"), "file-history")
    undo = {e.name for e in listed(kept)}
    for project in folders(os.path.join(store.root, "projects")):
        subagents = {e.name for e in listed(os.path.join(project.path, "subagents"))}
        for place, archived in ((os.path.join(project.path, "chats"), False), (os.path.join(project.path, "chats", "archive"), True)):
            beside = collections.defaultdict(list)
            for e in listed(place):
                beside[e.name.partition(".")[0]].append(e)
            for chat, found in beside.items():
                log = next((e for e in found if e.name == chat + ".jsonl"), None)
                if log is None or not re.fullmatch(UUID, chat):
                    continue
                rest = [os.path.join(where, chat) for where, there in ((kept, undo), (os.path.join(project.path, "subagents"), subagents))
                        if chat in there]
                size = sum(e.stat(follow_symlinks=False).st_size for e in found) + sum(size_of(p) for p in rest)
                store.size += size
                st = log.stat(follow_symlinks=False)
                store.chats.append(Chat(chat, later(st), size, [log.path], [e.path for e in found if e is not log] + rest, "", st.st_mtime, archived))


READ = {"codex-acp": codex, "gemini": gemini, "github-copilot-cli": copilot, "goose": goose, "kimi-code": kimi,
        "mistral-vibe": vibe, "opencode": opencode, "pi-acp": pi, "qwen-code": qwen}


def store_of(agent, home, env=None):
    """An agent's chats here; None when it keeps none on this computer."""
    home, env = str(home), os.environ if env is None else env
    try:
        store = Store(agent, WHERE[agent](home, env))
    except Unread as exc:
        store = Store(agent, "")
        store.unread = str(exc)
        return store
    if not os.path.exists(store.root if agent != "goose" else os.path.join(store.root, "sessions.db")):
        return None
    try:
        READ[agent](store, home, env)
        store.chats = one_each(store)
    except Unread as exc:
        store.chats, store.unread = [], str(exc)
    except OSError as exc:
        store.chats, store.unread = [], "%s: %s" % (store.root, exc.strerror or exc)
    return store if store.chats or store.unread or store.size else None


def one_each(store):
    """The chats, those with one id as one: a chat in a project's folder and in another's, or beside its archived copy, is
    as new as the newest of them, archived if one of them is, and gone once none of them is left. Its files: the newest's
    first."""
    by = collections.OrderedDict()
    for chat in store.chats:
        by.setdefault(chat.id.rpartition("_")[2][:8] if store.agent == "mistral-vibe" else chat.id, []).append(chat)
    if store.agent == "mistral-vibe":  # (an older one's folder has only a part of its id: read where two share it)
        alike, by = by, collections.OrderedDict()
        for chat in (c for found in alike.values() for c in found):
            one = len(alike[chat.id.rpartition("_")[2][:8]]) == 1
            by.setdefault(chat.id if one else session_of(store, chat), []).append(chat)
    out = []
    for found in by.values():
        found.sort(key=lambda c: -c.at)
        out.append(found[0] if len(found) == 1 else found[0]._replace(
            size=sum(c.size for c in found), files=[p for c in found for p in c.files], rest=[p for c in found for p in c.rest],
            stays=next((c.stays for c in found if c.stays), ""), date=max(c.date for c in found), archived=any(c.archived for c in found)))
    return out


def stores(home, env=None):
    return [s for s in (store_of(agent, home, env) for agent in NAMES) if s]


# ---------------------------------------------------------------- which are old, and stay

def closer(store, chat):
    """The chat, looked at closely as it's old by its file's date: the agent's own word on when it was last used, what
    keeps it, and whether it's archived (read once for each: Store.near)."""
    if store.agent not in LOOK:
        return chat
    if chat.id not in store.near:
        store.near[chat.id] = LOOK[store.agent](store, chat)
    at, stays, archived = store.near[chat.id]
    return chat._replace(at=max(at, chat.at), stays=stays, date=max(at, chat.date), archived=archived)


def codex_near(store, chat):
    if chat.stays == "undated":
        return 0, chat.stays, chat.archived
    # (its database may not have it, or couldn't be read: its first line says too whether it's a subagent's)
    said = codex_first(chat) if chat.stays else {}
    return 0, "unread" if "subagent" in json.dumps([said.get("source"), said.get("thread_source")]) else "", chat.archived


def codex_first(chat):
    plain = [p for p in chat.files if p.endswith(".jsonl")]
    said = first_line(plain[0]).get("payload") if plain else None
    return said if isinstance(said, dict) else {}


def kimi_near(store, chat):
    found = []
    for path, folder in zip(chat.files, chat.rest):
        state = json_file(path)
        if not state:
            return 0, "unread", False
        at, stays = times(state, "updatedAt")
        found.append((at, stays or ("schedule" if any(files for _d, _n, files in os.walk(os.path.join(folder, "cron"))) else ""),
                      bool(state.get("archived"))))
    return together(found)


def together(found):
    """What's said of a chat's copies, (last used, what keeps it, whether it's archived) each, as of one chat."""
    return max(at for at, _stays, _archived in found), next((stays for _at, stays, _archived in found if stays), ""), any(a for _at, _stays, a in found)


def vibe_near(store, chat):
    found = []
    for path in chat.files:
        meta = json_file(path)
        if not isinstance(meta.get("session_id"), str):
            return 0, "unread", False
        if meta.get("created_worktree"):
            store.worktrees.add(chat.id)  # (Mistral Vibe made one for it, and may remove it with the chat)
        at, stays = times(meta, "bumped_at", "end_time", "seen_at")
        found.append((at, stays or ("pinned" if meta.get("pinned_at") else "schedule" if meta.get("loops") else ""), meta.get("archived_at") is not None))
    return together(found)


def undated(store):
    """How many chats stay as when they were last used isn't understood (of the old ones where that takes a closer look)."""
    return len({c.id for c in store.chats if c.stays == "undated"} | {i for i, (_at, stays, _a) in store.near.items() if stays == "undated"})


LOOK = {"codex-acp": codex_near, "kimi-code": kimi_near, "mistral-vibe": vibe_near}


def session_of(store, chat):
    """The id the agent goes by: what its folder is named, but an older Mistral Vibe's, which has a part of it."""
    if store.agent == "mistral-vibe" and chat.id.startswith("session_"):
        own = json_file(chat.files[0]).get("session_id")
        return own if isinstance(own, str) else chat.id
    return chat.id


def folder_of(store, chat):
    """The folder a chat was started in, "" when it isn't said (or needn't be known)."""
    said = None
    if store.agent == "codex-acp":
        said = codex_first(chat).get("cwd")
    elif store.agent == "gemini":  # (chats/ is in its project's folder, which has its path)
        roots = [head_of(os.path.join(os.path.dirname(os.path.dirname(p)), ".project_root")).strip() for p in chat.files]
        said = next((r for r in roots if r), None)
    elif store.agent in ("pi-acp", "qwen-code"):
        said = first_line(chat.files[0]).get("cwd")
    elif store.agent == "kimi-code":
        said = json_file(chat.files[0]).get("cwd")
    elif store.agent == "mistral-vibe":
        place = json_file(chat.files[0]).get("environment")
        said = place.get("working_directory") if isinstance(place, dict) else None
    return said if isinstance(said, str) else ""


# ---------------------------------------------------------------- what runs now
# Codex, Kimi Code and Mistral Vibe hold a lock on a chat that's open and refuse to delete it. Gemini CLI, goose,
# OpenCode, pi and Qwen Code don't: while one of them runs that Talpy Den didn't start, the chats it may have open stay.

PROC = "/proc"
ALL_PIDS = "pid:[4026531836]"  # (Linux's own name for the namespace that has every process)
NODE_NAMES = ("node", "nodejs", "bun", "deno")
NODE_VALUES = ("-r", "--require", "--import", "--loader", "--experimental-loader", "-C", "--conditions")  # (a word follows)
SHELL_NAMES = ("sh", "bash", "dash", "zsh")
PROGRAMS = {  # the names of its program, and what's in the path of the script Node runs
    "gemini": (("gemini",), ("/@google/gemini-cli", "/gemini-cli/", "a2a-server")),
    "goose": (("goose", "goosed"), ()),
    "kimi-code": (("kimi", "kimi-code"), ("/@moonshot-ai/kimi-code/",)),  # (its session/delete takes one that's open elsewhere too)
    "opencode": (("opencode", ".opencode"), ("/opencode-ai/",)),
    "pi-acp": (("pi", "pi-rpc"), ("/pi-coding-agent/",)),
    "qwen-code": (("qwen",), ("/@qwen-code/",)),
}
AGENT_TOKEN = re.compile(r"[0-9a-f]{32}")  # (remote.py: the record of an agent Talpy Den runs on this host)
ACP_WORDS = ("--acp", "--experimental-acp")

Process = collections.namedtuple("Process", "pid parent group words exe folder")


def proc_file(folder, name):
    try:
        with open(os.path.join(folder, name), "rb") as f:
            return f.read().decode("utf-8", "surrogateescape")
    except OSError:
        return ""


def processes():
    """Yours that run now, or None where it can't be told. folder: its own in /proc, "" where there's none (macOS)."""
    out, uid = [], os.getuid()
    if os.path.exists(os.path.join(PROC, "self")):
        try:
            names = [n for n in os.listdir(PROC) if n.isdigit()]
        except OSError:
            return None
        for name in names:
            d = os.path.join(PROC, name)
            line = proc_file(d, "stat")
            fields = line[line.rfind(")") + 2:].split() if line else []
            st = stat_of(d)
            if len(fields) < 3 or fields[0] in "ZX" or st is None or st.st_uid != uid:
                continue
            try:
                exe = os.readlink(os.path.join(d, "exe"))
            except OSError:
                exe = ""
            words = [w for w in proc_file(d, "cmdline").split("\0") if w]
            out.append(Process(int(name), int(fields[1]), int(fields[2]), words, re.sub(r" \(deleted\)$", "", exe), d))
        return out
    try:
        r = subprocess.run(["ps", "-A", "-o", "pid=,ppid=,pgid=,uid=,args="], stdin=subprocess.DEVNULL, stdout=subprocess.PIPE,
                           stderr=subprocess.DEVNULL, universal_newlines=True, errors="replace", timeout=10)
    except (OSError, subprocess.SubprocessError):
        return None
    for line in r.stdout.splitlines():
        parts = line.split(None, 4)
        if len(parts) == 5 and all(p.isdigit() for p in parts[:4]) and int(parts[3]) == uid:
            out.append(Process(int(parts[0]), int(parts[1]), int(parts[2]), parts[4].split(), "", ""))
    return out if r.returncode == 0 else None


def is_agent(agent, p):
    """Is this process the agent: its program, or the script Node (or a shell) runs?"""
    names, paths = PROGRAMS[agent]

    def named(path):
        return os.path.basename(path) in names or any(x in path for x in paths)

    if p.exe and named(p.exe):
        return True
    words = p.words
    if words and os.path.basename(words[0]) == "env":  # (a script's first line, "/usr/bin/env node", till it starts it)
        words = list(itertools.dropwhile(lambda w: w.startswith("-") or "=" in w, words[1:]))
    if not words:
        return False
    if named(words[0]):
        return True
    program = os.path.basename(words[0]).lstrip("-")
    if program not in NODE_NAMES + SHELL_NAMES:
        return False
    words = iter(words[1:])
    for word in words:
        if not word.startswith("-"):
            return named(word)
        if program in SHELL_NAMES and not word.startswith("--") and "c" in word:
            return False  # (a command line, not a script)
        if program in NODE_NAMES and word in ("-e", "--eval", "-p", "--print"):
            return False
        if program in NODE_NAMES and word in NODE_VALUES:
            next(words, None)
    return False


def own_pids(names, home):
    """The process ids of names (AcpProcess.name): a number here; on a host the token of an agent Talpy Den runs there
    (remote.py's record of it: "WPID WSTART APID ASTART")."""
    out = {int(n) for n in names if n.isdigit() and int(n) > 1}
    places = [os.path.join(d, "talpy-den", "agents") for d in (os.environ.get("XDG_RUNTIME_DIR"), os.path.join(str(home), ".local", "state")) if d]
    for name in names:
        for place in places if AGENT_TOKEN.fullmatch(name) else ():
            fields = proc_file(place, name).split()
            if len(fields) >= 3 and fields[2].isdigit() and int(fields[2]) > 1:
                out.add(int(fields[2]))
    return out


def shares(agent, p, root):
    """Does the process keep its chats in root? Yes too where it can't be told."""
    env = dict(e.split("=", 1) for e in proc_file(p.folder, "environ").split("\0") if "=" in e) if p.folder else {}
    if not env.get("HOME"):
        return True
    try:
        own = WHERE[agent](env["HOME"], env)
        base = os.path.join(p.folder, "root")
        os.stat(base + "/")
        # (as it sees it: one in a container has files of its own)
        return os.path.samefile(base + own, root)
    except (FileNotFoundError, NotADirectoryError):
        return False
    except (OSError, Unread):
        return True


def sees_all(root):
    """False in a container that sees only its own processes, with the folder from outside it (a home folder it shares, a
    volume): an agent out there may have a chat of it open."""
    try:
        if os.readlink(os.path.join(PROC, "self", "ns", "pid")) == ALL_PIDS:
            return True
        return os.stat(root).st_dev == os.stat("/").st_dev
    except OSError:
        return True


class Open:
    """What the agent has open here, besides what Talpy Den started (own: its processes' names). why: every chat stays,
    "running" (the agent runs, and doesn't say which chat is open) or "unsure" (it can't be told whether it does), else
    "". places: the folders whose chats stay. chats: the ids that do."""

    def __init__(self, store, home, own=()):
        self.why, self.places, self.chats = "", set(), set()
        agent = store.agent
        if agent not in PROGRAMS:
            return
        found = processes()
        if found is None or not sees_all(store.root):
            self.why = "unsure"
            return
        given = own_pids(own, home)
        mine, more = set(given), True
        while more:
            more = {p.pid for p in found if p.pid not in mine and (p.parent in mine or p.group in given)}
            mine |= more
        others = [p for p in found if p.pid not in mine and p.pid != os.getpid() and is_agent(agent, p) and shares(agent, p, store.root)]
        if agent == "qwen-code":
            self.registered(store, home, others)
            return
        for p in others:
            if agent == "opencode" and "serve" in p.words and "--service" in p.words:
                continue  # (its background server: each window on it is a process too, and the database says what's at work)
            try:
                if agent != "gemini" or not p.folder or any(w in ACP_WORDS or "a2a-server" in w for w in p.words):
                    raise OSError
                self.places.add(os.path.realpath(os.readlink(os.path.join(p.folder, "cwd"))))  # (it opens only its folder's)
            except OSError:
                self.why = "running"

    def registered(self, store, home, others):
        """Qwen Code notes the chat each terminal has open in sessions/<pid>….json, but not one another program runs it for."""
        base = config_dir(str(home), os.environ, "QWEN_HOME", ".qwen")
        noted = set()
        for e in listed(os.path.join(base, "sessions")):
            data = td.read_json(td.Path(e.path)) if e.name.endswith(".json") else None
            if isinstance(data, dict) and isinstance(data.get("sessionId"), str) and td.pid_alive(data.get("pid")):
                self.chats.add(data["sessionId"])
                noted.add(data["pid"])
        groups = {p.group for p in others if p.pid in noted}
        if any(p.group not in groups for p in others):
            self.why = "running"

    def has(self, store, chat):
        """Why the chat stays now, "" when it isn't open."""
        if self.why:
            return self.why
        if chat.id in self.chats:
            return "open"
        if self.places:
            place = folder_of(store, chat)
            if not place or os.path.realpath(place) in self.places:
                return "open"
        return ""


# ---------------------------------------------------------------- deleting (cleanup.py's Guard alone does)

def still(chat):
    return any(os.path.lexists(p) for p in chat.files)


def codex_command(home):
    """The codex command here: yours, else the one codex-acp brings; None: there's none."""
    places = os.environ.get("PATH", "").split(os.pathsep) + td.claude_places(td.Path(str(home)))
    path = os.pathsep.join(p for p in places if os.path.isabs(p))
    found = shutil.which("codex", path=path)
    adapter = None if found else shutil.which("codex-acp", path=path)
    folder = os.path.dirname(os.path.realpath(adapter)) if adapter else "/"
    while not found and folder != "/":
        script = os.path.join(folder, "node_modules", "@openai", "codex", "bin", "codex.js")
        found = script if os.access(script, os.X_OK) else None
        folder = os.path.dirname(folder)
    # (Codex's own script asks for node by its name: the one beside it first)
    beside = [os.path.dirname(x) for x in (found, adapter) if x]
    return (found, dict(os.environ, PATH=os.pathsep.join(beside + [path]))) if found else None


def codex_problem(command):
    """Why Codex can't delete chats here, "" when it can."""
    if not command:
        return "missing"
    try:
        r = subprocess.run([command[0], "--version"], env=command[1], stdin=subprocess.DEVNULL, stdout=subprocess.PIPE,
                           stderr=subprocess.DEVNULL, timeout=CODEX_WAIT_S)
    except (OSError, subprocess.SubprocessError):
        return "missing"
    m = VERSION.search(r.stdout)
    return "" if m and tuple(int(x) for x in m.groups()) >= CODEX_DELETES else "older"


def by_command(command, chat):
    """codex delete: "", or why it couldn't be asked. It refuses a chat that's open, or that a fork still needs, and
    doesn't say which."""
    try:
        subprocess.run([command[0], "delete", "--force", chat.id], env=command[1], stdin=subprocess.DEVNULL,
                       stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=CODEX_WAIT_S)
    except (OSError, subprocess.SubprocessError) as exc:
        return str(exc)
    return ""
