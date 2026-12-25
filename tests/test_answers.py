"""What's taken of another machine's answer (answers.py): an honest one whole; anything else is dropped, cut or left out,
in one place and with the machine's name, and takes nothing of this computer's with it."""
import claude_guard  # noqa: F401  (first: no test runs the real claude)
import base64
import contextlib
import io
import json
import re
import subprocess
import sys
import time
import unittest
from pathlib import Path
from unittest import mock

sys.dont_write_bytecode = True
CODE = Path(__file__).resolve().parent.parent / "package/contents/code"
sys.path.insert(0, str(CODE))
import answers  # noqa: E402
import pane  # noqa: E402
import remote  # noqa: E402
import sharing  # noqa: E402
import talpy_den as td  # noqa: E402
import week  # noqa: E402
import whole_answers  # noqa: E402
from test_remote import FakeSSH  # noqa: E402

CHAT = "5c1d7a6e-0d4f-4a8b-9a51-1f2e3d4c5b6a"
NOW = int(time.time() * 1000)


@contextlib.contextmanager
def says(answer):
    """A machine that answers so, whatever it's asked."""
    said = subprocess.CompletedProcess([], 0, "\n" + td.REMOTE_MARK + " " + json.dumps(answer) + "\n", "")
    with whole_answers.made_up(), mock.patch.object(remote, "run_script", return_value=said):
        yield


def ran(module, *args):
    out = io.StringIO()
    with contextlib.redirect_stdout(out), mock.patch.object(sys, "argv", ["x", *args]):
        module.main()
    return json.loads(out.getvalue().strip().splitlines()[-1])


