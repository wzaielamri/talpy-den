#!/usr/bin/env python3
"""SSH hosts and containers for the Talpy Den widget.

    python3 -I remote.py --hosts [--container-days N] [--picked IDS] [--no-containers]
                                                    hosts named in ~/.ssh/config, this computer's containers
                                                    (running, or active in the last N days, default 30;
                                                    the picked ones always) and the hosts' last lists
    python3 -I remote.py --containers HOST [--container-days N] [--picked IDS]   an SSH host's containers
    python3 -I remote.py --start CONTAINER          start a stopped container
    python3 -I remote.py --last HOST...             each one's last answer (kept by --status), for the next start
    python3 -I remote.py --attach CONTAINER COMMAND (in a terminal) COMMAND in the container, in this terminal
    python3 -I remote.py --attach-agent CONTAINER COMMAND   the same for an agent's sign-in: an ssh to its host
                                                    forwards no SSH agent and no X11
    python3 -I remote.py --agent-which HOST BIN... [--end TOKEN...] [--copy NAME]   where each command BIN
                                                    (a coding agent's) is on HOST; the watchers of the TOKENs'
                                                    agents there asked to end them (no wait); Talpy Den's own
                                                    copies of NAME there
    python3 -I remote.py --agent-line HOST COMMAND [VAR...] [--end TOKEN...] [--stdin-env NAME] [--config-file PATH]
                                                    the command line here that runs
                                                    COMMAND on HOST, its stdin and stdout piped (a coding agent,
                                                    speaking ACP on them), with the VARs (its own keys) as
                                                    ~/.profile sets them there, and its token; the agents of the
                                                    TOKENs (lines of before whose end wasn't seen) ended there first;
                                                    NAME (a key) and the file PATH (~/.local/state/talpy-den/agents/…) from the
                                                    first lines of its input
    python3 -I remote.py --agent-version HOST PATH [--stamp STAMP] [--copy NAME]   the version the
                                                    program at PATH there says (its --version: your own OpenCode,
                                                    asked as a model server's chat starts with it), unless the
                                                    file is as STAMP says; Talpy Den's own copies of NAME there
    python3 -I remote.py --agent-platform HOST      HOST's machine (uname -m) and C library (musl or glibc)
    python3 -I remote.py --agent-install HOST VERSION SHA256   the command line here that unpacks OpenCode's archive
                                                    (on its stdin, tar.gz, its sha256 checked there) into Talpy Den's
                                                    copy at VERSION there
    python3 -I remote.py --copilot-vscode HOST SESSION_ID   whether VS Code may have that Copilot CLI chat of
                                                    HOST open
    python3 -I remote.py --status HOST [--done-hours H] [--recent N] [--plans N] [--memories N] [--no-tokens]
                                     [--usage-refresh N] [--changed-files]
    python3 -I remote.py --open HOST COMMAND        a terminal running COMMAND on HOST
    python3 -I remote.py --run HOST COMMAND [--kept CHAT_ID]   run COMMAND on HOST (e.g. claude stop; --kept:
                     the chat that keeps going it stopped, noted once it ran: it goes on after its next limit only)
    python3 -I remote.py --end HOST SESSION_ID [PROFILE] [--busy] [--keep-off CHAT_ID | --kept CHAT_ID]   stop a chat in a terminal or VS Code there
                     (--keep-off: and once it's stopped, that chat doesn't keep going any more)
    python3 -I remote.py --interrupt HOST SESSION_ID [PROFILE] [--kept CHAT_ID]   interrupt a working chat in tmux there (or in the background)
    python3 -I remote.py --dismiss HOST SESSION_ID [--kept CHAT_ID]  hide a finished chat of HOST (--kept: the chat that keeps going it is; a stop of it: it goes on after its next limit only; a hide: it doesn't keep going any more)
    python3 -I remote.py --undismiss-all HOST
    python3 -I remote.py --hide HOST KIND ID        hide a chat, plan, memory or project of HOST (KIND
                                                    chats|plans|memories|projects; kept there)
    python3 -I remote.py --show-hidden HOST KIND    show HOST's hidden ones of KIND again
    python3 -I remote.py --delete-chat HOST CHAT_ID [PROFILE] [--describe]   a chat of HOST to the Trash there
    python3 -I remote.py --delete-plan HOST SLUG [PROFILE] [--describe]      (--describe: the question to ask
    python3 -I remote.py --delete-memory HOST KEY [--describe]               first, and what goes)
    python3 -I remote.py --agent-run HOST CHAT_ID AGENT_ID [PROFILE] [--no-open]   a subagent's run there, as a Markdown file here
    python3 -I remote.py --share HOST CHAT_ID [PROFILE]    share a chat with every account there (from PROFILE's copy)
    python3 -I remote.py --continue HOST CHAT_ID PROFILE --describe   whether it could go on on PROFILE there
    python3 -I remote.py --continue HOST CHAT_ID PROFILE [--print-command]   share it with PROFILE there if needed,
                                                    and reopen it there in a terminal (or print the command)
    python3 -I remote.py --unshare HOST CHAT_ID PROFILE    keep a shared chat only on PROFILE there
    python3 -I remote.py --join HOST CHAT_ID               make its copies that came apart one again there
    python3 -I remote.py --who HOST CHAT_ID                the accounts there that have it ("on")
    python3 -I remote.py --find HOST QUERY          the chats there with every word of QUERY (-: QUERY on stdin)
    python3 -I remote.py --find-replies HOST QUERY  the other chats there with them in one of Claude's replies (-: too)
    python3 -I remote.py --task HOST PROFILE FOLDER [--prompt TEXT] [--plan SLUG PLAN_PROFILE] [--model M] [--effort E]
                         [--permission-mode MODE] [--bg | --print-command]
                                                    a new chat there with a task: in the background there,
                                                    or in a terminal here (or print its command)
    python3 -I remote.py --put-image HOST PATH      a picture pasted here (jump.py --paste-image) to HOST, for a task there
    python3 -I remote.py --watch HOST --as NAME [--timeout S] [--chats ID,ID...]   wait (up to S, 50) for a chat's
                                                    session file or a permission request on HOST to change (live.py
                                                    there), for Talpy Chat; with --chats, those chats' transcripts too
    python3 -I remote.py --plan HOST SLUG [PROFILE] [--no-open]   a plan there, as a Markdown file here
    python3 -I remote.py --share-plan HOST SLUG PROFILE [TO]      share a plan with every account there (or TO)
    python3 -I remote.py --unshare-plan HOST SLUG PROFILE         keep a shared plan only on PROFILE there
    python3 -I remote.py --move-plan HOST SLUG PROFILE [--into FOLDER | --back] [--no-setting]
                         [--if-exists keep|replace] [--describe]  a plan there into its project's plans folder,
                                                    or back into the account's (--describe: what it would do)
    python3 -I remote.py --login HOST               a terminal where you log in to HOST for the widget
    python3 -I remote.py --disconnect HOST          close the connection you logged in with
    python3 -I remote.py --vscode-account HOST CONFIG_DIR|-   VS Code's Claude on HOST runs on that account
    python3 -I remote.py --accounts HOST ACCOUNTS_ARGS... [--print-command]   the host's Claude accounts
                                                    (accounts.py there: --list, --add, --login, --default, --hide, …)

--status runs talpy_den.py on HOST: the script goes to python3 on the
host's stdin, compressed (PYTHON), so nothing is installed there (it keeps its caches in the
host's ~/.cache/talpy-den, like here). Sharing sends sharing.py the same
way, with talpy_den.py in front (host_script), and so do the accounts
(accounts.py: adding one, logging in or out, removing one, the default one).
A login there opens a terminal here, over ssh: Claude's own login, whose
code you paste into it. SSH runs in batch mode, so
it never asks for a password or a host key: log in once in a terminal for
that. One connection per host is kept open for a few minutes (ControlMaster),
so polls are quick even through a jump host. Prints one JSON line.

For a host that wants a password (or a passphrase, a code, a new host key),
--login opens a terminal where ssh itself asks for it: the widget never sees
it. That login's connection becomes the shared one the checks use, until
LOGIN_MINUTES after their last use, logging out (the sockets are in
$XDG_RUNTIME_DIR), or --disconnect.

Every HOST may also be a container: docker:NAME, podman:NAME or
nerdctl:NAME on this computer, ENGINE:NAME@HOST on the SSH host HOST.
Talpy Den works in it with the engine's exec (python3 there, the script on
its stdin, as on a host), over ssh in HOST's shared connection for one on a host.
"""

import glob
import hashlib
import json
import os
import re
import secrets
import select
import selectors
import shlex
import signal
import stat
import subprocess
import sys
import time
import zlib
from pathlib import Path
try:
    import lzma
except ImportError:  # (a Python built without liblzma: the code goes with zlib)
    lzma = None

sys.dont_write_bytecode = True  # no __pycache__ inside the installed widget...
if sys.version_info >= (3, 8):  # ...but talpy_den.py compiled in the data folder, as poll.py does (never the cache)
    _compiled = Path(os.environ.get("XDG_DATA_HOME") or Path.home() / ".local" / "share") / "talpy-den" / "pycache"
    if _compiled.is_dir():
        sys.pycache_prefix = str(_compiled)
        sys.dont_write_bytecode = False
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))  # -I leaves the script dir off sys.path
import talpy_den as td  # noqa: E402

HERE = Path(__file__).resolve().parent
HOST_NAME = re.compile(r"^[A-Za-z0-9_.@][A-Za-z0-9_.@:-]*$")
STATUS_TIMEOUT = 45
RUN_TIMEOUT = 60
FIND_REPLIES_TIMEOUT = 170  # (a host's first search of Claude's replies reads every transcript there; the core waits 180 s)
LOGIN_MINUTES = 30  # a connection you logged in to stays this long after its last use
LOGIN_SHOWN = 3  # seconds the terminal shows "Logged in" before it closes


# ---------------------------------------------------------------- ~/.ssh/config


def config_words(value):
    """The words of a config value as ssh splits them: quotes kept together,
    and a word starting with # begins a comment."""
    try:
        words = shlex.split(value, comments=True)
    except ValueError:
        words = value.split()
    out = []
    for word in words:
        if word.startswith("#"):
            break
        out.append(word)
    return out


def config_lines(path, depth=0, seen=None):
    """(keyword, value) of an ssh config file, with Include files spliced in
    between ("include", "begin") and ("include", "end"): an Include inside a
    Host block doesn't end that block."""
    seen = set() if seen is None else seen
    try:
        real = path.resolve()
        if real in seen or depth > 8:
            return
        seen.add(real)
        text = path.read_text(encoding="utf-8", errors="replace")
    except OSError:
        return
    for raw in text.splitlines():
        line = raw.strip()
        if not line or line.startswith("#"):
            continue
        m = re.match(r"([A-Za-z]+)\s*(?:=\s*|\s+)(.*)", line)
        if not m:
            continue
        key, value = m.group(1).lower(), m.group(2).strip()
        if key == "include":
            for pattern in config_words(value):
                pattern = os.path.expanduser(pattern)
                if not os.path.isabs(pattern):
                    pattern = str(Path.home() / ".ssh" / pattern)
                for match in sorted(glob.glob(pattern)):
                    yield "include", "begin"
                    yield from config_lines(Path(match), depth + 1, seen)
                    yield "include", "end"
        else:
            yield key, value


def ssh_hosts(path=None):
    """Hosts with a name of their own in ~/.ssh/config (no wildcard patterns),
    in file order, with what's useful to show next to the name."""
    path = path or Path.home() / ".ssh" / "config"
    hosts, current, outer = {}, [], []
    for key, value in config_lines(path):
        if key == "include":
            if value == "begin":
                outer.append(current)
            elif outer:
                current = outer.pop()
        elif key == "host":
            current = []
            for name in config_words(value):
                if any(c in name for c in "*?!") or not HOST_NAME.match(name):
                    continue
                hosts.setdefault(name, {"name": name, "hostname": "", "user": "", "port": "", "jump": ""})
                current.append(name)
        elif key == "match":
            current = []
        elif current and key in ("hostname", "user", "port", "proxyjump"):
            field = "jump" if key == "proxyjump" else key
            words = config_words(value)
            for name in current:
                if not hosts[name][field] and words:  # ssh uses the first value it sees
                    hosts[name][field] = words[0]
    return list(hosts.values())


# ---------------------------------------------------------------- talking to a host


SOCKET_TMP = "/tmp"
SOCKET_DIR_MAX = 45  # a socket path may have 107 characters, 103 on macOS; ssh adds 58 (/%C and a temporary suffix)


def control_dir():
    """Folder for ssh's shared connections (one per host), or None to go
    without. Short on purpose: under ~/.cache a long home folder name made
    the socket path too long. $XDG_RUNTIME_DIR (/run/user/<uid>) is short and
    private; else a folder in /tmp that only you own. The VS Code extension
    uses the same folder (sshControl.ts), so both share the connections."""
    runtime = os.environ.get("XDG_RUNTIME_DIR", "")
    if os.path.isabs(runtime) and os.path.isdir(runtime):
        d = Path(runtime) / "talpy-den-ssh"
    else:
        d = Path(SOCKET_TMP) / f"talpy-den-ssh-{os.getuid()}"
    if len(str(d)) > SOCKET_DIR_MAX:
        return None
    try:
        d.mkdir(mode=0o700, exist_ok=True)
        st = os.lstat(str(d))
        if not stat.S_ISDIR(st.st_mode) or st.st_uid != os.getuid():
            return None  # a link, or someone else's: no sockets there
        if st.st_mode & 0o077:
            os.chmod(str(d), 0o700)
    except OSError:
        return None
    return d


def ssh_options(batch=True, forwarding=True):
    """Options for every connection: batch mode (never ask, never hang), keep
    one connection per host open for reuse, no X11/agent forwarding (a
    terminal's, batch False, forwards what ~/.ssh/config says unless
    forwarding is False). A host's RemoteCommand (e.g. starting tmux) and
    port forwards from ~/.ssh/config are left out: they'd replace the
    widget's command, or hold your tunnels' ports in the shared connection."""
    d = control_dir()
    opts = ["-o", "ControlMaster=auto", "-o", f"ControlPath={d}/%C", "-o", "ControlPersist=300"] if d else []
    opts += ["-o", "ServerAliveInterval=10", "-o", "ServerAliveCountMax=3",
             "-o", "RemoteCommand=none", "-o", "ClearAllForwardings=yes"]
    if batch:
        opts += ["-o", "BatchMode=yes", "-o", "ConnectTimeout=10", "-o", "ForwardX11=no", "-o", "ForwardAgent=no"]
    elif not forwarding:
        opts += ["-o", "ForwardX11=no", "-o", "ForwardAgent=no"]
    return opts


posix = td.posix  # command for the host's login shell (fish and csh too), run by sh


def answer_after_mark(stdout):
    """The JSON answer a script printed after the marker line, or None. The
    answer is one line, and the text inside it (a chat's prompt or reply) may
    mention the marker too: only a marker at the start of a line counts."""
    mark = stdout.rfind("\n" + td.REMOTE_MARK)
    if mark < 0:
        return None
    try:
        answer = td.STRICT.decode(stdout[mark + 1 + len(td.REMOTE_MARK):])
    except (ValueError, RecursionError):
        return None
    return answer if isinstance(answer, dict) else None


# What a host or a container gives as its reason, at most: its scripts' own longest (claude isn't found there, and how to
# install it) fit
REASON_CHARS = 400


def reason(said):
    """What a host or a container gives as its reason, as a line shown here: what breaks, reorders or hides text
    written out (td.show_controls), REASON_CHARS of it at most; "" for what isn't text."""
    said = td.show_controls(said.strip()[:REASON_CHARS + 1]) if isinstance(said, str) else ""
    return said if len(said) <= REASON_CHARS else said[:REASON_CHARS - 1] + "…"


# What only this computer says of an answer: a file of its own (made.keep_copy, pane.compared_there: a front end opens
# or copies it), and whether the host was reached at all
SAID_HERE = ("file", "manifest", "lost", "timedOut")


def said_there(answer):
    """The answer a host or a container gave, its reasons as reason() has them, nothing in it that only this computer says."""
    return {k: reason(v) if k in ("message", "error") else v for k, v in answer.items()
            if k not in SAID_HERE and not (k == "reached" and v is False)}


def ssh(host, command, stdin=None, timeout=RUN_TIMEOUT, binary=False):
    """Run command on host, an SSH host or a container (run_on): the CompletedProcess."""
    return run_on(host, command, stdin, timeout, binary)


# First on a host: a python3 older than 3.7 there (RHEL 8's is 3.6) says so,
# not the error of a call it lacks later on
PYTHON_CHECK = ("import sys\n"
                "if sys.version_info < (3, 7):\n"
                "    import json\n"
                "    why = 'python3 there is %d.%d; Talpy Den needs 3.7 or newer' % sys.version_info[:2]\n"
                "    sys.stdout.write('\\n" + td.REMOTE_MARK + " ' + json.dumps({'ok': False, 'error': why, 'message': why}) + '\\n')\n"
                "    sys.exit(0)\n")

# The code goes to a host compressed, python3 there unpacking it from its
# stdin and running it as `python3 -I -` would (as __main__, "<stdin>" in a
# traceback; nothing is kept there). It's sent with every check and read:
# Talpy Chat's read of a chat is ~920 KB of it, a status check ~630 KB, and
# through a jump host or a home uplink sending it was most of their time
# (a chat's read there: 4.1 s, the host's own part 0.3 s; with a quarter of
# it, 1.6 s, 2026-11-19). zlib's level 6: ~20 ms here for 920 KB. With xz
# it's a fifth smaller again (a chat's read: 264 KB -> 210 KB, the status
# 183 KB -> 147 KB, 2026-11-22), and it goes so when python3 there has
# lzma (xz_program). One without it (lzma is optional in a Python built
# from source, and its _lzma can be there but fail to load, its liblzma
# gone) says so first, NO_LZMA and the bytes it read, before it runs
# anything: the call goes again with zlib (run_script). One line (tcsh
# takes no newline in a command): the import is tried in exec's own lines.
NO_LZMA = "@@talpy-den-no-lzma@@"
UNPACK = ('import sys,zlib;d=sys.stdin.buffer.read();x=d[:6]==b"\\xfd7zXZ\\0";L=None;'
          'x and exec("try:\\n import lzma as L\\nexcept Exception:\\n pass");'
          'x and not L and sys.exit("' + NO_LZMA + ' %d"%len(d));'
          'exec(compile(L.decompress(d) if x else zlib.decompress(d),"<stdin>","exec"))')
PYTHON = "python3 -I -c " + shlex.quote(UNPACK)
XZ_MAGIC = b"\xfd7zXZ\x00"
PACKED_DIR = "packed"   # (here: the code packed with xz, by its hash; the hosts whose python3 has no lzma)
PACKED_NAMES = re.compile(r"[0-9a-f]{64}\.xz|no-lzma-[0-9a-f]{16}|\..+\.tmp")
PACKED_DAYS = 7         # (a copy not used for that long goes; a host's "no lzma" is asked again after it)


def packed(script):
    """script as PYTHON takes it on its stdin."""
    return zlib.compress(script.encode("utf-8"), 6)


def xz_program(script):
    """script packed with xz, as PYTHON takes it too: kept here by its hash
    (in the state folder, 0600: it runs on the hosts, so never in the cache),
    since xz takes ~0.4 s for a chat's read's ~1 MB, once per version of it; a
    copy that isn't whole, or has more after it (python3 there would run that
    too), is packed again."""
    data = script.encode("utf-8")
    key = hashlib.sha256(data).hexdigest()
    folder = packed_folder()
    path = folder / (key + ".xz")
    try:
        blob = path.read_bytes()
        # (unpacked no further than the script's size: a copy that would unpack to more isn't it)
        unpacked = lzma.LZMADecompressor()
        whole = hashlib.sha256(unpacked.decompress(blob, max_length=len(data) + 1)).hexdigest() == key
        if whole and unpacked.eof and not unpacked.unused_data:
            if time.time() - path.stat().st_mtime > 86400:
                os.utime(str(path))   # (in use: kept)
            return blob
    except (OSError, lzma.LZMAError, EOFError):
        pass
    blob = lzma.compress(data, preset=6)
    try:
        with td.own_folder(folder.parent, folder.name) as own:
            td.write_atomic(path, blob, 0o600)
            td.let_go(own, PACKED_NAMES, PACKED_DAYS * 86400)   # (other versions' copies, not used for a while)
    except OSError:
        pass
    return blob


def packed_folder():
    return td.state_dir(td.cache_dir(Path.home())) / PACKED_DIR


