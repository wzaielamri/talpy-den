# Talpy Den app, release 2: the core process and its connection Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Run Talpy Den's core as a per-user background process, started on demand by a systemd user socket, that VS Code windows connect to over a private Unix socket with one typed protocol, with a long-running Python worker for the status check; VS Code without that service runs the core in-process exactly as in release 1, and users see the same in both modes.

**Architecture:** Three layers, in this order, so every task leaves a working Talpy Den.
1. **The seam, in-process (Tasks 1–5).** VS Code's code reaches the core only through `startSession(host, ports, options)` and ports; the dashboard's pages and VS Code's own chrome (status bar, badge, context keys) become ports too. Everything that is per window (settings, the environment helpers run with, the notifier's lead) is read from the window's host, never from the process.
2. **The connection (Tasks 6–8).** NDJSON frames, a `Connection` with requests both ways and events, and a proxy on each side (`RemoteHost`/`serveHost`, `remotePorts`/`servePorts`, `RemoteSession`/`serveSession`), so a session in another process sees its window exactly as an in-process one does.
3. **The process (Tasks 9–11).** `talpy-den-core.js` under socket activation runs **one session per connected window**: the release-1 object graph, unchanged, sharing one pool of Python workers. VS Code connects at start when the socket is there and the build matches; otherwise it runs the session itself.

