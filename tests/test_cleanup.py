import claude_guard  # noqa: F401  (first: no test runs the real claude)
import importlib.util
import io
import json
import os
import shutil
import subprocess
import sys
import tempfile
import time
import unittest
from pathlib import Path
from unittest import mock

sys.dont_write_bytecode = True  # keep __pycache__ out of the plasmoid package
ROOT = Path(__file__).resolve().parent.parent
CODE = ROOT / "package/contents/code"
sys.path.insert(0, str(CODE))
spec = importlib.util.spec_from_file_location("cleanup", CODE / "cleanup.py")
cleanup = importlib.util.module_from_spec(spec)
spec.loader.exec_module(cleanup)
td = cleanup.td

DAY = 86400
AGENTS_FOLDERS = ("CODEX_HOME", "CODEX_SQLITE_HOME", "GEMINI_CLI_HOME", "COPILOT_HOME", "GOOSE_PATH_ROOT", "KIMI_CODE_HOME", "VIBE_HOME",
                  "OPENCODE_DB", "PI_CODING_AGENT_DIR", "PI_CODING_AGENT_SESSION_DIR", "QWEN_HOME", "QWEN_RUNTIME_DIR")
A, B, S, L, Q, K, D, X = ("aaaaaaaa-0000-4000-8000-00000000000%d" % i for i in range(8))


def dated_there():
    """On the stand-in host too, only the date a file is given says how old it is (Home.setUp)."""
    import remote
    script = remote.host_script
    return mock.patch.object(remote, "host_script", lambda *a: script(*a).replace("max(st.st_mtime, st.st_ctime)", "st.st_mtime"))


def aged(path, days, now):
    """Make path (a file or a folder, not through a link) days old."""
    t = now - days * DAY
    os.utime(str(path), (t, t), follow_symlinks=False)


class Home(unittest.TestCase):
    """A made-up home: ~/.claude-work and ~/.claude-personal, their settings
    one file shared through links (as many set it up), and Talpy Den's cache,
    state and data folders inside it."""

    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.home = Path(self.tmp.name) / "home"
        env = {"HOME": str(self.home), "XDG_CACHE_HOME": str(self.home / ".cache"),
               "XDG_STATE_HOME": str(self.home / ".local/state"), "XDG_DATA_HOME": str(self.home / ".local/share")}
        saved = {k: os.environ.get(k) for k in [*env, *AGENTS_FOLDERS]}
        os.environ.update(env)
        for k in AGENTS_FOLDERS:
            os.environ.pop(k, None)
        self.addCleanup(lambda: [os.environ.pop(k, None) if v is None else os.environ.__setitem__(k, v)
                                 for k, v in saved.items()])
        self.cache = td.cache_dir(self.home)
        td.private_dir(self.cache)
        (self.home / ".claude-common").mkdir(parents=True)
        self.shared_settings = self.home / ".claude-common/settings.json"
        self.shared_settings.write_text(json.dumps({"theme": "dark"}))
        for name in ("work", "personal"):
            d = self.home / (".claude-" + name)
            (d / "projects/-w").mkdir(parents=True)
            (d / ".profile-name").write_text(name)
            (d / ".claude.json").write_text(json.dumps({"oauthAccount": {"accountUuid": "acct-" + name}}))
            (d / "settings.json").symlink_to(self.shared_settings)
        self.work = self.home / ".claude-work"
        self.now = time.time()
        self.running = mock.patch.object(cleanup, "running", return_value=(set(), set()))
        self.running.start()
        self.addCleanup(self.running.stop)
        # (every file here was just made: only the date it's given says how old it is)
        self.put_there = mock.patch.object(cleanup.stores, "later", lambda st: st.st_mtime)
        self.put_there.start()
        self.addCleanup(lambda: self.put_there.stop())

    def chat(self, chat, days, profile="work", text=None):
        path = self.home / (".claude-" + profile) / "projects/-w" / (chat + ".jsonl")
        path.write_text(text or json.dumps({"type": "user", "sessionId": chat, "entrypoint": "cli"}) + "\n")
        aged(path, days, self.now)
        self.all_seen()
        return path

    def all_seen(self):
        """As far as the next run knows, what's here was here all along."""
        path = td.state_dir(self.cache) / cleanup.SEEN_FILE
        path.unlink() if path.exists() else None

    def thing(self, rel, days, folder=False, profile="work"):
        path = self.home / (".claude-" + profile) / rel
        if folder:
            path.mkdir(parents=True, exist_ok=True)
            (path / "inside.txt").write_text("x" * 10)
            aged(path / "inside.txt", days, self.now)
        else:
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_text("x" * 10)
        aged(path, days, self.now)
        return path

    def run_here(self):
        with mock.patch.object(cleanup, "hosts_to_visit", return_value=[]):
            return cleanup.run(self.home, self.cache, now=self.now)["runs"][""]

    def talpy(self, days=30):
        return cleanup.set_mode(self.home, self.cache, (), "talpy", days, start=False)

    def opened(self, chats):
        """Talpy Den noted when each was opened last: {key: days ago} (core/src/openedChats.ts)."""
        td.write_json_atomic(td.state_dir(self.cache) / td.OPENED, {"chats": {k: int((self.now - d * DAY) * 1000) for k, d in chats.items()}})

    def open_now(self, *keys, days=0, pid=None, was=None):
        """A process of Talpy Den's (this one, or one that ended: pid) with these chats open, as it said days ago."""
        pid = os.getpid() if pid is None else pid
        folder = td.state_dir(self.cache) / td.OPEN_CHATS
        folder.mkdir(parents=True, exist_ok=True)
        td.write_json_atomic(folder / ("%d.json" % pid), {
            "pid": pid, "start": td.proc_start_time(pid), "at": int((self.now - days * DAY) * 1000), "open": list(keys),
            "was": {k: int((self.now - d * DAY) * 1000) for k, d in (was or {}).items()}})


