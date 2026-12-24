// Talpy Chat's search (Ctrl+F) and folding (Show more / Show less, Ctrl+O), the same in Plasma
// (ChatPane.qml, FindBar.qml) and VS Code (chat.tsx, shared/pane.ts): what each tab searches of a
// conversation's items, the matches as a list to go through, and where a long text is folded. Pure
// functions on pane.py's items (kind, key, text, line, summary, input, output, diff, command,
// asked): nothing here reads the screen.

// A text longer than FOLD_LINES lines (of about LINE_CHARS characters: a long paragraph counts as
// the lines it wraps to) shows only its first FOLD_SHOWN lines, folded, with Show more
export const FOLD_LINES = 40;
export const FOLD_SHOWN = 24;
const LINE_CHARS = 100;

function lineCost(length) {
    return Math.max(1, Math.ceil(length / LINE_CHARS));
}

// Where a long text is folded: null for one that isn't long, else {shown: its first part (a code
// block cut in two closed again, for Markdown), at: where the rest starts in text, more: about how
// many lines the rest is, fence: the marks of the code block it was cut in, else ""}. how: "markdown" (Claude's reply), "plain" (yours), "ansi" (a command's
// output: cut only between lines, never inside a colour's code)
export function foldOf(text, how = "markdown") {
    if (!text)
        return null;
    let lines = 1;
    for (let i = text.indexOf("\n"); i >= 0; i = text.indexOf("\n", i + 1))
        lines++;
    if (lines + text.length / LINE_CHARS <= FOLD_LINES)   // (quick: it can't be long, whatever its lines)
        return null;
    const parts = text.split("\n");
    let total = 0;
    for (const p of parts)
        total += lineCost(p.length);
    if (total <= FOLD_LINES)
        return null;
    let used = 0, at = 0, fence = "", partly = false;
    for (const p of parts) {
        const cost = lineCost(p.length);
        if (used + cost > FOLD_SHOWN) {
            if (used < FOLD_SHOWN && how !== "ansi" && !fence) {   // (a long paragraph: as much of it as fits, to a word's end)
                const room = (FOLD_SHOWN - used) * LINE_CHARS;
                const space = p.lastIndexOf(" ", room);
                const cut = space > room / 2 ? space : room;
                used += lineCost(cut);
                at += cut;
                partly = true;
            }
            break;
        }
        used += cost;
        if (how === "markdown")
            fence = fence ? (fenceEnds(p, fence) ? "" : fence) : fenceOf(p);
        at += p.length + 1;
    }
    at = Math.min(at, text.length);
    const shown = text.slice(0, at).replace(/\s+$/, "") + (partly ? " …" : "") + (fence ? "\n" + fence : "");
    return { shown, at, more: Math.max(1, total - used), fence };
}

// A fenced code block's first line (``` or ~~~, at any indentation: in a list item too): its marks, else "". A line of
// ``` with another ` after them is words with code in them, as CommonMark has it (```npm test``` runs the tests)
export function fenceOf(line) {
    const m = /^\s*(`{3,}|~{3,})/.exec(line);
    return m && !(m[1][0] === "`" && line.indexOf("`", m[0].length) >= 0) ? m[1] : "";
}
// Whether a line ends the block those marks began: as many of them, or more, and nothing else
export function fenceEnds(line, marks) {
    const t = line.trim();
    return t.startsWith(marks) && !/[^`~]/.test(t);
}

// A table's rule (|---|:-:|), the line under its head: each cell between its | one or more -, with a : at either end or
// not; the first and the last | as you like
export function tableRule(line) {
    const parts = line.split("|");
    if (parts.length > 1 && !parts[0].trim())
        parts.shift();
    if (parts.length > 1 && !parts[parts.length - 1].trim())
        parts.pop();
    return parts.every((c) => /^:?-+:?$/.test(c.trim()));
}

