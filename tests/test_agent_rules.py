"""Another agent's own rules in the Permissions tab (week.py): GitHub Copilot's permissions-config.json read, a rule
taken out of it, and whether a Copilot runs there that isn't Talpy Den's own."""
import claude_guard  # noqa: F401  (first: no test runs the real claude)
import io
import json
import os
import subprocess
import sys
import tempfile
import unittest
from contextlib import redirect_stdout
from pathlib import Path
from unittest import mock

sys.dont_write_bytecode = True  # keep __pycache__ out of the plasmoid package
ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "package/contents/code"))
sys.path.insert(0, str(ROOT / "tests"))
import week  # noqa: E402
from test_remote import FakeSSH  # noqa: E402  (a stand-in ssh: runs the command here, in a made-up home)

COPILOT = "github-copilot-cli"


def made_up(webapp="/home/alice/webapp"):
    """A file with every kind of approval the docs list, one they don't, and fields they don't know."""
    return {
        "version": 7,
        "locations": {
            webapp: {
                "tool_approvals": [
                    {"kind": "commands", "commandIdentifiers": ["git status", "git:*", "npm test"], "since": "May"},
                    {"kind": "read"}, {"kind": "write"},
                    {"kind": "mcp", "serverName": "tracker", "toolName": "search_code"},
                    {"kind": "mcp", "serverName": "tracker", "toolName": None},
                    {"kind": "mcp-sampling", "serverName": "tracker"},
                    {"kind": "memory"},
                    {"kind": "custom-tool", "toolName": "deploy"},
                    {"kind": "extension-management"},
                    {"kind": "extension-management", "operation": "reload"},
                    {"kind": "extension-permission-access", "extensionName": "notes"},
                    {"kind": "teleport", "to": "mars"},
                ],
                "allowed_directories": ["/home/alice/shared"],
                "colour": "blue",
            },
            "/home/alice/api": {"tool_approvals": [{"kind": "commands", "commandIdentifiers": ["git status"]}]},
            "/home/alice/empty": {},
        },
        "unknown": {"kept": [1, 2.5, None]},
    }


