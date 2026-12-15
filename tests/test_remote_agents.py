"""Coding agents on SSH hosts and in containers: which ones are installed
there (--agent-which), and the command line here that runs one there
(--agent-line), through the stand-in ssh and engines of test_remote and
test_containers."""
import claude_guard  # noqa: F401  (first: no test runs the real claude)
import contextlib
import io
import json
import shlex
import shutil
import subprocess
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from test_remote import remote, unwrapped  # noqa: E402
from test_containers import DEV_LABELS, FakeEngines  # noqa: E402


class AgentTests(FakeEngines):
    def setUp(self):
        tools = {tool: shutil.which(tool) for tool in ("ls", "grep", "sort")}  # (a host's own, for nvm's: AGENT_PATH)
        super().setUp()
        for tool, found in tools.items():
            (self.tools / tool).symlink_to(found)

    def run_main(self, *args):
        out = io.StringIO()
        with contextlib.redirect_stdout(out):
            remote.main(list(args))
        return json.loads(out.getvalue())

    def installed(self, home, folder, name="gemini"):
        """An agent's command in a folder of home: what it prints, the lines it reads."""
        path = home / folder / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text("#!/bin/sh\nexec cat\n")
        path.chmod(0o755)
        return path


class AgentLineTests(AgentTests):
    def test_a_hosts_line(self):
        argv = self.run_main("--agent-line", "lab", "gemini --acp")["argv"]
        self.assertEqual(argv[:3], ["ssh", "-o", "ServerAliveInterval=15"])  # (first: ssh keeps an option's first value)
        self.assertIn("BatchMode=yes", argv)  # (never asks: there's no terminal)
        self.assertEqual(argv[-3:], ["-T", "lab", remote.posix(remote.AGENT_PATH + "exec gemini --acp")])
        # it runs there, stdin and stdout piped
        self.installed(self.fake_home, "bin", "echoer")
        argv = self.run_main("--agent-line", "lab", "env 'K=v w' bin/echoer")["argv"]
        r = subprocess.run(argv, input="ping\n", capture_output=True, text=True, timeout=30)
        self.assertEqual((r.returncode, r.stdout), (0, "ping\n"), r.stderr)

    def test_a_containers_line(self):
        self.engine("docker")
        self.put({"web": self.container("web", labels=DEV_LABELS, users=["root", "vscode"])})
        argv = self.run_main("--agent-line", "docker:web", "gemini --acp")["argv"]
        self.assertEqual(argv, ["docker", "exec", "-i", "-u", "vscode", "web", "sh", "-c",
                                remote.AGENT_PATH + "exec gemini --acp"])
        self.installed(self.homes / "web", "bin", "echoer")
        argv = self.run_main("--agent-line", "docker:web", "bin/echoer")["argv"]
        r = subprocess.run(argv, input="ping\n", capture_output=True, text=True, timeout=30)
        self.assertEqual((r.returncode, r.stdout), (0, "ping\n"), r.stderr)

    def test_a_hosts_containers_line(self):
        self.engine("podman", self.host_engines)
        self.put({"web": self.container("web")})
        argv = self.run_main("--agent-line", "podman:web@lab", "gemini --acp")["argv"]
        self.assertEqual(argv[0], "ssh")
        self.assertEqual(argv[-3:-1], ["-T", "lab"])
        self.assertEqual(unwrapped(argv[-1]), "podman exec -i web sh -c " + shlex.quote(remote.AGENT_PATH + "exec gemini --acp"))

    def test_an_nvm_agent_starts_with_its_node(self):
        # (found in nvm's folder with no profile naming it, and started there: its `#!/usr/bin/env node` gets the
        # node beside it, as the core's line puts its folder first, not another version's; by name, the newest
        # version's, by number: v22 before v20, v18 and v9; a folder that isn't a version left out)
        nvm = self.fake_home / ".nvm/versions/node"
        for version in ("v9.0.0", "v18.20.0", "v20.11.0", "v22.1.0", "lts"):
            node = nvm / version / "bin/node"
            node.parent.mkdir(parents=True)
            node.write_text(f'#!/bin/sh\nprintf "node {version} %s %s\\n" "${{1##*/}}" "$2"\nexec cat\n')
            node.chmod(0o755)
        gemini = nvm / "v20.11.0/bin/gemini"
        gemini.write_text("#!/usr/bin/env node\n")
        gemini.chmod(0o755)
        qwen = [self.installed(nvm / version, "bin", "qwen") for version in ("v18.20.0", "v22.1.0", "lts")][1]
        self.assertEqual(self.run_main("--agent-which", "lab", "gemini", "qwen")["found"],
                         {"gemini": str(gemini), "qwen": str(qwen)})
        command = f"env {shlex.quote('PATH=' + str(gemini.parent))}:\"$PATH\" {shlex.quote(str(gemini))} --acp"
        argv = self.run_main("--agent-line", "lab", command)["argv"]
        r = subprocess.run(argv, input="ping\n", capture_output=True, text=True, timeout=30)
        self.assertEqual((r.returncode, r.stdout), (0, "node v20.11.0 gemini --acp\nping\n"), r.stderr)
        argv = self.run_main("--agent-line", "lab", "gemini --acp")["argv"]   # (by its name: found the same way)
        r = subprocess.run(argv, input="", capture_output=True, text=True, timeout=30)
        self.assertEqual((r.returncode, r.stdout), (0, "node v22.1.0 gemini --acp\n"), r.stderr)

    def test_not_a_place(self):
        self.assertFalse(self.run_main("--agent-line", "-oProxyCommand=x", "gemini --acp")["ok"])


