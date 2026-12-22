"""Sharing and moving a chat between accounts (sharing.py), where Claude has
written its transcript or its plan anew since, and which account it goes on
with then."""
import claude_guard  # noqa: F401  (first: no test runs the real claude)
import json
import os
import subprocess
import time
import unittest

import test_tasks
from test_talpy_den import iso, session, write
from test_tasks import jump, limit_error, lines, prompt, sharing, td

WORK, PERSONAL, LAB = ".claude-work", ".claude-personal", ".claude-lab"


class SharedFixture(test_tasks.TaskFixture):
    """A chat of work with subagents and an undo history, two more accounts (personal, lab)."""

    CHAT = "9a8b7c6d-0000-4000-8000-0000000000aa"
    queue, cache_root = test_tasks.QueueTests.queue, test_tasks.QueueTests.cache_root

    def setUp(self):
        super().setUp()
        for d in (WORK, PERSONAL):  # (only what a test starts is open)
            for f in (self.home / d / "sessions").glob("*.json"):
                f.unlink()
        write(self.home / LAB / ".profile-name", "lab")
        write(self.home / LAB / ".claude.json", {"oauthAccount": {"accountUuid": "acct-lab", "organizationType": "claude_max"}})
        (self.home / LAB / "sessions").mkdir()
        for d in (PERSONAL, LAB):  # (the chat's folder is trusted there too)
            data = json.loads((self.home / d / ".claude.json").read_text())
            write(self.home / d / ".claude.json", dict(data, projects={str(self.folder): {"hasTrustDialogAccepted": True}}))
        self.root = sharing.store_root(self.home)
        self.said = [self.entry("fix it", 1), self.entry("and the docs", 2)]
        write(self.chat(WORK), lines(*self.said))
        write(self.folder_of(WORK) / "subagents/agent-1.jsonl", "{}\n")
        write(self.home / WORK / "file-history" / self.CHAT / "abc@v1", "old text\n")

    def entry(self, text, n, **kw):
        return prompt(text, self.now - 600 + n, uuid=f"00000000-0000-4000-8000-{n:012d}", cwd=str(self.folder),
                      sessionId=self.CHAT, **kw)

    def chat(self, profile):
        return self.home / profile / "projects/-repos-app" / f"{self.CHAT}.jsonl"

    def folder_of(self, profile):
        return self.chat(profile).with_suffix("")

    def profiles(self):
        return td.discover_profiles(self.home)

    def move(self, to, **kw):
        said = []
        target, there = sharing.give_to(self.profiles(), self.CHAT, to, self.root, home=self.home, said=said, **kw)
        self.assertIsNotNone(target, there)
        return said

    def written_anew(self, profile, *entries, at=None):
        """Claude writes the chat's file anew on one account: another file there from now on."""
        path = self.chat(profile)
        tmp = path.with_suffix(".tmp")
        tmp.write_text(lines(*entries))
        os.replace(tmp, path)
        when = self.now + 10 if at is None else at
        os.utime(path, (when, when))

    def used(self, profile, at):
        """A prompt of the chat in profile's history."""
        with open(self.home / profile / "history.jsonl", "a") as f:
            f.write(json.dumps({"display": "go", "timestamp": int(at * 1000), "sessionId": self.CHAT, "project": "/p"}) + "\n")

    def open_on(self, profile, **kw):
        write(self.home / profile / "sessions/77.json", session(self.CHAT, cwd=str(self.folder), **kw))

    def row(self, **kw):
        """(its account's label, the row) of the chat in the status: one only."""
        r = td.collect(self.home, self.cache_root(), with_tokens=False, now=kw.get("now", self.now))
        ((g, s),) = [(g, s) for g in r["groups"] for s in g["sessions"] + g["recent"] if self.CHAT in (s.get("chatId"), s["sessionId"])]
        return g["name"], s

    def trash(self):
        files = self.home / ".local/share/Trash/files"
        return sorted(p.name for p in files.iterdir()) if files.is_dir() else []


