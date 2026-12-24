"""Long text of one thing over and over (30,000 spaces, backticks, git's -c, …) in what an agent wrote, ran or read:
each reader goes through it once. A pattern that can read a part of it in two ways takes seconds over a line like
that, or never ends, and with it the status check, Talpy Chat, the Recap or a plan's page: a chat's reply and the
command it runs can hold any. Each reader has CPU_S of the processor's own time for it, so a busy computer fails none."""
import claude_guard  # noqa: F401  (first: no test runs the real claude)
import contextlib
import signal
import subprocess
import sys
import unittest
from unittest import mock

import test_pane

sys.dont_write_bytecode = True
import markdown_page  # noqa: E402  (test_pane has the code's folder on the path)
import stores  # noqa: E402
import week  # noqa: E402

td, pane, text_reply, tool_result, tool_use = test_pane.td, test_pane.pane, test_pane.text_reply, test_pane.tool_result, test_pane.tool_use
CPU_S = 3
LONG = 40_000
SAID = (" ", "\n", "\t", "`", "`a ", "[", "![](", "<", "/a", "0", "**a ", "_a", "> ", "| ", "- a\n", "```\n", "a? ", '"\\', "…")
RUN = (" ", "0", '"\\', "a=", "1>&2 ", "&& ", "env ", "$(", " -c", "<<E\n", "<<a", ' -m "', "git commit;")


class Late(BaseException):
    """(not an Exception: no reader takes it for a broken file)"""


@contextlib.contextmanager
def in_time():
    def late(*_):
        raise Late
    before = signal.signal(signal.SIGPROF, late)
    signal.setitimer(signal.ITIMER_PROF, CPU_S)
    try:
        yield
    finally:
        signal.setitimer(signal.ITIMER_PROF, 0)
        signal.signal(signal.SIGPROF, before)


class LongTextTests(test_pane.PaneFixture):
    def each(self, units, *reads):
        late = []
        for unit in units:
            for name, read in reads:
                try:
                    with in_time():
                        read(unit * (LONG // len(unit)))
                except Late:
                    late.append((name, unit))
        self.assertEqual(late, [])

    def test_a_chat_of_it_and_the_recap(self):
        profiles = td.discover_profiles(self.home)

        def written(long):
            t = self.now - 60
            self.chat(test_pane.prompt("a" + long, t),
                      {**text_reply("a" + long + "b", t + 1, "m1")},
                      tool_use("t1", "Bash", {"command": "a" + long + "b", "description": "a" + long + "b"}, t + 2),
                      tool_result("t1", t + 3, text="a" + long + "b"),
                      text_reply("Done\n\na" + long + "b", t + 4, "m3", "end_turn"),
                      {"type": "system", "subtype": "away_summary", "timestamp": test_pane.iso(t + 5), "content": "a" + long + "b"})

        def read(kind):
            def go(long):
                written(long)
                if kind == "chat":
                    self.assertTrue(pane.chat_conversation(self.home, [], test_pane.SID, suggest=True)["ok"])
                elif kind == "status":
                    self.collect(recent=5)
                else:
                    week.scan(profiles, {"files": {}}, int(self.now * 1000))
            return kind, go
        self.each(SAID, read("chat"), read("status"), read("Recap"))

    def test_a_command_of_it(self):
        self.each(RUN, ("a test run", lambda long: td.is_test_run("npm x " + long + "\x01")),
                  ("its commits", lambda long: week.commit_messages("git" + long + "\x01; echo commit")))

    def test_a_markdown_file_of_it_as_a_page(self):
        self.each(SAID + (">", "[a](", "__", "~~a ", "  a\n", "|a|b|\n", "|--"),
                  ("a line", lambda long: markdown_page.page("a" + long + "b")),
                  ("a heading", lambda long: markdown_page.page("# a" + long + "b")),
                  ("under a table's head", lambda long: markdown_page.page("|a|b|\n" + long + "b")),
                  ("a code block's first line", lambda long: markdown_page.page("```" + long + "`")))

    def test_another_agents_settings_and_version(self):
        file = self.home / "settings"
        (self.home / ".vibe").mkdir()

        def settings(long):
            file.write_text('{"a": 1, // b\n' + long + "\\")
            with self.assertRaises(stores.Unread):
                stores.settings_of(str(file))

        def folder(long):
            (self.home / ".vibe/config.toml").write_text(long + "x\n[session_logging]\n" + long + "x\nsave_dir = '/srv/x'\n")
            self.assertEqual(stores.vibe_dir(str(self.home), {}), "/srv/x")

        def version(long):
            with mock.patch.object(stores.subprocess, "run", return_value=subprocess.CompletedProcess([], 0, long.encode(), b"")):
                stores.codex_problem(["codex", {}])
        self.each((" ", "\n", '"', '\\"', "/* ", "//", ",", "0", "0.", "save_dir"), ("settings", settings), ("its chats' folder", folder), ("a version", version))

if __name__ == "__main__":
    unittest.main()
