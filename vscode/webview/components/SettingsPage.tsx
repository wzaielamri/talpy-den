// The app's settings page, in place of VS Code's Settings editor (the app has none): the dashboard's page shows it,
// instead of the dashboard, on appShow settings (main.tsx: Open Settings, the tray's, a link to one setting), from the
// settings the app's host sends (appSettings: each page as it opens, every page after each change). It looks and works
// as VS Code's Settings editor, in the same theme variables (--vscode-settings-*):
// - the search box on top ("Search settings"; "N Settings Found" while it searches; its Clear Settings Search Input), a
//   Back link to the dashboard beside it and a close button at its end;
// - under the Color theme setting (the app's Appearance, first), which theme the app's colours are and why (appTheme,
//   themeLine), told again on each change, as the setting's own value is;
// - it closes as VS Code 1.147's Settings, a modal over its window, closes (read there: its title's Close Modal Editor
//   (Escape), and Escape wherever the keyboard is in it, its search box too, with words in it): Escape anywhere on the
//   page (a click on its text leaves the keyboard on the page itself, as VS Code's rows take it), the close button, and
//   the app's Back link; a menu open on it (a row's gear's) takes its Escape first;
// - a list of the sections at its left (VS Code's table of contents, as its Settings editor has it; Plasma's page per
//   category): a click on one shows it, its heading at the top under the search box; the section at the top is the one
//   highlighted as the page scrolls (VS Code's: the section of the first row in view; one clicked stays highlighted
//   while the page is where the click put it, the last ones too, which can't scroll to the top); while it searches,
//   only the sections it found something in, each with its count. The keyboard: Tab reaches it (one stop, the
//   highlighted section), ↑ ↓ (← →) Home End go through it, showing each, Enter shows one and goes to its first
//   setting. Narrower than 700 px (VS Code's settings editor's narrow width, where VS Code hides its list; the app's
//   dashboard window is 440 px at first) the list is a strip of tabs under the search box instead, staying there too
//   (SettingsToc);
// - the sections in the schema's order (the app's Appearance first: settingsPage.ts FIRST_SECTIONS), each a heading;
//   each row its title with its section in bold ("General: Recent chats"), its description, its control (a checkbox with the description beside it, a choice, a number field with
//   its bounds, a text field, a list's text one item a line); the bar at its left while the file sets it; its gear
//   (More Actions... (Shift+F9), as VS Code's settings toolbar titles it), shown on the row's hover or focus, its menu
//   VS Code's context menu (ContextMenu.tsx: its look and keys) with Reset Setting, Shift+F9 on the row with the
//   keyboard opening it at its gear (VS Code's Show Setting Context Menu); the row the keyboard is in (or a link
//   named) in the focused row's colours;
// - a change is written at once (a checkbox, a choice: as you set it; a field's text a second after the last key, or as
//   you leave it), refused under the row with why where it isn't one the setting takes, the file left as it was;
// - a settings file that can't be read: a banner says why, and every control is disabled (nothing is written to it);
// - the rows the core fills in (core/src/settingRows.ts: the phones' drop-down and Send a Test, keyboard
//   answers, Show SSH Hosts and Containers…): each asked for once each time the page is shown, as it comes into view
//   (settingRow load, to the window's session, not the app's host), drawn from what the session tells (settingRow),
//   each ask of theirs the session's to decide; under Old chats, how many chats each agent has stored (StoredChats.tsx);
// - before Chats, the Agents section (AgentsPage.tsx: Claude and its accounts, the agents you added on each machine, the
//   model servers), the window's session's too (a file that can't be read leaves its sign-ins on); a search lists it when
//   its words are about it, counted as one; Agents… and Add Agent… open the page at it (AT_AGENTS, ADD_AGENT_ON).
// VS Code's page never shows it: VS Code never sends appShow or appSettings (its gear opens VS Code's own editor).

