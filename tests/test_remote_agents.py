"""Coding agents on SSH hosts and in containers: which ones are installed
there (--agent-which), and the command line here that runs one there
(--agent-line), through the stand-in ssh and engines of test_remote and
test_containers."""
import claude_guard  # noqa: F401  (first: no test runs the real claude)
import base64
import contextlib
import gzip
import hashlib
import io
import json
import os
import shlex
import shutil
import signal
import subprocess
import sys
import tarfile
import time
import unittest
from pathlib import Path
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parent))
from test_remote import remote, unwrapped  # noqa: E402
from test_containers import DEV_LABELS, FakeEngines  # noqa: E402


class AgentTests(FakeEngines):
    def setUp(self):
        # (a host's own: for nvm's (AGENT_PATH), for an agent's records there (AGENT_TOOLS), and the stand-in's drop)
        tools = {tool: shutil.which(tool) for tool in ("ls", "grep", "sort", "rm", "mkdir", "chmod", "mkfifo", "mktemp")}
        self.own_path = os.environ["PATH"]
        super().setUp()
        for tool, found in tools.items():
            (self.tools / tool).symlink_to(found)

    def run_main(self, *args):
        out = io.StringIO()
        with contextlib.redirect_stdout(out):
            remote.main(list(args))
        return json.loads(out.getvalue())

    def have(self, *tools):
        """Commands of this computer's the host has too (beyond setUp's)."""
        for tool in tools:
            if not (self.tools / tool).exists():
                (self.tools / tool).symlink_to(shutil.which(tool, path=self.own_path))

    def installed(self, home, folder, name="gemini"):
        """An agent's command in a folder of home: what it prints, the lines it reads."""
        path = home / folder / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text("#!/bin/sh\nexec cat\n")
        path.chmod(0o755)
        return path


class AgentLineTests(AgentTests):
    def test_a_hosts_line(self):
        out = self.run_main("--agent-line", "lab", "gemini --acp")
        argv, token = out["argv"], out["token"]
        self.assertEqual(argv[:3], ["ssh", "-o", "ServerAliveInterval=15"])  # (first: ssh keeps an option's first value)
        self.assertIn("BatchMode=yes", argv)  # (never asks: there's no terminal)
        self.assertIn("ForwardAgent=no", argv)  # (nor an SSH agent, nor X11, whatever ~/.ssh/config says)
        self.assertIn("ForwardX11=no", argv)
        self.assertEqual(argv[-3:], ["-T", "lab", remote.posix(remote.agent_script("gemini --acp", token=token, label="lab"))])
        self.assertRegex(token, r"\A[0-9a-f]{32}\Z")  # (its own: random, each line's)
        self.assertNotEqual(self.run_main("--agent-line", "lab", "gemini --acp")["token"], token)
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
        out = self.run_main("--agent-line", "docker:web", "gemini --acp")
        self.assertEqual(out["argv"], ["docker", "exec", "-i", "-u", "vscode", "web", "sh", "-c",
                                       remote.agent_script("gemini --acp", token=out["token"], label="web")])
        self.installed(self.homes / "web", "bin", "echoer")
        argv = self.run_main("--agent-line", "docker:web", "bin/echoer")["argv"]
        r = subprocess.run(argv, input="ping\n", capture_output=True, text=True, timeout=30)
        self.assertEqual((r.returncode, r.stdout), (0, "ping\n"), r.stderr)

    def test_a_hosts_containers_line(self):
        self.engine("podman", self.host_engines)
        self.put({"web": self.container("web")})
        out = self.run_main("--agent-line", "podman:web@lab", "gemini --acp")
        argv = out["argv"]
        self.assertEqual(argv[0], "ssh")
        self.assertEqual(argv[-3:-1], ["-T", "lab"])
        self.assertIn("ForwardAgent=no", argv)
        self.assertIn("ForwardX11=no", argv)
        script = remote.agent_script("gemini --acp", token=out["token"], label="web on lab")
        self.assertEqual(unwrapped(argv[-1]), "podman exec -i web sh -c " + shlex.quote(script))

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
        self.assertEqual(self.run_main("--agent-line", "docker:web", "gemini --acp")["error"], "There's no container web anymore.")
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
        out = self.run_main("--agent-line", "lab", "bin/printer")
        argv = out["argv"]
        self.assertEqual(argv[-1], remote.posix(remote.AGENT_PATH + remote.agent_exec("bin/printer", out["token"], label="lab")))
        r = subprocess.run(argv, input="", capture_output=True, text=True, timeout=30)
        self.assertEqual(r.stdout, "|unset|unset|unset")

    def test_odd_variable_names_refused(self):
        # (the line's own variables and the shell's too: an agent's td_a would leave its watcher without its pid)
        for odd in ("GEMINI-KEY", "$(id)", "A B", "1X", "", "td_a", "td_d", "PATH", "IFS", "HOME", "ENV", "PS4", "CDPATH"):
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

    def test_odd_tokens_refused(self):
        # (an agent's token to end there: its record's name, pasted into sh: 32 hex digits, at most AGENT_ENDED_MAX)
        many = [remote.agent_token() for _ in range(remote.AGENT_ENDED_MAX + 1)]
        for odd in (["$(id)"], ["A" * 32], ["../" + "a" * 29], many):
            with self.assertRaises(SystemExit) as stop, contextlib.redirect_stderr(io.StringIO()), \
                    contextlib.redirect_stdout(io.StringIO()):
                remote.main(["--agent-line", "lab", "gemini --acp", "GEMINI_API_KEY", "--end", *odd])
            self.assertEqual(stop.exception.code, 2, odd)
            with self.assertRaises(ValueError):
                remote.agent_line("lab", "gemini --acp", ["GEMINI_API_KEY"], odd)
        self.assertIn("argv", self.run_main("--agent-line", "lab", "gemini --acp", "--end", *many[:-1]))

    def test_a_key_and_a_config_file_from_the_input(self):
        # (a key of Talpy Den's for the agent, and a file it reads: their names on the line, never their text)
        out = self.run_main("--agent-line", "lab", "opencode acp", "--stdin-env", "TALPY_DEN_MODEL_KEY",
                            "--config-file", "~/.local/state/talpy-den/agents/opencode-1a.json")
        self.assertEqual(out["argv"][-1], remote.posix(remote.agent_script(
            "opencode acp", token=out["token"], label="lab", stdin_env="TALPY_DEN_MODEL_KEY",
            config="~/.local/state/talpy-den/agents/opencode-1a.json")))
        # (in either order, with the agent's own keys and the tokens to end)
        token = remote.agent_token()
        out = self.run_main("--agent-line", "lab", "opencode acp", "OPENAI_API_KEY", "--config-file",
                            "~/.local/state/talpy-den/agents/opencode-1a.json", "--end", token, "--stdin-env", "TALPY_DEN_MODEL_KEY")
        self.assertEqual(out["argv"][-1], remote.posix(remote.agent_script(
            "opencode acp", ["OPENAI_API_KEY"], out["token"], [token], "lab", "TALPY_DEN_MODEL_KEY",
            "~/.local/state/talpy-den/agents/opencode-1a.json")))

    def test_odd_key_names_and_config_paths_refused(self):
        # (a key's name, the file's: pasted into sh, so each a word of its own kind only)
        for flag, odd in (("--stdin-env", "talpy_key"), ("--stdin-env", "1KEY"), ("--stdin-env", "A B"),
                          ("--stdin-env", "K;id"), ("--stdin-env", "$(id)"), ("--stdin-env", ""),
                          ("--stdin-env", "SSH_AUTH_SOCK"), ("--config-file", "/etc/passwd"),
                          ("--config-file", "~/.local/state/talpy-den/agents/../x"), ("--config-file", "~/.local/state/talpy-den/agents/.."),
                          ("--config-file", "~/.local/state/talpy-den/agents/a/b"), ("--config-file", "~/.local/state/talpy-den/agents/a b"),
                          ("--config-file", "~/.local/state/talpy-den/agents/$(id)"), ("--config-file", "~/.config/opencode/x.json")):
            err = io.StringIO()
            with self.assertRaises(SystemExit) as stop, contextlib.redirect_stderr(err), \
                    contextlib.redirect_stdout(io.StringIO()):
                remote.main(["--agent-line", "lab", "opencode acp", flag, odd])
            self.assertEqual(stop.exception.code, 2, odd)
            self.assertIn(repr(odd), err.getvalue())
            with self.assertRaises(ValueError):
                remote.agent_line("lab", "opencode acp", **{"stdin_env" if flag == "--stdin-env" else "config": odd})
        for flag in ("--stdin-env", "--config-file"):  # (one without its value)
            with self.assertRaises(SystemExit) as stop, contextlib.redirect_stderr(io.StringIO()), \
                    contextlib.redirect_stdout(io.StringIO()):
                remote.main(["--agent-line", "lab", "opencode acp", flag])
            self.assertEqual(stop.exception.code, 2, flag)
        self.assertEqual(self.calls(), [])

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


