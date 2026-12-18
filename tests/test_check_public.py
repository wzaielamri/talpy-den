"""tools/check_public.py's notes for the maintainer: the planning labels it
refuses in what a commit adds and in every tracked file, and the encoded text
(a checksum, a key) where such a match is chance. Lines that hold a label on
purpose say "check-public: ok", so the check passes over this file."""

import claude_guard  # noqa: F401  (first: no test runs the real claude)
import importlib.util
import unittest
from pathlib import Path
from unittest import mock

ROOT = Path(__file__).resolve().parent.parent
_spec = importlib.util.spec_from_file_location("check_public", ROOT / "tools" / "check_public.py")
check_public = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(check_public)


def labels(line, notes=True):
    """The planning labels the check finds in one line of what a commit adds (notes: as --staged and --all read)."""
    # (nothing of this machine's, nor its ssh config: only the notes are asked here)
    with mock.patch.object(check_public, "personal_strings", return_value=[]), \
            mock.patch.object(check_public, "public_identities", return_value=set()):
        checker = check_public.Checker()
    checker.notes = notes
    checker.check_notes("a file:1", line)
    return [f.rsplit(": ", 1)[1] for f in checker.findings if ": planning label: " in f]


class PlanningLabelTests(unittest.TestCase):
    def test_a_decisions_number(self):
        self.assertEqual(labels("# an override of its own (R48)"), ["R48"])  # check-public: ok
        self.assertEqual(labels("on your own PATH (R51, R52), as you'd type it"), ["R51", "R52"])  # check-public: ok
        self.assertEqual(labels("R51/R52: the one the core passes"), ["R51", "R52"])  # check-public: ok
        self.assertEqual(labels("R100: a later one"), ["R100"])  # check-public: ok
        # (not one: a single digit, four, or a part of a word)
        for line in ("R2 and R1234", "TR48 and R48x", "an R-48 cable", "x86 R8"):
            self.assertEqual(labels(line), [], line)

    def test_a_checklists_part(self):
        self.assertEqual(labels("its own (checklist area 2)"), ["checklist area"])  # check-public: ok
        self.assertEqual(labels("Checklist area 9: verified"), ["Checklist area"])  # check-public: ok
        self.assertEqual(labels("a checklist, an area"), [])

    def test_encoded_text_isnt_words(self):
        # (a lockfile's integrity hash, a key's armored line: base64, where a label's letters come by chance)
        integrity = '"integrity": "sha512-+R08/oI0nl3vfPcqftZRpytksBXDzOUveBq/NBVx0sUp1axwzPQrKinNx5yd5sxPu8j1wIy8AfnVQ+5eFdha6Q=="'
        armored = "mQINBGd3x/Q12+R48/Ruling+abcdefghijklmnopqrstuvwxyz0123456789"  # check-public: ok
        self.assertEqual((labels(integrity), labels(armored)), ([], []))
        # (a short run of those characters is still words)
        self.assertEqual(labels("see a/R48/b"), ["R48"])  # check-public: ok

    def test_only_where_notes_are_read(self):
        # (the history and a built package's files keep what they hold)
        self.assertEqual(labels("(R48, checklist area 2)", notes=False), [])  # check-public: ok


if __name__ == "__main__":
    unittest.main()
