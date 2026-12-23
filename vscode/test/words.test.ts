// The words of a client that isn't VS Code. The shared pages name VS Code only as a program the app hands to (a
// chat to VS Code's Claude Code panel, a comparison to its changes view…); where VS Code names itself as where you
// are, or what only it has (its status bar, editor tabs, terminals, Command Palette, a command by its palette title),
// the page takes words(shell) (vscode/webview/util/words.ts) and the core wordsFor(host) (core/src/clientWords.ts).
// (That Talpy Chat's page never loads env.ts, which webview/util/shell.ts is there for, dialogs.test.ts checks.)

import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { createRequire } from "node:module";
import * as path from "node:path";
import { test } from "node:test";
import { keyText, withKey } from "../vendor/keys.mjs";
import { fill, fillAgent, words, type WordKey } from "../webview/util/words";

const repo = path.resolve(__dirname, "..", "..", "..");

// What only VS Code has, as a text names it: VS Code itself, its editor tabs, its terminals ("this window's
// terminals", "a terminal of this window"), its Command Palette, its status bar, a command by its palette title
// ("Talpy Den: …", quoted)
const VSCODE_ONLY = /VS\s+Code|editor tab|this window's terminal|a terminal of this window|Command Palette|status bar|[“"'‘]Talpy Den: |Explorer|drop with Shift|on the tab too/i;

