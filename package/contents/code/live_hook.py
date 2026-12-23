#!/usr/bin/env python3
"""Claude Code's live hook for the Talpy Den widget: each step of each
chat as it happens, so the widget shows what a chat does the moment it does
it, not at its next check.

Claude runs it on its events without waiting for it (async): a prompt, a
tool call starting and ending, a permission it asks for, a subagent starting
and ending, the end of a turn, a session starting and ending. It folds the
event into the chat's live file, ~/.cache/talpy-den/live/<session id>.json:
what the chat does now, its last steps (with the lines an edit added and
removed), its running subagents and the first line of what it said last.
The widget watches that folder (live.py; the VS Code extension: fs.watch).

It is copied to ~/.local/share/talpy-den/live-hook.py and named in each
Claude profile's settings.json by pane.py --live on (the widget's setting
"Live mode"); --live off takes it out again. Standard library only, and
Python 3.7 (SSH hosts).
"""
import fcntl
import json
import os
import re
import stat
import sys
import time

VERSION = 1  # (of the live files it writes)
# This file's version: a status check brings an older copy of it in
# ~/.local/share/talpy-den up to date (talpy_den.refresh_hooks)
# (4: the chat's line in words, a step's intent; 5: in words while it asks too; 6: no link followed; 7: its locks in the
# state folder, a live file read as a plain file only)
HOOK_REVISION = 7
STEPS = 8  # the last steps a live file keeps
AGENTS = 20
TEXT = 70  # characters of a step's words
SAID = 200  # of what Claude said last
KEEP_S = 3 * 86400  # live files of chats not heard from for this long go
SESSION_ID = re.compile(r"^[A-Za-z0-9_-]{1,80}$")
VIEW_MAX = 1 << 20  # bytes of a live file (one is a few KB)
LOCKS = 16  # lock files, a chat's by its id: more than one chat may take turns on one, and none is left behind
LIVE_NAME = re.compile(r"^[A-Za-z0-9_-]{1,80}\.(json|lock|json\.[0-9a-f]+\.tmp)$")
# tools that ask you something (their permission request is the question)
ASKS = {"AskUserQuestion": "question", "ExitPlanMode": "plan"}
# Shells that may stand between Claude and the hook: Claude runs a hook's
# command with sh -c, and dash (Debian's and Ubuntu's sh) stays as the
# command's parent unless the command starts with exec (older entries in
# settings.json don't)
SHELLS = frozenset(("sh", "dash", "bash", "zsh", "ksh", "ksh93", "mksh", "lksh", "pdksh", "ash", "busybox", "yash",
                    "posh"))


def parent_of(pid):
    """(parent pid, command name) of a process, from Linux's /proc, or None."""
    try:
        with open("/proc/%d/stat" % pid, "rb") as f:
            stat = f.read().decode("utf-8", "replace")
        end = stat.rindex(")")  # (the name may have spaces and parentheses)
        return int(stat[end + 2:].split()[1]), stat[stat.index("(") + 1:end]
    except (OSError, ValueError, IndexError):
        return None


def claude_pid():
    """The Claude process the hook runs for: its parent, or, when that's the
    shell Claude ran the command with, the shell's parent. Without /proc
    (not Linux), its parent."""
    pid = os.getppid()
    for _ in range(4):
        found = parent_of(pid)
        if found is None or found[1] not in SHELLS or found[0] <= 1:
            break
        pid = found[0]
    return pid


def folder():
    base = os.environ.get("XDG_CACHE_HOME") or os.path.join(os.path.expanduser("~"), ".cache")
    return os.path.join(base, "talpy-den", "live")


def lock_file(sid):
    """The lock a chat's events take turns on, in Talpy Den's state folder
    (as talpy_den.state_dir has it): one in the cache could be held by any
    program that may write ~/.cache, a container given it, and each event's
    hook would wait for it for good."""
    base = os.environ.get("XDG_STATE_HOME")
    if not base:
        cache = os.path.normpath(os.environ.get("XDG_CACHE_HOME") or os.path.join(os.path.expanduser("~"), ".cache"))
        base = (os.path.join(os.path.dirname(cache), ".local", "state") if os.path.basename(cache) == ".cache"
                else os.path.join(cache, "state"))
    root = os.path.join(base, "talpy-den")
    os.makedirs(root, mode=0o700, exist_ok=True)
    return os.path.join(root, "live-%x.lock" % (sum(sid.encode()) % LOCKS))


