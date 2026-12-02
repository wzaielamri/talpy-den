// The app's settings page, in place of VS Code's Settings editor (the app has none): the dashboard's page shows it,
// instead of the dashboard, on appShow settings (main.tsx: Open Settings, the tray's, a link to one setting), from the
// settings the app's host sends (appSettings: each page as it opens, every page after each change). It looks and works
// as VS Code's Settings editor, in the same theme variables (--vscode-settings-*):
// - the search box on top ("Search settings"; "N Settings Found" while it searches; its Clear Settings Search Input), a
//   Back link to the dashboard beside it and a close button at its end;
// - under the Color theme setting (the app's Appearance, first), which theme the app's colours are and why (appTheme,
//   Task 23: themeLine), told again on each change, as the setting's own value is;
// - it closes as VS Code 1.147's Settings, a modal over its window, closes (read there: its title's Close Modal Editor
//   (Escape), and Escape wherever the keyboard is in it, its search box too, with words in it): Escape anywhere on the
//   page (a click on its text leaves the keyboard on the page itself, as VS Code's rows take it), the close button, and
//   the app's Back link; a menu open on it (a row's gear's) takes its Escape first;
// - the sections in the schema's order, each a heading; each row its title with its section in bold ("General: Show
//   tokens"), its description, its control (a checkbox with the description beside it, a choice, a number field with
//   its bounds, a text field, a list's text one item a line); the bar at its left while the file sets it; its gear
//   (More Actions... (Shift+F9), as VS Code's settings toolbar titles it), shown on the row's hover or focus, its menu
//   VS Code's context menu (ContextMenu.tsx: its look and keys) with Reset Setting, Shift+F9 on the row with the
//   keyboard opening it at its gear (VS Code's Show Setting Context Menu); the row the keyboard is in (or a link
//   named) in the focused row's colours;
// - a change is written at once (a checkbox, a choice: as you set it; a field's text a second after the last key, or as
//   you leave it), refused under the row with why where it isn't one the setting takes, the file left as it was;
// - a settings file that can't be read: a banner says why, and every control is disabled (nothing is written to it).
// VS Code's page never shows it: VS Code never sends appShow or appSettings (its gear opens VS Code's own editor).

import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import type { AppHostMessage, AppPageMessage } from "../../../core/src/shared/app";
import { CODICONS } from "../util/dialogs";
import { ContextMenu } from "./ContextMenu";
import { I, Icon } from "../util/icons";
import { shell } from "../util/shell";
import {
  brokenText, CLEAR_SEARCH, CLOSE, type Draft, draftsDueIn, fieldText, fieldValue, foundText, keptDrafts, keptProblems, matches, MODIFIED, MORE_ACTIONS,
  MORE_ACTIONS_TITLE, type Problem, problemAbout, queriedKey, rowDescription, rowTitle, SEARCH_PLACEHOLDER, settingMenu, settingSections, type SettingRow,
  themeLine, TYPED_MS,
} from "../util/settingsPage";
import type { AppTheme } from "../../../core/src/shared/theme";
import { createStore, useStore } from "../util/store";
import { pageScrollBy, pageScrollTo } from "../util/pageScroll";

export type ToldSettings = Extract<AppHostMessage, { type: "appSettings" }>;

// What the app's host last sent, and each time it asked for the page (key: Open Settings' query; at: a new one each
// time, so the same query asked again reveals its row again)
export const settingsTold = createStore<ToldSettings | null>(null);
export const settingsShown = createStore<{ key?: string; at: number } | null>(null);
// (the theme the app's colours follow, as the app's host last told it: appTheme)
export const themeTold = createStore<AppTheme | null>(null);

// (VS Code's codicons: its checkbox's tick, its settings' gear)
const TICK = CODICONS.check;
const GEAR = CODICONS["settings-gear"];
const CLEAR = CODICONS["clear-all"];

const sameValue = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

// (the setting whose row says which theme the app's colours are: schema.ts colorTheme)
const THEME_SETTING = "colorTheme";

