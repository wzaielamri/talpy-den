// Small line icons drawn here, after the codicons of the same meaning: the
// webview loads nothing from outside (no codicon font), and currentColor
// makes them follow every theme. Which one stands for what is the widget's
// icon table (icons.mjs, vendored), the same for Plasma and GNOME: the
// components ask for a meaning, I.cancel, never for a shape by its name.

import type { JSX } from "preact";
import { TONES, memoryMeaning, vscode, type Meaning, type Tone } from "../../vendor/icons.mjs";
import talpyChatSvg from "../../media/talpy-chat.svg";   // (a data: URL: esbuild's dataurl loader)
import talpyDenSvg from "../../media/icon.svg";

export type IconName = "refresh" | "stop" | "close" | "share" | "chevron" | "server" | "desktop" | "box" | "eye" | "external" | "play" | "film" | "back" | "search" | "login" | "logout" | "home" | "cloudDownload" | "sparkle" | "edit" | "send" | "repeat" | "star" | "add" | "chat" | "move" | "filter" | "chart" | "shield" | "folder" | "mic" | "attach" | "camera" | "newChat" | "gear" | "sliders" | "task" | "user" | "bookmark" | "note" | "trash" | "more" | "eyeClosed" | "clock" | "starFull" | "bookmarkFull" | "warning" | "error" | "window" | "zoomIn" | "zoomOut" | "check" | "checkAll" | "deny" | "globe" | "terminal" | "folderLock" | "plug" | "gauge" | "lightbulb" | "columns" | "rows" | "undo" | "commit" | "export" | "import" | "save" | "talpyChat" | "image" | "code" | "compress" | "quote" | "question" | "phone" | "info" | "expandAll" | "collapseAll" | "clearAll" | "ellipsis" | "circleFilled" | "filterFilled" | "target" | "listFlat" | "sidebarLeft" | "sidebarLeftOff" | "viewDashboard" | "viewChats" | "screenFull" | "fold" | "unfold";