class MovedAccountTests(SharedFixture):
    """A chat you moved goes on with the account you moved it to."""

    def test_its_listed_there_before_anything_was_said_there(self):
        self.used(WORK, self.now - 60)
        self.assertEqual(self.row()[0], "work")
        self.move(PERSONAL)
        name, row = self.row()
        self.assertEqual((name, row["profile"], row["shared"]), ("personal", "personal", True))
        self.assertEqual(sorted(row["sharedOn"]), ["personal", "work"])
        # used on work again: it's back there
        self.used(WORK, time.time() + 300)
        self.assertEqual(self.row(now=time.time() + 400)[0], "work")

    def test_a_background_chat_that_finished_is_listed_there_too(self):
        write(self.home / WORK / "jobs/9a8b7c6d/state.json",
              {"state": "blocked", "tempo": "idle", "needs": "Go on?", "sessionId": self.CHAT, "name": "Fix it",
               "cwd": str(self.folder), "updatedAt": iso(self.now - 60)})
        self.used(WORK, self.now - 60)
        self.assertEqual(self.row()[0], "work")
        self.move(PERSONAL)
        self.assertEqual(self.row()[0], "personal")

    def test_a_limit_it_hit_before_isnt_the_new_accounts(self):
        write(self.chat(WORK), lines(*self.said, limit_error("You've hit your session limit", self.now - 5)))
        write(self.home / PERSONAL / "history.jsonl", "")
        self.move(PERSONAL)
        name, row = self.row()
        self.assertEqual(name, "personal")
        self.assertGreater(row["movedAt"], (self.now - 5) * 1000)

    def test_what_waits_for_it_and_keep_going_go_with_it(self):
        at = str(int((self.now + 3600) * 1000))
        self.assertTrue(self.queue("--keep-going", self.CHAT, "--profile", WORK, "--name", "Fix it")["ok"])
        self.assertTrue(self.queue("--queue-continue", self.CHAT, "--profile", WORK, "--at", at)["ok"])
        self.move(LAB)
        (kept,) = td.kept_chats(self.cache_root())
        (task,) = td.load_queue(self.cache_root())
        self.assertEqual((kept["profile"], task["profile"], task["account"]), (LAB, LAB, "lab · Max"))
        # another chat's stay as they are, and so does this one kept only there
        ok, message = jump.unshare(self.home, [], self.CHAT, PERSONAL)
        self.assertTrue(ok, message)
        self.assertEqual(td.kept_chats(self.cache_root())[0]["profile"], PERSONAL)
        self.assertEqual(td.load_queue(self.cache_root())[0]["account"], "personal · Pro")

    def test_keep_going_isnt_ended_by_keeping_it_on_another_account(self):
        self.move(PERSONAL)
        self.assertTrue(self.queue("--keep-going", self.CHAT, "--profile", PERSONAL)["ok"])
        # (kept only on work by another tool: nothing noted)
        self.chat(PERSONAL).unlink()
        groups = td.collect(self.home, self.cache_root(), with_tokens=False, now=self.now)["groups"]
        td.look_after_kept(self.home, self.cache_root(), [], groups, int(self.now * 1000))
        self.assertEqual([k["profile"] for k in td.kept_chats(self.cache_root())], [WORK])

    def test_it_follows_a_chat_you_reopened_on_another_account_by_hand(self):
        self.move(PERSONAL)
        self.assertTrue(self.queue("--keep-going", self.CHAT, "--profile", PERSONAL)["ok"])
        self.open_on(WORK, status="idle")
        groups = td.collect(self.home, self.cache_root(), with_tokens=False, now=self.now)["groups"]
        td.look_after_kept(self.home, self.cache_root(), [], groups, int(self.now * 1000))
        self.assertEqual([k["profile"] for k in td.kept_chats(self.cache_root())], [WORK])

    def test_the_account_a_message_goes_to(self):
        work = sharing.named(self.profiles(), WORK)
        goes = lambda: td.account_of(self.home, self.profiles(), self.CHAT, work).key
        self.assertEqual(goes(), WORK)
        self.move(PERSONAL)
        self.assertEqual(goes(), PERSONAL, "asked by a window that still shows it on work")
        self.open_on(LAB, status="idle")  # (reopened somewhere by hand)
        self.assertEqual(goes(), LAB)
        (self.home / LAB / "sessions/77.json").unlink()
        self.used(WORK, time.time() + 300)
        self.assertEqual(goes(), WORK)

    def test_nothing_is_noted_without_a_home(self):
        sharing.give_to(self.profiles(), self.CHAT, PERSONAL, self.root)
        self.assertEqual(td.load_moved_accounts(self.cache_root()), {})


