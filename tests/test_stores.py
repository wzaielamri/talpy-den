"""The other coding agents' chats (stores.py, and cleanup.py's --stored, --others, --free, --delete-chats): made-up homes
with each agent's files as its real program writes them."""
import claude_guard  # noqa: F401  (first: no test runs the real claude)
import contextlib
import io
import json
import os
import shutil
import signal
import sqlite3
import subprocess
import sys
import time
from pathlib import Path
from unittest import mock

from test_cleanup import A, DAY, Home, cleanup, dated_there, td
from test_remote import FakeSSH  # (a stand-in ssh: runs the command here, in a made-up home)

stores = cleanup.stores
OLD, NEW = 40, 2  # days


def answer(*args):
    """cleanup.py's answer to args."""
    out = io.StringIO()
    with mock.patch.object(sys, "stdout", out):
        cleanup.main(list(args))
    return json.loads(out.getvalue())


def uid(n):
    return "0a000000-0000-4000-8000-%012x" % n


class Agents(Home):
    """A home with each agent's chats: old ones, one that's new, and what must not be taken for a chat."""

    def setUp(self):
        super().setUp()
        self.looks = mock.patch.object(stores, "processes", return_value=[])
        self.processes = self.looks.start()
        self.addCleanup(lambda: self.looks.stop())

    def put(self, rel, text="{}", days=OLD):
        path = self.home / rel
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(text if isinstance(text, str) else json.dumps(text))
        t = self.now - days * DAY
        os.utime(str(path), (t, t))
        self.all_seen()
        return path

    def iso(self, days):
        return time.strftime("%Y-%m-%dT%H:%M:%S.000Z", time.gmtime(self.now - days * DAY))

    def gemini(self, n, days=OLD, project="shop", kind="main", said="hi", name="session-2026-01-01T10-00-%s.jsonl"):
        lines = [{"sessionId": uid(n), "kind": kind, "startTime": self.iso(days), "lastUpdated": self.iso(days)},
                 {"type": "user", "content": [{"text": "<session_context>\nThis is the Gemini CLI."}]}, {"$set": {"lastUpdated": self.iso(days)}}]
        lines += [{"type": "user", "content": [{"text": said}]}] if said else []
        self.put(".gemini/tmp/%s/.project_root" % project, "/w/" + (project if len(project) < 64 else "shop"))
        # (a name has the first 8 of the id: the last ones tell these apart)
        return self.put(".gemini/tmp/%s/chats/%s" % (project, name % uid(n)[-8:]), "\n".join(json.dumps(x) for x in lines) + "\n", days)

    def codex(self, n, days=OLD, top="sessions/2026/01/01", second="", source="cli"):
        said = {"type": "session_meta", "payload": {"id": uid(n), "cwd": "/w/shop", "source": source}}
        return self.put(".codex/%s/rollout-2026-01-01T10-00-00-%s%s.jsonl" % (top, uid(n), second), json.dumps(said) + "\n", days)

    def pi(self, n, days=OLD):
        said = {"type": "session", "id": uid(n), "cwd": "/w/shop", "timestamp": self.iso(days)}
        return self.put(".pi/agent/sessions/--w-shop--/2026-01-01T10-00-00-000Z_%s.jsonl" % uid(n), json.dumps(said) + "\n", days)

    def qwen(self, n, days=OLD, place="chats"):
        return self.put(".qwen/projects/-w-shop/%s/%s.jsonl" % (place, uid(n)), json.dumps({"sessionId": uid(n), "cwd": "/w/shop"}) + "\n", days)

    def kimi(self, n, days=OLD, **state):
        return self.put(".kimi-code/sessions/wd_shop/session_%s/state.json" % uid(n), dict({"cwd": "/w/shop"}, **state), days)

    def vibe(self, n, days=OLD, folder=None, **meta):
        said = dict({"session_id": uid(n), "bumped_at": self.iso(days), "environment": {"working_directory": "/w/shop"}, "loops": []}, **meta)
        return self.put(".vibe/logs/session/%s/meta.json" % (folder or "unified/" + uid(n)), said, days)

    def opencode(self, rows, table="session_v2"):
        path = self.home / ".local/share/opencode/opencode.db"
        path.parent.mkdir(parents=True, exist_ok=True)
        names = ["id", "parent_id", "directory", "time_updated"] + (["time_viewed", "time_busy", "time_idle", "time_archived"] if table == "session_v2" else [])
        with contextlib.closing(sqlite3.connect(str(path))) as db:
            db.execute("create table %s (%s)" % (table, ", ".join(n + (" integer" if "time" in n else " text") for n in names)))
            for r in rows:
                db.execute("insert into %s (%s) values (%s)" % (table, ",".join(names[:len(r)]), ",".join("?" * len(r))), r)
            db.commit()
        return path

    def goose(self, *rows, archived_at=", archived_at timestamp"):
        """rows: (when its last message was, s, its kind, when it was archived) of each chat, named by its number."""
        path = self.home / ".local/share/goose/sessions/sessions.db"
        path.parent.mkdir(parents=True, exist_ok=True)
        path.unlink() if path.exists() else None
        with contextlib.closing(sqlite3.connect(str(path))) as db:
            db.execute("create table sessions (id text, session_type text%s)" % archived_at)
            db.execute("create table messages (session_id text, created_timestamp)")
            for i, (at, kind, *archived) in enumerate(rows):
                db.execute("insert into sessions values (%s)" % ",".join("?" * (2 + bool(archived_at))), (str(i), kind, *(archived or [None]))[:2 + bool(archived_at)])
                if at != "none":
                    db.execute("insert into messages values (?, ?)", (str(i), at))
            db.commit()
        return path

    def ago(self, days):
        return int((self.now - days * DAY) * 1000)

    def store(self, agent):
        return stores.store_of(agent, self.home)

    def ids(self, agent):
        s = self.store(agent)
        return sorted(stores.session_of(s, c) for c in s.chats)

    def old(self, agent, keep=()):
        s, guard, stay = self.store(agent), cleanup.Guard(self.home, self.cache, 30, self.now, chats=keep, dry=True), {}
        go = cleanup.others_old(guard, s)[1]
        for c in (stores.closer(s, c) for c in s.chats if c.at < guard.cutoff):
            why = guard.why("other", [cleanup.talpys_id(s, c)], c.files, chat=c, store=s, closely=False)
            stay.update({stores.session_of(s, c): why} if why not in ("", "used") else {})
        return sorted(stores.session_of(s, c) for c in go), stay

    command = staticmethod(answer)


