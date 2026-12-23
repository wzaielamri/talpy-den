"""Sharing and moving a chat between accounts (sharing.py), where Claude has
written its transcript or its plan anew since, and which account it goes on
with then."""
import claude_guard  # noqa: F401  (first: no test runs the real claude)
import contextlib
import io
import json
import os
import shutil
import subprocess
import time
import unittest
from unittest import mock

import test_tasks
from test_talpy_den import iso, session, write
from test_tasks import jump, limit_error, lines, prompt, reply, sharing, td
import accounts
import chatpick
import cleanup
import pane
import remote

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
        self.assertEqual({k: row["stopped"].get(k) for k in ("over", "moved")}, {"over": True, "moved": True})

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

    def test_a_limit_it_waited_for_is_the_other_accounts(self):
        later = int(self.now * 1000) + 5 * 3_600_000
        self.queue("--keep-going", self.CHAT, "--profile", WORK)
        self.queue("--queue-continue", self.CHAT, "--profile", WORK, "--at", str(later))
        td.change_keep(self.cache_root(), lambda data: data["chats"][0].update(cappedUntil=later) or True)
        td.chat_changed_account(self.cache_root(), self.CHAT, LAB)   # (reopened there by hand: it goes on as it was to)
        self.assertEqual(td.load_queue(self.cache_root())[0]["startAt"], later)
        before = int(time.time() * 1000)
        self.move(PERSONAL)
        (task,), (kept,) = td.load_queue(self.cache_root()), td.load_keep(self.cache_root())["chats"]
        self.assertTrue(before <= task["startAt"] <= time.time() * 1000, task)
        self.assertLessEqual(kept["cappedUntil"], time.time() * 1000)
        self.assertEqual(kept["profile"], PERSONAL)

    def test_a_message_for_its_turns_end_goes_after_a_move(self):
        # (its turn ended at the old account's limit: put back until that resets)
        later = int(self.now * 1000) + 5 * 3_600_000
        reply = {"id": "r1", "profile": WORK, "chat": self.CHAT, "prompt": "and the docs", "afterTurn": True,
                 "startAt": later, "requeuedAt": later - 1000}
        td.change_queue(self.cache_root(), put_back=reply)
        self.move(PERSONAL)
        (task,) = td.load_queue(self.cache_root())
        self.assertEqual((task["profile"], task.get("requeuedAt")), (PERSONAL, None))
        self.assertLessEqual(task["startAt"], time.time() * 1000)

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

    def test_a_message_that_comes_as_its_read_keeps_the_older_one(self):
        self.written_anew(PERSONAL, *self.said, self.entry("more", 3))
        real = sharing.begins_with

        def meanwhile(path, start):  # (a Claude that nothing shows writes to the older one)
            whole = real(path, start)
            with open(start, "a") as f:
                f.write(lines(self.entry("just now", 9)))
            return whole
        with mock.patch.object(sharing, "begins_with", meanwhile):
            self.assertFalse(jump.join_copies(self.home, [], self.CHAT)[0])
        self.assertIn("just now", self.chat(WORK).read_text())

    def test_deleting_it_takes_the_older_copy_too(self):
        self.written_anew(PERSONAL, self.said[1], self.entry("more", 3))
        asked = sharing.delete(self.profiles(), "chat", self.CHAT, PERSONAL, self.root, self.home, describe=True)
        self.assertEqual(sorted(asked["accounts"]), ["personal", "work"])
        self.assertTrue(sharing.delete(self.profiles(), "chat", self.CHAT, PERSONAL, self.root, self.home)["ok"])
        for p in (WORK, PERSONAL):
            self.assertEqual([f for f in (self.home / p).rglob(f"*{self.CHAT}*")], [], p)
        self.assertFalse(self.root.exists() and any(self.root.rglob("*")))

    def test_its_listed_once_where_it_goes_on(self):
        # (its first entry is gone from the newer one: neither the file nor its start tell they're one chat)
        self.written_anew(PERSONAL, self.said[1], self.entry("more", 3))
        name, row = self.row(now=self.now + 60)
        self.assertEqual((name, row["profileDir"]), ("personal", PERSONAL))

    def test_who_loses_it_is_known_before_its_kept_on_one(self):
        self.move(LAB)
        self.written_anew(PERSONAL, *self.said, self.entry("more", 3))
        who = lambda: {h["name"]: (h["copy"], h["joins"]) for h in sharing.who_has(self.profiles(), self.CHAT, self.home)}
        self.assertEqual(who(), {"work": (0, True), "lab": (0, True), "personal": (1, True)})
        with open(self.chat(WORK), "a") as f:
            f.write(lines(self.entry("on work", 4)))
        self.assertEqual({joins for _, joins in who().values()}, {False})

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

    def test_of_two_files_an_account_has_the_newest_is_the_chat(self):
        # (Claude left one behind under the project folder the chat was in before)
        older = self.home / PERSONAL / "projects/-before" / f"{self.CHAT}.jsonl"
        write(older, lines(*self.said[:1]))
        os.utime(older, (self.now - 9000, self.now - 9000))
        self.move(LAB)
        self.assert_one_file(PERSONAL, LAB, WORK)
        ok, message = sharing.keep_only_on(self.profiles(), self.CHAT, WORK, self.root, self.home)
        self.assertTrue(ok, message)
        self.assertIn("personal still has a different copy of it.", message)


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

    def share(self, source, into=PERSONAL):
        return sharing.plan_sharing(self.profiles(), self.SLUG, source, True, into, self.home)

    def test_shared_again_on_its_own_the_older_one_goes_to_the_trash(self):
        self.plan(WORK).write_text("# Calm plan\n\n1. Do it\n")
        self.rewrite(WORK, "# Calm plan\n\n1. Do it\n2. More\n", self.now + 20)
        self.assertEqual(self.share(PERSONAL, WORK), (False, "Not shared: work has a newer version of this plan"))
        self.assertEqual(self.share(WORK), (True, "Plan shared: it's on personal, work now. The older one on personal is in the Trash."))
        self.assertTrue(os.path.samefile(self.plan(WORK), self.plan(PERSONAL)))
        self.assertIn("2. More", self.plan(WORK).read_text())
        self.assertEqual(self.trash(), [f"{self.SLUG} (older copy).md"])
        self.assertEqual(self.share(WORK), (True, "This plan is on personal, work already."))
        # under another title it's the same plan while both accounts have the chat that made it, and only then
        self.rewrite(WORK, "# Calmer\n", self.now + 30)
        td.change_plan_projects(self.cache_root(), put={self.SLUG: {"cwd": "/p", "project": "/p", "chat": self.CHAT, "profile": WORK, "at": 1}})
        other = self.home / "other-plan"
        os.link(self.plan(PERSONAL), other)
        self.assertTrue(self.share(WORK)[0])
        self.assertEqual(self.plan(PERSONAL).read_text(), "# Calmer\n")
        os.replace(other, self.plan(PERSONAL))
        self.chat(PERSONAL).unlink()
        self.assertEqual(self.share(WORK), (False, "Not shared: personal already has another plan of that name"))
        self.assertIn("2. More", self.plan(PERSONAL).read_text())

    def test_a_plan_a_tool_call_names_isnt_the_chats(self):
        other = "22222222-0000-0000-0000-000000000000"
        write(self.chat(WORK).with_name(other + ".jsonl"), lines(dict(self.entry("post it", 1), sessionId=other), {
            "type": "assistant", "uuid": "b" * 8 + "-1111-4111-8111-111111111111", "sessionId": other, "cwd": str(self.folder),
            "message": {"role": "assistant", "content": [{"type": "tool_use", "id": "t1", "name": "mcp__blog__create_post",
                                                          "input": {"slug": "private-diary"}}]}}))
        for profile, text, at in ((WORK, "# Mine\n", self.now), (PERSONAL, "# Its own\n", self.now - 99)):
            write(self.home / profile / "plans/private-diary.md", text)
            os.utime(self.home / profile / "plans/private-diary.md", (at, at))
        self.assertTrue(sharing.share_with_all(self.profiles(), other, self.root, home=self.home)[0])
        self.assertEqual((self.home / PERSONAL / "plans/private-diary.md").read_text(), "# Its own\n")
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
    """Which accounts have a chat, and Share with All Accounts, which leaves out those you hid."""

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

    def test_an_older_file_left_in_another_folder_isnt_a_copy_apart(self):
        # (Claude leaves it behind when a chat changes folders: Join with the copy would find one copy only)
        apart = lambda: {s["profile"]: s.get("apart") for g in td.collect(
            self.home, self.cache_root(), with_tokens=False, now=self.now)["groups"]
            for s in (*g["sessions"], *g["recent"]) if self.CHAT in (s["sessionId"], s.get("chatId"))}
        self.move(PERSONAL)
        left = self.home / WORK / f"projects/-repos-before/{self.CHAT}.jsonl"
        write(left, lines(*self.said))
        os.utime(left, (self.now - 9000, self.now - 9000))
        for account in (WORK, PERSONAL):   # (which one lists it depends on where it's open)
            self.open_on(account)
            self.assertEqual({p: a for p, a in apart().items() if a}, {}, account)
        self.written_anew(WORK, *self.said, self.entry("one more", 3))
        self.assertEqual({a for names in apart().values() for a in names or ()}, {"work"})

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


