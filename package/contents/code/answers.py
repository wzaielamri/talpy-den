"""What an answer of another machine may hold.

An SSH host or a container runs this folder's scripts and answers in JSON
(remote.host_answer), but the machine can send anything. So of each answer
only what the list of its kind has is taken (ANSWERS: by the script and its
action), field by field, each of its type and no longer than such a thing is:

- a field no list has is dropped. Among them is what only this computer says
  of a chat or an account: another agent's (its name, icon, settings and
  asks), what a page holds back or shows by itself, a file here, a question
  to ask you. Nothing of those is ever a machine's to say;
- a text too long is cut (…), a command or an id too long isn't taken;
- a row that can't be used is left out, and what's past a list's cap too;
  taken() says so, with the machine's name;
- what a whole answer may hold has a cap of its own (MOST: its characters, and
  the details of all its chats together), as the lists' own multiply.

The caps are above what this folder's own reads give, so an honest answer
comes out as it went in. A new field goes in here too, or it never arrives from
a host: tests/whole_answers.py fails the test that has it.

This file stays here: no host gets it.
"""

import re

import talpy_den as td

NO = object()   # (what a kind gives for a value that isn't one of its kind)


class Kind:
    """One kind of value: look(value, left) gives it as it's taken, or NO; blank() stands for one that's missing or
    isn't one (None: it's left out), unless how says that what it's in can't be used then ("need"), or only when it's
    there and isn't one ("sure"). fields: a record's."""
    __slots__ = ("look", "blank", "how", "fields")

    def __init__(self, look, blank=None, how="", fields=()):
        self.look, self.blank, self.how, self.fields = look, blank, how, fields


def need(kind):
    return Kind(kind.look, None, "need", kind.fields)


def sure(kind):
    return Kind(kind.look, kind.blank, "sure", kind.fields)


def opt(kind):
    return Kind(kind.look, None, "", kind.fields)


def maybe(kind):
    """kind, or None."""
    look = kind.look
    return Kind(lambda value, left: None if value is None else look(value, left), lambda: None, "", kind.fields)


class Left:
    """What of a machine's answer was left out: {noun: how many can't be read}, and {noun: [how many are taken, of how many]}
    (of all its accounts together); chars, details: how much more it may hold (MOST)."""

    def __init__(self, chars=float("inf"), details=float("inf")):
        self.odd, self.had, self.chars, self.details = {}, {}, chars, details

    def room(self, noun, most, n):
        """How many of n more of these are taken."""
        had = self.had.setdefault(noun, [0, 0])
        if noun == DETAILS:
            most = min(had[0] + most, self.details)   # (most: this list's own)
        takes = max(0, min(n, most - had[0]))
        had[0] += takes
        had[1] += n
        return takes

    def cut(self):
        return [(noun, takes, of) for noun, (takes, of) in self.had.items() if of > takes]

    def said(self, label):
        """That in words, with the machine's name; "" for nothing."""
        n, says = sum(self.odd.values()), []
        if n:
            are, them = ("is", "it") if n == 1 else ("are", "them")
            says.append(f"{listed([many(k, noun) for noun, k in self.odd.items()])} {are} left out, as Talpy Den can't read {them}.")
        if self.cut():
            says.append(f"{'Only' if n else 'only'} {listed([f'{most:,} of {total:,} {noun}' for noun, most, total in self.cut()])} are shown.")
        return f"{label}: {' '.join(says)}" if says else ""


STEPS = "messages and steps"
DETAILS = "details"   # (what its chats' rows and steps list: their agents, workflow runs, tasks, changed lines)


def many(n, noun):
    one = "message or step" if noun == STEPS else noun[:-3] + "y" if noun.endswith("ies") else noun[:-1]
    return f"1 {one}" if n == 1 else f"{n:,} {noun}"


def listed(words):
    return ", ".join(words[:-1]) + " and " + words[-1] if len(words) > 1 else words[0]


# ---------------------------------------------------------------- the kinds


def text(most, tell=False):
    """Words to show, cut at most characters (tell: with how many more there were)."""
    def look(v, left):
        if not isinstance(v, str):
            return NO
        left.chars -= min(len(v), most)
        return v if len(v) <= most else "%s… (%s more characters)" % (v[:most], format(len(v) - most, ",")) if tell else v[:most - 1] + "…"
    return Kind(look, str)


def word(most, like=None):
    """What's compared, looked up or run: whole, or not taken."""
    ok = re.compile(like).fullmatch if like else None

    def look(v, left):
        if not isinstance(v, str) or len(v) > most or ok is not None and not ok(v):
            return NO
        left.chars -= len(v)
        return v
    return Kind(look, str)


def one_of(*words):
    return Kind(lambda v, left: v if isinstance(v, str) and v in words else NO, lambda: words[0])


def between(least, most):
    def look(v, left):
        n = td.number(v)
        return n if n is not None and least <= n <= most else NO
    return Kind(look, lambda: 0)


flag = Kind(lambda v, left: v if isinstance(v, bool) else NO, bool)
num = between(-1e15, 1e15)
count = between(0, 1e15)
time = between(0, 1e13)   # (ms)
# (a chat's, a session's or a job's id: "" or None in one just starting. It goes on as a word of command lines here,
# and into paths and patterns: a chat "*" was any chat of this computer, "--screenshot" that flag)
ident = Kind(lambda v, left: v if v in (None, "") or td.valid_id(v) and len(v) <= 300 else NO, lambda: None)
started = Kind(lambda v, left: "" if v is None else ident.look(v, left), str)   # (a session's: "", as in one just starting)
chat_id = Kind(lambda v, left: v if td.valid_id(v) and len(v) <= 300 else NO)
# (an account's folder: a folder's name. "acp:…" is another agent's here, which only this computer names)
profile = Kind(lambda v, left: v if td.valid_folder(v) and len(v) <= 300 and not v.startswith("acp:") else NO)
folder = Kind(lambda v, left: v if v in (None, "") or profile.look(v, left) is not NO else NO, str)
path = word(4096, r"(?!-)[^\0]*")
row_key = Kind(lambda v, left: v if isinstance(v, str) and len(v) <= 4500 and not v.startswith("acp|") else NO)
command = maybe(word(120_000))
chat_page = maybe(word(300, re.escape(td.REMOTE_CONTROL_URL) + r"session_[A-Za-z0-9_-]+"))
label = text(300)
model = maybe(text(100))
tool = text(200)


