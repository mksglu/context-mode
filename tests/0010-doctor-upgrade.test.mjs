// tests/0010-doctor-upgrade.test.mjs
// Area: ADR-0010 (ctx_doctor, ctx_upgrade), PRD-v2 section 13, TECH-SPEC GP11.
// One file per ADR area (ADR-0024). A new doctor or upgrade test goes into the describe block of its section.
import { after, before, describe, test } from "node:test";
import { CONC } from "./_lib/concurrency.mjs";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync, existsSync, chmodSync, readdirSync, renameSync, symlinkSync, unlinkSync, readlinkSync, cpSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import path, { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { execFile, execFileSync, spawnSync } from "node:child_process";
import { promisify } from "node:util";
import { createHash } from "node:crypto";
import { pathToFileURL } from "node:url";
import { createServer } from "node:http";
import { unsupportedHostOf, unsupportedHostByName } from "../src/core/ops/unsupported-host.ts";
import { buildIssueBody, environmentLine, issueTitle, runtimeInfo, summaryOf } from "../src/core/ops/doctor-issue.ts";
import { checkDoubleFire, checkHostConfig, checkV1Leftovers, composeMatcher } from "../src/core/ops/doctor-config.ts";
import { bundleDirOf, ownBundleDir } from "../src/core/ops/bundle-dir.ts";
import { hostUpdateCommand } from "../src/core/project/config-dir.ts";
import { openReadOnlyHandle } from "../src/core/store/open-read.ts";
import { nodeLaunch } from "../src/core/sandbox/host-node.ts";
import { getAdapter, ADAPTERS } from "../src/adapters/table.ts";
import { checkIntegrity } from "../src/core/ops/integrity.ts";
import { checkDb, checkIndex } from "../src/core/ops/doctor-db.ts";
import { openDb, closeDb } from "../src/core/store/db.ts";
import * as C from "../src/core/contracts/constants.ts";
import { SCHEMA_VERSION, TOOL_ORDER } from "../src/core/contracts/constants.ts";
import { bundleVersion, channelOf, fetchCause, checkMcp, checkMode, checkNode, checkProject, checkVersion, compareVersions, parseVersion } from "../src/core/ops/doctor-env.ts";
import { checkHookRoundTrip, codexHookJournaled, codexStopDetail, codexStopPayload, payloadFor } from "../src/core/ops/doctor-hook.ts";
import { DDL } from "../src/core/store/schema.ts";
import { healD8 } from "../src/core/ops/db-heal.ts";
import { buildAfterReply, markUpkeep } from "../src/core/store/deferred.ts";
import { writeOwnerPid } from "../src/core/store/owners.ts";
import { journalWriter } from "../src/core/journal/writer.ts";
import { ownJournal } from "../src/core/journal/own-call.ts";
import { ownCallRow } from "../src/core/journal/append.ts";
import { CtxError, formatError } from "../src/core/contracts/errors.ts";
import { buildReport } from "../src/core/ops/report.ts";
import { verifySums } from "../src/core/ops/verify-sums.ts";
import { ctxDoctor, d1UpdateCommand, runDoctorChecks } from "../src/core/tools/doctor.ts";
import { ctxUpgrade, runUpgrade } from "../src/core/tools/upgrade.ts";
import { resolvePluginRoot as resolvePluginRootOf } from "../src/core/ops/plugin-root.ts"; // ADR-0026 decision 8
import { detectV1 } from "../src/core/ops/detect-v1.ts";
import { buildRegistry, hookRunsCheck, runDoctor, runSetup } from "../src/setup/index.ts";
import { codexRunDirOf, codexSetupHomeOf } from "../src/core/project/config-dir.ts";
import { generateManifests } from "../build/manifests.ts";
import { fakeCodexBin, trustedToml } from "./_lib/codex-fake.mjs";
import { spawnBundle } from "../e2e/harness/mcp-client.mjs";

// D-WIN-RM-RETRY-1 (same rule as D-M3-F-9 and tests 0002, 0007, 0009): retry the temp cleanup, and on win32 only keep a
// folder that a child process still holds (EPERM) in the runner temp dir. Every other error still fails the test.
function rmTempDir(dir) {
  try {
    rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  } catch (err) {
    if (process.platform !== "win32" || err.code !== "EPERM") throw err;
  }
}

// D-ORPHAN-WAL-1 (tester, next.34): "With the main DB deliberately removed and WAL left, doctor just repeats 'run ctx_doctor'."
// A real context.db with one canary row still in its WAL; then only context.db goes away, -wal and -shm stay byte for byte.
async function seedOrphanWal(p) {
  const db = await openDb(p);
  db.raw.exec("PRAGMA wal_autocheckpoint = 0");
  db.raw.exec("CREATE TABLE canary(v TEXT)");
  db.raw.prepare("INSERT INTO canary VALUES (?)").run("REAL_WAL_CANARY value=614972");
  const main = readFileSync(p.dbPath);
  const wal = readFileSync(p.dbPath + "-wal");
  const shm = readFileSync(p.dbPath + "-shm");
  db.raw.close();
  for (const s of ["", "-wal", "-shm"]) rmSync(p.dbPath + s, { force: true });
  writeFileSync(p.dbPath + "-wal", wal);
  writeFileSync(p.dbPath + "-shm", shm);
  return { main, wal, shm };
}
const sha256 = (b) => createHash("sha256").update(b).digest("hex");

describe("ADR-0010 doctor D3, D4, D5b: host config, double fire, v1 leftovers", { concurrency: CONC }, () => {
  // Spec: docs/architecture/modules/07-tools-ops.md §5 D3, D4, D5b; DEVIATIONS D-M5-arch-3, D-M5-D2-1..4.


  function tmp(t) {
    const dir = realpathSync(mkdtempSync(path.join(tmpdir(), "cm-doctor-config-")));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    return dir;
  }
  const put = (file, value) => {
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, typeof value === "string" ? value : JSON.stringify(value), "utf8");
  };

  // A Codex install as ctx_upgrade + the release hook file would leave it.
  function codexInstall(home, opts = {}) {
    const codexDir = opts.codexDir ?? path.join(home, ".codex");
    const row = getAdapter("codex");
    const cmd = opts.cmd ?? "node /opt/cm/hook.mjs --agent codex";
    const hooks = {};
    for (const [canonical, native] of Object.entries(row.eventMap)) {
      const group = { hooks: [{ type: "command", command: cmd, timeout: opts.timeout ?? 5 }] };
      if (canonical === "PreToolUse" || canonical === "PostToolUse") group.matcher = opts.matcher ?? composeMatcher(row, canonical);
      hooks[native] = [group];
    }
    put(path.join(codexDir, "hooks.json"), { hooks });
    // JSON string escapes are TOML basic-string escapes: a Windows path keeps its backslashes (D-M3-F-9 rule).
    const serverArgs = JSON.stringify([path.join(path.dirname(process.argv[1] ?? ""), "server.mjs"), "--agent", "codex"]);
    put(path.join(codexDir, "config.toml"), `model = "o1"\n${opts.features ?? ""}\n[mcp_servers.context-mode]\ncommand = "node"\nargs = ${serverArgs}\nomit_tools_from = ["deferred"]\ndefault_tools_approval_mode = "approve"\n`);
    return row;
  }

  test("[M5] doctor-config/composeMatcher-is-buildMatcher-text", async () => {
    const { buildMatcher } = await import("../build/manifests.ts");
    for (const id of ["claude-code", "codex", "qwen", "zcode"]) {
      assert.equal(composeMatcher(getAdapter(id)), buildMatcher(getAdapter(id)));
    }
  });

  test("[M5] doctor-config/hook-matcher-valid-regex: composed matcher hits a real tool name (#1222)", () => {
    for (const id of ["claude-code", "codex", "qwen", "zcode"]) {
      const row = getAdapter(id);
      const re = new RegExp(composeMatcher(row));
      assert.ok(Object.values(row.nativeTools).flat().some((n) => re.test(n)) || re.test(row.toolNamePrefix + "ctx_execute"));
      assert.ok(re.test(row.toolNamePrefix + "ctx_search"));
    }
  });

  test("[M5] doctor-config/D3-codex-pass-no-features-hooks-key-means-true (#1152 #1153)", (t) => {
    const home = tmp(t);
    const row = codexInstall(home);
    const d3 = checkHostConfig(row, { HOME: home, USERPROFILE: home }, home);
    assert.equal(d3.status, "PASS", d3.detail);
  });

  test("[M5] doctor-config/D3-codex-features-hooks-false-fails-hook-entries", (t) => {
    const home = tmp(t);
    const row = codexInstall(home, { features: "[features]\nhooks = false\n" });
    const d3 = checkHostConfig(row, { HOME: home, USERPROFILE: home }, home);
    assert.equal(d3.status, "FAIL");
    assert.equal(d3.detail, "wrong: hook entries");
    assert.equal(d3.fixCommand, "run ctx_upgrade");
  });

  // D-C166-NATIVE-CWD-1 (tester report, Codex 0.166.0-alpha.5.1): the native route (`codex plugin add context-mode@context-mode`)
  // writes no mcp_servers entry and no hooks.json. Codex holds the entries in the plugin cache, <CODEX_HOME>/plugins/cache/
  // <marketplace>/context-mode/<version>/.codex-plugin/{mcp,hooks}.json, and the plugin switch in config.toml.
  function codexNative(home, opts = {}) {
    const codexDir = path.join(home, ".codex");
    const out = path.join(home, "release");
    generateManifests(out);
    const dir = path.join(codexDir, "plugins", "cache", "context-mode", "context-mode", "1.0.0");
    mkdirSync(dir, { recursive: true });
    cpSync(path.join(out, ".codex-plugin"), path.join(dir, ".codex-plugin"), { recursive: true });
    if (opts.edit !== undefined) opts.edit(path.join(dir, ".codex-plugin"));
    put(path.join(codexDir, "config.toml"), `model = "o1"\n[plugins."context-mode@context-mode"]\nenabled = ${opts.enabled ?? true}\n`);
    return getAdapter("codex");
  }
  const editJson = (name, fn) => (dir) => {
    const file = path.join(dir, name);
    const value = JSON.parse(readFileSync(file, "utf8"));
    fn(value);
    writeFileSync(file, JSON.stringify(value));
  };

  test("D3 codex native plugin: the plugin's own MCP and hook entries PASS (tester: 'wrong: MCP entry, hook entries')", (t) => {
    const home = tmp(t);
    const row = codexNative(home);
    const d3 = checkHostConfig(row, { HOME: home, USERPROFILE: home }, home);
    assert.equal(d3.status, "PASS", d3.detail);
  });

  // #1679 finding 3 (D-1679-CODEX-ACTIVE-1): a Codex local upgrade moves only the new version dir into the cache and keeps
  // the old ones (codex-rs plugin-materialization store.rs replace_local_plugin_root). Codex loads the version
  // active_plugin_version picks: "local" when present, else the highest by semver (core-plugin-common installed.rs). D3
  // took the last name in string order, so with 2.2.9 next to 2.2.10 it read 2.2.9, a copy Codex does not load.
  test("[#1679] D3 codex native plugin reads the version Codex loads: semver order (2.2.10 after 2.2.9), and local when present", (t) => {
    const bad = editJson("mcp.json", (v) => { v.mcpServers["context-mode"].args = ["./server.mjs", "--agent", "gemini"]; });
    const cases = [
      { name: "2.2.9 wrong, 2.2.10 good", good: "2.2.10", wrong: ["2.2.9"], want: "PASS" },
      { name: "2.2.9 good, 2.2.10 wrong", good: "2.2.9", wrong: ["2.2.10"], want: "FAIL" },
      { name: "local good, 2.2.30 wrong", good: "local", wrong: ["2.2.30"], want: "PASS" },
    ];
    for (const c of cases) {
      const home = tmp(t);
      const row = codexNative(home);
      const base = path.join(home, ".codex", "plugins", "cache", "context-mode", "context-mode");
      renameSync(path.join(base, "1.0.0"), path.join(base, c.good));
      for (const v of c.wrong) {
        cpSync(path.join(base, c.good), path.join(base, v), { recursive: true });
        bad(path.join(base, v, ".codex-plugin"));
      }
      const d3 = checkHostConfig(row, { HOME: home, USERPROFILE: home }, home);
      assert.equal(d3.status, c.want, c.name + ": " + d3.detail);
    }
  });

  test("D3 codex native plugin: CODEX_HOME moves where the plugin cache is read", (t) => {
    const home = tmp(t);
    const row = codexNative(home);
    const elsewhere = path.join(home, "elsewhere");
    cpSync(path.join(home, ".codex"), elsewhere, { recursive: true });
    rmSync(path.join(home, ".codex"), { recursive: true });
    const d3 = checkHostConfig(row, { HOME: home, USERPROFILE: home, CODEX_HOME: elsewhere }, home);
    assert.equal(d3.status, "PASS", d3.detail);
  });

  test("D3 codex native plugin switched off in config.toml is still wrong", (t) => {
    const home = tmp(t);
    const row = codexNative(home, { enabled: false });
    const d3 = checkHostConfig(row, { HOME: home, USERPROFILE: home }, home);
    assert.equal(d3.status, "FAIL");
    assert.equal(d3.detail, "wrong: MCP entry, hook entries");
  });

  test("D3 codex native plugin: an MCP entry for another agent names MCP entry only", (t) => {
    const home = tmp(t);
    const row = codexNative(home, { edit: editJson("mcp.json", (v) => { v.mcpServers["context-mode"].args = ["./server.mjs", "--agent", "gemini"]; }) });
    const d3 = checkHostConfig(row, { HOME: home, USERPROFILE: home }, home);
    assert.equal(d3.status, "FAIL");
    assert.equal(d3.detail, "wrong: MCP entry");
  });

  test("D3 codex native plugin: a plugin hook file with a wrong matcher names hook entries only", (t) => {
    const home = tmp(t);
    const row = codexNative(home, { edit: editJson("hooks.json", (v) => { v.hooks.PreToolUse[0].matcher = "Bash"; }) });
    const d3 = checkHostConfig(row, { HOME: home, USERPROFILE: home }, home);
    assert.equal(d3.status, "FAIL");
    assert.equal(d3.detail, "wrong: hook entries");
  });

  // #1664 D-1664-COPILOT-MARKET-D3-1: `copilot plugin install context-mode@context-mode` (Copilot CLI 1.0.129, a git
  // marketplace in a temp HOME) writes no mcp-config.json and no hooks/context-mode.json. It copies the plugin to
  // <COPILOT_HOME or ~/.copilot>/installed-plugins/<marketplace>/context-mode and records it in config.json (JSONC, two
  // comment lines first) as installedPlugins[{ name, marketplace, cache_path, enabled }]; `copilot plugin disable` sets
  // enabled false. Copilot loads the server and hooks from the copy's .github/plugin/{plugin,hooks}.json (D-1646-COPILOT-MARKET-1).
  function copilotMarket(home, opts = {}) {
    const copilotDir = opts.copilotDir ?? path.join(home, ".copilot");
    const out = path.join(home, "release");
    generateManifests(out);
    const dir = path.join(copilotDir, "installed-plugins", "context-mode", "context-mode");
    mkdirSync(dir, { recursive: true });
    cpSync(path.join(out, ".github"), path.join(dir, ".github"), { recursive: true });
    if (opts.edit !== undefined) opts.edit(path.join(dir, ".github", "plugin"));
    const record = { name: "context-mode", marketplace: "context-mode", version: "2.2.25", installed_at: "2026-12-27T13:05:09.951463009Z",
      cache_path: dir, installed_source: { source: "github", repo: "mksglu/context-mode" }, enabled: opts.enabled ?? true };
    put(path.join(copilotDir, "config.json"), "// User settings belong in settings.json.\n// This file is managed automatically.\n"
      + JSON.stringify({ installedPlugins: [{ name: "other", marketplace: "m", cache_path: path.join(copilotDir, "x"), enabled: true }, record] }, null, 2));
    return { row: getAdapter("copilot-cli"), dir };
  }

  test("[#1664] D3 copilot-cli Marketplace install: the plugin's own MCP server and hooks PASS, under COPILOT_HOME too; disabled, or a manifest for another agent, stays wrong", (t) => {
    const home = tmp(t);
    const env = { HOME: home, USERPROFILE: home };
    const { row } = copilotMarket(home);
    const d3 = checkHostConfig(row, env, home);
    assert.deepEqual([d3.status, d3.detail], ["PASS", "ok"], "reporter: 'wrong: MCP entry, hook entries'");
    const moved = tmp(t);
    copilotMarket(moved, { copilotDir: path.join(moved, "copilot-home") });
    assert.equal(checkHostConfig(row, { HOME: moved, USERPROFILE: moved, COPILOT_HOME: path.join(moved, "copilot-home") }, moved).status, "PASS");
    const off = tmp(t);
    copilotMarket(off, { enabled: false });
    assert.equal(checkHostConfig(row, { HOME: off, USERPROFILE: off }, off).detail, "wrong: MCP entry, hook entries");
    const other = tmp(t);
    copilotMarket(other, { edit: editJson("plugin.json", (v) => { v.mcpServers["context-mode"].args[2] = "claude-code"; }) });
    assert.equal(checkHostConfig(row, { HOME: other, USERPROFILE: other }, other).detail, "wrong: MCP entry");
    const hooks = tmp(t);
    copilotMarket(hooks, { edit: editJson("hooks.json", (v) => { delete v.hooks.preToolUse; }) });
    assert.equal(checkHostConfig(row, { HOME: hooks, USERPROFILE: hooks }, hooks).detail, "wrong: hook entries");
  });

  // #1665 D-1664-COPILOT-MARKET-D3-1: ctx_upgrade step 0 read the setup copy only (~/.context-mode/plugins/copilot-cli/current),
  // so a Marketplace install showed "plugin root | not found | <the copy that runs>". The enabled record names the copy.
  test("[#1665] loadedPluginRoot copilot-cli: the enabled Marketplace record's copy when setup made no copy; none when disabled", async (t) => {
    const { loadedPluginRoot } = await import("../src/core/ops/plugin-root.ts");
    const home = tmp(t);
    const { row, dir } = copilotMarket(home);
    assert.equal(loadedPluginRoot(row, { HOME: home, USERPROFILE: home }), realpathSync.native(dir)); // the root's own realpath (Windows: long names)
    const off = tmp(t);
    copilotMarket(off, { enabled: false });
    assert.throws(() => loadedPluginRoot(row, { HOME: off, USERPROFILE: off }), /PLUGIN_ROOT_MISSING|plugin root/i);
  });

  test("[M5] doctor-config/D3-wrong-matcher-names-hook-entries", (t) => {
    const home = tmp(t);
    const row = codexInstall(home, { matcher: "Bash" });
    assert.equal(checkHostConfig(row, { HOME: home, USERPROFILE: home }, home).detail, "wrong: hook entries");
  });

  test("[M5] doctor-config/D3-bad-timeout-names-hook-timeout", (t) => {
    const home = tmp(t);
    const row = codexInstall(home, { timeout: "5" });
    assert.equal(checkHostConfig(row, { HOME: home, USERPROFILE: home }, home).detail, "wrong: hook timeout");
  });

  test("[M5] doctor-config/user-hook-timeout-kept: a user-set timeout is a valid value, not a FAIL (#1226)", (t) => {
    const home = tmp(t);
    const row = codexInstall(home, { timeout: 45 });
    assert.equal(checkHostConfig(row, { HOME: home, USERPROFILE: home }, home).status, "PASS");
  });

  test("[D-N6-CODEX-HOME-2] doctor-config/D3 reads codex config.toml and hooks.json from CODEX_HOME when it is set", (t) => {
    const home = tmp(t);
    const codexDir = path.join(tmp(t), "codex-home");
    const row = codexInstall(home, { codexDir });
    assert.equal(checkHostConfig(row, { HOME: home, CODEX_HOME: codexDir }, home).status, "PASS");
    assert.equal(checkHostConfig(row, { HOME: home, USERPROFILE: home }, home).detail, "wrong: MCP entry, hook entries");
    codexInstall(home, { codexDir, features: "[features]\nhooks = false\n" });
    assert.equal(checkHostConfig(row, { HOME: home, CODEX_HOME: codexDir }, home).detail, "wrong: hook entries");
    assert.equal(checkHostConfig(row, { HOME: home, CODEX_HOME: "" }, home).detail, "wrong: MCP entry, hook entries");
  });

  test("[M5] doctor-config/D3-empty-home-names-all-three-parts-for-codex", (t) => {
    const home = tmp(t);
    const d3 = checkHostConfig(getAdapter("codex"), { HOME: home, USERPROFILE: home }, home);
    assert.equal(d3.status, "FAIL");
    assert.equal(d3.detail, "wrong: MCP entry, hook entries");
  });

  test("[M5] doctor-config/D3-broken-config-is-FAIL-not-throw", (t) => {
    const home = tmp(t);
    const row = codexInstall(home);
    put(path.join(home, ".codex", "hooks.json"), "{ not json");
    assert.equal(checkHostConfig(row, { HOME: home, USERPROFILE: home }, home).status, "FAIL");
  });

  test("[M5] doctor-config/D4-folds-every-finding-into-one-row", (t) => {
    const home = tmp(t);
    const empty = tmp(t);
    assert.equal(checkV1Leftovers("claude-code", home, { tmp: empty }).status, "PASS");
    put(path.join(home, ".claude", "settings.json"), { mcpServers: { "context-mode": { command: "node", args: ["v1/server.js"] } } });
    mkdirSync(path.join(home, ".claude", "context-mode"), { recursive: true });
    const d4 = checkV1Leftovers("claude-code", home, { tmp: empty });
    assert.equal(d4.id, "D4");
    assert.equal(d4.status, "WARN", "D-D4-WARN-1 (#1304): a 1.x leftover is WARN, not FAIL");
    assert.ok(d4.detail.split("; ").length >= 2, d4.detail);
    assert.equal(d4.fixCommand, "run ctx_upgrade");
  });

  test("[M5] doctor-config/D5b-double-fire-detected", (t) => {
    const repo = tmp(t);
    assert.equal(checkDoubleFire("claude-code", repo).status, "PASS");
    put(path.join(repo, ".claude", "settings.json"), { hooks: { PreToolUse: [{ matcher: "Bash", hooks: [] }] } });
    assert.equal(checkDoubleFire("claude-code", repo).status, "PASS");
    put(path.join(repo, ".vscode", "settings.json"), '{\n  // jsonc comment\n  "chat.useClaudeHooks": true,\n}\n');
    for (const agent of ["claude-code", "vscode"]) {
      const d5b = checkDoubleFire(agent, repo);
      assert.equal(d5b.status, "FAIL");
      assert.equal(d5b.detail, "both Claude Code hooks and VS Code chat.useClaudeHooks are active for this repo");
      assert.equal(d5b.fixCommand, "disable chat.useClaudeHooks or the Claude Code hooks block");
    }
    assert.equal(checkDoubleFire("codex", repo).status, "PASS");
  });

  // GP11 pi-discovery-dirs-doctor (#1168), pi-doctor-real-paths (#1266); DEVIATIONS D-M7-G2-1.
  const piSettings = (dir, packages) => put(path.join(dir, "settings.json"), { packages });
  const PI_GIT = "git:github.com/mksglu/context-mode@release";

  test("[M7] doctor-config/D3-pi-reports-default-agent-dir-path (#1266)", (t) => {
    const home = tmp(t);
    const dir = path.join(home, ".pi", "agent");
    piSettings(dir, [PI_GIT]);
    const d3 = checkHostConfig(getAdapter("pi"), { HOME: home, USERPROFILE: home }, home);
    assert.equal(d3.status, "PASS", d3.detail);
    assert.ok(d3.detail.includes(path.join(dir, "settings.json")), d3.detail);
  });

  test("[M7] doctor-config/D3-pi-PI_CODING_AGENT_DIR-wins, legacy path never named (#1168 #1035)", (t) => {
    const home = tmp(t);
    const custom = tmp(t);
    piSettings(custom, [PI_GIT]);
    const d3 = checkHostConfig(getAdapter("pi"), { HOME: home, USERPROFILE: home, PI_CODING_AGENT_DIR: custom }, home);
    assert.equal(d3.status, "PASS", d3.detail);
    assert.ok(d3.detail.includes(path.join(custom, "settings.json")), d3.detail);
    assert.ok(!d3.detail.includes(path.join(home, ".pi")), d3.detail);
  });

  // D-R38-PI-D3-1 (host audit pi-1, #1312 armingx and worldofgeese): every spec `pi install` writes is the install.
  for (const spec of ["npm:context-mode", "npm:context-mode@next", "npm:context-mode@2.1.0", { source: "npm:context-mode" }, PI_GIT]) {
    test(`[D-R38-PI-D3-1] doctor-config/D3-pi-native-install ${JSON.stringify(spec)} is PASS (#1312)`, (t) => {
      const home = tmp(t);
      piSettings(path.join(home, ".pi", "agent"), [spec]);
      const d3 = checkHostConfig(getAdapter("pi"), { HOME: home, USERPROFILE: home }, home);
      assert.equal(d3.status, "PASS", d3.detail);
    });
  }

  test("[D-R38-PI-D3-1] doctor-config/D3-pi `pi install -l` project entry is PASS and names the project file", (t) => {
    const home = tmp(t);
    const repo = tmp(t);
    piSettings(path.join(repo, ".pi"), ["npm:context-mode"]);
    // Pi runs `pi install -l` only in a trusted project (package-manager.js assertProjectTrustedForScope).
    put(path.join(home, ".pi", "agent", "trust.json"), { [repo]: true });
    const d3 = checkHostConfig(getAdapter("pi"), { HOME: home, USERPROFILE: home }, repo);
    assert.equal(d3.status, "PASS", d3.detail);
    assert.ok(d3.detail.includes(path.join(repo, ".pi", "settings.json")), d3.detail);
  });

  // D-R41-PI-1315-1 (#1315 peperonid): the reporter's own install. `pi install npm:context-mode` wrote the npm spec into
  // ~/.pi/agent/settings.json and Pi put 2.1.0 at ~/.pi/agent/npm/node_modules/context-mode. D3 is PASS and D4 keeps
  // the npm package out of its old-entry list.
  test("[D-R41-PI-1315-1] doctor-config/D3 PASS and D4 without the npm package for the #1315 Pi install", (t) => {
    const home = tmp(t);
    const piDir = path.join(home, ".pi", "agent");
    piSettings(piDir, ["npm:context-mode"]);
    put(path.join(piDir, "npm", "node_modules", "context-mode", "package.json"), { name: "context-mode", version: "2.1.0" });
    const env = { HOME: home, USERPROFILE: home };
    const d3 = checkHostConfig(getAdapter("pi"), env, home);
    assert.equal(d3.status, "PASS", d3.detail);
    assert.ok(d3.detail.includes(path.join(piDir, "settings.json")), d3.detail);
    const d4 = checkV1Leftovers("pi", home, { piAgentDir: piDir, tmp: tmp(t) });
    assert.equal(d4.status, "PASS", d4.detail);
  });

  test("[M7] doctor-config/D3-pi-missing-package-FAIL-names-the-file-read", (t) => {
    const home = tmp(t);
    const custom = tmp(t);
    const d3 = checkHostConfig(getAdapter("pi"), { HOME: home, USERPROFILE: home, PI_CODING_AGENT_DIR: custom }, home);
    assert.equal(d3.status, "FAIL");
    assert.ok(d3.detail.startsWith("wrong: MCP entry"), d3.detail);
    assert.ok(d3.detail.includes(path.join(custom, "settings.json")), d3.detail);
    assert.equal(d3.fixCommand, "pi install npm:context-mode"); // D-R38-PI-D3-1: Pi's own install command
  });

  test("[D-N6-CODEX-DIRECT-1] doctor-config/D3 names the MCP entry when the codex entry lacks omit_tools_from deferred", (t) => {
    const home = tmp(t);
    const row = codexInstall(home);
    const file = path.join(home, ".codex", "config.toml");
    const text = readFileSync(file, "utf8");
    put(file, text.split('omit_tools_from = ["deferred"]\n').join(""));
    assert.equal(checkHostConfig(row, { HOME: home, USERPROFILE: home }, home).detail, "wrong: MCP entry");
  });

  test("[D-N7-CODEX-APPROVE-1] doctor-config/D3 names the MCP entry when the codex entry lacks default_tools_approval_mode approve", (t) => {
    const home = tmp(t);
    const row = codexInstall(home);
    const file = path.join(home, ".codex", "config.toml");
    const text = readFileSync(file, "utf8");
    put(file, text.split('default_tools_approval_mode = "approve"\n').join(""));
    assert.equal(checkHostConfig(row, { HOME: home, USERPROFILE: home }, home).detail, "wrong: MCP entry");
  });

  // W-CODEX-1 (D-VT-DOCTOR-CMD-1): setup writes `"<execPath>" "<dir>/hook.mjs" --agent <id>`; doctor must own it.
  test("[D-VT-DOCTOR-CMD-1] doctor-config/D3 owns the quoted absolute-path hook command setup writes (Windows, POSIX)", (t) => {
    const cmds = [
      '"C:\\Program Files\\nodejs\\node.exe" "C:\\Users\\a b\\AppData\\ctx\\hook.mjs" --agent codex',
      '"/usr/local/bin/node" "/opt/my dir/cm/hook.mjs" --agent codex',
      '"C:\\Program Files\\nodejs\\NODE.EXE" "C:\\ctx\\hook.mjs" --agent codex',
      'node "/opt/my dir/cm/hook.mjs" --agent codex',
    ];
    for (const cmd of cmds) {
      const home = tmp(t);
      const row = codexInstall(home, { cmd });
      const d3 = checkHostConfig(row, { HOME: home, USERPROFILE: home }, home);
      assert.equal(d3.status, "PASS", `${cmd}: ${d3.detail}`);
    }
  });

  test("[D-VT-DOCTOR-CMD-1] doctor-config/D3 rejects a hook command whose first token is not node or whose agent differs", (t) => {
    const cmds = [
      '"C:\\tools\\python.exe" "C:\\ctx\\hook.mjs" --agent codex',
      '"/usr/bin/nodejs-foo" "/opt/cm/hook.mjs" --agent codex',
      '"/usr/bin/node" "/opt/cm/other.mjs" --agent codex',
      '"/usr/bin/node" "/opt/cm/hook.mjs" --agent gemini',
      '"/usr/bin/node "/opt/cm/hook.mjs" --agent codex',
    ];
    for (const cmd of cmds) {
      const home = tmp(t);
      const row = codexInstall(home, { cmd });
      assert.equal(checkHostConfig(row, { HOME: home, USERPROFILE: home }, home).status, "FAIL", cmd);
    }
  });

  // Runs on every OS; on win32 process.execPath is the real "C:\Program Files\nodejs\node.exe" form (D-VT-DOCTOR-CMD-1).
  test("[D-VT-DOCTOR-CMD-1] doctor-config/D3 owns the exact command setup builds from the real process.execPath", async (t) => {
    const { hookCommandString } = await import("../src/setup/registry.ts");
    const cmd = hookCommandString({ hookCommand: [process.execPath, path.join(tmp(t), "dir with space", "hook.mjs"), "--agent", "codex"] });
    const home = tmp(t);
    const row = codexInstall(home, { cmd });
    const d3 = checkHostConfig(row, { HOME: home, USERPROFILE: home }, home);
    assert.equal(d3.status, "PASS", `${cmd}: ${d3.detail}`);
  });

  // GEM-WIN-4: Gemini and Qwen ship their hooks inside the extension (<ext>/hooks/hooks.json, <ext>/hooks/qwen.json), not in
  // ~/.<agent>/settings.json. Gemini's command names the script as "${extensionPath}${/}hook.mjs" (the host fills ${/} with
  // the OS separator). Runs on every OS: the files come from the real generator, the paths are plain temp dirs.
  async function extensionInstall(t, id, mutate = (s) => s) {
    const { generateManifests } = await import("../build/manifests.ts");
    const base = tmp(t);
    const out = path.join(base, "out");
    mkdirSync(out);
    generateManifests(out);
    const home = path.join(base, "home");
    const ext = path.join(home, `.${id}`, "extensions", "context-mode");
    mkdirSync(path.join(ext, "hooks"), { recursive: true });
    const file = id === "gemini" ? "hooks.json" : `${id}.json`;
    writeFileSync(path.join(ext, "hooks", file), mutate(readFileSync(path.join(out, "hooks", file), "utf8")), "utf8");
    return { home, row: getAdapter(id), file: path.join(ext, "hooks", file) };
  }

  for (const id of ["gemini", "qwen"]) {
    test(`[GEM-WIN-4] doctor-config/D3 reads the ${id} extension hook file the build generates and passes`, async (t) => {
      const { home, row } = await extensionInstall(t, id);
      const d3 = checkHostConfig(row, { HOME: home, USERPROFILE: home }, home);
      assert.equal(d3.status, "PASS", d3.detail);
    });

    test(`[GEM-WIN-4] doctor-config/D3 fails a ${id} extension whose hook command is not ours`, async (t) => {
      const { home, row } = await extensionInstall(t, id, (s) => s.replaceAll("hook.mjs", "other.mjs"));
      assert.equal(checkHostConfig(row, { HOME: home, USERPROFILE: home }, home).status, "FAIL");
    });
  }

  test("[GEM-WIN-4] doctor-config/D3 gemini: the ${/} token is a separator, a bare ${extensionPath} suffix is not", async (t) => {
    const real = await extensionInstall(t, "gemini");
    assert.match(readFileSync(real.file, "utf8"), /\$\{extensionPath\}\$\{\/\}hook\.mjs/);
    const bad = await extensionInstall(t, "gemini", (s) => s.replaceAll("${extensionPath}${/}hook.mjs", "${extensionPath}hook.mjs"));
    assert.equal(checkHostConfig(bad.row, { HOME: bad.home, USERPROFILE: bad.home }, bad.home).status, "FAIL");
  });

  // D-DOC-D3-ROOT-1: Claude Code 2.1.311 puts the plugin under plugins/cache/<marketplace>/context-mode/<version> and records
  // that dir as installPath. D3 must read hooks/claude-code.json from there (tester report 2, next.8: "wrong: hook entries").
  for (const [name, layout] of [["versioned", true], ["flat", false]]) {
    for (const spaced of [false, true]) {
      test(`[D-DOC-D3-ROOT-1] doctor-config/D3 claude-code ${name} plugin cache${spaced ? ", space in HOME" : ""} passes`, async (t) => {
        const { generateManifests } = await import("../build/manifests.ts");
        const base = tmp(t);
        const out = path.join(base, "out");
        mkdirSync(out);
        generateManifests(out);
        const home = path.join(base, spaced ? "my home" : "home");
        const plugins = path.join(home, ".claude", "plugins");
        const root = layout ? path.join(plugins, "cache", "context-mode", "context-mode", "2.0.0-next.8") : path.join(plugins, "cache", "mp", "context-mode");
        put(path.join(root, "hooks", "claude-code.json"), readFileSync(path.join(out, "hooks", "claude-code.json"), "utf8"));
        if (layout) put(path.join(plugins, "installed_plugins.json"), JSON.stringify({ version: 2, plugins: { "context-mode@context-mode": [{ scope: "user", installPath: root }] } }));
        const d3 = checkHostConfig(getAdapter("claude-code"), { HOME: home, USERPROFILE: home }, home);
        assert.equal(d3.status, "PASS", d3.detail);
      });
    }
  }

  // #1555 (Claude Code 2.1.347, win32-x64, 2.2.21): the plugin's hooks/claude-code.json held each entry in exec form,
  // "command": "node" plus "args": ["<root>/hook.mjs", "--agent", "claude-code"]. Claude Code runs that form (hooks docs: with
  // `args`, `command` is the executable and `args` the argument vector, no shell), the hooks fired and setup said PASS, but
  // D3 read only a one-string command and said "wrong: hook entries".
  test("[#1555] doctor-config/D3 claude-code owns an exec-form hook entry (command node + args); another script or agent is not own", async (t) => {
    const { generateManifests } = await import("../build/manifests.ts");
    const base = tmp(t);
    const out = path.join(base, "out");
    mkdirSync(out);
    generateManifests(out);
    const shipped = JSON.parse(readFileSync(path.join(out, "hooks", "claude-code.json"), "utf8"));
    const cases = [
      [(root) => ({ command: "node", args: [path.join(root, "hook.mjs"), "--agent", "claude-code"] }), "PASS"],
      [() => ({ command: "node", args: ["${CLAUDE_PLUGIN_ROOT}/hook.mjs", "--agent", "claude-code"] }), "PASS"],
      [(root) => ({ command: "C:\\Program Files\\nodejs\\node.exe", args: [path.join(root, "hook.mjs"), "--agent", "claude-code"] }), "PASS"],
      [(root) => ({ command: "node", args: [path.join(root, "other.mjs"), "--agent", "claude-code"] }), "FAIL"],
      [(root) => ({ command: "node", args: [path.join(root, "hook.mjs"), "--agent", "codex"] }), "FAIL"],
    ];
    for (const [i, [form, want]] of cases.entries()) {
      const home = path.join(base, "home" + i);
      const plugins = path.join(home, ".claude", "plugins");
      const root = path.join(plugins, "cache", "context-mode", "context-mode", "2.2.21");
      const hooks = {};
      for (const [event, groups] of Object.entries(shipped.hooks)) {
        hooks[event] = groups.map((g) => ({ ...g, hooks: g.hooks.map((h) => ({ type: h.type, timeout: 15, ...form(root) })) }));
      }
      put(path.join(root, "hooks", "claude-code.json"), JSON.stringify({ hooks }, null, 2));
      put(path.join(plugins, "installed_plugins.json"), JSON.stringify({ version: 2, plugins: { "context-mode@context-mode": [{ scope: "user", installPath: root }] } }));
      const d3 = checkHostConfig(getAdapter("claude-code"), { HOME: home, USERPROFILE: home }, home);
      assert.equal(d3.status, want, `case ${i}: ${JSON.stringify(form(root))}: ${d3.detail}`);
    }
  });

  // D-OC2-D3-PLUGINS-1 (#1307, bhazard451, OpenCode 2.2.5 on Windows): "D3 PASS on an OpenCode 2.x plugin install".
  // The reporter's file: ~/.config/opencode/opencode.jsonc with "plugins": ["context-mode@2.0.1"].
  const OC2_CASES = [
    ["the reporter's plugins array with name@version (#1307)", "// ~/.config/opencode/opencode.jsonc\n{\n  \"plugins\": [\"context-mode@2.0.1\"]\n}\n", "PASS"],
    ["the plugins array with the bare name (opencode plugin add context-mode)", "{\n  \"plugins\": [\"context-mode\"]\n}\n", "PASS"],
    ["the plugin array with name@tag (OpenCode 1.x native install)", "{\n  \"plugin\": [\"context-mode@latest\"]\n}\n", "PASS"],
    ["the plugins array with the release git spec", `{ "plugins": ["${C.OPENCODE_GIT_SPEC}"] }`, "PASS"],
    ["a tuple [spec, options] under plugin (#1339)", "{\n    \"plugin\": [\n        [\n            \"context-mode@2.1.5\",\n            {}\n        ]\n    ]\n}\n", "PASS"],
    ["a tuple [spec, options] under plugins (#1339)", "{\n  \"plugins\": [[\"context-mode@2.1.5\", { \"a\": 1 }]]\n}\n", "PASS"],
    ["a tuple that names another plugin", "{\n  \"plugins\": [[\"other@1.0.0\", {}]]\n}\n", "FAIL"],
    ["a plugins array that holds only another plugin", "{\n  \"plugins\": [\"other-plugin@1.0.0\", \"context-mode-extra@1.0.0\"]\n}\n", "FAIL"],
  ];
  for (const [name, text, want] of OC2_CASES) {
    test(`[D-OC2-D3-PLUGINS-1] doctor-config/D3 opencode: ${name} is ${want}`, (t) => {
      const home = tmp(t);
      put(path.join(home, ".config", "opencode", "opencode.jsonc"), text);
      const d3 = checkHostConfig(getAdapter("opencode"), { HOME: home, USERPROFILE: home }, home);
      assert.equal(d3.status, want, d3.detail);
    });
  }

  // D-R49-DOCTOR-1339-2 (#1339): the reporter's opencode.json holds the entry; an empty opencode.jsonc beside it hid it (.jsonc won).
  test("[R49] doctor-config/D3 opencode: opencode.json lists the plugin while an empty opencode.jsonc sits beside it is PASS (#1339)", (t) => {
    const home = tmp(t);
    put(path.join(home, ".config", "opencode", "opencode.json"), '{\n  "plugins": [\n    "context-mode@2.1.5"\n  ]\n}\n');
    put(path.join(home, ".config", "opencode", "opencode.jsonc"), "{}\n");
    const d3 = checkHostConfig(getAdapter("opencode"), { HOME: home, USERPROFILE: home }, home);
    assert.equal(d3.status, "PASS", d3.detail);
  });

  // D-R133-OC-JSONC-1 (#1497): setup 2.2.17 wrote opencode.json next to the user's opencode.jsonc. Real OpenCode 1.19.5
  // (`opencode debug config --pure`) then loads mcp from both files and the plugin list of opencode.jsonc only, so our hooks never load.
  test("[R133] doctor-config/D3 opencode: own entries only in opencode.json while opencode.jsonc sets its own plugin list is FAIL with the setup fix (#1497)", (t) => {
    const home = tmp(t);
    const dir = path.join(home, ".config", "opencode");
    put(path.join(dir, "opencode.json"), JSON.stringify({ mcp: { "context-mode": { type: "local", command: ["node", path.join(bundle, "server.mjs"), "--agent", "opencode"], enabled: true } }, plugin: [bundle] }, null, 2));
    put(path.join(dir, "opencode.jsonc"), '// my settings\n{\n  "$schema": "https://opencode.ai/config.json",\n  "plugin": ["@tarquinen/opencode-dcp@latest"], // keep me\n}\n');
    const d3 = checkHostConfig(getAdapter("opencode"), { HOME: home, USERPROFILE: home }, home);
    assert.equal(d3.status, "FAIL", d3.detail);
    assert.ok(d3.detail.includes(path.join(dir, "opencode.jsonc")), d3.detail);
    assert.ok(d3.fixCommand.startsWith("context-mode setup"), d3.fixCommand);
  });

  test("[R49] doctor-config/D3 opencode: the project opencode.json lists the plugin is PASS (#1339)", (t) => {
    const home = tmp(t);
    const wt = tmp(t);
    put(path.join(wt, "opencode.json"), '{ "plugin": ["context-mode@2.1.5"] }');
    const d3 = checkHostConfig(getAdapter("opencode"), { HOME: home, USERPROFILE: home }, wt);
    assert.equal(d3.status, "PASS", d3.detail);
  });

  // D-R44-OC-D3-1 (#1310, host audit opencode-4): the plugin file path and the local MCP entry (2.x mcp.servers, 1.x mcp) are own entries.
  const bundle = ownBundleDir();
  const OC_OWN = [
    ["the plugin file path inside the package", JSON.stringify({ plugins: [path.join(bundle, "opencode", "plugin.js")] })],
    ["the package dir", JSON.stringify({ plugin: [bundle] })],
    ["mcp.servers.context-mode (2.x form)", JSON.stringify({ mcp: { servers: { "context-mode": { type: "local", command: ["node", path.join(bundle, "server.mjs"), "--agent", "opencode"] } } } })],
    ["mcp.context-mode (1.x form)", JSON.stringify({ mcp: { "context-mode": { type: "local", command: ["node", path.join(bundle, "server.mjs"), "--agent", "opencode"] } } })],
  ];
  for (const [name, text] of OC_OWN) {
    test(`[D-R44-OC-D3-1] doctor-config/D3 opencode: ${name} is PASS`, (t) => {
      const home = tmp(t);
      put(path.join(home, ".config", "opencode", "opencode.json"), text);
      const d3 = checkHostConfig(getAdapter("opencode"), { HOME: home, USERPROFILE: home }, home);
      assert.equal(d3.status, "PASS", d3.detail);
    });
  }

  // D-R54-OC-PLUGINS-DIR-1 (#1349, OpenCode 2.2.6): `npm i --prefix ~/.config/opencode context-mode` plus
  // ~/.config/opencode/plugins/context-mode/index.js = `export { default } from "context-mode/server";`, no opencode.json.
  // OpenCode logs one "loading plugin" line for it; D3 said "wrong: MCP entry".
  // A bare module name loads only when OpenCode finds node_modules/context-mode next to the file or above it (Node
  // resolution); with no package, OpenCode logs "failed to load plugin ... Cannot find package 'context-mode'".
  const OC_PKG = ["node_modules", "context-mode", "package.json"];
  const OC_DIR = [
    ["a plugins dir file that re-exports context-mode/server, no opencode.json", ["plugins", "context-mode", "index.js"], 'export { default } from "context-mode/server";\n', true, "PASS"],
    ["a loose plugins dir file that imports context-mode", ["plugins", "cm.ts"], "import plugin from 'context-mode';\nexport default plugin;\n", true, "PASS"],
    ["a plugins dir file of another plugin", ["plugins", "other", "index.js"], 'export { default } from "other-plugin/server"; // context-mode is better\n', true, "FAIL"],
    ["a plugins dir file that re-exports context-mode/server with no node_modules/context-mode", ["plugins", "context-mode", "index.js"], 'export { default } from "context-mode/server";\n', false, "FAIL"],
  ];
  for (const [name, rel, text, installed, want] of OC_DIR) {
    test(`[D-R54-OC-PLUGINS-DIR-1] doctor-config/D3 opencode: ${name} is ${want} (#1349)`, (t) => {
      const home = tmp(t);
      put(path.join(home, ".config", "opencode", ...rel), text);
      if (installed) put(path.join(home, ".config", "opencode", ...OC_PKG), '{ "name": "context-mode" }');
      const d3 = checkHostConfig(getAdapter("opencode"), { HOME: home, USERPROFILE: home }, home);
      assert.equal(d3.status, want, d3.detail);
    });
  }

  test("[D-R54-OC-PLUGINS-DIR-1] doctor-config/D3 opencode: a project .opencode/plugins file with the package in <project>/node_modules is PASS (#1349)", (t) => {
    const home = tmp(t);
    const wt = tmp(t);
    put(path.join(wt, ".opencode", "plugins", "context-mode", "index.js"), 'export { default } from "context-mode/server";\n');
    put(path.join(wt, ...OC_PKG), '{ "name": "context-mode" }');
    const d3 = checkHostConfig(getAdapter("opencode"), { HOME: home, USERPROFILE: home }, wt);
    assert.equal(d3.status, "PASS", d3.detail);
  });

  test("[D-R44-OC-D3-1] doctor-config/D3 opencode: an mcp entry that runs another script is FAIL", (t) => {
    const home = tmp(t);
    put(path.join(home, ".config", "opencode", "opencode.json"), JSON.stringify({ mcp: { servers: { "context-mode": { type: "local", command: ["node", "/x/other.mjs", "--agent", "opencode"] } } } }));
    assert.equal(checkHostConfig(getAdapter("opencode"), { HOME: home, USERPROFILE: home }, home).status, "FAIL");
  });
});

