"""A chat's tasks and subagents in its chat window (Plasma's ChatPane.qml) and
its tab (VS Code's and the app's chat/ChatView.tsx): a strip under the header.

Plasma: a progress bar and "3/7 · what it's on" (without a task list: "Agents
1/3 · what the running one does"), folded; unfolded, the tasks and the
subagents as under the chat's row in the popup (AgentTree.qml: what each does
now, the running ones first, click one for its task, steps and report). The
line unfolds only the tasks (without a task list, where the line is about the
subagents, only them); the header's Agents tag unfolds only the subagents.
With a task list, a muted "Subagents" heading sits over the subagents' tree
whenever it is shown, so it doesn't look like part of the task line or list.

VS Code and the app: a line each, one under the other: its tasks', its
workflows', then its subagents' own ("Subagents 1/3 · …"), each only when it has
them; a line unfolds what it says, the header's Agents tag the subagents' line.

Hidden without any; what's unfolded is made only then, so the window opens as
quickly."""
import claude_guard  # noqa: F401  (first: no test runs the real claude)
import re
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
UI = ROOT / "package/contents/ui"
PANE = (UI / "ChatPane.qml").read_text()
CHAT = (ROOT / "vscode/webview/chat/ChatView.tsx").read_text()


class PlasmaStripTests(unittest.TestCase):
    def strip(self):
        start = PANE.index("// Its tasks, when it has a task list")
        return PANE[start:PANE.index("// Chat | Steps | Review", start)]

    def test_it_shows_with_a_task_list_or_subagents_and_folds_shut_for_each_chat(self):
        self.assertIn("readonly property var tasks: row && row.tasks && row.tasks.total > 0 ? row.tasks : null", PANE)
        self.assertIn("readonly property var agents: row && row.agents && row.agents.total > 0 ? row.agents : null", PANE)
        self.assertIn("visible: pane.tasks !== null || pane.agents !== null", self.strip())
        reset = PANE[PANE.index("function reset() {"):PANE.index("}", PANE.index("function reset() {"))]
        self.assertIn("tasksOpen = false", reset)
        self.assertIn("agentsOpen = false", reset)

    def test_its_list_is_made_only_when_unfolded(self):
        strip = self.strip()
        loader = strip[strip.index("Loader {"):]
        self.assertIn("active: (pane.tasksOpen && pane.tasks !== null) || (pane.agentsOpen && pane.agents !== null)", loader)
        self.assertIn("pane.tasks.items", loader)          # the tasks
        self.assertIn("AgentTree {", loader)               # and the subagents, as under the row
        self.assertIn("agents: pane.stripAgents", loader)
        self.assertIn("Layout.maximumHeight", loader)      # (a long list scrolls)
        self.assertNotIn("Repeater", strip[:strip.index("Loader {")])
        self.assertNotIn("AgentTree {", strip[:strip.index("Loader {")])
        # (the subagents are sorted only while unfolded)
        self.assertRegex(PANE, r"stripAgents: \{\s+if \(!agentsOpen \|\| !agents\)\s+return \[\]")

    def test_the_running_subagents_come_first_each_with_the_ones_it_started(self):
        block = PANE[PANE.index("readonly property var stripAgents"):PANE.index("readonly property var agentsNow")]
        self.assertIn("a.depth === 0", block)
        self.assertIn("started.filter(busy)", block)

    def test_its_line_says_how_far_and_what_its_on(self):
        strip = self.strip()
        self.assertIn('"%1/%2 · %3", pane.tasks.done, pane.tasks.total', strip)
        self.assertIn("pane.tasks.current", strip)
        self.assertIn('"Agents %1/%2 · %3", pane.agents.done, pane.agents.total, pane.agentsWhat', strip)
        # (apart from it, in the working color: the call its one running subagent is on)
        self.assertIn('text: "▸ " + pane.agentsDoing', strip)
        self.assertIn('color: root.stateColor("working")', strip)
        self.assertIn("Icons.plasma.unfolded : Icons.plasma.folded", strip)   # (the folds' arrows)
        self.assertIn("activeFocusOnTab: true", strip)                        # (and the keyboard's)
        self.assertIn("onClicked: pane.toggleStrip()", strip)
        toggle = PANE[PANE.index("function toggleStrip() {"):]
        toggle = toggle[:toggle.index("\n    }")]
        self.assertIn("if (tasks)", toggle)
        self.assertIn("tasksOpen = !tasksOpen", toggle)
        self.assertIn("agentsOpen = !agentsOpen", toggle)
        self.assertNotIn("tasksOpen = open", toggle)
        self.assertNotIn("agentsOpen = open", toggle)
        self.assertIn("readonly property bool stripOpen: tasks ? tasksOpen : agentsOpen", PANE)
        self.assertIn("source: pane.stripOpen ? Icons.plasma.unfolded", strip)
        self.assertNotIn("pane.tasksOpen || pane.agentsOpen ?", strip)

    def test_with_both_shown_a_muted_subagents_heading_parts_them(self):
        strip = self.strip()
        heading = strip[strip.index("// its subagents, as under its row"):strip.index("AgentTree {")]
        self.assertIn('text: i18n("Subagents")', heading)
        self.assertIn("visible: pane.tasks !== null && pane.agentsOpen && pane.agents !== null", heading)
        self.assertIn("color: pane.mutedColor", heading)
        self.assertIn("Layout.topMargin", heading)
        tree = strip[strip.index("AgentTree {"):]
        self.assertIn("Layout.topMargin: 0", tree[:tree.index("agents: pane.stripAgents")])   # (the heading carries the space)

    def test_the_headers_agents_tag_unfolds_its_subagents(self):
        header = PANE[PANE.index("// mode, its plan, its subagents (SessionRow.qml's tags)"):PANE.index("// Its tasks, when it has a task list")]
        tag = header[header.index("readonly property var agents: pane.agents"):]
        tag = tag[:tag.index("\n                }")]
        self.assertIn("clickable: true", tag)
        self.assertIn("onClicked: pane.agentsOpen = !pane.agentsOpen", tag)
        self.assertIn("what each one is doing", tag)

    def test_the_pane_and_the_row_draw_the_same_tree(self):
        tree = (UI / "AgentTree.qml").read_text()
        row = (UI / "SessionRow.qml").read_text()
        self.assertIn("sourceComponent: AgentTree {", row)
        self.assertRegex(row, r"Loader \{[^}]*active: row\.showAgents && row\.agents !== null")   # (made only while shown)
        self.assertNotIn("expandedAgentRuns", row)
        for what in ("root.toggleAgentRun(agentRow.runKey)", "root.openAgentRun(tree.session", "agentRow.modelData.activity",
                     "root.agentNumbers(agentRow.modelData)", "TipArea {"):
            self.assertIn(what, tree)
        self.assertNotIn("PlasmaCore.ToolTipArea", tree)   # (its tooltips show in the chat window too)
        self.assertIn('rowKey: "pane|" + pane.host + "|" + pane.chatId', self.strip())


