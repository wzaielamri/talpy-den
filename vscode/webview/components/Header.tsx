import { useLayoutEffect, useRef, useState } from "preact/hooks";
import { colorName, colorVar, hostLabel, summaryParts, summaryText, tooltipLines } from "../../../core/src/shared/model";
import { CHAT_COLORS, type ChatColor, type Counts, type Group, type HostState, type Overall } from "../../../core/src/shared/types";
import { editorTab, post, postApp } from "../env";
import { CODICONS } from "../util/dialogs";
import { useViewVisible } from "../util/petStage";
import { useStore } from "../util/store";
import { setColorFilter, setFocus, setTab, TAB_ORDER, type Tab, uiState } from "../util/ui";
import { I, Icon, type IconName } from "../util/icons";
import { shell } from "../util/shell";
import { words } from "../util/words";
import { AppToolbar } from "./AppToolbar";
import { ContextMenu } from "./ContextMenu";
import { IconButton } from "./IconButton";
import { TalpyIcon } from "./TalpyIcon";

const TABS: Record<Tab, [string, IconName]> = {
  chats: ["Talpy Den", I.chats],
  projects: ["Projects", I.project],
  perms: ["Permissions", I.permissions],
  week: ["Recap", I.recap],
};

// The icon and the summary. In the sidebar the view's title bar has the
// buttons; opened as an editor tab there's no title bar, so they're here.
// In the app, the window has no view title bar of VS Code's: the page draws
// one over the header, as VS Code 1.147 draws its side bar's title over its
// view (its modern UI's .part > .title: the view's name, then its actions),
// with the app's toolbar in it, VS Code's view title buttons and its … menu
// (AppToolbar.tsx): the header's row keeps its room for the tabs, whole at
// the dashboard's first width (440 px) as in VS Code's view of that width.
// With the big Talpy shown the summary is left out: its headline says it.
export function Header(props: {
  overall: Overall;
  counts: Counts;
  groups: Group[];
  hosts: HostState[];
  answered: boolean; // this computer's status came, or a host's
  unavailable: boolean; // no status, and the reason is known
  heroShown: boolean;
  containers?: boolean; // containers are in the hosts picker
  still?: boolean; // Talpy still (talpyDen.talpyLevel): the icon's Talpy holds his look too
}) {
  const visible = useViewVisible();
  const { tab, focus, colors } = useStore(uiState);
  const { overall, counts, groups, hosts } = props;
  const containers = props.containers !== false;
  // "No chats running" only once something answered; until then the list
  // says it's looking. Its tooltip's first line the same words
  const unavailable = !props.answered && props.unavailable;
  const summary = props.answered ? summaryText(counts) : unavailable ? "Status unavailable" : "";
  const tip = tooltipLines(groups, counts, hosts);
  if (unavailable) tip[0] = summary;

  return (
    <>
      {shell === "app" && !editorTab ? (
        // (VS Code's view container's title: "Talpy Den", the extension's viewsContainers' title)
        <div class="view-title">
          <h2 class="view-title-label">Talpy Den</h2>
          <AppToolbar post={postApp} />
        </div>
      ) : null}
      <header class="header">
        <TalpyIcon state={overall} moving={visible && !props.still} />
        {/* The app's name is the first tab: your chats now. The others: your projects (ProjectsView.tsx), the
            permissions you gave (PermsView.tsx), your last 7 days with Claude (WeekView.tsx) */}
        {/* (in a narrow sidebar the tabs not shown are icons, so the Focus button stays in sight) */}
        <div class="tabs" role="tablist">
          {TAB_ORDER.map((t) => [t, ...TABS[t]] as const).map(([t, name, icon]) => (
            <button key={t} type="button" role="tab" aria-selected={tab === t} aria-label={name} class={"tab-btn" + (tab === t ? " on" : "")}
              title={t === "chats" ? tip.join("\n") : name}
              onClick={() => setTab(t)}>
              <Icon name={icon} class="tab-icon" />
              <span class="tab-name">{name}</span>
            </button>
          ))}
        </div>
        <Summary text={props.heroShown && tab === "chats" ? "" : summary} parts={props.answered ? summaryParts(counts) : []}
          none={unavailable ? "failed" : "not-running"} title={tip.join("\n")} />
        {tab === "chats" ? (
          <IconButton
            icon={I.focus}
            label={focus ? "Show everything" : "Focus"}
            title={focus ? "Show everything\nBack to every account, chat, pet and usage bar."
              : "Focus\nOnly what needs you, the chats that finished a turn you haven't looked at yet, and one line for each chat at work."}
            pressed={focus}
            onClick={() => setFocus(!focus)}
          />
        ) : null}
        {tab === "chats" ? <ColorFilter colors={colors} /> : null}
        {editorTab ? (
          <div class="header-actions">
            <IconButton
              icon={I.search}
              label="Find a chat…"
              title={"Find a chat…\nEvery chat with all the words you type in its name, its folder or your prompts, here and on the SSH hosts shown."}
              onClick={() => post({ type: "findChat" })}
            />
            <IconButton
              icon={I.host}
              label={containers ? "SSH hosts and containers…" : "SSH hosts…"}
              title={
                containers
                  ? hosts.length
                    ? `Show Claude on SSH hosts and in containers…\nShowing Claude on ${hosts.map((h) => hostLabel(h.name)).join(", ")}. Click to pick hosts from ~/.ssh/config and containers.`
                    : "Show Claude on SSH hosts and in containers…\nShow the Claude chats of your SSH hosts (from ~/.ssh/config) and of your Docker, Podman or nerdctl containers here too."
                  : hosts.length
                    ? `SSH hosts…\nShowing Claude on ${hosts.map((h) => h.name).join(", ")}. Click to pick hosts from ~/.ssh/config.`
                    : "SSH hosts…\nShow the Claude chats of your SSH hosts (from ~/.ssh/config) here too."
              }
              class={hosts.length ? "with-count" : ""}
              onClick={() => post({ type: "pickHosts" })}
            >
              {hosts.length ? <span class="count">{hosts.length}</span> : null}
            </IconButton>
            <IconButton icon={I.refresh} label="Refresh" onClick={() => post({ type: "refresh" })} />
            <IconButton icon={I.settings} label="Settings" title={words(shell).settingsTitle} onClick={() => post({ type: "openSettings" })} />
          </div>
        ) : null}
      </header>
    </>
  );
}