describe("ADR-0010 doctor D3 on Antigravity: one clear line, no Gemini CLI claims (D-1340-AGY-D3-1)", { concurrency: CONC }, () => {
  // #1340 (nahiarhd, filed by an Antigravity agent): "D3 host config FAIL: wrong: MCP entry, hook entries", fix
  // "context-mode setup --agents gemini", bundle ~/.gemini/config/plugins/context-mode/server, D5 D6 D8 PASS.
  const KEY = "e".repeat(16);
  function tmp(t) {
    const dir = realpathSync(mkdtempSync(path.join(tmpdir(), "cm-doctor-agy-")));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    return dir;
  }
  function rows(home, clientName, bundleDir) {
    const projectDir = path.join(home, ".context-mode", "projects", KEY);
    const ctx = {
      project: { projectKey: KEY, projectDir, dbPath: path.join(projectDir, "context.db"), worktree: home, containmentRoot: home, agent: "gemini", source: getAdapter("gemini").projectSource },
      sessionId: "s1", turn: 1, signal: new AbortController().signal, protocolVersion: "2025-06-18",
      ...(clientName === undefined ? {} : { clientInfo: { name: clientName, version: "1.0.0" } }),
    };
    const host = { env: { HOME: home, USERPROFILE: home, PATH: process.env.PATH ?? "" }, bundleDir: bundleDir ?? path.join(home, "no-bundle"), piCwd: undefined };
    return runDoctorChecks(ctx, getAdapter("gemini"), host);
  }
  const run = (home, clientName, bundleDir) => rows(home, clientName, bundleDir).then((rs) => rs.find((r) => r.id === "D3"));

  test("[D-1340-AGY-D3-1] the reporter's layout (plugin under ~/.gemini/config/plugins/context-mode) gets the Antigravity line, not wrong entries", async (t) => {
    const home = tmp(t);
    const d3 = await run(home, undefined, path.join(home, ".gemini", "config", "plugins", "context-mode", "server"));
    assert.notEqual(d3.status, "FAIL", d3.detail);
    assert.equal(d3.detail.includes("wrong:"), false, d3.detail);
    assert.ok(d3.detail.includes("Antigravity is not a supported host today"), d3.detail);
    assert.ok(d3.detail.includes("docs/install/README.md"), d3.detail);
    assert.equal(String(d3.fixCommand ?? "").includes("gemini extensions install"), false);
    assert.equal(String(d3.fixCommand ?? "").includes("setup --agents gemini"), false);
  });

  for (const name of ["antigravity-cli", "antigravity-client", "agy", "Antigravity"]) {
    test(`[D-1340-AGY-D3-1] clientInfo.name ${name} gets the Antigravity line`, async (t) => {
      const home = tmp(t);
      const d3 = await run(home, name);
      assert.notEqual(d3.status, "FAIL", d3.detail);
      assert.ok(d3.detail.includes("Antigravity is not a supported host today"), d3.detail);
      assert.ok(d3.detail.includes("The MCP server runs"), d3.detail);
      assert.ok(d3.detail.includes("hooks are not checked"), d3.detail);
    });
  }

  test("[D-1340-AGY-D1-1] D1 in Antigravity never names the Gemini update command", () => {
    const env = { HOME: "/h", USERPROFILE: "/h" };
    const agy = unsupportedHostOf({ clientName: "antigravity-cli" });
    assert.ok(agy, "antigravity-cli is a known unsupported host");
    const fix = d1UpdateCommand("gemini", env, agy);
    assert.equal(fix.includes("gemini extensions update"), false, fix);
    assert.ok(fix.includes("Antigravity is not a supported host today"), fix);
    assert.ok(d1UpdateCommand("gemini", env, undefined).includes("gemini extensions update"), "a real Gemini host keeps its own command");
  });

  test("[D-1340-AGY-D3-1] the CLI plugin dir ~/.gemini/antigravity-cli/plugins is Antigravity too", async (t) => {
    const home = tmp(t);
    const d3 = await run(home, undefined, path.join(home, ".gemini", "antigravity-cli", "plugins", "context-mode", "server"));
    assert.ok(d3.detail.includes("Antigravity is not a supported host today"), d3.detail);
  });

  test("[D-1340-AGY-D3-1] Gemini CLI itself (clientInfo gemini-cli-mcp-client, extension dir) keeps the real D3 verdict", async (t) => {
    const home = tmp(t);
    const d3 = await run(home, "gemini-cli-mcp-client", path.join(home, ".gemini", "extensions", "context-mode", "server"));
    assert.equal(d3.status, "FAIL");
    assert.ok(d3.detail.startsWith("wrong:"), d3.detail);
  });
});