def default_signals():
    """(a child's, before it runs) SIGINT and SIGQUIT as a login's are: not ignored, whatever this process had."""
    signal.signal(signal.SIGINT, signal.SIG_DFL)
    signal.signal(signal.SIGQUIT, signal.SIG_DFL)


def start_of(pid):
    """A process's start time (/proc/PID/stat's 22nd field), as the records there have it."""
    with open(f"/proc/{pid}/stat") as f:
        return f.read().rpartition(")")[2].split()[19]


class AgentEndTests(AgentTests):
    """An agent there ends once its connection goes: ssh -T has no terminal, so sshd hangs up nothing and only
    closes the session's input (the stand-in's drop mode, on SIGUSR1); and once a later line names its token (a
    connection that went without a word, on SIGUSR2: sshd there hasn't noticed, its input stays open)."""

    def setUp(self):
        super().setUp()
        self.agents = self.fake_home / ".local/state/talpy-den/agents"  # (its records: no $XDG_RUNTIME_DIR there)

    def tearDown(self):
        # (the lines ended first, then their watchers, a second on at most, with their records, before the home goes)
        self.doCleanups()
        end = time.monotonic() + 10
        while self.agents.is_dir() and any(self.agents.iterdir()) and time.monotonic() < end:
            time.sleep(0.05)
        super().tearDown()

    def started(self, command, *more):
        out = self.run_main("--agent-line", "lab", command, *more)
        ssh = subprocess.Popen(out["argv"], stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
                               preexec_fn=default_signals)

        def done():
            if ssh.poll() is None:
                ssh.kill()
                ssh.wait()
            for f in (ssh.stdin, ssh.stdout):
                with contextlib.suppress(OSError):
                    f.close()
        self.addCleanup(done)
        return ssh, out["token"]

    def stubborn(self, *more):
        path = self.fake_home / "bin/stubborn"
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(STUBBORN)
        ssh, token = self.started("python3 bin/stubborn", *more)
        agent = int(ssh.stdout.readline())
        self.addCleanup(lambda: running(agent) and os.kill(agent, signal.SIGKILL))
        ssh.stdin.write(b"ping\n")
        ssh.stdin.flush()
        self.assertEqual(ssh.stdout.readline(), b"ping\n")
        return ssh, agent, token

    def stubborn_ones(self):
        """The pids of the stubborn agents that run there (this test's: in its home)."""
        found = []
        for d in os.listdir("/proc"):
            if not d.isdigit() or not running(int(d)):
                continue
            with contextlib.suppress(OSError):
                if (Path(f"/proc/{d}/cmdline").read_bytes() == b"python3\0bin/stubborn\0"
                        and os.readlink(f"/proc/{d}/cwd") == str(self.fake_home)):
                    found.append(int(d))
        return found

    def gone(self, pid, within=20):
        end = time.monotonic() + within
        while running(pid):
            if time.monotonic() > end:
                self.fail(f"{pid} still runs after {within} s")
            time.sleep(0.1)

    def test_the_connection_goes(self):
        self.mode("drop")
        ssh, agent, _ = self.stubborn()
        ssh.send_signal(signal.SIGUSR1)
        self.assertEqual(ssh.wait(10), 255)
        self.assertTrue(running(agent))  # (the stand-in ended nothing there)
        self.gone(agent)

    def test_the_core_ends_it(self):
        # (its input's end, then SIGTERM to ssh, as the core ends one: ssh exits 255 then)
        self.mode("drop")
        ssh, agent, _ = self.stubborn()
        ssh.stdin.close()
        ssh.terminate()
        self.assertEqual(ssh.wait(10), 255)
        self.gone(agent)

    def test_one_that_ends_on_its_own(self):
        # (its input still open: the line ends with it, its status)
        self.installed(self.fake_home, "bin", "once").write_text('#!/bin/sh\nread -r l; echo "$l"; exit 4\n')
        ssh, _ = self.started("bin/once")
        ssh.stdin.write(b"ping\n")
        ssh.stdin.flush()
        self.assertEqual(ssh.stdout.readline(), b"ping\n")
        self.assertEqual(ssh.wait(10), 4)

    def test_a_connection_that_goes_without_a_word(self):
        # (sshd there hasn't noticed: its input stays open, so the agent, with its keys, runs on; the next line
        # names its token, and ends it there before its own agent starts: one runs then)
        self.mode("drop")
        os.environ["FAKE_SSH_PIDFILE"] = str(Path(self.tmp.name) / "ssh.pid")
        holder = Path(os.environ["FAKE_SSH_PIDFILE"] + ".holder")
        self.addCleanup(lambda: holder.exists() and running(int(holder.read_text())) and os.kill(int(holder.read_text()), signal.SIGKILL))
        ssh, agent, token = self.stubborn()
        record = self.agents / token
        ssh.send_signal(signal.SIGUSR2)
        self.assertEqual(ssh.wait(10), 255)
        time.sleep(3)
        self.assertTrue(running(agent))  # (nothing there noticed)
        self.assertEqual(self.stubborn_ones(), [agent])
        # its record: the watcher's pid and start time, the agent's, in a folder only you may read
        watcher, watcher_start, there, there_start = record.read_text().split()
        self.assertEqual((int(there), there_start), (agent, start_of(agent)))
        self.assertEqual(start_of(int(watcher)), watcher_start)
        self.assertEqual((stat_mode(self.agents), stat_mode(record)), (0o700, 0o600))
        ssh2, agent2, token2 = self.stubborn("--end", token)
        self.assertFalse(running(agent))  # (ended before the new one started: it ignores SIGTERM, so SIGKILL)
        self.assertFalse(running(int(watcher)))
        self.assertEqual(self.stubborn_ones(), [agent2])
        self.assertFalse(record.exists())
        self.assertTrue((self.agents / token2).exists())
        self.gone(int(holder.read_text()), within=5)  # (nothing of that session is left there)

    def test_only_that_very_process_is_ended(self):
        # (a record whose pid runs with another start time is another process now: left alone, and no wait; one whose
        # watcher is gone but whose agent runs, that very one by its start time, is ended by the next line itself)
        self.installed(self.fake_home, "bin", "echoer")
        other = subprocess.Popen(["sleep", "60"])
        self.addCleanup(lambda: other.poll() is None and (other.kill(), other.wait()))
        self.agents.mkdir(parents=True)
        used_again, left = remote.agent_token(), remote.agent_token()
        (self.agents / used_again).write_text(f"{other.pid} 1 {other.pid} 1\n")
        t = time.monotonic()
        ssh, _ = self.started("bin/echoer", "--end", used_again)
        ssh.stdin.write(b"ping\n")
        ssh.stdin.flush()
        self.assertEqual(ssh.stdout.readline(), b"ping\n")
        self.assertLess(time.monotonic() - t, 5)
        self.assertIsNone(other.poll())
        self.assertFalse((self.agents / used_again).exists())
        ssh.stdin.close()
        self.assertEqual(ssh.wait(10), 0)
        (self.agents / left).write_text(f"{2 ** 22 + 1} 1 {other.pid} {start_of(other.pid)}\n")
        ssh, _ = self.started("bin/echoer", "--end", left)
        ssh.stdin.write(b"ping\n")
        ssh.stdin.flush()
        self.assertEqual(ssh.stdout.readline(), b"ping\n")
        self.assertEqual(other.wait(10), -signal.SIGTERM)

    def test_its_signals_are_as_they_came(self):
        # (exec'd by its sh, not a job of it: SIGINT and SIGQUIT not ignored, for it and for what it runs)
        self.installed(self.fake_home, "bin", "pid").write_text('#!/bin/sh\necho $$\nexec cat\n')
        ssh, _ = self.started("bin/pid")
        agent = int(ssh.stdout.readline())
        end = time.monotonic() + 10  # (the sh itself may ignore SIGQUIT, as bash does, till its exec)
        while Path(f"/proc/{agent}/comm").read_text() != "cat\n" and time.monotonic() < end:
            time.sleep(0.01)
        with open(f"/proc/{agent}/status") as f:
            ignored = int(next(line for line in f if line.startswith("SigIgn:")).split()[1], 16)
        self.assertEqual(ignored & (1 << (signal.SIGINT - 1) | 1 << (signal.SIGQUIT - 1)), 0)
        ssh.stdin.write(b"ping\n")
        ssh.stdin.flush()
        self.assertEqual(ssh.stdout.readline(), b"ping\n")
        self.assertEqual(Path(f"/proc/{agent}/cmdline").read_bytes(), b"cat\0")  # (exec'd: its sh's pid, the line's)

    def test_without_sleep_there(self):
        # (the watcher's wait: never without one; the start fails, saying why, at once)
        (self.tools / "sleep").unlink()
        ssh, _ = self.started("bin/anything")
        out, _ = ssh.communicate(timeout=10)
        self.assertEqual(ssh.returncode, 1)
        self.assertEqual(out.decode(), remote.AGENT_MARK + " The command sleep wasn't found on lab. Talpy Den needs it "
                                                           "there to run an agent.\n")

    def test_its_record_under_the_runtime_folder(self):
        # (where there's $XDG_RUNTIME_DIR: gone with the login; removed once the agent ended)
        runtime = Path(self.tmp.name) / "host-runtime"
        runtime.mkdir(mode=0o700)
        os.environ["FAKE_REMOTE_ENV"] = f"XDG_RUNTIME_DIR={runtime}"
        (self.fake_home / ".profile").write_text("export GEMINI_API_KEY=sk-not-in-a-record\n")
        self.installed(self.fake_home, "bin", "echoer")
        ssh, token = self.started("bin/echoer", "GEMINI_API_KEY")
        ssh.stdin.write(b"ping\n")
        ssh.stdin.flush()
        self.assertEqual(ssh.stdout.readline(), b"ping\n")
        record = runtime / "talpy-den/agents" / token
        end = time.monotonic() + 10
        while not (record.exists() and len(record.read_text().split()) == 4):
            self.assertLess(time.monotonic(), end)
            time.sleep(0.05)
        self.assertNotIn("sk-", record.read_text())
        self.assertEqual((stat_mode(record.parent), stat_mode(record)), (0o700, 0o600))
        self.assertFalse(self.agents.exists())
        ssh.stdin.close()
        self.assertEqual(ssh.wait(10), 0)
        end = time.monotonic() + 10
        while record.exists():
            self.assertLess(time.monotonic(), end)
            time.sleep(0.05)


    def test_the_watcher_and_the_cat_hold_no_key(self):
        # (only the agent has its keys: the cat's sh unsets them, and the watcher is a new sh exec'd after that)
        (self.fake_home / ".profile").write_text("export GEMINI_API_KEY=sk-only-the-agents\n")
        self.installed(self.fake_home, "bin", "pid").write_text('#!/bin/sh\necho $$\nexec cat\n')
        ssh, token = self.started("bin/pid", "GEMINI_API_KEY")
        agent = int(ssh.stdout.readline())
        ssh.stdin.write(b"ping\n")
        ssh.stdin.flush()
        self.assertEqual(ssh.stdout.readline(), b"ping\n")  # (its exec of cat done)
        record = self.agents / token
        end = time.monotonic() + 10
        while not (record.exists() and len(record.read_text().split()) == 4):  # (written by the watcher's own sh)
            self.assertLess(time.monotonic(), end)
            time.sleep(0.05)
        watcher = int(record.read_text().split()[0])
        self.assertIn(b"GEMINI_API_KEY=sk-only-the-agents", environ_of(agent))
        self.assertNotIn(b"GEMINI_API_KEY", environ_of(watcher))
        others = [p for p in tree_of(ssh.pid) if p != agent]
        self.assertIn(watcher, others)
        self.assertEqual([p for p in others if b"sk-only-the-agents" in environ_of(p)], [])

    KEY = "sk-fake 'model' key $(touch pwned) `x` \\"
    CONFIG = '{\n  "model": "talpy-1a/qwen"\n}\n'
    CONFIG_FILE = "~/.local/state/talpy-den/agents/opencode-1a.json"

    def with_key(self, command="bin/pid", key=KEY, config=CONFIG):
        """An agent's line given a key and a config file, as the core starts one: the key's line, then the
        config's (base64), on its input first."""
        self.have("base64")
        ssh, token = self.started(command, "--stdin-env", "TALPY_DEN_MODEL_KEY", "--config-file", self.CONFIG_FILE)
        ssh.stdin.write(key.encode() + b"\n" + base64.b64encode(config.encode()) + b"\n")
        ssh.stdin.flush()
        return ssh, token

    def test_the_key_is_the_agents_alone(self):
        # (read before the cat and the watcher start, never exported till the agent's exec: no other process there
        # has it, in its environment or its argv, nor any file, nor the log of what ssh ran)
        self.installed(self.fake_home, "bin", "pid").write_text('#!/bin/sh\necho $$\nexec cat\n')
        ssh, token = self.with_key()
        agent = int(ssh.stdout.readline())
        ssh.stdin.write(b"ping\n")  # (what comes after: the agent's, untouched)
        ssh.stdin.flush()
        self.assertEqual(ssh.stdout.readline(), b"ping\n")
        record = self.agents / token
        end = time.monotonic() + 10
        while not (record.exists() and len(record.read_text().split()) == 4):
            self.assertLess(time.monotonic(), end)
            time.sleep(0.05)
        watcher = int(record.read_text().split()[0])
        self.assertIn(b"TALPY_DEN_MODEL_KEY=" + self.KEY.encode() + b"\0", environ_of(agent))
        others = [p for p in tree_of(ssh.pid) if p != agent]
        self.assertIn(watcher, others)
        self.assertEqual([p for p in others if b"sk-fake" in environ_of(p)], [])
        for p in tree_of(ssh.pid):
            with open(f"/proc/{p}/cmdline", "rb") as f:
                self.assertNotIn(b"sk-fake", f.read(), p)
        self.assertNotIn("sk-fake", self.log.read_text())
        self.assertFalse((self.fake_home / "pwned").exists())
        # the config: its own file, 0600, in a folder that's yours alone
        config = self.fake_home / ".local/state/talpy-den/agents/opencode-1a.json"
        self.assertEqual(config.read_text(), self.CONFIG)
        self.assertEqual((stat_mode(config), stat_mode(config.parent)), (0o600, 0o700))
        self.assertEqual([f for f in config.parent.rglob("*") if f.is_file() and b"sk-fake" in f.read_bytes()], [])
        # once the agent ends (its input did), its config goes with it: the watcher's last step
        ssh.stdin.close()
        self.assertEqual(ssh.wait(20), 0)
        end = time.monotonic() + 15
        while config.exists():
            self.assertLess(time.monotonic(), end)
            time.sleep(0.05)

    def test_a_config_is_never_removed_through_a_link(self):
        # (its folder made a link while the agent ran: the file it points to stays)
        self.installed(self.fake_home, "bin", "pid").write_text('#!/bin/sh\necho $$\nexec cat\n')
        runtime = Path(self.tmp.name) / "config-runtime"  # (the records elsewhere: the folder below is the config's alone)
        runtime.mkdir(mode=0o700)
        os.environ["FAKE_REMOTE_ENV"] = f"XDG_RUNTIME_DIR={runtime}"
        self.addCleanup(os.environ.pop, "FAKE_REMOTE_ENV", None)
        ssh, token = self.with_key()
        ssh.stdout.readline()
        record = runtime / "talpy-den/agents" / token
        end = time.monotonic() + 10
        while not (record.exists() and len(record.read_text().split()) == 4):
            self.assertLess(time.monotonic(), end)
            time.sleep(0.05)
        folder = self.fake_home / ".local/state/talpy-den/agents"
        moved = self.fake_home / ".local/moved"
        folder.rename(moved)
        folder.symlink_to(moved)
        ssh.stdin.close()
        self.assertEqual(ssh.wait(20), 0)
        end = time.monotonic() + 15
        while record.exists():  # (the watcher's done)
            self.assertLess(time.monotonic(), end)
            time.sleep(0.05)
        self.assertEqual((moved / "opencode-1a.json").read_text(), self.CONFIG)

    def test_a_config_file_is_never_written_through_a_link(self):
        # (a link at its name goes, a new file in its place; the file it pointed to stays as it was)
        folder = self.fake_home / ".local/state/talpy-den/agents"
        folder.mkdir(parents=True, mode=0o700)
        target = self.fake_home / "target"
        target.write_text("theirs\n")
        (folder / "opencode-1a.json").symlink_to(target)
        self.installed(self.fake_home, "bin", "printer").write_text('#!/bin/sh\ncat "$HOME/.local/state/talpy-den/agents/opencode-1a.json"\n')
        ssh, _ = self.with_key("bin/printer")
        out, _ = ssh.communicate(timeout=20)
        self.assertEqual((ssh.returncode, out.decode()), (0, self.CONFIG))
        self.assertEqual(target.read_text(), "theirs\n")
        self.assertFalse((folder / "opencode-1a.json").is_symlink())

    def test_a_config_folder_that_isnt_only_yours_isnt_used(self):
        # (its folder's a link, or another user's to change: the start fails, saying why; the agent never runs)
        elsewhere = self.fake_home / "elsewhere"
        elsewhere.mkdir()
        (self.fake_home / ".local/state").mkdir(parents=True)
        (self.fake_home / ".local/state/talpy-den").symlink_to(elsewhere)
        self.installed(self.fake_home, "bin", "printer").write_text('#!/bin/sh\necho ran\n')
        ssh, _ = self.with_key("bin/printer")
        out, _ = ssh.communicate(timeout=20)
        self.assertEqual(ssh.returncode, 1)
        self.assertEqual(out.decode(), remote.AGENT_NOTE + " no-records\n"  # (its records' folder is under it too)
                         + remote.AGENT_MARK + " Talpy Den can't write the agent's settings on lab: "
                                               "~/.local/state/talpy-den/agents there isn't a folder only you can change.\n")
        self.assertEqual(list(elsewhere.iterdir()), [])

    def test_nothing_of_an_agents_is_in_a_cache_others_may_have(self):
        # (its config and its record: where a container given ~/.cache can't write them)
        self.installed(self.fake_home, "bin", "pid").write_text('#!/bin/sh\necho $$\nexec cat\n')
        ssh, token = self.with_key()
        ssh.stdout.readline()
        self.assertFalse((self.fake_home / ".cache").exists())
        self.assertEqual(stat_mode(self.agents), 0o700)

    def test_what_an_older_version_left_in_the_cache_goes(self):
        # (after a crash there: its config files and records, a day old or more; nothing else, nothing through a link)
        self.have("find")
        self.installed(self.fake_home, "bin", "pid").write_text('#!/bin/sh\necho $$\nexec cat\n')
        old = self.fake_home / ".cache/talpy-den"
        token = remote.agent_token()
        left = [old / "opencode-1a-2b.json", old / "agents" / token, old / "agents" / (token + ".end")]
        stay = [old / "opencode-new.json", old / "links.json", old / "agents/notes"]
        (old / "agents").mkdir(parents=True)
        for f in left + stay:
            f.write_text("x")
        for f in left + stay[1:]:
            os.utime(f, (time.time() - 3 * 86400,) * 2)
        ssh, _ = self.started("bin/pid")
        ssh.stdout.readline()
        self.assertEqual([f.name for f in left if f.exists()], [])
        self.assertEqual([f.name for f in stay if not f.exists()], [])
        theirs = self.fake_home / "theirs"
        old.rename(theirs)
        left[0].parent.symlink_to(theirs)
        for f in left:
            f.write_text("x")
            os.utime(f, (time.time() - 3 * 86400,) * 2)
        ssh, _ = self.started("bin/pid")
        ssh.stdout.readline()
        self.assertEqual([f.name for f in left if not f.exists()], [])

    def test_an_input_that_ends_before_its_settings(self):
        self.installed(self.fake_home, "bin", "printer").write_text('#!/bin/sh\necho ran\n')
        self.have("base64")
        ssh, _ = self.started("bin/printer", "--stdin-env", "TALPY_DEN_MODEL_KEY", "--config-file", self.CONFIG_FILE)
        out, _ = ssh.communicate(b"sk-fake\n", timeout=20)  # (the key, then nothing)
        self.assertEqual((ssh.returncode, out.decode()), (1, remote.AGENT_MARK + " Talpy Den couldn't pass the agent "
                                                                                 "its settings on lab.\n"))
        self.assertFalse((self.fake_home / ".local/state/talpy-den/agents/opencode-1a.json").exists())

    def test_without_base64_there(self):
        ssh, _ = self.started("bin/anything", "--config-file", self.CONFIG_FILE)
        out, _ = ssh.communicate(timeout=10)
        self.assertEqual(ssh.returncode, 1)
        self.assertEqual(out.decode(), remote.AGENT_MARK + " The command base64 wasn't found on lab. Talpy Den needs it "
                                                           "there to run an agent.\n")

    def test_a_records_folder_another_user_could_change_isnt_used(self):
        # (a $XDG_RUNTIME_DIR whose talpy-den/agents is a link, as another user could make it, here to a folder of
        # yours: neither used nor changed. With ~/.local a link too, no folder is only yours: the line says so
        # first, keeps no record, and its agent still ends on its input's end. Then ~/.local's, made.)
        runtime, other = Path(self.tmp.name) / "shared-runtime", Path(self.tmp.name) / "other-folder"
        (runtime / "talpy-den").mkdir(parents=True)
        other.mkdir()
        other.chmod(0o755)
        (runtime / "talpy-den/agents").symlink_to(other)
        elsewhere = Path(self.tmp.name) / "elsewhere"
        elsewhere.mkdir()
        (self.fake_home / ".local").symlink_to(elsewhere)
        os.environ["FAKE_REMOTE_ENV"] = f"XDG_RUNTIME_DIR={runtime}"
        self.installed(self.fake_home, "bin", "pid").write_text('#!/bin/sh\necho $$\nexec cat\n')
        ssh, token = self.started("bin/pid")
        self.assertEqual(ssh.stdout.readline(), remote.AGENT_NOTE.encode() + b" no-records\n")
        agent = int(ssh.stdout.readline())
        ssh.stdin.close()
        self.assertEqual(ssh.wait(10), 0)
        self.gone(agent)
        self.assertEqual((stat_mode(other), list(other.iterdir()), list(elsewhere.iterdir())), (0o755, [], []))
        (self.fake_home / ".local").unlink()
        ssh, token = self.started("bin/pid")
        self.assertTrue(ssh.stdout.readline().strip().isdigit())  # (no note: ~/.local's folder)
        self.assertEqual((stat_mode(self.agents), stat_mode(other), list(other.iterdir())), (0o700, 0o755, []))
        ssh.stdin.close()
        self.assertEqual(ssh.wait(10), 0)
        # a TOKEN.end that's a link there: never written through
        victim, before = Path(self.tmp.name) / "victim.txt", remote.agent_token()
        victim.write_text("important\n")
        (self.agents / before).write_text(f"{2 ** 22 + 1} 1 {2 ** 22 + 2} 1\n")
        (self.agents / (before + ".end")).symlink_to(victim)
        ssh, _ = self.started("bin/pid", "--end", before)
        self.assertTrue(ssh.stdout.readline().strip().isdigit())
        self.assertEqual(victim.read_text(), "important\n")
        self.assertFalse((self.agents / (before + ".end")).is_symlink())

    @unittest.skipUnless(os.geteuid() == 0, "needs a folder of another user's (run as root: the container's checks)")
    def test_a_runtime_folder_of_another_users_isnt_used(self):
        runtime = Path(self.tmp.name) / "their-runtime"
        runtime.mkdir(mode=0o777)
        os.chown(runtime, 65534, 65534)
        os.environ["FAKE_REMOTE_ENV"] = f"XDG_RUNTIME_DIR={runtime}"
        self.installed(self.fake_home, "bin", "pid").write_text('#!/bin/sh\necho $$\nexec cat\n')
        ssh, token = self.started("bin/pid")
        self.assertTrue(ssh.stdout.readline().strip().isdigit())
        self.assertEqual(list(runtime.iterdir()), [])
        end = time.monotonic() + 10
        while not (self.agents / token).exists():  # (~/.local's)
            self.assertLess(time.monotonic(), end)
            time.sleep(0.05)
        ssh.stdin.close()
        self.assertEqual(ssh.wait(10), 0)

    def test_a_sleep_that_fails_while_one_of_before_ends(self):
        # (the start fails, saying why; the record stays for the next line, and the new agent never starts)
        self.installed(self.fake_home, "bin", "echoer")
        other = subprocess.Popen([sys.executable, "-c", "import signal, time; signal.signal(signal.SIGTERM, signal.SIG_IGN); "
                                  "print(1, flush=True); time.sleep(60)"], stdout=subprocess.PIPE)
        self.addCleanup(lambda: other.poll() is None and (other.kill(), other.wait(), other.stdout.close()))
        other.stdout.readline()
        self.agents.mkdir(parents=True)
        before = remote.agent_token()
        record = self.agents / before
        record.write_text(f"{2 ** 22 + 1} 1 {other.pid} {start_of(other.pid)}\n")
        self.addCleanup(lambda: [p.unlink() for p in self.agents.glob(before + "*")])
        failing = Path(self.tmp.name) / "failing"
        failing.mkdir()
        (failing / "sleep").write_text("#!/bin/sh\nexit 1\n")
        (failing / "sleep").chmod(0o755)
        os.environ["FAKE_PATH"] = f"{failing}:{os.environ['FAKE_PATH']}"
        ssh, _ = self.started("bin/echoer", "--end", before)
        out, _ = ssh.communicate(b"ping\n", timeout=10)
        self.assertEqual(ssh.returncode, 1)
        self.assertEqual(out.decode(), remote.AGENT_MARK + " The command sleep failed on lab while an agent Talpy Den "
                                                           "started there before was ending. Try again in a moment.\n")
        self.assertTrue(record.exists())
        self.assertIsNone(other.poll())

    def test_a_search_there_asks_their_watchers_to_end_them(self):
        # (New Chat…'s look-up there carries the tokens: their .end made, no wait, no signal of its own; each watcher
        # ends its agent; one with no record there said gone; the next look-up says it of that agent's; the next
        # start naming them again finds nothing left and starts at once)
        self.mode("drop")
        os.environ["FAKE_SSH_PIDFILE"] = str(Path(self.tmp.name) / "ssh.pid")
        holder = Path(os.environ["FAKE_SSH_PIDFILE"] + ".holder")
        self.addCleanup(lambda: holder.exists() and running(int(holder.read_text())) and os.kill(int(holder.read_text()), signal.SIGKILL))
        ssh, agent, token = self.stubborn()
        ssh.send_signal(signal.SIGUSR2)
        self.assertEqual(ssh.wait(10), 255)
        record = self.agents / token
        watcher = int(record.read_text().split()[0])
        self.mode("")
        self.installed(self.fake_home, ".local/bin", "gemini")
        t = time.monotonic()
        never = remote.agent_token()  # (a line that never reached there: no record)
        found = {"gemini": str(self.fake_home / ".local/bin/gemini")}
        self.assertEqual(self.run_main("--agent-which", "lab", "gemini", "--end", token, never), {"found": found, "gone": [never]})
        self.assertLess(time.monotonic() - t, 2)  # (no wait)
        self.assertTrue((self.agents / (token + ".end")).is_file())
        self.gone(agent, within=10)  # (it ignores SIGTERM: its watcher's SIGKILL)
        self.gone(watcher, within=5)
        self.assertFalse(record.exists())
        self.assertEqual(self.run_main("--agent-which", "lab", "gemini", "--end", token), {"found": found, "gone": [token]})
        self.assertEqual(self.run_main("--agent-which", "lab", "gemini"), {"found": found})
        self.installed(self.fake_home, "bin", "echoer")
        t = time.monotonic()
        ssh2, _ = self.started("bin/echoer", "--end", token)
        ssh2.stdin.write(b"ping\n")
        ssh2.stdin.flush()
        self.assertEqual(ssh2.stdout.readline(), b"ping\n")
        self.assertLess(time.monotonic() - t, 3)
        ssh2.stdin.close()
        self.assertEqual(ssh2.wait(10), 0)
        for odd in (["$(id)"], ["A" * 32], [remote.agent_token() for _ in range(remote.AGENT_ENDED_MAX + 1)]):
            with self.assertRaises(SystemExit) as stop, contextlib.redirect_stderr(io.StringIO()), \
                    contextlib.redirect_stdout(io.StringIO()):
                remote.main(["--agent-which", "lab", "gemini", "--end", *odd])
            self.assertEqual(stop.exception.code, 2)

    def test_a_search_there_says_gone_only_what_a_folder_only_yours_shows_gone(self):
        # (no folder there that's yours alone: nothing said gone, the core keeps them all; one: only a token with
        # nothing at all at its record's name)
        elsewhere = Path(self.tmp.name) / "elsewhere"
        elsewhere.mkdir()
        (self.fake_home / ".local").symlink_to(elsewhere)
        tokens = [remote.agent_token() for _ in range(4)]
        self.assertEqual(self.run_main("--agent-which", "lab", "gemini", "--end", *tokens)["gone"], [])
        self.assertEqual(list(elsewhere.iterdir()), [])
        (self.fake_home / ".local").unlink()
        self.assertEqual(self.run_main("--agent-which", "lab", "gemini", "--end", *tokens)["gone"], tokens)
        (self.agents / tokens[1]).symlink_to(elsewhere / "nothing")
        (self.agents / tokens[2]).mkdir()
        (self.agents / tokens[3]).write_text(f"{2 ** 22 + 1} 1 {2 ** 22 + 2} 1\n")
        self.assertEqual(self.run_main("--agent-which", "lab", "gemini", "--end", *tokens)["gone"], tokens[:1])
        (self.agents / tokens[2]).rmdir()
        for name in [tokens[1], tokens[3], tokens[3] + ".end"]:
            (self.agents / name).unlink()
        self.assertEqual(list(self.agents.iterdir()), [])

    def test_several_of_before_end_together(self):
        # (one connection that went without a word takes each of its agents' lines: all of them end in one wait,
        # within the time a start allows for that, not one after another)
        self.mode("drop")
        before = []
        for n in range(3):
            os.environ["FAKE_SSH_PIDFILE"] = str(Path(self.tmp.name) / f"ssh-{n}.pid")
            holder = Path(os.environ["FAKE_SSH_PIDFILE"] + ".holder")
            self.addCleanup(lambda h=holder: h.exists() and running(int(h.read_text())) and os.kill(int(h.read_text()), signal.SIGKILL))
            ssh, agent, token = self.stubborn()
            ssh.send_signal(signal.SIGUSR2)
            self.assertEqual(ssh.wait(10), 255)
            before.append((agent, token))
        self.assertEqual(sorted(self.stubborn_ones()), sorted(a for a, _ in before))
        t = time.monotonic()
        _, agent, _ = self.stubborn("--end", *(token for _, token in before))
        took = time.monotonic() - t
        self.assertEqual(self.stubborn_ones(), [agent])
        # (each ignores SIGTERM: its watcher's SIGKILL AGENT_KILL_AFTER s after it, a second's look before and
        # after, so about 4 to 6 s for all; one after another, 12 s and more)
        self.assertLess(took, 9)


