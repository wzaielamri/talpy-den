#!/usr/bin/env python3
"""The chat pane of Talpy Den: one chat's conversation, a reply to it,
its permission prompt and its review.

    python3 -I pane.py ACTION [--host HOST] [--config-dir DIR]... [--remote] [--pretty]

  --conversation CHAT [--profile P] [--limit N] [--if-changed STAMP [--wait S]] [--suggest] [--reach KEY] [--seen MS] [--away] [--catch-up] [--by-name]
  --conversation CHAT --slice KEY [--profile P] [--above N] [--below N] [--by-name]
        the chat as the pane shows it: your prompts, Claude's replies
        (markdown), each tool call as one line with how it went, and notes
        (a usage limit, an interruption); the newest N items. STAMP: the
        "stamp" of the last answer; while the transcript is as it was then,
        the answer is only {"ok", "unchanged"}. --wait: while it's as it was,
        wait up to S seconds (at most WAIT_MAX_S) for it to change, and answer
        the moment it does (the pane's watcher: what Claude writes shows at
        once, not at the next look). Not on an SSH host (it's left out there:
        its host's watcher says when it was written, remote.py --watch --chats,
        and the front end reads it then; nothing waits there per window).
        With --wait or --seen a window shows the chat: that's noted here, at
        most once an hour, for the old chats' cleanup (talpy_den.note_opened)
        Also how full its context is, "context" (turns.context_left), and
        Claude's turn so far while it's going on, "turn": {"startedAt",
        "steps"} (turns.TurnSoFar); its bookmarks, "bookmarks" and
        "bookmarksV", once it has had one (kept here for a host's chat too);
        its side questions, "sides" and "sidesV", the same way.
        --suggest (Suggest replies): how its last turn ended, "ended" and
        "over", and the question it ends with as chips, "asks" (replies.asks_of)
        --reach KEY (a bookmark further back than what's shown): enough
        items to show the message with that key and a few above it, the
        limit grown as Show Earlier grows it ("limit"; STAMP isn't looked
        at), and "reached": "here", "far" (further back than PANE_ITEMS_MAX
        items) or "gone" (not in the chat any more)
        --slice KEY [--above N] [--below N] (Talpy Chat's past view: a bookmark
        further back than the newest PANE_ITEMS_MAX items, Show Earlier past
        them): only the items around the message with that key, N above it and
        N below (PANE_ITEMS_MAX at most), read around where it is in the file:
        {"ok", "key", "found", "items", "earlier", "later"} (chat_slice)
        --seen MS (a Talpy Chat window shows it): the time of the newest of
        its items that window shows (what it took of the answers before),
        kept as how far a window showed it (talpy_den.mark_seen; a host's
        chat's here, never sent there), before the read and its wait. --away
        (that window shows it again, or for the first time): what it did
        since what a window last showed of it (the mark before this read's),
        or since your last message, "away" (turns.Away.result: its steps,
        the files it changed, its newest test run, what it waits for; null:
        nothing to tell). --catch-up with it: read back to where you left
        it, the limit grown to show it as --reach grows it (up to
        PANE_ITEMS_MAX), "limit" in the answer (Talpy Chat's core asks so;
        Plasma's, which doesn't take another limit, not)
        --by-name: the documents and PDFs a reply only names, no line of
        their own, in that reply's "names", opened by a click on the name
        (made.py; Talpy Chat's core asks so, no other has such a click)
  --conversation CHAT --agent ID [--profile P] [--limit N] [--if-changed STAMP [--wait S]]
        one of the chat's subagents (a workflow's agents too), as Talpy
        Chat's agent panel shows it: its own conversation, its task ("task"),
        the main chat's messages to it ("from": "main") and its report
        ("report"), and "agent": its description, type, model and status,
        "finished" as its meta file says (agent_conversation). None of a
        chat's extras. STAMP and --wait as a chat's
  --asks - --text REPLY
        the question a reply ends with as chips, as --conversation's "asks"
        has Claude's: {"ok", "asks"} (another agent's reply, which Talpy
        Chat has from its agent, once its turn is over). No chat is read
  --bookmark CHAT --key KEY [--off] [--kind you|claude] [--at MS] [--text TEXT] [--host HOST]
        bookmark the message with that key (yours or Claude's reply, written
        at MS, its first words TEXT), or not any more (--off); kept on this
        computer, a host's chat's too (talpy_den.change_bookmark). {"ok",
        "message", "bookmarks": the chat's now, "bookmarksV"}
  --side-question CHAT --text Q [--model sonnet|haiku] [--from KEY] [--profile P] [--host HOST]
        a side question about the chat (Claude's /btw): answered by a copy
        of it Claude doesn't keep, with no tools, nothing added to the chat
        (side.ask), on the chat's own model or the one named; it goes with
        the chat's earlier answers (follow-ups). --from KEY (Ask from
        here; Explain this too, while one is picked): the copy gets the chat from the start of that
        message's turn on, not all of it (side.write_part); the answer's
        "from" says which part. Kept on this computer, a host's chat's too
        (asked there): talpy_den.ask_side, finish_side. {"ok", "message",
        "side": the question with its answer ("a") or why none came
        ("error"), "sides": the chat's now, "sidesV"}. Waits for the answer
        (up to talpy_den.SIDE_WAIT_S)
  --side-question CHAT --part KEY [--profile P] [--host HOST]
        where a part from that message would start and what it costs, for
        the side questions' line: {"ok", "part": {"key": your message that
        starts its turn, "text", "at", "tokens", "of": the whole chat's}, or
        null: the whole chat (side.part_of)}
  --side-question CHAT --remove ID|all [--host HOST]
        remove one of the chat's side questions, or all: {"ok", "message",
        "sides", "sidesV"}
  --side-question CHAT --fold ID|all [--off] [--host HOST]
        fold one of the chat's side questions to its question (or all of
        them), or unfold it (--off): kept with it, so every window shows it
        so (talpy_den.fold_side). {"ok", "message", "sides", "sidesV"}
  --trust-folder FOLDER --profile P
        Claude's trust question answered yes for a folder of this computer
        (jump.trust_folder), after Talpy Chat asked it: a message --send or
        --start couldn't send there, its answer's "trustAsk" (trust_ask), goes
        then: {"ok", "message"}
  --replies CHAT [--profile P]
        your usual replies for the chat (replies.usual_replies): {"ok", "chips": {how
        a turn ended: [replies]}, "ranked": [replies, to complete what you
        type]}; CHAT "-" with --cwd FOLDER --profile P: a new chat's
  --hide-reply TEXT [--off]
        don't suggest TEXT again (--off: do again; "-" --off: all of them)
  --reply-text CHAT --key KEY [--profile P]
        Copy's text of a reply (or a prompt of yours) the conversation shows
        cut at TEXT_CHARS: all of it, from the transcript (replies.whole_text).
        {"ok", "text"}
  --send CHAT --profile P --text T [--session ID] [--how auto|background|copy|enter|panel|takeover] [--after-turn] [--name N]
         [--if-turn-over] [--no-copy]
        your message to the chat, the way it can take one (send) (or
        --text-file F: a long one in F, a text-*.txt of the cache folder,
        removed once read): typed into its tmux pane, or Claude goes on with
        it in the background (claude --bg --resume), after a background
        session that has it stops (never one that runs something in the
        background: that would end it). A chat in a terminal that takes no
        text from outside asks first (how background: it goes on in the
        background; copy: the message goes to the clipboard).
        A chat open in VS Code's Claude panel takes none either: the
        clipboard and the chat's link ("how": "vscode", "paste"; --no-copy:
        the caller copies it); how background: Claude goes on with a copy of
        it, the panel keeping the original; how takeover: Claude in the
        panel is stopped (its Stop button's way) and the chat itself goes on
        in the background ("tell": the answer's message says what became of
        it, though it went).
        How enter (Enter in the pane): auto, but a terminal that takes no
        text gets the copy (Claude there never quits on an Enter).
        --after-turn: queued, it's sent once the chat's turn ends (a
        takeover: what would keep it from going is said first, trustAsk).
        --if-turn-over (that message, sent by jump.py --start-queued): only
        once Claude's own turn is over (what it runs in the background goes
        on), else {"ok": false, "turnRuns": true} (turn_runs)
  --start PROFILE --cwd FOLDER --text T [--model M] [--effort E] [--permission-mode MODE] [--plan SLUG [--plan-profile P]]
        a new chat Talpy Chat starts, with T as its first message (or
        --text-file F): in the background on that profile, in FOLDER (claude
        --bg), with the permission hook for it alone unless the profile's
        settings have it (--settings: Talpy Chat answers what it asks), in a
        systemd scope of its own. {"ok", "message", "how": "background",
        "id": its job's short id, "chat": its chat id, "profileDir"}
  --interrupt CHAT [--session ID] [--profile P]
        Talpy Chat's Stop: what Claude does now in a chat at work stops, as
        Esc in its terminal: Ctrl+C in its tmux pane, or Esc into a
        background chat through Claude's background service. The chat stays
        where it runs and takes your next message
  --remote-control CHAT [--off] [--session ID] [--profile P]
        Remote Control on (or off) in a running background chat: claude.ai/code
        and the Claude app show it and take your messages for it
        (talpy_den.remote_control_live: /remote-control typed in through
        Claude's background service). {"ok", "message", "link": its
        claude.ai/code page while it's on, else null}
  --set-options CHAT --profile P [--model M] [--effort E]
        the chat's own model and effort, picked in Talpy Chat (/model,
        /effort; "" or "default": Claude's), for it alone, never your
        settings (chatpick.py): a background chat's saved options, one open
        idle stopped and woken again with them; one with no job kept for its
        next wake from here. {"ok", "message", "how": "now"|"next"|"terminal",
        "model", "effort"}
  --set-options CHAT --profile P --permission-mode MODE
        the chat's permission mode, picked from its mode tag (chatpick.set_mode):
        a running background chat gets it at once (Shift+Tab pressed in it
        till Claude says it), one at rest from its next message; one in a
        terminal or VS Code's Claude panel not. {"ok", "message", "how", "mode"}
  --made CHAT --path PATH [--step ID] [--profile P] [--as-file] [--offset N]
        a picture, a video, a plan or a page the chat made, as Talpy Chat shows it
        unfolded (made.py show: only one its transcript names, capped): a
        picture's bytes ("data", base64, "mime"), a plan's or a page's first
        lines ("text", "cut"). --step (a Read's tool call): the picture Claude
        saw there, from the transcript. --as-file (Plasma's): a picture as a
        file here ("file", in place of the bytes): this computer's own once
        it's known to be a plain file, an SSH host's or one Claude saw a copy.
        A video: always --as-file, a file in Talpy Den's folder that the chat's
        page may play from (made.py to_play; an SSH host's: bring, its parts
        asked for there with --offset). A PDF: its bytes, a part at a time from
        --offset ("size", "stamp": when it was written). CHAT "-":
        another coding agent's chat, a file of its lines (--named: the caller asks for
        no other)
  --named - --text ITEMS
        the lines another coding agent's chat has for the files it made or names,
        as --conversation gives Claude's: ITEMS, what Talpy Chat has of it in
        memory (JSON: made.py lines_of). {"ok", "lines", "names"}. No chat is read
  --type-in CHAT --text T [--session ID] [--profile P] [--no-copy]
        a command that needs Claude's own panel (commands.py), put in the
        chat's own prompt for you to press Enter there: typed into its tmux
        pane (not sent), else the clipboard (one open in VS Code's Claude panel:
        with its link, "paste") ("how": "typed", "vscode" or "copy"; --no-copy:
        the caller copies it);
        the caller opens its terminal
  --answer REQUEST --decision allow|always|deny|answer|approve|approve-edits|keep [--note T] [--answers JSON]
        answer a permission request the hook relayed (permission_hook.py);
        Claude's questions (AskUserQuestion): answer, with JSON {question:
        [chosen labels, or what you typed]}, or deny (decline, with a note).
        A request that's gone (answered in the chat), or one the chat asked
        again after: "changed": true; nobody knows whether it was given:
        "maybe": true (--keys and --oldest too)
  --keys CHAT --decision allow|always|deny [--note T] [--profile P] [--expect TOOL_USE]
        answer a permission prompt of a chat in tmux with its keys (CHAT: its
        session id). --expect: the id of the tool call the prompt you answered
        is about (its row's permission "toolUse"); when the chat asks about
        another one by the time a key would be pressed, or about none, no key
        is pressed: {"ok": false, "message": "It asks something else now",
        "changed": true}
  --review CHAT [--profile P]
        what the chat changed: each file with its added and removed lines
        and a diff (against the file before the chat, from Claude's own
        backups), whether tests ran after its last edit and how they went,
        and a commit message from its name and recap
  --compare CHAT [--file PATH]... [--profile P]
        what the chat changed, for VS Code's changes view: the files the
        review lists (or those), each with a copy of it before the chat in the cache
        where the chat is ({"comparison"}, as jump.py --changes --list
        gives); with --host, also "manifest": that comparison, naming its
        host, written here for jump.py --open-comparison
  --undo CHAT [--file PATH]... [--shown JSON] [--profile P]
        put the files back as they were before the chat (all, or those).
        All: those --review shows, or the list of paths a front end's
        Review showed (--shown), never another
  --commit CHAT --message M [--file PATH]... [--shown JSON] [--profile P]
        commit only the files the chat changed (or those; --shown: as
        --undo's), in each git repository they are in
  --started CHAT [--profile P]
        the folder it started in ("folder"; "": not known), which its
        transcript is filed under: not where Claude went since
  --reviewed CHAT [--off]
        mark the chat reviewed (until it changes files again), or not
  --relay on|off|status|forget [--keep-copy]
        the permission hook in each Claude profile's settings.json (status: also
        "hooked", the chats Talpy Chat started that answer their prompts with
        a hook of their own; off --keep-copy: they keep it). forget (with
        --host: a host taken off the list): the hook's copy Talpy Chat put
        there and its requests go, unless a chat it started there still runs
        or the hook is on for every chat there (forget_hook)
  --live on|off|status
        live mode: the live hook (live_hook.py) in each Claude profile's
        settings.json, so the widget shows each step of each chat as it happens
  --complete CHAT [--profile P]
        what the reply box offers as you type: / commands (Claude's own, yours
        and the project's) and skills, each with how Talpy Chat runs it
        (commands.py: "run" here, a page of Talpy Den's or the terminal), the
        project's files for @, and your past prompts in its folder (newest
        first) for ↑. CHAT "-" with --cwd FOLDER --profile P: a new chat's
        (no --profile: any agent's chat in that folder, its files and your
        prompts there alone)
  --terminal-font
        your terminal's font family, as the pane shows the conversation in
        it: {"ok", "family" ("" if it names none), "terminal"} (terminal_font)
  --oldest allow|deny [--osd]
        answer the oldest prompt a chat waits on (one the hook relayed; a plan:
        approve it, or keep planning), for a keyboard shortcut; --osd: say on
        screen what was answered
  --shortcuts on|off|status
        keyboard answers: the shortcuts for --oldest (Plasma's global
        shortcuts: Meta+Alt+Y allows, Meta+Alt+N denies, where they're free)

--host HOST: the same on an SSH host (remote.py runs this file there, after
talpy_den.py); --remote: the JSON after a marker line, as there.
Python 3.7+ and the standard library only.
"""
import base64
import contextlib
import difflib
import errno
import itertools
import json
import os
import re
import shlex
import shutil
import stat
import subprocess
import sys
import time
import zlib
from pathlib import Path

sys.dont_write_bytecode = True  # no __pycache__ inside the installed widget...
if os.path.isfile(globals().get("__file__") or ""):  # (on an SSH host it comes on stdin, after talpy_den.py)
    if sys.version_info >= (3, 8):  # ...but talpy_den.py compiled in the data folder, as poll.py does (never the cache)
        _compiled = Path(os.environ.get("XDG_DATA_HOME") or Path.home() / ".local" / "share") / "talpy-den" / "pycache"
        if _compiled.is_dir():
            sys.pycache_prefix = str(_compiled)
            sys.dont_write_bytecode = False
    sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))  # -I leaves the script dir off sys.path
import talpy_den as td  # noqa: E402

# ---------------------------------------------------------------- the conversation

PANE_ITEMS = 120  # items the pane gets at first ("Show Earlier" asks for more)
PANE_ITEMS_MAX = 2000
PANE_TAIL_BYTES = 512 << 10
PANE_TAIL_MAX = 64 << 20
# A subagent's read (--agent) goes no further back than this: its file reaches 12 MB, mostly big tool results, and it's
# read again at each change while it runs (the panel's line opens its whole run)
AGENT_TAIL_MAX = 2 << 20
TEXT_CHARS = 20000  # of one prompt or reply
DETAIL_CHARS = 1200  # of a tool call's input or output, unfolded
DETAIL_LINES = 24
PANE_LINE = re.compile(rb'"type":\s*"(?:user|assistant|system|queue-operation|queued_command)"')
INTERRUPTED = "[Request interrupted"
THOUGHT = "/thinking"   # (a thinking line's key: its message's id and this; replies.THOUGHT)
NO_CHAT = "This chat hasn't started yet, or it isn't there anymore"   # (no transcript: none yet, or deleted)


def clip(text, chars=DETAIL_CHARS, lines=DETAIL_LINES):
    """text cut to lines lines and chars characters (… where it was cut)."""
    text = (text or "").rstrip()
    rows = text.split("\n")
    cut = len(rows) > lines
    text = "\n".join(rows[:lines])
    if len(text) > chars:
        text, cut = text[:chars - 1].rstrip(), True
    return text + ("\n…" if cut else "")


def result_text(block):
    """The text of a tool_result block."""
    content = block.get("content")
    if isinstance(content, str):
        return content
    if isinstance(content, list):
        return "\n".join(c.get("text") for c in content
                         if isinstance(c, dict) and c.get("type") == "text" and isinstance(c.get("text"), str))
    return ""


def tool_input_text(block):
    """What a tool call was asked to do, for its unfolded line: the command,
    the file and the change, the search…"""
    name = block.get("name") or ""
    inp = block.get("input") if isinstance(block.get("input"), dict) else {}
    if name == "Bash" and isinstance(inp.get("command"), str):
        return "$ " + inp["command"]
    path = inp.get("file_path") or inp.get("notebook_path")
    if name in ("Edit", "MultiEdit", "Write", "NotebookEdit") and isinstance(path, str):
        return "\n".join([path] + td.edit_diff(name, inp, None)[:DETAIL_LINES])
    parts = []
    for key, value in inp.items():
        if isinstance(value, (str, int, float, bool)) and str(value).strip():
            parts.append(f"{key}: {value}")
    return "\n".join(parts)


EDITS = ("Edit", "MultiEdit", "Write", "NotebookEdit")
EDIT_DIFF_LINES = 40  # of one edit's diff, in the chat (the Review tab has whole files)
DIFF_BUDGET = 600  # of all the edits' diffs in one answer, the newest first: older ones keep a glimpse
DIFF_GLIMPSE = 6
READ_LINE = re.compile(r"^\s*\d+[\t\u2192]")
TOOL_ERROR = re.compile(r"</?tool_use_error>")


def plural(n, word):
    return f"{n} {word}" + ("" if n == 1 else "s")


def edit_lines(name, inp, result, current=None):
    """The lines of a unified diff (@@ lines included) of what an Edit,
    MultiEdit, Write or NotebookEdit call changed, as the chat shows it under
    the call: from what the call gave back (its patch, at the file's line
    numbers; all of a new file), else from what it was asked (numbered from
    the change, with current: the file's text, at its line numbers; nothing
    for a Write, which may replace a whole file)."""
    lines = None
    if isinstance(result, dict):
        patch = result.get("structuredPatch")
        if result.get("type") == "create" and isinstance(result.get("content"), str):
            body = result["content"].splitlines()
            lines = [f"@@ -0,0 +1,{len(body)} @@"] + ["+" + l for l in body]
        elif isinstance(patch, list) and patch:
            lines = []
            for h in patch:
                if isinstance(h, dict) and isinstance(h.get("lines"), list):
                    lines.append(f"@@ -{h.get('oldStart', 0)},{h.get('oldLines', 0)} +{h.get('newStart', 0)},{h.get('newLines', 0)} @@")
                    lines += [l for l in h["lines"] if isinstance(l, str)]
    if lines is None:
        lines = td.edit_diff(name, inp, current, limit=None) if name != "Write" else []
    return lines


def capped(lines):
    """An edit's diff lines as the chat gets them: the first EDIT_DIFF_LINES, and how many more."""
    shown = [l[:500] for l in lines[:EDIT_DIFF_LINES]]
    if len(lines) > EDIT_DIFF_LINES:
        shown.append(f"… ({len(lines) - EDIT_DIFF_LINES} more lines)")
    return shown


def change_summary(name, diff, fallback=""):
    """What an edit changed, in a line: from its diff's lines (@@ lines and
    content, no file headers: a "---" is a removed "--")."""
    added = sum(1 for d in diff if d.startswith("+"))
    removed = sum(1 for d in diff if d.startswith("-"))
    if name != "Edit" and name != "MultiEdit" and not removed:
        return plural(added, "line")
    if added and removed:
        return f"{plural(added, 'line')} added, {removed} removed"
    return f"{plural(added, 'line')} added" if added else f"{plural(removed, 'line')} removed" if removed else fallback


def tool_summary(name, inp, output, error):
    """What came of a tool call, in one line, as Claude's terminal shows it
    under the call: the error, the lines it read or changed, else the first
    line of what came back and how many more there are."""
    rows = [r for r in TOOL_ERROR.sub("", output or "").strip().split("\n") if r.strip()]
    first = td.short_text(rows[0], 120) if rows else ""
    if error:
        return first or "Failed"
    if name == "Read":
        read = sum(1 for r in rows if READ_LINE.match(r))
        return plural(read, "line") if read else first   # (an image, a PDF: no numbered lines)
    if name in EDITS:
        return change_summary(name, td.edit_diff(name, inp, None, limit=None), first)
    if not rows:
        return "(no output)" if name == "Bash" else ""
    return first + (f" … +{plural(len(rows) - 1, 'line')}" if len(rows) > 1 else "")


def typed_text(content):
    """What a message you sent while Claude worked says (a string, or the
    text blocks of one with pictures), "" for one that isn't yours to read
    (a task notification, a subagent's report)."""
    return td.your_words(td.typed_part(td.message_text({"content": content})))  # (the Claude Code panel's: after its editor's notes)


def same_text(a, b):
    return " ".join(a.split()) == " ".join(b.split())


# ---------------------------------------------------------------- your answers in the chat
#
# What Claude asked (AskUserQuestion, a plan: ExitPlanMode) and what you said
# to it, read from the transcript's structure wherever you answered (Talpy
# Chat, a notification, a row, Claude's terminal, the Claude Code panel): the
# tool result's toolUseResult ({questions, answers {question: text},
# annotations {question: {notes}}}; an approved plan's {plan}); a note given
# with a No: what follows Claude Code's own fixed sentence, always in English
# ("…, the user said:" and its older "…reason for the rejection:"), or the
# permission hook's (decision_of, plan_decision). Your note is in your words.

REJECTED_USE = "User rejected tool use"   # (Claude Code's toolUseResult for a No without a note)
REFUSALS = ("The user doesn't want to proceed with this tool use.", "Permission for this tool use was denied.")
SAID = re.compile(r"(?:the user said:|The user said:|the following reason for the rejection:)[ \t]*\n?")
OUR_NO = re.compile(r"The user (?:didn't answer|denied this|wants to keep planning)(?P<said> and said: |[.:])")
CLARIFY = "The user wants to clarify these questions."   # (Claude Code's, as the note: "Chat about this")
NEXT_NOTE = "\n\nNote: The user's next message may contain"   # (Claude Code's, after some notes: not yours)


def rejection(entry, text, error):
    """Your note, if this tool result is your No to the call ("" for a No
    without one); None for any other result: one that ran, an error, or a
    refusal by a rule, auto mode's classifier or a hook of another's."""
    if not error:
        return None
    decided = entry.get("permissionDecision")
    if isinstance(decided, dict) and (decided.get("decision") != "reject"
                                      or decided.get("source") not in ("user_reject", "hook")):
        return None
    cut = text.find(NEXT_NOTE)
    text = (text[:cut] if cut >= 0 else text).strip()
    ours = OUR_NO.match(text)
    if ours:
        return text[ours.end():].strip() if ours.group("said") == " and said: " else ""
    if text.startswith(REFUSALS):
        said = SAID.search(text.split("\n", 1)[0])
        if said:
            return text[said.end():].strip()
        if isinstance(decided, dict) or entry.get("toolUseResult") == REJECTED_USE:
            return ""
    return None


def split_answer(text):
    """A multi-select answer's parts, as Claude's dialog joins them (answer_text):
    ", " between them, one with ", " or a quote in it JSON-quoted."""
    parts, at = [], 0
    while at < len(text):
        if text[at] == '"':
            try:
                value, end = json.JSONDecoder().raw_decode(text, at)
            except ValueError:
                value, end = None, at
            if isinstance(value, str) and (end == len(text) or text.startswith(", ", end)):
                parts.append(value)
                at = end + 2
                continue
        end = text.find(", ", at)
        end = len(text) if end < 0 else end
        parts.append(text[at:end])
        at = end + 2
    return parts


def picked_labels(answer, question):
    """The options of question an answer picked (by their labels)."""
    labels = [o["label"] for o in question["options"]]
    if answer in labels:
        return [answer]
    return [p for p in split_answer(answer) if p in labels] if question["multiSelect"] else []


def plan_title(text):
    for line in text.splitlines():
        line = line.strip().lstrip("#").strip()
        if line:
            return td.short_text(line, 100)
    return ""


def asked_of(name, inp):
    """What a question or a plan asks, for the chat to show as Claude's
    (the tool item's "asked"): {"questions": question_view's, each with
    "picked" (the labels you chose)} or {"plan" (Markdown), "title"}, with
    "state" (how you answered: "open" till then)."""
    if name == td.ASK_TOOL:
        return {"questions": [dict(q, picked=[]) for q in td.question_view(inp)], "state": "open"}
    text = inp.get("plan") if isinstance(inp.get("plan"), str) else ""
    return {"plan": clip(text, TEXT_CHARS, 10 ** 6), "title": plan_title(text), "state": "open"}


ASKED_SUMMARY = {"answered": "Answered", "declined": "Declined", "chat": "Chat about this",
                 "approved": "Approved", "keep": "Keep planning", "denied": "Denied"}


def your_answer(item, entry, output, error, result):
    """Your answer to the tool call item, now that it has its result (output,
    error; result: the entry's toolUseResult when it's this call's): sets
    the item's "asked" state, and gives your answer as an item of yours
    ({"kind": "you", "key": "<tool id>/answer", "text", "answered":
    "question" | "plan" | "permission"}, a question's with "answers":
    [{"header", "question", "answer", "notes"}]), or None."""
    asked = item.get("asked")
    note = rejection(entry, output, error)
    text, answered, extra = "", "", {}
    if asked is not None and "questions" in asked:
        answered = "question"
        given = result.get("answers") if isinstance(result, dict) else None
        if note is not None:
            asked["state"] = "chat" if note.startswith(CLARIFY) else "declined"
            text = note if asked["state"] == "declined" else ""
        elif isinstance(given, dict) and given:
            asked["state"] = "answered"
            notes = result.get("annotations") if isinstance(result.get("annotations"), dict) else {}
            asked_now = [dict(q, picked=[]) for q in td.question_view(result)] or asked["questions"]
            answers = []
            for q in asked_now:
                answer = given.get(q["question"])
                if not isinstance(answer, str):
                    continue
                q["picked"] = picked_labels(answer, q)
                said = notes.get(q["question"]).get("notes") if isinstance(notes.get(q["question"]), dict) else None
                answers.append({"header": q["header"], "question": q["question"], "answer": answer,
                                "notes": said.strip() if isinstance(said, str) else ""})
            asked["questions"] = asked_now
            several = len(answers) > 1
            text = "\n".join((f"{a['header'] or a['question']}: " if several else "") + a["answer"]
                             + ("\n" + a["notes"] if a["notes"] else "") for a in answers)
            extra = {"answers": answers}
        else:   # (no answers, "The user did not answer the questions."; or it failed)
            asked["state"] = "failed" if error else "declined"
    elif asked is not None:
        answered = "plan"
        if note is not None:
            asked["state"] = "keep"
            text = "Keep planning" + ("\n" + note if note else "")
        elif not error:   # (approved: toolUseResult has the plan, as it was approved)
            asked["state"] = "approved"
            text = "Approved the plan"
            plan = result.get("plan") if isinstance(result, dict) else None
            if not asked["plan"].strip() and isinstance(plan, str) and plan.strip():
                asked["plan"], asked["title"] = clip(plan, TEXT_CHARS, 10 ** 6), plan_title(plan)
        else:
            asked["state"] = "failed"
    elif note:
        answered = "permission"
        item["asked"] = {"state": "denied"}
        text = note
    if item.get("asked"):
        item["summary"] = ASKED_SUMMARY.get(item["asked"]["state"], item["summary"])
    if not text:
        return None
    return dict({"kind": "you", "key": item["key"] + "/answer", "text": clip(text, TEXT_CHARS, 10 ** 6),
                 "answered": answered}, **extra)


PICTURE_NAMED = re.compile(r"\[Image: (/[^\]\n]+)\]")
PICTURE_TYPES = {"image/png": ".png", "image/jpeg": ".jpg", "image/webp": ".webp", "image/gif": ".gif"}
PICTURE_MAX = 20 << 20  # bytes of one pasted picture saved for the pane


def regular_file(path):
    """Whether path is a regular file (or a link to one): only such a picture
    is read for a thumbnail (a pty or a pipe named [Image: /dev/ptmx] never
    answers, and every later picture of plasmashell waits on it for good)."""
    try:
        return stat.S_ISREG(os.stat(path).st_mode)
    except (OSError, ValueError):
        return False


def file_pictures(items, looks):
    """items with only the pictures that are a regular file (as regular_file):
    looked at for the items sent, one stat each, none waited for (looks:
    made.Looks)."""
    named = [item for item in items if item.get("pictures")]
    if named:
        there = looks.run(lambda: [[p for p in item["pictures"] if looks.look(p)] for item in named])
        for item, pictures in zip(named, there):
            item["pictures"] = pictures
            if not pictures:
                del item["pictures"]
    return items