class StoreTests(SharedFixture):
    """What goes along with a shared chat, and what its store keeps."""

    def beside(self, profile, what):
        return self.home / profile / what / self.CHAT

    def files(self, folder):
        return sorted(str(p.relative_to(folder)) for p in folder.rglob("*") if p.is_file()) if folder.exists() else []

    def as_it_was(self):
        """The chat is work's alone, with its folders, and the store has nothing of it."""
        self.assertEqual(os.stat(self.chat(WORK)).st_nlink, 1)
        self.assertEqual((self.folder_of(WORK) / "subagents/agent-1.jsonl").read_text(), "{}\n")
        self.assertEqual((self.beside(WORK, "file-history") / "abc@v1").read_text(), "old text\n")
        for link in (self.folder_of(WORK), self.beside(WORK, "file-history"), self.beside(WORK, "tasks")):
            self.assertFalse(link.is_symlink(), link)
        for path in (self.chat(PERSONAL), self.folder_of(PERSONAL), self.beside(PERSONAL, "file-history")):
            self.assertFalse(os.path.lexists(path), path)
        self.assertFalse(self.root.exists() and any(self.root.rglob("*")))

    def test_the_task_list_and_the_uploads_come_along(self):
        write(self.beside(WORK, "tasks") / "1.json", {"id": "1", "subject": "Fix it", "status": "in_progress"})
        write(self.beside(WORK, "uploads") / "log.txt", "a log\n")
        # (a list personal has of it from before is older; a file you gave the chat there stays one of its)
        write(self.beside(PERSONAL, "tasks") / "9.json", {"id": "9", "subject": "Old", "status": "pending"})
        write(self.beside(PERSONAL, "uploads") / "there.txt", "there\n")
        for path in (self.beside(PERSONAL, "tasks") / "9.json", self.beside(PERSONAL, "tasks")):
            os.utime(path, (self.now - 5000, self.now - 5000))
        self.move(PERSONAL)
        for profile in (WORK, PERSONAL):
            self.assertEqual(self.files(self.beside(profile, "tasks")), ["1.json"])
            self.assertEqual(self.files(self.beside(profile, "uploads")), ["log.txt", "there.txt"])
        # Claude makes its list anew on personal, a folder of its own: work has it too once it's moved back
        os.unlink(self.beside(PERSONAL, "tasks"))
        write(self.beside(PERSONAL, "tasks") / "2.json", {"id": "2", "subject": "Next", "status": "pending"})
        os.utime(self.beside(PERSONAL, "tasks"), (self.now + 5000, self.now + 5000))
        self.move(WORK)
        self.assertEqual(self.files(self.beside(WORK, "tasks")), ["2.json"])
        ok, message = sharing.keep_only_on(self.profiles(), self.CHAT, WORK, self.root, self.home)
        self.assertTrue(ok, message)
        self.assertEqual(self.files(self.beside(WORK, "tasks")), ["2.json"])
        self.assertFalse(os.path.lexists(self.beside(PERSONAL, "tasks")))

    def test_no_empty_folder_stays_for_a_list_it_never_had(self):
        self.move(PERSONAL)
        sharing.keep_only_on(self.profiles(), self.CHAT, WORK, self.root, self.home)
        self.assertFalse(os.path.lexists(self.beside(WORK, "tasks")) or os.path.lexists(self.beside(WORK, "uploads")))
        self.as_it_was()

    def test_a_share_that_fails_halfway_leaves_everything_as_it_was(self):
        real, links = sharing.link_into, []

        def full(link, stored):
            links.append(link)
            if len(links) > 5:
                raise OSError(28, "No space left on device")
            real(link, stored)
        with mock.patch.object(sharing, "link_into", full):
            ok, message = sharing.share(self.profiles(), self.CHAT, self.profiles(), self.root)
        self.assertEqual((ok, message), (False, "Couldn't share the chat: No space left on device"))
        self.as_it_was()
        # one another account has a different chat of that id for: refused before anything is done
        write(self.chat(PERSONAL), "{}\n")
        self.assertFalse(sharing.share(self.profiles(), self.CHAT, [sharing.named(self.profiles(), PERSONAL)], self.root)[0])
        self.chat(PERSONAL).unlink()
        self.as_it_was()

    def test_a_folder_moves_to_another_disk_whole_or_not_at_all(self):
        src, dst = self.folder_of(WORK), self.home / "disk/there"
        dst.parent.mkdir()
        rename = os.rename

        def other_disk(a, b):
            if str(a) == str(src):
                raise OSError(18, "Invalid cross-device link")
            rename(a, b)
        with mock.patch.object(sharing.os, "rename", other_disk):
            with mock.patch.object(sharing.shutil, "copytree", side_effect=OSError(28, "No space left on device")):
                self.assertRaises(OSError, sharing.move_folder, src, dst)
            self.assertEqual((self.files(src), os.listdir(dst.parent)), (["subagents/agent-1.jsonl"], []))
            sharing.move_folder(src, dst)
        self.assertEqual((self.files(dst), src.exists()), (["subagents/agent-1.jsonl"], False))

    def test_the_store_lets_go_of_a_chat_one_account_has(self):
        self.move(PERSONAL)
        self.assertEqual(sharing.settle(self.profiles(), self.root), (0, []))   # (two have it: it's shared)
        # personal's own cleanup of old chats took it there
        self.chat(PERSONAL).unlink()
        self.assertEqual(sharing.settle(self.profiles(), self.root), (1, []))
        self.as_it_was()

    def test_what_claude_set_aside_of_it_goes_where_the_chat_goes(self):
        self.move(PERSONAL)
        aside = self.chat(PERSONAL).with_name(f"{self.CHAT}.jsonl.superseded-1766400000000")
        write(aside, "older\n")
        sharing.keep_only_on(self.profiles(), self.CHAT, WORK, self.root, self.home)
        self.assertFalse(aside.exists())
        self.assertTrue(self.chat(WORK).with_name(aside.name).exists())
        # one left behind under the project folder it was in before goes too
        write(self.home / WORK / "projects/-before" / f"{self.CHAT}.jsonl", lines(*self.said[:1]))
        gone = sharing.delete(self.profiles(), "chat", self.CHAT, None, self.root, self.home)
        self.assertTrue(gone["ok"], gone)
        self.assertEqual(self.files(self.home / WORK / "projects"), [])
        self.assertIn(aside.name, self.trash())

    def test_a_leftover_of_it_is_no_other_chat(self):
        # (a folder it had there once, an empty one, a link to what's gone)
        write(self.beside(PERSONAL, "file-history") / "def@v1", "there\n")
        (self.beside(LAB, "file-history")).mkdir(parents=True)
        self.folder_of(LAB).parent.mkdir(parents=True)
        self.folder_of(LAB).symlink_to(self.home / "gone")
        ok, message = sharing.share_with_all(self.profiles(), self.CHAT, self.root, home=self.home)
        self.assertEqual((ok, message), (True, "Chat shared: it's now on main, lab, personal, work."))
        for p in (WORK, PERSONAL, LAB):
            self.assertEqual(self.files(self.beside(p, "file-history")), ["abc@v1", "def@v1"])
            self.assertEqual(self.files(self.folder_of(p)), ["subagents/agent-1.jsonl"])

    def test_a_folder_you_keep_elsewhere_stays_there(self):
        mine, link = self.home / "disk/undo", self.beside(WORK, "file-history")
        mine.parent.mkdir()
        os.rename(link, mine)
        link.symlink_to(mine)
        self.move(PERSONAL)
        self.assertEqual(self.files(self.beside(PERSONAL, "file-history")), ["abc@v1"])
        sharing.keep_only_on(self.profiles(), self.CHAT, WORK, self.root, self.home)
        self.assertEqual((os.readlink(link), self.files(mine)), (str(mine), ["abc@v1"]))
        self.assertTrue(sharing.delete(self.profiles(), "chat", self.CHAT, None, self.root, self.home)["ok"])
        self.assertEqual((os.path.lexists(link), self.files(mine)), (False, ["abc@v1"]))

    def test_two_accounts_with_one_projects_folder_give_its_undo_history(self):
        # (lab lists the chat too, with no undo history of its own: it was looked at first, and gave an empty one)
        os.symlink(self.home / WORK / "projects", self.home / LAB / "projects")
        self.move(PERSONAL)
        for p in (WORK, PERSONAL, LAB):
            self.assertEqual(self.files(self.beside(p, "file-history")), ["abc@v1"], p)
        # shared like that before: the daily run puts it right
        os.unlink(self.beside(WORK, "file-history"))
        os.rename(self.root / "-repos-app" / f"{self.CHAT}.file-history", self.beside(WORK, "file-history"))
        (self.root / "-repos-app" / f"{self.CHAT}.file-history").mkdir()
        self.assertEqual(sharing.settle(self.profiles(), self.root), (0, []))
        for p in (WORK, PERSONAL, LAB):
            self.assertEqual(self.files(self.beside(p, "file-history")), ["abc@v1"], p)

    def test_an_account_whose_projects_folder_is_the_same_still_shows_it(self):
        os.symlink(self.home / WORK / "projects", self.home / LAB / "projects")
        self.move(PERSONAL)
        ok, message = sharing.keep_only_on(self.profiles(), self.CHAT, WORK, self.root, self.home)
        self.assertEqual((ok, message), (True, "This chat is now a normal chat of work again. Removed from personal. "
                                               "lab still shows it: the projects folder is the same."))

    def test_one_whose_store_is_gone_can_be_deleted(self):
        self.move(PERSONAL)
        shutil.rmtree(self.root)
        self.assertTrue(sharing.delete(self.profiles(), "chat", self.CHAT, None, self.root, self.home)["ok"])
        self.assertFalse(any(os.path.lexists(p) for p in (self.chat(WORK), self.chat(PERSONAL), self.folder_of(WORK))))

    def test_a_shared_chat_goes_to_the_trash_once(self):
        self.move(PERSONAL)
        self.assertTrue(sharing.delete(self.profiles(), "chat", self.CHAT, PERSONAL, self.root, self.home)["ok"])
        self.assertEqual(sorted(n.partition(".")[0] for n in self.trash()), [self.CHAT] * 3)   # (its file, its folders)
        self.assertFalse(any(os.path.lexists(self.chat(p)) for p in (WORK, PERSONAL)))
        self.assertFalse(self.root.exists() and any(self.root.rglob("*")))


