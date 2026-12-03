"""The status check's cost (tools/bench/status_cost.py): what a check keeps between the checks the core's worker
runs (package/contents/code/worker.py: talpy_den.py's folder listings, _LISTED, and the JSON files it parsed,
_KEPT_JSON: the accounts' .claude.json, the cache's links.json and the token caches) never changes what it answers. Each test runs a worker as the core does, in a made-up home of its
own (tools/bench/fake_chats.py --many 60: three accounts, 40 project folders), its folders and account files dated
an hour back, so what a check keeps is kept (one that changed in the last RACY_NS is read again each time).

The cost itself (a check where nothing changed costs at most 20 ms of CPU, at the owner's scale: 1,200 transcripts)
is measured in real time, so it runs on its own, as the scroll tests and the app's budgets do:
TALPY_DEN_REALTIME=1 python3 -m unittest discover -s tests -p test_status_cost.py (docs/development.md)."""
import claude_guard  # noqa: F401  (first: no test runs the real claude)
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import time
import unittest
from pathlib import Path

from test_worker import Worker, environment, status

sys.dont_write_bytecode = True
ROOT = Path(__file__).resolve().parent.parent
CODE = ROOT / "package" / "contents" / "code"
BENCH = ROOT / "tools" / "bench"
sys.path.insert(0, str(BENCH))
import status_cost  # noqa: E402

CHECK = status_cost.ARGV   # (the app's check, its plan usage never fetched)
REALTIME = unittest.skipUnless(os.environ.get("TALPY_DEN_REALTIME") == "1",
                               "measured in real time: TALPY_DEN_REALTIME=1, on its own (docs/development.md)")


def made_home(root, many):
    """fake_chats.py's home with many more transcripts, its folders and account files an hour old."""
    home = root / "home"
    subprocess.run([sys.executable, "-I", str(BENCH / "fake_chats.py"), str(home), "--many", str(many)],
                   check=True, stdout=subprocess.DEVNULL)
    hour_ago = time.time() - 3600
    for profile in home.glob(".claude*"):
        if profile.is_dir():
            for folder in [profile / "projects", *(profile / "projects").iterdir()]:
                os.utime(str(folder), (hour_ago, hour_ago))
            if (profile / ".claude.json").is_file():
                os.utime(str(profile / ".claude.json"), (hour_ago, hour_ago))
    return home


def answer(stdout):
    """A check's JSON, but when it was made (generatedAt: the only field two checks of an unchanged home differ in)."""
    found = status(stdout)
    found.pop("generatedAt", None)
    return found


def group_of(found, key):
    return next(g for g in found["groups"] if key in g["profileKeys"])