def pictures_here(items):
    """A host's chat names its pictures by their paths there, and the pane
    shows those that are pictures you pasted here, in Talpy Den's folder of
    them under the same path (each item's "here"): no other file of this
    computer's, whatever the host names."""
    import remote
    folder = str(td.images_dir(Path.home()))
    for item in items if isinstance(items, list) else []:
        if isinstance(item, dict):
            item.pop("here", None)
            if isinstance(item.get("pictures"), list):
                item["here"] = [p for p in item["pictures"] if isinstance(p, str) and os.path.dirname(p) == folder
                                and remote.PICTURE_NAME.match(os.path.basename(p)) and regular_file(p)]
    return items


def prompt_pictures(text, blocks, uid, folder):
    """The pictures a prompt of yours has, for the pane's thumbnails: the
    files it names ([Image: /path], a picture pasted in the pane), then
    those pasted into it in Claude's terminal or panel (its image blocks),
    each saved once in folder (td.images_dir, kept as long as the pane's own,
    IMAGES_KEEP_DAYS), named after its entry. folder None (an SSH host's
    chat): the files it names only (conversation keeps the regular files)."""
    out = []
    for path in PICTURE_NAMED.findall(text or ""):
        if path not in out:
            out.append(path)
    if folder is None:
        return out
    n = 0
    for c in blocks:
        if c.get("type") != "image":
            continue
        n += 1
        src = c.get("source") if isinstance(c.get("source"), dict) else {}
        ext, data = PICTURE_TYPES.get(src.get("media_type")), src.get("data")
        if src.get("type") != "base64" or ext is None or not isinstance(data, str) or len(data) > PICTURE_MAX * 4 // 3 + 4:
            continue
        path = Path(folder) / f"chat-{re.sub(r'[^0-9A-Za-z-]', '', str(uid))[:64]}-{n}{ext}"
        if not path.exists():
            try:
                picture = base64.b64decode(data, validate=True)
                with td.own_folder(path.parent.parent, path.parent.name):  # (yours alone: a screenshot can show anything)
                    td.write_atomic(path, picture, 0o600)
            except (ValueError, OSError):
                continue
        out.append(str(path))
    return out


def turn_end(wanted):
    """What follows how the turn ended (replies.TurnEnd), or None when nobody asks (Suggest
    replies off): nothing is followed, and replies.py isn't even read."""
    if not wanted:
        return None
    import replies   # (a module of its own: compiled once and kept, where this script is compiled at every call)
    return replies.TurnEnd()


COMMAND_TAGS = ("<command-", "<local-command-", "<bash-")   # (a command you ran, what it printed: commands.py)
UNKNOWN_COMMAND = ("Unknown command: /", "Unknown skill: /")


def commands_of(items, due, end):
    """What follows the commands you ran (commands.Commands), read only for a chat that has one."""
    import commands   # (a module of its own, as replies.py: compiled once and kept)
    return commands.Commands(items, due, end)


# How Claude Code 2.1.335 hands a subagent a message from the main chat (SendMessage while it works): a line of its
# own before the words
COORDINATOR_SAID = re.compile(r"^\s*The coordinator sent a message[^\n:]*:[ \t]*\n?")


def agent_said(e, uid, at, first):
    """An entry of a subagent's own transcript that is a message to it, as an item, else None: its task (its first
    prompt, the main chat's: "task"; first: none read yet, from its file's start; a fork's, the directive after
    Claude's rules for forks), a message of the main chat's (SendMessage: origin "coordinator"; a prompt that resumed
    it, which the main chat sends too: "from": "main"), or one you typed to it in Claude's terminal (origin "human":
    yours). Tool results, Claude Code's own reminders and notes aren't."""
    kind = e.get("type")
    origin = e.get("origin") if isinstance(e.get("origin"), dict) else {}
    if kind == "attachment":   # (a message queued while it works, taken in at its next step)
        a = e.get("attachment") if isinstance(e.get("attachment"), dict) else {}
        origin = a.get("origin") if isinstance(a.get("origin"), dict) else origin
        if a.get("type") != "queued_command" or origin.get("kind") not in ("coordinator", "human"):
            return None
        text = typed_text(a.get("prompt"))
    elif kind == "user" and not e.get("isCompactSummary"):
        msg, blocks = td.blocks_of(e)
        text = td.message_text(msg).strip()
        results = any(c.get("type") == "tool_result" for c in blocks)
        if td.FORK_BOILERPLATE_END in text and (first or e.get("parentUuid", "") is None):
            return {"kind": "you", "key": uid, "at": at, "task": True,
                    "text": clip(re.sub(r"^\s*Your directive:\s*", "", text.split(td.FORK_BOILERPLATE_END, 1)[1]).strip(), TEXT_CHARS, 10 ** 6)}
        if results or (e.get("isMeta") and origin.get("kind") not in ("coordinator", "human")):
            return None
        if text.startswith(INTERRUPTED):
            return None
        text = td.unmarked(text) if origin else td.your_words(text)
    else:
        return None
    if not text:
        return None
    item = {"kind": "you", "key": uid, "text": clip(text, TEXT_CHARS, 10 ** 6), "at": at}
    if origin.get("kind") == "human":
        return item
    if origin.get("kind") != "coordinator" and (first or e.get("parentUuid", "") is None):
        item["task"] = True
    else:
        item.update(text=clip(COORDINATOR_SAID.sub("", text, 1).strip() or text, TEXT_CHARS, 10 ** 6), **{"from": "main"})
    return item


def conversation_items(lines, pictures=None, ends=None, so_far=None, found=None, away=None, agent=False, from_start=False):
    """The pane's items from transcript lines (oldest first): {"kind": "you",
    "text"} for a prompt of yours (one sent while Claude works shows when you
    send it, not once Claude takes it in), {"kind": "claude", "text"} for Claude's
    reply (markdown), {"kind": "tool", "name", "line", "status":
    "ok"|"error"|"open", "input", "output", "summary" (what came of it, in a
    line), "diff" (an edit's: edit_lines)} for a tool call and {"kind":
    "note", "text"} for an interruption, a usage limit or a compaction;
    each with "at" (ms) and "key" (the same in the next answer, as long as
    the item is listed); a prompt of yours with pictures has "pictures"
    (their files: prompt_pictures, saved in the folder pictures). A
    question or a plan Claude asked has "asked" (asked_of), and your answer
    to it, or your note to a No, comes after it as yours (your_answer). A
    command you ran (/compact, !ls) is yours with "command" (commands.py:
    what it printed on it). A picture, a plan or a page a step made, or a file
    a reply names, comes right after it as {"kind": "made"} (made.py).
    Entries of subagents (sidechains) aren't in it. ends: a dict given gets
    how the last turn ended (replies.TurnEnd.result); so_far: one given gets
    Claude's turn so far ("turn": turns.TurnSoFar, also how full its context is);
    away: a turns.Away given follows what it did (Since you last looked).
    agent: the lines are a subagent's own transcript (all of them sidechains):
    the messages to it as agent_said makes them (its task, the main chat's),
    and the report it hands back (SubagentHandback) as {"kind": "claude",
    "report": True}, not a step; from_start: the lines begin at its file's
    start (what comes before its task is a fork's copy of the call that
    started it, not something it did)."""
    items, tools = [], {}
    task_due = agent and from_start   # (its first prompt, its task, not read yet)
    import turns   # (a module of its own, as replies.py: compiled once and kept)
    import made   # (the same)
    place = found is None   # (what Claude made: placed under its steps and replies at the end; found given: by the caller)
    found = made.Collector() if place else found
    ending = turn_end(ends is not None)
    end = turns.TurnSoFar(ending)
    # Messages sent while Claude works: the transcript has each one when it's
    # sent (queue-operation enqueue) and again once Claude takes it in, after
    # its next tool result (an attachment, queued_command), which can be long
    # after. waiting: those not taken in yet, listed last with "queued": True
    # (Claude's terminal shows them under the conversation, as queued); one
    # taken in goes where Claude took it, with the same key; taken: the ids of
    # those that were; due: those made the chat's own prompts (dequeue), in turn
    waiting, taken, due = [], set(), []
    ran = None   # the commands you ran in it (commands.Commands), once there's one

    def you(key, text, at, content):
        """A prompt of yours as an item (content: its message's, for the pictures in it)"""
        item = {"kind": "you", "key": key, "text": clip(text, TEXT_CHARS, 10 ** 6), "at": at}
        blocks = [c for c in content if isinstance(c, dict)] if isinstance(content, list) else []
        shown = prompt_pictures(text, blocks, key, pictures)
        if shown:
            item["pictures"] = shown
        return item

    def find_waiting(text):
        return next((w for w in waiting if same_text(w["text"], text)), None)

    for line in lines:
        if not PANE_LINE.search(line):
            continue
        try:
            e = json.loads(line)
        except (ValueError, RecursionError):
            continue
        if not isinstance(e, dict) or (e.get("isSidechain") and not agent):
            continue
        kind, at = e.get("type"), td.to_ms(e.get("timestamp"))
        uid = e["uuid"] if isinstance(e.get("uuid"), str) else f"{kind}-{at}-{len(items)}"
        if away is not None and away.first is None:
            away.entry(at)
        if agent:
            said = agent_said(e, uid, at, task_due)
            if said is not None:
                task_due = task_due and not said.get("task")
                items.append(said)
                continue
            if task_due and kind == "assistant":
                continue   # (a fork's copy of the call that started it)
            task_due = task_due and kind != "user"
        if kind == "queue-operation":
            op, text = e.get("operation"), typed_text(e.get("content"))
            if op == "enqueue" and text:
                waiting.append(you(f"queued-{at}", text, at, e.get("content")))
                if away is not None:   # (sent while Claude worked: you were there)
                    away.you(at)
            elif op == "remove" and text:
                item = find_waiting(text)
                if item is not None:
                    waiting.remove(item)
                    items.append(item)
                    taken.add(e.get("commandUuid"))
            elif op == "popAll":  # (back in your input box: not sent)
                for item in [w for w in waiting if not text or same_text(w["text"], text)]:
                    waiting.remove(item)
            elif op == "dequeue" and waiting:
                due.append(waiting.pop(0))  # (the next prompt is this one)
            continue
        if kind == "attachment":
            a = e.get("attachment")
            origin = a.get("origin") if isinstance(a, dict) else None
            if not isinstance(a, dict) or a.get("type") != "queued_command" or a.get("commandMode") != "prompt" \
                    or (isinstance(origin, dict) and origin.get("kind") != "human"):
                continue
            text = typed_text(a.get("prompt"))
            item = find_waiting(text) if text else None
            if item is not None:
                waiting.remove(item)
                items.append(item)
            elif text and a.get("source_uuid") not in taken:
                items.append(you(uid, text, at, a.get("prompt")))
            continue
        if kind == "system":
            sub, content = e.get("subtype"), e.get("content")
            if sub == "compact_boundary":
                items.append({"kind": "note", "key": uid, "text": "The conversation was compacted", "at": at})
                end.compacted()
            elif sub == "local_command" and isinstance(content, str):
                ran = ran or commands_of(items, due, end)
                ran.entry(content, uid, at)
            elif sub == "bridge_status" and isinstance(content, str) and content.strip():
                ran = ran or commands_of(items, due, end)   # (Remote Control connected: commands.Commands.bridge)
                ran.bridge(content.strip(), uid, at)
            elif sub == "informational" and isinstance(content, str) and content.startswith(UNKNOWN_COMMAND):
                ran = ran or commands_of(items, due, end)
                ran.unknown(content, uid, at)
            elif sub == "scheduled_task_fire":
                # (a wake-up Claude scheduled itself, ScheduleWakeup or /loop: its prompt isn't yours)
                said = e.get("prompt") if isinstance(e.get("prompt"), str) else ""
                items.append({"kind": "note", "key": uid, "at": at,
                              "text": "Claude woke itself up" + (": " + td.short_text(" ".join(said.split()), 120) if said.strip() else "")})
            continue
        msg, blocks = td.blocks_of(e)
        if kind == "user":
            if e.get("isMeta") and e.get("promptSource") == "system" and due \
                    and same_text(due[0]["text"], td.message_text(msg) if msg else ""):
                due.pop(0)   # (a wake-up's prompt, queued and taken in as Claude's own: not yours, not shown)
                continue
            if e.get("isCompactSummary") or e.get("isMeta"):
                continue
            results = [c for c in blocks if c.get("type") == "tool_result"]
            for c in results:
                end.tool_result(c.get("is_error"))
                if c.get("tool_use_id") in tools:
                    item, inp = tools.pop(c["tool_use_id"])
                    output = result_text(c)
                    item["status"] = "error" if c.get("is_error") else "ok"
                    item["output"] = clip(output)
                    item["summary"] = tool_summary(item["name"], inp, output, bool(c.get("is_error")))
                    if item["name"] in EDITS and c.get("is_error"):
                        item["diff"] = []
                    elif item["name"] in EDITS:  # (what came back is the entry's, when it has one result)
                        full = edit_lines(item["name"], inp, e.get("toolUseResult") if len(results) == 1 else None)
                        item["diff"] = capped(full)
                        if full:
                            item["summary"] = change_summary(item["name"], full, item["summary"])
                    if not c.get("is_error") and item["name"] in made.TOOLS:
                        found.step(item, inp, c, e.get("toolUseResult") if len(results) == 1 else None, output, e.get("cwd"))
                    if away is not None:
                        away.done(item["name"], inp, not c.get("is_error"), at, e.get("cwd"))
                    said = your_answer(item, e, output, bool(c.get("is_error")),
                                       e.get("toolUseResult") if len(results) == 1 else None)
                    if said is not None:
                        said["at"] = at
                        items.append(said)
            prompt = td.human_prompt(e)
            if prompt is not None:
                end.prompt(at)
                if away is not None:
                    away.you(at)
                if due:
                    shown = due.pop(0)
                    if same_text(shown["text"], prompt):
                        items.append(shown)   # (its key as it was while it waited)
                        continue
                    # (not what was sent: it was put together with others, this prompt shows them)
                items.append(you(uid, prompt, at, blocks))
                continue
            text = td.message_text(msg).strip()
            if text.startswith(INTERRUPTED):
                end.interrupted()
                items.append({"kind": "note", "key": uid, "text": "Interrupted", "at": at})
            elif text.startswith(COMMAND_TAGS):
                ran = ran or commands_of(items, due, end)
                ran.entry(text, uid, at)
            continue
        if kind != "assistant":
            continue
        end.assistant(e, msg, blocks)
        if e.get("isApiErrorMessage"):
            text = " ".join(td.message_text(msg).split())
            if text:
                items.append({"kind": "note", "key": uid, "text": td.short_text(text, 300), "at": at, "error": True})
            continue
        mid = msg.get("id") if isinstance(msg.get("id"), str) else None
        # (thinking shown as updates: a thinking block's text is a line Claude
        # Code writes while Claude thinks, summing it up; not Claude's reply,
        # it can tell what Claude means to do as if it were done. An item of
        # its own, "thinking", shown dimmed in italics as Claude Code's
        # terminal shows it (after ∴); thinking Claude keeps to itself comes
        # without text)
        updates = e.get("thinkingDisplay") == "updates"
        for c in blocks:
            thought = updates and c.get("type") == "thinking"
            said = c.get("text") if c.get("type") == "text" else c.get("thinking") if thought else None
            if isinstance(said, str) and said.strip():
                key = (mid or uid) + THOUGHT if thought else mid or uid
                last = items[-1] if items else None
                if last is not None and last["kind"] == "claude" and mid is not None and last["key"] == key:
                    last["text"] = clip(last["text"] + "\n\n" + said.strip(), TEXT_CHARS, 10 ** 6)
                else:
                    item = {"kind": "claude", "key": key, "text": clip(said.strip(), TEXT_CHARS, 10 ** 6), "at": at}
                    if thought:
                        item["thinking"] = True
                    elif away is not None:
                        away.reply(at, key)
                    items.append(item)
                    if not thought:   # (a thinking line names nothing Claude made)
                        found.reply(item, e.get("cwd"))
            elif agent and c.get("type") == "tool_use" and c.get("name") == "SubagentHandback" and isinstance(c.get("id"), str):
                said = c.get("input").get("message") if isinstance(c.get("input"), dict) else None
                if isinstance(said, str) and said.strip():   # (its report: what it hands back to the main chat)
                    items.append({"kind": "claude", "key": c["id"], "text": clip(said.strip(), TEXT_CHARS, 10 ** 6), "at": at, "report": True})
            elif c.get("type") == "tool_use" and isinstance(c.get("id"), str):
                end.steps += 1
                if away is not None:
                    away.step(at, c["id"])
                inp = c.get("input") if isinstance(c.get("input"), dict) else {}
                item = {"kind": "tool", "key": c["id"], "name": c.get("name") or "tool", "line": td.describe_tool(c),
                        "status": "open", "input": clip(tool_input_text(c)), "output": "", "summary": "", "at": at,
                        "diff": capped(edit_lines(c.get("name"), inp, None)) if c.get("name") in EDITS else []}
                if c.get("name") in (td.ASK_TOOL, td.PLAN_TOOL):
                    item["asked"] = asked_of(c["name"], inp)
                tools[c["id"]] = (item, inp)
                items.append(item)
    items.extend(due)  # (taken as prompts that aren't written yet)
    for item in waiting:  # (still queued: last, as Claude's terminal shows them)
        item["queued"] = True
        items.append(item)
    for item, inp in tools.values():  # (an edit not made yet: at the file's line numbers)
        path = inp.get("file_path")
        if item["name"] == "Edit" and isinstance(path, str) and path.startswith("/"):
            try:
                data = read_bytes(path) if os.path.getsize(path) < (2 << 20) else None
            except OSError:
                data = None
            if data is not None:
                item["diff"] = capped(edit_lines("Edit", inp, None, data.decode("utf-8", "replace")))
    if ends is not None:
        ends["ended"], ends["over"] = ending.result(bool(waiting or due))
        ends["reply"] = ending.reply
    if so_far is not None:
        so_far["turn"] = end
    return found.place(items) if place else items


def within_budget(items):
    """The edits' diffs cut to DIFF_BUDGET lines in all, the newest whole:
    an older one keeps its first DIFF_GLIMPSE lines (and says how many more)."""
    left = DIFF_BUDGET
    for item in reversed(items):
        diff = item.get("diff")
        if not diff:
            continue
        if len(diff) > left:
            keep = min(len(diff), max(left, DIFF_GLIMPSE))
            more = sum(1 for l in diff[keep:] if not l.startswith("@@"))
            item["diff"] = diff[:keep] + ([f"… ({more} more lines)"] if more else [])
        left = max(0, left - len(diff))
    return items


def tail_lines(path, size, nbytes):
    """The whole lines in the last nbytes of a file (its first, cut, one
    dropped), whether they start at the file's start, and where they do."""
    start = max(0, size - nbytes)
    with open(path, "rb") as f:
        f.seek(start)
        lines = f.read(min(size, nbytes)).split(b"\n")
    whole = size <= nbytes
    if not whole:
        start += len(lines[0]) + 1
        lines = lines[1:]
    return lines, whole, start


BEGAN_BYTES = 256 << 10   # (of a transcript's start: its first entries have no time, or a long prompt)


def began_at(path):
    """When a chat began (ms): the first time its transcript has; None: none in its first BEGAN_BYTES."""
    data = td.read_plain(path, BEGAN_BYTES, head=True) or b""
    hit = re.search(rb'"timestamp":\s*"([^"\\]{10,40})"', data)
    return td.to_ms(hit.group(1).decode("ascii", "replace")) if hit else None


REACH_ABOVE = 3  # items shown above a message --reach goes to


def reach_limit(limit, need):
    """The limit that shows need items: limit doubled as Show Earlier doubles
    it (so the next Show Earlier goes on from there), at most PANE_ITEMS_MAX."""
    n = max(limit, PANE_ITEMS)
    while n < need and n < PANE_ITEMS_MAX:
        n = min(PANE_ITEMS_MAX, n * 2)
    return n


def conversation(path, limit=PANE_ITEMS, pictures=None, ends=None, so_far=None, reach=None, away=None, agent=False,
                 catch_up=False, by_name=False):
    """(items, more) of a chat: its newest limit items (conversation_items,
    pasted pictures saved in pictures; ends: how its last turn ended; so_far:
    its turn so far, and where the lines read start, "start"), and whether
    there are older ones. reach: the key of a message to show (--reach): read
    back until it's there, the limit grown to show it (so_far "limit"), and
    so_far "reached": "here", "far" (more than PANE_ITEMS_MAX items back, or
    further than PANE_TAIL_MAX bytes) or "gone"; so_far "whole": whether
    it read the transcript from its start. away: a turns.Away, followed in
    what was read (conversation_items); catch_up: read back to where you
    left it (Away.since: the first item since and REACH_ABOVE above it
    shown, the limit grown as for reach, so_far "limit"), no further than
    PANE_ITEMS_MAX items: further back, Since you last looked's click goes
    there (Talpy Chat's past view). agent: path is a subagent's own
    transcript (conversation_items' agent), read no further back than
    AGENT_TAIL_MAX (more: its earlier steps aren't in it). by_name:
    made.Collector.placed's names."""
    size = path.stat().st_size
    nbytes = PANE_TAIL_BYTES
    furthest = AGENT_TAIL_MAX if agent else PANE_TAIL_MAX
    back = not catch_up   # (away: read back to where you left it, once)
    import made
    while True:
        lines, whole, start = tail_lines(path, size, nbytes)
        found = made.Collector(lambda: began_at(path))
        if away is not None:
            away.again()   # (read again from further back: followed again)
        items = conversation_items(lines, pictures, ends, so_far, found, away, agent, whole)
        if so_far is not None:
            so_far["start"], so_far["whole"] = start, whole
        if reach is not None:
            at = next((n for n, item in enumerate(items) if item.get("key") == reach), -1)
            if at < 0 and not whole and nbytes < PANE_TAIL_MAX:
                nbytes *= 4   # (as Show Earlier reads further back)
                continue
            need = len(items) - at + REACH_ABOVE
            reached = "here" if at >= 0 and need <= PANE_ITEMS_MAX else "far" if at >= 0 or not whole else "gone"
            if reached == "here":
                limit = reach_limit(limit, need)
            if so_far is not None:
                so_far.update(reached=reached, **({"limit": limit} if reached == "here" else {}))
            reach = None
        if away is not None and not back:
            # (where you left it, before what was read: further back, while there are fewer than the most it shows)
            since = away.since()
            if since > 0 and not whole and nbytes < furthest and len(items) < PANE_ITEMS_MAX + REACH_ABOVE \
                    and (away.first is None or away.first > since):
                nbytes *= 4
                continue
            key = away.first_key()
            at = next((n for n, item in enumerate(items) if item.get("key") == key), -1) if key else -1
            need = len(items) - at + REACH_ABOVE
            if at >= 0 and limit < need <= PANE_ITEMS_MAX:
                limit = reach_limit(limit, need)
                if so_far is not None:
                    so_far["limit"] = limit
            back = True
        if whole or len(items) > limit or nbytes >= furthest:
            # (what was made, placed in the items listed only: their replies alone are looked at)
            shown = found.place(items, max(0, len(items) - limit), by_name)
            return within_budget(file_pictures(shown, found.looks)), len(items) > limit or not whole
        nbytes *= 4


SLICE_BYTES = 512 << 10   # what a slice reads on each side of its message at first (grown 4 times over as needed)
SLICE_EDGE = 8   # items left out at a slice's edges in the middle of the file: a reply's next part, a step's result,
#                  may be past what was read


