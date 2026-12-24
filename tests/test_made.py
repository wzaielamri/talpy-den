"""What Claude made, in Talpy Chat (made.py, pane.py --conversation's "made"
items and --made): pictures, plans and pages under the steps and replies that
made or named them, folded; unfolded, one file the transcript names, capped."""
import claude_guard  # noqa: F401  (first: no test runs the real claude)
import base64
import io
import json
import os
import sys
import threading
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

    def test_documents_a_reply_names_by_their_name_once_the_turn_wrote_them(self):
        """`test.md` right after it was written, by a step or a command; not the README.md it only speaks of, nor an
        earlier turn's reply once a later turn, or you, changed it."""
        test, readme, site = self.folder / "test.md", self.folder / "README.md", self.folder / "docs/site.html"
        for f in (test, readme, site):
            write(f, "# A test\n\nWords.")
        at = lambda f, n: os.utime(f, (self.at(n), self.at(n)))   # noqa: E731
        at(test, 2), at(site, 2), at(readme, -60)
        ran = [*self.step(1, "b1"), text_reply("Created `test.md` and docs/site.html, as README.md says.", self.at(3), "r1")]
        self.assertEqual(self.lines(*ran), [("r1", "test.md"), ("r1", "site.html")])
        items = [i for i in pane.conversation(self.transcript)[0] if i["kind"] == "made"]
        self.assertEqual([(i["made"]["type"], i["made"]["path"], i["made"]["short"][0]) for i in items],
                         [("plan", str(test), "test.md"), ("page", str(site), "docs/site.html")])
        got = self.cli("--made", SID, "--path", str(test), "--profile", ".claude-work")
        self.assertEqual((got["ok"], got["type"], got["text"]), (True, "plan", "# A test\n\nWords."))
        # (changed in a later turn: that one's reply has the line)
        at(readme, 12)
        later = [prompt("now the README", self.at(10), cwd=self.cwd), *self.step(11, "b2"), text_reply("README.md says so now.", self.at(13), "r2")]
        self.assertEqual(self.lines(*ran, *later), [("r1", "test.md"), ("r1", "site.html"), ("r2", "README.md")])
        # (a step wrote it: its line stays, whenever the file changed since)
        wrote = [tool_use("w1", "Edit", {"file_path": str(readme), "old_string": "a", "new_string": "b"}, self.at(1), "m1"),
                 tool_result("w1", self.at(2)), text_reply("I changed `README.md`.", self.at(3), "r1")]
        self.assertEqual(self.lines(*wrote), [("r1", "README.md")])
        self.assertEqual(self.lines(*wrote, *later), [("r1", "README.md"), ("r2", "README.md")])
        self.assertEqual(self.lines(text_reply("See `README.md`.", self.at(3), "r1")), [])
        readme.unlink()
        self.assertEqual(self.lines(*wrote), [])

    def lines(self, *entries, limit=500):
        """What a chat shows of what was made, as (the item it's under, its name)."""
        for e in entries:
            e.setdefault("cwd", self.cwd)
        self.chat(prompt("write the design", self.t, cwd=self.cwd), *entries)
        return [(i["of"], i["text"]) for i in pane.conversation(self.transcript, limit=limit)[0] if i["kind"] == "made"]

    def step(self, n, k):
        return tool_use(k, "Bash", {"command": "true"}, self.at(n), f"m-{k}"), tool_result(k, self.at(n) + 0.1)

    def test_a_reply_after_a_step_has_its_own_line(self):
        """The one that says it's written, whatever announced it, also with the first one further back than what's shown;
        none twice in a row, and the first one's stays: it may be unfolded, being read."""
        design, shot = self.home / "notes/design.md", self.home / "shot.png"
        for named, name in ((design, "design.md"), (shot, "shot.png")):
            write(named, "x")
            first, more, last, again = (text_reply(text, self.at(n), k) for k, n, text in (
                ("r1", 1, f"I'll write it to `{named}`"), ("r2", 2, f"To `{named}`: first the data."), ("r3", 100, f"It's done: `{named}`"),
                ("r4", 101, f"As said: {named}")))
            self.assertEqual(self.lines(first, more, *self.step(40, "b1"), last, again), [("r1", name), ("r3", name)])
            steps = [e for n in range(130) for e in self.step(3 + n * 0.5, f"b{n}")]
            self.assertEqual(self.lines(first, *steps, last, limit=120), [("r3", name)])
            self.assertEqual(self.lines(first, *steps, last), [("r1", name), ("r3", name)])
            # (nor does the last one's go as more is shown)
            self.assertEqual(self.lines(first, more, limit=1), [("r2", name)])

    def test_a_picture_a_step_made_keeps_its_line_there(self):
        """One line a turn, unless it's further up than what's shown, or than a page of the chat."""
        svg = self.folder / "icon.svg"
        write(svg, SVG)
        made_it = (tool_use("w1", "Write", {"file_path": str(svg), "content": SVG}, self.at(1), "m1"), tool_result("w1", self.at(2)))
        said = text_reply("The icon is in icon.svg", self.at(90), "r1", stop="end_turn")
        few, many = ([e for n in range(count) for e in self.step(3 + n * 0.5, f"b{n}")] for count in (20, 130))
        self.assertEqual(self.lines(*made_it, *few, said), [("w1", "icon.svg")])
        self.assertEqual(self.lines(*made_it, *few, said, limit=10), [("r1", "icon.svg")])
        for limit in (120, 500):   # (Show Earlier doesn't take the reply's away)
            self.assertEqual(self.lines(*made_it, *many, said, limit=limit)[-1], ("r1", "icon.svg"))
        # (a picture Claude read after it said so: the reply's line shows what it saw, and it's enough for the turn)
        write(self.folder / "shot.png", "x")
        self.assertEqual(self.lines(text_reply("Let me look at shot.png", self.at(1), "r1"), tool_use("r", "Read", {"file_path": str(self.folder / "shot.png")}, self.at(2), "m1"),
                                    result("r", self.at(3), [image_block()]), text_reply("In shot.png the header is cut", self.at(4), "r2")), [("r1", "shot.png")])

    def test_a_thinking_line_takes_no_line_from_the_reply(self):
        design = self.home / "notes/design.md"
        write(design, "# D")
        thought = {"type": "assistant", "timestamp": iso(self.at(1)), "thinkingDisplay": "updates", "message": {
            "id": "t1", "role": "assistant", "content": [{"type": "thinking", "thinking": f"I should read {design} first"}]}}
        said = text_reply(f"Read the design first: `{design}`", self.at(5), "r1", stop="end_turn")
        self.assertEqual(self.lines(thought, *self.step(2, "b1"), said), [("r1", "design.md")])
        self.assertEqual(self.lines(thought, said), [("r1", "design.md")])

    def test_an_answer_to_a_new_message_has_its_own_line(self):
        design = self.home / "notes/design.md"
        write(design, "# D")
        self.assertEqual(self.lines(text_reply(f"It's in `{design}`", self.at(1), "r1", stop="end_turn"), prompt("Where is it?", self.at(20), cwd=self.cwd),
                                    text_reply(f"In `{design}`", self.at(21), "r2", stop="end_turn")), [("r1", "design.md"), ("r2", "design.md")])

    def test_a_path_with_spaces_in_code(self):
        names = "My Notes/plan.md", "My Notes/Screenshot at 10.00.png", "the paper.pdf", "My Notes/two.md"
        for n in names:
            write(self.home / n, "%PDF-")
        write(self.folder / "out put/a.png", "x")
        with mock.patch.dict(os.environ, {"HOME": str(self.home)}):
            self.assertEqual([n for _, n in self.lines(text_reply(
                f"`{self.home}/My Notes/plan.md:12`, `~/My Notes/Screenshot at 10.00.png`, `~/the paper.pdf` and `out put/a.png`; not ~/My Notes/two.md, "
                f"`cat ~/My Notes/two.md` or `~/My Notes/two.md and more`", self.at(1), "r1"))], ["Screenshot at 10.00.png", "the paper.pdf", "a.png", "plan.md"])

    def test_each_line_says_how_a_text_writes_its_file(self):
        """From the chat's folder and from the home folder, for a click on it in a reply."""
        project = self.home / "webapp"
        for f in ("webapp/notes.md", "notes.md", "webapp/docs/a.svg"):
            write(self.home / f, "x")
        write(self.folder / "b.png", "x")
        with mock.patch.dict(os.environ, {"HOME": str(self.home)}):
            self.lines(*(dict(e, cwd=str(project)) for e in (
                tool_use("w1", "Write", {"file_path": str(project / "docs/a.svg"), "content": "x"}, self.at(1), "m1"), tool_result("w1", self.at(2)),
                text_reply(f"The project's: `{project}/notes.md`, yours: `~/notes.md`, and {self.folder}/b.png", self.at(3), "r1"))))
            got = [i["made"].get("short") for i in pane.conversation(self.transcript)[0] if i["kind"] == "made"]
        self.assertEqual(got, [["docs/a.svg", "~/webapp/docs/a.svg"], ["~/repos/app/b.png"], ["notes.md", "~/webapp/notes.md"], ["~/notes.md"]])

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
        self.cli("--conversation", SID, "--profile", ".claude-work")   # (a host's arrives as one too: whole_answers.watch)

    def test_pdfs_a_reply_names(self):
        """By any path, there, and made or changed since the chat began: a manual that lay there before has none, nor
        has one a command's output names."""
        old, new, early = self.folder / "manual.pdf", self.folder / "build/thesis.pdf", self.home / "first-turn.pdf"
        for f in (old, new, early):
            f.parent.mkdir(exist_ok=True)
            f.write_bytes(b"%PDF-1.7 bytes")
        (self.folder / "folder.pdf").mkdir()
        os.utime(old, (self.t - 60, self.t - 60))
        os.utime(early, (self.at(1), self.at(1)))   # (an earlier turn's: since the chat began, not only this turn)
        items = self.items(
            text_reply("Working on it.", self.at(1), "r1", stop="end_turn"),
            prompt("and now?", self.at(20), cwd=self.cwd),
            tool_use("b1", "Bash", {"command": "latexmk"}, self.at(21), "m1"),
            tool_result("b1", self.at(22), text="Output written on build/thesis.pdf (112 pages)."),
            text_reply(f"Built `build/thesis.pdf` from manual.pdf; {early}, folder.pdf and nowhere.pdf too. Again: build/thesis.pdf",
                       self.at(23), "r2", stop="end_turn"))
        self.assertEqual(self.made(items), [("r2/made/0", "r2", "thesis.pdf", "file", str(new), 14, False),
                                            ("r2/made/2", "r2", "first-turn.pdf", "file", str(early), 14, False)])

    def test_when_a_chat_began_is_looked_up_only_for_a_pdf(self):
        """From its transcript's first entries, also where only its end is read."""
        paper, before = self.folder / "paper.pdf", self.folder / "before.pdf"
        for f, at in ((paper, self.at(5)), (before, self.t - 60)):
            f.write_bytes(b"%PDF-")
            os.utime(f, (at, at))
        entries = [text_reply("word " * 200, self.at(1), f"r{n}") for n in range(40)]
        with mock.patch.object(pane, "began_at", wraps=pane.began_at) as looked:
            self.items(*entries, text_reply("No file.", self.at(9), "e1", stop="end_turn"))
            looked.assert_not_called()
            self.chat(prompt("go", self.t, cwd=self.cwd), *[dict(e, cwd=self.cwd) for e in entries],
                      dict(text_reply("In paper.pdf and before.pdf", self.at(10), "e2", stop="end_turn"), cwd=self.cwd))
            with mock.patch.object(pane, "PANE_TAIL_BYTES", 2000):
                items, more = pane.conversation(self.transcript, limit=1)
            self.assertTrue(more)
            looked.assert_called_once()
        self.assertEqual([i["made"]["path"] for i in items if i["kind"] == "made"], [str(paper)])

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

    def names(self, *entries, **more):
        """What opens only from its name in a reply (made.py names), as (the reply, how the reply can write it)."""
        self.lines(*entries)
        items = pane.conversation(self.transcript, limit=500, by_name=True, **more)[0]
        self.assertEqual([i for i in items if i["kind"] == "made"], [i for i in pane.conversation(self.transcript, limit=500)[0] if i["kind"] == "made"])
        return [(i["key"], n.get("short", [n["path"]])[0]) for i in items for n in i.get("names", ())]

    def test_a_document_or_pdf_a_reply_only_names_opens_from_its_name(self):
        """Whoever wrote it, whenever: no line of its own, but in the reply's "names", for a caller that asks (--by-name)."""
        old = "test.md", "test.pdf", "docs/site.html", "README.md", "../beside.md", "shot.png", ".claude/plans/week.md"
        for name in old:
            write(self.folder / name, "%PDF- # T")
            os.utime(self.folder / name, (self.t - 60, self.t - 60))
        write(self.folder / "new.md", "x")
        os.utime(self.folder / "new.md", (self.at(2), self.at(2)))
        said = [text_reply("`test.md` (68 B), `test.pdf`, docs/./site.html and `../beside.md`; `new.md` is new, shot.png old; gone.md, a.txt no. "
                           "By .claude/plans/week.md",
                           self.at(3), "r1"),
                *self.step(4, "b1"), text_reply(f"Again `test.md`, and {self.folder}/README.md", self.at(5), "r2")]
        self.assertEqual(self.names(*said), [("r1", "test.pdf"), ("r1", "test.md"), ("r1", "docs/site.html"), ("r1", "../beside.md"), ("r1", ".claude/plans/week.md"), ("r2", "test.md")])
        self.assertEqual(self.lines(*said), [("r1", "shot.png"), ("r1", "new.md"), ("r2", "README.md")])
        self.assertNotIn("names", str(self.cli("--conversation", SID, "--profile", ".claude-work")))
        got = self.cli("--conversation", SID, "--profile", ".claude-work", "--by-name")["items"][1]["names"]
        self.assertEqual((got[1], got[-1]["title"]), ({"path": str(self.folder / "test.md"), "size": 9, "short": ["test.md"]}, "week"))
        there = self.cli("--conversation", SID, "--slice", "r2", "--above", "0", "--below", "0", "--by-name")["items"]
        self.assertEqual([[n["path"] for n in i["names"]] for i in there if i["kind"] == "claude"], [[str(self.folder / "test.md")]])
        self.assertEqual(self.cli("--made", SID, "--path", str(self.folder / "test.md"))["text"], "%PDF- # T")

    def test_what_only_a_name_opens_is_a_plain_file_of_its_kind(self):
        key = self.home / "secret.key"
        write(key, "SECRET")
        os.mkfifo(self.folder / "fifo.md")
        (self.folder / "folder.md").mkdir()
        (self.folder / "zero.pdf").symlink_to("/dev/zero")
        (self.folder / "link.md").symlink_to(key)
        turned = "no\u202etes.md"   # (its name read backward: known by its own characters, never by how it looks)
        for name in ("up.md", "run.sh", turned):
            write(self.folder / name, "x")
        for f in self.folder.iterdir():
            if f.is_file():
                os.utime(f, (self.t - 60, self.t - 60))
        long = "x" * 300 + ".md"
        got = self.names(text_reply(f"`fifo.md` `folder.md` `zero.pdf` `link.md` `docs/../../app/up.md` `run.sh` `{turned}` `up\0.md` `{long}` {'d/' * 3000}a.md",
                                    self.at(3), "r1"))
        self.assertEqual(got, [("r1", "link.md"), ("r1", "up.md"), ("r1", turned)])
        for name in ("fifo.md", "folder.md", "zero.pdf", "link.md"):   # (link.md: there, and refused once it's opened)
            shown = self.cli("--made", SID, "--path", str(self.folder / name))
            self.assertFalse(shown["ok"], name)
            self.assertNotIn("SECRET", str(shown))

    def test_what_only_a_name_opens_takes_no_lines_place(self):
        """Not listed among the items, and an answer has only the newest of them."""
        for n in range(made.NAMED_MAX + 3):
            write(self.folder / f"{n}.md", "x")
            os.utime(self.folder / f"{n}.md", (self.t - 60, self.t - 60))
        write(self.folder / "new.svg", SVG)
        flood = " ".join(f"{n}.md" for n in range(made.NAMED_MAX + 3))
        said = [text_reply(f"{flood} new.svg", self.at(n), f"r{n}") for n in range(1, 4)]
        self.assertEqual(len(self.names(*said)), 3 * made.NAMED_MAX)
        self.assertEqual(self.lines(*said), [("r1", "new.svg")])
        with mock.patch.object(made, "NAMES_MAX", made.NAMED_MAX + 2):
            self.assertEqual([of for of, _ in self.names(*said)], ["r2"] * 2 + ["r3"] * made.NAMED_MAX)

    def test_a_file_system_that_never_answers_keeps_no_chat_waiting(self):
        # (a mount whose server is gone: a look at a file there never ends)
        away, there = self.folder / "share", self.folder / "shot.png"
        there.write_bytes(PNG)
        released, stat = threading.Event(), os.stat
        self.addCleanup(released.set)

        def never(path, *a, **kw):
            if str(path).startswith(str(away)):
                released.wait(60)
            return stat(path, *a, **kw)
        names = " ".join(str(away / f"{n}/a.png") for n in range(20)) + f" {away}/0/b.png {there}"
        began = time.time()
        with mock.patch("os.stat", never), mock.patch.object(made, "LOOK_S", 0.2):
            items = self.items(tool_use("w1", "Write", {"file_path": str(away / "logo.svg"), "content": SVG}, self.at(1)),
                               tool_result("w1", self.at(2)), text_reply(f"First {there}, then {names}", self.at(3), "m1"),
                               start=f"Like [Image: {away}/mine.png] and [Image: {there}]")
        self.assertLess(time.time() - began, 5)
        self.assertEqual([m[4] for m in self.made(items)], [str(there)])
        self.assertEqual(items[0]["pictures"], [str(there)])

    def test_a_long_chat_reads_as_quickly(self):
        # (nothing is read for a step or a reply that names no such file: one stat a file named)
        entries = []
        for n in range(300):
            entries += [tool_use(f"b{n}", "Bash", {"command": f"echo {n}"}, self.at(n), f"m{n}"),
                        tool_result(f"b{n}", self.at(n) + 0.5, text="ok " * 200),
                        text_reply("Done, see the parser and the cache. " * 20, self.at(n) + 0.7, f"r{n}")]
        self.chat(prompt("go", self.t, cwd=self.cwd), *entries)
        with mock.patch.object(made.Collector, "stat", side_effect=AssertionError("stat")):
            items, _ = pane.conversation(self.transcript, limit=2000, by_name=True)
        self.assertFalse([i for i in items if i["kind"] == "made" or "names" in i])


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

    def test_a_file_shown_goes_by_its_own_name_as_it_was_opened(self):
        # (its name another file's right after it was opened: first a link to a key, then a picture put there; and a
        # picture, then written anew, as an agent does while you look at it)
        key, opens = self.folder / "secret.key", os.open
        write(key, "SECRET")
        os.unlink(self.png)
        os.symlink(key, self.png)

        def replaced(content):
            def opening(path, *a, **kw):
                fd = opens(path, *a, **kw)
                if os.fspath(path) == str(self.png):
                    (self.folder / "new").write_bytes(content)
                    os.replace(self.folder / "new", self.png)
                return fd
            return mock.patch("os.open", side_effect=opening)
        with replaced(PNG):
            self.assertEqual(made.show(None, str(self.png)), {"ok": False, "message": "It leads to a file that isn't a picture"})
        if os.path.exists("/proc/self/fd"):
            with replaced(b"another"):
                self.assertEqual(base64.b64decode(made.show(None, str(self.png))["data"]), PNG)

    def test_the_file_shown_is_the_one_that_was_checked(self):
        # (another program can give its name to another file at any moment: here, right as it's looked at, where the
        # system doesn't say an opened file's name)
        key, named = self.folder / "secret.key", os.path.realpath
        write(key, "SECRET")
        leads = os.readlink

        def silent(path, *a, **kw):
            if str(path).startswith("/proc/self/fd/"):
                raise OSError
            return leads(path, *a, **kw)
        unsaid = mock.patch("os.readlink", side_effect=silent)
        unsaid.start()
        self.addCleanup(unsaid.stop)

        def swapped(path, *a, **kw):
            real = named(path, *a, **kw)
            if os.path.lexists(path) and not os.path.islink(path):
                os.unlink(path)
                os.symlink(key, path)
            return real
        paper = self.folder / "paper.pdf"
        paper.write_bytes(b"%PDF-1.7")
        for path in (self.png, self.svg, self.plan, self.page, paper):
            with mock.patch("os.path.realpath", side_effect=swapped):
                got = made.show(None, str(path))
            self.assertTrue(path.is_symlink())
            self.assertEqual(got, {"ok": False, "message": got["message"]}, path)

        def plain_meanwhile(path, *a, **kw):   # (a link as it's opened and once it's looked at, the plain file in between)
            if not os.path.islink(path):
                return named(path, *a, **kw)
            os.unlink(path)
            write(Path(path), "x")
            real = named(path, *a, **kw)
            os.unlink(path)
            os.symlink(key, path)
            return real
        for path in (self.png, self.svg, self.plan, self.page, paper):
            with mock.patch("os.path.realpath", side_effect=plain_meanwhile):
                got = made.show(None, str(path))
            self.assertEqual(got, {"ok": False, "message": got["message"]}, path)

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
        with mock.patch.object(made, "PICTURE_SHOW_MAX", 10):
            self.assertEqual(self.show(self.png, "--step", "r1").get("big"), True)

    def test_a_transcript_too_long_to_go_through_names_nothing(self):
        with mock.patch.object(made, "TRANSCRIPT_LOOK_MAX", self.transcript.stat().st_size - 1):
            self.assertEqual(self.show(self.svg), {"ok": False, "message": "Not a file this chat made"})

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

    def test_a_hosts_answer_never_names_a_file_here(self):
        # (Save As… would copy it, Open would open it)
        key = self.folder / "secret.key"
        write(key, "SECRET")
        for said in ({}, {"mime": "image/png"}, {"mime": "image/x", "data": ""}, {"mime": ["image/png"], "data": ""},
                     {"mime": "image/png", "data": 5}, {"mime": "image/png", "data": "AAAA!"}, {"type": "plan", "text": "x"}):
            for more in ((), ("--step", "r1")):
                with mock.patch("remote.host_answer", return_value={"ok": True, "message": "", "file": str(key), **said}):
                    got = self.cli("--made", SID, "--path", "/srv/app/shot.png", "--host", "devbox", "--as-file", *more)
                self.assertEqual(got, {"ok": False, "message": "The picture didn't come whole"})


    def test_a_pdf_comes_as_its_bytes_a_part_at_a_time(self):
        paper, fake, other, key = (self.folder / n for n in ("paper.pdf", "fake.pdf", "link.pdf", "secret.key"))
        paper.write_bytes(b"%PDF-1.7\nbytes")
        write(key, "SECRET")
        write(fake, "SECRET")
        other.symlink_to(key)
        self.chat(prompt("go", self.t, cwd=self.cwd), text_reply("paper.pdf fake.pdf link.pdf", self.at(1), "r1", stop="end_turn"))
        got = self.show(paper)
        self.assertEqual((got["ok"], got["type"], got["mime"], got["size"]), (True, "file", "application/pdf", 14))
        self.assertEqual(base64.b64decode(got["data"]), b"%PDF-1.7\nbytes")
        self.assertEqual(self.show(fake), {"ok": False, "message": "It isn't a PDF"})
        self.assertEqual(self.show(other), {"ok": False, "message": "It leads to a file that isn't a PDF"})
        with mock.patch.object(made, "PDF_PART", 8):
            parts = [self.show(paper, "--offset", str(at)) for at in (0, 8)]
        self.assertEqual([base64.b64decode(p["data"]) for p in parts], [b"%PDF-1.7", b"\nbytes"])
        self.assertEqual({(p["size"], p["stamp"]) for p in parts}, {(14, str(paper.stat().st_mtime_ns))})
        with mock.patch.object(made, "PDF_SHOW_MAX", 10):
            self.assertEqual(self.show(paper), {"ok": False, "big": True, "message": "It's too big to show here (a file of 1 MB)"})
        with mock.patch.object(made, "PDF_BRING_MAX", 10):   # (less of a host's)
            self.assertTrue(self.show(paper)["ok"])
            self.assertEqual(made.show(str(self.transcript), str(paper), there=True)["message"], "It's too big to bring here (a file of 1 MB)")
        paper.unlink()
        os.mkfifo(paper)
        self.assertEqual(self.show(paper)["message"], "It isn't a plain file")
        # (a part fits in a host's answer)
        import remote
        self.assertLess(max(made.PDF_PART, made.VIDEO_PART) * 4 // 3 + 1000, remote.ANSWER_MAX)

    def test_a_picture_that_is_a_link_leads_to_a_picture(self):
        key, link = self.folder / "secret.key", self.folder / "logo.png"
        write(key, "SECRET")
        link.symlink_to(key)
        self.chat(prompt("go", self.t, cwd=self.cwd), text_reply(f"See {link}", self.at(1), "r1", stop="end_turn"))
        for more in ((), ("--as-file",)):
            self.assertEqual(self.show(link, *more), {"ok": False, "message": "It leads to a file that isn't a picture"})
        link.unlink()
        link.symlink_to(self.png)
        self.assertEqual(self.show(link)["ok"], True)


class AgentLinesTests(MadeFixture):
    """pane.py --named: the lines of another coding agent's chat, from what Talpy Chat has of it in memory; and
    --made - for one of them (the core asks only for one it listed)."""

    def named(self, *items, **more):
        said = json.dumps({"cwd": self.cwd, "began": int(self.t * 1000), "items": list(items), **more})
        got = self.cli("--named", "-", "--text", said)
        self.assertTrue(got["ok"], got)
        return got["lines"]

    def ms(self, n):
        return int(self.at(n) * 1000)

    def test_a_reply_and_steps_get_the_lines_claudes_do(self):
        shot, page, plan, notes, readme, paper, old = (self.folder / n for n in (
            "out/shot.png", "site/index.html", ".claude/plans/api.md", "notes.md", "README.md", "paper.pdf", "old.pdf"))
        for f in (shot, page, plan, notes, readme, paper, old):
            write(f, "%PDF-")
        os.utime(old, (self.t - 60, self.t - 60))
        lines = self.named(
            {"kind": "you", "at": self.ms(0)},
            {"kind": "tool", "key": "tool/e1", "at": self.ms(1), "edited": [
                {"path": str(page)}, {"path": str(plan), "text": "# The API\n\nWords."}, {"path": str(readme)},
                {"path": str(self.folder / "app.ts")}, {"path": str(self.folder / "gone.svg")}]},
            {"kind": "tool", "key": "tool/b1", "at": self.ms(2), "output": f"saved {shot} and paper.pdf"},
            {"kind": "claude", "key": "acp-3", "at": self.ms(3),
             "text": f"In `out/shot.png`, paper.pdf (not old.pdf), README.md and {notes}."})
        self.assertEqual([(i["kind"], i["key"], i["of"], i["text"], i["made"]["type"], i["made"]["path"], i["made"].get("gone", False)) for i in lines], [
            ("made", "tool/e1/made/0", "tool/e1", "index.html", "page", str(page), False),
            ("made", "tool/e1/made/1", "tool/e1", "Plan: The API", "plan", str(plan), False),
            ("made", "tool/e1/made/2", "tool/e1", "gone.svg", "picture", str(self.folder / "gone.svg"), True),
            ("made", "tool/b1/made/0", "tool/b1", "shot.png", "picture", str(shot), False),
            ("made", "acp-3/made/1", "acp-3", "paper.pdf", "file", str(paper), False),
            ("made", "acp-3/made/3", "acp-3", "notes.md", "plan", str(notes), False),
            ("made", "acp-3/made/4", "acp-3", "README.md", "plan", str(readme), False)])   # (this turn's edit)
        # (when it began isn't known, a chat the agent had before Talpy Den did: a PDF that's there)
        said = {"kind": "claude", "key": "r", "at": None, "text": "old.pdf"}
        self.assertEqual([[i["made"]["path"] for i in self.named(said, began=b)] for b in (None, self.ms(0))], [[str(old)], []])

    def test_a_reply_after_a_step_has_its_own_line(self):
        """As in Claude's chats; the steps that name no file are said by how many they are."""
        notes, shot = self.folder / "notes.md", self.folder / "shot.png"
        for f in (notes, shot):
            write(f, "x")
        reply = lambda key: {"kind": "claude", "key": key, "at": None, "text": f"`{notes}` and shot.png"}   # noqa: E731
        of = lambda *items: [i["of"] for i in self.named({"kind": "you", "at": None}, *items, began=None)]   # noqa: E731
        self.assertEqual(of(reply("r1"), reply("r2")), ["r1", "r1"])
        self.assertEqual(of(reply("r1"), {"kind": "steps", "n": 1}, reply("r2")), ["r1", "r1", "r2", "r2"])
        self.assertEqual(of(reply("r1"), {"kind": "you", "at": None}, reply("r2")), ["r1", "r1", "r2", "r2"])
        shoot = {"kind": "tool", "key": "tool/b", "at": None, "output": "shot.png"}
        self.assertEqual(of(shoot, {"kind": "steps", "n": 3}, {**reply("r1"), "text": "shot.png"}), ["tool/b"])
        self.assertEqual(of(shoot, {"kind": "steps", "n": 10 ** 9}, {**reply("r1"), "text": "shot.png"}), ["tool/b", "r1"])
        for n in (None, -1, True, 1.5, "9"):
            self.assertEqual(of(shoot, {"kind": "steps", "n": n}, {**reply("r1"), "text": "shot.png"}), ["tool/b"], n)
        self.assertEqual([i["made"]["short"][0] for i in self.named(reply("r1"))], ["shot.png", "notes.md"])

    def test_a_document_named_by_its_name_once_the_turn_wrote_it(self):
        """As in Claude's chats: an edit's, or one a command wrote then; none an old turn only speaks of."""
        test, readme = self.folder / "test.md", self.folder / "README.md"
        for f, n in ((test, 2), (readme, 60)):
            write(f, "# A test")
            os.utime(f, (self.at(n), self.at(n)))
        reply = {"kind": "claude", "key": "r", "at": self.ms(3), "text": "Made `test.md`; README.md is as it was."}
        you, edit = {"kind": "you", "at": self.ms(0)}, {"kind": "tool", "key": "tool/e", "at": self.ms(1), "edited": [{"path": str(readme)}]}
        of = lambda *items, **more: [(i["of"], i["text"]) for i in self.named(*items, **more)]   # noqa: E731
        self.assertEqual(of(you, reply), [("r", "test.md")])
        self.assertEqual(of(you, edit, reply), [("r", "test.md"), ("r", "README.md")])
        self.assertEqual(of(you, edit, {"kind": "you", "at": self.ms(2.5)}, {**reply, "at": self.ms(4)}), [("r", "test.md")])
        # (an earlier chat, replayed: all of it is of when it began; not known: only what an edit wrote)
        at = {"at": self.ms(0)}
        self.assertEqual(of({**you, **at}, {**reply, **at}), [("r", "test.md"), ("r", "README.md")])
        self.assertEqual(of({**you, "at": None}, {**edit, "at": None}, {**reply, "at": None}, began=None), [("r", "README.md")])

    def test_what_only_a_name_opens(self):
        """As in Claude's chats, beside the lines, each with a cap of its own."""
        old, new = self.folder / "old.md", self.folder / "new.md"
        for f, n in ((old, -60), (new, 2)):
            write(f, "x")
            os.utime(f, (self.at(n), self.at(n)))
        said = lambda k, **at: {"kind": "claude", "key": k, "at": self.ms(3), "text": "`old.md` and `new.md`", **at}   # noqa: E731
        ask = lambda items, began: self.cli("--named", "-", "--text", json.dumps({"cwd": self.cwd, "began": began, "items": items}))   # noqa: E731
        both = lambda got: ([i["text"] for i in got["lines"]], [os.path.basename(i["path"]) for i in got["names"]])   # noqa: E731
        self.assertEqual(both(ask([{"kind": "you", "at": self.ms(0)}, said("r")], self.ms(0))), (["new.md"], ["old.md"]))
        self.assertEqual(both(ask([{"kind": "you", "at": None}, said("r", at=None)], None)), ([], ["old.md", "new.md"]))
        turns = [x for n in range(made.LINES_MAX + 5) for x in ({"kind": "you", "at": self.ms(0)}, said(f"r{n}"))]
        got = ask(turns, self.ms(0))
        self.assertEqual([(len(got[k]), got[k][-1]["of"]) for k in ("lines", "names")], [(made.LINES_MAX, f"r{made.LINES_MAX + 4}")] * 2)

    def test_files_it_hands_over(self):
        """A resource_link's: any Markdown and a PDF from before the chat too, a file gone said so; once, though the reply names it."""
        old, notes = self.folder / "the paper.pdf", self.folder / "notes.md"
        write(old, "%PDF-")
        write(notes, "# N")
        os.utime(old, (self.t - 60, self.t - 60))
        gone = str(self.folder / "gone.pdf")
        lines = self.named({"kind": "you", "at": self.ms(0)},
                           {"kind": "claude", "key": "r", "at": self.ms(1), "text": f"Here: `{notes}`",
                            "files": [str(old), str(notes), gone, str(self.folder / "run.sh"), "rel.pdf", 7]})
        self.assertEqual([(i["made"]["path"], i["made"].get("gone", False)) for i in lines],
                         [(str(old), False), (str(notes), False), (gone, True)])
        step = {"kind": "tool", "key": "tool/x", "at": self.ms(1), "files": [str(old), "/etc/passwd", None]}
        self.assertEqual([(i["of"], i["made"]["path"]) for i in self.named(step)], [("tool/x", str(old))])

    def test_an_answer_never_grows_with_what_an_agent_says(self):
        for n in range(made.NAMED_MAX + 5):
            write(self.folder / f"p{n}.png", "x")
        flood = " ".join(f"p{n}.png" for n in range(made.NAMED_MAX + 5))
        most = made.LINES_MAX // made.NAMED_MAX + 5
        turns = [x for n in range(most) for x in ({"kind": "you", "at": self.ms(n)}, {"kind": "claude", "key": f"r{n}", "at": self.ms(n), "text": flood})]
        lines = self.named(*turns)
        self.assertEqual(len(lines), made.LINES_MAX)
        self.assertEqual(lines[-1]["key"], f"r{most - 1}/made/{made.NAMED_MAX - 1}")   # (the newest)

    def test_what_isnt_as_said_is_left_out_never_an_error(self):
        write(self.folder / "a.png", "x")
        good = {"kind": "claude", "key": "r", "at": None, "text": "a.png"}
        for bad in (None, 7, [], {}, {"kind": "claude"}, {"kind": "claude", "key": 3, "text": "a.png"}, {"kind": "claude", "key": "x", "text": ["a.png"]},
                    {"kind": "tool", "key": "x", "edited": "a.png"}, {"kind": "tool", "key": "x", "edited": [None, {"path": 3}, {"path": "a.png"}]},
                    {"kind": "tool", "key": "x", "output": 3}, {"kind": "claude", "key": "x", "files": "a.png"}, {"kind": "made", "key": "x"},
                    {"kind": "claude", "key": "x", "text": "", "files": ["/x\0.png"]}, {"kind": "tool", "key": "x", "files": ["/x\0.png"]}):
            self.assertEqual([i["key"] for i in self.named(bad, good)], ["r/made/0"], bad)
        for said in ("", "x", "[]", "{}", '{"items": 3}', '{"items": [], "cwd": 3, "began": "x"}'):
            got = self.cli("--named", "-", "--text", said)
            self.assertEqual((got["ok"], got.get("lines")), (True, []) if said.startswith('{"items": []') else (False, None), said)

    def test_unfolded_one_is_checked_as_claudes(self):
        """The core listed it; still only a plain file of a kind Talpy Chat shows, a link's end too, and capped."""
        key, notes, link, page = (self.folder / n for n in ("secret.key", "notes.md", "link.md", "page.html"))
        write(key, "SECRET")
        write(notes, "# N")
        write(page, "<script>1</script>")
        link.symlink_to(key)
        show = lambda path: self.cli("--made", "-", "--path", str(path))   # noqa: E731
        self.assertEqual((show(notes)["ok"], show(notes)["text"], show(page)["type"]), (True, "# N", "page"))
        for path in (key, link, "notes.md", str(self.folder) + "/x/../notes.md", str(notes) + "\0", "/dev/zero", "/proc/self/environ"):
            got = show(path)
            self.assertFalse(got["ok"], path)
            self.assertNotIn("SECRET", str(got))
        self.assertFalse(self.cli("--made", "-", "--path", str(notes), "--step", "r1")["ok"])   # (no transcript to look in)

    def test_on_a_host_what_was_said_goes_on_its_stdin(self):
        with mock.patch("remote.host_answer", return_value={"ok": True, "lines": []}) as asked:
            self.assertEqual(self.cli("--named", "-", "--text", "{}", "--host", "devbox"), {"ok": True, "lines": []})
        self.assertEqual(asked.call_args[0][1], ["--named", "-", "--text", "{}"])
        self.assertEqual(asked.call_args[1]["also"], ("made.py",))


class ShowVideoTests(MadeFixture):
    """pane.py --made … --as-file of a video: a name of its own for it in Talpy Den's folder, the only one a chat's
    page plays from."""

    BYTES = b"\0\0\0\x08free" + bytes(range(256)) * 40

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

    def test_a_copy_is_a_new_file_of_yours_alone(self):
        part, mask = str(self.folder / "x.part"), os.umask(0)
        self.addCleanup(os.umask, mask)
        made.to_write(part).close()
        self.assertEqual(os.stat(part).st_mode & 0o777, 0o600)
        with self.assertRaises(FileExistsError):
            made.to_write(part)

    def test_its_name_there_is_of_the_file_that_was_looked_at(self):
        # (another file given its name before it got one there)
        key, link = self.folder / "secret.key", os.link
        write(key, "SECRET")
        with mock.patch("os.link", side_effect=lambda path, to: link(key, to)):
            at = Path(self.show(self.video, "--as-file")["file"])
        self.assertEqual((at.read_bytes(), key.stat().st_nlink), (self.BYTES, 1))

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
        self.video.write_bytes(self.BYTES[:50])
        with mock.patch("time.time", return_value=later):
            new = Path(made.to_play(self.home, str(self.video))["file"])
        self.assertEqual((old.exists(), new.read_bytes()), (False, self.BYTES[:50]))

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

    def test_a_list_of_addresses_named_as_a_video_is_never_played(self):
        # (a player goes by what's in it, and loads each address: HLS)
        for text in (b"#EXTM3U\n#EXTINF:1,\nhttps://example.com/a.ts\n", b"\n#EXTM3U\n", b"text"):
            self.video.write_bytes(text)
            no = {"ok": False, "message": "It isn't a video"}
            self.assertEqual(self.show(self.video, "--as-file"), no)
            with self.host():
                self.assertEqual(self.show(self.video, "--host", "devbox", "--as-file"), no)
            part = {"ok": True, "size": len(text), "stamp": "1", "data": base64.b64encode(text).decode()}
            with self.host(said=lambda a: dict(part)):   # (nor one a host sends all the same)
                self.assertEqual(self.show(self.video, "--host", "devbox", "--as-file"), no)
        self.assertFalse(self.kept.exists() and list(self.kept.iterdir()))
        for begins in (b"\0\0\0\x20ftypisom", b"\0\0\0\x08wide\0\0", b"\x1aE\xdf\xa3\x01\0\0\0"):
            self.video.write_bytes(begins)
            self.assertEqual(self.show(self.video, "--as-file")["ok"], True, begins)

    def test_a_video_made_of_nothing_but_tiny_boxes(self):
        self.video.write_bytes(b"\0\0\0\x08free" * 200_000)
        looks = []

        class Counted(io.FileIO):
            def read(self, size=-1):
                looks.append(size)
                return super().read(size)
        with mock.patch.object(made, "open", lambda path, mode: Counted(path), create=True):
            self.assertFalse(made.has_sound(str(self.video)))
        self.assertLessEqual(len(looks), 1000)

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
            return said(args) if said else {"message": "", **made.show(str(self.transcript), str(video), offset=int(self.asked[-1]), there=True)}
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
        part = {"ok": True, "type": "video", "mime": "video/mp4", "size": 16, "stamp": "1", "data": base64.b64encode(self.BYTES[:8]).decode()}
        for answers in (lambda a: {**part, "stamp": a[a.index("--offset") + 1]},   # (written anew between its parts)
                        lambda a: {**part, "data": ""}, lambda a: {**part, "data": "?"}, lambda a: {**part, "size": "16"},
                        lambda a: {**part, "size": 4}, lambda a: {**part, "size": -1}, lambda a: {**part, "stamp": 1},
                        lambda a: part if a[-1] == "0" else {"ok": False, "message": "devbox didn't answer"}):
            with self.host(said=answers):
                got = self.show(self.video, "--host", "devbox", "--as-file")
            self.assertEqual((got["ok"], "file" in got, bool(got["message"])), (False, False, True))
            self.assertLessEqual(len(self.asked), 2)
            self.assertFalse(self.kept.exists() and list(self.kept.iterdir()))
        # (each side has the limit: a machine that has none isn't asked for the rest, and none sends more by itself)
        with self.host(said=lambda a: {**part, "size": made.VIDEO_BRING_MAX + 1} if a[-1] == "0" else {"ok": False, "message": "asked on"}):
            self.assertEqual((self.show(self.video, "--host", "devbox", "--as-file").get("big"), self.asked), (True, ["0"]))
        with mock.patch.object(made, "VIDEO_BRING_MAX", 5000):
            self.assertEqual(made.part_of(str(self.video), 0).get("big"), True)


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

    def test_a_page_of_the_chat_is_pane_pys(self):
        self.assertEqual(made.APART, pane.PANE_ITEMS)

    def test_types(self):
        self.assertEqual([made.type_of(p) for p in ("/a/x.PNG", "/a/x.htm", "/h/.claude/plans/p.md", "/a/README.md", "/a/x.py", "/a/x.MP4", "/a/x.webm")],
                         ["picture", "page", "plan", None, None, "video", "video"])


if __name__ == "__main__":
    unittest.main()