def rows(kind, most, noun="", whole=False):
    """A list of one kind: what isn't one is left out, and what's past the first most, or past all the answer may hold;
    noun: what they are, to say so, and most counts those of the whole answer (DETAILS: of this list, and the answer has
    one count for all of them). whole: one that isn't, or more than most, and none is taken."""
    look = kind.look

    def read(value, left):
        if not isinstance(value, list):
            return NO
        if whole and len(value) > most:
            return NO
        room = left.room(noun, most, len(value)) if noun else most
        if len(value) > room:
            value = value[:room]
        out, odd = [], 0
        for n, v in enumerate(value):
            if left.chars <= 0:
                if whole:
                    return NO
                if noun:
                    left.had[noun][0] -= len(value) - n
                break
            got = look(v, left)
            if got is not NO:
                out.append(got)
            elif whole:
                return NO
            else:
                odd += 1
        if odd and noun:
            left.odd[noun] = left.odd.get(noun, 0) + odd
        return out
    return Kind(read, list)


def details(kind, most):
    """rows of DETAILS."""
    return rows(kind, most, DETAILS)


def keyed(key, kind, most, noun="", whole=False):
    """{key: kind}, both checked."""
    def read(value, left):
        if not isinstance(value, dict) or whole and len(value) > most:
            return NO
        out = {}
        for k, v in list(value.items())[:most]:
            got = NO if left.chars <= 0 or key.look(k, left) is NO else kind.look(v, left)
            if got is not NO:
                out[k] = got
            elif whole:
                return NO
            elif noun:
                left.odd[noun] = left.odd.get(noun, 0) + 1
        if noun:
            left.room(noun, most, len(value))
        return out
    return Kind(read, dict)


def several(*kinds, least=None):
    """A list of just these, in their order (least: the last ones may be missing)."""
    def read(value, left):
        if not isinstance(value, list) or not (len(kinds) if least is None else least) <= len(value) <= len(kinds):
            return NO
        out = [kind.look(v, left) for kind, v in zip(kinds, value)]
        return NO if any(v is NO for v in out) else out
    return Kind(read)


def record(fields):
    """{field: kind}."""
    plan = [(name, kind.look, kind.blank, kind.how) for name, kind in fields.items()]

    def read(value, left):
        if not isinstance(value, dict):
            return NO
        out = {}
        for name, look, blank, how in plan:
            there = name in value
            got = look(value[name], left) if there else NO
            if got is NO:
                if how == "need" or there and how == "sure":
                    return NO
                if blank is None:
                    continue
                got = blank()
            out[name] = got
        return out
    return Kind(read, lambda: read({}, Left()), fields=fields)


# ---------------------------------------------------------------- a check's answer (talpy_den.py)

RESET = record({"text": need(text(2000)), "at": maybe(time)})
STOPPED = record({"kind": need(one_of("limit", "login", "network", "update")), "window": maybe(word(100)), "text": text(1000),
                  "at": maybe(time), "resetsAt": opt(maybe(time)), "over": opt(flag), "moved": opt(flag), "resets": opt(maybe(time)),
                  "freedEarly": opt(flag)})
TESTS = record({"command": text(4000), "ok": flag, "at": maybe(time)})
REVIEW = record({"editedAt": maybe(time), "tests": maybe(TESTS)})
CHANGES = record({"count": num, "files": rows(text(4096), 2 * td.CHANGES_LISTED)})
AGENT = {"id": need(word(300)), "parent": maybe(word(300)), "depth": num, "type": tool, "description": text(1000),
         "background": opt(flag), "status": word(40), "activity": text(1000), "started": maybe(time), "firstStarted": opt(maybe(time)),
         "updated": maybe(time), "model": opt(model), "task": opt(text(4000)), "steps": opt(rows(text(1000), 2 * td.AGENT_STEPS)),
         "report": opt(text(8000)), "toolCalls": opt(maybe(num)), "tokens": opt(maybe(num)),
         "running": opt(rows(record({"line": text(1000), "since": maybe(time)}), 100)), "context": opt(maybe(num))}
WORKFLOW = record({
    "id": need(word(300)), "name": label, "description": text(2000), "state": word(40), "startedAt": maybe(time), "endedAt": maybe(time),
    "updatedAt": maybe(time), "tokens": maybe(num), "done": num, "failed": num, "total": num, "phase": label,
    "phases": details(record({"title": label, "detail": text(2000), "state": word(40), "done": num, "failed": num, "running": num,
                              "total": num}), 100),
    "agents": details(record(dict(AGENT, phase=label)), 200), "agentsLeft": num})
QUESTION = {"question": need(text(4000)), "header": text(4000), "multiSelect": flag,
            "options": sure(rows(record({"label": need(text(4000)), "description": text(4000)}), 50, whole=True))}
