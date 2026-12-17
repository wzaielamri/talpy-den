"""Coding agents on SSH hosts and in containers: which ones are installed
there (--agent-which), and the command line here that runs one there
(--agent-line), through the stand-in ssh and engines of test_remote and
test_containers."""
import claude_guard  # noqa: F401  (first: no test runs the real claude)
import contextlib
import io
import json
import os
import shlex
import shutil
import signal
import subprocess
import sys
import time
import unittest
from pathlib import Path
from unittest import mock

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
        self.assertIn("ForwardAgent=no", argv)  # (nor an SSH agent, nor X11, whatever ~/.ssh/config says)
        self.assertIn("ForwardX11=no", argv)
        self.assertEqual(argv[-3:], ["-T", "lab", remote.posix(remote.agent_script("gemini --acp"))])
        # it runs there, stdin and stdout piped
        self.installed(self.fake_home, "bin", "echoer")
        argv = self.run_main("--agent-line", "lab", "env 'K=v w' bin/echoer")["argv"]
        r = subprocess.run(argv, input="ping\n", capture_output=True, text=True, timeout=30)
        self.assertEqual((r.returncode, r.stdout), (0, "ping\n"), r.stderr)
        # (its status is the line's)
        argv = self.run_main("--agent-line", "lab", "sh -c 'cat; exit 3'")["argv"]
        r = subprocess.run(argv, input="ping\n", capture_output=True, text=True, timeout=30)
        self.assertEqual((r.returncode, r.stdout), (3, "ping\n"), r.stderr)

    def test_a_containers_line(self):
        self.engine("docker")
        self.put({"web": self.container("web", labels=DEV_LABELS, users=["root", "vscode"])})
        argv = self.run_main("--agent-line", "docker:web", "gemini --acp")["argv"]
        self.assertEqual(argv, ["docker", "exec", "-i", "-u", "vscode", "web", "sh", "-c",
                                remote.agent_script("gemini --acp")])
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
        self.assertIn("ForwardAgent=no", argv)
        self.assertIn("ForwardX11=no", argv)
        self.assertEqual(unwrapped(argv[-1]), "podman exec -i web sh -c " + shlex.quote(remote.agent_script("gemini --acp")))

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

    def test_a_container_that_isnt_running_says_so(self):
        # (as --attach says it, and nothing runs in it)
        self.engine("docker")
        self.put({"web": self.container("web", state="exited")})
        out = self.run_main("--agent-line", "docker:web", "gemini --acp")
        self.assertEqual((out["ok"], out["error"]), (False, "web is stopped. Start it with Start in Talpy Den, or: docker start web"))
        self.assertNotIn("argv", out)
        self.put({"web": self.container("web", state="paused")})
        self.assertEqual(self.run_main("--agent-line", "docker:web", "gemini --acp")["error"], "web is paused (docker unpause web).")
        self.put({})
        self.assertEqual(self.run_main("--agent-line", "docker:web", "gemini --acp")["error"], "There's no container web any more.")
        self.assertEqual([c[:2] for c in self.engine_calls()], [["docker", "container"]] * 3)  # (an inspect each: no exec)
        self.assertEqual(self.run_main("--agent-line", "podman:web", "gemini --acp")["error"], "Podman isn't installed here.")

    def test_a_container_made_again_runs_as_its_user_now(self):
        # (the user kept from its last inspect isn't in the one made again: asked anew, as run_on does after "unable to
        # find user")
        self.engine("docker")
        self.put({"web": self.container("web", labels=DEV_LABELS, users=["root", "vscode"])})
        self.assertIn("vscode", self.run_main("--agent-line", "docker:web", "gemini --acp")["argv"])
        self.put({"web": self.container("web", id="f" * 64, users=["root"])})
        self.installed(self.homes / "web", "bin", "echoer")
        argv = self.run_main("--agent-line", "docker:web", "bin/echoer")["argv"]
        self.assertEqual(argv[:4], ["docker", "exec", "-i", "web"])
        r = subprocess.run(argv, input="ping\n", capture_output=True, text=True, timeout=30)
        self.assertEqual((r.returncode, r.stdout), (0, "ping\n"), r.stderr)

    def test_an_agents_own_keys_come_from_the_login_profile(self):
        # (only the variables named, read there and exported to the agent: never on a command line, here or there)
        secret = "sk-it's a\"secret$(id)`x`\\"
        (self.fake_home / ".profile").write_text(  # (read once: the PATH and the keys at once)
            f"echo x >>\"$HOME/read\"\nexport GEMINI_API_KEY={shlex.quote(secret)}\nexport OTHER_KEY=not-for-it\n"
            "export EMPTY_KEY=\n")
        printer = self.fake_home / "bin/printer"
        printer.parent.mkdir(parents=True, exist_ok=True)
        printer.write_text('#!/bin/sh\nprintf "%s|%s|%s|%s" "$GEMINI_API_KEY" "${OTHER_KEY-unset}" "${EMPTY_KEY-unset}" '
                           '"${GOOGLE_API_KEY-unset}"\n')
        printer.chmod(0o755)
        argv = self.run_main("--agent-line", "lab", "bin/printer", "GEMINI_API_KEY", "EMPTY_KEY", "GOOGLE_API_KEY")["argv"]
        self.assertNotIn("sk-", " ".join(argv))
        r = subprocess.run(argv, input="", capture_output=True, text=True, timeout=30)
        self.assertEqual((r.returncode, r.stdout), (0, secret + "|unset|unset|unset"), r.stderr)
        self.assertNotIn("sk-", self.log.read_text())  # (the command ssh ran there)
        self.assertEqual((self.fake_home / "read").read_text(), "x\n")
        # (without names: the PATH alone, as before)
        argv = self.run_main("--agent-line", "lab", "bin/printer")["argv"]
        self.assertEqual(argv[-1], remote.posix(remote.AGENT_PATH + remote.agent_exec("bin/printer")))
        r = subprocess.run(argv, input="", capture_output=True, text=True, timeout=30)
        self.assertEqual(r.stdout, "|unset|unset|unset")

    def test_odd_variable_names_refused(self):
        for odd in ("GEMINI-KEY", "$(id)", "A B", "1X", ""):
            err = io.StringIO()
            with self.assertRaises(SystemExit) as stop, contextlib.redirect_stderr(err), \
                    contextlib.redirect_stdout(io.StringIO()):
                remote.main(["--agent-line", "lab", "gemini --acp", "GEMINI_API_KEY", odd])
            self.assertEqual(stop.exception.code, 2, odd)
            self.assertIn(repr(odd), err.getvalue())
            with self.assertRaises(ValueError):  # (a caller of its own: never pasted into sh)
                remote.agent_line("lab", "gemini --acp", ["GEMINI_API_KEY", odd])
        with self.assertRaises(ValueError):
            remote.agent_line("lab", "gemini --acp", [f"K{n}" for n in range(remote.AGENT_VARS_MAX + 1)])


    def test_what_a_shared_connection_carries_is_dropped(self):
        # (an SSH agent's socket and an X display, which a connection another ssh opened, forwarding them, may carry:
        # never an agent's there, its start's nor its sign-in's, nor a key's name that ~/.profile sets)
        os.environ["FAKE_REMOTE_ENV"] = "SSH_AUTH_SOCK=/tmp/agent.sock DISPLAY=:0 XAUTHORITY=/tmp/xauth"
        (self.fake_home / ".profile").write_text("export SSH_AUTH_SOCK=/tmp/profile.sock\n")
        self.installed(self.fake_home, "bin", "printer").write_text(
            '#!/bin/sh\nprintf "%s|%s|%s" "${SSH_AUTH_SOCK-unset}" "${DISPLAY-unset}" "${XAUTHORITY-unset}"\n')
        argv = self.run_main("--agent-line", "lab", "bin/printer", "SSH_AUTH_SOCK")["argv"]
        r = subprocess.run(argv, input="", capture_output=True, text=True, timeout=30)
        self.assertEqual((r.returncode, r.stdout), (0, "unset|unset|unset"), r.stderr)
        # (the sign-in terminal's command there: the core's AGENT_PATH, then the agent's)
        r = subprocess.run(["ssh", "-T", "lab", remote.posix(remote.AGENT_PATH + "bin/printer")], input="",
                           capture_output=True, text=True, timeout=30)
        self.assertEqual((r.returncode, r.stdout), (0, "unset|unset|unset"), r.stderr)

