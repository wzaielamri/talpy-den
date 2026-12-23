# Installing, updating and removing

## Requirements

**The Talpy Den app** (an rpm for Fedora, a deb for Ubuntu 24.04 and later, below) runs on any desktop: KDE Plasma, GNOME and others. It needs at least one coding agent, installed and signed in on the machine it runs on: Claude Code, Codex, Gemini CLI or any other ([Coding agents](agents.md)); dnf or apt brings everything else (python3, jq, systemd and the libraries Electron uses). Its tray icon shows on Plasma, and on GNOME with an AppIndicator extension (Ubuntu has one on by default). Without a tray (Fedora's GNOME), closing the dashboard quits the app, and the menu entry starts it again.

**Tested on:** Fedora 45 with KDE Plasma 6 and with GNOME 51, Ubuntu 26.04 LTS and Ubuntu 24.04 LTS (GNOME), each from a fresh install: install, first start, tray or launcher, chats, upgrade and removal.

**Coding agents** are separate installs: install each one as its own documentation says, on each machine where you want it, or with **Add Agent…**, which runs its maker's install command in a terminal, and sign in to it there. Talpy Den finds an agent on PATH and in the usual install folders, and can start one published on npm or PyPI through `npx` or `uvx` once you allow it. [Coding agents](agents.md) has the details.

**Claude Code** (the `claude` command): Talpy Den finds it on PATH, in `~/.local/bin` (Claude's installer) and npm's, bun's, Volta's, pnpm's or nvm's folders, or else on the PATH your login shell sets up. Without one, it uses the `claude` that comes with VS Code's Claude Code extension, if that's installed (its newest version; a VS Code server's on an SSH host or in a container), so background chats, new chats in Talpy Chat, **Keep Going** and the usage numbers work with the extension alone; the Talpy Chat and Terminal switches' tooltips say so. Where neither is there, what's grayed out for it says, on hover, what the command brings and where to install it ([Claude Code's setup page](https://code.claude.com/docs/en/setup)).

**For VS Code:** VS Code 1.90 or newer and Python 3.7 or newer; [In VS Code](vscode.md#requirements) has the rest.

## Installation

### The Talpy Den app on Fedora (an rpm)

The Talpy Den app (its own dashboard and Talpy Chat windows, a tray icon and its core) comes as an rpm for Fedora, `talpy-den-<version>.x86_64.rpm`, on each [release](https://github.com/wzaielamri/talpy-den/releases) (to build it from the repository: `npm run rpm` in `app/`, see [Development](development.md)). Install it with dnf, which brings what it needs (python3, glib2, systemd and the libraries Electron uses):

```bash
sudo dnf install ./talpy-den-<version>.x86_64.rpm
```

It puts the app in `/opt/talpy-den`, the `talpy-den` command, its menu entry and icon, and Talpy Den's core as two systemd user units (the app's first start turns the core's socket on). It writes nothing in your home folder itself.

### The Talpy Den app on Ubuntu (a deb)

The Talpy Den app (its own dashboard and Talpy Chat windows, a tray icon and its core; no Plasma or GNOME extension needed) comes as a deb for Ubuntu 24.04 and later, `talpy-den_<version>_amd64.deb` (to build it from the repository: `npm run deb` in `app/`, see [Development](development.md)). Install it with apt, which brings what it needs (python3, `gdbus`, systemd and the libraries Electron uses):

```bash
sudo apt install ./talpy-den_<version>_amd64.deb
```

It puts the app in `/opt/talpy-den`, the `talpy-den` command, its menu entry and icon, and Talpy Den's core as two systemd user units (the app's first start turns the core's socket on). It writes nothing in your home folder itself.

Electron's sandbox stays on. Ubuntu 24.04 and later restrict unprivileged user namespaces, which the sandbox needs, so the deb adds an AppArmor profile that allows them for `/opt/talpy-den/talpy-den` alone (unconfined otherwise), as Chrome's and VS Code's packages do: `/etc/apparmor.d/talpy-den`, loaded as the deb installs. Where AppArmor is off, or older than the profile needs (Ubuntu 22.04), it adds none. The app never runs with `--no-sandbox`: should the profile be missing where the restriction is on, it doesn't start, and `sudo apt install --reinstall ./talpy-den_<version>_amd64.deb` puts the profile back. As with VS Code's and Chrome's profiles, that permission comes with the binary: anyone on the computer who runs `/opt/talpy-den/talpy-den` (which also runs as Node, as the core's service does) gets user namespaces through it, so on a computer with the deb the restriction no longer holds for a local user who wants around it.

### In VS Code

[Talpy Den for VS Code](vscode.md) is an extension of its own, installed from the [Visual Studio Marketplace](https://marketplace.visualstudio.com/items?itemName=wzaielamri.talpy-den) or [Open VSX](https://open-vsx.org/extension/wzaielamri/talpy-den) (it updates by itself) or from the same [releases](https://github.com/wzaielamri/talpy-den/releases/latest) (a `.vsix`). It brings its own copy of the backend, so it works on its own or beside the app.

### Talpy Den's core, for VS Code (optional)

Each VS Code window runs Talpy Den's core itself: its checks, Talpy Chat's logic, its notifications. `./install.sh --core`, in a clone of the repository, installs that core once, as a background process all your windows share (a systemd user service), and installs nothing else:

```bash
git clone https://github.com/wzaielamri/talpy-den.git
cd talpy-den
./install.sh --core
```

It needs Node 18 or newer (`node` on PATH) and builds the core from the repository's `core/` folder (running `npm ci` there first when it has no `node_modules`, or older ones than its `package-lock.json`). It copies the core to `~/.local/share/talpy-den/core` and its two systemd user units to `~/.config/systemd/user` (`talpy-den-core.socket` and `talpy-den-core.service`, with your `node` and that folder filled in), then turns the socket on. The core starts when a VS Code window first connects to it, on `$XDG_RUNTIME_DIR/talpy-den/core.sock`, a socket only you can reach. Reload each VS Code window that's open: Talpy Den's log (**Talpy Den: Show Log**) then says *Connected to Talpy Den's core*. Nothing you see changes, in the windows or in what they do. A window connects only to a core of the same build as its extension, so install the core from the same checkout as the extension's `.vsix` (or the same release); with a core of another build, or none, each window runs the core itself. A step that fails says which one. Until the new build is in place (`npm ci`, the build, the copy beside the installed core, the move over it), a failure leaves a core installed before as it was, and says so (an install interrupted during the move leaves it set aside, and the next one puts it back first). A step after that (writing the units, `systemctl`) undoes a first install, and on an upgrade leaves the new core's files in place and says what finishes it: the commands, or `./install.sh --core` again once its cause is fixed. If `$XDG_RUNTIME_DIR/talpy-den` is there already and open to others, it makes it private (0700) and says so: the core won't start in a folder others can open. VS Code never needs it: without it, every window works on its own.

<details>
<summary><b>The core doesn't start, or stopped?</b></summary>

If the core crashes, systemd starts it again a second later, and the windows connect again by themselves. A core that refuses to start (no `$XDG_RUNTIME_DIR`, a `talpy-den` folder there that isn't yours or is open to others, or a socket that isn't systemd's) isn't started again, and one that keeps crashing is started at most 5 times in a minute: then systemd gives up on it, its socket stops too (the socket file goes), and every VS Code window runs the core itself from then on, at once. `journalctl --user -u talpy-den-core.service` says why. Once the cause is fixed, turn it on again:

```bash
systemctl --user reset-failed talpy-den-core.socket talpy-den-core.service
systemctl --user start talpy-den-core.socket
```

</details>

### Checking a download

Every release after 1.30.0 has:

- `SHA256SUMS`: the SHA-256 checksum of each of its files;
- `SHA256SUMS.asc`: the signature of `SHA256SUMS` with the Talpy Den Packages key, which signs the rpm too;
- a GitHub attestation for each file: a signed record that this repository's release workflow built it from the
  release's tag.

The key is [`packaging/keys/talpy-den-2026-A.asc`](../packaging/keys/talpy-den-2026-A.asc), with the fingerprint
`245D 9247 9A0F D743 393A 78D4 8AEE AA67 1A9C 91A1` (RSA 4096, valid until 2031-12-31). The same fingerprint is on
each release page, in the [README](../README.md) and in [SECURITY.md](../SECURITY.md). Download the key and check
its fingerprint:

```bash
curl -fsSLO https://raw.githubusercontent.com/wzaielamri/talpy-den/main/packaging/keys/talpy-den-2026-A.asc
gpg --show-keys talpy-den-2026-A.asc
```

Then, in the folder with the files you downloaded and the release's `SHA256SUMS` and `SHA256SUMS.asc`:

```bash
gpg --dearmor < talpy-den-2026-A.asc > talpy-den-2026-A.gpg
gpgv --keyring ./talpy-den-2026-A.gpg SHA256SUMS.asc SHA256SUMS
sha256sum --ignore-missing --check SHA256SUMS
```

`gpgv` must say *Good signature from "Talpy Den Packages 2026-A"*, and `sha256sum` *OK* for each file you
downloaded. (`gpg` is in the `gnupg` package, installed on Fedora and Ubuntu desktops; `gpgv` reads only the converted
`.gpg` key, not the `.asc` file.)

On Fedora, rpm and dnf can check the rpm's own signature once the key is imported. Importing it means rpm trusts
packages signed with it; `sudo rpmkeys --delete 245d92479a0fd743393a78d48aeeaa671a9c91a1` removes it.

```bash
sudo rpmkeys --import talpy-den-2026-A.asc
rpm -K talpy-den-<version>.x86_64.rpm      # digests signatures OK
sudo dnf install --setopt=localpkg_gpgcheck=1 ./talpy-den-<version>.x86_64.rpm
```

With `localpkg_gpgcheck=1`, dnf installs the rpm only if its signature checks out. A plain `sudo dnf install ./…rpm`
works without the key.

With the [GitHub CLI](https://cli.github.com), check that a file was built by this repository's release workflow:

```bash
gh attestation verify talpy-den-<version>.x86_64.rpm --repo wzaielamri/talpy-den
```

## Updating

**The app's rpm:** install the newer rpm the same way (`sudo dnf install ./talpy-den-<version>.x86_64.rpm`), then quit the app (its tray icon's **Quit**, or **Quit Talpy Den** in its command menu on a desktop without a tray) and start it again, as below for the deb. The upgrade marks the app's core for a restart in each running user manager, which systemd does as the install ends.

**The app's deb:** install the newer deb the same way (`sudo apt install ./talpy-den_<version>_amd64.deb`), then quit the app (as above) and start it again. The app that was running is still the old build, and the new core takes only an app of its own build (till you start it again, the old app runs a core in its own process). The upgrade restarts the app's core where it runs, in each user's session, so the app you start again finds a core of its own build.

The app's rpm and deb don't come from a repository yet, so nothing updates them by themselves. The app's first start asks whether to check for new versions: with Yes, once a day it asks GitHub for the latest release and tells you when a newer one is out, with a button to its release page. *Check for new versions* in its settings turns that on or off later; it sends nothing about you ([Privacy](privacy.md)).

**The VS Code extension** from the Marketplace or Open VSX updates by itself. One installed from a `.vsix` doesn't: install the `.vsix` of a newer [release](https://github.com/wzaielamri/talpy-den/releases/latest) the same way (`code --install-extension talpy-den-<version>.vsix`).

**Talpy Den's core** (`./install.sh --core`): `git pull` in the repository, then `./install.sh --core` again upgrades it and restarts it: the VS Code windows connected to it connect again by themselves (a reply a Talpy Chat tab was holding a moment goes at once) (a window whose extension is of another build runs the core itself from then on, until you update it too and reload it). A plain `./install.sh` (the widget's) upgrades a core that's installed too, and never installs one.

## Uninstalling

**The app (rpm or deb).** As each user who used the app:

1. Turn off the **Start at login** setting. With Claude Code, also undo what its first start turned on, with its commands (its command menu, or the dashboard's ⋯ menu): **Remove Claude's Plan Usage Status-Line Snippet…**, **Answer Claude's Permission Prompts from Talpy Den…** and **Live Mode for Claude's Chats…** (turn both off). The two hooks live in each Claude profile's `settings.json` and run scripts in `~/.local/share/talpy-den`; left there, they keep running after the app is gone. If you set *Old chats* (Settings → Chats), **Not set** gives Claude Code and Gemini CLI their own cleanup of old chats back; otherwise both keep every chat from then on.
2. Quit the app (its tray icon's **Quit**, or **Quit Talpy Den** in its command menu).
3. Turn its core off:

   ```bash
   systemctl --user disable --now talpy-den-core.socket
   systemctl --user stop talpy-den-core.service
   ```

Then remove the package: `sudo dnf remove talpy-den` (Fedora), or `sudo apt remove talpy-den` (Ubuntu; `sudo apt purge talpy-den` also removes its AppArmor profile). That takes away `/opt/talpy-den`, the `talpy-den` command, its menu entry, icon and units, and stops the core in every session still running it. The app's settings, state, cache and data stay in your home folder; to delete them too (not while the VS Code extension or the Plasma widget still uses Talpy Den):

```bash
rm -rf ~/.config/talpy-den ~/.local/state/talpy-den ~/.cache/talpy-den ~/.local/share/talpy-den
```

**The VS Code extension.** Before you uninstall it in the Extensions view: if you set *Old chats* (**Talpy Den: Old Chats**), **Not set** gives Claude Code and Gemini CLI their own cleanup of old chats back; otherwise both keep every chat from then on. With Claude Code, also undo what you turned on, with its commands in the Command Palette: **Remove Claude's Plan Usage Status-Line Snippet…**, **Answer Claude's Permission Prompts from Talpy Den…** and **Live Mode for Claude's Chats…** (turn both off). Left there, the two hooks keep running after the extension is gone. Leave all of it as it is while the app or the Plasma widget still uses Talpy Den.

**Talpy Den's core for VS Code.** `./install.sh --uninstall --core` in the repository folder stops the service and removes its units and `~/.local/share/talpy-den/core`. The VS Code windows that used it run the core themselves from then on, at once.

**Your agents:** the ones you installed, with their own logins and chats, stay as they are. Your model servers' keys stay in your desktop keyring: remove the servers in Settings → Agents first, or delete all of Talpy Den's keys with `secret-tool clear service talpy-den` (with the keyring unlocked). On an SSH host or in a container, Talpy Den's copy of OpenCode is in `~/.local/share/talpy-den/agents` there; after a crash or a lost connection, `~/.local/state/talpy-den/agents` there may hold an OpenCode settings file or an agent's record too.

**Claude Code's files:** apart from what you change through it (the chats and plans you share, the chats, plans and memories you delete, the plans you move into a project's folder (with, if you leave it checked, that folder named in the project's `.claude/settings.local.json`), the instructions files you create, the accounts you add, the default account you pick, permissions you allow or revoke, the files a chat's review undoes or commits, and the usage bars, the permission and live hooks and the *Old chats* setting you choose), Talpy Den never changes Claude Code's own files, so nothing else is left behind. Accounts you added stay (they're Claude's folders now), and so do their `~/.local/bin/claude-NAME` commands: remove those on the Accounts page first if you like. Shared chats stay shared: use **Keep Only on …** first if you want them back as normal chats (see [Sharing chats](sharing.md)).

## The Plasma widget and the GNOME extension (on hold)

Both show Claude Code's chats only and stay at 1.24.1 until they come back as add-ons of the app. For Codex, Gemini CLI and every other agent, install the app or the VS Code extension. [On GNOME](gnome.md) has the extension's own page; the rest of this section is about the widget.

### What the widget needs

- **KDE Plasma 6** (6.0 or newer). Plasma 5 isn't supported: Kubuntu 24.04 LTS, for example, ships Plasma 5.27.
- **Claude Code** (the `claude` command), signed in ([where Talpy Den looks for it](#requirements)).
- **python3**, 3.7 or newer. Every Plasma 6 distribution already has it.
- **jq**, for the status-line snippet that supplies plan usage and context.
- Optional:
  - **Konsole**, so that clicking a chat switches to its tab. With other terminals the window is raised. New terminals open in your default terminal (System Settings → Default Applications).
  - **PipeWire** (`pw-play`) or PulseAudio (`paplay`) for sounds.
  - **kdialog** (usually installed with KDE) for *Choose folder…*; `zenity` works too.
  - **Okular**, to read plans, memories and subagent runs rendered. Without it they open as a page in your web browser.
  - **gdbus** (`libglib2.0-bin` on Debian and Kubuntu, `glib2-tools` on openSUSE; Fedora and Arch have it) for switching Konsole tabs and raising windows, and **xdg-open** (`xdg-utils`) for opening chats in VS Code.
  - tmux; VS Code with the Claude Code extension.

| Distribution | Extra packages |
|---|---|
| Fedora KDE | `sudo dnf install jq` |
| Kubuntu, KDE neon, Debian | `sudo apt install jq` |
| Arch Linux | `sudo pacman -S jq` |
| openSUSE | `sudo zypper install jq` |

**Tested on:** Fedora 44 (Plasma 6.7, Qt 6.11), in daily use; Kubuntu 26.04 LTS (Plasma 6.6, Qt 6.10) and Kubuntu 25.10 (Plasma 6.4, Qt 6.9): install, uninstall, the popup and the test suite.

### Installing the widget

```bash
git clone https://github.com/wzaielamri/talpy-den.git
cd talpy-den
./install.sh
```

Then right-click your panel → **Add Widgets…**, search for **Talpy Den** and drag it onto the panel (or onto the desktop).

You can add it more than once, e.g. on the panel and on each screen's desktop: the copies share one check and their settings, and only one of them notifies (one with a popup, when there is one). On the desktop, the pets rest while windows cover them (one window or several together), and all of it rests while they cover the whole widget.

Releases up to [1.24.1](https://github.com/wzaielamri/talpy-den/releases/tag/v1.24.1) have the Plasma widget as a `.plasmoid` file and the GNOME extension as a `.zip`, for installing without the repository (its notes say how). `./install.sh` is still the easiest way: it also adds the status-line snippet.

`install.sh` does up to four things:

1. It installs the Plasma widget for your user (into `~/.local/share/plasma/plasmoids/`) with `kpackagetool6`. So that Talpy Chat shows Talpy in the taskbar rather than Plasma's icon (it's a window of Plasma's shell), it adds a KWin window rule for it (*Talpy Den: Talpy as Talpy Chat's icon*, in System Settings → Window Rules) and a desktop file hidden from menus (`~/.local/share/applications/org.wzaielamri.talpyden.chat.desktop`).
2. It adds a small snippet to the status-line script of each Claude profile (the script that `statusLine` in `~/.claude*/settings.json` runs). It shows the change and asks first (`--yes` skips the question), and keeps a backup next to the script. The snippet is plain POSIX sh, so it works in sh, bash and zsh scripts; running `./install.sh` again replaces an older copy. The snippet saves the status-line data (plan limits, context) for Talpy Den. What your status line shows stays the same.
3. On Plasma, it asks whether Talpy Den should answer Claude's permission prompts too. That adds a hook to each Claude profile's `settings.json` (its script goes into `~/.local/share/talpy-den`); Talpy Den's settings turn it on or off later.
4. On Plasma, it asks whether to turn on live mode (each step of your chats as it happens): another such hook, one Claude doesn't wait for.

A hook that is already on is only brought up to date. `--yes` answers yes to every question, the hooks included.

<details>
<summary><b>No status line yet?</b></summary>

Plan usage comes from Claude Code's status line, and so do a chat's context, effort and cost where it runs (without one, a row counts the context from the chat's newest reply). If you don't have one yet, this minimal one shows the model and the folder:

```bash
cat > ~/.claude/statusline.sh <<'EOF'
#!/bin/bash
input=$(cat)
jq -r '"\(.model.display_name) · \(.workspace.current_dir | split("/") | last)"' <<<"$input"
EOF
chmod +x ~/.claude/statusline.sh
```

Add this entry to `~/.claude/settings.json` (and likewise for other profiles such as `~/.claude-work`):

```json
"statusLine": { "type": "command", "command": "~/.claude/statusline.sh" }
```

Then run `./install.sh` again to add the snippet.

</details>

<details>
<summary><b>Manual installation</b></summary>

```bash
kpackagetool6 -t Plasma/Applet -i package
```

Then paste `statusline-snippet.sh` into your status-line script, right after the line that reads its input (`input=$(cat)`).

</details>

### Updating the widget

```bash
cd talpy-den
git pull
./install.sh
```

If the panel keeps showing the old version, restart Plasma's shell: `systemctl --user restart plasma-plasmashell`.

### Removing the widget

1. Right-click the widget → **Remove Talpy Den** (for each one you added).
2. In the repository folder, run:

   ```bash
   ./install.sh --uninstall
   ```

   This removes the Plasma widget and its window rule, Talpy Den's core if it's installed, and, unless the GNOME or VS Code extension still uses them, takes the snippet out of your status-line scripts (it shows the change and keeps a backup) and the two hooks out of your `settings.json`.

3. Optionally delete Talpy Den's cache, `rm -rf ~/.cache/talpy-den`, and its data, `rm -rf ~/.local/share/talpy-den`: the hooks' scripts and, if you set dictation up, its speech engine and models (about 600 MB, more with each bigger model). Keep both while the app, the VS Code extension or the GNOME extension still uses them.