def no_lzma_file(host):
    return packed_folder() / ("no-lzma-" + hashlib.sha1(host.encode()).hexdigest()[:16])


def lzma_there(host):
    """Whether the code goes to host with xz: this computer's Python has lzma, and host's python3 didn't say it
    has none in the last PACKED_DAYS."""
    if lzma is None:
        return False
    try:
        return time.time() - no_lzma_file(host).stat().st_mtime > PACKED_DAYS * 86400
    except OSError:
        return True


def said_no_lzma(r, sent):
    """Whether python3 there said it has no lzma (UNPACK), before it ran anything: its last line is NO_LZMA
    and the bytes it was sent, and nothing answered."""
    if r.returncode != 1 or not isinstance(r.stderr, bytes) or not isinstance(r.stdout, bytes):
        return False
    lines = r.stderr.strip().splitlines()
    return bool(lines) and lines[-1].strip() == ("%s %d" % (NO_LZMA, len(sent))).encode() \
        and td.REMOTE_MARK.encode() not in r.stdout and PACKED_MARK.encode() not in r.stdout


# And its answer comes back compressed: a chat's read there answers ~1 MB
# of JSON, and at 150-300 KB/s that took most of its 9.6 s (2026-11-22);
# zlib makes it a quarter (~25 ms there). What goes there first sets up
# sys.stdout (ANSWER_PACKER, after PYTHON_CHECK): what the script prints
# goes out as it comes up to its answer (the marker line); that and all
# after it is kept, and at the end goes compressed, after a line
# "PACKED_MARK <bytes>" (as it was when that isn't smaller: an "unchanged"
# check's 47 bytes). Here inflated() puts it back in place, so what's read
# is what the script printed. Only for what remote.py sends (run_script):
# poll.py --remote's answer here, and an answer that comes plain (python3
# 3.6's message), are as they were. A process the script forks keeps its
# copy of what's kept, but ends with os._exit (talpy_den.in_background), so
# only the script answers.
PACKED_MARK = "@@talpy-den-z@@"
ANSWER_PACKER = r'''
def _talpy_den_packer():
    import atexit, sys, zlib
    mark, real = "\n%(mark)s", sys.stdout

    class Packer(object):
        def __init__(self):
            self.held, self.answer = "", None

        def write(self, text):
            if self.answer is not None:
                self.answer.append(text)
                return len(text)
            both = self.held + text
            at = both.find(mark)
            if at >= 0:
                real.write(both[:at + 1])
                self.held, self.answer = "", [both[at + 1:]]
                return len(text)
            cut = both.rfind("\n")   # (a marker's start, at the end: held till the next write says)
            keep = cut if cut >= 0 and mark.startswith(both[cut:]) else len(both)
            real.write(both[:keep])
            self.held = both[keep:]
            return len(text)

        def writelines(self, lines):
            for line in lines:
                self.write(line)

        def flush(self):
            real.flush()

        def __getattr__(self, name):
            return getattr(real, name)

        def end(self):
            if sys.stdout is self:
                sys.stdout = real
            try:
                if self.answer is None:
                    real.write(self.held)
                    real.flush()
                    return
                tail = "".join(self.answer).encode(real.encoding or "utf-8", real.errors or "strict")
                blob = zlib.compress(tail, 6)
                head = ("%(packed)s %%d\n" %% len(blob)).encode("ascii")
                real.flush()
                real.buffer.write(head + blob if len(head) + len(blob) < len(tail) else tail)
                real.buffer.flush()
            except (OSError, ValueError, UnicodeError):
                pass   # (nobody reads it any more)

    sys.stdout = Packer()
    atexit.register(sys.stdout.end)


_talpy_den_packer()
del _talpy_den_packer
''' % {"mark": td.REMOTE_MARK, "packed": PACKED_MARK}


def inflated(out):
    """A host's stdout (bytes) with its answer put back in place where it
    came compressed (ANSWER_PACKER); as it is when it came plain, or is cut
    or broken (then no answer is found in it). Past ANSWER_MAX unpacked,
    TooMuch: a few KB there can't fill this computer's memory."""
    at = out.rfind(b"\n" + PACKED_MARK.encode() + b" ")
    if at < 0:
        return out
    start = at + 2 + len(PACKED_MARK)
    end = out.find(b"\n", start)
    size = out[start:end] if end > start else b""
    if not size.isdigit():
        return out
    blob = out[end + 1:end + 1 + int(size)]
    if len(blob) != int(size):
        return out
    unpack = zlib.decompressobj()
    try:
        tail = unpack.decompress(blob, ANSWER_MAX + 1)
    except zlib.error:
        return out
    if len(tail) > ANSWER_MAX:
        raise TooMuch(f"over {ANSWER_MAX >> 20} MB")
    if not unpack.eof:
        return out
    return out[:at + 1] + tail + out[end + 1 + len(blob):]


def as_text(output):
    """A host's output (bytes) as text=True reads it (\r\n and \r are \n); what isn't UTF-8 can't break it."""
    return output.decode("utf-8", "replace").replace("\r\n", "\n").replace("\r", "\n")


def text_of(r):
    """r, a host's CompletedProcess in bytes, as text, its answer put back in place (inflated)."""
    if not isinstance(r.stdout, bytes):
        return r   # (text already: a stand-in's)
    return subprocess.CompletedProcess(r.args, r.returncode, as_text(inflated(r.stdout)), as_text(r.stderr or b""))


def python_there(args):
    """The command that runs PYTHON there with args (its packed script on the stdin)."""
    return " ".join([PYTHON, *(shlex.quote(a) for a in args)])


def host_script(name="talpy_den.py", also=()):
    """What runs on a host, on python3's stdin: talpy_den.py, or another
    script of this folder that imports it (sharing.py), after talpy_den.py
    (and the scripts also, e.g. accounts.py) loaded as those modules; each
    after PYTHON_CHECK. Each module is one line of ASCII (!a): Python 3.7
    reads a program on stdin in pieces of a few KB and refuses one that ends
    inside a character of more than one byte."""
    status = (HERE / "talpy_den.py").read_text(encoding="utf-8")
    if name == "talpy_den.py":
        return PYTHON_CHECK + status
    script = PYTHON_CHECK + "import sys, types\n"
    for module in ("talpy_den.py", *also):
        text = status if module == "talpy_den.py" else (HERE / module).read_text(encoding="utf-8")
        script += (f"module = sys.modules[{module[:-3]!r}] = types.ModuleType({module[:-3]!r})\n"
                   f"exec(compile({text!a}, {module!r}, 'exec'), module.__dict__)\n")
    return script + (HERE / name).read_text(encoding="utf-8")


def check_host(host):
    if not isinstance(host, str) or not HOST_NAME.match(host):
        raise ValueError(f"not a host name: {host!r}")
    return host


# ---------------------------------------------------------------- containers
#
# A Docker, Podman or nerdctl container is a place like an SSH host, its id
# ENGINE:NAME (this computer's) or ENGINE:NAME@HOST (one on the SSH host
# HOST). A container's name holds neither : nor @, so the id parses one way,
# and it fits HOST_NAME: every list keyed by host (the picked ones, stars,
# hidden ones, the queue) takes it as it is. Talpy Den works in one through
# the engine's exec (over ssh for a host's, in that host's shared
# connection), as the container's own user, or (one that runs as root) the
# user VS Code's Dev Containers works as there, or you in a Toolbox or
# Distrobox, never as root from a label (talpy_den.container_user); nothing
# is installed in it.

CONTAINER = re.compile(r"^(docker|podman|nerdctl):([A-Za-z0-9][A-Za-z0-9_.-]*)(?:@(.+))?$")
CONTAINER_STATE_TIMEOUT = 15
# What a container is from one inspect: its id (a container made again has a
# new one), its state, its own user and labels (VS Code's user there). (The
# id in quotes as it is: Podman takes .Id for its .ID only on its own, not in
# {{json .Id}}.)
INSPECT_TEMPLATE = ('{"id":"{{.Id}}","state":{{json .State.Status}},"user":{{json .Config.User}},'
                    '"labels":{{json .Config.Labels}}}')


class Place:
    """Where an id points: an SSH host (host), or a container (engine, name)
    on this computer (host None) or on the SSH host host."""

    def __init__(self, ident, host, engine=None, name=None):
        self.id, self.host, self.engine, self.name = ident, host, engine, name

    @property
    def container(self):
        return self.engine is not None

    @property
    def label(self):
        """The name a message says: the host's, or foo / foo on HOST."""
        if not self.container:
            return self.host
        return f"{self.name} on {self.host}" if self.host else self.name

    @property
    def engine_title(self):
        return td.ENGINE_TITLES.get(self.engine, self.engine)


def place(ident):
    """The Place of an id (check_host: one that could only be a name)."""
    ident = check_host(ident)
    m = CONTAINER.match(ident)
    if not m:
        if re.match(r"(docker|podman|nerdctl):", ident):
            raise ValueError(f"not a container: {ident!r}")
        return Place(ident, ident)
    engine, name, host = m.groups()
    if host is not None and (not HOST_NAME.match(host) or CONTAINER.match(host)):
        raise ValueError(f"not a container: {ident!r}")
    return Place(ident, host, engine, name)


def label(ident):
    """How a message names an SSH host or a container."""
    try:
        return place(ident).label
    except ValueError:
        return str(ident)


def containers_file():
    return td.state_dir(td.cache_dir(Path.home())) / "containers.json"


def change_containers_file(change):
    """change(saved) on containers.json (the users in containers, the hosts'
    container lists, which engine `docker` is), under a lock: two checks
    at once don't lose each other's (talpy_den.change_containers_file)."""
    td.change_containers_file(td.cache_dir(Path.home()), change)


def remember_users(found, inspected=False):
    """The user to work as in each container inspected (found: [{"id", "cid",
    "user", "own"}]), or each one listed's id (found: [{"id", "cid"}]): one
    listed with another id than the one kept was made again, and its user is
    asked anew."""
    def change(saved):
        users = saved.get("users") if isinstance(saved.get("users"), dict) else {}
        for c in found:
            cid, known = c.get("cid") or "", users.get(c["id"])
            if inspected:
                users[c["id"]] = {"cid": cid, "user": c.get("user") or "", "own": c["own"]}
            elif not (isinstance(known, dict) and known.get("cid") == cid):
                users[c["id"]] = {"cid": cid}
        saved["users"] = users
    try:
        change_containers_file(change)
    except OSError:
        pass


def vscode_allowed(ident, allow=False):
    """Whether a click on a chat may attach VS Code to the container ident
    (Dev Containers shares your SSH agent and Git credentials with it), or
    connect it to the SSH host ident (its VS Code server can read your
    clipboard and open links here): you said so for this very container (its
    id now: one made again with that name asks anew), or for that host;
    allow: you say so now, and it's kept."""
    p = place(ident)
    if p.container:
        try:
            found, _r = inspect(p)
        except (OSError, subprocess.TimeoutExpired, ValueError):
            found = None
        cid = found["cid"] if found else ""
    else:
        cid = "ssh"  # (a host's: kept by its name)

    def keep(saved):
        said = saved.get("vscode") if isinstance(saved.get("vscode"), dict) else {}
        said[ident] = cid
        saved["vscode"] = said
    if allow:
        if cid:
            try:
                change_containers_file(keep)
            except OSError:
                pass
        return True
    saved = td.read_json(containers_file())
    said = saved.get("vscode") if isinstance(saved, dict) and isinstance(saved.get("vscode"), dict) else {}
    return bool(cid) and said.get(ident) == cid


def engine_line(p, args):
    """The command line running the engine with args where p's container is."""
    argv = [p.engine, *args]
    if p.host is None:
        return argv
    return ["ssh", *ssh_options(), "-T", p.host, posix(" ".join(shlex.quote(a) for a in argv))]


def inspect(p, timeout=CONTAINER_STATE_TIMEOUT):
    """(what one inspect of p's container says: {"state", "user", "cid"} or
    None, the CompletedProcess). The user it gives is kept (remember_users)."""
    args = ["container", "inspect", "--format", INSPECT_TEMPLATE, p.name]
    line = engine_line(p, args)
    if p.host is not None:  # (a Toolbox's user is you there: your name there comes along)
        line[-1] = posix(" ".join(shlex.quote(a) for a in [p.engine, *args]) + " && id -un")
    r = run_capped(line, "", timeout, most=ENGINE_MAX)
    lines = r.stdout.strip().splitlines()
    try:
        info = td.STRICT.decode(lines[0]) if r.returncode == 0 and lines else None
    except (ValueError, RecursionError):
        info = None
    if not isinstance(info, dict):
        return None, r
    labels = info.get("labels") if isinstance(info.get("labels"), dict) else {}
    own = info.get("user") if isinstance(info.get("user"), str) else ""
    you = (lines[-1].strip() if len(lines) > 1 else "") if p.host is not None else None
    found = {"id": p.id, "cid": info.get("id") or "", "user": td.container_user(labels, own, you), "own": own,
             "state": (info.get("state") or "").lower()}
    remember_users([found], inspected=True)
    return found, r


def exec_user(p, fresh=False):
    """(the user to work as in p's container, "" for its own; whether it was
    known already). Known: from its last inspect (one kept by an older Talpy
    Den, without its own user, isn't); else (or fresh) one inspect says."""
    if not fresh:
        saved = td.read_json(containers_file())
        users = saved.get("users") if isinstance(saved, dict) and isinstance(saved.get("users"), dict) else {}
        known = users.get(p.id)
        if isinstance(known, dict) and isinstance(known.get("user"), str) and isinstance(known.get("own"), str):
            return known["user"], True
    try:
        found, _r = inspect(p)
    except (OSError, subprocess.TimeoutExpired):
        found = None
    return (found["user"] if found else ""), False


def exec_line(p, command, user="", tty=False, forwarding=True):
    """The engine's exec running command (POSIX shell) in p's container, as
    user; tty: in a terminal here (with its TERM), and an ssh that may ask
    (forwarding: ssh_options')."""
    argv = [p.engine, "exec", "-it" if tty else "-i"]
    if tty:
        argv += ["-e", "TERM", "-e", "COLORTERM"]
    if user:
        argv += ["-u", user]
    argv += [p.name, "sh", "-c", command]
    if p.host is None:
        return argv
    return ["ssh", *ssh_options(batch=not tty, forwarding=forwarding), "-t" if tty else "-T", p.host,
            posix(" ".join(shlex.quote(a) for a in argv))]


def run_on(ident, command, stdin=None, timeout=RUN_TIMEOUT, binary=False):
    """Run command (POSIX shell) on an SSH host or in a container (batch
    mode): the CompletedProcess. Output that isn't UTF-8 (a login script's
    greeting) can't break the answer; binary: stdin and the output are bytes.
    Past ANSWER_MAX of output, TooMuch (run_capped)."""
    p = place(ident)
    if not p.container:
        return run_capped(["ssh", *ssh_options(), "-T", p.host, posix(command)], stdin, timeout, binary)
    user, known = exec_user(p)
    r = run_capped(exec_line(p, command, user), stdin, timeout, binary)
    err = r.stderr if not binary else r.stderr.decode("utf-8", "replace")
    if known and r.returncode != 0 and "unable to find user" in err.lower():  # (made again since: ask anew)
        user, _known = exec_user(p, fresh=True)
        r = run_capped(exec_line(p, command, user), stdin, timeout, binary)
    return r


# What's read of a host's (or a container's) output, its stdout and its
# stderr each: a real answer has well under 1 MB (a busy host's status,
# 50 KB), and a host that sends more can't fill this computer's memory, or
# Talpy Den's cache with it (hosts/<host>.json, read at every start)
ANSWER_MAX = 16 << 20
ENGINE_MAX = 1 << 20  # (what an engine there says of one container: a few KB)


class TooMuch(OSError):
    """A host's output went past ANSWER_MAX: the command there was ended (cant_run says so)."""


def run_capped(line, stdin=None, timeout=RUN_TIMEOUT, binary=False, most=None):
    """subprocess.run(line, input=stdin, capture_output=True, timeout=timeout,
    text=not binary, errors="replace") (stdin may be bytes either way: a
    packed script), reading at most ANSWER_MAX bytes (most) of
    stdout and of stderr as they come: past that the command is ended, and
    TooMuch raised. (As subprocess's own: writes of PIPE_BUF a pipe takes
    in one go, so neither side waits on the other.)"""
    most = most or ANSWER_MAX
    data = None if stdin is None else stdin if binary or isinstance(stdin, bytes) else stdin.encode("utf-8")
    proc = subprocess.Popen(line, stdin=subprocess.PIPE if data is not None else None,
                            stdout=subprocess.PIPE, stderr=subprocess.PIPE)
    got, size = {proc.stdout: [], proc.stderr: []}, {proc.stdout: 0, proc.stderr: 0}
    sent, deadline = 0, time.monotonic() + timeout
    try:
        with selectors.DefaultSelector() as sel:
            sel.register(proc.stdout, selectors.EVENT_READ)
            sel.register(proc.stderr, selectors.EVENT_READ)
            if data:
                sel.register(proc.stdin, selectors.EVENT_WRITE)
            elif data is not None:
                proc.stdin.close()
            while sel.get_map():
                left = deadline - time.monotonic()
                if left <= 0:
                    raise subprocess.TimeoutExpired(line, timeout)
                for key, _ in sel.select(left):
                    f = key.fileobj
                    if f is proc.stdin:
                        try:
                            sent += os.write(f.fileno(), data[sent:sent + select.PIPE_BUF])
                        except BrokenPipeError:  # (it ended before it read it all)
                            sent = len(data)
                        if sent >= len(data):
                            sel.unregister(f)
                            f.close()
                        continue
                    chunk = os.read(f.fileno(), 1 << 16)
                    if not chunk:
                        sel.unregister(f)
                        continue
                    got[f].append(chunk)
                    size[f] += len(chunk)
                    if size[f] > most:
                        raise TooMuch(f"over {most >> 20} MB")
        proc.wait(max(0, deadline - time.monotonic()))
    except BaseException:  # (a timeout, too much, or SIGTERM: the widget gave up on it)
        proc.kill()
        proc.wait()
        raise
    finally:
        for f in (proc.stdin, proc.stdout, proc.stderr):
            try:
                if f is not None:
                    f.close()
            except OSError:
                pass
    stdout, stderr = b"".join(got[proc.stdout]), b"".join(got[proc.stderr])
    if not binary:
        stdout, stderr = as_text(stdout), as_text(stderr)
    return subprocess.CompletedProcess(line, proc.returncode, stdout, stderr)


def container_problem(p, code, stderr):
    """(a sentence for why working in p's container failed, what it was:
    "stopped", "paused", "gone", "engine" or ""), or (None, "") when it
    isn't the container's (the ssh to its host, say)."""
    low = stderr.lower()
    title, where = p.engine_title, f" on {p.host}" if p.host else ""
    if p.host is not None and code == 255 and not any(s in low for s in ("container", "exec session")):
        return None, ""  # (ssh's own failure: its host's)
    if "is not running" in low or "state improper" in low or "exec sessions on running containers" in low:
        return f"{p.label} is stopped.", "stopped"
    if "is paused" in low:
        return f"{p.label} is paused ({p.engine} unpause {p.name}).", "paused"
    if "no such container" in low or "no container with name or id" in low:
        return f"There's no container {p.label} anymore.", "gone"
    if "permission denied" in low and ("socket" in low or "daemon" in low):
        return f"You can't use {title}'s socket{where}: add yourself to its group (docker), then log in again.", "engine"
    if "cannot connect to the docker daemon" in low or "is the docker daemon running" in low \
            or "cannot connect to podman" in low:
        return f"{title} isn't running{where}.", "engine"
    if code == 127 and re.search(r"\b%s: (command )?not found" % re.escape(p.engine), low):
        return f"{title} isn't installed on {p.host}.", "engine"
    if re.search(r"""[`"']sh[`"']:? (executable file )?not found|executable file .sh. not found""", low):
        return f"{p.label} has no shell (sh); Talpy Den needs sh and python3 there.", ""
    if code == 127 or "python3: not found" in low or "python3: command not found" in low:
        return f"python3 isn't installed in {p.label}; Talpy Den needs it there.", ""
    if "unable to find user" in low:
        return f"{p.label}: {reason(last_line(stderr))}", ""
    return None, ""


def paused_told(p, why, kind, stderr):
    """container_problem's (why, kind), a paused container told from a
    stopped one: Podman refuses an exec, or a start, of a paused one in a
    stopped one's words ("container state improper"), so then (only) an
    inspect tells."""
    if kind != "stopped" or "state improper" not in stderr.lower():
        return why, kind
    try:
        found, _ = inspect(p)
    except (OSError, subprocess.TimeoutExpired):
        found = None
    if found is not None and found["state"] == "paused":
        return f"{p.label} is paused ({p.engine} unpause {p.name}).", "paused"
    return why, kind