class CountTests(Agents):
    def test_codex(self):
        self.codex(1)
        self.codex(1, days=NEW, second="_" + uid(9))  # (reverted: the same chat goes on in a second file)
        self.codex(2, top="archived_sessions")
        self.codex(3)
        self.codex(4, source={"subagent": "review"})  # (no database says so)
        self.put(".codex/sessions/2026/01/01/notes.jsonl")
        with contextlib.closing(sqlite3.connect(str(self.home / ".codex/state_5.sqlite"))) as db:
            db.execute("create table threads (id text, updated_at integer, source text, agent_path text)")
            db.execute("insert into threads values (?, ?, '{\"subagent\":\"x\"}', null)", (uid(3), 1))
            db.execute("insert into threads values (?, ?, 'cli', null)", (uid(2), int(self.now - 5 * DAY)))
            db.commit()
        self.assertEqual(self.ids("codex-acp"), [uid(1), uid(2), uid(4)])
        self.assertEqual(self.old("codex-acp"), ([], {uid(4): "unread"}))  # (1 and 2 were used since: its file, its database)

    def test_gemini(self):
        a = self.gemini(1)
        again = self.gemini(1, project="0f" * 32)  # (as an older version named the project's folder)
        self.gemini(2, kind="subagent")
        empty = self.gemini(3, said="")
        self.gemini(4, name="session-2026-01-01T10-00-%s.json")
        anew = self.gemini(5, days=NEW, said="")
        with anew.open("a") as f:  # (its messages, set at once)
            f.write(json.dumps({"$set": {"messages": [{"type": "user", "content": [{"text": "hi"}]}]}}, separators=(",", ":")) + "\n")
        os.utime(str(anew), (self.now - NEW * DAY,) * 2)
        rest = [self.put(".gemini/tmp/shop/logs/session-%s.jsonl" % uid(1), "x" * 10),
                self.put(".gemini/tmp/shop/tool-outputs/session-%s/out.txt" % uid(1), "x" * 20),
                self.put(".gemini/tmp/shop/chats/%s/sub1.jsonl" % uid(1), "x" * 30),
                self.put(".gemini/tmp/shop/logs/session-sub1.jsonl", "x" * 40)]
        s = self.store("gemini")
        self.assertEqual([c.id for c in s.loose], [uid(3)])
        self.assertEqual(sorted(c.id for c in s.chats), [uid(1), uid(4), uid(5)])
        one = next(c for c in s.chats if c.id == uid(1))
        self.assertEqual(one.size, a.stat().st_size + again.stat().st_size + 100)
        self.assertEqual(stores.folder_of(s, one), "/w/shop")
        r = cleanup.delete_chats(cleanup.Guard(self.home, self.cache, 30), "gemini", None)
        self.assertEqual((sorted(r["gone"]), r["chats"], r["why"]), ([uid(1), uid(4)], 2, {}))
        self.assertFalse(any(p.exists() for p in [a, again, empty] + rest))

    def test_the_folders_that_are_no_chats(self):
        self.kimi(1)
        self.put(".kimi-code/sessions/.index-dirty/session_x.1", "")
        self.kimi(2, updatedAt=self.ago(NEW))  # (its own word: used since)
        self.kimi(3)
        self.put(".kimi-code/sessions/wd_shop/session_%s/cron/tasks/one.json" % uid(3))
        self.assertEqual(self.old("kimi-code"), (["session_" + uid(1)], {"session_" + uid(3): "schedule"}))
        self.vibe(1)
        self.vibe(2, folder="session_20260101_100000_0a000000", days=OLD)
        self.vibe(3, pinned_at=self.iso(50))
        self.vibe(4, loops=[{"every": "1h"}])
        self.vibe(5, bumped_at=self.iso(NEW))
        self.put(".vibe/logs/session/unified/child-1/log.jsonl")
        self.put(".vibe/logs/session/plugins/data/x/meta.json")
        self.assertEqual(self.old("mistral-vibe"), ([uid(1), uid(2)], {uid(3): "pinned", uid(4): "schedule"}))
        self.assertEqual(len(self.store("mistral-vibe").chats), 5)
        self.qwen(1)
        self.qwen(2, place="chats/archive")
        self.put(".qwen/projects/-w-shop/chats/%s.title.json" % uid(1), "x" * 7)
        self.put(".qwen/file-history/%s/a.txt" % uid(1), "x" * 5)
        self.put(".qwen/projects/-w-shop/chats/%s.title.json" % uid(3))  # (its chat is gone)
        s = self.store("qwen-code")
        self.assertEqual(self.ids("qwen-code"), [uid(1), uid(2)])
        self.assertEqual(s.size, sum(size for size in (c.size for c in s.chats)))
        self.assertEqual(sorted(c.size - os.path.getsize(c.files[0]) for c in s.chats), [0, 12])
        self.put(".copilot/session-state/%s/events.jsonl" % uid(1), "x")
        self.put(".copilot/session-state/%s/plan.md" % uid(2), "x")
        self.assertEqual(self.ids("github-copilot-cli"), [uid(1)])

    def test_databases_are_read_and_left_as_they_were(self):
        t = self.ago(OLD)
        path = self.opencode([("ses_a", None, "/w", t, None, t, t), ("ses_sub", "ses_a", "/w", t, None, t, t),
                              ("ses_seen", None, "/w", t, self.ago(NEW), t, t), ("ses_busy", None, "/w", t, None, t + 5, t)])
        self.assertEqual(self.old("opencode"), (["ses_a"], {"ses_busy": "work"}))
        self.assertEqual((len(self.store("opencode").chats), self.store("opencode").size), (3, path.stat().st_size))
        old = int(self.now - OLD * DAY)
        sessions = self.goose((old, "user"), (int(self.now - NEW * DAY), "acp"), (old, "sub_agent"), ("none", "user")).parent
        self.assertEqual((self.ids("goose"), self.old("goose")), (["0", "1"], (["0"], {})))
        self.assertEqual(sorted(os.listdir(str(sessions))) + sorted(os.listdir(str(path.parent))), ["sessions.db", "opencode.db"])

    def test_an_opencode_chat_is_as_new_as_its_subagents(self):
        rows = [("ses_%s" % i, parent and "ses_" + parent, "/w", self.ago(days), None, busy, None) for i, parent, days, busy in (
            ("a", None, OLD, None), ("a1", "a", OLD, None), ("a2", "a1", NEW, None), ("b", None, OLD, None), ("b1", "b", OLD, self.ago(OLD)),
            ("c", None, OLD, None), ("c1", "c", OLD, None), ("x", "gone", NEW, None), ("y", "z", NEW, None), ("z", "y", NEW, None))]
        self.opencode(rows + [("ses_d", None, "/w", self.ago(OLD), None, None, None), ("ses_d1", "ses_d", "/w", 5, None, None, None)])
        self.assertEqual(self.ids("opencode"), ["ses_a", "ses_b", "ses_c", "ses_d"])
        self.assertEqual(self.old("opencode"), (["ses_c"], {"ses_b": "work", "ses_d": "undated"}))

    def test_opencode_1_is_counted_and_cant_be_deleted_from(self):
        self.opencode([("ses_a", None, "/w", self.ago(OLD))], table="session")
        self.assertEqual(self.ids("opencode"), ["ses_a"])
        row = next(r for r in self.command("--stored")["rows"] if r["agent"] == "opencode")
        self.assertEqual((row["chats"], row["cant"], row["database"]), (1, "old", True))

    def test_what_cant_be_read_is_said(self):
        bad = self.put(".local/share/goose/sessions/sessions.db", "not a database at all, only some text")
        self.assertIn("sessions.db", self.store("goose").unread)
        os.unlink(str(bad))
        self.assertIsNone(self.store("goose"))
        self.pi(1)
        self.put(".pi/agent/settings.json", '{"sessionDir": "sessions-here"}')
        self.assertIn("depends on where", self.store("pi-acp").unread)
        self.put(".pi/agent/settings.json", '{not json')
        self.assertIn("settings.json", self.store("pi-acp").unread)
        rows = {r["agent"]: r for r in self.command("--stored")["rows"]}
        self.assertTrue(rows["pi-acp"]["unread"])
        if os.getuid():  # (root may read them all)
            self.codex(1)
            folder = self.home / ".codex/sessions/2026"
            os.chmod(str(folder), 0)
            self.addCleanup(os.chmod, str(folder), 0o700)
            self.assertTrue(self.store("codex-acp").unread)

    def test_their_folders_as_their_variables_and_settings_move_them(self):
        moved = str(self.home / "moved")
        with mock.patch.dict(os.environ, {"CODEX_HOME": moved, "KIMI_CODE_HOME": "~/k"}):
            self.assertEqual(stores.WHERE["codex-acp"](str(self.home), os.environ), moved)
            self.assertEqual(stores.WHERE["kimi-code"](str(self.home), os.environ), str(self.home / "k"))
        self.put(".vibe/config.toml", 'x = 1\n[session_logging]\nenabled = true\nsave_dir = "~/v"\n[other]\nsave_dir = "/no"\n')
        self.put(".qwen/settings.json", '{\n  // where\n  "advanced": {"runtimeOutputDir": "/data//q",},\n}\n')
        self.put(".pi/agent/settings.json", {"sessionDir": "/data/pi"})
        for agent, where in (("mistral-vibe", str(self.home / "v")), ("qwen-code", "/data//q"), ("pi-acp", "/data/pi")):
            self.assertEqual(stores.WHERE[agent](str(self.home), os.environ), where)

    def test_the_pages_rows_and_what_a_limit_deletes(self):
        self.gemini(1), self.gemini(2, days=NEW), self.gemini(3)
        self.kimi(1), self.vibe(1, created_worktree={"path": "/w/x"})
        self.opencode([("ses_a", None, "/w", self.ago(OLD), None, None, None)])
        td.change_stars(self.cache, "chats", "acp:gemini|" + uid(3))
        td.change_stars(self.cache, "chats", "acp:server-0123456789abcdef|ses_a")  # (a model server's: OpenCode's own chats)
        r = self.command("--stored", "--days", "30")
        rows = [x for x in r["rows"] if x["agent"] != "claude"]
        self.assertEqual([(x["name"], x["chats"], x.get("cant")) for x in rows],
                         [("Gemini CLI", 3, None), ("Kimi Code", 1, "ask"), ("Mistral Vibe", 1, "ask"), ("OpenCode", 1, "ask")])
        others = {o["agent"]: o for o in r["unused"][0]["others"]}
        self.assertEqual({a: (o["chats"], o["kept"]) for a, o in others.items()},
                         {"gemini": (1, 1), "kimi-code": (1, 0), "mistral-vibe": (1, 0), "opencode": (0, 1)})
        self.assertEqual(others["mistral-vibe"]["worktrees"], 1)
        self.assertEqual(r["unused"][0]["chats"], 0)  # (Claude's own)


