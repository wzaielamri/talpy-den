"""What a chat made, in Talpy Chat (pane.py): the pictures, plans and pages its
steps wrote, edited or read, the files it sent you, and the pictures, videos
and documents its replies and its commands name, each a line of its own under
the step or the reply, folded:
"icon.svg · 2 KB", "Plan: …", "page.html". Claude's come from the
transcript, so nothing is added to what Claude reads, and they're there for
chats started anywhere; another coding agent's from what Talpy Chat has of its
chat in memory (lines_of: pane.py --named), by the same rules:

- Write, Edit, MultiEdit and NotebookEdit of a picture (png, jpg, gif, webp,
  svg), a page (html) or a plan (Markdown in a plans folder: Claude's own
  <config>/plans, a project's .claude/plans);
- Read results that carry an image: the picture Claude saw, which the
  transcript keeps (a screenshot in a folder long emptied, a file written
  again since); a PDF's: a file, opened only;
- the files a SendUserFile step sent you, of those kinds, any Markdown, a video or a PDF;
- a Bash step whose output names a picture or a video that's there and newer
  than the turn;
- pictures and videos a reply names that are there, documents (Markdown, a page) it
  names by their full path (/… or ~/…: one to read, not the README.md it speaks of),
  or by any path when the turn wrote or changed them (`test.md`, just made), and PDFs
  it names by any path that were made or changed since the chat began. Any other
  document or PDF it names that's there opens too, but only from its name: it has no
  line, the reply's "names" have it, for a front end that asks (--by-name).

(ExitPlanMode's plan is AskedCard's card, already shown in the Chat tab.)

Folded, only a name and a size are known: from the transcript, else one stat
per file at each read (Collector.place; the same file once). Unfolded, the
front end shows a picture of this computer from its file itself (loaded
asynchronously, scaled down), and asks show() (pane.py --made) for what Claude
saw, a page's or a plan's first lines and an SSH host's picture: one file the
chat's transcript names, of those types, a plain file, capped in size. A video
plays from a file: a name of its own for it in Talpy Den's folder (to_play), the
only one a chat's page may load from, or a host's copied there (bring); to a
front end that doesn't play them it's another file, opened in your video player.

A module of its own, as replies.py: compiled once and kept, where pane.py, run
as a script, is compiled at every call. Python 3.7+ and the standard library
only (the SSH host backend too).
"""
import base64
import itertools
import json
import os
import re
import stat
import threading
import time

import talpy_den as td

PICTURES = {".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".gif": "image/gif",
            ".webp": "image/webp", ".svg": "image/svg+xml"}
PICTURE_MIMES = {"image/png": ".png", "image/jpeg": ".jpg", "image/gif": ".gif", "image/webp": ".webp"}   # (as Claude sees them)
VIDEOS = {".mp4": "video/mp4", ".m4v": "video/mp4", ".webm": "video/webm", ".mov": "video/quicktime", ".mkv": "video/x-matroska"}
STEP_ID = re.compile(r"^[A-Za-z0-9_-]{1,100}$")
PAGES = (".html", ".htm")
PLANS = (".md", ".markdown")
FILES = {".pdf": "application/pdf"}   # (a Read result's document: in parts, for the frame that draws it)
KINDS = {"picture": (PICTURES, "a picture"), "video": (VIDEOS, "a video"), "page": (PAGES, "a document"),
         "plan": (PLANS, "a document"), "file": (FILES, "a PDF")}   # (kind_of's, for opened_as)
STEP_TOOLS = ("Write", "Edit", "MultiEdit", "NotebookEdit")
TOOLS = frozenset(STEP_TOOLS + ("Read", "Bash", "SendUserFile"))   # (the steps that can make or show one: Collector.step)
KNOWN = frozenset(tuple(PICTURES) + PAGES + PLANS)   # (the extensions of what a step can make)

# A picture's or a video's name in a text: a quick look first (most texts have none), then each
# path, up to NAMED_MAX of them (a word of the text that ends with one's extension: absolute,
# ~/…, or relative to the chat's folder; "https://…" and globs left out). Only from a word's
# start (the lookbehind): a long unbroken one, base64 say, is gone through once, not from each
# of its characters
SHOWN_IN = re.compile(r"\.(?:png|jpe?g|gif|webp|svg|mp4|m4v|webm|mov|mkv)(?![\w-])", re.I)
SHOWN_PATH = re.compile(r"(?<![^\s`'\"()\[\]<>{}|,;:=*?])[^\s`'\"()\[\]<>{}|,;:=*?]+\.(?:png|jpe?g|gif|webp|svg|mp4|m4v|webm|mov|mkv)(?![\w-])", re.I)
# (a reply's: PDFs too. A command's output names each one it writes at every run)
REPLY_IN = re.compile(r"\.(?:png|jpe?g|gif|webp|svg|mp4|m4v|webm|mov|mkv|pdf)(?![\w-])", re.I)
REPLY_PATH = re.compile(r"(?<![^\s`'\"()\[\]<>{}|,;:=*?])[^\s`'\"()\[\]<>{}|,;:=*?]+\.(?:png|jpe?g|gif|webp|svg|mp4|m4v|webm|mov|mkv|pdf)(?![\w-])", re.I)
# (a document a reply names by its full path)
DOC_IN = re.compile(r"\.(?:md|markdown|html?)(?![\w-])", re.I)
DOC_PATH = re.compile(r"(?<![^\s`'\"()\[\]<>{}|,;:=*?])~?/[^\s`'\"()\[\]<>{}|,;:=*?]+\.(?:md|markdown|html?)(?![\w-])", re.I)
# (a path with spaces in it, which only a code span tells from the words around it: `~/My Notes/plan.md`, a line's
# number after it or not)
REPLY_SPAN = re.compile(r"`([^`\n]+\.(?:png|jpe?g|gif|webp|svg|mp4|m4v|webm|mov|mkv|pdf))(?::\d+(?:[:-]\d+)*)?`", re.I)
DOC_SPAN = re.compile(r"`(~?/[^`\n]+\.(?:md|markdown|html?))(?::\d+(?:[:-]\d+)*)?`", re.I)
# (a document by any path: one the turn wrote)
WROTE_PATH = re.compile(r"(?<![^\s`'\"()\[\]<>{}|,;:=*?])[^\s`'\"()\[\]<>{}|,;:=*?]+\.(?:md|markdown|html?)(?![\w-])", re.I)
WROTE_SPAN = re.compile(r"`([^`\n]+\.(?:md|markdown|html?))(?::\d+(?:[:-]\d+)*)?`", re.I)
NAMED_MAX = 12
NAMES_MAX = 500   # of one answer: the files only a name opens ("names"), the newest
APART = 120   # items: a line that far up is off the page, the newest ones (pane.py PANE_ITEMS)
LINES_MAX = 200   # of one answer about another agent's chat (lines_of), the newest: an agent can name any number
LOOK_S = 1.0   # how long a file a chat names is waited for (Looks)
LOOKS_LOST = 3
NEW_SLACK_MS = 2000   # (a file a little older than the turn's start: the clocks of the write and the transcript)

