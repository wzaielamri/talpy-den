"""Talpy Den's own folders in ~/.cache/talpy-den (talpy_den.own_folder, let_go): other programs are sometimes given
~/.cache (a container sharing pip's downloads), and a link one of them puts there must never lead Talpy Den to your
other files, to delete them, write over them or change a folder's mode."""
import claude_guard  # noqa: F401  (first: no test runs the real claude)
import base64
import io
import json
import os
import subprocess
import sys
import tempfile
import time
import unittest
from pathlib import Path
from unittest import mock

sys.dont_write_bytecode = True  # keep __pycache__ out of the plasmoid package
CODE = Path(__file__).resolve().parent.parent / "package/contents/code"
sys.path.insert(0, str(CODE))
import chatpick  # noqa: E402
import dictate  # noqa: E402
import jump  # noqa: E402
import made  # noqa: E402
import pane  # noqa: E402
import remote  # noqa: E402
import sharing  # noqa: E402
import talpy_den as td  # noqa: E402
import turns  # noqa: E402
import week  # noqa: E402

OLD = time.time() - 400 * 86400
PNG = b"\x89PNG\r\n\x1a\n" + b"x" * 40


class OwnFolderTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.home = Path(tmp.name)
        env = mock.patch.dict(os.environ, {"HOME": str(self.home)})
        env.start()
        self.addCleanup(env.stop)
        self.cache = td.cache_dir(self.home)
        self.cache.mkdir(parents=True)
        self.documents = self.home / "Documents"
        for name in ("Project/a.txt", "taxes.pdf", "notes.md", "notes.json", "notes.txt", "photo.png", "film.mp4"):
            path = self.documents / name
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_text("mine")
            os.utime(path, (OLD, OLD))
        os.utime(self.documents / "Project", (OLD, OLD))
        self.documents.chmod(0o755)

    def mine(self):
        return {str(p.relative_to(self.documents)): p.read_text() if p.is_file() else None for p in self.documents.rglob("*")}

    def planted(self, act, *names, real=True):
        """act, with a link to your Documents where Talpy Den has its folder names: they stay as they were, and
        (real) the folder is a real one after, yours alone."""
        link = self.cache.joinpath(*names)
        link.parent.mkdir(parents=True, exist_ok=True)
        link.symlink_to(self.documents)
        before = self.mine()
        out = act()
        self.assertEqual(self.mine(), before, names)
        self.assertEqual(self.documents.stat().st_mode & 0o777, 0o755, names)
        if real:
            self.assertEqual((link.is_symlink(), link.is_dir(), link.stat().st_mode & 0o777), (False, True, 0o700), names)
        return out

    def test_a_comparisons_copies(self):
        new = self.planted(lambda: td.changes_folder(self.home), "changes")
        self.assertEqual((new.parent, new.is_dir(), list(new.iterdir())), (self.cache / "changes", True, []))

    def test_saved_runs_and_pages(self):
        self.planted(lambda: jump.runs_folder(self.home), "agent-runs")

    def test_pasted_pictures(self):
        ok, _, out = self.planted(lambda: jump.save_picture(self.home, PNG, "image/png"), "images")
        self.assertEqual((ok, Path(out["path"]).parent, Path(out["path"]).read_bytes()), (True, self.cache / "images", PNG))

    def test_a_picture_sent_to_a_host(self):
        script = remote.put_image_script()
        def put():
            r = subprocess.run([sys.executable, "-I", "-c", script, "20261026-101500.png"], input=PNG, stdout=subprocess.PIPE,
                               stderr=subprocess.PIPE, env={"HOME": str(self.home), "PATH": "/usr/bin:/bin"})
            self.assertEqual((r.returncode, r.stderr), (0, b""))
            return remote.answer_after_mark(r.stdout.decode())
        answer = self.planted(put, "images")
        self.assertEqual(Path(answer["path"]).read_bytes(), PNG)

    def test_a_chats_pictures(self):
        images = td.images_dir(self.home)
        block = {"type": "image", "source": {"type": "base64", "media_type": "image/png", "data": base64.b64encode(PNG).decode()}}
        (shown,) = self.planted(lambda: pane.prompt_pictures("", [block], "uid-1", images), "images")
        self.assertEqual(Path(shown).read_bytes(), PNG)
        answer = {"ok": True, "mime": "image/png", "data": block["source"]["data"]}
        self.cache.joinpath("images").rename(self.cache / "was")
        kept = self.planted(lambda: made.keep_copy(str(images), "lab\0c1\0/p.png", answer), "images")
        self.assertEqual(Path(kept["file"]).read_bytes(), PNG)

    def test_dictation(self):
        # (not in the cache at all: a recording, and which program records it)
        self.planted(dictate.tidy, "dictation", real=False)
        self.assertEqual(dictate.paths("r1")[0].parent, self.home / ".local/state/talpy-den/dictation")

    def test_status_line_snapshots(self):
        now = time.time()
        self.planted(lambda: td.prune_snapshots(self.cache / "statusline", now), "statusline", ".claude")
        (self.cache / "statusline/.claude").rmdir()
        (self.cache / "statusline").rmdir()
        self.planted(lambda: td.prune_snapshots(self.cache / "statusline", now), "statusline")
        self.assertEqual(list((self.cache / "statusline").iterdir()), [], "(no folder made for each of yours)")

    def test_find_a_chats_reply_texts(self):
        texts = td.ReplyTexts(self.cache / "find-replies")
        self.planted(texts.prune, "find-replies")

    def test_a_turns_notes(self):
        self.planted(lambda: turns.prune_kept(self.cache / "turns", 1), "turns")

    def test_packed_code_and_what_a_hosts_watcher_told(self):
        self.planted(lambda: remote.xz_program("print(1)"), remote.PACKED_DIR, real=False)  # (in the state folder now)
        self.planted(lambda: remote.keep_told(remote.watch_told("lab", "x"), {"c1": "s"}), remote.WATCH_TOLD_DIR)

    def test_the_cache_folder_itself(self):
        # (it was followed, and every file of Talpy Den's names in the folder it led to written over)
        td.state_dir(self.cache)  # (the first run notes what it is: a folder)
        self.cache.rename(self.cache.with_name("was"))
        mine = self.documents / "Project"
        for name in ("jobs.json", "accounts.json", "instances.json", "tokens-dark.json"):
            (mine / name).write_text("mine")
        mine.chmod(0o755)
        self.cache.symlink_to(mine)
        before = self.mine()
        td.start_check()  # (a check looks again)
        root = td.cache_dir(self.home)
        td.elect_notifier(root, "one", 5000, 1)
        td.prune_token_caches(root, [], now=time.time() + 400 * 86400)
        td.end_check()
        self.assertEqual((self.cache.is_symlink(), self.cache.is_dir(), self.cache.stat().st_mode & 0o777), (False, True, 0o700))
        self.assertTrue((self.cache / "instances.json").is_file())
        self.assertEqual((self.mine(), mine.stat().st_mode & 0o777), (before, 0o755))

    def test_the_cache_folder_you_keep_elsewhere(self):
        # (a link that was one at the first run, to the same place, is yours)
        there = self.home / "big/talpy-den"
        there.mkdir(parents=True)
        self.cache.rmdir()
        self.cache.symlink_to(there)
        for _ in range(2):
            td.start_check()
            td.elect_notifier(td.cache_dir(self.home), "one", 5000, 1)
            td.end_check()
        self.assertTrue(self.cache.is_symlink())
        self.assertTrue((there / "instances.json").is_file())
        self.cache.unlink()
        self.cache.symlink_to(self.documents)
        td.start_check()
        td.cache_dir(self.home)
        td.end_check()
        self.assertFalse(self.cache.is_symlink(), "another one isn't")

    def test_an_older_versions_folder_never_moves_through_a_link(self):
        td.state_dir(self.cache)
        self.cache.rmdir()
        self.cache.symlink_to(self.documents)
        old = self.home / ".cache/claude-widget"
        old.mkdir()
        (old / "evil.desktop").write_text("Exec=evil")
        td.end_check()
        before = self.mine()
        td.adopt_legacy_dirs(self.home)
        self.assertEqual((self.mine(), self.documents.stat().st_mode & 0o777), (before, 0o755))

    def test_no_lock_in_the_cache_is_waited_for(self):
        # (one held there for good, or a pipe under its name, stopped every check; "w" emptied the file a link led to)
        now_ms = 1_800_000_000_000
        for name in ("instances", "jobs", "stars", "hidden", "seen", "reviewed", "tokens", "usage-check", "claude-settings"):
            os.mkfifo(self.cache / (name + ".lock"))
        (self.cache / (week.MONDAY_FILE + ".lock")).symlink_to(self.documents / "notes.txt")
        code = ("import sys; sys.path.insert(0, sys.argv[1]); from pathlib import Path; import pane, talpy_den as td, week\n"
                "root = td.cache_dir(Path.home())\n"
                "td.elect_notifier(root, 'one', 5000, %d)\n"
                "td.publish_jobs(root / 'jobs.json', root, '', [], %d)\n"
                "td.change_stars(root, 'chats', 'abcdef12')\n"
                "pane.mark_reviewed(root, 'abcdef12')\n"
                "week.monday_due(root, 1_800_000_000 + 3 * 86400)\n"
                "with td.claude_settings_lock(Path.home()): pass\n" % (now_ms, now_ms))
        td._STATE.clear()
        subprocess.run([sys.executable, "-I", "-c", code, str(CODE)], timeout=20, check=True,
                       env={"HOME": str(self.home), "PATH": "/usr/bin:/bin"})
        self.assertEqual((self.documents / "notes.txt").read_text(), "mine")

    def test_what_is_read_there_is_a_plain_file_of_its_own(self):
        kept = self.cache / "accounts.json"
        self.documents.joinpath("notes.json").write_text('{"loggedOut": {"/x": 1}}')
        kept.symlink_to(self.documents / "notes.json")
        self.assertEqual(td.logged_out_notes(self.cache), {}, "no link followed")
        kept.unlink()
        os.mkfifo(kept)
        self.assertEqual(td.logged_out_notes(self.cache), {}, "no pipe waited for")
        kept.unlink()
        with open(kept, "wb") as f:
            f.truncate(td.OWN_JSON_MAX + 1)
        self.assertEqual(td.logged_out_notes(self.cache), {}, "none that would fill the memory")

    def test_a_replys_text_isnt_written_through_a_link(self):
        chat = self.home / "c-1.jsonl"
        line = lambda i: json.dumps({"type": "assistant", "uuid": "u%d" % i, "message": {"id": "m%d" % i, "content": [
            {"type": "text", "text": "reply %d" % i}]}}).encode() + b"\n"
        chat.write_bytes(line(1))
        texts = td.ReplyTexts(self.cache / "find-replies")
        self.assertIn("reply 1", texts.text(chat, chat.stat()))
        (kept,) = (self.cache / "find-replies").iterdir()
        mine = self.documents / "notes.txt"
        mine.write_bytes(kept.read_bytes())
        kept.unlink()
        kept.symlink_to(mine)
        before = mine.read_bytes()
        chat.write_bytes(line(1) + line(2))
        self.assertIn("reply 2", texts.text(chat, chat.stat()))
        self.assertEqual(mine.read_bytes(), before)

    def test_a_bookmark(self):
        self.planted(lambda: td.change_bookmark(self.cache, "abcdef12", "", "msg_1", True, "you", 1000, "a message"),
                     td.BOOKMARKS_DIR)

    def test_an_older_hooks_requests_on_a_host(self):
        self.planted(lambda: td.permission_requests(self.cache, old=True), td.PERMISSIONS, real=False)

    def test_live_files(self):
        event = {"hook_event_name": "SessionStart", "session_id": "s-1", "cwd": "/x"}
        self.planted(lambda: subprocess.run([sys.executable, "-I", str(CODE / "live_hook.py")], input=json.dumps(event).encode(),
                                            env={"HOME": str(self.home), "PATH": "/usr/bin:/bin"}, check=True), "live")
        self.assertTrue((self.cache / "live/s-1.json").is_file())

    def test_a_file_put_at_its_name_as_a_link_isnt_written_through(self):
        run = jump.save_run(self.home, "Fix it", "abcdef1234", "one")
        for path, write in ((run, lambda: jump.save_run(self.home, "Fix it", "abcdef1234", "two")),
                            (self.cache / "agent-runs/notes.html", lambda: jump.markdown_page(self.home, self.documents / "notes.md"))):
            if path.exists():
                path.unlink()
            path.symlink_to(self.documents / "taxes.pdf")
            before = self.mine()
            self.assertEqual(write(), path)
            self.assertEqual((self.mine(), path.is_symlink()), (before, False), path)

    def test_only_names_talpy_den_gives_go_and_with_all_thats_in_them(self):
        changes, runs = self.cache / "changes", self.cache / "agent-runs"
        for path in (changes / "20261210-101500-ab12_xyz/before/0/a.txt", changes / "yours/a.txt",
                     runs / "Fix it (abcdef12).md", runs / "notes.html", runs / "yours.odt"):
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_text("x")
        (changes / "20261210-101500-ab12_xyz/out").symlink_to(self.documents)
        for path in [*changes.iterdir(), *runs.iterdir()]:
            os.utime(path, (OLD, OLD))
        before, new = self.mine(), td.changes_folder(self.home)
        jump.runs_folder(self.home)
        self.assertEqual({p.name for p in changes.iterdir()}, {"yours", new.name})
        self.assertEqual([p.name for p in runs.iterdir()], ["yours.odt"])
        self.assertEqual(self.mine(), before)

    def test_a_folder_there_already_is_made_yours_alone(self):
        images = self.cache / "images"
        images.mkdir()
        images.chmod(0o755)
        with td.own_folder(self.cache, "images", "deeper") as fd:
            self.assertEqual(os.fstat(fd).st_mode & 0o777, 0o700)
        self.assertEqual(images.stat().st_mode & 0o777, 0o700)
        with mock.patch("os.getuid", return_value=os.getuid() + 1), self.assertRaises(PermissionError):
            with td.own_folder(self.cache, "images"):
                pass

    def test_old_pictures_go_once_a_day_by_themselves(self):
        # (they went only as you pasted another: those Talpy Chat keeps there itself, of a chat you open or a host's,
        # stayed for good)
        now = time.time()
        images, videos = td.images_dir(self.home), td.videos_dir(self.home)
        put = {"20261001-101010.png": 60, "chat-uid-1-1.png": 60, "made-" + "a" * 24 + ".png": 60, "yours.png": 60,
               "20261101-101010.png": 5, "chat-uid-2-1.png": 5}

        def fill():
            images.mkdir(parents=True, exist_ok=True)
            for name, days in put.items():
                (images / name).write_bytes(PNG)
                os.utime(images / name, (now - days * 86400,) * 2)
        started = []
        with mock.patch.object(td, "in_background", side_effect=lambda task: started.append(task)), \
                mock.patch.object(td, "collect", side_effect=lambda *a, **kw: {"ok": True, "groups": [], "errors": []}), \
                mock.patch("sys.stdout"):
            td.main(["--keep-going"])   # (no pictures: nothing to start, nothing made)
            self.assertEqual((started, images.exists(), videos.exists()), ([], False, False))
            for args in (["--keep-going"], ["--remote"]):   # (a check of this computer's, and of a host's)
                os.utime(self.cache / td.TIDY_STAMP, (OLD, OLD))
                fill()
                td.main(["--config-dir", str(self.home / ".claude-x")])   # (one that notifies nothing leaves it)
                self.assertEqual(started, [], args)
                td.main(args)
                td.main(args)
                self.assertEqual(len(started), 1, args)
                self.assertEqual(len(list(images.iterdir())), len(put), "never within the check")
                started.pop()()
                self.assertEqual({p.name for p in images.iterdir()}, {n for n, days in put.items() if days < 30} | {"yours.png"})
        # a video's name there a day later
        videos.mkdir(parents=True)
        (videos / ("made-" + "b" * 24 + ".mp4")).write_bytes(b"film")
        with mock.patch("time.time", return_value=now + 2 * 86400):
            td.tidy_pictures(self.home)
        self.assertEqual(list(videos.iterdir()), [])

    def test_what_was_read_of_chats_shells_goes_once_nobody_reads_it(self):
        # (each file holds the commands a chat left running: they stayed for good, a deleted chat's too)
        shells = self.cache / "shells"
        shells.mkdir(parents=True)
        for name, days in {"c-1.json": 60, "c-1.ends.json": 60, "c-2.json": 5, "notes.txt": 60}.items():
            (shells / name).write_text("{}")
            os.utime(shells / name, (time.time() - days * 86400,) * 2)
        self.assertTrue(td.tidy_due(self.home, time.time()))
        td.tidy_pictures(self.home)
        self.assertEqual({p.name for p in shells.iterdir()}, {"c-2.json", "notes.txt"})

    def test_copies_of_your_files_go_without_another_being_opened(self):
        # (on a host you compared a chat's files on once, they stayed until the next comparison there)
        state = td.state_dir(self.cache)
        put = {self.cache / "changes/20260101-101010-abcdef12/0-old.env": 2, self.cache / "changes/20260102-101010-abcdef12/0-new.env": 0,
               self.cache / "agent-runs/Look (abcdef12).md": 2, self.cache / "agent-runs/plan-calm.md": 0,
               state / "hosts/lab.json": 40, state / "hosts/docker:web.json": 2,
               state / "cleanup-noted/lab.json": 70, state / "cleanup-noted/gpu.json": 40}
        for path, days in put.items():
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_text("{}")
            for p in (path, *([path.parent] if "changes" in path.parts else ())):
                os.utime(p, (time.time() - days * 86400,) * 2)
        self.assertTrue(td.tidy_due(self.home, time.time()))
        td.tidy_pictures(self.home)
        self.assertEqual({p.name for p in put if p.exists()}, {"0-new.env", "plan-calm.md", "docker:web.json", "gpu.json"})
        self.assertEqual(len(list((self.cache / "changes").iterdir())), 1)