# (what a prompt asks is shown whole, or it isn't answered from here: a command too long isn't cut, and a changed line
# that is says so; what Always Allow lets through too, or there's no such button)
PERMISSION = record({
    "tool": tool, "line": need(text(4000)), "key": opt(word(100)), "command": sure(word(1_000_000)), "file": sure(text(4096)),
    "diff": sure(rows(text(20_000, tell=True), td.DIFF_LINES, whole=True)), "args": sure(opt(rows(text(4000), 50, whole=True))), "always": word(8000),
    "alwaysLabel": opt(one_of("", *td.ALWAYS_LABELS.values())), "questions": sure(opt(rows(record(QUESTION), 20, whole=True))),
    "plan": sure(opt(maybe(record({"text": need(text(100_000, tell=True)), "cut": flag, "file": text(4096), "title": label})))),
    "request": opt(maybe(word(300))), "toolUse": opt(maybe(word(300))), "answer": opt(one_of("", "hook", "keys")), "sure": opt(flag)})
CANT_SHOW = "Something Talpy Den can't show here: answer it in the chat itself"


def prompt_look(value, left):
    """What a chat asks; one that can't be shown is still said, as the chat waits."""
    got = PERMISSION.look(value, left)
    return got if got is not NO else dict(PERMISSION.look({"line": CANT_SHOW}, Left()), request=None, answer="") if value else NO


PROMPT = maybe(Kind(prompt_look, fields=PERMISSION.fields))
LIVE = record({
    "state": need(word(40)), "doing": text(1000), "asks": maybe(one_of("permission", "question", "plan", "input")), "at": need(time),
    "turnAt": opt(maybe(time)), "agents": rows(record({"id": need(word(300)), "type": tool, "at": maybe(time), "doing": text(1000)}), 50),
    "steps": rows(record({"id": maybe(word(300)), "tool": tool, "text": text(1000), "intent": opt(text(1000)), "at": need(time),
                          "end": maybe(time), "ok": maybe(flag), "add": opt(num), "del": opt(num), "agent": opt(tool),
                          "error": opt(text(2000))}), 100),
    "said": opt(maybe(text(2000))), "saidAt": opt(maybe(time)), "failed": opt(maybe(text(1000)))})
PEEK = record({
    "activity": text(1000), "prompt": text(2000), "reply": text(8000), "replyLine": text(8000), "at": maybe(time), "recap": opt(maybe(RESET)),
    "mode": opt(maybe(word(40))), "model": opt(model), "ultracode": opt(flag), "slug": opt(maybe(text(200))), "stopped": opt(maybe(STOPPED)),
    "turnEnded": opt(flag), "usage": opt(maybe(record({"model": text(100), "used": num}))), "recapRule": opt(num), "stopRule": opt(num)})
CHAT_STATES = ("waiting", "working", "idle", "done")
SESSION = record({
    "key": need(row_key), "profileDir": sure(folder), "sessionId": sure(started), "chatId": sure(ident), "cleared": flag, "pid": maybe(num),
    "name": sure(label), "cwd": sure(path), "cwdShort": sure(text(4096)), "profile": sure(label), "kind": word(40), "entrypoint": word(100),
    "state": need(one_of(*CHAT_STATES)), "reason": word(100), "waitingFor": text(1000), "detail": text(4000), "since": maybe(time),
    "startedAt": maybe(time), "context": maybe(num), "contextLeft": maybe(num), "contextNear": flag, "model": model,
    "effort": maybe(word(40)), "costUsd": maybe(num),
    "agents": maybe(record({"done": num, "failed": num, "running": num, "stopped": num, "total": num, "tree": details(record(AGENT), 100)})),
    "workflows": maybe(record({"running": num, "total": num, "runs": details(WORKFLOW, 50)})),
    "shared": maybe(record({"profiles": rows(label, 100), "openIn": maybe(label), "stoppedCopies": opt(rows(label, 100)),
                            "continues": opt(word(300)), "forkOf": opt(word(300)), "forkOn": opt(label), "movedHere": opt(flag)})),
    "tmux": flag, "turnOver": flag, "bgStop": flag, "remoteControl": chat_page,
    "remoteSwitch": flag, "remoteRisk": maybe(text(40)), "hooked": flag, "terminalApp": maybe(text(100)),
    "attached": maybe(record({"in": need(one_of("terminal", "tmux", "vscode")), "app": text(100)})), "peek": maybe(PEEK),
    "changes": maybe(CHANGES),
    "tasks": maybe(record({"done": num, "total": num, "current": text(1000),
                           "items": details(record({"subject": text(1000), "status": word(40)}), 2 * td.TASKS_LISTED)})),
    "stats": maybe(record({"prompts": num, "toolCalls": num, "tools": rows(several(tool, num), 50), "workedMs": num,
                           "tokens": record({k: num for k in ("input", "output", "cacheRead", "cacheWrite", "total")}),
                           "startedAt": maybe(time), "lastAt": maybe(time)})),
    "plan": maybe(record({"slug": need(profile), "title": label, "path": sure(path), "updatedAt": num, "edited": opt(flag),
                          "inProject": opt(flag)})),
    "overlaps": maybe(rows(record({"key": need(row_key), "name": label, "sessionId": ident, "chatId": opt(ident), "profileDir": folder,
                                   "count": num, "files": rows(text(4096), 50)}), 100)),
    "stopped": maybe(STOPPED), "reply": opt(one_of("background", "tmux", "vscode", "terminal")), "review": maybe(REVIEW),
    "permission": PROMPT, "live": maybe(LIVE), "workingOn": text(1000), "starred": opt(flag), "jobId": maybe(ident),
    "jobSessionId": maybe(ident), "openCommand": opt(command), "stopCommand": opt(command), "terminalCommand": opt(command),
    "vscodeTerminal": opt(maybe(num)), "rev": opt(word(100)), "apart": opt(rows(label, 100)), "alsoOn": opt(rows(label, 100)),
    "movedAt": opt(maybe(time)), "movedFrom": opt(maybe(record({"id": need(chat_id), "at": maybe(time)}))),
    "formerIds": opt(rows(chat_id, 100))})
