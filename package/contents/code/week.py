#!/usr/bin/env python3
"""Your week with Claude (with --agents, with every coding agent), for the
Recap tab: how long you spent with Claude and how long it worked, what the
same work would cost at API prices, where it went, and what would make it use
less of your plan.

All of it comes from the chat transcripts Claude Code keeps on this computer
(and on the SSH hosts shown): nothing here starts Claude or calls a model,
and only --currency goes online (for the day's exchange rates). Each run
reads only what the transcripts added since the last one
(~/.cache/talpy-den/week-3.json), and the widget runs it only while its
Recap tab is open, never in its status checks.

The cache keeps what it read for good (the history: Overall goes back to the
first chat it read), also once Claude Code deletes a chat's transcript
(after its cleanupPeriodDays, 30 by default), unless the history is turned
off: then it keeps only what the transcripts still have.

    python3 -I week.py [--span day|week|all] [--back N] [--agents] [--account ID]... [--host HOST]... [--config-dir DIR]... [--currency C] [--pretty]

    --span S      day: one day (back N days); week: 7 days (back N weeks, the
                  default); month: 30 days (back N times 30), a row per 7 days;
                  all: everything kept, a row per 7 days
    --back N      the day or 7 days N before today's
    --history-status | --history on|off | --forget
                  whether the history is kept (and since when), keep it or
                  not, or delete it (the cache starts again from the
                  transcripts Claude still has)
    --agents      the other coding agents' turns too (also in --monday-recap): the app
                  and VS Code write each as it ends (agent-turns.jsonl), of this
                  computer's chats and of every --host's; what only Claude tells
                  (amounts, tokens, plan, commits) is null where only they worked
    --account ID  one account's chats (an id of talpy_den.py's groups, or another
                  agent's: acp:gemini); given more than once, any of them
    --host HOST   an SSH host's chats too (also in --monday-recap): remote.py runs this file there
                  (a chat several of them have, with one home folder between them, counts once)
    --machine M   the Recap of one machine: "here" (this computer) or a --host given; the
                  others still count in each account's amount (its shares of the week);
                  given more than once, any of them
    --not-here    (no --machine) the Recap of the --host given, not this computer, whose
                  chats still count in each account's amount (Hide This Computer)
                  (python3 with talpy_den.py loaded first) with
    --data        that host's chats of those days, for the computer asking
                  (--since MS --until MS --now MS: of those times, by the
                  clock of the computer asking, now at --now)
    --remote      the JSON after a marker line (login scripts may print first)
    --currency C  amounts in C (EUR, …) at the European Central Bank's rate
                  of the day (fetched at most every few hours, only then)
    --allow KIND VALUE FOLDER   a rule its permission prompts offer, into
                  FOLDER/.claude/settings.local.json; --undo ID takes it back
    --permissions the widget's Permissions tab instead: the permission prompts
                  you answered in the last 7 days on this computer, the rules
                  that would have let them through, and the permissions you
                  gave (every rule and mode that lets chats go without asking)
    --revoke ID   takes one of those permissions out of its file
    --agents      (with --permissions) another agent's own list too, where its
                  format is documented: GitHub Copilot's permissions-config.json
    --agent ID    (with --revoke) one of that agent's rules; alone: its list
                  and whether it runs there (github-copilot-cli). --own PID or
                  TOKEN: a process of it that's Talpy Den's own (remote.py's
                  token on a host), waited for till it ended; --anyway: also
                  while another of it runs, or where that can't be told
    --limits      the Recap's *How your limits changed* instead: how much a
                  full 5-hour window and week of each account's plan held,
                  week by week, at API prices (--account, --currency apply)
    --projects    the Projects tab instead: every project (a chat's git
                  repository, else its folder) with all its chats, plans and
                  memories, newest first, and Claude's last recap of it
    --also FOLDER (with --projects; again for each, 200 at most) a folder
                  another coding agent's chat ran in: "folders" in the answer
                  says which project each is in
    --host HOST   (with --permissions) an SSH host's too, with --not-here
                  only those; --on HOST: an
                  --allow, --undo or --revoke there, or (with --projects)
                  that host's Projects tab instead, read there

What it reads, per turn of a chat: your prompt, Claude's own count of its
work (the turn_duration record Claude Code writes when a turn ends, which
leaves out the time it waited for you), the tool calls you had to allow or
answer (permissionDecision), and each reply's token usage. For What got
done, also the commits its git commit commands made (commits_made), Claude's
recaps of it (away_summary records) and its last edit with the tests after
it, as the Review tab reads them (talpy_den.py fold_tests). Of another
agent's turn (--agents) it knows when it began and ended, and when it waited
for you: no other agent's chats are read. A chat forked from another starts with a copy of its entries: those count once.
"""

import bisect
import difflib
import datetime
import json
import mmap
import os
import re
import stat
import statistics
import subprocess
import sys
import time
from datetime import date, timedelta
from pathlib import Path
from urllib.parse import urlparse

sys.dont_write_bytecode = True  # no __pycache__ inside the installed widget...
if os.path.isfile(globals().get("__file__") or ""):  # (on an SSH host it comes on stdin, after talpy_den.py)
    if sys.version_info >= (3, 8):  # ...but talpy_den.py compiled in the data folder, as poll.py does (never the cache)
        _compiled = Path(os.environ.get("XDG_DATA_HOME") or Path.home() / ".local" / "share") / "talpy-den" / "pycache"
        if _compiled.is_dir():
            sys.pycache_prefix = str(_compiled)
            sys.dont_write_bytecode = False
    sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))  # -I leaves the script dir off sys.path
import talpy_den as td  # noqa: E402

CACHE_FILE = "week-3.json"  # (a new layout gets a new name: an older copy of this file keeps its own)
OLD_CACHE_FILES = ("week-1.json", "week-2.json")
HISTORY_FILE = td.HISTORY_SETTING_FILE  # {"keep": false} once you turn the history off
CACHE_LOCK = "week.lock"
TURNS_FILE = "agent-turns.jsonl"  # the other agents' turns, in the state folder (core/src/agents/acp/turnLog.ts writes it)
TURNS_READ_MAX = 64 << 20  # (its newest part; the app cuts it past 20 MB as it starts)
TURNS_KEPT_DAYS = 30  # with the history off, the turns older than this go (Claude Code's own cleanupPeriodDays)
LOCK_WAIT_S = 30  # another run reading the transcripts: wait for it this long, then use the cache as it is
SPANS = ("day", "week", "month", "all")
SPAN_DAYS = {"day": 1, "week": 7, "month": 30}  # (a span's days: a step back, the period before and the trend's)
WEEK_ROWS = ("month", "all")  # spans whose timeline has a row per 7 days, not per day
BACK_LIMIT = 3650  # (days or weeks back: further than any history)
DAY_MS = 86_400_000
HOUR_MS = 3_600_000
BUCKET_MS = 300_000  # 5 minutes: how Claude's /usage counts the chats running at once
IDLE_MS = 15 * 60_000  # a longer gap between your prompts and Claude's replies: you were away
PROMPT_LEAD_MS = 60_000  # a prompt takes at least this much of your time (writing it)
GAP_MS = 30_000  # a pause in a turn worth noting (waiting for you, a long tool, a limit)
SLEEP_MS = 30 * 60_000  # this long with nothing written while Claude answers: it wasn't working (a sleep, a limit)
JOIN_MS = 60_000  # the timeline joins stretches this close
TOOLS_KEPT = 50  # tool calls a transcript's reading remembers until their results come
GAPS_KEPT = 200
USER_TOOLS = ("AskUserQuestion", "ExitPlanMode")  # tools that wait for your answer
EDIT_TOOLS = ("Edit", "Write", "MultiEdit", "NotebookEdit")
FILE_TOOLS = ("Read", "Grep", "Glob", "NotebookRead", "LSP")
SUBAGENT_TOOLS = ("Agent", "Task")
FILES_KEPT = 100  # edited files a chat's hour remembers (to count them)
EDIT_DIFF_LINES = 4000  # an edit bigger than this counts its lines without a diff
COLD_MS = 60 * 60_000  # a reply this long after the chat's last one finds its cache gone (an hour on a plan)
COLD_TOKENS = 20_000  # ...and writing this much of its context again is a cold resume
TOP_PROJECTS, TOP_DAY_CHATS = 6, 8
COMMITS_KEPT = 10  # a chat's commits What got done lists (the newest first; commitCount counts them all)
RECAP_CHARS = 1000  # Claude's recap of a chat, as the cache keeps it (they're a few lines)
TREND_WEEKS = 5  # the trend lines: these 7 days and the four weeks before (what the cache keeps)

# What Claude Code's /usage lists as "contributing to your limits usage" (a
# scan of local transcripts like this one), with its thresholds: a request
# with this many input tokens sent without the cache, with this much
# context; a chat that starts with this much context before your prompt; a
# tool result this big (bytes / 2.5); chats with this many subagent
# requests or more than this share of their usage in subagents; this many
# chats in one 5-minute stretch; a chat active in this many clock hours. A
# behavior gets a tip from this share of the week's usage, the largest first.
USAGE_CACHE_MISS = 100_000
USAGE_LONG_CONTEXT = 150_000
USAGE_ALWAYS_ON = 40_000
USAGE_LARGE_RESULT = 10_000
USAGE_SUBAGENT_REQUESTS = 3
USAGE_SUBAGENT_SHARE = 0.5
USAGE_PARALLEL = 4
USAGE_LONG_HOURS = 8
USAGE_TIP_PCT = 10
TIPS_SHOWN = 5
TIP_CHATS = 3  # the chats a tip that acts on them names (the others: "and 3 more")
TIPS_MIN_PROMPTS = 20  # a period with fewer prompts than this and less of Claude's work than
TIPS_MIN_WORK_MS = 60 * 60_000  # this is too little for tips
WAIT_TIP_MS = 15 * 60_000  # Claude waited this long for your answers in a week: a tip
LIMIT_TIP = 2  # times the plan ran out in a week: a tip
LIMIT_EPISODE_MS = 60 * 60_000  # a hit whose reset isn't known holds the plan out this long (plan_run_outs)

# API list prices (https://platform.claude.com/docs/en/about-claude/pricing),
# in $ per million tokens: input, 5-minute cache write, 1-hour cache write,
# cache read, output. Claude Code prices its own /usage cost the same way.
PRICES_AS_OF = "2026-12-22"
PRICES = {
    "fable-5-2": (8, 10, 16, 0.2, 40), "mythos-5-2": (8, 10, 16, 0.2, 40),
    "fable-5-1": (10, 12.5, 20, 0.25, 50), "mythos-5-1": (10, 12.5, 20, 0.25, 50),
    "fable-5": (10, 12.5, 20, 1, 50), "mythos-5": (10, 12.5, 20, 1, 50),
    "opus-5-6": (4, 5, 8, 0.2, 20), "opus-5-5": (4, 5, 8, 0.2, 20),
    "opus-5": (5, 6.25, 10, 0.5, 25), "opus-4-8": (5, 6.25, 10, 0.5, 25),
    "opus-4-7": (5, 6.25, 10, 0.5, 25), "opus-4-6": (5, 6.25, 10, 0.5, 25), "opus-4-5": (5, 6.25, 10, 0.5, 25),
    "opus-4-1": (15, 18.75, 30, 1.5, 75), "opus-4": (15, 18.75, 30, 1.5, 75),
    "sonnet-5-6": (2, 2.5, 4, 0.1, 10), "sonnet-5-5": (2, 2.5, 4, 0.1, 10),
    "sonnet-5": (2, 2.5, 4, 0.2, 10), "sonnet-4-6": (3, 3.75, 6, 0.3, 15),
    "sonnet-4-5": (3, 3.75, 6, 0.3, 15), "sonnet-4": (3, 3.75, 6, 0.3, 15), "3-7-sonnet": (3, 3.75, 6, 0.3, 15),
    "haiku-5-5": (0.1, 0.125, 0.2, 0.01, 0.5), "haiku-4-5": (1, 1.25, 2, 0.1, 5), "3-5-haiku": (0.8, 1, 1.6, 0.08, 4),
}
LONG_PROMPT = 100_000  # a prompt over this many tokens costs more on these models:
LONG_PRICES = {"haiku-5-5": (0.5, 0.625, 1, 0.05, 2.5)}
FAST_PRICES = {"fable-5-2": (16, 80), "mythos-5-2": (16, 80), "opus-5-6": (8, 40), "opus-5-5": (8, 40),
               "opus-5": (10, 50), "opus-4-8": (10, 50)}  # fast mode: input, output
US_ONLY = 1.1  # inference_geo "us"
WEB_SEARCH = 0.01  # $ per web search
# A model the list doesn't know yet: priced as the newest of its family (marked as a guess)
FAMILY_NOW = (("fable", "fable-5-2"), ("mythos", "mythos-5-2"), ("opus", "opus-5-6"), ("sonnet", "sonnet-5-6"),
              ("haiku", "haiku-5-5"))

# An hour's usage of a chat ("w"): its weight (how much it counts toward the
# plan's limits, the way /usage weighs it), its subagents' weight and
# requests, the weight of each behavior, the requests and the requests of
# two behaviors
W_ALL, W_SUB, N_SUB, W_MISS, W_LONG, W_MAX, W_FLOW, W_ON, W_BIG, N_ALL, N_MISS, N_LONG = range(12)
W_SIZE = 12
F_SUB, F_MISS, F_LONG, F_MAX, F_FLOW = 1, 2, 4, 8, 16
USAGE_KEYS = ("input", "output", "cacheRead", "cacheWrite5m", "cacheWrite1h", "webSearches")
TOKEN_KINDS = 5  # (the first of them are tokens: input, output, cache reads and writes)
TOKEN_PARTS = 6  # (an account's usage over time: tokens fresh, output, cache reads, then the API cost of each)


# ---------------------------------------------------------------- prices


def price_model(model):
    """claude-opus-5-5 -> ("opus-5-5", False); a model the list doesn't know:
    the newest of its family and True (a guess); not a Claude model: (None, True)."""
    m = (model or "").lower().split("[")[0]
    m = re.sub(r"-\d{8}$", "", td.strip_prefix(m, "claude-"))
    if m in PRICES:
        return m, False
    for family, key in FAMILY_NOW:
        if family in m:
            return key, True
    return None, True


def model_tier(model):
    m = (model or "").lower()
    return 10 if "fable" in m else 5 if "opus" in m else 1 if "haiku" in m else 3


def usage_weight(model, inp, out, read, write):
    """How much a request counts toward a plan's limits, as Claude Code's
    /usage weighs it: its tokens by kind (a cache read 1, input 10, a cache
    write 12.5, output 50) times its model's tier."""
    return (read + inp * 10 + write * 12.5 + out * 50) * model_tier(model)


def price_key(model, usage, prompt):
    """The model and what changes its price: fast mode (f), US-only inference
    (u), a long prompt (l)."""
    flags = ("f" if usage.get("speed") == "fast" else "") + ("u" if usage.get("inference_geo") == "us" else "")
    flags += "l" if prompt > LONG_PROMPT else ""
    return model + ("|" + flags if flags else "")


def prices_of(key):
    """(the prices of a price key, a guess) or (None, True)."""
    model, _, flags = key.partition("|")
    name, guessed = price_model(model)
    if name is None:
        return None, True
    p = LONG_PRICES.get(name, PRICES[name]) if "l" in flags else PRICES[name]
    if "f" in flags and name in FAST_PRICES:  # (the cache multipliers apply on top)
        fast_in, fast_out = FAST_PRICES[name]
        k = fast_in / p[0]
        p = (fast_in, p[1] * k, p[2] * k, p[3] * k, fast_out)
    return p, guessed


def part_costs(key, t):
    """request_cost of t by kind of tokens: (new input and cache writes,
    output, cache reads); web searches left out."""
    p, _ = prices_of(key)
    if p is None:
        return 0.0, 0.0, 0.0
    k = (US_ONLY if "u" in key.partition("|")[2] else 1) / 1e6
    return (t[0] * p[0] + t[3] * p[1] + t[4] * p[2]) * k, t[1] * p[4] * k, t[2] * p[3] * k


def request_cost(key, t):
    """$ of tokens t ([input, output, cache read, 5-minute write, 1-hour write,
    web searches, requests]) at the API price of key."""
    p, _ = prices_of(key)
    if p is None:
        return 0.0
    cost = (t[0] * p[0] + t[3] * p[1] + t[4] * p[2] + t[2] * p[3] + t[1] * p[4]) / 1e6
    if "u" in key.partition("|")[2]:
        cost *= US_ONLY
    return cost + t[5] * WEB_SEARCH


# ---------------------------------------------------------------- reading the transcripts


def transcript_kind(parts):
    """(chat id, subagent, workflow agent) of the transcript at
    projects/<parts...>, or None: <project>/<chat>.jsonl, a subagent's
    <project>/<chat>/subagents/agent-*.jsonl, a workflow's agents in
    <project>/<chat>/subagents/workflows/<run>/agent-*.jsonl."""
    if len(parts) == 2 and parts[1].endswith(".jsonl"):
        return parts[1][:-6], False, False
    if len(parts) >= 4 and parts[2] == "subagents" and parts[-1].startswith("agent-") and parts[-1].endswith(".jsonl"):
        return parts[1], True, len(parts) > 4 and parts[3] == "workflows"
    return None


def found_transcripts(profiles):
    """{path: {"profiles", "st", "kind", "aliases"}}: every transcript of the
    profiles once (a chat shared by hard links is one file under each
    profile: the profiles holding it, its other paths)."""
    out, by_inode = {}, {}
    for p in profiles:
        root = p.real / "projects"
        for path, _linked in td.transcript_files(p):
            try:
                kind = transcript_kind(path.relative_to(root).parts)
                st = path.stat()
            except (ValueError, OSError):
                continue
            if kind is None:
                continue
            key, ident = str(path), (st.st_dev, st.st_ino)
            first = by_inode.get(ident)
            if first is None:
                by_inode[ident] = key
                out[key] = {"profiles": [p.key], "st": st, "kind": kind, "aliases": []}
            else:
                f = out[first]
                if p.key not in f["profiles"]:
                    f["profiles"].append(p.key)
                f["aliases"].append(key)
    return out


def new_record(kind, st):
    chat, sub, flow = kind
    return {"ino": st.st_ino, "offset": 0, "chat": chat, "sub": sub, "flow": flow,
            "state": {"turn": None, "timed": False, "tools": {}, "msg": None,
                      "ctx": {"last": None, "ctx": 0, "carried": 0, "first": 0, "start": None, "pending": 0,
                              "large": 0}},
            "data": new_data()}


def new_data():
    # (limitResets: {str(a limit hit's ms): when that limit reset, ms}, for the hits that say it,
    # of the transcript up to limitResetsTo: backfill_limit_resets; recaps: Claude's recaps of
    # the chat, [ms, text]; tests: its last edit and the tests after it (talpy_den.py
    # new_tests); both and the hours' commits of the transcript up to workTo, the hours'
    # usage by effort level up to effortTo: backfill_work; a subagent's also ownTests: its
    # own edits and test runs count in its tests)
    return {"turns": [], "prompts": [], "limits": [], "limitResets": {}, "limitResetsTo": 0, "hours": {},
            "names": {}, "folder": "", "prompt": "", "startTokens": None, "recaps": [],
            "tests": td.new_tests(), "workTo": 0, "effortTo": 0}


DATA_SHAPE = {k: type(v) for k, v in new_data().items() if isinstance(v, (list, dict, int))}


def reply_id(mid):
    """A reply's id as the cache keeps it (its random end)."""
    return mid[-12:]


def first_seen(counted, data, ts, kind, uid):
    """Whether an entry (a compaction "k", a tool's result "r", by its id)
    wasn't counted in another transcript yet, as replies are (a fork's or
    a moved chat's copy of it isn't): noted with the replies of its hour."""
    if not isinstance(uid, str) or not uid:
        return True
    key = kind + ":" + uid[:64]
    if key in counted:
        return False
    counted.add(key)
    hour_agg(data, ts)[1]["m"].append(key)
    return True


def record_ok(rec):
    """Whether a file's record is of new_record's shape (another program may write in ~/.cache): one that isn't is
    read again, and can't keep the Recap from showing."""
    data = rec.get("data") if isinstance(rec, dict) else None
    return isinstance(data, dict) and isinstance(rec.get("chat"), str) and isinstance(rec.get("offset"), int) \
        and all(k not in data or isinstance(data[k], kind) for k, kind in DATA_SHAPE.items())


def scan(profiles, cache, now_ms, keep=True):
    """Read what the profiles' transcripts added since the last run into the
    cache (by path: {"ino", "offset", "chat", "sub", "state", "data"}).

    A reply can be in several transcripts: a forked chat starts with a copy
    of its original, a chat continued in another folder gets the same entries
    in both for a while, a forked subagent starts with a copy of the call that
    started it. Each reply counts once, in the first transcript read that has
    it (the ids of the counted ones are kept with their hour).

    keep: a transcript Claude has deleted keeps its record ("gone"), for
    the history; else it goes with it. One that's there but in none of the
    profiles of this run (another front end's extra Claude folder: they
    share the cache) keeps its record as it is."""
    old = cache.get("files") if isinstance(cache.get("files"), dict) else {}
    found = found_transcripts(profiles)
    for key in list(found):  # a file reached through another of its paths now keeps its record
        f = found[key]
        if not (old.get(key) or {}).get("ino") == f["st"].st_ino:
            alias = next((a for a in f["aliases"] if (old.get(a) or {}).get("ino") == f["st"].st_ino), None)
            if alias:
                found[alias] = dict(f, aliases=[a for a in f["aliases"] if a != alias] + [key])
                del found[key]
    files = {}
    for key in sorted(found):
        f, st = found[key], found[key]["st"]
        rec = old.get(key)
        if (not isinstance(rec, dict) or rec.get("ino") != st.st_ino or rec.get("offset", 0) > st.st_size
                or "state" not in rec):
            rec = new_record(f["kind"], st)
        rec["profiles"] = f["profiles"]
        rec.pop("gone", None)
        files[key] = rec
    for key, rec in old.items():
        if key in files or not isinstance(rec, dict) or not isinstance(rec.get("data"), dict):
            continue
        if not rec.get("gone") and os.path.exists(key):
            files[key] = rec  # (not deleted: of a profile this run doesn't read)
        elif keep:
            rec["gone"] = True  # (its transcript was deleted: what was read stays)
            if isinstance(rec.get("state"), dict):
                rec["state"]["turn"] = None  # (no turn goes on in it any more)
            files[key] = rec
    counted = {i for rec in files.values() for agg in rec["data"]["hours"].values() for i in agg.get("m", [])}
    for key in sorted(found):
        rec = files[key]
        # (lines read before the cache kept when limits reset, or by an older
        # copy of this file since: their limits' resets, once)
        if rec["data"].get("limitResetsTo", 0) < rec["offset"]:
            backfill_limit_resets(key, rec)
        if rec["sub"] and not rec["data"].get("ownTests"):
            # (a subagent's, read when its own edits and test runs weren't counted: read again for them, once)
            rec["data"].update(ownTests=True, tests=td.new_tests(), workTo=0)
        # (the same for recaps, commits and tests, and the usage by effort level)
        if min(rec["data"].get("workTo", 0), rec["data"].get("effortTo", 0)) < rec["offset"]:
            backfill_work(key, rec, counted)
        if rec["offset"] < found[key]["st"].st_size:
            read_transcript(Path(key), rec, counted)
            rec["data"]["limitResetsTo"] = rec["data"]["workTo"] = rec["data"]["effortTo"] = rec["offset"]
    cache["files"] = files
    cache["scannedAt"] = now_ms
    return cache


LIMIT_LINE = b'"isApiErrorMessage":true'


def limit_reset(e, text, ts):
    """When the usage limit a chat hit at ts (the error entry e, its text)
    resets, in ms: as Claude Code noted it with the error (its quotaLimits),
    else the time its message names; or None."""
    quota = e.get("quotaLimits")
    resets = td.to_ms(quota.get("resetsAt")) if isinstance(quota, dict) else None
    return resets if resets and resets > ts else td.reset_from_text(text, ts)


def backfill_limit_resets(path, rec):
    """The resets of a record's usage limit hits it doesn't have (limitResets):
    those of the lines of its transcript read before the cache kept them (or
    read by an older copy of this file since), from limitResetsTo up to what
    was read; only the lines with an API error's marker are parsed, once. A
    deleted transcript's record ("gone") can't have them: its hits count as
    they did."""
    data = rec["data"]
    resets = data.setdefault("limitResets", {})
    lo, hi = data.get("limitResetsTo", 0), rec.get("offset", 0)
    missing = {t for t in data.get("limits") or () if str(t) not in resets}
    try:
        if missing:
            with open(path, "rb") as f:
                hi = min(hi, os.fstat(f.fileno()).st_size)
                if hi > lo:
                    with mmap.mmap(f.fileno(), 0, access=mmap.ACCESS_READ) as m:
                        at = m.find(LIMIT_LINE, lo, hi)
                        while at >= 0:
                            start, end = m.rfind(b"\n", 0, at) + 1, m.find(b"\n", at, hi)
                            if end < 0:
                                break
                            try:
                                e = json.loads(m[start:end])
                                ts = td.to_ms(e.get("timestamp"))
                                if ts in missing:
                                    reset = limit_reset(e, " ".join(td.message_text(e.get("message")).split()), ts)
                                    if reset:
                                        resets[str(ts)] = reset
                            except (ValueError, TypeError, AttributeError, KeyError, RecursionError):
                                pass
                            at = m.find(LIMIT_LINE, end, hi)
    except (OSError, ValueError):
        return  # (tried again next time)
    data["limitResetsTo"] = rec.get("offset", 0)


RECAP_LINE = b'"subtype":"away_summary"'
WORK_TOOL_LINES = tuple(('"name":"%s"' % n).encode() for n in EDIT_TOOLS + ("Bash",))  # (edits, commits, test runs)


def backfill_work(path, rec, counted):
    """What a record read before the cache kept it doesn't have: Claude's
    recaps of the chat, the commits it made and its last edit with the
    tests after it (of the lines from workTo), and its hours' usage by
    effort level (from effortTo), of the lines read before, up to what was
    read (also lines an older copy of this file read since); one read for
    both. Only the lines that can have them are parsed (as talpy_den.py
    scan_tests picks them), once. A deleted transcript's record ("gone")
    can't have them: it keeps its numbers, with no commits or recap, its
    usage with no effort level noted."""
    data, state = rec["data"], rec.get("state") or {}
    hi = rec.get("offset", 0)
    work_from, effort_from = data.get("workTo", 0), data.get("effortTo", 0)
    recaps, tests = data.setdefault("recaps", []), data.setdefault("tests", td.new_tests())
    calls = {}  # (the git commits those lines ran: {tool id: [ms, their messages]})
    # (each reply this record counted, by its id: the hour it counts in; and those lines' efforts)
    replies = ({m: h for h, agg in data["hours"].items() for m in agg.get("m", ()) if ":" not in m}
               if effort_from < hi else {})
    efforts = {}

    def work_line(line):
        if RECAP_LINE in line:
            if not rec["sub"]:
                e = loaded(line)
                if e and e.get("subtype") == "away_summary":
                    take_recap(e, recaps)
            return
        if b'"type":"assistant"' in line and any(n in line for n in WORK_TOOL_LINES):
            e = loaded(line)
            if not e or e.get("type") != "assistant":
                return
            ts = td.to_ms(e.get("timestamp"))
            for c in td.blocks_of(e)[1]:
                said = commit_call(c)
                if said is not None and ts is not None:
                    calls[c["id"]] = [ts, said]
        elif td.has_result(line, calls, tests["pending"], tests.get("waits")):
            e = loaded(line)
            if not e or e.get("type") != "user":
                return
            ts = td.to_ms(e.get("timestamp"))
            for r in td.blocks_of(e)[1]:
                call = calls.pop(r.get("tool_use_id"), None) if r.get("type") == "tool_result" else None
                if call and ts is not None:
                    take_commits(data, counted, ts, r, call[1])
        else:
            return
        if rec["sub"] or not e.get("isSidechain"):
            td.fold_tests(tests, e)

    try:
        with open(path, "rb") as f:
            at = min(work_from, effort_from)
            f.seek(at)
            for line in f:
                start, at = at, at + len(line)
                if at > hi or not line.endswith(b"\n"):
                    break
                if start >= effort_from and replies and EFFORT_LINE in line and b'"type":"assistant"' in line:
                    take_effort(line, replies, efforts)
                if start >= work_from:
                    work_line(line)
    except OSError:
        return  # (tried again next time)
    # (a commit whose result comes in the lines still to read: as the reading on has it)
    tools = state.get("tools") if isinstance(state.get("tools"), dict) else {}
    for tid, (_ts, said) in calls.items():
        if isinstance(tools.get(tid), list) and len(tools[tid]) == 3:
            tools[tid].append(said)
    for h, model, level, vals in efforts.values():
        e = data["hours"][h].setdefault("e", {})
        e[level] = e.get(level, 0) + usage_weight(model, vals[0], vals[1], vals[2], vals[3] + vals[4])
    # (a reply whose next blocks are in the lines still to read: they count at its level too)
    last = state.get("msg")
    if isinstance(last, list) and len(last) == 6 and isinstance(last[0], str) and reply_id(last[0]) in efforts:
        last.append(efforts[reply_id(last[0])][2])
    data["workTo"] = data["effortTo"] = hi


EFFORT_LINE = b'"effort":"'


def effort_of(e):
    """The reasoning effort a reply ran at ("xhigh", "max"…), as Claude Code notes it, or ""."""
    v = e.get("effort")
    return v if isinstance(v, str) and 0 < len(v) <= 16 else ""


REPLY_ID = re.compile(rb'"id":"(msg_[^"\\]{1,200})"')
REPLY_MODEL = re.compile(rb'"model":"([^"\\]{1,100})"')
USAGE_KEY = b'"usage":{'
JSON = json.JSONDecoder()


def effort_line(line):
    """(id, model, effort, usage) of a reply's line, read without parsing it
    whole (most of it is what Claude wrote): the message's id and model come
    before its content, its usage after it, the effort after the message;
    None when the line isn't so (it's parsed whole then)."""
    at = line.find(b'"message":{')
    content = line.find(b'"content":', at) if at >= 0 else -1
    if content < 0:
        return None
    mid, model = REPLY_ID.search(line, at, content), REPLY_MODEL.search(line, at, content)
    usage_at, effort_at = line.rfind(USAGE_KEY), line.rfind(EFFORT_LINE)
    if not mid or not model or usage_at < content or effort_at < usage_at:
        return None
    end = line.find(b'"', effort_at + len(EFFORT_LINE))
    try:
        usage = JSON.raw_decode(line[usage_at + len(USAGE_KEY) - 1:].decode("utf-8"))[0]
        level = line[effort_at + len(EFFORT_LINE):end].decode("utf-8")
    except (ValueError, RecursionError):  # (UnicodeDecodeError is a ValueError)
        return None
    return mid.group(1).decode("utf-8"), model.group(1).decode("utf-8"), level, usage


def take_effort(line, replies, efforts):
    """A reply's line read again for its effort (backfill_work): {reply id:
    [the hour it counts in, its model, its level, its usage as far as its
    blocks go]}, for the replies this record counted (replies: their hours)."""
    got = effort_line(line)
    if got is None:
        e = loaded(line)
        if not e or e.get("type") != "assistant":
            return
        msg = e.get("message") if isinstance(e.get("message"), dict) else {}
        got = (msg.get("id") or e.get("requestId") or e.get("uuid"), msg.get("model"), effort_of(e), msg.get("usage"))
    mid, model, level, usage = got
    if (not isinstance(mid, str) or not isinstance(level, str) or not 0 < len(level) <= 16
            or not isinstance(usage, dict) or not isinstance(model, str)):
        return
    rid = reply_id(mid)
    if rid not in replies:
        return  # (counted in another transcript, or not at all)
    vals = usage_values(usage)
    had = efforts.get(rid)
    if had is None:
        efforts[rid] = [replies[rid], model, level, vals]
    else:  # (another block of it: its usage again, maybe grown)
        had[3] = [max(a, b) for a, b in zip(had[3], vals)]


def loaded(line):
    try:
        e = json.loads(line)
    except (ValueError, RecursionError):
        return None
    return e if isinstance(e, dict) else None


def take_recap(e, recaps):
    """Claude's recap of the chat (a `system` record, away_summary: what it
    writes when you come back to a chat), as the Projects tab reads it
    (talpy_den.py recap_of): [ms, text]."""
    ts = td.to_ms(e.get("timestamp"))
    text = td.RECAP_NOTE.sub("", e["content"]).strip() if isinstance(e.get("content"), str) else ""
    if text and ts is not None:
        recaps.append([ts, td.tidy_text(text, RECAP_CHARS)])


def read_transcript(path, rec, counted):
    try:
        with open(path, "rb") as f:
            f.seek(rec["offset"])
            for line in f:
                if not line.endswith(b"\n"):
                    break  # never a half-written last line
                rec["offset"] += len(line)
                try:
                    take_line(line, rec, counted)
                except (KeyError, TypeError, ValueError, AttributeError, IndexError, RecursionError):
                    continue  # an entry of a shape this doesn't know (or nested deeper than json reads)
    except OSError:
        pass


TITLE_FIELDS = dict(td.TITLE_KINDS)
TITLE_LINES = tuple(('"type":"%s"' % k).encode() for k in TITLE_FIELDS)


def take_line(line, rec, counted):
    state = rec["state"]
    if line.startswith(b'{"type":"api-request'):  # (Claude Code writes its JSON without spaces)
        return
    if b'"type":"assistant"' in line:
        kind = "assistant"
    elif b'"type":"user"' in line:
        kind = "user"
    elif (b'"subtype":"turn_duration"' in line or b'"subtype":"compact_boundary"' in line
          or (not rec["sub"] and RECAP_LINE in line)):
        kind = "system"
    elif not rec["sub"] and any(t in line for t in TITLE_LINES):
        kind = "title"
    else:
        if state["ctx"]["last"] is None and b'"attachment":{"type":"file"' in line:
            state["ctx"]["first"] += len(line)  # (what /usage counts as your first prompt)
        return
    e = json.loads(line)
    if not isinstance(e, dict):
        return
    data = rec["data"]
    if not rec["sub"] and not data["folder"] and isinstance(e.get("cwd"), str) and e["cwd"].startswith("/"):
        data["folder"] = e["cwd"]  # (the folder it started in: Claude may cd elsewhere)
    if kind == "title":
        field = TITLE_FIELDS.get(e.get("type"))
        if field and isinstance(e.get(field), str) and e[field].strip():
            rec["data"]["names"][e["type"]] = td.clean_text(e[field], 80)
        return
    ts = td.to_ms(e.get("timestamp"))
    if ts is None or e.get("type") not in ("assistant", "user", "system"):
        return
    if e["type"] != "system" and (rec["sub"] or not e.get("isSidechain")):
        # (its last edit and the tests after it, as the Review tab reads them: a subagent's own count too)
        td.fold_tests(data.setdefault("tests", td.new_tests()), e)
    if e["type"] == "assistant":
        take_reply(e, ts, rec, counted)
    elif e["type"] == "user":
        take_user(e, ts, rec, line, counted)
    elif e.get("subtype") == "away_summary":
        take_recap(e, data.setdefault("recaps", []))
    elif e.get("subtype") == "compact_boundary":
        if first_seen(counted, data, ts, "k", e.get("uuid")):
            hour_agg(data, ts)[1]["k"] += 1
    elif e.get("subtype") == "turn_duration" and not rec["sub"]:
        worked = td.number(e.get("durationMs"))
        if worked is not None and worked >= 0:
            state["timed"] = True
            if state["turn"] is None:  # (its prompt came before what was read: a fork's copy, a bg session's start)
                state["turn"] = {"start": ts - int(worked), "last": ts, "gaps": []}
            close_turn(state, data, ts, int(worked))


