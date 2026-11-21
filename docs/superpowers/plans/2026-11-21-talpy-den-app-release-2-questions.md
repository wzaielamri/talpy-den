# Release 2 (the core process): questions and my calls

For `2026-11-21-talpy-den-app-release-2-core-process.md`. Execution can go ahead on the defaults below. Each owner question names its default.

## Questions only the owner can answer

These would change what gets built.

**Q1. One session per VS Code window inside the core, or one shared core for all windows now?**
- **Default:** a session per window.
- **What that means:** the core process runs, for each connected window, the same objects VS Code runs in-process today (dashboard, notifier, actions, Talpy Chat). They share one Python worker, and identical checks in flight share one answer.
- **Why:** today the dashboard, the notifier and "away" are per window (its focus, its Remote-SSH host, its folders, its session id). Keeping them per window keeps release 1's behaviour by construction.
- **The cost:** two windows still poll and watch twice, though through one Python. The spec's "watches Claude Code once" comes in release 3, when the app's windows show what a shared core must hold.
- **The other way:** one core state for all windows now. That means reworking the dashboard and notifier around several windows, and a larger, riskier release 2.

**Q2. Should `install.sh` install the core service by default, or only with `--core`?**
- **Default:** only with `./install.sh --core`.
- **Why:** nothing users see depends on it yet, and the app's packages carry it from release 3.
- **Then:** a plain `./install.sh` upgrades the core when it is installed, so it never drifts from the checkout.
- If you want it for everyone who runs `install.sh` (KDE and GNOME users), it becomes the default, with a way to skip it.

**Q3. Which Node runs the service before the app exists?**
- **Default:** the `node` found when `install.sh` runs (18 or newer). Its absolute path goes into the unit.
- **The risk:** an nvm Node that is upgraded or removed later breaks the unit. VS Code then falls back to its own core within 3 s and logs why, and `./install.sh` fixes it.
- **Other options:**
  - VS Code's own Electron with `ELECTRON_RUN_AS_NODE=1`, whose path differs per install (deb, rpm, flatpak, snap);
  - no service until the app (release 3) brings Electron. You declined folding release 2 into 3, so not that.

**Q4. When the core crashes or restarts mid-session, may the Talpy Chat tabs of that window close?**
- **Default:** yes. The window reconnects (or runs its own core), and the dashboard comes back with the whole state. The chat tabs the lost core opened close, and you reopen them from the dashboard.
- **Keeping them open** needs the new core to adopt each tab, find its chat and reload its conversation: a few days more work, for a rare event.

## Design gaps I settled myself (my calls)

1. **The seam comes first, in-process.**
   - What I did: VS Code's code reaches the core only through `startSession` and ports. `view.ts`'s message handling and the logic still in `extension.ts` (the Monday recap, answer-oldest, job requests, Send Feedback) move into core in this release, not in release 3 as release 1's LATER list said.
   - Why: a connected window has no core objects to call, so anything left in VS Code would work in-process only. It is also how "same behaviour in both modes" holds: one code path.
2. **Settings, environment and the notifier's lead are per window.**
   - What I did: `useSettingsHost` goes. Each host gets its own `Settings`. Helpers run with the window's environment, and the notifier's lead is per session, not per process id.
   - Why:
     - every session in one process would otherwise share one window's settings;
     - every session would claim to lead, so every window would notify;
     - helpers would run with systemd's `PATH`: `claude` not found, no `SSH_AUTH_SOCK`.
3. **The build must match exactly.**
   - What I did: the hello carries `PROTOCOL = 1` and a build id, the version plus a hash of core's sources, the Python code and the shared `.mjs`. The core refuses any other build, and VS Code then runs its own core.
   - Why: in release 2 VS Code shows its own UI files to the service's core, so any skew in the message shapes would break the view silently. Release 4 relaxes this to the spec's minimum app version, once VS Code loads the app's UI files.
4. **The core's settings file waits for release 3.**
   - What I did: in release 2, a connected session reads its window's VS Code settings through the connection: a snapshot in the hello, then changes.
   - Why: the spec's settings file (`$XDG_CONFIG_HOME/talpy-den/settings.json`), its one-time import and the mirroring come with the app's settings page, which is its only other reader.
