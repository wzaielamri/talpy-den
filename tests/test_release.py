"""The release workflow's notes (.github/workflows/release.yml, its Notes
step): the CHANGELOG entries of the version, fitted in what GitHub takes; the
one version every artifact shares (docs/development.md, Releases); and its
signing key (SECURITY.md): one fingerprint wherever it's named, its secret read
by the sign job alone."""

import claude_guard  # noqa: F401  (first: no test runs the real claude)
import base64
import hashlib
import json
import os
import re
import shutil
import subprocess
import tempfile
import time
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
LIMIT = 125_000  # (GitHub's, for a release's notes: 1.17.0's first try was refused, 175,000)


def notes_step():
    """The Notes step's script, as the runner gets it."""
    text = (ROOT / ".github/workflows/release.yml").read_text()
    start = text.index("      - name: Notes\n        run: |\n") + len("      - name: Notes\n        run: |\n")
    end = text.index("\n      - name: ", start)
    lines = text[start:end].split("\n")
    return "\n".join(line[10:] if line.startswith(" " * 10) else line.strip() for line in lines) + "\n"


def workflow_env(name):
    """A value of release.yml's top-level env."""
    text = (ROOT / ".github/workflows/release.yml").read_text()
    return re.search(rf"^  {name}: (\S+)$", text, re.M).group(1)


def jobs():
    """release.yml's jobs: each one's name and its text."""
    text = (ROOT / ".github/workflows/release.yml").read_text()
    parts = re.split(r"^  ([a-z-]+):\n", text[text.index("\njobs:\n") + len("\njobs:\n"):], flags=re.M)
    return dict(zip(parts[1::2], parts[2::2]))


def fingerprint(armored):
    """An OpenPGP v4 key's fingerprint from its armored public key, without gpg (RFC 4880, 12.2: the SHA-1 of 0x99,
    the public-key packet's two-byte length and its body)."""
    lines = armored.strip().splitlines()
    data = base64.b64decode("".join(line for line in lines[lines.index("") + 1:] if not line.startswith(("=", "-----"))))
    tag = data[0]
    assert tag & 0x80, "not an OpenPGP packet"
    if tag & 0x40:  # new format: the tag in the low 6 bits, then the length
        kind, first = tag & 0x3F, data[1]
        if first < 192:
            length, start = first, 2
        elif first < 224:
            length, start = ((first - 192) << 8) + data[2] + 192, 3
        else:
            length, start = int.from_bytes(data[2:6], "big"), 6
    else:  # old format: the tag in bits 5-2, the length's size in bits 1-0
        kind, size = (tag >> 2) & 0x0F, (1, 2, 4)[tag & 0x03]
        length, start = int.from_bytes(data[1:1 + size], "big"), 1 + size
    assert kind == 6, "not a public-key packet"
    packet = data[start:start + length]
    assert packet[0] == 4, "not a v4 key"
    return hashlib.sha1(b"\x99" + len(packet).to_bytes(2, "big") + packet).hexdigest().upper()


def spaced(fpr):
    """A fingerprint as gpg shows it, in groups of four."""
    return " ".join(fpr[i:i + 4] for i in range(0, len(fpr), 4))


class ReleaseNotesTests(unittest.TestCase):
    def notes(self, version, root_log, vscode_log):
        with tempfile.TemporaryDirectory() as tmp:
            (Path(tmp) / "vscode").mkdir()
            Path(tmp, "CHANGELOG.md").write_text(root_log)
            Path(tmp, "vscode/CHANGELOG.md").write_text(vscode_log)
            subprocess.run(["bash", "-e", "-c", notes_step()], cwd=tmp, check=True,
                           env=dict(os.environ, VERSION=version, TAG="v" + version,
                                    SIGNING_KEY_FPR=workflow_env("SIGNING_KEY_FPR")))
            return Path(tmp, "notes.md").read_text()

    def test_this_releases_notes_fit(self):
        version = re.search(r'"Version": "([0-9.]+)"', (ROOT / "package/metadata.json").read_text()).group(1)
        root_log, vscode_log = (ROOT / "CHANGELOG.md").read_text(), (ROOT / "vscode/CHANGELOG.md").read_text()
        notes = self.notes(version, root_log, vscode_log)
        self.assertLess(len(notes), LIMIT)
        if "### Highlights" in root_log.split(f"## {version}", 1)[1].split("\n## ", 1)[0]:
            self.assertTrue(notes.startswith("## Highlights\n"))  # (only those, and links to every change)
            self.assertIn(f"blob/v{version}/CHANGELOG.md", notes)
            self.assertNotIn("### Every change", notes)
        else:
            self.assertTrue(notes.startswith("## Talpy Den\n"))
        self.assertIn("## Install", notes)
        self.assertIn(f"talpy-den-{version}.vsix", notes)
        self.assertNotIn(".plasmoid", notes)  # (the widgets are held after 1.24.1: the release has no file of theirs)
        # how to check the files, with the key's fingerprint
        self.assertIn("`SHA256SUMS.asc`", notes)
        self.assertIn(f"fingerprint `{spaced(workflow_env('SIGNING_KEY_FPR'))}`", notes)
        self.assertIn(f"blob/v{version}/docs/install.md#checking-a-download", notes)

    def test_short_notes_keep_both_lists_long_ones_link_and_cut_after_an_entry(self):
        head = "# Changelog\n\n## 9.9.9 (2030-01-01)\n\n"
        short = self.notes("9.9.9", head + "- **One:** it works.\n", head.replace(" (2030-01-01)", "") + "- **Two:** it\n  works too.\n")
        self.assertIn("- **One:** it works.\n\n## VS Code\n\n- **Two:** it\n  works too.\n", short)
        # the widget's list fits, the VS Code one doesn't: a link to it
        many = "".join(f"- **Change {i}:** " + "x" * 600 + "\n" for i in range(150))
        notes = self.notes("9.9.9", head + many, head + many)
        self.assertLess(len(notes), LIMIT)
        self.assertIn("- **Change 149:**", notes)
        self.assertIn("## VS Code\n\nIts changes are in [vscode/CHANGELOG.md](https://github.com/wzaielamri/talpy-den/blob/v9.9.9/vscode/CHANGELOG.md).", notes)
        # longer still: the list stops after a whole entry, with a link to the rest
        more = "".join(f"- **Change {i}:** " + "x" * 600 + "\n" for i in range(400))
        notes = self.notes("9.9.9", head + more, head + more)
        self.assertLess(len(notes), LIMIT)
        self.assertNotIn("- **Change 399:**", notes)
        cut = notes[:notes.index("\n\n… and more")]
        self.assertRegex(cut, r"- \*\*Change \d+:\*\* x{600}$")  # (a whole entry, then the link)
        self.assertIn("… and more: the whole list is in [CHANGELOG.md](https://github.com/wzaielamri/talpy-den/blob/v9.9.9/CHANGELOG.md).", notes)
        self.assertIn("## Install", notes)