def note_gap(turn, start, end, kind):
    if end - start > GAP_MS:
        turn["gaps"].append([start, end, kind])
        if len(turn["gaps"]) > GAPS_KEPT:
            turn["gaps"].sort(key=lambda g: g[0] - g[1])
            del turn["gaps"][GAPS_KEPT:]
            turn["gaps"].sort()


def turn_activity(state, ts, kind="o"):
    """Something written during a turn: the stretch since the last entry is
    Claude answering (o), a tool running (t), a prompt you sent meanwhile (q)."""
    turn = state["turn"]
    if turn is None:
        return
    note_gap(turn, turn["last"], ts, kind)
    turn["last"] = max(turn["last"], ts)


def close_turn(state, data, end, worked=None):
    """Note the turn going on as ended at end. worked: Claude's own count of
    its work (turn_duration); without it, the whole turn but the waits for you.
    What a turn's wall time has beyond its work goes to where it can have
    been: waiting for your answers (y), a prompt you sent while it worked (q),
    then the longest pauses (o); a stretch of SLEEP_MS with nothing written
    is never work. waits: [[from, to, kind]], y = waiting for you, p = paused."""
    turn = state["turn"]
    state["turn"] = None
    state["tools"] = {}
    if turn is None:
        return
    start = turn["start"]
    end = max(end, start)
    wall = end - start
    gaps = [g for g in turn["gaps"] if start <= g[0] < g[1] <= end]
    asleep = [g for g in gaps if g[2] == "o" and g[1] - g[0] >= SLEEP_MS]
    waits = [[f, t, "p"] for f, t, _ in asleep]
    paused = sum(t - f for f, t, _ in asleep)
    if worked is None:
        waits += [[f, t, "y"] for f, t, k in gaps if k == "y"]
        worked = max(0, wall - covered(waits))
    else:
        worked = max(0, min(worked, wall - paused))
        left = wall - paused - worked
        for kind in ("y", "q", "o"):
            if left <= GAP_MS:
                break
            parts = sorted((g for g in gaps if g[2] == kind and (kind != "o" or g[1] - g[0] < SLEEP_MS)),
                           key=lambda g: g[0] - g[1])
            total = sum(t - f for f, t, _ in parts)
            if total <= 0:
                continue
            share = min(1.0, left / total) if kind == "y" else 1.0  # your answers share it, pauses the longest first
            for f, t, _ in parts:
                take = min(int((t - f) * share), left)
                if take <= 0:
                    break
                waits.append([f, f + take, "y" if kind == "y" else "p"])
                left -= take
    waits = sorted(w for w in waits if w[1] - w[0] >= 1000)
    if end - start > 0 or worked > 0:
        data["turns"].append([start, end, int(worked), waits, turn.get("t") or {}])


def tool_detail(name, inp):
    """What a tool call was about: the file, folder, page or command."""
    if not isinstance(inp, dict):
        return ""
    for key in ("file_path", "notebook_path", "path", "url", "command"):
        value = inp.get(key)
        if isinstance(value, str) and value.strip():
            return value.strip().split("\n")[0][:300] if key == "command" else value[:400]
    return ""


def edit_lines(name, inp):
    """(lines added, lines removed) by an edit tool call: what it replaced
    against what it wrote (a file written whole counts as added)."""
    if not isinstance(inp, dict):
        return 0, 0
    if name == "Edit":
        pairs = [(inp.get("old_string"), inp.get("new_string"))]
    elif name == "MultiEdit":
        pairs = [(e.get("old_string"), e.get("new_string")) for e in inp.get("edits") or [] if isinstance(e, dict)]
    else:
        pairs = [("", inp.get("content") if name == "Write" else inp.get("new_source"))]
    added = removed = 0
    for old, new in pairs:
        if not isinstance(old, str) or not isinstance(new, str):
            continue
        a, b = old.splitlines(), new.splitlines()
        if len(a) + len(b) > EDIT_DIFF_LINES:
            added, removed = added + len(b), removed + len(a)
            continue
        for tag, i1, i2, j1, j2 in difflib.SequenceMatcher(None, a, b, autojunk=False).get_opcodes():
            if tag in ("replace", "delete"):
                removed += i2 - i1
            if tag in ("replace", "insert"):
                added += j2 - j1
    return added, removed


# The commits a chat made, from its Bash commands that run git commit and
# what they printed: git's own line for each ("[main 1a2b3c4] Its subject"),
# else (git commit -q, then git log --oneline) the log's line of the message
# the command gave, else (nothing printed) that message, when the command
# didn't fail. An amend makes none (it replaces one), nor a commit whose
# message isn't in the command (a merge's --no-edit) unless git printed its line.
# (git's options before it; -c and -C with the word after them, and read no other way: with two ways, a command of
# thirty -c in a row took minutes)
GIT_COMMIT = re.compile(r"\bgit(?:\s+-[Cc]\s+\S+|\s+(?!-[Cc]\s)--?[A-Za-z][\w-]*(?:=\S+)?)*\s+commit\b(?!-)")
MESSAGE_ARG = re.compile(r"""(?<![\w-])-[a-zA-Z]*m\s*(?:"((?:[^"\\]|\\.)*)"|'([^']*)')"""
                         r"""|--message=(?:"((?:[^"\\]|\\.)*)"|'([^']*)')""")
HEREDOC = re.compile(r"<<-?[ \t]*['\"]?([A-Za-z_]\w*)")
HEREDOC_END = re.compile(r"[ \t]*([A-Za-z_]\w*)[ \t]*(?:$|\))")
COMMIT_LINE = re.compile(r"^\[[^\]\n]{1,200}? ([0-9a-f]{7,40})\] (.+)$", re.M)
HASH_LINE = re.compile(r"^([0-9a-f]{7,40})(?: \([^)\n]*\))? (.+)$", re.M)
COMMIT_FAILED = re.compile(r"nothing to commit|nothing added to commit|no changes added to commit|^(?:fatal|error): ", re.M)
SUBJECT_CHARS = 120


def first_line(text):
    return " ".join(text.strip().split("\n", 1)[0].split())


def heredocs(command):
    """The texts a command writes out itself (cat <<EOF … EOF), in order: [(its line up to the <<, where in the command
    the text starts, the text)]. Its lines are read once, however many begin one that never ends."""
    lines, starts, ends, at = command.split("\n"), [], {}, 0
    for i, line in enumerate(lines):
        starts.append(at)
        at += len(line) + 1
        end = HEREDOC_END.match(line)
        if end:
            ends.setdefault(end.group(1), []).append(i)
    found, i = [], 0
    while i < len(lines):
        for m in HEREDOC.finditer(lines[i]):
            its = ends.get(m.group(1), [])
            k = bisect.bisect_right(its, i)
            if k < len(its):
                found.append((lines[i][:m.start()], starts[i + 1], "\n".join(lines[i + 1:its[k]])))
                i = its[k]
                break
        else:
            i += 1
    return found


def commit_messages(command):
    """The subjects of the messages a Bash command gives the git commits it
    runs (one each, in order; "" where the command doesn't have it), or None
    when it runs none (or amends one)."""
    if "commit" not in command:
        return None
    calls = [m.start() for m in GIT_COMMIT.finditer(command)]
    if not calls or "--amend" in command:
        return None
    given = []  # (where, subject, read from a heredoc: cat <<EOF, git commit -F - <<EOF)
    for m in MESSAGE_ARG.finditer(command):
        text = next((g for g in m.groups() if g is not None), "")
        if text.strip() and not text.startswith("$"):
            given.append((m.start(), first_line(text.replace('\\"', '"')), False))
    for head, start, body in heredocs(command):
        if body.strip() and ("cat" in head or GIT_COMMIT.search(head)):
            given.append((start, first_line(body), True))
    given.sort()
    docs = [g for g in given if g[2]]
    out = []
    for at in calls:  # (its message: the next given after it, else a heredoc read before it: msg=$(cat <<EOF …))
        after, before = bisect.bisect_right(given, (at + 1,)), bisect.bisect_left(docs, (at,))
        out.append(given[after][1] if after < len(given) else docs[before - 1][1] if before else "")
    return out


def commit_call(c):
    """The messages of a tool call's git commits (commit_messages), or None."""
    inp = c.get("input") if c.get("type") == "tool_use" and c.get("name") == "Bash" else None
    if not isinstance(inp, dict) or not isinstance(inp.get("command"), str) or not isinstance(c.get("id"), str):
        return None
    return commit_messages(inp["command"])


def same_subject(said, line):
    """Does a log line's text (line) say a message's subject (said)? Up to a
    shell expansion in it ($…), or as far as either goes (a line cut short);
    or anywhere in it (git log --format="%h %an %s")."""
    said = said.split("$", 1)[0].rstrip()
    n = min(len(said), len(line), 60)
    return (n >= 10 and said[:n] == line[:n]) or (len(said) >= 10 and said[:60] in line)


def commits_made(said, result, failed):
    """[[hash or "", subject]]: the commits a git commit command made, from
    what it printed (result) and the subjects of the messages it gave (said)."""
    made = [[h, td.short_text(s, SUBJECT_CHARS)] for h, s in COMMIT_LINE.findall(result)]
    if made:
        return made
    lines = [(h, " ".join(s.split())) for h, s in HASH_LINE.findall(result)]
    wanted = [s for i, s in enumerate(said) if s and s not in said[:i]]
    for s in wanted:
        hit = next((x for x in lines if same_subject(s, x[1])), None)
        if hit:  # (the message's subject, whole where the log cut it; the log's, with a $… in it expanded)
            made.append([hit[0], td.short_text(hit[1] if "$" in s and hit[1][:10] == s[:10] else s, SUBJECT_CHARS)])
    if made or failed or lines or COMMIT_FAILED.search(result):
        return made  # (a log that doesn't show the message: it didn't commit it)
    return [["", td.short_text(s, SUBJECT_CHARS)] for s in wanted]


def result_text(r):
    """A tool result's text."""
    content = r.get("content")
    if isinstance(content, list):
        return "\n".join(c["text"] for c in content if isinstance(c, dict) and isinstance(c.get("text"), str))
    return content if isinstance(content, str) else ""


def take_commits(data, counted, ts, r, said):
    """The commits a git commit's result r says it made, in their hour
    ("gc": [ms, hash or "", subject]); a fork's copy of it counts once."""
    made = commits_made(said, result_text(r), r.get("is_error") is True)
    if made and first_seen(counted, data, ts, "g", r.get("tool_use_id")):
        hour_agg(data, ts)[1].setdefault("gc", []).extend([ts] + m for m in made)


def utc_offset_ms(ts):
    """The local clock's offset from UTC at ts (ms), in ms."""
    try:
        return (time.localtime(ts / 1000).tm_gmtoff or 0) * 1000
    except (AttributeError, OverflowError, OSError, ValueError):
        return 0


def hour_start(ts):
    """When the local clock hour of ts (ms) began, in ms: in a half-hour or
    45-minute time zone (India, Nepal, …) half or three quarters past a UTC
    hour, so its replies count for the day they came on; in a whole-hour one
    the UTC hour's start."""
    offset = utc_offset_ms(ts)
    start = ts - (ts + offset) % HOUR_MS
    if utc_offset_ms(start) != offset:
        # The clock was changed within that hour (summer time by half an
        # hour, Lord Howe Island): the hour began then, found to the second
        lo, hi = start // 1000, -(-ts // 1000)
        while hi - lo > 1:
            mid = (lo + hi) // 2
            if utc_offset_ms(mid * 1000) == offset:
                hi = mid
            else:
                lo = mid
        start = max(start, min(ts, hi * 1000))
    return start