# An agent that ignores SIGTERM and its input's end, its pid first: only SIGKILL ends it
STUBBORN = """import os, signal, sys, time
signal.signal(signal.SIGTERM, signal.SIG_IGN)
print(os.getpid(), flush=True)
for line in iter(sys.stdin.readline, ""):
    print(line.strip(), flush=True)
while True:
    time.sleep(60)
"""


def running(pid):
    """Whether pid runs (a zombie doesn't)."""
    try:
        with open(f"/proc/{pid}/stat") as f:
            return f.read().rpartition(")")[2].split()[0] != "Z"
    except OSError:
        return False


class AgentEndTests(AgentTests):
    """An agent there ends once its connection goes: ssh -T has no terminal, so sshd hangs up nothing and only
    closes the session's input; the stand-in's drop mode does that, and leaves what runs there running."""

    def started(self, command):
        ssh = subprocess.Popen(self.run_main("--agent-line", "lab", command)["argv"], stdin=subprocess.PIPE,
                               stdout=subprocess.PIPE, stderr=subprocess.DEVNULL)

        def done():
            if ssh.poll() is None:
                ssh.kill()
                ssh.wait()
            for f in (ssh.stdin, ssh.stdout):
                with contextlib.suppress(OSError):
                    f.close()
        self.addCleanup(done)
        return ssh

    def stubborn(self):
        path = self.fake_home / "bin/stubborn"
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(STUBBORN)
        ssh = self.started("python3 bin/stubborn")
        agent = int(ssh.stdout.readline())
        self.addCleanup(lambda: running(agent) and os.kill(agent, signal.SIGKILL))
        ssh.stdin.write(b"ping\n")
        ssh.stdin.flush()
        self.assertEqual(ssh.stdout.readline(), b"ping\n")
        return ssh, agent

    def gone(self, pid, within=20):
        end = time.monotonic() + within
        while running(pid):
            if time.monotonic() > end:
                self.fail(f"{pid} still runs after {within} s")
            time.sleep(0.1)

    def test_the_connection_goes(self):
        self.mode("drop")
        ssh, agent = self.stubborn()
        ssh.send_signal(signal.SIGUSR1)
        self.assertEqual(ssh.wait(10), 255)
        self.assertTrue(running(agent))  # (the stand-in ended nothing there)
        self.gone(agent)

    def test_the_core_ends_it(self):
        # (its input's end, then SIGTERM to ssh, as the core ends one)
        self.mode("drop")
        ssh, agent = self.stubborn()
        ssh.stdin.close()
        ssh.terminate()
        self.assertEqual(ssh.wait(10), 143)
        self.gone(agent)

    def test_one_that_ends_on_its_own(self):
        # (its input still open: the line ends with it, its status)
        self.installed(self.fake_home, "bin", "once").write_text('#!/bin/sh\nread -r l; echo "$l"; exit 4\n')
        ssh = self.started("bin/once")
        ssh.stdin.write(b"ping\n")
        ssh.stdin.flush()
        self.assertEqual(ssh.stdout.readline(), b"ping\n")
        self.assertEqual(ssh.wait(10), 4)