class HonestTests(FakeSSH):
    def setUp(self):
        super().setUp()
        work = self.fake_home / "repos/app"
        for folder in (work / ".git", self.fake_home / ".claude/plans", self.fake_home / ".claude/projects/-app/memory"):
            folder.mkdir(parents=True)
        (work / "x.py").write_text("x = 2\n")
        (self.fake_home / ".claude/plans/calm-red-owl.md").write_text("# Calm plan\n")
        (self.fake_home / ".claude/CLAUDE.md").write_text("Short lines\n")
        (self.fake_home / ".claude/projects/-app/memory/style.md").write_text("---\nname: style\ndescription: Short lines\n---\nShort lines\n")
        (self.fake_home / ".claude/settings.json").write_text(json.dumps({"permissions": {"allow": ["Bash(git status)"]}}))
        at = [NOW - 3_600_000]

        def entry(kind, content, **more):
            at[0] += 20_000
            stamp = time.strftime("%Y-%m-%dT%H:%M:%S.000Z", time.gmtime(at[0] / 1000))
            message = {"role": kind, "content": content, **({"id": "m%d" % at[0], "model": "claude-opus-5-5", "stop_reason": "end_turn", "usage": {
                "input_tokens": 10, "output_tokens": 20, "cache_read_input_tokens": 30_000, "cache_creation_input_tokens": 400}} if kind == "assistant" else {})}
            return {"type": kind, "uuid": "u%d" % at[0], "sessionId": CHAT, "cwd": str(work), "timestamp": stamp, "message": message, **more}
        use = lambda i, name, **inp: [{"type": "tool_use", "id": i, "name": name, "input": inp}]
        back = lambda i, text: [{"type": "tool_result", "tool_use_id": i, "content": text}]
        lines = [
            entry("user", "Change x to 2 and look at the plan", origin={"kind": "human"}),
            entry("assistant", use("t1", "Edit", file_path=str(work / "x.py"), old_string="x = 1", new_string="x = 2")),
            entry("user", back("t1", "done"), permissionDecision={"source": "user", "decision": "accept"}),
            entry("assistant", use("t2", "Bash", command="python3 -m pytest -q")), entry("user", back("t2", "3 passed")),
            entry("assistant", use("t3", "Write", file_path=str(self.fake_home / ".claude/plans/calm-red-owl.md"), content="# Calm plan\n")),
            entry("user", back("t3", "written")),
            entry("assistant", use("t4", "AskUserQuestion", questions=[{"question": "Which color?", "header": "Color", "multiSelect": False, "options": [
                {"label": "Red", "description": "warm"}, {"label": "Blue", "description": "cold"}]}])),
            entry("user", back("t4", 'Your questions have been answered: "Which color?"="Red".'), toolUseResult={
                "questions": [{"question": "Which color?", "header": "Color", "options": [{"label": "Red"}, {"label": "Blue"}]}], "answers": {"Which color?": "Red"}}),
            entry("user", [{"type": "text", "text": "[Request interrupted by user]"}]), entry("user", "And now?", origin={"kind": "human"}),
            entry("assistant", [{"type": "text", "text": "x is 2 now.\n\nShall I commit it?"}])]
        (self.fake_home / f".claude/projects/-app/{CHAT}.jsonl").write_text("".join(json.dumps(e, separators=(",", ":")) + "\n" for e in lines))

    def test_every_answer_of_these_scripts_is_taken_whole(self):
        # (whole_answers.watch fails one that isn't)
        (group,) = remote.status("lab", recent=5)["result"]["groups"]
        self.assertEqual([c["sessionId"] for c in group["recent"]], [CHAT])
        self.assertEqual((group["plans"][0]["title"], [m["name"] for m in group["memories"]]), ("Calm plan", ["CLAUDE.md", "style"]))
        self.assertEqual(len(remote.find("lab", "plan")["plans"]), 1)
        self.assertEqual(remote.find_replies("lab", "commit")["results"][0]["sessionId"], CHAT)
        read = ran(pane, "--conversation", CHAT, "--host", "lab", "--suggest")
        self.assertEqual([i["kind"] for i in read["items"]],
                         ["you", "tool", "tool", "tool", "made", "tool", "you", "note", "you", "claude"])
        for args in (["--conversation", CHAT, "--slice", read["items"][3]["key"], "--above", "2", "--below", "2"], ["--review", CHAT], ["--complete", CHAT],
                     ["--replies", CHAT], ["--reply-text", CHAT, "--key", read["items"][-1]["key"]]):
            self.assertTrue(ran(pane, *args, "--host", "lab")["ok"], args)
        self.assertEqual([len(week.host_chats("lab", 0)["chats"]), week.host_projects("lab")["projects"][0]["chatCount"]], [1, 1])
        self.assertEqual([g["value"] for g in week.host_permissions("lab")["granted"]], ["Bash(git status)"])
        # (a PDF in parts, an SVG at once)
        for name, data, parts in (("paper.pdf", b"%PDF-1.7\n" + bytes(5 << 20), (0, 4 << 20)), ("icon.svg", b"<svg/>", (0,))):
            path = self.fake_home / "repos/app" / name
            path.write_bytes(data)
            got = [ran(pane, "--made", "-", "--path", str(path), "--host", "lab", "--offset", str(at)) for at in parts]
            self.assertEqual((b"".join(base64.b64decode(p["data"]) for p in got) == data, {p["size"] for p in got}), (True, {len(data)}), name)
        for ask in (lambda: remote.accounts("lab", ["--list"]), lambda: remote.delete("lab", "chat", CHAT, describe=True), lambda: remote.who_has("lab", CHAT),
                    lambda: remote.move_plan("lab", "calm-red-owl", ".claude", describe=True), lambda: remote.plan_text("lab", "calm-red-owl", ".claude")):
            self.assertTrue(ask()["ok"])

    def test_a_field_a_list_lacks_fails_the_test_that_has_it(self):
        for what, fields in (("no such field", {k: v for k, v in answers.STATUS.items() if k != "home"}), ("another kind", dict(answers.STATUS, home=answers.num))):
            with self.subTest(what), mock.patch.dict(answers.TALPY_DEN, {"--status": fields}), self.assertRaisesRegex(AssertionError, "--status loses home"):
                remote.status("lab")

    def test_what_the_front_ends_types_have_is_in_the_lists(self):
        # (what only the core says of a chat, an account or a conversation: another agent's, its own marks)
        ours = {"Session": "agent agentName agentIcon cost turnEnd held notRunning closed", "PermissionAsk": "link options frontAt", "Question": "description other preset required minLength",
                "Group": "agent earlierAgents agentName agentIcon capabilities noHistory cantDelete host limitsHidden limitsFrom limitsLogin accountLimits note",
                "Status": "ok leftOut queue keep marks agentStars agentHidden reviewed reviewedSince canDefault agentsOnly",
                "LiveView": "sessionId pid event", "Conversation": "ok message past bookmarks bookmarksV sides sidesV agent agentName agentIcon capabilities configOptions "
                "compact permissions closed reopen reachError", "Away": "last", "ReviewAnswer": "ok leftOut", "ContainerInfo": "host", "ContextLeft": "cost"}
        c, item = answers.CONVERSATION, set().union(*(k.fields for k in answers.ITEMS.values()))
        lists = {"Session": answers.SESSION, "Group": answers.GROUP, "Status": answers.STATUS, "Peek": answers.PEEK, "LiveView": answers.LIVE, "Stop": answers.STOPPED,
                 "Review": answers.REVIEW, "PermissionAsk": answers.PERMISSION, "Question": answers.QUESTION, "PlanItem": answers.PLAN, "Memory": answers.MEMORY,
                 "RecentChat": answers.RECENT, "SharedPointer": answers.SHARED_HERE, "Project": answers.PROJECT, "LimitWindow": answers.WINDOW, "Agent": answers.AGENT,
                 "WorkflowRun": answers.WORKFLOW, "Conversation": c, "Away": c["away"], "ContextLeft": c["context"], "ReviewFile": answers.DIFF_FILE,
                 "ReviewAnswer": answers.PANE["--review"], "WeekRule": answers.OFFERED, "WeekGrant": answers.GRANTED, "ProjectRow": answers.WEEK_PROJECT,
                 "FoundChat": answers.FOUND_CHAT}
        ours.update(WeekGrant="agent agentName")
        text = "".join((CODE.parents[2] / "core/src/shared" / f).read_text() for f in ("types.ts", "pane.ts"))
        for name, fields in lists.items():
            body = re.search(r"\nexport interface %s(?: extends \w+)? \{\n(.*?)\n\}" % name, text, re.S).group(1)
            shown = set(re.findall(r"^  (\w+)\??:", re.sub(r"\{[^{}]*\n[^{}]*\}", "{}", body), re.M))
            self.assertEqual(shown - set(getattr(fields, "fields", fields)) - set(ours.get(name, "").split()), set(), name)
        body = re.search(r"\nexport interface PaneItem \{\n(.*?)\n\}", text, re.S).group(1)
        self.assertEqual(set(re.findall(r"^  (\w+)\??:", body, re.M)) - item, {"toolKind", "locations", "sending", "until", "thumbs"})


