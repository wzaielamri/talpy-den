#!/usr/bin/env python3
"""systemd's socket activation, as an Accept=no socket unit does it, for tests:
the core's tests (and VS Code's) start Talpy Den's core this way, never
through the user's systemd. Run as

    python3 activate.py <socket> [--mode 0755] [--parent <pid>] -- <command...>

- The socket's folder is made, and set to mode 0700 (or --mode).
- A socket file there that refuses connections (left by a process that
  died) is removed; one that accepts is in use: "in use", exit 98.
- It binds the socket (mode 0600) and listens, then prints "listening".
- While no child runs (and none is due to restart), a pending connection
  starts one: the command, with the listening socket on fd 3, LISTEN_FDS=1
  and LISTEN_PID=<its pid>. It prints "started <pid>". The child accepts the
  connections itself, and when it exits prints "exited <code>" (or "exited
  signal <n>").
- The service unit's own settings (core/systemd/talpy-den-core.service, read
  as it starts; systemd's defaults for what it doesn't set), as systemd
  applies them:
  - Restart=on-failure: a child that failed (a code other than 0 and those
    of RestartPreventExitStatus, a signal other than SIGHUP, SIGINT, SIGTERM
    or SIGPIPE) is started again RestartSec on, whether or not a connection
    waits (one that comes meanwhile waits for that start). One that exited
    0, by one of those signals or with a code of RestartPreventExitStatus
    (78: the core refused to start) isn't, until a connection comes: one
    still waiting starts it again at once.
  - The start limit: every start counts (a connection's and a restart's), in
    a window of StartLimitIntervalSec from its first start (a start later
    than that begins a new window). A start past StartLimitBurst in the
    window isn't made: "start limit hit", and the socket fails with it, as
    systemd's socket unit does when its service hits the limit: it stops
    listening, the connections waiting are closed, the socket file is
    removed (RemoveOnStop), exit 3.
- SIGTERM or SIGINT, whenever it comes (as the socket is bound, or as a
  child's exit is reaped, too): the child gets SIGTERM (SIGKILL 5 s on), the
  socket file is removed, exit 0. A second one meanwhile changes nothing.
- It ends with its parent (--parent: that pid, the one that started it; else
  the parent it has as it starts), as on SIGTERM: Linux's PR_SET_PDEATHSIG
  sends it SIGTERM as the parent ends, so a test process that exits or is
  killed without stopping it leaves neither it nor its child running. A
  parent that ended before that was set: exit 0, nothing started.

Lines go to stdout, flushed, one per event; the child's own output goes where
this one's does.
"""
import errno
import os
import select
import signal
import socket
import stat
import sys
import time

IN_USE = 98
LIMIT_HIT = 3
KILL_GRACE = 5.0
PR_SET_PDEATHSIG = 1
UNIT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "..", "systemd", "talpy-den-core.service")
CLEAN_SIGNALS = {signal.SIGHUP, signal.SIGINT, signal.SIGTERM, signal.SIGPIPE}  # (systemd's: not a failure)


def seconds(value):
    """A time span as systemd writes one: "60", "60s", "500ms", "1min"."""
    value = value.strip()
    for suffix, scale in (("ms", 0.001), ("min", 60.0), ("s", 1.0)):
        if value.endswith(suffix):
            return float(value[:-len(suffix)]) * scale
    return float(value)


def unit_settings(path=UNIT):
    """What the service unit sets that matters here, with systemd's defaults."""
    found = {}
    with open(path) as f:
        for line in f:
            line = line.strip()
            if line and not line.startswith(("#", ";", "[")) and "=" in line:
                key, value = line.split("=", 1)
                found[key.strip()] = value.strip()
    return {
        "restart": found.get("Restart", "no"),
        "restart_sec": seconds(found.get("RestartSec", "100ms")),
        "prevent": {int(c) for c in found.get("RestartPreventExitStatus", "").split() if c.isdigit()},
        "interval": seconds(found.get("StartLimitIntervalSec", "10s")),
        "burst": int(found.get("StartLimitBurst", "5")),
    }


class Stop(Exception):
    """SIGTERM or SIGINT came."""


STOPPING = False


def stop(_signum, _frame):
    global STOPPING
    if not STOPPING:  # (once: a second signal while it ends, as its parent's end and the parent's own, changes nothing)
        STOPPING = True
        raise Stop()