def read_view(path):
    """The live file at path, or None: a plain file of a live file's size
    alone, never one that's waited for (a pipe put there) or a link's."""
    try:
        fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK)
        try:
            st = os.fstat(fd)
            if not stat.S_ISREG(st.st_mode) or st.st_size > VIEW_MAX:
                return None
            view = json.loads(os.read(fd, VIEW_MAX).decode("utf-8"))
        finally:
            os.close(fd)
    except (OSError, ValueError, RecursionError):
        return None
    return view if isinstance(view, dict) and view.get("v") == VERSION else None


def short(value, limit=TEXT):
    text = " ".join(str(value).split())
    return text if len(text) <= limit else text[: limit - 1] + "…"


def describe(name, inp):
    """What a tool call does, in a few words: "Bash: npm test", "Edit:
    parser.py" (talpy_den.describe_tool's words)."""
    name = name or "tool"
    inp = inp if isinstance(inp, dict) else {}
    if name.startswith("mcp__"):
        parts = name.split("__")
        name = "%s: %s" % (parts[1], parts[2]) if len(parts) >= 3 else name
    if name == "Bash" and inp.get("command"):
        return "Bash: " + short(inp["command"], 60)
    for key in ("file_path", "notebook_path", "path"):
        if inp.get(key):
            return "%s: %s" % (name, os.path.basename(str(inp[key]).rstrip("/")) or inp[key])
    for key in ("description", "pattern", "query", "url", "skill", "prompt"):
        if inp.get(key):
            return "%s: %s" % (name, short(inp[key], 60))
    return name


# talpy_den.tool_intent's words (this file is a copy of its own and imports
# nothing of Talpy Den's; test_live checks the two say the same)
INTENT_CHARS = 90
INTENT_VERBS = frozenset((
    "add", "apply", "build", "capture", "check", "clean", "commit", "compare", "compile", "compute", "confirm",
    "convert", "copy", "count", "create", "delete", "download", "explore", "export", "extract", "fetch", "find",
    "fix", "generate", "get", "grab", "import", "inspect", "install", "kill", "launch", "list", "load", "look",
    "make", "measure", "merge", "move", "open", "print", "publish", "pull", "push", "read", "rebase", "record",
    "reload", "remove", "render", "replay", "restart", "review", "run", "save", "scan", "search", "see", "set",
    "show", "start", "stop", "tag", "take", "test", "trace", "try", "update", "upload", "use", "verify", "wait",
    "watch", "write"))
INTENT_DOUBLE = frozenset(("commit", "get", "grab", "run", "scan", "set", "stop", "tag"))
INTENT_FILE = {"Read": "Reading", "Edit": "Editing", "MultiEdit": "Editing", "Write": "Writing",
               "NotebookEdit": "Editing notebook"}
INTENT_SEARCH = {"Glob": ("pattern", "Finding"), "Grep": ("pattern", "Searching for"),
                 "WebFetch": ("url", "Fetching"), "WebSearch": ("query", "Searching the web for")}
INTENT_DESCRIBED = ("Bash", "Agent", "Task", "Monitor")


def ing_form(text):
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


def intent(name, inp):
    """What a tool call does, in words: "Running the tests", "Reading
    week.py" (the chat's line; its step keeps describe's exact words)."""
    name = name or "tool"
    inp = inp if isinstance(inp, dict) else {}
    described = inp.get("description")
    if name in INTENT_DESCRIBED and isinstance(described, str) and described.strip():
        return short(ing_form(" ".join(described.split())), INTENT_CHARS)
    if name == "Bash" and isinstance(inp.get("command"), str) and inp["command"].strip():
        return "Running " + short(inp["command"], 60)
    path = inp.get("file_path") or inp.get("notebook_path")
    if name in INTENT_FILE and isinstance(path, str) and path:
        return short("%s %s" % (INTENT_FILE[name], os.path.basename(path.rstrip("/")) or path), INTENT_CHARS)
    key, verb = INTENT_SEARCH.get(name, (None, None))
    if key and isinstance(inp.get(key), str) and inp[key].strip():
        return short("%s %s" % (verb, inp[key]), INTENT_CHARS)
    return describe(name, inp)


