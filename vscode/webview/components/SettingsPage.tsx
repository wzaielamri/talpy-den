// The app's settings page, in place of VS Code's Settings editor (the app has none): the dashboard's page shows it,
// instead of the dashboard, on appShow settings (main.tsx: Open Settings, the tray's, a link to one setting), from the
// settings the app's host sends (appSettings: each page as it opens, every page after each change). It looks and works
// as VS Code's Settings editor, in the same theme variables (--vscode-settings-*):
// - the search box on top ("Search settings"; Escape clears it; "N Settings Found" while it searches), a Back link to
//   the dashboard beside it (the app's: an editor tab closes instead);
// - the sections in the schema's order, each a heading; each row its title with its section in bold ("General: Show
//   tokens"), its description, its control (a checkbox with the description beside it, a choice, a number field with
//   its bounds, a text field, a list's text one item a line); the bar at its left while the file sets it; its gear
//   (More Actions...), shown on the row's hover or focus, with Reset Setting; the row the keyboard is in (or a link
//   named) in the focused row's colours;
// - a change is written at once (a checkbox, a choice: as you set it; a field's text a second after the last key, or as
//   you leave it), refused under the row with why where it isn't one the setting takes, the file left as it was;
// - a settings file that can't be read: a banner says why, and every control is disabled (nothing is written to it).
// VS Code's page never shows it: VS Code never sends appShow or appSettings (its gear opens VS Code's own editor).

import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import type { AppHostMessage, AppPageMessage } from "../../../core/src/shared/app";
import { CODICONS } from "../util/dialogs";
import { Icon } from "../util/icons";
import { shell } from "../util/shell";
import {
  brokenText, fieldText, fieldValue, foundText, matches, MORE_ACTIONS, queriedKey, rowDescription, rowTitle, SEARCH_PLACEHOLDER, settingMenu,
  settingSections, type SettingRow, TYPED_MS,
} from "../util/settingsPage";
import { createStore, useStore } from "../util/store";

export type ToldSettings = Extract<AppHostMessage, { type: "appSettings" }>;

// What the app's host last sent, and each time it asked for the page (key: Open Settings' query; at: a new one each
// time, so the same query asked again reveals its row again)
export const settingsTold = createStore<ToldSettings | null>(null);
export const settingsShown = createStore<{ key?: string; at: number } | null>(null);

// (VS Code's codicons: its checkbox's tick, its settings' gear)
const TICK = CODICONS.check;
const GEAR = CODICONS["settings-gear"];

const sameValue = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