class ChatTests(Home):
    def test_a_hidden_accounts_chats_stay(self):
        mine, theirs = self.chat(A, 40), self.chat(B, 40, profile="personal")
        td.change_hidden(self.cache, "accounts", add=".claude-personal")
        self.talpy()
        self.run_here()
        self.assertFalse(os.path.lexists(str(mine)))
        self.assertTrue(os.path.lexists(str(theirs)))
        # (hidden in a version from before 2.0 beside this one, whose list is in the cache: there alone)
        td.change_hidden(self.cache, "accounts", clear=True)
        td.keep_list(self.cache, "hidden.json", {"accounts": {".claude-personal": 1}}, older=True)
        self.assertEqual((self.run_here()["chats"], theirs.exists()), (0, True))
        td.change_hidden(self.cache, "accounts", clear=True)
        self.assertEqual((self.run_here()["chats"], theirs.exists()), (1, False))

    def test_a_hidden_account_left_alone_keeps_its_chats(self):
        theirs = self.chat(B, 40, profile="personal")
        td.keep_list(self.cache, "hidden.json", {"accounts": {".claude-personal": 1}})
        shutil.rmtree(str(self.home / ".claude-work"))  # (or its disk isn't there now)
        self.assertEqual([p.key for p in td.shown_profiles(td.discover_profiles(self.home), self.cache)], [".claude-personal"])
        self.talpy()
        self.assertEqual((self.run_here()["chats"], theirs.exists()), (0, True))

    def test_an_old_chat_goes_with_its_files_what_stays_stays(self):
        old = self.chat(A, 40)
        for rel in (A + ".ccr-tip.json", A + ".precompact.json"):
            self.thing("projects/-w/" + rel, 40)
        sub = self.thing("projects/-w/%s/subagents" % A, 40, folder=True)
        side = [self.thing("file-history/" + A, 40, folder=True), self.thing("session-env/" + A, 40, folder=True),
                self.thing("todos/%s-agent-%s.json" % (A, A), 40), self.thing("debug/%s.txt" % A, 40)]
        recent = self.chat(B, 2)
        undo_b = self.thing("file-history/" + B, 50, folder=True)  # (old, but its chat stays: so does it)
        starred, live, queued, keeping = self.chat(S, 40), self.chat(L, 40), self.chat(Q, 40), self.chat(K, 40)
        desktop = self.chat(D, 40, text=json.dumps({"type": "user", "entrypoint": "claude-desktop"}) + "\n")
        orphan_old = self.thing("file-history/" + X, 40, folder=True)
        orphan_new = self.thing("session-env/" + X, 3, folder=True)
        snap_old, snap_new = self.thing("shell-snapshots/a.sh", 40), self.thing("shell-snapshots/b.sh", 1)
        (self.work / "debug/latest").symlink_to(self.work / "debug" / (A + ".txt"))
        td.change_stars(self.cache, "chats", S)
        state = td.state_dir(self.cache)
        td.write_json_atomic(state / "keep.json", {"chats": [{"chat": K, "profile": "work"}]})
        td.write_json_atomic(state / "queue.json", {"tasks": [{"id": "t1", "chat": Q, "host": "", "profile": "work"}]})
        self.talpy()
        self.running.stop()
        with mock.patch.object(cleanup, "running", return_value=({L}, set())):
            r = self.run_here()
        self.running.start()
        for gone in [old, sub.parent, orphan_old, snap_old] + side + [old.with_name(A + c) for c in cleanup.COMPANIONS]:
            self.assertFalse(os.path.lexists(str(gone)), gone)
        for stays in (recent, undo_b, starred, live, queued, keeping, desktop, orphan_new, snap_new,
                      self.work / "debug/latest"):
            self.assertTrue(os.path.lexists(str(stays)), stays)
        self.assertEqual((r["ok"], r["chats"], r["keptChats"]), (True, 1, 4))
        self.assertGreaterEqual(r["files"], 4)
        self.assertGreater(r["bytes"], 0)

    def test_an_open_old_chat_stays_without_proc(self):
        # (a Mac: no /proc says whether its Claude still runs, so a process that has its number counts)
        chat = self.chat(A, 40)
        claude = subprocess.Popen(["sleep", "60"])
        self.addCleanup(lambda: (claude.poll() is None and claude.kill(), claude.wait()))
        (self.work / "sessions").mkdir()
        (self.work / f"sessions/{claude.pid}.json").write_text(json.dumps(
            {"pid": claude.pid, "procStart": "Tue Dec  8 09:00:00 2026", "sessionId": A, "kind": "interactive", "status": "idle"}))
        self.talpy()
        self.running.stop()
        try:
            with mock.patch.object(td, "no_proc", return_value=True), mock.patch.object(td, "proc_stat", return_value=None):
                self.assertEqual((self.run_here()["chats"], chat.exists()), (0, True))
                claude.kill()
                claude.wait()
                self.assertEqual((self.run_here()["chats"], chat.exists()), (0, True))   # (it may run elsewhere: Claude drops its note)
                (self.work / f"sessions/{claude.pid}.json").unlink()
                self.assertEqual((self.run_here()["chats"], chat.exists()), (1, False))
        finally:
            self.running.start()

    def test_a_bookmarked_chat_goes_as_any_other_and_its_bookmarks_with_it(self):
        # (only a star keeps a chat; a deleted chat's bookmarks, with their first words, don't stay behind)
        marked, starred, young = self.chat(A, 40), self.chat(S, 40), self.chat(B, 3)
        for chat, host in ((A, ""), (S, ""), (B, ""), (A, "lab")):
            td.change_bookmark(self.cache, chat, host, "msg_1", True, "claude", 1000, "a reply")
        td.change_stars(self.cache, "chats", S)
        self.assertEqual(cleanup.kept_here(self.cache), ({S}, set()))
        self.talpy()
        cleanup.status(self.home, self.cache, now=self.now)   # (a look at what a run would do forgets nothing)
        self.assertEqual(len(td.load_bookmarks(self.cache, A)[0]), 1)
        r = self.run_here()
        self.assertFalse(marked.exists())
        self.assertTrue(starred.exists() and young.exists())
        self.assertEqual((r["ok"], r["chats"], r["keptChats"]), (True, 1, 1))
        self.assertNotIn("goneChats", r)   # (not kept in the runs the settings show)
        self.assertEqual(td.load_bookmarks(self.cache, A), ([], 0))
        self.assertEqual([len(td.load_bookmarks(self.cache, c)[0]) for c in (S, B)], [1, 1])
        self.assertEqual(len(td.load_bookmarks(self.cache, A, "lab")[0]), 1)   # (a host's chat of that id: its own)

    def test_a_deleted_chats_colour_and_notify_me_go_with_it(self):
        # (marks.json kept entries of chats a run deleted, and grew)
        marked, young = self.chat(A, 40), self.chat(B, 3)
        for chat, host in ((A, ""), (B, ""), (A, "lab")):
            td.change_mark(self.cache, chat, color="red", notify=False, host=host)
        self.talpy()
        r = self.run_here()
        self.assertFalse(marked.exists())
        self.assertTrue(young.exists())
        self.assertEqual((r["ok"], r["chats"]), (True, 1))
        self.assertEqual(sorted((m["id"], m["host"]) for m in td.load_marks(self.cache)["chats"]), [(A, "lab"), (B, "")])

    def test_claudes_memories_and_what_isnt_a_chat_stay_however_old(self):
        memory = self.thing("projects/-w/memory", 400, folder=True)
        index = self.thing("projects/-w/memory/MEMORY.md", 400)
        odd = self.thing("projects/-w/notes", 400, folder=True)
        agent = self.chat("agent-a1b2c3", 400)  # (an older Claude's sidechain: not a chat id)
        self.talpy()
        r = self.run_here()
        self.assertTrue(memory.is_dir() and index.exists() and odd.is_dir() and agent.exists())
        self.assertEqual((r["chats"], r["files"]), (0, 0))

    def test_a_routine_or_loop_between_its_runs_stays(self):
        for name, extra in (("r1", {"routine": {"cron": "0 9 * * 1"}}), ("r2", {"intent": "/loop 5m check the build"}),
                            ("r3", {"selfWake": True})):
            d = self.thing("jobs/" + name, 40, folder=True)
            (d / "state.json").write_text(json.dumps(dict({"state": "done", "tempo": "idle", "sessionId": name}, **extra)))
            aged(d / "state.json", 40, self.now)
            aged(d, 40, self.now)
        self.talpy()
        self.assertEqual(self.run_here()["backgroundChats"], 0)
        self.assertEqual(sorted(os.listdir(str(self.work / "jobs"))), ["r1", "r2", "r3"])

    def test_a_projects_or_managed_setting_that_still_cleans_is_told(self):
        repo = self.home / "repo"
        (repo / ".claude").mkdir(parents=True)
        (repo / ".claude/settings.json").write_text(json.dumps({"cleanupPeriodDays": 7}))
        (repo / ".claude/settings.local.json").write_text(json.dumps({"cleanupPeriodDays": 9000}))  # (keeps longer: fine)
        data = json.loads((self.work / ".claude.json").read_text())
        data["projects"] = {str(repo): {}}
        (self.work / ".claude.json").write_text(json.dumps(data))
        managed = self.home / "etc-claude-code"
        (managed / "managed-settings.d").mkdir(parents=True)
        (managed / "managed-settings.d/10-retention.json").write_text(json.dumps({"cleanupPeriodDays": 14}))
        with mock.patch.object(cleanup, "MANAGED_SETTINGS", str(managed)):
            self.talpy()
            r = self.run_here()
            st = cleanup.status(self.home, self.cache, now=self.now)
        want = [{"path": "~/etc-claude-code/managed-settings.d/10-retention.json", "days": 14},
                {"path": "~/repo/.claude/settings.json", "days": 7}]
        self.assertEqual((r["overrides"], st["overrides"]), (want, want))
        self.assertEqual(json.loads((repo / ".claude/settings.json").read_text()), {"cleanupPeriodDays": 7})  # (not changed)

    def test_a_background_chat_whose_chat_stays_stays(self):
        self.chat(B, 2)
        d = self.thing("jobs/j9", 40, folder=True)
        (d / "state.json").write_text(json.dumps({"state": "done", "tempo": "idle", "sessionId": B}))
        aged(d / "state.json", 40, self.now)
        aged(d, 40, self.now)
        self.talpy()
        self.assertEqual(self.run_here()["backgroundChats"], 0)
        self.assertTrue(d.exists())

    def test_a_chat_shared_between_accounts_goes_whole_once_every_copy_is_old(self):
        store = self.home / ".local/share/claude-status/shared-chats/-w"
        store.mkdir(parents=True)
        (store / A).mkdir()
        (store / (A + ".file-history")).mkdir()
        first = self.chat(A, 40)
        os.link(str(first), str(store / (A + ".jsonl")))
        os.link(str(first), str(self.home / ".claude-personal/projects/-w" / (A + ".jsonl")))
        for profile in ("work", "personal"):
            (self.home / (".claude-" + profile) / "projects/-w" / A).symlink_to(store / A)
            (self.home / (".claude-" + profile) / "file-history").mkdir()
            (self.home / (".claude-" + profile) / "file-history" / A).symlink_to(store / (A + ".file-history"))
        aged(first, 40, self.now)
        self.talpy()
        size = first.stat().st_size + 2 * len(str(store / A))   # (the file once, and the two accounts' links to its folder)
        preview = cleanup.status(self.home, self.cache, now=self.now)["preview"]
        self.assertEqual((preview["chats"], preview["bytes"]), (1, size))   # (one chat, whoever shares it)
        r = self.run_here()
        self.assertEqual((r["chats"], r["bytes"]), (1, size))
        self.assertEqual(sorted(os.listdir(str(store))) if store.exists() else [], [])
        for profile in ("work", "personal"):
            self.assertEqual(os.listdir(str(self.home / (".claude-" + profile) / "file-history")), [])

    def test_a_shared_chat_an_account_still_has_keeps_its_store(self):
        store = self.home / ".local/share/claude-status/shared-chats/-w"
        store.mkdir(parents=True)
        kept = self.chat(A, 40)
        os.link(str(kept), str(store / (A + ".jsonl")))
        os.link(str(kept), str(self.home / ".claude-personal/projects/-w" / (A + ".jsonl")))
        td.change_stars(self.cache, "chats", A)
        self.talpy()
        self.assertEqual(self.run_here()["keptChats"], 1)
        self.assertTrue((store / (A + ".jsonl")).exists())

    def test_a_shared_chat_claude_deleted_everywhere_leaves_the_store_too(self):
        # Claude Code cleans up (30 days), never asked otherwise: the store of shared chats is looked at all the same
        store = self.home / ".local/share/claude-status/shared-chats/-w"
        self.assertFalse(td.cleanup_due(self.cache, self.now))   # (nothing shared: nothing to do)
        os.unlink(str(td.state_dir(self.cache) / td.CLEANUP_STAMP))
        for chat, days in ((A, 40), (B, 10)):
            (store / chat).mkdir(parents=True)
            (store / (chat + ".jsonl")).write_text("{}\n")
            for name in (chat, chat + ".jsonl"):
                aged(store / name, days, self.now)
        link = self.work / "file-history" / A
        link.parent.mkdir()
        (store / (A + ".file-history")).mkdir()
        aged(store / (A + ".file-history"), 40, self.now)
        link.symlink_to(store / (A + ".file-history"))
        # (one that an account in a folder Talpy Den doesn't know still has)
        other = self.home / "elsewhere/projects/-w" / (S + ".jsonl")
        other.parent.mkdir(parents=True)
        other.write_text("{}\n")
        aged(other, 40, self.now)
        os.link(str(other), str(store / other.name))
        td.touch_own(td.state_dir(self.cache) / td.CLEANUP_STAMP, self.now - DAY)
        self.assertTrue(td.cleanup_due(self.cache, self.now))
        self.assertFalse(td.cleanup_due(self.cache, self.now + 60))
        # (Claude's link that went changed the file's own time, not the folders'. Those of the ones put back from a backup are new)
        with mock.patch.object(cleanup.stores, "later", lambda st: self.now):
            self.run_here()
        self.assertEqual(len([n for n in os.listdir(str(store)) if n.startswith(A)]), 3)
        td.touch_own(td.state_dir(self.cache) / td.CLEANUP_STAMP, self.now - DAY)
        with mock.patch.object(cleanup.stores, "later", lambda st: self.now if cleanup.stat.S_ISREG(st.st_mode) else st.st_mtime):
            self.run_here()
        self.assertEqual(sorted(os.listdir(str(store))), sorted([B, B + ".jsonl", other.name]))   # (B: gone for a moment only, maybe)
        self.assertFalse(link.is_symlink())
        self.assertFalse((self.cache / cleanup.RUNS_FILE).exists())   # (the settings tell of no cleanup of ours)
        self.assertFalse((self.shared_settings.read_text()).count("cleanupPeriodDays"))

    def test_the_transcripts_claude_set_aside_go_with_their_chat(self):
        folder = self.work / "projects/-w"
        self.chat(A, 40)
        self.chat(S, 40)
        td.change_stars(self.cache, "chats", S)
        for chat, days in ((A, 1), (S, 50), (B, 50), (L, 1)):   # (B's and L's chats are gone already)
            (folder / (chat + ".jsonl.superseded-1")).write_text("{}\n")
            aged(folder / (chat + ".jsonl.superseded-1"), days, self.now)
        self.talpy()
        self.run_here()
        self.assertEqual(sorted(os.listdir(str(folder))), [S + ".jsonl", S + ".jsonl.superseded-1", L + ".jsonl.superseded-1"])

    def test_background_chats_that_finished_go_the_others_stay(self):
        def job(name, state, days, sid=None):
            d = self.thing("jobs/" + name, days, folder=True)
            (d / "state.json").write_text(json.dumps({"state": state, "tempo": "idle", "sessionId": sid or name}))
            aged(d / "state.json", days, self.now)
            aged(d, days, self.now)
            return d
        done, working, live, starred, new = (job("j1", "done", 40), job("j2", "working", 40), job("j3", "done", 40),
                                             job("j4", "failed", 40, S), job("j5", "done", 2))
        td.change_stars(self.cache, "chats", S)
        self.talpy()
        self.running.stop()
        with mock.patch.object(cleanup, "running", return_value=(set(), {"j3"})):
            r = self.run_here()
        self.running.start()
        self.assertFalse(done.exists())
        self.assertTrue(all(d.exists() for d in (working, live, starred, new)))
        self.assertEqual(r["backgroundChats"], 1)

    def test_the_status_says_what_a_run_would_delete_and_deletes_nothing(self):
        old = self.chat(A, 40)
        self.thing("plans/old-plan.md", 40)
        st = cleanup.status(self.home, self.cache, now=self.now)
        self.assertEqual((st["mode"], st["days"], st["preview"]["chats"], st["preview"]["plans"]), ("claude", 30, 1, 1))
        self.assertTrue(old.exists())
        self.assertEqual(st["claudeDays"], [{"account": "personal", "days": 30}, {"account": "work", "days": 30}]
                         if st["claudeDays"][0]["account"] == "personal" else
                         [{"account": "work", "days": 30}, {"account": "personal", "days": 30}])
        self.assertNotIn(cleanup.SETTING_KEY, json.loads(self.shared_settings.read_text()))  # (nothing changed)

    def test_the_status_says_what_claudes_cleanup_would_delete_of_what_stays(self):
        self.chat(S, 40)
        self.thing("plans/starred.md", 40)
        td.change_stars(self.cache, "chats", S)
        td.change_stars(self.cache, "plans", "starred")
        self.shared_settings.write_text(json.dumps({"cleanupPeriodDays": 45}))
        self.talpy(60)
        st = cleanup.status(self.home, self.cache, now=self.now)
        self.assertEqual(st["claudeRisk"], {"days": 45, "chats": 0, "plans": 0})  # (none older than its 45 days)
        self.shared_settings.write_text(json.dumps({"cleanupPeriodDays": 3650}))
        td.write_json_atomic(cleanup.changed_path(self.cache), {"files": {str(self.shared_settings): {"had": False}}})
        st = cleanup.status(self.home, self.cache, now=self.now)
        self.assertEqual(st["claudeRisk"], {"days": 30, "chats": 1, "plans": 1})
        cleanup.set_mode(self.home, self.cache, (), "claude", start=False)
        self.assertIsNone(cleanup.status(self.home, self.cache, now=self.now)["claudeRisk"])

    def test_a_host_without_a_name_isnt_this_computer(self):
        with mock.patch.object(cleanup, "delete_once") as deleted, self.assertRaises(SystemExit):
            cleanup.main(["--delete", "30", "--host", ""])
        self.assertFalse(deleted.called)

    def test_the_setting_alone_reads_nothing_else(self):
        import contextlib
        import io
        self.talpy(12)
        out, mask = io.StringIO(), os.umask(0o022)
        os.umask(mask)
        try:
            with mock.patch.object(cleanup, "sweep") as swept, contextlib.redirect_stdout(out):
                cleanup.main(["--setting"])
        finally:
            os.umask(mask)
        swept.assert_not_called()
        self.assertEqual(json.loads(out.getvalue()), {"ok": True, "mode": "talpy", "days": 12, "every": False, "pending": False,
                                                      "at": cleanup.load_setting(self.cache)["at"], "maxDays": cleanup.MAX_DAYS})

    def test_claudes_own_cleanup_deletes_nothing_of_ours(self):
        old = self.chat(A, 40)
        cleanup.set_mode(self.home, self.cache, (), "claude", start=False)
        r = self.run_here()
        self.assertTrue(old.exists())
        self.assertEqual((r["mode"], r["raised"]), ("claude", False))