class VsCodeStripTests(unittest.TestCase):
    def strip(self):
        return CHAT[CHAT.index("function TaskStrip("):CHAT.index("export function ChatView(")]

    def test_the_tab_gets_the_rows_tasks(self):
        pane_ts = (ROOT / "core/src/chatPanes.ts").read_text()   # (Talpy Chat's logic, in the core)
        self.assertIn("tasks: session?.tasks && session.tasks.total > 0 ? session.tasks : null", pane_ts)
        self.assertIn('tasks: Session["tasks"];', (ROOT / "core/src/shared/pane.ts").read_text())

    # (VS Code's and the app's: its tasks' line, its workflows' lines, then its subagents' own line, each only when it
    # has them; what that draws, in real Chromium: app/test/chatPage.test.ts "the strip under a chat's header")
    def test_its_tasks_its_workflows_then_its_subagents_each_a_line_of_its_own(self):
        header = CHAT[CHAT.index("{chat?.tasks ? (\n          <TaskStrip"):CHAT.index('<div class="pane-tabs"')]
        self.assertLess(header.index("<TaskStrip key={chat.chatId}"), header.index("<WorkflowStrip key={chat.chatId}"))
        self.assertLess(header.index("<WorkflowStrip key={chat.chatId}"), header.index("<AgentStrip key={chat.chatId}"))
        self.assertIn("{can.subagents && chat?.agents && chat.agents.total > 0 ? (", header)   # (a new chat: its details folded again)
        self.assertIn("stripOf.chatId === chat.chatId ? stripOf", CHAT)   # (and the strip itself)
        strip = self.strip()
        tasks = strip[:strip.index("// Its subagents, after its tasks")]
        self.assertNotIn("AgentTree", tasks)
        self.assertNotIn("pane-tasks-sub", CHAT)   # (no heading: the subagents have their own line)
        self.assertNotIn(".pane-tasks-sub", (ROOT / "vscode/webview/styles.css").read_text())

    def test_the_subagents_line_its_tree_made_only_when_unfolded(self):
        strip = self.strip()
        agents = strip[strip.index("function AgentStrip("):strip.index("function WorkflowStrip(")]
        self.assertIn('<div class="pane-tasks pane-agents">', agents)
        self.assertIn("const doing = agentsNow(agents);", agents)
        self.assertIn("const line = `Subagents ${agents.done}/${agents.total} · ${doing.what}`;", agents)
        self.assertIn('<span class="pane-tasks-doing">▸ {doing.doing}</span>', agents)
        self.assertIn("I.folded", agents)
        self.assertRegex(agents, re.compile(r"\{open \? \(\s*<div class=\"pane-tasks-list\">\s*<AgentTree tree=\{agents\.tree\} earlier", re.S))
        # (drawn again only when what it shows changes: folded, its words)
        self.assertIn("), [open, line, tip, doing.doing, withKey, tree, host]);", agents)
        self.assertIn('const tree = open ? [', agents)

    def test_each_line_unfolds_what_it_says_and_the_key_the_tasks_else_the_subagents(self):
        strip = self.strip()
        tasks = strip[:strip.index("function AgentStrip(")]
        agents = strip[strip.index("function AgentStrip("):strip.index("function WorkflowStrip(")]
        self.assertIn('keyed(open ? "Fold it" : "Its tasks", "tasks")', tasks)
        self.assertIn('(open ? "Fold it" : "What each of its subagents is doing");', agents)
        self.assertIn('title={withKey ? keyed(tip, "tasks") : tip}', agents)   # (the key's only where it unfolds them)
        self.assertIn('withKey={!chat.tasks}', CHAT)
        self.assertIn('onToggle={() => flipStrip("tasks")}', CHAT)
        self.assertIn('onToggle={() => flipStrip("agents")} host={chat.host}', CHAT)
        key = CHAT[CHAT.index('case "tasks": {'):CHAT.index('case "copyLast"')]
        self.assertIn('flipStrip(chat?.tasks ? "tasks" : "agents");', key)
        # (from what it is by then: a click and a key in one frame each count)
        self.assertIn("setStripOf((was) => {", CHAT[CHAT.index("const flipStrip = "):])

    def test_the_header_and_the_row_put_their_tags_in_one_order(self):
        # (what it is first: where, its mode; then those a click acts on, side by side: Shared, Remote Control, Keeps
        # going, its plan; as in each other)
        row = (ROOT / "vscode/webview/components/SessionRow.tsx").read_text()
        marks = {"row": (row, ["<Tag text={where.tag}", "<Tag text={mode}", "<SharedTag shared={s.shared}",
                               "text={REMOTE_CONTROL_TAG}", "<KeptTag kept={kept}", 'text="Plan"']),
                 "header": (CHAT, ["whereTag(starting", "<Tag text={modeText(chat.mode)}", "<SharedTag shared={chat.shared}",
                                   "text={REMOTE_CONTROL_TAG}", "<KeptTag kept={chat.menu.kept}", 'text="Plan"'])}
        for name, (text, order) in marks.items():
            at = [text.index(m) for m in order]
            self.assertEqual(at, sorted(at), name)
        self.assertLess(row.index("<SharedTag shared={s.shared}"), row.index("text={`Subagents ${agents.done}"))   # (the first click)
        # (a fork of a shared chat says so on both)
        self.assertIn('text={shared.forkOf ? "Shared copy" : "Shared"}', (ROOT / "vscode/webview/components/Tag.tsx").read_text())

    def test_talpy_chat_says_its_subagents_once_on_their_line(self):
        # (the header has no Agents tag, the dashboard's row keeps its own: the line under the header says the count,
        # the bar and what the running one does, unfolds them, and its tooltip says how many did what)
        self.assertNotIn("<Tag text={`Agents ${chat.agents.done}/${chat.agents.total}`}", CHAT)
        agents = self.strip()[self.strip().index("function AgentStrip("):]
        self.assertIn("const tip = `Subagents: ${agents.done} done, ${agents.running} running, ${agents.stopped} stopped", agents)
        row = (ROOT / "vscode/webview/components/SessionRow.tsx").read_text()
        self.assertIn("Subagents ", row)

    def test_a_dashboard_row_shows_its_workflows_then_its_subagents(self):
        row = (ROOT / "vscode/webview/components/SessionRow.tsx").read_text()
        self.assertLess(row.index("{showWorkflows && s.workflows ? ("), row.index("{showAgents && agents ? ("))

    # (the row's tree and Talpy Chat's list them by one rule, agentsListed: on each level the newest first, the running
    # ones before, "Show N earlier subagents" past the 5 newest (the running ones counted, never hidden), an agent's own
    # under it until folded, kept with what's unfolded; vscode/test/agentRun.test.ts)
    def test_the_row_and_the_strip_list_them_by_one_rule(self):
        row = (ROOT / "vscode/webview/components/SessionRow.tsx").read_text()
        tree = (ROOT / "vscode/webview/components/AgentTree.tsx").read_text()
        self.assertIn("<AgentTree tree={agents.tree} earlier now={now} rowKey={rowKey}", row)
        self.assertIn("<AgentTree tree={agents.tree} earlier now={now} rowKey=\"pane\"", CHAT)
        self.assertIn("? agentsListed(tree, (id) => !!opened[agentKidsFoldedKey(rowKey, id)], (parent) => !!opened[agentsEarlierKey(rowKey, parent)])", tree)
        self.assertIn("onClick={() => onToggle(key)}", tree)
        self.assertIn("onClick={() => onToggle(agentKidsFoldedKey(rowKey, a.id))}", tree)
        self.assertNotIn("agentsRunningFirst", CHAT + row + tree)

    def test_the_tab_and_the_row_draw_the_same_tree(self):
        tree = (ROOT / "vscode/webview/components/AgentTree.tsx").read_text()
        self.assertNotIn('from "../env"', tree)          # (the chat tab has its own way back)
        self.assertNotIn("uiState", tree)
        self.assertIn("onOpenRun", tree)
        pane_ts = (ROOT / "core/src/chatPanes.ts").read_text()   # (Talpy Chat's logic, in the core)
        self.assertIn('case "openAgentRun":', pane_ts)
        self.assertIn("AGENT_ID.test(m.agentId)", pane_ts)
        # (an unfolded agent's Open Its Chat, the page's own way in: Talpy Chat's panel, or a row's chat opened on it;
        # its whole run as Markdown from the panel's head)
        self.assertIn("{AGENT_OPEN_CHAT}", tree)
        self.assertIn('class="icon-btn agent-open-chat"', tree)   # (and on each agent's line, folded or not)
        self.assertIn("<Icon name={I.agentChat} />", tree)
        self.assertIn("AgentChatOpen.Provider", (ROOT / "vscode/webview/components/SessionRow.tsx").read_text())
        self.assertIn("AgentChatOpen.Provider", CHAT)
        panel = (ROOT / "vscode/webview/chat/AgentPanel.tsx").read_text()
        self.assertIn('post({ type: "openAgentRun", agentId })', panel)


if __name__ == "__main__":
    unittest.main()