class SigningTests(unittest.TestCase):
    def test_one_fingerprint_everywhere_its_named(self):
        key, fpr = workflow_env("SIGNING_KEY"), workflow_env("SIGNING_KEY_FPR")
        self.assertEqual(fingerprint((ROOT / key).read_text()), fpr)
        for doc in ("README.md", "SECURITY.md", "docs/install.md"):
            with self.subTest(doc):
                text = (ROOT / doc).read_text()
                self.assertIn(spaced(fpr), text)
                self.assertIn(Path(key).name, text)
                # (no other fingerprint beside it)
                self.assertEqual(set(re.findall(r"`((?:[0-9A-F]{4} ){9}[0-9A-F]{4})`", text)), {spaced(fpr)})

    @unittest.skipUnless(shutil.which("gpg"), "needs gpg")
    def test_the_key_has_over_15_months_left(self):
        """The release key stays valid for over 15 months more, so a successor is published well before it ends."""
        with tempfile.TemporaryDirectory() as home:
            out = subprocess.run(["gpg", "--batch", "--with-colons", "--show-keys", str(ROOT / workflow_env("SIGNING_KEY"))],
                                 capture_output=True, text=True, check=True, env=dict(os.environ, GNUPGHOME=home)).stdout
        pub = next(line.split(":") for line in out.splitlines() if line.startswith("pub:"))
        self.assertEqual(pub[3], "1")  # RSA
        self.assertGreaterEqual(int(pub[2]), 4096)
        self.assertTrue(pub[6], "the key never expires")
        self.assertGreater(int(pub[6]) - time.time(), 456 * 86400, "the signing key ends within 15 months")

    def test_the_secret_is_read_by_the_sign_job_alone(self):
        found = jobs()
        self.assertEqual([name for name, text in found.items() if "secrets.PACKAGES_SIGNING_KEY" in text], ["sign"])
        sign = found["sign"]
        self.assertIn("\n    environment: packages\n", sign)
        # Fedora's rpm in an image pinned by its digest, no code of the repository, no npm
        self.assertRegex(sign, r"\n      image: registry\.fedoraproject\.org/fedora:\d+@sha256:[0-9a-f]{64}\n")
        self.assertNotIn("actions/checkout", sign)
        self.assertNotIn("npm", sign)

    def test_every_action_is_pinned_by_its_commit(self):
        uses = re.findall(r"uses: (\S+)", (ROOT / ".github/workflows/release.yml").read_text())
        self.assertTrue(uses)
        for use in uses:
            self.assertRegex(use, r"^[\w.-]+/[\w.-]+@[0-9a-f]{40}$")

    def test_published_only_after_the_checks_as_a_draft_first(self):
        found = jobs()
        self.assertIn("needs: [verify, verify-rpm]", found["publish"])
        self.assertIn("--draft ", found["publish"])
        self.assertIn("--draft=false", found["publish"])
        for store in ("marketplace", "openvsx"):  # (each job runs in the environment of its name)
            with self.subTest(store):
                self.assertIn("needs: publish", found[store])
                self.assertIn(f"\n    environment: {store}\n", found[store])
                self.assertIn("name: signed", found[store])  # (the very .vsix SHA256SUMS lists)
                self.assertNotIn("secrets.", found[store])  # (a token of the run, traded: no stored key)

    def test_the_public_check_reads_every_file_the_app_ships(self):
        # (the app's dist/ as the rpm and deb take it: every bundle file beside main.js by a glob, so one the build
        # adds there is read too; the core's files and the pages' folders whole)
        line = next(line for line in (ROOT / ".github/workflows/release.yml").read_text().splitlines()
                    if "check_public.py dist" in line)
        self.assertEqual(line.split("check_public.py ")[1].split(), ["dist/*.js", "dist/core", "dist/ui"])


class SharedVersionTests(unittest.TestCase):
    def test_app_version_is_the_shared_version(self):
        """The app's (its rpm's) version is the widget's, the GNOME extension's and VS Code's."""
        shared = json.loads((ROOT / "package/metadata.json").read_text())["KPlugin"]["Version"]
        self.assertEqual(json.loads((ROOT / "gnome/extension/metadata.json").read_text())["version-name"], shared)
        self.assertEqual(json.loads((ROOT / "vscode/package.json").read_text())["version"], shared)
        self.assertEqual(json.loads((ROOT / "app/package.json").read_text())["version"], shared)


if __name__ == "__main__":
    unittest.main()