def environ_of(pid):
    with open(f"/proc/{pid}/environ", "rb") as f:
        return f.read()


def tree_of(pid):
    """pid and the processes under it that run."""
    parents = {}
    for d in os.listdir("/proc"):
        with contextlib.suppress(OSError, ValueError, IndexError):
            with open(f"/proc/{d}/stat") as f:
                parents.setdefault(int(f.read().rpartition(")")[2].split()[1]), []).append(int(d))
    out, todo = [], [pid]
    while todo:
        p = todo.pop()
        if running(p):
            out.append(p)
        todo += parents.get(p, [])
    return out


def stat_mode(path):
    return os.stat(path).st_mode & 0o777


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

    def test_vs_codes_copilot_is_looked_past(self):
        # (its stand-in, linked on PATH or its extension's, only offers to install the Copilot CLI)
        self.have("readlink")
        shim = self.installed(self.fake_home, "code/bin/copilot-shim", "copilot")
        self.installed(self.fake_home, "Code/User/globalStorage/github.copilot-chat/copilotCli", "copilot")
        (self.fake_home / "links").mkdir()
        (self.fake_home / "links/copilot").symlink_to(shim)
        (self.fake_home / ".profile").write_text(
            'PATH="$HOME/links:$HOME/Code/User/globalStorage/github.copilot-chat/copilotCli:$PATH"\n')
        gemini = self.installed(self.fake_home, "links")
        self.assertEqual(self.run_main("--agent-which", "lab", "copilot", "gemini")["found"], {"copilot": None, "gemini": str(gemini)})
        real = self.installed(self.fake_home, ".local/bin", "copilot")
        self.assertEqual(self.run_main("--agent-which", "lab", "copilot", "gemini")["found"], {"copilot": str(real), "gemini": str(gemini)})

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


