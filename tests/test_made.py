"""What Claude made, in Talpy Chat (made.py, pane.py --conversation's "made"
items and --made): pictures, plans and pages under the steps and replies that
made or named them, folded; unfolded, one file the transcript names, capped."""
import claude_guard  # noqa: F401  (first: no test runs the real claude)
import base64
import os
import sys
import time
import unittest
from pathlib import Path
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "package/contents/code"))
sys.path.insert(0, str(Path(__file__).resolve().parent))
import made  # noqa: E402
import pane  # noqa: E402
import talpy_den as td  # noqa: E402

from test_pane import SID, PaneFixture, text_reply, tool_result, tool_use  # noqa: E402
from test_talpy_den import iso, write  # noqa: E402
from test_tasks import prompt  # noqa: E402

PNG = base64.b64decode("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==")
SVG = '<svg xmlns="http://www.w3.org/2000/svg" width="8" height="8"><rect width="8" height="8" fill="teal"/></svg>'


def result(tid, ts, content, error=False, **kw):
    """A tool result entry whose content is blocks (an image, a document) or a text."""
    return {"type": "user", "timestamp": iso(ts), **kw,
            "message": {"role": "user", "content": [{"type": "tool_result", "tool_use_id": tid, "is_error": error,
                                                     "content": content}]}}


def image_block(data=PNG):
    return {"type": "image", "source": {"type": "base64", "media_type": "image/png", "data": base64.b64encode(data).decode()}}


class MadeFixture(PaneFixture):
    def setUp(self):
        super().setUp()
        self.t = self.now - 300
        self.cwd = str(self.folder)

    def items(self, *entries, start="make a logo"):
        for e in entries:
            e.setdefault("cwd", self.cwd)   # (as Claude Code writes every entry)
        self.chat(prompt(start, self.t, cwd=self.cwd), *entries)
        return pane.conversation(self.transcript, limit=500)[0]

    def made(self, items):
        return [(i["key"], i["of"], i["text"], i["made"]["type"], i["made"]["path"], i["made"]["size"], i["made"].get("gone", False))
                for i in items if i["kind"] == "made"]

    def at(self, n):
        return self.t + n


