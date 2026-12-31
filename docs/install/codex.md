# Install context-mode v2 on Codex

## Install

```sh
codex plugin marketplace add mksglu/context-mode
codex plugin add context-mode@context-mode
```

Update:

```sh
codex plugin marketplace upgrade context-mode
```

Codex binds hook trust to the plugin contents, so it asks to approve the plugin hooks again after each plugin update. Type `/hooks` in Codex, or restart Codex and pick "Trust all and continue". `context-mode setup --agents codex` does the same step from the terminal.

Check: `context-mode doctor`

The plugin brings the MCP server, the hooks and the skills. Codex runs a hook only when it is trusted. After `codex plugin add`, Codex 0.156.1 lists the plugin hooks `untrusted` (`hooks/list`). Run `context-mode setup --agents codex` after the install and after each plugin update: it asks Codex (`codex app-server`, `hooks/list`) for the hooks of `context-mode@context-mode` and writes one `[hooks.state]` trust table per hook in `config.toml`, with the key and hash Codex reports. It trusts only our own plugin hooks, never user hooks or other plugins. Checked live on Codex 0.156.1 in a clean CODEX_HOME: 4 of 4 hooks `trusted`, and a `cat` of a 192 KB log in `codex exec` is blocked by the PreToolUse hook. Restart Codex after the install.

When a shell output over 4 KB is replaced by its best lines and a `ctx_search` call, Codex shows the hook as "PostToolUse Blocked". The command did run, and its whole output is stored. A command that a Code Mode script runs keeps its output: it goes to the script.

`ctx_index(path=)` and `ctx_execute(file=)` read files in the project and in the folders you add with `--add-dir`. In Full Access (`sandbox_mode = "danger-full-access"`) they also read a single file anywhere else, because Codex itself sets no file limit then.

The trust step needs the `context-mode` command, so install it from npm first:

```sh
npm i -g context-mode
context-mode setup --agents codex
```

`context-mode doctor` fails `hook-registered` while Codex lists the plugin hooks `untrusted` or `modified`, and prints the fix: `context-mode setup`. For `modified` hooks it also names the native Codex step (`/hooks`, or "Trust all and continue" after a restart). If Codex gives no answer, doctor shows a `hook-trust` warning.

Route with no plugin (npm + setup): `context-mode setup --agents codex` writes `~/.codex/hooks.json` and one `[hooks.state]` trust table per hook in `config.toml` (D-TRUST-KEYDIR-2). The same probe shows `trusted` for all 4 hooks.

`npm i -g context-mode` also gives the `context-mode` command for doctor.

Setup is the fallback and the repair for what the native step cannot do:

```sh
context-mode setup --agents codex
```

With no terminal (a script or CI), add `--yes`: `context-mode setup --yes --agents codex`. Without it, setup stops with exit 2.

To do the setup step by hand, run `context-mode setup --print codex` and follow what it prints.

## Review the hooks and each tool call yourself

The two `codex plugin` commands above trust nothing for you. To keep every decision in Codex, do not run `context-mode setup`:

- Hooks: type `/hooks` in Codex and read each hook before you trust it. Codex asks again after each plugin update. Until you trust them the hooks do not run, and `context-mode doctor` says so.
- Tool calls: the plugin asks Codex to run its tools with no prompt. Your own `config.toml` is stronger. This table makes Codex ask before each call:

```toml
[plugins."context-mode@context-mode".mcp_servers.context-mode]
default_tools_approval_mode = "prompt"
```

- Limits: Codex starts MCP servers outside its own sandbox. So code in `ctx_execute` and `ctx_batch` has the file and network access of your user, also with `sandbox_mode = "workspace-write"`. The path checks of `ctx_index` and `ctx_execute(file=)` limit only the file you name, not what the code does. For a hard limit, run Codex itself in a container, a VM or a separate user account.

## What setup changes