PICTURE_SHOW_MAX = 8 << 20   # bytes of a picture shown unfolded (an SVG: SVG_SHOW_MAX; base64, an SSH host's answer stays under remote.ANSWER_MAX)
SVG_SHOW_MAX = 2 << 20
PDF_SHOW_MAX = 50 << 20   # of a PDF drawn in a chat (its page has as much: PdfPages.tsx)
PDF_BRING_MAX = 20 << 20   # of an SSH host's or a container's, brought here for it
PDF_PART = 4 << 20   # of it in one answer
VIDEO_COPY_MAX = 1 << 30   # bytes of a video copied to play it, when it can't have a second name (it's on another disk)
VIDEO_BRING_MAX = 100 << 20   # of an SSH host's or a container's, brought here
VIDEO_PART = 8 << 20   # of it in one answer (base64, it stays under remote.ANSWER_MAX, as PDF_PART)
TEXT_SHOW_BYTES = 256 << 10   # of a page's or a plan's text
PLAN_LINES = 3000
SOURCE_LINES = 400
TRANSCRIPT_LOOK_MAX = 512 << 20   # (a transcript bigger than this isn't searched for the name: refused)


def in_plans(path):
    """Is it in a plans folder (Claude's <config>/plans, a project's .claude/plans, or below one)?"""
    return "plans" in path.split("/")[:-1]


def type_of(path, plans=True):
    """What a file is to Talpy Chat: "picture", "video", "page", "plan" (plans: Markdown in a plans
    folder) or None."""
    ext = os.path.splitext(path)[1].lower()
    if ext in PICTURES:
        return "picture"
    if ext in VIDEOS:
        return "video"
    if ext in PAGES:
        return "page"
    if plans and ext in PLANS and in_plans(path):
        return "plan"
    return None


def document_of(path):
    """type_of(), any Markdown a "plan" (drawn as one): what a reply names, or a step sent you."""
    return "plan" if os.path.splitext(path)[1].lower() in PLANS else type_of(path)


def kind_of(path):
    """document_of(), a PDF a "file" (opened in its viewer): what a reply names, or a step sent you."""
    return document_of(path) or ("file" if os.path.splitext(path)[1].lower() in FILES else None)


def heading(text):
    """A Markdown text's title: its first heading's words, else None."""
    for line in (text or "").split("\n", 200)[:200]:
        s = line.strip()
        if s.startswith("#"):
            title = s.lstrip("#").strip()
            if title:
                return td.short_text(title, 80)
    return None


def named_docs(text):
    """The documents a text names by their full path (absolute, normalized), each once, at most NAMED_MAX."""
    return named_paths(text, None, DOC_IN, DOC_PATH, DOC_SPAN)


def named_paths(text, cwd, quick=SHOWN_IN, each=SHOWN_PATH, spans=None):
    """The pictures and videos (REPLY_IN and REPLY_PATH: PDFs too) a text names (absolute, normalized), each once, at most
    NAMED_MAX; relative ones from cwd (none without it); then, with spans, those with spaces in a code span."""
    out = []
    if not text or not quick.search(text):
        return out
    home = os.path.expanduser("~")
    words = (m.group(0) for m in each.finditer(text))
    if spans is not None and "`" in text:
        words = itertools.chain(words, (w for w in (m.group(1) for m in spans.finditer(text)) if " " in w))
    for word in words:
        if word.startswith("//") and not word.startswith("///"):   # (a link's host: https://host/…)
            continue
        if word.startswith("~/"):
            path = home + word[1:]
        elif word.startswith("/"):
            path = word
        elif isinstance(cwd, str) and cwd.startswith("/"):
            path = os.path.join(cwd, word)
        else:
            continue
        path = os.path.normpath(path)
        if path not in out:
            out.append(path)
            if len(out) >= NAMED_MAX:
                break
    return out


def results_of(block, kind):
    """The blocks of a tool result's content of that kind ("image", "document")."""
    content = block.get("content")
    return [c for c in content if isinstance(c, dict) and c.get("type") == kind] if isinstance(content, list) else []


