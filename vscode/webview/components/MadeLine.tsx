// What a chat made, under the step that made it or the reply that names it (pane.py made.py,
// Plasma's MadeLine.qml: the same words and rules; another agent's chat: agents/acp/made.ts):
// "icon.svg · 2 KB", folded, on both tabs.
// Unfolded: a picture at the tab's width (an SVG in a sealed frame: SvgPicture.tsx); a video in a player, which
// starts when you press play and goes full screen; a plan rendered; a page never drawn here, Open in Browser and Show
// Source; a PDF's pages in the app, to look at and scroll through, drawn in a sealed frame (PdfPages.tsx). VS Code draws
// no PDF: a click opens it in your PDF viewer (one that can't be opened from here unfolds, to say where it is). What it
// shows is read only then (the core: pane.py --made, a picture as a data: URL, a PDF as its bytes, a part after the
// other, a video by its file's address in Talpy Den's folder), again at each unfold (the file as it is now; a
// picture Claude read: what it saw, from the transcript; one another agent sent as its bytes: those). A picture's
// and a video's line has Open and Save As… at its right, a PDF's Open, shown on hover or focus (a picture's and a
// video's in its right-click menu too: ChatView's editGroups), folded or not: an SSH host's, or a picture Claude saw
// that isn't here any more, is brought here first (the core's madeHere); one that can't be, they say why. In a
// narrow chat the two are icons, over the line's end
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { madeAsk, madeLine, type Made, type PaneHostMessage, type PaneItem, type PaneMessage } from "../../../core/src/shared/pane";
import { hostLabel, hostWhere, showControls } from "../../../core/src/shared/model";
import { I, Icon, SAVE_ICON } from "../util/icons";
import { Markdown } from "../util/markdown";
import { shell } from "../util/shell";
import { words } from "../util/words";
import { DRAWS } from "../sealed/make";
import { PdfPages } from "./PdfPages";
import { isSvg, SvgPicture } from "./SvgPicture";

type Shown = Extract<PaneHostMessage, { type: "made" }>;

// The answers the extension sends ("made", by id: one count for every chat view on the page), to the line that
// asked: each view hands on those its channel brings (ChatView.tsx). The count begins somewhere else each time the page
// is loaded: an answer to the page that was there before is no line's of this one
const waiting = new Map<number, (m: Shown) => void>();
let lastId = Math.floor(Math.random() * 2 ** 48);
export function madeTold(m: Shown): void {
  const cb = waiting.get(m.id);
  if (!m.more) waiting.delete(m.id);   // (a PDF's parts come one after the other)
  cb?.(m);
}
function ask(post: (m: PaneMessage) => void, path: string, step: string | undefined, done: (m: Shown) => void): number {
  const id = ++lastId;
  waiting.set(id, done);
  post({ type: "made", id, path, ...(step ? { step } : {}) });
  return id;
}

const ICONS = { picture: I.madePicture, plan: I.plan, page: I.madePage, video: I.madeVideo, file: I.madeFile } as const;

export const SAVE_PICTURE_TIP = "Save a copy: in your Downloads folder, or where you pick";
// The app's player goes full screen by its own button; VS Code gives no page of an extension's the screen, so there a
// video fills the chat instead
const FULL_SCREEN = shell === "app";
const BIGGER = "Fill the Chat";
const SMALLER = "Back to the Chat";
const CANT_PLAY = "It can't be played here: Open plays it in your video player.";

// Why a picture or a video can't be opened or saved ("" when it can): this computer's own file can, even one too big to
// show; one gone that Claude didn't read (nothing of it is kept) can't, nor one its unfolding found gone, or too big to
// bring here from where the chat runs (host, "": this computer; pane.py's caps: 8 MB, a video 100 MB)
export function pictureCant(m: Made, host: string, shown: Shown | null): string {
  if (!host && !m.gone) return "";
  if (m.gone && !m.step) return "It isn't there anymore";
  if (shown && !shown.ok && shown.big) return host ? `It's too big to bring here from ${hostLabel(host)}` : shown.message || "It's too big";
  if (shown && !shown.ok && shown.gone) return shown.message || "It isn't there anymore";
  return "";
}

// Where a file is that can't be opened from here: "On lab: /w/report.html", "In web on lab: …"
export function madeWhere(host: string, path: string): string {
  const where = hostWhere(host);
  return `${where.charAt(0).toUpperCase()}${where.slice(1)}: ${showControls(path)}`;
}

// A PDF unfolds to its pages in the app alone, which ends what draws them once it takes too much memory: VS Code can't
// (sealed/make.ts). There a click on it, on its line or on its path in a reply, opens it: one of this computer that's there
const isPdf = (m: Made) => m.type === "file" && !m.video;
const PDF_PAGES = shell === "app";
const OPEN_PDF = "In your PDF viewer";
const VIEW_PDF = "Open shows it in your PDF viewer.";
export const opensAtOnce = (m: Made, host: string) => isPdf(m) && !PDF_PAGES && !host && !m.gone;

