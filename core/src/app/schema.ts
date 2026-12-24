// One schema for every setting Talpy Den has: what each is, its default, bounds and words, so the settings page, the
// settings file's reading and the tests agree. The first 56 are VS Code's (vscode/package.json's order, which a test
// checks), then the app's own. The page's text is plain; the VS Code editor shows the same from package.json.

// (No import but shortcut.ts's, which has none: the app's pages read SettingSpec too, through shared/app.ts, and their
// type-check has no Node.)

import { acceleratorProblem } from "./shortcut";

export type SettingType = "boolean" | "integer" | "number" | "string" | "array" | "object";
export type SettingClient = "vscode" | "app";   // protocol/hello.ts's ClientKind (schema.test.ts keeps them the same)

export interface SettingSpec {
  key: string;                // as settings.get takes it: "reopenIn"
  section: string;            // VS Code's configuration title (General, Chats, Notifications, Usage & limits, Talpy, Recap, Hosts, Agents, Advanced); the app's own: App, Appearance
  type: SettingType;
  default: unknown;           // VS Code's default; appDefault where the app's differs
  appDefault?: unknown;
  title: string;              // the page's label, sentence case
  description: string;        // plain text, true in every client it shows in (and the same words as VS Code's package.json)
  descriptionApp?: string;    // where the meaning differs in the app: the app's page reads this instead
  enum?: readonly string[];
  enumLabels?: readonly string[];   // the page's words for each value
  minimum?: number;
  maximum?: number;
  clients?: readonly SettingClient[];   // where it shows; none: both
  // The app's page, rows the core fills in (core/src/settingRows.ts): its choices, the core's as the page shows it (the
  // phones KDE Connect paired); buttons under its control, whose work is the core's; a value that is the system's, which
  // the core asks for, never the settings file's (neither read from it nor written to it); shown on KDE Plasma only
  choicesFrom?: "phones";
  actions?: readonly SettingAction[];
  system?: true;
  kdeOnly?: true;
  // A key older versions wrote, kept so its value is still read (and imported) where its replacement isn't set: not on
  // the app's page (VS Code's package.json has it deprecated, which hides it there unless it's set)
  hidden?: true;
  // A list's items when they're objects, not text: their fields, each text, all there and nothing else (VS Code's
  // items.properties, required and additionalProperties: false). An object's own fields: each text, any of them left
  // out (it keeps its default), nothing else (VS Code's properties and additionalProperties: false)
  fields?: readonly string[];
  // An object of commands: each value an argv, a list of text (VS Code's additionalProperties: an array of strings)
  argvs?: true;
  // An object of choices: each value true or false, by its key (VS Code's additionalProperties: a boolean)
  booleans?: true;
  // An object of lists: each value a list of text (additionalProperties: an array of strings)
  lists?: true;
  // An object of objects: each value has any of these fields, each text, and nothing else (additionalProperties: an
  // object with those properties, its own additionalProperties false)
  each?: readonly string[];
  // No row on the app's settings page: a page of its own edits it, with what goes beside it (the Agents section: Model
  // servers' keys, which go to the keyring, never to the settings file). VS Code's Settings editor shows it as it
  // does any list or object (Edit in settings.json)
  ownPage?: true;
  // A text written only as its field is left (the keyboard leaves it, or the page is put away), never a second after
  // the last key: the global shortcut's key, each new one of which is a bind (on Plasma's Wayland a portal's request,
  // its window, and an entry kept in System Settings), so a key half typed ("Super+F") would be bound
  writeOnLeave?: true;
}

// A button under a setting's control, its work the core's: Send a Test (a message to the phone picked), Show SSH Hosts
// and Containers… (the hosts' picker)
export interface SettingAction { id: "phoneTest" | "pickHosts"; label: string }