RECENT = record({
    "key": need(row_key), "sessionId": sure(started), "name": sure(label), "cwd": sure(path), "cwdShort": sure(text(4096)), "lastActive": time,
    "profile": sure(label), "profileDir": sure(folder), "shared": flag, "sharedOn": opt(rows(label, 100)), "apart": opt(rows(label, 100)),
    "movedAt": opt(maybe(time)), "openCommand": opt(command), "recap": opt(maybe(RESET)), "stopped": opt(maybe(STOPPED)), "starred": opt(flag),
    "model": opt(model), "changes": opt(maybe(CHANGES)), "review": opt(maybe(REVIEW)), "rev": opt(word(100))})
SHARED_HERE = record({
    "key": need(row_key), "sessionId": sure(started), "name": sure(label), "cwdShort": sure(text(4096)), "state": need(one_of(*CHAT_STATES)),
    "reason": word(100), "since": maybe(time), "profile": sure(label), "profileDir": sure(folder), "copy": flag, "stoppedHere": flag,
    "openCommand": opt(command)})
PROJECT = record({"path": need(path), "short": need(text(4096)), "newChatCommand": opt(command), "trusted": opt(flag), "lastUsed": opt(num)})
PLAN = {"key": need(row_key), "slug": need(profile), "title": sure(label), "path": sure(path), "updatedAt": num, "edited": opt(flag),
        "profile": sure(label), "profileDir": sure(folder), "shared": opt(flag), "chatId": opt(ident), "chatProfileDir": opt(folder),
        "cwd": sure(path), "cwdShort": sure(text(4096)), "openCommand": opt(command), "starred": opt(flag), "inProject": opt(flag),
        "projectFolder": opt(path), "rev": opt(word(100))}
MEMORY = {"key": need(row_key), "name": sure(label), "description": text(2000), "type": word(100), "path": sure(path), "folder": sure(path),
          "folderShort": sure(text(4096)), "folderGone": flag, "profile": sure(label), "profileDir": sure(folder), "updatedAt": maybe(num),
          "file": opt(word(300)), "missing": opt(flag), "instead": opt(text(4096)), "rev": opt(word(100))}
WINDOW = record({
    "key": need(word(100)), "label": text(100), "pct": need(num), "resetsAt": maybe(num), "reset": flag, "endedAt": opt(maybe(num)),
    "forecast": opt(maybe(record({"evenPct": num, "rate": num, "atReset": num, "fullAt": maybe(num), "basis": one_of("window", "hour")}))),
    "used": opt(num), "total": opt(num), "unit": opt(text(100))})
LIMITS = maybe(record({"updatedAt": maybe(num), "windows": need(rows(WINDOW, 50))}))
TOKENS = record({k: num for k in ("input", "output", "cacheRead", "cacheWrite", "total", "messages", "shared")})
GROUP = record({
    "id": need(word(300)), "name": sure(label), "title": sure(label), "plan": maybe(text(100)), "planDetail": opt(maybe(text(100))),
    "profiles": rows(label, 100), "profileKeys": rows(profile, 100), "chatProfile": folder, "shareProfile": maybe(folder), "limits": LIMITS,
    # (more than it lists itself: PLANS_LISTED, MEMORIES_LISTED, RECENT_PROJECTS, your stars there, and as many recent chats
    # as Show N More asks for)
    "sessions": need(rows(SESSION, 300, "chats")), "sharedHere": rows(SHARED_HERE, 500, "shared chats"), "recent": rows(RECENT, 5000, "recent chats"),
    "recentCount": opt(num), "starred": opt(rows(RECENT, 500, "starred chats")), "projects": rows(PROJECT, 200, "projects"),
    "plans": opt(rows(record(PLAN), 500, "plans")), "starredPlans": opt(rows(record(PLAN), 500, "starred plans")),
    "memories": opt(rows(record(MEMORY), 1000, "memories")), "instructions": opt(rows(record(MEMORY), 100)),
    "tokens": opt(maybe(record({"today": TOKENS, "week": TOKENS, "models": rows(record({"model": text(100), "total": num}), 100)}))),
    "stats": opt(maybe(record({
        "days": rows(record({"day": word(10), "chats": num, "messages": num, "output": num, "prompts": num, "total": num}), 100),
        "models": rows(record({"model": text(100), "total": num}), 100),
        "projects": rows(record({"name": label, "path": text(4096), "output": num, "prompts": num, "total": num}), 100),
        "sum": record({k: num for k in ("activeDays", "chats", "output", "prompts", "total")})}))),
    "homeChatCommand": opt(command), "vscodeHere": opt(flag), "plainHere": opt(flag), "defaultHere": opt(flag),
    "configDir": opt(maybe(word(4096))), "loggedOut": opt(flag), "noLogin": opt(flag), "loginCommand": opt(command),
    "usageFetchAt": opt(maybe(num)), "hidden": opt(flag),
    "cap": opt(maybe(record({"pct": need(num), "label": text(100), "key": word(100), "resetsAt": need(num), "held": opt(flag)})))})
