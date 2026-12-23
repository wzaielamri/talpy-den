// Talpy Chat's keys, in Plasma (ChatPane.qml), VS Code (its chat tab) and the
// app (Talpy Den's own windows, the same chat page): one table for the ? list
// (KeysHelp.qml, chat.tsx KeysHelp) and the tooltips that name a key. Where
// Claude's terminal has a key for the same thing, it's that one. plasma /
// vscode / app: the key there ("": none; VS Code: the default of its
// talpyDen.chat.* command, which anyone can change in Keyboard Shortcuts; on a
// Mac, Cmd for Ctrl, but for Ctrl+Alt+Shift+Q; the app: Plasma's, and three of its own, the command
// menu's, the settings' and the dashboard window's views', on keys neither
// Plasma nor VS Code's table takes); commands:
// [command, its default keybinding] (package.json has them, a test checks it;
// the app's page takes these keys itself: bindingMatches). No translations:
// Plasma reads the words through its own i18n, by id (KeysHelp.qml).

export const KEY_GROUPS = ["Sending", "Answering", "Reading", "Moving around", "Help"];

const VS = "talpyDen.chat.";

export const KEYS = [
    { id: "send", group: "Sending", plasma: "Enter", vscode: "Enter", app: "Enter",
      what: "Send (Shift+Enter: a new line; again in the empty box: the message waiting goes now)" },
    { id: "sendNow", group: "Sending", plasma: "Ctrl+Enter", vscode: "Ctrl+Enter", app: "Ctrl+Enter", commands: [[VS + "sendNow", "ctrl+enter"]],
      what: "Send now: while Claude works, it goes without the 5 s wait (in an empty box: the message waiting)" },
    { id: "sendLater", group: "Sending", plasma: "Alt+Enter", vscode: "Alt+Enter", app: "Alt+Enter", commands: [[VS + "sendWhenTurnEnds", "alt+enter"]],
      what: "Send when this turn ends" },
    { id: "sendBackground", group: "Sending", plasma: "Ctrl+Shift+Enter", vscode: "Ctrl+Shift+Enter", app: "Ctrl+Shift+Enter",
      commands: [[VS + "sendInBackground", "ctrl+shift+enter"]],
      what: "Send, go on in the background (a terminal that takes no text)" },
    { id: "clear", group: "Sending", plasma: "Ctrl+L", vscode: "Ctrl+L", app: "Ctrl+L", commands: [[VS + "clear", "ctrl+l"]],
      what: "Clear the box (Ctrl+Z brings it back)" },
    { id: "history", group: "Sending", plasma: "↑ / ↓", vscode: "↑ / ↓", app: "↑ / ↓",
      what: "Your earlier messages (↑ in an empty box: a waiting one back first)" },
    { id: "complete", group: "Sending", plasma: "Tab or →", vscode: "Tab or →", app: "Tab or →", what: "The grey rest of your usual reply" },
    { id: "offers", group: "Sending", plasma: "↑ ↓ Tab Enter", vscode: "↑ ↓ Tab Enter", app: "↑ ↓ Tab Enter", what: "In the / and @ list: move, take one" },
    { id: "paste", group: "Sending", plasma: "Ctrl+V", vscode: "Ctrl+V", app: "Ctrl+V", what: "A picture from the clipboard" },

    { id: "chips", group: "Answering", plasma: "Alt+1 … Alt+4", vscode: "Alt+1 … Alt+4", app: "Alt+1 … Alt+4",
      commands: [1, 2, 3, 4].map((n) => [VS + "reply" + n, "alt+" + n]),
      what: "A suggested reply (with Shift: in the box first)" },
    { id: "allow", group: "Answering", plasma: "Alt+Y", vscode: "Alt+Y", app: "Alt+Y", commands: [[VS + "allow", "alt+y"]],
      what: "Allow once (a plan: Approve; questions: Send answers)" },
    { id: "always", group: "Answering", plasma: "Alt+A", vscode: "Alt+A", app: "Alt+A", commands: [[VS + "alwaysAllow", "alt+a"]],
      what: "Always allow (a plan: Approve, accept edits)" },
    { id: "deny", group: "Answering", plasma: "Alt+N", vscode: "Alt+N", app: "Alt+N", commands: [[VS + "deny", "alt+n"]],
      what: "Deny…, with a note (a plan: Keep planning…; questions: Decline…)" },

    { id: "page", group: "Reading", plasma: "PageUp / PageDown", vscode: "PageUp / PageDown", app: "PageUp / PageDown", what: "Scroll a page, from the box too" },
    { id: "prompts", group: "Reading", plasma: "Ctrl+↑ / Ctrl+↓", vscode: "Ctrl+↑ / Ctrl+↓", app: "Ctrl+↑ / Ctrl+↓",
      commands: [[VS + "previousPrompt", "ctrl+up"], [VS + "nextPrompt", "ctrl+down"]],
      what: "Your previous / next message (past the last: the end)" },
    { id: "bookmark", group: "Reading", plasma: "Ctrl+D", vscode: "Ctrl+D", app: "Ctrl+D", commands: [[VS + "toggleBookmark", "ctrl+d"]],
      what: "Bookmark the message under the pointer (else Claude's last reply, or the message at the top of what you read); again: the bookmark goes" },
    { id: "bookmarks", group: "Reading", plasma: "Ctrl+Shift+B", vscode: "Ctrl+Shift+B", app: "Ctrl+Shift+B", commands: [[VS + "bookmarks", "ctrl+shift+b"]],
      what: "This chat's bookmarks, on the side: a click goes to one (again: hides them)" },
    { id: "bookmarkSteps", group: "Reading", plasma: "Alt+↑ / Alt+↓", vscode: "Alt+↑ / Alt+↓", app: "Alt+↑ / Alt+↓",
      commands: [[VS + "previousBookmark", "alt+up"], [VS + "nextBookmark", "alt+down"]],
      what: "The bookmark before / after what you read (past the last: the end)" },
    { id: "find", group: "Reading", plasma: "Ctrl+F", vscode: "Ctrl+F", app: "Ctrl+F", commands: [[VS + "find", "ctrl+f"]],
      what: "Search the chat (Enter or F3: the next match; Shift+Enter or Shift+F3: the one before; Esc closes it)" },
    { id: "fold", group: "Reading", plasma: "Ctrl+O", vscode: "Ctrl+O", app: "Ctrl+O", commands: [[VS + "foldAll", "ctrl+o"]],
      what: "Unfold every long message, reply and output, and your answered questions and plans (again: folds them back)" },
    { id: "tabs", group: "Reading", plasma: "Ctrl+1 / Ctrl+2 / Ctrl+3", vscode: "Ctrl+1 / Ctrl+2 / Ctrl+3", app: "Ctrl+1 / Ctrl+2 / Ctrl+3",
      commands: [[VS + "showChat", "ctrl+1"], [VS + "showSteps", "ctrl+2"], [VS + "showReview", "ctrl+3"]],
      what: "The Chat, Steps and Review tabs" },
    { id: "tasks", group: "Reading", plasma: "Ctrl+T", vscode: "Ctrl+T", app: "Ctrl+T", commands: [[VS + "toggleTasks", "ctrl+t"]],
      what: "Show or hide the chat's tasks" },
    { id: "copyLast", group: "Reading", plasma: "Ctrl+Shift+C", vscode: "Ctrl+Shift+C", app: "Ctrl+Shift+C", commands: [[VS + "copyLastReply", "ctrl+shift+c"]],
      what: "Copy Claude's last reply, as Markdown" },
    { id: "copy", group: "Reading", plasma: "Ctrl+C", vscode: "Ctrl+C", app: "Ctrl+C", what: "Copy what you selected" },
    { id: "zoom", group: "Reading", plasma: "Ctrl+= / Ctrl+- / Ctrl+0", vscode: "Ctrl+wheel", app: "Ctrl+= / Ctrl+- / Ctrl+0", what: "Text size" },

    { id: "chats", group: "Moving around", plasma: "Ctrl+Tab / Ctrl+Shift+Tab", vscode: "", app: "Ctrl+Tab / Ctrl+Shift+Tab",
      what: "Your other Talpy Chat windows, the last one first" },
    { id: "openWindow", group: "Moving around", plasma: "Ctrl+Shift+O", vscode: "Ctrl+Shift+O", app: "Ctrl+Shift+O", commands: [[VS + "openWindow", "ctrl+shift+o"]],
      what: "Open its window (a background chat: in a terminal)" },
    { id: "close", group: "Moving around", plasma: "Ctrl+W", vscode: "Ctrl+W", app: "Ctrl+W", what: "Close it" },
    { id: "needsYou", group: "Moving around", plasma: "", vscode: "Ctrl+Alt+Shift+Q", app: "",
      commands: [["talpyDen.talpyChatNeedsYou", "ctrl+alt+shift+q"]],
      what: "Talpy Chat with the chat that needs you, from anywhere (again: the next one)" },
    { id: "commands", group: "Moving around", plasma: "", vscode: "", app: "Ctrl+Shift+P",
      what: "Talpy Den's and Talpy Chat's commands, by name" },
    { id: "settings", group: "Moving around", plasma: "", vscode: "", app: "Ctrl+,", what: "Talpy Den's settings" },
    // (the app's dashboard window: Find a Chat, the title bar's search box; VS Code's Quick Open key, its command centre's)
    { id: "findChat", group: "Moving around", plasma: "", vscode: "", app: "Ctrl+P", what: "Find a chat, a project folder, a plan or a memory (the dashboard's window)" },
    // (the app's dashboard window: the dashboard, the dashboard beside the chat area, the chat area, in turn; VS
    // Code's Toggle Primary Side Bar Visibility's key)
    { id: "area", group: "Moving around", plasma: "", vscode: "", app: "Ctrl+B", what: "Dashboard, both, chat area (the dashboard's window)" },

    { id: "help", group: "Help", plasma: "?", vscode: "?", app: "?", what: "These keys (in an empty box)" },
    { id: "escape", group: "Help", plasma: "Esc", vscode: "Esc", app: "Esc",
      what: "Closes what's open first: a menu, the big picture, the / and @ list, the find bar, the bookmarks, these keys, the grey completion; then, in an empty box while Claude works, Stop" },
];

