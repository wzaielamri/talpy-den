#!/usr/bin/env python3
"""A status check's cost: checks of this computer in one Python, as the core's worker runs them
(package/contents/code/worker.py: talpy_den.py's main() for each, in the environment it's given, its module-level
caches kept between them), each one's CPU measured.

    python3 -I tools/bench/status_cost.py HOME [--checks N] [--profile]

HOME is the home folder the checks read: a made-up one (fake_chats.py HOME --many 1200: a large home's scale) or your
own. It prints each check's CPU in ms (time.process_time: this process's, its threads' too), the median after the
first five (the worker's caches and the cache folder's files are filled by then: the cost of a check where nothing
changed), and with --profile, cProfile's top 25 by cumulative time over as many checks again (after the timed ones:
the profiler's own cost stays out of the times). N is 40 unless given (at least 6). After the first five it waits
2.5 s, as the worker's next check comes 2 s after one: a file written less than 2 s before isn't kept between checks
(talpy_den.RACY_NS), and the first ones write the cache folder's files.

A check is the one the app's and VS Code's windows ask every 2 s (core/src/settings.ts statusArgs, dashboard.ts
localArgs), but with --usage-refresh 0: it never has Claude Code fetch an account's plan usage, so nothing is sent
anywhere. It reads what the widget reads and writes the same caches (in the cache folder of the environment: with a
HOME that isn't your own, XDG_CACHE_HOME and the other XDG folders are dropped, so a made-up home keeps its caches
inside it). It prints only times and function names (file names without their folders), never what a check found.
It exits 1 when a check fails (its exit code only).
"""

import cProfile
import json
import os
import pstats
import statistics
import sys
import time
from pathlib import Path

HERE = Path(__file__).resolve().parent
CODE = HERE.parent.parent / "package" / "contents" / "code"
ARGV = ["--remote", "--local", "--done-hours", "24", "--recent", "10", "--plans", "0", "--memories", "0",
        "--usage-refresh", "0"]
MARK = "\n@@talpy-den@@ "   # (talpy_den.REMOTE_MARK, at a line start: the JSON follows it)
WARM = 5   # (checks before the median: the caches fill)
PAUSE = 2.5   # (s after them: the worker's pace is 2 s, and a file younger than talpy_den.RACY_NS isn't kept)
TOP = 25
CHECKS = 40
XDG = ("XDG_CACHE_HOME", "XDG_STATE_HOME", "XDG_DATA_HOME", "XDG_CONFIG_HOME", "XDG_RUNTIME_DIR")


def check_env(home):
    """The environment the checks run in: this one's, with HOME the home given. For a home that isn't this one's own,
    without the XDG folders (and CLAUDE_CONFIG_DIR) that would put its caches, or read the account, elsewhere."""
    env = dict(os.environ)
    own = os.path.realpath(os.environ.get("HOME") or os.path.expanduser("~"))
    env["HOME"] = str(home)
    if os.path.realpath(str(home)) != own:
        for key in XDG + ("CLAUDE_CONFIG_DIR",):
            env.pop(key, None)
    return env


def load_worker(env):
    """worker.py imported as the worker starts (poll.py's compiled-code folder in that environment's data folder)."""
    os.environ.clear()
    os.environ.update(env)
    sys.path.insert(0, str(CODE))
    import worker  # noqa: E402
    return worker


def one_check(worker, k, env):
    """A check as the worker answers one, and its CPU in ms; None for the time when it failed."""
    start = time.process_time()
    answer = worker.answer({"id": k, "argv": ARGV, "env": env})
    took = (time.process_time() - start) * 1000
    worker.reap()
    out = answer.get("stdout") or ""
    try:
        ok = answer.get("code") == 0 and json.loads(out[out.rindex(MARK) + len(MARK):]).get("ok") is True
    except ValueError:   # (no mark, or no JSON after it)
        ok = False
    return (took, 0) if ok else (None, answer.get("code"))


def top_functions(profile, checks, n=TOP):
    """cProfile's top n by cumulative time, per check: [(calls, own ms, cumulative ms, "file:line(function)")]."""
    stats = pstats.Stats(profile)
    rows = []
    for (path, line, name), (_cc, calls, own, cum, _callers) in stats.stats.items():
        rows.append((calls / checks, own * 1000 / checks, cum * 1000 / checks,
                     "%s:%d(%s)" % (os.path.basename(path), line, name) if path != "~" else name))
    rows.sort(key=lambda r: -r[2])
    return rows[:n]


def main(argv):
    args, checks, profile = list(argv), CHECKS, False
    home = None
    while args:
        a = args.pop(0)
        if a == "--checks" and args and args[0].isdigit() and int(args[0]) > WARM:
            checks = int(args.pop(0))
        elif a == "--profile":
            profile = True
        elif home is None and not a.startswith("-") and os.path.isdir(a):
            home = Path(a).resolve()
        else:
            sys.exit(__doc__)
    if home is None:
        sys.exit(__doc__)
    env = check_env(home)
    worker = load_worker(env)
    times = []
    children = os.times()
    for k in range(1, checks + 1):
        took, code = one_check(worker, k, env)
        if took is None:
            print("check %d failed (exit code %s)" % (k, code))
            return 1
        times.append(took)
        print("check %d: %.1f ms" % (k, took))
        if k == WARM:
            time.sleep(PAUSE)
    spent = os.times()
    kids = (spent.children_user - children.children_user + spent.children_system - children.children_system) * 1000
    steady = times[WARM:]
    print("median after the first %d: %.1f ms of CPU a check (%d checks; min %.1f, max %.1f)"
          % (WARM, statistics.median(steady), len(steady), min(steady), max(steady)))
    if kids >= 1:
        print("programs the checks started: %.1f ms of CPU in all" % kids)
    if profile:
        runs = len(steady)
        prof = cProfile.Profile()
        for k in range(runs):
            prof.enable()
            took, code = one_check(worker, checks + 1 + k, env)
            prof.disable()
            if took is None:
                print("check %d failed (exit code %s)" % (checks + 1 + k, code))
                return 1
        print("\ncProfile, %d more checks, top %d by cumulative time (per check):" % (runs, TOP))
        print("%9s %9s %9s  %s" % ("calls", "own ms", "cum ms", "function"))
        for calls, own, cum, name in top_functions(prof, runs):
            print("%9.1f %9.2f %9.2f  %s" % (calls, own, cum, name))
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