class InUseTests(Home):
    """Which chats Claude's own notes say are in use: its sessions, its background jobs."""

    def setUp(self):
        super().setUp()
        self.running.stop()
        self.addCleanup(self.running.start)
        self.talpy()

    def job(self, name, **says):
        d = self.thing("jobs/" + name, 40, folder=True)
        (d / "state.json").write_text(json.dumps(dict({"state": "done", "tempo": "idle"}, **says)))
        aged(d / "state.json", 40, self.now)
        aged(d, 40, self.now)
        return d

    def session(self, pid, **says):
        path = self.work / ("sessions/%d.json" % pid)
        path.parent.mkdir(exist_ok=True)
        path.write_text(json.dumps(dict({"pid": pid, "procStart": td.proc_start_time(pid)}, **says)))
        return path

    def test_the_chat_of_a_job_that_isnt_done_stays_and_the_one_it_goes_on_with(self):
        here = os.getpid()
        for name, says, session in (("it waits for you", {"state": "blocked"}, None), ("a routine", {"routine": {"cron": "0 9 * * 1"}}, None),
                                    ("a loop", {"intent": "/loop 40d check"}, None), ("its session runs", {}, here),
                                    ("one on another computer", {}, ENDED), ("done", {}, None)):
            began, now_on, forked = self.chat(A, 40), self.chat(B, 40), self.chat(S, 40)
            self.job("j1", sessionId=A, resumeSessionId=B, forkParentSessionId=S, **says)
            note = self.session(session, sessionId=X, jobId="j1") if session else None
            r = self.run_here()
            stays = name != "done"
            self.assertEqual(([c.exists() for c in (began, now_on, forked)], r["chats"], r["backgroundChats"]), ([stays] * 3, 0 if stays else 3, 0 if stays else 1), name)
            if note:
                note.unlink()

    @unittest.skipIf(os.geteuid() == 0, "root reads all")
    def test_nothing_goes_while_one_of_them_cant_be_read(self):
        old = self.chat(A, 40)
        for rel in ("sessions/%d.json" % ENDED, "jobs/j2/state.json", "daemon/roster.json", "state/moved-chats.json", "sessions", "jobs"):
            path = td.state_dir(self.cache) / "moved-chats.json" if rel.startswith("state/") else self.work / rel
            path.parent.mkdir(parents=True, exist_ok=True)
            folder = "." not in path.name
            path.chmod(0) if folder else path.write_text('{"' + A)
            r = self.run_here()
            path.chmod(0o755) if folder else path.unlink()
            self.assertEqual((r["ok"], r["chats"], old.exists()), (False, 0, True), rel)
            self.assertIn(str(path), r["errors"][0])
        self.assertEqual(self.run_here()["chats"], 1)

    def test_what_an_older_versions_window_shows_stays(self):
        self.chat(A, 40), self.chat(B, 40)
        process = lambda *words: cleanup.stores.Process(9, 1, 9, list(words), "", "")  # noqa: E731
        found = [process("python3", "/x/code/pane.py", "--conversation", A, "--wait", "20"), process("vim", "--conversation", B)]
        with mock.patch.object(cleanup.stores, "processes", return_value=found):
            r = self.run_here()
        self.assertEqual((r["chats"], r["keptChats"]), (1, 1))

    def test_one_left_empty_by_a_process_thats_gone_counts_for_a_month(self):
        for rel, pid in (("sessions/%d.json", ENDED), ("sessions/%d.json", os.getpid()), ("jobs/j2/state.json", 0), ("daemon/roster.json", 0)):
            for days, text in ((29, ""), (31, ""), (31, "\0" * 40), (31, "{")):
                (self.work / "projects/-w").mkdir(exist_ok=True)
                old, path = self.chat(A, 40), self.work / (rel % pid if pid else rel)
                path.parent.mkdir(parents=True, exist_ok=True)
                path.write_text(text)
                aged(path, days, self.now)
                goes, r = days == 31 and text != "{" and pid != os.getpid(), self.run_here()
                self.assertEqual((r["ok"], old.exists()), (goes, not goes), (rel, days, text))
                if not goes:
                    self.assertEqual("(%s can't be read). No more chats are deleted until it can%s" % (
                        path, "" if text == "{" else ". The file is empty: if Claude Code isn't running, you can delete it"), r["errors"][0].partition("told ")[2])
                path.unlink()
                old.exists() and old.unlink()
        # (the chat the job's folder is named after stays, whatever it was doing)
        old, other, job = self.chat(A, 40), self.chat("ab12cd34" + A[8:], 40), self.work / "jobs/AB12cd34/state.json"
        job.parent.mkdir()
        job.write_text("")
        aged(job, 31, self.now)
        r = self.run_here()
        self.assertEqual((r["ok"], r["chats"], old.exists(), other.exists(), job.exists()), (True, 1, False, True, True))
        # (a job that has a worker isn't gone)
        old, job = self.chat(A, 40), self.work / "jobs/j2/state.json"
        job.write_text("")
        aged(job, 31, self.now)
        (self.work / "daemon/roster.json").write_text(json.dumps({"workers": {"j2": {"pid": os.getpid()}}}))
        self.assertEqual((self.run_here()["ok"], old.exists()), (False, True))

    def test_what_is_beside_a_chat_stays_wherever_the_chat_is(self):
        self.chat(A, 1)
        (self.work / "projects/-w").rename(self.work / "projects/-moved")
        upper = B.upper()
        (self.work / "projects/-w").mkdir()
        self.chat(upper, 1)
        kept = [self.thing("projects/-w/" + A, 40, folder=True), self.thing("file-history/" + upper, 40, folder=True)]
        self.assertEqual((self.run_here()["files"], [p.exists() for p in kept]), (0, [True, True]))

    def test_one_put_back_lately_isnt_old(self):
        self.put_there.stop()
        old, plan = self.chat(A, 40), self.thing("plans/back.md", 40)   # (their date is old, and they're here since now)
        try:
            seen = cleanup.status(self.home, self.cache, now=self.now)
            r = self.run_here()
            self.assertEqual([(x["chats"], x["plans"]) for x in (seen["preview"], r)], [(0, 0)] * 2)
            self.assertEqual((seen["claudeRisk"]["chats"], old.exists(), plan.exists()), (1, True, True))   # (Claude Code's goes by the date)
            later = cleanup.stores.later
            self.assertEqual(later(os.stat(str(old))), os.stat(str(old)).st_ctime)
        finally:
            self.put_there.start()
        # one shared between accounts is one file: as one link goes, that changes the others' times, not their use
        other = self.home / ".claude-personal/projects/-w" / (A + ".jsonl")
        os.link(str(old), str(other))
        self.all_seen()
        with mock.patch.object(cleanup.stores, "later", lambda st: st.st_mtime if st.st_nlink == 2 else self.now):
            self.run_here()
        self.assertEqual((old.exists(), other.exists()), (False, False))


class PutBackTests(Home):
    """Files keep their own times as the folder they're in is put back: what the last daily run saw says it."""

    def later(self, days):
        with mock.patch.object(cleanup, "hosts_to_visit", return_value=[]):
            r = cleanup.run(self.home, self.cache, now=self.now + days * DAY)["runs"][""]
        return r["chats"], r.get("back", 0)

    def test_a_projects_or_an_accounts_folder(self):
        project, account, away = self.work / "projects/-v", self.home / ".claude-personal", self.home / "Trash"
        self.chat(B, 10), self.chat(A, 10, "personal")
        project.mkdir()
        self.chat(S, 10).rename(project / (S + ".jsonl"))
        self.talpy()
        self.assertEqual(self.run_here()["chats"], 0)
        away.mkdir()
        for folder in (project, account):
            folder.rename(away / folder.name)
        self.assertEqual(self.later(0), (0, 0))
        for folder in (project, account):
            (away / folder.name).rename(folder)
        profiles = td.discover_profiles(self.home)
        with mock.patch.object(cleanup, "hosts_to_visit", return_value=[]):
            asked = cleanup.stored(self.home, self.cache, profiles, (30, 7), now=self.now + 25 * DAY)["unused"]
        self.assertEqual([(u["days"], u["chats"], u.get("back")) for u in asked], [(7, 1, 2), (30, 1, 2)])
        self.assertEqual(self.later(25), (1, 2))   # (B, there all along)
        self.assertEqual(self.later(54), (0, 2))   # (known as put back from then on)
        self.assertEqual(self.later(56), (2, 0))

    def test_what_isnt_put_back(self):
        self.chat(A, 40)
        self.talpy(90)
        self.run_here()
        path = td.state_dir(self.cache) / cleanup.SEEN_FILE
        seen = json.loads(path.read_text())
        root = str(self.work)
        self.assertEqual(seen["claude"]["roots"][root]["chats"], {A: 0})
        for of in (seen["claude"], seen["claude"]["roots"][root]):
            of["at"] = int((self.now - 35 * DAY) * 1000)
        path.write_text(json.dumps(seen))
        new = self.work / "projects/-w" / (B + ".jsonl")   # (begun after that run, not used since)
        new.write_text(json.dumps({"type": "user", "entrypoint": "cli"}))
        aged(new, 33, self.now)
        self.talpy(30)
        self.assertEqual(self.later(0), (2, 0))

    def test_a_list_that_cant_be_read_says_all_are_there_since_now(self):
        path = td.state_dir(self.cache) / cleanup.SEEN_FILE
        self.talpy()
        for spoiled in ("", "{", '{"claude": {"at": 1, "roots": {"x": 3}}}', '{"claude": 3}'):
            old = self.chat(A, 40)
            path.write_text(spoiled)
            self.assertEqual((self.later(0), self.later(1), old.exists()), ((0, 1), (0, 1), True), spoiled)
        self.assertEqual(self.later(31), (1, 0))

    def test_old_chats_whose_files_change_each_day_are_counted(self):
        self.chat(A, 40), self.chat(S, 40), self.chat(B, 2)
        td.change_stars(self.cache, "chats", S)
        with mock.patch.object(cleanup.stores, "later", lambda st: self.now):
            u = cleanup.stored(self.home, self.cache, td.discover_profiles(self.home), (30,), now=self.now)["unused"][0]
        self.assertEqual((u["chats"], u["keptChats"], u["back"]), (0, 1, 1))


