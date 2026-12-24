#!/usr/bin/env python3
"""Markdown as a page to read in a browser, for computers with no app that
shows Markdown rendered (jump.py: open_markdown). Standard library only.

It knows what Claude's plans and the widget's subagent runs use: headings,
paragraphs, **bold**, *italics*, `code`, fenced code blocks, lists (nested,
numbered, task lists), quotes, tables, rules and links. Everything is
escaped; links only go out when they're http(s), and images aren't loaded
(their text shows instead), so opening the page fetches nothing. The page
carries a Content-Security-Policy that blocks scripts and any loading.

An agent wrote the text, and may write any: each part of it is read once,
however long a line is or how many marks it opens and never closes.

    python3 -I markdown_page.py FILE.md > FILE.html
"""

import html
import re
import sys

FENCE = re.compile(r"\s*(`{3,}|~{3,})")
LIST_ITEM = re.compile(r"^(\s*)([-*+]|\d{1,9}[.)])\s+(.*)$")
RULE = re.compile(r"^\s*([-*_])(\s*\1){2,}\s*$")
TABLE_SEP = re.compile(r":?-{2,}:?")
QUOTE = re.compile(r"^\s*>\s?(.*)$")
QUOTES_MAX = 20   # quotes in quotes; deeper ones as they're written
TICKS = re.compile(r"`+")
# ![alt](src) and [text](url), in escaped text; neither runs on into the next one's brackets
IMAGE = re.compile(r"!\[([^\[\]]*)\]\((?:(?!\]\()[^)\s])*(?:\s+&quot;[^&]*&quot;)?\)")
LINK = re.compile(r"\[([^\[\]]+)\]\(((?:(?!\]\()[^)\s])+)\)")
# **Bold**, *italics* and ~~struck~~ text: what opens it, what closes it, its tag
MARKS = tuple((re.compile(a), re.compile(b), tag) for a, b, tag in (
    (r"(?<![\w*])\*\*(?=\S)", r"(?<=\S)\*\*(?![\w*])", "strong"),
    (r"(?<![\w*])__(?=\S)", r"(?<=\S)__(?![\w*])", "strong"),
    (r"(?<![\w*])\*(?=\S)", r"(?<=\S)\*(?![\w*])", "em"),
    (r"(?<![\w_])_(?=\S)", r"(?<=\S)_(?![\w_])", "em"),
    (r"~~(?=\S)", r"(?<=\S)~~", "del")))

STYLE = """
:root { color-scheme: light dark; --fg: #1f2328; --bg: #ffffff; --muted: #59636e; --line: #d1d9e0; --code: #f6f8fa; --link: #0969da; }
@media (prefers-color-scheme: dark) {
  :root { --fg: #e6edf3; --bg: #0d1117; --muted: #9198a1; --line: #3d444d; --code: #151b23; --link: #4493f8; }
}
html { background: var(--bg); color: var(--fg); }
body { max-width: 52rem; margin: 2rem auto; padding: 0 1.25rem; font: 16px/1.6 system-ui, -apple-system, "Segoe UI", sans-serif; }
h1, h2, h3, h4, h5, h6 { line-height: 1.25; margin: 1.5em 0 0.5em; }
h1, h2 { padding-bottom: 0.3em; border-bottom: 1px solid var(--line); }
p, ul, ol, pre, table, blockquote { margin: 0 0 1em; }
li > ul, li > ol { margin: 0.25em 0; }
code { font: 0.9em ui-monospace, "SFMono-Regular", "DejaVu Sans Mono", monospace; background: var(--code); padding: 0.1em 0.35em; border-radius: 4px; }
pre { background: var(--code); padding: 0.9em 1em; border-radius: 6px; overflow-x: auto; line-height: 1.45; }
pre code { background: none; padding: 0; }
blockquote { color: var(--muted); border-left: 0.25em solid var(--line); padding: 0 1em; margin-left: 0; }
table { border-collapse: collapse; display: block; overflow-x: auto; }
th, td { border: 1px solid var(--line); padding: 0.35em 0.8em; }
th { background: var(--code); }
hr { border: 0; border-top: 1px solid var(--line); margin: 1.5em 0; }
a { color: var(--link); }
.task { list-style: none; margin-left: -1.3em; }
.image { color: var(--muted); font-style: italic; }
"""

CSP = "default-src 'none'; style-src 'unsafe-inline'"