class AgentCopyTests(AgentTests):
    """Talpy Den's own copy of OpenCode there: found (--agent-which --copy), the host's machine and C library
    (--agent-platform), and its archive unpacked there (--agent-install)."""
    COPY = ".local/share/talpy-den/agents/opencode/2.5.1/opencode"

    def archive(self, members=(("opencode", b"#!/bin/sh\necho opencode\n"),)):
        out = io.BytesIO()
        with tarfile.open(fileobj=out, mode="w:gz") as tar:
            for name, data in members:
                info = tarfile.TarInfo(name)
                info.size, info.mode = len(data), 0o755
                tar.addfile(info, io.BytesIO(data))
        return out.getvalue()

    def copies(self):
        return self.run_main("--agent-which", "lab", "opencode", "--copy", "opencode")

    def test_its_copies_found(self):
        self.assertEqual(self.copies(), {"found": {"opencode": None}, "copies": []})
        copy = self.installed(self.fake_home, str(Path(self.COPY).parent), "opencode")
        self.assertEqual(self.copies(), {"found": {"opencode": None}, "copies": [str(copy)]})
        # (never the user's own OpenCode: that one's found as before)
        own = self.installed(self.fake_home, ".opencode/bin", "opencode")
        self.assertEqual(self.copies(), {"found": {"opencode": str(own)}, "copies": [str(copy)]})
        # (each version's, which one is used the core's to say; none of an install under way, nor through a link)
        versions = copy.parent.parent
        newer = self.installed(versions, "2.10.0", "opencode")
        self.installed(versions, ".install-123/c", "opencode")
        (versions / "2.9.0").symlink_to(own.parent)
        self.assertEqual(sorted(self.copies()["copies"]), sorted([str(copy), str(newer)]))
        shutil.rmtree(newer.parent)
        # (nor a link itself, nor a file that can't run)
        copy.unlink()
        copy.symlink_to(own)
        self.assertEqual(self.copies()["copies"], [])
        copy.unlink()
        copy.write_text("#!/bin/sh\n")
        self.assertEqual(self.copies()["copies"], [])
        # (without --copy: no word of them)
        self.assertNotIn("copies", self.run_main("--agent-which", "lab", "opencode"))

    def test_odd_copies_refused(self):
        for odd in (["gemini"], ["../x"], ["$(id)"], [""], []):
            with self.assertRaises(SystemExit) as stop, contextlib.redirect_stderr(io.StringIO()), \
                    contextlib.redirect_stdout(io.StringIO()):
                remote.main(["--agent-which", "lab", "opencode", "--copy", *odd])
            self.assertEqual(stop.exception.code, 2, odd)
        for odd in ("../x", "2.5.1/x", "-1", "", "$(id)"):
            for version, checksum in ((odd, "a" * 64), ("2.5.1", odd)):
                with self.assertRaises(SystemExit) as stop, contextlib.redirect_stderr(io.StringIO()), \
                        contextlib.redirect_stdout(io.StringIO()):
                    remote.main(["--agent-install", "lab", version, checksum])
                self.assertEqual(stop.exception.code, 2, odd)
                with self.assertRaises(ValueError):
                    remote.install_script("opencode", version, checksum)
        self.assertEqual(self.calls(), [])

    def fake_tool(self, name, text):
        with contextlib.suppress(FileNotFoundError):
            (self.tools / name).unlink()
        (self.tools / name).write_text("#!/bin/sh\n" + text)
        (self.tools / name).chmod(0o755)

    def test_its_platform(self):
        uname = lambda machine, system="Linux": self.fake_tool("uname", f'case $1 in -s) echo {system};; *) echo {machine};; esac\n')
        uname("aarch64")
        self.fake_tool("ldd", 'echo "musl libc (aarch64)" >&2; echo "Version 1.2.5" >&2; exit 1\n')
        self.assertEqual(self.run_main("--agent-platform", "lab"), {"machine": "aarch64", "musl": True})
        uname("x86_64")
        self.fake_tool("ldd", 'echo "ldd (GNU libc) 2.39"\n')
        self.assertEqual(self.run_main("--agent-platform", "lab"), {"machine": "x86_64", "musl": False})
        (self.tools / "ldd").unlink()  # (no ldd, and no /lib/ld-musl-* here: glibc)
        self.assertEqual(self.run_main("--agent-platform", "lab"), {"machine": "x86_64", "musl": False})
        uname("arm64", "Darwin")  # (a Mac: no Linux build for it)
        self.assertEqual(self.run_main("--agent-platform", "lab")["machine"], "other")
        self.mode("unreachable")
        out = self.run_main("--agent-platform", "lab")
        self.assertFalse(out["ok"])
        self.assertIn("Can't reach lab", out["message"])

    def install(self, data, ident="lab", checksum=None):
        self.have("tar", "gzip", "mv", "sha256sum")
        out = self.run_main("--agent-install", ident, "2.5.1", checksum or hashlib.sha256(data).hexdigest())
        return subprocess.run(out["argv"], input=data, capture_output=True, timeout=30)

    def test_its_archive_unpacked_there(self):
        r = self.install(self.archive())
        copy = self.fake_home / self.COPY
        self.assertEqual((r.returncode, r.stdout.decode()), (0, f"{remote.AGENT_MARK} copy {copy}\n"), r.stderr)
        self.assertEqual(subprocess.run([str(copy)], capture_output=True, text=True).stdout, "opencode\n")
        self.assertEqual((stat_mode(copy), stat_mode(copy.parent), stat_mode(copy.parent.parent)), (0o700, 0o700, 0o700))
        # (again: the version's folder replaced whole; nothing left beside it)
        (copy.parent / "old").write_text("x")
        r = self.install(self.archive((("opencode", b"#!/bin/sh\necho new\n"),)))
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertEqual(sorted(p.name for p in copy.parent.parent.iterdir()), ["2.5.1"])
        self.assertEqual(sorted(p.name for p in copy.parent.iterdir()), ["opencode"])
        self.assertEqual(subprocess.run([str(copy)], capture_output=True, text=True).stdout, "new\n")
        # (the copies of older versions go once it's in place; a newer one, and what isn't a copy, stay)
        for name in ("2.4.12", "2.5.0", "1.9.9", "2.5.10", "2.10.0", "notes"):
            self.installed(copy.parent.parent, name, "opencode")
        self.assertEqual(self.install(b"not an archive").returncode, 1)
        self.assertEqual(len(list(copy.parent.parent.iterdir())), 7)
        r = self.install(self.archive())
        self.assertEqual((r.returncode, r.stdout.decode()), (0, f"{remote.AGENT_MARK} copy {copy}\n"), r.stderr)
        self.assertEqual(sorted(p.name for p in copy.parent.parent.iterdir()), ["2.10.0", "2.5.1", "2.5.10", "notes"])

    def owned_archive(self):
        """An archive as one built elsewhere: its folder and its program another user's, open to everyone."""
        out = io.BytesIO()
        with tarfile.open(fileobj=out, mode="w:gz") as tar:
            for name, kind, data in (("./", tarfile.DIRTYPE, b""), ("./opencode", tarfile.REGTYPE, b"#!/bin/sh\necho opencode\n")):
                info = tarfile.TarInfo(name)
                info.type, info.size, info.mode, info.uid, info.gid = kind, len(data), 0o777, 1001, 1001
                tar.addfile(info, io.BytesIO(data))
        return out.getvalue()

    def test_its_archive_unpacked_without_its_owners_or_modes(self):
        # (tar told not to keep owners, and to leave modes to the umask where it takes that: as root it'd keep both)
        real = shutil.which("tar", path=self.own_path)
        said = self.fake_home / "tar.log"
        for helps, flags in ((True, ["-o", "--no-same-permissions"]), (False, ["-o"])):
            self.fake_tool("tar", ('[ "$1" = --help ] && exit 0\n' if not helps else "")
                           + f'echo "$*" >> {shlex.quote(str(said))}\nexec {shlex.quote(real)} "$@"\n')
            with contextlib.suppress(FileNotFoundError):
                said.unlink()
            r = self.install(self.owned_archive())
            self.assertEqual(r.returncode, 0, r.stderr)
            words = [line.split() for line in said.read_text().splitlines() if not line.startswith("--help")]
            self.assertEqual(len(words), 1, words)
            self.assertEqual([w for w in words[0] if w in ("-o", "--no-same-permissions")], flags)
            copy = self.fake_home / self.COPY
            self.assertEqual((stat_mode(copy), stat_mode(copy.parent)), (0o700, 0o700))

    @unittest.skipUnless(os.geteuid() == 0, "needs an archive's owners kept as root would (the container's checks)")
    def test_as_root_its_copy_is_roots_alone(self):
        r = self.install(self.owned_archive())
        self.assertEqual(r.returncode, 0, r.stderr)
        copy = self.fake_home / self.COPY
        self.assertEqual([(p.stat().st_uid, stat_mode(p)) for p in (copy, copy.parent)], [(0, 0o700), (0, 0o700)])
        # (a copy another user owns there, however it came: not Talpy Den's)
        os.chown(copy, 1001, 1001)
        self.assertEqual(self.copies()["copies"], [])

    def test_an_archive_without_it(self):
        # (no opencode in it, or one that isn't an archive: nothing kept, the copy of before as it was)
        broken = remote.AGENT_MARK + " Talpy Den couldn't unpack opencode on lab.\n"
        for data in (self.archive((("README", b"x"),)), b"not an archive", gzip.compress(b"x" * 100)):
            r = self.install(data)
            self.assertEqual((r.returncode, r.stdout.decode()), (1, broken), data[:20])
            folder = self.fake_home / ".local/share/talpy-den/agents/opencode"
            self.assertEqual(list(folder.iterdir()), [])
        self.install(self.archive())
        r = self.install(self.archive((("README", b"x"),)))
        self.assertEqual(r.returncode, 1)
        self.assertTrue((self.fake_home / self.COPY).is_file())

    def test_an_archive_that_isnt_the_one_checked(self):
        # (another's, or one cut short on its way: never unpacked, the copy of before as it was)
        copy = self.fake_home / self.COPY
        good, other = self.archive(), self.archive((("opencode", b"#!/bin/sh\necho another\n"),))
        self.install(good)
        for data in (other, good[:-20], b""):
            r = self.install(data, checksum=hashlib.sha256(good).hexdigest())
            self.assertEqual((r.returncode, r.stdout.decode()), (1, remote.AGENT_MARK + " Talpy Den couldn't install opencode "
                             "on lab: what came there didn't match its checksum.\n"))
            self.assertEqual(subprocess.run([str(copy)], capture_output=True, text=True).stdout, "opencode\n")
            self.assertEqual([p.name for p in copy.parent.parent.iterdir()], ["2.5.1"])

    def test_a_folder_that_isnt_only_yours(self):
        elsewhere = self.fake_home / "elsewhere"
        elsewhere.mkdir()
        (self.fake_home / ".local/share").mkdir(parents=True)
        (self.fake_home / ".local/share/talpy-den").symlink_to(elsewhere)
        r = self.install(self.archive())
        self.assertEqual((r.returncode, r.stdout.decode()), (1, remote.AGENT_MARK + " Talpy Den can't install opencode "
                         "on lab: ~/.local/share/talpy-den/agents/opencode there isn't a folder only you can change.\n"))
        self.assertEqual(list(elsewhere.iterdir()), [])

    def test_without_tar_or_gzip_there(self):
        # (tar -z runs gzip: without it, the same clear line, not tar's own)
        for missing, there in (("tar", ("gzip", "mv", "sha256sum")), ("gzip", ("tar", "mv", "sha256sum")), ("sha256sum", ("tar", "gzip", "mv"))):
            self.have(*there)
            with contextlib.suppress(FileNotFoundError):
                (self.tools / missing).unlink()
            out = self.run_main("--agent-install", "lab", "2.5.1", hashlib.sha256(self.archive()).hexdigest())
            r = subprocess.run(out["argv"], input=self.archive(), capture_output=True, timeout=30)
            self.assertEqual((r.returncode, r.stdout.decode()), (1, remote.AGENT_MARK + f" The command {missing} wasn't found on "
                             "lab. Talpy Den needs it there to install opencode.\n"), missing)

    def test_in_a_container(self):
        self.engine("docker")
        self.put({"web": self.container("web")})
        r = self.install(self.archive(), "docker:web")
        copy = self.homes / "web" / self.COPY
        self.assertEqual((r.returncode, r.stdout.decode()), (0, f"{remote.AGENT_MARK} copy {copy}\n"), r.stderr)
        self.assertTrue(copy.is_file())
        self.assertEqual(self.run_main("--agent-which", "docker:web", "opencode", "--copy", "opencode"),
                         {"found": {"opencode": None}, "copies": [str(copy)]})
        self.put({})
        self.assertFalse(self.run_main("--agent-install", "docker:web", "2.5.1", "a" * 64)["ok"])