class CopiesApartTests(SharedFixture):
    """Claude wrote a shared chat's file anew on the account it ran on: the
    others' stayed behind."""

    def setUp(self):
        super().setUp()
        self.move(PERSONAL)

    def assert_one_file(self, *profiles):
        for p in profiles[1:]:
            self.assertTrue(os.path.samefile(self.chat(profiles[0]), self.chat(p)), p)

    def test_moving_it_back_brings_the_newer_one(self):
        # (trimmed: its first entry is gone, so the older file isn't just the beginning)
        self.written_anew(PERSONAL, self.said[1], self.entry("more", 3))
        said = self.move(WORK)
        self.assertEqual(said, ["The older copy of this chat on work was replaced by the current one; it's in the Trash."])
        self.assert_one_file(WORK, PERSONAL)
        self.assertIn("more", self.chat(WORK).read_text())
        self.assertEqual(self.trash(), [f"{self.CHAT} (older copy).jsonl"])
        self.assertTrue(os.path.samefile(self.root / "-repos-app" / f"{self.CHAT}.jsonl", self.chat(WORK)), "the store's too")
        self.assertEqual((self.folder_of(WORK) / "subagents/agent-1.jsonl").read_text(), "{}\n")
        self.assertEqual([p.name for p in self.chat(WORK).parent.iterdir() if p.name.endswith("tmp")], [])

    def test_one_that_only_grew_leaves_nothing_in_the_trash(self):
        self.written_anew(PERSONAL, *self.said, self.entry("more", 3))
        self.assertEqual(self.move(WORK), ["The older copy of this chat on work was replaced by the current one."])
        self.assertEqual(self.trash(), [])

    def test_join_works_while_the_newer_one_is_open(self):
        self.written_anew(PERSONAL, *self.said, self.entry("more", 3))
        self.open_on(PERSONAL, status="busy")
        ok, message = jump.join_copies(self.home, [], self.CHAT)
        self.assertTrue(ok, message)
        self.assert_one_file(PERSONAL, WORK)
        ok, message = jump.join_copies(self.home, [], self.CHAT)
        self.assertEqual((ok, message), (False, "There's only one copy of this chat"))

    def test_the_older_one_isnt_replaced_while_its_open(self):
        self.written_anew(PERSONAL, *self.said, self.entry("more", 3))
        self.open_on(WORK, status="idle")
        self.assertEqual(jump.join_copies(self.home, [], self.CHAT), (False, "It's open on work. Exit it there first."))
        self.assertNotIn("more", self.chat(WORK).read_text())

    def went_on_separately(self):
        self.written_anew(PERSONAL, *self.said, self.entry("on personal", 3))
        with open(self.chat(WORK), "a") as f:
            f.write(lines(self.entry("on work", 4)))

    def test_two_that_each_went_on_are_left_alone(self):
        self.went_on_separately()
        for ok, message in (jump.join_copies(self.home, [], self.CHAT),
                            sharing.give_to(self.profiles(), self.CHAT, WORK, self.root, home=self.home)):
            self.assertFalse(ok)
            self.assertIn("went on separately on", message)
        self.assertIn("on work", self.chat(WORK).read_text())
        self.assertIn("on personal", self.chat(PERSONAL).read_text())
        self.assertEqual(self.trash(), [])

    def test_keep_only_and_delete_leave_the_other_copy_its_folders(self):
        self.went_on_separately()
        sharing.share(self.profiles(), self.CHAT, [sharing.named(self.profiles(), LAB)], self.root,
                      sharing.named(self.profiles(), WORK))
        ok, message = jump.unshare(self.home, [], self.CHAT, WORK)
        self.assertTrue(ok, message)
        self.assertIn("personal still has a different copy of it.", message)
        self.assertFalse(self.chat(LAB).exists())
        for p in (WORK, PERSONAL):
            self.assertEqual((self.folder_of(p) / "subagents/agent-1.jsonl").read_text(), "{}\n", p)
        ok = sharing.delete(self.profiles(), "chat", self.CHAT, WORK, self.root, self.home)
        self.assertTrue(ok["ok"], ok)
        self.assertFalse(os.path.lexists(self.chat(WORK)))
        self.assertEqual((self.folder_of(PERSONAL) / "subagents/agent-1.jsonl").read_text(), "{}\n")
        self.assertEqual((self.home / PERSONAL / "file-history" / self.CHAT / "abc@v1").read_text(), "old text\n")

    def test_the_cleanup_leaves_the_folders_of_a_copy_written_anew(self):
        import cleanup
        self.written_anew(PERSONAL, *self.said, self.entry("more", 3))
        self.chat(WORK).unlink()
        old = self.now - 90 * 86400
        os.utime(self.root / "-repos-app" / f"{self.CHAT}.jsonl", (old, old))  # (the store's: the older file, on no account now)
        cleanup.sweep(self.home, self.cache_root(), self.profiles(), 30, [], [], self.now)
        self.assertEqual((self.folder_of(PERSONAL) / "subagents/agent-1.jsonl").read_text(), "{}\n")

    def test_shared_again_after_the_other_account_lost_it(self):
        # (the store still had the older file: every later share was refused)
        self.written_anew(PERSONAL, *self.said, self.entry("more", 3))
        self.chat(WORK).unlink()
        self.move(WORK)
        self.assert_one_file(PERSONAL, WORK)
        self.assertTrue(os.path.samefile(self.root / "-repos-app" / f"{self.CHAT}.jsonl", self.chat(WORK)))