class StoredTests(Home):
    def test_what_each_account_keeps_and_a_limit_would_free(self):
        old, stays = self.chat(A, 100), self.chat(S, 100)
        self.chat(B, 40)
        self.chat(D, 1)
        self.chat(D, 1, "personal")  # (shared between the two: one chat, at the first)
        os.unlink(str(self.home / ".claude-personal/projects/-w" / (D + ".jsonl")))
        os.link(str(self.work / "projects/-w" / (D + ".jsonl")), str(self.home / ".claude-personal/projects/-w" / (D + ".jsonl")))
        self.chat(X, 200, "personal")
        self.thing("file-history/" + A, 100, folder=True)
        self.thing("projects/-w/memory/notes.md", 100)
        td.change_stars(self.cache, "chats", S)
        profiles = td.discover_profiles(self.home)
        td.change_hidden(self.cache, "accounts", add=".claude-personal")
        st = cleanup.stored(self.home, self.cache, profiles, (90, 30, cleanup.FOREVER), now=self.now)
        rows = {r["account"]: r for r in st["rows"]}
        self.assertEqual({k: (r["agent"], r["hidden"]) for k, r in rows.items()}, {"work": ("claude", False), "personal": ("claude", True)})
        self.assertEqual(rows["work"]["chats"] + rows["personal"]["chats"], 5)
        size = sum(p.stat().st_size for p in {x.stat().st_ino: x for x in self.home.glob(".claude-*/projects/-w/*.jsonl")}.values())
        self.assertEqual(rows["work"]["bytes"] + rows["personal"]["bytes"], size + 10)  # (its undo history; no memory)
        # (the account you hid is left alone, and what you starred stays)
        self.assertEqual([(u["days"], u["chats"], u["keptChats"]) for u in st["unused"]], [(30, 2, 1), (90, 1, 1)])
        self.assertTrue(old.exists() and stays.exists())

    def test_forever_deletes_nothing_and_keeps_claude_from_cleaning(self):
        old = self.chat(A, 5000)
        r = cleanup.set_mode(self.home, self.cache, (), "talpy", cleanup.FOREVER, start=False)
        self.assertEqual((r["ok"], r["message"]), (True, "All chats are kept"))
        with mock.patch.object(cleanup, "entries", side_effect=AssertionError("looked at the chats")), \
                mock.patch.object(cleanup, "kept_notes", return_value=([], [])), mock.patch.object(cleanup, "claude_overrides", return_value=[]):
            self.assertEqual(self.run_here()["chats"], 0)
        self.assertTrue(old.exists())
        self.assertEqual(json.loads(self.shared_settings.read_text())["cleanupPeriodDays"], 3650)

    def test_deleting_once_leaves_the_setting_and_claudes_own_as_they_are(self):
        old, newer = self.chat(A, 100), self.chat(B, 40)
        td.change_bookmark(self.cache, A, "", "msg_1", True, "claude", 1000, "here")
        r = cleanup.delete_once(self.home, self.cache, td.discover_profiles(self.home), 90, now=self.now)
        self.assertEqual((r["ok"], r["chats"], old.exists(), newer.exists()), (True, 1, False, True), r)
        self.assertEqual(td.load_bookmarks(self.cache, A)[0], [])
        self.assertEqual(cleanup.load_setting(self.cache)["mode"], "claude")
        self.assertEqual(json.loads(self.shared_settings.read_text()), {"theme": "dark"})
        self.assertEqual(cleanup.load_runs(self.cache)[""]["chats"], 1)

    def test_asked_once_and_only_where_claude_code_deletes_chats(self):
        ask = lambda: cleanup.ask(self.home, self.cache, td.discover_profiles(self.home))
        self.assertEqual(ask(), {"ok": True, "ask": True, "set": False, "days": 30, "agents": [{"name": "Claude Code", "days": 30}]})
        self.shared_settings.write_text(json.dumps({"cleanupPeriodDays": 3650}))
        self.assertFalse(ask()["ask"])
        self.shared_settings.write_text("{}")
        cleanup.change_setting(self.cache, lambda s: s.update(asked=True), chosen=False)
        self.assertFalse(ask()["ask"])
        self.assertTrue(cleanup.set_mode(self.home, self.cache, (), "talpy", 30, start=False)["ok"])
        self.assertTrue(cleanup.load_setting(self.cache)["asked"])  # (a choice doesn't lose it)
        self.assertTrue(ask()["set"])


class PlanTests(Home):
    def test_old_plans_go_to_the_trash_once_starred_queued_and_living_ones_stay(self):
        one = self.thing("plans/old-plan.md", 40)
        other = self.home / ".claude-personal/plans/old-plan.md"
        other.parent.mkdir()
        os.link(str(one), str(other))
        aged(one, 40, self.now)
        starred, queued, living = (self.thing("plans/%s.md" % s, 40) for s in ("starred", "queued", "living"))
        recent = self.thing("plans/recent.md", 2)
        half = self.thing("plans/x.md.tmp.123", 40)
        td.change_stars(self.cache, "plans", "starred")
        td.write_json_atomic(td.state_dir(self.cache) / "queue.json",
                             {"tasks": [{"id": "t1", "plan": "queued", "host": "", "profile": "work"}]})
        self.chat(B, 2)
        td.write_json_atomic(self.cache / "plan-projects.json", {"plans": {"living": {"cwd": "/w", "chat": B}}})
        self.talpy()
        r = self.run_here()
        self.assertFalse(one.exists() or other.exists())
        trash = self.home / ".local/share/Trash"
        self.assertEqual(os.listdir(str(trash / "files")), ["old-plan.md"])
        self.assertIn("Path=", (trash / "info/old-plan.md.trashinfo").read_text())
        self.assertTrue(all(p.exists() for p in (starred, queued, living, recent)))
        self.assertFalse(half.exists())
        self.assertEqual((r["plans"], r["keptPlans"]), (1, 3))  # (kept: starred, queued, and living with its chat)

    def test_a_plan_starred_while_it_goes_stays(self):
        plan = self.thing("plans/just-now.md", 40)
        self.talpy()
        import accounts
        there = accounts.trash_problem
        with mock.patch.object(accounts, "trash_problem", side_effect=lambda *a: td.change_stars(self.cache, "plans", "just-now") and None or there(*a)):
            r = self.run_here()
        self.assertEqual((r["plans"], plan.exists(), r["errors"]), (0, True, []))

    def test_a_plan_whose_chat_stays_stays_though_no_status_noted_it(self):
        # (a status notes the chats of the newest plans alone: an older one's chat is found by its transcript)
        entry = {"type": "user", "sessionId": B}
        self.chat(B, 2, text="\n".join(json.dumps(dict(entry, slug=slug), separators=(",", ":")) for slug in ("", "in-use")))
        self.chat(A, 40, text=json.dumps({"type": "user", "sessionId": A, "slug": "done-with"}, separators=(",", ":")))
        in_use, done_with, nobodys = (self.thing("plans/%s.md" % s, 45) for s in ("in-use", "done-with", "nobodys"))
        self.talpy()
        preview = cleanup.status(self.home, self.cache, now=self.now)["preview"]
        r = self.run_here()
        self.assertEqual([p.exists() for p in (in_use, done_with, nobodys)], [True, False, False])
        self.assertEqual([(x["plans"], x["keptPlans"], x["chats"]) for x in (preview, r)], [(2, 1, 1)] * 2)


class ClaudeSettingTests(Home):
    def settings(self):
        return json.loads(self.shared_settings.read_text())

    def test_kept_from_cleaning_through_the_link_and_put_back(self):
        r = self.talpy()
        self.assertTrue(r["ok"], r)
        self.assertEqual(r["message"], "Chats not used for 30 days are now deleted once a day. Starred chats stay, and old plans go to "
                                       "the Trash")
        self.assertEqual(self.settings(), {"theme": "dark", "cleanupPeriodDays": 3650})
        self.assertTrue(self.work.joinpath("settings.json").is_symlink())  # (written through it)
        self.assertEqual(list(cleanup.load_changed(self.cache)), [str(self.shared_settings)])  # (once: one real file)
        cleanup.set_mode(self.home, self.cache, (), "claude", start=False)
        self.assertEqual(self.settings(), {"theme": "dark"})
        self.assertEqual(cleanup.load_changed(self.cache), {})

    def test_what_you_had_comes_back_and_what_you_changed_since_stays(self):
        self.shared_settings.write_text(json.dumps({"cleanupPeriodDays": 45}))
        self.talpy()
        cleanup.set_mode(self.home, self.cache, (), "claude", start=False)
        self.assertEqual(self.settings(), {"cleanupPeriodDays": 45})
        self.talpy()
        self.shared_settings.write_text(json.dumps({"cleanupPeriodDays": 60}))
        cleanup.set_mode(self.home, self.cache, (), "claude", start=False)
        self.assertEqual(self.settings(), {"cleanupPeriodDays": 60})

    def test_what_you_set_while_it_cleans_comes_back_not_what_was_before(self):
        self.shared_settings.write_text(json.dumps({"cleanupPeriodDays": 14}))
        self.talpy()
        self.shared_settings.write_text(json.dumps({"cleanupPeriodDays": 365}))
        self.run_here()
        self.assertEqual(self.settings(), {"cleanupPeriodDays": 3650})
        cleanup.set_mode(self.home, self.cache, (), "claude", start=False)
        self.assertEqual(self.settings(), {"cleanupPeriodDays": 365})

    def test_a_settings_file_that_moved_to_another_account_is_put_back_there(self):
        # (accounts.py --remove: the accounts that share it get it, a link stays in its place till the folder goes)
        import accounts
        mine, theirs = self.work / "settings.json", self.home / ".claude-personal/settings.json"
        for path in (mine, theirs):
            path.unlink()
        mine.write_text(json.dumps({"cleanupPeriodDays": 14}))
        theirs.symlink_to(mine)
        self.talpy()
        work, personal = (next(p for p in td.discover_profiles(self.home) if p.label == n) for n in ("work", "personal"))
        self.assertEqual(accounts.hand_over(work, [work, personal], self.home)[1], "")
        accounts.settings_note_follows(self.home)
        self.assertEqual(list(json.loads(cleanup.changed_path(self.cache).read_text())["files"]), [str(theirs)])
        self.assertEqual(accounts.trash_problem(self.work, self.home), "")   # (makes the Trash)
        accounts.move_to_trash(self.work, self.home)
        self.run_here()
        r = cleanup.set_mode(self.home, self.cache, (), "claude", start=False)
        self.assertEqual((r["ok"], json.loads(theirs.read_text())), (True, {"cleanupPeriodDays": 14}))

    def test_a_3650_it_may_have_left_behind_is_told(self):
        # (an account's settings moved with no note of what they said before: an earlier version's Remove)
        self.talpy()
        td.write_json_atomic(cleanup.changed_path(self.cache), {"files": {str(self.home / ".claude-gone/settings.json"): {"had": False}}})
        r = cleanup.set_mode(self.home, self.cache, (), "claude", start=False)
        self.assertFalse(r["ok"])
        self.assertIn("~/.claude-common/settings.json says cleanupPeriodDays 3650, and what it said before", r["message"])
        self.assertTrue(cleanup.set_mode(self.home, self.cache, (), "claude", start=False)["ok"])   # (once)

    def test_a_settings_file_it_made_goes_again_and_one_that_isnt_json_is_left(self):
        for name in ("work", "personal"):
            (self.home / (".claude-" + name) / "settings.json").unlink()
        (self.home / ".claude-personal/settings.json").write_text("{not json")
        r = self.talpy()
        self.assertFalse(r["ok"])
        self.assertIn("isn't a JSON object", r["message"])
        self.assertEqual(json.loads((self.work / "settings.json").read_text()), {"cleanupPeriodDays": 3650})
        self.assertEqual((self.home / ".claude-personal/settings.json").read_text(), "{not json")
        cleanup.set_mode(self.home, self.cache, (), "claude", start=False)
        self.assertFalse((self.work / "settings.json").exists())

    def test_uninstalling_puts_claudes_cleanup_back_and_leaves_an_unused_one_alone(self):
        import contextlib
        import io

        def uninstall():
            out, mask = io.StringIO(), os.umask(0o022)
            os.umask(mask)
            try:
                with mock.patch.object(cleanup, "hosts_to_visit", return_value=[]), contextlib.redirect_stdout(out):
                    cleanup.main(["--uninstall"])
            finally:
                os.umask(mask)
            return json.loads(out.getvalue())["message"]
        self.assertEqual(uninstall(), "")
        self.assertFalse(cleanup.setting_path(self.cache).exists())  # (never chosen: nothing written)
        self.talpy()
        self.assertEqual(uninstall(), "Claude Code cleans up old chats again")
        self.assertEqual(self.settings(), {"theme": "dark"})
        self.assertEqual(cleanup.load_setting(self.cache)["mode"], "claude")

    def test_pending_until_every_place_has_claudes_cleanup_back(self):
        self.talpy()
        cleanup.set_mode(self.home, self.cache, (), "claude", start=False)
        before = cleanup.load_setting(self.cache)
        self.assertTrue(before["pending"])
        with mock.patch.object(cleanup, "place", wraps=cleanup.place) as placed:
            self.run_here()
        self.assertEqual(placed.call_count, 1)  # (its own note isn't a new choice: no second pass)
        after = cleanup.load_setting(self.cache)
        self.assertEqual((after["pending"], after["at"]), (False, before["at"]))


