"""The made-up chats the budgets and the app's tests run on (tools/bench/fake_chats.py): --extra N makes N more
short chats beside its three, "Bench tile chat 1" on, with fixed ids, older than the three (so the lists the tests
read still start with those), each one a running one can be (--live)."""
import claude_guard  # noqa: F401  (first: no test runs the real claude)
import json
import os
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

sys.dont_write_bytecode = True
ROOT = Path(__file__).resolve().parent.parent
FAKE = ROOT / "tools" / "bench" / "fake_chats.py"


def run(*args):
    return subprocess.run([sys.executable, "-I", str(FAKE), *[str(a) for a in args]], stdout=subprocess.PIPE,
                          stderr=subprocess.PIPE, universal_newlines=True, timeout=60)


class ExtraChats(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.home = Path(tmp.name)

    def transcripts(self):
        return {p.stem: p for p in (self.home / ".claude" / "projects").glob("*/*.jsonl")}

    def test_extra_chats_beside_the_three(self):
        made = run(self.home, "--extra", 3)
        self.assertEqual(made.returncode, 0, made.stderr)
        found = self.transcripts()
        extra = ["b0000000-0000-4000-8000-0000000001%02d" % k for k in (1, 2, 3)]
        self.assertEqual(sorted(found), sorted(["b0000000-0000-4000-8000-00000000000%d" % k for k in (1, 2, 3)] + extra))
        for k, sid in enumerate(extra, 1):
            lines = [json.loads(line) for line in found[sid].read_text().splitlines()]
            self.assertEqual(lines[0], {"type": "ai-title", "aiTitle": "Bench tile chat %d" % k, "sessionId": sid})
            self.assertEqual(sum(1 for e in lines if e.get("type") == "user" and isinstance(e["message"]["content"], str)), 2,
                             "short: two turns")
        # older than the three, so the lists the tests read start with those
        oldest = min(os.stat(str(found["b0000000-0000-4000-8000-00000000000%d" % k])).st_mtime for k in (1, 2, 3))
        self.assertTrue(all(os.stat(str(found[sid])).st_mtime < oldest for sid in extra))
        # none: the three alone, as before
        again = tempfile.TemporaryDirectory()
        self.addCleanup(again.cleanup)
        self.assertEqual(run(again.name).returncode, 0)
        self.assertEqual(len(list((Path(again.name) / ".claude" / "projects").glob("*/*.jsonl"))), 3)

    def test_an_extra_chat_can_run(self):
        self.assertEqual(run(self.home, "--extra", 2).returncode, 0)
        sleep = subprocess.Popen(["sleep", "30"])
        self.addCleanup(sleep.wait)
        self.addCleanup(sleep.kill)
        live = run("--live", self.home, "b0000000-0000-4000-8000-000000000102", sleep.pid, "working")
        self.assertEqual(live.returncode, 0, live.stderr)
        entry = json.loads((self.home / ".claude" / "sessions" / ("%d.json" % sleep.pid)).read_text())
        self.assertEqual([entry["sessionId"], entry["name"], entry["status"]], ["b0000000-0000-4000-8000-000000000102", "Bench tile chat 2", "busy"])

    def test_extra_takes_a_count(self):
        for bad in ("none", "-1", "100"):
            made = run(self.home, "--extra", bad)
            self.assertNotEqual(made.returncode, 0, bad)


if __name__ == "__main__":
    unittest.main()