class OldTests(Agents):
    """What makes a chat old, whichever agent's."""

    def test_a_time_that_isnt_understood_makes_none_old(self):
        unread = [None, 0, "", str(int(self.now)), "Mon, 01 Dec 2025 10:00:00 GMT", int(self.now / 60)]
        self.goose(*((t, "user") for t in [self.now - OLD * DAY] + unread))
        self.assertEqual(self.old("goose"), (["0"], {str(i): "undated" for i in range(1, 7)}))
        self.opencode([("ses_a", None, "/w", None, None, None, None), ("ses_b", None, "/w", "today", None, 5, 1)])
        self.assertEqual(self.old("opencode"), ([], {"ses_a": "undated", "ses_b": "undated"}))
        self.kimi(1, updatedAt="yesterday"), self.kimi(2, updatedAt=None)
        self.vibe(1, seen_at=0), self.vibe(2, seen_at=None)
        self.assertEqual(self.old("kimi-code"), (["session_" + uid(2)], {"session_" + uid(1): "undated"}))
        self.assertEqual(self.old("mistral-vibe"), ([uid(2)], {uid(1): "undated"}))
        self.codex(1), self.codex(2)
        with contextlib.closing(sqlite3.connect(str(self.home / ".codex/state_5.sqlite"))) as db:
            db.execute("create table threads (id text, updated_at, source text, agent_path text)")
            db.execute("insert into threads values (?, 'soon', 'cli', null)", (uid(1),))
            db.execute("insert into threads values (?, 1767225600, 'cli', null)", (uid(2),))
            db.commit()
        self.assertEqual(self.old("codex-acp"), ([uid(2)], {uid(1): "undated"}))
        rows = {r["agent"]: r.get("undated") for r in self.command("--stored", "--days", "30")["rows"]}
        self.assertEqual({a: rows[a] for a in ("goose", "opencode", "kimi-code", "mistral-vibe", "codex-acp")},
                         {"goose": 6, "opencode": 2, "kimi-code": 1, "mistral-vibe": 1, "codex-acp": 1})
        # (one you delete yourself goes all the same)
        self.assertEqual(self.command("--free", "goose", "--chats", "1")["free"], ["1"])

    def test_one_put_back_lately_isnt_old(self):
        self.pi(1), self.qwen(1), self.gemini(1), self.kimi(1), self.vibe(1), self.codex(1)
        six = [a for a in stores.NAMES if a not in stores.DATABASES + stores.NEVER]
        self.assertEqual([len(self.old(a)[0]) for a in six], [1] * 6)
        self.put_there.stop()   # (their dates are old, and they're here since now)
        try:
            self.assertEqual([self.old(a) for a in six], [([], {})] * 6)
            self.assertEqual(self.command("--delete-chats", "pi-acp", "--days", "30")["chats"], 0)
        finally:
            self.put_there.start()

    def test_an_id_in_two_places_is_one_chat(self):
        def pair(new):
            self.qwen(1), self.kimi(1), self.vibe(1), self.pi(1)
            self.put(".qwen/projects/-w-zoo/chats/%s.jsonl" % uid(1), json.dumps({"sessionId": uid(1), "cwd": "/w/zoo"}) + "\n", new)
            self.put(".kimi-code/sessions/wd_zoo/session_%s/state.json" % uid(1), {"cwd": "/w/zoo"}, new)
            self.vibe(1, days=new, folder="session_20260101_100000_0a000000")
            return self.put(".pi/agent/sessions/--w-zoo--/2026-02-01T10-00-00-000Z_%s.jsonl" % uid(1), json.dumps({"type": "session", "id": uid(1)}) + "\n", new)
        four = ("qwen-code", "kimi-code", "mistral-vibe", "pi-acp")
        new = pair(NEW)
        self.assertEqual([(len(self.store(a).chats), self.old(a)) for a in four], [(1, ([], {}))] * 4)
        for agent, chat in (("qwen-code", uid(1)), ("kimi-code", "session_" + uid(1)), ("mistral-vibe", uid(1))):
            r = self.command("--free", agent, "--days", "30", "--chats", chat)
            self.assertEqual((r["free"], r["gone"], r["why"]), ([], [], {chat: "used"}))
        r = self.command("--delete-chats", "pi-acp", "--days", "30")
        self.assertEqual((r["gone"], new.exists()), ([], True))
        # (both old: it's gone once none is left)
        new = pair(OLD + 1)
        self.assertEqual([len(self.old(a)[0]) for a in four], [1] * 4)
        one = self.store("qwen-code").chats[0]
        self.assertEqual((len(one.files), one.size), (2, sum(os.path.getsize(p) for p in one.files)))
        os.unlink(one.files[0])
        self.assertEqual(self.command("--free", "qwen-code", "--chats", uid(1))["gone"], [])
        self.assertEqual((self.command("--delete-chats", "pi-acp", "--days", "30")["gone"], new.exists()), ([uid(1)], False))


