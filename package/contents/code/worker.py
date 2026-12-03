#!/usr/bin/env python3
"""The status check's long-running worker: one Python that runs talpy_den.py's
main() for each check it's asked, instead of a Python started for each (most
of what a check every 2 s cost). The core starts one (python3 -I worker.py,
core/src/agents/claudeCode/worker.ts) and asks it over its stdin and stdout.

The wire is JSON lines. The first line out is {"ready": true, "pid": N,
"compiled": bool}: compiled, this worker compiled talpy_den.py as it started
(3.8 and newer keep its compiled code in the data folder: it was missing or
stale), which leaves it much bigger (58 MB against 21), so the core replaces
it once, after its first answer; never on 3.7, which keeps none. A
request is {"id": n, "argv": [...], "env": {...}}: talpy_den.py's options and
the environment to run them in (the window's). Its answer is {"id": n,
"code": int|null, "stdout": str, "stderr": str}: what talpy_den.py run with
those would have printed, and its exit code. One request at a time, answered
in order; the end of input ends it (exit 0).

The wire is on private copies of fds 0 and 1, and fds 0 and 1 themselves are
/dev/null: a program a check starts can neither read a request nor write into
an answer (the copies aren't inherited across exec; a check's forked copy of
this process, talpy_den's in_background, keeps them but never writes them).
Its stderr (fd 2) is the core's, which reads and drops it. Children a check
left (in_background's forks, detached programs) are waited for once they end,
after each answer: a check run on its own leaves them to init, but this one
stays. While a thread a check started still runs (it may be about to wait for
its own child), only a child that was ended at the last answer already is.

talpy_den.py's module-level caches stay between requests; each is safe:
- _COMPACT_SETTINGS (an account's settings.json): kept by the file's path and
  checked against its stat (mtime, size) at every read, so a file changed
  between requests is read again;
- _WAKES (wake_lock's holds, per chat and thread): taken and given back in the
  same call (try/finally), so empty again once a request is done (and a
  status check takes none);
- _STATE (state_dir's answers): kept by the cache folder and the HOME,
  XDG_CACHE_HOME and XDG_STATE_HOME it was worked out in, so a request with
  another environment gets its own. So move_to_state's look for .moved runs
  once per worker, not per check; what writes into the state folder makes it
  first (private_dir), so one removed meanwhile comes back;
- _attaching (the terminals attached to background sessions): a scan of this
  machine's /proc, kept for a second; the same for any HOME or environment;
- _LISTED (listed_folder's listings: the accounts' projects folders and
  their folders, all_transcripts', and chats' subagents folders): kept by
  the folder's path and checked against its stat (device, inode, mtime_ns,
  from the folder opened, which NFS answers from its server) at every look,
  so a folder a file was added to, removed from or renamed in is listed
  again; each transcript is still stat'ed at every check (a turn appended
  changes the file, not its folder). One changed in the last two seconds
  (RACY_NS) isn't kept. A folder gone from its parent's listing is mostly
  forgotten when that's listed again, but not always (a parent not kept at
  its last listing, a deleted chat's subagents folder): what's left is
  unused, and bounded by the worker's life (replaced after 1,800 checks);
- _KEPT_JSON (kept_json: Claude's .claude.json files, which a check read
  dozens of times, for Profile and trusted_folders; the cache's links.json
  for LinkCache; the token caches for load_token_cache): kept by the file's
  path and checked against its stat (device, inode, size, mtime_ns) at every
  read, under the same two seconds' rule. Each reader gets the same object
  and only reads it (LinkCache copies what it changes; the token scan and
  trust_folder, which write their files, read copies of their own);
- _ONE_CHECK (once_a_check: discover_profiles, a chat's config_dir_value,
  folder_trusted): kept only from a status check's start to its end (main's
  start_check and end_check), so it's None between requests.

Python 3.7, as the SSH hosts' scripts.
"""
import contextlib
import io
import json
import os
import sys
import threading
import time
import traceback

STARTED = time.time()  # (before poll's import: talpy_den's compiled code written after it was compiled by this one)
sys.dont_write_bytecode = True  # no __pycache__ in the code folder (poll keeps talpy_den's in the data folder)
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))  # -I leaves the script's folder off sys.path
import poll  # noqa: E402  (its compiled-code cache, and talpy_den)

talpy_den = poll.talpy_den


def compiled_now(module, since):
    """Whether importing module compiled it: its compiled file (under sys.pycache_prefix, 3.8 and newer) was
    written since then (the file system's clock is a few ms coarse). Never on 3.7, which keeps none."""
    if sys.version_info < (3, 8):
        return False
    cached = getattr(getattr(module, "__spec__", None), "cached", None)  # (__cached__ is gone from newer Pythons)
    try:
        return bool(cached) and os.stat(cached).st_mtime >= since - 0.01
    except OSError:
        return False


