// What a chat is set to, the ⚙ line over its reply box: a new chat of Claude's (what it starts with), or another agent's
// chat (its own settings). Each a button with New Chat's menu (components/ChoiceMenu.tsx): of the models, the starred
// ones and those used last on top, and a search box over a long list.

import { useMemo } from "preact/hooks";
import { CLAUDE_OPTIONS, NOTHING_SET } from "../../../core/src/shared/agentOptions";
import { type ChatConfigOption, optionPickers, type OptionPicks, optionValueText, type PaneChat, type PaneMessage } from "../../../core/src/shared/pane";
import { type Chip, MenuChips, menuRows, startChips } from "../components/ChoiceMenu";
import { I, Icon } from "../util/icons";
import { settingHint, settingRows } from "../util/newChat";

const NONE: NonNullable<PaneChat["models"]> = { starred: [], recent: [] };
const Gear = () => <Icon name={I.settings} />;

const START_TIPS = {
  model: "The chat starts with it (claude --model); /model changes it in the chat. The next new chat starts with the same.",
  effort: "How hard Claude thinks (claude --effort; Ultracode: Extra high effort, with ultracode on); /effort changes it in the chat. The next new chat starts with the same.",
  mode: "The chat starts in it (claude --permission-mode). The next new chat starts in the same, unless it goes ahead without asking you: that mode is this chat's alone. A background chat can start in auto mode or bypass permissions only once you turned that on in a terminal: Claude says so then.",
};

// A new chat's: the model, effort and permission mode it starts with (as New Chat… has them; a change is kept for the
// next new chat). id: its view's
export function NewChatOptions({ id, fresh, models = NONE, post }: {
  id: number; fresh: NonNullable<PaneChat["fresh"]>; models?: PaneChat["models"]; post: (m: PaneMessage) => void;
}) {
  const starts = { ...NOTHING_SET, model: fresh.model, effort: fresh.effort, mode: fresh.mode };
  const chips = startChips({ options: CLAUDE_OPTIONS, starts, ...models }, (kind, value) => post({ type: "chatOptions", ...starts, [kind]: value }),
    (model, on) => post({ type: "starModel", model, on }), START_TIPS);
  return <MenuChips id={`chat-${id}-starts`} label="What the chat starts with" className="pane-options" chips={chips}><Gear /></MenuChips>;
}

// Another agent's own settings for this chat (its configOptions): a menu for each of its choices, its model first, then
// its mode, how hard it thinks, then the others, by its own names; a switch for each of its yes/no ones. Each says what
// it sets only in its tooltip and to a screen reader ("Mode: Plan"): the line stays short. A pick goes to the agent at
// once (setOption), shown picked till it answers it
export function AgentOptions({ id, options, who, models = NONE, picked, onPick, post }: {
  id: number; options: ChatConfigOption[]; who: string; models?: PaneChat["models"]; picked: OptionPicks;
  onPick: (o: ChatConfigOption, value: string | boolean) => void; post: (m: PaneMessage) => void;
}) {
  const { selects, toggles } = useMemo(() => optionPickers(options), [options]);
  const own = `${who}'s own setting, for this chat`;
  const chips = selects.map((o): Chip => {
    const value = String(picked[o.id]?.value ?? o.value);
    return {
      key: o.id, name: o.name, text: o.options?.find((c) => c.value === value)?.name ?? optionValueText(value), title: own, hint: settingHint(o),
      rows: (query) => menuRows(settingRows(o, value, models, query), (v) => v !== value && onPick(o, v), (model, on) => post({ type: "starModel", model, on })),
    };
  });
  return (
    <div class="pane-options pane-agent-options">
      <MenuChips id={`chat-${id}-settings`} label={`${who}'s settings for this chat`} className="pane-options" chips={chips}><Gear /></MenuChips>
      {toggles.map((o) => {
        const on = (picked[o.id]?.value ?? o.value) === true;
        const said = `${o.name}: ${on ? "On" : "Off"}`;
        return (
          <label key={o.id} class="pane-option-switch" title={`${said}\n${own}`}>
            <input type="checkbox" aria-label={said} checked={on} onChange={(e) => onPick(o, (e.currentTarget as HTMLInputElement).checked)} />
            {o.name}
          </label>
        );
      })}
    </div>
  );
}