def running_container(p):
    """(p's container as an inspect finds it, "") when it runs, else (None,
    a sentence why, as --attach and an agent's start say it): it's stopped,
    paused (an exec in it would wait till it's unpaused), gone, or its
    engine (or its host) didn't answer."""
    try:
        found, r = inspect(p)
    except subprocess.TimeoutExpired:
        return None, f"{p.label} didn't answer within {CONTAINER_STATE_TIMEOUT} s."
    except OSError as exc:
        return None, cant_run(p, exc)
    if found is None:
        return None, explain(p.id, r.returncode, r.stderr)
    if found["state"] == "paused":
        return None, f"{p.label} is paused ({p.engine} unpause {p.name})."
    if found["state"] not in td.CONTAINER_RUNNING:
        return None, f"{p.label} is stopped. Start it with Start in Talpy Den, or: {p.engine} start {p.name}"
    return found, ""


def start(ident):
    """Start a stopped container: (ok, message)."""
    p = place(ident)
    if not p.container:
        raise ValueError(f"not a container: {ident}")
    try:
        r = run_capped(engine_line(p, ["start", p.name]), "", RUN_TIMEOUT, most=ENGINE_MAX)
    except subprocess.TimeoutExpired:
        return False, f"{p.label} didn't start within {RUN_TIMEOUT} s"
    except TooMuch as exc:
        return False, cant_run(p, exc)
    except OSError:
        return False, f"{p.engine_title} isn't installed here"
    if r.returncode != 0:
        return False, paused_told(p, *container_problem(p, r.returncode, r.stderr), r.stderr)[0] \
            or explain(ident, r.returncode, r.stderr)
    return True, f"Started {p.label}"


def attach(ident, command, forwarding=True):
    """In this terminal: command (POSIX shell, e.g. claude --resume) in a
    terminal of its own in the container ident (exec -it, over ssh -t for
    one on an SSH host: forwarding False, an agent's sign-in's, forwards no
    SSH agent and no X11 whatever ~/.ssh/config says). A container that
    isn't running says so (exit 1)."""
    p = place(ident)
    if not p.container:
        raise ValueError(f"not a container: {ident}")
    found, why = running_container(p)
    if found is None:
        print(why)
        return 1
    line = exec_line(p, command, found["user"], tty=True, forwarding=forwarding)
    sys.stdout.flush()
    os.execvp(line[0], line)


def attach_line(ident, command):
    """The terminal's command line for a command in a container (attach)."""
    return " ".join(shlex.quote(a) for a in [sys.executable or "python3", "-I", str(HERE / "remote.py"),
                                             "--attach", ident, command])


# ---------------------------------------------------------------- coding agents
#
# A coding agent (Gemini CLI, OpenCode, …) runs on an SSH host or in a
# container as it does here: its own command, speaking ACP on its stdin and
# stdout (the core's agents/acp), over ssh -T or the engine's exec -i.
# Nothing is installed there for it: --agent-which says which agents are,
# --agent-line gives the command line the core starts.

AGENT_COMMAND = re.compile(r"[A-Za-z0-9_][A-Za-z0-9_.+-]*")  # an agent's command name, whole (find.ts: COMMAND_NAME)
AGENT_VAR = re.compile(r"[A-Za-z_][A-Za-z0-9_]*")  # a variable's name, whole (auth.ts: ENV_NAME)
# The shell's own variables (where it looks for commands, its home, how it splits words, the file it reads, its
# prompts, its folders): never an agent's key's name, nor the agent line's own (td_*), which the line sets and unsets
# (machine.ts SHELL_VARS, the same list)
AGENT_SHELL_VARS = ("PATH", "HOME", "IFS", "ENV", "PS1", "PS2", "PS3", "PS4", "OPTIND", "PWD", "OLDPWD", "SHELL", "CDPATH")
AGENT_VARS_MAX = 16
AGENT_MARK = "@@talpy-den-agent@@"
# Folders agents' installers and Node's version managers put them in (Volta's, fnm's default, and last nvm's every
# version): machine.ts AGENT_DIRS, the same list in the same order, for this computer (a test keeps the two equal)
AGENT_DIRS = (".local/bin", ".npm-global/bin", ".bun/bin", ".opencode/bin", ".volta/bin",
              ".local/share/fnm/aliases/default/bin", ".nvm/versions/node/*/bin")
FNM_DEFAULT = next(d for d in AGENT_DIRS if "/fnm/" in d)
NVM_VERSIONS = AGENT_DIRS[-1].split("/*/")[0]
# First in an agent's sh there, its search's and its start's alike (one found is one that starts, its node too): the
# PATH the login sets in ~/.profile, read in a subshell, its output dropped (sh leaves on a `.` of a file that isn't
# there, as on Fedora, or that fails, and an `exec zsh` in it can't take the shell: the PATH stays as it was then),
# then each of AGENT_DIRS that's there (nvm writes to ~/.bashrc, not ~/.profile), nvm's versions newest first (vX.Y.Z
# by number, POSIX sort; other names left out): a node or npx by name is the newest one
AGENT_MORE_PATH = ('for td_dir in' + "".join(' "$HOME"/' + d for d in AGENT_DIRS[:-1]) + '; do '
                   '[ -d "$td_dir" ] && PATH=$PATH:$td_dir; done; '
                   'for td_v in $(ls -1 "$HOME"/' + NVM_VERSIONS + " 2>/dev/null | grep -E '^v[0-9]+\\.[0-9]+\\.[0-9]+$' "
                   "| sort -t. -k1.2,1nr -k2,2nr -k3,3nr); do "
                   'td_dir="$HOME"/' + NVM_VERSIONS + '/$td_v/bin; [ -d "$td_dir" ] && PATH=$PATH:$td_dir; done; '
                   'export PATH; ')
# What an agent's sh there (its start's, its sign-in's, a look-up's) drops first: an SSH agent's socket and an X
# display a shared connection may carry (one a terminal opened, forwarding them, whatever this one asked)
AGENT_UNSET = ("SSH_AUTH_SOCK", "DISPLAY", "XAUTHORITY")
AGENT_CLEAN = "unset " + " ".join(AGENT_UNSET) + "; "
AGENT_PATH = (AGENT_CLEAN + 'td_login=$(. ~/.profile >/dev/null 2>&1 </dev/null; printf %s "$PATH"); '
              '[ -n "$td_login" ] && PATH=$td_login; ' + AGENT_MORE_PATH)


# A command VS Code has a stand-in for on PATH, and where those are (patterns of their real paths): it's looked past for
# the real one (find.ts SHIMMED and SHIM_GLOBS, the same: a test keeps them equal)
AGENT_SHIMMED = "copilot"
AGENT_SHIMS = ("*/copilot-shim/*", "*/github.copilot-chat/copilotCli/*")
AGENT_PAST_SHIM = ('td_shim() { case "$(readlink -f "$1" 2>/dev/null)" in ' + "|".join(AGENT_SHIMS) + ') return 0;; esac; return 1; }; ')

# Talpy Den's own copy of an agent there (Install Talpy Den's Copy): ~/.local/share/talpy-den/agents/NAME/VERSION/NAME
AGENT_COPY_DIR = (".local", "share", "talpy-den", "agents")
AGENT_VERSION = re.compile(r"[0-9][0-9A-Za-z.+-]{0,63}")
AGENT_INSTALLED = ("opencode",)  # (the agents Talpy Den installs a copy of)


def agent_which(ident, names, ended=(), copy=None):
    """Where each of names (an agent's command) is on the SSH host or in the
    container ident: {"found": {name: its path there, or None}}. One sh
    there looks them all up (command -v), on AGENT_PATH's PATH. One in a
    folder of fnm's for that one shell (~/.profile's `eval "$(fnm env)"`:
    fnm_multishells/<id>/bin, under $XDG_RUNTIME_DIR, gone once the
    connection ends) is fnm's default version's, which stays; not there,
    it isn't found. VS Code's stand-in for copilot is looked past, for the
    next one on that PATH. Then the same sh asks the watchers of the agents of
    the tokens ended (the core's lines of before there whose end it
    didn't see) to end them (agent_marks: no wait; the next start there
    names them again, and ends what still runs). With ended, "gone" too:
    those of them whose record isn't in a folder there that's yours alone
    (their agent ended, or never started: the core forgets them, as a
    start that named them would). With copy (a NAME): "copies", the paths of
    Talpy Den's own copies of it there (copies_script)."""
    command = which_script(names, ended, copy)
    p = place(ident)
    try:
        r = run_on(ident, command, stdin="")
    except subprocess.TimeoutExpired:
        message = f"{p.label} didn't answer within {RUN_TIMEOUT} s"
        return {"ok": False, "error": message, "message": message}
    except OSError as exc:
        message = cant_run(p, exc)
        return {"ok": False, "error": message, "message": message}
    found, answered, gone, copies = dict.fromkeys(names), False, [], []
    for line in r.stdout.splitlines():
        mark, _, rest = line.partition(" ")
        name, _, path = rest.partition(" ")
        if mark == AGENT_MARK and name in found:
            found[name], answered = (path if path.startswith("/") else None), True
        elif mark == AGENT_NOTE and name == "gone" and path in ended and path not in gone:
            gone.append(path)
        elif mark == AGENT_NOTE and name == "copy" and path.startswith("/"):
            copies.append(path)
    if not answered:
        message = outcome(ident, r)[1] if r.returncode else f"{p.label} gave no answer"
        return {"ok": False, "error": message, "message": message}
    return dict({"found": found}, **({"gone": gone} if ended else {}), **({"copies": copies} if copy else {}))


# Your own OpenCode's version there (agent_version), asked as a model server's chat starts with it: its path (a file
# found there), a file's stamp there (stat -L -c's time, size and inode: of the program a link there points to), how
# long it may take, what's read of its answer
AGENT_FILE = re.compile(r"/[^\0\r\n]{0,4095}")
AGENT_STAMP = re.compile(r"[0-9:]{1,80}")
AGENT_VERSION_TIMEOUT = 5
AGENT_SAID_MAX = 200


def version_script(path, stamp=None, copy=None):
    """agent_version's sh, on AGENT_PATH's PATH (as the agent's start's):
    the file at path stamped (stat -L -c, where there's one that takes it:
    the program a link points to; else "") and said (AGENT_MARK stamp
    STAMP); unless that's stamp (AGENT_MARK same: asked before as it is), a
    runnable file is asked `PATH --version` in the home folder, with a
    project's OpenCode config off (as a model server's agent runs it), with
    colour off (NO_COLOR, FORCE_COLOR unset: a coloured line isn't a
    version), its input closed, at most AGENT_VERSION_TIMEOUT s
    where `timeout` is there and takes it so (an older BusyBox's wants -t), and the first line it prints said (AGENT_MARK
    said LINE, at most AGENT_SAID_MAX characters). copy (a NAME): Talpy
    Den's copies of it there said too (copies_script). A path or a stamp that
    isn't one: ValueError."""
    if not AGENT_FILE.fullmatch(path or "") or (stamp is not None and not AGENT_STAMP.fullmatch(stamp)):
        raise ValueError("not a file's path, or not a stamp")
    copied = '; ' + copies_script(copy) if copy else ""
    return (AGENT_PATH + 'td_p=' + shlex.quote(path) + '; td_s=; [ -f "$td_p" ] && [ -x "$td_p" ] && '
            'td_s=$(stat -L -c %Y:%s:%i "$td_p" 2>/dev/null </dev/null); printf "%s stamp %s\\n" ' + AGENT_MARK + ' "$td_s"; '
            'if [ -n "$td_s" ] && [ "$td_s" = ' + shlex.quote(stamp or "") + ' ]; then printf "%s same\\n" ' + AGENT_MARK + '; '
            'elif [ -f "$td_p" ] && [ -x "$td_p" ]; then td_to=; command -v timeout >/dev/null 2>&1 && timeout '
            + str(AGENT_VERSION_TIMEOUT) + ' sh -c : </dev/null >/dev/null 2>&1 && td_to="timeout ' + str(AGENT_VERSION_TIMEOUT) + '"; td_v=$(cd 2>/dev/null; unset FORCE_COLOR; NO_COLOR=1 OPENCODE_CONFIG_PROJECT_DISABLE=1 OPENCODE_DISABLE_PROJECT_CONFIG=1 '
            '$td_to "$td_p" --version </dev/null 2>/dev/null | head -n 1 | cut -c 1-' + str(AGENT_SAID_MAX) + '); '
            'printf "%s said %s\\n" ' + AGENT_MARK + ' "$td_v"; fi' + copied)


def agent_version(ident, path, stamp=None, copy=None):
    """Your own OpenCode's version on the SSH host or in the container
    ident, as a model server's chat starts with it there (version_script:
    one sh): {"stamp": the file's ("" where it can't be told), "said": the
    first line its --version printed ("" none), or "same": True instead (the
    file is as stamp says: not asked again)}, with copy (a NAME) "copies":
    the paths of Talpy Den's copies of it there. Lines are read
    at their newlines alone (not as_text's): a carriage return the program
    prints is part of what it said, never a line of the answer's own."""
    command = version_script(path, stamp, copy)
    p = place(ident)
    try:
        r = run_on(ident, command, stdin=b"", binary=True)
    except subprocess.TimeoutExpired:
        message = f"{p.label} didn't answer within {RUN_TIMEOUT} s"
        return {"ok": False, "error": message, "message": message}
    except OSError as exc:
        message = cant_run(p, exc)
        return {"ok": False, "error": message, "message": message}
    out, copies = {}, []
    for line in r.stdout.decode("utf-8", "replace").split("\n"):
        mark, _, rest = line.partition(" ")
        what, _, value = rest.partition(" ")
        if mark == AGENT_MARK and what == "stamp" and "stamp" not in out:
            out["stamp"] = value if AGENT_STAMP.fullmatch(value) else ""
        elif mark == AGENT_MARK and "stamp" in out and not ({"said", "same"} & set(out)):
            if what == "same" and stamp and not value:
                out["same"] = True
            elif what == "said":
                out["said"] = value[:AGENT_SAID_MAX]
        elif mark == AGENT_NOTE and what == "copy" and value.startswith("/"):
            copies.append(value)
    if "stamp" not in out:
        r = subprocess.CompletedProcess(r.args, r.returncode, as_text(r.stdout), as_text(r.stderr))
        message = outcome(ident, r)[1] if r.returncode else f"{p.label} gave no answer"
        return {"ok": False, "error": message, "message": message}
    return dict(out, copies=copies) if copy else out


def copy_path(name, version):
    """Talpy Den's own copy of an agent there, from the home folder:
    .local/share/talpy-den/agents/NAME/VERSION/NAME (for sh, after "$HOME"/).
    A name it doesn't install, or a version that isn't one: ValueError."""
    if name not in AGENT_INSTALLED or not AGENT_VERSION.fullmatch(version or ""):
        raise ValueError("not an agent Talpy Den installs, or not a version")
    return "/".join(AGENT_COPY_DIR + (name, version, name))


def copies_script(name):
    """sh that says Talpy Den's own copies of an agent there, one of each
    version (AGENT_NOTE copy PATH each: a runnable file, yours, neither it
    nor its version's folder a link); which one to use is the core's to say."""
    if name not in AGENT_INSTALLED:
        raise ValueError("not an agent Talpy Den installs")
    return ('for p in "$HOME"/' + "/".join(AGENT_COPY_DIR + (name, "[0-9]*", name)) + '; do [ -f "$p" ] && [ -x "$p" ] '
            '&& [ ! -h "$p" ] && [ -O "$p" ] && [ ! -h "${p%/*}" ] && printf "%s copy %s\\n" ' + AGENT_NOTE + ' "$p"; done; :')


def which_script(names, ended=(), copy=None):
    """agent_which's sh: names looked up, then the watchers of ended asked to
    end their agents, those whose record isn't there said (agent_marks);
    copy (a NAME): Talpy Den's copies of it there said (copies_script). A
    token that isn't one, or more than AGENT_ENDED_MAX: ValueError."""
    ended = list(dict.fromkeys(ended))
    if any(not AGENT_TOKEN.fullmatch(t) for t in ended) or len(ended) > AGENT_ENDED_MAX:
        raise ValueError("not an agent's token")
    copied = '; ' + copies_script(copy) if copy else ""
    past = ""
    if AGENT_SHIMMED in names:
        past = ('if [ "$n" = ' + AGENT_SHIMMED + ' ] && td_shim "$p"; then p=; td_ifs=$IFS; IFS=:; set -f; for td_dir in $PATH; do '
                '[ -f "$td_dir/$n" ] && [ -x "$td_dir/$n" ] && ! td_shim "$td_dir/$n" && p=$td_dir/$n && break; done; set +f; IFS=$td_ifs; fi; ')
    return (AGENT_PATH + (AGENT_PAST_SHIM if past else "") + "for n in " + " ".join(shlex.quote(n) for n in names) + "; do "
            'p=$(command -v "$n"); '
            'case "$p" in */fnm_multishells/*/bin/"$n") p="$HOME"/' + FNM_DEFAULT + '/"$n";; esac; '
            '[ -f "$p" ] && [ -x "$p" ] || p=; ' + past +
            'printf "%s %s %s\\n" ' + AGENT_MARK + ' "$n" "$p"; done' + copied
            + ('; ' + AGENT_FOLDER + agent_marks(ended, say_gone=True) if ended else ''))


def agent_platform(ident):
    """The SSH host's or the container's machine and C library, for an
    agent's archive: {"machine": uname -m's, "musl": whether its C library
    is musl (ldd --version says so, or, with no GNU libc's ldd, a
    /lib/ld-musl-* is there)}; "other" for a machine that isn't Linux (a
    Mac's is arm64 too, and the archives are Linux's)."""
    p = place(ident)
    command = ('m=$(uname -m 2>/dev/null); [ "$(uname -s 2>/dev/null)" = Linux ] || m=other; l=$(ldd --version 2>&1 </dev/null); c=glibc; case $l in '
               '*musl*) c=musl;; *GNU*|*GLIBC*|*glibc*) ;; *) for f in /lib/ld-musl-*; do [ -e "$f" ] && c=musl; done;; '
               'esac; printf "%s platform %s %s\\n" ' + AGENT_MARK + ' "$m" "$c"')
    try:
        r = run_on(ident, command, stdin="")
    except subprocess.TimeoutExpired:
        message = f"{p.label} didn't answer within {RUN_TIMEOUT} s"
        return {"ok": False, "error": message, "message": message}
    except OSError as exc:
        message = cant_run(p, exc)
        return {"ok": False, "error": message, "message": message}
    for line in r.stdout.splitlines():
        words = line.split(" ")
        if len(words) == 4 and words[:2] == [AGENT_MARK, "platform"] and re.fullmatch(r"[A-Za-z0-9_]{1,32}", words[2]):
            return {"machine": words[2], "musl": words[3] == "musl"}
    message = outcome(ident, r)[1] if r.returncode else f"{p.label} gave no answer"
    return {"ok": False, "error": message, "message": message}


AGENT_INSTALL_TOOLS = ("cat", "mkdir", "rm", "mv", "chmod", "sha256sum", "tar", "gzip")  # (tar -z runs gzip)
AGENT_SUM = re.compile(r"[0-9a-f]{64}")


