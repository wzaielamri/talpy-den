"""Nothing of another machine's answer gets lost: what answers.py's lists don't have, or have as another kind of value,
never arrives, and only a host's chats would miss it. So the fixtures watch every answer a test gets (watch): a host's as
it's taken (test_remote.FakeSSH), and this computer's own of the same functions, put through the same lists. A field that's
lost fails the test that has it: it goes in answers.py, or in HERE when only the computer it's about says it."""
import contextlib
import functools
import json
import sys
from pathlib import Path
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "package/contents/code"))
import answers  # noqa: E402

# (what only the computer an answer is about shows, or says itself of a host: its queue and stars, a picture's own file, its
# questions before Delete, Move and Trust, the live lines, when it listed its containers; and what a moved plan's answer says
# again)
HERE = {"--status": {"queue", "keep", "marks", "reviewed", "reviewedSince", "agentStars", "agentHidden", "canDefault", "leftOut"}, "--made": {"file"},
        "--describe-delete": {"question"}, "--describe-move": {"question"}, "--send": {"trustAsk.question"}, "--start": {"trustAsk.question"},
        "--wait": {"live"}, "--list-containers": {"at", "containers[].host"},
        "--move-plan": {"back", "choices", "default", "exists", "free", "git", "lost", "project", "projectShort", "question", "setting", "settingsFile",
                        "target", "targetShort", "title"}}
same = lambda answer: answer  # noqa: E731
FUNCTIONS = {
    "talpy_den": ("talpy_den.py", {
        "collect": ("--status", same), "find_chats": ("--find", same), "find_replies": ("--find-replies", same),
        "list_containers": ("--list-containers", same), "kept_turns": ("--status", lambda turns: {"groups": [], "keptTurns": turns})}),
    "pane": ("pane.py", {
        "chat_conversation": ("--conversation", same), "agent_conversation": ("--conversation --agent", same), "chat_slice": ("--conversation --slice", same),
        "chat_review": ("--review", same), "completions": ("--complete", same), "chat_replies": ("--replies", same), "reply_text": ("--reply-text", same),
        "side_part": ("--side-question --part", same), "send": ("--send", same), "start_chat": ("--start", same), "type_in": ("--type-in", same),
        "remote_control": ("--remote-control", same), "relay": ("--relay", same), "relay_status": ("--relay", same)}),
    "side": ("pane.py", {"ask": ("--side-question", same)}),
    "chatpick": ("pane.py", {"set_mode": ("--set-options", same), "set_options": ("--set-options", same)}),
    "made": ("pane.py", {"lines_of": ("--named", same), "show": ("--made", same)}),
    "week": ("week.py", {
        "chats_between": ("--data", lambda chats: {"chats": chats}), "projects": ("--projects", lambda rows: {"projects": rows}),
        "permissions": ("--permissions", same), "copilot_action": ("--agent", same)})}
odd = []   # (while a test sends what no script of ours says: made_up)


def lost(given, taken, at=""):
    """Where a value that was given isn't in what was taken as it was (None: there's nothing to lose)."""
    if isinstance(given, dict) and isinstance(taken, dict):
        at = at and at + "."
        return [p for k, v in given.items() if v is not None or k in taken for p in (lost(v, taken[k], at + k) if k in taken else [at + k])]
    if isinstance(given, list) and isinstance(taken, list) and len(given) == len(taken):
        return [p for v, w in zip(given, taken) for p in lost(v, w, at + "[]")]
    return [] if given == taken else [at]


def check(script, action, answer, out, left):
    """That out is all of answer."""
    if odd:
        return
    given = {k: v for k, v in answer.items() if k not in ("ok", "message", "error")}
    gone = ["everything"] if out is None else sorted(set(lost(given, out)) - HERE.get(action, set()))
    if gone or left:
        raise AssertionError(f"answers.py's list of {script} {action} loses {', '.join(gone)} {' '.join(left)}")


def watch(test, *modules):
    """Check every answer from here to test's end (modules: those the test loaded by themselves, beside the imported)."""
    taken = answers.taken

    def looked(script, action, answer, name):
        out, left = taken(script, action, answer, name)
        check(script, action, answer, out, left)
        return out, left

    def own(function, script, action, shape):
        @functools.wraps(function)
        def answered(*args, **more):
            answer = function(*args, **more)
            if isinstance(answer, (dict, list)) and not odd:
                said = json.loads(json.dumps(shape(answer)))
                check(script, action, said, *taken(script, action, said, "lab"))
            return answer
        return answered
    patches = [mock.patch.object(answers, "taken", looked)]
    for module in {id(m): m for m in [*modules, *map(sys.modules.get, FUNCTIONS)] if m}.values():
        script, functions = FUNCTIONS[module.__name__]
        patches += [mock.patch.object(module, function, own(getattr(module, function), script, action, shape))
                    for function, (action, shape) in functions.items()]
    for patch in patches:
        patch.start()
        test.addCleanup(patch.stop)


class made_up(contextlib.ContextDecorator):
    """What a machine says while this holds (with, or @ on a test) is none of our scripts'."""

    def __enter__(self):
        odd.append(True)

    def __exit__(self, *_):
        odd.pop()
