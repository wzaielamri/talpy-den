#!/usr/bin/env python3
"""Made-up Claude Code chats for Talpy Chat's budgets (tools/bench/bench.py):
a home folder with one account (~/.claude) and a few transcripts of
made-up work, the same each time (a fixed seed), so a step's numbers can be
compared with the ones before it. Nothing here is real data.

    python3 fake_chats.py HOME            the chats (bench.py makes HOME)
    python3 fake_chats.py HOME --extra N  and N more short ones (the app's budgets:
                                          ten tiles), "Bench tile chat 1" on, ids
                                          b0000000-0000-4000-8000-0000000001NN, older
                                          than the three (N at most 99)
    python3 fake_chats.py HOME --many N   and N more of every size over three accounts (the
                                          status check's cost at the owner's scale,
                                          status_cost.py): ~/.claude, ~/.claude-work and
                                          ~/.claude-home, in 40 project folders, 20 to
                                          400 KB each, ids c0000000-0000-4000-8000-00000000NNNN,
                                          older than the others (N at most 5000; --extra
                                          and --many go together, in either order)
    python3 fake_chats.py --turn PATH N   one more turn, at once (a check)
    python3 fake_chats.py --live HOME ID PID STATE
                                          one of its chats running (the app's tests):
                                          ~/.claude/sessions/PID.json, as Claude Code
                                          writes it, for the process PID (a sleep the
                                          tests start), STATE working, waiting (for a
                                          permission) or idle

Each chat's id is in CHATS. bench.py's turn test appends turn() to TURN's
transcript line by line, as Claude writes them. The long chat has 100
bookmarks (Talpy Chat's, kept in ~/.cache/talpy-den/bookmarks: every other
one of your messages and Claude's replies, from its end); the others none.
"""

import calendar
import json
import os
import random
import sys
import time
from pathlib import Path

# id -> (name, turns): a turn is a prompt, a few tool calls and a reply
CHATS = {
    "b0000000-0000-4000-8000-000000000001": ("Bench short chat", 2),
    "b0000000-0000-4000-8000-000000000002": ("Bench long chat", 70),
    "b0000000-0000-4000-8000-000000000003": ("Bench turn chat", 2),
}
SHORT, LONG, TURN = list(CHATS)
FOLDS = "b0000000-0000-4000-8000-000000000004"   # (only for bench.py's find: long replies and messages, make_folds)
EXTRA_ID = "b0000000-0000-4000-8000-0000000001%02d"   # (--extra's: the k-th, 1 to 99)
EXTRA_MAX = 99
MANY_ID = "c0000000-0000-4000-8000-%012d"   # (--many's: the k-th, 1 to MANY_MAX)
MANY_MAX = 5000
MANY_FOLDERS = 40
MANY_PROFILES = {   # (--many's three accounts: folder -> (account id, plan, display name); ~/.claude's is make's)
    ".claude": None,
    ".claude-work": ("00000000-0000-4000-8000-00000000b002", "claude_team", "Bench Work"),
    ".claude-home": ("00000000-0000-4000-8000-00000000b003", "claude_pro", "Bench Home"),
}
FOLDER = "repos/bench-app"
BOOKMARKED = 100   # (the long chat's bookmarks)
MODEL = "claude-opus-5-5"

WORDS = ("parser config cache request handler schema token buffer worker queue index session route "
         "payload module fixture adapter loader record field value client server limit retry timeout "
         "build test release version branch commit patch window list item frame layout").split()
FILES = ["src/parse.ts", "src/cache.py", "src/routes/api.ts", "tests/test_cache.py", "docs/usage.md",
         "src/worker/queue.rs", "package.json", "src/config/schema.json"]


def iso(t):
    return time.strftime("%Y-%m-%dT%H:%M:%S", time.gmtime(t)) + ".%03dZ" % int((t % 1) * 1000)


