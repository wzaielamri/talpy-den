# Agents: your model servers and OpenCode

How Talpy Den runs your own model servers as coding agents, installs OpenCode for them, and handles their keys.

## Your model servers as coding agents

- **Settings → Agents → Model servers** lists your OpenAI-compatible servers (`talpyDen.modelServers`: a name and an address each). A server's key is kept only in your desktop keyring (the Secret Service, through `secret-tool`), under the attributes `service=talpy-den` and `server=<the sha256 of its address>`. It is never written to a settings file, a log or a page.
- **New chat** offers each server as *<name> (OpenCode)* on every machine where OpenCode is installed: your own `opencode` or Talpy Den's copy. As the chat starts, it uses your own if that's version 2.5.1 or later (before 3.0), otherwise Talpy Den's copy (see "Which OpenCode" and "Install OpenCode" below). Plain *OpenCode* in New chat is always your own OpenCode: Talpy Den's copy is used only for your servers.
- When one of these chats starts, Talpy Den does the following:
  1. It reads the key from the keyring and asks the server for its models (`GET <address>/models`, with the key).
  2. It writes OpenCode a settings file for this start, with no key in it. Its name ends in a tag made at random for the start:
     - On this computer: `$XDG_STATE_HOME/talpy-den/agents/opencode-<id>-<tag>.json` (0600, in a folder only you can read).
     - On an SSH host or in a container: `~/.cache/talpy-den/opencode-<id>-<tag>.json`. Talpy Den's helper there writes it from its input (0600). It refuses a `~/.cache/talpy-den` that is a link or isn't yours alone.
  3. It starts `opencode acp` with `OPENCODE_CONFIG` set to that file, and with a project's own OpenCode config turned off (see below). The key goes in `TALPY_DEN_KEY_<TAG>`, a variable named for this start alone, in the agent's own environment only. For a host or a container, the key travels on the input of the ssh (or `exec`) line, never on a command line. The helper there exports it for the agent's process alone.
  4. Once the chat starts, it sets the chat's model to the server's first model through OpenCode's `model` option.
  5. When the agent ends, its settings file is removed: here by Talpy Den, on a host or in a container by Talpy Den's helper there (from `~/.cache/talpy-den` only while that's still a folder of yours, not a link). After a crash a settings file can stay until the server is removed (here) or removed by hand (on a host); it never holds the key.

The settings file looks like this:

```json
{
  "$schema": "https://opencode.ai/config.json",
  "enabled_providers": ["talpy-<id>"],
  "provider": {
    "talpy-<id>": {
      "npm": "@ai-sdk/openai-compatible",
      "name": "<name>",
      "options": { "baseURL": "<address>", "apiKey": "{env:TALPY_DEN_KEY_<TAG>}" },
      "models": { "<model>": { "name": "<model>" } }
    }
  },
  "model": "talpy-<id>/<model>",
  "small_model": "talpy-<id>/<model>"
}
```

- `enabled_providers` keeps OpenCode to your server alone, and `small_model` has it title chats with the server's model too, so a chat never falls back to another provider (and another key) of your global OpenCode config.
- Your global OpenCode config (`~/.config/opencode`) still applies to these chats, whether your own OpenCode or Talpy Den's copy runs them. If it has its own `enabled_providers` list, OpenCode keeps to that list over this file's, so a list without `talpy-<id>` stops your server's chats. Add `talpy-<id>` to it, or remove the list. `<id>` is the sha256 of the server's address with no trailing `/` (for example `printf %s https://example.org/v1 | sha256sum`).
- OpenCode fills in `{env:…}` and `{file:…}` anywhere in this file before it reads it, and has no way to escape them. So every `{` and `}` Talpy Den writes in a name, an address or a model is written as JSON's `\u007b` and `\u007d`, which OpenCode reads back as `{` and `}` and never fills in. The only one it fills in is the key's variable.
- A model whose name contains `{` or `}` isn't offered at all, since OpenCode could read it as a placeholder for a file or a variable. Settings → Agents says how many of a server's models that leaves out.

### A project's own OpenCode config

A project's own OpenCode config (its `opencode.json`, its `.opencode` folder and the plugins in it) applies in your own OpenCode, not in your model servers' chats. Those run with `OPENCODE_DISABLE_PROJECT_CONFIG=1` and `OPENCODE_CONFIG_PROJECT_DISABLE=1`, so a folder you open, such as a repository you cloned, can't point your server's provider elsewhere, add a provider that uses the key, or load a plugin that reads it. OpenCode sends the key only to the server's address. The commands the agent runs for you inherit its environment, so they can see the key.