class MadeItemsTests(MadeFixture):
    def test_a_written_picture_page_and_plan_under_their_steps(self):
        svg, page = self.folder / "media/icon.svg", self.folder / "site/page.html"
        plan = self.home / ".claude-work/plans/brave-otter.md"
        write(svg, SVG)
        write(page, "<p>hi</p>")
        write(plan, "# Make the logo\n\n1. Draw it\n")
        items = self.items(
            tool_use("w1", "Write", {"file_path": str(svg), "content": SVG}, self.at(1), "m1"),
            tool_result("w1", self.at(2), text="File created"),
            tool_use("e1", "Edit", {"file_path": str(page), "old_string": "a", "new_string": "b"}, self.at(3), "m2"),
            tool_result("e1", self.at(4), text="updated"),
            tool_use("p1", "Write", {"file_path": str(plan), "content": "# Make the logo\n\n1. Draw it\n"}, self.at(5), "m3"),
            tool_result("p1", self.at(6)),
            tool_use("x1", "Edit", {"file_path": str(self.folder / "app.py"), "old_string": "a", "new_string": "b"}, self.at(7), "m4"),
            tool_result("x1", self.at(8)),
            tool_use("x2", "Write", {"file_path": str(self.folder / "README.md"), "content": "# Read me"}, self.at(9), "m5"),
            tool_result("x2", self.at(10)))
        self.assertEqual(self.made(items), [
            ("w1/made/0", "w1", "icon.svg", "picture", str(svg), len(SVG), False),
            ("e1/made/0", "e1", "page.html", "page", str(page), 9, False),
            ("p1/made/0", "p1", "Plan: Make the logo", "plan", str(plan), plan.stat().st_size, False)])
        keys = [i["key"] for i in items]
        self.assertEqual(keys.index("w1/made/0"), keys.index("w1") + 1)   # (right under its step)
        made = next(i for i in items if i["key"] == "w1/made/0")
        self.assertEqual((made["at"], made["made"]["name"]), (next(i for i in items if i["key"] == "w1")["at"], "icon.svg"))

    def test_a_step_that_failed_made_nothing_and_a_file_gone_since_says_so(self):
        svg = self.folder / "gone.svg"
        items = self.items(
            tool_use("w1", "Write", {"file_path": str(self.folder / "x.svg"), "content": SVG}, self.at(1), "m1"),
            tool_result("w1", self.at(2), error=True, text="<tool_use_error>No</tool_use_error>"),
            tool_use("w2", "Write", {"file_path": str(svg), "content": SVG}, self.at(3), "m2"),
            tool_result("w2", self.at(4)))
        self.assertEqual(self.made(items), [("w2/made/0", "w2", "gone.svg", "picture", str(svg), len(SVG), True)])

    def test_a_file_shows_once_a_turn_under_the_first_step(self):
        plan = self.home / ".claude-work/plans/brave-otter.md"
        write(plan, "# Ship it\n")
        steps = lambda n, t: (tool_use(f"e{n}", "Edit", {"file_path": str(plan), "old_string": "a", "new_string": "b"}, t, f"m{n}"),
                              tool_result(f"e{n}", t + 1))
        items = self.items(
            tool_use("w1", "Write", {"file_path": str(plan), "content": "# Ship it\n"}, self.at(1), "m0"), tool_result("w1", self.at(2)),
            *steps(1, self.at(3)), *steps(2, self.at(5)),
            text_reply("Done.", self.at(7), "r1", stop="end_turn"),
            prompt("again", self.at(20), cwd=self.cwd), *steps(3, self.at(21)))
        self.assertEqual([(k, text) for k, _, text, *_ in self.made(items)],
                         [("w1/made/0", "Plan: Ship it"), ("e3/made/0", "Plan: Ship it")])   # (its title from the Write)

    def test_only_the_items_listed_get_theirs_as_the_whole_turn_says(self):
        # (the newest items only: what the turn showed before them still counts, nothing above is listed)
        svg = self.folder / "icon.svg"
        write(svg, SVG)
        entries = [tool_use("w1", "Write", {"file_path": str(svg), "content": SVG}, self.at(1), "m1"), tool_result("w1", self.at(2)),
                   tool_use("e1", "Edit", {"file_path": str(svg), "old_string": "a", "new_string": "b"}, self.at(3), "m2"),
                   tool_result("e1", self.at(4))]
        for e in entries:
            e["cwd"] = self.cwd
        self.chat(prompt("draw", self.t, cwd=self.cwd), *entries)
        self.assertEqual([i["key"] for i in pane.conversation(self.transcript, limit=10)[0] if i["kind"] != "you"], ["w1", "w1/made/0", "e1"])
        self.assertEqual([i["key"] for i in pane.conversation(self.transcript, limit=1)[0]], ["e1"])
        self.assertEqual([i["key"] for i in pane.conversation(self.transcript, limit=2)[0]], ["w1", "w1/made/0", "e1"])

    def test_a_plan_edited_without_its_write_is_named_after_its_file(self):
        plan = self.home / "repos/app/.claude/plans/tidy-plan.md"
        write(plan, "# Tidy\n")
        items = self.items(tool_use("e1", "Edit", {"file_path": str(plan), "old_string": "a", "new_string": "b"}, self.at(1), "m1"),
                           tool_result("e1", self.at(2)))
        self.assertEqual([text for _, _, text, *_ in self.made(items)], ["Plan: tidy-plan"])

    def test_read_results_that_carry_an_image(self):
        shot, doc = self.folder / "shot.png", self.folder / "paper.pdf"
        shot.write_bytes(PNG)
        items = self.items(
            tool_use("r1", "Read", {"file_path": str(shot)}, self.at(1), "m1"),
            result("r1", self.at(2), [image_block()], toolUseResult={"type": "image", "file": {"type": "image/png", "originalSize": 999}}),
            tool_use("r2", "Read", {"file_path": str(self.folder / "old.png")}, self.at(3), "m2"),
            result("r2", self.at(4), [image_block()], toolUseResult={"type": "image", "file": {"type": "image/png", "originalSize": 4321}}),
            tool_use("r3", "Read", {"file_path": str(self.folder / "app.py")}, self.at(5), "m3"),
            tool_result("r3", self.at(6), text="1→print(1)"),
            tool_use("r4", "Read", {"file_path": str(doc)}, self.at(7), "m4"),
            result("r4", self.at(8), [{"type": "document", "source": {"type": "base64", "media_type": "application/pdf", "data": "JVBERi0="}}],
                   toolUseResult={"type": "pdf", "file": {"filePath": str(doc), "originalSize": 2048}}),
            tool_use("r5", "Read", {"file_path": str(self.folder / "logo.svg")}, self.at(9), "m5"),
            tool_result("r5", self.at(10), text="1→<svg/>"))
        self.assertEqual(self.made(items), [
            # (what Claude saw: the transcript has it, gone or not; the file's size as the transcript says, nothing read)
            ("r1/made/0", "r1", "shot.png", "picture", str(shot), 999, False),
            ("r2/made/0", "r2", "old.png", "picture", str(self.folder / "old.png"), 4321, False),
            ("r4/made/0", "r4", "paper.pdf", "file", str(doc), 2048, True),
            ("r5/made/0", "r5", "logo.svg", "picture", str(self.folder / "logo.svg"), None, True)])
        self.assertEqual([i["made"].get("step") for i in items if i["kind"] == "made"], ["r1", "r2", None, None])

    def test_each_picture_claude_saw_in_a_turn(self):
        # (one screenshot path read again after it was made anew: each picture once; a reply that names it: shown)
        shot = self.folder / "shot.png"
        shot.write_bytes(PNG)
        reads = [(n, image_block(data)) for n, data in enumerate((PNG, PNG + b"2", PNG))]
        items = self.items(*[e for n, block in reads for e in (
            tool_use(f"r{n}", "Read", {"file_path": str(shot)}, self.at(2 * n + 1), f"m{n}"), result(f"r{n}", self.at(2 * n + 2), [block]))],
            text_reply(f"Look at {shot}", self.at(9), "r9"))
        self.assertEqual([(k, size) for k, _, _, _, _, size, _ in self.made(items)], [("r0/made/0", len(PNG)), ("r1/made/0", len(PNG) + 1)])

    def test_a_command_that_names_a_new_picture(self):
        new, old = self.folder / "out/render.png", self.folder / "base.png"
        new.parent.mkdir()
        new.write_bytes(PNG)
        old.write_bytes(PNG)
        os.utime(old, (self.t - 3600, self.t - 3600))   # (from before the turn)
        os.utime(new, (self.at(2), self.at(2)))
        items = self.items(
            tool_use("b0", "Bash", {"command": "python3 render.py --in base.png --out=out/render.png"}, self.at(1), "m0"),
            tool_result("b0", self.at(3), text=""),   # (its command isn't what it made: what it printed is)
            tool_use("b1", "Bash", {"command": "python3 render.py"}, self.at(1), "m1"),
            tool_result("b1", self.at(3), text=f"Saved {new}\nfrom {old}\nsee https://example.com/a.png and *.png, {self.folder}/none.png"),
            tool_use("b2", "Bash", {"command": "ls"}, self.at(4), "m2"),
            tool_result("b2", self.at(5), text="out/render.png  app.py"))   # (relative to the folder: the same file, shown already)
        self.assertEqual(self.made(items), [("b1/made/0", "b1", "render.png", "picture", str(new), len(PNG), False)])

    def test_a_picture_a_command_named_then_claude_read_shows_once(self):
        # (a screenshot made and listed (ls -l) by a command, then read: one line, under the command,
        # that unfolds to what Claude saw; a picture made anew and read again: its own)
        shot = self.folder / "shots/shot.png"
        shot.parent.mkdir()
        shot.write_bytes(PNG)
        os.utime(shot, (self.at(2), self.at(2)))
        items = self.items(
            tool_use("b1", "Bash", {"command": "firefox --screenshot shots/shot.png && ls -l shots/shot.png"}, self.at(1), "m1"),
            tool_result("b1", self.at(3), text=f"-rw-r--r--. 1 me me 2048 Jan  1 12:00 {shot}"),
            tool_use("r1", "Read", {"file_path": str(shot)}, self.at(4), "m2"),
            result("r1", self.at(5), [image_block()], toolUseResult={"type": "image", "file": {"type": "image/png", "originalSize": 999}}),
            tool_use("r2", "Read", {"file_path": str(shot)}, self.at(6), "m3"),
            result("r2", self.at(7), [image_block(PNG + b"2")]),
            text_reply(f"See {shot}", self.at(8), "r9"))
        self.assertEqual(self.made(items), [("b1/made/0", "b1", "shot.png", "picture", str(shot), 999, False),
                                            ("r2/made/0", "r2", "shot.png", "picture", str(shot), len(PNG) + 1, False)])
        self.assertEqual([i["made"].get("step") for i in items if i["kind"] == "made"], ["r1", "r2"])

    def test_pictures_a_reply_names_that_are_there(self):
        shot, rel = self.home / "shots/final.png", self.folder / "docs/look.webp"
        write(shot, "x")
        write(rel, "yy")
        svg = self.folder / "icon.svg"
        write(svg, SVG)
        items = self.items(
            tool_use("w1", "Write", {"file_path": str(svg), "content": SVG}, self.at(1), "m1"),
            tool_result("w1", self.at(2)),
            text_reply(f"Here it is: ![final]({shot}), and `docs/look.webp`; also {svg} and /nowhere/missing.png.",
                       self.at(3), "r1", stop="end_turn"))
        self.assertEqual(self.made(items), [
            ("w1/made/0", "w1", "icon.svg", "picture", str(svg), len(SVG), False),
            ("r1/made/0", "r1", "final.png", "picture", str(shot), 1, False),
            ("r1/made/1", "r1", "look.webp", "picture", str(rel), 2, False)])   # (icon.svg: under its step already)
        keys = [i["key"] for i in items]
        self.assertEqual(keys[keys.index("r1") + 1:], ["r1/made/0", "r1/made/1"])

    def test_documents_a_reply_names_by_their_full_path(self):
        """A line under the reply that says to read it, also one a step wrote earlier; the README.md it speaks of has none."""
        plan, notes = self.home / "work/plans/api/design.md", self.home / "notes.md"
        for f in (plan, notes, self.folder / "README.md"):
            write(f, "# The API\n\nWords.")
        with mock.patch.dict(os.environ, {"HOME": str(self.home)}):
            items = self.items(
                tool_use("w1", "Write", {"file_path": str(plan), "content": "# The API\n\nWords."}, self.at(1), "m1"),
                tool_result("w1", self.at(2)),
                text_reply(f"It's in {plan}.", self.at(3), "r1"),   # (its line is right above)
                tool_use("w2", "Bash", {"command": "true"}, self.at(4), "m2"),
                tool_result("w2", self.at(5)),
                text_reply(f"Read the design: `~/work/plans/api/design.md`. Notes: {notes}; I changed README.md, see "
                           f"https://example.com/a.html and /nowhere/gone.md", self.at(6), "r2"),
                text_reply("As said: ~/work/plans/api/design.md", self.at(7), "r3", stop="end_turn"))
        self.assertEqual([(i["of"], i["text"], i["made"]["type"], i["made"]["path"]) for i in items if i["kind"] == "made"], [
            ("w1", "Plan: The API", "plan", str(plan)), ("r2", "Plan: The API", "plan", str(plan)), ("r2", "notes.md", "plan", str(notes))])
        got = self.cli("--made", SID, "--path", str(notes), "--profile", ".claude-work")
        self.assertEqual((got["ok"], got["type"], got["text"]), (True, "plan", "# The API\n\nWords."))

    def test_a_document_that_is_a_link(self):
        """Read when it leads to a document of its kind, never when it leads to another file: a project's notes.md can
        lead to a key."""
        key, real = self.home / "secret.key", self.home / "real.md"
        write(key, "SECRET")
        write(real, "# Real")
        links = {"notes.md": key, "page.html": key, "other.html": real, "good.md": real}
        for name, to in links.items():
            (self.folder / name).symlink_to(to)
        self.items(text_reply(" ".join(str(self.folder / n) for n in links), self.at(1), "r1", stop="end_turn"))
        for name in links:
            got = self.cli("--made", SID, "--path", str(self.folder / name), "--profile", ".claude-work")
            self.assertEqual((got["ok"], got.get("text")), (True, "# Real") if name == "good.md" else (False, None), name)
            self.assertNotIn("SECRET", str(got))

    def test_a_video_a_command_or_a_reply_names(self):
        old, new = self.folder / "old.mp4", self.folder / "out/demo.mp4"
        for f in (old, new):
            f.parent.mkdir(exist_ok=True)
            f.write_bytes(b"video")
        os.utime(old, (self.t - 60, self.t - 60))   # (there before the turn: not what the command made)
        items = self.items(
            tool_use("b1", "Bash", {"command": "ffmpeg …"}, self.at(1), "m1"),
            tool_result("b1", self.at(2), text="Input #0, from 'old.mp4':\nOutput #0, mp4, to 'out/demo.mp4':"),
            text_reply("Done: `out/demo.mp4`; clip.mov isn't there. Before: old.mp4", self.at(3), "m2"))
        # (another file to a window that doesn't play videos, with its Open)
        self.assertEqual([(i["of"] == "b1", i["text"], i["made"]["type"], i["made"].get("video"), i["made"]["path"], i["made"]["size"])
                          for i in items if i["kind"] == "made"],
                         [(True, "demo.mp4", "file", True, str(new), 5), (False, "old.mp4", "file", True, str(old), 5)])

    def test_the_files_claude_sent_you(self):
        """SendUserFile: each file of a kind Talpy Chat shows, under the step, also one gone since."""
        video, shot, paper, page = (self.folder / n for n in ("demo.webm", "shot.png", "paper.pdf", "page.html"))
        for f in (video, shot, paper, page):
            f.write_bytes(b"bytes")
        gone = self.folder / "gone.mp4"
        items = self.items(
            tool_use("s1", "SendUserFile", {"files": [str(video), "shot.png", str(paper), str(page), str(gone), str(self.folder / "run.sh"), 7],
                                            "caption": "Here"}, self.at(1), "m1"),
            tool_result("s1", self.at(2), text="6 files delivered to user."),
            tool_use("s2", "SendUserFile", {"files": "demo.webm"}, self.at(3), "m2"),   # (not a list: nothing)
            tool_result("s2", self.at(4), text="?"))
        self.assertEqual([(i["key"], i["made"]["type"], i["made"].get("video", False), i["made"]["path"], i["made"].get("gone", False))
                          for i in items if i["kind"] == "made"],
                         [("s1/made/0", "file", True, str(video), False), ("s1/made/1", "picture", False, str(shot), False),
                          ("s1/made/2", "file", False, str(paper), False), ("s1/made/3", "page", False, str(page), False),
                          ("s1/made/4", "file", True, str(gone), True)])

    def test_parallel_steps_each_get_theirs(self):
        a, b = self.folder / "a.svg", self.folder / "b.svg"
        write(a, SVG)
        write(b, SVG)
        both = {"type": "assistant", "timestamp": iso(self.at(1)),
                "message": {"id": "m1", "role": "assistant", "content": [
                    {"type": "tool_use", "id": "t1", "name": "Write", "input": {"file_path": str(a), "content": SVG}},
                    {"type": "tool_use", "id": "t2", "name": "Write", "input": {"file_path": str(b), "content": SVG}}]}}
        items = self.items(both, tool_result("t1", self.at(2)), tool_result("t2", self.at(3)))
        self.assertEqual([i["key"] for i in items if i["kind"] != "you"], ["t1", "t1/made/0", "t2", "t2/made/0"])

    def test_the_cli_answer_has_them(self):
        svg = self.folder / "icon.svg"
        write(svg, SVG)
        self.chat(prompt("draw", self.t, cwd=self.cwd), tool_use("w1", "Write", {"file_path": str(svg), "content": SVG}, self.at(1)),
                  tool_result("w1", self.at(2)))
        got = self.cli("--conversation", SID, "--profile", ".claude-work")
        self.assertTrue(got["ok"], got)
        made_items = [i for i in got["items"] if i["kind"] == "made"]
        self.assertEqual(made_items, [{"kind": "made", "key": "w1/made/0", "of": "w1", "at": int(self.at(1) * 1000), "text": "icon.svg",
                                       "made": {"path": str(svg), "type": "picture", "name": "icon.svg", "size": len(SVG)}}])

    def test_a_long_chat_reads_as_quickly(self):
        # (nothing is read for a step or a reply that names no such file: one stat a file named)
        entries = []
        for n in range(300):
            entries += [tool_use(f"b{n}", "Bash", {"command": f"echo {n}"}, self.at(n), f"m{n}"),
                        tool_result(f"b{n}", self.at(n) + 0.5, text="ok " * 200),
                        text_reply("Done, see the parser and the cache. " * 20, self.at(n) + 0.7, f"r{n}")]
        self.chat(prompt("go", self.t, cwd=self.cwd), *entries)
        with mock.patch.object(made.Collector, "stat", side_effect=AssertionError("stat")):
            items, _ = pane.conversation(self.transcript, limit=2000)
        self.assertFalse([i for i in items if i["kind"] == "made"])