// Where it is and what a click does (its line's tooltip, and that of its path in a reply). A picture sent as its bytes
// is nowhere
export function madeTip(m: Made, host: string, open = false): string {
  const does = opensAtOnce(m, host) ? "Click to open it in your PDF viewer" : m.gone ? "It isn't there anymore" : open ? "Fold it" : "Click to see it";
  return m.path ? `${showControls(m.path)}\n${does}` : does;
}

// A picture's or a video's Open and Save As… (madeHere: brought here first, for an SSH host's)
export const openMade = (post: (m: PaneMessage) => void, m: Made) => post({ type: "openMade", path: m.path, ...(m.step ? { step: m.step } : {}) });
export const saveMade = (post: (m: PaneMessage) => void, m: Made) => post({ type: "saveMade", path: m.path, ...(m.step ? { step: m.step } : {}) });

export function MadeLine({ item, open, onToggle, onGrew, gap, host, post }: {
  item: PaneItem; open: boolean; onToggle: () => void; onGrew?: (kept: boolean) => void; gap: string; host: string; post: (m: PaneMessage) => void;
}) {
  const m = item.made!;
  const what = madeAsk(m);
  const [shown, setShown] = useState<Shown | null>(null);
  const [source, setSource] = useState(false);   // (a page: its source shown)
  const [big, setBig] = useState(false);   // (its player over the whole chat, the same one: it plays on)
  if (!open && big) setBig(false);
  const [unplayed, setUnplayed] = useState("");   // (a video this player can't show, its address: one read again is tried again)
  const asked = useRef(0);
  // (drawn unfolded, its tab shown again, say, not unfolded by you just now: the list's place is kept)
  const kept = useRef(open);
  if (!open) kept.current = false;
  const grew = () => onGrew?.(kept.current);
  // (unfolded: read now, and again at each unfold; a page's source only once asked for)
  const pdf = isPdf(m);
  const wanted = open && !!what && !pdf && (m.type !== "page" || source);
  useEffect(() => {
    if (!wanted || !what) return undefined;
    const id = ask(post, what.path, what.step, (r) => {
      if (asked.current === id) setShown(r);
    });
    asked.current = id;
    return () => {
      waiting.delete(id);
      asked.current = 0;
    };
  }, [wanted, m.path, m.step]);
  // (what it shows came, or its picture's height is known: longer than as you unfolded it)
  useLayoutEffect(() => {
    if (open && shown) grew();
  }, [shown]);
  const video = !!m.video;
  const picture = m.type === "picture" || video;   // (either has Open and Save As…)
  const cant = picture ? pictureCant(m, host, shown) : "";
  const openIt = () => (picture ? openMade(post, m) : post({ type: "openMade", path: m.path }));
  const canOpen = !host && !m.gone;
  const atOnce = opensAtOnce(m, host);
  const cantPlay = video && !!shown?.src && unplayed === shown.src;
  const opens = m.type === "picture" ? words(shell).openPicture : video ? words(shell).openVideo : m.type === "plan" ? words(shell).openPlan : OPEN_PDF;
  return (
    <div data-key={item.key} class={`pane-item pane-made ${gap}`} data-picture={picture ? "" : undefined} data-cant={picture ? cant : undefined}>
      <span class="pane-gutter" aria-hidden="true" />
      <div class="pane-body">
        <div class="pane-made-head">
          <button type="button" class="pane-made-line" aria-expanded={atOnce ? undefined : open} onClick={atOnce ? openIt : onToggle}
            title={madeTip(m, host, open)}>
            <Icon name={I.folded} class={"chevron" + (atOnce ? " none" : open ? " open" : "")} />
            <Icon name={ICONS[video ? "video" : m.type] ?? I.madeFile} />
            <span class="pane-made-name">{showControls(madeLine(item))}</span>
          </button>
          {picture || (pdf && canOpen) ? (
            <span class="pane-made-acts">
              <button type="button" class="md-copy" aria-label="Open" aria-disabled={cant ? "true" : undefined} title={cant || opens}
                onClick={cant ? undefined : openIt}><Icon name={I.openRun} /><span>Open</span></button>
              {picture ? (
                <button type="button" class="md-copy" aria-label="Save As…" aria-disabled={cant ? "true" : undefined} title={cant || SAVE_PICTURE_TIP}
                  onClick={cant ? undefined : () => saveMade(post, m)}><Icon name={SAVE_ICON} /><span>Save As…</span></button>
              ) : null}
            </span>
          ) : null}
        </div>
        {open && !atOnce ? (
          <div class="pane-made-shown">
            {m.type === "picture" && shown?.ok && shown.src ? DRAWS && isSvg(shown.src) ? (
              <SvgPicture key={shown.src} src={shown.src} name={showControls(m.name)} viewer={cant ? "" : `Open shows it ${opens.charAt(0).toLowerCase()}${opens.slice(1)}.`}
                onGrew={grew} onClick={cant ? undefined : openIt} />
            ) : (
              <img class="pane-made-pic" src={shown.src} alt={showControls(m.name)} decoding="async" onLoad={grew} onError={grew} onClick={cant ? undefined : openIt} />
            ) : null}
            {video && shown?.ok && shown.src && !cantPlay ? (
              // (its sound without its picture, a format the player has only half of, isn't shown as if it played)
              <div key={shown.src} class={"pane-made-player" + (FULL_SCREEN ? "" : " no-screen") + (big ? " big" : "")} onClick={(e) => e.target === e.currentTarget && setBig(false)}
                onKeyDown={(e) => {   // (Esc is the player's then: it stops no turn)
                  if (e.key !== "Escape" || !(big || document.fullscreenElement)) return;
                  e.preventDefault();
                  e.stopPropagation();
                  if (big) setBig(false);
                  else void document.exitFullscreen().catch(() => undefined);
                }}>
                <video class="pane-made-video" src={shown.src} controls preload="metadata" playsInline disablePictureInPicture
                  controlsList={`nodownload noremoteplayback${FULL_SCREEN ? "" : " nofullscreen"}`} aria-label={showControls(m.name)} onError={() => setUnplayed(shown.src!)}
                  onLoadedMetadata={(e) => {
                    if (!e.currentTarget.videoWidth) setUnplayed(shown.src!);
                    grew();
                  }} />
                {FULL_SCREEN ? null : (
                  <button type="button" class="pane-made-bigger" title={big ? `${SMALLER} (Esc)` : BIGGER} aria-label={big ? SMALLER : BIGGER} aria-pressed={big} onClick={() => setBig((b) => !b)}>
                    <Icon name={big ? I.close : "screenFull"} />
                  </button>
                )}
              </div>
            ) : null}
            {cantPlay ? <div class="pane-made-note">{CANT_PLAY}</div>
              : video && shown?.ok && shown.sound && words(shell).videoSound ? <div class="pane-made-note">{words(shell).videoSound}</div> : null}
            {m.type === "plan" && shown?.ok && typeof shown.text === "string" ? (
              <div class="pane-made-text">
                <Markdown text={shown.text} onCopy={(code) => post({ type: "copy", text: code })} />
                {shown.cut ? <div class="pane-made-cut">…</div> : null}
              </div>
            ) : null}
            {pdf && PDF_PAGES && what ? (
              <PdfPages key={`${m.path}\0${m.size}`} name={showControls(m.name)} waiting={host ? "Bringing it here…" : "Reading it…"} viewer={canOpen ? VIEW_PDF : ""} onGrew={grew}
                read={(told) => {
                  const id = ask(post, what.path, undefined, told);
                  return () => {
                    if (waiting.delete(id)) post({ type: "madeOff", id });
                  };
                }} />
            ) : null}
            {m.type === "page" && source && shown?.ok && typeof shown.text === "string" ? (
              <pre class="pane-made-text pane-made-source">{shown.text + (shown.cut ? "\n…" : "")}</pre>
            ) : null}
            {wanted && !shown ? <div class="pane-made-note">{video && host ? "Bringing it here…" : "Reading it…"}</div> : null}
            {shown && !shown.ok ? <div class="pane-made-note">{shown.message}</div> : null}
            {m.gone ? <div class="pane-made-note">It isn't there anymore</div> : null}
            {host && (m.type === "page" || pdf) ? <div class="pane-made-note">{madeWhere(host, m.path)}</div> : null}
            <div class="pane-made-tools">
              {m.type === "page" && canOpen ? (
                <button type="button" class="btn secondary small" title="Pages aren't drawn in Talpy Chat: in your browser" onClick={openIt}>
                  <Icon name={I.web} />Open in Browser
                </button>
              ) : null}
              {m.type === "page" && !m.gone ? (
                <button type="button" class="btn secondary small" aria-pressed={source} onClick={() => setSource((s) => !s)}
                  title={source ? "Hide its HTML" : "Its HTML, as text (its first lines)"}>
                  <Icon name={I.showSource} />{source ? "Hide Source" : "Show Source"}
                </button>
              ) : null}
              {m.type === "plan" && canOpen ? (
                <button type="button" class="btn secondary small" title={opens} onClick={openIt}>
                  <Icon name={I.openRun} />Open
                </button>
              ) : null}
            </div>
          </div>
        ) : null}
      </div>
    </div>
  );
}