def install_script(name, version, checksum, label="the host"):
    """sh that unpacks an agent's archive (tar.gz, on its input: the core
    checked it, its checksum and its members) into Talpy Den's copy of it at
    version there (copy_path): its folders yours and not links (as
    AGENT_FOLDER's), 0700; kept in a new folder beside, and unpacked there
    only when its sha256 is checksum (what came is what the core checked;
    it's the file that's unpacked, so its size is needed twice for a
    moment), into a folder of its own (the archive's
    owners never kept, its modes left to the umask where tar takes
    --no-same-permissions; that folder and the program then checked to be
    yours), then moved in place of any copy of that version. The copies of
    older versions go then (a newer one, another Talpy Den's, stays). It says the
    copy's path (AGENT_MARK copy PATH), or why it couldn't (AGENT_MARK, then
    why, of label). A checksum that isn't one: ValueError."""
    path = copy_path(name, version)
    if not AGENT_SUM.fullmatch(checksum or ""):
        raise ValueError("not a sha256")
    folder = AGENT_COPY_DIR + (name,)
    missing = shlex.quote(f"wasn't found on {label}. Talpy Den needs it there to install {name}.")
    nowhere = shlex.quote(AGENT_MARK + f" Talpy Den can't install {name} on {label}: ~/" + "/".join(folder)
                          + " there isn't a folder only you can change.")
    broken = shlex.quote(AGENT_MARK + f" Talpy Den couldn't unpack {name} on {label}.")
    changed = shlex.quote(AGENT_MARK + f" Talpy Den couldn't install {name} on {label}: what came there didn't match its checksum.")
    return ('td_no() { printf \'%s The command %s %s\\n\' ' + AGENT_MARK + ' "$1" ' + missing + '; exit 1; }; '
            'for td_c in ' + " ".join(AGENT_INSTALL_TOOLS) + '; do command -v "$td_c" >/dev/null 2>&1 || td_no "$td_c"; done; '
            'td_ok() { [ -d "$1" ] && [ ! -h "$1" ] && [ -O "$1" ]; }; td_d=; '
            'td_mk() { td_p=$1; shift; for td_q; do td_p=$td_p/$td_q; '
            '[ -e "$td_p" ] || [ -h "$td_p" ] || (umask 077; mkdir "$td_p") 2>/dev/null; td_ok "$td_p" || return 1; done; '
            'chmod 700 "$td_p" 2>/dev/null && td_d=$td_p; }; '
            'case ${HOME-} in /?*) [ -d "$HOME" ] && [ -O "$HOME" ] && td_mk "$HOME" ' + " ".join(folder) + ';; esac; '
            '[ -n "$td_d" ] || { printf \'%s\\n\' ' + nowhere + '; exit 1; }; '
            # (a folder of its own, beside: never one a link or another process put there)
            'td_t=${td_d:?}/.install-$$; rm -rf "${td_t:?}"; (umask 077; mkdir "$td_t" "$td_t/c") 2>/dev/null '
            '|| { printf \'%s\\n\' ' + broken + '; exit 1; }; '
            '(umask 077; cat >"$td_t/a") 2>/dev/null; td_s=$(sha256sum <"$td_t/a" 2>/dev/null); '
            '[ "${td_s%% *}" = ' + checksum + ' ] || { rm -rf "${td_t:?}"; printf \'%s\\n\' ' + changed + '; exit 1; }; '
            # (as root too: the archive's owners never kept, nor its modes where tar can leave them to the umask;
            # then the folder made 0700 and it and the program checked to be yours)
            '(umask 077; td_np=; tar --help </dev/null 2>&1 | grep -q -e --no-same-permissions && td_np=--no-same-permissions; '
            'tar -xzf - -o $td_np -C "$td_t/c" <"$td_t/a") >/dev/null 2>&1 && chmod 700 "$td_t/c" && [ -O "$td_t/c" ] '
            '&& [ -f "$td_t/c/' + name + '" ] && [ ! -h "$td_t/c/' + name + '" ] && [ -O "$td_t/c/' + name + '" ] '
            '&& chmod 700 "$td_t/c/' + name + '" '
            '&& rm -rf "${td_d:?}/' + version + '" && mv "$td_t/c" "${td_d:?}/' + version + '" '
            '|| { rm -rf "${td_t:?}"; printf \'%s\\n\' ' + broken + '; exit 1; }; rm -rf "${td_t:?}"; '
            'for td_o in "${td_d:?}"/[0-9]*; do td_v=${td_o##*/}; [ -d "$td_o" ] && [ ! -h "$td_o" ] && [ "$td_v" != ' + version + ' ] '
            '&& [ "$(printf \'%s\\n\' "$td_v" ' + version + ' | sort -t. -k1,1n -k2,2n -k3,3n 2>/dev/null | { read -r td_l; printf %s "$td_l"; })" = "$td_v" ] '
            '&& rm -rf "$td_o"; done; '
            'printf \'%s copy %s\\n\' ' + AGENT_MARK + ' "$HOME"/' + path)


def agent_install(ident, version, checksum, name="opencode"):
    """{"argv": the command line here that unpacks the archive on its input
    (its sha256 checksum) into Talpy Den's copy of name at version on the
    SSH host or in the container ident (install_script), as an agent's line
    runs there}; a version or a checksum that isn't one: ValueError; a
    container that isn't running, or can't be asked: {"ok": False, "error"}."""
    line = install_script(name, version, checksum, place(ident).label)
    p = place(ident)
    if not p.container:
        return {"argv": ["ssh", "-o", "ServerAliveInterval=15", *ssh_options(), "-T", p.host, posix(line)]}
    found, why = running_container(p)
    if found is None:
        return {"ok": False, "error": why, "message": why}
    return {"argv": exec_line(p, line, found["user"])}


def agent_var(name):
    """Whether name may name an agent's key: a variable's name, neither the
    line's own (td_*) nor the shell's (AGENT_SHELL_VARS)."""
    return (isinstance(name, str) and AGENT_VAR.fullmatch(name) is not None
            and not name.startswith("td_") and name not in AGENT_SHELL_VARS)


def agent_names(names):
    """names (an agent's keys, by name), each once, but those of AGENT_UNSET; a
    name that isn't one (agent_var), or more than AGENT_VARS_MAX: ValueError."""
    names = list(dict.fromkeys(names))
    odd = [n for n in names if not agent_var(n)]
    if odd:
        raise ValueError(f"not a variable's name: {odd[0]!r}")
    if len(names) > AGENT_VARS_MAX:
        raise ValueError(f"more than {AGENT_VARS_MAX} variables")
    return [n for n in names if n not in AGENT_UNSET]


def agent_login(names=()):
    """AGENT_PATH, and with names (the variables an agent's sign-in methods
    name: its own keys) those too, from the same one reading of ~/.profile
    in a subshell: each as the login sets it there, exported; one it leaves
    unset or empty stays as it was. A value is quoted for the eval by sh
    itself (its ' as '\\'') and printed by its own printf: never on a
    command line, here or there. A name that isn't one: ValueError; one
    of AGENT_UNSET's stays unset."""
    names = agent_names(names)
    if not names:
        return AGENT_PATH
    read = ["PATH"] + [n for n in names if n != "PATH"]
    return (AGENT_CLEAN + 'td_vars=$(. ~/.profile >/dev/null 2>&1 </dev/null; for td_n in ' + " ".join(read) + '; do '
            r'eval "td_v=\${$td_n-}"; [ -n "$td_v" ] || continue; td_q=; while :; do case $td_v in '
            r"""*"'"*) td_q=$td_q${td_v%%"'"*}"'\\''"; td_v=${td_v#*"'"};; *) td_q=$td_q$td_v; break;; esac; done; """
            r"""printf "%s='%s' " "$td_n" "$td_q"; done); [ -n "$td_vars" ] && eval "export $td_vars"; """
            + AGENT_MORE_PATH)


AGENT_KILL_AFTER = 3  # s from an agent's SIGTERM to its SIGKILL there (process.ts KILL_AFTER_MS)
# s a start there waits at most for the agents of before to end (the core adds this and a second, END_WAIT_MS, to the
# agent's start limit: machine.ts)
AGENT_END_WAIT = 10
AGENT_TOKEN = re.compile(r"[0-9a-f]{32}")  # an agent process's there (machine.ts TOKEN)
AGENT_ENDED_MAX = 16  # tokens a line ends first, at most (machine.ts ENDED_MAX)
AGENT_TOOLS = ("sh", "cat", "sleep", "rm", "mkdir", "chmod")  # what the sh there needs besides the agent
# A line the sh of an agent's line there prints before the agent starts, of what the core logs (process.ts
# AGENT_NOTE): "no-records", no folder there is only yours, so no record of the agent is kept
AGENT_NOTE = "@@talpy-den-note@@"

# A process's identity there, for sh (one copy in each sh that needs it): td_lx set on Linux, where /proc/PID/stat
# says a process's start time (its 22nd field: a pid used again has another); td_st PID sets td_s to it, else fails
# (no such process, or a zombie's); td_id PID sets td_s to it, "x" when it's gone, "-" where it can't be known;
# td_up PID START: whether that process runs (where START is "-": whether one with that pid does); td_is PID START:
# whether that very process runs (never true where it can't be known), what a kill asks first
AGENT_IDENTITY = (
    'td_lx=; [ -r /proc/self/stat ] && td_lx=1; '
    'td_st() { td_s=; [ -n "$td_lx" ] && read -r td_s <"/proc/$1/stat" || return 1; td_s=${td_s##*) }; '
    'case $td_s in [ZX]*) return 1;; esac; set -- $td_s; td_s=${20}; } 2>/dev/null; '
    'td_id() { if [ -n "$td_lx" ]; then td_st "$1" || td_s=x; else td_s=-; fi; }; '
    'td_up() { if [ "$2" = - ]; then kill -0 "$1" 2>/dev/null; else td_st "$1" && [ "$td_s" = "$2" ]; fi; }; '
    'td_is() { [ "$2" != - ] && td_up "$1" "$2"; }; ')

# The records' folder there, td_d: $XDG_RUNTIME_DIR/talpy-den/agents, else ~/.local/state/talpy-den/agents (never
# ~/.cache: other programs, a container say, are sometimes given that, and a record says what to end), each folder
# on the way yours and not a link ($HOME may be one: the system's), the last one 0700; none (td_d empty) when no
# folder is only yours there (a $XDG_RUNTIME_DIR or $HOME another user could change, as an image's /tmp/runtime-…)
AGENT_FOLDER = (
    'td_ok() { [ -d "$1" ] && [ ! -h "$1" ] && [ -O "$1" ]; }; td_d=; '
    'td_mk() { td_p=$1; shift; for td_q; do td_p=$td_p/$td_q; '
    '[ -e "$td_p" ] || [ -h "$td_p" ] || (umask 077; mkdir "$td_p") 2>/dev/null; td_ok "$td_p" || return 1; done; '
    'chmod 700 "$td_p" 2>/dev/null && td_d=$td_p; }; '
    'case ${XDG_RUNTIME_DIR-} in /?*) td_ok "$XDG_RUNTIME_DIR" && td_mk "$XDG_RUNTIME_DIR" talpy-den agents;; esac; '
    '[ -n "$td_d" ] || case ${HOME-} in /?*) [ -d "$HOME" ] && [ -O "$HOME" ] && td_mk "$HOME" .local state talpy-den agents;; esac; ')
# (an agent's line's: when there's none, it says so first)
AGENT_NO_RECORDS = '[ -n "$td_d" ] || printf \'%s no-records\\n\' ' + AGENT_NOTE + '; '
# (and, after AGENT_FOLDER: the config files and records an older version left in ~/.cache/talpy-den after a crash, a
# day old or more, taken out of it while it's a folder of yours, not a link; no `find` there: left)
AGENT_OLD_LEFT = (
    'td_o=${HOME-}/.cache/talpy-den; td_ok "$td_o" && find "$td_o"/opencode-*.json "$td_o"/agents -type f '
    "\\( -name 'opencode-*.json' -o -name '" + "[0-9a-f]" * 32 + "*' \\) -mtime +0 -exec rm -f {} + </dev/null 2>/dev/null; ")


def agent_token():
    """A new agent process's token: random, naming its record there (no secret)."""
    return secrets.token_hex(16)


def agent_marks(ended, say_gone=False):
    """sh that asks the watchers of the agents of the tokens ended there to end them (after AGENT_FOLDER, which
    sets td_d): each one's record read (a plain file, never a link; its four fields pids, and start times or "-",
    else it goes) and its TOKEN.end made beside it (never through a link; one there stays). No wait, no signal: each
    watcher ends its own agent within a second or so. td_all: those marked, TOKEN:WPID:WSTART:APID:ASTART each.
    say_gone (a search's): each one with nothing at all at its record's name in that folder (one that's yours
    alone, checked: none, none said) said, AGENT_NOTE gone TOKEN: its agent ended there, or never started (its
    watcher removes the record once it ended; a line that never reached there made none)."""
    gone = ('if [ ! -e "$td_f" ] && [ ! -h "$td_f" ]; then printf \'%s gone %s\\n\' ' + AGENT_NOTE
            + ' "$td_e"; continue; fi; ') if say_gone else ''
    return (
        'td_n() { case $1 in ""|0*|*[!0-9]*) return 1;; esac; }; td_v() { [ "$1" = - ] || td_n "$1"; }; td_all=; '
        '[ -z "$td_d" ] || for td_e in ' + " ".join(ended) + '; do td_f=$td_d/$td_e; ' + gone +
        '[ -f "$td_f" ] && [ ! -h "$td_f" ] || continue; td_wp=; td_ws=; td_ap=; td_as=; '
        'read -r td_wp td_ws td_ap td_as <"$td_f"; '
        'if td_n "$td_wp" && td_v "$td_ws" && td_n "$td_ap" && td_v "$td_as"; then '
        '[ -h "$td_f.end" ] || [ -f "$td_f.end" ] || (set -C; umask 077; : >"$td_f.end") 2>/dev/null; '
        'td_all="$td_all $td_e:$td_wp:$td_ws:$td_ap:$td_as"; else rm -f "$td_f" "$td_f.end"; fi; done; ')


def agent_ending(ended, label):
    """sh that ends the agents of the tokens ended there (in the outer sh, before the agent's line starts): their
    watchers asked first (agent_marks), then one wait for them all (AGENT_END_WAIT s at most) till none runs: one
    whose watcher is gone it ends itself (SIGTERM, SIGKILL AGENT_KILL_AFTER s on), that very process only. Then their
    records go. One still running then, or a sleep that fails, fails the start with a line for the core, the records
    kept (the core keeps the tokens)."""
    busy = shlex.quote(AGENT_MARK + f" An agent Talpy Den started on {label} before is still ending. "
                                    "Try again in a moment.")
    slept = shlex.quote(AGENT_MARK + f" The command sleep failed on {label} while an agent Talpy Den started there "
                                     "before was ending. Try again in a moment.")
    return (
        agent_marks(ended) +
        'td_k=0; while [ -n "$td_all" ]; do td_m=; for td_x in $td_all; do '
        'td_x=${td_x#*:}; td_wp=${td_x%%:*}; td_x=${td_x#*:}; td_ws=${td_x%%:*}; td_x=${td_x#*:}; '
        'td_ap=${td_x%%:*}; td_as=${td_x#*:}; '
        'if td_up "$td_wp" "$td_ws"; then td_m=1; elif td_is "$td_ap" "$td_as"; then td_m=1; '
        'if [ "$td_k" -lt ' + str(AGENT_KILL_AFTER) + ' ]; then kill -TERM "$td_ap"; else kill -KILL "$td_ap"; fi 2>/dev/null; '
        'fi; done; [ -n "$td_m" ] || break; '
        '[ "$td_k" -lt ' + str(AGENT_END_WAIT) + ' ] || { printf \'%s\\n\' ' + busy + '; exit 1; }; '
        'td_k=$((td_k + 1)); "$td_sl" 1 || { printf \'%s\\n\' ' + slept + '; exit 1; }; done; '
        'for td_x in $td_all; do td_f=$td_d/${td_x%%:*}; rm -f "$td_f" "$td_f.end"; done; ')


# The watcher of an agent's line there: its own sh (exec'd without the keys), given the token, the records' folder,
# sleep, the agent's and the cat's pids and start times, and the agent's config file (agent_input's: none, "").
# It writes the record (a new file, 0600: never through a link), then looks each second: once the cat is gone the
# agent gets SIGTERM a second on, once TOKEN.end is there at once, and SIGKILL AGENT_KILL_AFTER s after that; once the
# agent is gone it ends the cat, removes the record, and the config file, from its folder while that's still yours
# and not a link. A sleep that fails ends it there, its record and the config kept (a later line can end the agent)
AGENT_WATCHER = (
    'td_t=$1; td_d=$2; td_sl=$3; td_a=$4; td_as=$5; td_w=$6; td_ws=$7; ' + AGENT_IDENTITY +
    'td_r=; if [ -n "$td_d" ]; then td_r=$td_d/$td_t; umask 077; td_id $$; '
    '(set -C; printf \'%s %s %s %s\\n\' $$ "$td_s" "$td_a" "$td_as" >"$td_r") 2>/dev/null || td_r=; fi; '
    'td_n=0; while td_up "$td_a" "$td_as"; do '
    'if [ "$td_n" -gt 0 ]; then td_n=$((td_n + 1)); case $td_n in 2) kill -TERM "$td_a";; '
    + str(2 + AGENT_KILL_AFTER) + ') kill -KILL "$td_a";; esac; '
    'elif ! td_up "$td_w" "$td_ws"; then td_n=1; '
    'elif [ -n "$td_r" ] && [ -f "$td_r.end" ]; then td_n=2; kill -TERM "$td_a"; fi; '
    '"$td_sl" 1 || exit 0; done; td_up "$td_w" "$td_ws" && kill "$td_w"; [ -z "$td_r" ] || rm -f "$td_r" "$td_r.end"; '
    'td_c=${8-}; td_cd=${td_c%/*}; [ -z "$td_c" ] || { [ -d "$td_cd" ] && [ ! -h "$td_cd" ] && [ -O "$td_cd" ] && rm -f "$td_c"; }')


# A key of Talpy Den's own for the agent (a model server's): its variable's name (--stdin-env NAME); the key comes as
# the session's first line, never on a command line. A file the agent reads (OpenCode's config: --config-file PATH):
# ~/.local/state/talpy-den/agents/NAME there, its text as the next line, base64. Never in ~/.cache: a program given that
# (a container) could change the address in it, and get the key
AGENT_STDIN_ENV = re.compile(r"[A-Z_][A-Z0-9_]*")
AGENT_CONFIG_DIR = (".local", "state", "talpy-den", "agents")
AGENT_CONFIG_PATH = re.compile(r"~/\.local/state/talpy-den/agents/([A-Za-z0-9][A-Za-z0-9._-]{0,127})")


def agent_input(stdin_env, config, label):
    """sh that reads what the core sends first on the session's input, before
    anything else reads it (the relay's cat): the key line (stdin_env: kept in
    td_key, a variable of the sh's own, never exported, so neither the cat,
    the watcher nor any command run before the agent has it), then the
    config line (config: the file's path, AGENT_CONFIG_DIR's NAME), decoded
    into that file: in AGENT_CONFIG_DIR, each folder yours and not a link
    (as AGENT_FOLDER's), 0700; the file made anew, 0600, never written
    through a link. A name that isn't one: ValueError."""
    if stdin_env is not None and (not AGENT_STDIN_ENV.fullmatch(stdin_env) or stdin_env in AGENT_UNSET):
        raise ValueError(f"not a variable's name: {stdin_env!r}")
    name = None
    if config is not None:
        m = AGENT_CONFIG_PATH.fullmatch(config)
        if not m or m.group(1) in (".", ".."):
            raise ValueError(f"not a config file's path: {config!r}")
        name = m.group(1)
    if stdin_env is None and name is None:
        return ""
    lost = shlex.quote(AGENT_MARK + f" Talpy Den couldn't pass the agent its settings on {label}.")
    out = ""
    if stdin_env is not None:
        out += "IFS= read -r td_key || { printf '%s\\n' " + lost + "; exit 1; }; "
    if name is not None:
        nowhere = shlex.quote(AGENT_MARK + f" Talpy Den can't write the agent's settings on {label}: "
                                           "~/" + "/".join(AGENT_CONFIG_DIR) + " there isn't a folder only you can change.")
        unwritten = shlex.quote(AGENT_MARK + f" Talpy Den couldn't write the agent's settings on {label}.")
        out += ("IFS= read -r td_cfg || { printf '%s\\n' " + lost + "; exit 1; }; "
                # (td_mk sets td_d, the records' folder: kept aside)
                'td_rd=$td_d; td_d=; case ${HOME-} in /?*) [ -d "$HOME" ] && [ -O "$HOME" ] && td_mk "$HOME" '
                + " ".join(AGENT_CONFIG_DIR) + ';; esac; td_cf=$td_d; td_d=$td_rd; '
                '[ -n "$td_cf" ] || { printf \'%s\\n\' ' + nowhere + '; exit 1; }; td_cf=$td_cf/' + name + '; '
                'rm -f "$td_cf" && (set -C; umask 077; printf \'%s\\n\' "$td_cfg" | base64 -d >"$td_cf") 2>/dev/null '
                '|| { rm -f "$td_cf"; printf \'%s\\n\' ' + unwritten + '; exit 1; }; unset td_cfg; ')
    return out