export const SETTINGS: readonly SettingSpec[] = [
  { key: "recentChats", section: "General", type: "integer", default: 5, title: "Recent chats", description: "How many recent chats each machine lists at a time: Show N More under them lists the next ones (0: none). ★ Starred chats and plans, and an opened project's chats, plans and memories, show as many at a time (5 with 0).", minimum: 0, maximum: 20 },
  { key: "keepDoneHours", section: "General", type: "integer", default: 24, title: "Keep done hours", description: "Keep Claude's finished background chats listed for this many hours (0 = drop them right away).", minimum: 0, maximum: 168 },
  { key: "zoom", section: "General", type: "number", default: 1, title: "Zoom", description: "The size of Talpy Den's text in its views, as a factor (1 is 100%). VS Code's own zoom (View: Zoom In) changes everything; in the Talpy Den app, this zooms its windows.",
    descriptionApp: "The size of everything in Talpy Den's windows, as a factor (1 is 100%). Ctrl+= and Ctrl+- on the dashboard change it, and Ctrl+0 resets it.", minimum: 0.8, maximum: 2 },
  { key: "showUsageInStatusBar", section: "General", type: "boolean", default: true, clients: ["vscode"], title: "Show usage in status bar", description: "Show the default Claude account's 5-hour plan usage next to the status bar item." },
  { key: "clock", section: "General", type: "string", default: "24h", title: "Clock", description: "How times read: on the 24-hour clock (14:05) or the 12-hour one (2:05 PM). Dates read day first either way (Sat 5 Dec).", enum: ["24h", "12h"], enumLabels: ["24-hour (14:05)", "12-hour (2:05 PM)"] },
  { key: "openIn", section: "Chats", type: "string", default: "vscode", title: "Terminal to open in", description: "The terminal Claude's chats open in. Any other agent's chats open in Talpy Chat.", enum: ["vscode", "system"], enumLabels: ["VS Code's terminal", "The desktop's terminal"], clients: ["vscode"] },
  { key: "clickOpens", section: "Chats", type: "string", default: "talpyChat", title: "Click opens", description: "What a click on a chat opens: its name, its Talpy, a notification, Find a Chat, the Recap. Talpy Chat: its conversation as it goes, a box to reply, what it asks for (Allow / Deny) and what it changed. The other two are for Claude's chats; any other agent's chats always open in Talpy Chat. Terminal: the chat itself, where it runs; a chat that isn't running reopens in a terminal (claude --resume). Claude Code panel: the same, but a chat that isn't running reopens in a Claude Code panel. A chat's menu (⋯, or a right-click) lists every place that chat can open in, under Open In.", enum: ["talpyChat", "terminal", "claudeCode"], enumLabels: ["Talpy Chat", "Terminal (Claude's chats)", "Claude Code panel (Claude's chats)"] },
  // (what older versions wrote, before Click opens: still read where it isn't set (settings.ts clickOpens), and imported)
  { key: "reopenIn", section: "Chats", type: "string", default: "terminal", title: "Reopen in", description: "Replaced by \"Click opens\", which is read first; this one still counts where it isn't set.", enum: ["talpyChat", "terminal", "claudeCode"], enumLabels: ["Talpy Chat", "Terminal", "Claude Code panel"], hidden: true },
  { key: "clickOpensPane", section: "Chats", type: "boolean", default: true, title: "Click opens pane", description: "Replaced by \"Click opens\", which is read first; this one still counts where it isn't set.", hidden: true },
  { key: "chatPlace", section: "Chats", type: "string", default: "sideBar", title: "Chat place", description: "Where Talpy Chat shows a chat you open: in its view in the secondary side bar, beside other chat views (one chat at a time), or in an editor tab of its own for each chat. A chat's ⋯ menu → Open In shows one chat in the other place (VS Code 1.106 or later). You can drag that view to another place, as any view.", enum: ["sideBar", "tab"], enumLabels: ["Side bar", "Editor tab"], clients: ["vscode"] },
  { key: "diffSideBySide", section: "Chats", type: "boolean", default: true, title: "Diff side by side", description: "Show a change in Talpy Chat side by side (before | after) where its tab is wide enough, else removed and added lines one after the other. The switch in a change's corner sets it too." },
  { key: "chatTextScale", section: "Chats", type: "number", default: 1.15, title: "Chat text scale", description: "Text size in Talpy Chat, times the base font size. Its A− / A+ buttons and Ctrl+wheel change it.", minimum: 0.8, maximum: 2 },
  { key: "chatFont", section: "Chats", type: "string", default: "terminal", title: "Chat font", description: "The font of Talpy Chat: the conversation and your reply.", enum: ["terminal", "editor", "ui"], enumLabels: ["Terminal font", "Editor font", "Interface font"] },
  { key: "chatWidth", section: "Chats", type: "string", default: "fill", title: "Chat width", description: "How wide Talpy Chat's conversation is: the whole width of its window, or a column of a comfortable reading width in its middle. Readable Column in a chat's ⋯ menu switches it too.", enum: ["fill", "column"], enumLabels: ["Fill the window", "Readable column"] },
  { key: "suggestReplies", section: "Chats", type: "boolean", default: true, title: "Suggest replies", description: "Suggest replies in Talpy Chat: once the turn is over, small chips above the box answer the question it ended with (its options, Yes or No…), whichever agent asked. In a chat with Claude, they also offer what you usually reply after a turn that ended the same way (a usage limit, a chat that stopped…), and what you type is completed in gray (Tab or → takes it). Nothing is sent without a click. Worked out on this computer, from the chat's last reply and your own chats on its account; off, nothing is read for it. A chip's right-click menu hides one of your usual replies for good; Talpy Den: Suggest Hidden Replies Again brings them back." },
  { key: "dictateLanguage", section: "Chats", type: "string", default: "auto", title: "Dictate language", description: "The language you dictate replies in, as a code (en, de, fr…), or auto to let whisper tell. Dictating (the microphone in Talpy Chat) runs on this computer: the first click offers to set it up (faster-whisper, no sudo), and Talpy Den: Dictation Models… downloads, deletes or picks the speech model. What you say never leaves the computer." },
  { key: "oldChats", section: "Chats", type: "string", default: "notSet", title: "Old chats", description: "How long chats you haven't used are kept, for every agent, on this computer and on the SSH hosts and containers shown. Older ones are deleted once a day and can't be restored; old plans go to the Trash. Starred, archived, open and queued chats are always kept. GitHub Copilot's chats are counted, but only Copilot can delete them. Chats of an agent Talpy Den doesn't know the chats of are neither counted nor deleted. Choosing a limit first shows what it deletes and asks. Talpy Den: Old Chats shows how many chats each agent has stored, their size, and what each limit would delete. One choice for every copy of Talpy Den on this computer.", descriptionApp: "How long chats you haven't used are kept, for every agent, on this computer and on the SSH hosts and containers shown. Older ones are deleted once a day and can't be restored; old plans go to the Trash. Starred, archived, open and queued chats are always kept. GitHub Copilot's chats are counted, but only Copilot can delete them. Chats of an agent Talpy Den doesn't know the chats of are neither counted nor deleted. Choosing a limit first shows what it deletes and asks. One choice for every copy of Talpy Den on this computer.", enum: ["notSet", "forever", "365", "90", "30", "custom"], enumLabels: ["Not set", "Keep all", "Delete after 1 year", "Delete after 90 days", "Delete after 30 days", "Delete after a custom period"] },
  { key: "oldChatsDays", section: "Chats", type: "integer", default: 30, title: "Old chats days", description: "The custom period for Old chats, in days. A shorter one first shows what it deletes and asks.", minimum: 1, maximum: 3649 },
  { key: "recapRules", section: "Chats", type: "boolean", default: true, title: "Suggest permission rules", description: "The Permissions tab suggests rules for Claude Code that would have let permission prompts you answered go without asking, each with an Allow button. Off, it only counts the prompts, and there's nothing to allow by mistake. Either way it lists the permissions you gave, to revoke them." },
  { key: "notifyWaiting", section: "Notifications", type: "boolean", default: true, title: "Notify waiting", description: "Notify when a chat needs your input. (If Talpy Den runs on Plasma or GNOME too, turn this off in one of them.)" },
  { key: "notifyDone", section: "Notifications", type: "boolean", default: true, title: "Notify done", description: "Notify when a chat finishes a turn that took at least \"Notify done min seconds\" seconds." },
  { key: "notifyDoneMinSeconds", section: "Notifications", type: "integer", default: 30, title: "Notify done min seconds", description: "Shortest turn, in seconds, that gets a \"finished\" notification.", minimum: 0, maximum: 3600 },
  { key: "notifySound", section: "Notifications", type: "boolean", default: true, title: "Notify sound", description: "Play a sound with notifications (Linux: PipeWire, PulseAudio or ALSA; nothing plays while Do Not Disturb is on)." },
  { key: "soundVolume", section: "Notifications", type: "integer", default: 70, title: "Sound volume", description: "Notification sound volume, in percent.", minimum: 0, maximum: 100 },
  { key: "soundWaiting", section: "Notifications", type: "string", default: "message-new-instant", title: "Sound waiting", description: "Sound when a chat needs you: sound-theme names (comma-separated, the first one found plays) or a sound file." },
  { key: "soundDone", section: "Notifications", type: "string", default: "outcome-success,complete", title: "Sound done", description: "Sound when a chat finishes." },
  { key: "soundFailed", section: "Notifications", type: "string", default: "dialog-error", title: "Sound failed", description: "Sound when a chat fails, or a usage limit or an expired login stops it." },
  { key: "awayDigest", section: "Notifications", type: "boolean", default: true, title: "Away digest", description: "When you come back to Talpy Den after \"Away minutes\" minutes or more, one notification sums up what happened meanwhile (chats that finished, failed or need you, limits that reset). While you're away, notifications of finished chats wait for it." },
  { key: "awayMinutes", section: "Notifications", type: "integer", default: 5, title: "Away minutes", description: "How long, in minutes, no VS Code window has to be in use to count as away (\"Away digest\").", descriptionApp: "How long, in minutes, the screen has to be locked to count as away (\"Away digest\").", minimum: 1, maximum: 240 },
  { key: "usageCap", section: "Usage & limits", type: "integer", default: 0, title: "Usage cap", description: "A usage cap for Claude's accounts, in percent (0 = none): once one of an account's plan windows (5 hours, a week) reaches it, the account's chats at work on this computer are stopped, once in that window (in tmux and in a Claude Code panel the turn is interrupted, the chat stays open). Queued tasks wait until the window resets, and chats that keep going go on then. Chats you start or answer yourself afterwards aren't stopped again. Any other agent's chats aren't stopped by it.", minimum: 0, maximum: 100 },
  { key: "usageRefreshMinutes", section: "Usage & limits", type: "integer", default: 5, title: "Usage refresh minutes", description: "Chats in Claude Code's own editor panel run no status line, so they don't bring an account's plan usage up to date. While one of an account's chats works and its numbers are this many minutes old, Claude Code fetches them, as its /usage does (no tokens, no chat saved), at most this often; also on SSH hosts. GitHub Copilot's is asked for as often, through gh. 0: never.", minimum: 0, maximum: 60 },
  { key: "showPet", section: "Talpy", type: "boolean", default: true, title: "Show pet", description: "Show Talpy, the animated pet." },
  { key: "talpyLevel", section: "Talpy", type: "string", default: "playful", title: "Talpy level", description: "How lively Talpy is. Playful: his tricks and props, jokes, cookies and games. Quiet: he only shows what your chats do, with his moods, his lamp and quiet moves. Still: no moves at all, only his look changes with your chats (no games, cookies or words), and he costs nothing while nothing changes. Notifications and the badge stay as they are.", enum: ["playful", "quiet", "still"], enumLabels: ["Playful", "Quiet", "Still"] },
  // (read for its old value alone, never shown in the app: Talpy level replaced it, settings.ts talpyLevel)
  { key: "playfulTalpy", section: "Talpy", type: "boolean", default: true, title: "Playful Talpy", description: "Playful Talpy, before there were levels: off is Quiet in \"Talpy level\", which wins once it's set.", clients: ["vscode"] },
  { key: "chatPets", section: "Talpy", type: "integer", default: 5, title: "Chat pets", description: "Pets for each machine's chats, one for each running chat, at most this many (0: only the big Talpy).", minimum: 0, maximum: 8 },
  { key: "mondayRecap", section: "Recap", type: "boolean", default: true, title: "Monday recap", description: "On Mondays (from 9 o'clock, or the first time Talpy Den runs after that), a notification sums up the last 7 days; Open the Recap shows them. It comes once a week, here or on Plasma." },
  { key: "recapCurrency", section: "Recap", type: "string", default: "EUR", title: "Recap currency", description: "The currency of the Recap tab's amounts. Claude's API prices are in US dollars; for another currency the Recap tab downloads the European Central Bank's reference rates of the day from ecb.europa.eu, at most every 6 hours and only while the tab is open (offline it uses the last rates it has, else those of the day this version was made, and says so). Nothing about your chats is sent.", enum: ["USD", "EUR", "GBP", "CHF", "JPY", "CNY", "INR", "CAD", "AUD", "NZD", "SEK", "NOK", "DKK", "PLN", "CZK", "HUF", "RON", "ISK", "TRY", "BRL", "MXN", "ZAR", "KRW", "SGD", "HKD", "ILS", "IDR", "MYR", "PHP", "THB"], enumLabels: ["US dollars (USD)", "Euros (EUR)", "Pounds sterling (GBP)", "Swiss francs (CHF)", "Japanese yen (JPY)", "Chinese yuan (CNY)", "Indian rupees (INR)", "Canadian dollars (CAD)", "Australian dollars (AUD)", "New Zealand dollars (NZD)", "Swedish kronor (SEK)", "Norwegian kroner (NOK)", "Danish kroner (DKK)", "Polish złoty (PLN)", "Czech koruny (CZK)", "Hungarian forints (HUF)", "Romanian lei (RON)", "Icelandic krónur (ISK)", "Turkish lira (TRY)", "Brazilian reais (BRL)", "Mexican pesos (MXN)", "South African rand (ZAR)", "South Korean won (KRW)", "Singapore dollars (SGD)", "Hong Kong dollars (HKD)", "Israeli shekels (ILS)", "Indonesian rupiah (IDR)", "Malaysian ringgit (MYR)", "Philippine pesos (PHP)", "Thai baht (THB)"] },
  { key: "recapHistory", section: "Recap", type: "boolean", default: true, title: "Recap history", description: "The Recap tab's Overall keeps your numbers for good: when each agent worked, folders and chat names; for Claude also tokens, costs and, for 90 days, the plan windows that ended. Off, it goes back 30 days only (for Claude, as far as Claude Code keeps its chats: 30 days, unless its cleanupPeriodDays setting says otherwise). One choice for Talpy Den here and on Plasma or GNOME. Talpy Den: Delete the Recap's Saved History… deletes it." },
  { key: "sshHosts", section: "Hosts", type: "array", default: [], title: "SSH hosts", description: "SSH hosts (names from ~/.ssh/config) whose chats are shown too. Use Talpy Den: Show SSH Hosts and Containers… to pick them (and containers: docker:NAME, podman:NAME, nerdctl:NAME, or ENGINE:NAME@HOST for one on an SSH host). Needs key-based login, or Log In… where the host wants a password (Talpy Den never sees it), and python3 3.7+ on the host; nothing is installed there.", descriptionApp: "SSH hosts (names from ~/.ssh/config) whose chats are shown too. Pick them with Show SSH Hosts and Containers… below (and containers: docker:NAME, podman:NAME, nerdctl:NAME, or ENGINE:NAME@HOST for one on an SSH host). Needs key-based login, or Log In… where the host wants a password (Talpy Den never sees it), and python3 3.7+ on the host; nothing is installed there.", actions: [{ id: "pickHosts", label: "Show SSH Hosts and Containers…" }] },
  { key: "hideThisComputer", section: "Hosts", type: "boolean", default: false, title: "Hide this computer", description: "While an SSH host or a container is shown, leave this computer out of the dashboard: its agents, recent and starred chats, plans, memories and instructions, and its part of the other tabs. Its chats that run or wait for you, and its queued tasks, still show under This computer, and still notify and count. The eye next to This computer, the dashboard's ⋯ menu and the hosts button's list change it; with no SSH host or container shown it has no effect, and taking the last one off the dashboard yourself shows this computer again." },
  { key: "includeCurrentRemote", section: "Hosts", type: "boolean", default: true, title: "Include current remote", description: "In a Remote-SSH window, also show the chats of the host the window is connected to.", clients: ["vscode"] },
  { key: "remotePollSeconds", section: "Hosts", type: "integer", default: 30, title: "Remote poll seconds", description: "How often SSH hosts are checked, in seconds.", minimum: 10, maximum: 600 },
  { key: "sshUsage", section: "Hosts", type: "string", default: "once", title: "Plan usage on hosts", description: "The plan usage of accounts that are only on SSH hosts and in containers. An account that's on this computer too shows it either way, once, with the newest numbers of all its machines.", enum: ["once", "none"], enumLabels: ["Show", "Don't show"] },
  { key: "showContainers", section: "Hosts", type: "boolean", default: true, title: "Show containers", description: "Talpy Den: Show SSH Hosts and Containers… lists Docker, Podman and nerdctl containers too (here and on the SSH hosts shown). One you pick shows like a host: Talpy Den works in it with the engine's exec, and it needs python3 there. Off, Talpy Den never runs docker, podman or nerdctl." },
  { key: "containerDays", section: "Hosts", type: "integer", default: 30, title: "Container days", description: "The containers listed: the running ones and those started or stopped in the last this many days (0: only the running ones). One you picked is always listed.", minimum: 0, maximum: 365 },
  { key: "agents", section: "Agents", type: "object", default: {}, booleans: true, title: "Agents", description: "The coding agents you added, by registry id (\"goose\": true). New Chat offers each on the machines where it's installed and signed in. New Chat… → Add Agent… adds one. Claude Code needs no entry: it's offered wherever it's installed.", ownPage: true },
  { key: "newChatAgent", section: "Agents", type: "string", default: "", title: "New chat agent", description: "The agent New Chat starts with, by its registry id (claude-code: Claude Code, on its default account). Empty: the agent and account you used last.", ownPage: true },
  { key: "agentStartsWith", section: "Agents", type: "object", default: {}, each: ["model", "effort", "mode"], title: "Agents start with", description: "The model, reasoning effort and permission mode a new chat with each agent starts with, by registry id (\"goose\": { \"model\": \"…\" }), as the agent names them. One left out is the agent's own default. For Claude, see \"Claude's new chat model\", \"Claude's new chat effort\" and \"Claude's new chat mode\".", ownPage: true },
  { key: "newChatModel", section: "Agents", type: "string", default: "opus", title: "Claude's new chat model", description: "The model Claude's new chats in a terminal or in the background start with (claude --model; New Chat… and the Agents page set it too). Not for a Claude Code panel: that has its own model setting. For any other agent, see \"Agents start with\".", enum: ["opus", "sonnet", "fable", "haiku", ""], enumLabels: ["Opus", "Sonnet", "Fable", "Haiku", "Claude's default"], ownPage: true },
  { key: "newChatEffort", section: "Agents", type: "string", default: "xhigh", title: "Claude's new chat effort", description: "The reasoning effort Claude's new chats in a terminal or in the background start with (claude --effort; New Chat… and the Agents page set it too). Ultracode is Extra high effort with ultracode on. For any other agent, see \"Agents start with\".", enum: ["low", "medium", "high", "xhigh", "max", "ultracode", ""], enumLabels: ["Low", "Medium", "High", "Extra high", "Max", "Ultracode", "Claude's default"], ownPage: true },
  { key: "newChatMode", section: "Agents", type: "string", default: "", title: "Claude's new chat mode", description: "The permission mode Claude's new chats in a terminal or in the background start in (claude --permission-mode; the Agents page sets it too, and New Chat… any but one that goes ahead without asking; Shift+Tab in the chat changes it). A background chat can start in auto mode or bypass permissions only once you turned that on in a terminal. For any other agent, see \"Agents start with\".", enum: ["default", "acceptEdits", "plan", "auto", "dontAsk", "bypassPermissions", ""], enumLabels: ["Manual", "Accept edits", "Plan mode", "Auto mode", "Don't ask", "Bypass permissions", "Claude's default"], ownPage: true },
  { key: "starredModels", section: "Agents", type: "object", default: {}, lists: true, title: "Starred models", description: "The models you starred, by agent (\"goose\": [\"…\"]). They're listed first where you pick a model.", ownPage: true },
  { key: "agentCommands", section: "Agents", type: "object", default: {}, title: "Agent commands", description: "Your own command for a coding agent, by its registry id: the program and each of its arguments as a list (\"gemini\": [\"/opt/gemini/bin/gemini\", \"--acp\"]), run as it is, without a shell, on this computer. It's used in place of the agent's own command.", argvs: true, ownPage: true },
  { key: "modelServers", section: "Agents", type: "array", default: [], title: "Model servers", description: "Your own OpenAI-compatible model servers, online or on this computer: each a name and its base address (https://…/v1, or http:// for one on this computer). Their keys are kept in your desktop keyring, never in this setting.", fields: ["name", "url"], ownPage: true },
  { key: "localModels", section: "Agents", type: "object", default: { ollama: "http://127.0.0.1:11434", lmstudio: "http://127.0.0.1:1234", llamacpp: "http://127.0.0.1:8080" }, title: "Local model servers", description: "Where the model servers on this computer answer: Ollama, LM Studio and llama.cpp. Talpy Den looks for them there when you open its Agents page, and New Chat asks Ollama there for its models when it finds goose on this computer.", fields: ["ollama", "lmstudio", "llamacpp"], ownPage: true },
  { key: "pollInterval", section: "Advanced", type: "integer", default: 2000, title: "Poll interval", description: "While a chat works, how often this computer's chats are checked while the view is open, in milliseconds: how often a working chat's line (what it's doing) is brought up to date (every 10 s while the view is hidden, 6 s at most often in a window that isn't focused). No effect with live mode on: a working chat's steps show as they happen then, and it's checked every 6 s. A chat that starts, ends, starts working, asks for something or finishes its turn is checked the moment it does, either way.", minimum: 1000, maximum: 60000 },
  { key: "idlePollInterval", section: "Advanced", type: "integer", default: 20000, title: "Idle poll interval", description: "While no chat works, how often this computer's chats are checked, in milliseconds: for what changes while no chat does anything (plan usage and its forecast, a usage limit resetting, a queued task coming due, a Claude that crashed). Without live mode, never more often than \"Poll interval\". A chat that changes is checked at once anyway.", minimum: 1000, maximum: 300000 },
  { key: "extraConfigDirs", section: "Advanced", type: "array", default: [], title: "Extra Claude config folders", description: "More Claude Code config folders to read. ~/.claude, every ~/.claude-* folder and $CLAUDE_CONFIG_DIR are found without this." },
  { key: "pythonPath", section: "Advanced", type: "string", default: "python3", title: "Python path", description: "Python 3.7+, which runs Talpy Den's helpers on this computer: they read Claude Code's files, check SSH hosts and containers, and count the Recap, among other things." },
  { key: "markdownApp", section: "Advanced", type: "string", default: "auto", title: "Markdown app", description: "The app that opens a Markdown file (a plan or a memory). Automatic picks the first one found: Okular, else the browser.", enum: ["auto", "okular", "browser", "vscode", "default"], enumLabels: ["Automatic", "Okular", "Browser", "VS Code", "System default"], clients: ["app"] },
  { key: "startAtLogin", section: "App", type: "boolean", default: false, title: "Start at login", description: "Start Talpy Den when you log in to the desktop, in the tray.", clients: ["app"] },
  // (the update check: core/src/app/updateCheck.ts; the first start asks)
  { key: "updateCheck", section: "App", type: "boolean", default: false, title: "Check for new versions", description: "Once a day, ask GitHub for Talpy Den's latest release, and say when a newer one is out, with a link to its page. It sends nothing about you or this computer. Off, Talpy Den never checks. Only the installed app (the rpm or the deb) checks: one run from a checkout doesn't.", clients: ["app"] },
  { key: "trayBlink", section: "App", type: "boolean", default: true, title: "Blink the tray icon", description: "Blink the tray icon while a chat needs you, until you look at the dashboard, and pulse it when a chat finishes.", clients: ["app"] },
  { key: "chatOpensIn", section: "App", type: "string", default: "full", title: "Open chats in", description: "Where a chat opens in Talpy Chat: New Chat…, a click on its row, Find a Chat, a notification's Open and the tray's chats. The chat area: the dashboard's window shows it in place of the chat you were in last there (a chat with text you haven't sent keeps its place: the new one opens beside it). Side by side: beside the chats already there. In both, the dashboard alone becomes the dashboard beside the chat area, a chat already there is shown there, and one with a window of its own open comes up in that window. A chat's menu (⋯, or a right-click) opens it in any of the three with Open In, which marks this one Default and has Change Default…, which opens this setting.", enum: ["full", "area", "window"], enumLabels: ["Chat area", "Chat area, side by side", "Its own window"], clients: ["app"] },
  // (the app's colours: followTheme.ts ColorMode; its section first on the settings page, settingsPage.ts)
  { key: "colorTheme", section: "Appearance", type: "string", default: "default", title: "Color theme", description: "Light or dark colors. Default follows the desktop's dark or light mode; Light and Dark keep to one, whatever the desktop's mode. The line below says which theme that gives, and why.", enum: ["default", "light", "dark"], enumLabels: ["Default", "Light", "Dark"], clients: ["app"] },
  // (the app's windows' title bar: app/src/main/titleBar.ts; a window's frame is fixed as it's made)
  { key: "titleBar", section: "Appearance", type: "string", default: "own", title: "Title bar", description: "The bar at the top of the app's windows. Talpy Den's own is in its colors, dark in Dark and light in Light, with the window's buttons in it; the desktop's is the one your desktop draws round every window. A window keeps the bar it was opened with: a change shows in each window once you close it and open it again.", enum: ["own", "desktop"], enumLabels: ["Talpy Den's own", "The desktop's"], clients: ["app"] },
  // (the tray's icon: app/src/main/tray.ts; Plain, the panel's text colour as the icons beside it; Colored, the widget's stateColor)
  { key: "trayIcon", section: "Appearance", type: "string", default: "colored", title: "Tray icon", description: "Talpy in the tray. Colored is in the color of what your chats do, as the Plasma widget's icon: blue while an agent works, orange when a chat needs you, green when it's your turn, gray when none runs; Plain is in the panel's text color, as the icons beside it. The badge and the blink are the same in both.", enum: ["colored", "plain"], enumLabels: ["Colored", "Plain"], clients: ["app"] },
  // (the Plasma widget's phone, global shortcut and keyboard answers, in its words; the phones' list, Send a
  // Test and keyboard answers' state are the core's: settingRows.ts)
  { key: "phoneWhileAway", section: "Notifications", type: "boolean", default: false, title: "Phone while away", description: "Send chats that need you to your phone while you're away: once the screen was locked for \"Away minutes\", through KDE Connect. The phone gets them while it's on the same network as this computer (pair it in System Settings → KDE Connect).", clients: ["app"] },
  { key: "phoneFinished", section: "Notifications", type: "boolean", default: false, title: "Phone finished", description: "With \"Phone while away\": chats that finish a turn go to your phone too.", clients: ["app"] },
  { key: "phoneDevice", section: "Notifications", type: "string", default: "", title: "Phone device", description: "The phone they go to: every paired phone that's reachable, or the one picked here. Needs KDE Connect (kdeconnect-cli), paired with your phone. Send a Test sends it a message now.", clients: ["app"], choicesFrom: "phones", actions: [{ id: "phoneTest", label: "Send a Test" }] },
  { key: "shortcutGoesToChat", section: "Notifications", type: "boolean", default: true, title: "Shortcut goes to chat", description: "The global shortcut (\"Shortcut key\") brings up the chat that has waited longest for you, then one that finished while you weren't looking; press it again for the next one. With none, it opens the dashboard. Off, it opens the dashboard, or hides it when it's in front, as a click on the tray icon.", clients: ["app"] },
  { key: "shortcutTalpyChat", section: "Notifications", type: "boolean", default: false, title: "Shortcut opens Talpy Chat", description: "With \"Shortcut goes to chat\": the chat comes up in Talpy Chat, not in its own window (its terminal).", clients: ["app"] },
  { key: "shortcutKey", section: "Notifications", type: "string", default: "Ctrl+Alt+Shift+C", title: "Shortcut key", description: "The global shortcut's key, from anywhere on the desktop, written as Ctrl+Alt+Shift+C is (empty: none). On Plasma with Wayland, Plasma asks you once to allow it (Global Shortcuts Requested), then keeps it: change it in System Settings → Shortcuts → Talpy Den (a key changed here is asked for anew, beside the first).", clients: ["app"], writeOnLeave: true },
  { key: "keyboardAnswers", section: "Chats", type: "boolean", default: false, title: "Keyboard answers for Claude's chats", description: "Meta+Alt+Y allows the oldest prompt, Meta+Alt+N denies it: two global shortcuts answer the Claude chat on this computer that has waited longest for a permission, from anywhere, with Allow Once (a plan: Approve) or Deny (a plan: Keep Planning), and a note on screen says what was answered. They need \"Answer Claude's Permission Prompts from Talpy Den\" turned on; Claude's questions are answered in Talpy Chat. The commands Allow the Oldest Prompt and Deny the Oldest Prompt answer any agent's. Pick other keys in System Settings → Shortcuts → Talpy Den. One switch for Talpy Den here and on Plasma, and it applies at once.", clients: ["app"], system: true, kdeOnly: true },
];