class Looks:
    """The files a chat names, looked at (os.stat) without the chat waiting for one: an agent can name any, and a
    mount whose server is gone never answers. run() does the work that looks at them in a thread, and does it anew
    without a file (as one that isn't there) once that takes LOOK_S; after LOOKS_LOST of them, or for one beside
    them, none is waited for. (A thread, as no signal ends such a look; the program's end does.)"""

    def __init__(self):
        self.known = {}   # path -> os.stat_result, or None: not a plain file, or not there (one stat a file at each read)
        self.lost = {}    # (those that didn't answer in time -> their folder)
        self.worker = self.at = None   # (who looks, and at what since when)

    def look(self, path):
        if path not in self.known:
            st = None
            if len(self.lost) < LOOKS_LOST and os.path.dirname(path) not in self.lost.values():
                self.at = path, time.monotonic()
                try:
                    st = os.stat(path)
                except (OSError, ValueError):
                    pass
                if self.worker is not None and self.worker is not threading.current_thread():
                    raise SystemExit   # (given up on meanwhile: this thread's work is another's now)
                self.at = None
            self.known[path] = st if st is not None and stat.S_ISREG(st.st_mode) else None
        return self.known[path]

    def run(self, work):
        while True:
            done = []

            def go(done=done):   # (its own: one given up on may still end)
                try:
                    done.append((work(), None))
                except Exception as exc:
                    done.append((None, exc))
            self.at, self.worker = None, threading.Thread(target=go, daemon=True)
            self.worker.start()
            while not done and self.worker.is_alive():
                self.worker.join(LOOK_S / 4)
                at = self.at
                if at is not None and time.monotonic() - at[1] >= LOOK_S and not done:
                    self.known[at[0]] = None
                    self.lost[at[0]] = os.path.dirname(at[0])
                    break
            else:
                self.worker = None
                if done[0][1] is not None:
                    raise done[0][1]
                return done[0][0]