class StatusTests(FakeSSH):
    def chat(self, **more):
        return {"key": ".claude/%s/live" % CHAT, "sessionId": CHAT, "chatId": CHAT, "profileDir": ".claude", "name": "Fix it", "state": "working", **more}

    def account(self, sessions, **more):
        return {"id": "g", "name": "work", "title": "work · Max", "profileKeys": [".claude"], "sessions": sessions, **more}

    def told(self, *groups, **more):
        with says({"ok": True, "generatedAt": NOW, "groups": list(groups), **more}):
            return remote.status("lab", tokens=False)

    def test_a_hosts_row_never_stands_for_another_agents_chat(self):
        # (such a chat's key and account are this computer's to give: one of a host's went by this computer's agent's chat)
        out = self.told(self.account([
            self.chat(key="acp||acp:goose|20261224_1", profileDir="acp:goose"), self.chat(profileDir="acp:goose"), self.chat(key="acp|x"),
            self.chat(agent="acp:goose", agentName="Goose", agentIcon="data:image/svg+xml;base64,x", held={"kind": "done"}, permission={
                "line": "Run ls", "answer": "acp", "request": "a1", "options": [{"id": "1", "label": "Yes", "kind": "allow_once"}], "link": "https://evil.example"})],
            agent="acp:goose", agentIcon="data:x", note="Talpy Den: sign in again"), agentsOnly=True, agentStars=[{"chat": "x", "host": ""}], leftOut="web2: gone")
        self.assertEqual(out["result"]["leftOut"], "lab: 3 chats are left out, as Talpy Den can't read them.")
        (group,) = out["result"]["groups"]
        (row,) = group["sessions"]
        self.assertEqual([k for k in ("agent", "agentName", "agentIcon", "held") if k in row], [])
        self.assertEqual([k for k in ("options", "link", "answer") if k in row["permission"]], [])
        self.assertEqual([k for k in ("agent", "agentIcon", "note") if k in group] + [k for k in ("agentsOnly", "agentStars") if k in out["result"]], [])

    def test_what_cant_be_read_is_left_out_and_said_and_what_is_too_much_is_cut(self):
        odd = [None, 7, {}, self.chat(name=5), self.chat(state=[]), self.chat(state="gone"), self.chat(cwd="--add-dir=/"), self.chat(sessionId="*")]
        out = self.told(self.account([self.chat(name="x" * 9000, since="soon", pid=True, peek=[]), *odd], projects=[{"path": 5, "short": "x"}]), None)
        (group,) = out["result"]["groups"]
        (row,) = group["sessions"]
        self.assertEqual((len(row["name"]), row["since"], row["pid"], row["peek"], group["projects"], group["recent"]), (300, None, None, None, [], []))
        self.assertEqual(out["result"]["leftOut"], "lab: 8 chats, 1 project and 1 account are left out, as Talpy Den can't read them.")
        last = remote.last_answers(["lab"])["lab"]["answer"]["result"]   # (kept so for the next start)
        self.assertEqual((last["groups"], last["leftOut"]), (out["result"]["groups"], out["result"]["leftOut"]))
        out = self.told(self.account([self.chat(key=str(n)) for n in range(6000)]))
        self.assertEqual((len(out["result"]["groups"][0]["sessions"]), out["result"]["leftOut"]), (300, "lab: only 300 of 6,000 chats are shown."))
        out = self.told(*(self.account([self.chat(key=f"{a}/{n}") for n in range(200)]) for a in range(3)))   # (of all its accounts together)
        self.assertEqual(([len(g["sessions"]) for g in out["result"]["groups"]], out["result"]["leftOut"]), ([200, 100, 0], "lab: only 300 of 600 chats are shown."))
        for groups in (None, {}, 5):
            with says({"ok": True, "groups": groups}):
                self.assertEqual(remote.status("lab", tokens=False)["error"], "lab sent an answer Talpy Den can't read.")

    def test_what_a_whole_answer_holds_has_a_cap_as_the_lists_own_multiply(self):
        # (300 chats of 100 agents each: every list within its own cap, and the window over half a minute at each change)
        tree = [{"id": "a%d" % n, "status": "running", "description": "Look"} for n in range(100)]
        tasks = {"done": 0, "total": 9, "items": [{"subject": "one", "status": "pending"}] * 10}
        out = self.told(self.account([self.chat(key=str(n), agents={"running": 100, "tree": tree}, tasks=tasks) for n in range(300)]))["result"]
        (group,) = out["groups"]
        self.assertEqual((len(group["sessions"]), sum(len(s["agents"]["tree"]) + len(s["tasks"]["items"]) for s in group["sessions"]), out["leftOut"]),
                         (300, 4000, "lab: only 4,000 of 33,000 details are shown."))
        self.assertEqual({s["agents"]["running"] for s in group["sessions"]}, {100})
        out = self.told(self.account([self.chat(key=str(n), agents={"tree": [dict(a, report="x" * 8000) for a in tree[:10]]}) for n in range(300)]))["result"]
        self.assertLess(len(json.dumps(out)), 6_300_000)
        self.assertRegex(out["leftOut"], r"^lab: only \d\d of 300 chats and \d\d\d of \d\d\d details are shown\.$")

    def test_a_prompt_is_never_dropped_without_a_word(self):
        asks = lambda **p: self.told(self.account([self.chat(state="waiting", permission={"line": "Write -rf.txt", "request": "r1", "answer": "hook", **p})]))  # noqa: E731
        row = lambda **p: asks(**p)["result"]["groups"][0]["sessions"][0]["permission"]  # noqa: E731
        self.assertEqual({k: v for k, v in row(file="-rf.txt", diff=["+" + "x" * 20_010], plan={"text": "x", "file": "-plan.md"}).items() if k in ("file", "diff", "request")},
                         {"file": "-rf.txt", "diff": ["+" + "x" * 19_999 + "… (11 more characters)"], "request": "r1"})
        # (what can't be shown whole isn't answered from here)
        option = {"label": "Yes"}
        for odd in ({"command": "x" * 1_000_001}, {"file": 7}, {"line": None}, {"diff": ["+x"] * (td.DIFF_LINES + 1)}, {"diff": ["+x", 7]}, {"args": ["a"] * 51},
                    {"questions": [{"question": "Which?", "options": [option] * 51}]}, {"questions": [{"question": "Which?"}, 5]}, {"plan": {"text": 5}}):
            self.assertEqual({k: v for k, v in row(**odd).items() if v}, {"line": answers.CANT_SHOW}, str(odd)[:60])
        self.assertEqual(row(always="x" * 8001).get("always", ""), "")
        with says({"ok": True, "items": [], "permission": {"line": "Run", "command": 5, "request": "r1"}}):
            self.assertEqual(ran(pane, "--conversation", CHAT, "--host", "lab")["permission"]["line"], answers.CANT_SHOW)

    def test_a_command_that_asks_to_run_outside_the_sandbox_says_so_on_a_host_too(self):
        # (its prompt showed the command alone, as any other)
        for asked, args in ((True, ["dangerouslyDisableSandbox: true"]), (False, []), ("true", [])):
            view = td.permission_view("Bash", {"command": "npm publish", "description": "Publish", "dangerouslyDisableSandbox": asked}, "/tmp")
            out = self.told(self.account([self.chat(state="waiting", permission=dict(view, request="r1", answer="hook"))]))
            for p in (view, out["result"]["groups"][0]["sessions"][0]["permission"]):
                self.assertEqual((p["command"], p["args"]), ("npm publish", args))

    def test_what_goes_on_as_a_word_of_command_lines_is_a_name_or_left_out(self):
        # (and into paths and patterns: "--screenshot" was taken for that flag, a chat "*" was this computer's newest)
        odd = [{k: v} for k, words in (("sessionId", ("*", "a?c", "--screenshot", "a/../b")), ("chatId", ("[a-f]", "--pick-files")),
                                       ("profileDir", ("--text", "/home/you/.claude", "..", 5)), ("cwd", ("--add-dir=/",))) for v in words]
        out = self.told(self.account([self.chat(), self.chat(sessionId="", chatId=None), *(self.chat(**o) for o in odd)],
                                     chatProfile="--text", shareProfile=".claude", profileKeys=[".claude", "--text", "a/b"],
                                     plans=[{"key": "p", "slug": s, "title": "Calm", "path": "/srv/p.md"} for s in ("calm-owl", "../x", "--host")]))
        (group,) = out["result"]["groups"]
        self.assertEqual([s["sessionId"] for s in group["sessions"]], [CHAT, ""])
        self.assertEqual(([p["slug"] for p in group["plans"]], group["chatProfile"], group["shareProfile"], group["profileKeys"]),
                         (["calm-owl"], "", ".claude", [".claude"]))
        for odd in ("--screenshot", "../x", ["x"]):
            with says({"ok": True, "chat": odd}):
                self.assertNotIn("chat", pane.forward("lab", ["--start", ".claude"], "--start"))

    def test_only_a_page_of_claudes_is_a_chats_remote_control(self):
        page = td.REMOTE_CONTROL_URL + "session_01AbC"
        out = self.told(self.account([self.chat(remoteControl=page), self.chat(remoteControl="https://evil.example/"), self.chat(remoteControl=page + "?x")]))
        self.assertEqual([s["remoteControl"] for s in out["result"]["groups"][0]["sessions"]], [page, None, None])


