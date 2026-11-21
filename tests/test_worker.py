"""The status check's long-running worker (package/contents/code/worker.py):
one Python that answers talpy_den.py's checks over JSON lines on its stdin
and stdout, as the core's WorkerPool (core/src/agents/claudeCode/worker.ts)
runs it. Each test has its own made-up home (tools/bench/fake_chats.py) and
XDG folders, and claude_guard's failing claude first on PATH. Python 3.7, as
the SSH hosts' scripts (tests.yml's old-python job)."""
import claude_guard  # noqa: F401  (first: no test runs the real claude)
import importlib.util
import json
import os
import queue
import shutil
import subprocess
import sys
import tempfile
import threading
import time
import unittest
from pathlib import Path

sys.dont_write_bytecode = True  # keep __pycache__ out of the plasmoid package
ROOT = Path(__file__).resolve().parent.parent
CODE = ROOT / "package" / "contents" / "code"
spec = importlib.util.spec_from_file_location("talpy_den", str(CODE / "talpy_den.py"))
td = importlib.util.module_from_spec(spec)
spec.loader.exec_module(td)

# The VS Code extension's status check (Backend.status: --remote --local, then the settings' options)
CHECK = ["--remote", "--local", "--done-hours", "24"]


def environment(home):
    """The test's environment with home as HOME, and its XDG folders in it (no CLAUDE_CONFIG_DIR)."""
    env = {k: v for k, v in os.environ.items() if k != "CLAUDE_CONFIG_DIR"}
    env.update(HOME=str(home), XDG_CACHE_HOME=str(home / ".cache"), XDG_DATA_HOME=str(home / ".local" / "share"),
               XDG_STATE_HOME=str(home / ".local" / "state"), XDG_CONFIG_HOME=str(home / ".config"))
    return env


def status(stdout):
    """The JSON a check printed after its marker line."""
    mark = stdout.rindex("\n" + td.REMOTE_MARK)
    return json.loads(stdout[mark + 1 + len(td.REMOTE_MARK):])


def profile_keys(result):
    return [k for g in result["groups"] for k in g["profileKeys"]]


class Worker:
    """python3 -I worker.py as the core runs it: requests written to its stdin, answers read from its stdout
    (by a thread, so a read can time out); its stderr into a file."""

    def __init__(self, env, log, code=CODE):
        self.proc = subprocess.Popen([sys.executable, "-I", str(Path(code) / "worker.py")], stdin=subprocess.PIPE,
                                     stdout=subprocess.PIPE, stderr=log, env=env)
        self.lines = queue.Queue()
        threading.Thread(target=self._read, daemon=True).start()
        self.ready = self.read()

    def _read(self):
        for line in self.proc.stdout:
            self.lines.put(line)
        self.lines.put(None)

    def read(self, timeout=60):
        line = self.lines.get(timeout=timeout)
        if line is None:
            raise AssertionError("the worker ended")
        return json.loads(line.decode("utf-8"))

    def send(self, request):
        self.proc.stdin.write((json.dumps(request) + "\n").encode("utf-8"))
        self.proc.stdin.flush()

    def ask(self, request):
        self.send(request)
        return self.read()

    def close(self):
        if self.proc.poll() is None:
            try:
                self.proc.stdin.close()
            except OSError:
                pass
            try:
                self.proc.wait(5)
            except subprocess.TimeoutExpired:
                self.proc.kill()
                self.proc.wait(5)
        self.proc.stdout.close()


