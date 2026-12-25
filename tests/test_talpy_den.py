import claude_guard  # noqa: F401  (first: no test runs the real claude)
import contextlib
import errno
import importlib.util
import io
import json
import ast
import os
import re
import shutil
import stat
import subprocess
import sys
import tempfile
import time
import unittest
from datetime import date, datetime, timedelta, timezone
from pathlib import Path
from unittest import mock

sys.dont_write_bytecode = True  # keep __pycache__ out of the plasmoid package
ROOT = Path(__file__).resolve().parent.parent
spec = importlib.util.spec_from_file_location("talpy_den", ROOT / "package/contents/code/talpy_den.py")
td = importlib.util.module_from_spec(spec)
spec.loader.exec_module(td)
import whole_answers  # noqa: E402

PID = os.getpid()
PROC_START = td.proc_start_time(PID)
DEAD_PID = 4194304 + 4242  # above the kernel's pid_max ceiling


def write(path, data):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(data if isinstance(data, str) else json.dumps(data))


def iso(ts):
    return datetime.fromtimestamp(ts, timezone.utc).isoformat().replace("+00:00", "Z")


# (tool, input, what tool_intent says): live_hook.intent says the same (test_live)
INTENT_CASES = [
    ("Bash", {"command": "sed -n 1,25p CHANGELOG.md", "description": "Read the top of both CHANGELOG.md files"},
     "Reading the top of both CHANGELOG.md files"),
    ("Bash", {"command": "npm test", "description": "Run the tests"}, "Running the tests"),
    ("Bash", {"command": "git status", "description": "Git status"}, "Git status"),
    ("Bash", {"command": "x", "description": "Running tests"}, "Running tests"),
    ("Bash", {"command": "pytest -x tests/\necho"}, "Running pytest -x tests/ echo"),
    ("Bash", {"command": "x", "description": "Run " + "y" * 200}, "Running " + "y" * 81 + "…"),
    ("Read", {"file_path": "/a/b/week.py"}, "Reading week.py"),
    ("Edit", {"file_path": "/a/CHANGELOG.md"}, "Editing CHANGELOG.md"),
    ("Write", {"file_path": "/a/new.ts"}, "Writing new.ts"),
    ("NotebookEdit", {"notebook_path": "/a/n.ipynb"}, "Editing notebook n.ipynb"),
    ("Glob", {"pattern": "**/*.qml"}, "Finding **/*.qml"),
    ("Grep", {"pattern": "tipChatAct"}, "Searching for tipChatAct"),
    ("WebFetch", {"url": "https://x.org/a"}, "Fetching https://x.org/a"),
    ("WebSearch", {"query": "qt listview"}, "Searching the web for qt listview"),
    ("Agent", {"description": "Explore the auth code"}, "Exploring the auth code"),
    ("Monitor", {"description": "Wait for the build"}, "Waiting for the build"),
    ("mcp__github__create_issue", {}, "github: create_issue"),
    ("TodoWrite", {"todos": []}, "TodoWrite"),
]


def session(sid, **kw):
    return {"pid": PID, "procStart": PROC_START, "sessionId": sid, "cwd": "/tmp/proj-" + sid,
            "kind": "interactive", "status": "idle", "statusUpdatedAt": 1000, **kw}


def vscode_link_params(link):
    """What the extension that handles a vscode:// link gets: VS Code decodes
    the query once (its URI.parse), then the extension's URLSearchParams does."""
    import re
    from urllib.parse import unquote, unquote_plus
    query = re.sub(r"(%[0-9A-Za-z]{2})+", lambda m: unquote(m.group(0)), link.partition("?")[2])
    return {unquote_plus(k): unquote_plus(v) for k, _, v in (p.partition("=") for p in query.split("&") if p)}


def assistant(msg_id, ts, output, model="claude-opus-5-5"):
    return json.dumps({"type": "assistant", "timestamp": iso(ts), "requestId": "req_" + msg_id,
                       "message": {"id": msg_id, "model": model, "usage": {
                           "input_tokens": 2, "output_tokens": output,
                           "cache_read_input_tokens": 100, "cache_creation_input_tokens": 10}}})


class Fixture(unittest.TestCase):
    def setUp(self):
        whole_answers.watch(self, td)
        self.tmp = tempfile.TemporaryDirectory()
        self.home = Path(self.tmp.name) / "home"
        self.cache = Path(self.tmp.name) / "cache"
        self.now = time.time()
        h = self.home
        # ~/.claude: default dir whose .claude.json lacks the account (Claude
        # Code keeps it in ~/.claude.json for the default dir)
        write(h / ".claude/.claude.json", {"machineID": "x"})
        write(h / ".claude.json", {"oauthAccount": {"accountUuid": "acct-pro", "organizationType": "claude_pro"}})
        write(h / ".claude/sessions/1.json", session("vscode", entrypoint="claude-vscode", status="busy"))
        write(h / ".claude-work/sessions/9.json", session("spare", kind="bg", spare=True))
        # ~/.claude-personal: same account as ~/.claude
        write(h / ".claude-personal/.profile-name", "personal\n")
        write(h / ".claude-personal/.claude.json", {"oauthAccount": {"accountUuid": "acct-pro", "organizationType": "claude_pro"}})
        write(h / ".claude-personal/sessions/2.json", session("perso-idle", statusUpdatedAt=2000))
        # ~/.claude-work: Team account
        w = h / ".claude-work"
        write(w / ".profile-name", "work")
        write(w / ".claude.json", {"oauthAccount": {"accountUuid": "acct-team", "organizationType": "claude_team"}})
        write(w / "sessions/10.json", session("waiting", status="waiting", waitingFor="Bash"))
        write(w / "sessions/11.json", session("busy", status="busy"))
        write(w / "sessions/12.json", session("dead", pid=DEAD_PID))
        write(w / "sessions/13.json", session("reused", procStart="1"))
        write(w / "sessions/14.json", session("spare", spare=True))
        write(w / "sessions/15.json", session("parked", parkedJobId="job1"))
        write(w / "sessions/16.json", session("bgdone", kind="bg", jobId="job2"))
        write(w / "jobs/job2/state.json", {"state": "done", "detail": "All tests\n pass."})
        write(w / "sessions/17.json", session("bgworking", kind="bg", status="busy", jobId="job3"))
        write(w / "jobs/job3/state.json", {"state": "working", "detail": "old question"})
        # Real case: record still "blocked" from an answered question while busy
        write(w / "sessions/18.json", session("bgstale", kind="bg", status="busy", jobId="job4"))
        write(w / "jobs/job4/state.json", {"state": "blocked", "tempo": "active", "detail": "my last reply"})
        # Real case: background job waiting for a permission
        write(w / "sessions/19.json", session("bgperm", kind="bg", status="waiting",
                                              waitingFor="permission prompt", jobId="job5"))
        write(w / "jobs/job5/state.json", {"state": "blocked", "tempo": "blocked",
                                           "needs": "approve Write: /tmp/x", "detail": "my last reply"})
        # Interactive session with the user's own /effort dialog open
        write(w / "sessions/20.json", session("dialog", status="waiting", waitingFor="dialog open"))
        write(w / "sessions/notjson.json", "{broken")
        # Unrelated dir without sessions/projects is ignored
        (h / ".claude-backup").mkdir(parents=True)

    def tearDown(self):
        self.tmp.cleanup()

    def collect(self, **kw):
        return td.collect(self.home, self.cache, now=kw.pop("now", self.now), **kw)

    def group(self, result, name):
        return next(g for g in result["groups"] if g["name"] == name)


class SessionTests(Fixture):
    def test_groups_by_account(self):
        r = self.collect(with_tokens=False)
        self.assertEqual([(g["title"], g["profiles"]) for g in r["groups"]],
                         [("personal · Pro", ["main", "personal"]), ("work · Team", ["work"])])

    def test_lone_default_dir_named_after_account(self):
        h = Path(self.tmp.name) / "lone"
        write(h / ".claude/sessions/1.json", session("solo"))
        write(h / ".claude.json", {"oauthAccount": {"accountUuid": "a", "organizationType": "claude_max",
                                                     "displayName": "Ada"}})
        (h / ".claude-backup").mkdir()  # not a profile: no sessions/projects

        def title():
            groups = td.collect(h, self.cache, with_tokens=False, now=self.now)["groups"]
            return [(g["title"], g["profiles"]) for g in groups]
        self.assertEqual(title(), [("Ada · Max", ["Ada"])])
        write(h / ".claude.json", {"oauthAccount": {"accountUuid": "a", "organizationType": "claude_max"}})
        self.assertEqual(title(), [("Claude · Max", ["Claude"])])
        write(h / ".claude/.profile-name", "mine")
        self.assertEqual(title(), [("mine · Max", ["mine"])])

    def test_parked_and_finished_jobs_listed(self):
        w = self.home / ".claude-work"
        now = self.now
        write(w / "jobs/parkedq/state.json", {"state": "blocked", "tempo": "blocked", "needs": "Which DB should I use?",
                                               "name": "db choice", "cwd": "/w/db", "sessionId": "s-parked",
                                               "updatedAt": iso(now - 7200)})
        write(w / "jobs/finished/state.json", {"state": "done", "tempo": "idle", "detail": "Report written.",
                                                "intent": "write report", "cwd": "/w/r", "updatedAt": iso(now - 3600)})
        write(w / "jobs/ancient/state.json", {"state": "done", "tempo": "idle", "updatedAt": iso(now - 3 * 86400)})
        write(w / "sessions/30.json", session("daemon-proc", kind="daemon"))
        work = self.group(self.collect(with_tokens=False), "work")
        by_id = {s["sessionId"]: s for s in work["sessions"]}
        self.assertEqual((by_id["s-parked"]["state"], by_id["s-parked"]["detail"], by_id["s-parked"]["pid"]),
                         ("waiting", "Which DB should I use?", None))
        self.assertEqual(by_id["s-parked"]["name"], "db choice")
        self.assertEqual((by_id["finished"]["state"], by_id["finished"]["name"], by_id["finished"]["detail"]),
                         ("done", "write report", "Report written."))
        self.assertNotIn("ancient", by_id)
        self.assertNotIn("daemon-proc", by_id)
        self.assertNotIn("job4", by_id)  # live sessions' jobs aren't listed twice
        none = self.group(self.collect(with_tokens=False, keep_done_hours=0), "work")
        self.assertNotIn("finished", {s["sessionId"] for s in none["sessions"]})

    def test_a_background_chats_mode_is_its_jobs(self):
        # (Claude rewrites its job's options as its mode changes, Shift+Tab in it say; its transcript names it only
        # with your next message)
        w = self.home / ".claude-work"
        sid = "5e6f7a8b-1111-4222-8333-944455556666"
        write(w / f"projects/-w-db/{sid}.jsonl", json.dumps(
            {"type": "user", "permissionMode": "auto", "origin": {"kind": "human"}, "sessionId": sid, "cwd": "/w/db",
             "timestamp": iso(self.now - 60), "message": {"role": "user", "content": "Which DB?"}}) + "\n")
        job = {"state": "blocked", "tempo": "blocked", "needs": "Which DB should I use?", "cwd": "/w/db", "sessionId": sid,
               "updatedAt": iso(self.now - 60), "respawnFlags": ["--model", "haiku", "--permission-mode", "plan"]}
        write(w / f"jobs/{sid[:8]}/state.json", job)
        row = lambda: next(s for s in self.group(self.collect(with_tokens=False), "work")["sessions"] if s["sessionId"] == sid)
        self.assertEqual(row()["peek"]["mode"], "plan")
        write(w / f"jobs/{sid[:8]}/state.json", dict(job, respawnFlags=["--model", "haiku"]))
        self.assertEqual(row()["peek"]["mode"], "auto", "none saved: its transcript's")

    def test_finished_history_alone_is_not_running(self):
        for f in (self.home / ".claude-work/sessions").glob("*.json"):
            f.unlink()
        for f in (self.home / ".claude/sessions").glob("*.json"):
            f.unlink()
        for f in (self.home / ".claude-personal/sessions").glob("*.json"):
            f.unlink()
        for d in (self.home / ".claude-work/jobs").iterdir():
            write(d / "state.json", {"state": "done", "tempo": "idle", "updatedAt": iso(self.now - 60)})
        r = self.collect(with_tokens=False)
        self.assertEqual(r["counts"]["done"], 4)  # job2..job5
        self.assertEqual(r["overall"], "none")

    def test_no_raw_account_ids_in_output(self):
        r = self.collect(with_tokens=False)
        text = json.dumps(r)
        self.assertNotIn("acct-pro", text)
        self.assertNotIn("acct-team", text)
        self.assertEqual(len({g["id"] for g in r["groups"]}), 2)

    def test_what_a_working_background_chat_is_on_in_claudes_words(self):
        # Claude updates its job's detail while it works ("Checking which parts of the release run
        # finished"); a record that isn't "working" (still "blocked" with your last message) or
        # that hasn't changed for minutes says nothing about now
        w = self.home / ".claude-work"
        job = lambda state, ago: {"state": state, "tempo": "active", "detail": "tracing where  week 53\ngets lost",
                                  "updatedAt": iso(self.now - ago)}
        write(w / "jobs/job3/state.json", job("working", 30))
        write(w / "jobs/job4/state.json", job("blocked", 30))
        write(w / "sessions/21.json", session("bgquiet", kind="bg", status="busy", jobId="job6"))
        write(w / "jobs/job6/state.json", job("working", 4 * 60))
        rows = {s["sessionId"]: s for s in self.group(self.collect(with_tokens=False), "work")["sessions"]}
        self.assertEqual(rows["bgworking"]["workingOn"], "tracing where week 53 gets lost")
        self.assertEqual((rows["bgstale"]["workingOn"], rows["bgquiet"]["workingOn"]), ("", ""))
        self.assertEqual((rows["busy"]["workingOn"], rows["bgdone"]["workingOn"]), ("", ""))
        self.assertEqual(rows["bgworking"]["detail"], "")  # (detail stays what it needs or its result)

    def test_a_chat_at_work_only_on_its_background_work_says_its_turn_is_over(self):
        # A background chat whose turn ended with two commands and a subagent still running in the
        # background, and one in a terminal whose turn ended with a shell running: working, and
        # turnOver (a message for when the turn ends goes then); one whose turn goes on, or that asks
        # you, doesn't say so
        w = self.home / ".claude-work"
        write(w / "sessions/21.json", session("bgbackground", kind="bg", status="idle", jobId="job6"))
        write(w / "jobs/job6/state.json", {"state": "working", "tempo": "idle", "updatedAt": iso(self.now - 60),
                                           "inFlight": {"tasks": 3, "kinds": ["local_bash", "local_agent"]}})
        write(w / "sessions/22.json", session("shellafter", status="shell"))
        # "busy" while a background subagent works after its turn: its transcript says the turn ended
        # (a finished reply, nothing after it); one whose newest entry calls a tool is at work on its turn
        agents = {"state": "working", "tempo": "idle", "updatedAt": iso(self.now - 60),
                  "inFlight": {"tasks": 1, "kinds": ["local_agent"]}}
        ask = {"type": "user", "timestamp": iso(self.now - 90), "message": {"role": "user", "content": "rerun the checks"}}
        said = lambda stop, content: {"type": "assistant", "timestamp": iso(self.now - 80), "message": {
            "id": "m1", "role": "assistant", "stop_reason": stop, "content": content}}
        for sid, job, last in (("bgagents", "job7", said("end_turn", [{"type": "text", "text": "Two of three run."}])),
                               ("bgturn", "job8", said("tool_use", [{"type": "tool_use", "id": "t1", "name": "Agent",
                                                                     "input": {}}]))):
            write(w / f"sessions/{23 if sid == 'bgagents' else 24}.json", session(sid, kind="bg", status="busy", jobId=job))
            write(w / f"jobs/{job}/state.json", agents)
            write(w / f"projects/-tmp-proj-{sid}/{sid}.jsonl", json.dumps(ask) + "\n" + json.dumps(last) + "\n")
        rows = {s["sessionId"]: s for s in self.group(self.collect(with_tokens=False), "work")["sessions"]}
        for sid in ("bgbackground", "shellafter", "bgagents"):
            self.assertEqual(rows[sid]["state"], "working", sid)
            self.assertIs(rows[sid]["turnOver"], True, sid)
        for sid in ("bgturn", "busy", "bgworking", "bgstale", "bgperm", "waiting", "dialog", "bgdone"):
            self.assertIs(rows[sid]["turnOver"], False, sid)

    def test_cache_dir_is_private(self):
        self.cache.mkdir(mode=0o755)
        self.collect(with_tokens=False)
        self.assertEqual(self.cache.stat().st_mode & 0o777, 0o700)

    def test_session_states_and_filtering(self):
        r = self.collect(with_tokens=False)
        work = self.group(r, "work")
        states = {s["sessionId"]: s["state"] for s in work["sessions"]}
        self.assertEqual(states, {"waiting": "waiting", "busy": "working", "bgworking": "working", "bgdone": "done",
                                  "bgstale": "working", "bgperm": "waiting", "dialog": "idle"})
        # the ones that need you first (asking longest first), the others in the
        # order they started, the newest last (a row and its pet don't move
        # while the chat works, idles or finishes)
        rows = work["sessions"]
        asking = [s for s in rows if s["state"] == "waiting"]
        self.assertEqual(rows[:len(asking)], asking)
        self.assertEqual([s["since"] or 0 for s in asking], sorted(s["since"] or 0 for s in asking))
        started = [s.get("startedAt") or s["since"] or 0 for s in rows[len(asking):]]
        self.assertEqual(started, sorted(started))
        self.assertEqual({s["state"] for s in rows[:2]}, {"waiting"})
        by_id = {s["sessionId"]: s for s in work["sessions"]}
        self.assertEqual((by_id["waiting"]["waitingFor"], by_id["waiting"]["reason"]), ("Bash", "Bash"))
        self.assertEqual((by_id["bgperm"]["reason"], by_id["bgperm"]["detail"]), ("permission", "approve Write: /tmp/x"))
        self.assertEqual((by_id["dialog"]["reason"], by_id["dialog"]["waitingFor"]), ("", "dialog open"))
        self.assertEqual(by_id["bgdone"]["detail"], "All tests pass.")
        self.assertEqual(by_id["bgworking"]["detail"], "")
        self.assertEqual(by_id["bgstale"]["detail"], "")
        self.assertEqual(r["counts"], {"waiting": 2, "working": 4, "idle": 2, "done": 1})
        self.assertEqual(r["overall"], "waiting")
        self.assertEqual(r["errors"], [])

    def test_rows_have_unique_keys(self):
        write(self.home / ".claude-personal/sessions/40.json", session("busy", status="idle"))   # same id twice
        r = self.collect(with_tokens=False)
        keys = [s["key"] for g in r["groups"] for s in g["sessions"]]
        self.assertEqual(len(keys), len(set(keys)))
        self.assertIn(".claude-personal/busy/live", keys)
        self.assertIn(".claude-work/busy/live", keys)

    def test_a_session_files_odd_words_are_none(self):
        # (one chat's name that's a number made a host's whole answer unreadable)
        write(self.home / ".claude-work/sessions/41.json", session("odd", status="waiting", name=5, entrypoint=["cli"], waitingFor={}))
        row, = [s for g in self.collect(with_tokens=False)["groups"] for s in g["sessions"] if s["sessionId"] == "odd"]
        self.assertEqual([row[k] for k in ("name", "entrypoint", "waitingFor", "reason", "state")], [os.path.basename(row["cwd"]) or "odd", "", "", "", "waiting"])

    def test_overall_without_waiting(self):
        os.remove(self.home / ".claude-work/sessions/10.json")
        os.remove(self.home / ".claude-work/sessions/19.json")
        os.remove(self.home / ".claude-work/jobs/job5/state.json")  # else it's parked, still waiting
        self.assertEqual(self.collect(with_tokens=False)["overall"], "working")

    def test_liveness(self):
        self.assertTrue(td.is_alive({"pid": PID, "procStart": PROC_START}))
        self.assertTrue(td.is_alive({"pid": PID}))
        self.assertFalse(td.is_alive({"pid": PID, "procStart": "1"}))
        self.assertFalse(td.is_alive({"pid": DEAD_PID}))
        self.assertFalse(td.is_alive({"pid": "12"}))

    def test_what_may_run(self):
        # (with /proc: exactly what runs; without it, a Mac, whatever has the process's number)
        reused = {"pid": PID, "procStart": "1"}
        self.assertEqual([td.may_run(e) for e in ({"pid": PID, "procStart": PROC_START}, reused, {"pid": DEAD_PID})], [True, False, False])
        with mock.patch.object(td, "no_proc", return_value=True), mock.patch.object(td, "proc_stat", return_value=None):
            self.assertFalse(td.is_alive(reused))
            self.assertEqual([td.may_run(e) for e in (reused, {"pid": DEAD_PID}, {"pid": "12"}, {"pid": 0}, {"pid": 10 ** 30}, {})],
                             [True, False, False, False, False, False])

    def test_short_path(self):
        self.assertEqual(td.short_path("/h/u", "/h/u"), "~")
        self.assertEqual(td.short_path("/h/u/repos/x", "/h/u"), "~/repos/x")
        self.assertEqual(td.short_path("/h/u/a/b/c/d", "/h/u"), "…/c/d")


class StateMappingTests(unittest.TestCase):
    """Cases seen on real sessions; expectations follow Claude Code 2.1."""

    def state(self, entry, job=None):
        return td.session_state(entry, job)

    def test_interactive(self):
        self.assertEqual(self.state({"status": "busy"}), "working")
        self.assertEqual(self.state({"status": "idle"}), "idle")
        self.assertEqual(self.state({"status": "shell"}), "working")  # background shell after the turn
        self.assertEqual(self.state({"status": "waiting", "waitingFor": "permission prompt"}), "waiting")
        self.assertEqual(self.state({"status": "waiting", "waitingFor": "input needed"}), "waiting")
        self.assertEqual(self.state({"status": "waiting"}), "waiting")

    def test_own_dialog_is_not_waiting(self):
        # /effort, /model, ... opened by the user
        self.assertEqual(self.state({"status": "waiting", "waitingFor": "dialog open"}), "idle")

    def test_background_job_live_status_beats_stale_record(self):
        # job record still says blocked after the user answered; session is busy
        self.assertEqual(self.state({"status": "busy"}, {"state": "blocked", "tempo": "active"}), "working")
        self.assertEqual(self.state({"status": "idle"}, {"state": "blocked", "tempo": "active"}), "working")

    def test_background_job_needs_input(self):
        self.assertEqual(self.state({"status": "waiting", "waitingFor": "permission prompt"},
                                    {"state": "blocked", "tempo": "blocked"}), "waiting")
        self.assertEqual(self.state({"status": "idle"}, {"state": "blocked", "tempo": "blocked"}), "waiting")

    def test_background_job_not_started(self):
        # dispatched from the agent view without a prompt
        job = {"state": "blocked", "tempo": "blocked", "needs": td.NOT_STARTED}
        self.assertEqual(self.state({"status": "idle"}, job), "idle")

    def test_background_job_finished(self):
        self.assertEqual(self.state({"status": "idle"}, {"state": "done", "tempo": "idle"}), "done")
        self.assertEqual(self.state({"status": "idle"}, {"state": "failed", "tempo": "idle"}), "done")
        self.assertEqual(self.state({"status": "idle"}, {"state": "done", "tempo": "active"}), "working")
        self.assertEqual(self.state({"status": "idle"}, {"state": "done", "tempo": "idle", "routine": {}}), "working")

    def test_background_turn_over_but_record_says_working(self):
        # Stopped (while it thought: nothing written; mid-reply: "[Request interrupted by user]"), or a
        # turn whose summary says it goes on: the state stays "working", the tempo went idle
        idle = {"status": "idle"}
        self.assertEqual(self.state(idle, {"state": "working", "tempo": "idle", "inFlight": {"tasks": 0, "queued": 0}}), "idle")
        self.assertEqual(self.state(idle, {"state": "working", "tempo": "idle", "inFlight": {"tasks": 0, "queued": 1}}), "idle")
        self.assertEqual(self.state(idle, {"state": "working", "tempo": "idle"}), "idle")
        self.assertEqual(self.state(idle, {"state": "blocked", "tempo": "idle"}), "idle")

    def test_background_still_at_work_with_an_idle_tempo_or_status(self):
        idle = {"status": "idle"}
        self.assertEqual(self.state(idle, {"state": "working", "tempo": "active"}), "working")  # start-up, a wake
        self.assertEqual(self.state({"status": "busy"}, {"state": "working", "tempo": "idle"}), "working")  # Stop hooks
        self.assertEqual(self.state({"status": "shell"}, {"state": "working", "tempo": "idle",
                                                          "inFlight": {"tasks": 1, "kinds": ["monitor"]}}), "working")
        self.assertEqual(self.state(idle, {"state": "working"}), "working")  # no tempo: an older Claude Code
        self.assertEqual(self.state(idle, {"state": "working", "tempo": "idle", "routine": {}}), "working")
        # a background task just ended: idle for 15-100 ms before its notification wakes the session
        self.assertEqual(self.state(idle, {"state": "working", "tempo": "idle",
                                           "inFlight": {"tasks": 1, "queued": 0, "kinds": ["local_bash"]}}), "working")

    def test_its_turn_is_over_while_only_its_background_work_goes_on(self):
        # Claude's own turn is over (a message goes in at its prompt, as in a terminal), though the
        # chat counts as at work. Claude Code 2.1.330 writes "busy" while a turn runs and also while
        # a background subagent works after it (MY(): isLoading || delegatedActive), "shell" when
        # it's idle but a background shell runs: so a shell, or an idle session whose job has tasks
        # in flight, says so itself, and "busy" says so only with its transcript (ended: the newest
        # entry of the main thread ends the turn)
        over = td.turn_over
        idle, busy = {"status": "idle"}, {"status": "busy"}
        tasks = {"state": "working", "tempo": "idle", "inFlight": {"tasks": 3, "kinds": ["local_bash", "local_agent"]}}
        agents = {"state": "working", "tempo": "idle", "inFlight": {"tasks": 1, "kinds": ["local_agent"]}}
        self.assertTrue(over({"status": "shell"}))
        self.assertTrue(over({"status": "shell"}, tasks))
        self.assertTrue(over(idle, tasks))
        self.assertTrue(over(idle, {"state": "done", "tempo": "idle", "routine": {}}))
        self.assertTrue(over(idle, {"state": "working", "inFlight": {"tasks": 1}}))   # (no tempo: an older Claude Code)
        self.assertTrue(over(busy, agents, ended=True))   # (a subagent at work after its turn)
        self.assertTrue(over(busy, ended=True))
        self.assertTrue(over(idle, dict(tasks, tempo="active"), ended=True))   # (its last words read as at work)
        # its turn goes on (or its Stop hooks), it asks you, it was just woken (tempo active, its
        # transcript not ended), or it's idle or done: nothing to tell
        self.assertFalse(over(busy))
        self.assertFalse(over(busy, agents))
        self.assertFalse(over(idle, dict(tasks, tempo="active")))
        self.assertFalse(over({"status": "waiting", "waitingFor": "permission prompt"}, tasks, ended=True))
        self.assertFalse(over(idle, dict(tasks, tempo="blocked"), ended=True))
        self.assertFalse(over({"status": "waiting", "waitingFor": "dialog open"}, tasks, ended=True))
        self.assertFalse(over(idle, ended=True))
        self.assertFalse(over(idle, dict(tasks, inFlight={"tasks": 0}), ended=True))
        self.assertFalse(over(idle, {"state": "done", "tempo": "idle"}, ended=True))

    def test_whether_the_newest_entry_ends_claudes_turn(self):
        # turns.TurnSoFar.over's rule, on the newest entry of the main thread: a finished reply with no
        # tool call, an API error or Claude Code's stand-in reply, your interruption; not a reply that
        # calls a tool or is still streaming, a tool's result, a prompt or a task's notification
        ended = td.turn_ended
        reply = lambda stop, content=None: {"type": "assistant", "message": {
            "stop_reason": stop, "content": content or [{"type": "text", "text": "Done."}]}}
        user = lambda content: {"type": "user", "message": {"role": "user", "content": content}}
        self.assertTrue(ended(reply("end_turn")))
        self.assertTrue(ended(reply("stop_sequence")))
        self.assertTrue(ended(dict(reply("stop_sequence"), isApiErrorMessage=True)))
        self.assertTrue(ended(user([{"type": "text", "text": "[Request interrupted by user]"}])))
        self.assertFalse(ended(reply(None)))
        self.assertFalse(ended(reply("tool_use", [{"type": "tool_use", "id": "t1", "name": "Bash", "input": {}}])))
        self.assertFalse(ended(reply("end_turn", [{"type": "tool_use", "id": "t1", "name": "Agent", "input": {}}])))
        self.assertFalse(ended(user("go on")))
        self.assertFalse(ended(user("<task-notification><task-id>b1</task-id></task-notification>")))
        self.assertFalse(ended(user([{"type": "tool_result", "tool_use_id": "t1", "content": "ok"}])))
        self.assertFalse(ended(None))
        # a finished local command (/compact, /model …): its output is the newest entry, and no turn runs
        self.assertTrue(ended(user("<local-command-stdout>Compacted. ctrl+o to see full summary</local-command-stdout>")))
        self.assertFalse(ended(dict(user("This session is being continued from a previous conversation…"),
                                    isCompactSummary=True)))   # (Claude compacting mid-turn goes on)

    def test_what_runs_in_the_background_ending_the_chat_would_end(self):
        # a shell, its job's tasks in flight or fan, a recurring job; and "busy" with a transcript that
        # says its turn ended: a delegated task works then (a subagent, or a remote agent, which
        # Claude Code 2.1.330's inFlight leaves out: sK's m() filters remote_agent)
        runs = td.runs_in_background
        self.assertTrue(runs({"status": "shell"}))
        self.assertTrue(runs({"status": "idle"}, {"inFlight": {"tasks": 1}}))
        self.assertTrue(runs({"status": "busy"}, {"fan": [{"id": "b1", "kind": "shell"}]}))
        self.assertTrue(runs({"status": "idle"}, {"state": "done", "tempo": "idle", "routine": {}}))
        self.assertTrue(runs({"status": "busy"}, {"inFlight": {"tasks": 0}}, ended=True))
        self.assertTrue(runs({"status": "busy"}, ended=True))
        self.assertFalse(runs({"status": "busy"}, {"inFlight": {"tasks": 0}}))
        self.assertFalse(runs({"status": "busy"}, {"fan": [{"id": "b1", "kind": "shell", "doneAt": 5}]}))
        self.assertFalse(runs({"status": "idle"}, ended=True))
        self.assertFalse(runs({"status": "idle"}))


class TranscriptTurnEndedTests(unittest.TestCase):
    """transcript_turn_ended: the newest entry of a transcript's main thread, whatever comes after the
    final reply that isn't one (a subagent's, a queue operation, a local command's output)."""

    def ended(self, *entries):
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "chat.jsonl"
            path.write_text("".join(json.dumps(e) + "\n" for e in entries))
            return td.transcript_turn_ended(path)

    def test_what_comes_after_the_final_reply(self):
        ask = {"type": "user", "message": {"role": "user", "content": "rerun the checks"}}
        done = {"type": "assistant", "message": {"id": "m1", "role": "assistant", "stop_reason": "end_turn",
                                                 "content": [{"type": "text", "text": "Started them."}]}}
        self.assertTrue(self.ended(ask, done))
        # a subagent's step (in the chat's own file for an older Claude Code): not the main thread
        side = {"type": "assistant", "isSidechain": True, "message": {"id": "s1", "role": "assistant", "stop_reason": None,
                "content": [{"type": "tool_use", "id": "t1", "name": "Bash", "input": {}}]}}
        self.assertTrue(self.ended(ask, done, side))
        # a queue operation (a notification queued): not a message; its turn writes its prompt once it starts
        queued = {"type": "queue-operation", "operation": "enqueue",
                  "content": "<task-notification><task-id>a1</task-id></task-notification>"}
        self.assertTrue(self.ended(ask, done, queued))
        self.assertFalse(self.ended(ask, done, queued, {"type": "user", "message": {
            "role": "user", "content": "<task-notification><task-id>a1</task-id></task-notification>"}}))
        # a local command run after it (/compact, /model): its output is the newest entry, and no turn runs
        command = [{"type": "user", "isMeta": True, "message": {"role": "user", "content": "<local-command-caveat>…</local-command-caveat>"}},
                   {"type": "user", "message": {"role": "user", "content": "<command-name>/model</command-name>"}},
                   {"type": "user", "message": {"role": "user", "content": "<local-command-stdout>Set model to Opus</local-command-stdout>"}}]
        self.assertTrue(self.ended(ask, done, *command))
        self.assertFalse(self.ended(ask, done, *command[:2]))   # (its output not in yet)
        self.assertFalse(self.ended(ask))
        self.assertFalse(self.ended())


class ParkedJobTests(unittest.TestCase):
    """Job records whose session process is gone (`claude agents --all`)."""

    NOW = 1_800_000_000_000
    DAY = 24 * 3600_000

    def parked(self, job, present=False, keep=DAY):
        return td.parked_job_state(job, present, self.NOW, keep)

    def iso(self, ms_ago):
        return iso((self.NOW - ms_ago) / 1000)

    def test_blocked_job_still_needs_you(self):
        job = {"state": "blocked", "tempo": "blocked", "needs": "approve Bash", "updatedAt": self.iso(9 * self.DAY)}
        self.assertEqual(self.parked(job), ("waiting", ""))

    def test_finished_jobs_kept_for_a_day(self):
        self.assertEqual(self.parked({"state": "done", "tempo": "idle", "updatedAt": self.iso(3600_000)}), ("done", ""))
        self.assertEqual(self.parked({"state": "failed", "tempo": "idle", "updatedAt": self.iso(60_000)}), ("done", "failed"))
        self.assertIsNone(self.parked({"state": "done", "tempo": "idle", "updatedAt": self.iso(25 * 3600_000)}))
        self.assertIsNone(self.parked({"state": "done", "tempo": "idle", "updatedAt": self.iso(60_000)}, keep=0))

    def test_died_mid_task(self):
        job = {"state": "working", "tempo": "active", "createdAt": self.iso(600_000), "updatedAt": self.iso(300_000)}
        self.assertEqual(self.parked(job), ("done", "failed"))
        self.assertEqual(self.parked(job, present=True), ("working", ""))  # daemon still has it
        self.assertIsNone(self.parked(job, keep=0))
        fresh = {**job, "createdAt": self.iso(1000)}
        self.assertEqual(self.parked(fresh), ("working", ""))  # just dispatched

    def test_killed(self):
        # Claude's service starts it again by itself, some 10 s later: one that was at rest is done all along, one in
        # the middle of a turn at work, or failed when it never came up again
        for state, tempo in (("crashed", "idle"), ("resuming", "active")):
            job = {"state": state, "tempo": tempo, "createdAt": self.iso(600_000), "updatedAt": self.iso(9000)}
            old = {**job, "updatedAt": self.iso(300_000)}
            said = [td.parked_job_state(j, False, self.NOW, self.DAY, lambda: cut) for j in (job, old) for cut in (False, True)]
            self.assertEqual(said, [("done", ""), ("working", ""), ("done", ""), ("done", "failed")])

    def test_started_again_before_its_process_is_there(self):
        # a chat that failed, started again: at work, not failed once more; one that never came up is
        job = {"state": "starting", "tempo": "active", "createdAt": self.iso(600_000), "updatedAt": self.iso(3000)}
        self.assertEqual(self.parked(job), ("working", ""))
        self.assertEqual(self.parked({**job, "tempo": "idle"}), ("working", ""))
        self.assertEqual(self.parked({**job, "updatedAt": self.iso(300_000)}), ("done", "failed"))

    def test_answered_then_died(self):
        # state "blocked" is stale once you answered (tempo "active" again)
        job = {"state": "blocked", "tempo": "active", "needs": "Which database?",
               "createdAt": self.iso(600_000), "updatedAt": self.iso(300_000)}
        self.assertEqual(self.parked(job), ("done", "failed"))
        self.assertIsNone(self.parked({**job, "updatedAt": self.iso(30 * self.DAY)}))
        self.assertEqual(self.parked(job, present=True), ("working", ""))

    def test_turn_over_then_retired(self):
        # stopped (or its summary said it goes on), then the service let its process go: settled
        job = {"state": "working", "tempo": "idle", "createdAt": self.iso(600_000), "updatedAt": self.iso(300_000)}
        self.assertEqual(self.parked(job), ("done", ""))
        self.assertIsNone(self.parked(job, keep=0))
        self.assertEqual(self.parked(job, present=True), ("working", ""))

    def test_not_started_hidden(self):
        self.assertIsNone(self.parked({"state": "blocked", "tempo": "blocked", "needs": td.NOT_STARTED}))


class LimitTests(Fixture):
    def test_a_fetch_under_any_folder_of_the_account_says_its_on_its_way(self):
        # (~/.claude and ~/.claude-personal are one account: the fetch is claimed under the one that fetches)
        write(self.cache / "usage-check.json", {"started": {str((self.home / ".claude-personal").resolve()): 1234}})
        g = next(g for g in self.collect(with_tokens=False)["groups"] if ".claude-personal" in g["profileKeys"])
        self.assertEqual((len(g["profileKeys"]), g["usageFetchAt"]), (2, 1234))

    def test_unknown_values_name_no_front_end(self):
        text = td.unknown_values_text({("status", "napping"): "2.1.400"})
        self.assertEqual(text, "Claude Code 2.1.400 writes something Talpy Den doesn't know yet (status \"napping\"): "
                               "some chats may show the wrong state until Talpy Den is updated.")

    def snapshot(self, profile, sid, data, age=0):
        path = self.cache / "statusline" / profile / f"{sid}.json"
        write(path, data)
        os.utime(path, (self.now - age, self.now - age))

    def test_limits_and_context(self):
        self.snapshot(".claude-work", "busy", {
            "session_id": "busy",
            "model": {"display_name": "Opus 5.5"},
            "effort": {"level": "max"},
            "context_window": {"used_percentage": 34.4},
            "cost": {"total_cost_usd": 1.25},
            "rate_limits": {
                "seven_day": {"used_percentage": 50, "resets_at": self.now - 60},  # already reset
                "five_hour": {"used_percentage": 42.5, "resets_at": self.now + 3600},
            },
        })
        r = self.collect(with_tokens=False)
        work = self.group(r, "work")
        busy = next(s for s in work["sessions"] if s["sessionId"] == "busy")
        self.assertEqual((busy["context"], busy["model"], busy["costUsd"]), (34.4, "Opus 5.5", 1.25))
        self.assertEqual(busy["effort"], "max")
        self.assertIsNone(next(s for s in work["sessions"] if s["sessionId"] == "waiting")["effort"])
        five, seven = work["limits"]["windows"]
        self.assertEqual((five["label"], five["pct"], five["reset"]), ("5h", 42.5, False))
        self.assertEqual(five["resetsAt"], int((self.now + 3600) * 1000))
        self.assertEqual((seven["label"], seven["pct"], seven["reset"]), ("7d", 0.0, True))
        self.assertIsNone(self.group(r, "personal")["limits"])

    def test_a_run_with_no_status_line_shows_no_earlier_runs_snapshot(self):
        # resumed in VS Code's panel 2 minutes ago; its terminal run 5 days ago left a snapshot
        write(self.home / ".claude-work/sessions/30.json",
              session("panel", entrypoint="claude-vscode", status="busy", startedAt=int((self.now - 120) * 1000)))
        self.snapshot(".claude-work", "panel", {"model": {"display_name": "Opus 4.5"}, "effort": {"level": "xhigh"},
                                                "context_window": {"used_percentage": 12}}, age=5 * 86400)
        write(self.home / ".claude-work/projects/-tmp-proj-panel/panel.jsonl", assistant("m1", self.now - 60, 5, "claude-haiku-4-5"))
        row = next(s for s in self.group(self.collect(with_tokens=False), "work")["sessions"] if s["sessionId"] == "panel")
        self.assertEqual((row["model"], row["effort"], row["context"]), ("Haiku 4.5", None, None))

    def usage_cache(self, fetched_ago, account="acct-pro"):
        # what Claude Code keeps in .claude.json (2.1.30x): /usage, the VS Code panel
        path = self.home / ".claude-personal/.claude.json"
        data = json.loads(path.read_text())
        data["cachedUsageUtilization"] = {
            "fetchedAtMs": int((self.now - fetched_ago) * 1000), "accountUuid": account,
            "utilization": {
                "five_hour": {"utilization": 35, "resets_at": iso(self.now + 3600), "limit_dollars": None},
                "seven_day": {"utilization": 87, "resets_at": iso(self.now - 60)},  # just reset
                "seven_day_opus": None, "tangelo": None,
                "extra_usage": {"is_enabled": False, "monthly_limit": 4000, "utilization": 0},
            }}
        write(path, data)

    def test_claude_codes_own_usage_when_its_newer(self):
        # An account used only in VS Code's panel (no status line there) kept
        # the numbers of its last terminal chat: a day old
        self.snapshot(".claude-personal", "old", {"rate_limits": {
            "five_hour": {"used_percentage": 0, "resets_at": self.now + 900}}}, age=21 * 3600)
        self.usage_cache(fetched_ago=3600)
        limits = self.group(self.collect(with_tokens=False), "personal")["limits"]
        self.assertEqual(limits["updatedAt"], int((self.now - 3600) * 1000))
        five, seven = limits["windows"]
        self.assertEqual((five["key"], five["pct"]), ("five_hour", 35.0))
        # (through the cache's ISO time and back: the same to within a ms, a float's rounding)
        self.assertAlmostEqual(five["resetsAt"], (self.now + 3600) * 1000, delta=1)
        self.assertEqual((seven["key"], seven["pct"], seven["reset"]), ("seven_day", 0.0, True))
        # a status line newer than the cache wins
        self.snapshot(".claude-personal", "new", {"rate_limits": {
            "five_hour": {"used_percentage": 40, "resets_at": self.now + 3600}}}, age=60)
        five, seven = self.group(self.collect(with_tokens=False), "personal")["limits"]["windows"]
        self.assertEqual((five["pct"], seven["reset"]), (40.0, True))  # (the cache's week, over by now)

    def test_a_weekly_window_missing_after_its_reset_shows_as_reset(self):
        # Claude Code leaves the weekly window out until the new week has usage
        self.snapshot(".claude-personal", "before", {"rate_limits": {
            "five_hour": {"used_percentage": 17, "resets_at": self.now - 3600},
            "seven_day": {"used_percentage": 99, "resets_at": self.now - 600}}}, age=7200)
        self.snapshot(".claude-personal", "after", {"rate_limits": {
            "five_hour": {"used_percentage": 5, "resets_at": self.now + 3600}}}, age=60)
        five, seven = self.group(self.collect(with_tokens=False), "personal")["limits"]["windows"]
        self.assertEqual((five["key"], five["pct"], five["reset"]), ("five_hour", 5.0, False))
        self.assertEqual((seven["key"], seven["pct"], seven["reset"]), ("seven_day", 0.0, True))
        # one that hasn't reset yet isn't made up
        self.snapshot(".claude-personal", "before", {"rate_limits": {
            "seven_day": {"used_percentage": 99, "resets_at": self.now + 600}}}, age=7200)
        (five,) = self.group(self.collect(with_tokens=False), "personal")["limits"]["windows"]
        self.assertEqual(five["key"], "five_hour")

    def test_a_usage_cache_of_another_account_is_left_out(self):
        self.usage_cache(fetched_ago=60, account="someone-else")
        self.assertIsNone(self.group(self.collect(with_tokens=False), "personal")["limits"])

    def two_of_one_name(self):
        """/data/.claude, an account of its own (--config-dir), next to ~/.claude."""
        other = Path(self.tmp.name) / "data/.claude"
        write(other / ".claude.json", {"oauthAccount": {"accountUuid": "acct-data", "organizationType": "claude_max"}})
        (other / "projects").mkdir(parents=True)
        return other

    def test_two_folders_of_one_name_keep_their_usage_apart(self):
        other = self.two_of_one_name()
        self.snapshot(".claude", "theirs", {"talpyDenConfigDir": str(other),
                                            "rate_limits": {"five_hour": {"used_percentage": 97}}}, age=10)
        self.snapshot(".claude", "mine", {"talpyDenConfigDir": str(self.home / ".claude"),
                                          "rate_limits": {"five_hour": {"used_percentage": 12}}}, age=300)
        r = td.collect(self.home, self.cache, [str(other)], with_tokens=False, now=self.now)
        self.assertEqual(self.group(r, "personal")["limits"]["windows"][0]["pct"], 12)
        self.assertEqual(self.group(r, "claude")["limits"]["windows"][0]["pct"], 97)
        # a folder named through a link is that folder
        (Path(self.tmp.name) / "data-link").symlink_to(other.parent)
        self.snapshot(".claude", "theirs", {"talpyDenConfigDir": str(Path(self.tmp.name) / "data-link/.claude"),
                                            "rate_limits": {"five_hour": {"used_percentage": 98}}}, age=5)
        r = td.collect(self.home, self.cache, [str(other)], with_tokens=False, now=self.now)
        self.assertEqual(self.group(r, "personal")["limits"]["windows"][0]["pct"], 12)
        self.assertEqual(self.group(r, "claude")["limits"]["windows"][0]["pct"], 98)
        # an older snippet's (no folder named) counts for both, as it always did
        self.snapshot(".claude", "older", {"rate_limits": {"five_hour": {"used_percentage": 50}}}, age=1)
        r = td.collect(self.home, self.cache, [str(other)], with_tokens=False, now=self.now)
        self.assertEqual([self.group(r, n)["limits"]["windows"][0]["pct"] for n in ("personal", "claude")], [50, 50])

    def test_a_sessions_context_from_its_own_folder(self):
        other = self.two_of_one_name()
        write(other / "sessions/40.json", session("theirs", status="busy"))
        write(self.home / ".claude/sessions/41.json", session("theirs2", status="busy"))
        self.snapshot(".claude", "theirs", {"talpyDenConfigDir": str(other), "context_window": {"used_percentage": 40}})
        self.snapshot(".claude", "theirs2", {"talpyDenConfigDir": str(other), "context_window": {"used_percentage": 60}})
        r = td.collect(self.home, self.cache, [str(other)], with_tokens=False, now=self.now)
        rows = {s["sessionId"]: s for g in r["groups"] for s in g["sessions"]}
        self.assertEqual((rows["theirs"]["context"], rows["theirs2"]["context"]), (40, None))
        self.assertTrue(td.snapshot_of({"talpyDenConfigDir": "relative/.claude"}, [other]))   # (not a folder it can name)
        self.assertTrue(td.snapshot_of(None, [other]))

    def test_newest_snapshot_across_group_profiles(self):
        self.snapshot(".claude", "a", {"rate_limits": {"five_hour": {"used_percentage": 10}}}, age=300)
        self.snapshot(".claude-personal", "b", {"rate_limits": {"five_hour": {"used_percentage": 20}}}, age=10)
        self.snapshot(".claude-personal", "c", {"session_id": "c"}, age=0)  # no limits yet
        limits = self.group(self.collect(with_tokens=False), "personal")["limits"]
        self.assertEqual(limits["windows"][0]["pct"], 20)

    def test_an_idle_chats_status_line_drawn_again_is_an_old_reading(self):
        # work at 100% (a chat at it at 10:44), and at 10:52 another chat's
        # status line, idle since 09:52, drawn again as its prompt cache went
        # cold: with its 32% of then. The Chats tab and the Recap said 32%.
        resets = self.now + 2 * 3600
        self.snapshot(".claude-work", "busy", {
            "rate_limits": {"five_hour": {"used_percentage": 100, "resets_at": resets}},
            "prompt_cache": {"warm": True, "ttl": "1h", "expires_at": self.now - 480 + 3600 - 12}}, age=480)
        self.snapshot(".claude-work", "idle", {
            "rate_limits": {"five_hour": {"used_percentage": 32, "resets_at": resets}},
            "prompt_cache": {"warm": False, "ttl": "1h", "expires_at": self.now - 1}}, age=0)
        limits = self.group(self.collect(with_tokens=False), "work")["limits"]
        self.assertEqual(limits["windows"][0]["pct"], 100)
        self.assertEqual(limits["updatedAt"], int((self.now - 492) * 1000))  # (as of its last request)
        # once that chat replies again, its numbers are the newest
        self.snapshot(".claude-work", "idle", {
            "rate_limits": {"five_hour": {"used_percentage": 100, "resets_at": resets}},
            "prompt_cache": {"warm": True, "ttl": "5m", "expires_at": self.now + 299}}, age=0)
        limits = self.group(self.collect(with_tokens=False), "work")["limits"]
        self.assertEqual(limits["updatedAt"], int((self.now - 1) * 1000))
        # an older Claude Code's (no prompt_cache): when it was written, as before
        self.snapshot(".claude-work", "older", {"rate_limits": {"five_hour": {"used_percentage": 40, "resets_at": resets}}}, age=0)
        self.assertEqual(self.group(self.collect(with_tokens=False), "work")["limits"]["windows"][0]["pct"], 40)

    def test_when_a_snapshots_numbers_were_read(self):
        t = 1_800_000_000_000
        self.assertEqual(td.limits_read_at({"prompt_cache": {"ttl": "1h", "expires_at": 1_800_000_000}}, t), t - 3600_000)
        self.assertEqual(td.limits_read_at({"prompt_cache": {"ttl": "5m", "expires_at": 1_800_000_000 + 600}}, t), t)  # (never later than written)
        for cache in (None, {}, {"ttl": "1h"}, {"ttl": "soon", "expires_at": 1_800_000_000}, {"ttl": "1h", "expires_at": True}):
            self.assertEqual(td.limits_read_at({"prompt_cache": cache}, t), t)
        self.assertEqual([td.cache_ttl_ms(v) for v in ("5m", "1h", "30s", "h", "1.5h", 3600)],
                         [300_000, 3600_000, 30_000, None, None, None])

    def test_a_snapshot_that_goes_away_doesnt_take_the_others_along(self):
        # (another copy's check pruning an old one while this one lists the folder; here links to nothing)
        for i in range(10):
            self.snapshot(".claude-work", f"s{i}", {"rate_limits": {"five_hour": {"used_percentage": i}}}, age=i)
            (self.cache / "statusline/.claude-work" / f"gone{i}.json").symlink_to(self.cache / "nowhere")
        work = next(p for p in td.discover_profiles(self.home) if p.label == "work")
        self.assertEqual(len(td.snapshot_files(self.cache / "statusline", [work])), 10)

    def test_old_snapshots_pruned(self):
        self.snapshot(".claude-work", "old", {"rate_limits": {"five_hour": {"used_percentage": 99}}}, age=9 * 86400)
        self.collect()
        self.assertFalse((self.cache / "statusline/.claude-work/old.json").exists())

    def test_iso_resets_at(self):
        self.assertEqual(td.to_ms("2026-01-01T00:00:00Z"), 1767225600000)
        self.assertEqual(td.to_ms(1767225600), 1767225600000)
        self.assertEqual(td.to_ms(1767225600000), 1767225600000)
        self.assertIsNone(td.to_ms("soon"))


class TokenTests(Fixture):
    def setUp(self):
        super().setUp()
        # (local noon today: "today"'s tokens never cross midnight, as a minute before now would within two minutes of it)
        self.now = datetime.now().replace(hour=12, minute=0, second=0, microsecond=0).timestamp()

    def transcript(self):
        return self.home / ".claude-work/projects/-tmp-proj/abc.jsonl"

    def test_odd_lines_dont_cost_the_totals(self):
        odd = [
            '["not", "an", "object", "usage"]',
            json.dumps({"type": "assistant", "timestamp": 1e20, "message": {"id": "far", "usage": {"output_tokens": 5}}}),
            json.dumps({"type": "assistant", "timestamp": iso(self.now), "message": {
                "id": {"odd": 1}, "model": ["x"], "usage": {"output_tokens": 5}}}),
            '{"type": "assistant", "timestamp": "%s", "message": {"id": "nan", "usage": {"output_tokens": NaN}}}' % iso(self.now),
        ]
        write(self.transcript(), "\n".join(odd + [assistant("m1", self.now - 60, 16)]) + "\n")
        r = self.collect(now=self.now)
        self.assertEqual(r["errors"], [])
        self.assertEqual(self.group(r, "work")["tokens"]["today"]["output"], 16)

    def test_dedupe_partial_line_and_rescan(self):
        now = self.now
        lines = [
            assistant("m1", now - 60, 16),
            assistant("m1", now - 60, 305),  # same message, final output count
            assistant("old", now - 10 * 86400, 999),
            json.dumps({"type": "assistant", "timestamp": iso(now), "message": {
                "id": "syn", "model": "<synthetic>", "usage": {"input_tokens": 0, "output_tokens": 0}}}),
            json.dumps({"type": "user", "message": {"content": "hi"}}),
        ]
        partial = assistant("m2", now - 30, 7)
        write(self.transcript(), "\n".join(lines) + "\n" + partial[:40])

        today = self.group(self.collect(now=now), "work")["tokens"]["today"]
        self.assertEqual((today["messages"], today["output"]), (1, 305))
        self.assertEqual(today["total"], 2 + 305 + 100 + 10)

        # Finish the half-written line; within the scan interval nothing changes
        with open(self.transcript(), "a") as f:
            f.write(partial[40:] + "\n")
        self.assertEqual(self.group(self.collect(now=now + 5), "work")["tokens"]["today"]["messages"], 1)

        tokens = self.group(self.collect(now=now + td.TOKEN_SCAN_INTERVAL + 1), "work")["tokens"]
        self.assertEqual((tokens["today"]["messages"], tokens["today"]["output"]), (2, 312))
        self.assertEqual(tokens["week"]["messages"], 2)
        self.assertEqual(tokens["models"][0]["model"], "claude-opus-5-5")

        # Another scan with nothing new must not double count
        tokens = self.group(self.collect(now=now + 2 * td.TOKEN_SCAN_INTERVAL + 2), "work")["tokens"]
        self.assertEqual(tokens["today"]["messages"], 2)

    def test_group_sums_profiles(self):
        write(self.home / ".claude/projects/p/a.jsonl", assistant("x1", self.now - 5, 1) + "\n")
        write(self.home / ".claude-personal/projects/p/b.jsonl", assistant("x2", self.now - 5, 2) + "\n")
        today = self.group(self.collect(), "personal")["tokens"]["today"]
        self.assertEqual((today["messages"], today["output"]), (2, 3))

    def test_truncated_file_rescanned(self):
        write(self.transcript(), assistant("a1", self.now - 5, 5) + "\n" + assistant("a2", self.now - 5, 6) + "\n")
        self.collect()
        write(self.transcript(), assistant("a3", self.now - 5, 7) + "\n")  # rewritten, shorter
        work = next(p for p in td.discover_profiles(self.home) if p.label == "work")
        path = td.token_cache_path(self.cache, work)
        cache = json.loads(path.read_text())
        cache["scannedAt"] = 0
        write(path, cache)
        today = self.group(self.collect(), "work")["tokens"]["today"]
        self.assertEqual(today["messages"], 3)

    def test_a_chat_shared_later_counts_as_shared_from_its_first_message(self):
        mine = self.home / ".claude-personal/projects/p/chat.jsonl"
        write(mine, assistant("m1", self.now - 30, 5) + "\n")
        personal = next(p for p in td.discover_profiles(self.home) if p.label == "personal")
        cache = td.scan_transcripts(personal, td.empty_token_cache(), self.now)
        self.assertEqual(td.token_totals([cache], self.now)["today"]["shared"], 0)
        # hard-linked into another account's folder, and the chat goes on: that account counts all of it
        (self.home / ".claude-work/projects/p").mkdir(parents=True)
        os.link(mine, self.home / ".claude-work/projects/p/chat.jsonl")
        with open(mine, "a") as f:
            f.write(assistant("m2", self.now - 5, 6) + "\n")
        cache = td.scan_transcripts(personal, cache, self.now + 1)
        today = td.token_totals([cache], self.now + 1)["today"]
        self.assertEqual((today["messages"], today["shared"]), (2, today["total"]))

    def test_a_workflows_agents_count_to_their_chat(self):
        write(self.transcript(), assistant("a1", self.now - 9, 5) + "\n")
        agents = self.transcript().with_suffix("") / "subagents"
        write(agents / "agent-a.jsonl", assistant("s1", self.now - 8, 5) + "\n")
        for n in "bc":
            write(agents / f"workflows/wf_1/agent-{n}.jsonl", assistant("w" + n, self.now - 7, 5) + "\n")
        group = self.group(self.collect(), "work")
        self.assertEqual((group["tokens"]["today"]["messages"], group["stats"]["sum"]["chats"]), (4, 1))


# The shells a status-line script may be written for (on Debian and Ubuntu, sh is dash)
SHELLS = [s for s in ("sh", "dash", "bash", "zsh") if shutil.which(s)]


class NameTests(unittest.TestCase):
    """What a chat, or an account's folder, is called goes on as a word of a command line, into a path and into a pattern."""

    def test_ids_and_folders(self):
        for sid in ("abc12345", "b0000000-0000-4000-8000-000000000001", "agent-a1.b"):
            self.assertTrue(td.valid_id(sid), sid)
        for sid in ("*", "b*", "a?c", "[a-f]", "a/b", "..", "--text", "a\0b", "", None, 5):
            self.assertFalse(td.valid_id(sid), sid)
        for folder in (".claude", ".claude-work [old]", "claude*"):
            self.assertTrue(td.valid_folder(folder), folder)
        for folder in ("--text", "-x", "..", ".", "a/b", "/home/you/.claude", "a\0b", "", None, 5):
            self.assertFalse(td.valid_folder(folder), folder)

    def test_texts_on_stdin_are_said_last_alone(self):
        given = io.StringIO(json.dumps({"--text": "hi"}))
        self.assertEqual(td.stdin_texts(["--profile", "--stdin-texts", "--host", "box"], ("--text",), given),
                         ["--profile", "--stdin-texts", "--host", "box"])
        self.assertEqual(td.stdin_texts(["--profile", "--stdin-texts", "--stdin-texts"], ("--text",), given),
                         ["--profile", "--stdin-texts", "--text", "hi"])


class LegacyDirTests(unittest.TestCase):
    """The folders of the first name (claude-widget) move to talpy-den."""

    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.home = Path(self.tmp.name)
        env = mock.patch.dict(os.environ, {"XDG_CACHE_HOME": "", "XDG_DATA_HOME": ""})
        env.start()
        self.addCleanup(env.stop)

    def test_cache_and_data_move_and_leave_a_link(self):
        write(self.home / ".cache/claude-widget/keep.json", "{}")
        write(self.home / ".cache/claude-widget/statusline/p/s.json", "{}")
        write(self.home / ".local/share/claude-widget/live-hook.py", "hook")
        td.adopt_legacy_dirs(self.home)
        self.assertEqual((self.home / ".cache/talpy-den/keep.json").read_text(), "{}")
        self.assertTrue((self.home / ".cache/talpy-den/statusline/p/s.json").is_file())
        self.assertEqual((self.home / ".local/share/talpy-den/live-hook.py").read_text(), "hook")
        # an older snippet or hook still writing/reading the old name lands in the new folder
        self.assertTrue((self.home / ".cache/claude-widget").is_symlink())
        write(self.home / ".cache/claude-widget/statusline/p/t.json", "{}")
        self.assertTrue((self.home / ".cache/talpy-den/statusline/p/t.json").is_file())
        self.assertEqual(stat.S_IMODE((self.home / ".cache/talpy-den").stat().st_mode), 0o700)
        td.adopt_legacy_dirs(self.home)  # (nothing more to do)
        self.assertTrue((self.home / ".cache/talpy-den/keep.json").is_file())

    def test_what_the_new_folder_has_already_is_kept(self):
        write(self.home / ".cache/claude-widget/keep.json", '{"old": 1}')
        write(self.home / ".cache/claude-widget/stars.json", '{"old": 1}')
        write(self.home / ".cache/talpy-den/keep.json", '{"new": 1}')
        td.adopt_legacy_dirs(self.home)
        self.assertEqual((self.home / ".cache/talpy-den/keep.json").read_text(), '{"new": 1}')
        self.assertEqual((self.home / ".cache/talpy-den/stars.json").read_text(), '{"old": 1}')
        # the old folder keeps what couldn't move: not replaced by a link
        self.assertTrue((self.home / ".cache/claude-widget/keep.json").is_file())
        self.assertFalse((self.home / ".cache/claude-widget").is_symlink())

    def test_nothing_to_move(self):
        td.adopt_legacy_dirs(self.home)
        self.assertFalse((self.home / ".cache/claude-widget").exists())
        self.assertFalse((self.home / ".cache/talpy-den").exists())


@unittest.skipUnless(shutil.which("jq"), "the status-line snippet needs jq")
class SnippetTests(unittest.TestCase):
    def run_snippet(self, payload, cfg):
        """Runs the snippet in every shell here; all must do the same."""
        results = set()
        for shell in SHELLS:
            with tempfile.TemporaryDirectory() as tmp:
                script = 'input=$(cat)\n' + (ROOT / "statusline-snippet.sh").read_text() + 'echo ok\n'
                env = {**os.environ, "HOME": tmp, "XDG_CACHE_HOME": tmp + "/cache", "CLAUDE_CONFIG_DIR": cfg}
                out = subprocess.run([shell, "-c", script], input=json.dumps(payload), env=env,
                                     capture_output=True, text=True, check=True)
                files = tuple(sorted((str(p.relative_to(tmp)), p.stat().st_mode & 0o777)
                                     for p in Path(tmp).rglob("*") if p.is_file()))
                results.add((out.stdout, out.stderr, files))
        self.assertEqual(len(results), 1, f"the shells disagree: {results}")
        out, err, files = results.pop()
        return out, err, list(files)

    def test_a_link_in_the_cache_gets_nothing_written(self):
        # (it wrote through .<session>.tmp, a name another program may put a link at: a file of yours was overwritten)
        for shell in SHELLS:
            with tempfile.TemporaryDirectory() as tmp:
                folder = Path(tmp) / "cache/talpy-den/statusline/.claude-work"
                folder.mkdir(parents=True)
                yours = Path(tmp) / "notes.txt"
                yours.write_text("mine")
                for name in (".s9.tmp", "s9.json"):
                    (folder / name).symlink_to(yours)
                env = {**os.environ, "HOME": tmp, "XDG_CACHE_HOME": tmp + "/cache", "CLAUDE_CONFIG_DIR": "/x/.claude-work"}
                script = "set -e\ninput=$(cat)\n" + (ROOT / "statusline-snippet.sh").read_text()
                for _ in range(2):
                    subprocess.run([shell, "-c", script], input='{"session_id": "s9", "n": "a\\\\nb"}', env=env, text=True, check=True)
                self.assertEqual(yours.read_text(), "mine")
                self.assertEqual(sorted(os.listdir(folder)), [".s9.tmp", "s9.json"])
                self.assertFalse((folder / "s9.json").is_symlink())
                self.assertEqual(json.loads((folder / "s9.json").read_text()),
                                 {"session_id": "s9", "n": "a\\nb", "talpyDenConfigDir": "/x/.claude-work"})

    def test_plain_posix_sh(self):
        """No bash-only syntax: the snippet also goes into #!/bin/sh scripts."""
        code = [line for line in (ROOT / "statusline-snippet.sh").read_text().splitlines()
                if not line.lstrip().startswith("#")]
        for bashism in ("[[", "<<<", "<(", "$'", "==", "function ", "local "):
            self.assertFalse(any(bashism in line for line in code), bashism)

    def test_quotes_and_spaces_in_paths(self):
        payload = {"session_id": "s3", "transcript_path": "/h/it's a $(dir)/.claude-personal/projects/-x/s3.jsonl"}
        out, err, files = self.run_snippet(payload, "/x/.claude-work")
        self.assertEqual((out, err), ("ok\n", ""))
        self.assertEqual([f for f, _ in files], ["cache/talpy-den/statusline/.claude-personal/s3.json"])

    def test_writes_snapshot_per_profile(self):
        out, err, files = self.run_snippet({"session_id": "abc-123", "rate_limits": {}}, "/x/.claude-work/")
        self.assertEqual((out, err), ("ok\n", ""))
        self.assertEqual(files, [("cache/talpy-den/statusline/.claude-work/abc-123.json", 0o600)])

    def test_profile_from_transcript_path(self):
        payload = {"session_id": "s1",
                   "transcript_path": "/h/projects/.claude-personal/projects/-h-repo/s1/subagents/a.jsonl"}
        out, err, files = self.run_snippet(payload, "/x/.claude-work")
        self.assertEqual([f for f, _ in files], ["cache/talpy-den/statusline/.claude-personal/s1.json"])

    def test_link_filed_under_the_real_folder(self):
        with tempfile.TemporaryDirectory() as tmp:
            real = Path(tmp) / ".claude-personal"
            real.mkdir()
            (Path(tmp) / ".claude").symlink_to(real)
            payload = {"session_id": "s2", "transcript_path": f"{tmp}/.claude/projects/-h-repo/s2.jsonl"}
            out, err, files = self.run_snippet(payload, "/x/.claude-work")
            self.assertEqual([f for f, _ in files], ["cache/talpy-den/statusline/.claude-personal/s2.json"])

    def test_a_link_is_followed_without_realpath(self):
        # (macOS' realpath has no -e, older ones have none: the link's own name was taken, another profile's)
        with tempfile.TemporaryDirectory() as tmp:
            (Path(tmp) / ".claude-personal").mkdir()
            (Path(tmp) / ".claude").symlink_to(".claude-personal")
            (Path(tmp) / "bin").mkdir()
            write(Path(tmp) / "bin/realpath", "#!/bin/sh\nexit 1\n")
            (Path(tmp) / "bin/realpath").chmod(0o755)
            with mock.patch.dict(os.environ, {"PATH": f"{tmp}/bin:{os.environ['PATH']}"}):
                files = self.run_snippet({"session_id": "s5"}, f"{tmp}/.claude")[2]
            self.assertEqual([f for f, _ in files], ["cache/talpy-den/statusline/.claude-personal/s5.json"])

    def test_rejects_unsafe_session_id(self):
        out, err, files = self.run_snippet({"session_id": "../../evil"}, "/x/.claude")
        self.assertEqual((out, err, files), ("ok\n", "", []))

    def test_a_snapshot_names_its_folder(self):
        # (two folders of one name, ~/.claude and /data/.claude, file theirs in
        # one place: what each one is of tells them apart)
        with tempfile.TemporaryDirectory() as tmp:
            real = Path(tmp) / "it's data/.claude"
            real.mkdir(parents=True)
            (Path(tmp) / "link").symlink_to(real.parent)
            payload = {"session_id": "s4", "transcript_path": f"{tmp}/link/.claude/projects/-h/s4.jsonl",
                       "rate_limits": {"five_hour": {"used_percentage": 7}}, "model": {"display_name": "Opus"}}
            for shell in SHELLS:
                with tempfile.TemporaryDirectory() as out:
                    script = 'set -eu\ninput=$(cat)\n' + (ROOT / "statusline-snippet.sh").read_text() + 'echo ok\n'
                    env = {**os.environ, "HOME": out, "XDG_CACHE_HOME": out + "/cache"}
                    done = subprocess.run([shell, "-c", script], input=json.dumps(payload), env=env,
                                          capture_output=True, text=True, check=True)
                    self.assertEqual((done.stdout, done.stderr), ("ok\n", ""))
                    snap = json.loads(Path(out, "cache/talpy-den/statusline/.claude/s4.json").read_text())
                    self.assertEqual(snap, dict(payload, talpyDenConfigDir=str(real)), shell)


class ServiceWorkerTests(Fixture):
    def test_the_status_files_workers_with_the_rosters_after_them(self):
        # (2.1.345's supervisor left its status file's list empty while its roster listed the worker)
        profile = next(p for p in td.discover_profiles(self.home) if p.label == "work")
        write(profile.path / "daemon.status.json", {"supervisorPid": 1, "workers": {}})
        write(profile.path / "daemon/roster.json", {"workers": {"abcd1234": {"pid": 7, "procStart": "9"}, "nostamp1": {"pid": 7},
                                                                "odd12345": None}})
        self.assertEqual(td.service_workers(profile), {"abcd1234": [{"pid": 7, "procStart": "9"}]})
        write(profile.path / "daemon.status.json", {"workers": {"abcd1234": {"pid": 8, "procStart": "10"}, "nostamp1": {"pid": 9}}})
        self.assertEqual(td.service_workers(profile), {"abcd1234": [{"pid": 8, "procStart": "10"}, {"pid": 7, "procStart": "9"}],
                                                       "nostamp1": [{"pid": 9}]})
        (profile.path / "daemon/roster.json").unlink()
        (profile.path / "daemon.status.json").unlink()
        self.assertEqual(td.service_workers(profile), {})

    def test_a_job_whose_running_worker_only_the_roster_lists_is_at_work(self):
        # (its status file's entry a dead one: a respawn the roster had first; a roster entry without its start
        # doesn't count, as its pid could be another process's)
        w = self.home / ".claude-work"
        me = {"pid": os.getpid(), "procStart": td.proc_stat(os.getpid())[1]}
        job = {"state": "working", "tempo": "active", "createdAt": iso(self.now - 3600), "updatedAt": iso(self.now - 60)}
        write(w / "jobs/rosterjob/state.json", job)
        write(w / "daemon.status.json", {"supervisorPid": 1, "workers": {"rosterjob": {"pid": 4194304 + 7, "procStart": "1"}}})
        write(w / "daemon/roster.json", {"workers": {"rosterjob": me}})
        state = lambda: next((s["state"], s["reason"]) for s in self.group(self.collect(with_tokens=False), "work")["sessions"]
                             if s["sessionId"] == "rosterjob")
        self.assertEqual(state(), ("working", ""))
        write(w / "daemon/roster.json", {"workers": {"rosterjob": {"pid": os.getpid()}}})
        self.assertEqual(state(), ("done", "failed"))


class AgentTests(Fixture):
    """Subagents: status and current step from each agent's transcript, nested as a tree."""

    def agent(self, sid, agent_id, lines, depth=1, tool_use_id="toolu_x", description="", shape="sync", **meta):
        d = self.home / ".claude-work/projects/-w-proj" / sid / "subagents"
        write(d / f"agent-{agent_id}.meta.json", {"agentType": "Explore", "description": description,
                                                  "spawnDepth": depth, "toolUseId": tool_use_id,
                                                  "requestShape": shape, **meta})
        write(d / f"agent-{agent_id}.jsonl", "\n".join(json.dumps(l, separators=(",", ":")) for l in lines) + "\n")  # (compact, as Claude writes it)
        return d

    def line(self, kind, content, stop=None):
        return {"type": kind, "timestamp": iso(self.now), "isSidechain": True,
                "message": {"role": kind, "content": content, "stop_reason": stop}}

    def setUp(self):
        super().setUp()
        tool = lambda i, name, inp: {"type": "tool_use", "id": i, "name": name, "input": inp}
        self.agent("busy", "a1", [self.line("user", "find the parser"),
                                  self.line("assistant", [{"type": "text", "text": "Found it in parser.py\nmore"}], "end_turn")],
                   description="Find the parser")
        self.agent("busy", "a2", [self.line("user", "run tests"),
                                  self.line("assistant", [tool("toolu_child", "Agent", {"description": "check flaky test"})], "tool_use"),
                                  self.line("assistant", [tool("toolu_b", "Bash", {"command": "pytest -x tests/\necho"})], "tool_use")],
                   description="Run the tests")
        self.agent("busy", "a3", [self.line("user", "look at flaky test"),
                                  self.line("assistant", [tool("toolu_r", "Read", {"file_path": "/w/proj/tests/test_io.py"})], "tool_use"),
                                  self.line("user", [{"type": "tool_result", "tool_use_id": "toolu_r", "content": "..."}])],
                   depth=2, tool_use_id="toolu_child", description="Check flaky test")

    def test_counts_tree_and_activity(self):
        work = self.group(self.collect(with_tokens=False), "work")
        a = next(s for s in work["sessions"] if s["sessionId"] == "busy")["agents"]
        self.assertEqual((a["total"], a["done"], a["running"], a["stopped"]), (3, 1, 2, 0))
        rows = [(t["id"], t["depth"], t["status"], t["activity"]) for t in a["tree"]]
        self.assertEqual(rows, [
            ("a1", 0, "done", "Found it in parser.py"),
            ("a2", 0, "running", "Running pytest -x tests/ echo"),
            ("a3", 1, "running", "Reading test_io.py (thinking about the result)"),
        ])
        self.assertIsNone(next(s for s in work["sessions"] if s["sessionId"] == "waiting")["agents"])

    def test_handback_means_done(self):
        # Current Claude Code agents finish by handing their report back through a tool call
        tool = {"type": "tool_use", "id": "toolu_h", "name": "SubagentHandback",
                "input": {"message": "**Summary**\nThere are 10 .qml files"}}
        self.agent("busy", "a4", [self.line("user", "list files"),
                                  self.line("assistant", [tool]),
                                  self.line("user", [{"type": "tool_result", "tool_use_id": "toolu_h", "content": [{"type": "text", "text": "ok"}]}])],
                   description="List files")
        a = next(s for s in self.group(self.collect(with_tokens=False), "work")["sessions"] if s["sessionId"] == "busy")["agents"]
        a4 = next(t for t in a["tree"] if t["id"] == "a4")
        self.assertEqual((a4["status"], a4["activity"]), ("done", "Summary"))
        self.assertEqual(td.report_line("| Lines | File |\n|--|"), "Lines | File |")

    def agents_of_busy(self):
        a = next(s for s in self.group(self.collect(with_tokens=False), "work")["sessions"] if s["sessionId"] == "busy")["agents"]
        return a, {t["id"]: (t["status"], t["activity"]) for t in a["tree"]}

    def test_how_an_agent_can_end(self):
        error = self.line("assistant", [{"type": "text", "text": "You've hit your session limit · resets 2:40pm"}], "stop_sequence")
        error["isApiErrorMessage"] = True
        self.agent("busy", "e1", [self.line("user", "look"), error], description="Died", finished=True)
        self.agent("busy", "e2", [self.line("user", "look"), self.line("user", "[Request interrupted by user]")],
                   description="Interrupted")
        long = self.line("assistant", [{"type": "text", "text": "Half an ans"}], "max_tokens")
        self.agent("busy", "e3", [self.line("user", "look"), long], description="Cut short", finished=True)
        a, rows = self.agents_of_busy()
        self.assertEqual(rows["e1"], ("failed", "You've hit your session limit · resets 2:40pm"))
        self.assertEqual(rows["e2"], ("stopped", "interrupted"))
        self.assertEqual(rows["e3"], ("done", "finished"))
        self.assertEqual((a["failed"], a["stopped"], a["done"], a["running"]), (1, 1, 2, 2))

    def test_a_running_agent_read_again_once_claude_says_it_finished(self):
        lines = [self.line("user", "look"), self.line("assistant", [{"type": "text", "text": "Half an ans"}], "max_tokens")]
        d = self.agent("busy", "e4", lines, description="Cut short")
        self.assertEqual(self.agents_of_busy()[1]["e4"], ("running", "writing…"))
        meta = d / "agent-e4.meta.json"
        meta.write_text(json.dumps({**json.loads(meta.read_text()), "finished": True}))  # the transcript is unchanged
        self.assertEqual(self.agents_of_busy()[1]["e4"], ("done", "finished"))

    def test_a_message_from_its_chat_wakes_a_finished_agent(self):
        message = self.line("user", "Also check the docs")
        message.update(isMeta=True, origin={"kind": "coordinator"})
        self.agent("busy", "e5", [self.line("user", "look"),
                                  self.line("assistant", [{"type": "text", "text": "Done"}], "end_turn"), message])
        self.assertEqual(self.agents_of_busy()[1]["e5"], ("running", "reading a message from its chat…"))

    def timed(self, kind, content, at, **kw):
        """An entry `at` seconds before now."""
        e = self.line(kind, content, "end_turn" if kind == "assistant" else None)
        e["timestamp"] = iso(self.now - at)
        e.update(kw)
        return e

    def agent_row(self, agent_id):
        return next(t for t in self.agents_of_busy()[0]["tree"] if t["id"] == agent_id)

    def test_an_agent_counts_from_its_first_prompt_in_one_run(self):
        tool = {"type": "tool_use", "id": "t1", "name": "Read", "input": {"file_path": "/w/a.py"}}
        result = [{"type": "tool_result", "tool_use_id": "t1", "content": "..."}]
        self.agent("busy", "r1", [self.timed("user", "go", 600), self.timed("assistant", [tool], 590),
                                  self.timed("user", result, 580)])
        row = self.agent_row("r1")
        self.assertEqual((row["started"], row["firstStarted"]), (td.to_ms(iso(self.now - 600)), None))

    def test_a_resumed_agent_counts_from_the_message_that_resumed_it(self):
        text = [{"type": "text", "text": "Done"}]
        again = self.timed("user", "Also check the docs", 100, isMeta=True, origin={"kind": "coordinator"})
        self.agent("busy", "r2", [self.timed("user", "look", 600), self.timed("assistant", text, 590), again])
        row = self.agent_row("r2")
        self.assertEqual(row["started"], td.to_ms(iso(self.now - 100)))
        self.assertEqual(row["firstStarted"], td.to_ms(iso(self.now - 600)))

    def test_text_inside_a_run_doesnt_restart_it(self):
        tool = {"type": "tool_use", "id": "t1", "name": "Bash", "input": {"command": "make"}}
        text = [{"type": "text", "text": "Working"}]
        self.agent("busy", "r3", [
            self.timed("user", "go", 600), self.timed("assistant", [tool], 590),
            # a reminder and a queued message while the call runs
            self.timed("user", "<system-reminder>\nBe brief.</system-reminder>", 580, isMeta=True),
            self.timed("user", "also the docs", 570),
            self.timed("user", [{"type": "tool_result", "tool_use_id": "t1", "content": "ok"}], 560),
            # a reminder between two replies, after the call came back
            self.timed("assistant", text, 550),
            self.timed("user", "<system-reminder>\nStill brief.</system-reminder>", 540, isMeta=True)])
        row = self.agent_row("r3")
        self.assertEqual((row["started"], row["firstStarted"]), (td.to_ms(iso(self.now - 600)), None))

    def test_two_prompt_entries_77_ms_apart_at_the_start_count_from_the_first(self):
        first = self.timed("user", "go", 600)
        second = self.timed("user", "go", 600)
        second["timestamp"] = iso(self.now - 600 + 0.077)
        self.agent("busy", "r4", [first, second, self.timed("assistant", [{"type": "text", "text": "Hm"}], 590)])
        self.assertEqual(self.agent_row("r4")["started"], td.to_ms(first["timestamp"]))

    def test_the_cache_follows_a_resume(self):
        text = [{"type": "text", "text": "Done"}]
        lines = [self.timed("user", "look", 600), self.timed("assistant", text, 590)]
        d = self.agent("busy", "r5", lines)
        self.assertEqual(self.agent_row("r5")["started"], td.to_ms(iso(self.now - 600)))
        again = self.timed("user", "Also the docs", 100, isMeta=True, origin={"kind": "coordinator"})
        path = d / "agent-r5.jsonl"
        with open(path, "a") as f:
            f.write(json.dumps(again) + "\n")
        self.assertEqual(self.agent_row("r5")["started"], td.to_ms(iso(self.now - 100)))
        # a later reply doesn't move it back
        with open(path, "a") as f:
            f.write(json.dumps(self.timed("assistant", text, 90)) + "\n")
        row = self.agent_row("r5")
        self.assertEqual((row["started"], row["firstStarted"]), (td.to_ms(iso(self.now - 100)), td.to_ms(iso(self.now - 600))))

    def test_a_message_from_its_chat_resumes_an_agent_killed_on_a_call(self):
        tool = {"type": "tool_use", "id": "t1", "name": "Bash", "input": {"command": "make"}}
        again = self.timed("user", "Go on", 100, isMeta=True, origin={"kind": "coordinator"})
        self.agent("busy", "r6", [self.timed("user", "go", 600), self.timed("assistant", [tool], 590), again])
        self.assertEqual(self.agent_row("r6")["started"], td.to_ms(iso(self.now - 100)))

    def test_a_plain_prompt_inside_an_unfinished_call_doesnt_restart_a_run(self):
        tool = {"type": "tool_use", "id": "t1", "name": "Bash", "input": {"command": "make"}}
        self.agent("busy", "r7", [self.timed("user", "go", 600), self.timed("assistant", [tool], 590),
                                  self.timed("user", "and this", 100)])
        self.assertEqual(self.agent_row("r7")["started"], td.to_ms(iso(self.now - 600)))

    def test_calls_without_an_id_and_the_waiting_ones_kept_are_bounded(self):
        calls = [{"type": "tool_use", "name": "Read", "input": {}}] + \
                [{"type": "tool_use", "id": "t%03d" % i, "name": "Read", "input": {}} for i in range(100)]
        d = self.agent("busy", "r8", [self.timed("user", "go", 600), self.timed("assistant", calls, 590)])
        first, started, state, offset = td.agent_runs(d / "agent-r8.jsonl")
        self.assertEqual(len(state["pending"]), td.AGENT_PENDING_MAX)
        self.assertTrue(all(isinstance(p, str) for p in state["pending"]))

    def test_a_resumed_agent_keeps_its_place_among_its_siblings(self):
        text = [{"type": "text", "text": "Done"}]
        again = self.timed("user", "Go on", 10, isMeta=True, origin={"kind": "coordinator"})
        self.agent("busy", "r9", [self.timed("user", "look", 900), self.timed("assistant", text, 890), again])
        self.agent("busy", "r10", [self.timed("user", "look", 500)])
        ids = [t["id"] for t in self.agents_of_busy()[0]["tree"]]
        self.assertLess(ids.index("r9"), ids.index("r10"))

    def test_a_transcript_that_shrank_is_read_from_its_start(self):
        text = [{"type": "text", "text": "Done"}]
        self.agent("busy", "r11", [self.timed("user", "first", 600), self.timed("assistant", text, 590),
                                   self.timed("user", "again", 100, isMeta=True, origin={"kind": "coordinator"})])
        self.assertEqual(self.agent_row("r11")["started"], td.to_ms(iso(self.now - 100)))
        self.agent("busy", "r11", [self.timed("user", "new", 300)])  # replaced by a shorter one
        self.assertEqual(self.agent_row("r11")["started"], td.to_ms(iso(self.now - 300)))

    def test_a_half_written_last_line_is_read_again_on_the_next_poll(self):
        d = self.agent("busy", "r12", [self.timed("user", "go", 600)])
        path = d / "agent-r12.jsonl"
        text = [{"type": "text", "text": "Done"}]
        again = json.dumps(self.timed("user", "Go on", 100, isMeta=True, origin={"kind": "coordinator"}))
        with open(path, "a") as f:
            f.write(json.dumps(self.timed("assistant", text, 590)) + "\n" + again[:40])
        self.assertEqual(self.agent_row("r12")["started"], td.to_ms(iso(self.now - 600)))
        with open(path, "a") as f:
            f.write(again[40:] + "\n")
        self.assertEqual(self.agent_row("r12")["started"], td.to_ms(iso(self.now - 100)))

    def test_a_cache_file_of_an_older_version_is_discarded(self):
        self.agent("busy", "r13", [self.timed("user", "go", 600)])
        write(self.cache / "agents.json", {"version": td.AGENT_CACHE_VERSION - 1,
              "files": {"x": [1, 2, "running", "", None, 5, None]}, "parents": {}})
        cache = td.AgentCache(self.cache / "agents.json")
        self.assertEqual(cache.old_files, {})
        self.assertEqual(self.agent_row("r13")["started"], td.to_ms(iso(self.now - 600)))

    def test_a_parent_not_found_isnt_looked_for_on_every_check(self):
        self.agent("busy", "n1", [self.line("user", "nested")], depth=2, tool_use_id="toolu_nowhere")
        self.collect(with_tokens=False)
        reads = []
        real = Path.read_bytes
        with mock.patch.object(td.Path, "read_bytes", lambda p: reads.append(p.name) or real(p)):
            self.collect(with_tokens=False)
        self.assertEqual(reads, [])
        self.assertIn("n1", json.loads((self.cache / "agents.json").read_text())["misses"])

    def test_agents_of_an_ended_session_are_stopped(self):
        cache = td.AgentCache(self.cache / "agents.json")
        profile = next(p for p in td.discover_profiles(self.home) if p.label == "work")
        a = cache.session_agents(profile, "busy", alive=False)
        self.assertEqual((a["done"], a["running"], a["stopped"]), (1, 0, 2))
        # a call it was on when its session ended isn't running any more
        self.assertEqual([t["running"] for t in a["tree"]], [[], [], []])

    def test_running_calls_and_context(self):
        # two calls of one reply (an entry each): the Read came back, the Bash still runs
        tool = lambda i, name, inp: {"type": "tool_use", "id": i, "name": name, "input": inp}
        read = self.line("assistant", [tool("t1", "Read", {"file_path": "/w/a.py"})], "tool_use")
        bash = self.line("assistant", [tool("t2", "Bash", {"command": "make test", "description": "Run the tests"})], "tool_use")
        for e in (read, bash):
            e["message"]["id"] = "msg_1"
            e["message"]["usage"] = {"input_tokens": 3, "cache_read_input_tokens": 200_000,
                                     "cache_creation_input_tokens": 22_000, "output_tokens": 700}
        read["timestamp"] = bash["timestamp"] = iso(self.now - 130)
        result = self.line("user", [{"type": "tool_result", "tool_use_id": "t1", "content": "..."}])
        self.agent("busy", "p1", [self.line("user", "go"), read, bash, result], description="Parallel")
        p1 = next(t for t in self.agents_of_busy()[0]["tree"] if t["id"] == "p1")
        self.assertEqual(p1["activity"], "Running the tests")
        self.assertEqual(p1["running"], [{"line": "Bash: make test", "since": td.to_ms(bash["timestamp"])}])
        self.assertEqual(p1["context"], 222_703)

    def test_a_call_still_running_while_the_reply_goes_on(self):
        # Claude runs a reply's calls as they stream in, so a quick one's result can come
        # between its blocks: the long command started first still runs
        tool = lambda i, name, inp: {"type": "tool_use", "id": i, "name": name, "input": inp}
        result = lambda i: self.line("user", [{"type": "tool_result", "tool_use_id": i, "content": "..."}])
        tests = self.line("assistant", [tool("t1", "Bash", {"command": "make test", "description": "Run the tests"})], "tool_use")
        read = self.line("assistant", [tool("t2", "Read", {"file_path": "/w/a.py"})], "tool_use")
        log = self.line("assistant", [tool("t3", "Bash", {"command": "git log -3", "description": "Show the last commits"})], "tool_use")
        for e in (tests, read, log):
            e["message"]["id"] = "msg_1"
        tests["timestamp"] = iso(self.now - 130)
        self.agent("busy", "p2", [self.line("user", "go"), tests, read, result("t2"), log], description="Parallel")
        p2 = next(t for t in self.agents_of_busy()[0]["tree"] if t["id"] == "p2")
        self.assertEqual([r["line"] for r in p2["running"]], ["Bash: make test", "Bash: git log -3"])
        self.assertEqual(p2["running"][0]["since"], td.to_ms(tests["timestamp"]))
        # the last one came back too: the line says the one that still runs
        self.agent("busy", "p2", [self.line("user", "go"), tests, read, result("t2"), log, result("t3")], description="Parallel")
        p2 = next(t for t in self.agents_of_busy()[0]["tree"] if t["id"] == "p2")
        self.assertEqual((p2["activity"], [r["line"] for r in p2["running"]]), ("Running the tests", ["Bash: make test"]))

    def test_context_of_odd_entries(self):
        # a line whose message isn't an object, a stand-in reply with no tokens: no context, no error
        self.assertIsNone(td.context_size([{"type": "assistant", "message": "x"}]))
        self.assertIsNone(td.context_size([{"type": "assistant", "message": {"usage": {"input_tokens": 0}}}]))
        self.assertEqual(td.running_calls([{"type": "assistant", "message": "x"}]), ([], None))

    def test_a_failed_agent_keeps_its_context(self):
        # an API error ends it with Claude's stand-in reply (no tokens), which Claude's own count
        # passes over: its context is its last real reply's
        tool = {"type": "tool_use", "id": "t1", "name": "Read", "input": {"file_path": "/w/a.py"}}
        read = self.line("assistant", [tool], "tool_use")
        read["message"].update(model="claude-opus-5-5", usage={"input_tokens": 5, "cache_read_input_tokens": 40_000,
                                                               "cache_creation_input_tokens": 1_000, "output_tokens": 95})
        error = self.line("assistant", [{"type": "text", "text": "You've hit your session limit · resets 2:40pm"}], "stop_sequence")
        error["isApiErrorMessage"] = True
        error["message"].update(model="<synthetic>", usage={"input_tokens": 0, "output_tokens": 0,
                                                            "cache_read_input_tokens": 0, "cache_creation_input_tokens": 0})
        result = self.line("user", [{"type": "tool_result", "tool_use_id": "t1", "content": "..."}])
        self.agent("busy", "f1", [self.line("user", "look"), read, result, error], description="Died", finished=True)
        f1 = next(t for t in self.agents_of_busy()[0]["tree"] if t["id"] == "f1")
        self.assertEqual((f1["status"], f1["model"], f1["context"]), ("failed", "Opus 5.5", 41_100))

    def test_no_running_calls_or_context_without_them(self):
        a, _ = self.agents_of_busy()
        tree = {t["id"]: t for t in a["tree"]}
        self.assertEqual(tree["a1"]["running"], [])  # done
        self.assertEqual(tree["a3"]["running"], [])  # its Read came back: it's thinking
        self.assertEqual([r["line"] for r in tree["a2"]["running"]], ["Bash: pytest -x tests/ echo"])
        self.assertIsNone(tree["a1"]["context"])  # (no usage in its replies)

    def bg_start(self, tid, shell, at, description, command="make rpm\nmake deb"):
        """A Bash call it ran in the background `at` seconds before now: the call, and its result at once."""
        call = self.timed("assistant", [{"type": "tool_use", "id": tid, "name": "Bash", "input": {
            "command": command, "description": description, "run_in_background": True}}], at)
        call["message"]["stop_reason"] = "tool_use"
        return [call, self.timed("user", [{"type": "tool_result", "tool_use_id": tid, "content": f"Running in the background: {shell}"}],
                                 at, toolUseResult={"backgroundTaskId": shell})]

    def test_an_agent_that_ended_its_turn_waits_for_its_background_commands(self):
        # (its end as Claude Code 2.1.341 gives it to the agent: a prompt with a line before the note)
        note = lambda shell, at: self.timed("user", f"[SYSTEM NOTIFICATION - NOT USER INPUT]\n<task-notification>\n<task-id>{shell}"
                                            "</task-id>\n<status>completed</status>\n</task-notification>", at,
                                            isMeta=True, origin={"kind": "task-notification"})
        self.agent("busy", "w1", [self.timed("user", "build the packages", 100), *self.bg_start("t1", "bbuild01", 90, "Build the packages"),
                                  *self.bg_start("t2", "btest002", 80, ""), note("btest002", 70),
                                  self.timed("assistant", [{"type": "text", "text": "Waiting for the build."}], 60)],
                   description="Build", finished=True)
        row = self.agent_row("w1")
        self.assertEqual((row["status"], row["activity"], row["report"]), ("running", "waiting for its background command: Build the packages", ""))
        self.assertEqual(row["running"], [{"line": "Build the packages", "since": td.to_ms(iso(self.now - 90))}])
        # its end in its chat's transcript (what a finished agent's pass through): done, with its report
        with (self.home / ".claude-work/projects/-w-proj/busy.jsonl").open("a") as f:
            f.write(json.dumps({"type": "queue-operation", "operation": "enqueue", "timestamp": iso(self.now - 5), "content":
                                "<task-notification>\n<task-id>bbuild01</task-id>\n<status>completed</status>\n</task-notification>"}) + "\n")
        row = self.agent_row("w1")
        self.assertEqual((row["status"], row["activity"], row["report"]), ("done", "Waiting for the build.", "Waiting for the build."))
        # (found over there: not looked up again, its chat's transcript read once a check whatever its agents)
        kept = json.loads((self.cache / "agents.json").read_text())["files"]
        self.assertEqual(next(v[10]["open"] for k, v in kept.items() if k.endswith("agent-w1.jsonl")), {})
        # one started in the process before this one (a resumed chat), or in a chat that ended: done
        self.agent("busy", "w2", [self.timed("user", "watch", 100), *self.bg_start("t3", "bwatch03", 90, "", "tail -f log\necho"),
                                  self.timed("assistant", [{"type": "text", "text": "Watching."}], 80)])
        self.assertEqual(self.agent_row("w2")["activity"], "waiting for its background command: tail -f log")
        busy = self.home / ".claude-work/sessions/11.json"
        write(busy, session("busy", status="busy", startedAt=int((self.now - 50) * 1000)))
        self.assertEqual(self.agent_row("w2")["status"], "done")
        cache = td.AgentCache(self.cache / "agents.json")
        profile = next(p for p in td.discover_profiles(self.home) if p.label == "work")
        self.assertEqual(next(t for t in cache.session_agents(profile, "busy", alive=False)["tree"] if t["id"] == "w2")["status"], "done")
        self.assertEqual(td.waiting_text([{"line": "a"}, {"line": "b"}]), "waiting for its 2 background commands")

    def test_agents_of_the_process_before_a_resume_are_stopped(self):
        # claude --resume keeps the chat's id: the agents that ran in its
        # earlier process can't be running in this one
        busy = self.home / ".claude-work/sessions/11.json"
        write(busy, session("busy", status="busy", startedAt=int((self.now + 60) * 1000)))
        a, rows = self.agents_of_busy()
        self.assertEqual((a["running"], a["stopped"], rows["a1"][0]), (0, 2, "done"))
        write(busy, session("busy", status="busy", startedAt=int((self.now - 60) * 1000)))
        self.assertEqual(self.agents_of_busy()[0]["running"], 2)

    def test_unchanged_transcripts_are_not_read_again(self):
        self.collect(with_tokens=False)
        calls = []
        real = td.agent_progress
        td.agent_progress = lambda path, *more: calls.append(path) or real(path, *more)
        try:
            self.collect(with_tokens=False)
            self.assertEqual(calls, [])
            with open(self.home / ".claude-work/projects/-w-proj/busy/subagents/agent-a2.jsonl", "a") as f:
                f.write(json.dumps(self.line("assistant", [{"type": "text", "text": "All 12 pass"}], "end_turn")) + "\n")
            work = self.group(self.collect(with_tokens=False), "work")
        finally:
            td.agent_progress = real
        self.assertEqual([p.name for p in calls], ["agent-a2.jsonl"])
        a = next(s for s in work["sessions"] if s["sessionId"] == "busy")["agents"]
        self.assertEqual((a["done"], a["running"]), (2, 1))

    def test_each_agents_model(self):
        tool = {"type": "tool_use", "id": "toolu_g", "name": "Grep", "input": {"pattern": "def parse"}}
        reply = self.line("assistant", [tool], "tool_use")
        reply["message"]["model"] = "claude-haiku-4-5-20251001"
        self.agent("busy", "a5", [self.line("user", "search"), reply], description="Search")
        a = next(s for s in self.group(self.collect(with_tokens=False), "work")["sessions"] if s["sessionId"] == "busy")["agents"]
        self.assertEqual(next(t for t in a["tree"] if t["id"] == "a5")["model"], "Haiku 4.5")
        self.assertIsNone(next(t for t in a["tree"] if t["id"] == "a1")["model"])   # no model recorded
        # tool results come in after its reply: the model it had stays
        with open(self.home / ".claude-work/projects/-w-proj/busy/subagents/agent-a5.jsonl", "a") as f:
            for _ in range(8):
                f.write(json.dumps(self.line("user", [{"type": "tool_result", "tool_use_id": "toolu_g", "content": "x"}])) + "\n")
        a = next(s for s in self.group(self.collect(with_tokens=False), "work")["sessions"] if s["sessionId"] == "busy")["agents"]
        self.assertEqual(next(t for t in a["tree"] if t["id"] == "a5")["model"], "Haiku 4.5")

    def tree_of(self, sid="busy", result=None):
        work = self.group(result or self.collect(with_tokens=False), "work")
        return {t["id"]: t for t in next(s for s in work["sessions"] if s["sessionId"] == sid)["agents"]["tree"]}

    def test_task_steps_and_report(self):
        tool = lambda i, name, inp: {"type": "tool_use", "id": i, "name": name, "input": inp}
        lines = [self.line("user", "Find where `parse` is defined.\nLook in src/.")]
        for n in range(8):
            lines += [self.line("assistant", [tool(f"toolu_{n}", "Read", {"file_path": f"/w/proj/f{n}.py"})], "tool_use"),
                      self.line("user", [{"type": "tool_result", "tool_use_id": f"toolu_{n}", "content": "x"}])]
        lines += [self.line("assistant", [tool("toolu_h", "SubagentHandback", {"message": "## Found\n**parser.py** has it"})]),
                  self.line("user", [{"type": "tool_result", "tool_use_id": "toolu_h", "content": "ok"}])]
        self.agent("busy", "a6", lines, description="Find parse")
        write(self.home / ".claude-work/projects/-w-proj/busy.jsonl", "")  # the chat itself
        tree = self.tree_of()
        a6 = tree["a6"]
        self.assertEqual(a6["task"], "Find where parse is defined.\nLook in src/.")
        self.assertEqual(a6["steps"], [f"Read: f{n}.py" for n in range(2, 8)])  # the last six, oldest first
        self.assertEqual(a6["report"], "Found\nparser.py has it")
        self.assertEqual((a6["toolCalls"], a6["tokens"]), (8, 0))  # the handback isn't a step
        self.assertEqual(tree["a1"]["report"], "Found it in parser.py\nmore")  # a final answer
        self.assertEqual((tree["a2"]["report"], tree["a2"]["steps"]), ("", ["Agent: check flaky test", "Bash: pytest -x tests/ echo"]))

    def test_a_forks_task_is_its_directive(self):
        tool = {"type": "tool_use", "id": "toolu_p", "name": "Agent", "input": {"description": "GNOME port"}}
        rules = "<fork-boilerplate>\nYou are a worker fork.\n</fork-boilerplate>\n\nYour directive: Port the stats to GNOME."
        self.agent("busy", "a7", [self.line("assistant", [tool], "tool_use"),  # a copy of the call that started it
                                  self.line("user", [{"type": "tool_result", "tool_use_id": "toolu_p", "content": None},
                                                     {"type": "text", "text": rules}])])
        self.assertEqual(self.tree_of()["a7"]["task"], "Port the stats to GNOME.")

    def test_a_forks_copy_of_the_call_isnt_its_work(self):
        call = self.line("assistant", [{"type": "tool_use", "id": "toolu_p", "name": "Agent", "input": {"description": "x"}}],
                         "tool_use")
        call["message"].update(id="msg-parent", usage={"input_tokens": 5, "output_tokens": 5000})
        rules = "<fork-boilerplate>\nrules\n</fork-boilerplate>\n\nYour directive: Go."
        own = self.line("assistant", [{"type": "text", "text": "Gone."}], "end_turn")
        own["message"].update(id="msg-own", usage={"input_tokens": 1, "output_tokens": 9})
        self.agent("busy", "a9", [call, self.line("user", [{"type": "tool_result", "tool_use_id": "toolu_p", "content": None},
                                                          {"type": "text", "text": rules}]), own])
        write(self.home / ".claude-work/projects/-w-proj/busy.jsonl", "")  # the chat itself
        a9 = self.tree_of()["a9"]
        self.assertEqual((a9["status"], a9["steps"], a9["toolCalls"], a9["tokens"]), ("done", [], 0, 10))

    def test_big_results_at_the_end(self):
        # The end of a transcript can be one huge tool result: read further back
        big = "x" * (td.AGENT_TAIL_BYTES + 1000)
        tool = {"type": "tool_use", "id": "toolu_b", "name": "Bash", "input": {"command": "seq 60"}}
        self.agent("busy", "a8", [self.line("user", "count"), self.line("assistant", [tool], "tool_use"),
                                  self.line("user", [{"type": "tool_result", "tool_use_id": "toolu_b", "content": big}]),
                                  {"type": "attachment", "isSidechain": True, "attachment": {"blob": big}}])
        a8 = self.tree_of()["a8"]
        self.assertEqual((a8["activity"], a8["steps"]), ("Running seq 60 (thinking about the result)", ["Bash: seq 60"]))

    def test_details_have_a_cache_file_of_their_own(self):
        # Older copies of the script (a VS Code extension not updated yet)
        # rewrite agents.json as they know it: the details aren't in it
        self.collect(with_tokens=False)
        agents = json.loads((self.cache / "agents.json").read_text())
        self.assertTrue({"version", "files", "parents"} <= set(agents))
        self.assertTrue(all(len(rec) == 11 for rec in agents["files"].values()))  # no details in there
        (self.cache / "agent-details.json").unlink()
        calls = []
        real = td.agent_progress
        td.agent_progress = lambda path, *more: calls.append(path.name) or real(path, *more)
        try:
            tree = self.tree_of()  # read again once
            self.assertEqual(sorted(calls), ["agent-a1.jsonl", "agent-a2.jsonl", "agent-a3.jsonl"])
            self.assertEqual(tree["a1"]["task"], "find the parser")
            calls.clear()
            self.assertEqual(self.tree_of()["a3"]["task"], "look at flaky test")
            self.assertEqual(calls, [])
        finally:
            td.agent_progress = real


    def test_model_label(self):
        for model, label in (("claude-opus-5-5", "Opus 5.5"), ("claude-opus-5-5[1m]", "Opus 5.5"),
                             ("claude-haiku-4-5-20251001", "Haiku 4.5"), ("claude-3-5-sonnet-20241022", "Sonnet 3.5"),
                             ("claude-fable-5-1", "Fable 5.1"), ("<synthetic>", None), (None, None)):
            self.assertEqual(td.model_label(model), label, model)

    def test_describe_tool(self):
        self.assertEqual(td.describe_tool({"name": "Edit", "input": {"file_path": "/a/b/parser.py"}}), "Edit: parser.py")
        self.assertEqual(td.describe_tool({"name": "mcp__github__create_issue", "input": {}}), "github: create_issue")
        self.assertEqual(td.describe_tool({"name": "TodoWrite", "input": {"todos": []}}), "TodoWrite")

    def test_tool_intent(self):
        # an agent's line in Claude's words for its tools; a call's own description in the -ing form
        for name, inp, said in INTENT_CASES:
            self.assertEqual(td.tool_intent({"name": name, "input": inp}), said, (name, inp))
        self.assertEqual(td.ing_form("Stop the server"), "Stopping the server")
        self.assertEqual(td.ing_form("Make a copy"), "Making a copy")
        self.assertEqual(td.ing_form("Use the cache"), "Using the cache")
        self.assertEqual(td.ing_form("see the diff"), "seeing the diff")
        self.assertEqual(td.ing_form(""), "")


class WorkflowTests(Fixture):
    """Workflows (Claude Code's Workflow tool): a chat's runs from their journal, script, snapshot and agents' transcripts."""

    SCRIPT = """export const meta = {
  name: 'fix-weeks',
  description: "Find the week bug, fix it, then review",
  phases: [
    { title: 'Build', detail: 'two builders, {one} after another' },  // (a comment: { not a phase })
    { title: `Review`, detail: 'one reviewer, it\\'s read-only' },
    { title: "Fix", },
  ],
}
const COMMON = `phases: [{ title: 'Not one' }]`
phase('Build')
"""

    def setUp(self):
        super().setUp()
        self.proj = self.home / ".claude-work/projects/-w-proj"
        write(self.proj / "busy.jsonl", json.dumps({"type": "user", "timestamp": iso(self.now - 900), "sessionId": "busy",
                                                    "message": {"role": "user", "content": "run the workflow"}}) + "\n")
        self.chat = self.proj / "busy"
        self.run_dir = self.chat / "subagents/workflows/wf_1234abcd-5ef"
        write(self.chat / "workflows/scripts/fix-weeks-wf_1234abcd-5ef.js", self.SCRIPT)

    def turn(self, ago, context=None, end=False, tool=None):
        """An agent's transcript lines: its prompt, then a reply (its usage: context tokens in all), ago s ago."""
        reply = {"type": "assistant", "timestamp": iso(self.now - ago), "isSidechain": True,
                 "message": {"role": "assistant", "model": "claude-opus-5-5", "id": "msg_%d" % ago,
                             "stop_reason": "end_turn" if end else "tool_use",
                             "content": [{"type": "text", "text": "Done: fixed it"}] if end
                             else [{"type": "tool_use", "id": "toolu_%d" % ago, "name": "Bash",
                                    "input": {"command": "npm test", "description": tool or "Run the tests"}}]}}
        if context:
            reply["message"]["usage"] = {"input_tokens": 5, "cache_read_input_tokens": context - 1005,
                                         "cache_creation_input_tokens": 600, "output_tokens": 400}
        return [{"type": "user", "timestamp": iso(self.now - ago - 30), "isSidechain": True,
                 "message": {"role": "user", "content": "go"}}, reply]

    def agent(self, agent_id, label, phase, lines):
        write(self.run_dir / f"agent-{agent_id}.meta.json", {"agentType": "workflow-subagent", "description": label,
                                                             "workflowPhase": phase, "inWorkflowRun": True, "model": "opus"})
        write(self.run_dir / f"agent-{agent_id}.jsonl", "".join(json.dumps(l) + "\n" for l in lines))

    def journal(self, *records, append=False):
        path = self.run_dir / "journal.jsonl"
        path.parent.mkdir(parents=True, exist_ok=True)
        with open(path, "a" if append else "w") as f:
            f.write("".join((r if isinstance(r, str) else json.dumps(r, separators=(",", ":"))) + "\n" for r in records))

    @staticmethod
    def started(n, agent_id, label, phase):
        return {"type": "started", "key": "v2:%064x" % n, "agentId": agent_id, "label": label, "phase": phase}

    @staticmethod
    def result(n, agent_id, payload="ok"):
        return {"type": "result", "key": "v2:%064x" % n, "agentId": agent_id, "result": {"summary": payload},
                "toolsUsed": ["Bash"], "sessionId": "busy"}

    def three_agents(self):
        self.agent("aa01", "build:parser", "Build", self.turn(600, 100_000, end=True))
        self.agent("aa02", "build:tests", "Build", self.turn(400, 150_000, end=True))
        self.agent("aa03", "review:parser", "Review", self.turn(20, 60_000, tool="Review the parser fix"))
        self.journal({"type": "launched"}, self.started(1, "aa01", "build:parser", "Build"), self.result(1, "aa01"),
                     self.started(2, "aa02", "build:tests", "Build"), self.result(2, "aa02"),
                     self.started(3, "aa03", "review:parser", "Review"))

    def runs(self, alive=True, since=None, keep_ms=24 * 3600_000, cache=None):
        cache = cache or td.WorkflowCache(self.cache / "workflows.json")
        agents = td.AgentCache(self.cache / "agents.json")
        out = cache.session_workflows(self.chat, agents, alive, since, int(self.now * 1000), keep_ms)
        cache.save()
        agents.save()
        return out

    def test_a_running_run_as_claude_counts_it(self):
        self.three_agents()
        busy = next(s for s in self.group(self.collect(with_tokens=False), "work")["sessions"] if s["sessionId"] == "busy")
        w = busy["workflows"]
        self.assertEqual((w["running"], w["total"]), (1, 1))
        run = w["runs"][0]
        self.assertEqual((run["id"], run["name"], run["description"], run["state"]),
                         ("wf_1234abcd-5ef", "fix-weeks", "Find the week bug, fix it, then review", "running"))
        # its agents done of those started, its tokens as each agent's newest request summed, the phase it's on
        self.assertEqual((run["done"], run["failed"], run["total"], run["tokens"], run["phase"]), (2, 0, 3, 310_000, "Review"))
        self.assertEqual([(p["title"], p["state"], p["done"], p["total"]) for p in run["phases"]],
                         [("Build", "done", 2, 2), ("Review", "running", 0, 1), ("Fix", "waiting", 0, 0)])
        self.assertEqual(run["phases"][0]["detail"], "two builders, {one} after another")
        self.assertEqual(run["phases"][1]["detail"], "one reviewer, it's read-only")
        self.assertEqual([(a["id"], a["description"], a["phase"], a["status"], a["model"], a["context"]) for a in run["agents"]], [
            ("aa01", "build:parser", "Build", "done", "Opus 5.5", 100_000),
            ("aa02", "build:tests", "Build", "done", "Opus 5.5", 150_000),
            ("aa03", "review:parser", "Review", "running", "Opus 5.5", 60_000)])
        self.assertEqual(run["agents"][2]["activity"], "Reviewing the parser fix")
        self.assertIsNone(run["endedAt"])
        self.assertLess(run["startedAt"], int(self.now * 1000))
        # its agents aren't the chat's own subagents: those are counted apart (none here)
        self.assertIsNone(busy["agents"])

    def test_a_run_that_ended_as_claude_says(self):
        self.three_agents()
        start = int(self.now * 1000) - 700_000
        write(self.chat / "workflows/wf_1234abcd-5ef.json", {
            "runId": "wf_1234abcd-5ef", "status": "killed", "startTime": start, "durationMs": 650_000, "totalTokens": 312_345,
            "agentCount": 2, "workflowName": "fix-weeks", "script": "…", "result": None,
            "workflowProgress": [{"type": "workflow_agent", "index": 0, "state": "done"}, {"type": "workflow_log", "message": "x"},
                                 {"type": "workflow_agent", "index": 1, "state": "start"},
                                 {"type": "workflow_agent", "index": 1, "state": "done"},
                                 {"type": "workflow_agent", "index": 2, "state": "error"}]})
        run = self.runs()["runs"][0]
        self.assertEqual((run["state"], run["startedAt"], run["endedAt"], run["tokens"]), ("stopped", start, start + 650_000, 312_345))
        self.assertEqual((run["done"], run["failed"], run["total"]), (2, 1, 3))
        # (the agent it was on when it was stopped isn't running any more)
        self.assertEqual([a["status"] for a in run["agents"]], ["done", "done", "stopped"])
        self.assertEqual(run["phases"][1]["state"], "stopped")
        for status, state in (("completed", "done"), ("failed", "failed")):
            write(self.chat / "workflows/wf_1234abcd-5ef.json", {"status": status, "startTime": start, "durationMs": 9})
            self.assertEqual(self.runs()["runs"][0]["state"], state)

    def test_its_chat_gone_or_restarted_it_is_stopped(self):
        self.three_agents()
        self.assertEqual(self.runs(alive=False)["runs"][0]["state"], "stopped")
        # (a resumed chat keeps its id: a run of the process before it, with no end, doesn't run any more)
        self.assertEqual(self.runs(since=int(self.now * 1000) + 60_000)["runs"][0]["state"], "stopped")
        run = self.runs(since=int(self.now * 1000) - 3600_000)["runs"][0]
        self.assertEqual((run["state"], [a["status"] for a in run["agents"]]), ("running", ["done", "done", "running"]))

    def test_one_that_ended_stays_as_long_as_done_jobs(self):
        self.three_agents()
        write(self.chat / "workflows/wf_1234abcd-5ef.json", {"status": "completed", "startTime": int(self.now * 1000) - 7200_000,
                                                              "durationMs": 1800_000})
        self.assertEqual(self.runs(keep_ms=3600_000 * 2)["runs"][0]["state"], "done")
        self.assertIsNone(self.runs(keep_ms=3600_000))
        # (the cache keeps only when it ended: nothing of it is read again, till it changes)
        self.assertEqual(set(json.loads((self.cache / "workflows.json").read_text())["runs"][str(self.run_dir)]), {"jsig", "ssig", "endedAt"})
        with mock.patch.object(td, "read_journal", side_effect=AssertionError("read again")):
            self.assertIsNone(self.runs(keep_ms=3600_000))
        self.assertEqual(self.runs(keep_ms=3600_000 * 2)["runs"][0]["state"], "done", "(a longer window: read whole again)")
        self.assertIsNone(td.WorkflowCache(self.cache / "w2.json").session_workflows(
            self.proj / "other", td.AgentCache(self.cache / "a2.json"), True, None, int(self.now * 1000), 1), "no runs: None")

    def test_journal_read_on_from_where_it_was(self):
        self.three_agents()
        self.runs()
        offsets = []
        real = td.read_journal
        with mock.patch.object(td, "read_journal", lambda path, calls, offset: offsets.append(offset) or real(path, calls, offset)):
            # a result too big to read whole (its start is enough), a retry of the review by a new agent, and a line not
            # written whole yet
            self.journal(self.result(3, "aa03", "x" * (td.JOURNAL_LINE_MAX * 2)), self.started(3, "aa04", "review:parser", "Review"),
                         append=True)
            with open(self.run_dir / "journal.jsonl", "a") as f:
                f.write('{"type":"result","key":"v2:%064x","agentId":"aa04","res' % 3)
            self.agent("aa04", "review:parser", "Review", self.turn(5, 70_000, tool="Read the diff"))
            size = (self.run_dir / "journal.jsonl").stat().st_size
            run = self.runs()["runs"][0]
            self.assertEqual([(a["id"], a["status"]) for a in run["agents"]], [("aa01", "done"), ("aa02", "done"), ("aa04", "running")])
            self.assertEqual(run["tokens"], 100_000 + 150_000 + 70_000)
            with open(self.run_dir / "journal.jsonl", "a") as f:
                f.write('ult":{}}\n')
            run = self.runs()["runs"][0]
            self.assertEqual((run["done"], run["total"], run["phases"][1]["state"]), (3, 3, "done"))
        first, second = offsets
        self.assertGreater(first, 0)
        self.assertLess(second, size, "the line not written whole was read again once it was")
        self.assertGreater(second, first)

    def test_nothing_read_while_nothing_changed(self):
        self.three_agents()
        write(self.chat / "workflows/wf_1234abcd-5ef.json", {"status": "completed", "startTime": int(self.now * 1000) - 60_000})
        self.runs()
        reads = []
        for name in ("read_journal", "workflow_meta", "workflow_snapshot", "agent_progress", "read_json"):
            real = getattr(td, name)
            patcher = mock.patch.object(td, name, (lambda real, name: lambda *a, **k: reads.append(name) or real(*a, **k))(real, name))
            patcher.start()
            self.addCleanup(patcher.stop)
        cache = td.WorkflowCache(self.cache / "workflows.json")  # (its own file: read once, as each check does)
        reads.clear()
        run = self.runs(cache=cache)["runs"][0]
        self.assertEqual(run["state"], "done")
        self.assertEqual([r for r in reads if r != "read_json"], [])
        self.assertLessEqual(reads.count("read_json"), 2, "only the caches' own files")
        # a running one: its agents' transcripts go through the AgentCache, read again only once one changed
        (self.chat / "workflows/wf_1234abcd-5ef.json").unlink()
        self.runs()
        reads.clear()
        self.runs()
        self.assertEqual([r for r in reads if r != "read_json"], [])

    def test_script_meta_read_without_running_it(self):
        name, description, phases = td.workflow_meta(self.SCRIPT)
        self.assertEqual((name, description), ("fix-weeks", "Find the week bug, fix it, then review"))
        self.assertEqual(phases, [["Build", "two builders, {one} after another"], ["Review", "one reviewer, it's read-only"], ["Fix", ""]])
        self.assertEqual(td.workflow_meta("const x = 1"), ("", "", []))
        self.assertEqual(td.workflow_meta("export const meta = { name: 'cut"), ("", "", []))
        self.assertEqual(td.workflow_meta('export const meta = {description: "a \\"b\\" \\u00e9", name: `n`}')[:2], ("n", 'a "b" é'))
        # (no script: its run named by its id, the phases its agents name, in the order they started)
        (self.chat / "workflows/scripts/fix-weeks-wf_1234abcd-5ef.js").unlink()
        self.three_agents()
        run = self.runs()["runs"][0]
        self.assertEqual((run["name"], [p["title"] for p in run["phases"]]), ("wf_1234abcd-5ef", ["Build", "Review"]))

    def test_a_journal_that_names_no_label_or_phase(self):
        # (its agent's meta has them, and its model, till its replies name one)
        self.agent("bb01", "review:parser", "Review", [self.turn(30, None)[0]])
        self.journal({"type": "launched"}, {"type": "started", "key": "v2:%064x" % 7, "agentId": "bb01"})
        for _ in range(2):  # (read once, then from the cache)
            a = self.runs()["runs"][0]["agents"][0]
            self.assertEqual((a["description"], a["phase"], a["model"], a["status"]), ("review:parser", "Review", "Opus", "running"))

    def test_its_agents_whole_run_opens(self):
        self.three_agents()
        ok, _, title, markdown = td.agent_run(self.home, (), "busy", "aa03")
        self.assertTrue(ok)
        self.assertEqual(title, "review:parser")
        self.assertIn("npm test", markdown)


class TokenCountTests(unittest.TestCase):
    def test_the_unit_by_what_it_rounds_to(self):
        self.assertEqual([td.token_count(n) for n in (999, 1500, 999_949, 999_960, 2_500_000)],
                         ["999", "1.5k", "999.9k", "1.0M", "2.5M"])


class AgentRunTests(Fixture):
    """A subagent's whole run as Markdown (agent_run: what the widget opens)."""

    def setUp(self):
        super().setUp()
        d = self.home / ".claude-work/projects/-w-proj"
        write(d / "chat1.jsonl", json.dumps({"type": "user", "cwd": str(self.home / "repos/app"), "sessionId": "chat1",
                                             "timestamp": iso(self.now - 100), "message": {"content": "Fix the parser"}}) + "\n")
        self.dir = d / "chat1/subagents"
        write(self.dir / "agent-ag1.meta.json", {"agentType": "Explore", "description": "Find parse", "requestShape": "background"})

    def line(self, kind, content, ts, **kw):
        return {"type": kind, "timestamp": iso(self.now - 60 + ts), "isSidechain": True,
                "message": {"role": kind, "content": content, "model": "claude-haiku-5-5"}, **kw}

    def run_of(self, lines, agent="ag1", chat="chat1"):
        write(self.dir / f"agent-{agent}.jsonl", "".join(json.dumps(l) + "\n" for l in lines))
        return td.agent_run(self.home, [], chat, agent, ".claude-work")

    def test_the_whole_run(self):
        tool = lambda i, name, inp: {"type": "tool_use", "id": i, "name": name, "input": inp}
        result = lambda i, content, **kw: {"type": "tool_result", "tool_use_id": i, "content": content, **kw}
        listing = "\n".join(["```"] + [f"line {n}" for n in range(99)])
        ok, message, title, md = self.run_of([
            self.line("user", "Find `parse` in src/", 0),
            self.line("user", "<system-reminder>\nReport through SubagentHandback.", 0, isMeta=True),
            self.line("assistant", [{"type": "thinking", "thinking": "", "signature": "x"}], 1),
            self.line("assistant", [{"type": "thinking", "thinking": "Let me grep."}], 1),
            self.line("assistant", [{"type": "text", "text": "Looking."}], 2),
            self.line("assistant", [tool("t1", "Bash", {"command": "grep -rn parse src", "description": "Search"})], 3),
            self.line("user", [result("t1", "src/a.py:1:def parse")], 4),
            self.line("user", "The coordinator sent a message:\nAlso check tests/", 5, isMeta=True, origin={"kind": "coordinator"}),
            self.line("assistant", [tool("t2", "Edit", {"file_path": "/w/a.py", "old_string": "a", "new_string": "b"})], 6),
            self.line("user", [result("t2", [{"type": "text", "text": "File not found"}], is_error=True)], 7),
            self.line("assistant", [tool("t3", "Read", {"file_path": "/w/b.py"})], 8),
            self.line("user", [result("t3", listing)], 9),
            self.line("assistant", [tool("t4", "SubagentHandback", {"message": "## Done\nIt's in `src/a.py`"})], 70),
            self.line("user", [result("t4", "ok")], 71),
        ])
        self.assertEqual((ok, message, title), (True, "The run of “Find parse”", "Find parse"))
        head = md.split("## Task")[0]
        self.assertIn("# Find parse\n\nExplore agent · Haiku 5.5 · in the background · done after 1m 11s · 3 tool calls\n", head)
        self.assertIn("A subagent of “Fix the parser” · in ~/repos/app · started ", head)
        self.assertIn("## Task\n\nFind `parse` in src/\n\n## Steps", md)
        self.assertNotIn("system-reminder", md)
        self.assertIn("> *Thinking:* Let me grep.", md)
        self.assertIn("· Claude**\n\nLooking.", md)
        self.assertIn("**▸ Bash** · Search\n\n```bash\ngrep -rn parse src\n```\n\n*Result:*\n\n```\nsrc/a.py:1:def parse\n```", md)
        self.assertIn("· Message from the main chat**\n\n> The coordinator sent a message:\n> Also check tests/", md)
        self.assertIn("**▸ Edit** `/w/a.py`\n\n```diff\n- a\n+ b\n```\n\n*Error:*\n\n```\nFile not found\n```", md)
        # a long result is cut short, in a fence its own backticks can't close
        self.assertIn("````\n```\nline 0\n", md)
        self.assertIn(f"line {td.RUN_RESULT_LINES - 2}\n````\n*… {100 - td.RUN_RESULT_LINES} more lines*", md)
        self.assertTrue(md.split("## Report\n\n")[1].startswith("## Done\nIt's in `src/a.py`\n\n---\n*Transcript: `"))

    def test_still_running(self):
        ok, _, _, md = self.run_of([self.line("user", "Count", 0),
                                    self.line("assistant", [{"type": "tool_use", "id": "t", "name": "Bash",
                                                             "input": {"command": "seq 9"}}], 1)])
        self.assertTrue(ok)
        self.assertIn("· not finished · last step: Running seq 9 · 1 tool call", md)
        self.assertIn("## Report\n\n*None yet: it hadn't finished at ", md)

    def test_a_fork(self):
        rules = "<fork-boilerplate>\nYou are a worker fork.\n</fork-boilerplate>\n\nYour directive: Port it."
        _, _, _, md = self.run_of([
            self.line("assistant", [{"type": "tool_use", "id": "p", "name": "Agent", "input": {"prompt": "Port it."}}], 0),
            self.line("user", [{"type": "tool_result", "tool_use_id": "p", "content": None}, {"type": "text", "text": rules}], 1)])
        self.assertIn("## Task\n\nPort it.\n\n## Steps\n\n*None yet.*", md)  # not the call that started it
        self.assertIn("· 0 tool calls", md)

    def test_markdown_stays_markdown(self):
        self.assertEqual(td.closed_fences("see:\n```py\nx = 1"), "see:\n```py\nx = 1\n```")
        self.assertEqual(td.closed_fences("```\na\n```\nok"), "```\na\n```\nok")
        self.assertEqual(td.closed_fences("````\n```\nstill code"), "````\n```\nstill code\n````")
        self.assertEqual((td.code_span("a`b"), td.code_span("`x"), td.code_span("p")), ("``a`b``", "`` `x ``", "`p`"))

    def test_unknown_or_unsafe_ids(self):
        self.assertEqual(td.agent_run(self.home, [], "chat1", "nope"), (False, "Can't find that subagent's transcript", None, None))
        for chat, agent in (("chat1", "../x"), ("*", "ag1"), ("chat1", "a*")):
            self.assertFalse(td.agent_run(self.home, [], chat, agent)[0], (chat, agent))

    def test_command_line(self):
        self.run_of([self.line("user", "Count", 0)])
        out = io.StringIO()
        with mock.patch.object(td.Path, "home", return_value=self.home), contextlib.redirect_stdout(out):
            td.main(["--agent-run", "ag1", "--chat", "chat1", "--profile", ".claude-work"])
        answer = json.loads(out.getvalue())
        self.assertEqual((answer["ok"], answer["title"]), (True, "Find parse"))
        self.assertTrue(answer["markdown"].startswith("# Find parse\n"))
        with self.assertRaises(SystemExit):
            td.main(["--agent-run", "ag1"])  # which chat's?


class SharedCacheFileTests(unittest.TestCase):
    """Copies of the script that list different chats share the cache files."""

    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.dir = Path(self.tmp.name)
        self.lines = [json.dumps({"type": "user", "message": {"content": f"prompt {n}"}}) for n in range(3)]

    def transcript(self, name, lines):
        path = self.dir / f"{name}.jsonl"
        path.write_text("".join(l + "\n" for l in lines))
        return path

    def test_one_copy_keeps_the_others_entries(self):
        a, b = self.transcript("a", self.lines), self.transcript("b", self.lines)
        for path in (a, b):  # e.g. the panel lists a, the VS Code extension b
            cache = td.ChatCache(self.dir / "chats.json")
            cache.edits(path)
            cache.save()
        cache = td.ChatCache(self.dir / "chats.json")
        reads = []
        real = td.scan_edits
        with mock.patch.object(td, "scan_edits", lambda path, *rest: reads.append(path.name) or real(path, *rest)):
            self.assertEqual(cache.edits(a)["stats"]["prompts"], 3)
        self.assertEqual(reads, [])

    def test_entries_no_copy_used_for_long_go(self):
        a = self.transcript("a", self.lines)
        cache = td.ChatCache(self.dir / "chats.json")
        cache.edits(a)
        with mock.patch.object(td.time, "time", return_value=time.time() - td.CACHE_KEEP_S - 60):
            cache.save()
        later = td.ChatCache(self.dir / "chats.json")
        later.save()
        self.assertEqual(json.loads((self.dir / "chats.json").read_text())["edits"], {})

    def test_counts_what_an_older_copy_read_without_counting(self):
        path = self.transcript("a", self.lines[:1])
        cache = td.ChatCache(self.dir / "chats.json")
        cache.edits(path)
        cache.save()
        # 1.8 read on to the end and kept "stats" as it was
        path.write_text("".join(l + "\n" for l in self.lines))
        data = json.loads((self.dir / "chats.json").read_text())
        (entry,) = data["edits"].values()
        entry["size"] = path.stat().st_size
        td.write_json_atomic(self.dir / "chats.json", {**data, "edits": {td.EDIT_RECORDS + td.file_key(path.stat()): entry}})
        self.assertEqual(td.ChatCache(self.dir / "chats.json").edits(path)["stats"]["prompts"], 3)

    def test_a_failed_write_leaves_nothing_behind(self):
        # a full disk fails the write halfway; every check is a new process
        td.write_json_atomic(self.dir / "chats.json", {"version": 1})
        with self.assertRaises(TypeError):
            td.write_json_atomic(self.dir / "chats.json", {"version": 1, "edits": {"a": [1, {2}]}})
        self.assertEqual(sorted(p.name for p in self.dir.iterdir()), ["chats.json"])
        self.assertEqual(json.loads((self.dir / "chats.json").read_text()), {"version": 1})


class OneAccountTwoProfilesTests(unittest.TestCase):
    def test_a_chat_shared_between_them_counts_once(self):
        with tempfile.TemporaryDirectory() as tmp:
            home, cache, now = Path(tmp) / "home", Path(tmp) / "cache", time.time()
            for name in (".claude-a", ".claude-b"):
                write(home / name / ".claude.json", {"oauthAccount": {"accountUuid": "same"}})
            chat = home / ".claude-a/projects/p/chat.jsonl"
            write(chat, assistant("m1", now - 5, 1000) + "\n")
            (home / ".claude-b/projects/p").mkdir(parents=True)
            os.link(chat, home / ".claude-b/projects/p/chat.jsonl")  # what "Share with All Accounts" does
            (g,) = td.collect(home, cache, now=now)["groups"]
        self.assertEqual((g["tokens"]["today"]["output"], g["tokens"]["today"]["messages"]), (1000, 1))
        self.assertEqual(g["stats"]["days"][-1]["messages"], 1)

    def test_a_shared_chat_counts_once_after_its_messages_age_out(self):
        # (the caches keep each message for TOKEN_DAYS; older days are each profile's sums)
        with tempfile.TemporaryDirectory() as tmp:
            home, cache, now = Path(tmp) / "home", Path(tmp) / "cache", time.time()
            for name in (".claude-a", ".claude-b"):
                write(home / name / ".claude.json", {"oauthAccount": {"accountUuid": "same"}})
            chat = home / ".claude-a/projects/p/chat.jsonl"
            write(chat, assistant("m1", now - 10 * 86400, 1000) + "\n" + assistant("m2", now - 5, 10) + "\n")
            write(home / ".claude-a/projects/p/own.jsonl", assistant("m3", now - 10 * 86400, 200) + "\n")
            (home / ".claude-b/projects/p").mkdir(parents=True)
            os.link(chat, home / ".claude-b/projects/p/chat.jsonl")
            (g,) = td.collect(home, cache, now=now)["groups"]
        day = g["stats"]["days"][-11]
        self.assertEqual((day["output"], day["messages"], day["chats"]), (1200, 2, 2))
        self.assertEqual(g["stats"]["sum"]["output"], 1210)
        self.assertEqual(sum(m["total"] for m in g["stats"]["models"]), g["stats"]["sum"]["total"])


class ProfileNameTests(unittest.TestCase):
    def test_a_linked_profile_keeps_its_own_name(self):
        with tempfile.TemporaryDirectory() as tmp:
            home = Path(tmp)
            for name in (".claude-personal", ".claude-work"):
                (home / name / "sessions").mkdir(parents=True)
            (home / ".claude").symlink_to(home / ".claude-personal")
            labels = sorted(p.label for p in td.discover_profiles(home))
            (home / ".claude").unlink()
            (home / ".claude").symlink_to(home / ".claude-work")  # switched: the names stay
            self.assertEqual(labels, sorted(p.label for p in td.discover_profiles(home)))
            self.assertEqual(labels, ["personal", "work"])

    def test_two_folders_of_the_same_name(self):
        with tempfile.TemporaryDirectory() as tmp:
            home = Path(tmp) / "home"
            (home / ".claude/sessions").mkdir(parents=True)
            other = Path(tmp) / "data/.claude"
            (other / "sessions").mkdir(parents=True)
            profiles = td.discover_profiles(home, [str(other)])
            self.assertEqual(len({p.key for p in profiles}), 2)
            self.assertIs(next(p for p in profiles if td.matches_profile(p, str(other))).real, profiles[1].real)


class TokenCachePruneTests(Fixture):
    def test_another_copys_profiles_keep_their_caches(self):
        profiles = td.discover_profiles(self.home)
        self.cache.mkdir(parents=True, exist_ok=True)
        mine = td.token_cache_path(self.cache, profiles[0])
        theirs = self.cache / "tokens-.claude-extra-0123abcd.json"  # a profile only another copy knows
        gone = self.cache / "tokens-.claude-old-89abcdef.json"
        for f in (mine, theirs, gone):
            f.write_text("{}")
        old = time.time() - td.TOKEN_CACHE_KEEP_S - 60
        os.utime(gone, (old, old))
        td.prune_token_caches(self.cache, profiles)
        self.assertEqual(sorted(f.name for f in self.cache.glob("tokens-*.json")), sorted([mine.name, theirs.name]))

    def test_two_versions_keep_a_cache_each(self):
        # (two computers' copies on one host, one not updated yet: each would read every transcript again after the other)
        profile = td.discover_profiles(self.home)[0]
        mine = td.token_cache_path(self.cache, profile)
        with mock.patch.object(td, "CACHE_VERSION", td.CACHE_VERSION + 1):
            theirs = td.token_cache_path(self.cache, profile)
        self.assertNotEqual(mine, theirs)
        for f in (mine, theirs):
            write(f, {"version": 0})
            self.assertRegex(f.name, r"^tokens-.+-[0-9a-f]{8}\.json$")   # (a name earlier versions leave alone too)
        td.prune_token_caches(self.cache, td.discover_profiles(self.home))
        self.assertTrue(mine.exists() and theirs.exists())


class TokenScanTimeTests(Fixture):
    def test_a_scan_from_the_future_is_due(self):
        profile = td.discover_profiles(self.home)[0]
        self.cache.mkdir(parents=True, exist_ok=True)
        td.write_json_atomic(td.token_cache_path(self.cache, profile),
                             {**td.empty_token_cache(), "scannedAt": self.now + 6 * 3600})  # the clock was set back
        scans = []
        with mock.patch.object(td, "scan_transcripts", lambda p, cache, now: scans.append(now) or cache):
            td.load_token_cache(self.cache, profile, self.now, True)
        self.assertEqual(scans, [self.now])


class OutputTests(Fixture):
    def test_half_an_emoji_in_a_title_cant_break_the_output(self):
        # JavaScript can cut an emoji in half; JSON.stringify writes that as \ud83d
        title = '{"type":"ai-title","aiTitle":"Fix the \\ud83d"}\n'
        prompt = json.dumps({"type": "user", "cwd": "/tmp/x", "message": {"content": "go"}}) + "\n"
        reply = json.dumps({"type": "assistant", "cwd": "/tmp/x", "message": {"content": [{"type": "text", "text": "ok"}]}})
        write(self.home / ".claude-work/projects/-tmp-x/half-emoji.jsonl", title + prompt + reply + "\n")
        env = {**os.environ, "HOME": str(self.home), "XDG_CACHE_HOME": str(self.cache)}
        for args in ([], ["--remote"]):
            out = subprocess.run([sys.executable, "-I", str(ROOT / "package/contents/code/talpy_den.py"), "--no-tokens", *args],
                                 capture_output=True, text=True, env=env)
            self.assertEqual(out.returncode, 0, out.stderr)
            self.assertTrue(out.stdout.isascii())
            answer = json.loads(out.stdout.rsplit("@@talpy-den@@", 1)[-1])
            names = [c["name"] for g in answer["groups"] for c in g["recent"]]
            self.assertIn("Fix the \ud83d", names)

    @unittest.skipIf(sys.version_info < (3, 8), "3.7 has no pycache_prefix")
    def test_compiled_code_is_never_kept_in_the_cache(self):
        # (a container given ~/.cache could put code there that a check ran here)
        data = self.home / ".local/share"
        env = {**os.environ, "HOME": str(self.home), "XDG_CACHE_HOME": str(self.cache), "XDG_DATA_HOME": str(data)}
        out = subprocess.run([sys.executable, "-I", str(ROOT / "package/contents/code/poll.py"), "--no-tokens"],
                             capture_output=True, text=True, env=env)
        self.assertEqual(out.returncode, 0, out.stderr)
        self.assertEqual(list(self.cache.rglob("*.pyc")), [])
        self.assertTrue(list((data / "talpy-den/pycache").rglob("talpy_den.*.pyc")))


class ContentFileTests(Fixture):
    """Files a repository or a chat can name: read only when plain files, at
    most so much, however deep their JSON."""

    def test_settings_linked_to_a_device_or_a_pipe_arent_read(self):
        d = self.home / "repos/evil/.claude"
        d.mkdir(parents=True)
        os.symlink("/dev/null", d / "settings.json")  # (/dev/zero in the proof: no test of that here, it would take the memory)
        os.mkfifo(d / "settings.local.json")
        dirs = td.PlanDirs(self.cache / "plan-dirs.json", save=False)
        self.assertEqual([dirs.setting(str(d / n)) for n in ("settings.json", "settings.local.json")], [(False, None)] * 2)

    def test_a_git_file_that_is_a_pipe_isnt_read(self):
        proj, worktree = self.home / "Downloads/proj", self.home / "Downloads/wt"
        proj.mkdir(parents=True)
        os.mkfifo(proj / ".git")
        self.assertEqual(td.main_repository(proj), proj)
        (worktree / "gitdir").mkdir(parents=True)
        write(worktree / ".git", "gitdir: gitdir\n")
        os.mkfifo(worktree / "gitdir/commondir")
        self.assertEqual(td.canonical_git_root(str(worktree)), str(worktree))
        self.assertEqual(td.main_repository(worktree), worktree)

    def test_json_nested_deeper_than_python_reads_is_skipped(self):
        deep = '{"x": ' + "[" * 200000 + "]" * 200000 + "}"
        write(self.home / "repos/app/.claude/settings.local.json", deep)
        self.assertIsNone(td.read_json(self.home / "repos/app/.claude/settings.local.json"))
        title = '{"type":"ai-title","aiTitle":"Deep one"}\n'
        prompt = json.dumps({"type": "user", "cwd": "/tmp/x", "message": {"content": "go"}}) + "\n"
        reply = json.dumps({"type": "assistant", "cwd": "/tmp/x", "message": {"content": [{"type": "text", "text": "ok"}]}})
        write(self.home / ".claude-work/projects/-tmp-x/deep.jsonl", title + prompt + deep + "\n" + reply + "\n")
        result = self.collect()
        self.assertNotIn("recent chats", " ".join(result.get("errors") or []))
        self.assertIn("Deep one", [c["name"] for g in result["groups"] for c in g["recent"]])


class JsonTests(unittest.TestCase):
    """What Talpy Den writes and prints is JSON to every reader: Python's own NaN and Infinity aren't."""
    def test_a_number_json_does_not_have(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "x.json"
            td.write_json_atomic(path, {"a": [float("nan"), 1.5, {"b": float("inf")}], "c": (1, -float("inf"))})
            self.assertEqual(path.read_text(), '{"a":[null,1.5,{"b":null}],"c":[1,null]}')
            # (nor is a file of the cache's that says one taken: another program can have written it)
            for word in ("NaN", "Infinity", "1e999"):
                path.write_text('{"a": %s}' % word)
                self.assertIsNone(td.own_json(path), word)


class StateTests(Fixture):
    def test_what_talpy_den_acts_on_is_kept_out_of_the_cache(self):
        # (a container given ~/.cache could queue a task there, or change the settings every copy takes)
        write(self.cache / "queue.json", {"tasks": [{"id": "task1", "prompt": "mine"}]})
        write(self.cache / "settings.json", {"at": 1, "by": "x", "values": {"usageCap": 80}})
        self.assertEqual([t["id"] for t in td.load_queue(self.cache)], ["task1"])  # (moved over, once)
        self.assertEqual(td.shared_settings(self.cache)["values"], {"usageCap": 80})
        self.assertFalse((self.cache / "queue.json").exists() or (self.cache / "settings.json").exists())
        write(self.cache / "queue.json", {"tasks": [{"id": "task2", "prompt": "planted"}]})
        td._STATE.clear()  # (as a new check)
        self.assertEqual([t["id"] for t in td.load_queue(self.cache)], ["task1"])
        self.assertEqual(oct(td.state_dir(self.cache).stat().st_mode & 0o777), "0o700")
        fresh = Path(self.tmp.name) / "fresh/.cache/talpy-den"  # (nothing kept yet: one put there later isn't taken either)
        td.state_dir(fresh)
        write(fresh / "keep.json", {"chats": [{"chat": "planted"}]})
        td._STATE.clear()
        self.assertEqual(td.load_keep(fresh)["chats"], [])

    def test_your_stars_and_hidden_accounts_move_once_too(self):
        # (gone or forged in the cache, they'd no longer keep a chat from the cleanup)
        state = Path(self.tmp.name) / "state/cache"
        write(state / ".moved", "")  # (as an update from a version that moved the others already finds it)
        write(self.cache / "queue.json", {"tasks": [{"id": "task2", "prompt": "planted"}]})
        write(self.cache / "stars.json", {"chats": [{"id": "abcdef12", "host": "lab"}], "plans": []})
        write(self.cache / "hidden.json", {"accounts": {".claude-work": 1}})
        self.assertEqual(td.starred_of(td.load_stars(self.cache), "lab")["chats"], {"abcdef12"})
        self.assertEqual(td.load_hidden(self.cache)["accounts"], {".claude-work": 1})
        self.assertEqual(td.load_queue(self.cache), [], "the queue was moved before: never again")
        for name in ("stars.json", "hidden.json"):
            self.assertEqual(oct((state / name).stat().st_mode & 0o777), "0o600")
            os.unlink(self.cache / name)  # (what this one goes by is the state folder's)
        td._STATE.clear()
        write(self.cache / "hidden.json", {"accounts": {}})
        td.change_stars(self.cache, "chats", "beef0123")
        self.assertEqual([s["id"] for s in td.load_stars(self.cache)["chats"]], ["abcdef12", "beef0123"])
        self.assertEqual(td.load_hidden(self.cache)["accounts"], {".claude-work": 1})

    def test_a_version_that_keeps_them_in_the_cache_is_kept_up_with(self):
        # (a desktop widget updates on its own: its daily cleanup goes by the stars in the cache, this one's by the
        # state folder's; each deleted what was starred in the other)
        old = lambda: json.loads((self.cache / "stars.json").read_text())
        write(self.cache / "stars.json", {"chats": [{"id": "abcdef12", "host": ""}], "plans": []})
        td.change_stars(self.cache, "chats", "beef0123")
        self.assertEqual([c["id"] for c in old()["chats"]], ["abcdef12", "beef0123"])
        write(self.cache / "stars.json", {**old(), "plans": [{"id": "a-plan", "host": ""}]})  # (starred there since)
        self.assertEqual(td.kept_on(self.cache), ({"abcdef12", "beef0123"}, {"a-plan"}))
        self.assertEqual(td.load_stars(self.cache)["plans"], [], "spared by the cleanup, no more than that")
        td.change_stars(self.cache, "chats", "abcdef12", on=False)
        self.assertEqual(([c["id"] for c in old()["chats"]], [p["id"] for p in old()["plans"]]), (["beef0123"], ["a-plan"]))
        self.assertEqual(td.kept_on(self.cache)[0], {"beef0123"})
        for bad in ("{", "[]"):
            write(self.cache / "stars.json", bad)  # (damaged by another program: nothing stops)
            self.assertEqual(td.kept_on(self.cache), ({"beef0123"}, set()))
        td.hide_item(self.cache, "plans", "a-plan")
        self.assertIn("a-plan", json.loads((self.cache / "hidden.json").read_text())["plans"])
        td.show_hidden(self.cache, "plans")
        self.assertEqual((td.load_hidden(self.cache)["plans"], td.load_hidden(self.cache, older=True)["plans"]), ({}, {}))

    def test_they_move_on_a_disk_without_hard_links_too(self):
        write(self.cache / "stars.json", {"chats": [{"id": "abcdef12", "host": ""}], "plans": []})
        with mock.patch.object(os, "link", side_effect=OSError(errno.EPERM, "Operation not permitted")):
            state = td.state_dir(self.cache)
            with self.assertRaises(FileExistsError):
                td.write_atomic(state / "stars.json", b"{}", new=True)
        os.unlink(self.cache / "stars.json")
        self.assertEqual([c["id"] for c in td.load_stars(self.cache)["chats"]], ["abcdef12"])
        self.assertEqual([p.name for p in state.iterdir() if p.name.endswith(".tmp")], [])

    def test_what_couldnt_be_moved_still_counts_and_moves_later(self):
        write(self.cache / "stars.json", {"chats": [{"id": "abcdef12", "host": ""}], "plans": []})
        with mock.patch.object(td, "write_atomic", side_effect=OSError(errno.ENOSPC, "No space left on device")):
            state = td.state_dir(self.cache)
        self.assertFalse((state / "stars.json").exists() or (state / ".moved-lists").exists())
        self.assertEqual([c["id"] for c in td.load_stars(self.cache)["chats"]], ["abcdef12"])
        self.assertEqual(td.kept_on(self.cache), ({"abcdef12"}, set()))
        text = (self.cache / "stars.json").read_text()
        write(self.cache / "stars.json", "{")
        with self.assertRaisesRegex(OSError, "can't be read"):   # (what's starred isn't known: the cleanup deletes nothing)
            td.kept_on(self.cache)
        write(self.cache / "stars.json", text)
        td._STATE.clear()  # (the next check)
        td.state_dir(self.cache)
        self.assertTrue((state / "stars.json").exists() and (state / ".moved-lists").exists())

    @unittest.skipIf(os.geteuid() == 0, "as root a folder's mode doesn't stop a write")
    def test_a_state_folder_that_isnt_yours_says_so(self):
        write(self.cache / "stars.json", {"chats": [{"id": "abcdef12", "host": ""}], "plans": []})
        above = Path(self.tmp.name) / "state"
        above.mkdir()
        above.chmod(0o555)
        try:
            self.assertEqual([c["id"] for c in td.load_stars(self.cache)["chats"]], ["abcdef12"])
            with self.assertRaises(OSError) as refused:
                td.change_stars(self.cache, "chats", "beef0123")
        finally:
            above.chmod(0o755)
        self.assertRegex(str(refused.exception), r"^Talpy Den can't write to its folder .*state/cache \(Permission denied\)\. "
                                                 r"If it isn't yours, take it back: sudo chown -R \"\$USER\" .*state$")

    def test_nothing_in_the_cache_names_a_program_or_a_hosts_command(self):
        planted = self.cache / "x"
        write(planted, "#!/bin/sh\n")
        planted.chmod(0o755)
        write(self.cache / "claude.json", {"at": self.now, "path": str(planted), "bundled": str(planted), "stamp": []})
        write(self.cache / "hosts/lab.json", {"at": 1, "answer": {"ok": True, "result": {"groups": []}}})
        with mock.patch.object(td, "find_claude", return_value="claude"), mock.patch.object(td, "bundled_claude", return_value=None):
            self.assertIsNone(td.cached_find_claude(self.home, self.cache, self.now))
        self.assertIsNone(td.host_answer_for_keep(self.cache, "lab"))
        self.assertFalse((self.cache / "claude.json").exists() or (self.cache / "hosts").exists(), "gone from there")


class MarkTests(Fixture):
    """A chat's colour and Notify me (marks.json): kept as its star and keep going are, every client of the core
    shows them through this computer's status; with what Talpy Den acts on, since Notify me off silences a chat."""

    ID = "0b1c2d3e-aaaa-bbbb-cccc-1234567890ab"
    NEW = "9a8b7c6d-0000-4000-8000-000000000003"

    def test_mark_round_trip(self):
        td.change_mark(self.cache, self.ID, color="red")
        td.change_mark(self.cache, self.ID, notify=False)  # (the colour kept: only what's given changes)
        self.assertEqual(td.load_marks(self.cache)["chats"], [{"id": self.ID, "host": "", "color": "red", "notify": False}])
        td.change_mark(self.cache, self.ID, color=None, notify=True)  # (no colour, Notify me on: nothing left to keep)
        self.assertEqual(td.load_marks(self.cache)["chats"], [])
        self.assertEqual(json.loads((td.state_dir(self.cache) / "marks.json").read_text()), {"chats": []})

    def test_marks_kept_with_the_state_files(self):
        # (a program given ~/.cache must not be able to silence a chat's notifications)
        self.cache.mkdir(parents=True, exist_ok=True)
        td.change_mark(self.cache, self.ID, notify=False)
        self.assertTrue((td.state_dir(self.cache) / "marks.json").is_file())
        self.assertEqual([p.name for p in self.cache.rglob("marks.json")], [])

    def test_a_marks_file_in_the_cache_is_never_taken(self):
        # (no version ever kept marks.json in the cache: the first check's move from there takes the other state
        # files, never one planted there before it, which would silence a chat)
        self.assertNotIn("marks.json", td.STATE_FILES)
        self.cache.mkdir(parents=True, exist_ok=True)
        (self.cache / "marks.json").write_text(json.dumps({"chats": [{"id": self.ID, "host": "", "color": None, "notify": False}]}))
        state = td.state_dir(self.cache)
        self.assertFalse((state / "marks.json").exists())
        self.assertEqual(td.load_marks(self.cache)["chats"], [])

    def test_marks_refuse_what_isnt_one(self):
        td.change_mark(self.cache, self.ID, color="blue")
        path = td.state_dir(self.cache) / "marks.json"
        before = path.read_bytes()
        for bad in ({"chat_id": self.ID, "color": "mauve"}, {"chat_id": "../x", "color": "red"},
                    {"chat_id": "--screenshot", "notify": False}, {"chat_id": self.ID, "host": "-oProxyCommand=x", "color": "red"}):
            with self.subTest(**bad), self.assertRaises(ValueError):
                td.change_mark(self.cache, **bad)
        self.assertEqual(path.read_bytes(), before)
        # (the core's CHAT_COLORS, and the two it no longer offers: a chat given one before keeps it)
        types = (ROOT / "core/src/shared/types.ts").read_text(encoding="utf-8")
        offered = re.search(r"export const CHAT_COLORS = \[(.*?)\] as const;", types).group(1)
        self.assertEqual(td.MARK_COLORS, (*re.findall(r'"(\w+)"', offered), "black", "white"))

    def test_marks_follow_a_moved_chat(self):
        # (Claude moved it to the background under a new id: its colour and Notify me go with it, as its star does)
        td.change_mark(self.cache, self.ID, color="green")
        self.assertEqual(td.marked_chats(self.cache, {self.ID: self.NEW}), [{"chat": self.NEW, "host": "", "color": "green"}])
        # an SSH host's, kept here: its answer that says it moved moves it (this computer's of that id stays)
        td.change_mark(self.cache, self.ID, "box", notify=False)
        stars = td.starred_of(td.load_stars(self.cache), "box")
        kept = [k for k in td.load_keep(self.cache)["chats"] if k["host"] == "box"]
        td.follow_host_moves(self.cache, "box", {self.ID: self.NEW}, stars, kept)
        self.assertEqual(td.load_marks(self.cache)["chats"], [{"id": self.ID, "host": "", "color": "green"},
                                                                {"id": self.NEW, "host": "box", "notify": False}])
        # this computer's: moved in the file too, by the check that says it moved; a mark given under the new id
        # since (the only one a page knows) is the one kept
        td.change_mark(self.cache, self.NEW, color="blue")
        td.marks_moved(self.cache, {self.ID: self.NEW})
        self.assertEqual(td.load_marks(self.cache)["chats"], [{"id": self.NEW, "host": "box", "notify": False},
                                                                {"id": self.NEW, "host": "", "color": "blue"}])
        self.assertEqual(td.marked_chats(self.cache, {self.ID: self.NEW}), [{"chat": self.NEW, "host": "box", "notify": False},
                                                                           {"chat": self.NEW, "host": "", "color": "blue"}])

    def test_a_hold_is_kept_with_the_marks_and_goes_only_as_asked(self):
        # (a chat put aside while it needed you, Mark as Done or Snooze: kept beside its colour; taken off
        # with held_at only while it's that hold, so the core's clear of a stale one never takes one put since)
        hold = {"kind": "snooze", "at": 1000, "until": 5000, "said": "0123abcd", "ask": "toolu_01X"}
        td.change_mark(self.cache, self.ID, color="red")
        td.change_mark(self.cache, self.ID, hold=hold)
        self.assertEqual(td.load_marks(self.cache)["chats"], [{"id": self.ID, "host": "", "color": "red", "hold": hold}])
        self.assertEqual(td.marked_chats(self.cache), [{"chat": self.ID, "host": "", "color": "red", "hold": hold}])
        td.change_mark(self.cache, self.ID, hold=None, held_at=999)  # (another hold's: this one stays)
        self.assertEqual(td.load_marks(self.cache)["chats"][0]["hold"], hold)
        td.change_mark(self.cache, self.ID, hold=None, held_at=1000)
        self.assertEqual(td.load_marks(self.cache)["chats"], [{"id": self.ID, "host": "", "color": "red"}])
        # a hold alone is kept (no colour, Notify me on), and its entry goes with it
        done = {"kind": "done", "at": 2000, "until": None, "said": "ffffffff", "ask": None}
        td.change_mark(self.cache, self.ID, "box", hold=done)
        self.assertEqual(td.load_marks(self.cache)["chats"][1], {"id": self.ID, "host": "box", "hold": done})
        td.change_mark(self.cache, self.ID, "box", hold=None)
        self.assertEqual(len(td.load_marks(self.cache)["chats"]), 1)
        # what isn't one: refused, and one in the file that isn't is left out
        for bad in ({"kind": "later"}, dict(done, until=9000), dict(hold, said="words"), dict(hold, ask="a b"), dict(hold, at=0)):
            with self.subTest(bad=bad), self.assertRaises(ValueError):
                td.change_mark(self.cache, self.ID, hold=bad)
        path = td.state_dir(self.cache) / "marks.json"
        path.write_text(json.dumps({"chats": [{"id": self.ID, "host": "", "hold": dict(hold, kind="later")}]}))
        self.assertEqual(td.load_marks(self.cache)["chats"], [])

    def test_a_hold_follows_a_moved_chat(self):
        # (as its colour: Claude moved it to the background under a new id)
        hold = {"kind": "done", "at": 1000, "until": None, "said": "0123abcd", "ask": None}
        td.change_mark(self.cache, self.ID, hold=hold)
        self.assertEqual(td.marked_chats(self.cache, {self.ID: self.NEW}), [{"chat": self.NEW, "host": "", "hold": hold}])
        td.marks_moved(self.cache, {self.ID: self.NEW})
        self.assertEqual(td.load_marks(self.cache)["chats"], [{"id": self.NEW, "host": "", "hold": hold}])

    def test_a_deleted_chat_takes_its_mark_along(self):
        # (as its star: sharing.delete_chat here, remote.delete for a host's, forget_deleted)
        td.change_mark(self.cache, self.ID, color="red")
        td.change_mark(self.cache, self.ID, "box", notify=False)
        td.change_mark(self.cache, "other", color="green")
        td.forget_deleted(self.cache, "chats", self.ID, "box")
        self.assertEqual(td.load_marks(self.cache)["chats"], [{"id": self.ID, "host": "", "color": "red"},
                                                                {"id": "other", "host": "", "color": "green"}])
        td.forget_deleted(self.cache, "chats", self.ID)
        td.forget_deleted(self.cache, "plans", "other")  # (a plan of that name isn't the chat)
        td.forget_deleted(self.cache, "memories", "other")
        self.assertEqual(td.load_marks(self.cache)["chats"], [{"id": "other", "host": "", "color": "green"}])

    def test_marks_hold_when_moving_them_fails(self):
        # (a move that can't be written, a read-only state folder say: the status still lists every mark, so no quiet
        # chat notifies, and a host's other moves still go on; its next answer that says it moved moves the mark)
        td.change_mark(self.cache, self.ID, "box", notify=False)
        td.change_stars(self.cache, "chats", self.ID, "box")
        td.keep_chat(self.cache, ".claude", self.ID, "Fix it", "/tmp/x", host="box")
        stars = td.starred_of(td.load_stars(self.cache), "box")
        kept = [k for k in td.load_keep(self.cache)["chats"] if k["host"] == "box"]
        with mock.patch.object(td, "marks_moved", side_effect=OSError("Read-only file system")):
            td.follow_host_moves(self.cache, "box", {self.ID: self.NEW}, stars, kept)
        self.assertEqual(td.starred_of(td.load_stars(self.cache), "box")["chats"], {self.NEW})
        self.assertEqual([k["chat"] for k in td.load_keep(self.cache)["chats"]], [self.NEW])
        self.assertEqual(td.load_marks(self.cache)["chats"], [{"id": self.ID, "host": "box", "notify": False}])
        td.follow_host_moves(self.cache, "box", {self.ID: self.NEW}, stars, kept)
        self.assertEqual(td.load_marks(self.cache)["chats"], [{"id": self.NEW, "host": "box", "notify": False}])
        # this computer's status
        xdg = Path(self.tmp.name) / "xdg"
        env = {k: v for k, v in os.environ.items() if k != "XDG_STATE_HOME"}
        env.update(HOME=str(self.home), XDG_CACHE_HOME=str(xdg))
        with mock.patch.dict(os.environ, env, clear=True):
            td.change_mark(td.cache_dir(self.home), self.ID, notify=False)
            with mock.patch.object(td, "marks_moved", side_effect=OSError("Read-only file system")), \
                    contextlib.redirect_stdout(io.StringIO()) as out:
                td.main(["--no-tokens", "--usage-refresh", "0"])
        answer = json.loads(out.getvalue().rsplit("@@talpy-den@@", 1)[-1])
        self.assertEqual(answer["marks"], [{"chat": self.ID, "host": "", "notify": False}])
        self.assertIn("chats' colors and Notify Me: Read-only file system", answer["errors"])

    def test_status_lists_marks(self):
        # this computer's status lists them, an SSH host's chats' too (kept here, as their stars); an SSH host's own
        # status none, whatever its marks.json says
        xdg = Path(self.tmp.name) / "xdg"
        env = {k: v for k, v in os.environ.items() if k != "XDG_STATE_HOME"}
        env.update(HOME=str(self.home), XDG_CACHE_HOME=str(xdg))
        with mock.patch.dict(os.environ, env, clear=True):
            td.change_mark(td.cache_dir(self.home), self.ID, color="red")
            td.change_mark(td.cache_dir(self.home), self.ID, "box", notify=False)
        for args, marks in (([], [{"chat": self.ID, "host": "", "color": "red"}, {"chat": self.ID, "host": "box", "notify": False}]),
                            (["--remote"], [])):
            out = subprocess.run([sys.executable, "-I", str(ROOT / "package/contents/code/talpy_den.py"), "--no-tokens", *args],
                                 capture_output=True, text=True, env=env)
            self.assertEqual(out.returncode, 0, out.stderr)
            answer = json.loads(out.stdout.rsplit("@@talpy-den@@", 1)[-1])
            self.assertEqual(answer.get("marks", []), marks, args)
            self.assertTrue(args or "marks" in answer)


    def test_status_lists_other_agents_chats_stars_and_hides(self):
        # another coding agent's chat starred or hidden here, by its profile and id (a claude-acp chat has the id of the
        # Claude chat it is: neither stars nor hides the other): listed for the core, which lists those chats; a Claude
        # chat's star and Hide stay as they were, and none of them is listed so
        agent = "acp:claude-acp|" + self.ID
        xdg = Path(self.tmp.name) / "xdg"
        env = {k: v for k, v in os.environ.items() if k != "XDG_STATE_HOME"}
        env.update(HOME=str(self.home), XDG_CACHE_HOME=str(xdg))
        with mock.patch.dict(os.environ, env, clear=True):
            cache = td.cache_dir(self.home)
            for chat, host in ((agent, ""), (agent, "box"), (self.ID, ""), ("acp:claude-acp|a/b", "")):
                td.change_stars(cache, "chats", chat, host)
            # (a host's, a container's: by its machine after "@")
            td.save_dismissed(cache, {agent: 1700000000000, self.ID: 1700000000000, "acp:x": 1700000000000, agent + "@box": 1700000000001,
                                      agent + "@podman:web@box": 1700000000002, agent + "@": 1, agent + "@a/b": 1, agent + "@-x": 1})
            self.assertEqual(td.agent_chat_marks(td.load_stars(cache), td.load_dismissed(cache)),
                             {"agentStars": [{"chat": agent, "host": ""}, {"chat": agent, "host": "box"}],
                              "agentHidden": {agent: 1700000000000, agent + "@box": 1700000000001, agent + "@podman:web@box": 1700000000002}})
            # (none of another agent's: nothing listed, the status as it was)
            self.assertEqual(td.agent_chat_marks({"chats": [{"id": self.ID, "host": ""}], "plans": []}, {self.ID: 1700000000000}), {})
        for args, stars in (([], [{"chat": agent, "host": ""}, {"chat": agent, "host": "box"}]), (["--remote"], None)):
            out = subprocess.run([sys.executable, "-I", str(ROOT / "package/contents/code/talpy_den.py"), "--no-tokens", *args],
                                 capture_output=True, text=True, env=env)
            self.assertEqual(out.returncode, 0, out.stderr)
            answer = json.loads(out.stdout.rsplit("@@talpy-den@@", 1)[-1])
            self.assertEqual(answer.get("agentStars"), stars, args)
            self.assertEqual("agentHidden" in answer, not args, args)

    def test_status_lists_other_agents_marks_from_what_it_read_and_none_when_there_are_none(self):
        # (another agent's stars and Hide come from the stars and hidden chats the check read already: neither file read
        # again; a Claude chat's star and Hide alone: nothing listed, the status as it was before agents)
        xdg = Path(self.tmp.name) / "xdg"
        env = {k: v for k, v in os.environ.items() if k != "XDG_STATE_HOME"}
        env.update(HOME=str(self.home), XDG_CACHE_HOME=str(xdg))
        with mock.patch.dict(os.environ, env, clear=True):
            cache = td.cache_dir(self.home)
            td.change_stars(cache, "chats", self.ID)
            td.save_dismissed(cache, {self.ID: int(time.time() * 1000)})
            with mock.patch.object(td, "load_stars", wraps=td.load_stars) as stars, \
                    mock.patch.object(td, "load_dismissed", wraps=td.load_dismissed) as hidden, \
                    contextlib.redirect_stdout(io.StringIO()) as out:
                td.main(["--no-tokens", "--usage-refresh", "0"])
        answer = json.loads(out.getvalue().rsplit("@@talpy-den@@", 1)[-1])
        self.assertEqual((stars.call_count, hidden.call_count), (1, 1))
        self.assertFalse({"agentStars", "agentHidden"} & set(answer))

class RecentProjectTests(Fixture):
    def test_newest_first_skipping_gone_and_scratch_folders(self):
        real_a, real_b = self.home / "repos/a", self.home / "repos/b"
        real_a.mkdir(parents=True)
        real_b.mkdir(parents=True)
        scratch = self.home / ".claude-work/jobs/x/tmp/proj"
        scratch.mkdir(parents=True)
        lines = [{"project": str(real_a), "timestamp": 1000}, {"project": str(real_b), "timestamp": 3000},
                 {"project": str(self.home / "gone"), "timestamp": 4000}, {"project": str(scratch), "timestamp": 5000},
                 {"project": str(real_a), "timestamp": 2000}]
        write(self.home / ".claude-work/history.jsonl", "\n".join(json.dumps(l) for l in lines) + "\n")
        work = self.group(self.collect(with_tokens=False), "work")
        self.assertEqual([p["short"] for p in work["projects"]], ["~/repos/b", "~/repos/a"])
        self.assertEqual(work["chatProfile"], ".claude-work")


class DismissTests(Fixture):
    def test_hidden_while_done_back_when_active(self):
        td.private_dir(self.cache)
        now = int(self.now * 1000)
        td.save_dismissed(self.cache, {"bgdone": now, "busy": now, "gone": now, "long-gone": now - td.DISMISSED_KEEP_MS - 1})
        r = self.collect(with_tokens=False)
        shown = {s["sessionId"] for g in r["groups"] for s in g["sessions"]}
        self.assertNotIn("bgdone", shown)              # finished: hidden
        self.assertIn("busy", shown)                   # working: never hidden
        self.assertEqual((r["dismissed"], r["counts"]["done"]), (1, 0))
        # one that's active again is forgotten; one not listed now may be by
        # another copy of the script (other settings): forgotten after a while
        self.assertEqual(set(td.load_dismissed(self.cache)), {"bgdone", "gone"})

    def test_another_agents_chat_hidden_by_its_profile_and_id_hides_no_claude_chat(self):
        # (a claude-acp chat has the id of the Claude chat it is: hidden by "acp:claude-acp|<id>", which no Claude
        # row is, so the Claude chat of that id stays listed; the core hides the agent's row: agentHidden)
        td.private_dir(self.cache)
        now = int(self.now * 1000)
        td.save_dismissed(self.cache, {"acp:claude-acp|bgdone": now})
        r = self.collect(with_tokens=False)
        self.assertIn("bgdone", {s["sessionId"] for g in r["groups"] for s in g["sessions"]})
        self.assertEqual(r["dismissed"], 0)
        self.assertEqual(r["agentHidden"], {"acp:claude-acp|bgdone": now})
        self.assertNotIn("agentStars", r)

    def test_a_chat_a_limit_stopped_with_no_process_can_be_hidden(self):
        # (a background chat a usage limit stopped, let go of by Claude's service: "Limit reset · go on",
        # Not open, idle. It had no Hide, and a hidden one came back: only finished rows stayed hidden)
        stop = {"kind": "limit", "over": True}
        self.assertTrue(td.row_over({"state": "done", "pid": 7, "stopped": None}))
        self.assertTrue(td.row_over({"state": "idle", "pid": None, "stopped": stop}))
        self.assertFalse(td.row_over({"state": "idle", "pid": 7, "stopped": stop}))      # (its Claude still runs: Stop first)
        self.assertFalse(td.row_over({"state": "idle", "pid": None, "stopped": None}))

    def test_a_chat_waiting_for_you_with_nothing_running_can_be_hidden(self):
        # (a background chat Claude's service let go of while it waited for you: listed for good, with no
        # Stop, as nothing of it runs; one whose Claude runs and asks you something keeps no Hide)
        self.assertTrue(td.row_over({"state": "waiting", "pid": None, "stopped": None}))
        self.assertFalse(td.row_over({"state": "waiting", "pid": 7, "stopped": None}))

    def test_removing_while_a_check_runs(self):
        td.private_dir(self.cache)
        td.save_dismissed(self.cache, {"busy": int(self.now * 1000)})
        real, landed = td.load_dismissed, []
        def load_then_remove(root):  # jump.py --dismiss lands right after the check read the file
            sessions = real(root)
            if not landed:
                landed.append(True)
                with mock.patch.object(td, "load_dismissed", real):
                    td.change_dismissed(root, add="bgdone")
            return sessions
        with mock.patch.object(td, "load_dismissed", load_then_remove):
            self.collect(with_tokens=False)
        self.assertEqual(set(td.load_dismissed(self.cache)), {"bgdone"})


class BookmarkStoreTests(unittest.TestCase):
    """Talpy Chat's bookmarks, kept in the widget's cache (talpy_den's bookmarked messages)."""

    CHAT = "11111111-2222-3333-4444-555555555555"

    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.cache = Path(tmp.name) / "cache"
        old = os.umask(0o022)  # (what most desktops have: the files are private whatever it is)
        self.addCleanup(os.umask, old)

    def mark(self, key, on=True, kind="claude", at=1000, text="a reply", now=5000, chat=CHAT, host=""):
        return td.change_bookmark(self.cache, chat, host, key, on, kind, at, text, now_ms=now)

    def keys(self, marks):
        return [m["key"] for m in marks]

    def test_adding_and_removing_twice_change_once_and_the_list_keeps_the_chats_order(self):
        ok, said, marks, v = self.mark("msg_b", at=2000, now=5000)
        self.assertEqual((ok, said, v), (True, "", 5000))
        self.assertEqual(marks, [{"key": "msg_b", "kind": "claude", "at": 2000, "text": "a reply", "made": 5000}])
        self.assertEqual(self.mark("msg_b", at=2000, now=6000), (True, "", marks, 5000))  # (nothing written)
        self.mark("uuid-a", kind="you", at=1000, text="mine", now=7000)
        ok, _, marks, v = self.mark("msg_c", at=2000, now=4000)  # (written as msg_b, bookmarked before it)
        self.assertEqual((self.keys(marks), v), (["uuid-a", "msg_c", "msg_b"], 7001))
        self.assertEqual(td.load_bookmarks(self.cache, self.CHAT), (marks, 7001))
        ok, said, marks, v = self.mark("msg_c", on=False, now=8000)
        self.assertEqual((ok, said, self.keys(marks), v), (True, "", ["uuid-a", "msg_b"], 8000))
        self.assertEqual(self.mark("msg_c", on=False, now=9000), (True, "", marks, 8000))
        self.assertEqual(self.mark("never-there", on=False, kind="", now=9000), (True, "", marks, 8000))
        # removing needs no kind; a key Claude Code gives a queued prompt or a host's message is one too
        self.assertEqual(self.mark("queued-1730000000000", kind="you", now=9500)[3], 9500)
        self.assertTrue(self.mark("msg_01AbC:x@y.z", now=9600)[0])

    def test_the_text_is_one_line_of_140_characters_at_most(self):
        text = self.mark("k1", text="  line one\n\n  line\ttwo  \r\n")[2][0]["text"]
        self.assertEqual(text, "line one line two")
        text = self.mark("k2", text="x" * 500)[2][1]["text"]
        self.assertEqual(text, "x" * 139 + "…")
        self.assertEqual(len(text), td.BOOKMARK_TEXT)
        self.assertEqual(self.mark("k3", text="y" * 140)[2][2]["text"], "y" * 140)  # (not cut)
        self.assertEqual(self.mark("k4", text="word " * 100)[2][3]["text"][-6:], " word…")
        self.assertEqual(self.mark("k5", text="")[2][4]["text"], "")

    def test_what_it_refuses(self):
        for key in ("pending-3", "a/b", "--off", "-x", "", "a b", "k\n", "x" * 201, "ü", None, 7):
            self.assertEqual(self.mark(key), (False, "Which message?", [], 0), key)
        self.assertEqual(self.mark("x" * 200)[:2], (True, ""))
        for kind in ("tool", "", None, "you "):
            ok, said, marks, v = self.mark("k1", kind=kind)
            self.assertEqual((ok, said, self.keys(marks), v), (False, "Which message?", ["x" * 200], 5000), kind)
        self.assertTrue(self.mark("x" * 200, on=False, kind="tool", now=6000)[0])  # (removing: any kind)
        for chat in ("..", ".", "a/b", "", "-x", "a\0b", None):
            self.assertEqual(self.mark("k1", chat=chat), (False, f"Not a chat: {chat}", [], 0), chat)
        self.assertEqual(os.listdir(self.cache / "bookmarks"), [self.CHAT + ".json"])

    def test_a_chat_keeps_up_to_100(self):
        for n in range(td.BOOKMARKS_MAX):
            self.mark(f"k{n}", at=n, now=5000 + n)
        ok, said, marks, v = self.mark("k100", at=100, now=9000)
        self.assertEqual((ok, said, len(marks), v), (False, "A chat keeps up to 100 bookmarks: remove one first",
                                                     100, 5099))
        self.assertNotIn("k100", self.keys(td.load_bookmarks(self.cache, self.CHAT)[0]))
        self.assertEqual(self.mark("k5", at=5, now=9000)[:2], (True, ""))  # (one it has: done)
        self.mark("k5", on=False, now=9001)
        ok, _, marks, v = self.mark("k100", at=100, now=9002)
        self.assertEqual((ok, len(marks), marks[-1]["key"], v), (True, 100, "k100", 9002))

    def test_the_files_are_private_and_written_in_one_go(self):
        with mock.patch.object(td, "write_json_atomic", wraps=td.write_json_atomic) as write_json:
            self.mark("k1", host="build-box")
            self.mark("k1")
        self.assertEqual([c[1] for c in write_json.call_args_list], [{"private": True}] * 2)
        root = self.cache / "bookmarks"
        host = root / ("host-" + td.short_id("build-box"))
        self.assertEqual(sorted(os.listdir(root)), sorted([self.CHAT + ".json", host.name]))  # (nothing left over)
        self.assertEqual(os.listdir(host), [self.CHAT + ".json"])
        for folder in (root, host):
            self.assertEqual(stat.S_IMODE(folder.stat().st_mode), 0o700, folder)
            self.assertEqual(stat.S_IMODE((folder / (self.CHAT + ".json")).stat().st_mode), 0o600)
        self.assertEqual(json.loads((root / (self.CHAT + ".json")).read_text()),
                         {"chat": self.CHAT, "host": "", "v": 5000, "marks": [
                             {"key": "k1", "kind": "claude", "at": 1000, "text": "a reply", "made": 5000}]})
        # a write that fails changes nothing and says why
        before = (root / (self.CHAT + ".json")).read_bytes()
        with mock.patch.object(td, "write_json_atomic", side_effect=OSError(28, "No space left on device")):
            ok, said, marks, v = self.mark("k2", now=6000)
        self.assertEqual((ok, said, self.keys(marks), v), (False, "No space left on device", ["k1"], 5000))
        self.assertEqual((root / (self.CHAT + ".json")).read_bytes(), before)

    def test_v_grows_with_every_change_and_an_emptied_list_keeps_its_file(self):
        self.assertEqual(self.mark("k1", now=5000)[3], 5000)
        self.assertEqual(self.mark("k2", now=3000)[3], 5001)  # (a clock set back: still newer)
        self.assertEqual(self.mark("k1", on=False, now=5001)[3], 5002)
        self.assertEqual(self.mark("k2", on=False, now=9000)[3], 9000)
        self.assertTrue((self.cache / "bookmarks" / (self.CHAT + ".json")).exists())
        self.assertEqual(td.load_bookmarks(self.cache, self.CHAT), ([], 9000))
        self.assertEqual(self.mark("k3", now=9000)[3], 9001)
        # pane.py's answer carries the list once the chat has a file (an empty one too), else nothing
        self.mark("k3", on=False, now=9500)
        self.assertEqual(td.bookmarks_answer({"ok": True}, self.cache, self.CHAT),
                         {"ok": True, "bookmarks": [], "bookmarksV": 9500})
        self.assertEqual(td.bookmarks_answer({"ok": True}, self.cache, "other-chat"), {"ok": True})
        self.assertEqual(td.load_bookmarks(self.cache, "other-chat"), ([], 0))

    def test_a_hosts_file_is_under_a_hash_of_its_name(self):
        _, _, marks, _ = self.mark("k1", host="build-box")
        path = self.cache / "bookmarks" / ("host-" + td.short_id("build-box")) / (self.CHAT + ".json")
        self.assertEqual(td.bookmarks_path(self.cache, self.CHAT, "build-box"), path)
        self.assertTrue(path.exists())
        self.assertEqual(td.load_bookmarks(self.cache, self.CHAT, "build-box"), (marks, 5000))
        self.assertEqual(td.load_bookmarks(self.cache, self.CHAT), ([], 0))  # (this computer's chat of that id)
        for host in ("..", "../..", "a/../../b"):
            self.mark("k1", host=host)
            where = td.bookmarks_path(self.cache, self.CHAT, host)
            self.assertEqual(where.parent.parent, self.cache / "bookmarks", host)
            self.assertTrue(where.exists(), host)
            self.assertEqual(where.resolve().parent.parent, (self.cache / "bookmarks").resolve(), host)
        found = [str(p.relative_to(self.cache)) for p in self.cache.rglob("*")]
        self.assertFalse([p for p in found if "build-box" in p or ".." in p], found)

    def test_malformed_entries_are_left_out(self):
        path = self.cache / "bookmarks" / (self.CHAT + ".json")
        good = {"key": "k1", "kind": "you", "at": 10, "text": "hi", "made": 20}
        write(path, {"chat": self.CHAT, "v": 7, "marks": [
            {"key": "k2", "kind": "claude", "at": 5, "text": "a\nb", "made": "soon"}, good, dict(good, text="twice"),
            {"key": "k3", "kind": "tool"}, {"key": "pending-1", "kind": "you"}, {"kind": "you"}, "k4", None,
            {"key": "k5", "kind": "claude", "at": True, "text": ["x"]}]})
        self.assertEqual(td.load_bookmarks(self.cache, self.CHAT), ([
            {"key": "k5", "kind": "claude", "at": 0, "text": "", "made": 0},
            {"key": "k2", "kind": "claude", "at": 5, "text": "a b", "made": 0}, good], 7))
        write(path, {"v": "x", "marks": {}})
        self.assertEqual(td.load_bookmarks(self.cache, self.CHAT), ([], 1))
        for broken in ("{", "[]", "x" * (td.BOOKMARKS_READ + 1)):
            write(path, broken)
            self.assertEqual(td.load_bookmarks(self.cache, self.CHAT), ([], 0))

    def test_a_full_list_of_the_longest_marks_is_read_back(self):
        for n in range(td.BOOKMARKS_MAX):
            self.mark(f"{n:03d}" + "k" * 197, text="\U0001F600" * 500, now=5000 + n)
        path = self.cache / "bookmarks" / (self.CHAT + ".json")
        self.assertLess(path.stat().st_size, td.BOOKMARKS_READ)
        marks, v = td.load_bookmarks(self.cache, self.CHAT)
        self.assertEqual((len(marks), v, marks[0]["text"]), (100, 5099, "\U0001F600" * 139 + "…"))

    def test_writes_at_once_all_land(self):
        import threading
        threads = [threading.Thread(target=self.mark, args=(f"k{n}",), kwargs={"now": 5000 + n}) for n in range(12)]
        for t in threads:
            t.start()
        for t in threads:
            t.join()
        marks, v = td.load_bookmarks(self.cache, self.CHAT)
        self.assertEqual((sorted(self.keys(marks)), v >= 5011), (sorted(f"k{n}" for n in range(12)), True))
        self.assertEqual(sorted(os.listdir(self.cache / "bookmarks")), [self.CHAT + ".json"])

    def test_a_moved_chats_bookmarks_follow_it(self):
        self.mark("k1", at=1, text="old one", chat="old-1", now=5000)
        self.mark("k2", at=2, text="old two", chat="old-1", now=5001)
        self.mark("k2", at=2, text="new two", chat="new-1", now=6000)
        self.mark("k3", at=3, chat="new-1", now=6001)
        self.mark("h1", chat="old-1", host="build-box")
        before = int(time.time() * 1000)
        td.bookmarks_moved(self.cache, {"old-1": "mid-1", "mid-1": "new-1", "gone": "new-2"})
        marks, v = td.load_bookmarks(self.cache, "new-1")
        self.assertEqual([(m["key"], m["text"], m.get("from")) for m in marks],
                         [("k1", "old one", "old-1"), ("k2", "new two", None), ("k3", "a reply", None)])
        self.assertGreaterEqual(v, before)
        self.assertEqual(td.load_bookmarks(self.cache, "old-1"), ([], 0))
        self.assertFalse((self.cache / "bookmarks" / "old-1.json").exists())
        self.assertFalse((self.cache / "bookmarks" / "new-2.json").exists())
        self.assertEqual(self.keys(td.load_bookmarks(self.cache, "old-1", "build-box")[0]), ["h1"])  # (another computer's)
        # a host's: in its own folder; to an id with no file yet
        td.bookmarks_moved(self.cache, {"old-1": "new-9"}, "build-box")
        self.assertEqual(self.keys(td.load_bookmarks(self.cache, "new-9", "build-box")[0]), ["h1"])
        self.assertEqual(td.load_bookmarks(self.cache, "old-1", "build-box"), ([], 0))
        self.assertEqual(td.load_bookmarks(self.cache, "new-9"), ([], 0))

    def test_a_chat_other_accounts_still_have_keeps_its_bookmarks(self):
        # (shared: what Claude made of it on one account is a copy, and the chat goes on on the others)
        self.mark("k1", at=1, text="one", chat="old-1", now=5000)
        ok, _, side, _, _ = td.ask_side(self.cache, "old-1", "", "Why?", now_ms=5000)
        self.assertTrue(ok)
        td.finish_side(self.cache, "old-1", "", side["id"], "Because.", now_ms=5001)
        moves = {"old-1": "new-1"}
        td.bookmarks_moved(self.cache, moves, copies=["old-1"])
        old, copy = (lambda: td.load_bookmarks(self.cache, "old-1")), (lambda: td.load_bookmarks(self.cache, "new-1"))
        self.assertEqual((self.keys(old()[0]), old()[1]), (["k1"], 5000))
        self.assertEqual([(m["key"], m["from"]) for m in copy()[0]], [("k1", "old-1")])
        self.assertEqual([[s["a"] for s in td.load_sides(self.cache, c)[0]] for c in ("old-1", "new-1")], [["Because."]] * 2)
        # copied once: one you remove in the copy stays removed, one you add to the chat stays there, in a later
        # process too
        td.change_bookmark(self.cache, "new-1", "", "k1", False)
        td.remove_side(self.cache, "new-1", "", "all")
        self.mark("k2", at=2, chat="old-1", now=6000)
        for again in range(2):
            td.bookmarks_moved(self.cache, moves, copies=["old-1"])
            self.assertEqual((self.keys(old()[0]), copy()[0], td.load_sides(self.cache, "new-1")[0]), (["k1", "k2"], [], []))
            td._COPIED.clear()

    def test_moves_without_bookmarks_touch_nothing(self):
        with mock.patch.object(td, "bookmarks_lock") as lock:
            td.bookmarks_moved(self.cache, {"old-1": "new-1"})  # (no folder)
        self.assertFalse(self.cache.exists())
        self.mark("k1", chat="other")
        with mock.patch.object(td, "bookmarks_lock") as lock_too:
            td.bookmarks_moved(self.cache, {"old-1": "new-1", "a/b": "c", "other": "other"})
        self.assertEqual((lock.call_count, lock_too.call_count), (0, 0))
        self.assertEqual(os.listdir(self.cache / "bookmarks"), ["other.json"])

    def test_forgetting_a_deleted_chats_bookmarks(self):
        self.mark("k1")
        self.mark("k1", host="build-box")
        td.forget_bookmarks(self.cache, self.CHAT)
        self.assertEqual(td.load_bookmarks(self.cache, self.CHAT), ([], 0))
        self.assertEqual(len(td.load_bookmarks(self.cache, self.CHAT, "build-box")[0]), 1)
        td.forget_bookmarks(self.cache, self.CHAT, "build-box")
        self.assertEqual(td.load_bookmarks(self.cache, self.CHAT, "build-box"), ([], 0))
        td.forget_bookmarks(self.cache, self.CHAT)  # (none any more)
        td.forget_bookmarks(self.cache, "..")

    def test_a_deleted_chat_takes_its_bookmarks_along_here_and_on_a_host(self):
        # (sharing.delete_chat here, remote.delete for a host's: forget_deleted)
        self.mark("k1")
        self.mark("k1", host="build-box")
        self.mark("k1", chat="other")
        td.forget_deleted(self.cache, "chats", self.CHAT, "build-box")
        self.assertEqual(td.load_bookmarks(self.cache, self.CHAT, "build-box"), ([], 0))
        self.assertEqual(self.keys(td.load_bookmarks(self.cache, self.CHAT)[0]), ["k1"])  # (this computer's stays)
        td.forget_deleted(self.cache, "chats", self.CHAT)
        self.assertEqual(td.load_bookmarks(self.cache, self.CHAT), ([], 0))
        self.assertFalse((self.cache / "bookmarks" / (self.CHAT + ".json")).exists())
        td.forget_deleted(self.cache, "plans", "other")  # (a plan of that name isn't the chat)
        td.forget_deleted(self.cache, "memories", "other")
        self.assertEqual(self.keys(td.load_bookmarks(self.cache, "other")[0]), ["k1"])

    def test_a_check_takes_moved_chats_bookmarks_along_only_when_a_chat_moved(self):
        home = self.cache.parent / "home"
        home.mkdir()
        with mock.patch.object(td, "chat_moves", return_value={}), mock.patch.object(td, "bookmarks_moved") as moved:
            status = td.collect(home, self.cache, with_tokens=False)
        self.assertEqual((status["ok"], moved.call_count), (True, 0))
        with mock.patch.object(td, "chat_moves", return_value={"old-1": "new-1"}), \
                mock.patch.object(td, "bookmarks_moved") as moved:
            status = td.collect(home, self.cache, with_tokens=False)
        moved.assert_called_once_with(self.cache, {"old-1": "new-1"}, copies=[])
        self.assertEqual([e for e in status["errors"] if "bookmark" in e], [])
        # (one that fails is said, and the check goes on)
        with mock.patch.object(td, "chat_moves", return_value={"old-1": "new-1"}), \
                mock.patch.object(td, "bookmarks_moved", side_effect=OSError("No space left on device")):
            status = td.collect(home, self.cache, with_tokens=False)
        self.assertTrue(status["ok"])
        self.assertIn("bookmarks of moved chats: No space left on device", status["errors"])


class SharedChatTests(Fixture):
    """A chat shared across profiles = one transcript hard-linked into each."""

    def setUp(self):
        super().setUp()
        work = self.home / ".claude-work/projects/-w-proj"
        personal = self.home / ".claude-personal/projects/-w-proj"
        write(work / "busy.jsonl", assistant("m-shared", self.now - 30, 7) + "\n")
        personal.mkdir(parents=True)
        os.link(work / "busy.jsonl", personal / "busy.jsonl")
        write(work / "waiting.jsonl", assistant("m-own", self.now - 30, 5) + "\n")   # not shared
        self.state = Path(self.tmp.name) / "state"
        os.environ["XDG_STATE_HOME"] = str(self.state)
        self.addCleanup(os.environ.pop, "XDG_STATE_HOME")

    def sessions(self):
        r = self.collect()
        return {s["sessionId"]: s for s in self.group(r, "work")["sessions"]}, r

    def test_shared_flag_and_holder(self):
        write(self.state / "claude-shared-chats" / "lock-busy",
              f"{os.getpid()}-{td.proc_start_time(os.getpid())} {self.home / '.claude-personal'}\n")
        by_id, _ = self.sessions()
        self.assertEqual(by_id["busy"]["shared"], {"profiles": ["work", "personal"], "openIn": "personal"})
        self.assertIsNone(by_id["waiting"]["shared"])

    def test_dead_holder_is_ignored(self):
        write(self.state / "claude-shared-chats" / "lock-busy", "4194311-1 /nowhere\n")
        by_id, _ = self.sessions()
        self.assertEqual(by_id["busy"]["shared"]["openIn"], None)

    def test_tokens_report_the_shared_part(self):
        _, r = self.sessions()
        today = self.group(r, "work")["tokens"]["today"]
        self.assertEqual((today["messages"], today["shared"]), (2, 2 + 7 + 100 + 10))


class SharedCopiesTests(Fixture):
    def setUp(self):
        super().setUp()
        work = self.home / ".claude-work/projects/-w-proj"
        personal = self.home / ".claude-personal/projects/-w-proj"
        write(personal / "chat1.jsonl", assistant("m1", self.now - 30, 1) + "\n")
        work.mkdir(parents=True, exist_ok=True)
        os.link(personal / "chat1.jsonl", work / "chat1.jsonl")              # a shared chat
        os.environ["XDG_STATE_HOME"] = str(Path(self.tmp.name) / "state")
        self.addCleanup(os.environ.pop, "XDG_STATE_HOME")

    def test_stopped_copy_left_out_when_listed_elsewhere(self):
        write(self.home / ".claude-personal/sessions/50.json", session("chat1", status="busy"))
        write(self.home / ".claude-work/jobs/chat1/state.json",
              {"state": "stopped", "tempo": "idle", "sessionId": "chat1", "updatedAt": iso(self.now - 600)})
        r = self.collect(with_tokens=False)
        rows = [(g["name"], s["sessionId"]) for g in r["groups"] for s in g["sessions"] if s["sessionId"] == "chat1"]
        self.assertEqual(rows, [("personal", "chat1")])
        kept = next(s for s in self.group(r, "personal")["sessions"] if s["sessionId"] == "chat1")
        self.assertEqual(kept["shared"]["stoppedCopies"], ["work"])
        # work points to it instead
        here = self.group(r, "work")["sharedHere"]
        self.assertEqual([(c["sessionId"], c["profile"], c["state"], c["stoppedHere"]) for c in here],
                         [("chat1", "personal", "working", True)])
        self.assertEqual(self.group(r, "personal")["sharedHere"], [])

    def test_job_waiting_at_a_limit_left_out_while_the_chat_runs_elsewhere(self):
        write(self.home / ".claude-personal/sessions/50.json", session("chat1", status="busy"))
        write(self.home / ".claude-work/jobs/chat1/state.json",
              {"state": "blocked", "tempo": "blocked", "sessionId": "chat1", "updatedAt": iso(self.now - 600)})
        r = self.collect(with_tokens=False)
        rows = [(g["name"], s["sessionId"]) for g in r["groups"] for s in g["sessions"] if s["sessionId"] == "chat1"]
        self.assertEqual(rows, [("personal", "chat1")])
        self.assertEqual([c["sessionId"] for c in self.group(r, "work")["sharedHere"]], ["chat1"])

    def test_record_left_behind_when_kept_only_on_another_account(self):
        # A background chat of personal, shared, then kept only on work: the
        # transcript left personal, its finished background record didn't
        write(self.home / ".claude-work/projects/-w-proj/chat2.jsonl", assistant("m2", self.now - 30, 1) + "\n")
        write(self.home / ".claude-personal/jobs/chat2/state.json",
              {"state": "stopped", "tempo": "idle", "sessionId": "chat2", "updatedAt": iso(self.now - 600)})
        r = self.collect(with_tokens=False)
        self.assertEqual([g["name"] for g in r["groups"] for s in g["sessions"] if s["sessionId"] == "chat2"], [])
        # one with no transcript anywhere yet (just started) is still listed
        write(self.home / ".claude-personal/jobs/fresh/state.json",
              {"state": "stopped", "tempo": "idle", "sessionId": "fresh", "updatedAt": iso(self.now - 600)})
        r = self.collect(with_tokens=False)
        self.assertIn("fresh", [s["sessionId"] for s in self.group(r, "personal")["sessions"]])

    def test_shared_chat_points_from_the_other_account(self):
        write(self.home / ".claude-personal/sessions/50.json", session("chat1", status="busy"))
        r = self.collect(with_tokens=False)
        self.assertNotIn("chat1", [s["sessionId"] for s in self.group(r, "work")["sessions"]])
        here = self.group(r, "work")["sharedHere"]
        self.assertEqual([(c["sessionId"], c["profileDir"], c["stoppedHere"]) for c in here],
                         [("chat1", ".claude-personal", False)])

    def test_background_session_continuing_the_chat_is_that_chat(self):
        # Resumed as a background session on work: new id, but it wrote into the
        # shared transcript; its own file only got a title
        write(self.home / ".claude-personal/sessions/50.json", session("chat1", status="busy"))
        write(self.home / ".claude-work/projects/-w-proj/cont1.jsonl",
              json.dumps({"type": "ai-title", "aiTitle": "t", "sessionId": "cont1"}) + "\n")
        write(self.home / ".claude-work/jobs/cont1/state.json",
              {"state": "stopped", "tempo": "idle", "sessionId": "cont1", "resumeSessionId": "chat1",
               "updatedAt": iso(self.now - 600)})
        r = self.collect(with_tokens=False)
        self.assertNotIn("cont1", [s["sessionId"] for s in self.group(r, "work")["sessions"]])
        kept = next(s for s in self.group(r, "personal")["sessions"] if s["sessionId"] == "chat1")
        self.assertEqual(kept["shared"]["stoppedCopies"], ["work"])
        self.assertEqual([c["sessionId"] for c in self.group(r, "work")["sharedHere"]], ["chat1"])

    def continued_in(self, new_id):
        with open(self.home / ".claude-personal/projects/-w-proj/chat1.jsonl", "a") as f:
            f.write(json.dumps({"type": "continued-in", "sessionId": "chat1", "continuedInSessionId": new_id},
                               separators=(",", ":")) + "\n")

    def test_continuation_found_by_the_chats_continued_in_record(self):
        # The job names itself in resumeSessionId; only the chat's transcript links them
        write(self.home / ".claude-work/jobs/chat1/state.json",
              {"state": "stopped", "tempo": "idle", "sessionId": "chat1", "updatedAt": iso(self.now - 3000)})
        write(self.home / ".claude-personal/projects/-w-proj/cont1.jsonl",
              json.dumps({"type": "ai-title", "aiTitle": "t", "sessionId": "cont1"}) + "\n")
        write(self.home / ".claude-personal/jobs/cont1/state.json",
              {"state": "stopped", "tempo": "idle", "sessionId": "cont1", "resumeSessionId": "cont1",
               "updatedAt": iso(self.now - 240)})
        self.continued_in("cont1")
        r = self.collect(with_tokens=False)
        kept = [(g["name"], s["sessionId"]) for g in r["groups"] for s in g["sessions"] if s["sessionId"] in ("chat1", "cont1")]
        self.assertEqual(kept, [("personal", "cont1")])   # one row for the chat, the newest
        cont = next(s for s in self.group(r, "personal")["sessions"] if s["sessionId"] == "cont1")
        self.assertEqual((cont["shared"]["continues"], cont["shared"]["stoppedCopies"]), ("chat1", ["work"]))
        self.assertEqual([c["sessionId"] for c in self.group(r, "work")["sharedHere"]], ["cont1"])
        self.assertEqual(self.group(r, "personal")["sharedHere"], [])

    def test_continuation_that_started_a_new_conversation_is_its_own_chat(self):
        write(self.home / ".claude-work/projects/-w-proj/new1.jsonl", assistant("m2", self.now - 30, 1) + "\n")
        write(self.home / ".claude-work/jobs/job1/state.json",
              {"state": "stopped", "tempo": "idle", "sessionId": "job1", "resumeSessionId": "new1",
               "updatedAt": iso(self.now - 60)})
        write(self.home / ".claude-work/sessions/60.json", {**session("new1", status="busy"), "kind": "bg", "jobId": "job1"})
        self.continued_in("job1")
        r = self.collect(with_tokens=False)
        new = next(s for s in self.group(r, "work")["sessions"] if s["sessionId"] == "new1")
        self.assertIsNone(new["shared"])

    def test_no_pointer_where_a_fork_is_listed(self):
        write(self.home / ".claude-personal/sessions/50.json", session("chat1", status="busy"))
        write(self.home / ".claude-work/projects/-w-proj/fork1.jsonl", assistant("m2", self.now - 30, 1) + "\n")
        write(self.home / ".claude-work/jobs/fork1/state.json",
              {"state": "stopped", "tempo": "idle", "sessionId": "fork1", "resumeSessionId": "chat1",
               "updatedAt": iso(self.now - 600)})
        r = self.collect(with_tokens=False)
        self.assertEqual(self.group(r, "work")["sharedHere"], [])
        self.assertEqual(self.group(r, "personal")["sharedHere"], [])   # a fork isn't shared itself

    def test_fork_of_shared_chat_is_marked(self):
        write(self.home / ".claude-work/projects/-w-proj/fork1.jsonl", assistant("m2", self.now - 30, 1) + "\n")
        write(self.home / ".claude-work/jobs/fork1/state.json",
              {"state": "stopped", "tempo": "idle", "sessionId": "fork1", "resumeSessionId": "chat1",
               "updatedAt": iso(self.now - 600)})
        r = self.collect(with_tokens=False)
        fork = next(s for s in self.group(r, "work")["sessions"] if s["sessionId"] == "fork1")
        self.assertEqual((fork["shared"]["forkOf"], fork["shared"]["forkOn"]), ("chat1", "work"))


class OldPythonTests(unittest.TestCase):
    """talpy_den.py, sharing.py, accounts.py, week.py, pane.py and the live hook also run on SSH hosts, whose python3 may be as old as 3.7
    (and dictate.py's tests run on the CI's Python 3.7 too)."""

    def test_no_syntax_or_calls_newer_than_37(self):
        for name in ("talpy_den.py", "sharing.py", "accounts.py", "week.py", "live_hook.py", "live.py", "dictate.py", "pane.py"):
            source = (ROOT / "package/contents/code" / name).read_text()
            # no := or f"{x=}" (3.7 itself parses only what it supports)
            tree = ast.parse(source, feature_version=(3, 7)) if sys.version_info >= (3, 8) else ast.parse(source)
            newer_methods = {"removeprefix", "removesuffix", "is_relative_to", "with_stem", "readlink", "hardlink_to"}
            newer_calls = {("shlex", "join"), ("functools", "cache"), ("functools", "cached_property"),
                           ("math", "prod"), ("math", "isqrt")}
            for node in ast.walk(tree):
                if isinstance(node, ast.keyword):
                    self.assertNotIn(node.arg, {"missing_ok", "strict"}, f"{name} line {node.value.lineno}: {node.arg}= needs a newer Python")
                if isinstance(node, ast.Attribute):
                    owner = getattr(node.value, "id", "")
                    if (owner, node.attr) != ("os", "readlink"):  # (Path.readlink is 3.9's, os.readlink old)
                        self.assertNotIn(node.attr, newer_methods, f"{name} line {node.lineno}: .{node.attr} needs a newer Python")
                    self.assertNotIn((owner, node.attr), newer_calls, f"{name} line {node.lineno}: {owner}.{node.attr} needs a newer Python")

class StatusCheckCostTests(unittest.TestCase):
    """What a status check (every 2 s) no longer redoes each time."""

    def test_day_sums_give_the_same_totals(self):
        from datetime import date, timedelta
        now = 1_800_000_000

        def day(n):
            return (date.fromtimestamp(now) - timedelta(days=n)).isoformat()
        messages = {"a": [day(0), "opus", 1, 2, 3, 4, 0], "b": [day(0), "opus", 5, 6, 7, 8, 1],
                    "c": [day(3), "sonnet", 10, 20, 0, 0, 0], "d": [day(9), "opus", 99, 99, 99, 99, 0]}
        from_messages = td.token_totals([{"messages": messages}], now)  # a cache saved before the sums
        from_days = td.token_totals([{"messages": {}, "days": td.day_totals(messages), "scannedAt": 5, "daysAt": 5}],
                                    now)
        self.assertEqual(from_days, from_messages)
        # sums an older version didn't update when it rescanned: the messages count
        stale = td.token_totals([{"messages": messages, "days": {}, "scannedAt": 6, "daysAt": 5}], now)
        self.assertEqual(stale, from_messages)
        self.assertEqual((from_days["today"]["messages"], from_days["today"]["shared"]), (2, 5 + 6 + 7 + 8))
        self.assertEqual(from_days["week"]["messages"], 3)  # day 9 is past the week

    def test_vscode_looked_up_at_most_every_30_seconds(self):
        calls = []
        real = td.vscode_lookup
        td.vscode_lookup = lambda home: calls.append(home) or (True, "/x/.claude-work")
        self.addCleanup(setattr, td, "vscode_lookup", real)
        saved = os.environ.get("XDG_CONFIG_HOME")
        self.addCleanup(lambda: os.environ.__setitem__("XDG_CONFIG_HOME", saved) if saved is not None
                        else os.environ.pop("XDG_CONFIG_HOME", None))
        with tempfile.TemporaryDirectory() as tmp:
            home, cache = Path(tmp), Path(tmp) / "cache"
            os.environ["XDG_CONFIG_HOME"] = str(home / ".config")
            self.assertEqual(td.cached_vscode_lookup(home, cache, 1000), (True, "/x/.claude-work"))
            self.assertEqual(td.cached_vscode_lookup(home, cache, 1010), (True, "/x/.claude-work"))
            self.assertEqual(len(calls), 1)
            settings = home / ".config/Code/User/settings.json"
            settings.parent.mkdir(parents=True)
            settings.write_text("{}")  # a setting changed: looked up again at once
            td.cached_vscode_lookup(home, cache, 1011)
            td.cached_vscode_lookup(home, cache, 1012)
            self.assertEqual(len(calls), 2)
            td.cached_vscode_lookup(home, cache, 1011 + td.VSCODE_CHECK_INTERVAL)
            self.assertEqual(len(calls), 3)
            # VS Code just installed (a new file in a folder on PATH): looked up again at once
            saved_path = os.environ.get("PATH")
            self.addCleanup(os.environ.__setitem__, "PATH", saved_path or "")
            bin_dir = home / "bin"
            bin_dir.mkdir()
            os.environ["PATH"] = str(bin_dir)
            td.cached_vscode_lookup(home, cache, 1050)
            td.cached_vscode_lookup(home, cache, 1051)
            looked = len(calls)
            time.sleep(0.05)
            (bin_dir / "code").write_text("")
            td.cached_vscode_lookup(home, cache, 1052)
            self.assertEqual(len(calls), looked + 1)
            # two copies of Talpy Den with a PATH each (VS Code's has your shell's): one lookup each, not one a check
            for n in range(6):
                os.environ["PATH"] = str(bin_dir) if n % 2 else os.pathsep.join([str(bin_dir), str(home)])
                td.cached_vscode_lookup(home, cache, 1053 + n)
            self.assertEqual(len(calls), looked + 2)
            td.cached_vscode_lookup(home, cache, 1200)   # (one no copy asked for lately goes)
            self.assertEqual(len(json.loads((cache / "vscode-lookups.json").read_text())), 1)


class PrivateDirTests(unittest.TestCase):
    """private_dir: a folder only you can use, and each folder it's in that it had to make too, whatever the
    umask ($XDG_RUNTIME_DIR/talpy-den holds the core's socket, which it refuses in a folder others can open)."""

    def test_made_private_with_the_folders_it_needed_whatever_the_umask(self):
        with tempfile.TemporaryDirectory() as tmp:
            base = Path(tmp)
            os.chmod(tmp, 0o755)
            old = os.umask(0o022)
            try:
                td.private_dir(base / "run" / "talpy-den")
            finally:
                os.umask(old)
            for f in (base / "run", base / "run" / "talpy-den"):
                self.assertEqual(oct(f.stat().st_mode & 0o777), "0o700", f)
            self.assertEqual(oct(base.stat().st_mode & 0o777), "0o755", "a folder there already is left as it was")
            # (one there already open to others: made private)
            os.chmod(str(base / "run" / "talpy-den"), 0o755)
            td.private_dir(base / "run" / "talpy-den")
            self.assertEqual(oct((base / "run" / "talpy-den").stat().st_mode & 0o777), "0o700")


if __name__ == "__main__":
    unittest.main()


class TmuxFlagTests(Fixture):
    def test_rows_say_whether_a_chat_runs_in_tmux(self):
        write(self.home / ".claude-work/sessions/30.json", session("in-tmux", status="busy", tmux="main:@1.%4"))
        work = self.group(self.collect(with_tokens=False), "work")
        flag = {s["sessionId"]: s["tmux"] for s in work["sessions"]}
        self.assertEqual((flag["in-tmux"], flag["busy"]), (True, False))


# The foot of a background chat's screen (from its prompt's box down) as Claude Code 2.1.335 draws it again for an
# attach, as captured live: the chat itself, its agents list open (↓), its tasks open, and one of its agents shown
# (Claude's agent view: Esc there stops that agent, typed text goes to it)
RULE = "─" * 60
FOOT_MAIN = (f"\r\x1b[20B\x1b[38;2;136;136;136m{RULE} tail follow timeout test ─\r\x1b[1B\x1b[39m❯\xa0\x1b[7m \r\x1b[1B\x1b[27m"
             f"\x1b[38;2;136;136;136m{RULE}─\r\x1b[2C\x1b[1B\x1b[38;2;255;193;7m⏵⏵ auto mode on\x1b[38;2;153;153;153m (shift+tab"
             " to cycle) · ← 1 agent · ↓ to manage\r\x1b[2C\x1b[2B\x1b[39m\x1b[1m● main\r\x1b[2C\x1b[1B\x1b[22m"
             "\x1b[38;2;153;153;153m◯ general-purpose\x1b[22GWait 7 minutes with tail\x1b[129G22s · ↓ 36.1k tokens\x1b[39m"
             "\x1b[45;1H\x1b[40;3H")
FOOT_LIST = (f"\r\x1b[20B\x1b[38;2;136;136;136m{RULE} tail follow timeout test ─\r\x1b[1B\x1b[39m❯\xa0\r\x1b[1B"
             f"\x1b[38;2;136;136;136m{RULE}─\r\x1b[2C\x1b[1B\x1b[38;2;153;153;153m↑/↓ to select\r\x1b[2B"
             "\x1b[38;2;177;185;249m❯\x1b[3G\x1b[1m● main\r\x1b[2C\x1b[1B\x1b[22m\x1b[38;2;153;153;153m◯ general-purpose"
             "\x1b[22GWaiting on tail -f timeout\x1b[127G1m 5s · ↓ 36.1k tokens\x1b[39m\x1b[45;1H\x1b[44;1H")
FOOT_TASKS = (f"\r\x1b[2B\x1b[38;2;136;136;136m{RULE} tail follow timeout test ─\r\x1b[1B\x1b[38;2;153;153;153m❯\xa0\r\x1b[1B"
              f"\x1b[38;2;136;136;136m{RULE}─\r\x1b[2C\x1b[1B\x1b[38;2;255;193;7m⏵⏵ auto mode on\x1b[38;2;153;153;153m · "
              "\x1b[38;2;0;204;204m\x1b[7m1 shell, 1 monitor\x1b[27m\x1b[38;2;153;153;153m · enter to view tasks\r\x1b[2C"
              "\x1b[2B\x1b[39m\x1b[1m● main\r\x1b[2C\x1b[1B\x1b[22m\x1b[38;2;153;153;153m◯ general-purpose\x1b[22Gwaiting on 1 "
              "shell, 1 monitor · Wait 7 minutes with tail · since 15:36\x1b[39m\x1b[45;1H")
FOOT_AGENT = (f"\r\x1b[2B\x1b[38;2;8;145;178m{RULE}\x1b[48;2;8;145;178m\x1b[38;2;0;0;0m Wait 7 minutes with tail "
              "\x1b[49m\x1b[38;2;8;145;178m─\r\x1b[1B\x1b[39m❯\xa0\x1b[7mM\x1b[27m\x1b[2message @general-purpose…\r\x1b[1B"
              f"\x1b[22m\x1b[38;2;8;145;178m{RULE}─\r\x1b[2C\x1b[1B\x1b[38;2;255;193;7m⏵⏵ auto mode on\x1b[38;2;153;153;153m "
              "(shift+tab to cycle) · ← 1 agent · esc to stop · ↓ to manage\r\x1b[2C\x1b[2B◯ main\r\x1b[2C\x1b[1B\x1b[39m"
              "\x1b[1m● general-purpose\x1b[22GWaiting on tail -f timeout\x1b[126G1m 27s · ↓ 36.1k tokens\x1b[22m\x1b[45;1H"
              "\x1b[40;3H")


def attach_frame(foot):
    """The whole screen a background chat draws again for an attach (bytes): a frame of its own (Claude's synchronized
    output), cleared first, its first lines, then foot."""
    return ("\x1b[?2026h\x1b[2J\x1b[H\r\x1b[1B\x1b[38;2;215;119;87m ▐▛███▛█   Claude Code v2.1.335\r\x1b[2B\x1b[39m"
            "● Agent(Wait 7 minutes with tail)" + foot + "\x1b[?2026l").encode()


class FakeAttach:
    """Claude's background service as Talpy Chat's Stop sees it: a Unix
    socket at its place (td.DAEMON_TMP, patched to a folder of the test's),
    its attach line in, answer(request) as one line out; once that's ok, a
    bit of what the session shows (frame: its whole screen, the chat itself),
    and every byte that comes in after the line is kept in typed (what the
    session got as typed) till the client lets go. Its key is
    daemon/control.key in the profile."""

    KEY = "0123456789abcdef0123456789abcdef"

    def __init__(self, test, profile, answer, frame=attach_frame(FOOT_MAIN)):
        import socket
        import threading
        self.requests, self.typed, self.answer, self.frame = [], [], answer, frame
        self.done = threading.Event()
        root = Path(tempfile.mkdtemp(prefix="td-", dir="/tmp"))  # (a socket's path: at most 107 bytes)
        test.addCleanup(lambda: shutil.rmtree(root, ignore_errors=True))
        value = str(profile.path)
        for p in (mock.patch.object(td, "DAEMON_TMP", root),
                  mock.patch.object(td, "service_config_dir", side_effect=lambda q: value if q.path == profile.path else None)):
            p.start()
            test.addCleanup(p.stop)
        self.path = td.daemon_socket(profile)
        self.path.parent.mkdir(parents=True)
        write(profile.path / "daemon/control.key", self.KEY + "\n")
        self.server = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
        self.server.bind(str(self.path))
        self.server.listen(8)
        self.thread = threading.Thread(target=self.serve, daemon=True)
        self.thread.start()
        test.addCleanup(self.stop)

    def stop(self):
        # (accept() woken and the thread ended, so no thread is left in this process: a later fork() would warn)
        import socket
        try:
            self.server.shutdown(socket.SHUT_RDWR)
        except OSError:
            pass
        self.server.close()
        self.thread.join(5)

    def serve(self):
        while True:
            try:
                conn, _ = self.server.accept()
            except OSError:
                return
            with conn:
                data = b""
                while b"\n" not in data:
                    chunk = conn.recv(65536)
                    if not chunk:
                        break
                    data += chunk
                line, _, typed = data.partition(b"\n")
                if not line:   # (a client that told it nothing)
                    continue
                self.requests.append(json.loads(line))
                answer = self.answer(self.requests[-1])
                try:
                    conn.sendall((json.dumps(answer) + "\n").encode())
                    if answer.get("ok"):
                        conn.sendall(self.frame)
                        while True:
                            chunk = conn.recv(65536)
                            if not chunk:
                                break
                            typed += chunk
                except OSError:
                    pass   # (a client that let go once it read the answer: before the frame went, or while it did)
                finally:   # (done either way: a broken pipe here once ended the thread, and the test waited 5 s for nothing)
                    self.typed.append(typed)
                    self.done.set()

    @staticmethod
    def takes_it(request):
        return {"ok": True, "op": "attach", "via": "pty", "booting": False, "tempo": "active", "state": "working",
                "cached": False, "stale": False, "workerCliVersion": "2.1.318"}


class BackgroundStopTests(Fixture):
    """Talpy Chat's Stop in a background chat: Claude's background service
    has no interrupt, so Talpy Den attaches to the session for a moment as
    `claude attach` does and types one Esc (checked live on Claude Code
    2.1.318: "[Request interrupted by user]", the chat stays). It attaches at
    the size the session's terminal has now, so a terminal that shows it
    isn't resized. Undocumented: only on the Claude Code versions it was
    checked on (no Stop button on another), and nothing is typed unless the
    service answers as expected."""

    def setUp(self):
        super().setUp()
        self.profile = next(p for p in td.discover_profiles(self.home) if p.label == "work")
        self.entry = session("bgworking", kind="bg", status="busy", jobId="job3", version="2.1.318")
        for p in (mock.patch.object(td, "tty_size", side_effect=lambda pid: (120, 40) if pid == PID else None),
                  mock.patch.object(td, "cache_dir", return_value=self.cache)):
            p.start()
            self.addCleanup(p.stop)

    def test_the_claude_code_versions_it_was_checked_on(self):
        for version, known in (("2.1.318", True), ("2.1.330", True), ("2.1.317", False), ("2.2.0", False),
                               ("3.0.1", False), ("2.1.318-beta.1", False), ("", False), (None, False), (2, False)):
            self.assertEqual(td.bg_stop_known(version), known, version)

    def test_rows_say_whether_stop_can_interrupt_a_background_chat(self):
        w = self.home / ".claude-work"
        write(w / "sessions/17.json", self.entry)
        write(w / "sessions/30.json", session("bg-old", kind="bg", status="busy", jobId="job6", version="2.1.300"))
        write(w / "sessions/31.json", session("term-new", status="busy", version="2.1.318"))
        rows = {s["sessionId"]: s for s in self.group(self.collect(with_tokens=False), "work")["sessions"]}
        self.assertEqual({sid: rows[sid]["bgStop"] for sid in ("bgworking", "bg-old", "term-new", "bgdone", "busy")},
                         {"bgworking": True, "bg-old": False, "term-new": False, "bgdone": False, "busy": False})

    def test_esc_goes_in_at_the_size_its_terminal_has_now(self):
        service = FakeAttach(self, self.profile, FakeAttach.takes_it)
        ok, message = td.interrupt_background(self.profile, self.entry)
        self.assertTrue(ok, message)
        self.assertTrue(service.done.wait(5))
        (request,) = service.requests
        self.assertEqual({k: request[k] for k in ("proto", "op", "short", "auth", "cols", "rows")},
                         {"proto": 1, "op": "attach", "short": "job3", "auth": FakeAttach.KEY, "cols": 120, "rows": 40})
        self.assertRegex(request["attachId"], r"^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$")
        # (no theme of its own, and no browser: the session keeps its own)
        self.assertNotIn("systemTheme", request["caps"])
        self.assertNotIn("browser", request["caps"])
        self.assertEqual(service.typed, [b"\x1b"], "one Esc, nothing else")

    def test_its_screen_as_drawn_for_the_attach(self):
        screen = td.attach_screen(attach_frame(FOOT_AGENT))
        self.assertEqual([line[:47] for line in screen.splitlines()[-2:]],
                         ["  ◯ main", "  ● general-purpose  Waiting on tail -f timeout"])
        self.assertIsNone(td.attach_screen(attach_frame(FOOT_AGENT)[:-10]), "not all there")
        self.assertEqual([(td.agent_view_on_screen(s), td.foot_focused(s))
                          for s in map(td.attach_screen, map(attach_frame, (FOOT_MAIN, FOOT_LIST, FOOT_TASKS, FOOT_AGENT)))],
                         [(False, False), (False, True), (False, True), (True, False)])

    def test_no_esc_into_one_of_its_agents_or_its_open_list(self):
        # (Esc would stop the agent its terminal shows, or only close its agents or tasks list: never "Stopped" then)
        for foot, said in ((FOOT_AGENT, td.BG_STOP_AGENT_VIEW), (FOOT_LIST, td.BG_STOP_LIST_OPEN),
                           (FOOT_TASKS, td.BG_STOP_LIST_OPEN)):
            with self.subTest(said=said):
                service = FakeAttach(self, self.profile, FakeAttach.takes_it, frame=attach_frame(foot))
                self.assertEqual(td.interrupt_background(self.profile, self.entry), (False, said))
                self.assertTrue(service.done.wait(5))
                self.assertEqual(service.typed, [b""])

    def test_one_stop_at_a_time(self):
        # (two Esc in a row open Claude's rewind menu: a second Stop within 2 s, from another
        # front end say, types nothing)
        service = FakeAttach(self, self.profile, FakeAttach.takes_it)
        self.assertTrue(td.interrupt_background(self.profile, self.entry)[0])
        self.assertEqual(td.interrupt_background(self.profile, self.entry), (False, "It was stopped a moment ago"))
        self.assertEqual(len(service.requests), 1)
        self.assertTrue(td.stop_turn("job3", time.time() + td.BG_STOP_GAP + 0.1))
        self.assertTrue(td.stop_turn("other"))
        self.assertEqual(stat.S_IMODE((self.cache / "stops.json").stat().st_mode), 0o600)

    def test_nothing_is_typed_unless_it_works_on_a_version_it_knows(self):
        service = FakeAttach(self, self.profile, FakeAttach.takes_it)
        for entry, said in ((dict(self.entry, version="2.2.0"), "Claude Code 2.2.0"),
                            (dict(self.entry, version=None), "this Claude Code"),
                            (dict(self.entry, status="idle"), "nothing to stop"),
                            (dict(self.entry, status="waiting", waitingFor="permission prompt"), "nothing to stop"),
                            (dict(self.entry, status="shell"), "Its turn is over"),
                            (dict(self.entry, pid=os.getppid()), "size of its terminal"),
                            (dict(self.entry, jobId="../x"), "can't stop")):
            ok, message = td.interrupt_background(self.profile, entry)
            self.assertFalse(ok, entry)
            self.assertIn(said, message)
        self.assertEqual(service.requests, [], "never attached")

    def test_nothing_is_typed_when_the_service_answers_otherwise(self):
        for answer, said in (({"ok": False, "error": "attach rejected: bad key", "code": "EAUTH"}, "attach rejected: bad key"),
                             ({"ok": True, "op": "has"}, "didn't take it"),
                             (dict(FakeAttach.takes_it({}), workerCliVersion="2.3.0"), "Claude Code 2.3.0"),
                             (dict(FakeAttach.takes_it({}), booting=True), "starting")):
            with self.subTest(answer=answer):
                service = FakeAttach(self, self.profile, lambda r, a=answer: a)
                ok, message = td.interrupt_background(self.profile, self.entry)
                self.assertFalse(ok)
                self.assertIn(said, message)
                self.assertTrue(service.done.wait(5))
                self.assertEqual(service.typed, [b""])

    def test_no_service_no_key_or_another_users_socket(self):
        with mock.patch.object(td, "service_config_dir", return_value=None):
            self.assertEqual(td.interrupt_background(self.profile, self.entry),
                             (False, "Claude's background service can't be asked"))
        service = FakeAttach(self, self.profile, FakeAttach.takes_it)
        with mock.patch.object(td, "peer_uid", return_value=os.getuid() + 1):
            self.assertEqual(td.interrupt_background(self.profile, self.entry),
                             (False, "Claude's background service didn't answer"))
        (self.profile.path / "daemon/control.key").unlink()
        self.assertEqual(td.interrupt_background(self.profile, self.entry),
                         (False, "Claude's background service can't be asked"))
        self.assertEqual(service.requests, [], "never told the key")

    def test_interrupt_by_id_types_esc_into_a_background_chat_and_ctrl_c_into_tmux(self):
        write(self.home / ".claude-work/sessions/17.json", self.entry)
        write(self.home / ".claude-work/sessions/30.json", session("in-tmux", status="busy", tmux="main:@1.%4"))
        calls = []
        with mock.patch.object(td, "interrupt_background", side_effect=lambda p, e: calls.append((p.label, e["jobId"])) or (True, "bg")), \
                mock.patch.object(td, "interrupt_chat", side_effect=lambda e: calls.append(("tmux", e["sessionId"])) or (True, "tmux")):
            self.assertEqual(td.interrupt_chat_by_id(self.home, [], "bgworking", ".claude-work"), (True, "bg"))
            self.assertEqual(td.interrupt_chat_by_id(self.home, [], "in-tmux"), (True, "tmux"))
            self.assertEqual(td.interrupt_chat_by_id(self.home, [], "gone"), (False, "That chat isn't running anymore"))
        self.assertEqual(calls, [("work", "job3"), ("tmux", "in-tmux")])



class FakeSession(FakeAttach):
    """A background session as Talpy Den's Remote Control switch sees it
    through an attach (Claude 2.1.327, as checked live): its whole screen
    first, Claude's prompt in it ("❯\\xa0" and what's typed, then the line
    under it), keys typed into the prompt, Enter running /remote-control:
    off, it connects ("connect" in picked); on, it opens Claude's dialog,
    its choices drawn with the mark (❯) on one, ↑ / ↓ move it (drawing the
    two lines that changed again), Enter picks the marked one, Esc closes it.
    asks: off, the first time in a profile (Claude 2.1.337), Enter asks
    first, ask_after s later (its account check): "1. Enable Remote
    Control", "2. Never mind" (asks: these choices, if not those), the
    mark on ask_at; Enable Remote Control connects.
    picked: what each Enter or Esc did."""

    ASKS = ("Enable Remote Control", "Never mind")

    def __init__(self, test, profile, on=False, draft="", whole=True,
                 choices=("Disconnect this session", "Show QR code", "Continue"), at=None,
                 asks=None, ask_at=0, ask_after=0.0):
        self.on, self.draft, self.whole, self.choices = on, draft, whole, list(choices)
        self.at, self.picked, self.dialog = len(choices) - 1 if at is None else at, [], False
        self.asks = list(self.ASKS if asks is True else asks or ())
        self.ask_at, self.ask_after = ask_at, ask_after
        super().__init__(test, profile, FakeAttach.takes_it, frame=self.screen())

    def screen(self):
        prompt = f"\x1b[44;1H\x1b[38;2;136;136;136m{'─' * 40}\x1b[1B\r\x1b[39m❯\xa0{self.draft}\x1b[7m \x1b[27m\r\x1b[1B{'─' * 40}"
        return (("\x1b[2J\x1b[H" if self.whole else "") + "\x1b[38;2;153;153;153m❯ earlier prompt\x1b[39m\x1b[5;1H✻ Working…"
                + prompt + "\x1b[47;3H⏸ manual mode on · ← for agents").encode()

    def menu(self):
        return ("\x1b[38;1HRemote Control\x1b[39;1HThis session is available at https://claude.ai/code/session_01X."
                + "".join(f"\x1b[{40 + i};3H{'❯ ' if i == self.at else '  '}\x1b[1m{c}\x1b[22m" for i, c in enumerate(self.choices))
                + "\x1b[45;1H↑/↓ to navigate · Enter to select · Esc to close").encode()

    def question(self):
        # (as 2.1.337 draws it: a panel under the prompt, its choices numbered, the mark on one)
        return ("\x1b[38;1HRemote Control\x1b[39;3HTake this session with you and pick up right where you left off on any device."
                + "".join(f"\x1b[{40 + i};3H{'❯' if i == self.at else ' '}\x1b[1C{i + 1}.\x1b[1C\x1b[1m{c}\x1b[22m"
                          for i, c in enumerate(self.choices))
                + "\x1b[43;1HEnter to confirm · Esc to cancel").encode()

    def key(self, conn, key):
        if not self.dialog:
            if key == b"\r":
                if self.draft == "/remote-control" and not self.on and self.asks:
                    time.sleep(self.ask_after)
                    self.dialog, self.draft, self.choices, self.at = True, "", self.asks, self.ask_at
                    self.asks = []   # (asked once)
                    conn.sendall(self.question())
                elif self.draft == "/remote-control" and not self.on:
                    self.on, self.draft = True, ""
                    self.picked.append("connect")
                elif self.draft == "/remote-control":
                    self.dialog, self.draft = True, ""
                    conn.sendall(self.menu())
            elif key not in (b"\x1b", b"\x1b[A", b"\x1b[B"):
                self.draft += key.decode()
                conn.sendall(f"\x1b[45;3H{self.draft}".encode())
            return
        if key in (b"\x1b[A", b"\x1b[B"):
            was, self.at = self.at, max(0, min(len(self.choices) - 1, self.at + (-1 if key == b"\x1b[A" else 1)))
            conn.sendall(f"\x1b[{40 + was};3H  {self.choices[was]}\x1b[{40 + self.at};3H❯ \x1b[1m{self.choices[self.at]}\x1b[22m".encode())
        else:
            choice = self.choices[self.at] if key == b"\r" else "Esc"
            self.picked.append(choice)
            self.dialog = False
            if choice.startswith("Disconnect"):
                self.on = False
            elif choice == "Enable Remote Control":
                self.on = True

    def serve(self):
        while True:
            try:
                conn, _ = self.server.accept()
            except OSError:
                return
            with conn:
                data = b""
                while b"\n" not in data:
                    chunk = conn.recv(65536)
                    if not chunk:
                        break
                    data += chunk
                line, _, typed = data.partition(b"\n")
                if not line:
                    continue
                self.requests.append(json.loads(line))
                try:
                    conn.sendall((json.dumps(self.answer(self.requests[-1])) + "\n").encode() + self.frame)
                    while True:
                        chunk = conn.recv(65536)
                        if not chunk:
                            break
                        typed += chunk
                        for key in __import__('re').findall(rb"\x1b\[[ABZ]|\r|\x1b|[^\x1b\r]", chunk):
                            self.key(conn, key)
                except OSError:
                    pass
                finally:
                    self.typed.append(typed)
                    self.done.set()


class RemoteControlTests(Fixture):
    """Remote Control (claude.ai/code and the Claude app show a chat that
    runs here): a session that has it on names its claude.ai session in its
    session file (bridgeSessionId), and Talpy Den turns it on or off in a
    live background session as you would in its terminal: /remote-control
    typed into its prompt through a moment's attach (one of Claude's
    immediate commands: it runs at once, also while Claude works), never
    over something typed there; off, Claude's dialog then shows, and Talpy
    Den marks Disconnect with ↑ (read from what the session shows) before it
    presses Enter, never anything else (Claude 2.1.327, checked live)."""

    LINK = "https://claude.ai/code/session_01AbCdEfGhIjKlMnOpQrSt"
    TYPED = b"/remote-control\r"

    def setUp(self):
        super().setUp()
        self.profile = next(p for p in td.discover_profiles(self.home) if p.label == "work")
        self.entry = session("bgrc", kind="bg", status="idle", jobId="job7", version="2.1.327")
        self.on = dict(self.entry, bridgeSessionId="session_01AbCdEfGhIjKlMnOpQrSt")
        self.off = dict(self.entry, bridgeSessionId=None)
        for p in (mock.patch.object(td, "tty_size", side_effect=lambda pid: (120, 40) if pid == PID else None),
                  mock.patch.object(td, "cache_dir", return_value=self.cache),
                  mock.patch.object(td, "RC_LOOK", 0.01),
                  mock.patch.object(td, "RC_TYPE_GAP", 0)):
            p.start()
            self.addCleanup(p.stop)

    def looks(self, *entries):
        """find_chat_live answers these, one a look (the last one again after)."""
        seen = list(entries)
        return mock.patch.object(td, "find_chat_live",
                                 side_effect=lambda *a, **k: (seen.pop(0) if len(seen) > 1 else seen[0], self.profile)
                                 if seen[0] is not None else None)

    def test_rows_carry_its_page_and_whether_talpy_den_can_switch_it(self):
        w = self.home / ".claude-work"
        write(w / "sessions/17.json", self.on)
        write(w / "sessions/30.json", session("term-rc", status="idle", version="2.1.327",
                                              bridgeSessionId="session_01AbC"))
        write(w / "sessions/31.json", session("bg-old", kind="bg", status="idle", jobId="job6", version="2.1.300"))
        write(w / "sessions/32.json", session("bg-off", kind="bg", status="busy", jobId="job8", version="2.1.327",
                                              bridgeSessionId=None))
        rows = {s["sessionId"]: s for s in self.group(self.collect(with_tokens=False), "work")["sessions"]}
        self.assertEqual({sid: (rows[sid]["remoteControl"], rows[sid]["remoteSwitch"])
                          for sid in ("bgrc", "term-rc", "bg-old", "bg-off", "bgdone")},
                         {"bgrc": (self.LINK, True), "term-rc": ("https://claude.ai/code/session_01AbC", False),
                          "bg-old": (None, False), "bg-off": (None, True), "bgdone": (None, False)})

        self.assertEqual({sid: rows[sid]["remoteRisk"] for sid in ("bgrc", "term-rc", "bg-old", "bgdone")},
                         {"bgrc": "2.1.327", "term-rc": None, "bg-old": None, "bgdone": None})

    def test_remote_control_can_lose_messages_before_the_version_that_fixed_it(self):
        self.assertEqual([td.remote_risk(v) for v in ("2.1.300", "2.1.345", "2.1.346", "2.1.355", "", None)],
                         [None, "2.1.345", None, None, None, None])

    def test_only_a_claude_ai_session_makes_a_link(self):
        for bridge, link in (("session_01AbC", "https://claude.ai/code/session_01AbC"), ("cse_01AbC", None),
                             ("session_", None), ("session_../x", None), ("session_a b", None), (None, None),
                             (42, None), ("session_" + "a" * 101, None)):
            self.assertEqual(td.remote_control_link({"bridgeSessionId": bridge}), link, bridge)
        self.assertIsNone(td.remote_control_link(None))

    def test_the_mark_and_the_prompt_are_read_from_what_the_session_shows(self):
        self.assertTrue(td.rc_marked("\x1b[20;3H❯ \x1b[1mDisconnect\x1b[22m this session".encode()))
        self.assertTrue(td.rc_marked("❯ /remote-control\x1b[20;3H  Show\x1b[21;3H❯\x1b[5CDisconnect\x1b[1Cthis".encode()))
        self.assertFalse(td.rc_marked("\x1b[20;3H  Disconnect this session\x1b[22;3H❯ Continue".encode()))
        self.assertTrue(td.rc_marked("\x1b[20;3H  Disconnect this session\x1b[22;3H❯ Continue".encode(), "Continue"))
        self.assertFalse(td.rc_marked("❯ Disconnect this session\x1b[22;3H❯ Continue".encode()), "the last mark counts")
        self.assertFalse(td.rc_marked(b""))
        self.assertFalse(td.rc_marked("❯ ".encode() + b"\xff\xfe"))
        # (a numbered choice, as the question of the first time has them: its number doesn't count)
        self.assertTrue(td.rc_marked("❯\x1b[1C1.\x1b[1C\x1b[1mEnable Remote Control\x1b[22m".encode(), "Enable Remote Control"))
        self.assertFalse(td.rc_marked("  1. Enable Remote Control\x1b[41;3H❯ 2. Never mind".encode(), "Enable Remote Control"))
        self.assertFalse(td.rc_marked("❯ 1. Enable".encode(), "Enable Remote Control"))
        # (Claude's prompt, as 2.1.327 draws its whole screen for an attach: "❯\xa0\r───" when it's empty)
        self.assertTrue(td.rc_prompt_empty("\x1b[2J\x1b[H❯ old\x1b[9;1H❯\xa0\x1b[7m \x1b[27m\r\x1b[1B────".encode()))
        self.assertFalse(td.rc_prompt_empty("\x1b[2J\x1b[H❯\xa0hello\r────".encode()))
        self.assertFalse(td.rc_prompt_empty("\x1b[2J\x1b[H❯\xa0two\rlines\r────".encode()))
        self.assertIsNone(td.rc_prompt_empty("\x1b[H❯\xa0\r────".encode()), "not its whole screen")
        self.assertIsNone(td.rc_prompt_empty("\x1b[2J\x1b[Hno prompt here".encode()))
        self.assertIsNone(td.rc_prompt_empty("\x1b[2J\x1b[H❯\xa0".encode()))
        # An empty prompt's placeholder is drawn dim (a queued message's hint, a suggested reply, an
        # example), its first letter maybe as the cursor: nothing typed. As 2.1.327 drew it, a message queued:
        hint = ("\x1b[2J\x1b[H─ chat ─\r\x1b[1B\x1b[38;2;153;153;153m❯\xa0\x1b[39m\x1b[2m\x1b[48;2;38;79;120m"
                "Press up to edit queued messages\x1b[22m          \r\x1b[1B\x1b[49m\x1b[38;2;136;136;136m────")
        self.assertTrue(td.rc_prompt_empty(hint.encode()))
        self.assertTrue(td.rc_prompt_empty("\x1b[2J\x1b[H❯\xa0\x1b[7mc\x1b[27m\x1b[2mommit this\x1b[22m\r────".encode()),
                        "the cursor on its first letter, the rest dim")
        self.assertTrue(td.rc_prompt_empty("\x1b[2J\x1b[H❯\xa0\x1b[2mrun the tests\x1b[0m\r────".encode()), "(dim till a reset)")
        # what you typed is drawn plainly: with a dim completion after it, a cursor in it, or alone
        self.assertFalse(td.rc_prompt_empty("\x1b[2J\x1b[H❯\xa0/rem\x1b[2mote-control\x1b[22m\r────".encode()))
        self.assertFalse(td.rc_prompt_empty("\x1b[2J\x1b[H❯\xa0ab\x1b[7mc\x1b[27md\r────".encode()))
        self.assertFalse(td.rc_prompt_empty("\x1b[2J\x1b[H❯\xa0\x1b[7ma\x1b[27m\r────".encode()), "one letter, the cursor on it")

    def test_on_types_the_command_and_answers_with_its_page(self):
        claude = FakeSession(self, self.profile)
        with self.looks(self.on):
            self.assertEqual(td.remote_control_live(self.home, [], self.entry, self.profile, True),
                             (True, "Remote Control is on", self.LINK))
        self.assertTrue(claude.done.wait(5))
        self.assertEqual(claude.typed, [self.TYPED], "typed, key by key, then Enter: nothing else")
        self.assertEqual(claude.picked, ["connect"])
        (request,) = claude.requests
        self.assertEqual({k: request[k] for k in ("op", "short", "cols", "rows")},
                         {"op": "attach", "short": "job7", "cols": 120, "rows": 40})

    def test_while_claude_works_too(self):
        # (an immediate command: typed, Claude runs it at once and its turn goes on)
        for status in ("busy", "shell"):
            with self.subTest(status=status):
                claude = FakeSession(self, self.profile)
                with self.looks(dict(self.on, status=status)):
                    self.assertTrue(td.remote_control_live(self.home, [], dict(self.entry, status=status, jobId="job-" + status),
                                                           self.profile, True)[0])
                self.assertTrue(claude.done.wait(5))
                self.assertEqual(claude.picked, ["connect"])

    def test_a_chat_that_waits_for_your_reply_too(self):
        # (its turn ended with a question: its job blocked, the row "waiting", but its session idle, the prompt free)
        write(self.home / ".claude-work/jobs/job7/state.json", {"state": "working", "tempo": "blocked", "needs": "your reply"})
        write(self.home / ".claude-work/sessions/17.json", self.entry)
        (row,) = [s for s in self.group(self.collect(with_tokens=False), "work")["sessions"] if s["sessionId"] == "bgrc"]
        self.assertEqual((row["state"], row["waitingFor"], row["remoteSwitch"]), ("waiting", "", True))
        claude = FakeSession(self, self.profile)
        with self.looks(self.on):
            self.assertEqual(td.remote_control_live(self.home, [], self.entry, self.profile, True),
                             (True, "Remote Control is on", self.LINK))
        self.assertTrue(claude.done.wait(5))
        self.assertEqual(claude.picked, ["connect"])

    def test_one_at_a_time_a_chat(self):
        # (a second click while the first is on its way types nothing)
        claude = FakeSession(self, self.profile)
        with self.looks(self.entry):
            self.assertEqual(td.remote_control_live(self.home, [], self.entry, self.profile, True, wait=0.05),
                             (True, "Remote Control is turning on", None))
            self.assertEqual(td.remote_control_live(self.home, [], self.entry, self.profile, True),
                             (False, "Talpy Den is at it already", None))
        self.assertEqual(len(claude.requests), 1)

    def test_on_or_off_already_types_nothing(self):
        claude = FakeSession(self, self.profile)
        self.assertEqual(td.remote_control_live(self.home, [], self.on, self.profile, True),
                         (True, "Remote Control is on", self.LINK))
        self.assertEqual(td.remote_control_live(self.home, [], self.entry, self.profile, False),
                         (True, "Remote Control is off", None))
        self.assertEqual(claude.requests, [])

    def test_on_when_it_was_on_after_all_picks_continue(self):
        # (its dialog, the mark on Continue: Enter picks it, nothing changes)
        claude = FakeSession(self, self.profile, on=True)
        self.assertEqual(td.remote_control_through_attach(claude.path, FakeAttach.KEY, "job7", (120, 40), True),
                         (True, "Remote Control is on"))
        self.assertTrue(claude.done.wait(5))
        self.assertEqual(claude.picked, ["Continue"])
        self.assertTrue(claude.on)

    def live(self, claude):
        """find_chat_live answers the session as claude has it now: on or off."""
        return mock.patch.object(td, "find_chat_live", side_effect=lambda *a, **k: (self.on if claude.on else self.entry, self.profile))

    def test_the_first_time_in_a_profile_claudes_question_is_answered_with_enable(self):
        # (it asks once its account check is done, here later than one read of what it shows: the click is the answer)
        claude = FakeSession(self, self.profile, asks=True, ask_after=td.RC_FRAME_MAX + 0.5)
        with self.live(claude):
            self.assertEqual(td.remote_control_live(self.home, [], self.entry, self.profile, True),
                             (True, "Remote Control is on", self.LINK))
        self.assertTrue(claude.done.wait(5))
        self.assertEqual(claude.picked, ["Enable Remote Control"])
        self.assertEqual(claude.typed, [self.TYPED + b"\r"])
        self.assertTrue(td.rc_asks(claude.question()))
        self.assertFalse(td.rc_asks("\x1b[40;3H  Disconnect this session\x1b[41;3H❯ Continue".encode()),
                         "the dialog of a chat that has it on isn't the question")
        self.assertFalse(td.rc_asks("❯ /remote-control\x1b[2C\x1b[2mEnable Remote Control".encode()), "nor its words, the mark elsewhere")

    def test_the_questions_words_in_what_the_chat_writes_get_no_key(self):
        # (Claude's answer, streaming as it works, says them: no mark on them, so no ↑ or Esc goes into its prompt)
        claude = FakeSession(self, self.profile)
        claude.key = lambda conn, key: conn.sendall(
            "\x1b[30;1H● Talpy Den answers \"1. Enable Remote Control\" (not \"2. Never mind\") for you.".encode()) if key == b"\r" else None
        with self.looks(self.entry):
            self.assertEqual(td.remote_control_live(self.home, [], self.entry, self.profile, True, wait=1),
                             (True, "Remote Control is turning on", None))
        self.assertTrue(claude.done.wait(5))
        self.assertEqual(claude.typed, [self.TYPED])

    def test_the_question_with_the_mark_on_never_mind_gets_it_moved_up_first(self):
        claude = FakeSession(self, self.profile, asks=True, ask_at=1)
        with self.live(claude):
            self.assertEqual(td.remote_control_live(self.home, [], self.entry, self.profile, True),
                             (True, "Remote Control is on", self.LINK))
        self.assertTrue(claude.done.wait(5))
        self.assertEqual(claude.picked, ["Enable Remote Control"])
        self.assertEqual(claude.typed, [self.TYPED + b"\x1b[A\r"])

    def test_a_question_where_enable_never_gets_the_mark_is_closed_with_esc(self):
        # (nothing picked: Claude's Esc there is Never mind, and Remote Control stays off)
        claude = FakeSession(self, self.profile, asks=("Never mind", "Enable Remote Control"))
        with self.live(claude):
            ok, message, link = td.remote_control_live(self.home, [], self.entry, self.profile, True)
        self.assertEqual((ok, link), (False, None))
        self.assertIn("didn't look as Talpy Den knows it: turn it on in a terminal", message)
        self.assertTrue(claude.done.wait(5))
        self.assertEqual(claude.picked, ["Esc"])
        self.assertEqual(claude.typed, [self.TYPED + b"\x1b[A" * (td.RC_UPS + 1) + b"\x1b"])
        self.assertFalse(claude.on)

    def test_no_question_and_not_on_yet_waits_no_longer_than_the_wait(self):
        # (Claude asks nothing and connects slowly: the wait is the whole call's, not one for the question and one more)
        claude = FakeSession(self, self.profile)
        claude.key = lambda conn, key: None
        with self.looks(self.entry):
            started = time.monotonic()
            self.assertEqual(td.remote_control_live(self.home, [], self.entry, self.profile, True, wait=1.5),
                             (True, "Remote Control is turning on", None))
            self.assertLess(time.monotonic() - started, 1.5 + td.RC_FRAME_MAX + 0.5)

    def test_off_marks_disconnect_then_presses_enter(self):
        claude = FakeSession(self, self.profile, on=True)
        with self.looks(self.off):
            self.assertEqual(td.remote_control_live(self.home, [], self.on, self.profile, False),
                             (True, "Remote Control is off", None))
        self.assertTrue(claude.done.wait(5))
        self.assertEqual(claude.picked, ["Disconnect this session"])
        self.assertEqual(claude.typed, [self.TYPED + b"\x1b[A\x1b[A\r"])

    def test_off_with_two_choices_and_with_the_mark_on_disconnect_already(self):
        for choices, at, ups in ((("Disconnect this session", "Continue"), None, 1),
                                 (("Disconnect this session", "Show QR code", "Continue"), 0, 0)):
            with self.subTest(choices=choices, at=at):
                claude = FakeSession(self, self.profile, on=True, choices=choices, at=at)
                self.assertEqual(td.remote_control_through_attach(claude.path, FakeAttach.KEY, "job7", (120, 40), False),
                                 (True, "Remote Control is off"))
                self.assertTrue(claude.done.wait(5))
                self.assertEqual(claude.picked, ["Disconnect this session"])
                self.assertEqual(claude.typed[-1], self.TYPED + b"\x1b[A" * ups + b"\r")

    def test_never_enter_when_disconnect_never_gets_the_mark(self):
        # (a dialog Talpy Den doesn't know: it closes it with Esc, nothing picked)
        claude = FakeSession(self, self.profile, on=True, choices=("Stop this session", "Show QR code", "Continue"))
        ok, message = td.remote_control_through_attach(claude.path, FakeAttach.KEY, "job7", (120, 40), False)
        self.assertFalse(ok)
        self.assertIn("didn't look as Talpy Den knows it", message)
        self.assertTrue(claude.done.wait(5))
        self.assertEqual(claude.picked, ["Esc"])
        self.assertEqual(claude.typed[-1], self.TYPED + b"\x1b[A" * (td.RC_UPS + 1) + b"\x1b")

    def test_nothing_is_typed_over_what_its_prompt_has(self):
        # (it would go out with the command), nor where the prompt can't be seen
        for kw, said in (({"draft": "hello"}, "Something is typed in its prompt"), ({"whole": False}, "can't see its prompt")):
            with self.subTest(**kw):
                claude = FakeSession(self, self.profile, **kw)
                ok, message, _link = td.remote_control_live(self.home, [], self.entry, self.profile, True)
                self.assertFalse(ok)
                self.assertIn(said, message)
                self.assertTrue(claude.done.wait(5))
                self.assertEqual(claude.typed, [b""], "nothing typed")
                self.assertEqual(claude.draft, kw.get("draft", ""))
                td.stop_turn("job7", forget=True)

    def test_nothing_is_typed_into_one_of_its_agents(self):
        # (its terminal shows one of its agents: the command would be typed there, in place of the chat)
        service = FakeAttach(self, self.profile, FakeAttach.takes_it, frame=attach_frame(FOOT_AGENT))
        ok, message = td.remote_control_through_attach(service.path, FakeAttach.KEY, "job7", (120, 40), True)
        self.assertEqual((ok, message.split(",")[0]), (False, "Its terminal shows one of its agents"))
        self.assertTrue(service.done.wait(5))
        self.assertEqual(service.typed, [b""])

    def test_nothing_is_typed_where_it_can_not_be_done(self):
        claude = FakeSession(self, self.profile)
        for entry, on, said in ((dict(self.entry, kind="interactive", jobId=None), True, "in its terminal, type /remote-control"),
                                (dict(self.entry, jobId="../x"), True, "background chat"),
                                (dict(self.entry, version="2.1.300"), True, "Claude Code 2.1.300"),
                                (dict(self.entry, version="2.2.0"), True, "Claude Code 2.2.0"),
                                (dict(self.entry, status="waiting", waitingFor="permission prompt"), True, "answer it first"),
                                (dict(self.on, status="waiting", waitingFor="dialog open"), False, "close it first"),
                                (dict(self.entry, pid=os.getppid()), True, "size of its terminal")):
            with self.subTest(entry=entry, on=on):
                ok, message, _link = td.remote_control_live(self.home, [], entry, self.profile, on)
                self.assertFalse(ok)
                self.assertIn(said, message)
        self.assertEqual(claude.requests, [], "never attached")

    def test_a_service_that_answers_otherwise_gets_nothing_typed(self):
        claude = FakeSession(self, self.profile)
        claude.answer = lambda r: dict(FakeAttach.takes_it(r), workerCliVersion="2.3.0")
        ok, message, _link = td.remote_control_live(self.home, [], self.entry, self.profile, True)
        self.assertFalse(ok)
        self.assertIn("Claude Code 2.3.0", message)
        self.assertTrue(claude.done.wait(5))
        self.assertEqual(claude.typed, [b""])
        (self.profile.path / "daemon/control.key").unlink()
        self.assertEqual(td.remote_control_live(self.home, [], self.entry, self.profile, True),
                         (False, "Claude's background service can't be asked", None))


class FakeModeSession(FakeSession):
    """A background session as Talpy Den's mode tag sees it through an
    attach (Claude 2.1.337, as checked live): its whole screen first, in a
    frame of its own, Claude's line under the prompt saying its mode ("⏸
    manual mode on", "⏵⏵ auto mode on"…); Shift+Tab goes to the next mode
    of its round (Don't ask to Manual), and Claude redraws only that line,
    from the top left (ESC[H, then down to it, the rest of it erased).
    foot: the lines under the prompt in place of the mode's; still: it takes
    no notice of a press. presses: how many it got."""

    LINES = {"default": "⏸ manual mode on", "acceptEdits": "⏵⏵ accept edits on (shift+tab to cycle)",
             "plan": "⏸ plan mode on (shift+tab to cycle)", "auto": "⏵⏵ auto mode on (shift+tab to cycle)",
             "bypassPermissions": "⏵⏵ bypass permissions on (shift+tab to cycle)", "dontAsk": "⏵⏵ don't ask on"}

    def __init__(self, test, profile, mode="default", cycle=("default", "acceptEdits", "plan", "auto"), foot=None,
                 still=False):
        self.mode, self.cycle, self.foot, self.still, self.presses = mode, list(cycle), foot, still, 0
        FakeAttach.__init__(self, test, profile, FakeAttach.takes_it, frame=self.screen())

    def screen(self):
        prompt = f"\x1b[44;1H{'─' * 40}\x1b[1B\r❯\xa0\x1b[7m \x1b[27m\r\x1b[1B{'─' * 40}"
        foot = self.foot if self.foot is not None else f"\x1b[47;3H{self.LINES[self.mode]} · ← 1 agent"
        return ("\x1b[?2026h\x1b[2J\x1b[H✻ Working…" + prompt + foot + "\x1b[?2026l").encode()

    def key(self, conn, key):
        if key != td.MODE_KEY:
            return
        self.presses += 1
        if self.still:
            return
        at = self.cycle.index(self.mode) if self.mode in self.cycle else -1
        self.mode = self.cycle[(at + 1) % len(self.cycle)]
        conn.sendall(f"\x1b[?2026h\x1b[H\r\x1b[2C\x1b[46B{self.LINES[self.mode]} · ← 1 agent\x1b[K\x1b[50;1H\x1b[47;3H"
                     "\x1b[?2026l".encode())


class PermissionModeTests(Fixture):
    """A background chat's permission mode, picked from its mode tag: Claude
    has no request for it, so Talpy Den presses Shift+Tab in the live
    session through a moment's attach, as you would in its terminal, and
    reads Claude's line under the prompt after each press till it says the
    mode picked (Claude Code 2.1.337, checked live: Manual, Accept edits,
    Plan, Bypass permissions where allowed, Auto where offered, Manual)."""

    def setUp(self):
        super().setUp()
        self.profile = next(p for p in td.discover_profiles(self.home) if p.label == "work")
        self.entry = session("bgmode", kind="bg", status="busy", jobId="job7", version="2.1.337")
        for p in (mock.patch.object(td, "tty_size", side_effect=lambda pid: (120, 50) if pid == PID else None),
                  mock.patch.object(td, "cache_dir", return_value=self.cache),
                  mock.patch.object(td, "MODE_WAIT", 0.5)):
            p.start()
            self.addCleanup(p.stop)

    def test_shift_tab_till_claude_says_the_mode_also_while_it_works(self):
        claude = FakeModeSession(self, self.profile)
        self.assertEqual(td.mode_live(self.entry, self.profile, "auto"), (True, "Switched to auto mode"))
        self.assertEqual((claude.mode, claude.presses), ("auto", 3))
        self.assertTrue(claude.done.wait(5))
        self.assertEqual(claude.typed, [td.MODE_KEY * 3])
        self.assertEqual(claude.requests[0]["cols"], 120)   # (at its terminal's size: one attached isn't resized)

    def test_in_that_mode_already_nothing_is_pressed(self):
        claude = FakeModeSession(self, self.profile, mode="plan")
        self.assertEqual(td.mode_live(self.entry, self.profile, "plan"), (True, "It's in plan mode already"))
        self.assertTrue(claude.done.wait(5))
        self.assertEqual(claude.typed, [b""])

    def test_a_mode_claude_doesnt_offer_leaves_it_as_it_was(self):
        # (round once: back where it began; bypass permissions only in a chat started with it allowed)
        claude = FakeModeSession(self, self.profile, mode="auto")
        ok, said = td.mode_live(self.entry, self.profile, "bypassPermissions")
        self.assertFalse(ok)
        self.assertEqual(said, td.MODE_NOT_OFFERED["bypassPermissions"] + ", so its mode is as it was")
        self.assertEqual((claude.mode, claude.presses), ("auto", 4))
        # one in Don't ask (not in the round): it says where it is now
        claude = FakeModeSession(self, self.profile, mode="dontAsk", cycle=("default", "acceptEdits", "plan"))
        self.assertEqual(td.mode_live(self.entry, self.profile, "auto"),
                         (False, td.MODE_NOT_OFFERED["auto"] + ". It's in manual mode now"))
        self.assertEqual(claude.mode, "default")

    def test_a_press_claude_takes_no_notice_of_ends_it(self):
        claude = FakeModeSession(self, self.profile, still=True)
        ok, said = td.mode_live(self.entry, self.profile, "plan")
        self.assertFalse(ok)
        self.assertTrue(said.startswith("Its mode didn't change from manual mode"), said)
        self.assertEqual(claude.presses, 1)

    def test_nothing_is_pressed_where_shift_tab_would_go_elsewhere(self):
        # its prompt or dialog open: no attach at all
        claude = FakeModeSession(self, self.profile)
        asks = dict(self.entry, status="waiting", waitingFor="permission prompt")
        self.assertEqual(td.mode_live(asks, self.profile, "auto"), (False, "It waits for your answer to its prompt: answer it first"))
        self.assertEqual(claude.requests, [])
        # a terminal's, or one of a Claude Code it wasn't checked on
        self.assertFalse(td.mode_live(dict(self.entry, kind="interactive"), self.profile, "auto")[0])
        self.assertIn("2.3.0", td.mode_live(dict(self.entry, version="2.3.0"), self.profile, "auto")[1])
        self.assertEqual(claude.requests, [])
        # one of its agents shown, its lists open, no mode under its prompt: attached, nothing pressed
        for foot, words in ((FOOT_AGENT, "shows one of its agents"), (FOOT_LIST, "list open"),
                            ("\x1b[47;3H? for shortcuts", "can't see its mode")):
            claude = FakeModeSession(self, self.profile, foot=foot)
            ok, said = td.mode_live(self.entry, self.profile, "auto")
            self.assertFalse(ok)
            self.assertIn(words, said)
            self.assertTrue(claude.done.wait(5))
            self.assertEqual((claude.typed, claude.presses), ([b""], 0))

    def test_one_at_a_time_a_chat(self):
        FakeModeSession(self, self.profile)
        self.assertTrue(td.stop_turn("mode:job7"))
        self.assertEqual(td.mode_live(self.entry, self.profile, "auto"), (False, "Talpy Den is changing its mode already"))
        td.stop_turn("mode:job7", forget=True)
        self.assertTrue(td.mode_live(self.entry, self.profile, "auto")[0])
        self.assertTrue(td.stop_turn("mode:job7"), "let go once done")


class TtySizeTests(unittest.TestCase):
    def test_the_size_of_a_process_terminal(self):
        # (read without touching what goes through it: what a Stop attaches at)
        import fcntl
        import struct
        import termios
        master, slave = os.openpty()
        self.addCleanup(os.close, master)
        fcntl.ioctl(slave, termios.TIOCSWINSZ, struct.pack("HHHH", 40, 120, 0, 0))
        proc = subprocess.Popen(["sleep", "30"], stdin=slave, stdout=subprocess.DEVNULL)
        os.close(slave)
        self.addCleanup(proc.wait)
        self.addCleanup(proc.kill)
        plain = subprocess.Popen(["sleep", "30"], stdin=subprocess.DEVNULL)
        self.addCleanup(plain.wait)
        self.addCleanup(plain.kill)
        self.assertEqual(td.tty_size(proc.pid), (120, 40))
        self.assertIsNone(td.tty_size(plain.pid))   # (no terminal)
        self.assertIsNone(td.tty_size(DEAD_PID))
        self.assertIsNone(td.tty_size(None))


class SeveralWidgetsTests(unittest.TestCase):
    """A panel widget and one in the system tray: one of them notifies, and they share their settings."""

    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.root = Path(self.tmp.name) / "cache"

    def test_the_widget_running_longest_notifies(self):
        self.assertTrue(td.elect_notifier(self.root, "panel", 2000, 1000))
        self.assertFalse(td.elect_notifier(self.root, "tray", 2000, 1500))
        self.assertTrue(td.elect_notifier(self.root, "panel", 2000, 3000))
        # the panel's widget is gone: after 3 of its check intervals and some grace, the tray's takes over
        self.assertFalse(td.elect_notifier(self.root, "tray", 2000, 3000 + 3 * 2000 + td.INSTANCE_GRACE_MS))
        self.assertTrue(td.elect_notifier(self.root, "tray", 2000, 3001 + 3 * 2000 + td.INSTANCE_GRACE_MS))
        # one that checks rarely (nothing runs) isn't counted out early
        self.assertFalse(td.elect_notifier(self.root, "old", 60000, 0) and False)
        root = Path(self.tmp.name) / "other"
        td.elect_notifier(root, "slow", 60000, 0)
        self.assertFalse(td.elect_notifier(root, "fast", 2000, 150000))   # 2.5 min later: slow still counts

    def test_a_copy_noted_before_the_clock_was_set_back_has_gone_too(self):
        hour = 3600_000
        self.assertTrue(td.elect_notifier(self.root, "panel", 2000, 100 * hour))
        self.assertFalse(td.elect_notifier(self.root, "tray", 2000, 100 * hour + 2000))
        # the clock goes back 6 hours and the panel's widget is closed: its note is "from the
        # future" and mustn't keep the tray's widget from notifying until the clock catches up
        self.assertTrue(td.elect_notifier(self.root, "tray", 2000, 94 * hour))
        self.assertTrue(td.elect_notifier(self.root, "tray", 2000, 94 * hour + 2000))

    def test_settings_are_shared(self):
        defaults = td.config_defaults()
        self.assertEqual((defaults["pollInterval"], defaults["showPet"], defaults["sshHosts"]), (2000, True, ""))
        self.assertIsNone(td.shared_settings(self.root))
        # a widget nobody set up yet mustn't replace what the others use
        self.assertEqual(td.save_shared_settings(self.root, "tray", dict(defaults), 1000, unless_default=True),
                         (False, "Nothing set up yet"))
        self.assertIsNone(td.shared_settings(self.root))
        values = dict(defaults, sshHosts="lab", bogus=1)
        self.assertTrue(td.save_shared_settings(self.root, "panel", values, 2000, unless_default=True)[0])
        shared = td.shared_settings(self.root)
        self.assertEqual((shared["at"], shared["by"], shared["values"]["sshHosts"]), (2000, "panel", "lab"))
        self.assertNotIn("bogus", shared["values"])
        self.assertEqual(oct((td.state_dir(self.root) / "settings.json").stat().st_mode & 0o777), "0o600")

    def test_through_the_status_check(self):
        home = Path(self.tmp.name) / "home"
        (home / ".claude/sessions").mkdir(parents=True)
        env = dict(os.environ, HOME=str(home), XDG_CACHE_HOME=str(Path(self.tmp.name)))
        run = lambda *a: json.loads(subprocess.run([sys.executable, "-I", str(ROOT / "package/contents/code/talpy_den.py"),
                                                    "--no-tokens", *a], capture_output=True, text=True, env=env).stdout)
        jobs = Path(self.tmp.name) / "talpy-den/jobs.json"   # (another home than this account's: in its cache)
        self.assertNotIn("notifier", run())   # GNOME and VS Code: one copy, no question
        self.assertFalse(jobs.exists())   # (not the copy that does the computer's work: it doesn't write the jobs file)
        first = run("--instance", "12/3", "--interval-ms", "2000")
        self.assertEqual((first["notifier"], first["sharedSettings"]), (True, None))
        self.assertEqual(json.loads(jobs.read_text())["jobs"], [])   # (the one that notifies does; no chats here)
        self.assertFalse(run("--instance", "40/1", "--interval-ms", "2000")["notifier"])
        jump = [sys.executable, "-I", str(ROOT / "package/contents/code/jump.py")]
        out = subprocess.run(jump + ["--save-settings", json.dumps({"sshHosts": "lab"}), "--by", "12/3"],
                             capture_output=True, text=True, env=env).stdout
        self.assertTrue(json.loads(out)["ok"], out)
        shared = run("--instance", "40/1")["sharedSettings"]
        self.assertEqual((shared["by"], shared["values"]), ("12/3", {"sshHosts": "lab"}))


class JobsFileTests(unittest.TestCase):
    """The chats, their states and where they run, for other programs: a status bar, a desk display."""

    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.path = Path(self.tmp.name) / "run/talpy-den/jobs.json"
        self.cache = Path(self.tmp.name) / "cache"
        self.groups = [
            {"name": "work", "id": "a1", "plan": "Team", "sessions": [
                {"key": ".claude-work/s1/live", "name": "Fix the parser", "state": "waiting", "since": 1000,
                 "cwdShort": "~/app", "peek": "a secret prompt", "waitingFor": "Bash(rm -rf secret)"},
                {"key": ".claude-work/s2/job", "name": "", "state": "idle", "since": 2000, "cwdShort": "~/docs"}],
             "limits": {"updatedAt": 4000, "windows": [
                 {"key": "five_hour", "label": "5h", "pct": 40.0, "resetsAt": 9000, "reset": False,
                  "forecast": {"fullAt": 8000, "secret": 1}},
                 {"key": "seven_day", "label": "7d", "pct": 0.0, "resetsAt": None, "reset": True, "endedAt": 3500}]}},
            {"name": "personal", "id": "b2", "plan": "Pro", "sessions": [
                {"key": ".claude-personal/s3/live", "name": "Release notes", "state": "done", "since": 3000,
                 "cwdShort": "~/site"}]}]

    def here(self, now):   # (this computer's check)
        return td.publish_jobs(self.path, self.cache, "", td.place_jobs(self.groups), now,
                               td.place_accounts(self.groups))

    def jobs(self, key="jobs"):
        return json.loads(self.path.read_text())[key]

    def test_only_what_a_status_shows(self):
        self.assertTrue(self.here(5000))
        self.assertEqual(json.loads(self.path.read_text()), {"version": 1, "updatedAt": 5000, "jobs": [
            {"id": ".claude-work/s1/live", "name": "Fix the parser", "state": "waiting", "since": 1000,
             "startedAt": None, "account": "work", "folder": "~/app", "host": "", "where": "local"},
            {"id": ".claude-work/s2/job", "name": "", "state": "idle", "since": 2000,
             "startedAt": None, "account": "work", "folder": "~/docs", "host": "", "where": "local"},
            {"id": ".claude-personal/s3/live", "name": "Release notes", "state": "done", "since": 3000,
             "startedAt": None, "account": "personal", "folder": "~/site", "host": "", "where": "local"}], "accounts": [
            {"id": "a1", "name": "work", "plan": "Team", "host": "", "where": "local", "windows": [
                {"key": "five_hour", "label": "5h", "pct": 40.0, "resetsAt": 9000},
                {"key": "seven_day", "label": "7d", "pct": 0.0, "resetsAt": None}]},   # (past its reset: 0%)
            {"id": "b2", "name": "personal", "plan": "Pro", "host": "", "where": "local", "windows": []}]})
        self.assertNotIn("secret", self.path.read_text())   # (no prompts, nor what a chat asks)
        self.assertEqual(oct(self.path.stat().st_mode & 0o777), "0o600")
        self.assertEqual(oct(self.path.parent.stat().st_mode & 0o777), "0o700")

    def test_jobs_carry_when_the_chat_started(self):
        # (a desk display shows the newest started first: Talpy Den Display)
        groups = [{"name": "work", "sessions": [
            {"key": ".claude/s1/live", "name": "a", "state": "working", "since": 2000, "startedAt": 1000},
            {"key": ".claude/s2/live", "name": "b", "state": "working", "since": 2000}]}]
        here, lab = td.place_jobs(groups), td.place_jobs(groups, "lab", "ssh", offset_ms=500)
        self.assertEqual([j["startedAt"] for j in here], [1000, None])
        self.assertEqual([j["startedAt"] for j in lab], [1500, None])

    def test_written_again_only_when_a_chat_changes(self):
        self.here(5000)
        first = self.path.stat()
        self.assertFalse(self.here(6000))   # the same: no new file, so no event
        self.assertEqual((self.path.stat().st_ino, json.loads(self.path.read_text())["updatedAt"]),
                         (first.st_ino, 5000))
        self.groups[0]["sessions"][0].update(state="working", since=5500)
        self.assertTrue(self.here(7000))
        self.assertNotEqual(self.path.stat().st_ino, first.st_ino)   # a new file renamed over it (IN_MOVED_TO)
        self.assertEqual(self.jobs()[0]["state"], "working")
        self.assertEqual([p.name for p in self.path.parent.iterdir()], ["jobs.json"])   # (no temporary file left)
        self.groups[0]["sessions"].pop()   # a chat that's gone
        self.assertTrue(self.here(8000))
        self.assertEqual(len(self.jobs()), 2)
        self.groups[0]["limits"]["windows"][0]["pct"] = 41.0   # a plan's usage that moves on: written too
        self.assertTrue(self.here(9000))
        self.assertEqual(self.jobs("accounts")[0]["windows"][0]["pct"], 41.0)
        self.groups[0]["limits"]["updatedAt"] = 8500   # read again, the same numbers: nothing to write
        self.assertFalse(self.here(9500))

    def test_each_machines_chats(self):
        td.host_answers(self.cache).mkdir(parents=True)

        def answered(host, at_ms):   # (remote.py keeps each place's last answer there)
            kept = td.host_answers(self.cache) / (host + ".json")
            kept.write_text("{}")
            os.utime(str(kept), (at_ms / 1000, at_ms / 1000))
        now = 10_000_000
        lab = [{"name": "work", "id": "a1", "plan": "Team", "sessions": [
            {"key": ".claude/s9/job", "name": "Train", "state": "working", "since": 2000, "cwdShort": "/srv"}],
            "limits": {"windows": [{"key": "five_hour", "label": "5h", "pct": 42.0, "resetsAt": 9000}]}}]
        answered("lab", now)
        td.publish_jobs(self.path, self.cache, "lab", td.place_jobs(lab, "lab", "ssh", offset_ms=500), now,
                        td.place_accounts(lab, "lab", "ssh", offset_ms=500))
        answered("podman:web", now)
        td.publish_jobs(self.path, self.cache, "podman:web", td.place_jobs(lab, "podman:web", "podman"), now)
        self.here(now)
        self.assertEqual([(j["host"], j["where"], j["name"]) for j in self.jobs()],
                         [("", "local", "Fix the parser"), ("", "local", ""), ("", "local", "Release notes"),
                          ("lab", "ssh", "Train"), ("podman:web", "podman", "Train")])   # (this computer's first)
        self.assertEqual((self.jobs()[3]["id"], self.jobs()[3]["since"]), ("lab:.claude/s9/job", 2500))   # (our clock)
        # the same account logged in there too: the same id, so a reader can tell
        self.assertEqual([(a["id"], a["host"], a["windows"][0]["resetsAt"] if a["windows"] else None)
                          for a in self.jobs("accounts")], [("a1", "", 9000), ("b2", "", None), ("a1", "lab", 9500)])
        # this computer's check changes its own only
        self.groups.pop()
        self.here(now + 1000)
        self.assertEqual([j["host"] for j in self.jobs()], ["", "", "lab", "podman:web"])
        # a check that couldn't reach a place takes its chats out: they can't be seen
        self.assertTrue(td.publish_jobs(self.path, self.cache, "lab", None, now + 2000))
        self.assertEqual([j["host"] for j in self.jobs()], ["", "", "podman:web"])
        self.assertEqual([a["host"] for a in self.jobs("accounts")], [""])   # (its accounts too; "work" here stays)
        # a place nothing checks any more (no longer picked): its chats go once its last answer is 15 minutes old
        self.assertFalse(self.here(now + td.JOBS_HOST_FRESH_MS))
        self.assertTrue(self.here(now + td.JOBS_HOST_FRESH_MS + 1000))
        self.assertEqual([j["host"] for j in self.jobs()], ["", ""])

    def test_a_chat_you_put_aside_is_in_it_as_its_row_shows_it(self):
        # (Mark as Done, Snooze: done, or idle snoozed, while its hold holds; the core's shownState and holdNow)
        now = 10_000_000

        def asks(chat, **more):
            return dict({"key": f".claude/{chat}/live", "chatId": chat, "sessionId": chat, "name": chat, "state": "waiting",
                         "since": 1000, "cwdShort": "~/app", "detail": "Shall I push?",
                         "peek": {"prompt": "Merge it", "replyLine": "Shall I push?"},
                         "permission": {"toolUse": "toolu_01A"}}, **more)

        def hold(s, kind, until=None):
            return {"kind": kind, "at": now - 60_000, "until": until, "said": td.hold_said(s),
                    "ask": (s.get("permission") or {}).get("toolUse")}
        rows = [asks("done"), asks("later"), asks("over"), asks("changed"), asks("other-ask"), asks("lab-only"),
                asks("resumed", chatId="done", sessionId="resumed")]   # (a session the chat was resumed in: its row)
        marks = [{"chat": "done", "host": "", "hold": hold(rows[0], "done")},
                 {"chat": "later", "host": "", "hold": hold(rows[1], "snooze", now + 60_000)},
                 {"chat": "over", "host": "", "hold": hold(rows[2], "snooze", now)},   # (its time came)
                 {"chat": "changed", "host": "", "hold": hold(dict(rows[3], detail="Shall I merge?"), "done")},
                 {"chat": "other-ask", "host": "", "hold": hold(dict(rows[4], permission={"toolUse": "toolu_01B"}), "done")},
                 {"chat": "lab-only", "host": "lab", "hold": hold(rows[5], "done")},   # (a host's chat of that id is another)
                 {"chat": "colour-only", "host": "", "color": "red"}]
        groups = [{"name": "work", "sessions": rows}]
        state = lambda jobs: [(j["name"], j["state"]) for j in jobs]
        self.assertEqual(state(td.place_jobs(groups, holds=td.held_chats(marks), now_ms=now)), [
            ("done", "done"), ("later", "idle"), ("over", "waiting"), ("changed", "waiting"), ("other-ask", "waiting"),
            ("lab-only", "waiting"), ("resumed", "done")])
        self.assertEqual(state(td.place_jobs(groups, holds=td.held_chats(marks), now_ms=now - 1))[2], ("over", "idle"))
        # a host's chat, by this computer's marks for that host
        self.assertEqual(state(td.place_jobs(groups, "lab", "ssh", holds=td.held_chats(marks, "lab"), now_ms=now)),
                         [(s["name"], "done" if s["name"] == "lab-only" else "waiting") for s in rows])
        # it went on, or a later row of the chat waits as it did: as it is (a chat's first row decides, as the core's)
        rows[0]["state"] = "working"
        self.assertEqual(state(td.place_jobs(groups, holds=td.held_chats(marks), now_ms=now))[0::6],
                         [("done", "working"), ("resumed", "waiting")])
        # no holds: nothing hashed
        with mock.patch.object(td, "hold_said", side_effect=AssertionError("hashed")):
            self.assertEqual(len(td.place_jobs(groups, holds={}, now_ms=now)), len(rows))

    def test_a_hosts_chats_put_aside_from_this_computers_marks(self):
        cache = Path(self.tmp.name) / "local/.cache/talpy-den"
        rows = [{"key": ".claude/c1/live", "chatId": "c1", "sessionId": "c1", "name": "Train", "state": "waiting",
                 "detail": "Allow Bash?"}]
        groups = [{"name": "work", "sessions": rows}]
        td.change_mark(cache, "c1", "lab", hold={"kind": "snooze", "at": 1000, "until": None,
                                                 "said": td.hold_said(rows[0]), "ask": None})
        self.assertEqual(td.host_holds(cache, groups, "lab"), {"c1": td.load_marks(cache)["chats"][0]["hold"]})
        self.assertEqual(td.host_holds(cache, groups, "podman:web"), {})
        # none waits: marks.json isn't read
        rows[0]["state"] = "working"
        with mock.patch.object(td, "load_marks", side_effect=AssertionError("read")):
            self.assertEqual(td.host_holds(cache, groups, "lab"), {})

    def test_in_your_runtime_folder(self):
        import pwd
        runtime, cache = Path(self.tmp.name) / "run", Path(self.tmp.name) / "cache"
        runtime.mkdir()
        own = Path(pwd.getpwuid(os.getuid()).pw_dir)
        with mock.patch.dict(os.environ, {"XDG_RUNTIME_DIR": str(runtime)}):
            self.assertEqual(td.jobs_file_path(own, cache), runtime / "talpy-den/jobs.json")
            # another home than your account's (a sandbox, the tests): in its own cache folder
            self.assertEqual(td.jobs_file_path(Path(self.tmp.name) / "home", cache), cache / "jobs.json")
        with mock.patch.dict(os.environ, {"XDG_RUNTIME_DIR": str(runtime / "gone")}):
            self.assertEqual(td.jobs_file_path(own, cache), cache / "jobs.json")
        with mock.patch.dict(os.environ):
            os.environ.pop("XDG_RUNTIME_DIR", None)
            self.assertEqual(td.jobs_file_path(own, cache), cache / "jobs.json")


class HoldPortTests(unittest.TestCase):
    """The core's holdSaid and holdNow (model.ts), as the jobs file decides with them (place_jobs)."""

    # (shared with core/test/holds.test.ts's HOLD_SAID_VECTORS: the same rows, the same words)
    VECTORS = [
        ({"peek": None, "detail": ""}, "878f5675"),
        ({"peek": {"prompt": "Merge it", "replyLine": "Shall I fast-forward main?"}, "detail": "Shall I fast-forward main?"},
         "ffc9e192"),
        ({"peek": {"prompt": "Café crème, s’il vous plaît", "replyLine": "Voilà: déjà fait"}, "detail": ""}, "9c56a05b"),
        ({"peek": {"prompt": "Ship it 🚀", "replyLine": "Done ✅"}, "detail": "Bash: rm -rf build 🧹"}, "516f1a33"),
        ({"detail": "Allow Bash?"}, "ef956509"),
        ({"peek": {"prompt": "\ud83d", "replyLine": ""}, "detail": ""}, "a6f612a4"),   # (half an emoji: one unit)
    ]

    def test_what_a_chat_had_said_as_the_core_hashes_it(self):
        for s, said in self.VECTORS:
            self.assertEqual(td.hold_said(s), said, s)
        self.assertEqual(td.hold_said({"peek": "a prompt", "detail": ""}), "878f5675")   # (a peek that isn't one: none)

    def test_whether_a_hold_still_holds(self):
        s = {"state": "waiting", "detail": "Shall I push?", "peek": {"prompt": "Merge it", "replyLine": "Shall I push?"},
             "permission": {"toolUse": "toolu_01A", "request": "r1"}}
        hold = {"kind": "snooze", "at": 0, "until": 2000, "said": td.hold_said(s), "ask": "toolu_01A"}
        self.assertEqual(td.hold_now(hold, s, 1000), "on")
        self.assertEqual(td.hold_now(hold, dict(s, permission={"toolUse": "toolu_01A", "request": "r2"}), 1000), "on")
        self.assertEqual(td.hold_now(hold, dict(s, permission=None), 1000), "on")   # (it asks by keys now: the same)
        self.assertEqual(td.hold_now(hold, dict(s, state="working"), 1000), "changed")
        self.assertEqual(td.hold_now(hold, dict(s, detail="Shall I push too?"), 1000), "changed")
        self.assertEqual(td.hold_now(hold, dict(s, peek={"prompt": "Merge it", "replyLine": "Done."}), 1000), "changed")
        self.assertEqual(td.hold_now(hold, dict(s, permission={"toolUse": "toolu_01B"}), 1000), "changed")
        self.assertEqual(td.hold_now(hold, s, 2000), "ended")
        self.assertEqual(td.hold_now(dict(hold, kind="done", until=None), s, 10 ** 13), "on")
        self.assertEqual(td.hold_now(dict(hold, until=None), s, 10 ** 13), "on")   # (snoozed until it changes)


class HeldJobsCheckTests(Fixture):
    """This computer's check puts a chat you put aside in the jobs file as its row shows it."""

    def test_through_the_status_check(self):
        env = dict(os.environ, HOME=str(self.home))
        run = lambda: json.loads(subprocess.run([sys.executable, "-I", str(ROOT / "package/contents/code/talpy_den.py"),
                                                 "--no-tokens", "--instance", "1/1", "--interval-ms", "2000"],
                                                capture_output=True, text=True, env=env).stdout)
        cache = self.home / ".cache/talpy-den"
        jobs = lambda: {j["id"]: j["state"] for j in json.loads((cache / "jobs.json").read_text())["jobs"]}
        first = run()
        row = next(s for g in first["groups"] for s in g["sessions"] if s["sessionId"] == "waiting")
        self.assertEqual(jobs()[row["key"]], "waiting")
        td.change_mark(cache, "waiting", hold={"kind": "done", "at": 1000, "until": None, "said": td.hold_said(row),
                                               "ask": None})
        run()
        self.assertEqual(jobs()[row["key"]], "done")


def chat_line(kind, content, msg_id=None, stop=None, ts=None, **kw):
    """A transcript entry: a prompt or tool result (user), or one block of a reply (assistant)."""
    message = {"role": kind, "content": content}
    if msg_id:
        message["id"] = msg_id
    if stop:
        message["stop_reason"] = stop
    return {"type": kind, "timestamp": iso(ts or time.time()), "message": message, **kw}


def tool_use(name, inp, i="toolu_1"):
    return {"type": "tool_use", "id": i, "name": name, "input": inp}


def tool_result(i="toolu_1", error=False, beside=None):
    """What came of a tool call, as Claude Code writes it: beside the message, for an edit, the whole file (toolUseResult)."""
    e = chat_line("user", [dict({"tool_use_id": i, "type": "tool_result", "content": "ok"}, **({"is_error": True} if error else {}))])
    return dict(e, toolUseResult=beside or {"filePath": "/w/a", "originalFile": '"tool_use_id": "other"'})


class PeekTests(Fixture):
    """What a chat is doing and what it said last, from the end of its transcript."""

    def transcript(self, sid, entries, profile=".claude-work"):
        path = self.home / profile / "projects/-w-proj" / f"{sid}.jsonl"
        write(path, "\n".join(e if isinstance(e, str) else json.dumps(e) for e in entries) + "\n")
        return path

    def peek(self, sid="busy"):
        work = self.group(self.collect(with_tokens=False), "work")
        return next(s for s in work["sessions"] if s["sessionId"] == sid)["peek"]

    def test_working_on_a_tool(self):
        self.transcript("busy", [
            chat_line("user", "fix the parser"),
            chat_line("assistant", [{"type": "thinking", "thinking": ""}], "m1"),
            chat_line("assistant", [{"type": "text", "text": "Let me run the tests."}], "m1"),
            chat_line("assistant", [tool_use("Bash", {"command": "pytest -x"})], "m1"),
        ])
        p = self.peek()
        self.assertEqual((p["activity"], p["prompt"], p["reply"]), ("Running pytest -x", "fix the parser", "Let me run the tests."))
        self.assertEqual(p["replyLine"], "Let me run the tests.")

    def test_a_background_chats_line_isnt_your_own_message(self):
        # a message you send while it works is its job's detail at first, the record still
        # "working": the line keeps to what Claude says it's on, not your words
        job = lambda detail: write(self.home / ".claude-work/jobs/job3/state.json",
                                   {"state": "working", "detail": detail, "updatedAt": iso(self.now - 5)})
        self.transcript("bgworking", [
            chat_line("user", "fix the release"),
            chat_line("assistant", [tool_use("Bash", {"command": "gh run list", "description": "List the runs"})], "m1"),
            chat_line("user", [{"type": "tool_result", "tool_use_id": "toolu_1", "content": "..."}]),
            chat_line("user", "gh is  there"),
        ])
        job("gh is there")
        row = lambda: next(s for s in self.group(self.collect(with_tokens=False), "work")["sessions"]
                           if s["sessionId"] == "bgworking")
        self.assertEqual(row()["workingOn"], "")
        job("Checking gh is installed and logged in")
        self.assertEqual(row()["workingOn"], "Checking gh is installed and logged in")

    def test_thinking_about_a_tool_result(self):
        self.transcript("busy", [
            chat_line("user", "fix the parser"),
            chat_line("assistant", [tool_use("Read", {"file_path": "/w/proj/parser.py"})], "m1", "tool_use"),
            chat_line("user", [{"type": "tool_result", "tool_use_id": "toolu_1", "content": "..."}]),
        ])
        p = self.peek()
        self.assertEqual((p["activity"], p["prompt"], p["reply"]), ("Reading parser.py (thinking about the result)", "fix the parser", ""))

    def test_finished_reply_in_several_blocks(self):
        self.transcript("busy", [
            chat_line("user", "fix the parser"),
            chat_line("assistant", [{"type": "text", "text": "Older step."}], "m1", "tool_use"),
            chat_line("assistant", [tool_use("Bash", {"command": "make"})], "m1", "tool_use"),
            chat_line("user", [{"type": "tool_result", "tool_use_id": "toolu_1", "content": "ok"}]),
            chat_line("assistant", [{"type": "thinking", "thinking": ""}], "m2", "end_turn"),
            chat_line("assistant", [{"type": "text", "text": "## Fixed\n\n\n\nThe parser **works** now."}], "m2", "end_turn"),
            chat_line("assistant", [{"type": "text", "text": "Want me to commit?"}], "m2", "end_turn"),
        ])
        p = self.peek()
        self.assertEqual(p["activity"], "")
        self.assertEqual(p["reply"], "Fixed\n\nThe parser works now.\n\nWant me to commit?")
        self.assertEqual(p["replyLine"], "Fixed")

    def test_markdown_read_as_plain_text(self):
        self.assertEqual(td.plain_text("## Plan\n- run `make`\n  * then **ship** it\n```sh\nmake\n```\n3 * 4 = 12"),
                         "Plan\n• run make\n  • then ship it\nmake\n3 * 4 = 12")

    def test_no_old_reply_after_a_new_prompt(self):
        self.transcript("busy", [
            chat_line("user", "first"),
            chat_line("assistant", [{"type": "text", "text": "Done with the first."}], "m1", "end_turn"),
            chat_line("user", [{"type": "text", "text": "now the second"}]),
        ])
        p = self.peek()
        self.assertEqual((p["activity"], p["prompt"], p["reply"]), ("thinking…", "now the second", ""))

    def test_own_notes_are_not_prompts(self):
        self.transcript("busy", [
            chat_line("user", "the real question"),
            chat_line("assistant", [{"type": "text", "text": "The answer."}], "m1", "end_turn"),
            chat_line("user", "<local-command-stdout>Set model</local-command-stdout>"),
            chat_line("user", "Caveat: generated by a command", isMeta=True),
            chat_line("user", [{"type": "text", "text": "[Request interrupted by user]"}]),
        ])
        p = self.peek()
        self.assertEqual((p["prompt"], p["reply"]), ("the real question", "The answer."))

    def test_reads_further_back_past_big_lines(self):
        big = "x" * (td.PEEK_TAIL_BYTES + 1000)
        self.transcript("busy", [
            chat_line("user", "summarize the log"),
            chat_line("assistant", [tool_use("Read", {"file_path": "/w/log.txt"})], "m1", "tool_use"),
            chat_line("user", [{"type": "tool_result", "tool_use_id": "toolu_1", "content": big}]),
            chat_line("assistant", [{"type": "text", "text": "It's mostly x."}], "m2", "end_turn"),
        ])
        p = self.peek()
        self.assertEqual((p["prompt"], p["reply"]), ("summarize the log", "It's mostly x."))

    def test_last_prompt_record_saves_reading_everything(self):
        big = "x" * (td.PEEK_TAIL_MAX + 1000)
        self.transcript("busy", [
            chat_line("user", "summarize the log"),
            chat_line("user", [{"type": "tool_result", "tool_use_id": "toolu_1", "content": big}]),
            chat_line("assistant", [{"type": "text", "text": "It's mostly x."}], "m2", "end_turn"),
            {"type": "last-prompt", "lastPrompt": "summarize the log", "sessionId": "busy"},
        ])
        p = self.peek()
        self.assertEqual((p["prompt"], p["reply"]), ("summarize the log", "It's mostly x."))

    def test_unchanged_transcript_is_not_read_again(self):
        path = self.transcript("busy", [chat_line("user", "hi"),
                                        chat_line("assistant", [{"type": "text", "text": "Hello."}], "m1", "end_turn")])
        calls = []
        real = td.chat_peek
        td.chat_peek = lambda p: calls.append(p) or real(p)
        try:
            self.assertEqual(self.peek()["reply"], "Hello.")
            self.assertEqual(self.peek()["reply"], "Hello.")
            self.assertEqual(len(calls), 1)
            with open(path, "a") as f:
                f.write(json.dumps(chat_line("user", "again")) + "\n")
            self.assertEqual(self.peek()["prompt"], "again")
            self.assertEqual(len(calls), 2)
        finally:
            td.chat_peek = real

    def test_no_transcript_no_peek(self):
        self.assertIsNone(self.peek("waiting"))


class ChangedFilesTests(Fixture):
    """The files a chat changed, from the backups Claude records before it edits them."""

    def setUp(self):
        super().setUp()
        self.proj = "/tmp/proj-busy"  # the busy session's folder (Fixture)
        self.path = self.home / ".claude-work/projects/-w-proj/busy.jsonl"
        self.lines = []

    def add(self, *entries):
        self.lines += [json.dumps(e) for e in entries]
        write(self.path, "\n".join(self.lines) + "\n")

    def snapshot(self, mid, files, update=False):
        return {"type": "file-history-snapshot", "messageId": mid, "isSnapshotUpdate": update,
                "snapshot": {"messageId": mid, "trackedFileBackups": files}}

    def delta(self, snap, rel, name, version=1):
        parent = os.path.dirname(os.path.join(self.proj, rel))
        return {"type": "file-history-delta", "snapshotMessageId": snap, "trackingPath": rel,
                "backup": {"backupFileName": name, "version": version, "realParentDir": parent}}

    def changes(self):
        work = self.group(self.collect(with_tokens=False), "work")
        return next(s for s in work["sessions"] if s["sessionId"] == "busy")["changes"]

    def test_backed_up_created_and_edited_files(self):
        plans = str(self.home / ".claude-work/plans/plan.md")
        self.add(
            self.snapshot("p1", {}),
            chat_line("user", "go", uuid="p1"),
            self.delta("p1", "src/parser.py", "aaa@v1"),
            self.delta("p1", "src/new.py", None),
            chat_line("assistant", [tool_use("Edit", {"file_path": self.proj + "/README.md"}),
                                    tool_use("Write", {"file_path": plans}, "toolu_2")], "m1"),
            tool_result(), tool_result("toolu_2"),
            chat_line("assistant", [tool_use("Read", {"file_path": self.proj + "/only-read.py"})], "m2"),
        )
        sub = self.home / ".claude-work/projects/-w-proj/busy/subagents/agent-a1.jsonl"
        write(sub, "".join(json.dumps(e) + "\n" for e in (
            chat_line("assistant", [tool_use("MultiEdit", {"file_path": self.proj + "/docs/guide.md"}),
                                    tool_use("Edit", {"file_path": self.proj + "/docs/refused.md"}, "toolu_2")], "s1"),
            tool_result(), tool_result("toolu_2", error=True))))
        self.assertEqual(self.changes(), {"count": 4, "files": ["README.md", "docs/guide.md", "src/new.py", "src/parser.py"]})

    def test_an_edit_counts_once_it_was_carried_out(self):
        # (one you, a rule or a hook refused, or that failed, changed nothing: its file isn't Claude's to undo or commit)
        edit = lambda f, i: chat_line("assistant", [tool_use("Edit", {"file_path": f"{self.proj}/{f}"}, i)], "m" + i)
        self.add(chat_line("user", "go"), edit("refused.py", "e1"), tool_result("e1", True, "User rejected tool use"),
                 edit("later.py", "e2"), tool_result("e2", True, "Error: String to replace not found in file."))
        self.assertIsNone(self.changes())
        long = "e3" * 500   # (as a gateway to another model makes them)
        self.add(edit("later.py", long), edit("waits.py", "e4"), tool_result(long))   # (its file changed after a try that failed)
        self.assertEqual(self.changes()["files"], ["later.py"])
        self.add(tool_result("e4", True))   # (what comes of it, in the next piece read)
        self.assertEqual(self.changes()["files"], ["later.py"])
        self.add(edit("next.py", "e5"))
        self.assertEqual(self.changes()["files"], ["later.py"])
        self.add(tool_result("e5"))
        self.assertEqual(self.changes()["files"], ["later.py", "next.py"])
        self.assertEqual(set(td.chat_edits(self.path)["files"]), {self.proj + "/later.py", self.proj + "/next.py"})
        for i in range(td.EDITS_WAITING + 5):   # (calls that nothing came of: the newest are kept)
            self.add(edit(f"{i}.py", f"w{i}"))
        waits = td.chat_edits(self.path)["waits"]
        self.assertEqual((len(waits), list(waits)[-1]), (td.EDITS_WAITING, f"w{td.EDITS_WAITING + 4}"))

    def test_what_an_older_copy_kept_doesnt_count_its_refused_edits(self):
        # (it noted a file as soon as its edit was asked for, and may still run beside this one)
        self.add(chat_line("user", "go"), chat_line("assistant", [tool_use("Edit", {"file_path": self.proj + "/a.py"})], "m1"))
        st = self.path.stat()
        old = {k: v for k, v in td.new_edits().items() if k != "waits"}
        write(self.cache / "chats.json", {"version": td.CHAT_CACHE_VERSION, "peeks": {}, "edits": {td.file_key(st): {
            "size": st.st_size, "rec": dict(old, statsAt=st.st_size, files={self.proj + "/a.py": [False, 0]})}}})
        self.add(tool_result(error=True))
        self.assertIsNone(self.changes())

    def test_appended_records_are_read_once(self):
        self.add(self.snapshot("p1", {}), self.delta("p1", "a.py", "a@v1"))
        self.assertEqual(self.changes()["count"], 1)
        rec = td.ChatCache(self.cache / "chats.json").edits(self.path)
        self.assertEqual(set(rec["files"]), {self.proj + "/a.py"})
        self.add(self.delta("p1", "b.py", "b@v1"))
        self.assertEqual(self.changes()["files"], ["a.py", "b.py"])
        saved = json.loads((self.cache / "chats.json").read_text())["edits"]
        self.assertEqual([e["size"] for e in saved.values()], [self.path.stat().st_size])

    def test_first_backup_and_last_turn(self):
        a, b = self.proj + "/a.py", self.proj + "/b.py"
        self.add(
            self.snapshot("p1", {}),
            self.delta("p1", "a.py", "a@v1"),
            self.snapshot("p2", {"a.py": {"backupFileName": "a@v2", "version": 2, "realParentDir": self.proj}}),
            self.delta("p2", "b.py", None),
        )
        rec = td.chat_edits(self.path)
        self.assertEqual(rec["files"], {a: ["a@v1", 1], b: [None, 1]})
        self.assertEqual((rec["snap"], rec["snapFiles"], rec["turn"]), ("p2", {a: "a@v2"}, {b: None}))
        self.assertIn("busy", rec["sessions"])

    def test_older_snapshot_updates(self):
        a = self.proj + "/a.py"
        self.add(self.snapshot("p1", {}),
                 self.snapshot("p1", {"a.py": {"backupFileName": "a@v1", "version": 1, "realParentDir": self.proj}}, update=True))
        rec = td.chat_edits(self.path)
        self.assertEqual((rec["files"], rec["turn"]), ({a: ["a@v1", 1]}, {a: "a@v1"}))

    def test_no_edits_no_changes(self):
        self.add(chat_line("user", "hi"))
        self.assertIsNone(self.changes())


class ForecastTests(unittest.TestCase):
    """Where a plan window is heading at your pace."""

    H = 3600_000

    def window(self, pct, resets_in_h, key="five_hour"):
        self.now = 10_000 * self.H
        return {"key": key, "pct": pct, "resetsAt": self.now + int(resets_in_h * self.H), "reset": False}

    def test_window_pace_without_history(self):
        w = self.window(40, 3)  # 2 h into the window, 20 %/h
        f = td.usage_forecast(w, [], self.now)
        self.assertEqual((f["basis"], f["rate"], f["evenPct"]), ("window", 20.0, 40.0))
        self.assertEqual(f["atReset"], 100.0)
        self.assertIsNone(f["fullAt"])  # exactly at the reset: not before it

    def test_last_hours_pace_runs_out_first(self):
        w = self.window(60, 2)
        points = [[self.now - 2 * self.H, 20], [self.now - self.H - 1, 30], [self.now - 600_000, 55]]
        f = td.usage_forecast(w, points, self.now)
        self.assertEqual((f["basis"], f["rate"]), ("hour", 30.0))
        self.assertAlmostEqual(f["fullAt"], self.now + int(40 / 30 * self.H), delta=10)
        self.assertEqual(f["atReset"], 120.0)

    def test_hour_pace_over_the_real_gap(self):
        # the newest point from an hour ago or more is 2.5 h old: 30 % since then is 12 %/h
        w = self.window(40, 2)
        f = td.usage_forecast(w, [[self.now - int(2.5 * self.H), 10]], self.now)
        self.assertEqual((f["basis"], f["rate"]), ("hour", 12.0))

    def test_quiet_hour_means_no_more_use(self):
        w = self.window(50, 2)
        f = td.usage_forecast(w, [[self.now - 2 * self.H, 50]], self.now)
        self.assertEqual((f["rate"], f["atReset"], f["fullAt"]), (0.0, 50.0, None))

    def test_too_early_or_reset(self):
        self.assertIsNone(td.usage_forecast(self.window(5, 4.9), [], self.now))
        self.assertIsNone(td.usage_forecast(dict(self.window(5, 2), reset=True), [], self.now))
        self.assertIsNone(td.usage_forecast(self.window(5, 2, key="spend_limit"), [], self.now))

    def test_weekly_window_even_pace(self):
        w = self.window(30, 84, key="seven_day")  # half the week gone
        f = td.usage_forecast(w, [[self.now - 10 * self.H, 1]], self.now)  # weekly: the window's pace
        self.assertEqual((f["basis"], f["evenPct"], f["atReset"]), ("window", 50.0, 60.0))

    def test_full_already(self):
        f = td.usage_forecast(self.window(100, 1), [], self.now)
        self.assertEqual((f["atReset"], f["fullAt"]), (100, None))


class UsageHistoryTests(Fixture):
    def snapshot(self, pct, age, resets_in=3600):
        path = self.cache / "statusline/.claude-work/busy.json"
        write(path, {"rate_limits": {"five_hour": {"used_percentage": pct, "resets_at": self.now + resets_in}}})
        os.utime(path, (self.now - age, self.now - age))

    def history(self):
        data = json.loads((self.cache / "usage.json").read_text())
        (points,) = [w["points"] for g in data["groups"].values() for w in g.values()]
        return [p[1] for p in points]

    def test_points_noted_when_usage_changes(self):
        self.snapshot(10, 600)
        self.collect(with_tokens=False)
        self.collect(with_tokens=False)  # same snapshot: nothing new
        self.snapshot(12, 0)
        r = self.collect(with_tokens=False)
        self.assertEqual(self.history(), [10, 12])
        (five,) = self.group(r, "work")["limits"]["windows"]
        self.assertEqual(five["forecast"]["basis"], "window")  # no hour on record yet
        self.snapshot(0, 0, resets_in=5 * 3600)  # a new window
        self.collect(with_tokens=False)
        self.assertEqual(self.history(), [0])

    def test_hour_pace_from_the_history(self):
        gid = self.group(self.collect(with_tokens=False), "work")["id"]
        now_ms = int(self.now * 1000)
        resets = now_ms + 3600_000
        write(self.cache / "usage.json", {"version": 1, "groups": {gid: {"five_hour": {
            "resetsAt": resets, "points": [[now_ms - 7200_000, 10], [now_ms - 3700_000, 20]]}}}})
        self.snapshot(50, 0)
        (five,) = self.group(self.collect(with_tokens=False), "work")["limits"]["windows"]
        self.assertEqual((five["forecast"]["basis"], five["forecast"]["rate"]), ("hour", round(30 / (3700 / 3600), 2)))

    def test_a_clock_set_back(self):
        gid = self.group(self.collect(with_tokens=False), "work")["id"]
        now_ms = int(self.now * 1000)
        write(self.cache / "usage.json", {"version": 1, "groups": {gid: {"five_hour": {
            "resetsAt": now_ms + 3600_000, "points": [[now_ms + 7200_000, 10]]}}}})  # noted while the clock ran ahead
        self.snapshot(20, 0)
        self.collect(with_tokens=False)
        self.assertEqual(self.history(), [20])

    def test_a_history_of_another_shape(self):
        # (another program may write in ~/.cache: the account's limits didn't show till the window ended)
        gid = self.group(self.collect(with_tokens=False), "work")["id"]
        now_ms = int(self.now * 1000)
        self.snapshot(20, 0)
        for points, kept in ((5, [20]), ([1, None, "x", [], [None, 3], [now_ms - 7200_000, 10]], [10, 20])):
            write(self.cache / "usage.json", {"version": 1, "groups": {gid: {"five_hour": {
                "resetsAt": now_ms + 3600_000, "points": points}, "seven_day": 5}, "other": 5}})
            result = self.collect(with_tokens=False)
            self.assertEqual(result["errors"], [])
            self.assertEqual(self.group(result, "work")["limits"]["windows"][0]["pct"], 20)
            self.assertEqual(self.history(), kept)

    def past(self):
        data = json.loads((self.cache / td.USAGE_PAST_FILE).read_text())
        return [(w["key"], w["plan"], [p[1] for p in w["points"]]) for w in data["windows"]]

    def test_an_ended_window_is_kept_thinned_with_its_plan(self):
        gid = self.group(self.collect(with_tokens=False), "work")["id"]
        now_ms = int(self.now * 1000)
        values = [0, 2, 4, 5, 9, 10, 10, 12]  # (5% steps: 0, 5, 10, and the last value, 12)
        write(self.cache / "usage.json", {"version": 1, "groups": {gid: {"five_hour": {
            "resetsAt": now_ms - 600_000, "points": [[now_ms - 4 * 3600_000 + i * 60_000, v] for i, v in enumerate(values)]}}}})
        self.snapshot(1, 0, resets_in=5 * 3600)  # the next window began
        self.collect(with_tokens=False)
        self.assertEqual(self.past(), [("five_hour", "Team", [0, 5, 10, 12])])
        self.assertEqual(self.history(), [1])
        self.collect(with_tokens=False)
        self.assertEqual(len(self.past()), 1)  # (noted once)

    def test_a_window_gone_a_day_is_kept_and_old_ones_go(self):
        gid = self.group(self.collect(with_tokens=False), "work")["id"]
        now_ms = int(self.now * 1000)
        day = 86400_000
        write(self.cache / td.USAGE_PAST_FILE, {"version": 1, "windows": [
            {"group": gid, "key": "seven_day", "plan": "Team", "resetsAt": now_ms - 91 * day, "points": [[1, 50]]},
            {"group": gid, "key": "seven_day", "plan": "Team", "resetsAt": now_ms - 89 * day, "points": [[1, 60]]}]})
        write(self.cache / "usage.json", {"version": 1, "groups": {gid: {"seven_day": {
            "resetsAt": now_ms - 2 * day, "points": [[now_ms - 3 * day, 70], [now_ms - 3 * day + 1, 71]]}}}})
        self.snapshot(5, 0)  # (no weekly window in it)
        self.collect(with_tokens=False)
        self.assertEqual(self.past(), [("seven_day", "Team", [60]), ("seven_day", "Team", [70, 71])])
        self.assertEqual(self.history(), [5])

    def test_none_kept_with_the_history_off(self):
        gid = self.group(self.collect(with_tokens=False), "work")["id"]
        now_ms = int(self.now * 1000)
        write(td.history_file(self.cache), {"keep": False})
        write(self.cache / td.USAGE_PAST_FILE, {"version": 1, "windows": []})
        write(self.cache / "usage.json", {"version": 1, "groups": {gid: {"five_hour": {
            "resetsAt": now_ms - 600_000, "points": [[now_ms - 3600_000, 40]]}}}})
        self.snapshot(1, 0, resets_in=5 * 3600)
        self.collect(with_tokens=False)
        self.assertFalse((self.cache / td.USAGE_PAST_FILE).exists())
        self.assertEqual(self.history(), [1])

    def test_the_history_setting_is_kept_in_the_state_folder(self):
        # an older version's history.json in the cache moves there once; one put in the cache later counts for nothing
        write(self.cache / td.HISTORY_SETTING_FILE, {"keep": False, "since": 5})
        self.assertEqual(td.history_setting(self.cache), (False, 5))
        self.assertFalse((self.cache / td.HISTORY_SETTING_FILE).exists())
        self.assertEqual(td.history_file(self.cache).parent, td.state_dir(self.cache))
        td.write_json_atomic(td.history_file(self.cache), {"keep": True})
        write(self.cache / td.HISTORY_SETTING_FILE, {"keep": False})
        self.assertTrue(td.history_kept(self.cache))

    def test_the_plan_with_its_tier(self):
        for plan, account, detail in (
                ("Max", {"organizationRateLimitTier": "default_claude_max_20x"}, "Max 20×"),
                ("Max", {"userRateLimitTier": "default_claude_max_5x"}, "Max 5×"),
                ("Max", {}, "Max"),
                ("Team", {"seatTier": "team_standard"}, "Team · standard seat"),
                ("Team", {"seatTier": "team_premium"}, "Team · premium seat"),
                ("Pro", {"organizationRateLimitTier": "default_claude_ai"}, "Pro"),
                (None, {"seatTier": "team_premium"}, None)):
            self.assertEqual(td.plan_detail(plan, account), detail)

    def test_a_long_window_drops_repeats_before_its_start(self):
        # a weekly window: its value noted again every 10 minutes while unchanged
        runs = [[i, i // 10] for i in range(400)]  # 40 runs of 10 points
        kept = td.trimmed_points(runs)
        self.assertEqual(len(kept), 80)  # (each run's first and last point)
        self.assertEqual(kept[:3], [[0, 0], [9, 0], [10, 1]])
        self.assertEqual(kept[-1], [399, 39])
        rising = [[i, i] for i in range(400)]  # (nothing to drop but the oldest)
        self.assertEqual(td.trimmed_points(rising), rising[-300:])
        self.assertEqual(td.trimmed_points(rising[:5]), rising[:5])


class TaskProgressTests(Fixture):
    """A chat's task list, as Claude keeps it in <cfg>/tasks/<session id>/."""

    def task(self, sid, n, subject, status, active=""):
        write(self.home / ".claude-work/tasks" / sid / f"{n}.json",
              {"id": str(n), "subject": subject, "activeForm": active, "status": status, "blocks": [], "blockedBy": []})

    def tasks(self, sid="busy"):
        work = self.group(self.collect(with_tokens=False), "work")
        return next(s for s in work["sessions"] if s["sessionId"] == sid)["tasks"]

    def test_progress_and_current_task(self):
        for n, subject, status in ((1, "Write the parser", "completed"), (2, "Test it", "in_progress"),
                                   (10, "Ship it", "pending"), (3, "Gone", "deleted")):
            self.task("busy", n, subject, status, active="Testing the parser" if n == 2 else "")
        (self.home / ".claude-work/tasks/busy/.lock").write_text("")
        t = self.tasks()
        self.assertEqual((t["done"], t["total"], t["current"]), (1, 3, "Testing the parser"))
        # what it's on comes first, then what's open, then what's done
        self.assertEqual([i["subject"] for i in t["items"]], ["Test it", "Ship it", "Write the parser"])

    def test_a_long_list_leaves_out_only_what_was_done_first(self):
        for n in range(1, 24):
            self.task("busy", n, f"Step {n}", {6: "in_progress", 22: "in_progress", 23: "pending"}.get(n, "completed"))
        t = self.tasks()
        self.assertEqual((t["done"], t["total"], len(t["items"])), (20, 23, 20))
        self.assertEqual([i["subject"] for i in t["items"]],
                         ["Step 6", "Step 22", "Step 23"] + [f"Step {n}" for n in range(4, 22) if n != 6])
        # more open ones than it lists: the first of them
        for n in range(1, 24):
            self.task("busy", n, f"Step {n}", "completed" if n == 1 else "pending")
        self.assertEqual([i["subject"] for i in self.tasks()["items"]], [f"Step {n}" for n in range(2, 22)])

    def test_no_tasks(self):
        (self.home / ".claude-work/tasks/busy").mkdir(parents=True)
        self.assertIsNone(self.tasks())

    def test_only_the_folder_written_last(self):
        # (a chat moved from personal to work: personal's folder keeps the list it had there)
        old = self.home / ".claude-personal/tasks/busy"
        write(old / "5.json", {"id": "5", "subject": "From before the move", "status": "pending"})
        os.utime(old, (1000, 1000))
        self.task("busy", 1, "After the move", "in_progress")
        self.assertEqual([i["subject"] for i in self.tasks()["items"]], ["After the move"])
        # every task done: Claude empties the folder, and the old account's list isn't the chat's
        (self.home / ".claude-work/tasks/busy/1.json").unlink()
        self.assertIsNone(self.tasks())


def usage_line(msg_id, ts, output, cwd, model="claude-opus-5-5", tool=None):
    """One block of a reply, with its usage (repeated on every block of the reply)."""
    content = [{"type": "tool_use", "id": "t-" + msg_id, "name": tool, "input": {}}] if tool else [{"type": "text", "text": "ok"}]
    return {"type": "assistant", "timestamp": iso(ts), "cwd": cwd, "message": {
        "id": msg_id, "model": model, "content": content,
        "usage": {"input_tokens": 1, "output_tokens": output, "cache_read_input_tokens": 100, "cache_creation_input_tokens": 9}}}


class StatsTests(Fixture):
    """An account's last days: tokens per day, chats, your prompts, busiest folders."""

    DAY = 86400

    def setUp(self):
        super().setUp()
        self.now = datetime(2026, 10, 18, 15, 0).timestamp()
        w = self.home / ".claude-work/projects/-w"
        write(w / "chat-a.jsonl", "\n".join(json.dumps(l) for l in [
            usage_line("a1", self.now - 2 * self.DAY, 10, "/w/app"),
            usage_line("a2", self.now - 600, 20, "/w/app/tests"),  # cd'd into a subfolder: still /w/app
            usage_line("a2", self.now - 600, 25, "/w/app/tests"),  # same reply, final count
        ]) + "\n")
        write(w / "chat-b.jsonl", json.dumps(usage_line("b1", self.now - 300, 5, "/w/site", model="claude-haiku-5-5")) + "\n")
        write(w / "chat-a/subagents/agent-x.jsonl", json.dumps(usage_line("x1", self.now - 500, 3, "/w/app")) + "\n")
        write(w / "old.jsonl", json.dumps(usage_line("o1", self.now - 20 * self.DAY, 7, "/w/old")) + "\n")
        os.utime(w / "old.jsonl", (self.now - 20 * self.DAY, self.now - 20 * self.DAY))
        prompts = [{"display": "go", "timestamp": int((self.now - t) * 1000), "project": f, "sessionId": "chat-a"}
                   for t, f in ((700, "/w/app"), (650, "/w/app"), (2 * self.DAY, "/w/app"), (400, "/w/site"))]
        write(self.home / ".claude-work/history.jsonl", "".join(json.dumps(p) + "\n" for p in prompts))

    def stats(self, **kw):
        return self.group(self.collect(**kw), "work")["stats"]

    def test_days_folders_models(self):
        st = self.stats()
        days = st["days"]
        self.assertEqual(len(days), td.STATS_SHOWN_DAYS)
        self.assertEqual(days[-1]["day"], "2026-10-18")
        today, two_ago = days[-1], days[-3]
        self.assertEqual((today["output"], today["messages"], today["chats"], today["prompts"]), (25 + 3 + 5, 3, 2, 3))
        self.assertEqual(today["total"], 3 * 110 + 25 + 3 + 5)
        self.assertEqual((two_ago["output"], two_ago["chats"], two_ago["prompts"]), (10, 1, 1))
        self.assertEqual([(p["name"], p["output"], p["prompts"]) for p in st["projects"]],
                         [("app", 38, 3), ("site", 5, 1)])  # old is beyond the days shown
        self.assertEqual([m["model"] for m in st["models"]], ["Opus 5.5", "Haiku 5.5"])
        self.assertEqual((st["sum"]["chats"], st["sum"]["prompts"], st["sum"]["activeDays"]), (2, 4, 2))

    def test_history_outlives_the_messages(self):
        self.stats()
        work = next(p for p in td.discover_profiles(self.home) if p.label == "work")
        cache = json.loads(td.token_cache_path(self.cache, work).read_text())
        self.assertIn((date.fromtimestamp(self.now) - timedelta(days=20)).isoformat(), cache["history"])  # read back 30 days once
        self.assertNotIn("o1", cache["messages"])  # messages: only TOKEN_DAYS
        later = self.now + 9 * self.DAY  # a2 and b1 are no longer in the messages kept
        st = self.stats(now=later)
        self.assertEqual(st["days"][-10]["output"], 33)  # nine days ago: from the history
        self.assertEqual(st["days"][-1]["output"], 0)

    def test_no_history_without_tokens(self):
        self.assertIsNone(self.group(self.collect(with_tokens=False), "work")["stats"])


class ChatRecapTests(Fixture):
    """A chat's numbers: prompts, tool calls, tokens, how long Claude worked."""

    def test_recap(self):
        t = time.time() - 3600
        main = self.home / ".claude-work/projects/-w/busy.jsonl"
        lines = [
            chat_line("user", "first", ts=t),
            usage_line("m1", t + 10, 5, "/w", tool="Bash"),
            usage_line("m1", t + 11, 8, "/w", tool="Read"),  # the same reply's next block
            chat_line("user", [{"type": "tool_result", "tool_use_id": "t", "content": "x"}], ts=t + 30),
            usage_line("m2", t + 60, 4, "/w"),
            chat_line("user", "second", ts=t + 600),
            usage_line("m3", t + 620, 2, "/w", tool="Bash"),
        ]
        write(main, "\n".join(json.dumps(l) for l in lines) + "\n")
        write(main.parent / "busy/subagents/agent-a.jsonl",
              json.dumps(chat_line("user", "find it", ts=t + 14)) + "\n" + json.dumps(usage_line("s1", t + 15, 6, "/w", tool="Grep")) + "\n")
        work = self.group(self.collect(with_tokens=False), "work")
        st = next(s for s in work["sessions"] if s["sessionId"] == "busy")["stats"]
        self.assertEqual((st["prompts"], st["toolCalls"]), (2, 4))
        self.assertEqual(st["tools"], [["Bash", 2], ["Grep", 1], ["Read", 1]])
        self.assertEqual(st["tokens"]["output"], 8 + 4 + 2 + 6)
        self.assertEqual(st["tokens"]["total"], 4 * 110 + 20)
        self.assertEqual(st["workedMs"], 60_000 + 20_000)
        self.assertEqual((st["startedAt"], st["lastAt"]), (int(t * 1000), int((t + 620) * 1000)))

    def test_no_recap_without_a_transcript(self):
        work = self.group(self.collect(with_tokens=False), "work")
        self.assertIsNone(next(s for s in work["sessions"] if s["sessionId"] == "busy")["stats"])


class OlderCopiesTests(Fixture):
    """An older copy of this script (a VS Code extension not updated yet) reads
    and writes the same caches: neither may make the other read everything again."""

    def test_token_cache_from_before_the_stats(self):
        path = self.home / ".claude-work/projects/-w/c.jsonl"
        write(path, json.dumps(usage_line("a1", self.now - 60, 5, "/w/app")) + "\n")
        work = next(p for p in td.discover_profiles(self.home) if p.label == "work")
        cache_file = td.token_cache_path(self.cache, work)
        old = {"version": td.CACHE_VERSION, "scannedAt": 0, "messages": {"a1": [td.local_day(iso(self.now - 60)), "m", 1, 5, 100, 9, 0]},
               "files": {str(path): {"offset": path.stat().st_size, "ino": path.stat().st_ino}}}
        write(cache_file, old)  # as 1.8 left it: the file read to its end
        st = self.group(self.collect(), "work")["stats"]
        self.assertEqual(st["projects"][0]["name"], "app")  # read again for the stats
        cache = json.loads(cache_file.read_text())
        self.assertEqual(cache["version"], td.CACHE_VERSION)
        cache.pop("scannedAt")
        cache["scannedAt"] = 0  # an older copy rescans: it keeps the keys it doesn't know
        write(cache_file, cache)
        self.collect()
        self.assertIn("history", json.loads(cache_file.read_text()))

    def test_message_records_of_an_older_copy(self):
        msgs = {"x": ["2026-10-18", "claude-opus-5-5", 1, 2, 3, 4, 0]}  # 7 fields: no folder or chat
        self.assertEqual(td.day_history(msgs)["2026-10-18"]["projects"], {})
        self.assertEqual(td.day_totals(msgs)["2026-10-18"]["claude-opus-5-5"][:2], [1, 2])

    def test_chat_records_without_stats_are_read_again(self):
        path = self.home / ".claude-work/projects/-w/busy.jsonl"
        write(path, json.dumps(chat_line("user", "go")) + "\n")
        old = {"version": td.CHAT_CACHE_VERSION, "peeks": {}, "edits": {
            td.EDIT_RECORDS + td.file_key(path.stat()): {
                "size": path.stat().st_size, "rec": {"files": {}, "snap": None, "snapFiles": {}, "turn": {}, "sessions": []}}}}
        write(self.cache / "chats.json", old)
        work = self.group(self.collect(with_tokens=False), "work")
        self.assertEqual(next(s for s in work["sessions"] if s["sessionId"] == "busy")["stats"]["prompts"], 1)


class KilledChatTests(Fixture):
    def test_one_cut_off_in_a_turn_is_at_work_while_claude_starts_it_again(self):
        w = self.home / ".claude-work"
        for sid, stop, ago in (("resting1", "end_turn", 5), ("cutoff01", "tool_use", 5), ("cutoff02", "tool_use", 300)):
            line = json.loads(assistant("m1", self.now - 30, 1))
            line["message"]["stop_reason"] = stop
            write(w / f"projects/-w-proj/{sid}.jsonl", json.dumps(line) + "\n")
            write(w / f"jobs/{sid}/state.json", {"state": "crashed", "tempo": "idle", "sessionId": sid,
                                                 "detail": "SIGKILL (137); respawning",
                                                 "createdAt": iso(self.now - 600), "updatedAt": iso(self.now - ago)})
        r = self.collect(with_tokens=False)
        rows = {s["sessionId"]: (s["state"], s["reason"], s["detail"]) for s in self.group(r, "work")["sessions"]}
        self.assertEqual([rows[sid] for sid in ("resting1", "cutoff01", "cutoff02")], [
            ("done", "", ""), ("working", "", ""), ("done", "failed", "its process ended in the middle of a turn")])
        self.assertEqual(r["errors"], [])


class NewClaudeValuesTests(Fixture):
    """The widget reads files Claude Code doesn't document. A status it
    doesn't know counted as idle and a new kind of session wasn't listed, with
    nothing to say so; now the popup does."""

    def test_new_values_are_named_with_the_version(self):
        w = self.home / ".claude-work"
        write(w / "sessions/40.json", session("new-status", status="compacting", version="2.1.400"))
        write(w / "sessions/41.json", session("new-kind", kind="headless", version="2.1.399"))
        write(w / "jobs/newjob/state.json", {"state": "paused", "tempo": "dozing", "cliVersion": "2.1.401",
                                             "updatedAt": iso(self.now - 60)})
        errors = self.collect(with_tokens=False)["errors"]
        self.assertEqual(len(errors), 1, errors)
        for part in ("Claude Code 2.1.401", 'chat status "compacting"', 'chat kind "headless"',
                     'job state "paused"', 'job tempo "dozing"', "may show the wrong state"):
            self.assertIn(part, errors[0])

    def test_what_claude_writes_today_says_nothing(self):
        # (the fixture holds every status, kind and job state the widget knows)
        w = self.home / ".claude-work"
        for i, (state, tempo) in enumerate([("starting", "active"), ("working", "active"), ("running", "idle"),
                                            ("failed", "idle"), ("crashed", "idle"), ("resuming", "active"),
                                            ("stopped", "idle"), ("blocked", "blocked")]):
            write(w / f"jobs/today{i}/state.json", {"state": state, "tempo": tempo, "updatedAt": iso(self.now - 60)})
        write(w / "sessions/42.json", session("bg-shell", kind="bg", status="shell"))
        write(w / "sessions/43.json", session("worker", kind="daemon-worker"))
        self.assertEqual(self.collect(with_tokens=False)["errors"], [])

    def test_a_value_that_is_no_text_is_named_too(self):
        write(self.home / ".claude-work/sessions/44.json", session("odd", status=3))
        self.assertIn('chat status "3"', self.collect(with_tokens=False)["errors"][0])


class UsageFetchFixture(Fixture):
    """A logged-in work account whose plan usage is an hour old, and the
    fetches started (spawned)."""

    CLAUDE = "/opt/claude/bin/claude"

    def setUp(self):
        super().setUp()
        self.spawned = []
        for p in (mock.patch.object(td, "find_claude", lambda home, ask_shell=False, bundled=True: self.CLAUDE),
                  mock.patch.object(td, "spawn_detached", lambda argv, cwd, env: self.spawned.append((argv, cwd, env)))):
            p.start()
            self.addCleanup(p.stop)
        self.work = self.home / ".claude-work"
        write(self.work / ".credentials.json", "{}")  # logged in (it's never opened)
        self.usage_cache(fetched_ago=3600)

    def usage_cache(self, fetched_ago):
        path = self.work / ".claude.json"
        data = json.loads(path.read_text())
        data["cachedUsageUtilization"] = {
            "fetchedAtMs": int((self.now - fetched_ago) * 1000), "accountUuid": "acct-team",
            "utilization": {"five_hour": {"utilization": 12, "resets_at": iso(self.now + 3600)}}}
        write(path, data)

    def only_session(self, **kw):
        """The work profile's one chat."""
        shutil.rmtree(self.work / "sessions", ignore_errors=True)
        write(self.work / "sessions/1.json", session("mine", **{"entrypoint": "claude-vscode", **kw}))

    def check(self, now=None, minutes=5, **kw):
        """The profiles a status check had fetch their plan usage (CLAUDE_CONFIG_DIR)."""
        self.spawned.clear()
        self.result = self.collect(with_tokens=False, usage_refresh=minutes, now=self.now if now is None else now, **kw)
        return [env.get("CLAUDE_CONFIG_DIR") for _, _, env in self.spawned]


class UsageRefreshTests(UsageFetchFixture):
    """An account used only in VS Code's panel (no status line there): while
    one of its chats works and its plan usage is old, Claude Code fetches it."""

    def test_old_usage_fetched_while_a_chat_works(self):
        folder = self.cache / "usage-check"
        with mock.patch.dict(os.environ, {"CLAUDECODE": "1", "CLAUDE_CODE_ENTRYPOINT": "cli",
                                          "CLAUDE_CONFIG_DIR": "/somewhere/else"}):
            self.assertEqual(self.check(), [str(self.work)])
        (argv, cwd, env), = self.spawned
        timeout = shutil.which("timeout")
        self.assertEqual(argv, [
            "/bin/sh", "-c", td.USAGE_CHECK_SCRIPT, "sh", str(self.work / "projects" / td.mangle(str(folder))),
            *([timeout, "-k", "10", "60"] if timeout else []),
            self.CLAUDE, "-p", "/usage", "--no-session-persistence", "--setting-sources", "user", "--strict-mcp-config",
            "--settings", '{"disableAllHooks":true}', "--output-format", "json"])
        self.assertEqual(cwd, str(folder))
        self.assertEqual(oct(folder.stat().st_mode & 0o777), "0o700")
        self.assertNotIn("CLAUDECODE", env)  # (else it would count as part of the session the widget runs in)
        self.assertNotIn("CLAUDE_CODE_ENTRYPOINT", env)
        self.assertEqual(json.loads((self.cache / "usage-check.json").read_text()),
                         {"started": {str(self.work): int(self.now * 1000)}})
        # what it fetched counts at the next check, as Claude Code's own usage
        self.usage_cache(fetched_ago=0)
        os.unlink(self.cache / "usage-check.json")
        self.assertEqual(self.check(now=self.now + 60), [])
        self.assertEqual(self.group(self.result, "work")["limits"]["updatedAt"], int(self.now * 1000))

    def test_a_plain_claude_folder_runs_without_claude_config_dir(self):
        write(self.home / ".claude/.credentials.json", "{}")  # VS Code's chat in ~/.claude works (the fixture's)
        with mock.patch.dict(os.environ, {"CLAUDE_CONFIG_DIR": "/somewhere/else"}):
            self.assertEqual(self.check(), [None, str(self.work)])
        argv = self.spawned[0][0]
        self.assertEqual(argv[4], str(self.home / ".claude/projects" / td.mangle(str(self.cache / "usage-check"))))

    def test_at_most_once_in_five_minutes_whichever_copy_checks(self):
        self.assertEqual(len(self.check()), 1)
        self.assertEqual(self.check(now=self.now + 2), [])
        self.assertEqual(self.check(now=self.now + 299), [])
        self.assertEqual(len(self.check(now=self.now + 301)), 1)
        # another copy deciding right now: this one leaves it
        import fcntl
        with open(td.state_dir(self.cache) / "usage-check.lock", "a") as lock:
            fcntl.flock(lock, fcntl.LOCK_EX)
            self.assertEqual(self.check(now=self.now + 700), [])
        self.assertEqual(len(self.check(now=self.now + 700)), 1)
        # the clock set back: not waited for until then
        self.assertEqual(len(self.check(now=self.now - 600)), 1)

    def test_not_while_the_usage_is_fresh(self):
        self.usage_cache(fetched_ago=120)
        self.assertEqual(self.check(), [])
        self.assertEqual(len(self.check(now=self.now + 200)), 1)  # 5 min old now
        # a terminal chat's status line keeps it fresh: an old cache doesn't matter
        self.usage_cache(fetched_ago=86400)
        path = self.cache / "statusline/.claude-work/term.json"
        write(path, {"rate_limits": {"five_hour": {"used_percentage": 30, "resets_at": self.now + 3600}}})
        os.utime(path, (self.now + 590, self.now + 590))
        self.assertEqual(self.check(now=self.now + 600), [])

    def test_not_while_nothing_works(self):
        long_ago = int((self.now - 601) * 1000)  # (the interval and 5 minutes)
        self.only_session(status="idle", statusUpdatedAt=long_ago)
        self.assertEqual(self.check(), [])
        self.only_session(status="waiting", waitingFor="permission prompt", statusUpdatedAt=long_ago)
        self.assertEqual(self.check(), [])
        self.only_session(status="shell", statusUpdatedAt=long_ago)  # a dev server runs on
        self.assertEqual(self.check(), [])
        shutil.rmtree(self.work / "sessions")
        self.assertEqual(self.check(), [])
        self.assertFalse((self.cache / "usage-check.json").exists())
        # a turn that ended 8 minutes ago used the plan after the numbers (once
        # more after the turn, whenever the last fetch was)
        self.only_session(status="idle", statusUpdatedAt=int((self.now - 480) * 1000))
        self.assertEqual(self.check(), [str(self.work)])

    def test_not_for_an_account_that_isnt_logged_in(self):
        os.unlink(self.work / ".credentials.json")
        self.assertEqual(self.check(), [])
        write(self.work / ".credentials.json", "{}")
        data = json.loads((self.work / ".claude.json").read_text())
        del data["oauthAccount"]  # (claude auth logout)
        write(self.work / ".claude.json", data)
        self.assertEqual(self.check(), [])
        self.assertTrue(self.group(self.result, "work")["loggedOut"])

    def test_not_without_claude(self):
        with mock.patch.object(td, "find_claude", lambda home, ask_shell=False, bundled=True: "claude"):
            self.assertEqual(self.check(), [])
        self.assertFalse((self.cache / "usage-check.json").exists())

    def test_the_interval_is_a_setting(self):
        self.usage_cache(fetched_ago=600)
        self.assertEqual(self.check(minutes=15), [])
        self.assertEqual(self.check(minutes=0), [])  # never
        self.assertEqual(len(self.check(minutes=9)), 1)
        self.assertEqual(self.check(now=self.now + 9 * 60 - 1, minutes=9), [])  # (at most that often)
        self.assertEqual(len(self.check(now=self.now + 9 * 60, minutes=9)), 1)

    def test_only_for_the_status_check(self):
        self.collect(with_tokens=False)
        self.assertEqual(self.spawned, [])
        self.usage_cache(fetched_ago=50 * 60)
        xdg = Path(self.tmp.name) / "xdg"

        def run(*args):
            self.spawned.clear()
            env = {"HOME": str(self.home), "XDG_CACHE_HOME": str(xdg)}
            with mock.patch.dict(os.environ, env), contextlib.redirect_stdout(io.StringIO()) as out:
                td.main(["--no-tokens", *args])
            self.assertTrue(json.loads(out.getvalue())["ok"])
            return [e.get("CLAUDE_CONFIG_DIR") for _, _, e in self.spawned]
        self.assertEqual(run("--usage-refresh", "0"), [])
        self.assertEqual(run("--usage-refresh", "120"), [])  # (60 at most)
        self.assertEqual(run(), [str(self.work)])  # (5 minutes unless set)
        self.assertEqual(self.spawned[0][1], str(xdg / "talpy-den/usage-check"))
        (xdg / "talpy-den/usage-check.json").unlink()
        self.assertEqual(run("--usage-refresh", "49"), [str(self.work)])
        with self.assertRaises(SystemExit):
            run("--usage-refresh", "soon")

    def test_its_own_session_isnt_a_chat(self):
        # Claude registers it for the second it runs: busy, "interactive", in its folder
        self.only_session(status="busy", cwd=str(self.cache / "usage-check"), entrypoint="sdk-cli")
        write(self.work / "sessions/2.json", session("other-copy", status="busy",
                                                     cwd="/home/x/.cache/talpy-den/usage-check/"))
        self.assertEqual(self.check(), [])  # (nor does it count as a chat at work)
        listed = [s["sessionId"] for g in self.result["groups"] for s in g["sessions"]]
        self.assertEqual([i for i in listed if i in ("mine", "other-copy")], [])
        self.assertNotIn("usage-check", json.dumps(self.result))  # (not in Recent chats, Projects, … either)
        self.assertTrue(td.is_usage_check("/a/talpy-den/usage-check"))
        self.assertFalse(td.is_usage_check("/a/usage-check"))
        self.assertFalse(td.is_usage_check(None))


class FetchUsageTests(UsageFetchFixture):
    """Refresh (talpy_den.py --fetch-usage): every account's plan usage over a
    minute old is fetched now, chat at work or not, at most once a minute."""

    def fetch(self, now=None):
        self.spawned.clear()
        self.answer = td.fetch_usage_now(self.home, self.cache, now=self.now if now is None else now)
        return [env.get("CLAUDE_CONFIG_DIR") for _, _, env in self.spawned]

    def test_old_usage_fetched_with_no_chat_at_work(self):
        self.assertEqual(self.fetch(), [str(self.work)])
        self.assertEqual(self.answer, {"ok": True, "started": ["work"]})
        self.assertEqual(self.fetch(now=self.now + 30), [], "twice in a minute")
        # the status says it's on its way, until its numbers are in
        result = self.collect(with_tokens=False, usage_refresh=0, now=self.now + 5)
        self.assertEqual(self.group(result, "work")["usageFetchAt"], int(self.now * 1000))

    def test_new_usage_left_alone(self):
        self.usage_cache(fetched_ago=30)
        self.assertEqual(self.fetch(), [])


class ModeTests(unittest.TestCase):
    """A chat's permission mode: VS Code's Claude Code panel names it at the
    first prompt only (one that begins with a note of the file open there)."""

    def test_named_once_then_kept(self):
        first = {"type": "user", "permissionMode": "auto", "origin": {"kind": "human"},
                 "message": {"role": "user", "content": [{"type": "text", "text": "<ide_opened_file>The user opened a.md</ide_opened_file>"},
                                                         {"type": "text", "text": "tidy the README"}]}}
        later = {"type": "user", "message": {"role": "user", "content": "and the intro"}}
        self.assertEqual(td.names_mode(first), "auto")
        self.assertIsNone(td.names_mode(later))
        self.assertIsNone(td.names_mode({**first, "isSidechain": True}))
        self.assertEqual(td.names_mode({"type": "permission-mode", "permissionMode": "plan"}), "plan")
        with tempfile.TemporaryDirectory() as d:
            path = Path(d) / "chat.jsonl"
            path.write_text("".join(json.dumps(e) + "\n" for e in (first, later, later)))
            self.assertEqual(td.scan_mode(path, path.stat().st_size), "auto")
            cache = td.ChatCache(Path(d) / "chats.json")
            self.assertEqual(cache.edits(path)["mode"], "auto")
            with open(path, "a") as f:   # (changed later on: the newest one)
                f.write(json.dumps({"type": "permission-mode", "permissionMode": "plan"}) + "\n")
            self.assertEqual(td.ChatCache(Path(d) / "chats.json").edits(path)["mode"], "plan")

    def test_a_jobs_saved_mode(self):
        # (Claude rewrites it as the mode changes: Shift+Tab in the chat, checked live on 2.1.337)
        self.assertEqual(td.job_mode({"respawnFlags": ["--model", "haiku", "--permission-mode", "acceptEdits"]}), "acceptEdits")
        self.assertEqual(td.job_mode({"respawnFlags": ["--permission-mode=manual"]}), "default")
        for job in ({"respawnFlags": ["--model", "haiku"]}, {"respawnFlags": ["--permission-mode", "sideways"]}, None, {}):
            self.assertIsNone(td.job_mode(job))

    def test_claudes_mode_line_read_as_it_redraws_it(self):
        # (its whole screen for the attach, then only what changed, each change from the top left: ESC[H)
        frame = ("\x1b[?2026h\x1b[2J\x1b[H✻ Working…\x1b[44;1H" + "─" * 30 + "\x1b[1B\r❯\xa0\r\x1b[1B" + "─" * 30
                 + "\x1b[47;3H⏵⏵ accept edits on (shift+tab to cycle) · ← 1 agent\x1b[?2026l").encode()
        screen = td.attach_screen(frame)
        self.assertEqual(td.mode_on_screen(screen), "acceptEdits")
        # a shorter line drawn over it: the rest erased (ESC[K)
        change = "\x1b[?2026h\x1b[H\r\x1b[2C\x1b[46B⏸ manual mode on · ← 1 agent\x1b[K\x1b[?2026l".encode()
        self.assertEqual(td.attach_screen(frame + change), screen, "the frame alone, as before")
        after = td.attach_screen(frame + change, after=True)
        self.assertEqual(after.splitlines()[46], "  ⏸ manual mode on · ← 1 agent")
        self.assertEqual(td.mode_on_screen(after), "default")
        # its words in the chat above its prompt aren't its line
        self.assertIsNone(td.mode_on_screen("I turned ⏵⏵ auto mode on for you\n" + "─" * 30 + "\n❯\n" + "─" * 30 + "\n  ? for shortcuts"))


class TerminalTests(unittest.TestCase):
    """The terminal a chat runs in, by name, and where a background session is shown (claude attach)."""

    def tree(self, names):
        """pid -> its process name; each one's parent is the next pid up."""
        return (mock.patch.object(td, "process_name", lambda pid: names.get(pid, "")),
                mock.patch.object(td, "parent_pid", lambda pid: pid + 1 if pid + 1 in names else 1),
                mock.patch.object(td, "is_vscode_terminal_host", lambda pid: names.get(pid) == "code"))

    def test_the_terminal_by_name(self):
        for names, want in (({10: "claude", 11: "bash", 12: "konsole"}, "Konsole"),
                            ({10: "claude", 11: "fish", 12: "gnome-terminal-"}, "GNOME Terminal"),
                            ({10: "claude", 11: "zsh", 12: "tmux: server", 13: "kitty"}, ""),   # (in tmux)
                            ({10: "claude", 11: "bash", 12: "code"}, "VS Code"),                # (a VS Code terminal)
                            ({10: "claude", 11: "sshd-session"}, "")):
            patches = self.tree(names)
            with patches[0], patches[1], patches[2]:
                self.assertEqual(td.terminal_name(10), want, names)

    def test_a_background_session_shown_in_a_terminal(self):
        row = lambda job, name, profile=".claude": {"jobId": job, "sessionId": job + "-s", "chatId": job + "-s", "name": name,  # noqa: E731
                                                    "profileDir": profile, "kind": "bg", "pid": 1}
        a, b, c = row("0a1b2c3d", "fix parser"), row("eeeeeeee", "Minor version tag", ".claude-work"), row("ffffffff", "notes")
        twin1, twin2 = row("11111111", "same name"), row("22222222", "same name")
        rows = [a, b, c, twin1, twin2]
        reals = {".claude": Path("/home/me/.claude"), ".claude-work": Path("/home/me/.claude-work")}

        def shown(opened, title, here=Path("/home/me/.claude")):
            with mock.patch.object(td, "process_config_dir", lambda pid: here):
                found = td.shown_row(20, opened, title, rows, reals)
            return found and found["jobId"]
        # opened by id (claude attach <id>, or the agent view's CLAUDE_AGENTS_SELECT), any terminal, no readable title
        self.assertEqual(shown("0a1b2c3d", ""), "0a1b2c3d")
        self.assertEqual(shown("eeeeeeee-s", ""), "eeeeeeee")      # (by its session id)
        # Konsole's own title ("%d : %n"), which names no chat: the one it was opened for
        self.assertEqual(shown("0a1b2c3d", "talpy-den : claude"), "0a1b2c3d")
        # the agent view switched to another chat: its title names it, whichever profile
        self.assertEqual(shown("0a1b2c3d", "Minor version tag"), "eeeeeeee")
        self.assertEqual(shown("", "notes"), "ffffffff")           # (a plain claude agent view)
        # two chats of that name: the one it was opened for if it's one of them, else none
        self.assertEqual(shown("22222222", "same name"), "22222222")
        self.assertIsNone(shown("0a1b2c3d", "same name"))
        # opened by name: on the profile it runs on only
        self.assertEqual(shown("fix parser", ""), "0a1b2c3d")
        self.assertIsNone(shown("fix parser", "", Path("/home/me/.claude-work")))
        self.assertIsNone(shown("99999999", ""))
        clients = [(20, "0a1b2c3d", "talpy-den : claude"), (30, "", "notes"), (40, "eeeeeeee", "")]
        with mock.patch.object(td, "tmux_socket", lambda pid: "/tmp/tmux-1/default" if pid == 40 else None), \
                mock.patch.object(td, "terminal_name", lambda pid: "VS Code" if pid == 30 else "Konsole"):
            self.assertEqual(td.attached_in(a, rows, clients, reals), {"in": "terminal", "app": "Konsole"})
            self.assertEqual(td.attached_in(c, rows, clients, reals), {"in": "vscode", "app": ""})
            self.assertEqual(td.attached_in(b, rows, clients, reals), {"in": "tmux", "app": ""})
            self.assertIsNone(td.attached_in(twin1, rows, clients, reals))

    def test_the_row_of_a_session_attached_in_konsole_says_so(self):
        # (Konsole's default tab title: the tag comes from the id it was opened with)
        fx = Fixture()
        fx.setUp()
        self.addCleanup(fx.tearDown)
        with mock.patch.object(td, "attach_clients", lambda: [(20, "job3", "talpy-den : claude")]), \
                mock.patch.object(td, "tmux_socket", lambda pid: None), \
                mock.patch.object(td, "terminal_name", lambda pid: "Konsole"):
            rows = {s["sessionId"]: s for g in fx.collect(with_tokens=False)["groups"] for s in g["sessions"]}
        self.assertEqual(rows["bgworking"]["attached"], {"in": "terminal", "app": "Konsole"})
        self.assertIsNone(rows["bgdone"]["attached"])

    def test_the_title_without_its_marks(self):
        self.assertEqual(td.TITLE_MARKS.sub("", "🏠 ◐ Release 9.9.9 tag").strip(), "Release 9.9.9 tag")
        self.assertEqual(td.TITLE_MARKS.sub("", "✳ (draft) notes").strip(), "(draft) notes")


class UsageRefreshCommandTests(unittest.TestCase):
    """The command itself, with a stand-in claude."""

    def test_it_runs_and_leaves_no_folder_behind(self):
        with tempfile.TemporaryDirectory() as tmp:
            home, cache = Path(tmp) / "home", Path(tmp) / "cache"
            write(home / ".claude-work/.profile-name", "work")
            write(home / ".claude-work/.claude.json", {"oauthAccount": {"accountUuid": "a"}})
            write(home / ".claude-work/projects/-keep/memory/note.md", "mine")
            claude, out = Path(tmp) / "bin/claude", Path(tmp) / "out.txt"
            # (Claude makes an empty memory folder for the folder it runs in)
            write(claude, '#!/bin/sh\nprintf "%s\\n" "$PWD" "$CLAUDE_CONFIG_DIR" "$@" > "$OUT"\n'
                          'mkdir -p "$CLAUDE_CONFIG_DIR/projects/$(pwd | sed "s/[^A-Za-z0-9]/-/g")/memory"\n')
            claude.chmod(0o755)
            profile = next(p for p in td.discover_profiles(home) if p.label == "work")
            folder = cache / "usage-check"
            folder.mkdir(parents=True)
            with mock.patch.dict(os.environ, {"OUT": str(out)}):
                argv, env = td.usage_refresh_command(profile, home, str(claude), folder)
            proc = td.spawn_detached(argv, str(folder), env)
            self.assertEqual(proc.wait(timeout=30), 0)
            self.assertEqual(out.read_text().splitlines(), [
                str(folder), str(home / ".claude-work"), "-p", "/usage", "--no-session-persistence",
                "--setting-sources", "user", "--strict-mcp-config", "--settings", '{"disableAllHooks":true}',
                "--output-format", "json"])
            self.assertEqual(os.listdir(home / ".claude-work/projects"), ["-keep"])
            # without timeout, it runs without a time limit
            with mock.patch("shutil.which", lambda name, *a, **kw: None):
                argv, _ = td.usage_refresh_command(profile, home, str(claude), folder)
            self.assertEqual(argv[5:7], [str(claude), "-p"])


class SideStoreTests(unittest.TestCase):
    """Talpy Chat's side questions, kept in the widget's cache (talpy_den's side questions)."""

    CHAT = "11111111-2222-3333-4444-555555555555"
    NEW = "99999999-2222-3333-4444-555555555555"

    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.cache = Path(tmp.name) / "cache"

    def ask(self, q, now, chat=CHAT, host="", pick=""):
        ok, said, item, items, v = td.ask_side(self.cache, chat, host, q, pick, now_ms=now)
        self.assertTrue(ok, said)
        return item

    def answer(self, item, text, now, chat=CHAT, host="", **kw):
        return td.finish_side(self.cache, chat, host, item["id"], text, now_ms=now, **kw)

    def test_one_whose_helper_died_reads_as_failed(self):
        item = self.ask("still there?", 1000)
        self.assertTrue(td.load_sides(self.cache, self.CHAT, now_ms=2000)[0][0]["pending"])
        late = td.load_sides(self.cache, self.CHAT, now_ms=1000 + td.SIDE_LOST_MS + 1)[0][0]
        self.assertEqual((late.get("pending"), late["error"], late["done"]), (None, td.SIDE_LOST, 1000 + td.SIDE_LOST_MS))
        # its answer coming after all wins
        items, _ = self.answer(item, "Yes.", 1000 + td.SIDE_LOST_MS + 5)
        self.assertEqual((items[0]["a"], items[0].get("error")), ("Yes.", None))
        # one removed while on its way stays removed
        other = self.ask("gone?", 3000)
        td.remove_side(self.cache, self.CHAT, "", other["id"])
        self.assertEqual([s["q"] for s in self.answer(other, "late", 4000)[0]], ["still there?"])

    def test_the_oldest_answered_ones_go_past_the_cap(self):
        on_way = self.ask("q0", 1)
        for n in range(1, td.SIDES_MAX + 2):
            self.answer(self.ask(f"q{n}", 1 + n), "a", 1 + n)
        items, _ = td.load_sides(self.cache, self.CHAT, now_ms=100)
        self.assertEqual(len(items), td.SIDES_MAX)
        self.assertEqual([s["q"] for s in items[:2]], ["q0", "q3"])   # (the one on its way stays)
        self.assertTrue(items[0]["pending"])
        self.assertEqual(on_way["id"], items[0]["id"])

    def test_a_follow_up_goes_with_the_newest_answers_up_to_a_size(self):
        items = []
        for n in range(9):
            item = self.ask(f"q{n}", 10 + n)
            if n == 4:
                td.finish_side(self.cache, self.CHAT, "", item["id"], None, "no answer", now_ms=10 + n)
            elif n == 5:
                td.finish_side(self.cache, self.CHAT, "", item["id"], "(a stand-in)", synthetic=True, now_ms=10 + n)
            else:
                self.answer(item, f"a{n}", 10 + n)
        items, _ = td.load_sides(self.cache, self.CHAT, now_ms=100)
        self.assertEqual([h["question"] for h in td.side_history(items, items[-1]["id"])],
                         ["q0", "q1", "q2", "q3", "q6", "q7"])   # (before it, answered for real, the newest 6)
        self.assertEqual(len(td.side_history(items)), td.SIDE_HISTORY)
        big = self.ask("big?", 50)
        self.answer(big, "x" * td.SIDE_HISTORY_TEXT, 50)
        items, _ = td.load_sides(self.cache, self.CHAT, now_ms=100)
        self.assertEqual(td.side_history(items), [])   # (the newest alone is past the size: none)

    def test_they_move_with_a_chat_and_go_with_it(self):
        mine = self.ask("mine?", 10)
        self.answer(mine, "yes", 11)
        there = self.ask("its?", 20, chat=self.NEW)
        self.answer(there, "also", 21, chat=self.NEW)
        td.bookmarks_moved(self.cache, {self.CHAT: self.NEW})
        self.assertEqual(td.load_sides(self.cache, self.CHAT), ([], 0))
        self.assertEqual([s["q"] for s in td.load_sides(self.cache, self.NEW)[0]], ["mine?", "its?"])
        hosted = self.ask("on gpu?", 30, host="gpu")
        td.forget_bookmarks(self.cache, self.CHAT, "gpu")   # (a deleted chat: its bookmarks and side questions)
        self.assertEqual(td.load_sides(self.cache, self.CHAT, "gpu"), ([], 0))
        self.assertTrue(hosted)
        td.forget_bookmarks(self.cache, self.NEW)
        self.assertFalse((self.cache / td.SIDES_DIR / f"{self.NEW}.json").exists())

    def test_what_isnt_kept(self):
        for q, pick, said in (("", "", "Write your question first"), ("q", "opus", "Not a model side questions can use"),
                              ("q" * (td.SIDE_TEXT + 1), "", "That's too long for a side question (up to %d characters)" % td.SIDE_TEXT)):
            self.assertEqual(td.ask_side(self.cache, self.CHAT, "", q, pick)[:2], (False, said))
        self.assertEqual(td.ask_side(self.cache, "a/b", "", "q")[:2], (False, "Not a chat: a/b"))
        write(self.cache / td.SIDES_DIR / f"{self.CHAT}.json",
              {"v": 7, "items": [{"id": "zz", "q": "bad id"}, {"id": "0123456789ab", "q": " "}, "x",
                                 {"id": "0123456789ab", "q": "ok", "at": 5, "done": 6, "a": "fine", "pick": "gpt"}]})
        items, v = td.load_sides(self.cache, self.CHAT)
        self.assertEqual((v, [(s["q"], s["pick"], s["a"]) for s in items]), (7, [("ok", "", "fine")]))

    def test_the_message_asked_from_and_the_part_that_answered_are_kept(self):
        item = self.ask("why?", 10)
        self.assertNotIn("since", item)
        on = td.ask_side(self.cache, self.CHAT, "", "from there?", "", now_ms=20, since="msg_01abc")[2]
        self.assertEqual(on["since"], "msg_01abc")
        part = {"key": "u2", "text": "second  task\nnow", "at": 5, "tokens": 300, "of": 900, "extra": 1}
        items, _ = td.finish_side(self.cache, self.CHAT, "", on["id"], "Because.", now_ms=30, part=part)
        self.assertEqual(items[1]["from"], {"key": "u2", "text": "second task now", "at": 5, "tokens": 300, "of": 900})
        self.assertEqual(items[1]["since"], "msg_01abc")
        items, _ = td.finish_side(self.cache, self.CHAT, "", item["id"], "All.", now_ms=40, part={"key": "-bad"})
        self.assertNotIn("from", items[0])   # (a part that isn't one: the whole chat)
        self.assertEqual(td.ask_side(self.cache, self.CHAT, "", "q", "", since="-x")[:2], (False, "Which message?"))
        self.assertTrue(td.side_copy(td.SIDE_COPY_PREFIX + "123-8456-789012345678.jsonl"))
        self.assertFalse(td.side_copy(self.CHAT + ".jsonl"))