class Writer:
    """Transcript entries of one chat, as Claude Code writes them."""

    def __init__(self, sid, cwd, seed, start):
        self.sid, self.cwd, self.rnd, self.t, self.n = sid, cwd, random.Random(seed), start, 0

    def base(self, kind, gap):
        self.t += gap
        self.n += 1
        return {"parentUuid": None, "isSidechain": False, "userType": "external", "cwd": self.cwd,
                "sessionId": self.sid, "version": "2.1.318", "gitBranch": "main", "type": kind,
                "uuid": "%s-%05d" % (self.sid, self.n), "timestamp": iso(self.t)}

    def words(self, n):
        return " ".join(self.rnd.choice(WORDS) for _ in range(n))

    def sentence(self):
        s = self.words(self.rnd.randint(6, 16))
        return s[0].upper() + s[1:] + "."

    def prompt(self, text=None):
        e = self.base("user", 20)
        e["message"] = {"role": "user", "content": text or " ".join(self.sentence() for _ in range(self.rnd.randint(1, 3)))}
        return e

    def assistant(self, content, stop):
        e = self.base("assistant", 4)
        e["message"] = {"id": "msg_bench_%05d" % self.n, "type": "message", "role": "assistant", "model": MODEL,
                        "content": content, "stop_reason": stop,
                        "usage": {"input_tokens": 6, "output_tokens": 420, "cache_read_input_tokens": 52000,
                                  "cache_creation_input_tokens": 1800}}
        return e

    def text(self, text, end=False):
        return self.assistant([{"type": "text", "text": text}], "end_turn" if end else None)

    def reply(self, marker=""):
        """A reply in markdown: paragraphs, a list, some code, now and then a table."""
        r = self.rnd
        parts = [" ".join(self.sentence() for _ in range(r.randint(2, 4))) + (" " + marker if marker else "")]
        parts.append("## " + self.words(3).capitalize())
        parts.append("\n".join("%d. **%s** in `%s`: %s" % (i + 1, self.words(2), r.choice(FILES), self.sentence())
                               for i in range(r.randint(2, 5))))
        if r.random() < 0.6:
            parts.append("```python\n" + "\n".join("def %s_%d(%s):\n    return %s(%s) + %d" % (
                r.choice(WORDS), i, r.choice(WORDS), r.choice(WORDS), r.choice(WORDS), r.randint(1, 99))
                for i in range(r.randint(1, 4))) + "\n```")
        if r.random() < 0.25:
            parts.append("| Case | Before | After |\n|---|---|---|\n" + "\n".join(
                "| %s | %d ms | %d ms |" % (self.words(2), r.randint(20, 900), r.randint(5, 300)) for _ in range(4)))
        parts.append(" ".join(self.sentence() for _ in range(r.randint(1, 3))))
        return "\n\n".join(parts)

    def tool(self, i):
        """A tool call and its result (two entries)."""
        r = self.rnd
        tid = "toolu_bench_%s_%05d" % (self.sid[-4:], self.n + 1)
        kind = r.choice(["Bash", "Bash", "Read", "Read", "Edit", "Grep", "Glob", "Write"])
        path = self.cwd + "/" + r.choice(FILES)
        if kind == "Bash":
            inp = {"command": r.choice(["npm test -- %s", "pytest -q tests/test_%s.py", "git diff --stat",
                                        "cargo build --release", "rg -n %s src"]).replace("%s", r.choice(WORDS)),
                   "description": self.words(4).capitalize()}
            out = "\n".join("%s ... %s" % (self.words(4), r.choice(["ok", "ok", "ok", "FAILED"])) for _ in range(r.randint(2, 30)))
        elif kind == "Read":
            inp = {"file_path": path}
            out = "\n".join("%6d\t%s = %s(%s)" % (k + 1, r.choice(WORDS), r.choice(WORDS), self.words(2).replace(" ", ", "))
                            for k in range(r.randint(10, 60)))
        elif kind in ("Edit", "Write"):
            old = "\n".join("    %s = %s(%s)" % (r.choice(WORDS), r.choice(WORDS), r.choice(WORDS)) for _ in range(r.randint(2, 6)))
            new = old + "\n" + "\n".join("    %s += %d" % (r.choice(WORDS), r.randint(1, 9)) for _ in range(r.randint(1, 4)))
            inp = {"file_path": path, "old_string": old, "new_string": new} if kind == "Edit" else {"file_path": path, "content": new}
            out = "The file %s has been updated." % path
        elif kind == "Grep":
            inp = {"pattern": r.choice(WORDS), "path": self.cwd + "/src", "output_mode": "content"}
            out = "\n".join("%s:%d:%s" % (r.choice(FILES), r.randint(1, 400), self.sentence()) for _ in range(r.randint(1, 12)))
        else:
            inp = {"pattern": "**/*.%s" % r.choice(["ts", "py", "rs"])}
            out = "\n".join(self.cwd + "/" + f for f in FILES[:r.randint(2, 8)])
        use = self.assistant([{"type": "tool_use", "id": tid, "name": kind, "input": inp}], "tool_use")
        res = self.base("user", r.uniform(0.5, 6))
        res["message"] = {"role": "user", "content": [{"type": "tool_result", "tool_use_id": tid, "content": out,
                                                         "is_error": out.endswith("FAILED")}]}
        return [use, res]

    def turn(self, marker="", prompt=None, asks=""):
        """A whole turn: your prompt, Claude's first words, tool calls, its reply (end_turn; asks: the
        question it ends with)."""
        lines = [self.prompt(prompt), self.text(self.sentence())]
        for i in range(self.rnd.randint(2, 7)):
            lines += self.tool(i)
        lines.append(self.text(self.reply(marker) + ("\n\n" + asks if asks else ""), end=True))
        return lines


