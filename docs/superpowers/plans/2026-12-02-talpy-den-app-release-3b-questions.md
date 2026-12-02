# Release 3b: questions for the owner

For `2026-12-02-talpy-den-app-release-3b.md`. Execution goes ahead on the defaults below. Say "the other way" for any you want changed.

**Q1. Should the app own a name of its own on your session bus, so KWin can tell it about its windows? (Tasks 25, 33, 36)**
- **Default:** yes. The name is `org.wzaielamri.talpyden.app.Windows`.
  - It answers only KWin's script.
  - The script tells it when a window is minimized, on another desktop or covered by other windows, and where a chat's window was.
- **Why:**
  - KWin knows these things, and Chromium 156 doesn't pass them to the page.
  - A KWin script can reach the app only through D-Bus.
  - There's no network port: your own bus is a Unix socket. Any other caller is refused, and nothing it hears is logged or sent anywhere.
- **The other way:** no name.
  - A working chat window behind another window, or minimized from the task bar, keeps drawing (4 frames a second since the week-of-use round).
  - A chat window reopened later goes where KWin puts new windows.

**Q2. Which key should the app's global shortcut use? (Task 34)**
- **Default:** Ctrl+Alt+Shift+C, VS Code's key for Go to the Chat That Needs You.
  - The widget keeps its own key while both run.
  - On Plasma's Wayland, Plasma keeps the key once it's taken. You change it in System Settings → Shortcuts → Talpy Den.
- **Why:** the same key in VS Code and the app, and it doesn't clash with the widget's.
- **The other way:**
  - no key until you set one, as the widget starts; or
  - the import takes the widget's key. While both run, the two would then fight over one key, and Plasma gives it to whichever took it first.

**Q3. Should each chat's window come back where that chat's window was, also after a restart, and a new one open beside the dashboard? (Task 36)**
- **Default:** yes.
  - The place is kept per chat (its id, never its name), for the 50 used last.
  - A chat with no kept place opens beside the dashboard, on the side with more room, as the widget opens its chat windows beside its popup.
  - On a screen that's gone, KWin places it.
- **Why:** what you asked for, and what the widget does.
- **The other way:** KWin places every chat window, and only a window shown again at once is put back (today).

**Q4. Is it all right that the widget and the app both send to your phone while both run? (Task 30)**
- **Default:** yes, as both notify today (release 3's Q2). You turn one off: the widget's Settings → Notifications → Phone, or the app's.
- **Why:** joining the two would mean changing the widget, which release 4 removes.
- **The other way:** the app's first start turns the widget's phone setting off. That writes into Plasma's widget config and needs Plasma restarted.

**Q5. The tray menu gets all of the widget's right-click items, flat. Too long? (Task 26)**
- **Default:** all of them, in the widget's order, after the chats:
  - Refresh, then Show Hidden … Again;
  - the three games, then Playful Talpy;
  - Open Usage Page on claude.ai;
  - the default account's radios.
- **Why:** parity with the widget, which has no submenus either.
- **The other way:** a "More" submenu for the games, Playful Talpy and the usage page, to keep the top short.

## The owner's answers (2026-12-03)

- **Q1:** yes, the app's own bus name, answering KWin's script only.
- **Q2:** Ctrl+Alt+Shift+C.
- **Q3:** yes, each chat's window back where it was, also after a restart; a new one beside the dashboard.
- **Q4:** not asked; the default stands (both send while both run; turn one off).
- **Q5:** **the other way**: a "More" submenu for the games, Playful Talpy and the usage page; the rest of the widget's items flat.