const BY_KEY = new Map(SETTINGS.map((s) => [s.key, s] as const));

export function specOf(key: string): SettingSpec | undefined {
  return BY_KEY.get(key);
}

// The text a client's settings page shows for a setting
export function descriptionFor(spec: SettingSpec, client: SettingClient): string {
  return client === "app" && spec.descriptionApp !== undefined ? spec.descriptionApp : spec.description;
}

export function defaultFor(spec: SettingSpec, client: SettingClient): unknown {
  return client === "app" && "appDefault" in spec ? spec.appDefault : spec.default;
}

// Where the app runs, as far as its settings go: GNOME with Wayland (the app's Electron on Wayland, the desktop GNOME),
// whose portal asks to allow a global shortcut (Add Keyboard Shortcuts) at each start till it's added, a Cancel
// forgotten (GNOME 48 to 51)
export interface AppDesktop { gnomeWayland: boolean }

// Shortcut key's words on GNOME with Wayland
const SHORTCUT_KEY_GNOME = "The global shortcut's key, from anywhere on the desktop, written as Ctrl+Alt+Shift+C is (empty: none). On GNOME with Wayland, there's none until you enter one here: GNOME then asks you to allow it (Add Keyboard Shortcuts) at each start until you add it, and keeps it once added: change it in Settings → Apps → Talpy Den (a key changed here is asked for anew, beside the first). Clear this field to stop GNOME asking.";