def bookmarks(home, sid, entries, n):
    """n bookmarks of a chat (every other of your messages and Claude's replies, from its end), in
    its file of Talpy Chat's bookmarks (talpy_den.py save_bookmarks: the same fields)."""
    marks = []
    for e in entries:
        m = e.get("message") or {}
        if e.get("type") == "user" and isinstance(m.get("content"), str):
            mark = ("you", e["uuid"], m["content"])
        elif e.get("type") == "assistant" and m.get("content") and m["content"][0].get("type") == "text":
            mark = ("claude", m["id"], m["content"][0]["text"])
        else:
            continue
        at = calendar.timegm(time.strptime(e["timestamp"][:19], "%Y-%m-%dT%H:%M:%S")) * 1000 + int(e["timestamp"][20:23])
        text = " ".join(mark[2].split())
        marks.append({"key": mark[1], "kind": mark[0], "at": at,
                      "text": text if len(text) <= 140 else text[:139].rstrip() + "…", "made": at + 60000})
    marks = marks[::-1][::2][:n][::-1]
    folder = home / ".cache/talpy-den/bookmarks"
    folder.mkdir(parents=True, exist_ok=True)
    (folder / f"{sid}.json").write_text(json.dumps({"chat": sid, "host": "", "v": int(time.time() * 1000), "marks": marks}))


def dump(entries):
    return "".join(json.dumps(e, separators=(",", ":")) + "\n" for e in entries)


def transcript(home, sid):
    return home / ".claude/projects" / (str(home / FOLDER).replace("/", "-")) / f"{sid}.jsonl"


def extra_chats(n):
    """--extra's chats, id -> name: n short ones, "Bench tile chat 1" on."""
    return {EXTRA_ID % k: "Bench tile chat %d" % k for k in range(1, n + 1)}


def make(home, extra=0, many=0):
    """The three chats, and extra short ones (two turns each), each an hour older than the one before it, after the
    three: the lists the tests read still start with those. Then many more (make_many), older than any of those."""
    home = Path(home)
    (home / FOLDER).mkdir(parents=True, exist_ok=True)
    profile = home / ".claude"
    (profile / "sessions").mkdir(parents=True, exist_ok=True)
    (profile / ".claude.json").write_text(json.dumps({"oauthAccount": {
        "accountUuid": "00000000-0000-4000-8000-00000000b001", "organizationType": "claude_max",
        "displayName": "Bench"}}))
    now = time.time()
    for k, (sid, (name, turns)) in enumerate(CHATS.items()):
        w = Writer(sid, str(home / FOLDER), seed=k + 1, start=now - 86400 + k * 600)
        lines = [{"type": "ai-title", "aiTitle": name, "sessionId": sid}]
        for _ in range(turns):
            lines += w.turn()
        path = transcript(home, sid)
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(dump(lines))
        t = now - 3600 * (len(CHATS) - k)
        os.utime(path, (t, t))
        if sid == LONG:
            bookmarks(home, sid, lines, BOOKMARKED)
    for k, (sid, name) in enumerate(extra_chats(extra).items(), 1):
        w = Writer(sid, str(home / FOLDER), seed=100 + k, start=now - 2 * 86400 - k * 600)
        lines = [{"type": "ai-title", "aiTitle": name, "sessionId": sid}] + w.turn() + w.turn()
        path = transcript(home, sid)
        path.write_text(dump(lines))
        t = now - 3600 * (len(CHATS) + k)
        os.utime(path, (t, t))
    if many:
        make_many(home, many, now - 3600 * (len(CHATS) + EXTRA_MAX + 1))
    return home