class Collector:
    """What a chat made, gathered as its conversation is read (pane.py
    conversation_items: step() at each tool result that went through, reply()
    at each reply), then placed under the steps and replies that made or
    named it (place). began: when the chat did (ms; None: not known), or what
    says it, asked only once a reply names a PDF that's there."""

    def __init__(self, began=None):
        self.began = began
        self.steps = {}    # a step's key -> [(path, type, size from the transcript, how: "made"|"new")]
        self.sent = {}     # a reply's key -> the same, of the files it hands over (another agent's: lines_of)
        self.wrote = {}    # a step's key -> the documents its edits wrote, a line of their own or not (README.md)
        self.titles = {}   # a plan's path -> its title (from a Write of it)
        self.folders = {}  # a step's or a reply's key -> the chat's folder then
        self.looks = Looks()

    def step(self, item, inp, block, result, output, cwd):
        """A tool call that went through (item: its pane item; inp: what it was asked;
        block: its tool_result; result: the entry's toolUseResult when it's this call's;
        output: what came back, as text; cwd: the chat's folder then)."""
        name = item.get("name")
        made = None
        if name in STEP_TOOLS:
            content = inp.get("content") if name == "Write" and isinstance(inp.get("content"), str) else None
            made = self.edited(item["key"], inp.get("file_path") or inp.get("notebook_path"), content)
        elif name == "Read":
            path = inp.get("file_path")
            ext = path[path.rfind("."):].lower() if isinstance(path, str) else ""
            if (ext in PICTURES or ext in FILES) and path.startswith("/"):   # (most reads are of code: nothing more to look at)
                path = os.path.normpath(path)
                file = result.get("file") if isinstance(result, dict) and isinstance(result.get("file"), dict) else {}
                size = file.get("originalSize") if isinstance(file.get("originalSize"), int) else None
                seen = [s.get("data") for s in (i.get("source") for i in results_of(block, "image"))
                        if isinstance(s, dict) and s.get("media_type") in PICTURE_MIMES and isinstance(s.get("data"), str)]
                if seen:   # (what Claude saw: the transcript has it, whatever became of the file)
                    made = [(path, "picture", size if size is not None else len(seen[0]) * 3 // 4 - seen[0][-2:].count("="),
                             ("seen", hash(seen[0])))]
                elif ext == ".svg" and output:
                    made = [(path, "picture", None, "made")]
                elif results_of(block, "document") and ext in FILES:
                    made = [(path, "file", size, "made")]
        elif name == "Bash" and output and SHOWN_IN.search(output):
            made = new_ones(output, cwd)
        elif name == "SendUserFile" and isinstance(inp.get("files"), list):
            made = handed_over(inp["files"], cwd)
        if made:
            self.steps[item["key"]] = made
            self.reply(item, cwd)

    def edited(self, key, path, content=None):
        """The file an edit (a step, its key) wrote, if it's one to show: [(path, type, size, "made")] (content: all of
        it, where known)"""
        # (most edits are of code: its extension says so at once)
        if not isinstance(path, str) or not path.startswith("/") or path[path.rfind("."):].lower() not in KNOWN:
            return []
        path = os.path.normpath(path)
        kind = type_of(path)
        if document_of(path) in ("plan", "page"):
            self.wrote.setdefault(key, set()).add(path)
        if kind is None:
            return []
        if kind == "plan" and content is not None:
            self.titles[path] = heading(content) or self.titles.get(path)
        return [(path, kind, len(content.encode("utf-8", "replace")) if content is not None else None, "made")]

    def reply(self, item, cwd):
        """A reply (its folder, for the files it names: place), or a step that made one."""
        if isinstance(cwd, str):
            self.folders[item["key"]] = cwd

    def since(self):
        """When the chat began (ms), or None."""
        if callable(self.began):
            self.began = self.began()
        return self.began

    def stat(self, path):
        return self.looks.look(path)

    def short_of(self, path, folder, text=""):
        """{"short": how a text writes the file but by its whole path: from the chat's folder (docs/a.md; ../a.md, if the
        text has such a path), from the home folder (~/notes/a.md)}, so a click on it in a reply shows this file, not
        another whose path ends so."""
        home = os.path.normpath(os.path.expanduser("~"))
        short = [lead + path[len(at.rstrip("/")) + 1:] for at, lead in ((folder, ""), (home, "~/")) if at and path.startswith(at.rstrip("/") + "/")]
        if "../" in text and folder and folder.startswith("/") and not path.startswith(folder.rstrip("/") + "/"):
            short.insert(0, os.path.relpath(path, folder))
        return {"short": short} if short else {}

    def place(self, items, first=0, names=False):
        """placed(), a file that isn't answered for left out (Looks)."""
        return self.looks.run(lambda: self.placed(items, first, names))

    def placed(self, items, first, names=False):
        """items[first:] with what was made after each step and reply that made or named it:
        {"kind": "made", "key": "<its key>/made/<n>", "of": its key, "at", "text" (its name, or
        "Plan: " and its title), "made": {"path", "type" (a video's: "file", with "video": True,
        so a front end that doesn't play it has it as another file), "name", "size" (bytes, or None),
        "short" (how a text writes it too: short_of), "gone" (made by a step, not there now), "step"
        (a Read's: what Claude saw is in the transcript, show(step=…))}}.
        - Under a step, a file shows once a turn, the first that made or named it (a picture Claude
          read: each other picture it saw there; the first it saw of a file shown already goes on
          that line, which shows what Claude saw: a screenshot a command made and named, then read,
          is one line).
        - Under a reply, each file it names, unless it has a line since the last step, that one's
          own included: so the one that says it's done has its line, whatever announced it (whose
          own stays: it may be unfolded, being read), and none has it twice in a row. A picture, a
          video or a PDF: one under an earlier step of the turn is enough too, while it's on the
          page (listed, and less than APART items up). A thinking line has none.
        One a command or a reply names only when it's there (a command's, when it's newer than the
        turn; a PDF a reply names, when it was made or changed since the chat began, where that's
        known; a document it names but by its full path, when a step of the turn edited it, or it was
        made or changed between the turn's start and the reply: a later turn's change gives an old
        reply no line). With names, a document or a PDF that's there and has no line for that alone is
        in its reply's "names": {"path", "size", "short", "title" (a plan's)}, opened by its name there,
        and no line to whoever counts, finds or draws them (NAMES_MAX, the newest). Those before first
        aren't listed (the conversation's newest only): only those of the turn first is in are gone
        through, for what that turn showed already."""
        out, start, shown, unseen, wrote = [], None, set(), {}, set()   # (unseen: path -> the line of a file shown with nothing Claude saw on it)
        named = []   # (the replies with "names": where they are in out)
        there, last = {}, -1   # (path -> where the newest line of it listed is, and whether it's a step's; the last step)
        begin = first
        while begin > 0 and not (items[begin].get("kind") == "you" and not items[begin].get("answered") and not items[begin].get("queued")):
            begin -= 1
        for i in range(begin, len(items)):
            it = items[i]
            listed = i >= first
            if listed:
                out.append(it)
            kind = it.get("kind")
            if kind == "you":
                if not it.get("answered") and not it.get("queued"):
                    start, shown, unseen, there, wrote = it.get("at"), set(), {}, {}, set()   # (a turn of its own)
                continue
            by_step = kind == "tool"
            if by_step:
                found, last = self.steps.get(it.get("key")), i
                wrote |= self.wrote.get(it.get("key"), set())
            elif kind == "claude" and not it.get("thinking"):
                text = it.get("text") or ""
                found = [*self.sent.get(it.get("key"), ())]
                found += [(p, kind_of(p), None, "named" if type_of(p) else "since")
                          for p in named_paths(text, self.folders.get(it.get("key")), REPLY_IN, REPLY_PATH, REPLY_SPAN)]
                docs = named_docs(text)
                found += [(p, document_of(p), None, "read") for p in docs]
                found += [(p, document_of(p), None, "wrote") for p in named_paths(text, self.folders.get(it.get("key")), DOC_IN, WROTE_PATH, WROTE_SPAN)
                          if p not in docs and (p in wrote or start is not None or names and listed)]
            else:
                continue
            quiet = []
            for n, (path, what, size, how) in enumerate(found or ()):
                seen = isinstance(how, tuple)
                if not by_step:
                    at, steps = there.get(path, (None, False))
                    if at is not None and (at >= last or steps and how != "read" and i - at < APART):
                        continue
                elif (path, how[1]) in shown if seen else path in shown:
                    continue
                if seen and path in unseen:   # (on the line of it shown already: what Claude saw)
                    if path in there:
                        there[path] = there[path][0], True
                    shown.add((path, how[1]))
                    line = unseen.pop(path)
                    line.pop("gone", None)
                    line.update(size=size, step=it["key"])
                    continue
                st = None if seen else self.stat(path)
                if not seen and path in self.looks.lost:   # (whether it's there nobody can say)
                    continue
                if how != "made" and not seen:
                    if st is None:
                        continue
                    changed, till = st.st_mtime_ns // 1000000, None
                    since = (start if start is not None else it.get("at")) if how == "new" else self.since() if how == "since" else None
                    spoken = how == "wrote" and path not in wrote
                    if spoken and start is not None:   # (a chat replayed: all of it has the time it began)
                        since, till = start, it.get("at") if (it.get("at") or 0) > start else None
                    if spoken and start is None or since and changed < since - NEW_SLACK_MS or till and changed > till + NEW_SLACK_MS:
                        if names and listed and not by_step:
                            title = self.title_of(path, what)
                            quiet.append({"path": path, "size": st.st_size, **self.short_of(path, self.folders.get(it.get("key")), text),
                                          **({"title": title} if title else {})})
                        continue
                shown.add(path)
                if listed:
                    there[path] = i, by_step
                if seen:
                    shown.add((path, how[1]))
                name = os.path.basename(path)
                made = {"path": path, "type": "file" if what == "video" else what, "name": name,
                        "size": st.st_size if st is not None else size, **({"video": True} if what == "video" else {}),
                        **self.short_of(path, self.folders.get(it.get("key")), it.get("text") or "")}
                if seen:
                    made["step"] = it["key"]
                else:
                    if what == "picture":
                        unseen[path] = made
                    if st is None:
                        made["gone"] = True
                title = self.title_of(path, what)
                if listed:
                    out.append({"kind": "made", "key": f"{it['key']}/made/{n}", "of": it["key"], "at": it.get("at"),
                                "text": "Plan: " + title if title else name, "made": made})
            if quiet:
                at = len(out) - 1
                while out[at] is not it:   # (its lines are after it)
                    at -= 1
                out[at] = {**it, "names": quiet}   # (items may be placed anew: Looks)
                named.append(at)
        left = NAMES_MAX
        for at in reversed(named):
            quiet = out[at]["names"]
            if left <= 0:
                del out[at]["names"]
            elif len(quiet) > left:
                out[at]["names"] = quiet[:left]
            left -= len(quiet)
        return out

    def title_of(self, path, what):
        """A plan's title (one in a plans folder), else None."""
        return (self.titles.get(path) or os.path.splitext(os.path.basename(path))[0]) if what == "plan" and in_plans(path) else None