// What a text of these files may say all the same, each with why: a program the app hands to or tells of, a command
// the app has by the same title, or VS Code's own branch of a text that has the app's beside it (by its words in
// that file; each one found is taken out of the text, and what's left mustn't name any of VSCODE_ONLY; one with "="
// before it is the whole text)
const ALLOWED: Record<string, string[]> = {
  "core/src/actions.ts": [
    "nor in VS Code's Claude Code extension", // (where claude was looked for: the program's extension, its own claude)
    "and in VS Code's Claude Code extension", // (the same, as a Check Again that found nothing says it, in the agents' words)
    "a terminal of a VS Code window connected to", // (a host's chat in VS Code's terminal there: the program it runs in)
    "Open in VS Code", // (a host's chat in VS Code's Claude Code panel, handed to VS Code connected to it)
    "In VS Code", // (New Chat…'s Claude Code chat tab: VS Code's panel)
    "in VS Code, in a folder you pick", // (the app's: VS Code's panel, through jump.py)
    "A Claude Code chat tab in VS Code", // (the same, its folder)
    "Claude Code's chat tab in VS Code", // (the same, in the app's New Chat dialog)
    "The folder VS Code opens it in",
    "Couldn't open a new chat in VS Code",
    // (the command, by the title and category the app's command menu shows it under too: it has every command of
    // VS Code's palette)
    "Run “Talpy Den: Toggle Demo Data” to go back",
    // (VS Code only: said of the SSH host the window is connected to, Remote-SSH; the app is connected to none)
    "Turn off “Talpy Den: Include Current Remote”",
  ],
  "core/src/chatPanes.ts": [
    "its chat's VS Code link", // (a chat in VS Code's Claude Code panel: its link)
    "it was last open in VS Code's Claude panel", // (a chat that isn't open, last open there: a held reply asks first)
    "its chat is open in VS Code's Claude panel", // (a chat open there, which takes no message from outside: a held reply can't go)
    "Open in VS Code", // (a host's chat's changes, handed to VS Code connected to it, as actions.ts's chat)
  ],
  "core/src/shared/model.ts": [
    "nor in VS Code's Claude Code extension", // (where claude was looked for, as actions.ts says)
    "they open in a terminal or in VS Code", // (where else such a host's chats open: VS Code's panel)
    "in a VS Code window connected to", // (the reopen hint: VS Code's panel, a window of it connected to the host)
    "in the VS Code window that has the chat's folder",
    "VS Code isn't installed on this computer", // (the app's: VS Code's panel isn't there)
    "VS Code's changes view", // (a chat's changes, handed to VS Code)
    // (the reopen hint's VS Code branch: the app's names its toolbar's … menu and command menu, claudeCodeReopenHint)
    "“Talpy Den: Default Claude Account…” (or the link in the hover of Talpy Den's status bar item)",
    // (where a chat opens, its row's and its menu's: VS Code's panel, or a window of it connected to the host; openHint)
    "Reopen this chat in a Claude Code panel (VS Code connected to",
    "Show this conversation in VS Code (connected to",
    "Open this conversation in VS Code",
    // (accountRuns' VS Code branch: which Claude runs on an account in VS Code's window, the app's naming plain claude
    // alone; clientWords.ts's CLIENT_WORDS.vscode.claude, which a page can't import)
    "=VS Code's Claude",
  ],
  // (a chat's menu, VS Code's branch alone (client "vscode": Open In ▸ Side Bar and Editor Tab with Talpy Chat in the
  // side bar, else Talpy Chat, in a tab); the app's chats have windows and tiles)
  "core/src/shared/chatMenu.ts": ["Editor Tab", "an editor tab of its own, so", "If it's in an editor tab", "its changes, in an editor tab."],
  // (a comment in the status-line script it writes, not a page's text: the command is the same in both clients)
  "core/src/statusline.ts": ['Remove it with "Talpy Den: Remove the'],
  // (the command, as the app's command menu shows it too)
  "vscode/webview/components/AskBox.tsx": ["“Talpy Den: Answer Permission Prompts from Talpy Den…”"],
  "vscode/webview/components/Messages.tsx": ["run “Talpy Den: Toggle Demo Data” to go back"],
  // (the app's New Chat dialog: where its Claude Code opens, VS Code's panel)
  "vscode/webview/util/newChat.ts": ["Claude Code's chat tab in VS Code"],
  // (the app's command menu, by VS Code's words for its own: the gear menu's Command Palette..., with its key)
  "vscode/webview/components/AppToolbar.tsx": ["=Command Palette..."],
  "core/src/shared/pane.ts": [
    "=VS Code", // (terminalApp === "VS Code": the terminal a chat runs in, by its name)
    "VS Code terminal", // (the tag of a chat in VS Code's terminal)
    "It runs in a Claude Code panel in VS Code",
    "It runs in a terminal of VS Code",
  ],
  "vscode/webview/chat/ChatView.tsx": ["In VS Code's diff editor", // (a file's change, handed to VS Code: jump.py --open-comparison in the app)
    "Open All in VS Code", "in VS Code's changes view", // (the Review tab's every file at once, handed to VS Code as a file's Diff)
    "In a VS Code window connected to the chat's SSH host or container", // (a host's chat: its Diff and Open All, there)
    "VS Code's Claude panel can"], // (Go On in Talpy Chat: a chat last open in VS Code's Claude Code panel opens there again)
  "vscode/webview/components/App.tsx": ["with Claude in VS Code"], // (where chats come from: VS Code's Claude)
  "vscode/webview/components/PeekPanel.tsx": ["VS Code's changes view"],
  // (the app's settings page: the program whose theme the app's colours are, its theme and its default)
  "vscode/webview/util/settingsPage.ts": [", your VS Code theme", ", VS Code's default"],
  // (its Accounts section: the other programs that leave a hidden account out too, as clientWords.ts's hiddenFrom says
  // them for the app)
  "vscode/webview/util/accountsPage.ts": ["(in VS Code, the Plasma widget and GNOME too)",
    "nor in VS Code's Claude Code extension"], // (where claude was looked for, as actions.ts says)
};

// The files scanned, by their path in the repository: the pages (vscode/webview), and the core's own files and its
// shared ones (the words the pages show), the two files of words aside
const WORD_FILES = new Set(["vscode/webview/util/words.ts", "core/src/clientWords.ts"]);
function scanned(): string[] {
  const files: string[] = [];
  const walk = (dir: string, deep: boolean, ext: RegExp) => {
    for (const name of readdirSync(path.join(repo, dir))) {
      const rel = `${dir}/${name}`;
      if (statSync(path.join(repo, rel)).isDirectory()) {
        if (deep) walk(rel, deep, ext);
      } else if (ext.test(name) && !WORD_FILES.has(rel)) files.push(rel);
    }
  };
  walk("vscode/webview", true, /\.tsx?$/);
  walk("core/src", false, /\.ts$/);
  walk("core/src/shared", false, /\.ts$/);
  return files;
}