# (what's kept here of a host's chats, its queue, Keep Going and marks, comes from here alone)
STATUS = {
    "generatedAt": num, "overall": word(40), "host": opt(text(300)), "home": opt(path), "homeId": opt(word(300)), "claude": opt(maybe(word(4096))),
    "counts": record({k: num for k in CHAT_STATES}), "groups": need(rows(GROUP, 50, "accounts")), "hiddenGroups": opt(rows(GROUP, 50)),
    "dismissed": num, "hiddenPlans": num, "hiddenMemories": num, "hiddenProjects": num, "canShare": flag, "errors": rows(text(2000), 50),
    "sharedStore": opt(flag), "liveHook": opt(flag), "stamp": opt(word(300)), "cleanupNoted": opt(flag),
    "cli": opt(record({"installed": flag, "hooks": opt(flag), "bundled": opt(flag)})),
    "vscode": opt(record({"installed": maybe(flag), "on": maybe(label), "claudeCode": opt(maybe(flag))})),
    "agentFiles": opt(rows(record({
        "agent": need(word(100)), "profileDir": opt(folder), "name": label, "path": need(path), "updatedAt": maybe(num), "file": opt(word(300)),
        "instead": opt(text(4096))}), 100)),
    "changed": opt(keyed(row_key, rows(text(4096), 1000), 1000)),
    "moved": opt(keyed(chat_id, chat_id, 10_000)), "movedCopies": opt(rows(chat_id, 10_000)),
    "keptTurns": opt(keyed(chat_id, record({
        # (window, resets: when it goes on again after a usage limit, talpy_den.kept_step)
        "turn": opt(maybe(record({"kind": need(word(40)), "at": maybe(time), "text": opt(text(1000)), "ended": opt(flag),
                                  "window": opt(maybe(word(100))), "resets": opt(maybe(time))}))),
        "starting": opt(flag), "gone": opt(flag), "away": opt(flag)}), 1000))}

# ---------------------------------------------------------------- a chat's conversation (pane.py)

ITEM_TEXT = 40_000   # (pane.py cuts a message at 20,000 characters)
ASKED = record({
    "state": need(one_of("open", "answered", "declined", "chat", "approved", "keep", "denied", "failed")),
    "questions": opt(rows(record(dict(QUESTION, picked=rows(text(4000), 50))), 20)), "plan": opt(text(ITEM_TEXT)), "title": opt(label)})
MADE = record({"path": need(word(4096)), "type": need(one_of("picture", "plan", "page", "video", "file")), "name": label,
               "short": opt(rows(word(4096), 10)), "size": maybe(num), "gone": opt(flag), "step": opt(word(300)), "video": opt(flag)})
# (one only its name in the reply opens: a document or a PDF)
NAMED = {"path": need(word(4096, r"/[^\0]*\.(?i:md|markdown|html?|pdf)")), "size": maybe(num), "short": opt(rows(word(4096), 10)), "title": opt(label)}
ITEM = {
    "you": {"text": sure(text(ITEM_TEXT)), "queued": opt(flag), "pictures": opt(rows(word(4096), 100)), "task": opt(flag), "from": opt(one_of("main")),
            "answered": opt(one_of("question", "plan", "permission")),
            "answers": opt(rows(record({"header": text(4000), "question": text(4000), "answer": text(ITEM_TEXT), "notes": text(ITEM_TEXT)}), 50)),
            "command": opt(record({"shell": opt(flag), "output": opt(text(ITEM_TEXT)), "error": opt(flag)}))},
    "claude": {"text": sure(text(ITEM_TEXT)), "thinking": opt(flag), "report": opt(flag), "names": opt(rows(record(NAMED), 24))},
    "tool": {"name": tool, "line": text(4000), "status": one_of("open", "ok", "error"), "input": text(8000), "output": text(8000),
             "summary": text(1000), "diff": details(text(4000), 100), "asked": opt(ASKED)},
    "note": {"text": need(text(1000)), "error": opt(flag)},
    "made": {"text": text(4096), "of": need(word(300)), "made": need(MADE)}}
ITEMS = {kind: record({"kind": need(one_of(kind)), "key": need(word(300)), "at": maybe(time), **fields}) for kind, fields in ITEM.items()}


def item_look(value, left):
    kind = ITEMS.get(value.get("kind")) if isinstance(value, dict) and isinstance(value.get("kind"), str) else None
    return kind.look(value, left) if kind else NO


def items(most, files=1500):
    """The items of a conversation: at most most of its messages and steps, the newest, with the files under them (made.py:
    NAMED_MAX a reply; at most files), and those only a name in a reply opens (NAMES_MAX of them, the newest)."""
    def read(value, left):
        if not isinstance(value, list):
            return NO
        out, at, plain, odd, names = [], len(value), 0, 0, 500
        while at and plain < most and left.chars > 0:   # (from the newest)
            at -= 1
            if not isinstance(value[at], dict) or value[at].get("kind") != "made":
                plain += 1
            elif not left.room("files", files, 1):
                continue
            got = item_look(value[at], left)
            if got is NO:
                odd += 1
            else:
                out.append(got)
                if "names" in got:
                    got["names"] = got["names"][:names]
                    names -= len(got["names"])
        if at:
            left.had[STEPS] = [len(value) - at, len(value)]
        if odd:
            left.odd[STEPS] = odd
        return out[::-1]
    return Kind(read, list)