class ArchivedTests(Agents):
    """One archived at its agent never goes for its age. It's counted, and goes when you pick it."""

    def stays(self, agent, goes, archived):
        self.assertEqual(self.old(agent), ([goes], {archived: "archived"}))
        r = self.command("--stored", "--days", "30")
        self.assertEqual([x["chats"] for x in r["rows"] if x["agent"] == agent], [2])
        self.assertEqual([(o["chats"], o["kept"]) for o in r["unused"][0]["others"] if o["agent"] == agent], [(1, 1)])
        r = self.command("--free", agent, "--days", "30", "--chats", goes + "," + archived)
        self.assertEqual((r["free"], r["why"]), ([goes], {archived: "archived"}))
        self.assertEqual(self.command("--free", agent, "--chats", archived)["free"], [archived])

    def test_in_a_folder(self):
        self.codex(1), self.codex(2, top="archived_sessions")
        self.stays("codex-acp", uid(1), uid(2))
        self.qwen(1), self.qwen(2, place="chats/archive")
        self.stays("qwen-code", uid(1), uid(2))

    def test_in_its_own_file(self):
        self.kimi(1, archived=False), self.kimi(2, archived=True)
        self.stays("kimi-code", "session_" + uid(1), "session_" + uid(2))
        self.vibe(1, archived_at=None), self.vibe(2, archived_at=self.iso(OLD))
        self.stays("mistral-vibe", uid(1), uid(2))

    def test_in_a_database(self):
        old = self.ago(OLD)
        path = self.opencode([("ses_a", None, "/w", old, None, None, None, None), ("ses_b", None, "/w", old, None, None, None, old)])
        self.stays("opencode", "ses_a", "ses_b")
        with contextlib.closing(sqlite3.connect(str(path))) as db:  # (one that doesn't say who's archived: it can't be read)
            db.execute("alter table session_v2 rename column time_archived to archived")
            db.commit()
        self.assertTrue(self.store("opencode").unread)
        self.goose((old // 1000, "user"), (old // 1000, "user", "2026-01-01 10:00:00"))
        self.stays("goose", "0", "1")
        self.goose((old // 1000, "user"), archived_at="")  # (an older goose's)
        self.assertEqual(self.old("goose"), ([], {"0": "archived"}))

    def test_beside_a_current_copy(self):
        self.codex(1, top="archived_sessions"), self.codex(1, days=OLD - 1, second="_" + uid(9))
        self.qwen(1, days=OLD - 1), self.qwen(1, place="chats/archive")
        self.kimi(1), self.vibe(1)
        self.put(".kimi-code/sessions/wd_zoo/session_%s/state.json" % uid(1), {"archived": True}, OLD + 1)
        self.vibe(1, days=OLD + 1, folder="session_20260101_100000_0a000000", archived_at=self.iso(OLD + 1))
        self.assertEqual([self.old(a) for a in ("codex-acp", "qwen-code", "mistral-vibe")], [([], {uid(1): "archived"})] * 3)
        self.assertEqual(self.old("kimi-code"), ([], {"session_" + uid(1): "archived"}))

    def test_archived_since_the_look(self):
        """What the core asks the agent for goes by another look; Codex's go one by one after one look at all."""
        path = self.opencode([("ses_a", None, "/w", self.ago(OLD))])
        ask = ("--free", "opencode", "--days", "30", "--chats", "ses_a")
        look = self.command(*ask)
        self.assertEqual(look["free"], ["ses_a"])
        with contextlib.closing(sqlite3.connect(str(path))) as db:
            db.execute("update session_v2 set time_archived = 1")
            db.commit()
        self.assertNotEqual(look["files"]["ses_a"][str(path)], stores.mtime_ns(path))  # (it no longer holds, and is asked anew)
        self.assertEqual(self.command(*ask)["why"], {"ses_a": "archived"})
        self.codex(1), self.codex(2)
        guard = cleanup.Guard(self.home, self.cache, 30)
        s, found = cleanup.chosen(guard, "codex-acp", None)
        (self.home / ".codex/archived_sessions").mkdir()
        os.rename(found[0].files[0], str(self.home / ".codex/archived_sessions" / os.path.basename(found[0].files[0])))
        with mock.patch.object(stores, "by_command", return_value="") as command:
            self.assertEqual([bool(guard.delete("other", [c.id], c.files, chat=c, store=s, command="codex")) for c in found], [True, False])
        self.assertEqual(command.call_count, 1)
        self.assertEqual(self.old("codex-acp")[1], {found[0].id: "archived"})


class RunsTests(Agents):
    """Which chats stay while an agent runs that Talpy Den didn't start."""

    def runs(self, *words, agent="pi-acp", cwd="/w/shop", own=(), **more):
        folder = self.home / "proc" / str(len(os.listdir(str(self.home))))
        folder.mkdir(parents=True, exist_ok=True)
        (folder / "environ").write_text("HOME=" + more.get("home", str(self.home)))
        for name, to in (("cwd", cwd), ("root", "/")):
            with contextlib.suppress(FileExistsError):
                (folder / name).symlink_to(to)
        p = stores.Process(more.get("pid", 4242), more.get("parent", 1), more.get("group", 4242), list(words), more.get("exe", ""), str(folder))
        self.processes.return_value = [p]
        s, guard = self.store(agent), cleanup.Guard(self.home, self.cache, None, own=own)
        return {stores.session_of(s, c): guard.why("other", [c.id], c.files, chat=c, store=s) for c in s.chats}

    def test_pi_keeps_every_chat(self):
        self.pi(1)
        self.assertEqual(self.runs("pi"), {uid(1): "running"})
        self.assertEqual(self.runs("node", "--no-warnings", "/usr/lib/node_modules/@earendil-works/pi-coding-agent/dist/cli.js"), {uid(1): "running"})
        self.assertEqual(self.runs("sh", "-c", "pi"), {uid(1): ""})
        self.assertEqual(self.runs("pi", own=("4242",)), {uid(1): ""})  # (Talpy Den's own)
        self.assertEqual(self.runs("pi", parent=77, own=("77",)), {uid(1): ""})  # (pi-acp starts pi)
        self.assertEqual(self.runs("pi", home=str(self.home / "elsewhere")), {uid(1): ""})  # (its chats are others)
        self.processes.return_value = None
        s = self.store("pi-acp")
        self.assertEqual(stores.Open(s, self.home).has(s, s.chats[0]), "unsure")
        with mock.patch.object(stores, "Open", side_effect=stores.Unread("locked")):   # (nothing goes, nor the next one)
            r = self.command("--free", "pi-acp", "--chats", uid(1))
            self.assertEqual((r["ok"], r["message"].endswith("locked")), (False, True))

    def test_gemini_keeps_its_folders(self):
        self.gemini(1), self.gemini(2, project="api")
        self.assertEqual(self.runs("node", "/usr/bin/gemini", agent="gemini"), {uid(1): "open", uid(2): ""})
        self.assertEqual(self.runs("/usr/bin/env", "node", "/usr/bin/gemini", agent="gemini"), {uid(1): "open", uid(2): ""})
        self.assertEqual(self.runs("node", "/usr/bin/gemini", "--acp", agent="gemini"), {uid(1): "running", uid(2): "running"})

    def test_opencodes_background_server_keeps_none(self):
        self.opencode([("ses_a", None, "/w", self.ago(OLD), None, None, None)])
        self.assertEqual(self.runs("/usr/bin/opencode", "serve", "--service", agent="opencode"), {"ses_a": ""})
        self.assertEqual(self.runs("/usr/bin/opencode", agent="opencode"), {"ses_a": "running"})

    def test_qwen_says_which(self):
        self.qwen(1), self.qwen(2)
        self.put(".qwen/sessions/%d.json" % os.getpid(), {"pid": os.getpid(), "sessionId": uid(1)})
        self.assertEqual(self.runs("node", "/usr/bin/qwen", agent="qwen-code", pid=os.getpid()), {uid(1): "open", uid(2): ""})
        self.assertEqual(self.runs("node", "/usr/bin/qwen", "--acp", agent="qwen-code"), {uid(1): "running", uid(2): "running"})

    def test_kimi_keeps_every_chat(self):
        """(it deletes one that's open in another of its processes)"""
        self.kimi(1)
        self.assertEqual(self.runs("kimi-code", agent="kimi-code"), {"session_" + uid(1): "running"})  # (the name it gives itself)
        self.assertEqual(self.runs("node", "/usr/bin/kimi", "acp", agent="kimi-code"), {"session_" + uid(1): "running"})
        self.assertEqual(self.runs("kimi-code", agent="kimi-code", own=("4242",)), {"session_" + uid(1): ""})

    def test_a_real_process(self):
        self.pi(1)
        program = self.home / "bin/pi"
        program.parent.mkdir()
        # (a shell that waits for a line: a copy of sleep ends at once where one program is all of coreutils, by its name)
        shutil.copy(shutil.which("sh"), str(program))
        self.looks.stop()
        with subprocess.Popen([str(program), "-c", "read line"], stdin=subprocess.PIPE, cwd=str(self.home), env=dict(os.environ)) as p:
            try:
                time.sleep(0.05)  # (its program is in place once it's exec'd)
                s = self.store("pi-acp")
                self.assertEqual(stores.Open(s, self.home).why, "running")
                self.assertEqual(stores.Open(s, self.home, [str(p.pid)]).why, "")
            finally:
                p.kill()
                self.looks.start()


class DeleteTests(Agents):
    def test_pis_chats(self):
        a, b, c = self.pi(1), self.pi(2, days=NEW), self.pi(3)
        td.change_stars(self.cache, "chats", "acp:pi-acp|" + uid(3))
        r = self.command("--delete-chats", "pi-acp", "--days", "30")
        self.assertEqual((r["chats"], r["gone"], r["more"], r["bytes"] > 0), (1, [uid(1)], False, True))
        self.assertEqual([p.exists() for p in (a, b, c)], [False, True, True])
        # (one you delete yourself: starred, its star goes too)
        self.assertEqual(self.command("--delete-chats", "pi-acp", "--chats", uid(3))["gone"], [uid(3)])
        self.assertEqual((c.exists(), td.load_stars(self.cache)["chats"]), (False, []))

    def test_what_stays_as_it_goes(self):
        """Looked at again right before: one opened in Talpy Den, one used since, a list of what's kept that can't be read."""
        a, b = self.pi(1), self.pi(2)
        self.assertEqual(self.command("--delete-chats", "pi-acp", "--days", "30", "--open", uid(1))["gone"], [uid(2)])
        self.assertTrue(a.exists())
        guard = cleanup.Guard(self.home, self.cache, 30)
        s, found = cleanup.chosen(guard, "pi-acp", None)
        os.utime(str(a))
        self.assertEqual(guard.delete("other", [uid(1)], found[0].files, chat=found[0], store=s), "used")
        os.utime(str(a), (1, 1))
        state = td.state_dir(self.cache)
        (state / "stars.json").write_text("{")
        r = self.command("--delete-chats", "pi-acp", "--days", "30")
        self.assertEqual((r["ok"], a.exists()), (False, True))
        self.assertIn("stars.json", r["message"])
        os.unlink(str(state / "stars.json"))
        (state / "cleanup-kept").mkdir(parents=True)
        (state / "cleanup-kept" / ("a" * 32 + ".json")).write_text(json.dumps({"at": 1, "chats": ["acp:pi-acp|" + uid(1)], "plans": []}))
        self.assertEqual(self.command("--delete-chats", "pi-acp", "--days", "30")["gone"], [])  # (another computer's star)

    def test_what_is_open_in_any_window_or_was_opened_lately_stays(self):
        """As the state folder says right before each, not only as the core that asks says when it begins."""
        a, b, c, d = (self.pi(n) for n in (1, 2, 3, 4))
        self.opened({"acp:pi-acp|" + uid(1): 5, "acp:pi-acp|" + uid(2): 35})
        self.open_now("acp:pi-acp|" + uid(3))
        self.assertEqual([x["chats"] for x in self.command("--others", "30")["agents"]], [2])
        remove = cleanup.remove

        def going(path):
            self.open_now(*["acp:pi-acp|" + uid(n) for n in (2, 3, 4) if uid(n) not in path])
            return remove(path)
        with mock.patch.object(cleanup, "LOOK_AGAIN_S", 60), mock.patch.object(cleanup, "remove", going):
            r = self.command("--delete-chats", "pi-acp", "--days", "30")
        self.assertEqual((r["chats"], a.exists(), c.exists(), b.exists() + d.exists()), (1, True, True, 1))
        # (one you picked goes, open or not: the core closes it first)
        self.assertEqual(self.command("--delete-chats", "pi-acp", "--chats", uid(3))["gone"], [uid(3)])

    @mock.patch.object(td, "start_cleanup")
    def test_a_later_choice_stops_it(self, _start):
        a, b = self.pi(1), self.pi(2)
        self.command("--set", "talpy", "30", "--every")
        at = str(self.command("--others-due")["at"])
        asks = (("--others", "30"), ("--free", "pi-acp", "--days", "30", "--chats", uid(1)), ("--delete-chats", "pi-acp", "--days", "30"))
        for choice in (("talpy", "90", "--every"), ("talpy", "3649", "--every"), ("claude",), ("talpy", "30")):
            time.sleep(0.002)
            self.command("--set", *choice)
            for ask in asks:
                r = self.command(*ask, "--choice", at)
                self.assertEqual((r["ok"], r["message"]), (False, "The Old chats setting was changed, so no more chats are deleted"), (choice, ask))
        self.command("--set", "talpy", "7", "--every")   # (a shorter one doesn't)
        remove = cleanup.remove

        def going(path):
            self.command("--set", "talpy", "3649", "--every")
            return remove(path)
        with mock.patch.object(cleanup, "LOOK_AGAIN_S", 60), mock.patch.object(cleanup, "remove", going):
            r = self.command("--delete-chats", "pi-acp", "--days", "30", "--choice", at)
        self.assertEqual((r["ok"], r["chats"], len(r["gone"]), a.exists() + b.exists()), (False, 1, 1, 1))

    def test_claudes_run_holds_no_other_agents_chat_up(self):
        chat = self.pi(1)
        with td.own_lock(self.cache, cleanup.LOCK_NAME), mock.patch.object(cleanup, "LOCK_WAIT_S", 0):
            self.assertEqual(self.command("--delete-chats", "pi-acp", "--chats", uid(1))["gone"], [uid(1)])
        self.assertFalse(chat.exists())
        # on a host, where another computer's part goes on, it isn't waited for: what stays was told before
        self.pi(2)
        with td.own_lock(self.cache, cleanup.CHATS_LOCK), mock.patch.object(cleanup, "LOCK_WAIT_S", 0):
            with self.assertRaisesRegex(OSError, "Another computer"):
                cleanup.others_action(self.home, self.cache, "--delete-chats", "pi-acp", 30, None, set(), set(), remote_run=True)

    def test_geminis_links_are_never_followed(self):
        other = self.put("elsewhere/session-state/mine.txt").parent
        self.put("elsewhere/session-mine.jsonl")
        self.gemini(1)
        self.put(".gemini/tmp/shop/chats/session-a.jsonl", json.dumps({"sessionId": "state", "kind": "main"}) + '\n{"type": "user", "content": "hi"}\n')
        self.put(".gemini/tmp/shop/chats/session-b.jsonl", json.dumps({"sessionId": "mine", "kind": "main"}) + '\n{"type": "user", "content": "hi"}\n')
        for name in ("tool-outputs", "logs"):
            shutil.rmtree(str(self.home / ".gemini/tmp/shop" / name), ignore_errors=True)
            (self.home / ".gemini/tmp/shop" / name).symlink_to(self.home / "elsewhere")
        theirs = self.put("other/chats/session-c.jsonl", json.dumps({"sessionId": "work-1", "kind": "main"}) + '\n{"type": "user", "content": "hi"}\n')
        self.put("other/chats/work-1/file.txt")
        (self.home / ".gemini/tmp/linked").mkdir()
        (self.home / ".gemini/tmp/linked/chats").symlink_to(theirs.parent)
        r = self.command("--delete-chats", "gemini", "--days", "30")
        self.assertEqual(set(r["gone"]), {uid(1), "mine", "state"})
        self.assertTrue(other.exists() and (other.parent / "session-mine.jsonl").exists() and theirs.exists() and (theirs.parent / "work-1").exists())

    def test_what_a_gemini_project_keeps_is_no_chats(self):
        kept = [self.put(".gemini/tmp/shop/" + p) for p in ("memory/MEMORY.md", "plans/a.md", "checkpoints/undo.json", "shell_history")]
        own = self.put(".gemini/tmp/shop/%s/todos.json" % uid(1))
        self.gemini(1)
        for name in ("memory", "plans", "checkpoints", "shell_history"):
            self.put(".gemini/tmp/shop/chats/session-%s.jsonl" % name, json.dumps({"sessionId": name, "kind": "main"}) + '\n{"type": "user", "content": "hi"}\n')
        self.assertEqual(self.command("--delete-chats", "gemini", "--days", "30")["chats"], 5)
        self.assertEqual([p.exists() for p in kept] + [own.exists()], [True] * 4 + [False])

    def test_a_pipe_isnt_waited_for(self):
        path = str(self.home / "pipe.jsonl")
        os.mkfifo(path)
        self.addCleanup(signal.signal, signal.SIGALRM, signal.signal(signal.SIGALRM, lambda *_: self.fail("it waits")))
        self.addCleanup(signal.alarm, 0)
        signal.alarm(5)
        self.assertEqual((stores.json_file(path), stores.first_line(path), stores.head_of(path)), ({}, {}, ""))

    def codex_program(self, script, version="0.180.0"):
        path = self.home / "bin/codex"
        path.parent.mkdir(exist_ok=True)
        path.write_text('#!/bin/sh\n[ "$1" = --version ] && { echo "codex-cli %s"; exit; }\n%s\n' % (version, script))
        path.chmod(0o755)
        patch = mock.patch.dict(os.environ, {"PATH": str(path.parent) + os.pathsep + "/usr/bin:/bin"})
        patch.start()
        self.addCleanup(patch.stop)

    def test_codexs_own_command(self):
        a, b, c = self.codex(1), self.codex(2), self.codex(3)
        # (it says it did with 2, and refuses 3)
        self.codex_program('[ "$1 $2" = "delete --force" ] || exit 9\ncase $3 in *1) rm "$HOME"/.codex/sessions/*/*/*/*"$3".jsonl;; *3) echo "it is open"; exit 1;; esac')
        r = self.command("--delete-chats", "codex-acp", "--days", "30")
        self.assertEqual((r["gone"], r["why"], r["errors"]), ([uid(1)], {uid(2): "refused", uid(3): "refused"}, []))
        self.assertEqual([p.exists() for p in (a, b, c)], [False, True, True])
        self.codex_program("rm -rf nothing", version="0.139.0")
        self.assertEqual(set(self.command("--delete-chats", "codex-acp", "--days", "30")["why"].values()), {"older"})

    def test_no_codex_here(self):
        self.codex(1)
        with mock.patch.object(stores, "codex_command", return_value=None):
            self.assertEqual(self.command("--delete-chats", "codex-acp", "--days", "30")["why"], {uid(1): "missing"})
            self.assertEqual(next(r for r in self.command("--stored")["rows"] if r["agent"] == "codex-acp")["cant"], "missing")

    def test_what_the_core_asks_the_agent_for(self):
        self.qwen(1), self.qwen(2, days=NEW), self.qwen(3)
        td.change_stars(self.cache, "chats", "acp:qwen-code|" + uid(3))
        r = self.command("--others", "30")
        self.assertEqual([(a["agent"], a["ids"], a["kept"]) for a in r["agents"]], [("qwen-code", [[uid(1), "/w/shop"]], 1)])
        asked = ",".join(uid(n) for n in (1, 2, 3, 4))
        r = self.command("--free", "qwen-code", "--days", "30", "--chats", asked)
        self.assertEqual((r["free"], r["gone"], r["why"]), ([uid(1)], [uid(4)], {uid(2): "used", uid(3): "kept"}))
        # (what that holds by: once any of it changes, the core asks anew)
        stamp = r["stamp"]
        self.assertEqual(stamp, cleanup.kept_stamp(self.cache))
        for change in (lambda: td.change_stars(self.cache, "chats", A), lambda: self.opened({A: 1}), lambda: self.open_now(A), self.talpy,
                       lambda: td.note_moved_account(self.cache, A, "work"),
                       lambda: td.note_kept(self.cache, json.dumps({"by": "a" * 32, "at": 1, "chats": [A], "plans": []}))):
            stamp = cleanup.kept_stamp(self.cache)
            time.sleep(0.002)
            change()
            self.assertNotEqual(stamp, cleanup.kept_stamp(self.cache))
        self.assertFalse(self.command("--delete-chats", "qwen-code", "--days", "30")["ok"])  # (asked itself, never by its files)
        self.assertTrue(self.qwen(1).exists())

    def test_a_look_says_when_a_chats_files_were_written(self):
        log, state = self.qwen(1), self.kimi(1)
        wire = self.put(".kimi-code/sessions/wd_shop/session_%s/wire.jsonl" % uid(1), "x")
        path = self.opencode([(uid(1), None, "/w", self.ago(OLD), None, None, None)])
        self.qwen(2, days=NEW)
        chat = "session_" + uid(1)
        for agent, ident, paths in (("qwen-code", uid(1), [log]), ("kimi-code", chat, [state, state.parent, wire]),
                                    ("opencode", uid(1), [path, str(path) + "-wal"])):
            ask = ("--free", agent, "--chats", ident + "," + uid(2))
            r = self.command(*ask, "--days", "30")
            self.assertEqual(r["files"], {ident: {str(p): stores.mtime_ns(p) for p in paths}}, agent)
            self.assertEqual(self.command(*ask)["files"], {})  # (one you pick goes, used since or not)
        # (a database's are from before it's read: one written meanwhile isn't what was looked at)
        read, was = stores.database, stores.mtime_ns(path)

        def written(*args):
            rows = read(*args)
            os.utime(str(path))
            return rows
        with mock.patch.object(stores, "database", written):
            self.assertEqual(self.command("--free", "opencode", "--days", "30", "--chats", uid(1))["files"][uid(1)][str(path)], was)

    def test_what_is_put_back_isnt_old(self):
        self.pi(1), self.pi(2)
        path = self.opencode([(uid(n), None, "/w", self.ago(40), None, None, None) for n in (1, 2)])
        daily = lambda: {a["agent"]: (a["chats"], a.get("back", 0)) for a in self.command("--others", "30", "--daily")["agents"]}  # noqa: E731
        self.assertEqual(daily(), {"opencode": (2, 0), "pi-acp": (2, 0)})
        # one deleted by OpenCode, then the database back as it was before that; pi's folder away for a run
        before, sessions = path.read_bytes(), self.home / ".pi/agent/sessions"
        with contextlib.closing(sqlite3.connect(str(path))) as db:
            db.execute("delete from session_v2 where id = ?", (uid(1),))
            db.commit()
        self.assertEqual(self.command("--free", "opencode", "--days", "30", "--chats", uid(1) + "," + uid(2))["gone"], [uid(1)])
        path.write_bytes(before)
        sessions.rename(self.home / "away")
        self.assertEqual(daily(), {"opencode": (1, 1)})
        (self.home / "away").rename(sessions)
        self.assertEqual(self.command("--free", "opencode", "--days", "30", "--chats", uid(1))["why"], {uid(1): "back"})
        self.assertEqual(self.command("--delete-chats", "pi-acp", "--days", "30")["chats"], 0)
        stored = self.command("--stored", "--days", "30")["unused"][0]["others"]
        self.assertEqual({o["agent"]: (o["chats"], o.get("back", 0)) for o in stored}, {"opencode": (1, 1), "pi-acp": (0, 2)})
        self.assertEqual(daily(), {"opencode": (1, 1)})
        # (one that can't be read for a day keeps what's known of it)
        path.write_bytes(b"not a database")
        daily()
        path.write_bytes(before)
        self.assertEqual(daily(), {"opencode": (1, 1)})

    def test_never_all_of_them_for_want_of_a_word(self):
        self.pi(1)
        with mock.patch.object(sys, "stderr", io.StringIO()), self.assertRaises(SystemExit):
            cleanup.main(["--delete-chats", "pi-acp"])

    def test_a_look_for_a_question_forgets_nothing(self):
        star = "acp:pi-acp|" + uid(1)   # (its folder is on a disk that isn't mounted now)
        td.change_stars(self.cache, "chats", star)
        ask = ("--free", "pi-acp", "--chats", uid(1))
        self.assertEqual(self.command(*ask, "--look")["gone"], [uid(1)])
        self.assertEqual([i["id"] for i in td.load_stars(self.cache)["chats"]], [star])
        self.command(*ask)
        self.assertEqual(td.load_stars(self.cache)["chats"], [])

    def test_what_talpy_den_kept_of_it_goes(self):
        td.change_stars(self.cache, "chats", "acp:opencode|ses_a", "lab")
        td.change_stars(self.cache, "chats", "acp:server-00ff|ses_a", "lab")
        td.change_stars(self.cache, "chats", "acp:opencode|ses_a")
        td.change_stars(self.cache, "chats", "acp:goose|ses_a", "lab")
        td.change_dismissed(self.cache, add="acp:opencode|ses_a@lab")
        td.change_dismissed(self.cache, add="acp:opencode|ses_b@lab")
        cleanup.forget_others(self.cache, "opencode", ["ses_a"], "lab")
        self.assertEqual([(i["id"], i["host"]) for i in td.load_stars(self.cache)["chats"]], [("acp:opencode|ses_a", ""), ("acp:goose|ses_a", "lab")])
        self.assertEqual(list(td.load_dismissed(self.cache)), ["acp:opencode|ses_b@lab"])


class ChoiceTests(Agents):
    """Nothing of another agent changes before a choice is made for every agent."""

    def setUp(self):
        super().setUp()
        self.settings = self.home / ".gemini/settings.json"
        patch = mock.patch.object(td, "start_cleanup")
        patch.start()
        self.addCleanup(patch.stop)

    def said(self):
        return json.loads(self.settings.read_text())

    def test_geminis_own_cleanup(self):
        before = {"ui": {"theme": "x"}, "general": {"vimMode": True}}
        self.put(".gemini/settings.json", before)
        self.command("--set", "talpy", "3649")
        self.assertEqual(self.said(), before)
        self.assertEqual(self.command("--set", "talpy", "3649", "--every")["every"], True)
        self.assertEqual(self.said()["general"], {"vimMode": True, "sessionRetention": {"enabled": False}})
        self.run_here()
        self.command("--set", "talpy", "30")  # (another front end's choice, for Claude's chats alone: Gemini CLI's own stays off)
        self.assertEqual((self.said()["general"]["sessionRetention"], self.command("--setting")["every"]), ({"enabled": False}, False))
        self.assertEqual(self.command("--status")["geminiRisk"], {"days": 30, "chats": 0})
        self.command("--set", "claude")
        self.assertEqual((self.said(), self.command("--status")["geminiRisk"]), (before, None))
        self.settings.write_text(json.dumps({"general": {"sessionRetention": {"enabled": True, "maxAge": "14d"}}}))
        self.command("--set", "talpy", "30", "--every")
        self.command("--set", "claude")
        self.assertEqual(self.said(), {"general": {"sessionRetention": {"enabled": True, "maxAge": "14d"}}})
        self.command("--set", "talpy", "30", "--every")
        self.settings.write_text(json.dumps({"general": {"sessionRetention": {"enabled": True, "maxAge": "7d"}}}))  # (changed since)
        self.command("--uninstall")
        self.assertEqual(self.said()["general"]["sessionRetention"], {"enabled": True, "maxAge": "7d"})

    def test_a_file_made_for_it_goes_again(self):
        (self.home / ".gemini").mkdir()
        self.command("--set", "talpy", "3649", "--every")
        self.assertEqual(self.said(), {"general": {"sessionRetention": {"enabled": False}}})
        self.run_here()
        self.command("--set", "claude")
        self.assertFalse(self.settings.exists())

    def test_one_with_comments_is_left_alone(self):
        text = '{\n  // mine\n  "ui": {}\n}\n'
        self.put(".gemini/settings.json", text)
        r = self.command("--set", "talpy", "3649", "--every")
        self.assertEqual((r["ok"], self.settings.read_text()), (False, text))
        self.assertIn("Gemini CLI keeps deleting old chats", r["message"])
        off = '{\n  // mine\n  "general": {"sessionRetention": {"enabled": false}}\n}\n'
        self.settings.write_text(off)
        self.assertTrue(self.command("--set", "talpy", "3649", "--every")["ok"])

    def test_asking_names_who_deletes(self):
        for name in ("work", "personal"):
            shutil.rmtree(str(self.home / (".claude-" + name)))
        self.assertFalse(self.command("--ask")["ask"])
        self.put(".gemini/settings.json", {"general": {"sessionRetention": {"maxAge": "2w"}}})
        r = self.command("--ask")
        self.assertEqual((r["ask"], r["agents"]), (True, [{"name": "Gemini CLI", "days": 14}]))
        self.put(".gemini/settings.json", {"general": {"sessionRetention": {"enabled": False}}})
        self.assertFalse(self.command("--ask")["ask"])

    def test_a_folder_of_geminis_alone_isnt_gemini_cli(self):
        self.put(".gemini/GEMINI.md", "")
        self.put(".gemini/antigravity/brain/x")
        said = lambda: [a["name"] for a in self.command("--ask")["agents"]]  # noqa: E731
        self.assertEqual(said(), ["Claude Code"])
        (self.home / ".gemini/tmp").mkdir()
        self.assertEqual(said(), ["Claude Code", "Gemini CLI"])

    def test_the_daily_run(self):
        due = lambda *more: self.command("--others-due", *more)["due"]  # noqa: E731
        self.command("--set", "talpy", "30")
        self.assertEqual(due(), [])
        self.command("--set", "talpy", "3649", "--every")
        self.assertEqual(due(), [])
        self.command("--set", "talpy", "30", "--every")
        self.assertEqual((due(), due(), due("--hosts", "lab,web")), ([""], [], ["lab", "web"]))
        self.command("--others-ran", json.dumps({"chats": 3, "ok": True}), "--host", "lab")
        self.assertEqual(due("--hosts", "lab"), [])
        self.assertEqual(cleanup.load_others(self.cache)["lab"]["chats"], 3)
        time.sleep(0.01)
        self.command("--set", "talpy", "90", "--every")  # (another choice: at once)
        self.assertEqual(due("--hosts", "lab"), ["", "lab"])
        later = time.time() + DAY + 1
        self.assertEqual(cleanup.others_due(self.cache, ["lab"], now=later)["due"], ["", "lab"])


class OnAHostTests(FakeSSH):
    """stores.py on a host: loaded before cleanup.py's script, on python3's stdin there."""

    @dated_there()
    def test_its_chats_are_counted_and_deleted_there(self):
        now = time.time()
        folder = self.fake_home / ".gemini/tmp/shop/chats"
        folder.mkdir(parents=True)
        (folder.parent / ".project_root").write_text("/w/shop")
        files = [folder / ("session-2026-01-01T10-00-%08d.jsonl" % n) for n in (1, 2, 3)]
        for n, path in enumerate(files, 1):
            path.write_text(json.dumps({"sessionId": uid(n), "kind": "main"}) + '\n{"type": "user", "content": "hi"}\n')
            os.utime(str(path), (now - OLD * DAY,) * 2)
        td.change_stars(td.cache_dir(Path.home()), "chats", "acp:gemini|" + uid(1), "lab")  # (kept here, for the host's chat)
        r = answer("--stored", "--host", "lab", "--days", "30")
        self.assertEqual([(x["name"], x["chats"]) for x in r["rows"] if x["agent"] == "gemini"], [("Gemini CLI", 3)], r)
        self.assertEqual([(o["chats"], o["kept"]) for o in r["unused"][0]["others"]], [(2, 1)])
        self.assertEqual([a["chats"] for a in answer("--others", "30", "--host", "lab")["agents"]], [2])
        r = answer("--delete-chats", "gemini", "--days", "30", "--open", uid(2), "--host", "lab")
        self.assertEqual((r["ok"], r["gone"], r["why"]), (True, [uid(3)], {}), r)
        self.assertEqual([p.exists() for p in files], [True, True, False])
        # (one opened there from here lately, whoever asks)
        state = td.state_dir(td.cache_dir(Path.home()))
        td.write_json_atomic(state / td.OPENED, {"chats": {"lab|acp:gemini|" + uid(2): int((now - DAY) * 1000)}})
        self.assertEqual([(o["chats"], o["kept"]) for o in answer("--stored", "--host", "lab", "--days", "30")["unused"][0]["others"]], [(0, 2)])
        self.assertEqual(answer("--delete-chats", "gemini", "--days", "30", "--host", "lab")["gone"], [])
        # (the daily run goes by the host's own choice where that keeps them longer; one you ask for doesn't)
        os.unlink(str(state / td.OPENED))
        own = self.fake_home / ".local/state/talpy-den/cleanup.json"
        own.parent.mkdir(parents=True, exist_ok=True)
        own.write_text(json.dumps({"mode": "talpy", "days": 3649, "every": True}))
        r = answer("--others", "30", "--daily", "--host", "lab")
        self.assertEqual((r["agents"], r["longer"]), ([], {"days": 3649, "by": "there"}))
        self.assertEqual(answer("--delete-chats", "gemini", "--days", "30", "--daily", "--host", "lab")["gone"], [])
        self.assertEqual([a["chats"] for a in answer("--others", "30", "--host", "lab")["agents"]], [1])
        r = answer("--free", "gemini", "--days", "30", "--chats", uid(2), "--host", "lab")
        self.assertEqual((r["free"], r["stamp"], "files" in r), ([uid(2)], cleanup.kept_stamp(td.cache_dir(Path.home())), False))
        r = answer("--delete-chats", "gemini", "--days", "30", "--host", "lab", "--choice", "1")
        self.assertEqual((r["ok"], r["message"].startswith("The Old chats setting was changed")), (False, True), r)
        with mock.patch.object(cleanup.time, "time", return_value=now - 60 * DAY):
            r = answer("--delete-chats", "gemini", "--days", "30", "--host", "lab")
            told = answer("--stored", "--days", "30", "--host", "lab")
        off = "The clock there is 60 days ahead of this computer's, so no chats are deleted there"
        self.assertEqual((r["ok"], r["message"], told["off"], told["unused"][0]["others"][0]["chats"]), (False, off, off, 0))