import type { ComponentChildren } from "preact";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { agentsAt as agentsAsked } from "../../../core/src/shared/agentsAt";
import type { AppHostMessage, AppPageMessage } from "../../../core/src/shared/app";
import { AGENTS_SECTION, agentsMatch } from "../util/agentsPage";
import { CODICONS } from "../util/dialogs";
import { AgentsPage } from "./AgentsPage";
import { ContextMenu } from "./ContextMenu";
import { StoredChats } from "./StoredChats";
import { I, Icon } from "../util/icons";
import { shell } from "../util/shell";
import {
  actionAsk, agentsAt, brokenText, CLEAR_SEARCH, CLOSE, type Draft, draftsDueIn, fieldText, fieldValue, foundText, keptDrafts, keptProblems, type LiveRow, loadAsk, matches,
  MODIFIED, MORE_ACTIONS, MORE_ACTIONS_TITLE, type Problem, problemAbout, queriedKey, rowActions, type RowAsk, rowChoices, rowDescription, rowKind, rowTitle,
  rowValue, rowWaits, SEARCH_PLACEHOLDER, settingMenu, settingSections, type SettingRow, switchAsk, themeLine, toldRow, typedWriteMs,
} from "../util/settingsPage";
import type { AppTheme } from "../../../core/src/shared/theme";
import type { HostMessage, WebviewMessage } from "../../../core/src/shared/types";
import { createStore, useStore } from "../util/store";
import { onPageScroll, pageAtEnd, pageScrollBy, pageScrollTo, pageScrollTop } from "../util/pageScroll";

export type ToldSettings = Extract<AppHostMessage, { type: "appSettings" }>;

// What the app's host last sent, and each time it asked for the page (key: Open Settings' query; at: a new one each
// time, so the same query asked again reveals its row again)
export const settingsTold = createStore<ToldSettings | null>(null);
export const settingsShown = createStore<{ key?: string; at: number } | null>(null);
// (the theme the app's colours follow, as the app's host last told it: appTheme)
export const themeTold = createStore<AppTheme | null>(null);
// (the rows the core fills in, each as the session last told it: settingRow, by key; toldRow keeps its choices and
// value when a message brings none)
export const rowsTold = createStore<Record<string, LiveRow>>({});
export function gotSettingRow(m: Extract<HostMessage, { type: "settingRow" }>): void {
  rowsTold.set({ ...rowsTold.get(), [m.key]: toldRow(rowsTold.get()[m.key], m) });
}

// (VS Code's codicons: its checkbox's tick, its settings' gear)
const TICK = CODICONS.check;
const GEAR = CODICONS["settings-gear"];
const CLEAR = CODICONS["clear-all"];

const sameValue = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

// (the setting whose row says which theme the app's colours are: schema.ts colorTheme)
const THEME_SETTING = "colorTheme";
// (the setting whose row shows how many chats are stored: StoredChats.tsx)
const STORED_SETTING = "oldChats";

// (VS Code's name for its Settings editor's table of contents)
const TOC_LABEL = "Settings Table of Contents";

// A section's element on the page, by its title
const sectionEl = (title: string) => document.querySelector<HTMLElement>(`.settings-group[data-section="${CSS.escape(title)}"]`);
// Whether the sections' list is the narrow page's strip under the header (as wide as the page), not the column at its left
const isStrip = (toc: HTMLElement) => !!toc.parentElement && toc.offsetWidth >= toc.parentElement.clientWidth - 1;
// The bottom of what stays at the page's top as it scrolls (the header, the search box; under it on a narrow page, the
// sections' strip): what's under it is in view
const stuckBottom = () => {
  const header = document.querySelector(".settings-header")?.getBoundingClientRect().bottom ?? 0;
  const toc = document.querySelector<HTMLElement>(".settings-toc");
  return toc && isStrip(toc) ? Math.max(header, toc.getBoundingClientRect().bottom) : header;
};
// How far a section's heading is under that line (0: right under it)
const headingAt = (section: HTMLElement) => section.getBoundingClientRect().top - stuckBottom();
// The page's width, that line, which a resize moves (across the narrow page's width, the sections' list becomes the
// strip under the header, or the column again), and the settings' height: what changes with no scroll of yours
const layoutNow = () => `${innerWidth} ${stuckBottom()} ${document.querySelector(".settings-list")?.getBoundingClientRect().height ?? 0}`;