def agent_exec(command, token=None, ended=(), names=(), label="the host", stdin_env=None, config=None):
    """sh that runs command (an agent's: a command first, exec'd: its pid is
    its sh's, its SIGINT and SIGQUIT as they came) with the session's input
    and output, and ends it once that input ends: the connection went
    (sshd, or the engine's exec, closes it then, and ends nothing: there's
    no terminal to hang up), or the core ended it; or once a later line
    asks, its token's (ended: those of lines whose end the core didn't see,
    a connection that went without a word, which sshd there may not notice
    for hours).
    - The input comes through a cat that says its pid first. Beside the
      agent a watcher (AGENT_WATCHER: forked by its sh before that execs the
      agent, then its own sh, its output nowhere) looks each second: once
      the cat is gone, or a later line asked, the agent gets SIGTERM (when
      its input ended, a second on: it may end on that) and,
      AGENT_KILL_AFTER s on, SIGKILL. One that ends on its own ends the cat,
      and the line exits with its status.
    - The record of the token: a file in a folder only you may change
      (AGENT_FOLDER: $XDG_RUNTIME_DIR/talpy-den/agents, else
      ~/.local/state/talpy-den/agents; each folder yours, none a link; 0700, the
      file 0600), with the watcher's and the agent's pid and start time
      (AGENT_IDENTITY), no key. Where no folder is only yours there is no
      record (the core logs that: AGENT_NOTE), and the agent ends only on its
      input's end. A later line ends the agents of before (agent_ending):
      their TOKEN.end first, then one wait for them all; one whose watcher
      is gone it ends itself. Only that very process (its pid and start
      time) is ever sent a signal, where that can be known (Linux):
      elsewhere only the watcher's own, its own children's, and nothing a
      later line asks.
    - The cat and the watcher run without the keys (names): the cat's sh
      unsets them, the watcher is a new sh exec'd after that.
    - A key of Talpy Den's (stdin_env: its variable's name) and a file the
      agent reads (config: its path there), read from the session's input
      before the cat starts (agent_input): the key is the agent's alone, set
      in its environment as it's exec'd; the file is removed as the agent
      ends (the watcher), or as the line fails before it starts. The agent's sh is a subshell of
      this one (its pid asked of a sh it starts), so the key, a variable
      never exported till then, reaches no process but the agent: not the
      cat, nor the watcher, nor any command's argv.
    - What it needs there besides sh's builtins (AGENT_TOOLS; base64 too
      for a config), looked up first: one that's missing fails the start
      with a line for the core (AGENT_MARK, then why, of label). POSIX sh
      only (dash, busybox's ash)."""
    token = token or agent_token()
    ended = list(dict.fromkeys(ended))
    if not AGENT_TOKEN.fullmatch(token) or any(not AGENT_TOKEN.fullmatch(t) for t in ended) \
            or len(ended) > AGENT_ENDED_MAX or token in ended:
        raise ValueError("not an agent's token")
    keys = agent_names(names)
    read = agent_input(stdin_env, config, label)
    drop = "unset " + " ".join(keys + (["td_key"] if stdin_env else [])) + "; " if keys or stdin_env else ""
    tools = AGENT_TOOLS + (("base64",) if config else ())
    missing = shlex.quote(f"wasn't found on {label}. Talpy Den needs it there to run an agent.")
    out = ('td_no() { printf \'%s The command %s %s\\n\' ' + AGENT_MARK + ' "$1" ' + missing + '; exit 1; }; '
           'for td_c in ' + " ".join(tools) + '; do command -v "$td_c" >/dev/null 2>&1 || td_no "$td_c"; done; '
           'td_sl=$(command -v sleep); ' + AGENT_IDENTITY + AGENT_FOLDER + AGENT_NO_RECORDS + AGENT_OLD_LEFT
           + (agent_ending(ended, label) if ended else "") + read)
    give = 'export ' + stdin_env + '="$td_key"; unset td_key; ' if stdin_env else ""
    cf = ' "$td_cf"' if config else ''
    inner = ('td_t=' + token + '; td_a=$(exec sh -c \'echo $PPID\' </dev/null); read -r td_w || '
             + ('{ rm -f "$td_cf"; exit 1; }; ' if config else 'exit 1; ') +
             'td_id "$td_a"; td_as=$td_s; td_id "$td_w"; td_ws=$td_s; '
             '( ' + drop + 'exec sh -c ' + shlex.quote(AGENT_WATCHER) + ' td-watch "$td_t" "$td_d" "$td_sl" '
             '"$td_a" "$td_as" "$td_w" "$td_ws"' + cf + ' ) </dev/null >/dev/null 2>&1 & ' + give + 'exec ' + command)
    # (the command ends its line: whatever it ends with, the subshell's ) comes after)
    return out + ('{ ' + drop + "sh -c 'echo $PPID' </dev/null; exec cat; } 2>/dev/null | ( " + inner + '\n)')


def agent_script(command, names=(), token=None, ended=(), label="the host", stdin_env=None, config=None):
    """The sh that runs command (an agent's) on an SSH host or in a
    container: on AGENT_PATH's PATH, with names from the login there
    (agent_login), in sh's place (agent_exec)."""
    return agent_login(names) + agent_exec(command, token, ended, names, label, stdin_env, config)


def agent_line(ident, command, names=(), ended=(), stdin_env=None, config=None):
    """{"argv": the command line here that runs command (POSIX shell, as the
    core builds it: `env K=V … bin args`, a command first, as exec takes
    it) on the SSH host or in the container ident (agent_script: its stdin
    and stdout piped, no terminal), "token": its own}: ssh -T in batch mode
    (it never asks and forwards nothing; ServerAliveInterval first, as ssh
    keeps an option's first value), or the engine's exec -i (over ssh for a
    host's) as the container's user, asked anew (one inspect: a container
    made again may have another user). The agents of the tokens ended (the
    core's lines of before there, whose end it didn't see) end there first.
    A container that isn't running, or can't be asked: {"ok": False,
    "error"} in --attach's words. command shows in ssh's argv here and sh's
    there: no secret goes in it. stdin_env, config: a key and a file of
    Talpy Den's for the agent, which the core writes first on the line's
    input (agent_input)."""
    p = place(ident)
    token = agent_token()
    line = agent_script(command, names, token, ended, p.label, stdin_env, config)
    if not p.container:
        return {"argv": ["ssh", "-o", "ServerAliveInterval=15", *ssh_options(), "-T", p.host, posix(line)], "token": token}
    found, why = running_container(p)
    if found is None:
        return {"ok": False, "error": why, "message": why}
    return {"argv": exec_line(p, line, found["user"]), "token": token}


# Copilot CLI's chats VS Code started (the core's vscodeCopilot.ts, for this computer's): each has a
# vscode.metadata.json in the Copilot CLI's store, and VS Code's agent host says it runs in an entry (a JSON file with
# its pid) under its user data: a desktop's (~/.config/…, a Flatpak's) or its server's (Remote-SSH's ~/.vscode-server)
COPILOT_MARK = "@@talpy-den-copilot@@"
VSCODE_DATA = (".config/Code", ".config/Code - Insiders", ".config/VSCodium", ".config/Code - OSS",
               ".var/app/com.visualstudio.code/config/Code", ".var/app/com.visualstudio.code.insiders/config/Code - Insiders",
               ".var/app/com.vscodium.codium/config/VSCodium", ".var/app/com.visualstudio.code-oss/config/Code - OSS",
               ".vscode-server/data", ".vscode-server-insiders/data", ".vscodium-server/data")
COPILOT_ENTRIES_MAX = 64  # in a folder, at most (vscodeCopilot.ts ENTRIES_MAX)
COPILOT_ENTRY_LINES = 200  # of an entry, read for its pid, at most
COPILOT_TIMEOUT = 20  # (the core waits 45 s: host.ts COPILOT_CHECK_MS)


def copilot_session_ok(session_id):
    return (isinstance(session_id, str) and 0 < len(session_id) <= 255 and session_id not in (".", "..")
            and not re.search(r"[/\\\x00-\x1f\x7f]", session_id))


def copilot_vscode(ident, session_id):
    """Whether VS Code may have the Copilot CLI chat session_id of the SSH
    host's or the container's open: {"open": False} when VS Code didn't
    start it (no vscode.metadata.json in $COPILOT_HOME, else ~/.copilot), or
    no agent host of VS Code's there runs (each entry's pid looked at, a
    process that's there); True when one runs; None when it can't tell (no
    agent host's entries there at all). Only whether the file is there and
    each entry's pid are read (by sh itself, a line at a time: its "pid"
    and the digits after it), nothing else of either kept or sent. No
    answer: {"ok": False, "message"}, with "unreachable": True when nothing
    gets there (ssh's own failure, a container that isn't running or
    can't be used), not when it got there and said nothing in time."""
    p = place(ident)
    command = ('d=$COPILOT_HOME; case "$d" in /*) ;; *) d="$HOME"/.copilot;; esac; '
               '[ -f "$d"/session-state/' + shlex.quote(session_id) + '/vscode.metadata.json ] || '
               '{ echo ' + COPILOT_MARK + ' no; exit 0; }; '
               'seen=; for e in' + "".join(' "$HOME"/' + shlex.quote(f + "/agent-host/local-endpoint/entries") for f in VSCODE_DATA)
               + '; do [ -d "$e" ] || continue; seen=1; n=0; for f in "$e"/*.json; do '
               'n=$((n+1)); [ "$n" -le ' + str(COPILOT_ENTRIES_MAX) + ' ] || break; [ -f "$f" ] || continue; pid=; k=0; '
               'while [ -z "$pid" ] && [ "$k" -lt ' + str(COPILOT_ENTRY_LINES) + ' ] && { IFS= read -r l || [ -n "$l" ]; }; do '
               'k=$((k+1)); case $l in *\'"pid"\'*) r=${l#*\'"pid"\'}; r=${r#"${r%%[!:\t ]*}"}; pid=${r%%[!0-9]*};; esac; '
               'done <"$f"; [ -n "$pid" ] && [ "$pid" -gt 1 ] 2>/dev/null || continue; '
               'if [ -d /proc/"$pid" ] || kill -0 "$pid" 2>/dev/null; then echo ' + COPILOT_MARK + ' open; exit 0; fi; '
               'done; done; [ -n "$seen" ] && echo ' + COPILOT_MARK + ' closed || echo ' + COPILOT_MARK + ' unknown')
    try:
        r = run_on(ident, command, stdin="", timeout=COPILOT_TIMEOUT)
    except subprocess.TimeoutExpired:
        message = f"{p.label} didn't answer within {COPILOT_TIMEOUT} s"
        return {"ok": False, "error": message, "message": message}
    except OSError as exc:
        message = cant_run(p, exc)
        return {"ok": False, "error": message, "message": message, "unreachable": True}
    said = {"no": False, "closed": False, "open": True, "unknown": None}
    for line in r.stdout.splitlines():
        mark, _, word = line.strip().partition(" ")
        if mark == COPILOT_MARK and word in said:
            return {"open": said[word]}
    message = outcome(ident, r)[1] if r.returncode else f"{p.label} gave no answer"
    unreached = r.returncode == 255 or bool(p.container and container_problem(p, r.returncode, r.stderr)[0])
    return {"ok": False, "error": message, "message": message, **({"unreachable": True} if unreached else {})}


# ---------------------------------------------------------------- container lists


def picked_names(picked, host=None):
    """The picked containers of one place (host None: this computer), as
    talpy_den.list_containers takes them (engine:name)."""
    out = []
    for ident in picked:
        m = CONTAINER.match(ident)
        if m and m.group(3) == host:
            out.append(m.group(1) + ":" + m.group(2))
    return out


def containers_here(days=td.CONTAINER_DAYS, picked=()):
    """This computer's containers (talpy_den.list_containers): {"containers", "notes"}."""
    found = td.list_containers(td.cache_dir(Path.home()), Path.home(), days, picked_names(picked))
    remember_users(found["containers"])
    return found


def host_containers(host, days=td.CONTAINER_DAYS, picked=()):
    """An SSH host's containers, listed there (talpy_den.py --list-containers):
    {"ok", "host", "containers", "notes", "at"} (their ids end in @host), kept
    for the next start (cached_host_containers), or {"ok": False, "error"}."""
    host = check_host(host)
    if CONTAINER.match(host):
        raise ValueError(f"not an SSH host: {host}")
    names = picked_names(picked, host)
    answer = host_answer(host, ["--list-containers", str(days)] + (["--picked", ",".join(names)] if names else []))
    if not answer["ok"]:
        return {"ok": False, "host": host, "error": answer["message"] or f"{host} couldn't list its containers"}
    listed = answer.get("containers") if isinstance(answer.get("containers"), list) else []
    found = [host_container(dict(c, id=c["id"] + "@" + host), host) for c in listed
             if isinstance(c, dict) and isinstance(c.get("id"), str)]
    out = {"containers": [c for c in found if c],
           "notes": [dict(n, message=reason(n.get("message"))) for n in answer.get("notes") or [] if isinstance(n, dict)],
           "at": int(time.time() * 1000)}
    remember_users(out["containers"])

    def keep(saved):
        hosts = saved.get("hosts") if isinstance(saved.get("hosts"), dict) else {}
        hosts[host] = out
        saved["hosts"] = hosts
    try:
        change_containers_file(keep)
    except OSError:
        pass
    return {"ok": True, "host": host, **out}


def host_container(c, host):
    """One of an SSH host's containers as its list says (its id
    ENGINE:NAME@host), with its engine and name from that id; None for one
    whose id isn't a container of host's (an SSH destination such as root@lab,
    a container on another host): a host's list names its own containers only."""
    m = CONTAINER.fullmatch(c.get("id")) if isinstance(c, dict) and isinstance(c.get("id"), str) else None
    if not m or m.group(3) != host:
        return None
    return dict(c, engine=m.group(1), name=m.group(2), host=host)


def cached_host_containers():
    """The SSH hosts' container lists as they were last fetched: {host: {"containers", "notes", "at"}}."""
    saved = td.read_json(containers_file())
    hosts = saved.get("hosts") if isinstance(saved, dict) else None
    out = {}
    for h, v in hosts.items() if isinstance(hosts, dict) else ():
        if isinstance(v, dict) and HOST_NAME.match(h) and not CONTAINER.match(h):
            found = [host_container(c, h) for c in v["containers"]] if isinstance(v.get("containers"), list) else []
            out[h] = dict(v, containers=[c for c in found if c])
    return out


def hosts_and_containers(days=td.CONTAINER_DAYS, picked=(), containers=True):
    """--hosts: ~/.ssh/config's hosts, this computer's containers (unless
    not containers: then no engine is asked anything) and the hosts' last
    container lists."""
    out = {"ok": True, "hosts": ssh_hosts(), "containers": [], "notes": [], "hostContainers": {}}
    if containers:
        out.update(containers_here(days, picked))
        out["hostContainers"] = cached_host_containers()
    return out


def explain(host, code, stderr):
    """A sentence for why talking to host (or working in a container) failed."""
    text = stderr.strip()
    last = reason(text.splitlines()[-1]) if text else ""
    low = text.lower()
    p = place(host)
    if p.container:
        why, _kind = container_problem(p, code, stderr)
        if why:
            return why
        if p.host is None:
            return f"{p.label}: {last}" if last else f"{p.label}: {p.engine} exec failed (exit {code})"
        host = p.host  # (else it's the ssh to its host that failed)
    if "host key verification failed" in low or "no matching host key" in low:
        return f"{host}'s host key isn't known yet. Run ssh {host} once in a terminal to accept it."
    if "permission denied" in low or "too many authentication failures" in low:
        return f"{host} refused the login. Talpy Den can't type a password: load your key into the agent (ssh-add) or run ssh {host} once in a terminal."
    if "administratively prohibited" in low:   # (sshd's MaxSessions: every check, watcher and read shares one connection)
        return f"{host} refused another ssh session (its sshd's MaxSessions): Talpy Den tries again in a moment."
    if "could not resolve hostname" in low or "name or service not known" in low:
        return f"Can't find {host} (DNS). Are you on the right network or VPN?"
    if any(s in low for s in ("connection timed out", "operation timed out", "no route to host",
                              "network is unreachable", "connection refused", "connection closed by")):
        return f"Can't reach {host}: {last}"
    if code == 127 or "python3: command not found" in low or "python3: not found" in low:
        return f"python3 isn't installed on {host}; Talpy Den needs it there."
    return f"{host}: {last}" if last else f"{host}: ssh failed (exit {code})"


def status(host, *args, **kw):
    """The widget's status of host (host_status's), its chats put in the jobs file too."""
    out = host_status(host, *args, **kw)
    publish_host_jobs(out)
    return out


def publish_host_jobs(out):
    """A host's or container's chats and accounts in the jobs file (talpy_den.py's, for other programs), on
    this computer's clock; none while it can't be reached (a check that failed). A chat of it you put aside
    as its row shows it (its marks are this computer's)."""
    try:
        p, now = place(out["host"]), int(time.time() * 1000)
        result = out.get("result") if out.get("ok") else None
        cache = td.cache_dir(Path.home())
        jobs = accounts = None
        if isinstance(result, dict):
            offset = now - (td.number(result.get("generatedAt")) or now)   # (as remember_answer has it)
            where = p.engine if p.container else "ssh"
            jobs = td.place_jobs(result.get("groups"), p.id, where, offset,
                                 holds=td.host_holds(cache, result.get("groups"), p.id), now_ms=now)
            accounts = td.place_accounts(result.get("groups"), p.id, where, offset)
        td.publish_jobs(td.jobs_file_path(Path.home(), cache), cache, p.id, jobs, now, accounts)
    except (OSError, ValueError, TypeError, KeyError):
        pass


# What this computer keeps of chats and plans (starred, queued or
# keeping going: kept here; the chats it had open, and when last; how long it keeps chats: Old chats) is noted on each host
# too, for the cleanup another computer runs there, or the host itself (talpy_den.note_kept, cleanup.kept_by_all): those of
# every machine, as one host may be there under two names, and a container may have this computer's chats. It's sent with a
# status check once it changed, once the host has it no more (a container made anew: --cleanup-noted asks), or after
# NOTE_AGAIN_S (how long a computer keeps chats counts there while it renews its note, cleanup.NOTE_HOLDS_DAYS, and one no
# computer renews goes after a year).
NOTE_ID_FILE = td.COMPUTER_ID
NOTE_ID = re.compile(r"^[0-9a-f]{32}$")
NOTED_DIR = "cleanup-noted"  # (state folder: what each host has noted of this computer)
NOTE_AGAIN_S = 30 * 86400


def note_by(host):
    """The word this computer's note goes by on host: random, so it says
    nothing of either, and another for each host (two of them may have one
    home folder: neither's note takes the other's place)."""
    path = td.state_dir(td.cache_dir(Path.home())) / NOTE_ID_FILE
    if not NOTE_ID.match(td.read_text(path) or ""):
        td.private_dir(path.parent)
        td.write_atomic(path, secrets.token_hex(16).encode(), 0o600)
    return hashlib.sha256(f"{td.read_text(path)}|{host}".encode()).hexdigest()[:32]


def noted_file(host):
    return td.state_dir(td.cache_dir(Path.home())) / NOTED_DIR / (check_host(host) + ".json")


def cleanup_note(host, always=False):
    """The note for host (talpy_den.py's and cleanup.py's --cleanup-note);
    "" when it has it already (always: with the cleanup's own run there, all
    the same) or it can't be made."""
    return note_for(host, always)[0]


def note_for(host, always=False):
    """(cleanup_note's note, whether host should have the one it was sent before)."""
    try:
        cache = td.cache_dir(Path.home())
        chats, plans = td.kept_on(cache, None)
        opened = td.opened_on(cache, None)
        path = td.state_dir(cache) / td.CLEANUP_SETTING_FILE
        setting = td.read_json(path)
        if setting is None and os.path.lexists(str(path)):
            return "", False
        days = td.cleanup_days(setting) if isinstance(setting, dict) and setting.get("mode") == "talpy" else None
        note = {"chats": sorted(chats), "plans": sorted(plans), "days": days or 0, "every": bool(days) and setting.get("every") is True}
        noted = td.read_json(noted_file(host))
        noted = noted if isinstance(noted, dict) else {}
        had = noted.get("opened") if isinstance(noted.get("opened"), dict) else {}
        some, name = bool(chats or plans or opened or days), os.uname().nodename
        if not always and all(noted.get(k, type(note[k])()) == note[k] for k in note) \
                and all(at - (td.number(had.get(c)) or 0) < td.OPENED_AGAIN_MS for c, at in opened.items()) \
                and (not some or noted.get("name") == name and 0 <= time.time() - (td.number(noted.get("at")) or 0) < NOTE_AGAIN_S):
            return "", some
        note.update({"opened": opened} if opened else {})
        by = note_by(host)
        return json.dumps(dict(note, by=by, computer=td.computer_word(cache), name=name, at=int(time.time() * 1000))), False
    except (OSError, ValueError):
        return "", False