class StatusCost(unittest.TestCase):
    def setUp(self):
        self.root = Path(tempfile.mkdtemp(prefix="talpy-den-cost-"))
        self.addCleanup(shutil.rmtree, str(self.root), True)
        self.home = made_home(self.root, 60)
        self.env = environment(self.home)
        self.log = open(str(self.root / "worker-stderr.log"), "wb")
        self.addCleanup(self.log.close)
        self.worker = Worker(self.env, self.log)
        self.addCleanup(self.worker.close)
        self.asked = 0

    def check(self):
        """A check the worker answers, as JSON."""
        self.asked += 1
        got = self.worker.ask({"id": self.asked, "argv": CHECK, "env": self.env})
        self.assertEqual(got["code"], 0, got["stderr"])
        return answer(got["stdout"])

    def fresh(self):
        """A check in a Python of its own (nothing kept from before), as JSON."""
        run = subprocess.run([sys.executable, "-I", str(CODE / "talpy_den.py"), *CHECK], env=self.env,
                             stdout=subprocess.PIPE, stderr=subprocess.PIPE, timeout=60, check=True)
        return answer(run.stdout.decode("utf-8"))

    def transcripts(self, profile):
        """A profile's transcripts by folder, each folder's newest first."""
        folders = {}
        for f in (self.home / profile / "projects").glob("*/*.jsonl"):
            folders.setdefault(f.parent, []).append(f)
        return {d: sorted(fs, key=lambda f: -f.stat().st_mtime) for d, fs in folders.items()}

    def test_a_check_with_nothing_changed_answers_what_a_fresh_python_answers(self):
        self.check()
        kept = self.check()
        self.assertEqual(len(kept["groups"]), 3)
        self.assertTrue(all(g["recent"] for g in kept["groups"]))
        self.assertEqual(kept, self.fresh())

    def test_a_transcript_appended_between_two_checks_is_seen_by_the_second(self):
        before = self.check()
        # (one that isn't its folder's newest, nor on its account's first page)
        listed = {c["sessionId"] for g in before["groups"] for c in g["recent"]}
        profile, folder, chat = next((p, d, fs[-1]) for p in (".claude-work", ".claude-home")
                                     for d, fs in sorted(self.transcripts(p).items())
                                     if len(fs) > 1 and fs[-1].stem not in listed)
        was = folder.stat().st_mtime_ns
        with open(str(chat), "a") as f:
            f.write(json.dumps({"type": "user", "sessionId": chat.stem, "cwd": str(self.home), "uuid": "appended-1",
                                "timestamp": time.strftime("%Y-%m-%dT%H:%M:%S.000Z", time.gmtime()),
                                "message": {"role": "user", "content": "One more question about the cache."}}) + "\n")
        self.assertEqual(folder.stat().st_mtime_ns, was, "an append leaves its folder as it was")
        after = self.check()
        first = group_of(after, profile)["recent"][0]
        self.assertEqual((first["sessionId"], first["lastActive"]), (chat.stem, int(chat.stat().st_mtime * 1000)))
        self.assertEqual(after, self.fresh())

    def test_a_new_transcript_file_and_a_removed_one_are_seen_by_the_next_check(self):
        before = self.check()
        recent = group_of(before, ".claude-home")["recent"]
        gone = next(self.home.glob(".claude-home/projects/*/%s.jsonl" % recent[0]["sessionId"]))
        folder = next(d for d in sorted(self.transcripts(".claude-home")) if d != gone.parent)
        new = folder / "d0000000-0000-4000-8000-000000000001.jsonl"
        new.write_text(json.dumps({"type": "ai-title", "aiTitle": "A chat that came between", "sessionId": new.stem}) + "\n"
                       + json.dumps({"type": "user", "sessionId": new.stem, "cwd": str(self.home), "uuid": "new-1",
                                     "timestamp": time.strftime("%Y-%m-%dT%H:%M:%S.000Z", time.gmtime()),
                                     "message": {"role": "user", "content": "A new chat."}}) + "\n")
        gone.unlink()
        after = self.check()
        listed = [(c["sessionId"], c["name"]) for c in group_of(after, ".claude-home")["recent"]]
        self.assertEqual(listed[0], (new.stem, "A chat that came between"))
        self.assertNotIn(recent[0]["sessionId"], [sid for sid, _name in listed])
        self.assertEqual(after, self.fresh())

    def test_an_account_file_changed_between_two_checks_is_seen_by_the_second(self):
        before = self.check()
        chat = group_of(before, ".claude-work")["recent"][0]
        asks = "Claude will ask whether you trust"   # (its folder no longer trusted: claude_command's note)
        self.assertEqual((group_of(before, ".claude-work")["plan"], asks in chat["openCommand"]), ("Team", False))
        account = self.home / ".claude-work" / ".claude.json"
        data = json.loads(account.read_text())
        data["oauthAccount"]["organizationType"] = "claude_max"
        data["projects"][chat["cwd"]]["hasTrustDialogAccepted"] = False
        account.write_text(json.dumps(data, indent=2))
        after = self.check()
        again = next(c for c in group_of(after, ".claude-work")["recent"] if c["sessionId"] == chat["sessionId"])
        self.assertEqual((group_of(after, ".claude-work")["plan"], asks in again["openCommand"]), ("Max", True))
        self.assertEqual(after, self.fresh())

    def test_a_project_folder_linked_to_what_comes_later_is_listed_once_it_came(self):
        # (a disk mounted after the worker listed projects/: the link was there, projects/ doesn't change)
        projects = self.home / ".claude-home" / "projects"
        target = self.root / "disk" / "-home-u-repos-on-disk"
        os.symlink(str(target), str(projects / target.name))
        hour_ago = time.time() - 3600
        os.utime(str(projects), (hour_ago, hour_ago))
        was = projects.stat().st_mtime_ns
        self.check()
        self.check()
        target.mkdir(parents=True)
        chat = target / "f0000000-0000-4000-8000-000000000001.jsonl"
        chat.write_text(json.dumps({"type": "user", "sessionId": chat.stem, "cwd": str(self.home), "uuid": "on-disk-1",
                                    "timestamp": time.strftime("%Y-%m-%dT%H:%M:%S.000Z", time.gmtime()),
                                    "message": {"role": "user", "content": "On the disk."}}) + "\n")
        self.assertEqual(projects.stat().st_mtime_ns, was, "projects/ as it was")
        after = self.check()
        self.assertIn(chat.stem, [c["sessionId"] for c in group_of(after, ".claude-home")["recent"]])
        self.assertEqual(after, self.fresh())

    @REALTIME
    def test_a_check_where_nothing_changed_costs_at_most_20_ms_of_cpu_with_1200_transcripts(self):
        home = made_home(self.root / "many", 1200)
        run = subprocess.run([sys.executable, "-I", str(BENCH / "status_cost.py"), str(home), "--checks", "25"],
                             stdout=subprocess.PIPE, stderr=subprocess.PIPE, universal_newlines=True, timeout=600)
        self.assertEqual(run.returncode, 0, run.stdout + run.stderr)
        median = float(re.search(r"^median after the first 5: ([\d.]+) ms", run.stdout, re.M).group(1))
        print("\n  a check where nothing changed, 1,200 transcripts: %.1f ms of CPU (median of 20)" % median)
        self.assertLessEqual(median, 20.0, run.stdout)


if __name__ == "__main__":
    unittest.main()