class CutOffTests(StoreTests):
    """A change of who has a chat that was cut off, at whatever step: nothing is lost, and the next one puts it right."""

    CHANGES = ("link", "symlink", "rename", "replace", "unlink", "rmdir", "mkdir")
    # (what StoreTests tests isn't tested twice)
    locals().update({name: None for name in dir(StoreTests) if name.startswith("test_")})

    def setUp(self):
        super().setUp()
        for what in ("tasks", "uploads"):
            write(self.beside(WORK, what) / "1.json", f"{what}\n")

    def cut_off(self, act, at):
        """act() in a process of its own that's killed right after its at-th change; False once it has no more."""
        pid = os.fork()
        if pid == 0:
            try:
                left = [at]

                def killed(real):
                    def change(*args, **kw):
                        done = real(*args, **kw)
                        left[0] -= 1
                        if left[0] == 0:
                            os._exit(9)
                        return done
                    return change
                for name in self.CHANGES:
                    setattr(os, name, killed(getattr(os, name)))
                sharing.swap = killed(sharing.swap)
                act()
            finally:
                os._exit(0)
        status = os.waitpid(pid, 0)[1]
        return os.WIFEXITED(status) and os.WEXITSTATUS(status) == 9

    def whole_on(self, profile):
        self.assertEqual([self.files(self.folder_of(profile))] + [self.files(self.beside(profile, what)) for what in
                                                                 ("file-history", "tasks", "uploads")],
                         [["subagents/agent-1.jsonl"], ["abc@v1"], ["1.json"], ["1.json"]])
        self.assertEqual(len(self.chat(profile).read_text().splitlines()), len(self.said))

    def every_step(self, before, act, then):
        """act cut off at each of its steps in turn, on a chat as before() leaves it; then() after each."""
        kept = self.home.with_name("kept")
        before()
        shutil.copytree(self.home, kept, symlinks=True)
        self.addCleanup(shutil.rmtree, kept, True)
        for at in range(1, 80):
            shutil.rmtree(self.home)
            shutil.copytree(kept, self.home, symlinks=True)
            self.linked_again()
            if not self.cut_off(act, at):
                return at
            with self.subTest(at=at):
                then()
        self.fail("no end to its steps")

    def linked_again(self):
        """(a copy of the home has a file for each hard link)"""
        first = None
        for path in [self.chat(p) for p in (WORK, PERSONAL, LAB)] + [self.root / "-repos-app" / f"{self.CHAT}.jsonl"]:
            if path.exists() and first is not None:
                path.unlink()
                os.link(first, path)
            elif path.exists():
                first = path

    def keep(self, on):
        ok, message = sharing.keep_only_on(self.profiles(), self.CHAT, on, self.root, self.home)
        self.assertTrue(ok or message == "This chat isn't shared", message)

    def test_a_move_cut_off_is_whole_when_moved_again(self):
        self.assertGreater(self.every_step(lambda: None, lambda: self.move(PERSONAL),
                                           lambda: (self.move(PERSONAL), self.whole_on(PERSONAL), self.whole_on(WORK))), 15)

    def test_a_move_cut_off_is_whole_after_the_daily_run(self):
        def then():
            sharing.settle(self.profiles(), self.root)
            for on in (WORK, PERSONAL):
                if self.chat(on).exists():
                    self.whole_on(on)
        self.every_step(lambda: None, lambda: self.move(PERSONAL), then)

    def test_kept_on_the_other_account_after_it_was_cut_off(self):
        for swap in (sharing.swap, mock.Mock(side_effect=OSError(22, "Invalid argument"))):  # (NFS can't exchange two folders)
            with self.subTest(swap=swap), mock.patch.object(sharing, "swap", swap):
                def then():
                    on = WORK if self.chat(WORK).exists() else PERSONAL
                    self.keep(on)
                    self.whole_on(on)
                self.every_step(lambda: self.move(PERSONAL), lambda: self.keep(PERSONAL), then)
                shutil.rmtree(self.home.with_name("kept"))
                self.keep(PERSONAL)
                self.move(WORK)
                self.keep(WORK)

    def test_deleted_again_after_it_was_cut_off(self):
        gone = lambda: sharing.delete(self.profiles(), "chat", self.CHAT, None, self.root, self.home)

        def then():
            if any(self.chat(p).exists() for p in (WORK, PERSONAL)):
                self.assertTrue(gone()["ok"])
            for p in (WORK, PERSONAL):
                self.assertEqual([f for f in (self.home / p).rglob(f"*{self.CHAT}*") if "Trash" not in str(f)], [])
        self.every_step(lambda: self.move(PERSONAL), gone, then)


class OpenTwiceTests(SharedFixture):
    """A chat Claude has open on two accounts at once."""

    def setUp(self):
        super().setUp()
        self.move(PERSONAL)
        self.open_on(PERSONAL, status="idle")

    def test_neither_loses_it_to_the_other(self):
        write(self.home / WORK / "sessions/78.json", session(self.CHAT, cwd=str(self.folder), status="idle"))
        for keep, other in ((WORK, "personal"), (PERSONAL, "work")):
            self.assertEqual(sharing.keep_only_on(self.profiles(), self.CHAT, keep, self.root, self.home),
                             (False, f"It's open on {other}. Exit it there first."))
        with mock.patch.object(td, "end_for_handover") as ended:
            to, why = sharing.give_to(self.profiles(), self.CHAT, LAB, self.root, end_first=True, home=self.home)
        self.assertEqual((to, why), (None, "It's open in 2 places, on personal and work. Exit it in all but one first."))
        ended.assert_not_called()

    def test_a_move_that_cant_be_leaves_its_claude_alone(self):
        shut = self.home / LAB / "projects"
        shut.mkdir()

        def refused(to, why):
            got = sharing.give_to(self.profiles(), self.CHAT, to, self.root, end_first=True, home=self.home)
            self.assertIsNone(got[0])
            self.assertIn(why, got[1])
            self.assertEqual(sharing.could_give(self.profiles(), self.CHAT, to, self.root), (False, got[1]))
        with mock.patch.object(td, "end_for_handover", return_value=(True, "")) as ended:
            if os.geteuid():   # (as root a folder's mode doesn't stop a write)
                shut.chmod(0o500)
                refused(LAB, "can't be written to")
                shut.chmod(0o700)
            self.written_anew(PERSONAL, *self.said, self.entry("more", 3))  # (the older copy joins: no reason not to)
            for to in (WORK, LAB):
                self.assertEqual(sharing.could_give(self.profiles(), self.CHAT, to, self.root), (True, ""))
            with open(self.chat(WORK), "a") as f:
                f.write(lines(self.entry("on work", 4)))
            for to, why in ((WORK, "went on separately on"), (LAB, "went on separately on"), ("nobody", "No Claude profile")):
                refused(to, why)
            ended.assert_not_called()