def heading(line):
    """(level, text) of a heading, or None."""
    n = len(line) - len(line.lstrip("#"))
    if not 1 <= n <= 6 or not line[n:n + 1].isspace():
        return None
    text = line[n:].strip()
    bare = text.rstrip("#")
    return n, bare.rstrip() if not bare or bare[-1].isspace() else text   # (C#: a closing run has a space before it)


def fence_of(line):
    """(its indent, its mark, its language: more may follow after a space) of a line that opens a code block, or None."""
    m = FENCE.match(line)
    if m is None or "`" in line[m.end():]:
        return None
    return m.start(1), m.group(1), "".join(line[m.end():].split(None, 1)[:1])


def table_sep(line):
    """Is it the line under a table's head: |---|:---:|?"""
    line = line.strip()
    line = line[1:] if line.startswith("|") else line
    line = line[:-1] if line.endswith("|") else line
    return all(TABLE_SEP.fullmatch(c.strip()) for c in line.split("|"))


def inline(text):
    """A line's inline markup as HTML: code spans first (nothing inside them
    counts), then images (their text only), links, bold and italics."""
    # (code ends at the next run of as many backticks as it starts with; with none, they're words)
    runs = [m.span() for m in TICKS.finditer(text)]
    ends, later = [None] * len(runs), {}
    for i in range(len(runs) - 1, -1, -1):
        long = runs[i][1] - runs[i][0]
        ends[i], later[long] = later.get(long), i
    out, at, i = [], 0, 0
    while i < len(runs):
        if ends[i] is None:
            i += 1
            continue
        close = runs[ends[i]]
        out.append(spans(text[at:runs[i][0]]))
        out.append(f"<code>{html.escape(text[runs[i][1]:close[0]].strip())}</code>")
        at, i = close[1], ends[i] + 1
    out.append(spans(text[at:]))
    return "".join(out)


def spans(text):
    t = html.escape(text.replace("\0", ""), quote=True)
    # ![alt](src): not loaded
    t = IMAGE.sub(lambda m: f'<span class="image">[image: {m.group(1) or "untitled"}]</span>', t)
    # [text](url): a link only to http(s). Links are set aside while bold
    # and italics are found, which never reach into an address (__init__.py)
    links = []

    def link(m):
        label, url = emphasis(m.group(1)), m.group(2)
        if re.match(r"https?://", url):
            links.append(f'<a href="{url}" rel="noreferrer noopener">{label}</a>')
        else:
            links.append(f"{label} ({url})" if url and url != m.group(1) else label)
        return f"\0{len(links) - 1}\0"
    t = emphasis(LINK.sub(link, t))
    return re.sub(r"\0(\d+)\0", lambda m: links[int(m.group(1))], t)


def emphasis(t):
    """**Bold**, *italics* and ~~struck~~ text of escaped text."""
    for opens, closes, tag in MARKS:
        out, at = [], 0
        a = opens.search(t)
        while a:
            b = closes.search(t, a.end() + 1)
            if b is None:   # (nor for one that opens later)
                break
            out += [t[at:a.start()], f"<{tag}>", t[a.end():b.start()], f"</{tag}>"]
            at = b.end()
            a = opens.search(t, at)
        t = "".join(out) + t[at:]
    return t


def cells(line):
    line = line.strip()
    if line.startswith("|"):
        line = line[1:]
    if line.endswith("|") and not line.endswith("\\|"):
        line = line[:-1]
    return [c.strip().replace("\\|", "|") for c in re.split(r"(?<!\\)\|", line)]


def render_list(items):
    """HTML of list items [(indent, marker, text, blocks: HTML under it)], nested by their indent."""
    out, stack = [], []  # stack: (indent, tag)
    for indent, marker, text, blocks in items:
        tag = "ol" if marker[0].isdigit() else "ul"
        while stack and indent < stack[-1][0]:
            out.append(f"</li></{stack.pop()[1]}>")
        if stack and indent == stack[-1][0] and tag != stack[-1][1]:
            out.append(f"</li></{stack.pop()[1]}>")
        if not stack or indent > stack[-1][0]:
            start = int(marker[:-1]) if tag == "ol" and marker[:-1].isdigit() and int(marker[:-1]) != 1 else None
            out.append(f'<{tag}{f" start={start}" if start else ""}>')
            stack.append((indent, tag))
        else:
            out.append("</li>")
        task = re.match(r"\[([ xX])\]\s+(.*)$", text)
        if task:
            box = "☑" if task.group(1) in "xX" else "☐"
            out.append(f'<li class="task">{box} {inline(task.group(2))}')
        else:
            out.append(f"<li>{inline(text)}")
        out.extend(blocks)
    while stack:
        out.append(f"</li></{stack.pop()[1]}>")
    return "".join(out)