def cleanup_noted(host, note):
    """host says that it has the note (none: that it has it no more, so the next check sends it again)."""
    try:
        if not note:
            os.unlink(str(noted_file(host)))
            return
        td.private_dir(noted_file(host).parent)
        sent = json.loads(note)
        td.write_json_atomic(noted_file(host), dict({k: sent[k] for k in ("chats", "plans", "days", "every", "name") if k in sent},
                                                    opened=sent.get("opened", {}), at=time.time()), private=True)
    except (OSError, ValueError):
        pass  # (it goes along with the next check again)


def host_status(host, done_hours=None, recent=None, tokens=True, usage_refresh=None, plans=None, memories=None,
                changed_files=False):
    """The widget's status of host, as talpy_den.py --remote prints it there."""
    host = check_host(host)
    args = ["--remote"]
    if done_hours is not None:
        args += ["--done-hours", str(done_hours)]
    if recent is not None:
        args += ["--recent", str(recent)]
    if plans is not None:
        args += ["--plans", str(plans)]
    if memories is not None:
        args += ["--memories", str(memories)]
    if not tokens:
        args.append("--no-tokens")
    if changed_files:  # (another coding agent's chat there changed files: talpy_den.py changed_files_of)
        args.append("--changed-files")
    if usage_refresh is not None:  # (the host's accounts' plan usage, fetched there)
        args += ["--usage-refresh", str(usage_refresh)]
    stars = td.starred_of(td.load_stars(td.cache_dir(Path.home())), host)  # (the stars are kept here)
    for kind in td.STAR_KINDS:
        if stars[kind]:
            args += [f"--starred-{kind}", ",".join(sorted(stars[kind]))]
    # (its chats that keep going are kept here too: listed there while they do, and how each stands)
    kept = [k for k in td.load_keep(td.cache_dir(Path.home()))["chats"] if k["host"] == host and "/" not in k["profile"]]
    if kept:
        args += ["--kept-chats", ",".join(f"{k['chat']}/{k['profile']}" for k in kept)]
    # (and the Recap's history setting: the plan windows that ended kept there follow it, as here)
    keep, since = td.history_setting(td.cache_dir(Path.home()))
    if not keep:
        args.append("--no-history")
    elif since:
        args += ["--history-since", str(since)]
    note, noted = note_for(host)
    if note:
        args += ["--cleanup-note", note]
    elif noted:
        args += ["--cleanup-noted", note_by(host)]
    started, p = time.time(), place(host)
    try:
        r = run_script(host, args, host_script(), STATUS_TIMEOUT)
    except subprocess.TimeoutExpired:
        return {"ok": False, "host": host, "error": f"{p.label} didn't answer within {STATUS_TIMEOUT} s.",
                "unreachable": True}
    except OSError as exc:
        return {"ok": False, "host": host, "error": cant_run(p, exc)}
    elapsed = int((time.time() - started) * 1000)
    if "\n" + td.REMOTE_MARK not in r.stdout:
        why, kind = paused_told(p, *container_problem(p, r.returncode, r.stderr), r.stderr) if p.container else (None, "")
        # (only ssh's own failure asks for a login: not the engine's "permission denied" on its socket there)
        login = p.host is not None and r.returncode == 255 and needs_login(r.stderr) and not why
        # (unreachable: ssh's own failure to connect, not a login it wants: nothing gets there now, an agent neither)
        out = {"ok": False, "host": host, "error": why or explain(host, r.returncode, r.stderr), "elapsedMs": elapsed,
               "login": login, "unreachable": p.host is not None and r.returncode == 255 and not login and not why}
        if kind in ("stopped", "paused", "gone"):  # (stopped: Start, and no checks until then; gone; paused)
            out[kind] = True
        return out
    result = answer_after_mark(r.stdout)
    if result is None or result.get("ok") and not readable(result):
        return {"ok": False, "host": host, "error": f"{p.label} sent an answer Talpy Den can't read.", "elapsedMs": elapsed}
    if not result.get("ok"):
        return {"ok": False, "host": host, "error": f"{p.label}: {reason(result.get('error')) or 'status failed'}", "elapsedMs": elapsed}
    if result.pop("cleanupNoted", noted) != noted:  # (it has the new one now, or has the last one no more)
        cleanup_noted(host, note)
    out = {"ok": True, "host": host, "result": chats_with_ids(result), "elapsedMs": elapsed,
           "loggedIn": p.host is not None and logged_in(p.host)}
    remember_answer(host, out)
    try:  # (its chats Claude moved to the background there under a new id: their stars, keeping going and go-ons follow)
        td.follow_host_moves(td.cache_dir(Path.home()), host, result.get("moved"), stars, kept,
                             result.get("movedCopies"))
    except (OSError, ValueError):
        pass
    return out


GROUP_LISTS = ("sessions", "recent", "starred", "sharedHere", "projects", "plans", "starredPlans", "memories", "instructions")
CHAT_WORDS = ("key", "sessionId", "chatId", "name", "cwd", "cwdShort", "profile", "profileDir", "kind", "entrypoint",
              "state", "reason", "waitingFor", "detail")
CHAT_FIGURES = ("since", "startedAt", "context", "costUsd", "pid")


def readable(result):
    """Is a host's answer in the shape everything reads it in (its lists, its chats' ids and words, its figures)? Its
    accounts and chats are worked with together with this computer's: one that isn't would take those down too."""
    def rows(value):
        return value is None or isinstance(value, list) and all(isinstance(v, dict) for v in value)

    def words(value, keys):
        return all(value.get(k) is None or isinstance(value[k], str) for k in keys)

    def figures(value, keys):
        return all(value.get(k) is None or td.number(value[k]) is not None for k in keys)

    def account(g):
        limits, named = g.get("limits"), [g.get("profiles") or [], g.get("profileKeys") or []]
        return isinstance(g.get("sessions"), list) and all(rows(g.get(k)) for k in GROUP_LISTS) \
            and words(g, ("id", "name", "title")) \
            and all(isinstance(p.get(k), str) for p in g.get("projects") or [] for k in ("path", "short")) \
            and all(words(s, CHAT_WORDS) and figures(s, CHAT_FIGURES) for s in g["sessions"]) \
            and all(isinstance(names, list) and all(isinstance(n, str) for n in names) for names in named) \
            and (limits is None or isinstance(limits, dict) and isinstance(limits.get("windows"), list) and rows(limits["windows"])
                 and all(td.number(w.get("pct")) is not None and figures(w, ("resetsAt",)) for w in limits["windows"]))
    return isinstance(result.get("groups"), list) and rows(result["groups"]) and all(map(account, result["groups"])) \
        and rows(result.get("hiddenGroups")) and figures(result, ("generatedAt", "dismissed")) and words(result, ("home",))


ROW_IDS = ("sessionId", "chatId")
ROW_FOLDERS = ("profileDir", "chatProfileDir", "slug")
ROW_PATHS = ("cwd", "path", "folder", "projectFolder")


def plain_row(s):
    """Is a host's chat, plan, memory or project named by words that go on as words of command lines here: its ids are ids
    (td.valid_id), its account's folder a folder's name, its paths no flags? (None yet: a chat just starting.)"""
    return isinstance(s, dict) and all(s.get(k) in (None, "") or td.valid_id(s[k]) for k in ROW_IDS) \
        and all(s.get(k) in (None, "") or td.valid_folder(s[k]) for k in ROW_FOLDERS) \
        and all(s.get(k) in (None, "") or not (isinstance(s[k], str) and (s[k].startswith("-") or "\0" in s[k])) for k in ROW_PATHS)


def chats_with_ids(result):
    """A host's answer without its chats whose id isn't a chat's, or what else
    of its lists isn't named as such a thing is (plain_row): the front ends
    pass these words on as words of command lines here, and a host's
    "--screenshot" was taken for that flag, a chat "*" for any chat."""
    for g in [g for k in ("groups", "hiddenGroups") if isinstance(result.get(k), list) for g in result[k]]:
        if not isinstance(g, dict):
            continue
        for key in GROUP_LISTS:
            if isinstance(g.get(key), list):
                g[key] = [s for s in g[key] if plain_row(s)]
        for key in ("chatProfile", "shareProfile"):
            if g.get(key) is not None and not td.valid_folder(g[key]):
                g[key] = ""
        if isinstance(g.get("profileKeys"), list):
            g["profileKeys"] = [k for k in g["profileKeys"] if td.valid_folder(k)]
    return result


# Each host's and container's last answer, kept for the next start: the
# widget shows it at once (dimmed, "updated 3 min ago") while its first check
# runs. In Talpy Den's state folder (td.host_answers), private to you (its
# chats are in it), never the cache: a click runs its commands there.


def answer_file(host):
    return td.host_answers(td.cache_dir(Path.home())) / (check_host(host) + ".json")


def remember_answer(host, out):
    """Keep host's answer (and how far its clock is from this one's) for --last."""
    try:
        path = answer_file(host)
        td.private_dir(path.parent)
        result = out.get("result") or {}
        offset = int(time.time() * 1000) - (td.number(result.get("generatedAt")) or int(time.time() * 1000))
        td.write_json_atomic(path, {"at": int(time.time() * 1000), "offset": offset, "answer": out}, private=True)
    except (OSError, ValueError, TypeError):
        pass


def forget_answer(host):
    """host was taken off the list: its last answer goes. (Taken off where
    nothing says so, it goes a month after it last came: td.tidy_pictures.)"""
    try:
        os.unlink(str(answer_file(host)))
    except (OSError, ValueError):
        pass


def last_answers(hosts):
    """The last answer kept for each of hosts that has one:
    {host: {"at": when, "offset": its clock's distance from this one's (ms), "answer": as --status gave it}}."""
    out = {}
    for host in hosts:
        try:
            # (kept as JSON, an answer may take 3 times its size, \uXXXX; one bigger was kept before ANSWER_MAX)
            if answer_file(host).stat().st_size > 3 * ANSWER_MAX:
                continue
            saved = td.STRICT.decode((td.read_plain(answer_file(host)) or b"").decode("utf-8"))
        except (OSError, ValueError, RecursionError):
            continue
        answer = saved.get("answer") if isinstance(saved, dict) else None
        if isinstance(answer, dict) and answer.get("ok") and isinstance(answer.get("result"), dict) and readable(answer["result"]):
            chats_with_ids(answer["result"])   # (one kept before ids were checked, too)
            out[host] = {"at": td.number(saved.get("at")) or 0, "offset": td.number(saved.get("offset")) or 0, "answer": answer}
    return out


def cant_run(p, exc):
    """Why the engine (or ssh) couldn't run at all."""
    if isinstance(exc, TooMuch):
        return f"{p.label} sent too much ({exc}): Talpy Den stopped reading it."
    if p.container and p.host is None:
        return f"{p.engine_title} isn't installed here." if isinstance(exc, FileNotFoundError) else f"Can't run {p.engine}: {exc}"
    return f"Can't run ssh: {exc}"


def last_line(text):
    lines = [l.strip() for l in text.split("\n") if l.strip()]
    return lines[-1] if lines else ""


def named_by(p, said):
    """A machine's reason, its name before it: whose words they are."""
    return said and f"{p.label}: {said}"


def outcome(host, r, named=False):
    """(ok, message) of a command run on host: its last line of output, or
    why it failed (named: as host_answer's). Only stdout says how it went: the
    host's shell may print warnings on stderr (e.g. about a missing locale)
    after it."""
    if r.returncode != 0:
        p = place(host)
        if r.returncode == 255 or (p.container and container_problem(p, r.returncode, r.stderr)[0]):
            return False, explain(host, r.returncode, r.stderr)
        said = reason(last_line(r.stderr) or last_line(r.stdout))
        return False, (named_by(p, said) if named else said) or f"exit {r.returncode}"
    return True, reason(last_line(r.stdout)) or "Done"


def run(host, command, stdin=None):
    """Run a shell command on host; (ok, last line of its output)."""
    p = place(host)
    try:
        r = ssh(host, command, stdin)
    except subprocess.TimeoutExpired:
        return False, f"{p.label} didn't answer within {RUN_TIMEOUT} s"
    except OSError as exc:
        return False, cant_run(p, exc)
    return outcome(host, r)


# What ssh says when it never got to the host. With anything else (or nothing) and its exit 255, the connection was
# there and went: what it carried may have been done
NEVER_CONNECTED = re.compile(r"host key|permission denied|authentication failures|administratively prohibited|"
                             r"could not resolve|name or service not known|connect to (host|address)|connection refused|"
                             r"no route to host|network is unreachable|banner exchange|kex_exchange", re.I)


def host_answer(host, args, name="talpy_den.py", also=(), timeout=RUN_TIMEOUT, named=False):
    """Run a script of this folder on host with args (it goes to python3's
    stdin, as for --status): its answer, {"ok", "message", ...}; "reached":
    False when the host (or the container) couldn't be reached, not when
    the script there said no or took too long (it got there: ssh gives up on
    a host it can't reach well before, ConnectTimeout and ServerAlive*), so
    it may have done it (a queued go-on starts again once it answers:
    jump.start_queued, talpy_den.requeue_reached); "lost": True when the
    connection went while the script ran there. named: the reason it gives has
    its name before it, where a front end shows it as why something didn't go.
    Your own text in args (TEXT_ARGS) goes on the stdin too, not in ssh's
    command (run_script)."""
    host = check_host(host)
    p = place(host)
    try:
        r = run_script(host, ["--remote", *args], host_script(name, also), timeout)
    except subprocess.TimeoutExpired:
        return {"ok": False, "timedOut": True, "message": f"{p.label} didn't answer within {timeout} s"}
    except OSError as exc:
        return {"ok": False, "reached": False, "message": cant_run(p, exc)}
    answer = answer_after_mark(r.stdout)
    if answer is not None:
        answer = {"message": "", **said_there(answer), "ok": bool(answer.get("ok"))}
        if named and not answer["ok"]:
            answer["message"] = named_by(p, answer["message"])
        return answer
    ok, message = outcome(host, r, named)
    if ok:  # it ran, but didn't answer as the script does
        return {"ok": False, "message": f"{p.label} sent an answer Talpy Den can't read."}
    # (ssh couldn't connect, or the container isn't running: not what the script said)
    unreached = r.returncode == 255 or (p.container and container_problem(p, r.returncode, r.stderr)[0])
    return {"ok": False, "message": message, **({"reached": False} if unreached else {}),
            **({"lost": True} if r.returncode == 255 and p.host and not NEVER_CONNECTED.search(r.stderr) else {})}


# Your own text for a host's script, a reply, a task's prompt, a note or
# answers: a command is seen in the process list by every user of the host
# (sh -c there) and of this computer (ssh's), the stdin isn't; it holds any
# length too (one argument of a command holds 128 KiB at most), and a login
# shell there never reads it. The permission hook's code (pane.py
# --hook-source) goes the same way: long, and no business of the process list.
# The chats a host's watcher looks at for Talpy Chat's windows (--chats)
# go the same way: their ids are no business of the host's process list;
# and so do the words you search for (--find, --find-replies), and the
# folders other agents' chats ran in (week.py --also: up to 200 of them,
# more than one word of a command holds), and what this computer keeps of
# a host's chats (--cleanup-note, --asker, --keep-chats, --keep-plans).
TEXT_ARGS = ("--text", "--prompt", "--note", "--answers", "--message", "--hook-source", "--history", "--chats",
             "--find", "--find-replies", "--also", "--cleanup-note", "--asker", "--keep-chats",
             "--keep-plans")


def with_texts(script, args):
    """(script, args) for PYTHON on a host: with a TEXT_ARGS value in args,
    the args without those texts, and the script with a line that gives it
    all its args there (Python 3.7's too) after PYTHON_CHECK, in ASCII:
    before 3.10, Python reading its script from stdin misreads a long line
    of other characters (a reply in Japanese: "SyntaxError: Non-UTF-8 code")."""
    texts = {i for i in range(1, len(args)) if args[i - 1] in TEXT_ARGS}
    if not texts:
        return script, args
    shown = [a for i, a in enumerate(args) if i not in texts and i + 1 not in texts]
    line = "import sys; sys.argv[1:] = %s\n" % ascii(args)
    if script.startswith(PYTHON_CHECK):
        return PYTHON_CHECK + line + script[len(PYTHON_CHECK):], shown
    return line + script, shown


def sent_script(script, args, xz=False):
    """(what goes on python3's stdin on a host, the args for its command
    line) for script (host_script's, or one of its own after PYTHON_CHECK)
    run there with args: the texts on stdin (with_texts), and the answer
    packed (ANSWER_PACKER) once PYTHON_CHECK has passed. xz: with xz, the
    script (the same for every call of a version: xz_program) after this
    call's own head, two xz streams that python3 there reads as one."""
    script, args = with_texts(script, list(args))
    head = PYTHON_CHECK if script.startswith(PYTHON_CHECK) else ""
    if head:
        line, nl, rest = script[len(head):].partition("\n")
        if line.startswith("import sys; sys.argv[1:] = "):   # (your texts first, as the script's own args)
            head, script = head + line + nl, rest
        else:
            script = script[len(head):]
    if xz and lzma is not None:
        return lzma.compress((head + ANSWER_PACKER).encode("utf-8"), preset=6) + xz_program(script), args
    return packed(head + ANSWER_PACKER + script), args


def run_script(host, args, script, timeout=RUN_TIMEOUT):
    """Run script on host (an SSH host or a container) with args: python3
    there gets it on its stdin (PYTHON, sent_script), so nothing is kept
    there. Its CompletedProcess as ssh's (text), its answer as the script
    printed it (inflated). Every script a host runs goes this way: the
    status, Talpy Chat's reads and sends, sharing, accounts, the watcher.
    TimeoutExpired and OSError (TooMuch) as run_on's. The code goes with xz
    where python3 there has lzma (lzma_there); one that says it has none
    (said_no_lzma: nothing ran) gets it again with zlib, and later calls at
    once. Nothing else sends a call again: one that may have run never is."""
    xz = lzma_there(host)
    stdin, shown = sent_script(script, args, xz)
    r = ssh(host, python_there(shown), stdin, timeout, binary=True)
    if xz and said_no_lzma(r, stdin):
        try:
            td.private_dir(no_lzma_file(host).parent)
            no_lzma_file(host).touch(mode=0o600)
            os.utime(str(no_lzma_file(host)))
        except OSError:
            pass
        stdin, shown = sent_script(script, args, False)
        r = ssh(host, python_there(shown), stdin, timeout, binary=True)
    return text_of(r)


# Talpy Chat's watcher of a host or a container (--watch): live.py there
# (sent on stdin, as the status script is), answering the moment a chat's
# session file or a permission request there changes, or after WATCH_S.
# Run again at once by the front end while it wants it (a Talpy Chat window
# of a chat there shows, or a chat Talpy Chat hooked there works or waits):
# a channel of the shared connection, a python3 waiting in inotify there.
# It also watches the chats of the windows that show (--chats): what they
# read of them, their transcripts and jobs' records, said in "wrote", so a
# window reads its conversation when it changed and not every few seconds
# in case (each read sends ~270 KB of code there: 2026-11-22). What it told
# of each is kept here (watch_told), not there.
WATCH_S = 50
WATCH_NAME = re.compile(r"^[A-Za-z0-9_.-]{1,40}$")
WATCH_CHAT = re.compile(r"^[A-Za-z0-9][A-Za-z0-9_-]{0,99}$")   # (live.CHAT_ID)
WATCH_TOLD_DIR = "watch"
WATCH_TOLD_NAMES = re.compile(r"[0-9a-f]{16}\.json|\..+\.tmp")
WATCH_TOLD_MAX = 200   # (other chats' stamps kept with a run's own)


def watch_told(host, name):
    """Where what host's watcher name told of its chats is kept (here)."""
    import hashlib
    return td.cache_dir(Path.home()) / WATCH_TOLD_DIR / (hashlib.sha1(f"{host} {name}".encode()).hexdigest()[:16] + ".json")


def keep_told(kept, told):
    """Write what a watcher told (watch_told's file); those not written for a while go (each VS Code window watches
    under a name of its own)."""
    with td.own_folder(kept.parent.parent, kept.parent.name) as folder:
        td.write_json_atomic(kept, told, private=True)
        td.let_go(folder, WATCH_TOLD_NAMES, PACKED_DAYS * 86400)