class AgentWhichTests(AgentTests):
    def test_its_look_ups_forward_nothing(self):
        # (the look-ups there too, its own and Copilot CLI's: no SSH agent, no X11, whatever ~/.ssh/config says)
        seen, real = [], remote.run_capped
        with mock.patch.object(remote, "run_capped", side_effect=lambda line, *a, **kw: seen.append(line) or real(line, *a, **kw)):
            self.run_main("--agent-which", "lab", "gemini")
            self.run_main("--copilot-vscode", "lab", CopilotTests.SESSION)
        self.assertEqual([line[0] for line in seen], ["ssh", "ssh"])
        for line in seen:
            self.assertIn("ForwardAgent=no", line)
            self.assertIn("ForwardX11=no", line)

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

    def test_fnm_s_shell_of_the_moment_is_its_default_version(self):
        # (~/.profile's `eval "$(fnm env)"` puts a folder of that one shell first on PATH, under $XDG_RUNTIME_DIR, gone
        # once the connection ends: what's there is in fnm's default version, which stays)
        default = self.fake_home / ".local/share/fnm/aliases/default/bin"
        gemini = self.installed(self.fake_home, ".local/share/fnm/aliases/default/bin")
        shell = self.fake_home / "run/fnm_multishells/4242_1700000000000/bin"
        shell.parent.parent.mkdir(parents=True)
        shell.parent.symlink_to(default.parent)
        self.installed(self.fake_home, ".local/share/fnm/aliases/default/bin", "qwen")
        (self.fake_home / ".profile").write_text(f'PATH="{shell}:$PATH"\n')
        self.assertEqual(self.run_main("--agent-which", "lab", "gemini", "qwen")["found"],
                         {"gemini": str(gemini), "qwen": str(default / "qwen")})
        # (one only that shell's version has, not the default's: it couldn't start later, so it isn't found)
        other = self.fake_home / "run/fnm_multishells/4243_1700000000001"
        self.installed(other, "bin", "goose")
        (self.fake_home / ".profile").write_text(f'PATH="{other}/bin:$PATH"\n')
        self.assertEqual(self.run_main("--agent-which", "lab", "goose")["found"], {"goose": None})