class WithoutProcTests(SharedFixture):
    """Where nothing says whether a Claude still runs (a Mac has no /proc), one whose process number is there has its
    chat open: it isn't moved, deleted or started a second time, and nothing is sent to a process known by its number only."""

    def setUp(self):
        super().setUp()
        for name, value in (("no_proc", True), ("proc_stat", None)):
            p = mock.patch.object(td, name, return_value=value)
            p.start()
            self.addCleanup(p.stop)
        self.proc = subprocess.Popen(["sleep", "120"])
        self.addCleanup(self.exit)

    def exit(self):
        if self.proc.poll() is None:
            self.proc.kill()
        self.proc.wait()

    def open_here(self, **kw):
        write(self.home / WORK / f"sessions/{self.proc.pid}.json", dict(session(self.CHAT, cwd=str(self.folder), **kw), pid=self.proc.pid,
              procStart="Tue Dec  8 09:00:00 2026"))

    def go_on(self):
        return td.continue_chat(self.home, [], WORK, self.CHAT, text="go on", claude=str(self.bin / "claude"), wait=0.3, force=True)

    def test_a_running_chat_isnt_moved_without_proc(self):
        self.open_here(status="idle")
        give = lambda **kw: sharing.give_to(self.profiles(), self.CHAT, PERSONAL, self.root, home=self.home, **kw)
        self.assertEqual(give(), (None, "It's open on work. A chat can be open in one place at a time: exit it there first."))
        self.assertEqual(give(end_first=True), (None, "It may still be open on work: exit it there first"))
        self.assertEqual(sharing.keep_only_on(self.profiles(), self.CHAT, PERSONAL, self.root, self.home)[0], False)
        self.assertEqual(sharing.delete(self.profiles(), "chat", self.CHAT, WORK, self.root, self.home)["message"],
                         "It's open on work. Exit it there first.")
        self.assertEqual(accounts.running_chats(sharing.named(self.profiles(), WORK), self.profiles()), 1)
        self.assertIsNone(self.proc.poll(), "left alone")
        self.exit()
        self.move(PERSONAL)
        self.assertTrue(self.chat(PERSONAL).exists())

    def test_a_running_chat_isnt_started_a_second_time(self):
        self.open_here(status="idle")
        answer = self.go_on()
        self.assertEqual((answer["ok"], answer["message"]), (False, "It may still be open on work: exit it there first"))
        self.assertEqual((self.proc.poll(), self.calls() if self.log.exists() else []), (None, []))

    def test_a_background_chat_takes_the_message_itself(self):
        # (its service says whether it has it: no process number needed)
        self.open_here(status="idle", kind="bg", jobId=self.CHAT[:8])
        with mock.patch.object(td, "reply_to_background", return_value=(True, "Sent")) as took:
            self.assertTrue(self.go_on()["ok"])
        self.assertEqual(took.call_args[0][1:], (self.CHAT[:8], "go on"))


def tool_call(uid, tid, command, at, cwd, sid):
    return {"type": "assistant", "timestamp": iso(at), "sessionId": sid, "cwd": cwd, "uuid": uid,
            "message": {"id": "m" + uid, "role": "assistant", "content": [{"type": "tool_use", "id": tid, "name": "Bash", "input": {"command": command}}]}}