const shapes: Record<IconName, JSX.Element> = {
  repeat: (
    <>
      <path d="M2.75 7.5V6.25a2.5 2.5 0 0 1 2.5-2.5h7.5" />
      <path d="M10.75 1.75l2 2-2 2" />
      <path d="M13.25 8.5v1.25a2.5 2.5 0 0 1-2.5 2.5h-7.5" />
      <path d="M5.25 14.25l-2-2 2-2" />
    </>
  ),
  refresh: (
    <>
      <path d="M13.4 8.6A5.5 5.5 0 1 1 11.6 3.9" />
      <path d="M12.4 1.4v3.2H9.2" />
    </>
  ),
  stop: <rect x="3.75" y="3.75" width="8.5" height="8.5" rx="1.5" fill="currentColor" />,
  // a phone (Remote Control: a chat claude.ai/code and the Claude app show), as Claude's own panel draws it
  phone: (
    <>
      <rect x="4.75" y="1.75" width="6.5" height="12.5" rx="1.5" />
      <path d="M7.25 11.75h1.5" />
    </>
  ),
  close: <path d="M4 4l8 8M12 4l-8 8" />,
  // a change side by side (before | after), or one after the other
  columns: (
    <>
      <rect x="2.25" y="2.75" width="11.5" height="10.5" rx="1.25" />
      <path d="M8 2.75v10.5" />
    </>
  ),
  rows: (
    <>
      <rect x="2.25" y="2.75" width="11.5" height="10.5" rx="1.25" />
      <path d="M2.25 8h11.5" />
    </>
  ),
  share: (
    <>
      <circle cx="11.75" cy="3.75" r="1.75" />
      <circle cx="4.25" cy="8" r="1.75" />
      <circle cx="11.75" cy="12.25" r="1.75" />
      <path d="M5.8 7.1l4.4-2.5M5.8 8.9l4.4 2.5" />
    </>
  ),
  chevron: <path d="M6 3.5L10.5 8 6 12.5" />,
  play: <path d="M5 3.25v9.5L12.5 8z" fill="currentColor" />,
  // a video: a frame with the play triangle
  film: (
    <>
      <rect x="2.25" y="3" width="11.5" height="10" rx="1.25" />
      <path d="M6.75 5.9v4.2L10.25 8z" fill="currentColor" />
    </>
  ),
  back: <path d="M7.5 3.5L3 8l4.5 4.5M3.25 8h9.75" />,
  filter: <path d="M2.5 3.5h11l-4.25 5v4l-2.5 1.25V8.5z" />,
  // VS Code's filter-filled: its filter, filled (a filter that's on: the dashboard's Filter by Color, as VS Code's
  // toggled filter actions show it)
  filterFilled: <path d="M2.5 3.5h11l-4.25 5v4l-2.5 1.25V8.5z" fill="currentColor" />,
  // VS Code's target (its Zen Mode's icon, layoutActions zenModeIcon): a ring, a smaller ring, a dot. Focus: only
  // what needs you (not a funnel: that's the colour filter's)
  target: (
    <>
      <circle cx="8" cy="8" r="5.75" />
      <circle cx="8" cy="8" r="3" />
      <circle cx="8" cy="8" r="0.75" fill="currentColor" />
    </>
  ),
  // VS Code's list-flat (its View as List, in the search and testing views): Show everything, out of Focus
  listFlat: <path d="M2.75 4h10.5M2.75 8h10.5M2.75 12h10.5" />,
  // VS Code's layout-sidebar-left (U+EBF3 in its codicon.ttf, the icon its layout controls show for Toggle Primary Side
  // Bar Visibility): a frame, its left part filled to 3/7 of it, as the glyph has it. Switch Dashboard and Chat Area
  sidebarLeft: (
    <>
      <rect x="2.25" y="2.25" width="11.5" height="11.5" rx="1.75" />
      <path d="M4 2.25H7v11.5H4A1.75 1.75 0 0 1 2.25 12V4A1.75 1.75 0 0 1 4 2.25z" fill="currentColor" />
    </>
  ),
  // VS Code's layout-sidebar-left-off (U+EC02, its layout controls' icon while the side bar is hidden): the same frame,
  // its left part only a line apart. The chat area alone's Switch Dashboard and Chat Area
  sidebarLeftOff: (
    <>
      <rect x="2.25" y="2.25" width="11.5" height="11.5" rx="1.75" />
      <path d="M6.5 2.25v11.5" />
    </>
  ),
  // The view switch's (area/ViewSwitch.tsx), in the same frame as VS Code's layout icons: the dashboard alone, a list
  // filling the frame; the chats alone, the frame split in two tiles, as VS Code's split-horizontal (Split Editor Right)
  viewDashboard: (
    <>
      <rect x="2.25" y="2.25" width="11.5" height="11.5" rx="1.75" />
      <path d="M4.75 5.5h6.5M4.75 8h6.5M4.75 10.5h4" />
    </>
  ),
  viewChats: (
    <>
      <rect x="2.25" y="2.25" width="11.5" height="11.5" rx="1.75" />
      <path d="M8 2.25v11.5" />
    </>
  ),
  // VS Code's screen-full (its Toggle Maximize Editor Group's icon): four corners, open outward. A tile's Maximize Tile
  screenFull: <path d="M2.75 6V2.75H6M10 2.75h3.25V6M13.25 10v3.25H10M6 13.25H2.75V10" />,
  // VS Code's fold and unfold (its editor's Fold and Unfold: arrows to a line, and away from it): a tile's Show as a
  // Card (folded to its card) and Show in Full
  fold: <path d="M8 1.5V6M5.5 3.5L8 6l2.5-2.5M8 14.5V10m-2.5 2.5L8 10l2.5 2.5M3 8h10" />,
  unfold: <path d="M8 6V1.5M5.5 4L8 1.5 10.5 4M8 10v4.5m-2.5-2.5L8 14.5l2.5-2.5M3 8h10" />,
  search: (
    <>
      <circle cx="7" cy="7" r="4.25" />
      <path d="M10.2 10.2l3.3 3.3" />
    </>
  ),
  logout: (
    <>
      <path d="M6.5 2.75H3.75c-.55 0-1 .45-1 1v8.5c0 .55.45 1 1 1H6.5" />
      <path d="M10 5l3 3-3 3M13 8H6.5" />
    </>
  ),
  // (logout the other way round: into the frame)
  login: (
    <>
      <path d="M9.5 2.75h2.75c.55 0 1 .45 1 1v8.5c0 .55-.45 1-1 1H9.5" />
      <path d="M6.75 5l3 3-3 3M9.75 8h-7" />
    </>
  ),
  home: <path d="M2 7.75L8 2.5l6 5.25M3.75 6.5v6.75h8.5V6.5M6.5 13V9.25h3V13" />,
  // VS Code's cloud-download: a cloud, an arrow down out of it
  cloudDownload: <path d="M4.75 10.75H4.5a2.75 2.75 0 0 1-.4-5.47 4 4 0 0 1 7.75.6 2.45 2.45 0 0 1-.1 4.87h-.5M8 7.25v6.25M5.75 11.25L8 13.5l2.25-2.25" />,
  // VS Code's sparkle: a star of four points, a small one beside it
  sparkle: (
    <>
      <path d="M7 3.25C7.45 6.4 8.6 7.55 11.75 8 8.6 8.45 7.45 9.6 7 12.75 6.55 9.6 5.4 8.45 2.25 8 5.4 7.55 6.55 6.4 7 3.25z" />
      <path d="M12.25 2v3M10.75 3.5h3" />
    </>
  ),
  box: (
    <>
      <path d="M8 1.75l5.75 3v6.5L8 14.25l-5.75-3v-6.5z" />
      <path d="M2.25 4.75L8 7.75l5.75-3M8 7.75v6.5" />
    </>
  ),
  server: (
    <>
      <rect x="2.25" y="2.25" width="11.5" height="5" rx="1.25" />
      <rect x="2.25" y="8.75" width="11.5" height="5" rx="1.25" />
      <path d="M4.75 4.75h.01M4.75 11.25h.01" stroke-width="1.8" />
    </>
  ),
  // This computer (VS Code's device-desktop): a screen on its stand, so it stands apart from the SSH hosts' server
  desktop: (
    <>
      <rect x="1.75" y="2.25" width="12.5" height="8.5" rx="1.25" />
      <path d="M8 10.75v2.75M5.25 13.5h5.5" />
    </>
  ),
  eye: (
    <>
      <path d="M1.5 8S3.9 3.5 8 3.5 14.5 8 14.5 8 12.1 12.5 8 12.5 1.5 8 1.5 8z" />
      <circle cx="8" cy="8" r="2" />
    </>
  ),
  edit: (
    <>
      <path d="M10.75 2.75l2.5 2.5-7.5 7.5-3.25 0.75 0.75-3.25z" />
      <path d="M9.25 4.25l2.5 2.5" />
    </>
  ),
  send: <path d="M2.5 8l11-5.5-3.5 11-2.5-4.5zM7.5 9l6-6.5" />,
  move: <path d="M2.5 8h8M7.75 5.25L10.5 8l-2.75 2.75M13.25 3v10" />,
  // a page with an arrow out of it (a plan into its project) or into it (back to its account)
  export: (
    <>
      <path d="M8.5 13.75H4a1 1 0 0 1-1-1v-9.5a1 1 0 0 1 1-1h4.25l3 3V8" />
      <path d="M8 2.25v3.25h3.25M9.5 11.75h5M12.75 10l1.75 1.75-1.75 1.75" />
    </>
  ),
  // a floppy disk, VS Code's save
  save: (
    <>
      <path d="M2.75 3.75a1 1 0 0 1 1-1h7.25l2.25 2.25v7.25a1 1 0 0 1-1 1h-8.5a1 1 0 0 1-1-1z" />
      <path d="M5.25 2.75v3h4.5v-3M4.75 13.25v-4.5h6.5v4.5" />
    </>
  ),
  import: (
    <>
      <path d="M8.5 13.75H4a1 1 0 0 1-1-1v-9.5a1 1 0 0 1 1-1h4.25l3 3V8" />
      <path d="M8 2.25v3.25h3.25M14.5 11.75h-5M11.25 10L9.5 11.75l1.75 1.75" />
    </>
  ),
  add: <path d="M8 3v10M3 8h10" />,
  star: <path d="M8 1.9l1.85 3.8 4.15.6-3 2.93.7 4.13L8 11.4l-3.7 1.96.7-4.13-3-2.93 4.15-.6z" />,
  starFull: <path d="M8 1.9l1.85 3.8 4.15.6-3 2.93.7 4.13L8 11.4l-3.7 1.96.7-4.13-3-2.93 4.15-.6z" fill="currentColor" />,
  // (an eye, struck out: hidden, nothing deleted)
  eyeClosed: (
    <>
      <path d="M1.5 8S3.9 3.5 8 3.5 14.5 8 14.5 8 12.1 12.5 8 12.5 1.5 8 1.5 8z" />
      <circle cx="8" cy="8" r="2" />
      <path d="M2.75 13.25l10.5-10.5" />
    </>
  ),
  window: (
    <>
      <rect x="2.25" y="3" width="11.5" height="10" rx="1.25" />
      <path d="M2.25 5.75h11.5" />
    </>
  ),
  zoomIn: (
    <>
      <circle cx="7" cy="7" r="4.25" />
      <path d="M10.2 10.2l3.3 3.3M5 7h4M7 5v4" />
    </>
  ),
  zoomOut: (
    <>
      <circle cx="7" cy="7" r="4.25" />
      <path d="M10.2 10.2l3.3 3.3M5 7h4" />
    </>
  ),
  check: <path d="M3 8.5l3 3 7-7" />,
  compress: <path d="M8 1.5V6M5.5 3.5L8 6l2.5-2.5M8 14.5V10m-2.5 2.5L8 10l2.5 2.5M3 8h10" />,
  quote: <path d="M3 4.5h10M6 8h7M6 11.5h7M3 7v5.5" />,
  // Side questions: a speech bubble (as chat) asking something
  question: (
    <>
      <path d="M2.5 3.75c0-.7.55-1.25 1.25-1.25h8.5c.7 0 1.25.55 1.25 1.25v5.5c0 .7-.55 1.25-1.25 1.25H7l-3 2.75V10.5h-.25c-.7 0-1.25-.55-1.25-1.25z" />
      <path d="M6.65 5.15a1.4 1.4 0 0 1 2.7.45c0 .9-1.35 1.05-1.35 1.9" />
      <path d="M8 8.75v.1" stroke-width="1.6" />
    </>
  ),
  checkAll: <path d="M1.75 8.75l2.75 2.75 6.25-6.5M7.5 11.25l.25.25 6.5-6.75" />,
  // (a circle struck through: no, as Breeze's dialog-cancel)
  deny: (
    <>
      <circle cx="8" cy="8" r="5.5" />
      <path d="M4.1 11.9l7.8-7.8" />
    </>
  ),
  globe: (
    <>
      <circle cx="8" cy="8" r="5.75" />
      <path d="M2.25 8h11.5M8 2.25c-2.1 2.2-2.1 9.3 0 11.5M8 2.25c2.1 2.2 2.1 9.3 0 11.5" />
    </>
  ),
  terminal: (
    <>
      <rect x="1.75" y="2.75" width="12.5" height="10.5" rx="1.25" />
      <path d="M4.5 6.25l2 1.75-2 1.75M8 10.25h3.5" />
    </>
  ),
  folderLock: (
    <>
      <path d="M8 13H3c-.55 0-1-.45-1-1V4c0-.55.45-1 1-1h3.5l1.5 1.75h5c.55 0 1 .45 1 1V8" />
      <rect x="9.5" y="10.25" width="4.5" height="3.5" rx="0.6" />
      <path d="M10.5 10.25v-1a1.25 1.25 0 0 1 2.5 0v1" />
    </>
  ),
  plug: <path d="M6 2.5v3M10 2.5v3M4.25 5.5h7.5v2.25a3.75 3.75 0 0 1-7.5 0zM8 11.5v2.5" />,
  clock: (
    <>
      <circle cx="8" cy="8" r="5.75" />
      <path d="M8 4.75V8l2.25 1.5" />
    </>
  ),
  // (the two that say something is wrong: colored by their class, see styles.css)
  warning: (
    <>
      <path d="M8 2.25l6 10.75H2z" />
      <path d="M8 6.5v3" />
      <path d="M8 11.4v.1" stroke-width="1.6" />
    </>
  ),
  error: (
    <>
      <circle cx="8" cy="8" r="5.75" />
      <path d="M8 4.9v3.6" />
      <path d="M8 10.9v.1" stroke-width="1.6" />
    </>
  ),
  // (a message that only tells, beside warning and error: VS Code's info codicon)
  info: (
    <>
      <circle cx="8" cy="8" r="5.75" />
      <path d="M8 7.1v3.6" />
      <path d="M8 5v.1" stroke-width="1.6" />
    </>
  ),
  // (a pick list's title bar buttons, after VS Code's codicons: a box over another, a plus to unfold all, a minus to fold)
  expandAll: (
    <>
      <path d="M4.75 2.25h7.5c.85 0 1.5.65 1.5 1.5v7.5" />
      <rect x="2.25" y="4.75" width="9" height="9" rx="1.25" />
      <path d="M6.75 7v4.5M4.5 9.25H9" />
    </>
  ),
  // (VS Code's clear-all: lines, and a cross over the last: the settings search's Clear Settings Search Input)
  clearAll: <path d="M2.25 4h11.5M2.25 7.5h11.5M2.25 11h5.5M10 9.75l3.5 3.5M13.5 9.75l-3.5 3.5" />,
  collapseAll: (
    <>
      <path d="M4.75 2.25h7.5c.85 0 1.5.65 1.5 1.5v7.5" />
      <rect x="2.25" y="4.75" width="9" height="9" rx="1.25" />
      <path d="M4.5 9.25H9" />
    </>
  ),
  chat: <path d="M2.5 3.75c0-.7.55-1.25 1.25-1.25h8.5c.7 0 1.25.55 1.25 1.25v5.5c0 .7-.55 1.25-1.25 1.25H7l-3 2.75V10.5h-.25c-.7 0-1.25-.55-1.25-1.25z" />,
  // Talpy Chat: Talpa's dome on the burrow line, a speech bubble on his head (media/talpy-chat.svg's
  // plain 16 px one, Plasma's talpy-chat-symbolic.svg: filled on its pixel grid, not a line)
  talpyChat: (
    <g fill="currentColor" stroke="none">
      <path fill-rule="evenodd" d="M7 1H14V2H15V5H14V6H8V7H7V5H6V2H7ZM7 2V5H14V2ZM8 3H9V4H8ZM10 3H11V4H10ZM12 3H13V4H12Z" />
      <path fill-rule="evenodd" d="M2 14V10.5C2 8.3 3.6 7 5.6 7H8.4C10.4 7 12 8.3 12 10.5V14ZM3 14V10.5C3 8.9 4.2 8 5.6 8H8.4C9.8 8 11 8.9 11 10.5V14Z" />
      <path d="M5 10H6V12H5ZM8 10H9V12H8ZM1 14H13V15H1Z" />
    </g>
  ),
  // (a bubble with a plus: a new chat, not a new account)
  newChat: (
    <>
      <path d="M2.5 3.75c0-.7.55-1.25 1.25-1.25h8.5c.7 0 1.25.55 1.25 1.25v5.5c0 .7-.55 1.25-1.25 1.25H7l-3 2.75V10.5h-.25c-.7 0-1.25-.55-1.25-1.25z" />
      <path d="M8 4.5v4M6 6.5h4" />
    </>
  ),
  gear: (
    <>
      <path d="M12.72 6.69l1.61.36v1.9l-1.61.36-.46 1.1.88 1.4-1.33 1.33-1.4-.88-1.1.46-.36 1.61h-1.9l-.36-1.61-1.1-.46-1.4.88-1.33-1.33.88-1.4-.46-1.1-1.61-.36v-1.9l1.61-.36.46-1.1-.88-1.4 1.33-1.33 1.4.88 1.1-.46.36-1.61h1.9l.36 1.61 1.1.46 1.4-.88 1.33 1.33-.88 1.4z" />
      <circle cx="8" cy="8" r="2" />
    </>
  ),
  // (Breeze's configure, as Plasma shows it at this size: two sliders, the upper knob filled, the lower a ring)
  sliders: (
    <>
      <path d="M2.5 4.5h11M2.5 11.5h.25M7.25 11.5h6.25" />
      <circle cx="10" cy="4.5" r="2" fill="currentColor" />
      <circle cx="5" cy="11.5" r="1.6" />
    </>
  ),
  chart: <path d="M2.5 13.5h11M4.5 11V8M8 11V3.5M11.5 11V6" />,
  gauge: <path d="M2.75 11.75a5.25 5.25 0 1 1 10.5 0M8 11.75l2.5-3.25" />,
  lightbulb: <path d="M6 11.25v-1C4.65 9.45 3.75 8.05 3.75 6.5a4.25 4.25 0 0 1 8.5 0c0 1.55-.9 2.95-2.25 3.75v1zM6.25 13.75h3.5" />,
  shield: <path d="M8 1.75l5 2v4c0 3.1-2.15 5.35-5 6.5-2.85-1.15-5-3.4-5-6.5v-4z" />,
  folder: <path d="M2 4c0-.55.45-1 1-1h3.5l1.5 1.75h5c.55 0 1 .45 1 1V12c0 .55-.45 1-1 1H3c-.55 0-1-.45-1-1z" />,
  mic: (
    <>
      <rect x="6" y="1.75" width="4" height="7.5" rx="2" />
      <path d="M3.75 7.5a4.25 4.25 0 0 0 8.5 0M8 11.75v2.5M5.75 14.25h4.5" />
    </>
  ),
  attach: <path d="M11.25 5v5.75a3.25 3.25 0 0 1-6.5 0V4.5a2.25 2.25 0 0 1 4.5 0v5.75a1.125 1.125 0 0 1-2.25 0V6" transform="rotate(45 8 8.1)" />,
  camera: (
    <>
      <path d="M1.75 5.5c0-.7.55-1.25 1.25-1.25h2l1.25-1.75h3.5l1.25 1.75h2c.7 0 1.25.55 1.25 1.25v6.25c0 .7-.55 1.25-1.25 1.25H3c-.7 0-1.25-.55-1.25-1.25z" />
      <circle cx="8" cy="8.5" r="2.5" />
    </>
  ),
  external: (
    <>
      <path d="M9.5 2.5h4v4M13.5 2.5L8 8" />
      <path d="M12 9.5v2.75c0 .7-.55 1.25-1.25 1.25h-7c-.7 0-1.25-.55-1.25-1.25v-7C2.5 4.55 3.05 4 3.75 4H6.5" />
    </>
  ),
  // (a plan: a list with ticks, as Plasma's view-task)
  task: <path d="M2.5 4.25l1.25 1.25 2-2.25M2.5 10.25l1.25 1.25 2-2.25M8 4.5h5.5M8 10.5h5.5" />,
  user: (
    <>
      <circle cx="8" cy="5.25" r="2.75" />
      <path d="M2.75 13.75c0-2.75 2.35-4.5 5.25-4.5s5.25 1.75 5.25 4.5" />
    </>
  ),
  bookmark: <path d="M4.25 2.25h7.5v11.5L8 10.75l-3.75 3z" />,
  bookmarkFull: <path d="M4.25 2.25h7.5v11.5L8 10.75l-3.75 3z" fill="currentColor" />,
  note: <path d="M3.25 2.25h6.5l3 3v8.5h-9.5zM9.75 2.25v3h3M5.5 8.25h5M5.5 11h5" />,
  // a picture: a frame with a hill and the sun (as Plasma's insert-image)
  image: (
    <>
      <rect x="2.25" y="2.75" width="11.5" height="10.5" rx="1.25" />
      <circle cx="5.75" cy="6" r="1.1" />
      <path d="M2.5 12l3.75-3.5 2.5 2.25 2-1.75 2.75 2.75" />
    </>
  ),
  // a page's source: angle brackets (as Plasma's code-context)
  code: <path d="M5.5 4.25L1.75 8l3.75 3.75M10.5 4.25L14.25 8l-3.75 3.75M9 3l-2 10" />,
  more: <path d="M8 2.5v7M4.75 6.5L8 9.75l3.25-3.25M3 13.25h10" />,
  // VS Code's circle-filled (a chat's colour: the chat menu's swatches; its stroke the colour too, or an edge where it
  // would vanish: styles.css [data-chat-color])
  circleFilled: <circle cx="8" cy="8" r="4.5" fill="currentColor" />,
  // More Actions... (VS Code's toolbar-more codicon: three dots in a row)
  ellipsis: (
    <>
      <circle cx="3.5" cy="8" r="1" fill="currentColor" stroke="none" />
      <circle cx="8" cy="8" r="1" fill="currentColor" stroke="none" />
      <circle cx="12.5" cy="8" r="1" fill="currentColor" stroke="none" />
    </>
  ),
  trash: <path d="M2.75 4.25h10.5M6.25 4.25v-1.5h3.5v1.5M4 4.25l.75 9.25h6.5l.75-9.25M6.75 6.75v4.5M9.25 6.75v4.5" />,
  // a change taken back: an arrow that turns back (Undo, as Plasma's edit-undo)
  undo: <path d="M5.5 3.25L2.75 6l2.75 2.75M3 6h6.25a3.75 3.75 0 0 1 0 7.5H6.5" />,
  // a commit: a dot on a line (as Plasma's vcs-commit)
  commit: (
    <>
      <circle cx="8" cy="8" r="2.75" />
      <path d="M1.75 8h3.5M10.75 8h3.5" />
    </>
  ),
};