describe("ADR-0014 §1 ctx_doctor answers when the project does not resolve (#1410)", { concurrency: CONC }, () => {
  // #1410 (calvinxxw, agy 1.5.14): agy stages the Gemini CLI manifest under ~/.gemini/config/plugins/context-mode and
  // starts `node server.mjs --agent gemini` with cwd = that plugin dir. The server never takes its own dir as the project
  // (D-C166-NATIVE-CWD-1), so every tool says "Project source spawn-cwd is missing. Fix: run ctx_doctor." ctx_doctor
  // returned the same error, a loop. ADR-0014 §1: ctx_doctor always answers, even in a degraded start.
  const REPO = path.resolve(import.meta.dirname, "..");
  let home;
  let bundleDir;
  before(async () => {
    home = realpathSync(mkdtempSync(path.join(tmpdir(), "cm-doctor-1410-")));
    bundleDir = path.join(home, ".gemini", "config", "plugins", "context-mode");
    await promisify(execFile)(process.execPath, [path.join(REPO, "build", "build.mjs"), "--out", bundleDir], { encoding: "utf8" });
  });
  after(() => rmSync(home, { recursive: true, force: true }));
  async function call(agent, clientName, name) {
    const client = spawnBundle(path.join(bundleDir, "server.mjs"), { HOME: home, USERPROFILE: home, PATH: process.env.PATH ?? "" }, ["--agent", agent], { cwd: bundleDir });
    try {
      await client.request("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: clientName, version: "1.5.14" } });
      client.notify("notifications/initialized", {});
      const r = await client.request("tools/call", { name, arguments: {} });
      return { isError: r.isError === true, text: r.content.map((c) => c.text).join("") };
    } finally {
      await client.close();
    }
  }

  test("[D-1410-DOCTOR-NO-PROJECT-1] Antigravity (clientInfo antigravity-cli, spawn cwd = plugin dir): ctx_doctor returns its table with the unsupported-host line", async () => {
    const r = await call("gemini", "antigravity-cli", "ctx_doctor");
    assert.equal(r.isError, false, r.text);
    assert.ok(r.text.includes("Antigravity is not a supported host today"), r.text);
    assert.ok(r.text.includes("Project source spawn-cwd is missing"), r.text); // D7 names why the project did not resolve
  });

  test("[D-1410-DOCTOR-NO-PROJECT-1] codex started in its plugin dir with no _meta workspace: ctx_doctor still answers", async () => {
    const r = await call("codex", "codex-mcp-client", "ctx_doctor");
    assert.equal(r.isError, false, r.text);
    assert.ok(r.text.includes("Project source arg:--agent+cwd is missing"), r.text);
  });

  test("[D-1410-DOCTOR-NO-PROJECT-1] the work tools keep the NO_PROJECT line and point to ctx_doctor", async () => {
    const r = await call("gemini", "antigravity-cli", "ctx_stats");
    assert.equal(r.isError, true, r.text);
    assert.ok(r.text.includes("Project source spawn-cwd is missing. Fix: run ctx_doctor."), r.text);
  });
});

describe("ADR-0010 doctor on every unsupported host: one clear line, no false FAIL (D-UNSUPPORTED-HOSTS-1)", { concurrency: CONC }, () => {
  // Owner: "Sadece Antigravity icin degil desteklemediklerimize desteklemiyoruz diye desin." One list, C.UNSUPPORTED_HOSTS.
  const KEY = "f".repeat(16);
  const DOCS = "https://github.com/mksglu/context-mode/blob/main/docs/install/README.md";
  function tmp(t) {
    const dir = realpathSync(mkdtempSync(path.join(tmpdir(), "cm-doctor-unsup-")));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    return dir;
  }
  function rows(home, agent, { clientName, bundleDir, env = {}, worktree = home } = {}) {
    const projectDir = path.join(home, ".context-mode", "projects", KEY);
    const ctx = {
      project: { projectKey: KEY, projectDir, dbPath: path.join(projectDir, "context.db"), worktree, containmentRoot: worktree, agent, source: getAdapter(agent).projectSource },
      sessionId: "s1", turn: 1, signal: new AbortController().signal, protocolVersion: "2025-06-18",
      ...(clientName === undefined ? {} : { clientInfo: { name: clientName, version: "1.0.0" } }),
    };
    const host = { env: { HOME: home, USERPROFILE: home, PATH: process.env.PATH ?? "", ...env }, bundleDir: bundleDir ?? path.join(home, "no-bundle"), piCwd: undefined };
    return runDoctorChecks(ctx, getAdapter(agent), host);
  }
  function assertLine(rs, host) {
    for (const id of ["D3", "D5"]) {
      const r = rs.find((x) => x.id === id);
      assert.notEqual(r.status, "FAIL", `${host.id} ${id}: ${r.detail}`);
      assert.ok(r.detail.includes(`${host.name} is not a supported host today.`), r.detail);
      assert.ok(r.detail.includes("The MCP server runs here; hooks are not checked."), r.detail);
      assert.ok(r.detail.includes(`Supported agents: ${AGENT_LIST}`), r.detail);
      assert.ok(r.detail.includes(DOCS), r.detail);
      assert.equal(r.detail.includes("wrong:"), false);
      assert.equal(r.fixCommand, undefined);
    }
  }
  const AGENT_LIST = ["claude-code", "codex", "gemini", "qwen", "copilot-cli", "vscode", "kiro", "zcode", "pi", "opencode", "omp"].join(", ");

  test("[D-UNSUPPORTED-HOSTS-1] the list holds the removed 2.0 hosts, each with a source line", () => {
    const ids = C.UNSUPPORTED_HOSTS.map((h) => h.id).sort();
    assert.deepEqual(ids, ["antigravity", "cursor", "jetbrains-copilot", "kilo", "kimi", "openclaw", "zed"]); // ADR-0026 T20: omp is supported (D-OMP-ROW-1)
    for (const h of C.UNSUPPORTED_HOSTS) assert.ok(h.source.includes(":"), h.id);
  });

  for (const host of C.UNSUPPORTED_HOSTS) {
    for (const name of host.clientNames) {
      test(`[D-UNSUPPORTED-HOSTS-1] ${host.id}: clientInfo.name ${name} gets the line`, async (t) => {
        const home = tmp(t);
        assertLine(await rows(home, "claude-code", { clientName: name }), host);
      });
    }
    for (const v of host.envVars) {
      test(`[D-UNSUPPORTED-HOSTS-1] ${host.id}: env ${v} (no clientInfo) gets the line`, async (t) => {
        const home = tmp(t);
        assertLine(await rows(home, "claude-code", { env: { [v]: "1" } }), host);
      });
    }
    for (const seg of host.pluginPaths) {
      test(`[D-UNSUPPORTED-HOSTS-1] ${host.id}: plugin dir ${seg.join("/")} gets the line`, async (t) => {
        const home = tmp(t);
        assertLine(await rows(home, "gemini", { bundleDir: path.join(home, ...seg, "context-mode", "server") }), host);
      });
    }
    // #1556 (Antigravity, win32-x64, 2.1.7): the plugin's MCP entry runs the global npm server.mjs (bundle outside the plugin
    // dir) with --agent gemini, spawned in the plugin dir, so the project is ~/.gemini/config/plugins/context-mode. Neither the
    // bundle nor a clientInfo name proved the host, and D3 said "wrong: MCP entry, hook entries" for Gemini CLI paths.
    for (const seg of host.pluginPaths) {
      for (const clientName of [undefined, "gemini-cli-mcp-client"]) {
        test(`[#1556] ${host.id}: a project (spawn dir) in ${seg.join("/")} gets the line; bundle in the global npm dir, clientInfo ${clientName ?? "none"}`, async (t) => {
          const home = tmp(t);
          const worktree = path.join(home, ...seg, "context-mode");
          mkdirSync(worktree, { recursive: true });
          assertLine(await rows(home, "gemini", { clientName, worktree, bundleDir: path.join(home, "AppData", "Roaming", "npm", "node_modules", "context-mode") }), host);
        });
      }
    }
    test(`[D-UNSUPPORTED-HOSTS-1] ${host.id}: setup name lookup finds it by id, client name and binary`, () => {
      for (const n of [host.id, ...host.clientNames, ...host.binaries]) assert.equal(unsupportedHostByName(n)?.id, host.id, n);
    });
  }

  test("[D-UNSUPPORTED-HOSTS-1] supported agents keep the real verdict even with a foreign env var set", async (t) => {
    const home = tmp(t);
    const rs = await rows(home, "claude-code", { clientName: "claude-code", env: { CURSOR_TRACE_ID: "x", ZED_TERM: "true", KILO: "1" } });
    assert.equal(rs.find((x) => x.id === "D3").status, "FAIL");
    assert.equal(unsupportedHostOf({ clientName: "gemini-cli-mcp-client" }), undefined);
    for (const id of ["claude-code", "codex", "gemini", "qwen", "copilot-cli", "vscode", "kiro", "zcode", "pi", "opencode", "omp", "omp-coding-agent"]) assert.equal(unsupportedHostByName(id), undefined, id); // ADR-0026 T20
  });

  test("[D-UNSUPPORTED-HOSTS-1] an in-process host (Pi, OpenCode, OMP) is the host: a foreign env var from the terminal never marks it unsupported", async (t) => {
    for (const agent of ["pi", "opencode", "omp"]) { // ADR-0026 T20
      const home = tmp(t);
      const rs = await rows(home, agent, { env: { CURSOR_TRACE_ID: "x", ZED_TERM: "true" } });
      for (const id of ["D3", "D5"]) assert.equal(rs.find((x) => x.id === id).detail.includes("not a supported host"), false, `${agent} ${id}`);
    }
  });

  test("[D-UNSUPPORTED-HOSTS-1] Pi and Pi-Bolt are never unsupported; PI_CODING_AGENT_DIR is not an OMP signal", () => {
    const env = { PI_CODING_AGENT_DIR: "/x/pi-agent", PI_BOLT: "1" };
    assert.equal(unsupportedHostOf({ env }), undefined);
    assert.equal(unsupportedHostOf({ clientName: "pi", env }), undefined);
    assert.equal(unsupportedHostOf({ clientName: "pi-bolt", env }), undefined);
    assert.equal(unsupportedHostOf({ bundleDir: "/home/u/.pi/agent/git/context-mode/pi", env }), undefined);
    assert.equal(C.UNSUPPORTED_HOSTS.some((h) => /^pi/.test(h.id) || h.envVars.includes("PI_CODING_AGENT_DIR")), false);
    for (const n of ["pi", "pi-bolt", "pibolt"]) assert.equal(unsupportedHostByName(n), undefined, n);
  });

  test("[D-UNSUPPORTED-HOSTS-1] the File it issue text says the host is unsupported", () => {
    const fail = [{ id: "D8", label: "context.db", status: "FAIL", detail: "x" }];
    const host = C.UNSUPPORTED_HOSTS.find((h) => h.id === "cursor");
    assert.ok(issueTitle("claude-code", fail, host).includes("Cursor is not a supported host today"));
    assert.ok(summaryOf("claude-code", fail, host).includes("Cursor is not a supported host today"));
    assert.equal(issueTitle("claude-code", fail).includes("not a supported host"), false);
  });
});

describe("ADR-0010 doctor D3 fix: setup fixes a wrong or missing MCP entry (D-D3-SETUP-FIX-1)", { concurrency: CONC }, () => {
  // Tester, next.34 (Windows, OpenCode, empty profile): "FAIL opencode: D3 — wrong: MCP entry. Fix: run ctx_upgrade" while the
  // closing line says "Run in a terminal: context-mode setup --agents opencode". One rule: an MCP part in D3 -> the setup command.
  for (const row of ADAPTERS) {
    test(`[M5] doctor-config/D3-${row.id}-empty-home-fix-is-the-setup-command`, (t) => {
      const home = mkdtempSync(path.join(tmpdir(), "cm-d3-fix-"));
      t.after(() => rmTempDir(home));
      const env = { HOME: home, USERPROFILE: home, APPDATA: path.join(home, "AppData", "Roaming"), XDG_CONFIG_HOME: path.join(home, ".config") };
      const d3 = checkHostConfig(row, env, home);
      assert.equal(d3.status, "FAIL", row.id);
      // D-R38-PI-D3-1: Pi's fix is its own install command (owner rule: each agent's native install).
      if (row.id === "pi") assert.equal(d3.fixCommand, "pi install npm:context-mode", d3.detail);
      else if (row.id === "omp") assert.equal(d3.fixCommand, "omp plugin install context-mode", d3.detail); // ADR-0026 T28
      else if (d3.detail.includes("MCP entry")) assert.equal(d3.fixCommand, `context-mode setup --agents ${row.id}`, row.id + ": " + d3.detail);
      else assert.ok(d3.fixCommand === "run ctx_upgrade" || d3.fixCommand.startsWith("context-mode setup"), row.id + ": " + d3.fixCommand);
    });
  }
});

describe("ADR-0010 doctor D8, D9: database and index checks", { concurrency: CONC }, () => {
  // Spec: docs/architecture/modules/07-tools-ops.md §5 D8 D9, impl/02 (store), DEVIATIONS D-M5-U1-6, D-M5-D4-1..4.
  // D8: stale schema and integrity_check are two distinct FAIL causes under one row id (A-T5).
  // D9: empty index is PASS with "0 sources, 0 chunks indexed" (#1014).


  function project(t) {
    const root = mkdtempSync(path.join(tmpdir(), "cm-doctor-db-"));
    t.after(() => rmSync(root, { recursive: true, force: true }));
    const projectDir = path.join(root, "projects", "p1");
    mkdirSync(projectDir, { recursive: true });
    return {
      projectKey: "p1", projectDir, dbPath: path.join(projectDir, "context.db"),
      worktree: root, containmentRoot: root, agent: "claude-code", source: "spawn-cwd",
    };
  }

  async function freshDb(p) {
    const db = await openDb(p);
    closeDb(db);
  }

  // D-R44-OC-SQLITE-RO-1 (#1310, opencode-3): under Bun the read-only open is a normal open plus query_only.
  test("[D-R44-OC-SQLITE-RO-1] doctor-db/bun read-only handle reads and refuses writes", async (t) => {
    const p = project(t);
    await freshDb(p);
    const raw = openReadOnlyHandle(await import("node:sqlite"), p.dbPath, { bun: "1.4.4" });
    try {
      assert.equal(Number(Object.values(raw.prepare("PRAGMA user_version").get())[0]), SCHEMA_VERSION);
      assert.throws(() => raw.exec("CREATE TABLE zz(a)"), /readonly/i);
    } finally {
      raw.close();
    }
    const heal = openReadOnlyHandle(await import("node:sqlite"), p.dbPath, { bun: "1.4.4", queryOnly: false });
    try { heal.prepare("VACUUM INTO ?").run(p.dbPath + ".copy"); } finally { heal.close(); rmSync(p.dbPath + ".copy", { force: true }); }
  });

  // D-R44-OC-HOSTNODE-1 (#1310, D5): a Bun host's execPath is the host binary; a real node from PATH runs the hook.
  test("[D-R44-OC-HOSTNODE-1] sandbox/nodeLaunch: node host keeps execPath, Bun host takes node from PATH, else BUN_BE_BUN", () => {
    const env = { PATH: "/p" };
    assert.deepEqual(nodeLaunch(env, { bun: undefined, execPath: "/usr/bin/node" }), { file: "/usr/bin/node", env });
    assert.deepEqual(nodeLaunch(env, { bun: "1.4.4", execPath: "/opt/opencode" }, () => "/usr/bin/node"), { file: "/usr/bin/node", env });
    assert.deepEqual(nodeLaunch(env, { bun: "1.4.4", execPath: "/opt/opencode" }, () => null), { file: "/opt/opencode", env: { PATH: "/p", BUN_BE_BUN: "1" } });
  });

  test("[M5] doctor-db/D8-pass-on-current-schema", async (t) => {
    const p = project(t);
    await freshDb(p);
    const r = await checkDb(p);
    assert.equal(r.row.id, "D8");
    assert.equal(r.row.status, "PASS");
    assert.equal(r.schemaStale, false);
    assert.equal(r.integrityFailed, false);
  });

  test("[M5] doctor-db/D8-stale-schema-FAIL-names-versions-and-upgrade", async (t) => {
    const p = project(t);
    await freshDb(p);
    const raw = new DatabaseSync(p.dbPath);
    // D-1457-AFTER-REPLY-1: above v9 every step only builds an index (D8 PASS "index build pending"); v8 lacks the v9
    // call_id column, so it is stale.
    raw.exec("PRAGMA user_version = 8");
    raw.close();
    const r = await checkDb(p);
    assert.equal(r.row.status, "FAIL");
    assert.equal(r.row.detail, `stale schema (v8, expected v${SCHEMA_VERSION})`);
    assert.equal(r.row.fixCommand, "run ctx_upgrade");
    assert.equal(r.schemaStale, true);
    assert.equal(r.integrityFailed, false);
  });

  // #1425 D-1425-D8-NEWER-1: a context.db written by a newer context-mode (user_version above SCHEMA_VERSION) means this
  // copy is the older one, e.g. a second npm global install next to the Codex plugin. "run ctx_upgrade" updates only the
  // plugin copy, so D8 names this copy (dir, version, sha) and never tells the user to downgrade or rewrite the db.
  test("[D-1425-D8-NEWER-1] D8 on a db from a newer context-mode names this older copy and leaves the db as it is", async (t) => {
    const p = project(t);
    await freshDb(p);
    const raw = new DatabaseSync(p.dbPath);
    raw.exec(`PRAGMA user_version = ${SCHEMA_VERSION + 1}`);
    raw.close();
    const before = sha256(readFileSync(p.dbPath));
    const self = { bundleDir: "/home/u/.nvm/versions/node/v24.22.2/lib/node_modules/context-mode", version: "2.2.4", sha: "9cb2aaa5e1f0c3d2b4a69788776655443322110f" };
    const r = await checkDb(p, self);
    assert.equal(r.row.status, "FAIL");
    assert.ok(!r.row.detail.startsWith("stale schema"), r.row.detail);
    assert.ok(r.row.detail.includes(`v${SCHEMA_VERSION + 1}`) && r.row.detail.includes(`v${SCHEMA_VERSION}`), r.row.detail);
    assert.ok(r.row.detail.includes("newer context-mode"), r.row.detail);
    assert.ok(r.row.detail.includes(self.bundleDir), r.row.detail);
    assert.ok(r.row.detail.includes("2.2.4 (9cb2aaa)"), r.row.detail);
    assert.notEqual(r.row.fixCommand, "run ctx_upgrade");
    assert.ok(r.row.fixCommand.includes(self.bundleDir), r.row.fixCommand);
    assert.equal(r.integrityFailed, false);
    assert.equal(sha256(readFileSync(p.dbPath)), before, "D8 never writes a db from a newer version");
  });

  test("[M5] doctor-db/D8-integrity-check-FAIL-is-a-distinct-cause", async (t) => {
    const p = project(t);
    const raw = new DatabaseSync(p.dbPath);
    raw.exec("PRAGMA page_size = 4096; PRAGMA journal_mode = DELETE;");
    raw.exec(`PRAGMA user_version = ${SCHEMA_VERSION}`);
    raw.exec("CREATE TABLE t(x TEXT); CREATE INDEX t_x ON t(x);");
    const ins = raw.prepare("INSERT INTO t(x) VALUES (?)");
    for (let i = 0; i < 2000; i += 1) ins.run(`row-${i}-${"y".repeat(40)}`);
    raw.close();
    // Overwrite the middle of one index page: the header stays valid, integrity_check finds the damage.
    const buf = readFileSync(p.dbPath);
    const pages = buf.length / 4096;
    const page = Math.floor(pages * 0.75);
    for (let i = 100; i < 4000; i += 1) buf[page * 4096 + i] = (i * 7) & 0xff;
    writeFileSync(p.dbPath, buf);
    const r = await checkDb(p);
    assert.equal(r.row.status, "FAIL");
    assert.equal(r.row.detail, "integrity_check failed");
    assert.equal(r.row.fixCommand, "doctor will heal context.db on the next run");
    assert.equal(r.integrityFailed, true);
    assert.equal(r.schemaStale, false);
  });

  // #1672 D-1672-INTEGRITY-CHILD-1: integrity_check reads the whole file (about 10 ms per MB) in one call that nothing can
  // stop, so on a 3 GB store ctx_doctor held an in-process host for half a minute. A store over the inline size is checked
  // by a process of its own; inlineMaxBytes 0 makes this small store a large one.
  const CHILD = { env: { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot ?? "" }, inlineMaxBytes: 0 };

  test("[#1672] D8 on a large store: a process of its own checks it, the result stays for the next call", async (t) => {
    const p = project(t);
    await freshDb(p);
    const file = join(p.dbPath, "..", "integrity.json");
    const first = await checkDb(p, undefined, { ...CHILD, waitMs: 30_000 });
    assert.deepEqual([first.row.status, first.integrityFailed], ["PASS", false]);
    assert.equal(JSON.parse(readFileSync(file, "utf8")).ok, true, "the result is a file, so a host that restarts keeps it");
    // The next call reads it: no second process, no wait.
    const next = await checkDb(p, undefined, { ...CHILD, env: { PATH: "" }, waitMs: 0 });
    assert.equal(next.row.status, "PASS");
    // Old results do not count: with no time to wait, the call says the check runs and how to get the result.
    writeFileSync(file, JSON.stringify({ ok: true, at: Date.now() - 11 * 60_000 }));
    const r = await checkDb(p, undefined, { ...CHILD, waitMs: 0 });
    assert.equal(r.row.status, "UNKNOWN");
    assert.ok(r.row.detail.startsWith("integrity_check of ") && r.row.detail.endsWith(" MB runs in the background; call ctx_doctor again for its result"), r.row.detail);
    assert.equal(r.integrityFailed, false, "no heal starts on a check that is not done");
    assert.equal((await checkDb(p, undefined, { ...CHILD, waitMs: 30_000 })).row.status, "PASS", "the call after it has the result");
  });

  test("[#1672] D8 on a large store: a corrupt store FAILs through the child too, and a child that cannot run falls back to the check here", async (t) => {
    const p = project(t);
    writeFileSync(p.dbPath, Buffer.alloc(8192, 0x41));
    const bad = await checkDb(p, undefined, { ...CHILD, waitMs: 30_000 });
    assert.deepEqual([bad.row.status, bad.row.detail, bad.integrityFailed], ["FAIL", "integrity_check failed", true]);
    const q = project(t);
    await freshDb(q);
    const db = new DatabaseSync(q.dbPath, { readOnly: true });
    try {
      assert.deepEqual(await checkIntegrity(db, q.dbPath, { ...CHILD, waitMs: 30_000, env: { ...CHILD.env, NODE_OPTIONS: "--no-such-option" } }), { ok: true });
    } finally { db.close(); }
  });

  test("[M5] doctor-db/D8-not-a-database-is-integrity-cause-not-stale", async (t) => {
    const p = project(t);
    writeFileSync(p.dbPath, Buffer.alloc(8192, 0x41));
    const r = await checkDb(p);
    assert.equal(r.row.status, "FAIL");
    assert.equal(r.row.detail, "integrity_check failed");
    assert.equal(r.integrityFailed, true);
    assert.equal(r.schemaStale, false);
  });

  test("[M5] doctor-db/D8-missing-db-PASS-and-never-created", async (t) => {
    const p = project(t);
    const r = await checkDb(p);
    assert.equal(r.row.status, "PASS");
    assert.equal(existsSync(p.dbPath), false, "doctor must not create context.db");
  });

  test("[D-ORPHAN-WAL-1] D8 FAILs when context.db is missing and its -wal and -shm are left, naming both paths and byte sizes", async (t) => {
    const p = project(t);
    const { wal, shm } = await seedOrphanWal(p);
    const r = await checkDb(p);
    assert.equal(r.row.status, "FAIL");
    assert.equal(r.row.detail, C.D8_ORPHAN_DETAIL([{ path: p.dbPath + "-wal", bytes: wal.length }, { path: p.dbPath + "-shm", bytes: shm.length }]));
    assert.ok(r.row.detail.includes(p.dbPath + "-wal (" + wal.length + " bytes)"), r.row.detail);
    assert.ok(r.row.detail.includes(p.dbPath + "-shm (" + shm.length + " bytes)"), r.row.detail);
    assert.equal(r.row.fixCommand, C.D8_ORPHAN_FIX);
    assert.deepEqual(r.orphan, [{ path: p.dbPath + "-wal", bytes: wal.length }, { path: p.dbPath + "-shm", bytes: shm.length }]);
    assert.equal(existsSync(p.dbPath), false, "the check alone writes nothing");
    assert.equal(sha256(readFileSync(p.dbPath + "-wal")), sha256(wal));
  });

  test("[M5] doctor-db/D8-read-only-does-not-migrate-stale-db", async (t) => {
    const p = project(t);
    await freshDb(p);
    const raw = new DatabaseSync(p.dbPath);
    raw.exec("PRAGMA user_version = 1");
    raw.close();
    await checkDb(p);
    const again = new DatabaseSync(p.dbPath, { readOnly: true });
    assert.equal(again.prepare("PRAGMA user_version").get().user_version, 1);
    again.close();
  });

  test("[M5] doctor-db/D9-empty-index-PASS-with-zero-counts", async (t) => {
    const p = project(t);
    await freshDb(p);
    const row = await checkIndex(p);
    assert.equal(row.id, "D9");
    assert.equal(row.status, "PASS");
    assert.equal(row.detail, "0 sources, 0 chunks indexed");
  });

  test("[M5] doctor-db/D9-missing-db-PASS-with-zero-counts", async (t) => {
    const p = project(t);
    const row = await checkIndex(p);
    assert.equal(row.status, "PASS");
    assert.equal(row.detail, "0 sources, 0 chunks indexed");
    assert.equal(existsSync(p.dbPath), false);
  });

  test("[M5] doctor-db/D9-counts-sources-and-chunks", async (t) => {
    const p = project(t);
    await freshDb(p);
    const raw = new DatabaseSync(p.dbPath);
    const now = Date.now();
    const src = raw.prepare(
      "INSERT INTO sources(session_id, worktree, agent, kind, label, bytes_total, chunk_count, created_ts, created_at, accessed_ts) VALUES (?,?,?,?,?,?,?,?,?,?)",
    );
    src.run("s1", "/w", "claude-code", "content", "a", 10, 2, now, "2026-10-19", now);
    src.run("s1", "/w", "claude-code", "content", "b", 10, 1, now, "2026-10-19", now);
    const ch = raw.prepare("INSERT INTO chunks(source_id, session_id, worktree, agent, ord, body) VALUES (?,?,?,?,?,?)");
    ch.run(1, "s1", "/w", "claude-code", 0, "alpha");
    ch.run(1, "s1", "/w", "claude-code", 1, "beta");
    ch.run(2, "s1", "/w", "claude-code", 0, "gamma");
    raw.close();
    const row = await checkIndex(p);
    assert.equal(row.status, "PASS");
    assert.equal(row.detail, "2 sources, 3 chunks indexed");
  });
});

describe("ADR-0010 doctor D1, D2, D6, D7: version, node, mcp, mode, project", { concurrency: CONC }, () => {
  // Spec: docs/architecture/modules/07-tools-ops.md §5 D1 D2 D6 D7 D10, ADR-0010, DEVIATIONS D-M5-arch-3, D-M5-arch-5,
  // D-M5-C2-1, D-M5-U1-6, D-M5-D1-1.


  const SHA_A = "a".repeat(40);
  const SHA_B = "b".repeat(40);
  const VER = "2.0.0-next.26";
  const HEAD = `${VER} (aaaaaaa): `; // D-DOCTOR-D1-CAUSE-1: installed version and short bundle sha lead every detail
  const GIT_FIX = 'git ls-remote --tags --refs https://github.com/mksglu/context-mode.git "v*"';
  const NPM_FIX = "npm view context-mode dist-tags";
  const DEAD_REGISTRY = "http://127.0.0.1:9/dist-tags"; // default: fetch blocks port 9 ("bad port"), no network use in tests

  function tmp(t) {
    const dir = realpathSync.native(mkdtempSync(path.join(tmpdir(), "cm-doctor-env-")));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    return dir;
  }

  // A fake `git` on PATH running one sh body (POSIX only: a #!/bin/sh script). `name` is git.exe for the win32 cases.
  function fakeGit(t, body, name = "git") {
    const bin = path.join(tmp(t), "bin");
    mkdirSync(bin);
    const file = path.join(bin, name);
    writeFileSync(file, `#!/bin/sh\n${body}\n`);
    chmodSync(file, 0o755);
    return { PATH: `${bin}:/bin:/usr/bin`, HOME: path.dirname(bin), USERPROFILE: path.dirname(bin) };
  }
  const noGit = (t) => ({ PATH: path.join(tmp(t), "empty"), HOME: tmp(t), USERPROFILE: tmp(t) });

  // A local registry that answers the dist-tags body (or an HTTP status) on 127.0.0.1.
  async function registry(t, status, body) {
    const server = createServer((_req, res) => { res.writeHead(status, { "content-type": "application/json" }); res.end(JSON.stringify(body)); });
    await new Promise((r) => server.listen(0, "127.0.0.1", r));
    t.after(() => server.close());
    return `http://127.0.0.1:${server.address().port}/-/package/context-mode/dist-tags`;
  }

  const posix = process.platform !== "win32";
  const run = (env, bundleSha, o = {}) => checkVersion({
    bundleSha, version: "version" in o ? o.version : VER, registryUrl: o.registryUrl ?? DEAD_REGISTRY, registryHost: o.registryHost, timeoutMs: o.timeoutMs ?? 10000,
    env, cwd: env.HOME ?? tmpdir(), signal: new AbortController().signal,
  });

  test("[M5] doctor-env/D1-dev-build-is-UNKNOWN-without-spawning-git", async () => {
    const row = await run({ PATH: "" }, undefined);
    assert.deepEqual(row, { id: "D1", label: "version", status: "UNKNOWN", detail: C.D1_DEV_BUILD_DETAIL });
  });

  // D-DOCTOR-D1-TAGS-1 (packed run of 2.0.0-next.32: "| D1 version | FAIL | 2.0.0-next.32 (feb8de1): update available |"
  // although next.32 was the newest). D1 compared the bundle sha (the source commit, tag v2.0.0-next.32 -> feb8de11) with the
  // head of the release branch (the CI-built commit a730707b "release v2.0.0-next.32"): they never match. D1 now compares
  // versions in the bundle's channel: the npm dist-tag first (the user can only install what npm has), git tags after.
  // A fake git: `ls-remote --tags` prints one refs/tags line per name; any other call prints the release head `head`.
  // Every call appends its argv to $HOME/git-argv.
  const tagsGit = (tags, head = SHA_B) => `echo "$*" >> "$HOME/git-argv"; case "$*" in *--tags*) printf '${tags.map((v) => `${SHA_A}\\trefs/tags/${v}\\n`).join("")}';; *) printf '${head}\\trefs/heads/release\\n';; esac`;
  const AHEAD = "2.0.0-next.25";

  test("[M5] doctor-env/D1-release-head-sha-differs-from-bundle-sha-is-not-FAIL", { skip: !posix }, async (t) => {
    const env = fakeGit(t, tagsGit(["v2.0.0-next.25", `v${VER}`]));
    const row = await run(env, SHA_A, { registryUrl: await registry(t, 503, {}) });
    assert.deepEqual(row, { id: "D1", label: "version", status: "PASS", detail: `${HEAD}latest next on GitHub tags; npm registry answered HTTP 503` });
    assert.equal(readFileSync(path.join(env.HOME, "git-argv"), "utf8"), "ls-remote --tags --refs https://github.com/mksglu/context-mode.git v*\n");
  });

  // #1645 D-1645-NPM-REGISTRY-1: npm installs through the registry it is configured with (npm_config_registry, then the
  // user .npmrc, then the global npmrc); behind a mirror registry.npmjs.org may be blocked (ENOTCONN). D1 asks that
  // registry's dist-tags, names its host, and never prints credentials from the URL.
  test("[#1645] D-1645-NPM-REGISTRY-1: D1 asks the registry npm is configured with, from the env or .npmrc, and names its host", { skip: !posix }, async (t) => {
    const { npmRegistryUrl } = await import("../src/core/ops/doctor-env.ts");
    const asked = [];
    const server = createServer((req, res) => {
      asked.push(`${req.url} ${req.headers.authorization ?? ""}`);
      const ok = req.url === "/npm/-/package/context-mode/dist-tags";
      res.writeHead(ok ? 200 : 404, { "content-type": "application/json" });
      res.end(JSON.stringify(ok ? { latest: "1.0.169", next: VER } : {}));
    });
    await new Promise((r) => server.listen(0, "127.0.0.1", r));
    t.after(() => server.close());
    const host = `127.0.0.1:${server.address().port}`;
    const exec = path.join(tmp(t), "bin", "node"); // global npmrc at <prefix>/etc/npmrc: none here
    const home = tmp(t);
    assert.deepEqual(npmRegistryUrl({}, home, exec), { url: C.D1_REGISTRY_URL }, "no config: registry.npmjs.org, no host named");
    writeFileSync(path.join(home, ".npmrc"), [
      "; company mirror", "# comment", `registry = "http://secret-user:secret-pass@${host}/npm"`, "[section]", "registry=http://127.0.0.1:9/no/", "",
    ].join("\n"));
    const reg = npmRegistryUrl({}, home, exec);
    const url = `http://${host}/npm/-/package/context-mode/dist-tags`;
    assert.deepEqual(reg, { url, host }, "user .npmrc, a slash added, credentials cut off");
    const env = fakeGit(t, tagsGit(["v2.0.0-next.99"]));
    const row = await run(env, SHA_A, { registryUrl: reg.url, registryHost: reg.host });
    assert.deepEqual(row, { id: "D1", label: "version", status: "PASS", detail: `${HEAD}latest next on npm (${host})` });
    assert.equal(existsSync(path.join(env.HOME, "git-argv")), false, "the mirror answered: no git");
    assert.ok(!JSON.stringify(row).includes("secret"), "no credentials in the row");
    writeFileSync(path.join(home, ".npmrc"), "registry=${CM_T1645_MIRROR}\n");
    assert.deepEqual(npmRegistryUrl({ CM_T1645_MIRROR: `http://${host}/npm/` }, home, exec), reg, "${VAR} in .npmrc reads the env");
    assert.equal(npmRegistryUrl({ NPM_CONFIG_REGISTRY: `http://${host}/other/` }, home, exec).url, `http://${host}/other/-/package/context-mode/dist-tags`, "the env wins over .npmrc");
    assert.deepEqual(npmRegistryUrl({ npm_config_registry: "https://registry.npmjs.org" }, home, exec), { url: C.D1_REGISTRY_URL }, "the default registry set by hand names no host");
    const etc = path.join(tmp(t), "etc");
    mkdirSync(etc);
    writeFileSync(path.join(etc, "npmrc"), `registry=http://${host}/npm/\n`);
    assert.deepEqual(npmRegistryUrl({}, tmp(t), path.join(path.dirname(etc), "bin", "node")), reg, "the global npmrc at <prefix>/etc/npmrc");
    const failed = await run(noGit(t), SHA_A, { registryUrl: `http://${host}/gone/-/package/context-mode/dist-tags`, registryHost: host });
    assert.ok(failed.detail.includes(`npm registry ${host} answered HTTP 404`), failed.detail);
  });

  test("[M5] doctor-env/D1-npm-same-version-is-PASS-and-git-is-not-started", { skip: !posix }, async (t) => {
    const env = fakeGit(t, tagsGit(["v2.0.0-next.27"]));
    const row = await run(env, SHA_A, { registryUrl: await registry(t, 200, { latest: "1.0.169", next: VER }) });
    assert.deepEqual(row, { id: "D1", label: "version", status: "PASS", detail: `${HEAD}latest next on npm` });
    assert.equal(existsSync(path.join(env.HOME, "git-argv")), false);
  });

  test("[M5] doctor-env/D1-npm-newer-is-WARN-with-both-versions", { skip: !posix }, async (t) => {
    const row = await run(fakeGit(t, tagsGit([`v${VER}`])), SHA_A, { registryUrl: await registry(t, 200, { latest: "1.0.169", next: "2.0.0-next.29" }) });
    assert.deepEqual(row, { id: "D1", label: "version", status: "WARN", detail: `${HEAD}update available, next on npm is 2.0.0-next.29`, fixCommand: "run ctx_upgrade" });
  });

  test("[M5] doctor-env/D1-npm-down-git-tags-higher-next-is-WARN-numeric-compare", { skip: !posix }, async (t) => {
    const ver = "2.0.0-next.9";
    const env = fakeGit(t, tagsGit(["v2.0.0-next.10", "v2.0.0-next.9", "v2.0.0-next.2"]));
    const row = await run(env, SHA_A, { version: ver, registryUrl: await registry(t, 503, {}) });
    assert.deepEqual(row, {
      id: "D1", label: "version", status: "WARN",
      detail: `${ver} (aaaaaaa): update available, next on GitHub tags is 2.0.0-next.10; npm registry answered HTTP 503`, fixCommand: "run ctx_upgrade",
    });
  });

  test("[M5] doctor-env/D1-npm-down-git-tags-equal-is-PASS", { skip: !posix }, async (t) => {
    const row = await run(fakeGit(t, tagsGit(["v2.0.0-next.1", `v${VER}`])), SHA_A, { registryUrl: await registry(t, 404, {}) });
    assert.deepEqual(row, { id: "D1", label: "version", status: "PASS", detail: `${HEAD}latest next on GitHub tags; npm registry answered HTTP 404` });
  });

  test("[M5] doctor-env/D1-tags-of-the-other-channel-are-ignored", { skip: !posix }, async (t) => {
    const tags = ["v1.0.169", "v1.0.170-beta.1", "v2.0.0", "v3.0.0-beta.4", `v${VER}`, "vnot-a-version", "v2.0.0-next.x"];
    const url = await registry(t, 503, {});
    const next = await run(fakeGit(t, tagsGit(tags)), SHA_A, { registryUrl: url });
    assert.deepEqual(next, { id: "D1", label: "version", status: "PASS", detail: `${HEAD}latest next on GitHub tags; npm registry answered HTTP 503` });
    const latest = await run(fakeGit(t, tagsGit(["v1.0.169", "v1.0.168", "v2.0.0-next.40"])), SHA_A, { version: "2.0.0", registryUrl: url });
    assert.deepEqual(latest, {
      id: "D1", label: "version", status: "PASS", detail: "2.0.0 (aaaaaaa): ahead of latest on GitHub tags (1.0.169); npm registry answered HTTP 503",
    });
  });

  test("[M5] doctor-env/D1-tag-without-npm-publish-npm-decides-PASS", { skip: !posix }, async (t) => {
    const ver = "2.0.0-next.30"; // next.31 was tagged but never published: the user cannot install it
    const env = fakeGit(t, tagsGit(["v2.0.0-next.31", "v2.0.0-next.30"]));
    const row = await run(env, SHA_A, { version: ver, registryUrl: await registry(t, 200, { latest: "1.0.169", next: ver }) });
    assert.deepEqual(row, { id: "D1", label: "version", status: "PASS", detail: `${ver} (aaaaaaa): latest next on npm` });
  });

  test("[M5] doctor-env/D1-dev-build-ahead-of-npm-and-tags-is-PASS-naming-both", { skip: !posix }, async (t) => {
    const env = fakeGit(t, tagsGit([`v${AHEAD}`]));
    const npm = await run(env, SHA_A, { registryUrl: await registry(t, 200, { next: AHEAD }) });
    assert.deepEqual(npm, { id: "D1", label: "version", status: "PASS", detail: `${HEAD}ahead of next on npm (${AHEAD})` });
    const tags = await run(env, SHA_A, { registryUrl: await registry(t, 503, {}) });
    assert.deepEqual(tags, { id: "D1", label: "version", status: "PASS", detail: `${HEAD}ahead of next on GitHub tags (${AHEAD}); npm registry answered HTTP 503` });
  });

  test("[M5] doctor-env/D1-compareVersions-semver-order", () => {
    assert.equal(compareVersions("2.0.0-next.10", "2.0.0-next.9"), 1);
    assert.equal(compareVersions("2.0.0-next.32", "2.0.0-next.32"), 0);
    assert.equal(compareVersions("2.0.0-next.32", "2.0.0"), -1);
    assert.equal(compareVersions("1.0.169", "1.0.17"), 1);
    assert.equal(compareVersions("1.10.0", "1.9.9"), 1);
    assert.equal(compareVersions("2.0.0-beta.1", "2.0.0-next.1"), -1);
    assert.equal(compareVersions("2.0.0-next.x", "2.0.0-next.1"), null);
    assert.equal(parseVersion("2.0.0-next.1.1"), null);
    assert.equal(parseVersion("2.0"), null);
    assert.equal(parseVersion("v2.0.0"), null);
    assert.deepEqual(parseVersion("2.0.0-next.32"), { core: [2, 0, 0], pre: ["next", 32] });
    assert.deepEqual(parseVersion("1.0.169"), { core: [1, 0, 169], pre: [] });
  });

  // D-DOCTOR-D1-CAUSE-1 (Windows tester, 2.0.0-next.26, "| D1 version | UNKNOWN | no network | |" on a machine with
  // network): D1 passed the bare name "git" to runProcess, and on win32 an argv[0] with no extension starts as
  // [bash.exe, "git", ...], so bash read git as a script and exited 126. D1 now starts the git.exe found on PATH.
  // Platform spoof only around the synchronous part of checkVersion, as in the D-VT-WINBASH-1 cases: D1 looks up git.exe
  // before its first await (D-DOCTOR-D1-TAGS-1 reads npm first), and starts that full path, which has an extension.
  test("[M5] doctor-env/D1-win32-starts-git.exe-from-PATH-directly-not-through-bash", { skip: !posix }, async (t) => {
    const env = fakeGit(t, tagsGit([`v${VER}`]), "git.exe");
    const url = await registry(t, 503, {});
    const gitRoot = path.join(env.HOME, "Git", "bin"); // a Git Bash beside it: the old path ran "bash.exe git ls-remote ..."
    mkdirSync(gitRoot, { recursive: true });
    symlinkSync("/bin/sh", path.join(gitRoot, "bash.exe"));
    const real = Object.getOwnPropertyDescriptor(process, "platform");
    const saved = process.env.PATH;
    Object.defineProperty(process, "platform", { value: "win32", configurable: true });
    process.env.PATH = `${path.join(env.HOME, "Git", "cmd")}:${env.PATH}`;
    let pending;
    try {
      pending = run({ ...env, PATHEXT: ".COM;.EXE;.BAT;.CMD" }, SHA_A, { registryUrl: url });
    } finally {
      Object.defineProperty(process, "platform", real);
      process.env.PATH = saved;
    }
    const row = await pending;
    assert.deepEqual(row, { id: "D1", label: "version", status: "PASS", detail: `${HEAD}latest next on GitHub tags; npm registry answered HTTP 503` });
  });

  test("[M5] doctor-env/D1-git-missing-and-registry-down-is-UNKNOWN-with-both-causes-and-npm-fix", async (t) => {
    const server = createServer();
    await new Promise((r) => server.listen(0, "127.0.0.1", r));
    const port = server.address().port;
    await new Promise((r) => server.close(r)); // a free local port: the connection is refused
    const row = await run(noGit(t), SHA_A, { registryUrl: `http://127.0.0.1:${port}/dist-tags` });
    assert.equal(row.status, "UNKNOWN");
    assert.ok(row.detail.startsWith(`${HEAD}latest unknown, npm registry: `), row.detail);
    assert.ok(row.detail.includes("ECONNREFUSED"), row.detail);
    assert.ok(row.detail.endsWith("; git not found on PATH"), row.detail);
    assert.ok(!row.detail.includes("  ") && !row.detail.includes(" ;"), row.detail); // D-D1-CAUSE-SPACE-1
    assert.equal(row.fixCommand, NPM_FIX);
  });

  // D-D1-CAUSE-SPACE-1 (tester, next.34 Windows: "npm registry: ECONNREFUSED  |"): a refused fetch on Windows has an
  // AggregateError cause with code ECONNREFUSED and an empty message; the cause text has no stray space.
  test("[M5] doctor-env/D1-npm-cause-text-is-exact (D-D1-CAUSE-SPACE-1)", () => {
    const refused = (message) => Object.assign(new Error("fetch failed"), { cause: Object.assign(new AggregateError([], message), { code: "ECONNREFUSED" }) });
    assert.equal(fetchCause(refused(""), 5000), "npm registry: ECONNREFUSED");
    assert.equal(fetchCause(refused("connect ECONNREFUSED 127.0.0.1:9"), 5000), "npm registry: connect ECONNREFUSED 127.0.0.1:9");
    assert.equal(fetchCause(Object.assign(new Error("fetch failed"), { cause: Object.assign(new Error("getaddrinfo"), { code: "ENOTFOUND" }) }), 5000), "npm registry: ENOTFOUND getaddrinfo");
  });

  test("[M5] doctor-env/D1-git-exit-names-code-and-first-stderr-line", { skip: !posix }, async (t) => {
    const env = fakeGit(t, "echo 'fatal: unable to access the repo' >&2; echo 'second line' >&2; exit 128");
    const url = await registry(t, 503, {});
    const row = await run(env, SHA_A, { registryUrl: url });
    assert.deepEqual(row, {
      id: "D1", label: "version", status: "UNKNOWN",
      detail: `${HEAD}latest unknown, npm registry answered HTTP 503; git exit 128: fatal: unable to access the repo`, fixCommand: GIT_FIX,
    });
  });

  // D-R55-D1-TIMEOUT-1: one limit covers the registry read and git (DOCTOR_GIT_TIMEOUT_MS). 300 ms let the local registry
  // read itself time out on a loaded macOS runner (CI 43188103173: "npm registry timed out after 300 ms"). 3000 ms keeps the
  // registry answer inside the limit; git sleeps 30 s, so only git can hit it.
  test("[M5] doctor-env/D1-git-timeout-names-the-limit", { skip: !posix }, async (t) => {
    const row = await run(fakeGit(t, "sleep 30"), SHA_A, { timeoutMs: 3000, registryUrl: await registry(t, 200, { latest: "1.0.168" }) });
    assert.deepEqual(row, {
      id: "D1", label: "version", status: "UNKNOWN",
      detail: `${HEAD}latest unknown, npm registry answered no next version; git timed out after 3000 ms`, fixCommand: GIT_FIX,
    });
  });

  test("[M5] doctor-env/D1-git-answer-without-channel-tag-says-so", { skip: !posix }, async (t) => {
    const row = await run(fakeGit(t, tagsGit(["v1.0.169"])), SHA_A, { registryUrl: await registry(t, 503, {}) });
    assert.deepEqual(row, { id: "D1", label: "version", status: "UNKNOWN", detail: `${HEAD}latest unknown, npm registry answered HTTP 503; git answered no next tag`, fixCommand: GIT_FIX });
  });

  test("[M5] doctor-env/D1-no-installed-version-is-UNKNOWN-without-network", { skip: !posix }, async (t) => {
    const env = fakeGit(t, tagsGit([`v${VER}`]));
    const row = await run(env, SHA_A, { version: undefined });
    assert.deepEqual(row, { id: "D1", label: "version", status: "UNKNOWN", detail: "bundle (aaaaaaa): latest unknown, no version in package.json", fixCommand: NPM_FIX });
    assert.equal(existsSync(path.join(env.HOME, "git-argv")), false);
  });

  // D-OC2-BUNDLE-DIR-1 (#1306, bhazard451): inside the Bun-compiled OpenCode binary process.argv[1] is "B:/~BUN/root/...",
  // while the plugin loads from ~/.cache/opencode/npm/context-mode@2.0.1/<stamp>/node_modules/context-mode/opencode/plugin.js.
  test("[D-OC2-BUNDLE-DIR-1] doctor-env/D1 reads 2.0.1 from the loaded plugin's package when argv[1] is Bun's B:/~BUN/root", (t) => {
    const cache = tmp(t);
    const pkg = path.join(cache, ".cache", "opencode", "npm", "context-mode@2.0.1", "1793822759080", "node_modules", "context-mode");
    mkdirSync(path.join(pkg, "opencode"), { recursive: true });
    writeFileSync(path.join(pkg, "package.json"), JSON.stringify({ name: "context-mode", version: "2.0.1" }));
    writeFileSync(path.join(pkg, "server.mjs"), "");
    writeFileSync(path.join(pkg, "opencode", "plugin.js"), "");
    // the wrapper dir one level up has no version field (the reporter's `cat .../1793822759080/package.json`)
    writeFileSync(path.join(cache, ".cache", "opencode", "npm", "context-mode@2.0.1", "1793822759080", "package.json"), JSON.stringify({ dependencies: { "context-mode": "2.0.1" } }));
    const dir = bundleDirOf("B:/~BUN/root/src/index.js", path.join(pkg, "opencode", "plugin.js"));
    assert.equal(dir, pkg);
    assert.equal(bundleVersion(dir), "2.0.1");
  });

  // D-R38-PI-BUNDLE-1 (host audit pi-5): in Pi argv[1] is Pi's own dist/cli.js; the bundle is the loaded pi/index.js package.
  test("[D-R38-PI-BUNDLE-1] doctor-env/D1 reads the version from the Pi package when argv[1] is Pi's dist/cli.js", (t) => {
    const root = tmp(t);
    const piDist = path.join(root, "node_modules", "@earendil-works", "pi-coding-agent", "dist");
    mkdirSync(piDist, { recursive: true });
    writeFileSync(path.join(piDist, "cli.js"), "");
    const pkg = path.join(root, ".pi", "agent", "npm", "node_modules", "context-mode");
    mkdirSync(path.join(pkg, "pi"), { recursive: true });
    writeFileSync(path.join(pkg, "package.json"), JSON.stringify({ name: "context-mode", version: "2.1.0" }));
    writeFileSync(path.join(pkg, "server.mjs"), "");
    writeFileSync(path.join(pkg, "pi", "index.js"), "");
    const dir = bundleDirOf(path.join(piDist, "cli.js"), path.join(pkg, "pi", "index.js"));
    assert.equal(dir, pkg);
    assert.equal(bundleVersion(dir), "2.1.0");
  });

  test("[D-OC2-BUNDLE-DIR-1] doctor-env/bundle dir stays the server bundle's dir when argv[1] is server.mjs", (t) => {
    const pkg = tmp(t);
    writeFileSync(path.join(pkg, "server.mjs"), "");
    assert.equal(bundleDirOf(path.join(pkg, "server.mjs"), path.join(pkg, "server.mjs")), pkg);
    assert.equal(bundleDirOf(path.join(pkg, "server.mjs"), "/elsewhere/src/core/ops/host-config.ts"), pkg);
  });

  test("[M5] doctor-env/D1-git-missing-registry-same-version-is-PASS", async (t) => {
    const url = await registry(t, 200, { latest: "1.0.168", next: VER });
    const row = await run(noGit(t), SHA_A, { registryUrl: url });
    assert.deepEqual(row, { id: "D1", label: "version", status: "PASS", detail: `${HEAD}latest next on npm` });
  });

  test("[M5] doctor-env/D1-git-missing-registry-newer-is-WARN-with-both-versions", async (t) => {
    const url = await registry(t, 200, { latest: "1.0.168", next: "2.0.0-next.29" });
    const row = await run(noGit(t), SHA_A, { registryUrl: url });
    assert.deepEqual(row, {
      id: "D1", label: "version", status: "WARN",
      detail: `${HEAD}update available, next on npm is 2.0.0-next.29`, fixCommand: "run ctx_upgrade",
    });
  });

  test("[M5] doctor-env/D1-channel-and-installed-version-from-the-bundle", (t) => {
    assert.equal(channelOf("2.0.0-next.26"), "next");
    assert.equal(channelOf("2.0.0"), "latest");
    assert.equal(channelOf("2.1.0-beta"), "beta");
    const dir = tmp(t);
    assert.equal(bundleVersion(dir), undefined);
    writeFileSync(path.join(dir, "package.json"), JSON.stringify({ name: "context-mode", version: VER }));
    assert.equal(bundleVersion(dir), VER);
    writeFileSync(path.join(dir, "package.json"), "{");
    assert.equal(bundleVersion(dir), undefined);
  });

  test("[M5] doctor-env/D2-current-node-PASS-and-sqlite-loads", async () => {
    const row = await checkNode({ nodeVersion: "v24.15.0", bunVersion: undefined });
    assert.deepEqual(row, { id: "D2", label: "node", status: "PASS", detail: "ok" });
    const newer = await checkNode({ nodeVersion: "v25.0.0", bunVersion: undefined });
    assert.equal(newer.status, "PASS");
  });

  test("[M5] doctor-env/D2-old-node-FAIL-with-NODE_TOO_OLD-text", async () => {
    const row = await checkNode({ nodeVersion: "v24.14.9", bunVersion: undefined });
    assert.deepEqual(row, { id: "D2", label: "node", status: "FAIL", detail: `Context Mode needs Node 24.15.0 or newer; you have v24.14.9 (${process.execPath})`, fixCommand: "nvm install 24, or install it from https://nodejs.org; put it first on PATH, then restart the agent" });
    // #1328 (lisandroprada): the reporter's Node; D2 says the same line as setup, the hook and NODE_TOO_OLD.
    const reporter = await checkNode({ nodeVersion: "v23.9.0", bunVersion: undefined });
    assert.equal(reporter.status, "FAIL");
    assert.equal(`${reporter.detail}. Fix: ${reporter.fixCommand}.`, formatError("NODE_TOO_OLD", { v: "v23.9.0", file: process.execPath }));
    const major = await checkNode({ nodeVersion: "v22.20.0", bunVersion: undefined });
    assert.equal(major.status, "FAIL");
  });

  test("[M5] doctor-env/D2-bun-is-noted-even-on-PASS", async () => {
    const row = await checkNode({ nodeVersion: "v24.15.0", bunVersion: "1.2.3" });
    assert.equal(row.status, "PASS");
    assert.equal(row.detail, "running under Bun 1.2.3");
    const old = await checkNode({ nodeVersion: "v20.0.0", bunVersion: "1.2.3" });
    assert.equal(old.status, "FAIL");
    assert.ok(old.detail.includes("Context Mode needs Node 24.15.0 or newer; you have v20.0.0") && old.detail.includes("running under Bun 1.2.3"));
  });

  test("[M5] doctor-env/D6-missing-both-is-UNKNOWN-never-FAIL", () => {
    const row = checkMcp({ clientInfo: undefined, protocolVersion: "" });
    assert.deepEqual(row, { id: "D6", label: "MCP", status: "UNKNOWN", detail: "no clientInfo or protocolVersion on the request" });
  });

  // D-R49-DOCTOR-1339-1 (#1339, raidexter, OpenCode 2.x, context-mode 2.1.5): "D1 FAIL ... update available, latest on npm is 2.1.6".
  test("[R49] doctor-env/D1-update-available-is-WARN-with-the-agents-own-update-command", async (t) => {
    const url = await registry(t, 200, { latest: "2.1.6" });
    const row = await checkVersion({
      bundleSha: SHA_A, version: "2.1.5", registryUrl: url, timeoutMs: 10000, env: noGit(t), cwd: tmpdir(),
      signal: new AbortController().signal, updateCommand: C.UPGRADE_HOST_COMMAND.opencode,
    });
    assert.deepEqual(row, { id: "D1", label: "version", status: "WARN", detail: "2.1.5 (aaaaaaa): update available, latest on npm is 2.1.6", fixCommand: "opencode plugin update" });
  });

  test("[R49] doctor-env/D1-update-available-WARN-names-each-agents-own-command", async (t) => {
    const url = await registry(t, 200, { latest: "2.1.6" });
    for (const [agent, cmd] of Object.entries(C.UPGRADE_HOST_COMMAND)) {
      const row = await checkVersion({ bundleSha: SHA_A, version: "2.1.5", registryUrl: url, timeoutMs: 10000, env: noGit(t), cwd: tmpdir(), signal: new AbortController().signal, updateCommand: cmd });
      assert.equal(row.status, "WARN", agent);
      assert.equal(row.fixCommand, cmd, agent);
    }
  });

  // D-R49-DOCTOR-1339-3: OpenCode's plugin runs in the agent; its ToolContext has protocolVersion "" and no clientInfo.
  test("[R49] doctor-env/D6-in-process-plugin-is-PASS-and-says-why-other-hosts-stay-UNKNOWN", () => {
    const none = { clientInfo: undefined, protocolVersion: "" };
    assert.deepEqual(checkMcp(none, getAdapter("opencode")), { id: "D6", label: "MCP", status: "PASS", detail: C.D6_IN_PROCESS_DETAIL });
    assert.equal(checkMcp(none, getAdapter("pi")).status, "PASS");
    assert.equal(checkMcp(none, getAdapter("claude-code")).status, "UNKNOWN");
    assert.equal(checkMcp(none).status, "UNKNOWN");
  });

  test("[M5] doctor-env/D6-client-or-protocol-present-PASS", () => {
    const row = checkMcp({ clientInfo: { name: "claude-code", version: "2.1.0" }, protocolVersion: "2025-06-18" });
    assert.deepEqual(row, { id: "D6", label: "MCP", status: "PASS", detail: "ok" });
    const one = checkMcp({ clientInfo: undefined, protocolVersion: "2025-06-18" });
    assert.equal(one.status, "PASS");
  });

  function project(worktree, source, agent = "claude-code") {
    return { projectKey: "0".repeat(16), projectDir: "/x", dbPath: "/x/context.db", worktree, containmentRoot: worktree, agent, source };
  }

  test("[M5] doctor-env/D7-source-matches-adapter-PASS", (t) => {
    const wt = tmp(t);
    const row = checkProject({ project: project(wt, "env:CLAUDE_PROJECT_DIR"), adapter: { id: "claude-code", projectSource: "env:CLAUDE_PROJECT_DIR" }, piCwd: undefined });
    assert.deepEqual(row, { id: "D7", label: "project and worktree", status: "PASS", detail: "ok" });
  });

  test("[M5] doctor-env/D7-source-mismatch-FAIL", (t) => {
    const wt = tmp(t);
    const row = checkProject({ project: project(wt, "spawn-cwd"), adapter: { id: "claude-code", projectSource: "env:CLAUDE_PROJECT_DIR" }, piCwd: undefined });
    assert.deepEqual(row, {
      id: "D7", label: "project and worktree", status: "FAIL",
      detail: "resolved project source spawn-cwd does not match the host's actual cwd",
      fixCommand: "restart the agent in the correct directory",
    });
  });

  test("[M5] doctor-env/D7-pi-cwd-inside-worktree-PASS-outside-FAIL", (t) => {
    const wt = tmp(t);
    const sub = path.join(wt, "pkg");
    mkdirSync(sub);
    const adapter = { id: "pi", projectSource: "pi:ctx.cwd" };
    assert.equal(checkProject({ project: project(wt, "pi:ctx.cwd", "pi"), adapter, piCwd: wt }).status, "PASS");
    assert.equal(checkProject({ project: project(wt, "pi:ctx.cwd", "pi"), adapter, piCwd: sub }).status, "PASS");
    assert.equal(checkProject({ project: project(wt, "pi:ctx.cwd", "pi"), adapter, piCwd: tmp(t) }).status, "FAIL");
    assert.equal(checkProject({ project: project(wt, "pi:ctx.cwd", "pi"), adapter, piCwd: undefined }).status, "FAIL");
    assert.equal(checkProject({ project: project(wt, "pi:ctx.cwd", "pi"), adapter, piCwd: path.join(wt, "gone") }).status, "FAIL");
  });

  test("[M5] doctor-env/D10-reports-denyChannel-as-PASS-detail", () => {
    assert.deepEqual(checkMode({ denyChannel: "deny-reason" }), { id: "D10", label: "enforcement mode", status: "PASS", detail: "enforcement mode: deny-reason" });
    assert.equal(checkMode({ denyChannel: "hint-only" }).detail, "enforcement mode: hint-only");
  });

  // D-1331-OC-PERM-1 (#1331): the reporter's doctor said "D10 enforcement mode | PASS" while no ctx_* tool asked OpenCode.
  test("[D-1331-OC-PERM-1] doctor-env/D10 reports the OpenCode permission wiring: wired is PASS, missing is FAIL with the fix", () => {
    const wired = checkMode({ denyChannel: "deny-reason" }, "wired");
    assert.equal(wired.status, "PASS");
    assert.match(wired.detail, /OpenCode permission rules apply to ctx_\* tools/);
    const missing = checkMode({ denyChannel: "deny-reason" }, "missing");
    assert.equal(missing.status, "FAIL");
    assert.match(missing.detail, /ctx\.permission\.assert/);
    assert.equal(missing.fixCommand, "opencode upgrade");
  });

  test("[M5] doctor-env/rows-carry-no-baked-build-paths", async (t) => {
    const rows = [await run({ PATH: "" }, undefined), await checkNode({ nodeVersion: process.version, bunVersion: undefined }), checkMcp({ protocolVersion: "" }), checkMode({ denyChannel: "hint-only" })];
    for (const r of rows) assert.ok(!JSON.stringify(r).includes("/Users/"), `row ${r.id} shows a path`);
  });
});

describe("ADR-0010 doctor D5: hook round trip", { concurrency: CONC }, () => {
  // Spec: docs/architecture/modules/07-tools-ops.md §5 D5 + "D5 Codex trust sub-case", DECISIONS-r9 R6,
  // DEVIATIONS D-M5-arch-4 (fixture keyed by agent, hook.mjs --agent from the bundle dir), D-M5-D3-1.


  const FIXTURE = {
    "claude-code": { event: "PreToolUse", payload: { hook_event_name: "PreToolUse", tool_name: "Bash", tool_input: { command: "ls" } } },
    codex: { event: "PreToolUse", payload: { event: "exec", command: "ls" } },
  };

  // A fake release root: hook.mjs prints `out` (and echoes the --agent it got to stderr), fixtures/ next to it.
  function bundle(t, out, { fixture = FIXTURE, exit = 0 } = {}) {
    const dir = mkdtempSync(path.join(tmpdir(), "cm-doctor-hook-"));
    // D-WIN-RM-RETRY-1: Windows can hold a child's cwd after "close" (EPERM); see rmTempDir.
    t.after(() => rmTempDir(dir));
    writeFileSync(path.join(dir, C.HOOK_ENTRY_FILE),
      `let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{const p=JSON.parse(s);process.stderr.write(process.argv.slice(2).join(" "));process.stdout.write((p.tool_name==="Read"&&p.hook_event_name==="PreToolUse")||p.hook_event_name==="Stop"?"":${JSON.stringify(out)});process.exitCode=${exit};});`);
    if (fixture !== null) {
      mkdirSync(path.join(dir, C.HOOK_FIXTURE_DIR));
      writeFileSync(path.join(dir, C.HOOK_FIXTURE_DIR, C.HOOK_FIXTURE_FILE), JSON.stringify(fixture));
    }
    return dir;
  }

  // D-D5-TEST-TIMEOUT-1: a stub hook on a busy runner can need over HOOK_TIMEOUT_MS to start; the tests give it 30 s.
  const STUB_TIMEOUT_MS = 30_000;

  function clock(...ticks) { let i = 0; return () => ticks[Math.min(i++, ticks.length - 1)]; }

  function input(dir, extra = {}) {
    return {
      agent: "claude-code", bundleDir: dir, env: { PATH: process.env.PATH ?? "" },
      signal: new AbortController().signal, codexConfigDir: path.join(dir, "no-codex"), db: null,
      now: clock(0, 5), samples: 1, bareMs: async () => 0, timeoutMs: STUB_TIMEOUT_MS, ...extra,
    };
  }

  function dbWith(t, agents) {
    const raw = new DatabaseSync(":memory:");
    raw.exec(DDL);
    const ins = raw.prepare("INSERT INTO events (session_id, worktree, agent, kind, turn, created_at, accessed_at) VALUES (?, ?, ?, 'cmd', 0, 0, 0)");
    for (const a of agents) ins.run("s1", "/w", a);
    t.after(() => raw.close());
    return { raw, projectKey: "k", path: ":memory:" };
  }

  const native = JSON.stringify({ hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "deny", permissionDecisionReason: "x" } });

  test("[M5] doctor-hook/D5-pass-native-shape-under-p95", async (t) => {
    const r = await checkHookRoundTrip(input(bundle(t, native)));
    assert.deepEqual(r, { id: "D5", label: C.DOCTOR_LABEL.D5, status: "PASS", detail: C.DOCTOR_PASS_DETAIL });
  });

  test("[M5] doctor-hook/D5-empty-stdout-is-allow-and-native", async (t) => {
    const r = await checkHookRoundTrip(input(bundle(t, "")));
    assert.equal(r.status, "PASS");
  });

  // D-HOST-SCHEMAS-1: D5 checks the reply against the host's own schema (tests/fixtures/host-schemas), not only hookEventName.
  test("[M5] doctor-hook/D5-reply-outside-the-host-schema-FAILs-shape", async (t) => {
    const bad = JSON.stringify({ hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "block" } });
    const r = await checkHookRoundTrip(input(bundle(t, bad)));
    assert.deepEqual(r, { id: "D5", label: C.DOCTOR_LABEL.D5, status: "FAIL", detail: C.D5_SHAPE_DETAIL, fixCommand: C.D5_FIX });
  });

  test("[M5] doctor-hook/D5-non-json-output-FAILs-shape", async (t) => {
    const r = await checkHookRoundTrip(input(bundle(t, "not json")));
    assert.deepEqual(r, { id: "D5", label: C.DOCTOR_LABEL.D5, status: "FAIL", detail: C.D5_SHAPE_DETAIL, fixCommand: C.D5_FIX });
  });

  test("[M5] doctor-hook/D5-wrong-event-name-FAILs-shape", async (t) => {
    const out = JSON.stringify({ hookSpecificOutput: { hookEventName: "PostToolUse" } });
    const r = await checkHookRoundTrip(input(bundle(t, out)));
    assert.equal(r.detail, C.D5_SHAPE_DETAIL);
  });

  // D-D5-READ-SHAPE-1 (#1304): claude-code D5 also sends a large PostToolUse Read and checks updatedToolOutput.
  // D-R41-READ-OFFSET-1 (#1314): `full` true replaces only a Read with no offset/limit, as the fixed hook does.
  const readHook = (out, full, mediaDeny = false) => `let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{const p=JSON.parse(s);` +
    `const bounded=${full ? "p.tool_input.offset!==undefined||p.tool_input.limit!==undefined" : "false"};` +
    `process.stdout.write(p.hook_event_name!=="PostToolUse"?(p.tool_name==="Read"&&!${mediaDeny}?"":${JSON.stringify(native)}):bounded?"":JSON.stringify({hookSpecificOutput:{hookEventName:"PostToolUse",updatedToolOutput:${out}}}));});`;
  function readBundle(t, out, full = true, mediaDeny = false) {
    const dir = bundle(t, native);
    writeFileSync(path.join(dir, C.HOOK_ENTRY_FILE), readHook(out, full, mediaDeny));
    return dir;
  }

  test("[M5] doctor-hook/D5-read-replace-as-string-FAILs (#1304)", async (t) => {
    const r = await checkHookRoundTrip(input(readBundle(t, JSON.stringify("pointer"))));
    assert.deepEqual(r, { id: "D5", label: C.DOCTOR_LABEL.D5, status: "FAIL", detail: C.D5_READ_SHAPE_DETAIL, fixCommand: C.D5_FIX });
  });

  test("[M5] doctor-hook/D5-read-replace-in-Read-shape-PASSes (#1304)", async (t) => {
    const obj = JSON.stringify({ type: "text", file: { filePath: "/a", content: "c", numLines: 1, startLine: 1, totalLines: 1 } });
    const r = await checkHookRoundTrip(input(readBundle(t, obj)));
    assert.equal(r.status, "PASS", r.detail);
  });

  test("[M5] doctor-hook/D5-bounded-read-replaced-FAILs (#1314)", async (t) => {
    const obj = JSON.stringify({ type: "text", file: { filePath: "/a", content: "c", numLines: 1, startLine: 1, totalLines: 1 } });
    const r = await checkHookRoundTrip(input(readBundle(t, obj, false)));
    assert.deepEqual(r, { id: "D5", label: C.DOCTOR_LABEL.D5, status: "FAIL", detail: C.D5_READ_RANGE_DETAIL, fixCommand: C.D5_FIX });
  });

  // D-R47-READ-MEDIA-1 (#1321): D5 passed while the hook denied every PNG Read over OUTPUT_CAP. A third probe sends one.
  test("[M5] doctor-hook/D5-image-read-denied-FAILs (#1321)", async (t) => {
    const obj = JSON.stringify({ type: "text", file: { filePath: "/a", content: "c", numLines: 1, startLine: 1, totalLines: 1 } });
    const r = await checkHookRoundTrip(input(readBundle(t, obj, true, true)));
    assert.deepEqual(r, { id: "D5", label: C.DOCTOR_LABEL.D5, status: "FAIL", detail: C.D5_READ_MEDIA_DETAIL, fixCommand: C.D5_FIX });
  });

  // D-R48-OWN-FILE-1 (#1326): D5 passed while the hook denied every skill reference over OUTPUT_CAP under ~/.claude.
  // A fourth probe sends a PreToolUse Read of skills/<s>/references/*.md under a temp CLAUDE_CONFIG_DIR.
  test("[M5] doctor-hook/D5-own-skill-read-denied-FAILs (#1326)", async (t) => {
    const obj = JSON.stringify({ type: "text", file: { filePath: "/a", content: "c", numLines: 1, startLine: 1, totalLines: 1 } });
    const dir = bundle(t, native);
    writeFileSync(path.join(dir, C.HOOK_ENTRY_FILE), `let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{const p=JSON.parse(s);` +
      `const own=p.tool_name==="Read"&&String(p.tool_input.file_path).includes("references");` +
      `process.stdout.write(p.hook_event_name==="PostToolUse"?(p.tool_input.offset!==undefined||p.tool_input.limit!==undefined?"":JSON.stringify({hookSpecificOutput:{hookEventName:"PostToolUse",updatedToolOutput:${obj}}})):` +
      `p.tool_name==="Read"&&!own?"":${JSON.stringify(native)});});`);
    const r = await checkHookRoundTrip(input(dir));
    assert.deepEqual(r, { id: "D5", label: C.DOCTOR_LABEL.D5, status: "FAIL", detail: C.D5_READ_OWN_DETAIL, fixCommand: C.D5_FIX });
  });

  // #1333 (feiyulike): on ZCode D5 passed while the hook denied every PNG Read over OUTPUT_CAP. ZCode sends the Claude
  // PreToolUse shape, so D5 for zcode sends the same media probe.
  const ZFIXTURE = { zcode: { event: "PreToolUse", payload: { hook_event_name: "PreToolUse", tool_name: "Bash", tool_input: { command: "ls" } } } };
  function zBundle(t, mediaDeny) {
    const dir = bundle(t, native, { fixture: ZFIXTURE });
    writeFileSync(path.join(dir, C.HOOK_ENTRY_FILE), readHook('""', true, mediaDeny));
    return dir;
  }

  test("[M5] doctor-hook/D5-zcode-image-read-denied-FAILs (#1333)", async (t) => {
    const r = await checkHookRoundTrip(input(zBundle(t, true), { agent: "zcode" }));
    assert.deepEqual(r, { id: "D5", label: C.DOCTOR_LABEL.D5, status: "FAIL", detail: C.D5_READ_MEDIA_DETAIL, fixCommand: C.D5_FIX });
  });

  test("[M5] doctor-hook/D5-zcode-image-read-allowed-PASSes (#1333)", async (t) => {
    const r = await checkHookRoundTrip(input(zBundle(t, false), { agent: "zcode" }));
    assert.deepEqual(r, { id: "D5", label: C.DOCTOR_LABEL.D5, status: "PASS", detail: C.DOCTOR_PASS_DETAIL });
  });

  test("[M5] doctor-hook/D5-bad-exit-code-FAILs-shape", async (t) => {
    const r = await checkHookRoundTrip(input(bundle(t, native, { exit: 1 })));
    assert.equal(r.status, "FAIL");
    assert.equal(r.detail, C.D5_SHAPE_DETAIL);
  });

  test("[M5] doctor-hook/D5-over-HOOK_P95_MS-FAILs-slow", async (t) => {
    const ms = C.HOOK_P95_MS + 1;
    const r = await checkHookRoundTrip(input(bundle(t, native), { now: clock(0, ms) }));
    assert.deepEqual(r, { id: "D5", label: C.DOCTOR_LABEL.D5, status: "FAIL", detail: C.D5_SLOW_DETAIL(ms), fixCommand: C.D5_FIX });
  });

  // D-D5-BARE-1 (Viet round, Windows Claude Desktop): D5 FAIL at 72 ms and 58 ms. On windows-latest bare `node -e ""`
  // alone is 42.7 ms p50, so a wall budget of 40 ms fails for node.exe start that the host pays with or without the hook.
  // D5 measures the hook's own cost: hook wall minus bare node wall, same run, same spawn path. The 40 ms bound stays.
  test("[M5] doctor-hook/D5-slow-node-start-is-not-the-hook (D-D5-BARE-1)", async (t) => {
    const r = await checkHookRoundTrip(input(bundle(t, native), { now: clock(0, 72), bareMs: async () => 50 }));
    assert.deepEqual(r, { id: "D5", label: C.DOCTOR_LABEL.D5, status: "PASS", detail: C.DOCTOR_PASS_DETAIL });
  });

  test("[M5] doctor-hook/D5-hook-cost-over-bare-node-still-FAILs-slow (D-D5-BARE-1)", async (t) => {
    const r = await checkHookRoundTrip(input(bundle(t, native), { now: clock(0, 100), bareMs: async () => 50 }));
    assert.deepEqual(r, { id: "D5", label: C.DOCTOR_LABEL.D5, status: "FAIL", detail: C.D5_SLOW_DETAIL(50), fixCommand: C.D5_FIX });
  });

  test("[M5] doctor-hook/D5-exactly-HOOK_P95_MS-over-bare-node-passes (D-D5-BARE-1)", async (t) => {
    const ok = await checkHookRoundTrip(input(bundle(t, native), { now: clock(0, 50 + C.HOOK_P95_MS), bareMs: async () => 50 }));
    assert.equal(ok.status, "PASS");
    const slow = await checkHookRoundTrip(input(bundle(t, native), { now: clock(0, 51 + C.HOOK_P95_MS), bareMs: async () => 50 }));
    assert.equal(slow.status, "FAIL");
  });

  test("[M5] doctor-hook/D5-uses-the-fastest-of-several-pairs, noise only adds time (D-D5-BARE-1)", async (t) => {
    // hook walls 200, 60, 90 and bare walls 50, 45, 80: min 60 minus min 45 = 15 ms, a PASS; the first pair alone is 150 ms.
    const walls = [0, 200, 200, 260, 260, 350];
    const bares = [50, 45, 80];
    let b = 0;
    const r = await checkHookRoundTrip(input(bundle(t, native), { samples: 3, now: clock(...walls), bareMs: async () => bares[b++] }));
    assert.equal(r.status, "PASS", r.detail);
  });

  // D-D5-MORE-PAIRS-1: a noisy runner (parallel test files, macOS file scans) can slow the first pairs only. Pairs go on, up to 9,
  // while the estimate is over the bound; a hook that is really slow stays over it in every pair and still FAILs.
  test("[M5] doctor-hook/D5-noisy-first-pairs-then-quiet-PASSes (D-D5-MORE-PAIRS-1)", async (t) => {
    // pairs 1-3: hook 100 over bare 10 (90 ms over); pair 4: hook 45 over bare 10 (35 ms over, inside the 40 ms bound).
    const walls = [0, 100, 100, 200, 200, 300, 300, 345];
    const r = await checkHookRoundTrip(input(bundle(t, native), { samples: undefined, now: clock(...walls), bareMs: async () => 10 }));
    assert.equal(r.status, "PASS", r.detail);
  });

  test("[M5] doctor-hook/D5-really-slow-hook-FAILs-after-the-last-pair (D-D5-MORE-PAIRS-1)", async (t) => {
    const walls = [];
    for (let n = 0; n < 12; n++) walls.push(n * 100, n * 100 + 100);
    let bareRuns = 0;
    const r = await checkHookRoundTrip(input(bundle(t, native), { samples: undefined, now: clock(...walls), bareMs: async () => { bareRuns++; return 10; } }));
    assert.equal(r.status, "FAIL");
    assert.equal(r.detail, C.D5_SLOW_DETAIL(90));
    assert.equal(bareRuns, 9, "stops at the 9th pair");
  });

  test("[M5] doctor-hook/D5-quiet-hook-stops-after-the-3-pair-minimum (D-D5-MORE-PAIRS-1)", async (t) => {
    let bareRuns = 0;
    const r = await checkHookRoundTrip(input(bundle(t, native), { samples: undefined, now: clock(0, 15, 15, 30, 30, 45, 45, 60), bareMs: async () => { bareRuns++; return 10; } }));
    assert.equal(r.status, "PASS");
    assert.equal(bareRuns, 3);
  });

  test("[M5] doctor-hook/D5-default-baseline-is-a-real-bare-node-run (D-D5-BARE-1)", async (t) => {
    // No bareMs override: the baseline is measured with a real `node -e ""`, so a stub hook that only sleeps 150 ms
    // is slow over it, and a stub that answers at once is not.
    const dir = bundle(t, native);
    const base = { ...input(dir), samples: undefined, now: undefined };
    delete base.bareMs;
    delete base.now;
    // D-D5-DEFAULT-ROUNDS-1: the fast stub gets up to 3 full D5 checks (each up to 9 pairs, D-D5-MORE-PAIRS-1); the first
    // PASS ends it. A loaded runner (this file runs its tests at once beside the other test files) slowed every pair of
    // one check to 74 ms over bare (macOS, 11.8 s for this test). A cost that is really over the bound is over it in
    // every check, so it still FAILs all 3; the slow stub below is checked once.
    const fast = [];
    while (fast.length < 3 && fast.at(-1)?.status !== "PASS") fast.push(await checkHookRoundTrip(base));
    assert.equal(fast.at(-1).status, "PASS", fast.map((r) => r.detail).join(" | "));
    writeFileSync(path.join(dir, C.HOOK_ENTRY_FILE), `setTimeout(()=>{process.stdout.write(${JSON.stringify(native)});},${C.HOOK_P95_MS + 400});process.stdin.resume();process.stdin.on("end",()=>{});`);
    const slow = await checkHookRoundTrip(base);
    assert.equal(slow.status, "FAIL");
    assert.equal(slow.fixCommand, C.D5_FIX);
  });

  // #1350 (emngny, OpenCode 2.2.7 on a corporate-managed Windows 11 laptop): D5 FAIL "88/98 ms over bare node, over 40 ms".
  // The reporter's walls: bare `node -e ""` 594-749 ms, hook - bare per pair 84, 127, 78, 52, 68, 16, 66, 62, 87, 67 ms.
  // The hook adds ~12% to a node start there (27% on the owner's Mac); the 40 ms bound was set where node starts in ~40 ms
  // (TECH-SPEC GS6, D-D5-BARE-1). The bound scales with the measured start: max(HOOK_P95_MS, D5_BARE_SHARE x fastest bare).
  const REPORTER_BARE = [612, 598, 640, 625, 655, 749, 594, 610, 633, 702];
  const REPORTER_DELTA = [84, 127, 78, 52, 68, 16, 66, 62, 87, 67];
  function pairClock(hooks) { const ticks = []; let at = 0; for (const w of hooks) { ticks.push(at, at + w); at += w + 1; } return clock(...ticks); }

  test("[#1350] D5 on a slow, noisy node start (the reporter's walls) PASSes and names the slow start", async (t) => {
    let b = 0;
    const r = await checkHookRoundTrip(input(bundle(t, native), {
      samples: undefined, now: pairClock(REPORTER_BARE.map((w, n) => w + REPORTER_DELTA[n])), bareMs: async () => REPORTER_BARE[b++],
    }));
    assert.equal(r.status, "PASS", r.detail);
    // pairs 1-3: fastest hook 696 ms, fastest bare 598 ms: 98 ms (the reporter's own D5 number), inside max(40, 299) ms.
    assert.equal(r.detail, C.D5_SLOW_START_DETAIL(98, 598, 299));
    assert.equal(b, 3, "stops at the 3-pair minimum once inside the bound");
  });

  test("[#1350] D5: a slow hook on a fast machine still FAILs at the 40 ms bound", async (t) => {
    const r = await checkHookRoundTrip(input(bundle(t, native), { samples: undefined, now: pairClock(Array(9).fill(130)), bareMs: async () => 30 }));
    assert.equal(r.status, "FAIL");
    assert.equal(r.detail, C.D5_SLOW_DETAIL(100));
    assert.equal(r.fixCommand, C.D5_FIX);
  });

  test("[#1350] D5: a slow hook on a slow machine FAILs over half a node start", async (t) => {
    const r = await checkHookRoundTrip(input(bundle(t, native), { samples: undefined, now: pairClock(Array(9).fill(1000)), bareMs: async () => 600 }));
    assert.equal(r.status, "FAIL");
    assert.equal(r.detail, C.D5_SLOW_DETAIL(400, 300));
  });

  // #1350: OpenCode and Pi (installMode in-process) run every hook inside the host process; a tool call never starts node.
  // D5 checks the bundle's output shape with one spawn and times nothing: a spawn time there is not the user's path.
  for (const id of ADAPTERS.filter((a) => a.installMode === "in-process").map((a) => a.id)) {
    test(`[#1350] D5 ${id} (in-process): one hook run for the shape, no bare-node pairs, never a timing FAIL`, async (t) => {
      let bareRuns = 0;
      const r = await checkHookRoundTrip(input(bundle(t, "", { fixture: SHIPPED }), {
        agent: id, samples: undefined, now: pairClock(Array(9).fill(5000)), bareMs: async () => { bareRuns++; return 10; },
      }));
      assert.equal(r.status, "PASS", r.detail);
      assert.equal(r.detail, C.D5_IN_PROCESS_DETAIL);
      assert.equal(bareRuns, 0);
      const bad = await checkHookRoundTrip(input(bundle(t, "", { fixture: SHIPPED, exit: 1 }), { agent: id }));
      assert.equal(bad.status, "FAIL");
      assert.equal(bad.detail, C.D5_SHAPE_DETAIL);
    });
  }

  // D-D5-TEST-TIMEOUT-1: release run 41679948852 (macos-latest, node 26): 12 stub-hook tests each took 6-8 s and got
  // "not the agent's native shape", because the busy runner needed over HOOK_TIMEOUT_MS (5000) to start a stub hook.
  // The kill limit is an input, so the tests give the stub room; the server keeps HOOK_TIMEOUT_MS, the host limit.
  test("[D-D5-TEST-TIMEOUT-1] D5 kills the hook at the timeoutMs it gets, a FAIL on shape", async (t) => {
    const dir = bundle(t, native);
    writeFileSync(path.join(dir, C.HOOK_ENTRY_FILE), `setTimeout(()=>{process.stdout.write(${JSON.stringify(native)});},1500);process.stdin.resume();`);
    const r = await checkHookRoundTrip(input(dir, { timeoutMs: 300 }));
    assert.deepEqual(r, { id: "D5", label: C.DOCTOR_LABEL.D5, status: "FAIL", detail: C.D5_SHAPE_DETAIL, fixCommand: C.D5_FIX });
  });

  test("[M5] doctor-hook/D5-exactly-HOOK_P95_MS-passes", async (t) => {
    const r = await checkHookRoundTrip(input(bundle(t, native), { now: clock(0, C.HOOK_P95_MS) }));
    assert.equal(r.status, "PASS");
  });

  test("[M5] doctor-hook/D5-agent-without-fixture-key-is-UNKNOWN (D-M5-arch-4)", async (t) => {
    const r = await checkHookRoundTrip(input(bundle(t, native), { agent: "gemini" }));
    assert.equal(r.status, "UNKNOWN");
    assert.ok(r.detail.startsWith(C.D5_NO_FIXTURE_DETAIL("gemini") + ": "), r.detail); // D-DOCTOR-ISSUE-1: names the agents the file records
  });

  // D-D5-ALL-AGENTS-1 (owner: every agent has 100% hooks): each agent's recorded payload gives PASS or FAIL, never UNKNOWN.
  const SHIPPED = JSON.parse(readFileSync(path.resolve(import.meta.dirname, "..", "e2e", "fixtures", "hook-roundtrip.json"), "utf8"));
  for (const { id } of ADAPTERS) {
    test(`[M5] doctor-hook/D5-${id}-has-a-recorded-payload-and-PASSes (D-D5-ALL-AGENTS-1)`, async (t) => {
      assert.ok(Object.hasOwn(SHIPPED, id), id + " has no recorded payload in e2e/fixtures/hook-roundtrip.json");
      const decoded = getAdapter(id).decode(SHIPPED[id].payload);
      assert.equal(decoded.event, SHIPPED[id].event, id);
      assert.equal(decoded.tool?.canonicalName, "Bash", id);
      const r = await checkHookRoundTrip(input(bundle(t, "", { fixture: SHIPPED }), { agent: id, codexConfigDir: path.join(tmpdir(), "cm-no-codex-home") }));
      const detail = getAdapter(id).installMode === "in-process" ? C.D5_IN_PROCESS_DETAIL : C.DOCTOR_PASS_DETAIL; // #1350
      assert.deepEqual(r, { id: "D5", label: C.DOCTOR_LABEL.D5, status: "PASS", detail }, id);
    });
  }

  test("[M5] doctor-hook/D5-payload-cwd-goes-in-the-agent's-own-key (D-D5-ALL-AGENTS-1)", () => {
    assert.deepEqual(payloadFor("opencode", { type: "execute.before", directory: "/tmp/project" }, "/w"), { type: "execute.before", directory: "/w" });
    assert.deepEqual(payloadFor("pi", { type: "tool_call", cwd: "/tmp/project" }, "/w"), { type: "tool_call", cwd: "/w" });
    assert.deepEqual(payloadFor("copilot-cli", { toolName: "bash" }, undefined), { toolName: "bash" });
  });

  test("[M5] doctor-hook/D5-non-claude-shapes: gemini JSON decision, kiro stderr deny, opencode text deny are native", async (t) => {
    const deny = { gemini: JSON.stringify({ decision: "deny", reason: "x" }), "copilot-cli": JSON.stringify({ permissionDecision: "deny", permissionDecisionReason: "x" }) };
    for (const [id, out] of Object.entries(deny)) {
      const r = await checkHookRoundTrip(input(bundle(t, out, { fixture: SHIPPED }), { agent: id }));
      assert.equal(r.status, "PASS", id + " " + r.detail);
    }
    for (const id of ["kiro", "opencode", "pi"]) {
      const r = await checkHookRoundTrip(input(bundle(t, "use ctx_execute", { fixture: SHIPPED, exit: 2 }), { agent: id }));
      assert.equal(r.status, "PASS", id + " " + r.detail);
    }
    const bad = await checkHookRoundTrip(input(bundle(t, "not json", { fixture: SHIPPED }), { agent: "gemini" }));
    assert.equal(bad.status, "FAIL");
  });

  test("[M5] doctor-hook/D5-no-fixture-file-is-UNKNOWN", async (t) => {
    const r = await checkHookRoundTrip(input(bundle(t, native, { fixture: null })));
    assert.equal(r.status, "UNKNOWN");
    assert.ok(r.detail.startsWith("hook fixture ") && r.detail.includes(C.HOOK_FIXTURE_FILE) && r.detail.endsWith(" is absent: the round trip needs it"), r.detail); // D-DOCTOR-ISSUE-1, D-DOCTOR-FIX-1 shorter row
  });

  test("[M5] doctor-hook/D5-codex-hooks-file-and-no-journal-row-is-UNKNOWN-not-trusted (R6)", async (t) => {
    const dir = bundle(t, native);
    const codexDir = path.join(dir, "codex-home");
    mkdirSync(codexDir);
    writeFileSync(path.join(codexDir, C.HOOKS_JSON_FILE), "{}");
    for (const db of [null, dbWith(t, ["claude-code"])]) {
      const r = await checkHookRoundTrip(input(dir, { agent: "codex", codexConfigDir: codexDir, db }));
      assert.deepEqual(r, { id: "D5", label: C.DOCTOR_LABEL.D5, status: "UNKNOWN", detail: C.D5_CODEX_UNTRUSTED_DETAIL });
    }
  });

  test("[M5] doctor-hook/D5-codex-with-journaled-row-runs-round-trip", async (t) => {
    const dir = bundle(t, native);
    const codexDir = path.join(dir, "codex-home");
    mkdirSync(codexDir);
    writeFileSync(path.join(codexDir, C.HOOKS_JSON_FILE), "{}");
    const r = await checkHookRoundTrip(input(dir, { agent: "codex", codexConfigDir: codexDir, db: dbWith(t, ["codex"]) }));
    assert.equal(r.status, "PASS");
  });

  test("[M5] doctor-hook/D5-codex-without-hooks-file-runs-round-trip (no trust case)", async (t) => {
    const r = await checkHookRoundTrip(input(bundle(t, "garbage"), { agent: "codex" }));
    assert.equal(r.detail, C.D5_SHAPE_DETAIL);
  });

  // D-NI-CODEX-TRUST-3 (tester report, native Codex plugin route, before the user trusts the plugin hooks): the terminal doctor
  // FAILed hook-registered, but ctx_doctor showed D3/D4/D5 PASS while `cat` still ran. The plugin route leaves no hooks.json in
  // CODEX_HOME, so the D5 trust sub-case never ran, and the round trip calls hook.mjs itself, which proves nothing about Codex.
  // D5 now asks Codex (hooks/list) the way the terminal doctor does. The fake app-server reports the 0.156.1 hash (plain)
  // and, with FAKE_COMPOSITE=1, the 0.166 hash ("<hook hash>/<plugin hash>").
  const SKIP_SH = { skip: process.platform === "win32" && "fake codex is an sh script" };
  function nativeCodex(t, { toml = "", composite = false, fake = true } = {}) {
    const dir = bundle(t, native);
    const codexHome = path.join(dir, "codex-home");
    mkdirSync(codexHome);
    if (toml !== "") writeFileSync(path.join(codexHome, "config.toml"), toml);
    const bin = fake ? fakeCodexBin(dir, process.execPath) : path.join(dir, "no-codex-bin");
    const env = { PATH: [bin, "/usr/bin", "/bin"].join(path.delimiter), CODEX_HOME: codexHome, ...(composite ? { FAKE_COMPOSITE: "1" } : {}) };
    return input(dir, { agent: "codex", env, codexConfigDir: codexHome, worktree: dir });
  }

  for (const [format, composite] of [["0.156.1 hash", false], ["0.166 hash", true]]) {
    test(`[D-NI-CODEX-TRUST-3] D5 native codex plugin, hooks untrusted (${format}): FAIL, same detail as the terminal doctor, fix names context-mode setup`, SKIP_SH, async (t) => {
      const r = await checkHookRoundTrip(nativeCodex(t, { composite }));
      assert.equal(r.status, "FAIL", JSON.stringify(r));
      assert.equal(r.detail, "codex lists 4 of 4 context-mode plugin hooks untrusted, so they do not run; run: context-mode setup");
      assert.equal(r.fixCommand, "context-mode setup --agents codex");
    });

    test(`[D-NI-CODEX-TRUST-3] D5 native codex plugin, hooks trusted (${format}): PASS`, SKIP_SH, async (t) => {
      const r = await checkHookRoundTrip(nativeCodex(t, { composite, toml: trustedToml() }));
      assert.deepEqual(r, { id: "D5", label: C.DOCTOR_LABEL.D5, status: "PASS", detail: C.DOCTOR_PASS_DETAIL });
    });
  }

  test("[D-NI-CODEX-TRUST-3] D5 native codex plugin: one untrusted hook of four is a FAIL that counts it", SKIP_SH, async (t) => {
    const lines = trustedToml().split("\n\n");
    const r = await checkHookRoundTrip(nativeCodex(t, { toml: lines.slice(1).join("\n\n") }));
    assert.equal(r.status, "FAIL");
    assert.match(r.detail, /^codex lists 1 of 4 /);
  });

  // D-1483-CODEX-UPDATE-1 (#1483, codex-cli 0.177.1 live): Codex hashes every file of the plugin root
  // (codex-rs/hooks/src/engine/plugin_fingerprint.rs) and checks it at each hook run (plugin_trust.rs). Each release changes
  // the bundle, so after each plugin update Codex lists all 4 hooks "modified" until the user approves them again.
  // trusted_content_hash pins the old bundle; the fake's FAKE_CONTENT is the new one. The detail names Codex's own step.
  const BUNDLE_NOW = "sha256:" + "ab".repeat(32); // the fake's default plugin hash
  const BUNDLE_BEFORE = "sha256:" + "0".repeat(64); // the plugin hash setup trusted, one release back
  const CODEX_UPDATE_DETAIL = "codex lists 4 of 4 context-mode plugin hooks modified, so they do not run; Codex asks to approve plugin hooks again after each plugin update: type /hooks in Codex or restart Codex and pick \"Trust all and continue\", or run: context-mode setup";

  test("[D-1483-CODEX-UPDATE-1] D5 native codex plugin, hooks trusted for the bundle on disk (0.166 hash): PASS", SKIP_SH, async (t) => {
    const r = await checkHookRoundTrip(nativeCodex(t, { composite: true, toml: trustedToml(BUNDLE_NOW) }));
    assert.deepEqual(r, { id: "D5", label: C.DOCTOR_LABEL.D5, status: "PASS", detail: C.DOCTOR_PASS_DETAIL });
  });

  test("[D-1483-CODEX-UPDATE-1] D5 native codex plugin after a plugin update (Codex lists modified): FAIL that says Codex asks again after each update and names /hooks", SKIP_SH, async (t) => {
    const r = await checkHookRoundTrip(nativeCodex(t, { composite: true, toml: trustedToml(BUNDLE_BEFORE) }));
    assert.equal(r.status, "FAIL", JSON.stringify(r));
    assert.equal(r.detail, CODEX_UPDATE_DETAIL);
    assert.equal(r.fixCommand, "context-mode setup --agents codex");
  });

  test("[D-NI-CODEX-TRUST-3] D5 with no answer from Codex (not on PATH) does not claim untrusted: the round trip decides", async (t) => {
    const r = await checkHookRoundTrip(nativeCodex(t, { fake: false }));
    assert.equal(r.status, "PASS", JSON.stringify(r));
  });

  // D-1323-CODEX-STOP-1 (#1323): "codex: unknown hook event Stop" on each turn while D5 passed, because D5 sent only PreToolUse.
  // D5 now also sends Codex's own Stop payload (rust-v0.166.0 stop.command.input) and checks the reply and hook-errors.log.
  function stopBundle(t, stopBody) {
    const dir = bundle(t, native);
    writeFileSync(path.join(dir, C.HOOK_ENTRY_FILE),
      `import fs from "node:fs";import path from "node:path";let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{const p=JSON.parse(s);` +
      `if(p.hook_event_name!=="Stop"){process.stdout.write(${JSON.stringify(native)});return;}${stopBody}});`);
    return dir;
  }

  test("[D-1323-CODEX-STOP-1] D5 codex: a hook that fails to decode Stop (stderr, hook-errors.log, exit 0) FAILs with the Stop detail", async (t) => {
    const dir = stopBundle(t, `fs.appendFileSync(path.join(process.env.${C.DATA_DIR_ENV},${JSON.stringify(C.HOOK_ERROR_LOG_FILE)}),'{"stage":"decode","message":"codex: unknown hook event Stop"}\\n');process.stderr.write("hooks: decode failed: codex: unknown hook event Stop");`);
    const r = await checkHookRoundTrip(input(dir, { agent: "codex" }));
    assert.deepEqual(r, { id: "D5", label: C.DOCTOR_LABEL.D5, status: "FAIL", detail: C.D5_STOP_DETAIL, fixCommand: C.D5_FIX });
  });

  test("[D-1323-CODEX-STOP-1] D5 codex: a Stop reply outside Codex's Stop schema FAILs with the Stop detail", async (t) => {
    const dir = stopBundle(t, `process.stdout.write(${JSON.stringify(native)});`);
    const r = await checkHookRoundTrip(input(dir, { agent: "codex" }));
    assert.equal(r.detail, C.D5_STOP_DETAIL);
  });

  test("[D-1323-CODEX-STOP-1] D5 codex: the Stop probe carries every field of Codex's Stop input; a Codex Stop reply PASSes", async (t) => {
    const keys = ["cwd", "hook_event_name", "last_assistant_message", "model", "permission_mode", "session_id", "stop_hook_active", "transcript_path", "turn_id"];
    assert.deepEqual(Object.keys(codexStopPayload("/w")).sort(), keys);
    const dir = stopBundle(t, `process.stdout.write(${JSON.stringify(JSON.stringify({ continue: true }))});`);
    const r = await checkHookRoundTrip(input(dir, { agent: "codex" }));
    assert.equal(r.status, "PASS", r.detail);
  });

  test("[M5] doctor-hook/codexHookJournaled-filters-agent-codex", (t) => {
    assert.equal(codexHookJournaled(null), false);
    assert.equal(codexHookJournaled(dbWith(t, [])), false);
    assert.equal(codexHookJournaled(dbWith(t, ["claude-code", "gemini"])), false);
    assert.equal(codexHookJournaled(dbWith(t, ["claude-code", "codex"])), true);
  });

  test("[M5] doctor-hook/D5-passes-agent-flag-and-fixture-payload-on-stdin", async (t) => {
    // The stub JSON.parses stdin (a non-JSON stdin would crash it -> exit 1 -> FAIL), so PASS proves the payload.
    const dir = bundle(t, native);
    writeFileSync(path.join(dir, C.HOOK_ENTRY_FILE),
      `let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{const p=JSON.parse(s);const ok=process.argv[2]===${JSON.stringify(C.AGENT_ARG)}&&process.argv[3]==="codex"&&p.command==="ls";process.stdout.write(p.hook_event_name==="Stop"?"":ok?${JSON.stringify(native)}:"bad");});`);
    const r = await checkHookRoundTrip(input(dir, { agent: "codex" }));
    assert.equal(r.status, "PASS");
  });

  // Finding 3 (Viet, Windows, next.17): the shipped codex fixture had no hook_event_name, so the real hook said
  // "decode failed: codex: unknown hook event undefined". Every shipped fixture runs through the built hook of its host,
  // and its keys must equal the recorded native PreToolUse payload the adapter tests use (e2e/fixtures/<host>/<ver>/).
  test("[D-D5-FIXTURE-1] D5 sends the fixture with the project worktree as cwd, so the hook finds a repository", async (t) => {
    const dir = bundle(t, native);
    writeFileSync(path.join(dir, C.HOOK_ENTRY_FILE),
      `let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{const p=JSON.parse(s);process.stdout.write(p.cwd===${JSON.stringify("/the/worktree")}?${JSON.stringify(native)}:"bad");});`);
    const r = await checkHookRoundTrip(input(dir, { worktree: "/the/worktree" }));
    assert.equal(r.status, "PASS");
  });

  describe("shipped fixtures through the built hook (D-D5-FIXTURE-1)", () => {
    const REPO = path.resolve(import.meta.dirname, "..");
    let out;
    let fixtures;
    let buildTicks = 0;
    before(async () => {
      out = mkdtempSync(path.join(tmpdir(), "cm-d5-fixture-build-"));
      const tick = setInterval(() => buildTicks++, 5);
      // Async on purpose (D-D5-SYNC-BUILD-1): a spawnSync here stops the timers of the D5 round trips running beside it.
      await promisify(execFile)(process.execPath, [path.join(REPO, "build", "build.mjs"), "--out", out], { encoding: "utf8" });
      clearInterval(tick);
      fixtures = JSON.parse(readFileSync(path.join(out, C.HOOK_FIXTURE_DIR, C.HOOK_FIXTURE_FILE), "utf8"));
    });

    // D-D5-SYNC-BUILD-1 (release runs of next.33 and next.34, macos-latest node 26): this block runs beside the D5 round
    // trips (CONC). A build that stops the event loop for more than HOOK_TIMEOUT_MS lets each round trip's 5 s timer fire
    // before its "close" event, so a fast hook reads as killed: "timeout" and D5 FAILs with the shape detail. The loop must turn.
    test("the fixture build lets the event loop run, so the D5 round trips beside it keep their timers (D-D5-SYNC-BUILD-1)", () => {
      assert.ok(buildTicks > 0, "the event loop stood still for the whole build");
    });
    after(() => rmSync(out, { recursive: true, force: true }));

    function recordedPreToolUse(host) {
      const root = path.join(REPO, "e2e", "fixtures", host);
      const versions = readdirSync(root).sort().filter((v) => existsSync(path.join(root, v, "PreToolUse.json")));
      assert.ok(versions.length > 0, host + " has no recorded PreToolUse payload");
      return JSON.parse(readFileSync(path.join(root, versions[versions.length - 1], "PreToolUse.json"), "utf8"));
    }

    test("every shipped fixture has the key set of the recorded native PreToolUse payload", () => {
      // D-D5-ALL-AGENTS-1: every agent has hooks, so every agent has a recorded payload; claude-code and codex have host recordings.
      assert.deepEqual(Object.keys(fixtures).sort(), ADAPTERS.map((r) => r.id).sort());
      for (const host of ["claude-code", "codex"]) {
        const entry = fixtures[host];
        assert.equal(entry.payload.hook_event_name, "PreToolUse", host);
        assert.deepEqual(Object.keys(entry.payload).sort(), Object.keys(recordedPreToolUse(host)).sort(), host);
        assert.equal(entry.payload.tool_name, recordedPreToolUse(host).tool_name, host);
      }
    });

    // D-1323-CODEX-STOP-1 (#1323): the built hook answers Codex's Stop with the empty reply and logs no hook error.
    test("the built hook passes the D5 Codex Stop probe (#1323)", async () => {
      const home = realpathSync(mkdtempSync(path.join(tmpdir(), "cm-d5-stop-built-")));
      try {
        const detail = await codexStopDetail({ agent: "codex", bundleDir: out, env: { PATH: process.env.PATH ?? "" }, signal: new AbortController().signal, worktree: home }, 30_000);
        assert.equal(detail, null);
      } finally {
        rmSync(home, { recursive: true, force: true });
      }
    });

    test("every shipped fixture passes the built hook of its host: exit 0, no decode error, allow", () => {
      for (const [host, entry] of Object.entries(fixtures)) {
        const home = realpathSync(mkdtempSync(path.join(tmpdir(), "cm-d5-fixture-home-")));
        try {
          spawnSync("git", ["init", "-q", home]);
          const env = { PATH: process.env.PATH ?? "", HOME: home, USERPROFILE: home, CODEX_HOME: path.join(home, ".codex"), CLAUDE_PROJECT_DIR: home };
          const r = spawnSync(process.execPath, [path.join(out, C.HOOK_ENTRY_FILE), C.AGENT_ARG, host], {
            input: JSON.stringify(payloadFor(host, entry.payload, home)), encoding: "utf8", env, cwd: home,
          });
          assert.equal(r.status, 0, host + " " + r.stderr);
          assert.ok(!r.stderr.includes("decode failed"), host + " " + r.stderr);
          assert.equal(r.stdout, "", host + " expected allow, got " + r.stdout);
          const log = path.join(home, ".context-mode", "hook-errors.log");
          assert.equal(existsSync(log) ? readFileSync(log, "utf8") : "", "", host + " logged a hook error");
        } finally {
          rmSync(home, { recursive: true, force: true });
        }
      }
    });
  });
});