class PlanComesAlongTests(SharedFixture):
    """The chat's plan: Claude writes it anew at each change."""

    SLUG = "calm-red-owl"

    def setUp(self):
        super().setUp()
        write(self.chat(WORK), lines(*self.said, self.entry("plan it", 3, slug=self.SLUG)))
        self.move(PERSONAL)

    def plan(self, profile):
        return self.home / profile / f"plans/{self.SLUG}.md"

    def rewrite(self, profile, text, at):
        tmp = self.plan(profile).with_suffix(".tmp")
        tmp.write_text(text)
        os.replace(tmp, self.plan(profile))
        os.utime(self.plan(profile), (at, at))

    def test_the_newest_comes_back(self):
        self.assertTrue(os.path.samefile(self.plan(WORK), self.plan(PERSONAL)))
        self.rewrite(PERSONAL, "# Calm plan, changed\n", self.now + 20)
        self.assertEqual(self.move(WORK), ["Its plan came along; the older one on work is in the Trash."])
        self.assertTrue(os.path.samefile(self.plan(WORK), self.plan(PERSONAL)))
        self.assertEqual(self.plan(WORK).read_text(), "# Calm plan, changed\n")
        self.assertEqual(self.trash(), [f"{self.SLUG} (older copy).md"])
        self.assertEqual(self.move(PERSONAL), [], "nothing more to say")

    def test_a_newer_one_there_stays_and_the_same_text_is_linked(self):
        self.rewrite(WORK, "# Changed on work\n", self.now + 20)
        self.assertEqual(self.move(WORK), [])
        self.assertEqual(self.plan(WORK).read_text(), "# Changed on work\n")
        self.rewrite(PERSONAL, "# Changed on work\n", self.now + 5)
        self.assertEqual(self.move(PERSONAL), [])
        self.assertTrue(os.path.samefile(self.plan(WORK), self.plan(PERSONAL)))
        self.assertEqual(self.trash(), [])

    def test_it_says_when_it_didnt_come_along(self):
        self.rewrite(PERSONAL, "# Calm plan, changed\n", self.now + 20)
        real = sharing.device
        sharing.device = lambda p: -1 if f"{WORK}/plans" in str(p) else real(p)
        try:
            self.assertEqual(self.move(WORK), ["Its plan didn't come along: work is on another disk or partition."])
        finally:
            sharing.device = real