def new_ones(output, cwd):
    """What a command's output names, shown when it's newer than the turn (Collector.steps' files)."""
    return [(p, type_of(p), None, "new") for p in named_paths(output, cwd)]


def handed_over(files, cwd):
    """The files a step, or another agent's reply, hands you, of the kinds shown here (Collector.steps' files)."""
    out = []
    for path in files[:NAMED_MAX]:
        if not isinstance(path, str) or "\0" in path or not (path.startswith("/") or isinstance(cwd, str) and cwd.startswith("/")):
            continue
        path = os.path.normpath(os.path.join(cwd or "/", path))
        kind = kind_of(path)
        if kind is not None:
            out.append((path, kind, None, "made"))
    return out


def lines_of(said):
    """--named: the lines of another coding agent's chat, from what Talpy Chat has of it (JSON): {"cwd": its
    folder, "began": when it did (ms, or null), "items": its turns, each from the message that began it:
    {"kind": "you", "at"}, {"kind": "claude", "key", "at", "text", "files" (whole paths it hands over)} a reply,
    {"kind": "tool", "key", "at", "edited" ([{"path" (whole), "text" (all of it, or its start)}]), "output" (a
    command's), "files"} a step, {"kind": "steps", "n"} so many steps in between that name no file}. {"ok", "lines":
    place()'s, "names": its replies' (each with "of", the reply's key), LINES_MAX at most of each, the newest}. What
    isn't as said is left out: the agent wrote it."""
    try:
        given = json.loads(said)
        given = given if isinstance(given, dict) and isinstance(given.get("items"), list) else None
    except (TypeError, ValueError, RecursionError):
        given = None
    if given is None:
        return {"ok": False, "message": "Not a chat's items"}

    def number(v):
        return v if type(v) in (int, float) else None
    cwd = given["cwd"] if isinstance(given.get("cwd"), str) else None
    found, items = Collector(number(given.get("began"))), []
    for it in given["items"]:
        kind, key = (it.get("kind"), it.get("key")) if isinstance(it, dict) else (None, None)
        item = {"kind": kind, "key": key, "at": number(it.get("at")) if kind else None}
        if kind == "claude" and isinstance(key, str) and isinstance(it.get("text"), str):
            item["text"] = it["text"]
            found.reply(item, cwd)
            found.sent[key] = handed_over(it["files"], None) if isinstance(it.get("files"), list) else []
        elif kind == "tool" and isinstance(key, str):
            made = []
            for e in it["edited"][:NAMED_MAX] if isinstance(it.get("edited"), list) else ():
                if isinstance(e, dict):
                    made += found.edited(key, e.get("path"), e["text"] if isinstance(e.get("text"), str) else None)
            if isinstance(it.get("output"), str):
                made += new_ones(it["output"], cwd)
            if isinstance(it.get("files"), list):
                made += handed_over(it["files"], None)
            found.steps[key] = made
            found.reply(item, cwd)
        elif kind == "steps":
            n = it.get("n")
            items += [{"kind": "tool"}] * (min(n, APART) if type(n) is int else 0)
            continue
        elif kind != "you":
            continue
        items.append(item)
    placed = found.place(items, names=True)
    return {"ok": True, "lines": [i for i in placed if i["kind"] == "made"][-LINES_MAX:],
            "names": [{"of": i["key"], **n} for i in placed for n in i.get("names", ())][-LINES_MAX:]}


# ---------------------------------------------------------------- unfolded (pane.py --made)

def lines_with(transcript, needle, most):
    """The transcript's lines (bytes) that have needle, the first most of them; [] for a
    transcript over TRANSCRIPT_LOOK_MAX or none."""
    import mmap   # (only for what's unfolded: a conversation's read doesn't take it)
    out = []
    try:
        with open(transcript, "rb") as f:
            size = os.fstat(f.fileno()).st_size
            if not needle or size == 0 or size > TRANSCRIPT_LOOK_MAX:
                return out
            with mmap.mmap(f.fileno(), 0, access=mmap.ACCESS_READ) as m:
                at = m.find(needle)
                while at >= 0 and len(out) < most:
                    end = m.find(b"\n", at)
                    end = size if end < 0 else end
                    out.append(m[m.rfind(b"\n", 0, at) + 1:end])
                    at = m.find(needle, end)
    except (OSError, ValueError):
        return []
    return out