// Claude's Markdown as the text it shows: the marks that draw it (#, **, `, a link's address, a
// list's marks, a table's bars) left out, code as it is; a paragraph's lines on one line, as the page
// draws them (the source breaks a line anywhere). fence: the marks of a code block it starts in (the
// rest of a text folded in one: foldOf)
const LIST_MARK = /^\s*(?:[-*+]|\d+[.)])\s+(\[[ xX]\]\s+)?/;
const ACROSS = /^\s*([-*_])(\s*\1){2,}\s*$/;   // (a line across)
const QUOTE = /^\s*>\s?/;
export const QUOTES_MAX = 8;   // (quotes in quotes; one deeper is words)
const JOINED_MAX = 20000;   // (a paragraph past that goes on on a line of its own: each is read by patterns)
export function plainOf(md, fence = "", depth = 0) {
    const lines = String(md || "").split("\n"), out = [];
    let block = null, item = false;   // (the words the next line may go on; whether they're a list item's)
    let breaks = false, table = false;
    const close = () => {
        if (block !== null)
            out.push(wordsOf(block));
        block = null;
    };
    for (let i = 0; i < lines.length; i++) {
        const line = lines[i];
        if (fence) {
            const ends = fenceEnds(line, fence);
            out.push(ends ? "" : line);
            if (ends)
                fence = "";
            continue;
        }
        if (depth < QUOTES_MAX && QUOTE.test(line)) {
            const body = [];
            for (; i < lines.length && QUOTE.test(lines[i]); i++)
                body.push(lines[i].replace(QUOTE, ""));
            i--;
            close();
            table = false;
            out.push(plainOf(body.join("\n"), "", depth + 1));
            continue;
        }
        fence = fenceOf(line);
        const rule = !fence && line.includes("|") && tableRule(line);
        if (fence || rule || !line.trim() || ACROSS.test(line)) {
            close();
            table = rule;
            out.push("");
            continue;
        }
        const row = line.includes("|") && (table || /^\s*\|.*\|\s*$/.test(line) || (i + 1 < lines.length && lines[i + 1].includes("|") && tableRule(lines[i + 1])));
        const heading = /^\s{0,3}#{1,6}\s+/.exec(line), mark = heading ? null : LIST_MARK.exec(line);
        table = table && row;
        if (row || heading) {
            close();
            out.push(wordsOf(row ? line.trim().replace(/^\||\|$/g, "").split("|").map((c) => c.trim()).join(" ") : line.slice(heading[0].length)));
            continue;
        }
        if (block !== null && !mark && (!item || /^\s{2}/.test(line)) && block.length < JOINED_MAX)
            block = (!breaks ? block + " " : block.endsWith("\\") ? block.slice(0, -1) + "\r" : block + "\n") + line.trim();
        else {
            close();
            block = mark ? line.slice(mark[0].length).trim() : line.trim();
            item = !!mark;
        }
        breaks = line.endsWith("  ") || line.endsWith("\\");   // (a line break asked for: by a \, a \r in its place for wordsOf)
    }
    close();
    return out.join("\n");
}
// (a line's marks for bold, italics, code, links, struck text left out; code as it is, whatever marks it holds, but its
// lines' ends a space, and without the one space at each end that keeps a backtick of its own apart. Code in two or
// three backticks can hold fewer of them. No pattern looks past the next mark of its own, as the page's: a reply made of
// marks that never end takes no time either)
const CODE = /```(?!`)((?:[^`]|`{1,2}(?!`))+)```(?!`)|``(?!`)((?:[^`]|`(?!`))+)``(?!`)|`([^`]+)`/g;
function wordsOf(line) {
    const code = [];
    return line
        .replace(CODE, (_all, three, two, one) => {
            const said = (three || two || one).replace(/\r/g, "\\ ").replace(/\n/g, " ");
            code.push(said.startsWith(" ") && said.endsWith(" ") && said.trim() ? said.slice(1, -1) : said);
            return "\u0001";
        })
        .replace(/!?\[([^\][]*)\]\((?:[^()]|\([^()]*\))*\)/g, "$1")
        .replace(/<(https?:[^>\s]+)>/g, "$1")
        .replace(/\*\*(\S(?:(?:(?!\*\*)[\s\S])*?\S)?)\*\*/g, "$1")
        .replace(/__(\S(?:(?:(?!__)[\s\S])*?\S)?)__/g, "$1")
        .replace(/~~(\S(?:(?:(?!~~)[\s\S])*?\S)?)~~/g, "$1")
        .replace(/(^|[^\w*])\*(?=[^\s*])([^*]*?[^\s*])\*(?![\w*])/g, "$1$2")
        .replace(/(^|\W)_(?=[^\s_])([^_]*?[^\s_])_(?!\w)/g, "$1$2")
        .replace(/\r/g, "\n")
        .replace(/\u0001/g, () => (code.length ? code.shift() : ""));
}

const ANSI = /\x1b\[[0-9;?]*[ -/]*[@-~]|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|\x1b[@-Z\\-_]/g;
function noAnsi(text) {
    return String(text || "").replace(ANSI, "");
}

// Your message as shown: each picture as [Image #1], [Image #2]… (shared/pane.ts numberedPictures,
// ChatPane shownText); a shell command without its ! (also a bookmark's text: bookmarks.mjs)
export function yoursShown(it) {
    // (the fields it reads: lowOf's sameText compares them, keep the two in step)
    const text = it.text || "";
    if (it.command && it.command.shell)
        return text.replace(/^!\s*/, "");
    const seen = new Map();
    return text.replace(/\[Image: (\/[^\]\n]+)\]/g, (_all, p) => {
        if (!seen.has(p))
            seen.set(p, seen.size + 1);
        return `[Image #${seen.get(p)}]`;
    });
}

// A question or a plan Claude asked, once you answered it: shown as Claude's on both tabs (shared/pane.ts
// askedShows); a call you denied with a note shows on the Chat tab too
function askedShown(it) {
    // (the fields it reads: lowOf's sameText compares them, keep the two in step)
    const a = it.asked;
    return !!a && (!!a.questions || a.plan !== undefined) && a.state !== "open" && a.state !== "failed" && a.state !== "denied";
}

// What a tab shows of an item, as text: [what shows as it is, what shows only once it's opened or
// unfolded]. Chat leaves out Claude's tool calls (but a question or a plan you answered, and a call
// you denied with a note); Steps has them, a call's line and what came of it, then what it ran and
// got (its change, for an edit), which show once it's opened. A long text: its first part, then the
// rest (foldOf)
export function findParts(it, steps) {
    // (the fields it reads, kind by kind: lowOf's sameText compares them, keep the two in step)
    switch (it.kind) {
    case "you": {
        const text = yoursShown(it);
        const out = it.command && it.command.output ? noAnsi(it.command.output) : "";
        const f = foldOf(text, "plain");
        const fo = out ? foldOf(it.command.output, "ansi") : null;
        const outShown = fo ? noAnsi(fo.shown) : out;
        return f ? [f.shown, text.slice(f.at) + (out ? "\n" + out : "")]
                 : [text + (outShown ? "\n" + outShown : ""), fo ? noAnsi(it.command.output.slice(fo.at)) : ""];
    }
    case "claude": {
        const f = foldOf(it.text || "");
        return f ? [plainOf(f.shown), plainOf((it.text || "").slice(f.at), f.fence)] : [plainOf(it.text), ""];
    }
    case "note":
    case "made":   // (what a step made, on both tabs: its name, or Plan: and its title)
        return [it.text || "", ""];
    case "tool": {
        if (askedShown(it)) {
            const a = it.asked;
            if (a.questions)
                return [a.questions.map((q) => (q.header ? q.header + " " : "") + q.question).join("\n"),
                        a.questions.map((q) => q.options.map((o) => o.label + (o.description ? " " + o.description : "")).join("\n")).join("\n")];
            return ["Plan " + (a.title || ""), plainOf(a.plan || "")];
        }
        if (!steps && !(it.asked && it.asked.state === "denied"))
            return ["", ""];
        const name = it.name || "", line = it.line || "";
        const args = name && line.startsWith(name + ": ") ? line.slice(name.length + 2) : "";
        const head = (args ? name + "  " + args : line) + (it.summary ? "\n" + it.summary : "");
        if (!steps)
            return [head, ""];
        const diff = it.diff && it.diff.length && it.status !== "error" ? it.diff.join("\n") : "";
        return [head, diff || [it.input || "", it.output || ""].filter(Boolean).join("\n")];
    }
    }
    return ["", ""];
}

// Low case, each character where it was: İ, whose low case is two characters, stays as it is, else every match after one
// would be marked beside its place
export function lowCase(text) {
    const low = text.toLowerCase();
    if (low.length === text.length)
        return low;
    let out = "";
    for (const c of text) {
        const l = c.toLowerCase();
        out += l.length === c.length ? l : c;
    }
    return out;
}

// Each item's text, low case, as last searched (by its key). Each read of the chat brings new objects:
// one whose text is what it was is the same one (sameText: the fields findParts, yoursShown and
// askedShown read, compared), so a search open while the chat is read again and again (Claude
// working, 2000 items after a bookmark further back) makes only the changed ones again, not every
// item at each read
const lowered = new Map();
function sameList(a, b) {
    if (a === b)
        return true;
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length)
        return false;
    for (let i = 0; i < a.length; i++)
        if (a[i] !== b[i])
            return false;
    return true;
}
function sameText(a, b) {
    if (a === b)
        return true;
    if (a.kind !== b.kind || a.text !== b.text)
        return false;
    if (a.kind === "you") {
        const x = a.command || {}, y = b.command || {};
        return !!x.shell === !!y.shell && (x.output || "") === (y.output || "");
    }
    if (a.kind !== "tool")
        return true;
    return a.line === b.line && a.name === b.name && a.summary === b.summary && a.status === b.status
        && a.input === b.input && a.output === b.output && sameList(a.diff, b.diff)
        && (a.asked === b.asked || JSON.stringify(a.asked) === JSON.stringify(b.asked));
}
export function lowOf(it, steps) {
    const key = String(it.key) + (steps ? "\u0001s" : "\u0001c");
    const was = lowered.get(key);
    if (was && sameText(was.it, it)) {
        was.it = it;   // (the next look: at once)
        return was;
    }
    const [shown, rest] = findParts(it, steps);
    const found = { it, low: lowCase(shown + "\u0000" + rest), cut: shown.length };
    lowered.delete(key);   // (the newest last: the oldest go first)
    lowered.set(key, found);
    if (lowered.size > 6000)   // (another chat's, long gone)
        lowered.delete(lowered.keys().next().value);
    return found;
}

// The matches of query in what the tab shows of items (case doesn't count), in their order:
// {key, n: the nth in that item, hidden: in what shows only once it's opened or unfolded}. A slice
// at a time: from (the item to go on from), budget (ms, then it stops at an item's end), hits (the
// ones so far); next: where to go on, -1 once all are searched
export function findIn(items, query, steps, from = 0, budget = Infinity, hits = []) {
    const q = lowCase(String(query || ""));
    if (!q)
        return { hits: [], next: -1 };
    const start = Date.now();
    for (let i = from; i < items.length; i++) {
        if (budget !== Infinity && i > from && (i - from) % 8 === 0 && Date.now() - start >= budget)
            return { hits, next: i };
        const { low, cut } = lowOf(items[i], steps);
        let n = 0;
        for (let at = low.indexOf(q); at >= 0; at = low.indexOf(q, at + q.length))
            hits.push({ key: String(items[i].key), n: n++, hidden: at > cut });
    }
    return { hits, next: -1 };
}

// The count's words in the find bar: "No matches", "12 matches" (before you go to one), "3 of 12";
// searching: what it found so far, "…"
export function findCount(total, at, done) {
    if (!done)
        return total ? `${total}…` : "…";
    if (!total)
        return "No matches";
    return at >= 0 ? `${at + 1} of ${total}` : total === 1 ? "1 match" : `${total} matches`;
}

// The match to go to from where you read: the first one in an item at or below the first item in
// view (Enter, ↓), or the last one in an item at or above the last in view (Shift+Enter, ↑); then
// one after another, round. at: the one gone to (-1: none yet); order: the keys in the list's order
export function findStep(hits, at, back, view) {
    if (!hits.length)
        return -1;
    if (at >= 0 && at < hits.length)
        return (at + (back ? hits.length - 1 : 1)) % hits.length;
    const index = (key) => (view.order.has(key) ? view.order.get(key) : -1);
    if (!back) {
        const i = hits.findIndex((h) => index(h.key) >= view.first);
        return i >= 0 ? i : 0;
    }
    for (let i = hits.length - 1; i >= 0; i--)
        if (index(hits[i].key) <= view.last)
            return i;
    return hits.length - 1;
}

// Where the nth match of query is in a shown text (case doesn't count): [start, end], or null when it
// shows fewer (it's in what's folded, or shown another way)
export function nthIn(text, query, n) {
    const low = lowCase(String(text || "")), q = lowCase(String(query || ""));
    if (!q)
        return null;
    let k = 0;
    for (let at = low.indexOf(q); at >= 0; at = low.indexOf(q, at + q.length), k++)
        if (k === n)
            return [at, at + q.length];
    return null;
}

// Every match of query in a shown text: [[start, end]…] (at most max)
export function allIn(text, query, max = 500) {
    const low = lowCase(String(text || "")), q = lowCase(String(query || ""));
    const out = [];
    if (!q)
        return out;
    for (let at = low.indexOf(q); at >= 0 && out.length < max; at = low.indexOf(q, at + q.length))
        out.push([at, at + q.length]);
    return out;
}