class WhoHasItTests(SharedFixture):
    """Which accounts have a chat, and Share with all accounts, which leaves out those you hid."""

    def on(self):
        return {a["name"]: (a["hidden"], a["copy"], a["plan"]) for a in sharing.who_has(self.profiles(), self.CHAT, self.home)}

    def test_a_hidden_account_is_left_out_and_said_where_it_has_it(self):
        td.change_hidden(self.cache_root(), "accounts", add=LAB)
        ok, message = sharing.share_with_all(self.profiles(), self.CHAT, self.root, home=self.home)
        self.assertTrue(ok, message)
        self.assertNotIn("lab", message)
        self.assertEqual(self.on(), dict.fromkeys(("main", "work", "personal"), (False, 0, False)))
        # moved there before it was hidden: it still has it, and says it's hidden
        self.move(LAB)
        self.assertEqual(self.on()["lab"], (True, 0, False))

    def test_a_third_account_gets_it_too_once_two_share_it(self):
        self.move(PERSONAL)
        self.assertEqual(sorted(self.on()), ["personal", "work"])
        ok, message = sharing.share_with_all(self.profiles(), self.CHAT, self.root, home=self.home)
        self.assertTrue(ok, message)
        self.assertEqual({copy for _, copy, _ in self.on().values()}, {0})
        self.assertEqual(sorted(self.on()), ["lab", "main", "personal", "work"])

    def test_copies_that_came_apart_are_told_apart(self):
        self.move(PERSONAL)
        self.written_anew(WORK, *self.said, self.entry("one more", 3))
        self.assertEqual({copy for _, copy, _ in self.on().values()}, {0, 1})

    def test_the_command_a_window_and_a_host_ask_with(self):
        ok, _, more = jump.who_has(self.home, [], self.CHAT)
        self.assertEqual((ok, [a["name"] for a in more["on"]]), (True, ["work"]))


class OpenOnTwoAccountsTests(SharedFixture):
    """A shared chat Claude has open on two accounts at once: one chat, each account's question under its own row."""

    def ask(self, rid, pid, command):
        write(td.requests_dir(self.cache_root()) / f"{rid}.json", {
            "id": rid, "at": int(self.now * 1000), "pid": pid, "hookPid": os.getpid(), "sessionId": self.CHAT, "cwd": str(self.folder),
            "tool": "Bash", "input": {"command": command}, "suggestions": []})

    def rows(self):
        r = td.collect(self.home, self.cache_root(), with_tokens=False, now=self.now)
        listed = [s for g in r["groups"] for s in g["sessions"]]
        chats = {s["chatId"] or s["sessionId"] for s in listed if s["state"] == "waiting"}
        self.assertEqual(r["counts"]["waiting"], len(chats))
        return {s["profile"]: s for s in listed if s["chatId"] == self.CHAT}

    def test_it_counts_once_and_each_asks_its_own(self):
        self.move(PERSONAL)
        other = subprocess.Popen(["sleep", "60"])
        self.addCleanup(lambda: (other.kill(), other.wait()))
        self.open_on(WORK, status="waiting", waitingFor="permission prompt")
        write(self.home / PERSONAL / "sessions/78.json", dict(
            session(self.CHAT, cwd=str(self.folder), status="waiting", waitingFor="permission prompt"), pid=other.pid,
            procStart=td.proc_start_time(other.pid)))
        self.ask("1-aaaaaaaa", os.getpid(), "make here")
        rows = self.rows()
        self.assertEqual({p: s["alsoOn"] for p, s in rows.items()}, {"work": ["personal"], "personal": ["work"]})
        self.assertEqual(rows["work"]["permission"]["request"], "1-aaaaaaaa")
        self.assertIsNone((rows["personal"]["permission"] or {}).get("request"))   # (nothing there to answer with a button)
        self.ask("2-bbbbbbbb", other.pid, "make there")
        rows = self.rows()
        self.assertEqual([rows[p]["permission"]["command"] for p in ("work", "personal")], ["make here", "make there"])

    def test_a_question_whose_claude_the_hook_couldnt_tell_is_the_chats(self):
        self.open_on(WORK, status="waiting", waitingFor="permission prompt")
        self.ask("1-aaaaaaaa", 4_000_000, "make here")
        rows = self.rows()
        self.assertEqual(rows["work"]["permission"]["request"], "1-aaaaaaaa")
        self.assertNotIn("alsoOn", rows["work"])


if __name__ == "__main__":
    unittest.main()