5. **The service runs only under socket activation.**
   - What I did: the core never binds or unlinks the socket path itself; systemd owns it (`RemoveOnStop=yes`, `DirectoryMode=0700`, `SocketMode=0600`). By hand: `systemd-socket-activate`. Tests use a small Python stand-in for systemd.
   - Why: two cores racing and stale socket files then can't happen in the core. No lock-file code is needed.
6. **A core with no window does nothing.**
   - What I did: no session, no checks, no Python. It stays running once started.
   - Why: the spec's "notifies and starts queued tasks even with no window" needs desktop notifications, which come with the app in release 3. Until then, without a window, the Plasma widget and VS Code's own core do what they do today.
7. **The locked screen is watched in the service only.**
   - What I did: `gdbus monitor` on `org.freedesktop.ScreenSaver`, as the Plasma widget's `LockWatch.qml`. Dashboard pages hold still while locked; checks and notifications go on.
   - Why: in-process VS Code stays exactly release 1, with no extra process per window.
   - Note: GNOME may not emit that signal; there, pages don't hold still for the lock, as today.
8. **Dialogs never time out across the connection.**
   - What I did: an open dialog that loses its core resolves as cancelled (Escape).
   - Why: a dialog may stay open for hours, and a hang or an error would be worse than a cancel.
9. **Reconnect policy.**
   - What I did: one reconnect, then in-process. A second drop within 60 s means in-process for the rest of that window's life. VS Code checks for the socket at start only, as the spec says, so a window started before the socket unit at login runs its own core until reloaded.
   - Why: no flapping; the notifier's lead keeps the two cores from both notifying.
10. **Activation doesn't wait for the core.**
    - What I did: VS Code registers its view, status bar and commands at once. The connect attempt (at most 3 s) runs behind it, and anything that comes first waits for the session.
    - Why: a failing service would otherwise delay VS Code's view by 3 s.
11. **`TALPY_DEN_CORE=off`** in VS Code's environment forces the in-process core. It is a debugging switch, not a setting, so users see nothing new.
12. **The journal.**
    - What I did: the service writes only lifecycle lines there. A session's log lines go to its window's "Talpy Den" output channel, as today.
    - Why: the journal persists on disk, and chat content must not end up there (`docs/privacy.md` gets the section).
13. **The Python worker.**
    - What I did:
      - It runs only `talpy_den.py`'s main (the status check and Find); everything else still spawns.
      - It is used in both modes, so VS Code users without the service save the ~5% of a core too, as the spec intends.
      - Three crashes in a minute: back to spawning for 10 minutes.
      - It is recycled after 1800 checks (about an hour).
      - The window's environment is applied per request.
    - Why: the spec names the status check as the cost, and the fallback keeps today's path one step away.
14. **The unit isn't sandboxed beyond `UMask=0077`.**
    - What I did: no `NoNewPrivileges`, `ProtectHome` or similar.
    - Why: the core's helpers must act as the user. They run `ssh`, `podman` (rootless podman can need the setuid `newuidmap`), terminals and `claude`.
15. **The installed core has its own copy of the Python code**, in `~/.local/share/talpy-den/core/code`. The service's scripts then always match its build, whatever version the Plasma widget or the extension has.
16. **Pictures in Talpy Chat across the connection.** `PaneSurface.resourceUri` is synchronous. Connected, it returns a `talpy-resource:` placeholder that the window turns into its webview's own address before posting. Only paths inside Talpy Den's pictures folder are turned; any other placeholder becomes empty.
17. **What a client subscribes to.**
    - What I did: release 2 has one client kind, `vscode`, which gets a session.
    - Why: the "summary" and "open this" messages for thin clients wait for the clients that use them, the D-Bus parts in release 4.

## The owner's answers (2026-11-21)

- Q1: a session per VS Code window inside the core (the default).
- Q2: `install.sh` installs the core service only with `--core` (the default).
- Q3: the service runs the `node` found when `install.sh` runs (the default).
- Q4: when the core crashes or restarts, that window's Talpy Chat tabs may close (the default).