export function SettingsPage({ post, onBack }: { post: (m: AppPageMessage) => void; onBack: () => void }) {
  const told = useStore(settingsTold);
  const shown = useStore(settingsShown);
  const theme = useStore(themeTold);
  const [query, setQuery] = useState("");
  const [focused, setFocused] = useState<string | null>(null); // (the row the keyboard is in, or a link named)
  const [drafts, setDrafts] = useState<Record<string, Draft>>({}); // (values set here the host hasn't told back yet)
  const [problems, setProblems] = useState<Record<string, Problem>>({}); // (why a row's value isn't written, and what about)
  const [menu, setMenu] = useState<string | null>(null); // (the row whose gear's menu is open)
  const search = useRef<HTMLInputElement>(null);
  const [reveal, setReveal] = useState<{ key: string; at: number } | null>(null); // (a row to bring into view, each time a link asks)

  // The host told what is: a value set here shows till it's told back or refused (a post about something else may come
  // first); a problem stays while it's about what is, and the host's refusals come with it
  useEffect(() => {
    if (!told) return;
    setDrafts((now) => keptDrafts(now, told, performance.now(), shell));
    setProblems((now) => keptProblems(now, told));
  }, [told]);
  // (a draft due with no post of the host's to drop it, a write that brought none: dropped then all the same; 4b's
  // deferred item from Task 11)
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
    if (shown.key) {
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

  // (once its row is drawn: the settings may come after the link)
  useLayoutEffect(() => {
    if (!reveal) return;
    const row = document.querySelector(`.setting-item[data-key="${CSS.escape(reveal.key)}"]`);
    if (!row) return;
    setReveal(null);
    // (at the top, under the search box: as VS Code reveals a setting it was asked for)
    const under = document.querySelector(".settings-header")?.getBoundingClientRect().bottom ?? 0;
    pageScrollBy(row.getBoundingClientRect().top - under);
  }, [reveal, told]);

  const sections = useMemo(() => {
    if (!told) return [];
    const values = { ...told.values, ...Object.fromEntries(Object.entries(drafts).map(([key, draft]) => [key, draft.value])) };
    return settingSections(told.settings, values, told.set, shell);
  }, [told, drafts]);
  const shownSections = sections
    .map((s) => ({ title: s.title, rows: s.rows.filter((row) => matches(row, query)) }))
    .filter((s) => s.rows.length > 0);
  const found = shownSections.reduce((n, s) => n + s.rows.length, 0);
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

  return (
    // (Escape, wherever the keyboard is on it: closed, as VS Code's Settings modal; what holds its own Escape, a row's
    // gear's menu, stops it first)
    <div class="settings-page" tabIndex={-1} onKeyDown={(e) => {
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
      <div class="settings-list">
        {shownSections.map((section) => (
          <section key={section.title} class="settings-group">
            <h2 class="settings-group-title">{section.title}</h2>
            {section.rows.map((row) => (
              <SettingItem key={row.spec.key} row={{ ...row, problem: problems[row.spec.key]?.why }} disabled={broken !== null}
                note={row.spec.key === THEME_SETTING && theme ? themeLine(theme) : undefined}
                focused={focused === row.spec.key} menuOpen={menu === row.spec.key}
                onFocus={() => setFocused(row.spec.key)}
                onMenu={(open) => setMenu(open ? row.spec.key : null)}
                onSet={(value) => set(row.spec.key, value)}
                onProblem={(why) => problem(row.spec.key, why)} />
            ))}
          </section>
        ))}
        {told && found === 0 ? <div class="settings-none">{foundText(0)}</div> : null}
      </div>
    </div>
  );
}

interface ItemProps {
  row: SettingRow;
  disabled: boolean; // (the file can't be read)
  note?: string; // (a line under its control: the Color theme's, which theme that gives)
  focused: boolean;
  menuOpen: boolean;
  onFocus(): void;
  onMenu(open: boolean): void;
  onSet(value: unknown): void; // undefined: Reset Setting
  onProblem(why: string | undefined): void;
}

// One setting, as VS Code's Settings editor draws it
function SettingItem(p: ItemProps) {
  const { row } = p;
  const spec = row.spec;
  const { category, label } = rowTitle(row);
  const description = rowDescription(row, shell);
  const kind = spec.type === "boolean" ? "bool" : spec.enum ? "enum" : spec.type === "array" ? "list" : spec.type === "string" ? "text" : "number";
  const id = `setting-${spec.key}`;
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
            <input type="checkbox" class="setting-value-checkbox" checked={row.value === true} disabled={p.disabled} aria-labelledby={`${id}-title`}
              aria-describedby={`${id}-description`} onChange={(e) => p.onSet(e.currentTarget.checked)} />
            {row.value === true ? <Icon name={TICK} /> : null}
          </span>
          <span class="setting-item-description" id={`${id}-description`}>{description}</span>
        </label>
      ) : (
        <>
          <div class="setting-item-description" id={`${id}-description`}>{description}</div>
          <div class="setting-item-value">
            {kind === "enum" ? (
              <select class="setting-select" value={String(row.value)} disabled={p.disabled} aria-labelledby={`${id}-title`}
                aria-describedby={`${id}-description`} onChange={(e) => p.onSet(e.currentTarget.value)}>
                {(spec.enum ?? []).map((value, i) => (
                  <option key={value} value={value}>{spec.enumLabels?.[i] ?? value}</option>
                ))}
              </select>
            ) : (
              <SettingField row={row} kind={kind} disabled={p.disabled} labelledBy={`${id}-title`} describedBy={`${id}-description`}
                onSet={p.onSet} onProblem={p.onProblem} />
            )}
          </div>
        </>
      )}
      {row.problem ? <div class="setting-item-validation-message" role="alert">{row.problem}</div> : null}
      {p.note ? <div class="setting-item-note settings-theme" aria-live="polite">{p.note}</div> : null}
      {/* (last, as VS Code's toolbar: the keyboard goes to the control, then the gear; it's drawn at the row's left) */}
      <SettingGear row={row} disabled={p.disabled} open={p.menuOpen} onMenu={p.onMenu} onReset={() => p.onSet(undefined)} />
    </div>
  );
}

// A number field (with its bounds), a text field or a list's text (one item a line): what's typed is checked as it's
// typed (VS Code's words under it), and written a second after the last key, or as the field is left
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

  const typed = (next: string) => {
    editing.current = true;
    setText(next);
    const parsed = fieldValue(spec, next);
    p.onProblem(parsed.problem);
    clearTimeout(timer.current);
    pending.current = parsed.problem === undefined ? { value: parsed.value } : undefined;
    if (pending.current) timer.current = setTimeout(write, TYPED_MS);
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
