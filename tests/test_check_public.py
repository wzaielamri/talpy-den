"""tools/check_public.py's notes for the maintainer: the planning labels it
refuses in what a commit adds and in every tracked file, and the encoded text
(a checksum, a key) where such a match is chance. Lines that hold a label on
purpose say "check-public: ok", so the check passes over this file."""

import claude_guard  # noqa: F401  (first: no test runs the real claude)
import importlib.util
import re
import unittest
from pathlib import Path
from unittest import mock

ROOT = Path(__file__).resolve().parent.parent
_spec = importlib.util.spec_from_file_location("check_public", ROOT / "tools" / "check_public.py")
check_public = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(check_public)


def a_checker():
    """A check that knows nothing of this machine's, nor its ssh config."""
    with mock.patch.object(check_public, "personal_strings", return_value=[]), \
            mock.patch.object(check_public, "public_identities", return_value=set()):
        return check_public.Checker()


def labels(line, notes=True):
    """The planning labels the check finds in one line of what a commit adds (notes: as --staged and --all read)."""
    checker = a_checker()
    checker.notes = notes
    checker.check_notes("a file:1", line)
    return [f.rsplit(": ", 1)[1] for f in checker.findings if ": planning label: " in f]


class PlanningLabelTests(unittest.TestCase):
    def test_a_decisions_number(self):
        self.assertEqual(labels("# a note (R10)"), ["R10"])  # check-public: ok
        self.assertEqual(labels("a cup of tea (R10, R20), then a walk"), ["R10", "R20"])  # check-public: ok
        self.assertEqual(labels("R10/R20: the blue one"), ["R10", "R20"])  # check-public: ok
        self.assertEqual(labels("R200: later"), ["R200"])  # check-public: ok
        # (not one: a single digit, four, or a part of a word)
        for line in ("R2 and R1234", "TR10 and R10x", "an R-10 cable", "x86 R8"):
            self.assertEqual(labels(line), [], line)

    def test_a_checklists_part(self):
        self.assertEqual(labels("a quiet garden (checklist area 9)"), ["checklist area"])  # check-public: ok
        self.assertEqual(labels("Checklist area 7: the shed"), ["Checklist area"])  # check-public: ok
        self.assertEqual(labels("a checklist, an area"), [])

    def test_encoded_text_isnt_words(self):
        # (a lockfile's integrity hash, a key's armored line: base64, where a label's letters come by chance)
        integrity = '"integrity": "sha512-+R08/oI0nl3vfPcqftZRpytksBXDzOUveBq/NBVx0sUp1axwzPQrKinNx5yd5sxPu8j1wIy8AfnVQ+5eFdha6Q=="'
        armored = "mQINBGd3x/Q12+R10/Ruling+abcdefghijklmnopqrstuvwxyz0123456789"  # check-public: ok
        self.assertEqual((labels(integrity), labels(armored)), ([], []))
        # (a short run of those characters is still words)
        self.assertEqual(labels("see a/R10/b"), ["R10"])  # check-public: ok

    def test_only_where_notes_are_read(self):
        # (the history and a built package's files keep what they hold)
        self.assertEqual(labels("(R10, checklist area 9)", notes=False), [])  # check-public: ok


class EmailTests(unittest.TestCase):
    def test_brotlis_dictionary_holds_no_address(self):
        # (the app's pdf.js has that dictionary, on one line with all the rest of its code: an address there is still found)
        checker = a_checker()
        checker.check_line("pdf.js:1", "QfobwfgF`lmlnz#jm@kbswfq.pkbgltMlwbaof?,wg=")  # check-public: ok
        self.assertEqual(checker.findings, [])
        checker.check_line("pdf.js:1", "jm@kbswfq.pkbgltMlwbaof?,wg= someone@somewhere.net")  # check-public: ok
        self.assertEqual(len(checker.findings), 1)


class PasswordInUrlTests(unittest.TestCase):
    def found(self, text):
        return re.search(dict(check_public.TOKENS)["password in URL"], text) is not None

    def test_a_password_in_an_address_is_found(self):
        # (put together here: a whole one in this file is refused too)
        for start, rest in (("git clone https:", "//me:s3cret@git.example.org/x"), ('url = "postgres:', '//app:pa%22ss@db/x"')):
            self.assertTrue(self.found(start + rest), start)

    def test_a_minified_lists_next_address_isnt_one(self):
        self.assertFalse(self.found('{website:"https:' + '//a.example",icon:null,npx:{package:"@b/c@1.0"}}'))


if __name__ == "__main__":
    unittest.main()