def hour_key(start):
    """A chat's hour as its "hours" key: when it began, in hours since the
    epoch. In a whole-hour time zone a whole number (the UTC hour, as these
    keys always were), in another one a fraction ("490000.5")."""
    return str(start // HOUR_MS) if start % HOUR_MS == 0 else repr(start / HOUR_MS)


def hour_ms(h):
    """When the hour of an "hours" key began (ms); a cache's older keys are
    UTC hours (also in a half-hour time zone: they stay as they were read)."""
    return int(round(float(h) * HOUR_MS))


def hour_agg(data, ts):
    h = hour_key(hour_start(ts))
    agg = data["hours"].get(h)
    if agg is None:
        agg = data["hours"][h] = new_hour()
    return h, agg


def new_hour():
    """A chat's hour: tokens by price key (t), weights (w), 5-minute buckets
    (b), attributions (a), large results (g), reply ids (m), tool calls by
    name (u), lines added and removed by edits (x), edited files (fe),
    compactions (k), cold resumes (c: [ms, price key, 5-minute writes,
    1-hour writes]), the permission prompts you answered (p: [ms, tool,
    what, reason, waited ms, allowed]) and its weight by effort level (e:
    {"xhigh": weight}; what has no level noted isn't in it: an hour read
    before the cache kept them may have none); an hour with commits also
    has them (gc: [ms, hash or "", subject], take_commits)."""
    return {"t": {}, "w": [0] * W_SIZE, "b": {}, "a": {}, "g": {}, "m": [], "u": {}, "x": [0, 0], "fe": [], "k": 0,
            "c": [], "p": [], "e": {}}


def usage_values(u):
    """[input, output, cache read, 5-minute write, 1-hour write, web searches] of a reply's usage."""
    num = lambda v: int(td.number(v) or 0)  # noqa: E731
    write = num(u.get("cache_creation_input_tokens"))
    split = u.get("cache_creation") if isinstance(u.get("cache_creation"), dict) else {}
    hour = min(write, num(split.get("ephemeral_1h_input_tokens")))
    tools = u.get("server_tool_use") if isinstance(u.get("server_tool_use"), dict) else {}
    return [num(u.get("input_tokens")), num(u.get("output_tokens")), num(u.get("cache_read_input_tokens")),
            write - hour, hour, num(tools.get("web_search_requests"))]


def track_context(c, mid, inp, out, read, write, sub):
    """Claude Code's /usage reading of a transcript: how much of a request's
    context the chat had from its start (CLAUDE.md, tools, skills: on for
    every request) and how much is large tool results still in it ->
    (always-on tokens, large-result tokens)."""
    o = read + write + inp
    if mid == c["last"]:
        c["carried"] = max(c["carried"], o + out)
    else:
        if c["last"] is None:
            c["start"] = o - round(c["first"] / 2.5)
        elif o < c["ctx"]:  # (compacted)
            c["large"] = max(0, c["large"] - (c["ctx"] - o))
        else:
            added = min(o - c["carried"], c["pending"] / 2.5)
            if added > USAGE_LARGE_RESULT:
                c["large"] += added
        c["start"] = min(c["start"], o)
        c["last"], c["ctx"], c["carried"], c["pending"] = mid, o, o + out, 0
    on = c["start"] if not sub and c["start"] > USAGE_ALWAYS_ON else 0
    return on, int(c["large"])


def take_reply(e, ts, rec, counted):
    state, data = rec["state"], rec["data"]
    msg = e.get("message") if isinstance(e.get("message"), dict) else {}
    blocks = [c for c in msg.get("content") or [] if isinstance(c, dict)] if isinstance(msg.get("content"), list) else []
    if not rec["sub"]:
        if e.get("isApiErrorMessage") is True:
            text = " ".join(td.message_text(msg).split())
            if text.startswith(td.LIMIT_STARTS) or text.startswith(td.OUT_OF_USAGE):
                data["limits"].append(ts)
                reset = limit_reset(e, text, ts)
                if reset:
                    data.setdefault("limitResets", {})[str(ts)] = reset
        turn_activity(state, ts)
    tools = state["tools"]
    uses = [c for c in blocks if c.get("type") == "tool_use" and isinstance(c.get("id"), str) and isinstance(c.get("name"), str)]
    for c in uses:
        tools[c["id"]] = [ts, c["name"], tool_detail(c["name"], c.get("input"))]
        said = commit_call(c)
        if said is not None:  # (a git commit: what it made comes with its result)
            tools[c["id"]].append(said)
    if len(tools) > TOOLS_KEPT:
        for k in sorted(tools, key=lambda k: tools[k][0])[:len(tools) - TOOLS_KEPT]:
            del tools[k]
    usage, model = msg.get("usage"), msg.get("model")
    if not isinstance(usage, dict) or not isinstance(model, str) or not model or model.startswith("<"):
        return
    vals = usage_values(usage)
    inp, out, read, write = vals[0], vals[1], vals[2], vals[3] + vals[4]
    if not (inp or out or read or write):
        return
    mid = msg.get("id") or e.get("requestId") or e.get("uuid")
    sub = rec["sub"] or e.get("isSidechain") is True
    last = state["msg"]
    if last and last[0] == mid:  # another block of the same reply: its usage again, maybe grown
        track_context(state["ctx"], mid, inp, out, read, write, sub)
        if last[1] is None:
            return  # (a reply counted in another transcript)
        count_tools(rec, last[1], uses)
        delta = [max(0, a - b) for a, b in zip(vals, last[3])]
        if any(delta) and not rec["sub"]:
            turn_tokens(state, last[2], delta)
        if any(delta):
            agg = rec["data"]["hours"].get(last[1])
            if agg is not None:
                t = agg["t"].setdefault(last[2], [0] * 7)
                for i, v in enumerate(delta):
                    t[i] += v
                w = usage_weight(model, delta[0], delta[1], delta[2], delta[3] + delta[4])
                flags = last[4]
                agg["w"][W_ALL] += w
                for flag, i in ((F_SUB, W_SUB), (F_MISS, W_MISS), (F_LONG, W_LONG), (F_MAX, W_MAX), (F_FLOW, W_FLOW)):
                    if flags & flag:
                        agg["w"][i] += w
                agg["b"][last[5]] = agg["b"].get(last[5], 0) + w
                if len(last) > 6 and last[6]:  # (its effort level; one read before the cache kept it: none)
                    levels = agg.setdefault("e", {})
                    levels[last[6]] = levels.get(last[6], 0) + w
            last[3] = [max(a, b) for a, b in zip(vals, last[3])]
        return
    on, large = track_context(state["ctx"], mid, inp, out, read, write, sub)
    if not isinstance(mid, str) or reply_id(mid) in counted:  # counted in another transcript
        state["msg"] = [mid, None]
        return
    counted.add(reply_id(mid))
    if not sub:
        start = state["ctx"]["start"]
        data["startTokens"] = start if data["startTokens"] is None else min(data["startTokens"], start)
    prompt = inp + read + write
    key = price_key(model, usage, prompt)
    h, agg = hour_agg(data, ts)
    agg["m"].append(reply_id(mid))
    t = agg["t"].setdefault(key, [0] * 7)
    for i, v in enumerate(vals):
        t[i] += v
    t[6] += 1
    w = usage_weight(model, inp, out, read, write)
    input_w = w - out * 50 * model_tier(model)
    flags = ((F_SUB if sub else 0) | (F_MISS if inp > USAGE_CACHE_MISS else 0)
             | (F_LONG if prompt > USAGE_LONG_CONTEXT else 0) | (F_MAX if e.get("effort") == "max" else 0)
             | (F_FLOW if rec["flow"] else 0))
    a = agg["w"]
    a[W_ALL] += w
    a[N_ALL] += 1
    if flags & F_SUB:
        a[W_SUB] += w
        a[N_SUB] += 1
    if flags & F_MISS:
        a[W_MISS] += w
        a[N_MISS] += 1
    if flags & F_LONG:
        a[W_LONG] += w
        a[N_LONG] += 1
    if flags & F_MAX:
        a[W_MAX] += w
    if flags & F_FLOW:
        a[W_FLOW] += w
    if on and prompt:
        a[W_ON] += input_w * min(1.0, on / prompt)
    if large and prompt:
        a[W_BIG] += input_w * min(1.0, large / prompt)
    bucket = str((ts - hour_ms(h)) // BUCKET_MS)  # (its 5 minutes in the hour)
    agg["b"][bucket] = agg["b"].get(bucket, 0) + w
    level = effort_of(e)
    if level:
        levels = agg.setdefault("e", {})  # (an hour read before the cache kept them has none)
        levels[level] = levels.get(level, 0) + w
    count_tools(rec, h, uses)
    if not rec["sub"]:
        turn_tokens(state, key, vals)
        # Back after an hour or more: the cache let the chat's context go, and
        # the reply writes it all again (a cold resume)
        if state.get("lastReq") and ts - state["lastReq"] > COLD_MS and vals[3] + vals[4] >= COLD_TOKENS:
            agg["c"].append([ts, key, vals[3], vals[4]])
        state["lastReq"] = ts
    for field, prefix in (("attributionPlugin", "plugin:"), ("attributionMcpServer", "mcp:")):
        if isinstance(e.get(field), str) and 0 < len(e[field]) <= 64:
            agg["a"][prefix + e[field]] = agg["a"].get(prefix + e[field], 0) + w
    agent, skill = e.get("attributionAgent"), e.get("attributionSkill")
    name = (skill or agent) if isinstance(agent, str) and agent else skill
    if isinstance(name, str) and 0 < len(name) <= 64:
        k = ("agent:" if isinstance(agent, str) and agent else "skill:") + name
        agg["a"][k] = agg["a"].get(k, 0) + w
    state["msg"] = [mid, h, key, vals, flags, bucket, level]


def count_tools(rec, h, uses):
    """The tool calls of a reply's block, in its hour: by name, and what the
    edits change (lines, files), once they're carried out (edit_done)."""
    agg = rec["data"]["hours"].get(h)
    if agg is None:
        return
    edits = rec["state"].setdefault("edits", {})   # (a record of an older copy has none)
    for c in uses:
        name = c["name"]
        agg["u"][name] = agg["u"].get(name, 0) + 1
        if name in EDIT_TOOLS:
            edits[c["id"]] = [h, *edit_lines(name, c.get("input")), tool_detail(name, c.get("input"))]
            if len(edits) > TOOLS_KEPT:
                del edits[next(iter(edits))]


def edit_done(rec, tid, done):
    """An edit's result came: what it changed, in its reply's hour (nothing when it was refused or failed)."""
    h, added, removed, path = rec["state"].get("edits", {}).pop(tid, None) or ("", 0, 0, "")
    agg = rec["data"]["hours"].get(h)
    if agg is None or not done:
        return
    agg["x"][0] += added
    agg["x"][1] += removed
    if path and path not in agg["fe"] and len(agg["fe"]) < FILES_KEPT:
        agg["fe"].append(path)


def turn_tokens(state, key, vals):
    """A reply's tokens on the turn going on: its cost, once it ends."""
    turn = state["turn"]
    if turn is None:
        return
    t = turn.setdefault("t", {}).setdefault(key, [0] * 6)
    for i, v in enumerate(vals[:6]):
        t[i] += v


RESULT_FIELD = b'"type":"tool_result"'


def take_user(e, ts, rec, line, counted):
    state, data = rec["state"], rec["data"]
    msg = e.get("message") if isinstance(e.get("message"), dict) else {}
    content = msg.get("content")
    results = [c for c in content if isinstance(c, dict) and c.get("type") == "tool_result"] if isinstance(content, list) else []
    main = not rec["sub"]
    if results:
        at = line.find(RESULT_FIELD)
        end = line.find(b'"toolUseResult":', at)
        size = (end if end > at else len(line)) - at  # (as /usage measures it)
        large = size / 2.5 > USAGE_LARGE_RESULT
        if large:
            state["ctx"]["pending"] += size
        pd = e.get("permissionDecision") if isinstance(e.get("permissionDecision"), dict) else {}
        yours = isinstance(pd.get("source"), str) and pd["source"].startswith("user")
        asked = None
        for tid, done in td.tool_results(e):
            edit_done(rec, tid, done)
        for r in results:
            tool = state["tools"].pop(r.get("tool_use_id"), None) if isinstance(r.get("tool_use_id"), str) else None
            if tool is None:
                continue
            if len(tool) > 3:
                take_commits(data, counted, ts, r, tool[3])
            prompted = yours and tool[1] not in USER_TOOLS  # a permission prompt you answered
            once = (prompted or large) and first_seen(counted, data, ts, "r", r["tool_use_id"])
            if prompted and once:
                reason = pd.get("reasonCode") if isinstance(pd.get("reasonCode"), str) else ""
                hour_agg(data, ts)[1]["p"].append([ts, tool[1], tool[2], reason, max(0, ts - tool[0]),
                                                   1 if pd.get("decision") == "accept" else 0])
            if large and once:
                _, agg = hour_agg(data, ts)
                k = tool[1] + "|" + tool[2]
                g = agg["g"].setdefault(k, [0, 0])
                g[0] += 1
                g[1] = max(g[1], int(size / 2.5))
            if yours or tool[1] in USER_TOOLS:
                asked = tool[0] if asked is None else min(asked, tool[0])
        turn = state["turn"]
        if main and turn is not None:
            if asked is not None and ts - asked > 1000:  # Claude waited for you to allow it, or answer
                note_gap(turn, max(asked, turn["start"]), ts, "y")
                turn["last"] = max(turn["last"], ts)
            else:
                turn_activity(state, ts, "t")
        return
    if state["ctx"]["last"] is None:
        state["ctx"]["first"] += len(line)
    if not main:
        return
    text = td.human_prompt(e)
    turn = state["turn"]
    if text is None:
        if td.message_text(msg).lstrip().startswith("[Request interrupted"):
            if turn is not None:
                turn["stopped"] = ts  # (a turn_duration may still come)
                turn_activity(state, ts)
        else:
            turn_activity(state, ts)
        return
    data["prompts"].append(ts)
    if not data["prompt"]:
        data["prompt"] = td.clean_text(text, 80)
    if turn is not None:
        # Sent while Claude works (it waits in Claude's queue), unless the
        # turn ended without a record of it (stopped, or a version that
        # doesn't write them): then it starts a new turn
        if state["timed"] and "stopped" not in turn and ts - turn["last"] <= IDLE_MS:
            turn_activity(state, ts, "q")
            return
        close_turn(state, data, turn.get("stopped", turn["last"]))
    state["turn"] = {"start": ts, "last": ts, "gaps": []}


# ---------------------------------------------------------------- the cache


def cache_path(cache_root):
    return cache_root / CACHE_FILE


def load_cache(cache_root):
    for name in OLD_CACHE_FILES:  # (read again into the new layout)
        try:
            (cache_root / name).unlink()
        except OSError:
            pass
    data = td.own_json(cache_path(cache_root))
    if not isinstance(data, dict) or not isinstance(data.get("files"), dict):
        return {"files": {}}
    data["files"] = {key: rec for key, rec in data["files"].items() if record_ok(rec)}
    return data


class cache_lock:
    """Holds the cache's lock (another run may be reading the transcripts:
    another widget, the VS Code extension); .held is False when it didn't
    come within LOCK_WAIT_S. Where none can be made (a home folder that can't
    be written to) nothing is kept either: it goes on without."""

    def __init__(self, cache_root):
        self.cache_root = cache_root

    def __enter__(self):
        import fcntl
        self.held, self.fd, waited = True, None, 0.0
        try:
            td.private_dir(self.cache_root)
            state = td.state_dir(self.cache_root)
            td.private_dir(state)
            self.fd = os.open(str(state / CACHE_LOCK), os.O_CREAT | os.O_RDWR, 0o600)
        except OSError:
            return self
        self.held = False
        while True:
            try:
                fcntl.flock(self.fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
                self.held = True
                return self
            except OSError:
                if waited >= LOCK_WAIT_S:
                    return self
                time.sleep(0.2)
                waited += 0.2

    def __exit__(self, *exc):
        if self.fd is not None:
            os.close(self.fd)


def shown_profiles(home, config_dirs, cache_root):
    """(the profiles but those of the accounts you hid, which aren't read
    (talpy_den.shown_profiles); the hidden ones' keys, for chats_between)."""
    every = td.discover_profiles(home, config_dirs)
    profiles = td.shown_profiles(every, cache_root)
    return profiles, frozenset(p.key for p in every if p not in profiles)


def current_first(chats, profiles, home, cache_root):
    """chats (chats_between's), the account each shared one is on now first
    of its "profiles": the one you moved it to, else the one it was used on
    last, as the status lists it (talpy_den.py moved_account, chat_activity);
    an account you hid never. Reads nothing while no chat is shared."""
    shared = {i: c for i, c in chats.items() if len(c["profiles"]) > 1}
    if not shared:
        return chats
    ctx = td.Context(home=home, profiles=profiles, snapshot_root=cache_root / "statusline",
                     moved_accounts=td.load_moved_accounts(cache_root),
                     prompts={p.real: td.last_prompts(td.history_tail(p)) for p in profiles})
    here = {p.key for p in profiles}
    for chat_id, c in shared.items():
        seen = td.chat_activity(chat_id, [], ctx)
        moved = td.moved_account(chat_id, seen, ctx)
        on = {p.key: at for p, at in seen.items()}
        now = moved[0].key if moved else max((k for k in c["profiles"] if k in on), key=lambda k: on[k], default=None)
        c["profiles"].sort(key=lambda k: (k != now, k not in here))
    return chats


def updated_cache(cache_root, profiles, now_ms):
    """The cache with what the transcripts added since; while another run is
    reading them, the cache it writes."""
    with cache_lock(cache_root) as lock:
        cache = load_cache(cache_root)
        if lock.held:
            scan(profiles, cache, now_ms, keep_history(cache_root))
            try:
                td.write_json_atomic(cache_path(cache_root), cache)
            except OSError:
                pass
        return cache


# ---------------------------------------------------------------- the history
# What the cache read stays after Claude Code deletes a chat's transcript,
# so Overall keeps growing; off, only what the transcripts still have is
# kept. One choice for every copy of this file (the widgets, the VS Code
# extension): it's a file next to the cache.


def keep_history(cache_root):
    return td.history_kept(cache_root)


def past_windows(cache_root):
    """How many of the plan's windows that ended talpy_den.py keeps (usage-past.json)."""
    data = td.own_json(cache_root / td.USAGE_PAST_FILE)
    windows = data.get("windows") if isinstance(data, dict) else None
    return len(windows) if isinstance(windows, list) else 0


def forget_past_windows(cache_root):
    """The plan windows that ended (talpy_den.py's usage-past.json) go with
    the history: how many there were."""
    n = past_windows(cache_root)
    try:
        (cache_root / td.USAGE_PAST_FILE).unlink()
    except OSError:
        pass
    return n


def first_activity(cache):
    """When the first chat the cache has began (ms), or None."""
    first = None
    for rec in cache.get("files", {}).values():
        data = rec.get("data") if isinstance(rec, dict) else None
        if not isinstance(data, dict):
            continue
        times = [t[0] for t in data.get("turns", [])[:1]] + data.get("prompts", [])[:1] + [
            hour_ms(h) for h in data.get("hours", {})]
        if times:
            first = min(times) if first is None else min(first, min(times))
    return first


def claude_here(home, cache_root, config_dirs=()):
    """Whether this computer has Claude Code's chats or may have: an account's folder, or a chat the cache read. With
    none, what's said of the history is the other agents' alone."""
    return bool(td.discover_profiles(home, config_dirs) or load_cache(cache_root)["files"])


def history_status(cache_root):
    cache = load_cache(cache_root)
    first = first_activity(cache)
    recs = [rec for rec in cache["files"].values() if isinstance(rec, dict)]
    # (a chat Claude moved to another folder isn't deleted: its transcript is there)
    gone = {r.get("chat") for r in recs if r.get("gone")} - {r.get("chat") for r in recs if not r.get("gone")}
    try:
        size = cache_path(cache_root).stat().st_size
    except OSError:
        size = 0
    return {"ok": True, "keep": keep_history(cache_root),
            "since": date.fromtimestamp(first / 1000).isoformat() if first else None,
            "deletedChats": len(gone), "planWindows": past_windows(cache_root), "sizeKB": size // 1024,
            **turns_status(turns_file(cache_root))}


def set_history(cache_root, keep, claude=True):
    """(ok, message): keep the history or not; off, what only it had goes now. claude: claude_here's word."""
    with cache_lock(cache_root) as lock:
        if not lock.held:
            return False, "The Recap is reading your chats: try again in a moment"
        # (since: the SSH hosts' and containers' plan windows from before then go too, td.follow_history)
        td.write_json_atomic(td.history_file(cache_root), {"keep": bool(keep), "since": int(time.time() * 1000)})
        if keep:
            return True, "The Recap keeps its history"
        windows = forget_past_windows(cache_root)
        others = turns_status(turns_file(cache_root))["agentTurns"]
        forgotten = forget_old_turns(turns_file(cache_root), int(time.time() * 1000))
        cache = load_cache(cache_root)
        files = cache["files"]
        gone = [k for k, rec in files.items() if isinstance(rec, dict) and rec.get("gone")]
        # (in chats, as history_status counts them for the question before:
        # one moved to another folder isn't deleted)
        here = {rec.get("chat") for rec in files.values() if isinstance(rec, dict) and not rec.get("gone")}
        gone_chats = {files[k].get("chat") for k in gone}
        chats = len(gone_chats - here)
        # (a moved chat's tokens are in its old file's record, a reply counting
        # once, in the first transcript read: its files are read again from
        # their start, so it keeps them)
        moved = gone_chats & here
        drop = set(gone) | {k for k, rec in files.items() if isinstance(rec, dict) and rec.get("chat") in moved}
        for k in drop:
            del files[k]
        if drop:
            td.write_json_atomic(cache_path(cache_root), cache)
        forgot = (["%d deleted %s" % (chats, "chat" if chats == 1 else "chats")] if chats else []) + (
            ["your past plan usage"] if windows else []) + (
            ["%d %s%s" % (forgotten, "turn" if forgotten == 1 else "turns", " of agents other than Claude" if claude else "")]
            if forgotten else [])
        counts = "the last %d days of your agents' turns" % TURNS_KEPT_DAYS if not claude else (
            "Claude Code's chats still on this computer" + (", and the last %d days of other agents" % TURNS_KEPT_DAYS if others else ""))
        return True, "The Recap no longer keeps history. It counts " + counts + (" (deleted: %s)" % ", ".join(forgot) if forgot else "")


def forget_history(cache_root, claude=True):
    """(ok, message): the cache deleted; it starts again from the transcripts
    Claude still has. claude: claude_here's word."""
    with cache_lock(cache_root) as lock:
        if not lock.held:
            return False, "The Recap is reading your chats: try again in a moment"
        for name in (CACHE_FILE,) + OLD_CACHE_FILES:
            try:
                (cache_root / name).unlink()
            except OSError:
                pass
        windows = forget_past_windows(cache_root)
        others = turns_status(turns_file(cache_root))["agentTurns"]
        try:
            turns_file(cache_root).unlink()
        except OSError:
            pass
        too = (["your past plan usage"] if windows else []) + (
            ["the turns of agents other than Claude" if claude else "your agents' turns"] if others else [])
        told = "The saved history is deleted" + (", and so %s %s" % ("is" if too == ["your past plan usage"] else "are", " and ".join(too)) if too else "")
        td.write_json_atomic(td.history_file(cache_root), {"keep": keep_history(cache_root), "since": int(time.time() * 1000)})
        return True, told + (". The Recap starts again from Claude Code's chats still on this computer" if claude
                             else ". The Recap starts again with your agents' next turn")


# ---------------------------------------------------------------- the other agents' turns
#
# No other agent's chats are read: the app and VS Code write a line as each of
# their turns ends (turnLog.ts), here, for the chats on the SSH hosts and in
# containers too, by this computer's clock.

AGENT_ID = re.compile(r"acp:[A-Za-z0-9._-]{1,80}")


def turns_file(cache_root):
    return td.state_dir(cache_root) / TURNS_FILE


TURN_END = re.compile(rb',"end":(\d{13})[,}]')  # (no text in a line has it: its quotes are escaped)


def turn_data(path):
    """The file's bytes, its newest TURNS_READ_MAX (none: there's none, or it can't be read)."""
    try:
        with open(str(path), "rb") as f:
            f.seek(max(0, f.seek(0, os.SEEK_END) - TURNS_READ_MAX))
            return f.read()
    except OSError:
        return b""


def turn_lines(data):
    return [text for text in data.decode("utf-8", "replace").split("\n") if text]


NUMBERS = (int, float)  # (never a bool)


def spans_of(value):
    return [[int(w[0]), int(w[1])] for w in value[:GAPS_KEPT]
            if type(w) is list and len(w) == 2 and type(w[0]) in NUMBERS and type(w[1]) in NUMBERS and w[0] < w[1]] \
        if value and type(value) is list else []


def turn_of(t):
    """A parsed line as a turn, its waits and pauses as a turn's gaps, or None
    when it isn't one (or a later version's)."""
    if not isinstance(t, dict) or t.get("v") != 1:
        return None
    start, end, machine, agent, chat, folder = (t.get(k) for k in ("start", "end", "machine", "agent", "chat", "cwd"))
    if type(start) not in NUMBERS or type(end) not in NUMBERS or not 0 < start <= end:
        return None
    if type(machine) is not str or type(chat) is not str or type(folder) is not str or not chat or type(agent) is not str \
            or not AGENT_ID.fullmatch(agent):
        return None
    start, end = int(start), int(end)
    gaps = [[max(a, start), min(b, end), kind] for kind, key in (("y", "waits"), ("p", "pauses")) for a, b in spans_of(t.get(key))
            if b > start and a < end]
    gaps.sort()
    name, title = t.get("name"), t.get("title")
    return {"machine": machine, "agent": agent, "chat": chat, "folder": folder, "start": start, "end": end, "gaps": gaps,
            "agentName": name if name and type(name) is str else agent[4:], "title": title if type(title) is str else "",
            "asked": t.get("asked") is not False}


def parsed_turns(lines):
    """The turns of some lines. A line that isn't one is skipped; one whose
    beginning is another's, cut short (its writer crashed), counts for its
    whole end."""
    try:  # (at once: a tenth of the time)
        return [turn for turn in map(turn_of, json.loads("[" + ",".join(lines) + "]")) if turn]
    except ValueError:
        out = []
    for text in lines:
        for part in (text, text[max(0, text.rfind('{"v":')):]):
            try:
                turn = turn_of(json.loads(part))
            except ValueError:
                continue
            if turn:
                out.append(turn)
            break
    return out


def agent_turns(path, since, until):
    """(the turns of [since, until), when the first one kept began (ms) or None)."""
    data = turn_data(path)
    first, at = None, 0
    while first is None and at < len(data):  # (its first line, unless that one is broken)
        end = data.find(b"\n", at) + 1 or len(data)
        first = next((turn["start"] for turn in parsed_turns(turn_lines(data[at:end]))), None)
        at = end
    if since > 0:  # (from the first line that ended late enough: the lines before it aren't parsed)
        found = next((m for m in TURN_END.finditer(data) if int(m.group(1)) >= since), None)
        data = data[data.rfind(b"\n", 0, found.start()) + 1:] if found else b""
    turns = [t for t in parsed_turns(turn_lines(data)) if t["end"] >= since and t["start"] < until]
    if turns:  # (a first line of a clock that was ahead)
        first = min(first, min(t["start"] for t in turns))
    return turns, first


def add_agents(sources, turns, home):
    """The other agents' turns as chats of their machines' sources, in
    chats_between's shape ("agent": whose; its one account is the agent's id,
    and nothing of tokens, limits or recaps), and each source's agents'
    names. A machine that isn't a source isn't shown: not counted. A folder
    on a host is the project that host's own chats have it in, if one does.
    A chat that is one of Claude's (Claude Code run through ACP: the same id)
    has its turns from its transcript, and is the agent's too."""
    by_host = {src.get("host") or "": src for src in sources}
    roots, projects_there = {}, {}
    for t in turns:
        host = t["machine"]
        src = by_host.get(host)
        if src is None:
            continue
        if "agents" not in src:
            src["agents"] = {}
            projects_there[host] = {c.get("folder"): c.get("project") for c in (src.get("chats") or {}).values() if c.get("project")}
            projects_there[host].update({p: p for p in projects_there[host].values()})
            src["chats"] = dict(src.get("chats") or {})
        claudes = src["chats"].get(t["chat"])
        if claudes is not None:
            if t["agent"] not in claudes["accounts"]:
                src["chats"][t["chat"]] = dict(claudes, accounts=claudes["accounts"] + [t["agent"]])
            continue
        src["agents"][t["agent"]] = t["agentName"]
        c = src["chats"].setdefault(t["agent"] + "|" + t["chat"], {
            "id": t["chat"], "agent": t["agent"], "profiles": [t["agent"]], "accounts": [t["agent"]], "folder": "", "project": "", "name": "",
            "turns": [], "prompts": [], "limits": [], "limitResets": {}, "hours": {}, "startTokens": None, "recaps": [],
            "nextPrompt": None, "review": None})
        c["name"] = t["title"] or c["name"]
        if t["folder"] and t["folder"] != c["folder"]:
            c["folder"] = t["folder"]
            c["project"] = projects_there[host].get(t["folder"], t["folder"]) if host else project_of(t["folder"], home, roots)
        c["turns"].append([t["start"], t["end"], max(0, t["end"] - t["start"] - covered(t["gaps"])), t["gaps"]])
        if t["asked"]:
            c["prompts"].append(t["start"])


def turn_end(line):
    """When a line's turn ended (ms), without parsing it, or None."""
    m = TURN_END.search(line)
    return int(m.group(1)) if m else None


def turns_status(path):
    """How many turns the file has, and how many go with the history off."""
    ends = [int(end) for end in TURN_END.findall(turn_data(path))]
    cutoff = int(time.time() * 1000) - TURNS_KEPT_DAYS * DAY_MS
    return {"agentTurns": len(ends), "oldAgentTurns": sum(1 for end in ends if end < cutoff)}


def same_file(f, path):
    """Whether an open file is still the one at path (not one a rename replaced)."""
    there, own = os.stat(str(path)), os.fstat(f.fileno())
    return (there.st_dev, there.st_ino) == (own.st_dev, own.st_ino)


def forget_old_turns(path, now_ms):
    """With the history off: the turns older than TURNS_KEPT_DAYS go. How many
    went. (Looked at in each run, written once a day at most: only when the
    first line is a day past its time.) A line written as this renames the
    file could be lost: what was added since it was read is copied first."""
    try:
        with open(str(path), "rb") as f:
            end = turn_end(f.readline(1 << 20))
            if end is not None and now_ms - (TURNS_KEPT_DAYS + 1) * DAY_MS <= end <= now_ms:
                return 0
            f.seek(0)
            data = f.read()
            lines = data.split(b"\n")
            cutoff = now_ms - TURNS_KEPT_DAYS * DAY_MS
            ends = [turn_end(text) for text in lines]
            # (what has no time to go by, the last line's end too: a turn being written stays)
            kept = [text for i, (text, end) in enumerate(zip(lines, ends)) if (end >= cutoff if end is not None else i == len(lines) - 1)]
            gone = sum(1 for end in ends if end is not None and end < cutoff)
            if len(kept) == len(lines) or not same_file(f, path):  # (another run, or the app, cut it meanwhile)
                return 0
            td.write_atomic(path, b"\n".join(kept) + f.read(), 0o600)
            return gone
    except OSError:
        return 0


# ---------------------------------------------------------------- one machine's chats of some days


def merge_hour(into, agg):
    for key, t in agg.get("t", {}).items():
        mine = into["t"].setdefault(key, [0] * 7)
        for i, v in enumerate(t[:7]):
            mine[i] += v
    for name, n in agg.get("u", {}).items():
        into["u"][name] = into["u"].get(name, 0) + n
    for i, v in enumerate(agg.get("x", [])[:2]):
        into["x"][i] += v
    into["fe"] += [f for f in agg.get("fe", []) if f not in into["fe"]]
    into["k"] += agg.get("k", 0)
    into["c"] += agg.get("c", [])
    into["p"] += agg.get("p", [])
    if agg.get("gc"):
        into.setdefault("gc", []).extend(agg["gc"])
    for i, v in enumerate(agg.get("w", [])[:W_SIZE]):
        into["w"][i] += v
    for field in ("b", "a", "e"):
        for k, v in agg.get(field, {}).items():
            into[field][k] = into[field].get(k, 0) + v
    for k, (n, size) in agg.get("g", {}).items():
        g = into["g"].setdefault(k, [0, 0])
        g[0] += n
        g[1] = max(g[1], size)


def live_turn(state):
    """The turn going on now, as far as it went: [start, last, work, waits]."""
    turn = state.get("turn") if isinstance(state, dict) else None
    if not isinstance(turn, dict):
        return None
    start, last = turn["start"], turn.get("stopped", turn["last"])
    waits = [[f, t, "y"] for f, t, k in turn.get("gaps", []) if k == "y" and t <= last]
    waits += [[f, t, "p"] for f, t, k in turn.get("gaps", []) if k == "o" and t - f >= SLEEP_MS and t <= last]
    return [start, last, max(0, last - start - covered(waits)), sorted(waits), turn.get("t") or {}]


def account_ids(profiles):
    """{profile key: account id}, [{"id", "name"}] (talpy_den.py's groups)."""
    by_profile, accounts = {}, []
    for gid, members in td.group_profiles(profiles):
        named = next((p for p in members if not p.is_default), members[0])
        aid = td.short_id(gid)
        accounts.append({"id": aid, "name": named.label, "plan": next((p.plan for p in members if p.plan), None)})
        for p in members:
            by_profile[p.key] = aid
    return by_profile, accounts


def project_of(folder, home, roots):
    """The project a chat's folder belongs to: its git repository's folder
    (a chat started in a subfolder counts for it; one in a worktree, for the
    repository it's a worktree of, as Claude's settings and trust do), else
    the folder itself."""
    if folder not in roots:
        try:
            root = td.git_root(Path(folder)) if folder.startswith("/") else None
            root = td.main_repository(root) if root is not None else None
        except OSError:
            root = None
        roots[folder] = str(root) if root is not None and root != home and root.parent != root else folder
    return roots[folder]


def chats_between(cache, profiles, since, until, home, skip=frozenset()):
    """{chat id: {"profiles", "accounts", "folder", "project", "name",
    "turns", "prompts", "limits", "hours", "startTokens", "recaps", "nextPrompt",
    "review"}}: what the cache has of the profiles' chats between since and
    until (ms), with the turns going on. recaps: Claude's recaps of it then,
    and the first one after ([ms, text]), with the first prompt after
    (nextPrompt: which work that one is of, recap_line); review: its last
    edit and the tests after it now, as the Review tab has them ({"editedAt",
    "tests"}, talpy_den.py TestsCache.review), or None.
    skip: the profiles (keys) of the accounts you hid: what the cache has of their chats is left out."""
    by_profile, _ = account_ids(profiles)
    roots = {}
    chats = {}
    for rec in cache.get("files", {}).values():
        data = rec.get("data") if isinstance(rec, dict) else None
        if not isinstance(data, dict):
            continue
        if skip and rec.get("profiles") and all(k in skip for k in rec["profiles"]):
            continue
        c = chats.get(rec["chat"])
        if c is None:
            c = chats[rec["chat"]] = {"profiles": [], "folder": "", "name": "", "turns": [], "prompts": [],
                                      "limits": [], "limitResets": {}, "hours": {}, "startTokens": None,
                                      "recaps": [], "nextPrompt": None, "tests": []}
        for p in rec.get("profiles", []):
            if p not in c["profiles"]:
                c["profiles"].append(p)
        for h, agg in data["hours"].items():
            if since - HOUR_MS < hour_ms(h) <= until:  # (an hour that overlaps [since, until])
                merge_hour(c["hours"].setdefault(h, {k: v for k, v in new_hour().items() if k != "m"}), agg)
        tests = data.get("tests")
        if isinstance(tests, dict) and "editAt" in tests and "run" in tests:  # (the chat's and its subagents')
            c["tests"].append(tests)
        if rec.get("sub"):
            continue
        c["recaps"] += [r for r in data.get("recaps") or () if r[0] >= since]
        later = min((p for p in data["prompts"] if p >= until), default=None)
        if later is not None:
            c["nextPrompt"] = later if c["nextPrompt"] is None else min(c["nextPrompt"], later)
        turns = list(data["turns"])
        live = live_turn(rec.get("state"))
        if live:
            turns.append(live)
        c["turns"] += [t for t in turns if t[1] >= since and t[0] < until]
        c["prompts"] += [p for p in data["prompts"] if since <= p < until]
        c["limits"] += [p for p in data["limits"] if since <= p < until]
        for k, reset in (data.get("limitResets") or {}).items():
            if since <= int(k) < until:
                c["limitResets"][k] = reset
        names = data.get("names") or {}
        c["name"] = next((names[k] for k, _ in td.TITLE_KINDS if names.get(k)), c["name"] or data.get("prompt") or "")
        c["folder"] = c["folder"] or data.get("folder") or ""
        if data.get("startTokens") is not None:
            c["startTokens"] = data["startTokens"] if c["startTokens"] is None else min(c["startTokens"], data["startTokens"])
    for c in chats.values():
        c["accounts"] = sorted({by_profile[p] for p in c["profiles"] if p in by_profile})
        c["project"] = project_of(c["folder"], home, roots) if c["folder"] else ""
        c["turns"] = one_of_each(c["turns"])
        c["prompts"] = sorted(set(c["prompts"]))
        c["limits"] = sorted(set(c["limits"]))
        # (a chat in two transcripts, moved to another folder, has its recaps in both)
        recaps = sorted({r[0]: r for r in c["recaps"]}.values())
        c["recaps"] = [r for r in recaps if r[0] < until] + [r for r in recaps if r[0] >= until][:1]
        tests = c.pop("tests")
        merged = td.merge_tests(tests) if tests else None
        c["review"] = ({"editedAt": merged["editAt"], "tests": merged["run"]}
                       if merged and merged["editAt"] is not None else None)
    return {k: c for k, c in chats.items() if c["turns"] or c["prompts"] or c["hours"]}


def one_of_each(turns):
    """A chat's turns in time order, each once: a chat Claude moved to another
    folder (its transcript went with it) has its old file's record kept as
    history, with the same turns as the new one; the copy that counted the
    tokens is kept (a reply counts once, in the first transcript read)."""
    best = {}
    for t in turns:
        k = (t[0], t[1], t[2])
        if k not in best or (len(t) > 4 and t[4] and not (len(best[k]) > 4 and best[k][4])):
            best[k] = t
    return sorted(best.values(), key=lambda t: (t[0], t[1], t[2]))


# ---------------------------------------------------------------- the recap


def later_by(c, ms):
    """A chat (chats_between's) with every time in it ms later."""
    c = dict(c, turns=[[t[0] + ms, t[1] + ms, t[2], [[f + ms, to + ms, k] for f, to, k in t[3]]] + list(t[4:])
                       for t in c.get("turns", [])],
             prompts=[p + ms for p in c.get("prompts", [])], limits=[p + ms for p in c.get("limits", [])],
             limitResets={str(int(k) + ms): v + ms for k, v in (c.get("limitResets") or {}).items()
                          if str(k).isdigit() and isinstance(v, (int, float))},
             # (its hours too, with the cold resumes, permission prompts and
             # commits in them: their tokens, costs and tools count when its turns do)
             hours={hour_key(hour_ms(h) + ms): dict(agg, **{k: [[e[0] + ms] + list(e[1:]) for e in agg.get(k, [])]
                                                            for k in ("c", "p", "gc")})
                    for h, agg in (c.get("hours") or {}).items()},
             recaps=[[r[0] + ms] + list(r[1:]) for r in c.get("recaps") or []])
    if c.get("nextPrompt"):
        c["nextPrompt"] += ms
    review = c.get("review")
    if isinstance(review, dict):  # (its last edit as this computer's clock had it, as the Review tab's)
        c["review"] = dict(review, editedAt=(review.get("editedAt") or 0) + ms)
        if isinstance(review.get("tests"), dict) and review["tests"].get("at"):
            c["review"]["tests"] = dict(review["tests"], at=review["tests"]["at"] + ms)
    return c


def work_in(turn, lo, hi):
    """(a turn's stretches at work, how long they are in all, its work in [lo, hi))."""
    s, e, work, gaps = turn[:4]
    parts = minus([s, e], gaps)
    length = sum(b - a for a, b in parts) or 1
    return parts, length, work * sum(max(0, min(b, hi) - max(a, lo)) for a, b in parts) / length


def by_agent(chats, lo, hi, sources):
    """Each agent's part of [lo, hi), whichever are picked: [{"id" ("claude":
    Claude Code, all its accounts; "acp:gemini"), "name", "workedMs",
    "prompts"}] of those with something in it, the one that worked most first."""
    names = {aid: name for src in sources for aid, name in (src.get("agents") or {}).items()}
    seen, out = set(), {}
    for c in sorted(chats, key=lambda c: c["key"]):
        whose = c["key"] if c.get("agent") else ""   # (a chat of Claude's on several machines, a fork's copy: once)
        turns = [t for t in c["turns"] if t[1] >= lo and t[0] < hi and first_time(seen, (whose, "turn", t[1], t[2]))]
        prompts = sum(1 for p in c["prompts"] if lo <= p < hi and first_time(seen, (whose, "prompt", p)))
        if turns or prompts:
            aid = c.get("agent") or "claude"
            one = out.setdefault(aid, {"id": aid, "name": names.get(aid, "Claude"), "workedMs": 0, "prompts": 0})
            one["workedMs"] += sum(work_in(t, lo, hi)[2] for t in turns)
            one["prompts"] += prompts
    rows = sorted(out.values(), key=lambda a: (-a["workedMs"], a["name"]))
    return [dict(a, workedMs=int(a["workedMs"])) for a in rows]


def most_worked(rows, n, agents):
    """The n rows (chats, projects) with the most work, and of each agent (agents: a row's) with none among them its
    first one after those: a few minutes of one show beside hours of another."""
    rows = sorted(rows, key=lambda r: (-r["workedMs"], -(r["cost"] or 0)))
    top = rows[:n]
    known = set().union(*map(agents, top))
    for row in rows[n:]:
        if not known.issuperset(agents(row)):
            known.update(agents(row))
            top.append(row)
    return top


def agent_of_row(row):
    return {row.get("agent") or "claude"}


def agents_of_project(f):
    return {a if a.startswith("acp:") else "claude" for a in f["accounts"]}


def once_each(chats, elsewhere):
    """recap's two lists with a chat of Claude's that several machines have
    (they share a home folder: a container that has yours, the login nodes of
    a cluster) once: on this computer when it has it, else on the first of
    them, with what each of them read of it. Of one shown, elsewhere keeps
    only the hours it alone has."""
    first, known, once, rest = {}, {}, [], []
    for c in sorted(chats, key=lambda c: c["host"] != ""):
        if c.get("agent") or c["id"] not in first:
            once.append(c)
            if not c.get("agent"):
                first[c["id"]] = c
        else:
            join_chat(first[c["id"]], c)
    for c in elsewhere:
        one = c if c.get("agent") else first.setdefault(c["id"], c)
        if one is not c:
            mine = known.setdefault(c["id"], dict(one["hours"]))
            c = dict(c, hours=hours_apart(by_clock_of(one, c)["hours"], mine))
            mine.update(c["hours"])
        rest.append(c)
    return once, rest


def by_clock_of(one, c):
    """c, a chat of another machine's, with its times as one's machine has
    them (each was moved to this computer's clock by its own: host_chats)."""
    return c if c["shift"] == one["shift"] else later_by(c, one["shift"] - c["shift"])


def hours_apart(hours, known):
    """Of a chat's hours, those that no hour of known overlaps (two machines'
    time zones may begin theirs at different minutes)."""
    times = [hour_ms(h) for h in known]
    return {h: agg for h, agg in hours.items() if h not in known and not any(abs(hour_ms(h) - t) < HOUR_MS for t in times)}


def join_chat(c, other):
    """Add to a chat what another machine read of it (its list may be newer,
    or the chat went on there): each turn, prompt and hour once."""
    other = by_clock_of(c, other)
    turns = {t[0]: t for t in c["turns"]}
    for t in other["turns"]:
        if t[0] not in turns or t[1] > turns[t[0]][1]:
            turns[t[0]] = t
    c["turns"] = sorted(turns.values(), key=lambda t: (t[0], t[1], t[2]))
    for k in ("prompts", "limits"):
        c[k] = sorted(set(c[k]) | set(other[k]))
    hours = dict(hours_apart(other["hours"], c["hours"]), **c["hours"])
    for h, agg in c["hours"].items():
        there = other["hours"].get(h)
        if there and sum(t[6] for t in there["t"].values()) > sum(t[6] for t in agg["t"].values()):
            hours[h] = there
    c["hours"] = hours
    c["limitResets"] = {**(other.get("limitResets") or {}), **(c.get("limitResets") or {})}
    c["recaps"] = sorted({r[0]: r for r in (other.get("recaps") or []) + (c.get("recaps") or [])}.values())
    for k in ("nextPrompt", "startTokens"):
        c[k] = min((x[k] for x in (c, other) if x.get(k) is not None), default=None)
    c["review"] = max((x["review"] for x in (c, other) if x.get("review")), key=lambda r: r.get("editedAt") or 0, default=None)
    c["accounts"] = sorted(set(c["accounts"]) | set(other["accounts"]))
    for k in ("name", "folder", "project"):
        c[k] = c.get(k) or other.get(k) or ""


def midnight(day):
    """Local midnight starting day (a date), in ms."""
    return int(time.mktime(day.timetuple()) * 1000)


def same_time(day, now_ms):
    """now_ms's time of day on day (a date), in ms (by that day's clock):
    where a period still going on cuts the ones it's compared with."""
    t = time.localtime(now_ms / 1000)
    return int(time.mktime((day.year, day.month, day.day, t.tm_hour, t.tm_min, t.tm_sec, 0, 0, -1)) * 1000)


def week_days(back, now_ms):
    """The 7 days ending today, back weeks before: [(day, start ms, end ms)]."""
    return span_days("week", back, now_ms)


def span_days(span, back, now_ms, first_ms=None):
    """The days a span shows: day: the one back days before today; week:
    the 7 ending today, back weeks before; month: the 30 ending today, back
    times 30 days before; all: from the first one with a chat (first_ms) to
    today. [(day, start ms, end ms)]"""
    today = date.fromtimestamp(now_ms / 1000)
    if span == "all":
        first = date.fromtimestamp(first_ms / 1000) if first_ms else today
        days = [first + timedelta(days=i) for i in range(max(1, (today - first).days + 1))]
    else:
        n = SPAN_DAYS.get(span, 7)
        end = today - timedelta(days=n * back)
        days = [end - timedelta(days=i) for i in range(n - 1, -1, -1)]
    return [(d.isoformat(), midnight(d), midnight(d + timedelta(days=1))) for d in days]


def span_since(span, back, now_ms, first_ms=None):
    """Where a span's chats start to matter: its days, the period before (the
    comparison) and the trend lines' periods."""
    first_day = date.fromisoformat(span_days(span, back, now_ms, first_ms)[0][0])
    if span == "all":
        return 0
    return midnight(first_day - timedelta(days=SPAN_DAYS.get(span, 7) * (TREND_WEEKS - 1)))


def back_max(span, now_ms, first_ms):
    """How far back a span can step: to the day, the 7 or the 30 days with the first chat."""
    if span == "all" or not first_ms:
        return 0
    days = (date.fromtimestamp(now_ms / 1000) - date.fromtimestamp(first_ms / 1000)).days
    return max(0, days // SPAN_DAYS.get(span, 7))


def merged(intervals, join=0):
    """Sorted intervals [[start, end], ...] joined where they overlap (or come within join)."""
    out = []
    for s, e in sorted([i[0], i[1]] for i in intervals if i[1] > i[0]):
        if out and s <= out[-1][1] + join:
            out[-1][1] = max(out[-1][1], e)
        else:
            out.append([s, e])
    return out


def covered(intervals):
    return sum(e - s for s, e in merged(intervals))


def clipped(intervals, start, end):
    return [[max(s, start), min(e, end)] + list(rest) for s, e, *rest in intervals if e > start and s < end]


LANES_MAX = 24


def day_lanes(chats, lo, hi, home):
    """The Day view's lanes: one for each chat that did something in [lo, hi)
    (oldest first), its stretches [from, to, kind]: w = Claude worked, y =
    waited for you (a permission, a question), p = paused (asleep, a usage
    limit); between its turns it was your turn. With how long it worked and
    waited."""
    lanes = []
    for c in chats:
        parts = []
        for turn in c["turns"]:
            s, e, _, gaps = turn[:4]
            if e < lo or s >= hi:
                continue
            for a, b in minus([s, e], gaps):
                parts.append([a, b, "w"])
            parts += [[f, t, kind] for f, t, kind in gaps]
        parts = [[max(a, lo), min(b, hi), k] for a, b, k in parts if b > lo and a < hi and min(b, hi) - max(a, lo) >= 1000]
        if not parts:
            continue
        parts.sort()
        lanes.append({"key": c["key"], "id": c["id"], "host": c["host"], "name": chat_label(c) or c["id"][:8],
                      "profileDir": c["profiles"][0] if c.get("profiles") else "",
                      "project": project_name(c["folder"], home) if c.get("folder") else "",
                      "parts": parts, "workedMs": sum(b - a for a, b, k in parts if k == "w"),
                      "waitedMs": sum(b - a for a, b, k in parts if k == "y"), **({"agent": c["agent"]} if c.get("agent") else {})})
    lanes.sort(key=lambda l: l["parts"][0][0])
    if len(lanes) > LANES_MAX:   # (the busiest, in the order they began)
        busiest = sorted(lanes, key=lambda l: -(l["workedMs"] + l["waitedMs"]))
        keep = {id(l) for l in busiest[:LANES_MAX]}
        known = {l.get("agent") for l in busiest[:LANES_MAX]}
        for l in busiest[LANES_MAX:]:   # (and one of each agent that has none among them: most_worked)
            if l.get("agent") not in known:
                known.add(l.get("agent"))
                keep.add(id(l))
        lanes = [l for l in lanes if id(l) in keep]
    return lanes


def minus(span, holes):
    """span [start, end] without the holes: the stretches left."""
    if not holes:
        return [[span[0], span[1]]] if span[0] < span[1] else []
    out, at = [], span[0]
    for s, e in merged([h[:2] for h in holes]):
        if e <= at or s >= span[1]:
            continue
        if s > at:
            out.append([at, min(s, span[1])])
        at = max(at, e)
    if at < span[1]:
        out.append([at, span[1]])
    return out


def free_of(spans, holes):
    """Sorted spans that don't overlap, each without the holes (minus): the
    holes merged once for all of them."""
    holes, out, at = merged(holes), [], 0
    for span in spans:
        while at < len(holes) and holes[at][1] <= span[0]:
            at += 1
        end = at
        while end < len(holes) and holes[end][0] < span[1]:
            end += 1
        out += minus(span, holes[at:end])
    return out


def at_once(stretches):
    """Stretches [[start, end, chat], ...] of several chats -> [[start, end,
    how many at once]], where at least one goes on."""
    points = sorted([(s, 1, c) for s, e, c in stretches] + [(e, -1, c) for s, e, c in stretches])
    out, running, at = [], {}, None
    for t, step, chat in points:
        if running and at is not None and t > at:
            n = len(running)
            if out and out[-1][1] == at and out[-1][2] == n:
                out[-1][1] = t
            else:
                out.append([at, t, n])
        running[chat] = running.get(chat, 0) + step
        if running[chat] <= 0:
            del running[chat]
        at = t
    return out


def your_time(prompts, handovers):
    """When you were at it: from each prompt back to the last thing before it
    and from each thing Claude gave you (a finished turn, a question) on to
    your next prompt or answer, where the gap is under IDLE_MS, and the minute
    you spent writing each prompt. prompts and answers are yours; handovers
    (a turn's end, Claude asking) are Claude's."""
    events = sorted([(t, 1) for t in prompts] + [(t, 0) for t in handovers])
    spans = [[t - PROMPT_LEAD_MS, t] for t, yours in events if yours]
    for (a, a_yours), (b, b_yours) in zip(events, events[1:]):
        if (a_yours or b_yours) and 0 < b - a <= IDLE_MS:
            spans.append([a, b])
    return merged(spans)


def by_row(stretches, rows):
    """The stretches [start, end, ...] that touch each of rows (span_days'
    days or 7 days, oldest or newest first, none missing between), in their
    order: a year's rows don't each go through a year's turns."""
    out = [[] for _ in rows]
    order = sorted(range(len(rows)), key=lambda i: rows[i][1])
    starts = [rows[i][1] for i in order]
    for s in stretches:
        for at in range(max(0, bisect.bisect_right(starts, s[0]) - 1), len(order)):
            if starts[at] >= s[1]:
                break
            if s[0] < rows[order[at]][2]:
                out[order[at]].append(s)
    return out


def overlap(intervals, start, end):
    return sum(max(0, min(e, end) - max(s, start)) for s, e, *_ in intervals)


def first_time(seen, key):
    if key in seen:
        return False
    seen.add(key)
    return True


def chat_label(chat):
    return chat["name"] or (os.path.basename(chat["folder"].rstrip("/")) if chat["folder"] else "")


def day_of(starts, ms):
    """Index of the day (by their start ms) holding ms, or None."""
    for i in range(len(starts) - 1, -1, -1):
        if ms >= starts[i]:
            return i if i < len(starts) - 1 else None
    return None


def recap(sources, back, account, now_ms, home, usage=None, added=(), span="week", first_ms=None, readings=None,
          machine=None, not_here=False, others_from=None):
    """The Recap tab: sources = [{"host", "chats" (chats_between), "accounts",
    "agents" ({id: name}, the other agents' with chats there: add_agents)}];
    account: one account's chats alone ("": all), or several ids (any of
    them); others_from: when the other agents' turns began to be kept (ms);
    machine: one machine's chats alone ("" this computer's, else an SSH host's
    or container's; None: every source's), the others' amounts still counted
    in each account's, so a share of an account's week stays that account's;
    not_here (with machine None): every source's but this computer's, which
    counts as another machine's (its Hide This Computer);
    usage: this computer's plan windows now (plan_windows); added: the rules
    this tab added (to undo them); span: day, week, month or all (span_days), with
    first_ms when the first chat began (how far back it goes); readings: the
    readings of this computer's accounts' plan windows kept (limit_readings
    without the snapshots), for Your plan and the shares of the week."""
    days = span_days(span, back, now_ms, first_ms)
    starts = [d[1] for d in days] + [days[-1][2]]
    w0, w1 = starts[0], min(starts[-1], now_ms)
    first_day = date.fromisoformat(days[0][0])
    step = SPAN_DAYS.get(span, 7)  # (days a period has: the one before and the trend's)
    p0 = midnight(first_day - timedelta(days=step))
    # Today isn't over: the periods before count up to this time of their
    # last day, or every number would look down until midnight
    going_on = w1 < starts[-1] and span != "all"
    today = date.fromtimestamp(w1 / 1000)

    def until(k):
        """Where the period k before this one ends, as it's compared."""
        hi = midnight(first_day - timedelta(days=step * (k - 1)))
        return min(hi, same_time(today - timedelta(days=step * k), w1)) if going_on else hi

    # What the Recap has goes back to the first chat's day: a period that
    # begins before it (even by a day) isn't known whole, so it isn't compared
    kept_from = midnight(date.fromtimestamp(first_ms / 1000)) if first_ms else None

    def kept(lo):
        return kept_from is not None and lo >= kept_from

    asked = frozenset([account] if isinstance(account, str) else account) - {""}
    machines = None if machine is None else frozenset([machine] if isinstance(machine, str) else machine)
    chats, accounts, elsewhere, unpicked = [], {}, [], []   # (unpicked: of the machines shown, but not of an account asked for)
    for src in sources:
        host = src.get("host") or ""
        left_out = not_here and machine is None and not host
        # (this computer hidden: its accounts aren't listed, unless a host has them too)
        if not left_out:
            for a in src.get("accounts") or []:
                accounts.setdefault(a["id"], dict(a, hosts=[]))["hosts"].append(host)
        for cid, c in (src.get("chats") or {}).items():
            here = not left_out and (machines is None or host in machines)
            picked = not asked or asked.intersection(c.get("accounts", []))
            if here or picked:
                (chats if here and picked else elsewhere if picked else unpicked).append(
                    dict(c, id=c.get("id", cid), host=host, key=host + "|" + cid, shift=src.get("shift") or 0))
    parts_of = by_agent(chats + unpicked, w0, w1, sources) if others_from is not None else None
    chats, elsewhere = once_each(chats, elsewhere)
    # A turn, prompt or limit two transcripts both have (a fork's copy, a
    # chat written to two folders for a while) counts once, in the first
    chats.sort(key=lambda c: c["key"])
    seen = set()
    for c in chats:
        whose = c["key"] if c.get("agent") else c["host"]
        c["turns"] = [t for t in c["turns"] if first_time(seen, (whose, "turn", t[1], t[2]))]
        c["prompts"] = [p for p in c["prompts"] if first_time(seen, (whose, "prompt", p))]
        c["limits"] = [p for p in c["limits"] if first_time(seen, (c["host"], "limit", p))]
    claudes = [c for c in chats if not c.get("agent")]  # (what's about the plan, tokens and commits is these' alone)

    def there(c, lo, hi):
        """Whether the chat did something in [lo, hi)."""
        return any(t[1] >= lo and t[0] < hi for t in c["turns"]) or any(lo <= p < hi for p in c["prompts"]) or any(
            lo <= hour_ms(h) < hi for h in c["hours"])

    others_in = [c for c in chats if c.get("agent") and there(c, w0, w1)]
    claude_in = any(there(c, w0, w1) for c in claudes)
    for src in sources:
        for aid, name in (src.get("agents") or {}).items():
            if any(c["agent"] == aid and c["host"] == (src.get("host") or "") for c in others_in):
                accounts.setdefault(aid, {"id": aid, "name": name, "agent": True, "plan": None, "hosts": []})["hosts"].append(src.get("host") or "")

    def told(numbers, lo):
        """A period before's numbers, as these days are compared with them:
        what every agent has isn't known for one that began before the other
        agents' turns were kept, while these days count some."""
        if others_in and lo < midnight(date.fromtimestamp((others_from or 0) / 1000)):
            numbers.update(dict.fromkeys(("youMs", "workedMs", "busyMs", "waitMs", "prompts")))
        return numbers

    def period(lo, hi, full, chats=chats):
        """The numbers of [lo, hi): full = with the timeline and the lists."""
        stretches, waits, handovers, answers, turns, limits = [], [], [], [], 0, []
        worked = {}
        near = lo - IDLE_MS  # (what came just before still joins your time at the start)
        for c in chats:
            for turn in c["turns"]:
                s, e, work, gaps = turn[:4]
                if e < near or s >= hi:
                    continue
                parts, length, inside = work_in(turn, lo, hi)
                worked[c["key"]] = worked.get(c["key"], 0) + inside
                stretches += [[a, b, c["key"], work / length] for a, b in parts]
                for f, t, kind in gaps:
                    if kind == "y":
                        waits.append([f, t])
                        handovers.append(f)
                        answers.append(t)
                handovers.append(e)
                if lo <= e < hi:
                    turns += 1
            resets = c.get("limitResets") or {}
            limits += [(",".join(c["accounts"]) or c["key"], t, resets.get(str(t)), c["key"]) for t in c["limits"] if lo <= t < hi]
        prompts = [p for c in chats for p in c["prompts"] if near <= p < hi]
        yours = clipped(your_time(prompts + answers, handovers), lo, hi)
        own_prompts = sum(1 for p in prompts if p >= lo)
        cost, tokens = 0.0, dict.fromkeys(USAGE_KEYS, 0)
        for c in chats:
            for h, agg in c["hours"].items():
                if lo <= hour_ms(h) < hi:
                    for key, t in agg["t"].items():
                        cost += request_cost(key, t)
                        for i, name in enumerate(USAGE_KEYS):
                            tokens[name] += t[i]
        out = {"youMs": int(covered(yours)), "workedMs": int(sum(worked.values())),
               "busyMs": int(covered([s[:2] for s in clipped(stretches, lo, hi)])),
               "waitMs": int(covered(clipped(waits, lo, hi))), "prompts": own_prompts, "cost": round(cost, 4),
               "tokenTotal": sum(tokens[name] for name in USAGE_KEYS[:TOKEN_KINDS])}
        if not full:
            return out
        ran_out, stopped = plan_run_outs(limits)
        out.update(turns=turns, limits=ran_out, limitStops=stopped, tokens=tokens,
                   chats=sum(1 for c in chats if worked.get(c["key"]) or any(lo <= p < hi for p in c["prompts"])
                             or any(lo <= hour_ms(h) < hi for h in c["hours"])))
        return out, {"stretches": stretches, "waits": waits, "yours": yours, "worked": worked}

    total, parts = period(w0, w1, True)
    # (everything has nothing before it; one the Recap doesn't have whole: none)
    previous = told(period(p0, until(1), False), p0) if span != "all" and kept(p0) else None
    running = at_once([s[:3] for s in clipped(parts["stretches"], w0, w1)])

    # The days or weeks before, for the trend lines (oldest first, these
    # last); one that begins before the first chat's day is unknown (null)
    trend = []
    if span != "all":
        for k in range(TREND_WEEKS - 1, 0, -1):
            lo, hi = midnight(first_day - timedelta(days=step * k)), until(k)
            trend.append(dict(told(period(lo, hi, False), lo), start=lo) if kept(lo) else None)
        trend.append({key: total[key] for key in ("youMs", "workedMs", "busyMs", "waitMs", "prompts", "cost", "tokenTotal")})
        trend[-1]["start"] = w0
    trend_now = trend[-1] if trend else {}

    # Your plan: the readings kept of this computer's accounts' windows say
    # how much of each one's week these days used (only where they cover
    # them whole: week_used), so a day's share of it (from the readings), a
    # project's or a chat's (its part of the amount: week_shares)
    readings = readings or {}
    shown = [a for a in accounts.values() if not a.get("agent") and (not asked or a["id"] in asked)]
    rises = {a["id"]: account_rises(readings[a["id"]]) for a in shown if a["id"] in readings}
    week_used = {aid: risen(r["seven_day"][1], w0, w1) for aid, r in rises.items()
                 if "seven_day" in r and r["seven_day"][0] <= w0}

    # The timeline, a day per row, with each day's chats (to unfold) and the
    # moments a usage limit stopped one; for a month and everything, a row
    # per 7 days (newest first, ending today; the oldest only from the span's
    # first day, so its days say how short it is) with their numbers
    hits = sorted({t for c in chats for t in c["limits"] if w0 <= t < w1})
    day_rows, row_days = [], days
    by_week = span in WEEK_ROWS
    if by_week:
        row_days = []
        first = date.fromisoformat(days[0][0])
        end = date.fromisoformat(days[-1][0])
        while end >= first:
            start = max(first, end - timedelta(days=6))
            row_days.append((start.isoformat(), midnight(start), midnight(end + timedelta(days=1))))
            end = start - timedelta(days=1)
    # (what each row looks at: the stretches that touch it, and of the other agents' chats those with something in it)
    stretches_in = by_row(parts["stretches"], row_days)
    waits_in, yours_in, running_in = (by_row(x, row_days) for x in (parts["waits"], parts["yours"], running))
    chats_in = [{key for _, _, key in rows} for rows in by_row(
        [[t[0], t[1] + 1, c["key"]] for c in others_in for t in c["turns"]] + [[p, p + 1, c["key"]] for c in others_in for p in c["prompts"]], row_days)]
    for i, (day, ds, row_end) in enumerate(row_days):
        if ds >= now_ms:
            break
        de = min(row_end, now_ms)
        row_chats = [c for c in chats if not c.get("agent") or c["key"] in chats_in[i]]
        work = [[s, e, n] for s, e, n in clipped(running_in[i], ds, de)]
        row = {"day": day, "start": ds, "end": row_end,
               "you": [s[:2] for s in merged(clipped(yours_in[i], ds, de), JOIN_MS)],
               "work": join_running(work),
               # (only while no chat worked: then Claude was idle, waiting for you)
               # (a row of 7 days draws none)
               "wait": [] if by_week else free_of(merged(clipped(waits_in[i], ds, de), JOIN_MS), work),
               "limits": [t for t in hits if ds <= t < de]}
        row["youMs"] = int(overlap(yours_in[i], ds, de))
        row["busyMs"] = int(overlap(work, ds, de))
        row["workedMs"] = int(sum(w * max(0, min(b, de) - max(a, ds)) for a, b, _, w in stretches_in[i]))
        row["waitMs"] = int(covered(clipped(waits_in[i], ds, de)))
        row["prompts"] = sum(1 for c in row_chats for p in c["prompts"] if ds <= p < de)
        used = [(k, t) for c in claudes for h, a in c["hours"].items() if ds <= hour_ms(h) < de for k, t in a["t"].items()]
        row["cost"] = round(sum(request_cost(k, t) for k, t in used), 4)
        row["tokenTotal"] = sum(sum(t[:TOKEN_KINDS]) for _, t in used)
        row["chats"] = chats_of(row_chats, stretches_in[i], ds, de, home)
        if chats_in[i]:  # (other agents worked in it; alone, it has no amount)
            row["others"] = True
            if not any(there(c, ds, de) for c in claudes):
                row["cost"] = row["tokenTotal"] = None
        # (how much of each account's week it used, as its readings rose then: every machine's, so not for one
        # machine's, nor for every machine's but this computer's)
        row["weekShare"] = [{"account": aid, "pct": pct} for aid, r in sorted(rises.items())
                            if "seven_day" in r and r["seven_day"][0] <= ds
                            for pct in [round(risen(r["seven_day"][1], ds, de), 1)] if pct > 0] \
            if machine is None and not not_here else []
        if by_week:  # (a row's numbers and chats: no 24 hours to draw)
            row.update(to=(date.fromtimestamp(row_end / 1000) - timedelta(days=1)).isoformat(), you=[], work=[], wait=[])
        day_rows.append(row)

    # What got done, by project (with their chats: what each got done), and by model
    folders, models, guessed = {}, {}, set()
    chat_rows, acct_cost, shares_of = [], {}, []
    for c in elsewhere:   # (one machine's shown: the others' amounts are still each account's, for its shares)
        cost = sum(request_cost(key, t) for h, agg in c["hours"].items() if w0 <= hour_ms(h) < w1 for key, t in agg["t"].items())
        for a in c["accounts"]:
            acct_cost[a] = acct_cost.get(a, 0.0) + cost
    for c in chats:
        cost = 0.0
        for h, agg in c["hours"].items():
            if w0 <= hour_ms(h) < w1:
                for key, t in agg["t"].items():
                    cost += request_cost(key, t)
                    model = key.partition("|")[0]
                    label = model_label(key)
                    m = models.setdefault(label, {"model": label, "cost": 0.0, "tokens": 0, "requests": 0, "guessed": False})
                    m["cost"] += request_cost(key, t)
                    m["tokens"] += sum(t[:5])
                    m["requests"] += t[6]
                    if prices_of(key)[1]:  # (no list price: its family's newest model's, or none)
                        guessed.add(label)
                        as_model = price_model(model)[0]
                        m.update(guessed=True, pricedAs=td.model_label("claude-" + as_model) or as_model if as_model else None)
        work = parts["worked"].get(c["key"], 0)
        prompts = sum(1 for p in c["prompts"] if w0 <= p < w1)
        for a in c["accounts"]:  # (each account's amount: a chat on two counts on each, as the account picked does)
            acct_cost[a] = acct_cost.get(a, 0.0) + cost
        if work < 60_000 and cost < 0.01 and not (c.get("agent") and prompts):
            continue  # (nothing worth a line; another agent's has no amount to tell by: one you wrote to has one)
        folder = c.get("project") or c["folder"] or ""
        fkey = c["host"] + "|" + folder
        f = folders.setdefault(fkey, {"name": project_name(folder, home), "path": td.short_path(folder, home) if not c["host"] else folder,
                                      "folder": folder, "host": c["host"], "workedMs": 0, "cost": 0.0, "prompts": 0, "chats": [],
                                      "commitCount": set(), "files": set(), "linesAdded": 0, "linesRemoved": 0,
                                      "accounts": set(), "acost": {}})
        done, files, commits = chat_done(c, w0, w1)
        row = dict(chat_row(c, home, work, cost, prompts), **done)
        shares_of.append((row, c["accounts"], cost))
        f["accounts"].update(c["accounts"])
        for a in c["accounts"]:
            f["acost"][a] = f["acost"].get(a, 0.0) + cost
        if c.get("agent"):
            f["others"] = True
        else:
            f["claude"] = True
        f["workedMs"] += work
        f["cost"] += cost
        f["prompts"] += prompts
        f["files"] |= files
        f["commitCount"] |= commits
        f["linesAdded"] += done["linesAdded"]
        f["linesRemoved"] += done["linesRemoved"]
        f["chats"].append(row)
        chat_rows.append(row)
    # The Day's lanes, each with its chat's numbers at its end (what Claude
    # worked on it, by its own count, and its cost), as What got done has them
    lanes = day_lanes(chats, w0, w1, home) if span == "day" else []
    if lanes:
        rows = {(r["host"], r.get("agent"), r["chatId"]): r for r in chat_rows}
        for lane in lanes:
            row = rows.get((lane["host"], lane.get("agent"), lane["id"]))
            lane["claudeMs"], lane["cost"] = (row["workedMs"], row["cost"]) if row else (0, None if lane.get("agent") else 0.0)
    for row, accts, cost in shares_of:
        row["weekShare"] = week_shares({a: cost for a in accts}, acct_cost, week_used)
    for f in folders.values():
        f["workedMs"] = int(f["workedMs"])
        f["cost"] = round(f["cost"], 4) if f.pop("claude", False) else None
        f["commitCount"], f["files"] = len(f["commitCount"]), len(f["files"])
        # (its share of each account's week; accounts: whose they are, for the ones with no share said why)
        f["weekShare"] = week_shares(f.pop("acost"), acct_cost, week_used)
        f["accounts"] = sorted(f["accounts"])
        f["chatCount"] = len(f["chats"])
        f["chats"] = most_worked(f["chats"], TOP_DAY_CHATS, agent_of_row)
    # Where the usage went: by model (at API prices), then weighed as /usage
    # weighs it (subagents, over 150k of context, effort levels), each with
    # its share in the period before when that's compared
    b0, b1 = p0, until(1)
    models_then = model_costs(chats, b0, b1) if previous is not None else None
    for m in models.values():
        m["cost"] = round(m["cost"], 4)
        m["share"] = round(m["cost"] / total["cost"], 4) if total["cost"] else 0
        m["before"] = (round(models_then.get(m["model"], 0) / previous["cost"], 4) if previous["cost"] else 0) \
            if models_then is not None else None
    weighed = weigh(claudes, w0, w1)
    weighed_then = weigh(claudes, b0, b1) if previous is not None else None
    spend = spending(chats, w0, w1, home)
    cold_then = spending(chats, b0, b1, home)["cold"] if previous is not None else None
    # Your plan: a line per account with something in these days (or its
    # windows now, today), this computer's with what its readings say
    plan_now = [p for p in usage or [] if not asked or p["account"] in asked] if back == 0 and span == "day" else []
    by_key = {c["key"]: c for c in claudes}
    plan_lines = []
    for a in sorted(shown, key=lambda a: a["name"]):
        u = plan_use(a, by_key, rises.get(a["id"]), readings.get(a["id"]) or {}, w0, w1, now_ms)
        if acct_cost.get(a["id"]) or u["ranOut"] or any(u["weeks"].values()) or any(p["account"] == a["id"] for p in plan_now):
            plan_lines.append(u)
    # Tips need something to stand on: under TIPS_MIN_PROMPTS prompts and
    # TIPS_MIN_WORK_MS of Claude's work, a share of the usage says little
    own, own_waits = total, parts["waits"]
    if others_in:
        own, own_parts = period(w0, w1, True, claudes)
        own_waits = own_parts["waits"]
        if not claude_in:  # (nothing here can tell what the others used)
            total["cost"] = total["tokenTotal"] = trend_now["cost"] = trend_now["tokenTotal"] = None
    too_little = own["prompts"] < TIPS_MIN_PROMPTS and own["workedMs"] < TIPS_MIN_WORK_MS

    return {
        "ok": True,
        "generatedAt": now_ms,
        "span": span,
        "back": back,
        "backMax": back_max(span, now_ms, first_ms),
        "first": date.fromtimestamp(first_ms / 1000).isoformat() if first_ms else None,
        "account": next(iter(asked)) if len(asked) == 1 else "",
        "accounts": sorted(accounts.values(), key=lambda a: a["name"]),
        "from": days[0][0],
        "to": days[-1][0],
        "days": day_rows,
        "sum": total,
        "previous": previous,
        # (false: the period before begins before the Recap's first chat's day, so previous is null)
        "beforeKept": span != "all" and kept(p0),
        "sameTime": going_on,  # (previous and the trend's are up to this time of day)
        "trend": trend,
        # (What got done: each with its chats, what each got done: chat_done)
        "projects": most_worked(folders.values(), TOP_PROJECTS, agents_of_project),
        "models": sorted(models.values(), key=lambda m: -m["cost"]),
        "spend": spend,
        "work": claude_did(claudes, w0, w1),
        "workBefore": claude_did(claudes, p0, until(1)) if previous is not None else None,  # (the period before's)
        "plan": plan_now,
        "planUse": plan_lines,  # (Your plan: plan_use, an account each)
        "prompts": permission_prompts(claudes, w0, w1, home, added),
        # (where the usage went, weighed as /usage weighs it: usage_mix)
        "usageMix": usage_mix(weighed, weighed_then),
        "tips": [] if too_little else tips(
            claudes, w0, w1, own, own_waits, spend["cold"], home, weighed,
            {"weighed": weighed_then, "cold": round(100 * cold_then["cost"] / previous["cost"]) if previous["cost"] else 0}
            if previous is not None else None),
        "tooLittle": too_little,  # (too little in these days for tips: the tab says so instead)
        # (guessedCost: how much of the amount is at a guessed price)
        "prices": {"asOf": PRICES_AS_OF, "guessed": sorted(guessed),
                   "guessedCost": round(sum(m["cost"] for m in models.values() if m["guessed"]), 4)},
        "lanes": lanes,
        "sources": [{"host": s.get("host") or "", "ok": s.get("ok", True), "error": s.get("error") or ""}
                    for s in sources],
        "machine": next(iter(machines)) if machines and len(machines) == 1 else None,   # (the one machine shown, "" this
        # computer; None: all of them, or several)
        # (--agents: whether the others, and Claude, did something in these days, and since when the others' turns are kept,
        # and each agent's part of them)
        **({"othersIn": bool(others_in), "claudeIn": claude_in, "agents": parts_of,
            "othersFrom": date.fromtimestamp(others_from / 1000).isoformat() if others_from else None} if others_from is not None else {}),
    }


def model_label(key):
    """A price key's model as the tab names it: "Opus 5.5", "Opus 5.5 (fast)"."""
    model, _, flags = key.partition("|")
    return (td.model_label(model) or model) + (" (fast)" if "f" in flags else "")


def model_costs(chats, lo, hi):
    """{model label: its amount at API prices} of [lo, hi)."""
    out = {}
    for c in chats:
        for h, agg in c["hours"].items():
            if lo <= hour_ms(h) < hi:
                for key, t in agg["t"].items():
                    label = model_label(key)
                    out[label] = out.get(label, 0.0) + request_cost(key, t)
    return out


def project_name(folder, home):
    return ("~" if td.short_path(folder, home) == "~" else os.path.basename(folder.rstrip("/"))) or folder or "?"


def chat_row(c, home, work, cost, prompts):
    return {"name": chat_label(c) or c["id"][:8], "chatId": c["id"], "host": c["host"],
            "profileDir": c["profiles"][0] if c["profiles"] else "", "folder": td.short_path(c["folder"], home) if not c["host"]
            else c["folder"], "cwd": c["folder"], "workedMs": int(work), "cost": None if c.get("agent") else round(cost, 4),
            "prompts": prompts, **({"agent": c["agent"]} if c.get("agent") else {})}


def chats_of(chats, stretches, lo, hi, home):
    """The chats of [lo, hi) (a day), what Claude worked on most first:
    their work, cost and prompts in it."""
    work = {}
    for a, b, key, rate in stretches:
        work[key] = work.get(key, 0) + rate * max(0, min(b, hi) - max(a, lo))
    rows = []
    for c in chats:
        cost = sum(request_cost(k, t) for h, agg in c["hours"].items() if lo <= hour_ms(h) < hi for k, t in agg["t"].items())
        prompts = sum(1 for p in c["prompts"] if lo <= p < hi)
        if work.get(c["key"], 0) >= 60_000 or cost >= 0.01 or prompts:
            rows.append(chat_row(c, home, work.get(c["key"], 0), cost, prompts))
    return most_worked(rows, TOP_DAY_CHATS, agent_of_row)


def chat_done(c, lo, hi):
    """What a chat got done in [lo, hi): ({"commitCount", "commits" (the
    newest first, COMMITS_KEPT of them: [hash or "", subject]), "files" (how
    many its edits changed), "linesAdded", "linesRemoved", "recap" (Claude's
    recap of that work: recap_line), "review" (now: chats_between)}, the
    files, the commits' keys), the last two for its project's numbers."""
    made, files, added, removed = [], set(), 0, 0
    for h, agg in c["hours"].items():
        if lo <= hour_ms(h) < hi:
            made += agg.get("gc", [])
            files.update(agg.get("fe", []))
            x = agg.get("x") or [0, 0]
            added, removed = added + x[0], removed + x[1]
    commits, keys = [], set()
    for ts, sha, subject in sorted(made, key=lambda m: -m[0]):
        key = sha[:7] if sha else "%s|%s" % (ts, subject)  # (git's short hash or the log's: one commit)
        if key not in keys:
            keys.add(key)
            commits.append([sha, subject])
    done = {"commitCount": len(commits), "commits": commits[:COMMITS_KEPT], "files": len(files),
            "linesAdded": added, "linesRemoved": removed, "recap": recap_line(c, lo, hi), "review": c.get("review")}
    return done, files, {c["host"] + "|" + k for k in keys}


def recap_line(c, lo, hi):
    """Claude's recap of what a chat did in [lo, hi) ({"text", "at"}, or
    None): Claude writes one when you come back to a chat, so the first
    after its work then, unless you prompted it again before that one came
    (then it's of the work since); else the newest written after its first
    work in those days (of its work up to then)."""
    recaps = c.get("recaps") or []
    if not recaps:
        return None
    turns = [t for t in c["turns"] if t[0] < hi and t[1] >= lo]
    prompts = [p for p in c["prompts"] if lo <= p < hi]
    first = min(prompts + [max(t[0], lo) for t in turns], default=lo)
    last = max(prompts + [min(t[1], hi) for t in turns], default=lo)
    after = next((r for r in recaps if r[0] >= last), None)
    prompted = [p for p in c["prompts"] if p > last] + ([c["nextPrompt"]] if c.get("nextPrompt") else [])
    if after is None or (prompted and after[0] > min(prompted)):
        within = [r for r in recaps if first <= r[0] < min(hi, last)]
        after = within[-1] if within else None
    # (one kept by a copy that knew only the older note leaves the newer one out now)
    return {"text": td.RECAP_NOTE.sub("", after[1]).strip(), "at": after[0]} if after else None


def spending(chats, lo, hi, home):
    """What coming back to a chat after its cache let go cost (a cold resume:
    its context written again, at the price of cache writes rather than
    reads): what could use less of your plan says it."""
    cold, cold_cost, by_chat = 0, 0.0, {}
    for c in chats:
        for h, agg in c["hours"].items():
            if not lo <= hour_ms(h) < hi:
                continue
            for ts, key, w5, w1 in agg.get("c", []):
                p, _ = prices_of(key)
                if p is None:
                    continue
                extra = (w5 * (p[1] - p[3]) + w1 * (p[2] - p[3])) / 1e6 * (US_ONLY if "u" in key.partition("|")[2] else 1)
                cold += 1
                cold_cost += extra
                b = by_chat.setdefault(c["key"], dict(chat_row(c, home, 0, 0, 0), resumes=0, cost=0.0))
                b["resumes"] += 1
                b["cost"] += extra
    for b in by_chat.values():
        b["cost"] = round(b["cost"], 4)
    return {
        "cold": {"count": cold, "cost": round(cold_cost, 4),
                 "chats": sorted(by_chat.values(), key=lambda b: -b["cost"])[:3], "chatCount": len(by_chat)},
    }


def claude_did(chats, lo, hi):
    """What Claude did: its tool calls, the commands it ran, its edits and the
    files and lines they changed, the subagents it started, compactions and
    web searches."""
    tools, files, added, removed, compactions = {}, set(), 0, 0, 0
    searches = 0
    for c in chats:
        for h, agg in c["hours"].items():
            if not lo <= hour_ms(h) < hi:
                continue
            for name, n in agg.get("u", {}).items():
                tools[name] = tools.get(name, 0) + n
            files.update(agg.get("fe", []))
            added += agg.get("x", [0, 0])[0]
            removed += agg.get("x", [0, 0])[1]
            compactions += agg.get("k", 0)
            searches += sum(t[5] for t in agg["t"].values())
    return {
        "toolCalls": sum(tools.values()),
        "commands": tools.get("Bash", 0),
        "edits": sum(tools.get(t, 0) for t in EDIT_TOOLS),
        "files": len(files),
        "linesAdded": added,
        "linesRemoved": removed,
        "subagents": sum(tools.get(t, 0) for t in SUBAGENT_TOOLS),
        "compactions": compactions,
        "webSearches": max(searches, tools.get("WebSearch", 0)),  # (Claude Code's searches run in requests of their own)
        "webFetches": tools.get("WebFetch", 0),
    }


# ---------------------------------------------------------------- permission prompts
# The prompts you answered, and the rules that would have let the same go
# without asking. A rule goes into the asking chats' own folder, its
# .claude/settings.local.json (Claude reads it for chats started there; it's
# not shared through git), never into your user settings. Only what's safe
# to allow is offered: folders of your projects to read, edits in the
# chat's own folder, read-only commands, pages of a site; never what Claude
# flagged (safetyCheck), what you refused, nor anything under /tmp or a
# Claude config folder.

RULES_FILE = "rules.json"  # in the state folder (td.state_dir): the rules this tab added, to undo them
TOP_RULES = 6
# (a rule takes any options: not rg, tree, git branch/diff/log/show, whose
# --pre, -o, -D and --output run programs, write files or delete branches)
SAFE_COMMANDS = ("ls", "pwd", "wc", "head", "tail", "grep", "which", "file", "stat", "du", "df", "date",
                 "uname", "journalctl")
GIT_READS = ("status", "rev-parse", "ls-files", "blame")
SHELL_SIGNS = set(";&|<>`$()\\\n{}*?!~")
BASH_RULE = re.compile(r"^Bash\((git (%s)|%s) \*\)$" % ("|".join(GIT_READS), "|".join(SAFE_COMMANDS)))
FETCH_RULE = re.compile(r"^WebFetch\(domain:[a-z0-9][a-z0-9.-]{0,252}\)$")
PRIVATE_HOME = (".claude", ".ssh", ".gnupg", ".config", ".local", ".cache", ".mozilla", ".pki", ".password-store")


def private_place(path, home):
    """Somewhere no rule may reach: outside your home, the home folder itself,
    a config or secrets folder, a temporary one."""
    p, h = str(path).rstrip("/"), str(home).rstrip("/")
    if not p.startswith(h + "/"):
        return True
    first = p[len(h) + 1:].split("/")[0]
    return any(first == d or first.startswith(d + "-") or first.startswith(d + "_") for d in PRIVATE_HOME)


def rule_for(tool, what, reason, folder, home):
    """(kind, value) of the rule that would have let a prompt you allowed in a
    chat started in folder go without asking, or None. kind: "dir" (a folder
    to read in: permissions.additionalDirectories), "edits" (accept edits
    in folder: permissions.defaultMode), "allow" (a permissions.allow rule)."""
    if reason == "safetyCheck" or not folder or private_place(folder, home):
        return None
    inside = lambda path: path == folder or path.startswith(folder.rstrip("/") + "/")  # noqa: E731
    if tool in FILE_TOOLS and what.startswith("/") and not inside(what):
        path = Path(what)
        try:
            root = td.git_root(path if path.is_dir() else path.parent)
        except OSError:
            root = None
        if root is not None and not private_place(root, home) and not inside(str(root)):
            return "dir", str(root)
        return None
    if tool in EDIT_TOOLS and what.startswith("/") and inside(what):
        return "edits", folder
    if tool == "Bash" and what and not (SHELL_SIGNS & set(what)):
        words = what.split()
        if words[0] == "git" and len(words) > 1 and words[1] in GIT_READS:
            return "allow", "Bash(git %s *)" % words[1]
        if words[0] in SAFE_COMMANDS:
            return "allow", "Bash(%s *)" % words[0]
        return None
    if tool == "WebFetch" and what.startswith("https://"):
        host = (urlparse(what).hostname or "").lower()
        if host and FETCH_RULE.match("WebFetch(domain:%s)" % host):
            return "allow", "WebFetch(domain:%s)" % host
    return None


def tilde(path, home):
    """path from your home folder on, whole (where a rule goes must be clear)."""
    p, h = str(path), str(home).rstrip("/")
    return "~" + p[len(h):] if h and (p == h or p.startswith(h + "/")) else p


def rule_id(kind, value, project):
    return td.short_id("%s\0%s\0%s" % (kind, value, project))


def settings_paths(project):
    base = Path(project) / ".claude"
    return [base / "settings.local.json", base / "settings.json"]


def in_settings(data, kind, value):
    perms = data.get("permissions") if isinstance(data, dict) and isinstance(data.get("permissions"), dict) else {}
    if kind == "dir":
        dirs = perms.get("additionalDirectories")
        return isinstance(dirs, list) and any(isinstance(d, str) and os.path.expanduser(d).rstrip("/") == value for d in dirs)
    if kind == "edits":  # (not dontAsk: it refuses what isn't allowed, instead of asking)
        return perms.get("defaultMode") in ("acceptEdits", "bypassPermissions")
    rules = perms.get("allow")
    return isinstance(rules, list) and value in rules


def rule_state(kind, value, project, home, added, accounts=None, profiles=None):
    """"added" (by this tab: it can be undone), "allowed" (your settings
    already let it through) or "new". accounts: the profile folders whose
    chats asked (Claude reads its own folder's settings.json only; None: any);
    profiles: the accounts here, the extra Claude folders' too (None: the
    usual ones)."""
    rid = rule_id(kind, value, project)
    if any(a.get("id") == rid for a in added):
        return "added"
    profiles = td.discover_profiles(home) if profiles is None else profiles
    files = settings_paths(project) + [p.real / "settings.json" for p in profiles
                                       if accounts is None or p.key in accounts]
    return "allowed" if any(in_settings(td.read_json(f, td.SETTINGS_MAX), kind, value) for f in files) else "new"


def rule_title(kind, value, project, home):
    where = project_name(project, home)
    if kind == "dir":
        # (a working folder of theirs: read, and changed without asking too in accept edits mode)
        return "Let chats in %s use %s (read; edit too when they accept edits)" % (where, tilde(value, home))
    if kind == "edits":
        return "Let chats in %s edit their files without asking" % where
    if value.startswith("Bash(") and value.endswith(" *)"):
        return "Allow “%s” in %s" % (value[5:-3], where)
    if value.startswith("WebFetch(domain:") and value.endswith(")"):
        return "Allow pages from %s in %s" % (value[len("WebFetch(domain:"):-1], where)
    return "Allow “%s” in %s" % (value, where)


def rule_change(kind, value, project, home, path=None):
    """What allowing it changes, in words (path: the file that is, where a link leads to it)."""
    path = tilde(path or settings_paths(project)[0], home)
    if kind == "dir":
        return "adds %s to permissions.additionalDirectories in %s" % (tilde(value, home), path)
    if kind == "edits":
        return "sets permissions.defaultMode to acceptEdits in %s (chats started there accept edits)" % path
    return "adds %s to permissions.allow in %s" % (value, path)


def permission_prompts(chats, lo, hi, home, added=(), profiles=None):
    """The permission prompts you answered in [lo, hi): how many, how long
    Claude waited on them (prompts at once count their time once), by tool,
    and the rules that would have let the most of them through (this
    computer's chats)."""
    answered = refused = 0
    by_tool, rules, waits = {}, {}, []
    for c in chats:
        folder = c.get("folder") or ""
        for h, agg in c["hours"].items():
            if not lo <= hour_ms(h) < hi:
                continue
            for ts, tool, what, reason, wait, allowed in agg.get("p", []):
                answered += 1
                refused += 0 if allowed else 1
                waits.append([ts - wait, ts])
                by_tool[tool] = by_tool.get(tool, 0) + 1
                rule = rule_for(tool, what, reason, folder, home) if allowed and not c["host"] else None
                if rule is None:
                    continue
                r = rules.setdefault(rule + (folder,), {"kind": rule[0], "value": rule[1], "project": folder,
                                                        "count": 0, "waits": [], "example": tilde(what, home)[:120],
                                                        "accounts": set()})
                r["count"] += 1
                r["accounts"].update(c.get("profiles") or ())
                r["waits"].append([ts - wait, ts])
    for r in rules.values():
        r["waitMs"] = int(covered(r.pop("waits")))
    top = sorted(rules.values(), key=lambda r: (-r["count"], -r["waitMs"]))[:TOP_RULES]
    for r in top:
        accounts = r.pop("accounts")
        r["id"] = rule_id(r["kind"], r["value"], r["project"])
        r["state"] = rule_state(r["kind"], r["value"], r["project"], home, added, accounts or None, profiles)
        r["title"] = rule_title(r["kind"], r["value"], r["project"], home)
        r["change"] = rule_change(r["kind"], r["value"], r["project"], home)
    return {"answered": answered, "refused": refused, "waitMs": int(covered(waits)),
            "byTool": sorted(([t, n] for t, n in by_tool.items()), key=lambda tn: (-tn[1], tn[0]))[:6], "rules": top}


def load_added(cache_root):
    data = td.read_json(td.state_dir(cache_root) / RULES_FILE)
    return [a for a in data.get("added", [])] if isinstance(data, dict) and isinstance(data.get("added"), list) else []


def known_folder(cache, project):
    """Did a chat of yours start in project (the only places a rule goes)?"""
    return any(isinstance(r, dict) and isinstance(r.get("data"), dict) and r["data"].get("folder") == project
               for r in cache.get("files", {}).values())


def write_settings(path, data, was=False):
    """data as path's JSON, whether it was written (was: its td.file_stamp
    from before it was read; changed since, it isn't). path: its real one; a
    link put there since, or in place of a folder on the way, isn't followed
    (OSError): a project's folder is its repository's and its chats'."""
    folder, name = os.path.split(str(path))
    raw = td.settings_json(data)
    with td.real_folder(folder, make=True) as at:
        if was is not False and td.file_stamp(name, at) != was:
            return False
        # (who may read it stays as it was)
        td.write_atomic(name, raw, folder=at)
    return True


class WrittenMeanwhile(Exception):
    """The settings file changed between its read and its write: read it again."""


def write_over(path, data, was):
    """write_settings, or the file removed (data None), if it's still as was
    (td.file_stamp before it was read) says."""
    if data is not None:
        if not write_settings(path, data, was):
            raise WrittenMeanwhile
        return
    folder, name = os.path.split(str(path))
    with td.real_folder(folder) as at:
        if td.file_stamp(name, at) != was:
            raise WrittenMeanwhile
        os.unlink(name, dir_fd=at)


def settled(home, change, *more):
    """What change() answers: it reads a settings file, changes it and
    writes it (write_over) while no other part of Talpy Den writes one, and
    again when Claude Code, which knows nothing of that lock, wrote it
    meanwhile. more: what the answer has after its message."""
    with td.claude_settings_lock(home):
        for _ in range(3):
            try:
                return change()
            except WrittenMeanwhile:
                pass
    return (False, "Nothing changed: Claude Code kept writing its settings, try again") + more


def take_out(perms, key, value):
    """value out of the list perms[key]; the key goes once that's empty."""
    if isinstance(perms.get(key), list):
        perms[key] = [v for v in perms[key] if v != value]
        if not perms[key]:
            del perms[key]


def allow_rule(home, cache_root, kind, value, project):
    """(ok, message, id): the rule goes into project's settings.local.json,
    and is noted to undo it. Only a rule the Permissions tab would offer: for a
    folder a chat of yours started in, of a kind and shape it offers."""
    project = os.path.normpath(project) if isinstance(project, str) and project.startswith("/") else ""
    if not project or not os.path.isdir(project) or private_place(project, home):
        return False, "Not a folder a rule can go to", None
    if not known_folder(load_cache(cache_root), project):
        return False, "No chat of yours started in %s" % tilde(project, home), None
    if kind == "dir":
        ok = (isinstance(value, str) and value.startswith("/") and os.path.isdir(value) and not private_place(value, home)
              and td.git_root(Path(value)) == Path(value))
    elif kind == "edits":
        ok = value == project
    else:
        ok = kind == "allow" and isinstance(value, str) and bool(BASH_RULE.match(value) or FETCH_RULE.match(value))
    if not ok:
        return False, "Not a rule the Permissions tab offers", None
    try:
        path = Path(td.own_settings(project, home))
    except ValueError as exc:
        return False, str(exc), None
    return settled(home, lambda: put_rule(home, cache_root, kind, value, project, path), None)


def put_rule(home, cache_root, kind, value, project, path):
    """allow_rule's change of path, project's settings.local.json."""
    was = td.file_stamp(path)
    data = td.read_json(path, td.SETTINGS_MAX) if path.exists() else {}
    if not isinstance(data, dict):
        return False, "%s isn't JSON Talpy Den can change: leave it as it is" % tilde(path, home), None
    perms = data.get("permissions")
    if perms is None:
        perms = data["permissions"] = {}
    if not isinstance(perms, dict):
        return False, "permissions in %s isn't what Claude expects" % tilde(path, home), None
    note = {"id": rule_id(kind, value, project), "kind": kind, "value": value, "project": project, "file": str(path),
            "at": int(time.time() * 1000), "created": not path.exists()}
    if in_settings(data, kind, value):
        return True, "Already allowed in %s" % tilde(path, home), None
    if kind == "dir":
        perms.setdefault("additionalDirectories", []).append(value)
    elif kind == "edits":
        note["before"] = perms.get("defaultMode")
        perms["defaultMode"] = "acceptEdits"
    else:
        perms.setdefault("allow", []).append(value)
    write_over(path, data, was)
    added = [a for a in load_added(cache_root) if a.get("id") != note["id"]] + [note]
    td.write_json_atomic(td.state_dir(cache_root) / RULES_FILE, {"added": added})
    return True, "%s: done (%s)" % (rule_title(kind, value, project, home), rule_change(kind, value, project, home, path)), note["id"]


def undo_rule(home, cache_root, rid):
    """(ok, message): takes back a rule this tab added, as it added it."""
    return settled(home, lambda: take_back(home, cache_root, rid))


def take_back(home, cache_root, rid):
    """undo_rule's change."""
    added = load_added(cache_root)
    note = next((a for a in added if a.get("id") == rid), None)
    if note is None:
        return False, "That rule wasn't added here"
    try:
        path = Path(td.own_settings(note.get("project") or "/", home))
    except ValueError as exc:
        return False, str(exc)
    was = td.file_stamp(path)
    data = td.read_json(path)
    if not isinstance(data, dict) and os.path.lexists(str(path)):  # (the rule may still be in it)
        return False, "%s isn't JSON Talpy Den can change: leave it as it is" % tilde(path, home)
    perms = data.get("permissions") if isinstance(data, dict) and isinstance(data.get("permissions"), dict) else None
    if perms is not None:
        if note["kind"] == "dir":
            take_out(perms, "additionalDirectories", note["value"])
        elif note["kind"] == "edits" and perms.get("defaultMode") == "acceptEdits":
            if note.get("before"):
                perms["defaultMode"] = note["before"]
            else:
                del perms["defaultMode"]
        elif note["kind"] == "allow":
            take_out(perms, "allow", note["value"])
        if not perms:
            del data["permissions"]
        # (the file this tab made, empty again: it goes)
        write_over(path, None if not data and note.get("created") else data, was)
    td.write_json_atomic(td.state_dir(cache_root) / RULES_FILE, {"added": [a for a in added if a.get("id") != rid]})
    return True, "Taken back: %s" % rule_title(note["kind"], note["value"], note["project"], home)


# ---------------------------------------------------------------- permissions you gave
# Everything that lets chats on this computer do more without asking you,
# wherever it is:
#   - settings files: each account's settings.json, the .claude/settings.json
#     and settings.local.json of every folder Claude ran in, and the
#     administrator's /etc/claude-code/managed-settings.json (+ .d/*.json):
#     permissions.allow rules, permissions.additionalDirectories, a
#     permissions.defaultMode that skips prompts, approved .mcp.json servers,
#     and the settings that loosen a check (FLAGS: those Claude Code itself
#     counts as not restrictive);
#   - each account's .claude.json: the folders you trusted, and per folder
#     the tools and .mcp.json servers approved there (what older Claude Code
#     saved on "don't ask again"), and bypass mode's warning accepted.
# Revoke takes one out of its file. Not changed here: a folder's
# .claude/settings.json (shared through git) and the administrator's.

GRANTING_MODES = {
    "acceptEdits": "Accept file edits without asking",
    "auto": "Auto mode: a classifier answers the prompts it finds safe",
    "bypassPermissions": "Skip every permission prompt (bypass permissions)",
}
FLAGS = {  # settings that let more go without asking (true): their key path and what they do
    "skipDangerousModePermissionPrompt": "Bypass permissions mode starts without its warning",
    "skipAutoPermissionPrompt": "Auto mode starts without its warning",
    "useAutoModeDuringPlan": "Auto mode acts while you plan",
    "enableAllProjectMcpServers": "Every MCP server of a folder's .mcp.json runs without asking",
    "skipWebFetchPreflight": "Web pages are fetched without Claude Code's safety check of their site",
    "channelsEnabled": "Channels can send messages into chats",
    "autoUploadSessions": "Chats are uploaded to claude.ai by themselves",
    "remoteControlAtStartup": "Remote control starts with every chat",
    "remoteTools.allowUnattendedServing": "Remote tools run while nobody watches",
    "sandbox.autoAllowBashIfSandboxed": "Commands run without asking inside the sandbox",
}
BYPASS_ACCEPTED = "bypassPermissionsModeAccepted"   # (.claude.json's)
MANAGED_DIR = Path("/etc/claude-code")


def rule_folders(home, cache, profiles):
    """The folders Claude ran in here: each account's .claude.json lists
    them, and the Recap's chats started in them."""
    folders = set()
    for f in claude_jsons(home, profiles):
        data = td.read_json(f)
        projects = data.get("projects") if isinstance(data, dict) else None
        if isinstance(projects, dict):
            folders.update(k for k in projects if isinstance(k, str))
    for r in cache.get("files", {}).values():
        if isinstance(r, dict) and isinstance(r.get("data"), dict) and isinstance(r["data"].get("folder"), str):
            folders.add(r["data"]["folder"])
    return sorted({os.path.normpath(f) for f in folders if f.startswith("/") and os.path.isdir(f)})


def claude_jsons(home, profiles):
    """Each account's .claude.json (what Claude Code keeps of its folders),
    once each: ~/.claude's is ~/.claude.json when it has none of its own."""
    files = [p.path / ".claude.json" for p in profiles] + [home / ".claude.json"]
    out, seen = [], set()
    for f in files:
        real = os.path.realpath(str(f))
        if real not in seen and os.path.isfile(real):
            seen.add(real)
            out.append(Path(real))
    return out


def flag_on(data, key):
    for part in key.split("."):
        data = data.get(part) if isinstance(data, dict) else None
    return data is True


def dir_shown(value, home):
    """A folder as settings have it (it may start with ~), from the home folder on."""
    h = str(home).rstrip("/")
    return tilde(h + value[1:] if h and (value == "~" or value.startswith("~/")) else value, h)


def granted_title(kind, value, home):
    if kind == "mode":
        return GRANTING_MODES.get(value, value)
    if kind == "flag":
        return "You accepted bypass permissions mode's warning" if value == BYPASS_ACCEPTED else FLAGS.get(value, value)
    if kind == "dir":
        return "Use files in %s (read; edit too when chats accept edits)" % dir_shown(value, home)
    if kind == "trust":
        return "Trusted folder: %s" % tilde(value, home)
    if kind == "mcp":
        return "MCP server “%s” of a folder's .mcp.json runs without asking" % value
    m = re.match(r"^(\w+)\((.+)\)$", value)
    if m and m.group(1) == "Bash":
        return "Run “%s”" % m.group(2)
    if m and m.group(1) == "WebFetch" and m.group(2).startswith("domain:"):
        return "Open pages from %s" % m.group(2)[len("domain:"):]
    return value


def granted_change(kind, value, folder, where, home):
    """What revoking it does, in words (folder: the one .claude.json keeps it for; where: its file, from ~)."""
    if kind == "mode":
        return "takes permissions.defaultMode (%s) out of %s" % (value, where)
    if kind == "dir":
        return "takes %s out of permissions.additionalDirectories in %s" % (dir_shown(value, home), where)
    if kind == "trust":
        return "marks %s untrusted in %s: Claude asks again before it works there" % (tilde(folder, home), where)
    if kind == "flag":
        return "sets %s%s to false in %s%s" % ("that folder's " if folder else "", value, where, " (its warning shows again)" if value == BYPASS_ACCEPTED else "")
    if kind == "mcp":
        return "takes %s out of %senabledMcpjsonServers in %s" % (value, "that folder's " if folder else "", where)
    return "takes %s out of %s in %s" % (value, "that folder's allowedTools" if folder else "permissions.allow", where)


def granted_rules(home, folders, profiles, added=()):
    """Every rule, mode and setting that lets chats go without asking, your
    user settings first: [{"id", "kind" ("allow": a rule, "dir": a folder to
    read, "mode": a default mode, "flag": a setting, "mcp": an approved
    .mcp.json server, "trust": a trusted folder), "value", "folder" (for
    what .claude.json keeps per folder), "title", "place", "file", "where"
    (the file, from ~), "shared" (through git or the administrator's: not
    changed here), "managed" (the administrator's), "added" (by the Permissions tab's Allow), "change" (what revoking
    it does), "account" (the names of the accounts it's for; none: every account's)}]."""
    out, seen = [], set()
    ids, named = account_ids(profiles)
    names_of = {a["id"]: a["name"] for a in named}

    def owners(of):   # (the accounts of these profiles, by the names the Chats tab has them under)
        return sorted({names_of[ids[p.key]] for p in of})

    def add(real, kind, value, place, shared, folder="", account=()):
        where = tilde(real, home)
        out.append({"id": td.short_id("%s\0%s\0%s\0%s" % (real, folder, kind, value)), "kind": kind, "value": value,
                    "folder": folder, "title": granted_title(kind, value, home), "place": place, "file": real,
                    "where": where, "shared": shared, "managed": real.startswith(str(MANAGED_DIR) + "/"),
                    "added": added_note(added, real, kind, value) is not None,
                    "change": granted_change(kind, value, folder, where, home), "account": list(account)})

    def take(path, place, shared, account=()):
        real = os.path.realpath(str(path))
        if real in seen or not os.path.isfile(real):
            return
        seen.add(real)
        data = td.read_json(real, td.SETTINGS_MAX)
        if not isinstance(data, dict):
            return
        perms = data.get("permissions") if isinstance(data.get("permissions"), dict) else {}
        if perms.get("defaultMode") in GRANTING_MODES:
            add(real, "mode", perms["defaultMode"], place, shared, account=account)
        for d in perms.get("additionalDirectories") or [] if isinstance(perms.get("additionalDirectories"), list) else []:
            if isinstance(d, str) and d.strip():
                add(real, "dir", d, place, shared, account=account)
        for r in perms.get("allow") or [] if isinstance(perms.get("allow"), list) else []:
            if isinstance(r, str) and r.strip():
                add(real, "allow", r, place, shared, account=account)
        for key in FLAGS:
            if flag_on(data, key):
                add(real, "flag", key, place, shared, account=account)
        for name in data.get("enabledMcpjsonServers") or [] if isinstance(data.get("enabledMcpjsonServers"), list) else []:
            if isinstance(name, str) and name.strip():
                add(real, "mcp", name, place, shared, account=account)

    accounts = {}
    for p in profiles:
        accounts.setdefault(os.path.realpath(str(p.real / "settings.json")), []).append(p)
    managed = sorted(MANAGED_DIR.glob("managed-settings.d/*.json")) if MANAGED_DIR.is_dir() else []
    for path in [MANAGED_DIR / "managed-settings.json"] + managed:
        take(path, "every chat (set by your administrator)", True)
    for p in profiles:
        of = accounts[os.path.realpath(str(p.real / "settings.json"))]
        take(p.real / "settings.json", "every chat of %s" % ", ".join(o.label for o in of), False, owners(of))
    for folder in folders:
        # (a folder's settings.json goes with its repository: outside one, it's as its settings.local.json)
        in_git = os.path.isfile(os.path.join(folder, ".claude", "settings.json")) and td.git_root(Path(folder)) is not None
        for name, shared in (("settings.local.json", False), ("settings.json", in_git)):
            take(Path(folder) / ".claude" / name,
                 "chats started in %s" % project_name(folder, home) + (" (shared through git)" if shared else ""), shared)
    # what each account's .claude.json keeps: trusted folders, and what was approved in them
    by_file = {}
    for p in profiles:
        f = os.path.realpath(str(p.path / ".claude.json"))
        if not os.path.isfile(f) and p.is_default:
            f = os.path.realpath(str(home / ".claude.json"))
        by_file.setdefault(f, []).append(p)
    for f in claude_jsons(home, profiles):
        real = str(f)
        of = owners(by_file.get(real, ()))
        names = ", ".join([p.label for p in by_file.get(real, ())] or ["plain claude"])
        data = td.read_json(real)
        if not isinstance(data, dict):
            continue
        if data.get(BYPASS_ACCEPTED) is True:
            add(real, "flag", BYPASS_ACCEPTED, "every chat of %s" % names, False, account=of)
        projects = data.get("projects") if isinstance(data.get("projects"), dict) else {}
        for folder in sorted(projects):
            proj = projects[folder]
            if not isinstance(proj, dict) or not isinstance(folder, str) or not os.path.isdir(folder):
                continue  # (a folder gone: nothing to trust any more)
            place = "chats started in %s, for %s" % (project_name(folder, home), names)
            if proj.get("hasTrustDialogAccepted") is True:
                add(real, "trust", folder, "for %s" % names, False, folder, of)
            for tool in proj.get("allowedTools") or [] if isinstance(proj.get("allowedTools"), list) else []:
                if isinstance(tool, str) and tool.strip():
                    add(real, "allow", tool, place, False, folder, of)
            for name in proj.get("enabledMcpjsonServers") or [] if isinstance(proj.get("enabledMcpjsonServers"), list) else []:
                if isinstance(name, str) and name.strip():
                    add(real, "mcp", name, place, False, folder, of)
            if proj.get("enableAllProjectMcpServers") is True:
                add(real, "flag", "enableAllProjectMcpServers", place, False, folder, of)
    return out


def added_note(added, real, kind, value):
    """The note of the Permissions tab's Allow that put this rule there, if it did."""
    for a in added:
        if os.path.realpath(str(a.get("file") or "")) != real:
            continue
        if (a.get("kind"), a.get("value")) == (kind, value) or (a.get("kind") == "edits" and (kind, value) == ("mode", "acceptEdits")):
            return a
    return None


def told_here(answer):
    """A host's answer (--permissions, --agent), what its rules are called and what Allow and Revoke ask of them made
    here, of its facts (what each is and where, its home folder), never in its own words."""
    import remote
    home, shown = answer.pop("home", None) or "", remote.shown_words
    for r in (answer.get("prompts") or {}).get("rules") or []:
        kind, value, project = r["kind"], td.show_controls(r["value"]), td.show_controls(r["project"])
        r.update(title=rule_title(kind, value, project, home), change=rule_change(kind, shown(value), shown(project), home))
    for g in answer.get("granted") or []:
        value, folder, where = (td.show_controls(g.get(k) or "") for k in ("value", "folder", "where"))
        g.update(title=granted_title(g["kind"], value, home), change=granted_change(g["kind"], shown(value), shown(folder), shown(where), home))
    for r in (answer.get("copilot") or {}).get("rules") or []:
        value, folder, title = (td.show_controls(r.get(k) or "") for k in ("value", "folder", "title"))
        if r["kind"] in ("dir", "other"):
            title = copilot_title(r["kind"], value, home)
        r.update(title=title, place="chats in %s" % tilde(folder, home),
                 change=copilot_change(r["kind"], shown(value), shown(title), shown(tilde(folder, home)), shown(r.get("where") or ""), home))
    return answer


def host_permissions(host, agents=False):
    """An SSH host's Permissions tab (this file run there), as a source
    (agents: with another agent's own rules there)."""
    import remote
    answer = told_here(remote.host_answer(host, ["--permissions"] + (["--agents"] if agents else []), name="week.py"))
    if not answer.get("ok"):
        return {"host": host, "ok": False, "error": answer.get("message") or answer.get("error") or "no answer"}
    return {"host": host, "ok": True, "error": answer.get("leftOut", ""), "prompts": answer.get("prompts"), "granted": answer.get("granted") or [],
            **({"copilot": answer["copilot"]} if agents and "copilot" in answer else {})}


def hosts_permissions(hosts, agents):
    if not hosts:
        return []
    from concurrent.futures import ThreadPoolExecutor
    with ThreadPoolExecutor(max_workers=min(8, len(hosts))) as pool:
        return list(pool.map(lambda h: host_permissions(h, agents), hosts))


def no_permissions(now_ms):
    """The Permissions tab without this computer (its hosts' only)."""
    days = week_days(0, now_ms)
    return {"ok": True, "generatedAt": now_ms, "from": days[0][0], "to": days[-1][0], "prompts": None, "granted": []}


def permissions(cache, profiles, now_ms, home, added=()):
    """The Permissions tab: the prompts you answered in the last 7 days on
    this computer, with the rules that would have let them through, and the
    permissions you gave."""
    days = week_days(0, now_ms)
    lo, hi = days[0][1], min(days[-1][2], now_ms)
    chats = [dict(c, id=cid, host="", key="|" + cid) for cid, c in chats_between(cache, profiles, lo, days[-1][2], home).items()]
    return {"ok": True, "generatedAt": now_ms, "from": days[0][0], "to": days[-1][0],
            "prompts": permission_prompts(chats, lo, hi, home, added, profiles),
            "granted": granted_rules(home, rule_folders(home, cache, profiles), profiles, added)}


def revoke_rule(home, cache_root, profiles, rid):
    """(ok, message): takes a rule or mode of granted_rules out of its file
    (one the Permissions tab's Allow put there as Undo does: as it was before)."""
    added = load_added(cache_root)
    rules = granted_rules(home, rule_folders(home, load_cache(cache_root), profiles), profiles, added)
    g = next((g for g in rules if g["id"] == rid), None)
    if g is None:
        return False, "That rule isn't in your settings anymore"
    if g["shared"]:
        return False, ("%s is your administrator's: it can't be changed here" if g["where"].startswith(str(MANAGED_DIR))
                       else "%s is shared through git: change it there") % g["where"]
    real = g["file"]
    note = added_note(added, real, g["kind"], g["value"])
    if note is not None and not g["folder"]:
        return undo_rule(home, cache_root, note["id"])
    return settled(home, lambda: take_rule(g, real))


def take_rule(g, real):
    """revoke_rule's change: the rule g (granted_rules) goes out of its file, real."""
    was = td.file_stamp(real)
    data = td.read_json(real)
    if not isinstance(data, dict):
        return False, "%s isn't JSON Talpy Den can change: leave it as it is" % g["where"]
    kind, value = g["kind"], g["value"]
    if g["folder"] or value == BYPASS_ACCEPTED:  # (.claude.json: a folder's entry, or its warning)
        node = data if not g["folder"] else (data.get("projects") or {}).get(g["folder"])
        if not isinstance(node, dict):
            return False, "That isn't in %s anymore" % g["where"]
        if kind == "trust":
            node["hasTrustDialogAccepted"] = False
        elif kind == "flag":
            node[value] = False
        else:
            take_out(node, "allowedTools" if kind == "allow" else "enabledMcpjsonServers", value)
            node.setdefault("allowedTools" if kind == "allow" else "enabledMcpjsonServers", [])  # (as Claude Code keeps it)
    elif kind == "flag":
        *parents, last = value.split(".")
        node = data
        for part in parents:
            node = node.get(part) if isinstance(node, dict) else None
        if isinstance(node, dict) and node.get(last) is True:
            node[last] = False
    elif kind == "mcp":
        take_out(data, "enabledMcpjsonServers", value)
    else:
        perms = data.get("permissions")
        if not isinstance(perms, dict):
            return False, "%s isn't JSON Talpy Den can change: leave it as it is" % g["where"]
        if kind == "mode":
            if perms.get("defaultMode") == value:
                del perms["defaultMode"]
        else:
            take_out(perms, "additionalDirectories" if kind == "dir" else "allow", value)
        if not perms:
            del data["permissions"]
    write_over(real, data, was)
    return True, "Revoked: %s (%s)" % (g["title"], g["where"])


# ---------------------------------------------------------------- another agent's own rules
# GitHub Copilot keeps what you always allowed in permissions-config.json, in
# its config folder ($COPILOT_HOME, else ~/.copilot): GitHub documents its
# format ("GitHub Copilot CLI configuration directory"), so the Permissions
# tab lists it and can take a rule out. No other agent's file is documented:
# none is read. A file that isn't as documented is said, and never written.
# Copilot reads the list as a chat starts and writes it as you allow things:
# a rule is only taken out while no Copilot that uses this file runs, or when
# you said to do it anyway.

COPILOT = "github-copilot-cli"  # (its id among the agents)
COPILOT_NAME = "GitHub Copilot"
COPILOT_FILE = "permissions-config.json"
COPILOT_MAX = 4_000_000  # bytes: far more than a list of rules takes
COPILOT_END_WAIT = 8  # seconds: Talpy Den's own Copilot, ended just before, is gone well within it
PROC = Path("/proc")
ALL_PIDS = "pid:[4026531836]"  # (Linux's own name for the namespace that has every process)
NODE_NAMES = ("node", "nodejs", "bun")
NODE_VALUES = ("-r", "--require", "--import", "--loader", "--experimental-loader", "-C", "--conditions")  # (options with a word after them)
SHELL_NAMES = ("sh", "bash", "dash", "zsh")
AGENT_TOKEN = re.compile(r"^[0-9a-f]{32}$")  # (remote.py: an agent's record there)


class CopilotFileError(Exception):
    """Its file can't be read (or changed) as documented: the message says why."""


def copilot_folder(home):
    own = os.environ.get("COPILOT_HOME") or ""
    return Path(own) if own.startswith("/") else Path(home) / ".copilot"


def json_strictly(text):
    """text's JSON, only when writing it again keeps all it says: no key
    twice, no number Python would write as another."""
    def number(digits):
        from decimal import Decimal
        value = float(digits)
        if value in (float("inf"), float("-inf")) or Decimal(digits) != Decimal(repr(value)):
            raise ValueError("a number that can't be kept as it is")
        return value

    def members(pairs):
        if len({k for k, _ in pairs}) != len(pairs):
            raise ValueError("the same key twice")
        return dict(pairs)
    return json.loads(text, parse_float=number, object_pairs_hook=members, parse_constant=not_json)


def not_json(word):
    raise ValueError(word + " isn't JSON")


def read_copilot(path, where, strictly=False):
    """(its data, its text, its stat), or None without the file."""
    try:
        fd = os.open(str(path), os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK | os.O_CLOEXEC)
    except FileNotFoundError:
        return None
    except OSError as exc:
        if os.path.islink(str(path)):
            raise CopilotFileError("%s couldn't be read: it is a link to another file" % where)
        raise CopilotFileError("%s couldn't be read: %s" % (where, exc.strerror or exc))
    with os.fdopen(fd, "rb") as f:
        found = os.fstat(f.fileno())
        if not stat.S_ISREG(found.st_mode):
            raise CopilotFileError("%s couldn't be read: it isn't a file" % where)
        raw = f.read(COPILOT_MAX + 1)
    if len(raw) > COPILOT_MAX:
        raise CopilotFileError("%s couldn't be read: it is larger than %d MB" % (where, max(1, COPILOT_MAX // 1_000_000)))
    try:
        text = raw.decode("utf-8")
        data = json_strictly(text) if strictly else json.loads(text, parse_constant=not_json)
    except (ValueError, RecursionError) as exc:
        raise CopilotFileError("%s couldn't be read: it isn't JSON Talpy Den can change%s" % (where, " (%s)" % exc if strictly else ""))
    if not isinstance(data, dict) or not isinstance(data.get("locations", {}), dict):
        raise CopilotFileError("%s couldn't be read: it isn't the list %s's documentation describes" % (where, COPILOT_NAME))
    return data, text, found


def approval_lines(a):
    """An approval's lines: [(kind here, what it's told apart by, its text, title,
    the command identifier or None)]; [] for what isn't one."""
    kind = a.get("kind") if isinstance(a, dict) else None
    if not isinstance(kind, str) or not kind:
        return []

    def text(key):
        return a[key] if isinstance(a.get(key), str) and a[key] else None
    server, tool, extension = text("serverName"), text("toolName"), text("extensionName")
    if kind == "commands" and isinstance(a.get("commandIdentifiers"), list):
        return [("commands", c, c, "Run “%s” with anything after it" % c[:-2] if c.endswith(":*") and len(c) > 2 else "Run “%s”" % c, c)
                for i, c in enumerate(a["commandIdentifiers"]) if isinstance(c, str) and c and c not in a["commandIdentifiers"][:i]]
    if kind == "read":
        return [("read", "", "", "Read files", None)]
    if kind == "write":
        return [("write", "", "", "Change and create files", None)]
    if kind == "mcp" and server and tool:
        return [("mcp", [server, tool], tool, "Use “%s” of the MCP server “%s”" % (tool, server), None)]
    if kind == "mcp" and server and "toolName" in a and a["toolName"] is None:
        return [("mcp", [server, None], server, "Use every tool of the MCP server “%s”" % server, None)]
    if kind == "mcp-sampling" and server:
        return [("mcp", server, server, "Let the MCP server “%s” ask the model (sampling)" % server, None)]
    if kind == "memory":
        return [("memory", "", "", "Save to its memory", None)]
    if kind == "custom-tool" and tool:
        return [("tool", tool, tool, "Use the custom tool “%s”" % tool, None)]
    if kind == "extension-management" and "operation" not in a:
        return [("extension", None, "", "Manage extensions", None)]
    if kind == "extension-management" and text("operation"):
        return [("extension", a["operation"], a["operation"], "Manage extensions: “%s”" % a["operation"], None)]
    if kind == "extension-permission-access" and extension:
        return [("extension", extension, extension, "Let the extension “%s” use what needs a permission" % extension, None)]
    # (a kind the documentation doesn't have, or one that isn't as it says: by its name, all of it one rule)
    return [("other", a, kind, copilot_title("other", kind, ""), None)]


def copilot_title(kind, text, home):
    """The title of a folder's rule, and of a kind Talpy Den doesn't know (approval_lines has the others')."""
    return "Use files in %s" % tilde(text, home) if kind == "dir" else "“%s” (a kind of rule Talpy Den doesn't know)" % text[:80]


def copilot_change(kind, text, title, place, where, home):
    """What revoking it does, in words (place: its folder, from ~)."""
    what = "“%s”" % text if kind == "commands" else tilde(text, home) if kind == "dir" else title if kind == "other" else "“%s”" % title
    return "takes %s out of %s's rules for %s in %s" % (what, COPILOT_NAME, place, where)


def copilot_found(data):
    """[(id, folder, kind here, text, title, its place in the data)] of every rule (one
    two approvals give: twice); the place: (the list it's in, its index, the command identifier or None)."""
    out = []
    for folder, loc in (data.get("locations") or {}).items():
        if not isinstance(loc, dict):
            continue
        approvals, dirs = loc.get("tool_approvals"), loc.get("allowed_directories")
        for i, a in enumerate(approvals if isinstance(approvals, list) else []):
            for kind, apart, text, title, command in approval_lines(a):
                rid = rule_id(a["kind"], json.dumps(apart, sort_keys=True), folder)
                out.append((rid, folder, kind, text, title, (approvals, i, command)))
        for i, d in enumerate(dirs if isinstance(dirs, list) else []):
            if isinstance(d, str) and d:
                out.append((rule_id("directory", d, folder), folder, "dir", d, "", (dirs, i, None)))
    return out


def copilot_permissions(home):
    """GitHub Copilot's own Always Allow list here: {"agent", "where" (its
    file, from ~), "problem" (why it couldn't be read), "more" (it also has
    approvals for more than one repository, whose format isn't documented:
    they aren't listed), "rules": [{"id", "kind", "value", "title", "folder",
    "place", "where", "shared", "change"}]}."""
    path = copilot_folder(home) / COPILOT_FILE
    where = tilde(path, home)
    out = {"agent": COPILOT, "where": where, "problem": "", "more": False, "rules": []}
    try:
        read = read_copilot(path, where)
        found = copilot_found(read[0]) if read else []
    except CopilotFileError as exc:
        return dict(out, problem=str(exc))
    except RecursionError:
        return dict(out, problem="%s couldn't be read: it is nested too deep" % where)
    if read is None:
        if os.path.lexists(str(path)[:-len(".json")]):   # (an older Copilot's, which it still goes by without the other)
            out["problem"] = "%s is an older Copilot's list: Talpy Den doesn't read it" % where[:-len(".json")]
        return out
    out["more"] = bool(read[0].get("cross_location_approvals"))
    seen = set()
    for rid, folder, kind, text, title, _ in found:
        if rid in seen:
            continue
        seen.add(rid)
        place = tilde(folder, home)
        title = copilot_title(kind, text, home) if kind == "dir" else title
        out["rules"].append({"id": rid, "kind": kind, "value": text, "title": title, "folder": folder, "place": "chats in %s" % place,
                             "where": where, "shared": False,
                             "change": copilot_change(kind, text, title, place, where, home)})
    return out


def json_as_it_was(data, was):
    """data as JSON, laid out as the text was (its indent, all on one line, the end)."""
    indent = re.search(r"\n([ \t]+)\S", was)
    if indent:
        text = json.dumps(data, indent=indent.group(1), ensure_ascii=False, allow_nan=False)
    else:
        tight = json.dumps(json.loads(was), separators=(",", ":"), ensure_ascii=False) == was.strip()
        text = json.dumps(data, separators=(",", ":") if tight else None, ensure_ascii=False, allow_nan=False)
    text += was[len(was.rstrip()):]
    # (half a character, which UTF-8 can't hold: as JSON's escape for it)
    return re.sub("[\ud800-\udfff]", lambda m: "\\u%04x" % ord(m.group()), text).encode("utf-8")


def revoke_copilot(home, rid, refusal=lambda: None):
    """{"ok", "message"}: takes one rule out of Copilot's file, read again just before; all else in it stays.
    refusal(): why it mustn't be written now (an answer; None: it may), asked right before the write."""
    path = copilot_folder(home) / COPILOT_FILE
    where = tilde(path, home)
    with td.claude_settings_lock(home):  # (one of Talpy Den's settings writes at a time)
        try:
            read = read_copilot(path, where)
            hits = [f for f in copilot_found(read[0]) if f[0] == rid] if read else []
            if not hits:
                return gone(where)
            data, text, was = read_copilot(path, where, True) or ({}, "", None)
        except CopilotFileError as exc:
            return {"ok": False, "message": str(exc)}
        hits = [f for f in copilot_found(data) if f[0] == rid]
        if not hits:
            return gone(where)
        if was.st_uid != os.geteuid():   # (a new file in its place would be yours, not theirs)
            return {"ok": False, "message": "%s is another user's: Talpy Den doesn't change it" % where}
        for _, _, _, _, _, (rules, i, command) in reversed(hits):   # (from the end: what's before stays where it is)
            commands = [c for c in rules[i]["commandIdentifiers"] if c != command] if command is not None else []
            if commands:
                rules[i]["commandIdentifiers"] = commands
            else:
                del rules[i]
        try:
            raw = json_as_it_was(data, text)
        except (ValueError, RecursionError) as exc:
            return {"ok": False, "message": "%s wasn't changed: %s" % (where, exc)}
        no = refusal()   # (one may have begun while this waited for the lock)
        if no:
            return no
        now = os.lstat(str(path))
        if (now.st_ino, now.st_mtime_ns, now.st_size) != (was.st_ino, was.st_mtime_ns, was.st_size):
            return {"ok": False, "message": "%s was changed just now: try again" % where}
        td.write_atomic(path, raw, was.st_mode & 0o7777)
    _, _, kind, value, title, _ = hits[0]
    return {"ok": True, "message": "Revoked: %s (%s)" % (copilot_title(kind, value, home) if kind == "dir" else title, where)}


def gone(where):
    return {"ok": False, "message": "That rule isn't in %s anymore" % where}


def is_copilot(argv, exe=""):
    """Is this process the Copilot CLI: its program or the script node (or a shell) runs is
    named copilot, or is @github/copilot's?"""
    def named(path):
        return os.path.basename(path) == "copilot" or "/@github/copilot/" in path

    if exe and named(exe[:-len(" (deleted)")] if exe.endswith(" (deleted)") else exe):
        return True
    if not argv:
        return False
    if named(argv[0]):
        return True
    program = os.path.basename(argv[0]).lstrip("-")
    if program not in NODE_NAMES + SHELL_NAMES:
        return False
    words = iter(argv[1:])
    for word in words:
        if not word.startswith("-"):
            return named(word)
        if program in SHELL_NAMES and not word.startswith("--") and "c" in word:
            return False  # (a command line, not a script)
        if program in NODE_NAMES:
            if word in ("-e", "--eval", "-p", "--print"):
                return False
            if word in NODE_VALUES:
                next(words, None)
    return False


def proc_file(d, name):
    try:
        return (d / name).read_bytes().decode("utf-8", "surrogateescape")
    except OSError:
        return None


def processes():
    """[(pid, parent, group, is it a Copilot, its folder in /proc or None)] of yours, or
    None where it can't be told."""
    out, uid = [], os.getuid()
    if (PROC / "self").exists():
        try:
            entries = [d for d in PROC.iterdir() if d.name.isdigit()]
        except OSError:
            return None
        for d in entries:
            line = proc_file(d, "stat")
            fields = line[line.rfind(")") + 2:].split() if line else []
            try:
                if len(fields) < 3 or fields[0] in "ZX" or d.stat().st_uid != uid:
                    continue
            except OSError:
                continue  # (it ended meanwhile)
            argv = [w for w in (proc_file(d, "cmdline") or "").split("\0") if w]
            try:
                exe = os.readlink(str(d / "exe"))
            except OSError:
                exe = ""
            out.append((int(d.name), int(fields[1]), int(fields[2]), is_copilot(argv, exe), d))
        return out
    try:
        r = subprocess.run(["ps", "-A", "-o", "pid=,ppid=,pgid=,uid=,args="], stdin=subprocess.DEVNULL, stdout=subprocess.PIPE,
                           stderr=subprocess.PIPE, universal_newlines=True, errors="replace", timeout=10)
    except (OSError, subprocess.SubprocessError):
        return None
    if r.returncode != 0:
        return None
    for line in r.stdout.splitlines():
        parts = line.split(None, 4)
        if len(parts) < 5 or not all(p.isdigit() for p in parts[:4]) or int(parts[3]) != uid:
            continue
        # (ps joins the words with spaces: a program's path may have some itself)
        program = re.match(r"^(/(?:(?! [/-]).)*?/copilot)(?: |$)", parts[4])
        out.append((int(parts[0]), int(parts[1]), int(parts[2]), is_copilot([program.group(1)] if program else parts[4].split()), None))
    return out


def uses_folder(d, folder):
    """Does the Copilot whose /proc folder is d keep its rules in folder? Yes too where it can't be told."""
    if d is None or any(w == "--config-dir" or w.startswith("--config-dir=") for w in (proc_file(d, "cmdline") or "").split("\0")):
        return True
    env = proc_file(d, "environ")
    if not env:
        return True
    env = dict(e.split("=", 1) for e in env.split("\0") if "=" in e)
    own = env.get("COPILOT_HOME") or (env["HOME"].rstrip("/") + "/.copilot" if env.get("HOME") else "")
    if not own.startswith("/"):
        return True
    try:
        os.stat(str(d / "root") + "/")
        return os.path.samefile(str(d / "root") + own, str(folder))  # (as it sees it: a container has files of its own)
    except FileNotFoundError:
        return not os.path.lexists(str(d / "root"))
    except OSError:
        return True


def copilot_running(own, folder):
    """([pids of Talpy Den's own Copilot still there], [pids of others]), of the ones that keep their
    rules in folder; None where it can't be told. own: the processes Talpy Den started: they, what they
    started and what's in their process groups are its own."""
    found = processes()
    if found is None:
        return None
    given = {int(p) for p in own}
    mine, more = set(given), True
    while more:
        more = {pid for pid, parent, group, _, _ in found if pid not in mine and (parent in mine or group in given)}
        mine |= more
    ones = [(pid, d) for pid, _, _, is_one, d in found if is_one and pid != os.getpid()]
    return sorted(p for p, _ in ones if p in mine), sorted(p for p, d in ones if p not in mine and uses_folder(d, folder))


def outside(there, folder):
    """Of copilot_running's answer, whether one that isn't Talpy Den's runs: True, False, or None where it can't be
    told; also in a container that sees only its own processes, with the folder from outside it (a home folder it
    shares, a volume): one out there may keep its rules in it too."""
    if there is None:
        return None
    if there[1]:
        return True
    try:
        own = os.readlink(str(PROC / "self/ns/pid")) != ALL_PIDS
    except OSError:
        own = False   # (no such thing here)
    return None if own and on_a_mount(folder) else False


def on_a_mount(folder):
    try:
        return os.stat(str(folder)).st_dev != os.stat("/").st_dev
    except OSError:
        return False


def own_pids(words, home):
    """The process ids --own names: as numbers, and by the token of an agent Talpy Den runs on this
    host (remote.py's record of it: "WPID WSTART APID ASTART"; none any more once it ended)."""
    out = {int(w) for w in words if w.isdigit() and int(w) > 1}
    folders = [Path(d) / "talpy-den/agents" for d in (os.environ.get("XDG_RUNTIME_DIR"), str(home) + "/.local/state") if d]
    for word in words:
        if not AGENT_TOKEN.match(word):
            continue
        for folder in folders:
            fields = (proc_file(folder, word) or "").split()
            if len(fields) >= 3 and fields[2].isdigit() and int(fields[2]) > 1:
                out.add(int(fields[2]))
    return out


def copilot_action(home, on, agent, rid, own, anyway):
    """--agent: what Copilot's file has now and whether a Copilot that isn't Talpy Den's own runs there
    ("running": True, False, None where it can't be told), or, with rid, that rule taken out ("outside": it wasn't,
    as one runs, or may)."""
    if agent != COPILOT:
        return {"ok": False, "message": "Talpy Den doesn't change that agent's rules"}
    if on:
        import remote
        args = ["--agent", agent] + (["--revoke", rid] if rid else []) + [w for o in own for w in ("--own", o)] + (["--anyway"] if anyway else [])
        return told_here(remote.host_answer(on, args, name="week.py", named="both"))
    folder = copilot_folder(home)
    if not rid:
        running = outside(copilot_running(own_pids(own, home), folder), folder)
        return {"ok": True, "message": "", "running": running, "copilot": copilot_permissions(home)}
    listed = copilot_permissions(home)
    if listed["problem"] or not any(r["id"] == rid for r in listed["rules"]):
        return {"ok": False, "message": listed["problem"] or "That rule isn't in %s anymore" % listed["where"]}
    running = None

    def refusal(wait=0):
        nonlocal running
        until = time.time() + wait
        while True:
            there = copilot_running(own_pids(own, home), folder)
            if there is None or not there[0] or time.time() >= until:
                break
            time.sleep(0.2)
        running = outside(there, folder)
        if there and there[0]:
            return {"ok": False, "message": "Talpy Den's own %s is still ending: try again" % COPILOT_NAME}
        if running is not False and not anyway:
            return {"ok": False, "outside": True,
                    "message": "%s runs there, outside Talpy Den" % COPILOT_NAME if running else "Talpy Den can't tell whether Copilot runs there"}
        return None
    answer = refusal(COPILOT_END_WAIT) or revoke_copilot(home, rid, refusal)
    return dict(answer, running=running)



# ---------------------------------------------------------------- plan limits


def plan_windows(cache_root, profiles, now_ms):
    """This computer's accounts' plan windows now, with how each filled up
    (the widget's usage history, usage.json): [{"account", "name", "windows":
    [{"key", "label", "resetsAt", "pct", "reset", "points": [[ms, pct], ...]}]}].
    One past its reset is at 0% with nothing filled yet, as on the Chats tab
    (talpy_den.py: limit_window). Every window the Chats tab shows is here,
    one with nothing on record too: a 5-hour window that hasn't started
    (no reply in the last 5 hours: Claude says 0%, no reset time) isn't in
    the history, which keeps only windows with a reset time. The numbers
    are the newest reading's (plan_limits, as the Chats tab's), when it's
    newer than the history's last point: the checks note one only as they
    run, and a Refresh's fetch comes in between."""
    data = td.own_json(cache_root / "usage.json")
    groups = data.get("groups") if isinstance(data, dict) and isinstance(data.get("groups"), dict) else {}
    logged_out = td.logged_out_notes(cache_root)
    out = []
    for gid, members in td.group_profiles(profiles):
        named = next((p for p in members if not p.is_default), members[0])
        # (a logged-out account's last status lines are no one's plan usage now, as on the Chats tab)
        now = None if all(td.needs_login(p, logged_out) for p in members) else \
            td.plan_limits(cache_root / "statusline", members, now_ms)
        newest = {w["key"]: w for w in (now or {}).get("windows") or ()}
        windows = []
        kept = groups.get(td.short_id(gid))
        for key, rec in kept.items() if isinstance(kept, dict) else ():
            points = td.good_points(rec.get("points")) if isinstance(rec, dict) else []
            if not points or key not in td.WINDOW_ORDER:
                continue
            resets = rec.get("resetsAt")
            w = newest.get(key)
            if w is not None and now["updatedAt"] > points[-1][0]:
                if w["reset"] or not td.same_window(resets, w["resetsAt"]):
                    continue  # (another window by now: as plan_limits has it, below)
                points = points + [[now["updatedAt"], w["pct"]]]
            step = max(1, len(points) // 60)  # (60 points draw it)
            reset = isinstance(resets, (int, float)) and resets <= now_ms
            windows.append({"key": key, "label": td.WINDOW_LABELS.get(key, key), "resetsAt": None if reset else resets,
                            "pct": 0 if reset else points[-1][1], "reset": reset,
                            "points": [] if reset else points[::step] + ([points[-1]] if (len(points) - 1) % step else [])})
        have = {w["key"] for w in windows}
        for w in (now or {}).get("windows") or ():
            if w["key"] in td.WINDOW_ORDER and w["key"] not in have:
                windows.append({"key": w["key"], "label": w["label"], "resetsAt": w["resetsAt"],
                                "pct": w["pct"], "reset": w["reset"], "points": []})
        windows.sort(key=lambda w: td.WINDOW_ORDER.index(w["key"]))
        if windows:
            out.append({"account": td.short_id(gid), "name": named.label, "windows": windows})
    return out


# ---------------------------------------------------------------- how your limits changed
#
# The Recap's folded *How your limits changed*: how much a full 5-hour window
# and a full week of each account's plan hold, at API prices, week by week.
# A window's size is what the account's chats used from its start up to a
# reading of it, divided by the share of it that reading says was used. The
# readings are the ones Talpy Den kept (talpy_den.py: usage-past.json,
# usage.json) and the status-line snapshots; the usage is this cache's, each
# chat-hour's API cost spread over its 5-minute buckets by their weight. An
# estimate: use elsewhere (claude.ai, other computers) counts toward the
# limits but isn't here. Run only by --limits, when you unfold it.

LIMITS_DAYS = td.USAGE_PAST_DAYS
LIMITS_LOCK_WAIT_S = 2
LIMIT_FIVE_MIN_PCT = 50  # a 5-hour window read this full or more tells its size
LIMIT_WEEK_MIN_PCT = 20  # (weekly readings are whole percents: one of 5% could be 4.5 or 5.5)
LIMIT_CHANGE_PCT = 10  # a smaller difference between two weeks is noise
LIMIT_CHANGE_WINDOWS = 3  # 5-hour windows each of two weeks needs before they're compared
LIMIT_UNKNOWN_SHARE = 0.10  # a window with more of its usage in chats no account is known for is left out
# A reading that went down without a reset: the plan's limits changed then (a
# plan change, or Anthropic's). Readings of one window from different sources
# (Claude Code's own copy, the status line) differ by a few points, so only a
# drop from at least this much, by this many points, to at most this share
# (and the next reading as low) counts
LIMIT_DROP_FROM = 10
LIMIT_DROP_POINTS = 5
LIMIT_DROP_SHARE = 0.8
LIMIT_EVENT_JOIN_MS = 2 * HOUR_MS  # drops of several windows this close are one change
# A reading that went up by more than this computer's usage between it and
# the one before explains (by at least this much, to at least this share
# more, within this time): the limits got smaller (a smaller plan). Usage
# elsewhere (claude.ai) raises a reading too, so a rise counts only when the
# windows rose by the same factor together (a limit change scales them all
# alike; usage adds to each by its own size), or the week rose and stayed up
LIMIT_RISE_POINTS = 5
LIMIT_RISE_SHARE = 1.25
LIMIT_RISE_GAP_MS = 30 * 60_000
LIMIT_RISE_EXPLAINED = 0.25  # usage between that would explain at most this part of the rise
# A size from windows (or one week's readings) this far apart, the largest over
# the smallest, or from fewer than LIMIT_CHANGE_WINDOWS 5-hour windows, is
# rough: shown as its range, and no change is told from it
LIMIT_ROUGH_SPREAD = 1.5
FAMILIES = ("fable", "mythos", "opus", "sonnet", "haiku")
WEEK_MS = 7 * DAY_MS
UNKNOWN = "?"


def family_of(name):
    """The model family in a price key's model or a window's key, or None."""
    name = (name or "").lower()
    return next((f for f in FAMILIES if f in name), None)


def limit_readings(cache_root, profiles, now_ms, plans, snapshots=True):
    """{account id: {window key: {2-minute slot of its reset: {"resetsAt",
    "plan", "points": {ms: pct}}}}}: every reading kept of the accounts'
    plan windows of the last LIMITS_DAYS, and the ended windows only the
    snapshots have (to keep in usage-past.json). A snapshot's reading is of
    when it was written: Claude Code writes the status line again with newer
    plan usage also when the chat itself didn't reply. snapshots=False: only
    the two files Talpy Den keeps (usage-past.json, usage.json), as the
    Recap's Your plan reads them (cheap)."""
    cutoff = now_ms - LIMITS_DAYS * DAY_MS
    groups = {td.short_id(gid): members for gid, members in td.group_profiles(profiles)}
    out, archived = {}, set()

    def add(aid, key, resets, plan, points):
        if not isinstance(aid, str) or not isinstance(key, str) or not isinstance(resets, (int, float)):
            return None  # (of another shape: another program may write in ~/.cache)
        if aid not in groups or not td.window_hours(key) or resets < cutoff:
            return None
        slot = round(resets / 120_000)
        w = out.setdefault(aid, {}).setdefault(key, {}).get(slot)
        if w is None:
            w = out[aid][key][slot] = {"resetsAt": int(resets), "plan": plan, "points": {}}
        w["plan"] = w["plan"] or plan
        start = resets - td.window_hours(key) * HOUR_MS - 60_000
        for p in td.good_points(points):  # (one from before the window began is no reading of it)
            if p[0] >= start:
                w["points"][int(p[0])] = float(p[1])
        return slot

    past = td.own_json(cache_root / td.USAGE_PAST_FILE)
    for w in past.get("windows") or [] if isinstance(past, dict) and isinstance(past.get("windows"), list) else []:
        if isinstance(w, dict):
            slot = add(w.get("group"), w.get("key"), w.get("resetsAt"), w.get("plan"), w.get("points") or [])
            if slot is not None:
                archived.add((w["group"], w["key"], slot))
    current = td.own_json(cache_root / "usage.json")
    current = current.get("groups") if isinstance(current, dict) and isinstance(current.get("groups"), dict) else {}
    for aid, keys in current.items():
        for key, rec in (keys.items() if isinstance(keys, dict) else ()):
            if isinstance(rec, dict):
                add(aid, key, rec.get("resetsAt"), plans.get(aid), rec.get("points") or [])
    for aid, members in groups.items() if snapshots else ():
        reals = [p.real for p in members]
        for mtime, path in td.snapshot_files(cache_root / "statusline", members):
            snap = td.own_json(path)
            limits = snap.get("rate_limits") if isinstance(snap, dict) else None
            if not isinstance(limits, dict) or not td.snapshot_of(snap, reals):
                continue
            at = td.limits_read_at(snap, int(mtime * 1000))  # (an idle chat's numbers come again later)
            for key, w in limits.items():  # (a snapshot doesn't say the plan it was on)
                if isinstance(w, dict) and td.number(w.get("used_percentage")) is not None:
                    add(aid, key, td.to_ms(w.get("resets_at")), None, [[at, w["used_percentage"]]])
    ended = [{"group": aid, "key": key, "plan": w["plan"], "resetsAt": w["resetsAt"],
              "points": td.past_points(key, [[t, w["points"][t]] for t in sorted(w["points"])])}
             for aid, keys in out.items() for key, slots in keys.items() for slot, w in slots.items()
             if w["resetsAt"] <= now_ms and (aid, key, slot) not in archived and w["points"]]
    return out, ended


def chat_signs(profiles, by_profile, chat_ids):
    """{chat id: [(ms, account id)], oldest first}: when an account took up a
    chat shared between accounts: your prompts to it in each profile's
    history.jsonl, and its background job's timeline (jobs/<id>/)."""
    signs = {}
    if not chat_ids:
        return signs
    for p in profiles:
        aid = by_profile.get(p.key)
        if aid is None:
            continue
        for e in td.history_all(p):
            ms = td.number(e.get("timestamp"))
            if e.get("sessionId") in chat_ids and ms is not None:
                signs.setdefault(e["sessionId"], []).append((int(ms), aid))
        try:
            jobs = list((p.path / "jobs").iterdir())
        except OSError:
            jobs = []
        for job in jobs:
            state = td.read_json(job / "state.json")
            sid = state.get("sessionId") if isinstance(state, dict) else None
            if sid not in chat_ids:
                continue
            try:
                with open(job / "timeline.jsonl", encoding="utf-8") as f:
                    for line in f:
                        try:
                            ms = td.to_ms(json.loads(line).get("at"))
                        except (ValueError, AttributeError):
                            continue
                        if ms:
                            signs.setdefault(sid, []).append((ms, aid))
            except OSError:
                pass
    for v in signs.values():
        v.sort()
    return signs


class AccountUsage:
    """One account's usage over time, in 5-minute buckets: API cost (all and
    by model family), tokens (fresh input and cache writes, output, cache
    reads) and the API cost of each of those kinds, the cost of buckets that
    may be another account's (a shared chat with no sign of who ran it
    then), and Claude's turns."""

    def __init__(self):
        self.entries, self.unknown, self.turns, self.models = [], [], [], {}

    def done(self):
        self.entries.sort(key=lambda e: e[0])
        self.times = [e[0] for e in self.entries]
        self.cum = [(0.0, {}, (0.0,) * TOKEN_PARTS)]
        for _, usd, fams, tok in self.entries:
            c, f, k = self.cum[-1]
            f = dict(f)
            for fam, v in fams.items():
                f[fam] = f.get(fam, 0.0) + v
            self.cum.append((c + usd, f, tuple(a + b for a, b in zip(k, tok))))
        self.unknown.sort()
        self.unknown_times = [u[0] for u in self.unknown]
        self.unknown_cum = [0.0]
        for _, usd in self.unknown:
            self.unknown_cum.append(self.unknown_cum[-1] + usd)
        self.turns.sort()
        self.turn_starts = [t[0] for t in self.turns]

    def upto(self, x, family=None):
        """(cost, tokens) by time x: the buckets over by then, and of the one
        it falls in, the share of its 5 minutes gone."""
        i, j = bisect.bisect_right(self.times, x - BUCKET_MS), bisect.bisect_right(self.times, x)
        c, f, k = self.cum[i]
        cost, tok = (c if family is None else f.get(family, 0.0)), list(k)
        for ms, usd, fams, t in self.entries[i:j]:
            share = (x - ms) / BUCKET_MS
            cost += share * (usd if family is None else fams.get(family, 0.0))
            for n in range(TOKEN_PARTS):
                tok[n] += share * t[n]
        return cost, tok

    def used(self, lo, hi, family=None):
        """(API cost, [tokens fresh, output, cache reads, then the API cost of
        each of them]) between lo and hi."""
        a, b = self.upto(lo, family), self.upto(hi, family)
        return b[0] - a[0], [y - x for x, y in zip(a[1], b[1])]

    def unknown_cost(self, lo, hi):
        i, j = bisect.bisect_left(self.unknown_times, lo), bisect.bisect_right(self.unknown_times, hi)
        return self.unknown_cum[j] - self.unknown_cum[i]

    def first(self, lo, hi):
        """When the first bucket in [lo, hi] starts, or None."""
        i = bisect.bisect_left(self.times, lo)
        return self.times[i] if i < len(self.times) and self.times[i] <= hi else None

    def worked(self, lo, hi):
        """Claude's work (ms, every chat's) in [lo, hi]: a turn partly in it, by its share."""
        total = 0.0
        for k in range(bisect.bisect_left(self.turn_starts, lo - DAY_MS), bisect.bisect_right(self.turn_starts, hi)):
            start, end, work = self.turns[k]
            if end < lo:
                continue
            span = end - start
            total += work if span <= 0 else work * max(0, min(end, hi) - max(start, lo)) / span
        return total


def account_usage(chats, profiles, accounts):
    """{account id: AccountUsage} of these chats (chats_between's)."""
    by_profile, _ = account_ids(profiles)
    shared = {cid for cid, c in chats.items() if len(c["accounts"]) > 1}
    signs = chat_signs(profiles, by_profile, shared)
    usage = {a: AccountUsage() for a in accounts}
    for cid, c in chats.items():
        accts = [a for a in c["accounts"] if a in usage]
        if not accts:
            continue
        s = signs.get(cid) or []
        s_times = [x[0] for x in s]

        def who(ms):
            if len(c["accounts"]) == 1:
                return accts[0]
            i = bisect.bisect_right(s_times, ms) - 1
            return s[i][1] if i >= 0 and s[i][1] in accts else UNKNOWN
        for h, agg in c["hours"].items():
            hm = hour_ms(h)
            costs = []
            for key, t in agg.get("t", {}).items():
                parts = part_costs(key, t)
                usd = sum(parts) + t[5] * WEB_SEARCH  # (request_cost, from its parts)
                if usd > 0:
                    model = key.partition("|")[0]
                    costs.append((usd, family_of(model), (t[0] + t[3] + t[4], t[1], t[2]) + parts, price_model(model)[0]))
            if not costs:
                continue
            buckets = [(int(k), v) for k, v in agg.get("b", {}).items() if td.number(v) and v > 0]
            weight = sum(v for _, v in buckets)
            for k, v in (buckets if weight else [(0, 1.0)]):
                ms, share = hm + k * BUCKET_MS, v / (weight or 1.0)
                acct = who(ms)
                usd = sum(x[0] for x in costs) * share
                if acct == UNKNOWN:
                    for a in accts:
                        usage[a].unknown.append((ms, usd))
                    continue
                fams = {}
                for x in costs:
                    if x[1]:
                        fams[x[1]] = fams.get(x[1], 0.0) + x[0] * share
                    if x[3]:
                        usage[acct].models[x[3]] = usage[acct].models.get(x[3], 0.0) + x[0] * share
                tok = tuple(sum(x[2][i] for x in costs) * share for i in range(TOKEN_PARTS))
                usage[acct].entries.append((ms, usd, fams, tok))
        for t in c["turns"]:
            acct = who(t[0])
            if acct != UNKNOWN:
                usage[acct].turns.append((t[0], t[1], t[2]))
    for u in usage.values():
        u.done()
    return usage


def week_periods(weekly_resets, now_ms, cutoff):
    """[(from, until)]: an account's weeks, its weekly windows' where it has
    them, else 7 days at a time from them (from now, with none)."""
    spans = sorted({(r - WEEK_MS, r) for r in weekly_resets})
    out = set()
    if not spans:
        end = now_ms
        while end > cutoff:
            out.add((end - WEEK_MS, end))
            end -= WEEK_MS
        return sorted(out)
    s = spans[0][0]
    while s > cutoff:
        out.add((s - WEEK_MS, s))
        s -= WEEK_MS
    for i, (a, b) in enumerate(spans):
        out.add((a, b))
        nxt = spans[i + 1][0] if i + 1 < len(spans) else None
        e = b
        while (e < now_ms) if nxt is None else (e < nxt):
            stop = e + WEEK_MS if nxt is None else min(e + WEEK_MS, nxt)
            out.add((e, stop))
            e = stop
    return sorted(out)


def counted_from(points, start):
    """Where a window's usage counts from: its start, or later, its last reading
    at 0% before it rose (a weekly limit that began in the middle of its
    window counted from then), to its 5 minutes."""
    zero = None
    for t, pct in points:
        if pct > 0:
            break
        zero = t
    return max(start, zero - zero % BUCKET_MS) if zero is not None else start


def begun_late(lo, start):
    """Whether a window counted from lo (counted_from) is partial: the limit
    began more than a day into it, so its readings tell only that part."""
    return lo - start > DAY_MS


def window_measure(u, key, w, now_ms, weekly=None, span=(0, float("inf"))):
    """A window's size and what goes with it, or None: 5-hour: from its
    fullest reading (LIMIT_FIVE_MIN_PCT or more); weekly: the median of its
    readings of LIMIT_WEEK_MIN_PCT or more; only the readings in span (an
    era: the plan's limits the same all through it; a reading after a change
    gives the window's usage from its start in the new limits). weekly: the
    week's window, for the share of it this 5-hour window took (measured)."""
    length = td.window_hours(key) * HOUR_MS
    start = w["resetsAt"] - length
    every = [(t, w["points"][t]) for t in sorted(w["points"]) if start <= t <= min(w["resetsAt"], now_ms)]
    lo = counted_from(every, start)
    points = [(t, p) for t, p in every if span[0] <= t < span[1]]
    if lo < span[0]:  # (begun before the limits changed: a full one may have been more than full)
        points = [(t, p) for t, p in points if p < 100]
    if not points:
        return None
    family = family_of(key) if key != "five_hour" else None
    if key == "five_hour":
        top = max(p for _, p in points)
        if top < LIMIT_FIVE_MIN_PCT:
            return None
        t = next(t for t, p in points if p == top)
        cost, tok = u.used(lo, t)
        unknown = u.unknown_cost(lo, t)
        if cost <= 0 or unknown > LIMIT_UNKNOWN_SHARE * (cost + unknown):
            return None
        first = u.first(lo, t) or lo
        m = {"start": start, "at": t, "pct": top, "cost": cost, "full": cost / top * 100,
             "wallMs": (t - first) / top * 100, "workMs": u.worked(first, t) / top * 100,
             "tokens": [v / top * 100 for v in tok[:3]], "costs": [v / top * 100 for v in tok[3:]], "plan": w["plan"]}
        if weekly and lo >= span[0]:  # the weekly % this window's usage took, read at the same moments
            wp = [(x, weekly["points"][x]) for x in sorted(weekly["points"]) if span[0] <= x < span[1]]
            before = [p for x, p in wp if x <= lo]
            at = [p for x, p in wp if x <= t]
            if before and at and at[-1] > before[-1] and lo >= counted_from(wp, weekly["resetsAt"] - WEEK_MS):
                m["share"] = (at[-1] - before[-1]) / top * 100
        return m
    sizes = []
    for t, pct in points:
        if pct >= LIMIT_WEEK_MIN_PCT:
            cost, _ = u.used(lo, t, family)
            unknown = u.unknown_cost(lo, t)
            if cost > 0 and unknown <= LIMIT_UNKNOWN_SHARE * (cost + unknown):
                sizes.append(cost / pct * 100)
    if not sizes:
        return None
    return {"start": start, "cost": statistics.median(sizes), "pct": max(p for _, p in points), "plan": w["plan"],
            "from": lo, "partial": begun_late(lo, start), "lo": min(sizes), "hi": max(sizes)}


def upper_size(sizes, steady_from=LIMIT_CHANGE_WINDOWS):
    """A window's size from its measurements (what this computer's usage
    says each window held, $), or None. Use the plan saw but this computer
    didn't (claude.ai, your phone, other computers, SSH hosts) only ever
    makes a measurement smaller, so the middle of them is too low; the size
    is the middle of the largest third of them, of at least three (one wild
    measurement alone doesn't make it): {"cost", "n" (measurements), "lo",
    "hi" (the range it rests on, the largest left out from three on), and
    "rough" from fewer than steady_from of them, or when that range is
    over LIMIT_ROUGH_SPREAD: then it's said as that range}."""
    s = sorted(sizes, reverse=True)
    if not s:
        return None
    top = s[:max(3, -(-len(s) // 3))]
    hi = top[1] if len(top) >= 3 else top[0]
    out = {"cost": round(statistics.median(top), 2), "n": len(s), "lo": round(top[-1], 2), "hi": round(hi, 2)}
    if len(s) < steady_from or hi > top[-1] * LIMIT_ROUGH_SPREAD:
        out["rough"] = True
    return out


def week_size(weeks):
    """A weekly window's size from the weeks that measured it (each: the
    middle of its readings' sizes, window_measure), or None: one week's as
    it is (its range when its readings were too far apart), several: their
    upper end (upper_size: use not seen here only makes a week smaller)."""
    if not weeks:
        return None
    if len(weeks) == 1:
        w = weeks[0]
        out = {"cost": w["cost"], "n": 1}
        if w.get("rough"):
            out.update(rough=True, lo=w["lo"], hi=w["hi"])
        return out
    return upper_size([w["cost"] for w in weeks], steady_from=1)


def change_from(periods, get, enough, rough):
    """When the newest steady change from one week to the next begins, in an
    era's weeks (oldest first), or None: a size is measured from then. A
    week's upper end moves a tenth or more from one week to the next with
    no change (unseen use, your mix), so only one of LIMIT_ROUGH_SPREAD or
    more counts here, both weeks enough and not rough (a change the
    readings saw makes an era of its own: limit_events)."""
    have = [p for p in periods if get(p)]
    for prev, last in reversed(list(zip(have, have[1:]))):
        a, b = get(prev), get(last)
        if enough(prev) and enough(last) and not (rough(prev) or rough(last)) and max(a, b) >= min(a, b) * LIMIT_ROUGH_SPREAD:
            return last["from"]
    return None


def plan_weeks(keys, hits, now_ms):
    """How full each of an account's weeks (its main weekly window) got, from
    its kept readings: [{"from", "until" (its reset), "pct" (week_fill; 100
    when it ran out), "ranOutAt" (when its readings reached 100%, or a usage
    limit stopped a chat until the week's reset: a weekly limit; else None),
    "fiveFull", "fiveUsed" (full_windows: the 5-hour windows begun in it),
    "now" (going on), and "countedFrom" when partial: begun_late, its
    readings begin later at 0% while a 5-hour window of it that ended
    before then had read LIMIT_FIVE_MIN_PCT or more (the weekly limit began
    during it; a week begun with days off has its first reading at 0%
    too, but nothing used before), so pct is the use of only that part of
    it; its 5-hour windows are all of the week's}], oldest first. hits:
    the account's chats' usage limits [(ms, reset or None)]."""
    fives = list((keys.get("five_hour") or {}).values())
    out = []
    for w in sorted((keys.get("seven_day") or {}).values(), key=lambda w: w["resetsAt"]):
        if not w["points"]:
            continue
        start = w["resetsAt"] - WEEK_MS
        lo = counted_from(sorted(w["points"].items()), start)
        pct, ran_out = week_fill(w)
        if ran_out is None:  # (a 5-hour limit resets within 5 hours: one that holds longer, as the week ends, is the week's)
            ran_out = next((t for t, r in sorted(hits, key=lambda h: h[0]) if start <= t <= w["resetsAt"] and r and r - t > 5 * HOUR_MS
                            and abs(r - w["resetsAt"]) <= FULL_RESET_MS), None)
        five_full, five_used = full_windows(keys, start, w["resetsAt"], hits)
        out.append({"from": start, "until": w["resetsAt"], "pct": 100.0 if ran_out is not None else round(pct, 1),
                    "ranOutAt": ran_out, "fiveFull": five_full, "fiveUsed": five_used, "now": w["resetsAt"] > now_ms})
        if begun_late(lo, start) and any(start <= f["resetsAt"] - 5 * HOUR_MS and f["resetsAt"] <= lo
                                         and max(f["points"].values(), default=0) >= LIMIT_FIVE_MIN_PCT for f in fives):
            out[-1]["countedFrom"] = lo
    return out


def steady_readings(pts, used=None):
    """A window's readings [(ms, pct)] without the ones out of line with those
    around them: a run that drops under the reading before it (or jumps over
    it) by a change's size and comes back to about it within
    LIMIT_EVENT_JOIN_MS is no change of the limits but a stale reading (a
    chat's status line written again with the numbers it had when it last
    replied), so it's left out. Within a window the readings only go up,
    but for a few points between sources, so a drop of LIMIT_DROP_POINTS is
    out of line; a jump only when the usage between doesn't explain it
    (used(t0, a, t, p): whether it does; not known: a jump stays)."""
    out, i = [], 0
    while i < len(pts):
        t, p = pts[i]
        if out:
            t0, a = out[-1]
            dip = p <= a - LIMIT_DROP_POINTS
            jump = p >= a + LIMIT_RISE_POINTS and used is not None and not used(t0, a, t, p)
            back = None
            for j in range(i + 1, len(pts) if dip or jump else i + 1):
                if pts[j][0] - t > LIMIT_EVENT_JOIN_MS:
                    break
                if pts[j][1] >= a - LIMIT_DROP_POINTS and (dip or pts[j][1] <= a + LIMIT_RISE_POINTS):
                    # (and stays back: the one after isn't where the run went again, else that was the stale one)
                    after = pts[j + 1][1] if j + 1 < len(pts) else None
                    if after is None or (after >= a - LIMIT_DROP_POINTS if dip else after <= p - LIMIT_RISE_POINTS):
                        back = j
                    break
            if back is not None:
                i = back
                continue
        out.append((t, p))
        i += 1
    return out


def limit_events(keys, u=None):
    """When the plan's limits changed (a plan change, or Anthropic's): a
    window's reading went down without a reset (bigger limits), or up by
    more than this computer's usage between explains (smaller ones, u: the
    account's usage): [{"at", "factors": {window key: how many times what it
    held before it holds now}}], oldest first. Reading noise makes none: a
    reading that comes back to where the readings were is left out
    (steady_readings); changes of one window close together count as their
    net change, from the reading before them to the last, and a net of about
    1 (what wouldn't count as a change) is none; and a change has to hold: the
    reading after it must still be nearer its new level than the old one
    (none after it: it can't be told from a stale reading). A rise counts
    only when a week's window rose too (usage elsewhere raises a 5-hour
    window's readings as well)."""
    found = []  # (ms, key, factor)
    for key, slots in keys.items():
        family = family_of(key) if key != "five_hour" else None
        for w in slots.values():
            start = w["resetsAt"] - td.window_hours(key) * HOUR_MS
            raw = sorted(w["points"].items())
            lo = counted_from(raw, start)

            def unexplained(t0, a, t, b):
                """A rise from a (at t0) to b (at t) that this computer's usage between doesn't explain."""
                before, _ = u.used(lo, t0, family)
                between, _ = u.used(t0, t, family)
                # (what the usage between would add, at the size the reading before tells)
                return before > 0 and between / before * a <= LIMIT_RISE_EXPLAINED * (b - a)
            pts = steady_readings(raw, None if u is None else lambda t0, a, t, b: t0 <= lo or not unexplained(t0, a, t, b))

            def change(i):
                (t0, a), (t, b) = pts[i - 1], pts[i]
                if a >= LIMIT_DROP_FROM and 0 < b <= a - LIMIT_DROP_POINTS and b <= a * LIMIT_DROP_SHARE:
                    return True
                return u is not None and a > 0 and b >= a + LIMIT_RISE_POINTS and b >= a * LIMIT_RISE_SHARE \
                    and t - t0 <= LIMIT_RISE_GAP_MS and t0 > lo and unexplained(t0, a, t, b)
            runs = []  # (the changes close together: their readings' indexes)
            for i in range(1, len(pts)):
                if change(i):
                    if runs and pts[i][0] - pts[runs[-1][-1]][0] <= LIMIT_EVENT_JOIN_MS:
                        runs[-1].append(i)
                    else:
                        runs.append([i])
            for run in runs:
                (ta, a), (tb, b) = pts[run[0] - 1], pts[run[-1]]
                if a <= 0 or b <= 0:
                    continue
                f = a / b  # (the same usage read as a different share: a drop is seen with nothing used between)
                if 1 / LIMIT_RISE_SHARE < f < 1 / LIMIT_DROP_SHARE:
                    continue  # (about 1: no change)
                mid = (a + b) / 2
                after = pts[run[-1] + 1][1] if run[-1] + 1 < len(pts) else None
                if after is None or ((after >= mid) if b < a else (after <= mid)):
                    continue  # (it didn't hold)
                # (when: the first reading of them at the new level)
                at = next((t for t, p in pts[run[0]:run[-1] + 1] if ((p < mid) if b < a else (p > mid))), tb)
                found.append((at, key, f))
    events = []
    for t, key, f in sorted(found):
        if events and t - events[-1]["at"] <= LIMIT_EVENT_JOIN_MS and (f > 1) == (events[-1]["up"]):
            events[-1]["factors"].setdefault(key, round(f, 2))
        else:
            events.append({"at": t, "factors": {key: round(f, 2)}, "up": f > 1})
    return [{"at": e["at"], "factors": e["factors"]} for e in events
            if e["up"] or any(k != "five_hour" for k in e["factors"])]


def limit_eras(events, labels, now_ms, current_plan):
    """The account's stretches of time with the same limits, oldest first:
    [{"from", "until", "plan", "factors" (of the change it began with)}],
    split where a reading went down (events) and where its windows' plan
    changed between two of them (labels: [(when a window was last seen, the
    plan it was on)], oldest first; none of its readings saw that change)."""
    bounds = [e["at"] for e in events]
    prev = None
    for start, plan in labels:
        if prev is not None and not same_plan(prev, plan) and all(abs(start - b) > DAY_MS for b in bounds):
            bounds.append(start)
        prev = plan
    edges = [0] + sorted(set(bounds)) + [now_ms + 1]
    eras = []
    for i in range(len(edges) - 1):
        f, t = edges[i], edges[i + 1]
        inside = [p for s, p in labels if f <= s < t]
        newest = i == len(edges) - 2
        plan = (current_plan or (inside[-1] if inside else None)) if newest else (inside[-1] if inside else None)
        event = next((e for e in events if e["at"] == f), None)
        eras.append({"from": f, "until": t, "plan": plan, "factors": event["factors"] if event else {}})
    return eras


def share_factor(f5, f7):
    """How a change of the limits changed a 5-hour window's share of the week:
    1 when both changed alike (their readings are whole percents: a few
    percent apart is the same)."""
    if not (f5 and f7):
        return None
    return 1.0 if abs(f5 / f7 - 1) * 100 < LIMIT_CHANGE_PCT else f5 / f7


def same_plan(a, b):
    """The same plan: equal, or one without its tier ("Team", as windows
    kept before the tier was noted say, and "Team · standard seat"), or unknown."""
    return not a or not b or a == b or a.startswith(b + " ") or b.startswith(a + " ")


def limit_change(periods, get, enough, eras, factor=None, rough=None):
    """How the newest week with a value (get) differs from the one before with
    one: {"kind": "change"|"same"|"new"|"few"|"rough", "pct", "against" (that
    week's start)}; "new": no week before had it, though the account was in
    use (a limit that began); "few": one of them rests on too few readings
    (enough), "rough": on readings too far apart (rough), to compare. In
    the first week after the limits changed (eras):
    {"kind": "limits", "factor" (factor: of the change's readings, else of
    the sizes before and after), "at", "from", "to" (the plans)}."""
    have = [p for p in periods if get(p)]
    if not have:
        return None
    newest = len(eras) - 1
    mine = [p for p in have if p["era"] == newest]
    if newest > 0 and len(mine) < 2:
        before = [p for p in have if p["era"] < newest]
        f = factor
        if f is None and mine and before:
            f = get(mine[-1]) / get(before[-1])
        if before or f is not None:
            era = eras[newest]
            return {"kind": "limits", "factor": round(f, 2) if f else None, "at": era["from"],
                    "from": eras[newest - 1]["plan"], "to": era["plan"]}
    have = [p for p in have if p["era"] == have[-1]["era"]]
    last = have[-1]
    if len(have) == 1:
        active = [p for p in periods if p["until"] <= last["from"] and p["fiveHour"] and p["era"] == last["era"]]
        return {"kind": "new" if active else "few", "against": active[-1]["from"] if active else None}
    prev = have[-2]
    if not (enough(prev) and enough(last)):
        return {"kind": "few", "against": prev["from"]}
    if rough is not None and (rough(prev) or rough(last)):
        return {"kind": "rough", "against": prev["from"]}
    diff = get(last) / get(prev) - 1 if get(prev) else 0.0
    return {"kind": "change" if abs(diff) * 100 >= LIMIT_CHANGE_PCT else "same", "pct": round(diff * 100),
            "against": prev["from"]}


def limit_history(cache_root, profiles, now_ms, account="", home=None):
    """How much a full window of each account's plan holds, week by week, and
    how that changed (the Recap's *How your limits changed*)."""
    home = home or Path.home()
    cutoff = now_ms - LIMITS_DAYS * DAY_MS
    _, accounts = account_ids(profiles)
    plans = {}
    for gid, members in td.group_profiles(profiles):
        plans[td.short_id(gid)] = next((p.plan_detail for p in members if p.plan), None)
    readings, ended = limit_readings(cache_root, profiles, now_ms, plans)
    if ended:  # (the snapshots' readings of ended windows, kept before Claude Code's cleanup takes them)
        # (the status checks hold the lock while they write usage-past.json
        # too, a moment every few seconds: waited for, up to LIMITS_LOCK_WAIT_S)
        deadline = time.time() + LIMITS_LOCK_WAIT_S
        while True:
            with td.ScanLock(td.state_dir(cache_root) / "tokens.lock") as lock:
                if lock.held:
                    try:
                        td.save_usage_past(cache_root, ended, now_ms)
                    except OSError:
                        pass
                    break
            if time.time() >= deadline:
                break
            time.sleep(0.05)
    wanted = [a for a in accounts if (not account or a["id"] == account) and readings.get(a["id"])]
    out = {"ok": True, "generatedAt": now_ms, "since": None, "accounts": []}
    if not wanted:
        return out
    cache = updated_cache(cache_root, profiles, now_ms)
    chats = chats_between(cache, profiles, cutoff - WEEK_MS, now_ms + 1, home)
    usage = account_usage(chats, profiles, [a["id"] for a in wanted])
    firsts = [t for a in wanted for slots in readings[a["id"]].values() for w in slots.values() for t in w["points"]]
    out["since"] = min(firsts) if firsts else None
    for a in wanted:
        aid, u, keys = a["id"], usage[a["id"]], readings[a["id"]]
        week_windows = sorted(keys.get("seven_day", {}).values(), key=lambda w: w["resetsAt"])
        # (a window's plan is the one it was on when last seen: an ended one's
        # when it ended, one going on now's today's, also a week begun before)
        labels = sorted((max(w["points"]) if w["points"] else w["resetsAt"], w["plan"])
                        for slots in keys.values() for w in slots.values() if w["plan"])
        events = limit_events(keys, u)
        eras = limit_eras(events, labels, now_ms, plans.get(aid))
        periods = []
        for k, era in enumerate(eras):  # (a week the limits changed in is two: before and after)
            for f, t in week_periods([w["resetsAt"] for w in week_windows], now_ms, cutoff):
                if max(f, era["from"]) < min(t, era["until"]):
                    periods.append({"from": max(f, era["from"]), "until": min(t, era["until"]), "era": k,
                                    "plan": era["plan"], "fiveHour": None, "weeks": {}, "share": None, "fill": None,
                                    "tokens": None, "costs": None, "fives": []})

        def period_at(ms, k):
            return next((p for p in periods if p["era"] == k and p["from"] <= ms < p["until"]), None)

        def weekly_at(ms):
            return next((w for w in week_windows if w["resetsAt"] - WEEK_MS <= ms < w["resetsAt"]), None)
        windows = []
        for k, era in enumerate(eras):
            span = (era["from"], era["until"])
            for w in sorted(keys.get("five_hour", {}).values(), key=lambda w: w["resetsAt"]):
                m = window_measure(u, "five_hour", w, now_ms, weekly_at(w["resetsAt"] - 5 * HOUR_MS), span)
                p = period_at(m["at"], k) if m else None
                if p is not None:
                    p["fives"].append(m)
                    windows.append({"start": m["start"], "at": m["at"], "pct": m["pct"], "full": round(m["full"], 2),
                                    "plan": era["plan"], "era": k})
            for key, slots in keys.items():
                if key == "five_hour":
                    continue
                for w in slots.values():
                    m = window_measure(u, key, w, now_ms, span=span)
                    p = period_at(max(m["start"] + 1, era["from"]), k) if m else None
                    if p is not None:
                        p["weeks"][key] = {"cost": round(m["cost"], 2), "pct": m["pct"]}
                        if m["partial"]:  # (a weekly limit that began during this window: counted from then)
                            p["weeks"][key].update(partial=True, countedFrom=m["from"])
                        if m["hi"] > m["lo"] * LIMIT_ROUGH_SPREAD:  # (its readings tell sizes too far apart)
                            p["weeks"][key].update(rough=True, lo=round(m["lo"], 2), hi=round(m["hi"], 2))
        by_era = {}  # (era: [(its week's start, a 5-hour window's measure)])
        for p in periods:
            fives = p.pop("fives")
            by_era.setdefault(p["era"], []).extend((p["from"], m) for m in fives)
            if fives:
                p["fiveHour"] = upper_size([m["full"] for m in fives])
                p["fill"] = {"wallMs": int(statistics.median(m["wallMs"] for m in fives)),
                             "workMs": int(statistics.median(m["workMs"] for m in fives))}
                p["tokens"] = {k: int(statistics.median(m["tokens"][i] for m in fives))
                               for i, k in enumerate(("fresh", "output", "cacheRead"))}
                # (what those tokens cost at API prices, by the same kinds: the bar of what fills a window)
                p["costs"] = {k: round(statistics.median(m["costs"][i] for m in fives), 4)
                              for i, k in enumerate(("fresh", "output", "cacheRead"))}
                # (from the two sizes when both are known: the weekly steps
                # a window takes are a few whole percents, too coarse alone)
                measured = [m["share"] for m in fives if "share" in m]
                week = p["weeks"].get("seven_day")
                if week:
                    p["share"] = {"pct": round(p["fiveHour"]["cost"] / week["cost"] * 100, 1), "how": "sizes",
                                  "measured": round(statistics.median(measured), 1) if measured else None}
                    if p["fiveHour"].get("rough") or week.get("rough"):
                        p["share"]["rough"] = True
                elif len(measured) >= 2:
                    p["share"] = {"pct": round(statistics.median(measured), 1), "how": "measured", "measured": None}
        periods = [p for p in periods if p["fiveHour"] or p["weeks"]]
        factors = eras[-1]["factors"]  # (of the change the newest limits began with)
        f5, f7 = factors.get("five_hour"), factors.get("seven_day")
        def rough_week(p, k="seven_day"):
            return bool(p["weeks"].get(k) and p["weeks"][k].get("rough"))
        changes = {"fiveHour": limit_change(periods, lambda p: p["fiveHour"] and p["fiveHour"]["cost"],
                                            lambda p: p["fiveHour"]["n"] >= LIMIT_CHANGE_WINDOWS, eras, f5,
                                            lambda p: p["fiveHour"].get("rough")),
                   # (a share of two sizes: as sure as the less sure of them)
                   "share": limit_change(periods, lambda p: p["share"] and p["share"]["pct"], lambda p: True, eras,
                                         share_factor(f5, f7), lambda p: (p["fiveHour"] or {}).get("rough") or rough_week(p))}
        week_keys = sorted({k for p in periods for k in p["weeks"]}, key=lambda k: (td.WINDOW_ORDER + [k]).index(k))
        for key in week_keys:
            # (a partial week, one the limit began in, isn't one to compare with)
            changes[key] = limit_change(periods, lambda p, k=key: p["weeks"].get(k) and not p["weeks"][k].get("partial")
                                        and p["weeks"][k]["cost"], lambda p: True, eras, factors.get(key),
                                        lambda p, k=key: rough_week(p, k))

        def holds(k):
            """What a window held in the era k, from every measurement of it
            (since the newest steady change from one week to the next, when
            one is told): the 5-hour window's upper end (upper_size); the
            share of the week a full one takes from the readings themselves
            (how far the week's reading moved while it filled: no prices),
            with LIMIT_CHANGE_WINDOWS of them, else from the two sizes; the
            week from the 5-hour window and that share, else from its own
            weeks; and what fills a 5-hour window, in tokens and by API
            price, in the mix of its measurements: one estimate, so all of
            them agree."""
            mine = [p for p in periods if p["era"] == k]
            since = change_from(mine, lambda p: p["fiveHour"] and p["fiveHour"]["cost"],
                                lambda p: p["fiveHour"]["n"] >= LIMIT_CHANGE_WINDOWS, lambda p: p["fiveHour"].get("rough"))
            fives = [m for f, m in by_era.get(k, ()) if since is None or f >= since]
            five = upper_size([m["full"] for m in fives])
            measured = [m["share"] for _, m in by_era.get(k, ()) if "share" in m]
            weeks = {}
            for key in week_keys:
                begun = change_from(mine, lambda p, key=key: p["weeks"].get(key) and not p["weeks"][key].get("partial")
                                    and p["weeks"][key]["cost"], lambda p: True, lambda p, key=key: rough_week(p, key))
                size = week_size([p["weeks"][key] for p in mine if key in p["weeks"] and (begun is None or p["from"] >= begun)])
                if size:
                    weeks[key] = dict(size, how="readings")
            share = None
            if len(measured) >= LIMIT_CHANGE_WINDOWS:
                share = {"pct": round(statistics.median(measured), 1), "how": "readings", "n": len(measured)}
                if five:  # (the week: that many full 5-hour windows)
                    times = 100 / share["pct"]
                    weeks["seven_day"] = {"cost": round(five["cost"] * times, 2), "n": five["n"], "lo": round(five["lo"] * times, 2),
                                          "hi": round(five["hi"] * times, 2), "how": "share"}
                    if five.get("rough"):
                        weeks["seven_day"]["rough"] = True
            elif five and weeks.get("seven_day"):
                share = {"pct": round(five["cost"] / weeks["seven_day"]["cost"] * 100, 1), "how": "sizes"}
                if five.get("rough") or weeks["seven_day"].get("rough"):
                    share["rough"] = True
            out = {"fiveHour": five, "share": share, "weeks": weeks, "fill": None, "tokens": None, "costs": None}
            if five:
                full = sum(m["full"] for m in fives) or 1.0
                out["fill"] = {"wallMs": int(statistics.median(m["wallMs"] for m in fives)),
                               "workMs": int(statistics.median(m["workMs"] for m in fives))}
                out["tokens"] = {kind: int(five["cost"] * sum(m["tokens"][i] for m in fives) / full)
                                 for i, kind in enumerate(("fresh", "output", "cacheRead"))}
                out["costs"] = {kind: round(five["cost"] * sum(m["costs"][i] for m in fives) / full, 4)
                                for i, kind in enumerate(("fresh", "output", "cacheRead"))}
            return out
        held = [holds(k) for k in range(len(eras))]

        def scaled(fields):
            return lambda v, f: dict(v, scaled=f, **{k: round(v[k] * f, 2) for k in fields if v.get(k) is not None})

        def newest(get, factor=None, scale=None):
            """The newest limits' value; none measured in them yet: the one
            before times the change (marked "scaled"), when the change's
            readings tell by how much."""
            v = get(held[-1])
            if v is not None or len(eras) == 1:
                return v
            v = next((get(h) for h in reversed(held[:-1]) if get(h)), None)
            return scale(v, factor) if v is not None and factor and scale else None
        now = {"fiveHour": newest(lambda h: h["fiveHour"], f5, scaled(("cost", "lo", "hi"))),
               "share": newest(lambda h: h["share"], share_factor(f5, f7), scaled(("pct",))),
               "fill": held[-1]["fill"],
               "tokens": newest(lambda h: h["tokens"], f5, scaled(("fresh", "output", "cacheRead"))),
               "costs": newest(lambda h: h["costs"], f5, scaled(("fresh", "output", "cacheRead"))),
               "weeks": {}}
        for key in week_keys:
            v = newest(lambda h, k=key: h["weeks"].get(k), factors.get(key), scaled(("cost", "lo", "hi")))
            if v:
                now["weeks"][key] = v
        model = max(u.models, key=u.models.get) if u.models else None
        prices = PRICES.get(model) if model else None
        equivalents = None
        if prices and (now["fiveHour"] or now["weeks"].get("seven_day")):
            def tokens_for(cost):
                return {"output": int(cost / prices[4] * 1e6), "input": int(cost / prices[0] * 1e6),
                        "cacheRead": int(cost / prices[3] * 1e6)} if cost else None
            equivalents = {"model": td.model_label("claude-" + model) or model,
                           "fiveHour": tokens_for(now["fiveHour"]["cost"] if now["fiveHour"] else 0),
                           "week": tokens_for(now["weeks"]["seven_day"]["cost"] if now["weeks"].get("seven_day") else 0)}
        hits = [(t, (c.get("limitResets") or {}).get(str(t))) for c in chats.values() if aid in c["accounts"] for t in c["limits"]]
        mine_first = min(t for slots in keys.values() for w in slots.values() for t in w["points"])
        out["accounts"].append({"id": aid, "name": a["name"], "plan": plans.get(aid) or a["plan"], "periods": periods,
                                "windows": windows, "changes": changes, "now": now, "equivalents": equivalents,
                                "events": [{"at": e["from"], "factors": e["factors"], "from": eras[i - 1]["plan"],
                                            "to": e["plan"]} for i, e in enumerate(eras) if i],
                                # (each stretch of the same limits with what a 5-hour window held in it: the chart's scales)
                                "eras": [{"from": e["from"] if i else mine_first, "until": min(e["until"], now_ms), "plan": e["plan"],
                                          "fiveHour": held[i]["fiveHour"]} for i, e in enumerate(eras)],
                                # (how full each week got: does the plan fit you?)
                                "weeks": plan_weeks(keys, hits, now_ms),
                                "since": mine_first})
    return out


# ---------------------------------------------------------------- currency
# The amounts are API prices in US dollars. In another currency they're
# turned at the European Central Bank's euro reference rates of the day
# (fetched at most every 6 hours, and only then; the last rates serve when
# that fails).

RATES_URL = "https://www.ecb.europa.eu/stats/eurofxref/eurofxref-daily.xml"
RATES_FILE = "rates.json"
RATES_EVERY_S = 6 * 3600  # (the ECB publishes once a working day, around 16:00 CET)
RATES_RETRY_S = 3600
RATE_LINE = re.compile(r"currency=['\"]([A-Z]{3})['\"]\s+rate=['\"]([0-9]+(?:\.[0-9]+)?)['\"]")
RATE_DAY = re.compile(r"time=['\"](\d{4}-\d{2}-\d{2})['\"]")
# The ECB's rates of the day this version was made: what the amounts are turned at when no newer ones could be
# fetched (a computer that can't reach ecb.europa.eu, behind a firewall or a proxy only an editor knows), so a
# currency picked is always the one shown, its date said
KEPT_RATES = {"date": "2026-12-04", "rates": {
    "USD": 1.0801, "JPY": 173.95, "CZK": 24.398, "DKK": 7.4731, "GBP": 0.83413, "HUF": 369.65, "PLN": 4.449,
    "RON": 5.3496, "SEK": 11.236, "CHF": 0.9223, "ISK": 137.0, "NOK": 10.7485, "TRY": 55.082, "AUD": 1.6444,
    "BRL": 6.1604, "CAD": 1.5412, "CNY": 7.2049, "HKD": 8.4613, "IDR": 19880.54, "ILS": 3.5488, "INR": 100.427,
    "KRW": 1425.57, "MXN": 21.3902, "MYR": 4.5235, "NZD": 2.0117, "PHP": 69.213, "SGD": 1.4002, "THB": 36.783,
    "ZAR": 18.889, "EUR": 1.0
}}


def parse_rates(text):
    """{"date", "rates": {code: units per euro}} of the ECB's daily XML, or None."""
    day = RATE_DAY.search(text)
    rates = {code: float(rate) for code, rate in RATE_LINE.findall(text) if float(rate) > 0}
    if not day or "USD" not in rates:
        return None
    rates["EUR"] = 1.0
    return {"date": day.group(1), "rates": rates}


def exchange_rates(cache_root, now_s, fetch=None):
    """The newest rates: the saved ones, fetched again when older than
    RATES_EVERY_S (after a failed try, not again for RATES_RETRY_S: the tab
    mustn't wait on a network that's down every time it reads)."""
    data = td.own_json(cache_root / RATES_FILE)
    data = data if isinstance(data, dict) else {}
    saved = data if isinstance(data.get("rates"), dict) and "USD" in data["rates"] else None
    if (saved and now_s - (td.number(data.get("fetchedAt")) or 0) < RATES_EVERY_S
            or "triedAt" in data and now_s - (td.number(data["triedAt"]) or 0) < RATES_RETRY_S):
        return saved
    try:
        if fetch is None:
            import urllib.request
            with urllib.request.urlopen(RATES_URL, timeout=5) as r:  # noqa: S310 (a fixed https address)
                text = r.read(200_000).decode("utf-8", "replace")
        else:
            text = fetch()
        got = parse_rates(text)
    except Exception:
        got = None
    if got is None:
        data["triedAt"] = now_s
    else:
        data = saved = dict(got, fetchedAt=now_s)
    try:
        td.write_json_atomic(cache_root / RATES_FILE, data)
    except OSError:
        pass
    return saved


def currency_of(code, cache_root, now_s, fetch=None):
    """{"code", "rate" (per US dollar), "date", "error"} for showing the amounts in code; "kept": at the rates
    this version came with (KEPT_RATES: none newer could be fetched)."""
    code = (code or "USD").upper()
    if code == "USD" or not re.match(r"^[A-Z]{3}$", code):
        return {"code": "USD", "rate": 1.0, "date": "", "error": ""}
    rates = exchange_rates(cache_root, now_s, fetch)
    kept = not rates or code not in rates["rates"] or rates["date"] < KEPT_RATES["date"]
    if kept:
        rates = KEPT_RATES
    if code not in rates["rates"]:
        return {"code": "USD", "rate": 1.0, "date": "", "error": "no %s rate from the European Central Bank" % code}
    got = {"code": code, "rate": rates["rates"][code] / rates["rates"]["USD"], "date": rates["date"], "error": ""}
    return dict(got, kept=True) if kept else got


def run_outs(hits):
    """The times the plan ran out, from the usage limits chats hit [(account,
    ms, when that limit resets or None, chat)]: an account's plan is out from
    a hit until that limit resets (the latest reset of the hits since, if one
    is later: a weekly limit hit while a 5-hour one is out), so every hit on
    it until then, by any chat, again and again, is the same time; one with
    no reset known holds it out for LIMIT_EPISODE_MS. [{"account", "from",
    "until", "chats": {chat: when it first stopped then}}], in time order."""
    runs, out = [], {}  # (out: account -> its run now)
    for account, t, resets, chat in sorted(hits, key=lambda h: h[1]):
        run = out.get(account)
        if run is None or t >= run["until"]:
            run = out[account] = {"account": account, "from": t, "until": t, "chats": {}}
            runs.append(run)
        run["until"] = max(run["until"], resets if resets and resets > t else t + LIMIT_EPISODE_MS)
        run["chats"].setdefault(chat, t)
    return runs


def plan_run_outs(hits):
    """(How often the plan ran out, how many chats that stopped: run_outs;
    a chat stopped counts once each time)."""
    runs = run_outs(hits)
    return len(runs), sum(len(r["chats"]) for r in runs)


def next_work(c, t):
    """When a chat worked again after a usage limit stopped it at t: the start
    of its next turn that no limit stopped (a try again that hit the limit
    is no work), or None."""
    stops = c["limits"]
    for turn in c["turns"]:
        s, e = turn[0], turn[1]
        if s > t and not any(s <= x <= e + 1000 for x in stops):
            return s
    return None


def held_ms(run, chats, lo, hi):
    """How long a time the plan ran out held chats in [lo, hi): each chat it
    stopped from its stop until the limit reset, or until that chat worked
    again if earlier (you went on another way), the chats joined (on the
    clock). chats: {chat key: chat}."""
    spans = []
    for key, t in run["chats"].items():
        c = chats.get(key)
        again = next_work(c, t) if c else None
        spans.append([t, min(run["until"], again) if again is not None else run["until"]])
    return int(covered(clipped(spans, lo, hi)))


# ---------------------------------------------------------------- your plan
# The Recap's Your plan: what these days meant for each account's plan, from
# the readings of its windows Talpy Den keeps (this computer's accounts:
# usage-past.json and usage.json, limit_readings without the snapshots) and
# the usage limits its chats hit.


def window_rises(w, baseline=False):
    """What a window's readings say was used in it: [(ms, points)], each rise
    of its steady readings (steady_readings: a stale one that comes back is
    left out) over the highest before it, from 0% at its start (a first
    reading). baseline: the first reading of this window the account has
    at all: when what it says was used isn't known, so it isn't counted. A
    drop that holds is a change of the limits: the use after it rises from
    there, and the use before it is said in the new limits too (the same
    use, a smaller share of the window: what the drop says), so a window's
    rises never add up to more than it holds."""
    high, out = 0.0, []
    for i, (t, p) in enumerate(steady_readings(sorted(w["points"].items()))):
        if i == 0 and baseline:
            high = p
        elif p > high:
            out.append((t, p - high))
            high = p
        elif p <= high - LIMIT_DROP_POINTS:
            out = [(x, r * p / high) for x, r in out]
            high = p
    return out


def account_rises(keys):
    """{window key: (when its readings begin, [(ms, points)] in time order)}:
    what an account's kept readings (limit_readings: {key: {slot: window}})
    say was used of each of its windows, and when (window_rises)."""
    out = {}
    for key, slots in keys.items():
        windows = [w for w in slots.values() if w["points"]]
        if not windows:
            continue
        first = min(min(w["points"]) for w in windows)
        out[key] = (first, sorted(r for w in windows for r in window_rises(w, min(w["points"]) == first)))
    return out


def risen(rises, lo, hi):
    """The points of a window used in [lo, hi) (account_rises' list)."""
    return sum(r for t, r in rises if lo <= t < hi)


def week_fill(w, until=None):
    """How full a weekly window got by until (ms; None: by its last reading):
    its steady readings' highest since the last change of the limits in it
    (a drop that holds: window_rises), and when it reached 100% (or None)."""
    high, full = 0.0, None
    for t, p in steady_readings(sorted(w["points"].items())):
        if until is not None and t >= until:
            break
        if p > high:
            high = p
        elif p <= high - LIMIT_DROP_POINTS:
            high, full = p, None
        if full is None and high >= 100:
            full = t
    return high, full


def weekly_windows(keys, lo, hi, now_ms, first=None):
    """The account's weekly windows (its main week, "seven_day") that [lo, hi)
    touches, oldest first: [{"from" (its start), "until" (its reset), "pct"
    (the points of it used in [lo, hi): window_rises), "full" (how full it
    got by hi: week_fill), "now" (going on)}]. first: when the account's
    readings of its week begin (that window's first reading is a baseline)."""
    out = []
    for w in sorted((keys.get("seven_day") or {}).values(), key=lambda w: w["resetsAt"]):
        start = w["resetsAt"] - WEEK_MS
        if not w["points"] or start >= hi or w["resetsAt"] <= lo:
            continue
        rises = window_rises(w, first is not None and min(w["points"]) == first)
        out.append({"from": start, "until": w["resetsAt"], "pct": round(risen(rises, lo, hi), 1),
                    "full": round(week_fill(w, hi)[0], 1), "now": w["resetsAt"] > now_ms})
    return out


FULL_RESET_MS = 30 * 60_000  # a limit's reset this near a 5-hour window's end is that window's (a message rounds it)


def full_windows(keys, lo, hi, hits=()):
    """(The 5-hour windows that ran full in [lo, hi), the 5-hour windows begun
    then with some used) of an account's kept readings: full, its steady
    readings reached 100% then, or a usage limit stopped one of its chats
    then that resets as the window ends (hits: [(ms, reset or None)]; the
    last reading before a stop is often a little short of 100%)."""
    full = used = 0
    for w in (keys.get("five_hour") or {}).values():
        pts = steady_readings(sorted(w["points"].items()))
        start = w["resetsAt"] - td.window_hours("five_hour") * HOUR_MS
        if lo <= start < hi and any(p > 0 for _, p in pts):
            used += 1
        at = next((t for t, p in pts if p >= 100), None)
        if at is None:
            at = next((t for t, r in sorted(hits, key=lambda h: h[0]) if start <= t <= w["resetsAt"] and r
                       and abs(r - w["resetsAt"]) <= FULL_RESET_MS), None)
        if at is not None and lo <= at < hi:
            full += 1
    return full, used


def plan_use(account, chats, rises, keys, lo, hi, now_ms):
    """What [lo, hi) meant for an account's plan (account: {"id", "name",
    "plan", "hosts"}; chats: the Recap's, keyed; rises: account_rises of its
    kept readings, or None (an SSH host's account: none here); keys: those
    readings): {"account", "name", "plan", "readings" (this computer keeps
    readings of its windows), "since" (when its readings of the week begin),
    "covered" (they cover these days whole), "weeks" ({weekly window: the
    points of it used, from since if later; several weeks: added up}),
    "weekly" (each week's own: weekly_windows), "fiveFull", "fiveUsed"
    (full_windows), "ranOut", "stopped" (run_outs), "heldMs" (held_ms)}."""
    aid = account["id"]
    mine = [c for c in chats.values() if aid in c["accounts"]]
    hits = [(aid, t, (c.get("limitResets") or {}).get(str(t)), c["key"]) for c in mine for t in c["limits"] if lo <= t < hi]
    runs = run_outs(hits)
    until = min(hi, now_ms)
    out = {"account": aid, "name": account["name"], "plan": account.get("plan"), "readings": rises is not None,
           "since": None, "covered": False, "weeks": {}, "weekly": [], "fiveFull": 0, "fiveUsed": 0, "ranOut": len(runs),
           "stopped": sum(len(r["chats"]) for r in runs), "heldMs": sum(held_ms(r, chats, lo, until) for r in runs)}
    if rises is None:
        return out
    since = rises["seven_day"][0] if "seven_day" in rises else None
    out.update(since=since, covered=since is not None and since <= lo)
    out["weeks"] = {key: round(risen(r, max(lo, first), hi), 1) for key, (first, r) in rises.items()
                    if key.startswith("seven_day") and first < hi}
    out["weekly"] = weekly_windows(keys, lo, hi, now_ms, since)
    out["fiveFull"], out["fiveUsed"] = full_windows(keys, lo, hi, [(t, r) for _, t, r, _ in hits])
    return out


def week_shares(costs, totals, used):
    """A project's or chat's share of each account's week in these days:
    its part of the account's amount at API prices (costs: {account: $},
    totals: the account's) times the points of its week these days used
    (used: {account: points}, only where the readings cover them):
    [{"account", "pct"}], the largest first. An estimate."""
    out = [{"account": a, "pct": round(cost / totals[a] * used[a], 1)} for a, cost in costs.items()
           if a in used and totals.get(a, 0) > 0 and cost > 0]
    return sorted(out, key=lambda s: -s["pct"])


def join_running(work):
    """The timeline's working stretches, joined where the same number of
    chats goes on within JOIN_MS of each other."""
    out = []
    for s, e, n in work:
        if out and out[-1][2] == n and s - out[-1][1] <= JOIN_MS:
            out[-1][1] = max(out[-1][1], e)
        else:
            out.append([s, e, n])
    return out


# ---------------------------------------------------------------- tips


def weigh(chats, w0, w1):
    """The usage of [w0, w1) as Claude Code's /usage weighs it, for the tips
    and where the usage went (usage_mix): its weight, the weights of each
    behavior (sums, W_*), the chats that ran long (running: [chat, hours
    active]) or carried over 150k of context (context: [chat, weight,
    requests]), the weight by effort level (efforts) and what the rules
    look at (5-minute buckets, attributions, large results, first contexts)."""
    weight, sums = 0.0, [0.0] * W_SIZE
    heavy = long_running = 0.0
    heavy_n = long_n = 0
    buckets, attrs, big, efforts = {}, {}, {}, {}
    starts, running, context = [], [], []
    for c in chats:
        mine, hours = [0.0] * W_SIZE, set()
        for h, agg in c["hours"].items():
            hm = hour_ms(h)
            if not (w0 <= hm < w1):
                continue
            for i, v in enumerate(agg["w"][:W_SIZE]):
                mine[i] += v
            if agg["w"][W_ALL]:
                hours.add(h)
            for b, v in agg["b"].items():
                buckets.setdefault(hm // BUCKET_MS + int(b), {})[c["key"]] = v
            for k, v in agg["a"].items():
                attrs[k] = attrs.get(k, 0) + v
            for k, (n, size) in agg["g"].items():
                g = big.setdefault(k, [0, 0])
                g[0] += n
                g[1] = max(g[1], size)
            for k, v in (agg.get("e") or {}).items():
                efforts[k] = efforts.get(k, 0) + v
        if not mine[W_ALL]:
            continue
        weight += mine[W_ALL]
        sums = [a + b for a, b in zip(sums, mine)]
        if mine[N_SUB] >= USAGE_SUBAGENT_REQUESTS or mine[W_SUB] / mine[W_ALL] > USAGE_SUBAGENT_SHARE:
            heavy += mine[W_ALL]
            heavy_n += 1
        if len(hours) >= USAGE_LONG_HOURS:
            long_running += mine[W_ALL]
            long_n += 1
            running.append((c, len(hours)))
        if mine[W_LONG]:
            context.append((c, mine[W_LONG], int(mine[N_LONG])))
        if c.get("startTokens"):
            starts.append(c["startTokens"])
    return {"weight": weight, "sums": sums, "heavy": heavy, "heavyN": heavy_n, "longRunning": long_running,
            "longN": long_n, "buckets": buckets, "attrs": attrs, "big": big, "efforts": efforts, "starts": starts,
            "running": running, "context": context}


def usage_tips(m):
    """Claude Code's /usage behaviors of weighed usage m (weigh), each a tip
    with its share of the usage ("pct", rounded; "shown": from
    USAGE_TIP_PCT), in its order; "attr": the attributions a tip of a
    subagent type, a skill, a plugin or an MCP server is about ([its own,
    those left out]: another period's share of the same, usage_before)."""
    weight, sums, out = m["weight"], m["sums"], []
    if weight <= 0:
        return out
    parallel, peak = 0.0, 0
    for chats_then in m["buckets"].values():
        peak = max(peak, len(chats_then))
        if len(chats_then) >= USAGE_PARALLEL:
            parallel += sum(chats_then.values())

    def tip(key, w, title, detail, command="", attr=None):
        pct = 100 * w / weight
        out.append({"key": key, "pct": round(pct), "title": title, "detail": detail, "command": command,
                    "shown": pct >= USAGE_TIP_PCT, "attr": attr})
        return pct >= USAGE_TIP_PCT

    # (its share is the Effort max row's in where the usage went: not said again in its detail;
    # nor a tip's share in any detail: the front ends show it beside the tip)
    tip("max_effort", sums[W_MAX], "Save max effort for hard tasks", "", "/effort xhigh")
    tip("workflow", sums[W_FLOW], "Save workflows for big tasks", "")
    biggest_start = max(m["starts"]) if m["starts"] else 0
    tip("always_on_context", sums[W_ON], "See what fills your context",
        "chats start with up to {} tokens before your first prompt".format(short_count(biggest_start))
        if biggest_start else "", "/context")
    tip("large_tool_results", sums[W_BIG], *big_result_tip(m["big"]))
    tip("cache_miss", sums[W_MISS], "Compact before you step away",
        "{:,} requests sent over 100k tokens the cache had let go".format(int(sums[N_MISS])), "/compact")
    tip("long_context", sums[W_LONG], "Start fresh when you switch tasks",
        "{:,} requests carried over 150k tokens of context".format(int(sums[N_LONG])), "/clear")
    tip("subagent_heavy", m["heavy"], "Give simple subagents a cheaper model",
        "subagents did most of the work in {} chats".format(m["heavyN"]))
    tip("high_parallel", parallel, "Run fewer chats at once", "up to {} at once".format(peak))
    tip("long_running", m["longRunning"], "Stop chats you no longer need",
        "{} ran for 8 hours or more".format(m["longN"]))
    attrs = m["attrs"]
    told = []  # (the skill and the subagents a tip names, with their usage: a plugin's tip leaves theirs out)
    if not any(t["key"] == "subagent_heavy" and t["shown"] for t in out):
        agent = top_attribution(attrs, "agent:")
        if agent and tip("agent", agent[1], 'Give "{}" subagents a cheaper model'.format(agent[0]), "",
                         attr=["agent:" + agent[0], []]):
            told.append(('"{}" subagents'.format(agent[0]), "agent:") + agent)
    skill = top_attribution(attrs, "skill:")
    if skill and tip("skill", skill[1], "Run /{} on a cheaper model".format(skill[0]), "", attr=["skill:" + skill[0], []]):
        told.append(("/" + skill[0], "skill:") + skill)
    plugin = top_attribution(attrs, "plugin:")
    if plugin:
        # One tip per cause: a plugin's skill ("plugin:skill") or subagents
        # count in the plugin too, on the same requests; the plugin's tip
        # is about the rest of its usage, if that is still a tenth
        mine = [(what, prefix + name, w) for what, prefix, name, w in told if name.startswith(plugin[0] + ":")]
        rest = plugin[1] - sum(w for _, _, w in mine)
        tip("plugin", rest, 'Review the "{}" plugin'.format(plugin[0]),
            "its usage besides " + " and ".join(what for what, _, _ in mine) if mine else "",
            attr=["plugin:" + plugin[0], [k for _, k, _ in mine]])
    mcp = top_attribution(attrs, "mcp:")
    if mcp:
        tip("mcp_server", mcp[1], "Turn off {} when you don't need it".format(mcp[0]), "", attr=["mcp:" + mcp[0], []])
    return out


def usage_before(t, before, then):
    """A /usage tip's share in the period before (before: its weigh; then:
    its tips' shares by key), of the same cause: a subagent type's, skill's,
    plugin's or MCP server's own (a plugin's without what this period's tip
    leaves out)."""
    if not before["weight"]:
        return 0
    if t["attr"]:
        own, less = t["attr"]
        a = before["attrs"]
        return round(100 * max(0.0, a.get(own, 0) - sum(a.get(k, 0) for k in less)) / before["weight"])
    return then.get(t["key"], 0)


def tip_chat(c, home, count):
    """A chat a tip names, as the tab's lists have it (chat_row: its name,
    where it is, what opens it), with the number the tip says of it (count:
    the hours it ran, its requests over 150k of context, the times you came
    back after its cache expired, the times a usage limit stopped it; the
    front ends write it, as the tab's other numbers)."""
    folder, host = c.get("folder") or "", c.get("host") or ""
    return {"name": c.get("name") or (os.path.basename(folder.rstrip("/")) if folder else "") or (c.get("id") or "")[:8],
            "chatId": c.get("id") or "", "host": host, "profileDir": (c.get("profiles") or [""])[0],
            "folder": folder if host else td.short_path(folder, home), "cwd": folder, "count": count}


def tip_chats(rows):
    """The chats a tip names (TIP_CHATS of them, the first first: (chat, home,
    count)), and how many more."""
    return [tip_chat(*r) for r in rows[:TIP_CHATS]], max(0, len(rows) - TIP_CHATS)


def tips(chats, w0, w1, total, waits, cold=None, home=None, weighed=None, before=None):
    """What would use less of your plan, from the period's usage: Claude
    Code's /usage behaviors (each with its share of the usage, from
    USAGE_TIP_PCT), then coming back to chats whose cache had expired (cold:
    spending()'s, its share of the amount, from USAGE_TIP_PCT too), how long
    Claude waited for you and the usage limits you hit. A tip that acts on
    chats names them ("chats": the chats that ran 8 hours or more, those
    that carried most over 150k of context, those it came back to after
    their cache expired, those a usage limit stopped; "more": how many it
    doesn't name). weighed: the period's weigh (else worked out); before:
    the period before's {"weighed", "cold": its cold resumes' share of its
    amount}, for each tip's share then ("before"; none: not compared)."""
    m = weighed if weighed is not None else weigh(chats, w0, w1)
    out = [t for t in usage_tips(m) if t["shown"]]
    out.sort(key=lambda t: -t["pct"])
    del out[TIPS_SHOWN:]
    then = {t["key"]: t["pct"] for t in usage_tips(before["weighed"])} if before and out else {}
    for t in out:
        t["before"] = usage_before(t, before["weighed"], then) if before else None
        del t["shown"], t["attr"]
        if t["key"] == "long_running":
            rows = sorted(m["running"], key=lambda r: (-r[1], r[0]["key"]))
            t["chats"], t["more"] = tip_chats([(c, home, n) for c, n in rows])
        elif t["key"] == "long_context":
            # (most such requests first, as each says; of as many, the most usage)
            rows = sorted(m["context"], key=lambda r: (-r[2], -r[1], r[0]["key"]))
            t["chats"], t["more"] = tip_chats([(c, home, n) for c, _w, n in rows])
    # Coming back to chats after their cache expired: what writing their
    # context again cost more than reading it, from a tenth of the amount
    cost = total.get("cost") or 0
    if cold and cold["count"] and cost > 0 and 100 * cold["cost"] / cost >= USAGE_TIP_PCT:
        once = cold["count"] == 1
        out.append({"key": "cold", "pct": round(100 * cold["cost"] / cost), "title": "Come back within the hour, or start fresh",
                    "detail": "you came back to a chat after its cache had expired once" if once else
                              "you came back to chats after their cache had expired {} times".format(cold["count"]),
                    "command": "", "before": before["cold"] if before else None,
                    "chats": [dict(c, count=c["resumes"]) for c in cold["chats"]],
                    "more": max(0, cold.get("chatCount", len(cold["chats"])) - len(cold["chats"]))})
    waited = covered(clipped(waits, w0, w1))
    if waited >= WAIT_TIP_MS:
        n = sum(1 for f, t in waits if w0 <= f < w1)
        out.append({"key": "waits", "pct": None, "title": "Let Claude go on without asking",
                    "detail": "it waited {} for your answers, {} times · auto mode, or allow what you always allow"
                              .format(td.spoken_duration(waited), n), "command": "/permissions", "before": None})
    if total.get("limits", 0) >= LIMIT_TIP:
        stops = total.get("limitStops") or 0
        stopped = sorted(((c, home, sum(1 for t in c["limits"] if w0 <= t < w1)) for c in chats
                          if any(w0 <= t < w1 for t in c["limits"])),
                         key=lambda r: (-max(t for t in r[0]["limits"] if w0 <= t < w1), r[0]["key"]))
        chats_named, more = tip_chats(stopped)
        out.append({"key": "limits", "pct": None, "title": "Let chats go on after a usage limit",
                    "detail": "your plan ran out {} times ({} stopped)"
                              .format(total["limits"], "1 chat" if stops == 1 else "{} chats".format(stops)),
                    "command": "", "before": None, "chats": chats_named, "more": more})
    return out


def usage_mix(m, before=None):
    """Where the usage of a period went (m: its weigh), weighed as /usage
    weighs it: [{"key", "pct", "before"}] for subagents ("subagents"),
    requests over 150k of context ("long_context") and each effort level
    ("effort:xhigh"; "effort:" what has no level noted: a chat read before
    Talpy Den kept them and deleted since, below max, or a model with no
    effort), the largest level first, each with its share in the period before (before:
    its weigh; None: not compared). What neither period has (under half a
    point) isn't listed."""
    def pct(w, of):
        return round(100 * w / of, 1) if of > 0 else 0.0

    def efforts(x):
        # (max effort is known of every request, also of a chat deleted before the levels were kept: W_MAX)
        e = {k: v for k, v in x["efforts"].items() if k != "max"}
        if x["sums"][W_MAX] > 0:
            e["max"] = x["sums"][W_MAX]
        e[""] = max(0.0, x["weight"] - sum(e.values()))
        return e

    now, then = efforts(m), efforts(before) if before else {}
    parts = [("subagents", m["sums"][W_SUB], before["sums"][W_SUB] if before else 0),
             ("long_context", m["sums"][W_LONG], before["sums"][W_LONG] if before else 0)]
    levels = sorted(set(now) | set(then), key=lambda k: (k == "", -now.get(k, 0), -then.get(k, 0), k))
    parts += [("effort:" + k, now.get(k, 0), then.get(k, 0)) for k in levels]
    out = []
    for key, w, wb in parts:
        p, b = pct(w, m["weight"]), pct(wb, before["weight"]) if before else None
        if p >= 0.5 or (b or 0) >= 0.5:
            out.append({"key": key, "pct": p, "before": b})
    return out


def top_attribution(attrs, prefix):
    found = [(k[len(prefix):], v) for k, v in attrs.items() if k.startswith(prefix)]
    return max(found, key=lambda kv: kv[1]) if found else None


def big_result_tip(big):
    """(title, detail, command) about the largest tool results, by what made them."""
    if not big:
        return "Ask for narrower reads and searches", "some results were over 10k tokens", ""
    (key, (n, size)) = max(big.items(), key=lambda kv: kv[1][0] * kv[1][1])
    tool, _, what = key.partition("|")
    detail = "up to {} tokens{}".format(short_count(size), ", {} times".format(n) if n > 1 else "")
    if tool == "Read" and what:
        return "Read {} in parts".format(os.path.basename(what)), detail, ""
    if tool == "Bash" and what:
        return 'Shorten the output of "{}"'.format(what), detail, ""
    if tool.startswith("mcp__"):
        return "Ask {} for smaller results".format(tool.split("__")[1] if tool.count("__") >= 2 else tool), detail, ""
    return "Ask {} for less".format(tool), detail, ""


def short_count(n):
    return "{}k".format(round(n / 1000)) if n >= 1000 else str(int(n))


# ---------------------------------------------------------------- SSH hosts


def host_chats(host, back, span="week", since=None, until=None):
    """A host's chats of the days asked for (this file run there), as a source:
    those between since and until (ms) when given, the days shown here (by
    this computer's calendar: the host's may be on another day)."""
    import remote
    window = ["--since", str(int(since)), "--until", str(int(until)), "--now", str(int(time.time() * 1000))] \
        if since is not None and until is not None else []
    answer = remote.host_answer(host, ["--data", "--span", span, "--back", str(back)] + window, name="week.py")
    if not answer.get("ok"):
        return {"host": host, "ok": False, "error": answer.get("message") or answer.get("error") or "no answer",
                "chats": {}, "accounts": []}
    now = int(time.time() * 1000)
    shift = now - int(answer["now"])
    chats = answer["chats"]
    shift = shift if abs(shift) > 5000 else 0  # (its clock differs from this one's)
    if shift:
        chats = {cid: later_by(c, shift) for cid, c in chats.items()}
    first = int(answer.get("first") or 0) + shift   # (how far back the Recap goes: not before there was a Claude Code)
    return {"host": host, "ok": True, "error": answer.get("leftOut", ""), "chats": chats, "accounts": answer.get("accounts") or [],
            "shift": shift, "first": first if 1.5e12 <= first <= now else None}


# ---------------------------------------------------------------- projects
#
# The Projects tab: each project (a chat's git repository, else its folder),
# newest first, with everything of it: its chats (all of them, newest first),
# the plans its chats wrote and the memories Claude keeps for it, and Claude's
# last recap of it. No time or money: the Recap has those, by project. The
# front ends add what goes on there now from the status (its open chats).

PROJECT_RECAP_CHATS = 3  # how many of a project's newest chats are read for Claude's last recap of it


PROJECT_FOLDERS_MAX = 200  # how many folders of other agents' chats are looked up (--also)


def project_words(folder, home):
    """What a project's row says of its folder ("": the plans whose chat is gone)."""
    return {"name": project_name(folder, home) if folder else "", "path": folder,
            "short": td.short_path(folder, home) if folder else "", "gone": bool(folder) and not os.path.isdir(folder)}


def project_folders(folders, home):
    """{folder: its project's {"name", "path", "short", "gone"}} for the
    folders other coding agents' chats ran in (--also: whole paths), as a
    chat of Claude's there would have it: only this machine can tell which
    git repository a folder is in. The core puts those chats in."""
    roots, out = {}, {}
    for folder in folders:
        if folder.startswith("/") and folder not in out and len(out) < PROJECT_FOLDERS_MAX:
            out[folder] = project_words(project_of(os.path.normpath(folder), home, roots), home)
    return out


def projects(chats, now_ms, home, plans=(), memories=(), accounts=None, starred=frozenset(), used=None, moves=None):
    """The Projects tab's rows, the newest first: [{"name", "path", "short",
    "gone" (its folder isn't there any more), "lastAt", "accounts" (the names
    of the accounts it has something on), "chatCount", "chats", "plans",
    "memories"}]. A chat is listed as the status lists a recent chat (and
    starred: its id in starred), plans and memories as the status lists them
    (talpy_den.py: account_plans, account_memories), each with its
    "account"; a plan by the folder of the chat that made it, a memory by its
    folder, both by that folder's git repository as a chat. A plan whose chat
    is gone is in the row of path "" (last). accounts: {profile key: account
    name}; used: {chat id: when its transcript last changed (ms), the time
    its recent chat's line shows} of the chats whose transcript is still here
    (a deleted one's numbers stay in the Recap's history: not listed); moves:
    {chat id: the id it moved to} (talpy_den.py chat_moves: a chat Claude
    moved to the background under a new id is that one now, so its old id
    isn't listed apart once the new one is)."""
    accounts = accounts or {}
    out, roots = {}, {}
    moves, listed = moves or {}, {c["id"] for c in chats}

    def row(folder):
        p = out.get(folder)
        if p is None:
            p = out[folder] = dict(project_words(folder, home), lastAt=0, accounts=[], chats=[], plans=[], memories=[])
        return p

    def on(p, profile):
        name = accounts.get(profile)
        if name and name not in p["accounts"]:
            p["accounts"].append(name)

    for c in chats:
        folder = c.get("project") or c.get("folder") or ""
        if not folder or (used is not None and c["id"] not in used):
            continue
        if c["id"] in moves and td.moved_chat(c["id"], moves) in listed:
            continue
        last = max([t[1] for t in c["turns"]] + c["prompts"] + [0])
        if not last:
            continue
        last = (used or {}).get(c["id"]) or last
        p = row(folder)
        p["lastAt"] = max(p["lastAt"], last)
        profile = c["profiles"][0] if c["profiles"] else ""
        cwd = c.get("folder") or ""
        p["chats"].append({"key": "{}/{}/project".format(profile, c["id"]), "sessionId": c["id"],
                           "name": chat_label(c) or c["id"][:8], "cwd": cwd,
                           "cwdShort": td.short_path(cwd, home) if cwd else "", "lastActive": last,
                           "profileDir": profile, "profile": accounts.get(profile, ""),
                           "account": accounts.get(profile, ""), "shared": len(c["profiles"]) > 1,
                           "starred": c["id"] in starred})
        for q in c["profiles"]:
            on(p, q)
    for kind, items, place in (("plans", plans, "cwd"), ("memories", memories, "folder")):
        for item in items:
            folder = item.get(place) or ""
            p = row(project_of(folder, home, roots) if folder else "")
            p[kind].append(dict(item, account=accounts.get(item.get("profileDir"), "")))
            on(p, item.get("profileDir"))
    for p in out.values():   # (worked on last: its newest chat, else its newest plan or memory)
        if not p["lastAt"]:
            p["lastAt"] = max([i["updatedAt"] for i in p["plans"] + p["memories"]] + [0])
        p["chats"].sort(key=lambda c: -c["lastActive"])
        p["chatCount"] = len(p["chats"])
        for kind in ("plans", "memories"):
            p[kind].sort(key=lambda i: -i["updatedAt"])
    return sorted(out.values(), key=lambda p: (not p["path"], -p["lastAt"]))


def project_items(home, cache_root, profiles, now_ms):
    """What the Projects tab lists besides the chats: {"accounts": {profile
    key: account name}, "plans", "memories" (every one but the ones you hid
    and the accounts' CLAUDE.md), "starred": the starred chat ids, "used":
    {chat id: when its transcript last changed (ms)} of the chats whose
    transcript is here, "paths": {chat id: its transcript}}, with the context
    read (its caches: save them)."""
    ctx = td.Context(home=home, profiles=profiles, now_ms=now_ms, links=td.LinkCache(cache_root / "links.json"),
                     slugs=td.SlugCache(cache_root / "plans.json"), chats=td.ChatCache(cache_root / "chats.json"),
                     plan_dirs=td.PlanDirs(cache_root / "plan-dirs.json"), plan_projects=td.PlanProjects(cache_root),
                     # (a plan file a chat wrote itself: the chat that wrote it)
                     plan_writes=td.PlanWrites(cache_root / "plan-writes.json", home))
    starred = td.starred_of(td.load_stars(cache_root))
    hidden = td.load_hidden(cache_root)
    names, plans, memories, seen = {}, [], [], set()
    for _gid, members in td.group_profiles(profiles):
        named = next((p for p in members if not p.is_default), members[0])
        for p in members:
            names[p.key] = named.label
        group = {"profileKeys": [p.key for p in members]}
        for item in td.account_plans(group, ctx, 1 << 30, starred["plans"], hidden["plans"]) \
                + [m for m in td.account_memories(group, ctx, 1 << 30, hidden["memories"]) if m["type"] != "account"]:
            real = os.path.realpath(item["path"])   # (one shared with another account: listed once)
            if real not in seen:
                seen.add(real)
                (plans if "slug" in item else memories).append(item)
    paths, used = {}, {}
    for t, _p, f, _st in td.all_transcripts(ctx):   # (the newest first)
        paths.setdefault(f.stem, f)
        used.setdefault(f.stem, int(t * 1000))
    return ctx, {"accounts": names, "plans": plans, "memories": memories, "starred": starred["chats"],
                 "used": used, "paths": paths}


def project_recaps(rows, ctx, paths):
    """Claude's last recap of each project ({"text", "at"} or None): of its
    newest chat that ends with one, of the few newest."""
    for p in rows:
        p["recap"] = None
        for c in p["chats"][:PROJECT_RECAP_CHATS]:
            path = paths.get(c["sessionId"])
            peek = ctx.chats.peek(path) if path is not None else None
            if peek and peek.get("recap"):
                p["recap"] = peek["recap"]
                break


def project_commands(rows, home, profiles):
    """On an SSH host (or in a container: --remote), the shell commands the
    computer asking runs there over ssh, as talpy_den.py add_remote_commands
    gives the status' lines: a chat's "openCommand" (it reopens), a plan's
    (its chat reopens), and the project's "newChatCommand": a new chat in its
    folder, on the account the front ends start it on (that of its newest
    chat, else plan or memory: Plasma main.qml newChatInProject)."""
    claude = td.find_claude(home)
    by_key, named = {p.key: p for p in profiles}, {}
    for _gid, members in td.group_profiles(profiles):
        first = next((p for p in members if not p.is_default), members[0])
        for p in members:
            named[p.key] = first
    for row in rows:
        for c in row["chats"]:
            p = by_key.get(c["profileDir"])
            c["openCommand"] = td.in_folder(c["cwd"], td.reopen_command(p, c["sessionId"], home, c["cwd"], claude, profiles)) if p else None
        for pl in row["plans"]:
            p = by_key.get(pl.get("chatProfileDir"))
            pl["openCommand"] = (td.in_folder(pl["cwd"], td.reopen_command(p, pl["chatId"], home, pl["cwd"], claude, profiles))
                                 if p is not None and pl.get("chatId") else None)
        newest = (row["chats"] or row["plans"] or row["memories"] or [{}])[0]
        p = named.get(newest.get("profileDir"))
        row["newChatCommand"] = td.in_folder(row["path"], td.new_chat_command(p, home, claude)) if p and row["path"] else None


def host_projects(host, also=()):
    """An SSH host's (or a container's) Projects tab, this file run there:
    {"host", "ok", "error", "projects", "hidden", "hiddenPaths"} (and
    "folders", asked for with also: --also there), its times
    moved to this computer's clock when the host's differs, and its chats
    and plans starred as you starred them: a host's stars are kept here
    (talpy_den.py change_stars; remote.status hands them to its check),
    never in the host's own stars.json, which this file read there."""
    import remote
    answer = remote.host_answer(host, ["--projects"] + [a for f in also for a in ("--also", f)], name="week.py")
    if not answer.get("ok"):
        return {"host": host, "ok": False, "error": answer.get("message") or answer.get("error") or "no answer",
                "projects": [], "hidden": 0, "hiddenPaths": []}
    rows = answer["projects"]
    starred = td.starred_of(td.load_stars(td.cache_dir(Path.home())), host)
    for p in rows:
        for kind, field in (("chats", "sessionId"), ("plans", "slug")):
            for item in p[kind]:
                item["starred"] = item[field] in starred[kind]
    sent = int(answer.get("now") or 0)   # (its clock as it answered)
    shift = int(time.time() * 1000) - sent if sent else 0
    if abs(shift) > 5000:
        def moved(item, field):
            if item and item.get(field):
                item[field] = int(item[field]) + shift
        for p in rows:
            moved(p, "lastAt")
            moved(p["recap"], "at")
            for c in p["chats"]:
                moved(c, "lastActive")
            for item in p["plans"] + p["memories"]:
                moved(item, "updatedAt")
    return {"host": host, "ok": True, "error": answer.get("leftOut", ""), "projects": rows, "hidden": int(answer.get("hidden") or 0),
            "hiddenPaths": answer.get("hiddenPaths", []), **({"folders": answer["folders"]} if "folders" in answer else {})}


# ---------------------------------------------------------------- the Monday recap
#
# Once a week (Monday from 9 o'clock, or the first check after it that week)
# a notification sums up the last 7 days and opens the Recap. Every copy of
# the widget and the VS Code extension asks; the first to ask in a week gets
# it (the week is marked under a lock), so it comes once.

MONDAY_FILE = "recap-monday.json"
MONDAY_HOUR = 9


def monday_due(cache_root, now_s):
    """Whether the Monday recap is due now, marking the week (once a week, for
    every copy that asks): the week's name, or None."""
    t = time.localtime(now_s)
    if t.tm_wday == 0 and t.tm_hour < MONDAY_HOUR:
        return None
    year, week, _ = datetime.date(t.tm_year, t.tm_mon, t.tm_mday).isocalendar()
    name = "%d-W%02d" % (year, week)
    td.private_dir(cache_root)
    with td.own_lock(cache_root, MONDAY_FILE):
        mark = td.own_json(cache_root / MONDAY_FILE)
        if isinstance(mark, dict) and mark.get("week") == name:
            return None
        first = not isinstance(mark, dict)
        td.write_json_atomic(cache_root / MONDAY_FILE, {"week": name, "at": int(now_s * 1000)})
    return None if first else name   # (the first time: from next week on, not the moment you install it)


def monday_recap(sources, now_ms, home, others_from=None):
    """The last 7 days, for the Monday recap's few words (others: other agents' turns are in them; agent: the one that
    worked, where only one did and it isn't Claude)."""
    r = recap(sources, 0, "", now_ms, home, span="week", others_from=others_from)
    total = r.get("sum") or {}
    previous = r.get("previous") or {}
    top = (r.get("projects") or [{}])[0] if r.get("projects") else {}
    theirs = [a["name"] for a in r.get("accounts") or [] if a.get("agent")]
    return {"workedMs": total.get("workedMs") or 0, "youMs": total.get("youMs") or 0, "prompts": total.get("prompts") or 0,
            "chats": total.get("chats") or 0, "tokenTotal": total.get("tokenTotal") or 0, "cost": total.get("cost") or 0,
            "project": top.get("name") or "",
            "promptsBefore": previous.get("prompts") or 0, "workedBefore": previous.get("workedMs") or 0,
            **({"others": True, "claude": r["claudeIn"]} if r.get("othersIn") else {}),
            **({"agent": theirs[0]} if len(theirs) == 1 and not r["claudeIn"] else {})}


def main(argv=None):
    args = sys.argv[1:] if argv is None else list(argv)
    back, accounts_asked, hosts, config_dirs, currency, span = 0, [], [], [], "USD", "week"
    machines, agents = [], False
    pretty = remote = data = perms = status = forget = monday = projects_asked = limits_asked = not_here = False
    agents = anyway = False
    allow = undo = revoke = history = on = agent = None
    own = []
    also = []   # --also: the folders other coding agents' chats ran in
    asked = {}  # --since, --until, --now: the times the computer asking wants (--data)
    while args:
        arg = args.pop(0)
        if arg == "--allow" and len(args) >= 3:
            allow = [args.pop(0), args.pop(0), args.pop(0)]
        elif arg == "--undo" and args:
            undo = args.pop(0)
        elif arg == "--revoke" and args:
            revoke = args.pop(0)
        elif arg == "--agent" and args:
            agent = args.pop(0)
        elif arg == "--own" and args:
            own.append(args.pop(0))
        elif arg == "--anyway":
            anyway = True
        elif arg == "--agents":
            agents = True
        elif arg == "--on" and args:
            on = args.pop(0)
        elif arg == "--currency" and args:
            currency = args.pop(0)
        elif arg == "--back" and args and args[0].isdigit():
            back = min(BACK_LIMIT, int(args.pop(0)))
        elif arg == "--span" and args and args[0] in SPANS:
            span = args.pop(0)
        elif arg in ("--since", "--until", "--now") and args and args[0].lstrip("-").isdigit():
            asked[arg] = int(args.pop(0))
        elif arg == "--history-status":
            status = True
        elif arg == "--history" and args and args[0] in ("on", "off"):
            history = args.pop(0) == "on"
        elif arg == "--forget":
            forget = True
        elif arg == "--account" and args:
            accounts_asked.append(args.pop(0))
        elif arg == "--agents":
            agents = True
        elif arg == "--host" and args and args[0]:
            hosts.append(args.pop(0))
        elif arg == "--machine" and args:   # (the Recap of one machine: "here", this computer, or a --host given; or of several)
            machine = args.pop(0)
            machines.append("" if machine == "here" else machine)
        elif arg == "--not-here":   # (the Recap of the --host given, not this computer: Hide This Computer)
            not_here = True
        elif arg == "--config-dir" and args:
            config_dirs.append(args.pop(0))
        elif arg == "--pretty":
            pretty = True
        elif arg == "--remote":
            remote = True
        elif arg == "--data":
            data = True
        elif arg == "--permissions":
            perms = True
        elif arg == "--monday-recap":
            monday = True
        elif arg == "--projects":
            projects_asked = True
        elif arg == "--also" and args:
            also.append(args.pop(0))
        elif arg == "--limits":
            limits_asked = True
        else:
            sys.exit(__doc__)
    os.umask(0o077)  # cache files are private to the user
    home = Path.home()
    td.adopt_legacy_dirs(home)
    now_ms = int(time.time() * 1000)
    cache_root = td.cache_dir(home)

    def with_agents(sources, since, until):
        """The other agents' turns of these days put in (--agents): when their first one began (ms; 0: none yet)."""
        path = turns_file(cache_root)
        if not keep_history(cache_root):
            forget_old_turns(path, now_ms)
        turns, first = agent_turns(path, since, until)
        add_agents(sources, turns, home)
        return first or 0

    def emit(result):
        text = json.dumps(result, indent=2 if pretty and not remote else None)
        sys.stdout.write(("\n" + td.REMOTE_MARK + " " if remote else "") + text + "\n")

    if agent is not None:   # (another agent's own rules: a look, or one taken out)
        try:
            result = copilot_action(home, on, agent, revoke, own, anyway)
            if remote:   # (what the computer asking says of its rules needs it: told_here)
                result["home"] = str(home)
        except Exception as exc:
            result = {"ok": False, "message": "{}: {}".format(type(exc).__name__, exc)}
        return emit(result)
    if on and (allow or undo or revoke):  # (a button of an SSH host's permissions: this file runs there)
        import remote as remote_hosts
        args_there = (["--allow"] + allow if allow else ["--undo", undo] if undo else ["--revoke", revoke])
        answer = remote_hosts.host_answer(on, args_there, name="week.py", named="both")
        return emit({"ok": answer["ok"], "message": answer.get("message") or ""})
    if status or forget or history is not None or allow or undo or revoke:  # (a setting, or a button of the permissions)
        try:
            if status:
                result = dict(history_status(cache_root), claude=claude_here(home, cache_root, config_dirs))
            elif forget or history is not None:
                claude = claude_here(home, cache_root, config_dirs)
                ok, message = forget_history(cache_root, claude) if forget else set_history(cache_root, history, claude)
                result = {"ok": ok, "message": message}
            elif allow:
                ok, message, rid = allow_rule(home, cache_root, *allow)
                result = {"ok": ok, "message": message, "id": rid}
            elif undo:
                ok, message = undo_rule(home, cache_root, undo)
                result = {"ok": ok, "message": message}
            else:
                ok, message = revoke_rule(home, cache_root, td.discover_profiles(home, config_dirs), revoke)
                result = {"ok": ok, "message": message}
        except Exception as exc:
            result = {"ok": False, "message": "{}: {}".format(type(exc).__name__, exc)}
        return emit(result)
    if limits_asked:   # (the Recap's How your limits changed, unfolded)
        try:
            result = limit_history(cache_root, shown_profiles(home, config_dirs, cache_root)[0], now_ms, accounts_asked[-1] if accounts_asked else "", home)
            result["currency"] = currency_of(currency, cache_root, now_ms / 1000)
        except Exception as exc:  # the widget must always get parseable output
            result = {"ok": False, "error": "{}: {}".format(type(exc).__name__, exc), "generatedAt": now_ms}
        return emit(result)
    if projects_asked and on:   # (an SSH host's Projects tab: this file run there; each host on its own, so none waits for another)
        try:
            return emit(host_projects(on, also))
        except Exception as exc:
            return emit({"host": on, "ok": False, "error": "{}: {}".format(type(exc).__name__, exc)})
    if projects_asked:   # (the Projects tab: every chat the cache has, plan and memory, by project)
        try:
            profiles, skip = shown_profiles(home, config_dirs, cache_root)
            cache = updated_cache(cache_root, profiles, now_ms)
            chats = current_first(chats_between(cache, profiles, 0, now_ms + 1, home, skip), profiles, home, cache_root)
            for cid, c in chats.items():
                c["id"] = cid
            ctx, items = project_items(home, cache_root, profiles, now_ms)
            rows = projects(list(chats.values()), now_ms, home, items["plans"], items["memories"], items["accounts"],
                            items["starred"], items["used"], td.chat_moves(ctx))
            hidden = td.load_hidden(cache_root)["projects"]  # (the ones you hid: jump.py --hide projects FOLDER)
            folders = project_folders(also, home)
            hidden_paths = [p["path"] for p in rows if p["path"] in hidden]   # (an open chat there is theirs, not shown elsewhere)
            # (and one only other agents' chats are in: they stay out with it)
            hidden_paths += sorted({f["path"] for f in folders.values() if f["path"] in hidden}.difference(hidden_paths))
            rows = [p for p in rows if p["path"] not in hidden]
            project_recaps(rows, ctx, items["paths"])
            for saved in (ctx.links, ctx.slugs, ctx.chats, ctx.plan_dirs, ctx.plan_projects, ctx.plan_writes):
                saved.save()
            if remote:   # (on an SSH host: what opens its chats there; its clock as it answers)
                project_commands(rows, home, profiles)
            result = {"ok": True, "generatedAt": now_ms, "projects": rows, "hidden": len(hidden_paths), "hiddenPaths": hidden_paths}
            if also:
                result["folders"] = folders
            if remote:
                result["now"] = int(time.time() * 1000)
        except Exception as exc:
            result = {"ok": False, "error": "{}: {}".format(type(exc).__name__, exc)}
        return emit(result)
    if monday:   # (cheap unless it's due: then the last 7 days)
        try:
            week = monday_due(cache_root, now_ms / 1000)
            if week is None:
                return emit({"ok": True, "due": False})
            profiles, skip = shown_profiles(home, config_dirs, cache_root)
            cache = updated_cache(cache_root, profiles, now_ms)
            first_ms = first_activity(cache)
            days = span_days("week", 0, now_ms, first_ms)
            since, until = span_since("week", 0, now_ms, first_ms), days[-1][2]
            chats = current_first(chats_between(cache, profiles, since, until, home, skip), profiles, home, cache_root)
            _, accounts = account_ids(profiles)
            sources = [{"host": "", "chats": chats, "accounts": accounts}]
            if hosts:  # (the SSH hosts shown: as the Recap it opens counts them)
                from concurrent.futures import ThreadPoolExecutor
                with ThreadPoolExecutor(max_workers=min(8, len(hosts))) as pool:
                    sources += list(pool.map(lambda h: host_chats(h, 0, "week", since, until), hosts))
            others_from = with_agents(sources, since, until) if agents else None
            result = dict(monday_recap(sources, now_ms, home, others_from), ok=True, due=True, week=week)
        except Exception as exc:
            result = {"ok": False, "due": False, "error": "{}: {}".format(type(exc).__name__, exc)}
        return emit(result)
    try:
        if perms and not_here:   # (Hide This Computer: the hosts' only, nothing here read)
            result = no_permissions(now_ms)
            result["hosts"] = hosts_permissions(hosts, agents)
            return emit(result)
        # (the Permissions tab: every account's, a hidden one's too, as it lets things through; the Recap: not those)
        if perms:
            profiles, skip = td.discover_profiles(home, config_dirs), frozenset()
        else:
            profiles, skip = shown_profiles(home, config_dirs, cache_root)
        cache = updated_cache(cache_root, profiles, now_ms)
        if perms:
            result = permissions(cache, profiles, now_ms, home, load_added(cache_root))
            if agents:
                result["copilot"] = copilot_permissions(home)
            if remote:
                result["home"] = str(home)
            if hosts:
                result["hosts"] = hosts_permissions(hosts, agents)
            return emit(result)
        first_ms = first_activity(cache)
        days = span_days(span, back, now_ms, first_ms)
        since, until = span_since(span, back, now_ms, first_ms), days[-1][2]
        if data and "--since" in asked and "--until" in asked:
            # (the days the computer asking shows, by its calendar, moved to this clock if it differs)
            moved = now_ms - asked.get("--now", now_ms)
            moved = moved if abs(moved) > 5000 else 0
            since, until = asked["--since"] + moved, asked["--until"] + moved
        chats = current_first(chats_between(cache, profiles, since, until, home, skip), profiles, home, cache_root)
        _, accounts = account_ids(profiles)
        if data:  # ("now" as it answers: the computer asking sets this one's clock against its own)
            result = {"ok": True, "now": int(time.time() * 1000), "chats": chats, "accounts": accounts,
                      "host": os.uname().nodename, "first": first_ms}
        else:
            sources = [{"host": "", "chats": chats, "accounts": accounts, "first": first_ms}]
            if hosts:
                from concurrent.futures import ThreadPoolExecutor
                with ThreadPoolExecutor(max_workers=min(8, len(hosts))) as pool:
                    sources += list(pool.map(lambda h: host_chats(h, back, span, since, until), hosts))
            machines = [m for m in machines if m == "" or m in hosts] or None  # (one that isn't shown isn't one)
            # (how far back it goes: to the first chat of the machines shown)
            first_ms = min((src["first"] for src in sources if src.get("first") and (
                src["host"] in machines if machines else src["host"] or not not_here)), default=None)
            others_from = with_agents(sources, since, until) if agents else None
            if others_from:
                first_ms = min(first_ms, others_from) if first_ms else others_from
            usage = plan_windows(cache_root, profiles, now_ms) if span == "day" and back == 0 else None  # (today's only)
            # (Your plan: the readings kept, cheap: the two files, not the snapshots --limits reads too)
            readings, _ = limit_readings(cache_root, profiles, now_ms, {}, snapshots=False)
            result = recap(sources, back, accounts_asked, now_ms, home, usage, load_added(cache_root), span, first_ms, readings,
                           machines, not_here, others_from)
            result["currency"] = currency_of(currency, cache_root, now_ms / 1000)
    except Exception as exc:  # the widget must always get parseable output
        result = {"ok": False, "error": "{}: {}".format(type(exc).__name__, exc), "generatedAt": now_ms}
    emit(result)


if __name__ == "__main__":
    main()