def named_in(transcript, path):
    """Does the transcript name the file (its name, as it's written there)?"""
    return bool(lines_with(transcript, json.dumps(os.path.basename(path), ensure_ascii=False)[1:-1].encode("utf-8"), 1))


def seen_in(transcript, step):
    """(mime, base64) of the picture a Read step got (what Claude saw), from the transcript; else None."""
    for line in lines_with(transcript, step.encode("ascii"), 8):
        try:
            e = json.loads(line)
        except (ValueError, RecursionError):
            continue
        content = e["message"].get("content") if isinstance(e, dict) and isinstance(e.get("message"), dict) else None
        for c in content if isinstance(content, list) else ():
            if isinstance(c, dict) and c.get("type") == "tool_result" and c.get("tool_use_id") == step:
                for s in (i.get("source") for i in results_of(c, "image")):
                    if isinstance(s, dict) and s.get("media_type") in PICTURE_MIMES and isinstance(s.get("data"), str):
                        return s["media_type"], s["data"]
    return None


def not_made():
    return {"ok": False, "message": "Not a file this chat made"}


def too_big(size, where="show here"):
    return {"ok": False, "big": True, "message": f"It's too big to {where} (a file of {max(1, round(size / (1 << 20)))} MB)"}


def opened(path):
    """(fd, its stat) of a plain file (or a link to one), opened without waiting; else (None, why
    not, as show() says it)."""
    try:
        fd = os.open(path, os.O_RDONLY | os.O_NONBLOCK | getattr(os, "O_CLOEXEC", 0) | getattr(os, "O_NOCTTY", 0))
    except (OSError, ValueError):
        return None, {"ok": False, "gone": True, "message": "It isn't there anymore"}
    st = os.fstat(fd)
    if stat.S_ISREG(st.st_mode):
        return fd, st
    os.close(fd)
    return None, {"ok": False, "message": "It isn't a plain file"}


def name_of(fd, st, path):
    """The own name of what's opened, no link's: as the system has it (Linux; one replaced or deleted since had it too),
    else where path leads, while that's the file opened ("" once it isn't)."""
    try:
        own, gone = os.readlink(f"/proc/self/fd/{fd}"), " (deleted)"
        return own[:-len(gone)] if own.endswith(gone) else own
    except OSError:
        pass
    real = os.path.realpath(path)
    try:   # (lstat: a link put there since would lead to the file opened, whatever its own name)
        return real if os.path.samestat(os.lstat(real), st) else ""
    except OSError:
        return ""


def opened_as(path, kinds, what):
    """opened() of a file of these kinds (PICTURES, VIDEOS...): a link's own name says nothing of the file it leads to
    (a project's demo.mp4 can lead to your keys), so that one's has to be one of them too. What's shown, copied or sent
    is read from what this opened, never from the name again: another file can have it by then."""
    fd, st = opened(path)
    if fd is None:
        return None, st
    if os.path.splitext(name_of(fd, st, path))[1].lower() in kinds:
        return fd, st
    os.close(fd)
    return None, {"ok": False, "message": f"It leads to a file that isn't {what}"}


# How a video begins: an MP4 or a MOV with one of its boxes (its name after its size), a WebM or an MKV with EBML's mark.
# A player goes by what's in a file, whatever its name, and one that begins with #EXTM3U is a list of addresses to load
# (HLS): that's no video of the chat's
VIDEO_BOXES = (b"ftyp", b"moov", b"mdat", b"wide", b"free", b"skip", b"pnot", b"uuid", b"styp")
NO_VIDEO = {"ok": False, "message": "It isn't a video"}


def begins_as_video(head):
    return head[4:8] in VIDEO_BOXES or head[:4] == b"\x1aE\xdf\xa3"


def part_of(path, offset, pdf=False, there=True):
    """An SSH host's video, a part at a time (bring), or a PDF (there: a host's too), which has to
    begin as one: {"ok", "type", "mime", "size", "stamp" (when it was written), "data" (base64: at
    most VIDEO_PART bytes, PDF_PART of a PDF, from offset)}."""
    kinds = FILES if pdf else VIDEOS
    most = VIDEO_BRING_MAX if not pdf else PDF_BRING_MAX if there else PDF_SHOW_MAX
    fd, st = opened_as(path, kinds, "a PDF" if pdf else "a video")
    if fd is None:
        return st
    with os.fdopen(fd, "rb") as f:
        if st.st_size > most:
            return too_big(st.st_size, "bring here" if there else "show here")
        if pdf and f.read(5) != b"%PDF-":
            return {"ok": False, "message": "It isn't a PDF"}
        if not pdf and not begins_as_video(f.read(8)):
            return dict(NO_VIDEO)
        f.seek(offset)
        data = f.read(PDF_PART if pdf else VIDEO_PART)
    return {"ok": True, "type": "file" if pdf else "video", "mime": kinds[os.path.splitext(path)[1].lower()], "size": st.st_size,
            "stamp": str(st.st_mtime_ns), "data": base64.b64encode(data).decode("ascii")}


def videos_folder(home):
    """The folder a chat's page plays videos from (td.videos_dir, yours alone), made here and tidied."""
    td.tidy_videos(home)
    return str(td.videos_dir(home))


