"""How much of GitHub Copilot's plan is used (agentlimits.py): asked through a stand-in gh, never the real one."""
import claude_guard  # noqa: F401  (first: no test runs the real claude)
import io
import json
import os
import sys
import tempfile
import unittest
from contextlib import redirect_stdout
from pathlib import Path
from unittest import mock

sys.dont_write_bytecode = True  # keep __pycache__ out of the plasmoid package
ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "package/contents/code"))
sys.path.insert(0, str(ROOT / "tests"))
import agentlimits  # noqa: E402
from test_remote import FakeSSH  # noqa: E402  (a stand-in ssh: runs the command here, in a made-up home)

NOW = 1766400000000
RESET = 1767225600  # 2026-01-01, in seconds
GH = """#!%s
import json, os, sys, time
here = os.path.dirname(os.path.abspath(__file__))
with open(os.path.join(here, "gh.log"), "a") as f:
    f.write(json.dumps({"args": sys.argv[1:], "env": {k: os.environ.get(k) for k in ("NO_COLOR", "GH_PROMPT_DISABLED", "GH_FORCE_TTY")}}) + "\\n")
with open(os.path.join(here, "gh.json")) as f:
    plan = json.load(f)
time.sleep(plan.get("wait", 0))
sys.stderr.write(plan.get("err", ""))
sys.stdout.write(plan.get("out", ""))
sys.exit(plan.get("code", 0))
""" % sys.executable


def quota(**more):
    return {"entitlement": "1500", "quota_remaining": 975.6, "percent_remaining": 65.04, "unlimited": False,
            "has_quota": True, "quota_reset_at": RESET, **more}


def answer(premium=None, chat=None, **more):
    return {"login": "octocat", "copilot_plan": "individual", "token_based_billing": True,
            "quota_reset_date_utc": "2026-01-01T00:00:00.000Z",
            "quota_snapshots": {"premium_interactions": premium or quota(), "chat": chat or quota(unlimited=True)}, **more}


def put_gh(folder, **plan):
    folder.mkdir(parents=True, exist_ok=True)
    (folder / "gh").write_text(GH)
    (folder / "gh").chmod(0o755)
    (folder / "gh.json").write_text(json.dumps(plan))


class Windows(unittest.TestCase):
    """What GitHub's answer says, as a limit's window."""

    def one(self, **more):
        found = agentlimits.copilot_windows(answer(**more))
        self.assertEqual(len(found), 1)
        return found[0]

    def test_ai_credits_where_the_plan_counts_those(self):
        self.assertEqual(self.one(), {"key": "premium_interactions", "label": "AI credits", "unit": "AI credits", "pct": 35.0, "resetsAt": RESET * 1000,
                                      "reset": False, "used": 524.4, "total": 1500.0})

    def test_premium_requests_where_it_still_counts_those(self):
        self.assertEqual((self.one(token_based_billing=False)["label"], self.one(token_based_billing=False)["unit"]), ("Requests", "premium requests"))
        self.assertEqual(self.one(token_based_billing=None)["label"], "Requests")

    def test_no_limit_no_window(self):
        for q in (quota(unlimited=True), quota(entitlement=0), quota(entitlement="0"), quota(entitlement=-1), quota(entitlement=None)):
            self.assertEqual(agentlimits.copilot_windows(answer(premium=q)), [], q)

    def test_chat_messages_on_a_plan_without_premium(self):
        w = self.one(premium=quota(entitlement=0), chat=quota(entitlement=50, quota_remaining=10, percent_remaining=20))
        self.assertEqual((w["key"], w["label"], w["pct"], w["used"], w["total"]), ("chat", "Messages", 80, 40, 50))

    def test_more_than_the_plan_has(self):
        w = self.one(premium=quota(quota_remaining=-120, percent_remaining=-8))
        self.assertEqual((w["pct"], w["used"]), (100, 1620))

    def test_a_number_missing_is_worked_out_from_the_other(self):
        self.assertEqual(self.one(premium=quota(quota_remaining=None, percent_remaining=40))["used"], 900)
        self.assertEqual(self.one(premium=quota(quota_remaining=300, percent_remaining=None))["pct"], 80)
        self.assertEqual(agentlimits.copilot_windows(answer(premium=quota(quota_remaining=None, percent_remaining=None))), [])

    def test_when_it_resets_from_the_first_that_says(self):
        later = {"quota_reset_at": None}
        self.assertEqual(self.one(premium=quota(**later))["resetsAt"], RESET * 1000)
        self.assertEqual(self.one(premium=quota(**later), quota_reset_date_utc=None, quota_reset_date="2026-01-01")["resetsAt"], RESET * 1000)
        self.assertIsNone(self.one(premium=quota(**later), quota_reset_date_utc="soon")["resetsAt"])

    def test_an_answer_of_another_shape_has_none(self):
        for a in ({}, {"quota_snapshots": []}, {"quota_snapshots": {"premium_interactions": 5}},
                  {"quota_snapshots": {"premium_interactions": {"entitlement": "many", "quota_remaining": True}}}):
            self.assertEqual(agentlimits.copilot_windows(a), [], a)