ENDED = 2 ** 22 + 7  # (no process has this number)


class OpenTests(Home):
    """A chat open in Talpy Den, or opened there within the days kept, isn't an old one."""

    def test_what_is_open_or_was_opened_lately_stays(self):
        paths = {c: self.chat(c, 40) for c in (A, B, S, K, Q, L, D)}
        self.opened({A: 5, B: 35, "lab|" + L: 35})
        self.open_now(S, days=60)                                            # (asleep for long, and still open)
        self.open_now(K, days=3, pid=ENDED, was={Q: 10, D: 50, "acp:pi-acp|x": 1})   # (open as its process ended)
        self.open_now(L, days=35, pid=ENDED + 1)
        self.talpy()
        seen = cleanup.status(self.home, self.cache, now=self.now)["preview"]
        r = self.run_here()
        self.assertEqual({c for c, p in paths.items() if p.exists()}, {A, S, K, Q})
        self.assertEqual((seen["chats"], r["chats"], r["keptChats"]), (3, 3, 4))
        self.assertEqual(td.opened_on(self.cache, "lab"), {L: int((self.now - 35 * DAY) * 1000)})

    def test_a_chat_is_the_same_whichever_machine_its_kept_for(self):
        """(a container or a host may have this computer's chats, and this one a host's)"""
        import remote
        paths = [self.chat(c, 40) for c in (A, B, S)]
        td.change_stars(self.cache, "chats", A, "lab")
        self.opened({"docker:web|" + B: 3})
        self.talpy()
        self.assertEqual((self.run_here()["chats"], [p.exists() for p in paths]), (1, [True, True, False]))
        with mock.patch.object(remote, "host_answer", return_value={"ok": True}) as asked:
            cleanup.on_host("box", self.cache, "talpy", 30)
        args = asked.call_args[0][1]
        self.assertEqual((args[args.index("--keep-chats") + 1], list(json.loads(args[-1])["opened"])), (A, [B]))

    def test_one_opened_while_it_goes_stays(self):
        paths = [self.chat(c, 40) for c in (A, B, S)]
        self.talpy()
        remove = cleanup.remove

        def going(path):
            if path.endswith(".jsonl"):
                self.open_now(*[c for c in (A, B, S) if not path.endswith(c + ".jsonl")])
            return remove(path)
        with mock.patch.object(cleanup, "LOOK_AGAIN_S", 60), mock.patch.object(cleanup, "remove", going):
            self.assertEqual(self.run_here()["chats"], 1)
        self.assertEqual(sum(p.exists() for p in paths), 2)

    @unittest.skipIf(os.geteuid() == 0, "root reads all")
    def test_nothing_goes_while_it_cant_be_read(self):
        old, state = self.chat(A, 40), td.state_dir(self.cache)
        self.talpy()
        self.open_now(pid=ENDED)
        for path, spoil in ((state / td.OPENED, "{"), (state / td.OPEN_CHATS / "1.json", ""), (state / td.OPEN_CHATS, None),
                            (state / td.KEPT_NOTES_DIR, None)):
            if spoil is None:
                path.mkdir(exist_ok=True)
                path.chmod(0)
            else:
                path.write_text(spoil)
            r = self.run_here()
            self.assertEqual((r["ok"], r["chats"], old.exists()), (False, 0, True), path)
            self.assertIn(str(path), r["errors"][0])
            path.chmod(0o755) if spoil is None else path.unlink()
        self.assertEqual(self.run_here()["chats"], 1)


    def test_a_note_an_ended_process_couldnt_write_counts_as_long_as_what_it_had_open(self):
        old, note = self.chat(A, 80), td.state_dir(self.cache) / td.OPEN_CHATS / ("%d-ab.json" % ENDED)
        note.parent.mkdir(parents=True)
        note.write_text("")
        for limit, days, pid, goes in ((30, 20, ENDED, False), (30, 40, os.getpid(), False), (365, 29, ENDED, False), (365, 40, ENDED, True), (30, 40, ENDED, True)):
            self.talpy(limit)
            note = note.rename(note.with_name("%d-ab.json" % pid)) or note.with_name("%d-ab.json" % pid)
            aged(note, days, self.now)
            r = self.run_here()
            self.assertEqual((r["ok"], old.exists()), (goes, not goes or limit == 365), (days, pid))
            self.assertTrue(goes or r["errors"][0].endswith("The file is empty: if Talpy Den isn't running, you can delete it"), r)
        self.talpy(365)
        note.write_text('{"open": ["%s"]' % A)   # (cut off, not empty: it says something, whatever it is)
        aged(note, 40, self.now)
        self.assertIs(self.run_here()["ok"], False)


class OneGuardTests(unittest.TestCase):
    def test_nothing_goes_beside_the_guard(self):
        """Whatever deletes a chat, or what's a chat's, is Guard.delete, which asks right before whether it may go. A new
        way to delete belongs there too, not in this list."""
        import ast
        words = {"remove", "unlink", "rmtree", "rmdir", "removedirs", "move_to_trash", "by_command", "rename", "replace", "truncate", "move"}
        found = set()

        def look(name, node, where):
            for child in ast.iter_child_nodes(node):
                inside = where + [child.name] if isinstance(child, (ast.FunctionDef, ast.ClassDef)) else where
                called = child.func if isinstance(child, ast.Call) else None
                of = getattr(called, "value", None)
                word = getattr(called, "attr", None) or getattr(called, "id", None)
                whose = getattr(of, "id", "")
                if word in words and not (word == "replace" and whose != "os") or word == "delete" and whose != "guard" \
                        or word in ("run", "Popen", "call", "system") and whose in ("subprocess", "os"):
                    found.add((name, ".".join(inside), word))
                look(name, child, inside)
        for name in ("cleanup.py", "stores.py"):
            look(name, ast.parse((CODE / name).read_text()), [])
        self.assertEqual(found, {
            ("cleanup.py", "Guard.delete", "remove"), ("cleanup.py", "Guard.delete", "by_command"), ("cleanup.py", "Guard.delete", "move_to_trash"),
            ("cleanup.py", "Guard.delete", "unlink"), ("cleanup.py", "remove", "rmtree"), ("cleanup.py", "remove", "unlink"),
            ("stores.py", "by_command", "run"),
            # (a folder that's empty; settings files Talpy Den made; its own setting; its notes, a computer's that's a year old too)
            ("cleanup.py", "sweep_chats", "rmdir"), ("cleanup.py", "sweep_shared", "rmdir"), ("cleanup.py", "put_back", "unlink"),
            ("cleanup.py", "let_gemini_clean", "unlink"), ("cleanup.py", "limit_apart", "replace"), ("cleanup.py", "save_gemini", "unlink"),
            ("cleanup.py", "place", "unlink"),
            # (what runs, and Codex's version)
            ("stores.py", "processes", "run"), ("stores.py", "codex_problem", "run")})


class LongestTests(Home):
    """A daily run on a machine goes by the longest choice for it: the asking computer's, its own, another computer's."""

    def daily(self, days=30, **more):
        r = cleanup.place(self.home, self.cache, td.discover_profiles(self.home), "talpy", days, (), (), self.now, **more)
        return r["chats"], r.get("longer")

    def note(self, days, every=True, by="a", old=0, chats=(), **more):
        td.note_kept(self.cache, json.dumps(dict({"by": by * 32, "at": int(time.time() * 1000), "chats": list(chats), "plans": [], "days": days, "every": every}, **more)))
        aged(td.state_dir(self.cache) / td.KEPT_NOTES_DIR / (by * 32 + ".json"), old, self.now)

    def test_whose_choice_counts(self):
        self.chat(A, 40)
        self.talpy(90)                                             # (this machine's own, for Claude's chats alone)
        there, all_of_them = {"days": 90, "by": "there"}, {"days": cleanup.FOREVER, "by": "another"}
        self.assertEqual(self.daily(), (0, there))
        self.assertEqual(self.daily(dry=True), (1, None))          # (what a choice of 30 days would do here)
        guard = lambda: cleanup.Guard(self.home, self.cache, 30, self.now, daily=True, every=True)  # noqa: E731
        self.assertEqual(cleanup.others(guard()).get("longer"), None)
        self.note(cleanup.FOREVER)
        self.assertEqual([self.daily(), self.daily(dry=True)], [(0, all_of_them)] * 2)
        self.assertEqual(cleanup.others(guard())["longer"], all_of_them)
        self.note(cleanup.FOREVER, every=False)
        self.assertEqual((self.daily()[1], cleanup.others(guard()).get("longer")), (all_of_them, None))
        self.note(7)
        self.assertEqual(self.daily(), (0, there))
        self.assertEqual(self.daily(once=True), (1, None))         # (Delete Old Chats... goes by its question)

    def test_a_computers_newest_note_counts_for_a_year(self):
        self.chat(A, 40)
        forever = {"days": cleanup.FOREVER, "by": "another"}
        for days in (31, 33, 364):
            self.note(cleanup.FOREVER, name="build-server", computer="c" * 32, old=days)
            since = {} if days == 31 else {"since": int((self.now - days * DAY) * 1000)}   # (it's off, or was sold)
            self.assertEqual(self.daily(dry=True), (0, dict(forever, name="build-server", **since)))
        self.note(cleanup.FOREVER, old=366)
        self.assertEqual(self.daily(dry=True), (1, None))
        self.note(cleanup.FOREVER, name="[x](http://x)", computer="d")
        self.assertEqual(self.daily(dry=True), (0, forever))               # (neither is one)
        # one machine under two names of a computer's: what it says under the newer one
        self.note(cleanup.FOREVER, computer="c" * 32, old=20)
        self.note(7, by="b", computer="c" * 32, old=10)
        self.assertEqual(self.daily(dry=True), (1, None))
        self.note(cleanup.FOREVER, chats=[A], computer="c" * 32, old=20)
        self.assertEqual(self.daily(dry=True), (0, None))                  # (starred, as far as is known)

    def test_a_note_of_this_computers_own_keeps_nothing_for_longer(self):
        """(as a container that shares the home folder has it)"""
        import remote
        self.chat(A, 40)
        self.talpy(cleanup.FOREVER)
        self.assertTrue(td.note_kept(self.cache, remote.cleanup_note("docker:box")))
        self.talpy(30)
        self.assertEqual(self.daily(dry=True), (1, None))
        # nor does its id alone make a note its own: a computer set up with a copy of its home folder has it too. Nor its
        # machine alone: another user's
        self.talpy(cleanup.FOREVER)
        own = td.state_dir(self.cache) / td.COMPUTER_ID
        had, _text = own.read_text(), own.write_text("e" * 32)
        theirs = json.loads(remote.cleanup_note("docker:box"))
        own.write_text(had)
        self.assertNotIn(td.computer_word(self.cache), ("", theirs["computer"]))
        with mock.patch.object(td, "machine_id", return_value="another"):
            self.assertTrue(td.note_kept(self.cache, remote.cleanup_note("docker:box")))
        self.talpy(30)
        self.assertEqual(self.daily(), (0, {"days": cleanup.FOREVER, "by": "another", "name": os.uname().nodename}))
        self.assertTrue(td.note_kept(self.cache, remote.cleanup_note("docker:box")))   # (and doesn't replace that one's)
        self.assertEqual(self.daily()[0], 0)

    def test_which_computer_this_is(self):
        ids = [self.home / "machine-id", self.home / "dbus-id"]
        self.assertEqual(td.machine_id(ids), os.uname().nodename)
        ids[1].write_text("b" * 32 + "\n")
        ids[0].write_text("uninitialized\n")
        self.assertEqual(td.machine_id(ids), "b" * 32)
        ids[0].write_text("a" * 32 + "\n")
        self.assertEqual(td.machine_id(ids), "a" * 32)

    def test_what_a_note_says_of_the_choice(self):
        import remote
        self.assertEqual(remote.cleanup_note("lab"), "")
        self.talpy(cleanup.FOREVER)
        note = json.loads(remote.cleanup_note("lab"))              # (nothing starred: the choice alone is worth a note)
        self.assertEqual((note["days"], note["every"], note["name"]), (cleanup.FOREVER, False, os.uname().nodename))
        remote.cleanup_noted("lab", json.dumps(note))
        self.assertEqual(remote.note_for("lab"), ("", True))
        with mock.patch.object(os, "uname", return_value=mock.Mock(nodename="renamed")):
            self.assertEqual(json.loads(remote.note_for("lab")[0])["name"], "renamed")
        self.talpy(30)
        self.assertEqual(json.loads(remote.cleanup_note("lab"))["days"], 30)
        cleanup.set_mode(self.home, self.cache, (), "claude", start=False)
        self.assertEqual(json.loads(remote.cleanup_note("lab"))["days"], 0)
        # (each machine is told what's kept of any: a container may have this computer's chats)
        td.change_stars(self.cache, "chats", A)
        td.change_stars(self.cache, "chats", B, "web")
        self.opened({S: 1})
        note = json.loads(remote.cleanup_note("lab"))
        self.assertEqual((note["chats"], list(note["opened"])), ([A, B], [S]))
        cleanup.setting_path(self.cache).write_text("{")
        self.assertEqual(remote.cleanup_note("lab"), "", "nor one that says nothing's chosen")


