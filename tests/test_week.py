import claude_guard  # noqa: F401  (first: no test runs the real claude)
import importlib.util
import json
import os
import sys
import statistics
import tempfile
import time
import unittest
from unittest import mock
from datetime import date, datetime, timedelta, timezone
from pathlib import Path

sys.dont_write_bytecode = True  # keep __pycache__ out of the plasmoid package
ROOT = Path(__file__).resolve().parent.parent
CODE = ROOT / "package/contents/code"
sys.path.insert(0, str(CODE))
spec = importlib.util.spec_from_file_location("week", CODE / "week.py")
week = importlib.util.module_from_spec(spec)
spec.loader.exec_module(week)
td = week.td
import whole_answers  # noqa: E402

MIN = 60_000


def line(e):
    return json.dumps(e, separators=(",", ":")) + "\n"  # (as Claude Code writes them)


def iso(ms):
    return datetime.fromtimestamp(ms / 1000, timezone.utc).isoformat().replace("+00:00", "Z")


class Transcript:
    """Lines of a made-up transcript, the way Claude Code writes them."""

    def __init__(self, folder="/w/app"):
        self.lines, self.folder, self.n = [], folder, 0

    def uuid(self):
        self.n += 1
        return "%08d-0000-4000-8000-%012d" % (id(self) % 10 ** 8, self.n)

    def add(self, e):
        e.setdefault("uuid", self.uuid())
        e.setdefault("cwd", self.folder)
        self.lines.append(e)
        return self

    def prompt(self, ms, text="do it"):
        return self.add({"type": "user", "timestamp": iso(ms), "origin": {"kind": "human"},
                         "message": {"role": "user", "content": text}})

    def reply(self, ms, mid, output=100, model="claude-opus-5-5", read=1000, write=0, inp=5, tools=(), effort=None,
              hour_writes=False, **extra):
        usage = {"input_tokens": inp, "output_tokens": output, "cache_read_input_tokens": read,
                 "cache_creation_input_tokens": write}
        if hour_writes:
            usage["cache_creation"] = {"ephemeral_1h_input_tokens": write, "ephemeral_5m_input_tokens": 0}
        content = [{"type": "tool_use", "id": tid, "name": name, "input": inp_}
                   for tid, name, inp_ in tools] or [{"type": "text", "text": "ok"}]
        e = {"type": "assistant", "timestamp": iso(ms), "requestId": "req_" + mid,
             "message": {"id": "msg_" + mid, "model": model, "role": "assistant", "content": content, "usage": usage}}
        if effort:
            e["effort"] = effort
        e.update(extra)
        return self.add(e)

    def result(self, ms, tool_id, source="config", text="done", reason=None, decision="accept", error=False):
        pd = {"decision": decision, "source": source}
        if reason:
            pd["reasonCode"] = reason
        block = {"tool_use_id": tool_id, "type": "tool_result", "content": text}
        if error:
            block["is_error"] = True
        return self.add({"type": "user", "timestamp": iso(ms), "message": {"role": "user", "content": [block]},
                         "toolUseResult": {"stdout": text}, "permissionDecision": pd})

    def recap(self, ms, text):
        """Claude's recap of the chat, written when you come back to it."""
        return self.add({"type": "system", "subtype": "away_summary", "timestamp": iso(ms),
                         "content": text + " (disable recaps in /config)"})

    def compacted(self, ms):
        return self.add({"type": "system", "subtype": "compact_boundary", "timestamp": iso(ms)})

    def duration(self, ms, worked):
        return self.add({"type": "system", "subtype": "turn_duration", "durationMs": worked, "timestamp": iso(ms)})

    def interrupted(self, ms):
        return self.add({"type": "user", "timestamp": iso(ms),
                         "message": {"role": "user", "content": [{"type": "text", "text": "[Request interrupted by user]"}]}})

    def limit(self, ms, text="You've hit your session limit · resets 7pm", resets=None):
        """A usage limit's error (resets: when Claude Code notes it resets, ms, as its quotaLimits)."""
        e = {"type": "assistant", "timestamp": iso(ms), "isApiErrorMessage": True,
             "message": {"id": "msg_err%d" % ms, "model": "<synthetic>", "role": "assistant",
                         "content": [{"type": "text", "text": text}], "usage": {"input_tokens": 0, "output_tokens": 0}}}
        if resets:
            e["quotaLimits"] = {"rateLimitType": "five_hour", "resetsAt": resets // 1000}
        return self.add(e)

    def title(self, text):
        return self.add({"type": "custom-title", "customTitle": text})

    def text(self):
        return "".join(line(e) for e in self.lines)


class Home(unittest.TestCase):
    """A made-up home: ~/.claude-work (a Team account) and ~/.claude-personal (a Pro one)."""

    def setUp(self):
        whole_answers.watch(self, week)
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.home = Path(self.tmp.name) / "home"
        self.cache_root = Path(self.tmp.name) / "cache"
        for name, account in (("work", "acct-team"), ("personal", "acct-pro")):
            d = self.home / (".claude-" + name)
            (d / "projects/-w").mkdir(parents=True)
            (d / ".profile-name").write_text(name)
            (d / ".claude.json").write_text(json.dumps({"oauthAccount": {"accountUuid": account}}))
        # a fixed day, in the middle of the week shown: 7 days back from "now"
        self.now = int(datetime(2026, 10, 24, 18, 0).timestamp() * 1000)
        self.t0 = int(datetime(2026, 10, 24, 10, 0).timestamp() * 1000)

    def write(self, transcript, chat="chat-a", profile="work", sub=None):
        path = self.home / (".claude-" + profile) / "projects/-w" / (chat + ".jsonl")
        if sub:
            path = path.parent / chat / "subagents" / (sub + ".jsonl")
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(transcript.text())
        return path

    def profiles(self):
        return td.discover_profiles(self.home)

    def scan(self, cache=None):
        cache = cache if cache is not None else {"files": {}}
        week.scan(self.profiles(), cache, self.now)
        return cache

    def chats(self, cache=None, days=14):
        cache = self.scan(cache)
        return week.chats_between(cache, self.profiles(), self.now - days * week.DAY_MS, self.now + week.DAY_MS, self.home)

    def recap(self, account="", back=0, extra=(), days=14, usage=None, added=(), span="week", kept_since=None, readings=None,
              machine=None, not_here=False):
        """kept_since: when the Recap's first chat began, if earlier than the ones written (ms);
        readings: the plan windows' readings kept (limit_readings)."""
        cache = self.scan()
        chats = week.chats_between(cache, self.profiles(), self.now - days * week.DAY_MS, self.now + week.DAY_MS, self.home)
        _, accounts = week.account_ids(self.profiles())
        first = week.first_activity(cache)
        return week.recap([{"host": "", "chats": chats, "accounts": accounts}, *extra], back, account, self.now,
                          self.home, usage, added, span, min(first, kept_since) if first and kept_since else first, readings,
                          machine, not_here)


class PriceTests(unittest.TestCase):
    def test_the_same_cost_as_claude_code(self):
        # a chat whose /usage said $5.678759 (its cost-state record)
        opus = week.request_cost("claude-opus-5-5", [88, 78252, 9536740, 0, 275735, 0, 1])
        haiku = week.request_cost("claude-haiku-5-5", [1289, 21, 0, 0, 0, 0, 1])
        self.assertAlmostEqual(opus + haiku, 5.6787594, places=6)

    def test_what_changes_a_price(self):
        mtok = [1_000_000, 0, 0, 0, 0, 0, 1]
        self.assertAlmostEqual(week.request_cost("claude-opus-5-5|f", mtok), 8)  # fast mode
        self.assertAlmostEqual(week.request_cost("claude-opus-5-5|f", [0, 0, 1_000_000, 0, 0, 0, 1]), 0.4)
        self.assertAlmostEqual(week.request_cost("claude-haiku-5-5|l", mtok), 0.5)  # a prompt over 100k tokens
        self.assertAlmostEqual(week.request_cost("claude-opus-5-5|u", mtok), 4.4)  # US-only inference
        self.assertAlmostEqual(week.request_cost("claude-sonnet-5-5", [0, 0, 0, 1_000_000, 0, 3, 1]), 2.53)
        self.assertEqual(week.price_key("claude-opus-5-5", {"speed": "fast"}, 10), "claude-opus-5-5|f")
        self.assertEqual(week.price_key("claude-haiku-5-5", {}, 150_000), "claude-haiku-5-5|l")

    def test_a_model_the_list_doesnt_know(self):
        self.assertEqual(week.price_model("claude-sonnet-4-5-20250929"), ("sonnet-4-5", False))
        self.assertEqual(week.price_model("claude-opus-5-5[1m]"), ("opus-5-5", False))
        self.assertEqual(week.price_model("claude-opus-5-6"), ("opus-5-6", False))
        self.assertEqual(week.price_model("claude-sonnet-5-6"), ("sonnet-5-6", False))
        self.assertEqual(week.price_model("claude-opus-9-9"), ("opus-5-6", True))  # the newest of its family
        self.assertEqual(week.price_model("claude-fable-5-2"), ("fable-5-2", False))
        self.assertEqual(week.price_model("gpt-9"), (None, True))
        self.assertEqual(week.request_cost("gpt-9", [1, 1, 1, 1, 1, 1, 1]), 0)


class GuessedPriceTests(Home):
    def test_a_guessed_price_is_marked_and_its_share_known(self):
        t0 = self.t0
        self.write(Transcript().prompt(t0).reply(t0 + 1000, "a", output=1_000_000, read=0, inp=0)
                   .reply(t0 + 2000, "b", output=1_000_000, read=0, inp=0, model="claude-opus-9-9")
                   .duration(t0 + 60_000, 60_000))
        r = self.recap()
        models = {m["model"]: m for m in r["models"]}
        self.assertEqual((models["Opus 5.5"]["guessed"], models["Opus 9.9"]["guessed"], models["Opus 9.9"]["pricedAs"]),
                         (False, True, "Opus 5.6"))
        self.assertEqual((r["prices"]["guessed"], r["prices"]["guessedCost"], r["sum"]["cost"]), (["Opus 9.9"], 20, 40))

    def test_weights_as_claude_codes_usage(self):
        self.assertEqual(week.usage_weight("claude-opus-5-5", 1, 1, 1, 1), (1 + 10 + 12.5 + 50) * 5)
        self.assertEqual(week.usage_weight("claude-sonnet-5-5", 0, 0, 10, 0), 30)
        self.assertEqual(week.usage_weight("claude-haiku-5-5", 0, 0, 10, 0), 10)
        self.assertEqual(week.usage_weight("claude-fable-5-1", 0, 0, 10, 0), 100)


class TurnTests(Home):
    """A turn: Claude's own count of its work, and where the rest of it went."""

    def turns(self, transcript, chat="chat-a"):
        self.write(transcript, chat)
        return [t[:4] for t in self.chats()[chat]["turns"]]  # (without their tokens)

    def test_waiting_for_your_permission_isnt_work(self):
        t0 = self.t0
        tr = (Transcript().prompt(t0).reply(t0 + 5000, "a", tools=[("T1", "Edit", {})])
              .result(t0 + 305_000, "T1", source="user_temporary").reply(t0 + 310_000, "b").duration(t0 + 320_000, 20_000))
        self.assertEqual(self.turns(tr), [[t0, t0 + 320_000, 20_000, [[t0 + 5000, t0 + 305_000, "y"]]]])

    def test_a_tool_allowed_by_your_settings_is_work(self):
        t0 = self.t0
        tr = (Transcript().prompt(t0).reply(t0 + 5000, "a", tools=[("T1", "Bash", {"command": "make"})])
              .result(t0 + 305_000, "T1").reply(t0 + 310_000, "b").duration(t0 + 320_000, 320_000))
        self.assertEqual(self.turns(tr), [[t0, t0 + 320_000, 320_000, []]])

    def test_a_question_waits_for_you(self):
        t0 = self.t0
        tr = (Transcript().prompt(t0).reply(t0 + 5000, "a", tools=[("Q", "AskUserQuestion", {})])
              .result(t0 + 125_000, "Q").reply(t0 + 130_000, "b"))  # (no turn_duration: VS Code's)
        self.assertEqual(self.turns(tr), [[t0, t0 + 130_000, 10_000, [[t0 + 5000, t0 + 125_000, "y"]]]])

    def test_without_turn_records_a_turn_ends_at_the_next_prompt(self):
        t0 = self.t0
        tr = Transcript().prompt(t0).reply(t0 + 60_000, "a").prompt(t0 + 600_000).reply(t0 + 660_000, "b")
        self.assertEqual(self.turns(tr), [[t0, t0 + 60_000, 60_000, []], [t0 + 600_000, t0 + 660_000, 60_000, []]])

    def test_a_sleep_is_not_work(self):
        t0 = self.t0
        tr = (Transcript().prompt(t0).reply(t0 + 10_000, "a").reply(t0 + 2 * 3600_000, "b")
              .duration(t0 + 2 * 3600_000 + 10_000, 2 * 3600_000 + 10_000))  # (Claude Code counted it)
        (turn,) = self.turns(tr)
        self.assertEqual(turn[2], 20_000)
        self.assertEqual(turn[3], [[t0 + 10_000, t0 + 2 * 3600_000, "p"]])

    def test_a_prompt_sent_while_claude_works_is_the_same_turn(self):
        t0 = self.t0
        tr = (Transcript().prompt(t0).reply(t0 + 5000, "a").duration(t0 + 6000, 6000)
              .prompt(t0 + 60_000).reply(t0 + 70_000, "b", tools=[("T", "Bash", {})]).prompt(t0 + 80_000, "and this")
              .result(t0 + 100_000, "T").reply(t0 + 110_000, "c").duration(t0 + 120_000, 60_000))
        self.write(tr)
        chat = self.chats()["chat-a"]
        self.assertEqual([t[:3] for t in chat["turns"]], [[t0, t0 + 6000, 6000], [t0 + 60_000, t0 + 120_000, 60_000]])
        self.assertEqual(len(chat["prompts"]), 3)

    def test_a_stopped_turn_ends_where_you_stopped_it(self):
        t0 = self.t0
        tr = (Transcript().prompt(t0).reply(t0 + 5000, "a").duration(t0 + 6000, 6000)
              .prompt(t0 + 60_000).reply(t0 + 70_000, "b").interrupted(t0 + 80_000).prompt(t0 + 100_000)
              .reply(t0 + 110_000, "c").duration(t0 + 120_000, 20_000))
        self.assertEqual([t[:3] for t in self.turns(tr)],
                         [[t0, t0 + 6000, 6000], [t0 + 60_000, t0 + 80_000, 20_000], [t0 + 100_000, t0 + 120_000, 20_000]])

    def test_the_turn_going_on(self):
        t0 = self.t0
        tr = (Transcript().prompt(t0).reply(t0 + 5000, "a", tools=[("T", "Edit", {})])
              .result(t0 + 65_000, "T", source="user_permanent").reply(t0 + 90_000, "b"))
        self.assertEqual(self.turns(tr), [[t0, t0 + 90_000, 30_000, [[t0 + 5000, t0 + 65_000, "y"]]]])

    def test_a_turn_carries_its_tokens(self):
        t0 = self.t0
        tr = (Transcript().prompt(t0).reply(t0 + 1000, "a", output=100, read=1000).reply(t0 + 2000, "b", output=50, read=0)
              .duration(t0 + 3000, 3000).prompt(t0 + 60_000).reply(t0 + 61_000, "c", model="claude-haiku-5-5"))
        self.write(tr)
        first, second = self.chats()["chat-a"]["turns"]
        self.assertEqual(first[4], {"claude-opus-5-5": [10, 150, 1000, 0, 0, 0]})
        self.assertEqual(second[4], {"claude-haiku-5-5": [5, 100, 1000, 0, 0, 0]})  # (the turn going on)


class UsageTests(Home):
    """Each reply's usage, counted once."""

    def test_a_reply_in_blocks_over_two_scans(self):
        t0 = self.t0
        tr = Transcript().prompt(t0).reply(t0 + 1000, "a", output=10)
        path = self.write(tr)
        cache = self.scan()
        with open(path, "a") as f:  # its next blocks, with the final count
            f.write(line(dict(tr.lines[-1], uuid="x2", timestamp=iso(t0 + 2000))))
            last = json.loads(json.dumps(tr.lines[-1]))
            last["message"]["usage"]["output_tokens"] = 50
            f.write(line(dict(last, uuid="x3", timestamp=iso(t0 + 3000))))
        chat = self.chats(cache)["chat-a"]
        (agg,) = chat["hours"].values()
        self.assertEqual(agg["t"], {"claude-opus-5-5": [5, 50, 1000, 0, 0, 0, 1]})
        self.assertEqual(agg["w"][week.W_ALL], week.usage_weight("claude-opus-5-5", 5, 50, 1000, 0))

    def test_copies_count_once(self):
        t0 = self.t0
        original = Transcript().title("original").prompt(t0).reply(t0 + 1000, "a").duration(t0 + 2000, 2000)
        self.write(original, "chat-a")
        copy = Transcript()
        copy.lines = [dict(e) for e in original.lines]  # (a fork keeps the uuids and ids)
        copy.prompt(t0 + 60_000).reply(t0 + 61_000, "b").duration(t0 + 62_000, 2000)
        self.write(copy, "chat-b")
        r = self.recap()
        self.assertAlmostEqual(r["sum"]["cost"], 2 * week.request_cost("claude-opus-5-5", [5, 100, 1000, 0, 0, 0, 1]), 4)
        self.assertEqual((r["sum"]["prompts"], r["sum"]["turns"], r["sum"]["workedMs"]), (2, 2, 4000))

    def test_a_forked_subagent_starts_with_a_copy_of_the_call(self):
        t0 = self.t0
        main = Transcript().prompt(t0).reply(t0 + 1000, "call", tools=[("A", "Agent", {})])
        self.write(main)
        sub = Transcript()
        sub.lines = [dict(main.lines[-1], isSidechain=True)]
        sub.prompt(t0 + 1500, "your directive").reply(t0 + 2000, "own", isSidechain=True)
        self.write(sub, sub="agent-x")
        (agg,) = self.chats()["chat-a"]["hours"].values()
        self.assertEqual(agg["w"][week.N_ALL], 2)
        self.assertEqual(agg["w"][week.N_SUB], 1)

    def test_a_chat_shared_by_hard_links(self):
        t0 = self.t0
        path = self.write(Transcript().prompt(t0).reply(t0 + 1000, "a").duration(t0 + 2000, 2000))
        os.link(path, self.home / ".claude-personal/projects/-w/chat-a.jsonl")
        self.assertEqual(len(self.scan()["files"]), 1)  # read once
        chat = self.chats()["chat-a"]
        self.assertEqual(sorted(chat["profiles"]), [".claude-personal", ".claude-work"])
        by_profile, _ = week.account_ids(self.profiles())
        for account in by_profile.values():  # on each account it's on, once in all
            self.assertEqual(self.recap(account)["sum"]["turns"], 1)
        self.assertEqual(self.recap()["sum"]["turns"], 1)

    def test_reading_on_gives_what_reading_once_gives(self):
        t0, tr = self.t0, Transcript()
        tr.prompt(t0).reply(t0 + 5000, "a", tools=[("T1", "Edit", {})]).result(t0 + 90_000, "T1", source="user_temporary")
        tr.reply(t0 + 95_000, "b", output=10).reply(t0 + 96_000, "b", output=30).duration(t0 + 100_000, 15_000)
        tr.prompt(t0 + 200_000).reply(t0 + 210_000, "c", tools=[("T2", "Bash", {"command": "ls"})])
        tr.result(t0 + 230_000, "T2", text="x" * 30_000).reply(t0 + 240_000, "d", read=200_000).limit(t0 + 250_000)
        tr.prompt(t0 + 5000_000).reply(t0 + 5010_000, "e").duration(t0 + 5020_000, 20_000)
        whole = Transcript()
        whole.lines = list(tr.lines)
        self.write(whole)
        once = self.chats()
        cache = {"files": {}}
        for n in range(1, len(tr.lines) + 1):  # each line written, then read
            part = Transcript()
            part.lines = tr.lines[:n]
            self.write(part)
            self.scan(cache)
        self.assertEqual(self.chats(cache), once)


class YourTimeTests(unittest.TestCase):
    def test_gaps_under_idle_count(self):
        m = MIN
        # your prompts at 0, 5 and 40 min; Claude's turns ended at 2, 10 and 60
        spans = week.your_time([0, 5 * m, 40 * m], [2 * m, 10 * m, 60 * m])
        self.assertEqual(spans, [[-1 * m, 10 * m], [39 * m, 40 * m]])

    def test_two_chats_ending_dont_make_your_time(self):
        self.assertEqual(week.your_time([], [0, 5 * MIN]), [])


class RecapTests(Home):
    def test_a_week_of_days(self):
        t0 = self.t0
        self.write(Transcript().prompt(t0).reply(t0 + 60_000, "a").duration(t0 + 120_000, 120_000))
        r = self.recap()
        self.assertEqual([d["day"] for d in r["days"]],
                         [(date(2026, 10, 24) - timedelta(days=6 - i)).isoformat() for i in range(7)])
        today = r["days"][-1]
        self.assertEqual(today["work"], [[t0, t0 + 120_000, 1]])
        self.assertEqual(today["you"], [[t0 - week.PROMPT_LEAD_MS, t0 + 120_000]])
        self.assertEqual((r["sum"]["workedMs"], r["sum"]["youMs"], r["sum"]["prompts"]), (120_000, 180_000, 1))
        self.assertEqual(r["projects"][0]["name"], "app")
        chat = r["projects"][0]["chats"][0]
        self.assertEqual((chat["chatId"], chat["cwd"]), ("chat-a", "/w/app"))
        self.assertNotIn("chats", r)  # (one list: What got done, by project)
        self.assertEqual(r["models"][0]["model"], "Opus 5.5")
        self.assertEqual(self.recap(back=1)["sum"]["workedMs"], 0)
        self.assertEqual(self.recap(back=1)["to"], "2026-10-17")

    def test_a_project_in_the_home_folder_is_shown_short_and_opened_by_its_folder(self):
        # (the Projects tab's rows go by the whole folder: a click opens that one)
        app = str(self.home / "repos" / "app")
        self.write(Transcript(app).prompt(self.t0).reply(self.t0 + 60_000, "a").duration(self.t0 + 120_000, 120_000))
        p = self.recap()["projects"][0]
        self.assertEqual((p["path"], p["folder"]), ("~/repos/app", app))

    def test_a_hidden_account_isnt_read_nor_counted(self):
        t0 = self.t0
        self.write(Transcript().prompt(t0).reply(t0 + 60_000, "a").duration(t0 + 120_000, 120_000))
        self.write(Transcript().prompt(t0).reply(t0 + 60_000, "b").duration(t0 + 60_000, 60_000), chat="chat-p",
                   profile="personal")
        cache = self.scan()  # (read before it was hidden: the cache has it)
        td.change_hidden(self.cache_root, "accounts", add=".claude-personal")
        profiles, skip = week.shown_profiles(self.home, (), self.cache_root)
        self.assertEqual(([p.key for p in profiles], skip), ([".claude-work"], {".claude-personal"}))
        chats = week.chats_between(cache, profiles, self.now - 14 * week.DAY_MS, self.now + week.DAY_MS, self.home, skip)
        self.assertEqual(list(chats), ["chat-a"])

    def test_the_week_before(self):
        before = self.t0 - 7 * week.DAY_MS
        self.write(Transcript().prompt(before).reply(before + 1000, "a").duration(before + 30_000, 30_000))
        r = self.recap(kept_since=self.t0 - 30 * week.DAY_MS)
        self.assertEqual((r["sum"]["workedMs"], r["previous"]["workedMs"], r["beforeKept"]), (0, 30_000, True))

    def test_days_before_the_first_chats_day_arent_compared(self):
        # the Recap has nothing from before its first chat's day: a period
        # that begins before it, even by a day, isn't known whole
        t0 = self.t0
        self.write(Transcript().prompt(t0).reply(t0 + 1000, "a").duration(t0 + 60_000, 60_000), "chat-a")
        first = t0 - 9 * week.DAY_MS  # (the week before ends 6 days back: this is 3 days into it)
        self.write(Transcript().prompt(first).reply(first + 1000, "b").duration(first + 30_000, 30_000), "chat-b")
        r = self.recap(days=40)
        self.assertEqual((r["previous"], r["beforeKept"], r["first"]), (None, False, "2026-10-15"))
        self.assertEqual([t and t["workedMs"] for t in r["trend"]], [None, None, None, None, 60_000])
        # from its first day on it is: the day before, and a week a step back
        day = self.recap(span="day", back=8, days=40)
        self.assertEqual((day["previous"]["workedMs"], day["beforeKept"]), (30_000, True))
        self.assertEqual([t and t["workedMs"] for t in day["trend"]], [None, None, None, 30_000, 0])
        whole = self.recap(days=40, kept_since=first - 4 * week.DAY_MS)  # (the 11th: the week before begins then)
        self.assertEqual((whole["previous"]["workedMs"], whole["beforeKept"]), (30_000, True))
        self.assertFalse(self.recap(span="all", days=40)["beforeKept"])

    def test_chats_at_once(self):
        t0 = self.t0
        for i, chat in enumerate(("a", "b")):
            s = t0 + i * 60_000
            self.write(Transcript().prompt(s).reply(s + 1000, chat).duration(s + 120_000, 120_000), "chat-" + chat)
        r = self.recap()
        self.assertEqual(r["days"][-1]["work"], [[t0, t0 + 60_000, 1], [t0 + 60_000, t0 + 120_000, 2],
                                                [t0 + 120_000, t0 + 180_000, 1]])
        self.assertEqual((r["sum"]["busyMs"], r["sum"]["workedMs"]), (180_000, 240_000))

    def test_one_account(self):
        t0 = self.t0
        self.write(Transcript().prompt(t0).reply(t0 + 1000, "a").duration(t0 + 2000, 2000), "chat-a", "work")
        self.write(Transcript().prompt(t0).reply(t0 + 1000, "b").duration(t0 + 3000, 3000), "chat-b", "personal")
        by_profile, _ = week.account_ids(self.profiles())
        self.assertEqual(self.recap(by_profile[".claude-work"])["sum"]["workedMs"], 2000)
        self.assertEqual(self.recap(by_profile[".claude-personal"])["sum"]["workedMs"], 3000)
        self.assertEqual(self.recap()["sum"]["workedMs"], 5000)
        self.assertEqual(sorted(a["name"] for a in self.recap()["accounts"]), ["personal", "work"])

    def test_an_ssh_hosts_chats(self):
        t0 = self.t0
        host_chat = {"profiles": [".claude"], "accounts": ["x"], "folder": "/srv/job", "project": "/srv/job",
                     "name": "train", "turns": [[t0, t0 + 600_000, 600_000, []]], "prompts": [t0], "limits": [],
                     "hours": {}, "startTokens": None}
        r = self.recap(extra=[{"host": "gpu", "chats": {"c1": host_chat}, "accounts": [{"id": "x", "name": "lab"}]}])
        self.assertEqual(r["sum"]["workedMs"], 600_000)
        self.assertEqual((r["projects"][0]["name"], r["projects"][0]["host"]), ("job", "gpu"))

    def test_one_machine(self):
        # (All machines, This computer, or one SSH host: that machine's chats alone, and a project's share of the
        # account's week still against every machine's amount, as the account's readings are every machine's)
        t0 = self.t0
        self.write(Transcript().prompt(t0).reply(t0 + 1000, "a").duration(t0 + 2000, 2000), "chat-a", "work")
        work = week.account_ids(self.profiles())[0][".claude-work"]
        key = "claude-opus-5-5"
        host_chat = {"profiles": [".claude"], "accounts": [work], "folder": "/srv/job", "project": "/srv/job",
                     "name": "train", "turns": [[t0, t0 + 600_000, 600_000, []]], "prompts": [t0], "limits": [],
                     "hours": {week.hour_key(t0): dict(week.new_hour(), t={key: [0, 1_000_000, 0, 0, 0, 0, 1]})},
                     "startTokens": None}
        lab = [{"host": "lab", "chats": {"c1": host_chat}, "accounts": [{"id": work, "name": "work"}]}]
        both, here, there = (self.recap(extra=lab, machine=m) for m in (None, "", "lab"))
        self.assertEqual([r["sum"]["workedMs"] for r in (both, here, there)], [602_000, 2000, 600_000])
        self.assertEqual([p["host"] for p in there["projects"]], ["lab"])
        self.assertEqual((both["machine"], here["machine"], there["machine"]), (None, "", "lab"))
        self.assertEqual(sorted(s["host"] for s in there["sources"]), ["", "lab"])   # (every machine still listed)

    def test_every_machine_but_this_computer(self):
        # (Hide This Computer: All machines are the hosts shown; this computer's chats count only in each account's
        # amount, as another machine's, and an account it alone has isn't listed)
        t0 = self.t0
        self.write(Transcript().prompt(t0).reply(t0 + 1000, "a").duration(t0 + 2000, 2000), "chat-a", "work")
        self.write(Transcript().prompt(t0).reply(t0 + 1000, "b").duration(t0 + 3000, 3000), "chat-b", "personal")
        ids = week.account_ids(self.profiles())[0]
        work, personal = ids[".claude-work"], ids[".claude-personal"]
        key = "claude-opus-5-5"
        host_chat = {"profiles": [".claude"], "accounts": [work], "folder": "/srv/job", "project": "/srv/job",
                     "name": "train", "turns": [[t0, t0 + 600_000, 600_000, []]], "prompts": [t0], "limits": [],
                     "hours": {week.hour_key(t0): dict(week.new_hour(), t={key: [0, 1_000_000, 0, 0, 0, 0, 1]})},
                     "startTokens": None}
        lab = [{"host": "lab", "chats": {"c1": host_chat}, "accounts": [{"id": work, "name": "work"}]}]
        hosts, there = self.recap(extra=lab, not_here=True), self.recap(extra=lab, machine="lab")
        self.assertEqual(hosts["sum"]["workedMs"], 600_000)
        self.assertEqual([p["host"] for p in hosts["projects"]], ["lab"])
        self.assertEqual([a["id"] for a in hosts["accounts"]], [work], "personal is only here")
        self.assertEqual(hosts["accounts"][0]["hosts"], ["lab"])
        self.assertEqual((hosts["sum"]["cost"], hosts["machine"]), (there["sum"]["cost"], None))
        self.assertTrue(all(d["weekShare"] == [] for d in hosts["days"]), "no share of a week every machine used")
        # (one machine asked for wins: this computer's own Recap as before)
        self.assertEqual(self.recap(extra=lab, machine="", not_here=True)["sum"]["workedMs"], 5000)

    def test_a_chat_two_machines_have_counts_once(self):
        # (a container that has your home folder, two login nodes with one home: each reads the same transcripts)
        import copy
        t0, now_and_then = self.t0 - 2 * 3600_000, ("sum", "projects", "models", "spend", "lanes")
        self.write(Transcript().prompt(t0).reply(t0 + 1000, "a", output=1_000_000).duration(t0 + 600_000, 600_000)
                   .limit(t0 + 700_000), "chat-a", "work")
        work = week.account_ids(self.profiles())[0][".claude-work"]
        first, accounts = self.chats(), [{"id": work, "name": "work"}]
        alone = self.recap(span="day")
        self.write(Transcript().prompt(t0).reply(t0 + 1000, "a", output=1_000_000).duration(t0 + 600_000, 600_000).limit(t0 + 700_000)
                   .prompt(t0 + 3600_000).reply(t0 + 3601_000, "b", output=1_000_000).duration(t0 + 3700_000, 100_000), "chat-a", "work")
        newer = self.chats()   # (the chat went on: one machine read it before that, the other after)
        ahead = {cid: week.later_by(c, 9000) for cid, c in newer.items()}   # (its clock is set 9 s by this one's)

        def recap(here, *others, **kw):
            sources = [{"host": h, "chats": copy.deepcopy(c), "accounts": accounts, "shift": shift} for h, c, shift in (("", here, 0), *others)]
            asked = json.dumps(sources)
            r = week.recap(sources, 0, "", self.now, self.home, span="day", first_ms=t0, **kw)
            self.assertEqual(json.dumps(sources), asked)
            return r
        r = recap(first, ("docker:dev", first, 0))
        self.assertEqual([r[k] for k in now_and_then], [alone[k] for k in now_and_then])
        whole = recap(newer)
        self.assertEqual((whole["sum"]["workedMs"], whole["sum"]["prompts"], whole["sum"]["chats"]), (700_000, 2, 1))
        for others in ([("lab", newer, 0)], [("lab", ahead, 9000)], [("lab", first, 0), ("login2", ahead, 9000)]):
            r = recap(first, *others)
            self.assertEqual([r[k] for k in now_and_then], [whole[k] for k in now_and_then], others)
        # two of them, and nothing of it here: it's the first's
        r = recap({}, ("login1", first, 0), ("login2", newer, 0))
        self.assertEqual((r["sum"], [p["host"] for p in r["projects"]]), (whole["sum"], ["login1"]))
        # one machine's Recap, or every one's but this computer's: the chat is as that one has it, and counts
        # once in what its account used (what the others alone have of it too)
        readings = {work: {}}
        with mock.patch.object(week, "account_rises", lambda keys: {"seven_day": (0, [])}), \
                mock.patch.object(week, "risen", lambda rises, lo, hi: 20.0):
            for kw in ({"machine": "docker:dev"}, {"not_here": True}):
                r = recap(first, ("docker:dev", first, 0), readings=readings, **kw)
                self.assertEqual((r["sum"]["workedMs"], r["projects"][0]["host"]), (600_000, "docker:dev"))
                self.assertEqual([w["pct"] for w in r["projects"][0]["weekShare"]], [20.0])
                r = recap(newer, ("docker:dev", first, 0), readings=readings, **kw)
                self.assertEqual([w["pct"] for w in r["projects"][0]["weekShare"]], [10.0])
        # a machine whose time zone begins its hours at the half hour: the same tokens under other hours
        half = {cid: dict(c, hours={week.hour_key(week.hour_ms(h) - 1800_000): a for h, a in c["hours"].items()}) for cid, c in newer.items()}
        self.assertEqual(recap(newer, ("lab", half, 0))["sum"]["cost"], whole["sum"]["cost"])

    def test_limits_hit_by_several_chats_are_one_time(self):
        # (10:00; the limit resets at 19:00, as the message says: every hit before is the plan out once)
        t0, hour = self.t0, 3600_000
        self.write(Transcript().prompt(t0).limit(t0 + 1000).limit(t0 + 60_000), "chat-a")
        self.write(Transcript().prompt(t0).limit(t0 + 2000).limit(t0 + 5 * hour), "chat-b")
        r = self.recap()
        self.assertEqual((r["sum"]["limits"], r["sum"]["limitStops"]), (1, 2))
        self.assertEqual(r["days"][-1]["limits"], [t0 + 1000, t0 + 2000, t0 + 60_000, t0 + 5 * hour])  # (marks on the timeline)

    def test_how_often_the_plan_ran_out(self):
        # An account's plan is out from a hit until that limit resets: every
        # chat hitting it until then is that one time; after the reset, a hit
        # is another time. Another account's plan runs out on its own.
        t0, hour = self.t0 - 2 * 3600_000, 3600_000  # (08:00)
        first, second = t0 + 3 * hour, t0 + 8 * hour  # (when the windows reset: 11:00, then 16:00)
        self.write(Transcript().prompt(t0).limit(t0 + 1000, resets=first).limit(t0 + 2 * hour, resets=first)
                   .limit(first + hour, resets=second), "chat-a")
        self.write(Transcript().prompt(t0).limit(t0 + 5 * 60_000, resets=first).limit(first + 2 * hour, resets=second), "chat-b")
        self.write(Transcript().prompt(t0).limit(t0 + 10 * 60_000, resets=first), "chat-c", "personal")
        r = self.recap()
        # work: out at 08:00 (a, b) and at 12:00 (a, b); personal at 08:10 (c)
        self.assertEqual((r["sum"]["limits"], r["sum"]["limitStops"]), (3, 5))
        self.assertEqual(len(r["days"][-1]["limits"]), 6)  # (the timeline marks each chat's)
        chats = [dict(c, id=cid, host="", key="|" + cid) for cid, c in sorted(self.chats().items())]
        tip = next(t for t in week.tips(chats, t0, t0 + week.DAY_MS, r["sum"], [], home=self.home)
                   if t["key"] == "limits")  # (3 prompts: too little to show)
        self.assertEqual(tip["detail"], "your plan ran out 3 times (5 chats stopped)")
        # (the chats it stopped, the one stopped last first: Keep going for each, in the tab)
        self.assertEqual([(c["chatId"], c["count"], c["profileDir"]) for c in tip["chats"]],
                         [("chat-b", 2, ".claude-work"), ("chat-a", 3, ".claude-work"), ("chat-c", 1, ".claude-personal")])
        # Claude Code's own note of the reset comes before the message's time
        self.assertEqual(week.limit_reset({"quotaLimits": {"resetsAt": first // 1000}}, "… · resets 7pm", t0), first)

    def test_without_a_reset_hits_an_hour_apart_are_one_time(self):
        t0, hour = self.t0, 3600_000
        out = "You're out of usage credits"  # (no time named)
        self.write(Transcript().prompt(t0).limit(t0, out).limit(t0 + 50 * 60_000, out).limit(t0 + 100 * 60_000, out)
                   .limit(t0 + 3 * hour, out), "chat-a")
        self.assertEqual((self.recap()["sum"]["limits"], self.recap()["sum"]["limitStops"]), (2, 2))

    def test_a_cache_from_before_learns_when_its_limits_reset(self):
        # a record read before the cache kept them reads them from its
        # transcript once; one whose transcript is gone keeps what it has
        t0, hour = self.t0 - 2 * 3600_000, 3600_000
        first, second = t0 + 3 * hour, t0 + 8 * hour
        self.write(Transcript().prompt(t0).reply(t0 + 1000, "a").limit(t0 + 2000, resets=first)
                   .limit(t0 + 2 * hour, resets=first).limit(first + hour, resets=second), "chat-a")
        gone = self.write(Transcript().prompt(t0).limit(t0 + 3000).limit(t0 + 4 * hour + 60_000), "chat-b")
        cache = self.scan()
        for rec in cache["files"].values():  # (as an older copy of this file wrote it)
            rec["data"].pop("limitResets")
            rec["data"].pop("limitResetsTo")
        before = json.loads(json.dumps(cache))
        gone.unlink()
        cache = self.scan(cache)
        recs = {r["chat"]: r for r in cache["files"].values()}
        self.assertEqual(recs["chat-a"]["data"]["limitResets"],
                         {str(t0 + 2000): first, str(t0 + 2 * hour): first, str(first + hour): second})
        self.assertNotIn("limitResets", recs["chat-b"]["data"])
        self.assertTrue(recs["chat-b"]["gone"])
        for chat in ("chat-a", "chat-b"):  # (the rest as it was)
            old = next(r for r in before["files"].values() if r["chat"] == chat)
            self.assertEqual({k: v for k, v in recs[chat]["data"].items() if not k.startswith("limitResets")}, old["data"])
        chats = week.chats_between(cache, self.profiles(), self.now - 14 * week.DAY_MS, self.now + week.DAY_MS, self.home)
        _, accounts = week.account_ids(self.profiles())
        r = week.recap([{"host": "", "chats": chats, "accounts": accounts}], 0, "", self.now, self.home)
        # (a: out at 08:00 and at 12:00; b, its resets unknown, stopped in both)
        self.assertEqual((r["sum"]["limits"], r["sum"]["limitStops"]), (2, 4))
        # lines an older copy read on, keeping no resets: read for them next time
        later = second + 30 * 60_000
        path = self.write(Transcript().prompt(t0).reply(t0 + 1000, "a").limit(t0 + 2000, resets=first)
                          .limit(t0 + 2 * hour, resets=first).limit(first + hour, resets=second)
                          .limit(later, resets=later + 5 * hour), "chat-a")
        rec = next(r for r in cache["files"].values() if r["chat"] == "chat-a")
        week.read_transcript(path, rec, set())
        del rec["data"]["limitResets"][str(later)]
        self.scan(cache)
        self.assertEqual(rec["data"]["limitResets"][str(later)], later + 5 * hour)

    def test_a_days_chats_and_a_projects(self):
        t0 = self.t0
        self.write(Transcript().prompt(t0).reply(t0 + 1000, "a").duration(t0 + 120_000, 120_000).title("Fix it"), "chat-a")
        self.write(Transcript().prompt(t0 - week.DAY_MS).reply(t0 - week.DAY_MS + 1000, "b")
                   .duration(t0 - week.DAY_MS + 90_000, 90_000), "chat-b")
        r = self.recap()
        self.assertEqual([(c["chatId"], c["name"], c["workedMs"], c["prompts"]) for c in r["days"][-1]["chats"]],
                         [("chat-a", "Fix it", 120_000, 1)])
        self.assertEqual([c["chatId"] for c in r["days"][-2]["chats"]], ["chat-b"])
        self.assertEqual([c["chatId"] for c in r["projects"][0]["chats"]], ["chat-a", "chat-b"])
        self.assertEqual(r["projects"][0]["chatCount"], 2)

    def test_the_trend_of_five_weeks(self):
        t0 = self.t0
        self.write(Transcript().prompt(t0).reply(t0 + 1000, "a").duration(t0 + 60_000, 60_000), "chat-a")
        old = t0 - 21 * week.DAY_MS
        self.write(Transcript().prompt(old).reply(old + 1000, "b").duration(old + 30_000, 30_000), "chat-b")
        kept = old - 7 * week.DAY_MS  # (the first chat kept: a week before that one)
        r = self.recap(days=40, kept_since=kept)
        self.assertEqual([w and w["workedMs"] for w in r["trend"]], [None, 30_000, 0, 0, 60_000])  # (None: before the first chat)
        self.assertEqual(r["trend"][-1]["start"], r["days"][0]["start"])
        self.assertEqual(r["trend"][3]["workedMs"], r["previous"]["workedMs"])
        self.assertEqual(self.recap(back=4, days=40, kept_since=kept)["trend"][:4], [None] * 4)  # (before the first chat kept)

    def test_today_is_compared_up_to_this_time(self):
        # 18:00: what yesterday (and the days before) did after 18:00 isn't
        # what today missed yet, or every number looked down until midnight
        t0 = self.t0  # (10:00 today)
        self.write(Transcript().prompt(t0).reply(t0 + 1000, "a").duration(t0 + 60_000, 60_000), "chat-a")
        for k in (1, 2):
            morning, evening = t0 - k * week.DAY_MS, t0 - k * week.DAY_MS + 11 * 3600_000  # (10:00 and 21:00)
            self.write(Transcript().prompt(morning).reply(morning + 1000, "b").duration(morning + 30_000, 30_000)
                       .prompt(evening).reply(evening + 1000, "c").duration(evening + 40_000, 40_000), "chat-b%d" % k)
        day = self.recap(span="day", days=40)
        self.assertTrue(day["sameTime"])
        self.assertEqual(day["previous"]["workedMs"], 30_000)  # (not the 21:00 turn)
        self.assertEqual([t and t["workedMs"] for t in day["trend"]][-3:], [30_000, 30_000, 60_000])
        # a day that's over is compared whole
        yesterday = self.recap(span="day", back=1, days=40)
        self.assertFalse(yesterday["sameTime"])
        self.assertEqual((yesterday["sum"]["workedMs"], yesterday["previous"]["workedMs"]), (70_000, 70_000))
        # the 7 days ending today: the 7 before up to this time of their last day
        self.assertEqual(self.recap(days=40, kept_since=t0 - 30 * week.DAY_MS)["previous"]["workedMs"], 0)
        self.assertFalse(self.recap(span="all", days=40)["sameTime"])

    def test_a_day_and_everything(self):
        t0 = self.t0
        self.write(Transcript().prompt(t0).reply(t0 + 1000, "a").duration(t0 + 60_000, 60_000), "chat-a")
        yesterday = t0 - week.DAY_MS
        self.write(Transcript().prompt(yesterday).reply(yesterday + 1000, "b").duration(yesterday + 30_000, 30_000), "chat-b")
        old = t0 - 16 * week.DAY_MS
        self.write(Transcript().prompt(old).reply(old + 1000, "c").duration(old + 20_000, 20_000), "chat-c")
        day = self.recap(span="day", days=40)
        self.assertEqual((day["span"], day["from"], day["to"], len(day["days"])), ("day", "2026-10-24", "2026-10-24", 1))
        self.assertEqual((day["sum"]["workedMs"], day["previous"]["workedMs"]), (60_000, 30_000))  # (the day before)
        self.assertEqual([t and t["workedMs"] for t in day["trend"]], [0, 0, 0, 30_000, 60_000])
        self.assertEqual(day["backMax"], 16)  # (back to the first chat's day)
        # each lane ends with its chat's numbers, as What got done has them
        (lane,) = day["lanes"]
        (chat,) = [c for p in day["projects"] for c in p["chats"] if c["chatId"] == lane["id"]]
        self.assertEqual((lane["claudeMs"], lane["cost"]), (chat["workedMs"], chat["cost"]))
        self.assertGreater(lane["cost"], 0)
        self.assertEqual(self.recap(span="day", back=1, days=40)["sum"]["workedMs"], 30_000)
        everything = self.recap(span="all", days=40)
        self.assertEqual((everything["from"], everything["to"], everything["first"]), ("2026-10-08", "2026-10-24", "2026-10-08"))
        self.assertEqual(everything["sum"]["workedMs"], 110_000)
        self.assertIsNone(everything["previous"])
        self.assertEqual(everything["trend"], [])
        # a row per 7 days, newest first, ending today, back to the first chat's day (the oldest: from it)
        self.assertEqual([(r["day"], r["to"], r["workedMs"]) for r in everything["days"]],
                         [("2026-10-18", "2026-10-24", 90_000), ("2026-10-11", "2026-10-17", 0), ("2026-10-08", "2026-10-10", 20_000)])
        self.assertEqual(sum(r["workedMs"] for r in everything["days"]), everything["sum"]["workedMs"])

    def test_a_month(self):
        # the 30 days ending today, a row per 7 days (newest first, the oldest
        # only the month's own days); the 30 before to compare; 30 days a step back
        t0 = self.t0
        self.write(Transcript().prompt(t0).reply(t0 + 1000, "a").duration(t0 + 60_000, 60_000), "chat-a")
        early = t0 - 27 * week.DAY_MS  # (in the month's oldest row)
        self.write(Transcript().prompt(early).reply(early + 1000, "c").duration(early + 20_000, 20_000), "chat-c")
        old = t0 - 35 * week.DAY_MS
        self.write(Transcript().prompt(old).reply(old + 1000, "b").duration(old + 30_000, 30_000), "chat-b")
        month = self.recap(span="month", days=80)
        self.assertEqual((month["span"], month["from"], month["to"]), ("month", "2026-09-25", "2026-10-24"))
        self.assertEqual([(r["day"], r["to"], r["workedMs"]) for r in month["days"]],
                         [("2026-10-18", "2026-10-24", 60_000), ("2026-10-11", "2026-10-17", 0), ("2026-10-04", "2026-10-10", 0),
                          ("2026-09-27", "2026-10-03", 20_000), ("2026-09-25", "2026-09-26", 0)])
        self.assertEqual((month["sum"]["workedMs"], month["previous"]), (80_000, None))  # (the 30 before: 5 of them kept)
        self.assertEqual(sum(r["workedMs"] for r in month["days"]), month["sum"]["workedMs"])
        self.assertEqual(month["backMax"], 1)  # (35 days back: one step)
        month = self.recap(span="month", days=80, kept_since=t0 - 70 * week.DAY_MS)
        self.assertEqual(month["previous"]["workedMs"], 30_000)
        self.assertEqual([t and t["workedMs"] for t in month["trend"]][-3:], [None, 30_000, 80_000])
        self.assertEqual(self.recap(span="month", back=1, days=80)["sum"]["workedMs"], 30_000)
        self.assertEqual(week.span_days("month", 0, self.now)[0][0], "2026-09-25")

    def test_the_tokens_of_a_day_a_week_and_everything(self):
        t0 = self.t0
        once = 5 + 100 + 1000  # (a reply: input, output, cache reads)
        self.write(Transcript().prompt(t0).reply(t0 + 1000, "a").reply(t0 + 2000, "a2", write=40, hour_writes=True)
                   .duration(t0 + 60_000, 60_000), "chat-a")
        yesterday = t0 - week.DAY_MS
        self.write(Transcript().prompt(yesterday).reply(yesterday + 1000, "b").duration(yesterday + 30_000, 30_000), "chat-b")
        old = t0 - 9 * week.DAY_MS
        self.write(Transcript().prompt(old).reply(old + 1000, "c", output=900).duration(old + 20_000, 20_000), "chat-c")
        r = self.recap(days=40, kept_since=t0 - 30 * week.DAY_MS)
        self.assertEqual(r["sum"]["tokenTotal"], 2 * once + 40 + once)  # (cache writes count, searches don't)
        self.assertEqual(r["sum"]["tokenTotal"], sum(r["sum"]["tokens"][k] for k in list(week.USAGE_KEYS)[:5]))
        self.assertEqual([d["tokenTotal"] for d in r["days"]], [0, 0, 0, 0, 0, once, 2 * once + 40])
        self.assertEqual(r["previous"]["tokenTotal"], once + 800)
        self.assertEqual(r["trend"][-1]["tokenTotal"], r["sum"]["tokenTotal"])
        self.assertEqual(r["trend"][-2]["tokenTotal"], r["previous"]["tokenTotal"])
        day = self.recap(span="day", days=40)
        self.assertEqual((day["sum"]["tokenTotal"], day["previous"]["tokenTotal"]), (2 * once + 40, once))
        everything = self.recap(span="all", days=40)
        self.assertEqual(everything["sum"]["tokenTotal"], 4 * once + 40 + 800)
        self.assertEqual(sum(d["tokenTotal"] for d in everything["days"]), everything["sum"]["tokenTotal"])


class HistoryTests(Home):
    """What the cache read stays after Claude deletes a transcript, unless
    the history is off; deleting it starts again from the transcripts."""

    def setUp(self):
        super().setUp()
        t0 = self.t0
        self.kept = self.write(Transcript().prompt(t0).reply(t0 + 1000, "a").duration(t0 + 60_000, 60_000), "chat-a")
        self.deleted = self.write(Transcript().prompt(t0).reply(t0 + 2000, "b").duration(t0 + 30_000, 30_000), "chat-b")
        week.updated_cache(self.cache_root, self.profiles(), self.now)

    def worked(self):
        cache = week.updated_cache(self.cache_root, self.profiles(), self.now)
        chats = week.chats_between(cache, self.profiles(), 0, self.now + week.DAY_MS, self.home)
        return sorted((k, sum(t[2] for t in c["turns"])) for k, c in chats.items())

    def test_a_deleted_transcript_stays_in_the_history(self):
        self.deleted.unlink()  # (Claude's cleanup)
        self.assertEqual(self.worked(), [("chat-a", 60_000), ("chat-b", 30_000)])
        self.assertEqual(week.history_status(self.cache_root)["deletedChats"], 1)
        self.assertEqual(self.worked(), [("chat-a", 60_000), ("chat-b", 30_000)])  # (and on the next read)

    def test_a_chat_claude_moved_to_another_folder_counts_once(self):
        # (Claude moves a chat's transcript when it goes into a worktree: the
        # old path's record stays as history, the new file has the same turns)
        moved = self.kept.parent.parent / "-w--claude-worktrees-x" / self.kept.name
        moved.parent.mkdir()
        self.kept.rename(moved)
        self.assertEqual(self.worked(), [("chat-a", 60_000), ("chat-b", 30_000)])
        self.assertEqual(week.history_status(self.cache_root)["deletedChats"], 0)
        self.assertEqual(week.recap([{"host": "", "chats": week.chats_between(
            week.updated_cache(self.cache_root, self.profiles(), self.now), self.profiles(), 0, self.now + week.DAY_MS,
            self.home), "accounts": week.account_ids(self.profiles())[1]}], 0, "", self.now, self.home)["ok"], True)

    def test_off_it_keeps_only_what_claude_has(self):
        self.deleted.unlink()
        self.worked()
        past = self.cache_root / week.td.USAGE_PAST_FILE  # (the plan windows that ended go too)
        week.td.write_json_atomic(past, {"version": 1, "windows": [{"key": "five_hour"}]})
        self.assertEqual(week.history_status(self.cache_root)["planWindows"], 1)  # (so the question asks)
        # (it says how many chats it forgot, as the question before counted them)
        self.assertEqual(week.set_history(self.cache_root, False),
                         (True, "The Recap no longer keeps history. It counts Claude Code's chats still on this computer "
                                "(deleted: 1 deleted chat, your past plan usage)"))
        self.assertEqual(self.worked(), [("chat-a", 60_000)])
        self.assertFalse(week.history_status(self.cache_root)["keep"])
        self.assertFalse(past.exists())
        self.assertTrue(week.set_history(self.cache_root, True)[0])
        self.assertTrue(week.history_status(self.cache_root)["keep"])

    def test_off_a_moved_chat_keeps_its_tokens(self):
        moved = self.kept.parent.parent / "-w--claude-worktrees-x" / self.kept.name
        moved.parent.mkdir()
        self.kept.rename(moved)
        self.worked()
        week.set_history(self.cache_root, False)
        cache = week.updated_cache(self.cache_root, self.profiles(), self.now)
        chat = week.chats_between(cache, self.profiles(), 0, self.now + week.DAY_MS, self.home)["chat-a"]
        self.assertEqual(sum(t[1] for agg in chat["hours"].values() for t in agg["t"].values()), 100)  # (its output)

    def test_a_chat_of_a_folder_this_run_doesnt_read_isnt_deleted(self):
        # (another front end's settings have no such extra Claude folder: they share the cache)
        self.write(Transcript().prompt(self.t0).reply(self.t0 + 1000, "c"), "chat-c", "personal")
        week.updated_cache(self.cache_root, self.profiles(), self.now)
        week.updated_cache(self.cache_root, [p for p in self.profiles() if p.real.name == ".claude-work"], self.now)
        self.assertEqual(week.history_status(self.cache_root)["deletedChats"], 0)

    def test_forget_starts_again_from_the_transcripts(self):
        self.deleted.unlink()
        self.worked()
        past = self.cache_root / week.td.USAGE_PAST_FILE
        week.td.write_json_atomic(past, {"version": 1, "windows": []})
        self.assertTrue(week.forget_history(self.cache_root)[0])
        self.assertFalse((self.cache_root / week.CACHE_FILE).exists())
        self.assertFalse(past.exists())
        self.assertEqual(self.worked(), [("chat-a", 60_000)])
        self.assertEqual(week.history_status(self.cache_root)["since"], "2026-10-24")


class TipTests(Home):
    def hour(self, **w):
        agg = {"t": {}, "w": [0] * week.W_SIZE, "b": {}, "a": {}, "g": {}}
        for name, v in w.items():
            agg["w"][getattr(week, name)] = v
        return agg

    def chat(self, hours, **kw):
        return dict({"key": kw.pop("key", "|c"), "hours": hours, "startTokens": None}, **kw)

    def test_a_behavior_from_a_tenth_of_the_usage(self):
        h = str(self.t0 // week.HOUR_MS)
        chats = [self.chat({h: self.hour(W_ALL=100, W_MAX=12, W_LONG=9, N_ALL=10)})]
        tips = week.tips(chats, self.t0 - week.DAY_MS, self.now, {}, [])
        self.assertEqual([(t["key"], t["pct"]) for t in tips], [("max_effort", 12)])  # not long context: 9%

    def test_many_chats_at_once(self):
        h = str(self.t0 // week.HOUR_MS)
        chats = [self.chat({h: dict(self.hour(W_ALL=10, N_ALL=1), b={"3": 10})}, key="|%d" % i) for i in range(4)]
        tips = week.tips(chats, self.t0 - week.DAY_MS, self.now, {}, [])
        self.assertEqual([(t["key"], t["pct"], t["detail"]) for t in tips], [("high_parallel", 100, "up to 4 at once")])

    def test_a_chat_running_for_hours(self):
        hours = {str(self.t0 // week.HOUR_MS - i): self.hour(W_ALL=10, N_ALL=1) for i in range(8)}
        short = {str(self.t0 // week.HOUR_MS): self.hour(W_ALL=10, N_ALL=1)}
        chats = [self.chat(hours, key="|c1", id="c1", name="the parser", folder="/w/app", profiles=[".claude-work"]),
                 self.chat(short, key="|c2", id="c2", name="a question")]
        tips = week.tips(chats, self.t0 - week.DAY_MS, self.now, {}, [], home=self.home)
        self.assertEqual([t["key"] for t in tips], ["long_running"])
        # (it names the chats that ran that long, to stop the ones you no longer need)
        self.assertEqual(tips[0]["chats"], [{"name": "the parser", "chatId": "c1", "host": "", "profileDir": ".claude-work",
                                              "folder": "/w/app", "cwd": "/w/app", "count": 8}])
        self.assertEqual(tips[0]["more"], 0)

    def test_subagents(self):
        h = str(self.t0 // week.HOUR_MS)
        heavy = self.chat({h: self.hour(W_ALL=10, W_SUB=8, N_SUB=1, N_ALL=2)}, key="|a")
        light = self.chat({h: self.hour(W_ALL=10, W_SUB=1, N_SUB=1, N_ALL=2)}, key="|b")
        self.assertEqual([(t["key"], t["pct"]) for t in week.tips([heavy, light], self.t0 - week.DAY_MS, self.now, {}, [])],
                         [("subagent_heavy", 50)])

    def test_what_made_the_large_results(self):
        self.assertEqual(week.big_result_tip({"Read|/w/app/data.csv": [3, 40_000], "Bash|ls": [1, 12_000]}),
                         ("Read data.csv in parts", "up to 40k tokens, 3 times", ""))
        self.assertEqual(week.big_result_tip({"Bash|pytest -v": [1, 12_000]})[0], 'Shorten the output of "pytest -v"')
        self.assertEqual(week.big_result_tip({"mcp__github__search|": [1, 12_000]})[0], "Ask github for smaller results")

    def test_waiting_and_limits(self):
        waits = [[self.t0, self.t0 + 20 * MIN]]
        tips = week.tips([], self.t0 - week.DAY_MS, self.now, {"limits": 3}, waits)
        self.assertEqual([t["key"] for t in tips], ["waits", "limits"])
        self.assertIn("20m 0s", tips[0]["detail"])

    def test_tips_from_transcripts(self):
        t0, tr = self.t0, Transcript()
        tr.prompt(t0).reply(t0 + 1000, "a", effort="max", inp=150_000, read=0)
        tr.duration(t0 + 3600_000, 3600_000)  # (an hour of Claude's work: enough to stand on)
        self.write(tr)
        r = self.recap()
        keys = {t["key"] for t in r["tips"]}
        self.assertTrue({"max_effort", "cache_miss", "always_on_context"} <= keys, keys)
        self.assertNotIn("long_context", keys)  # (150k is the limit, not over it)
        self.assertFalse(r["tooLittle"])

    def test_too_little_for_tips(self):
        # One prompt and a minute of Claude's work: its one request's habits
        # would be 100% of the usage; the tab says it's too little instead
        t0, tr = self.t0, Transcript()
        tr.prompt(t0).reply(t0 + 1000, "a", effort="max", inp=150_000, read=0).duration(t0 + 60_000, 60_000)
        self.write(tr)
        r = self.recap()
        self.assertEqual((r["tips"], r["tooLittle"]), ([], True))
        for k in range(1, 20):  # (20 prompts are enough, however short the work)
            tr.prompt(t0 + 60_000 + k * 1000)
        self.write(tr)
        self.assertEqual(self.recap()["tooLittle"], False)

    def test_a_plugins_skill_is_one_tip(self):
        # A plugin's skill ("plugin:skill") counts in the plugin too, on the
        # same requests: one tip, the skill's; the plugin's only for the rest
        h = str(self.t0 // week.HOUR_MS)

        def shown(attrs):
            chats = [self.chat({h: dict(self.hour(W_ALL=100, N_ALL=10), a=attrs)})]
            return [(t["key"], t["pct"], t["detail"]) for t in week.tips(chats, self.t0 - week.DAY_MS, self.now, {}, [])]
        # (a tip's share is beside it, never again in its detail)
        self.assertEqual(shown({"skill:sp:debug": 30, "plugin:sp": 35}), [("skill", 30, "")])
        self.assertEqual(shown({"skill:sp:debug": 30, "plugin:sp": 50}),
                         [("skill", 30, ""), ("plugin", 20, "its usage besides /sp:debug")])
        # (a skill of no plugin, or a plugin's skill under a tenth: different requests, or none told)
        self.assertEqual([k for k, _, _ in shown({"skill:review": 30, "plugin:sp": 20})], ["skill", "plugin"])
        self.assertEqual(shown({"skill:sp:debug": 5, "plugin:sp": 35}), [("plugin", 35, "")])

    def test_coming_back_after_the_cache_expired_from_a_tenth(self):
        cold = {"count": 3, "cost": 12.0, "chats": [{"name": "parser", "resumes": 2}, {"name": "notes", "resumes": 1}]}
        tips = week.tips([], self.t0 - week.DAY_MS, self.now, {"cost": 100.0}, [], cold)
        self.assertEqual([(t["key"], t["pct"], t["detail"]) for t in tips],
                         [("cold", 12, "you came back to chats after their cache had expired 3 times")])
        self.assertEqual([(c["name"], c["count"]) for c in tips[0]["chats"]], [("parser", 2), ("notes", 1)])
        self.assertEqual(week.tips([], self.t0 - week.DAY_MS, self.now, {"cost": 130.0}, [], cold), [])  # (9%)


class UsageMixTests(Home):
    """Where the usage went, weighed as Claude Code's /usage weighs it, and how it moved."""

    def weights(self, **replies):
        # (a reply's weight, as /usage weighs it: Opus, its read, input and output)
        return {k: week.usage_weight("claude-opus-5-5", inp, out, read, 0) for k, (inp, out, read) in replies.items()}

    def test_where_the_usage_went_and_how_it_moved(self):
        t0, before = self.t0, self.t0 - 7 * week.DAY_MS
        w = self.weights(a=(5, 100, 1000), b=(0, 0, 200_000), s=(5, 100, 1000), n=(5, 100, 1000))
        # These days: the main chat at xhigh (one request carried over 150k
        # of context), its subagent at max, a reply with no effort noted
        tr = Transcript().prompt(t0).reply(t0 + 1000, "a", effort="xhigh").reply(t0 + 2000, "b", inp=0, output=0,
                                                                                  read=200_000, effort="xhigh")
        tr.reply(t0 + 3000, "n").duration(t0 + 3600_000, 3600_000)
        self.write(tr, "chat-a")
        self.write(Transcript().reply(t0 + 1500, "s", effort="max", isSidechain=True), "chat-a", sub="agent-1")
        # The week before: Sonnet, its main chat at xhigh and its subagent at medium, as much each
        self.write(Transcript().prompt(before).reply(before + 1000, "p", model="claude-sonnet-5-5", effort="xhigh")
                   .duration(before + 60_000, 60_000), "chat-p")
        self.write(Transcript().reply(before + 1500, "q", model="claude-sonnet-5-5", effort="medium", isSidechain=True),
                   "chat-p", sub="agent-1")
        r = self.recap(kept_since=self.t0 - 30 * week.DAY_MS)
        total = sum(w.values())

        def pct(x):
            return round(100 * x / total, 1)
        self.assertEqual(r["usageMix"], [
            {"key": "subagents", "pct": pct(w["s"]), "before": 50.0},
            {"key": "long_context", "pct": pct(w["b"]), "before": 0.0},
            {"key": "effort:xhigh", "pct": pct(w["a"] + w["b"]), "before": 50.0},
            {"key": "effort:max", "pct": pct(w["s"]), "before": 0.0},
            {"key": "effort:medium", "pct": 0.0, "before": 50.0},  # (none now: shown, it was half)
            {"key": "effort:", "pct": pct(w["n"]), "before": 0.0},  # (what has no level noted, last)
        ])
        self.assertEqual([(m["model"], m["share"], m["before"]) for m in r["models"]], [("Opus 5.5", 1, 0)])
        # The tips' shares are the same weighing, with theirs the period before
        tip = next(t for t in r["tips"] if t["key"] == "long_context")
        self.assertEqual((tip["pct"], tip["before"]), (round(100 * w["b"] / total), 0))
        self.assertEqual([(c["chatId"], c["count"]) for c in tip["chats"]], [("chat-a", 1)])
        # Overall has nothing before it; a period the Recap doesn't have whole isn't compared
        self.assertTrue(all(p["before"] is None for p in self.recap(span="all")["usageMix"]))
        uncompared = self.recap()
        self.assertTrue(all(p["before"] is None for p in uncompared["usageMix"]))
        self.assertEqual(uncompared["models"][0]["before"], None)

    def test_a_cache_from_before_gets_its_effort_levels_once(self):
        # An older copy kept no effort levels: what the transcripts still
        # have is read again for them once; a deleted chat's usage keeps its
        # weight, with no level noted
        t0 = self.t0
        w = self.weights(a=(5, 100, 1000), m=(5, 300, 1000), b=(5, 100, 5000), c=(5, 100, 1000))
        tr = Transcript().prompt(t0).reply(t0 + 1000, "a", effort="xhigh").reply(t0 + 2000, "m", output=300, effort="max")
        tr.duration(t0 + 60_000, 60_000)
        path = self.write(tr, "chat-a")
        gone = self.write(Transcript().prompt(t0).reply(t0 + 1000, "b", read=5000, effort="xhigh")
                          .duration(t0 + 90_000, 90_000), "chat-b")
        cache = self.scan()
        for rec in cache["files"].values():  # (as an older copy of this file wrote it)
            rec["data"].pop("effortTo")
            for agg in rec["data"]["hours"].values():
                agg.pop("e")
            rec["state"]["msg"] = rec["state"]["msg"][:6]
        before = json.loads(json.dumps(cache))
        gone.unlink()
        cache = self.scan(cache)
        recs = {r["chat"]: r for r in cache["files"].values()}
        self.assertEqual(recs["chat-b"]["data"], next(r for r in before["files"].values() if r["chat"] == "chat-b")["data"])
        hours = recs["chat-a"]["data"]["hours"]
        self.assertEqual([agg["e"] for agg in hours.values()], [{"xhigh": w["a"], "max": w["m"]}])
        old = next(r for r in before["files"].values() if r["chat"] == "chat-a")["data"]
        for h, agg in hours.items():  # (the rest as it was)
            self.assertEqual({k: v for k, v in agg.items() if k != "e"}, old["hours"][h])
        r = self.recap_of(cache)
        total = w["a"] + w["m"] + w["b"]
        self.assertEqual({p["key"]: p["pct"] for p in r["usageMix"] if p["key"].startswith("effort:")},
                         {"effort:xhigh": round(100 * w["a"] / total, 1), "effort:max": round(100 * w["m"] / total, 1),
                          "effort:": round(100 * w["b"] / total, 1)})
        # lines an older copy read on (no level kept): read for it next time, once
        tr.reply(t0 + 2 * 3600_000, "c", effort="medium")
        path.write_text(tr.text())
        rec = recs["chat-a"]
        was = rec["offset"]
        week.read_transcript(path, rec, set())
        rec["data"]["effortTo"] = was
        for agg in rec["data"]["hours"].values():
            agg["e"].pop("medium", None)
        self.scan(cache)
        self.scan(cache)
        self.assertEqual(sum(agg["e"].get("medium", 0) for agg in rec["data"]["hours"].values()), w["c"])

    def recap_of(self, cache):
        chats = week.chats_between(cache, self.profiles(), self.now - 14 * week.DAY_MS, self.now + week.DAY_MS, self.home)
        _, accounts = week.account_ids(self.profiles())
        return week.recap([{"host": "", "chats": chats, "accounts": accounts}], 0, "", self.now, self.home)


class time_zone:
    """The local time zone for a while (TZ, time.tzset); skipped where its tz data isn't."""

    def __init__(self, test, name):
        if name != "UTC" and not os.path.exists(os.path.join("/usr/share/zoneinfo", name)):
            test.skipTest("no time zone data for " + name)
        self.name = name

    def __enter__(self):
        self.old = os.environ.get("TZ")
        os.environ["TZ"] = self.name
        time.tzset()

    def __exit__(self, *exc):
        if self.old is None:
            os.environ.pop("TZ", None)
        else:
            os.environ["TZ"] = self.old
        time.tzset()


class LocalHourTests(Home):
    """A chat's hours are the local clock's (week.hour_start): in a half-hour
    (India) or 45-minute (Nepal) time zone, what a reply cost counts for the
    day it came on; in a whole-hour one the keys are what they always were."""

    def every_5_minutes(self, start, hours):
        return range(start, start + hours * week.HOUR_MS, week.BUCKET_MS)

    def test_whole_hour_zones_keep_their_keys_across_dst(self):
        # Paris and New York leave summer time on 2026-10-25 and 2026-11-01, enter it on 2026-03-29 and 2026-03-08
        for name, utc in (("UTC", (2026, 10, 24, 22)), ("Europe/Paris", (2026, 10, 24, 22)),
                          ("Europe/Paris", (2026, 3, 28, 22)), ("America/New_York", (2026, 11, 1, 3)),
                          ("America/New_York", (2026, 3, 8, 4))):
            start = int(datetime(*utc, tzinfo=timezone.utc).timestamp() * 1000)
            with time_zone(self, name), self.subTest(name=name, at=utc):
                for ts in self.every_5_minutes(start, 6):
                    h = week.hour_key(week.hour_start(ts))
                    self.assertEqual(h, str(ts // week.HOUR_MS))
                    self.assertEqual((ts - week.hour_ms(h)) // week.BUCKET_MS, (ts // week.BUCKET_MS) % 12)

    def test_half_and_three_quarter_hour_zones(self):
        # Lord Howe Island: +10:30, and +11 in summer (half an hour: from
        # 2026-10-04 02:00 to 2026-04-05 02:00, back to 01:30)
        def clock_hour(ms):
            local = datetime.fromtimestamp(ms / 1000)
            return local.date(), local.hour, local.fold   # (fold: an hour the clock went through twice)
        for name, fraction, local_start in (("Asia/Kolkata", ".5", (2026, 10, 23, 20)),
                                            ("Asia/Kathmandu", ".25", (2026, 10, 23, 20)),
                                            ("Australia/Lord_Howe", None, (2026, 10, 3, 20)),
                                            ("Australia/Lord_Howe", None, (2026, 4, 4, 20))):
            with time_zone(self, name), self.subTest(name=name, at=local_start):
                for ts in self.every_5_minutes(int(datetime(*local_start).timestamp() * 1000), 12):
                    h = week.hour_key(week.hour_start(ts))
                    begun = week.hour_ms(h)
                    # the first moment of the clock's hour ts is in
                    self.assertTrue(0 <= ts - begun < week.HOUR_MS)
                    self.assertEqual(clock_hour(begun), clock_hour(ts), (datetime.fromtimestamp(ts / 1000), h))
                    self.assertNotEqual(clock_hour(begun - 1000), clock_hour(ts))
                    if fraction:
                        self.assertTrue(h.endswith(fraction), h)
                        local = datetime.fromtimestamp(ts / 1000)
                        self.assertEqual(begun, int(local.replace(minute=0, second=0, microsecond=0).timestamp() * 1000))

    def test_a_reply_after_midnight_counts_for_its_day(self):
        with time_zone(self, "Asia/Kolkata"):
            self.now = int(datetime(2026, 10, 24, 12, 0).timestamp() * 1000)
            t = int(datetime(2026, 10, 24, 0, 15).timestamp() * 1000)
            self.write(Transcript().prompt(t - MIN).reply(t, "a").duration(t + MIN, 2 * MIN))
            once = 5 + 100 + 1000
            day = self.recap(span="day", kept_since=t - 7 * week.DAY_MS)
            self.assertEqual((day["from"], day["sum"]["tokenTotal"], day["previous"]["tokenTotal"]), ("2026-10-24", once, 0))
            self.assertGreater(day["sum"]["cost"], 0)
            self.assertEqual([c["cost"] > 0 for c in day["days"][0]["chats"]], [True])
            self.assertEqual(self.recap(span="day", back=1)["sum"]["tokenTotal"], 0)
            # its 5 minutes: the ones it came in (how many chats ran at once)
            (rec,) = [r for r in self.scan()["files"].values() if not r.get("sub")]
            ((h, agg),) = rec["data"]["hours"].items()
            ((b, _),) = agg["b"].items()
            self.assertEqual(week.hour_ms(h) // week.BUCKET_MS + int(b), t // week.BUCKET_MS)

    def test_an_older_cache_is_read_as_it_was(self):
        # Hours read before (UTC hours, in any zone) still count: the history stays
        t = int(datetime(2026, 10, 24, 6, 15, tzinfo=timezone.utc).timestamp() * 1000)   # (11:45 in India)
        tr = Transcript().prompt(t - MIN).reply(t, "a")
        self.write(tr)
        with time_zone(self, "UTC"):
            cache = self.scan()
        self.assertEqual(list(next(iter(cache["files"].values()))["data"]["hours"]), [str(t // week.HOUR_MS)])
        with time_zone(self, "Asia/Kolkata"):
            self.write(tr.reply(t + 2 * MIN, "b").duration(t + 3 * MIN, 4 * MIN))
            cache = self.scan(cache)   # (what was added: its reply in a local hour, 11:00 there)
            hours = next(iter(cache["files"].values()))["data"]["hours"]
            self.assertEqual(sorted(hours), sorted([str(t // week.HOUR_MS), "498005.5"]))
            self.assertEqual(week.hour_ms("498005.5"), int(datetime(2026, 10, 24, 11, 0).timestamp() * 1000))
            chats = week.chats_between(cache, self.profiles(), t - week.DAY_MS, t + week.DAY_MS, self.home)
            self.assertEqual(sorted(chats["chat-a"]["hours"]), sorted(hours))
            self.assertEqual(week.first_activity(cache), week.hour_ms("498005.5"))   # (its earliest hour began then)
            once = 5 + 100 + 1000
            self.now = t + week.HOUR_MS
            self.assertEqual(self.recap(span="day")["sum"]["tokenTotal"], 2 * once)

    def test_hours_that_overlap_the_span(self):
        hours = {"100": {}, "100.5": {}, "101": {}, "99.75": {}}
        cache = {"files": {"f": {"chat": "c", "profiles": [], "data": {
            "hours": {h: dict(week.new_hour()) for h in hours}, "turns": [], "prompts": [], "limits": []}}}}
        got = week.chats_between(cache, [], 100 * week.HOUR_MS + 1, 101 * week.HOUR_MS - 1, self.home)
        self.assertEqual(sorted(got["c"]["hours"]), ["100", "100.5", "99.75"])   # (not 101: it starts after)


class WeekRowClockTests(unittest.TestCase):
    """The Recap's Week view (WeekView.qml) places a time on its day's row by
    that day's own clock, under the hours over the rows: on a day of 25 hours
    (Paris, Sun 25 Oct 2026) or 23 (New York, Sun 8 Mar 2026) 18:00 was
    drawn at 17:15 or 18:45 of the other rows."""

    def run_qml_functions(self, name, days, script):
        import re
        import shutil
        import subprocess
        if not shutil.which("node"):
            self.skipTest("node isn't installed")
        qml = (ROOT / "package/contents/ui/WeekView.qml").read_text()
        functions = "".join(re.search(r"\n    (function %s\(.*?\n    \})\n" % f, qml, re.S).group(1) + "\n"
                            for f in ("dayPlace", "dayMoment"))
        with time_zone(self, name):
            spans = [(d, start, end) for d, start, end in week.span_days("week", 0, days[1]) if d == days[0]]
        out = subprocess.run(["node", "-e", functions + "const day = " + json.dumps({"start": spans[0][1], "end": spans[0][2]})
                              + ";\n" + script], capture_output=True, text=True, timeout=60, env=dict(os.environ, TZ=name))
        if out.returncode:
            raise AssertionError(out.stderr)
        return day_hours(spans[0]), json.loads(out.stdout)

    def test_a_day_the_clock_changes_has_its_times_under_its_hours(self):
        for name, day, hours in (("Europe/Paris", "2026-10-25", 25), ("Europe/Paris", "2026-03-29", 23),
                                 ("America/New_York", "2026-03-08", 23), ("UTC", "2026-10-25", 24)):
            with time_zone(self, name):
                y, m, d = map(int, day.split("-"))
                at = {h: int(datetime(y, m, d, h).timestamp() * 1000) for h in (0, 1, 6, 12, 18)}
                now = int(datetime(y, m, d + 2, 12).timestamp() * 1000)
            with self.subTest(name=name, day=day):
                length, places = self.run_qml_functions(name, (day, now), "console.log(JSON.stringify({"
                    "at: " + json.dumps(at) + ", place: Object.fromEntries(Object.entries(" + json.dumps(at)
                    + ").map(([h, ms]) => [h, dayPlace(day, ms)])), back: [6, 12, 18].map(h => dayMoment(day, h / 24)),"
                    " ends: [dayPlace(day, day.start - 1), dayPlace(day, day.end), dayMoment(day, 0), dayMoment(day, 1)]}))")
                self.assertEqual(length, hours)
                self.assertEqual({int(h): round(p * 24, 6) for h, p in places["place"].items()}, {0: 0, 1: 1, 6: 6, 12: 12, 18: 18})
                self.assertEqual(places["back"], [at[6], at[12], at[18]])
                self.assertEqual(places["ends"][:2], [0, 1])
                self.assertEqual(places["ends"][2:], [at[0], at[0] + hours * week.HOUR_MS])


def day_hours(span):
    return (span[2] - span[1]) / week.HOUR_MS



class OneRefreshTests(unittest.TestCase):
    """The popup's Refresh (its top row's; in VS Code the view's title bar's,
    the Command Palette's or an editor tab's header's) also reads the tab
    shown again, as when it opens: the Recap (week.py for the days shown),
    Permissions or Projects. The Recap's own Read again (↻) beside its days
    is gone, so there's one Refresh (Plasma, GNOME and VS Code)."""

    def body(self, pattern, text):
        import re
        found = re.search(pattern, text, re.S)
        self.assertIsNotNone(found, pattern)
        return found.group(1)

    def test_plasma(self):
        ui = ROOT / "package/contents/ui"
        refresh = self.body(r'text: i18n\("Refresh"\)\s+onClicked: \{(.*?)\n                \}',
                            (ui / "FullRepresentation.qml").read_text())
        for read in ("root.rereadWeek()", "root.loadPerms()", 'if (root.popupTab === "projects")\n                        root.loadProjects()'):
            self.assertIn(read, refresh)
        main = (ui / "main.qml").read_text()
        # (the Recap's days, and its limits over time once they're in view)
        self.assertIn("loadWeek()", self.body(r"\n    function rereadWeek\(\) \{(.*?)\n    \}", main))
        self.assertIn('if (popupTab !== "week")\n            return', self.body(r"\n    function loadWeek\(\) \{(.*?)\n    \}", main))
        # (and the Recap once more, when the plan usage Refresh fetched came in)
        self.assertIn("usageAskedAt = Date.now()", self.body(r"\n    function fetchUsage\(\) \{(.*?)\n    \}", main))
        self.assertIn("loadWeek()", self.body(r"\n    function usageCameIn\(\) \{(.*?)\n    \}", main))
        self.assertIn('if (popupTab !== "perms"', self.body(r"\n    function loadPerms\(\) \{(.*?)\n    \}", main))
        week = (ui / "WeekView.qml").read_text()
        for gone in ("Icons.plasma.refresh", "root.loadWeek", "Read again", "These days read again"):
            self.assertFalse(gone in week, gone)
        for kept in ("Icons.plasma.share", "Icons.plasma.previous", "Icons.plasma.next", "root.setWeekSpan(modelData[0])"):
            self.assertIn(kept, week)
        for view in ("PermsView.qml", "ProjectsView.qml"):
            self.assertNotIn("Icons.plasma.refresh", (ui / view).read_text())

    def test_gnome(self):
        ext = ROOT / "gnome/extension"
        indicator = (ext / "indicator.js").read_text()
        self.assertIn("this._loadTab();", self.body(r"iconButton\(Icons\.gnome\.refresh, \(\) => \{(.*?)\}\), 'Refresh'\)", indicator))
        tab = self.body(r"\n    _loadTab\(\) \{(.*?)\n    \}", indicator)
        self.assertIn("this.loadWeek()", tab)
        self.assertIn("this.loadPerms()", tab)
        # (and the Recap once more, when the plan usage Refresh fetched came in)
        self.assertIn("this._usageWait();", self.body(r"\n    async fetchUsage\(\) \{(.*?)\n    \}", indicator))
        self.assertIn("this.loadWeek();", self.body(r"\n    _usageWait\(\) \{(.*?)\n    \}", indicator))
        week = (ext / "ui/weekView.js").read_text()
        for gone in ("Icons.gnome.refresh", "loadWeek", "Read again", "These days read again"):
            self.assertFalse(gone in week, gone)
        self.assertIn("Icons.gnome.previous", week)
        self.assertNotIn("Icons.gnome.refresh", (ext / "ui/permsView.js").read_text())

    def test_vscode(self):
        vs = ROOT / "vscode"
        # (the command goes to the window's session, which has the dashboard's pages refresh: core/src/app/commands.ts
        # SESSION_COMMANDS, which extension.ts registers from)
        self.assertIn('"talpyDen.refresh": { call: "refresh" },', (ROOT / "core/src/app/commands.ts").read_text())
        self.assertIn('Object.entries(SESSION_COMMANDS).map(([id, call]) => vscode.commands.registerCommand(id, () => session.run(call)))', (vs / "src/extension.ts").read_text())
        self.assertIn('case "refresh":\n          pages.refresh();', (ROOT / "core/src/session.ts").read_text())
        pages = (ROOT / "core/src/dashboardPages.ts").read_text()   # (the dashboard's pages: the core's)
        self.assertIn('this.broadcast({ type: "readAgain" });', self.body(r"\n  refresh\(\): void \{(.*?)\n  \}", pages))
        self.assertIn('case "readAgain": {\n      const store = msg.recap ? recapAgain : readAgain;\n      store.set(store.get() + 1);',
                      (vs / "webview/main.tsx").read_text())
        # (and the Recap once more, when the plan usage Refresh fetched came in)
        dash = (ROOT / "core/src/dashboard.ts").read_text()
        self.assertIn("this.usageWait();", self.body(r"\n  async fetchUsage\(\): Promise<void> \{(.*?)\n  \}", dash))
        self.assertIn("this.onUsageCameInEmitter.fire();", self.body(r"\n  private usageWait\(\): void \{(.*?)\n  \}", dash))
        self.assertIn('dash.onUsageCameIn(() => this.broadcast({ type: "readAgain", recap: true }))', pages)
        components = vs / "webview/components"
        self.assertIn("ask();", self.body(r"\n  const again = \(\) => \{(.*?)\n  \};", (components / "WeekView.tsx").read_text()))
        for name, read in (("WeekView.tsx", "useReadAgain(visible, again, true);"), ("PermsView.tsx", 'useReadAgain(visible, () => {\n    setChange("");\n    ask();\n  });'),
                           ("ProjectsView.tsx", 'useReadAgain(visible, () => post({ type: "projects" }));')):
            with self.subTest(name=name):
                source = (components / name).read_text()
                self.assertTrue(read in source, read)
                self.assertFalse("I.refresh" in source, name)
        week = (components / "WeekView.tsx").read_text()
        for gone in ("Read again", "These days read again"):
            self.assertFalse(gone in week, gone)
        self.assertIn("I.share", week)

class SpendTests(Home):
    def test_cold_resumes(self):
        t0, hour = self.t0, 3600_000
        tr = Transcript().prompt(t0).reply(t0 + 1000, "a", output=1000, read=0, write=100_000, hour_writes=True)
        tr.duration(t0 + 2000, 2000).prompt(t0 + 2 * hour)
        tr.reply(t0 + 2 * hour + 1000, "b", output=1000, read=0, write=100_000, hour_writes=True)  # (its cache gone)
        tr.duration(t0 + 2 * hour + 2000, 2000).prompt(t0 + 2 * hour + 60_000)
        tr.reply(t0 + 2 * hour + 61_000, "c", output=10, read=100_000).duration(t0 + 2 * hour + 62_000, 2000)
        self.write(tr)
        s = self.recap()["spend"]
        self.assertEqual((s["cold"]["count"], s["cold"]["cost"]), (1, 0.78))  # (written again at 8, not read at 0.2)
        self.assertEqual(s["cold"]["chats"][0]["resumes"], 1)
        self.assertEqual(set(s), {"cold"})  # (the costliest turns and chats went with the Recap's section)


class WorkTests(Home):
    def test_what_claude_did(self):
        t0 = self.t0
        edit = {"file_path": "/w/app/a.py", "old_string": "a\nb\n", "new_string": "a\nc\nd\n"}
        tr = Transcript().prompt(t0).reply(t0 + 1000, "a", tools=[
            ("E", "Edit", edit), ("W", "Write", {"file_path": "/w/app/b.py", "content": "x\ny\n"}),
            ("E2", "Edit", dict(edit, old_string="a")), ("B", "Bash", {"command": "make test"}),
            ("A", "Agent", {"prompt": "look"}), ("M", "mcp__github__search", {}),
            ("E3", "Edit", {"file_path": "/w/app/refused.py", "old_string": "a", "new_string": "b\nc\nd\n"})])
        for n, tid in enumerate(("E", "W", "E2", "E3")):   # (what one that was refused or failed asked for isn't what it did)
            tr.result(t0 + 2000 + n, tid, error=tid == "E3")
        tr.compacted(t0 + 50_000).reply(t0 + 60_000, "b", tools=[("S", "WebFetch", {"url": "https://x.org"})])
        tr.duration(t0 + 70_000, 70_000)
        self.write(tr)
        w = self.recap()["work"]
        self.assertEqual((w["toolCalls"], w["commands"], w["edits"], w["files"], w["subagents"], w["compactions"],
                          w["webFetches"]), (8, 1, 4, 2, 1, 1, 1))
        self.assertEqual((w["linesAdded"], w["linesRemoved"]), (2 + 2 + 2, 1 + 0 + 0))
        self.assertEqual(week.edit_lines("Write", {"content": "1\n2\n3"}), (3, 0))
        self.assertEqual(week.edit_lines("MultiEdit", {"edits": [edit, edit]}), (4, 2))

    def test_the_period_befores_counts_when_its_comparable(self):
        t0 = self.t0
        self.write(Transcript().prompt(t0).reply(t0 + 1000, "a", tools=[("B", "Bash", {"command": "ls"})])
                   .duration(t0 + 60_000, 60_000))
        before = t0 - 7 * week.DAY_MS
        self.write(Transcript().prompt(before).reply(before + 1000, "b", tools=[("B2", "Bash", {"command": "ls"}),
                                                                                ("B3", "Bash", {"command": "ls"})])
                   .duration(before + 60_000, 60_000), "chat-b")
        r = self.recap(kept_since=t0 - 30 * week.DAY_MS)
        self.assertEqual((r["work"]["commands"], r["workBefore"]["commands"]), (1, 2))
        self.assertIsNone(self.recap()["workBefore"])  # (the Recap doesn't have that week whole)
        self.assertIsNone(self.recap(span="all", days=40)["workBefore"])


def commit_call(tid, command):
    return (tid, "Bash", {"command": command})


class DoneTests(Home):
    """What got done: each chat's commits, files, Claude's recap of it and its review."""

    def chat_of(self, r, chat_id):
        return next(c for p in r["projects"] for c in p["chats"] if c["chatId"] == chat_id)

    def test_what_a_chat_got_done(self):
        t0 = self.t0
        tr = Transcript().prompt(t0)
        tr.reply(t0 + 1000, "a", tools=[("E", "Edit", {"file_path": "/w/app/a.py", "old_string": "a", "new_string": "b\nc"}),
                                        commit_call("C1", 'git add -A && git commit -m "Add the parser"')])
        tr.result(t0 + 2000, "E").result(t0 + 3000, "C1", text="[main 1a2b3c4] Add the parser\n 1 file changed, 2 insertions(+)")
        msg = "msg=$(cat <<'EOF'\nRead the files once\n\nThe reader kept them.\nEOF\n)\n"
        tr.reply(t0 + 4000, "b", tools=[commit_call("C2", msg + 'git commit -q -m "$msg" && git log --oneline -3'),
                                        ("T", "Bash", {"command": "python3 -m pytest -q"})])
        tr.result(t0 + 5000, "C2", text="2b3c4d5 (HEAD -> main) Read the files once\n1a2b3c4 Add the parser\n")
        tr.result(t0 + 6000, "T", text="3 passed")
        tr.reply(t0 + 7000, "c", tools=[commit_call("C3", "git commit -qam 'Tidy the notes'"),
                                        commit_call("C4", 'git commit -m "Nothing more"'),
                                        commit_call("C5", 'git commit --amend -m "Add the parser, again"'),
                                        commit_call("C6", "git commit -q --no-edit && git log --oneline -1")])
        tr.result(t0 + 8000, "C3", text="").result(t0 + 8100, "C4", text="nothing to commit, working tree clean", error=True)
        tr.result(t0 + 8200, "C5", text="[main 9f8e7d6] Add the parser, again").result(t0 + 8300, "C6", text="5e6f7a8 Merge x")
        tr.duration(t0 + 90_000, 90_000).recap(t0 + 3600_000, "You asked for a parser; it reads the files once.")
        self.write(tr)
        self.write(Transcript().prompt(t0).reply(t0 + 1000, "f", tools=[commit_call(
            "C1", 'git add -A && git commit -m "Add the parser"')]).result(t0 + 3000, "C1", text="[main 1a2b3c4] Add the parser")
            .duration(t0 + 70_000, 70_000), "chat-fork")  # (a fork's copy of the chat: its commit counts once)
        r = self.recap()
        chat = self.chat_of(r, "chat-a")
        self.assertEqual(chat["commits"], [["", "Tidy the notes"], ["2b3c4d5", "Read the files once"],
                                           ["1a2b3c4", "Add the parser"]])  # (the newest first)
        self.assertEqual((chat["commitCount"], chat["files"], chat["linesAdded"], chat["linesRemoved"]), (3, 1, 2, 1))
        self.assertEqual(chat["recap"], {"text": "You asked for a parser; it reads the files once.", "at": t0 + 3600_000})
        self.assertEqual(chat["review"], {"editedAt": t0 + 1000, "tests": {"command": "python3 -m pytest -q", "ok": True,
                                                                           "at": t0 + 6000}})
        self.assertEqual((self.chat_of(r, "chat-fork")["commitCount"], self.chat_of(r, "chat-fork")["review"]), (0, None))
        (project,) = r["projects"]
        self.assertEqual((project["commitCount"], project["files"]), (3, 1))

    def test_a_subagents_edit_after_the_chats_tests_counts(self):
        # as the Review tab has it (every entry of a subagent's own transcript is a side chain's)
        t0 = self.t0
        tr = Transcript().prompt(t0).reply(t0 + 1000, "a", tools=[("T", "Bash", {"command": "python3 -m pytest -q"})])
        self.write(tr.result(t0 + 6000, "T").duration(t0 + 90_000, 90_000))
        sub = Transcript().reply(t0 + 20_000, "s", isSidechain=True, tools=[
            ("E", "Edit", {"file_path": "/w/app/a.py", "old_string": "a", "new_string": "b"}),
            commit_call("C1", 'git commit -qm "Fix the parser"')])
        self.write(sub.result(t0 + 20_500, "E").result(t0 + 21_000, "C1", text=""), sub="agent-1")
        cache = self.scan()
        chat = self.chat_of(self.recap_of(cache), "chat-a")
        self.assertEqual((chat["review"], chat["commitCount"]), ({"editedAt": t0 + 20_000, "tests": None}, 1))
        # one read before that was so (an older cache) is read again for it, once: nothing else of it changes
        rec = next(r for r in cache["files"].values() if r["sub"])
        before = json.loads(json.dumps(rec))
        rec["data"].update(tests=week.td.new_tests())
        rec["data"].pop("ownTests")
        with mock.patch.object(week, "backfill_work", wraps=week.backfill_work) as read:
            cache = self.scan(cache)
            self.assertEqual(next(r for r in cache["files"].values() if r["sub"]), before)
            self.scan(cache)
        self.assertEqual(read.call_count, 1)

    def test_what_git_printed_says_which_commits_were_made(self):
        said = week.commit_messages("git -C ../app commit -qm 'Fix the reader'; git log --format='%h %an %s' -2")
        self.assertEqual(said, ["Fix the reader"])
        self.assertEqual(week.commits_made(said, "abc1234 Ann Fix the reader\nbcd2345 Ann Older one\n", False),
                         [["abc1234", "Fix the reader"]])
        self.assertEqual(week.commits_made(said, "bcd2345 Older one\n", False), [])  # (the log shows another: none)
        cut = week.commit_messages('git commit -qm "Show what got done in the Recap" && git log --oneline -1 | cut -c1-30')
        self.assertEqual(week.commits_made(cut, "ab12cd3 Show what got done in t\n", False),
                         [["ab12cd3", "Show what got done in the Recap"]])  # (the log's line cut: the message's whole)
        self.assertEqual(week.commits_made(said, "", True), [])  # (it failed)
        doc = "git commit -q -F - <<'EOF'\nShow the commits\n\nWhy.\nEOF\ngit log --oneline -1"
        self.assertEqual(week.commits_made(week.commit_messages(doc), "cde3456 Show the commits", False),
                         [["cde3456", "Show the commits"]])
        self.assertIsNone(week.commit_messages("git commit --amend --no-edit"))
        self.assertIsNone(week.commit_messages("git show HEAD; git log --grep commit"))
        said = week.commit_messages('git commit -qm "Name the nightly run $(date +%a)" -m "Why." && git log --oneline -1')
        self.assertEqual(said, ["Name the nightly run $(date +%a)"])
        self.assertEqual(week.commits_made(said, "def4567 Name the nightly run Mon", False),
                         [["def4567", "Name the nightly run Mon"]])

    def test_the_recap_of_a_periods_work(self):
        # Claude writes a recap when you come back to a chat: the next
        # morning's is of the day before's work, unless you prompted it again first
        t0, day, hour = self.t0, week.DAY_MS, 3600_000
        a = Transcript().prompt(t0 - day).reply(t0 - day + 1000, "a").duration(t0 - day + 60_000, 60_000)
        a.recap(t0 - 2 * hour, "You asked for the reader and the docs.")  # (this morning, before today's prompt)
        a.prompt(t0).reply(t0 + 1000, "a2").duration(t0 + 60_000, 60_000)
        b = Transcript().prompt(t0 - day + 5 * MIN).reply(t0 - day + 6 * MIN, "b").duration(t0 - day + 7 * MIN, 2 * MIN)
        b.recap(t0 - day + 30 * MIN, "You asked for the writer.").prompt(t0 - 3 * hour)
        b.reply(t0 - 3 * hour + 1000, "b2").duration(t0 - 3 * hour + 60_000, 60_000)
        b.recap(t0 - hour, "You asked for the writer and its tests.").prompt(t0 - 30 * MIN)
        b.reply(t0 - 30 * MIN + 1000, "b3").duration(t0 - 30 * MIN + 60_000, 60_000)
        self.write(a, "chat-a")
        self.write(b, "chat-b")
        yesterday = self.recap(span="day", back=1, days=40)
        self.assertEqual(self.chat_of(yesterday, "chat-a")["recap"]["text"], "You asked for the reader and the docs.")
        self.assertEqual(self.chat_of(yesterday, "chat-b")["recap"]["text"], "You asked for the writer.")
        today = self.recap(span="day", days=40)
        # (none came after b's last work: the newest of today's, of its work up to then)
        self.assertEqual(self.chat_of(today, "chat-b")["recap"]["text"], "You asked for the writer and its tests.")
        self.assertIsNone(self.chat_of(today, "chat-a")["recap"])  # (this morning's is of yesterday's work)

    def test_a_cache_from_before_gets_what_got_done_once(self):
        # A cache an older copy wrote has none of it: what the transcripts
        # still have is read again for it once; a deleted chat keeps its numbers
        t0 = self.t0
        tr = Transcript().prompt(t0).reply(t0 + 1000, "a", tools=[
            ("E", "Edit", {"file_path": "/w/app/a.py", "old_string": "a", "new_string": "b"}),
            commit_call("C1", 'git commit -qm "Add the parser"')])
        tr.result(t0 + 2000, "E").result(t0 + 3000, "C1", text="").duration(t0 + 60_000, 60_000)
        tr.recap(t0 + 3600_000, "You asked for a parser.")
        path = self.write(tr, "chat-a")
        gone = self.write(Transcript().prompt(t0).reply(t0 + 1000, "b", tools=[commit_call("C9", 'git commit -qm "Gone"')])
                          .result(t0 + 2000, "C9", text="").duration(t0 + 90_000, 90_000), "chat-b")
        cache = self.scan()
        for rec in cache["files"].values():  # (as an older copy of this file wrote it)
            for key in ("recaps", "tests", "workTo"):
                rec["data"].pop(key)
            for agg in rec["data"]["hours"].values():
                agg.pop("gc", None)
                agg["m"] = [m for m in agg["m"] if not m.startswith("g:")]
        before = json.loads(json.dumps(cache))
        numbers = self.recap_of(cache)
        gone.unlink()
        cache = self.scan(cache)
        recs = {r["chat"]: r for r in cache["files"].values()}
        self.assertTrue(recs["chat-b"]["gone"])
        self.assertEqual(recs["chat-b"]["data"], next(r for r in before["files"].values() if r["chat"] == "chat-b")["data"])
        self.assertEqual(recs["chat-a"]["data"]["recaps"], [[t0 + 3600_000, "You asked for a parser."]])
        self.assertEqual(recs["chat-a"]["data"]["tests"]["editAt"], t0 + 1000)
        old = next(r for r in before["files"].values() if r["chat"] == "chat-a")["data"]
        for key in ("turns", "prompts", "limits", "names", "folder", "startTokens"):  # (the rest as it was)
            self.assertEqual(recs["chat-a"]["data"][key], old[key])
        for h, agg in recs["chat-a"]["data"]["hours"].items():
            self.assertEqual({k: v for k, v in agg.items() if k not in ("gc", "m")},
                             {k: v for k, v in old["hours"][h].items() if k != "m"})
        r = self.recap_of(cache)
        for key in ("workedMs", "youMs", "prompts", "cost", "tokenTotal"):  # (nothing of the history lost)
            self.assertEqual(r["sum"][key], numbers["sum"][key])
        a, b = self.chat_of(r, "chat-a"), self.chat_of(r, "chat-b")
        self.assertEqual((a["commits"], a["recap"]["text"], a["review"]["editedAt"]),
                         ([["", "Add the parser"]], "You asked for a parser.", t0 + 1000))
        self.assertEqual((b["commitCount"], b["recap"], b["review"]), (0, None, None))
        # lines an older copy read on (none of it kept): read for it next time, once
        tr.reply(t0 + 2 * 3600_000, "c", tools=[commit_call("C2", 'git commit -qm "Read once"')])
        tr.result(t0 + 2 * 3600_000 + 1000, "C2", text="")
        path.write_text(tr.text())
        rec = recs["chat-a"]
        was = rec["offset"]
        week.read_transcript(path, rec, set())
        rec["data"]["workTo"] = was
        for agg in rec["data"]["hours"].values():
            agg["gc"] = [g for g in agg.get("gc", []) if g[2] != "Read once"]
            agg["m"] = [m for m in agg["m"] if m != "g:C2"]
        r = self.recap_of(self.scan(cache))
        self.assertEqual([s for _, s in self.chat_of(r, "chat-a")["commits"]], ["Read once", "Add the parser"])
        self.assertEqual(self.chat_of(self.recap_of(self.scan(cache)), "chat-a")["commitCount"], 2)

    def recap_of(self, cache):
        chats = week.chats_between(cache, self.profiles(), self.now - 14 * week.DAY_MS, self.now + week.DAY_MS, self.home)
        _, accounts = week.account_ids(self.profiles())
        return week.recap([{"host": "", "chats": chats, "accounts": accounts}], 0, "", self.now, self.home)


class PlanTests(Home):
    def test_how_the_windows_filled(self):
        profiles = self.profiles()
        gid = {m.label: td.short_id(g) for g, members in td.group_profiles(profiles) for m in members}
        t0 = self.t0
        usage = {"groups": {gid["work"]: {"five_hour": {"resetsAt": t0 + 3600_000, "points": [[t0, 10], [t0 + 60_000, 25]]},
                                          "seven_day": {"resetsAt": t0 + 7 * week.DAY_MS, "points": [[t0, 40]]},
                                          "somewhere": {"points": [[t0, 1]]}}}}
        td.write_json_atomic(self.cache_root / "usage.json", usage)
        plans = week.plan_windows(self.cache_root, profiles, t0 + 60_000)
        self.assertEqual([(p["name"], [(w["key"], w["label"], w["pct"]) for w in p["windows"]]) for p in plans],
                         [("work", [("five_hour", "5h", 25), ("seven_day", "7d", 40)])])
        self.assertEqual(plans[0]["windows"][0]["points"], [[t0, 10], [t0 + 60_000, 25]])
        self.assertEqual(self.recap(usage=plans, span="day")["plan"], plans)
        self.assertEqual(self.recap(account=gid["personal"], usage=plans, span="day")["plan"], [])
        self.assertEqual(self.recap(back=1, usage=plans, span="day")["plan"], [])
        # the limits now are today's: not the 7 days', the 30 days' or everything's
        for span in ("week", "month", "all"):
            self.assertEqual(self.recap(usage=plans, span=span)["plan"], [])

    def test_the_newest_reading_is_the_number_now(self):
        # the checks note a point only as they run: the newest reading (a
        # Refresh's fetch, Claude Code's own usage cache) comes in between
        t0 = self.t0
        resets = t0 + 3600_000
        d = self.home / ".claude-personal"
        d.joinpath(".claude.json").write_text(json.dumps({"oauthAccount": {"accountUuid": "acct-pro"}, "cachedUsageUtilization": {
            "fetchedAtMs": t0 + 120_000, "accountUuid": "acct-pro", "utilization": {
                "five_hour": {"utilization": 100, "resets_at": resets}}}}))
        profiles = self.profiles()
        gid = {m.label: td.short_id(g) for g, members in td.group_profiles(profiles) for m in members}
        td.write_json_atomic(self.cache_root / "usage.json", {"groups": {gid["personal"]: {
            "five_hour": {"resetsAt": resets, "points": [[t0, 90], [t0 + 60_000, 32]]}}}})
        (five,) = {p["name"]: p["windows"] for p in week.plan_windows(self.cache_root, profiles, t0 + 180_000)}["personal"]
        self.assertEqual((five["pct"], five["points"][-1]), (100, [t0 + 120_000, 100]))
        # one of another window by now (the one on record is over): that one's, nothing drawn yet
        td.write_json_atomic(self.cache_root / "usage.json", {"groups": {gid["personal"]: {
            "five_hour": {"resetsAt": t0 - 3600_000, "points": [[t0 - 7200_000, 50]]}}}})
        (five,) = {p["name"]: p["windows"] for p in week.plan_windows(self.cache_root, profiles, t0 + 180_000)}["personal"]
        self.assertEqual((five["pct"], five["resetsAt"], five["points"]), (100, resets, []))

    def test_a_window_past_its_reset_is_at_0(self):
        # as on the Chats tab: no reply since the 5-hour window reset at 11:00
        # (after a limit stop), and its 97% and "resets 11:00" were shown at 18:00
        profiles = self.profiles()
        gid = {m.label: td.short_id(g) for g, members in td.group_profiles(profiles) for m in members}
        t0 = self.t0
        usage = {"groups": {gid["work"]: {"five_hour": {"resetsAt": t0 + 3600_000, "points": [[t0, 10], [t0 + 60_000, 97]]},
                                          "seven_day": {"resetsAt": t0 + 7 * week.DAY_MS, "points": [[t0, 40]]}}}}
        td.write_json_atomic(self.cache_root / "usage.json", usage)
        five, seven = week.plan_windows(self.cache_root, profiles, self.now)[0]["windows"]
        self.assertEqual((five["pct"], five["resetsAt"], five["reset"], five["points"]), (0, None, True, []))
        self.assertEqual((seven["pct"], seven["resetsAt"], seven["reset"]), (40, t0 + 7 * week.DAY_MS, False))

    def test_a_window_not_started_is_shown_too(self):
        # personal at 96% of its week and no reply in the last 5 hours: Claude
        # says its 5-hour window is at 0% with no reset time, which the usage
        # history doesn't keep, and the Recap showed only "personal · 7d"
        t0 = self.t0
        d = self.home / ".claude-personal"
        d.joinpath(".claude.json").write_text(json.dumps({"oauthAccount": {"accountUuid": "acct-pro"}, "cachedUsageUtilization": {
            "fetchedAtMs": t0, "accountUuid": "acct-pro", "utilization": {
                "five_hour": {"utilization": 0, "resets_at": None},
                "seven_day": {"utilization": 96, "resets_at": "2026-10-24T22:00:00+00:00"}}}}))
        profiles = self.profiles()
        gid = {m.label: td.short_id(g) for g, members in td.group_profiles(profiles) for m in members}
        resets = td.to_ms("2026-10-24T22:00:00+00:00")
        td.write_json_atomic(self.cache_root / "usage.json",
                             {"groups": {gid["personal"]: {"seven_day": {"resetsAt": resets, "points": [[t0 - 60_000, 95], [t0, 96]]}}}})
        plans = {p["name"]: p["windows"] for p in week.plan_windows(self.cache_root, profiles, t0 + 60_000)}
        self.assertEqual([(w["key"], w["pct"], w["resetsAt"], w["reset"], len(w["points"])) for w in plans["personal"]],
                         [("five_hour", 0, None, False, 0), ("seven_day", 96, resets, False, 2)])


def at(day, hour, minute=0):
    """A moment of October 2026, on this computer's clock (ms)."""
    return int(datetime(2026, 10, day, hour, minute).timestamp() * 1000)


class YourPlanTests(Home):
    """The Recap's Your plan: what the days shown meant for each account's
    plan, from the readings of its windows Talpy Den keeps, and the shares
    of its week (now: Sat 24 Oct 18:00; the week shown: 18 to 24 Oct)."""

    def setUp(self):
        super().setUp()
        profiles = self.profiles()
        self.gid = {m.label: td.short_id(g) for g, members in td.group_profiles(profiles) for m in members}
        work = self.gid["work"]
        five = lambda resets, *points: {"group": work, "key": "five_hour", "plan": "Team", "resetsAt": resets,
                                        "points": [list(p) for p in points]}
        # work's weeks: one up to Tue 20 10:00 (its readings begin on the 13th:
        # 40% by the 17th, then 10 a day), the next one since, with a stale
        # reading on the 22nd (12%, back to 25% half an hour later) and a
        # reading a point lower from another source: 10 + 15 + 5 used then,
        # and 10 more today (usage.json, the window going on)
        td.write_json_atomic(self.cache_root / td.USAGE_PAST_FILE, {"version": 1, "windows": [
            {"group": work, "key": "seven_day", "plan": "Team", "resetsAt": at(20, 10),
             "points": [[at(13, 10, 1), 0], [at(17, 12), 40], [at(18, 12), 50], [at(19, 12), 60]]},
            five(at(22, 15), (at(22, 10, 5), 5), (at(22, 12), 100)),   # (ran full)
            five(at(23, 17), (at(23, 12, 5), 10), (at(23, 13), 97)),   # (stopped at 97%: a chat's limit says it ran full)
            five(at(24, 15), (at(24, 10, 30), 20), (at(24, 11), 60)),
            five(at(10, 15), (at(10, 12), 100)),   # (before these days)
        ]})
        td.write_json_atomic(self.cache_root / "usage.json", {"groups": {work: {"seven_day": {"resetsAt": at(27, 10), "points": [
            [at(20, 11), 0], [at(21, 12), 10], [at(22, 12), 25], [at(22, 12, 30), 12], [at(22, 13), 25], [at(22, 14), 24],
            [at(23, 12), 30], [at(24, 12), 40]]}}}})
        # Thu 23 at 13:10 the 5-hour window ran out (it resets at 17:00): it
        # stopped chat-a, which waited for the reset, and chat-b, which went
        # on an hour later (you switched accounts); chat-a cost three times chat-b
        self.write(Transcript("/w/app").prompt(at(23, 12, 50)).reply(at(23, 13), "a1", output=300_000, read=0, inp=0)
                   .limit(at(23, 13, 10), resets=at(23, 17)), "chat-a")
        self.write(Transcript("/w/lib").prompt(at(23, 12, 55)).limit(at(23, 13, 20), resets=at(23, 17))
                   .prompt(at(23, 14, 20)).reply(at(23, 14, 21), "b1", output=100_000, read=0, inp=0), "chat-b")
        # personal: a chat, and no readings of its plan kept
        self.write(Transcript("/w/notes").prompt(at(24, 9)).reply(at(24, 9, 1), "c1", output=50_000), "chat-c", "personal")

    def readings(self):
        return week.limit_readings(self.cache_root, self.profiles(), self.now, {}, snapshots=False)[0]

    def test_what_these_days_meant_for_your_plan(self):
        r = self.recap(readings=self.readings())
        work, personal = (next(u for u in r["planUse"] if u["name"] == n) for n in ("work", "personal"))
        self.assertEqual((work["readings"], work["covered"], work["since"]), (True, True, at(13, 10, 1)))
        self.assertEqual(work["weeks"], {"seven_day": 60.0})   # (20 of the first week, 40 of the next)
        self.assertEqual((work["fiveFull"], work["fiveUsed"]), (2, 3))
        # one time the plan ran out, two chats stopped, held from 13:10 to the reset at 17:00
        self.assertEqual((work["ranOut"], work["stopped"], work["heldMs"]), (1, 2, 230 * MIN))
        self.assertEqual((personal["readings"], personal["weeks"], personal["ranOut"]), (False, {}, 0))
        # a day's share of the week: what its readings rose then
        self.assertEqual([[s["pct"] for s in d["weekShare"]] for d in r["days"]],
                         [[10.0], [10.0], [], [10.0], [15.0], [5.0], [10.0]])
        # a project's and a chat's: its part of the account's amount, times the week these days used
        projects = {p["name"]: p for p in r["projects"]}
        self.assertEqual(projects["app"]["weekShare"], [{"account": self.gid["work"], "pct": 45.0}])
        self.assertEqual(projects["lib"]["chats"][0]["weekShare"], [{"account": self.gid["work"], "pct": 15.0}])
        self.assertEqual((projects["notes"]["weekShare"], projects["notes"]["accounts"]), ([], [self.gid["personal"]]))
        # one account picked: its line only
        self.assertEqual([u["name"] for u in self.recap(account=self.gid["personal"], readings=self.readings())["planUse"]],
                         ["personal"])

    def test_each_week_on_its_own(self):
        # 40 days: two weekly windows, each said on its own (60% and 40% so
        # far), never added up as one; a week's fill is its own readings'
        r = self.recap(readings=self.readings(), span="month", days=40)
        work = next(u for u in r["planUse"] if u["name"] == "work")
        self.assertEqual([(w["from"], w["until"], w["pct"], w["full"], w["now"]) for w in work["weekly"]],
                         [(at(13, 10), at(20, 10), 60.0, 60.0, False),
                          (at(27, 10) - week.WEEK_MS, at(27, 10), 40.0, 40.0, True)])   # (a week, across the clock change)
        # the 7 days shown: what each window's readings rose in them (20 of the first)
        work = next(u for u in self.recap(readings=self.readings())["planUse"] if u["name"] == "work")
        self.assertEqual([w["pct"] for w in work["weekly"]], [20.0, 40.0])
        # bigger limits in the middle of a week (40% read as 10%, and it held):
        # the use before is said in the new limits, so the week adds up to its 30%
        keys = {"seven_day": {1: {"resetsAt": at(27, 10), "points": {at(20, 11): 0, at(21, 12): 40, at(22, 12): 10,
                                                                     at(22, 13): 10, at(23, 12): 30}}}}
        (w,) = week.weekly_windows(keys, at(20, 10), at(27, 10), self.now)
        self.assertEqual((w["pct"], w["full"]), (30.0, 30.0))
        self.assertEqual(week.week_fill(keys["seven_day"][1], at(22, 0)), (40.0, None))

    def test_days_the_readings_dont_cover_have_no_shares(self):
        # the 30 days began before the first reading kept (the 13th): what
        # the readings say is from then, and no project has a share of a week
        r = self.recap(readings=self.readings(), span="month", days=40)
        work = next(u for u in r["planUse"] if u["name"] == "work")
        self.assertEqual((work["covered"], work["weeks"]), (False, {"seven_day": 100.0}))
        self.assertTrue(all(p["weekShare"] == [] for p in r["projects"]))
        # with none kept at all (the history off, an SSH host's account): no readings, the rest still said
        r = self.recap()
        work = next(u for u in r["planUse"] if u["name"] == "work")
        self.assertEqual((work["readings"], work["ranOut"], work["heldMs"]), (False, 1, 230 * MIN))
        self.assertTrue(all(d["weekShare"] == [] for d in r["days"]))


class LimitHistoryTests(Home):
    """The Recap's How your limits changed: a window's size is its usage (API
    prices) by a reading over the share of it the reading says was used. An
    Opus 5.5 reply of 100k output tokens costs $2."""

    def account(self, profile, **oauth):
        d = self.home / (".claude-" + profile)
        account = {"accountUuid": "acct-" + profile}
        account.update(oauth)
        (d / ".claude.json").write_text(json.dumps({"oauthAccount": account}))

    def gid(self, label):
        return {m.label: td.short_id(g) for g, members in td.group_profiles(self.profiles()) for m in members}[label]

    def window(self, t, start, n, usd=2.0, model="claude-opus-5-5", every=10 * MIN):
        price = {"claude-opus-5-5": 20, "claude-sonnet-5-5": 10}[model]
        for i in range(n):
            t.reply(start + i * every, "%s-%d-%d" % (model[-10:], start, i), output=int(usd / price * 1e6), read=0, inp=0,
                    model=model)
        return start + (n - 1) * every

    def past(self, *windows):
        td.write_json_atomic(self.cache_root / td.USAGE_PAST_FILE, {"version": 1, "windows": list(windows)})

    def history(self, account=""):
        return week.limit_history(self.cache_root, self.profiles(), self.now, account, self.home)

    def of(self, result, label):
        return next(a for a in result["accounts"] if a["name"] == label)

    def two_weeks(self, plans=("Team", "Team")):
        """Three 5-hour windows a week: $40 each the week before, $32 this week,
        and this week's weekly window: 20% at $48 ($240)."""
        self.account("work", organizationType="claude_team", seatTier="team_standard")
        reset = self.now + 2 * week.DAY_MS
        t, past = Transcript(), []
        for k in range(3):
            s = reset - (13 - k) * week.DAY_MS
            self.window(t, s, 10)  # $20 by s + 90 min
            past.append({"group": self.gid("work"), "key": "five_hour", "plan": plans[0], "resetsAt": s + 5 * 3600_000,
                         "points": [[s, 0], [s + 95 * MIN, 50]]})
        for k in range(3):
            s = reset - (6 - k) * week.DAY_MS
            self.window(t, s, 8)  # $16 by s + 70 min
            past.append({"group": self.gid("work"), "key": "five_hour", "plan": plans[1], "resetsAt": s + 5 * 3600_000,
                         "points": [[s, 0], [s + 75 * MIN, 50]]})
        self.write(t)
        self.past(*past)
        weekly_at = reset - 4 * week.DAY_MS + 2 * 3600_000  # (after the three windows: $48)
        td.write_json_atomic(self.cache_root / "usage.json", {"version": 1, "groups": {self.gid("work"): {
            "seven_day": {"resetsAt": reset, "points": [[reset - week.WEEK_MS + 3600_000, 0], [weekly_at, 20]]}}}})
        return reset

    def test_sizes_week_by_week_and_what_changed(self):
        self.two_weeks()
        work = self.of(self.history(), "work")
        self.assertEqual(work["plan"], "Team · standard seat")
        self.assertEqual([w["full"] for w in work["windows"]], [40, 40, 40, 32, 32, 32])
        before, now = work["periods"]
        self.assertEqual(before["fiveHour"], {"cost": 40, "n": 3, "lo": 40, "hi": 40})
        self.assertEqual(before["weeks"], {})
        self.assertEqual(now["fiveHour"]["cost"], 32)
        self.assertEqual(now["weeks"]["seven_day"], {"cost": 240, "pct": 20})
        self.assertEqual(now["share"]["pct"], round(32 / 240 * 100, 1))
        self.assertEqual(now["fill"]["wallMs"], 75 * MIN * 2)  # (its first reply to its reading at 50%)
        self.assertEqual(now["tokens"]["output"], 1_600_000)
        # what filled a window by API price, each kind at its own price (the bar)
        self.assertEqual(now["costs"], {"fresh": 0, "output": 32, "cacheRead": 0})
        # what a window holds now: the upper end of every window in these
        # limits (the week before's $40: this week's $32 is no change of a
        # third or more), its bar and tokens in the same measure
        self.assertEqual(work["now"]["fiveHour"], {"cost": 40, "n": 6, "lo": 40, "hi": 40})
        self.assertEqual(work["now"]["costs"], {"fresh": 0, "output": 40, "cacheRead": 0})
        self.assertEqual(work["now"]["tokens"]["output"], 2_000_000)
        # (a million cache reads cost ten times what a thousand output tokens do on Opus 5.5)
        self.assertEqual([round(v, 4) for v in week.part_costs("claude-opus-5-5", [10, 1000, 1_000_000, 0, 0, 0, 1])],
                         [0.0, 0.02, 0.2])
        self.assertEqual(work["changes"]["fiveHour"], {"kind": "change", "pct": -20, "against": before["from"]})
        self.assertEqual(work["changes"]["seven_day"]["kind"], "new")  # (the account had no weekly limit the week before)
        self.assertEqual(work["equivalents"]["model"], "Opus 5.5")
        self.assertEqual(work["equivalents"]["fiveHour"]["output"], 2_000_000)
        self.assertEqual(work["equivalents"]["week"]["cacheRead"], int(240 / 0.2 * 1e6))
        self.assertEqual(self.history(self.gid("personal"))["accounts"], [])

    def test_a_plan_change_isnt_a_percentage(self):
        self.two_weeks(plans=("Pro", "Max 5×"))
        self.account("work", organizationType="claude_max", organizationRateLimitTier="default_claude_max_5x")
        # (no reading saw it: between two windows; by how much: their sizes)
        change = self.of(self.history(), "work")["changes"]["fiveHour"]
        self.assertEqual((change["kind"], change["from"], change["to"], change["factor"]), ("limits", "Pro", "Max 5×", 0.8))

    def test_limits_that_changed_in_a_window(self):
        # a bigger plan while at the 5-hour limit: 100% became 20%, the week's
        # 35% 7%, with nothing used between: about 5 times the limits since
        self.two_weeks(plans=("Pro", "Pro"))
        gid = self.gid("work")
        s = self.now - 3 * 3600_000
        t = Transcript()
        self.window(t, s, 10, usd=4.0)  # $40 by s + 90 min
        self.write(t, chat="today")
        reset = self.now + 2 * week.DAY_MS
        weekly = json.loads((self.cache_root / "usage.json").read_text())["groups"][gid]["seven_day"]
        weekly["points"] += [[s + 100 * MIN, 35], [s + 160 * MIN, 7], [s + 170 * MIN, 7]]
        td.write_json_atomic(self.cache_root / "usage.json", {"version": 1, "groups": {gid: {
            "seven_day": weekly,
            "five_hour": {"resetsAt": s + 5 * 3600_000, "points": [[s, 0], [s + 95 * MIN, 100], [s + 160 * MIN, 20],
                                                                    [s + 170 * MIN, 20]]}}}})
        self.account("work", organizationType="claude_max", organizationRateLimitTier="default_claude_max_5x")
        work = self.of(self.history(), "work")
        (event,) = work["events"]
        self.assertEqual((event["at"], event["factors"]), (s + 160 * MIN, {"five_hour": 5, "seven_day": 5}))
        self.assertEqual((event["from"], event["to"]), ("Pro", "Max 5×"))
        change = work["changes"]["fiveHour"]
        self.assertEqual((change["kind"], change["factor"], change["at"]), ("limits", 5, s + 160 * MIN))
        # (no window measured in the new limits yet: what one held before, times 5)
        before = work["periods"][-1]
        self.assertEqual(before["era"], 0)
        self.assertEqual((work["now"]["fiveHour"]["cost"], work["now"]["fiveHour"]["scaled"]), (40 * 5, 5))
        self.assertEqual([e["fiveHour"] and e["fiveHour"]["cost"] for e in work["eras"]], [40, None])  # (the chart's scales)
        self.assertEqual(work["now"]["weeks"]["seven_day"]["cost"], round(before["weeks"]["seven_day"]["cost"] * 5, 2))

    def test_too_few_windows_to_compare(self):
        self.two_weeks()
        data = json.loads((self.cache_root / td.USAGE_PAST_FILE).read_text())
        self.past(*data["windows"][:-1])  # (two this week)
        self.assertEqual(self.of(self.history(), "work")["changes"]["fiveHour"]["kind"], "few")

    def test_a_weekly_limit_that_began_in_its_window(self):
        # a weekly limit that began in the middle of its window: counted from
        # its first reading at 0%, not from its start a week before
        reset = self.two_weeks()
        began = reset - 5 * week.DAY_MS - 3600_000  # (after this week's first window: $32 since)
        td.write_json_atomic(self.cache_root / "usage.json", {"version": 1, "groups": {self.gid("work"): {
            "seven_day": {"resetsAt": reset, "points": [[began, 0], [reset - 4 * week.DAY_MS + 2 * 3600_000, 20]]}}}})
        work = self.of(self.history(), "work")
        weeks = work["periods"][1]["weeks"]
        self.assertEqual(weeks["seven_day"]["cost"], 160)  # ($32 of two windows since it began)
        self.assertTrue(weeks["seven_day"]["partial"])
        self.assertEqual(weeks["seven_day"]["countedFrom"], began)
        # how full the week got says so (its 20% is of the days since); its
        # 5-hour windows stay all of the week's, the one before it began too
        (w,) = work["weeks"]
        self.assertEqual((w["pct"], w["countedFrom"], w["fiveUsed"]), (20.0, began, 3))
        # a week begun with days off: its readings begin later at 0% too, but
        # nothing was used before them (the first 5-hour window is going on)
        td.write_json_atomic(self.cache_root / "usage.json", {"version": 1, "groups": {self.gid("work"): {
            "seven_day": {"resetsAt": reset, "points": [[reset - 6 * week.DAY_MS + 30 * MIN, 0],
                                                         [reset - 4 * week.DAY_MS + 2 * 3600_000, 20]]}}}})
        (w,) = self.of(self.history(), "work")["weeks"]
        self.assertEqual(w["pct"], 20.0)
        self.assertNotIn("countedFrom", w)

    def today(self, five, week_points, seat="team_standard"):
        """$20 used today (10 replies, s to s + 90 min), and the readings of
        the 5-hour window and the week (minutes after s, percent)."""
        self.account("work", organizationType="claude_team", seatTier=seat)
        s = self.now - 3 * 3600_000
        t = Transcript()
        self.window(t, s, 10)
        self.write(t, chat="today")
        reset = self.now + 2 * week.DAY_MS
        td.write_json_atomic(self.cache_root / "usage.json", {"version": 1, "groups": {self.gid("work"): {
            "five_hour": {"resetsAt": s + 5 * 3600_000, "points": [[s + m * MIN, p] for m, p in five]},
            "seven_day": {"resetsAt": reset, "points": [[reset - week.WEEK_MS + 3600_000, 0]] +
                          [[s + m * MIN, p] for m, p in week_points]}}}})
        return s, self.of(self.history(), "work")

    def test_a_smaller_plan_in_a_window(self):
        # a downgrade: both windows' readings went up 5 times with nothing used
        # between (premium's 10% of the 5-hour window is standard's 50%)
        s, work = self.today([(0, 0), (95, 10), (120, 50), (130, 50)], [(95, 2), (120, 10), (130, 10)])
        (event,) = work["events"]
        self.assertEqual((event["at"], event["factors"]), (s + 120 * MIN, {"five_hour": 0.2, "seven_day": 0.2}))
        self.assertEqual(event["to"], "Team · standard seat")
        change = work["changes"]["fiveHour"]
        self.assertEqual((change["kind"], change["factor"]), ("limits", 0.2))
        self.assertEqual(work["now"]["fiveHour"]["cost"], 40)  # (measured after it: $20 at 50%)
        self.assertNotIn("scaled", work["now"]["fiveHour"])

    def test_a_smaller_plan_with_the_5_hour_window_full(self):
        # the 5-hour window at 100% after it (more than full: no size); the week held up
        s, work = self.today([(0, 0), (95, 40), (120, 100), (130, 100)], [(95, 4), (120, 10), (130, 10)])
        (event,) = work["events"]
        self.assertEqual(event["factors"], {"five_hour": 0.4, "seven_day": 0.4})
        self.assertIsNone(work["now"]["fiveHour"])  # (40% isn't enough to tell the size before, 100% after)

    def test_what_isnt_a_change_of_the_limits(self):
        # the 5-hour window alone went up with nothing used here: use on claude.ai
        self.assertEqual(self.today([(0, 0), (95, 10), (120, 25), (130, 26)], [(95, 2), (120, 4), (130, 4)])[1]["events"], [])
        # the week went up by what this computer used meanwhile
        self.assertEqual(self.today([(0, 0)], [(5, 1), (95, 10), (100, 10)])[1]["events"], [])
        # one low reading at the end (a status line written with old numbers)
        self.assertEqual(self.today([(0, 0), (95, 60), (100, 30)], [(95, 12)])[1]["events"], [])

    def test_stale_readings_make_no_change(self):
        # a chat's status line written again with the numbers it had a while
        # before: both windows low at once, then back where they were, twice
        five = [(0, 0), (40, 40), (60, 60), (65, 15), (70, 62), (80, 20), (90, 70), (95, 70)]
        weekly = [(40, 8), (60, 12), (65, 3), (70, 12), (80, 4), (90, 14), (95, 14)]
        self.assertEqual(self.today(five, weekly)[1]["events"], [])
        # a real change, with a stale reading of the numbers from before it right after
        s, work = self.today([(0, 0), (95, 100), (160, 20), (165, 100), (170, 22)], [(95, 35), (160, 7), (165, 35), (170, 7)])
        (event,) = work["events"]
        self.assertEqual((event["at"], event["factors"]), (s + 160 * MIN, {"five_hour": 5, "seven_day": 5}))

    def test_an_estimate_from_windows_far_apart_says_so(self):
        # this week's third 5-hour window read 50% after $8 where the others
        # did after $16: $32, $32 and $16 hold no one size to compare
        self.two_weeks()
        data = json.loads((self.cache_root / td.USAGE_PAST_FILE).read_text())
        points = data["windows"][-1]["points"]
        points[-1][0] = points[0][0] + 35 * MIN  # (4 replies of $2 by then)
        self.past(*data["windows"])
        usage = json.loads((self.cache_root / "usage.json").read_text())
        weekly = usage["groups"][self.gid("work")]["seven_day"]
        weekly["points"].append([weekly["points"][-1][0] + 3600_000, 40])  # (the week's readings: $240 and $120)
        td.write_json_atomic(self.cache_root / "usage.json", usage)
        work = self.of(self.history(), "work")
        self.assertEqual(work["periods"][1]["fiveHour"], {"cost": 32, "n": 3, "lo": 16, "hi": 32, "rough": True})
        self.assertEqual(work["changes"]["fiveHour"]["kind"], "rough")  # (no ▼ 20% from it)
        self.assertEqual(work["periods"][0]["fiveHour"].get("rough"), None)
        # (what a window holds now rests on the upper end of all six: the $40s)
        self.assertEqual(work["now"]["fiveHour"], {"cost": 40, "n": 6, "lo": 40, "hi": 40})
        self.assertEqual(work["now"]["weeks"]["seven_day"], {"cost": 180, "n": 1, "rough": True, "lo": 120, "hi": 240,
                                                             "how": "readings"})
        self.assertEqual((work["now"]["share"]["how"], work["now"]["share"]["rough"]), ("sizes", True))
        # the upper end of many: rough when even its top third lies far apart
        self.assertEqual(week.upper_size([100, 90, 50, 40, 30, 20]),
                         {"cost": 90, "n": 6, "lo": 50, "hi": 90, "rough": True})
        self.assertEqual(week.upper_size([60, 30]), {"cost": 45, "n": 2, "lo": 30, "hi": 60, "rough": True})  # (too few)

    def test_the_size_is_the_upper_end_of_its_windows(self):
        # Two weeks of 5-hour windows on a plan whose window truly holds $200
        # (the week $1,000: a full window moves it 20%). Six windows read
        # about 55% after $110 used here (the plan weighs your mix a little
        # differently: a few % either way); seven read 65% to 95% after $100,
        # the plan also counting use this computer didn't see (claude.ai,
        # another computer); one read 50% after $200 here (a wild one). The middle of what they say is far too low; the
        # upper end isn't, and one wild window doesn't move it.
        self.account("work", organizationType="claude_team", seatTier="team_standard")
        gid = self.gid("work")
        r2 = self.now + 2 * week.DAY_MS
        r1 = r2 - week.WEEK_MS
        clean, unseen = iter([53, 57, 55, 52, 58, 54]), iter([70, 80, 90, 65, 75, 95, 85])
        plan = ["c", "u", "c", "u", "c", "u", "wild", "c", "u", "c", "u", "c", "u", "u"]
        starts = [r1 - week.WEEK_MS + 6 * 3600_000 + i * 20 * 3600_000 for i in range(7)] + \
                 [r1 + 6 * 3600_000 + i * 15 * 3600_000 for i in range(7)]
        t, past, weekly = Transcript(), [], {r1: [[r1 - week.WEEK_MS + 3600_000, 0]], r2: [[r1 + 3600_000, 0]]}
        used = {r1: 0.0, r2: 0.0}
        for kind, s in zip(plan, starts):
            n, pct = (20, 50) if kind == "wild" else (11, next(clean)) if kind == "c" else (10, next(unseen))
            read_at = self.window(t, s, n, usd=10.0) + 5 * MIN  # ($10 a reply)
            past.append({"group": gid, "key": "five_hour", "plan": "Team", "resetsAt": s + 5 * 3600_000,
                         "points": [[s, 0], [read_at, pct]]})
            reset = r1 if s < r1 else r2  # (the week's reading moves 20% of the 5-hour window's)
            weekly[reset] += [[s - MIN, used[reset]], [read_at, used[reset] + 0.2 * pct]]
            used[reset] += 0.2 * pct
        # a weekly limit stopped a chat late in the second week (it resets with the week)
        stop = r1 + 4 * week.DAY_MS + 12 * 3600_000
        t.prompt(stop - MIN).limit(stop, resets=r2)
        self.write(t)
        past.append({"group": gid, "key": "seven_day", "plan": "Team", "resetsAt": r1, "points": weekly[r1]})
        self.past(*past)
        td.write_json_atomic(self.cache_root / "usage.json", {"version": 1, "groups": {gid: {
            "seven_day": {"resetsAt": r2, "points": weekly[r2]}}}})
        work = self.of(self.history(), "work")
        sizes = [w["full"] for w in work["windows"]]
        self.assertEqual(len(sizes), 14)
        self.assertLess(statistics.median(sizes), 0.9 * 200)   # (the middle: too low)
        five = work["now"]["fiveHour"]
        self.assertAlmostEqual(five["cost"] / 200, 1, delta=0.05)
        self.assertNotIn("rough", five)   # (steady: said as one number)
        self.assertEqual(five["n"], 14)
        # the share of the week from the readings themselves, and the week from it
        share = work["now"]["share"]
        self.assertEqual((share["how"], share["pct"], share["n"]), ("readings", 20.0, 14))
        seven = work["now"]["weeks"]["seven_day"]
        self.assertEqual(seven["how"], "share")
        self.assertAlmostEqual(seven["cost"], five["cost"] / 0.2, delta=0.01)
        self.assertAlmostEqual(seven["cost"] / 1000, 1, delta=0.05)
        # what fills a window, in tokens and by API price: of the same estimate
        self.assertAlmostEqual(work["now"]["tokens"]["output"] / (five["cost"] / 20 * 1e6), 1, delta=0.001)
        self.assertAlmostEqual(sum(work["now"]["costs"].values()), five["cost"], delta=0.01)
        self.assertEqual(work["equivalents"]["week"]["output"], int(seven["cost"] / 20 * 1e6))
        # how full each week got: the second ran out (a weekly limit's stop), and their 5-hour windows
        self.assertEqual([(w["from"], w["until"], w["pct"], w["ranOutAt"], w["fiveFull"], w["fiveUsed"], w["now"])
                          for w in work["weeks"]],
                         [(r1 - week.WEEK_MS, r1, round(0.2 * 455, 1), None, 0, 7, False), (r1, r2, 100.0, stop, 0, 7, True)])
        self.assertEqual(work["since"], r1 - week.WEEK_MS + 3600_000)
        self.assertEqual([e["fiveHour"] for e in work["eras"]], [five])

    def test_a_max_plans_model_weeks_count_their_own_model(self):
        self.account("personal", organizationType="claude_max", organizationRateLimitTier="default_claude_max_20x")
        reset = self.now + 2 * week.DAY_MS
        s = reset - 3 * week.DAY_MS
        t = Transcript()
        self.window(t, s, 5)  # Opus: $10
        self.window(t, s + 1, 5, usd=1.0, model="claude-sonnet-5-5")  # Sonnet: $5
        self.write(t, profile="personal")
        at = s + 2 * 3600_000
        start = reset - week.WEEK_MS
        td.write_json_atomic(self.cache_root / "usage.json", {"version": 1, "groups": {self.gid("personal"): {
            "seven_day": {"resetsAt": reset, "points": [[start, 0], [at, 30]]},
            "seven_day_opus": {"resetsAt": reset, "points": [[start, 0], [at, 20]]},
            "seven_day_sonnet": {"resetsAt": reset, "points": [[start, 0], [at, 25]]}}}})
        personal = self.of(self.history(), "personal")
        self.assertEqual(personal["plan"], "Max 20×")
        self.assertEqual({k: v["cost"] for k, v in personal["now"]["weeks"].items()},
                         {"seven_day": 50, "seven_day_opus": 50, "seven_day_sonnet": 20})

    def test_a_shared_chat_counts_where_it_was_run(self):
        s = self.now - 6 * 3600_000
        t = Transcript()
        self.window(t, s, 10)
        path = self.write(t, chat="shared")
        other = self.home / ".claude-personal/projects/-w/shared.jsonl"
        os.link(str(path), str(other))  # (one file in both profiles: sharing.py)
        td.write_json_atomic(self.cache_root / "usage.json", {"version": 1, "groups": {self.gid("personal"): {
            "five_hour": {"resetsAt": s + 5 * 3600_000, "points": [[s, 0], [s + 95 * MIN, 50]]}}}})
        self.assertEqual(self.of(self.history(), "personal")["windows"], [])  # (no sign of who ran it: left out)
        (self.home / ".claude-personal/history.jsonl").write_text(
            line({"display": "go on", "timestamp": s - MIN, "project": "/w", "sessionId": "shared"}))
        self.assertEqual([w["full"] for w in self.of(self.history(), "personal")["windows"]], [40])

    def test_a_snapshots_ended_window_is_kept(self):
        s = self.now - 6 * 3600_000
        t = Transcript().prompt(s - 1000)
        last = self.window(t, s, 10)
        self.write(t.duration(last + 1000, 60_000), chat="sess")
        snap = self.cache_root / "statusline/.claude-work/sess.json"
        td.write_json_atomic(snap, {"session_id": "sess", "rate_limits": {
            "five_hour": {"used_percentage": 50, "resets_at": (s + 5 * 3600_000) // 1000}}})
        os.utime(str(snap), ((last + 5 * MIN) / 1000, (last + 5 * MIN) / 1000))
        (work,) = [a for a in self.history()["accounts"] if a["name"] == "work"]
        self.assertEqual(work["windows"][0]["at"], last + 5 * MIN)  # (when it was written)
        self.assertEqual(work["windows"][0]["full"], 40)
        kept = json.loads((self.cache_root / td.USAGE_PAST_FILE).read_text())["windows"]
        self.assertEqual([(w["key"], w["group"]) for w in kept], [("five_hour", self.gid("work"))])
        # (kept also while a status check holds the lock a moment)
        (self.cache_root / td.USAGE_PAST_FILE).unlink()
        import fcntl
        import threading
        fd = os.open(str(td.state_dir(self.cache_root) / "tokens.lock"), os.O_CREAT | os.O_RDWR, 0o600)
        fcntl.flock(fd, fcntl.LOCK_EX)
        threading.Timer(0.3, lambda: os.close(fd)).start()
        self.history()
        self.assertTrue((self.cache_root / td.USAGE_PAST_FILE).exists())
        (self.cache_root / td.USAGE_PAST_FILE).unlink()
        td.write_json_atomic(td.history_file(self.cache_root), {"keep": False})
        self.history()
        self.assertFalse((self.cache_root / td.USAGE_PAST_FILE).exists())  # (the history off: none kept)

    def test_main_answers_limits(self):
        import io
        import shutil
        from contextlib import redirect_stdout
        self.two_weeks()
        cache = Path(self.tmp.name) / "xdg"
        shutil.copytree(str(self.cache_root), str(cache / "talpy-den"))
        saved = dict(os.environ)
        self.addCleanup(lambda: (os.environ.clear(), os.environ.update(saved)))
        os.environ["HOME"], os.environ["XDG_CACHE_HOME"] = str(self.home), str(cache)
        real_time = week.time.time
        week.time.time = lambda: self.now / 1000
        self.addCleanup(setattr, week.time, "time", real_time)
        out = io.StringIO()
        with redirect_stdout(out):
            week.main(["--limits", "--account", self.gid("work")])
        result = json.loads(out.getvalue())
        self.assertTrue(result["ok"], result)
        self.assertEqual(result["currency"]["code"], "USD")
        self.assertEqual([a["name"] for a in result["accounts"]], ["work"])


class Projects(Home):
    """Two of your projects, ~/repos/app (where the chats start) and ~/repos/lib."""

    def setUp(self):
        super().setUp()
        self.app, self.lib = self.home / "repos/app", self.home / "repos/lib"
        for d in (self.app / ".git", self.lib / ".git", self.lib / "src"):
            d.mkdir(parents=True)
        self.settings = self.app / ".claude/settings.local.json"

    def asked(self):
        t0, tr = self.t0, Transcript(str(self.app))
        tr.prompt(t0)
        for i, (tool, inp, kw) in enumerate((
                ("Read", {"file_path": str(self.lib / "src/x.py")}, {"reason": "workingDir"}),
                ("Read", {"file_path": str(self.lib / "README.md")}, {}),
                ("Edit", {"file_path": str(self.app / "m.py"), "old_string": "a", "new_string": "b"}, {}),
                ("Bash", {"command": "git status --short"}, {}),
                ("Bash", {"command": "rm -rf build"}, {"source": "user_reject", "decision": "reject"}),
                ("Bash", {"command": "cat x | sh"}, {}),
                ("Bash", {"command": "grep -r x ."}, {"reason": "safetyCheck"}),
                ("WebFetch", {"url": "https://docs.example.org/a"}, {}),
                ("Read", {"file_path": str(self.home / ".ssh/config")}, {}),
                ("Read", {"file_path": "/etc/hosts"}, {}),
                ("Bash", {"command": "make"}, {"source": "config"}))):  # (let through by your settings)
            s = t0 + (i + 1) * 100_000
            tr.reply(s, "r%d" % i, tools=[("T%d" % i, tool, inp)])
            tr.result(s + 60_000, "T%d" % i, **dict({"source": "user_temporary"}, **kw))
        tr.duration(t0 + 1200_000, 600_000)
        self.write(tr)


class PromptTests(Projects):
    """The permission prompts you answered, and rules that let them through."""

    def test_rules_for_the_prompts_you_answered(self):
        self.asked()
        p = self.recap()["prompts"]
        self.assertEqual((p["answered"], p["refused"], p["waitMs"]), (10, 1, 600_000))
        self.assertEqual(p["byTool"][:3], [["Bash", 4], ["Read", 4], ["Edit", 1]])
        rules = [(r["kind"], r["value"], r["count"], r["state"]) for r in p["rules"]]
        self.assertEqual(rules, [("dir", str(self.lib), 2, "new"), ("edits", str(self.app), 1, "new"),
                                 ("allow", "Bash(git status *)", 1, "new"),
                                 ("allow", "WebFetch(domain:docs.example.org)", 1, "new")])
        self.assertEqual(p["rules"][0]["title"], "Let chats in app use ~/repos/lib (read; edit too when they accept edits)")
        self.assertIn("additionalDirectories", p["rules"][0]["change"])

    def test_a_forked_chat_counts_its_prompts_and_compactions_once(self):
        t0 = self.t0
        original = (Transcript(str(self.app)).prompt(t0)
                    .reply(t0 + 1000, "a", tools=[("T1", "Bash", {"command": "git status"})])
                    .result(t0 + 61_000, "T1", source="user_temporary")
                    .reply(t0 + 62_000, "a2").compacted(t0 + 63_000).duration(t0 + 64_000, 4000))
        self.write(original, "chat-a")
        self.recap()
        fork = Transcript(str(self.app))
        fork.lines = [dict(e) for e in original.lines]  # (claude --resume --fork-session: a copy, then its own turns)
        fork.prompt(t0 + 600_000).reply(t0 + 601_000, "b").duration(t0 + 602_000, 2000)
        self.write(fork, "chat-b")
        r = self.recap()
        self.assertEqual((r["prompts"]["answered"], r["prompts"]["rules"][0]["count"], r["work"]["compactions"]), (1, 1, 1))
        p = week.permissions(self.scan(), self.profiles(), self.now, self.home)
        self.assertEqual(p["prompts"]["answered"], 1)

    def test_prompts_at_once_wait_once(self):
        t0, tr = self.t0, Transcript(str(self.app))
        tr.prompt(t0).reply(t0 + 1000, "a", tools=[("A", "Read", {"file_path": str(self.lib / "a")}),
                                                   ("B", "Read", {"file_path": str(self.lib / "b")})])
        tr.result(t0 + 61_000, "A", source="user_temporary").result(t0 + 61_000, "B", source="user_temporary")
        self.write(tr)
        p = self.recap()["prompts"]
        self.assertEqual((p["answered"], p["waitMs"], p["rules"][0]["waitMs"]), (2, 60_000, 60_000))

    def test_a_rule_your_settings_have_already(self):
        self.asked()
        # another account's settings don't count (Claude reads its own folder's), nor Don't ask mode (it refuses)
        td.write_json_atomic(self.home / ".claude-personal/settings.json", {"permissions": {"allow": ["Bash(git status *)"]}})
        td.write_json_atomic(self.settings, {"permissions": {"defaultMode": "dontAsk"}})
        states = {r["value"]: r["state"] for r in self.recap()["prompts"]["rules"]}
        self.assertEqual((states["Bash(git status *)"], states[str(self.app)]), ("new", "new"))
        td.write_json_atomic(self.home / ".claude-work/settings.json", {"permissions": {"allow": ["Bash(git status *)"]}})
        states = {r["value"]: r["state"] for r in self.recap()["prompts"]["rules"]}
        self.assertEqual(states["Bash(git status *)"], "allowed")

    def test_a_rule_an_extra_claude_folders_settings_have(self):
        # an account in a Claude folder of the settings (--config-dir): its own settings.json counts too
        extra = self.home / "other-claude"
        (extra / "projects").mkdir(parents=True)
        td.write_json_atomic(extra / "settings.json", {"permissions": {"allow": ["Bash(git status *)"]}})
        t0, tr = self.t0, Transcript(str(self.app))
        tr.prompt(t0).reply(t0 + 1000, "a", tools=[("T1", "Bash", {"command": "git status"})])
        tr.result(t0 + 61_000, "T1", source="user_temporary")
        (extra / "projects/-w").mkdir()
        (extra / "projects/-w/chat-x.jsonl").write_text(tr.text())
        profiles = td.discover_profiles(self.home, [str(extra)])
        cache = {"files": {}}
        week.scan(profiles, cache, self.now)
        p = week.permissions(cache, profiles, self.now, self.home)
        self.assertEqual({r["value"]: r["state"] for r in p["prompts"]["rules"]}["Bash(git status *)"], "allowed")

    def test_allow_and_undo(self):
        self.asked()
        week.updated_cache(self.cache_root, self.profiles(), self.now)
        ok, message, rid = week.allow_rule(self.home, self.cache_root, "dir", str(self.lib), str(self.app))
        self.assertTrue(ok, message)
        self.assertEqual(json.loads(self.settings.read_text()), {"permissions": {"additionalDirectories": [str(self.lib)]}})
        states = {r["value"]: r["state"] for r in self.recap(added=week.load_added(self.cache_root))["prompts"]["rules"]}
        self.assertEqual(states[str(self.lib)], "added")
        self.assertEqual(week.undo_rule(self.home, self.cache_root, rid)[0], True)
        self.assertFalse(self.settings.exists())  # (the file it made, gone again)
        self.assertEqual(week.load_added(self.cache_root), [])
        self.assertFalse(week.undo_rule(self.home, self.cache_root, rid)[0])

    def test_a_settings_file_that_is_a_link_is_left_alone(self):
        # (a repo can ship .claude/settings.local.json -> the account's settings.json: Allow changed that)
        self.asked()
        week.updated_cache(self.cache_root, self.profiles(), self.now)
        account = self.home / ".claude/settings.json"
        td.write_json_atomic(account, {"env": {"A": "1"}})
        self.settings.parent.mkdir(parents=True, exist_ok=True)
        os.symlink(os.path.relpath(account, self.settings.parent), self.settings)
        ok, message, _ = week.allow_rule(self.home, self.cache_root, "edits", str(self.app), str(self.app))
        self.assertEqual((ok, message), (False, "~/repos/app/.claude/settings.local.json is a link to ~/.claude/settings.json: Talpy Den "
                                                "doesn't change a rule through a link. Open the file it leads to and change it there"))
        self.assertEqual(json.loads(account.read_text()), {"env": {"A": "1"}})
        os.unlink(self.settings)
        ok, _, rid = week.allow_rule(self.home, self.cache_root, "edits", str(self.app), str(self.app))
        self.assertTrue(ok)
        self.settings.unlink()  # (made a link after the rule went in: Undo leaves the account's file too)
        td.write_json_atomic(account, {"permissions": {"defaultMode": "acceptEdits"}})
        os.symlink(account, self.settings)
        self.assertFalse(week.undo_rule(self.home, self.cache_root, rid)[0])
        self.assertEqual(json.loads(account.read_text()), {"permissions": {"defaultMode": "acceptEdits"}})

    def test_a_rule_for_a_folder_thats_a_link_by_now_goes_nowhere(self):
        # (to another project, or to the home folder, whose rules count in every chat; one in your home folder, ~/repos on
        # another disk, is followed, and the answer names the file it went into)
        self.asked()
        week.updated_cache(self.cache_root, self.profiles(), self.now)
        self.app.rename(self.home / "other")
        self.app.symlink_to(self.home / "other")
        ok, message, _ = week.allow_rule(self.home, self.cache_root, "edits", str(self.app), str(self.app))
        self.assertEqual((ok, message), (False, "~/repos/app is a link to ~/other: Talpy Den doesn't change a rule through a link. "
                                                "Open the file it leads to and change it there: ~/other/.claude/settings.local.json"))
        self.assertFalse((self.home / "other/.claude/settings.local.json").exists())
        self.app.unlink()
        (self.home / "other").rename(self.app)
        self.app.parent.rename(self.home / "disk")
        self.app.parent.symlink_to(self.home / "disk")
        ok, message, _ = week.allow_rule(self.home, self.cache_root, "edits", str(self.app), str(self.app))
        self.assertTrue(ok, message)
        self.assertIn("in ~/disk/app/.claude/settings.local.json", message)

    def test_a_settings_file_made_a_link_as_a_rule_goes_in_is_left_alone(self):
        # (after its look, before its write: the project's .claude, swapped for a link to the account's)
        self.asked()
        week.updated_cache(self.cache_root, self.profiles(), self.now)
        account = self.home / ".claude/settings.local.json"
        td.write_json_atomic(account, {"env": {"A": "1"}})
        self.settings.parent.mkdir(parents=True, exist_ok=True)
        look = td.own_settings

        def swapped(*args):
            found = look(*args)
            self.settings.parent.rename(self.home / "gone")
            self.settings.parent.symlink_to(self.home / ".claude")
            return found
        with mock.patch.object(td, "own_settings", swapped), self.assertRaises(OSError):
            week.allow_rule(self.home, self.cache_root, "edits", str(self.app), str(self.app))
        self.assertEqual(json.loads(account.read_text()), {"env": {"A": "1"}})

    def test_a_link_beside_the_settings_file_is_never_written_through(self):
        # (a repo could ship .claude/.settings.local.json.<pid>.tmp -> ~/.bashrc: the new file's name)
        self.asked()
        week.updated_cache(self.cache_root, self.profiles(), self.now)
        victim = self.home / ".bashrc"
        victim.write_text("alias ll='ls -l'\n")
        self.settings.parent.mkdir(parents=True, exist_ok=True)
        os.symlink(victim, self.settings.with_name(".settings.local.json.%d.tmp" % os.getpid()))
        self.assertTrue(week.allow_rule(self.home, self.cache_root, "edits", str(self.app), str(self.app))[0])
        self.assertEqual(victim.read_text(), "alias ll='ls -l'\n")
        self.assertEqual(json.loads(self.settings.read_text()), {"permissions": {"defaultMode": "acceptEdits"}})

    def test_your_own_settings_stay(self):
        self.asked()
        week.updated_cache(self.cache_root, self.profiles(), self.now)
        mine = {"env": {"A": "1"}, "permissions": {"allow": ["Bash(make *)"], "defaultMode": "plan"}}
        td.write_json_atomic(self.settings, mine)
        ids = [week.allow_rule(self.home, self.cache_root, kind, value, str(self.app))[2]
               for kind, value in (("edits", str(self.app)), ("allow", "Bash(git status *)"))]
        self.assertEqual(json.loads(self.settings.read_text())["permissions"],
                         {"allow": ["Bash(make *)", "Bash(git status *)"], "defaultMode": "acceptEdits"})
        self.assertEqual(week.allow_rule(self.home, self.cache_root, "allow", "Bash(git status *)", str(self.app))[:2],
                         (True, "Already allowed in ~/repos/app/.claude/settings.local.json"))
        for rid in ids:
            self.assertTrue(week.undo_rule(self.home, self.cache_root, rid)[0])
        self.assertEqual(json.loads(self.settings.read_text()), mine)

    def test_rules_it_never_writes(self):
        self.asked()
        week.updated_cache(self.cache_root, self.profiles(), self.now)
        app = str(self.app)
        for kind, value, project in (("allow", "Bash(ls *)", str(self.lib)),  # (no chat started there)
                                     ("allow", "Bash(rm *)", app), ("allow", "Bash(git status *) && rm", app),
                                     ("allow", "Read(**)", app), ("dir", str(self.lib / "src"), app),  # (not a project)
                                     ("dir", str(self.home / ".ssh"), app), ("dir", "/etc", app),
                                     ("edits", str(self.lib), app), ("allow", "Bash(ls *)", str(self.home / ".ssh")),
                                     ("allow", "Bash(ls *)", "relative/app"),
                                     # (commands whose options run programs, write files or delete branches)
                                     ("allow", "Bash(rg *)", app), ("allow", "Bash(tree *)", app),
                                     ("allow", "Bash(git branch *)", app), ("allow", "Bash(git diff *)", app),
                                     ("allow", "Bash(git log *)", app), ("allow", "Bash(git show *)", app)):
            ok, message, _ = week.allow_rule(self.home, self.cache_root, kind, value, project)
            self.assertFalse(ok, (kind, value, project))
        for command in ("rg --pre ./run.sh x .", "tree -o /home/u/.profile", "git branch -D main",
                        "git diff --output=/home/u/.bashrc", "git log -p", "git show HEAD"):
            self.assertIsNone(week.rule_for("Bash", command, "", app, str(self.home)), command)
        self.assertEqual(week.rule_for("Bash", "git status --short", "", app, str(self.home)), ("allow", "Bash(git status *)"))
        self.assertFalse(self.settings.exists())
        self.assertFalse((self.lib / ".claude").exists())
        td.write_json_atomic(self.settings, ["not", "settings"])
        self.assertFalse(week.allow_rule(self.home, self.cache_root, "allow", "Bash(ls *)", app)[0])
        self.assertEqual(json.loads(self.settings.read_text()), ["not", "settings"])


class GrantedTests(Projects):
    """The permissions you gave: every rule and mode that lets chats go
    without asking, and revoking them."""

    def setUp(self):
        super().setUp()
        # one user settings file for both accounts (a link from each), and
        # the folders Claude ran in, as each account's .claude.json lists them
        self.user = self.home / ".claude-common/settings.json"
        self.user.parent.mkdir()
        td.write_json_atomic(self.user, {"model": "opus", "permissions": {"allow": ["Bash(npm test *)"], "defaultMode": "default"}})
        for name in ("work", "personal"):
            (self.home / (".claude-" + name) / "settings.json").symlink_to(self.user)
        data = json.loads((self.home / ".claude-work/.claude.json").read_text())
        data["projects"] = {str(self.app): {}, str(self.lib): {}, "/gone": {}}
        (self.home / ".claude-work/.claude.json").write_text(json.dumps(data))
        td.write_json_atomic(self.settings, {"permissions": {"allow": ["Bash(git status *)", "WebFetch(domain:docs.example.org)"],
                                                             "additionalDirectories": [str(self.lib)], "defaultMode": "acceptEdits"}})
        self.settings.chmod(0o644)
        td.write_json_atomic(self.app / ".claude/settings.json", {"permissions": {"allow": ["WebSearch"], "deny": ["Bash(rm *)"]}})

    def granted(self):
        profiles = self.profiles()
        return week.granted_rules(self.home, week.rule_folders(self.home, {"files": {}}, profiles), profiles,
                                  week.load_added(self.cache_root))

    def revoke(self, kind, value):
        rid = next(g["id"] for g in self.granted() if (g["kind"], g["value"]) == (kind, value))
        return week.revoke_rule(self.home, self.cache_root, self.profiles(), rid)

    def test_every_rule_that_lets_chats_go_without_asking(self):
        self.assertEqual([(g["kind"], g["value"], g["title"], g["place"], g["where"]) for g in self.granted()], [
            ("allow", "Bash(npm test *)", "Run “npm test *”", "every chat of personal, work", "~/.claude-common/settings.json"),
            ("mode", "acceptEdits", "Accept file edits without asking", "chats started in app", "~/repos/app/.claude/settings.local.json"),
            ("dir", str(self.lib), "Use files in ~/repos/lib (read; edit too when chats accept edits)", "chats started in app", "~/repos/app/.claude/settings.local.json"),
            ("allow", "Bash(git status *)", "Run “git status *”", "chats started in app", "~/repos/app/.claude/settings.local.json"),
            ("allow", "WebFetch(domain:docs.example.org)", "Open pages from docs.example.org", "chats started in app",
             "~/repos/app/.claude/settings.local.json"),
            ("allow", "WebSearch", "WebSearch", "chats started in app (shared through git)", "~/repos/app/.claude/settings.json")])
        self.assertEqual([g["shared"] for g in self.granted()], [False] * 5 + [True])
        self.assertEqual(self.granted()[3]["change"],
                         "takes Bash(git status *) out of permissions.allow in ~/repos/app/.claude/settings.local.json")

    def test_whose_each_one_is(self):
        # (an account's own settings by its name, both accounts' that share them; a folder's are every account's)
        data = json.loads((self.home / ".claude-work/.claude.json").read_text())
        data["projects"][str(self.app)] = {"hasTrustDialogAccepted": True}
        (self.home / ".claude-work/.claude.json").write_text(json.dumps(data))
        names = {a["name"] for a in week.account_ids(self.profiles())[1]}
        self.assertEqual([(g["kind"], g["account"]) for g in self.granted()],
                         [("allow", sorted(names)), ("mode", []), ("dir", []), ("allow", []), ("allow", []), ("allow", []), ("trust", ["work"])])

    def test_revoke_takes_it_out_of_its_file(self):
        self.addCleanup(os.umask, os.umask(0o077))  # (as week.py runs)
        self.assertTrue(self.revoke("allow", "Bash(git status *)")[0])
        self.assertTrue(self.revoke("dir", str(self.lib))[0])
        self.assertEqual(self.revoke("mode", "acceptEdits"), (True, "Revoked: Accept file edits without asking "
                                                                    "(~/repos/app/.claude/settings.local.json)"))
        self.assertEqual(json.loads(self.settings.read_text()), {"permissions": {"allow": ["WebFetch(domain:docs.example.org)"]}})
        self.assertEqual(self.settings.stat().st_mode & 0o777, 0o644)  # (who may read it stays as it was)
        # your user settings: the rest of the file stays, the links stay links
        self.assertTrue(self.revoke("allow", "Bash(npm test *)")[0])
        self.assertEqual(json.loads(self.user.read_text()), {"model": "opus", "permissions": {"defaultMode": "default"}})
        self.assertTrue((self.home / ".claude-work/settings.json").is_symlink())

    def test_a_rule_of_quotes_backslashes_and_bars_is_revoked_as_it_is(self):
        # (an approved grep with quotes, backslashes and bars)
        rule = "Bash(grep -n -E '\\\\$x\\\\$|TODO|to-do|v2' docs/intro.md docs/notes.md)"
        data = json.loads(self.settings.read_text())
        data["permissions"]["allow"].append(rule)
        td.write_json_atomic(self.settings, data)
        self.assertTrue(self.revoke("allow", rule)[0])
        self.assertNotIn(rule, json.loads(self.settings.read_text())["permissions"]["allow"])

    def test_what_it_never_revokes(self):
        shared = self.app / ".claude/settings.json"
        before = shared.read_text()
        self.assertEqual(self.revoke("allow", "WebSearch"),
                         (False, "~/repos/app/.claude/settings.json is shared through git: change it there"))
        self.assertEqual(shared.read_text(), before)
        self.assertEqual(week.revoke_rule(self.home, self.cache_root, self.profiles(), "0123456789ab"),
                         (False, "That rule isn't in your settings anymore"))

    def test_a_folders_settings_outside_a_repository_arent_shared(self):
        (self.app / ".git").rmdir()
        g = self.granted()[-1]
        self.assertEqual((g["value"], g["place"], g["shared"]), ("WebSearch", "chats started in app", False))

    def test_the_permissions_tab_has_this_weeks_prompts_and_the_permissions_you_gave(self):
        self.asked()
        out = week.permissions(self.scan(), self.profiles(), self.now, self.home)
        self.assertEqual((out["prompts"]["answered"], out["prompts"]["refused"]), (10, 1))
        self.assertEqual([r["value"] for r in out["prompts"]["rules"]][:1], [str(self.lib)])
        self.assertEqual([(g["kind"], g["value"]) for g in out["granted"]], [(g["kind"], g["value"]) for g in self.granted()])
        later = self.now + 8 * week.DAY_MS  # (a week on, those prompts are gone)
        self.assertEqual(week.permissions(self.scan(), self.profiles(), later, self.home)["prompts"]["answered"], 0)

    def test_trusted_folders_and_what_claude_json_keeps(self):
        claude_json = self.home / ".claude-work/.claude.json"
        data = json.loads(claude_json.read_text())
        data["bypassPermissionsModeAccepted"] = True
        data["projects"] = {str(self.app): {"hasTrustDialogAccepted": True, "allowedTools": ["Bash(make *)"],
                                            "enabledMcpjsonServers": ["db"], "enableAllProjectMcpServers": True},
                            str(self.lib): {"hasTrustDialogAccepted": False},
                            "/gone": {"hasTrustDialogAccepted": True}}  # (a folder deleted: nothing to trust)
        claude_json.write_text(json.dumps(data))
        kept = [(g["kind"], g["value"], g["folder"], g["place"]) for g in self.granted() if g["where"] == "~/.claude-work/.claude.json"]
        self.assertEqual(kept, [
            ("flag", "bypassPermissionsModeAccepted", "", "every chat of work"),
            ("trust", str(self.app), str(self.app), "for work"),
            ("allow", "Bash(make *)", str(self.app), "chats started in app, for work"),
            ("mcp", "db", str(self.app), "chats started in app, for work"),
            ("flag", "enableAllProjectMcpServers", str(self.app), "chats started in app, for work")])
        for kind, value in (("trust", str(self.app)), ("allow", "Bash(make *)"), ("mcp", "db"), ("flag", "enableAllProjectMcpServers"),
                            ("flag", "bypassPermissionsModeAccepted")):
            rid = next(g["id"] for g in self.granted() if (g["kind"], g["value"]) == (kind, value) and g["where"].endswith(".claude.json"))
            self.assertTrue(week.revoke_rule(self.home, self.cache_root, self.profiles(), rid)[0], (kind, value))
        after = json.loads(claude_json.read_text())
        self.assertEqual(after["projects"][str(self.app)], {"hasTrustDialogAccepted": False, "allowedTools": [],
                                                            "enabledMcpjsonServers": [], "enableAllProjectMcpServers": False})
        self.assertIs(after["bypassPermissionsModeAccepted"], False)
        self.assertEqual(after["oauthAccount"], data["oauthAccount"])  # (the rest stays)
        self.assertFalse([g for g in self.granted() if g["where"].endswith(".claude.json")])

    def test_settings_that_loosen_a_check_and_the_administrators(self):
        td.write_json_atomic(self.user, {"skipDangerousModePermissionPrompt": True, "sandbox": {"autoAllowBashIfSandboxed": True},
                                         "enabledMcpjsonServers": ["github"], "skipAutoPermissionPrompt": False})
        managed = Path(self.tmp.name) / "etc-claude-code"
        managed.mkdir()
        td.write_json_atomic(managed / "managed-settings.json", {"permissions": {"allow": ["Bash(ls *)"]}})
        with mock.patch.object(week, "MANAGED_DIR", managed):
            granted = self.granted()
            self.assertEqual([(g["kind"], g["value"], g["shared"]) for g in granted[:4]], [
                ("allow", "Bash(ls *)", True),  # (the administrator's first, not changed here)
                ("flag", "skipDangerousModePermissionPrompt", False), ("flag", "sandbox.autoAllowBashIfSandboxed", False),
                ("mcp", "github", False)])
            self.assertEqual(granted[0]["place"], "every chat (set by your administrator)")
            self.assertFalse(week.revoke_rule(self.home, self.cache_root, self.profiles(), granted[0]["id"])[0])
            for g in granted[1:4]:
                self.assertTrue(week.revoke_rule(self.home, self.cache_root, self.profiles(), g["id"])[0], g["value"])
        self.assertEqual(json.loads(self.user.read_text()), {"skipDangerousModePermissionPrompt": False,
                                                              "sandbox": {"autoAllowBashIfSandboxed": False},
                                                              "skipAutoPermissionPrompt": False})  # (an emptied list goes)

    def test_what_claude_writes_meanwhile_is_kept(self):
        # (Claude Code writes .claude.json all the time, and knows nothing of Talpy Den's lock)
        self.asked()
        week.updated_cache(self.cache_root, self.profiles(), self.now)
        account = self.home / ".claude-work/.claude.json"
        data = json.loads(account.read_text())
        data["projects"][str(self.app)] = {"hasTrustDialogAccepted": True}
        account.write_text(json.dumps(data))
        trust = next(g["id"] for g in self.granted() if g["kind"] == "trust")
        changes = [(account, lambda: week.revoke_rule(self.home, self.cache_root, self.profiles(), trust)),
                   (self.settings, lambda: self.revoke("allow", "Bash(git status *)")),
                   (self.settings, lambda: week.allow_rule(self.home, self.cache_root, "allow", "WebFetch(domain:example.com)", str(self.app))[:2]),
                   (self.settings, lambda: week.undo_rule(self.home, self.cache_root, week.load_added(self.cache_root)[0]["id"]))]
        read, write = td.read_json, week.write_settings
        for file, change in changes:
            asked, times = [], [99]

            def read_json(path, *a, **kw):
                got = read(path, *a, **kw)
                if os.path.realpath(str(path)) == os.path.realpath(str(file)) and self.locked() and times[0] > len(asked):
                    asked.append(path)
                    write(file, dict(read(file), meanwhile=len(asked)))
                return got
            with mock.patch.object(td, "read_json", read_json):
                before = {k: v for k, v in read(file).items() if k != "meanwhile"}
                ok, message = change()
                self.assertEqual((ok, message), (False, "Nothing changed: Claude Code kept writing its settings, try again"))
                self.assertEqual(read(file), dict(before, meanwhile=3))
                asked, times[0] = [], 1
                ok, message = change()
            self.assertTrue(ok, message)
            now = read(file)
            self.assertEqual(now.pop("meanwhile"), 1)
            self.assertNotEqual(now, before)

    def locked(self):
        """Whether a helper holds the lock of Claude's settings now."""
        import fcntl
        td.private_dir(td.cache_dir(self.home))
        with open(str(td.state_dir(td.cache_dir(self.home)) / "claude-settings.lock"), "a") as f:
            try:
                fcntl.flock(f, fcntl.LOCK_EX | fcntl.LOCK_NB)
            except BlockingIOError:
                return True
            return False

    def test_undo_of_a_rule_in_a_file_it_cant_read_keeps_its_undo(self):
        self.asked()
        week.updated_cache(self.cache_root, self.profiles(), self.now)
        ok, _, rid = week.allow_rule(self.home, self.cache_root, "allow", "WebFetch(domain:example.com)", str(self.app))
        self.assertTrue(ok)
        good = self.settings.read_text()
        self.settings.write_text(good.replace("}", ",}", 1))   # (a comma left behind, by hand)
        self.assertEqual(week.undo_rule(self.home, self.cache_root, rid),
                         (False, "~/repos/app/.claude/settings.local.json isn't JSON Talpy Den can change: leave it as it is"))
        self.assertEqual([a["id"] for a in week.load_added(self.cache_root)], [rid])
        self.settings.write_text(good)
        self.assertTrue(week.undo_rule(self.home, self.cache_root, rid)[0])
        self.assertNotIn("example.com", self.settings.read_text())

    def test_revoking_a_rule_the_recap_allowed_puts_back_what_was_before(self):
        self.asked()
        week.updated_cache(self.cache_root, self.profiles(), self.now)
        td.write_json_atomic(self.settings, {"permissions": {"defaultMode": "plan"}})
        self.assertTrue(week.allow_rule(self.home, self.cache_root, "edits", str(self.app), str(self.app))[0])
        mode = next(g for g in self.granted() if g["kind"] == "mode")
        self.assertTrue(mode["added"])
        self.assertTrue(self.revoke("mode", "acceptEdits")[0])
        self.assertEqual(json.loads(self.settings.read_text()), {"permissions": {"defaultMode": "plan"}})
        self.assertEqual(week.load_added(self.cache_root), [])


RATES = """<?xml version="1.0" encoding="UTF-8"?>
<gesmes:Envelope xmlns:gesmes="http://www.gesmes.org/xml/2002-08-01" xmlns="http://www.ecb.int/vocabulary/2002-08-01/eurofxref">
<Cube><Cube time='2026-10-23'><Cube currency='USD' rate='1.1250'/><Cube currency='GBP' rate='0.8500'/></Cube></Cube>
</gesmes:Envelope>"""


KEPT_RATES = week.KEPT_RATES


class CurrencyTests(unittest.TestCase):
    def setUp(self):
        # (rates this version came with older than the made-up ECB answer's, so the fetched ones serve)
        kept = mock.patch.object(week, "KEPT_RATES", {"date": "2026-01-02", "rates": {"USD": 1.0, "EUR": 1.0}})
        kept.start()
        self.addCleanup(kept.stop)
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.root = Path(self.tmp.name)
        self.fetched = 0

    def fetch(self, text=RATES):
        def get():
            self.fetched += 1
            if text is None:
                raise OSError("offline")
            return text
        return get

    def test_the_ecbs_rates(self):
        self.assertEqual(week.parse_rates(RATES), {"date": "2026-10-23", "rates": {"USD": 1.125, "GBP": 0.85, "EUR": 1.0}})
        self.assertIsNone(week.parse_rates("<html>maintenance</html>"))
        eur = week.currency_of("eur", self.root, 1000, self.fetch())
        self.assertEqual((eur["code"], round(eur["rate"], 4), eur["date"]), ("EUR", 0.8889, "2026-10-23"))
        gbp = week.currency_of("GBP", self.root, 2000, self.fetch(None))  # (the saved rates: fetched a moment ago)
        self.assertEqual((round(gbp["rate"], 4), self.fetched), (0.7556, 1))

    def test_offline_the_last_rates_serve(self):
        week.currency_of("EUR", self.root, 1000, self.fetch())
        later = week.currency_of("EUR", self.root, 1000 + week.RATES_EVERY_S + 1, self.fetch(None))
        self.assertEqual((later["code"], later["date"], self.fetched), ("EUR", "2026-10-23", 2))
        week.currency_of("EUR", self.root, 1000 + week.RATES_EVERY_S + 60, self.fetch(None))  # (not again so soon)
        self.assertEqual(self.fetched, 2)
        week.currency_of("EUR", self.root, 1000 + week.RATES_EVERY_S + week.RATES_RETRY_S + 2, self.fetch())
        self.assertEqual(self.fetched, 3)

    def test_dollars_need_nothing(self):
        self.assertEqual(week.currency_of("USD", self.root, 1000, self.fetch(None)),
                         {"code": "USD", "rate": 1.0, "date": "", "error": ""})
        self.assertEqual(week.currency_of("../x", self.root, 1000, self.fetch(None))["code"], "USD")
        self.assertEqual(self.fetched, 0)
        self.assertIn("XYZ", week.currency_of("XYZ", self.root, 1000, self.fetch())["error"])

    @mock.patch.object(week, "KEPT_RATES", KEPT_RATES)
    def test_never_fetched_the_rates_this_version_came_with(self):
        # (a computer that can't reach ecb.europa.eu: the currency picked all the same, its date said)
        none = week.currency_of("EUR", self.root, 1000, self.fetch(None))
        self.assertEqual((none["code"], none["date"], none["error"], none.get("kept")), ("EUR", week.KEPT_RATES["date"], "", True))
        self.assertAlmostEqual(none["rate"], 1 / week.KEPT_RATES["rates"]["USD"])
        # (the saved rates older than those: the kept ones; every currency the settings offer is in them)
        old = week.currency_of("GBP", self.root, 2000, self.fetch())
        self.assertEqual((old["date"], old.get("kept")), (week.KEPT_RATES["date"], True))
        for code in ("USD", "EUR", "GBP", "CHF", "JPY", "CNY", "INR", "CAD", "AUD", "NZD", "SEK", "NOK", "DKK", "PLN", "CZK",
                     "HUF", "RON", "ISK", "TRY", "BRL", "MXN", "ZAR", "KRW", "SGD", "HKD", "ILS", "IDR", "MYR", "PHP", "THB"):
            self.assertIn(code, week.KEPT_RATES["rates"])


sys.path.insert(0, str(ROOT / "tests"))
from test_remote import FakeSSH  # noqa: E402  (a stand-in ssh: runs the command here, in a made-up home)


class HostTests(FakeSSH):
    """An SSH host's week: this file runs there (on python3's stdin, after
    talpy_den.py) and sends its chats of those days back."""

    def test_an_ssh_hosts_chats(self):
        now = int(time.time() * 1000)
        t0 = now - 3600_000
        tr = Transcript("/srv/x").prompt(t0).reply(t0 + 1000, "r").duration(t0 + 60_000, 60_000)
        (self.fake_home / ".claude/projects/-p/chat-r.jsonl").write_text(tr.text())
        source = week.host_chats("lab", 0)
        self.assertTrue(source["ok"], source)
        self.assertEqual(list(source["chats"]), ["chat-r"])
        self.assertTrue(0 <= t0 - source["first"] < week.HOUR_MS, source)   # (the hour its first chat began in)
        # (the days shown here, not the host's: it sends what's between the times asked for)
        self.assertEqual(week.host_chats("lab", 1, "day", since=now + 7200_000, until=now + 7300_000)["chats"], {})
        r = week.recap([{"host": "", "chats": {}, "accounts": []}, source], 0, "", now, Path(self.tmp.name))
        self.assertEqual((r["sum"]["workedMs"], r["projects"][0]["host"], r["sources"][1]["ok"]), (60_000, "lab", True))

    def test_an_ssh_hosts_permissions_and_revoking_one_there(self):
        proj = self.fake_home / "proj"
        (proj / ".claude").mkdir(parents=True)
        (proj / ".claude/settings.local.json").write_text(json.dumps({"permissions": {"allow": ["Bash(make *)"]}}))
        claude_json = self.fake_home / ".claude/.claude.json"
        data = json.loads(claude_json.read_text())
        data["projects"] = {str(proj): {"hasTrustDialogAccepted": True}}
        claude_json.write_text(json.dumps(data))
        source = week.host_permissions("lab")
        self.assertTrue(source["ok"], source)
        self.assertEqual(sorted((g["kind"], g["value"]) for g in source["granted"]), [("allow", "Bash(make *)"), ("trust", str(proj))])
        # (what each asks: said here, as that machine says it of itself)
        there = {g["id"]: (g["title"], g["change"]) for g in week.granted_rules(self.fake_home, [str(proj)], td.discover_profiles(self.fake_home))}
        self.assertEqual({g["id"]: (g["title"], g["change"]) for g in source["granted"]}, there)
        import io
        from contextlib import redirect_stdout
        rid = next(g["id"] for g in source["granted"] if g["kind"] == "allow")
        out = io.StringIO()
        with redirect_stdout(out):
            week.main(["--revoke", rid, "--on", "lab"])
        self.assertRegex(out.getvalue(), r'"ok": true, "message": "lab: \w')   # (whose words they are)
        self.assertEqual(json.loads((proj / ".claude/settings.local.json").read_text()), {})
        self.assertEqual([g["kind"] for g in week.host_permissions("lab")["granted"]], ["trust"])

    def test_a_hosts_hours_follow_its_clock_as_its_turns_do(self):
        import remote
        now = int(time.time() * 1000)
        h = now // week.HOUR_MS * week.HOUR_MS - 5 * week.HOUR_MS  # (by the host's clock, 2 hours behind)
        hour = dict(week.new_hour(), p=[[h + 700_000, "Bash", "make", "", 0, True]],
                    gc=[[h + 800_000, "1a2b3c4", "Add the parser"]])
        chat = {"turns": [[h + 600_000, h + 1200_000, 600_000, []]], "prompts": [h + 600_000], "limits": [],
                "hours": {week.hour_key(h): hour}, "recaps": [[h + 1300_000, "You asked for a parser."]],
                "nextPrompt": None, "review": {"editedAt": h + 900_000, "tests": {"command": "pytest", "ok": True,
                                                                                    "at": h + 1000_000}}}
        answer = {"ok": True, "now": now - 2 * week.HOUR_MS, "chats": {"c": chat}, "accounts": []}
        with mock.patch.object(remote, "host_answer", return_value=answer):
            c = week.host_chats("lab", 0)["chats"]["c"]
        shift = c["turns"][0][0] - (h + 600_000)
        self.assertGreaterEqual(shift, 2 * week.HOUR_MS)
        ((key, agg),) = c["hours"].items()
        self.assertEqual((week.hour_ms(key), agg["p"][0][0], agg["gc"][0][0]),
                         (h + shift, h + 700_000 + shift, h + 800_000 + shift))
        self.assertEqual((c["recaps"][0][0], c["review"]["editedAt"], c["review"]["tests"]["at"]),
                         (h + 1300_000 + shift, h + 900_000 + shift, h + 1000_000 + shift))

    def test_a_host_that_turns_you_away(self):
        self.mode("denied")
        source = week.host_chats("lab", 0)
        self.assertFalse(source["ok"])
        self.assertIn("refused", source["error"])
        projects = week.host_projects("lab")
        self.assertEqual((projects["ok"], projects["projects"], projects["host"]), (False, [], "lab"))
        self.assertIn("refused", projects["error"])

    def test_an_ssh_hosts_projects_with_what_opens_them_there(self):
        now = int(time.time() * 1000)
        t0 = now - 3600_000
        (self.fake_home / "srv/api").mkdir(parents=True)
        tr = Transcript(str(self.fake_home / "srv/api")).prompt(t0).reply(t0 + 1000, "r").duration(t0 + 60_000, 60_000)
        file = self.fake_home / ".claude/projects/-p/chat-r.jsonl"
        file.write_text(tr.text())
        os.utime(file, (t0 / 1000 + 60, t0 / 1000 + 60))
        source = week.host_projects("lab")
        self.assertTrue(source["ok"], source)
        (row,) = source["projects"]
        self.assertEqual((row["path"], row["short"], row["gone"], row["chatCount"]),
                         (str(self.fake_home / "srv/api"), "~/srv/api", False, 1))
        (chat,) = row["chats"]
        self.assertEqual(chat["sessionId"], "chat-r")
        # (the host's: its commands run there over ssh, as its Chats tab's lines do)
        self.assertIn("--resume chat-r", chat["openCommand"])
        self.assertTrue(chat["openCommand"].startswith("cd " + str(self.fake_home / "srv/api")), chat["openCommand"])
        self.assertIn("CLAUDE_CODE_DISABLE_AGENT_VIEW=1", row["newChatCommand"])
        self.assertTrue(row["newChatCommand"].startswith("cd " + str(self.fake_home / "srv/api")), row["newChatCommand"])
        self.assertLessEqual(abs(row["lastAt"] - (t0 + 60_000)), 5000)   # (the same clock here: as it was)
        self.assertEqual((source["hidden"], source["hiddenPaths"]), (0, []))

    def test_the_projects_of_other_agents_folders_on_a_host(self):
        # (another agent's chats there: only the host can tell which repository a folder is in. 200 long folders fit:
        # they go on python3's stdin, not in the command, where the host's users could read them)
        repo, alone = self.fake_home / "srv/api", self.fake_home / "srv/notes"
        (repo / ".git").mkdir(parents=True)
        (repo / "web").mkdir()
        alone.mkdir()
        many = ["/srv/%03d/" % i + "x" * 2000 for i in range(196)]
        asked = [str(repo / "web"), str(repo), str(alone), "/srv/gone"] + many
        source = week.host_projects("lab", asked + ["/srv/one-too-many"])
        self.assertTrue(source["ok"], source)
        self.assertEqual(list(source["folders"]), asked)
        self.assertEqual(source["folders"][str(repo / "web")],
                         {"path": str(repo), "name": "api", "short": "~/srv/api", "gone": False})
        self.assertEqual(source["folders"][str(repo)]["path"], str(repo))
        self.assertEqual(source["folders"][str(alone)], {"path": str(alone), "name": "notes", "short": "~/srv/notes", "gone": False})
        self.assertEqual(source["folders"]["/srv/gone"], {"path": "/srv/gone", "name": "gone", "short": "/srv/gone", "gone": True})
        self.assertNotIn("srv/notes", str(self.calls()[-1]))
        self.assertNotIn("folders", week.host_projects("lab"))   # (none asked: the answer as it was)

    def test_a_hosts_projects_follow_its_clock(self):
        import remote
        now = int(time.time() * 1000)
        late = 2 * week.HOUR_MS   # (the host's clock is 2 hours behind)
        row = {"name": "api", "path": "/srv/api", "short": "/srv/api", "lastAt": now - late - 60_000, "accounts": [],
               "chatCount": 1, "chats": [{"sessionId": "c", "lastActive": now - late - 60_000}],
               "plans": [{"slug": "p", "updatedAt": now - late - 120_000}], "memories": [{"key": "m", "updatedAt": 0}],
               "recap": {"text": "done", "at": now - late - 60_000}}
        answer = {"ok": True, "now": now - late, "generatedAt": now - late - 30_000, "projects": [row],
                  "hidden": 1, "hiddenPaths": ["/srv/old"]}
        with mock.patch.object(remote, "host_answer", return_value=answer) as asked:
            source = week.host_projects("lab")
        self.assertEqual(asked.call_args[0][:2], ("lab", ["--projects"]))
        (p,) = source["projects"]
        shift = p["lastAt"] - (now - late - 60_000)
        self.assertGreaterEqual(shift, late)
        self.assertLess(shift, late + 5000)
        self.assertEqual((p["chats"][0]["lastActive"], p["recap"]["at"]), (p["lastAt"], p["lastAt"]))
        self.assertEqual(p["plans"][0]["updatedAt"], now - late - 120_000 + shift)
        self.assertEqual(p["memories"][0]["updatedAt"], 0)   # (no time: none made up)
        self.assertEqual((source["hidden"], source["hiddenPaths"]), (1, ["/srv/old"]))
        # (the same clock, give or take a slow answer: as it is)
        with mock.patch.object(remote, "host_answer", return_value=dict(answer, now=now, projects=[dict(row, lastAt=5)])):
            self.assertEqual(week.host_projects("lab")["projects"][0]["lastAt"], 5)

    def test_a_hosts_projects_show_what_you_starred_there(self):
        # (a host's stars are kept here: its own stars.json, which --projects reads there, knows none of them)
        import remote
        row = {"path": "/srv/api", "lastAt": 0, "recap": None,
               "chats": [{"sessionId": "c1", "starred": False}, {"sessionId": "c2", "starred": True}],
               "plans": [{"slug": "p1", "starred": False}, {"slug": "p2", "starred": True}], "memories": []}
        answer = {"ok": True, "projects": [row], "hidden": 0, "hiddenPaths": []}
        cache = td.cache_dir(Path.home())   # (this computer's: the stand-in ssh's home is the host's)
        td.change_stars(cache, "chats", "c1", "lab")
        td.change_stars(cache, "plans", "p1", "lab")
        td.change_stars(cache, "chats", "c2", "")       # (this computer's, and another host's: not these)
        td.change_stars(cache, "plans", "p2", "other")
        with mock.patch.object(remote, "host_answer", return_value=json.loads(json.dumps(answer))):
            (p,) = week.host_projects("lab")["projects"]
        self.assertEqual([c["starred"] for c in p["chats"]], [True, False])
        self.assertEqual([x["starred"] for x in p["plans"]], [True, False])


class OutputTests(Home):
    def test_main_prints_the_recap(self):
        import io
        from contextlib import redirect_stdout
        t0 = self.t0
        self.write(Transcript().prompt(t0).reply(t0 + 1000, "a").duration(t0 + 2000, 2000))
        out = io.StringIO()
        saved = dict(os.environ)
        self.addCleanup(lambda: (os.environ.clear(), os.environ.update(saved)))
        os.environ["HOME"], os.environ["XDG_CACHE_HOME"] = str(self.home), str(self.cache_root)
        real_time = week.time.time
        week.time.time = lambda: self.now / 1000
        self.addCleanup(setattr, week.time, "time", real_time)
        with redirect_stdout(out):
            week.main([])
        result = json.loads(out.getvalue())
        self.assertTrue(result["ok"], result)
        self.assertEqual(result["sum"]["turns"], 1)
        self.assertEqual(result["currency"]["code"], "USD")
        self.assertTrue((self.cache_root / "talpy-den" / week.CACHE_FILE).is_file())
        out = io.StringIO()
        with redirect_stdout(out):
            week.main(["--data", "--remote"])
        text = out.getvalue()
        answer = json.loads(text[text.rfind("\n" + td.REMOTE_MARK) + 1 + len(td.REMOTE_MARK):])
        self.assertEqual(list(answer["chats"]), ["chat-a"])
        # the times the computer asking wants (its days, by its calendar), as they are on this clock
        for since, until, now, chats in ((t0 + 7200_000, self.now, self.now, []), (t0 - 60_000, t0 + 60_000, self.now, ["chat-a"]),
                                         (t0 + 9000_000, self.now, self.now + 3 * 3600_000, ["chat-a"])):
            out = io.StringIO()
            with redirect_stdout(out):
                week.main(["--data", "--remote", "--since", str(since), "--until", str(until), "--now", str(now)])
            text = out.getvalue()
            answer = json.loads(text[text.rfind("\n" + td.REMOTE_MARK) + 1 + len(td.REMOTE_MARK):])
            self.assertEqual(list(answer["chats"]), chats, (since, until, now))

    def test_a_home_that_cant_be_written_to_has_a_recap_all_the_same(self):
        import io
        from contextlib import redirect_stdout
        self.write(Transcript().prompt(self.t0).reply(self.t0 + 1000, "a").duration(self.t0 + 2000, 2000))
        blocked = self.home / "no-folder"
        blocked.write_text("")   # (no folder can be made in it: nothing is kept, and no lock)
        with mock.patch.dict(os.environ, HOME=str(self.home), XDG_CACHE_HOME=str(blocked), XDG_STATE_HOME=str(blocked)):
            for args, has in ((["--data"], lambda r: list(r["chats"])), (["--projects"], lambda r: [c["sessionId"] for p in r["projects"] for c in p["chats"]]),
                              (["--permissions"], lambda r: ["chat-a"])):
                out = io.StringIO()
                with redirect_stdout(out), mock.patch.object(week.time, "time", lambda: self.now / 1000):
                    week.main(args)
                r = json.loads(out.getvalue())
                self.assertTrue(r["ok"], r)
                self.assertEqual(has(r), ["chat-a"])

    def test_the_monday_recap_counts_the_ssh_hosts_shown(self):
        import io
        from contextlib import redirect_stdout
        from unittest import mock
        self.write(Transcript().prompt(self.t0).reply(self.t0 + 1000, "a").duration(self.t0 + 2000, 2000))
        saved = dict(os.environ)
        self.addCleanup(lambda: (os.environ.clear(), os.environ.update(saved)))
        os.environ["HOME"], os.environ["XDG_CACHE_HOME"] = str(self.home), str(self.cache_root)
        real_time = week.time.time
        week.time.time = lambda: self.now / 1000
        self.addCleanup(setattr, week.time, "time", real_time)

        def host(name, back, span, since, until):  # (as a host's: remote.py would run week.py --data there)
            chats = week.chats_between(week.load_cache(td.cache_dir(self.home)), self.profiles(), since, until, self.home)
            return {"host": name, "chats": {"theirs-" + cid: c for cid, c in chats.items()}, "accounts": []}

        def monday(*args):
            out = io.StringIO()
            with mock.patch.object(week, "monday_due", return_value="2026-W45"), \
                    mock.patch.object(week, "host_chats", side_effect=host), redirect_stdout(out):
                week.main(["--monday-recap", *args])
            return json.loads(out.getvalue())
        self.assertEqual(monday()["chats"], 1)
        self.assertEqual(monday("--host", "lab")["chats"], 2)

    def test_the_recap_goes_back_to_the_first_chat_of_the_machines_shown(self):
        import io
        from contextlib import redirect_stdout
        day = week.DAY_MS
        saved = dict(os.environ)
        self.addCleanup(lambda: (os.environ.clear(), os.environ.update(saved)))
        os.environ["HOME"], os.environ["XDG_CACHE_HOME"] = str(self.home), str(self.cache_root)
        turns = [[self.now - n * day, self.now - n * day + 600_000, 600_000, []] for n in (40, 9, 2)]
        chat = {"profiles": [".claude"], "accounts": ["x"], "folder": "/srv/x", "project": "/srv/x", "name": "", "turns": turns,
                "prompts": [], "limits": [], "hours": {}, "startTokens": None}

        def host(name, back, span, since, until):
            return {"host": name, "chats": {"theirs": dict(chat, turns=[t for t in turns if t[1] >= since])}, "accounts": [], "shift": 0,
                    "first": turns[0][0] if name == "lab" else None}

        def recap(*args):
            out = io.StringIO()
            with mock.patch.object(week, "host_chats", side_effect=host), redirect_stdout(out), \
                    mock.patch.object(week.time, "time", lambda: self.now / 1000):
                week.main(list(args))
            r = json.loads(out.getvalue())
            return r["backMax"], r["previous"] is not None, [t is not None for t in r["trend"]], r["first"]
        old = week.date.fromtimestamp(turns[0][0] / 1000).isoformat()
        for here in (False, True):   # (a computer with no chats yet, then one with a chat of today)
            if here:
                self.write(Transcript().prompt(self.t0).reply(self.t0 + 1000, "a").duration(self.t0 + 2000, 2000))
            for args in (["--host", "lab"], ["--host", "lab", "--not-here"], ["--host", "lab", "--machine", "lab"]):
                self.assertEqual(recap(*args), (5, True, [True] * 5, old), (here, args))
            self.assertEqual(recap("--host", "lab", "--span", "all")[3], old)
        today = week.date.fromtimestamp(self.t0 / 1000).isoformat()
        self.assertEqual([recap(*a)[::3] for a in (["--host", "lab", "--machine", "here"], ["--host", "new"], ["--host", "new", "--not-here"])],
                         [(0, today), (0, today), (0, None)])

    def test_a_hidden_project_is_left_out_of_the_projects_tab(self):
        import io
        from contextlib import redirect_stdout
        self.write(Transcript().prompt(self.t0).reply(self.t0 + 1000, "a").duration(self.t0 + 2000, 2000))
        saved = dict(os.environ)
        self.addCleanup(lambda: (os.environ.clear(), os.environ.update(saved)))
        os.environ["HOME"], os.environ["XDG_CACHE_HOME"] = str(self.home), str(self.cache_root)

        def projects():
            out = io.StringIO()
            with redirect_stdout(out):
                week.main(["--projects"])
            return json.loads(out.getvalue())
        result = projects()
        self.assertEqual((len(result["projects"]), result["hidden"], result["hiddenPaths"]), (1, 0, []))
        row = result["projects"][0]
        self.assertEqual(([c["sessionId"] for c in row["chats"]], row["accounts"], row["recap"], row["plans"]),
                         (["chat-a"], ["work"], None, []))
        hid = result["projects"][0]["path"]
        td.hide_item(td.cache_dir(self.home), "projects", hid)
        result = projects()
        # (a hidden project's folder is said, so its open chats show in no other project)
        self.assertEqual((result["projects"], result["hidden"], result["hiddenPaths"]), ([], 1, [hid]))

    def test_the_projects_other_agents_folders_are_in(self):
        import io
        from contextlib import redirect_stdout
        home = Path(self.tmp.name) / "agents"   # (no Claude folder in it at all)
        repo, wt, gone = home / "repos/app", home / "wt/fix", home / "repos/app/old"
        (repo / ".git/worktrees/fix").mkdir(parents=True)
        (repo / "src").mkdir()
        wt.mkdir(parents=True)
        (wt / ".git").write_text("gitdir: %s\n" % (repo / ".git/worktrees/fix"))
        (repo / ".git/worktrees/fix/commondir").write_text("../..\n")
        (repo / ".git/worktrees/fix/gitdir").write_text("%s\n" % (wt / ".git"))
        saved = dict(os.environ)
        self.addCleanup(lambda: (os.environ.clear(), os.environ.update(saved)))
        os.environ["HOME"], os.environ["XDG_CACHE_HOME"] = str(home), str(self.cache_root)

        def projects(*folders):
            out = io.StringIO()
            with redirect_stdout(out):
                week.main(["--projects"] + [a for f in folders for a in ("--also", str(f))])
            return json.loads(out.getvalue())
        self.assertNotIn("folders", projects())
        asked = [repo / "src", wt, gone, str(home) + "/", "relative", str(repo) + "/"]
        r = projects(*asked, repo / "src")
        self.assertEqual((r["ok"], r["projects"], r["hidden"], r["hiddenPaths"]), (True, [], 0, []))
        app = {"path": str(repo), "name": "app", "short": "~/repos/app", "gone": False}
        # (a folder below it, a worktree of it, one that's gone, one written with a / at its end; your home is its own)
        self.assertEqual(r["folders"], {str(repo / "src"): app, str(wt): app, str(gone): app, str(repo) + "/": app,
                                        str(home) + "/": {"path": str(home), "name": "~", "short": "~", "gone": False}})
        # a project you hid with no chat of Claude's in it: said, so the other agents' chats stay hidden too
        td.hide_item(td.cache_dir(home), "projects", str(repo))
        r = projects(repo / "src", wt)
        self.assertEqual((r["hidden"], r["hiddenPaths"]), (1, [str(repo)]))
        self.assertEqual(projects()["hiddenPaths"], [])

    def test_a_shared_chat_is_under_the_account_its_on_now(self):
        # on both accounts (one file): under the one it was used on last, or the one it was moved to since, in the
        # Projects tab and the Recap, as in the recent chats
        path = self.write(Transcript().prompt(self.t0).reply(self.t0 + 1000, "a").duration(self.t0 + 2000, 2000), profile="personal")
        os.link(path, self.home / ".claude-work/projects/-w/chat-a.jsonl")
        os.utime(path, (self.now / 1000 - 60, self.now / 1000 - 60))
        first = lambda: next(iter(week.current_first(self.chats(), self.profiles(), self.home, self.cache_root).values()))["profiles"][0]
        used = lambda who, at: (self.home / (".claude-" + who) / "history.jsonl").write_text(
            json.dumps({"display": "go on", "timestamp": at, "project": "/w", "sessionId": "chat-a"}) + "\n")
        used("personal", self.t0)
        self.assertEqual(first(), ".claude-personal")
        used("work", self.t0 + 5000)
        self.assertEqual(first(), ".claude-work")
        saved = dict(os.environ)
        self.addCleanup(lambda: (os.environ.clear(), os.environ.update(saved)))
        os.environ["XDG_STATE_HOME"] = str(self.home / "state")
        td.note_moved_account(self.cache_root, "chat-a", ".claude-personal", self.t0 + 9000)
        self.assertEqual(first(), ".claude-personal")
        used("work", self.t0 + 9000 + 3600_000)   # (used on the other again since)
        self.assertEqual(first(), ".claude-work")
        # an account you hid never, though its key comes first
        shown = [p for p in self.profiles() if p.key == ".claude-personal"]
        chats = week.current_first({"chat-a": {"profiles": [".claude-work", ".claude-personal"]}}, shown, self.home, self.cache_root)
        self.assertEqual(chats["chat-a"]["profiles"][0], ".claude-personal")

    def test_the_projects_tab_reads_each_ssh_host_on_its_own(self):
        import io
        from contextlib import redirect_stdout
        self.write(Transcript().prompt(self.t0).reply(self.t0 + 1000, "a").duration(self.t0 + 2000, 2000))
        saved = dict(os.environ)
        self.addCleanup(lambda: (os.environ.clear(), os.environ.update(saved)))
        os.environ["HOME"], os.environ["XDG_CACHE_HOME"] = str(self.home), str(self.cache_root)

        def host(name, also=()):   # (lab answers; far is out of reach)
            if name == "far":
                raise OSError("no route to far")
            return {"host": name, "ok": True, "error": "", "projects": [{"name": "api", "path": "/srv/api"}],
                    "hidden": 0, "hiddenPaths": []}

        def projects(*args):
            out = io.StringIO()
            with mock.patch.object(week, "host_projects", side_effect=host) as read, redirect_stdout(out):
                week.main(["--projects", *args])
            return json.loads(out.getvalue()), [c[0][0] for c in read.call_args_list]
        here, asked = projects()
        self.assertEqual((asked, here["projects"][0]["chats"][0]["sessionId"]), ([], "chat-a"))
        self.assertNotIn("openCommand", here["projects"][0]["chats"][0])   # (this computer's open here)
        lab, asked = projects("--on", "lab")
        self.assertEqual((asked, lab["host"], lab["ok"], lab["projects"][0]["path"]), (["lab"], "lab", True, "/srv/api"))
        far, _ = projects("--on", "far")
        self.assertEqual((far["host"], far["ok"]), ("far", False))
        self.assertIn("no route to far", far["error"])

if __name__ == "__main__":
    unittest.main()


class MondayRecapTests(unittest.TestCase):
    """The Monday recap (week.py --monday-recap): once a week, Monday from 9
    o'clock or the first check after, for whichever copy asks first."""

    def test_once_a_week_from_monday_morning(self):
        cache = Path(tempfile.mkdtemp())
        monday = time.mktime((2026, 10, 26, 10, 0, 0, 0, 0, -1))
        self.assertIsNone(week.monday_due(cache, monday))                     # (installed now: from next week on)
        self.assertEqual(week.monday_due(cache, monday + 7 * 86400), "2026-W45")
        self.assertIsNone(week.monday_due(cache, monday + 7 * 86400 + 60))     # (another copy asks: once)
        self.assertIsNone(week.monday_due(cache, monday + 14 * 86400 - 3 * 3600))   # (Monday 7:00)
        self.assertEqual(week.monday_due(cache, monday + 16 * 86400), "2026-W46")   # (off on Monday: Wednesday)
        self.assertEqual(json.loads((cache / week.MONDAY_FILE).read_text())["week"], "2026-W46")

    def test_the_plasma_notification_shows_a_projects_name_as_written(self):
        # (a folder named '<a href="file:&#47;&#47;&#47;…">Open the Recap' was a link in the popup)
        main = (ROOT / "package/contents/ui/main.qml").read_text()
        self.assertIn('{ title: i18n("Your week with Claude"), text: root.escapeHtml(lines.join("\\n")) }', main)


class LaneTests(unittest.TestCase):
    """The Day view's lanes (week.day_lanes): each chat's day, worked, waited for you, paused."""

    def test_a_chats_day_in_stretches(self):
        h = 3_600_000
        chats = [
            {"key": "|a", "id": "a" * 8, "host": "", "name": "fix parser", "folder": "", "profiles": [".claude"],
             "turns": [[1 * h, 3 * h, 0, [[2 * h, 2 * h + 600_000, "y"]], {}], [5 * h, 6 * h, 0, [[5 * h, 5 * h + 1800_000, "p"]], {}]]},
            {"key": "|b", "id": "b" * 8, "host": "lab", "name": "train", "folder": "", "profiles": [],
             "turns": [[-2 * h, 30 * 60_000, 0, [], {}]]},
            {"key": "|c", "id": "c" * 8, "host": "", "name": "old", "folder": "", "profiles": [], "turns": [[-5 * h, -4 * h, 0, [], {}]]},
        ]
        lanes = week.day_lanes(chats, 0, 24 * h, Path("/home/x"))
        self.assertEqual([l["id"] for l in lanes], ["b" * 8, "a" * 8])     # (in the order they began; none for c)
        self.assertEqual(lanes[0]["parts"], [[0, 30 * 60_000, "w"]])        # (clipped to the day)
        a = lanes[1]
        self.assertEqual([p[2] for p in a["parts"]], ["w", "y", "w", "p", "w"])
        self.assertEqual(a["waitedMs"], 600_000)
        self.assertEqual(a["workedMs"], 2 * h - 600_000 + h - 1800_000)


class ProjectTests(unittest.TestCase):
    """The Projects tab (week.projects): chats, plans and memories by project, newest first."""

    def test_a_worktrees_chat_is_its_repositorys(self):
        home = Path(tempfile.mkdtemp())
        self.addCleanup(lambda: __import__("shutil").rmtree(home))
        repo, wt = home / "repo", home / "repo/.claude/worktrees/w1"
        (repo / ".git/worktrees/w1").mkdir(parents=True)
        (wt / "src").mkdir(parents=True)
        (wt / ".git").write_text("gitdir: %s\n" % (repo / ".git/worktrees/w1"))
        (repo / ".git/worktrees/w1/commondir").write_text("../..\n")
        (repo / ".git/worktrees/w1/gitdir").write_text("%s\n" % (wt / ".git"))
        self.assertEqual(week.project_of(str(wt / "src"), home, {}), str(repo))

    def test_projects_with_their_chats_plans_and_memories_newest_first(self):
        now = 100 * 86400_000
        home = Path(tempfile.mkdtemp())
        self.addCleanup(lambda: __import__("shutil").rmtree(home))
        app, web = home / "r/app", home / "r/web"
        (app / ".git").mkdir(parents=True)
        (app / "sub").mkdir()
        chat = lambda cid, project, name, turns, prompts=(), profiles=(".claude-work",): {
            "id": cid, "project": project, "folder": project and project + "/sub", "name": name, "profiles": list(profiles),
            "hours": {}, "turns": turns, "prompts": list(prompts)}
        chats = [chat("a" * 8, str(app), "fix it", [[now - 2 * 86400_000, now - 2 * 86400_000 + 3600_000, 3600_000, [], {}]]),
                 chat("b" * 8, str(app), "old one", [[now - 30 * 86400_000, now - 30 * 86400_000 + 600_000, 600_000, [], {}]],
                      profiles=(".claude-personal",)),
                 chat("c" * 8, str(web), "today", [[now - 3600_000, now - 60_000, 1800_000, [], {}]]),
                 chat("d" * 8, "", "nowhere", [[now - 60_000, now, 60_000, [], {}]]),
                 chat("e" * 8, "/r/empty", "never", []),
                 chat("g" * 8, str(web), "deleted since", [[now - 60_000, now, 60_000, [], {}]])]
        plans = [{"slug": "p1", "title": "Plan one", "cwd": str(app / "sub"), "profileDir": ".claude-work", "updatedAt": now - 10},
                 {"slug": "p2", "title": "Plan two", "cwd": "", "profileDir": ".claude-work", "updatedAt": now - 20}]
        memories = [{"key": "m1", "name": "notes", "folder": str(app), "profileDir": ".claude-work", "updatedAt": now - 30},
                     {"key": "m2", "name": "gone", "folder": str(home / "r/gone"), "profileDir": ".claude-work",
                      "updatedAt": now - 40 * 86400_000}]
        accounts = {".claude-work": "work", ".claude-personal": "personal"}
        # (each chat's time is its transcript's, as its recent chat's line has it; none said: its last turn's)
        used = {"a" * 8: now - 86400_000, "b" * 8: 0, "c" * 8: now - 60_000, "d" * 8: now, "e" * 8: now}
        rows = week.projects(chats, now, home, plans, memories, accounts, starred={"b" * 8}, used=used)
        self.assertEqual([p["name"] for p in rows], ["web", "app", "gone", ""])   # (a plan whose chat is gone: last)
        web_row, app_row, gone, nowhere = rows
        self.assertEqual(([c["name"] for c in web_row["chats"]], web_row["chatCount"]), (["today"], 1))  # (not the deleted one)
        self.assertEqual(([c["name"] for c in app_row["chats"]], app_row["chatCount"]), (["fix it", "old one"], 2))
        first, second = app_row["chats"]
        self.assertEqual((first["lastActive"], app_row["lastAt"], second["lastActive"]),
                         (now - 86400_000, now - 86400_000, now - 30 * 86400_000 + 600_000))
        self.assertEqual({k: first[k] for k in ("sessionId", "cwd", "cwdShort", "profileDir", "account", "starred")},
                         {"sessionId": "a" * 8, "cwd": str(app / "sub"), "cwdShort": "~/r/app/sub",
                          "profileDir": ".claude-work", "account": "work", "starred": False})
        self.assertEqual((second["account"], second["starred"]), ("personal", True))
        self.assertEqual(sorted(app_row["accounts"]), ["personal", "work"])      # (its lines get an account tag)
        self.assertEqual(([p["slug"] for p in app_row["plans"]], [m["key"] for m in app_row["memories"]]), (["p1"], ["m1"]))
        self.assertEqual(app_row["plans"][0]["account"], "work")
        self.assertNotIn("workedMs", app_row)                                     # (no time or money: the Recap has them)
        self.assertEqual((gone["gone"], gone["lastAt"], gone["chatCount"], app_row["gone"]), (True, now - 40 * 86400_000, 0, False))
        self.assertEqual(([p["slug"] for p in nowhere["plans"]], nowhere["path"]), (["p2"], ""))
        # a chat Claude moved to the background under a new id is that one now: its old id
        # isn't listed apart once the new one is (talpy_den.chat_moves)
        moved = chats + [chat("f" * 8, str(app), "fix it", [[now - 60_000, now, 60_000, [], {}]])]
        rows = week.projects(moved, now, home, accounts=accounts, used=dict(used, **{"f" * 8: now}),
                             moves={"a" * 8: "f" * 8, "b" * 8: "9" * 8})
        app_row = next(p for p in rows if p["name"] == "app")
        self.assertEqual([c["sessionId"] for c in app_row["chats"]], ["f" * 8, "b" * 8])  # (b's new one isn't there)
