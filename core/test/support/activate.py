#!/usr/bin/env python3
"""systemd's socket activation, as an Accept=no socket unit does it, for tests:
the core's tests (and VS Code's) start Talpy Den's core this way, never
through the user's systemd. Run as

    python3 activate.py <socket> [--mode 0755] -- <command...>

- The socket's folder is made, and set to mode 0700 (or --mode).
- A socket file there that refuses connections (left by a process that
  died) is removed; one that accepts is in use: "in use", exit 98.
- It binds the socket (mode 0600) and listens, then prints "listening".
- While no child runs, a pending connection starts one: the command, with
  the listening socket on fd 3, LISTEN_FDS=1 and LISTEN_PID=<its pid>. It
  prints "started <pid>". The child accepts the connections itself; when it
  exits ("exited <code>", or "exited signal <n>"), a connection still
  waiting (one that came while it crashed) or the next one starts another.
- systemd's start limit (StartLimitBurst=5 in StartLimitIntervalSec=10s, its
  defaults): after 5 children failed (a code other than 0, a signal) within
  10 s, a connection isn't served but accepted and closed ("start limit
  hit"), until the oldest of them is 10 s old. So a core that can't start
  isn't started again and again for one connection.
- SIGTERM or SIGINT: the child gets SIGTERM (SIGKILL 5 s on), the socket
  file is removed, exit 0.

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
KILL_GRACE = 5.0
START_LIMIT_BURST = 5
START_LIMIT_INTERVAL = 10.0


class Stop(Exception):
    """SIGTERM or SIGINT came."""


def stop(_signum, _frame):
    raise Stop()


def say(line):
    sys.stdout.write(line + "\n")
    sys.stdout.flush()


def usage(message):
    sys.stderr.write("activate.py: %s\nusage: python3 activate.py <socket> [--mode 0755] -- <command...>\n" % message)
    sys.exit(2)


def parse(argv):
    if "--" not in argv:
        usage("no command (after --)")
    split = argv.index("--")
    options, command = argv[:split], argv[split + 1:]
    if not command:
        usage("no command (after --)")
    mode = 0o700
    path = None
    i = 0
    while i < len(options):
        if options[i] == "--mode" and i + 1 < len(options):
            try:
                mode = int(options[i + 1], 8)
            except ValueError:
                usage("--mode takes an octal mode")
            i += 2
        elif path is None and not options[i].startswith("-"):
            path = options[i]
            i += 1
        else:
            usage("unknown option %s" % options[i])
    if path is None:
        usage("no socket")
    return os.path.abspath(path), mode, command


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


def listen(path, mode):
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
    path, mode, command = parse(argv)
    signals = {signal.SIGTERM, signal.SIGINT}
    signal.signal(signal.SIGTERM, stop)
    signal.signal(signal.SIGINT, stop)
    listener, inode = listen(path, mode)
    say("listening")
    child = None
    failed = []  # (when children failed, the last START_LIMIT_INTERVAL's)
    try:
        while True:
            if child is None:
                select.select([listener], [], [])
                now = time.monotonic()
                failed = [at for at in failed if now - at < START_LIMIT_INTERVAL]
                if len(failed) >= START_LIMIT_BURST:
                    say("start limit hit")
                    drop_waiting(listener)
                    continue
                # (no signal between the fork and knowing the child's pid)
                signal.pthread_sigmask(signal.SIG_BLOCK, signals)
                try:
                    child = start(listener, command)
                finally:
                    signal.pthread_sigmask(signal.SIG_UNBLOCK, signals)
                say("started %d" % child)
            else:
                _, status = os.waitpid(child, 0)
                child = None
                code = exit_code(status)
                say("exited %s" % code)
                if code != "0":
                    failed.append(time.monotonic())
    except Stop:
        pass
    signal.pthread_sigmask(signal.SIG_BLOCK, signals)
    if child is not None:
        end_child(child)
    try:
        if os.stat(path).st_ino == inode:
            os.unlink(path)
    except FileNotFoundError:
        pass
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