def watch(host, name, timeout=WATCH_S, chats=()):
    """What changed on host since what name was told last (live.py --wait
    --requests --remote there): {"ok", "host", "sessions", "requests",
    "changed": [chat ids], "urgent", "timeout"}, with chats (the ids of
    Talpy Chat's windows' chats there) "wrote": those whose transcript or
    job's record changed since the last answer; or {"ok": false, "error",
    "reached": false (ssh couldn't connect, the container isn't running)}.
    name: who asks (a hash the front end makes: it shows in the host's
    process list)."""
    host = check_host(host)
    if not WATCH_NAME.match(name or ""):
        raise ValueError(f"not a watcher's name: {name!r}")
    chats = sorted(set(c for c in chats if isinstance(c, str) and WATCH_CHAT.match(c)))   # (nothing else is a chat there)
    # (with this computer's name in it: two computers watching one host never share what they were told)
    import hashlib
    import socket
    name = hashlib.sha1(f"{socket.gethostname()} {name}".encode()).hexdigest()[:12]
    timeout = max(1, min(int(timeout), WATCH_S))
    script = PYTHON_CHECK + (HERE / "live.py").read_text(encoding="utf-8")
    args = ["--wait", "--requests", "--remote", "--as", name, "--timeout", str(timeout)]
    kept = watch_told(host, name)
    if chats:
        try:
            told = td.own_json(kept)
        except (OSError, ValueError):
            told = None
        told = told if isinstance(told, dict) else {}
        args += ["--chats", json.dumps({c: told[c] if isinstance(told.get(c), str) else "" for c in chats})]
    p = place(host)
    try:
        r = run_script(host, args, script, timeout + 15)
    except subprocess.TimeoutExpired:
        return {"ok": False, "host": host, "error": f"{p.label} didn't answer within {timeout + 15} s"}
    except OSError as exc:
        return {"ok": False, "host": host, "reached": False, "error": cant_run(p, exc)}
    answer = answer_after_mark(r.stdout)
    if answer is not None:
        stamps = answer.pop("stamps", None)
        if chats and isinstance(stamps, dict):
            try:
                # (with what an earlier run told of other chats: a run for the chats before can answer after this
                # one started; this run's own chats first, a few hundred at most)
                now = {c: stamps[c] for c in chats if isinstance(stamps.get(c), str)}
                try:
                    before = td.own_json(kept)
                except (OSError, ValueError):
                    before = None
                before = {c: v for c, v in before.items() if c not in now and isinstance(v, str)} \
                    if isinstance(before, dict) else {}
                keep_told(kept, dict(now, **dict(list(before.items())[:WATCH_TOLD_MAX])))
            except (OSError, ValueError, TypeError):
                pass   # (then the next run tells it again: one read more)
        if chats:
            answer["wrote"] = [c for c in answer.get("wrote") or [] if c in chats]
        return {**said_there(answer), "ok": bool(answer.get("ok")), "host": host}
    unreached = r.returncode == 255 or (p.container and container_problem(p, r.returncode, r.stderr)[0])
    return {"ok": False, "host": host, "error": explain(host, r.returncode, r.stderr), **({"reached": False} if unreached else {})}


def watch_options(args):
    """(name, timeout, chats) of --watch's options, in any order: --as NAME (needed), --timeout S (not a
    number: WATCH_S), --chats ID,ID...; None when they aren't those."""
    got = {}
    if len(args) % 2:
        return None
    for flag, value in zip(args[::2], args[1::2]):
        if flag not in ("--as", "--timeout", "--chats") or flag in got:
            return None
        got[flag] = value
    if "--as" not in got:
        return None
    timeout = got.get("--timeout", "")
    return got["--as"], int(timeout) if timeout.isdigit() else WATCH_S, [c for c in got.get("--chats", "").split(",") if c]


def run_status_script(host, args):
    """Run talpy_den.py on host with args: (ok, its message)."""
    answer = host_answer(host, args)
    return answer["ok"], answer["message"]


def vscode_account(host, config_dir):
    """Have VS Code's Claude on host run on the account whose folder is
    config_dir there (None: a plain ~/.claude), in the settings of its VS Code
    server, which windows connected to the host read: (ok, message)."""
    server = td.VSCODE_SERVERS.get(td.vscode_app()[1] or "", td.VSCODE_SERVERS["Code"])
    return run_status_script(host, ["--vscode-account", config_dir or "-", "--vscode-server", server])


def dismiss(host, session_id=None, kept=None):
    """Hide a finished chat in the host's list (or show all again). kept: the
    chat that keeps going it is (unkept)."""
    ok, message = run_status_script(host, ["--dismiss", session_id] if session_id else ["--undismiss-all"])
    return ok, unkept(host, [session_id, kept], message) if ok and session_id else message


def hide(host, kind, item_id=None, kept=None):
    """Hide a chat, plan, memory or project in the host's lists (kept on the
    host, as its status leaves them out there), or show that kind again.
    kept: the chat that keeps going a hidden chat is (unkept)."""
    ok, message = run_status_script(host, ["--hide", kind, item_id] if item_id is not None else ["--show-hidden", kind])
    return ok, unkept(host, [item_id, kept], message) if ok and kind == "chats" and item_id else message


def unkept(host, chats, message):
    """A chat of host you hid there (chats: the ids it may be kept under)
    doesn't go on by itself from here any more, and its queued go-on is
    cancelled (its Keep going is kept here; as for a chat of this computer,
    td.hide_item): message, saying so if it kept going."""
    words = td.stop_keeping_hidden(td.cache_dir(Path.home()), chats, host)
    return f"{(message or 'Hid this chat').rstrip('.')}. {words}" if words else message


def kept_arg(args):
    """args without "--kept CHAT_ID" (a stop's, an interrupt's or a hide's: the
    chat that keeps going it is), and that chat ("" if none)."""
    rest, kept = list(args), ""
    if "--kept" in rest:
        at = rest.index("--kept")
        if at + 1 < len(rest) and td.valid_id(rest[at + 1]):
            kept = rest[at + 1]
            del rest[at:at + 2]
    return rest, kept


def delete(host, kind, item, profile=None, describe=False):
    """Delete a chat, a plan or a memory of host (kind chat, plan, memory)
    to the host's Trash, or (describe) say what would go (sharing.delete
    there): its answer. Its stars and queued tasks, kept here, forget it
    (a plan's question says its queued tasks go too)."""
    args = ["--delete-" + kind, item] + (["--profile", profile] if profile else [])
    if describe:
        answer = host_answer(host, args + ["--describe"], "sharing.py", also=("accounts.py",))
    else:
        answer = sharing_answer(host, args, "the list shows whether it's still there")
    if describe and kind == "plan" and isinstance(answer.get("question"), str):
        more = td.plan_tasks_go(td.queued_for_plan(td.cache_dir(Path.home()), item, host))
        if more and answer.get("message") == answer["question"]:
            answer["message"] += more
        answer["question"] += more
    if answer["ok"] and not describe and not answer.get("stays"):  # (stays: another account there has a copy of it)
        td.forget_deleted(td.cache_dir(Path.home()), {"chat": "chats", "plan": "plans"}.get(kind, "memories"), item, host)
    return answer


def end(host, session_id, profile=None, busy=False):
    """Stop a chat that runs on host (talpy_den.stop_chat); only an idle one unless busy."""
    return run_status_script(host, ["--end", session_id] + (["--profile", profile] if profile else [])
                             + (["--busy"] if busy else []))


def end_args(args):
    """--end's words (HOST SESSION_ID [PROFILE]) and the chat --keep-off names ("" if none)."""
    words, keep_off, rest = [], "", list(args)
    while rest:
        a = rest.pop(0)
        if a == "--keep-off" and rest and td.valid_id(rest[0]):
            keep_off = rest.pop(0)
        elif a != "--busy":
            words.append(a)
    return words, keep_off


def interrupt(host, session_id, profile=None):
    """Interrupt a working chat in tmux on host, or a background one there (talpy_den.interrupt_chat_by_id)."""
    return run_status_script(host, ["--interrupt", session_id] + (["--profile", profile] if profile else []))


def agent_run(host, chat_id, agent_id, profile=None, open_it=True):
    """A chat's subagent on host: its run (talpy_den.agent_run there),
    saved here as Markdown and opened, as jump.show_agent_run does for one
    here: (ok, message, file)."""
    p = place(host)
    import jump
    args = ["--remote", "--agent-run", agent_id, "--chat", chat_id] + (["--profile", profile] if profile else [])
    try:
        r = run_script(host, args, host_script())
    except subprocess.TimeoutExpired:
        return False, f"{p.label} didn't answer within {RUN_TIMEOUT} s", None
    except OSError as exc:
        return False, cant_run(p, exc), None
    if "\n" + td.REMOTE_MARK not in r.stdout:
        return False, explain(host, r.returncode, r.stderr), None
    answer = answer_after_mark(r.stdout)
    if answer is None:
        return False, f"{p.label} sent an answer Talpy Den can't read.", None
    answer = said_there(answer)
    if not answer.get("ok") or not isinstance(answer.get("markdown"), str):
        return False, f"{p.label}: {answer.get('message') or 'no such subagent'}", None
    title = answer.get("title")
    path = jump.save_run(Path.home(), title if isinstance(title, str) else "", agent_id, answer["markdown"])
    if open_it:
        ok, why = jump.open_markdown(path)
        if not ok:
            return False, why, str(path)
    return True, f"{answer.get('message')} {where(host)}", str(path)


def sharing_answer(host, args, then="the chat shows the accounts it's on"):
    """sharing.py's answer on host to args, which change the accounts a chat or
    a plan is on, move a plan, or delete something (then: how you see later
    whether it was done). A connection that goes meanwhile takes the answer
    along, with the chat shared or moved all the same: it's asked once more then (--again:
    the same asked twice does it once, and waits till the first is over:
    sharing.one_at_a_time). No answer to that either, or none in time: it
    says that it may be done."""
    answer = host_answer(host, args, "sharing.py", also=("accounts.py",))
    if answer.get("lost"):
        answer = host_answer(host, [*args, "--again"], "sharing.py", also=("accounts.py",))
        unsure = answer.get("reached") is False
    else:
        unsure = answer.get("timedOut")
    if unsure:
        said = answer["message"].rstrip(".")
        answer["message"] = f"{said}. It may be done all the same: once {label(host)} answers, {then}."
    return answer


def share(host, chat_id, profile=None):
    """Share a chat with every account on host (sharing.py there), from
    profile's copy if given."""
    answer = sharing_answer(host, ["--share", chat_id] + (["--profile", profile] if profile else []))
    return answer["ok"], answer["message"]


def join_copies(host, chat_id):
    """Make the copies of a chat of host that came apart one again, there (sharing.join)."""
    answer = sharing_answer(host, ["--join", chat_id])
    return answer["ok"], answer["message"]


def who_has(host, chat_id):
    """The accounts of host that have a chat (sharing.who_has there), "on"."""
    answer = host_answer(host, ["--who", chat_id], "sharing.py")
    return {"ok": answer["ok"], "message": answer["message"], "on": answer.get("on") if isinstance(answer.get("on"), list) else []}


def account_changed(host, chat_id, answer):
    """A chat of host is on another account there now (answer: sharing.py's):
    that it keeps going and what's queued for it, which this computer keeps,
    go with it (talpy_den.chat_changed_account)."""
    profile, account = answer.get("profile"), answer.get("account")
    if answer["ok"] and isinstance(profile, str) and profile:
        try:
            td.chat_changed_account(td.cache_dir(Path.home()), chat_id, profile,
                                    td.clean_text(account, 80) if isinstance(account, str) else "", host,
                                    moved_ms=int(time.time() * 1000))
        except OSError:
            pass  # (it's looked at again at each check: look_after_host_kept)


def unshare(host, chat_id, profile):
    """Keep a shared chat of host only on profile; the host's other accounts lose it."""
    answer = sharing_answer(host, ["--unshare", chat_id, "--profile", profile])
    account_changed(host, chat_id, answer)
    return answer["ok"], answer["message"]


def continue_on(host, chat_id, profile, open_it=True, end_first=False):
    """Continue a chat of host on another account there: shared with it if
    needed, then reopened in a local terminal (ssh -t), or, without open_it,
    the command that reopens it there: (ok, message, command). end_first: an
    idle session that has it open there quits first (talpy_den.end_for_handover)."""
    answer = sharing_answer(host, ["--continue", chat_id, "--profile", profile] + (["--end-first"] if end_first else []))
    if not answer["ok"]:
        return False, answer["message"], None
    account_changed(host, chat_id, answer)
    command = answer.get("command")
    if not isinstance(command, str) or not command:
        return False, f"{label(host)} didn't say how to reopen it", None
    if not open_it:
        return True, answer["message"], command
    ok, message = open_remote(host, command)
    more = answer["message"].partition(". ")[2]  # (what else it says: a plan's older copy in the Trash there, say)
    return ok, f"{message}. {more}" if ok and more else message, command


def could_continue_on(host, chat_id, profile):
    """Whether continue_on with end_first could be, with nothing done yet (sharing.could_give there): (ok, why not)."""
    answer = host_answer(host, ["--continue", chat_id, "--profile", profile, "--describe"], "sharing.py")
    return answer["ok"], answer["message"]


def found_there(answer):
    """What a host found, its rows checked as its lists are (plain_row)."""
    rows = {k: [r for r in answer[k] if plain_row(r)] for k in ("results", "projects", "plans", "memories") if isinstance(answer.get(k), list)}
    return {"results": [], **{k: v for k, v in answer.items() if k != "results"}, **rows, "more": bool(answer.get("more"))}


def find(host, query):
    """The chats on host with every word of query (talpy_den.find_chats
    there), each with the command that reopens it there."""
    answer = host_answer(host, ["--find", query])
    return found_there(answer)


def find_replies(host, query):
    """Find a Chat's second search on host, of Claude's replies there
    (talpy_den.find_replies), each with the command that reopens it there;
    its first one reads every transcript there, so it gets longer (what it
    read by FIND_REPLIES_BUDGET there, "partial"). Stopped here (SIGTERM:
    stop_on_term ends the ssh), the host's python3 stops too, at its next
    transcript, as nobody reads its answer any more (reader_gone)."""
    answer = host_answer(host, ["--find-replies", query], timeout=FIND_REPLIES_TIMEOUT)
    return found_there(answer)


def plan_text(host, slug, profile=None):
    """A plan of host: {"ok", "title", "markdown", "where"} (talpy_den.plan_markdown there)."""
    return host_answer(host, ["--plan-text", slug] + (["--profile", profile] if profile else []))


def open_plan(host, slug, profile=None, open_it=True):
    """A plan of host, saved here as Markdown (a copy) and opened: (ok, message, file)."""
    import jump
    answer = plan_text(host, slug, profile)
    if not answer.get("ok") or not isinstance(answer.get("markdown"), str):
        return False, answer.get("message") or f"{label(host)} doesn't have that plan", None
    folder = jump.runs_folder(Path.home())
    # (the slug comes from the host's or container's answer: only safe characters go in a file name here)
    safe = lambda text: re.sub(r"[^A-Za-z0-9_.-]", "_", text).lstrip(".")
    path = folder / f"plan-{safe(host)}-{safe(slug)}.md"
    td.write_atomic(path, answer["markdown"].encode("utf-8", "replace"), 0o600)
    if open_it:
        ok, why = jump.open_markdown(path)
        if not ok:
            return False, why, str(path)
    return True, f"Opened the plan {answer.get('title') or slug} from {label(host)} (a copy)", str(path)


def plan_sharing(host, slug, profile, share_it, to=None):
    """Share a plan of host with its other accounts (or keep it on profile only), there."""
    args = (["--share-plan", slug] if share_it else ["--unshare-plan", slug]) + ["--profile", profile] \
        + (["--to", to] if to else [])
    answer = sharing_answer(host, args, "its plans show the accounts it's on")
    return answer["ok"], answer["message"]


def move_plan(host, slug, profile, into=None, back=False, setting=True, if_exists=None, describe=False):
    """Move a plan of host into a project's plans folder there, or back into
    the account's (sharing.move_plan there), or (describe) say what that
    would do: its answer. A starred one (the stars are kept here) stays
    starred under the name it gets, and a queued task (kept here too) takes
    it by that name."""
    args = ["--move-plan", slug, "--profile", profile] + (["--into", into] if into else []) \
        + (["--back"] if back else []) + ([] if setting else ["--no-setting"]) \
        + (["--if-exists", if_exists] if if_exists else []) + (["--describe"] if describe else [])
    if describe:
        return host_answer(host, args, "sharing.py", also=("accounts.py",))
    answer = sharing_answer(host, args, "its plans show where it is")
    if answer["ok"] and isinstance(answer.get("slug"), str) and td.PLAN_SLUG.match(answer["slug"]):
        import jump
        jump.follow_plan(td.cache_dir(Path.home()), slug, answer["slug"], host)
    return answer


def task(host, profile, folder, text="", plan=None, plan_profile=None, background=False, open_it=True,
         model=None, effort=None, mode=None):
    """A new chat on host's profile in folder there, with a task (and that
    model, effort and permission mode): in the background there, or in a terminal here (ssh
    -t), or (without open_it) the command that starts it there. {"ok",
    "message", "id" | "command"}."""
    args = ["--start-task" if background else "--task-command", folder or "~", "--profile", profile]
    if text:
        args += ["--prompt", text]
    if plan:
        args += ["--plan", plan] + (["--plan-profile", plan_profile] if plan_profile else [])
    if model:
        args += ["--model", model]
    if effort:
        args += ["--effort", effort]
    if mode:
        args += ["--permission-mode", mode]
    answer = host_answer(host, args)
    if background or not answer["ok"]:
        return answer
    command = answer.get("command")
    if not isinstance(command, str) or not command:
        return {"ok": False, "message": f"{label(host)} didn't say how to start it"}
    if not open_it:
        return {"ok": True, "message": "", "command": command}
    ok, message = open_remote(host, command)
    return {"ok": ok, "message": message}


# A picture pasted here for a task there goes to the host's pictures folder
# (talpy_den.images_dir there: its XDG_CACHE_HOME or ~/.cache), on python3's
# stdin. Pictures older than IMAGES_KEEP_DAYS go, as here (put_image_script:
# the folder through talpy_den's own functions, sent as text before this).
PUT_IMAGE = """
name, stem = sys.argv[1], sys.argv[1].rsplit(".", 1)
root = Path(os.environ.get("XDG_CACHE_HOME") or Path.home() / ".cache") / "talpy-den"
n = 1
with own_folder(root, "images") as folder:
    let_go(folder, re.compile(%r), %d * 86400)
    while True:
        put = name if n == 1 else "%%s-h%%d.%%s" %% (stem[0], n, stem[1])
        try:
            fd = os.open(put, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600, dir_fd=folder)
            break
        except FileExistsError:
            n += 1
with os.fdopen(fd, "wb") as f:
    f.write(sys.stdin.buffer.read())
sys.stdout.write("\\n%s " + json.dumps({"ok": True, "message": "", "path": str(root / "images" / put)}) + "\\n")
""" % (td.IMAGES_NAMES.pattern, td.IMAGES_KEEP_DAYS, td.REMOTE_MARK)
PICTURE_NAME = re.compile(r"^[0-9]{8}-[0-9]{6}(-[0-9]+)?\.(png|jpg|webp|gif)$")


def put_image_script():
    import inspect
    return "\n".join(["import contextlib, json, os, re, stat, sys, time", "from pathlib import Path",
                      *(inspect.getsource(f) for f in (td.private_dir, td.own_folder, td.let_go, td.take_out)), PUT_IMAGE])


def put_image(host, path):
    """Copy a picture pasted here (jump.py --paste-image) to host, for a task
    there: {"ok", "message", "path": the copy there, "local": path}."""
    p, picture = place(host), Path(path)
    if picture.parent != td.images_dir(Path.home()) or not PICTURE_NAME.match(picture.name) or not picture.is_file():
        return {"ok": False, "message": "That isn't a picture pasted into a task"}
    command = "python3 -I -c " + shlex.quote(put_image_script()) + " " + shlex.quote(picture.name)
    try:
        r = run_on(host, command, picture.read_bytes(), binary=True)
    except subprocess.TimeoutExpired:
        return {"ok": False, "message": f"{p.label} didn't answer within {RUN_TIMEOUT} s"}
    except OSError as exc:
        return {"ok": False, "message": cant_run(p, exc)}
    r = subprocess.CompletedProcess(r.args, r.returncode, r.stdout.decode("utf-8", "replace"),
                                    r.stderr.decode("utf-8", "replace"))
    there = (answer_after_mark(r.stdout) or {}).get("path")
    # (it goes into your message: the copy's own path, no other words)
    if isinstance(there, str) and there.startswith("/") and td.show_controls(there) == there \
            and re.sub(r"-h\d+(?=\.)", "", os.path.basename(there)) == picture.name:
        return {"ok": True, "message": "", "path": there, "local": str(picture)}
    ok, message = outcome(host, r)
    return {"ok": False, "message": f"{label(host)} sent an answer Talpy Den can't read." if ok else message}