class ShowMadeTests(MadeFixture):
    """pane.py --made: one file the chat's transcript names, unfolded."""

    def setUp(self):
        super().setUp()
        self.svg = self.folder / "icon.svg"
        self.plan = self.home / ".claude-work/plans/brave-otter.md"
        self.page = self.folder / "page.html"
        self.png = self.folder / "shot.png"
        write(self.svg, SVG)
        write(self.plan, "# Plan\n\n" + "".join(f"- step {n}\n" for n in range(made.PLAN_LINES + 10)))
        write(self.page, "\n".join(f"<p>{n}</p>" for n in range(made.SOURCE_LINES + 5)))
        self.png.write_bytes(PNG)
        self.chat(prompt("make them", self.t, cwd=self.cwd),
                  *[e for n, p in enumerate((self.svg, self.plan, self.page))
                    for e in (tool_use(f"w{n}", "Write", {"file_path": str(p), "content": "x"}, self.at(n)), tool_result(f"w{n}", self.at(n) + 0.5))],
                  tool_use("r1", "Read", {"file_path": str(self.png)}, self.at(9)), result("r1", self.at(10), [image_block()]))

    def show(self, path, *more):
        return self.cli("--made", SID, "--path", str(path), "--profile", ".claude-work", *more)

    def test_a_picture_comes_as_its_bytes(self):
        got = self.show(self.png)
        self.assertEqual((got["ok"], got["type"], got["mime"], got["size"]), (True, "picture", "image/png", len(PNG)))
        self.assertEqual(base64.b64decode(got["data"]), PNG)
        svg = self.show(self.svg)
        self.assertEqual((svg["mime"], base64.b64decode(svg["data"]).decode()), ("image/svg+xml", SVG))

    def test_a_plan_and_a_pages_source_come_as_their_first_lines(self):
        plan = self.show(self.plan)
        self.assertEqual((plan["type"], plan["cut"]), ("plan", True))
        self.assertEqual(plan["text"].split("\n")[:3], ["# Plan", "", "- step 0"])
        self.assertEqual(len(plan["text"].split("\n")), made.PLAN_LINES)
        page = self.show(self.page)
        self.assertEqual((page["type"], page["cut"], len(page["text"].split("\n"))), ("page", True, made.SOURCE_LINES))

    def test_only_a_file_the_chat_made_of_those_types(self):
        other = self.folder / "other.png"
        other.write_bytes(PNG)   # (there, but this chat never named it)
        secret = self.folder / "secret.txt"
        write(secret, "x")
        for path in (other, secret, self.folder / "sub/../icon.svg", "icon.svg", self.home / ".claude-work/README.md"):
            got = self.show(path)
            self.assertFalse(got["ok"], path)
            self.assertNotIn("data", got)
        self.assertFalse(self.cli("--made", "not-a-chat", "--path", str(self.svg))["ok"])

    def test_gone_too_big_or_not_a_plain_file(self):
        self.png.unlink()
        self.assertEqual({k: v for k, v in self.show(self.png).items() if k != "message"}, {"ok": False, "gone": True})
        write(self.svg, "<svg>" + " " * made.SVG_SHOW_MAX + "</svg>")
        big = self.show(self.svg)
        self.assertEqual((big["ok"], big.get("big")), (False, True))
        self.assertIn("MB", big["message"])
        self.png.parent.mkdir(exist_ok=True)
        os.mkfifo(self.png)   # (a pipe named like a picture is never waited on)
        started = time.time()
        self.assertEqual(self.show(self.png)["message"], "It isn't a plain file")
        self.assertLess(time.time() - started, 5)

    def test_plasmas_picture_of_this_computer_is_its_path_once_its_a_plain_file(self):
        got = self.show(self.svg, "--as-file")
        self.assertEqual((got["ok"], got["file"], got["size"], "data" in got), (True, str(self.svg), len(SVG), False))
        write(self.svg, "<svg>" + " " * made.SVG_SHOW_MAX + "</svg>")
        self.assertEqual(self.show(self.svg, "--as-file").get("big"), True)
        self.png.unlink()
        os.mkfifo(self.png)   # (Qt's image reader would wait on a pipe for good)
        self.assertEqual(self.show(self.png, "--as-file"), {"ok": False, "message": "It isn't a plain file"})

    def test_what_claude_saw_comes_from_the_transcript(self):
        self.png.unlink()   # (gone since: the transcript has what Claude saw)
        got = self.show(self.png, "--step", "r1")
        self.assertEqual((got["ok"], got["seen"], got["mime"], got["size"]), (True, True, "image/png", len(PNG)))
        self.assertEqual(base64.b64decode(got["data"]), PNG)
        kept = self.show(self.png, "--step", "r1", "--as-file")   # (Plasma's: a copy here)
        self.assertEqual((Path(kept["file"]).read_bytes(), Path(kept["file"]).suffix, "data" in kept), (PNG, ".png", False))
        self.assertEqual(Path(kept["file"]).parent, td.images_dir(self.home))
        for step in ("w0", "nope", "../x", "r1\"x"):   # (not a Read that got a picture)
            self.assertEqual(self.show(self.png, "--step", step)["ok"], False, step)

    def test_an_ssh_hosts_picture_kept_here_as_a_file(self):
        answer = {"ok": True, "type": "picture", "mime": "image/png", "data": base64.b64encode(PNG).decode(), "size": len(PNG)}
        with mock.patch("remote.host_answer", return_value=dict(answer)) as asked:
            got = self.cli("--made", SID, "--path", "/srv/app/shot.png", "--host", "devbox", "--as-file")
        self.assertEqual(asked.call_args[0][1], ["--made", SID, "--path", "/srv/app/shot.png", "--as-file"])
        self.assertIn("made.py", asked.call_args[1]["also"])
        self.assertNotIn("data", got)
        self.assertEqual(Path(got["file"]).parent, td.images_dir(self.home))
        self.assertEqual(Path(got["file"]).read_bytes(), PNG)
        self.assertEqual(Path(got["file"]).stat().st_mode & 0o777, 0o600)
        with mock.patch("remote.host_answer", return_value=dict(answer)):   # (VS Code's: the bytes)
            self.assertEqual(self.cli("--made", SID, "--path", "/srv/app/shot.png", "--host", "devbox")["data"], answer["data"])


