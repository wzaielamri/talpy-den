"""SSH hosts: the host list, and status/open/run through a stand-in ssh that
runs the command locally in a fake remote home."""
import claude_guard  # noqa: F401  (first: no test runs the real claude)
import contextlib
import importlib.util
import io
import json
import os
import re
import shlex
import signal
import subprocess
import sys
import tempfile
import textwrap
import time
import unittest
import zlib
from pathlib import Path
from unittest import mock

sys.dont_write_bytecode = True
CODE = Path(__file__).resolve().parent.parent / "package/contents/code"
sys.path.insert(0, str(CODE))
spec = importlib.util.spec_from_file_location("remote", CODE / "remote.py")
remote = importlib.util.module_from_spec(spec)
spec.loader.exec_module(remote)
td = remote.td

FAKE_SSH = r'''#!/bin/bash
# Stand-in for ssh: skip options, take the host, run the command here with bash
# in the fake remote home (FAKE_REMOTE_ENV: more of its environment there,
# NAME=VALUE words). FAKE_SSH_MODE picks a failure to imitate.
log="$FAKE_SSH_LOG"
while [ $# -gt 0 ]; do
  case "$1" in
    -o) shift 2 ;;
    -T|-t) shift ;;
    -O) shift 2 ;;  # (a control command, e.g. -O check: the "connection" is always there)
    *) break ;;
  esac
done
host="$1"; shift
cmd="$*"
printf '%s\t%s\n' "$host" "$cmd" >> "$log"
[ -n "$FAKE_SSH_PIDFILE" ] && echo $$ > "$FAKE_SSH_PIDFILE"
case "$FAKE_SSH_MODE" in
  denied) echo "$host: Permission denied (publickey)." >&2; exit 255 ;;
  hostkey) echo "Host key verification failed." >&2; exit 255 ;;
  unreachable) echo "ssh: connect to host x port 22: Connection timed out" >&2; exit 255 ;;
  slow) sleep 5 ;;
  noisy) echo "Welcome to the cluster! Quota: 80%" ;;
  flood) head -c 3000000 /dev/zero | tr '\0' x ;;
  latin1) printf 'Gr\374\337 Gott\n' ;;
  fish|tcsh)  # a login shell that reads quotes its own way (LOGIN_SHELL)
    cd "$FAKE_HOME" && exec env -i HOME="$FAKE_HOME" PATH="$FAKE_PATH" XDG_CACHE_HOME="$FAKE_HOME/.cache" \
      python3 -I "$(dirname "$0")/login_shell.py" "$FAKE_SSH_MODE" "$cmd" ;;
  lost)  # the connection goes once the command is done, with its answer: the first time only
    if [ ! -e "$log.lost" ]; then
      touch "$log.lost"
      cd "$FAKE_HOME" && env -i HOME="$FAKE_HOME" PATH="$FAKE_PATH" XDG_CACHE_HOME="$FAKE_HOME/.cache" bash -c "$cmd" > /dev/null
      echo "client_loop: send disconnect: Broken pipe" >&2; exit 255
    fi ;;
  gone) cat > /dev/null; exit 255 ;;  # (…and doesn't come back; a shared connection's end has no words)
  warning)  # the host's shell warns on stderr after the command's output
    cd "$FAKE_HOME" && env -i HOME="$FAKE_HOME" PATH="$FAKE_PATH" XDG_CACHE_HOME="$FAKE_HOME/.cache" bash -c "$cmd"
    rc=$?; echo "bash: warning: setlocale: LC_ALL: cannot change locale (de_DE.UTF-8)" >&2; exit $rc ;;
  drop)  # the connection goes. On SIGUSR1 as when sshd there notices: ssh exits 255, and sshd closes the session's
         # input (the core here its output's pipes) but ends nothing (there's no terminal to hang up): what runs there
         # runs on, unless that end ends it. On SIGUSR2 without a word (ssh gives up after ServerAlive*, exit 255; sshd
         # there hasn't noticed): the session's input stays open and its output is taken as before, so what runs there
         # runs on as if nothing happened (a holder keeps both, till what runs there closes its output). On SIGTERM
         # (the core ending ssh) as on SIGUSR1, ssh's exit 255 too. What runs there reads and writes through relays
    cd "$FAKE_HOME" || exit 1
    fifo=$(mktemp -d) && mkfifo "$fifo/in" "$fifo/out" || exit 1
    env -i HOME="$FAKE_HOME" PATH="$FAKE_PATH" XDG_CACHE_HOME="$FAKE_HOME/.cache" $FAKE_REMOTE_ENV bash -c "$cmd" \
      <"$fifo/in" >"$fifo/out" &
    child=$!
    exec 5>"$fifo/in" 6<"$fifo/out" 3<&0
    rm -r "$fifo"
    cat <&3 >&5 3<&- 5>&- 6<&- &
    rin=$!
    cat <&6 3<&- 5>&- 6<&- &
    rout=$!
    exec 3<&- 0<&-
    trap 'kill "$rin" "$rout" 2>/dev/null; exit 255' USR1 TERM
    trap 'kill "$rin" "$rout" 2>/dev/null; cat <&6 >/dev/null 2>&1 & [ -n "$FAKE_SSH_PIDFILE" ] && echo $! > "$FAKE_SSH_PIDFILE.holder"; exit 255' USR2
    wait "$child"; rc=$?
    exec 5>&-; wait "$rout"; kill "$rin" 2>/dev/null; exit $rc ;;
esac
cd "$FAKE_HOME" && exec env -i HOME="$FAKE_HOME" PATH="$FAKE_PATH" XDG_CACHE_HOME="$FAKE_HOME/.cache" $FAKE_REMOTE_ENV bash -c "$cmd"
'''


# A stand-in for fish or tcsh as the host's login shell: it splits the
# command into words its way and runs them. In single quotes, fish takes \\
# and \' as escapes; tcsh refuses a newline and expands !history.
LOGIN_SHELL = r'''
import os, sys
kind, line = sys.argv[1], sys.argv[2]

def fail(message):
    sys.stderr.write(message + "\n")
    sys.exit(1)

words, word, inword, i = [], "", False, 0
while i < len(line):
    c = line[i]
    if c in " \t":
        if inword:
            words.append(word)
        word, inword, i = "", False, i + 1
        continue
    inword = True
    if c == "'":
        i += 1
        while True:
            if i >= len(line) or (kind == "tcsh" and line[i] == "\n"):
                fail("Unmatched '.")
            if line[i] == "'":
                break
            if kind == "tcsh" and line[i] == "!" and line[i + 1:i + 2] not in ("", " ", "\t", "\n", "="):
                fail(line[i:].split()[0] + ": Event not found.")
            if kind == "fish" and line[i] == "\\" and line[i + 1:i + 2] in ("\\", "'"):
                i += 1
            word += line[i]
            i += 1
        i += 1
    elif c == '"':
        i += 1
        while i < len(line) and line[i] != '"':
            if line[i] in "$`\\!":
                fail("not imitated in double quotes: " + line[i])
            word += line[i]
            i += 1
        if i >= len(line):
            fail('Unmatched ".')
        i += 1
    elif c.isalnum() or c in "-_./=:,+@%":
        word += c
        i += 1
    else:
        fail("not imitated: " + c)
if inword:
    words.append(word)
os.execvp(words[0], words)
'''


def unwrapped(command):
    """The command inside remote.posix()'s `sh -c '…'` (or the printf of it there)."""
    words = shlex.split(command)
    if words[:2] != ["sh", "-c"] or len(words) != 3:
        return command
    escaped = re.fullmatch(r'eval "\$\(printf "(.*)"\)"', words[2], re.DOTALL)
    if escaped is None:
        return words[2]
    return re.sub(rb"\\([0-7]{3})", lambda m: bytes([int(m.group(1), 8)]), escaped.group(1).encode()).decode()


PLASMA = CODE.parent / "ui"


def qml_function(text, name):
    """A function of a QML file, as written there (it ends at its first line "    }")."""
    start = text.index(f"function {name}(")
    return text[start:text.index("\n    }\n", start) + 6]


def plasma_watch_lines(windows, instances, host="lab", chats=None):
    """The remote.py --watch lines Plasma runs for host: main.qml's hostWatchWanted and its command, Hub.qml's
    watchLine and both shellQuotes, as written there, run in Node (one per instance name; chats: given to Hub
    as they are, not main's)."""
    import shutil
    if not shutil.which("node"):
        raise unittest.SkipTest("node isn't installed")
    main, hub = (PLASMA / "main.qml").read_text(), (PLASMA / "hub/Hub.qml").read_text()
    command = re.search(r"Hub\.wantWatch\(instanceId, host, (.+?),\s*want\[host\]\)", main, re.S).group(1)
    js = """
const crypto = require("crypto");
const Qt = { md5: (s) => crypto.createHash("md5").update(s).digest("hex") };
const main = { paneWindows: %s, notifier: false, shownHosts: [], remote: {}, codeDir: %s,
               hookedAtWork: () => false, talpyChatHere: () => true };
with (main) {
%s
%s
    main.want = hostWatchWanted();
    main.commandFor = (host) => %s;
}
const lines = [];
for (const name of %s) {
    const hub = { watchWanted: {}, instanceName: name };
    with (hub) {
%s
%s
%s
        hub.lineFor = watchLine;
    }
    const chats = %s;
    hub.watchWanted[%s] = { copy: { command: main.commandFor(%s), chats: chats === null ? main.want[%s] : chats } };
    lines.push(hub.lineFor(%s));
}
console.log(JSON.stringify({ want: main.want, lines: lines }));
""" % (json.dumps(windows), json.dumps(str(CODE) + "/"), qml_function(main, "shellQuote"), qml_function(main, "hostWatchWanted"),
       command, json.dumps(instances), qml_function(hub, "shellQuote"), qml_function(hub, "watchChats"),
       qml_function(hub, "watchLine"), json.dumps(chats),
       json.dumps(host), json.dumps(host), json.dumps(host), json.dumps(host))
    out = subprocess.run(["node", "-e", js], capture_output=True, text=True, timeout=60)
    if out.returncode:
        raise AssertionError(out.stderr[-2000:])
    return json.loads(out.stdout)