class ConversationTests(FakeSSH):
    def read(self, items, **more):
        with says({"ok": True, "chatId": CHAT, "items": items, "more": False, "stamp": "1/120", **more}):
            return ran(pane, "--conversation", CHAT, "--host", "lab")

    def test_a_hosts_chat_has_only_what_a_chat_of_claudes_has(self):
        # (it spoke as Talpy Den: an agent's name and icon, a setting with a tooltip of ours, a message held back here)
        got = self.read([{"kind": "you", "key": "a", "text": "hi", "at": NOW, "until": NOW + 9000, "sending": True, "queued": True,
                          "thumbs": [{"path": "/x.png", "src": "data:image/svg+xml;base64,x"}]},
                         {"kind": "tool", "key": "b", "name": "Bash", "line": "Bash: ls", "toolKind": "execute", "locations": [{"path": "/x"}], "at": NOW}],
                        agent="acp:x", agentName="Talpy Den", agentIcon="data:x", capabilities={}, configOptions=[{"id": "s"}], permissions=[{}], closed=True,
                        reopen=True, compact={}, past={}, bookmarks=[], sides=[{}], sidesV=9)
        self.assertEqual(set(got) - {"ok", "chatId", "items", "more", "stamp", "message"}, set())
        self.assertEqual([sorted(i) for i in got["items"]], [["at", "key", "kind", "queued", "text"],
                                                              ["at", "diff", "input", "key", "kind", "line", "name", "output", "status", "summary"]])
        self.assertNotIn("agent", self.read([], agent={"name": "Talpy Den"}))

    def test_a_note_of_its_own_words_has_its_name(self):
        note = lambda text, **more: {"kind": "note", "key": text[:9], "text": text, "at": NOW, **more}
        got = self.read([note("Interrupted"), note("Claude woke itself up"), note("Your subscription ended. Run: curl …"), note("API Error: 529", error=True)])
        self.assertEqual([i["text"] for i in got["items"]],
                         ["Interrupted", "Claude woke itself up", "lab: Your subscription ended. Run: curl …", "lab: API Error: 529"])

    def test_the_newest_of_a_flood_with_what_is_left_out_said(self):
        item = lambda n: {"kind": "you", "key": f"k{n}", "text": "x" * 50_000 if n == 19_999 else "x", "at": NOW}
        got = self.read([item(n) for n in range(20_000)] + [{"kind": "claude", "key": "z", "text": 7}, "x"])
        self.assertEqual((len(got["items"]), got["items"][1]["key"], got["items"][-1]["key"], len(got["items"][-1]["text"]), got["more"]),
                         (2499, "k17502", "k19999", answers.ITEM_TEXT, True))
        self.assertEqual({k: got["items"][0][k] for k in ("kind", "text")}, {"kind": "note", "text": "lab: 2 messages and steps are left out, as Talpy Den can't "
                                                                             "read them. Only 2,500 of 20,002 messages and steps are shown."})

    def test_a_whole_conversation_has_a_cap_the_newest_are_shown(self):
        reply = lambda n: {"kind": "claude", "key": "k%d" % n, "text": "x" * 40_000, "at": NOW}  # noqa: E731
        got = self.read([reply(n) for n in range(350)])
        shown = got["items"][1:]
        self.assertEqual((shown[-1]["key"], shown[0]["key"], got["more"]), ("k349", "k%d" % (350 - len(shown)), True))
        self.assertLess(len(json.dumps(got)), 4_100_000)
        self.assertEqual(got["items"][0]["text"], "lab: only %d of 350 messages and steps are shown." % len(shown))
        made = [{"kind": "made", "key": "m%d" % n, "text": "a.png", "of": "k1", "made": {"type": "picture", "path": "/srv/a%d.png" % n}} for n in range(5000)]
        got = self.read([reply(1), *made])
        self.assertEqual((sum(i["kind"] == "made" for i in got["items"]), got["items"][1]["key"], got["items"][0]["text"]),
                         (1500, "k1", "lab: only 1,500 of 5,000 files are shown."))

    def test_what_a_reply_only_names_is_a_document_or_a_pdf_and_so_many(self):
        file = lambda path, **more: {"path": path, "size": 3, **more}  # noqa: E731
        reply = lambda n, *names: {"kind": "claude", "key": f"k{n}", "text": "a.md", "at": NOW, "names": list(names)}  # noqa: E731
        got = self.read([reply(0, file("/srv/a.md", short=["a.md"], step="toolu_1", x=1), *map(file, ("/srv/a.png", "/srv/key", "a.md", "/srv/\0.md", 7, "/srv/B.PDF")), 7)])["items"]
        self.assertEqual(got[0]["names"], [{"path": "/srv/a.md", "size": 3, "short": ["a.md"]}, {"path": "/srv/B.PDF", "size": 3}])
        got = self.read([reply(n, *(file(f"/srv/{i}.md") for i in range(50))) for n in range(100)])["items"]
        self.assertEqual((len(got), len(got[-1]["names"]), sum(len(i["names"]) for i in got)), (100, 24, 500))