class CopilotTests(AgentTests):
    """Whether VS Code may have a Copilot CLI chat of a host open (the core asks you first when it may)."""

    SESSION = "3f2a9c1e-0000-4000-8000-00000000abcd"

    def started_in_vscode(self, home):
        state = home / ".copilot/session-state" / self.SESSION
        state.mkdir(parents=True)
        (state / "vscode.metadata.json").write_text("{}")

    def entry(self, home, pid, folder=".vscode-server/data"):
        entries = home / folder / "agent-host/local-endpoint/entries"
        entries.mkdir(parents=True, exist_ok=True)
        (entries / f"{pid}.json").write_text(json.dumps({"pid": pid, "connectionToken": "tok-SECRET", "socket": "/x"}))

    def ask(self, ident="lab", session=None):
        out = self.run_main("--copilot-vscode", ident, session or self.SESSION)
        self.assertNotIn("tok-SECRET", json.dumps(out))
        return out

    def test_a_chat_vscode_didnt_start(self):
        self.entry(self.fake_home, os.getpid())
        self.assertEqual(self.ask(), {"open": False})

    def test_a_chat_vscode_started(self):
        self.started_in_vscode(self.fake_home)
        self.assertEqual(self.ask(), {"open": None})  # (no agent host's entries there: it can't tell)
        dead = subprocess.Popen([sys.executable, "-c", ""])
        dead.wait()
        self.entry(self.fake_home, dead.pid)
        self.assertEqual(self.ask(), {"open": False})  # (VS Code's agent host there isn't running)
        self.entry(self.fake_home, os.getpid(), ".config/Code")
        self.assertEqual(self.ask(), {"open": True})

    def test_copilot_home(self):
        # (the store where $COPILOT_HOME there says; one that isn't an absolute path: ~/.copilot)
        self.entry(self.fake_home, os.getpid())
        store = self.fake_home / "elsewhere"
        self.started_in_vscode(store)
        os.environ["FAKE_REMOTE_ENV"] = f"COPILOT_HOME={store / '.copilot'}"
        self.assertEqual(self.ask(), {"open": True})
        os.environ["FAKE_REMOTE_ENV"] = ""
        self.assertEqual(self.ask(), {"open": False})
        os.environ["FAKE_REMOTE_ENV"] = "COPILOT_HOME=elsewhere/.copilot"
        self.assertEqual(self.ask(), {"open": False})
        self.started_in_vscode(self.fake_home)
        self.assertEqual(self.ask(), {"open": True})

    def test_in_a_container(self):
        self.engine("docker")
        self.put({"web": self.container("web")})
        self.started_in_vscode(self.homes / "web")
        self.entry(self.homes / "web", os.getpid())
        self.assertEqual(self.ask("docker:web"), {"open": True})

    def test_a_host_it_cant_reach(self):
        # (unreachable: nothing gets there; not a host that got the question and said nothing in time)
        self.mode("unreachable")
        out = self.run_main("--copilot-vscode", "lab", self.SESSION)
        self.assertEqual((out["ok"], out.get("unreachable")), (False, True))
        self.assertNotIn("open", out)
        self.engine("docker")
        self.put({"web": self.container("web", state="exited")})
        self.assertEqual(self.ask("docker:web").get("unreachable"), True)
        self.mode("slow")
        with mock.patch.object(remote, "COPILOT_TIMEOUT", 1):
            out = self.run_main("--copilot-vscode", "lab", self.SESSION)
        self.assertEqual((out["ok"], out["message"]), (False, "lab didn't answer within 1 s"))
        self.assertNotIn("unreachable", out)

    def test_odd_ids_refused(self):
        for odd in ("..", ".", "a/b", "a\\b", "a\0b", "a\nb", "x" * 256, ""):
            err = io.StringIO()
            with self.assertRaises(SystemExit) as stop, contextlib.redirect_stderr(err), \
                    contextlib.redirect_stdout(io.StringIO()):
                remote.main(["--copilot-vscode", "lab", odd])
            self.assertEqual(stop.exception.code, 2, repr(odd))
        self.assertEqual(self.calls(), [])


if __name__ == "__main__":
    unittest.main()