// post: to the app's host (a setting's value); postCore: to the window's session (a row the core fills in: settingRow)
export function SettingsPage({ post, postCore, onBack }: { post: (m: AppPageMessage) => void; postCore: (m: WebviewMessage) => void; onBack: () => void }) {
  const told = useStore(settingsTold);
  const shown = useStore(settingsShown);
  const theme = useStore(themeTold);
  const live = useStore(rowsTold);
  const asked = useRef<{ at: number; keys: Set<string> } | null>(null); // (the rows asked for since the page was shown)
  const [query, setQuery] = useState("");
  const [focused, setFocused] = useState<string | null>(null); // (the row the keyboard is in, or a link named)
  const [drafts, setDrafts] = useState<Record<string, Draft>>({}); // (values set here the host hasn't told back yet)
  const [problems, setProblems] = useState<Record<string, Problem>>({}); // (why a row's value isn't written, and what about)
  const [menu, setMenu] = useState<string | null>(null); // (the row whose gear's menu is open)
  const search = useRef<HTMLInputElement>(null);
  const [reveal, setReveal] = useState<{ key: string; at: number } | null>(null); // (a row to bring into view, each time a link asks; "": Agents)
  const [adding, setAdding] = useState<{ host: string; at: number } | null>(null);
  const page = useRef<HTMLDivElement>(null);
  const narrow = useNarrow(page);

  // The host told what is: a value set here shows till it's told back or refused (a post about something else may come
  // first); a problem stays while it's about what is, and the host's refusals come with it
  useEffect(() => {
    if (!told) return;
    setDrafts((now) => keptDrafts(now, told, performance.now(), shell));
    setProblems((now) => keptProblems(now, told));
  }, [told]);
  // (a draft due with no post of the host's to drop it, a write that brought none: dropped then all the same)
  useEffect(() => {
    const due = draftsDueIn(drafts, performance.now());
    if (due === null || !told) return undefined;
    const timer = setTimeout(() => setDrafts((now) => keptDrafts(now, told, performance.now(), shell)), due + 1);
    return () => clearTimeout(timer);
  }, [drafts, told]);

  // Shown (again): as Open Settings asked. Its query in the search box, as VS Code's (a link to one setting: that
  // setting's id, its row highlighted, in view); none, an empty search: closed, its search is emptied, as VS Code
  // 1.147's Settings modal opens again with none (read there: closed with words in its search box, it reopens empty).
  // The search box has the keyboard
  useEffect(() => {
    if (!shown) {
      setQuery("");
      return;
    }
    const agents = agentsAsked(shown.key);
    if (agents) {
      setQuery("");
      setReveal({ key: "", at: shown.at });
      setAdding(agents.add !== undefined ? { host: agents.add, at: shown.at } : null);
    } else if (shown.key) {
      setQuery(shown.key);
      const key = queriedKey(shown.key);
      if (key) {
        setFocused(key);
        setReveal({ key, at: shown.at }); // (a new one each time: the same link again reveals its row again)
      }
    }
    setMenu(null);
    search.current?.focus({ preventScroll: true });
  }, [shown]);

  // The rows the core fills in, each asked for as it comes into view (its choices, a system row's value, whether a
  // button's ask runs): once each time the page is shown, never while it's hidden, nor for a row nobody scrolled to (the
  // phones' list runs kdeconnect-cli, which starts KDE Connect for one who keeps it off, and it then announces the
  // computer on the network). One IntersectionObserver over the rows drawn and not asked yet, made again as the rows
  // drawn change (the settings told, a search), gone once each was asked or the page hidden
  useEffect(() => {
    if (!shown || !told) return undefined;
    if (asked.current?.at !== shown.at) asked.current = { at: shown.at, keys: new Set() };
    const keys = asked.current.keys;
    const asks = new Map<Element, RowAsk>();
    for (const spec of told.settings) {
      const ask = keys.has(spec.key) ? null : loadAsk(spec);
      const row = ask && document.querySelector(`.setting-item[data-key="${CSS.escape(spec.key)}"]`);
      if (ask && row) asks.set(row, ask);
    }
    if (!asks.size) return undefined;
    const seen = new IntersectionObserver((entries) => {
      for (const entry of entries) {
        const ask = asks.get(entry.target);
        if (!entry.isIntersecting || !ask) continue;
        asks.delete(entry.target);
        seen.unobserve(entry.target);
        if (keys.has(ask.key)) continue;
        keys.add(ask.key);
        postCore(ask);
      }
      if (!asks.size) seen.disconnect();
    });
    for (const row of asks.keys()) seen.observe(row);
    return () => seen.disconnect();
  }, [shown, told, query]);

  // (once its row is drawn: the settings may come after the link)
  useLayoutEffect(() => {
    if (!reveal) return;
    const row = reveal.key ? document.querySelector(`.setting-item[data-key="${CSS.escape(reveal.key)}"]`) : sectionEl(AGENTS_SECTION);
    if (!row) return;
    setReveal(null);
    // (at the top, under the search box: as VS Code reveals a setting it was asked for)
    pageScrollBy(row.getBoundingClientRect().top - stuckBottom());
  }, [reveal, told]);

  const sections = useMemo(() => {
    if (!told) return [];
    const values = { ...told.values, ...Object.fromEntries(Object.entries(drafts).map(([key, draft]) => [key, draft.value])) };
    return settingSections(told.settings, values, told.set, shell);
  }, [told, drafts]);
  const shownSections = sections
    .map((s) => ({ title: s.title, rows: s.rows.filter((row) => matches(row, query)) }))
    .filter((s) => s.rows.length > 0);
  // (the Agents section, before Chats: once the settings are there, and while a search's words are about it)
  const agents = !!told && agentsMatch(query);
  const before = agentsAt(sections.map((s) => s.title));
  const first = shownSections.filter((s) => before.includes(s.title));
  const rest = shownSections.filter((s) => !before.includes(s.title));
  const entries = (list: typeof shownSections) => list.map((s) => ({ title: s.title, count: s.rows.length }));
  const toc = [...entries(first), ...(agents ? [{ title: AGENTS_SECTION, count: 1 }] : []), ...entries(rest)];
  const found = toc.reduce((n, s) => n + s.count, 0);
  const broken = told?.broken ?? null;

  // (what it finds, from the top: as VS Code's search shows its results)
  const searched = (text: string) => {
    setQuery(text);
    pageScrollTo(0);
  };
  const set = (key: string, value: unknown) => {
    setDrafts((now) => ({ ...now, [key]: { value, at: performance.now() } }));
    setProblems((now) => {
      if (!(key in now)) return now;
      const next = { ...now };
      delete next[key];
      return next;
    });
    post({ type: "appSetting", key, value });
  };
  // (the page's own: a field's text that isn't a value the setting takes, about the value the host told)
  const problem = (key: string, why: string | undefined) => setProblems((now) => {
    if (now[key]?.why === why) return now;
    const next = { ...now };
    if (why === undefined || !told) delete next[key];
    else next[key] = { why, about: problemAbout(key, told) };
    return next;
  });

  const section = (group: (typeof shownSections)[number]) => (
    <section key={group.title} class="settings-group" data-section={group.title}>
      <h2 class="settings-group-title">{group.title}</h2>
      {group.rows.map((row) => (
        <SettingItem key={row.spec.key} row={{ ...row, problem: problems[row.spec.key]?.why }} disabled={broken !== null}
          live={live[row.spec.key]}
          note={row.spec.key === THEME_SETTING && theme ? themeLine(theme) : undefined}
          focused={focused === row.spec.key} menuOpen={menu === row.spec.key}
          onFocus={() => setFocused(row.spec.key)}
          onMenu={(open) => setMenu(open ? row.spec.key : null)}
          onSet={(value) => set(row.spec.key, value)}
          onAsk={postCore}
          onProblem={(why) => problem(row.spec.key, why)}>
          {row.spec.key === STORED_SETTING ? <StoredChats shown={shown} post={postCore} disabled={broken !== null} /> : null}
        </SettingItem>
      ))}
    </section>
  );
  return (
    // (Escape, wherever the keyboard is on it: closed, as VS Code's Settings modal; what holds its own Escape, a row's
    // gear's menu, stops it first)
    <div ref={page} class={"settings-page" + (narrow ? " narrow" : "")} tabIndex={-1} onKeyDown={(e) => {
      if (e.key !== "Escape" || e.defaultPrevented || e.ctrlKey || e.altKey || e.metaKey || e.shiftKey) return;
      e.preventDefault();
      onBack();
    }}>
      <div class="settings-header">
        <button type="button" class="settings-back" onClick={onBack}>Back</button>
        <div class="settings-search">
          <input ref={search} type="text" class="settings-search-input" placeholder={SEARCH_PLACEHOLDER} aria-label={SEARCH_PLACEHOLDER}
            spellcheck={false} value={query}
            onInput={(e) => searched(e.currentTarget.value)} />
          <div class="settings-search-widgets">
            {query ? <span class="settings-count" aria-live="polite">{foundText(found)}</span> : null}
            <button type="button" class="icon-btn settings-clear" title={CLEAR_SEARCH} aria-label={CLEAR_SEARCH} disabled={!query}
              onClick={() => {
                searched("");
                search.current?.focus();
              }}>
              <Icon name={CLEAR} />
            </button>
          </div>
        </div>
        <button type="button" class="icon-btn settings-close" title={CLOSE} aria-label={CLOSE} onClick={onBack}>
          <Icon name={I.close} />
        </button>
      </div>
      {broken !== null ? <div class="msg error settings-broken" role="alert">{brokenText(broken)}</div> : null}
      <div class="settings-body">
        {toc.length ? <SettingsToc sections={toc} searching={!!query.trim()} active={shown !== null} /> : null}
        <div class="settings-list">
          {first.map(section)}
          {/* (kept while a search leaves it out, hidden: what's picked and typed in it stays, and it isn't asked again) */}
          {told ? <AgentsPage shown={shown} adding={adding} post={postCore} hidden={!agents} fileBroken={broken !== null} /> : null}
          {rest.map(section)}
          {told && found === 0 ? <div class="settings-none">{foundText(0)}</div> : null}
        </div>
      </div>
    </div>
  );
}