OPTIONS = {"model": maybe(text(200)), "effort": maybe(word(40)), "ultracode": flag, "next": flag}
CONVERSATION = {
    "chatId": ident, "profileDir": folder, "name": label, "cwd": path, "items": items(2500), "more": flag, "stamp": word(1000), "unchanged": flag,
    "missing": flag, "mode": maybe(word(40)), "options": record(OPTIONS), "limit": num, "reach": word(300),
    "reached": one_of("here", "far", "gone", "failed"),
    "context": maybe(record({"used": need(num), "window": need(num), "compactAt": need(num), "left": need(num), "near": flag})),
    "turn": maybe(record({"startedAt": need(time), "steps": num})),
    "shells": rows(record({"id": need(word(300)), "command": text(20_100), "description": text(1000), "started": need(time)}), 50, "background commands"),
    "ended": maybe(one_of("asked", "finished", "limit", "interrupted", "failed", "stopped")), "over": flag, "predicted": maybe(text(1000)),
    "asks": maybe(record({"kind": need(one_of("options", "either", "yesno")), "choices": need(rows(record({
        "label": need(text(1000)), "send": need(text(1000)), "recommended": flag}), 20))})),
    "recap": maybe(RESET), "permission": PROMPT,
    "away": maybe(record({"from": need(one_of("seen", "you")), "since": need(time), "key": word(300), "stepKey": word(300), "steps": num,
                          "replies": num, "files": rows(text(4096), 100), "fileCount": num, "partial": flag, "asks": one_of("", "question"),
                          "test": maybe(record({"command": text(4000), "ok": flag}))}))}
AGENT_CONVERSATION = {
    **{k: CONVERSATION[k] for k in ("chatId", "profileDir", "items", "more", "stamp", "unchanged", "missing")}, "agentId": word(300),
    "agent": record({"description": text(1000), "name": label, "type": tool, "model": model, "status": word(40), "activity": text(1000),
                     "finished": flag, "started": maybe(time), "updated": maybe(time)})}
SLICE = {"chatId": ident, "key": word(300), "found": flag, "items": items(5000), "earlier": flag, "later": flag, "missing": flag}

SIDE_FROM = maybe(record({"key": need(word(300)), "text": text(4000), "at": maybe(time), "tokens": num, "of": num}))
SENT = {"how": word(40), "id": maybe(ident), "chat": chat_id, "chatId": ident, "profileDir": folder, "hooked": flag, "hookWhy": text(400), "panel": flag,
        "link": word(200_000), "paste": flag, "copied": flag, "text": text(200_000), "tell": flag, "branched": flag, "runsOn": flag, "turnRuns": flag,
        "refused": flag, "maybe": flag, "untrusted": flag, "started": word(300), "trustAsk": record({"folder": need(word(4096)), "short": need(text(4096))})}
DIFF_FILE = record({
    "label": need(text(4096)), "path": need(word(4096)), "added": maybe(num), "removed": maybe(num), "diff": rows(text(70_000, tell=True), 1000),
    "created": flag, "deleted": flag, "binary": flag, "unknown": flag, "now": opt(rows(text(70_000), 1000))})
COMMANDS = {"run": word(40), "why": opt(text(400)), "of": opt(word(200)), "runArgs": opt(word(40))}
PANE = {
    "--conversation": CONVERSATION, "--conversation --slice": SLICE, "--conversation --agent": AGENT_CONVERSATION,
    "--send": SENT, "--start": SENT, "--type-in": SENT,
    "--answer": {"changed": flag, "maybe": flag}, "--keys": {"changed": flag, "maybe": flag}, "--interrupt": {}, "--undo": {"files": rows(text(4096), 10_000)}, "--commit": {},
    "--remote-control": {"link": chat_page},
    "--set-options": {"how": word(40), "model": maybe(text(200)), "effort": maybe(word(40)), "mode": word(40)},
    "--relay": {"on": flag, "some": flag, "hooked": num, "settings": rows(text(4096), 1000), "kept": Kind(
        lambda v, left: v if isinstance(v, str) and len(v) <= 100 or num.look(v, left) is not NO else NO)},
    "--live": {"on": flag, "some": flag, "hooked": num, "settings": rows(text(4096), 1000), "kept": num},
    # (the commit message it suggests: its lines stay)
    "--review": {"message": text(8000), "chatId": ident, "profileDir": folder, "name": label, "cwd": path, "compared": rows(word(4096), 10_000),
                 "editedAt": maybe(time), "reviewedAt": maybe(time), "repos": rows(word(4096), 1000), "tests": maybe(TESTS),
                 "files": need(rows(DIFF_FILE, 1000, "files")), "unshown": count, "missing": flag},
    "--compare": {"comparison": need(record({"title": text(1000), "folder": path, "items": need(rows(record({
        "label": need(text(4096)), "path": need(word(4096)), "original": need(word(4096)), "created": flag, "deleted": flag}), 1000, whole=True))}))},
    "--made": {"type": need(one_of("picture", "plan", "page", "video", "file")), "mime": word(100, r"[a-z]+/[a-z0-9.+-]+"), "data": word(16 << 20),
               "text": text(600_000), "size": num, "stamp": word(300), "cut": flag, "seen": flag, "big": flag, "gone": flag},
    "--named": {"lines": rows(ITEMS["made"], 400), "names": rows(record({"of": need(word(300)), **NAMED}), 400)},
    "--complete": {
        "commands": rows(record({"name": need(word(300)), "about": text(2000), "kind": text(200), **COMMANDS}), 2000),
        "typed": keyed(word(200), record(COMMANDS), 1000), "files": rows(word(4096), 20_000), "filesCut": flag, "history": rows(text(8000), 500),
        "noLink": rows(word(4096), 20_000), "cwd": path, "missing": flag},
    "--replies": {"chips": record({k: opt(rows(text(1000), 20)) for k in ("asked", "finished", "limit", "stopped", "interrupted", "failed")}),
                  "ranked": rows(text(1000), 2000)},
    "--reply-text": {"text": text(4_000_000), "missing": flag},
    "--side-question": {"answer": text(200_000), "model": text(200), "synthetic": flag, "missing": flag, "from": SIDE_FROM},
    "--side-question --part": {"part": SIDE_FROM, "missing": flag}}

# ---------------------------------------------------------------- the others