def say(line):
    try:
        sys.stdout.write(line + "\n")
        sys.stdout.flush()
    except BrokenPipeError:
        pass  # (its parent gone: the SIGTERM its end sends ends this one, and its child)


def end_with(parent):
    """SIGTERM to this process as parent ends (PR_SET_PDEATHSIG). Set only
    now, after the fork that started it, so parent may have ended already:
    False then (this one's parent is another)."""
    import ctypes
    libc = ctypes.CDLL(None, use_errno=True)
    zero = ctypes.c_ulong(0)
    if libc.prctl(PR_SET_PDEATHSIG, ctypes.c_ulong(signal.SIGTERM), zero, zero, zero) != 0:
        err = ctypes.get_errno()
        raise OSError(err, "prctl(PR_SET_PDEATHSIG): %s" % os.strerror(err))
    return os.getppid() == parent


def usage(message):
    sys.stderr.write("activate.py: %s\nusage: python3 activate.py <socket> [--mode 0755] [--parent <pid>] -- <command...>\n" % message)
    sys.exit(2)


def parse(argv):
    if "--" not in argv:
        usage("no command (after --)")
    split = argv.index("--")
    options, command = argv[:split], argv[split + 1:]
    if not command:
        usage("no command (after --)")
    mode = 0o700
    parent = None
    path = None
    i = 0
    while i < len(options):
        if options[i] == "--mode" and i + 1 < len(options):
            try:
                mode = int(options[i + 1], 8)
            except ValueError:
                usage("--mode takes an octal mode")
            i += 2
        elif options[i] == "--parent" and i + 1 < len(options):
            if not options[i + 1].isdigit():
                usage("--parent takes a pid")
            parent = int(options[i + 1])
            i += 2
        elif path is None and not options[i].startswith("-"):
            path = options[i]
            i += 1
        else:
            usage("unknown option %s" % options[i])
    if path is None:
        usage("no socket")
    return os.path.abspath(path), mode, parent, command


def in_use(path):
    """Whether a socket file at path accepts a connection (False: it refuses,
    nothing listens on it)."""
    probe = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
    try:
        probe.connect(path)
        return True
    except OSError as e:
        if e.errno in (errno.ECONNREFUSED, errno.ENOENT):
            return False
        raise
    finally:
        probe.close()


def make_way(path, mode):
    """The socket's folder made (mode), and a stale socket file there removed."""
    folder = os.path.dirname(path)
    os.makedirs(folder, exist_ok=True)
    os.chmod(folder, mode)
    try:
        st = os.lstat(path)
    except FileNotFoundError:
        st = None
    if st is not None:
        if not stat.S_ISSOCK(st.st_mode):
            sys.stderr.write("activate.py: %s is there and isn't a socket\n" % path)
            sys.exit(1)
        if in_use(path):
            sys.stderr.write("activate.py: %s is in use\n" % path)
            sys.exit(IN_USE)
        os.unlink(path)  # (stale: nothing listens on it)


def listen(path):
    """The socket bound and listening, and its file's inode (the file it removes as it ends)."""
    listener = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
    old = os.umask(0o177)
    try:
        listener.bind(path)
    finally:
        os.umask(old)
    listener.listen(128)
    listener.setblocking(False)
    return listener, os.stat(path).st_ino


def start(listener, command):
    """The command, forked, with the listener on fd 3 and systemd's variables."""
    pid = os.fork()
    if pid:
        return pid
    try:
        signal.signal(signal.SIGTERM, signal.SIG_DFL)
        signal.signal(signal.SIGINT, signal.SIG_DFL)
        signal.pthread_sigmask(signal.SIG_SETMASK, [])
        fd = listener.fileno()
        if fd != 3:
            os.dup2(fd, 3)  # (inheritable)
        else:
            os.set_inheritable(3, True)
        os.environ["LISTEN_FDS"] = "1"
        os.environ["LISTEN_PID"] = str(os.getpid())
        os.environ.pop("LISTEN_FDNAMES", None)
        os.execvp(command[0], command)
    except BaseException as e:  # (exec failed: the parent sees 127)
        try:
            sys.stderr.write("activate.py: can't run %s: %s\n" % (command[0], e))
        finally:
            os._exit(127)