// Whether the page is narrower than VS Code's settings editor's narrow width (700 px), where the sections' list is a
// strip of tabs: told by its size's changes alone (a ResizeObserver; the window's, or the dashboard's column beside the
// chat area), never polled. Not a CSS container query: a container is the containing block of what's fixed in it, the
// rows' menus too, which are placed by the window's coordinates
const NARROW_PX = 700;
function useNarrow(el: { current: HTMLElement | null }): boolean {
  const [narrow, setNarrow] = useState(false);
  useLayoutEffect(() => {
    const page = el.current;
    if (!page) return undefined;
    const sized = new ResizeObserver(() => setNarrow(page.clientWidth > 0 && page.clientWidth < NARROW_PX));
    sized.observe(page);
    return () => sized.disconnect();
  }, []);
  return narrow;
}

// The sections' list at the page's left, VS Code's Settings editor's table of contents (its look: each section a line,
// the one at the top bold in the headers' colour; while it searches, each with its count); on a narrow page, a strip of
// tabs under the header, wrapping, the one at the top marked as the dashboard's tabs mark theirs (styles.css). The
// section at the top is the one of the first row in view under the header (VS Code's), or the one clicked while the
// page is where the click put it: kept there while the settings change height around it (a section's answer coming,
// such as the Agents section's cards above Chats, or the section itself getting shorter at the page's end) and as
// the page is resized (made narrow, its list the strip under the header, or wide again), till the page is scrolled or
// you change something above it; followed only while the page shows, a frame at most per scroll, resize or change of
// height, never on a timer, and only the list draws again. One stop for Tab, the highlighted section (or
// the last one the keyboard was on); ↑ ↓ (← →) Home End move through it and show each, as VS Code's shows the one its
// focus moves to; Enter or Space shows one and puts the keyboard on its first setting
function SettingsToc(p: { sections: { title: string; count: number }[]; searching: boolean; active: boolean }) {
  const [current, setCurrent] = useState<string | null>(null);
  const [keyAt, setKeyAt] = useState<string | null>(null); // (the entry the keyboard was on)
  // (the section clicked: where the click put its heading under the line that stays at the top, 0 at it, more for one
  // that can't scroll that far up; and the page's scroll and layout as it was last kept there)
  const pinned = useRef<{ title: string; top: number; at: number; layout: string } | null>(null);
  const nav = useRef<HTMLElement>(null);
  const titles = p.sections.map((s) => s.title);
  const stop = keyAt !== null && titles.includes(keyAt) ? keyAt : current !== null && titles.includes(current) ? current : titles[0];

  useEffect(() => {
    const el = nav.current;
    if (!p.active || !el) return undefined;
    pinned.current = null; // (shown again, or a search's sections: no click yet)
    let frame = 0;
    const sync = () => {
      frame = 0;
      const pin = pinned.current;
      const section = pin && sectionEl(pin.title);
      // (where the click put it: not scrolled since; or its heading where the click put it, Chromium having moved the page
      // to keep what's in view in place as something changed height; or moved up to the page's end, the settings now
      // shorter than its scroll was, before the heading could be put back: the page laid out before the frame)
      // The page resized since (made narrow or wide, which moves the line, and the page with it), or the settings changed
      // height (a section's answer drawn this frame, before the observer below hears of it): its heading put back where
      // the click put it, as far as the page scrolls, still marked
      const layout = layoutNow();
      if (pin && section?.getClientRects().length && layout !== pin.layout) {
        pageScrollBy(headingAt(section) - pin.at);
        pinned.current = { ...pin, top: pageScrollTop(), layout };
        return setCurrent(pin.title);
      }
      const top = pageScrollTop();
      if (pin && section && (Math.abs(top - pin.top) <= 1 || Math.abs(headingAt(section) - pin.at) <= 1 || (top < pin.top && pageAtEnd()))) {
        pinned.current = { ...pin, top };
        return setCurrent(pin.title);
      }
      pinned.current = null;
      const line = stuckBottom() + 1;
      const first = [...document.querySelectorAll<HTMLElement>(".settings-group")].find((g) => g.getBoundingClientRect().bottom > line);
      setCurrent(first?.dataset.section ?? null);
    };
    const later = () => {
      if (!frame) frame = requestAnimationFrame(sync);
    };
    const off = onPageScroll(later);
    // (the page made narrow or wide: the strip's height moves the line; the window's own resize, the page's width)
    const sized = new ResizeObserver(later);
    sized.observe(el);
    addEventListener("resize", later);
    // (the settings grown or shrunk while a section clicked is shown: its heading put back where the click put it, where
    // something added above it in view, or under it, would have moved it, as far as the page scrolls)
    const list = document.querySelector(".settings-list");
    const changed = new ResizeObserver(() => {
      const pin = pinned.current;
      const section = pin && sectionEl(pin.title);
      if (!pin || !section?.getClientRects().length) return;
      pageScrollBy(headingAt(section) - pin.at);
      pinned.current = { ...pin, top: pageScrollTop(), layout: layoutNow() };
    });
    if (list) changed.observe(list);
    // (your own input in the settings above the section clicked, a click, a key or the keyboard moved there: it's held
    // no longer, as a scroll ends it, so what you change there stays where it is, not scrolled away to keep the heading
    // where the click put it. Input in the section or under it changes nothing above its heading: it's still held)
    const own = (e: Event) => {
      const section = pinned.current && sectionEl(pinned.current.title);
      if (!section || !(e.target instanceof Node)) return;
      const where = section.compareDocumentPosition(e.target);
      if (where & Node.DOCUMENT_POSITION_PRECEDING && !(where & Node.DOCUMENT_POSITION_CONTAINS)) pinned.current = null;
    };
    const INPUT = ["pointerdown", "keydown", "focusin"];
    for (const type of INPUT) list?.addEventListener(type, own, true);
    sync();
    return () => {
      off();
      sized.disconnect();
      removeEventListener("resize", later);
      changed.disconnect();
      for (const type of INPUT) list?.removeEventListener(type, own, true);
      if (frame) cancelAnimationFrame(frame);
    };
  }, [p.active, titles.join("\n")]);

  // A section shown: its heading at the top under the header (as far as the page scrolls), highlighted; with focus,
  // the keyboard on its first setting's control
  const show = (title: string, focus: boolean) => {
    const el = sectionEl(title);
    if (!el) return;
    pageScrollBy(headingAt(el));
    pinned.current = { title, top: pageScrollTop(), at: headingAt(el), layout: layoutNow() };
    setCurrent(title);
    if (focus) el.querySelector<HTMLElement>(".setting-item :is(input, select, textarea)")?.focus({ preventScroll: true });
  };
  const go = (title: string) => {
    setKeyAt(title);
    nav.current?.querySelector<HTMLElement>(`.settings-toc-entry[data-section="${CSS.escape(title)}"]`)?.focus();
    show(title, false);
  };
  const keys = (e: KeyboardEvent) => {
    if (e.ctrlKey || e.altKey || e.metaKey) return;
    const at = Math.max(0, titles.indexOf(stop));
    const to = e.key === "ArrowDown" || e.key === "ArrowRight" ? Math.min(titles.length - 1, at + 1)
      : e.key === "ArrowUp" || e.key === "ArrowLeft" ? Math.max(0, at - 1)
      : e.key === "Home" ? 0 : e.key === "End" ? titles.length - 1 : -1;
    if (to >= 0) {
      e.preventDefault();
      go(titles[to]);
    } else if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      show(stop, true);
    }
  };
  return (
    <nav ref={nav} class="settings-toc" aria-label={TOC_LABEL}>
      <div class="settings-toc-list" role="listbox" aria-label={TOC_LABEL} onKeyDown={keys}>
        {p.sections.map((s) => (
          <div key={s.title} class={"settings-toc-entry" + (s.title === current ? " selected" : "")} role="option" data-section={s.title}
            aria-selected={s.title === current} tabIndex={s.title === stop ? 0 : -1}
            onFocus={() => setKeyAt(s.title)}
            onClick={() => {
              setKeyAt(s.title);
              show(s.title, false);
            }}>
            <span class="settings-toc-label">{s.title}</span>
            {p.searching ? <span class="settings-toc-count"> ({s.count})</span> : null}
          </div>
        ))}
      </div>
    </nav>
  );
}