def continue_chat(host, profile, chat_id, folder="", text="", ends_at=None, force=False):
    """Go on with host's chat a usage limit stopped, in the background there
    (talpy_den.continue_chat; ends_at: how long it waits for the chat's
    background commands; force: whatever its newest turn, a chat that keeps
    going whose turn broke off): {"ok", "message", "id"} (or "waits", "ended")."""
    args = ["--continue-chat", chat_id, "--profile", profile]
    if force:
        args.append("--force")
    if folder:
        args += ["--folder", folder]
    if text:
        args += ["--prompt", text]
    if ends_at is not None:
        args += ["--ends-at", str(int(ends_at))]
    return host_answer(host, args)


ACCOUNT_ACTIONS = ("--list", "--add", "--login", "--logout", "--remove", "--command", "--no-command", "--default",
                   "--hide", "--show")


def accounts(host, args):
    """accounts.py on host with args: its answer. A login (--add, --login)
    opens a terminal here running it there over ssh, unless --print-command
    asks for the command itself (the VS Code extension runs it in its own)."""
    if not args or args[0] not in ACCOUNT_ACTIONS:
        raise ValueError("not an accounts.py action: " + (args[0] if args else "none"))
    printing = "--print-command" in args
    args = [a for a in args if a != "--print-command"]
    answer = host_answer(host, args, "accounts.py")
    if args[0] == "--hide" and len(args) > 1 and answer["ok"]:  # (its chats that keep going are kept here: unkept)
        words = td.stop_keeping_account(td.cache_dir(Path.home()), lambda key: key == args[1], host)
        if words:
            answer["message"] = f"{str(answer.get('message') or 'Hid this account').rstrip('.')}. {words}"
    command = answer.pop("command", None)
    if not answer["ok"] or not isinstance(command, str) or not command:
        return answer
    if printing:
        return {**answer, "command": command}
    ok, message = open_remote(host, command)
    return {**answer, "ok": ok, "message": answer["message"] if ok else message}


def open_remote(host, command):
    """A local terminal running command on host (ssh -t: Claude needs a terminal).
    Not in batch mode: ssh may ask for a password or host key there."""
    p = place(host)
    import jump
    if p.container:  # (attach says so in the terminal when it isn't running)
        line = attach_line(host, command)
    else:
        line = " ".join(shlex.quote(a) for a in ["ssh", *ssh_options(batch=False), "-t", host, posix(command)])
    if not jump.open_terminal(str(Path.home()), line):
        return False, "No terminal found to open the chat in"
    return True, f"Opened a terminal {where(host)}"


def where(ident):
    """on HOST, in foo, in foo on HOST."""
    p = place(ident)
    return f"in {p.label}" if p.container else f"on {p.host}"


def needs_login(stderr):
    """Whether logging in once in a terminal (--login) would let the checks
    through: the host wants a password, a passphrase or a key the agent
    doesn't hold, or its host key isn't known yet."""
    low = stderr.lower()
    return any(s in low for s in ("permission denied", "too many authentication failures",
                                  "host key verification failed"))


def login_marker(host):
    """A file next to the shared connections saying you logged in to host
    through the widget (so it offers to disconnect), or None."""
    d = control_dir()
    return d / f"{check_host(host)}.login" if d else None


def logged_in(host):
    """Whether you logged in to host with --login and that connection is still open."""
    marker = login_marker(host)
    if marker is None or not marker.exists():
        return False
    try:
        r = subprocess.run(["ssh", *ssh_options(), "-O", "check", host], capture_output=True, timeout=10)
    except (OSError, subprocess.TimeoutExpired):
        return False
    return r.returncode == 0


def ssh_host_of(ident):
    """The SSH host an id reaches through: the host, or a container's host
    (a login there is that host's). This computer's containers have none."""
    p = place(ident)
    if p.host is None:
        raise ValueError(f"{p.label} is a container on this computer: there's nothing to log in to")
    return p.host


def login(host):
    """A terminal where you log in to host for the widget (login_here); for
    a container on an SSH host, to that host."""
    host = ssh_host_of(host)
    import jump
    line = " ".join(shlex.quote(a) for a in [sys.executable or "python3", "-I", str(HERE / "remote.py"),
                                             "--login-here", host])
    # (the window closes by itself once you're in; it stays when it failed)
    if not jump.open_terminal(str(Path.home()), line + " && exit"):
        return False, "No terminal found to log in"
    return True, f"Log in to {host} in the terminal"


def login_here(host):
    """Log in to host in this terminal: ssh asks for the password (passphrase,
    code, host key) itself, so it goes to ssh only. The connection stays as
    the one the checks share. Host keys are checked as always. Exit status:
    ssh's, or 1 when there's no private folder for the connection."""
    host = ssh_host_of(host)
    d = control_dir()
    if d is None:
        print("There's no private folder for the shared connection ($XDG_RUNTIME_DIR), so Talpy Den can't keep a login.")
        return 1
    print(f"Logging in to {host} for Talpy Den. Type what ssh asks for (password, passphrase, code):")
    print("it goes to ssh only, Talpy Den never sees it.\n")
    # The window closes once you're in, and what's left of its session gets
    # SIGHUP: the shared connection detaches from it, but the connection to a
    # jump host it goes through (ProxyJump) doesn't, and ended there (the
    # next check needed a new login). Ignored here, it's ignored there too.
    hup = signal.signal(signal.SIGHUP, signal.SIG_IGN)
    # ssh takes an option's first value: these go before the shared ones
    try:
        r = subprocess.run(["ssh", "-o", "ControlMaster=auto", "-o", f"ControlPersist={LOGIN_MINUTES}m",
                            "-o", "ForwardAgent=no", "-o", "ForwardX11=no",  # (whatever ~/.ssh/config says)
                            *ssh_options(batch=False), "-T", host, posix("true")])
    except OSError as exc:
        print(f"Can't run ssh: {exc}")
        return 1
    finally:
        signal.signal(signal.SIGHUP, hup)
    if r.returncode != 0:
        print(f"\nThe login to {host} didn't work (ssh exit {r.returncode}).")
        return r.returncode
    marker = login_marker(host)
    marker.touch(mode=0o600)
    os.chmod(str(marker), 0o600)
    print(f"\nLogged in. Talpy Den checks {host} through this connection now. It closes {LOGIN_MINUTES} minutes "
          "after Talpy Den stops using it, when you log out, or when you disconnect.")
    time.sleep(LOGIN_SHOWN)
    return 0


def disconnect(host):
    """Close the shared connection to host (the one you logged in with):
    nothing new can use it (ssh -O stop), and it ends with the last terminal
    open over it (-O exit would end those too). A container's: its host's."""
    host = ssh_host_of(host)
    marker = login_marker(host)
    if marker is not None:
        try:
            marker.unlink()
        except FileNotFoundError:
            pass
    try:
        r = subprocess.run(["ssh", *ssh_options(), "-O", "stop", host], capture_output=True, text=True, timeout=15)
    except (OSError, subprocess.TimeoutExpired) as exc:
        return False, f"Can't close the connection to {host}: {exc}"
    return True, f"Disconnected from {host}" if r.returncode == 0 else f"No open connection to {host}"


USAGE = __doc__.split("\n\n")[1]


def list_options(args):
    """--hosts' and --containers' options: --container-days N, --picked IDS, --no-containers."""
    kw, rest = {"days": td.CONTAINER_DAYS, "picked": [], "containers": True}, list(args)
    while rest:
        arg = rest.pop(0)
        if arg == "--container-days" and rest and rest[0].isdigit():
            kw["days"] = int(rest.pop(0))
        elif arg == "--picked" and rest:
            kw["picked"] = [i for i in rest.pop(0).split(",") if i]
        elif arg == "--no-containers":
            kw["containers"] = False
        else:
            sys.exit(USAGE)
    return kw


def stop_on_term(signum, frame):
    """A widget that gives up on a check (or is turned off) ends it with
    SIGTERM: exiting through Python lets subprocess.run end its ssh too."""
    sys.exit(128 + signum)


def main(argv=None):
    args = td.stdin_texts(sys.argv[1:] if argv is None else list(argv), ("--prompt",))   # (--task's)
    if not args:
        sys.exit(USAGE)
    signal.signal(signal.SIGTERM, stop_on_term)
    action, args = args[0], args[1:]
    try:
        if action == "--hosts":
            kw = list_options(args)
            out = hosts_and_containers(**kw)
        elif action == "--containers" and args:
            kw = list_options(args[1:])
            if not kw.pop("containers"):
                sys.exit(USAGE)
            out = host_containers(args[0], **kw)
        elif action == "--last":
            out = {"ok": True, "last": last_answers(args)}
        elif action == "--attach" and len(args) == 2:  # (in the terminal open_remote opens)
            sys.exit(attach(*args))
        elif action == "--attach-agent" and len(args) == 2:  # (an agent's sign-in in a terminal: the core's)
            sys.exit(attach(*args, forwarding=False))
        elif action == "--agent-which" and len(args) >= 2:
            rest, copy = args[1:], None
            if "--copy" in rest:
                at = rest.index("--copy")
                copy = rest[at + 1] if at + 1 < len(rest) else ""
                del rest[at:at + 2]
                if copy not in AGENT_INSTALLED:
                    sys.stderr.write(f"not an agent Talpy Den installs: {copy!r}\n")
                    sys.exit(2)
            cut = rest.index("--end") if "--end" in rest else len(rest)
            names, ended = rest[:cut], rest[cut + 1:]
            odd = [n for n in names if not AGENT_COMMAND.fullmatch(n)] + [t for t in ended if not AGENT_TOKEN.fullmatch(t)]
            if odd or not names or len(ended) > AGENT_ENDED_MAX:
                sys.stderr.write(f"not a command name or an agent's token: {odd[0]!r}\n" if odd else "no command, or too many tokens\n")
                sys.exit(2)
            out = agent_which(args[0], names, ended, copy)
        elif action == "--agent-version" and len(args) >= 2:
            rest, copy, stamp = args[2:], None, None
            if "--copy" in rest:
                at = rest.index("--copy")
                copy = rest[at + 1] if at + 1 < len(rest) else ""
                del rest[at:at + 2]
                if copy not in AGENT_INSTALLED:
                    sys.stderr.write(f"not an agent Talpy Den installs: {copy!r}\n")
                    sys.exit(2)
            if "--stamp" in rest:
                at = rest.index("--stamp")
                stamp = rest[at + 1] if at + 1 < len(rest) else ""
                del rest[at:at + 2]
            if rest or not AGENT_FILE.fullmatch(args[1]) or (stamp is not None and not AGENT_STAMP.fullmatch(stamp)):
                sys.stderr.write(f"not a file's path, or not a stamp: {args[1]!r}\n")
                sys.exit(2)
            out = agent_version(args[0], args[1], stamp, copy)
        elif action == "--agent-platform" and len(args) == 1:
            out = agent_platform(args[0])
        elif action == "--agent-install" and len(args) == 3:
            if not AGENT_VERSION.fullmatch(args[1]) or not AGENT_SUM.fullmatch(args[2]):
                sys.stderr.write(f"not a version, or not a sha256: {args[1:]!r}\n")
                sys.exit(2)
            out = agent_install(*args)
        elif action == "--agent-line" and len(args) >= 2:
            rest, more = args[2:], {}
            for flag, key in (("--config-file", "config"), ("--stdin-env", "stdin_env")):
                if flag in rest:
                    at = rest.index(flag)
                    if at + 1 >= len(rest):
                        sys.stderr.write(f"{flag} without its value\n")
                        sys.exit(2)
                    more[key] = rest[at + 1]
                    del rest[at:at + 2]
            cut = rest.index("--end") if "--end" in rest else len(rest)
            names, ended = rest[:cut], rest[cut + 1:]
            odd = [n for n in names if not agent_var(n)] + [t for t in ended if not AGENT_TOKEN.fullmatch(t)]
            if "stdin_env" in more and (not AGENT_STDIN_ENV.fullmatch(more["stdin_env"]) or more["stdin_env"] in AGENT_UNSET):
                odd.append(more["stdin_env"])
            if "config" in more and not AGENT_CONFIG_PATH.fullmatch(more["config"]):
                odd.append(more["config"])
            if odd or len(names) > AGENT_VARS_MAX or len(ended) > AGENT_ENDED_MAX:
                sys.stderr.write(f"not a variable's name, an agent's token or a config file's path: {odd[0]!r}\n" if odd
                                 else "too many\n")
                sys.exit(2)
            out = agent_line(args[0], args[1], names, ended, **more)
        elif action == "--copilot-vscode" and len(args) == 2:
            if not copilot_session_ok(args[1]):
                sys.stderr.write(f"not a chat's id: {args[1]!r}\n")
                sys.exit(2)
            out = copilot_vscode(*args)
        elif action == "--start" and len(args) == 1:
            ok, message = start(args[0])
            out = {"ok": ok, "message": message}
        elif action == "--status" and args:
            host, rest, kw = args[0], args[1:], {}
            while rest:
                arg = rest.pop(0)
                if arg == "--done-hours" and rest:
                    kw["done_hours"] = float(rest.pop(0))
                elif arg in ("--recent", "--plans", "--memories") and rest:
                    kw[arg[2:]] = int(rest.pop(0))
                elif arg == "--no-tokens":
                    kw["tokens"] = False
                elif arg == "--changed-files":
                    kw["changed_files"] = True
                elif arg == "--usage-refresh" and rest and rest[0].isdigit():
                    kw["usage_refresh"] = int(rest.pop(0))
                else:
                    sys.exit(USAGE)
            out = status(host, **kw)
        elif action == "--open" and len(args) == 2:
            ok, message = open_remote(args[0], args[1])
            out = {"ok": ok, "message": message}
        elif action == "--run" and len(kept_arg(args)[0]) == 2:
            args, kept = kept_arg(args)
            ok, message = run(args[0], args[1])
            if ok and kept:  # (a chat's stop command: once it ran there, you took over, td.note_user_stop)
                td.note_user_stop(td.cache_dir(Path.home()), [kept], args[0])
            out = {"ok": ok, "message": message}
        elif action == "--dismiss" and len(kept_arg(args)[0]) == 2:
            args, kept = kept_arg(args)
            ok, message = dismiss(args[0], args[1], kept)
            out = {"ok": ok, "message": message}
        elif action in ("--delete-chat", "--delete-plan", "--delete-memory") and \
                1 < len([a for a in args if a != "--describe"]) <= (2 if action == "--delete-memory" else 3):
            out = delete(args[0], action[len("--delete-"):], *[a for a in args[1:] if a != "--describe"],
                         describe="--describe" in args)
        elif action in ("--hide", "--show-hidden") and len(kept_arg(args)[0]) == (3 if action == "--hide" else 2):
            args, kept = kept_arg(args)
            ok, message = hide(*args, kept=kept) if action == "--hide" else hide(*args)
            out = {"ok": ok, "message": message}
        elif action == "--end" and len(end_args(kept_arg(args)[0])[0]) in (2, 3):
            args, kept = kept_arg(args)
            words, keep_off = end_args(args)
            ok, message = end(*words, busy="--busy" in args)
            if ok and keep_off:  # (stopped: Keep going off too; not stopped, it stays on, as for a chat here)
                import jump  # (its words name a go-on that's still queued for it, as for a chat here)
                message = f"{message.rstrip('.')}. {jump.keep_off(Path.home(), [], keep_off, words[0])[1]}"
            elif ok:  # (you took over: it goes on after its next limit only)
                td.note_user_stop(td.cache_dir(Path.home()), [words[1], kept], words[0])
            out = {"ok": ok, "message": message}
        elif action == "--interrupt" and len(kept_arg(args)[0]) in (2, 3):
            args, kept = kept_arg(args)
            ok, message = interrupt(*args)
            if ok:  # (as a stop: you took over)
                td.note_user_stop(td.cache_dir(Path.home()), [args[1], kept], args[0])
            out = {"ok": ok, "message": message}
        elif action == "--agent-run" and len([a for a in args if a != "--no-open"]) in (3, 4):
            ok, message, path = agent_run(*[a for a in args if a != "--no-open"], open_it="--no-open" not in args)
            out = {"ok": ok, "message": message, **({"file": path} if path else {})}
        elif action == "--share" and len(args) in (2, 3):
            ok, message = share(*args)
            out = {"ok": ok, "message": message}
        elif action == "--unshare" and len(args) == 3:
            ok, message = unshare(*args)
            out = {"ok": ok, "message": message}
        elif action == "--who" and len(args) == 2:
            out = who_has(*args)
        elif action == "--join" and len(args) == 2:
            ok, message = join_copies(*args)
            out = {"ok": ok, "message": message}
        elif action == "--continue" and len(args) == 4 and args[3] == "--describe":
            ok, message = could_continue_on(*args[:3])
            out = {"ok": ok, "message": message}
        elif action == "--continue" and len([a for a in args if a not in ("--print-command", "--end-first")]) == 3:
            printing = "--print-command" in args
            ok, message, command = continue_on(*[a for a in args if a not in ("--print-command", "--end-first")],
                                               open_it=not printing, end_first="--end-first" in args)
            out = {"ok": ok, "message": message, **({"command": command} if command and printing else {})}
        elif action in ("--find", "--find-replies") and len(args) == 2:
            # ("-": the words on stdin, not in this computer's process list; a host gets them on its python3's stdin)
            words = sys.stdin.read().strip() if args[1] == "-" else args[1]
            out = (find if action == "--find" else find_replies)(args[0], words)
        elif action == "--plan" and len([a for a in args if a != "--no-open"]) in (2, 3):
            ok, message, path = open_plan(*[a for a in args if a != "--no-open"], open_it="--no-open" not in args)
            out = {"ok": ok, "message": message, **({"file": path} if path else {})}
        elif action == "--move-plan" and len(args) >= 3:
            host, slug, profile, rest, kw = args[0], args[1], args[2], args[3:], {}
            while rest:
                arg = rest.pop(0)
                if arg == "--into" and rest and "back" not in kw:
                    kw["into"] = rest.pop(0)
                elif arg == "--back" and "into" not in kw:
                    kw["back"] = True
                elif arg == "--no-setting":
                    kw["setting"] = False
                elif arg == "--if-exists" and rest:
                    kw["if_exists"] = rest.pop(0)
                elif arg == "--describe":
                    kw["describe"] = True
                else:
                    sys.exit(USAGE)
            out = move_plan(host, slug, profile, **kw)
        elif action in ("--share-plan", "--unshare-plan") and len(args) in (3, 4):
            ok, message = plan_sharing(args[0], args[1], args[2], action == "--share-plan",
                                       args[3] if len(args) == 4 else None)
            out = {"ok": ok, "message": message}
        elif action == "--task" and len(args) >= 3:
            host, profile, folder, rest, kw = args[0], args[1], args[2], args[3:], {}
            while rest:
                arg = rest.pop(0)
                if arg == "--prompt" and rest:
                    kw["text"] = rest.pop(0)
                elif arg == "--plan" and len(rest) >= 2:
                    kw["plan"], kw["plan_profile"] = rest.pop(0), rest.pop(0)
                elif arg in ("--model", "--effort") and rest:
                    kw[arg[2:]] = rest.pop(0) or None
                elif arg == "--permission-mode" and rest:
                    kw["mode"] = rest.pop(0) or None
                elif arg == "--bg":
                    kw["background"] = True
                elif arg == "--print-command":
                    kw["open_it"] = False
                else:
                    sys.exit(USAGE)
            out = task(host, profile, folder, **kw)
        elif action == "--put-image" and len(args) == 2:
            out = put_image(*args)
        elif action == "--watch" and args and watch_options(args[1:]) is not None:
            out = watch(args[0], *watch_options(args[1:]))
        elif action == "--login" and len(args) == 1:
            ok, message = login(args[0])
            out = {"ok": ok, "message": message}
        elif action == "--login-here" and len(args) == 1:  # (in the terminal --login opens)
            sys.exit(login_here(args[0]))
        elif action == "--vscode-account" and len(args) == 2:
            ok, message = vscode_account(args[0], None if args[1] == "-" else args[1])
            out = {"ok": ok, "message": message}
        elif action == "--accounts" and len(args) >= 2:
            out = accounts(args[0], args[1:])
        elif action == "--disconnect" and len(args) == 1:
            ok, message = disconnect(args[0])
            out = {"ok": ok, "message": message}
        elif action == "--undismiss-all" and len(args) == 1:
            ok, message = dismiss(args[0])
            out = {"ok": ok, "message": message}
        else:
            sys.exit(USAGE)
    except (ValueError, OSError) as exc:
        out = {"ok": False, "error": str(exc), "message": str(exc)}
    print(td.to_json(out))  # ASCII: a lone surrogate in a host's text can't break it


if __name__ == "__main__":
    main()