// A setting as the app has it where it runs (the settings file's default, the settings page's default and words): on
// GNOME with Wayland, Shortcut key is none unless set, so GNOME asks only once you've picked a key (a fresh
// install never brings up GNOME's question unasked); elsewhere, and any other setting, as it is
export function specIn(spec: SettingSpec, desktop: AppDesktop | undefined): SettingSpec {
  if (spec.key !== "shortcutKey" || !desktop?.gnomeWayland) return spec;
  return { ...spec, appDefault: "", descriptionApp: SHORTCUT_KEY_GNOME };
}

// What's wrong with a number setting's value, decided once here (problemWith's words and settingProblem's both come
// from it): not a number, not an integer, under its minimum or over its maximum; null: nothing
type NumberBreak = { not: "number" | "integer" } | { under: number } | { over: number } | null;
function numberBreak(spec: SettingSpec, value: unknown): NumberBreak {
  if (typeof value !== "number" || !Number.isFinite(value)) return { not: "number" };
  if (spec.type === "integer" && !Number.isInteger(value)) return { not: "integer" };
  if (spec.minimum !== undefined && value < spec.minimum) return { under: spec.minimum };
  if (spec.maximum !== undefined && value > spec.maximum) return { over: spec.maximum };
  return null;
}

// Why a value isn't one this setting takes, in VS Code's words where its settings editor has some (a number's: its
// validation, "Value must be a number." … "Value must be less than or equal to 20."), the settings page's check (the
// page asks the core, which decides); else problemWith's
export function settingProblem(spec: SettingSpec, value: unknown): string | null {
  // (the global shortcut's key: the page's own words under its field, not the log's, which name the setting's id)
  if (spec.key === "shortcutKey" && typeof value === "string") return acceleratorProblem(value);
  if (spec.type !== "integer" && spec.type !== "number") return problemWith(spec, value);
  const b = numberBreak(spec, value);
  if (!b) return null;
  if ("not" in b) return b.not === "number" ? "Value must be a number." : "Value must be an integer.";
  return "under" in b ? `Value must be greater than or equal to ${b.under}.` : `Value must be less than or equal to ${b.over}.`;
}

