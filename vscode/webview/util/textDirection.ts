// Text of a language written right to left (Hebrew, Arabic, …): each block of a reply that starts with one is laid out
// right to left, and so is what you type. Everything else keeps the page's own direction, at no cost.

const RTL = /[\u0590-\u08ff\ufb1d-\ufdff\ufe70-\ufefc\u{10800}-\u{10fff}\u{1e800}-\u{1efff}]/u;
const NOT_WORDS = /`[^`]*`|\bhttps?:\/\/\S+/g;

// A block's direction, by its first letter; a file's name in code or an address before its first word doesn't count
export function directionOf(text: string): "rtl" | undefined {
  if (!RTL.test(text)) return undefined;
  const first = /\p{L}/u.exec(text.replace(NOT_WORDS, " "));
  return first && RTL.test(first[0]) ? "rtl" : undefined;
}

// Every box you type in, by the browser's own dir="auto" (each line by its first letter), only while it holds such text:
// a long message in any other language is laid out four times slower with it
export function boxesFollowText(): void {
  const follow = (e: Event) => {
    const box = e.target;
    if (!(box instanceof HTMLTextAreaElement || (box instanceof HTMLInputElement && box.type === "text"))) return;
    const dir = RTL.test(box.value) ? "auto" : "";
    if (box.dir !== dir) box.dir = dir;
  };
  document.addEventListener("input", follow, true);
  document.addEventListener("focusin", follow, true); // (a draft that was there)
}