class OlderCopyTests(Home):
    def test_an_older_copy_beside_this_one_reads_a_limit_as_keep_all(self):
        self.talpy(30)
        path = cleanup.setting_path(self.cache)
        said = json.loads(path.read_text())
        self.assertEqual((said["mode"], said["days"], cleanup.load_setting(self.cache)["days"]), ("talpy", cleanup.FOREVER, 30))
        # chosen in that copy, or before this version: it counts as it is, and that copy's own runs end
        for days in (45, cleanup.FOREVER):
            path.write_text(json.dumps({"mode": "talpy", "days": days, "pending": False, "at": 5}))
            aged(path, 2, self.now)
            at = os.stat(str(path)).st_mtime_ns
            self.assertEqual(cleanup.load_setting(self.cache)["days"], days)
            with mock.patch("sys.stdout", io.StringIO()) as out:
                cleanup.main(["--setting"])
            self.assertEqual((json.loads(out.getvalue())["days"], cleanup.load_setting(self.cache)["at"]), (days, 5))
            self.assertEqual((json.loads(path.read_text())["days"], os.stat(str(path)).st_mtime_ns), (cleanup.FOREVER, at))
        # (a copy that keeps the key it doesn't know: its own days)
        self.assertEqual([td.cleanup_days(d) for d in ({"days": 7, "limit": 90}, {"days": 3649, "limit": 90}, {"days": 3649, "limit": "x"}, {"days": True})],
                         [7, 90, None, None])


class StopTests(Home):
    """A run stops once a later choice keeps chats longer."""

    def changing(self, choose, days=30, once=False):
        """How many of four old chats went, with choose() called as the first one goes."""
        (self.work / "projects/-w").mkdir(exist_ok=True)   # (it goes with its last chat)
        paths = [self.chat(c, 400) for c in (A, B, S, K)]
        self.talpy(days)
        remove, left = cleanup.remove, [choose]

        def going(path):
            if path.endswith(".jsonl") and left:
                left.pop()()
            return remove(path)
        with mock.patch.object(cleanup, "LOOK_AGAIN_S", 60), mock.patch.object(cleanup, "remove", going):
            r = cleanup.delete_once(self.home, self.cache, td.discover_profiles(self.home), 90) if once else self.run_here()
        return sum(not p.exists() for p in paths), r

    def test_what_stops_it(self):
        self.assertEqual(self.changing(lambda: self.talpy(cleanup.FOREVER))[0], 1)
        self.assertEqual(self.changing(lambda: self.talpy(700))[0], 1)
        self.assertEqual(self.changing(lambda: cleanup.set_mode(self.home, self.cache, (), "claude", start=False))[0], 1)
        gone, r = self.changing(lambda: self.talpy(7))
        self.assertEqual((gone, r["ok"], r["chats"], r["days"]), (4, True, 4, 7))   # (a shorter one doesn't)
        gone, r = self.changing(lambda: self.talpy(200))   # (what the round of before deleted is told with this one's)
        self.assertEqual((gone, r["ok"], r["chats"], r["days"]), (4, True, 4, 200))
        gone, r = self.changing(lambda: (td.state_dir(self.cache) / td.CLEANUP_SETTING_FILE).write_text(""))
        self.assertEqual((gone, r["ok"]), (1, False))
        self.assertIn("can't be read", r["message"])

    def test_delete_old_chats_goes_by_what_is_chosen_while_it_goes(self):
        self.assertEqual(self.changing(lambda: None, days=cleanup.FOREVER, once=True)[0], 4)
        gone, r = self.changing(lambda: self.talpy(cleanup.FOREVER), days=cleanup.FOREVER, once=True)
        self.assertEqual((gone, r["ok"], r["chats"]), (1, False, 1))
        self.assertIn("setting was changed", r["errors"][0])

    def test_a_host_is_asked_a_part_at_a_time_and_not_once_its_changed(self):
        import remote
        self.talpy()
        part = {"ok": True, "chats": 2, "bytes": 5, "errors": [], "raised": True, "more": True, "goneChats": [A]}
        more = [dict(part), dict(part, goneChats=[B], more=False)]
        with mock.patch.object(remote, "host_answer", side_effect=more):
            r = cleanup.on_host("lab", self.cache, "talpy", 30)
        self.assertEqual((r["chats"], r["bytes"], r["goneChats"], "more" in r), (4, 10, [A, B], False))
        asked = []

        def ask(host, *_a, **_k):
            asked.append(host)
            self.talpy(cleanup.FOREVER) if len(asked) == 1 else None
            return dict(part, more=len(asked) == 1)
        with mock.patch.object(cleanup, "hosts_to_visit", side_effect=[["box", "lab"], []]), mock.patch.object(remote, "host_answer", ask):
            runs = cleanup.run(self.home, self.cache, now=self.now)["runs"]
        self.assertEqual((asked, runs["box"]["chats"], "lab" in runs), (["box"], 2, False))

    def test_a_part_ends_after_a_while(self):
        paths = [self.chat(c, 40) for c in (A, B, S)]
        with mock.patch.object(cleanup, "PART_S", -1):
            r = cleanup.place(self.home, self.cache, td.discover_profiles(self.home), "talpy", 30, (), (), self.now, part=True)
        self.assertEqual((r["ok"], r.get("more"), all(p.exists() for p in paths)), (True, True, True))
        r = cleanup.place(self.home, self.cache, td.discover_profiles(self.home), "talpy", 30, (), (), self.now, part=True)
        self.assertEqual((r["chats"], "more" in r), (3, False))

    def test_a_chat_goes_from_every_account_in_one_part(self):
        paths = [(self.chat(c, 40), self.home / ".claude-personal/projects/-w" / (c + ".jsonl")) for c in (A, B)]
        for work, personal in reversed(paths):  # (listed in another order there, where that's the order they came in)
            os.link(str(work), str(personal))
        delete = cleanup.Guard.delete

        def ending(guard, *args, **more):
            why = delete(guard, *args, **more)
            guard.end = guard.end if why else 1e-9
            return why
        with mock.patch.object(cleanup.Guard, "delete", ending):
            r = cleanup.place(self.home, self.cache, td.discover_profiles(self.home), "talpy", 30, (), (), self.now, part=True)
        self.assertEqual((r["chats"], r["more"]), (1, True))
        self.assertEqual(sorted((a.exists(), b.exists()) for a, b in paths), [(False, False), (True, True)])

    def test_a_setting_that_cant_be_read_changes_nothing(self):
        old = self.chat(A, 40)
        self.talpy()
        path = cleanup.setting_path(self.cache)
        for text in ("", "[]", '{"mode": "later"}', '{"mode": "talpy", "days": "30"}'):
            path.write_text(text)
            r = cleanup.run(self.home, self.cache, now=self.now)
            self.assertEqual((r["ok"], old.exists()), (False, True), text)
            self.assertIn("cleanup.json", r["runs"][""]["message"])
            self.assertEqual(json.loads(self.shared_settings.read_text())["cleanupPeriodDays"], 3650, "not put back either")
            with mock.patch("sys.stdout"):
                cleanup.main(["--asked"])
            self.assertEqual(path.read_text(), text)
            with mock.patch("sys.stdout", io.StringIO()) as said:
                cleanup.main(["--setting"])
            self.assertIs(json.loads(said.getvalue()).get("unread"), True)
            with self.assertRaisesRegex(OSError, "can't be read"):
                cleanup.still_chosen(self.cache, 30, 0)   # (Delete Old Chats… began with none set)
            with self.assertRaises(OSError):
                cleanup.others_due(self.cache, [])
        self.assertEqual(self.talpy(90)["days"], 90)   # (you can choose anew)