def exit_code(status):
    if os.WIFSIGNALED(status):
        return "signal %d" % os.WTERMSIG(status)
    return str(os.WEXITSTATUS(status))


def restarts(status, unit):
    """Whether systemd starts a child that ended so again (Restart=on-failure)."""
    if unit["restart"] not in ("on-failure", "always"):
        return False
    if unit["restart"] == "always":
        return not (os.WIFEXITED(status) and os.WEXITSTATUS(status) in unit["prevent"])
    if os.WIFSIGNALED(status):
        return os.WTERMSIG(status) not in CLEAN_SIGNALS
    return os.WEXITSTATUS(status) not in {0} | unit["prevent"]


def drop_waiting(listener):
    """The connections waiting, accepted and closed."""
    while True:
        try:
            conn, _ = listener.accept()
        except (BlockingIOError, InterruptedError):
            return
        conn.close()


def end_child(pid):
    try:
        os.kill(pid, signal.SIGTERM)
    except ProcessLookupError:
        return
    try:
        deadline = time.monotonic() + KILL_GRACE
        while time.monotonic() < deadline:
            done, _ = os.waitpid(pid, os.WNOHANG)
            if done:
                return
            time.sleep(0.02)
        os.kill(pid, signal.SIGKILL)
        os.waitpid(pid, 0)
    except (ProcessLookupError, ChildProcessError):
        pass  # (waited for already)


def main(argv):
    started_by = os.getppid()
    path, mode, parent, command = parse(argv)
    unit = unit_settings()
    # (before the handlers: a parent that ends meanwhile ends this one at once, nothing started yet)
    if not end_with(started_by if parent is None else parent):
        return 0
    signals = {signal.SIGTERM, signal.SIGINT}
    listener = None
    inode = None  # (its socket file's, once it's bound)
    child = None
    restart_at = None  # (a failed child's restart: when it's due)
    window = None  # (the start limit's window: when its first start was)
    starts = 0  # (in that window)
    code = 0
    try:
        # (all in the try from here on: a Stop raised anywhere ends it on the one path below)
        signal.signal(signal.SIGTERM, stop)
        signal.signal(signal.SIGINT, stop)
        make_way(path, mode)
        # (no signal between binding the socket file and knowing its inode: one that comes meanwhile is taken once
        # both are known, so the file is removed)
        signal.pthread_sigmask(signal.SIG_BLOCK, signals)
        try:
            listener, inode = listen(path)
        finally:
            signal.pthread_sigmask(signal.SIG_UNBLOCK, signals)
        say("listening")
        while True:
            if child is None:
                if restart_at is not None:
                    time.sleep(max(0.0, restart_at - time.monotonic()))
                    restart_at = None
                else:
                    select.select([listener], [], [])
                now = time.monotonic()
                if window is None or now - window > unit["interval"]:
                    window, starts = now, 0
                if starts >= unit["burst"]:
                    say("start limit hit")
                    drop_waiting(listener)
                    code = LIMIT_HIT
                    break
                starts += 1
                # (no signal between the fork and knowing the child's pid)
                signal.pthread_sigmask(signal.SIG_BLOCK, signals)
                try:
                    child = start(listener, command)
                finally:
                    signal.pthread_sigmask(signal.SIG_UNBLOCK, signals)
                say("started %d" % child)
            else:
                # (its exit waited for without reaping it, then reaped with no signal between that and child = None:
                # till then the pid is its child's still, so a Stop never signals a pid that may be another's)
                os.waitid(os.P_PID, child, os.WEXITED | os.WNOWAIT)
                signal.pthread_sigmask(signal.SIG_BLOCK, signals)
                try:
                    _, status = os.waitpid(child, 0)
                    child = None
                finally:
                    signal.pthread_sigmask(signal.SIG_UNBLOCK, signals)
                say("exited %s" % exit_code(status))
                if restarts(status, unit):
                    restart_at = time.monotonic() + unit["restart_sec"]
    except Stop:
        pass
    try:
        signal.pthread_sigmask(signal.SIG_BLOCK, signals)
    except Stop:
        pass  # (one that came as the start limit ended the loop: Python runs the handler once the mask is set)
    if child is not None:
        end_child(child)
    if listener is not None:
        listener.close()
    try:
        if inode is not None and os.stat(path).st_ino == inode:
            os.unlink(path)
    except FileNotFoundError:
        pass
    return code


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