// Filter by Color (only the red chats, say): VS Code's filter codicon, its filter-filled and pressed while a filter
// is on (as VS Code shows its toggled filters: testing's Filter Coverage to Test, icon filter, toggled filterFilled);
// its menu VS Code's context menu (ContextMenu.tsx, under the button, its end at the button's): VS Code's eight colours
// as check items, by their names (more than one at once), a line, then VS Code's Clear Filters (markers/browser/
// markersView clearFilter, also settingsEditor2's), greyed with none picked. Each colour's name has its dot before
// it, the dot a chat's row shows (ContextMenu's entry dot: VS Code's group colour picker shows each colour so too). An item closes the menu, as VS Code's
// menus' do. VS Code's views filter with "More Filters..." beside a text box (views/viewFilter): this one filters by
// colour alone, so its button says so, as VS Code's Filter by Workspace and Filter by Inactivity say theirs.
// Kept in the page's state, as Focus is (ui.colors: util/ui.ts); the lists keep only what
// colorShown says (GroupSection, HostSection, RecentChats, FocusView)
const FILTER_BY_COLOR = "Filter by Color";
const CLEAR_FILTERS = "Clear Filters";

function ColorFilter({ colors }: { colors: readonly ChatColor[] }) {
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const on = colors.length > 0;
  const toggled = (c: ChatColor) => (colors.includes(c) ? colors.filter((x) => x !== c) : [...colors, c]);
  return (
    <>
      <button ref={button} type="button" class="icon-btn" title={FILTER_BY_COLOR} aria-label={FILTER_BY_COLOR} aria-haspopup="menu"
        aria-expanded={open} aria-pressed={on} onClick={() => setOpen(!open)}>
        <Icon name={CODICONS[on ? "filter-filled" : "filter"]} />
      </button>
      {open && button.current ? (
        <ContextMenu label={FILTER_BY_COLOR} at={{ under: button.current }} onClose={() => setOpen(false)}
          groups={[
            CHAT_COLORS.map((c) => ({ id: c, label: colorName(c), dot: { id: c, color: colorVar(c) }, checked: colors.includes(c),
              run: () => setColorFilter(toggled(c)) })),
            [{ id: "clear", label: CLEAR_FILTERS, disabled: !on, run: () => setColorFilter([]) }],
          ]} />
      ) : null}
    </>
  );
}

// The summary in the room the tabs leave: its words where they fit; else each count with its state's dot, as the rows'
// (3 orange, 2 blue), or with no count a dot alone (none: No chats running's grey, Status unavailable's red); else the
// most urgent one's alone; else none, never a cut one. Its words stay its tooltip's and a screen reader's at every width.
// (Each form is measured where it isn't shown, as the room or the words change: before it's drawn, so it never shows
// cut first)
type Fit = "words" | "dots" | "one" | "none";
function Summary({ text, parts, none, title }: { text: string; parts: ReturnType<typeof summaryParts>; none: "not-running" | "failed"; title: string }) {
  const box = useRef<HTMLSpanElement>(null);
  const [fit, setFit] = useState<Fit>("words");
  const marks = parts.length ? parts.map((p) => ({ state: p.state as string, n: String(p.n) })) : [{ state: none, n: "" }];
  const key = marks.map((p) => `${p.state}${p.n}`).join(" ");
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return undefined;
    const measure = () => {
      const room = el.clientWidth;
      const words = el.querySelector(".summary-long")?.getBoundingClientRect().width ?? 0;
      const counts = [...el.querySelectorAll(".summary-count")];
      const gap = counts.length > 1 ? parseFloat(getComputedStyle(counts[0].parentElement!).columnGap) || 0 : 0;
      const dots = counts.reduce((w, c) => w + c.getBoundingClientRect().width, 0) + gap * (counts.length - 1);
      const one = counts[0]?.getBoundingClientRect().width ?? 0;
      setFit(words <= room + 0.5 ? "words" : dots <= room + 0.5 ? "dots" : one <= room + 0.5 ? "one" : "none");
    };
    measure();
    const sized = new ResizeObserver(measure);
    sized.observe(el);
    return () => sized.disconnect();
  }, [text, key]);
  return (
    <span ref={box} class={"summary fit-" + fit} title={title}>
      <span class="summary-long">{text}</span>
      {text ? (
        <span class="summary-short" aria-hidden="true">
          {marks.map((p) => <span key={p.state} class={`summary-count st-${p.state}`}><span class="focus-dot" />{p.n}</span>)}
        </span>
      ) : null}
    </span>
  );
}