class DueTests(Home):
    def test_a_run_long_after_the_last_waits_a_day(self):
        """A clock that's ahead looks the same, and would make every chat old."""
        state = td.state_dir(self.cache)
        self.talpy()
        cleanup.change_setting(self.cache, lambda s: s.update(every=True))
        now = time.time()

        def due(t):
            return td.cleanup_due(self.cache, t) != 0, cleanup.others_due(self.cache, [], now=t)["due"] == [""]
        self.assertEqual([due(now), due(now + 60)], [(True, True), (False, False)])   # (chosen just now)
        ahead = now + 60 * DAY
        self.assertEqual([due(ahead), due(ahead + 3600)], [(False, False)] * 2)
        self.assertEqual([due(now + DAY + 60), due(now + 2 * DAY + 120)], [(True, True)] * 2)   # (set right again)
        later = now + 10 * DAY   # (the computer was off)
        self.assertEqual([due(later), due(later + DAY / 2), due(later + DAY), due(later + 2 * DAY)],
                         [(False, False)] * 2 + [(True, True)] * 2)
        later += 20 * DAY    # (used once a week: at the next time)
        self.assertEqual([due(later), due(later + 7 * DAY), due(later + 14 * DAY)], [(False, False), (True, True), (False, False)])
        # (a limit of a few days: a clock ahead by less makes a chat used the day before old)
        self.assertEqual([td.cleanup_by(now + ran * DAY, now, 0, 0, days) == 0 for ran, days in ((2.4, 30), (2.9, 3), (1.1, 3), (2.4, 2), (1.1, 2), (1.1, 1))],
                         [False, True, False, True, False, True])
        # one chosen while the clock was ahead isn't due at each check once it's right again
        cleanup.change_setting(self.cache, lambda s: s.update(days=31))
        data = json.loads((state / "cleanup.json").read_text())
        (state / "cleanup.json").write_text(json.dumps(dict(data, at=int((now + 90 * DAY) * 1000))))
        os.utime(str(state / "cleanup.json"), (now + 90 * DAY,) * 2)
        td.touch_own(state / td.CLEANUP_STAMP, now)
        cleanup.change_others(self.cache, lambda runs: runs.update({"": {"asked": int(now * 1000)}}))
        self.assertEqual([due(now + 60), due(now + 120)], [(False, False)] * 2)

    def test_a_run_that_didnt_wait_takes_a_day_for_gone_since_the_last(self):
        """(one that isn't late enough to wait: the clock may be ahead all the same)"""
        import remote
        self.talpy()
        cleanup.change_setting(self.cache, lambda s: s.update(every=True))
        now, state = time.time(), td.state_dir(self.cache)

        def by(t):
            due = td.cleanup_due(self.cache, t), cleanup.others_due(self.cache, [], now=t)["due"] and cleanup.load_others(self.cache)[""]["by"] / 1000
            return [round((x - now) / DAY, 2) if x else None for x in due]
        # (chosen just now; almost late; not a day after that one; the next goes on from what that one went by; weeks later,
        # and once it waited a day; the one after that)
        self.assertEqual([by(now + 60), by(now + 2.9 * DAY), by(now + 3.8 * DAY), by(now + 3.95 * DAY), by(now + 28 * DAY), by(now + 29.1 * DAY), by(now + 30.2 * DAY)],
                         [[0, 0], [1, 1], [None] * 2, [2, 2], [None] * 2, [29.1, 29.1], [30.1, 30.1]])
        # 29.5 days old, by a clock that's 2.9 days further than at the last run
        old, ahead, last = self.chat(A, 29.5), 2.9 * DAY, {"by": int((now + DAY / 4) * 1000), "asked": 5}
        with mock.patch("subprocess.Popen") as popen:
            td.start_cleanup(self.cache, (), now + DAY / 4)
        self.assertEqual(popen.call_args[0][0][-3:], ["--run", "--by", str(last["by"])])
        with mock.patch.object(cleanup.time, "time", return_value=now + ahead), mock.patch.object(cleanup, "hosts_to_visit", return_value=["lab"]), \
                mock.patch.object(remote, "host_answer", return_value={"ok": True, "raised": True}) as asked, mock.patch("sys.stdout"):
            cleanup.main(popen.call_args[0][0][3:])
            self.assertEqual(json.loads(asked.call_args[0][1][-1])["by"], last["by"])
            self.assertTrue(old.exists())
            place = [*asked.call_args[0][1][:2], "--remote", "--asker"]
            cleanup.main([*place, json.dumps({"now": (now + ahead) * 1000, "by": last["by"]})])
            self.assertTrue(old.exists())
            cleanup.change_others(self.cache, lambda runs: runs.update({"": last, "lab": last}))
            ask = lambda *more, **kw: cleanup.others_action(self.home, self.cache, "--others", "", 30, None, set(), set(), daily=True, **kw)  # noqa: E731
            ask(host="lab")
            self.assertEqual(json.loads(asked.call_args[0][1][-1])["by"], last["by"])
            with mock.patch.object(cleanup, "others", side_effect=lambda guard: {"now": guard.now}):
                self.assertEqual([round((ask(**kw)["now"] - now) / DAY, 2) for kw in ({}, {"remote_run": True, "by": last["by"]}, {"remote_run": True})],
                                 [0.25, 0.25, 2.9])
            cleanup.others_ran(self.cache, "", "{}")
            self.assertEqual({k: v for k, v in cleanup.load_others(self.cache)[""].items() if k != "at"}, last)
            cleanup.main([*place, json.dumps({"now": (now + ahead) * 1000})])
        self.assertFalse(old.exists())

    def test_a_host_whose_clock_is_off_deletes_nothing(self):
        now = round(self.now)   # (whole seconds, so 23 hours are 23 hours)
        self.assertEqual([cleanup.clock_off({"now": (now - h * 3600) * 1000}, now)[:32] for h in (0, 0.9, -0.9, 1.1, -23, 49)],
                         ["", "", "", "The clock there is 1 hour ahead ", "The clock there is 23 hours behi", "The clock there is 2 days ahead "])
        old, note = self.chat(A, 40), td.state_dir(self.cache) / td.KEPT_NOTES_DIR / ("a" * 32 + ".json")
        note.parent.mkdir(parents=True)
        note.write_text("{}")
        os.utime(str(note), (self.now - 400 * DAY,) * 2)   # (too old to count, by that clock)
        r = cleanup.place(self.home, self.cache, td.discover_profiles(self.home), "talpy", 30, (), (), self.now,
                          off=cleanup.clock_off({"now": (self.now - 60 * DAY) * 1000}, self.now))
        self.assertEqual((r["ok"], r["chats"], old.exists(), note.exists()), (False, 0, True, True))
        self.assertIn("60 days ahead", r["errors"][0])
        told = cleanup.stored(self.home, self.cache, td.discover_profiles(self.home), (30,), now=self.now, off="why")
        self.assertEqual((told["off"], told["rows"][0]["chats"] + told["rows"][1]["chats"], told["unused"][0]["chats"]), ("why", 1, 0))

    def test_due_once_a_day_and_when_the_setting_changes(self):
        stamp = td.state_dir(self.cache) / td.CLEANUP_STAMP
        self.assertFalse(td.cleanup_due(self.cache, time.time()))  # (never set: Claude Code's own cleanup)
        self.talpy()
        now = time.time()  # (as the status check asks: after the setting was written)
        self.assertTrue(td.cleanup_due(self.cache, now))
        self.assertFalse(td.cleanup_due(self.cache, now + 60))
        self.assertTrue(td.cleanup_due(self.cache, now + DAY + 1))
        os.utime(str(stamp), (now - 10, now - 10))
        os.utime(str(cleanup.setting_path(self.cache)), (now, now))
        self.assertTrue(td.cleanup_due(self.cache, now))  # (the setting changed since)
        cleanup.set_mode(self.home, self.cache, (), "claude", start=False)
        now = time.time()
        self.assertTrue(td.cleanup_due(self.cache, now))  # (pending: put back on the hosts too)
        cleanup.change_setting(self.cache, lambda s: s.update(pending=False))
        now = time.time()
        self.assertFalse(td.cleanup_due(self.cache, now))
        self.assertFalse(td.cleanup_due(self.cache, now + DAY + 1))

    def test_one_copy_starts_it_without_waiting(self):
        self.talpy()
        with mock.patch.object(td, "start_cleanup") as start, mock.patch.object(td, "collect", return_value={
                "ok": True, "groups": [], "errors": []}), mock.patch.object(td, "add_vscode"), \
                mock.patch.object(td, "refresh_hooks"), mock.patch.object(td, "upgrade_hook_settings"), \
                mock.patch("sys.stdout"):
            td.main(["--recent", "0"])  # (a copy that doesn't notify: not this one)
            start.assert_not_called()
            td.main(["--cleanup-check"])
            self.assertEqual(start.call_count, 1)
            td.main(["--cleanup-check"])  # (not due again until tomorrow)
            self.assertEqual(start.call_count, 1)

    def test_choosing_starts_one_run_and_the_next_check_none(self):
        stamp = td.state_dir(self.cache) / td.CLEANUP_STAMP
        stamp.parent.mkdir(parents=True, exist_ok=True)
        td.note_cleanup(stamp, time.time(), time.time() - 2 * DAY)
        self.assertAlmostEqual(td.cleanup_went_by(stamp), time.time() - 2 * DAY, delta=60)
        with mock.patch("subprocess.Popen") as popen:
            cleanup.set_mode(self.home, self.cache, (), "talpy", 30)
        self.assertAlmostEqual(td.cleanup_went_by(stamp), time.time(), delta=60)   # (it goes by the clock)
        self.assertEqual(popen.call_count, 1)
        self.assertEqual(popen.call_args[0][0][-1:], ["--run"])
        self.assertFalse(td.cleanup_due(self.cache, time.time()))  # (the stamp went with the start)

    def test_the_daily_run_waits_for_the_one_going_on(self):
        with mock.patch.object(cleanup, "run", return_value={}) as ran, mock.patch("sys.stdout"):
            cleanup.main(["--run"])
        self.assertTrue(ran.call_args[1]["wait"])

    def test_the_run_is_one_at_a_time(self):
        self.talpy()
        with open(str(td.state_dir(self.cache) / "cleanup.lock"), "a") as held:
            import fcntl
            fcntl.flock(held, fcntl.LOCK_EX)
            self.assertEqual(cleanup.run(self.home, self.cache)["message"], "A cleanup is running already")


class HostsTests(Home):
    def test_the_hosts_a_run_goes_to(self):
        answers = td.host_answers(self.cache)
        answers.mkdir()
        for host, days in (("lab", 0.2), ("old-box", 3), ("docker:web", 0.1)):
            (answers / (host + ".json")).write_text(json.dumps({"answer": {"ok": True, "result": {"groups": []}}}))
            aged(answers / (host + ".json"), days, self.now)
        for host, text in (("never-shown", "{}"), ("cut-off", '{"answer": {"ok'), ("empty", "")):
            (answers / (host + ".json")).write_text(text)  # (a file's name alone sends the cleanup nowhere)
        self.assertEqual(cleanup.hosts_to_visit(self.cache, "talpy", self.now), ["docker:web", "lab"])
        # (Claude Code's cleanup: those with chats shared between their accounts, for their store)
        (answers / "lab.json").write_text(json.dumps({"answer": {"ok": True, "result": {"sharedStore": True}}}))
        aged(answers / "lab.json", 0.2, self.now)
        self.assertEqual(cleanup.hosts_to_visit(self.cache, "claude", self.now), ["lab"])
        aged(answers / "lab.json", 3, self.now)
        cleanup.save_raised_hosts(self.cache, {"old-box"})  # (in the state folder: a cache cleared keeps it)
        self.assertEqual(cleanup.hosts_to_visit(self.cache, "claude", self.now), ["old-box"])

    def test_nothing_goes_while_what_you_keep_cant_be_read(self):
        import remote
        self.talpy()
        root = self.home / ".claude/projects/-w"
        root.mkdir(parents=True, exist_ok=True)
        old = root / (A + ".jsonl")
        old.write_text("{}\n")
        aged(old, 200, self.now)
        td.change_stars(self.cache, "chats", A)
        for name in ("stars.json", "keep.json", "hidden.json"):
            path = td.state_dir(self.cache) / name
            before = path.read_bytes() if path.exists() else None
            path.write_text('{"cha')
            with mock.patch.object(cleanup, "hosts_to_visit", return_value=["lab"]), \
                    mock.patch.object(remote, "host_answer", side_effect=AssertionError("asked")):
                runs = cleanup.run(self.home, self.cache, now=self.now)["runs"]
            self.assertIn("can't be read", runs[""]["message"])
            self.assertFalse(runs[""]["ok"])
            self.assertTrue(old.exists())
            self.assertIn("can't be read", json.dumps(cleanup.status(self.home, self.cache, now=self.now)["preview"]))
            self.assertEqual(remote.cleanup_note("lab"), "", "nor is a note that says you keep nothing sent")
            path.unlink() if before is None else path.write_bytes(before)
        self.assertEqual(cleanup.run(self.home, self.cache, now=self.now)["runs"][""]["ok"], True)
        self.assertTrue(old.exists(), "starred")

    def test_a_hosts_stars_go_with_its_run(self):
        import remote
        td.change_stars(self.cache, "chats", A, "lab")
        td.change_stars(self.cache, "plans", "my-plan", "lab")
        td.change_stars(self.cache, "chats", B)  # (this computer's)
        with mock.patch.object(remote, "host_answer", return_value={"ok": True}) as asked:
            cleanup.on_host("lab", self.cache, "talpy", 21)
        host, args = asked.call_args[0][:2]
        self.assertEqual((host, args[:-3]), ("lab", ["--place", "21", "--keep-chats", A + "," + B, "--keep-plans", "my-plan", "--cleanup-note"]))
        note = json.loads(args[-3])   # (what stays there for the other computers' runs)
        self.assertEqual((note["chats"], note["plans"]), ([A, B], ["my-plan"]))
        self.assertEqual((args[-2], json.loads(args[-1])["opened"]), ("--asker", {}))
        self.assertEqual(asked.call_args[1], {"name": "cleanup.py", "also": ("accounts.py", "sharing.py", "stores.py"), "timeout": 600})

    def test_a_hosts_deleted_chats_take_their_bookmarks_kept_here_along(self):
        import remote
        self.talpy()
        td.change_stars(self.cache, "chats", A, "lab")
        for chat, host in ((A, "lab"), (B, "lab"), (B, ""), (B, "docker:web")):
            td.change_bookmark(self.cache, chat, host, "msg_1", True, "you", 1000, "a message")
        answer = {"ok": True, "chats": 1, "goneChats": [B, "../" + A, 7]}
        with mock.patch.object(cleanup, "hosts_to_visit", return_value=["lab"]), \
                mock.patch.object(remote, "host_answer", return_value=answer) as asked:
            runs = cleanup.run(self.home, self.cache, now=self.now)["runs"]
        self.assertEqual(asked.call_args[0][1][:4], ["--place", "30", "--keep-chats", A])   # (a bookmark keeps nothing)
        self.assertEqual(td.load_bookmarks(self.cache, B, "lab"), ([], 0))
        self.assertEqual([len(td.load_bookmarks(self.cache, c, h)[0]) for c, h in ((A, "lab"), (B, ""), (B, "docker:web"))],
                         [1, 1, 1])
        self.assertNotIn("goneChats", runs["lab"])

    def test_a_host_out_of_reach_keeps_what_it_did_before(self):
        import remote
        self.talpy()
        before = {"lab": {"ok": True, "at": 1, "chats": 3, "raised": True}}
        td.write_json_atomic(self.cache / cleanup.RUNS_FILE, before)
        with mock.patch.object(cleanup, "hosts_to_visit", return_value=["lab"]), \
                mock.patch.object(remote, "host_answer", return_value={"ok": False, "reached": False, "message": "down"}):
            runs = cleanup.run(self.home, self.cache, now=self.now)["runs"]
        self.assertEqual((runs["lab"]["ok"], runs["lab"]["chats"], runs["lab"]["raised"], runs["lab"]["message"]),
                         (False, 3, True, "down"))
        self.assertEqual(cleanup.raised_hosts(self.cache), {"lab"})  # (noted before it was asked)
        cleanup.set_mode(self.home, self.cache, (), "claude", start=False)
        with mock.patch.object(remote, "host_answer", return_value={"ok": True, "raised": False}) as asked:
            cleanup.run(self.home, self.cache, now=self.now)
        self.assertEqual(asked.call_args[0][1][:2], ["--place", "claude"])
        self.assertEqual(cleanup.raised_hosts(self.cache), set())
        self.assertFalse(cleanup.load_setting(self.cache)["pending"])