class ShowVideoTests(MadeFixture):
    """pane.py --made … --as-file of a video: a name of its own for it in Talpy Den's folder, the only one a chat's
    page plays from."""

    BYTES = bytes(range(256)) * 40

    def setUp(self):
        super().setUp()
        self.video = self.folder / "demo.mp4"
        self.video.write_bytes(self.BYTES)
        self.chat(prompt("film it", self.t, cwd=self.cwd), text_reply(f"It's {self.video}", self.at(1), "m1"))
        self.kept = self.home / ".local/state/talpy-den/videos"

    def show(self, path, *more):
        return self.cli("--made", SID, "--path", str(path), "--profile", ".claude-work", *more)

    def test_this_computers_video_gets_a_name_in_talpy_dens_folder(self):
        got = self.show(self.video, "--as-file")
        at = Path(got["file"])
        self.assertEqual((got["ok"], got["type"], got["mime"], got["size"]), (True, "video", "video/mp4", len(self.BYTES)))
        self.assertEqual((at.parent, at.suffix, at.read_bytes()), (self.kept, ".mp4", self.BYTES))
        self.assertTrue(at.samefile(self.video))   # (the same file, no second copy of it)
        self.assertEqual(self.kept.stat().st_mode & 0o777, 0o700)
        self.assertEqual(self.show(self.video, "--as-file")["file"], got["file"])
        # written anew: a new name, so no page shows what it was
        self.video.unlink()
        self.video.write_bytes(self.BYTES[:100])
        again = self.show(self.video, "--as-file")
        self.assertNotEqual(again["file"], got["file"])
        self.assertEqual(Path(again["file"]).read_bytes(), self.BYTES[:100])

    def test_on_another_disk_its_copied_up_to_a_size(self):
        with mock.patch("os.link", side_effect=OSError(18, "Invalid cross-device link")):
            got = self.show(self.video, "--as-file")
            at = Path(got["file"])
            self.assertEqual((at.read_bytes(), at.samefile(self.video), at.stat().st_mode & 0o777), (self.BYTES, False, 0o600))
            self.assertEqual([p.name for p in self.kept.iterdir()], [at.name])   # (no half copy left)
            at.unlink()
            with mock.patch.object(made, "VIDEO_COPY_MAX", 1000):
                big = self.show(self.video, "--as-file")
            self.assertEqual((big["ok"], big.get("big")), (False, True))
            self.assertEqual(list(self.kept.iterdir()), [])

    def test_whats_left_of_one_stopped_midway_is_never_written_over(self):
        """It can be a second name of your own file: writing the copy there would empty yours."""
        with mock.patch("os.link", side_effect=OSError(18, "Invalid cross-device link")):
            name = Path(self.show(self.video, "--as-file")["file"])
        name.unlink()
        left = Path(f"{name}.{os.getpid()}.part")
        os.link(self.video, left)
        with mock.patch("os.link", side_effect=OSError(18, "Invalid cross-device link")):
            self.assertEqual(Path(self.show(self.video, "--as-file")["file"]).read_bytes(), self.BYTES)
        self.assertEqual((self.video.read_bytes(), left.exists()), (self.BYTES, False))

    def test_a_link_to_a_video_plays_what_it_leads_to(self):
        link = self.folder / "latest.mp4"
        link.symlink_to(self.video)
        self.chat(prompt("film it", self.t, cwd=self.cwd), text_reply(f"It's {link}", self.at(1), "m1"))
        at = Path(self.show(link, "--as-file")["file"])
        self.assertEqual((at.is_symlink(), at.read_bytes()), (False, self.BYTES))

    def test_only_a_plain_video_the_chat_names(self):
        other = self.folder / "other.mp4"
        other.write_bytes(self.BYTES)
        self.assertEqual(self.show(other, "--as-file"), {"ok": False, "message": "Not a file this chat made"})
        self.video.unlink()
        self.assertEqual({k: v for k, v in self.show(self.video, "--as-file").items() if k != "message"}, {"ok": False, "gone": True})
        os.mkfifo(self.video)
        self.assertEqual(self.show(self.video, "--as-file"), {"ok": False, "message": "It isn't a plain file"})
        self.assertFalse(self.kept.exists() and list(self.kept.iterdir()))

    def test_names_a_day_old_go(self):
        old = Path(self.show(self.video, "--as-file")["file"])
        self.assertTrue(old.exists())
        later = time.time() + td.VIDEOS_KEEP_S + 5
        self.video.unlink()
        self.video.write_bytes(b"new")
        with mock.patch("time.time", return_value=later):
            new = Path(made.to_play(self.home, str(self.video))["file"])
        self.assertEqual((old.exists(), new.read_bytes()), (False, b"new"))

    def test_the_names_are_where_no_other_program_is_let_in(self):
        # (a name there is your own file: ~/.cache is given to containers now and then, and a chat may read images/)
        before = td.images_dir(self.home) / "videos"   # (an older version's place)
        before.mkdir(parents=True)
        os.link(self.video, before / "made-1.mp4")
        at = Path(self.show(self.video, "--as-file")["file"])
        self.assertEqual((at.parent, before.exists(), self.video.read_bytes()), (self.kept, False, self.BYTES))
        self.assertEqual(self.video.stat().st_nlink, 2)
        state = self.home / "elsewhere"
        with mock.patch.dict(os.environ, {"XDG_STATE_HOME": str(state)}):
            self.assertEqual(Path(self.show(self.video, "--as-file")["file"]).parent, state / "talpy-den/videos")
        with mock.patch.dict(os.environ, {"XDG_STATE_HOME": "relative"}):   # (as the page's side has it: ignored)
            self.assertEqual(Path(self.show(self.video, "--as-file")["file"]).parent, self.kept)

    def test_a_link_to_what_isnt_a_video_gets_no_name(self):
        secret = self.folder / "secret.txt"
        secret.write_text("token")
        self.video.unlink()
        self.video.symlink_to(secret)
        no = {"ok": False, "message": "It leads to a file that isn't a video"}
        self.assertEqual(self.show(self.video, "--as-file"), no)
        self.assertFalse(self.kept.exists() and list(self.kept.iterdir()))
        with self.host():   # (nor does a host send it)
            self.assertEqual(self.show(self.video, "--host", "devbox", "--as-file"), no)

    def test_whether_a_video_has_sound(self):
        """VS Code's own player has no sound for most: its page says so for one that has some."""
        def box(name, *inside):
            data = b"".join(inside)
            return (8 + len(data)).to_bytes(4, "big") + name + data
        def track(kind):
            return box(b"trak", box(b"mdia", box(b"hdlr", b"\0" * 8, kind, b"\0" * 12)))
        film = box(b"mdat", b"hdlr" + b"\0" * 8 + b"soun" + b"x" * 500)   # (its pictures' bytes say nothing)
        long = (1).to_bytes(4, "big") + b"mdat" + (16 + 4).to_bytes(8, "big") + b"data"   # (a box past 4 GB: its size after its name)
        for whole, sound in ((box(b"ftyp", b"isom") + film + box(b"moov", track(b"vide"), track(b"soun")), True),
                             (box(b"ftyp", b"isom") + long + box(b"moov", track(b"soun")), True),
                             (box(b"ftyp", b"isom") + box(b"moov", track(b"vide")) + film, False),
                             (box(b"ftyp", b"isom") + b"\0\0\0\7moov", False), (b"", False), (b"\x1aE\xdf\xa3webm", False)):
            self.video.write_bytes(whole)
            self.assertEqual(self.show(self.video, "--as-file").get("sound", False), sound, whole[:60])

    def host(self, video=None, said=None):
        """A host that has the video: pane.py --made there, as it answers here."""
        video = video or self.video

        def answer(host, args, **kw):
            self.asked.append(args[args.index("--offset") + 1])
            return said(args) if said else {"message": "", **made.show(str(self.transcript), str(video), offset=int(self.asked[-1]))}
        self.asked = []
        return mock.patch("remote.host_answer", side_effect=answer)

    def test_a_hosts_video_is_brought_here_in_parts(self):
        with mock.patch.object(made, "VIDEO_PART", 4000), self.host():
            got = self.show(self.video, "--host", "devbox", "--as-file")
            at = Path(got["file"])
            self.assertEqual((got["ok"], got["type"], got["size"], self.asked), (True, "video", len(self.BYTES), ["0", "4000", "8000"]))
            self.assertEqual((at.parent, at.read_bytes(), at.stat().st_mode & 0o777), (self.kept, self.BYTES, 0o600))
            self.assertEqual([p.name for p in self.kept.iterdir()], [at.name])
            # unfolded again: what's here, after one look there
            self.assertEqual((self.show(self.video, "--host", "devbox", "--as-file")["file"], self.asked[3:]), (got["file"], ["0"]))

    def test_a_hosts_video_too_big_changed_meanwhile_or_not_as_said(self):
        with mock.patch.object(made, "VIDEO_BRING_MAX", 5000), self.host():
            big = self.show(self.video, "--host", "devbox", "--as-file")
            self.assertEqual((big["ok"], big.get("big"), self.asked), (False, True, ["0"]))
            self.assertIn("MB", big["message"])
        part = {"ok": True, "type": "video", "mime": "video/mp4", "size": 6, "stamp": "1", "data": base64.b64encode(b"abc").decode()}
        for answers in (lambda a: {**part, "stamp": a[a.index("--offset") + 1]},   # (written anew between its parts)
                        lambda a: {**part, "data": ""}, lambda a: {**part, "data": "?"}, lambda a: {**part, "size": "6"},
                        lambda a: {**part, "size": 4}, lambda a: {**part, "size": -1},
                        lambda a: part if a[-1] == "0" else {"ok": False, "message": "devbox didn't answer"}):
            with self.host(said=answers):
                got = self.show(self.video, "--host", "devbox", "--as-file")
            self.assertEqual((got["ok"], "file" in got, bool(got["message"])), (False, False, True))
            self.assertLessEqual(len(self.asked), 2)
            self.assertFalse(self.kept.exists() and list(self.kept.iterdir()))