interface ItemProps {
  row: SettingRow;
  disabled: boolean; // (the file can't be read)
  live?: LiveRow; // (a row the core fills in, as it last told it)
  note?: string; // (a line under its control: the Color theme's, which theme that gives)
  children?: ComponentChildren; // (what the row shows under all that: Old chats' stored chats)
  focused: boolean;
  menuOpen: boolean;
  onFocus(): void;
  onMenu(open: boolean): void;
  onSet(value: unknown): void; // undefined: Reset Setting
  onAsk(ask: RowAsk): void; // (a row the core fills in: one of its buttons, a system row's switch)
  onProblem(why: string | undefined): void;
}

// One setting, as VS Code's Settings editor draws it. A row the core fills in: a drop-down of the core's
// choices, "Loading…" (and the drop-down off) till they come; its buttons under its control (secondary, off till the
// core told the row and while one runs), what the core said under them in the description's colour; a system row's
// checkbox, its value the
// core's (off till told), no bar and no gear (it isn't the file's)
function SettingItem(p: ItemProps) {
  const { row, live } = p;
  const spec = row.spec;
  const { category, label } = rowTitle(row);
  const description = rowDescription(row, shell);
  const kind = rowKind(spec);
  const id = `setting-${spec.key}`;
  const value = rowValue(row, live);
  const waits = rowWaits(row, live);
  // (a system row's isn't the file's: a file that can't be read doesn't stop it)
  const off = spec.system ? waits : p.disabled || waits;
  const actions = rowActions(row, live);
  const menu = settingMenu(row);
  return (
    <div class={"setting-item setting-item-" + kind + (row.set ? " is-configured" : "") + (p.focused ? " focused" : "")} data-key={spec.key}
      onFocusIn={p.onFocus} onMouseDown={p.onFocus}
      onKeyDown={(e) => {
        // (Shift+F9: its gear's menu, as VS Code's Show Setting Context Menu opens the focused row's at its toolbar)
        if (e.key !== "F9" || !e.shiftKey || e.ctrlKey || e.altKey || e.metaKey) return;
        e.preventDefault();
        p.onMenu(true);
      }}>
      {row.set ? <div class="setting-item-modified-indicator" title={MODIFIED} /> : null}
      <div class="setting-item-title" id={`${id}-title`}>
        <span class="setting-item-category">{category}</span>
        <span class="setting-item-label">{label}</span>
      </div>
      {kind === "bool" ? (
        <label class="setting-item-value-description">
          <span class="setting-checkbox">
            <input type="checkbox" class="setting-value-checkbox" checked={value === true} disabled={off} aria-labelledby={`${id}-title`}
              aria-describedby={`${id}-description`}
              onChange={(e) => (spec.system ? p.onAsk(switchAsk(row, e.currentTarget.checked)) : p.onSet(e.currentTarget.checked))} />
            {value === true ? <Icon name={TICK} /> : null}
          </span>
          <span class="setting-item-description" id={`${id}-description`}>{description}</span>
        </label>
      ) : (
        <>
          <div class="setting-item-description" id={`${id}-description`}>{description}</div>
          <div class="setting-item-value">
            {kind === "enum" || kind === "choices" ? (
              <select class="setting-select" value={String(row.value)} disabled={off} aria-labelledby={`${id}-title`}
                aria-describedby={`${id}-description`} onChange={(e) => p.onSet(e.currentTarget.value)}>
                {kind === "choices"
                  ? rowChoices(row, live).map((c) => <option key={c.value} value={c.value}>{c.label}</option>)
                  : (spec.enum ?? []).map((v, i) => <option key={v} value={v}>{spec.enumLabels?.[i] ?? v}</option>)}
              </select>
            ) : (
              <SettingField row={row} kind={kind} disabled={p.disabled} labelledBy={`${id}-title`} describedBy={`${id}-description`}
                onSet={p.onSet} onProblem={p.onProblem} />
            )}
          </div>
        </>
      )}
      {row.problem ? <div class="setting-item-validation-message" role="alert">{row.problem}</div> : null}
      {actions.length ? (
        <div class="setting-item-actions">
          {actions.map((a) => (
            <button key={a.id} type="button" class="btn secondary setting-item-action" disabled={a.disabled}
              onClick={() => p.onAsk(actionAsk(row, a.id))}>{a.label}</button>
          ))}
        </div>
      ) : null}
      {live?.said ? <div class="setting-item-said" aria-live="polite">{live.said}</div> : null}
      {p.note ? <div class="setting-item-note settings-theme" aria-live="polite">{p.note}</div> : null}
      {p.children}
      {/* (last, as VS Code's toolbar: the keyboard goes to the control, then the gear; it's drawn at the row's left; a
          system row has none: nothing of the file's to reset) */}
      {menu.length ? <SettingGear row={row} disabled={p.disabled} open={p.menuOpen} onMenu={p.onMenu} onReset={() => p.onSet(undefined)} /> : null}
    </div>
  );
}

