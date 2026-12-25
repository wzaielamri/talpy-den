"""The Recap with the other agents' turns (week.py --agents): the log the app
writes as each turn ends (agent-turns.jsonl), read and counted beside
Claude's chats, on this computer and on the hosts shown; what only Claude can
tell (amounts, tokens, plan, commits) is null where only others worked, never
0; without --agents the answer is as before."""
import claude_guard  # noqa: F401  (first: no test runs the real claude)
import io
import json
import os
import shutil
import time
import unittest
from contextlib import redirect_stdout
from datetime import datetime
from unittest import mock

import test_week as tw

week, td, MIN, DAY = tw.week, tw.td, tw.MIN, tw.week.DAY_MS
GEMINI = "acp:gemini"


class Agents(tw.Home):
    def setUp(self):
        super().setUp()
        env = {"HOME": str(self.home), "XDG_CACHE_HOME": str(self.cache_root), "XDG_STATE_HOME": str(self.home / "state")}
        patch = mock.patch.dict(os.environ, env)
        patch.start()
        self.addCleanup(patch.stop)
        self.log = self.home / "state/talpy-den" / week.TURNS_FILE
        clock = mock.patch.object(week.time, "time", lambda: self.now / 1000)
        clock.start()
        self.addCleanup(clock.stop)

    def turn(self, start, minutes, chat="g1", waits=(), machine="", agent=GEMINI, name="Gemini CLI", cwd="/w/app", **more):
        self.log.parent.mkdir(parents=True, exist_ok=True)
        t = dict({"v": 1, "machine": machine, "agent": agent, "name": name, "chat": chat, "title": "Fix " + chat, "cwd": cwd,
                  "start": start, "end": start + minutes * MIN, "waits": [list(w) for w in waits], "stop": "end_turn"}, **more)
        with open(self.log, "a") as f:
            f.write(tw.line(t))

    def claude(self, start, minutes, chat="chat-a", profile="work", folder="/w/app"):
        self.write(tw.Transcript(folder).prompt(start).reply(start + 1000, chat, output=100_000)
                   .duration(start + minutes * MIN, minutes * MIN), chat, profile)

    def main(self, *args, hosts=None):
        out = io.StringIO()
        with redirect_stdout(out), mock.patch.object(week, "host_chats", lambda h, *a: dict({"host": h, "ok": True, "chats": {}, "accounts": []},
                                                                                         **(hosts or {}).get(h, {}))):
            week.main([x for h in hosts or {} for x in ("--host", h)] + list(args))
        return json.loads(out.getvalue())

    def ids(self):
        return {a["name"]: a["id"] for a in week.account_ids(self.profiles())[1]}