class PathsTests(unittest.TestCase):
    def test_named_paths(self):
        text = ("See /a/b.png, `rel/c.JPG` and ./d.gif or ../e.webp; ![x](f.svg) file:///g/h.png https://i.com/j.png "
                "*.png k/*.png --out=/l.png /m.png:12 /m.png again")
        self.assertEqual(made.named_paths(text, "/w"), ["/a/b.png", "/w/rel/c.JPG", "/w/d.gif", "/e.webp", "/w/f.svg", "/g/h.png",
                                                         "/l.png", "/m.png"])
        self.assertEqual(made.named_paths(text, None), ["/a/b.png", "/g/h.png", "/l.png", "/m.png"])
        self.assertEqual(made.named_paths("nothing here", "/w"), [])
        self.assertEqual(len(made.named_paths(" ".join(f"/p/{n}.png" for n in range(50)), "/w")), made.NAMED_MAX)
        self.assertEqual(made.named_paths("a.png/b.png-c d.png.jpg:e.gif", "/w"), ["/w/a.png", "/w/d.png.jpg", "/w/e.gif"])

    def test_a_long_unbroken_run_beside_a_name(self):
        """What a command printed of a page with a font in it: base64 with no end to its words
        is gone through once (from each of its characters, this took seconds at every read)."""
        text = "saved shot.png\ndata:font/woff2;base64," + "iVBORw0/Kg+" * 20000
        start = time.process_time()
        self.assertEqual(made.named_paths(text, "/w"), ["/w/shot.png"])
        self.assertLess(time.process_time() - start, 5)   # (some 10 ms; it took minutes)

    def test_types(self):
        self.assertEqual([made.type_of(p) for p in ("/a/x.PNG", "/a/x.htm", "/h/.claude/plans/p.md", "/a/README.md", "/a/x.py", "/a/x.MP4", "/a/x.webm")],
                         ["picture", "page", "plan", None, None, "video", "video"])


if __name__ == "__main__":
    unittest.main()