**Tech Stack:** TypeScript (strict, ES2022, CommonJS), esbuild, `node:test`, Node `net` (Unix sockets), Python 3 (the worker; SSH hosts' scripts stay 3.7), systemd user units, bash (`install.sh`).

**Spec:** `docs/superpowers/specs/2026-11-20-talpy-den-app-design.md`. Sections: "The core" (Python, One per user, Locked screen), "The connection", "VS Code", "Privacy and security rules", "Performance budgets", "Releases, in order" item 2, "Testing", "Risks" (two cores at once). Release 1's plan (`docs/superpowers/plans/2026-11-20-talpy-den-app-release-1-core.md`) says what the code looks like now.

## Progress and handoff

Kept current after every task (the owner's rule: "always save and update the plan so new chats can follow up"). A new chat resumes from here: read this section, then the next open task.

- **Execution:** subagent-driven, as release 1. The owner said to go on release after release without stopping (2026-11-21); questions are collected for later.
- **Branch:** `worktree-app-core-r2`, in the worktree `.claude/worktrees/app-core-r1`. It starts from release 1's head 24a92ae3, after release 1's fix wave and test cleanup. Release 1 waits for the owner's check in VS Code before it merges into `main`; once it has, `main` is merged in here.
- **Execution ledger:** `.superpowers/sdd/2026-11-21-talpy-den-app-release-2-core-process/progress.md` in the worktree (git-ignored scratch), as for release 1.
- **Before Task 1:** release 1's final fix wave (`.superpowers/sdd/2026-11-20-talpy-den-app-release-1-core/final-fixes.md`) and the owner's test cleanup step are done on the base branch. This plan assumes their results:
  - `HostServices.setContext` is gone (M1);
  - `Emitter` delivers as `vscode.EventEmitter` does (M5);
  - `host.ts` states the focus order (I2) and lists the `other` sections (M2);
  - `ChatSurface` handles focus and paste once (M4).
- **Owner's open questions:** see `2026-11-21-talpy-den-app-release-2-questions.md` next to this plan. Execution goes ahead on the defaults written there.

| Task | Status | Commits | Review | Notes |
|---|---|---|---|---|
| 1 Core stands alone | done | 2511030e | clean | `core/` has its own package: `cd core && npm test` (153) + `cd vscode && npm test` (353) = 506; Python 1670 OK. CI and release checks gain a core step. Both `esbuild.mjs` chdir to their own folder and set `absWorkingDir`. |
| 2 Per window, not per process | done | 9a474917 | clean | `Settings`/`settingsOf(host)` replace the global settings host. `environment.variables`; Backend and helpers get the window's env. The notifier's lead file is `{pid, session, at}`. Core 158, VS Code 353, Python 1670 OK. Carried: Task 4 disposes each session's Notifier; Task 11 hands the lead over across processes. |
| 3 The dashboard's pages and the window's chrome through ports | done | 9a65e44c | clean | `DashboardPages`, `windowView`, `ViewSurfaces`/`ViewPage`, `WindowPort`, `VsCodeWindow`, `core/test/support/fakePorts.ts`. Every message case is the same; the status bar, badge and context keys are identical; game bests keep their keys. `Dashboard.onProjectsRead` added. Core 181, VS Code 343, Python 1670 OK. |
| 4 The session | done | 0207a7ec | clean | `startSession(host, ports, {codeDir, settingsQuery})` builds a window's session in `activate`'s order; every command goes through `session.run`; `extension.ts` keeps VS Code's parts. `Terminals(host, codeDir)`, `Backend(codeDir, …)`, `attachCommandLine`. A seam test pins the extension's core imports. Core 190, VS Code 345, Python 1670 OK. |
| 5 The Python worker | done | fd83db76, 247b04bd | clean after 1 fix round | `worker.py` (JSON lines; stdio isolated; env per request; children reaped; no `__pycache__`) and `WorkerPool` (one worker per python/codeDir; FIFO; dedupe; timeout; fallback; replaced after 1800). CPU of a window's checks on made-up chats: 3.09% → 0.66% of a core. A worker holds about 21 MB (58 MB right after it compiles talpy_den). Core 200, VS Code 345, Python 1678 OK. |
| 6 The protocol | done | 907d1fdb, 52719022 | clean after 1 fix round | JSON-line frames (40 MiB max), requests, replies and events both ways, and hello/welcome/refused with `subscribe: ["session"]`. `buildId` covers every file the core imports. The outbox is capped at 2×MAX_FRAME; an early hello is held for `coreHello`; names from the other end are cut in logs. Core 224, VS Code 345. |
| 7 The host across the connection | done | 65b33fd4 | clean | `RemoteHost`, `SharedState`, `serveHost`, the typed catalogue in `methods.ts`, `OTHER_SETTINGS`, `state.keys()`. The 18-test host contract passes in-process and connected. Core 265, VS Code 345. |
| 8 Ports and the session across the connection | done | f798bf9f, 468fc7d5 | clean after 1 fix round | `remotePorts`, `servePorts(conn, ports, host)` (the window's host is a third argument), `RemoteSession`, `serveSession`. The ports contract and all session tests pass in both modes. Oversized state events close the connection. Picture addresses are rewritten only in `thumbs[].src`, so users' text is never touched. Core 304, VS Code 347. |
| 9 The core service | done | 4a4c964f, 4bfb6ffe | clean after 1 fix round | `talpy-den-core.js` runs under socket activation, with a session per window. It refuses a non-private folder or any socket but its own, and never binds, unlinks or chmods. An `unhandledRejection` guard writes content-free journal lines. Sessions end their helpers and timers; half-open sockets are destroyed. The pool and lock watch stop 30 s after the last window. `activate.py` models systemd's start limit. While locked, pages are told they're hidden. Core 331, VS Code 347, Python 1678 OK. |
| 10 systemd user units and install.sh | done | b0191ae1, 75319bf8 | clean after 1 fix round | `core/systemd/talpy-den-core.{socket,service}`. `./install.sh --core` installs or upgrades the core: the build first (into a cleared dist), then the files staged in `core.new` and moved over, then the units with node's path filled in, `daemon-reload`, and `enable --now` of the socket. An upgrade does `try-restart`. Every step is checked: a failure says which step failed, and says when the old core stays as it was. A plain install upgrades the core only when it's installed. `--uninstall` removes it too; `--uninstall --core` removes only the core. The tests stub systemctl, npm and node. Python 1689 OK. |
| 11 VS Code connects | done | 67fb5b99 | clean | `vscode/src/coreClient.ts`: `connectCore`/`CoreLink` and `WindowSession`. Activation never blocks: commands and page messages wait for the session. The window goes in-process at once when:<ul><li>`TALPY_DEN_CORE=off`;</li><li>`XDG_RUNTIME_DIR` is unset, or its folder is open;</li><li>the socket is missing or stale;</li><li>there is no welcome in 3 s;</li><li>the core refuses.</li></ul>A drop closes the lost session's chat tabs and tries one reconnect; a second drop within 60 s means in-process for good. Ruling A: the core sends a content-free "closing" {reason} before an oversize or not-JSON close, and the window stays in-process for good on it. A core session that leads notifications frees the lead file on dispose, so an in-process window takes over. The tests build bundles the core with the same build id. Core 334, VS Code 364, Python 1689 OK. Carried into Task 12: the side-bar chat's empty view after a drop, and in-process adoption of open pages after a drop. |
| 12 Parity end to end, docs, the owner's check | Steps 1–6 done; 3 and 7 after the install | ffa51434, 0b758eac, 38a336c1 | clean after 1 fix round | `parity.test.ts` runs one scenario in tabs and one in the side bar (VS Code 1.110), each in-process and connected to the real core. It compares every page's whole stream and, at each step's end, what each page shows. It found the core opening a side-bar chat as shown; the fix carries Talpy Chat's place and whether the side bar is shown in the hello and in `chats.state`. A closing window's link closes the tabs the core opened. `TALPY_DEN_DEMO_STEP_MS` holds the demo still in tests. The pets tests run on a test clock. Docs: development, privacy, vscode, install, README and both changelogs. Core 338, VS Code 370, Python 1689; the vsix builds. |
| Merge of main | done | 1af4e86b | — | `main`'s Talpy Chat fixes (bookmarks far back, ↓ Latest, a resumed subagent's time) merged in; core 338, VS Code 376, Python 1719. |
| Final whole-branch review and fix wave | done | aeef1c3f..86e2560a (14 commits) | four reviewers (connection; service, worker and install; session; VS Code and docs), no Critical; the wave re-reviewed, then one targeted follow-up and two small ones | The five Important fixes:<ul><li>a closed window no longer takes the notifier's lead;</li><li>held replies are sent when the core ends a live window's session;</li><li>systemd's start limit trips, with `RestartSec=1` and exit 78 for permanent refusals;</li><li>`KillMode=process`, so a restart doesn't cut SSH terminals;</li><li>the worker uses the window's PATH for python.</li></ul>About 45 minors: frames in one buffer, a handshake cap, unit escaping, the runtime folder made 0700, the hidden pace while locked, an answer shared by paced checks only (checks asked for a reason get fresh ones), the worker recycled after it compiles, async `ssh -G`, a safe lead release, gdbus tied to the core (`setpriv --pdeathsig` where it works), and the docs. Incident on 2026-11-21: a new test's large assertion made node's runner balloon to 42 GB, and the kernel OOM-killed it twice. Every agent test run is now capped (`systemd-run --user --scope -p MemoryMax=8G`). Core 374, VS Code 381, Python 1735 OK; the vsix builds. Next: the install (`./install.sh --core`, the plain install, the vsix), Task 12's Step 3 (measured once the owner's windows have reloaded) and Step 7 (the owner's check); `main` only after it. |

**Mechanical or judgment:**
- Mechanical (a cheap model can do them): Task 1, Task 2 (but for its leader step), Task 10.
- Judgment: Tasks 3–9, 11 and 12.
- Task 7 and Task 9 carry the most risk; give them the strongest model.

Pre-flight (applied): the scan's 22 findings (`.superpowers/sdd/2026-11-21-talpy-den-app-release-2-core-process/preflight.md`), all accepted (Ruling P1) and written into the tasks:
- F1 Task 7's new test file is `core/test/hostConnection.test.ts`; release 1's `remoteHost.test.ts` stays.
- F2 Tasks 3 and 4 repoint the Python and Node tests that grep `view.ts`/`extension.ts` (`test_games`, `test_week`, `test_rows`, `keepGoing.test.ts`).
- F3 Task 1: `extensionFolder()` for `backend.test.ts`, no `vscode/vendor` needed; Task 4 switches to `codeDir`.
- F4 Task 9: both builds copy `code/*.py` beside the bundle; Task 10 installs `dist/code`; Task 11 copies it into `vscode/out/test`.
- F5 Task 6: `MAX_FRAME` is 40 MiB, with 27 MB and 41 MB tests.
- F6 Tasks 11 and 12: the build is defined for the whole tests build; parity asserts the connected leg connected.
- F7 Global Constraints: tests that activate or connect set `TALPY_DEN_CORE=off` or a temp socket folder; kills go by pid.
- F8 Global Constraints: the test environment (temp HOME and XDG, no `CLAUDE_CONFIG_DIR`, a failing `claude` on `PATH`), said again in Tasks 4, 5, 9, 11 and 12.
- F9 Task 9: `LockWatch` runs only while a session exists; service and client tests stub `gdbus`.
- F10 Task 6: `core/build/buildId.d.mts`.
- F11 Task 7: the `other()` key scan matches the generic call forms and `CHAT_FONT_KEYS`, and asserts a non-empty set.
- F12 Task 5: `SystemExit` with a non-int code goes to stderr and gives 1.
- F13 Task 5: worker stderr piped and drained, journal lines without Python text, 3.7 compatible, `environ.clear()` then `update()`.
- F14 Task 1: the `release.yml` pre-release checks gain the core step; Task 12 checks it.
- F15 Task 4: the seam allow-list names `worker (WorkerPool only)`.
- F16 Task 4: `dashboard.ts` gets `hostCheckedAt`, `accounts.ts` is dropped, `Terminals(host, codeDir)`.
- F17 Task 2: the stale-lead test is renamed and the probe prints `$TALPY_PROBE|$VSCODE_X`.
- F18 Task 10: `--core` before the desktop checks, `--help` range widened, `TALPY_DEN_CORE_DIST` for the tests.
- F19 Task 9: `main.ts` runs `main` when it is the entry.
- F20 Task 6: `subscribe: ["session"]` is in the hello.
- F21 Tasks 2 and 4: `sshPort` gets the host's environment; the dispose test checks active resources.
- F22 Task 1: both esbuild scripts start with `process.chdir` to their own folder.

Decisions taken during execution (details in the ledger):
- P1: the pre-flight scan's 22 fixes, applied to this plan before Task 1.
- P2: the seam allow-list also admits `agentRun`'s `agentRunsRoot`, because the URI handler, which stays in VS Code, uses it.
- Carried forward:
  - Task 5/9: a session's `dispose` ends its helpers still running (a pane's `pane.py --wait` outlives its session by up to 50 s).
  - Task 8: `sessionWorld().dispose` must close the connected mode.
  - Task 11: the notifier's lead hands over across processes when the core's leading session closes.
- P3: four protocol minors fixed before the tasks that build on them: the outbox cap, the early hello held, the `clientHello` doc, names from the other end cut in logs.
- P4, for Task 9: about 50 host requests are sent without anyone waiting for the answer (`void host.message(…)`, `state.update`, `settings.update`, `openSettings`, `openExternal`, `showView`, `clipboard.write`, `reloadWindow`). Each rejects when the connection closes or the window's handler fails. Under Node's default, that would end the core for every window.
  - Task 9's `main.ts` installs a `process.on("unhandledRejection")` handler. It writes a journal line without the error's message, which can carry paths or chat text.
  - A service test: a window request that rejects with nothing awaiting it doesn't end the core.
  - Closing a session clears its pending timers, e.g. the account switch's reload.
- P5: the picture rewrite touches only the fields the core fills (`thumbs[].src`), not "every string" as Task 8's text said, because users' text must never change.
- Carried into Task 11:
  - after a close for an oversized message (`<method> not sent: …`), the window stays in-process for good, since reconnecting would hit the same limit;
  - `servePorts` takes the window's host, and `remotePorts` takes the hello's window part.

**Release 1's LATER list:**
- Done here:
  - core standalone: its own package, the vendored `.mjs`, its typeRoots, tests that depend on cwd (Task 1);
  - settings reached two ways (Task 2);
  - the logic still in `extension.ts` (Task 4);
  - the cwd-relative esbuild path (Task 1).
- Still later:
  - `EditorPort` mixing host UI and Claude Code's panel: with the agent adapter;
  - `chatFont()`'s `var(--vscode-…)` fallback and strings naming VS Code: release 3;
  - `capabilitiesOf`: with a second agent;
  - `activate.test` skipped off Linux: stays, since the core service is Linux only.

## Global Constraints

- **Privacy** (spec, "Privacy and security rules", `docs/privacy.md`):
  - No network port, not even on localhost: no TCP anywhere. The only listener is the Unix socket `$XDG_RUNTIME_DIR/talpy-den/core.sock`. Its folder is mode 0700 and the socket 0600; both must be the user's own, with no group or other bits.
  - Nothing is sent anywhere. The core calls no Anthropic API. No telemetry.
  - `$XDG_RUNTIME_DIR` unset or not private means no socket: never a fallback path such as `/tmp`.
  - The service writes only lifecycle lines to the journal: started, a window came or left, a refusal, a worker restart, an error without chat content. A session's own log lines go to its window's output channel only.
- **VS Code keeps working on its own:**
  - With no usable core (none installed, not running, refused, unreachable), it runs the core in-process, exactly as release 1.
  - In both modes, nothing users see changes: the same views, messages, commands, settings, notifications and terminals.
  - Nothing the user must install. VS Code users never need the service.
- **Python:**
  - The backend (`package/contents/code`) changes only where the worker needs it: a new `worker.py`, and `talpy_den.py` only if a module-level cache must be reset between requests.
  - The SSH-host scripts still run on Python 3.7, and so do `worker.py` and `tests/test_worker.py` (`tests.yml`'s `old-python` job runs the whole suite on 3.7 and 3.9).
- **Node and TypeScript** as in release 1:
  - core runs on Node 18 or newer (esbuild `target: "node18"`), TypeScript strict, ES2022, CommonJS output;
  - CI on Node 22;
  - no runtime `dependencies` in core or the extension; dev dependencies at the versions `vscode/package.json` has.
- **The core's boundary:** nothing under `core/src` imports `vscode` or `electron`. `tsc -p core` and `core/test/noVscode.test.ts` guard it, as in release 1.
- **Checks** (each task ends green on all three):
  - `cd core && npm ci --ignore-scripts && npm run check && npm test` (from Task 1);
  - `cd vscode && npm ci --ignore-scripts && npm run check && npm test`;
  - `python3 -m unittest discover -s tests` from the repository root.
  - `node --test` prints `ℹ tests N / ℹ pass N / ℹ fail N`.
- **Tests never touch the owner's session:**
  - no `systemctl --user` against the real manager;
  - no real `$XDG_RUNTIME_DIR/talpy-den`, `~/.claude*` or `~/.cache/talpy-den`;
  - use a temp `HOME`, a temp `XDG_RUNTIME_DIR` (mode 0700) and stubs on `PATH`.
  - **Environment of any test that runs the real backend, a worker, a service or `activate`:** a temp `HOME`, `XDG_CACHE_HOME` and `XDG_DATA_HOME`, `CLAUDE_CONFIG_DIR` unset, set in both `process.env` and the host's `environment.variables`; and a `PATH` that starts with a stub folder holding a `claude` that fails (as `tests/claude_guard.py` does for Python). `talpy_den.main()` writes hooks into `~/.claude*/settings.json` and `poll.py` writes `~/.local/share/talpy-den/pycache`, so a real HOME is never safe. Tasks 4, 5, 9, 11 and 12 say it again where they run Python.
  - **A test that activates the extension or calls `connectCore`** first sets `TALPY_DEN_CORE=off` or a temp 0700 `XDG_RUNTIME_DIR`, so it never reaches the owner's real `core.sock` once `install.sh --core` has run. That covers `activate.test.ts`'s `activated()`, the in-process leg of the parity test and every other test that activates. A test that kills the core kills the `activate.py` child by pid, never through `systemctl` or `pkill`.
- **Test counts:** every existing test keeps passing. A test moves rather than disappears. Task 1 records each suite's count.
- **Performance budgets** (spec): the core under 1% of a core on average while chats work, near 0 when none does and while the screen is locked; memory under ~150 MB.
- **Repository rules:**
  - one shared version for every artifact (`docs/development.md`, Releases);
  - moves keep history: `git mv`, then edit;
  - commits in plain prose in the style of `git log`, with no Co-Authored-By and no line crediting Claude;
  - the pre-commit public check (`.githooks`, `tools/check_public.py`) must pass and is never bypassed (no `--no-verify`).

## Review Focus

Most likely to bite first. Each line names its pinning test and the task that owns it.

1. **Two windows, one notification.**
   - Two VS Code windows on one core, or one in-process and one connected: exactly one of them notifies, the one focused last.
   - Before this release the lead was claimed per process id, and every session in the core shares one.
   - Pinned by Task 2 `two sessions in one process: only the one focused last leads` and Task 11 `an in-process window and a connected window: one notifies`.
2. **Helpers see the window's environment, not systemd's.**
   - The Python scripts, `ssh` and terminals started by the service run with the window's `PATH` (`~/.local/bin`, nvm), `SSH_AUTH_SOCK`, `WAYLAND_DISPLAY` and `CLAUDE_CONFIG_DIR`.
   - So `claude` is found, SSH hosts connect, and chats open as in-process.
   - Pinned by Task 2 `helpers run with the host's environment` and Task 9 `a session's checks run with its window's environment`.
3. **No usable core means in-process within 3 s, never a broken view.** That covers:
   - no socket (VS Code started before the socket unit, or no service installed);
   - `$XDG_RUNTIME_DIR` unset;
   - a stale socket file (nothing listening);
   - a service that fails to start (no hello answer);
   - another build;
   - a socket folder others can use.
   - Pinned by Task 11's `connectCore` tests (one per case).
4. **The core crashes or restarts mid-session.**
   - The window reconnects once (socket activation starts a new core), else runs in-process.
   - Its pages get the whole state again.
   - A dialog left open resolves as cancelled instead of hanging.
   - Pinned by Task 7 `a dialog open when the connection drops resolves as cancelled` and Task 11 `the core killed mid-session: the window reconnects and the view gets the state again`.
5. **The worker crashes or hangs mid-check.**
   - That check fails as a failed spawn does today, with its error text.
   - The next check runs on a new worker.
   - Three crashes in a minute: checks start Python per check again.
   - Pinned by Task 5 `a worker that dies mid-check fails that check only`, `a check that hangs times out, and the next runs on a new worker` and `three crashes in a minute: checks spawn Python again`.
6. **The socket folder has the wrong permissions.** If `$XDG_RUNTIME_DIR` or `$XDG_RUNTIME_DIR/talpy-den` is not the user's own with no group or other bits, the core refuses to serve and VS Code never connects through it. Pinned by Task 9 `a socket folder others can read: the core refuses to start` and Task 11 `a socket folder others can read: never connected`.
7. **A Remote-SSH window, connected.** The window's host is the current host, its remote folders list, and the folder dialog opens on the remote, as in-process. Pinned by Task 7 contract `choose on the remote returns the remote's paths` (both modes) and Task 11 `a Remote-SSH window connected: the core names its host`.
8. **The screen locked.** The dashboard's pages hold still, while checks and notifications go on. Pinned by Task 9 `while locked, pages are told they're hidden and checks go on`.

---

## File Structure

```
core/
  package.json, package-lock.json   its own: typescript, esbuild, @types/node (dev only); check, test, build
  esbuild.mjs                       --tests → out/test; --service → dist/talpy-den-core.js
  build/buildId.mjs                 buildId(root): the version + a hash of the core's sources and Python code
  systemd/talpy-den-core.socket     ListenStream=%t/talpy-den/core.sock, 0600, folder 0700
  systemd/talpy-den-core.service    templates install.sh fills (@NODE@, @CORE@)
  src/
    settings.ts                     class Settings bound to a host; settingsOf(host)
    dashboardPages.ts               the dashboard pages' messages (from vscode/src/view.ts)
    windowView.ts                   status bar, badge, context keys, plan files, current host, empty chat view
    session.ts                      startSession: the release-1 graph for one window; SessionCall
    agents/claudeCode/worker.ts     PythonWorker, WorkerPool
    protocol/{frames,connection,hello,version}.ts
    remote/{methods,remoteHost,serveHost,remotePorts,servePorts,remoteSession,serveSession}.ts
    platform/linux/runtime.ts       privateDir, coreSocketPath, coreFolderPrivate
    platform/linux/lock.ts          LockWatch (org.freedesktop.ScreenSaver through gdbus)
    service/core.ts, service/main.ts  CoreService (sessions per connection), the process's entry
  test/support/                     repo.ts, pair.ts, fakePorts.ts, modes.ts, activate.py
package/contents/code/worker.py     the long-running Python worker
vscode/src/
  view.ts                           webviews, their HTML and the badge only (implements ViewSurfaces)
  vscodeWindow.ts                   implements WindowPort (status bar, badge, context keys, plan files, empty chat view)
  coreClient.ts                     connectCore: socket checks, hello, serve the host and ports, RemoteSession
  extension.ts                      VS Code's ports + a session (connected or in-process) + command registration
install.sh                          --core; upgrades an installed core; --uninstall removes it
```

---

### Task 1: Core stands alone

**Model:** mechanical.

**Files:**
- Create: `core/package.json`, `core/package-lock.json` (by `npm install`), `core/esbuild.mjs`, `core/test/support/repo.ts`
- Modify:
  - `core/tsconfig.json`: `files: ["node_modules/@types/node/index.d.ts"]`; the guard is otherwise unchanged.
  - `core/src/shared/pane.ts`: import `../../../package/contents/ui/{bookmarks,sides,find,quote}.mjs`, the sources, never `vscode/vendor`.
  - The core tests that read files: `oldChats`, `openRequests`, `noVscode`, `backend`, and any other using `process.cwd()`. `backend.test.ts` builds `new Backend(path.resolve("."), …)` at six places, and `Backend` appends `vendor/code` to that path; from `core/` it would need `vscode/vendor`, which is git-ignored and absent in the new CI job. They use `extensionFolder()` (below) instead.
  - `vscode/esbuild.mjs`: the tests build takes `test/` only. The script's first line is `process.chdir(fileURLToPath(new URL(".", import.meta.url)))`, so `out/test`, `vendor/`, `dev/` and the `alias: { vscode: "./test/vscode-stub.ts" }` hold from any cwd without per-path edits; `core/esbuild.mjs` starts the same way.
  - `vscode/package.json`: `check` without `tsc -p ../core`, which core's own check now does.
  - `.github/workflows/tests.yml`: a `core` job on Node 22: `npm ci --ignore-scripts`, `npm run check`, `npm test`.
  - `.github/workflows/release.yml`: the checks before the vsix gain a `core` step (`cd core && npm ci --ignore-scripts && npm run check && npm test`) ahead of the existing `cd vscode` one, since `vscode`'s `check` and `test` no longer cover core (`tsc -p core`, the no-vscode guard, core's tests).
  - `.gitignore`: `core/node_modules`, `core/out`, `core/dist`.
  - `docs/development.md`: core's commands.

**Interfaces:**
- Produces:
  - `core/package.json`, private, with scripts `"check": "tsc -p ."`, `"test": "node esbuild.mjs --tests && node --test \"out/test/**/*.test.js\""` and `"build": "node esbuild.mjs --service"` (the service build arrives in Task 9).
  - `core/test/support/repo.ts`: `export function repoPath(...parts: string[]): string`, the repository root from the test bundle's own location (`path.resolve(__dirname, "../../..")`, bundles at `core/out/test/*.test.js`), joined with `parts`.
  - `core/test/support/repo.ts`: `export function extensionFolder(): string`, a temp folder (removed at process exit) whose `vendor/code` is a copy of `repoPath("package", "contents", "code")`, the shape `Backend(extensionPath, …)` expects until Task 4 gives it `codeDir`. `backend.test.ts` uses it; Task 4 switches those calls to `codeDir: repoPath("package", "contents", "code")` and drops the helper.
  - From here on, core tests run with `cd core && npm test`; VS Code's `npm test` runs the extension's tests only.

- [ ] **Step 1: Record the baselines.** Run `cd vscode && npm test 2>&1 | grep -E "^ℹ (tests|pass|fail)"` and `python3 -m unittest discover -s tests 2>&1 | tail -3`. Note N (VS Code's total, core's included) and the Python count. Get core's share K from `node --test "out/test/core/**/*.test.js" 2>&1 | grep "^ℹ tests"` in `vscode/`.
- [ ] **Step 2: Make the package.** Write `core/package.json` (dev dependencies: `typescript`, `esbuild` and `@types/node` at `vscode/package.json`'s ranges), run `npm install` in `core/`, and write `core/esbuild.mjs` with `--tests`. The `--tests` build clears `out/test` first, bundles `test/*.test.ts` to `out/test/<name>.test.js` (platform node, cjs, target node18), and resolves paths from its own folder.
- [ ] **Step 3: Cut the ties.** In `pane.ts`, the `vendor` imports become the `package/contents/ui` sources (their `.d.mts` sit beside them). Tests that read repository files use `repoPath(...)`, e.g. `repoPath("vscode", "package.json")` in `oldChats.test.ts`. `noVscode.test.ts` walks `repoPath("core", "src")` and still asserts it found at least one file.
- [ ] **Step 4: Run everything.**
  - `cd core && npm run check && npm test 2>&1 | grep -E "^ℹ (tests|pass|fail)"`. Expected: no type errors, `ℹ tests K`, `ℹ fail 0`, with no `vscode/vendor` present (`rm -rf vscode/vendor` first, to prove it).
  - `cd vscode && npm run check && npm test 2>&1 | grep -E "^ℹ (tests|pass|fail)"`. Expected: `ℹ tests N−K`, `ℹ fail 0`.
  - `npm run build && node esbuild.mjs --harness` (the webview and the demo pages still build).
  - Python `OK`.
  - Then from the repository root, `node vscode/esbuild.mjs --tests` and `node core/esbuild.mjs --tests` (paths no longer depend on the cwd).
- [ ] **Step 5: Prove the guard still bites.** Add a temporary `core/src/probe.ts` with `import "vscode";`. `cd core && npm run check` must fail with "Cannot find module 'vscode'". Delete the probe.
- [ ] **Step 6: CI job and docs**, as listed.
- [ ] **Step 7: Commit:** "Core: a package of its own, its tests run from core/" (baselines N, K and the Python count in the body).

### Task 2: Per window, not per process

**Model:** mechanical for Steps 1–5, judgment for Step 6 (the leader).

**Files:**
- Modify:
  - `core/src/settings.ts`;
  - every importer of it in `core/src` and `vscode/src`;
  - `core/src/host.ts` (`environment.variables`);
  - `vscode/src/vscodeHost.ts`, `core/test/fakeHost.ts`;
  - `core/src/agents/claudeCode/backend.ts`;
  - every `process.env` default in core: `openRequests.ts openDir`, `accountSwitch.ts` (CLAUDE_CONFIG_DIR), `sshControl.ts controlDir`, `claudePanel.ts panelConfigDir`, `platform/linux/desktop.ts`, `settings.ts extraConfigDirs`/`cacheDir`, and `agents/claudeCode/remoteHost.ts sshPort`, whose `spawnSync("ssh", ["-G", host])` gets the host's `variables` as `env` (under systemd `SSH_AUTH_SOCK` and `PATH` differ);
  - `core/src/notify.ts` (the lead);
  - `vscode/test/useHost.ts` and the tests that set a settings host.
- Test: `core/test/settings.test.ts`, `core/test/backend.test.ts`, `core/test/notify.core.test.ts`

**Interfaces:**
- Consumes: `HostServices` (release 1).
- Produces:
  ```ts
  // core/src/settings.ts: today's members, same names and return types, read from one host
  export class Settings {
    constructor(host: HostServices);
    // pollInterval() … newChatMode(): the members of today's `settings` object
    chatFont(): string; chatOptionArgs(): string[]; setChatOptions(model: string, effort: string, mode: string): Promise<void>;
    viewSettings(): ViewSettings; extraConfigDirs(): string[]; configDirArgs(): string[]; statusArgs(): string[];
    setSshHosts(hosts: string[]): Promise<void>; setReopenIn(where: ReopenIn): Promise<void>;
  }
  export function settingsOf(host: HostServices): Settings;   // one per host (a WeakMap)
  export function expandHome(p: string): string;              // unchanged
  export function cacheDir(env: NodeJS.ProcessEnv): string;   // the host's variables
  export const CHAT_FONT_KEYS;                                // unchanged
  // removed: useSettingsHost, the module-level `settings` object, the free functions that read settings
  // core/src/host.ts, in environment:
  readonly variables: Readonly<NodeJS.ProcessEnv>; // the environment helpers run with (VS Code: process.env)
  // backend.ts
  new Backend(extensionPath: string, python: () => string, env?: NodeJS.ProcessEnv) // env: default process.env
  runProcess(command, args, opts: { input?; timeoutMs?; cwd?; env?: NodeJS.ProcessEnv }) // spawns with helperEnv(opts.env ?? process.env)
  ```
  - Rule for every call site: a class keeps `private readonly settings = settingsOf(host)` and calls `this.settings.x()`.
  - A module function that reads settings takes a `Settings` parameter.
  - `process.env` reads become `host.environment.variables`.
  - VS Code-side code reads its own window through `settingsOf(vscodeHost)`.

- [ ] **Step 1: Write the failing tests.**
  - `settings.test.ts`: `two hosts in one process read their own settings`. Two `FakeHost`s with `notifyWaiting` false and true; `settingsOf(a).notifyWaiting() === false` and `settingsOf(b).notifyWaiting() === true`.
  - `settings.test.ts`: `extraConfigDirs reads CLAUDE_CONFIG_DIR from the host's environment`. The host's `variables.CLAUDE_CONFIG_DIR` is listed; the process's own is not.
  - `backend.test.ts`: `helpers run with the host's environment`.
    - Backend's `python` is a temp script that prints `{"ok": true, "message": "<$TALPY_PROBE>"}`.
    - With `env = { …, TALPY_PROBE: "window" }` and `process.env.TALPY_PROBE = "process"`, `backend.action("jump.py", [])` answers with message `window`.
    - The probe prints `{"ok": true, "message": "$TALPY_PROBE|$VSCODE_X"}`, and with `VSCODE_X=leak` in `env` the answer is `window|` (a leak of `VSCODE_X` would show).
- [ ] **Step 2: Run** `cd core && npm test`. Expected: failures (`settingsOf` not exported; the probe says `process`).
- [ ] **Step 3: Rewrite `settings.ts`** as above.
- [ ] **Step 4: Move every call site** by the rule: 156 reads in `core/src`, plus `vscode/src/{chatPane,doc,statusBar,statusline,view,extension}.ts`. `useHost.ts` stops setting a global host. `activate` builds `settingsOf(host)` where it read `settings`.
- [ ] **Step 5: Run** both suites and Python. Expected: `ℹ fail 0`, counts as recorded plus the new tests.
- [ ] **Step 6: The lead per session (judgment).** Today `notify.ts` claims the lead with `{pid}` and `isLeader` compares it with `process.pid`. In a core process every session has the same pid, so all of them would notify.
  - Write the failing tests in `notify.core.test.ts`:
    - `two sessions in one process: only the one focused last leads`. Two `FakeHost`s with sessionIds `s1` and `s2` share one cache dir. `s1` focused → `n1.isLeader()` and not `n2.isLeader()`. Then `s2` focused → the reverse.
    - `a leader that closed hands over`: `n2.dispose()` → `n1.isLeader()`.
    - `a lead file of release 1 ({pid} only) of another live process keeps its lead`: write `{pid: process.ppid}` → `isLeader()` is false.
  - Implement in `notify.ts`:
    - `claim()` writes `{pid, session: host.environment.sessionId, at}`.
    - A module-level set of the sessions alive in this process: each `Notifier` adds its own and removes it on `dispose`.
    - `isLeader()` reads the file:
      - this pid and this session (or no session named) → true;
      - this pid and another session alive here → false;
      - another pid that is alive → false;
      - otherwise claim and return true.
  - Run and expect pass.
- [ ] **Step 7: Commit:** "Core: settings, environment and the notifier's lead are per window, not per process".

### Task 3: The dashboard's pages and the window's chrome through ports

**Model:** judgment.

**Files:**
- Create:
  - `core/src/dashboardPages.ts`: the logic of `vscode/src/view.ts`, namely `receive` and every case, `broadcast`, `sendProjects`, `projectsShown`, `shownTab`/`ready`, game bests through `host.state` with the same keys `talpyDen.runBest`/`talpyDen.digBest`, `refresh`, `playWithTalpy`, and the visible count → `dash.setVisible`.
  - `core/src/windowView.ts`: the computations of `vscode/src/statusBar.ts`, `extension.ts`'s `onState`/`onUnseen` and `planFolders`, and `chatPane.ts`'s `showEmpty`.
  - `vscode/src/vscodeWindow.ts`.
  - Tests: `core/test/dashboardPages.core.test.ts`, `core/test/windowView.core.test.ts`, and `core/test/support/fakePorts.ts`, which gathers the fakes duplicated in core tests (`FakeTerminals` and others).
- Modify:
  - `core/src/ports.ts`;
  - `vscode/src/view.ts`: `ViewHost implements ViewSurfaces`; it keeps the webviews, their HTML, the badge and `openInEditor`;
  - `vscode/src/statusBar.ts`: renders a `StatusBarView`;
  - `vscode/src/chatPane.ts`: the empty view from `VsCodeWindow`, no `Dashboard` import;
  - `vscode/src/planReview.ts`: project plans from `VsCodeWindow`;
  - `vscode/src/extension.ts`: builds `DashboardPages` and `VsCodeWindow`, and calls `window.show(windowView(…))` on `dash.onState`, `dash.onUnseen`, setting changes and folder changes;
  - `vscode/test/view.test.ts`: the behaviour tests move to `dashboardPages.core.test.ts`; the badge and HTML tests stay;
  - `vscode/test/statusBar.test.ts`: the text tests move to `windowView.core.test.ts`; the rendering stays.
  - The tests that read `view.ts` as text, repointed with the same strings (moved, not deleted, so the counts hold; Step 3b): `tests/test_games.py` (`RUN_BEST_KEY`, `DIG_BEST_KEY`, `nextBest(this.memento?.get(...))`, `{ type: "gameBest", ... this.gameBest("run") }` → `core/src/dashboardPages.ts`; the `playWithTalpy`/`digWithTalpy` tuples in `extension.ts` wait for Task 4), `tests/test_week.py` (`refresh()`'s `this.broadcast({ type: "readAgain" });` body and `dash.onUsageCameIn(() => this.broadcast({ type: "readAgain", recap: true }))` → `dashboardPages.ts`), `tests/test_rows.py` (`this.dash.answeringHosts().map((h) => this.dash.readHostProjects(h))` and `m.host ? null : findProject` → `dashboardPages.ts`), `vscode/test/keepGoing.test.ts` (`if (chat) void this.actions.keepGoing(chat, m.on === true);`, read from `view.ts` at its lines 77 and 106 → the repository's `core/src/dashboardPages.ts`).

**Interfaces:**
- Consumes: `Settings`/`settingsOf` (Task 2), `Dashboard`, `Actions`, `ChatPanes`, `AccountShown`, `model.ts` helpers (`allGroups`, `countStates`, `overallState` → `Overall`, `hiddenCount`, `badgeOf`, `panelWindow`, `claudeCodeGroup`, `tooltipLines`, `machineStatus`, `defaultGroup`), `windowFolders` (actions.ts).
- Produces:
  ```ts
  // core/src/ports.ts
  export interface ViewPage {            // one dashboard page (VS Code: the side bar's view, or an editor tab)
    readonly id: string; readonly editorTab: boolean; readonly visible: boolean;
    readonly ready: boolean;             // its script said "ready" (a page shown before this core began)
    post(message: HostMessage): void;
    readonly onDidReceive: Event<unknown>;      // what it says, unchecked (DashboardPages checks)
    readonly onDidChangeVisible: Event<boolean>;
    readonly onDidClose: Event<void>;
  }
  export interface ViewSurfaces { readonly pages: readonly ViewPage[]; readonly onDidOpen: Event<ViewPage> } // pages: open now (a core that starts later adopts them)
  export interface StatusBarView { overall: Overall; count: number; tail: string; warning: boolean; usageHigh: boolean;
    demo: boolean; lines: string[]; account?: { tip: string; link: string }; label: string }
  export interface EmptyChatView { folders: { uri: string; name: string; path: string }[]; account?: string } // (chatSurface.ts EmptyStarts)
  export interface WindowView {
    status: StatusBarView;
    badge: { waiting: number; finished: number };
    context: Record<string, unknown>;    // talpyDen.needsYou, talpyDen.hidden.<kind>, talpyDen.planFolders: today's keys and values
    planFiles: string[];                 // the projects' plans listed (plan comments and Send Feedback take them)
    currentHost?: string;                // the SSH host or container the window is on (its terminal links)
    emptyChat: EmptyChatView;
  }
  export interface WindowPort {
    show(view: WindowView): void;        // the whole view whenever a part changed; the host applies the difference
    setUpUsageBars(): void;              // VS Code: talpyDen.setupUsageBars
  }
  // core/src/dashboardPages.ts
  export class DashboardPages implements Disposable {
    constructor(host: HostServices, surfaces: ViewSurfaces, dash: Dashboard, actions: Actions, window: WindowPort, settingsQuery: string);
    panes?: ChatPanes;
    showTab(tab: "chats" | "week" | "perms"): void; refresh(): void; playWithTalpy(game?: GameName): void;
  }
  // core/src/windowView.ts
  export function statusBarView(state: ViewState, account: AccountShown | null, showUsage: boolean): StatusBarView;
  export function windowView(state: ViewState, unseen: number, account: AccountShown | null, settings: Settings,
                             projectPlans: ReadonlySet<string>, folders: readonly WindowFolder[], currentHost?: string): WindowView;
  ```
  ```ts
  // core/test/support/fakePorts.ts: each fake records what it was asked and lets a test drive its events
  export class FakeTerminals implements TerminalPort { runs: …; finds: …; handles: … }
  export class FakeEditor implements EditorPort { calls: …; answers: …; panelChanged(): void }
  export class FakeSurfaces implements PaneSurfaces { opened: FakeSurface[]; openLaterNeeded: boolean; ready(): void }
  export class FakePages implements ViewSurfaces { open(opts?: { editorTab?: boolean; ready?: boolean; visible?: boolean }): FakePage }
  export class FakeWindow implements WindowPort { shown: WindowView[]; usageBars: number }
  export interface FakePorts extends SessionPorts { terminals: FakeTerminals; editor: FakeEditor; chats: FakeSurfaces; pages: FakePages; window: FakeWindow }
  export function fakePorts(): FakePorts;   // (SessionPorts is Task 4's; until then the five fields stand alone)
  ```
  - The page messages `setupUsageBars`, `openSettings` and `openUsagePage` become `window.setUpUsageBars()`, `host.openSettings(settingsQuery)` and `host.openExternal("https://claude.ai/settings/usage")`. VS Code's `settingsQuery` is `@ext:<context.extension.id>`.
  - `copy` becomes `host.clipboard.write`.
  - `VsCodeWindow` renders the view exactly as today: icon `$(talpy-den-<overall>)`, `statusBarItem.warningBackground` when `warning`, `errorForeground` when `usageHigh`, the Markdown tooltip with the trusted `talpyDen.switchAccount` link, `ViewHost.setBadge`, and `setContext` for each changed key (the first `show` sets every key).

- [ ] **Step 1: Write the failing tests.** Move the behaviour tests of `vscode/test/view.test.ts` to `dashboardPages.core.test.ts` on `FakeHost` and `FakePages`, with the same names and assertions. Add:
  - `a page open before the pages began gets the whole state when adopted` (a `FakePage` with `ready: true` in `pages` receives `state`, `visible`, both `gameBest`s);
  - `a game's best is kept in the host's state under talpyDen.runBest`;
  - in `windowView.core.test.ts`, the text cases of `statusBar.test.ts` on `statusBarView`, plus:
    - `needsYou and hidden.<kind> follow the state`;
    - `planFolders lists the plans folders of the extra config dirs and the projects`;
    - `the empty chat view offers the window's folders on its machine's default account`.
- [ ] **Step 2: Run** `cd core && npm test`. Expected: fail (no `dashboardPages`).
- [ ] **Step 3: Implement** `ports.ts`, `dashboardPages.ts` and `windowView.ts`. Then thin `view.ts`, `statusBar.ts` and `chatPane.ts` down to VS Code's parts and write `VsCodeWindow`. In `extension.ts`, wire it so that a window view equal to the last one shown (by `JSON.stringify`) isn't shown again.
- [ ] **Step 3b: Repoint the text-reading tests** listed under Modify (`grep -n 'view.ts' tests/test_games.py tests/test_week.py tests/test_rows.py vscode/test/keepGoing.test.ts` finds them): same strings, read from `core/src/dashboardPages.ts` (repository-relative in Python, `path.resolve(__dirname, "..", "..", "core", "src", …)` in VS Code's tests). The `extension.ts` assertions (`talpyDen.refresh`, the game tuples) stay until Task 4.
- [ ] **Step 4: Run** both suites, Python, and `npm run package` in `vscode/`. Expected: `ℹ fail 0` in both and `OK` for Python; the totals across core and VS Code are at least the Task 1 counts; the vsix builds.
- [ ] **Step 5: Commit:** "Core: the dashboard's pages and the window's status bar, badge and keys go through ports".

### Task 4: The session

**Model:** judgment.

**Files:**
- Create: `core/src/session.ts`, `core/test/session.core.test.ts`, `core/test/support/modes.ts` (in-process only until Task 8), `vscode/test/seam.test.ts`
- Modify:
  - `vscode/src/extension.ts`: VS Code's ports, `startSession`, and each command → `session.run`;
  - `vscode/src/terminals.ts`: the constructor takes no core callbacks;
  - `core/src/ports.ts`: `TerminalPort.run` opts gain `chatOnCheckedAt`;
  - `core/src/actions.ts`: pass it where it passes `chatOn` (four sites, around lines 225, 268, 623, 645; `accounts.ts` passes no `chatOn`, so it is untouched);
  - `core/src/dashboard.ts`: `hostCheckedAt(host: string): number | undefined`, the data `hostCheckedSince` compares (`hostAnswered`);
  - `core/src/agents/claudeCode/backend.ts`: `codeDir`, `attachCommandLine`;
  - `vscode/test/activate.test.ts` (its `activated()` sets `TALPY_DEN_CORE=off`), and the tests that build the graph by hand.
  - `tests/test_week.py:1137` (`registerCommand("talpyDen.refresh", () => view.refresh())`) and `tests/test_games.py:1453, 1479` (the game command tuples) read `extension.ts`: repoint them at the new text, `talpyDen.refresh` → `session.run({ call: "refresh" })` and the four game commands → `{ call: "play", game }`, with the same intent (the command is registered and reaches the right call).

**Interfaces:**
- Consumes: Tasks 2–3; `Dashboard`, `Notifier`, `Actions`, `Accounts`, `AccountSwitch`, `ChatPanes`, `OpenWatch`, `relay`, `dictation`.
- Produces:
  ```ts
  // core/src/session.ts
  export interface SessionPorts { terminals: TerminalPort; editor: EditorPort; chats: PaneSurfaces; pages: ViewSurfaces; window: WindowPort }
  export interface SessionOptions {
    codeDir: string;          // the Python backend's folder (VS Code: <extension>/vendor/code)
    settingsQuery: string;    // what Open Settings shows (VS Code: "@ext:<extension id>")
    // workers?: WorkerPool (Task 5); lock?: LockState (Task 9)
  }
  export type SessionCall =
    | { call: "nextChat"; needsYou?: boolean } | { call: "switchAccount" } | { call: "accounts" } | { call: "addAccount" }
    | { call: "chatKey"; key: string } | { call: "answerOldest"; decision: "allow" | "deny" }
    | { call: "refresh" } | { call: "forgetRecapHistory" } | { call: "oldChats" } | { call: "pickHosts" }
    | { call: "newChat" } | { call: "newChatHere"; uri?: string } | { call: "findChat" }
    | { call: "showHidden"; kind: HiddenKind } | { call: "play"; game?: GameName } | { call: "toggleDemo" }
    | { call: "answerPermissions" } | { call: "liveMode" } | { call: "dictationModels" } | { call: "suggestHiddenReplies" }
    | { call: "sendPlanFeedback"; file: string; slug: string };
  export interface Session extends Disposable { run(call: SessionCall): Promise<void> }
  export function startSession(host: HostServices, ports: SessionPorts, options: SessionOptions): Session;
  // backend.ts
  new Backend(codeDir: string, python: () => string, env?: NodeJS.ProcessEnv)   // (was extensionPath; codeDir is <it>/vendor/code)
  export function attachCommandLine(python: string, codeDir: string, host: string, command: string): string // Backend.attachLine's line
  // ports.ts, in TerminalPort.run's opts:
  chatOnCheckedAt?: number;  // with chatOn: when that host's last check that answered started (Dashboard.hostCheckedSince's data)
  // core/test/support/modes.ts ("connected" arrives in Task 8)
  export type Mode = "in-process" | "connected";
  export const MODES: readonly Mode[];
  export function sessionWorld(mode: Mode): { host: HostServices; ports: SessionPorts; fake: FakeHost; fakes: FakePorts;
                                              settle(): Promise<void>; dispose(): void };
  ```
- `startSession` builds what `activate` builds today, in today's order, plus everything core-side that still lives in `extension.ts`:
  - `projectPlans`;
  - the Monday recap: its timers, `notifier.isLeader()`, the message, then `pages.showTab("week")` and `host.showView()`;
  - `answerOldest`, now through `host.statusMessage` and `host.message`;
  - `suggestHiddenReplies`;
  - `jobChat` and `OpenWatch`;
  - `panes.openPermissions`, and the `panes` setters;
  - `toggleDemo`, whose message moves into core as `host.message("info", …)`, same text;
  - `sendPlanFeedback`: finds the listed plan or the chat's row from `file` and `slug`, as `sendFeedback` does.
- `dispose` undoes everything in reverse.
- What stays in `extension.ts`, VS Code's own:
  - commands: `planComment.add`/`.delete`, `openInEditor`, `setupUsageBars`/`removeUsageBars`, `playfulOn`/`playfulOff` (settings writes), `openUsagePage`, `openSettings`, `showLog`;
  - the URI handler: markdown → `editor.showDoc`; a terminal link → `terminals.showLinked(link, lastWindowView.currentHost)`; a changes link;
  - `carryOverOldSettings`, `registerPreview`, `initDocs`;
  - `planFileOf(uri, …)`, which computes `sendPlanFeedback`'s `file` and `slug`.
- Every other command maps to its `SessionCall`:
  - the 27 `CHAT_KEYS` → `chatKey`;
  - `talpyChatNeedsYou` → `nextChat` with `needsYou: true`;
  - `allowOldest`/`denyOldest` → `answerOldest`;
  - `showRemoved` and `showHidden{Plans,Memories,Projects}` → `showHidden`;
  - the four game commands → `play`;
  - the rest by name (`talpyDen.findChat` → `{ call: "findChat" }`, and so on).
- `Terminals` takes no callbacks: `new Terminals(host, codeDir)`, with the window host (for `settingsOf(host).python()`) and `codeDir`:
  - `unlisted` uses `opts.chatOnCheckedAt`, as `checkedSince` did: `(chatOnCheckedAt ?? -1) >= started + JUST_STARTED_MS`;
  - container lines come from `attachCommandLine(settingsOf(vscodeHost).python(), <extension>/vendor/code, …)`.

- [ ] **Step 1: Write the failing tests.**
  - `session.core.test.ts`, with `FakeHost` and `fakePorts()`. `HOME` is made by `python3 tools/bench/fake_chats.py` (made-up chats, a fixed seed) and the cache is temp; `process.env.HOME`, `XDG_*` and `PATH` follow the Global Constraints' test environment (with `FakeHost.environment.variables` carrying the same), since core code still calls `os.homedir()` in places. The backend is the repository's (`codeDir: repoPath("package", "contents", "code")`). Demo mode isn't used for actions: in it, clicks do nothing. Tests:
    - `a click on a chat the state lists opens its pane and posts its first state` (page message `open` with `clickOpensPane`);
    - `chatKey goes to the pane in front`;
    - `nextChat with nothing waiting shows the view`;
    - `toggleDemo says so in an info message, and the window view shows the demo's waiting count and badge`;
    - `answerOldest with nothing waiting says why in an info message` (no status bar message);
    - `the Monday recap is asked only by the leader`;
    - `dispose stops its timers and watchers` (compares `process.getActiveResourcesInfo()` before the session starts and after `dispose()`: no `Timeout` or `FSEvent` left over).
  - `vscode/test/seam.test.ts`: `the extension reaches the core only through the session and ports`.
    - Every import of `core/src/…` in `vscode/src/*.ts` is one of: `events`, `host`, `ports`, `session`, `settings`, `comparisons`, `terminal`, `shared/*`, `agents/claudeCode/{remoteHost,claudePanel,profiles,sshControl,backend,worker}` (`backend`: `runProcess` and `attachCommandLine` only; `worker`: `WorkerPool` only, from Task 5), `notify` (`noLinks` only), `chatPanes` (`picturesDir` only), `agentRun` (`markdownLinkFile`), `platform/linux/*`, `remote/*` (after Task 8), `protocol/*`.
    - In particular, it never imports `dashboard`, `actions`, `accounts`, `accountSwitch`, `relay` or `dictation`.
- [ ] **Step 2: Run.** Expected: fail.
- [ ] **Step 3: Implement** `session.ts`. `backend.test.ts` and the other core tests that used `extensionFolder()` (Task 1) switch to `codeDir: repoPath("package", "contents", "code")`; drop the helper. Move the logic and slim `extension.ts` to ports + `startSession(host, ports, { codeDir, settingsQuery })` + registrations. Change `Terminals` and `Backend` as above.
- [ ] **Step 4: Run** both suites, Python, and `npm run package`. Expected: `ℹ fail 0`; `activate.test.ts` passes (it activates over the stub); the repointed Python text tests pass.
- [ ] **Step 5: Commit:** "Core: a window's session starts in one call; the extension keeps VS Code's parts".

### Task 5: The Python worker

**Model:** judgment.

**Files:**
- Create: `package/contents/code/worker.py`, `tests/test_worker.py`, `core/src/agents/claudeCode/worker.ts`, `core/test/worker.test.ts`
- Modify:
  - `core/src/agents/claudeCode/backend.ts`: `status` and `find` go through the pool when one is given;
  - `core/src/session.ts`: `SessionOptions.workers?: WorkerPool`;
  - `vscode/src/extension.ts`: one `WorkerPool` per window, disposed with it;
  - `vscode/CHANGELOG.md`: "the status check keeps one Python running instead of starting one every 2 s".

**Interfaces:**
- Consumes: `RunResult`, `helperEnv`, `runProcess` (backend.ts).
- Produces:
  ```ts
  // core/src/agents/claudeCode/worker.ts
  export interface WorkerRun { argv: string[]; env: NodeJS.ProcessEnv; timeoutMs: number } // argv: talpy_den.py's options
  export class PythonWorker implements Disposable {      // one `python -I <codeDir>/worker.py`
    constructor(python: string, codeDir: string, log: (m: string) => void);
    run(r: WorkerRun): Promise<RunResult>;               // the RunResult runProcess gives: code, stdout, stderr, timedOut
    readonly alive: boolean;
  }
  export class WorkerPool implements Disposable {
    constructor(options?: { maxRequests?: number /* default 1800 */; log?: (m: string) => void });
    run(python: string, codeDir: string, r: WorkerRun): Promise<RunResult>;
  }
  // backend.ts
  new Backend(codeDir, python, env?, workers?: WorkerPool)
  ```
- **The worker's wire** is JSON lines on stdin and stdout. The first line out is `{"ready": true, "pid": N}`. A request is `{"id": n, "argv": [...], "env": {...}}`. Its answer is `{"id": n, "code": int|null, "stdout": str, "stderr": str}`.
- **worker.py:**
  - It adds its own folder to `sys.path` and `import poll`, which gives the compiled-cache setup and `poll.talpy_den`.
  - It keeps private duplicates of fds 0 and 1 for the wire, then points fds 0 and 1 at `/dev/null`, so a child process can neither read requests nor write into answers.
  - Per request:
    - `os.environ.clear()` then `update(env)` (the same mapping object, so children such as `start_cleanup`'s `Popen` see it), and restored the same way after;
    - `stdout` and `stderr` are captured with `contextlib.redirect_stdout`/`redirect_stderr` into `StringIO`;
    - it runs `talpy_den.main(argv)`;
    - `SystemExit`: an int `code` is the code; `None` gives 0; anything else (talpy_den.py calls `sys.exit(USAGE)` with `USAGE` a string) is written to `stderr` and gives 1, as Python's own exit does. Any other exception gives code 1, with the traceback's last line in `stderr`.
  - One request at a time. It exits 0 at end of input.
  - It stays Python 3.7 compatible (no walrus, no `list[str]` hints), like its test.
  - Its docstring lists talpy_den's module-level caches and why each is safe across requests: `_COMPACT_SETTINGS` is keyed by file stat, `_WAKES` balanced, `_STATE` keyed by env.
- **The pool:**
  - One worker per `(python, codeDir)`, started at its first run. Runs queue FIFO, one in flight per worker.
  - Identical runs in flight share one answer, keyed by `JSON.stringify([python, codeDir, argv, env])`.
  - A timeout sends SIGTERM to the worker, then SIGKILL after 3 s (`KILL_GRACE_MS`). That run gets `timedOut: true`, and queued runs go to a new worker.
  - The worker is spawned with stderr piped and drained (never left unread, never inherited into the journal); `log` gets only "started", "restarted" and "fell back", never Python's text, since a traceback line could carry chat content.
  - A worker that exits mid-run gives that run `{code: null, stderr: "the Python worker stopped"}`.
  - Three exits within 60 s: that pair falls back to `runProcess(python, ["-I", poll.py, …argv])` for 10 minutes, said once in the log.
  - After `maxRequests` runs, a worker is replaced.
  - `Backend.status`/`find` parse the result exactly as today.

- [ ] **Step 1: Write the failing Python tests** (`tests/test_worker.py`, temp HOME and XDG folders, `python3 -I worker.py`):
  - `test_a_check_answers_as_talpy_den_does` (the `--remote --local --done-hours 24` JSON after the marker has `ok` true and the same groups as `talpy_den.py` run directly);
  - `test_two_checks_one_process` (the same pid answers both; the second sees a profile folder made between them);
  - `test_env_applies_per_request` (two requests with different `HOME` see their own);
  - `test_bad_options_exit_code` (`["--nope"]` gives code 1, `stderr` is the `USAGE` text, and no answer is lost);
  - `test_a_child_cannot_write_into_answers` (in a subprocess: import worker, isolate stdio, run `sh -c 'echo junk'`, write an answer: the reader gets only the answer);
  - `test_end_of_input_ends_it` (exit 0 within 1 s).
- [ ] **Step 2: Write the failing core tests** (`core/test/worker.test.ts`, real `python3`, skip when missing; the Global Constraints' test environment: temp `HOME` and `XDG_*`, a failing `claude` first on `PATH`, in both `process.env` and the run's `env`). The code dir is a temp copy of `worker.py` and `poll.py` with a stub `talpy_den.py` whose `main` sleeps, exits, crashes (`os._exit(3)`) or prints by argv. Tests:
  - `a check through the worker answers as a spawned one does` (real code dir, `Backend.status`);
  - `the worker starts once for many checks`;
  - `identical checks in flight share one answer`;
  - `a check that hangs times out, and the next runs on a new worker`;
  - `a worker that dies mid-check fails that check only`;
  - `three crashes in a minute: checks spawn Python again`;
  - `after maxRequests the worker is replaced`;
  - `dispose leaves no Python behind`.
- [ ] **Step 3: Run** `python3 -m unittest tests.test_worker -v` and `cd core && npm test`. Expected: fail.
- [ ] **Step 4: Implement** `worker.py`, `worker.ts`, and the Backend and session changes.
- [ ] **Step 5: Run** all three suites. Expected: `OK`, `ℹ fail 0`.
- [ ] **Step 6: Measure once:** the CPU of a window's checks before and after, the way the spec measured it (per-thread CPU from `/proc`, 2 s checks, 60 s). Write the two numbers in the commit body.
- [ ] **Step 7: Commit:** "Backend: the status check runs in one long-running Python worker".

### Task 6: The protocol

**Model:** judgment.

**Files:**
- Create: `core/src/protocol/frames.ts`, `core/src/protocol/connection.ts`, `core/src/protocol/hello.ts`, `core/src/protocol/version.ts`, `core/build/buildId.mjs`, `core/build/buildId.d.mts` (`export function buildId(root: string): string;`, as the repo does beside each `.mjs`, so strict `tsc` accepts the test's import), `core/test/support/pair.ts`, `core/test/connection.test.ts`, `core/test/buildId.test.ts`

**Interfaces:**
- Consumes: `Emitter`, `Event`, `Disposable`; `WindowFolder` (host.ts).
- Produces:
  ```ts
  // version.ts
  export const PROTOCOL = 1;        // bumped on any change of frames or methods a peer of another build couldn't read
  export const BUILD: string;       // esbuild's TALPY_DEN_BUILD, else "dev"
  // frames.ts: one JSON object per line, UTF-8, "\n" after it
  export const MAX_FRAME = 40 * 1024 * 1024;  // (pictures up to jump.py's IMAGE_MAX of 20 MiB are legal, about 27 MB as base64 or a data: URL)
  export type Frame = Hello | Welcome | Refused
    | { t: "req"; id: number; m: string; p?: unknown }
    | { t: "res"; id: number; ok: true; v?: unknown } | { t: "res"; id: number; ok: false; e: string }
    | { t: "ev"; m: string; p?: unknown };
  export class FrameReader { constructor(onFrame: (f: Frame) => void, onError: (why: string) => void, max?: number); push(chunk: Buffer): void }
  export function frame(f: Frame): string;
  // connection.ts
  export class Connection implements Disposable {
    constructor(input: NodeJS.ReadableStream, output: NodeJS.WritableStream, log?: (m: string) => void);
    request<R = unknown>(method: string, params?: unknown, timeoutMs?: number): Promise<R>; // no timeout unless given
    notify(method: string, params?: unknown): void;
    handle(method: string, handler: (params: unknown) => unknown | Promise<unknown>): Disposable;
    on(method: string, listener: (params: unknown) => void): Disposable;
    send(f: Hello | Welcome | Refused): void;
    readonly onHandshake: Event<Hello | Welcome | Refused>;
    readonly onClose: Event<string>;    // the reason
    readonly closed: boolean;
    close(reason: string): void;
  }
  // hello.ts
  export interface WindowHello {
    sessionId: string; remoteName?: string; remoteAuthority?: string; web: boolean; focused: boolean; inUse: boolean;
    folders: WindowFolder[];
    settings: Record<string, unknown>;   // every talpyDen key the window declares: its value
    inspect: Record<string, { global?: unknown; workspace?: unknown; workspaceFolder?: unknown }>;
    other: Record<string, unknown>;      // OTHER_SETTINGS' values (Task 7)
    state: Record<string, unknown>;      // what the window keeps (VS Code: globalState)
    variables: Record<string, string>;   // helperEnv of its environment
    editor: { claudeCodeInstalled: boolean; localPanelConfigDir: string; localPanelProfileKey: string };
    chats: { openLater: boolean };
    pages: { id: string; editorTab: boolean; visible: boolean; ready: boolean }[];
  }
  export interface Hello { t: "hello"; protocol: number; build: string; client: "vscode"; subscribe: ["session"]; settingsQuery: string; window: WindowHello }
  export interface Welcome { t: "welcome"; protocol: number; build: string; session: string }
  export interface Refused { t: "refused"; reason: string }
  export function clientHello(conn: Connection, hello: Omit<Hello, "t" | "protocol" | "build" | "subscribe">, build: string, timeoutMs: number): Promise<Welcome>;
    // rejects Error("refused: <reason>"), Error("no answer in <n> ms") or Error("closed: <reason>")
  export function coreHello(conn: Connection, build: string, timeoutMs: number): Promise<Hello>;
    // protocol ≠ PROTOCOL or build ≠ this core's (release 2: equal builds only): answers refused, closes, rejects.
    // an unknown `client` or `subscribe` value is refused too (the spec's hello names what it subscribes to).
    // A match resolves without answering: the caller puts its handlers in place, then sends the welcome
  export function welcome(conn: Connection, build: string, session: string): void;
  // core/build/buildId.mjs
  export function buildId(root: string): string;
    // "<vscode/package.json version>+<first 12 hex of sha256 over the sorted relative paths and contents of
    // core/src/**/*.ts, package/contents/code/*.py and package/contents/ui/*.mjs>"
  // core/test/support/pair.ts
  export function connectionPair(): [Connection, Connection];  // two ends over PassThrough streams
  ```
- **Rules:**
  - A frame over `MAX_FRAME`, a line that isn't a JSON object, or an unknown `t` closes the connection with the reason.
  - Request ids count up per side.
  - An unknown method gets the error reply `unknown method <m>`.
  - A handler that throws or rejects sends `{ok: false, e: message}`; the caller's promise rejects with `Error(e)`.
  - On close, every pending request rejects with `Error("closed: <reason>")`.
  - Events keep their order. An event nobody listens to is dropped.
  - `coreHello` closes a connection whose first frame isn't a hello within `timeoutMs`.
  - **What a client subscribes to.** Release 2 has one client kind, `vscode`, and it gets a session: the whole state through its pages, then the changes. The hello says so with `subscribe: ["session"]` now, so release 3's other subscriptions are not a `PROTOCOL` bump. The hello's `client` field is where the app (release 3) and the summary-only desktop parts (release 4) come in.

- [ ] **Step 1: Write the failing tests** (`connection.test.ts` over `connectionPair`, plus one real Unix socket in a temp folder):
  - `frames split at any byte arrive whole`;
  - `a frame over the limit closes the connection`;
  - `a line that isn't JSON closes the connection`;
  - `requests both ways get their own replies, out of order`;
  - `a handler's error rejects the request with its message`;
  - `an unknown method is an error reply, not a crash`;
  - `events arrive in the order sent`;
  - `closing rejects every pending request with the reason`;
  - `a request with a timeout rejects after it, and its late reply is dropped`;
  - `hello: same protocol and build → resolved, and the window hears welcome only once welcome() is sent`;
  - `hello: another build → refused, naming both builds`;
  - `no hello in time: the core closes`;
  - `a 27 MB frame crosses a real Unix socket`;
  - `a frame of 41 MB closes the connection` (also over the real socket).
  - `buildId.test.ts`: `the build id changes when a core source or a Python file changes, and not otherwise` (temp tree).
- [ ] **Step 2: Run** `cd core && npm test`. Expected: fail.
- [ ] **Step 3: Implement** the four modules, `buildId.mjs` and `pair.ts`. `core/esbuild.mjs` defines `TALPY_DEN_BUILD` from `buildId(repo)` for `--service` (Task 9) and `"test"` for `--tests`.
- [ ] **Step 4: Run.** Expected: `ℹ fail 0`.
- [ ] **Step 5: Commit:** "Core: the connection's frames, requests, events and hello".

### Task 7: The host across the connection

**Model:** judgment (strongest).

**Files:**
- Create: `core/src/remote/methods.ts`, `core/src/remote/remoteHost.ts`, `core/src/remote/serveHost.ts`, `core/test/hostContract.ts`, `core/test/hostConnection.test.ts`
- Modify:
  - `core/src/host.ts`: `export const OTHER_SETTINGS = ["editor.fontFamily", "terminal.integrated.fontFamily", "dev.containers.dockerPath", "claudeCode.environmentVariables"] as const`, and `state.keys(): readonly string[]`;
  - `vscode/src/vscodeHost.ts`: `state.keys()` from `Memento.keys()`;
  - `core/test/fakeHost.ts`: `state.keys()`; `answer.input` may call `validateInput`.

**Interfaces:**
- Consumes: `Connection`, `WindowHello` (Task 6), `HostServices` and its types, `helperEnv` (backend.ts).
- Produces:
  ```ts
  // core/src/remote/methods.ts: the catalogue both ends type their calls through. Each interface has one property
  // per method of the tables below, e.g. "host.message": { p: { level: MessageLevel; text: string; options?: MessageOptions;
  // actions: string[] }; r: number | null }, so a wrong name or shape is a type error. Task 8 adds the ports' and the session's.
  export interface ToWindow { /* requests the core makes of a window: { p; r } each */ }
  export interface WindowEvents { /* events the core sends: params each */ }
  export interface ToCore { /* requests a window makes of the core */ }
  export interface CoreEvents { /* events a window sends */ }
  export function call<M extends keyof ToWindow>(conn: Connection, m: M, p: ToWindow[M]["p"]): Promise<ToWindow[M]["r"]>; // and the three like it
  // remoteHost.ts
  export class SharedState { seed(values: Record<string, unknown>): void }  // one per core, for its VS Code sessions
  export class RemoteHost implements HostServices, Disposable { constructor(conn: Connection, hello: WindowHello, shared: SharedState) }
  // serveHost.ts (window side)
  export interface ServedHost extends Disposable {
    snapshot(): Omit<WindowHello, "editor" | "chats" | "pages">;   // the hello's part, as the host is now
    start(): void;               // send what changed since the snapshot (queued until now), then each change as it comes
    refreshEnvironment(): void;  // the window's remote authority may have changed (VS Code: its visible editors did)
  }
  export function serveHost(conn: Connection, host: HostServices, settingKeys: readonly string[]): ServedHost;
  ```
  - **Order at connect, so nothing falls between the snapshot and the events.**
    - The window builds `serveHost` (and Task 8's `servePorts`) first. They answer requests at once, but queue their events until `start()`.
    - The window sends the hello built from their snapshots, and calls `start()` on the welcome.
    - The core builds `RemoteHost` and `remotePorts` from the hello before it sends `welcome`.
- **The wire:**

  | From → to | Kind | Method | Params → result |
  |---|---|---|---|
  | core → window | request | `host.message` | `{level, text, options?, actions: string[] /* titles */}` → `number \| null` (index clicked) |
  | | | `host.pick` / `host.pickMany` | `{items: PickItem[], options?}` → `number \| null` / `number[] \| null` |
  | | | `host.input` | `{id, options /* no validateInput */, validates: boolean}` → `string \| null` |
  | | | `host.choose` | `{options: ChooseOptions}` → `string[] \| null` |
  | | | `host.clipboard.read` / `.write` | `{}` → `string` / `{text}` → `void` |
  | | | `host.openExternal` | `{url}` → `boolean` |
  | | | `host.openFile`, `host.revealFile` | `{path}` |
  | | | `host.openSettings` | `{query}` |
  | | | `host.showView`, `host.reloadWindow` | `{}` |
  | | | `host.settings.update` | `{key, value, scope?}` → `{value, inspect}` (the key after) |
  | | | `host.settings.updateOther` | `{section, key, value}` |
  | | | `host.state.update` | `{key, value}` |
  | core → window | event | `host.statusMessage` | `{text, ms}` |
  | | | `host.progress` / `host.progressEnd` | `{id, where, title}` / `{id}` |
  | | | `host.log` | `{level, text}` |
  | | | `qp.create` | `{id, options}` |
  | | | `qp.update` | `{id, version?, items?, active?, selected?, buttons?, busy?, keepScrollPosition?}` (indices into that version's items) |
  | | | `qp.show`, `qp.hide`, `qp.dispose` | `{id}` |
  | window → core | request | `input.validate` | `{id, value}` → `string \| null` |
  | window → core | event | `window.focus` | `{focused, inUse}` |
  | | | `window.settings` | `{keys, values, inspect}` (the talpyDen keys a change touched) |
  | | | `window.other` | `{keys, values}` |
  | | | `window.folders` | `{folders, remoteAuthority?}` |
  | | | `window.environment` | `{remoteAuthority?}` |
  | | | `qp.value` | `{id, value}` |
  | | | `qp.selection`, `qp.active` | `{id, version, indices}` |
  | | | `qp.button` | `{id, index}` |
  | | | `qp.accept`, `qp.hidden` | `{id}` |

- **Decisions:**
  - **Identity.** Actions, pick items and buttons cross as data with indices. `RemoteHost` returns the caller's own object at the index answered, as `VsCodeHost` does. Quick pick indices carry the `version` of the items they index, so a selection made just before new items arrived still names the item clicked; the last 2 versions are kept.
  - **Synchronous reads come from the hello's mirror,** kept current by `window.*` events:
    - `settings.get`/`inspect`/`other`, `focus.*`, `workspaceFolders()`, `environment.*`, `state.get`.
    - `settings.get(key, fallback)` gives the mirrored value when it isn't `undefined`, else `fallback`.
    - `other()` of a key outside `OTHER_SETTINGS` gives `fallback`, and logs a warning.
  - **Event order.** One `window.focus` fires `focus.onDidChange` (only when `focused` changed) and then `focus.onDidChangeUse` (always), the order `host.ts` states.
  - **Read after write.** `settings.update`'s answer updates the mirror before its promise resolves. The `window.settings` event that VS Code's own change causes then fires `onDidChange`, as in-process.
  - **State** is one `SharedState` for all VS Code sessions of a core (globalState is shared by VS Code's windows). It is seeded by each hello, later hellos winning, and written through the session that changed it.
  - **No timeouts** on host requests: a dialog may stay open for hours.
  - **When the connection closes,** pending `message`/`pick`/`pickMany`/`input`/`choose` resolve `undefined` (as Escape), `clipboard.read` resolves `""`, and other requests reject. `progress` tasks keep running core-side.
  - **serveHost** sends `window.focus` on every `onDidChange`/`onDidChangeUse` pair, coalesced into one event per window-state change. It sends `window.settings` with values and inspect for the keys `onDidChange` names, `window.other` through one `watchOther(OTHER_SETTINGS)`, and `window.folders` on folder changes. `variables` is `helperEnv` of the host's.

- [ ] **Step 1: Write the failing contract suite.** `hostContract.ts` exports `hostContract(label: string, make: () => { host: HostServices; fake: FakeHost; settle(): Promise<void> }): void`, which registers each test below under `label`. `hostConnection.test.ts` calls it twice: `"in-process"` (the `FakeHost` itself) and `"connected"` (`RemoteHost` ↔ `serveHost(FakeHost)` over `connectionPair`; `settle` is one round trip). The tests:
  - `message returns the caller's own action, undefined when dismissed`;
  - `two actions with one title stay apart`;
  - `pick returns the caller's item; separators and icons pass`;
  - `pickMany returns the caller's items`;
  - `input passes its options, and validateInput answers each value typed`;
  - `choose on the remote returns the remote's paths`;
  - `progress runs the task and returns its result`;
  - `settings get, inspect and update, read at once after update`;
  - `settings onDidChange names the talpyDen keys changed`;
  - `other, updateOther and watchOther`;
  - `focus: onDidChange before onDidChangeUse, for one change`;
  - `folders and their change event`;
  - `state get and update`;
  - `environment: remoteName, remoteAuthority, web, sessionId, variables`;
  - `clipboard read and write`;
  - `openExternal, openFile, revealFile, openSettings, showView, reloadWindow reach the host`;
  - `statusMessage and log lines reach the host`;
  - `quickPick: items, buttons, the active and selected items, accept and hide, as the caller's own`.
- [ ] **Step 2: Add the connected-only tests** in `hostConnection.test.ts`:
  - `a dialog open when the connection drops resolves as cancelled`;
  - `a selection made just before the items changed comes back as the item clicked`;
  - `a value one window keeps is read by another` (two `RemoteHost`s, one `SharedState`);
  - `every key core reads through other() is in OTHER_SETTINGS` (scans `core/src` without matching bare `.other(`, since the real calls are generic: `/\.other(?:<[^>]*>)?\(\s*"([^"]+)"\s*,\s*"([^"]+)"/` and `/updateOther\(\s*"([^"]+)"\s*,\s*"([^"]+)"/`, each pair joined as `section.key`; the `watchOther` side imports `CHAT_FONT_KEYS`, which `chatPanes.ts` passes instead of a literal. It asserts the found set is non-empty and every member is in `OTHER_SETTINGS`).
- [ ] **Step 3: Run** `cd core && npm test`. Expected: the in-process half passes; the connected half fails.
- [ ] **Step 4: Implement** `methods.ts`, `RemoteHost`, `SharedState` and `serveHost`. Add one more connected test, `a setting changed between the snapshot and the welcome still arrives`.
- [ ] **Step 5: Run** core and VS Code. Expected: `ℹ fail 0`, and the suite counted twice.
- [ ] **Step 6: Commit:** "Core: a window's host reached across the connection, tested the same both ways".

### Task 8: Ports and the session across the connection

**Model:** judgment.

**Files:**
- Create: `core/src/remote/remotePorts.ts`, `core/src/remote/servePorts.ts`, `core/src/remote/remoteSession.ts`, `core/src/remote/serveSession.ts`, `core/test/portsContract.ts`, `core/test/remotePorts.test.ts`
- Modify:
  - `core/src/remote/methods.ts`;
  - `core/test/support/modes.ts`: `"connected"` serves `FakeHost` and `fakePorts()` over `connectionPair`;
  - `core/test/session.core.test.ts`: every test runs in both modes;
  - `vscode/test/seam.test.ts`: allows `remote/*` and `protocol/*`.

**Interfaces:**
- Consumes: Tasks 3, 4, 6, 7.
- Produces:
  ```ts
  export function remotePorts(conn: Connection, hello: WindowHello): SessionPorts & Disposable;     // core side
  export interface ServedPorts extends Disposable {
    snapshot(): Pick<WindowHello, "editor" | "chats" | "pages">; start(): void;  // as ServedHost's (Task 7: order at connect)
    closeSurfaces(): void;                                                       // the chat surfaces this connection opened, closed
  }
  export function servePorts(conn: Connection, ports: SessionPorts): ServedPorts;                    // window side
  export class RemoteSession implements Session { constructor(conn: Connection) }                    // window side
  export function serveSession(conn: Connection, session: Session): Disposable;                     // core side
  // core/test/support/modes.ts: sessionWorld("connected") now works (Task 4's signature)
  ```
- **The wire:**

  | From → to | Kind | Method | Params → result |
  |---|---|---|---|
  | core → window | request | `terminals.find` | `{ancestors: number[], onWindowHost}` → handle id `\| null` |
  | | | `terminals.run` | `{key, name, command, place, opts?}` → handle id |
  | | | `editor.openComparison` | `{comparison}` → `string` |
  | | | `editor.showDoc` | `{path, options?}` → `string` |
  | | | `editor.editFile` | `{path, options?}` (an error reply rejects as today's throw) |
  | | | `editor.saveEdits` | `{path}` |
  | | | `editor.planComments` | `{path}` → `PlanComment[]` |
  | | | `editor.claudePanelAvailable` | → `boolean` |
  | | | `editor.openPanelChat` | `{prompt?}` |
  | core → window | event | `terminal.show` | `{handle}` |
  | | | `terminal.sendText` | `{handle, text, addNewLine}` |
  | | | `editor.clearPlanComments` | `{path}` |
  | | | `chats.open` | `{id, key, title, page}` |
  | | | `chats.openLater` | `{id}` |
  | | | `surface.post` | `{id, message}` |
  | | | `surface.reveal`, `surface.dispose` | `{id}` |
  | | | `surface.title` | `{id, title}` |
  | | | `page.post` | `{id, message}` |
  | | | `window.show` | `{view}` |
  | | | `window.setUpUsageBars` | `{}` |
  | window → core | request | `session.run` | `{call: SessionCall}` → `void` |
  | window → core | event | `editor.changed` | `{claudeCodeInstalled, localPanelConfigDir, localPanelProfileKey}` (fires `onDidChangeClaudePanel`) |
  | | | `chats.state` | `{openLater}` |
  | | | `chats.ready` | `{id}` |
  | | | `surface.view` | `{id, visible, active}` |
  | | | `surface.receive` | `{id, message}` |
  | | | `surface.closed` | `{id}` |
  | | | `page.open` | `{id, editorTab, visible, ready}` |
  | | | `page.receive` | `{id, message}` |
  | | | `page.visible` | `{id, visible}` |
  | | | `page.close` | `{id}` |

- **Decisions:**
  - **Terminals.** A terminal crosses as a handle id. A handle whose terminal closed ignores `show` and `sendText`.
  - **Editor.** The synchronous editor members read `hello.editor`, kept current by `editor.changed`.
  - **Chat surfaces.**
    - `PaneSurfaces.open` returns at once a surface whose `visible` and `active` start `true` (as a new VS Code panel is); `surface.view` corrects them right after.
    - `openLater` reads `hello.chats.openLater`, kept current by `chats.state`. When it is true, `run` waits for `chats.ready {id}`.
    - `resourceUri(path)` returns `talpy-resource:<path>`. Before posting, `servePorts` replaces every string in the message that starts with `talpy-resource:/` and names a file inside `picturesDir()` with the window surface's own `resourceUri(path)`, and any other such string with `""`.
  - **Pages.** The hello's `pages` and later `page.open` events make the `ViewSurfaces` the session sees, so pages open before the session started are adopted.
  - **`closeSurfaces()`** disposes the chat surfaces of this connection; Task 11 uses it when the core is lost.

- [ ] **Step 1: Write the failing tests.**
  - `portsContract.ts`, run twice like `hostContract`:
    - `terminals: find and run give handles that show and type`;
    - `editor: each member answers as the port does, a throw as a rejection`;
    - `editor: the Claude panel's change fires`;
    - `chats: open, post, reveal, title, receive, view changes, closed by the user, disposed by the core`;
    - `chats: openLater runs once the place is made`;
    - `pages: open, receive, visible, post, close`;
    - `window: show and setUpUsageBars`;
    - `session: run reaches the session`.
  - `remotePorts.test.ts`, connected only:
    - `a picture in a conversation loads from the window surface's own address`;
    - `a path outside the pictures folder is never turned into an address`;
    - `a page open before the session began gets the whole state`;
    - `a terminal handle shown after its terminal closed does nothing`.
- [ ] **Step 2: Turn `session.core.test.ts` to both modes** with `for (const mode of MODES)` and `sessionWorld(mode)`. The names get a `${mode}: ` prefix.
- [ ] **Step 3: Run.** Expected: the connected half fails.
- [ ] **Step 4: Implement** the four modules and the `methods.ts` additions.
- [ ] **Step 5: Run** core and VS Code. Expected: `ℹ fail 0`.
- [ ] **Step 6: Commit:** "Core: ports and the session across the connection, the session's tests in both modes".

### Task 9: The core service

**Model:** judgment (strongest).

**Files:**
- Create:
  - `core/src/service/core.ts`, `core/src/service/main.ts` (ends with `if (require.main === module) void main(process.env).then((c) => process.exit(c))`, so the bundle run as `node talpy-den-core.js` really runs it; without that it would exit 0 silently);
  - `core/src/platform/linux/runtime.ts`, `core/src/platform/linux/lock.ts`;
  - `core/test/support/activate.py`;
  - `core/test/service.test.ts`, `core/test/lock.test.ts`.
- Modify:
  - `core/esbuild.mjs`: `--service` builds `dist/talpy-den-core.js`; `--tests` also bundles it to `out/test/talpy-den-core.js`. Both builds copy `package/contents/code/*.py` (no `__pycache__`) to `<outdir>/code/` (`dist/code`, `out/test/code`), since `codeDir` is `__dirname/code` and the bundles tests run have no `code/` otherwise;
  - `core/src/openRequests.ts`: `privateDir` from `runtime.ts`;
  - `core/src/session.ts`: `SessionOptions.lock?: LockState`;
  - `core/src/dashboardPages.ts`: what the pages are told about visibility;
  - `core/test/dashboardPages.core.test.ts`.

**Interfaces:**
- Consumes: Tasks 4–8.
- Produces:
  ```ts
  // runtime.ts
  export function privateDir(p: string): boolean;                       // a folder of this user's, no group or other bits (lstat)
  export function coreSocketPath(env: NodeJS.ProcessEnv): string | null; // $XDG_RUNTIME_DIR/talpy-den/core.sock; null: unset or relative
  export function coreFolderPrivate(env: NodeJS.ProcessEnv): boolean;   // $XDG_RUNTIME_DIR and talpy-den/ both privateDir
  // lock.ts
  export interface LockState { readonly locked: boolean; readonly onDidChange: Event<boolean> }
  export class LockWatch implements LockState, Disposable { constructor(log: (m: string) => void, gdbus?: string /* "gdbus" */) }
  // core.ts
  export class CoreService implements Disposable {
    constructor(options: { codeDir: string; build: string; log: (m: string) => void; lock?: LockState; helloTimeoutMs?: number /* 5000 */ });
    accept(socket: net.Socket): void;   // hello, then a session for that window
    readonly sessions: number;
  }
  // main.ts
  export function main(env: NodeJS.ProcessEnv): Promise<number>;  // the exit code
  ```
- **main:**
  - It needs systemd's socket: `LISTEN_FDS === "1"` and `LISTEN_PID === String(process.pid)`. Otherwise it writes "talpy-den-core runs under systemd socket activation (talpy-den-core.socket); to run it by hand: systemd-socket-activate -l $XDG_RUNTIME_DIR/talpy-den/core.sock node talpy-den-core.js" and exits 64.
  - `coreSocketPath(env) === null`: "no XDG_RUNTIME_DIR", exit 1.
  - `!coreFolderPrivate(env)`: names the folder and its mode, exit 1. It never changes the mode.
  - Then `server.listen({ fd: 3 })`.
  - The core never binds or unlinks the socket path: systemd owns it. So two cores can't race for it, and systemd replaces a stale file.
  - SIGTERM or SIGINT: stop accepting, dispose the sessions, the pool and the lock watch, and exit 0 within 2 s.
  - The journal gets only the lines Global Constraints allow.
- **CoreService.accept:**
  - `coreHello(conn, build, helloTimeoutMs)`.
  - Then `new RemoteHost(conn, hello.window, shared)` and `remotePorts(conn, hello.window)`.
  - Then `welcome(conn, build, <a new session id>)`.
  - Then `startSession(host, ports, { codeDir, settingsQuery: hello.settingsQuery, workers: pool, lock })` and `serveSession`.
  - On close, it disposes all of them.
  - Shared by sessions: one `WorkerPool` (started lazily: no window, no Python), one `SharedState`, one `LockWatch`. `LockWatch` starts with the first session and stops with the last (like the pool), so a core with no window has no `gdbus` child.
  - `codeDir` is `path.join(__dirname, "code")`.
- **LockWatch** (started as above; `service.test.ts` and `coreClient.test.ts` run the core with a stub `gdbus` first on `PATH`, so they never reach the real session bus):
  - It reads the state once with `gdbus call --session --dest org.freedesktop.ScreenSaver --object-path /ScreenSaver --method org.freedesktop.ScreenSaver.GetActive`.
  - It follows `gdbus monitor --session --dest org.freedesktop.ScreenSaver --object-path /ScreenSaver` lines with `ActiveChanged (true,)` or `(false,)`, the interface the Plasma widget's `LockWatch.qml` uses.
  - No `gdbus`, or the name missing: never locked, said once.
- **The lock and the pages:** `DashboardPages` gains `lock?: LockState` as its last constructor parameter. It posts `visible: page.visible && !lock.locked` to each page, and again on a lock change. `dash.setVisible` keeps following the pages alone: checks and notifications go on.
- **activate.py** (systemd's `Accept=no` socket, for tests), run as `python3 activate.py <socket> [--mode 0755] -- <command…>`:
  - It makes the socket's folder 0700 (or `--mode`).
  - If a socket file there refuses connections, it unlinks it. If one accepts, it exits 98 ("in use").
  - It binds and listens, then prints `listening`.
  - On each pending connection with no child running, it forks a child: the socket on fd 3, `LISTEN_FDS=1`, `LISTEN_PID=<child pid>`, then exec. When the child exits, it waits for the next connection.
  - SIGTERM ends the child and itself.

- [ ] **Step 1: Write the failing tests.**
  - `service.test.ts` (the built `out/test/talpy-den-core.js` under `activate.py`; temp `XDG_RUNTIME_DIR` 0700, and the Global Constraints' test environment: temp `HOME`, `XDG_*`, failing `claude` and stub `gdbus` on `PATH`; the window is `serveHost(FakeHost)` and `servePorts(fakePorts())` over a real socket, and a raw `Connection` for the hello cases):
    - `under socket activation a window gets a welcome and a session`;
    - `another build is refused, naming both builds`;
    - `without socket activation the core exits 64 and says how to start it`;
    - `XDG_RUNTIME_DIR unset: the core exits 1 and says why`;
    - `a socket folder others can read: the core refuses to start` (`--mode 0755`; exit 1; the folder's mode is unchanged);
    - `two windows get two sessions; one closing leaves the other`;
    - `a window that says nothing for 5 s is closed`;
    - `with no window connected, no Python runs` (no child process of the core);
    - `a session's checks run with its window's environment`. The window's `pythonPath` setting is a probe script that records `TALPY_PROBE` and exits 0. The hello's `variables` has `window`; the core's own environment has `service`. The probe's first run (the session checking Python) saw `window`;
    - `SIGTERM: the core and its worker are gone within 2 s`;
    - `a second activator on the same socket exits; the first keeps serving`;
    - `a stale socket file from a crashed core is replaced`;
    - `the core comes back on the next connection after it crashed`.
  - `lock.test.ts` (a fake `gdbus` on `PATH`):
    - `the state at start, then ActiveChanged true and false: locked follows`;
    - `no gdbus: never locked, said once`.
  - `dashboardPages.core.test.ts`: `while locked, pages are told they're hidden and checks go on` (a fake `LockState`; `visible:false` posted; `dash.setVisible` unchanged; unlocking posts the page's real visibility).
- [ ] **Step 2: Run** `cd core && npm test`. Expected: fail.
- [ ] **Step 3: Implement** the modules above and `activate.py`; the `--service` build with `define: { TALPY_DEN_BUILD: JSON.stringify(buildId(repo)) }`.
- [ ] **Step 4: Run** core, VS Code and Python, and `cd core && npm run build && ls -l dist/talpy-den-core.js dist/code/talpy_den.py`. Expected: `ℹ fail 0`, and the bundle and its `code/` exist.
- [ ] **Step 5: Commit:** "Core: a background process under socket activation, a session per window".

### Task 10: systemd user units and install.sh

**Model:** mechanical.

**Files:**
- Create: `core/systemd/talpy-den-core.socket`, `core/systemd/talpy-den-core.service`
- Modify: `install.sh`, `tests/test_install.py`

**Interfaces:**
- Consumes: `core/esbuild.mjs --service` (Task 9).
- Produces: the installed core in `${XDG_DATA_HOME:-$HOME/.local/share}/talpy-den/core/`: `talpy-den-core.js`, plus `code/`, a copy of the `dist/code` the build made (Task 9), so the installer has no file list of its own. The units go in `${XDG_CONFIG_HOME:-$HOME/.config}/systemd/user/`.
- The units, exactly:
  ```ini
  # talpy-den-core.socket
  [Unit]
  Description=Talpy Den's core (its socket)
  [Socket]
  ListenStream=%t/talpy-den/core.sock
  SocketMode=0600
  DirectoryMode=0700
  RemoveOnStop=yes
  [Install]
  WantedBy=sockets.target
  ```
  ```ini
  # talpy-den-core.service
  [Unit]
  Description=Talpy Den's core
  Requires=talpy-den-core.socket
  After=talpy-den-core.socket
  [Service]
  ExecStart=@NODE@ @CORE@/talpy-den-core.js
  UMask=0077
  Restart=on-failure
  RestartSec=2
  ```
  No `[Install]` in the service: the socket starts it.
- **install.sh:**
  - `./install.sh --core` installs or upgrades the core only. It is parsed first, and its block runs and exits before the desktop-target checks (`kpackagetool6` or GNOME), which would otherwise exit 1 on a VS Code-only machine.
  - A plain install or upgrade also upgrades the core when it is installed (so the core and the extension of one checkout match), and leaves it alone otherwise.
  - `--uninstall` also removes it; `--uninstall --core` removes only it.
  - Node: `command -v node`, major version ≥ 18 (`node -p 'process.versions.node.split(".")[0]'`). Its absolute path replaces `@NODE@`, and the install folder replaces `@CORE@`. Without it: "Talpy Den's core needs Node 18 or newer; VS Code keeps running the core itself", and nothing is installed.
  - Build: `npm ci --ignore-scripts` in `core/` when `core/node_modules` is missing, then `node core/esbuild.mjs --service`. A failed build leaves an installed core as it was and says so.
  - Then `systemctl --user daemon-reload` and `systemctl --user enable --now talpy-den-core.socket`. On an upgrade, also `systemctl --user try-restart talpy-den-core.service` (connected windows reconnect).
  - Uninstall: `systemctl --user disable --now talpy-den-core.socket talpy-den-core.service`, remove the units and the folder, then `daemon-reload`.
  - The `--help` text gains the two forms; it is `sed -n '2,12p'` of the header, so that range widens to cover the added lines.

- [ ] **Step 1: Write the failing tests** in `tests/test_install.py`. They use the existing stub style plus stubs `systemctl`, `node` and `npm`, logging to `STUB_LOG`. The `node` stub answers the version probe from `$STUB_NODE_MAJOR` and writes `talpy-den-core.js` and `code/` under the dist folder named by `TALPY_DEN_CORE_DIST` when given `esbuild.mjs` (an environment variable `install.sh` honours, default `core/dist`; the tests set a temp folder, so the real checkout's `core/dist` is never overwritten). Tests:
  - `test_core_installs_bundle_code_and_units_and_starts_the_socket`;
  - `test_the_units_name_the_node_found_and_the_install_folder` (no `@` left);
  - `test_core_without_node_18_installs_nothing_and_says_why`;
  - `test_a_plain_install_upgrades_an_installed_core_and_restarts_it`;
  - `test_a_plain_install_leaves_the_core_alone_when_not_installed`;
  - `test_uninstall_stops_and_removes_the_core`;
  - `test_a_failed_core_build_leaves_the_installed_core`;
  - `test_the_units_pass_systemd_analyze_verify` (on temp copies with a real `ExecStart`; skipped when `systemd-analyze` is missing or can't run here).
- [ ] **Step 2: Run** `python3 -m unittest tests.test_install -v`. Expected: the new tests fail.
- [ ] **Step 3: Implement** the units and the `install.sh` changes.
- [ ] **Step 4: Run** the Python suite. Expected: `OK`.
- [ ] **Step 5: Commit:** "install.sh --core: Talpy Den's core as a systemd user service, started by its socket".

### Task 11: VS Code connects

**Model:** judgment.

**Files:**
- Create: `vscode/src/coreClient.ts`, `vscode/test/coreClient.test.ts`
- Modify:
  - `vscode/src/extension.ts`: `activate` registers VS Code's parts at once, then makes the session (connected or in-process) without blocking activation;
  - `vscode/src/view.ts`, `vscode/src/chatPane.ts`: adoption by a new session; the chat surfaces of a lost one close;
  - `vscode/esbuild.mjs`: `define TALPY_DEN_BUILD` from `../core/build/buildId.mjs` for the extension and for the whole tests build, so `BUILD` is never `"dev"` there; the tests build also bundles `../core/src/service/main.ts` to `out/test/talpy-den-core.js` with the same build id, and copies `package/contents/code/*.py` to `out/test/code/` (no `__pycache__`);
  - `vscode/test/activate.test.ts` (`activated()` sets `TALPY_DEN_CORE=off`; so does every other test that activates), `vscode/test/vscode-stub.ts` (`window.onDidChangeVisibleTextEditors`, `Memento.keys`, as tests need).

**Interfaces:**
- Consumes: `coreSocketPath`, `coreFolderPrivate` (Task 9); `Connection`, `clientHello`, `BUILD` (Task 6); `serveHost` (Task 7); `servePorts`, `RemoteSession` (Task 8); `startSession` (Task 4).
- Produces:
  ```ts
  // vscode/src/coreClient.ts
  export interface CoreLink extends Disposable {
    readonly session: Session;
    readonly onDidDrop: Event<string>;  // the core went away (the reason)
  }
  export function connectCore(options: {
    env: NodeJS.ProcessEnv; build: string; host: HostServices; ports: SessionPorts; settingKeys: readonly string[];
    settingsQuery: string; timeoutMs?: number /* 3000 */; log: (m: string) => void;
  }): Promise<CoreLink | null>;  // null: no usable core, and why is in the log
  ```
- **Decisions:**
  - `TALPY_DEN_CORE=off` in VS Code's environment means in-process without trying.
  - Otherwise in-process, with one log line saying why, when:
    - `coreSocketPath` is null;
    - `!coreFolderPrivate` (it never connects through it);
    - the path is missing (`ENOENT`) or refuses (`ECONNREFUSED`), at once;
    - there is no welcome within `timeoutMs`;
    - the core refused (its reason in the log).
  - At connect, in Task 7's order:
    - `serveHost` and `servePorts` first;
    - the hello from their `snapshot()`s, with `settingsQuery` `@ext:<context.extension.id>`;
    - on the welcome, `start()` both, `new RemoteSession(conn)`, and the log line "Connected to Talpy Den's core (build <id>)".
  - `onDidChangeVisibleTextEditors` calls `served.refreshEnvironment()`.
  - On a drop: `closeSurfaces()` (the lost session's Talpy Chat tabs close), then one more `connectCore`, else in-process. A second drop within 60 s means in-process for the rest of the window's life.
  - A new session adopts the open dashboard pages (`ready: true`), which get the whole state.
  - Commands and page messages that come before the session exists wait for it (a `Promise<Session>`).
  - `deactivate` closes the connection.

- [ ] **Step 1: Write the failing tests.** `coreClient.test.ts` uses the stub, a temp `XDG_RUNTIME_DIR`, the Global Constraints' test environment (temp `HOME`, `XDG_*`, a failing `claude` and a stub `gdbus` on `PATH`), and the real `out/test/talpy-den-core.js` under `../core/test/support/activate.py` where a core is needed:
  - `no socket: the window runs the core itself`;
  - `XDG_RUNTIME_DIR unset: in-process, and no path elsewhere is tried`;
  - `a socket folder others can read: never connected` (a listener in a 0755 folder records no connection);
  - `a stale socket (nothing listening): in-process in under 500 ms`;
  - `a core that never answers: in-process after 3 s`;
  - `another build: refused, in-process, the reason in the log`;
  - `TALPY_DEN_CORE=off: in-process without trying`;
  - `with the core running: connected, and the view shows its state` (the log has "Connected to Talpy Den's core (build …)", so a silent fallback can't pass);
  - `the core killed mid-session: the window reconnects and the view gets the state again` (it kills the `activate.py` child by pid, never `systemctl` or `pkill`);
  - `an in-process window and a connected window: one notifies` (an in-process `Notifier` in the test process and a connected session share one cache folder; only the one focused last notifies a waiting chat);
  - `a Remote-SSH window connected: the core names its host` (stub `env.remoteName = "ssh-remote"`, a folder `vscode-remote://ssh-remote+lab/…`; `WindowView.currentHost === "lab"`).
- [ ] **Step 2: Run** `cd vscode && npm test`. Expected: fail.
- [ ] **Step 3: Implement** `coreClient.ts` and the `activate` changes.
- [ ] **Step 4: Run** all three suites and `npm run package`. Expected: `ℹ fail 0`, `OK`, and the vsix builds.
- [ ] **Step 5: Commit:** "VS Code: uses Talpy Den's core when its socket is there, runs its own otherwise".

### Task 12: Parity end to end, docs, the owner's check

**Model:** judgment for Steps 1–3; Step 4 is mechanical.

**Files:**
- Create: `vscode/test/parity.test.ts`
- Modify:
  - `docs/development.md`: the core's package and service, running it by hand with `systemd-socket-activate`, `TALPY_DEN_CORE=off`, the test commands;
  - `docs/privacy.md`: the core's socket, its folder and modes, no TCP, what crosses it, what the journal gets, the files under `~/.local/share/talpy-den/core`;
  - `docs/vscode.md`: connects to the core when it is installed, else runs it itself;
  - `docs/install.md`, `README.md`: `./install.sh --core`;
  - `CHANGELOG.md`, `vscode/CHANGELOG.md`.

- [ ] **Step 1: Write the parity test.** `parity.test.ts` runs one scenario twice, in-process and connected to the real bundle under `activate.py`.
  - Its `HOME` is made by `python3 tools/bench/fake_chats.py <HOME>`: one account, three made-up chats, the same each time.
  - Demo mode isn't used for the actions: in it, clicks do nothing.
  - The Global Constraints' test environment applies (temp `HOME`, `XDG_*`, failing `claude`, stub `gdbus`); the in-process leg sets `TALPY_DEN_CORE=off`, the connected leg a temp `XDG_RUNTIME_DIR` with the `activate.py` core.
  - Scenario:
    1. Activate.
    2. The view's page says `ready`, and the first state comes.
    3. Open the short chat's pane (`openPane`): it opens, and its conversation comes.
    4. Find Chat: the quick pick opens; type "Bench", then Escape.
    5. New Chat: its picker or folder dialog, cancelled.
    6. `talpyDen.showTokens` set false: the state is posted again.
    7. Refresh.
    8. `toggleDemo`: its info message.
    9. Close the pane.
  - Recorded: every message posted to each page and pane, the status bar's text and tooltip, the badge, the context keys, and the stub's messages, picks, dialogs, terminals created and commands run.
  - Ids and times are normalized: page and surface ids, `at`/`since` fields, nonces.
  - It first asserts the connected leg really connected (its log has "Connected to Talpy Den's core (build …)" and the core's `sessions` is 1) and the in-process leg did not, since a `connectCore` that returned `null` would make the legs equal and the test unable to fail.
  - It asserts the two recordings are deep-equal (`assert.deepStrictEqual`), naming the first difference.
- [ ] **Step 2: Run** it. Expected: pass. A difference is a bug of the connected path: fix it there and add a contract test in Task 7's or Task 8's suite that pins it.
- [ ] **Step 3: Measure on the owner's laptop** (with the owner's go-ahead):
  - the core's per-thread CPU over 120 s with chats working, then idle, then the screen locked;
  - its memory (PSS);
  - two VS Code windows connected.
  - Budgets: under 1% of a core on average while chats work, near 0 idle and locked, under ~150 MB. Write the numbers in the plan's notes.
- [ ] **Step 4: Docs and changelogs** as listed.
- [ ] **Step 5: Run** all three suites and `npm run package`. Expected: green.
- [ ] **Step 5b: The release checks.** Run what `release.yml` now runs for core (Task 1), `cd core && npm ci --ignore-scripts && npm run check && npm test`, with `core/node_modules` removed first.
- [ ] **Step 6: Commit:** "App release 2: the core runs as a background process and VS Code connects to it" (final test counts in the body).
- [ ] **Step 7: The owner's check in VS Code.** This waits for the owner's go-ahead, as release 1's R4: it installs into the owner's session.
  - Install: `./install.sh --core`, then reload each VS Code window.
  - The Talpy Den log says "Connected to Talpy Den's core".
  - The view shows the chats and usage.
  - A chat opens in Talpy Chat and a reply goes through.
  - A waiting chat notifies in one window only, and Allow/Deny work.
  - `talpyDen.notifyWaiting` off stops the next notification.
  - New Chat's folder picker opens.
  - A Remote-SSH window shows its host's chats.
  - `systemctl --user restart talpy-den-core.service`: windows reconnect.
  - `./install.sh --uninstall --core`, then reload: the log says it runs the core itself, and everything still works.
  - Anything different from release 1 is a bug of this release.