class OthersTests(Home):
    """What other computers keep of this one's chats and plans (their notes, talpy_den.note_kept)."""

    def note(self, by, chats=(), plans=(), at=1000):
        return td.note_kept(self.cache, json.dumps({"by": by * 32, "at": at, "chats": list(chats), "plans": list(plans)}))

    def test_what_any_computer_keeps_stays_whoever_cleans(self):
        # (this one is another's SSH host too: its own stars, and the notes two others left)
        own, one, other, old = self.chat(S, 40), self.chat(K, 40), self.chat(Q, 40), self.chat(A, 40)
        plans = [self.thing("plans/%s.md" % s, 40) for s in ("own", "theirs", "old")]
        td.change_stars(self.cache, "chats", S)
        td.change_stars(self.cache, "plans", "own")
        self.assertTrue(self.note("a", [K]) and self.note("b", [Q], ["theirs"]))
        for asked in ("a computer that keeps nothing", "this one"):
            keep = cleanup.kept_here(self.cache) if asked == "this one" else ((), ())
            found = [cleanup.place(self.home, self.cache, td.discover_profiles(self.home), "talpy", 30, *keep, self.now, dry=dry)
                     for dry in (True, False)]
            gone = (1, 1) if asked != "this one" else (0, 0)
            self.assertEqual([(r["chats"], r["plans"], r["keptChats"], r["keptPlans"]) for r in found], [gone + (3, 2)] * 2)
        self.assertEqual([p.exists() for p in (own, one, other, old, *plans)], [True, True, True, False, True, True, False])

    def test_a_note_is_replaced_goes_empty_or_after_a_year(self):
        folder = td.state_dir(self.cache) / td.KEPT_NOTES_DIR
        self.note("a", [K])
        self.assertTrue(self.note("a", [Q], at=900))   # (a check that began before: what came since stays)
        self.assertEqual(cleanup.kept_by_all(self.cache, self.now), ({K}, set()))
        self.note("a", [Q], at=2000)
        self.assertEqual(cleanup.kept_by_all(self.cache, self.now), ({Q}, set()))
        self.note("b", [K])
        self.note("a", at=3000)
        self.assertEqual(os.listdir(str(folder)), ["b" * 32 + ".json"])
        aged(folder / ("b" * 32 + ".json"), 366, self.now)
        self.assertEqual(cleanup.kept_by_all(self.cache, self.now), (set(), set()))
        self.talpy()
        self.run_here()
        self.assertEqual(os.listdir(str(folder)), [])
        for bad in ("{", "[]", '{"by": "../x", "at": 1, "chats": [], "plans": []}', '{"by": "%s", "at": 1}' % ("a" * 32)):
            self.assertFalse(td.note_kept(self.cache, bad), bad)

    def test_a_note_that_cant_be_read_deletes_nothing(self):
        old = self.chat(A, 40)
        self.note("a", [K])
        (td.state_dir(self.cache) / td.KEPT_NOTES_DIR / ("a" * 32 + ".json")).write_text("")
        self.talpy()
        r = self.run_here()
        self.assertEqual((r["ok"], r["chats"], old.exists()), (False, 0, True))
        self.assertIn("can't be read", r["errors"][0])
        self.assertFalse(td.note_there(self.cache, "a" * 32), "sent anew")


from test_remote import FakeSSH  # noqa: E402  (a stand-in ssh: runs the command here, in a made-up home)


class OverSSHTests(FakeSSH):
    """cleanup.py on a host: on python3's stdin there, after talpy_den.py and accounts.py."""

    def setUp(self):
        super().setUp()
        there = dated_there()
        there.start()
        self.addCleanup(there.stop)

    def test_a_hosts_old_chats_go_its_starred_ones_stay_and_claudes_comes_back(self):
        now = time.time()
        folder = self.fake_home / ".claude/projects/-p"
        old, starred, marked = folder / (A + ".jsonl"), folder / (S + ".jsonl"), folder / (B + ".jsonl")
        for path in (old, starred, marked):
            path.write_text(json.dumps({"type": "user", "entrypoint": "cli"}) + "\n")
            aged(path, 40, now)
        plan = self.fake_home / ".claude/plans/old-plan.md"
        plan.parent.mkdir()
        plan.write_text("# Old\n")
        aged(plan, 40, now)
        here = td.cache_dir(Path.home())
        td.change_stars(here, "chats", S, "lab")
        td.change_bookmark(here, B, "lab", "msg_1", True, "claude", 1000, "kept here, for the host's chat")
        r = cleanup.on_host("lab", here, "talpy", 30)
        self.assertTrue(r["ok"], r)
        self.assertEqual((r["chats"], r["plans"], r["keptChats"], r["raised"]), (2, 1, 1, True))
        self.assertEqual(r["goneChats"], sorted([A, B]))   # (the run here forgets their bookmarks: HostsTests)
        self.assertFalse(old.exists())
        self.assertTrue(starred.exists())
        self.assertFalse(marked.exists())
        self.assertTrue((self.fake_home / ".local/share/Trash/files/old-plan.md").exists())
        settings = self.fake_home / ".claude/settings.json"
        self.assertEqual(json.loads(settings.read_text()), {"cleanupPeriodDays": 3650})
        r = cleanup.on_host("lab", here, "claude", 30)
        self.assertEqual((r["ok"], r["raised"]), (True, False))
        self.assertFalse(settings.exists())  # (Talpy Den had made it: it goes again)

    def test_what_one_computer_starred_there_stays_when_another_cleans(self):
        import remote
        now = time.time()
        first, other = self.fake_home / ".claude/projects/-p" / (S + ".jsonl"), self.fake_home / ".claude/projects/-p" / (A + ".jsonl")
        for path in (first, other):
            path.write_text(json.dumps({"type": "user", "entrypoint": "cli"}) + "\n")
            aged(path, 40, now)
        notes = self.fake_home / ".local/state/talpy-den" / td.KEPT_NOTES_DIR
        here = td.cache_dir(Path.home())
        said = lambda: [a for a in [self.log.read_text().splitlines()[-1]] if a] and os.listdir(str(notes)) if notes.exists() else []
        self.assertTrue(remote.status("lab", tokens=False)["ok"])
        self.assertEqual(said(), [])   # (nothing kept there: nothing said)
        td.change_stars(here, "chats", S, "lab")
        with mock.patch.object(remote, "with_texts", wraps=remote.with_texts) as sent:
            out = [remote.status("lab", tokens=False) for _ in range(2)]
        self.assertEqual(["--cleanup-note" in c[0][1] for c in sent.call_args_list], [True, False])   # (once: it has it)
        self.assertNotIn("cleanupNoted", out[0]["result"])
        self.assertEqual(len(said()), 1)
        self.assertNotIn("lab", said()[0] + (notes / said()[0]).read_text())
        # another computer, which starred nothing there, cleans up
        os.environ["XDG_CACHE_HOME"] = str(Path(self.tmp.name) / "other-computer/.cache")
        r = cleanup.on_host("lab", td.cache_dir(Path.home()), "talpy", 30)
        self.assertEqual((r["ok"], r["chats"], r["keptChats"], first.exists(), other.exists()), (True, 1, 1, True, False), r)
        # not starred any more: the next check says so, and it goes
        os.environ["XDG_CACHE_HOME"] = self.env["XDG_CACHE_HOME"]
        td.change_stars(here, "chats", S, "lab", on=False)
        self.assertTrue(remote.status("lab", tokens=False)["ok"])
        self.assertEqual(said(), [])
        # opened from here lately: noted there once an hour at most, and it stays for the other computer's run as well
        state = td.state_dir(here)
        for back in (2, 1.98, 1.9, 0.2):
            td.write_json_atomic(state / td.OPENED, {"chats": {"lab|" + S: int((now - back * DAY) * 1000)}})
            with mock.patch.object(remote, "with_texts", wraps=remote.with_texts) as sent:
                self.assertTrue(remote.status("lab", tokens=False)["ok"])
            self.assertEqual("--cleanup-note" in sent.call_args[0][1], back != 1.98, back)
        # the host's notes are cleared (a container made anew): the check that finds out has the next one send it again
        for note, there in ((False, False), (True, True), (False, True)):
            if not note and not there:
                (notes / said()[0]).unlink()
            with mock.patch.object(remote, "with_texts", wraps=remote.with_texts) as sent:
                self.assertTrue(remote.status("lab", tokens=False)["ok"])
            self.assertEqual(("--cleanup-note" in sent.call_args[0][1], bool(said())), (note, there))
        os.environ["XDG_CACHE_HOME"] = str(Path(self.tmp.name) / "other-computer/.cache")
        r = cleanup.on_host("lab", td.cache_dir(Path.home()), "talpy", 30)
        self.assertEqual((r["ok"], r["chats"], first.exists()), (True, 0, True), r)


if __name__ == "__main__":
    unittest.main()