def make_many(home, n, before):
    """n transcripts of made-up work over three accounts (MANY_PROFILES: two more beside ~/.claude's), in 40 project
    folders, each 20 to 400 KB, the newest ending before the time before and each one after it older (0.5 to 2.5 hours
    apart: the 1,200 of the owner's scale span about 100 days). The k-th is the same for any n (a seed of its own), so
    a home of 60 holds the first 60 of one of 1,200. Each account's .claude.json has its login and, as Claude keeps
    them, an entry for each of the 40 folders (trusted, with its last chat's numbers: about 1 KB each)."""
    home = Path(home)
    folders = ["repos/bench-project-%02d" % k for k in range(1, MANY_FOLDERS + 1)]
    for f in folders:
        (home / f).mkdir(parents=True, exist_ok=True)
    for k, (name, account) in enumerate(MANY_PROFILES.items()):
        (home / name / "sessions").mkdir(parents=True, exist_ok=True)
        path = home / name / ".claude.json"
        data = json.loads(path.read_text()) if not account else {"oauthAccount": {
            "accountUuid": account[0], "organizationType": account[1], "displayName": account[2]}}
        data.update(numStartups=180 + k, hasCompletedOnboarding=True, projects={
            str(home / f): project_entry(random.Random("%s %s" % (name, f)), MANY_ID % (j + 1)) for j, f in enumerate(folders)})
        path.write_text(json.dumps(data, indent=2))
    end = before
    for k in range(1, n + 1):
        rnd = random.Random(7000 + k)
        end -= rnd.uniform(1800, 9000)
        profile = rnd.choice(list(MANY_PROFILES))
        cwd = str(home / rnd.choice(folders))
        size = rnd.randint(20 * 1024, 400 * 1024)
        sid = MANY_ID % k
        w = Writer(sid, cwd, seed=rnd.random(), start=end - 3 * 3600)   # (a turn takes 100 s at most: 400 KB ends in time)
        text = [dump([{"type": "ai-title", "aiTitle": "Bench chat %d: %s" % (k, w.words(3)), "sessionId": sid}])]
        written = len(text[0])
        while written < size:
            text.append(dump(w.turn()))
            written += len(text[-1])
        path = home / profile / "projects" / cwd.replace("/", "-") / ("%s.jsonl" % sid)
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text("".join(text))
        t = min(w.t, end)
        os.utime(str(path), (t, t))
    return home


def project_entry(rnd, sid):
    """A folder's entry in an account's .claude.json, as Claude keeps it: trusted, with its last chat's numbers."""
    tokens = {"inputTokens": rnd.randint(1000, 90000), "outputTokens": rnd.randint(5000, 400000),
              "cacheReadInputTokens": rnd.randint(10 ** 6, 9 * 10 ** 7), "cacheCreationInputTokens": rnd.randint(10 ** 5, 10 ** 6),
              "webSearchRequests": 0, "costUSD": round(rnd.uniform(0.5, 80), 6)}
    return {"allowedTools": [], "mcpContextUris": [], "mcpServers": {}, "enabledMcpjsonServers": [],
            "disabledMcpjsonServers": [], "hasTrustDialogAccepted": True, "projectOnboardingSeenCount": rnd.randint(1, 4),
            "hasClaudeMdExternalIncludesApproved": False, "hasClaudeMdExternalIncludesWarningShown": False,
            "exampleFiles": rnd.sample(FILES, 5), "exampleFilesGeneratedAt": 1760000000000 + rnd.randint(0, 10 ** 10),
            "lastCost": tokens["costUSD"], "lastAPIDuration": rnd.randint(10 ** 4, 10 ** 7),
            "lastToolDuration": rnd.randint(10 ** 3, 10 ** 6), "lastDuration": rnd.randint(10 ** 5, 10 ** 8),
            "lastLinesAdded": rnd.randint(0, 900), "lastLinesRemoved": rnd.randint(0, 400),
            "lastTotalInputTokens": tokens["inputTokens"], "lastTotalOutputTokens": tokens["outputTokens"],
            "lastTotalCacheCreationInputTokens": tokens["cacheCreationInputTokens"],
            "lastTotalCacheReadInputTokens": tokens["cacheReadInputTokens"], "lastTotalWebSearchRequests": 0,
            "lastModelUsage": {MODEL: tokens}, "lastSessionId": sid}