// A list of objects' items as the app reads them (fields: Model servers): those problemWith takes one by one (each with
// its fields as text and nothing else: an item carrying a key isn't taken), the others left out and counted, so one
// it doesn't take doesn't hide the rest. VS Code keeps such a list as written, warning about an item its schema
// doesn't allow; the servers are read from either through servers.ts serversOf, which takes the same items. Null when
// the setting isn't one or the value isn't a list (then problemWith decides, and a list of text stays all or nothing)
export function itemsTaken(spec: SettingSpec, value: unknown): { items: unknown[]; dropped: number } | null {
  if (!spec.fields || !Array.isArray(value)) return null;
  const items = value.filter((v) => problemWith(spec, [v]) === null);
  return { items, dropped: value.length - items.length };
}

// An object's entries the setting takes (an argvs setting: each an argv; a booleans one: each true or false; a lists
// one: each a list; an each one: each an object of its fields) and how many it leaves out, as VS Code's settings.ts reads them one by one; null for another setting, or a value that isn't
// an object
export function entriesTaken(spec: SettingSpec, value: unknown): { entries: Record<string, unknown>; dropped: number } | null {
  if (!(spec.argvs || spec.booleans || spec.lists || spec.each) || !value || typeof value !== "object" || Array.isArray(value)) return null;
  const entries = Object.entries(value as Record<string, unknown>);
  const taken = entries.filter(([k, v]) => problemWith(spec, { [k]: v }) === null);
  return { entries: Object.fromEntries(taken), dropped: entries.length - taken.length };
}

