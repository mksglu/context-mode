# Install context-mode v2 on Copilot CLI

## Install

```sh
npm i -g context-mode
context-mode setup --agents copilot-cli
```

Update:

```sh
context-mode upgrade
```

Check: `context-mode doctor`

Copilot CLI has no install command of its own that takes the package, so setup is the install path here. `npm i -g context-mode` also gives the `context-mode` command for doctor.

With no terminal (a script or CI), add `--yes`: `context-mode setup --yes --agents copilot-cli`. Without it, setup stops with exit 2.

Restart Copilot CLI after setup.

To do the setup step by hand, run `context-mode setup --print copilot-cli` and follow what it prints.

## What setup changes

- Runs `copilot mcp add context-mode`, which writes `~/.copilot/mcp-config.json`.
- Writes the hooks to `~/.copilot/hooks/context-mode.json`, or `$COPILOT_HOME/hooks/context-mode.json` when COPILOT_HOME is set (sessionStart, userPromptSubmitted, preToolUse, postToolUse).
- Writes the skills `/ctx-doctor`, `/ctx-stats` and `/ctx-upgrade` to `~/.copilot/skills/<name>/SKILL.md` (`$COPILOT_HOME/skills/<name>/SKILL.md` when COPILOT_HOME is set).
- Effect: the call runs, then a large result is replaced by a short selection that names `ctx_search` (replace). postToolUse returns `modifiedResult` (D-HA-COPILOT-REPLACE-1).
- If `~/.copilot/settings.json` lists a context-mode hook in `disabledHooks`, removes that key (asks `copilot --server --stdio` `hooks.discover`); other keys stay. It never changes `disableAllHooks`.
- Backs up each file first. A failed step is rolled back byte for byte.
- Never edits `CLAUDE.md`, `AGENTS.md` or other instruction files.

## Verify

```sh
context-mode doctor --agents copilot-cli
copilot mcp list
```

`context-mode` must be listed. Then run `/ctx-doctor` in Copilot CLI.

## Remove

```sh
context-mode setup --remove --agents copilot-cli
```

It puts each touched file back. To remove the package too, see [Uninstall](./README.md#uninstall).

## Known limits

- `disableAllHooks: true` in `~/.copilot/settings.json` turns off every hook. Setup does not change it; setup and doctor FAIL and name it. Set it to false.
- Doctor check `hook-enabled` needs `copilot` on PATH. Without it, or with a copilot that gives no hook list, the check is a WARN.
- The plugin route (`copilot plugin marketplace add mksglu/context-mode`, then `copilot plugin install context-mode@context-mode`) runs the server and the hooks as copilot-cli from the release after 2.2.24 (D-1646-COPILOT-MARKET-1); 2.2.24 and older run it as claude-code. It does not write the skills or clear `disabledHooks`; setup does. `context-mode doctor` and `ctx_doctor` D3 read that install's own `.github/plugin/plugin.json` and `hooks.json` when Copilot lists it enabled, and `ctx_upgrade` names its update: `copilot plugin marketplace update context-mode && copilot plugin update context-mode@context-mode` (D-1664-COPILOT-MARKET-D3-1). `npm i -g context-mode` with setup adds a second, standalone install next to it.
- The shipped `hooks/copilot-cli.json` is a template: the writer fills the path; do not copy hooks/copilot-cli.json by hand.

## Report a problem

Run `context-mode doctor --agents copilot-cli`. A failed check prints a `gh issue create` command and a report file under `~/.context-mode/reports/`. Open the [v2 bug form](https://github.com/mksglu/context-mode/issues/new?template=bug.yml) and paste the report.

## Verified

Tested on macOS (arm64), Node 26, a clean temporary HOME, the npm-packed build of commit 5c41eb61.

| Command | Copilot CLI version | Date | Result |
|---|---|---|---|
| `context-mode setup --yes --agents copilot-cli` | 1.0.103 | 2026-10-23 | Pass: `~/.copilot/mcp-config.json` written |
| `context-mode setup --yes --agents copilot-cli` (second run) | 1.0.103 | 2026-10-23 | Pass |
| `context-mode doctor --agents copilot-cli` | 1.0.103 | 2026-10-23 | Pass |
| `context-mode setup --remove --yes` | 1.0.103 | 2026-10-23 | Pass: files restored (`Restored N file(s).`) |

Not run: a live, logged-in Copilot CLI session that fires the hooks. Windows commands. Evidence: [CLI report](https://github.com/mksglu/context-mode/blob/274600e2ffab843e89c1dfa09b0d649e650c962f/docs/v2/CLI-REPORT.md), [engine tests](../../tests/0019-setup-engine.test.mjs), [DEVIATIONS](../architecture/modules/DEVIATIONS.md).
