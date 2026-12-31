# Install context-mode v2 on Gemini CLI

## Install

```sh
gemini extensions install https://github.com/mksglu/context-mode
```

Update:

```sh
gemini extensions update context-mode
```

Check: `context-mode doctor`

Gemini CLI asks you to confirm the install, and `gemini extensions update` asks the same question (`Do you want to continue? [Y/n]`). Answer `Y`. Restart Gemini CLI after the install and after each update.

`npm i -g context-mode` also gives the `context-mode` command for doctor.

Setup is the fallback and the repair for what the native step cannot do:

```sh
context-mode setup --agents gemini
```

With no terminal (a script or CI), add `--yes`: `context-mode setup --yes --agents gemini`. Without it, setup stops with exit 2.

To do the setup step by hand, run `context-mode setup --print gemini` and follow what it prints.

## What setup changes

- Runs `gemini extensions link` on the installed package folder, with `--consent`. It uses `link`, because `install` on a folder hangs on a trust prompt (D-INST-1).
- The extension brings the MCP server, the hooks (`hooks/hooks.json`: BeforeAgent, BeforeTool, AfterTool, PreCompress) and the skills `/ctx-doctor`, `/ctx-stats` and `/ctx-upgrade`.
- Removes old context-mode hook commands from `~/.gemini/settings.json`.
- Effect: the call runs, then a large result is replaced by a short selection that names `ctx_search` (replace). Gemini AfterTool `decision: deny` carries the selection (D-HA-GEMINI-REPLACE-1).
- A shell read of one large file (`cat big.log`) does not run: BeforeTool `decision: deny` names `mcp_context-mode_ctx_execute` instead (D-HA-GEMINI-DUMP-1). The replace hint adds the prompt words the output holds, so its `ctx_search` call returns the line you asked for (D-HA-GEMINI-HINT-1).
- Backs up each file first. A failed step is rolled back byte for byte.
- Never edits `CLAUDE.md`, `AGENTS.md` or other instruction files.

## Verify

```sh
context-mode doctor --agents gemini
GEMINI_CLI_TRUST_WORKSPACE=true gemini mcp list
```

`gemini mcp list` does not ask about trust, so in an untrusted folder it shows `Disabled`. The variable above checks the server without that step. `context-mode` must show Connected. Then run `/ctx-doctor` in Gemini CLI.

## Remove

```sh
gemini extensions uninstall context-mode
```

`gemini extensions uninstall` removes the extension. If you also ran setup, undo it first:

```sh
context-mode setup --remove --agents gemini
```

It puts each touched file back. To remove the package too, see [Uninstall](./README.md#uninstall).

## Known limits

- Another program can have the name `gemini`: a PyPI package installs one too. Setup passes over a Python `gemini` on PATH and takes the next one. With no other, it says SKIPPED and names the file (D-1675-GEMINI-PYTHON-1).
- `gemini extensions update context-mode` updates a git-route install. A linked install updates when you run `npm i -g context-mode` again.
- `hooks/hooks.json` has no SessionStart (D-FU-GCH-1). Gemini gets no resume hint: it replays the history of a resumed session itself, and a new session has nothing to resume (D-1670-RESUME-ROWS-1).
- No logged-in Gemini session loaded the hooks in any run. A real `gemini -p` (0.66.0) against a local fake API, with the built extension linked into a temp HOME, ran the BeforeTool hook: `cat big.log` (208 KB) was blocked and the model saw the `ctx_execute` redirect (`tests/e2e/gemini-fire.test.mjs`).
- Gemini installs the extension but runs none of its hooks when: `hooksConfig.enabled` is `false` in the system, workspace or user `settings.json`; the context-mode hook command is listed in `hooksConfig.disabled`; `admin.extensions.enabled` is `false`; or the extension is off for the workspace scope (`gemini extensions list` shows `Enabled (Workspace): false`). Setup and doctor read these and FAIL with a one-line fix. They never edit your settings. For the workspace scope run `gemini extensions enable context-mode --scope workspace` (D-NI-GEMINI-GATE-1).
- Gemini CLI runs extension hooks from 0.21.0 on, and the setting that turns them on follows its version: 0.21-0.23 need `tools.enableHooks: true`, 0.24-0.25 need `hooks.enabled: true`, 0.26-0.27 need `tools.enableHooks` not `false`, and 0.28.0 and later read `hooksConfig.enabled` only. Setup and doctor read the version from the installed `@google/gemini-cli` package and name the update or the setting for it (D-1539-GEMINI-HOOK-KEYS-1).

## Report a problem

Run `context-mode doctor --agents gemini`. A failed check prints a `gh issue create` command and a report file under `~/.context-mode/reports/`. Open the [v2 bug form](https://github.com/mksglu/context-mode/issues/new?template=bug.yml) and paste the report.

## Verified

Tested on macOS (arm64), Node 26, a clean temporary HOME, the npm-packed build of commit 5c41eb61.

| Command | Gemini CLI version | Date | Result |
|---|---|---|---|
| `context-mode setup --yes --agents gemini` | 0.65.0 | 2026-10-23 | Pass: `~/.gemini/extensions/context-mode/` (link), `extension-enablement.json` written |
| `context-mode setup --yes --agents gemini` (second run) | 0.65.0 | 2026-10-23 | Pass |
| `context-mode doctor --agents gemini` | 0.65.0 | 2026-10-23 | Pass |
| `context-mode setup --remove --yes` | 0.65.0 | 2026-10-23 | Pass: files restored (`Restored N file(s).`) |

Not run: a live, logged-in Gemini CLI session that fires the hooks. Windows commands. Evidence: [CLI report](https://github.com/mksglu/context-mode/blob/274600e2ffab843e89c1dfa09b0d649e650c962f/docs/v2/CLI-REPORT.md), [engine tests](../../tests/0019-setup-engine.test.mjs), [DEVIATIONS](../architecture/modules/DEVIATIONS.md).

Earlier git-route run, commit 05e97724, Gemini CLI 0.65.0, 2026-10-22: `gemini extensions install https://github.com/mksglu/context-mode --consent` Pass; `GEMINI_CLI_TRUST_WORKSPACE=true gemini mcp list` Pass: Connected; `tools/list` over stdio Pass: 9 tools. `gemini extensions update` and `uninstall` were not run.