class AgentWhichTests(AgentTests):
    def test_found_on_the_login_path(self):
        # (a login greeting doesn't count; ~/.profile's PATH does)
        gemini = self.installed(self.fake_home, "tools/bin")
        (self.fake_home / ".profile").write_text('echo "Welcome!"\nPATH="$HOME/tools/bin:$PATH"\n')
        self.assertEqual(self.run_main("--agent-which", "lab", "gemini", "goose"),
                         {"found": {"gemini": str(gemini), "goose": None}})
        self.assertEqual([host for host, _command in self.calls()], ["lab"])  # (one sh there for them all)

    def test_without_a_profile(self):
        # (sh leaves on a `.` of a file that isn't there, or one that fails, and an `exec zsh` there takes the
        # shell: the answer comes all the same; installers' and nvm's folders are searched without it)
        opencode = self.installed(self.fake_home, ".opencode/bin", "opencode")
        gemini = self.installed(self.fake_home, ".nvm/versions/node/v20.11.0/bin")
        self.assertEqual(self.run_main("--agent-which", "lab", "opencode", "gemini", "goose"),
                         {"found": {"opencode": str(opencode), "gemini": str(gemini), "goose": None}})
        for profile in ("if then fi\n", "exec cat\n"):
            (self.fake_home / ".profile").write_text(profile)
            self.assertEqual(self.run_main("--agent-which", "lab", "opencode")["found"], {"opencode": str(opencode)},
                             profile)

    def test_only_commands_count(self):
        # (a folder, a file that can't run, a shell function there: not an agent)
        (self.fake_home / ".local/bin/goose").mkdir(parents=True)
        (self.fake_home / ".local/bin/qwen").write_text("#!/bin/sh\n")
        (self.fake_home / ".profile").write_text("copilot() { :; }\n")
        self.assertEqual(self.run_main("--agent-which", "lab", "goose", "qwen", "copilot")["found"],
                         {"goose": None, "qwen": None, "copilot": None})

    def test_in_a_container(self):
        self.engine("docker")
        self.put({"web": self.container("web")})
        gemini = self.installed(self.homes / "web", ".local/bin")
        self.assertEqual(self.run_main("--agent-which", "docker:web", "gemini", "goose"),
                         {"found": {"gemini": str(gemini), "goose": None}})

    def test_odd_names_refused(self):
        for odd in ("gem;ini", "$(id)", "gemini\n", "-v"):
            err = io.StringIO()
            with self.assertRaises(SystemExit) as stop, contextlib.redirect_stderr(err), \
                    contextlib.redirect_stdout(io.StringIO()):
                remote.main(["--agent-which", "lab", "gemini", odd])
            self.assertEqual(stop.exception.code, 2, odd)
            self.assertIn(repr(odd), err.getvalue())
        self.assertEqual(self.calls(), [])

    def test_a_host_it_cant_reach(self):
        self.mode("unreachable")
        out = self.run_main("--agent-which", "lab", "gemini")
        self.assertFalse(out["ok"])
        self.assertNotIn("found", out)
        self.assertIn("Can't reach lab", out["message"])


if __name__ == "__main__":
    unittest.main()