- OpenCode 2.5.1 reads `OPENCODE_CONFIG_PROJECT_DISABLE`, then `OPENCODE_DISABLE_PROJECT_CONFIG` when the first isn't set (`packages/cli/src/server-process.ts`). Talpy Den sets both, so neither can turn it back on from your own environment.
- With it off, OpenCode looks for no project folder (`packages/core/src/config/discovery.ts`): no project `opencode.json`, `.opencode`, `.agents` or `.claude` folder is read. Its plugins come only from the config folders it found (`packages/core/src/config/plugin/source.ts`), so a project's plugins aren't loaded either.
- A project's instructions, such as its `AGENTS.md`, aren't config: OpenCode still reads them.

### Which OpenCode

Your own OpenCode runs your model servers' chats only at version 2.5.1 or later, before 3.0. Older versions don't read the variables above: OpenCode 1.0.0 and 1.1.1 read neither, so with one of those a project's `opencode.json` could point the server's provider elsewhere. 2.5.1 is the version whose config loading, project discovery, plugin sources and substitution were read for this page; a later range is allowed only once that version's source has been read too.

- **When the version is read:** as a server's chat starts on a machine, after its command was allowed, beside the request for the server's models, and never while New chat or Settings → Agents looks for agents (a program found outside the agents' folders may not be OpenCode before you say yes to it). Here Talpy Den runs `<your opencode> --version` without a shell, for 5 seconds at most, in its state folder, in the environment an agent gets (none of Talpy Den's or VS Code's own variables), with a project's config turned off and colour off (`NO_COLOR=1`, `FORCE_COLOR` unset: OpenCode 2.5.1 prints `opencode v2.5.1`, coloured where `FORCE_COLOR` asks). On a host or in a container its helper does the same there (`remote.py --agent-version`), in your home folder there, for 5 seconds at most where the `timeout` command is there: one call, beside the model list, that also says whether Talpy Den's copy is there.
- **What's kept:** the answer, for that file as it was (its time, size and inode; for a link, such as npm's or bun's `opencode`, those of the program it points to), while Talpy Den runs. A file that changes is asked again. A wrapper script is stamped as itself, so a change only to the program it runs is seen once the script changes, after **Refresh** in Settings → Agents, or when Talpy Den restarts. An answer that isn't a version (nothing, another program's words, no answer in time) counts as unknown and is asked again at the next start.
- **New chat** doesn't hold a refusal against a server: it offers the server wherever your own OpenCode is found, and the next start checks the version again (an updated OpenCode is seen then).
- **Otherwise:** the chat uses Talpy Den's copy on that machine. Without one, it doesn't start, and says so: "Your OpenCode on lab is 1.0.12. Your model servers' chats need OpenCode 2.5.1 or later, before 3.0. Update it, or install Talpy Den's copy in the app's Settings → Agents." For a version of 3.0 or later it says "Use a version before 3.0" instead of "Update it".
- **Settings → Agents** says which one a server's chat uses on the machine shown, and why, once a chat's start there has read the version. For example: "Uses Talpy Den's copy on this computer: your OpenCode 1.1.1 is older than 2.5.1." It offers **Install OpenCode…** when your own can't be used and there's no copy. **Refresh** forgets what was read there, so the next start reads it again.

### How OpenCode finds that file

These findings come from OpenCode 2.5.1's source (github.com/anomalyco/opencode, tag `v2.5.1`, MIT).

- **Where the variable is read.** OpenCode reads `OPENCODE_CONFIG` (beside `OPENCODE_CONFIG_CONTENT`) when it starts: `packages/cli/src/server-process.ts`, lines 132–133.
- **How the path is resolved.** It is resolved with `path.resolve` (`packages/core/src/config/discovery.ts`, line 160). A `~` is not expanded, so on this computer Talpy Den passes a full path. On a host, the helper's command line expands `$HOME`.
- **Where it ranks.** `packages/core/src/config.ts` loads settings in this order: managed policies, then the global config (`~/.config/opencode`), then `OPENCODE_CONFIG`, then the project's own `opencode.json`. `OPENCODE_CONFIG_CONTENT` and managed settings come above all of them.
  - A project's `opencode.json` would therefore rank above Talpy Den's file. Server chats turn project config off (above), and Talpy Den also sets the chat's model over ACP once the chat starts.
  - Talpy Den never writes into a project folder or into `~/.config/opencode`.
- **How the key is filled in.** In the file's text, before it's read as JSON, each `{env:NAME}` is replaced by that environment variable and each `{file:PATH}` by that file's text (`packages/core/src/config/variable.ts`: the patterns `\{env:([^}]+)\}` and `\{file:[^}]+\}`, a leading `~/` from the home folder). The values it reads are then used as they are: OpenCode's provider code (`packages/core/src/provider.ts`, `aisdk.ts`) fills nothing in.
- **What `opencode acp` starts.** It runs `opencode serve --stdio --port 0` with the same environment (`packages/cli/src/commands/handlers/acp.ts`, `services/standalone.ts`). That is OpenCode's own server, on a loopback port of its own with a random password. The key is in that process's environment too, and in the environment of the tools OpenCode runs.
- **What the docs say.** OpenCode's v1 documentation says the same: "Custom config (`OPENCODE_CONFIG` env var) … loaded between global and project configs" (`services/site/src/docs/v1/content/config.mdx`). The current page at opencode.ai/docs/config doesn't mention the variable.

## Install OpenCode

**Settings → Agents → Model servers → OpenCode** shows OpenCode on the machine picked under Agents: your own, Talpy Den's copy, or **Install OpenCode…** (also when your own is of a version your servers' chats can't use). Nothing is downloaded until you confirm.

- **What it downloads:** the build that Talpy Den's snapshot of the ACP registry names for the machine. For OpenCode 2.5.1 that is `opencode-linux-x64`, `-arm64`, `-x64-musl` or `-arm64-musl` `.tar.gz`, from the GitHub release.
  - The machine's platform comes from `uname -m`, plus musl or glibc.
- **How it downloads:** one HTTPS GET.
  - Redirects are followed only to `github.com`, `objects.githubusercontent.com` and `release-assets.githubusercontent.com` (where GitHub serves release files), at most 5 times, never to another port or address with a user name in it.
  - The download is capped at 512 MiB and 30 minutes in all, and stops after 60 seconds without data.
- **Where it goes first:** `$XDG_CACHE_HOME/talpy-den/downloads/` (0700, the file 0600).
  - Its sha256 is checked against the snapshot's. One that doesn't match is deleted, and Talpy Den says "The download didn't match its checksum."
  - The download is removed once it's unpacked, or as soon as anything fails.
- **Where it's unpacked:** `~/.local/share/talpy-den/agents/opencode/<version>/` (folders 0700).
  - Only regular files and folders with relative paths are taken. Links, devices, FIFOs, absolute paths and `..` are refused, and so are more than 1,000 entries or more than 2 GiB unpacked.
  - On a host or in a container, the archive is checked on this computer first. It is then sent on the input of Talpy Den's helper there (`remote.py --agent-install`), which unpacks it with `tar` into a new folder and moves that into place. Each folder on the way must be yours and not a link.
- **What's logged:** only that OpenCode was installed, and on which machine.

## Keys of servers no longer listed

- **When the keyring is checked:** when Settings → Agents loads, and after a server is added, changed or removed.
  - Talpy Den asks the keyring which `service=talpy-den` items it holds. Through `gdbus`, it reads their attributes only, never a key, and unlocks nothing.
  - It then counts the keys whose server is listed neither in Talpy Den's settings nor in VS Code's user settings.
- **What you see:** the page says how many there are. **Delete keys…** deletes them after you confirm.
- **Why they aren't deleted automatically:**
  - A settings file Talpy Den can't read looks like one with no servers.
  - VS Code's settings may list a server whose key is kept here.
- **When nothing is counted:** while the keyring is locked, when `talpyDen.modelServers` has entries that aren't servers, or when VS Code's settings can't be read.
- **Removing a server** deletes its key and its OpenCode settings files on this computer. A settings file on a host or in a container is removed when its agent ends.

## Goose with a local Ollama

When Goose is found on this computer and Ollama answers at its address (`talpyDen.localModels`), New chat offers Goose with each Ollama model, up to 20: *Goose · <model> (Ollama)*. Goose then starts with `GOOSE_PROVIDER=ollama`, `GOOSE_MODEL=<model>` and `OLLAMA_HOST=<Ollama's address>`, and with no other variable of Talpy Den's.

## Agent processes

An agent on this computer runs in a process group of its own. Stop, Quit and the end of Talpy Den's core signal the whole group, so a program the agent started in that group (such as one npx or uvx runs) ends with it. A program that leaves the group isn't reached this way. An agent on a host or in a container ends when its line's input ends, and what it started there ends as that agent ends it.