COMPILED = compiled_now(talpy_den, STARTED)


def isolate():
    """The wire's ends (a reader of requests, a writer of answers) on private
    copies of fds 0 and 1, which os.dup makes non-inheritable, and fds 0 and 1
    on /dev/null."""
    wire_in, wire_out = os.dup(0), os.dup(1)
    null = os.open(os.devnull, os.O_RDWR)
    os.dup2(null, 0)
    os.dup2(null, 1)
    os.close(null)
    return os.fdopen(wire_in, "rb"), os.fdopen(wire_out, "wb")


def send(writer, message):
    """A line of JSON out (ASCII: a lone surrogate is escaped)."""
    writer.write(json.dumps(message).encode("ascii") + b"\n")
    writer.flush()


def exit_code(code, stderr):
    """SystemExit's code as Python's own exit takes it: an int is the code,
    None is 0, anything else (talpy_den.py's sys.exit(USAGE)) is printed to
    stderr and gives 1."""
    if code is None:
        return 0
    if isinstance(code, int):
        return code
    stderr.write(str(code) + "\n")
    return 1


def answer(request, main=None):
    """A request's answer: main (talpy_den.main) run with its argv, in its env
    (os.environ itself replaced, so a program it starts gets it too, and given
    back after), its stdout and stderr captured. An exception is code 1 with
    the traceback's last line."""
    main = main or talpy_den.main
    argv = request.get("argv")
    argv = [str(a) for a in argv] if isinstance(argv, list) else []
    env = request.get("env")
    env = {str(k): str(v) for k, v in env.items() if v is not None} if isinstance(env, dict) else {}
    out, err = io.StringIO(), io.StringIO()
    code = 1
    saved = dict(os.environ)
    try:
        os.environ.clear()
        os.environ.update(env)
        with contextlib.redirect_stdout(out), contextlib.redirect_stderr(err):
            try:
                main(argv)
                code = 0
            except SystemExit as exc:
                code = exit_code(exc.code, err)
            except Exception as exc:
                err.write(traceback.format_exception_only(type(exc), exc)[-1])
    except Exception as exc:  # (an environment that can't be set: a NUL in a value)
        err.write(traceback.format_exception_only(type(exc), exc)[-1])
    finally:
        os.environ.clear()
        os.environ.update(saved)
    return {"id": request.get("id"), "code": code, "stdout": out.getvalue(), "stderr": err.getvalue()}


def serve(reader, writer, main=None):
    """Ready, then each request's answer, till the end of input."""
    send(writer, {"ready": True, "pid": os.getpid(), "compiled": COMPILED})
    while True:
        line = reader.readline()
        if not line:
            return 0
        try:
            request = json.loads(line.decode("utf-8"))
        except ValueError:
            continue  # (not a request: nothing to answer)
        if isinstance(request, dict):
            send(writer, answer(request, main))
            reap()


_ENDED = set()  # (the children that had ended at the last reap, while a check's thread ran)


def reap():
    """The children a check left that have ended, waited for, so none stays a
    zombie (in_background's forks, detached programs; init would have taken
    them from a check run on its own). While a thread a check started still
    runs it may be about to wait for its own child, and a wait here would take
    that child's exit code from it: then only a child that had ended at the
    last reap already is waited for (a thread waiting for its child takes it
    within moments), so a thread that lingers holds none back for long."""
    global _ENDED
    if threading.active_count() <= 1:
        _ENDED = set()
        while True:
            try:
                pid, _ = os.waitpid(-1, os.WNOHANG)
            except ChildProcessError:
                return
            if not pid:
                return
    ended = set(ended_children())
    for pid in ended & _ENDED:
        try:
            os.waitpid(pid, os.WNOHANG)
        except ChildProcessError:
            pass
    _ENDED = ended - _ENDED


def ended_children():
    """This process's children that have ended and not been waited for (zombies), by pid (/proc)."""
    me = str(os.getpid())
    found = []
    try:
        names = os.listdir("/proc")
    except OSError:
        return found
    for name in names:
        if not name.isdigit():
            continue
        try:
            with open("/proc/%s/stat" % name) as f:
                fields = f.read().rsplit(")", 1)[1].split()
        except (OSError, IndexError):
            continue
        if len(fields) > 1 and fields[0] == "Z" and fields[1] == me:
            found.append(int(name))
    return found


if __name__ == "__main__":
    try:
        sys.exit(serve(*isolate()))
    except BrokenPipeError:  # (the core is gone)
        sys.exit(0)