def fenced(lines, i):
    """(HTML of the fenced code block that starts at lines[i], the line after
    it). A fence indented under a list item drops that much of each line."""
    (indent, mark, lang), code = fence_of(lines[i]), []
    i += 1
    # (it ends at a line of its own mark alone: ```py inside a ``` block doesn't)
    while i < len(lines) and not re.fullmatch(re.escape(mark[0]) + "{%d,}" % len(mark), lines[i].strip()):
        line = lines[i]
        code.append(line[min(indent, len(line) - len(line.lstrip(" "))):])
        i += 1
    cls = f' class="language-{html.escape(lang)}"' if lang else ""
    return f"<pre><code{cls}>{html.escape(chr(10).join(code))}</code></pre>", i + 1


def body(markdown, depth=0):
    """The HTML body of a Markdown text (depth: the quotes it's in)."""
    lines = markdown.replace("\r\n", "\n").replace("\t", "    ").split("\n")
    out, i, para = [], 0, []

    def flush():
        if para:
            out.append("<p>" + "<br>".join(inline(p) for p in para) + "</p>")
            para.clear()

    while i < len(lines):
        line = lines[i]
        if fence_of(line):
            flush()
            block, i = fenced(lines, i)
            out.append(block)
            continue
        if not line.strip():
            flush()
            i += 1
            continue
        head = heading(line)
        if head:
            flush()
            out.append(f"<h{head[0]}>{inline(head[1])}</h{head[0]}>")
            i += 1
            continue
        if RULE.match(line):
            flush()
            out.append("<hr>")
            i += 1
            continue
        if "|" in line and i + 1 < len(lines) and table_sep(lines[i + 1]):
            flush()
            head = cells(line)
            rows = []
            i += 2
            while i < len(lines) and "|" in lines[i] and lines[i].strip():
                rows.append(cells(lines[i]))
                i += 1
            out.append("<table><thead><tr>" + "".join(f"<th>{inline(c)}</th>" for c in head) + "</tr></thead><tbody>"
                       + "".join("<tr>" + "".join(f"<td>{inline(c)}</td>" for c in r) + "</tr>" for r in rows)
                       + "</tbody></table>")
            continue
        if depth < QUOTES_MAX and QUOTE.match(line):
            flush()
            quoted = []
            while i < len(lines) and QUOTE.match(lines[i]):
                quoted.append(QUOTE.match(lines[i]).group(1))
                i += 1
            out.append(f"<blockquote>{body(chr(10).join(quoted), depth + 1)}</blockquote>")
            continue
        item = LIST_ITEM.match(line)
        # (a numbered list breaks into a paragraph only when it starts at 1, as in CommonMark)
        if item and not (para and item.group(2)[0].isdigit() and item.group(2)[:-1] != "1"):
            flush()
            items = []
            while i < len(lines):
                m = LIST_ITEM.match(lines[i])
                if m:
                    items.append((len(m.group(1)), m.group(2), [m.group(3)], []))
                elif items and lines[i].startswith(" ") and fence_of(lines[i]):  # code under the item
                    block, i = fenced(lines, i)
                    items[-1][3].append(block)
                    continue
                elif lines[i].strip() and items and lines[i].startswith(" "):
                    items[-1][2].append(lines[i].strip())  # the item goes on
                else:
                    break
                i += 1
            out.append(render_list([(indent, marker, " ".join(text), blocks) for indent, marker, text, blocks in items]))
            continue
        para.append(line.strip())
        i += 1
    flush()
    return "\n".join(out)


def page(markdown, title=""):
    """A whole HTML page of a Markdown text."""
    if not title:
        title = next((h[1] for h in map(heading, markdown.splitlines()) if h), "Markdown")
    return (f'<!DOCTYPE html>\n<html><head><meta charset="utf-8">\n'
            f'<meta http-equiv="Content-Security-Policy" content="{CSP}">\n'
            f'<meta name="viewport" content="width=device-width, initial-scale=1">\n'
            f"<title>{html.escape(re.sub(r'[`*_]', '', title))}</title>\n<style>{STYLE}</style></head>\n"
            f"<body>\n{body(markdown)}\n</body></html>\n")


if __name__ == "__main__":
    if len(sys.argv) != 2:
        sys.exit("usage: markdown_page.py FILE.md")
    with open(sys.argv[1], encoding="utf-8", errors="replace") as f:
        sys.stdout.write(page(f.read()))
