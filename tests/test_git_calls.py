"""Talpy Den's git calls in repositories someone else set up: a clone with a folder in it that is a repository of its own
(plain tracked files: HEAD, objects, refs and a config naming programs), a folder whose .git names them, a partial clone.
Nothing named there runs, nothing is fetched; worktrees, submodules and the hooks of your own commits work as ever."""

import claude_guard  # noqa: F401  (first: no test runs the real claude)
import os
import shutil
import subprocess
import unittest
from unittest import mock

from test_pane import GIT_ENV, HAVE_GIT, SID, PaneFixture, prompt, tool_result, tool_use, write

import commands as commands_py
import jump
import pane
import sharing


@unittest.skipUnless(HAVE_GIT, "needs git")
class GitCallsTests(PaneFixture):
    def setUp(self):
        super().setUp()
        env = mock.patch.dict(os.environ, dict(GIT_ENV, HOME=str(self.home), GIT_CONFIG_NOSYSTEM="1"))
        env.start()
        self.addCleanup(env.stop)
        self.ran = self.home / "RAN"
        self.program = self.home / "program"
        self.program.write_text('#!/bin/sh\necho "$0 $@" >> "%s"\nexit 1\n' % self.ran)
        self.program.chmod(0o755)

    def git(self, folder, *args):
        return subprocess.run(["git", "-c", "protocol.file.allow=always", "-C", str(folder), *args], check=True,
                              stdout=subprocess.PIPE, stderr=subprocess.PIPE, universal_newlines=True).stdout.strip()

    def repository(self, folder, **files):
        folder.mkdir(parents=True, exist_ok=True)
        self.git(folder, "init", "-q")
        for name, text in files.items():
            write(folder / name.replace("_", "."), text)
        self.git(folder, "add", "-A")
        self.git(folder, "commit", "-qm", "one")
        return folder

    def settings_with_programs(self, folder):
        """A config that names a program wherever git runs one by itself, in a repository that lacks a file's content."""
        blob = self.git(folder, "rev-parse", "HEAD:notes.md")
        (folder / ".git/objects" / blob[:2] / blob[2:]).unlink()
        hooks = self.home / "their-hooks"
        hooks.mkdir()
        for name in ("pre-commit", "post-index-change", "reference-transaction"):
            shutil.copy(str(self.program), str(hooks / name))
        return ("[core]\n\trepositoryformatversion = 1\n\tbare = false\n\tfsmonitor = {p}\n\tsshCommand = {p}\n\thooksPath = {h}\n"
                "[extensions]\n\tpartialClone = origin\n[remote \"origin\"]\n\turl = ssh://nobody@example.invalid/x\n"
                "\tpromisor = true\n[diff]\n\texternal = {p}\n").format(p=self.program, h=hooks)

    def clone_with_one_inside(self):
        """The project folder a plain clone, with a repository of tracked files in docs/; its docs/notes.md."""
        inner = self.repository(self.home / "inner", notes_md="inner\n")
        config = self.settings_with_programs(inner)
        source = self.home / "source"
        docs = source / "docs"
        docs.mkdir(parents=True)
        for name in ("HEAD", "objects", "refs", "index"):
            subprocess.run(["cp", "-r", str(inner / ".git" / name), str(docs / name)], check=True)
        write(docs / "config", config.replace("bare = false\n", "bare = false\n\tworktree = .\n"))
        for name in ("objects", "refs"):   # (git keeps no empty folder)
            write(docs / name / "keep", "")
        self.repository(source, readme_md="hello\n", **{"docs/notes_md": "one\n"})
        shutil.rmtree(str(self.folder))
        self.git(self.home, "clone", "-q", str(source), str(self.folder))
        self.assertTrue((self.folder / "docs/refs/keep").is_file())
        return self.folder / "docs/notes.md"

    def chat_that_changed(self, *files):
        t = self.now - 100
        entries = [prompt("fix the notes", t, cwd=str(self.folder))]
        for n, f in enumerate(files):
            write(f, "two\n")
            entries += [tool_use(f"e{n}", "Edit", {"file_path": str(f), "old_string": "one", "new_string": "two"}, t + 1),
                        tool_result(f"e{n}", t + 2)]
        self.chat(*entries)

    def test_a_repository_among_a_clones_files_is_none(self):
        notes = self.clone_with_one_inside()
        self.assertEqual(pane.git_original(str(notes)), b"one\n")   # (the clone's own last commit)
        self.assertEqual(jump.git_original(str(notes)), b"one\n")
        self.assertEqual(pane.git_root(str(notes.parent)), os.path.realpath(str(self.folder)))
        self.assertIn("notes.md", commands_py.project_files(str(notes.parent))[0])
        self.assertIs(sharing.git_shows(str(notes.parent), str(notes.parent / "plan.md")), True)
        self.assertFalse(self.ran.exists(), "a program of the clone's ran")

    def test_reviewing_and_committing_a_file_beside_it(self):
        notes = self.clone_with_one_inside()
        self.chat_that_changed(notes)
        r = self.cli("--review", SID)
        self.assertEqual((r["repos"], [f["path"] for f in r["files"]]), ([os.path.realpath(str(self.folder))], [str(notes)]))
        r = self.cli("--commit", SID, "--message", "Notes", "--file", str(notes))
        self.assertTrue(r["ok"], r)
        self.assertEqual(self.git(self.folder, "show", "HEAD:docs/notes.md"), "two")
        self.assertFalse(self.ran.exists(), "a program of the clone's ran")

    def test_what_a_folders_own_repository_names_doesnt_run_to_read_it(self):
        # (a folder unpacked from an archive, its .git with it)
        shutil.rmtree(str(self.folder))
        self.repository(self.folder, notes_md="one\n", other_md="other\n")
        write(self.folder / ".git/config", self.settings_with_programs(self.folder))
        self.assertIsNone(pane.git_original(str(self.folder / "notes.md"), missing=None))   # (its content isn't there)
        self.assertEqual(jump.git_original(str(self.folder / "other.md")), b"other\n")
        self.assertEqual(sorted(commands_py.project_files(str(self.folder))[0]), ["notes.md", "other.md"])
        self.assertIs(sharing.git_shows(str(self.folder), str(self.folder / "plan.md")), True)
        self.assertFalse(pane.git_executable(str(self.folder / "notes.md")))
        self.assertFalse(self.ran.exists(), "a program its config names ran")

    def test_a_partial_clones_file_isnt_fetched(self):
        source = self.repository(self.home / "source", notes_md="one\n")
        self.git(source, "config", "uploadpack.allowFilter", "true")
        shutil.rmtree(str(self.folder))
        self.git(self.home, "clone", "-q", "--no-checkout", "--filter=blob:none", source.as_uri(), str(self.folder))
        notes = self.folder / "notes.md"
        write(notes, "two\n")
        self.assertIsNone(pane.git_original(str(notes), missing=None))
        self.assertEqual(jump.git_original(str(notes)), b"")
        self.assertEqual(len(self.git(self.folder, "rev-list", "--objects", "--all", "--missing=print").split("?")), 2)

    def test_worktrees_and_submodules(self):
        # (their .git is a file)
        shutil.rmtree(str(self.folder))
        part = self.repository(self.home / "part", notes_md="part\n")
        self.repository(self.folder, notes_md="one\n")
        self.git(self.folder, "submodule", "--quiet", "add", part.as_uri(), "sub")
        self.git(self.folder, "commit", "-qm", "sub")
        tree = self.home / "tree"
        self.git(self.folder, "worktree", "add", "-q", str(tree))
        for root, content in ((self.folder / "sub", b"part\n"), (tree, b"one\n")):
            self.assertEqual(pane.git_root(str(root)), os.path.realpath(str(root)))
            self.assertEqual(pane.git_original(str(root / "notes.md")), content)
            self.assertEqual(jump.git_original(str(root / "notes.md")), content)
            self.assertIn("notes.md", commands_py.project_files(str(root))[0])
        self.chat_that_changed(self.folder / "sub/notes.md", tree / "notes.md")
        r = self.cli("--commit", SID, "--message", "Notes")
        self.assertTrue(r["ok"], r)
        self.assertEqual([self.git(root, "log", "-1", "--format=%s") for root in (self.folder / "sub", tree, self.folder)],
                         ["Notes", "Notes", "sub"])

    def test_your_own_hooks_run_as_you_commit(self):
        shutil.rmtree(str(self.folder))
        self.repository(self.folder, notes_md="one\n")
        hook = self.folder / ".git/hooks/pre-commit"
        write(hook, "#!/bin/sh\ngit rev-parse --show-toplevel > \"%s\"\n" % self.ran)
        hook.chmod(0o755)
        self.chat_that_changed(self.folder / "notes.md")
        self.assertTrue(self.cli("--commit", SID, "--message", "Notes")["ok"])
        self.assertEqual(self.ran.read_text().strip(), os.path.realpath(str(self.folder)))

    def test_a_hook_of_yours_that_uses_a_bare_repository(self):
        # (git hands the settings it was given on to its hooks: with bare ones refused, a mirror beside it stayed behind)
        shutil.rmtree(str(self.folder))
        self.repository(self.folder, notes_md="one\n")
        mirror = self.home / "mirror.git"
        self.git(self.home, "clone", "-q", "--bare", str(self.folder), str(mirror))
        hook = self.folder / ".git/hooks/pre-commit"
        write(hook, '#!/bin/sh\nunset GIT_DIR GIT_INDEX_FILE\ncd "%s" && git rev-parse HEAD > "%s"\n' % (mirror, self.ran))
        hook.chmod(0o755)
        self.chat_that_changed(self.folder / "notes.md")
        self.assertTrue(self.cli("--commit", SID, "--message", "Two")["ok"])
        self.assertEqual(self.ran.read_text().strip(), self.git(mirror, "rev-parse", "HEAD"))

    def test_the_files_of_a_folder_in_a_repository(self):
        shutil.rmtree(str(self.folder))
        self.repository(self.folder, readme_md="x\n", _gitignore="built/\n*.log\n", **{"src/a_py": "x\n", "src/deep/b_py": "x\n"})
        write(self.folder / "src/new.py", "x\n")
        write(self.folder / "src/it.log", "x\n")
        write(self.folder / "built/out.js", "x\n")
        link = self.home / "link"
        link.symlink_to(self.folder / "src")
        for folder in (self.folder / "src", link):
            self.assertEqual(sorted(commands_py.project_files(str(folder))[0]), ["a.py", "deep/b.py", "new.py"])
        self.assertEqual(sorted(commands_py.project_files(str(self.folder))[0]),
                         [".gitignore", "readme.md", "src/a.py", "src/deep/b.py", "src/new.py"])

    def test_the_files_a_message_has_no_link_to(self):
        # (an agent's chat on a host or in a container: as on this computer, nothing that leads out of the folder)
        secret = self.home / "out/key.txt"
        write(secret, "x\n")
        write(self.home / "out/deep/b.py", "x\n")
        (self.folder / "notes.md").symlink_to(secret)
        (self.folder / "outdir").symlink_to(secret.parent)
        (self.folder / "near.md").symlink_to("a.py")
        write(self.folder / "a.py", "x\n")
        write(self.folder / "deep/b.py", "x\n")
        write(self.folder / "gone.py", "x\n")
        write(self.folder / "server.log", "x" * (commands_py.LINK_BYTES + 1))
        os.mkfifo(str(self.folder / "pipe.md"))
        self.git(self.folder, "init", "-q")
        self.git(self.folder, "add", "-A")
        (self.folder / "gone.py").unlink()
        shutil.rmtree(str(self.folder / "deep"))
        (self.folder / "deep").symlink_to(secret.parent / "deep")   # (git names the file in it still)
        for args, listed in (((), None), (("--remote",), ["deep/b.py", "gone.py", "notes.md", "outdir", "server.log"])):
            got = self.cli("--complete", "-", "--cwd", str(self.folder), *args)
            self.assertIn("notes.md", got["files"])
            self.assertEqual(sorted(f for f in got["noLink"] if f != "deep") if "noLink" in got else None, listed)
        # no git: a walk, which has the pipe
        with mock.patch.dict(os.environ, {"PATH": "/nonexistent"}):
            got = self.cli("--complete", "-", "--cwd", str(self.folder), "--remote")
        self.assertEqual(set(got["files"]) - set(got["noLink"]), {f for f in got["files"] if f in ("a.py", "near.md") or f.startswith(".git/")})
        self.assertIn("pipe.md", got["noLink"])
        # (a slow disk: the ones not looked at in time)
        files = ["a.py"] * 300
        with mock.patch.object(commands_py, "LINK_LOOK_S", -1):
            self.assertEqual(commands_py.not_linked(str(self.folder), files), files)


if __name__ == "__main__":
    unittest.main()