def key_needles(key):
    """What a message's key is found by in its transcript (bytes, quoted): its id as written there (a line's uuid,
    a reply's message id, a step's id; your answer to a question, its question's step id), or for one sent while
    Claude worked (queued-MS) the time it was sent, as Claude Code writes it: its first digits, to the ms (more
    may follow; the ms as read may be one short, td.to_ms's float), or on the second without any. None of them: a key
    that's none of these"""
    if key.startswith("queued-") and key[7:].isdigit():
        out = []
        for ms in (int(key[7:]), int(key[7:]) + 1):
            second = time.strftime("%Y-%m-%dT%H:%M:%S", time.gmtime(ms // 1000))
            out += [f'"{second}.{ms % 1000:03d}'.encode()] + ([f'"{second}Z"'.encode()] if ms % 1000 == 0 else [])
        return out
    base = key[:-len("/answer")] if key.endswith("/answer") else key[:-len(THOUGHT)] if key.endswith(THOUGHT) else key
    if not base or any(c in base for c in '"\\\n') or len(base) > 200:
        return []
    return [('"' + base + '"').encode()]


def window_lines(path, size, lo, hi):
    """(lines, start, end) of the transcript from byte lo to byte hi, whole lines only: one cut at lo or hi left out
    (unless lo is the file's start, hi its end)"""
    lo, hi = max(0, lo), min(size, hi)
    with path.open("rb") as f:
        f.seek(lo)
        data = f.read(hi - lo)
    start, end = lo, hi
    if lo > 0:
        cut = data.find(b"\n")
        data = data[cut + 1:] if cut >= 0 else b""
        start = lo + (cut + 1 if cut >= 0 else hi - lo)
    if hi < size:
        cut = data.rfind(b"\n")
        data = data[:cut] if cut >= 0 else b""
        end = start + (cut if cut >= 0 else 0)
    return data.split(b"\n"), start, end


def conversation_slice(path, key, above, below, pictures=None, by_name=False):
    """(items, earlier, later) around the message keyed key, as the pane shows them (conversation_items): above items
    before it and below after it (fewer at the chat's start or end), and whether the chat has items before them
    (earlier) or after them (later). None: it isn't in the chat. Read around where its key is in the file, not from
    the end: as quick for a message 100 steps back as for one 100,000 steps back (Talpy Chat's past view: a bookmark
    further back than the newest PANE_ITEMS_MAX items, Show Earlier past them)"""
    import mmap
    import made
    needles = key_needles(key)
    size = path.stat().st_size
    if not needles or size == 0:
        return None
    with path.open("rb") as f, mmap.mmap(f.fileno(), 0, access=mmap.ACCESS_READ) as m:
        # (its own line is the first to name it: a later one names it as its parent, its result)
        at = next((n for n in (m.find(needle) for needle in needles) if n >= 0), -1)
        if at < 0:
            return None
        # (read from its line's own start and end: with a picture pasted in, one line may be longer than what's read)
        begins, ends = m.rfind(b"\n", 0, at) + 1, m.find(b"\n", at)
    back = ahead = SLICE_BYTES
    while True:
        lines, start, end = window_lines(path, size, begins - back, (ends if ends >= 0 else size) + ahead)
        found = made.Collector(lambda: began_at(path))
        items = conversation_items(lines, pictures, None, {}, found, None, False, start == 0)
        n = next((i for i, item in enumerate(items) if item.get("key") == key), -1)
        if n < 0:   # (its whole line was read: no item of it, none further either)
            return None
        first, last = (SLICE_EDGE if start > 0 else 0), len(items) - (SLICE_EDGE if end < size else 0)
        short_back = start > 0 and n - first < above and back < PANE_TAIL_MAX
        short_ahead = end < size and last - 1 - n < below and ahead < PANE_TAIL_MAX
        if not (short_back or short_ahead):
            break
        back, ahead = back * 4 if short_back else back, ahead * 4 if short_ahead else ahead
    if not first <= n < last:
        return None
    lo, hi = max(first, n - above), min(last, n + below + 1)
    shown = found.place(items[:hi], lo, by_name)
    return within_budget(file_pictures(shown, found.looks)), lo > 0 or start > 0, hi < len(items) or end < size


def stamp_of(path):
    st = path.stat()
    return f"{st.st_size}:{st.st_mtime_ns}"


WAIT_MAX_S = 55  # (the pane gives up on a run after 70 s, hub/Exec.qml's staleMs, VS Code after 70 s)
WAIT_GATHER_S = 0.04  # after a change: what Claude writes with it (a prompt and its attachments)
# inotify: IN_MODIFY | IN_ATTRIB | IN_CLOSE_WRITE | IN_DELETE_SELF | IN_MOVE_SELF (a line added, the file
# replaced or moved: Claude moves a chat's transcript when it goes into a worktree)
WAIT_MASK = 0x2 | 0x4 | 0x8 | 0x400 | 0x800


def wait_for_change(path, stamp, seconds, clock=time.time, look=stamp_of):
    """Wait up to seconds for the transcript at path to be other than stamp
    (look: stamp_of, or what else the answer depends on with it): whether it
    is. inotify on the file (elsewhere: a look every half second), and a look
    every second; it ends as soon as whoever started it is gone."""
    import live  # (its Watch: the same inotify the widget's watcher uses)
    watch = live.Watch([str(path)], WAIT_MASK)  # (watching first: nothing between the look and the wait is missed)
    parent, end = os.getppid(), clock() + max(0.0, seconds)
    try:
        while True:
            try:
                if look(path) != stamp:
                    return True
            except OSError:
                return True  # (gone: the read says so)
            left = end - clock()
            if left <= 0 or os.getppid() != parent:
                return False
            if watch.wait(min(left, 1.0)):
                time.sleep(WAIT_GATHER_S)
                watch.drain()
    finally:
        watch.close()


def find_transcript(home, extra_dirs, chat_id, profile_key=None):
    """(profile, transcript) of a chat: under the profile named first, else any that has it."""
    profiles = td.discover_profiles(home, extra_dirs)
    ordered = sorted(profiles, key=lambda p: not (profile_key and td.matches_profile(p, profile_key)))
    for p in ordered:
        path = td.transcript_path(p, chat_id)
        if path is not None:
            return p, path
    return None, None


def goes_on_with(home, extra_dirs, chat_id, profile_key):
    """The profile a message to a chat goes to: the one it was moved to
    since a window or a queued message named profile_key (td.account_of),
    else profile_key."""
    profiles = td.discover_profiles(home, extra_dirs)
    named = next((p for p in profiles if td.matches_profile(p, profile_key)), None)
    profile = td.account_of(home, profiles, chat_id, named)
    return profile_key if profile is named else profile.key


def chat_conversation(home, extra_dirs, chat_id, profile_key=None, limit=PANE_ITEMS, if_changed=None, wait=0, pictures=None,
                      suggest=False, reach=None, away=None, marks=None, catch_up=False, by_name=False):
    """--conversation. "options": the model and effort it uses now
    (chatpick.options_now). "context": how full its context is (turns.context_left),
    "turn": Claude's turn so far, while it's going on (turns.TurnSoFar.now:
    the start of a long one kept in the cache folder's turns/). "shells": the
    shells it runs in the background now (shells.running). suggest (Suggest
    replies on): how its last turn ended, "ended" and "over"
    (replies.TurnEnd.result), the question it ends with as chips, "asks"
    (replies.asks_of), and Claude's own predicted reply to it, "predicted"
    (predicted_reply: its background job writes it a few seconds after the
    turn's end, so the stamp says whether there is one). reach: the key of a
    message to show, if_changed not looked at (conversation): the answer has
    "limit" (the stamp's), "reach" and "reached". away (--away: a window that
    shows it again, or for the first time): when one last showed it (ms, 0:
    never); the answer has what it did since, "away" (turns.Away.result,
    None: nothing to tell). marks(): what its side questions and bookmarks
    are here (talpy_den.marks_stamp), in its stamp: one changed in another
    window (VS Code's) is a change too, the chat as it was."""
    if not td.valid_id(chat_id):
        return {"ok": False, "message": f"Not a chat: {chat_id}"}
    profile, path = find_transcript(home, extra_dirs, chat_id, profile_key)
    if path is None:
        return {"ok": False, "missing": True, "message": NO_CHAT}
    import chatpick

    def look(path):
        said = predicted_reply(chatpick.job_record(profile, chat_id)) if suggest else None
        return stamp_of(path) + (f"~{zlib.crc32(said.encode('utf-8')):08x}" if said else "") \
            + (f"~m{marks()}" if marks is not None else "")
    stamp = look(path)
    if if_changed and not reach and if_changed == f"{stamp}/{limit}":
        if not (wait > 0 and wait_for_change(path, stamp, min(wait, WAIT_MAX_S), look=look)):
            return {"ok": True, "unchanged": True}
        if not path.exists():  # (moved: where it is now)
            profile, path = find_transcript(home, extra_dirs, chat_id, profile_key)
        try:
            stamp = look(path)  # (before it's read: what's written meanwhile is a change the next time)
        except (OSError, AttributeError):
            return {"ok": False, "missing": True, "message": NO_CHAT}
    import turns
    ends, so_far = {} if suggest or away is not None else None, {}
    gone = turns.Away(away) if away is not None else None
    items, more = conversation(path, max(1, min(PANE_ITEMS_MAX, limit)), pictures, ends, so_far, reach or None, gone,
                               catch_up=catch_up and gone is not None, by_name=by_name)
    limit = so_far.get("limit", limit)   # (grown to show what --reach goes to, or where you left it: --catch-up)
    name, cwd, _ = td.read_chat_info(path, path.stat().st_size)
    peek = td.chat_peek(path) or {}
    turn = so_far["turn"]
    told, compact = turns.status_window(home, profile, chat_id, turn.model) if isinstance(turn.usage, dict) else (None, None)
    result = {"ok": True, "chatId": chat_id, "profileDir": profile.key, "name": name, "cwd": cwd or td.chat_folder(path) or "",
              "items": items, "more": more, "stamp": f"{stamp}/{limit}", "mode": peek.get("mode"),
              "recap": peek.get("recap"),   # (Claude's own recap, written when you came back to it: Since you last looked shows it)
              "permission": td.pending_permission(path, cwd),
              "context": turns.context_left(turn.usage, turn.model, lambda: told, compact),
              "turn": turn.now(path, so_far["start"], td.cache_dir(home) / "turns" / f"{chat_id}.json")}
    record = chatpick.job_record(profile, chat_id)   # (what /model and /effort's lists mark as what it uses now)
    shared = td.discover_profiles(home, extra_dirs) if td.linked(path) else ()   # (it's on several accounts)
    result["options"] = chatpick.options_now(home, profile, chat_id, bool(peek.get("ultracode")), record, shared)
    import shells   # (what it runs in the background now: its working line says so)
    result["shells"] = shells.running(home, profile, chat_id, path, record)
    if reach:   # (the front end takes the limit before the stamp: an answer read for another limit isn't taken)
        result.update(limit=limit, reach=reach, reached=so_far.get("reached"))
    if catch_up and away is not None:   # (for the windows that showed it again, likewise)
        result["limit"] = limit
    if gone is not None:
        if not gone.prompt and so_far.get("start"):   # (your message further back than what was read: a long turn's)
            before = turns.turn_before(path, so_far["start"], td.cache_dir(home) / "turns" / f"{chat_id}.json")
            if before:
                gone.before(*before)
        # (what it waits for: a question its turn ended with; a prompt it waits on, the front ends know
        # from its row's state, as their ask box does: "permission" is any step not done yet)
        asks = "question" if ends.get("ended") == "asked" else ""
        result["away"] = gone.result(int(time.time() * 1000), so_far.get("whole", True), asks)
    if suggest:
        import replies
        ended = ends.get("ended")
        result.update(ended=ended, over=bool(ends.get("over")), asks=replies.asks_of(ends.get("reply")) if ended == "asked" else None,
                      predicted=predicted_reply(record) if ended == "asked" else None)
    return result


def chat_slice(home, extra_dirs, chat_id, profile_key, key, above, below, pictures=None, by_name=False):
    """--conversation CHAT --slice KEY: the items around the message keyed KEY (conversation_slice), read once for
    Talpy Chat's past view: {"ok", "chatId", "key", "found": whether it's in the chat, "items", "earlier", "later"}.
    None of the chat's extras: those come with its newest part, read as ever"""
    if not td.valid_id(chat_id):
        return {"ok": False, "message": f"Not a chat: {chat_id}"}
    _, path = find_transcript(home, extra_dirs, chat_id, profile_key)
    if path is None:
        return {"ok": False, "missing": True, "message": NO_CHAT}
    got = conversation_slice(path, key, max(0, min(PANE_ITEMS_MAX, above)), max(0, min(PANE_ITEMS_MAX, below)), pictures, by_name)
    if got is None:
        return {"ok": True, "chatId": chat_id, "key": key, "found": False}
    items, earlier, later = got
    return {"ok": True, "chatId": chat_id, "key": key, "found": True, "items": items, "earlier": earlier, "later": later}


NO_AGENT = "Can't find that agent's transcript"


def agent_conversation(home, extra_dirs, chat_id, agent_id, profile_key=None, limit=PANE_ITEMS, if_changed=None, wait=0):
    """--conversation CHAT --agent ID: a subagent's own conversation (a workflow's agent's too), as a chat's is read
    (conversation, its newest limit items, the tail of its file: one can reach 12 MB), with its task, the main chat's
    messages and its report as conversation_items' agent says; "agent": what its meta file and its file's end say of
    it ({"description", "name", "type", "model", "status": td.agent_status's, "activity", "finished": Claude Code
    says it is, "started" (ms, when its file was read from its start), "updated"}). The stamp is its file's and
    whether it finished (if_changed and wait as a chat's: --wait watches its file). None of a chat's extras: the
    options, shells, permission, recap, context, turn, away, bookmarks and side questions are the main chat's."""
    profile, path = td.find_agent_transcript(td.discover_profiles(home, extra_dirs), chat_id, agent_id, profile_key)
    if path is None:
        return {"ok": False, "missing": True, "message": NO_AGENT}
    meta_path = path.with_name(f"agent-{agent_id}.meta.json")
    # (one that waits for its background shells: their ends may be in its chat's transcript alone)
    chat = path.parent.parent if path.parent.name == "subagents" else None
    main = chat.parent / f"{chat.name}.jsonl" if chat is not None else None
    ends_kept = td.cache_dir(home) / "shells" / f"{chat.name}.ends.json" if chat is not None else None
    waited = (if_changed or "").split("/")[0].partition("~w:")[2]
    waited = [w for w in waited.split(".") if w] if main is not None else []

    def meta():
        m = td.read_json(meta_path)
        return m if isinstance(m, dict) else {}

    def look(p):
        said = stamp_of(p) + ("~f" if meta().get("finished") is True else "")
        if waited:   # (it waited for these: the ones still open, as its chat's transcript says)
            ends = td.shell_ends(main, ends_kept)
            said += "~w:" + ".".join(w for w in waited if w not in ends)
        return said
    try:
        stamp = look(path)
    except OSError:
        return {"ok": False, "missing": True, "message": NO_AGENT}
    if if_changed and if_changed == f"{stamp}/{limit}":
        if not (wait > 0 and wait_for_change(path, stamp, min(wait, WAIT_MAX_S), look=look)):
            return {"ok": True, "unchanged": True}
        try:
            stamp = look(path)  # (before it's read: what's written meanwhile is a change the next time)
        except OSError:
            return {"ok": False, "missing": True, "message": NO_AGENT}
    m = meta()
    finished = m.get("finished") is True
    so_far = {}
    items, more = conversation(path, max(1, min(PANE_ITEMS_MAX, limit)), None, None, so_far, agent=True)
    status, activity, updated, recent, _ = td.agent_status(path, finished)
    waits = td.agent_shells(path) if status == "done" and main is not None else []
    if waits:   # (it ended its turn while what it runs in the background still runs in its chat: at work, as its row says)
        import shells
        entry = shells.live_entry(profile, chat_id)
        waits = td.shells_waited_for(waits, main, ends_kept, td.to_ms(entry.get("startedAt")) or None) if entry else []
        if waits:
            status, activity = "running", td.waiting_text(waits)
    # (its stamp names them: the next look asks whether they still run)
    stamp = stamp.partition("~w:")[0] + ("~w:" + ".".join(w["id"] for w in waits) if waits else "")
    if status == "done" and not any(it.get("report") for it in items):   # (it ended its turn: its last words, its report)
        last = next((it for it in reversed(items) if it["kind"] == "claude" and not it.get("thinking")), None)
        if last is not None:
            last["report"] = True
    started = items[0].get("at") if items and so_far.get("whole") else None
    return {"ok": True, "chatId": chat_id, "agentId": agent_id, "profileDir": profile.key, "items": items, "more": more,
            "stamp": f"{stamp}/{limit}",
            "agent": {"description": td.short_text(m.get("description") or "", 80),
                      "name": m.get("name") if isinstance(m.get("name"), str) else "",
                      "type": str(m.get("agentType") or "agent"), "model": td.transcript_model(recent), "status": status,
                      "activity": activity, "finished": finished, "started": started, "updated": updated}}


PREDICTED_CHARS = 300


def predicted_reply(record):
    """Claude's predicted reply to what its background chat asks you (its
    job's suggestedReply: PREDICT_ENV), while it waits for it (tempo
    "blocked", not a permission prompt), or None; never a shell command
    or a command (replies.is_reply: its chip sends it with a click)."""
    said = record.get("suggestedReply") if isinstance(record, dict) else None
    if not isinstance(said, str) or not said.strip() or record.get("tempo") != "blocked" or record.get("block"):
        return None
    import replies
    if not replies.is_reply(said):
        return None
    return " ".join(said.split())[:PREDICTED_CHARS]


# ---------------------------------------------------------------- permission requests the hook relays

DECISIONS = ("allow", "always", "deny", "answer")
PLAN_DECISIONS = ("approve", "approve-edits", "keep")   # a plan's (ExitPlanMode)


def answer_text(values, multi):
    """One question's answer as Claude's dialog sends it: the option chosen
    (or what you typed); several, comma-separated (one with ", " or a quote
    in it quoted, as Claude quotes it)."""
    values = [v.strip() for v in values if isinstance(v, str) and v.strip()]
    if not multi:
        return values[0] if values else ""
    return ", ".join(json.dumps(v, ensure_ascii=False) if ", " in v or '"' in v else v for v in values)


def question_answers(inp, answers):
    """{question: answer text} for the AskUserQuestion call inp, from
    answers {question: [labels or text]}: the questions it asks only."""
    out = {}
    for q in td.question_view(inp):
        given = answers.get(q["question"]) if isinstance(answers, dict) else None
        text = answer_text(given if isinstance(given, list) else [given], q["multiSelect"])
        if text:
            out[q["question"]] = text
    return out


def decision_of(decision, note, suggestions, inp=None, answers=None):
    """The hook's answer to Claude (its "decision") for the widget's button
    (a question's: the call's input with the answers in it)."""
    question = isinstance(inp, dict) and answers is not None
    if decision == "deny":
        note = (note or "").strip()
        if note:  # (said as yours: Claude reads it in the tool's result)
            said = "didn't answer" if question else "denied this"
            return {"behavior": "deny", "message": f"The user {said} and said: {note}"}
        return {"behavior": "deny", "message": "The user didn't answer." if question else "The user denied this.",
                "interrupt": True}
    out = {"behavior": "allow"}
    if question:
        out["updatedInput"] = dict(inp, answers=answers)
    elif decision == "always" and td.always_allow(suggestions)[0]:
        out["updatedPermissions"] = td.always_allow(suggestions)[0]  # (what its label says: no more)
    return out


def plan_decision(decision, note, inp):
    """The hook's answer to a plan (ExitPlanMode): approve it (an allow
    with the call's input; accept edits from then on: a setMode), or keep
    planning with what to change (a deny: its message is the feedback)."""
    if decision == "keep":
        note = (note or "").strip()
        return {"behavior": "deny", "message": f"The user wants to keep planning and said: {note}" if note
                else "The user wants to keep planning: don't start yet, work more on the plan and present it again."}
    out = {"behavior": "allow", "updatedInput": dict(inp)}
    if decision == "approve-edits":
        out["updatedPermissions"] = [{"type": "setMode", "mode": "acceptEdits", "destination": "session"}]
    return out


NOT_ASKING = "It isn't asking anymore: answered in the chat or another window"
ANSWERED_ELSEWHERE = "It was just answered from another window"


def answer_file(path, answer):
    """Write a request's answer, the first one only (two windows, Plasma's
    and VS Code's, answering one prompt a moment apart: the second gets
    False, not "Allowed" when it was denied). Linked into place in one go
    (td.write_atomic new: the hook never reads half an answer, which it
    would remove); where the folder takes no hard links (some FUSE or
    shared-folder homes), replaced as before."""
    data = json.dumps(answer, separators=(",", ":")).encode("utf-8")
    try:
        td.write_atomic(path, data, mode=0o600, new=True)
    except FileExistsError:
        return False
    except OSError as exc:
        import errno
        if exc.errno not in (errno.EPERM, errno.ENOTSUP, errno.EOPNOTSUPP, errno.EXDEV, errno.EMLINK):
            raise
        if path.exists():
            return False
        td.write_atomic(path, data, mode=0o600)
    return True


TAKE_WAIT_S = 5   # how long its hook, which looks every 0.3 s, may take over an answer


def taken_back(request, answer):
    """An answer its hook didn't take in time (its file, and the request's), taken back: True, the hook doesn't give it any
    more; False, it gave it meanwhile; None, nobody knows, as it may have been reading it just then."""
    try:
        answer.unlink()
    except FileNotFoundError:
        return request.exists()   # (once it gave an answer it removes the request, then that; one it can't read, that alone)
    except OSError:
        return None
    grace = time.time() + 0.3
    while request.exists():
        if time.time() > grace:
            return True
        time.sleep(0.05)
    return None


def answer_request(cache_root, request_id, decision, note="", answers=None, old=False):
    """Answer a relayed request: (ok, message); ok None: nobody knows
    whether its hook gave it (taken_back). A question takes "answer"
    (answers: {question: [labels or text]}) or "deny". One that's gone:
    (False, NOT_ASKING); one its chat asked again after: (False, ASKS_ELSE);
    one another window answered first: (False, ANSWERED_ELSEWHERE). old: an
    SSH host's run (td.request_dirs: an older hook's folder too)."""
    if decision not in DECISIONS + PLAN_DECISIONS:
        return False, f"Not an answer: {decision}"
    if not re.fullmatch(r"[0-9]+-[0-9a-f]{8}", request_id or ""):
        return False, f"Not a request: {request_id}"
    folder = next((d for d in td.request_dirs(cache_root, old) if os.path.isfile(d / (request_id + ".json"))),
                  td.requests_dir(cache_root))  # (where its hook waits for the answer)
    req = td.read_json(folder / (request_id + ".json"))
    if not isinstance(req, dict) or not td.pid_alive(req.get("hookPid")):
        return False, NOT_ASKING
    now = td.permission_requests(cache_root, old=old).get((req.get("sessionId"), req.get("pid")))
    if now is not None and now.get("id") != request_id:
        return False, ASKS_ELSE   # (it asked again since: that one was answered in the chat)
    inp, given = None, None
    plan = req.get("tool") == td.PLAN_TOOL
    if plan != (decision in PLAN_DECISIONS) and not (plan and decision == "deny"):
        return False, "Approve the plan or keep planning" if plan else "It asks for a permission, not about a plan"
    if plan:
        inp = req.get("input") if isinstance(req.get("input"), dict) else {}
        answer = plan_decision("keep" if decision == "deny" else decision, note, inp)
    elif req.get("tool") == td.ASK_TOOL:
        inp = req.get("input") if isinstance(req.get("input"), dict) else {}
        if decision in ("allow", "always"):
            return False, "Choose your answers first"
        given = question_answers(inp, answers) if decision == "answer" else {}
        if decision == "answer" and not given:
            return False, "Choose your answers first"
    elif decision == "answer":
        return False, "It asks for a permission, not a question"
    if not plan:
        answer = decision_of(decision, note, req.get("suggestions") or [], inp, given)
    answer_path = folder / (request_id + ".answer.json")
    if not answer_file(answer_path, answer):
        return False, ANSWERED_ELSEWHERE
    deadline = time.time() + TAKE_WAIT_S
    while (folder / (request_id + ".json")).exists() and time.time() < deadline:
        time.sleep(0.1)
    if (folder / (request_id + ".json")).exists():
        back = taken_back(folder / (request_id + ".json"), answer_path)
        if back:
            return False, "The chat didn't take the answer: answer it there"
        if back is None:
            return None, MAY_HAVE["--answer"].format(what="The chat didn't take the answer in time", there="")
    # (its hook takes the answer and removes it with the request; one still there came after the hook had
    # left: another window's answer, or the chat's own, came first)
    grace = time.time() + 0.3
    while answer_path.exists() and time.time() < grace:
        time.sleep(0.05)
    if answer_path.exists():
        try:
            answer_path.unlink()
        except OSError:
            pass
        return False, NOT_ASKING
    if plan:
        return True, {"approve": "Approved: it starts", "approve-edits": "Approved: it starts, accepting edits"}.get(
            decision, "It keeps planning" + (" with your note" if (note or "").strip() else ""))
    if inp is not None:
        return True, "Answered" if decision == "answer" else "Declined"
    return True, {"allow": "Allowed", "always": "Allowed, and from now on", "deny": "Denied"}[decision]


# ---------------------------------------------------------------- what the reply box offers

def chat_place(home, extra_dirs, chat_id, profile_key=None, cwd=None):
    """(profile, folder) of a chat, or (None, its error answer). chat_id "-"
    with cwd: a new chat's, in that folder on the profile profile_key."""
    if chat_id == "-" and cwd:
        profile = next((p for p in td.discover_profiles(home, extra_dirs) if td.matches_profile(p, profile_key)), None)
        if profile is None:
            return None, {"ok": False, "message": f"No Claude profile called {profile_key}"}
        return profile, os.path.expanduser(cwd)
    if not td.valid_id(chat_id):
        return None, {"ok": False, "message": f"Not a chat: {chat_id}"}
    profile, path = find_transcript(home, extra_dirs, chat_id, profile_key)
    if path is None:
        return None, {"ok": False, "message": NO_CHAT}
    _, cwd, _ = td.read_chat_info(path, path.stat().st_size)
    return profile, cwd or td.chat_folder(path) or ""


def completions(home, extra_dirs, cache_root, chat_id, profile_key=None, cwd=None, remote=False):
    """What the reply box offers (--complete: commands.completions). chat_id "-"
    with cwd and no profile named: any agent's chat in that folder, your
    prompts there from the accounts you don't hide (folder_completions)."""
    import commands   # (a module of its own, as replies.py: compiled once and kept)
    if chat_id == "-" and cwd and not profile_key:
        profiles = td.discover_profiles(home, extra_dirs)
        return commands.folder_completions(td.shown_profiles(profiles, cache_root) if profiles else [], os.path.expanduser(cwd), remote)
    profile, place = chat_place(home, extra_dirs, chat_id, profile_key, cwd)
    if profile is None:
        return place
    path = td.transcript_path(profile, chat_id) if chat_id != "-" else None
    return commands.completions(profile, place, td.start_folder(path) if path is not None else None)


def chat_replies(home, extra_dirs, cache_root, chat_id, profile_key=None, cwd=None, now=None):
    """--replies: your usual replies for a chat (replies.usual_replies), from the
    chats on its account. chat_id "-" with cwd: a new chat's, in that folder
    on the profile profile_key."""
    profile, cwd = chat_place(home, extra_dirs, chat_id, profile_key, cwd)
    if profile is None:
        return cwd
    import replies
    now = time.time() if now is None else now
    found = replies.usual_replies(replies.reply_history(cache_root, profile, now), now * 1000, replies.project_of(cwd),
                                  replies.hidden_replies(cache_root))
    return dict(ok=True, **found)


# ---------------------------------------------------------------- keyboard answers
#
# Two global shortcuts answer the oldest prompt a chat waits on (relayed by
# the hook): Allow Once (a plan: Approve) and Deny (a plan: Keep planning),
# then a note on screen says what was answered (Plasma's on-screen display,
# else a notification). --shortcuts on puts a desktop file with the two
# actions in ~/.local/share/kglobalaccel (Plasma loads those at login, and
# runs an action's command when its keys are pressed) and registers them
# with kglobalaccel right away over D-Bus, with Meta+Alt+Y and Meta+Alt+N
# where no other shortcut has them (else none: you pick them in System
# Settings → Shortcuts → Talpy Den). --shortcuts off takes them out.

SHORTCUTS_COMPONENT = "org.wzaielamri.talpyden.answers.desktop"
SHORTCUT_ACTIONS = (  # (action, its name, default keys, the same as Qt's key code)
    ("allow", "Allow the Oldest Prompt", "Meta+Alt+Y", 0x10000000 | 0x08000000 | 0x59),
    ("deny", "Deny the Oldest Prompt", "Meta+Alt+N", 0x10000000 | 0x08000000 | 0x4E),
)
KGLOBALACCEL = ("--dest", "org.kde.kglobalaccel", "--object-path", "/kglobalaccel")


PROMPT_SETTLE_MS = 2000   # a prompt there for less than this isn't one a key answers: you may not have seen it yet


def chat_waits(profiles, req):
    """The session file of the chat of a relayed request while it waits for
    you, as (it, its Claude folder), else None: the one of its Claude
    (sessions/<pid>.json in its transcript's Claude folder, else a
    profile's) says "waiting", as the hook reads it. Answered in the chat,
    its hook leaves only a moment later."""
    pid = req.get("pid")
    if not isinstance(pid, int) or isinstance(pid, bool) or pid <= 1:
        return None
    transcript = req.get("transcript")
    # (<Claude folder>/projects/<project>/<chat>.jsonl: also a folder no profile names, an extra one of VS Code's)
    own = [Path(transcript).parent.parent.parent] if isinstance(transcript, str) and transcript.endswith(".jsonl") else []
    for folders in (lambda: own, lambda: [p.path for p in profiles()]):
        for folder in folders():
            entry = td.read_json(folder / "sessions" / f"{pid}.json")
            if isinstance(entry, dict):
                return (entry, folder) if entry.get("status") == "waiting" else None
    return None


def put_aside(holds, req, waits, now_ms):
    """Whether you put the chat of a relayed request aside (Snooze, Mark as
    done: holds, td.held_chats's) and that holds still: a prompt it asked
    since is a new one, which its row shows as needing you again, and a
    snooze ends by its time. waits: chat_waits's. The chat goes by its
    session's id, its transcript's, or those of its background job, which
    may have gone on in another conversation."""
    entry, folder = waits
    job = td.read_json(folder / "jobs" / entry["jobId"] / "state.json") if td.valid_id(entry.get("jobId") or "") else None
    job = job if isinstance(job, dict) else {}
    transcript = req.get("transcript")
    ids = (req.get("sessionId"), entry.get("sessionId"), job.get("sessionId"), job.get("resumeSessionId"),
           Path(transcript).stem if isinstance(transcript, str) else None)
    for hold in [holds[i] for i in ids if isinstance(i, str) and i in holds]:
        over = hold["kind"] == "snooze" and hold["until"] is not None and now_ms >= hold["until"]
        if not over and (req.get("at") or 0) <= hold["at"]:
            return True
    return False


def oldest_request(cache_root, home=None, extra_dirs=(), now_ms=None, before=None, skip=()):
    """The oldest relayed request a key can answer, and why there's none:
    (request, ""), else (None, "question": a question waits, which takes
    answers; "young": one came less than PROMPT_SETTLE_MS ago; or ""). Not
    one whose chat doesn't wait for it any more (chat_waits: answered in its
    chat, its hook still there), nor one that just came: the prompt you
    looked at may have been answered a moment before, and a key never
    answers one you haven't seen; nor one of a chat you put aside
    (put_aside; skip: the requests the caller's own list says are). before:
    only one asked before that time (another agent's prompt has waited since
    then)."""
    now_ms = int(time.time() * 1000) if now_ms is None else now_ms
    requests = list(td.permission_requests(cache_root, now_ms).values())
    usable = [r for r in requests if r.get("tool") != td.ASK_TOOL]
    question = len(usable) < len(requests)
    found = []

    def profiles():   # (read once, when a request's own Claude folder doesn't have its session)
        if not found:
            found.append(td.discover_profiles(Path.home() if home is None else Path(home), extra_dirs))
        return found[0]
    waits = [(r, chat_waits(profiles, r)) for r in usable if r.get("id") not in skip]
    holds = td.held_chats(td.marked_chats(cache_root)) if any(w for _, w in waits) else {}
    usable = [r for r, w in waits if w and not (holds and put_aside(holds, r, w, now_ms))]
    if before is not None:
        usable = [r for r in usable if (r.get("at") or 0) < before]
    settled = [r for r in usable if now_ms - (r.get("at") or 0) >= PROMPT_SETTLE_MS]
    if settled:
        return min(settled, key=lambda r: r.get("at") or 0), ""
    return None, "young" if usable else "question" if question else ""


def chat_name(req):
    path = req.get("transcript")
    try:
        name, _, _ = td.read_chat_info(Path(path), Path(path).stat().st_size) if isinstance(path, str) else ("", "", "")
    except (OSError, ValueError, TypeError):
        name = ""
    return name or "A chat"


def answer_oldest(cache_root, decision, home=None, extra_dirs=(), now_ms=None, before=None, skip=(), found=None):
    """Allow (a plan: approve) or deny (a plan: keep planning) the oldest
    prompt a key can answer (oldest_request): (ok, what to say), ok None
    as answer_request's. Every
    front end's keys come here (Plasma's and the app's Meta+Alt+Y / N, VS
    Code's Ctrl+Alt+Shift+Y / N). found, a list: the request it answers is
    added to it (none: no chat waits for one)."""
    if decision not in ("allow", "deny"):
        return False, f"Not an answer: {decision}"
    req, why = oldest_request(cache_root, home, extra_dirs, now_ms, before, skip)
    if req is not None and found is not None:
        found.append(req)
    if req is None:
        return False, {"young": "A prompt just came: look at it first",
                       "question": "A question waits: answer it in the panel"}.get(why, "No chat waits for a permission")
    plan = req.get("tool") == td.PLAN_TOOL
    ok, said = answer_request(cache_root, req["id"], ("approve" if decision == "allow" else "keep") if plan else decision)
    if ok is None:
        return None, f"{chat_name(req)}: {said}"
    if not ok:
        return False, said
    return True, f"{chat_name(req)}: {said} · {td.request_view(req)['line']}"


def show_note(text, ok):
    """A note on screen: Plasma's on-screen display, else a notification."""
    icon = "dialog-ok-apply" if ok else "dialog-information"
    gdbus = shutil.which("gdbus")
    tries = [[gdbus, "call", "--session", "--dest", "org.kde.plasmashell", "--object-path", "/org/kde/osdService",
              "--method", "org.kde.osdService.showText", icon, text]] if gdbus else []
    if shutil.which("notify-send"):
        tries.append(["notify-send", "--app-name=Talpy Den", f"--icon={icon}", "--expire-time=4000", "Talpy Den", text])
    for cmd in tries:
        try:
            if subprocess.run(cmd, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=5).returncode == 0:
                return True
        except (OSError, subprocess.TimeoutExpired):
            continue
    return False


def shortcuts_file(home):
    data = Path(os.environ.get("XDG_DATA_HOME") or home / ".local" / "share")
    return data / "kglobalaccel" / SHORTCUTS_COMPONENT


def desktop_quote(arg):
    """An argument of a desktop file's Exec (its quoting rules)."""
    if re.fullmatch(r"[\w@%+=:,./-]+", arg):
        return arg
    return '"' + re.sub(r'(["`$\\])', r"\\\1", arg) + '"'


def shortcuts_desktop(script, free=None):
    """The desktop file with the two actions (script: this pane.py); keys
    only for the actions in free (None: all)."""
    run = lambda action: " ".join(desktop_quote(a) for a in ("python3", "-I", str(script), "--oldest", action, "--osd"))
    lines = ["[Desktop Entry]", "Type=Application", "Name=Talpy Den",
             "Comment=Answer the oldest permission prompt of your Claude chats", "Icon=dialog-question", "NoDisplay=true",
             "Exec=true", "Actions=" + "".join(a + ";" for a, _, _, _ in SHORTCUT_ACTIONS), ""]
    for action, name, keys, _ in SHORTCUT_ACTIONS:
        given = keys if free is None or action in free else ""
        lines += [f"[Desktop Action {action}]", f"Name={name}", f"Exec={run(action)}", f"X-KDE-Shortcuts={given}", ""]
    return "\n".join(lines)


def kglobalaccel(method, *args):
    """Call kglobalaccel over D-Bus: (ok, its answer)."""
    gdbus = shutil.which("gdbus")
    if gdbus is None:
        return False, "gdbus isn't installed"
    try:
        r = subprocess.run([gdbus, "call", "--session", *KGLOBALACCEL, "--method", "org.kde.KGlobalAccel." + method, *args],
                           stdout=subprocess.PIPE, stderr=subprocess.PIPE, timeout=10)
    except (OSError, subprocess.TimeoutExpired) as exc:
        return False, str(exc)
    return r.returncode == 0, (r.stdout if r.returncode == 0 else r.stderr).decode(errors="replace").strip()


def gv_strings(items):
    return "[" + ", ".join(json.dumps(i) for i in items) + "]"


def key_owners(code):
    """The components that have key code (Qt's) as a global shortcut, or None
    (kglobalaccel didn't answer)."""
    ok, out = kglobalaccel("getGlobalShortcutsByKey", str(code))
    return re.findall(r"\('([^']*)'", out) if ok else None


def shortcuts(home, on, script=None):
    """Keyboard answers on or off (or, on None, whether they're on): (ok, message)."""
    path = shortcuts_file(home)
    if on is None:
        return True, "on" if path.is_file() else "off"
    if not on:
        for action, _, _, _ in SHORTCUT_ACTIONS:
            kglobalaccel("unregister", json.dumps(SHORTCUTS_COMPONENT), json.dumps(action))
        try:
            path.unlink()
        except FileNotFoundError:
            pass
        return True, "Keyboard answers are off"
    # (a key another shortcut has stays its: that action gets none)
    owners = {action: key_owners(code) for action, _, _, code in SHORTCUT_ACTIONS}
    free = {a for a, o in owners.items() if not o or set(o) <= {SHORTCUTS_COMPONENT}}
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_name(path.name + ".tmp")
    tmp.write_text(shortcuts_desktop(script or Path(__file__).resolve(), free), encoding="utf-8")
    os.replace(tmp, path)
    for action, name, keys, code in SHORTCUT_ACTIONS:
        ids = gv_strings([SHORTCUTS_COMPONENT, action, "Talpy Den", name])
        ok, out = kglobalaccel("doRegister", ids)
        if not ok:
            return True, "Keyboard answers are set up for your next login (Plasma's shortcuts didn't answer: " + out + ")"
        keys_now = f"[([{code}],)]" if action in free else "@a(ai) []"
        kglobalaccel("setShortcutKeys", ids, keys_now, "1")   # (its default)
        kglobalaccel("setShortcutKeys", ids, keys_now, "6")   # (and now: SetPresent, NoAutoloading)
    taken = [keys for action, _, keys, _ in SHORTCUT_ACTIONS if action not in free]
    if taken:
        return True, ("Keyboard answers are on; " + " and ".join(taken) + (" is" if len(taken) == 1 else " are")
                      + " another shortcut's: pick yours in System Settings → Shortcuts → Talpy Den")
    return True, "Keyboard answers are on: Meta+Alt+Y allows the oldest prompt, Meta+Alt+N denies it"


# ---------------------------------------------------------------- answering in tmux with keys

def tmux_base(entry):
    tmux = shutil.which("tmux", path=os.pathsep.join([os.environ.get("PATH", ""), "/usr/bin", "/usr/local/bin", "/bin"]))
    pane = entry.get("tmux") if isinstance(entry, dict) else None
    if tmux is None or not isinstance(pane, str) or not pane:
        return None, None
    socket = td.tmux_socket(entry["pid"])
    target = pane.rsplit(".", 1)[-1] if "." in pane else pane  # its pane id, e.g. %3
    return [tmux, *(["-S", socket] if socket else [])], target


def tmux_run(base, args, data=None):
    try:
        r = subprocess.run(base + args, input=data, stdout=subprocess.PIPE, stderr=subprocess.PIPE, timeout=10)
    except (OSError, subprocess.TimeoutExpired) as exc:
        return False, td.tmux_failed(exc)
    if r.returncode != 0:
        return False, td.tmux_failed(r.stderr.decode(errors="replace").strip() or f"exit {r.returncode}")
    return True, r.stdout.decode(errors="replace")


_pastes = [0]
TYPED_OUT = re.compile("[\x00-\x08\x0b-\x1f\x7f-\x9f]")


def as_typed(text):
    """text to paste into a chat's terminal: its control characters left out
    (but tabs and new lines; a CR is one), so nothing in it ends the paste
    early and presses keys (an ESC[201~ in a plan's line, then Ctrl+C and a
    !command); a blank behind a backslash at its end, where Claude takes an
    Enter for a new line; as VS Code's asPaste"""
    typed = TYPED_OUT.sub("", text.replace("\r\n", "\n").replace("\r", "\n"))
    return typed + " " if typed.endswith("\\") else typed


ASKING = "It's asking you something: answer that first"
# (with words in its prompt, Claude's dialog takes an answer only once they're sent or cleared: 2.1.358)
ASKS_FIRST = "It's asking you something now, and your message waits in its prompt, unsent: send or clear it at your computer, then answer"
DIALOG_QUESTION = re.compile(r"\b(?:Do you want to|Would you like to)\b")
DIALOG_CURSOR = re.compile(r"^ *❯ *\d\.\s")   # (its prompt has a no-break space behind its ❯)


def dialog_on_screen(screen):
    """Whether a chat's screen shows one of Claude's dialogs now: under its
    last question ("Do you want to proceed?"), choices with Claude's cursor
    on one (❯ 1. Yes), and at the foot of the screen a choice or the
    dialog's own line (Esc to cancel), where Claude's prompt is otherwise.
    (Claude's text that asks the same, with a list, has its prompt under it.)"""
    lines = [line for line in screen.splitlines() if line.strip()]
    asked = max((i for i, line in enumerate(lines) if DIALOG_QUESTION.search(line)), default=None)
    below = lines[asked + 1:] if asked is not None else []
    return bool(below) and any(DIALOG_CURSOR.match(line) for line in below) \
        and bool(DIALOG_OPTION.match(below[-1]) or "esc to" in below[-1].lower())


# (Claude's agent view, where what's typed goes to the agent shown: td.agent_view_on_screen)
AGENT_VIEW = "Its terminal shows one of its agents, which would get your message: switch it back to the main chat, then send"
AGENT_VIEW_FIRST = "Its terminal went to one of its agents: your message waits in its prompt, unsent"


# What keeps keys from Claude in its own terminal, whatever its screen still shows: it's suspended (Ctrl+Z: the shell gets
# them, and runs a message line by line), or its prompt is open in an editor (Ctrl+G: a child of Claude's that has its
# terminal till it's closed, one with a window of its own too; what Claude itself runs, commands, hooks and MCP servers,
# hasn't). Read from /proc; where there's none (a Mac) ps tells the first alone: the terminal it names for a process is
# the one of Claude's commands too
PROC = "/proc"
PS_TIMEOUT = 2
SUSPENDED = "Claude is suspended in its terminal: bring it back with fg at your computer first"
IN_EDITOR = "Its prompt is open in an editor: close that at your computer first"
UNSENT = "%s. Your message waits in its prompt, unsent"


def proc_file(*names):
    try:
        with open(os.path.join(PROC, *map(str, names)), encoding="utf-8", errors="replace") as f:
            return f.read()
    except OSError:
        return ""


def terminal_of(pid):
    """The terminal a process reads from ("/dev/pts/3"), or ""."""
    try:
        name = os.readlink(os.path.join(PROC, str(pid), "fd/0"))
    except OSError:
        return ""
    return name if name.startswith("/dev/") and name != "/dev/null" else ""


def in_front(pid):
    """Whether a process is in the group its terminal's keys go to, by ps; None where that can't be told."""
    try:
        r = subprocess.run(["ps", "-o", "stat=", "-p", str(pid)], stdin=subprocess.DEVNULL, stdout=subprocess.PIPE,
                           stderr=subprocess.DEVNULL, timeout=PS_TIMEOUT)
    except (OSError, subprocess.SubprocessError):
        return None
    return b"+" in r.stdout if r.stdout.strip() else None


def keys_elsewhere(pid):
    """Why what's typed into the terminal of a chat's Claude doesn't reach Claude now (SUSPENDED, IN_EDITOR), or None."""
    if not proc_file("self", "stat"):
        return SUSPENDED if in_front(pid) is False else None
    stat = proc_file(pid, "stat")
    state, _, group, _, _, front = (stat[stat.rfind(")") + 2:].split() + [""] * 6)[:6]
    if state == "T" and front not in ("", "-1", group):
        return SUSPENDED
    terminal = terminal_of(pid)
    try:
        threads = os.listdir(os.path.join(PROC, str(pid), "task")) if terminal else []
    except OSError:
        return None
    children = (child for thread in threads for child in proc_file(pid, "task", thread, "children").split())
    return IN_EDITOR if any(terminal_of(child) == terminal for child in children) else None


def unread(pid):
    """Whether keys wait in a terminal that its Claude (pid) hasn't read yet; None where that can't be told."""
    import fcntl
    import struct
    import termios
    try:
        fd = os.open(os.path.join(PROC, str(pid), "fd/0"), os.O_RDONLY | os.O_NOCTTY | os.O_NONBLOCK)
    except OSError:
        return None
    try:
        return struct.unpack("i", fcntl.ioctl(fd, termios.FIONREAD, b"\0" * 4))[0] > 0
    except OSError:
        return None
    finally:
        os.close(fd)


# What stands in Claude's prompt on a chat's screen, looked at before anything is typed there (prompt_taken). Its box, read
# live on Claude Code 1.0.128 to 2.1.358: a rule, at times with words in it (the chat's name, "History 2/5", "↑ 9 more"),
# then ❯ (> before 2.1, ! in shell mode), a no-break space and what's typed, its next lines under it, then a rule again,
# which a low window leaves out. (A prompt sent before stands in the chat with a plain space.) What Claude writes into an
# empty box itself (an example, a reply it suggests, "Press up to edit queued messages") is dim, in the light theme only
# grey, but for the letter under the cursor; without colours it looks as if typed, and only the cursor before it tells.
TYPED_THERE = "Something is typed there already: send or clear it at your computer"
SHELL_MODE = "Its prompt is in shell mode: leave it at your computer first"
COVERED = "Its terminal shows a search, its transcript or a panel in place of its prompt: close that at your computer first"
STYLED = re.compile(r"\x1b\[([\d;:]*)m|\x1b\][^\x1b\x07]*(?:\x1b\\|\x07)|[\x0e\x0f]")   # (a style's codes, a link, line drawing)
PROMPT_LINE = re.compile(r"([❯>!])(?:\xa0|\s*$)")
PROMPT_RULE = re.compile(r"─.*─\s*$")
PROMPT_SCROLLED = re.compile(r"─+ ↑ (\d+) more ─")   # (over a long text whose start is out of view)
PROMPT_START = 2   # (the column of its first letter)
SEARCH_UNDER = re.compile(r"\s*(?:search|no matching)\s.*?prompts?:", re.S)   # (Ctrl+R in the terminal's own scroll-back)
PANEL_TOP = re.compile(r"▔{8}")
PANEL_FOOT = re.compile(r"\b(?:esc|enter|ctrl\+o) to (?:cancel|close|create|return|toggle)\b|Showing detailed transcript", re.I)
LOOK_AGAIN = (0.1, 0.2, 0.3, 0.5, 0.9)   # (seconds: one sent a moment ago stands there till Claude has drawn it empty)
SHELL_COMMAND = re.compile(r"\W*!")   # (a message that brings the prompt to shell mode itself)
# A command's name alone: an Enter would run what Claude's list marks for it, another command where it doesn't know that very
# name (/log: /login). A blank and a new line behind it close the list (1.0.128 to 2.1.358; either alone doesn't in each).
# The new line comes as a key, not in the paste: in a window of 10 rows or less Claude takes a paste of two lines for a text
# to read, and runs nothing. Alt+Enter is a new line in vim's normal mode too (Ctrl+J only moves the cursor there); in its
# visual modes the first one only leaves the mode, so it's pressed twice
COMMAND_ALONE = re.compile(r"/\S*\s*")
NEW_LINE = ("M-Enter", "M-Enter")


PLAIN = (False, "", False)   # (a letter's style: styled_by)


def plain(screen):
    return STYLED.sub("", screen)


def styled_by(style, codes):
    """A text's style (dim, its colour or "", reversed) after a terminal's codes for it ("0;2", "38;5;244")."""
    dim, colour, reverse = style
    codes = codes.split(";")
    while codes:
        code = codes.pop(0)
        if code in ("38", "48", "58"):   # (a text's, a background's, an underline's colour: 5;n or 2;r;g;b)
            of = 2 if codes[:1] == ["5"] else 4
            colour = ";".join(codes[:of]) if code == "38" else colour
            del codes[:of]
        elif code in ("", "0"):
            dim, colour, reverse = PLAIN
        elif code in ("2", "22"):
            dim = code == "2"
        elif code in ("7", "27"):
            reverse = code == "7"
        elif re.fullmatch("[39][0-79]", code):
            colour = code if code != "39" else ""
    return dim, colour, reverse


def with_cursor(out):
    """(a screen, its cursor's (column, line) or None) of what tmux says to screen_of."""
    screen, _, at = out.rstrip("\n").rpartition("\n")
    place = re.fullmatch(r"(\d+) (\d+)", at)
    return (screen, (int(place.group(1)), int(place.group(2)))) if place else (out, None)


def screen_of(base, target):
    """(ok, a chat's screen in tmux with its styles, its cursor's place): one call of tmux's."""
    ok, out = tmux_run(base, ["capture-pane", "-p", "-e", "-t", target, ";", "display-message", "-p", "-t", target, "#{cursor_x} #{cursor_y}"])
    return (ok, *with_cursor(out))


def prompt_box(screen):
    """Claude's prompt on a chat's screen (screen_of's), None where there's no box of it: "mark" (❯, > or !, None while
    its first line is out of view), "top" and "end" (its first line on the screen, the one under its last), "above" (how
    many of its lines are out of view over it), "low" (the window ends before its lower rule: its last lines may be out of
    view under it), "rows" (each line in it: its letters, each with its style), "colours" (whether its rule has one),
    "columns" (how wide it is)."""
    rows = screen.split("\n")
    lines = [plain(row) for row in rows]
    top = next((i for i in range(len(lines) - 1, 0, -1) if lines[i - 1].rstrip().endswith("─")
                and (PROMPT_LINE.match(lines[i]) or PROMPT_SCROLLED.match(lines[i - 1]))), 0)
    end = next((i for i in range(top, len(lines)) if PROMPT_RULE.match(lines[i])), len(lines))
    mark, above = PROMPT_LINE.match(lines[top]), PROMPT_SCROLLED.match(lines[top - 1]) if top else None
    # (up to 2.1.200 it grows with what's typed: as long as the window, the rule over it is out of view)
    if not top and not (mark and 1 < end < len(lines) and not any(line[:PROMPT_START].strip() for line in lines[1:end])):
        return None
    style, colours, inside = PLAIN, False, []
    for i, row in enumerate(rows[:end]):
        parts, letters = STYLED.split(row), []   # (texts, and between them the codes of a style)
        for text, codes in zip(parts[::2], [*parts[1::2], None]):
            if i == top - 1:
                colours = colours or bool(text and (style[0] or style[1]))
            elif i >= top:
                letters += [(letter, style) for letter in text]
            style = style if codes is None else styled_by(style, codes)
        if i >= top:
            inside.append(letters[PROMPT_START:])
    return {"mark": mark and mark.group(1), "top": top, "end": end, "above": int(above.group(1)) if above else 0,
            "low": end == len(lines), "rows": inside, "colours": colours, "columns": len(lines[end if end < len(lines) else top - 1].rstrip())}


def prompt_taken(screen, cursor=None):
    """Why nothing is typed into Claude's prompt as a chat's screen shows it (screen_of's), or None: something is typed
    there already (TYPED_THERE), it's in shell mode, where any message runs as a command (SHELL_MODE), or something else
    has the keys (COVERED). None too where it can't be told: a message that doesn't go though the prompt is empty is
    worse than one that goes as it did before this was looked at."""
    box, lines = prompt_box(screen), plain(screen).split("\n")
    if box is None:   # (a panel of Claude's when it says so, else another Claude Code's prompt, or a screen reader's)
        shown = [line for line in lines if line.strip()]
        if any(map(PANEL_TOP.match, shown)) or any(map(PANEL_FOOT.search, shown[-3:])):
            return COVERED
        # (or a text longer than the window: nothing but its lines over the prompt's lower rule; cleared, the cursor is at its start)
        under = next((i for i in range(len(lines) - 1, 0, -1) if PROMPT_RULE.match(lines[i])), 0)
        longer = under and cursor != (PROMPT_START, 0) and not any(line[:PROMPT_START].strip() for line in lines[:under])
        return TYPED_THERE if longer else None
    if box["mark"] == "!":
        return SHELL_MODE
    inside = cursor is not None and box["top"] <= cursor[1] < box["end"]
    if not inside and SEARCH_UNDER.match("\n".join(lines[box["end"] + 1:])):
        return COVERED
    if not box["mark"]:
        return TYPED_THERE
    styles = [style for row in box["rows"] for letter, style in row if letter.strip()]
    if not styles:
        return None
    # (a hint is all in one style, but for its letter under the cursor; "ultrathink" has a colour for each letter)
    rest = {style for style in styles if not style[2]}
    dim, colour, _ = rest.pop() if len(rest) == 1 else PLAIN
    if dim:
        return None
    if inside and cursor != (PROMPT_START, box["top"]) or len(styles) == 1:
        return TYPED_THERE
    return TYPED_THERE if box["colours"] and not colour else None


def session_now(entry):
    """(its Claude's folder, a chat's session file as it is now: {} without one)"""
    pid = entry.get("pid")
    folder = td.process_config_dir(pid) if isinstance(pid, int) and pid > 1 else None
    now = td.read_json(folder / "sessions" / f"{pid}.json") if folder is not None else None
    return folder, now if isinstance(now, dict) else {}


def not_typed_now(entry, base, target, sending=True):
    """(why nothing goes into a chat in tmux now, or None, its screen, its
    cursor's place). It asks something, so that what's typed would land in
    its dialog and an Enter answer it (ASKING: its session file as it is now
    says "waiting", its Claude's folder: process_config_dir, or its screen
    shows a dialog, dialog_on_screen: Claude writes its status a moment
    after it draws one); Claude hasn't the keys of its terminal
    (keys_elsewhere, looked at last: its screen can't tell); or, for a
    message sent (sending), its terminal shows one of its agents, which
    would get it (AGENT_VIEW: td.agent_view_on_screen). Read right before
    typing and before the Enter: a few ms, so that's all the time a dialog
    has to come up unseen. What stands in its prompt on that screen:
    prompt_taken."""
    if session_now(entry)[1].get("status") == "waiting":
        return ASKING, "", None
    ok, screen, cursor = screen_of(base, target)
    away = keys_elsewhere(entry.get("pid"))
    if away or not ok or dialog_on_screen(plain(screen)):
        return away or ASKING, screen, cursor
    return AGENT_VIEW if sending and td.agent_view_on_screen(plain(screen)) else None, screen, cursor


# A message stopped before Claude's first word (Talpy Den's Stop; Ctrl+C or Esc there) goes back into Claude's prompt, as
# it was typed there, the cursor behind it: the next one takes its place (clear_stopped), if Talpy Den sent it or stopped it
# (td.note_typed); one of yours, sent and stopped at the computer, is yours to go on with. Read live on 2.1.133 to 2.1.358
# (an older one doesn't say in its session file when it's idle again). From 2.1.335 on a long paste stands there as one
# again, under the number that follows the last. Its chat's transcript then ends with the message; with something typed in
# the prompt at the stop, that stays there, and the transcript gets Claude's note of the stop.
PASTE_SHOWN = re.compile(r"\[Pasted text #(\d{1,9})(?=\]| \+\d+ lines\])")
PICTURE_SHOWN = "[Image #"
PASTE_NOTED_MS = 5000   # (between a message in the transcript and in the prompt history, as it stood in the prompt)
NEXT_WORD = re.compile(r"( *)(\n?)(\S*)")
WRAP_SPARE = 2   # (columns of its box Claude leaves free at the right)
KEY_LOOKS = (0.02,) * 10 + (0.1,) * 8   # (seconds: Claude draws what a key does within 20 to 160 ms, later on a busy computer)


def columns(text):
    """How many columns of a terminal text takes."""
    import unicodedata
    return sum(2 if unicodedata.east_asian_width(c) in "WF" else 0 if unicodedata.combining(c) else 1 for c in text)


def unspaced(text):
    return "".join(text.split())


# (letters that Claude's prompt shows otherwise, or not at all: parts of Hangul syllables, a few signs)
SHOWN_OTHERWISE = re.compile("[\u1160-\u11ff\u17d8\u2e3a\u2e3b\u3164\ud7b0-\ud7fb\uffa0]")


def letters(text):
    """What of a text comes back as it is from Claude's prompt, to compare the two by: its letters, numbers and signs;
    not its blanks, line breaks and accents, nor emoji and signs that aren't seen (33,000 characters tried on 2.1.358)."""
    if text.isascii():
        return unspaced(text)
    import unicodedata
    kinds = ((c, unicodedata.category(c)) for c in unicodedata.normalize("NFD", text))
    return SHOWN_OTHERWISE.sub("", "".join(c for c, kind in kinds if " " < c < "\x7f" or kind[0] in "LNP" or kind in ("Sm", "Sc")))


def fingerprint(text):
    """A message as TYPED_DIR's notes know it again, without its words."""
    import hashlib
    return hashlib.sha256(letters(text).encode("utf-8", "surrogatepass")).hexdigest()


def typed_rows(box):
    """What stands in a prompt's box (prompt_box), a text for each of its lines."""
    return ["".join(letter for letter, _ in row).rstrip() for row in box["rows"]]


def turn_now(entry):
    """(the account a chat runs on, its session file as it is now, the newest turn in its transcript: td.newest_turn)"""
    folder, now = session_now(entry)
    profile = td.Profile(folder, Path.home()) if folder is not None else None
    return profile, now, td.newest_turn(td.transcript_path(profile, now["sessionId"]) if now.get("sessionId") else None)


def stopped_message(entry, home=None):
    """Your last message to a chat as Claude may have put it back into its prompt: what was sent, or what stood there for
    it, its long pastes under their new numbers. [] while it works, with anything behind it in the transcript, with a
    picture in it, which nobody could type again, and for one that Talpy Den neither sent nor stopped."""
    profile, now, turn = turn_now(entry)
    said = td.human_prompt(turn) if turn is not None and now.get("status") == "idle" else None
    if said is None:
        return []
    note, sent = td.typed_note(entry, home), td.to_ms(turn.get("timestamp")) or 0
    if not (note.get("said") == fingerprint(said) and sent >= note.get("at", sent + 1) or note.get("stopped", 0) >= sent > 0):
        return []
    noted = next((e for e in reversed(td.history_tail(profile)) if e.get("sessionId") == now["sessionId"]), {})
    shown, apart = noted.get("display"), (td.to_ms(noted.get("timestamp")) or 0) - sent
    shown = shown if isinstance(shown, str) and abs(apart) < PASTE_NOTED_MS else ""
    if PICTURE_SHOWN in said or PICTURE_SHOWN in shown:
        return []
    numbers = PASTE_SHOWN.findall(shown)
    if not numbers:
        return [said]
    last = max(map(int, numbers))
    follow = iter(range(last + 1, last + 1 + len(numbers)))
    return [said, PASTE_SHOWN.sub(lambda m: f"[Pasted text #{next(follow)}", shown)]


def wrapped_as(rows, text, width):
    """Whether the lines of a prompt's box width columns wide are text, letter for letter: each ends at one of its line
    breaks, or where the next word has no room (Claude wraps it there; the blank between them isn't seen), or full, in the
    middle of a word that's longer than a line."""
    at, last = 0, len(rows) - 1
    for i, row in enumerate(rows):
        if not text.startswith(row, at):
            return False
        at += len(row)
        if i == last or at == len(text):
            return i == last and at == len(text)
        blanks, broken, word = NEXT_WORD.match(text, at).groups()
        if not broken and PROMPT_START + columns(row + blanks + (word if blanks else word[:1])) <= width - WRAP_SPARE:
            return False
        at += len(blanks + broken)
    return False


def look_for(base, target, seen):
    """What seen(a chat's screen, its cursor's place) finds once Claude has drawn what a key did, looked for a second at
    most: None when it doesn't come, or its terminal is gone."""
    for wait in KEY_LOOKS:
        time.sleep(wait)
        ok, screen, cursor = screen_of(base, target)
        found = seen(screen, cursor) if ok else None
        if found or not ok:
            return found
    return None


def whole_prompt(base, target, box):
    """Every line typed in a prompt's box, the cursor at the end of the last: those out of view are read as the cursor goes
    up to the first (never past it: an earlier message would take the prompt's place), then back down. None: unread."""
    rows, total, same = {}, box["above"] + len(box["rows"]), True
    at = total - 1

    def go(line):
        """The cursor to a line, and the box once it's there."""
        def there(screen, cursor):
            box = prompt_box(screen)
            return box if box and cursor and box["above"] + cursor[1] - box["top"] == line else None
        ok, _ = tmux_run(base, ["send-keys", "-t", target, *["Up" if line < at else "Down"] * abs(line - at)])
        return ok and look_for(base, target, there) or None
    while box is not None:
        for i, row in enumerate(typed_rows(box), box["above"]):
            same = same and rows.setdefault(i, row) == row
        if not same or not box["above"]:
            break
        to = max(0, min(box["above"] - 1, box["above"] + 3 - len(box["rows"])))   # (Claude keeps a line or two over it in view)
        box, at = go(to), to
    if box is None or go(total - 1) is None or not tmux_run(base, ["send-keys", "-t", target, "End"])[0]:
        return None
    return [rows[i] for i in range(total)] if same and len(rows) == total else None


def clear_stopped(entry, base, target, screen, cursor, home=None):
    """Take your stopped message out of a chat's prompt again, where that's all it holds, letter for letter, as Claude puts
    it back: True once it's empty, False where it holds something else, None where it isn't to be tried again: what
    differs was seen only by reading it all, or Claude hasn't drawn it empty. Ctrl+U takes away a line up to the cursor,
    then the line break before it, and does nothing in an empty prompt (Ctrl+C and Esc there could end or rewind the
    chat)."""
    box = prompt_box(screen)
    texts = stopped_message(entry, home) if box is not None else []
    if not texts:
        return False
    rows = typed_rows(box)
    texts = [text for text in texts if unspaced(text).endswith(unspaced("".join(rows)))]
    if not texts or cursor != (PROMPT_START + columns(rows[-1]), box["end"] - 1):
        return False
    if not td.leave_tmux_mode(lambda args: tmux_run(base, args), target)[0]:
        return None
    lines = whole_prompt(base, target, box) if box["above"] else rows
    if lines is None or not any(wrapped_as(lines, text, box["columns"]) for text in texts):
        return None
    # (nobody typed there meanwhile, and nothing is pressed for what isn't there anymore)
    if not look_for(base, target, lambda screen, now: now == cursor and typed_rows(prompt_box(screen) or {"rows": []}) == rows):
        return None
    ok, _ = tmux_run(base, ["send-keys", "-t", target, *["C-u"] * (2 * len(lines) + 2)])
    return ok and look_for(base, target, lambda screen, cursor: prompt_taken(screen, cursor) is None) or None


# What Talpy Den typed into a chat's prompt in tmux and didn't send (a command for your Enter there: type_in; a
# message whose Enter didn't come: tmux_type), kept until it's sent, an hour at most: td.TYPED_DIR's
# <pid of its Claude>.json {"text", "at"}
LEFT_MS = 3600_000
LEFT_KEEP = 2000   # (characters of it)
LEFT_COMPARED = 60   # (of them, looked for at the start of its prompt)
LEFT_THERE = "Its prompt still has “%s”, unsent: press Enter there or clear it first"
UNREAD_THERE = "Claude hasn't read “%s” yet, typed there before: wait until it has"
PASTED_SHOWN = "[Pastedtext#"   # (how Claude's prompt shows a long paste, its spaces left out)
PASTED_ALONE = re.compile(r"\[Pastedtext#\d+(?:\+\d+lines?)?\]")
PICTURES_ALONE = re.compile(r"(?:\[Image#\d+\])+")   # (and pictures' paths, pasted without a word beside them)
PICTURE_PATHS = re.compile(r".*\.(?:png|jpe?g|gif|webp)['\"]?\s*", re.I)
SHELL_ALONE = "Write the command behind the !"   # (alone it brings the prompt to shell mode, for whatever is typed next)
BESIDE = "Something else was typed into its prompt just now. Your message waits there with it, unsent: send or clear both at your computer"
LISTED = UNSENT % "Claude's list of commands is still open, and an Enter would run what it marks"
NOT_READ = UNSENT % "Claude isn't reading its terminal now"
NOT_TAKEN = UNSENT % "Its Enter didn't send it"
MAYBE_SENT = "Claude hasn't read it yet: it may still go. Look at the chat before you send it again"
READ_WAIT, DRAWN_WAIT = 15, 5   # (seconds: a busy Claude has to read what's typed, then to draw what comes of it)
BESIDE_WAIT = 1   # (seconds: a picture's path becomes its mark within 50 ms)


def left_file(home, entry):
    pid = entry.get("pid")
    return td.typed_dir(home) / f"{pid}.json" if isinstance(pid, int) and pid > 1 else None


def note_left(file, text):
    """Keep what's typed into a chat's prompt now (left_file; text None: it's sent)."""
    if file is None:
        return
    try:
        if text is None:
            file.unlink()
            return
        td.private_dir(file.parent)
        td.tidy_typed(file.parent, LEFT_MS / 1000)
        td.write_json_atomic(file, {"text": text[:LEFT_KEEP], "at": int(time.time() * 1000)}, private=True)
    except OSError:
        pass


def left_noted(file):
    """What Talpy Den typed into a chat's prompt before and didn't send, as noted (note_left), else None."""
    left = td.read_json(file) if file is not None and file.exists() else None
    text = left.get("text") if isinstance(left, dict) else None
    at = left.get("at") if isinstance(left, dict) else None
    if not isinstance(text, str) or not text.strip() or not isinstance(at, int) or time.time() * 1000 - at > LEFT_MS:
        return None
    return text


def left_in_prompt(file, screen):
    """That, while the prompt still starts with it, else None. Only the prompt's box is read (td.screen_foot), its line
    breaks and spaces left out (Claude wraps its lines); a long or many-line paste is one placeholder there. (What you
    typed yourself: prompt_taken.)"""
    text = left_noted(file)
    if text is None:
        return None
    box = unspaced("".join(td.screen_foot(screen)[0]))
    box = box[1:] if box[:1] in ("❯", ">") else box
    there = box.startswith(unspaced(text)[:LEFT_COMPARED]) \
        or box.startswith(PASTED_SHOWN) and shown_as_paste(text)
    return text if there else None


def shown_as_paste(text):
    """Whether Claude's prompt may show text as one placeholder, typed into it at once."""
    return "\n" in text or len(text) > 500


def up_to(box, cursor):
    """The lines of a prompt's box up to the cursor (their letters, each with its style)."""
    line, room = cursor[1] - box["top"], cursor[0] - PROMPT_START
    if not 0 <= line < len(box["rows"]):
        return []
    ends = itertools.accumulate(columns(letter) for letter, _ in box["rows"][line])
    return [*box["rows"][:line], [at for at, end in zip(box["rows"][line], ends) if end <= room]]


def prompt_has(box, typed, cursor=None):
    """What a prompt's box (prompt_box) has of a text typed there, by its letters (cursor: up to that place): "all" (that,
    and nothing of anybody's beside it; of a long paste or a picture's path the mark in its place), "start" (it begins with
    it, or with some of it) or "" (something else).
    What Claude writes there itself is left out: dim, the rest of a shell command sent before, behind the cursor; on the
    line of a command's name the arguments it takes, in a colour. A box that's cut shows the end of the text, so not words
    typed right before the paste, after the last look; in a window too low for it the last lines are under the window's
    end: it shows any part of the text, and not words typed behind it."""
    rows = box["rows"] if cursor is None else up_to(box, cursor)
    name = typed.strip() if COMMAND_ALONE.fullmatch(typed) else None
    there = ""
    for i, row in enumerate(rows):
        for letter, (dim, colour, _) in row:
            arguments = i == 0 and there == name and (colour or not box["colours"])
            there += "" if dim or arguments or letter == " " else letter
    there, text, cut = letters(there), letters(typed), len(box["rows"]) > 2
    text = text.partition("!")[2] if box["mark"] == "!" else text
    mark = PICTURES_ALONE if PICTURE_PATHS.fullmatch(typed) else PASTED_ALONE if shown_as_paste(typed) else None
    low = box["low"] and not box["mark"]   # (its first line is out of view too)
    part = box["low"] and cursor is None and (there in text if low else text.startswith(there))
    if there == text or there and (part or cut and text.endswith(there)) or mark and mark.fullmatch(there):
        return "all"
    began, begins = there[:LEFT_COMPARED], text[:LEFT_COMPARED]
    return "start" if begins and there.startswith(begins) or began and (text.startswith(there) or (cut or low) and began in text) \
        or mark and mark.match(there) else ""


def looks(pid):
    """The waits between looks at what comes of keys pressed in a Claude's terminal: till DRAWN_WAIT after it read them,
    READ_WAIT where it doesn't, or that can't be told. On a busy computer it stands still for seconds."""
    waited = read = 0
    for wait in itertools.chain(KEY_LOOKS, itertools.repeat(0.25)):
        waiting = unread(pid) is not False
        read = waited if waiting else read
        if waited >= (READ_WAIT if waiting else read + DRAWN_WAIT):
            return
        yield wait
        waited += wait


def why_unsent(why):
    """A reason nothing is typed (not_typed_now), for a message that's in the prompt already."""
    return ASKS_FIRST if why == ASKING else AGENT_VIEW_FIRST if why == AGENT_VIEW else UNSENT % why


def not_to_send(entry, base, target, typed):
    """Why the Enter for what was just pasted into a chat's prompt isn't pressed, or None once the prompt holds that and
    nothing else, or has no box to tell by: words typed there meanwhile would go with it, and what came up meanwhile
    would get the Enter. What stands behind the cursor in a person's style may be Claude's completion too (its first
    letter, or a theme without dim ones): the End key goes behind a person's words, and stays before Claude's. A command's
    name alone needs its new line there too (LISTED: a person's key bindings, or tmux's copy mode, may have kept it out)."""
    beside, ended, has, listed = 0, False, "", False
    for wait in looks(entry.get("pid")):
        why, screen, cursor = not_typed_now(entry, base, target)
        if why:
            return why_unsent(why)
        why, box = prompt_taken(screen, cursor), prompt_box(screen)
        if why == COVERED or why == SHELL_MODE and not SHELL_COMMAND.match(typed):
            return UNSENT % why
        if not unread(entry.get("pid")):
            has = "all" if box is None else prompt_has(box, typed)
            listed = box is not None and COMMAND_ALONE.fullmatch(typed) and len(box["rows"]) < 2 and not box["low"]
            if has == "all" and not listed:
                return None
            beside, behind = beside + (wait if why else 0), not listed and prompt_has(box, typed, cursor) == "all"
            if behind and not ended:
                tmux_run(base, ["send-keys", "-t", target, "End"])
                beside, ended = 0, True
            if beside > BESIDE_WAIT:
                if behind:
                    return None
                break
        time.sleep(wait)
    return LISTED if listed and has == "all" else BESIDE if beside else NOT_READ


def not_sent(entry, base, target, typed, at):
    """Why what was typed into a chat's prompt isn't said to be sent after its Enter (at: when that was pressed, epoch
    ms), or None once it's gone from there: the prompt is empty, or something else is in it or in its place, or the
    transcript has it (a stop put it back there). The Enter is never pressed again: what stands there by then gets it,
    a choice of the panel a command opened."""
    said, waited = fingerprint(typed), 0
    for wait in looks(entry.get("pid")):
        time.sleep(wait)
        waited += wait
        ok, screen, cursor = screen_of(base, target)
        box = prompt_box(screen) if ok and prompt_taken(screen, cursor) in (TYPED_THERE, SHELL_MODE) else None
        if box is None or not prompt_has(box, typed):
            return None
        away = keys_elsewhere(entry.get("pid"))
        if away:   # (nothing changes there till that's over: said at once)
            return why_unsent(away)
        turn = turn_now(entry)[2] if waited > 1 else None
        if turn is not None and (td.to_ms(turn.get("timestamp")) or 0) >= at and fingerprint(td.human_prompt(turn) or "") == said:
            return None
    why = not_typed_now(entry, base, target)[0]
    return why_unsent(why) if why else NOT_TAKEN if unread(entry.get("pid")) is False else MAYBE_SENT


def waits_there(message):
    """Whether a message that wasn't sent (tmux_type's answer) is in the chat's prompt all the same."""
    return message == MAYBE_SENT or "your message waits" in message.lower()


def then_paste(message):
    """What to do first, then to paste it there oneself, where tmux_type typed nothing for a reason of the prompt's; else ""."""
    first = message in (ASKING, TYPED_THERE, SHELL_MODE, COVERED, SUSPENDED, IN_EDITOR) \
        or message.startswith((LEFT_THERE.partition("%")[0], UNREAD_THERE.partition("%")[0]))
    return f"{message}, then paste it there" if first else ""


def tmux_type(entry, text, enter=True, home=None):
    """Paste text into a chat's tmux pane and send it (Enter; not with enter
    False: it waits in Claude's prompt for yours): (ok, message). Not into a
    chat that asks something (not_typed_now: a "1" would pick its Yes), nor
    one whose terminal shows one of its agents (that agent would get it);
    nor while Claude is suspended there or its prompt is open in an editor.
    Nor an Enter once any of that is so after the paste (the Enter would
    pick the Yes of a dialog that came up meanwhile), or with anything else
    in the prompt: the text waits there (not_to_send). Nor behind what Talpy
    Den left in that prompt before (left_in_prompt; UNREAD_THERE: Claude may
    not have read or drawn it yet) or you typed there: the two would go as
    one; nor into a prompt in shell mode, or with a search or a panel in its
    place (prompt_taken: looked at first, again for 2 s while something is
    there, and right before the paste). Your message stopped before Claude's
    first word, which Claude put back there, makes room for the new one
    (clear_stopped). Sent once it's gone from the prompt after its Enter
    (not_sent; MAYBE_SENT: Claude may still take it)."""
    base, target = tmux_base(entry)
    if base is None:
        return False, "It doesn't run in tmux (or tmux isn't installed)"
    file, typed = left_file(home, entry), as_typed(text)
    if letters(typed) == "!":
        return False, SHELL_ALONE
    alone = COMMAND_ALONE.fullmatch(typed)
    if alone:
        typed = typed.rstrip() + " \n"
    drawn = None   # (looks with nothing unread, once the End key was pressed: it does nothing in an empty prompt)
    for wait in (*LOOK_AGAIN, None):
        why, screen, cursor = not_typed_now(entry, base, target, enter)
        if why:
            return False, why
        left, waits = left_in_prompt(file, plain(screen)), unread(entry.get("pid"))
        if left is not None and not waits:
            there = not enter and left == typed[:LEFT_KEEP]   # (the same command again: it's there)
            return there, "" if there else LEFT_THERE % td.short_text(left, 40)
        why, noted = prompt_taken(screen, cursor), left_noted(file)
        if why is None and left is None and noted is not None:
            if drawn is None and td.leave_tmux_mode(lambda args: tmux_run(base, args), target)[0]:
                tmux_run(base, ["send-keys", "-t", target, "End"])
            drawn = 0 if drawn is None else drawn + (not waits)
        if left is not None or why is None and noted is not None and drawn < 2:
            why = UNREAD_THERE % td.short_text(noted, 40)
        if why is None:
            break
        if wait is None:
            return False, why
        cleared = clear_stopped(entry, base, target, screen, cursor, home) if enter and why == TYPED_THERE else False
        if cleared is None:
            return False, why
        time.sleep(0 if cleared else wait)
    # a buffer of its own: a reply typed meanwhile (each runs in its own
    # process) would else paste this text into its chat, or take it away
    _pastes[0] += 1
    buffer = f"talpy-den-{os.getpid()}-{_pastes[0]}"
    line = [";", "send-keys", "-t", target, *NEW_LINE] if alone else []   # (in one with the paste: no key of yours comes between)
    for args, data in ((["load-buffer", "-b", buffer, "-"], (typed[:-1] if alone else typed).encode()),
                       (["paste-buffer", "-p", "-d", "-b", buffer, "-t", target, *line], None),
                       *([(["send-keys", "-t", target, "Enter"], None)] if enter else [])):
        if args[0] == "send-keys":
            time.sleep(0.3)  # (Claude takes the paste in first)
            ok, out = td.leave_tmux_mode(lambda args: tmux_run(base, args), target)
            if not ok:
                return False, UNSENT % out
            why = not_to_send(entry, base, target, typed)
            if why:
                return False, why
        elif args[0] == "paste-buffer":
            ok, out = td.leave_tmux_mode(lambda args: tmux_run(base, args), target) if alone else (True, "")
            why, screen, cursor = not_typed_now(entry, base, target, enter) if ok else (out, "", None)
            why = why or prompt_taken(screen, cursor)
            if why:
                tmux_run(base, ["delete-buffer", "-b", buffer])
                return False, why
        at = int(time.time() * 1000)
        ok, out = tmux_run(base, args, data)
        if not ok:
            if args[0] == "paste-buffer":
                tmux_run(base, ["delete-buffer", "-b", buffer])
            return False, MAYBE_SENT if args[0] == "send-keys" and out == td.NO_TMUX_ANSWER else out   # (the Enter may still get there)
        if args[0] == "paste-buffer":
            note_left(file, typed)   # (from here on it's in the prompt, whatever comes of its Enter)
    if enter:
        td.note_typed(entry, home, said=fingerprint(typed), at=at)
        why = not_sent(entry, base, target, typed, at)
        if why:
            return False, why
        note_left(file, None)
    return True, ""


DIALOG_OPTION = re.compile(r"^\s*(?:❯\s*)?(\d)\.\s+(.*)$")


def dialog_options(screen):
    """{number: text} of the permission dialog on a chat's screen, if it shows one."""
    if "Do you want to" not in screen:
        return {}
    options = {}
    for line in screen.splitlines():
        m = DIALOG_OPTION.match(line)
        if m:
            options[m.group(1)] = m.group(2).strip()
    return options


def dialog_takes_keys(screen):
    """Whether one of the choices under the last question on a chat's screen has Claude's cursor: with words in its prompt
    none has, and a number would go behind them (2.1.358: "Send or clear your message to answer")."""
    return any(DIALOG_CURSOR.match(line) for line in re.split(DIALOG_QUESTION, screen)[-1].splitlines())


ASKS_ELSE = "It asks something else now"
WORDS_FIRST = "Something typed in its prompt keeps its question from your answer: send or clear that at your computer, then answer"


def answer_with_keys(entry, decision, note="", still=None):
    """Answer the permission dialog of a chat in tmux by pressing its option's
    number (Deny with a note: No, then the note as your next message). still:
    a check, made just before a key is pressed, that the chat still asks what
    you answered (else nothing is pressed: (False, ASKS_ELSE)). ok None:
    nobody knows whether the key, or the note, got there."""
    if decision not in DECISIONS:
        return False, f"Not an answer: {decision}"
    if decision == "answer":
        return False, "Answer its questions in the chat"
    base, target = tmux_base(entry)
    if base is None:
        return False, "It doesn't run in tmux: answer it in the chat"
    ok, screen = tmux_run(base, ["capture-pane", "-p", "-t", target])
    if not ok:
        return False, screen
    options = dialog_options(screen)
    if not options:
        return False, "Its screen shows no permission question now"
    if not dialog_takes_keys(screen):
        return False, WORDS_FIRST
    if decision == "allow":
        key = next((n for n, t in sorted(options.items()) if t.startswith("Yes")), None)
    elif decision == "always":
        # (an edit's "allow all edits during this session", which the button says, talpy_den.KEYS_ALWAYS; never a
        # command's "and don't ask again for …", which lets through what Claude names there, unseen in Talpy Den)
        key = next((n for n, t in sorted(options.items()) if t.startswith("Yes, allow all edits")), None)
        if key is None:
            return False, "What its Always Allow lets through is said in its dialog: choose it in the chat"
    else:
        key = next((n for n, t in sorted(options.items()) if t == "No" or t.startswith("No,") or t.startswith("No ")), None)
    if key is None:
        return False, "That answer isn't one of the choices it shows"
    ok, out = td.leave_tmux_mode(lambda args: tmux_run(base, args), target)
    if not ok:
        return False, out
    if still is not None and not still():
        return False, ASKS_ELSE
    away = keys_elsewhere(entry.get("pid"))
    if away:
        return False, away
    ok, out = tmux_run(base, ["send-keys", "-t", target, key])
    if not ok:
        return (None, MAY_HAVE["--keys"].format(what=out, there="")) if out == td.NO_TMUX_ANSWER else (False, out)
    if decision == "deny" and (note or "").strip():
        time.sleep(0.6)  # ("What should Claude do instead?")
        ok, out = tmux_type(entry, note.strip())
        if out == MAYBE_SENT:
            return None, "Denied, but Claude hasn't read your note yet: it may still go. Look at the chat before you send it again"
        if not ok:
            return False, "Denied, but the note didn't go in: " + out
        return True, "Denied, and your note went to the chat"
    return True, {"allow": "Allowed", "always": "Allowed, and from now on", "deny": "Denied"}[decision]


# ---------------------------------------------------------------- sending a message

HOWS = ("auto", "background", "copy", "enter", "panel", "takeover")


def vscode_prompt_link(session_id, text):
    """Encoded twice, as jump.link_query does: VS Code decodes the query once
    before the extension's URLSearchParams decodes it again (else an & ends
    the message there and a + becomes a space)."""
    from urllib.parse import urlencode
    return "vscode://anthropic.claude-code/open?" + urlencode({"session": session_id, "prompt": text}).replace("%", "%25")


def vscode_open_link(session_id):
    """The chat's link without a message, encoded as vscode_prompt_link:
    Claude Code shows the chat (its tab raised, or reopened)."""
    from urllib.parse import urlencode
    return "vscode://anthropic.claude-code/open?" + urlencode({"session": session_id}).replace("%", "%25")


# A chat open in VS Code's Claude panel takes no message from outside: Claude Code's link puts its prompt in only for a
# chat that no tab, side bar or tab it would restore has (2.1.337: else it shows the chat and says "Session is already
# open. Your prompt was not applied — enter it manually."). So the link only shows it ("paste": its text is copied, by
# the caller with --no-copy); one not open opens with the message, copied too in case a tab still had it
IN_PANEL = ("The chat is open in VS Code's Claude panel, which can't take a message from Talpy Den. "
            "Your message is in the clipboard: paste it there and press Enter.")
IN_PANEL_TYPED = ("The chat is open in VS Code's Claude panel, which can't take text from Talpy Den. "
                  "It's in the clipboard: paste it there and press Enter.")
PANEL_NO_CLIPBOARD = ("The chat is open in VS Code's Claude panel, which can't take a message from Talpy Den, "
                      "and the clipboard couldn't be used here")
TO_PANEL = ("The chat opens in VS Code's Claude panel with your message in its input: press Enter there. "
            "If VS Code already had the chat open, paste the message from the clipboard.")


def copied_for_panel(answer, text):
    """send's answer for a chat in VS Code's Claude panel (how "vscode"; any
    other as it is), your message put in the clipboard for it here, before
    its link is opened: where that can't be done, one that takes it only so
    ("paste") says so instead, and nothing is opened."""
    if answer.get("how") != "vscode" or copy_to_clipboard((text or "").strip()) or not answer.get("paste"):
        return answer
    return {"ok": False, "message": PANEL_NO_CLIPBOARD}


def host_vscode_link(answer, ids, text):
    """An SSH host's answer to --send that the chat is in VS Code: its link
    made here from what was asked (the chat's id the host found it by, of
    ids, else the first, and your text), never one the host chose, which
    would be opened on this computer. No link when no id is a chat's."""
    if answer.get("how") != "vscode":
        return answer
    links = [vscode_open_link(i) if answer.get("paste") else vscode_prompt_link(i, (text or "").strip())
             for i in ids if td.valid_id(i or "")]
    if links:
        answer["link"] = answer.get("link") if answer.get("link") in links else links[0]
    else:
        answer.pop("link", None)
    return answer


PANEL_STARTED_AGAIN = ("Claude in its Claude Code panel was stopped, but Claude has the chat open in a Claude Code panel "
                       "again (started again there, or in another VS Code window), so it didn't go on here: send it "
                       "again to take it over")
# (once Claude in the panel was stopped for a takeover and the chat couldn't go on here: what went wrong after it)
PANEL_STOPPED_BUT = "Claude in its Claude Code panel was stopped, but the chat couldn't go on here: {why}"
# (what frees a chat a takeover moved to the background for the panel: its menu's Stop, not the working line's)
PANEL_FREED_BY = "The panel can continue it once this background chat is stopped (its ⋯ menu: Stop This Background Chat…)."


def go_on_in_background(home, extra_dirs, profile, chat_id, text, claude, scoped=True, hook=None, branch=False):
    """claude --bg --resume with your message. scoped: in a systemd scope of
    its own (jump.scope_prefix), as the widget's go-ons and tasks start: run
    from the widget, Claude's background service would be in plasmashell's
    group of processes, and a restart of plasmashell (by hand, after an update,
    a crash) would end it, and every background chat it runs, mid-turn. Not on
    an SSH host (--remote). hook: the permission hook it goes on with
    (chat_hook: a background chat has no terminal to ask in). branch: open in
    VS Code's Claude panel, it goes on as a copy (td.continue_chat)."""
    prefix = []
    if scoped:
        import jump
        prefix = jump.scope_prefix("claude")
    answer = td.continue_chat(home, extra_dirs, profile.key, chat_id, text=text, claude=claude, prefix=prefix,
                              force=True, settings=hook, branch=branch)
    shown = f" ({answer['id']})" if answer.get("id") else ""
    if answer.get("ok") and branch and answer.get("branched"):   # (a copy, also one whose record came too late to follow)
        answer["message"] = f"Sent: it goes on here as a copy{shown}. Its Claude Code panel keeps the original."
        answer["tell"] = True   # (said in Talpy Chat though it went: the tab follows another chat now)
    elif answer.get("ok") and branch:   # (the panel had let go of it meanwhile: no copy, the chat itself)
        answer["message"] = f"Sent: the chat itself goes on here{shown}, not a copy: its Claude Code panel no longer had it open."
        answer["tell"] = True
    elif answer.get("ok"):
        # (as a copy: Claude's new chat, which Talpy Chat goes on with, answer["chat"]: said, as the tab follows it)
        answer["message"] = "Sent: the chat goes on with it in the background" + (
            f", as a copy ({answer['id']})" if answer.get("chat") else f" ({answer['id']})" if answer.get("id") else "")
        if answer.get("chat"):
            answer["tell"] = True
    ask = trust_ask(home, answer.pop("trust", None))
    if ask:
        answer["trustAsk"] = ask
    return answer


def trust_ask(home, folder):
    """What Talpy Chat asks when a message couldn't go because Claude
    doesn't trust the folder its chat would go on (or start) in, where a
    background chat can't ask: {"folder", "short" (what trusting it trusts:
    its repository's folder, td.trust_place), "question" (jump.trust_question,
    in the words of Claude's own question)}; yes: --trust-folder, then it's
    sent again. None: no folder, or one Claude never keeps trust for (your
    home folder: it asks there every time)."""
    place = td.trust_place(folder, home) if isinstance(folder, str) and folder else None
    if place is None:
        return None
    try:
        import jump
    except ImportError:   # (on an SSH host or in a container: only what the action needs goes there, and a
        return None       # folder there isn't asked about from here: trusted in a terminal there)
    return {"folder": folder, "short": jump.shown_name(str(place["key"]), home),
            "question": jump.trust_question(place, folder, home)}


def send(home, extra_dirs, profile_key, chat_id, text, session_id=None, how="auto", claude=None, scoped=True,
         hooked=True, hook_source=None, predict=False, if_turn_over=False):
    """Send your message to a chat the way it takes one (td.reply_route):
    {"ok", "message", "how": "typed"|"background"|"vscode"|"copy"|"ask",
    "link" (vscode), "copied" (copy); woken in the background: "hooked",
    "hookWhy" (chat_hook_of)}. how "ask": the chat runs in a terminal that
    takes no text from outside, and you choose (how background or copy);
    with "panel": True, one that isn't open was last open in VS Code's Claude
    panel, and you choose (how panel: its link, or background). One open
    in that panel (route vscode): its link and the clipboard, or how
    background: Claude goes on with a copy of it, or how takeover: Claude in
    the panel is stopped (stop_chat: SIGINT, its Stop button's way) and the
    chat itself goes on in the background, idle there only (a folder Claude
    doesn't trust asked about first: "trustAsk").
    scoped: a chat it wakes in the background in a systemd scope of its own
    (go_on_in_background; not on an SSH host or in a container); hooked:
    with the permission hook for it (chat_hook_of; hook_source: its code,
    from the computer that asks, for a host's copy). if_turn_over (a message
    queued for when the turn ends, jump.py --start-queued; --if-turn-over):
    it goes only once Claude's own turn is over (turn_runs: what runs in the
    background goes on), else {"ok": False, "turnRuns": True} and it waits
    on in the queue. A chat is never stopped to go on with a message while
    it runs something in the background (td.runs_in_background), nor for
    one for when the turn ends while it's at work: {"ok": False, "refused":
    True}, with its background service's reason, and jump.py tries it again
    later."""
    text = (text or "").strip()
    if not text:
        return {"ok": False, "message": "Write your message first"}
    if how not in HOWS:
        return {"ok": False, "message": f"Not a way to send: {how}"}
    if not td.valid_id(chat_id):
        return {"ok": False, "message": f"Not a chat: {chat_id}"}
    profiles = td.discover_profiles(home, extra_dirs)
    profile_key = goes_on_with(home, extra_dirs, chat_id, profile_key)
    profile, path = find_transcript(home, extra_dirs, chat_id, profile_key)
    if path is None:
        return {"ok": False, "message": NO_CHAT}
    if how == "copy":
        return copy_answer(text)
    # (one wake of a chat at a time: Talpy Chat's window and VS Code's tab sending to one stopped chat
    # within a second or two would make Claude start a copy; the second waits for the first's wake,
    # then finds its session and replies to it)
    with td.wake_lock(home, chat_id) as waited:
        if waited:
            td.wake_settle(home, extra_dirs, chat_id)
        return send_now(home, extra_dirs, profile_key, chat_id, text, session_id, how, claude, scoped, profiles, profile,
                        hooked, hook_source, predict, if_turn_over, path)


TURN_RUNS = "Its turn isn't over yet: it's sent when it is"
# (why: what Claude's background service said; queued: a message for when the turn ends, which waits)
STOP_WOULD_END = "{why}, and stopping the chat to go on with it would end what it runs in the background: {then}"
WOULD_END = ("Its turn is over, but it still runs something in the background, which going on here would end: type your "
             "message in its terminal, or send it once that's done")


def stop_would_end(why, queued=False):
    """Why a message didn't go into a background chat that runs something
    in the background, its service's own reason first."""
    return STOP_WOULD_END.format(why=(why or "Claude's background service didn't take it").rstrip(". "),
                                 then="it's tried again later" if queued else "send it again in a moment")


def turn_runs(entry, job, route, path, how="auto"):
    """Does a message queued for when a chat's turn ends (send's
    if_turn_over) wait on: while Claude's own turn goes on, or it asks you
    something (td.session_state with its job), but not while only what it
    runs in the background goes on after its turn (td.turn_over, by its
    status, else the end of its transcript at path: Claude takes it in at
    its prompt, as in a terminal, and that goes on). A terminal that takes
    no text waits for all of it: it goes on in the background with the
    message only once its Claude is idle, and ending it sooner would end
    what it runs (the front ends' afterTurnWaits, the same rule); so does a
    takeover of a chat open in VS Code's Claude panel (how), whose Claude
    is stopped only once it's idle there."""
    state = td.session_state(entry, job)
    if state == "waiting":
        return True
    if state != "working":
        return False
    takes_over = route == "terminal" or route == "vscode" and how == "takeover"
    return takes_over or not td.turn_over(entry, job, td.transcript_turn_ended(path))


def entry_route(entry):
    """How a chat whose session is entry (None: not open) takes a message: td.reply_route of its row."""
    return td.reply_route({"pid": entry.get("pid") if entry else None, "kind": entry.get("kind") if entry else None,
                           "entrypoint": entry.get("entrypoint") if entry else "", "tmux": bool(entry and entry.get("tmux"))})


def go_on_unready(home, path, profiles, profile_key, profile, claude=None):
    """Why a chat open elsewhere (a terminal, VS Code's Claude panel, a
    background session that doesn't take the message) can't go on in the
    background, said before Claude there is stopped for nothing (or before
    a takeover is queued for the turn's end, where nothing can ask): what
    td.background_unready says of the folder it goes on in (go_on_with's:
    its transcript's, else your home folder). One Claude doesn't trust yet,
    as a folder only VS Code used never is: "trustAsk" (Talpy Chat asks
    Claude's question). None: it can."""
    folder = (td.chat_folder(path) if path else None) or str(home)
    runs_on = next((p for p in profiles if td.matches_profile(p, profile_key)), profile)
    why = td.background_unready(runs_on, folder, home, claude or td.find_claude(home, ask_shell=True))
    if not why:
        return None
    ask = trust_ask(home, folder) if why.startswith(td.UNTRUSTED) else None
    return {"ok": False, "message": why, **({"trustAsk": ask} if ask else {})}


def asked_session(profiles, profile, ids):
    """(entry, profile it runs on) of the Claude that takes what's sent to a
    chat, found by ids (its session's, the chat's): profile's own, where that
    has it open (a shared chat can be open on two accounts), else another's;
    (None, profile) when it isn't open."""
    found = [f for sid in ids if td.valid_id(sid or "") for f in td.open_chats(profiles, sid) if not f[0].get("parkedJobId")]
    return next((f for f in found if f[1].real == profile.real), found[0] if found else (None, profile))


def takeover_later_unready(home, extra_dirs, profile_key, chat_id, session_id=None):
    """go_on_unready for a takeover queued for when the turn ends
    (send_later): asked now, of a chat open in VS Code's Claude panel; None
    for any other (it goes as its route takes it then)."""
    profile_key = goes_on_with(home, extra_dirs, chat_id, profile_key)
    profile, path = find_transcript(home, extra_dirs, chat_id, profile_key)
    if path is None:
        return None
    profiles = td.discover_profiles(home, extra_dirs)
    entry, _ = asked_session(profiles, profile, (session_id, chat_id))
    if entry_route(entry) != "vscode":
        return None
    twice = td.open_twice(profiles, entry["sessionId"])
    return {"ok": False, "message": twice} if twice else go_on_unready(home, path, profiles, profile_key, profile)


def send_now(home, extra_dirs, profile_key, chat_id, text, session_id, how, claude, scoped, profiles, profile,
             hooked=True, hook_source=None, predict=False, if_turn_over=False, path=None):
    """send's sending, under its lock (path: the chat's transcript)."""
    asked = next((p for p in profiles if td.matches_profile(p, profile_key)), profile)
    entry, runs_on = asked_session(profiles, asked, (session_id, chat_id))
    twice = td.open_twice(profiles, entry["sessionId"]) if entry is not None else None  # (then neither is ended for it)
    route = entry_route(entry)
    state = td.session_state(entry) if entry else "done"
    job = td.live_job(profiles, entry) if entry is not None else None
    if if_turn_over and entry is not None and turn_runs(entry, job, route, path, how):
        # (runsOn: only what it runs in the background goes on, hours with a server; its row can say idle
        # meanwhile, once a usage limit ended the turn: looked at again later, not at once)
        runs_on_after = td.turn_over(entry, job, td.transcript_turn_ended(path))
        return {"ok": False, "turnRuns": True, "message": TURN_RUNS, **({"runsOn": True} if runs_on_after else {})}
    if route == "tmux":
        if state == "waiting":
            return {"ok": False, "message": "It's asking you something: answer that first"}
        ok, message = tmux_type(entry, text, home=home)
        return {"ok": ok, "how": "typed", "message": "Sent (typed into its tmux pane)" if ok else message,
                **({"maybe": True} if message == MAYBE_SENT else {})}
    # (open in VS Code's Claude panel, which takes no message from outside: pasted there; with how background
    # Claude goes on with a copy of it here, the panel keeps the original, and it's never stopped for it; with how
    # takeover Claude there is stopped, as its Stop button stops it, and the chat itself goes on here. Either only
    # once Claude's idle there: the copy has the whole turn, and a turn is never cut off)
    if route == "vscode" and how not in ("background", "takeover"):
        return {"ok": True, "how": "vscode", "link": vscode_open_link(entry["sessionId"]), "paste": True, "message": IN_PANEL}
    if route == "vscode" and state != "idle":
        if if_turn_over:
            return {"ok": False, "refused": True, "message": "It's at work in VS Code's Claude panel: it's tried again later"}
        return {"ok": False, "message": "It's at work in VS Code's Claude panel: send it when this turn ends"}
    if route == "terminal" and how != "background":
        return {"ok": True, "how": "ask", "message": "Its terminal takes no text from outside: send it, and the chat "
                "goes on in the background, or copy it and open its tab"}
    # (one that isn't open, last open in VS Code's Claude panel: going on in the background would keep the panel from
    # opening it again (Claude refuses: "That session is running in the background"), so it asks; how "panel" puts it
    # in the panel's input, where the chat reopens)
    if entry is None and how == "panel":
        return {"ok": True, "how": "vscode", "link": vscode_prompt_link(chat_id, text), "message": TO_PANEL}
    if entry is None and how in ("auto", "enter") and td.last_writer(path) == "claude-vscode":
        return {"ok": True, "how": "ask", "panel": True, "message": "It was last open in VS Code's Claude panel: open "
                "it there with your message, or go on in Talpy Chat: it goes on here in the background (the panel "
                "can't open it again until that's stopped)"}
    claude = claude or td.find_claude(home, ask_shell=True)
    # (what would keep it from going on, said before its Claude is ended for it)
    unready = lambda: {"ok": False, "message": twice} if twice \
        else go_on_unready(home, path, profiles, profile_key, profile, claude)
    if entry is not None and entry.get("kind") == "bg":
        job_id = entry.get("jobId")
        if not td.valid_id(job_id or ""):
            return {"ok": False, "message": "It runs in a background chat Talpy Den can't stop"}
        # (one that asks you something isn't stopped for it: typed in, it would land in its question,
        # so that's answered first; the pane's reply answers it, through its prompt's request)
        if state == "waiting":
            return {"ok": False, "message": "It's asking you something: answer that first"}
        # (its session takes it in where it is, as `claude agents` answers one, queued while it works: no
        # stop, so a terminal that shows it stays on it)
        took, why = td.reply_to_background(runs_on, job_id, text)
        if took:
            return {"ok": True, "how": "typed", "message": "Sent (typed into the background chat)"}
        if took is None:   # (never stopped and woken with it, nor tried again later: it has it, or it may)
            return {"ok": False, "maybe": True, "how": "typed", "message": MAY_HAVE["--send"].format(what=why, there="")}
        # (its service didn't take it: stopped and woken with it only when that ends nothing it runs in the
        # background, the commands and subagents it left running after its turn, a watch loop for hours say;
        # "busy" with its turn ended is a delegated task at work. One for when the turn ends got here as its
        # turn was over: also not while the chat is at work (busy with Stop hooks, or a moment before a
        # wake's prompt); idle or done (between turns, as the front ends send it) it goes as before. Else
        # "refused", tried again later (jump.py), never "turnRuns": the front ends would send it at once)
        ended = entry.get("status") == "busy" and td.transcript_turn_ended(path)
        busy = td.runs_in_background(entry, job, ended)
        if if_turn_over and (busy or td.session_state(entry, job) == "working"):
            return {"ok": False, "refused": True, "message": stop_would_end(why, queued=True)}
        if busy:
            return {"ok": False, "message": stop_would_end(why)}
        cannot = unready()
        if cannot:
            return cannot
        ok, message = td.stop_background(runs_on, job_id, td.read_job([runs_on], job_id), home, claude)
        if not ok:
            return {"ok": False, "message": message}
    elif entry is not None and route != "vscode":
        if state != "idle":
            return {"ok": False, "message": WOULD_END if td.turn_over(entry, job, td.transcript_turn_ended(path))
                    else "It's at work: send it when this turn ends"}
        cannot = unready()
        if cannot:
            return cannot
        ok, message = td.stop_chat(entry)
        if not ok:
            return {"ok": False, "message": message}
    elif entry is not None and how == "takeover":
        cannot = unready()
        if cannot:
            return cannot
        ok, message = td.stop_chat(entry)
        if not ok:
            return {"ok": False, "message": message}
    hook = chat_hook_of(home, asked, hook_source, predict, hooked)
    answer = go_on_in_background(home, extra_dirs, profile, chat_id, text, claude, scoped, hook["settings"],
                                 branch=route == "vscode" and how != "takeover")
    if route == "vscode" and how == "takeover":
        # (Claude started again in the panel after it was stopped, a message sent there: refused, or, once it had the
        # chat open again, Claude's copy of it; any other failure says the panel's Claude was stopped all the same)
        shown = f" ({answer['id']})" if answer.get("id") else ""
        if answer.get("ok") and answer.get("chat"):
            answer["message"] = f"Sent: Claude started again in its Claude Code panel, so it goes on here as a copy{shown}."
        elif answer.get("ok"):
            answer["message"] = f"Sent: Claude in its Claude Code panel was stopped, and the chat goes on here{shown}. {PANEL_FREED_BY}"
        elif answer.get("message") == td.IN_VSCODE:
            answer["message"] = PANEL_STARTED_AGAIN
        elif not answer.get("maybe"):
            answer["message"] = PANEL_STOPPED_BUT.format(why=answer.get("message") or "that didn't work")
        answer["tell"] = bool(answer.get("ok"))   # (said in Talpy Chat though it went)
    answer["how"] = "background"
    if hooked and answer.get("ok"):
        answer.update(hooked=hook["hooked"], **({"hookWhy": hook["why"]} if hook["why"] else {}))
    return answer


def interrupt(home, extra_dirs, profile_key, chat_id, session_id=None):
    """Talpy Chat's Stop for a chat at work (td.interrupt_chat_by_id: Ctrl+C
    in its tmux pane, Esc into a background session), found by the session
    that has it open (session_id) or its chat id: (ok, message)."""
    ids = [i for i in dict.fromkeys((session_id, chat_id)) if td.valid_id(i or "")]
    if not ids:
        return False, f"Not a chat: {chat_id}"
    for sid in ids:
        found = td.find_chat_live(home, extra_dirs, sid, profile_key)
        if found is not None:
            return td.interrupt_live(*found)
    return False, "That chat isn't running anymore"


def remote_control(home, extra_dirs, profile_key, chat_id, session_id=None, on=True):
    """Remote Control on or off in a running background chat
    (td.remote_control_live), found by the session that has it open
    (session_id) or its chat id: {"ok", "message", "link": its claude.ai/code
    page while it's on, else None}."""
    ids = [i for i in dict.fromkeys((session_id, chat_id)) if td.valid_id(i or "")]
    if not ids:
        return {"ok": False, "message": f"Not a chat: {chat_id}", "link": None}
    for sid in ids:
        found = td.find_chat_live(home, extra_dirs, sid, profile_key)
        if found is not None:
            ok, said, link = td.remote_control_live(home, extra_dirs, found[0], found[1], on, profile_key)
            return {"ok": ok, "message": said, "link": link}
    return {"ok": False, "message": "That chat isn't running anymore", "link": None}


def type_in(home, extra_dirs, profile_key, chat_id, text, session_id=None, copy=True):
    """A command that needs Claude's own panel or dialog (commands.py: kind
    "terminal"), put where Claude's prompt is, for you to press Enter there:
    typed into its tmux pane (not sent), into its Claude Code panel's input
    (the link), else on the clipboard (copy False: not here, on an SSH host:
    the text comes back), and the caller opens the chat's terminal. {"ok",
    "how": "typed"|"vscode"|"copy", "message", "link", "copied", "text"}."""
    text = (text or "").strip()
    if not text:
        return {"ok": False, "message": "Write the command first"}
    if not td.valid_id(chat_id):
        return {"ok": False, "message": f"Not a chat: {chat_id}"}
    entry = None
    for sid in (session_id, chat_id):
        if td.valid_id(sid or ""):
            entry = td.find_chat_entry(home, extra_dirs, sid, profile_key)
            if entry is not None:
                break
    asks = entry is not None and td.session_state(entry) == "waiting"
    first = then_paste(ASKING if asks else "")
    if entry is not None and entry.get("kind") == "interactive" and entry.get("tmux") and not asks:
        ok, message = tmux_type(entry, text, enter=False, home=home)
        if ok:
            return {"ok": True, "how": "typed", "message": "It's typed into its terminal: press Enter there"}
        if message == SHELL_ALONE:
            return {"ok": False, "message": message}
        first = then_paste(message)
    if entry is not None and entry.get("entrypoint") == "claude-vscode":
        answer = {"ok": True, "how": "vscode", "link": vscode_open_link(entry["sessionId"]), "paste": True,
                  "message": IN_PANEL_TYPED}
        return copied_for_panel(answer, text) if copy else answer
    copied = copy and copy_to_clipboard(text)
    first = first or "Paste it into its terminal"
    return {"ok": True, "how": "copy", "copied": copied, "text": "" if copied else text,
            "message": ("It's in the clipboard. " + first) if copied else first}


def start_chat(home, extra_dirs, profile_key, folder, text, model=None, effort=None, mode=None, plan=None,
               plan_profile=None, claude=None, scoped=True, hook_source=None, predict=False):
    """A new chat Talpy Chat starts with your first message (text; or a
    plan's, with what you add): in the background on the profile, in folder
    (claude --bg, in a systemd scope of its own unless not scoped, as on an
    SSH host or in a container: go_on_in_background), with that model,
    effort and permission mode, and the permission hook for it alone
    (chat_hook_of; hook_source: its code, from the computer that asks, for a
    host's copy), so what it asks is answered in Talpy Chat. Only in a
    folder Claude trusts (a background chat can't ask: "untrusted" true).
    {"ok", "message", "how": "background", "id": its job's short id, "chat":
    its chat id (from its job's record), "profileDir", "hooked" (whether
    Talpy Chat answers what it asks), "hookWhy" (why not)}."""
    text = (text or "").strip()
    if not text and not plan:
        return {"ok": False, "message": "Write your message first"}
    profiles = td.discover_profiles(home, extra_dirs)
    profile = next((p for p in profiles if td.matches_profile(p, profile_key)), None)
    if profile is None:
        return {"ok": False, "message": f"No Claude profile called {profile_key}"}
    try:
        options = td.chat_options(model, effort, mode)
    except ValueError as exc:
        return {"ok": False, "message": str(exc)}
    plan_path = None
    if plan:
        plan_path = td.find_plan(profiles, plan, plan_profile, home)
        if plan_path is None:
            return {"ok": False, "message": "That plan isn't there anymore"}
    claude = claude or td.find_claude(home, ask_shell=True)
    hook = chat_hook_of(home, profile, hook_source, predict)
    options = (["--settings", hook["settings"]] if hook["settings"] else []) + options + td.picture_options(home, text)
    prefix = []
    if scoped:
        import jump
        prefix = jump.scope_prefix("claude")
    folder = os.path.expanduser(folder) if isinstance(folder, str) and folder.strip() else str(home)
    ok, message, job = td.start_background(profile, folder, td.task_prompt(text, plan_path, home), home, claude,
                                           prefix=prefix, options=options)
    if ok is None:
        return td.may_have_started(message)
    if not ok:
        ask = trust_ask(home, folder) if message.startswith(td.UNTRUSTED) else None
        return {"ok": False, "message": message, **({"untrusted": True} if message.startswith(td.UNTRUSTED) else {}),
                **({"trustAsk": ask} if ask else {})}
    chat = job_chat(profile, job)
    if chat is None:
        # (started: the tab mustn't start another with your next message, as it would a chat that didn't start)
        return {"ok": False, "started": job or "", "message": f"It started ({job}), but its chat isn't there to "
                "show yet: find it in the list (sending again won't start another)"}
    return {"ok": True, "how": "background", "id": job, "chat": chat, "profileDir": profile.key,
            "message": "Started in the background on " + profile.label, "hooked": hook["hooked"],
            **({"hookWhy": hook["why"]} if hook["why"] else {})}


JOB_RECORD_WAIT_S = 10.0   # (a new chat's: found at once as a rule, a slow host's comes late, and it mustn't be started twice)


def job_chat(profile, job, wait=None):
    """td.job_chat, waiting JOB_RECORD_WAIT_S unless told."""
    return td.job_chat(profile, job, JOB_RECORD_WAIT_S if wait is None else wait)


COMMAND_TEXT = re.compile(r"/[A-Za-z][\w:-]*(?:\s|$)")   # a message that's one of Claude's commands (/compact …), not a path


def send_later(home, extra_dirs, profile_key, chat_id, text, session_id=None, how="auto", host="", name="", predict=False):
    """Queue a message for when the chat's turn ends (the widget sends it
    then: jump.py --start-queued), after those of the chat that wait already:
    they go in their order, and none takes another's place. predict: as
    send's."""
    text = (text or "").strip()
    if not text:
        return False, "Write your message first"
    if how not in HOWS:
        return False, f"Not a way to send: {how}"
    entry = td.queue_entry(profile_key, "", text, int(time.time() * 1000), host, chat=chat_id, name=name)
    entry.update(afterTurn=True, how=how, session=session_id if td.valid_id(session_id or "") else None, **({"suggest": True} if predict else {}))

    def join(tasks):
        # (a command that waits already, /compact picked twice: once, the way picked last. One that failed, and
        # waits for you, goes for the new one: the same words)
        same = [t for t in tasks if COMMAND_TEXT.match(text) and t.get("prompt") == text and t.get("afterTurn")
                and t.get("chat") == chat_id and (t.get("host") or "") == (host or "")]
        waits = next((t for t in same if not t.get("error")), None)
        if waits is not None:
            waits.update(how=how, session=entry["session"])
            return True
        for t in same:
            tasks.remove(t)
        tasks.append(entry)
        return True
    td.change_queue(td.cache_dir(home), edit=join)
    return True, "It's sent when this turn ends"


ENTER_COPIES = "Its terminal takes no text from outside, so "


def copy_answer(text, why=""):
    """Your message on the clipboard, for you to paste into the chat (why: what comes first)."""
    copied = copy_to_clipboard(text)
    said = why + "your message is in the clipboard: paste it there" if why \
        else "Your message is in the clipboard: paste it into the chat"
    return {"ok": True, "how": "copy", "copied": copied, "text": "" if copied else text,
            "message": said if copied else "Couldn't use the clipboard here"}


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


# ---------------------------------------------------------------- review: what a chat changed

def read_bytes(path):
    """A plain file's content, else None (a pipe put there isn't waited for)."""
    return td.bytes_to_compare(path, None)[0]


def git(root, *args, **options):
    """(ok, stdout, stderr) of git in a repository's top folder (td.git)."""
    code, out, err = td.git(root, *args, **options)
    return code == 0, out.decode("utf-8", "replace"), err.decode("utf-8", "replace")


def git_root(folder, roots=None):
    """The git repository folder is in, else None; roots: what one run found
    already, by folder (a review's files are mostly in a few folders: one git
    for each of those, not one for each file)."""
    if roots is not None and folder in roots:
        return roots[folder]
    root = td.git_top(folder)
    if roots is not None:
        roots[folder] = root
    return root


def git_original(path, missing=b"", roots=None):
    """A file's content as of git's HEAD: missing (b"": new since) for a
    file git doesn't have there, None outside a git repository."""
    root = git_root(os.path.dirname(path), roots)
    return None if root is None else td.git_committed(root, path, missing)


def git_executable(path):
    """Does git's last commit have path as an executable file?"""
    folder = os.path.dirname(path)
    while folder and not os.path.isdir(folder):
        folder = os.path.dirname(folder)
    root = git_root(folder) if folder else None
    if root is None:
        return False
    ok, out, _ = git(root, "ls-tree", "HEAD", "--", os.path.relpath(os.path.realpath(path), os.path.realpath(root)),
                     timeout=5)
    return ok and out.startswith("100755 ")


def backup_content(profiles, sessions, name):
    """A file-history backup's content, from the folder of a session that wrote the chat."""
    for p in profiles:
        for sid in sessions:
            data = read_bytes(p.path / "file-history" / sid / name)
            if data is not None:
                return data
    return None


def tool_originals(transcripts, wanted):
    """{file: (its content before the chat's first Edit or Write of it,
    whether that call made it (then b""))} for the files in wanted, from what
    those calls gave back (toolUseResult: type "create", else originalFile),
    oldest first. A first call that gave neither leaves the file out."""
    found, seen = {}, set()
    for t in transcripts:
        try:
            f = open(t, "rb")
        except OSError:
            continue
        with f:
            for line in f:
                if b'"toolUseResult"' not in line or b'"filePath"' not in line:
                    continue
                try:
                    e = json.loads(line)
                except (ValueError, RecursionError):
                    continue
                r = e.get("toolUseResult") if isinstance(e, dict) else None
                if not isinstance(r, dict) or not isinstance(r.get("filePath"), str) or not r["filePath"].startswith("/"):
                    continue
                full = os.path.normpath(r["filePath"])
                if full not in wanted or full in seen:
                    continue
                seen.add(full)
                if r.get("type") == "create":
                    found[full] = (b"", True)
                elif isinstance(r.get("originalFile"), str):
                    found[full] = (r["originalFile"].encode("utf-8"), False)  # ("": it was there, empty)
    return found


def edits_done(transcripts):
    """{file: [(when, tool, input) of the chat's edits of it that were carried out]}; {} when they can't all be read."""
    edits, waits = {}, {}
    for t in transcripts:
        try:
            f = open(t, "rb")
        except OSError:
            return {}
        with f:
            for line in f:
                try:
                    if td.EDIT_LINE.search(line):
                        e = json.loads(line)
                        for c in td.blocks_of(e)[1] if isinstance(e, dict) and e.get("type") == "assistant" else []:
                            inp = c.get("input") if c.get("name") in EDITS and isinstance(c.get("input"), dict) else {}
                            path = inp.get("file_path") or inp.get("notebook_path")
                            if isinstance(path, str) and isinstance(c.get("id"), str):
                                waits[c["id"]] = (os.path.normpath(path), (td.to_ms(e.get("timestamp")) or 0, c["name"], inp))
                    elif waits and b'"tool_result"' in line:
                        for tid, done in td.tool_results(td.result_entry(line)):
                            full, edit = waits.pop(tid, ("", None))
                            if edit and done:
                                edits.setdefault(full, []).append(edit)
                except (ValueError, RecursionError):
                    return {}
    return edits


def only_its_edits(edits, was, now):
    """Are a file's edits by the chat (edits_done's) all that's between was and now (its contents)? False when that can't
    be told."""
    try:
        text, now = was.decode("utf-8"), now.decode("utf-8")
    except UnicodeDecodeError:
        return False
    for _, name, inp in sorted(edits, key=lambda edit: edit[0]):
        text = td.apply_plan_tool(text, name, inp) if name != "NotebookEdit" else None
        if text is None:
            return False
    return text == now


def originals(profiles, path, cwd, roots=None, committed=None):
    """[(file, its content before the chat (b"" if it didn't exist; None if
    unknown), created)] of each file the chat changed (outside Claude's own
    folders), from Claude's backups, else what its Edit or Write calls gave
    back (a file outside the chat's folder has no backups), else git's last
    commit (roots: git_root's, for one run; committed: a set those files are
    added to)."""
    rec = td.chat_edits(path)
    skip = td.own_folders(profiles)
    unbacked = {td.absolute_path(key, cwd) for key, first in rec["files"].items() if first[0] is False}
    told = tool_originals([path, *td.subagent_transcripts(path)], unbacked) if unbacked else {}
    out = {}
    for key, first in sorted(rec["files"].items(), key=lambda f: f[1][0] is False):  # (named two ways: its backup)
        full = td.absolute_path(key, cwd)
        if not td.project_file(full, skip) or full in out:
            continue
        backup = first[0]
        if backup is None:
            original, created = b"", True  # it didn't exist yet
        elif backup is False:  # no backup on record: what its first call gave back, else git's last commit
            # (a file git doesn't have may have been there before the chat:
            # unknown, not new, so Undo never deletes it; one git has empty
            # was there, empty)
            original, created = told[full] if full in told else (git_original(full, missing=None, roots=roots), False)
        else:
            original, created = backup_content(profiles, rec["sessions"], backup), False
            if original is None:  # Claude removed the backup since
                original, backup = git_original(full, missing=None, roots=roots), False
        if backup is False and full not in told and committed is not None:
            committed.add(full)
        out[full] = (original, created)
    return [(f, o, c) for f, (o, c) in sorted(out.items())]


def is_text(data):
    return data is not None and b"\0" not in data[:8192]


def text_lines(data):
    """A text file's first lines (as many as a diff shows), [] for a binary one."""
    if not is_text(data):
        return []
    lines = data.decode("utf-8", "replace").splitlines()
    shown, size = [], 0
    for l in lines:
        if len(shown) >= td.DIFF_LINES or size > td.DIFF_CHARS:
            shown.append(f"… ({len(lines) - len(shown)} more lines)")
            break
        shown.append(l[:500])
        size += len(shown[-1])
    return shown


def file_diff(original, current, label):
    """(added, removed, diff lines) between two versions of a file; (None,
    None, []) for a binary one."""
    if not (is_text(original or b"") and is_text(current or b"")):
        return None, None, []
    old = (original or b"").decode("utf-8", "replace").splitlines()
    new = (current or b"").decode("utf-8", "replace").splitlines()
    # (difflib's time grows with the square of what it compares: in a long
    # file only the lines between those both start and end with are, with
    # the 3 around them it shows; a longer change shows its new lines, as
    # td.edit_diff)
    top, a, b = 0, old, new
    if len(old) + len(new) > td.DIFF_COMPARE_LINES:
        head, most = 0, min(len(old), len(new))
        while head < most and old[head] == new[head]:
            head += 1
        tail = 0
        while tail < most - head and old[-1 - tail] == new[-1 - tail]:
            tail += 1
        top, cut = max(0, head - 3), max(0, tail - 3)
        a, b = old[top:len(old) - cut], new[top:len(new) - cut]
    long = len(a) + len(b) > td.DIFF_COMPARE_LINES
    if long:
        def span(n):  # (as difflib writes it)
            return "%d" % (top + 1) if n == 1 else "%d,%d" % (top + (n > 0), n)
        note = ["Too long to compare here: %d new lines in place of %d" % (len(b), len(a))] if a and b else []
        diff = itertools.chain(["@@ -%s +%s @@" % (span(len(a)), span(len(b)))] + note, ("+" + line for line in b))
    else:
        diff = difflib.unified_diff(a, b, f"a/{label}", f"b/{label}", lineterm="", n=3)
        next(diff, None), next(diff, None)  # (its --- and +++ lines)
    added = removed = more = size = 0
    shown = []
    for l in diff:
        if l.startswith("@@"):
            if top and not long:  # (at the file's line numbers)
                m = td.HUNK_LINE.match(l)
                l = "@@ -%d%s +%d%s @@" % (int(m.group(1)) + top, m.group(2) or "", int(m.group(3)) + top, m.group(4) or "")
        elif l.startswith("+"):
            added += 1
        elif l.startswith("-"):
            removed += 1
        if len(shown) >= td.DIFF_LINES or size > td.DIFF_CHARS:
            more += 1
            continue
        shown.append(l[:500])
        size += len(shown[-1])
    if more:
        shown.append(f"… ({more} more lines)")
    if long:
        removed = len(a)
    return added, removed, shown


def commit_message(name, recap, reply):
    """A commit message from the chat's name and Claude's recap of it (else its last reply's first lines)."""
    title = td.short_text(name or "Changes from a Claude chat", 72)
    body = (recap or {}).get("text") if isinstance(recap, dict) else ""
    if not body and reply:
        body = "\n".join(reply.strip().split("\n\n")[:2])
    body = td.tidy_text(body or "", 1500)
    return title + ("\n\n" + body if body else "")


REVIEW_FILES = 1000  # changed files a Review shows, with their diffs; it says how many more there are


def chat_review(home, extra_dirs, chat_id, profile_key=None, reviewed_at=None, only=None):
    """{"ok", "files": [{"label", "path", "added", "removed", "diff",
    "created", "deleted", "binary", "unknown", "now" (with no earlier
    version kept: its first lines as they are now)}] (REVIEW_FILES at
    most), "unshown" (how many more), "tests", "editedAt",
    "message" (a commit message), "repos" (git roots of the files), "cwd",
    "name", "compared" (every file it compared, those as they were before
    too: a front end keeps the answer while none of them changes)} of what a
    chat changed, against the files before the chat (only: these files' alone,
    "unshown" the others)."""
    if not td.valid_id(chat_id):
        return {"ok": False, "message": f"Not a chat: {chat_id}"}
    profiles = td.discover_profiles(home, extra_dirs)
    profile, path = find_transcript(home, extra_dirs, chat_id, profile_key)
    if path is None:
        return {"ok": False, "message": NO_CHAT}
    name, cwd, _ = td.read_chat_info(path, path.stat().st_size)
    cwd = cwd or td.chat_folder(path) or ""
    files, repos, roots, compared, unshown = [], set(), {}, [], 0
    for full, original, created in originals(profiles, path, cwd, roots):
        compared.append(full)
        current, other = td.bytes_to_compare(full, td.DIFF_FILE_MAX)
        gone = current is None and other in ("", td.NOT_PLAIN)
        big = "" if current is not None or gone else other  # ("a file of 18 MB": not read, nor compared)
        if not big and original is not None and len(original) > td.DIFF_FILE_MAX:
            big = "a file of %d MB before the chat" % max(1, round(len(original) / (1 << 20)))
        if not big and original is not None and (current == original or (gone and original == b"" and created)):
            continue  # unchanged (or made and removed again)
        if len(files) >= REVIEW_FILES if only is None else full not in only:
            unshown += 1
            continue
        label = td.file_label(full, cwd, home)
        item = {"label": label, "path": full, "created": created, "deleted": gone,
                "unknown": original is None, "binary": False, "added": None, "removed": None, "diff": []}
        if big:
            item.update(diff=["Not compared here: %s" % big])
        elif original is not None:
            added, removed, diff = file_diff(original, current, label)
            item.update(added=added, removed=removed, diff=diff, binary=added is None)
        elif current is not None:  # (no earlier version: how it is now)
            item.update(now=text_lines(current), binary=not is_text(current))
        files.append(item)
        root = git_root(os.path.dirname(full) if os.path.isdir(os.path.dirname(full)) else cwd, roots)
        if root:
            repos.add(root)
    tests = td.chat_tests(path)
    peek = td.chat_peek(path) or {}
    return {"ok": True, "chatId": chat_id, "profileDir": profile.key, "name": name, "cwd": cwd, "files": files, "unshown": unshown,
            "tests": tests["run"], "editedAt": tests["editAt"], "repos": sorted(repos),
            "message": commit_message(name, peek.get("recap"), peek.get("reply")),
            "reviewedAt": reviewed_at, "compared": compared}


def chat_comparison(home, extra_dirs, chat_id, profile_key=None, wanted=()):
    """What a chat changed, for VS Code's changes view, made where the chat
    is (on an SSH host or in a container: there, for a VS Code window
    connected to it): {"ok", "message", "comparison": {"title", "folder",
    "items": [{"label", "path", "original", "created", "deleted"}]}}, as
    jump.py --changes --list gives this computer's: the files the review
    lists (originals), or those wanted (its title names one alone), original
    a copy of one before the chat in the cache (td.changes_folder); one with
    no earlier version, or over td.CHANGES_FILE_MAX or not a plain file now,
    left out and counted."""
    if not td.valid_id(chat_id):
        return {"ok": False, "message": f"Not a chat: {chat_id}"}
    profiles = td.discover_profiles(home, extra_dirs)
    _, path = find_transcript(home, extra_dirs, chat_id, profile_key)
    if path is None:
        return {"ok": False, "message": NO_CHAT}
    name, cwd, _ = td.read_chat_info(path, path.stat().st_size)
    cwd = cwd or td.chat_folder(path) or ""
    folder, items, unknown, skipped, more = None, [], 0, 0, 0
    for full, original, created in originals(profiles, path, cwd):
        if wanted and full not in wanted:
            continue
        if original is None:
            unknown += 1
            continue
        current, other = td.bytes_to_compare(full, td.CHANGES_FILE_MAX)
        if other:
            skipped += 1
            continue
        if current == original or (current is None and original == b"" and created):
            continue  # unchanged (or made and removed again)
        if len(items) >= REVIEW_FILES:
            more += 1
            continue
        if folder is None:
            folder = td.changes_folder(home)
        copy = folder / str(len(items)) / os.path.basename(full)
        copy.parent.mkdir()
        copy.write_bytes(original)
        items.append({"label": td.file_label(full, cwd, home), "path": full, "original": str(copy),
                      "created": created, "deleted": current is None})
    why = ([(unknown, "with no earlier version to compare with")] if unknown else []) + \
        ([(skipped, f"not compared here: over {td.CHANGES_FILE_MAX >> 20} MB, or not a plain file")] if skipped else []) + \
        ([(more, f"past the first {REVIEW_FILES:,}, not opened")] if more else [])
    if not items:
        return {"ok": False, "message": "No changed files to compare" + (f" ({'; '.join(f'{n} {w}' for n, w in why)})" if why else "")}
    message = "; ".join([f"{len(items)} changed file{'s' if len(items) != 1 else ''}"] + [f"{n} more {w}" for n, w in why])
    title = f"{name or 'Chat'}: all changes" + (f": {items[0]['label']}" if wanted and len(items) == 1 else "")
    return {"ok": True, "message": message, "comparison": {"title": title, "folder": cwd, "items": items}}


def compared_there(home, answer, host):
    """A host's comparison (chat_comparison there), naming its host, written
    here as a manifest for jump.py --open-comparison (in a folder of its own
    in the cache's changes folder, gone after a day as the others): the
    answer with "manifest", or one saying it isn't a comparison."""
    c = answer.get("comparison")
    items = c.get("items") if isinstance(c, dict) else None
    if not (isinstance(items, list) and items and isinstance(c.get("title"), str) and all(
            isinstance(i, dict) and all(isinstance(i.get(k), str) for k in ("label", "path", "original"))
            and i["path"].startswith("/") and td.remote_copy(i["original"]) for i in items)):
        return {"ok": False, "message": "That host's answer isn't a comparison Talpy Den can read"}
    comparison = {"title": c["title"], "folder": c["folder"] if isinstance(c.get("folder"), str) else "", "host": host,
                  "items": [{"label": i["label"], "path": i["path"], "original": i["original"],
                             "created": i.get("created") is True, "deleted": i.get("deleted") is True} for i in items]}
    manifest = td.changes_folder(home) / "changes.json"
    td.write_json_atomic(manifest, comparison, private=True)
    return dict(answer, comparison=comparison, manifest=str(manifest))


def unshown_said(n):
    return f"{n} more file{'s' if n != 1 else ''} it changed {'were' if n != 1 else 'was'}n't shown in Review: left as {'they are' if n != 1 else 'it is'}" \
        if n else ""


class LeftAlone:
    """The files Undo or Commit left alone, and why, for its answer."""

    MOST = 5  # reasons said; the files of the others are counted

    def __init__(self):
        self.why, self.linked = {}, False

    def add(self, label, exc):
        self.why.setdefault(exc.strerror or str(exc), []).append(td.show_controls(label))
        self.linked = self.linked or isinstance(exc, td.NotFollowed)

    def said(self, does, by_hand):
        """"Left 3 files alone: …"; of those behind a link, what Talpy Den does through none and what to do; "": none was left."""
        if not self.why:
            return ""
        groups, n = list(self.why.items()), sum(map(len, self.why.values()))
        rest = sum(len(names) for _, names in groups[self.MOST:])
        each = ["%s%s (%s)" % (", ".join(names[:2]), f" and {len(names) - 2} more" if len(names) > 2 else "", why)
                for why, names in groups[:self.MOST]]
        return f"Left {n} file{'s' if n != 1 else ''} alone: " + "; ".join(each) + (f"; and {rest} more" if rest else "") + "." \
            + (f" Talpy Den doesn't {does} through such links, as an agent could have put them there. {by_hand}" if self.linked else "")


def undo(home, extra_dirs, chat_id, profile_key=None, wanted=(), shown=None):
    """Put the files a chat changed (all its Review showed, shown: none but
    those are touched, None: those it shows now; or only those in wanted)
    back as they were before it: (ok, message). A file it made is removed,
    one it removed comes back; one whose earlier version isn't known stays,
    as does one behind a link an agent could have put there (td.real_way), and one of
    which only git's last commit is known, when you changed it too."""
    profiles = td.discover_profiles(home, extra_dirs)
    profile, path = find_transcript(home, extra_dirs, chat_id, profile_key)
    if path is None:
        return False, NO_CHAT
    for entry, _, _ in td.live_entries_all(profiles):
        if entry.get("sessionId") == chat_id and td.session_state(entry) == "working":
            return False, "It's at work: undo once its turn has ended"
    _, cwd, _ = td.read_chat_info(path, path.stat().st_size)
    cwd = cwd or td.chat_folder(path) or ""
    done, unknown, unshown, left, started = 0, 0, 0, LeftAlone(), td.start_folder(path)
    if not wanted and shown is None:
        shown = [f["path"] for f in chat_review(home, extra_dirs, chat_id, profile_key).get("files") or []]
    wanted, one, committed, edits = set(wanted or shown), bool(wanted), set(), None
    for full, original, created in originals(profiles, path, cwd, committed=committed):
        if full not in wanted:
            if not one and original is not None:
                current = read_bytes(full)
                unshown += current != original and not (current is None and original == b"" and created)
            continue
        if original is None:
            unknown += 1
            continue
        try:
            # (through a link in your home folder, ~/.bashrc say: the file it
            # points to is the one the chat changed, and the link stays)
            real = td.real_way(full, started, home)
            folder, name = os.path.split(real)
            current = read_bytes(real)
            if original == b"" and created:
                if current is not None:
                    with td.real_folder(folder) as at:
                        os.unlink(name, dir_fd=at)
                    done += 1
            elif current != original:
                if current is not None and full in committed:
                    edits = edits_done([path, *td.subagent_transcripts(path)]) if edits is None else edits   # (read once)
                    if not only_its_edits(edits.get(full, ()), original, current):
                        raise OSError(errno.ESTALE, "no earlier version kept, and it has other changes since git's last commit")
                mode = None  # (as the file is now, else as you'd make it)
                # (with your umask, not this run's private one: a file or
                # folder it brings back is as you'd have made it)
                with td.your_umask():
                    if current is None and git_executable(real):  # (a script it removed runs again)
                        own = os.umask(0o077)
                        os.umask(own)
                        mode = 0o666 & ~own
                        mode |= (mode & 0o444) >> 2
                    with td.real_folder(folder, make=True) as at:
                        td.write_atomic(name, original, mode, folder=at)
                done += 1
        except OSError as exc:
            left.add(td.file_label(full, cwd, home), exc)
    alone = left.said("change files", "To undo by hand, open the file the link leads to: Review shows what the chat changed.")
    message = f"Put back {done} file{'s' if done != 1 else ''} as before the chat" if done else "" if alone else "Nothing to put back"
    if unknown:
        message += f"{' ' if message else ''}({unknown} with no earlier version kept)"
    return not alone, ". ".join(filter(None, (message, unshown_said(unshown), alone)))


def commit(home, extra_dirs, chat_id, message, profile_key=None, wanted=(), shown=None):
    """Commit only the files a chat changed (those its Review showed, as undo;
    or those in wanted), in each git repository they're in, with message:
    (ok, what happened)."""
    message = (message or "").strip()
    if not message:
        return False, "Write a commit message first"
    review = chat_review(home, extra_dirs, chat_id, profile_key, only=set(wanted) or (None if shown is None else set(shown)))
    if not review.get("ok"):
        return False, review.get("message") or "Can't read the chat"
    by_repo, roots, checked, alone = {}, {}, {}, LeftAlone()
    started = td.start_folder(find_transcript(home, extra_dirs, chat_id, profile_key)[1])
    for f in review["files"]:
        try:
            # (by its real folder, as git names the repository: ~/work may be a link)
            real = td.real_way(f["path"], started, home, last=False)
        except OSError as exc:  # (it would be committed in the repository a link leads to)
            alone.add(f["label"], exc)
            continue
        if os.path.isdir(real) and not os.path.islink(real):  # (git would take all that's in it)
            alone.add(f["label"], OSError(errno.EISDIR, "it's a folder now"))
            continue
        folder = os.path.dirname(real)
        while folder and not os.path.isdir(folder):
            folder = os.path.dirname(folder)
        root = git_root(folder, roots) if folder else None
        if root:
            at = td.git_root(folder)
            try:
                if at not in checked:
                    checked[at] = None
                    td.own_repository(at, home)
            except OSError as exc:
                checked[at] = exc
            if checked[at]:
                alone.add(f["label"], checked[at])
                continue
            by_repo.setdefault(root, []).append(os.path.relpath(real, os.path.realpath(root)))
    alone = ". ".join(filter(None, ("" if wanted else unshown_said(review.get("unshown")),
                                    alone.said("commit", "If they're yours, commit by hand."))))
    if not by_repo:
        return False, f"Nothing committed. {alone}" if alone else "None of its files is in a git repository"
    for root in sorted(by_repo):
        why = unfinished(root)
        if why:
            return False, f"Nothing committed: {why} in {td.short_path(root, home)}. Finish that first, then commit"
    done, ignored = [], 0
    for root, paths in sorted(by_repo.items()):
        # (git refuses to add a file it ignores, a .env say: those are left out)
        _, out, _ = git(root, "check-ignore", "-z", "--stdin", data="\0".join(paths).encode(), literal=False)
        left_out = set(out.split("\0")) - {""}
        ignored += len(left_out)
        paths[:] = [p for p in paths if p not in left_out]
        # (one git took out already, by git mv or a commit of Claude's: git add refuses it, and
        # the commit takes it only while the last one still has it)
        gone = [p for p in paths if not os.path.lexists(os.path.join(root, p))]
        taken_out = set(gone) - (listed(root, "ls-files", gone) if gone else set())
        committed = taken_out - listed(root, "ls-tree", gone, "-r", "--name-only", "HEAD") if taken_out else set()
        paths[:] = [p for p in paths if p not in committed]
        if not paths:
            continue
        made = f"Committed in {', '.join(done)}. Then " if done else ""
        # (of a new file git is only told that it's there, and that is taken back if there's no commit: what you had
        # staged stays as it was)
        new = [p for p in paths if p not in taken_out]
        new = sorted(set(new) - listed(root, "ls-files", new)) if new else []

        def not_made(why):
            if new:
                git(root, "update-index", "--force-remove", "--", *new, reading=False)
            return False, f"{made}git commit in {td.short_path(root, home)}: {why}"
        with td.your_umask():   # (a hook of the repository's may write files)
            ok, _, err = git(root, "add", "-N", "--", *new, reading=False) if new else (True, "", "")
            if not ok:
                return False, f"{made}git add in {td.short_path(root, home)}: {last_line(err)}"
            try:   # (again, as an agent at work can swap it meanwhile)
                td.own_repository(root, home)
            except OSError as exc:
                return not_made(exc.strerror)
            ok, out, err = git(root, "commit", "-q", "-F", "-", "--only", "--", *paths, data=message.encode(), timeout=120,
                               reading=False)
        if not ok:
            return not_made(last_line(err or out))
        ok, head, _ = git(root, "rev-parse", "--short", "HEAD")
        done.append(f"{td.short_path(root, home)} ({head.strip()})" if ok else td.short_path(root, home))
    alone = f". {alone}" if alone else ""
    if not done and not ignored:
        return False, "Nothing to commit: its files are gone, and git's last commit has them gone too" + alone
    if not done:
        return False, "Nothing to commit: git ignores " + ("its file" if ignored == 1 else f"all {ignored} of its files") + alone
    n = sum(len(p) for p in by_repo.values())
    left = f" (left out {ignored} file{'s' if ignored != 1 else ''} git ignores)" if ignored else ""
    return True, f"Committed {n} file{'s' if n != 1 else ''} in " + ", ".join(done) + left + alone


UNFINISHED = (("rebase-merge", "a rebase"), ("rebase-apply/applying", "git am"), ("rebase-apply", "a rebase"), ("MERGE_HEAD", "a merge"),
              ("CHERRY_PICK_HEAD", "a cherry-pick"), ("REVERT_HEAD", "a revert"))


def unfinished(root):
    """Why there's no commit to make in a repository now ("a merge is under way", "a.py has a conflict"), else "": one of its files
    has a conflict (with its <<<<<<< in it, it would count as resolved), or it's in the middle of a merge or a cherry-pick, where
    git makes none of some files alone. A rebase you stopped yourself to commit something is none of these."""
    code, out, _ = td.git(root, "rev-parse", "--git-dir")
    at = os.path.join(root, os.fsdecode(out).rstrip("\n")) if code == 0 else ""
    there = {name for name, _ in UNFINISHED if at and os.path.lexists(os.path.join(at, name))}
    conflicts = sorted(line.split("\t", 1)[1] for line in git(root, "ls-files", "-u", "-z")[1].split("\0") if "\t" in line)
    if not conflicts and not there & {"MERGE_HEAD", "CHERRY_PICK_HEAD"}:
        return ""
    what = next((what for name, what in UNFINISHED if name in there), "")
    return f"{what} is under way" if what else f"{td.show_controls(conflicts[0])} has a conflict"


def listed(root, command, paths, *options):
    """Those of paths a git command that lists files (ls-files: its index's, ls-tree) knows."""
    return set(git(root, command, *options, "-z", "--", *paths)[1].split("\0"))


def last_line(text):
    lines = [l.strip() for l in (text or "").splitlines() if l.strip()]
    return lines[-1] if lines else "failed"


# ---------------------------------------------------------------- marked reviewed

def mark_reviewed(cache_root, chat_id, host="", on=True, now_ms=None):
    """Mark a chat (of host) reviewed now, or not reviewed (0: also if it
    changed its files before td.reviewed_since)."""
    now_ms = int(time.time() * 1000) if now_ms is None else now_ms
    td.private_dir(cache_root)
    with td.own_lock(cache_root, "reviewed"):
        since = td.reviewed_since(cache_root, now_ms)
        chats = {k: v for k, v in td.load_reviewed(cache_root).items() if v == 0 or now_ms - v < td.REVIEWED_KEEP_MS}
        chats[td.review_key(chat_id, host)] = now_ms if on else 0
        td.write_json_atomic(cache_root / td.REVIEWED, {"since": since, "chats": chats})


# ---------------------------------------------------------------- the hooks in Claude's settings
#
# Two hooks the widget can put in each Claude profile's settings.json, and
# take out again: the permission hook (--relay: permission prompts and
# Claude's questions answered from the widget) and the live hook (--live:
# each step of each chat as it happens). Each runs from a copy in
# ~/.local/share/talpy-den, named in the hook list of each of its events.

HOOK_FILE = td.PERMISSION_HOOK_FILE
HOOK_TIMEOUT_S = 86400
# the events the live hook folds (live_hook.py); Claude doesn't wait for it (async)
LIVE_EVENTS = ("SessionStart", "UserPromptSubmit", "PreToolUse", "PostToolUse", "PostToolUseFailure",
               "PermissionRequest", "Notification", "Stop", "StopFailure", "SubagentStart", "SubagentStop",
               "PreCompact", "SessionEnd")
TOOL_EVENTS = ("PreToolUse", "PostToolUse", "PostToolUseFailure", "PermissionRequest")
HOOKS = {
    "relay": {"file": HOOK_FILE, "source": "permission_hook.py", "events": ("PermissionRequest",),
              "python": "-I", "entry": {"timeout": HOOK_TIMEOUT_S}},
    "live": {"file": td.LIVE_HOOK_FILE, "source": "live_hook.py", "events": LIVE_EVENTS,
             "python": "-I -S", "entry": {"async": True, "timeout": 10}},
}


def hook_command(path, kind="relay"):
    """The hook's command in settings.json. Claude runs it with sh -c: exec
    has the shell give way to the hook, so Claude is the hook's parent (dash,
    Debian's and Ubuntu's sh, would stay in between); the path is quoted (a
    folder name may have a space). A copy that isn't there any more (its
    folder cleaned up by hand) is no answer: the command ends with status 0
    and Claude asks as it would without the hook (python3 would end with 2,
    which Claude takes as a refusal). An entry written before (python3 …
    PATH, no exec, no quotes, no check) is still the hook's (is_ours):
    upgrade_hooks, or turning it on again, replaces it."""
    path = shlex.quote(str(path))
    return f"[ -f {path} {td.HOOK_GUARD} exec python3 {HOOKS[kind]['python']} {path}"


def settings_files(home, extra_dirs, create=False):
    """Each Claude profile's settings.json, once per real file (also of a
    ~/.claude that Claude has had no chat in yet): td.claude_settings_files.
    create: when there's none (Claude Code installed but not started yet, so
    no ~/.claude), Claude Code's default one, ~/.claude/settings.json, which
    it reads when it first starts (else a hook turned on is in no file)."""
    files = td.claude_settings_files(home, td.discover_profiles(home, extra_dirs))
    if not files and create:
        files = [Path(home) / ".claude" / "settings.json"]
    return files


def is_ours(hook, kind="relay"):
    command = str(hook.get("command") or "") if isinstance(hook, dict) else ""
    # (also the copy an earlier version put in its first folder, claude-widget)
    return HOOKS[kind]["file"] in command and ("talpy-den" in command or "claude-widget" in command)


def has_hook(settings, kind="relay"):
    """Whether settings name the hook, in each of its events."""
    hooks = settings.get("hooks") if isinstance(settings, dict) else None
    if not isinstance(hooks, dict):
        return False
    return all(any(is_ours(h, kind) for g in hooks.get(event) or [] if isinstance(g, dict) for h in g.get("hooks") or [])
               for event in HOOKS[kind]["events"])


def set_hook(settings, command, on, kind="relay"):
    """settings with the widget's hook in each of its events (on) or out of them."""
    hooks = settings.setdefault("hooks", {}) if on else settings.get("hooks") or {}
    for event in HOOKS[kind]["events"]:
        kept = []
        for g in hooks.get(event) or []:
            if not isinstance(g, dict):
                continue
            rest = [h for h in g.get("hooks") or [] if not is_ours(h, kind)]
            if rest:
                kept.append(dict(g, hooks=rest))
        if on:
            entry = dict({"type": "command", "command": command}, **HOOKS[kind]["entry"])
            kept.append(dict({"matcher": "*"} if event in TOOL_EVENTS else {}, hooks=[entry]))
        if kept:
            hooks[event] = kept
        else:
            hooks.pop(event, None)
    if not hooks and "hooks" in settings:
        settings.pop("hooks")
    return settings


def hook_path(home, kind="relay"):
    return Path(os.environ.get("XDG_DATA_HOME") or home / ".local" / "share") / "talpy-den" / HOOKS[kind]["file"]


def write_settings(path, data):
    """Write a settings.json (through a link, keeping its mode): one writer
    of Claude's settings for every helper (talpy_den.write_claude_settings)."""
    td.write_claude_settings(path, data)


def upgrade_hooks(home, extra_dirs=()):
    """Settings that name a hook with the command an older version wrote get
    today's (hook_command) in each of its events, as turning it on again
    would do: how many files changed."""
    changed = 0
    with td.claude_settings_lock(home):  # (read to written: another helper's change isn't lost)
        for path in settings_files(home, extra_dirs):
            data = td.read_json(path)
            if not isinstance(data, dict):
                continue
            hooks = data.get("hooks") if isinstance(data.get("hooks"), dict) else {}
            before = json.dumps(data, sort_keys=True)
            for kind in HOOKS:
                command = hook_command(hook_path(home, kind), kind)
                if any(is_ours(h, kind) and h.get("command") != command for event in HOOKS[kind]["events"]
                       for g in hooks.get(event) or [] if isinstance(g, dict) for h in g.get("hooks") or []):
                    set_hook(data, command, True, kind)
            if json.dumps(data, sort_keys=True) != before:
                write_settings(path, data)
                changed += 1
    return changed


def install_hook(home, extra_dirs, on, kind, source=None, keep_copy=False):
    """Put the hook in each profile's settings (on) or take it out: how many
    settings files changed (ValueError: one isn't JSON). source: the hook's
    code (else its file next to this one): a copy that's there is replaced
    only by a newer one (place_hook). keep_copy: taken out, its copy stays
    (chats Talpy Chat started name it in settings of their own)."""
    target = hook_path(home, kind)
    if on:
        placed, why = place_hook(home, kind, source)
        if placed is None:
            raise ValueError("Talpy Den couldn't put its hook in place: " + why)
    changed = 0
    with td.claude_settings_lock(home):  # (read to written: another helper's change isn't lost)
        for path in settings_files(home, extra_dirs, create=on):
            data = td.read_json(path)
            if data is None and not path.exists():
                if not on:
                    continue
                data = {}
            if not isinstance(data, dict):
                raise ValueError(f"{td.short_path(str(path), home)} isn't JSON Talpy Den can change")
            before = json.dumps(data, sort_keys=True)
            set_hook(data, hook_command(target, kind), on, kind)
            if json.dumps(data, sort_keys=True) == before:
                continue  # (as it was: the file isn't touched)
            write_settings(path, data)
            changed += 1
    if not on and not keep_copy:
        try:
            target.unlink()
        except OSError:
            pass
    return changed


def relay(home, extra_dirs, on, source=None, keep_copy=False):
    """Put the permission hook in each profile's settings (on) or take it
    out: (ok, message). source: the hook's code (else permission_hook.py
    next to this file). keep_copy: taken out, the chats Talpy Chat started
    keep theirs (hooked_chats: they still answer their prompts in Talpy
    Chat); else its copy goes, and they ask in their own prompt."""
    try:
        changed = install_hook(home, extra_dirs, on, "relay", source, keep_copy)
    except ValueError as exc:
        return False, str(exc)
    if on:
        return True, "Permission prompts can be answered from Talpy Den" + ("" if changed else " (they could already)")
    if keep_copy:
        return True, "Permission prompts are answered in the chats, but for the chats started from Talpy Chat"
    return True, "Permission prompts are answered in the chats only"


def hooked_chats(home, extra_dirs):
    """How many background chats answer their prompts in Talpy Chat with the
    hook of their own Talpy Chat gave them (their jobs' saved options name
    it: talpy_den.hook_settings), on each profile."""
    count = 0
    for profile in td.discover_profiles(home, extra_dirs):
        try:
            jobs = list((profile.path / "jobs").iterdir())
        except OSError:
            continue
        for job in jobs:
            record = td.read_json(job / "state.json")
            if isinstance(record, dict) and td.hook_settings(record.get("respawnFlags")):
                count += 1
    return count


def forget_hook(home, extra_dirs):
    """An SSH host (or a container) taken off Talpy Den's list: the permission
    hook's copy Talpy Chat put there, and its requests folder, go, unless a
    chat Talpy Chat started there still runs (it would ask in its own prompt
    then) or the hook is on for every chat there (its settings name the copy).
    {"ok", "message", "kept": the chats that run with it, or "every"}."""
    if relay_status(home, extra_dirs)["some"]:
        return {"ok": True, "kept": "every", "message": "Its permission hook stays: it's on for every chat there"}
    running = 0
    for entry, runs_on, _holder in td.live_entries_all(td.discover_profiles(home, extra_dirs)):
        if entry.get("kind") == "bg" and td.valid_id(entry.get("jobId") or "") and not entry.get("spare"):
            job = td.read_job([runs_on], entry["jobId"])
            running += bool(isinstance(job, dict) and td.hook_settings(job.get("respawnFlags")))
    if running:
        return {"ok": True, "kept": running, "message": plural(running, "chat") + " Talpy Chat started there still "
                + ("runs" if running == 1 else "run") + ": its permission hook stays there for them"}
    # (a request waiting there is a hook still waiting: a chat that runs where this one can't see it, as in a
    # home shared over the network; nothing goes then, and the folder only once it's empty)
    folder = td.requests_dir(td.cache_dir(home))
    if any(n.endswith(".json") and not n.endswith(".answer.json") for n in td.names_in(folder)):
        return {"ok": True, "kept": "asking", "message": "A chat there is asking something through its permission hook: it stays"}
    gone = []
    target = hook_path(home)
    try:
        target.unlink()
        gone.append(target.name)
    except OSError:
        pass
    try:
        if folder.is_dir() and not folder.is_symlink():
            for name in td.names_in(folder):   # (answers nobody took)
                (folder / name).unlink()
            folder.rmdir()
            gone.append(folder.name)
    except OSError:
        pass
    return {"ok": True, "message": "Talpy Den's permission hook and its requests are gone from there" if gone else "Nothing of Talpy Chat's there"}


def live(home, extra_dirs, on, source=None):
    """Live mode: the live hook in each profile's settings (on) or out of
    them: (ok, message)."""
    try:
        changed = install_hook(home, extra_dirs, on, "live", source)
    except ValueError as exc:
        return False, str(exc)
    if on:
        return True, "Chats show each step as it happens" + ("" if changed else " (they did already)")
    return True, "Chats show their steps at each check"


def place_hook(home, kind="relay", source=None):
    """The hook's copy in Talpy Den's data folder (a chat Talpy Chat starts
    names it in settings of its own, while the setting for every chat may be
    off): (its path, or None and why not). One that's there stays, unless
    source (the hook's code, sent by the computer that asks: on an SSH host
    or in a container this file comes on stdin, without the hooks) is newer
    (its HOOK_REVISION, as talpy_den.refresh_hooks has it: front ends of
    other versions never make it older). With none there, it's written from
    source, else from the hook next to this file: in one go, 0600, in a
    folder only you may write in (td.safe_folder: Claude runs it as you)."""
    target = hook_path(home, kind)
    why = td.safe_folder(target.parent)
    if why:
        return None, why
    try:   # (a copy that isn't a plain file of yours alone is no copy: it's written anew)
        installed = target.read_bytes() if td.own_file(target) else None
    except OSError:
        installed = None
    new = source.encode("utf-8") if isinstance(source, str) else None
    if installed is not None and (new is None or td.hook_revision(new) <= td.hook_revision(installed)):
        return target, ""
    if new is None:
        try:
            new = (Path(__file__).resolve().parent / HOOKS[kind]["source"]).read_bytes()
        except (OSError, NameError):
            return None, "its code isn't here to copy"
    try:
        td.write_atomic(target, new, mode=0o600)
    except OSError as exc:
        return None, f"couldn't write {td.short_path(str(target), home)}: {exc.strerror or exc}"
    return target, ""


# Claude's predicted next prompt (its grey suggestion in a terminal), for a
# chat Talpy Chat starts or wakes while Suggest replies is on: a background
# chat writes it into its job's record (suggestedReply) once a reply of
# Claude's ends asking you something, and Talpy Chat shows it as the first
# chip. Off by default for many accounts (a flag of Claude's own, and off
# near a usage limit): this turns it on for that chat alone (Claude Code
# 2.1.318, live-checked)
PREDICT_ENV = {"CLAUDE_CODE_ENABLE_PROMPT_SUGGESTION": "true"}


def hook_copy(home, kind="relay", source=None):
    """place_hook's path, or None (no hook here to copy, or nowhere safe to put it)."""
    return place_hook(home, kind, source)[0]


def chat_hook_of(home, profile, source=None, predict=False, hook=True):
    """Settings of its own for one chat, as claude --settings takes them
    (JSON). The permission hook (the same entry --relay on writes), so a
    background chat Talpy Chat starts or wakes asks its permission prompts
    and questions where Talpy Chat answers them: it has no terminal to ask
    in. Here, on an SSH host or in a container (source: the hook's code,
    from the computer that asks: place_hook). {"settings": that JSON or
    None, "hooked": whether Talpy Chat answers what the chat asks, "why":
    why not}. No hook of its own when the profile's own settings have the
    hook (on for every chat: it would run twice; hooked all the same), or
    managed settings let only their own hooks run (not hooked); none either
    with hook False. predict: Claude's predicted reply on too (PREDICT_ENV)."""
    settings, hooked, why = {}, False, ""
    if not hook:
        pass
    elif td.managed_hooks_only():
        why = "managed settings let only their own hooks run"
    elif has_hook(td.read_json(profile.path / "settings.json") or {}):
        hooked = True
    else:
        target, why = place_hook(home, source=source)
        if target is None:
            why = "Talpy Den couldn't put its permission hook in place: " + why
        else:
            settings, hooked, why = set_hook({}, hook_command(target), True), True, ""
    if predict:
        settings["env"] = dict(PREDICT_ENV)
    return {"settings": json.dumps(settings, separators=(",", ":")) if settings else None, "hooked": hooked, "why": why}


def chat_hook(home, profile, source=None, predict=False):
    """chat_hook_of's settings: the JSON, or None."""
    return chat_hook_of(home, profile, source, predict)["settings"]


def relay_status(home, extra_dirs, kind="relay"):
    """{"ok", "on", "some", "settings"; the permission hook's: "hooked", how many
    chats Talpy Chat started answer their prompts with a hook of their own}."""
    files = settings_files(home, extra_dirs)
    on = [has_hook(td.read_json(p) or {}, kind) for p in files]
    out = {"ok": True, "on": bool(on) and all(on), "some": any(on), "settings": [str(p) for p in files]}
    if kind == "relay":
        out["hooked"] = hooked_chats(home, extra_dirs)
    return out


# ---------------------------------------------------------------- command line

# ---------------------------------------------------------------- your terminal's font
#
# The chat pane shows the conversation in it, as Claude's own terminal does:
# the terminal the widget opens chats in (System Settings > Default
# Applications, else Konsole), from its own settings. "" when it says none
# (Konsole's built-in profile: the desktop's fixed-width font, which the
# pane takes then, if it is one).

TERMINAL_FILE_MAX = 1 << 20


def read_small(path):
    try:
        if os.path.getsize(path) > TERMINAL_FILE_MAX:
            return ""
        with open(path, encoding="utf-8", errors="replace") as f:
            return f.read()
    except OSError:
        return ""


def ini_value(text, group, key):
    """key's value in [group] of an INI-like file (None: no such line)."""
    current = None
    for line in text.splitlines():
        line = line.strip()
        if line.startswith("["):
            current = line
        elif current == group and "=" in line and line.split("=", 1)[0].strip() == key:
            return line.split("=", 1)[1].strip()
    return None


def config_home(home):
    return Path(os.environ.get("XDG_CONFIG_HOME") or home / ".config")


def konsole_font(home):
    """Konsole's default profile's font family (Yakuake's too, it uses Konsole's profiles)."""
    for rc in ("konsolerc", "yakuakerc"):
        name = ini_value(read_small(config_home(home) / rc), "[Desktop Entry]", "DefaultProfile")
        if not name or "/" in name:
            continue
        data_dirs = [os.environ.get("XDG_DATA_HOME") or str(home / ".local/share")] \
            + (os.environ.get("XDG_DATA_DIRS") or "/usr/local/share:/usr/share").split(":")
        for d in data_dirs:
            font = ini_value(read_small(Path(d) / "konsole" / name), "[Appearance]", "Font")
            if font:
                return font.split(",", 1)[0].strip()
    return ""


def first_match(text, pattern):
    m = re.search(pattern, text, re.M)
    return m.group(1).strip().strip("\"'") if m else ""


def other_terminal_font(home, name):
    """The font family a terminal other than Konsole is set to, from its own settings ("" if none)."""
    cfg = config_home(home)
    if name == "kitty":
        value = first_match(read_small(cfg / "kitty/kitty.conf"), r"^\s*font_family\s+(.+?)\s*$")
        if value.startswith("family="):  # (kitty 0.36: font_family family="X" style=…)
            value = first_match(value, r"family=(\"[^\"]+\"|'[^']+'|\S+)")
        return "" if value == "monospace" else value
    if name == "alacritty":
        text = read_small(cfg / "alacritty/alacritty.toml") or read_small(cfg / "alacritty/alacritty.yml")
        return first_match(text, r"family\s*[=:]\s*(\"[^\"]+\"|'[^']+'|[^\s#]+)")
    if name in ("foot", "footclient"):
        value = ini_value(read_small(cfg / "foot/foot.ini"), "[main]", "font") \
            or first_match(read_small(cfg / "foot/foot.ini"), r"^\s*font\s*=\s*(.+)$")
        return re.split(r"[:,]", value or "", maxsplit=1)[0].strip()
    if name == "ghostty":
        return first_match(read_small(cfg / "ghostty/config"), r"^\s*font-family\s*=\s*(.+?)\s*$")
    if name == "wezterm":
        text = read_small(cfg / "wezterm/wezterm.lua") or read_small(home / ".wezterm.lua")
        return first_match(text, r"wezterm\.font(?:_with_fallback)?\s*\(\s*\{?\s*(?:family\s*=\s*)?(\"[^\"]+\"|'[^']+')")
    if name == "xfce4-terminal":
        text = read_small(cfg / "xfce4/terminal/terminalrc")
        if (ini_value(text, "[Configuration]", "FontUseSystem") or "").upper() == "TRUE":
            return ""
        return re.sub(r"\s+\d+(\.\d+)?$", "", ini_value(text, "[Configuration]", "FontName") or "")
    return ""


def terminal_font(home):
    """{"ok", "family", "terminal"}: your terminal's font family ("" when it names none)."""
    chosen = ini_value(read_small(config_home(home) / "kdeglobals"), "[General]", "TerminalApplication")
    try:
        name = Path(shlex.split(chosen)[0]).name if chosen else ""
    except ValueError:
        name = ""
    if name and name not in ("konsole", "yakuake"):
        return {"ok": True, "family": other_terminal_font(home, name), "terminal": name}
    return {"ok": True, "family": konsole_font(home), "terminal": "konsole"}


def take_text(cache_root, name):
    """The message in a file of the cache (text-*.txt), which goes once read
    (one command-line argument holds 128 KiB at most); None if it isn't one."""
    f = Path(os.path.abspath(name))
    if f.parent != Path(os.path.abspath(str(cache_root))) or not (f.name.startswith("text-") and f.name.endswith(".txt")):
        return None
    try:
        return f.read_text(encoding="utf-8")
    except (OSError, ValueError):
        return None
    finally:
        try:
            f.unlink()
        except OSError:
            pass


def reply_text(home, extra_dirs, chat_id, profile_key, key):
    """--reply-text: the whole text of the reply (or prompt) with that key."""
    if not td.valid_id(chat_id) or not key:
        return {"ok": False, "message": f"Not a chat: {chat_id}" if not td.valid_id(chat_id) else "Which message?"}
    _, path = find_transcript(home, extra_dirs, chat_id, profile_key)
    if path is None:
        return {"ok": False, "missing": True, "message": NO_CHAT}
    import replies
    text = replies.whole_text(path, key)
    return {"ok": True, "text": text} if text is not None else {"ok": False, "message": "That message isn't in the chat anymore"}


def side_part(home, extra_dirs, chat_id, profile_key, key):
    """--side-question --part: where a part from that message starts, and its tokens (side.part_of)."""
    if not td.valid_id(chat_id):
        return {"ok": False, "message": f"Not a chat: {chat_id}"}
    if not td.side_since_ok(key):
        return {"ok": False, "message": "Which message?"}
    _, path = find_transcript(home, extra_dirs, chat_id, profile_key)
    if path is None:
        return {"ok": False, "missing": True, "message": NO_CHAT}
    import side
    try:
        return {"ok": True, "part": side.part_of(path, key)}
    except OSError as exc:
        return {"ok": False, "message": exc.strerror or str(exc)}


def side_question(home, extra_dirs, cache_root, chat_id, host, profile_key, question, pick, rest, ask=None,
                  since=None):
    """--side-question: the question kept as on its way (another window, or
    this one opened again, shows it so), put to a copy of the chat here
    (side.ask) or on host (rest: the arguments as it gets them, with the
    chat's earlier answers), its answer or why none came kept with it.
    ask: side.ask's stand-in (tests)."""
    ok, said, item, items, v = td.ask_side(cache_root, chat_id, host, question, pick, since=since)
    if not ok:
        return {"ok": False, "message": said, **({"sides": items, "sidesV": v} if v else {})}
    history = td.side_history(items, item["id"])
    if host:
        answer = forward(host, rest + ["--history", json.dumps(history)], "--side-question")
    else:
        if ask is None:
            import side
            ask = side.ask
        try:
            answer = ask(home, extra_dirs, profile_key, chat_id, item["q"], item["pick"], history, since=since)
        except Exception as exc:   # (never left on its way)
            answer = {"ok": False, "message": f"{type(exc).__name__}: {exc}"}
    got = answer.get("answer") if answer.get("ok") else None
    items, v = td.finish_side(cache_root, chat_id, host, item["id"], got,
                              "" if got else (answer.get("message") or "Claude couldn't answer it"),
                              answer.get("model") if isinstance(answer.get("model"), str) else "",
                              answer.get("synthetic") is True, part=answer.get("from"))
    side = next((s for s in items if s["id"] == item["id"]), None)
    return {"ok": bool(got), "message": "" if got else (answer.get("message") or "Claude couldn't answer it"),
            "side": side, "sides": items, "sidesV": v}


# The modules each action imports, sent along with this file to an SSH host
# (each is ~10-40 ms more to send and compile there); any other action gets them all
ACTION_MODULES = {
    "--conversation": ("reply_words.py", "replies.py", "commands.py", "turns.py", "chatpick.py", "made.py", "shells.py"),
    "--made": ("made.py",), "--named": ("made.py",), "--bookmark": (), "--side-question": ("side.py",),
    "--complete": ("commands.py",), "--replies": ("reply_words.py", "replies.py"),
    "--reply-text": ("reply_words.py", "replies.py"), "--hide-reply": ("reply_words.py", "replies.py"),
    "--set-options": ("chatpick.py",),
    "--send": (), "--start": (), "--answer": (), "--interrupt": (), "--remote-control": (), "--keys": (), "--type-in": (),
    "--relay": (),
    "--live": (), "--review": (), "--compare": (), "--undo": (), "--commit": (),
}
HOST_KEYS_TIMEOUT = 90   # (an answer by keys: a note with a No is typed there as a message, which takes up to about 45 s)
HOST_SIDE_TIMEOUT = td.SIDE_WAIT_S + 60   # (a side question there: its wait, and claude found there)
MAY_HAVE = {   # (what's said when it isn't known whether it was done; there: on a host)
    "--start": td.MAY_HAVE_STARTED,
    "--send": td.MAY_HAVE_GONE,
    "--answer": "{what}: your answer may have arrived{there}, so look at the chat before you answer again",
    "--keys": "{what}: your answer may have arrived{there}, so look at the chat before you answer again"}


def answered(ok, said, *changed):
    """What came of an answer (ok None: nobody knows whether it was given; changed: what's said when something else, or
    nothing, is asked by now)."""
    return {"ok": bool(ok), "message": said, **({"maybe": True} if ok is None else {}), **({"changed": True} if not ok and said in changed else {})}


# What of Talpy Den's own notes in a chat (conversation_items) is the same in every chat: a host's note of other words is
# that machine's, and says so
OWN_NOTES = ("The conversation was compacted", "Interrupted", "Claude woke itself up")


def items_there(answer, host):
    """A host's conversation, as read there: its pictures that are here (pictures_here), its notes in words of its own (an
    API error, what Remote Control says) with the machine's name, and a note of what was left out of it (answers.taken)."""
    if not answer.get("ok") or answer.get("unchanged"):
        return answer
    import remote
    items, name = answer.setdefault("items", []), remote.label(host)
    pictures_here(items)
    for it in items:
        if it["kind"] == "note" and it["text"] not in OWN_NOTES:
            it["text"] = f"{name}: {it['text']}"
    left = answer.pop("leftOut", "")
    if left:
        items.insert(0, {"kind": "note", "key": "left-out", "text": left, "at": None})
    return answer


def hook_code(kind):
    """A hook's code for its copy on a host, as arguments (place_hook there)."""
    path = Path(__file__).resolve().parent / HOOKS[kind]["source"]
    return ["--hook-source", base64.b64encode(path.read_bytes()).decode()]


def forward(host, args, action=None, part=""):
    """Run this file on an SSH host (or in a container) with args: its answer (part: of an action that has more than one
    kind of them, which: "--slice"; answers.py lists what each holds). A chat started or woken there gets the
    permission hook's code along, on stdin, for its copy there (a copy there that's newer stays)."""
    import remote
    if action in ("--start", "--send"):
        args = [*args, *hook_code("relay")]
    also = ACTION_MODULES.get(action, ("reply_words.py", "replies.py", "commands.py", "turns.py", "chatpick.py", "made.py", "shells.py"))
    timeout = td.HOST_BACKGROUND_WAIT if action in ("--start", "--send") else HOST_KEYS_TIMEOUT if action == "--keys" \
        else HOST_SIDE_TIMEOUT if action == "--side-question" \
        else remote.RUN_TIMEOUT
    answer = remote.host_answer(host, args, name="pane.py", also=also, timeout=timeout, kind=f"{action or args[0]} {part}".strip(),
                                # (what it says it did is shown, but a review's message is the commit's it suggests; the
                                # last two are of several machines at once: each is named beside its own)
                                named=action not in ("--relay", "--live") and (action == "--review" or "both"))
    if answer.get("hookWhy"):
        answer["hookWhy"] = remote.named_by(remote.place(host), answer["hookWhy"])
    what = remote.not_known(host, answer) if action in MAY_HAVE else ""
    if what:   # (sent again, it could start a second chat)
        answer = {k: v for k, v in answer.items() if k != "reached"}
        answer.update(maybe=True, message=MAY_HAVE[action].format(what=what, there=" there"))
    return answer


# Your own words (a message, a note, a question's answers, a commit's message): they come on stdin (td.stdin_texts),
# read once, before the arguments are
STDIN_TEXTS = ("--text", "--note", "--answers", "--message", "--shown")


def main(argv=None):
    args = sys.argv[1:] if argv is None else list(argv)
    given = td.stdin_texts(args, STDIN_TEXTS)
    unread = given is None
    args = args[:-1] if unread else given
    # rest: the arguments as a host gets them, each flag with its value as they're read below, once: a value is one whatever
    # it says ("--text", an account's folder there), and never takes --host from what follows it, which would be asked here
    rest, host, rest_at = [], "", {}   # (rest_at: where the two whose value changes stand in it)
    action, target = None, None
    profile, how, note, decision, message, name = None, "auto", "", None, "", ""
    session, text, stamp, limit, files, config_dirs, answers = None, None, None, PANE_ITEMS, [], [], None
    after, off, remote, pretty, source, expect, text_file, wait = False, False, False, False, None, None, None, 0.0
    actions = ("--conversation", "--send", "--answer", "--keys", "--review", "--compare", "--undo", "--commit", "--reviewed",
               "--relay", "--live", "--oldest", "--shortcuts", "--complete", "--start", "--interrupt", "--replies", "--asks",
               "--hide-reply", "--type-in", "--reply-text", "--set-options", "--bookmark", "--made", "--named",
               "--side-question", "--trust-folder", "--remote-control", "--started")
    osd, suggest, no_copy, keep_copy, as_file, made_path, step, offset = False, False, False, False, False, None, None, None
    cwd, model, effort, mode, plan, plan_profile, key = None, None, None, None, None, None, None
    mark_kind, mark_at, reach = "", 0, None   # (--bookmark's --kind and --at; --conversation's --reach)
    shown = None   # (--undo's and --commit's: the files Review showed)
    seen, away, since, catch_up = 0, False, None, False   # (--conversation's --seen MS, --away, --catch-up and, on a host, --since)
    by_name = False   # (--conversation's --by-name)
    side_remove, history = None, []   # (--side-question's --remove ID, and --history, on a host)
    side_from, part_key, side_fold = None, None, None   # (--side-question's --from KEY, --part KEY, --fold ID)
    before, skip = None, []   # (--oldest's --before MS and --skip REQUEST, any number)
    if_turn_over = False   # (--send's --if-turn-over: a message queued for when the turn ends, jump.py's)
    agent_id = None   # (--conversation's --agent ID: a subagent's own conversation)
    slice_key, above, below = None, 0, 0   # (--conversation's --slice KEY --above N --below N: the past view's)
    while args:
        words, arg = list(args), args.pop(0)
        if arg in actions and args and action is None:
            action, target = arg, args.pop(0)
        elif arg == "--host" and args and args[0]:   # (a host without a name: never this computer in its place)
            host = args.pop(0)
        elif arg == "--profile" and args:
            profile = args.pop(0)
        elif arg == "--session" and args:
            session = args.pop(0)
        elif arg == "--key" and args:
            key = args.pop(0)
        elif arg == "--path" and args:
            made_path = args.pop(0)
        elif arg == "--step" and args:
            step = args.pop(0)
        elif arg == "--offset" and args and args[0].isdigit():
            offset = int(args.pop(0))
        elif arg == "--text" and args:
            text = args.pop(0)
        elif arg == "--text-file" and args:
            text_file = args.pop(0)
        elif arg == "--how" and args:
            how = args.pop(0)
        elif arg == "--note" and args:
            note = args.pop(0)
        elif arg == "--decision" and args:
            decision = args.pop(0)
        elif arg == "--before" and args and args[0].isdigit():
            before = int(args.pop(0))
        elif arg == "--skip" and args:
            skip.append(args.pop(0))
        elif arg == "--expect" and args:
            expect = args.pop(0)
        elif arg == "--answers" and args:
            try:
                answers = json.loads(args.pop(0))
            except ValueError:
                answers = None
        elif arg == "--message" and args:
            message = args.pop(0)
        elif arg == "--shown" and args:
            try:
                shown = json.loads(args.pop(0))
            except (ValueError, RecursionError):
                shown = None
            if not isinstance(shown, list) or not all(isinstance(f, str) for f in shown):
                shown = []   # (nothing is touched, then)
        elif arg == "--cwd" and args:
            cwd = args.pop(0)
        elif arg == "--model" and args:
            model = args.pop(0)
        elif arg == "--effort" and args:
            effort = args.pop(0)
        elif arg == "--permission-mode" and args:
            mode = args.pop(0)
        elif arg == "--plan" and args:
            plan = args.pop(0)
        elif arg == "--plan-profile" and args:
            plan_profile = args.pop(0)
        elif arg == "--name" and args:
            name = args.pop(0)
        elif arg == "--file" and args:
            files.append(args.pop(0))
        elif arg == "--if-changed" and args:
            stamp = args.pop(0)
        elif arg == "--limit" and args and args[0].isdigit():
            limit = int(args.pop(0))
        elif arg == "--kind" and args:
            mark_kind = args.pop(0)
        elif arg == "--at" and args and args[0].isdigit():
            mark_at = int(args.pop(0))
        elif arg == "--reach" and args:
            reach = args.pop(0)
        elif arg == "--agent" and args:
            agent_id = args.pop(0)
        elif arg == "--slice" and args:
            slice_key = args.pop(0)
        elif arg == "--above" and args and args[0].isdigit():
            above = int(args.pop(0))
        elif arg == "--below" and args and args[0].isdigit():
            below = int(args.pop(0))
        elif arg == "--remove" and args:
            side_remove = args.pop(0)
        elif arg == "--from" and args:
            side_from = args.pop(0)
        elif arg == "--part" and args:
            part_key = args.pop(0)
        elif arg == "--fold" and args:
            side_fold = args.pop(0)
        elif arg == "--history" and args:
            try:
                history = json.loads(args.pop(0))
            except ValueError:
                history = []
            history = [h for h in history if type(h) is dict and type(h.get("question")) is str
                       and type(h.get("response")) is str and type(h.get("part", "")) is str] \
                if type(history) is list else []
        elif arg == "--since" and args and args[0].isdigit():
            since = int(args.pop(0))
        elif arg == "--seen" and args and args[0].isdigit():
            seen = int(args.pop(0))
        elif arg == "--away":
            away = True
        elif arg == "--catch-up":
            catch_up = True
        elif arg == "--by-name":
            by_name = True
        elif arg == "--wait" and args:
            try:
                wait = max(0.0, float(args.pop(0)))
            except ValueError:
                wait = 0.0
        elif arg == "--config-dir" and args:
            config_dirs.append(args.pop(0))
        elif arg == "--hook-source" and args:
            source = base64.b64decode(args.pop(0)).decode("utf-8")
        elif arg == "--terminal-font" and action is None:
            action, target = arg, ""
        elif arg == "--after-turn":
            after = True
        elif arg == "--if-turn-over":
            if_turn_over = True
        elif arg == "--osd":
            osd = True
        elif arg == "--suggest":
            suggest = True
        elif arg == "--no-copy":
            no_copy = True
        elif arg == "--keep-copy":
            keep_copy = True
        elif arg == "--as-file":
            as_file = True
        elif arg == "--off":
            off = True
        elif arg == "--remote":
            remote = True
        elif arg == "--pretty":
            pretty = True
        else:
            sys.exit(__doc__)
        # (--wait: not over ssh, its host's watcher says when a host's chat was written; --seen: kept here)
        if arg not in ("--host", "--remote", "--pretty", "--wait", "--seen"):
            if arg in ("--text-file", "--if-changed"):
                rest_at[arg] = len(rest)
            rest += words[:len(words) - len(args)]
    if action is None:
        sys.exit(__doc__)
    td.private_umask()
    home = Path.home()
    td.adopt_legacy_dirs(home)
    cache_root = td.cache_dir(home)

    def emit(result):
        out = json.dumps(result, indent=2 if pretty and not remote else None)
        sys.stdout.write(("\n" + td.REMOTE_MARK + " " if remote else "") + out + "\n")

    if unread:
        return emit({"ok": False, "message": "Couldn't read your message"})
    if text_file is not None:  # (a long message: VS Code's)
        text = take_text(cache_root, text_file)
        if text is None:
            return emit({"ok": False, "message": "Couldn't read your message"})
        i = rest_at["--text-file"]
        rest[i:i + 2] = ["--text", text]  # (a host gets the text: remote.host_answer takes it there)
    try:
        if action == "--bookmark":  # (kept here, a host's chat's too, as stars are: never forwarded)
            ok, said, marks, v = td.change_bookmark(cache_root, target, host, key or "", not off, mark_kind, mark_at, text or "")
            return emit({"ok": ok, "message": said, "bookmarks": marks, "bookmarksV": v})
        if action == "--side-question" and side_remove is not None:   # (kept here, a host's chat's too)
            ok, said, items, v = td.remove_side(cache_root, target, host, side_remove)
            return emit({"ok": ok, "message": said, "sides": items, "sidesV": v})
        if action == "--side-question" and side_fold is not None:   # (kept here, a host's chat's too)
            ok, said, items, v = td.fold_side(cache_root, target, host, side_fold, not off)
            return emit({"ok": ok, "message": said, "sides": items, "sidesV": v})
        if action == "--side-question" and part_key is not None:   # (read where the chat is)
            return emit(forward(host, rest, action, "--part") if host and not remote
                        else side_part(home, config_dirs, target, profile, part_key))
        if action == "--side-question" and not remote:   # (kept here; a host's chat's asked there)
            return emit(side_question(home, config_dirs, cache_root, target, host, profile, text, model or "", rest,
                                      since=side_from))
        if action == "--conversation" and slice_key is not None:   # (the past view's: read where it is, nothing kept here)
            answer = forward(host, rest, action, "--slice") if host and not remote else \
                chat_slice(home, config_dirs, target, profile, slice_key, above, below, None if remote else td.images_dir(home), by_name)
            if host and not remote and answer.get("ok"):
                items_there(answer, host)
            return emit(answer)
        if action == "--conversation" and agent_id is not None:   # (a subagent's: read where it runs, nothing kept here)
            return emit(items_there(forward(host, rest, action, "--agent"), host) if host and not remote
                        else agent_conversation(home, config_dirs, target, agent_id, profile, limit, stamp, wait))
        if action == "--conversation" and (wait or seen) and not remote:   # (a window shows it: the cleanup spares it)
            with contextlib.suppress(OSError):
                td.note_opened(cache_root, target, host)
        if action == "--trust-folder":   # (Talpy Chat's Trust It and Send: a folder of this computer's)
            if host:
                return emit({"ok": False, "message": "Trust a folder on another computer in a terminal there"})
            import jump
            ok, said = jump.trust_folder(home, config_dirs, profile, target)
            return emit({"ok": ok, "message": said})
        if host and action == "--reviewed":  # (kept here, as stars are)
            mark_reviewed(cache_root, target, host, on=not off)
            return emit({"ok": True, "message": "Marked reviewed" if not off else "Not marked reviewed"})
        if host and action == "--send" and how == "copy":  # (the clipboard is this computer's)
            return emit(copy_answer((text or "").strip()))
        if host and action == "--send" and after:  # (queued here: the widget here sends it then)
            ok, said = send_later(home, config_dirs, profile, target, text, session, how, host, name, suggest)
            return emit({"ok": ok, "message": said})
        if host:
            # (a hook for every chat there: its code goes along, on stdin; for the chats Talpy Chat starts or
            # wakes there: forward)
            if action in ("--relay", "--live") and target == "on" and source is None:
                rest += hook_code(action[2:])
            if action == "--conversation" and away and since is None:   # (how far a window here last showed it)
                rest += ["--since", str(td.seen_mark(cache_root, target, host))]
            if action == "--conversation" and seen:   # (the host's times, kept here)
                td.mark_seen(cache_root, target, host, seen)
            mine = td.marks_stamp(cache_root, target, host) if action == "--conversation" else ""
            if action == "--conversation" and "--if-changed" in rest_at:
                # (the host's stamp, and what the chat's side questions and bookmarks are here, kept here: one
                # changed here since, the whole answer, the host's chat as it was)
                at = rest_at["--if-changed"]
                there, _, here = rest[at + 1].partition("/")[0].rpartition("~h")
                if there and here != mine:
                    del rest[at:at + 2]
                elif there:   # (a stamp of before: as it is)
                    rest[at + 1] = there + "/" + rest[at + 1].partition("/")[2]
            if action == "--made" and as_file:
                import made
                if step is None and made.type_of(made_path or "") == "video":   # (its file here, brought in parts, for the chat's page to play)
                    return emit(made.bring(home, host, made_path,
                                           lambda at: forward(host, [*rest, "--offset", str(at)], action)))
            if action == "--relay" and target == "forget":   # (it's off the list: what's kept of it here goes too)
                import remote
                remote.forget_answer(host)
            answer = forward(host, rest, action)
            if action == "--interrupt" and answer.get("ok"):   # (a chat of it that keeps going, kept here: you took over)
                td.note_user_stop(cache_root, [target, session], host)
            if action == "--conversation" and answer.get("ok") and isinstance(answer.get("stamp"), str):
                head, sep, tail = answer["stamp"].partition("/")
                answer["stamp"] = f"{head}~h{mine}{sep}{tail}"
            if action == "--review" and answer.get("ok"):
                answer["reviewedAt"] = td.load_reviewed(cache_root).get(td.review_key(target, host))
            if action == "--compare" and answer.get("ok"):
                answer = compared_there(home, answer, host)
            if action == "--conversation" and answer.get("ok"):
                items_there(answer, host)
                if not answer.get("unchanged"):   # (--reach went with the rest: the host reads that far)
                    td.bookmarks_answer(answer, cache_root, target, host)
                    td.sides_answer(answer, cache_root, target, host)
            if action == "--made" and as_file and (step is not None or made.type_of(made_path or "") == "picture"):   # (its picture as a file here)
                answer = made.keep_copy(str(td.images_dir(home)), f"{host}\0{target}\0{step or made_path}", answer)
            if action in ("--send", "--type-in"):
                answer = host_vscode_link(answer, (session, target), text)
                if "text" in answer:   # (what goes in this computer's clipboard is yours)
                    answer["text"] = (text or "").strip()
            if action == "--send" and how == "enter" and answer.get("how") == "ask":
                answer = copy_answer((text or "").strip(), ENTER_COPIES)  # (here, as above)
            return emit(answer)
        if action == "--conversation":
            # (pasted pictures saved for the thumbnails: not on an SSH host, where the pane doesn't look)
            if away and since is None and not remote:
                since = td.seen_mark(cache_root, target)
            if seen and not remote:   # (before the read: its wait can be long; a host's: kept by the computer asking)
                td.mark_seen(cache_root, target, "", seen)
            result = chat_conversation(home, config_dirs, target, profile, limit, stamp, wait,
                                       None if remote else td.images_dir(home), suggest, reach,
                                       (since or 0) if away else None,
                                       None if remote else (lambda: td.marks_stamp(cache_root, target)), catch_up, by_name)
            if not remote and result.get("ok") and not result.get("unchanged"):   # (a host's: kept here, above)
                td.bookmarks_answer(result, cache_root, target)
                td.sides_answer(result, cache_root, target)
        elif action == "--side-question":   # (on a host, for the computer that keeps them: side_question)
            import side
            result = side.ask(home, config_dirs, profile, target, text, model or "", history, since=side_from)
        elif action == "--send":
            # (a takeover for when the turn ends: what would keep it from going asked now, where Talpy Chat can ask)
            unready = after and how == "takeover" and takeover_later_unready(home, config_dirs, profile, target, session)
            if unready:
                result = unready
            elif after:
                ok, said = send_later(home, config_dirs, profile, target, text, session, how, "", name, suggest)
                result = {"ok": ok, "message": said}
            else:
                result = send(home, config_dirs, profile, target, text, session, how, scoped=not remote,
                              hook_source=source, predict=suggest, if_turn_over=if_turn_over)
                if not (remote or no_copy):   # (IN_PANEL, TO_PANEL)
                    result = copied_for_panel(result, text)
                if how == "enter" and result.get("how") == "ask" and not remote:  # (on a host: copied here, above)
                    result = copy_answer((text or "").strip(), ENTER_COPIES)
        elif action == "--start":
            result = start_chat(home, config_dirs, target, cwd, text, model, effort, mode, plan, plan_profile,
                                scoped=not remote, hook_source=source, predict=suggest)
        elif action == "--interrupt":
            ok, said = interrupt(home, config_dirs, profile, target, session)
            if ok and not remote:   # (a chat that keeps going: you took over, it goes on after its next limit only)
                td.note_user_stop(cache_root, [target, session])
            result = {"ok": ok, "message": said}
        elif action == "--remote-control":
            result = remote_control(home, config_dirs, profile, target, session, on=not off)
        elif action == "--set-options" and mode is not None:   # (its mode tag's pick: never with a model or effort)
            import chatpick
            result = chatpick.set_mode(home, config_dirs, profile, target, mode)
        elif action == "--set-options":
            import chatpick   # (a module of its own, as replies.py: compiled once and kept)
            prefix = []
            if not remote:   # (a chat woken again here: in a systemd scope of its own, as go_on_in_background's)
                import jump
                prefix = jump.scope_prefix("claude")
            result = chatpick.set_options(home, config_dirs, profile, target, model, effort, prefix=prefix)
        elif action == "--made":
            import made   # (a module of its own, as replies.py: compiled once and kept)
            found = find_transcript(home, config_dirs, target, profile)[1] if target != "-" and td.valid_id(target) else None
            result = made.show(found, made_path, step, as_file and not remote, offset, there=remote) if found is not None or target == "-" \
                else {"ok": False, "missing": True, "message": NO_CHAT}
            if result.get("ok") and result.get("type") == "video" and not remote:   # (a file the chat's page may play)
                result = made.to_play(home, made_path)
            elif as_file and result.get("seen") and not remote:   # (what Claude saw, as a file here)
                result = made.keep_copy(str(td.images_dir(home)), f"\0{target}\0{step or made_path}", result)
        elif action == "--named":
            import made
            result = made.lines_of(text)
        elif action == "--type-in":
            result = type_in(home, config_dirs, profile, target, text, session, copy=not (remote or no_copy))
        elif action == "--answer":
            ok, said = answer_request(cache_root, target, decision, note, answers, old=remote)
            # (changed: the request you answered is gone; the chat may ask something else now)
            result = answered(ok, said, NOT_ASKING, ASKS_ELSE, ANSWERED_ELSEWHERE)
        elif action == "--complete":
            result = completions(home, config_dirs, cache_root, target, profile, cwd, remote)
        elif action == "--replies":
            result = chat_replies(home, config_dirs, cache_root, target, profile, cwd)
        elif action == "--asks":
            import replies
            result = {"ok": True, "asks": replies.asks_of(text) if replies.ends_with_question(text) else None}
        elif action == "--reply-text":
            result = reply_text(home, config_dirs, target, profile, key)
        elif action == "--hide-reply":
            import replies
            ok, said = replies.hide_reply(cache_root, target, on=not off)
            result = {"ok": ok, "message": said}
        elif action == "--terminal-font":
            result = terminal_font(home)
        elif action == "--oldest":
            found = []
            ok, said = answer_oldest(cache_root, target, home, config_dirs, before=before, skip=skip, found=found)
            if osd:
                show_note(said, ok)
            result = dict(answered(ok, said), **({} if found else {"none": True}))
        elif action == "--shortcuts":
            ok, said = shortcuts(home, {"on": True, "off": False}.get(target))
            result = {"ok": ok, "message": said} if target != "status" else {"ok": ok, "on": said == "on"}
        elif action == "--keys":
            entry = td.find_chat_entry(home, config_dirs, target, profile)
            # (--expect: the tool call the prompt you answered was about; it
            # may have been answered in the chat since, and another one asks)
            still = (lambda: td.chat_tool_use(home, config_dirs, target, profile) == expect) if expect else None
            # (open on two accounts, what its transcript says is asked may be the other's: td.note_permissions)
            twice = td.open_twice(td.discover_profiles(home, config_dirs), target)
            ok, said = (False, twice) if twice else answer_with_keys(entry, decision, note, still) if entry \
                else (False, "That chat isn't running anymore")
            result = answered(ok, said, ASKS_ELSE)
        elif action == "--review":
            result = chat_review(home, config_dirs, target, profile,
                                 td.load_reviewed(cache_root).get(td.review_key(target)) if not remote else None)
        elif action == "--compare":
            result = chat_comparison(home, config_dirs, target, profile, set(files))
        elif action == "--undo":
            ok, said = undo(home, config_dirs, target, profile, set(files), shown)
            result = {"ok": ok, "message": said}
        elif action == "--commit":
            ok, said = commit(home, config_dirs, target, message, profile, set(files), shown)
            result = {"ok": ok, "message": said}
        elif action == "--started":
            path = find_transcript(home, config_dirs, target, profile)[1]
            result = {"ok": True, "folder": (path and td.start_folder(path)) or ""}
        elif action == "--reviewed":
            mark_reviewed(cache_root, target, "", on=not off)
            result = {"ok": True, "message": "Marked reviewed" if not off else "Not marked reviewed"}
        elif action in ("--relay", "--live"):
            kind = action[2:]
            if target == "status":
                result = relay_status(home, config_dirs, kind)
            elif target == "forget" and kind == "relay":   # (a host taken off the list: forget_hook, there)
                result = forget_hook(home, config_dirs)
            elif target in ("on", "off"):
                ok, said = relay(home, config_dirs, target == "on", source, keep_copy) if kind == "relay" \
                    else live(home, config_dirs, target == "on", source)
                result = {"ok": ok, "message": said}
            else:
                sys.exit(__doc__)
        else:
            sys.exit(__doc__)
    except Exception as exc:  # the widget must always get parseable output
        result = {"ok": False, "message": f"{type(exc).__name__}: {exc}"}
    emit(result)


if __name__ == "__main__":
    main()