class SentWhereItsAskedTests(SharedFixture):
    """What you send, pick or answer on one account's row reaches that account's Claude, also with the chat open on two;
    nothing is ended while two have it open."""

    def setUp(self):
        super().setUp()
        for target, value in (("jump.scope_prefix", lambda name: []),):
            p = mock.patch(target, value)
            p.start()
            self.addCleanup(p.stop)
        os.environ["PATH"] = f"{self.bin}:{os.environ['PATH']}"

    def claude(self, profile, **kw):
        """A stand-in Claude on profile with the chat open: a process of its own."""
        proc = subprocess.Popen(["sleep", "120"], env={"HOME": str(self.home), "CLAUDE_CONFIG_DIR": str(self.home / profile)})
        self.addCleanup(lambda: (proc.poll() is None and proc.kill(), proc.wait()))
        write(self.home / profile / f"sessions/{proc.pid}.json", dict(session(self.CHAT, cwd=str(self.folder), **kw), pid=proc.pid,
              procStart=td.proc_start_time(proc.pid)))
        return proc

    def on(self):
        return [c["config"].rsplit("/", 1)[-1] for c in self.calls()] if self.log.exists() else []

    def test_a_message_goes_into_the_asked_accounts_tmux(self):
        sharing.share_with_all(self.profiles(), self.CHAT, self.root, WORK, self.home)
        p, w = self.claude(PERSONAL, status="idle", tmux="s:0.%1"), self.claude(WORK, status="idle", tmux="s:0.%2")
        for moved in (False, True):
            if moved:
                td.note_moved_account(self.cache_root(), self.CHAT, PERSONAL)
            for asked, own in ((WORK, w), (PERSONAL, p)):
                with self.subTest(asked=asked, moved=moved), mock.patch.object(pane, "tmux_type", return_value=(True, "")) as typed:
                    self.assertTrue(pane.send(self.home, [], asked, self.CHAT, "hello", self.CHAT, "auto", str(self.bin / "claude"))["ok"])
                    self.assertEqual(typed.call_args[0][0]["pid"], own.pid)

    def test_a_message_goes_into_the_asked_accounts_background_chat(self):
        sharing.share_with_all(self.profiles(), self.CHAT, self.root, WORK, self.home)
        for profile in (PERSONAL, WORK):
            self.claude(profile, status="idle", kind="bg", jobId="9a8b7c6d")
        for asked, name in ((WORK, "work"), (PERSONAL, "personal")):
            with self.subTest(asked), mock.patch.object(td, "reply_to_background", side_effect=lambda on, job, text: (True, "")) as took:
                self.assertTrue(pane.send(self.home, [], asked, self.CHAT, "hello", self.CHAT, "auto", str(self.bin / "claude"))["ok"])
                self.assertEqual(took.call_args[0][0].label, name)

    def test_nothing_is_ended_for_a_message_or_a_go_on_while_two_have_it_open(self):
        sharing.share_with_all(self.profiles(), self.CHAT, self.root, WORK, self.home)
        write(self.chat(WORK), lines(*self.said, limit_error("You've hit your session limit", self.now - 5)))
        send = lambda how: pane.send(self.home, [], WORK, self.CHAT, "hello", self.CHAT, how, str(self.bin / "claude"))
        go_on = lambda _: td.continue_chat(self.home, [], WORK, self.CHAT, claude=str(self.bin / "claude"), wait=0.3)
        in_panel = dict(status="idle", entrypoint="claude-vscode")
        for what, how, there, here in ((send, "background", {"status": "idle"}, {"status": "idle"}), (send, "takeover", {"status": "idle"}, in_panel),
                                       (go_on, "", {"status": "idle"}, {"status": "idle"}), (go_on, "", {"status": "busy"}, {"status": "idle"})):
            with self.subTest(how=how or "go on", there=there):
                p, w = self.claude(PERSONAL, **there), self.claude(WORK, **here)
                try:
                    r = what(how)
                    self.assertEqual((r["ok"], r["message"]), (False, "It's open on personal and work. Exit it on one of them first."))
                    time.sleep(0.3)
                    self.assertEqual((p.poll(), w.poll(), self.on()), (None, None, []))
                finally:
                    for x in (p, w):
                        x.kill()
                        x.wait()

    def test_a_go_on_goes_into_the_asked_accounts_background_chat(self):
        sharing.share_with_all(self.profiles(), self.CHAT, self.root, WORK, self.home)
        write(self.chat(WORK), lines(*self.said, limit_error("You've hit your session limit", self.now - 5)))
        self.claude(PERSONAL, status="idle", kind="bg", jobId="9a8b7c6d")
        w = self.claude(WORK, status="idle", kind="bg", jobId="9a8b7c6d")
        with mock.patch.object(td, "reply_to_background", side_effect=lambda on, job, text: (True, "")) as took:
            self.assertTrue(td.continue_chat(self.home, [], WORK, self.CHAT, claude=str(self.bin / "claude"), wait=0.3)["ok"])
            self.assertEqual(took.call_args[0][0].label, "work")
            w.kill()
            w.wait()
            self.claude(WORK, status="idle")  # (in a terminal on work: never into personal's instead)
            took.reset_mock()
            self.assertFalse(td.continue_chat(self.home, [], WORK, self.CHAT, claude=str(self.bin / "claude"), wait=0.3)["ok"])
            took.assert_not_called()

    def test_a_picked_mode_or_model_is_the_asked_accounts(self):
        sharing.share_with_all(self.profiles(), self.CHAT, self.root, WORK, self.home)
        for profile in (PERSONAL, WORK):
            write(self.home / profile / "jobs/9a8b7c6d/state.json", {"state": "done", "sessionId": self.CHAT, "respawnFlags": []})
            self.claude(profile, status="idle", kind="bg", jobId="9a8b7c6d")
        with mock.patch.object(td, "mode_live", side_effect=lambda e, on, mode: (True, on.label)):
            self.assertEqual(chatpick.set_mode(self.home, [], WORK, self.CHAT, "auto")["message"], "work")
        with mock.patch.object(td, "stop_background") as stopped:  # (a model needs the chat ended and woken again)
            r = chatpick.set_options(self.home, [], WORK, self.CHAT, "opus", claude="x")
            self.assertEqual((r["ok"], r["message"]), (False, "It's open on personal and work. Exit it on one of them first."))
            stopped.assert_not_called()

    def test_whose_chat_it_is_with_two_open(self):
        self.move(PERSONAL)
        self.claude(PERSONAL, status="idle")
        self.claude(WORK, status="idle")
        for profile in (WORK, PERSONAL, LAB):
            asked = sharing.named(self.profiles(), profile)
            self.assertEqual(td.account_of(self.home, self.profiles(), self.CHAT, asked).label, {WORK: "work"}.get(profile, "personal"))

    def test_a_prompt_two_claudes_could_have_asked_has_no_keys(self):
        """Without the permission hook what's asked is read from the transcript, which both write: work asks about one
        command, personal went on to another."""
        sharing.share_with_all(self.profiles(), self.CHAT, self.root, WORK, self.home)
        write(self.chat(WORK), lines(*self.said, tool_call("a1", "toolu_work", "rm -rf build", self.now - 40, str(self.folder), self.CHAT),
                                     self.entry("on personal", 580), tool_call("a2", "toolu_personal", "ls", self.now - 10, str(self.folder), self.CHAT)))
        self.claude(WORK, status="waiting", waitingFor="permission prompt", tmux="s:0.%2")
        p = self.claude(PERSONAL, status="busy", tmux="s:0.%1")
        ask = lambda: {g["name"]: s["permission"] for g in td.collect(self.home, self.cache_root(), with_tokens=False, now=self.now)["groups"]
                       for s in g["sessions"] if s["sessionId"] == self.CHAT}["work"]
        self.assertIsNone(ask())
        self.assertIsNone(td.chat_tool_use(self.home, [], self.CHAT, WORK))
        with mock.patch.object(pane, "answer_with_keys") as pressed, contextlib.redirect_stdout(io.StringIO()) as out, \
                mock.patch.dict(os.environ, {"HOME": str(self.home)}):
            pane.main(["--keys", self.CHAT, "--profile", WORK, "--decision", "allow"])
        pressed.assert_not_called()
        self.assertIn("open on personal and work", json.loads(out.getvalue())["message"])
        p.kill()
        p.wait()
        self.assertEqual((ask()["command"], ask()["answer"]), ("ls", "keys"))  # (one Claude: what its transcript says is its own)

    def test_an_account_you_hid_gets_no_message(self):
        self.used(WORK, self.now - 60)
        self.move(LAB)
        td.change_hidden(self.cache_root(), "accounts", add=LAB)
        name, row = self.row(now=time.time())
        self.assertEqual(name, "work")
        pane.send(self.home, [], row["profileDir"], self.CHAT, "hello", None, "auto", str(self.bin / "claude"))
        self.assertEqual(self.on(), [WORK])

    def test_feedback_on_a_plan_reopens_its_chat_on_its_account(self):
        said = [dict(e, slug="calm-red-owl") for e in self.said]
        said.append({"type": "assistant", "timestamp": iso(self.now - 500), "slug": "calm-red-owl", "sessionId": self.CHAT, "cwd": str(self.folder),
                     "uuid": "u9", "message": {"role": "assistant", "content": [{"type": "tool_use", "id": "t1", "name": "ExitPlanMode",
                                                                                "input": {"plan": "# Calm plan\n\n1. Do that\n"}}]}})
        write(self.chat(WORK), lines(*said))
        feedback = lambda: jump.send_plan_feedback(self.home, [], "calm-red-owl", WORK, self.CHAT, [{"from": 1, "to": 1, "quote": "", "text": "Smaller"}],
                                                   print_command=True)[2]["command"]
        with mock.patch.object(jump, "claude_in_terminal", return_value="claude"):
            self.move(LAB)
            self.assertIn(f"{self.home / LAB}", feedback())  # (it goes on with lab)
            self.move(WORK)
            self.assertIn(f"{self.home / WORK}", feedback())

    def test_what_opens_in_a_window_is_the_asked_accounts(self):
        said = [dict(e, slug="calm-red-owl") for e in self.said]
        write(self.chat(WORK), lines(*said))
        write(self.home / WORK / "plans/calm-red-owl.md", "# Calm plan\n")
        sharing.share_with_all(self.profiles(), self.CHAT, self.root, WORK, self.home)
        on = {p: self.claude(p, status="idle", entrypoint="claude-vscode") for p in (PERSONAL, WORK)}
        for profile, claude in on.items():
            with mock.patch.object(jump, "open_in_vscode", return_value=(True, "")) as opened:
                jump.open_vscode_link(self.home, [], self.CHAT, jump.CLAUDE_CODE_LINK + "x", profile)
                self.assertEqual(opened.call_args[0][0]["pid"], claude.pid)
        ok, _, more = jump.send_plan_feedback(self.home, [], "calm-red-owl", WORK, self.CHAT, [{"from": 1, "to": 1, "quote": "", "text": "Smaller"}], True)
        self.assertEqual((ok, more["how"], more["profile"]), (True, "clipboard", WORK))

    def test_what_waits_on_a_host_stays_moved_whatever_its_older_answer_says(self):
        root, now = self.cache_root(), int(time.time() * 1000)
        turn = {"kind": "limit", "at": now - 60_000, "window": "five_hour", "resetsAt": now + 3 * 3_600_000, "text": "hit", "ended": True}
        row = {"sessionId": self.CHAT, "chatId": self.CHAT, "pid": 77, "kind": "interactive", "entrypoint": "cli", "state": "idle",
               "profileDir": WORK, "name": "Fix it", "shared": {"profiles": ["personal", "work"]}}
        plan = lambda pct: {"windows": [{"key": "five_hour", "label": "5h", "pct": pct, "resetsAt": now + 3 * 3_600_000}], "updatedAt": now - 30_000}

        def answers(at, on_work, on_personal=()):
            write(td.host_answers(root) / "box.json", {"at": at, "offset": 0, "answer": {"ok": True, "result": {"keptTurns": {self.CHAT: {"turn": turn}}, "groups": [
                {"title": "work · Max", "profileKeys": [WORK], "sessions": list(on_work), "limits": plan(100)},
                {"title": "personal · Pro", "profileKeys": [PERSONAL], "sessions": list(on_personal), "limits": plan(5)}]}}})

        def checked(later=0):
            td.change_keep(root, lambda d: d.update(looked={}) or True)
            td.look_after_kept(self.home, root, [], [], int(time.time() * 1000) + later)
            return [k["profile"] for k in td.load_keep(root)["chats"]] + [t["profile"] for t in td.load_queue(root)]
        answers(now - 20_000, [row])
        td.keep_chat(root, WORK, self.CHAT, "Fix it", str(self.folder), host="box")
        jump.queue_continue(self.home, [], self.CHAT, WORK, str(self.folder), "", now + 3 * 3_600_000, "box", "work · Max", "Fix it")
        with mock.patch.dict(os.environ, {"HOME": str(self.home)}):
            remote.account_changed("box", self.CHAT, {"ok": True, "profile": PERSONAL, "account": "personal · Pro"})
        self.assertEqual(checked(), [PERSONAL, PERSONAL])
        answers(int(time.time() * 1000) + 5_000, [row])  # (asked before the move, answered after it)
        self.assertEqual(checked(6_000), [PERSONAL, PERSONAL])
        answers(int(time.time() * 1000) + 120_000, [row])  # (opened there again by hand)
        self.assertEqual(checked(121_000), [WORK, WORK])

    def test_what_waits_here_stays_moved_whatever_an_older_check_says(self):
        self.move(PERSONAL)
        self.move(WORK)
        self.queue("--keep-going", self.CHAT, "--profile", WORK)
        kept = lambda: [k["profile"] for k in td.load_keep(self.cache_root())["chats"]]
        w = self.claude(WORK, status="idle")
        groups = td.collect(self.home, self.cache_root(), with_tokens=False, now=time.time())["groups"]
        w.kill()
        w.wait()
        self.move(PERSONAL)
        td.look_after_kept(self.home, self.cache_root(), [], groups, int(time.time() * 1000))
        self.assertEqual(kept(), [PERSONAL])