// "a", "a and b", "a, b and c"
function wordsList(words: readonly string[]): string {
  return words.length < 2 ? words.join("") : `${words.slice(0, -1).join(", ")} and ${words[words.length - 1]}`;
}

// Why a value isn't one this setting takes, or null (the core's words: its refusals, its log). A system row takes none:
// its value is the desktop's, which the core asks for (settingRows.ts), so the settings file never holds one
export function problemWith(spec: SettingSpec, value: unknown): string | null {
  if (spec.system) return `${spec.key} isn't kept in the settings file: it's the desktop's`;
  switch (spec.type) {
    case "boolean":
      if (typeof value !== "boolean") return `${spec.key} must be true or false`;
      return null;
    case "object": {
      const object = !!value && typeof value === "object" && !Array.isArray(value);
      const fields = spec.fields;
      if (fields) {
        const fine = object && Object.entries(value as Record<string, unknown>).every(([k, v]) => fields.includes(k) && typeof v === "string");
        return fine ? null : `${spec.key} must be an object with ${wordsList(fields.map((f) => `"${f}"`))} as text and nothing else`;
      }
      if (spec.booleans) {
        const fine = object && Object.values(value as Record<string, unknown>).every((v) => typeof v === "boolean");
        return fine ? null : `${spec.key} must be an object of true or false values`;
      }
      const each = spec.each;
      if (each) {
        const fine = object && Object.values(value as Record<string, unknown>).every((v) => !!v && typeof v === "object" && !Array.isArray(v)
          && Object.entries(v).every(([k, x]) => each.includes(k) && typeof x === "string"));
        return fine ? null : `${spec.key} must be an object of objects, each with ${wordsList(each.map((f) => `"${f}"`))} as text and nothing else`;
      }
      const texts = (v: unknown) => Array.isArray(v) && v.every((w) => typeof w === "string");
      if (spec.lists) return object && Object.values(value as Record<string, unknown>).every(texts) ? null : `${spec.key} must be an object of lists of text`;
      const fine = object && Object.values(value as Record<string, unknown>).every((v) => texts(v) && (v as unknown[]).length > 0);
      return fine ? null : `${spec.key} must be an object of commands, each a list of text`;
    }
    case "array": {
      const fields = spec.fields;
      if (!fields) return !Array.isArray(value) || value.some((v) => typeof v !== "string") ? `${spec.key} must be a list of text` : null;
      const fine = Array.isArray(value) && value.every((v) => !!v && typeof v === "object" && !Array.isArray(v)
        && fields.every((f) => typeof (v as Record<string, unknown>)[f] === "string") && Object.keys(v).every((k) => fields.includes(k)));
      return fine ? null : `${spec.key} must be a list of objects, each with ${fields.map((f) => `"${f}"`).join(" and ")} as text and nothing else`;
    }
    case "string": {
      if (typeof value !== "string") return `${spec.key} must be text`;
      if (spec.enum && !spec.enum.includes(value)) return `${spec.key} must be one of ${spec.enum.map((v) => `"${v}"`).join(", ")}`;
      // (the global shortcut's key: one Electron can take, its modifiers then one key; "" is none)
      const key = spec.key === "shortcutKey" ? acceleratorProblem(value) : null;
      return key === null ? null : `${spec.key} isn't a shortcut: ${key}`;
    }
    case "integer":
    case "number": {
      const b = numberBreak(spec, value);
      if (!b) return null;
      if ("not" in b) return b.not === "number" ? `${spec.key} must be a number` : `${spec.key} must be a whole number`;
      return "under" in b ? `${spec.key} must be at least ${b.under}` : `${spec.key} must be at most ${b.over}`;
    }
  }
}