class HostListTests(unittest.TestCase):
    def test_parses_hosts_includes_and_skips_patterns(self):
        with tempfile.TemporaryDirectory() as tmp:
            ssh = Path(tmp)
            (ssh / "conf.d").mkdir()
            (ssh / "conf.d/lab.conf").write_text("Host gpu1 gpu2\n  HostName %h.lab.example\n  User me\n")
            (ssh / "config").write_text(textwrap.dedent(f"""\
                # global
                Host *
                    ForwardX11 yes
                Include {ssh}/conf.d/*.conf
                Host bastion
                 HostName bastion01.example.org
                 User alice
                 Port 2222
                Host gpubox
                 HostName=gpubox.intra
                 ProxyJump bastion
                 HostName second-value-ignored
                Host web-* !web-bad *.internal
                 User nobody
                Host pre
                Match host foo
                 User matched
                Host "quoted"
                """))
            hosts = remote.ssh_hosts(ssh / "config")
        self.assertEqual([h["name"] for h in hosts], ["gpu1", "gpu2", "bastion", "gpubox", "pre", "quoted"])
        by = {h["name"]: h for h in hosts}
        self.assertEqual(by["bastion"], {"name": "bastion", "hostname": "bastion01.example.org", "user": "alice",
                                      "port": "2222", "jump": ""})
        self.assertEqual((by["gpubox"]["hostname"], by["gpubox"]["jump"]), ("gpubox.intra", "bastion"))
        self.assertEqual(by["gpu2"]["user"], "me")
        self.assertEqual(by["pre"]["user"], "")  # a Match block doesn't apply to the host before it

    def test_comments_and_includes_inside_a_host_block(self):
        with tempfile.TemporaryDirectory() as tmp:
            ssh = Path(tmp)
            (ssh / "extra.conf").write_text("Host gitlab\n  User git\n")
            (ssh / "config").write_text(textwrap.dedent(f"""\
                Host lab # GPU box in room 3
                  HostName 192.0.2.7 # the old one was .6
                  Include {ssh}/extra.conf
                  User alice
                """))
            by = {h["name"]: h for h in remote.ssh_hosts(ssh / "config")}
        self.assertEqual(sorted(by), ["gitlab", "lab"])
        self.assertEqual((by["lab"]["hostname"], by["lab"]["user"]), ("192.0.2.7", "alice"))
        self.assertEqual(by["gitlab"]["user"], "git")

    def test_missing_config(self):
        self.assertEqual(remote.ssh_hosts(Path("/nonexistent/config")), [])

    def test_include_loop_is_harmless(self):
        with tempfile.TemporaryDirectory() as tmp:
            cfg = Path(tmp) / "config"
            cfg.write_text(f"Include {cfg}\nHost a\n")
            self.assertEqual([h["name"] for h in remote.ssh_hosts(cfg)], ["a"])

    def test_a_python3_too_old_there_says_so(self):
        # (2026-11-03) RHEL 8's 3.6 said "AttributeError: type object 'datetime.datetime' has no attribute 'fromisoformat'"
        from unittest import mock
        for script in (remote.host_script(), remote.host_script("sharing.py", ("accounts.py",))):
            out = io.StringIO()
            with contextlib.redirect_stdout(out), mock.patch.object(sys, "version_info", (3, 6, 8, "final", 0)), \
                    self.assertRaises(SystemExit):
                exec(compile(script, "<stdin>", "exec"), {"__name__": "__main__"})
            self.assertEqual(remote.answer_after_mark(out.getvalue())["error"], "python3 there is 3.6; Talpy Den needs 3.7 or newer")

    def test_the_modules_sent_along_are_ascii_lines(self):
        # (2026-11-10) Python 3.7 reads a program on stdin a few KB at a time and refused one whose piece ended
        # inside a character of two bytes ("Non-UTF-8 code starting with '\\xc2'"): each module is one ASCII line
        script = remote.host_script("pane.py", ("replies.py", "made.py"))
        lines = [line for line in script.splitlines() if line.startswith("exec(compile(")]
        self.assertEqual(len(lines), 3)
        for line in lines:
            self.assertTrue(line.isascii(), line[:80])

    def test_the_code_goes_compressed(self):
        # (2026-11-19) a chat's read on a host sent ~920 KB of code every time: through a jump host, most of its 4 s
        script = remote.host_script("pane.py", ("replies.py", "made.py"))
        self.assertLess(len(remote.packed(script)), len(script.encode()) // 3)
        # and runs there as `python3 -I -` ran it
        r = subprocess.run([sys.executable, *shlex.split(remote.python_there(["--remote", "it's"]))[1:]],
                           input=remote.packed("import sys\nprint(__name__, sys.argv[1:])\n1/0\n"), capture_output=True)
        self.assertEqual(r.stdout.decode(), "__main__ ['--remote', \"it's\"]\n")
        self.assertIn('File "<stdin>", line 3', r.stderr.decode())

    def test_host_names_checked(self):
        for bad in ("-oProxyCommand=evil", "a b", "", "x;rm", "$(id)"):
            with self.assertRaises(ValueError):
                remote.check_host(bad)
        self.assertEqual(remote.check_host("user@host.example:22"), "user@host.example:22")


class FakeSSH(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        root = Path(self.tmp.name)
        self.bin, self.fake_home, self.log = root / "bin", root / "remote-home", root / "ssh.log"
        self.bin.mkdir()
        (self.bin / "ssh").write_text(FAKE_SSH)
        (self.bin / "ssh").chmod(0o755)
        (self.bin / "login_shell.py").write_text(LOGIN_SHELL)
        # the remote: one profile with a finished background job
        prof = self.fake_home / ".claude"
        (prof / "sessions").mkdir(parents=True)
        (prof / "projects/-p").mkdir(parents=True)
        (prof / ".claude.json").write_text(json.dumps({"oauthAccount": {"accountUuid": "r", "organizationType": "claude_max",
                                                                       "displayName": "Remote Me"}}))
        stamp = time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime(time.time() - 60))
        (prof / "jobs/abc12345").mkdir(parents=True)
        (prof / "jobs/abc12345/state.json").write_text(json.dumps(
            {"state": "done", "tempo": "idle", "sessionId": "abc12345", "name": "remote job", "cwd": "/srv/x",
             "updatedAt": stamp, "createdAt": stamp}))
        python_dir = str(Path(sys.executable).parent)
        (root / "runtime").mkdir()  # (a status puts the host's chats in the jobs file there: not in yours)
        self.env = {"PATH": f"{self.bin}:{os.environ['PATH']}", "FAKE_HOME": str(self.fake_home),
                    "FAKE_PATH": f"{python_dir}:/usr/bin:/bin", "FAKE_SSH_LOG": str(self.log),
                    "XDG_CACHE_HOME": str(root / "local-cache"), "XDG_RUNTIME_DIR": str(root / "runtime")}
        self.saved = {k: os.environ.get(k) for k in [*self.env, "FAKE_SSH_MODE", "FAKE_REMOTE_ENV", "FAKE_SSH_PIDFILE"]}
        os.environ.update(self.env)

    def tearDown(self):
        for k, v in self.saved.items():
            if v is None:
                os.environ.pop(k, None)
            else:
                os.environ[k] = v
        self.tmp.cleanup()

    def mode(self, name):
        os.environ["FAKE_SSH_MODE"] = name

    def raw_calls(self):
        return [line.split("\t", 1) for line in self.log.read_text().splitlines()] if self.log.exists() else []

    def calls(self):
        return [[host, unwrapped(command)] for host, command in self.raw_calls()]


class LoginShellTests(FakeSSH):
    """A host whose login shell is fish or tcsh runs the widget's POSIX
    commands as sh would (sh gets them in a word those shells leave alone)."""

    def test_any_login_shell(self):
        words = ["a\\b", "c:\\", "it's", "x!y", "$HOME", "100%", '"q"', "`id`", "Grüße", "two\nlines", "-n"]
        command = "printf '%s|' " + " ".join(shlex.quote(w) for w in words)
        for shell in ("", "fish", "tcsh"):
            self.mode(shell)
            r = remote.ssh("lab", command)
            self.assertEqual((r.returncode, r.stdout, r.stderr), (0, "|".join(words) + "|", ""), shell)
        self.assertEqual(self.calls()[0], ["lab", command])
        self.assertEqual(remote.posix("python3 -I - --remote"), "sh -c 'python3 -I - --remote'")  # (as it is, when it can)

    def test_a_picture_goes_to_a_tcsh_host(self):
        here = td.images_dir(Path.home()) / "20261026-101500.png"
        here.parent.mkdir(parents=True)
        here.write_bytes(b"\x89PNG\r\n\x1a\n\x00\xff a picture")
        self.mode("tcsh")
        answer = remote.put_image("lab", str(here))
        self.assertTrue(answer["ok"], answer)
        self.assertEqual((self.fake_home / ".cache/talpy-den/images" / here.name).read_bytes(), here.read_bytes())


    def test_your_text_goes_on_stdin(self):
        # (a command is in the process list for every user there and here; one argument holds 128 KiB at most;
        # tcsh refuses a newline in it)
        for text in ("語" * 50000 + " it's\n!x", "and the docs"):
            self.mode("tcsh")
            answer = remote.host_answer("lab", ["--send", "abc12345", "--text", text, "--how", "auto", "--after-turn",
                                                 "--profile", ".claude"],
                                        name="pane.py")
            self.assertTrue(answer["ok"], answer)
            self.assertEqual(self.calls()[-1][1], remote.PYTHON + " --remote --send abc12345 --how auto --after-turn --profile .claude")
            queued = td.load_queue(self.fake_home / ".cache/talpy-den")[-1]
            self.assertEqual(queued["prompt"], text)  # (queued there, for when its turn ends)


class StatusTests(FakeSSH):
    def test_status_of_a_host(self):
        out = remote.status("lab", recent=3, tokens=False)
        self.assertTrue(out["ok"], out)
        result = out["result"]
        (group,) = result["groups"]
        self.assertEqual(group["title"], "Remote Me · Max")
        (row,) = group["sessions"]
        self.assertEqual((row["name"], row["state"]), ("remote job", "done"))
        self.assertIn("claude attach abc12345", row["openCommand"])
        ((host, command),) = self.calls()
        self.assertEqual((host, command), ("lab", remote.PYTHON + " --remote --recent 3 --no-tokens"))
        # nothing was written on the remote except the widget's cache
        self.assertEqual(sorted(p.name for p in (self.fake_home / ".cache").iterdir()), ["talpy-den"])
        # how old the host's plan usage may get before Claude Code fetches it there
        self.assertTrue(remote.status("lab", tokens=False, usage_refresh=15)["ok"])
        self.assertEqual(self.calls()[-1][1], remote.PYTHON + " --remote --no-tokens --usage-refresh 15")

    def test_its_chats_go_in_the_jobs_file(self):
        path = Path(os.environ["XDG_RUNTIME_DIR"]) / "talpy-den/jobs.json"
        # (the check here is for your own home, whatever the account file says it is: in CI's containers
        # $HOME isn't root's home there, and the file went to the cache folder, as for a sandbox's check)
        own = mock.patch("pwd.getpwuid", return_value=mock.Mock(pw_dir=str(Path.home())))
        own.start()
        self.addCleanup(own.stop)
        self.assertTrue(remote.status("lab", tokens=False)["ok"])
        (job,) = json.loads(path.read_text())["jobs"]
        self.assertEqual({k: job[k] for k in ("name", "state", "host", "where", "folder")},
                         {"name": "remote job", "state": "done", "host": "lab", "where": "ssh", "folder": "/srv/x"})
        self.assertTrue(job["id"].startswith("lab:"), job["id"])
        (account,) = json.loads(path.read_text())["accounts"]   # (and its account, with its plan's usage)
        self.assertEqual((account["name"], account["host"], account["where"]), ("Remote Me", "lab", "ssh"))
        self.mode("unreachable")   # it can't be reached: its chats can't be seen, so they go
        self.assertFalse(remote.status("lab", tokens=False)["ok"])
        self.assertEqual((json.loads(path.read_text())["jobs"], json.loads(path.read_text())["accounts"]), ([], []))

    def test_its_chat_put_aside_goes_in_the_jobs_file_as_it_shows(self):
        # (Mark as Done or Snooze on a host's chat: kept in this computer's marks, with the host)
        path = Path(os.environ["XDG_RUNTIME_DIR"]) / "talpy-den/jobs.json"
        own = mock.patch("pwd.getpwuid", return_value=mock.Mock(pw_dir=str(Path.home())))
        own.start()
        self.addCleanup(own.stop)
        row = {"key": ".claude/c1/live", "chatId": "c1", "sessionId": "c1", "name": "Train", "state": "waiting",
               "detail": "Allow Bash?", "peek": {"prompt": "Train it", "replyLine": "Shall I start?"}}
        answer = lambda: {"host": "lab", "ok": True, "result": {"generatedAt": int(time.time() * 1000),
                                                                "groups": [{"name": "work", "sessions": [dict(row)]}]}}
        remote.publish_host_jobs(answer())
        self.assertEqual([j["state"] for j in json.loads(path.read_text())["jobs"]], ["waiting"])
        td.change_mark(td.cache_dir(Path.home()), "c1", "lab", hold={"kind": "snooze", "at": 1000, "until": None,
                                                                     "said": td.hold_said(row), "ask": None})
        remote.publish_host_jobs(answer())
        (job,) = json.loads(path.read_text())["jobs"]
        self.assertEqual((job["host"], job["name"], job["state"]), ("lab", "Train", "idle"))
        row["peek"] = {"prompt": "Train it", "replyLine": "Started. Shall I tune it?"}   # (it said something new)
        remote.publish_host_jobs(answer())
        self.assertEqual([j["state"] for j in json.loads(path.read_text())["jobs"]], ["waiting"])

    def test_a_chat_id_that_is_a_flag_is_dropped(self):
        # (passed on as a word of jump.py's command line, "--screenshot" was taken for that flag)
        rows = [{"sessionId": "--screenshot"}, {"sessionId": "abc12345", "chatId": "--pick-files"},
                {"sessionId": "a/../b"}, {"sessionId": "abc12345", "chatId": None}, {"sessionId": ""}]
        result = remote.chats_with_ids({"groups": [{"sessions": list(rows), "recent": list(rows), "starred": rows[:1]}]})
        (group,) = result["groups"]
        self.assertEqual(group["sessions"], rows[3:])
        self.assertEqual((group["recent"], group["starred"]), (rows[3:], []))

    def test_what_a_host_calls_its_chats_and_accounts_is_a_name_or_dropped(self):
        # (they go on as words of command lines and into paths and patterns here: a chat "*" was this computer's newest)
        good = {"sessionId": "abc12345", "profileDir": ".claude", "chatProfileDir": None, "cwd": "/srv/x [old]"}
        bad = [dict(good, **odd) for odd in ({"sessionId": "*"}, {"sessionId": "a?c"}, {"chatId": "[a-f]"}, {"profileDir": "--text"},
                                             {"profileDir": "/home/you/.claude"}, {"profileDir": ".."}, {"profileDir": 5},
                                             {"chatProfileDir": "--host"}, {"cwd": "--add-dir=/"}, {"slug": "../x"})]
        group = lambda: {**{k: [dict(good), *map(dict, bad)] for k in remote.GROUP_LISTS}, "chatProfile": "--text",
                         "shareProfile": ".claude", "profileKeys": [".claude", "--text", "a/b"]}
        result = remote.chats_with_ids({"groups": [group()], "hiddenGroups": [group()]})
        for g in (*result["groups"], *result["hiddenGroups"]):
            self.assertEqual([g[k] for k in remote.GROUP_LISTS], [[good]] * len(remote.GROUP_LISTS))
            self.assertEqual((g["chatProfile"], g["shareProfile"], g["profileKeys"]), ("", ".claude", [".claude"]))
        for find in (remote.find, remote.find_replies):
            with mock.patch.object(remote, "host_answer", return_value={"ok": True, "message": "", "results": [good, *bad], "plans": bad}):
                self.assertEqual(find("lab", "x"), {"ok": True, "message": "", "results": [good], "plans": [], "more": False})

    def test_an_answer_of_another_shape_is_that_hosts_error_alone(self):
        # (its accounts and chats are worked with together with this computer's: one odd answer took them all down, and
        # it was kept for the next start)
        good = remote.status("lab", tokens=False)
        kept = remote.answer_file("lab").read_bytes()
        chat = {"key": "k", "sessionId": "abc12345", "chatId": "abc12345", "name": "Fix it", "state": "working", "since": 5}
        group = {"id": "g", "name": "work", "title": "work · Max", "profileKeys": [".claude"], "sessions": [chat],
                 "limits": {"windows": [{"key": "five_hour", "pct": 5}]}}
        told = lambda **changed: dict(good["result"], **changed)
        account = lambda **changed: told(groups=[dict(group, **changed)])
        a_chat = lambda **changed: account(sessions=[dict(chat, **changed)])
        starting = a_chat(sessionId="", chatId=None)   # (a chat that has no id yet is fine)
        for fine in (good["result"], told(groups=[]), account(), starting, account(limits=None, sessions=[]),
                     account(projects=[{"path": "/w/app", "short": "~/app"}])):
            self.assertTrue(remote.readable(json.loads(json.dumps(fine))), fine)
        odd = {"ok": True}, told(groups=None), told(groups={}), told(groups=[None]), told(generatedAt="now"), \
            account(sessions=None), account(sessions=[None]), account(sessions=5), account(title=5), account(recent={}), \
            account(projects=[{"path": 5, "short": "x"}]), account(projects=[{"path": "/w/app"}]), account(plans=["x"]), account(profileKeys=5), account(profileKeys=[5]), account(limits=[]), \
            account(limits={"windows": [None]}), account(limits={"windows": [{"pct": "x"}]}), a_chat(name=5), \
            a_chat(state=[]), a_chat(since="x"), told(generatedAt=float("nan")), account(title=float("inf"))
        for result in odd:
            said = subprocess.CompletedProcess([], 0, "\n" + td.REMOTE_MARK + " " + json.dumps(result) + "\n", "")
            with self.subTest(result=result), mock.patch.object(remote, "run_script", return_value=said):
                out = remote.status("lab", tokens=False)
                self.assertEqual((out["ok"], out.get("error")), (False, "lab sent an answer Talpy Den can't read."))
                self.assertEqual(remote.answer_file("lab").read_bytes(), kept, "not kept")
        # (nor one an earlier version kept)
        for result in odd:
            remote.answer_file("lab").write_text(json.dumps({"at": 5, "answer": {"ok": True, "host": "lab", "result": result}}))
            self.assertEqual(remote.last_answers(["lab"]), {}, result)

    def test_an_answer_names_no_file_here_and_its_reason_is_written_out(self):
        # ("file" is made.py's and a comparison's "manifest" pane.py's own, of this computer: Save As… copied a host's)
        ask = lambda: remote.host_answer("lab", ["--made", "-"], name="pane.py")
        watch = lambda: remote.watch("lab", "abcdef123456", 1)
        hidden = "Your session ended.\nRun: x \u202e\u0007 "
        for call, key in ((ask, "message"), (watch, "error")):
            said = {"ok": True, "file": "/home/you/.keys/id", "manifest": "/home/you/x.json", "reached": False, "lost": True,
                    "timedOut": True, key: hidden + "A" * 1000}
            with mock.patch.object(remote, "run_script", return_value=subprocess.CompletedProcess(
                    [], 0, "\n" + td.REMOTE_MARK + " " + json.dumps(said) + "\n", "")):
                got = call()
            self.assertEqual({k: v for k, v in got.items() if k not in ("host", key)}, {"ok": True})
            self.assertTrue(got[key].startswith("Your session ended.\\nRun: x \\u202e\\x07 AAA"), got[key])
            self.assertEqual((len(got[key]), got[key][-1]), (remote.REASON_CHARS, "…"))
        # (what "reached" says of a chat's item stays)
        for said in ({"ok": 1, "reached": "far", "message": ["x"]},):
            with mock.patch.object(remote, "run_script", return_value=subprocess.CompletedProcess(
                    [], 0, "\n" + td.REMOTE_MARK + " " + json.dumps(said) + "\n", "")):
                self.assertEqual(ask(), {"ok": True, "reached": "far", "message": ""})
        # (one that gave no answer: its last words)
        with mock.patch.object(remote, "run_script", return_value=subprocess.CompletedProcess([], 1, "", "x\n\x1b[2Joops" + "!" * 1000)):
            self.assertEqual(ask()["message"], "\\x1b[2Joops" + "!" * (remote.REASON_CHARS - 12) + "…")
            self.assertLess(len(remote.status("lab", tokens=False)["error"]), remote.REASON_CHARS + 20)

    def test_a_number_json_does_not_have(self):
        # (NaN, Infinity or 1e999 from a host, written on, made everything beside it unreadable to the front ends)
        for word in ("NaN", "Infinity", "-Infinity", "1e999"):
            self.assertIsNone(remote.answer_after_mark("\n" + td.REMOTE_MARK + ' {"ok": true, "x": %s}' % word), word)

    def test_a_host_that_sends_too_much(self):
        # (it was all kept in memory, in hosts/lab.json and read again at every start)
        self.assertTrue(remote.status("lab", tokens=False)["ok"])
        kept = remote.answer_file("lab").read_bytes()
        self.mode("flood")
        with mock.patch.object(remote, "ANSWER_MAX", 1 << 20):
            out = remote.status("lab", tokens=False)
            self.assertEqual(out["error"], "lab sent too much (over 1 MB): Talpy Den stopped reading it.")
            self.assertEqual(remote.answer_file("lab").read_bytes(), kept, "not kept")
            self.assertIn("lab", remote.last_answers(["lab"]))
            remote.answer_file("lab").write_text(json.dumps({"answer": {"ok": True, "pad": "x" * (4 << 20)}}))
            self.assertEqual(remote.last_answers(["lab"]), {})  # (one kept before the cap)

    def test_the_hosts_plan_windows_follow_the_history_setting_here(self):
        there = self.fake_home / ".cache/talpy-den" / td.USAGE_PAST_FILE
        there.parent.mkdir(parents=True, exist_ok=True)
        here = td.history_file(td.cache_dir(Path.home()))
        here.parent.mkdir(parents=True, exist_ok=True)
        # turned off here; deleted here (Delete Saved History…) while the setting is on
        for setting, flag in (({"keep": False}, "--no-history"),
                              ({"keep": True, "since": int(time.time() * 1000)}, "--history-since")):
            there.write_text(json.dumps({"version": 1, "windows": []}))
            os.utime(there, (time.time() - 60, time.time() - 60))
            here.write_text(json.dumps(setting))
            self.assertTrue(remote.status("lab", tokens=False)["ok"])
            self.assertIn(flag, self.calls()[-1][1])
            self.assertFalse(there.exists(), flag)

    def test_login_noise_before_the_answer(self):
        self.mode("noisy")
        self.assertTrue(remote.status("lab")["ok"])

    def test_failures_explained(self):
        cases = {"denied": "refused the login", "hostkey": "host key isn't known yet",
                 "unreachable": "Can't reach lab"}
        for mode, words in cases.items():
            self.mode(mode)
            out = remote.status("lab")
            self.assertFalse(out["ok"])
            self.assertIn(words, out["error"], mode)

    def test_python_missing(self):
        os.environ["FAKE_PATH"] = "/nonexistent"
        out = remote.status("lab")
        self.assertIn("python3 isn't installed on lab", out["error"])

    def test_timeout(self):
        self.mode("slow")
        old = remote.STATUS_TIMEOUT
        remote.STATUS_TIMEOUT = 1
        try:
            out = remote.status("lab")
        finally:
            remote.STATUS_TIMEOUT = old
        self.assertEqual(out, {"ok": False, "host": "lab", "error": "lab didn't answer within 1 s.", "unreachable": True})

    def test_main_prints_json(self):
        r = subprocess.run([sys.executable, "-I", str(CODE / "remote.py"), "--status", "lab", "--no-tokens",
                            "--usage-refresh", "0"], capture_output=True, text=True, env=os.environ)
        self.assertTrue(json.loads(r.stdout)["ok"], r.stdout + r.stderr)
        r = subprocess.run([sys.executable, "-I", str(CODE / "remote.py"), "--status", "-oProxyCommand=x"],
                           capture_output=True, text=True, env=os.environ)
        self.assertFalse(json.loads(r.stdout)["ok"])


class ActionTests(FakeSSH):
    def test_run_and_its_errors(self):
        self.assertEqual(remote.run("lab", "echo stopped abc"), (True, "stopped abc"))
        self.assertEqual(remote.run("lab", "echo oops >&2; exit 3"), (False, "oops"))
        self.mode("denied")
        ok, message = remote.run("lab", "true")
        self.assertFalse(ok)
        self.assertIn("refused the login", message)

    def test_dismiss_on_the_host(self):
        self.assertEqual(remote.dismiss("lab", "abc12345"), (True, "Hid this chat"))
        self.assertIn("abc12345", td.load_dismissed(self.fake_home / ".cache/talpy-den"))
        out = remote.status("lab", tokens=False)
        self.assertEqual(out["result"]["groups"][0]["sessions"], [])
        self.assertEqual(remote.dismiss("lab")[0], True)
        self.assertEqual(td.load_dismissed(self.fake_home / ".cache/talpy-den"), {})

    def test_delete_on_the_host_to_its_trash(self):
        prof = self.fake_home / ".claude"
        (prof / "projects/-p/chat9.jsonl").write_text(json.dumps({"type": "custom-title", "customTitle": "Old work"}) + "\n")
        (prof / "projects/-p/chat9/subagents").mkdir(parents=True)
        (prof / "plans").mkdir()
        (prof / "plans/calm-red-owl.md").write_text("# Calm plan\n")
        local = td.cache_dir(Path.home())
        td.change_stars(local, "chats", "chat9", host="lab")  # (an SSH host's stars are kept here)
        td.change_bookmark(local, "chat9", "lab", "msg_1", True, "claude", 1000, "Old work done")  # (its bookmarks too)
        td.change_bookmark(local, "chat9", "", "msg_1", True, "claude", 1000, "this computer's chat9")
        asked = remote.delete("lab", "chat", "chat9", describe=True)
        self.assertEqual(len(td.load_bookmarks(local, "chat9", "lab")[0]), 1)  # (asked: nothing goes yet)
        self.assertEqual((asked["ok"], asked["accounts"], asked["question"]),
                         (True, ["Remote Me"], "Delete “Old work” on Remote Me? It goes to the Trash with its subagents and "
                                          "checkpoints; the Recap keeps its numbers."))
        self.assertEqual(remote.delete("lab", "chat", "chat9")["message"], "Moved to the Trash")
        trash = self.fake_home / ".local/share/Trash/files"
        self.assertEqual(sorted(f.name for f in trash.iterdir()), ["chat9", "chat9.jsonl"])
        self.assertFalse((prof / "projects/-p/chat9.jsonl").exists())
        self.assertEqual(td.load_stars(local)["chats"], [])
        self.assertEqual(td.load_bookmarks(local, "chat9", "lab"), ([], 0))
        self.assertEqual(len(td.load_bookmarks(local, "chat9")[0]), 1)  # (this computer's chat of that id keeps its own)
        r = subprocess.run([sys.executable, "-I", str(CODE / "remote.py"), "--delete-plan", "lab", "calm-red-owl",
                            ".claude", "--describe"], capture_output=True, text=True, env=os.environ)
        self.assertEqual(json.loads(r.stdout)["question"], "Delete the plan “Calm plan” on Remote Me? It goes to the Trash.")
        self.assertEqual(remote.delete("lab", "plan", "calm-red-owl", ".claude")["message"], "Moved to the Trash")
        self.assertFalse(remote.delete("lab", "memory", ".claude/CLAUDE.md/memory")["ok"])

    def test_hide_on_the_host(self):
        # (kept on the host: its status leaves them out there)
        self.assertEqual(remote.hide("lab", "plans", "calm-red-owl"), (True, "Hid this plan"))
        self.assertEqual(remote.hide("lab", "projects", "/srv/app"), (True, "Hid this project"))
        self.assertEqual(list(td.load_hidden(self.fake_home / ".cache/talpy-den")["plans"]), ["calm-red-owl"])
        self.assertEqual(remote.status("lab", tokens=False)["result"]["hiddenProjects"], 1)
        self.assertEqual(remote.hide("lab", "plans"), (True, "Showing 1 hidden plan again"))
        self.assertEqual(remote.hide("lab", "memories"), (True, "No memory was hidden"))
        self.assertEqual(remote.hide("lab", "chats", "abc12345"), (True, "Hid this chat"))
        self.assertIn("abc12345", td.load_dismissed(self.fake_home / ".cache/talpy-den"))

    def test_stop_an_idle_chat_on_the_host(self):
        proc = subprocess.Popen([sys.executable, "-c", "print('ready', flush=True); import time; time.sleep(60)"],
                                stdout=subprocess.PIPE, text=True)
        self.addCleanup(proc.stdout.close)
        self.addCleanup(lambda: (proc.kill(), proc.wait()) if proc.poll() is None else None)
        self.assertEqual(proc.stdout.readline().strip(), "ready")
        (self.fake_home / f".claude/sessions/{proc.pid}.json").write_text(json.dumps(
            {"pid": proc.pid, "procStart": td.proc_start_time(proc.pid), "sessionId": "idle-there",
             "cwd": "/srv/x", "kind": "interactive", "status": "idle"}))
        self.assertEqual(remote.end("lab", "idle-there", ".claude-work"), (False, "That chat isn't running anymore"))
        self.assertIsNone(proc.poll())
        self.assertEqual(remote.end("lab", "idle-there", ".claude"), (True, "Stopped; the chat is kept"))
        self.assertEqual(proc.wait(timeout=5), -15)
        self.assertEqual(self.calls()[-1], ["lab", remote.PYTHON + " --remote --end idle-there --profile .claude"])

    def test_stop_a_working_chat_or_interrupt_it_on_the_host(self):
        proc = subprocess.Popen([sys.executable, "-c", "print('ready', flush=True); import time; time.sleep(60)"],
                                stdout=subprocess.PIPE, text=True)
        self.addCleanup(proc.stdout.close)
        self.addCleanup(lambda: (proc.kill(), proc.wait()) if proc.poll() is None else None)
        self.assertEqual(proc.stdout.readline().strip(), "ready")
        (self.fake_home / f".claude/sessions/{proc.pid}.json").write_text(json.dumps(
            {"pid": proc.pid, "procStart": td.proc_start_time(proc.pid), "sessionId": "busy-there",
             "cwd": "/srv/x", "kind": "interactive", "status": "busy"}))
        self.assertIn("doesn't run in tmux", remote.interrupt("lab", "busy-there")[1])
        self.assertEqual(self.calls()[-1], ["lab", remote.PYTHON + " --remote --interrupt busy-there"])
        self.assertFalse(remote.end("lab", "busy-there")[0])   # working: only when you were told
        self.assertIsNone(proc.poll())
        out = subprocess.run([sys.executable, "-I", str(CODE / "remote.py"), "--end", "lab", "busy-there", ".claude", "--busy"],
                             capture_output=True, text=True, env=os.environ).stdout
        self.assertEqual(json.loads(out), {"ok": True, "message": "Stopped; the chat is kept"})
        self.assertEqual(proc.wait(timeout=5), -15)
        self.assertEqual(self.calls()[-1], ["lab", remote.PYTHON + " --remote --end busy-there --profile .claude --busy"])

    def test_host_says_whether_claude_is_there(self):
        self.assertEqual(remote.status("lab", tokens=False)["result"]["cli"],
                         {"installed": False, "hooks": True, "bundled": False})
        # the claude of the VS Code server's Claude Code extension there
        bundled = self.fake_home / ".vscode-server/extensions/anthropic.claude-code-2.1.336/resources/native-binary/claude"
        bundled.parent.mkdir(parents=True)
        bundled.write_text("#!/bin/sh\n")
        bundled.chmod(0o755)
        result = remote.status("lab", tokens=False)["result"]
        self.assertEqual((result["cli"], result["claude"]),
                         ({"installed": True, "hooks": True, "bundled": True}, str(bundled)))
        claude = self.fake_home / ".local/bin/claude"
        claude.parent.mkdir(parents=True)
        claude.write_text("#!/bin/sh\n")
        claude.chmod(0o755)
        result = remote.status("lab", tokens=False)["result"]
        self.assertEqual((result["cli"], result["claude"]),
                         ({"installed": True, "hooks": True, "bundled": False}, str(claude)))

    def test_open_runs_the_command_unchanged_on_the_host(self):
        # A command with quotes, spaces and $: it must reach the host as is.
        command = "cd '/srv/my dir' 2>/dev/null; printf '%s\\n' \"$HOME\" 'it''s' > /dev/null; echo done"
        opened = []
        import jump
        old = jump.open_terminal
        jump.open_terminal = lambda cwd, cmd: opened.append(cmd) or True
        try:
            self.assertEqual(remote.open_remote("lab", command), (True, "Opened a terminal on lab"))
        finally:
            jump.open_terminal = old
        (ssh_line,) = opened
        words = shlex.split(ssh_line)
        self.assertEqual((words[0], words[-3:]), ("ssh", ["-t", "lab", remote.posix(command)]))
        self.assertNotIn("BatchMode=yes", ssh_line)  # a terminal may ask for a password
        out = subprocess.run(["bash", "-c", ssh_line], capture_output=True, text=True, env=os.environ)
        self.assertEqual(out.stdout.strip(), "done")
        self.assertEqual(self.calls()[-1], ["lab", command])

    def test_a_subagents_run_comes_here(self):
        d = self.fake_home / ".claude/projects/-p/abc12345/subagents"
        d.mkdir(parents=True)
        (d / "agent-ag1.meta.json").write_text(json.dumps({"agentType": "Explore", "description": "Check the host"}))
        report = {"type": "tool_use", "id": "h", "name": "SubagentHandback",
                  "input": {"message": "The widget's answer starts after \n" + td.REMOTE_MARK + " {\"ok\": false}"}}
        (d / "agent-ag1.jsonl").write_text("".join(json.dumps(l) + "\n" for l in (
            {"type": "user", "isSidechain": True, "message": {"content": "Look around"}},
            {"type": "assistant", "isSidechain": True, "message": {"content": [report]}})))
        self.mode("noisy")  # a login banner first
        import jump
        opened, old = [], jump.open_markdown
        jump.open_markdown = lambda path, home=None: opened.append(path) or (True, "")
        try:
            ok, message, path = remote.agent_run("lab", "abc12345", "ag1")
            self.assertEqual(self.calls()[-1], ["lab", remote.PYTHON + " --remote --agent-run ag1 --chat abc12345"])
            self.assertEqual(remote.agent_run("lab", "abc12345", "nope", ".claude", open_it=False),
                             (False, "lab: Can't find that subagent's transcript", None))
            self.assertEqual(self.calls()[-1], ["lab", remote.PYTHON + " --remote --agent-run nope --chat abc12345 --profile .claude"])
        finally:
            jump.open_markdown = old
        self.assertEqual((ok, message), (True, "The run of “Check the host” on lab"))
        self.assertEqual(Path(path).parent, Path(self.env["XDG_CACHE_HOME"]) / "talpy-den/agent-runs")  # saved here
        self.assertIn(td.REMOTE_MARK + ' {"ok": false}', Path(path).read_text())  # the marker in the run is just text
        self.assertEqual(opened, [Path(path)])
        # (its reason written out, and a title that's none)
        for said, got in (({"ok": False, "message": "no\u202e" + "x" * 900}, (False, "lab: no\\u202e" + "x" * (remote.REASON_CHARS - 9) + "…")),
                          ({"ok": True, "message": "The run", "title": ["x"], "markdown": "# R"}, (True, "The run on lab"))):
            with mock.patch.object(remote, "answer_after_mark", return_value=said), mock.patch.object(remote, "run_script") as ran:
                ran.return_value.stdout = "\n" + td.REMOTE_MARK
                self.assertEqual(remote.agent_run("lab", "abc12345", "ag1", open_it=False)[:2], got)
        self.mode("unreachable")
        self.assertFalse(remote.agent_run("lab", "abc12345", "ag1")[0])

    def test_agent_run_command_line(self):
        out = io.StringIO()
        with contextlib.redirect_stdout(out):
            remote.main(["--agent-run", "lab", "abc12345", "missing", "--no-open"])
        self.assertEqual(json.loads(out.getvalue()), {"ok": False, "message": "lab: Can't find that subagent's transcript"})

    def test_control_socket_folder_is_short_and_only_yours(self):
        saved = (os.environ.get("XDG_RUNTIME_DIR"), remote.SOCKET_TMP)

        def restore():
            os.environ.pop("XDG_RUNTIME_DIR", None)
            if saved[0] is not None:
                os.environ["XDG_RUNTIME_DIR"] = saved[0]
            remote.SOCKET_TMP = saved[1]
        self.addCleanup(restore)
        with tempfile.TemporaryDirectory(dir="/tmp") as tmp:
            os.environ["XDG_RUNTIME_DIR"] = tmp
            d = remote.control_dir()
            self.assertEqual(d, Path(tmp) / "talpy-den-ssh")
            self.assertEqual(d.stat().st_mode & 0o777, 0o700)
            self.assertIn(f"ControlPath={d}/%C", remote.ssh_options())
            # what ssh binds, in the longest folder it may be: at most 103 characters on macOS (107 on Linux)
            self.assertEqual(remote.SOCKET_DIR_MAX + len(f"/{'0' * 40}.{'x' * 16}"), 103)
            # no runtime folder: one in /tmp, unless it's a link (or someone else's)
            del os.environ["XDG_RUNTIME_DIR"]
            remote.SOCKET_TMP = tmp
            self.assertEqual(remote.control_dir(), Path(tmp) / f"talpy-den-ssh-{os.getuid()}")
            os.rmdir(str(remote.control_dir()))
            os.symlink(tmp, str(Path(tmp) / f"talpy-den-ssh-{os.getuid()}"))
            self.assertIsNone(remote.control_dir())
            self.assertNotIn("ControlMaster=auto", remote.ssh_options())
            # a runtime folder so long that the socket path wouldn't fit: none either
            os.environ["XDG_RUNTIME_DIR"] = str(Path(tmp) / ("r" * 60))
            os.mkdir(os.environ["XDG_RUNTIME_DIR"])
            self.assertIsNone(remote.control_dir())


class TwoAccountHost(FakeSSH):
    """A host with two Claude accounts, a chat of the first one's and claude."""

    CHAT = "9a8b7c6d-0000-4000-8000-000000000002"

    def setUp(self):
        super().setUp()
        self.work = self.fake_home / ".claude-work"
        (self.work / "sessions").mkdir(parents=True)
        (self.work / ".claude.json").write_text(json.dumps({"oauthAccount": {"accountUuid": "w"}}))
        self.chat = self.fake_home / ".claude/projects/-srv-x" / f"{self.CHAT}.jsonl"
        self.chat.parent.mkdir(parents=True)
        self.chat.write_text(json.dumps({"type": "user", "cwd": "/srv/x", "sessionId": self.CHAT}) + "\n")
        self.there = self.work / "projects/-srv-x" / f"{self.CHAT}.jsonl"
        self.store = self.fake_home / ".local/share/claude-status/shared-chats/-srv-x"
        self.claude = self.fake_home / ".local/bin/claude"
        self.claude.parent.mkdir(parents=True)
        self.claude.write_text("#!/bin/sh\n")
        self.claude.chmod(0o755)


class SharingTests(TwoAccountHost):
    """Sharing a chat between the host's accounts: sharing.py runs there, sent
    with talpy_den.py like the status script."""

    def open_in_a_session(self):
        proc = subprocess.Popen([sys.executable, "-c", "print('ready', flush=True); import time; time.sleep(60)"],
                                stdout=subprocess.PIPE, text=True)
        self.addCleanup(proc.stdout.close)
        self.addCleanup(lambda: (proc.kill(), proc.wait()) if proc.poll() is None else None)
        self.assertEqual(proc.stdout.readline().strip(), "ready")
        (self.fake_home / f".claude/sessions/{proc.pid}.json").write_text(json.dumps(
            {"pid": proc.pid, "procStart": td.proc_start_time(proc.pid), "sessionId": self.CHAT,
             "cwd": "/srv/x", "kind": "interactive", "status": "idle"}))

    def continue_there(self, *args, **kw):
        import jump
        opened, old = [], jump.open_terminal
        jump.open_terminal = lambda cwd, cmd: opened.append(cmd) or True
        try:
            return remote.continue_on("lab", self.CHAT, *args, **kw), opened
        finally:
            jump.open_terminal = old

    def test_the_hosts_accounts_can_share(self):
        result = remote.status("lab", tokens=False)["result"]
        self.assertTrue(result["canShare"])
        self.assertEqual(sorted(g["shareProfile"] for g in result["groups"]), [".claude", ".claude-work"])

    def test_share_then_keep_only_on_one_account(self):
        self.assertEqual(remote.share("lab", self.CHAT), (True, "Chat shared: it's now on main, work."))
        self.assertEqual(self.calls()[-1], ["lab", f"{remote.PYTHON} --remote --share {self.CHAT}"])
        self.assertTrue(os.path.samefile(self.there, self.chat))
        self.assertTrue(os.path.samefile(self.store / f"{self.CHAT}.jsonl", self.chat))
        shared = [c for g in remote.status("lab", tokens=False)["result"]["groups"] for c in g["recent"]]
        self.assertTrue(shared and all(c["shared"] for c in shared))
        self.assertEqual(remote.unshare("lab", self.CHAT, ".claude"),
                         (True, "This chat is now a normal chat of main again. Removed from work."))
        self.assertEqual(self.calls()[-1], ["lab", f"{remote.PYTHON} --remote --unshare {self.CHAT} --profile .claude"])
        self.assertFalse(os.path.lexists(self.there))
        self.assertFalse(self.store.exists())
        self.assertEqual(os.stat(self.chat).st_nlink, 1)

    def test_continue_on_another_account_there(self):
        (ok, message, command), opened = self.continue_there(".claude-work")
        self.assertEqual((ok, message), (True, "Opened a terminal on lab"))
        self.assertEqual(self.calls()[0], ["lab", f"{remote.PYTHON} --remote --continue {self.CHAT} --profile .claude-work"])
        self.assertTrue(os.path.samefile(self.there, self.chat))  # shared with work only
        self.assertTrue(command.startswith("cd /srv/x 2>/dev/null; "), command)
        self.assertTrue(command.endswith(f"CLAUDE_CONFIG_DIR={self.work.resolve()} {self.claude} --resume {self.CHAT}"),
                        command)
        (ssh_line,) = opened
        self.assertEqual(shlex.split(ssh_line)[-3:], ["-t", "lab", remote.posix(command)])

    def test_continue_can_hand_back_the_command(self):
        out = io.StringIO()
        with contextlib.redirect_stdout(out):
            remote.main(["--continue", "lab", self.CHAT, ".claude-work", "--print-command"])
        answer = json.loads(out.getvalue())
        self.assertEqual((answer["ok"], answer["message"]), (True, "Continuing it on work"))
        self.assertTrue(answer["command"].endswith(f"--resume {self.CHAT}"))
        self.assertTrue(os.path.samefile(self.there, self.chat))

    def test_refused_while_a_session_has_it_open(self):
        self.open_in_a_session()
        ok, message = remote.share("lab", self.CHAT)
        self.assertFalse(ok)
        self.assertIn("It's open on main", message)
        (ok, message, command), opened = self.continue_there(".claude-work")
        self.assertEqual((ok, command, opened), (False, None, []))
        self.assertIn("It's open on main", message)
        self.assertFalse(os.path.lexists(self.there))
        self.assertFalse(self.store.exists())

    def test_errors_come_back(self):
        self.assertEqual(remote.unshare("lab", self.CHAT, ".claude-nope"), (False, "No Claude profile called .claude-nope"))
        self.assertEqual(remote.unshare("lab", self.CHAT, ".claude"), (False, "This chat isn't shared"))
        self.mode("denied")
        ok, message = remote.share("lab", self.CHAT)
        self.assertFalse(ok)
        self.assertIn("refused the login", message)

    def lose_the_answer(self):
        self.mode("lost")
        with contextlib.suppress(FileNotFoundError):
            os.unlink(f"{self.log}.lost")

    def test_an_answer_lost_on_the_way_is_asked_for_again(self):
        # (it's done there, and only its answer is lost: it was shown as a failure)
        self.lose_the_answer()
        ok, message = remote.share("lab", self.CHAT)
        self.assertTrue(ok, message)
        self.assertEqual([c[1].split(" --remote ")[1] for c in self.calls()[-2:]], [f"--share {self.CHAT}", f"--share {self.CHAT} --again"])
        self.assertTrue(os.path.samefile(self.there, self.chat))
        self.lose_the_answer()
        self.assertEqual(remote.unshare("lab", self.CHAT, ".claude"), (True, "This chat is only on main now."))
        self.assertFalse(os.path.lexists(self.there))
        self.lose_the_answer()
        (ok, _message, command), opened = self.continue_there(".claude-work")
        self.assertTrue(ok and command.endswith(f"--resume {self.CHAT}"), command)
        self.assertEqual(len(opened), 1)
        self.lose_the_answer()
        gone = remote.delete("lab", "chat", self.CHAT)
        self.assertEqual((gone["ok"], gone["message"]), (True, "Moved to the Trash"))
        self.assertFalse(os.path.lexists(self.there) or os.path.lexists(self.chat))
        # what the host refuses it refuses again
        self.lose_the_answer()
        self.assertEqual(remote.unshare("lab", self.CHAT, ".claude-nope"), (False, "No Claude profile called .claude-nope"))

    def test_a_join_whose_answer_is_lost_is_done_when_one_copy_is_left(self):
        # (the second time there's nothing left to join: that was said as a failure)
        def line(n):
            return json.dumps({"type": "user", "uuid": f"0000000{n}", "sessionId": self.CHAT, "cwd": "/srv/x",
                               "timestamp": f"2026-01-20T10:00:0{n}.000Z", "message": {"role": "user", "content": f"hi {n}"}}) + "\n"

        os.makedirs(os.path.dirname(self.there), exist_ok=True)
        Path(self.there).write_text(line(1))
        Path(self.chat).write_text(line(1) + line(2))
        self.lose_the_answer()
        ok, message = remote.join_copies("lab", self.CHAT)
        self.assertTrue(os.path.samefile(self.there, self.chat))
        self.assertEqual([c[1].split(" --remote ")[1] for c in self.calls()[-2:]], [f"--join {self.CHAT}", f"--join {self.CHAT} --again"])
        self.assertEqual((ok, message), (True, "The copies of this chat are one now."))
        # asked for the first time, with nothing to join: said as before
        self.mode("")
        self.assertEqual(remote.join_copies("lab", self.CHAT), (False, "There's only one copy of this chat"))
        # a chat of one account alone was never joined, asked again or not
        os.unlink(self.there)
        self.lose_the_answer()
        self.assertEqual(remote.join_copies("lab", self.CHAT), (False, "There's only one copy of this chat"))

    def test_no_answer_at_all_says_it_may_be_done(self):
        self.mode("gone")
        ok, message = remote.share("lab", self.CHAT)
        self.assertEqual((ok, len(self.calls())), (False, 2))
        self.assertIn("It may be done all the same: once lab answers", message)
        # never reached: nothing was done, and it isn't asked twice
        self.mode("unreachable")
        ok, message = remote.share("lab", self.CHAT)
        self.assertEqual((ok, len(self.calls())), (False, 3))
        self.assertNotIn("may be done", message)

    def test_a_refusal_stays_one_when_the_shell_warns(self):
        # A warning on stderr used to be taken as the answer: "done"
        self.mode("warning")
        self.assertEqual(remote.unshare("lab", self.CHAT, ".claude"), (False, "This chat isn't shared"))
        self.open_in_a_session()
        ok, message = remote.share("lab", self.CHAT)
        self.assertFalse(ok)
        self.assertIn("It's open on main", message)


class HostNoiseTests(FakeSSH):
    """Whatever a host prints besides the answer can't change it."""

    def test_a_chat_that_mentions_the_marker(self):
        state = self.fake_home / ".claude/jobs/abc12345/state.json"
        job = json.loads(state.read_text())
        state.write_text(json.dumps({**job, "name": f"why {td.REMOTE_MARK} breaks"}))
        out = remote.status("lab")
        self.assertTrue(out["ok"], out)
        (row,) = out["result"]["groups"][0]["sessions"]
        self.assertEqual(row["name"], f"why {td.REMOTE_MARK} breaks")

    def test_a_greeting_that_isnt_utf8(self):
        self.mode("latin1")
        out = remote.status("lab")
        self.assertTrue(out["ok"], out)

    def test_warnings_on_stderr(self):
        self.mode("warning")
        self.assertEqual(remote.dismiss("lab", "abc12345"), (True, "Hid this chat"))
        self.assertEqual(remote.run("lab", "echo hello"), (True, "hello"))
        ok, message = remote.end("lab", "not-there")
        self.assertFalse(ok)
        self.assertNotIn("setlocale", message)

    def test_commands_run_in_sh_whatever_the_login_shell(self):
        remote.run("lab", "echo hi")
        ((host, raw),) = self.raw_calls()
        self.assertEqual(shlex.split(raw)[:2], ["sh", "-c"])

    def test_the_hosts_own_remote_command_and_forwards_are_left_out(self):
        for opts in (remote.ssh_options(), remote.ssh_options(batch=False)):
            self.assertIn("RemoteCommand=none", opts)
            self.assertIn("ClearAllForwardings=yes", opts)

    def test_sigterm_ends_its_ssh_too(self):
        pidfile = Path(self.tmp.name) / "ssh.pid"
        self.mode("slow")
        proc = subprocess.Popen([sys.executable, "-I", str(CODE / "remote.py"), "--status", "lab"],
                                env={**os.environ, "FAKE_SSH_PIDFILE": str(pidfile)},
                                stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        for _ in range(100):
            if pidfile.exists() and pidfile.read_text().strip():
                break
            time.sleep(0.05)
        ssh_pid = int(pidfile.read_text())
        proc.terminate()
        self.assertEqual(proc.wait(timeout=10), 143)
        with self.assertRaises(ProcessLookupError):
            os.kill(ssh_pid, 0)

class PackedAnswerTests(FakeSSH):
    """(2026-11-22) A chat on an SSH host took 9.6 s to open: its answer,
    1.12 MB of JSON, came back as it was, at 150-300 KB/s. A host's answer
    (from the marker on) comes back compressed, and is put back in place
    here; what it prints before it stays as it was, and a plain answer (an
    older copy's, python3 3.6's message) reads as it did."""

    # (a big answer, made there: a chat's items)
    BIG = ("import json, sys\n"
           "answer = {'ok': True, 'message': '', 'items': [{'kind': 'claude', 'key': 'k%d' % i,\n"
           "          'text': 'The parser reads line %d of the config and checks its schema. ' % i * 3} for i in range(4000)]}\n")

    def script(self, answer_code, before="", after=""):
        return (remote.PYTHON_CHECK + answer_code + "sys.stdout.write(%r)\n" % before
                + "sys.stdout.write('\\n%s ' + json.dumps(answer) + '\\n')\n" % td.REMOTE_MARK
                + "sys.stdout.write(%r)\n" % after)

    def recorded(self):
        """run_capped, with what went each way: [{"up", "down", "stdin", "stdout"}]."""
        seen, real = [], remote.run_capped

        def capped(line, stdin=None, timeout=remote.RUN_TIMEOUT, binary=False):
            r = real(line, stdin, timeout, binary)
            out = r.stdout if isinstance(r.stdout, bytes) else r.stdout.encode()
            seen.append({"up": len(stdin or b""), "down": len(out), "stdin": stdin, "stdout": out})
            return r
        return seen, mock.patch.object(remote, "run_capped", side_effect=capped)

    def plain(self, script):
        """What the script prints run as it is (python3 here, no packing)."""
        return subprocess.run([sys.executable, "-I", "-c", script], capture_output=True, text=True).stdout

    def test_a_big_answer_comes_back_compressed(self):
        script = self.script(self.BIG)
        plain = self.plain(script)
        seen, recording = self.recorded()
        with recording:
            r = remote.run_script("lab", ["--remote"], script)
        self.assertTrue(r.stdout == plain, "put back as it was")   # (booleans: ~700 KB each)
        answer = remote.answer_after_mark(r.stdout)
        self.assertEqual((answer["ok"], len(answer["items"]), answer["items"][7]["key"]), (True, 4000, "k7"))
        (call,) = seen
        self.assertTrue(("\n" + remote.PACKED_MARK + " ").encode() in call["stdout"])
        self.assertLess(call["down"], len(plain.encode()) // 4, "compressed")

    def test_what_it_prints_besides_stays_as_it_was(self):
        # (a login's greeting before, the script's own lines before and after the answer)
        self.mode("noisy")
        script = self.script(self.BIG, before="Started.\n\n@@talpy-den")
        r = remote.run_script("lab", ["--remote"], script)
        self.assertTrue(r.stdout == "Welcome to the cluster! Quota: 80%\n" + self.plain(script))
        self.assertEqual(remote.answer_after_mark(r.stdout)["items"][0]["key"], "k0")
        script = self.script(self.BIG, after="and a line after it\n")
        self.assertTrue(remote.run_script("lab", ["--remote"], script).stdout
                        == "Welcome to the cluster! Quota: 80%\n" + self.plain(script))

    def test_a_small_answer_goes_as_it_is(self):
        # (an "unchanged?" check's answer, 47 bytes: compressed it would grow)
        script = self.script("import json, sys\nanswer = {'ok': True, 'unchanged': True}\n")
        seen, recording = self.recorded()
        with recording:
            r = remote.run_script("lab", ["--remote"], script)
        self.assertEqual(r.stdout, self.plain(script))   # (47 bytes)
        self.assertNotIn(remote.PACKED_MARK.encode(), seen[0]["stdout"])

    def test_a_plain_answer_still_reads(self):
        # (an older copy's on its way, a stand-in's: as it was)
        plain = b"Welcome\n\n" + td.REMOTE_MARK.encode() + b' {"ok": true, "message": "Hid it"}\n'
        with mock.patch.object(remote, "run_capped", return_value=subprocess.CompletedProcess([], 0, plain, b"")):
            self.assertEqual(remote.host_answer("lab", ["--dismiss", "abc12345"]), {"ok": True, "message": "Hid it"})
        self.assertEqual(remote.inflated(plain), plain)
        # python3 3.6 there: its message, before anything is packed, reads as before
        sent = zlib.decompress(remote.sent_script(remote.host_script(), ["--remote"])[0]).decode()
        out = subprocess.run([sys.executable, *shlex.split(remote.python_there(["--remote"]))[1:]], capture_output=True,
                             input=remote.packed("import sys; sys.version_info = (3, 6, 8, 'final', 0)\n" + sent))
        self.assertEqual(remote.answer_after_mark(remote.text_of(subprocess.CompletedProcess([], 0, out.stdout, out.stderr)).stdout)
                         ["error"], "python3 there is 3.6; Talpy Den needs 3.7 or newer")
        self.assertNotIn(remote.PACKED_MARK.encode(), out.stdout)

    def test_a_packed_answer_that_isnt_whole_isnt_read(self):
        blob = zlib.compress(td.REMOTE_MARK.encode() + b' {"ok": true}\n')
        for cut in (blob[:-3], blob[:5]):
            out = b"\n" + remote.PACKED_MARK.encode() + b" %d\n" % len(blob) + cut
            with mock.patch.object(remote, "run_capped", return_value=subprocess.CompletedProcess([], 0, out, b"")):
                self.assertEqual(remote.host_answer("lab", ["--dismiss", "abc12345"]),
                                 {"ok": False, "message": "lab sent an answer Talpy Den can't read."})

    def test_one_too_big_once_unpacked_is_too_much(self):
        # (a few KB that unpack to more than ANSWER_MAX: read only that far)
        blob = zlib.compress(td.REMOTE_MARK.encode() + b" " + b"x" * (3 << 20))
        out = b"\n" + remote.PACKED_MARK.encode() + b" %d\n" % len(blob) + blob
        with mock.patch.object(remote, "run_capped", return_value=subprocess.CompletedProcess([], 0, out, b"")), \
                mock.patch.object(remote, "ANSWER_MAX", 1 << 20):
            answer = remote.host_answer("lab", ["--dismiss", "abc12345"])
        self.assertEqual(answer["message"], "lab sent too much (over 1 MB): Talpy Den stopped reading it.")

    def test_every_script_a_host_runs_answers_packed(self):
        # (the shared path: the status, Talpy Chat's reads and sends, sharing, accounts, a subagent's run, the watcher)
        seen, recording = self.recorded()
        with recording:
            remote.status("lab", tokens=False)
            remote.host_answer("lab", ["--conversation", "abc12345"], name="pane.py", also=("made.py",))
            remote.host_answer("lab", ["--list"], name="accounts.py")
            remote.agent_run("lab", "abc12345", "nope", open_it=False)
            remote.watch("lab", "a1b2c3d4e5f6", 1)
        self.assertEqual(len(seen), 5)
        for call in seen:
            sent = (remote.lzma.decompress if call["stdin"].startswith(remote.XZ_MAGIC) else zlib.decompress)(call["stdin"]).decode()
            self.assertTrue(sent.startswith(remote.PYTHON_CHECK), sent[:80])   # (still first)
            self.assertTrue(remote.ANSWER_PACKER in sent)

    def test_a_forked_helper_doesnt_answer_twice(self):
        # (talpy_den.in_background: a process of its own once the answer is out, gone with os._exit)
        code = (self.BIG + "import os\nsys.stdout.write('\\n%s ' + json.dumps(answer) + '\\n')\n" % td.REMOTE_MARK
                + "if os.fork() == 0:\n    os._exit(0)\nos.wait()\n")
        r = remote.run_script("lab", ["--remote"], remote.PYTHON_CHECK + code)
        self.assertEqual(r.stdout.count(td.REMOTE_MARK), 1)
        self.assertEqual(len(remote.answer_after_mark(r.stdout)["items"]), 4000)


# A python3 built without liblzma (its _lzma missing), as the host's: runs `python3 -I -c CODE ARGS...` as it would
NO_LZMA_PYTHON = r"""#!{python} -I
import sys
sys.modules["_lzma"] = None
assert sys.argv[1:3] == ["-I", "-c"], sys.argv
code, sys.argv = sys.argv[3], ["-c"] + sys.argv[4:]
exec(compile(code, "<string>", "exec"), {{"__name__": "__main__"}})
"""


class XzProgramTests(FakeSSH):
    """(2026-11-22) The code sent with every call is most of what goes up
    now (~270 KB to read a chat): xz makes it a fifth smaller than zlib. It
    goes as xz when the host's python3 has lzma, packed once here (kept in
    the cache folder by its hash, as xz takes 0.4 s); a host without it says
    so before anything runs, and the call goes again with zlib, remembered
    here. Nothing is kept there."""

    def no_lzma_there(self):
        shim = Path(self.tmp.name) / "no-lzma"
        shim.mkdir()
        (shim / "python3").write_text(NO_LZMA_PYTHON.format(python=sys.executable))
        (shim / "python3").chmod(0o755)
        os.environ["FAKE_PATH"] = f"{shim}:{os.environ['FAKE_PATH']}"

    def recorded(self):
        return PackedAnswerTests.recorded(self)

    def test_the_code_goes_as_xz_packed_once_here(self):
        seen, recording = self.recorded()
        with recording, mock.patch.object(remote.lzma, "compress", wraps=remote.lzma.compress) as xz:
            first = remote.status("lab", tokens=False)
            again = remote.status("lab", tokens=False)
        self.assertTrue(first["ok"] and again["ok"], first)
        self.assertEqual([c["stdin"][:6] for c in seen], [b"\xfd7zXZ\x00"] * 2)
        zlibbed = len(remote.packed(remote.host_script()))
        self.assertLess(seen[1]["up"], zlibbed * 0.9, "smaller than zlib's")
        # (the script packed once, kept here by its hash; each call packs only its own head: PYTHON_CHECK, the packer)
        self.assertEqual([len(c[0][0]) > 100000 for c in xz.call_args_list], [False, True, False])   # (c[0]: .args is 3.8's)
        kept = list(remote.packed_folder().iterdir())
        self.assertEqual(len(kept), 1)
        self.assertEqual(oct(kept[0].stat().st_mode & 0o777), "0o600")
        # (a copy kept here that isn't whole is packed again, never sent)
        kept[0].write_bytes(kept[0].read_bytes()[:-100])
        self.assertTrue(remote.status("lab", tokens=False)["ok"])
        self.assertEqual(len(remote.lzma.decompress(kept[0].read_bytes())), len(remote.host_script().encode()) - len(remote.PYTHON_CHECK))

    def test_your_text_isnt_in_what_is_kept_here(self):
        # (it goes in each call's own head, on stdin: the copy kept here is the script alone, the same for every call)
        answer = remote.host_answer("lab", ["--send", "abc12345", "--text", "the secret plan", "--how", "auto", "--after-turn",
                                            "--profile", ".claude"], name="pane.py")
        self.assertTrue(answer["ok"], answer)
        self.assertEqual(td.load_queue(self.fake_home / ".cache/talpy-den")[0]["prompt"], "the secret plan")
        folder = remote.packed_folder()
        self.assertEqual(oct(folder.stat().st_mode & 0o777), "0o700")
        for kept in folder.iterdir():
            self.assertFalse(b"the secret plan" in remote.lzma.decompress(kept.read_bytes()), kept.name)
        self.assertNotIn("secret", self.calls()[-1][1])

    def test_a_host_without_lzma_says_so_and_gets_zlib(self):
        self.no_lzma_there()
        seen, recording = self.recorded()
        with recording:
            answer = remote.host_answer("lab", ["--send", "abc12345", "--text", "go on", "--how", "auto", "--after-turn",
                                                "--profile", ".claude"], name="pane.py")
        self.assertTrue(answer["ok"], answer)
        self.assertEqual([c["stdin"][:6] == b"\xfd7zXZ\x00" for c in seen], [True, False], "xz, then zlib")
        self.assertEqual(len(td.load_queue(self.fake_home / ".cache/talpy-den")), 1, "sent once")
        # (remembered here: the next call goes with zlib at once)
        with recording:
            self.assertTrue(remote.status("lab", tokens=False)["ok"])
        self.assertEqual([c["stdin"][:6] == b"\xfd7zXZ\x00" for c in seen], [True, False, False])

    def test_a_call_that_may_have_run_isnt_sent_again(self):
        # (only python3's own word that it has no lzma, said before anything ran, sends it again)
        seen, recording = self.recorded()
        for mode in ("unreachable", "slow"):
            self.mode(mode)
            with recording, mock.patch.object(remote, "RUN_TIMEOUT", 1):
                answer = remote.host_answer("lab", ["--send", "abc12345", "--text", "go on", "--profile", ".claude"],
                                            name="pane.py", timeout=1)
            self.assertFalse(answer["ok"], mode)
        self.assertEqual(len(seen), 1, "unreachable: once")   # (the slow one: TimeoutExpired, nothing recorded, once)
        self.assertEqual(len(self.calls()), 2)
        self.mode("")
        failing = remote.PYTHON_CHECK + "import sys\nsys.stderr.write('%s\\n')\nsys.exit(1)\n" % remote.NO_LZMA
        r = remote.run_script("lab", ["--remote"], failing)
        self.assertEqual((r.returncode, len(self.calls())), (1, 3), "a script's own words aren't python3's")

    def test_a_host_whose_lzma_is_there_but_broken_says_so_too(self):
        # (_lzma there whose liblzma.so is missing: found, then its import fails, before anything ran)
        shim = Path(self.tmp.name) / "broken-lzma"
        (shim / "mods").mkdir(parents=True)
        (shim / "mods/_lzma.py").write_text("raise ImportError('liblzma.so.5: cannot open shared object file')\n")
        (shim / "python3").write_text(NO_LZMA_PYTHON.format(python=sys.executable).replace(
            'sys.modules["_lzma"] = None', "sys.path.insert(0, %r)" % str(shim / "mods")))
        (shim / "python3").chmod(0o755)
        os.environ["FAKE_PATH"] = f"{shim}:{os.environ['FAKE_PATH']}"
        seen, recording = self.recorded()
        with recording:
            self.assertTrue(remote.status("lab", tokens=False)["ok"])
        self.assertEqual([c["stdin"][:6] == b"\xfd7zXZ\x00" for c in seen], [True, False], "xz, then zlib")

    def test_a_copy_kept_here_is_never_unpacked_past_its_size(self):
        # (one that unpacks to far more, a bomb, was unpacked whole to be checked)
        body = remote.host_script()[len(remote.PYTHON_CHECK):]
        key = __import__("hashlib").sha256(body.encode()).hexdigest()
        folder = remote.packed_folder()
        folder.mkdir(parents=True)
        (folder / (key + ".xz")).write_bytes(remote.lzma.compress(b"\0" * (64 << 20)))
        with mock.patch.object(remote.lzma, "decompress", side_effect=AssertionError("unpacked without a bound")):
            blob = remote.xz_program(body)
        self.assertTrue(remote.lzma.LZMADecompressor().decompress(blob) == body.encode())
        self.assertTrue((folder / (key + ".xz")).read_bytes() == blob, "packed again")

    def test_a_copy_kept_here_with_more_after_it_is_never_sent(self):
        # (python3 on a host reads every xz stream it gets: one put after the script's would have run there)
        body = remote.host_script()[len(remote.PYTHON_CHECK):]
        blob = remote.xz_program(body)
        kept = remote.packed_folder() / (__import__("hashlib").sha256(body.encode()).hexdigest() + ".xz")
        for more in (remote.lzma.compress(b"\nopen('ran', 'w')\n"), b"\0\0\0\0"):
            kept.write_bytes(blob + more)
            self.assertTrue(remote.xz_program(body) == blob, "packed again")
            self.assertTrue(kept.read_bytes() == blob)

    def test_nothing_in_the_cache_is_sent_to_a_host(self):
        # (~/.cache is sometimes given to other programs, a container say: what's packed there isn't ours to run)
        self.assertEqual(remote.packed_folder().parent, td.state_dir(td.cache_dir(Path.home())))
        self.assertTrue(remote.status("lab", tokens=False)["ok"])
        self.assertFalse((td.cache_dir(Path.home()) / "packed").exists())

    def test_the_command_line_takes_zlib_and_xz(self):
        command = [sys.executable, *shlex.split(remote.python_there(["--remote", "it's"]))[1:]]
        script = "import sys\nprint(__name__, sys.argv[1:])\n"
        for stdin in (remote.packed(script), remote.lzma.compress(script.encode()),
                      remote.lzma.compress(b"import sys\n") + remote.lzma.compress(b"print(__name__, sys.argv[1:])\n")):
            r = subprocess.run(command, input=stdin, capture_output=True)
            self.assertEqual(r.stdout.decode(), "__main__ ['--remote', \"it's\"]\n", r.stderr)


class AccountTests(FakeSSH):
    """The host's Claude accounts: accounts.py runs there, sent with
    talpy_den.py like sharing.py; a login opens a terminal here (ssh -t)."""

    def setUp(self):
        super().setUp()
        self.claude = self.fake_home / ".local/bin/claude"
        self.claude.parent.mkdir(parents=True)
        self.claude.write_text("#!/bin/sh\necho \"Successfully logged out.\"\n")
        self.claude.chmod(0o755)

    def run_main(self, *args):
        out = io.StringIO()
        with contextlib.redirect_stdout(out):
            remote.main(list(args))
        return json.loads(out.getvalue())

    def opening(self, *args):
        import jump
        opened, old = [], jump.open_terminal
        jump.open_terminal = lambda cwd, cmd: opened.append(cmd) or True
        try:
            return self.run_main("--accounts", "lab", *args), opened
        finally:
            jump.open_terminal = old

    def test_the_hosts_accounts(self):
        answer = self.run_main("--accounts", "lab", "--list")
        self.assertTrue(answer["ok"], answer)
        self.assertEqual([a["key"] for a in answer["accounts"]], [".claude"])
        self.assertEqual(self.calls()[-1], ["lab", remote.PYTHON + " --remote --list"])

    def test_add_one_and_log_in_here_over_ssh(self):
        answer, opened = self.opening("--add", "side", "--command")
        self.assertTrue(answer["ok"], answer)
        side = self.fake_home / ".claude-side"
        self.assertEqual((side / ".profile-name").read_text(), "side\n")
        self.assertTrue((self.fake_home / ".local/bin/claude-side").exists())
        (line,) = opened  # a terminal here, running Claude's login there
        words = shlex.split(line)
        self.assertEqual(words[0], "ssh")
        self.assertEqual(words[-2], "lab")
        self.assertIn(f"CLAUDE_CONFIG_DIR={side} {self.claude} auth login", words[-1])
        self.assertIn("paste the code", words[-1])
        self.assertNotIn("command", answer)

    def test_the_login_command_for_a_terminal_of_your_own(self):
        answer, opened = self.opening("--login", ".claude", "--print-command")
        self.assertEqual(opened, [])
        self.assertTrue(answer["command"].endswith(f"env -u CLAUDE_CONFIG_DIR {self.claude} auth login"), answer)
        self.assertEqual(self.calls()[-1], ["lab", remote.PYTHON + " --remote --login .claude"])

    def test_default_and_remove_there(self):
        main = self.fake_home / ".claude"
        os.rename(main, self.fake_home / ".claude-main")
        os.symlink(".claude-main", main)
        (self.fake_home / ".claude-work/projects").mkdir(parents=True)
        (self.fake_home / ".claude-work/.profile-name").write_text("work")
        answer = self.run_main("--accounts", "lab", "--default", ".claude-work")
        self.assertTrue(answer["ok"], answer)
        self.assertEqual(os.readlink(main), ".claude-work")  # the host's link, as it was written (relative)
        answer = self.run_main("--accounts", "lab", "--remove", ".claude-main")
        self.assertTrue(answer["ok"], answer)
        self.assertTrue((self.fake_home / ".local/share/Trash/files/.claude-main/jobs").is_dir())

    def test_default_on_a_host_with_vscode(self):
        # the host's VS Code server gives Claude Code there its account: Make
        # Default changes that entry (comments kept) and the host's ~/.claude link
        main = self.fake_home / ".claude"
        os.rename(main, self.fake_home / ".claude-main")
        os.symlink(self.fake_home / ".claude-main", main)
        (self.fake_home / ".claude-work/projects").mkdir(parents=True)
        (self.fake_home / ".claude-work/.profile-name").write_text("work")
        settings = self.fake_home / ".vscode-server/data/Machine/settings.json"
        settings.parent.mkdir(parents=True)
        settings.write_text('{\n    // the host\'s own\n    "claudeCode.environmentVariables": [\n'
                            f'        {{"name": "CLAUDE_CONFIG_DIR", "value": "{self.fake_home / ".claude-main"}"}}\n    ]\n}}\n')
        status = remote.status("lab", tokens=False)["result"]
        self.assertEqual([(g["name"], g["defaultHere"]) for g in status["groups"]][0], ("main", True))
        listed = self.run_main("--accounts", "lab", "--list")
        self.assertTrue(listed["canDefault"])
        self.assertTrue(next(a for a in listed["accounts"] if a["key"] == ".claude-main")["default"])
        answer = self.run_main("--accounts", "lab", "--default", ".claude-work")
        self.assertTrue(answer["ok"], answer)
        self.assertEqual(os.readlink(main), str(self.fake_home / ".claude-work"))
        text = settings.read_text()
        self.assertIn("// the host's own", text)
        self.assertEqual(td.jsonc(text)["claudeCode.environmentVariables"],
                         [{"name": "CLAUDE_CONFIG_DIR", "value": str(main)}])  # the link's name: it leads there now
        self.assertEqual(answer["configDir"], str(main))
        status = remote.status("lab", tokens=False)["result"]
        self.assertEqual([(g["name"], g["defaultHere"]) for g in status["groups"]][0], ("work", True))

    def test_only_accounts_actions(self):
        self.assertFalse(self.run_main("--accounts", "lab", "--status")["ok"])



class HostTaskTests(TwoAccountHost):
    """Finding chats, starting tasks and plans on a host (talpy_den.py and
    sharing.py there, sent over the connection)."""

    def setUp(self):
        super().setUp()
        self.plan = self.fake_home / ".claude/plans/calm-red-owl.md"
        self.plan.parent.mkdir(parents=True)
        self.plan.write_text("# Calm plan\n\n1. Do it\n")
        self.folder = self.fake_home / "srv-app"
        self.folder.mkdir()
        (self.fake_home / ".claude/.claude.json").write_text(json.dumps({
            "oauthAccount": {"accountUuid": "r", "organizationType": "claude_max", "displayName": "Remote Me"},
            "projects": {str(self.folder): {"hasTrustDialogAccepted": True}}}))
        self.claude.write_text("#!/bin/sh\nprintf '%s\\n' \"$@\" > \"$HOME/claude-args\"\necho 'Started 1a2b3c4d'\n")

    def test_find_there(self):
        answer = remote.find("lab", "/srv/x")
        self.assertTrue(answer["ok"], answer)
        (found,) = answer["results"]
        self.assertEqual(found["sessionId"], self.CHAT)
        self.assertIn(f"--resume {self.CHAT}", found["openCommand"])
        # (the words you search for on stdin, not in the host's process list: remote.with_texts)
        self.assertEqual(self.calls()[-1], ["lab", remote.PYTHON + " --remote"])

    def test_find_in_claudes_replies_there(self):
        with open(self.chat, "a") as f:
            f.write(json.dumps({"type": "assistant", "cwd": "/srv/x", "sessionId": self.CHAT,
                                "message": {"role": "assistant", "content": [{"type": "text", "text": "The flaky gizmo is fixed."}]}}) + "\n")
        answer = remote.find_replies("lab", "gizmo flaky")
        self.assertTrue(answer["ok"], answer)
        (found,) = answer["results"]
        self.assertEqual((found["sessionId"], found["inReplies"]), (self.CHAT, True))
        self.assertIn("flaky gizmo", found["match"])
        self.assertIn(f"--resume {self.CHAT}", found["openCommand"])
        self.assertNotIn("gizmo", self.calls()[-1][1])
        self.assertEqual(remote.find_replies("lab", "nothing like this")["results"], [])
        # "-": the words on stdin here too, for both searches
        for action in ("--find", "--find-replies"):
            out = io.StringIO()
            with contextlib.redirect_stdout(out), mock.patch.object(remote.sys, "stdin", io.StringIO("gizmo flaky\n")):
                remote.main([action, "lab", "-"])
            answer = json.loads(out.getvalue())
            self.assertEqual(([c["sessionId"] for c in answer["results"]], self.calls()[-1][1].count("gizmo")), ([self.CHAT] if action == "--find-replies" else [], 0), action)

    def test_a_task_in_the_background_there(self):
        answer = remote.task("lab", ".claude", str(self.folder), "fix it", "calm-red-owl", ".claude", background=True)
        self.assertEqual((answer["ok"], answer["id"]), (True, "1a2b3c4d"), answer)
        args = (self.fake_home / "claude-args").read_text()
        self.assertNotIn("fix it", self.calls()[-1][1])  # (on stdin: remote.with_texts)
        self.assertTrue(args.startswith("--bg\nfix it\n\nThe plan (saved as ~/.claude/plans/calm-red-owl.md):"), args)
        # not where Claude doesn't trust the folder (its home, here)
        answer = remote.task("lab", ".claude", "~", "fix it", background=True)
        self.assertFalse(answer["ok"])
        self.assertIn("doesn't trust your home folder", answer["message"])

    def test_a_task_in_a_terminal_here(self):
        import jump
        opened, old = [], jump.open_terminal
        jump.open_terminal = lambda cwd, cmd: opened.append(cmd) or True
        try:
            answer = remote.task("lab", ".claude-work", str(self.folder), "write tests")
        finally:
            jump.open_terminal = old
        self.assertTrue(answer["ok"], answer)
        (ssh_line,) = opened
        command = shlex.split(ssh_line)[-1]
        self.assertEqual(shlex.split(unwrapped(command))[-1], "write tests")
        out = io.StringIO()
        with contextlib.redirect_stdout(out):
            with mock.patch("sys.stdin", io.StringIO('{"--prompt": "go"}')):
                remote.main(["--task", "lab", ".claude", str(self.folder), "--print-command", "--stdin-texts"])
        # (one word: with a space in front, so it isn't one of claude's commands)
        self.assertTrue(json.loads(out.getvalue())["command"].endswith(" ' go'"))

    def test_a_picture_goes_there_for_a_task_that_opens_it(self):
        here = td.images_dir(Path.home()) / "20261026-101500.png"
        here.parent.mkdir(parents=True)
        here.write_bytes(b"\x89PNG\r\n\x1a\n\x00\xff a picture")
        answer = remote.put_image("lab", str(here))
        there = self.fake_home / ".cache/talpy-den/images"
        self.assertEqual(answer, {"ok": True, "message": "", "path": str(there / here.name), "local": str(here)})
        self.assertEqual((there / here.name).read_bytes(), here.read_bytes())
        self.assertEqual((oct(there.stat().st_mode & 0o777), oct((there / here.name).stat().st_mode & 0o777)),
                         ("0o700", "0o600"))
        # another one of that name there (from another computer) stays
        out = io.StringIO()
        with contextlib.redirect_stdout(out):
            remote.main(["--put-image", "lab", str(here)])
        self.assertEqual(json.loads(out.getvalue())["path"], str(there / "20261026-101500-h2.png"))
        # (what it says goes into your message: the copy's own path, no other words)
        for said in ("/x/20261026-101500.png\u202e", "/x/other.png", "x/20261026-101500.png", ["/x/20261026-101500.png"], None):
            with mock.patch.object(remote, "answer_after_mark", return_value={"ok": True, "path": said}):
                self.assertEqual(remote.put_image("lab", str(here)), {"ok": False, "message": "lab sent an answer Talpy Den can't read."})
        # only pictures pasted into a task
        for other in (self.plan, here.parent / "notes.txt"):
            self.assertEqual(remote.put_image("lab", str(other)),
                             {"ok": False, "message": "That isn't a picture pasted into a task"})
        self.mode("denied")
        self.assertFalse(remote.put_image("lab", str(here))["ok"])
        self.mode("")
        # the task naming it there: Claude there may open that folder
        answer = remote.task("lab", ".claude", str(self.folder), f"What's wrong? [Image: {there / here.name}]",
                             background=True)
        self.assertTrue(answer["ok"], answer)
        args = (self.fake_home / "claude-args").read_text().splitlines()
        self.assertEqual(args[:2], ["--bg", f"--allowedTools=Read(/{there}/**)"])

    def test_a_plan_comes_here_and_is_shared_there(self):
        import jump
        opened, old = [], jump.open_markdown
        jump.open_markdown = lambda path, home=None: opened.append(path) or (True, "")
        try:
            ok, message, path = remote.open_plan("lab", "calm-red-owl", ".claude")
        finally:
            jump.open_markdown = old
        self.assertEqual((ok, message), (True, "Opened the plan Calm plan from lab (a copy)"))
        self.assertEqual(Path(path).read_text(), "# Calm plan\n\n1. Do it\n")
        self.assertEqual(opened, [Path(path)])
        self.assertEqual(remote.plan_sharing("lab", "calm-red-owl", ".claude", True),
                         (True, "Plan shared: it's on main, work now."))
        self.assertTrue(os.path.samefile(self.plan, self.work / "plans/calm-red-owl.md"))
        self.assertEqual(remote.plan_sharing("lab", "calm-red-owl", ".claude-work", False),
                         (True, "The plan is only on work now. Removed from main."))
        self.assertFalse(self.plan.exists())

    def test_a_plan_moves_into_its_project_there(self):
        chat = "dddddddd-1111-2222-3333-444444444444"
        transcript = self.fake_home / ".claude/projects/-srv-app" / f"{chat}.jsonl"
        transcript.parent.mkdir(parents=True)
        transcript.write_text(json.dumps({"type": "user", "cwd": str(self.folder), "sessionId": chat, "slug": "calm-red-owl",
                                          "message": {"role": "user", "content": "plan it"}}) + "\n")
        os.utime(self.plan, (time.time() - 600, time.time() - 600))
        here = Path(os.environ["XDG_CACHE_HOME"]) / "talpy-den"
        td.change_stars(here, "plans", "calm-red-owl", "lab")   # (an SSH host's stars are kept here)
        (self.folder / ".claude/plans").mkdir(parents=True)
        (self.folder / ".claude/plans/calm-red-owl.md").write_text("# Another plan\n")
        # (older than the account's: else it's the plan, the account's an old copy: td.project_wins)
        os.utime(self.folder / ".claude/plans/calm-red-owl.md", (time.time() - 1200, time.time() - 1200))
        asked = remote.move_plan("lab", "calm-red-owl", ".claude", describe=True)
        self.assertTrue(asked["ok"], asked)
        self.assertEqual((asked["default"], asked["exists"], asked["free"], asked["setting"]),
                         (str(self.folder), True, "calm-red-owl-2", ""))
        self.assertTrue(self.plan.is_file())   # (asking moves nothing)
        moved = remote.move_plan("lab", "calm-red-owl", ".claude", if_exists="keep")
        self.assertEqual((moved["ok"], moved["slug"]), (True, "calm-red-owl-2"), moved)
        self.assertFalse(self.plan.exists())
        self.assertEqual((self.folder / ".claude/plans/calm-red-owl-2.md").read_text(), "# Calm plan\n\n1. Do it\n")
        self.assertEqual(json.loads((self.folder / ".claude/settings.local.json").read_text()),
                         {"plansDirectory": ".claude/plans"})
        self.assertIn("calm-red-owl-2", td.starred_of(td.load_stars(here), "lab")["plans"])
        self.assertEqual(self.calls()[-1][1].split(" --remote ")[1],
                         "--move-plan calm-red-owl --profile .claude --if-exists keep")
        # listed there in its project, and back again
        group = next(g for g in remote.status("lab", tokens=False)["result"]["groups"] if g["chatProfile"] == ".claude")
        self.assertEqual([(p["slug"], p["inProject"], p["cwd"]) for p in group["plans"]],
                         [("calm-red-owl-2", True, str(self.folder)), ("calm-red-owl", True, str(self.folder))])
        back = remote.move_plan("lab", "calm-red-owl-2", ".claude", back=True)
        self.assertTrue(back["ok"], back)
        self.assertTrue((self.fake_home / ".claude/plans/calm-red-owl-2.md").is_file())

    def test_a_plans_answer_lost_on_the_way_is_asked_for_again(self):
        # (done there, and only its answer lost: the star and a queued task kept the plan's old name)
        def lost(ask):
            self.mode("lost")
            with contextlib.suppress(FileNotFoundError):
                os.unlink(f"{self.log}.lost")
            answer = ask()
            self.assertEqual([c[1].endswith(" --again") for c in self.calls()[-2:]], [False, True])
            return answer
        theirs = self.work / "plans/calm-red-owl.md"
        self.assertTrue(lost(lambda: remote.plan_sharing("lab", "calm-red-owl", ".claude", True))[0])
        self.assertTrue(os.path.samefile(self.plan, theirs))
        self.assertEqual(lost(lambda: remote.plan_sharing("lab", "calm-red-owl", ".claude", False)), (True, "The plan is only on main now."))
        self.assertFalse(theirs.exists())
        here = Path(os.environ["XDG_CACHE_HOME"]) / "talpy-den"
        td.change_stars(here, "plans", "calm-red-owl", "lab")
        there = self.folder / ".claude/plans"
        there.mkdir(parents=True)
        (there / "calm-red-owl.md").write_text("# Another plan\n")
        os.utime(there / "calm-red-owl.md", (1, 1))
        move = lambda slug, **kw: lost(lambda: remote.move_plan("lab", slug, ".claude", str(self.folder) if not kw.get("back") else None, **kw))
        moved = move("calm-red-owl", if_exists="keep")
        self.assertEqual((moved["ok"], moved["slug"]), (True, "calm-red-owl-2"), moved)
        self.assertEqual((self.plan.exists(), sorted(p.name for p in there.iterdir())), (False, ["calm-red-owl-2.md", "calm-red-owl.md"]))
        self.assertIn("calm-red-owl-2", td.starred_of(td.load_stars(here), "lab")["plans"])
        back = move("calm-red-owl-2", back=True)
        self.assertEqual((back["ok"], back["message"]), (True, "Moved the plan back to main"))
        self.assertTrue((self.fake_home / ".claude/plans/calm-red-owl-2.md").is_file())
        moved = move("calm-red-owl-2")
        self.assertTrue(moved["ok"], moved)
        self.assertTrue((there / "calm-red-owl-2.md").is_file())
        # what never was, or isn't there, is refused again
        self.assertFalse(move("calm-red-fox")["ok"])

    def test_its_plans_are_listed(self):
        group = next(g for g in remote.status("lab", tokens=False)["result"]["groups"] if g["chatProfile"] == ".claude")
        (plan,) = group["plans"]
        self.assertEqual((plan["slug"], plan["title"], plan["chatId"], plan["openCommand"]),
                         ("calm-red-owl", "Calm plan", None, None))


ARGV_SSH = r'''#!/bin/bash
# Stand-in ssh that notes its whole command line; FAKE_LOGIN says how a login goes
printf '%s\n' "$(printf '%q ' "$@")" >> "$FAKE_SSH_LOG"
# whether it was started with SIGHUP ignored (bit 0 of SigIgn)
echo $(( 0x$(awk '/^SigIgn:/{print $2}' /proc/$$/status) & 1 )) > "$FAKE_SSH_LOG.hup"
if [ "$1" = -O ] || [[ " $* " == *" -O "* ]]; then exit 0; fi
[ "$FAKE_LOGIN" = ok ] && exit 0
echo "lab: Permission denied (publickey,password)." >&2
exit 255
'''


class KeepGoingThereTests(TwoAccountHost):
    """(2026-11-02) A host's chat that keeps going, end to end through the
    stand-in ssh: kept here, its status run there says how it stands
    (--kept-chats), the engine here queues its go-on from that answer, and
    the go-on resumes it there in the background."""

    def setUp(self):
        super().setUp()  # (as HostTaskTests: a folder Claude trusts there, and a claude that notes its arguments)
        self.folder = self.fake_home / "srv-app"
        self.folder.mkdir()
        (self.fake_home / ".claude/.claude.json").write_text(json.dumps({
            "oauthAccount": {"accountUuid": "r", "organizationType": "claude_max", "displayName": "Remote Me"},
            "projects": {str(self.folder): {"hasTrustDialogAccepted": True}}}))
        self.claude.write_text("#!/bin/sh\nprintf '%s\\n' \"$@\" > \"$HOME/claude-args\"\necho 'Started 1a2b3c4d'\n")

    def test_a_hosts_chat_a_limit_stopped_goes_on_there_from_here(self):
        import jump
        t = time.time() - 120
        stamp = lambda s: time.strftime("%Y-%m-%dT%H:%M:%S.000Z", time.gmtime(s))
        # (the fixture's transcript of the chat: one file, as Claude keeps it; two of one id
        # would be found in the file system's order)
        self.chat.write_text("".join(json.dumps(e) + "\n" for e in [
            {"type": "user", "timestamp": stamp(t), "cwd": str(self.folder), "sessionId": self.CHAT,
             "message": {"role": "user", "content": "fix it"}},
            {"type": "assistant", "timestamp": stamp(t + 1), "isApiErrorMessage": True, "sessionId": self.CHAT,
             "message": {"id": "err", "role": "assistant", "stop_reason": "stop_sequence",
                         "content": [{"type": "text", "text": "You've hit your session limit"}]}}]))
        cache = td.cache_dir(Path.home())
        td.keep_chat(cache, ".claude", self.CHAT, "Fix it", str(self.folder), host="lab")
        # its status there: asked how it stands, and the answer is kept here
        answer = remote.status("lab", tokens=False)
        self.assertTrue(answer["ok"], answer)
        self.assertIn(f"--kept-chats {self.CHAT}/.claude", self.calls()[-1][1])
        self.assertEqual(answer["result"]["keptTurns"][self.CHAT]["turn"]["kind"], "limit")
        # the engine here (the copy that notifies): its go-on, for lab, from that answer
        td.look_after_kept(Path.home(), cache, [], [], int(time.time() * 1000))
        (task,) = td.load_queue(cache)
        self.assertEqual((task["host"], task["chat"], task["profile"], task["folder"]), ("lab", self.CHAT, ".claude", str(self.folder)))
        # it goes on there, in the background, when its time comes
        ok, message = jump.start_queued(Path.home(), [], task["id"])
        self.assertTrue(ok, message)
        args = (self.fake_home / "claude-args").read_text().split("\n")
        self.assertEqual(args[:3], ["--bg", "--resume", self.CHAT])
        (kept,) = td.load_keep(cache)["chats"]
        self.assertIsNotNone(kept["wentOnAt"])
        self.assertEqual(td.load_queue(cache), [])

    def test_a_hosts_chat_moved_to_the_background_takes_its_star_keep_going_and_go_on_along(self):
        # (2026-11-03) its go-on under the old id got a second one beside it, and its star couldn't be taken off
        new = "9a8b7c6d-0000-4000-8000-000000000003"
        stamp = time.strftime("%Y-%m-%dT%H:%M:%S.000Z", time.gmtime(time.time() - 120))
        line = lambda sid: json.dumps({"type": "user", "uuid": "u1", "timestamp": stamp, "cwd": str(self.folder),
                                       "sessionId": sid, "session_id": self.CHAT,
                                       "message": {"role": "user", "content": "fix it"}}, separators=(",", ":")) + "\n"
        self.chat.write_text(line(self.CHAT))
        self.chat.with_name(f"{new}.jsonl").write_text(line(new))  # (Claude's copy of it, under its new id)
        cache = td.cache_dir(Path.home())
        now = int(time.time() * 1000)
        td.keep_chat(cache, ".claude", self.CHAT, "Fix it", str(self.folder), host="lab")
        td.change_stars(cache, "chats", self.CHAT, "lab")
        td.change_queue(cache, add=td.queue_entry(".claude", str(self.folder), "", now + 3600_000, host="lab",
                                                  chat=self.CHAT, name="Fix it"))
        answer = remote.status("lab", tokens=False)
        self.assertEqual(answer["result"]["moved"], {self.CHAT: new})
        self.assertEqual(td.starred_of(td.load_stars(cache), "lab")["chats"], {new})
        self.assertEqual([k["chat"] for k in td.load_keep(cache)["chats"]], [new])
        td.look_after_kept(Path.home(), cache, [], [], now)
        self.assertEqual([(t["host"], t["chat"]) for t in td.load_queue(cache)], [("lab", new)])


    def test_a_hosts_chat_moved_to_the_background_takes_its_bookmarks_along(self):
        # (kept here, as its star: the host's answer that says it moved moves them)
        new = "9a8b7c6d-0000-4000-8000-000000000003"
        stamp = time.strftime("%Y-%m-%dT%H:%M:%S.000Z", time.gmtime(time.time() - 120))
        line = lambda sid: json.dumps({"type": "user", "uuid": "u1", "timestamp": stamp, "cwd": str(self.folder),
                                       "sessionId": sid, "session_id": self.CHAT,
                                       "message": {"role": "user", "content": "fix it"}}, separators=(",", ":")) + "\n"
        self.chat.write_text(line(self.CHAT))
        self.chat.with_name(f"{new}.jsonl").write_text(line(new))  # (Claude's copy of it, under its new id)
        cache = td.cache_dir(Path.home())
        td.change_bookmark(cache, self.CHAT, "lab", "u1", True, "you", 1000, "fix it", now_ms=5000)
        td.change_bookmark(cache, new, "lab", "msg_2", True, "claude", 2000, "Fixed.", now_ms=6000)  # (one under its new id)
        td.change_bookmark(cache, self.CHAT, "", "mine", True, "claude", 1000, "this computer's chat of that id")
        answer = remote.status("lab", tokens=False)
        self.assertEqual(answer["result"]["moved"], {self.CHAT: new})
        marks, v = td.load_bookmarks(cache, new, "lab")
        self.assertEqual(([m["key"] for m in marks], v > 6000), (["u1", "msg_2"], True))
        self.assertEqual(td.load_bookmarks(cache, self.CHAT, "lab"), ([], 0))
        self.assertEqual([m["key"] for m in td.load_bookmarks(cache, self.CHAT)[0]], ["mine"])
        self.assertFalse((self.fake_home / ".cache/talpy-den/bookmarks").exists())  # (nothing of them goes there)
        # the next answer says it moved again: nothing left to move, the list stays as it is
        self.assertEqual(remote.status("lab", tokens=False)["result"]["moved"], {self.CHAT: new})
        self.assertEqual(td.load_bookmarks(cache, new, "lab"), (marks, v))


# The host's claude, for Talpy Chat there: claude --bg writes its job's record,
# and its background worker asks for a permission through the hook --settings
# names (as Claude runs a hook: sh -c, the request on its stdin), while its
# session file says it waits; what the hook answers is kept in ~/hook-said
HOST_CLAUDE = r'''#!{python}
import json, os, subprocess, sys, time
args = sys.argv[1:]
home = os.environ["HOME"]
with open(os.path.join(home, "claude-args"), "a") as f:
    f.write(json.dumps(args) + "\n")
if "--bg" not in args:
    sys.exit(0)
config = os.environ.get("CLAUDE_CONFIG_DIR") or os.path.join(home, ".claude")
job, chat = "1a2b3c4d", "1a2b3c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d"
os.makedirs(os.path.join(config, "jobs", job), exist_ok=True)
with open(os.path.join(config, "jobs", job, "state.json"), "w") as f:
    json.dump({{"sessionId": chat, "state": "working", "respawnFlags": args[1:-1]}}, f)
settings = json.loads(args[args.index("--settings") + 1]) if "--settings" in args else None
if settings and os.fork() == 0:
    os.setsid()
    null = os.open(os.devnull, os.O_RDWR)
    for fd in (0, 1, 2):
        os.dup2(null, fd)
    command = settings["hooks"]["PermissionRequest"][0]["hooks"][0]["command"]
    session = os.path.join(config, "sessions", "%d.json" % os.getpid())
    os.makedirs(os.path.dirname(session), exist_ok=True)
    with open(session, "w") as f:
        json.dump({{"pid": os.getpid(), "sessionId": chat, "cwd": os.getcwd(), "kind": "bg", "jobId": job,
                   "status": "waiting", "waitingFor": "permission prompt", "statusUpdatedAt": int(time.time() * 1000),
                   "startedAt": int(time.time() * 1000)}}, f)
    asked = json.dumps({{"session_id": chat, "tool_name": "Bash", "tool_input": {{"command": "make"}},
                        "cwd": os.getcwd(), "permission_suggestions": []}})
    r = subprocess.run(["sh", "-c", command], input=asked.encode(), stdout=subprocess.PIPE, timeout=60)
    with open(os.path.join(home, "hook-said"), "wb") as f:
        f.write(r.stdout)
    os.unlink(session)
    os._exit(0)
print("backgrounded · " + job)
'''


class TalpyChatThereTests(TwoAccountHost):
    """(2026-11-06) Talpy Chat on an SSH host, end to end through the stand-in
    ssh: a new chat started there gets the permission hook (its copy from
    the code sent on stdin), what it asks lands in the host's state folder,
    its row there carries it, and the answer from here goes back to it."""

    def setUp(self):
        super().setUp()
        self.folder = self.fake_home / "srv-app"
        self.folder.mkdir()
        (self.fake_home / ".claude/.claude.json").write_text(json.dumps({
            "oauthAccount": {"accountUuid": "r", "organizationType": "claude_max", "displayName": "Remote Me"},
            "projects": {str(self.folder): {"hasTrustDialogAccepted": True}}}))
        self.claude.write_text(HOST_CLAUDE.format(python=sys.executable))
        here = Path(self.tmp.name) / "local-home"
        here.mkdir()
        homed = mock.patch.object(td.Path, "home", return_value=here)
        homed.start()
        self.addCleanup(homed.stop)
        self.saved.setdefault("XDG_DATA_HOME", os.environ.get("XDG_DATA_HOME"))   # (tearDown puts it back)
        os.environ["XDG_DATA_HOME"] = str(here / ".local/share")
        import pane
        self.pane = pane

    def cli(self, *args):
        out = io.StringIO()
        with contextlib.redirect_stdout(out):
            self.pane.main(list(args))
        return json.loads(out.getvalue())

    def test_a_chat_started_there_asks_here_and_takes_the_answer(self):
        answer = self.cli("--start", ".claude", "--cwd", str(self.folder), "--text", "Build it", "--model", "haiku",
                          "--host", "lab")
        self.assertEqual((answer["ok"], answer["chat"], answer["hooked"]),
                         (True, "1a2b3c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d", True), answer)
        # (your text and the hook's code on stdin, not on the command line there)
        command = self.calls()[-1][1]
        self.assertEqual(command, remote.PYTHON + " --remote --start .claude --cwd " + str(self.folder) + " --model haiku")
        copy = self.fake_home / ".local/share/talpy-den/permission-hook.py"
        self.assertEqual(copy.read_bytes(), (CODE / "permission_hook.py").read_bytes())
        self.assertEqual(oct(copy.stat().st_mode & 0o777), "0o600")
        argv = json.loads((self.fake_home / "claude-args").read_text().splitlines()[-1])
        self.assertEqual(argv[:2], ["--bg", "--settings"])
        self.assertIn(str(copy), argv[2])
        self.assertEqual(argv[-1], "Build it")
        # what it asks: in the host's state folder, and on its row there
        asks = self.fake_home / ".local/state/talpy-den/permissions"
        # (the request itself, <id>.json: the hook writes <id>.json.tmp first, then renames it)
        requests = lambda: [n for n in os.listdir(asks) if n.endswith(".json")] if asks.is_dir() else []
        deadline = time.time() + 10
        while time.time() < deadline and not requests():
            time.sleep(0.05)
        (name,) = requests()
        rid = name[:-len(".json")]
        rows = [s for g in remote.status("lab", tokens=False)["result"]["groups"] for s in g["sessions"]]
        (row,) = [s for s in rows if s["sessionId"] == "1a2b3c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d"]
        self.assertEqual((row["permission"]["answer"], row["permission"]["request"]), ("hook", rid))
        # answered from here: the hook there allows it
        self.assertEqual(self.cli("--answer", rid, "--decision", "allow", "--host", "lab"),
                         {"ok": True, "message": "Allowed"})
        said = self.fake_home / "hook-said"
        deadline = time.time() + 10
        while time.time() < deadline and not said.exists():
            time.sleep(0.05)
        decision = json.loads(said.read_text())["hookSpecificOutput"]["decision"]
        self.assertEqual(decision, {"behavior": "allow"})
        # a second answer (another window's) finds it gone
        again = self.cli("--answer", rid, "--decision", "deny", "--host", "lab")
        self.assertEqual((again["ok"], again["changed"]), (False, True))

    def test_a_folder_claude_doesnt_trust_there(self):
        other = self.fake_home / "elsewhere"
        other.mkdir()
        answer = self.cli("--start", ".claude", "--cwd", str(other), "--text", "Build it", "--host", "lab")
        self.assertEqual((answer["ok"], answer["untrusted"]), (False, True))
        self.assertFalse((self.fake_home / "claude-args").exists())


class HostWatchTests(FakeSSH):
    """(2026-11-06) Talpy Chat's watcher of a host (remote.py --watch): live.py
    there, through the stand-in ssh, answering the moment a session file or
    a permission request there changes."""

    def test_it_answers_when_something_changes_there(self):
        first = remote.watch("lab", "a1b2c3d4e5f6", 5)
        self.assertEqual((first["ok"], first["host"], first["sessions"], first["requests"]), (True, "lab", True, True), first)
        # (the name it goes by there: a hash of the one asked for and this computer's name)
        import hashlib
        import socket
        there = hashlib.sha1(f"{socket.gethostname()} a1b2c3d4e5f6".encode()).hexdigest()[:12]
        self.assertEqual(self.calls()[-1], ["lab", f"{remote.PYTHON} --wait --requests --remote --as {there} --timeout 5"])
        # (the hook's requests folder there, made so it can be watched)
        asks = self.fake_home / ".local/state/talpy-den/permissions"
        self.assertTrue(asks.is_dir())
        import threading
        threading.Timer(0.6, lambda: (asks / "1-0a1b2c3d.json").write_text(json.dumps({"sessionId": "chat-1"}))).start()
        started = time.time()
        answer = remote.watch("lab", "a1b2c3d4e5f6", 5)
        self.assertEqual((answer["requests"], answer["changed"], answer["timeout"]), (True, ["chat-1"], False), answer)
        self.assertLess(time.time() - started, 3)
        answer = remote.watch("lab", "a1b2c3d4e5f6", 1)
        self.assertEqual((answer["ok"], answer["timeout"]), (True, True))
        out = io.StringIO()
        with contextlib.redirect_stdout(out):
            remote.main(["--watch", "lab", "--as", "a1b2c3d4e5f6", "--timeout", "1"])
        self.assertTrue(json.loads(out.getvalue())["timeout"])

    def test_the_transcripts_of_talpy_chat_windows_there(self):
        # (2026-11-22) a window of a chat there read it every 5 s while Claude worked, ~270 KB of code sent each
        # time: the watcher says when that chat's transcript changes; what it last said of each is kept here
        chat = "0a1b2c3d-4e5f-4061-8a7b-9c0d1e2f3a4b"
        path = self.fake_home / ".claude/projects/-srv-x" / f"{chat}.jsonl"
        path.parent.mkdir(parents=True)
        path.write_text('{"type": "user"}\n')
        remote.watch("lab", "a1b2c3d4e5f6", 5)   # (everything is new to it the first time)
        first = remote.watch("lab", "a1b2c3d4e5f6", 1, chats=[chat])
        self.assertEqual((first["timeout"], first["wrote"]), (True, []), first)
        self.assertNotIn("stamps", first)
        self.assertNotIn(chat, self.calls()[-1][1])   # (on stdin: not in the process list there)
        def append():
            with open(path, "a") as f:
                f.write('{"type": "assistant"}\n')
        append()   # (between two runs: told the next time)
        started = time.time()
        answer = remote.watch("lab", "a1b2c3d4e5f6", 5, chats=[chat])
        self.assertEqual((answer["wrote"], answer["sessions"], answer["requests"]), ([chat], False, False), answer)
        self.assertLess(time.time() - started, 3)
        import threading
        threading.Timer(0.6, append).start()
        answer = remote.watch("lab", "a1b2c3d4e5f6", 5, chats=[chat])
        self.assertEqual(answer["wrote"], [chat])
        # (what it was told is kept here, nothing of it there)
        kept = list((Path(self.env["XDG_CACHE_HOME"]) / "talpy-den/watch").iterdir())
        self.assertEqual(len(kept), 1)
        self.assertEqual(oct(kept[0].stat().st_mode & 0o777), "0o600")
        self.assertEqual(sorted(p.name for p in (self.fake_home / ".cache/talpy-den").iterdir()), ["live"])
        out = io.StringIO()
        with contextlib.redirect_stdout(out):
            remote.main(["--watch", "lab", "--as", "a1b2c3d4e5f6", "--timeout", "1", "--chats", chat])
        self.assertEqual(json.loads(out.getvalue())["wrote"], [])
        # (only chat ids: anything else can't be one there)
        self.assertNotIn("wrote", remote.watch("lab", "a1b2c3d4e5f6", 1, chats=["../../x", "-o", "a b"]))
        # (each VS Code window watches under a name of its own: what one told, unused for a week, goes)
        stale, fresh = kept[0].parent / "0000000000000000.json", kept[0].parent / "1111111111111111.json"
        for other in (stale, fresh):
            other.write_text("{}")
        os.utime(stale, (time.time() - 8 * 86400, time.time() - 8 * 86400))
        remote.watch("lab", "a1b2c3d4e5f6", 1, chats=[chat])
        self.assertEqual((stale.exists(), fresh.exists(), kept[0].exists()), (False, True, True))

    CHAT = "0a1b2c3d-4e5f-4061-8a7b-9c0d1e2f3a4b"

    def test_the_line_plasma_builds_runs(self):
        # Hub put --chats before --as, which remote.py refused (its usage): every run of a
        # window's host's watcher failed. The line as Plasma's own code builds it, run as Plasma runs it (a shell)
        marker = Path(self.tmp.name) / "PWNED"
        hostile = "a;touch %s;b" % marker
        windows = [{"host": "lab", "chat": {"chatId": self.CHAT}, "chatId": self.CHAT, "shown": True, "starting": False,
                    "fresh": False},
                   {"host": "lab", "chat": {"chatId": hostile}, "chatId": hostile, "shown": True, "starting": False,
                    "fresh": False},   # (an id a host's answer gave: not a chat's)
                   {"host": "lab", "chat": {"chatId": "new-1700000000000-1"}, "chatId": "new-1700000000000-1",
                    "shown": True, "starting": False, "fresh": True},   # (a new chat not started yet: nothing there)
                   {"host": "lab", "chat": {"chatId": "9a8b7c6d-0000-4000-8000-000000000002"},
                    "chatId": "9a8b7c6d-0000-4000-8000-000000000002", "shown": False, "starting": False, "fresh": False}]
        built = plasma_watch_lines(windows, ["plasma-one"])
        self.assertEqual(built["want"], {"lab": [self.CHAT]})
        (line,) = built["lines"]
        r = subprocess.run(["bash", "-c", line], capture_output=True, text=True, timeout=60)
        answer = json.loads(r.stdout)
        self.assertEqual((answer["ok"], answer["wrote"], answer["host"]), (True, [], "lab"), r.stdout + r.stderr)
        self.assertNotIn(self.CHAT, self.calls()[-1][1])   # (its chats on stdin there)
        # Hub quotes what it's given: a hostile id reaches remote.py as a word, which drops it
        (line,) = plasma_watch_lines(windows, ["plasma-two"], chats=[self.CHAT, hostile])["lines"]
        r = subprocess.run(["bash", "-c", line], capture_output=True, text=True, timeout=60)
        self.assertTrue(json.loads(r.stdout)["ok"], r.stdout + r.stderr)
        self.assertFalse(marker.exists(), "nothing of an id runs here")

    def test_its_options_in_any_order(self):
        seen = []
        with mock.patch.object(remote, "watch", side_effect=lambda *a: seen.append(a) or {"ok": True}):
            for args in (["--as", "a1b2c3d4e5f6"], ["--chats", "c1,c2", "--as", "a1b2c3d4e5f6", "--timeout", "5"],
                         ["--timeout", "soon", "--as", "a1b2c3d4e5f6"]):   # (not a number: its 50 s, as before)
                with contextlib.redirect_stdout(io.StringIO()):
                    remote.main(["--watch", "lab", *args])
        self.assertEqual(seen, [("lab", "a1b2c3d4e5f6", 50, []), ("lab", "a1b2c3d4e5f6", 5, ["c1", "c2"]),
                                ("lab", "a1b2c3d4e5f6", 50, [])])
        for args in ([], ["--chats", "c1"], ["--as"]):   # (who asks is needed)
            with self.assertRaises(SystemExit), contextlib.redirect_stdout(io.StringIO()):
                remote.main(["--watch", "lab", *args])

    def test_what_a_run_told_of_other_chats_stays(self):
        # (a run for the chats before answered after the run for the chats now, and its stamps replaced
        # theirs: the next run took a window's chat as new)
        kept = remote.watch_told("lab", "x")
        kept.parent.mkdir(parents=True)
        kept.write_text(json.dumps({"c1": "1:1/-", "c2": "2:2/-"}))
        reply = "\n" + td.REMOTE_MARK + ' {"ok": true, "timeout": true, "wrote": [], "stamps": {"c1": "3:3/-"}}\n'
        with mock.patch.object(remote, "run_script", return_value=subprocess.CompletedProcess([], 0, reply, "")), \
                mock.patch.object(remote, "watch_told", return_value=kept):
            remote.watch("lab", "a1b2c3d4e5f6", 1, chats=["c1"])
        self.assertEqual(json.loads(kept.read_text()), {"c1": "3:3/-", "c2": "2:2/-"})

    def test_a_host_it_cant_reach(self):
        self.mode("unreachable")
        answer = remote.watch("lab", "a1b2c3d4e5f6")
        self.assertEqual((answer["ok"], answer["reached"]), (False, False))
        self.assertIn("Can't reach lab", answer["error"])
        with self.assertRaises(ValueError):   # (the name shows in the host's process list: a hash, nothing else)
            remote.watch("lab", "my laptop; rm -rf ~")
        # (sshd's MaxSessions: the checks, the watchers and Talpy Chat's reads share one connection)
        self.assertEqual(remote.explain("lab", 255, "channel 3: open failed: administratively prohibited: open failed\n"),
                         "lab refused another ssh session (its sshd's MaxSessions): Talpy Den tries again in a moment.")

    def test_in_a_container(self):
        # (the engine's exec, over ssh for a host's container; argv only)
        lines = []
        def capped(line, stdin=None, timeout=None, binary=False):
            lines.append(line)
            out = "\n" + td.REMOTE_MARK + ' {"ok": true, "timeout": true}\n'
            return subprocess.CompletedProcess(line, 0, out.encode() if binary else out, b"" if binary else "")
        with mock.patch.object(remote, "run_capped", side_effect=capped), \
                mock.patch.object(remote, "exec_user", return_value=("vscode", True)):
            self.assertTrue(remote.watch("docker:web", "a1b2c3d4e5f6", 50)["ok"])
            self.assertTrue(remote.watch("podman:web@lab", "a1b2c3d4e5f6", 50)["ok"])
        self.assertEqual(lines[0][:8], ["docker", "exec", "-i", "-u", "vscode", "web", "sh", "-c"])
        self.assertRegex(lines[0][8], "^" + re.escape(remote.PYTHON) + r" --wait --requests --remote --as [0-9a-f]{12} --timeout 50$")
        self.assertEqual(lines[1][0], "ssh")
        self.assertIn("podman exec -i -u vscode web sh -c", lines[1][-1])


class UnreachedTests(TwoAccountHost):
    def test_an_answer_says_when_the_host_couldnt_be_reached(self):
        # (a queued go-on then starts once the host answers again: KeepGoingOnHostsTests)
        self.mode("unreachable")
        answer = remote.continue_chat("lab", ".claude", self.CHAT)
        self.assertEqual((answer["ok"], answer.get("reached")), (False, False), answer)
        self.mode("")
        answer = remote.continue_chat("lab", ".claude", "0a1b2c3d-4e5f-4061-8a7b-9c0d1e2f3a4b")  # (there, but no such chat)
        self.assertFalse(answer["ok"])
        self.assertNotIn("reached", answer)
        # (2026-11-03) nor one that took too long: it got there and may have gone on, so it isn't started again by itself
        from unittest import mock
        with mock.patch.object(remote, "ssh", side_effect=subprocess.TimeoutExpired("ssh", remote.RUN_TIMEOUT)):
            answer = remote.continue_chat("lab", ".claude", self.CHAT)
        self.assertEqual((answer["ok"], answer["message"]), (False, "lab didn't answer within 60 s"))
        self.assertNotIn("reached", answer)


class LoginTests(FakeSSH):
    """A host that wants a password: you type it into ssh itself, in a
    terminal, and the checks then share that login's connection."""

    def setUp(self):
        super().setUp()
        self.run_dir = Path(self.tmp.name) / "r"  # (short: remote.SOCKET_DIR_MAX)
        self.run_dir.mkdir(mode=0o700)
        self.saved["XDG_RUNTIME_DIR"] = os.environ.get("XDG_RUNTIME_DIR")
        self.saved["FAKE_LOGIN"] = os.environ.get("FAKE_LOGIN")
        os.environ["XDG_RUNTIME_DIR"] = str(self.run_dir)
        self.old_shown, remote.LOGIN_SHOWN = remote.LOGIN_SHOWN, 0
        self.hup_before = signal.getsignal(signal.SIGHUP)
        self.addCleanup(setattr, remote, "LOGIN_SHOWN", self.old_shown)

    def argv_ssh(self):
        (self.bin / "ssh").write_text(ARGV_SSH)

    def argvs(self):
        return [shlex.split(line) for line in self.log.read_text().splitlines()] if self.log.exists() else []

    def test_status_says_when_a_login_would_help(self):
        # (and when nothing gets there: no connection, no login wanted; its agents' chats there say it isn't answering)
        for mode, login, unreachable in (("denied", True, False), ("hostkey", True, False), ("unreachable", False, True)):
            self.mode(mode)
            out = remote.status("lab")
            self.assertEqual((out["login"], out["unreachable"]), (login, unreachable), mode)
            self.assertIs(remote.status("docker:web@lab")["unreachable"], unreachable, mode)  # (its host's ssh)
        # (2026-11-03) not a container's engine saying no there: a login changes nothing, its error says why
        from unittest import mock
        denied = subprocess.CompletedProcess([], 1, "", "permission denied while trying to connect to the Docker daemon "
                                             "socket at unix:///var/run/docker.sock: connect: permission denied\n")
        with mock.patch.object(remote, "ssh", return_value=denied):
            self.assertIs(remote.status("docker:web@lab")["login"], False)
            self.assertIs(remote.status("docker:web@lab")["unreachable"], False)
        # (ssh got there, the check didn't work: python3 missing there)
        missing = subprocess.CompletedProcess([], 127, "", "sh: 1: python3: not found\n")
        with mock.patch.object(remote, "ssh", return_value=missing):
            self.assertIs(remote.status("lab")["unreachable"], False)

    def test_logged_in_while_the_connection_you_opened_is_there(self):
        self.assertIs(remote.status("lab")["loggedIn"], False)
        self.assertEqual(len(self.calls()), 1)  # no connection check without a login
        remote.login_marker("lab").write_text("")
        self.assertIs(remote.status("lab")["loggedIn"], True)

    def test_login_lets_ssh_ask_and_keeps_the_connection(self):
        self.argv_ssh()
        os.environ["FAKE_LOGIN"] = "ok"
        with contextlib.redirect_stdout(io.StringIO()) as out:
            self.assertEqual(remote.login_here("lab"), 0)
        (argv,) = self.argvs()
        # ssh takes an option's first value: the login's own come first
        self.assertEqual(argv[:8], ["-o", "ControlMaster=auto", "-o", "ControlPersist=30m",
                                    "-o", "ForwardAgent=no", "-o", "ForwardX11=no"])
        self.assertNotIn("BatchMode=yes", argv)  # it may ask for a password, a code, a host key
        self.assertIn(f"ControlPath={self.run_dir}/talpy-den-ssh/%C", argv)
        self.assertNotIn("StrictHostKeyChecking=no", " ".join(argv))
        self.assertEqual(argv[-3:], ["-T", "lab", "sh -c true"])
        self.assertTrue(remote.login_marker("lab").exists())
        self.assertEqual(remote.login_marker("lab").stat().st_mode & 0o777, 0o600)
        self.assertIn("never sees it", out.getvalue())
        # Through a jump host (ProxyJump), the connection to it is a child of
        # this ssh that stays in the window's session: started with SIGHUP
        # ignored, it outlives the window (checked with real OpenSSH)
        self.assertEqual(Path(str(self.log) + ".hup").read_text().strip(), "1")
        self.assertIs(signal.getsignal(signal.SIGHUP), self.hup_before)

    def test_a_failed_login_keeps_nothing(self):
        self.argv_ssh()
        # (ssh's own words go to the terminal, the login's stderr: here a file, not the suite's output)
        with tempfile.TemporaryFile() as err, contextlib.redirect_stdout(io.StringIO()) as out:
            saved = os.dup(2)
            os.dup2(err.fileno(), 2)
            try:
                self.assertEqual(remote.login_here("lab"), 255)
            finally:
                os.dup2(saved, 2)
                os.close(saved)
            err.seek(0)
            self.assertIn(b"lab: Permission denied", err.read())
        self.assertFalse(remote.login_marker("lab").exists())
        self.assertIn("didn't work", out.getvalue())

    def test_disconnect_closes_the_connection(self):
        self.argv_ssh()
        remote.login_marker("lab").write_text("")
        ok, message = remote.disconnect("lab")
        self.assertTrue(ok)
        self.assertEqual(message, "Disconnected from lab")
        ((*options, op, what, host),) = self.argvs()
        self.assertEqual((op, what, host), ("-O", "stop", "lab"))  # (terminals open over it go on)
        self.assertFalse(remote.login_marker("lab").exists())

    def test_login_opens_a_terminal_that_closes_once_in(self):
        import jump
        lines = []
        real = jump.open_terminal
        jump.open_terminal = lambda cwd, line: lines.append(line) or True
        self.addCleanup(setattr, jump, "open_terminal", real)
        self.assertEqual(remote.login("lab"), (True, "Log in to lab in the terminal"))
        (line,) = lines
        self.assertTrue(line.endswith(" --login-here lab && exit"), line)
        self.assertIn(" -I ", line)
        with self.assertRaises(ValueError):
            remote.login("-oProxyCommand=evil")


if __name__ == "__main__":
    unittest.main()