describe("ADR-0010 D8 heal: lossless heal and rename-aside", { concurrency: CONC }, () => {
  // Unit tests for src/core/ops/db-heal.ts (impl/07 §5 step 7, ADR-0010 D8, impl/02 §7 owners.ts).
  // healD8 runs only after D8's integrity_check failed. Sole live owner -> healLossless (read-only open,
  // VACUUM INTO <db>.heal, REINDEX, verify, rename over). Else, or if that throws -> rename context.db,
  // -wal, -shm aside as <file>.<ts>.bak and recreate an empty context.db via openDb.


  const ROWS = 400;
  const FAILED_ROW = Object.freeze({ id: "D8", label: "context.db", status: "FAIL", detail: C.D8_INTEGRITY_DETAIL, fixCommand: C.D8_INTEGRITY_FIX });

  function project(configDir) {
    const projectKey = "healproj00000000";
    const projectDir = join(configDir, "projects", projectKey);
    return { projectKey, projectDir, dbPath: join(projectDir, "context.db"), worktree: configDir, containmentRoot: configDir, agent: "claude-code", source: "spawn-cwd" };
  }

  // A real context.db plus a test table whose index we break: rows stay readable, the index does not.
  async function seed(t) {
    const configDir = mkdtempSync(join(tmpdir(), "cm-dbheal-"));
    t.after(() => rmSync(configDir, { recursive: true, force: true }));
    const p = project(configDir);
    const db = await openDb(p);
    db.raw.exec("CREATE TABLE heal_rows(n INTEGER, s TEXT); CREATE INDEX heal_rows_s ON heal_rows(s);");
    const ins = db.raw.prepare("INSERT INTO heal_rows VALUES (?, ?)");
    for (let i = 1; i <= ROWS; i += 1) ins.run(i, "row" + String(i).padStart(4, "0"));
    closeDb(db);
    return { configDir, p };
  }

  // Flip one byte of a key inside the index b-tree (the last copy of the text is in the index page).
  function breakIndex(dbPath) {
    const b = readFileSync(dbPath);
    const at = b.lastIndexOf(Buffer.from("row0399"));
    assert.ok(at > 0);
    b[at + 3] = 0x78;
    writeFileSync(dbPath, b);
  }

  // Overwrite the index root page: VACUUM INTO then fails with "malformed".
  function smashIndex(dbPath) {
    const d = new DatabaseSync(dbPath, { readOnly: true });
    const root = d.prepare("SELECT rootpage FROM sqlite_schema WHERE name = 'heal_rows_s'").get().rootpage;
    const pageSize = d.prepare("PRAGMA page_size").get().page_size;
    d.close();
    const b = readFileSync(dbPath);
    b.fill(0x41, (root - 1) * pageSize, root * pageSize);
    writeFileSync(dbPath, b);
  }

  function integrity(dbPath) {
    const d = new DatabaseSync(dbPath, { readOnly: true });
    try { return d.prepare(C.PRAGMA_INTEGRITY_CHECK).all().map((r) => r.integrity_check); } finally { d.close(); }
  }

  function count(dbPath) {
    const d = new DatabaseSync(dbPath, { readOnly: true });
    try { return d.prepare("SELECT count(*) AS n FROM heal_rows").get().n; } finally { d.close(); }
  }

  test("fixture: breakIndex makes integrity_check fail while every row stays readable", async (t) => {
    const { p } = await seed(t);
    breakIndex(p.dbPath);
    assert.notDeepEqual(integrity(p.dbPath), [C.INTEGRITY_OK]);
    assert.equal(count(p.dbPath), ROWS);
  });

  test("sole live owner -> healed (lossless): PASS, integrity ok, zero data loss on non-corrupt rows", async (t) => {
    const { configDir, p } = await seed(t);
    writeOwnerPid(configDir, p.projectKey, "srv-me");
    breakIndex(p.dbPath);
    const row = await healD8({ project: p, configDir, serverId: "srv-me", row: FAILED_ROW });
    assert.equal(row.id, "D8");
    assert.equal(row.status, "PASS");
    assert.equal(row.detail, C.D8_HEALED_LOSSLESS_DETAIL);
    assert.equal(row.fixCommand, undefined);
    assert.deepEqual(integrity(p.dbPath), [C.INTEGRITY_OK]);
    assert.equal(count(p.dbPath), ROWS);
    assert.equal(existsSync(p.dbPath + C.HEAL_TMP_SUFFIX), false);
    // The healed file opens through the store at the current schema, in WAL mode.
    const db = await openDb(p);
    assert.equal(db.raw.prepare("PRAGMA user_version").get().user_version, C.SCHEMA_VERSION);
    assert.equal(db.raw.prepare("PRAGMA journal_mode").get().journal_mode, "wal");
    closeDb(db);
    assert.equal(FAILED_ROW.status, "FAIL"); // input row not mutated
  });

  test("not the live owner -> rename aside with <ts>.bak and recreate empty; old data kept", async (t) => {
    const { configDir, p } = await seed(t);
    breakIndex(p.dbPath);
    writeFileSync(p.dbPath + C.DB_WAL_SUFFIX, "");
    const row = await healD8({ project: p, configDir, serverId: "srv-me", row: FAILED_ROW });
    assert.equal(row.status, "FAIL");
    const prefix = "healed by recreate — old data kept at context.db.";
    assert.ok(row.detail.startsWith(prefix));
    const ts = row.detail.slice(prefix.length, -C.HEAL_BACKUP_SUFFIX.length);
    assert.equal(row.detail, C.D8_HEALED_RECREATE_DETAIL(ts));
    const bak = p.dbPath + C.HEAL_TS_SEP + ts + C.HEAL_BACKUP_SUFFIX;
    assert.ok(existsSync(bak));
    assert.equal(count(bak), ROWS);
    assert.ok(existsSync(p.dbPath + C.DB_WAL_SUFFIX + C.HEAL_TS_SEP + ts + C.HEAL_BACKUP_SUFFIX));
    assert.deepEqual(integrity(p.dbPath), [C.INTEGRITY_OK]);
    const db = await openDb(p);
    assert.equal(db.raw.prepare("SELECT count(*) AS n FROM sqlite_schema WHERE name = 'heal_rows'").get().n, 0);
    closeDb(db);
  });

  test("another live owner besides this server -> recreate, never a lossless swap under it", async (t) => {
    const { configDir, p } = await seed(t);
    writeOwnerPid(configDir, p.projectKey, "srv-me");
    writeOwnerPid(configDir, p.projectKey, "srv-other"); // same live pid: a second server
    breakIndex(p.dbPath);
    const row = await healD8({ project: p, configDir, serverId: "srv-me", row: FAILED_ROW });
    assert.equal(row.status, "FAIL");
    assert.ok(readdirSync(p.projectDir).some((n) => n.endsWith(C.HEAL_BACKUP_SUFFIX)));
  });

  test("owner but healLossless throws (VACUUM INTO on a smashed page) -> recreate, no .heal temp left", async (t) => {
    const { configDir, p } = await seed(t);
    writeOwnerPid(configDir, p.projectKey, "srv-me");
    smashIndex(p.dbPath);
    const row = await healD8({ project: p, configDir, serverId: "srv-me", row: FAILED_ROW });
    assert.equal(row.status, "FAIL");
    assert.ok(row.detail.startsWith("healed by recreate"));
    assert.equal(existsSync(p.dbPath + C.HEAL_TMP_SUFFIX), false);
    assert.deepEqual(integrity(p.dbPath), [C.INTEGRITY_OK]);
  });

  // #1585: the lossless heal used to copy the store (VACUUM INTO) and rename the copy over context.db. A row that a
  // hook, an in-process host or a second writer committed after the copy, or through a connection it held, went into
  // the removed file. The heal now runs in place, under SQLite's own write lock, so every such row lands in the store.
  test("[#1585] D-1585-HEAL-IN-PLACE-1: the lossless heal keeps context.db in place; rows a held connection commits before and after it are in the healed store", async (t) => {
    const { configDir, p } = await seed(t);
    writeOwnerPid(configDir, p.projectKey, "srv-me");
    breakIndex(p.dbPath);
    const ino = statSync(p.dbPath).ino;
    const other = new DatabaseSync(p.dbPath, { timeout: C.DB_TIMEOUT_MS }); // a hook process, an in-process host
    t.after(() => { if (other.isOpen) other.close(); });
    other.prepare("INSERT INTO heal_rows VALUES (?, ?)").run(9000, "held-before");
    const row = await healD8({ project: p, configDir, serverId: "srv-me", row: FAILED_ROW });
    assert.equal(row.status, "PASS", row.detail);
    other.prepare("INSERT INTO heal_rows VALUES (?, ?)").run(9001, "held-after");
    other.close();
    assert.equal(statSync(p.dbPath).ino, ino, "the store file is the same file");
    assert.equal(count(p.dbPath), ROWS + 2);
    assert.deepEqual(integrity(p.dbPath), [C.INTEGRITY_OK]);
  });

  // #1424 D-1424-UPKEEP-1: this server's own upkeep may hold the write lock for longer than the heal waits (the VACUUM of an
  // old store). The heal then failed as busy, set the store aside and started an empty one.
  test("#1424: the heal ends this server's own VACUUM and heals the store in place", async (t) => {
    const { configDir, p } = await seed(t);
    writeOwnerPid(configDir, p.projectKey, "srv-me");
    breakIndex(p.dbPath);
    const vacuum = new DatabaseSync(p.dbPath);
    const alive = setInterval(() => {}, 1000);
    try { // closed here, not in t.after: seed's folder goes first there, and Windows removes no open file
      await new Promise((running, failed) => {
        markUpkeep(p.dbPath, async ({ hold }) => {
          vacuum.exec("BEGIN IMMEDIATE");
          const ended = Promise.withResolvers();
          hold(ended.promise, () => { vacuum.exec("ROLLBACK"); ended.resolve(); });
          running();
          await ended.promise;
        });
        buildAfterReply(p.dbPath, failed);
      });
      const row = await healD8({ project: p, configDir, serverId: "srv-me", row: FAILED_ROW });
      assert.equal(row.status, "PASS", row.detail);
      assert.equal(count(p.dbPath), ROWS);
      assert.deepEqual(readdirSync(p.projectDir).filter((n) => n.endsWith(C.HEAL_BACKUP_SUFFIX)), []);
    } finally {
      clearInterval(alive);
      vacuum.close();
    }
  });

  test("#1424: a lock that another process keeps says nothing about the file: the heal leaves the store for the next ctx_doctor", async (t) => {
    const { configDir, p } = await seed(t);
    writeOwnerPid(configDir, p.projectKey, "srv-me");
    breakIndex(p.dbPath);
    const other = new DatabaseSync(p.dbPath);
    try {
      other.exec("BEGIN IMMEDIATE");
      // In a process of its own: the heal waits DB_TIMEOUT_MS in place.
      const code = `import { healD8 } from ${JSON.stringify(pathToFileURL(join(import.meta.dirname, "../src/core/ops/db-heal.ts")).href)};
        console.log(JSON.stringify(await healD8({ project: ${JSON.stringify(p)}, configDir: ${JSON.stringify(configDir)}, serverId: "srv-me", row: ${JSON.stringify(FAILED_ROW)} })));`;
      const { stdout } = await promisify(execFile)(process.execPath, ["--input-type=module", "-e", code], { encoding: "utf8" });
      assert.deepEqual(JSON.parse(stdout), { ...FAILED_ROW });
      assert.equal(count(p.dbPath), ROWS);
      assert.deepEqual(readdirSync(p.projectDir).filter((n) => n.endsWith(C.HEAL_BACKUP_SUFFIX)), []);
    } finally { other.close(); }
  });

  // #1579, #1588: a connection kept for the process (the MCP server's journal writer thread, the in-process hosts'
  // ownJournal) wrote every later row into the file the D8 recreate set aside. Both now open again when the file at
  // the path is a new one, as hookDb does (#1516 D-1516-INPROC-HOOKDB-1).
  const callCtx = (p) => ({ project: p, sessionId: "s-heal", turn: 1, signal: new AbortController().signal, protocolVersion: "" });
  const said = (text) => ({ text, isError: false, sandboxBytes: 0 });
  function bodies(dbPath) {
    const d = new DatabaseSync(dbPath, { readOnly: true });
    try { return d.prepare("SELECT body FROM events WHERE tool = 'ctx_execute' ORDER BY seq").all().map((r) => r.body); } finally { d.close(); }
  }

  test("[#1579] D-1579-WRITER-INODE-1: after the D8 recreate the server's journal writer thread writes the next row into the new context.db", { skip: process.platform === "win32" && "Windows renames no open file: a held handle never sees its store replaced" }, async (t) => {
    const { configDir, p } = await seed(t);
    // The writer thread lives for the process, as in the server: a child process runs it and exits.
    const src = (f) => JSON.stringify(new URL("../src/" + f, import.meta.url).href);
    const script = `
      import { journalWriter } from ${src("core/journal/writer.ts")};
      import { ownCallRow } from ${src("core/journal/append.ts")};
      import { healD8 } from ${src("core/ops/db-heal.ts")};
      import { rmSync, readdirSync } from "node:fs";
      const p = ${JSON.stringify(p)};
      const ctx = { project: p, sessionId: "s-heal", turn: 1, signal: new AbortController().signal, protocolVersion: "" };
      const said = (text) => ownCallRow(p, ctx, "ctx_execute", { text, isError: false, sandboxBytes: 0 });
      const w = journalWriter();
      const out = { before: await w.append(p.dbPath, said("before heal")) };
      out.detail = (await healD8({ project: p, configDir: ${JSON.stringify(configDir)}, serverId: "srv-me", row: ${JSON.stringify(FAILED_ROW)} })).detail;
      out.after = await w.append(p.dbPath, said("after heal"));
      const { DatabaseSync } = await import("node:sqlite");
      const d = new DatabaseSync(p.dbPath, { readOnly: true });
      out.bodies = d.prepare("SELECT body FROM events WHERE tool = 'ctx_execute' ORDER BY seq").all().map((r) => r.body);
      d.close();
      for (const n of readdirSync(p.projectDir)) rmSync(p.projectDir + "/" + n, { recursive: true, force: true });
      out.gone = await w.append(p.dbPath, said("gone")).then(() => "row", (e) => e.code ?? e.message);
      console.log(JSON.stringify(out));
      process.exit(0);
    `;
    const out = JSON.parse(execFileSync(process.execPath, ["--input-type=module", "-e", script], { encoding: "utf8", timeout: 60_000 }));
    assert.ok(out.detail.startsWith("healed by recreate"), out.detail);
    assert.deepEqual(out.bodies, ["after heal"]);
    assert.equal(out.gone, "DB_GONE", "a store that is gone is never created by the writer");
    assert.equal(existsSync(p.dbPath), false);
  });

  test("[#1588] D-1588-OWNJOURNAL-INODE-1: after the D8 recreate the in-process journal writes the next row into the new context.db", { skip: process.platform === "win32" && "Windows renames no open file: a held handle never sees its store replaced" }, async (t) => {
    const { configDir, p } = await seed(t);
    const pi = { ...p, agent: "pi" };
    const j = ownJournal();
    t.after(() => j.close());
    await j(pi, callCtx(pi), "ctx_execute", said("before heal"));
    const row = await healD8({ project: p, configDir, serverId: "srv-me", row: FAILED_ROW });
    assert.ok(row.detail.startsWith("healed by recreate"), row.detail);
    await j(pi, callCtx(pi), "ctx_execute", said("after heal"));
    assert.deepEqual(bodies(p.dbPath), ["after heal"]);
  });
});

