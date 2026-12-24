import type { JSX } from "preact";
import { colorHex, colorName } from "../../../core/src/shared/chatColors";
import type { ShownColor } from "../../../core/src/shared/types";

// A chat's colour as a bar at the start of its row or line (styles.css .pet-bar), its Talpy's name tag's too; none: its room
// alone. One you gave it says so to a reader; one it has by itself only ties its row to its Talpy
export function ColorBar({ color, picked = false }: { color: ShownColor | null; picked?: boolean }): JSX.Element {
  const title = color && picked ? `${colorName(color)}: the color you gave this chat` : "";
  return (
    <span class="pet-bar" data-color={color ?? undefined} style={{ background: color ? colorHex(color) : "transparent" }}
      {...(title ? { role: "img", "aria-label": title, title } : { "aria-hidden": "true" as const })} />
  );
}

// A row's or line's ground tinted in the colour you gave its chat, as much of it as keeps its texts readable (styles.css
// [data-chat-tint]): its attributes, none without one
export function chatTint(color: ShownColor | null): { "data-chat-tint"?: ShownColor; style?: Record<string, string> } {
  return color ? { "data-chat-tint": color, style: { "--chat-color": colorHex(color) } } : {};
}
