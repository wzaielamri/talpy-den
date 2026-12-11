"""The shells a chat runs in the background now, for Talpy Chat's working
line (pane.py --conversation "shells"): a Bash call Claude ran in the
background (run_in_background), or one it moved there after its timeout.

Which of them run now: Claude's own list, where there is one, a background
session's job record (state.json "fan": {"id", "kind": "shell", "label"
(cut), "startedAt"}, gone once it ends; it also has a command that runs long
in the foreground, and a subagent's shells, which aren't listed). What each
is, and which a chat in a terminal runs: the transcript. A start is a tool
result whose toolUseResult has
"backgroundTaskId" (the Bash call it answers: the command and its
description); an end is the task notification Claude queues as the shell
ends (a queue-operation, the attachment or a prompt: "<task-notification>
<task-id>ID</task-id>…", written at once, mid-turn too) or a TaskStop (or the
older KillShell) result, which gets none. A shell the transcript leaves open
from before the session's process started died with the one before.

A transcript is read once: what's read is kept in the cache folder's shells/
(where the whole lines read end, and the shells still open there), so each
read after that only looks at what was written since (about 1 ms; a 60 MB
transcript read whole takes 20-60 ms). The words are found with mmap's find
and only the lines they're on are parsed."""

import talpy_den as td

# (the parser is the status script's, which an SSH host gets alone: a subagent's shells are read there too)
START, NOTE, STOPS, KEPT_VERSION, COMMAND_MAX = td.SHELL_START, td.SHELL_NOTE, td.SHELL_STOPS, td.SHELLS_KEPT_VERSION, td.SHELL_COMMAND_MAX
line_at, started, ended, named, find_all = td.shell_line_at, td.shell_started, td.shell_ended, td.shell_named, td.find_all_in


def open_shells(path, kept_path):
    """{id: {"command", "description", "started"}} of the shells the
    transcript at path leaves open, read from where kept_path says the last
    read ended."""
    return td.open_shells(path, kept_path)


def live_entry(profile, chat_id):
    """The live session process of a chat on this profile, or None."""
    return next((e for e, _, _ in td.live_entries_all([profile]) if e.get("sessionId") == chat_id), None)


def running(home, profile, chat_id, path, record):
    """[{"id", "command", "description", "started" (ms)}] of the shells a
    chat runs in the background now, oldest first. record: its job's record
    (chatpick.job_record), None if it has none."""
    shells = open_shells(path, td.cache_dir(home) / "shells" / f"{chat_id}.json")
    if not shells:
        return []
    fan = record.get("fan") if isinstance(record, dict) else None
    if isinstance(fan, list):   # (a background session's own list: those of them that run now)
        # (it has a command that runs long in the foreground too, and a subagent's shells, which
        # the transcript doesn't: only the chat's own background shells are listed)
        now = {f["id"] for f in fan if isinstance(f, dict) and f.get("kind") == "shell" and not f.get("doneAt")
               and isinstance(f.get("id"), str)}
        return sorted(({"id": k, **v} for k, v in shells.items() if k in now), key=lambda s: s["started"])
    entry = live_entry(profile, chat_id)
    since = td.to_ms(entry.get("startedAt")) or 0 if entry else None
    if since is None:
        return []   # (no process: none of them runs)
    return sorted(({"id": k, **v} for k, v in shells.items() if v.get("started", 0) >= since - 1000),
                  key=lambda s: s["started"])