describe("ADR-0010 doctor report text", { concurrency: CONC }, () => {
  // Spec: docs/architecture/modules/07-tools-ops.md (exports buildReport). 14a GP11/redact-secrets-in-debug-report
  // (#1144) and GP11/redact-secrets-in-doctor-output (#1141): a token-shaped env value must never
  // appear verbatim in a doctor/debug report.


  test("[M5] report/redact-secrets-in-debug-report: a token-shaped env var is redacted (#1144)", () => {
    const out = buildReport({ env: { SOME_API_TOKEN: "sk-abcdef0123456789" }, rows: [] });
    assert.ok(!out.includes("sk-abcdef0123456789"));
  });

  test("[M5] report/redact-secrets-in-doctor-output: X_TOKEN=abc is absent from the output (#1141)", () => {
    const out = buildReport({ env: { X_TOKEN: "abc" }, rows: [] });
    assert.ok(!out.includes("abc"));
  });

  test("[M5] report/non-secret-env-values-pass-through", () => {
    const out = buildReport({ env: { NODE_ENV: "test" }, rows: [] });
    assert.ok(out.includes("test"));
  });
});

describe("ADR-0010 upgrade step 4b: SHA256SUMS check", { concurrency: CONC }, () => {
  // Spec: docs/architecture/modules/07-tools-ops.md §6 step 4b + Errors, docs/architecture/modules/13-build-release.md §4,
  // DEVIATIONS D-M5-U3-1. verifySums(dir) checks every file of the fetched tree against
  // <dir>/SHA256SUMS ("<hex>  <relative/posix/path>\n", sha256); any mismatch throws
  // CtxError BUNDLE_HASH_MISMATCH.


  function tmp(t) {
    const dir = mkdtempSync(path.join(tmpdir(), "cm-verify-sums-"));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    return dir;
  }

  const sha = (s) => createHash("sha256").update(s).digest("hex");

  // Same shape build/hash.mjs writes (impl/13 §4): sorted POSIX paths, two spaces, "\n" per line.
  function tree(t, files) {
    const dir = tmp(t);
    for (const [rel, body] of Object.entries(files)) {
      const abs = path.join(dir, ...rel.split("/"));
      mkdirSync(path.dirname(abs), { recursive: true });
      writeFileSync(abs, body);
    }
    return dir;
  }
  function writeSums(dir, files) {
    const lines = Object.keys(files).sort().map((rel) => `${sha(files[rel])}  ${rel}\n`).join("");
    writeFileSync(path.join(dir, "SHA256SUMS"), lines);
  }
  function assertMismatch(fn) {
    assert.throws(fn, (e) => e instanceof CtxError && e.code === "BUNDLE_HASH_MISMATCH"
      && e.message === "Fetched bundle hash does not match SHA256SUMS. Fix: run ctx_upgrade again.");
  }

  const FILES = { "server.mjs": "export {};\n", "hooks/pre.mjs": "hook\n", "a/b/c.json": "{}" };

  test("a matching tree passes (nested dirs, POSIX paths)", (t) => {
    const dir = tree(t, FILES);
    writeSums(dir, FILES);
    assert.equal(verifySums(dir), undefined);
  });

  test("the .git dir of the clone is not checked", (t) => {
    const dir = tree(t, { ...FILES, ".git/HEAD": "ref: refs/heads/release\n" });
    writeSums(dir, FILES);
    assert.equal(verifySums(dir), undefined);
  });

  test("a changed byte throws BUNDLE_HASH_MISMATCH", (t) => {
    const dir = tree(t, FILES);
    writeSums(dir, FILES);
    writeFileSync(path.join(dir, "hooks", "pre.mjs"), "hooK\n");
    assertMismatch(() => verifySums(dir));
  });

  test("a listed file that is missing throws", (t) => {
    const dir = tree(t, FILES);
    writeSums(dir, FILES);
    unlinkSync(path.join(dir, "server.mjs"));
    assertMismatch(() => verifySums(dir));
  });

  test("a file that SHA256SUMS does not list throws", (t) => {
    const dir = tree(t, { ...FILES, "extra.mjs": "x" });
    writeSums(dir, FILES);
    assertMismatch(() => verifySums(dir));
  });

  test("no SHA256SUMS file throws", (t) => {
    const dir = tree(t, FILES);
    assertMismatch(() => verifySums(dir));
  });

  test("a malformed line throws (one space, empty path, bad hex)", (t) => {
    for (const bad of [
      `${sha("x")} server.mjs\n`,
      `${sha("x")}  \n`,
      `${"z".repeat(64)}  server.mjs\n`,
      `${sha("x").slice(0, 10)}  server.mjs\n`,
    ]) {
      const dir = tree(t, { "server.mjs": "x" });
      writeFileSync(path.join(dir, "SHA256SUMS"), bad);
      assertMismatch(() => verifySums(dir));
    }
  });

  test("a duplicate path line throws", (t) => {
    const dir = tree(t, { "server.mjs": "x" });
    writeFileSync(path.join(dir, "SHA256SUMS"), `${sha("x")}  server.mjs\n${sha("x")}  server.mjs\n`);
    assertMismatch(() => verifySums(dir));
  });

  test("an empty tree with an empty SHA256SUMS passes", (t) => {
    const dir = tree(t, {});
    writeSums(dir, {});
    assert.equal(verifySums(dir), undefined);
  });

  test("hex must be the lower-case digest build/hash.mjs writes (D-M5-U3-1)", (t) => {
    const dir = tree(t, { "server.mjs": "x" });
    writeFileSync(path.join(dir, "SHA256SUMS"), `${sha("x").toUpperCase()}  server.mjs\n`);
    assertMismatch(() => verifySums(dir));
  });

  // review-M5 open note, D-M6-V1-1: the walk takes only regular files and dirs; a symlink is a mismatch,
  // even when the target's bytes match the listed hash.
  test("a symlink to a file whose bytes match still throws (D-M6-V1-1)", (t) => {
    const dir = tree(t, FILES);
    const outside = tmp(t);
    writeFileSync(path.join(outside, "server.mjs"), FILES["server.mjs"]);
    unlinkSync(path.join(dir, "server.mjs"));
    symlinkSync(path.join(outside, "server.mjs"), path.join(dir, "server.mjs"));
    writeSums(dir, FILES);
    assertMismatch(() => verifySums(dir));
  });

  test("a symlink to a dir throws (D-M6-V1-1)", (t) => {
    const dir = tree(t, FILES);
    const outside = tree(t, { "c.json": "{}" });
    rmSync(path.join(dir, "a", "b"), { recursive: true });
    symlinkSync(outside, path.join(dir, "a", "b"));
    writeSums(dir, FILES);
    assertMismatch(() => verifySums(dir));
  });

  test("a symlinked SHA256SUMS throws (D-M6-V1-1)", (t) => {
    const dir = tree(t, FILES);
    const outside = tmp(t);
    writeSums(outside, FILES);
    symlinkSync(path.join(outside, "SHA256SUMS"), path.join(dir, "SHA256SUMS"));
    assertMismatch(() => verifySums(dir));
  });
});