def line_count(text):
    if not isinstance(text, str) or not text:
        return 0
    return text.count("\n") + (0 if text.endswith("\n") else 1)


def lines_changed(name, inp, response):
    """(added, removed) lines of an edit, from its result (a new file: its
    length), or None for a tool that doesn't edit."""
    if name not in ("Edit", "Write", "MultiEdit", "NotebookEdit"):
        return None
    added = removed = 0
    patch = response.get("structuredPatch") if isinstance(response, dict) else None
    if isinstance(patch, list) and patch:
        for hunk in patch:
            for line in (hunk.get("lines") if isinstance(hunk, dict) else None) or []:
                if isinstance(line, str) and line.startswith("+"):
                    added += 1
                elif isinstance(line, str) and line.startswith("-"):
                    removed += 1
        return added, removed
    if name == "Write" and isinstance(inp, dict):
        return line_count(inp.get("content")), 0
    return None


def first_line(text, limit=SAID):
    for line in (text or "").splitlines():
        line = line.replace("**", "").replace("`", "").strip().lstrip("#*>-| ").strip()
        if line:
            return short(line, limit)
    return ""


def fold(view, event, now):
    """The live file view with the hook's event in it; None when the event
    changes nothing the widget shows."""
    kind = event.get("hook_event_name")
    agent = event.get("agent_id") if isinstance(event.get("agent_id"), str) else None
    tool = event.get("tool_name") if isinstance(event.get("tool_name"), str) else ""
    inp = event.get("tool_input") if isinstance(event.get("tool_input"), dict) else {}
    tid = event.get("tool_use_id") if isinstance(event.get("tool_use_id"), str) else None
    steps, agents = ([x for x in (view.get(key) if isinstance(view.get(key), list) else []) if isinstance(x, dict)]
                     for key in ("steps", "agents"))

    def step_of(create):
        text = describe(tool, inp)
        for s in steps:
            if tid and s.get("id") == tid:
                return s
        if not tid:  # (a permission request names no tool call: the newest open one of that tool and input)
            for s in reversed(steps):
                if s.get("end") is None and s.get("tool") == tool and s.get("text") == text and not s.get("agent"):
                    return s
        if not create:
            return None
        s = {"id": tid, "tool": tool, "text": text, "intent": intent(tool, inp), "at": now, "end": None, "ok": None}
        if agent:
            s["agent"] = next((a.get("type") for a in agents if a.get("id") == agent), None) or "agent"
        steps.append(s)
        return s

    if kind == "SessionStart":
        view.update(state="idle", doing="", asks=None, turnAt=None)
        if event.get("source") in ("startup", "clear"):
            steps, agents = [], []
    elif kind == "UserPromptSubmit":
        view.update(state="working", doing="thinking…", asks=None, turnAt=now, said="", saidAt=None)
    elif kind == "PreToolUse":
        s = step_of(True)  # (a quick tool's end can come first: then it stays ended)
        if agent:
            for a in agents:
                if a.get("id") == agent:
                    a["doing"] = s["text"]
        else:  # (a step an older copy made has no intent)
            view.update(state="working", doing=s.get("intent") or s["text"], asks=None)
    elif kind in ("PostToolUse", "PostToolUseFailure"):
        s = step_of(True)
        s["end"] = now
        s["ok"] = kind == "PostToolUse"
        changed = lines_changed(tool, inp, event.get("tool_response")) if s["ok"] else None
        if changed:
            s["add"], s["del"] = changed
        if not s["ok"] and isinstance(event.get("error"), str):
            s["error"] = short(event["error"], 120)
        if not agent and view.get("state") == "waiting":
            view.update(state="working", asks=None)  # (answered)
    elif kind == "PermissionRequest":
        if agent:
            return None  # (a subagent's: Claude's own dialog and the session file say it)
        # (in words, as at its PreToolUse: nothing sets it again once you allow it, and the
        # line's +/- counts are an edit's whose intent it is)
        s = step_of(True)
        view.update(state="waiting", doing=s.get("intent") or s["text"], asks=ASKS.get(tool, "permission"))
    elif kind == "Notification":
        what = event.get("notification_type")
        if what == "permission_prompt" or what == "elicitation_dialog":
            view.update(state="waiting", asks=view.get("asks") or ("permission" if what == "permission_prompt" else "input"))
        elif what == "idle_prompt":
            view.update(state="idle", doing="", asks=None)
        else:
            return None
    elif kind == "Stop":
        view.update(state="idle", doing="", asks=None,
                    said=first_line(event.get("last_assistant_message")), saidAt=now)
    elif kind == "StopFailure":
        error = event.get("error")
        view.update(state="idle", doing="", asks=None, failed=short(error if isinstance(error, str) else "error", 60),
                    said=first_line(event.get("error_details") or event.get("last_assistant_message")), saidAt=now)
    elif kind == "SubagentStart":
        agent_id = event.get("agent_id")
        if isinstance(agent_id, str) and not any(a.get("id") == agent_id for a in agents):
            agents.append({"id": agent_id, "type": short(event.get("agent_type") or "agent", 40), "at": now, "doing": ""})
    elif kind == "SubagentStop":
        agents = [a for a in agents if a.get("id") != event.get("agent_id")]
    elif kind == "PreCompact":
        view.update(state="working", doing="compacting…", asks=None)
    elif kind == "SessionEnd":
        view.update(state="ended", doing="", asks=None)
        agents = []
    else:
        return None
    if kind in ("UserPromptSubmit", "SessionStart"):
        view.pop("failed", None)
    view["steps"] = steps[-STEPS:]
    view["agents"] = agents[-AGENTS:]
    view["event"] = kind
    view["at"] = now
    return view