class StillInUseTests(SharedFixture):
    """What Delete, Keep Only on and the clean-up leave: a chat, or what's kept of one, that an account still uses."""

    COPY = "1b2c3d4e-0000-4000-8000-0000000000bb"

    def copied_on_work(self, more=True):
        """work and personal share the chat; Claude copied it to COPY on work, and (more) personal went on with it."""
        self.move(PERSONAL)
        self.move(WORK)
        for e in self.said:
            e["session_id"] = self.CHAT
        with open(self.chat(WORK), "w") as f:  # (the same file, both accounts')
            f.write(lines(*self.said))
        write(self.home / WORK / "projects/-repos-app" / f"{self.COPY}.jsonl",
              lines(*(dict(e, sessionId=self.COPY) for e in self.said), dict(self.entry("in the copy", 5), sessionId=self.COPY, session_id=self.COPY)))
        if more:
            with open(self.chat(PERSONAL), "a") as f:
                f.write(lines(self.entry("on personal", 9)))
            os.unlink(td.state_dir(self.cache_root()) / td.MOVED_ACCOUNTS_FILE)
            self.used(PERSONAL, self.now)

    def star(self, chat=None):
        td.change_stars(self.cache_root(), "chats", chat or self.CHAT, "", on=True)

    def test_a_chat_that_went_on_after_claude_copied_it_is_itself(self):
        self.copied_on_work()
        self.star()
        td.keep_chat(self.cache_root(), PERSONAL, self.CHAT, name="x", folder=str(self.folder))
        r = td.collect(self.home, self.cache_root(), with_tokens=False, now=self.now + 60)
        self.assertEqual(r["moved"], {})
        self.assertEqual({g["name"]: [c for c in (self.CHAT, self.COPY) if c in str(g["sessions"]) + str(g["recent"])] for g in r["groups"]},
                         {"personal": [self.CHAT], "work": [self.COPY], "lab": []})
        found = td.find_chats(self.home, self.cache_root(), [], "fix")["results"]
        self.assertEqual(sorted(c["sessionId"] for c in found if c["sessionId"] in (self.CHAT, self.COPY)), sorted([self.CHAT, self.COPY]))
        td.look_after_kept(self.home, self.cache_root(), [], r["groups"], int(self.now * 1000), moves=r["moved"])
        self.assertEqual([c["id"] for c in td.load_stars(self.cache_root())["chats"]], [self.CHAT])
        self.assertEqual([k["chat"] for k in td.load_keep(self.cache_root())["chats"]], [self.CHAT])
        for profile in (PERSONAL, WORK):
            self.assertEqual(td.continuation(self.home, [], profile, self.CHAT), self.CHAT)
        # the copy goes alone
        self.assertNotIn("older copy", sharing.delete(self.profiles(), "chat", self.COPY, WORK, self.root, self.home, describe=True)["question"])
        self.assertTrue(sharing.delete(self.profiles(), "chat", self.COPY, WORK, self.root, self.home)["ok"])
        self.assertTrue(self.chat(PERSONAL).exists() and self.chat(WORK).exists())

    def test_a_copy_on_one_account_isnt_the_others(self):
        self.copied_on_work(more=False)
        self.assertEqual([td.continuation(self.home, [], p, self.CHAT) for p in (WORK, PERSONAL)], [self.COPY, self.CHAT])
        td.keep_chat(self.cache_root(), PERSONAL, self.CHAT, name="x", folder=str(self.folder))
        td.look_after_kept(self.home, self.cache_root(), [], [], int(self.now * 1000), moves={self.CHAT: self.COPY})
        self.assertEqual([k["chat"] for k in td.load_keep(self.cache_root())["chats"]], [self.CHAT])
        self.assertTrue(sharing.delete(self.profiles(), "chat", self.COPY, WORK, self.root, self.home)["ok"])
        self.assertTrue(self.chat(PERSONAL).exists())

    def test_back_on_its_first_account_its_the_chat_it_was(self):
        """Moved to personal, its terminal closed there (Claude goes on with a copy), then kept only on work again."""
        for e in self.said:
            e["session_id"] = self.CHAT
        write(self.chat(WORK), lines(*self.said))
        self.move(PERSONAL)
        write(self.home / PERSONAL / "projects/-repos-app" / f"{self.COPY}.jsonl", lines(
            *(dict(e, sessionId=self.COPY) for e in self.said),
            dict(self.entry("typed there", 5), sessionId=self.COPY, session_id=self.COPY)))
        on = lambda: {g["name"]: [c for c in (self.CHAT, self.COPY) if c in str(g["sessions"]) + str(g["recent"])]
                      for g in td.collect(self.home, self.cache_root(), with_tokens=False, now=time.time())["groups"]}
        self.assertEqual((on().get("work"), on()["personal"][-1]), ([], self.COPY))
        time.sleep(0.01)
        self.assertTrue(sharing.keep_only_on(self.profiles(), self.CHAT, WORK, self.root, self.home)[0])
        self.assertEqual((on()["work"], on()["personal"]), ([self.CHAT], [self.COPY]))
        self.assertEqual(td.continuation(self.home, [], WORK, self.CHAT), self.CHAT)

    def test_what_a_copy_that_stays_has_isnt_forgotten(self):
        self.move(PERSONAL)
        self.written_anew(PERSONAL, *self.said, self.entry("personal alone", 3))
        self.written_anew(WORK, *self.said, self.entry("work alone", 4), at=self.now + 20)
        td.change_bookmark(self.cache_root(), self.CHAT, "", "k1", True, "you", 1, "a mark")
        self.star()
        for profile, left in ((WORK, 1), (PERSONAL, 0)):
            r = sharing.delete(self.profiles(), "chat", self.CHAT, profile, self.root, self.home)
            self.assertEqual((r["ok"], bool(r.get("stays"))), (True, bool(left)))
            self.assertEqual((len(td.load_stars(self.cache_root())["chats"]), len(td.load_bookmarks(self.cache_root(), self.CHAT)[0])), (left, left))

    def test_one_opened_or_moved_meanwhile_isnt_deleted(self):
        self.move(PERSONAL)
        delete = lambda: sharing.delete(self.profiles(), "chat", self.CHAT, WORK, self.root, self.home)
        with mock.patch.object(sharing, "recap_reads", side_effect=lambda *a: self.move(LAB)):
            self.assertEqual(delete(), {"ok": False, "message": "It was just moved to another account. Delete it there."})
        with mock.patch.object(sharing, "recap_reads", side_effect=lambda *a: self.open_on(LAB)):
            self.assertEqual(delete(), {"ok": False, "message": "It's open on lab. Exit it there first."})
        self.assertTrue(self.chat(LAB).exists())

    def test_keep_only_brings_the_newest_plan_and_what_an_earlier_version_left(self):
        said = [dict(e, slug="calm-red-owl") for e in self.said]
        write(self.chat(WORK), lines(*said))
        self.move(PERSONAL)
        plan = self.home / PERSONAL / "plans/calm-red-owl.md"
        os.unlink(plan)
        write(plan, "# Calm plan\n\nnewer\n")
        os.utime(plan, (self.now + 5,) * 2)
        for part in ("tasks", "uploads"):  # (shared by a version that left them each account's own)
            for p in (WORK, PERSONAL):
                if (self.home / p / part / self.CHAT).is_symlink():
                    os.unlink(self.home / p / part / self.CHAT)
            write(self.home / PERSONAL / part / self.CHAT / "one", "1")
        ok, message = sharing.keep_only_on(self.profiles(), self.CHAT, WORK, self.root, self.home)
        self.assertTrue(ok, message)
        self.assertIn("newer", (self.home / WORK / "plans/calm-red-owl.md").read_text())
        self.assertEqual([(self.home / WORK / part / self.CHAT / "one").exists() for part in ("tasks", "uploads")], [True, True])

    def test_a_background_chats_record_goes_with_its_last_copy(self):
        job = self.home / WORK / "jobs" / self.CHAT[:8] / "state.json"
        write(job, {"state": "done", "sessionId": self.CHAT, "name": "fix it", "cwd": str(self.folder)})
        self.move(PERSONAL)
        self.assertTrue(sharing.keep_only_on(self.profiles(), self.CHAT, PERSONAL, self.root, self.home)[0])
        self.assertTrue(sharing.delete(self.profiles(), "chat", self.CHAT, PERSONAL, self.root, self.home)["ok"])
        self.assertFalse(job.exists())

    def sweep(self):
        chats, plans = cleanup.kept_here(self.cache_root())
        return cleanup.sweep(self.home, self.cache_root(), self.profiles(), 30, chats, plans, self.now)

    def test_the_cleanup_leaves_what_belongs_to_a_chat_behind_a_link(self):
        old = self.now - 60 * 86400
        write(self.home / WORK / "tasks" / self.CHAT / "1.json", "{}\n")
        os.utime(self.home / WORK / "tasks" / self.CHAT, (old, old))
        os.utime(self.home / WORK / "file-history" / self.CHAT, (old, old))
        folder = self.chat(WORK).parent
        os.rename(folder, self.home / "elsewhere")
        os.symlink(self.home / "elsewhere", folder)
        self.sweep()
        self.assertEqual([(self.home / WORK / part / self.CHAT).exists() for part in ("tasks", "file-history")], [True, True])

    def test_the_cleanup_keeps_a_starred_claude_acp_chat_and_a_hidden_accounts_bookmarks(self):
        old = self.now - 60 * 86400
        os.utime(self.chat(WORK), (old, old))
        self.star("acp:claude-acp|" + self.CHAT)
        self.sweep()
        self.assertTrue(self.chat(WORK).exists())
        td.change_stars(self.cache_root(), "chats", "acp:claude-acp|" + self.CHAT, "", on=False)
        self.move(PERSONAL)
        os.unlink(td.state_dir(self.cache_root()) / td.MOVED_ACCOUNTS_FILE)
        os.utime(self.chat(WORK), (old, old))
        td.change_hidden(self.cache_root(), "accounts", add=PERSONAL)
        self.assertNotIn(self.CHAT, self.sweep().gone)
        self.assertTrue(self.chat(PERSONAL).exists())