class CountTests(Agents):
    def test_only_other_agents(self):
        t0 = self.t0
        self.turn(t0, 10, waits=[(t0 + 2 * MIN, t0 + 5 * MIN)])
        self.turn(t0 + 12 * MIN, 3)
        r = self.main("--agents", "--span", "day")
        self.assertEqual((r["sum"]["workedMs"], r["sum"]["waitMs"], r["sum"]["prompts"], r["sum"]["turns"], r["sum"]["chats"]),
                         (10 * MIN, 3 * MIN, 2, 2, 1))
        self.assertGreater(r["sum"]["youMs"], 0)
        self.assertEqual((r["sum"]["cost"], r["sum"]["tokenTotal"], r["claudeIn"], r["othersIn"]), (None, None, False, True))
        self.assertEqual((r["othersFrom"], r["first"]), ("2026-10-24", "2026-10-24"))
        self.assertEqual([a for a in r["accounts"] if a.get("agent")],
                         [{"id": GEMINI, "name": "Gemini CLI", "agent": True, "plan": None, "hosts": [""]}])
        self.assertEqual((r["days"][0]["cost"], r["days"][0]["tokenTotal"], r["days"][0]["others"]), (None, None, True))
        p = r["projects"][0]
        self.assertEqual((p["name"], p["cost"], p["others"], p["accounts"], p["weekShare"]), ("app", None, True, [GEMINI], []))
        row = p["chats"][0]
        self.assertEqual((row["agent"], row["chatId"], row["profileDir"], row["name"], row["cost"], row["workedMs"], row["prompts"]),
                         (GEMINI, "g1", GEMINI, "Fix g1", None, 10 * MIN, 2))
        lane = r["lanes"][0]
        self.assertEqual([k for _, _, k in lane["parts"]], ["w", "y", "w", "w"])
        self.assertEqual((lane["agent"], lane["claudeMs"], lane["cost"]), (GEMINI, 10 * MIN, None))
        self.assertEqual((r["planUse"], r["tips"], r["tooLittle"], r["models"]), ([], [], True, []))

    def test_the_monday_recap_names_the_one_agent_that_worked(self):
        def monday():
            with mock.patch.object(week, "monday_due", return_value="2026-W44"):
                return self.main("--monday-recap", "--agents")
        self.turn(self.t0, 10)
        r = monday()
        self.assertEqual((r["others"], r["claude"], r["agent"]), (True, False, "Gemini CLI"))
        self.claude(self.t0, 10)
        self.assertNotIn("agent", monday())

    def test_a_mix_in_one_project_with_overlapping_turns(self):
        t0 = self.t0
        self.claude(t0, 10)
        self.turn(t0 + 5 * MIN, 10)
        r = self.main("--agents", "--span", "day")
        self.assertEqual((r["sum"]["workedMs"], r["sum"]["busyMs"], r["sum"]["prompts"], r["claudeIn"]), (20 * MIN, 15 * MIN, 2, True))
        self.assertEqual(max(n for _, _, n in r["days"][0]["work"]), 2)
        only = self.main("--span", "day")
        self.assertEqual(r["sum"]["cost"], only["sum"]["cost"])
        self.assertEqual(r["sum"]["tokenTotal"], only["sum"]["tokenTotal"])
        self.assertEqual(len(r["projects"]), 1)
        p = r["projects"][0]
        self.assertEqual((p["cost"], p["chatCount"], p["others"]), (r["sum"]["cost"], 2, True))
        self.assertEqual({c.get("agent"): c["cost"] is None for c in p["chats"]}, {None: False, GEMINI: True})

    def test_each_agents_part_whichever_is_picked(self):
        t0 = self.t0
        self.claude(t0, 30)
        self.claude(t0 + 40 * MIN, 5, "p1", "personal")
        self.turn(t0 + 5 * MIN, 10, waits=[(t0 + 6 * MIN, t0 + 8 * MIN)])
        self.turn(t0 + 60 * MIN, 1, "s1", agent="acp:server-lab", name="Lab models (OpenCode)")
        self.turn(t0 - 48 * 60 * MIN, 9, "k1", agent="acp:kimi", name="Kimi Code")   # (another day)
        parts = [{"id": "claude", "name": "Claude", "workedMs": 35 * MIN, "prompts": 2},
                 {"id": GEMINI, "name": "Gemini CLI", "workedMs": 8 * MIN, "prompts": 1},
                 {"id": "acp:server-lab", "name": "Lab models (OpenCode)", "workedMs": MIN, "prompts": 1}]
        self.assertEqual(self.main("--agents", "--span", "day")["agents"], parts)
        one = self.main("--agents", "--span", "day", "--account", "acp:server-lab")
        self.assertEqual((one["agents"], one["sum"]["workedMs"]), (parts, MIN))
        self.assertEqual(self.main("--agents", "--span", "day", "--account", self.ids()["work"])["agents"], parts)
        self.assertNotIn("agents", self.main("--span", "day"))   # (a widget without the others)

    def test_a_short_chat_of_another_agent_is_listed_beside_long_ones(self):
        t0 = self.t0
        for n in range(10):
            self.claude(t0 + 20 * n * MIN, 10 + n, "c%d" % n, folder="/w/p%d" % n)
            self.claude(t0 + 20 * n * MIN + 1, 10 + n, "a%d" % n)
        self.turn(t0, 1)
        self.turn(t0, 2, "g2")
        self.turn(t0, 1, "s1", agent="acp:server-lab", name="Lab models (OpenCode)", cwd="/w/small")
        r = self.main("--agents", "--span", "day")
        app = next(p for p in r["projects"] if p["name"] == "app")
        self.assertEqual([c.get("agent") for c in app["chats"]], [None] * week.TOP_DAY_CHATS + [GEMINI])
        self.assertEqual((app["chats"][-1]["chatId"], app["chatCount"]), ("g2", 12))   # (its longest)
        self.assertEqual([p["name"] for p in r["projects"]][week.TOP_PROJECTS:], ["small"])
        self.assertEqual([c.get("agent") for c in r["days"][0]["chats"]][week.TOP_DAY_CHATS:], [GEMINI, "acp:server-lab"])

    def test_a_turn_over_midnight_and_a_pause(self):
        midnight = int(datetime(2026, 10, 24).timestamp() * 1000)
        self.turn(midnight - 10 * MIN, 60, pauses=[[midnight + 5 * MIN, midnight + 45 * MIN]])
        r = self.main("--agents")
        by_day = {d["day"]: d for d in r["days"]}
        self.assertEqual((by_day["2026-10-23"]["workedMs"], by_day["2026-10-24"]["workedMs"]), (10 * MIN, 10 * MIN))
        self.assertEqual((by_day["2026-10-23"]["prompts"], by_day["2026-10-24"]["prompts"], r["sum"]["waitMs"]), (1, 0, 0))

    def test_lines_that_arent_turns_are_skipped(self):
        self.turn(self.t0, 1)
        whole = self.log.read_text()
        with open(self.log, "a") as f:
            f.write('not json\n{"v":2,"agent":"acp:gemini"}\n[1]\n' + whole.replace(GEMINI, "claude") + whole.replace('"start":', '"start":"x","s":')
                    + whole.replace('"waits":[]', '"waits":[[1],"x",null]') + whole[:60] + whole + whole[:80])
        r = self.main("--agents")
        self.assertEqual(r["sum"]["turns"], 1)  # (the same turn three times: a chat's turn counts once)
        self.turn(self.t0 + 5 * MIN, 1)  # (glued to the cut line before it)
        self.assertEqual(self.main("--agents")["sum"]["turns"], 2)

    def test_claude_code_run_through_acp_counts_once(self):
        # (its adapter's chat is a Claude chat, of the same id: its transcript has the turn, and what it used)
        claude_acp = "acp:claude-acp"
        self.claude(self.t0, 10)
        alone = self.main("--span", "day")
        self.turn(self.t0, 10, "chat-a", agent=claude_acp, name="Claude Agent")
        r = self.main("--agents", "--span", "day")
        self.assertEqual((r["sum"], r["othersIn"], r["claudeIn"]), (alone["sum"], False, True))
        self.assertEqual(self.main("--agents", "--span", "day", "--account", claude_acp)["sum"], alone["sum"])
        self.turn(self.t0 + 20 * MIN, 5, "chat-gone", agent=claude_acp, name="Claude Agent")  # (one no account here has)
        r = self.main("--agents", "--span", "day")
        self.assertEqual((r["sum"]["workedMs"], r["othersIn"]), (15 * MIN, True))

    def test_a_clock_that_was_wrong_for_a_while(self):
        # (a turn that ended before it began, one of next month, then the clock was right again)
        self.turn(self.t0 + 30 * DAY, 1)
        self.turn(self.t0, -5)
        self.turn(self.t0, 10)
        for args in (["--span", "day"], [], ["--span", "all"]):
            r = self.main("--agents", *args)
            self.assertEqual((r["sum"]["turns"], r["sum"]["workedMs"], r["othersFrom"]), (1, 10 * MIN, "2026-10-24"))

    def test_only_the_end_of_a_huge_log_is_read(self):
        for n in range(20):
            self.turn(self.t0 + n * MIN, 1)
        with mock.patch.object(week, "TURNS_READ_MAX", self.log.stat().st_size // 2 - 1):
            self.assertEqual(self.main("--agents")["sum"]["turns"], 9)

    def test_the_agents_own_turn_has_no_prompt_of_yours(self):
        self.turn(self.t0, 1, asked=False)
        r = self.main("--agents")
        self.assertEqual((r["sum"]["turns"], r["sum"]["prompts"]), (1, 0))

    def test_what_came_before_the_others_counted_isnt_compared(self):
        for n in (0, 1, 8, 9, 20):
            self.claude(self.t0 - n * DAY, 10, "chat-%d" % n)
        before = self.main()
        self.turn(self.t0, 10)
        r = self.main("--agents")
        self.assertIsNone(r["previous"]["workedMs"])
        self.assertIsNone(r["previous"]["youMs"])
        self.assertEqual(r["previous"]["cost"], before["previous"]["cost"])
        self.assertIsNone(r["trend"][-2]["workedMs"])
        self.assertIsNotNone(r["trend"][-1]["workedMs"])

    def test_without_agents_the_answer_is_as_before(self):
        self.claude(self.t0, 10)
        args = ["--span", "day"]
        before = self.main(*args)
        self.turn(self.t0, 10)
        self.assertEqual(json.dumps(self.main(*args)), json.dumps(before))
        self.assertFalse({"othersFrom", "othersIn", "claudeIn"} & set(before))


class FilterTests(Agents):
    def setUp(self):
        super().setUp()
        t0 = self.t0
        self.claude(t0, 1, "w1", "work")
        self.claude(t0 + 60 * MIN, 2, "p1", "personal")
        self.turn(t0 + 120 * MIN, 4, "g1")
        self.turn(t0 + 180 * MIN, 8, "s1", agent="acp:server-lab", name="Lab models (OpenCode)")
        self.turn(t0 + 240 * MIN, 16, "g1", machine="lab", cwd="/srv/app/sub")
        self.turn(t0 + 300 * MIN, 32, "g2", machine="gone")
        self.hosts = {"lab": {}, "docker:web@lab": {}}

    def worked(self, *args):
        r = self.main("--agents", *args, hosts=self.hosts)
        self.assertTrue(r["ok"], r)
        return r["sum"]["workedMs"] // MIN

    def test_the_machines_shown(self):
        self.assertEqual(self.worked(), 1 + 2 + 4 + 8 + 16)  # (never one that isn't shown)
        self.assertEqual(self.worked("--not-here"), 16)
        self.assertEqual(self.worked("--machine", "here"), 15)
        self.assertEqual(self.worked("--machine", "lab"), 16)
        self.assertEqual(self.worked("--machine", "lab", "--machine", "here", "--machine", "other"), 31)

    def test_several_accounts(self):
        ids = self.ids()
        self.assertEqual(self.worked("--account", ids["work"], "--account", GEMINI), 1 + 4 + 16)
        self.assertEqual(self.worked("--account", ids["work"], "--account", ids["personal"]), 3)
        self.assertEqual(self.worked("--account", "acp:server-lab"), 8)
        r = self.main("--agents", "--account", GEMINI, hosts=self.hosts)
        self.assertEqual((r["claudeIn"], r["planUse"], r["sum"]["cost"], r["account"]), (False, [], None, GEMINI))

    def test_a_hosts_folder_is_the_project_that_hosts_chats_have_it_in(self):
        chat = {"profiles": [], "accounts": [], "folder": "/srv/app/sub", "project": "/srv/app", "name": "x", "turns": [], "prompts": [self.t0],
                "limits": [], "limitResets": {}, "hours": {}, "startTokens": None, "recaps": [], "nextPrompt": None, "review": None}
        self.hosts["lab"] = {"chats": {"c": chat}}
        r = self.main("--agents", "--machine", "lab", hosts=self.hosts)
        self.assertEqual([p["folder"] for p in r["projects"]], ["/srv/app"])


class KeptTests(Agents):
    def lines(self):
        return self.log.read_text().count("\n")

    def test_history_off_and_delete_without_claude(self):
        for name in ("work", "personal"):
            shutil.rmtree(str(self.home / (".claude-" + name)))
        self.turn(self.now - 40 * DAY, 1)
        self.turn(self.now - 5 * DAY, 1)
        self.assertFalse(self.main("--history-status")["claude"])
        self.assertEqual(self.main("--history", "off")["message"],
                         "The Recap no longer keeps history. It counts the last 30 days of your agents' turns (deleted: 1 turn)")
        self.assertEqual(self.main("--forget")["message"],
                         "The saved history is deleted, and so are your agents' turns. The Recap starts again with your agents' next turn")

    def test_history_off_and_delete(self):
        self.claude(self.now - 5 * DAY, 1)
        self.turn(self.now - 60 * DAY, 1)
        self.turn(self.now - 40 * DAY, 1)
        self.turn(self.now - 5 * DAY, 1)
        status = self.main("--history-status")
        self.assertEqual((status["agentTurns"], status["oldAgentTurns"], status["claude"]), (3, 2, True))
        self.assertEqual(self.main("--history", "off")["message"],
                         "The Recap no longer keeps history. It counts Claude Code's chats still on this computer, and the last 30 days of "
                         "other agents (deleted: 2 turns of agents other than Claude)")
        self.assertEqual(self.lines(), 1)
        self.turn(self.now, 1)
        with mock.patch.object(week.time, "time", lambda: self.now / 1000 + 29 * 86400):
            self.main("--agents")
        self.assertEqual(self.lines(), 1)
        self.assertEqual(self.log.stat().st_mode & 0o777, 0o600)
        self.assertEqual(self.main("--forget")["message"], "The saved history is deleted, and so are the turns of agents other than Claude. "
                                                           "The Recap starts again from Claude Code's chats still on this computer")
        self.assertFalse(self.log.exists())

    def test_a_log_another_run_wrote_meanwhile_is_left_alone(self):
        # (two runs with the history off at once: the second one, which read the file the first replaced, would take out
        # what was added since)
        self.turn(self.now - 40 * DAY, 1)
        same_file, raced = week.same_file, []

        def after_another_run(f, path):
            if not raced:
                raced.append(True)
                self.assertEqual(week.forget_old_turns(self.log, self.now), 1)
                self.turn(self.now, 1)
            return same_file(f, path)

        with mock.patch.object(week, "same_file", after_another_run):
            self.assertEqual(week.forget_old_turns(self.log, self.now), 0)
        self.assertEqual(self.lines(), 1)

    def test_monday(self):
        self.claude(self.t0, 1)
        self.turn(self.t0, 9)
        for args, worked, others in ((["--agents"], 10, True), ([], 1, None)):
            with mock.patch.object(week, "monday_due", lambda *a: "2026-W43"):
                r = self.main("--monday-recap", *args)
            self.assertEqual((r["workedMs"], r.get("others")), (worked * MIN, others))

    def test_a_year_of_heavy_use_is_read_quickly(self):
        self.log.parent.mkdir(parents=True)
        year = self.now - 365 * DAY
        self.log.write_text("".join(tw.line({"v": 1, "machine": "", "agent": GEMINI, "name": "Gemini CLI", "chat": "c%d" % (n // 9), "title": "Fix the login " * 4,
                                             "cwd": "/w/app", "start": year + n * 860_000, "end": year + n * 860_000 + 500_000,
                                             "waits": [[year + n * 860_000 + 1000, year + n * 860_000 + 9000]], "stop": "end_turn"}) for n in range(36_500)))
        for since in (self.now - 35 * DAY, 0):
            took = min(self.read(since) for _ in range(3))
            self.assertLess(took, 2.0)  # (of the processor, not by the clock: a test machine is slow, and busy with other things)

    def read(self, since):
        at = time.process_time()
        week.agent_turns(self.log, since, self.now)
        return time.process_time() - at


if __name__ == "__main__":
    unittest.main()