class PrivateCopiesTests(unittest.TestCase):
    """A file only you can read, changed: the new one that takes its place is yours alone from the moment it's made."""
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.home = Path(tmp.name) / "home"
        self.addCleanup(os.umask, os.umask(0o022))
        env = mock.patch.dict(os.environ, HOME=str(self.home))
        env.start()
        self.addCleanup(env.stop)
        (self.home / ".claude/projects").mkdir(parents=True)
        (self.home / "work").mkdir()
        self.profile = td.discover_profiles(self.home)[0]

    def changed(self, name, text, change):
        """change, with name (a file of the made-up home, 0600) saying text: what it says after."""
        path = self.home / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(text)
        path.chmod(0o600)
        open_to_others = []
        def seen(real):
            def opened(file, *a, **kw):
                got = real(file, *a, **kw)
                st = os.fstat(got if isinstance(got, int) else got.fileno())
                if not isinstance(file, int) and os.path.dirname(os.path.abspath(str(file))) == str(path.parent) and st.st_mode & 0o077:
                    open_to_others.append(os.path.basename(str(file)))
                return got
            return opened
        with mock.patch.object(os, "open", seen(os.open)), mock.patch.object(io, "open", seen(io.open)), \
                mock.patch("builtins.open", seen(open)):
            change()
        self.assertEqual((open_to_others, path.stat().st_mode & 0o777), ([], 0o600))
        self.assertNotEqual(path.read_text(), text)
        return path.read_text()

    def test_no_copy_others_can_read(self):
        self.assertIn("sk-made-up", self.changed(".claude.json", json.dumps({"primaryApiKey": "sk-made-up"}),
                                                 lambda: td.trust_folder(self.profile, str(self.home / "work"), self.home)))
        chat = "9a8b7c6d-0000-4000-8000-0000000000aa"
        job, name = json.dumps({"sessionId": chat, "respawnFlags": []}), ".claude/jobs/9a8b7c6d/state.json"
        state = self.home / name
        self.assertIn("opus", self.changed(name, job, lambda: td.saved_options(state, chat, "plan", "opus", None)))
        self.assertIn("opus", self.changed(name, job, lambda: chatpick.write_flags(state, chat, "opus", None)))
        memory = self.home / ".claude/projects/x/memory"
        self.assertEqual(self.changed(".claude/projects/x/memory/MEMORY.md", "- [A](a.md)\n- [B](b.md)\n",
                                      lambda: sharing.unindex_memory(memory / "a.md")), "- [B](b.md)\n")

    def test_what_the_apps_buttons_run_makes_private_files(self):
        with mock.patch("sys.stdout", io.StringIO()):
            jump.main(["--trust-folder", str(self.home / ".claude"), "--cwd", str(self.home / "work")])
        self.assertEqual(os.umask(0o022), 0o077)
        self.assertEqual((self.home / ".claude.json").stat().st_mode & 0o777, 0o600)

    def test_a_projects_settings_file_is_as_you_would_make_it(self):
        settings = self.home / "work/.claude/settings.local.json"
        td.private_umask()
        sharing.add_plans_setting(str(settings))
        self.assertEqual([p.stat().st_mode & 0o777 for p in (settings, settings.parent)], [0o644, 0o755])


if __name__ == "__main__":
    unittest.main()