class CleanupTests(SharedFixture):
    """Talpy Den's own cleanup and a chat that's shared, being opened or was just moved."""

    def setUp(self):
        super().setUp()
        self.old = self.now - 60 * 86400
        write(self.home / WORK / "tasks" / self.CHAT / "1.json", "{}\n")

    def age(self, *profiles):
        for p in profiles:
            os.utime(self.chat(p), (self.old, self.old))

    def sweep(self):
        import cleanup
        return cleanup.sweep(self.home, self.cache_root(), self.profiles(), 30, [], [], self.now)

    def test_one_just_moved_or_being_opened_stays(self):
        self.move(PERSONAL)
        self.age(WORK)
        self.assertEqual(self.sweep().chats, 0)
        os.unlink(td.state_dir(self.cache_root()) / td.MOVED_ACCOUNTS_FILE)
        with mock.patch.object(td, "starting_chats", return_value={self.CHAT: self.profiles()[:1]}):
            self.assertEqual(self.sweep().chats, 0)
        # (or since the cleanup began)
        looks = iter([{}, {self.CHAT: self.profiles()[:1]}])
        with mock.patch.object(td, "starting_chats", side_effect=lambda profiles: next(looks)):
            self.assertEqual(self.sweep().chats, 0)
        self.assertTrue(self.chat(WORK).exists() and self.chat(PERSONAL).exists())
        self.assertEqual(self.sweep().chats, 1)

    def test_the_copy_in_use_keeps_its_folders(self):
        self.move(PERSONAL)
        os.unlink(td.state_dir(self.cache_root()) / td.MOVED_ACCOUNTS_FILE)
        self.written_anew(PERSONAL, *self.said, self.entry("more", 3))
        self.age(WORK)
        self.sweep()
        self.assertFalse(self.chat(WORK).exists())
        for what in ("file-history", "tasks"):
            self.assertTrue(list((self.home / PERSONAL / what / self.CHAT).iterdir()), what)
        self.assertFalse(os.path.lexists(self.home / WORK / "file-history" / self.CHAT))