export function keyOf(id) {
    return KEYS.find((k) => k.id === id) || null;
}

// The key of id in where ("plasma" | "vscode" | "app"); a Mac's VS Code: Cmd for Ctrl
export function keyText(id, where, mac = false) {
    const k = keyOf(id);
    const text = k ? k[where] || "" : "";
    return mac && where === "vscode" ? text.replace(/Ctrl\+/g, "Cmd+") : text;
}

// Whether a keydown (a page's KeyboardEvent: its key, code and modifiers) is
// binding, a command's default keybinding as package.json writes it
// ("ctrl+shift+enter", "alt+1", "ctrl+up"; the app's own window keys too:
// "ctrl+tab", "ctrl+w"): its modifiers exactly (a Mac's: Cmd for Ctrl), a
// letter as the layout types it (by its key where the layout isn't Latin), a
// digit by its key (Alt+1 on any layout), the app's settings key's comma as
// typed ("ctrl+,")
const NAMED = { enter: ["Enter"], up: ["ArrowUp"], down: ["ArrowDown"], tab: ["Tab"], ",": [","] };
export function bindingMatches(binding, e, mac = false) {
    const parts = binding.split("+");
    const key = parts[parts.length - 1];
    const ctrl = mac ? e.metaKey : e.ctrlKey;
    const other = mac ? e.ctrlKey : e.metaKey;
    if (!!ctrl !== parts.includes("ctrl") || !!e.shiftKey !== parts.includes("shift") || !!e.altKey !== parts.includes("alt") || other)
        return false;
    if (/^[a-z]$/.test(key)) {
        const typed = /^[a-z]$/i.test(e.key) ? e.key.toLowerCase() : /^Key[A-Z]$/.test(e.code || "") ? e.code.slice(3).toLowerCase() : "";
        return typed === key;
    }
    if (/^[0-9]$/.test(key))
        return e.code === "Digit" + key;
    return (NAMED[key] || []).includes(e.key);
}

// The keys of id in where as bindings, as bindingMatches takes them: "Ctrl+Tab
// / Ctrl+Shift+Tab" is ["ctrl+tab", "ctrl+shift+tab"] (the app's window keys,
// from the same column the ? list shows)
export function bindingsOf(id, where) {
    const text = keyText(id, where);
    return text ? text.split(" / ").map((k) => k.trim().toLowerCase()) : [];
}

// A tooltip that names its key: "Send now (Ctrl+Enter)"
export function withKey(title, id, where, mac = false) {
    const key = keyText(id, where, mac);
    return key ? `${title} (${key})` : title;
}

// Esc does the nearest thing first, one thing a press: what's open closes, in
// this order; only then, in an empty box while Stop shows (and isn't already
// on its way), it stops Claude. open: {menu, big, list, find, bookmarks,
// help, ghost, stop}, each true when there's that to close (stop: Stop can be
// pressed now)
export const ESC_ORDER = ["menu", "big", "list", "find", "bookmarks", "help", "ghost", "stop"];
export function escTarget(open) {
    return ESC_ORDER.find((what) => !!(open && open[what])) || "";
}