// Talpy Chat's own icon, in colour (icons.mjs talpyChatLogo: Plasma's talpy-chat.svg), where the
// Open in ▸ menu names it: an image, so its shading stays its own
export function TalpyChatLogo({ class: cls }: { class?: string }) {
  return <img class={"icon" + (cls ? " " + cls : "")} src={talpyChatSvg} width={16} height={16} alt="" aria-hidden="true" />;
}

// Talpy Den's own icon, in colour (media/icon.svg: the app's, its windows' and its launcher's), where the app's title
// bar has it (components/TitleBar.tsx), as VS Code's title bar has its code-icon.svg
export function TalpyDenLogo({ class: cls }: { class?: string }) {
  return <img class={"icon" + (cls ? " " + cls : "")} src={talpyDenSvg} width={16} height={16} alt="" aria-hidden="true" />;
}

// The window's buttons in the app's own title bar: VS Code's codicons chrome-minimize, chrome-maximize, chrome-restore
// and chrome-close (U+EABA, U+EAB9, U+EABB, U+EAB8 of its codicon.ttf, VS Code 1.149 as installed: each glyph's outline
// at 16 px, its em of 300 units, filled, as the font draws them), not line icons: the page loads no codicon font
export type WindowGlyphName = "chromeMinimize" | "chromeMaximize" | "chromeRestore" | "chromeClose";
const WINDOW_GLYPHS: Readonly<Record<WindowGlyphName, string>> = {
  chromeMinimize: "M2.99 7.52Q2.99 7.31 3.15 7.15Q3.31 6.99 3.52 6.99L12.48 6.99Q12.69 6.99 12.85 7.15Q13.01 7.31 13.01 7.52Q13.01 7.73 12.85 7.87Q12.69 8 12.48 8L3.52 8Q3.31 8 3.15 7.87Q2.99 7.73 2.99 7.52Z",
  chromeMaximize: "M2.03 4.48Q2.03 3.47 2.75 2.72Q3.47 1.97 4.48 2.03L11.52 2.03Q12.53 1.97 13.28 2.72Q14.03 3.47 13.97 4.48L13.97 11.52Q14.03 12.53 13.28 13.28Q12.53 14.03 11.52 13.97L4.48 13.97Q3.47 13.97 2.75 13.25Q2.03 12.53 2.03 11.52L2.03 4.48ZM4.48 2.99Q3.89 2.99 3.44 3.44Q2.99 3.89 2.99 4.48L2.99 11.52Q2.99 12.11 3.44 12.56Q3.89 13.01 4.48 13.01L11.52 13.01Q12.11 13.01 12.56 12.56Q13.01 12.11 13.01 11.52L13.01 4.48Q13.01 3.89 12.56 3.44Q12.11 2.99 11.52 2.99L4.48 2.99Z",
  chromeRestore: "M5.07 4Q5.23 3.57 5.63 3.28Q6.03 2.99 6.51 2.99L9.97 2.99Q11.25 2.99 12.13 3.87Q13.01 4.75 13.01 5.97L13.01 9.49Q13.01 9.97 12.72 10.37Q12.43 10.77 12 10.93L12 5.97Q12 5.17 11.41 4.59Q10.83 4 9.97 4L5.07 4ZM4.48 5.01L9.49 5.01Q10.13 5.01 10.56 5.44Q10.99 5.87 10.99 6.51L10.99 11.52Q10.99 12.11 10.56 12.56Q10.13 13.01 9.49 13.01L4.48 13.01Q3.89 13.01 3.44 12.56Q2.99 12.11 2.99 11.52L2.99 6.51Q2.99 5.87 3.44 5.44Q3.89 5.01 4.48 5.01ZM4.48 5.97Q4.27 5.97 4.13 6.13Q4 6.29 4 6.51L4 11.52Q4 11.73 4.13 11.87Q4.27 12 4.48 12L9.49 12Q9.71 12 9.87 11.87Q10.03 11.73 10.03 11.52L10.03 6.51Q10.03 6.29 9.87 6.13Q9.71 5.97 9.49 5.97L4.48 5.97Z",
  chromeClose: "M2.61 2.72L2.67 2.67Q2.77 2.51 2.96 2.51Q3.15 2.51 3.31 2.61L8 7.31L12.64 2.67Q12.8 2.51 13.01 2.51Q13.23 2.51 13.36 2.64Q13.49 2.77 13.49 2.99Q13.49 3.2 13.33 3.36L8.69 8L13.33 12.64Q13.49 12.8 13.49 12.96Q13.49 13.12 13.39 13.28L13.33 13.33Q13.23 13.49 13.04 13.49Q12.85 13.49 12.69 13.39L8 8.69L3.36 13.33Q3.2 13.49 2.99 13.49Q2.77 13.49 2.64 13.36Q2.51 13.23 2.51 13.01Q2.51 12.8 2.67 12.64L7.31 8L2.67 3.36Q2.51 3.2 2.51 3.04Q2.51 2.88 2.61 2.72L2.67 2.67L2.61 2.72Z",
};
export function WindowGlyph({ name }: { name: WindowGlyphName }) {
  return (
    <svg class="icon" viewBox="0 0 16 16" width="16" height="16" fill="currentColor" fill-rule="evenodd" aria-hidden="true" focusable="false">
      <path d={WINDOW_GLYPHS[name]} />
    </svg>
  );
}