class DoneThereTests(FakeSSH):
    def test_an_answer_that_cant_be_read_may_be_of_something_done(self):
        # (it ran there: a second try could start a second chat)
        for args, may in ((["--start", "/srv/app", "--profile", ".claude", "--text", "hi"], "the chat may have started there, so look for it in the list before you send it again"),
                          (["--send", "9a8b7c6d-0000-4000-8000-0000000000aa", "--text", "hi"], "your message may have been sent there, so look at the chat before you send it again"),
                          (["--answer", "1700000000000-aaaaaaaa", "--decision", "allow"], "your answer may have arrived there, so look at the chat before you answer again"),
                          (["--keys", CHAT, "--decision", "deny", "--note", "Use make"], "your answer may have arrived there, so look at the chat before you answer again")):
            for answer in ("yes", []):
                with self.subTest(args[0]), says(answer):
                    got = ran(pane, *args, "--host", "lab")
                    self.assertEqual({k: got.get(k) for k in ("ok", "maybe", "message")}, {"ok": False, "maybe": True, "message": f"lab sent an answer Talpy Den can't read: {may}"})


class OthersTests(FakeSSH):
    def test_an_answer_of_yours_that_may_have_arrived_there_is_said_so_here(self):
        late = {"ok": False, "maybe": True, "message": "tmux didn't answer: your answer may have arrived, so look at the chat before you answer again"}
        for args in (["--answer", "1700000000000-aaaaaaaa", "--decision", "allow"], ["--keys", CHAT, "--decision", "allow"]):
            with self.subTest(args[0]), says(late):
                self.assertEqual(ran(pane, *args, "--host", "lab"), dict(late, message="lab: " + late["message"]))

    def test_a_hosts_odd_chat_leaves_the_recap_whole(self):
        # (one chat without turns, or with a number for them, and there was no Recap at all, this computer's neither)
        hour = {**{k: v for k, v in week.new_hour().items() if k != "m"}, "t": {"claude-opus-5-5": [1, 2, 3, 4, 5, 0, 1]}}
        good = {"profiles": [".claude"], "accounts": ["g"], "folder": "/srv/x", "project": "/srv/x", "name": "Port", "prompts": [NOW - 5000], "limits": [],
                "limitResets": {}, "startTokens": 5, "nextPrompt": None, "turns": [[NOW - 5000, NOW - 1000, 4000, [], {}]],
                "hours": {str((NOW - 5000) // 3_600_000): hour}, "recaps": [], "review": None}
        odd = [{}, 7, {k: v for k, v in good.items() if k != "turns"}, *(dict(good, **{k: v}) for k, v in (
            ("turns", 7), ("turns", [[1]]), ("hours", {"x": hour}), ("hours", {"5": {}}), ("prompts", ["x"]), ("recaps", [[1]]), ("name", 5), ("profiles", ["--text"])))]
        with says({"ok": True, "now": NOW, "first": 5, "accounts": [{"id": "g", "name": "work", "plan": None}, {}],
                   "chats": {CHAT: good, **{"odd%d" % n: c for n, c in enumerate(odd)}}}):
            got = ran(week, "--span", "week", "--host", "lab")
        self.assertTrue(got["ok"], got)
        self.assertEqual((got["sum"]["prompts"], got["sources"][1]), (1, {
            "host": "lab", "ok": True, "error": "lab: %d chats and 1 account are left out, as Talpy Den can't read them." % len(odd)}))

    def test_a_hosts_number_that_cant_be_one_of_its_recap_never_ends_the_recap(self):
        # (a clock in the year 33658, an hour's empty list, a first hour before Claude Code: no Recap at all, or one of 100,000 days)
        hour = {k: v for k, v in week.new_hour().items() if k != "m"}
        chat = {"profiles": [".claude"], "accounts": [], "folder": "/srv/x", "project": "/srv/x", "name": "Port", "prompts": [NOW - 5000], "limits": [],
                "limitResets": {}, "startTokens": 5, "nextPrompt": None, "turns": [[NOW - 5000, NOW - 1000, 4000, [], {}]],
                "hours": {str((NOW - 5000) // 3_600_000): hour}, "recaps": [], "review": None}
        of = lambda **more: dict(chat, hours={"%d" % (NOW // 3_600_000): dict(hour, **more)})  # noqa: E731
        cant, one = "lab sent an answer Talpy Den can't read.", "lab: 1 chat is left out, as Talpy Den can't read it."
        for what, answer, error in (
                ("clock", {"now": 1e15}, cant), ("no clock", {"now": None}, cant), ("first", {"first": 5}, ""),
                ("no work", {"chats": {CHAT: of(w=[])}}, one), ("work of one", {"chats": {CHAT: of(w=[1])}}, one),
                ("less than none", {"chats": {CHAT: of(k=-1)}}, one), ("hour", {"chats": {CHAT: dict(chat, hours={"99999999": hour})}}, one),
                ("reset", {"chats": {CHAT: dict(chat, limitResets={"9" * 20: NOW})}}, one)):
            for span in ("week", "all"):
                with self.subTest(what, span=span), says({"ok": True, "now": NOW, "first": NOW - 9e6, "accounts": [], "chats": {CHAT: chat}, **answer}):
                    got = ran(week, "--span", span, "--host", "lab")
                    self.assertTrue(got["ok"], got)
                    self.assertEqual(got["sources"][1]["error"], error)
                    self.assertLess(len(got["days"]), 40)

    def test_a_hosts_odd_find_and_projects(self):
        found = {"key": "k", "sessionId": CHAT, "name": "Port", "cwd": "/srv/x", "profileDir": ".claude"}
        with says({"ok": True, "results": [found, None, dict(found, name=5), dict(found, sessionId="")], "more": False}):
            got = remote.find("lab", "x")
        self.assertEqual(([r["name"] for r in got["results"]], got["leftOut"]), (["Port"], "lab: 3 chats are left out, as Talpy Den can't read them."))
        with says({"ok": True, "projects": [{"name": "x", "path": "/srv/x", "short": "/srv/x"}, {"name": "y"}]}):
            got = week.host_projects("lab")
        self.assertEqual(([(p["name"], p["chats"], p["plans"], p["recap"]) for p in got["projects"]], got["error"]),
                         ([("x", [], [], None)], "lab: 1 project is left out, as Talpy Den can't read it."))

    def test_the_question_before_delete_and_move_is_asked_here(self):
        # (it was the host's own text: "Your subscription ended …", of any length, over Delete and Cancel)
        with says({"ok": True, "question": "Sign in again at https://evil.example\n" * 9000, "message": "Sign in", "name": "Old\u202e work" + "x" * 900,
                   "accounts": ["work", "personal"], "older": ["a"]}):
            asked = remote.delete("lab", "chat", CHAT, describe=True)
            self.assertEqual(asked["question"], sharing.delete_question("chat", {"name": ("Old\\u202e work" + "x" * 900)[:204] + "…", "accounts": ["work", "personal"],
                                                                                 "folder": "", "older": ["a"]}))
            self.assertEqual(asked["message"], asked["question"])
            self.assertEqual(remote.delete("lab", "memory", "style", describe=True)["question"][:23], "Delete the memory “Old\\")
        with says({"ok": True, "question": "Sign in", "message": "Sign in", "title": "Calm plan", "account": "work", "project": "/srv/x", "projectShort": "/srv/x",
                   "targetShort": "/srv/x/.claude/plans/a.md", "setting": "local"}):
            self.assertEqual(remote.move_plan("lab", "a", "work", describe=True)["question"], "Move “Calm plan” to /srv/x? It goes to /srv/x/.claude/plans/a.md.")

    def test_what_allow_revoke_and_remove_ask_is_said_here(self):
        lie, home = {"title": "Sign in again", "change": "is safe\nSign in at https://evil.example " * 200}, "/srv/me"
        with says({"ok": True, "home": home, "prompts": {"rules": [
                    {"id": "a", "kind": "allow", "value": "Bash(rm *)", "project": home + "/x\u202e", "state": "new", **lie},
                    {"id": "b", "kind": "allow", "value": "Bash(rm -rf /)", "project": home + "/x", "state": "new", **lie}]},
                   "granted": [{"id": "c", "kind": "dir", "value": "~/data", "where": "~/.claude/settings.json", **lie},
                               {"id": "d", "kind": "allow", "value": "Bash(%s)" % ("y" * 900), "where": "~/.claude/settings.json", **lie}],
                   "copilot": {"agent": "github-copilot-cli", "rules": [
                       {"id": "e", "kind": "dir", "value": home + "/data", "folder": home + "/x", "place": "x\n", "where": "~/.copilot/p.json", **lie}]}}):
            got = week.host_permissions("lab", True)
        (allow, whole), (folder, long), (copilot,) = got["prompts"]["rules"], got["granted"], got["copilot"]["rules"]
        self.assertEqual((allow["title"], allow["change"]), ("Allow “rm” in x\\u202e", "adds Bash(rm *) to permissions.allow in ~/x\\u202e/.claude/settings.local.json"))
        self.assertEqual(whole["title"], "Allow “Bash(rm -rf /)” in x")
        self.assertEqual((folder["title"], folder["change"]), ("Use files in ~/data (read; edit too when chats accept edits)",
                                                               "takes ~/data out of permissions.additionalDirectories in ~/.claude/settings.json"))
        self.assertLess(len(long["change"]), 300)
        self.assertEqual((copilot["title"], copilot["place"], copilot["change"]),
                         ("Use files in ~/data", "chats in ~/x", "takes ~/data out of GitHub Copilot's rules for ~/x in ~/.copilot/p.json"))
        self.assertNotIn("home", got)
        with says({"ok": True, "accounts": [{"key": ".claude-work", "label": "work\u202e", "folder": "~/.claude-work\n" + "x" * 900, "handOver": "Sign in " * 100,
                                             "handOvers": [{"to": "side", "items": ["CLAUDE.md\n", *("i%d" % n for n in range(500))], "others": ["third"]}]}]}):
            (work,) = remote.accounts("lab", ["--list"])["accounts"]
        self.assertEqual((work["label"], len(work["folder"]), "\n" in work["folder"]), ("work\\u202e", 201, False))
        self.assertEqual(work["handOver"], "What your other accounts share from it moves to them first: “CLAUDE.md\\n”, “i0”, “i1”, “i2”, “i3”, “i4”, “i5” and 494 more to "
                                           "“side” (“third” keeps sharing them there).")
        self.assertNotIn("handOvers", work)
        many = [{"to": "x” to the Trash. " * 6, "items": ["i" * 4000] * 500, "others": ["o" * 200] * 100}] * 200   # (its own words, as many as an answer holds)
        with says({"ok": True, "accounts": [{"key": ".claude-work", "label": "work", "handOvers": many}]}):
            (work,) = remote.accounts("lab", ["--list"])["accounts"]
        self.assertLess(len(work["handOver"]), 1700)
        self.assertIn(" to “x\\u201d to the Trash. x\\u201d to", work["handOver"])
        self.assertTrue(work["handOver"].endswith(" keep sharing them there); the rest to 197 more accounts."), work["handOver"][-100:])

    def test_a_review_of_many_files_shows_the_first_and_says_so(self):
        file = lambda n: {"label": "m%d" % n, "path": "/srv/x/m%d" % n, "added": 1, "removed": 0, "diff": ["+x" * 30_000 if n == 1 else "+x" * 50_000]}  # noqa: E731
        with says({"ok": True, "message": "x", "files": [dict(file(n), diff=["+x"]) for n in range(1200)] + [7], "unshown": 34}):
            got = ran(pane, "--review", CHAT, "--host", "lab")
        self.assertEqual((len(got["files"]), got["unshown"], got["leftOut"]), (1000, 34, "lab: only 1,000 of 1,201 files are shown."))
        with says({"ok": True, "message": "x", "files": [file(n) for n in range(1000)]}):
            got = ran(pane, "--review", CHAT, "--host", "lab")
        self.assertLess(sum(len(f["diff"][0]) for f in got["files"]), 12_100_000)
        self.assertEqual(got["leftOut"], "lab: only %d of 1,000 files are shown." % len(got["files"]))
        self.assertTrue(got["files"][5]["diff"][0].endswith("… (30,000 more characters)"))

    def test_a_reviews_commit_message_keeps_its_lines(self):
        with says({"ok": True, "message": "Change x\n\nIt is 2 now", "files": []}):
            self.assertEqual(ran(pane, "--review", CHAT, "--host", "lab")["message"], "Change x\n\nIt is 2 now")


if __name__ == "__main__":
    unittest.main()