// Each text of a file that names what only VS Code has: its strings, its template literals' parts and its JSX text
// (not its comments), by TypeScript's own parser
function vsCodeTexts(file: string): string[] {
  const ts = createRequire(__filename)("typescript") as typeof import("typescript"); // (not bundled into this test)
  const source = ts.createSourceFile(file, readFileSync(path.join(repo, file), "utf8"), ts.ScriptTarget.Latest, true,
    file.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const texts: string[] = [];
  const visit = (node: import("typescript").Node) => {
    if ((ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node) || ts.isTemplateHead(node) || ts.isTemplateMiddle(node)
      || ts.isTemplateTail(node) || ts.isJsxText(node)) && VSCODE_ONLY.test(node.text))
      texts.push(node.text.replace(/\s+/g, " ").trim());
    ts.forEachChild(node, visit);
  };
  visit(source);
  return texts;
}

test("every \"VS Code\" (and what only VS Code has) in the UI and in core's shared text is a program's name or one of words()", () => {
  const files = scanned();
  assert.ok(files.includes("vscode/webview/components/Header.tsx") && files.includes("core/src/accountSwitch.ts")
    && files.includes("core/src/shared/model.ts") && !files.includes("core/src/clientWords.ts"), "(the scan finds them)");
  const used = new Set<string>();
  const named: string[] = [];
  for (const file of files)
    for (const text of vsCodeTexts(file)) {
      let rest = text;
      for (const phrase of ALLOWED[file] ?? []) {
        const exact = phrase.startsWith("=");
        if (exact ? text !== phrase.slice(1) : !text.includes(phrase)) continue;
        rest = exact ? "" : rest.split(phrase).join(" ");
        used.add(`${file}: ${phrase}`);
      }
      if (VSCODE_ONLY.test(rest)) named.push(`${file}: ${text}`);
    }
  assert.deepEqual(named, [], "a word of words() or wordsFor(), or a program's name listed in ALLOWED");
  const stale = Object.entries(ALLOWED).flatMap(([file, phrases]) => phrases.map((p) => `${file}: ${p}`)).filter((p) => !used.has(p));
  assert.deepEqual(stale, [], "each one listed is still said");
});

test("the UI's VS Code words are today's", () => {
  assert.deepEqual(words("vscode"), {
    settingsTitle: "Settings\nTalpy Den's settings, in VS Code's Settings editor.",
    thisWindow: "this VS Code window",
    defaultTip: "The default account: listed first, its usage is in the status bar, and VS Code's Claude and plain claude run on it.",
    defaultChange: " Change it with Claude Accounts → Make Default, or with the link in the hover of Talpy Den's item in the status bar.",
    defaultChangeHost: " Change it with Claude Accounts → Make Default, or with the link in the hover of Talpy Den's item in the status bar (in a VS Code window connected to {host}).",
    memoryOnHost: "Open it from a VS Code window connected to {host}.",
    editHere: "opens in an editor tab",
    editOnHost: "opens in an editor tab",
    typedIn: "In one of this window's terminals, or in tmux, it's typed in for you.",
    interruptWhere: "where it runs in a terminal of this window, or in tmux",
    openPicture: "In VS Code's image viewer",
    openVideo: "In your video player",
    videoSound: "VS Code plays most videos without their sound: Open plays it in your video player.",
    openPlan: "In VS Code's editor",
    dropFiles: "Drop files from VS Code's Explorer (hold Shift) to name them; pictures can come from anywhere",
    keysNote: "Each is a command, “Talpy Chat: …”: pick other keys for them in Keyboard Shortcuts.",
    newChatPlaceholder: "What should Claude do? (Enter starts the chat, Shift+Enter: new line; Ctrl+V or drop with Shift: a picture or a file too)",
    replyPlaceholder: "Reply to Claude… (Enter sends, Shift+Enter: new line; Ctrl+V or drop with Shift: a picture or a file too; ?: the keys)",
    attachTip: "Attach files: a picture goes in as one, another file is named for Claude to read. You can drop them on the tab too (hold Shift from the Explorer).",
    agentReplyPlaceholder: "Reply to {agent}… (Enter sends, Shift+Enter: new line; Ctrl+V or drop with Shift: a picture or a file too; ?: the keys)",
    agentReplyPlaceholderFiles: "Reply to {agent}… (Enter sends, Shift+Enter: new line; drop with Shift: a file too; ?: the keys)",
    agentAttachTip: "Attach files: a picture goes in as one, another file is named for {agent} to read. You can drop them on the tab too (hold Shift from the Explorer).",
    agentAttachTipFiles: "Attach files: each is named in your message for {agent} to read. You can drop them on the tab too (hold Shift from the Explorer).",
  } satisfies Record<WordKey, string>);
  assert.equal(fillAgent(words("vscode").agentAttachTipFiles, "Gemini CLI"),
               "Attach files: each is named in your message for Gemini CLI to read. You can drop them on the tab too (hold Shift from the Explorer).");
  assert.equal(fill(words("vscode").memoryOnHost, "lab"), "Open it from a VS Code window connected to lab.");
});

