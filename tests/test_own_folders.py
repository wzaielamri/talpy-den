"""Talpy Den's own folders in ~/.cache/talpy-den (talpy_den.own_folder, let_go): other programs are sometimes given
~/.cache (a container sharing pip's downloads), and a link one of them puts there must never lead Talpy Den to your
other files, to delete them, write over them or change a folder's mode."""
import claude_guard  # noqa: F401  (first: no test runs the real claude)
import base64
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
import dictate  # noqa: E402
import jump  # noqa: E402
import made  # noqa: E402
import pane  # noqa: E402
import remote  # noqa: E402
import talpy_den as td  # noqa: E402
import turns  # noqa: E402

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
        self.planted(dictate.tidy, "dictation")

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
        self.planted(lambda: remote.xz_program("print(1)"), remote.PACKED_DIR)
        self.planted(lambda: remote.keep_told(remote.watch_told("lab", "x"), {"c1": "s"}), remote.WATCH_TOLD_DIR)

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


if __name__ == "__main__":
    unittest.main()