// The icon of each meaning (only those VS Code has a button or mark for are
// asked for: tests/test_icons.py)
export const I = vscode as Readonly<Record<Meaning, IconName>>;

// Another coding agent's icon where it has none of its own (the registry's icons aren't shipped; your own command's
// agent, a model server's): one plain line icon, VS Code's code, wherever an agent's icon is drawn. Not a meaning of
// icons.mjs: the widgets list no other agents
export const AGENT_ICON: IconName = "code";

// A made picture's Save as… in a narrow chat, where its words have no room (the table has the widgets' icons for save, and
// none for VS Code, whose buttons say it)
export const SAVE_ICON: IconName = "save";

// The icons colored where the color says something (icons.mjs TONES: cancel
// and delete red, done and allow green, a star yellow…); undefined: plain
export const T = TONES as Readonly<Partial<Record<Meaning, Tone>>>;

// A memory's icon by its kind, as Plasma's: a note about you, feedback, a
// project, a reference, the account's CLAUDE.md, else a note
export function memoryIcon(type: string): IconName {
  return I[memoryMeaning(type)];
}

export function Icon({ name, class: cls, tone }: { name: IconName; class?: string; tone?: Tone }) {
  const t = tone ?? (name === "warning" ? "neutral" : name === "error" ? "negative" : undefined);
  return (
    <svg
      class={"icon" + (t ? ` tone-${t}` : "") + (cls ? " " + cls : "")}
      viewBox="0 0 16 16"
      width="16"
      height="16"
      fill="none"
      stroke="currentColor"
      stroke-width="1.3"
      stroke-linecap="round"
      stroke-linejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      {shapes[name]}
    </svg>
  );
}