class CopilotFile(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.home = Path(self.tmp.name) / "home"
        self.file = self.home / ".copilot/permissions-config.json"
        self.file.parent.mkdir(parents=True)
        env = mock.patch.dict(os.environ)
        env.start()
        self.addCleanup(env.stop)
        os.environ.pop("COPILOT_HOME", None)
        os.environ["HOME"] = str(self.home)
        self.proc = Path(self.tmp.name) / "proc"
        proc = mock.patch.object(week, "PROC", self.proc)
        proc.start()
        self.addCleanup(proc.stop)
        # (this process's number none of the made-up ones': in a container it's a small one too)
        own = mock.patch.object(week.os, "getpid", return_value=2 ** 22 + 1)
        own.start()
        self.addCleanup(own.stop)
        self.runs()

    def write(self, data, indent=2):
        self.file.write_text(data if isinstance(data, str) else json.dumps(data, indent=indent, ensure_ascii=False))

    def runs(self, *processes):
        """A made-up /proc: this Python, and each (pid, parent, group, argv, more: its comm, state, env) given."""
        for p in (("self", 1, 1, ["python3"], {}), *processes):
            pid, parent, group, argv, more = (*p, {})[:5]
            d = self.proc / str(pid)
            d.mkdir(parents=True, exist_ok=True)
            (d / "stat").write_text("%s (%s) %s %d %d 1 0 -1 0" % (pid, more.get("comm", "node"), more.get("state", "S"), parent, group))
            (d / "cmdline").write_text("\0".join(argv) + "\0" if argv else "")
            (d / "comm").write_text(more.get("comm", "node") + "\n")
            if "env" in more:
                (d / "environ").write_text("\0".join("%s=%s" % kv for kv in more["env"].items()) + "\0")
            if "root" in more:
                (d / "root").symlink_to(more["root"])

    def rules(self):
        return week.copilot_permissions(self.home)

    def rid(self, title, folder="/home/alice/webapp"):
        return next(r["id"] for r in self.rules()["rules"] if r["title"] == title and r["folder"] == folder)

    def revoke(self, rid, *more):
        out = io.StringIO()
        with redirect_stdout(out):
            week.main(["--revoke", rid, "--agent", COPILOT, *more])
        return json.loads(out.getvalue())

    def now(self):
        return json.loads(self.file.read_text())


class ReadTests(CopilotFile):
    def test_each_kind_of_approval_is_a_line_of_its_own(self):
        self.write(made_up())
        found = self.rules()
        self.assertEqual((found["agent"], found["where"], found["problem"], found["more"]), (COPILOT, "~/.copilot/permissions-config.json", "", False))
        self.assertEqual([(r["kind"], r["title"]) for r in found["rules"] if r["folder"] == "/home/alice/webapp"], [
            ("commands", "Run “git status”"), ("commands", "Run “git” with anything after it"), ("commands", "Run “npm test”"),
            ("read", "Read files"), ("write", "Change and create files"),
            ("mcp", "Use “search_code” of the MCP server “tracker”"), ("mcp", "Use every tool of the MCP server “tracker”"),
            ("mcp", "Let the MCP server “tracker” ask the model (sampling)"), ("memory", "Save to its memory"),
            ("tool", "Use the custom tool “deploy”"), ("extension", "Manage extensions"), ("extension", "Manage extensions: “reload”"),
            ("extension", "Let the extension “notes” use what needs a permission"), ("other", "“teleport” (a kind of rule Talpy Den doesn't know)"),
            ("dir", "Use files in /home/alice/shared")])
        self.assertEqual([(r["title"], r["place"]) for r in found["rules"] if r["folder"] == "/home/alice/api"], [("Run “git status”", "chats in /home/alice/api")])
        self.assertEqual(len({r["id"] for r in found["rules"]}), 16)
        first = found["rules"][0]
        self.assertRegex(first["id"], r"^[0-9a-f]{12}$")
        self.assertEqual((first["value"], first["where"], first["shared"], first["change"]),
                         ("git status", "~/.copilot/permissions-config.json", False,
                          "takes “git status” out of GitHub Copilot's rules for /home/alice/webapp in ~/.copilot/permissions-config.json"))
        self.assertEqual([r["id"] for r in self.rules()["rules"]], [r["id"] for r in found["rules"]])  # (the same at each read)

    def test_no_file_is_no_rule_and_no_problem(self):
        self.assertEqual((self.rules()["rules"], self.rules()["problem"]), ([], ""))

    def test_a_file_it_cant_read_is_said(self):
        for text in ("{not json", "[]", '{"locations": []}', "", '{"locations": {"/x": {"tool_approvals": [NaN]}}}', "[" * 200_000):
            self.write(text)
            self.assertEqual(self.rules()["rules"], [], text[:40])
            self.assertIn("~/.copilot/permissions-config.json", self.rules()["problem"], text[:40])
        self.write(made_up())
        with mock.patch.object(week, "COPILOT_MAX", 100):
            self.assertIn("larger than", self.rules()["problem"])
        elsewhere = self.home / "elsewhere.json"
        self.file.rename(elsewhere)
        self.file.symlink_to(elsewhere)
        self.assertEqual(self.rules()["rules"], [])
        self.assertIn("is a link to another file", self.rules()["problem"])

    def test_the_older_file_it_still_goes_by_is_said(self):
        (self.file.parent / "permissions-config").write_text(json.dumps(made_up()))
        self.assertIn("~/.copilot/permissions-config ", self.rules()["problem"])
        self.write({"locations": {}})
        self.assertEqual(self.rules()["problem"], "")

    def test_what_isnt_an_approval_is_left_out(self):
        self.write({"locations": {"/w": {"tool_approvals": [5, {"commandIdentifiers": ["ls"]}, {"kind": "commands", "commandIdentifiers": []},
                                                            {"kind": "commands", "commandIdentifiers": "ls"}, {"kind": "mcp", "serverName": "s"}],
                                         "allowed_directories": [7, ""]}, "/x": 3, "/y": {"tool_approvals": {"kind": "write"}}}})
        self.assertEqual([r["title"] for r in self.rules()["rules"]],
                         ["“commands” (a kind of rule Talpy Den doesn't know)", "“mcp” (a kind of rule Talpy Den doesn't know)"])

    def test_approvals_for_more_than_one_repository_are_said_to_be_there(self):
        self.write(dict(made_up(), cross_location_approvals={"extensions": ["notes"]}))
        self.assertTrue(self.rules()["more"])

    def test_copilot_home(self):
        own = self.home / "own"
        own.mkdir()
        os.environ["COPILOT_HOME"] = str(own)
        (own / "permissions-config.json").write_text(json.dumps(made_up()))
        self.assertEqual((self.rules()["where"], len(self.rules()["rules"])), ("~/own/permissions-config.json", 16))

    def test_the_tab_has_them_only_when_asked(self):
        self.write(made_up())
        for args, there in (([], False), (["--agents"], True)):
            out = io.StringIO()
            with redirect_stdout(out):
                week.main(["--permissions", *args])
            answer = json.loads(out.getvalue())
            self.assertEqual((answer["ok"], "copilot" in answer, answer["granted"]), (True, there, []))
        self.assertEqual(len(answer["copilot"]["rules"]), 16)

    def test_this_computer_left_out(self):
        self.write(made_up())
        out = io.StringIO()
        with redirect_stdout(out), mock.patch.object(week, "updated_cache", side_effect=AssertionError("read")):
            week.main(["--permissions", "--agents", "--not-here"])
        answer = json.loads(out.getvalue())
        self.assertEqual((answer["ok"], answer["prompts"], answer["granted"], "copilot" in answer), (True, None, [], False))


class RevokeTests(CopilotFile):
    def test_one_identifier_of_several_goes_and_the_rest_stays_as_it_is(self):
        self.write(made_up())
        self.file.chmod(0o640)
        r = self.revoke(self.rid("Run “git” with anything after it"))
        self.assertEqual((r["ok"], r["message"]), (True, "Revoked: Run “git” with anything after it (~/.copilot/permissions-config.json)"))
        want = made_up()
        want["locations"]["/home/alice/webapp"]["tool_approvals"][0]["commandIdentifiers"].remove("git:*")
        self.assertEqual(self.file.read_text(), json.dumps(want, indent=2, ensure_ascii=False))  # (its order and layout too)
        self.assertEqual(self.file.stat().st_mode & 0o777, 0o640)
        self.assertEqual([p.name for p in self.file.parent.iterdir()], ["permissions-config.json"])  # (no temp file left)

    def test_each_kind_goes_and_nothing_else(self):
        titles = [r["title"] for r in self.rules_of(made_up()) if r["folder"] == "/home/alice/webapp"]
        for title in titles:
            self.write(made_up())
            before = {r["id"] for r in self.rules()["rules"]}
            rid = self.rid(title)
            self.assertTrue(self.revoke(rid)["ok"], title)
            self.assertEqual(before - {r["id"] for r in self.rules()["rules"]}, {rid}, title)
            now, was = self.now(), made_up()
            for data in (now, was):
                for key in ("tool_approvals", "allowed_directories"):
                    data["locations"]["/home/alice/webapp"].pop(key)
            self.assertEqual(now, was, title)

    def rules_of(self, data):
        self.write(data)
        return self.rules()["rules"]

    def test_the_last_identifier_takes_its_approval_with_it_and_the_same_one_twice_goes_twice(self):
        self.write({"locations": {"/w": {"tool_approvals": [
            {"kind": "commands", "commandIdentifiers": ["ls", "ls"]}, {"kind": "commands", "commandIdentifiers": ["ls", "pwd"]}, {"kind": "write"}]}}})
        self.assertEqual(len(self.rules()["rules"]), 3)
        self.assertTrue(self.revoke(self.rid("Run “ls”", "/w"))["ok"])
        self.assertEqual(self.now(), {"locations": {"/w": {"tool_approvals": [{"kind": "commands", "commandIdentifiers": ["pwd"]}, {"kind": "write"}]}}})

    def test_an_empty_approval_beside_it_stays(self):
        empty = {"kind": "commands", "commandIdentifiers": []}
        self.write({"locations": {"/w": {"tool_approvals": [empty, {"kind": "commands", "commandIdentifiers": ["ls"]}, empty]}}})
        self.assertTrue(self.revoke(self.rid("Run “ls”", "/w"))["ok"])
        self.assertEqual(self.now()["locations"]["/w"]["tool_approvals"], [empty, empty])

    def test_a_file_that_would_lose_something_is_left_alone(self):
        for more in ('"a": 1, "a": 2', '"n": 0.12345678901234567890123'):   # (a key twice; more digits than Python keeps)
            self.write('{"locations": {"/w": {"tool_approvals": [{"kind": "write"}]}}, %s}' % more)
            before = self.file.read_text()
            self.assertFalse(self.revoke(self.rid("Change and create files", "/w"))["ok"])
            self.assertEqual(self.file.read_text(), before)

    def test_a_file_on_one_line_stays_on_one_and_odd_characters_stay_as_they_were(self):
        data = {"locations": {"/wé": {"tool_approvals": [{"kind": "commands", "commandIdentifiers": ["ls", "echo \ud800"]}]}}}
        self.file.write_text('{"locations":{"/wé":{"tool_approvals":[{"kind":"commands","commandIdentifiers":["ls","echo \\ud800"]}]}}}\n')
        self.assertTrue(self.revoke(self.rid("Run “ls”", "/wé"))["ok"])
        data["locations"]["/wé"]["tool_approvals"][0]["commandIdentifiers"].remove("ls")
        self.assertEqual(self.now(), data)
        self.assertEqual(self.file.read_text().count("\n"), 1)

    def test_a_rule_that_isnt_there_any_more_is_said_and_nothing_is_written(self):
        self.write(made_up())
        rid = self.rid("Read files")
        self.write({"locations": {}})
        for gone in (rid, "0123456789ab"):
            before = self.file.stat()
            r = self.revoke(gone)
            self.assertEqual((r["ok"], r["message"]), (False, "That rule isn't in ~/.copilot/permissions-config.json anymore"))
            self.assertEqual(self.file.stat().st_mtime_ns, before.st_mtime_ns)
        self.file.unlink()
        self.assertFalse(self.revoke(rid)["ok"])
        self.assertFalse(self.file.exists())

    def test_a_file_it_cant_read_is_never_written(self):
        self.write(made_up())
        rid = self.rid("Read files")
        elsewhere = self.home / "elsewhere.json"
        self.file.rename(elsewhere)
        self.file.symlink_to(elsewhere)
        r = self.revoke(rid)
        self.assertEqual((r["ok"], self.file.is_symlink(), json.loads(elsewhere.read_text())), (False, True, made_up()))
        self.assertIn("is a link to another file", r["message"])
        self.file.unlink()
        self.write("{broken")
        self.assertFalse(self.revoke(rid)["ok"])
        self.assertEqual(self.file.read_text(), "{broken")
        # (a number JSON can hold and Python can't write back)
        self.write(json.dumps(made_up())[:-1] + ', "big": 1e999}')
        before = self.file.read_text()
        self.assertFalse(self.revoke(rid)["ok"])
        self.assertEqual(self.file.read_text(), before)

    def test_another_users_file_is_left_to_them(self):
        self.write(made_up())
        rid = self.rid("Read files")
        with mock.patch.object(week.os, "geteuid", return_value=os.geteuid() + 1):   # (written by you, it would be yours)
            r = self.revoke(rid)
        self.assertEqual((r["ok"], self.now()), (False, made_up()))
        self.assertIn("another user's", r["message"])

    def test_another_agents_rules_arent_its_to_change(self):
        out = io.StringIO()
        with redirect_stdout(out):
            week.main(["--revoke", "0123456789ab", "--agent", "gemini"])
        self.assertFalse(json.loads(out.getvalue())["ok"])


class RunningTests(CopilotFile):
    """Whether a Copilot runs whose rules these are, that isn't Talpy Den's."""

    def test_what_is_a_copilot(self):
        for argv, is_one in ((["/usr/local/bin/copilot", "--acp"], True), (["copilot"], True),
                             (["node", "/usr/lib/node_modules/@github/copilot/index.js"], True),
                             (["/usr/bin/node", "--max-old-space-size=8192", "/home/alice/.npm-global/bin/copilot"], True),
                             (["node", "-r", "/x/hook.js", "/opt/copilot"], True), (["sh", "/opt/vscode/copilotCli/copilot", "-p", "hi"], True),
                             (["node", "/home/alice/webapp/server.js", "copilot"], False), (["vim", "copilot"], False),
                             (["bash", "-c", "copilot --version"], False), (["/usr/bin/copilot-language-server", "--stdio"], False),
                             (["ssh", "lab", "copilot --acp"], False), ([], False)):
            self.assertEqual(week.is_copilot(argv), is_one, argv)
        self.assertTrue(week.is_copilot(["node"], exe="/home/alice/.copilot/pkg/copilot (deleted)"))

    def test_talpy_dens_own_and_what_it_started_are_apart_from_the_others(self):
        self.write(made_up())
        self.runs((100, 1, 100, ["npm", "exec", "@github/copilot"]), (101, 100, 100, ["node", "/n/copilot", "--acp"]),
                  (102, 101, 102, ["copilot", "worker"]), (103, 1, 100, ["copilot", "left"]), (200, 1, 200, ["bash"]),
                  (201, 200, 201, ["copilot"]), (202, 200, 202, ["copilot"], {"state": "Z"}))
        self.assertEqual(week.copilot_running(["100"], self.file.parent), ([101, 102, 103], [201]))
        self.assertEqual(week.copilot_running([], self.file.parent)[0], [])

    def test_one_whose_rules_are_in_another_folder_doesnt_count(self):
        self.write(made_up())
        other = self.home / "other"
        other.mkdir()
        self.runs((1, 0, 1, ["copilot"], {"env": {"HOME": str(self.home)}, "root": "/"}),
                  (2, 0, 2, ["copilot"], {"env": {"HOME": str(self.home), "COPILOT_HOME": str(other)}, "root": "/"}),
                  (3, 0, 3, ["copilot"], {"env": {"HOME": str(self.home)}, "root": str(other)}),   # (a container's)
                  (4, 0, 4, ["copilot", "--config-dir=/x"], {"env": {"HOME": str(other)}, "root": "/"}),
                  (5, 0, 5, ["copilot"]))   # (it can't be told: it counts)
        self.assertEqual(week.copilot_running([], self.file.parent), ([], [1, 4, 5]))

    def test_elsewhere_ps_says(self):
        ps = "  7     1     7   {0} /opt/homebrew/bin/node /opt/homebrew/lib/node_modules/@github/copilot/index.js\n" \
             "  8     7     7   {0} /Applications/An App.app/bin/copilot --acp\n  9     1     9   {1} copilot\n 10     1    10   {0} vim notes\n"
        with mock.patch.object(week, "PROC", self.proc / "none"), mock.patch.object(week.subprocess, "run") as run:
            run.return_value = subprocess.CompletedProcess([], 0, ps.format(os.getuid(), os.getuid() + 1), "")
            self.assertEqual(week.copilot_running([], self.file.parent), ([], [7, 8]))
            self.assertEqual(week.copilot_running(["7"], self.file.parent), ([7, 8], []))
            run.return_value = subprocess.CompletedProcess([], 1, "", "usage: ps")
            self.assertIsNone(week.copilot_running([], self.file.parent))
            run.side_effect = FileNotFoundError
            self.assertIsNone(week.copilot_running([], self.file.parent))

    def test_with_one_outside_nothing_is_written_till_you_say_so(self):
        self.write(made_up())
        rid = self.rid("Read files")
        self.runs((201, 1, 201, ["copilot"]))
        r = self.revoke(rid)
        self.assertEqual((r["ok"], r["running"], self.now()), (False, True, made_up()))
        r = self.revoke(rid, "--anyway")
        self.assertEqual((r["ok"], r["running"]), (True, True))
        self.assertNotIn(rid, [x["id"] for x in self.rules()["rules"]])

    def test_where_it_cant_be_told_nothing_is_written_till_you_say_so(self):
        self.write(made_up())
        rid = self.rid("Read files")
        with mock.patch.object(week, "copilot_running", return_value=None):
            r = self.revoke(rid)
            self.assertEqual((r["ok"], r["running"], r["outside"], self.now()), (False, None, True, made_up()))
            self.assertTrue(self.revoke(rid, "--anyway")["ok"])

    def test_a_container_with_the_folder_from_outside_cant_tell(self):
        self.write(made_up())
        rid = self.rid("Read files")
        (self.proc / "self/ns").mkdir()
        for pids, mount, running in (("pid:[4026531836]", True, False), ("pid:[4026532999]", False, False), ("pid:[4026532999]", True, None)):
            (self.proc / "self/ns/pid").unlink() if (self.proc / "self/ns/pid").is_symlink() else None
            (self.proc / "self/ns/pid").symlink_to(pids)
            with mock.patch.object(week, "on_a_mount", return_value=mount):
                self.assertIs(week.outside(week.copilot_running([], self.file.parent), self.file.parent), running)
                if running is None:
                    r = self.revoke(rid)
                    self.assertEqual((r["ok"], r["running"], r["outside"], self.now()), (False, None, True, made_up()))
                    self.runs((201, 1, 201, ["copilot"]))   # (one seen there is one)
                    self.assertIs(self.revoke(rid)["running"], True)

    def test_talpy_dens_own_still_ending_is_waited_for_then_said(self):
        self.write(made_up())
        rid = self.rid("Read files")
        with mock.patch.object(week, "copilot_running", side_effect=[([100], []), ([100], []), ([], []), ([], [])]), mock.patch.object(week.time, "sleep"):
            self.assertTrue(self.revoke(rid, "--own", "100")["ok"])
        self.write(made_up())
        with mock.patch.object(week, "copilot_running", return_value=([100], [])), mock.patch.object(week, "COPILOT_END_WAIT", 0):
            r = self.revoke(rid, "--own", "100", "--anyway")
        self.assertEqual((r["ok"], self.now()), (False, made_up()))
        self.assertIn("still ending", r["message"])

    def test_a_copilot_that_began_meanwhile_is_seen_right_before_the_write(self):
        self.write(made_up())
        rid = self.rid("Read files")
        for later, says in ((([], [201]), "outside Talpy Den"), (([100], []), "still ending")):
            with mock.patch.object(week, "copilot_running", side_effect=[([], []), later]):
                r = self.revoke(rid)
            self.assertEqual((r["ok"], self.now()), (False, made_up()))
            self.assertIn(says, r["message"])
        self.assertEqual(r.get("outside"), None)

    def test_an_agents_token_names_its_process_there(self):
        token = "ab" * 16
        folder = self.home / ".local/state/talpy-den/agents"
        folder.mkdir(parents=True)
        (folder / token).write_text("50 7 100 9\n")
        os.environ.pop("XDG_RUNTIME_DIR", None)
        self.assertEqual(week.own_pids([token, "30", "cd" * 16, "x"], self.home), {100, 30})

    def test_the_look_alone(self):
        self.write(made_up())
        self.runs((201, 1, 201, ["copilot"]))
        out = io.StringIO()
        with redirect_stdout(out):
            week.main(["--agent", COPILOT])
        answer = json.loads(out.getvalue())
        self.assertEqual((answer["ok"], answer["running"], len(answer["copilot"]["rules"])), (True, True, 16))


class HostTests(FakeSSH):
    """A host's (this file runs there, on python3's stdin): its own file and processes."""

    def test_a_hosts_rules_and_revoking_one_there(self):
        saved = os.environ.pop("COPILOT_HOME", None)
        self.addCleanup(lambda: saved is None or os.environ.__setitem__("COPILOT_HOME", saved))
        file = self.fake_home / ".copilot/permissions-config.json"
        file.parent.mkdir()
        file.write_text(json.dumps(made_up("/srv/webapp")))
        self.assertNotIn("copilot", week.host_permissions("lab"))
        there = week.host_permissions("lab", True)["copilot"]
        self.assertEqual((there["where"], len(there["rules"])), ("~/.copilot/permissions-config.json", 16))
        self.assertEqual(there, week.copilot_permissions(self.fake_home))   # (its titles and questions, made here, as it has them itself)
        rid = next(r["id"] for r in there["rules"] if r["title"] == "Read files")

        def run(*args):
            out = io.StringIO()
            with redirect_stdout(out):
                week.main([*args, "--agent", COPILOT, "--on", "lab"])
            return json.loads(out.getvalue())
        look = run()
        # (None: these tests run in a container, its /tmp a mount)
        self.assertEqual((look["ok"], bool(look["running"]), len(look["copilot"]["rules"])), (True, False, 16))
        r = run("--revoke", rid, "--own", "ab" * 16, *(["--anyway"] if look["running"] is None else []))
        self.assertEqual((r["ok"], r["running"]), (True, look["running"]), r)
        self.assertNotIn({"kind": "read"}, json.loads(file.read_text())["locations"]["/srv/webapp"]["tool_approvals"])
        self.assertFalse(run("--revoke", rid)["ok"])


if __name__ == "__main__":
    unittest.main()