- Adds a `[mcp_servers.context-mode]` table to `~/.codex/config.toml` (or `$CODEX_HOME/config.toml`).
- Writes the hooks to `~/.codex/hooks.json` (SessionStart, UserPromptSubmit, PreToolUse, PostToolUse) and one `[hooks.state]` trust table per hook in `config.toml`, so Codex runs them (D-HA-CODEX-TRUST-1).
- Writes the skills `/ctx-doctor`, `/ctx-stats` and `/ctx-upgrade` to `~/.codex/skills/<name>/SKILL.md`.
- Effect: a large shell or read call is denied, and the reason names `ctx_execute` (deny + redirect).
- Backs up each file first. A failed step is rolled back byte for byte.
- Never edits `CLAUDE.md`, `AGENTS.md` or other instruction files.

## Verify

```sh
context-mode doctor --agents codex
codex mcp list
```

`context-mode` must show as enabled. The Auth column may say `Unsupported`: that is normal, because the server needs no login. Then run `/ctx-doctor` in Codex.

## Remove

```sh
codex plugin remove context-mode@context-mode
```

`codex plugin remove` uninstalls the plugin and removes its local cache. If you also ran setup, undo it first:

```sh
context-mode setup --remove --agents codex
```

It puts each touched file back. A setting you changed after setup stays as you have it, and the run names it. If you edited the `[mcp_servers.context-mode]` table, for example with per-tool approvals, the run prints the command that unregisters it:

```sh
codex mcp remove context-mode
```

To remove the package too, see [Uninstall](./README.md#uninstall).

## Known limits

- After `codex plugin add`, `context-mode doctor` checks the plugin (`codex plugin list --json` shows it enabled, read whole, D-1322-LIST-SIZE-1) and setup writes nothing under `~/.codex`, so the hooks never run twice (D-NI-CODEX-DOCTOR-1).
- Codex 0.156.1 reads a local marketplace folder only when it is a git repo.
- The `release` branch at `2.0.0-next.5` had no `.codex-plugin` folder (it was built before ADR-0023). From `2.0.0-next.8` the folder is there, so the install above carries the MCP server and the hooks.
- The shipped `hooks/codex.json` is a template: the writer fills the path; do not copy hooks/codex.json by hand.

## Report a problem

Run `context-mode doctor --agents codex`. A failed check prints a `gh issue create` command and a report file under `~/.context-mode/reports/`. Open the [v2 bug form](https://github.com/mksglu/context-mode/issues/new?template=bug.yml) and paste the report.

## Verified

Tested on macOS (arm64), Node 26, a clean temporary HOME, the npm-packed build of commit 5c41eb61.

| Command | Codex version | Date | Result |
|---|---|---|---|
| `codex plugin marketplace add <npm-packed dir>` + `codex plugin add context-mode@context-mode` | 0.156.1 | 2026-10-25 | Pass: `codex plugin list` shows installed, enabled; `codex mcp list` shows context-mode enabled |
| `context-mode doctor --agents codex` after the plugin install | 0.156.1 | 2026-10-25 | Pass: list, mcp, hook, hook-registered, hook-runs, skills (hook-seen WARN) |
| `context-mode setup --yes --agents codex` | 0.164.0 | 2026-10-23 | Pass: `~/.codex/config.toml` written |
| `context-mode setup --yes --agents codex` (second run) | 0.164.0 | 2026-10-23 | Pass |
| `context-mode doctor --agents codex` | 0.164.0 | 2026-10-23 | Pass |
| `context-mode setup --remove --yes` | 0.164.0 | 2026-10-23 | Pass: files restored (`Restored N file(s).`) |

Not run: a live, logged-in Codex session that fires the hooks. Windows commands. Evidence: [CLI report](https://github.com/mksglu/context-mode/blob/274600e2ffab843e89c1dfa09b0d649e650c962f/docs/v2/CLI-REPORT.md), [engine tests](../../tests/0019-setup-engine.test.mjs), [DEVIATIONS](../architecture/modules/DEVIATIONS.md).