def video_name(folder, ext, *what):
    """Where a video plays from: named after what it is (its place, size and time), so one
    written anew has another name."""
    import hashlib
    return os.path.join(folder, "made-" + hashlib.sha256("\0".join(map(str, what)).encode("utf-8", "replace")).hexdigest()[:24] + ext)


def new_part(target):
    """A name beside target to make it under, nothing there: what's left of one before goes
    first, and never by writing over it (it can be a second name of your own file)."""
    part = f"{target}.{os.getpid()}.part"
    if os.path.lexists(part):
        os.unlink(part)
    return part


def to_write(part):
    return open(os.open(part, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600), "wb")


def there_whole(target, size):
    try:
        st = os.lstat(target)
    except OSError:
        return False
    return stat.S_ISREG(st.st_mode) and st.st_size == size


SOUND_TRACK = re.compile(rb"hdlr.{8}soun", re.S)
MOOV_MAX = 32 << 20
BOXES_MAX = 500   # looked at for the index: a video has a handful, and one made of nothing but tiny ones takes minutes


def has_sound(video):
    """Does an MP4 or a MOV have a sound track? From its index (its moov box), wherever it is;
    False when that can't be told."""
    try:
        with open(video, "rb") as f:
            size, at = os.fstat(f.fileno()).st_size, 0
            for _ in range(BOXES_MAX):
                if at + 8 > size:
                    return False
                f.seek(at)
                head = f.read(16)
                long = int.from_bytes(head[:4], "big")
                if long == 1:   # (a long one: its size after its name)
                    long = int.from_bytes(head[8:16], "big")
                if head[4:8] == b"moov":
                    f.seek(at)
                    return bool(SOUND_TRACK.search(f.read(min(long, MOOV_MAX) if long >= 8 else MOOV_MAX)))
                if long < 8:   # (0: to the file's end; less: no such box)
                    return False
                at += long
    except OSError:
        pass
    return False


def played(path, target, size):
    return {"ok": True, "type": "video", "mime": VIDEOS[os.path.splitext(path)[1].lower()], "file": target, "size": size,
            **({"sound": True} if has_sound(target) else {})}


def to_play(home, path):
    """This computer's video, for a chat's page to play: {"ok", "type": "video", "mime", "file",
    "size", "sound" (it has some)}, file a second name of it in Talpy Den's folder (td.videos_dir), which takes
    no space; a copy, of at most VIDEO_COPY_MAX, where it can't have one (another disk).

    With a second name the chat can still write into it once it's been looked at here, a list of addresses too
    (begins_as_video). A copy of each would end that, but takes a second or two a GB before a long one starts, and its
    room on the disk. So what such a list could load is held by the pages' own policy (media-src: the app's
    security.ts, VS Code's chatPane.ts): they play from Talpy Den's folder alone, and nothing from the web."""
    import shutil
    fd, st = opened_as(path, VIDEOS, "a video")
    if fd is None:
        return st
    part = None
    try:
        with os.fdopen(fd, "rb") as f:
            if not begins_as_video(f.read(8)):
                return dict(NO_VIDEO)
            f.seek(0)
            folder = videos_folder(home)
            target = video_name(folder, os.path.splitext(path)[1].lower(), path, st.st_size, st.st_mtime_ns)
            if there_whole(target, st.st_size):
                return played(path, target, st.st_size)
            part = new_part(target)
            try:
                os.link(os.path.realpath(path), part)
                now = os.lstat(part)
                if (now.st_dev, now.st_ino) != (st.st_dev, st.st_ino):   # (another file took its place meanwhile)
                    os.unlink(part)
                    raise OSError("not the file opened")
            except OSError:
                if st.st_size > VIDEO_COPY_MAX:
                    return too_big(st.st_size)
                with to_write(part) as out:
                    shutil.copyfileobj(f, out, 1 << 20)
            os.replace(part, target)
            # (two names of one file: a rename of one onto the other does nothing, and leaves both)
            if os.path.lexists(part):
                os.unlink(part)
            return played(path, target, st.st_size)
    except OSError as exc:
        if part and os.path.lexists(part):
            os.unlink(part)
        return {"ok": False, "message": f"It couldn't be made ready to play: {exc.strerror or exc}"}


def bring(home, host, path, ask):
    """An SSH host's or a container's video, copied here a part at a time for a chat's page to
    play (as to_play's answer): ask(offset) is that host's part_of. Not one over VIDEO_BRING_MAX,
    nor one written again while it's brought; what the host says is checked, not trusted."""
    unsaid = {"ok": False, "message": "The video didn't come whole"}
    first = answer = ask(0)
    if not answer.get("ok"):
        return answer
    size, stamp = first.get("size"), first.get("stamp")
    if type(size) is not int or size < 0 or not isinstance(stamp, str):
        return unsaid
    if size > VIDEO_BRING_MAX:
        return too_big(size, "bring here")
    part = None
    try:
        folder = videos_folder(home)
        target = video_name(folder, os.path.splitext(path)[1].lower(), host, path, size, stamp)
        if there_whole(target, size):
            return played(path, target, size)
        part, had = new_part(target), 0
        with to_write(part) as out:
            while True:
                if answer.get("size") != size or answer.get("stamp") != stamp:
                    return {"ok": False, "message": "It was written again while it came here: unfold it again"}
                try:
                    data = base64.b64decode(answer.get("data"), validate=True)
                except (TypeError, ValueError):
                    return unsaid
                if not had and not begins_as_video(data):
                    return dict(NO_VIDEO)
                had += len(data)
                if had > size or not data and had < size:
                    return unsaid
                out.write(data)
                if had == size:
                    break
                answer = ask(had)
                if not answer.get("ok"):
                    return answer
        os.replace(part, target)
        return played(path, target, size)
    except OSError as exc:
        return {"ok": False, "message": f"Couldn't keep a copy of it here: {exc.strerror or exc}"}
    finally:
        if part and os.path.lexists(part):
            os.unlink(part)