// (the app's words name VS Code only as the program a file is handed to: a host's memory or plan, or a plan of
// this computer's when the settings open plans there)
const HANDED: Partial<Record<WordKey, string>> = {
  memoryOnHost: "Click to open it in VS Code, connected to {host}.",
  editHere: "opens in your text editor (VS Code, if the settings open plans there)",
  editOnHost: "opens in VS Code, connected to {host}",
};
test("the app's UI words never name VS Code as where you are, nor what only VS Code has", () => {
  const app = words("app");
  assert.deepEqual(Object.keys(app).sort(), Object.keys(words("vscode")).sort(), "a word for each of VS Code's");
  for (const [key, word] of Object.entries(app))
    assert.ok(!VSCODE_ONLY.test(word) || HANDED[key as WordKey] === word, `${key}: ${word}`);
  assert.equal(fill(app.memoryOnHost, "lab"), "Click to open it in VS Code, connected to lab.");
  assert.deepEqual([app.typedIn, app.interruptWhere, app.defaultTip + app.defaultChange],
    ["In tmux, it's typed in for you.", "where it runs in tmux", "The default account: listed first, and plain claude runs on it. Change it with Claude Accounts → Make Default."]);
  // (a drop from a file manager needs no Shift, and the app has no Explorer, no tab)
  assert.deepEqual([app.newChatPlaceholder, app.replyPlaceholder, app.attachTip], [
    "What should Claude do? (Enter starts the chat, Shift+Enter: new line; Ctrl+V or drop: a picture or a file too)",
    "Reply to Claude… (Enter sends, Shift+Enter: new line; Ctrl+V or drop: a picture or a file too; ?: the keys)",
    "Attach files: a picture goes in as one, another file is named for Claude to read. You can drop them on the chat too.",
  ]);
  assert.deepEqual([app.agentReplyPlaceholder, app.agentReplyPlaceholderFiles, app.agentAttachTip, app.agentAttachTipFiles], [
    "Reply to {agent}… (Enter sends, Shift+Enter: new line; Ctrl+V or drop: a picture or a file too; ?: the keys)",
    "Reply to {agent}… (Enter sends, Shift+Enter: new line; drop: a file too; ?: the keys)",
    "Attach files: a picture goes in as one, another file is named for {agent} to read. You can drop them on the chat too.",
    "Attach files: each is named in your message for {agent} to read. You can drop them on the chat too.",
  ]);
});

// (each key's app key is Plasma's, keys.test.ts; a Mac's Cmd is VS Code's alone)
test("a key's text for the app is its app key, Plasma's", () => {
  assert.equal(keyText("sendNow", "app"), keyText("sendNow", "plasma"));
  assert.equal(keyText("sendNow", "app", true), "Ctrl+Enter");
  assert.equal(withKey("Send Now", "sendNow", "app"), "Send Now (Ctrl+Enter)");
  assert.equal(withKey("Send Now", "sendNow", "vscode", true), "Send Now (Cmd+Enter)");
});