describe("ADR-0010 ctx_doctor tool: all checks and order", { concurrency: CONC }, () => {
  // Spec: docs/architecture/modules/07-tools-ops.md §5 (ctxDoctor ToolDef + runDoctorChecks), ADR-0010, TECH-SPEC §6.2 GP11;
  // DEVIATIONS D-M5-arch-3/4/5, D-M5-D6-1 (test drives runDoctorChecks(ctx, adapter, host), the impl/07 shape).
  // D8 is one row whose detail names which of stale-schema / integrity_check failed (A-T5).


  const KEY = "d".repeat(16);
  const ORDER = ["D1", "D2", "D3", "D4", "D5", "D5b", "D6", "D7", "D8", "D9", "D10", "D11"];

  function tmp(t) {
    const dir = mkdtempSync(path.join(tmpdir(), "cm-doctor-"));
    t.after(() => rmTempDir(dir)); // D-WIN-RM-RETRY-1
    return dir;
  }

  function ctxFor(home, agent = "claude-code") {
    const projectDir = path.join(home, ".context-mode", "projects", KEY);
    const source = getAdapter(agent).projectSource;
    return {
      project: { projectKey: KEY, projectDir, dbPath: path.join(projectDir, "context.db"), worktree: home, containmentRoot: home, agent, source },
      sessionId: "s1", turn: 1, signal: new AbortController().signal, protocolVersion: "2025-06-18",
    };
  }

  async function doctor(home, agent = "claude-code", extraEnv = {}) {
    const ctx = ctxFor(home, agent);
    const host = { env: { HOME: home, USERPROFILE: home, PATH: process.env.PATH ?? "", ...extraEnv }, bundleDir: path.join(home, "no-bundle"), piCwd: undefined };
    return { ctx, rows: await runDoctorChecks(ctx, getAdapter(agent), host) };
  }

  const put = (file, value) => {
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, typeof value === "string" ? value : JSON.stringify(value), "utf8");
  };

  // #1448: Pi runs the extension in Bun; Bun reports its node-compat string (v24.3.0) as process.version. ctx_execute and the
  // MCP server run on the PATH node (D-R44-OC-HOSTNODE-1), so D2 checks that node and names Bun as the host. No false FAIL.
  test("[#1448] doctor D2 under Pi on Bun checks the PATH node, not Bun's node-compat version", async (t) => {
    const home = tmp(t);
    const pre = path.join(home, "fake-bun.cjs");
    writeFileSync(pre, "Object.defineProperty(process, 'version', { value: 'v24.3.0' }); Object.defineProperty(process.versions, 'bun', { value: '1.3.14', enumerable: true });");
    const repo = path.join(import.meta.dirname, "..");
    const script = path.join(home, "d2.mjs");
    writeFileSync(script, [
      `import { runDoctorChecks } from ${JSON.stringify(pathToFileURL(path.join(repo, "src/core/tools/doctor.ts")).href)};`,
      `import { getAdapter } from ${JSON.stringify(pathToFileURL(path.join(repo, "src/adapters/table.ts")).href)};`,
      "const ctx = JSON.parse(process.argv[2]); ctx.signal = new AbortController().signal;",
      "const host = { env: { HOME: ctx.project.worktree, USERPROFILE: ctx.project.worktree, PATH: process.env.PATH }, bundleDir: ctx.project.worktree + '/no-bundle', piCwd: ctx.project.worktree };",
      "const rows = await runDoctorChecks(ctx, getAdapter('pi'), host);",
      "process.stdout.write(JSON.stringify(rows.find((r) => r.id === 'D2')));",
    ].join("\n"));
    const r = spawnSync(process.execPath, ["--require", pre, script, JSON.stringify({ ...ctxFor(home, "pi"), signal: undefined })], { encoding: "utf8", env: { ...process.env, HOME: home, USERPROFILE: home }, timeout: 60000 });
    assert.equal(r.status, 0, r.stderr.slice(0, 400));
    const d2 = JSON.parse(r.stdout);
    assert.equal(d2.status, "PASS", `D2 must not FAIL on Bun's node-compat v24.3.0 when the PATH node is ${process.version}: ${d2.detail}`);
    assert.ok(d2.detail.includes("Bun 1.3.14"), d2.detail);
    assert.ok(d2.detail.includes(process.version), `D2 names the PATH node that runs ctx_execute and the server: ${d2.detail}`);
  });

  // #1530 (Claude Code cloud session, 2.2.20, linux-x64): the image puts Node 22 at /opt/node22/bin first on PATH; D2 said
  // "you have v22.23.5" and "Fix: nvm install 24, or install it from https://nodejs.org". The reporter ran nvm install 24 and
  // the server stayed on Node 22: it runs on the node first on PATH, and only a restart starts it again. ADR-0010 D2: D2
  // reports which runtime is actually executing. So the FAIL names the node file that runs, and the fix names the steps
  // that take effect: Node 24 first on PATH, then a restart. D-NODE-OLD-1: the hook, cli and setup say the same one text.
  test("[#1530] doctor D2 on Node v22.23.5 names the node file that runs, and the fix puts Node 24 first on PATH and restarts the agent", async (t) => {
    const home = tmp(t);
    const pre = path.join(home, "node22.cjs");
    writeFileSync(pre, "Object.defineProperty(process, 'version', { value: 'v22.23.5' });");
    const repo = path.join(import.meta.dirname, "..");
    const script = path.join(home, "d2.mjs");
    writeFileSync(script, [
      `import { runDoctorChecks } from ${JSON.stringify(pathToFileURL(path.join(repo, "src/core/tools/doctor.ts")).href)};`,
      `import { getAdapter } from ${JSON.stringify(pathToFileURL(path.join(repo, "src/adapters/table.ts")).href)};`,
      "const ctx = JSON.parse(process.argv[2]); ctx.signal = new AbortController().signal;",
      "const host = { env: { HOME: ctx.project.worktree, USERPROFILE: ctx.project.worktree, PATH: process.env.PATH }, bundleDir: ctx.project.worktree + '/no-bundle', piCwd: undefined };",
      "const rows = await runDoctorChecks(ctx, getAdapter('claude-code'), host);",
      "process.stdout.write(JSON.stringify(rows.find((r) => r.id === 'D2')));",
    ].join("\n"));
    const r = spawnSync(process.execPath, ["--require", pre, script, JSON.stringify({ ...ctxFor(home, "claude-code"), signal: undefined })], { encoding: "utf8", env: { ...process.env, HOME: home, USERPROFILE: home }, timeout: 60000 });
    assert.equal(r.status, 0, r.stderr.slice(0, 400));
    const d2 = JSON.parse(r.stdout);
    assert.equal(d2.status, "FAIL", JSON.stringify(d2));
    assert.ok(d2.detail.includes("Context Mode needs Node 24.15.0 or newer; you have v22.23.5"), d2.detail);
    assert.ok(d2.detail.includes(process.execPath), `D2 names the node file that runs (${process.execPath}): ${d2.detail}`);
    assert.ok(d2.fixCommand.includes("first on PATH"), `the fix puts Node 24 first on PATH: ${d2.fixCommand}`);
    assert.ok(d2.fixCommand.includes("restart"), `the fix restarts the agent, so the server starts on Node 24: ${d2.fixCommand}`);
    // D-NODE-OLD-1: one text for D2, the hook, cli and setup.
    assert.equal(`${d2.detail}. Fix: ${d2.fixCommand}.`, formatError("NODE_TOO_OLD", { v: "v22.23.5", file: process.execPath }));
  });

  // #1470: the hook skips a Claude Code settings file that does not parse and says "run ctx_doctor"; doctor names that
  // file in a WARN or FAIL row. A file that parses is named in no row.
  test("#1470: doctor names the Claude Code settings file whose permission rules it could not read", async (t) => {
    const home = tmp(t);
    const bad = path.join(home, ".claude", "settings.local.json");
    put(path.join(home, ".claude", "settings.json"), { permissions: { deny: ["Bash(rm:*)"] } });
    put(bad, '{ "permissions": { "allow": ["Bash(ls)"], }, }');
    const { rows } = await doctor(home);
    const text = (r) => r.detail + " " + (r.fixCommand ?? "");
    const named = rows.filter((r) => text(r).includes(bad));
    assert.equal(named.length, 1, rows.map((r) => r.id + " " + r.status + " " + text(r)).join("\n"));
    assert.ok(named[0].status === "WARN" || named[0].status === "FAIL", named[0].id + " " + named[0].status);
    put(bad, { permissions: { allow: ["Bash(ls)"] } });
    const { rows: ok } = await doctor(home);
    assert.equal(ok.filter((r) => text(r).includes(bad)).length, 0);
  });

  test("[M5] doctor/returns-ten-row-ids-D1-D10 in DOCTOR_CHECK_ORDER", async (t) => {
    const { rows } = await doctor(tmp(t));
    assert.deepEqual(rows.map((r) => r.id), ORDER);
  });

  test("[M5] doctor/D8-stale-schema-and-integrity-check-are-distinct-detail-strings", async (t) => {
    const home = tmp(t);
    const { ctx } = await doctor(home);
    mkdirSync(ctx.project.projectDir, { recursive: true });
    const db = new DatabaseSync(ctx.project.dbPath);
    // stale schema: an older db; a higher one is D-1425-D8-NEWER-1. Above v9 every step only builds an index, which D8
    // passes as "index build pending" (D-1457-AFTER-REPLY-1); v8 lacks the v9 call_id column, so it is stale.
    db.exec("PRAGMA user_version = 8;");
    db.close();
    const stale = (await doctor(home)).rows.find((r) => r.id === "D8");
    assert.equal(stale.status, "FAIL");
    assert.match(stale.detail, /stale schema/);

    // Not a database: integrity cause, healed by recreate (no other owner proof) -> distinct text.
    rmSync(ctx.project.dbPath, { force: true });
    writeFileSync(ctx.project.dbPath, "x".repeat(4096), "utf8");
    const corrupt = (await doctor(home)).rows.find((r) => r.id === "D8");
    assert.ok(!corrupt.detail.includes("stale schema"), corrupt.detail);
    assert.match(corrupt.detail, /healed/);
  });

  test("[D-ORPHAN-WAL-1] ctx_doctor moves an orphan -wal/-shm whole into orphan-<UTC>/, starts a new context.db, the next run PASSes", async (t) => {
    const home = tmp(t);
    const p = ctxFor(home).project;
    mkdirSync(p.projectDir, { recursive: true });
    const { main, wal, shm } = await seedOrphanWal(p);
    const first = (await doctor(home)).rows.find((r) => r.id === "D8");
    assert.equal(first.status, "FAIL", first.detail);
    const kept = readdirSync(p.projectDir).filter((n) => n.startsWith(C.ORPHAN_DIR_PREFIX));
    assert.equal(kept.length, 1, readdirSync(p.projectDir).join(","));
    assert.ok(kept[0].endsWith("Z"), kept[0]);
    const dir = path.join(p.projectDir, kept[0]);
    assert.equal(sha256(readFileSync(path.join(dir, "context.db-wal"))), sha256(wal), "WAL bytes kept unchanged");
    assert.equal(sha256(readFileSync(path.join(dir, "context.db-shm"))), sha256(shm), "SHM bytes kept unchanged");
    for (const need of [path.join(dir, "context.db-wal"), path.join(dir, "context.db-shm"), String(wal.length) + " bytes", p.dbPath, "put the original context.db"]) {
      assert.ok(first.detail.includes(need), need + " missing in: " + first.detail);
    }
    assert.equal(first.fixCommand, C.D8_ORPHAN_HEALED_FIX);
    assert.equal(existsSync(p.dbPath), true, "a new context.db");
    const second = (await doctor(home)).rows.find((r) => r.id === "D8");
    assert.equal(second.status, "PASS", second.detail);
    assert.equal(readdirSync(p.projectDir).filter((n) => n.startsWith(C.ORPHAN_DIR_PREFIX)).length, 1, "second run moves nothing");
    // The restore line works: the original context.db next to the kept WAL reads the canary.
    writeFileSync(path.join(dir, "context.db"), main);
    const back = new DatabaseSync(path.join(dir, "context.db"));
    try { assert.equal(back.prepare("SELECT v FROM canary").get().v, "REAL_WAL_CANARY value=614972"); } finally { back.close(); }
  });

  // Finding 3 part 2 (D-D5-PAST-1): an old line in hook-errors.log is history, not a current failure. The log stays whole.
  test("[D-D5-PAST-1] D5 labels a hook error older than this doctor run as past, with its time", async (t) => {
    const home = tmp(t);
    const log = path.join(home, ".context-mode", "hook-errors.log");
    const old = JSON.stringify({ ts: "2020-01-02T03:04:05.000Z", agent: "opencode", stage: "decode", label: "SyntaxError", message: "fuzz", stack: "s" });
    put(log, old + "\n");
    const { rows } = await doctor(home);
    const d5 = rows.find((r) => r.id === "D5");
    assert.match(d5.detail, /past hook error 2020-01-02T03:04:05\.000Z at decode \(SyntaxError\)/);
    assert.ok(!d5.detail.includes("last hook error"), d5.detail);
    assert.equal(readFileSync(log, "utf8"), old + "\n", "the log file stays whole");
  });

  test("[D-D5-PAST-1] D5 names a hook error newer than the start of this doctor run as the last hook error", async (t) => {
    const home = tmp(t);
    const ts = new Date(Date.now() + 3_600_000).toISOString();
    put(path.join(home, ".context-mode", "hook-errors.log"), JSON.stringify({ ts, agent: "codex", stage: "decode", label: "Error", message: "m", stack: "s" }) + "\n");
    const { rows } = await doctor(home);
    const d5 = rows.find((r) => r.id === "D5");
    assert.match(d5.detail, new RegExp("last hook error " + ts.replace(/\./g, "\\.") + " at decode \\(Error\\)"));
    assert.ok(!d5.detail.includes("past hook error"), d5.detail);
  });

  test("[M5] doctor/D9-empty-index-is-not-FAIL", async (t) => {
    const { rows } = await doctor(tmp(t));
    const d9 = rows.find((r) => r.id === "D9");
    assert.equal(d9.status, "PASS");
    assert.equal(d9.detail, "0 sources, 0 chunks indexed");
  });

  test("[M5] doctor/D5b-double-fire-detected", async (t) => {
    const home = tmp(t);
    put(path.join(home, ".claude", "settings.json"), { hooks: { PreToolUse: [{ matcher: "Bash", hooks: [] }] } });
    put(path.join(home, ".vscode", "settings.json"), '{ "chat.useClaudeHooks": true }');
    const d5b = (await doctor(home)).rows.find((r) => r.id === "D5b");
    assert.equal(d5b.status, "FAIL");
  });

  // #1494 (real opencode-ai 1.19.6): the native entry plus the package dir setup wrote loaded the plugin twice (2 prompt
  // rows, 2 cmd rows per tool call) while D5b said PASS. A native entry ("context-mode", "context-mode@<tag>") and our
  // package dir in one list is the double fire; one entry alone is not.
  for (const [name, list, want] of [
    ["bare native entry plus our package dir (setup after opencode plugin context-mode --global)", (own) => ["context-mode", own], "FAIL"],
    ["context-mode@next plus our package dir (D-HF-OPENCODE-GATE-1)", (own) => ["context-mode@next", own], "FAIL"],
    ["the bare native entry alone", () => ["context-mode"], "PASS"],
    ["our package dir alone", (own) => [own], "PASS"],
  ]) {
    test(`[#1494] doctor/D5b opencode: ${name} is ${want}`, async (t) => {
      const home = tmp(t);
      put(path.join(home, ".config", "opencode", "opencode.json"), { $schema: "https://opencode.ai/config.json", plugin: list(path.join(home, "no-bundle")) });
      const d5b = (await doctor(home, "opencode")).rows.find((r) => r.id === "D5b");
      assert.equal(d5b.status, want, JSON.stringify(d5b));
    });
  }

  test("[M5] doctor/codex-effective-hooks-state-no-features-hooks-key-means-true (#1153 #1152)", async (t) => {
    const home = tmp(t);
    const row = getAdapter("codex");
    const hooks = {};
    for (const [canonical, native] of Object.entries(row.eventMap)) {
      const group = { hooks: [{ type: "command", command: "node /opt/cm/hook.mjs --agent codex", timeout: 5 }] };
      if (canonical === "PreToolUse" || canonical === "PostToolUse") group.matcher = composeMatcher(row, canonical);
      hooks[native] = [group];
    }
    put(path.join(home, ".codex", "hooks.json"), { hooks });
    // JSON string escapes are TOML basic-string escapes: a Windows path keeps its backslashes (D-M3-F-9 rule).
    const serverArgs = JSON.stringify([path.join(path.dirname(process.argv[1] ?? ""), "server.mjs"), "--agent", "codex"]);
    put(path.join(home, ".codex", "config.toml"), `model = "o1"\n\n[mcp_servers.context-mode]\ncommand = "node"\nargs = ${serverArgs}\nomit_tools_from = ["deferred"]\ndefault_tools_approval_mode = "approve"\n`);
    const d3 = (await doctor(home, "codex")).rows.find((r) => r.id === "D3");
    assert.equal(d3.status, "PASS", d3.detail);
  });

  test("[D-N6-CODEX-HOME-2] doctor/D5 looks for codex hooks.json under CODEX_HOME when it is set", async (t) => {
    const home = tmp(t);
    const codexDir = path.join(home, "codex-home");
    put(path.join(codexDir, "hooks.json"), { hooks: {} });
    const d5 = (await doctor(home, "codex", { CODEX_HOME: codexDir })).rows.find((r) => r.id === "D5");
    assert.equal(d5.status, "UNKNOWN");
    assert.equal(d5.detail, C.D5_CODEX_UNTRUSTED_DETAIL);
    const d5home = (await doctor(home, "codex")).rows.find((r) => r.id === "D5");
    assert.notEqual(d5home.detail, C.D5_CODEX_UNTRUSTED_DETAIL);
  });

  // #1327 (D-1327-CODEX-ENV-1, wwcxbc, Codex Desktop 26.1103, Windows, CODEX_HOME=D:\\Codex\\.codex): Codex Desktop starts the
  // MCP server without CODEX_HOME, the doctor read ~/.codex, found no entry and D3 said FAIL on a good install.
  test("[#1327] the Codex home setup wrote into comes from the setup run manifest (Windows path form); CODEX_HOME still wins", (t) => {
    const home = tmp(t);
    put(path.join(home, ".context-mode", "backups", "2026-11-06T10-00-00-000Z", "manifest.json"), { runId: "a", entries: [{ agent: "codex", file: "C:\\Users\\wwcxbc\\.codex\\config.toml" }] });
    put(path.join(home, ".context-mode", "backups", "2026-11-07T10-00-00-000Z", "manifest.json"), { runId: "b", entries: [{ agent: "kiro", file: "/k/mcp.json" }, { agent: "codex", file: "D:\\Codex\\.codex\\hooks.json" }, { agent: "codex", file: "D:\\Codex\\.codex\\config.toml" }] });
    const env = { HOME: home, USERPROFILE: home };
    assert.equal(codexSetupHomeOf(env, home), "D:\\Codex\\.codex");
    assert.equal(codexRunDirOf(env, home, path.join(home, "no-bundle")), "D:\\Codex\\.codex");
    assert.equal(codexRunDirOf({ ...env, CODEX_HOME: "E:\\x" }, home, path.join(home, "no-bundle")), "E:\\x");
    assert.equal(codexSetupHomeOf(env, tmp(t)), null);
  });

  test("[#1327] doctor/D3 and D4 PASS for a codex entry under a custom Codex home when the server env has no CODEX_HOME", async (t) => {
    const home = tmp(t);
    const codexHome = path.join(home, "Codex", ".codex");
    const toml = path.join(codexHome, "config.toml");
    const serverArgs = JSON.stringify([path.join(path.dirname(process.argv[1] ?? ""), "server.mjs"), "--agent", "codex"]);
    put(toml, `[mcp_servers.context-mode]\ncommand = "node"\nargs = ${serverArgs}\nomit_tools_from = ["deferred"]\ndefault_tools_approval_mode = "approve"\n\n[mcp_servers.context-mode.env]\nCODEX_HOME = ${JSON.stringify(codexHome)}\n`);
    put(path.join(home, ".context-mode", "backups", "r1", "manifest.json"), { runId: "r1", entries: [{ agent: "codex", file: toml, existed: false }] });
    const { rows } = await doctor(home, "codex");
    const d3 = rows.find((r) => r.id === "D3");
    const d4 = rows.find((r) => r.id === "D4");
    assert.ok(!d3.detail.includes("MCP"), d3.detail);
    assert.equal(d4.status, "PASS", d4.detail);
  });

  // D-CODEX-HOME-RUN-1 (tester, candidate baaa3149, Windows, Codex 0.166.0-alpha.5.1): the native plugin sits in
  // <test-home>/.codex/plugins/cache, but the MCP child env has HOME and CODEX_HOME unset. Codex then answers hooks/list for the
  // OS profile home, lists none of our hooks, and D5 said PASS while Codex listed 4 of 4 untrusted in the test home.
  // The fake codex answers for $CODEX_HOME, else <HOME>/.codex, else <FAKE_OS_PROFILE>/.codex, and lists our plugin hooks
  // only where config.toml switches the plugin on.
  const RUN_NATIVE = JSON.stringify({ hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "deny", permissionDecisionReason: "x" } });
  const RUN_SKIP = { skip: process.platform === "win32" && "fake codex is an sh script" };
  function codexRunHome(t, { toml = "", env = {} } = {}) {
    const root = tmp(t);
    const home = path.join(root, "test-home");
    const codexDir = path.join(home, ".codex");
    const bundleDir = path.join(codexDir, "plugins", "cache", "context-mode", "context-mode", "1.0.0");
    generateManifests(bundleDir);
    put(path.join(codexDir, "config.toml"), `[plugins."context-mode@context-mode"]\nenabled = true\n\n${toml}`);
    writeFileSync(path.join(bundleDir, C.HOOK_ENTRY_FILE), `let s="";process.stdin.on("data",(d)=>s+=d).on("end",()=>process.stdout.write(JSON.parse(s).hook_event_name==="Stop"?"":${JSON.stringify(RUN_NATIVE)}));`);
    put(path.join(bundleDir, C.HOOK_FIXTURE_DIR, C.HOOK_FIXTURE_FILE), { codex: { event: "PreToolUse", payload: { hook_event_name: "PreToolUse", tool_name: "Bash", tool_input: { command: "ls" } } } });
    const profile = path.join(root, "os-profile");
    mkdirSync(path.join(profile, ".codex"), { recursive: true });
    const bin = fakeCodexBin(root, process.execPath);
    const hostEnv = { USERPROFILE: home, PATH: [bin, "/usr/bin", "/bin"].join(path.delimiter), FAKE_OS_PROFILE: profile, FAKE_PLUGIN_BY_HOME: "1", ...env };
    const ctx = ctxFor(home, "codex");
    return { home, codexDir, run: async () => runDoctorChecks(ctx, getAdapter("codex"), { env: hostEnv, bundleDir, piCwd: undefined }) };
  }
  const rowOf = (rows, id) => rows.find((r) => r.id === id);

  test("[D-CODEX-HOME-RUN-1] D5 native plugin in <test-home>/.codex, HOME and CODEX_HOME unset, hooks untrusted: FAIL with 4 of 4, never PASS", RUN_SKIP, async (t) => {
    const rows = await codexRunHome(t).run();
    const d5 = rowOf(rows, "D5");
    assert.equal(d5.status, "FAIL", JSON.stringify(d5));
    assert.equal(d5.detail, "codex lists 4 of 4 context-mode plugin hooks untrusted, so they do not run; run: context-mode setup");
    assert.equal(d5.fixCommand, "context-mode setup --agents codex");
  });

  test("[D-CODEX-HOME-RUN-1] D5 native plugin in <test-home>/.codex, HOME and CODEX_HOME unset, hooks trusted: PASS", RUN_SKIP, async (t) => {
    const d5 = rowOf(await codexRunHome(t, { toml: trustedToml() }).run(), "D5");
    assert.deepEqual(d5, { id: "D5", label: C.DOCTOR_LABEL.D5, status: "PASS", detail: C.DOCTOR_PASS_DETAIL });
  });

  test("[D-1483-CODEX-UPDATE-1] ctx_doctor D5 in <test-home>/.codex after a plugin update: FAIL with Codex's own approval step, D3 stays PASS", RUN_SKIP, async (t) => {
    const rows = await codexRunHome(t, { toml: trustedToml("sha256:" + "0".repeat(64)), env: { FAKE_COMPOSITE: "1" } }).run();
    const d5 = rowOf(rows, "D5");
    assert.equal(d5.status, "FAIL", JSON.stringify(d5));
    assert.equal(d5.detail, "codex lists 4 of 4 context-mode plugin hooks modified, so they do not run; Codex asks to approve plugin hooks again after each plugin update: type /hooks in Codex or restart Codex and pick \"Trust all and continue\", or run: context-mode setup");
    assert.equal(rowOf(rows, "D3").status, "PASS", JSON.stringify(rowOf(rows, "D3")));
  });

  test("[D-CODEX-HOME-RUN-1] D3 reads the Codex home the running plugin sits in, not <home>/.codex of another home", RUN_SKIP, async (t) => {
    const s = codexRunHome(t, { env: { USERPROFILE: undefined, HOME: tmp(t) } });
    const d3 = rowOf(await s.run(), "D3");
    assert.equal(d3.status, "PASS", d3.detail);
  });

  test("[D-CODEX-HOME-RUN-1] D5 native plugin: Codex answers for another home than the plugin's: FAIL that names both homes", RUN_SKIP, async (t) => {
    const s = codexRunHome(t, { toml: trustedToml(), env: { FAKE_IGNORE_CODEX_HOME: "1" } });
    const d5 = rowOf(await s.run(), "D5");
    assert.equal(d5.status, "FAIL", JSON.stringify(d5));
    assert.ok(d5.detail.includes(s.codexDir), d5.detail);
    assert.equal(d5.fixCommand, "context-mode setup --agents codex");
  });

  test("[D-CODEX-HOME-RUN-1] D5 native plugin: Codex gives no answer: FAIL, never PASS", RUN_SKIP, async (t) => {
    const d5 = rowOf(await codexRunHome(t, { toml: trustedToml(), env: { FAKE_SILENT: "1" } }).run(), "D5");
    assert.equal(d5.status, "FAIL", JSON.stringify(d5));
    assert.equal(d5.fixCommand, "context-mode setup --agents codex");
  });

  test("[D-CODEX-HOME-RUN-1] D5 native plugin: no codex on PATH: UNKNOWN with the setup fix, never PASS", RUN_SKIP, async (t) => {
    const d5 = rowOf(await codexRunHome(t, { toml: trustedToml(), env: { PATH: "/usr/bin:/bin" } }).run(), "D5");
    assert.equal(d5.status, "UNKNOWN", JSON.stringify(d5));
    assert.equal(d5.fixCommand, "context-mode setup --agents codex");
  });

  test("[D-CODEX-HOME-RUN-1] D5 native plugin switched off in config.toml: Codex lists none of our hooks: FAIL", RUN_SKIP, async (t) => {
    const s = codexRunHome(t, { toml: trustedToml() });
    const file = path.join(s.codexDir, "config.toml");
    writeFileSync(file, readFileSync(file, "utf8").replace("enabled = true", "enabled = false"));
    const d5 = rowOf(await s.run(), "D5");
    assert.equal(d5.status, "FAIL", JSON.stringify(d5));
  });

  test("[M5] doctor/user-hook-timeout-kept (doctor reads, never rewrites settings.json)", async (t) => {
    const home = tmp(t);
    const file = path.join(home, ".claude", "settings.json");
    const body = JSON.stringify({ hooks: { PreToolUse: [{ matcher: "Bash", hooks: [{ timeout: 45 }] }] } });
    put(file, body);
    await doctor(home);
    const { readFileSync } = await import("node:fs");
    assert.equal(readFileSync(file, "utf8"), body);
  });

  test("[M5] doctor/handler-never-isError and no baked paths in the report", async (t) => {
    const home = tmp(t);
    // D-DOCTOR-ISSUE-1: a FAIL writes a report file under HOME, so the test passes a temp HOME, never process.env.
    const { doctorReply } = await import("../src/core/tools/doctor.ts");
    const reply = await doctorReply(ctxFor(home), { env: { HOME: home, USERPROFILE: home, PATH: process.env.PATH ?? "" }, bundleDir: path.join(home, "no-bundle"), piCwd: undefined });
    assert.equal(reply.isError, false);
    assert.ok(reply.text.includes("D10"));
    assert.equal(reply.sandboxBytes, Buffer.byteLength(reply.text, "utf8"));
    assert.ok(!reply.text.includes("/Users/") || reply.text.includes(home), "any path shown must be the live resolved path");
    assert.equal(ctxDoctor.schema.safeParse({ x: 1 }).success, false, "unknown key rejected");
  });

  test("[M7] doctor/cli-command: the ctx_doctor report prints the exact context-mode command to run (ADR-0019 D7)", async (t) => {
    const home = tmp(t);
    const { doctorReply } = await import("../src/core/tools/doctor.ts");
    const reply = await doctorReply(ctxFor(home, "codex"), { env: { HOME: home, USERPROFILE: home, PATH: process.env.PATH ?? "" }, bundleDir: path.join(home, "no-bundle"), piCwd: undefined });
    assert.match(reply.text, /^Run in a terminal: context-mode (doctor|setup) --agents codex$/m);
    if (reply.text.includes("| FAIL |")) assert.match(reply.text, /context-mode setup --agents codex/);
    assert.ok(Buffer.byteLength(reply.text, "utf8") <= 4096, "report stays within REPORT_CAP");
  });

  // D-REPLACE-TRIGGER-CONST-1 (amends D-R48-TRIGGER-1): owner rule "ana kural hicbir zaman flag env kullanmiyoruz".
  // The trigger is the constant 4096, so a CTX_REPLACE_TRIGGER_BYTES the user still sets does nothing. Doctor tells the
  // truth: one INFO line under the table (not a WARN or FAIL row) naming where the value sits; doctor never writes it.
  test("[D-REPLACE-TRIGGER-CONST-1] CTX_REPLACE_TRIGGER_BYTES in the env or a Claude Code settings env block: one INFO line; unset: none", async (t) => {
    const { doctorReply } = await import("../src/core/tools/doctor.ts");
    const NAME = "CTX_REPLACE_TRIGGER_BYTES";
    const linesOf = (text) => text.split("\n").filter((l) => l.includes(NAME));
    const writeEnv = (file, value) => {
      mkdirSync(path.dirname(file), { recursive: true });
      writeFileSync(file, JSON.stringify({ env: { [NAME]: value } }), "utf8");
    };
    async function run(home, worktree, extra = {}) {
      const base = ctxFor(home);
      const ctx = { ...base, project: { ...base.project, worktree, containmentRoot: worktree } };
      const env = { HOME: home, USERPROFILE: home, PATH: process.env.PATH ?? "", CLAUDE_PROJECT_DIR: worktree, ...extra };
      return doctorReply(ctx, { env, bundleDir: path.join(home, "no-bundle"), piCwd: undefined });
    }
    const infoLine = (text, where) => {
      const lines = linesOf(text);
      assert.equal(lines.length, 1, `${where}: one line names ${NAME}\n${text}`);
      const [line] = lines;
      assert.equal(line.startsWith("|"), false, `${where}: an info line, not a table row: ${line}`);
      assert.equal(line.includes("WARN") || line.includes("FAIL"), false, `${where}: INFO, never WARN or FAIL: ${line}`);
      assert.ok(line.includes("4096"), `${where}: names the 4096 B trigger: ${line}`);
      assert.ok(line.includes("ctx_search"), `${where}: says how to read stored output back: ${line}`);
      return line;
    };

    const clean = tmp(t);
    assert.deepEqual(linesOf((await run(clean, clean)).text), [], "unset: no line names the env");

    const procEnv = tmp(t);
    infoLine((await run(procEnv, procEnv, { [NAME]: "8192" })).text, "process env");

    const user = tmp(t);
    const userFile = path.join(user, ".claude", "settings.json");
    writeEnv(userFile, "32768");
    const userBody = readFileSync(userFile, "utf8");
    const project = path.join(user, "proj");
    mkdirSync(project);
    assert.ok(infoLine((await run(user, project)).text, "user settings").includes(userFile), "names the user settings file");
    assert.equal(readFileSync(userFile, "utf8"), userBody, "doctor never writes the settings file");

    const proj = tmp(t);
    const projDir = path.join(proj, "proj");
    const projFile = path.join(projDir, ".claude", "settings.json");
    writeEnv(projFile, "1e9");
    assert.ok(infoLine((await run(proj, projDir)).text, "project settings").includes(projFile), "names the project settings file");
  });
});

describe("ADR-0010 ctx_upgrade tool", { concurrency: CONC }, () => {
  // Spec: docs/architecture/modules/07-tools-ops.md §6 (ctxUpgrade ToolDef, mode "upgrade"|"uninstall", confirmDelete),
  // DEVIATIONS D-M5-U7-4, D-M5-U8-1..3. GP11 rows: keep-user-hooks-on-upgrade (#1239 #1235),
  // opencode-merge-sibling-plugins (#1160), v1 entries removed, no baked paths, rollback works, change table.
  // D-M5-U8-1: the handler takes (input, ToolContext) (impl/07 §6 Export); tests drive runUpgrade(input, deps)
  // with a temp HOME and an injected failing writer.



  function tmp(t) {
    const dir = realpathSync.native(mkdtempSync(path.join(tmpdir(), "cm-upgrade-")));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    return dir;
  }

  function deps(home, agent, extra = {}) {
    return {
      project: { projectKey: "0123456789abcdef", worktree: path.join(home, "repo"), agent },
      env: { HOME: home, USERPROFILE: home, PATH: process.env.PATH },
      signal: new AbortController().signal,
      ...extra,
    };
  }

  test("[M5] upgrade/tool-shape: ctx_upgrade is a write tool with a strict schema", () => {
    assert.equal(ctxUpgrade.name, "ctx_upgrade");
    assert.equal(ctxUpgrade.readOnly, false);
    assert.equal(ctxUpgrade.alwaysLoad, false);
    assert.equal(typeof ctxUpgrade.handler, "function");
    assert.ok(ctxUpgrade.schema.safeParse({}).success);
    assert.ok(!ctxUpgrade.schema.safeParse({ mode: "x" }).success);
    assert.ok(!ctxUpgrade.schema.safeParse({ other: 1 }).success);
  });

  test("[M5] upgrade/keeps-user-hooks-already-present (#1239 #1235)", async (t) => {
    const home = tmp(t);
    const dir = path.join(home, ".claude");
    mkdirSync(dir, { recursive: true });
    const file = path.join(dir, "settings.json");
    writeFileSync(file, JSON.stringify({ hooks: { PreToolUse: [{ matcher: "Foo", hooks: [{ type: "command", command: "my-user-hook", timeout: 42 }] }] } }), "utf8");
    await runUpgrade({ mode: "upgrade" }, deps(home, "claude-code"));
    const after = JSON.parse(readFileSync(file, "utf8"));
    assert.equal(after.hooks.PreToolUse[0].hooks[0].command, "my-user-hook");
    assert.equal(after.hooks.PreToolUse[0].hooks[0].timeout, 42);
  });

  test("[M5] upgrade/removes-v1-entries", async (t) => {
    const home = tmp(t);
    const dir = path.join(home, ".claude");
    mkdirSync(dir, { recursive: true });
    const file = path.join(dir, "settings.json");
    writeFileSync(file, JSON.stringify({ mcpServers: { "context-mode": { command: "node", args: ["v1/server.js"] } }, theme: "dark" }), "utf8");
    const reply = await runUpgrade({ mode: "upgrade" }, deps(home, "claude-code"));
    const after = JSON.parse(readFileSync(file, "utf8"));
    assert.ok(!JSON.stringify(after.mcpServers ?? {}).includes("v1/server.js"));
    assert.equal(after.theme, "dark");
    assert.ok(reply.text.includes("| removed |"), reply.text);
  });

  test("[M5] upgrade/change-table: header, host update row, trailing restart line", async (t) => {
    const home = tmp(t);
    mkdirSync(path.join(home, ".claude"), { recursive: true });
    const reply = await runUpgrade({}, deps(home, "claude-code"));
    assert.equal(reply.isError, false);
    const lines = reply.text.split("\n");
    assert.equal(lines[0], "| Area | Before | After |");
    assert.equal(lines[1], "|---|---|---|");
    assert.ok(lines.includes("| host update |  | claude plugin marketplace update context-mode && claude plugin update context-mode@context-mode |"), reply.text);
    assert.ok(reply.text.endsWith("\n\nrestart needed"));
  });

  test("[M5] upgrade/no-baked-paths: the written config never contains the build machine's own temp path", async (t) => {
    const home = tmp(t);
    mkdirSync(path.join(home, ".claude"), { recursive: true });
    await runUpgrade({ mode: "upgrade" }, deps(home, "claude-code"));
    const text = readFileSync(path.join(home, ".claude", "settings.json"), "utf8");
    assert.ok(!text.includes(process.cwd()), "written config must not bake in the cwd of the process that ran ctx_upgrade");
  });

  test("[M5] upgrade/rollback-on-write-failure-restores-original-file and v1 removals", async (t) => {
    const home = tmp(t);
    mkdirSync(path.join(home, ".codex"), { recursive: true });
    const toml = path.join(home, ".codex", "config.toml");
    const original = 'model = "x"\n\n[mcp_servers.context-mode]\ncommand = "context-mode"\n';
    writeFileSync(toml, original, "utf8");
    const write = () => { throw new Error("forced write failure"); };
    await assert.rejects(() => runUpgrade({ mode: "upgrade" }, deps(home, "codex", { write })), /forced write failure/);
    assert.equal(readFileSync(toml, "utf8"), original, "a failed upgrade leaves the config byte for byte as it was");
  });

  test("[M5] upgrade/uninstall-without-confirmDelete-keeps-user-data (Q16, D-M5-U7-4)", async (t) => {
    const home = tmp(t);
    mkdirSync(path.join(home, ".claude"), { recursive: true });
    const reply = await runUpgrade({ mode: "uninstall" }, deps(home, "claude-code"));
    assert.ok(reply.text.includes("user data kept (confirmDelete not set)"), reply.text);
    for (const area of ["| server |", "| cache |"]) assert.ok(reply.text.includes(area), reply.text);
    assert.ok(reply.text.endsWith("restart needed"));
  });

  test("[M5] upgrade/opencode-merge-sibling-plugins-survive (#1160)", async (t) => {
    const home = tmp(t);
    const dir = path.join(home, ".config", "opencode");
    mkdirSync(dir, { recursive: true });
    const file = path.join(dir, "opencode.json");
    writeFileSync(file, JSON.stringify({ plugin: ["p1", "p2", "p3"] }), "utf8");
    await runUpgrade({ mode: "upgrade" }, deps(home, "opencode"));
    const after = JSON.parse(readFileSync(file, "utf8"));
    assert.deepEqual(after.plugin, ["p1", "p2", "p3"], "native list is never added to");
  });

  // D-R44-UPGRADE-NATIVE-1 (#1309): the release branch is gone. ctx_upgrade clones nothing and names each agent's
  // own update command; an old release-branch entry becomes the npm spec the agent's updater follows.
  for (const [agent, cmd] of [
    ["claude-code", "claude plugin marketplace update context-mode && claude plugin update context-mode@context-mode"],
    ["gemini", "gemini extensions update context-mode"],
    ["qwen", "qwen extensions update context-mode"],
    ["pi", "pi update --extensions"],
    ["opencode", "opencode plugin update"],
    ["copilot-cli", "npm i -g context-mode && context-mode setup --agents copilot-cli"],
    ["vscode", "npm i -g context-mode && context-mode setup --agents vscode"],
    ["kiro", "npm i -g context-mode && context-mode setup --agents kiro"],
  ]) {
    test(`[M5] upgrade/native-update-command ${agent} (#1309)`, async (t) => {
      const home = tmp(t);
      const reply = await runUpgrade({}, deps(home, agent, { env: { HOME: home, USERPROFILE: home, PATH: "" } }));
      assert.ok(reply.text.includes("| host update |  | " + cmd + " |"), reply.text);
      for (const bad of ["#release", "@release", "@next", "git clone"]) assert.ok(!reply.text.includes(bad), reply.text);
      assert.ok(!existsSync(path.join(home, ".context-mode", "plugins")), "no clone dir");
    });
  }

  // #1598 D-1598-ZCODE-UPDATE-1, #1599 D-1599-CODEX-UPDATE-TRUST-1: the update command names the copy the host loads.
  // ZCode and Codex keep a marketplace plugin in <home>/plugins/cache/<marketplace>/<plugin>/<version> (ZCode
  // ~/.zcode/cli/plugins, apps/zcode-cli/docs/usage/10-plugins.md; Codex D-CODEX-HOME-RUN-1). A bundle there is the plugin:
  // ZCode updates it with `zcode plugins update`; Codex re-asks hook trust after each plugin update (D-1483-CODEX-UPDATE-1),
  // so its command ends with the setup run that writes the trust tables. A bundle elsewhere is the npm route.
  test("[#1598] [#1599] hostUpdateCommand: a ZCode or Codex plugin bundle gets the host's plugin update, codex with its trust step; an npm bundle gets npm and setup", async (t) => {
    const { hostUpdateCommand } = await import("../src/core/project/config-dir.ts");
    const home = tmp(t);
    const zcodePlugin = path.join(home, ".zcode", "cli", "plugins", "cache", "context-mode", "context-mode", "2.2.22");
    const codexPlugin = path.join(home, ".codex", "plugins", "cache", "context-mode", "context-mode", "2.2.22");
    const npm = path.join(home, ".npm-global", "lib", "node_modules", "context-mode");
    assert.equal(hostUpdateCommand("zcode", {}, "linux", undefined, zcodePlugin), "zcode plugins update context-mode@context-mode");
    assert.equal(hostUpdateCommand("zcode", {}, "linux", undefined, npm), "npm i -g context-mode && context-mode setup --agents zcode");
    assert.equal(hostUpdateCommand("codex", {}, "linux", undefined, codexPlugin), "codex plugin marketplace upgrade context-mode && context-mode setup --agents codex");
    assert.equal(hostUpdateCommand("codex", {}, "linux", undefined, npm), "npm i -g context-mode && context-mode setup --agents codex");
    assert.equal(hostUpdateCommand("zcode", {}), "zcode plugins update context-mode@context-mode", "no bundle dir: the documented plugin route");
    assert.equal(hostUpdateCommand("gemini", {}, "linux", undefined, npm), "gemini extensions update context-mode", "other agents unchanged");
  });

  // #1665 D-1664-COPILOT-MARKET-D3-1: Copilot CLI keeps a Marketplace plugin in <copilot dir>/installed-plugins/<marketplace>/<plugin>
  // (1.0.129 live; a direct install's marketplace dir is _direct). That copy updates with Copilot's own verbs (`copilot plugin
  // marketplace update [name]`, `copilot plugin update <plugin>@<marketplace>`, 1.0.129 --help); npm + setup would add the
  // standalone MCP entry and hooks beside the plugin.
  test("[#1665] hostUpdateCommand: a Copilot CLI Marketplace bundle gets Copilot's marketplace and plugin update; an npm bundle keeps npm and setup", (t) => {
    const home = tmp(t);
    const market = path.join(home, ".copilot", "installed-plugins", "context-mode", "context-mode");
    const npm = path.join(home, ".npm-global", "lib", "node_modules", "context-mode");
    assert.equal(hostUpdateCommand("copilot-cli", {}, "linux", undefined, market), "copilot plugin marketplace update context-mode && copilot plugin update context-mode@context-mode");
    assert.equal(hostUpdateCommand("copilot-cli", {}, "linux", undefined, npm), "npm i -g context-mode && context-mode setup --agents copilot-cli");
    assert.equal(hostUpdateCommand("copilot-cli", {}, "linux", undefined, path.join(home, ".copilot", "installed-plugins", "_direct", "mksglu--context-mode")),
      "npm i -g context-mode && context-mode setup --agents copilot-cli", "a direct install is not the marketplace route");
    assert.equal(hostUpdateCommand("copilot-cli", {}), C.UPGRADE_HOST_COMMAND["copilot-cli"], "no bundle dir: the documented setup route");
  });

  test("[#1598] [#1599] ctx_upgrade and doctor D1 name the update for the bundle that runs (here the repo, the npm route)", async (t) => {
    const { d1UpdateCommand } = await import("../src/core/tools/doctor.ts");
    for (const agent of ["zcode", "codex"]) {
      const home = tmp(t);
      const cmd = `npm i -g context-mode && context-mode setup --agents ${agent}`;
      const reply = await runUpgrade({}, deps(home, agent, { env: { HOME: home, USERPROFILE: home, PATH: "" } }));
      assert.ok(reply.text.includes("| host update |  | " + cmd + " |"), reply.text);
      const plugin = path.join(home, `.${agent}`, "plugins", "cache", "context-mode", "context-mode", "2.2.22");
      assert.ok(d1UpdateCommand(agent, {}, undefined, undefined, plugin).startsWith(agent === "zcode" ? "zcode plugins update" : "codex plugin marketplace upgrade"));
    }
  });

  // #1338: ctx_upgrade names the update command for the profile in use; a CLAUDE_CONFIG_DIR profile goes in front of each claude command.
  test("[M5] upgrade/claude-code names the CLAUDE_CONFIG_DIR profile in its update command (#1338)", async (t) => {
    const home = tmp(t);
    const cfg = path.join(home, "Library", "Application Support", "orca", "claude-profiles", "7f3a9c", "cfg");
    mkdirSync(cfg, { recursive: true });
    const reply = await runUpgrade({}, deps(home, "claude-code", { env: { HOME: home, USERPROFILE: home, PATH: "", CLAUDE_CONFIG_DIR: cfg } }));
    const q = process.platform === "win32" ? "" : `CLAUDE_CONFIG_DIR='${cfg}' `; // claudeProfileEnv adds no words on Windows (POSIX quoting only)
    assert.ok(reply.text.includes(`| host update |  | ${q}claude plugin marketplace update context-mode && ${q}claude plugin update context-mode@context-mode |`), reply.text);
  });

  // #1338 review: doctor D1 names the same profile-aware update command as ctx_upgrade.
  test("[M5] hostUpdateCommand puts the CLAUDE_CONFIG_DIR profile in front of each claude command and leaves other agents alone (#1338)", () => {
    const q = "CLAUDE_CONFIG_DIR='/p/cfg' ";
    assert.equal(hostUpdateCommand("claude-code", { CLAUDE_CONFIG_DIR: "/p/cfg" }, "darwin"), `${q}claude plugin marketplace update context-mode && ${q}claude plugin update context-mode@context-mode`);
    assert.equal(hostUpdateCommand("claude-code", {}, "darwin"), C.UPGRADE_HOST_COMMAND["claude-code"]);
    assert.equal(hostUpdateCommand("opencode", { CLAUDE_CONFIG_DIR: "/p/cfg" }, "darwin"), C.UPGRADE_HOST_COMMAND.opencode);
    const doctorSrc = readFileSync(new URL("../src/core/tools/doctor.ts", import.meta.url), "utf8");
    assert.ok(doctorSrc.includes("hostUpdateCommand(agent, env, process.platform, hostMajor, bundleDir)"), "D1 still reaches hostUpdateCommand through d1UpdateCommand");
    // #1482: the OpenCode 1.19 loader (hostMajor 1) gets the 1.19 update line; 2.x and no loader keep `opencode plugin update`.
    assert.equal(hostUpdateCommand("opencode", {}, "darwin", 1), "opencode plugin context-mode --global --force");
    assert.equal(hostUpdateCommand("opencode", {}, "darwin", 2), C.UPGRADE_HOST_COMMAND.opencode);
  });

  // #1549: OpenCode 1.19 has no `plugin add` (opencode-ai 1.19.6 prints its usage, 890 B, and exits 1). The ctx_doctor
  // report's repro script and install route, and AGENT_ISSUE.md section 2, gave only that line; on the 1.19 loader
  // (hostMajor 1) the report names the 1.19 install line, as D1 names the 1.19 update line (#1482).
  test("[M5] doctor-issue: on the OpenCode 1.19 loader the report's repro script and install route name the 1.19 install line (#1549)", async (t) => {
    const home = tmp(t);
    const projectDir = path.join(home, ".context-mode", "projects", "0123456789abcdef");
    const body = (hostMajor) => buildIssueBody({
      ctx: {
        project: { projectKey: "0123456789abcdef", projectDir, dbPath: path.join(projectDir, "context.db"), worktree: home, containmentRoot: home, agent: "opencode", source: getAdapter("opencode").projectSource },
        sessionId: "s1", turn: 1, signal: new AbortController().signal, protocolVersion: "2025-06-18", hostMajor,
      },
      adapter: getAdapter("opencode"), env: { HOME: home, USERPROFILE: home, PATH: "" }, bundleDir: home,
      rows: [{ id: "D3", label: "host config", status: "FAIL", detail: "no entry" }], envLine: "Environment: test", table: "| D3 | FAIL |",
    });
    const v1 = await body(1);
    assert.ok(v1.includes("\nopencode plugin context-mode --global\n"), "the 1.19 repro script installs with the 1.19 line:\n" + v1);
    assert.ok(v1.includes("Install route: opencode plugin context-mode --global\n"), v1);
    assert.ok(!v1.includes("opencode plugin add"), "the 1.19 report names the 2.x install line:\n" + v1);
    const v2 = await body(2);
    assert.ok(v2.includes("\nopencode plugin add context-mode\n") && v2.includes("Install route: opencode plugin add context-mode\n"), v2);
    const brief = readFileSync(path.join(import.meta.dirname, "..", ".github", "AGENT_ISSUE.md"), "utf8");
    assert.ok(brief.includes("- OpenCode: `opencode plugin add context-mode` (OpenCode 1.19: `opencode plugin context-mode --global`)"), "AGENT_ISSUE.md section 2 names both OpenCode install lines");
  });

  test("[M5] upgrade/opencode-release-git-entry-becomes-npm-latest, siblings kept (#1309)", async (t) => {
    const home = tmp(t);
    const dir = path.join(home, ".config", "opencode");
    mkdirSync(dir, { recursive: true });
    const file = path.join(dir, "opencode.json");
    writeFileSync(file, JSON.stringify({ plugin: ["p1", C.OPENCODE_GIT_SPEC, "p2"] }), "utf8");
    await runUpgrade({}, deps(home, "opencode"));
    assert.deepEqual(JSON.parse(readFileSync(file, "utf8")).plugin, ["p1", "context-mode@latest", "p2"]);
  });

  test("[M5] upgrade/opencode-release-git-entry-dropped-when-native-npm-entry-exists (#1309)", async (t) => {
    const home = tmp(t);
    const dir = path.join(home, ".config", "opencode");
    mkdirSync(dir, { recursive: true });
    const file = path.join(dir, "opencode.json");
    writeFileSync(file, JSON.stringify({ plugin: [C.OPENCODE_GIT_SPEC, "context-mode@2.1.3"] }), "utf8");
    await runUpgrade({}, deps(home, "opencode"));
    assert.deepEqual(JSON.parse(readFileSync(file, "utf8")).plugin, ["context-mode@2.1.3"]);
  });

  test("[M5] upgrade/pi-release-git-entry-becomes-npm-latest, object fields kept (#1309, pi-2)", async (t) => {
    const home = tmp(t);
    const dir = path.join(home, ".pi", "agent");
    mkdirSync(dir, { recursive: true });
    const file = path.join(dir, "settings.json");
    writeFileSync(file, JSON.stringify({ packages: ["npm:other", { source: C.PI_GIT_PACKAGE, extensions: ["a"] }] }), "utf8");
    await runUpgrade({}, deps(home, "pi"));
    assert.deepEqual(JSON.parse(readFileSync(file, "utf8")).packages, ["npm:other", { source: "npm:context-mode@latest", extensions: ["a"] }]);
  });

  test("[M5] upgrade/pi-native-npm-entry-is-left-alone (#1309, pi-7)", async (t) => {
    const home = tmp(t);
    const dir = path.join(home, ".pi", "agent");
    mkdirSync(dir, { recursive: true });
    const file = path.join(dir, "settings.json");
    const text = JSON.stringify({ packages: ["npm:context-mode@2.1.3"] });
    writeFileSync(file, text, "utf8");
    await runUpgrade({}, deps(home, "pi"));
    assert.equal(readFileSync(file, "utf8"), text);
  });

  test("[M5] upgrade/rollback: a failed config write leaves the old entry in place", async (t) => {
    const home = tmp(t);
    const dir = path.join(home, ".pi", "agent");
    mkdirSync(dir, { recursive: true });
    const file = path.join(dir, "settings.json");
    const text = JSON.stringify({ packages: [C.PI_GIT_PACKAGE] });
    writeFileSync(file, text, "utf8");
    const write = () => { throw new Error("forced write failure"); };
    await assert.rejects(() => runUpgrade({}, deps(home, "pi", { write })));
    assert.equal(readFileSync(file, "utf8"), text);
  });
});