class Asked(unittest.TestCase):
    """Through gh, as you're signed in there."""

    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.bin = Path(tmp.name) / "bin"
        self.home = Path(tmp.name) / "home"
        self.home.mkdir()
        env = mock.patch.dict(os.environ, {"PATH": str(self.bin), "HOME": str(self.home), "GH_FORCE_TTY": "1"})
        env.start()
        self.addCleanup(env.stop)
        places = mock.patch.object(agentlimits, "PLACES", ("~/.local/bin",))  # (never this computer's own gh)
        places.start()
        self.addCleanup(places.stop)

    def ask(self, **plan):
        put_gh(self.bin, **plan)
        return agentlimits.copilot_limits(NOW, timeout=plan.get("timeout", 15))

    def test_its_numbers(self):
        got = self.ask(out=json.dumps(answer()))
        self.assertEqual((got["ok"], got["login"], got["limits"]["updatedAt"]), (True, "octocat", NOW))
        self.assertEqual([w["pct"] for w in got["limits"]["windows"]], [35.0])
        asked = json.loads((self.bin / "gh.log").read_text())
        self.assertEqual(asked, {"args": ["api", "copilot_internal/user"], "env": {"NO_COLOR": "1", "GH_PROMPT_DISABLED": "1", "GH_FORCE_TTY": None}})

    def test_one_beside_path(self):
        put_gh(self.home / ".local/bin", out=json.dumps(answer()))
        self.assertTrue(agentlimits.copilot_limits(NOW)["ok"])

    def test_why_there_are_none(self):
        self.assertEqual(agentlimits.copilot_limits(NOW)["why"], "no-gh")
        self.assertEqual(self.ask(code=4, err="To get started with GitHub CLI, please run:  gh auth login\n")["why"], "signed-out")
        self.assertEqual(self.ask(code=1, err="gh: Bad credentials (HTTP 401)\n")["why"], "signed-out")
        self.assertEqual(self.ask(code=1, err="error connecting to api.github.com\n")["why"], "failed")
        self.assertEqual(self.ask(out="<html>")["why"], "failed")
        self.assertEqual(self.ask(out="[]")["why"], "failed")
        self.assertEqual(self.ask(wait=5, timeout=0.3)["why"], "failed")

    def test_an_account_without_copilot_has_no_limits(self):
        got = self.ask(code=1, err="gh: Not Found (HTTP 404)\n")
        self.assertEqual((got["ok"], got["limits"]["windows"]), (True, []))

    def test_what_gh_said_isnt_passed_on(self):
        got = self.ask(code=1, err="gho_secret went wrong\n", out="gho_secret")
        self.assertNotIn("gho_", json.dumps(got))


class OnAHost(FakeSSH):
    def test_a_hosts_own_gh(self):
        theirs = self.fake_home / "gh-bin"
        put_gh(theirs, out=json.dumps(answer(login="hubot")))
        out = io.StringIO()
        # (first on PATH there: never this computer's own gh)
        with mock.patch.dict(os.environ, {"FAKE_PATH": f"{theirs}:{os.environ['FAKE_PATH']}"}), mock.patch.object(
                sys, "argv", ["agentlimits.py", "--agent", "github-copilot-cli", "--on", "lab"]), redirect_stdout(out):
            agentlimits.main()
        got = json.loads(out.getvalue())
        self.assertEqual((got["ok"], got.get("login")), (True, "hubot"), got)
        self.assertEqual(got["limits"]["windows"][0]["used"], 524.4)
        self.assertEqual(len((theirs / "gh.log").read_text().splitlines()), 1)


if __name__ == "__main__":
    unittest.main()