def make_folds(home):
    """One more chat, for Talpy Chat's folds (bench.py find): 40 turns whose replies are long (60
    lines), every third prompt a pasted log (50 lines)."""
    home = Path(home)
    w = Writer(FOLDS, str(home / FOLDER), seed=44, start=time.time() - 2 * 86400)
    lines = [{"type": "ai-title", "aiTitle": "Bench folds chat", "sessionId": FOLDS}]
    for k in range(40):
        prompt = w.sentence() + ("\n" + "\n".join(w.sentence() for _ in range(50)) if k % 3 == 0 else "")
        lines += [w.prompt(prompt), w.text(w.sentence())]
        for i in range(w.rnd.randint(2, 5)):
            lines += w.tool(i)
        lines.append(w.text("## " + w.words(3).capitalize() + "\n\n" + "\n".join("- " + w.sentence() for _ in range(60)), end=True))
    path = transcript(home, FOLDS)
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(dump(lines))
    t = time.time() - 7200
    os.utime(path, (t, t))
    return home


LIVE_STATUS = {"working": "busy", "waiting": "waiting", "idle": "idle"}   # (Claude Code's status for each)


def proc_start(pid):
    """Field 22 (starttime) of /proc/<pid>/stat, as Claude keeps it in procStart."""
    with open("/proc/%d/stat" % pid, encoding="utf-8", errors="replace") as f:
        stat = f.read()
    return stat[stat.rfind(")") + 2:].split()[19]


def live(home, sid, pid, state):
    """One of the chats running as process pid, in state (LIVE_STATUS): its session file, as Claude Code writes it
    (tests/test_chats.py's live()), written whole each time (a new state replaces the one before)."""
    extra = extra_chats(EXTRA_MAX)
    if sid not in CHATS and sid != FOLDS and sid not in extra:
        raise SystemExit("not one of its chats: %s" % sid)
    if state not in LIVE_STATUS:
        raise SystemExit("not a state: %s (working, waiting or idle)" % state)
    home = Path(home)
    now = int(time.time() * 1000)
    name = CHATS[sid][0] if sid in CHATS else extra[sid] if sid in extra else "Bench folds chat"
    entry = {"pid": pid, "procStart": proc_start(pid), "sessionId": sid, "name": name, "cwd": str(home / FOLDER), "kind": "interactive",
             "entrypoint": "cli", "version": "2.1.318", "status": LIVE_STATUS[state], "statusUpdatedAt": now, "startedAt": now - 60000}
    if state == "waiting":
        entry["waitingFor"] = "permission prompt"
    folder = home / ".claude" / "sessions"
    folder.mkdir(parents=True, exist_ok=True)
    path = folder / ("%d.json" % pid)
    tmp = folder / ("%d.json.tmp" % pid)
    tmp.write_text(json.dumps(entry))
    os.replace(str(tmp), str(path))
    return path


def turn_lines(home, n):
    """Turn n of the turn test (its reply says BENCH-END-n, and ends with a question): the lines, oldest first."""
    w = Writer(TURN, str(Path(home) / FOLDER), seed=1000 + n, start=time.time() - 90)
    w.n = 10000 * n   # (keys not used before)
    return [json.dumps(e, separators=(",", ":")) + "\n"
            for e in w.turn(marker="BENCH-END-%d" % n, prompt="Bench turn %d: %s" % (n, w.sentence()),
                            asks="Should I commit these changes?")]   # (Talpy Chat's chips: Yes, No)


if __name__ == "__main__":
    if len(sys.argv) == 6 and sys.argv[1] == "--live":
        live(sys.argv[2], sys.argv[3], int(sys.argv[4]), sys.argv[5])
    elif len(sys.argv) == 4 and sys.argv[1] == "--turn":
        with open(sys.argv[2], "a") as f:
            f.writelines(turn_lines(Path(sys.argv[2]).parents[3], int(sys.argv[3])))
    elif len(sys.argv) in (2, 4, 6) and not sys.argv[1].startswith("-"):
        counts, limits = {}, {"--extra": EXTRA_MAX, "--many": MANY_MAX}
        for flag, value in zip(sys.argv[2::2], sys.argv[3::2]):
            if flag not in limits or flag in counts or not value.isdigit() or int(value) > limits[flag]:
                sys.exit(__doc__)
            counts[flag] = int(value)
        make(sys.argv[1], counts.get("--extra", 0), counts.get("--many", 0))
    else:
        sys.exit(__doc__)