// A number field (with its bounds), a text field or a list's text (one item a line): what's typed is checked as it's
// typed (VS Code's words under it), and written a second after the last key, or as the field is left; one written only
// as it's left (the global shortcut's key: typedWriteMs), as the keyboard leaves it, as the page is put away, or as
// it goes
function SettingField(p: { row: SettingRow; kind: "number" | "text" | "list"; disabled: boolean; labelledBy: string; describedBy: string;
                           onSet(value: unknown): void; onProblem(why: string | undefined): void }) {
  const { row, kind } = p;
  const spec = row.spec;
  const [text, setText] = useState(() => fieldText(spec, row.value));
  const editing = useRef(false); // (typed in, not yet left)
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const pending = useRef<{ value: unknown } | undefined>(undefined);
  const latest = useRef(p); // (what a write a moment later, or as the field goes, compares with and calls)
  latest.current = p;
  const told = JSON.stringify(row.value);

  // What the file says, shown, unless you're typing
  useEffect(() => {
    if (!editing.current) setText(fieldText(spec, row.value));
  }, [told]);

  const write = () => {
    clearTimeout(timer.current);
    timer.current = undefined;
    const now = pending.current;
    pending.current = undefined;
    if (now && !sameValue(now.value, latest.current.row.value)) latest.current.onSet(now.value);
  };
  // (gone, a value typed is written all the same)
  useEffect(() => () => write(), []);
  // (one written only as it's left: also as the page is put away, Back or Escape with the keyboard still in it)
  useEffect(() => spec.writeOnLeave ? settingsShown.subscribe(() => {
    if (settingsShown.get()) return;
    write();
    editing.current = false;
  }) : undefined, []);

  const typed = (next: string) => {
    editing.current = true;
    setText(next);
    const parsed = fieldValue(spec, next);
    p.onProblem(parsed.problem);
    clearTimeout(timer.current);
    pending.current = parsed.problem === undefined ? { value: parsed.value } : undefined;
    const after = typedWriteMs(spec);
    if (pending.current && after !== null) timer.current = setTimeout(write, after);
  };
  const left = () => {
    write();
    editing.current = false;
  };
  const common = {
    disabled: p.disabled, spellcheck: false, "aria-labelledby": p.labelledBy, "aria-describedby": p.describedBy,
    "aria-invalid": row.problem ? true : undefined, onBlur: left,
  };
  const invalid = row.problem ? " invalid-input" : "";
  if (kind === "list")
    return (
      <textarea class={"setting-textarea" + invalid} rows={Math.min(8, Math.max(2, text.split("\n").length + 1))} value={text}
        onInput={(e) => typed(e.currentTarget.value)} {...common} />
    );
  if (kind === "number")
    return (
      <input type="number" class={"setting-number-input" + invalid} min={spec.minimum} max={spec.maximum} step={spec.type === "integer" ? 1 : "any"}
        value={text} onInput={(e) => typed(e.currentTarget.value)} {...common} />
    );
  return <input type="text" class={"setting-text-input" + invalid} value={text} onInput={(e) => typed(e.currentTarget.value)} {...common} />;
}