FOUND = {"groupId": word(300), "account": label}
FOUND_CHAT = record({
    "key": need(row_key), "sessionId": need(chat_id), "name": need(label), "cwd": sure(path), "cwdShort": sure(text(4096)), "lastActive": time,
    "profile": sure(label), "profileDir": sure(folder), "shared": flag, "match": text(1000), "openCommand": opt(command),
    "inReplies": opt(flag), "replyKey": opt(word(300)), **FOUND})
FOUND_CHATS = {
    "generatedAt": num, "more": flag, "partial": flag,
    "results": rows(FOUND_CHAT, 200, "chats"),
    "projects": rows(record({"folder": need(path), "folderShort": need(text(4096)), "lastActive": time, "chats": num, "profile": sure(label),
                             "profileDir": sure(folder), **FOUND}), 200, "projects"),
    "plans": rows(record({**PLAN, **FOUND}), 200, "plans"), "memories": rows(record({**MEMORY, **FOUND}), 200, "memories")}
CONTAINERS = {
    "containers": rows(record({
        "id": need(word(300)), "engine": word(40), "name": label, "image": text(1000), "state": word(40), "running": flag, "activeAt": maybe(time),
        "folder": path, "folderShort": text(4096), "devcontainer": flag, "configFile": opt(word(4096)), "sharesHome": flag, "viaDocker": opt(flag),
        "cid": opt(word(200))}), 1000, "containers"),
    "notes": rows(record({"engine": opt(word(40)), "message": text(400)}), 20)}
TALPY_DEN = {
    "--status": STATUS, "--find": FOUND_CHATS, "--find-replies": FOUND_CHATS, "--list-containers": CONTAINERS,
    "--plan-text": {"title": text(1000), "markdown": text(4_000_000), "path": word(4096), "where": text(4096)},
    "--agent-run": {"title": text(1000), "markdown": text(8_000_000)},
    "--start-task": {"id": ident, "command": command, "maybe": flag}, "--task-command": {"id": ident, "command": command},
    "--continue-chat": {"id": ident, "maybe": flag, "chat": chat_id, "branched": flag, "waits": flag, "commands": rows(text(4000), 100), "endsAt": time,
                        "ended": rows(text(4000), 100)}}
# (facts: the question before Delete or Move is made here of them, sharing.py's delete_question and move_question)
SHARING = {
    "--describe-delete": {"name": label, "accounts": rows(label, 100, whole=True), "open": label, "folder": text(1000), "older": rows(text(1000), 100)},
    "--describe-move": {
        "back": flag, "title": need(label), "account": need(label), "project": path, "projectShort": text(1000), "target": path, "targetShort": text(1000),
        "lost": flag, "git": maybe(flag), "setting": word(40), "settingsFile": text(1000), "exists": flag, "free": word(300), "slug": word(300),
        "default": path, "choices": rows(record({"path": need(path), "short": need(text(4096))}), 1000)},
    "--who": {"on": rows(record({"profile": need(profile), "name": label, "hidden": flag, "copy": num, "joins": flag, "plan": flag}), 100)}}
SHARING_DONE = {"stays": flag, "slug": word(300), "profile": folder, "account": label, "command": command}
ACCOUNTS = {
    "accounts": rows(record({
        "key": need(profile), "label": label, "folder": text(4096), "account": maybe(label), "email": maybe(label), "plan": maybe(text(100)),
        "method": maybe(text(100)), "chats": num, "commandName": maybe(text(300)), "notRemovable": text(1000), "handOver": text(1000),
        "handOvers": opt(rows(record({"to": need(label), "items": need(rows(text(4096), 1000)), "others": need(rows(label, 100))}), 200)),
        **{k: flag for k in ("checked", "command", "default", "hidden", "loggedIn", "main", "quick", "vscode")}}), 200, "accounts"),
    "canCheck": flag, "canDefault": flag, "linked": flag, "version": text(100), "vscodeInstalled": flag, "key": profile, "command": command,
    "configDir": maybe(word(4096))}
LIVE_WAIT = {
    "at": num, "sessions": flag, "urgent": flag, "timeout": flag, "requests": flag, "changed": rows(chat_id, 1000), "wrote": rows(chat_id, 1000),
    "stamps": keyed(chat_id, word(1000), 1000)}

# (the Recap's and the Projects tab's: worked with together with this computer's own, so whole or not at all)
price = word(200)
HOUR = re.compile(r"\d{1,7}(\.\d{1,20})?")
HOUR_KEY = Kind(lambda v, left: v if isinstance(v, str) and HOUR.fullmatch(v) and float(v) * 3.6e6 <= 1e13 else NO)
TIME_KEY = Kind(lambda v, left: v if isinstance(v, str) and re.fullmatch(r"\d{1,14}", v) and int(v) <= 1e13 else NO)
numbers = lambda n: several(*[count] * n)  # noqa: E731
WEEK_HOUR = record({
    "t": need(keyed(price, numbers(7), 200, whole=True)), "w": need(numbers(12)), "b": need(keyed(word(4, r"\d+"), count, 100, whole=True)),
    "a": need(keyed(word(300), count, 1000, whole=True)), "g": need(keyed(word(20_000), several(count, count), 5000, whole=True)),
    "u": need(keyed(tool, count, 1000, whole=True)), "x": need(several(count, count)), "fe": need(rows(text(4096), 2000, whole=True)), "k": need(count),
    "c": need(rows(several(time, price, count, count), 1000, whole=True)), "e": need(keyed(word(40), count, 50, whole=True)),
    "p": need(rows(several(time, tool, text(5000), text(200), num, count), 5000, whole=True)),
    "gc": opt(rows(several(time, text(100), text(1000)), 1000, whole=True))})