class WorkerTests(unittest.TestCase):
    def setUp(self):
        self.root = Path(tempfile.mkdtemp(prefix="talpy-den-worker-"))
        self.addCleanup(shutil.rmtree, str(self.root), True)
        self.home = self.root / "home"
        subprocess.run([sys.executable, "-I", str(ROOT / "tools" / "bench" / "fake_chats.py"), str(self.home)],
                       check=True, stdout=subprocess.DEVNULL)
        self.env = environment(self.home)
        self.log = open(str(self.root / "worker-stderr.log"), "wb")
        self.addCleanup(self.log.close)

    def worker(self, code=CODE):
        w = Worker(self.env, self.log, code)
        self.addCleanup(w.close)
        return w

    def code(self, stub=None):
        """A code folder of the test's own: a copy of the backend's, or worker.py and poll.py beside stub as
        talpy_den.py."""
        folder = self.root / "code"
        folder.mkdir()
        for script in CODE.glob("*.py"):
            if stub is None or script.name in ("worker.py", "poll.py"):
                shutil.copy(str(script), str(folder / script.name))
        if stub is not None:
            (folder / "talpy_den.py").write_text(stub)
        return folder

    def python(self, script, *args, **kw):
        """script run by python3 -I -B (no __pycache__ in the code folder) with the code folder and args as its
        arguments, in the test's environment."""
        return subprocess.run([sys.executable, "-I", "-B", "-c", script, str(CODE), *args], env=self.env,
                              stdout=subprocess.PIPE, stderr=subprocess.PIPE, timeout=60, **kw)

    def test_a_check_answers_as_talpy_den_does(self):
        direct = subprocess.run([sys.executable, "-I", str(CODE / "talpy_den.py"), *CHECK], env=self.env,
                                stdout=subprocess.PIPE, stderr=subprocess.PIPE, timeout=60, check=True)
        w = self.worker()
        self.assertEqual(w.ready, {"ready": True, "pid": w.proc.pid, "compiled": w.ready.get("compiled")})
        answer = w.ask({"id": 1, "argv": CHECK, "env": self.env})
        self.assertEqual((answer["id"], answer["code"]), (1, 0), answer["stderr"])
        self.assertTrue(answer["stdout"].startswith("\n" + td.REMOTE_MARK + " "))
        through, spawned = status(answer["stdout"]), status(direct.stdout.decode("utf-8"))
        self.assertTrue(through["ok"])
        self.assertTrue(through["groups"])
        self.assertEqual(through["groups"], spawned["groups"])

    def test_two_checks_one_process(self):
        w = self.worker()
        first = w.ask({"id": 1, "argv": CHECK, "env": self.env})
        work = self.home / ".claude-work"
        work.mkdir()
        (work / ".profile-name").write_text("Work\n")
        second = w.ask({"id": 2, "argv": CHECK, "env": self.env})
        self.assertEqual([first["id"], second["id"]], [1, 2])
        # one process answered both: the one that said it was ready, still running
        self.assertEqual(w.ready["pid"], w.proc.pid)
        self.assertIsNone(w.proc.poll())
        self.assertEqual(profile_keys(status(first["stdout"])), [".claude"])
        self.assertEqual(profile_keys(status(second["stdout"])), [".claude", ".claude-work"])

    def test_env_applies_per_request(self):
        other = self.root / "other"
        (other / ".claude").mkdir(parents=True)
        (other / ".claude" / ".profile-name").write_text("Other\n")
        # (no XDG_CACHE_HOME: its cache is <its HOME>/.cache, not the first request's)
        other_env = dict(environment(other))
        del other_env["XDG_CACHE_HOME"]
        w = self.worker()
        mine = status(w.ask({"id": 1, "argv": CHECK, "env": self.env})["stdout"])
        theirs = status(w.ask({"id": 2, "argv": CHECK, "env": other_env})["stdout"])
        self.assertEqual(mine["homeId"], td.home_id(self.home))
        self.assertEqual(theirs["homeId"], td.home_id(other))
        self.assertEqual([g["name"] for g in mine["groups"]], ["Bench"])
        self.assertEqual([g["name"] for g in theirs["groups"]], ["Other"])
        self.assertTrue((other / ".cache" / "talpy-den").is_dir())
        # The same os.environ, replaced for the request (a program it starts sees it) and given back after
        r = self.python("\n".join([
            "import os, subprocess, sys",
            "sys.path.insert(0, sys.argv[1])",
            "import worker",
            "os.environ['KEPT'] = 'kept'",
            "def main(argv):",
            "    print(os.environ.get('ONLY'), os.environ.get('KEPT'), argv)",
            "    print(subprocess.check_output(['sh', '-c', 'echo \"$ONLY\"']).decode().strip())",
            "a = worker.answer({'id': 7, 'argv': ['--x'], 'env': {'HOME': sys.argv[2], 'ONLY': 'only'}}, main)",
            "sys.stdout.write(repr(a) + '\\n')",
            "print(os.environ.get('ONLY'), os.environ.get('KEPT'))",
        ]), str(other))
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertEqual(r.stdout.decode().splitlines(), [
            repr({"id": 7, "code": 0, "stdout": "only None ['--x']\nonly\n", "stderr": ""}),
            "None kept",
        ])

    def test_bad_options_exit_code(self):
        w = self.worker()
        w.send({"id": 1, "argv": ["--nope"], "env": self.env})
        w.send({"id": 2, "argv": CHECK, "env": self.env})
        bad, good = w.read(), w.read()
        # as Python's own exit has it: sys.exit(USAGE) prints the text and exits 1
        self.assertEqual(bad, {"id": 1, "code": 1, "stdout": "", "stderr": td.USAGE + "\n"})
        self.assertEqual((good["id"], good["code"]), (2, 0))
        self.assertTrue(status(good["stdout"])["ok"])
        # the other ways out: an int is the code, None 0, an exception 1 with its last line
        r = self.python("\n".join([
            "import sys",
            "sys.path.insert(0, sys.argv[1])",
            "import worker",
            "def ends(how):",
            "    def main(argv):",
            "        print('before')",
            "        how()",
            "    return main",
            "def boom():",
            "    raise ValueError('it broke')",
            "for i, how in enumerate([lambda: sys.exit(3), lambda: sys.exit(), lambda: sys.exit(0), boom]):",
            "    a = worker.answer({'id': i, 'argv': [], 'env': {'HOME': sys.argv[2]}}, ends(how))",
            "    sys.stdout.write(repr((a['code'], a['stdout'], a['stderr'])) + '\\n')",
        ]), str(self.home))
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertEqual(r.stdout.decode().splitlines(), [
            repr((3, "before\n", "")),
            repr((0, "before\n", "")),
            repr((0, "before\n", "")),
            repr((1, "before\n", "ValueError: it broke\n")),
        ])

    def test_a_child_cannot_write_into_answers(self):
        # A program a check starts (sh) neither reads the next request (cat) nor writes into the answers
        r = self.python("\n".join([
            "import json, subprocess, sys",
            "sys.path.insert(0, sys.argv[1])",
            "import worker",
            "reader, writer = worker.isolate()",
            "subprocess.run(['sh', '-c', 'cat; echo junk'])",
            "request = json.loads(reader.readline().decode())",
            "worker.send(writer, {'id': request['id'], 'code': 0, 'stdout': 'answer', 'stderr': ''})",
        ]), input=(json.dumps({"id": 5, "argv": [], "env": {}}) + "\n").encode())
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertEqual(r.stdout, (json.dumps({"id": 5, "code": 0, "stdout": "answer", "stderr": ""}) + "\n").encode())

    def test_end_of_input_ends_it(self):
        w = self.worker()
        w.proc.stdin.close()
        self.assertEqual(w.proc.wait(timeout=1), 0)
        with open(str(self.root / "worker-stderr.log"), "rb") as f:
            self.assertEqual(f.read(), b"")

    def test_no_pycache_in_its_code_folder(self):
        # (an installed widget's or extension's code folder: the compiled code goes to the data folder)
        code = self.code()
        w = self.worker(code)
        self.assertTrue(status(w.ask({"id": 1, "argv": CHECK, "env": self.env})["stdout"])["ok"])
        w.close()
        self.assertEqual(sorted(p.name for p in code.iterdir() if not p.name.endswith(".py")), [])

    def test_the_ready_line_says_whether_it_compiled_talpy_den(self):
        # (3.8 and newer keep talpy_den's compiled code in the data folder: the first worker there compiles it, and
        # the core replaces that one once, as compiling leaves it much bigger; 3.7 compiles every time, never said)
        first = self.worker()
        self.assertEqual(first.ready["compiled"], sys.version_info >= (3, 8))
        first.close()
        self.assertFalse(self.worker().ready["compiled"], "compiled already")
        # (code changed since: compiled again)
        code = self.code()
        with open(str(code / "talpy_den.py"), "a") as f:
            f.write("\n# changed\n")
        self.assertEqual(self.worker(code).ready["compiled"], sys.version_info >= (3, 8))

    def test_children_are_reaped_while_a_checks_thread_lingers(self):
        # A check whose thread goes on after its answer (an engine that hangs, joined with a timeout) doesn't hold
        # back the reaping of the children that ended: a zombie stays one request at most
        code = self.code(stub="\n".join([
            "import os, threading, time",
            "def main(argv=None):",
            "    if argv == ['linger']:",
            "        threading.Thread(target=time.sleep, args=(30,), daemon=True).start()",
            "        return",
            "    if argv != ['fork']:",
            "        return",
            "    pid = os.fork()",
            "    if not pid:",
            "        os._exit(0)",
            "    for _ in range(500):  # (till it has ended)",
            "        with open('/proc/%d/stat' % pid) as f:",
            "            if f.read().rsplit(')', 1)[1].split()[0] == 'Z':",
            "                break",
            "        time.sleep(0.01)",
            "    print(pid)",
        ]) + "\n")
        w = self.worker(code)
        self.assertEqual(w.ask({"id": 1, "argv": ["linger"], "env": self.env})["code"], 0)
        forked = int(w.ask({"id": 2, "argv": ["fork"], "env": self.env})["stdout"])
        for i in range(3, 6):
            self.assertEqual(w.ask({"id": i, "argv": [], "env": self.env})["code"], 0)
        self.assertFalse(os.path.exists("/proc/%d" % forked), "reaped, though the thread still runs")

    def test_forked_children_are_reaped(self):
        # A check's fork that has ended (in_background's) is waited for: no zombie stays behind the worker
        code = self.code(stub="\n".join([
            "import os, time",
            "def main(argv=None):",
            "    if argv != ['fork']:",
            "        return",
            "    pid = os.fork()",
            "    if not pid:",
            "        os._exit(0)",
            "    for _ in range(500):  # (till it has ended)",
            "        with open('/proc/%d/stat' % pid) as f:",
            "            if f.read().rsplit(')', 1)[1].split()[0] == 'Z':",
            "                break",
            "        time.sleep(0.01)",
            "    print(pid)",
        ]) + "\n")
        w = self.worker(code)
        forked = int(w.ask({"id": 1, "argv": ["fork"], "env": self.env})["stdout"])
        self.assertEqual(w.ask({"id": 2, "argv": [], "env": self.env})["code"], 0)  # (the first one's reaping done)

        def zombies():
            found = []
            for name in os.listdir("/proc"):
                try:
                    with open("/proc/%s/stat" % name) as f:
                        fields = f.read().rsplit(")", 1)[1].split()
                except (OSError, IndexError):
                    continue
                if fields[1] == str(w.proc.pid) and fields[0] == "Z":
                    found.append(int(name))
            return found

        self.assertEqual(zombies(), [])
        self.assertFalse(os.path.exists("/proc/%d" % forked))


if __name__ == "__main__":
    unittest.main()