class AgentVersionTests(AgentTests):
    """Your own OpenCode's version there, asked as a model server's chat starts with it (--agent-version): its file's
    stamp, the first line its --version prints (asked in the home folder, a project's config off), not asked again
    while the file is as the stamp says; Talpy Den's copy there said too."""
    OWN = ".opencode/bin"
    COPY = AgentCopyTests.COPY

    def setUp(self):
        super().setUp()
        self.have("stat", "head", "cut", "timeout")
        self.asked = self.fake_home / "asked.log"

    def own(self, prints="2.5.1", then=""):
        path = self.fake_home / self.OWN / "opencode"
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text("#!/bin/sh\n"
                        f'echo "$PWD|${{OPENCODE_CONFIG_PROJECT_DISABLE-}}|${{OPENCODE_DISABLE_PROJECT_CONFIG-}}|$*" >> {shlex.quote(str(self.asked))}\n'
                        # (as OpenCode's own: coloured where FORCE_COLOR says so, unless NO_COLOR)
                        'if [ -n "${FORCE_COLOR-}" ] && [ -z "${NO_COLOR-}" ]; then printf \'\\033[1m\'; fi\n'
                        f"printf '%s' {shlex.quote(prints)}\n{then}")
        path.chmod(0o755)
        return path

    def stamp(self, path):
        s = path.stat()
        return f"{int(s.st_mtime)}:{s.st_size}:{s.st_ino}"

    def ask(self, path, *more, ident="lab"):
        return self.run_main("--agent-version", ident, str(path), *more, "--copy", "opencode")

    def test_its_version_said(self):
        # (OpenCode 2.5.1's own words, colour off whatever the login's FORCE_COLOR says)
        os.environ["FAKE_REMOTE_ENV"] = "FORCE_COLOR=1"
        own = self.own("opencode v2.5.1\n")
        self.assertEqual(self.ask(own), {"stamp": self.stamp(own), "said": "opencode v2.5.1", "copies": []})
        # (in the home folder, never a project's, with a project's OpenCode config off; asked nothing else)
        self.assertEqual(self.asked.read_text(), f"{self.fake_home}|1|1|--version\n")
        self.assertEqual([host for host, _command in self.calls()], ["lab"])  # (one sh there)
        # (Talpy Den's copy there said beside it)
        copy = self.installed(self.fake_home, str(Path(self.COPY).parent), "opencode")
        self.assertEqual(self.ask(own)["copies"], [str(copy)])

    def test_not_asked_again_while_the_file_is_the_same(self):
        own = self.own()
        stamp = self.ask(own)["stamp"]
        self.assertEqual(self.ask(own, "--stamp", stamp), {"stamp": stamp, "same": True, "copies": []})
        self.assertEqual(len(self.asked.read_text().splitlines()), 1)
        # (a file changed since, an update: asked again)
        own = self.own("2.6.10")
        out = self.ask(own, "--stamp", stamp)
        self.assertEqual((out["said"], out["stamp"] != stamp, "same" in out), ("2.6.10", True, False))
        self.assertEqual(len(self.asked.read_text().splitlines()), 2)

    def test_a_link_follows_its_program(self):
        # (npm's, bun's and Homebrew's opencode is a link: the stamp is the program's behind it, so a program put in its
        # place, the link as it was, is asked again)
        program = self.fake_home / "lib/opencode-ai/bin/opencode"
        program.parent.mkdir(parents=True)
        program.write_text("#!/bin/sh\necho opencode v2.6.3\n")
        program.chmod(0o755)
        link = self.fake_home / self.OWN / "opencode"
        link.parent.mkdir(parents=True)
        link.symlink_to(program)
        first = self.ask(link)
        self.assertEqual((first["said"], first["stamp"]), ("opencode v2.6.3", self.stamp(program)))
        swapped = program.with_name("opencode.new")
        swapped.write_text("#!/bin/sh\necho 1.1.1\n")
        swapped.chmod(0o755)
        swapped.replace(program)
        again = self.ask(link, "--stamp", first["stamp"])
        self.assertEqual((again.get("said"), "same" in again, again["stamp"] == self.stamp(program)), ("1.1.1", False, True))

    def test_odd_answers(self):
        # (nothing, a failure, more lines than one, a line too long, a carriage return or a mark of its own: the first
        # line as printed, cut at AGENT_SAID_MAX, never a line of the answer's own)
        mark = remote.AGENT_MARK
        for prints, then, said in (("", "", ""), ("", "exit 3\n", ""), ("2.5.1\n3.0.0\n", "", "2.5.1"),
                                   ("9" * 300, "", "9" * remote.AGENT_SAID_MAX), (f"2.5.1\r{mark} same", "", f"2.5.1\r{mark} same"),
                                   (f"{mark} stamp 1", "", f"{mark} stamp 1"), ("Error: unknown option\n", "exit 1\n", "Error: unknown option")):
            own = self.own(prints, then)
            out = self.ask(own, "--stamp", "1:2:3")
            self.assertEqual(out, {"stamp": self.stamp(own), "said": said, "copies": []}, prints)

    def test_one_that_doesnt_answer(self):
        own = self.own("", "exec sleep 30\n")
        start = time.monotonic()
        with mock.patch.object(remote, "AGENT_VERSION_TIMEOUT", 1):
            out = self.ask(own)
        self.assertEqual(out["said"], "")
        self.assertLess(time.monotonic() - start, 10)

    def test_a_file_that_isnt_there_or_cant_run(self):
        own = self.fake_home / self.OWN / "opencode"
        self.assertEqual(self.ask(own), {"stamp": "", "copies": []})
        own = self.own()
        own.chmod(0o644)
        self.assertEqual(self.ask(own), {"stamp": "", "copies": []})
        self.assertFalse(self.asked.exists())

    def test_odd_arguments_refused(self):
        for odd in (["lab", "opencode"], ["lab", "/x\n/y"], ["lab", "/x", "--stamp", "$(id)"], ["lab", "/x", "--stamp"],
                    ["lab", "/x", "--copy", "gemini", "1.0.0"], ["lab", "/x", "--copy", "opencode", "../x"], ["lab", "/x", "y"]):
            with self.assertRaises(SystemExit) as stop, contextlib.redirect_stderr(io.StringIO()), \
                    contextlib.redirect_stdout(io.StringIO()):
                remote.main(["--agent-version", *odd])
            self.assertEqual(stop.exception.code, 2, odd)
        for path, stamp in (("opencode", None), ("/x\n/y", None), ("/x", "$(id)"), ("/x", "")):
            with self.assertRaises(ValueError):
                remote.version_script(path, stamp)
        self.assertEqual(self.calls(), [])

    def test_a_host_it_cant_reach(self):
        self.mode("unreachable")
        out = self.ask("/x/opencode")
        self.assertFalse(out["ok"])
        self.assertIn("Can't reach lab", out["message"])

    def test_in_a_container(self):
        self.engine("docker")
        self.put({"web": self.container("web")})
        own = self.homes / "web" / self.OWN / "opencode"
        own.parent.mkdir(parents=True)
        own.write_text("#!/bin/sh\necho 2.5.1\n")
        own.chmod(0o755)
        self.assertEqual(self.ask(own, ident="docker:web"), {"stamp": self.stamp(own), "said": "2.5.1", "copies": []})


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