// The row's gear (VS Code's settings toolbar's More Actions..., titled with Shift+F9), shown on the row's hover or
// focus, and its menu (Reset Setting): VS Code's context menu (ContextMenu.tsx), under the gear, its keys and look
// VS Code's (Tab held; the keyboard back where it was as it closes: the gear, or the row's control for Shift+F9)
function SettingGear(p: { row: SettingRow; disabled: boolean; open: boolean; onMenu(open: boolean): void; onReset(): void }) {
  const gear = useRef<HTMLButtonElement>(null);
  const items = settingMenu(p.row).map((item) => ({ ...item, enabled: item.enabled && !p.disabled }));
  return (
    <div class="setting-toolbar">
      <button ref={gear} type="button" class="icon-btn setting-gear" title={MORE_ACTIONS_TITLE} aria-label={MORE_ACTIONS_TITLE} aria-haspopup="menu"
        aria-expanded={p.open} onClick={() => p.onMenu(!p.open)}>
        <Icon name={GEAR} />
      </button>
      {p.open && gear.current ? (
        <ContextMenu label={MORE_ACTIONS} at={{ under: gear.current }} onClose={() => p.onMenu(false)}
          groups={[items.map((item) => ({ id: item.id, label: item.label, disabled: !item.enabled, run: () => item.id === "reset" && p.onReset() }))]} />
      ) : null}
    </div>
  );
}