class RunsAsItDidTests(SharedFixture):
    """A chat moved to another account goes on in its permission mode, on its model and effort; one just starting is seen."""

    def ran(self, profile, model, effort, at):
        """What the chat's status line said on profile."""
        path = self.cache_root() / "statusline" / profile / f"{self.CHAT}.json"
        write(path, {"session_id": self.CHAT, "transcript_path": str(self.chat(profile)), "model": {"id": model},
                     "effort": {"level": effort}})
        os.utime(path, (at, at))

    def test_the_command_that_reopens_it_and_its_next_wake(self):
        self.said[0]["permissionMode"] = "plan"
        write(self.chat(WORK), lines(*self.said, reply("On it.", self.now - 500, model="claude-opus-5-5")))
        self.ran(WORK, "claude-opus-5-5[1m]", "xhigh", self.now - 500)
        self.ran(PERSONAL, "claude-opus-5-5", "low", self.now - 9000)   # (when it was there before)
        ok, _, command = sharing.continue_command(self.profiles(), self.CHAT, PERSONAL, self.root, self.home, "claude")
        self.assertTrue(ok)
        self.assertIn(f"--resume {self.CHAT} --permission-mode plan --model 'claude-opus-5-5[1m]' --effort xhigh", command)
        personal = sharing.named(self.profiles(), PERSONAL)
        self.assertEqual(td.chat_model(self.home, personal, self.CHAT, self.chat(PERSONAL)), ("claude-opus-5-5[1m]", "xhigh"))
        # it ran there since, on another effort: that one counts, there and when it's moved back
        self.ran(PERSONAL, "claude-opus-5-5", "medium", time.time() + 60)
        self.assertEqual(td.chat_model(self.home, personal, self.CHAT, self.chat(PERSONAL)), ("claude-opus-5-5", "medium"))
        # (work has a background job of it, which wakes it as it was)
        job = self.home / WORK / "jobs/9a8b7c6d/state.json"
        write(job, {"state": "done", "sessionId": self.CHAT, "respawnFlags": ["--effort", "xhigh", "--add-dir", "/tmp"]})
        os.utime(job, (self.now - 500, self.now - 500))
        self.move(WORK)
        flags = json.loads(job.read_text())["respawnFlags"]
        self.assertEqual(td.saved_flags(flags), {"mode": "plan", "model": "claude-opus-5-5", "effort": "medium"})
        self.assertEqual(flags[:2], ["--add-dir", "/tmp"])

    def replied(self, *more):
        """The chat on work, its last reply Opus 5.5's."""
        said = reply("On it.", self.now - 500)
        said["message"]["model"] = "claude-opus-5-5"
        write(self.chat(WORK), lines(*self.said, said, *more))

    def goes_on(self, on):
        """(the options claude --bg --resume is given for a message on that account, how its answer names them)."""
        with mock.patch.object(td, "start_background", return_value=(True, "", "9a8b7c6d")) as started:
            r = td.continue_chat(self.home, [], on, self.CHAT, text="hello", claude=str(self.bin / "claude"), force=True, wait=0)
        self.assertTrue(r["ok"], r)
        return started.call_args[1]["options"], r["message"]

    def test_a_shared_chat_goes_on_the_same_on_each_of_its_accounts(self):
        self.said[0]["permissionMode"] = "plan"
        self.replied()
        self.ran(WORK, "claude-opus-5-5[1m]", "xhigh", self.now - 500)
        work, personal = (sharing.named(self.profiles(), p) for p in (WORK, PERSONAL))
        self.assertEqual(td.kept_options(self.home, self.profiles(), self.CHAT, work), [])   # (work's alone: as Claude reopens it)
        self.assertTrue(sharing.share_with_all(self.profiles(), self.CHAT, self.root, WORK, self.home)[0])
        write(self.home / PERSONAL / "settings.json", {"effortLevel": "low"})
        same = ["--permission-mode", "plan", "--model", "claude-opus-5-5[1m]", "--effort", "xhigh"]
        # from personal's row: a message, in a terminal, and what Talpy Chat says it uses
        self.assertEqual(self.goes_on(PERSONAL)[0], same)
        self.assertEqual(td.kept_options(self.home, self.profiles(), self.CHAT, personal), same)
        self.assertIn(f"--resume {self.CHAT} --permission-mode plan --model 'claude-opus-5-5[1m]' --effort xhigh",
                      jump.resume_command_of(self.home, [], self.CHAT, PERSONAL)[2])
        now = lambda p: chatpick.options_now(self.home, p, self.CHAT, profiles=self.profiles())
        self.assertEqual((now(personal)["model"], now(personal)["effort"]), ("claude-opus-5-5[1m]", "xhigh"))
        # personal has a background job of it from before: woken as the chat ran since, on work
        job = self.home / PERSONAL / "jobs/9a8b7c6d/state.json"
        write(job, {"state": "done", "sessionId": self.CHAT, "respawnFlags": ["--model", "sonnet", "--effort", "low", "--add-dir", "/tmp"]})
        os.utime(job, (self.now - 9000, self.now - 9000))
        self.assertEqual(now(personal)["effort"], "xhigh")
        # (a model picked there: the effort stays the chat's)
        self.assertTrue(chatpick.set_options(self.home, [], PERSONAL, self.CHAT, model="opus", wait=0)["ok"])
        self.assertEqual(json.loads(job.read_text())["respawnFlags"],
                         ["--add-dir", "/tmp", "--model", "opus", "--effort", "xhigh", "--permission-mode", "plan"])
        os.utime(job, (self.now - 9000, self.now - 9000))
        self.assertEqual(self.goes_on(PERSONAL), ([], "Went on in the background on personal (Opus 5.5 · xhigh)"))
        self.assertEqual(td.saved_flags(json.loads(job.read_text())["respawnFlags"]),
                         {"mode": "plan", "model": "claude-opus-5-5[1m]", "effort": "xhigh"})
        # it ran on personal last from then on: its next message on work is as there
        self.ran(PERSONAL, "claude-opus-5-5", "high", time.time() + 60)
        self.assertEqual(self.goes_on(WORK)[0], ["--permission-mode", "plan", "--model", "claude-opus-5-5[1m]", "--effort", "high"])

    def test_the_effort_its_first_account_gave_it(self):
        """No effort known (a background chat that took the account's): the one of the account it ran on, not the other's."""
        self.replied()
        write(self.home / WORK / "jobs/9a8b7c6d/state.json", {"state": "done", "sessionId": self.CHAT, "respawnFlags": ["--model", "opus"]})
        write(self.home / PERSONAL / "settings.json", {"effortLevel": "low"})
        sharing.share_with_all(self.profiles(), self.CHAT, self.root, WORK, self.home)
        for settings, effort in (({"effortLevel": "xhigh"}, "xhigh"), ({"effortLevel": "low", "modelSettings": {"claude-opus-5-5": {"effortLevel": "max"}}}, "max"),
                                 ({"effortLevel": "low", "env": {"CLAUDE_CODE_EFFORT_LEVEL": "high"}}, "high")):
            with self.subTest(effort):
                write(self.home / WORK / "settings.json", settings)
                td._COMPACT_SETTINGS.clear()
                options = self.goes_on(PERSONAL)[0]
                self.assertEqual(options[options.index("--model"):], ["--model", "opus", "--effort", effort])

    def test_what_a_chat_ran_with_in_a_terminal_after_its_background_job(self):
        ultra = {"type": "attachment", "attachment": {"type": "ultra_effort_enter"}, "timestamp": iso(self.now - 499), "sessionId": self.CHAT}
        self.replied(ultra)
        job = self.home / WORK / "jobs/9a8b7c6d/state.json"
        write(job, {"state": "done", "sessionId": self.CHAT, "respawnFlags": ["--model", "opus", "--effort", "medium"]})
        os.utime(job, (self.now - 900, self.now - 900))
        self.goes_on(WORK)
        self.assertEqual(td.saved_flags(json.loads(job.read_text())["respawnFlags"])["effort"], "medium")
        os.utime(job, (self.now - 900, self.now - 900))
        self.ran(WORK, "claude-opus-5-5", "xhigh", self.now - 500)   # (with ultracode on: the status line says xhigh)
        self.goes_on(WORK)
        flags = td.saved_flags(json.loads(job.read_text())["respawnFlags"])
        self.assertEqual((flags["model"], flags["effort"]), ("opus", "ultracode"))

    def test_the_mode_it_was_last_in_not_an_older_background_jobs(self):
        # (its job's saved options name the mode it had there; you ran it in a terminal, or changed the mode there, since)
        job = self.home / WORK / "jobs/9a8b7c6d/state.json"
        said = lambda mode, at: dict(self.said[0], permissionMode=mode, timestamp=iso(at), uuid=f"p{at}")
        unsaid = lambda mode: {"type": "permission-mode", "permissionMode": mode, "sessionId": self.CHAT}
        old, late = self.now - 900, self.now - 100
        work = lambda: sharing.named(self.profiles(), WORK)
        for more, saved, status, mode in (
                ([said("default", late)], "auto", None, "default"),
                ([said("default", late), unsaid("default")], "acceptEdits", None, "default"),
                ([said("acceptEdits", late)], "default", None, "acceptEdits"),
                ([said("acceptEdits", old)], "default", None, "default"),   # (changed in the background, no message since)
                ([said("default", old)], "acceptEdits", None, "acceptEdits"),
                ([said("default", old), said("default", late)], "acceptEdits", None, "default"),
                # which came last isn't known: the one that asks
                ([said("acceptEdits", old), unsaid("default")], "acceptEdits", None, "default"),
                ([said("default", old)], "acceptEdits", late, "default"),
                ([said("acceptEdits", old)], "default", late, "default")):
            with self.subTest(more=more, saved=saved, status=status):
                self.replied(*more)
                write(job, {"state": "done", "sessionId": self.CHAT, "respawnFlags": ["--permission-mode", saved, "--model", "opus"]})
                os.utime(job, (self.now - 500, self.now - 500))
                if status:
                    self.ran(WORK, "claude-opus-5-5", "xhigh", status)
                self.assertEqual(td.ran_with(self.home, work(), self.CHAT)["mode"], mode)
        # (and so once it's shared)
        self.replied(said("default", late))
        write(job, {"state": "done", "sessionId": self.CHAT, "respawnFlags": ["--permission-mode", "auto"]})
        os.utime(job, (self.now - 500, self.now - 500))
        self.assertTrue(sharing.share_with_all(self.profiles(), self.CHAT, self.root, WORK, self.home)[0])
        self.assertEqual(self.goes_on(PERSONAL)[0][:2], ["--permission-mode", "default"])

    def test_one_that_is_just_starting_counts_as_open(self):
        self.move(PERSONAL)
        # (as Claude is before it has a session file: its command line alone names the chat)
        claude = subprocess.Popen(["claude", "-c", "read x", "--resume", self.CHAT], executable="/bin/sh", stdin=subprocess.PIPE,
                                  env={"HOME": str(self.home), "CLAUDE_CONFIG_DIR": str(self.home / PERSONAL)})
        self.addCleanup(lambda: (claude.kill(), claude.wait(), claude.stdin.close()))
        for to in (WORK, LAB):
            self.assertEqual(sharing.give_to(self.profiles(), self.CHAT, to, self.root, home=self.home)[0], None)
        self.assertEqual(sharing.keep_only_on(self.profiles(), self.CHAT, WORK, self.root, self.home),
                         (False, "It's open on personal. Exit it there first."))
        # its session file is there: that says what it has open
        write(self.home / PERSONAL / f"sessions/{claude.pid}.json", dict(session("other"), pid=claude.pid, procStart=None))
        self.assertNotIn(self.CHAT, td.starting_chats(self.profiles()))


if __name__ == "__main__":
    unittest.main()