def tidy(where, now):
    """Live files of chats not heard from for days go (once per new session),
    and the locks an older version kept beside them. Through the folder
    itself, and only names given here: another program may write in ~/.cache,
    and mustn't lead this to other files."""
    try:
        folder = os.open(where, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW)
    except OSError:
        return
    try:
        for name in os.listdir(folder):
            try:
                if LIVE_NAME.match(name) and now - os.stat(name, dir_fd=folder, follow_symlinks=False).st_mtime > KEEP_S:
                    os.unlink(name, dir_fd=folder)
            except OSError:
                pass
    except OSError:
        pass
    finally:
        os.close(folder)


def main():
    try:
        event = json.load(sys.stdin)
    except (ValueError, RecursionError):
        return 0
    sid = event.get("session_id") if isinstance(event, dict) else None
    if not isinstance(sid, str) or not SESSION_ID.match(sid):
        return 0
    now = int(time.time() * 1000)
    where = folder()
    try:
        if os.path.islink(where):  # (put there by another program: tidy)
            os.unlink(where)
        os.makedirs(where, mode=0o700, exist_ok=True)
    except OSError:
        return 0
    path = os.path.join(where, sid + ".json")
    old = os.umask(0o077)
    try:
        with open(lock_file(sid), "a") as lock:
            fcntl.flock(lock, fcntl.LOCK_EX)  # (Claude doesn't wait for one event's hook before the next)
            view = read_view(path)
            if view is None:
                view = {"v": VERSION, "sessionId": sid, "state": "idle", "doing": "", "steps": [], "agents": []}
            view = fold(view, event, now)
            if view is None:
                return 0
            if event.get("hook_event_name") != "SessionEnd":
                view["pid"] = claude_pid()  # Claude (its hooks are its children); gone by SessionEnd
            for key in ("cwd", "transcript_path"):
                if isinstance(event.get(key), str):
                    view["transcript" if key == "transcript_path" else key] = event[key]
            tmp = "%s.%s.tmp" % (path, os.urandom(4).hex())  # (a new file, never one a link was put at)
            with open(os.open(tmp, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600), "w", encoding="utf-8") as f:
                json.dump(view, f, ensure_ascii=True, separators=(",", ":"))
            os.replace(tmp, path)
    except (OSError, RecursionError):
        return 0
    finally:
        os.umask(old)
    if event.get("hook_event_name") == "SessionStart":
        tidy(where, now / 1000)
    return 0


if __name__ == "__main__":
    sys.exit(main())