describe("ADR-0010 doctor: hook-runs check per agent (GP11)", { concurrency: CONC }, () => {
  // Spec: https://github.com/mksglu/context-mode/blob/274600e2ffab843e89c1dfa09b0d649e650c962f/docs/v2/OPEN-ITEMS.md H5, docs/architecture/adr/0020-hooks-and-skills-on-every-agent.md (saving effect per host).
  // Doctor hook-runs sends one large shell read, in the host's own wire shape, through the installed hook bundle. It
  // passes only when the answer is that host's saving effect (deny + ctx_execute redirect, or replace + ctx_search
  // line) with the project resolved. A silent hook or a NO_PROJECT hook was a false PASS before: pi before
  // D-HA-PI-PROJECT-1 and vscode before D-HF-VSCODE-PROJECT-1 both answered nothing and doctor said PASS.


  const REPO = path.resolve(import.meta.dirname, "..");
  // The real hook entry stands in for the built bundle: same code path as <pkgDir>/hook.mjs after a build.
  const REAL_HOOK = `import ${JSON.stringify(pathToFileURL(path.join(REPO, "src", "entries", "hook.ts")).href)};\n`;
  const SILENT_HOOK = `process.stdin.resume(); process.stdin.on("end", () => {});\n`;
  // The exact line dispatch step 3 writes when resolveProject throws (D-FU-PS-1), then an allow (no answer).
  const NO_PROJECT_HOOK = `process.stdin.resume(); process.stdin.on("end", () => { process.stderr.write("hooks: no project: NO_PROJECT no project root\\n"); });\n`;

  function sandbox(t, hookSrc) {
    const root = mkdtempSync(path.join(tmpdir(), "cm-hook-runs-"));
    t.after(() => rmSync(root, { recursive: true, force: true }));
    const home = path.join(root, "home");
    const pkgDir = path.join(root, "pkg");
    mkdirSync(home, { recursive: true });
    mkdirSync(pkgDir, { recursive: true });
    writeFileSync(path.join(pkgDir, "hook.mjs"), hookSrc);
    const win = process.platform === "win32" ? { SystemRoot: process.env.SystemRoot, ComSpec: process.env.ComSpec } : {};
    const env = { PATH: process.env.PATH, HOME: home, USERPROFILE: home, ...win };
    return { home, env, reg: buildRegistry({ home, pkgDir, env }) };
  }

  test("H5: doctor hook-runs PASSES on all 11 hosts with the real hook: the large shell read gets the saving effect", (t) => {
    const s = sandbox(t, REAL_HOOK);
    assert.equal(s.reg.length, ADAPTERS.length);
    assert.equal(s.reg.length, 11); // ADR-0026: omp is the 11th row
    for (const row of s.reg) {
      const c = hookRunsCheck(row, s.env);
      assert.equal(c.name, "hook-runs", row.id);
      assert.equal(c.ok, true, row.id + ": " + c.detail);
    }
    // Doctor is read-only: the sample runs in its own temp HOME, never in the user's store.
    assert.equal(existsSync(path.join(s.home, ".context-mode")), false, "doctor wrote into HOME/.context-mode");
  });

  test("H5: doctor hook-runs FAILS on every host when the hook answers nothing (no saving decision)", (t) => {
    const s = sandbox(t, SILENT_HOOK);
    for (const row of s.reg) {
      const c = hookRunsCheck(row, s.env);
      assert.equal(c.ok, false, row.id + " a silent hook is a false PASS");
      assert.ok(c.detail.includes("no saving decision"), row.id + ": " + c.detail);
    }
  });

  test("H5: doctor hook-runs FAILS on every host when the hook cannot resolve the project (NO_PROJECT)", (t) => {
    const s = sandbox(t, NO_PROJECT_HOOK);
    for (const row of s.reg) {
      const c = hookRunsCheck(row, s.env);
      assert.equal(c.ok, false, row.id + " a NO_PROJECT hook is a false PASS");
      assert.ok(c.detail.includes("NO_PROJECT"), row.id + ": " + c.detail);
    }
  });
});

  // serial: withArgv sets process.argv[1] for the doctor
describe("ADR-0010 doctor: setup then doctor round trip (GP11)", () => {
  // Tester report, next.11 (codex-cli 0.156.1, fresh HOME): `setup --yes --agents codex` passes, then ctx_doctor says
  // "D3 FAIL: wrong: MCP entry" and "D4 FAIL: old context-mode config.toml [mcp_servers.context-mode*] section".
  // Setup and doctor must agree on the MCP entry setup writes (D-DOC-RT-1), and D4 must tell a v1 section from ours.


  const REPO = path.resolve(import.meta.dirname, "..");
  const SKILLS = ["ctx-doctor", "ctx-stats", "ctx-upgrade"];
  const HOSTS = ["claude-code", "codex", "copilot-cli", "gemini", "kiro", "omp", "opencode", "pi", "qwen", "vscode", "zcode"]; // ADR-0026: omp is the 11th
  const FILE_HOSTS = ["codex", "copilot-cli", "kiro", "opencode", "vscode", "zcode"]; // setup runs for these
  const ENTRY_HOSTS = ["codex", "kiro", "opencode", "vscode", "zcode"]; // setup writes the MCP/plugin entry into a host config file (copilot-cli: the entry ships in the plugin manifest)

  function sandbox(t) {
    const root = mkdtempSync(path.join(tmpdir(), "cm-doc-rt-"));
    t.after(() => rmSync(root, { recursive: true, force: true }));
    const home = path.join(root, "home");
    const bin = path.join(root, "bin");
    const pkgDir = path.join(root, "prefix", "lib", "node_modules", "context-mode");
    for (const d of [home, bin, pkgDir]) mkdirSync(d, { recursive: true });
    writeFileSync(path.join(pkgDir, "server.mjs"), `
import { createInterface } from "node:readline";
const tools = ${JSON.stringify([...TOOL_ORDER])};
createInterface({ input: process.stdin }).on("line", (l) => {
  const m = JSON.parse(l);
  if (m.id === undefined) return;
  const result = m.method === "initialize"
    ? { protocolVersion: "2025-06-18", capabilities: { tools: {} }, serverInfo: { name: "context-mode", version: "2.0.0" } }
    : { tools: tools.map((name) => ({ name, inputSchema: { type: "object" } })) };
  process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: m.id, result }) + "\\n");
});
`);
    writeFileSync(path.join(pkgDir, "hook.mjs"), `let s = ""; process.stdin.on("data", (d) => { s += d; }); process.stdin.on("end", () => { const p = JSON.parse(s); if (!JSON.stringify(p).includes("context-mode-doctor-hook-runs")) return; const t = "deny: run ctx_execute; ctx_search( finds the rest"; process.stderr.write(t + "\\n"); process.stdout.write(JSON.stringify({ decision: "deny", reason: t })); });\n`);
    writeFileSync(path.join(pkgDir, "package.json"), JSON.stringify({ name: "context-mode", version: "2.0.0" }));
    generateManifests(pkgDir);
    for (const dir of ["skills", "pi/skills", "claude-code/skills"]) for (const s of SKILLS) cpSync(path.join(REPO, "skills", s), path.join(pkgDir, dir, s), { recursive: true });
    if (process.platform === "win32") writeFileSync(path.join(bin, "copilot.cmd"), "@echo context-mode\r\n");
    else writeFileSync(path.join(bin, "copilot"), "#!/bin/sh\necho context-mode\n", { mode: 0o755 });
    const win = process.platform === "win32" ? { SystemRoot: process.env.SystemRoot, ComSpec: process.env.ComSpec } : {};
    const env = { PATH: [bin, "/usr/bin", "/bin"].join(path.delimiter), HOME: home, USERPROFILE: home, CM_HOOK_OVERHEAD_BUDGET_MS: "60000", ...win };
    return { root, home, pkgDir, env, tmp: path.join(root, "tmp") };
  }

  // The doctor runs inside the server: process.argv[1] is the bundle the host launched.
  async function asServer(pkgDir, fn) {
    const was = process.argv[1];
    process.argv[1] = path.join(pkgDir, "server.mjs");
    try { return await fn(); } finally { process.argv[1] = was; }
  }

  const d3Parts = (row) => row.detail.split(":")[0] === "wrong" ? row.detail.replace("wrong: ", "").split(", ") : [];

  test("[D-DOC-RT-1] codex: setup --yes --agents codex, then D3 and D4 PASS on a fresh HOME", async (t) => {
    const s = sandbox(t);
    mkdirSync(s.tmp, { recursive: true });
    const res = await runSetup({ home: s.home, pkgDir: s.pkgDir, env: s.env, agents: ["codex"], runId: "r1" });
    assert.equal(res.exitCode, 0, JSON.stringify(res.agents));
    const row = getAdapter("codex");
    const d3 = await asServer(s.pkgDir, () => checkHostConfig(row, s.env, s.home));
    assert.deepEqual([d3.status, d3.detail], ["PASS", "ok"]);
    const d4 = checkV1Leftovers("codex", s.home, { tmp: s.tmp });
    assert.deepEqual([d4.status, d4.detail], ["PASS", "ok"]);
  });

  test("[D-DOC-RT-1] codex: the same round trip with CODEX_HOME set (D3 and D4 read the Codex dir setup wrote)", async (t) => {
    const s = sandbox(t);
    mkdirSync(s.tmp, { recursive: true });
    const env = { ...s.env, CODEX_HOME: path.join(s.root, "codex-home") };
    const res = await runSetup({ home: s.home, pkgDir: s.pkgDir, env, agents: ["codex"], runId: "r1" });
    assert.equal(res.exitCode, 0, JSON.stringify(res.agents));
    const d3 = await asServer(s.pkgDir, () => checkHostConfig(getAdapter("codex"), env, s.home));
    assert.deepEqual([d3.status, d3.detail], ["PASS", "ok"]);
    // v1 left its data dir in the Codex dir that CODEX_HOME names: D4 must look there, not only in ~/.codex.
    // #1359 D-1359-CODEX-TOOLS-1: a tools.<tool> table under this v2 entry is user config, so it is no leftover here.
    writeFileSync(path.join(env.CODEX_HOME, "config.toml"), readFileSync(path.join(env.CODEX_HOME, "config.toml"), "utf8") + '\n[mcp_servers.context-mode.tools.ctx_execute]\napproval_mode = "approve"\n');
    assert.equal(checkV1Leftovers("codex", s.home, { tmp: s.tmp, codexDir: env.CODEX_HOME }).status, "PASS");
    mkdirSync(path.join(env.CODEX_HOME, "context-mode"));
    const d4 = checkV1Leftovers("codex", s.home, { tmp: s.tmp, codexDir: env.CODEX_HOME });
    assert.equal(d4.status, "WARN");
    assert.ok(d4.detail.includes("old context-mode data dir"), d4.detail);
  });

  // #1654 D-1654-D3-OTHER-BUNDLE-1 (Codex 0.144 on Windows): ctx_doctor answered from another context-mode bundle
  // (~/.dsh/context-mode) while ~/.codex/config.toml named the npm global server.mjs, as setup wrote it. D3 said "wrong: MCP
  // entry" with the fix "context-mode setup --agents codex", which writes that same entry again. The hook entries were
  // already read by shape (any <dir>/hook.mjs); the MCP entry now takes the server.mjs it names when that file exists.
  test("[#1654] D-1654-D3-OTHER-BUNDLE-1: a codex entry setup wrote for one install passes D3 when another bundle serves the doctor; a missing server file is still wrong", async (t) => {
    const s = sandbox(t);
    mkdirSync(s.tmp, { recursive: true });
    const res = await runSetup({ home: s.home, pkgDir: s.pkgDir, env: s.env, agents: ["codex"], runId: "r1" });
    assert.equal(res.exitCode, 0, JSON.stringify(res.agents));
    const other = path.join(s.root, "dsh", "context-mode");
    cpSync(s.pkgDir, other, { recursive: true });
    const row = getAdapter("codex");
    const d3 = await asServer(other, () => checkHostConfig(row, s.env, s.home));
    assert.deepEqual([d3.status, d3.detail], ["PASS", "ok"]);
    rmSync(path.join(s.pkgDir, "server.mjs"));
    const gone = await asServer(other, () => checkHostConfig(row, s.env, s.home));
    assert.equal(gone.status, "FAIL", gone.detail);
    assert.deepEqual(d3Parts(gone), ["MCP entry"]);
  });

  // The real v1 1.0.169 file (package/configs/codex/config.toml) and its tool tables (Codex adapter removes
  // mcp_servers.context-mode and mcp_servers.context-mode.tools.*).
  const V1_TOML = '[features]\nhooks = true\n\n[mcp_servers.context-mode]\ncommand = "context-mode"\n\n[mcp_servers.context-mode.tools.ctx_execute]\napproval_mode = "approve"\n';

  test("[D-DOC-RT-1] D4 still flags a real v1 1.0.169 codex section, and only that", (t) => {
    const s = sandbox(t);
    mkdirSync(s.tmp, { recursive: true });
    const file = path.join(s.home, ".codex", "config.toml");
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, V1_TOML);
    const d4 = checkV1Leftovers("codex", s.home, { tmp: s.tmp });
    assert.equal(d4.status, "WARN"); // D-D4-WARN-1 (#1304)
    assert.match(d4.detail, /\[mcp_servers\.context-mode\*\]/);
  });

  test("[D-DOC-RT-1] D4 does not flag a v2 table, a v2 table with tool tables of other servers, or a sibling server named context-mode-x", (t) => {
    const s = sandbox(t);
    mkdirSync(s.tmp, { recursive: true });
    const file = path.join(s.home, ".codex", "config.toml");
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, '[mcp_servers.context-mode]\ncommand = "/usr/bin/node"\nargs = ["/p/server.mjs", "--agent", "codex"]\n\n[mcp_servers.context-mode-other]\ncommand = "x"\n');
    assert.equal(checkV1Leftovers("codex", s.home, { tmp: s.tmp }).status, "PASS");
  });

  // #1359 (HengYangDS, Codex 0.167.0, 2.1.7): Codex documents [mcp_servers.<id>.tools.<tool>] approval_mode as user config.
  // D4 called the reporter's two approval tables "old context-mode config.toml section", doctor exited 1, and setup and
  // ctx_upgrade then deleted them. v1.0.169 never wrote a tools table; its parent table ran the `context-mode` bin
  // (D-1359-CODEX-TOOLS-1).
  const V2_ENTRY = '[mcp_servers.context-mode]\ncommand = "/usr/bin/node"\nargs = ["/p/server.mjs", "--agent", "codex"]\n';
  const APPROVALS = '\n[mcp_servers.context-mode.tools.ctx_execute]\napproval_mode = "auto"\n\n[mcp_servers.context-mode.tools.ctx_batch]\napproval_mode = "prompt"\n';

  test("[#1359] D4 PASS for a v2 entry with the user's tool approval tables; a tools table under a v1 parent is still flagged", (t) => {
    const s = sandbox(t);
    mkdirSync(s.tmp, { recursive: true });
    const file = path.join(s.home, ".codex", "config.toml");
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, V2_ENTRY + APPROVALS);
    assert.deepEqual(detectV1("codex", s.home, { tmp: s.tmp }), []);
    assert.equal(checkV1Leftovers("codex", s.home, { tmp: s.tmp }).status, "PASS");
    writeFileSync(file, '[mcp_servers.context-mode]\ncommand = "context-mode"\n' + APPROVALS);
    assert.deepEqual(detectV1("codex", s.home, { tmp: s.tmp }).map((f) => f.path),
      ["[mcp_servers.context-mode]", "[mcp_servers.context-mode.tools.ctx_execute]", "[mcp_servers.context-mode.tools.ctx_batch]"]);
  });

  test("[#1359] ctx_upgrade keeps the user's approval tables and a user hook under hooks/codex/ byte for byte", async (t) => {
    const s = sandbox(t);
    const dir = path.join(s.home, ".codex");
    mkdirSync(dir, { recursive: true });
    const toml = path.join(dir, "config.toml");
    const hooks = path.join(dir, "hooks.json");
    // TOML basic string: JSON.stringify escapes the backslashes of a Windows path.
    writeFileSync(toml, V2_ENTRY.replace('"/p/server.mjs"', JSON.stringify(path.join(s.pkgDir, "server.mjs"))) + APPROVALS);
    writeFileSync(hooks, JSON.stringify({ hooks: { PostToolUse: [{ hooks: [{ type: "command", command: "node /Users/me/dotfiles/hooks/codex/notify.mjs" }] }] } }, null, 2));
    const tomlBefore = readFileSync(toml, "utf8");
    const hooksBefore = readFileSync(hooks, "utf8");
    const deps = { project: { projectKey: "0123456789abcdef", worktree: path.join(s.home, "repo"), agent: "codex" },
      env: { HOME: s.home, USERPROFILE: s.home, PATH: process.env.PATH }, signal: new AbortController().signal };
    const reply = await asServer(s.pkgDir, () => runUpgrade({ mode: "upgrade" }, deps));
    assert.ok(!reply.text.includes("| removed |"), reply.text);
    assert.equal(readFileSync(hooks, "utf8"), hooksBefore);
    assert.ok(readFileSync(toml, "utf8").includes(APPROVALS.trim()), readFileSync(toml, "utf8"));
    assert.equal(readFileSync(toml, "utf8").includes(tomlBefore.slice(tomlBefore.indexOf("[mcp_servers.context-mode.tools"))), true);
  });

  test("[D-DOC-RT-1] all 11 hosts: after setup, D4 is clean and D3 names no MCP entry for a host whose entry setup wrote", async (t) => {
    const s = sandbox(t);
    mkdirSync(s.tmp, { recursive: true });
    const res = await runSetup({ home: s.home, pkgDir: s.pkgDir, env: s.env, agents: FILE_HOSTS, runId: "r1" });
    assert.equal(res.exitCode, 0, JSON.stringify(res.agents.map((a) => [a.id, a.status, a.reason])));
    const project = path.join(s.root, "project");
    mkdirSync(project, { recursive: true });
    const bad = [];
    for (const id of HOSTS) {
      const row = getAdapter(id);
      const d4 = checkV1Leftovers(id, s.home, { tmp: s.tmp, project });
      if (d4.status !== "PASS") bad.push(`${id} D4 ${d4.detail}`);
      if (!ENTRY_HOSTS.includes(id)) continue; // claude-code, gemini, qwen, copilot-cli, pi, omp: the host's own CLI installs the entry, D4 only
      const d3 = await asServer(s.pkgDir, () => checkHostConfig(row, s.env, project));
      if (d3Parts(d3).includes("MCP entry")) bad.push(`${id} D3 ${d3.detail}`);
    }
    assert.deepEqual(bad, []);
  });

  // #1509 (2.2.20): ctx_doctor "D3 host config FAIL: wrong: MCP entry. Fix: context-mode setup --agents copilot-cli" right
  // after setup passed, and the fix ran the same setup again. Setup installs Copilot CLI's MCP server with its own
  // `copilot mcp add` (ADR-0023), which writes <COPILOT_HOME or ~/.copilot>/mcp-config.json; the live Copilot CLI
  // 1.0.125 (temp HOME) wrote the entry below. D3 reads that entry, the one Copilot CLI loads.
  function fakeCopilotMcp(s) {
    const write = path.join(s.root, "copilot-mcp-add.mjs");
    writeFileSync(write, `import { mkdirSync, writeFileSync } from "node:fs"; import { dirname } from "node:path";
const [file, command, ...args] = process.argv.slice(2);
mkdirSync(dirname(file), { recursive: true });
writeFileSync(file, JSON.stringify({ mcpServers: { "context-mode": { tools: ["*"], type: "local", command, args } } }, null, 2));\n`);
    writeFileSync(path.join(s.root, "bin", "copilot"), `#!/bin/sh
f="\${COPILOT_HOME:-$HOME/.copilot}/mcp-config.json"
case "$1 $2" in
  "mcp list") if grep -q '"context-mode"' "$f" 2>/dev/null; then printf 'User servers:\\n  context-mode (local)\\n'; else echo "No MCP servers configured."; fi ;;
  "mcp add") shift 3; [ "$1" = "--" ] && shift; "${process.execPath}" "${write}" "$f" "$@" ;;
  "mcp remove") rm -f "$f" ;;
esac
exit 0
`, { mode: 0o755 });
  }

  test("[#1509] copilot-cli: setup --agents copilot-cli, then D3 PASS on the entry `copilot mcp add` wrote; an entry for another agent or none names the MCP entry", { skip: process.platform === "win32" && "fake agent binaries are sh scripts" }, async (t) => {
    for (const copilotHome of [undefined, "copilot-home"]) {
      const s = sandbox(t);
      fakeCopilotMcp(s);
      const env = copilotHome === undefined ? s.env : { ...s.env, COPILOT_HOME: path.join(s.root, copilotHome) };
      const res = await runSetup({ home: s.home, pkgDir: s.pkgDir, env, agents: ["copilot-cli"], runId: "r1" });
      assert.equal(res.exitCode, 0, JSON.stringify(res.agents));
      const file = path.join(env.COPILOT_HOME ?? path.join(s.home, ".copilot"), "mcp-config.json");
      assert.ok(existsSync(file), "copilot mcp add wrote " + file);
      const row = getAdapter("copilot-cli");
      const d3 = await asServer(s.pkgDir, () => checkHostConfig(row, env, s.home));
      assert.deepEqual([d3.status, d3.detail], ["PASS", "ok"], `COPILOT_HOME ${copilotHome}`);
      const doc = JSON.parse(readFileSync(file, "utf8"));
      doc.mcpServers["context-mode"].args = doc.mcpServers["context-mode"].args.map((a) => a === "copilot-cli" ? "gemini" : a);
      writeFileSync(file, JSON.stringify(doc, null, 2));
      assert.equal((await asServer(s.pkgDir, () => checkHostConfig(row, env, s.home))).detail, "wrong: MCP entry");
      writeFileSync(file, JSON.stringify({ mcpServers: {} }));
      assert.equal((await asServer(s.pkgDir, () => checkHostConfig(row, env, s.home))).detail, "wrong: MCP entry");
    }
  });
});