export function SettingsPage({ post, onBack }: { post: (m: AppPageMessage) => void; onBack: () => void }) {
  const told = useStore(settingsTold);
  const shown = useStore(settingsShown);
  const [query, setQuery] = useState("");
  const [focused, setFocused] = useState<string | null>(null); // (the row the keyboard is in, or a link named)
  const [drafts, setDrafts] = useState<Record<string, unknown>>({}); // (values set here the host hasn't told back yet)
  const [problems, setProblems] = useState<Record<string, string>>({}); // (why a row's value isn't written)
  const [menu, setMenu] = useState<string | null>(null); // (the row whose gear's menu is open)
  const search = useRef<HTMLInputElement>(null);
  const reveal = useRef<string | null>(null); // (a row to bring into view once drawn)

  // The host told what is: what was set here is in it (or refused, with why)
  useEffect(() => {
    if (!told) return;
    setDrafts({});
    setProblems((now) => {
      const next = { ...now };
      for (const [key, why] of Object.entries(told.problems)) next[key] = why;
      return next;
    });
  }, [told]);

  // Shown (again): as Open Settings asked. Its query in the search box, as VS Code's (a link to one setting: that
  // setting's id, its row highlighted, in view); none, the page as it was. The search box has the keyboard
  useEffect(() => {
    if (!shown) return;
    if (shown.key) {
      setQuery(shown.key);
      const key = queriedKey(shown.key);
      if (key) {
        setFocused(key);
        reveal.current = key;
      }
    }
    setMenu(null);
    search.current?.focus({ preventScroll: true });
  }, [shown]);

  useLayoutEffect(() => {
    const key = reveal.current;
    if (!key) return;
    const row = document.querySelector(`.setting-item[data-key="${key}"]`);
    if (!row) return;
    reveal.current = null;
    row.scrollIntoView({ block: "center" });
  });

  const sections = useMemo(() => (told ? settingSections(told.settings, { ...told.values, ...drafts }, told.set, shell) : []), [told, drafts]);
  const shownSections = sections
    .map((s) => ({ title: s.title, rows: s.rows.filter((row) => matches(row, query)) }))
    .filter((s) => s.rows.length > 0);
  const found = shownSections.reduce((n, s) => n + s.rows.length, 0);
  const broken = told?.broken ?? null;

  // (what it finds, from the top: as VS Code's search shows its results)
  const searched = (text: string) => {
    setQuery(text);
    window.scrollTo(0, 0);
  };
  const set = (key: string, value: unknown) => {
    setDrafts((now) => ({ ...now, [key]: value }));
    setProblems((now) => {
      if (!(key in now)) return now;
      const next = { ...now };
      delete next[key];
      return next;
    });
    post({ type: "appSetting", key, value });
  };
  const problem = (key: string, why: string | undefined) => setProblems((now) => {
    if (now[key] === why) return now;
    const next = { ...now };
    if (why === undefined) delete next[key];
    else next[key] = why;
    return next;
  });

  return (
    <div class="settings-page">
      <div class="settings-header">
        <button type="button" class="settings-back" onClick={onBack}>Back</button>
        <div class="settings-search">
          <input ref={search} type="text" class="settings-search-input" placeholder={SEARCH_PLACEHOLDER} aria-label={SEARCH_PLACEHOLDER}
            spellcheck={false} value={query}
            onInput={(e) => searched(e.currentTarget.value)}
            onKeyDown={(e) => {
              if (e.key === "Escape" && query) {
                e.preventDefault();
                searched("");
              }
            }} />
          {query ? <span class="settings-count" aria-live="polite">{foundText(found)}</span> : null}
        </div>
      </div>
      {broken !== null ? <div class="msg error settings-broken" role="alert">{brokenText(broken)}</div> : null}
      <div class="settings-list">
        {shownSections.map((section) => (
          <section key={section.title} class="settings-group">
            <h2 class="settings-group-title">{section.title}</h2>
            {section.rows.map((row) => (
              <SettingItem key={row.spec.key} row={{ ...row, problem: problems[row.spec.key] }} disabled={broken !== null}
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
      onFocusIn={p.onFocus} onMouseDown={p.onFocus}>
      {row.set ? <div class="setting-item-modified-indicator" /> : null}
      <SettingGear row={row} disabled={p.disabled} open={p.menuOpen} onMenu={p.onMenu} onReset={() => p.onSet(undefined)} />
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

// The row's gear (VS Code's More Actions...), shown on the row's hover or focus, and its menu: Reset Setting
function SettingGear(p: { row: SettingRow; disabled: boolean; open: boolean; onMenu(open: boolean): void; onReset(): void }) {
  const box = useRef<HTMLDivElement>(null);
  const gear = useRef<HTMLButtonElement>(null);
  const items = settingMenu(p.row).map((item) => ({ ...item, enabled: item.enabled && !p.disabled }));

  // Open: the keyboard on its first item; a press anywhere else closes it
  useEffect(() => {
    if (!p.open) return undefined;
    const first = box.current?.querySelector<HTMLButtonElement>("[role=menuitem]:not(:disabled)");
    (first ?? box.current?.querySelector<HTMLElement>("[role=menu]"))?.focus();
    const outside = (e: MouseEvent) => {
      if (!box.current?.contains(e.target as Node)) p.onMenu(false);
    };
    document.addEventListener("mousedown", outside, true);
    return () => document.removeEventListener("mousedown", outside, true);
  }, [p.open]);

  const close = () => {
    p.onMenu(false);
    gear.current?.focus();
  };
  return (
    <div class="setting-toolbar" ref={box}>
      <button ref={gear} type="button" class="icon-btn setting-gear" title={MORE_ACTIONS} aria-label={MORE_ACTIONS} aria-haspopup="menu"
        aria-expanded={p.open} onClick={() => p.onMenu(!p.open)}>
        <Icon name={GEAR} />
      </button>
      {p.open ? (
        <div class="setting-menu" role="menu" tabIndex={-1} onKeyDown={(e) => {
          if (e.key === "Escape") {
            e.preventDefault();
            e.stopPropagation();
            close();
          }
        }}>
          {items.map((item) => (
            <button key={item.id} type="button" role="menuitem" disabled={!item.enabled} onClick={() => {
              close();
              if (item.id === "reset") p.onReset();
            }}>
              {item.label}
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}