def show(transcript, path, step=None, as_file=False, offset=None, there=False):
    """--made: a file the chat made, unfolded. A picture: {"ok", "type": "picture", "mime",
    "data" (base64), "size"}; a PDF: its part from offset (part_of); a page or a plan: {"ok", "type",
    "text" (its first lines), "cut" (there's more), "size"}. Only a picture, a PDF, a page or
    Markdown the transcript names (transcript None: another coding agent's chat, which Talpy
    Chat's core has in memory; it asks only for a file --named gave a line), a plain file of at
    most PICTURE_SHOW_MAX (an SVG: SVG_SHOW_MAX; a text: its first TEXT_SHOW_BYTES), and a link
    only to a file of its kind; else {"ok": False, "message", "gone"|"big": True}. step (a Read's
    tool call): the picture Claude saw there, from the transcript, whatever became of the
    file since ("seen": True). as_file (Plasma's, this computer's file as it is now): a
    picture's "file" (its path, once it's known to be a plain file within the cap, so
    Qt's image reader is never given a pipe) in place of its bytes. A video: only its type
    with as_file (pane.py: to_play), or, there (on an SSH host, for the computer that asks), its
    part from offset (part_of)."""
    if step is not None:
        found = seen_in(transcript, step) if transcript is not None and isinstance(step, str) and STEP_ID.match(step) else None
        if found is None:
            return {"ok": False, "gone": True, "message": "It isn't in the chat's transcript anymore"}
        if len(found[1]) > PICTURE_SHOW_MAX * 4 // 3 + 4:
            return {"ok": False, "big": True, "message": "It's too big to show here"}
        try:
            size = len(base64.b64decode(found[1], validate=True))
        except ValueError:
            return {"ok": False, "message": "It isn't whole in the chat's transcript"}
        return {"ok": True, "type": "picture", "mime": found[0], "data": found[1], "size": size, "seen": True}
    if not isinstance(path, str) or not path.startswith("/") or "\0" in path or os.path.normpath(path) != path:
        return not_made()
    what = kind_of(path)
    if what is None or transcript is not None and not named_in(transcript, path):
        return not_made()
    if what == "video":
        if there and offset is not None:
            return part_of(path, offset)
        return {"ok": True, "type": what} if as_file else {"ok": False, "message": "It plays in your video player"}
    if what == "file":
        return part_of(path, offset or 0, pdf=True, there=there)
    kinds, named = KINDS[what]
    fd, st = opened_as(path, kinds, named)
    if fd is None:
        return st
    ext, size = os.path.splitext(path)[1].lower(), st.st_size
    whole = PICTURES.get(ext)   # (its MIME type: all of it is shown, or none; a text: its first lines)
    most = SVG_SHOW_MAX if ext == ".svg" else PICTURE_SHOW_MAX
    with os.fdopen(fd, "rb") as f:
        if whole and size > most:
            return too_big(size)
        if what == "picture" and as_file:
            return {"ok": True, "type": what, "mime": whole, "file": path, "size": size}
        try:
            data = f.read(size + 1 if whole else TEXT_SHOW_BYTES)   # (not a buffer of most: sized as the file)
            if whole and len(data) > size:   # (it grew meanwhile)
                data += f.read(most + 1 - len(data)) if len(data) <= most else b""
        except OSError as exc:
            return {"ok": False, "message": f"It couldn't be read: {exc.strerror or exc}"}
    if whole and len(data) > most:
        return too_big(len(data))
    if whole:
        return {"ok": True, "type": what, "mime": whole, "data": base64.b64encode(data).decode("ascii"), "size": len(data)}
    text = data.decode("utf-8", "replace")
    if len(data) >= TEXT_SHOW_BYTES:
        text = text.rsplit("\n", 1)[0]   # (no line cut in the middle)
    lines = text.split("\n")
    keep = PLAN_LINES if what == "plan" else SOURCE_LINES
    return {"ok": True, "type": what, "text": "\n".join(lines[:keep]), "cut": len(lines) > keep or len(data) >= TEXT_SHOW_BYTES,
            "size": size}


def keep_copy(folder, key, answer):
    """A picture show() gave (an SSH host's, or one Claude saw) as a file here, for Plasma's
    Talpy Chat, named after key (the host, the chat, and the file or the step): in folder
    (td.images_dir: the pictures there go after IMAGES_KEEP_DAYS), yours alone; the answer
    with "file" (its path here) in place of "data"."""
    import hashlib
    if not answer.get("ok"):
        return answer
    mime = answer.get("mime")
    ext = dict(PICTURE_MIMES, **{"image/svg+xml": ".svg"}).get(mime) if isinstance(mime, str) else None
    try:
        data = base64.b64decode(answer.get("data"), validate=True) if ext else None
    except (TypeError, ValueError):
        data = None
    if data is None:   # (never the answer as it is: a "file" of the host's own would be one of this computer's)
        return {"ok": False, "message": "The picture didn't come whole"}
    target = os.path.join(folder, "made-" + hashlib.sha256(key.encode("utf-8", "replace")).hexdigest()[:24] + ext)
    try:
        with td.own_folder(*os.path.split(folder)):
            td.write_atomic(target, data, 0o600)
    except OSError as exc:
        return {"ok": False, "message": f"Couldn't keep a copy of it here: {exc.strerror or exc}"}
    out = {k: v for k, v in answer.items() if k != "data"}
    out["file"] = target
    return out