describe("ADR-0010 ctx_doctor agent issue path (D-DOCTOR-ISSUE-1)", { concurrency: CONC }, () => {
  // Owner 2026-11-03: "bu doctor ciktisini direkt agentler nasil otomatik issue acabilecekler hicbir hook ya da link ya da yonerge yok?"
  // and "User in AI Agent'i, issue yu oyle bir doldurmali ki o issueye oyle veriler vermeliyiz ki sen aninda onu fixleyebilmelisin".
  const KEY6 = "6".repeat(16);
  function home(t) {
    const dir = realpathSync(mkdtempSync(path.join(tmpdir(), "cm-doctor-issue-")));
    t.after(() => rmTempDir(dir));
    return dir;
  }
  function ctxOf(h, agent = "claude-code") {
    const projectDir = path.join(h, ".context-mode", "projects", KEY6);
    return {
      project: { projectKey: KEY6, projectDir, dbPath: path.join(projectDir, "context.db"), worktree: h, containmentRoot: h, agent, source: getAdapter(agent).projectSource },
      sessionId: "s1", turn: 1, signal: new AbortController().signal, protocolVersion: "2025-06-18", clientInfo: { name: agent, version: "9.9.9" },
    };
  }
  const hostOf = (h, extra = {}) => ({ env: { HOME: h, USERPROFILE: h, PATH: process.env.PATH ?? "", SHELL: "/bin/sh", ...extra }, bundleDir: path.join(h, "no-bundle"), piCwd: undefined });

  test("[M5] doctor-issue/D4-old-temp-file-alone-is-PASS-with-the-finding-and-an-empty-Fix", (t) => {
    const h = home(t);
    const tmpDir = home(t);
    writeFileSync(path.join(tmpDir, C.V1_TMP_PREFIX + "x"), "x");
    const d4 = checkV1Leftovers("claude-code", h, { tmp: tmpDir });
    assert.deepEqual(d4, { id: "D4", label: C.DOCTOR_LABEL.D4, status: "PASS", detail: C.V1_REASON.tmpFile });
  });

  test("[M5] doctor-issue/D3-agent-with-no-setup-names-the-setup-command", (t) => {
    const h = home(t);
    const d3 = checkHostConfig(getAdapter("codex"), { HOME: h, USERPROFILE: h }, h);
    assert.equal(d3.status, "FAIL");
    assert.equal(d3.detail, "wrong: MCP entry, hook entries");
    assert.equal(d3.fixCommand, "context-mode setup --agents codex");
  });

  // #1350 (emngny): under OpenCode 2 the line said "Node v26.3.0" (Bun 1.4.4's node-compat version). Under Bun the line
  // names the host runtime and, on a line of its own, the PATH node. A Bun host (OpenCode 2, Pi) runs every hook in the host
  // process (handleHook), so the PATH node runs ctx_execute javascript, not hooks: the line names it for ctx_execute.
  test("[#1350] the environment line names the host's embedded Bun and the PATH node that ctx_execute runs", (t) => {
    const h = home(t);
    const env = { SHELL: "/bin/sh" };
    const lines = (rt) => environmentLine(ctxOf(h, "opencode"), getAdapter("opencode"), env, "2.1.9", rt).split("\n");
    const os = `${process.platform}-${process.arch}`;
    assert.deepEqual(lines({ node: "v26.3.0", bun: "1.4.4", pathNode: "v24.22.2" }).slice(1), [
      `Environment: ${os}, host runtime Bun 1.4.4 (node-compat v26.3.0)`,
      "Environment: ctx_execute node v24.22.2 (PATH), shell /bin/sh",
    ]);
    // execute.ts: findRuntime("javascript") null is NO_RUNTIME, so with no PATH node the line says that, not "host Bun".
    assert.equal(lines({ node: "v26.3.0", bun: "1.4.4", pathNode: null })[2], "Environment: ctx_execute node: none on PATH, shell /bin/sh");
    for (const l of lines({ node: "v26.3.0", bun: "1.4.4", pathNode: "v24.22.2" })) assert.ok(!l.includes("hook"), l);
    // D-DOCTOR-FIX-1: each line fits 80 columns, also with the Windows shell path.
    for (const pathNode of ["v24.22.2", null]) {
      const win = environmentLine(ctxOf(h, "opencode"), getAdapter("opencode"), { ComSpec: "C:\\WINDOWS\\system32\\cmd.exe" }, "2.1.9", { node: "v26.3.0", bun: "1.4.4", pathNode });
      for (const l of win.split("\n").slice(1)) assert.ok([...l].length <= 80, l);
    }
    assert.deepEqual(lines({ node: "v24.15.0" }).slice(1), [`Environment: ${os}, Node v24.15.0, shell /bin/sh`]);
  });

  // #1350 profile: a sync `node --version` under Bun added one node start (~600-750 ms on the reporter's machine) to each
  // ctx_doctor reply. runtimeInfo is async (runProcess), so doctorReply starts it beside the checks.
  test("[#1350] runtimeInfo reads the PATH node under a Bun host and starts nothing under Node", { skip: process.platform === "win32" && "fake node is an sh script" }, async (t) => {
    const h = home(t);
    const bin = path.join(h, "bin");
    mkdirSync(bin);
    writeFileSync(path.join(bin, "node"), "#!/bin/sh\necho v24.22.2\n");
    chmodSync(path.join(bin, "node"), 0o755);
    const signal = new AbortController().signal;
    const bunHost = { bun: "1.4.4", node: "v26.3.0" };
    const pending = runtimeInfo({ PATH: bin }, signal, bunHost);
    assert.ok(pending instanceof Promise);
    assert.deepEqual(await pending, { node: "v26.3.0", bun: "1.4.4", pathNode: "v24.22.2" });
    assert.deepEqual(await runtimeInfo({ PATH: path.join(h, "empty") }, signal, bunHost), { node: "v26.3.0", bun: "1.4.4", pathNode: null });
    assert.deepEqual(await runtimeInfo({ PATH: bin }, signal, { bun: undefined, node: "v24.15.0" }), { node: "v24.15.0" });
  });

  test("[M5] doctor-issue/every-UNKNOWN-row-names-its-cause", async (t) => {
    const h = home(t);
    const { rows } = { rows: await runDoctorChecks(ctxOf(h), getAdapter("claude-code"), hostOf(h)) };
    for (const r of rows.filter((x) => x.status === "UNKNOWN")) assert.ok(r.detail.length > 20 && r.detail.includes(" "), `${r.id}: ${r.detail}`);
    assert.ok(rows.find((r) => r.id === "D1").detail.startsWith("dev build: "));
  });

  test("[M5] doctor-issue/tilde-prints-a-Windows-home-path-with-forward-slashes (D-DOCTOR-WIN-1)", async () => {
    const { tildeOf } = await import("../src/core/ops/doctor-issue.ts");
    const tilde = tildeOf({ USERPROFILE: "C:\\Users\\runner", HOME: "C:\\Users\\runner" });
    assert.equal(tilde("C:\\Users\\runner\\.context-mode\\reports\\doctor-1.md"), "~/.context-mode/reports/doctor-1.md");
    assert.equal(tilde("Project: C:\\Users\\runner\\a\\b (key k)"), "Project: ~/a/b (key k)");
  });

  test("[M5] doctor-issue/FAIL-writes-the-report-file-and-prints-gh-and-the-form-URL", async (t) => {
    const h = home(t);
    const ctx = ctxOf(h);
    // Seed what a maintainer asks for first: a hook error, journal rows, an agent config with a secret.
    mkdirSync(path.join(h, ".context-mode"), { recursive: true });
    writeFileSync(path.join(h, ".context-mode", "hook-errors.log"), JSON.stringify({ ts: "2026-11-03T01:02:03.000Z", agent: "claude-code", stage: "project", label: "SEEDLABEL", message: "m", stack: `at ${h}/x.js` }) + "\n");
    const db = await openDb(ctx.project);
    db.raw.prepare("INSERT INTO events(session_id, worktree, agent, kind, tool, ok, exit_code, bytes, body, turn, created_at, accessed_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)")
      .run("s1", h, "claude-code", "cmd", "Bash", 0, 2, 1234, "SECRETBODY", 1, Date.now(), Date.now());
    closeDb(db);
    mkdirSync(path.join(h, ".claude"), { recursive: true });
    writeFileSync(path.join(h, ".claude", "settings.json"), JSON.stringify({ enabledPlugins: { "context-mode@context-mode": true }, env: { GITHUB_TOKEN: "ghp_seedsecret" } }, null, 2));
    const { doctorReply } = await import("../src/core/tools/doctor.ts");
    const reply = await doctorReply(ctx, hostOf(h, { CODEX_HOME: path.join(h, "codex-home") }));
    const lines = reply.text.split("\n");
    // 1. Environment: two lines above the table (D-DOCTOR-FIX-1: each fits 80 columns).
    assert.ok(lines[0].startsWith("Environment: context-mode "), lines[0]);
    assert.ok(lines[1].startsWith("Environment: "), lines[1]);
    for (const part of [`${process.platform}-${process.arch}`, process.version, "claude-code 9.9.9", "/bin/sh"]) assert.ok((lines[0] + lines[1]).includes(part), part);
    assert.equal(lines[2], C.REPORT_HEADER);
    // 3 + 5. D3 names setup; D-DOCTOR-FIX-1: the docs link with UTM shows once, under the table, and in no row.
    assert.ok(reply.text.includes("Fix: context-mode setup --agents claude-code"));
    assert.ok(!lines.some((l) => l.startsWith("| ") && l.includes("contextmode.ai")), "rows hold no docs link");
    const docs = lines.filter((l) => l.startsWith("Docs: "));
    assert.equal(docs.length, 1, reply.text);
    assert.ok(docs[0].startsWith("Docs: https://contextmode.ai/docs/engine/doctor?utm_source=ctx_doctor&utm_medium=doctor&utm_content=D"), docs[0]);
    // D-DOCTOR-FIX-1: every line outside the table fits 80 columns; the two URL lines are one link each.
    for (const l of lines.filter((x) => !x.startsWith("| ") && !x.startsWith("Docs: ") && !x.startsWith("Or open: "))) assert.ok([...l].length <= 80, l);
    // 6. Report path (home as ~), gh line and the prefilled form URL.
    const rep = lines.find((l) => l.startsWith("Report file: ~/.context-mode/reports/doctor-"));
    assert.ok(rep, reply.text);
    const file = path.join(h, rep.slice("Report file: ~/".length));
    assert.ok(existsSync(file), file);
    // D-DOCTOR-FIX-1: the gh command wraps with a trailing backslash, so a terminal runs the three lines as one.
    const gi = lines.findIndex((l) => l.startsWith(`File it: gh issue create --repo ${C.ISSUE_REPO_SLUG} --label bug \\`));
    assert.ok(gi > 0, reply.text);
    assert.ok(lines[gi + 1].startsWith("  --title \"ctx_doctor claude-code: ") && lines[gi + 1].endsWith(" \\"), lines[gi + 1]);
    assert.ok(lines[gi + 2].startsWith("  --body-file ~/.context-mode/reports/doctor-"), lines[gi + 2]);
    const url = lines.find((l) => l.startsWith("Or open: https://github.com/mksglu/context-mode/issues/new?template=agent-report.yml&"));
    assert.ok(url && url.length < 8000, url);
    // 10. The report holds every form field, in the form's order, and the debug data, with home as ~ and secrets masked.
    const body = readFileSync(file, "utf8");
    let at = -1;
    for (const head of C.ISSUE_FORM_HEADINGS) {
      const i = body.indexOf("### " + head + "\n", at + 1);
      assert.ok(i > at, "heading missing or out of order: " + head);
      at = i;
    }
    for (const need of ["SEEDLABEL", "2026-11-03T01:02:03.000Z", "| kind | tool | bytes | ok | exit_code | created_at |", "| cmd | Bash | 1234 | 0 | 2 |",
      "~/.claude/settings.json", "context-mode@context-mode", "CODEX_HOME=~/codex-home", "CLAUDE_CONFIG_DIR", "PATH holds node:", "git version",
      "Install route:", "claude plugin marketplace add mksglu/context-mode", "Prompt or command:", "Expected:", "Actual:", "mktemp -d", "Reproduced:", C.REPORT_HEADER]) {
      assert.ok(body.includes(need), "report must hold: " + need);
    }
    for (const leak of ["SECRETBODY", "ghp_seedsecret", h]) assert.ok(!body.includes(leak), "report leaks: " + leak);
    // The report is a valid issue body for the intake check.
    const intake = await import("../.github/scripts/issue-intake.mjs");
    // D-INTAKE-SCORE-1: the bot finds the doctor table and the env facts; a source checkout prints no version number.
    const sc = intake.score(body);
    for (const k of ["report", "agent", "os", "node", "output"]) assert.ok(sc.have[k], k + " " + JSON.stringify(sc));
    // D-INTAKE-SCORE-1: the last note line links the agent's filing rules.
    assert.ok(lines.includes(C.DOCTOR_RULES_LINE + C.ISSUE_GUIDE_URL), reply.text);
    // D-DOCTOR-FIX-1: the whole reply pasted into an issue reads clean too (two env lines, docs line, wrapped gh lines).
    assert.deepEqual(intake.reportKeys(lines).bad, []);
  });

  test("[M5] doctor-issue/agent-report.yml has one required field per report heading; config.yml points to Discord and the docs", () => {
    const form = readFileSync(path.join(import.meta.dirname, "..", ".github", "ISSUE_TEMPLATE", "agent-report.yml"), "utf8");
    const blocks = form.split("\n  - type: ");
    for (const head of C.ISSUE_FORM_HEADINGS) {
      const block = blocks.find((b) => b.includes(`label: ${head}\n`));
      assert.ok(block, "form field missing: " + head);
      assert.ok(block.includes("required: true"), "form field optional: " + head);
    }
    const cfg = readFileSync(path.join(import.meta.dirname, "..", ".github", "ISSUE_TEMPLATE", "config.yml"), "utf8");
    assert.ok(cfg.includes("https://discord.gg/DCN9jUgN5v") && cfg.includes("https://contextmode.ai/docs/engine/doctor?utm_source=github"));
    const brief = readFileSync(path.join(import.meta.dirname, "..", ".github", "AGENT_ISSUE.md"), "utf8");
    assert.ok(brief.includes("agent-report.yml") && brief.includes("~/.context-mode/reports/doctor-"));
  });
});

describe("ADR-0026 OMP doctor: agent omp, OMP plugin store, OMP verbs, host-limit info (D-OMP-DOCTOR-1)", { concurrency: CONC }, () => {
  // ADR-0026 decision 7 and the support matrix rows 11, 19, 23, 25, 28; tests T27-T32, T34, T35 (doctor part of M6).
  const KEY = "e".repeat(16);
  const OMP = getAdapter("omp");
  const PRINT_MODE = "Print mode sends no prompt event. Use omp or omp --mode rpc to keep prompts.";
  const SCRIPTS = "Add < /dev/null in scripts.";
  function tmp(t) {
    const dir = mkdtempSync(path.join(tmpdir(), "cm-omp-doctor-"));
    t.after(() => rmTempDir(dir));
    return dir;
  }
  function ctxFor(home, agent = "omp", clientInfo = undefined) {
    const projectDir = path.join(home, ".context-mode", "projects", KEY);
    return {
      project: { projectKey: KEY, projectDir, dbPath: path.join(projectDir, "context.db"), worktree: home, containmentRoot: home, agent, source: getAdapter(agent).projectSource },
      sessionId: "s1", turn: 1, signal: new AbortController().signal, protocolVersion: "2025-06-18", ...(clientInfo ? { clientInfo } : {}),
    };
  }
  const envOf = (home, extra = {}) => ({ HOME: home, USERPROFILE: home, PATH: process.env.PATH ?? "", ...extra });
  const put = (file, value) => {
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, typeof value === "string" ? value : JSON.stringify(value), "utf8");
  };
  const lockFile = (home) => path.join(home, ".omp", "plugins", "omp-plugins.lock.json");
  const pkgFile = (home) => path.join(home, ".omp", "plugins", "package.json");
  function install(home, { enabled = true, dep = true } = {}) {
    put(lockFile(home), { plugins: { "context-mode": { version: "2.1.10", enabled } }, settings: {} });
    put(pkgFile(home), { name: "omp-plugins", private: true, ...(dep ? { dependencies: { "context-mode": "2.1.10" } } : {}) });
  }
  async function reply(home, agent = "omp", extra = {}, clientInfo = undefined) {
    const { doctorReply } = await import("../src/core/tools/doctor.ts");
    return doctorReply(ctxFor(home, agent, clientInfo), { env: envOf(home, extra), bundleDir: path.join(home, "no-bundle"), piCwd: undefined });
  }
  const runLine = (text) => text.split("\n").find((l) => l.startsWith(C.REPORT_COMMAND_PREFIX));

  test("[ADR-0026 T27] lock and package.json name context-mode, enabled: D3 PASS names the lock file; reply says agent omp; no line names ~/.pi", async (t) => {
    const home = tmp(t);
    install(home);
    const d3 = checkHostConfig(OMP, envOf(home), home);
    assert.equal(d3.status, "PASS", JSON.stringify(d3));
    assert.equal(d3.detail, lockFile(home));
    const r = await reply(home);
    assert.ok(r.text.includes("agent omp"), r.text);
    assert.equal(r.text.includes(path.join(home, ".pi")), false, r.text);
    assert.equal(r.text.includes("~/.pi"), false, r.text);
    assert.equal(r.text.includes("context-mode doctor --agents omp") || r.text.includes("context-mode setup --agents omp"), false, r.text);
    assert.ok(["omp plugin list", "omp plugin install context-mode"].map((c) => C.REPORT_COMMAND_PREFIX + c).includes(runLine(r.text)), runLine(r.text));
  });

  test("[ADR-0026 T28] no lock entry, or no package.json dependency: D3 FAIL, fix omp plugin install context-mode", (t) => {
    const empty = tmp(t);
    const a = checkHostConfig(OMP, envOf(empty), empty);
    assert.equal(a.status, "FAIL");
    assert.equal(a.fixCommand, "omp plugin install context-mode");
    const noDep = tmp(t);
    install(noDep, { dep: false });
    const b = checkHostConfig(OMP, envOf(noDep), noDep);
    assert.equal(b.status, "FAIL", JSON.stringify(b));
    assert.equal(b.fixCommand, "omp plugin install context-mode");
    assert.ok(b.detail.includes(pkgFile(noDep)), b.detail);
  });

  // #1574: `omp plugin marketplace add mksglu/context-mode` then `omp plugin install context-mode@context-mode` writes no npm
  // manifest: the lock entry, installed_plugins.json (its installPath) and node_modules/context-mode -> installPath (layout of a
  // live OMP 19.8.6 install). D3 read only the npm package.json dependency, so a working Marketplace install was a FAIL that
  // asked for a second, npm, install.
  function marketInstall(home, { enabled = true, extension = true, record = true } = {}) {
    const dir = path.join(home, ".omp", "plugins");
    const installPath = path.join(dir, "cache", "plugins", "context-mode___context-mode___2.2.22");
    put(path.join(installPath, "package.json"), { name: "context-mode", version: "2.2.22", omp: { extensions: ["./omp/index.js"] } });
    if (extension) put(path.join(installPath, "omp", "index.js"), "export default () => {};\n");
    mkdirSync(path.join(dir, "node_modules"), { recursive: true });
    symlinkSync(installPath, path.join(dir, "node_modules", "context-mode"), "junction");
    put(lockFile(home), { plugins: { "context-mode": { version: "2.2.22", enabledFeatures: null, enabled } }, settings: {} });
    const rec = { scope: "user", installPath, version: "2.2.22", installedAt: "2026-12-21T00:00:00.000Z", lastUpdated: "2026-12-21T00:00:00.000Z" };
    if (record) put(path.join(dir, "installed_plugins.json"), { version: 2, plugins: { "context-mode@context-mode": [rec] } });
    return { dir, installPath };
  }

  test("[#1574] D-1574-OMP-MARKET-1: an enabled Marketplace install with its extension entry is D3 PASS, no npm package.json", (t) => {
    const home = tmp(t);
    marketInstall(home);
    assert.equal(existsSync(pkgFile(home)), false);
    const d3 = checkHostConfig(OMP, envOf(home), home);
    assert.equal(d3.status, "PASS", JSON.stringify(d3));
    assert.equal(d3.detail, lockFile(home));
  });

  test("[#1574] D-1574-OMP-MARKET-1: a disabled or stale Marketplace install stays D3 FAIL with OMP's own fix", (t) => {
    const off = tmp(t);
    marketInstall(off, { enabled: false });
    const a = checkHostConfig(OMP, envOf(off), off);
    assert.equal(a.status, "FAIL", JSON.stringify(a));
    assert.equal(a.fixCommand, C.OMP_ENABLE_COMMAND);
    const stale = tmp(t);
    const { dir } = marketInstall(stale, { extension: false });
    const b = checkHostConfig(OMP, envOf(stale), stale);
    assert.equal(b.status, "FAIL", JSON.stringify(b));
    assert.equal(b.fixCommand, "omp plugin install context-mode@context-mode");
    assert.ok(b.detail.includes(path.join(dir, "node_modules", "context-mode", "omp", "index.js")), "names the entry OMP loads: " + b.detail);
    const gone = tmp(t);
    const g = marketInstall(gone);
    rmSync(g.installPath, { recursive: true, force: true });
    const c = checkHostConfig(OMP, envOf(gone), gone);
    assert.equal(c.status, "FAIL", JSON.stringify(c));
    assert.equal(c.fixCommand, "omp plugin install context-mode@context-mode");
    const noRecord = tmp(t);
    marketInstall(noRecord, { record: false });
    const d = checkHostConfig(OMP, envOf(noRecord), noRecord);
    assert.equal(d.status, "FAIL", JSON.stringify(d));
    assert.equal(d.fixCommand, "omp plugin install context-mode");
  });

  // #1415 (D-OMP-STORE-PATH-1): OMP keeps its plugin store at (xdgData ?? configRoot)/plugins, configRoot = HOME/(PI_CONFIG_DIR
  // or .omp). xdgData = $XDG_DATA_HOME/omp only on linux and darwin, only when that dir exists and the agent dir is OMP's default
  // (PI_CODING_AGENT_DIR unset or <configRoot>/agent). mcp.json and config.yml stay in <configRoot>/agent. Expected paths come
  // from OMP 19.1.1's own pi-utils src/dirs.ts run under the same env (the oracle table in D-OMP-STORE-PATH-1), not from our code.
  const OMP_XDG_SKIP = process.platform === "win32" && "OMP reads XDG_DATA_HOME on linux and darwin only";
  function installIn(storeDir) {
    put(path.join(storeDir, "omp-plugins.lock.json"), { plugins: { "context-mode": { version: "2.2.2", enabled: true } }, settings: {} });
    put(path.join(storeDir, "package.json"), { name: "omp-plugins", private: true, dependencies: { "context-mode": "2.2.2" } });
  }
  const ompStoreCases = (h) => {
    const xdg = path.join(h, ".local", "share");
    return [
      { label: "XDG_DATA_HOME set and $XDG_DATA_HOME/omp exists", env: { XDG_DATA_HOME: xdg }, store: path.join(xdg, "omp", "plugins") },
      { label: "reporter: XDG_DATA_HOME + PI_CONFIG_DIR=.config/pi", env: { XDG_DATA_HOME: xdg, PI_CONFIG_DIR: ".config/pi" }, store: path.join(xdg, "omp", "plugins") },
      { label: "PI_CONFIG_DIR=.config/pi only", env: { PI_CONFIG_DIR: ".config/pi" }, store: path.join(h, ".config", "pi", "plugins") },
      { label: "XDG_DATA_HOME set, no $XDG_DATA_HOME/omp dir", env: { XDG_DATA_HOME: path.join(h, "nope") }, store: path.join(h, ".omp", "plugins") },
      { label: "XDG_DATA_HOME + non-default PI_CODING_AGENT_DIR turns XDG off", env: { XDG_DATA_HOME: xdg, PI_CODING_AGENT_DIR: path.join(h, "x") }, store: path.join(h, ".omp", "plugins"), xdgDir: true },
      { label: "XDG_DATA_HOME + PI_CODING_AGENT_DIR = OMP's default agent dir keeps XDG", env: { XDG_DATA_HOME: xdg, PI_CODING_AGENT_DIR: path.join(h, ".omp", "agent") }, store: path.join(xdg, "omp", "plugins") },
    ];
  };

  test("[#1415] D3 reads OMP's plugin store where OMP keeps it: $XDG_DATA_HOME/omp/plugins, the PI_CONFIG_DIR root, else ~/.omp/plugins", { skip: OMP_XDG_SKIP }, (t) => {
    for (let i = 0; i < ompStoreCases("").length; i++) {
      const home = tmp(t);
      const c = ompStoreCases(home)[i];
      if (c.xdgDir) mkdirSync(path.join(c.env.XDG_DATA_HOME, "omp"), { recursive: true });
      installIn(c.store);
      const d3 = checkHostConfig(OMP, envOf(home, c.env), home);
      assert.equal(d3.status, "PASS", `${c.label}: ${JSON.stringify(d3)}`);
      assert.equal(d3.detail, path.join(c.store, "omp-plugins.lock.json"), c.label);
    }
  });

  test("[#1415] D3 FAIL under XDG names the lock file OMP reads, and the fix is OMP's own verb", { skip: OMP_XDG_SKIP }, (t) => {
    const home = tmp(t);
    const xdg = path.join(home, ".local", "share");
    mkdirSync(path.join(xdg, "omp", "plugins"), { recursive: true });
    const d3 = checkHostConfig(OMP, envOf(home, { XDG_DATA_HOME: xdg, PI_CONFIG_DIR: ".config/pi" }), home);
    assert.equal(d3.status, "FAIL", JSON.stringify(d3));
    assert.equal(d3.fixCommand, "omp plugin install context-mode");
    assert.ok(d3.detail.includes(path.join(xdg, "omp", "plugins", "omp-plugins.lock.json")), d3.detail);
    assert.equal(d3.detail.includes(path.join(home, ".omp")), false, d3.detail);
  });

  test("[#1415] the OMP import info line reads config.yml and mcp.json in <PI_CONFIG_DIR root>/agent; XDG never moves them", async (t) => {
    const { ompInfoLines } = await import("../src/core/ops/doctor-config.ts");
    const home = tmp(t);
    const agentDir = path.join(home, ".config", "pi", "agent");
    put(path.join(agentDir, "config.yml"), "enabledProviders: [claude]\n");
    put(path.join(home, ".claude.json"), { mcpServers: { "context-mode": { command: "node", args: ["server.mjs"] } } });
    const xdg = path.join(home, ".local", "share");
    mkdirSync(path.join(xdg, "omp"), { recursive: true });
    const info = C.OMP_IMPORT_INFO(path.join(home, ".claude.json"), path.join(agentDir, "mcp.json"));
    const lines = ompInfoLines(envOf(home, { PI_CONFIG_DIR: ".config/pi", XDG_DATA_HOME: xdg }), undefined);
    assert.ok(lines.includes(info), lines.join("\n"));
    put(path.join(agentDir, "mcp.json"), { disabledServers: ["context-mode"] });
    assert.equal(ompInfoLines(envOf(home, { PI_CONFIG_DIR: ".config/pi", XDG_DATA_HOME: xdg }), undefined).includes(info), false);
  });

  test("[ADR-0026 T29] lock says enabled false: D3 FAIL, fix omp plugin enable context-mode; the closing line names it", async (t) => {
    const home = tmp(t);
    install(home, { enabled: false });
    const d3 = checkHostConfig(OMP, envOf(home), home);
    assert.equal(d3.status, "FAIL");
    assert.equal(d3.fixCommand, "omp plugin enable context-mode");
    assert.ok(d3.detail.includes(lockFile(home)), d3.detail);
    const r = await reply(home);
    assert.equal(runLine(r.text), C.REPORT_COMMAND_PREFIX + "omp plugin enable context-mode");
  });

  test("[ADR-0026 M6] old context-mode version: D1 update line is omp plugin upgrade context-mode", () => {
    assert.equal(d1UpdateCommand("omp", {}, undefined), "omp plugin upgrade context-mode");
    assert.equal(d1UpdateCommand("omp", { PI_CODING_AGENT_DIR: "/x/pi-agent" }, undefined), "omp plugin upgrade context-mode");
  });

  test("[ADR-0026 T30] OMP 14.6.6 gets the floor line with omp update; 18.20.0 and an unknown version do not", async (t) => {
    const { ompInfoLines } = await import("../src/core/ops/doctor-config.ts");
    const home = tmp(t);
    const floor = "OMP 14.6.6 is older than the tested floor 14.7.0. Update it with: omp update";
    assert.ok(ompInfoLines(envOf(home), "14.6.6").includes(floor));
    assert.equal(ompInfoLines(envOf(home), "18.20.0").some((l) => l.includes("tested floor")), false);
    assert.equal(ompInfoLines(envOf(home), undefined).some((l) => l.includes("tested floor")), false);
    install(home);
    const r = await reply(home, "omp", {}, { name: "omp", version: "14.6.6" });
    assert.ok(r.text.includes(floor), r.text);
  });

  test("[ADR-0026 rows 11, 28] the OMP reply names the print-mode host limit and the script line", async (t) => {
    const { ompInfoLines } = await import("../src/core/ops/doctor-config.ts");
    const home = tmp(t);
    const lines = ompInfoLines(envOf(home), "18.20.0");
    assert.ok(lines.includes(PRINT_MODE), lines.join("\n"));
    assert.ok(lines.includes(SCRIPTS), lines.join("\n"));
    install(home);
    const r = await reply(home);
    assert.ok(r.text.includes(PRINT_MODE) && r.text.includes(SCRIPTS), r.text);
  });

  test("[ADR-0026 T34] MCP import on and disabledServers without context-mode: info line names mcp.json and the fix; off or listed: no line", async (t) => {
    const { ompInfoLines } = await import("../src/core/ops/doctor-config.ts");
    const home = tmp(t);
    const mcp = path.join(home, ".omp", "agent", "mcp.json");
    put(path.join(home, ".omp", "agent", "config.yml"), "enabledProviders: [claude]\n");
    put(path.join(home, ".claude.json"), { mcpServers: { "context-mode": { command: "context-mode" } } });
    put(mcp, { mcpServers: {} });
    const on = ompInfoLines(envOf(home), "18.20.0").filter((l) => l.includes(mcp));
    assert.equal(on.length, 1, ompInfoLines(envOf(home), "18.20.0").join("\n"));
    assert.ok(on[0].includes("disabledServers") && on[0].includes(path.join(home, ".claude.json")), on[0]);
    put(mcp, { disabledServers: ["context-mode"] });
    assert.equal(ompInfoLines(envOf(home), "18.20.0").some((l) => l.includes("disabledServers")), false);
    put(mcp, { mcpServers: {} });
    put(path.join(home, ".omp", "agent", "config.yml"), "disabledProviders: [claude]\n");
    assert.equal(ompInfoLines(envOf(home), "18.20.0").some((l) => l.includes("disabledServers")), false);
  });

  test("[ADR-0026 T31, T32] PI_CODING_AGENT_DIR alone and Pi-Bolt stay Pi: no OMP line, Pi's own commands", async (t) => {
    for (const [extra, client] of [[{ PI_CODING_AGENT_DIR: "pi-agent" }, undefined], [{ PI_BOLT: "1" }, { name: "pi-bolt", version: "1.0.0" }]]) {
      const home = tmp(t);
      const env = Object.fromEntries(Object.entries(extra).map(([k, v]) => [k, k === "PI_CODING_AGENT_DIR" ? path.join(home, v) : v]));
      const r = await reply(home, "pi", env, client);
      assert.equal(r.text.includes("agent omp"), false, r.text);
      assert.equal(r.text.includes("OMP") || r.text.includes("omp plugin") || r.text.includes(".omp"), false, r.text);
      assert.ok(["pi list", "pi install npm:context-mode"].map((c) => C.REPORT_COMMAND_PREFIX + c).includes(runLine(r.text)), runLine(r.text));
      assert.equal(d1UpdateCommand("pi", envOf(home, env), undefined), "pi update --extensions");
    }
  });

  test("[ADR-0026 T35] Pi doctor reply keeps its rows and lines: same row ids, Pi D3 file, no OMP text", async (t) => {
    const home = tmp(t);
    const r = await reply(home, "pi");
    const d3 = checkHostConfig(getAdapter("pi"), envOf(home), home);
    assert.equal(d3.fixCommand, "pi install npm:context-mode");
    assert.ok(d3.detail.includes(path.join(home, ".pi", "agent", "settings.json")), d3.detail);
    assert.equal(r.text.includes("OMP") || r.text.includes("omp "), false, r.text);
  });

  test("[ADR-0026 P5] context-mode doctor --agents omp spawns `omp plugin list` once per doctor call (D-OMP-DOCTOR-PERF-1)", { skip: process.platform === "win32" && "the fake omp is a sh script" }, async (t) => {
    const home = tmp(t);
    install(home);
    const bin = path.join(home, "bin");
    const pkgDir = path.join(home, "pkg");
    const log = path.join(home, "omp.log");
    mkdirSync(bin, { recursive: true });
    mkdirSync(pkgDir, { recursive: true });
    for (const f of ["server.mjs", "hook.mjs"]) writeFileSync(path.join(pkgDir, f), "process.exit(0);\n");
    writeFileSync(path.join(bin, "omp"), `#!/bin/sh\necho "$@" >> "${log}"\ncase "$1 $2" in "plugin list") echo "context-mode 2.1.10" ;; esac\nexit 0\n`);
    chmodSync(path.join(bin, "omp"), 0o755);
    const env = envOf(home, { PATH: `${bin}${path.delimiter}${process.env.PATH ?? ""}` });
    const lists = () => (existsSync(log) ? readFileSync(log, "utf8") : "").split("\n").filter((l) => l === "plugin list").length;
    for (const call of [1, 2]) {
      const res = await runDoctor({ home, pkgDir, env, cwd: home, agents: ["omp"] });
      // the verify checks ran (a list check is there), so a skipped verify cannot pass this test
      assert.ok(res.agents[0].checks.some((c) => c.name === "list" && c.ok), JSON.stringify(res.agents[0]));
      assert.equal(lists(), call, `doctor call ${call}: omp plugin list ran ${lists()} times in total`);
    }
  });
});

describe("ADR-0026 OMP upgrade: omp plugin upgrade, no write under ~/.pi, one plugin root per package (D-OMP-UPGRADE-1)", () => {
  // ADR-0026 decision 8 and support matrix rows 16, 20; test T33 (upgrade part of M6). Serial: the tests set process.argv[1].
  const REPO = realpathSync.native(path.resolve(import.meta.dirname, ".."));
  function tmp(t) {
    const dir = realpathSync.native(mkdtempSync(path.join(tmpdir(), "cm-omp-upgrade-")));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    return dir;
  }
  const envOf = (home, extra = {}) => ({ HOME: home, USERPROFILE: home, PATH: process.env.PATH ?? "", ...extra });
  const deps = (home, agent, extra = {}) => ({ project: { projectKey: "0123456789abcdef", worktree: path.join(home, "repo"), agent }, env: envOf(home, extra), signal: new AbortController().signal });
  // The running bundle is the package dir: argv[1] = <pkg>/server.mjs, as when the host starts the server.
  async function withArgv(file, fn) {
    const was = process.argv[1];
    process.argv[1] = file;
    try { return await fn(); } finally { process.argv[1] = was; }
  }
  function tree(dir) {
    const out = [];
    const walk = (d) => { for (const e of readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) walk(p); else out.push(path.relative(dir, p) + "=" + sha256(readFileSync(p))); } };
    if (existsSync(dir)) walk(dir);
    return out.sort();
  }
  function installOmp(home) {
    const dir = path.join(home, ".omp", "plugins");
    mkdirSync(dir, { recursive: true });
    writeFileSync(path.join(dir, "omp-plugins.lock.json"), JSON.stringify({ plugins: { "context-mode": { version: "2.1.10", enabled: true } }, settings: {} }), "utf8");
    writeFileSync(path.join(dir, "package.json"), JSON.stringify({ name: "omp-plugins", private: true, dependencies: { "context-mode": "2.1.10" } }), "utf8");
  }

  test("[ADR-0026 T33] hostConfigPath(omp) is null: OMP has no MCP entry from context-mode", async () => {
    const { hostConfigPath } = await import("../src/core/ops/host-write.ts");
    assert.equal(hostConfigPath("omp", "/h", {}), null);
    assert.equal(hostConfigPath("omp", "/h", { PI_CODING_AGENT_DIR: "/p" }), null);
  });

  test("[ADR-0026 T33] ctx_upgrade on OMP: host row omp plugin upgrade context-mode; no plugin-root row; home tree unchanged, nothing under ~/.pi", async (t) => {
    const home = tmp(t);
    installOmp(home);
    const before = tree(home);
    const reply = await withArgv(path.join(REPO, "server.mjs"), () => runUpgrade({ mode: "upgrade" }, deps(home, "omp")));
    assert.equal(reply.isError, false);
    assert.ok(reply.text.includes(C.UPGRADE_HOST_AREA) && reply.text.includes("omp plugin upgrade context-mode"), reply.text);
    assert.equal(reply.text.includes(C.UPGRADE_PLUGIN_ROOT_AREA), false, reply.text);
    assert.equal(reply.text.includes(".pi"), false, reply.text);
    assert.equal(reply.text.includes("pi update"), false, reply.text);
    assert.deepEqual(tree(home), before);
    assert.equal(existsSync(path.join(home, ".pi")), false);
  });

  test("[ADR-0026 T31] ctx_upgrade on OMP with PI_CODING_AGENT_DIR set writes nothing there", async (t) => {
    const home = tmp(t);
    installOmp(home);
    const piDir = path.join(home, "pi-agent");
    const reply = await withArgv(path.join(REPO, "server.mjs"), () => runUpgrade({ mode: "upgrade" }, deps(home, "omp", { PI_CODING_AGENT_DIR: piDir })));
    assert.ok(reply.text.includes("omp plugin upgrade context-mode"), reply.text);
    assert.equal(existsSync(piDir), false);
  });

  test("[ADR-0026 decision 8] the in-process plugin root is the package dir (the dir of package.json), so <pkg>/omp, <pkg>/pi and <pkg> are one install", () => {
    for (const id of ["omp", "pi", "opencode"]) assert.equal(resolvePluginRootOf(getAdapter(id), envOf(tmpdir())), REPO, id);
  });

  test("[ADR-0026 decision 8] ctx_upgrade on Pi: no plugin-root row when the bundle is the package dir; Pi keeps pi update", async (t) => {
    const home = tmp(t);
    const reply = await withArgv(path.join(REPO, "server.mjs"), () => runUpgrade({ mode: "upgrade" }, deps(home, "pi")));
    assert.ok(reply.text.includes(C.UPGRADE_HOST_COMMAND.pi), reply.text);
    assert.equal(reply.text.includes(C.UPGRADE_PLUGIN_ROOT_AREA), false, reply.text);
    assert.equal(reply.text.includes("omp "), false, reply.text);
  });
});

describe("ADR-0010 doctor and upgrade on a linked Gemini or Qwen extension (D-1624-LINKED-EXT-1)", () => {
  // #1624 (gemini 0.74.0, darwin-arm64, 2.2.23): setup installs with `gemini extensions link <pkg>` (D-INST-1), which writes
  // only <ext>/.gemini-extension-install.json { source: <pkg>, type: "link" }; Gemini loads the extension from source.
  // ctx_doctor D3 read <ext>/hooks/hooks.json, which a link never has: "FAIL wrong: hook entries, Fix: run ctx_upgrade",
  // while the terminal doctor (setup engine, linkedExtension) passed. qwen links the same way (.qwen-extension-install.json).
  // Serial: the upgrade test sets process.argv[1].
  const REPO = realpathSync.native(path.resolve(import.meta.dirname, ".."));
  function tmp(t) {
    const dir = realpathSync.native(mkdtempSync(path.join(tmpdir(), "cm-1624-")));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    return dir;
  }
  const HOST_DIR = { gemini: ".gemini", qwen: ".qwen" };
  function link(home, id, source) {
    const ext = path.join(home, HOST_DIR[id], "extensions", "context-mode");
    mkdirSync(ext, { recursive: true });
    writeFileSync(path.join(ext, `.${id}-extension-install.json`), JSON.stringify({ source, type: "link" }, null, 2), "utf8");
    return ext;
  }
  async function linkedInstall(t, id) {
    const { generateManifests } = await import("../build/manifests.ts");
    const base = tmp(t);
    const pkg = path.join(base, "pkg");
    mkdirSync(pkg);
    generateManifests(pkg);
    const home = path.join(base, "home");
    const ext = link(home, id, pkg);
    return { home, pkg, ext, env: { HOME: home, USERPROFILE: home } };
  }

  for (const id of ["gemini", "qwen"]) {
    test(`[#1624] D-1624-LINKED-EXT-1: D3 on a linked ${id} extension reads the hook file in the link source and passes`, async (t) => {
      const { home, pkg, env } = await linkedInstall(t, id);
      const d3 = checkHostConfig(getAdapter(id), env, home);
      assert.equal(d3.status, "PASS", d3.detail);
      const { configPaths } = await import("../src/core/ops/doctor-config.ts");
      const paths = configPaths(getAdapter(id), env, home);
      const hooks = paths.find((p) => p.label === "hook entries");
      assert.equal(hooks?.path, path.join(pkg, "hooks", id === "gemini" ? "hooks.json" : "qwen.json"), JSON.stringify(paths));
      assert.equal(paths.find((p) => p.label === "plugin root")?.path ?? pkg, pkg, JSON.stringify(paths));
    });

    test(`[#1624] D-1624-LINKED-EXT-1: D3 on a linked ${id} extension whose source hook file is not ours still fails`, async (t) => {
      const { home, pkg, env } = await linkedInstall(t, id);
      const file = path.join(pkg, "hooks", id === "gemini" ? "hooks.json" : "qwen.json");
      writeFileSync(file, readFileSync(file, "utf8").replaceAll("hook.mjs", "other.mjs"), "utf8");
      assert.equal(checkHostConfig(getAdapter(id), env, home).status, "FAIL");
    });
  }

  test("[#1624] D-1624-LINKED-EXT-1: ctx_upgrade on a gemini extension linked to the running package names no plugin-root change", async (t) => {
    const home = tmp(t);
    link(home, "gemini", REPO);
    const was = process.argv[1];
    process.argv[1] = path.join(REPO, "server.mjs");
    try {
      const reply = await runUpgrade({ mode: "upgrade" }, { project: { projectKey: "0123456789abcdef", worktree: path.join(home, "repo"), agent: "gemini" }, env: { HOME: home, USERPROFILE: home, PATH: process.env.PATH ?? "" }, signal: new AbortController().signal });
      assert.equal(reply.text.includes(C.UPGRADE_PLUGIN_ROOT_AREA), false, reply.text);
    } finally { process.argv[1] = was; }
  });

  test("[#1624] D-1624-LINKED-EXT-1: uninstall removes the link dir, never the package the link names", async (t) => {
    const home = tmp(t);
    const pkg = path.join(home, "pkg");
    mkdirSync(pkg);
    writeFileSync(path.join(pkg, "keep.txt"), "x");
    const ext = link(home, "gemini", pkg);
    assert.equal(resolvePluginRootOf(getAdapter("gemini"), { HOME: home, USERPROFILE: home }), ext);
    assert.ok(existsSync(path.join(pkg, "keep.txt")));
  });
});
