# Agents: your model servers and OpenCode

How Talpy Den runs your own model servers as coding agents, installs OpenCode for them, and handles their keys.

## Your model servers as coding agents

- **Settings → Agents → Model servers** lists your OpenAI-compatible servers (`talpyDen.modelServers`: a name and an address each). A server's key is kept only in your desktop keyring (the Secret Service, through `secret-tool`), under the attributes `service=talpy-den` and `server=<the sha256 of its address>`. It is never written to a settings file, a log or a page.
- **New chat** offers each server as *<name> (OpenCode)* on every machine where OpenCode is installed. It uses your own `opencode` if it finds one, otherwise Talpy Den's copy (see below). Plain *OpenCode* in New chat is always your own OpenCode: Talpy Den's copy is used only for your servers.
- When one of these chats starts, Talpy Den does the following:
  1. It reads the key from the keyring and asks the server for its models (`GET <address>/models`, with the key).
  2. It writes OpenCode a settings file of its own, with no key in it:
     - On this computer: `$XDG_STATE_HOME/talpy-den/agents/opencode-<id>.json` (0600, in a folder only you can read).
     - On an SSH host or in a container: `~/.cache/talpy-den/opencode-<id>.json`. Talpy Den's helper there writes it from its input (0600). It refuses a `~/.cache/talpy-den` that is a link or isn't yours alone.
  3. It starts `opencode acp` with `OPENCODE_CONFIG` set to that file. The key goes in `TALPY_DEN_MODEL_KEY`, in the agent's own environment only. For a host or a container, the key travels on the input of the ssh (or `exec`) line, never on a command line. The helper there exports it for the agent's process alone.
  4. Once the chat starts, it sets the chat's model to the server's first model through OpenCode's `model` option.

The settings file looks like this:

```json
{
  "$schema": "https://opencode.ai/config.json",
  "provider": {
    "talpy-<id>": {
      "npm": "@ai-sdk/openai-compatible",
      "name": "<name>",
      "options": { "baseURL": "<address>", "apiKey": "{env:TALPY_DEN_MODEL_KEY}" },
      "models": { "<model>": { "name": "<model>" } }
    }
  },
  "model": "talpy-<id>/<model>"
}
```

### How OpenCode finds that file

These findings come from OpenCode 2.5.1's source (github.com/anomalyco/opencode, tag `v2.5.1`, MIT). OpenCode itself was not downloaded or run to check them.

- **Where the variable is read.** OpenCode reads `OPENCODE_CONFIG` (beside `OPENCODE_CONFIG_CONTENT`) when it starts: `packages/cli/src/server-process.ts`, lines 132–133.
- **How the path is resolved.** It is resolved with `path.resolve` (`packages/core/src/config/discovery.ts`, line 160). A `~` is not expanded, so on this computer Talpy Den passes a full path. On a host, the helper's command line expands `$HOME`.
- **Where it ranks.** `packages/core/src/config.ts` loads settings in this order: managed policies, then the global config (`~/.config/opencode`), then `OPENCODE_CONFIG`, then the project's own `opencode.json`. `OPENCODE_CONFIG_CONTENT` and managed settings come above all of them.
  - A project's `opencode.json` can therefore set another model or provider over Talpy Den's file. This is why Talpy Den also sets the chat's model over ACP once the chat starts.
  - Talpy Den never writes into a project folder or into `~/.config/opencode`.
- **How the key is filled in.** `{env:NAME}` in a value is replaced by that environment variable (`packages/core/src/config/variable.ts`).
- **What `opencode acp` starts.** It runs `opencode serve --stdio --port 0` with the same environment (`packages/cli/src/commands/handlers/acp.ts`, `services/standalone.ts`). That is OpenCode's own server, on a loopback port of its own with a random password. The key is in that process's environment too, and in the environment of the tools OpenCode runs.
- **What the docs say.** OpenCode's v1 documentation says the same: "Custom config (`OPENCODE_CONFIG` env var) … loaded between global and project configs" (`services/site/src/docs/v1/content/config.mdx`). The current page at opencode.ai/docs/config doesn't mention the variable.

## Install OpenCode

**Settings → Agents → Model servers → OpenCode** shows OpenCode on the machine picked under Agents: your own, Talpy Den's copy, or **Install OpenCode…**. Nothing is downloaded until you confirm.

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
- **Removing a server** deletes its key and its OpenCode settings file on this computer. A settings file on a host or in a container stays in its `~/.cache/talpy-den`. It holds the server's address and model names, never its key.

## Goose with a local Ollama

When Goose is found on this computer and Ollama answers at its address (`talpyDen.localModels`), New chat offers Goose with each Ollama model, up to 20: *Goose · <model> (Ollama)*. Goose then starts with `GOOSE_PROVIDER=ollama`, `GOOSE_MODEL=<model>` and `OLLAMA_HOST=<Ollama's address>`, and with no other variable of Talpy Den's.

## Agent processes

An agent on this computer runs in a process group of its own. Stop, Quit and the end of Talpy Den's core signal the whole group, so a program the agent started (such as one npx or uvx runs) ends with it.
