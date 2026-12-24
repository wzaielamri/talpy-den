// Talpy Chat's bar: one row over a chat's view, the same in a tile of the app's chat area (area/Frame.tsx, with the
// tile's own buttons after the chat's tools) and on the chat page (VS Code's Talpy Chat tab, the app's chat window:
// ChatView.tsx). In it, Talpy Chat's icon, the chat's name, its state with the time its state gives (a pill on the
// editor's ground, in its row's colour; waiting for you, filled with the waiting colour), the machine it runs on, then
// its tools (the view's: text size, Move to a Claude Code Panel, Remote Control, its window or terminal) and its ⋯.
// Nothing goes onto a second row: where it's narrow, its tools hide (styles.css .chat-bar's container queries, the text
// size first) and its ⋯ has them (hiddenTools, read as the menu opens). Its buttons are VS Code's action bar to the keys
// (util/actionBar.ts: one Tab stop, ← →, the tools' too). A right-click on it, or Shift+F10 or the ContextMenu key in
// it, opens the chat's menu (components/ChatMenu.tsx chatMenuOn), at the pointer. Its ground is the chat's colour (the
// chat menu's) mixed into the bar's (barColor; styles.css --bar-tint: as much of it as keeps its text readable in the
// theme), and a tile in a colour is framed in it, as the chat page is (ChatView.tsx's .chat-frame-edge).

import type { JSX } from "preact";
import { colorHex, shownColor } from "../../../core/src/shared/chatColors";
import { containerOf, hostLabel } from "../../../core/src/shared/model";
import type { ChatColor, ShownColor } from "../../../core/src/shared/types";
import type { MenuEntry } from "../components/ContextMenu";
import { AGENT_ICON, Icon, TalpyChatLogo } from "../util/icons";

// Where its tools are (the view draws them: in the page's bar, in a tile's frame's slot), and its action bar's keys
// (util/actionBar.ts): its items, its own buttons and its tools'; the tools hide where it's narrow
export const BAR_TOOLS = "chat-bar-tools";
export const BAR_KEYS = { items: ":scope > button, :scope > .chat-bar-tools button", watch: { hides: ".chat-bar-tools, .chat-bar-optional" } };

// Its ⋯'s last item in VS Code's side bar view, which has no tab to close
export const CLOSE_CHAT = "Close Chat";
export const CLOSE_CHAT_TIP = "Close Chat\nNew Chat takes its place here. The chat isn't stopped: open it again from the dashboard.";
// Its ⋯'s switch of the conversation's width (talpyDen.chatWidth), for every chat: checked, a column of a reading width
// in the middle; else the whole width
export const READABLE_COLUMN = "Readable Column";
export const READABLE_COLUMN_TIP = "Readable Column\nThe conversation in a column of a comfortable reading width, in the middle, in every chat. Off, it fills the window. (The Chat width setting.)";

// The colour you gave it, as its attributes (none without one: a colour it has by itself doesn't show here)
export function barColor(given: ChatColor | null): { "data-bar-color"?: ShownColor; style?: Record<string, string> } {
  const color = shownColor(given);
  return color ? { "data-bar-color": color, style: { "--bar-color": colorHex(color) } } : {};
}

// Where the chat runs, as its tooltip says it: an SSH host or a container, and why what it asks may come late (trouble:
// its host's watcher can't reach it)
export function hostTip(host: string, trouble: string): string {
  return (containerOf(host) ? `This chat runs in ${hostLabel(host)}.` : `This chat runs on the SSH host ${host}.`)
    + (trouble ? `\n\nWhat it asks shows at its next check: Talpy Den can't watch ${hostLabel(host)} right now (${trouble === "check" ? "it couldn't be reached" : trouble}).` : "");
}

// What it says of its chat: Talpy Chat's icon, its name (the page's heading), its state (tone: its row's colour class,
// stateClass; short: its words without the time, where the bar is narrow), the machine it runs on (trouble: its watcher
// can't reach it). legacy: the classes each place had before (the tile's frame's, the page's header's), kept beside
// (agent: another coding agent's chat, its icon in Talpy's head's place: its own (icon: a data:image/svg+xml;base64 URI,
// drawn only as an <img>, never as markup), else the generic one)
export function BarTitle(p: { name: string; state: string; short?: string; tone: string; host?: string; trouble?: string; heading?: boolean;
                              legacy: "area-frame" | "pane"; icon?: string | null; agent?: boolean }): JSX.Element {
  const tile = p.legacy === "area-frame";
  const name = `chat-bar-name ${tile ? "area-frame-name" : "pane-name"}`;
  const short = p.short && p.short !== p.state ? p.short : "";
  const icon = "chat-bar-icon" + (tile ? " area-frame-icon" : "");
  return (
    <>
      {p.icon ? <img class={"icon agent-img chat-bar-agent " + icon} src={p.icon} width={16} height={16} alt="" aria-hidden="true" />
        : p.agent ? <Icon name={AGENT_ICON} class={"chat-bar-agent " + icon} /> : <TalpyChatLogo class={icon} />}
      {p.heading ? <h2 class={name} title={p.name}>{p.name}</h2> : <span class={name} title={p.name}>{p.name}</span>}
      {p.state ? (
        <span class={`chat-bar-state ${tile ? "area-frame-state" : "pane-state"} ${p.tone}`} title={p.state}>
          {short ? <><span class="chat-bar-long">{p.state}</span><span class="chat-bar-short">{short}</span></> : p.state}
        </span>
      ) : null}
      {p.host ? (
        <span class={"chat-bar-host" + (tile ? " area-frame-host" : "") + (p.trouble ? " caution" : "")} title={hostTip(p.host, p.trouble ?? "")}>
          {hostLabel(p.host)}
        </span>
      ) : null}
    </>
  );
}

// The tools its width hides, for its ⋯ (read as the menu opens): each with its button's words, which run it; one that
// can't act now (disabled) greyed out
export function hiddenTools(bar: Element | null): MenuEntry[] {
  const out: MenuEntry[] = [];
  for (const b of bar?.querySelectorAll<HTMLButtonElement>(`.${BAR_TOOLS} button`) ?? []) {
    const label = b.getAttribute("aria-label");
    if (!label || b.getClientRects().length > 0) continue;
    out.push({ id: `tool:${label}`, label, title: b.title || undefined, disabled: b.disabled, run: () => b.click() });
  }
  return out;
}

// A tile's frame's slot, where its view draws its tools (ChatView.tsx): what the frame gives the view (restop: its keys'
// stops set again once the tools are drawn) and what the view gives the frame (items: the view's groups for the ⋯),
// by the slot's element (made by whichever comes first)
export interface BarSlot { restop(): void; items: (() => MenuEntry[][]) | null }
const slots = new WeakMap<Element, BarSlot>();
export function barSlot(el: Element): BarSlot {
  let slot = slots.get(el);
  if (!slot) slots.set(el, (slot = { restop: () => undefined, items: null }));
  return slot;
}