WEEK_CHAT = record({
    "profiles": need(rows(profile, 100, whole=True)), "accounts": need(rows(word(100), 100, whole=True)), "folder": need(path), "project": need(path),
    "name": need(label), "prompts": need(rows(time, 100_000, whole=True)), "limits": need(rows(time, 100_000, whole=True)),
    "limitResets": need(keyed(TIME_KEY, time, 100_000, whole=True)), "startTokens": maybe(num), "nextPrompt": maybe(time),
    "turns": need(rows(several(time, time, num, rows(several(time, time, one_of("y", "p")), 5000, whole=True),
                               keyed(price, numbers(6), 200, whole=True), least=4), 100_000, whole=True)),
    "hours": need(keyed(HOUR_KEY, WEEK_HOUR, 20_000, whole=True)), "recaps": need(rows(several(time, text(4000)), 10_000, whole=True)),
    "review": maybe(REVIEW)})
OWN_ACCOUNT = {"account": label}
WEEK_PROJECT = record({
    "name": need(label), "path": need(path), "short": need(text(4096)), "gone": flag, "lastAt": maybe(num), "accounts": rows(label, 100), "chatCount": num,
    "chats": rows(record({
        "key": need(row_key), "sessionId": need(chat_id), "name": sure(label), "cwd": sure(path), "cwdShort": sure(text(4096)), "lastActive": time,
        "profile": sure(label), "profileDir": sure(folder), "shared": flag, "starred": flag, "openCommand": opt(command), **OWN_ACCOUNT}), 20_000, "chats"),
    "plans": rows(record({**PLAN, **OWN_ACCOUNT}), 5000, "plans"), "memories": rows(record({**MEMORY, **OWN_ACCOUNT}), 5000, "memories"),
    "recap": maybe(record({"text": need(text(4000)), "at": maybe(time), "chat": opt(label)})), "newChatCommand": opt(command)})
RULE = {"id": need(word(100)), "value": need(text(8000)), "title": need(text(8000)), "change": text(8000)}
OFFERED = record({
    **RULE, "kind": need(one_of("dir", "edits", "allow")), "project": need(path), "count": num, "waitMs": num, "example": text(4000),
    "state": need(one_of("new", "allowed", "added"))})
GRANTED = record({
    **RULE, "kind": need(one_of("allow", "dir", "mode", "flag", "mcp", "trust")), "folder": opt(path), "place": text(8000), "file": opt(word(4096)),
    "where": text(4096), "shared": flag, "managed": opt(flag), "added": flag, "account": opt(rows(label, 100))})
COPILOT = record({
    "agent": need(one_of("github-copilot-cli")), "where": text(4096), "problem": text(1000), "more": flag,
    "rules": rows(record({**RULE, "kind": need(one_of("commands", "read", "write", "dir", "mcp", "memory", "tool", "extension", "other")), "folder": opt(path),
                          "place": text(4096), "where": text(4096), "shared": flag}), 2000, "rules")})
DAY = word(10, r"\d{4}-\d\d-\d\d")
WEEK = {
    "--data": {"now": need(time), "host": text(300), "first": maybe(between(1.5e12, 1e13)), "chats": need(keyed(chat_id, WEEK_CHAT, 20_000, "chats")),
               "accounts": rows(record({"id": need(word(100)), "name": need(label), "plan": maybe(text(100))}), 100, "accounts")},
    "--projects": {
        "generatedAt": num, "now": time, "projects": need(rows(WEEK_PROJECT, 5000, "projects")), "hidden": num, "hiddenPaths": rows(word(4096), 5000),
        "folders": keyed(word(4096), record({"name": text(4096), "path": need(word(4096)), "short": text(4096), "gone": flag}), 200)},
    "--permissions": {
        "generatedAt": num, "from": DAY, "to": DAY, "home": path, "copilot": COPILOT,
        "prompts": maybe(record({"answered": num, "refused": num, "waitMs": num, "byTool": rows(several(tool, num), 1000),
                                 "rules": rows(OFFERED, 1000, "rules")})),
        "granted": rows(GRANTED, 10_000, "rules")},
    "--agent": {"running": maybe(flag), "outside": flag, "home": path, "copilot": COPILOT}}
AGENT_LIMITS = {"--agent": {"login": label, "limits": LIMITS, "why": word(40)}}

ANSWERS = {"talpy_den.py": TALPY_DEN, "pane.py": PANE, "sharing.py": SHARING, "accounts.py": {}, "week.py": WEEK, "agentlimits.py": AGENT_LIMITS,
           "live.py": {"--wait": LIVE_WAIT}}
EVERY = {"sharing.py": SHARING_DONE, "accounts.py": ACCOUNTS}   # (of any action of theirs without a list of its own)
ITS_OWN = ("cleanup.py",)   # (the cleanup of old chats takes its answers field by field itself, and oldChats.ts what it shows of them)


# (how much a whole answer may hold: characters, and details)
MOST = {"--status": (6_000_000, 4000), "--review": (12_000_000, 10**9),
        **dict.fromkeys(("--conversation", "--conversation --slice", "--conversation --agent"), (4_000_000, 20_000))}


def taken(script, action, answer, name):
    """What's taken of the answer a machine gave to script's action (as ANSWERS has it): ({field: value}, what was left
    out, in words with its name, or ""); (None, "") when it has nothing that can be used. "ok" and its reasons ("message",
    "error") aren't its list's: remote.py says how those are taken."""
    kinds = ANSWERS[script].get(action, EVERY.get(script, {}))
    out, left, ok = {}, Left(*MOST.get(action, ())), bool(answer.get("ok"))
    for field, kind in kinds.items():
        got = kind.look(answer[field], left) if field in answer else NO
        if got is not NO:
            out[field] = got
        elif ok and kind.how == "need":
            return None, ""
    if left.cut() and "more" in kinds:
        out["more"] = True
    return out, left.said(name)
