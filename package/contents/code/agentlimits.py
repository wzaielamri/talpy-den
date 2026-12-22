#!/usr/bin/env python3
"""How much of an agent's plan is used, where the agent itself doesn't say: GitHub Copilot's, asked of GitHub through
its own command, gh, signed in as you are there. gh sends its own login; it's never read here, nor printed.

    agentlimits.py --agent github-copilot-cli              here
    agentlimits.py --agent github-copilot-cli --on HOST    on an SSH host or in a container

prints {"ok", "message", "login", "limits": {"updatedAt", "windows": [...]}}; with no gh there, or one that isn't
signed in, "ok" is false and "why" says which ("no-gh", "signed-out", "failed"). A plan without a limit has no windows.

GitHub doesn't document what's asked (copilot_internal/user): it's what VS Code's own Copilot usage reads, and it's
read here as VS Code reads it. Runs on a host too (Python 3.7, the standard library alone)."""
import argparse
import datetime
import json
import os
import shutil
import subprocess
import sys
import time
from pathlib import Path

COPILOT = "github-copilot-cli"
ASKED = "copilot_internal/user"
TIMEOUT = 15
HOST_TIMEOUT = 45  # (connecting, and gh's own time there)
# Where gh is besides PATH (an app started from the desktop has a short one)
PLACES = ("~/.local/bin", "~/bin", "/usr/local/bin", "/home/linuxbrew/.linuxbrew/bin",  # check-public: ok (Homebrew's prefix)
          "/opt/homebrew/bin", "/snap/bin")
# (what would colour its answer, or have it ask or say something of its own)
DROPPED = ("GH_FORCE_TTY", "CLICOLOR_FORCE", "GH_DEBUG", "DEBUG")
QUIET = {"NO_COLOR": "1", "GH_PROMPT_DISABLED": "1", "GH_NO_UPDATE_NOTIFIER": "1"}


def find_gh():
    return shutil.which("gh") or shutil.which("gh", path=os.pathsep.join(os.path.expanduser(p) for p in PLACES))


def number(value):
    """A number of GitHub's answer (some are written as text), or None."""
    if isinstance(value, bool):
        return None
    try:
        n = float(value)
    except (TypeError, ValueError):
        return None
    return n if n == n and abs(n) != float("inf") else None


def date_ms(text):
    """2026-06-01T00:00:00.000Z, or 2026-06-01, as ms; None for another."""
    if not isinstance(text, str):
        return None
    try:
        day = datetime.datetime.strptime(text[:19], "%Y-%m-%dT%H:%M:%S" if "T" in text else "%Y-%m-%d")
    except ValueError:
        return None
    return int(day.replace(tzinfo=datetime.timezone.utc).timestamp() * 1000)


def window(answer, key, label, unit):
    """A quota of the answer as a limit's window; None for one without a limit, or that the plan doesn't have."""
    snapshots = answer.get("quota_snapshots")
    q = snapshots.get(key) if isinstance(snapshots, dict) else None
    if not isinstance(q, dict) or q.get("unlimited") is True:
        return None
    total, left, percent = number(q.get("entitlement")), number(q.get("quota_remaining")), number(q.get("percent_remaining"))
    if not total or total < 0:
        return None
    if percent is None:
        if left is None:
            return None
        percent = 100 * left / total
    used = total - left if left is not None else total * (100 - percent) / 100
    at = number(q.get("quota_reset_at"))
    resets = int(at * 1000) if at else next((ms for ms in (date_ms(answer.get(k)) for k in (
        "quota_reset_date_utc", "quota_reset_date", "limited_user_reset_date")) if ms), None)
    return {"key": key, "label": label, "unit": unit, "pct": round(100 - min(100, max(0, percent)), 1), "resetsAt": resets, "reset": False,
            "used": round(max(0, used), 1), "total": round(total, 1)}


def copilot_windows(answer):
    """What Copilot CLI counts against: AI credits, or premium requests on a plan that still counts those; on a plan
    with neither, its chat messages."""
    credits = answer.get("token_based_billing") is True
    one = (window(answer, "premium_interactions", "AI credits" if credits else "Requests", "AI credits" if credits else "premium requests")
           or window(answer, "chat", "Messages", "chat messages"))
    return [one] if one else []


def copilot_limits(now_ms, timeout=TIMEOUT):
    gh = find_gh()
    if not gh:
        return {"ok": False, "why": "no-gh", "message": "GitHub's command-line tool, gh, isn't installed"}
    env = {k: v for k, v in os.environ.items() if k not in DROPPED}
    env.update(QUIET)
    try:
        r = subprocess.run([gh, "api", ASKED], env=env, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE,
                           stderr=subprocess.PIPE, timeout=timeout)
    except subprocess.TimeoutExpired:
        return {"ok": False, "why": "failed", "message": "GitHub didn't answer within %d s" % timeout}
    except OSError as exc:
        return {"ok": False, "why": "failed", "message": "gh couldn't be started: %s" % (exc.strerror or type(exc).__name__)}
    if r.returncode:
        said = r.stderr.decode("utf-8", "replace")
        # (4: gh isn't signed in, its own exit status for that; 401: signed in with a login GitHub refuses now)
        if r.returncode == 4 or "HTTP 401" in said or "gh auth login" in said:
            return {"ok": False, "why": "signed-out", "message": "gh isn't signed in to GitHub"}
        if "HTTP 404" in said:  # (an account without Copilot)
            return {"ok": True, "message": "", "login": "", "limits": {"updatedAt": now_ms, "windows": []}}
        return {"ok": False, "why": "failed", "message": "gh couldn't ask GitHub"}
    try:
        answer = json.loads(r.stdout.decode("utf-8", "replace"))
    except ValueError:
        answer = None
    if not isinstance(answer, dict):
        return {"ok": False, "why": "failed", "message": "GitHub sent an answer Talpy Den can't read"}
    login = answer.get("login")
    return {"ok": True, "message": "", "login": login if isinstance(login, str) else "",
            "limits": {"updatedAt": now_ms, "windows": copilot_windows(answer)}}


def main():
    ap = argparse.ArgumentParser(description="How much of an agent's plan is used")
    ap.add_argument("--agent", choices=[COPILOT], required=True)
    ap.add_argument("--on", metavar="HOST", help="on this SSH host, or in this container")
    ap.add_argument("--remote", action="store_true", help=argparse.SUPPRESS)
    args = ap.parse_args()
    if args.on:
        sys.path.insert(0, str(Path(__file__).resolve().parent))
        import remote
        try:
            out = remote.host_answer(args.on, ["--agent", args.agent], name="agentlimits.py", timeout=HOST_TIMEOUT)
        except ValueError as exc:
            out = {"ok": False, "message": str(exc)}
        if out.get("ok") and isinstance(out.get("limits"), dict):
            out["limits"]["updatedAt"] = int(time.time() * 1000)  # (by this computer's clock)
    else:
        out = copilot_limits(int(time.time() * 1000))
    if args.remote:
        import talpy_den as td  # (loaded before this file there: remote.host_script)
        sys.stdout.write("\n" + td.REMOTE_MARK + " ")
    print(json.dumps(out))


if __name__ == "__main__":
    main()
