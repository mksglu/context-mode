// tests/0019-setup-engine.test.mjs
// Area: ADR-0019 (interactive setup, npm channel), ADR-0023, PRD-setup.
// One file per ADR area (ADR-0024). A new setup test goes into the describe block of its section.
import { describe, test } from "node:test";
import { CONC } from "./_lib/concurrency.mjs";
import { spawnSync } from "node:child_process";
import assert from "node:assert/strict";
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, statSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import ts from "typescript";
import { ADAPTERS } from "../src/adapters/table.ts";
import { TOOL_ORDER } from "../src/core/contracts/constants.ts";
import { NOT_SET_UP_REASON, OVERHEAD_P95_MS } from "../src/setup/engine.ts";
import { hookCommandString, stableNodePath, SETUP_NODE } from "../src/setup/registry.ts";
import { qwenHooksOff } from "../src/setup/qwen-gate.ts";
import { hookHashOf, pluginTrustEntries } from "../src/setup/codex-trust.ts";
import { assertWritable, buildRegistry, hostBin, installExitOk, pathEntries, runDoctor, runRemove, runSetup, spawnForm, spawnShim, whichBin, winCmdLine, LOCK_FILE, BACKUP_DIR, shellWord } from "../src/setup/index.ts";
import { generateManifests } from "../build/manifests.ts";
import { FAKE_APP_SERVER, PLUGIN_EVENTS, PLUGIN_ID, PLUGIN_KEY, hashOf } from "./_lib/codex-fake.mjs";
import { vscodeUserDirOf } from "../src/core/project/config-dir.ts";
import { detectV1 } from "../src/core/ops/detect-v1.ts";
import { runUninstall } from "../src/core/ops/uninstall.ts";
import { parseHostConfig } from "../src/core/ops/host-config.ts";
import { createHash } from "node:crypto";
import { BATCH, overheadOf, p95, referenceScript } from "../e2e/harness/hook-overhead.mjs";

  // serial: runSetup and runDoctor share in-process state; the tests fail when they overlap
describe("ADR-0019 section 3: setup engine (setup, doctor, remove, spawn, lock, backup)", () => {
  // Spec: docs/architecture/adr/0019-interactive-setup-and-npm-channel.md section 3 (setup flow) and Owner decisions D3, D4;
  // https://github.com/mksglu/context-mode/blob/274600e2ffab843e89c1dfa09b0d649e650c962f/docs/v2/spikes/setup/S-V1.md (v1 entries). E2E style: temp HOME, a fake package dir (server.mjs answers MCP
  // initialize + tools/list, hook.mjs answers a hook call), fake agent binaries on a temp PATH.


  const NODE = SETUP_NODE; // D-STABLE-NODE-1: the node setup writes

  function fakePkg(root, { tools = TOOL_ORDER } = {}) {
    const dir = path.join(root, "pkg");
    mkdirSync(dir, { recursive: true });
    writeFileSync(path.join(dir, "server.mjs"), `
import { createInterface } from "node:readline";
const tools = ${JSON.stringify([...tools])};
const rl = createInterface({ input: process.stdin });
rl.on("line", (l) => {
  const m = JSON.parse(l);
  if (m.id === undefined) return;
  const result = m.method === "initialize"
    ? { protocolVersion: "2025-06-18", capabilities: { tools: {} }, serverInfo: { name: "context-mode", version: "2.0.0" } }
    : { tools: tools.map((name) => ({ name, inputSchema: { type: "object" } })) };
  process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: m.id, result }) + "\\n");
});
`);
    writeFileSync(path.join(dir, "hook.mjs"), `let s = ""; process.stdin.on("data", (d) => { s += d; }); process.stdin.on("end", () => { const p = JSON.parse(s); if (!JSON.stringify(p).includes("context-mode-doctor-hook-runs")) return; const t = "deny: run ctx_execute; ctx_search( finds the rest"; process.stderr.write(t + "\\n"); process.stdout.write(JSON.stringify({ decision: "deny", reason: t })); });\n`);
    writeFileSync(path.join(dir, "package.json"), JSON.stringify({ name: "context-mode", version: "2.0.0" }));
    // ADR-0020: the release package ships skills/; setup renders them into the host skill dir.
    cpSync(path.join(import.meta.dirname, "..", "skills"), path.join(dir, "skills"), { recursive: true });
    cpSync(path.join(import.meta.dirname, "..", "skills"), path.join(dir, "pi", "skills"), { recursive: true }); // D-HQ-SKILLS-1: pi prefix is ""
    cpSync(path.join(import.meta.dirname, "..", "skills"), path.join(dir, "claude-code", "skills"), { recursive: true }); // D-HQ-SKILLS-2
    return dir;
  }

  function fakeBin(root, name, script) {
    const dir = path.join(root, "bin");
    mkdirSync(dir, { recursive: true });
    const file = path.join(dir, name);
    writeFileSync(file, `#!/bin/sh\n${script}\n`);
    chmodSync(file, 0o755);
    return dir;
  }

  /** The real Claude Code in npm's global layout (ADR-0012: a package.json named @anthropic-ai/claude-code):
   *  <binDir>/claude -> <root>/npm/lib/node_modules/@anthropic-ai/claude-code/cli.sh. Returns the resolved file. */
  function fakeClaude(root, binDir, script) {
    const pkg = path.join(root, "npm", "lib", "node_modules", "@anthropic-ai", "claude-code");
    mkdirSync(pkg, { recursive: true });
    writeFileSync(path.join(pkg, "package.json"), JSON.stringify({ name: "@anthropic-ai/claude-code", version: "2.0.0" }));
    const file = path.join(pkg, "cli.sh");
    writeFileSync(file, `#!/bin/sh\n${script}\n`);
    chmodSync(file, 0o755);
    mkdirSync(binDir, { recursive: true });
    symlinkSync(file, path.join(binDir, "claude"));
    return realpathSync(file);
  }

  /** A wrapper first on PATH (like the claude-worktree shim): a script outside the Claude Code package. */
  function claudeShim(root, ran) {
    const dir = path.join(root, "shims");
    mkdirSync(dir, { recursive: true });
    writeFileSync(path.join(dir, "claude"), `#!/bin/sh\ntouch "${ran}"\nexit 1\n`);
    chmodSync(path.join(dir, "claude"), 0o755);
    return dir;
  }

  function sandbox(t) {
    const root = mkdtempSync(path.join(tmpdir(), "cm-setup-"));
    t.after(() => rmSync(root, { recursive: true, force: true }));
    const home = path.join(root, "home");
    mkdirSync(home, { recursive: true });
    const bin = path.join(root, "bin");
    mkdirSync(bin, { recursive: true });
    // The D3 timing budget is gated by e2e/checks/setup-hook-overhead.mjs; shared runners jitter past 15 ms here.
    return { root, home, bin, pkgDir: fakePkg(root),
      env: { PATH: [bin, "/usr/bin", "/bin"].join(path.delimiter), HOME: home, USERPROFILE: home, CM_HOOK_OVERHEAD_BUDGET_MS: "60000" } };
  }

  function put(file, text) {
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, text);
    return file;
  }

  const CODEX_V1 = `model = "o3"\n\n[mcp_servers.context-mode]\ncommand = "context-mode"\n`;
  const KIRO_USER = `{\n  "mcpServers": {\n    "other": { "command": "other-server" }\n  }\n}\n`;
  const CODEX_HOOKS_V1 = JSON.stringify({ hooks: { PreToolUse: [{ hooks: [{ type: "command", command: "context-mode hook codex PreToolUse" }] }], Stop: [{ hooks: [{ type: "command", command: "my-own-hook" }] }] } }, null, 2) + "\n";

  test("registry: one check row per adapter row, built from src/adapters/table.ts", () => {
    const reg = buildRegistry({ home: "/h", pkgDir: "/abs/pkg", env: {} });
    assert.deepEqual(reg.map((r) => r.id), ADAPTERS.map((a) => a.id));
    for (const r of reg) {
      const row = ADAPTERS.find((a) => a.id === r.id);
      assert.equal(r.installMode, row.installMode);
      assert.ok(r.goldenPayload && typeof r.goldenPayload === "object", `${r.id} golden payload`);
      for (const p of r.allowedWrites) assert.ok(path.isAbsolute(p), `${r.id} write path absolute`);
      const text = JSON.stringify(r);
      assert.ok(!/\bnpx\b/.test(text), `${r.id}: never npx`);
    }
  });

  // D-R44-QWEN-WIN-1 (host audit qwen-3): Qwen spawns a hook through cmd.exe /d /s /c; a quoted node path reaches node with literal quotes.
  test("[D-R44-QWEN-WIN-1] registry: qwen on Windows writes bare node, the doctor runs the absolute node; other hosts keep the absolute path", () => {
    const reg = buildRegistry({ home: "/h", pkgDir: "/abs/pkg", env: {}, platform: "win32" });
    const qwen = reg.find((r) => r.id === "qwen");
    assert.equal(qwen.hookCommand[0], "node");
    assert.equal(qwen.hookRunCommand[0], NODE);
    assert.equal(hookCommandString(qwen).startsWith('node "'), true, hookCommandString(qwen));
    assert.equal(reg.find((r) => r.id === "kiro").hookCommand[0], NODE);
    const posix = buildRegistry({ home: "/h", pkgDir: "/abs/pkg", env: {}, platform: "linux" });
    assert.equal(posix.find((r) => r.id === "qwen").hookCommand[0], NODE);
  });

  // D-STABLE-NODE-1 (host audit copilot-cli-3, vscode-3; #1183 stable-interpreter-path): a Homebrew node runs from
  // <prefix>/Cellar/node/<version>/bin/node, a dir `brew upgrade node` removes. <prefix>/bin/node links to the same binary
  // and survives the upgrade, so setup writes that one.
  test("[D-STABLE-NODE-1] setup writes the stable Homebrew node link, not the versioned Cellar path", () => {
    const cellar = "/opt/homebrew/Cellar/node/26.8.1/bin/node";
    const same = { exists: (p) => p === "/opt/homebrew/bin/node", real: () => cellar };
    assert.equal(stableNodePath(cellar, same), "/opt/homebrew/bin/node");
    assert.equal(stableNodePath(cellar, { exists: () => false, real: () => cellar }), cellar); // no link: keep the real path
    assert.equal(stableNodePath(cellar, { exists: () => true, real: (p) => p }), cellar); // link names another node: keep
    assert.equal(stableNodePath("/usr/local/bin/node", same), "/usr/local/bin/node"); // not a Cellar path: unchanged
  });

  test("registry: server and hook commands are absolute node + absolute file, never the bin name", () => {
    const reg = buildRegistry({ home: "/h", pkgDir: "/abs/pkg", env: {} });
    for (const r of reg.filter((x) => x.hookCommand)) {
      // D-C166-WIN-FIRE-2: codex on Windows writes bare node (0.166 runs hooks in PowerShell); the doctor runs hookRunCommand
      const node = ["codex", "qwen", "copilot-cli", "vscode"].includes(r.id) && process.platform === "win32" ? "node" : NODE; // D-R44-QWEN-WIN-1, #1375
      assert.deepEqual(r.hookCommand, [node, path.join("/abs/pkg", "hook.mjs"), "--agent", r.id]);
      assert.equal(r.hookRunCommand[0], NODE);
    }
    const codex = reg.find((r) => r.id === "codex");
    assert.deepEqual(codex.serverCommand, [NODE, path.join("/abs/pkg", "server.mjs"), "--agent", "codex"]);
  });

  test("instruction files: the allowlist guard refuses every routing-instruction file", () => {
    const reg = buildRegistry({ home: "/h", pkgDir: "/abs/pkg", env: {} });
    for (const name of ["CLAUDE.md", "AGENTS.md", "AGENTS.override.md", "GEMINI.md", "QWEN.md", "copilot-instructions.md", "KIRO.md"]) {
      assert.throws(() => assertWritable(reg.find((r) => r.id === "codex"), path.join("/h/.codex", name)), /not allowed/);
    }
    assert.throws(() => assertWritable(reg.find((r) => r.id === "codex"), "/h/.bashrc"), /not allowed/);
    assert.doesNotThrow(() => assertWritable(reg.find((r) => r.id === "codex"), path.join("/h", ".codex", "config.toml")));
  });

  // #1679 finding 7 (D-1679-EMPTY-GROUP-1): the v1 entry pass deleted every hook group with an empty inner list, also one
  // the user or another tool left empty before setup, where setup removed nothing. ADR-0019: setup touches only its own keys.
  test("[#1679] setup: a hook group that was empty before setup stays; only a group setup emptied goes", async (t) => {
    const s = sandbox(t);
    put(path.join(s.home, ".codex", "config.toml"), CODEX_V1);
    const doc = JSON.parse(CODEX_HOOKS_V1);
    doc.hooks.Stop.push({ matcher: "user-kept", hooks: [] });
    const codexHooks = put(path.join(s.home, ".codex", "hooks.json"), JSON.stringify(doc, null, 2) + "\n");
    const res = await runSetup({ home: s.home, pkgDir: s.pkgDir, env: s.env, agents: ["codex"], runId: "r1679g" });
    assert.equal(res.agents[0].status, "PASS", JSON.stringify(res.agents[0], null, 2));
    const hooks = JSON.parse(readFileSync(codexHooks, "utf8"));
    assert.deepEqual(hooks.hooks.Stop.find((g) => g.matcher === "user-kept"), { matcher: "user-kept", hooks: [] }, JSON.stringify(hooks.hooks.Stop));
    assert.equal(hooks.hooks.Stop[0].hooks[0].command, "my-own-hook");
  });

  test("setup: replaces v1 entries, keeps user keys, verifies, backs up, releases the lock", async (t) => {
    const s = sandbox(t);
    const codexToml = put(path.join(s.home, ".codex", "config.toml"), CODEX_V1);
    const codexHooks = put(path.join(s.home, ".codex", "hooks.json"), CODEX_HOOKS_V1);
    const kiro = put(path.join(s.home, ".kiro", "settings", "mcp.json"), KIRO_USER);
    const res = await runSetup({ home: s.home, pkgDir: s.pkgDir, env: s.env, agents: ["codex", "kiro"], runId: "r1" });
    assert.equal(res.exitCode, 0, JSON.stringify(res, null, 2));
    const byId = Object.fromEntries(res.agents.map((a) => [a.id, a]));
    assert.equal(byId.codex.status, "PASS");
    assert.equal(byId.kiro.status, "PASS");
    assert.ok(byId.codex.v1.length > 0, "v1 entries detected");
    const toml = readFileSync(codexToml, "utf8");
    assert.match(toml, /model = "o3"/);
    assert.ok(toml.includes(JSON.stringify(NODE)), "absolute node");
    assert.ok(toml.includes(JSON.stringify(path.join(s.pkgDir, "server.mjs"))), "absolute server.mjs");
    const hooks = JSON.parse(readFileSync(codexHooks, "utf8"));
    assert.equal(hooks.hooks.PreToolUse[0].hooks[0].command, `${process.platform === "win32" ? "node" : `"${NODE}"`} "${path.join(s.pkgDir, "hook.mjs")}" --agent codex`); // D-C166-WIN-FIRE-2
    assert.equal(hooks.hooks.Stop[0].hooks[0].command, "my-own-hook");
    const k = JSON.parse(readFileSync(kiro, "utf8"));
    assert.deepEqual(k.mcpServers.other, { command: "other-server" });
    assert.deepEqual(k.mcpServers["context-mode"], { command: NODE, args: [path.join(s.pkgDir, "server.mjs"), "--agent", "kiro"] });
    for (const id of ["codex", "kiro"]) {
      const names = byId[id].checks.map((c) => c.name);
      for (const n of ["parse", "mcp", "hook"]) assert.ok(names.includes(n), `${id} check ${n}`);
      assert.ok(byId[id].checks.every((c) => c.ok), JSON.stringify(byId[id].checks));
      const hook = byId[id].checks.find((c) => c.name === "hook");
      assert.ok(typeof hook.overheadP95Ms === "number" && typeof hook.wallP95Ms === "number" && typeof hook.bareP95Ms === "number");
    }
    assert.equal(res.backupDir, path.join(s.home, ".context-mode", BACKUP_DIR, "r1"));
    assert.equal(readFileSync(path.join(res.backupDir, "files", "0"), "utf8").length > 0, true);
    assert.equal(existsSync(path.join(s.home, ".context-mode", LOCK_FILE)), false);
  });

  // #1318 (D-DATA-DIR-ENV-1): with CONTEXT_MODE_DATA_DIR set, setup keeps its backups and lock there, and --remove reads them back.
  test("[#1318] setup and --remove use CONTEXT_MODE_DATA_DIR for backups and the lock; ~/.context-mode is not created", async (t) => {
    const s = sandbox(t);
    const data = path.join(s.root, "profile-work", "cm-data");
    const env = { ...s.env, CONTEXT_MODE_DATA_DIR: data };
    const codexToml = put(path.join(s.home, ".codex", "config.toml"), CODEX_V1);
    const res = await runSetup({ home: s.home, pkgDir: s.pkgDir, env, agents: ["codex"], runId: "r1" });
    assert.equal(res.exitCode, 0, JSON.stringify(res, null, 2));
    assert.equal(res.backupDir, path.join(data, BACKUP_DIR, "r1"));
    assert.equal(existsSync(path.join(s.home, ".context-mode")), false, "the default data dir is not created");
    assert.equal(runRemove({ home: s.home, env }).exitCode, 0);
    assert.equal(readFileSync(codexToml, "utf8"), CODEX_V1);
  });

  // #1327 (D-1327-CODEX-ENV-1, wwcxbc, Codex Desktop 26.1103 on Windows, CODEX_HOME=D:\\Codex\\.codex): Codex Desktop starts
  // the MCP server with a short env allowlist that drops CODEX_HOME, so the server read ~/.codex and D3 said FAIL.
  test("[#1327] registry: with CODEX_HOME=D:\\Codex\\.codex the codex MCP entry carries env.CODEX_HOME; without it, no env table", () => {
    const win = buildRegistry({ home: "C:\\Users\\wwcxbc", pkgDir: "C:\\pkg", env: { CODEX_HOME: "D:\\Codex\\.codex" }, platform: "win32" }).find((r) => r.id === "codex");
    assert.deepEqual(win.config.value.env, { CODEX_HOME: "D:\\Codex\\.codex" });
    const plain = buildRegistry({ home: "/h", pkgDir: "/abs/pkg", env: {} }).find((r) => r.id === "codex");
    assert.equal(plain.config.value.env, undefined);
  });

  test("[#1327] setup writes [mcp_servers.context-mode.env] CODEX_HOME, keeps the user's env keys and env_vars, and a second run changes nothing", async (t) => {
    const s = sandbox(t);
    const codexHome = path.join(s.root, "Codex", ".codex");
    const env = { ...s.env, CODEX_HOME: codexHome };
    const toml = put(path.join(codexHome, "config.toml"), 'model = "o3"\n\n[mcp_servers.context-mode]\ncommand = "context-mode"\nenv_vars = ["HTTPS_PROXY"]\n\n[mcp_servers.context-mode.env]\nMY_KEY = "mine"\n');
    const res = await runSetup({ home: s.home, pkgDir: s.pkgDir, env, agents: ["codex"], runId: "r1" });
    assert.equal(res.exitCode, 0, JSON.stringify(res, null, 2));
    const text = readFileSync(toml, "utf8");
    assert.ok(text.includes(`CODEX_HOME = ${JSON.stringify(codexHome)}`), text);
    assert.ok(text.includes('MY_KEY = "mine"') && text.includes('env_vars = ["HTTPS_PROXY"]'), text);
    assert.deepEqual(detectV1("codex", s.home, { codexDir: codexHome }).filter((f) => f.file === toml), [], "the env table of the v2 entry is no v1 leftover");
    const again = await runSetup({ home: s.home, pkgDir: s.pkgDir, env, agents: ["codex"], runId: "r2" });
    assert.deepEqual(again.agents[0].changes, []);
    assert.equal(readFileSync(toml, "utf8"), text);
  });

  // #1359 (HengYangDS, D-1359-CODEX-TOOLS-1): re-running `setup --yes --agents codex` deleted the user's
  // [mcp_servers.context-mode.tools.<tool>] approval_mode tables (Codex-native user config) from config.toml.
  test("[#1359] setup again keeps the user's [mcp_servers.context-mode.tools.*] approval tables and their values", async (t) => {
    const s = sandbox(t);
    const res = await runSetup({ home: s.home, pkgDir: s.pkgDir, env: s.env, agents: ["codex"], runId: "r1" });
    assert.equal(res.exitCode, 0, JSON.stringify(res.agents));
    const toml = path.join(s.home, ".codex", "config.toml");
    const approvals = '\n[mcp_servers.context-mode.tools.ctx_execute]\napproval_mode = "auto"\n\n[mcp_servers.context-mode.tools.ctx_batch]\napproval_mode = "prompt"\n';
    writeFileSync(toml, readFileSync(toml, "utf8") + approvals);
    const before = readFileSync(toml, "utf8");
    const again = await runSetup({ home: s.home, pkgDir: s.pkgDir, env: s.env, agents: ["codex"], runId: "r2" });
    assert.equal(again.exitCode, 0, JSON.stringify(again.agents));
    assert.deepEqual(again.agents[0].v1.filter((f) => f.file === toml), []);
    assert.deepEqual(again.agents[0].changes, []);
    assert.equal(readFileSync(toml, "utf8"), before);
  });

  // #1328 / #1329 (lisandroprada, fingerprint 2e26442450f2): on Node v23.9.0 setup failed with "mcp: tools/list returned
  // ctx_doctor, expected ..." and rolled back. Node is checked first: one line with the fix, no write, no rollback.
  test("[#1328] setup on Node v23.9.0 stops first with one NODE_TOO_OLD line and writes nothing", async (t) => {
    const s = sandbox(t);
    const codexToml = put(path.join(s.home, ".codex", "config.toml"), CODEX_V1);
    const res = await runSetup({ home: s.home, pkgDir: s.pkgDir, env: s.env, agents: ["codex"], runId: "r1", nodeVersion: "v23.9.0" });
    assert.equal(res.exitCode, 1);
    assert.deepEqual(res.agents, []);
    assert.equal(res.error, `Context Mode needs Node 24.15.0 or newer; you have v23.9.0 (${process.execPath}). Fix: nvm install 24, or install it from https://nodejs.org; put it first on PATH, then restart the agent.`);
    assert.equal(readFileSync(codexToml, "utf8"), CODEX_V1);
    assert.equal(existsSync(path.join(s.home, ".context-mode")), false, "no backup, no lock");
  });

  test("[#1328] a server that lists only ctx_doctor under an old node is reported as Node too old, not a tools/list mismatch", async (t) => {
    const s = sandbox(t);
    const pkgDir = fakePkg(path.join(s.root, "old"), { tools: ["ctx_doctor"] });
    // The node setup writes into the host config is the one that answers: a shim that reports v23.9.0.
    const pre = put(path.join(s.root, "oldnode.cjs"), "Object.defineProperty(process, 'version', { value: 'v23.9.0' });");
    put(path.join(s.home, ".codex", "config.toml"), CODEX_V1);
    const env = { ...s.env, NODE_OPTIONS: `--require ${pre}` };
    const res = await runSetup({ home: s.home, pkgDir, env, agents: ["codex"], runId: "r1" });
    const codex = res.agents.find((a) => a.id === "codex");
    assert.equal(codex.status, "FAIL", JSON.stringify(res, null, 2));
    assert.ok(codex.reason.includes(`mcp: Node too old: Context Mode needs Node 24.15.0 or newer; you have v23.9.0 (${NODE}). Fix: nvm install 24, or install it from https://nodejs.org; put it first on PATH, then restart the agent`), codex.reason);
    assert.ok(!codex.reason.includes("tools/list returned"), codex.reason);
  });

  test("setup: second run changes nothing and makes no backup", async (t) => {
    const s = sandbox(t);
    const codexToml = put(path.join(s.home, ".codex", "config.toml"), CODEX_V1);
    await runSetup({ home: s.home, pkgDir: s.pkgDir, env: s.env, agents: ["codex"], runId: "a" });
    const after1 = readFileSync(codexToml, "utf8");
    const res = await runSetup({ home: s.home, pkgDir: s.pkgDir, env: s.env, agents: ["codex"], runId: "b" });
    assert.equal(res.exitCode, 0);
    assert.deepEqual(res.agents[0].changes, []);
    assert.equal(readFileSync(codexToml, "utf8"), after1);
    assert.equal(existsSync(path.join(s.home, ".context-mode", BACKUP_DIR, "b")), false);
  });

  test("setup --remove restores every touched file byte for byte, and deletes files setup created", async (t) => {
    const s = sandbox(t);
    const codexToml = put(path.join(s.home, ".codex", "config.toml"), CODEX_V1);
    const kiro = path.join(s.home, ".kiro", "settings", "mcp.json");
    await runSetup({ home: s.home, pkgDir: s.pkgDir, env: s.env, agents: ["codex", "kiro"], runId: "r1" });
    assert.ok(existsSync(kiro));
    const rm = runRemove({ home: s.home });
    assert.equal(rm.exitCode, 0);
    assert.equal(readFileSync(codexToml, "utf8"), CODEX_V1);
    assert.equal(existsSync(kiro), false);
  });

  // D-OC2-REMOVE-1 (#1482 lane, r131): OpenCode 2's own install (`opencode plugin add context-mode`) writes "plugins" into
  // the opencode.json setup edits (D-OC2-NATIVE-CMD-1). The documented removal runs `opencode plugin remove context-mode`
  // first, then `context-mode setup --remove`. Real @opencode/cli 2.5.1: the host left `"plugins": []`, then --remove wrote
  // the whole pre-setup backup back, so `"plugins": ["context-mode"]` returned and a key the user added after setup was lost.
  // ADR-0019: setup touches only keys context-mode owns; --remove undoes setup's own changes and keeps every later edit.
  test("[D-OC2-REMOVE-1] setup --remove after the host removed its own plugin entry keeps it removed and keeps a key the user added after setup", async (t) => {
    const s = sandbox(t);
    const file = put(path.join(s.home, ".config", "opencode", "opencode.json"), `{\n  "model": "user/model",\n  "plugins": ["context-mode"]\n}\n`);
    const res = await runSetup({ home: s.home, pkgDir: s.pkgDir, env: s.env, agents: ["opencode"], runId: "r1" });
    assert.equal(res.exitCode, 0, JSON.stringify(res.agents, null, 2));
    const set = JSON.parse(readFileSync(file, "utf8"));
    assert.ok(set.mcp?.["context-mode"], "setup wrote its MCP entry");
    // `opencode plugin remove context-mode` (OpenCode 2.5.1 leaves an empty list), then the user adds a key.
    writeFileSync(file, JSON.stringify({ ...set, plugins: [], theme: "user-theme" }, null, 2) + "\n");
    const rm = runRemove({ home: s.home, env: s.env });
    assert.equal(rm.exitCode, 0, JSON.stringify(rm));
    assert.deepEqual(JSON.parse(readFileSync(file, "utf8")), { model: "user/model", plugins: [], theme: "user-theme" });
  });

  test("[D-OC2-REMOVE-1] setup --remove keeps a line the user added to a touched file after setup, and still drops setup's own entries", async (t) => {
    const s = sandbox(t);
    const codexToml = put(path.join(s.home, ".codex", "config.toml"), `model = "o3"\n`);
    const res = await runSetup({ home: s.home, pkgDir: s.pkgDir, env: s.env, agents: ["codex"], runId: "r1" });
    assert.equal(res.exitCode, 0, JSON.stringify(res.agents, null, 2));
    writeFileSync(codexToml, readFileSync(codexToml, "utf8").replace('model = "o3"\n', 'model = "o3"\napproval_policy = "never"\n'));
    const rm = runRemove({ home: s.home, env: s.env });
    assert.equal(rm.exitCode, 0, JSON.stringify(rm));
    assert.equal(readFileSync(codexToml, "utf8"), `model = "o3"\napproval_policy = "never"\n`);
  });

  // #1655 (2.2.25, Codex): the user added per-tool approval tables under setup's [mcp_servers.context-mode], so that
  // table was changed after setup and --remove kept it (D-OC2-REMOVE-1), with the server still registered. The run
  // still printed only "Restored 5 file(s)." and exited 0. The result now names each own key it kept, with the host's
  // own command that unregisters it (codex-rs cli/src/mcp_cmd.rs: `codex mcp remove <NAME>`).
  test("#1655 codex: setup --remove names the MCP entry it kept because the user changed it after setup, with the host's remove command", async (t) => {
    const s = sandbox(t);
    const codexToml = put(path.join(s.home, ".codex", "config.toml"), `# my comment\n`);
    const res = await runSetup({ home: s.home, pkgDir: s.pkgDir, env: s.env, agents: ["codex"], runId: "r1" });
    assert.equal(res.exitCode, 0, JSON.stringify(res.agents, null, 2));
    writeFileSync(codexToml, readFileSync(codexToml, "utf8") + `\n[mcp_servers.context-mode.tools.ctx_index]\napproval_mode = "approve"\n`);
    const rm = runRemove({ home: s.home, env: s.env });
    assert.equal(rm.exitCode, 0, JSON.stringify(rm));
    assert.ok(readFileSync(codexToml, "utf8").includes("[mcp_servers.context-mode]"), "the changed entry stays as the user has it");
    assert.deepEqual(rm.kept, [{
      agent: "codex", file: codexToml, key: "mcp_servers.context-mode",
      line: `Kept mcp_servers.context-mode in ${codexToml}: changed after setup, so it stays as it is. To remove it: codex mcp remove context-mode`,
    }]);
    const plain = sandbox(t);
    put(path.join(plain.home, ".codex", "config.toml"), `# my comment\n`);
    assert.equal((await runSetup({ home: plain.home, pkgDir: plain.pkgDir, env: plain.env, agents: ["codex"], runId: "r1" })).exitCode, 0);
    assert.deepEqual(runRemove({ home: plain.home, env: plain.env }).kept, [], "nothing changed after setup: nothing kept");
  });

  // D-R144-GW-KEEP-1 (r144 safety lane): the Private AI Gateway CLI keeps credentials.json, setup-state.json, install-id
  // and <file>.cm-setup-bak-<ts> in ~/.context-mode, and writes env.ANTHROPIC_BASE_URL, env.ANTHROPIC_CUSTOM_HEADERS,
  // env.ENABLE_TOOL_SEARCH and idleCompaction into ~/.claude/settings.json. A setup that dropped a v1 hook from that file
  // wrote the whole file and kept no key record, so --remove wrote the pre-setup backup back and lost the Gateway keys.
  // ADR-0019: --remove undoes only setup's own change (the hooks key) and keeps every key and file someone added later.
  test("[D-R144-GW-KEEP-1] setup --remove after the Gateway wrote its keys to ~/.claude/settings.json keeps them, and keeps the Gateway files in ~/.context-mode", { skip: process.platform === "win32" && "fake agent binaries are sh scripts" }, async (t) => {
    const s = sandbox(t);
    const state = path.join(s.root, "claude.state");
    fakeClaude(s.root, s.bin, `case "$1 $2" in
  "plugin list") if [ -f "${state}" ]; then echo "context-mode@context-mode 2.0.0"; fi ;;
  "plugin install") touch "${state}" ;;
esac
exit 0`);
    const v1Hooks = { PreToolUse: [{ matcher: "Bash", hooks: [{ type: "command", command: "context-mode hook claude-code pretooluse" }] }] };
    const settings = put(path.join(s.home, ".claude", "settings.json"), JSON.stringify({ model: "opus", hooks: v1Hooks }, null, 2) + "\n");
    const res = await runSetup({ home: s.home, pkgDir: s.pkgDir, env: s.env, agents: ["claude-code"], runId: "r1" });
    assert.equal(res.exitCode, 0, JSON.stringify(res.agents, null, 2));
    assert.equal(JSON.stringify(JSON.parse(readFileSync(settings, "utf8")).hooks).includes("context-mode hook"), false, "setup dropped the v1 hook");
    // Then the Gateway CLI connects: its files in ~/.context-mode and its keys in ~/.claude/settings.json.
    const gwEnv = { ANTHROPIC_BASE_URL: "https://gateway.example.test", ANTHROPIC_CUSTOM_HEADERS: "x-cm-device-key: FAKE_TEST_ONLY", ENABLE_TOOL_SEARCH: "true" };
    const cm = path.join(s.home, ".context-mode");
    const gwFiles = {
      [path.join(cm, "credentials.json")]: JSON.stringify({ gateway: "https://gateway.example.test", deviceKey: "FAKE_TEST_ONLY" }) + "\n",
      [path.join(cm, "setup-state.json")]: JSON.stringify({ version: 1, claude: { [settings]: { idleCompaction: { had: false } } } }) + "\n",
      [path.join(cm, "install-id")]: "0f1e2d3c-test\n",
      [path.join(cm, "credentials.json.cm-setup-bak-20261217T230000Z")]: "{}\n",
      [`${settings}.cm-setup-bak-20261217T230000Z`]: readFileSync(settings, "utf8"),
    };
    for (const [f, text] of Object.entries(gwFiles)) put(f, text);
    const set = JSON.parse(readFileSync(settings, "utf8"));
    writeFileSync(settings, JSON.stringify({ ...set, env: gwEnv, idleCompaction: false }, null, 2) + "\n");
    const rm = runRemove({ home: s.home, env: s.env });
    assert.equal(rm.exitCode, 0, JSON.stringify(rm));
    const after = JSON.parse(readFileSync(settings, "utf8"));
    assert.deepEqual(after.env, gwEnv, "the Gateway env keys stay");
    assert.equal(after.idleCompaction, false, "the Gateway idleCompaction key stays");
    assert.equal(after.model, "opus", "a key from before setup stays");
    assert.deepEqual(after.hooks, v1Hooks, "--remove undoes setup's own change to hooks");
    for (const [f, text] of Object.entries(gwFiles)) assert.equal(readFileSync(f, "utf8"), text, `${f} is byte-equal`);
  });

  test("setup: host files with a BOM and CRLF (PowerShell 5 UTF8) parse, are edited, and keep their layout; the backup holds the original bytes (CC-WIN-3)", async (t) => {
    const s = sandbox(t);
    const bom = "\uFEFF";
    const crlf = (text) => text.split("\n").join("\r\n");
    const hooksRaw = bom + crlf(CODEX_HOOKS_V1);
    const tomlRaw = bom + crlf(CODEX_V1);
    const codexHooks = put(path.join(s.home, ".codex", "hooks.json"), hooksRaw);
    const codexToml = put(path.join(s.home, ".codex", "config.toml"), tomlRaw);
    const res = await runSetup({ home: s.home, pkgDir: s.pkgDir, env: s.env, agents: ["codex"], runId: "r1" });
    assert.equal(res.exitCode, 0, JSON.stringify(res, null, 2));
    for (const f of [codexHooks, codexToml]) {
      const out = readFileSync(f, "utf8");
      assert.equal(out.charCodeAt(0), 0xfeff, `${f} keeps its BOM`);
      assert.equal(out.split("\r\n").join("").includes("\n"), false, `${f}: every line end is CRLF`);
    }
    const hooks = JSON.parse(readFileSync(codexHooks, "utf8").slice(1));
    assert.equal(hooks.hooks.PreToolUse[0].hooks[0].command, `${process.platform === "win32" ? "node" : `"${NODE}"`} "${path.join(s.pkgDir, "hook.mjs")}" --agent codex`); // D-C166-WIN-FIRE-2
    assert.equal(hooks.hooks.Stop[0].hooks[0].command, "my-own-hook");
    const saved = readdirSync(path.join(res.backupDir, "files")).map((n) => readFileSync(path.join(res.backupDir, "files", n), "utf8"));
    assert.ok(saved.includes(hooksRaw) && saved.includes(tomlRaw), "backup keeps the original bytes");
    const rm = await runRemove({ home: s.home, env: s.env, runId: "r1" });
    assert.equal(rm.exitCode, 0);
    assert.equal(readFileSync(codexHooks, "utf8"), hooksRaw);
    assert.equal(readFileSync(codexToml, "utf8"), tomlRaw);
  });

  test("setup: a file that does not parse is refused and left as is", async (t) => {
    const s = sandbox(t);
    const kiro = put(path.join(s.home, ".kiro", "settings", "mcp.json"), "{ not json");
    const res = await runSetup({ home: s.home, pkgDir: s.pkgDir, env: s.env, agents: ["kiro"], runId: "r" });
    assert.equal(res.exitCode, 1);
    assert.equal(res.agents[0].status, "FAIL");
    assert.match(res.agents[0].reason, /does not parse/);
    assert.equal(readFileSync(kiro, "utf8"), "{ not json");
  });

  // #1468: a config.toml that does not parse names the line and the parser's reason, so the user can find the bad line.
  test("[#1468] setup: a codex config.toml that does not parse names the line and the reason, and is left as is", async (t) => {
    const s = sandbox(t);
    const bad = `model = "o3"\n\n[mcp_servers.other]\nargs = ["a" "b"]\ncommand = "x"\n`;
    const toml = put(path.join(s.home, ".codex", "config.toml"), bad);
    const res = await runSetup({ home: s.home, pkgDir: s.pkgDir, env: s.env, agents: ["codex"], runId: "r" });
    const a = res.agents[0];
    assert.equal(a.status, "FAIL", JSON.stringify(a, null, 2));
    assert.ok(a.reason.includes(toml) && a.reason.includes("does not parse"), a.reason);
    assert.ok(a.reason.includes("line 4"), `names the bad line: ${a.reason}`);
    assert.ok(a.reason.includes("Expected comma"), `names the reason: ${a.reason}`);
    assert.equal(readFileSync(toml, "utf8"), bad);
  });

  test("setup: a held lock stops the run before any write", async (t) => {
    const s = sandbox(t);
    put(path.join(s.home, ".context-mode", LOCK_FILE), JSON.stringify({ pid: process.pid, runId: "other" }));
    const codexToml = put(path.join(s.home, ".codex", "config.toml"), CODEX_V1);
    const res = await runSetup({ home: s.home, pkgDir: s.pkgDir, env: s.env, agents: ["codex"], runId: "r" });
    assert.equal(res.exitCode, 1);
    assert.match(res.error, /lock/);
    assert.equal(readFileSync(codexToml, "utf8"), CODEX_V1);
  });

  // #1429: a lock names its holder (pid, runId, age) so the user can tell a live run from a left-over lock.
  test("[#1429] setup: a held lock error names the holder pid, its runId and its age", async (t) => {
    const s = sandbox(t);
    put(path.join(s.home, ".context-mode", LOCK_FILE), JSON.stringify({ pid: process.pid, runId: "other", startedAt: Date.now() - 5_000 }));
    put(path.join(s.home, ".codex", "config.toml"), CODEX_V1);
    const res = await runSetup({ home: s.home, pkgDir: s.pkgDir, env: s.env, agents: ["codex"], runId: "r" });
    assert.equal(res.exitCode, 1);
    assert.ok(res.error.includes(`pid ${process.pid}`), res.error);
    assert.ok(res.error.includes("other"), `names the holder runId: ${res.error}`);
    assert.match(res.error, /\b[0-9]+ ?s\b/, `names the lock age: ${res.error}`);
  });

  // #1429: a live pid is not proof of a live setup run (pid reused after kill -9 or a closed terminal, pid 1).
  // A lock older than any setup run is left over: the next run takes it over (ADR-0019: "the next run sees the lock,
  // finishes or rolls back"), it does not refuse forever.
  test("[#1429] setup: a lock older than a setup run is taken over, even when its pid is alive", async (t) => {
    const s = sandbox(t);
    const lock = put(path.join(s.home, ".context-mode", LOCK_FILE), JSON.stringify({ pid: process.pid, runId: "old", startedAt: Date.now() - 3_600_000 }));
    const codexToml = put(path.join(s.home, ".codex", "config.toml"), CODEX_V1);
    const res = await runSetup({ home: s.home, pkgDir: s.pkgDir, env: s.env, agents: ["codex"], runId: "r" });
    assert.equal(res.error, undefined, res.error);
    assert.equal(res.exitCode, 0, JSON.stringify(res, null, 2));
    assert.notEqual(readFileSync(codexToml, "utf8"), CODEX_V1, "setup applied");
    assert.equal(existsSync(lock), false, "lock released");
  });

  test("[#1429] setup: a 2.2.4 lock ({pid, runId}, no start time) older than a setup run is taken over (age from the file)", async (t) => {
    const s = sandbox(t);
    const lock = put(path.join(s.home, ".context-mode", LOCK_FILE), JSON.stringify({ pid: process.pid, runId: "old" }));
    const hourAgo = new Date(Date.now() - 3_600_000);
    utimesSync(lock, hourAgo, hourAgo);
    put(path.join(s.home, ".codex", "config.toml"), CODEX_V1);
    const res = await runSetup({ home: s.home, pkgDir: s.pkgDir, env: s.env, agents: ["codex"], runId: "r" });
    assert.equal(res.error, undefined, res.error);
    assert.equal(res.exitCode, 0, JSON.stringify(res, null, 2));
  });

  // D-SETUP-LOCK-1: the lock was created, then written ("wx"), so a run that read it in between saw an empty file, took
  // it as left over and removed it; a run that took a stale lock over removed whatever lock was there by then, also a
  // new live one of a third run; and a run ended by removing the lock file whoever held it by then. Two setup runs then
  // edited the same host files at once.
  test("[D-SETUP-LOCK-1] setup: a lock file still being written (empty, just made) is held, not left over", async (t) => {
    const s = sandbox(t);
    const lock = put(path.join(s.home, ".context-mode", LOCK_FILE), "");
    const codexToml = put(path.join(s.home, ".codex", "config.toml"), CODEX_V1);
    const res = await runSetup({ home: s.home, pkgDir: s.pkgDir, env: s.env, agents: ["codex"], runId: "r" });
    assert.equal(res.exitCode, 1, JSON.stringify(res, null, 2));
    assert.match(String(res.error), /setup lock held/);
    assert.equal(readFileSync(codexToml, "utf8"), CODEX_V1, "no write");
    assert.equal(readFileSync(lock, "utf8"), "", "the other run's lock is kept");
  });

  test("[D-SETUP-LOCK-1] setup: a run that takes a stale lock over keeps the live lock another run took first", async (t) => {
    const s = sandbox(t);
    const lock = put(path.join(s.home, ".context-mode", LOCK_FILE), JSON.stringify({ pid: process.pid, runId: "old", startedAt: Date.now() - 3_600_000 }));
    const codexToml = put(path.join(s.home, ".codex", "config.toml"), CODEX_V1);
    const live = JSON.stringify({ pid: process.pid, runId: "first", startedAt: Date.now() });
    // A child process runs setup with node:fs patched: right after it reads the stale lock, another run takes the lock over.
    const code = [
      'import fs from "node:fs";',
      'import { syncBuiltinESMExports } from "node:module";',
      "const [setupUrl, argsJson] = process.argv.slice(1);",
      "const a = JSON.parse(argsJson);",
      "const read = fs.readFileSync;",
      "let raced = false;",
      "fs.readFileSync = function (p, ...rest) {",
      "  const out = read.call(this, p, ...rest);",
      "  if (!raced && String(p) === a.lock) { raced = true; fs.writeFileSync(a.lock, a.live); }",
      "  return out;",
      "};",
      "syncBuiltinESMExports();",
      "const { runSetup } = await import(setupUrl);",
      "const res = await runSetup({ home: a.home, pkgDir: a.pkgDir, env: a.env, agents: ['codex'], runId: 'second' });",
      "console.log(JSON.stringify({ exitCode: res.exitCode, error: res.error ?? null, raced }));",
    ].join("\n");
    const setupUrl = new URL("../src/setup/index.ts", import.meta.url).href;
    const r = spawnSync(process.execPath, ["--input-type=module", "-e", code, setupUrl, JSON.stringify({ home: s.home, pkgDir: s.pkgDir, env: s.env, lock, live })], { encoding: "utf8" });
    assert.equal(r.status, 0, r.stderr);
    const out = JSON.parse(r.stdout.trim().split("\n").pop());
    assert.equal(out.raced, true);
    assert.equal(out.exitCode, 1, JSON.stringify(out));
    assert.match(String(out.error), /setup lock held.*first/);
    assert.equal(readFileSync(codexToml, "utf8"), CODEX_V1, "no write");
    assert.equal(existsSync(lock) ? readFileSync(lock, "utf8") : null, live, "the live lock of the first run is kept");
  });

  test("[D-SETUP-LOCK-1] setup: a run ends by removing its own lock only", async (t) => {
    const s = sandbox(t);
    const lockFile = path.join(s.home, ".context-mode", LOCK_FILE);
    put(path.join(s.home, ".codex", "config.toml"), CODEX_V1);
    const other = JSON.stringify({ pid: process.pid, runId: "other", startedAt: Date.now() });
    // While this run works, another run took the lock over (it found this run's lock left over).
    const res = await runSetup({ home: s.home, pkgDir: s.pkgDir, env: s.env, agents: ["codex"], runId: "r",
      onAgent: (id, phase) => { if (phase === "start") writeFileSync(lockFile, other); } });
    assert.equal(res.exitCode, 0, JSON.stringify(res, null, 2));
    assert.equal(existsSync(lockFile) ? readFileSync(lockFile, "utf8") : null, other, "the other run's lock is kept");
  });

  test("setup: a failed verify rolls that agent back byte for byte", async (t) => {
    const s = sandbox(t);
    const pkgDir = fakePkg(path.join(s.root, "bad"), { tools: ["ctx_execute"] });
    const codexToml = put(path.join(s.home, ".codex", "config.toml"), CODEX_V1);
    const res = await runSetup({ home: s.home, pkgDir, env: s.env, agents: ["codex"], runId: "r" });
    assert.equal(res.exitCode, 1);
    assert.equal(res.agents[0].status, "FAIL");
    assert.equal(res.agents[0].rolledBack, true);
    assert.equal(readFileSync(codexToml, "utf8"), CODEX_V1);
  });

  test("setup --dry-run returns the plan and writes nothing", async (t) => {
    const s = sandbox(t);
    const codexToml = put(path.join(s.home, ".codex", "config.toml"), CODEX_V1);
    const res = await runSetup({ home: s.home, pkgDir: s.pkgDir, env: s.env, agents: ["codex"], runId: "r", dryRun: true });
    assert.equal(res.exitCode, 0);
    assert.ok(res.agents[0].changes.length > 0);
    assert.equal(readFileSync(codexToml, "utf8"), CODEX_V1);
    assert.equal(existsSync(path.join(s.home, ".context-mode")), false);
  });

  test("setup: CLI agents use the agent's own command; missing binary is SKIPPED with the reason", { skip: process.platform === "win32" && "fake agent binaries are sh scripts" }, async (t) => {
    const s = sandbox(t);
    const log = path.join(s.root, "claude.log");
    const state = path.join(s.root, "claude.state");
    fakeClaude(s.root, s.bin, `echo "$@" >> "${log}"
case "$1 $2" in
  "plugin list") if [ -f "${state}" ]; then echo "context-mode@context-mode 2.0.0"; fi ;;
  "plugin install") touch "${state}" ;;
esac
exit 0`);
    const res = await runSetup({ home: s.home, pkgDir: s.pkgDir, env: s.env, agents: ["claude-code", "gemini"], runId: "r" });
    const byId = Object.fromEntries(res.agents.map((a) => [a.id, a]));
    assert.equal(byId["claude-code"].status, "PASS", JSON.stringify(byId["claude-code"], null, 2));
    assert.ok(readFileSync(log, "utf8").includes("plugin install context-mode@context-mode"));
    assert.ok(byId["claude-code"].checks.find((c) => c.name === "list").ok);
    assert.equal(byId.gemini.status, "SKIPPED");
    assert.match(byId.gemini.reason, /not on PATH/);
    assert.equal(readdirSync(s.home).includes(".gemini"), false);
  });

  const CLAUDE_FAKE = (state) => `case "$1 $2" in
  "plugin list") if [ -f "${state}" ]; then echo "context-mode@context-mode 2.0.0"; fi ;;
  "plugin install") touch "${state}" ;;
esac
exit 0`;

  test("[H8] setup: a shim first on PATH is skipped; setup and doctor run the real claude behind it and name it", { skip: process.platform === "win32" && "fake agent binaries are sh scripts" }, async (t) => {
    const s = sandbox(t);
    const ran = path.join(s.root, "shim-ran");
    fakeClaude(s.root, s.bin, CLAUDE_FAKE(path.join(s.root, "claude.state")));
    const real = path.join(s.bin, "claude"); // #1335: the PATH file that passed the check, not its realpath
    const env = { ...s.env, PATH: [claudeShim(s.root, ran), s.env.PATH].join(path.delimiter) };
    const opts = { home: s.home, pkgDir: s.pkgDir, env, agents: ["claude-code"] };
    const res = await runSetup({ ...opts, runId: "r" });
    assert.equal(res.agents[0].status, "PASS", JSON.stringify(res.agents[0], null, 2));
    assert.equal(res.agents[0].bin, real, "setup names the binary it ran");
    const doc = await runDoctor(opts);
    assert.equal(doc.agents[0].status, "PASS", JSON.stringify(doc.agents[0], null, 2));
    assert.equal(doc.agents[0].bin, real, "doctor names the binary it ran");
    assert.equal(existsSync(ran), false, "the shim never ran");
  });

  test("[H8] setup: only a shim on PATH is a FAIL that names the shim; the shim never runs", { skip: process.platform === "win32" && "fake agent binaries are sh scripts" }, async (t) => {
    const s = sandbox(t);
    const ran = path.join(s.root, "shim-ran");
    const shims = claudeShim(s.root, ran);
    const env = { ...s.env, PATH: [shims, s.env.PATH].join(path.delimiter) };
    const res = await runSetup({ home: s.home, pkgDir: s.pkgDir, env, agents: ["claude-code"], runId: "r" });
    assert.equal(res.agents[0].status, "FAIL");
    assert.equal(res.agents[0].reason, `no real claude binary on PATH; found only shim script(s): ${path.join(shims, "claude")}`);
    assert.equal(existsSync(ran), false, "the shim never ran");
  });

  test("[H8] hostBin: claude resolves to a native binary (Mach-O/ELF/PE magic) behind a shim; other agents are the first PATH hit", { skip: process.platform === "win32" && "symlinks need admin on Windows" }, (t) => {
    const s = sandbox(t);
    const shims = claudeShim(s.root, path.join(s.root, "shim-ran"));
    const native = path.join(s.root, "native");
    mkdirSync(native);
    symlinkSync(process.execPath, path.join(native, "claude"));
    const env = { PATH: [shims, native].join(path.delimiter) };
    assert.deepEqual(hostBin("claude", env), { file: path.join(native, "claude"), shims: [path.join(shims, "claude")] });
    assert.deepEqual(hostBin("claude", { PATH: shims }), { file: undefined, shims: [path.join(shims, "claude")] });
    writeFileSync(path.join(shims, "codex"), "#!/bin/sh\n");
    chmodSync(path.join(shims, "codex"), 0o755);
    assert.deepEqual(hostBin("codex", env), { file: path.join(shims, "codex"), shims: [] });
  });

  // #1675 D-1675-GEMINI-PYTHON-1: a PyPI package also installs a `gemini` command. Google's Gemini CLI is an npm package, so a
  // Python launcher is never it: setup ran `gemini extensions link` on it and reported its traceback as a setup FAIL.
  // The Windows launcher is pip's own form (distlib): an .exe, then "#!<python>", then a zip that holds __main__.py.
  const pipExe = () => Buffer.concat([Buffer.from("4d5a9000", "hex"), Buffer.alloc(3000), Buffer.from("#!C:\\Python313\\python.exe\r\nPK\x03\x04__main__.py from gemini.cli import main PK\x01\x02__main__.py"), Buffer.from("504b0506", "hex"), Buffer.alloc(18)]);
  test("[#1675] hostBin: a Python launcher named gemini is passed over, the next gemini on PATH is taken", { skip: process.platform === "win32" && "POSIX modes" }, () => {
    const root = mkdtempSync(path.join(tmpdir(), "cm-1675-"));
    try {
      const put = (dir, name, bytes) => { mkdirSync(path.join(root, dir), { recursive: true }); const f = path.join(root, dir, name); writeFileSync(f, bytes, { mode: 0o755 }); return f; };
      const dirs = (...d) => ({ PATH: d.map((x) => path.join(root, x)).join(path.delimiter) });
      const node = put("node", "gemini", "#!/usr/bin/env node\nimport './index.js'; // python\n");
      const py = [put("a", "gemini", "#!/usr/bin/python3\nfrom gemini.cli import main\n"), put("b", "gemini", "#!/usr/bin/env -S python3.13 -E\nimport x\n"),
        put("c", "gemini", `#!/bin/sh\n'''exec' "/a very long/venv/bin/python" "$0" "$@"\n' '''\nfrom gemini.cli import main\n`)];
      for (const [i, d] of ["a", "b", "c"].entries()) {
        assert.deepEqual(hostBin("gemini", dirs(d, "node")), { file: node, shims: [], foreign: [py[i]] }, d);
        assert.deepEqual(hostBin("gemini", dirs(d)), { file: undefined, shims: [], foreign: [py[i]] }, d);
      }
      assert.deepEqual(hostBin("gemini", dirs("node", "a")), { file: node, shims: [] }, "the first hit is the real one: as before");
      const sh = put("sh", "gemini", '#!/bin/sh\nexec /opt/gemini-cli/bin/gemini "$@"\n');
      assert.deepEqual(hostBin("gemini", dirs("sh")), { file: sh, shims: [] }, "a user's wrapper still runs");
      const exe = put("exe", "gemini", pipExe());
      assert.deepEqual(hostBin("gemini", dirs("exe")), { file: undefined, shims: [], foreign: [exe] }, "pip's Windows launcher");
      const sea = put("sea", "gemini", Buffer.concat([Buffer.from("4d5a9000", "hex"), Buffer.alloc(9000)]));
      assert.deepEqual(hostBin("gemini", dirs("sea")), { file: sea, shims: [] }, "another .exe is kept");
      const cx = put("cx", "codex", "#!/usr/bin/python3\n");
      assert.deepEqual(hostBin("codex", dirs("cx")), { file: cx, shims: [] }, "only gemini has this name clash");
    } finally { rmSync(root, { recursive: true, force: true }); }
  });

  test("[#1675] setup and doctor with a Python gemini on PATH: SKIPPED with the file and the reason, nothing runs, exit 0", { skip: process.platform === "win32" && "POSIX modes" }, async (t) => {
    const s = sandbox(t);
    const bin = path.join(s.root, "pybin");
    mkdirSync(bin);
    const gemini = path.join(bin, "gemini");
    writeFileSync(gemini, `#!/usr/bin/python3\nopen(${JSON.stringify(path.join(s.root, "ran"))}, "w")\n`, { mode: 0o755 });
    const o = { home: s.home, pkgDir: s.pkgDir, env: { ...s.env, PATH: bin }, agents: ["gemini"] };
    for (const res of [await runSetup({ ...o, runId: "r1" }), await runDoctor(o)]) {
      assert.equal(res.exitCode, 0, JSON.stringify(res));
      assert.equal(res.agents[0].status, "SKIPPED", JSON.stringify(res.agents[0]));
      assert.equal(res.agents[0].reason, `gemini not on PATH; ${gemini} is a Python program, not Google's Gemini CLI`);
    }
    assert.equal(existsSync(path.join(s.root, "ran")), false, "the foreign program never ran");
  });

  test("[H8] hostBin #1335: a mise-style shim (claude -> multi-call native launcher) runs as the PATH file, so argv[0] stays claude", { skip: process.platform === "win32" && "symlinks need admin on Windows" }, (t) => {
    // mise layout: ~/.local/share/mise/shims/claude -> ../bin/mise. mise reads argv[0] to pick the tool; run through the
    // realpath it sees argv[0] "mise" and answers `claude plugin marketplace add` with "unrecognized subcommand".
    // process.execPath is a native multi-call stand-in: node prints the argv[0] it was started with.
    const s = sandbox(t);
    const shimDir = path.join(s.root, "mise", "shims");
    mkdirSync(shimDir, { recursive: true });
    const shim = path.join(shimDir, "claude");
    symlinkSync(process.execPath, shim);
    const got = hostBin("claude", { PATH: shimDir });
    assert.deepEqual(got, { file: shim, shims: [] }, "the PATH file passed the native check and is the file that runs");
    const r = spawnSync(got.file, ["-e", "process.stdout.write(process.argv0)"], { encoding: "utf8" });
    assert.equal(path.basename(r.stdout), "claude", "the launcher sees the name the user typed");
  });

  // #1486 (claude-code 2.2.14, linux, Omarchy): "no real claude binary on PATH; found only shim script(s):
  // ~/.local/state/omarchy/agent-accounts/bin/claude, /usr/bin/claude". The distro package installs the native Claude Code at
  // /usr/lib/claude-code/claude and /usr/bin/claude as a launcher (omarchy-pkgs PKGBUILD): a shebang, two `export` lines and
  // one `exec /usr/lib/claude-code/claude "$@"`. That launcher only sets env and runs the native file with the same args,
  // so it is the real Claude Code; the account dispatcher before it stays a shim and never runs (ADR-0012, D-HF-CLAUDE-SHIM-1).
  test("[#1486] hostBin: a distro launcher (shebang, export lines, one exec of a native claude with \"$@\") is the real claude; the dispatcher before it stays a shim", { skip: process.platform === "win32" && "symlinks need admin on Windows" }, (t) => {
    const s = sandbox(t);
    const lib = path.join(s.root, "usr", "lib", "claude-code");
    mkdirSync(lib, { recursive: true });
    symlinkSync(process.execPath, path.join(lib, "claude")); // native stand-in (ELF/Mach-O magic)
    const usrBin = path.join(s.root, "usr", "bin");
    mkdirSync(usrBin, { recursive: true });
    const launcher = path.join(usrBin, "claude");
    writeFileSync(launcher, `#!/bin/bash\n\nexport DISABLE_UPDATES=1\nexport DISABLE_INSTALLATION_CHECKS=1\nexec ${path.join(lib, "claude")} "$@"\n`);
    chmodSync(launcher, 0o755);
    const ran = path.join(s.root, "dispatcher-ran");
    const accounts = path.join(s.root, "home", ".local", "state", "omarchy", "agent-accounts", "bin");
    mkdirSync(accounts, { recursive: true });
    writeFileSync(path.join(accounts, "claude"), `#!/bin/bash\ntouch "${ran}"\nexport CLAUDE_CONFIG_DIR="$HOME/.claude-$(cat "$HOME/.account")"\nexec ${launcher} "$@"\n`);
    chmodSync(path.join(accounts, "claude"), 0o755);
    assert.deepEqual(hostBin("claude", { PATH: [accounts, usrBin].join(path.delimiter) }), { file: launcher, shims: [path.join(accounts, "claude")] });
    assert.deepEqual(hostBin("claude", { PATH: usrBin }), { file: launcher, shims: [] });
    assert.equal(existsSync(ran), false, "the dispatcher never ran");
  });

  test("[#1486] hostBin: a launcher that runs anything besides export lines, or execs a script, stays a shim", { skip: process.platform === "win32" && "symlinks need admin on Windows" }, (t) => {
    const s = sandbox(t);
    const lib = path.join(s.root, "lib");
    mkdirSync(lib, { recursive: true });
    symlinkSync(process.execPath, path.join(lib, "claude"));
    writeFileSync(path.join(lib, "wrapper.sh"), "#!/bin/sh\nexit 0\n");
    const cases = [
      `#!/bin/bash\ntouch /tmp/x\nexec ${path.join(lib, "claude")} "$@"\n`, // a command besides export
      `#!/bin/bash\nexec ${path.join(lib, "wrapper.sh")} "$@"\n`, // target is a script
      `#!/bin/bash\nexec ${path.join(lib, "claude")} --model x "$@"\n`, // changes the args
      `#!/bin/bash\nexec ${path.join(lib, "claude")} "$@"\necho after\n`, // exec is not the last line
      `#!/bin/bash\nexec claude "$@"\n`, // not an absolute path
    ];
    cases.forEach((text, i) => {
      const d = path.join(s.root, `w${i}`);
      mkdirSync(d);
      writeFileSync(path.join(d, "claude"), text);
      chmodSync(path.join(d, "claude"), 0o755);
      assert.deepEqual(hostBin("claude", { PATH: d }), { file: undefined, shims: [path.join(d, "claude")] }, text);
    });
  });

  // #1484 (claude-code 2.2.14, win32): "hook: hook exited null: ; hook-runs: hook did not finish". spawnSync gives status null
  // when the hook ends on a signal (the 10 s verify timeout kills it with SIGTERM). "exited null" names no cause; doctor
  // tells the truth: the signal, or the timeout with its length.
  test("[#1484] doctor: a hook that ends on a signal names the signal in the hook and hook-runs checks, not \"exited null\"", { skip: process.platform === "win32" && "POSIX signals" }, async (t) => {
    const s = sandbox(t);
    const res = await runSetup({ home: s.home, pkgDir: s.pkgDir, env: s.env, agents: ["kiro"], runId: "r" });
    assert.equal(res.agents[0].status, "PASS", JSON.stringify(res.agents[0], null, 2));
    writeFileSync(path.join(s.pkgDir, "hook.mjs"), 'process.kill(process.pid, "SIGKILL");\n');
    const doc = await runDoctor({ home: s.home, pkgDir: s.pkgDir, env: s.env, agents: ["kiro"] });
    const by = Object.fromEntries(doc.agents[0].checks.map((c) => [c.name, c]));
    for (const name of ["hook", "hook-runs"]) {
      assert.equal(by[name]?.ok, false, JSON.stringify(doc.agents[0], null, 2));
      assert.ok(by[name].detail.includes("SIGKILL"), `${name} names the signal: ${by[name].detail}`);
      assert.equal(by[name].detail.includes("exited null") || by[name].detail === "hook did not finish", false, `${name}: ${by[name].detail}`);
    }
  });

  test("[M7] setup/doctor: a report-only v1 finding (shared OS temp file) does not fail an agent that is set up", async (t) => {
    const { runDoctor } = await import("../src/setup/index.ts");
    const root = mkdtempSync(path.join(tmpdir(), "cm-doctor-tmp-"));
    t.after(() => rmSync(root, { recursive: true, force: true }));
    const home = path.join(root, "home");
    mkdirSync(home, { recursive: true });
    const pkgDir = fakePkg(root);
    // Timing is not under test here (the D3 gate has its own tests): same CI-only knob as the sandbox() helper.
    const env = { ...process.env, HOME: home, USERPROFILE: home, PATH: path.dirname(NODE), CM_HOOK_OVERHEAD_BUDGET_MS: "60000" };
    // A context-mode-* file in the OS temp dir is a v1 footprint, report only (UPGRADE_REPORT_ONLY_REASONS).
    const stray = path.join(tmpdir(), `context-mode-doctor-test-${process.pid}.db`);
    writeFileSync(stray, "");
    t.after(() => rmSync(stray, { force: true }));
    const opts = { home, pkgDir, env, agents: ["vscode"] };
    assert.equal((await runSetup(opts)).exitCode, 0);
    const res = await runDoctor(opts);
    assert.equal(res.exitCode, 0, JSON.stringify(res.agents));
    assert.ok(res.agents[0].v1.length > 0, "the temp finding is still reported");
  });

  // #1383: v1.0.169 wrote ~/.claude/context-mode/sessions/stats-pid-<n>.json. Setup keeps user data (ADR-0017 R6: nothing
  // is deleted without a prompt), so doctor names the folder as a note and the agent that setup set up stays PASS.
  // A v1 hook is a form setup owns: it still fails doctor.
  test("[M7] setup/doctor #1383: a v1 data dir setup keeps is a doctor note, not a FAIL; a v1 hook still fails", { skip: process.platform === "win32" && "fake agent binaries are sh scripts" }, async (t) => {
    const { runDoctor } = await import("../src/setup/index.ts");
    const s = sandbox(t);
    fakeClaude(s.root, s.bin, CLAUDE_FAKE(path.join(s.root, "claude.state")));
    const sessions = path.join(s.home, ".claude", "context-mode", "sessions");
    put(path.join(sessions, "stats-pid-1.json"), JSON.stringify({ version: "1.0.169" }));
    const opts = { home: s.home, pkgDir: s.pkgDir, env: s.env, agents: ["claude-code"] };
    const set = await runSetup({ ...opts, runId: "r" });
    assert.equal(set.agents[0].status, "PASS", JSON.stringify(set.agents[0], null, 2));
    const doc = await runDoctor(opts);
    assert.equal(doc.agents[0].status, "PASS", JSON.stringify(doc.agents[0], null, 2));
    assert.equal(doc.exitCode, 0);
    assert.ok(doc.agents[0].v1.some((f) => f.file === path.dirname(sessions)), "doctor still names the kept data dir");
    assert.ok(existsSync(path.join(sessions, "stats-pid-1.json")), "setup keeps the user's data");
    // Control: a v1 hook command in settings.json is an old form, so doctor fails and names setup.
    put(path.join(s.home, ".claude", "settings.json"), JSON.stringify({ hooks: { PreToolUse: [{ hooks: [{ type: "command", command: "node /x/context-mode/hooks/pretooluse.mjs" }] }] } }));
    const hook = await runDoctor(opts);
    assert.equal(hook.agents[0].status, "FAIL");
    assert.equal(hook.agents[0].reason, "old context-mode entry, run: context-mode setup");
  });

  test("whichBin: on Windows only PATHEXT names match (npm's <bin>.cmd shim), PATH key in any case", (t) => {
    const s = sandbox(t);
    writeFileSync(path.join(s.bin, "claude"), "#!/bin/sh\n"); // npm also writes an sh script cmd.exe cannot run
    chmodSync(path.join(s.bin, "claude"), 0o755);
    assert.equal(whichBin("claude", { Path: s.bin, PATHEXT: ".EXE;.CMD" }, "win32"), undefined, "extensionless file is not a Windows command");
    writeFileSync(path.join(s.bin, "claude.cmd"), "@echo off\r\n");
    chmodSync(path.join(s.bin, "claude.cmd"), 0o755);
    assert.equal(whichBin("claude", { Path: s.bin, PATHEXT: ".EXE;.CMD" }, "win32"), path.join(s.bin, "claude.cmd"));
    assert.equal(whichBin("claude", { PATH: s.bin }, "win32"), path.join(s.bin, "claude.cmd"), "default PATHEXT has .CMD");
    // A POSIX PATH splits on ":", which cannot hold a Windows drive path (C:\\...), so these two run on POSIX hosts only.
    if (process.platform !== "win32") {
      assert.equal(whichBin("claude", { PATH: s.bin }, "linux"), path.join(s.bin, "claude"));
      assert.equal(whichBin("nope", { PATH: s.bin }, "linux"), undefined);
    }
    mkdirSync(path.join(s.bin, "dir.cmd"));
    assert.equal(whichBin("dir", { PATH: s.bin }, "win32"), undefined, "a directory is not a command");
  });

  test("[CC-WIN-4] pathEntries: a Windows PATH entry may be wrapped in one pair of double quotes (cmd.exe accepts it); POSIX entries are kept as is", () => {
    assert.deepEqual(pathEntries('"C:\\Program Files\\nodejs";C:\\bin;;"D:\\a b"', "win32"), ["C:\\Program Files\\nodejs", "C:\\bin", "D:\\a b"]);
    assert.deepEqual(pathEntries('"C:\\x', "win32"), ['"C:\\x'], "an unpaired quote is left alone");
    assert.deepEqual(pathEntries('""', "win32"), [], "an empty quoted entry is no entry");
    assert.deepEqual(pathEntries('"/a":/b', "linux"), ['"/a"', "/b"], "POSIX has no quoted PATH entries");
  });

  test("[CC-WIN-4] whichBin: finds <bin>.cmd in a quoted Windows PATH entry (fake win32 on any OS)", (t) => {
    const s = sandbox(t);
    writeFileSync(path.join(s.bin, "claude.cmd"), "@echo off\r\n");
    chmodSync(path.join(s.bin, "claude.cmd"), 0o755);
    assert.equal(whichBin("claude", { Path: `"${s.bin}"`, PATHEXT: ".EXE;.CMD" }, "win32"), path.join(s.bin, "claude.cmd"));
  });

  test("winCmdLine: quotes each argument for cmd.exe /d /s /c", () => {
    assert.equal(winCmdLine("C:\\a b\\claude.cmd", ["plugin", "add", "C:\\x y", ""]), '""C:\\a b\\claude.cmd" plugin add "C:\\x y" """');
    assert.equal(winCmdLine("c.cmd", ['say "hi"']), '"c.cmd "say ""hi""""');
  });

  // D-WIN-CMDPCT-1 (GEM-WIN-7): cmd.exe expands %NAME% inside double quotes when NAME is a defined variable (or one of
  // its dynamic ones, %CD% %DATE% ...), and no quoting stops it. Such a value is refused with a message. A % that names
  // no variable is left as typed by cmd.exe, so URL escapes (file:///C:/RUNNER%7E1/a%20b) must pass: smoke hands the
  // gemini shim a file URL like that on Windows (CI run 40567801094).
  test("winCmdLine: a %NAME% that cmd.exe would expand is refused with a clear message (D-WIN-CMDPCT-1)", () => {
    const env = { Path: "C:\\bin", TEMP: "C:\\t" };
    assert.throws(() => winCmdLine("C:\\p\\gemini.cmd", ["x", "C:\\%TEMP%\\pkg"], env), /cmd\.exe expands %TEMP%/);
    assert.throws(() => winCmdLine("C:\\%temp%\\gemini.cmd", [], env), /cmd\.exe expands %temp%/, "name matched without case");
    assert.throws(() => winCmdLine("c.cmd", ["%PATH:~0,5%"], env), /%PATH:~0,5%/, "substring form");
    assert.throws(() => winCmdLine("c.cmd", ["%cd%"], {}), /%cd%/, "dynamic variable, no env entry needed");
    assert.throws(() => winCmdLine("c.cmd", ["a%", "%TEMP", "x%TEMP%"], env), /%TEMP%/, "a pair that spans arguments counts");
  });

  test("winCmdLine: a % that names no variable passes, and every other metacharacter stays quoted (D-WIN-CMDPCT-1)", () => {
    const env = { Path: "C:\\bin" };
    const url = "file:///C:/RUNNER%7E1/AppData/Local/Temp/cm%20smoke-x/bare.git";
    assert.equal(winCmdLine("c.cmd", [url], env), `"c.cmd ${url}"`);
    assert.equal(winCmdLine("c.cmd", ["100%", "%%", "%TEMP"], env), '"c.cmd 100% %% %TEMP"');
    assert.equal(winCmdLine("c.cmd", ["a!b", "a^b", "(x)", "a&b"], env), '"c.cmd "a!b" "a^b" "(x)" "a&b""');
    assert.equal(winCmdLine("c.cmd", ["tab\there", "nb\u00a0sp", "plain"], env), '"c.cmd "tab\there" "nb\u00a0sp" plain"', "any white space is quoted");
  });

  test("spawnForm: a Windows shim line with an expandable %NAME% throws; .exe and other platforms are not affected (D-WIN-CMDPCT-1)", () => {
    assert.throws(() => spawnForm("C:\\n p\\gemini.cmd", ["x", "%APPDATA%"], { APPDATA: "C:\\a" }, "win32"), /cmd\.exe expands %APPDATA%/);
    assert.deepEqual(spawnForm("C:\\n p\\gemini.cmd", ["file:///a%20b"], {}, "win32").args, ["/d", "/v:off", "/s", "/c", '""C:\\n p\\gemini.cmd" file:///a%20b"']);
    assert.deepEqual(spawnForm("C:\\n p\\claude.exe", ["%APPDATA%"], { APPDATA: "x" }, "win32").args, ["%APPDATA%"]);
    assert.deepEqual(spawnForm("/usr/bin/codex.cmd", ["%HOME%"], { HOME: "/h" }, "linux").args, ["%HOME%"]);
  });

  test("spawnForm: cmd.exe runs with /v:off so a registry DelayedExpansion setting cannot expand ! in a quoted argument (D-WIN-CMDBANG-1)", () => {
    const f = spawnForm("C:\\n p\\gemini.cmd", ["extensions", "link", "C:\\a!b\\pkg"], {}, "win32");
    assert.deepEqual(f.args.slice(0, 4), ["/d", "/v:off", "/s", "/c"], "/c stays the last switch");
    assert.ok(f.args[4].includes("a!b"), "the ! is kept as text");
  });

  test("spawnShim: a refused % argument is a failed step with the reason, not a throw and not a run (D-WIN-CMDPCT-1)", () => {
    // platform "win32" is faked, so this runs on every OS; nothing is spawned because the refusal comes first.
    const r = spawnShim("C:\\n p\\gemini.cmd", ["extensions", "link", "C:\\%TEMP%\\pkg"], { TEMP: "C:\\t" }, { encoding: "utf8" }, "win32");
    assert.equal(r.status, null);
    assert.match(String(r.stderr), /cmd\.exe expands %TEMP%/);
    assert.match(String(r.error?.message), /cmd\.exe expands %TEMP%/);
    assert.equal(r.stdout, "");
  });

  test("spawnShim: a clean command runs and returns the spawnSync result (D-WIN-CMDPCT-1)", () => {
    const r = spawnShim(process.execPath, ["-e", "process.stdout.write('ok')"], {}, { encoding: "utf8" });
    assert.equal(r.status, 0);
    assert.equal(r.stdout, "ok");
  });

  // D-RN-WIN-1: release smoke spawned `codex` by bare name on Windows and got ENOENT (npm puts only codex.cmd/.ps1 on
  // PATH). setup and smoke now share one spawn form: a .cmd/.bat shim runs through cmd.exe /d /s /c, any other file as is.
  test("spawnForm: a Windows .cmd/.bat shim runs through cmd.exe /d /v:off /s /c; any other file runs as is (D-RN-WIN-1)", () => {
    const comspec = "C:\\Windows\\system32\\cmd.exe";
    assert.deepEqual(spawnForm("C:\\n p\\codex.cmd", ["mcp", "list", "--json"], { ComSpec: comspec }, "win32"),
      { command: comspec, args: ["/d", "/v:off", "/s", "/c", '""C:\\n p\\codex.cmd" mcp list --json"'], windowsVerbatimArguments: true });
    assert.deepEqual(spawnForm("C:\\x\\GEMINI.BAT", ["a"], { COMSPEC: comspec }, "win32").command, comspec, "extension and env key in any case");
    assert.equal(spawnForm("C:\\x\\q.cmd", [], {}, "win32").command, "cmd.exe", "no ComSpec: cmd.exe from PATH");
    assert.deepEqual(spawnForm("C:\\x\\claude.exe", ["a"], {}, "win32"), { command: "C:\\x\\claude.exe", args: ["a"], windowsVerbatimArguments: false });
    assert.deepEqual(spawnForm("/usr/bin/codex.cmd", ["a"], {}, "linux"), { command: "/usr/bin/codex.cmd", args: ["a"], windowsVerbatimArguments: false });
  });

  test("spawnForm: on Windows an npm-style .cmd shim in a dir with a space runs and gets every argument (D-RN-WIN-1)", { skip: process.platform !== "win32" && "cmd.exe is Windows only" }, (t) => {
    const s = sandbox(t);
    const dir = path.join(s.root, "npm bin");
    mkdirSync(dir);
    writeFileSync(path.join(dir, "echo-args.js"), "process.stdout.write(JSON.stringify(process.argv.slice(2)));\n");
    writeFileSync(path.join(dir, "echo-args.cmd"), `@"${process.execPath}" "%~dp0echo-args.js" %*\r\n`);
    // Windows spells it `Path`; drop it so the test PATH is the only PATH key (Node's spawn, like whichBin, uses the first).
    const env = { ...Object.fromEntries(Object.entries(process.env).filter(([k]) => k.toUpperCase() !== "PATH")), PATH: dir };
    const file = whichBin("echo-args", env);
    assert.equal(file, path.join(dir, "echo-args.cmd"));
    const f = spawnForm(file, ["mcp", "list", "--json", "a b", "x!PATH!y"], env);
    const r = spawnSync(f.command, f.args, { env, encoding: "utf8", windowsVerbatimArguments: f.windowsVerbatimArguments, windowsHide: true });
    assert.equal(r.status, 0, `${r.error ?? ""} ${r.stderr}`);
    assert.deepEqual(JSON.parse(r.stdout), ["mcp", "list", "--json", "a b", "x!PATH!y"], "a ! argument reaches the shim as text (D-WIN-CMDBANG-1)");
  });

  test("spawnForm: on Windows real cmd.exe leaves a %7E/%20 URL argument as typed, and a %TEMP% argument is refused (D-WIN-CMDPCT-1)", { skip: process.platform !== "win32" && "cmd.exe is Windows only" }, (t) => {
    const s = sandbox(t);
    const dir = path.join(s.root, "npm bin");
    mkdirSync(dir);
    writeFileSync(path.join(dir, "echo-args.js"), "process.stdout.write(JSON.stringify(process.argv.slice(2)));\n");
    writeFileSync(path.join(dir, "echo-args.cmd"), `@"${process.execPath}" "%~dp0echo-args.js" %*\r\n`);
    const env = { ...Object.fromEntries(Object.entries(process.env).filter(([k]) => k.toUpperCase() !== "PATH")), PATH: dir };
    const file = whichBin("echo-args", env);
    const url = "file:///C:/RUNNER%7E1/AppData/Local/Temp/cm%20smoke-x/bare.git";
    const r = spawnShim(file, ["install", url], env, { encoding: "utf8" });
    assert.equal(r.status, 0, `${r.error ?? ""} ${r.stderr}`);
    assert.deepEqual(JSON.parse(String(r.stdout)), ["install", url]);
    const bad = spawnShim(file, ["install", "%TEMP%"], { ...env, TEMP: "C:\\x" }, { encoding: "utf8" });
    assert.equal(bad.status, null);
    assert.match(String(bad.stderr), /cmd\.exe expands %TEMP%/);
  });

  // D-INST-1: `gemini extensions install <dir>` asks "trust this folder?" and waits for a key even with --consent, so a
  // non-interactive setup hung. ADR-0019 section 3 step 4 names `extensions link` (gemini: --consent; qwen: `y` on stdin).
  test("registry: gemini and qwen link the package dir; qwen answers its prompt on stdin (D-INST-1)", () => {
    const rows = Object.fromEntries(buildRegistry({ home: "/h", pkgDir: "/p/context-mode", env: {} }).map((r) => [r.id, r]));
    assert.deepEqual(rows.gemini.cli.install, [["extensions", "link", "/p/context-mode", "--consent"]]);
    assert.deepEqual(rows.qwen.cli.install, [["extensions", "link", "/p/context-mode"]]);
    assert.equal(rows.qwen.cli.input, "y\n");
    assert.equal(rows.gemini.cli.input, undefined);
  });

  test("setup: a CLI agent that needs an answer on stdin gets it (D-INST-1)", { skip: process.platform === "win32" && "fake agent binaries are sh scripts" }, async (t) => {
    const s = sandbox(t);
    const log = path.join(s.root, "qwen.log");
    const state = path.join(s.root, "qwen.state");
    fakeBin(s.root, "qwen", `echo "$@" >> "${log}"
case "$1 $2" in
  "extensions list") if [ -f "${state}" ]; then echo "context-mode (2.0.0)"; fi ;;
  "extensions link") read a; echo "answer=$a" >> "${log}"; if [ "$a" = y ]; then touch "${state}"; else exit 1; fi ;;
esac
exit 0`);
    const res = await runSetup({ home: s.home, pkgDir: s.pkgDir, env: s.env, agents: ["qwen"], runId: "r" });
    assert.equal(res.agents[0].status, "PASS", JSON.stringify(res.agents[0], null, 2));
    const text = readFileSync(log, "utf8");
    assert.ok(text.includes("extensions link "), text);
    assert.ok(text.includes("answer=y"), text);
  });

  // ADR-0026 M5 (T23-T26, D-OMP-SETUP-1): OMP installs by name from its own plugin store with its own verbs; setup and
  // uninstall never touch ~/.pi; `disabledServers` gets our name only when OMP imports a context-mode server from Claude.
  function ompSandbox(t) {
    const s = sandbox(t);
    const log = path.join(s.root, "omp.log");
    const state = path.join(s.root, "omp.state");
    fakeBin(s.root, "omp", `echo "$@" >> "${log}"
case "$1 $2" in
  "plugin list") if [ -f "${state}" ]; then echo "context-mode 2.0.0"; fi ;;
  "plugin install") touch "${state}" ;;
  "plugin uninstall") rm -f "${state}" ;;
esac
exit 0`);
    const agentDir = path.join(s.home, ".omp", "agent");
    return { ...s, log, agentDir, mcpJson: path.join(agentDir, "mcp.json") };
  }
  const ompCommands = (res) => res.agents[0].changes.flatMap((c) => c.command ? [c.command.join(" ")] : []);
  const CLAUDE_JSON_WITH_US = JSON.stringify({ mcpServers: { "context-mode": { command: "node", args: ["server.mjs"] } } });

  test("T23 setup --agents omp plans `omp plugin install context-mode`, no npm, no @next, nothing under ~/.pi (ADR-0026 M5)", { skip: process.platform === "win32" && "fake agent binaries are sh scripts" }, async (t) => {
    const s = ompSandbox(t);
    const dry = await runSetup({ home: s.home, pkgDir: s.pkgDir, env: s.env, agents: ["omp"], runId: "d", dryRun: true });
    assert.deepEqual(ompCommands(dry), ["omp plugin install context-mode"]);
    for (const c of ompCommands(dry)) { assert.ok(!c.includes("npm") && !c.includes("@next"), c); }
    await runSetup({ home: s.home, pkgDir: s.pkgDir, env: s.env, agents: ["omp"], runId: "r" });
    const lines = readFileSync(s.log, "utf8").split("\n");
    assert.ok(lines.includes("plugin install context-mode"), lines.join("\n"));
    assert.equal(existsSync(path.join(s.home, ".pi")), false);
  });

  test("T24 uninstall plans `omp plugin uninstall context-mode` (ADR-0026 M5)", { skip: process.platform === "win32" && "fake agent binaries are sh scripts" }, async (t) => {
    const rows = Object.fromEntries(buildRegistry({ home: "/h", pkgDir: "/p/context-mode", env: {} }).map((r) => [r.id, r]));
    assert.deepEqual(rows.omp.cli.remove, [["plugin", "uninstall", "context-mode"]]);
    const s = ompSandbox(t);
    await runSetup({ home: s.home, pkgDir: s.pkgDir, env: s.env, agents: ["omp"], runId: "r" });
    runRemove({ home: s.home, env: s.env });
    assert.ok(readFileSync(s.log, "utf8").split("\n").includes("plugin uninstall context-mode"));
    assert.equal(existsSync(path.join(s.home, ".pi")), false);
  });

  test("T25 OMP imports Claude MCP servers -> setup merges disabledServers [context-mode]; import off -> no write (ADR-0026 M5)", { skip: process.platform === "win32" && "fake agent binaries are sh scripts" }, async (t) => {
    for (const config of ["theme: dark\nenabledProviders: [claude]\n", "enabledProviders:\n  - codex\n  - claude\n"]) {
      const s = ompSandbox(t);
      put(path.join(s.agentDir, "config.yml"), config);
      put(path.join(s.home, ".claude.json"), CLAUDE_JSON_WITH_US);
      put(s.mcpJson, JSON.stringify({ mcpServers: { x: { command: "x" } }, disabledServers: ["other"] }, null, 2));
      const dry = await runSetup({ home: s.home, pkgDir: s.pkgDir, env: s.env, agents: ["omp"], runId: "d", dryRun: true });
      assert.ok(dry.agents[0].changes.some((c) => c.file === s.mcpJson), JSON.stringify(dry.agents[0].changes));
      const res = await runSetup({ home: s.home, pkgDir: s.pkgDir, env: s.env, agents: ["omp"], runId: "r" });
      assert.equal(res.agents[0].status, "PASS", JSON.stringify(res.agents[0], null, 2));
      assert.deepEqual(JSON.parse(readFileSync(s.mcpJson, "utf8")), { mcpServers: { x: { command: "x" } }, disabledServers: ["other", "context-mode"] });
      assert.equal(existsSync(path.join(s.home, ".pi")), false);
    }
    // Import off (OMP's default) or no context-mode entry in ~/.claude.json: no mcp.json write.
    for (const [config, claude] of [[undefined, CLAUDE_JSON_WITH_US], ["enabledProviders: [codex]\n", CLAUDE_JSON_WITH_US], ["enabledProviders: [claude]\n", JSON.stringify({ mcpServers: {} })]]) {
      const s = ompSandbox(t);
      if (config !== undefined) put(path.join(s.agentDir, "config.yml"), config);
      put(path.join(s.home, ".claude.json"), claude);
      await runSetup({ home: s.home, pkgDir: s.pkgDir, env: s.env, agents: ["omp"], runId: "r" });
      assert.equal(existsSync(s.mcpJson), false, String(config));
    }
  });

  // #1415: OMP's agent dir is <HOME>/<PI_CONFIG_DIR or .omp>/agent (OMP 19.1.1 pi-utils src/dirs.ts); XDG_DATA_HOME moves only
  // the plugin store, never mcp.json or config.yml. Setup and uninstall edit the mcp.json OMP reads.
  test("T25 [#1415] PI_CONFIG_DIR=.config/pi: setup merges disabledServers into OMP's own <root>/agent/mcp.json, uninstall drops only our name; XDG_DATA_HOME never moves it", { skip: process.platform === "win32" && "fake agent binaries are sh scripts" }, async (t) => {
    const s = ompSandbox(t);
    const agentDir = path.join(s.home, ".config", "pi", "agent");
    const mcpJson = path.join(agentDir, "mcp.json");
    const xdg = path.join(s.home, ".local", "share");
    put(path.join(xdg, "omp", "plugins", "package.json"), JSON.stringify({ name: "omp-plugins", private: true }));
    const env = { ...s.env, PI_CONFIG_DIR: ".config/pi", XDG_DATA_HOME: xdg };
    put(path.join(agentDir, "config.yml"), "enabledProviders: [claude]\n");
    put(path.join(s.home, ".claude.json"), CLAUDE_JSON_WITH_US);
    put(mcpJson, JSON.stringify({ mcpServers: { x: { command: "x" } }, disabledServers: ["other"] }, null, 2));
    const res = await runSetup({ home: s.home, pkgDir: s.pkgDir, env, agents: ["omp"], runId: "r" });
    assert.equal(res.agents[0].status, "PASS", JSON.stringify(res.agents[0], null, 2));
    assert.deepEqual(JSON.parse(readFileSync(mcpJson, "utf8")), { mcpServers: { x: { command: "x" } }, disabledServers: ["other", "context-mode"] });
    assert.equal(existsSync(path.join(s.home, ".omp", "agent", "mcp.json")), false);
    runUninstall({ adapter: { id: "omp", installMode: "in-process" }, project: { projectKey: "abcdef0123456789" }, env: { HOME: s.home, USERPROFILE: s.home, PI_CONFIG_DIR: ".config/pi", XDG_DATA_HOME: xdg }, confirmDelete: false });
    assert.deepEqual(JSON.parse(readFileSync(mcpJson, "utf8")), { mcpServers: { x: { command: "x" } }, disabledServers: ["other"] });
  });

  test("T26 uninstall removes only our name from OMP disabledServers (ADR-0026 M5)", (t) => {
    const s = sandbox(t);
    const mcpJson = put(path.join(s.home, ".omp", "agent", "mcp.json"), JSON.stringify({ mcpServers: { x: { command: "x" } }, disabledServers: ["other", "context-mode"] }, null, 2));
    runUninstall({ adapter: { id: "omp", installMode: "in-process" }, project: { projectKey: "abcdef0123456789" }, env: { HOME: s.home, USERPROFILE: s.home }, confirmDelete: false });
    assert.deepEqual(JSON.parse(readFileSync(mcpJson, "utf8")), { mcpServers: { x: { command: "x" } }, disabledServers: ["other"] });
    assert.equal(existsSync(path.join(s.home, ".pi")), false);
  });

  // D-SETUP-SLOW-1: a first run of an agent CLI can unpack its own package before `mcp add` answers (copilot on a fresh
  // Windows runner took over 10 s, so spawnSync gave status null and setup rolled back). Install steps get a longer limit.
  test("setup: an agent CLI whose install step takes 11 s still installs (D-SETUP-SLOW-1)", { skip: process.platform === "win32" && "fake agent binaries are sh scripts" }, async (t) => {
    const s = sandbox(t);
    const state = path.join(s.root, "qwen.state");
    fakeBin(s.root, "qwen", `case "$1 $2" in
  "extensions list") if [ -f "${state}" ]; then echo "context-mode (2.0.0)"; fi ;;
  "extensions link") read a; sleep 11; touch "${state}" ;;
esac
exit 0`);
    const res = await runSetup({ home: s.home, pkgDir: s.pkgDir, env: s.env, agents: ["qwen"], runId: "r" });
    assert.equal(res.agents[0].status, "PASS", JSON.stringify(res.agents[0], null, 2));
  });

  // D-INST-2: Gemini 0.65.0 prints `extensions list` to stderr. The list check read stdout only, so a linked extension
  // looked missing and setup rolled Gemini back.
  test("setup: the list check reads the agent's stderr too (D-INST-2)", { skip: process.platform === "win32" && "fake agent binaries are sh scripts" }, async (t) => {
    const s = sandbox(t);
    const state = path.join(s.root, "gemini.state");
    fakeBin(s.root, "gemini", `case "$1 $2" in
  "extensions list") if [ -f "${state}" ]; then echo "context-mode (2.0.0)" >&2; else echo "No extensions installed." >&2; fi ;;
  "extensions link") touch "${state}" ;;
esac
exit 0`);
    const res = await runSetup({ home: s.home, pkgDir: s.pkgDir, env: s.env, agents: ["gemini"], runId: "r" });
    assert.equal(res.agents[0].status, "PASS", JSON.stringify(res.agents[0], null, 2));
  });

  // #1607 D-1607-JSONC-HOOKFILE-1: Gemini and Qwen read settings.json as JSONC (comments, trailing commas), as their gates
  // here do. Setup read it with JSON.parse, so a commented file was "does not parse" and the v1 hook cleanup never ran.
  // Setup now parses and edits these two files as JSONC: the v1 hook goes, the comment and the user's keys stay.
  for (const agent of ["gemini", "qwen"]) {
    test(`[#1607] D-1607-JSONC-HOOKFILE-1 setup: a ${agent} settings.json with a comment and a trailing comma loses its v1 hook and keeps the comment`, { skip: process.platform === "win32" && "fake agent binaries are sh scripts" }, async (t) => {
      const s = sandbox(t);
      const state = path.join(s.root, `${agent}.state`);
      fakeBin(s.root, agent, `case "$1 $2" in
  "extensions list") if [ -f "${state}" ]; then echo "context-mode (2.0.0)"; fi ;;
  "extensions link") cat >/dev/null; touch "${state}" ;;
esac
exit 0`);
      const file = path.join(s.home, `.${agent}`, "settings.json");
      mkdirSync(path.dirname(file), { recursive: true });
      const text = `{\n  // my theme\n  "theme": "dark",\n  "hooks": {\n    "BeforeTool": [{ "matcher": "*", "hooks": [{ "type": "command", "command": "context-mode hook ${agent} beforetool" }] }],\n  },\n}\n`;
      writeFileSync(file, text);
      const res = await runSetup({ home: s.home, pkgDir: s.pkgDir, env: s.env, agents: [agent], runId: "r" });
      assert.equal(res.agents[0].status, "PASS", JSON.stringify(res.agents[0], null, 2));
      const after = readFileSync(file, "utf8");
      assert.ok(!after.includes("context-mode hook"), after);
      assert.ok(after.includes("// my theme") && after.includes('"theme": "dark"'), after);
      const rm = runRemove({ home: s.home, env: s.env });
      assert.equal(rm.exitCode, 0, JSON.stringify(rm, null, 2));
      assert.equal(readFileSync(file, "utf8"), text, "remove gives the file back byte for byte");
    });
  }

  // D-HF-OPENCODE-LIST-1: with our plugin entry in opencode.json, OpenCode 1.19.4 first installs @opencode-ai/plugin
  // (30-60 s, network) before `mcp list` prints, so the 10 s list check timed out and setup rolled back on a fresh
  // HOME. `mcp list --pure` (run without external plugins) lists the MCP servers without that install.
  // D-OC1-LIST-2 (#1362): `mcp list` connects every MCP server of the user, so one user server that never answers holds
  // it past the 10 s budget: "opencode FAIL list: opencode mcp list --pure does not list context-mode (rolled back)",
  // while the real `opencode mcp list --pure` (1.19.5) printed "✓ context-mode connected / ✗ slowsrv failed" after 32.6 s.
  // On 1.x the list check reads `opencode debug config --pure` (the config the CLI loaded, no server started, no plugin
  // load), as D-OC2-LIST-1 does on 2.x.
  const SKIP_SH_1413 = { skip: process.platform === "win32" && "fake agent binaries are sh scripts" };
  function fakeOpencode1(s, log, { version = `echo "1.19.5"`, config } = {}) {
    const file = path.join(s.home, ".config", "opencode", "opencode.json");
    const dump = path.join(s.root, "dump.mjs");
    writeFileSync(dump, config ?? `import { readFileSync } from "node:fs"; let d = {}; try { d = JSON.parse(readFileSync(${JSON.stringify(file)}, "utf8")); } catch {}
process.stdout.write(JSON.stringify({ ...d, agent: {}, plugin: d.plugin ?? [] }, null, 2));\n`);
    fakeBin(s.root, "opencode", `echo "$@" >> "${log}"
case "$1 $2" in
  "--version ") ${version} ;;
  "mcp list") sleep 15; echo "context-mode connected" ;;
  "debug config") "${NODE}" "${dump}" ;;
esac
exit 0`);
    return dump;
  }

  test("setup: on OpenCode 1.x a slow user MCP server does not fail the list check; it reads debug config --pure (D-OC1-LIST-2, #1362)", { skip: process.platform === "win32" && "fake agent binaries are sh scripts" }, async (t) => {
    const s = sandbox(t);
    const log = path.join(s.root, "opencode.log");
    fakeOpencode1(s, log);
    const res = await runSetup({ home: s.home, pkgDir: s.pkgDir, env: s.env, agents: ["opencode"], runId: "r" });
    assert.equal(res.agents[0].status, "PASS", JSON.stringify(res.agents[0], null, 2));
    const ran = readFileSync(log, "utf8");
    assert.ok(ran.includes("debug config --pure"), ran); // D-HF-OPENCODE-LIST-1: --pure, so no plugin install is waited on
    assert.ok(!ran.includes("mcp list"), ran);
  });

  test("setup: on OpenCode 1.x the list check FAILs when the loaded config has no mcp.context-mode, and names what it loaded (D-OC1-LIST-2, #1362)", { skip: process.platform === "win32" && "fake agent binaries are sh scripts" }, async (t) => {
    const s = sandbox(t);
    const log = path.join(s.root, "opencode.log");
    fakeOpencode1(s, log, { config: `process.stdout.write(JSON.stringify({ mcp: { slowsrv: { type: "local" } }, plugin: [] }));\n` });
    const res = await runSetup({ home: s.home, pkgDir: s.pkgDir, env: s.env, agents: ["opencode"], runId: "r" });
    assert.equal(res.agents[0].status, "FAIL", JSON.stringify(res.agents[0], null, 2));
    const list = res.agents[0].checks.find((c) => c.name === "list");
    assert.ok(list && !list.ok && list.detail.includes("debug config --pure") && list.detail.includes("mcp.context-mode") && list.detail.includes("slowsrv"), JSON.stringify(res.agents[0].checks));
  });

  test("setup: when opencode --version prints no version the list check says so and runs no --pure fallback (D-OC1-LIST-2, #1362)", { skip: process.platform === "win32" && "fake agent binaries are sh scripts" }, async (t) => {
    const s = sandbox(t);
    const log = path.join(s.root, "opencode.log");
    fakeOpencode1(s, log, { version: `echo "error: unknown option"; exit 1` });
    const res = await runSetup({ home: s.home, pkgDir: s.pkgDir, env: s.env, agents: ["opencode"], runId: "r" });
    assert.equal(res.agents[0].status, "FAIL", JSON.stringify(res.agents[0], null, 2));
    const list = res.agents[0].checks.find((c) => c.name === "list");
    assert.ok(list && !list.ok && list.detail.includes("opencode --version printed no version") && list.detail.includes("error: unknown option"), JSON.stringify(res.agents[0].checks));
    assert.ok(!readFileSync(log, "utf8").includes("--pure"), readFileSync(log, "utf8"));
  });

  // #1570 (Linux, OpenCode 1.x): "opencode FAIL list: opencode debug config --pure printed no config: {" (rolled back),
  // every other check ok. OpenCode 1.19.6 (Bun) ends before a large write to a stdout pipe has drained: with a 400 KB
  // resolved config (big agent prompts) the pipe got the start of the JSON only, status 0, in 6 of 12 runs; to a file
  // 0 of 12. The fake host writes the start only when its stdout is not a file (a pipe or socket), as that host does.
  test("[#1570] setup: on OpenCode 1.x a large resolved config is read whole; the list check passes", SKIP_SH_1413, async (t) => {
    const s = sandbox(t);
    const log = path.join(s.root, "opencode.log");
    const file = path.join(s.home, ".config", "opencode", "opencode.json");
    fakeOpencode1(s, log, { config: `import { readFileSync, fstatSync, writeSync } from "node:fs";
let d = {}; try { d = JSON.parse(readFileSync(${JSON.stringify(file)}, "utf8")); } catch {}
const text = JSON.stringify({ ...d, agent: { big: { prompt: "x".repeat(400000) } }, plugin: d.plugin ?? [] }, null, 2) + "\\n";
writeSync(1, fstatSync(1).isFile() ? text : text.slice(0, 65536));\n` });
    const res = await runSetup({ home: s.home, pkgDir: s.pkgDir, env: s.env, agents: ["opencode"], runId: "r" });
    const list = res.agents[0].checks.find((c) => c.name === "list");
    assert.ok(list && list.ok && !list.warn, JSON.stringify(res.agents[0].checks, null, 2));
    assert.equal(res.agents[0].status, "PASS", JSON.stringify(res.agents[0], null, 2));
  });

  // #1413 (D-1413-CODEX-LIST-1, Codex on darwin-arm64): "list: codex mcp list does not list context-mode" (rolled back),
  // while parse, mcp, hook, hook-registered, hook-runs and skills passed. `codex mcp list` (codex-rs/cli/src/mcp_cmd.rs
  // run_list) builds the AuthManager and runs OAuth discovery for every server over the network (5 s cap each) and
  // reads the keyring, so it ran past the 10 s budget (live, codex 0.172.0: 5.17 s for one unreachable HTTP server).
  // `codex mcp get context-mode --json` (run_get) loads the configured servers, plugin servers included, and looks up
  // the exact name: no auth, no network (0.02 s). It exits 1 with "Error: No MCP server named '<name>' found." on stderr.
  const CODEX_GET_JSON = JSON.stringify({ name: "context-mode", enabled: true, disabled_reason: null, transport: { type: "stdio", command: NODE, args: ["server.mjs", "--agent", "codex"], env: null, env_vars: [], cwd: null }, enabled_tools: null, disabled_tools: null, startup_timeout_sec: null, tool_timeout_sec: null }, null, 2);
  function fakeCodexMcp(s, log, { get } = {}) {
    fakeBin(s.root, "codex", `echo "$@" >> "${log}"
case "$1 $2" in
  "mcp list") sleep 12; echo "context-mode  node  server.mjs --agent codex  -  -  enabled  Unsupported" ;;
  "mcp get") ${get ?? `if [ "$3" = context-mode ]; then printf '%s\\n' '${CODEX_GET_JSON}'; else echo "Error: No MCP server named '$3' found." >&2; exit 1; fi`} ;;
  "plugin list") printf '%s\\n' '{"installed":[],"available":[]}' ;;
esac
exit 0`);
  }

  test("[#1413] setup: a slow codex mcp list does not fail the list check; it reads codex mcp get context-mode --json (D-1413-CODEX-LIST-1)", SKIP_SH_1413, async (t) => {
    const s = sandbox(t);
    const log = path.join(s.root, "codex.log");
    fakeCodexMcp(s, log);
    const res = await runSetup({ home: s.home, pkgDir: s.pkgDir, env: s.env, agents: ["codex"], runId: "r" });
    assert.equal(res.agents[0].status, "PASS", JSON.stringify(res.agents[0], null, 2));
    assert.ok(res.agents[0].checks.some((c) => c.name === "list" && c.ok), JSON.stringify(res.agents[0].checks));
    const ran = readFileSync(log, "utf8");
    assert.ok(ran.includes("mcp get context-mode --json"), ran);
    assert.ok(!ran.includes("mcp list"), ran);
  });

  test("[#1413] setup: codex mcp get that has no context-mode is a FAIL that quotes the host's line (D-1413-CODEX-LIST-1)", SKIP_SH_1413, async (t) => {
    const s = sandbox(t);
    const log = path.join(s.root, "codex.log");
    fakeCodexMcp(s, log, { get: `echo "Error: No MCP server named '$3' found." >&2; exit 1` });
    const res = await runSetup({ home: s.home, pkgDir: s.pkgDir, env: s.env, agents: ["codex"], runId: "r" });
    assert.equal(res.agents[0].status, "FAIL", JSON.stringify(res.agents[0], null, 2));
    const list = res.agents[0].checks.find((c) => c.name === "list");
    assert.ok(list && !list.ok && !list.warn, JSON.stringify(res.agents[0].checks));
    assert.equal(list.detail, "codex mcp get context-mode --json does not find context-mode: Error: No MCP server named 'context-mode' found.");
  });

  test("[#1413] setup: a codex list command that does not answer in time names the timeout, not \"does not list\" (D-1413-CODEX-LIST-1)", SKIP_SH_1413, async (t) => {
    const s = sandbox(t);
    const log = path.join(s.root, "codex.log");
    fakeCodexMcp(s, log, { get: "sleep 12" });
    const res = await runSetup({ home: s.home, pkgDir: s.pkgDir, env: s.env, agents: ["codex"], runId: "r" });
    const list = res.agents[0].checks.find((c) => c.name === "list");
    assert.ok(list && !list.ok, JSON.stringify(res.agents[0].checks));
    assert.equal(list.detail, "codex mcp get context-mode --json did not answer in 10 s (SIGTERM); run it in a terminal");
  });

  // #1476 (pi on darwin-arm64, 2.2.11): "list: pi list did not answer in 10 s (timeout); hook-registered: ..." (rolled back).
  // pi 1.9.0 / 1.4.0: in a cwd that asks for project trust (<cwd>/.pi/settings.json and friends, or a parent .agents/skills),
  // every package command (list, install, remove) first resolves the user's packages and installs each missing npm or git
  // package from the network (createCommandSettingsManager -> loadProjectTrustExtensions -> packageManager.resolve). Live:
  // 7.47 s with a real network, past 10 s with a slow registry. A list killed at the budget says nothing about our entry
  // (D-1413-CODEX-LIST-1); pi has a disk check like gemini (D-1428-GEMINI-LINK-LIST-1): the packages[] entry `pi install`
  // writes (D-R38-PI-D3-1), which pi writes relative to its agent dir.
  const PI_REL_1476 = (s) => path.relative(path.join(s.home, ".pi", "agent"), s.pkgDir);
  const PI_SETTINGS_1476 = (s) => path.join(s.home, ".pi", "agent", "settings.json");
  function fakePi1476(s, log, { list, install, remove }) {
    const file = PI_SETTINGS_1476(s);
    const entry = JSON.stringify({ packages: [PI_REL_1476(s)] });
    fakeBin(s.root, "pi", `echo "$@" >> "${log}"
case "$1" in
  install) ${install ?? `mkdir -p "${path.dirname(file)}"; printf '%s' '${entry}' > "${file}"`} ;;
  list) ${list} ;;
  remove) ${remove ?? `printf '%s' '{"packages":[]}' > "${file}"`} ;;
esac
exit 0`);
    return file;
  }

  test("[#1476] setup: a pi list killed at the budget keeps a good install; the list check is a WARN that names the timeout and the settings file pi wrote (D-1413-CODEX-LIST-1, D-R38-PI-D3-1)", SKIP_SH_1413, async (t) => {
    const s = sandbox(t);
    const log = path.join(s.root, "pi.log");
    const file = fakePi1476(s, log, { list: `sleep 12; echo "User packages:"; echo "  ${PI_REL_1476(s)}"` });
    const res = await runSetup({ home: s.home, pkgDir: s.pkgDir, env: s.env, agents: ["pi"], runId: "r" });
    const a = res.agents[0];
    assert.equal(a.status, "PASS", JSON.stringify(a, null, 2));
    assert.ok(!a.rolledBack, JSON.stringify(a, null, 2));
    const list = a.checks.find((c) => c.name === "list");
    assert.ok(list && list.ok && list.warn, JSON.stringify(a.checks));
    assert.ok(list.detail.includes("pi list did not answer in 10 s") && list.detail.includes(file), list.detail);
    const reg = a.checks.find((c) => c.name === "hook-registered");
    assert.ok(reg && reg.ok, JSON.stringify(a.checks));
    assert.ok(readFileSync(file, "utf8").includes(PI_REL_1476(s)), readFileSync(file, "utf8"));
    assert.ok(!readFileSync(log, "utf8").includes("remove"), readFileSync(log, "utf8"));
  });

  test("[#1476] setup: a pi list killed at the budget with no context-mode entry in the settings file stays a FAIL that names the timeout and that file (D-1413-CODEX-LIST-1)", SKIP_SH_1413, async (t) => {
    const s = sandbox(t);
    const log = path.join(s.root, "pi.log");
    const file = fakePi1476(s, log, { list: "sleep 12", install: "true" });
    const res = await runSetup({ home: s.home, pkgDir: s.pkgDir, env: s.env, agents: ["pi"], runId: "r" });
    const a = res.agents[0];
    assert.equal(a.status, "FAIL", JSON.stringify(a, null, 2));
    const list = a.checks.find((c) => c.name === "list");
    assert.ok(list && !list.ok, JSON.stringify(a.checks));
    assert.ok(list.detail.includes("pi list did not answer in 10 s") && list.detail.includes(file), list.detail);
  });

  test("[#1476] setup: a rollback tells the truth; when pi still lists context-mode after the undo, the result names pi remove and the settings file (ADR-0023 point 4)", SKIP_SH_1413, async (t) => {
    const s = sandbox(t);
    const log = path.join(s.root, "pi.log");
    const file = PI_SETTINGS_1476(s);
    fakePi1476(s, log, { list: `echo "User packages:"`, remove: `sleep 12; printf '%s' '{"packages":[]}' > "${file}"` });
    const res = await runSetup({ home: s.home, pkgDir: s.pkgDir, env: s.env, agents: ["pi"], runId: "r" });
    const a = res.agents[0];
    assert.equal(a.status, "FAIL", JSON.stringify(a, null, 2));
    assert.ok(readFileSync(log, "utf8").includes(`remove ${s.pkgDir}`), readFileSync(log, "utf8"));
    if (readFileSync(file, "utf8").includes(PI_REL_1476(s))) {
      assert.ok((a.reason ?? "").includes(`pi remove ${s.pkgDir}`) && (a.reason ?? "").includes(file), JSON.stringify(a, null, 2));
    }
  });

  // #1679 finding 2 (D-1679-REMOVE-LEFT-1): `setup --remove` ran the host undo (`pi remove <pkg>`), dropped the commands
  // that failed, marked the run removed and answered exit 0 ("Restored 1 file(s)."). Pi kept context-mode, and a second
  // --remove had nothing left to retry. Setup's own rollback already names them (D-1476-PI-UNDO-1).
  test("[#1679] setup --remove: a host undo that fails is named, exit 1, and the next --remove runs it again; a good one then ends the run", SKIP_SH_1413, async (t) => {
    const s = sandbox(t);
    const log = path.join(s.root, "pi.log");
    const listed = `if grep -q pkg "${PI_SETTINGS_1476(s)}" 2>/dev/null; then echo "User packages:"; echo "  ${s.pkgDir} (context-mode)"; fi`;
    const file = fakePi1476(s, log, { list: listed, remove: `echo "remove: registry timeout" >&2; exit 1` });
    const res = await runSetup({ home: s.home, pkgDir: s.pkgDir, env: s.env, agents: ["pi"], runId: "r1679" });
    assert.equal(res.agents[0].status, "PASS", JSON.stringify(res.agents[0], null, 2));
    const runDir = path.join(s.home, ".context-mode", BACKUP_DIR, "r1679");
    const first = runRemove({ home: s.home, env: s.env });
    assert.equal(first.exitCode, 1, JSON.stringify(first));
    assert.ok((first.error ?? "").includes(`pi remove ${s.pkgDir}`), JSON.stringify(first));
    assert.ok(existsSync(path.join(runDir, "manifest.json")), "the run stays open for the command left");
    fakePi1476(s, log, { list: listed });
    const second = runRemove({ home: s.home, env: s.env });
    assert.equal(second.exitCode, 0, JSON.stringify(second));
    assert.equal(readFileSync(log, "utf8").split("\n").filter((l) => l.startsWith("remove ")).length, 2, readFileSync(log, "utf8"));
    assert.ok(!readFileSync(file, "utf8").includes(PI_REL_1476(s)), "pi no longer lists context-mode");
    assert.ok(existsSync(path.join(runDir, "manifest.removed.json")) && !existsSync(path.join(runDir, "manifest.json")));
  });

  // r129 (main CI 48844881728 and 47904482484, windows-latest, qwen 0.29.6 / 0.29.9): "qwen extensions list did not answer
  // in 10 s". qwen lists in about 1 s (160 fresh-HOME runs: p50 0.55-0.92 s, max 4.23 s); a loaded runner made it slow (2
  // busy processes per vCPU: max 6.7 s, and the red job ran other hosts 2x slower). nativeState (D-1427-CODEX-PLUGIN-SCOPE-1)
  // returned FAIL on the timeout before it read disk, so setup never ran `qwen extensions link`. qwen keeps its extensions
  // on disk: no <qwen dir>/extensions/context-mode means no native install to hide; the link record that `qwen extensions
  // link` writes (D-1467-QWEN-LINK-GONE-1) is what qwen loads (as D-1476-PI-LIST-DISK-1, D-1428-GEMINI-LINK-LIST-1).
  const QWEN_EXT_R129 = (s) => path.join(s.home, ".qwen", "extensions", "context-mode");
  function fakeQwenR129(s, log, { slow = "all" } = {}) {
    const ext = QWEN_EXT_R129(s);
    const count = path.join(s.root, "list.count");
    for (const f of ["qwen-extension.json", path.join("hooks", "qwen.json")]) put(path.join(s.pkgDir, f), readFileSync(path.join(import.meta.dirname, "..", f), "utf8"));
    fakeBin(s.root, "qwen", `echo "$@" >> "${log}"
case "$1 $2" in
  "extensions list") n=$(cat "${count}" 2>/dev/null || echo 0); echo $((n+1)) > "${count}"
    if [ "${slow}" = all ] || { [ "${slow}" = first ] && [ "$n" = 0 ]; }; then sleep 12; fi
    if [ -f "${ext}/.qwen-extension-install.json" ]; then printf '%s\\n' "✓ context-mode (2.0.0)" "  Enabled (User): true" "  Enabled (Workspace): true"; else echo "No extensions installed."; fi ;;
  "extensions link") read a; mkdir -p "${ext}"; printf '{"source":"%s","type":"link"}' "$3" > "${ext}/.qwen-extension-install.json" ;;
  "extensions uninstall") rm -rf "${ext}" ;;
esac
exit 0`);
    return path.join(ext, ".qwen-extension-install.json");
  }

  test("[r129] setup: a fresh HOME whose qwen extensions list is killed at the budget links the extension; the list check is a WARN that names the timeout and the link record (D-1427-CODEX-PLUGIN-SCOPE-1, D-1476-PI-LIST-DISK-1)", SKIP_SH_1413, async (t) => {
    for (const slow of ["all", "first"]) {
      const s = sandbox(t);
      const log = path.join(s.root, "qwen.log");
      const file = fakeQwenR129(s, log, { slow });
      const res = await runSetup({ home: s.home, pkgDir: s.pkgDir, env: s.env, agents: ["qwen"], runId: "r" });
      const a = res.agents[0];
      assert.equal(a.status, "PASS", `${slow}: ${JSON.stringify(a, null, 2)}`);
      assert.ok(readFileSync(log, "utf8").includes(`extensions link ${s.pkgDir}`), readFileSync(log, "utf8"));
      assert.ok(!readFileSync(log, "utf8").includes("uninstall"), readFileSync(log, "utf8"));
      const list = a.checks.find((c) => c.name === "list");
      if (slow === "all") {
        assert.ok(list && list.ok && list.warn, JSON.stringify(a.checks));
        assert.ok(list.detail.includes("qwen extensions list did not answer in 10 s") && list.detail.includes(file), list.detail);
      } else assert.ok(list && list.ok && !list.warn, JSON.stringify(a.checks));
      assert.ok(a.checks.find((c) => c.name === "hook-registered")?.ok, JSON.stringify(a.checks));
    }
  });

  test("[r129] doctor: a qwen extensions list killed at the budget is never a PASS by itself: no link record says not set up, the link record setup wrote is a PASS whose list check names the timeout and that file", SKIP_SH_1413, async (t) => {
    const s = sandbox(t);
    const file = fakeQwenR129(s, path.join(s.root, "qwen.log"));
    const before = (await runDoctor({ home: s.home, pkgDir: s.pkgDir, env: s.env, agents: ["qwen"] })).agents[0];
    assert.equal(before.status, "FAIL", JSON.stringify(before, null, 2));
    assert.equal(before.reason, "not set up, run context-mode setup");
    put(file, JSON.stringify({ source: s.pkgDir, type: "link" }));
    const after = (await runDoctor({ home: s.home, pkgDir: s.pkgDir, env: s.env, agents: ["qwen"] })).agents[0];
    assert.equal(after.status, "PASS", JSON.stringify(after, null, 2));
    const list = after.checks.find((c) => c.name === "list");
    assert.ok(list && list.ok && list.warn, JSON.stringify(after.checks));
    assert.ok(list.detail.includes("qwen extensions list did not answer in 10 s") && list.detail.includes(file), list.detail);
  });

  test("[r129] setup: a qwen extensions list killed at the budget over a native copy on disk keeps the FAIL that names the timeout; setup writes nothing over it (D-1427-CODEX-PLUGIN-SCOPE-1)", SKIP_SH_1413, async (t) => {
    const s = sandbox(t);
    const log = path.join(s.root, "qwen.log");
    fakeQwenR129(s, log);
    put(path.join(QWEN_EXT_R129(s), ".qwen-extension-install.json"), JSON.stringify({ source: "https://github.com/mksglu/context-mode", type: "git" }));
    put(path.join(QWEN_EXT_R129(s), "qwen-extension.json"), JSON.stringify({ name: "context-mode", version: "2.0.0" }));
    const res = await runSetup({ home: s.home, pkgDir: s.pkgDir, env: s.env, agents: ["qwen"], runId: "r" });
    const a = res.agents[0];
    assert.equal(a.status, "FAIL", JSON.stringify(a, null, 2));
    assert.equal(a.reason, "qwen extensions list did not answer in 10 s (SIGTERM); run it in a terminal");
    assert.ok(!readFileSync(log, "utf8").includes("extensions link"), readFileSync(log, "utf8"));
  });

  // #1508 (Claude Code on win32, 2.2.18): "list: claude plugin list did not answer in 10 s (SIGTERM); hook-registered: ..."
  // (rolled back), with copy ok. The real `claude plugin list` (2.1.346, temp HOME) answers in about 0.6 s and makes no
  // network wait; on that host it ran past the budget twice. Setup then planned a fresh install, verify failed and the
  // rollback ran `claude plugin uninstall`, so a good install the user had before the run was removed, and doctor said
  // "not set up". Claude Code keeps its own record on disk (live 2.1.346): `claude plugin install` writes the user entry
  // to <claude dir>/plugins/installed_plugins.json (installPath under plugins/cache) and enabledPlugins in settings.json;
  // `claude plugin disable` sets it to false. As D-1476-PI-LIST-DISK-1 and D-R129-QWEN-LIST-DISK-1: a list killed at the
  // budget reads that record; with a live entry the list check is a WARN that names the timeout and the file; without one
  // it stays a FAIL. A timeout alone is never a PASS.
  const CC_PLUGINS_1508 = (s) => path.join(s.home, ".claude", "plugins", "installed_plugins.json");
  const CC_SETTINGS_1508 = (s) => path.join(s.home, ".claude", "settings.json");
  const CC_CACHE_1508 = (s) => path.join(s.home, ".claude", "plugins", "cache", "context-mode", "context-mode", "2.0.0");
  const ccRecord1508 = (s) => JSON.stringify({ version: 2, plugins: { "context-mode@context-mode": [{ scope: "user", installPath: CC_CACHE_1508(s), version: "2.0.0",
    installedAt: "2026-01-01T00:00:00.000Z", lastUpdated: "2026-01-01T00:00:00.000Z", entryDeclarations: { strict: true, relativeSource: "./" } }] } }, null, 2);
  const ccSettings1508 = (enabled) => JSON.stringify({ extraKnownMarketplaces: { "context-mode": { source: { source: "directory", path: "/x" } } },
    enabledPlugins: enabled === undefined ? {} : { "context-mode@context-mode": enabled } }, null, 2);
  /** Claude Code as 2.1.346 keeps it on disk; `plugin list` is killed at the budget before it prints. */
  function fakeClaude1508(s, log) {
    const ip = CC_PLUGINS_1508(s);
    const st = CC_SETTINGS_1508(s);
    fakeClaude(s.root, s.bin, `echo "$@" >> "${log}"
case "$1 $2" in
  "plugin list") sleep 12; if grep -q "context-mode@context-mode" "${ip}" 2>/dev/null; then printf '%s\\n' "Installed plugins:" "" "  ❯ context-mode@context-mode" "    Version: 2.0.0" "    Scope: user" "    Status: ✔ enabled"; fi ;;
  "plugin marketplace") mkdir -p "${path.dirname(st)}"; [ -f "${st}" ] || printf '%s' '${ccSettings1508()}' > "${st}" ;;
  "plugin install") mkdir -p "${CC_CACHE_1508(s)}" "${path.dirname(ip)}"; printf '%s' '${ccRecord1508(s)}' > "${ip}"; printf '%s' '${ccSettings1508(true)}' > "${st}" ;;
  "plugin uninstall") printf '%s' '{"version":2,"plugins":{}}' > "${ip}"; printf '%s' '${ccSettings1508()}' > "${st}" ;;
esac
exit 0`);
    return ip;
  }
  function ccInstalled1508(s, enabled = true) {
    mkdirSync(CC_CACHE_1508(s), { recursive: true });
    put(CC_SETTINGS_1508(s), ccSettings1508(enabled));
    return put(CC_PLUGINS_1508(s), ccRecord1508(s));
  }

  test("[#1508] setup: a fresh HOME whose claude plugin list is killed at the budget installs the plugin and keeps it; the list check is a WARN that names the timeout and installed_plugins.json (D-1476-PI-LIST-DISK-1)", SKIP_SH_1413, async (t) => {
    const s = sandbox(t);
    const log = path.join(s.root, "claude.log");
    const ip = fakeClaude1508(s, log);
    const res = await runSetup({ home: s.home, pkgDir: s.pkgDir, env: s.env, agents: ["claude-code"], runId: "r" });
    const a = res.agents[0];
    assert.equal(a.status, "PASS", JSON.stringify(a, null, 2));
    assert.ok(!a.rolledBack, JSON.stringify(a, null, 2));
    const ran = readFileSync(log, "utf8");
    assert.ok(ran.includes("plugin install context-mode@context-mode"), ran);
    assert.ok(!ran.includes("plugin uninstall"), ran);
    const list = a.checks.find((c) => c.name === "list");
    assert.ok(list && list.ok && list.warn, JSON.stringify(a.checks));
    assert.ok(list.detail.includes("claude plugin list did not answer in 10 s") && list.detail.includes(ip), list.detail);
    assert.ok(a.checks.find((c) => c.name === "hook-registered")?.ok, JSON.stringify(a.checks));
    assert.equal(JSON.parse(readFileSync(ip, "utf8")).plugins["context-mode@context-mode"][0].installPath, CC_CACHE_1508(s));
  });

  test("[#1508] setup: a claude plugin list killed at the budget over a good install runs no install and no uninstall; the user's install stays as it was (ADR-0019 s3)", SKIP_SH_1413, async (t) => {
    const s = sandbox(t);
    const log = path.join(s.root, "claude.log");
    fakeClaude1508(s, log);
    const ip = ccInstalled1508(s);
    const before = readFileSync(ip, "utf8");
    const res = await runSetup({ home: s.home, pkgDir: s.pkgDir, env: s.env, agents: ["claude-code"], runId: "r" });
    const a = res.agents[0];
    assert.equal(a.status, "PASS", JSON.stringify(a, null, 2));
    assert.ok(!a.rolledBack, JSON.stringify(a, null, 2));
    const ran = readFileSync(log, "utf8");
    assert.ok(!ran.includes("plugin install") && !ran.includes("plugin uninstall"), ran);
    assert.equal(readFileSync(ip, "utf8"), before);
    assert.equal(JSON.parse(readFileSync(CC_SETTINGS_1508(s), "utf8")).enabledPlugins["context-mode@context-mode"], true);
  });

  test("[#1508] doctor: a claude plugin list killed at the budget is never a PASS by itself; Claude Code's own record on disk decides (D-DOC-D3-SCOPE-1, D-CC-HOOKS-RUN-1)", SKIP_SH_1413, async (t) => {
    const s = sandbox(t);
    fakeClaude1508(s, path.join(s.root, "claude.log"));
    const opts = { home: s.home, pkgDir: s.pkgDir, env: s.env, agents: ["claude-code"] };
    const none = (await runDoctor(opts)).agents[0];
    assert.equal(none.status, "FAIL", JSON.stringify(none, null, 2));
    assert.equal(none.reason, "not set up, run context-mode setup");
    const ip = ccInstalled1508(s);
    const good = (await runDoctor(opts)).agents[0];
    assert.equal(good.status, "PASS", JSON.stringify(good, null, 2));
    const list = good.checks.find((c) => c.name === "list");
    assert.ok(list && list.ok && list.warn, JSON.stringify(good.checks));
    assert.ok(list.detail.includes("claude plugin list did not answer in 10 s") && list.detail.includes(ip), list.detail);
    ccInstalled1508(s, false);
    const off = (await runDoctor(opts)).agents[0];
    assert.equal(off.status, "FAIL", JSON.stringify(off, null, 2));
    assert.ok(off.reason.includes("hook-enabled") && off.reason.includes("claude plugin enable context-mode@context-mode"), off.reason);
    ccInstalled1508(s);
    rmSync(CC_CACHE_1508(s), { recursive: true, force: true });
    const gone = (await runDoctor(opts)).agents[0];
    assert.equal(gone.status, "FAIL", JSON.stringify(gone, null, 2));
  });

  // #1519 (real Claude Code 2.1.346, temp HOME, 2.2.20 and main): a setup that rolled back left the context-mode
  // marketplace behind: settings.json kept extraKnownMarketplaces.context-mode and known_marketplaces.json kept it.
  // `claude plugin marketplace add <dir>` writes both; over a context-mode marketplace with another source it points it at
  // the new one ("To undo, add the previous source again"); `claude plugin marketplace remove context-mode` clears both.
  // ADR-0019 s3 step 7: a failed agent is rolled back, with the host's own commands (D-1476-PI-UNDO-1). Each install
  // command gets its own undo, so a rollback after `marketplace add` puts the marketplace back as the user had it.
  const CC_KNOWN_1519 = (s) => path.join(s.home, ".claude", "plugins", "known_marketplaces.json");
  /** Claude Code's plugin and marketplace commands as 2.1.346 keeps them on disk; `install` exits 1 when `failInstall`. */
  function fakeClaude1519(s, log, failInstall) {
    const st = CC_SETTINGS_1508(s);
    const ip = CC_PLUGINS_1508(s);
    const js = path.join(s.root, "claude1519.mjs");
    writeFileSync(js, `import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
const a = process.argv.slice(2);
appendFileSync(${JSON.stringify(log)}, a.join(" ") + "\\n");
const read = (f, d) => { try { return JSON.parse(readFileSync(f, "utf8")); } catch { return d; } };
const put = (f, v) => { mkdirSync(path.dirname(f), { recursive: true }); writeFileSync(f, JSON.stringify(v, null, 2)); };
const st = ${JSON.stringify(st)}, ip = ${JSON.stringify(ip)}, km = ${JSON.stringify(CC_KNOWN_1519(s))};
const cmd = a.slice(0, 3).join(" ");
if (a[0] === "plugin" && a[1] === "list") {
  if (existsSync(ip) && JSON.stringify(read(ip, {})).includes("context-mode@context-mode")) console.log(["Installed plugins:", "", "  ❯ context-mode@context-mode", "    Version: 2.0.0", "    Scope: user", "    Status: ✔ enabled"].join("\\n"));
} else if (cmd === "plugin marketplace add") {
  const s = read(st, {}); const k = read(km, {});
  s.extraKnownMarketplaces = { ...(s.extraKnownMarketplaces ?? {}), "context-mode": { source: { source: "directory", path: a[3] } } };
  k["context-mode"] = { source: { source: "directory", path: a[3] }, installLocation: a[3], lastUpdated: "2026-01-01T00:00:00.000Z" };
  put(st, s); put(km, k);
} else if (cmd === "plugin marketplace remove") {
  const s = read(st, {}); const k = read(km, {});
  if (s.extraKnownMarketplaces) delete s.extraKnownMarketplaces[a[3]];
  delete k[a[3]];
  put(st, s); put(km, k);
} else if (a[0] === "plugin" && a[1] === "install") {
  if (${failInstall ? "true" : "false"}) { console.error("Failed to install plugin"); process.exit(1); }
  mkdirSync(${JSON.stringify(CC_CACHE_1508(s))}, { recursive: true });
  put(ip, JSON.parse(${JSON.stringify(ccRecord1508(s))}));
  const s = read(st, {}); s.enabledPlugins = { ...(s.enabledPlugins ?? {}), "context-mode@context-mode": true }; put(st, s);
} else if (a[0] === "plugin" && a[1] === "uninstall") {
  put(ip, { version: 2, plugins: {} });
  const s = read(st, {}); if (s.enabledPlugins) delete s.enabledPlugins["context-mode@context-mode"]; put(st, s);
}
`);
    fakeClaude(s.root, s.bin, `exec "${process.execPath}" "${js}" "$@"`);
    return st;
  }
  const ccMarket1519 = (file) => JSON.parse(readFileSync(file, "utf8")).extraKnownMarketplaces?.["context-mode"];

  test("[#1519] setup: a claude plugin install that fails rolls back the context-mode marketplace setup added; the user's own settings stay (ADR-0019 s3 step 7, D-1476-PI-UNDO-1)", SKIP_SH_1413, async (t) => {
    const s = sandbox(t);
    const log = path.join(s.root, "claude.log");
    const st = fakeClaude1519(s, log, true);
    put(st, JSON.stringify({ theme: "dark" }, null, 2));
    const res = await runSetup({ home: s.home, pkgDir: s.pkgDir, env: s.env, agents: ["claude-code"], runId: "r1519" });
    const a = res.agents[0];
    assert.equal(a.status, "FAIL", JSON.stringify(a, null, 2));
    assert.ok(a.rolledBack, JSON.stringify(a, null, 2));
    const ran = readFileSync(log, "utf8");
    assert.ok(ran.includes(`plugin marketplace add ${s.pkgDir}`), ran);
    assert.ok(ran.includes("plugin marketplace remove context-mode"), ran);
    assert.equal(ccMarket1519(st), undefined, readFileSync(st, "utf8"));
    assert.equal(JSON.parse(readFileSync(st, "utf8")).theme, "dark");
    assert.equal(JSON.parse(readFileSync(CC_KNOWN_1519(s), "utf8"))["context-mode"], undefined);
  });

  test("[#1519] setup: a rollback puts back the context-mode marketplace the user had before; one that already had our source is left as it was (ADR-0019 s3 step 7)", SKIP_SH_1413, async (t) => {
    for (const which of ["other", "same"]) {
      const s = sandbox(t);
      const log = path.join(s.root, "claude.log");
      const st = fakeClaude1519(s, log, true);
      const before = which === "same" ? s.pkgDir : path.join(s.root, "my-checkout");
      mkdirSync(before, { recursive: true });
      const entry = { source: { source: "directory", path: before } };
      put(st, JSON.stringify({ extraKnownMarketplaces: { "context-mode": entry } }, null, 2));
      const res = await runSetup({ home: s.home, pkgDir: s.pkgDir, env: s.env, agents: ["claude-code"], runId: "r1519b" });
      const a = res.agents[0];
      assert.equal(a.status, "FAIL", `${which} ${JSON.stringify(a, null, 2)}`);
      assert.ok(a.rolledBack, `${which} ${JSON.stringify(a, null, 2)}`);
      assert.deepEqual(ccMarket1519(st), entry, `${which} ${readFileSync(st, "utf8")}`);
      const ran = readFileSync(log, "utf8");
      assert.ok(!ran.includes("plugin marketplace remove"), `${which} ${ran}`);
      if (which === "other") assert.ok(ran.trimEnd().endsWith(`plugin marketplace add ${before}`), ran);
    }
  });

  test("[#1519] setup --remove after a good setup removes the context-mode marketplace setup added and keeps the user's own settings", SKIP_SH_1413, async (t) => {
    const s = sandbox(t);
    const log = path.join(s.root, "claude.log");
    const st = fakeClaude1519(s, log, false);
    put(st, JSON.stringify({ theme: "dark" }, null, 2));
    const res = await runSetup({ home: s.home, pkgDir: s.pkgDir, env: s.env, agents: ["claude-code"], runId: "r1519c" });
    assert.equal(res.agents[0].status, "PASS", JSON.stringify(res.agents[0], null, 2));
    assert.deepEqual(ccMarket1519(st), { source: { source: "directory", path: s.pkgDir } });
    assert.equal(runRemove({ home: s.home, env: s.env }).exitCode, 0);
    const ran = readFileSync(log, "utf8");
    assert.ok(ran.includes("plugin uninstall context-mode@context-mode") && ran.includes("plugin marketplace remove context-mode"), ran);
    assert.equal(ccMarket1519(st), undefined, readFileSync(st, "utf8"));
    assert.equal(JSON.parse(readFileSync(st, "utf8")).theme, "dark");
  });

  // D-OC2-LIST-1 (#1308, Raidan-Ai, Windows, OpenCode 2): "list: opencode mcp list --standalone does not list
  // context-mode" (rolled back). OpenCode 2.2.5 --standalone prints the list before its private server has connected
  // the MCP servers, so it says "No MCP servers configured" for a correct entry. The list check on OpenCode 2 reads
  // the config the CLI itself loads (opencode debug config --standalone: mcp.servers.<name> after its own parse).
  test("setup: on OpenCode 2 the list check reads the config the CLI loads, not the racy mcp list (D-OC2-LIST-1, #1308)", { skip: process.platform === "win32" && "fake agent binaries are sh scripts" }, async (t) => {
    const s = sandbox(t);
    const file = path.join(s.home, ".config", "opencode", "opencode.json");
    const norm = path.join(s.root, "norm.mjs");
    writeFileSync(norm, `import { readFileSync } from "node:fs"; const f = ${JSON.stringify(file)}; let d = {}; try { d = JSON.parse(readFileSync(f, "utf8")); } catch {}
const servers = { ...(d.mcp?.servers ?? {}) }; for (const [k, v] of Object.entries(d.mcp ?? {})) if (k !== "servers") servers[k] = v;
process.stdout.write(JSON.stringify([{ type: "document", path: f, info: { mcp: { servers } } }, { type: "directory", path: ${JSON.stringify(path.dirname(file))} }], null, 2));\n`);
    fakeBin(s.root, "opencode", `case "$1 $2" in
  "--version ") echo "opencode v2.2.5" ;;
  "mcp list") echo "No MCP servers configured" ;;
  "debug config") "${NODE}" "${norm}" ;;
esac
exit 0`);
    const res = await runSetup({ home: s.home, pkgDir: s.pkgDir, env: s.env, agents: ["opencode"], runId: "r" });
    assert.equal(res.agents[0].status, "PASS", JSON.stringify(res.agents[0], null, 2));
    assert.ok(res.agents[0].checks.some((c) => c.name === "list" && c.ok), JSON.stringify(res.agents[0].checks));
    // The check still goes red when the CLI does not load our entry, and names the files it read.
    writeFileSync(norm, `process.stdout.write(JSON.stringify([{ type: "directory", path: "/elsewhere/opencode" }]));\n`);
    const doc = await runDoctor({ home: s.home, pkgDir: s.pkgDir, env: s.env, agents: ["opencode"] });
    assert.equal(doc.agents[0].status, "FAIL", JSON.stringify(doc.agents[0], null, 2));
    assert.match(doc.agents[0].reason, /mcp\.servers\.context-mode.*\/elsewhere\/opencode/);
  });

  // #1515 (OpenCode 2.5.1, linux-arm64, 2.2.18 and 2.2.20, 2 of 2): OpenCode 2 loads mcp.servers.context-mode (opencode
  // debug config --standalone lists it), but doctor said "not set up, run context-mode setup" and `setup --dry-run`
  // proposed a second entry at mcp.context-mode. Setup owns the V1 key only. On a V2 map setup checks and updates
  // mcp.servers.context-mode: only the command of a local server, the user's other options stay.
  test("[#1515] setup and doctor: an OpenCode 2 entry in the mcp.servers map is set up: dry run proposes nothing, doctor passes, a stale command is updated in place and the other options stay", SKIP_SH_1413, async (t) => {
    const s = sandbox(t);
    const file = path.join(s.home, ".config", "opencode", "opencode.json");
    const norm = path.join(s.root, "norm.mjs");
    writeFileSync(norm, `import { readFileSync } from "node:fs"; const f = ${JSON.stringify(file)}; let d = {}; try { d = JSON.parse(readFileSync(f, "utf8")); } catch {}
const servers = { ...(d.mcp?.servers ?? {}) }; for (const [k, v] of Object.entries(d.mcp ?? {})) if (k !== "servers") servers[k] = v;
process.stdout.write(JSON.stringify([{ type: "document", path: f, info: { mcp: { servers } } }, { type: "directory", path: ${JSON.stringify(path.dirname(file))} }], null, 2));\n`);
    fakeBin(s.root, "opencode", `case "$1 $2" in
  "--version ") echo "opencode v2.5.1" ;;
  "debug config") "${NODE}" "${norm}" ;;
esac
exit 0`);
    const opts = { home: s.home, pkgDir: s.pkgDir, env: s.env, agents: ["opencode"] };
    assert.equal((await runSetup({ ...opts, runId: "r1" })).agents[0].status, "PASS");
    // The reporter's step 2: move the entry setup wrote to the V2 map, same command.
    const config = JSON.parse(readFileSync(file, "utf8"));
    const { type, command } = config.mcp["context-mode"];
    config.mcp = { servers: { "context-mode": { type, command, disabled: false, pool: true } } };
    writeFileSync(file, JSON.stringify(config, null, 2));
    const dry = (await runSetup({ ...opts, runId: "d", dryRun: true })).agents[0];
    assert.deepEqual(dry.changes, [], JSON.stringify(dry, null, 2));
    const doc = (await runDoctor(opts)).agents[0];
    assert.equal(doc.status, "PASS", JSON.stringify(doc, null, 2));
    // A stale command (an older package path) is updated in the V2 entry; disabled and pool stay, no V1 key is added.
    config.mcp.servers["context-mode"].command = [command[0], path.join(s.root, "old", "context-mode", "server.mjs"), "--agent", "opencode"];
    writeFileSync(file, JSON.stringify(config, null, 2));
    assert.notEqual((await runDoctor(opts)).agents[0].status, "PASS", "a stale command is no PASS");
    const res = (await runSetup({ ...opts, runId: "r2" })).agents[0];
    assert.equal(res.status, "PASS", JSON.stringify(res, null, 2));
    const after = JSON.parse(readFileSync(file, "utf8"));
    assert.deepEqual(after.mcp, { servers: { "context-mode": { type, command, disabled: false, pool: true } } });
  });

  // #1386 (Android arm64, Termux, OpenCode 2): "list: opencode debug config --standalone exited 1: ERROR" (rolled back),
  // while parse, mcp, hook-registered, hook-runs and skills passed. Real opencode 2.2.6 exits 1 with "ERROR" on the first
  // stderr line and the reason after it (an XDG data dir it cannot write: PermissionDenied FileSystem.makeDirectory .../log).
  // ADR-0019 verify + D-SETUP-HOST-BROKEN-1 + D-1378-GEMINI-DISK-1: a host CLI that cannot run its own list command keeps a
  // working install; the list check is a WARN that quotes the host's own reason, and doctor names no setup loop.
  const OC_HOST_ERR = "PlatformError: PermissionDenied: FileSystem.makeDirectory (/data/data/com.termux/files/home/.local/share/opencode/log)";
  function fakeOpencode2Broken(s) {
    fakeBin(s.root, "opencode", `case "$1 $2" in
  "--version ") echo "opencode v2.2.6" ;;
  "debug config") printf 'ERROR\\n${OC_HOST_ERR}\\n' >&2; exit 1 ;;
esac
exit 0`);
    return path.join(s.home, ".config", "opencode", "opencode.json");
  }

  test("[#1386] setup: OpenCode 2 whose debug config --standalone exits 1 keeps the working install; list is a WARN with the host's reason, no rollback", { skip: process.platform === "win32" && "fake agent binaries are sh scripts" }, async (t) => {
    const s = sandbox(t);
    const file = fakeOpencode2Broken(s);
    const res = await runSetup({ home: s.home, pkgDir: s.pkgDir, env: s.env, agents: ["opencode"], runId: "r" });
    const a = res.agents[0];
    assert.equal(a.rolledBack, undefined, JSON.stringify(a, null, 2));
    assert.equal(a.status, "PASS", JSON.stringify(a, null, 2));
    assert.equal(res.exitCode, 0);
    const list = a.checks.find((c) => c.name === "list");
    assert.ok(list && list.ok && list.warn && `${list.detail}`.includes("debug config --standalone") && `${list.detail}`.includes(OC_HOST_ERR), JSON.stringify(a.checks, null, 2));
    for (const n of ["mcp", "hook-registered", "hook-runs"]) assert.ok(a.checks.some((c) => c.name === n && c.ok), `${n}: ${JSON.stringify(a.checks, null, 2)}`);
    assert.ok(JSON.parse(readFileSync(file, "utf8")).mcp, "the MCP entry setup wrote stays on disk");
  });

  test("[#1386] doctor: OpenCode 2 whose debug config --standalone exits 1 passes the install checks with a WARN that quotes the host's reason, no setup fix line", { skip: process.platform === "win32" && "fake agent binaries are sh scripts" }, async (t) => {
    const s = sandbox(t);
    fakeOpencode2Broken(s);
    await runSetup({ home: s.home, pkgDir: s.pkgDir, env: s.env, agents: ["opencode"], runId: "r" });
    const doc = await runDoctor({ home: s.home, pkgDir: s.pkgDir, env: s.env, agents: ["opencode"] });
    const a = doc.agents[0];
    assert.equal(a.status, "PASS", JSON.stringify(a, null, 2));
    assert.equal(a.fix, undefined, JSON.stringify(a, null, 2));
    const list = a.checks.find((c) => c.name === "list");
    assert.ok(list && list.ok && list.warn && `${list.detail}`.includes(OC_HOST_ERR), JSON.stringify(a.checks, null, 2));
  });

  // D-SETUP-HOST-BROKEN-1 (#1308): "copilot mcp add ... exited 1: GitHub Copilot CLI: no platform package found.
  // Reinstall with `npm install -g @github/copilot`". The Copilot install itself is broken: setup reports SKIPPED with the
  // host's own fix line first, writes nothing, rolls nothing back, and the run does not fail on it.
  test("setup: a Copilot CLI with no platform package is SKIPPED with the host's fix line, nothing written (D-SETUP-HOST-BROKEN-1, #1308)", { skip: process.platform === "win32" && "fake agent binaries are sh scripts" }, async (t) => {
    const s = sandbox(t);
    const log = path.join(s.root, "copilot.log");
    fakeBin(s.root, "copilot", `echo "$@" >> "${log}"
echo "GitHub Copilot CLI: no platform package found. Reinstall with \`npm install -g @github/copilot\` to fetch the package for your platform." >&2
exit 1`);
    const res = await runSetup({ home: s.home, pkgDir: s.pkgDir, env: s.env, agents: ["copilot-cli"], runId: "r" });
    const a = res.agents[0];
    assert.equal(a.status, "SKIPPED", JSON.stringify(a, null, 2));
    assert.equal(a.rolledBack, undefined);
    assert.ok(a.reason.startsWith("host broken: run npm install -g @github/copilot"), a.reason);
    assert.equal(res.exitCode, 0);
    assert.equal(existsSync(path.join(s.home, ".copilot")), false, "nothing written for a broken host");
    assert.equal(readFileSync(log, "utf8").includes("mcp add"), false, readFileSync(log, "utf8"));
    const doc = await runDoctor({ home: s.home, pkgDir: s.pkgDir, env: s.env, agents: ["copilot-cli"] });
    assert.equal(doc.agents[0].status, "SKIPPED", JSON.stringify(doc.agents[0], null, 2));
  });

  // #1514 (win32-x64, 2.2.20): "copilot mcp add ... exited 1: error: Invalid command format. Did you mean: copilot -p ..."
  // (rolled back), host "copilot.cmd 0.0.353". The real Copilot CLI 0.0.353 has no `mcp` subcommand: `copilot mcp list`
  // exits 1 with the text below (live, temp HOME), and `copilot --version` prints "0.0.353". The host is older than the
  // `copilot mcp add` install (ADR-0023); its own update is the fix (D-SETUP-HOST-BROKEN-1).
  const COPILOT_0_0_353 = (args) => `error: Invalid command format.\n\nDid you mean: copilot -p "${args}"\n\nFor non-interactive mode, use the -p or --prompt option.\nTry 'copilot --help' for more information.`;
  test("[#1514] setup and doctor: a Copilot CLI with no mcp subcommand (0.0.353) is SKIPPED with npm install -g @github/copilot and its own line, nothing written, no mcp add, run exit 0 (D-SETUP-HOST-BROKEN-1)", SKIP_SH_1413, async (t) => {
    const s = sandbox(t);
    const log = path.join(s.root, "copilot.log");
    const said = put(path.join(s.root, "copilot-0.0.353.txt"), COPILOT_0_0_353("mcp list") + "\n");
    fakeBin(s.root, "copilot", `echo "$@" >> "${log}"
if [ "$1" = "--version" ]; then printf '0.0.353\\nCommit: f8fd3e3\\n'; exit 0; fi
cat "${said}" >&2
exit 1`);
    const res = await runSetup({ home: s.home, pkgDir: s.pkgDir, env: s.env, agents: ["copilot-cli"], runId: "r" });
    const a = res.agents[0];
    assert.equal(a.status, "SKIPPED", JSON.stringify(a, null, 2));
    assert.equal(a.rolledBack, undefined, JSON.stringify(a, null, 2));
    assert.ok(a.reason.includes("npm install -g @github/copilot") && a.reason.includes("Invalid command format"), a.reason);
    assert.equal(res.exitCode, 0);
    assert.equal(existsSync(path.join(s.home, ".copilot")), false, "nothing written for a host with no mcp subcommand");
    assert.equal(readFileSync(log, "utf8").includes("mcp add"), false, readFileSync(log, "utf8"));
    const doc = (await runDoctor({ home: s.home, pkgDir: s.pkgDir, env: s.env, agents: ["copilot-cli"] })).agents[0];
    assert.equal(doc.status, "SKIPPED", JSON.stringify(doc, null, 2));
    assert.ok(doc.reason.includes("npm install -g @github/copilot"), doc.reason);
  });

  // #1537 (darwin-arm64, 2.2.20): "gemini extensions link <pkg> --consent exited 1: Options: ..." (rolled back), host
  // /opt/homebrew/bin/gemini 0.1.9. Live in a temp HOME (npm pack, yargs builder of commands/extensions/link.js): Gemini
  // CLI 0.1.9 has no `extensions` command (every subcommand gets its top-level usage and "Unknown arguments", exit 1, and
  // `extensions link --help` prints that top-level help, exit 0); 0.4.0 adds `extensions link`, 0.20.0 adds its --consent
  // (0.19.4: "Unknown argument: consent" and the link usage, exit 1). Extension hooks load from 0.21.0, so a link
  // without --consent on an older Gemini is MCP only. Setup keeps --consent, reads the host's own `extensions link --help`
  // Options list after the link exit, and names Gemini's update in its own installer (Homebrew: brew upgrade gemini-cli).
  // Text below: the real 0.1.9 and 0.19.4 output under LANG=C (D-SETUP-HOST-BROKEN-1).
  const GEMINI_0_1_9_HELP = ["Options:", "  -m, --model                    Model      [string] [default: \"gemini-2.5-pro\"]",
    "  -p, --prompt                   Prompt. Appended to input on stdin (if any).", "                                                                        [string]",
    "  -s, --sandbox                  Run in sandbox?                       [boolean]", "      --sandbox-image            Sandbox image URI.                     [string]",
    "  -d, --debug                    Run in debug mode?   [boolean] [default: false]", "  -a, --all_files                Include ALL files in context?",
    "                                                      [boolean] [default: false]", "      --show_memory_usage        Show memory usage in status bar",
    "                                                      [boolean] [default: false]", "  -y, --yolo                     Automatically accept all actions (aka YOLO",
    "                                 mode, see", "                                 https://www.youtube.com/watch?v=xvFZjo5PgG0 for",
    "                                 more details)?       [boolean] [default: false]", "      --telemetry                Enable telemetry? This flag specifically",
    "                                 controls if telemetry is sent. Other", "                                 --telemetry-* flags set specific values but do",
    "                                 not enable telemetry on their own.    [boolean]", "      --telemetry-target         Set the telemetry target (local or gcp).",
    "                                 Overrides settings files.", "                                              [string] [choices: \"local\", \"gcp\"]",
    "      --telemetry-otlp-endpoint  Set the OTLP endpoint for telemetry. Overrides", "                                 environment variables and settings files.",
    "                                                                        [string]", "      --telemetry-log-prompts    Enable or disable logging of user prompts for",
    "                                 telemetry. Overrides settings files.  [boolean]", "  -c, --checkpointing            Enables checkpointing of file edits",
    "                                                      [boolean] [default: false]", "  -v, --version                  Show version number                   [boolean]",
    "  -h, --help                     Show help                             [boolean]"].join("\n");
  const GEMINI_0_19_4_LINK_HELP = ["gemini extensions link <path>", "", "Links an extension from a local path. Updates made to the local path will always be reflected.", "",
    "Positionals:", "  path  The name of the extension to link.  [string] [required]", "", "Options:",
    "  -d, --debug  Run in debug mode?  [boolean] [default: false]", "  -h, --help   Show help  [boolean]"].join("\n");
  /** A Gemini CLI of `version` that answers as the real one did; `link --help` and `link --consent` per its version. */
  function oldGemini(s, version, dir, log) {
    const said = (name, text) => put(path.join(s.root, `gemini-${version}.${name}`), text + "\n");
    const old = version === "0.1.9";
    const help = said("help", old ? GEMINI_0_1_9_HELP : GEMINI_0_19_4_LINK_HELP);
    const link = said("link", old ? `${GEMINI_0_1_9_HELP}\n\nUnknown arguments: consent, extensions, link, ${s.pkgDir}` : `Unknown argument: consent\n${GEMINI_0_19_4_LINK_HELP}`);
    const list = old ? said("list", `${GEMINI_0_1_9_HELP}\n\nUnknown arguments: extensions, list`) : undefined;
    const file = put(path.join(s.root, ...dir), `#!/bin/sh
echo "$@" >> "${log}"
case "$*" in
  "--version") echo "${version}" ;;
  "extensions link --help") cat "${help}" ;;
  "extensions link "*) cat "${link}" >&2; exit 1 ;;
  "extensions list") ${list ? `cat "${list}" >&2; exit 1` : `echo "No extensions installed."`} ;;
esac
exit 0
`);
    chmodSync(file, 0o755);
    const bin = path.join(s.root, "launch");
    mkdirSync(bin, { recursive: true });
    symlinkSync(file, path.join(bin, "gemini")); // Homebrew: <prefix>/bin/gemini -> ../Cellar/gemini-cli/<v>/...
    return { ...s.env, PATH: [bin, s.env.PATH].join(path.delimiter) };
  }
  const HOMEBREW_GEMINI = (v) => ["homebrew", "Cellar", "gemini-cli", v, "libexec", "lib", "node_modules", "@google", "gemini-cli", "dist", "index.js"];
  const NPM_GEMINI = ["npm", "lib", "node_modules", "@google", "gemini-cli", "dist", "index.js"];
  const OLD_GEMINIS = [
    ["0.1.9", "Homebrew", HOMEBREW_GEMINI("0.1.9"), "brew upgrade gemini-cli"],
    ["0.1.9", "npm", NPM_GEMINI, "npm install -g @google/gemini-cli@latest"],
    ["0.19.4", "npm", NPM_GEMINI, "npm install -g @google/gemini-cli@latest"],
  ];
  for (const [version, via, dir, fix] of OLD_GEMINIS) {
    test(`[#1537] setup: a Gemini CLI ${version} (${via}) with no extensions link --consent is SKIPPED with ${fix}, its version named, --consent kept, nothing written (D-SETUP-HOST-BROKEN-1)`, SKIP_SH_1413, async (t) => {
      const s = sandbox(t);
      const log = path.join(s.root, "gemini.log");
      const env = oldGemini(s, version, dir, log);
      const res = await runSetup({ home: s.home, pkgDir: s.pkgDir, env, agents: ["gemini"], runId: "r" });
      const a = res.agents[0];
      assert.equal(a.status, "SKIPPED", JSON.stringify(a, null, 2));
      assert.equal(a.rolledBack, undefined, JSON.stringify(a, null, 2));
      assert.ok(a.reason.startsWith(`gemini needs an update for gemini extensions link --consent: run ${fix}`), a.reason);
      assert.ok(a.reason.includes(`gemini ${version}`), `the reason names the Gemini version: ${a.reason}`);
      assert.equal(res.exitCode, 0);
      assert.equal(existsSync(path.join(s.home, ".gemini")), false, "nothing written for a Gemini with no extensions link --consent");
      const links = readFileSync(log, "utf8").split("\n").filter((l) => l.startsWith("extensions link ") && l !== "extensions link --help");
      // 0.1.9: its list already shows no extensions command, so setup stops there; 0.19.4 lists, so setup links once.
      assert.deepEqual(links, version === "0.1.9" ? [] : [`extensions link ${s.pkgDir} --consent`], "setup keeps --consent: a link without it loads no extension hooks on that Gemini");
      if (version !== "0.1.9") return; // 0.19.4 lists its extensions; doctor says "not set up" and setup names the update
      const doc = (await runDoctor({ home: s.home, pkgDir: s.pkgDir, env, agents: ["gemini"] })).agents[0];
      assert.equal(doc.status, "SKIPPED", JSON.stringify(doc, null, 2));
      assert.ok(doc.reason.startsWith(`gemini needs an update for gemini extensions link --consent: run ${fix}`), doc.reason);
    });
  }

  // D-SETUP-COPILOT-SHIM-1 (#1360, dup #1361): VS Code puts its own `copilot` launcher on PATH (microsoft/vscode
  // copilot_shim, Linux /usr/bin/copilot). With no Copilot CLI installed and no terminal it prints "GitHub Copilot CLI
  // was not found. ..." and exits 127 (app.rs l.42, l.485). That is a missing host, not a setup fault of ours: SKIPPED
  // with Copilot CLI's own npm install as the fix line, nothing written, no mcp add, run exit 0, doctor SKIPPED too.
  const COPILOT_SHIM_TEXTS = [
    ["no terminal (app.rs l.485)", "GitHub Copilot CLI was not found. Run copilot in a terminal to install it, or see https://docs.github.com/en/copilot/how-tos/copilot-cli/set-up-copilot-cli/install-copilot-cli"],
    ["policy (app.rs l.475)", "GitHub Copilot CLI was not found. Installing it from VS Code is turned off by the CopilotCliCommand policy; contact your administrator."],
  ];
  for (const [variant, text] of COPILOT_SHIM_TEXTS) {
    test(`setup: VS Code's copilot launcher with no Copilot CLI is SKIPPED with npm install -g @github/copilot, nothing written, run exit 0 (${variant}; D-SETUP-COPILOT-SHIM-1, #1360)`, { skip: process.platform === "win32" && "fake agent binaries are sh scripts" }, async (t) => {
      const s = sandbox(t);
      const log = path.join(s.root, "copilot.log");
      fakeBin(s.root, "copilot", `echo "$@" >> "${log}"
echo "${text}" >&2
exit 127`);
      const res = await runSetup({ home: s.home, pkgDir: s.pkgDir, env: s.env, agents: ["copilot-cli"], runId: "r" });
      const a = res.agents[0];
      assert.equal(a.status, "SKIPPED", JSON.stringify(a, null, 2));
      assert.equal(a.rolledBack, undefined);
      assert.ok(a.reason.startsWith("copilot not installed: run npm install -g @github/copilot"), a.reason);
      assert.ok(a.reason.includes("GitHub Copilot CLI was not found"), `the reason holds the host line: ${a.reason}`);
      assert.equal(res.exitCode, 0);
      assert.equal(existsSync(path.join(s.home, ".copilot")), false, "nothing written for a missing host (no empty hooks/skills dirs)");
      assert.equal(readFileSync(log, "utf8").includes("mcp add"), false, readFileSync(log, "utf8"));
      const doc = await runDoctor({ home: s.home, pkgDir: s.pkgDir, env: s.env, agents: ["copilot-cli"] });
      assert.equal(doc.agents[0].status, "SKIPPED", JSON.stringify(doc.agents[0], null, 2));
      assert.ok(doc.agents[0].reason.startsWith("copilot not installed: run npm install -g @github/copilot"), doc.agents[0].reason);
    });
  }

  // #1653 D-1653-HOST-EXIT-127-1: a terminal's agent shim on PATH (~/.cmuxterm/cmux-cli-shims/<id>/pi) with no Pi behind it
  // answered every command with "Configured agent is unavailable. Install it or check the command configuration." and exit
  // 127, the shell's "command not found". Setup ran `pi install`, then reported "FAIL (rolled back)". Exit 127 from the host
  // command is a missing host, as the VS Code copilot launcher (#1360): SKIPPED with the host's own line, nothing written,
  // no install run, run exit 0, doctor SKIPPED too. A host that exits 1 keeps its normal reason.
  test("[#1653] D-1653-HOST-EXIT-127-1: a pi on PATH that exits 127 is a missing host: SKIPPED with its line, no pi install, nothing written, run exit 0", { skip: process.platform === "win32" && "fake agent binaries are sh scripts" }, async (t) => {
    const s = sandbox(t);
    const log = path.join(s.root, "pi.log");
    fakeBin(s.root, "pi", `echo "$@" >> "${log}"
echo "Configured agent is unavailable. Install it or check the command configuration." >&2
exit 127`);
    const res = await runSetup({ home: s.home, pkgDir: s.pkgDir, env: s.env, agents: ["pi"], runId: "r" });
    const a = res.agents[0];
    assert.equal(a.status, "SKIPPED", JSON.stringify(a, null, 2));
    assert.equal(a.rolledBack, undefined);
    assert.ok(a.reason.startsWith("pi not installed: "), a.reason);
    assert.ok(a.reason.includes("exited 127") && a.reason.includes("Configured agent is unavailable"), a.reason);
    assert.equal(res.exitCode, 0);
    assert.equal(readFileSync(log, "utf8").includes("install"), false, readFileSync(log, "utf8"));
    assert.equal(existsSync(path.join(s.home, ".pi")), false, "nothing written for a missing host");
    const doc = await runDoctor({ home: s.home, pkgDir: s.pkgDir, env: s.env, agents: ["pi"] });
    assert.equal(doc.agents[0].status, "SKIPPED", JSON.stringify(doc.agents[0], null, 2));
  });

  // #1467: "qwen extensions link <pkg> exited 1: " with no text after it. The install reason read stderr only, so a host
  // that exits 1 with its text on stdout, or with no text, gave a reason with no cause. The reason carries the host's own
  // stdout line (or says it printed nothing) and names the host binary and its version, as codexGetCheck does.
  test("[#1467] setup: a qwen link that exits 1 with an empty stderr names the host's own line, its binary and its version", { skip: process.platform === "win32" && "fake agent binaries are sh scripts" }, async (t) => {
    for (const [say, want] of [[`echo 'Extension "context-mode" is installed.'`, 'Extension "context-mode" is installed.'], [":", "no output"]]) {
      const s = sandbox(t);
      const dir = fakeBin(s.root, "qwen", `if [ "$1" = "--version" ]; then echo "0.29.6"; exit 0; fi
case "$1 $2" in
  "extensions list") echo "No extensions installed." ;;
  "extensions link") read a; ${say}; exit 1 ;;
esac
exit 0`);
      const res = await runSetup({ home: s.home, pkgDir: s.pkgDir, env: s.env, agents: ["qwen"], runId: "r" });
      const a = res.agents[0];
      assert.equal(a.status, "FAIL", JSON.stringify(a, null, 2));
      assert.ok(a.reason.includes(want), a.reason);
      assert.ok(a.reason.includes("0.29.6"), `the qwen version: ${a.reason}`);
      assert.ok(a.reason.includes(path.join(dir, "qwen")), `the qwen binary: ${a.reason}`);
      assert.equal(a.reason.trimEnd().endsWith(":"), false, a.reason);
    }
  });

  // #1467: Qwen Code 0.21.15..0.29.6 keep a link whose source dir is gone (an npm global dir of an old Node version):
  // <HOME>/.qwen/extensions/context-mode/.qwen-extension-install.json { source: <gone>, type: "link" }. Then `extensions
  // list` says "No extensions installed.", `extensions link` exits 1 with 'Extension "context-mode" is installed.' and
  // `extensions uninstall context-mode` exits 1 with "Extension not found.". Setup and doctor name the missing source and
  // give the steps that clear it with qwen's own commands (a qwen-extension.json back at the source, then uninstall).
  test("[#1467] setup and doctor: a qwen link to a source dir that is gone names that dir and the qwen steps that clear it", { skip: process.platform === "win32" && "fake agent binaries are sh scripts" }, async (t) => {
    const s = sandbox(t);
    const gone = path.join(s.root, "node-22", "lib", "node_modules", "context-mode");
    put(path.join(s.home, ".qwen", "extensions", "context-mode", ".qwen-extension-install.json"), JSON.stringify({ source: gone, type: "link" }, null, 2));
    fakeBin(s.root, "qwen", `if [ "$1" = "--version" ]; then echo "0.29.6"; exit 0; fi
case "$1 $2" in
  "extensions list") echo "No extensions installed." ;;
  "extensions link") read a; echo 'Extension "context-mode" is installed.' >&2; exit 1 ;;
  "extensions uninstall") echo "Extension not found." >&2; exit 1 ;;
esac
exit 0`);
    const res = await runSetup({ home: s.home, pkgDir: s.pkgDir, env: s.env, agents: ["qwen"], runId: "r" });
    const a = res.agents[0];
    assert.equal(a.status, "FAIL", JSON.stringify(a, null, 2));
    assert.ok(a.reason.includes(gone), `the missing link source: ${a.reason}`);
    assert.ok(a.fix?.includes("qwen extensions uninstall context-mode"), `qwen's own uninstall step: ${a.fix}`);
    assert.ok(a.fix?.includes(path.join(gone, "qwen-extension.json")), `the manifest qwen needs back at the source: ${a.fix}`);
    const doc = await runDoctor({ home: s.home, pkgDir: s.pkgDir, env: s.env, agents: ["qwen"] });
    assert.ok(doc.agents[0].reason?.includes(gone), `doctor names the missing link source: ${JSON.stringify(doc.agents[0], null, 2)}`);
  });

  // #1467: OMP checks its own Bun runtime first: "error: Bun runtime must be >= 1.4.4 (found v1.3.12). Please upgrade:
  // bun upgrade" on stderr, exit 1. That is a host requirement with the host's own fix, so setup and doctor report
  // SKIPPED with "run bun upgrade" first (D-SETUP-HOST-BROKEN-1), write nothing, and the run does not fail on it. Both
  // shapes for setup: every omp command stops on the check (OMP 19.4.9 on Bun 1.3.12: plugin list, --version and plugin
  // install all do), or only the install step does. Doctor runs no install, so it reads the host's line from the list.
  test("[#1467] setup and doctor: OMP on an old Bun is SKIPPED with run bun upgrade and the host's line, nothing written (D-SETUP-HOST-BROKEN-1)", { skip: process.platform === "win32" && "fake agent binaries are sh scripts" }, async (t) => {
    const BUN = "error: Bun runtime must be >= 1.4.4 (found v1.3.12). Please upgrade: bun upgrade";
    for (const list of [`echo "${BUN}" >&2; exit 1`, ":"]) {
      const s = sandbox(t);
      const log = path.join(s.root, "omp.log");
      fakeBin(s.root, "omp", `echo "$@" >> "${log}"
case "$1 $2" in
  "plugin list") ${list} ;;
  *) echo "${BUN}" >&2; exit 1 ;;
esac
exit 0`);
      const res = await runSetup({ home: s.home, pkgDir: s.pkgDir, env: s.env, agents: ["omp"], runId: "r" });
      const a = res.agents[0];
      assert.equal(a.status, "SKIPPED", JSON.stringify(a, null, 2));
      assert.equal(a.rolledBack, undefined);
      assert.ok(a.reason.includes("run bun upgrade"), a.reason);
      assert.ok(a.reason.includes("Bun runtime must be >= 1.4.4 (found v1.3.12)"), a.reason);
      assert.equal(res.exitCode, 0);
      assert.equal(existsSync(path.join(s.home, ".omp")), false, "nothing written for a host that cannot start");
      if (list === ":") continue;
      const doc = await runDoctor({ home: s.home, pkgDir: s.pkgDir, env: s.env, agents: ["omp"] });
      assert.equal(doc.agents[0].status, "SKIPPED", JSON.stringify(doc.agents[0], null, 2));
      assert.ok(doc.agents[0].reason.includes("run bun upgrade"), doc.agents[0].reason);
    }
  });

  // #1678 (win32-x64, 2.2.26): omp.cmd of a source checkout runs `bun --cwd=<checkout> ...` and the checkout is gone. Bun prints
  // the line below and exits 1 before OMP runs (reporter's Bun, and Bun 1.5.0 live here), so no omp command can work.
  test("[#1678] setup and doctor: an OMP launcher whose folder is gone is SKIPPED with Bun's line, nothing written (D-SETUP-HOST-BROKEN-1)", { skip: process.platform === "win32" && "fake agent binaries are sh scripts" }, async (t) => {
    for (const line of ['ENOENT: Could not change directory to "d:\\\\oh-my-pi"', 'ENOENT: No such file or directory: Could not change directory to "/src/oh-my-pi" (chdir)']) {
      const s = sandbox(t);
      fakeBin(s.root, "omp", `cat >&2 <<'EOF'\n${line}\nEOF\nexit 1`);
      const at = { home: s.home, pkgDir: s.pkgDir, env: s.env, agents: ["omp"] };
      const res = await runSetup({ ...at, runId: "r" });
      const a = res.agents[0];
      assert.deepEqual([a.status, a.rolledBack, res.exitCode], ["SKIPPED", undefined, 0], JSON.stringify(a, null, 2));
      assert.ok(a.reason.includes(line) && a.reason.includes("npm install -g @oh-my-pi/pi-coding-agent"), a.reason);
      assert.equal(existsSync(path.join(s.home, ".omp")), false, "nothing written for a host that cannot start");
      const doc = await runDoctor(at);
      assert.equal(doc.agents[0].status, "SKIPPED", JSON.stringify(doc.agents[0], null, 2));
    }
  });

  // #1535 (qwen 1.0.0-preview.2, win32-x64, 2.2.20, fingerprint de0a04974b61): setup said "qwen FAIL (rolled back) | qwen
  // extensions link <pkg> exited 1: Main model "qfmodel" of provider "qoder" not found in its catalog. ... Run /auth to
  // sign in again, or /model to choose another model.", and its fix line was setup again (a loop). qwen's harness checks its
  // own model settings before the command runs (ModelNotAvailableError, QwenLM/qwen-code packages/harness/core/src/provider/
  // impl/modelProviderManager.ts) and names its own fix. That is a host requirement with the host's own fix, so setup and
  // doctor report SKIPPED with that fix first and the host's line (D-SETUP-HOST-BROKEN-1, as D-1467-OMP-BUN-1), and write
  // nothing. Both shapes: every qwen command stops on the check, or only `extensions link` does (the reporter's run).
  test("[#1535] setup and doctor: a qwen whose model is not in its catalog is SKIPPED with qwen's own /model fix and its line, nothing written (D-SETUP-HOST-BROKEN-1)", SKIP_SH_1413, async (t) => {
    const CATALOG = 'Main model "qfmodel" of provider "qoder" not found in its catalog. Current settings: security.auth.selectedType="qoder-oauth", model.name="qfmodel". Run /auth to sign in again, or /model to choose another model.';
    const crash = (s) => { const f = path.join(s.root, "qwen.catalog"); writeFileSync(f, CATALOG + "\n"); return `cat "${f}" >&2; exit 1`; };
    for (const list of ["crash", "empty"]) {
      const s = sandbox(t);
      const log = path.join(s.root, "qwen.log");
      const stop = crash(s);
      for (const f of ["qwen-extension.json", path.join("hooks", "qwen.json")]) put(path.join(s.pkgDir, f), readFileSync(path.join(import.meta.dirname, "..", f), "utf8"));
      fakeBin(s.root, "qwen", `echo "$@" >> "${log}"
case "$1 $2" in
  "--version ") echo "1.0.0-preview.2" ;;
  "extensions list") ${list === "crash" ? stop : 'echo "No extensions installed."'} ;;
  *) ${stop} ;;
esac
exit 0`);
      const res = await runSetup({ home: s.home, pkgDir: s.pkgDir, env: s.env, agents: ["qwen"], runId: "r" });
      const a = res.agents[0];
      assert.equal(a.status, "SKIPPED", `${list}: ${JSON.stringify(a, null, 2)}`);
      assert.equal(a.rolledBack, undefined, JSON.stringify(a, null, 2));
      assert.ok(a.reason.startsWith("qwen needs a model from its catalog: run qwen, then /model"), a.reason);
      assert.ok(a.reason.includes('Main model "qfmodel" of provider "qoder" not found in its catalog'), `the reason holds qwen's own line: ${a.reason}`);
      assert.equal(a.fix, undefined, `no setup fix line, setup again would loop: ${a.fix}`);
      assert.equal(res.exitCode, 0);
      assert.equal(existsSync(path.join(s.home, ".qwen", "extensions", "context-mode")), false, "nothing written for a host that stops on its own settings");
      if (list === "empty") continue;
      const doc = await runDoctor({ home: s.home, pkgDir: s.pkgDir, env: s.env, agents: ["qwen"] });
      assert.equal(doc.agents[0].status, "SKIPPED", JSON.stringify(doc.agents[0], null, 2));
      assert.ok(doc.agents[0].reason.startsWith("qwen needs a model from its catalog: run qwen, then /model"), doc.agents[0].reason);
    }
  });

  // #1565 (qwen 1.0.0-preview.1, linux-x64, 2.2.22, fingerprint f1c9b06dcce2): setup said "qwen FAIL (rolled back) | qwen
  // extensions link <pkg> exited 1: Model 'qmodel_latest' is disabled." and its fix line was setup again (a loop). The same
  // model check as #1535, its other refusal: qwen's model selection throws when the selected model has enabled: false
  // (QwenLM/qwen-code v1.0.0-preview.1 packages/core/src/provider/impl/modelProviderManager.ts selectBase, ModelNotFoundError
  // 403). qwen's own state with qwen's own fix (/model), so SKIPPED with that fix and qwen's line, nothing written.
  test("[#1565] setup and doctor: a qwen whose selected model is disabled is SKIPPED with qwen's own /model fix and its line, nothing written (D-SETUP-HOST-BROKEN-1)", SKIP_SH_1413, async (t) => {
    const DISABLED = "Model 'qmodel_latest' is disabled.";
    for (const list of ["crash", "empty"]) {
      const s = sandbox(t);
      const f = path.join(s.root, "qwen.disabled");
      writeFileSync(f, DISABLED + "\n");
      const stop = `cat "${f}" >&2; exit 1`;
      for (const g of ["qwen-extension.json", path.join("hooks", "qwen.json")]) put(path.join(s.pkgDir, g), readFileSync(path.join(import.meta.dirname, "..", g), "utf8"));
      fakeBin(s.root, "qwen", `case "$1 $2" in
  "--version ") echo "1.0.0-preview.1" ;;
  "extensions list") ${list === "crash" ? stop : 'echo "No extensions installed."'} ;;
  *) ${stop} ;;
esac
exit 0`);
      const res = await runSetup({ home: s.home, pkgDir: s.pkgDir, env: s.env, agents: ["qwen"], runId: "r" });
      const a = res.agents[0];
      assert.equal(a.status, "SKIPPED", `${list}: ${JSON.stringify(a, null, 2)}`);
      assert.equal(a.rolledBack, undefined, JSON.stringify(a, null, 2));
      assert.ok(a.reason.startsWith("qwen's model is disabled: run qwen, then /model"), a.reason);
      assert.ok(a.reason.includes(DISABLED), `the reason holds qwen's own line: ${a.reason}`);
      assert.equal(a.fix, undefined, `no setup fix line, setup again would loop: ${a.fix}`);
      assert.equal(res.exitCode, 0);
      assert.equal(existsSync(path.join(s.home, ".qwen", "extensions", "context-mode")), false, "nothing written for a host that stops on its own settings");
      if (list === "empty") continue;
      const doc = await runDoctor({ home: s.home, pkgDir: s.pkgDir, env: s.env, agents: ["qwen"] });
      assert.equal(doc.agents[0].status, "SKIPPED", JSON.stringify(doc.agents[0], null, 2));
      assert.ok(doc.agents[0].reason.startsWith("qwen's model is disabled: run qwen, then /model"), doc.agents[0].reason);
    }
  });

  // #1551 (codex, linux-x64, 2.2.21, fingerprint f8de2c65a44f): setup said "codex FAIL (rolled back) | list: codex mcp get
  // context-mode --json does not find context-mode: Error: failed to load bootstrap configuration Caused by: model_providers
  // contains reserved built-in provider IDs: `openai`. ... Rename your custom provider (for example, `openai-custom`).", and
  // its fix line was setup again (a loop). Real @openai/codex 0.178.0 in a temp HOME with [model_providers.openai] in
  // config.toml: --version exits 0; mcp get, mcp list and mcp add print the text below and exit 1. codex reads its own
  // config.toml before any command and names the setting, so setup and doctor report SKIPPED with codex's own cause line
  // (D-SETUP-HOST-BROKEN-1, as #1535) and write nothing.
  test("[#1551] setup and doctor: a codex that cannot load its own config.toml is SKIPPED with codex's cause line, nothing written (D-SETUP-HOST-BROKEN-1)", SKIP_SH_1413, async (t) => {
    const BOOT = ["Error: failed to load bootstrap configuration", "", "Caused by:",
      "    model_providers contains reserved built-in provider IDs: `openai`. Built-in providers cannot be overridden. Rename your custom provider (for example, `openai-custom`).",
      "    in `model_providers`"].join("\n");
    const s = sandbox(t);
    const f = path.join(s.root, "codex.boot");
    writeFileSync(f, BOOT + "\n");
    fakeBin(s.root, "codex", `case "$1" in
  --version) echo "codex-cli 0.178.0" ;;
  *) cat "${f}" >&2; exit 1 ;;
esac
exit 0`);
    const res = await runSetup({ home: s.home, pkgDir: s.pkgDir, env: s.env, agents: ["codex"], runId: "r" });
    const a = res.agents[0];
    assert.equal(a.status, "SKIPPED", JSON.stringify(a, null, 2));
    assert.equal(a.rolledBack, undefined, JSON.stringify(a, null, 2));
    assert.ok(a.reason.startsWith("codex cannot load its config.toml: fix the setting codex names"), a.reason);
    assert.ok(a.reason.includes("model_providers contains reserved built-in provider IDs: `openai`"), `the reason holds codex's own cause line: ${a.reason}`);
    assert.equal(a.fix, undefined, `no setup fix line, setup again would loop: ${a.fix}`);
    assert.equal(res.exitCode, 0);
    assert.equal(existsSync(path.join(s.home, ".codex", "config.toml")), false, "nothing written for a host that stops on its own config");
    const doc = await runDoctor({ home: s.home, pkgDir: s.pkgDir, env: s.env, agents: ["codex"] });
    assert.equal(doc.agents[0].status, "SKIPPED", JSON.stringify(doc.agents[0], null, 2));
    assert.ok(doc.agents[0].reason.startsWith("codex cannot load its config.toml: fix the setting codex names"), doc.agents[0].reason);
  });

  // #1557 (opencode, win32-x64, 2.2.21, fingerprint 5d828cb4d20a): "opencode FAIL (rolled back) | list: opencode --version
  // printed no version: This version of ~\\AppData\\Roaming\\npm\\node_modules\\opencode-ai\\bin\\opencode.exe is not compatible with
  // the version of Windows you're running. ...". That is Windows' own text for an exe it cannot run (ERROR_EXE_MACHINE_TYPE_
  // MISMATCH): the OpenCode binary itself does not start, so no opencode command works. SKIPPED with the reinstall of the
  // package the path names (opencode-ai is 1.19, @opencode/cli is 2.x), the host's line, nothing written.
  const WIN_NOT_COMPATIBLE = (exe) => `This version of ${exe} is not compatible with the version of Windows you're running. Check your computer's system information and then contact the software publisher.`;
  for (const [pkg, fix] of [["opencode-ai", "npm install -g opencode-ai@latest"], ["@opencode\\cli", "npm install -g @opencode/cli@latest"]]) {
    test(`[#1557] setup and doctor: an opencode whose ${pkg} exe Windows cannot run is SKIPPED with ${fix} and Windows' line, nothing written (D-SETUP-HOST-BROKEN-1)`, SKIP_SH_1413, async (t) => {
      const s = sandbox(t);
      const exe = `C:\\Users\\u\\AppData\\Roaming\\npm\\node_modules\\${pkg}\\bin\\opencode.exe`;
      const f = path.join(s.root, "opencode.win");
      writeFileSync(f, WIN_NOT_COMPATIBLE(exe) + "\n");
      fakeBin(s.root, "opencode", `cat "${f}"; exit 1`);
      const res = await runSetup({ home: s.home, pkgDir: s.pkgDir, env: s.env, agents: ["opencode"], runId: "r" });
      const a = res.agents[0];
      assert.equal(a.status, "SKIPPED", JSON.stringify(a, null, 2));
      assert.equal(a.rolledBack, undefined, JSON.stringify(a, null, 2));
      assert.ok(a.reason.startsWith(`host broken: run ${fix} (`), a.reason);
      assert.ok(a.reason.includes("is not compatible with the version of Windows"), `the reason holds Windows' own line: ${a.reason}`);
      assert.equal(a.fix, undefined, `no setup fix line, setup again would loop: ${a.fix}`);
      assert.equal(res.exitCode, 0);
      assert.equal(existsSync(path.join(s.home, ".config", "opencode", "opencode.json")), false, "nothing written for a host that cannot start");
      const doc = await runDoctor({ home: s.home, pkgDir: s.pkgDir, env: s.env, agents: ["opencode"] });
      assert.equal(doc.agents[0].status, "SKIPPED", JSON.stringify(doc.agents[0], null, 2));
      assert.ok(doc.agents[0].reason.startsWith(`host broken: run ${fix} (`), doc.agents[0].reason);
    });
  }

  // #1609 (opencode, win32-x64, 2.2.22, fingerprint 88df6902aa5c): "opencode FAIL (rolled back) | list: opencode --version
  // printed no version: error: could not find bin metadata file". That is Bun's Windows bin shim (bun_shim_impl): a host
  // that `bun add -g` installed runs through ~/.bun/bin/<name>.exe, which reads <name>.bunx next to it; with that file gone
  // or torn no host command runs, so setup again cannot help. SKIPPED with Bun's own reinstall of the host, the shim's line,
  // nothing written. Text as bun_shim_impl.rs prints it (FailReason ShimNotFound, CouldNotReadShim, InvalidShimBounds).
  const BUN_SHIM = (reason) => [`error: ${reason}`, "", "Bun failed to remap this bin to its proper location within node_modules.",
    "This is an indication of a corrupted node_modules directory.", "", "Please run 'bun install --force' in the project root and try",
    "it again. If this message persists, please open an issue:", "https://github.com/oven-sh/bun/issues", ""].join("\r\n");
  for (const [agent, bin, fix, reason, file] of [
    ["opencode", "opencode", "bun add -g opencode-ai@latest", "could not find bin metadata file", path.join(".config", "opencode", "opencode.json")],
    ["opencode", "opencode", "bun add -g opencode-ai@latest", "bin metadata is corrupt (bounds)", path.join(".config", "opencode", "opencode.json")],
    ["codex", "codex", "bun add -g @openai/codex@latest", "could not read bin metadata", path.join(".codex", "config.toml")],
  ]) {
    test(`[#1609] D-1609-BUN-SHIM-1: setup and doctor: a ${bin} whose Bun bin shim says "${reason}" is SKIPPED with ${fix}, nothing written`, SKIP_SH_1413, async (t) => {
      const s = sandbox(t);
      const f = path.join(s.root, `${bin}.shim`);
      writeFileSync(f, BUN_SHIM(reason));
      fakeBin(s.root, bin, `cat "${f}" >&2; exit 1`);
      const res = await runSetup({ home: s.home, pkgDir: s.pkgDir, env: s.env, agents: [agent], runId: "r" });
      const a = res.agents[0];
      assert.equal(a.status, "SKIPPED", JSON.stringify(a, null, 2));
      assert.equal(a.rolledBack, undefined, JSON.stringify(a, null, 2));
      assert.equal(a.reason, `host broken: run ${fix} (error: ${reason})`);
      assert.equal(a.fix, undefined, `no setup fix line, setup again would loop: ${a.fix}`);
      assert.equal(res.exitCode, 0);
      assert.equal(existsSync(path.join(s.home, file)), false, "nothing written for a host that cannot start");
      const doc = await runDoctor({ home: s.home, pkgDir: s.pkgDir, env: s.env, agents: [agent] });
      assert.equal(doc.agents[0].status, "SKIPPED", JSON.stringify(doc.agents[0], null, 2));
      assert.equal(doc.agents[0].reason, `host broken: run ${fix} (error: ${reason})`);
    });
  }

  // #1475 (Windows, node 24.20.0, @openai/codex 0.175.0, @google/gemini-cli 0.73.0): setup said "codex FAIL list: codex
  // mcp get context-mode --json does not find context-mode: file:///C:/.../codex.js:108 throw new Error( ^ (rolled back)"
  // and "gemini FAIL gemini extensions link <pkg> --consent exited 1: node:internal/modules/cjs/loader:1568 ...", each
  // with "Fix: context-mode setup --agents <id>" (a loop). Neither host could start: codex's npm launcher throws when its
  // platform package is gone (bin/codex.js l.108), and npm's gemini shim runs a bundle/gemini.js that is gone. Node prints
  // the file:line, the source line and "^" before the cause, so the first 3 lines hold no cause. That is a broken host
  // install with the host's own fix (D-SETUP-HOST-BROKEN-1): SKIPPED with the native npm install line and the host's line,
  // nothing left on disk, the run does not fail on it, and doctor says the same. Text as the windows-latest repro printed it.
  const CODEX_NO_PLATFORM = (eol) => ["file:///C:/npm/prefix/node_modules/@openai/codex/bin/codex.js:108", "  throw new Error(", "        ^", "",
    "Error: Missing optional dependency @openai/codex-win32-x64. Reinstall Codex: npm install -g @openai/codex@latest",
    "    at findCodexExecutable (file:///C:/npm/prefix/node_modules/@openai/codex/bin/codex.js:108:9)",
    "    at file:///C:/npm/prefix/node_modules/@openai/codex/bin/codex.js:113:20", "", "Node.js v24.20.0"].join(eol);
  const GEMINI_NO_BUNDLE = (eol, file) => ["node:internal/modules/cjs/loader:1568", "  throw err;", "  ^", "",
    `Error: Cannot find module '${file}'`, "    at Module._resolveFilename (node:internal/modules/cjs/loader:1564:15)",
    "    at Module._load (node:internal/modules/cjs/loader:1341:5)", "    at node:internal/main/run_main_module:33:47 {",
    "  code: 'MODULE_NOT_FOUND',", "  requireStack: []", "}", "", "Node.js v24.20.0"].join(eol);
  const crashBin = (s, name, log, text) => {
    const file = path.join(s.root, `${name}.crash`);
    writeFileSync(file, text + "\n");
    fakeBin(s.root, name, `echo "$@" >> "${log}"\ncat "${file}" >&2\nexit 1`);
  };
  for (const [eol, variant] of [["\n", "LF"], ["\r\n", "CRLF"]]) {
    test(`[#1475] setup and doctor: a codex whose launcher has no platform package is SKIPPED with npm install -g @openai/codex@latest and codex's own line, nothing left on disk (${variant}; D-SETUP-HOST-BROKEN-1)`, SKIP_SH_1413, async (t) => {
      const s = sandbox(t);
      const log = path.join(s.root, "codex.log");
      crashBin(s, "codex", log, CODEX_NO_PLATFORM(eol));
      const res = await runSetup({ home: s.home, pkgDir: s.pkgDir, env: s.env, agents: ["codex"], runId: "r" });
      const a = res.agents[0];
      assert.equal(a.status, "SKIPPED", JSON.stringify(a, null, 2));
      assert.ok(a.reason.startsWith("host broken: run npm install -g @openai/codex@latest"), a.reason);
      assert.ok(a.reason.includes("Missing optional dependency @openai/codex-win32-x64"), `the reason holds codex's own cause line: ${a.reason}`);
      assert.equal(a.reason.includes("does not find context-mode"), false, `codex never ran, so it found nothing: ${a.reason}`);
      assert.equal(a.fix, undefined, `no setup fix line for a host that cannot start: ${a.fix}`);
      assert.equal(res.exitCode, 0);
      assert.equal(existsSync(path.join(s.home, ".codex", "config.toml")), false, "no codex entry left for a host that cannot start");
      const doc = await runDoctor({ home: s.home, pkgDir: s.pkgDir, env: s.env, agents: ["codex"] });
      assert.equal(doc.agents[0].status, "SKIPPED", JSON.stringify(doc.agents[0], null, 2));
      assert.ok(doc.agents[0].reason.startsWith("host broken: run npm install -g @openai/codex@latest"), doc.agents[0].reason);
    });
  }

  const GEMINI_BUNDLES = [["Windows npm prefix, CRLF", "\r\n", "C:\\npm\\prefix\\node_modules\\@google\\gemini-cli\\bundle\\gemini.js"], ["POSIX npm prefix, LF", "\n", "/usr/local/lib/node_modules/@google/gemini-cli/bundle/gemini.js"]];
  for (const [variant, eol, file] of GEMINI_BUNDLES) {
    test(`[#1475] setup and doctor: a gemini whose npm shim runs a bundle/gemini.js that is gone is SKIPPED with npm install -g @google/gemini-cli@latest and gemini's own line, no link (${variant}; D-SETUP-HOST-BROKEN-1)`, SKIP_SH_1413, async (t) => {
      const s = sandbox(t);
      const log = path.join(s.root, "gemini.log");
      crashBin(s, "gemini", log, GEMINI_NO_BUNDLE(eol, file));
      const res = await runSetup({ home: s.home, pkgDir: s.pkgDir, env: s.env, agents: ["gemini"], runId: "r" });
      const a = res.agents[0];
      assert.equal(a.status, "SKIPPED", JSON.stringify(a, null, 2));
      assert.equal(a.rolledBack, undefined, JSON.stringify(a, null, 2));
      assert.ok(a.reason.startsWith("host broken: run npm install -g @google/gemini-cli@latest"), a.reason);
      assert.ok(a.reason.includes(`Cannot find module '${file}'`), `the reason holds gemini's own cause line: ${a.reason}`);
      assert.equal(res.exitCode, 0);
      assert.equal(readFileSync(log, "utf8").includes("extensions link"), false, `no link for a host that cannot start: ${readFileSync(log, "utf8")}`);
      assert.equal(existsSync(path.join(s.home, ".gemini")), false, "nothing written for a host that cannot start");
      const doc = await runDoctor({ home: s.home, pkgDir: s.pkgDir, env: s.env, agents: ["gemini"] });
      assert.equal(doc.agents[0].status, "SKIPPED", JSON.stringify(doc.agents[0], null, 2));
      assert.ok(doc.agents[0].reason.startsWith("host broken: run npm install -g @google/gemini-cli@latest"), doc.agents[0].reason);
    });
  }

  // #1496 (codex 2.2.17, win32, node 26.15.0): setup said "codex FAIL list: codex mcp get context-mode --json does not find
  // context-mode: node:internal/modules/cjs/loader:1607 throw err; ^ (rolled back)" and doctor then said "not set up" (a
  // loop). npm's codex.cmd shim runs node on @openai/codex/bin/codex.js, and that file is gone: Node stops with
  // MODULE_NOT_FOUND before codex runs. #1492 (qwen 2.2.16, win32): the same CJS stop for @qwen-code/qwen-code/dist/index.js
  // at `qwen extensions link`. #1488 (gemini 2.2.14, linux): a Bun global gemini whose ESM bundle imports a package that is
  // not installed: Node says "Cannot find package 'get-ripgrep'" (ERR_MODULE_NOT_FOUND), not "Cannot find module". Each host
  // cannot start, so setup and doctor say SKIPPED with the host's own native reinstall line (D-SETUP-HOST-BROKEN-1).
  // Text as the reporters' setup reports printed it, paths with the user's home.
  const CJS_NO_ENTRY = (eol, file, v) => ["node:internal/modules/cjs/loader:1607", "  throw err;", "  ^", "",
    `Error: Cannot find module '${file}'`, "    at Module._resolveFilename (node:internal/modules/cjs/loader:1603:15)",
    "    at wrapResolveFilename (node:internal/modules/cjs/loader:1145:27)", "    at Module._load (node:internal/modules/cjs/loader:1370:5)",
    "    at node:internal/main/run_main_module:33:47 {", "  code: 'MODULE_NOT_FOUND',", "  requireStack: []", "}", "", `Node.js ${v}`].join(eol);
  const ESM_NO_PACKAGE = (eol, from) => ["node:internal/modules/package_json_reader:343",
    "  throw new ERR_MODULE_NOT_FOUND(packageName, fileURLToPath(base), null);", "        ^", "",
    `Error [ERR_MODULE_NOT_FOUND]: Cannot find package 'get-ripgrep' imported from ${from}`,
    "    at Object.getPackageJSONURL (node:internal/modules/package_json_reader:343:9)", "    at packageResolve (node:internal/modules/esm/resolve:751:25)",
    "    at ModuleJob.syncLink (node:internal/modules/esm/module_job:277:33) {", "  code: 'ERR_MODULE_NOT_FOUND'", "}", "", "Node.js v26.13.1"].join(eol);
  // #1522 (codex 2.2.20, darwin-arm64): setup said "codex FAIL list: codex mcp get context-mode --json does not find
  // context-mode: Error: spawn .../@openai/codex-darwin-arm64/vendor/aarch64-apple-darwin/codex/codex ENOENT" (rolled
  // back). The @openai/codex launchers before the "Missing optional dependency" check (0.130.0 here) spawn
  // vendor/<triple>/codex/codex without a look first; with the binary gone, Node's spawn fails and the launcher prints the
  // error object to stderr and exits 1. Codex never ran. Text as @openai/codex 0.130.0 bin/codex.js printed it on node
  // v26.8.1 in a temp prefix with an empty vendor dir, path as the reporter's Homebrew prefix.
  const SPAWN_NO_BINARY = (eol, file) => [`Error: spawn ${file} ENOENT`, "    at ChildProcess._handle.onexit (node:internal/child_process:286:19)",
    "    at onErrorNT (node:internal/child_process:524:16)", "    at process.processTicksAndRejections (node:internal/process/task_queues:90:21) {",
    "  errno: -2,", "  code: 'ENOENT',", `  syscall: 'spawn ${file}',`, `  path: '${file}',`, "  spawnargs: [ 'mcp', 'get', 'context-mode', '--json' ]", "}"].join(eol);
  const CODEX_DARWIN_BIN = "/opt/homebrew/lib/node_modules/@openai/codex/node_modules/@openai/codex-darwin-arm64/vendor/aarch64-apple-darwin/codex/codex";
  /** A host launcher that Node stops before the host runs, in its own dir (dir: path parts under the sandbox root). */
  const crashAt = (s, dir, name, log, text) => {
    const d = path.join(s.root, ...dir);
    mkdirSync(d, { recursive: true });
    const crash = path.join(s.root, `${name}.crash`);
    writeFileSync(crash, text + "\n");
    writeFileSync(path.join(d, name), `#!/bin/sh\necho "$@" >> "${log}"\ncat "${crash}" >&2\nexit 1\n`);
    chmodSync(path.join(d, name), 0o755);
    return { ...s.env, PATH: [d, s.env.PATH].join(path.delimiter) };
  };
  // #1622 D-1622-HOST-BROKEN-CLAUDE-PI-1: claude and pi launch through npm like codex/qwen/gemini. @anthropic-ai/claude-code
  // 2.x ships bin/claude.exe as a placeholder that its postinstall (install.cjs) replaces with the native binary; with the
  // script skipped (npm 12 skips install scripts) the placeholder prints the text below to stderr and exits 126, its own
  // fix line names --allow-scripts. pi 1.x runs node on dist/bundle/cli.js: a gone entry file is Node's CJS stop, a bundle
  // that imports a package that is gone the ESM one. Claude text as the 2.1.351 tarball's placeholder holds it.
  const CLAUDE_NO_NATIVE = (eol) => ["Error: claude native binary not installed.", "",
    "Claude Code's install script didn't run, or the binary wasn't downloaded.", "npm 12 and later skip install scripts by default. If your organization",
    "restricts install scripts, ask before you run these commands.", "", "For a global npm install, close Claude Code and reinstall the latest version:",
    "  npm i -g @anthropic-ai/claude-code --allow-scripts=@anthropic-ai/claude-code", ""].join(eol);
  const PI_JS = "C:\\Users\\u\\AppData\\Roaming\\npm\\node_modules\\@earendil-works\\pi-coding-agent\\dist\\bundle\\cli.js";
  const HOST_NO_START = [
    ["#1622", "pi", ["npm", "bin"], "\r\n", CJS_NO_ENTRY("\r\n", PI_JS, "v24.22.1"),
      "npm install -g @earendil-works/pi-coding-agent@latest", `Cannot find module '${PI_JS}'`, [".pi"]],
    ["#1622", "pi", ["home", ".bun", "bin"], "\n", ESM_NO_PACKAGE("\n", "/home/u/.bun/install/global/node_modules/@earendil-works/pi-coding-agent/dist/bundle/cli.js"),
      "bun add -g @earendil-works/pi-coding-agent@latest", "Cannot find package 'get-ripgrep'", [".pi"]],
    ["#1496", "codex", ["npm", "bin"], "\r\n", CJS_NO_ENTRY("\r\n", "C:\\Users\\u\\AppData\\Roaming\\npm\\node_modules\\@openai\\codex\\bin\\codex.js", "v26.15.0"),
      "npm install -g @openai/codex@latest", "Cannot find module 'C:\\Users\\u\\AppData\\Roaming\\npm\\node_modules\\@openai\\codex\\bin\\codex.js'", [".codex", "config.toml"]],
    ["#1492", "qwen", ["npm", "bin"], "\r\n", CJS_NO_ENTRY("\r\n", "C:\\Users\\u\\AppData\\Roaming\\npm\\node_modules\\@qwen-code\\qwen-code\\dist\\index.js", "v26.13.0"),
      "npm install -g @qwen-code/qwen-code@latest", "Cannot find module 'C:\\Users\\u\\AppData\\Roaming\\npm\\node_modules\\@qwen-code\\qwen-code\\dist\\index.js'", [".qwen"]],
    ["#1488", "gemini", ["npm", "bin"], "\n", ESM_NO_PACKAGE("\n", "/usr/local/lib/node_modules/@google/gemini-cli-core/dist/src/tools/ripGrep.js"),
      "npm install -g @google/gemini-cli@latest", "Cannot find package 'get-ripgrep'", [".gemini"]],
    ["#1488", "gemini", ["home", ".bun", "bin"], "\n", ESM_NO_PACKAGE("\n", "/home/u/.bun/install/global/node_modules/@google/gemini-cli-core/dist/src/tools/ripGrep.js"),
      "bun add -g @google/gemini-cli@latest", "Cannot find package 'get-ripgrep'", [".gemini"]],
    ["#1522", "codex", ["npm", "bin"], "\n", SPAWN_NO_BINARY("\n", CODEX_DARWIN_BIN),
      "npm install -g @openai/codex@latest", `Error: spawn ${CODEX_DARWIN_BIN} ENOENT`, [".codex", "config.toml"]],
  ];
  for (const [issue, id, dir, eol, text, fix, cause, written] of HOST_NO_START) {
    test(`[${issue}] setup and doctor: a ${id} that Node stops before it runs (${dir.join("/")}, ${cause.slice(0, 40)}) is SKIPPED with ${fix} and the host's own line, nothing written (D-SETUP-HOST-BROKEN-1)`, SKIP_SH_1413, async (t) => {
      const s = sandbox(t);
      const log = path.join(s.root, `${id}.log`);
      const env = crashAt(s, dir, id, log, text);
      const res = await runSetup({ home: s.home, pkgDir: s.pkgDir, env, agents: [id], runId: "r" });
      const a = res.agents[0];
      assert.equal(a.status, "SKIPPED", JSON.stringify(a, null, 2));
      assert.equal(a.rolledBack, undefined, JSON.stringify(a, null, 2));
      assert.ok(a.reason.startsWith(`host broken: run ${fix}`), a.reason);
      assert.ok(a.reason.includes(cause), `the reason holds the host's own cause line: ${a.reason}`);
      assert.equal(a.fix, undefined, `no setup fix line for a host that cannot start: ${a.fix}`);
      assert.equal(res.exitCode, 0);
      assert.equal(existsSync(path.join(s.home, ...written)), false, `nothing written for a host that cannot start: ${written.join("/")}`);
      const doc = await runDoctor({ home: s.home, pkgDir: s.pkgDir, env, agents: [id] });
      assert.equal(doc.agents[0].status, "SKIPPED", JSON.stringify(doc.agents[0], null, 2));
      assert.ok(doc.agents[0].reason.startsWith(`host broken: run ${fix}`), doc.agents[0].reason);
    });
  }

  for (const [eol, variant] of [["\n", "LF"], ["\r\n", "CRLF"]]) {
    test(`[#1622] D-1622-HOST-BROKEN-CLAUDE-PI-1: setup and doctor: a Claude Code whose bin/claude.exe is the npm placeholder (no native binary) is SKIPPED with its own reinstall line, nothing written (${variant})`, SKIP_SH_1413, async (t) => {
      const s = sandbox(t);
      const crash = path.join(s.root, "claude.crash");
      writeFileSync(crash, CLAUDE_NO_NATIVE(eol));
      const log = path.join(s.root, "claude.log");
      fakeClaude(s.root, s.bin, `echo "$@" >> "${log}"\ncat "${crash}" >&2\nexit 126`);
      const fix = "npm i -g @anthropic-ai/claude-code --allow-scripts=@anthropic-ai/claude-code";
      const res = await runSetup({ home: s.home, pkgDir: s.pkgDir, env: s.env, agents: ["claude-code"], runId: "r" });
      const a = res.agents[0];
      assert.equal(a.status, "SKIPPED", JSON.stringify(a, null, 2));
      assert.equal(a.rolledBack, undefined, JSON.stringify(a, null, 2));
      assert.equal(a.reason, `host broken: run ${fix} (Error: claude native binary not installed.)`);
      assert.equal(a.fix, undefined, `no setup fix line for a host that cannot start: ${a.fix}`);
      assert.equal(res.exitCode, 0);
      assert.equal(readFileSync(log, "utf8").includes("plugin install"), false, `no install for a host that cannot start: ${readFileSync(log, "utf8")}`);
      assert.equal(existsSync(path.join(s.home, ".claude")), false, "nothing written for a host that cannot start");
      const doc = await runDoctor({ home: s.home, pkgDir: s.pkgDir, env: s.env, agents: ["claude-code"] });
      assert.equal(doc.agents[0].status, "SKIPPED", JSON.stringify(doc.agents[0], null, 2));
      assert.equal(doc.agents[0].reason, `host broken: run ${fix} (Error: claude native binary not installed.)`);
    });
  }

  // D-COPILOT-PRIVATE-DIR-1 (#1432): Copilot CLI refuses a storage dir that group or others can write ("The storage
  // directory is writable by group or other users ..."), and makes ~/.copilot itself with mode 700. The VS Code hook file
  // and the shared skills dir live under ~/.copilot (ADR-0020), so setup makes that dir the same private way, under any
  // umask. A dir that is already open to group or others is named with its one fix, from its mode bits.
  test("setup: under umask 002 a vscode setup leaves ~/.copilot private (700), the mode Copilot CLI makes it with (D-COPILOT-PRIVATE-DIR-1, #1432)", { skip: process.platform === "win32" && "POSIX dir modes" }, async (t) => {
    const s = sandbox(t);
    const old = process.umask(0o002); // the Linux user-private-group default
    t.after(() => process.umask(old));
    const res = await runSetup({ home: s.home, pkgDir: s.pkgDir, env: s.env, agents: ["vscode"], runId: "u" });
    assert.equal(res.exitCode, 0, JSON.stringify(res.agents));
    const dir = path.join(s.home, ".copilot");
    assert.equal(existsSync(dir), true, "the vscode hook file sits under ~/.copilot");
    assert.equal((statSync(dir).mode & 0o777).toString(8), "700", "Copilot CLI refuses a group- or other-writable storage dir");
  });

  test("setup and doctor: a group-writable ~/.copilot is FAIL with the one fix chmod go-w <dir>, not setup again (D-COPILOT-PRIVATE-DIR-1, #1432)", { skip: process.platform === "win32" && "fake agent binaries are sh scripts" }, async (t) => {
    const s = sandbox(t);
    const dir = path.join(s.home, ".copilot");
    mkdirSync(dir, { recursive: true });
    chmodSync(dir, 0o775);
    // The host check of Copilot CLI 1.0.119: the storage dir (not HOME, not its subdirs) must not be group/other-writable.
    fakeBin(s.root, "copilot", `if [ -n "$(find "${dir}" -maxdepth 0 \\( -perm -020 -o -perm -002 \\))" ]; then
  echo "Error: The storage directory is writable by group or other users. Choose a private COPILOT_HOME, or review write permissions on a directory you own; preserve installation metadata." >&2
  exit 1
fi
exit 0`);
    const res = await runSetup({ home: s.home, pkgDir: s.pkgDir, env: s.env, agents: ["copilot-cli"], runId: "p" });
    const a = res.agents[0];
    assert.equal(a.status, "FAIL", JSON.stringify(a, null, 2));
    assert.equal(a.fix, `chmod go-w ${dir}`, JSON.stringify(a, null, 2));
    const doc = await runDoctor({ home: s.home, pkgDir: s.pkgDir, env: s.env, agents: ["copilot-cli"] });
    assert.equal(doc.agents[0].status, "FAIL", JSON.stringify(doc.agents[0], null, 2));
    assert.equal(doc.agents[0].fix, `chmod go-w ${dir}`, JSON.stringify(doc.agents[0], null, 2));
  });

  // D-US-1 (upgrade-sync): Claude Code runs a copy of the package under ~/.claude/plugins/cache/<mp>/context-mode/<version>
  // and records it in ~/.claude/plugins/installed_plugins.json. npm i -g does not refresh that copy.
  function installedPlugins(home, version) {
    return JSON.stringify({ version: 2, plugins: { "context-mode@context-mode": [{ scope: "user", installPath: path.join(home, ".claude", "plugins", "cache", "context-mode", "context-mode", version), version }] } });
  }

  test("[US] claude-code: a plugin copy older than the installed package is a doctor FAIL naming both versions; setup runs claude plugin update", { skip: process.platform === "win32" && "fake agent binaries are sh scripts" }, async (t) => {
    const s = sandbox(t);
    const log = path.join(s.root, "claude.log");
    const state = path.join(s.root, "claude.state");
    const want = path.join(s.root, "want.json"); // what the host writes on install/update: the package version it copied
    const ip = path.join(s.home, ".claude", "plugins", "installed_plugins.json");
    fakeClaude(s.root, s.bin, `echo "$@" >> "${log}"
case "$1 $2" in
  "plugin list") if [ -f "${state}" ]; then echo "context-mode@context-mode"; fi ;;
  "plugin install"|"plugin update") touch "${state}"; mkdir -p "${path.dirname(ip)}"; cp "${want}" "${ip}" ;;
esac
exit 0`);
    const opts = { home: s.home, pkgDir: s.pkgDir, env: s.env, agents: ["claude-code"] };
    writeFileSync(want, installedPlugins(s.home, "2.0.0"));
    const first = await runSetup({ ...opts, runId: "r1" });
    assert.equal(first.agents[0].status, "PASS", JSON.stringify(first.agents[0], null, 2));
    assert.equal((await runDoctor(opts)).agents[0].status, "PASS");
    // npm i -g context-mode@<newer>: the package moves on, the host copy does not.
    writeFileSync(path.join(s.pkgDir, "package.json"), JSON.stringify({ name: "context-mode", version: "2.0.1" }));
    const stale = await runDoctor(opts);
    assert.equal(stale.agents[0].status, "FAIL");
    assert.equal(stale.agents[0].reason, "copy: Claude Code runs context-mode 2.0.0, the installed package is 2.0.1; run claude plugin marketplace update context-mode && claude plugin update context-mode@context-mode");
    writeFileSync(want, installedPlugins(s.home, "2.0.1"));
    writeFileSync(log, "");
    const fixed = await runSetup({ ...opts, runId: "r2" });
    assert.equal(fixed.agents[0].status, "PASS", JSON.stringify(fixed.agents[0], null, 2));
    assert.ok(readFileSync(log, "utf8").includes("plugin update context-mode@context-mode"), readFileSync(log, "utf8"));
    assert.equal(readFileSync(log, "utf8").includes("plugin install"), false, "a listed plugin is updated, not installed again");
    assert.ok(fixed.agents[0].checks.find((c) => c.name === "copy").ok);
    assert.equal((await runDoctor(opts)).agents[0].status, "PASS");
    // A refresh is not an install: undo must not uninstall the plugin.
    const manifest = JSON.parse(readFileSync(path.join(s.home, ".context-mode", "backups", "r2", "manifest.json"), "utf8"));
    assert.equal(manifest.entries.some((e) => e.undo), false, JSON.stringify(manifest));
  });

  // #1338 (su69ar, macOS, 2.1.6): Claude Code ran inside an Orca profile, ~/Library/Application Support/orca/claude-profiles/<id>/home,
  // a HOME of its own. The 1.0.169 plugin was still installed there; setup rolled back with "run claude plugin update ...".
  // Now setup runs the host's own marketplace update and plugin update with that profile's HOME and CLAUDE_CONFIG_DIR, then re-checks.
  function orca(t) {
    const s = sandbox(t);
    const profile = path.join(s.root, "Library", "Application Support", "orca", "claude-profiles", "7f3a9c", "home");
    mkdirSync(profile, { recursive: true });
    return { ...s, profile, env: { ...s.env, HOME: profile, USERPROFILE: profile } };
  }

  test("[US] claude-code (#1338): an Orca profile with the 1.0.169 plugin is updated with the host's own commands in that profile, not rolled back", { skip: process.platform === "win32" && "fake agent binaries are sh scripts" }, async (t) => {
    const s = orca(t);
    const log = path.join(s.root, "claude.log");
    const ip = path.join(s.profile, ".claude", "plugins", "installed_plugins.json");
    put(ip, installedPlugins(s.profile, "1.0.169"));
    const want = path.join(s.root, "want.json");
    writeFileSync(want, installedPlugins(s.profile, "2.0.0"));
    fakeClaude(s.root, s.bin, `echo "HOME=$HOME $@" >> "${log}"
case "$1 $2" in
  "plugin list") echo "context-mode@context-mode" ;;
  "plugin update") cp "${want}" "${ip}" ;;
esac
exit 0`);
    const res = await runSetup({ home: s.profile, pkgDir: s.pkgDir, env: s.env, agents: ["claude-code"], runId: "r" });
    assert.equal(res.agents[0].status, "PASS", JSON.stringify(res.agents[0], null, 2));
    assert.equal(res.agents[0].rolledBack, undefined);
    const lines = readFileSync(log, "utf8").split("\n");
    const market = lines.findIndex((l) => l.endsWith("plugin marketplace update context-mode"));
    const update = lines.findIndex((l) => l.endsWith("plugin update context-mode@context-mode"));
    assert.ok(market >= 0 && update > market, "marketplace update runs before plugin update: " + lines.join("|"));
    assert.ok(lines[update].startsWith(`HOME=${s.profile} `), "the update runs with the profile HOME: " + lines[update]);
    assert.equal(JSON.parse(readFileSync(ip, "utf8")).plugins["context-mode@context-mode"][0].version, "2.0.0");
    assert.ok(res.agents[0].checks.find((c) => c.name === "copy").ok);
  });

  test("[US] claude-code (#1338): an update that cannot run ends in a WARN with the exact commands, never a rollback", { skip: process.platform === "win32" && "fake agent binaries are sh scripts" }, async (t) => {
    const s = orca(t);
    const ip = put(path.join(s.profile, ".claude", "plugins", "installed_plugins.json"), installedPlugins(s.profile, "1.0.169"));
    fakeClaude(s.root, s.bin, `case "$1 $2" in
  "plugin list") echo "context-mode@context-mode" ;;
  "plugin marketplace") echo "network down" >&2; exit 1 ;;
  "plugin update") echo "network down" >&2; exit 1 ;;
esac
exit 0`);
    const res = await runSetup({ home: s.profile, pkgDir: s.pkgDir, env: s.env, agents: ["claude-code"], runId: "r" });
    assert.equal(res.agents[0].status, "PASS", JSON.stringify(res.agents[0], null, 2));
    assert.equal(res.agents[0].rolledBack, undefined);
    const copy = res.agents[0].checks.find((c) => c.name === "copy");
    assert.equal(copy.warn, true);
    assert.match(copy.detail, /still runs context-mode 1\.0\.169, the installed package is 2\.0\.0/);
    assert.match(copy.detail, /network down/);
    assert.ok(copy.detail.endsWith("run claude plugin marketplace update context-mode && claude plugin update context-mode@context-mode"), copy.detail);
    assert.equal(JSON.parse(readFileSync(ip, "utf8")).plugins["context-mode@context-mode"][0].version, "1.0.169");
    // doctor tells the truth: the old copy is a FAIL with the same commands.
    const doc = await runDoctor({ home: s.profile, pkgDir: s.pkgDir, env: s.env, agents: ["claude-code"] });
    assert.equal(doc.agents[0].status, "FAIL");
    assert.match(doc.agents[0].reason, /^copy: Claude Code runs context-mode 1\.0\.169, the installed package is 2\.0\.0; run claude plugin marketplace update context-mode && claude plugin update context-mode@context-mode/);
  });

  test("[US] claude-code (#1338): a CLAUDE_CONFIG_DIR profile is read for the copy and named in the fix commands", { skip: process.platform === "win32" && "fake agent binaries are sh scripts" }, async (t) => {
    const s = sandbox(t);
    const cfg = path.join(s.root, "Library", "Application Support", "orca", "claude-profiles", "7f3a9c", "cfg dir");
    const ip = path.join(cfg, "plugins", "installed_plugins.json");
    put(ip, installedPlugins(s.home, "1.0.169"));
    fakeClaude(s.root, s.bin, `case "$1 $2" in
  "plugin list") echo "context-mode@context-mode" ;;
esac
exit 0`);
    const env = { ...s.env, CLAUDE_CONFIG_DIR: cfg };
    const doc = await runDoctor({ home: s.home, pkgDir: s.pkgDir, env, agents: ["claude-code"] });
    assert.equal(doc.agents[0].status, "FAIL");
    const q = `CLAUDE_CONFIG_DIR='${cfg}' `;
    assert.ok(doc.agents[0].reason.endsWith(`run ${q}claude plugin marketplace update context-mode && ${q}claude plugin update context-mode@context-mode`), doc.agents[0].reason);
  });

  // #1434 (D-US-1 order): the Claude Code plugin copy is 2.2.4 and the npm global package is 2.1.5. The plugin is the newer
  // side, so `claude plugin update` cannot help. Setup runs no plugin refresh; doctor gives a WARN that names the npm
  // package as the old side with npm's own update command, never a FAIL.
  test("[US] claude-code (#1434): a plugin copy newer than the installed package is a WARN naming npm's update, and setup runs no plugin update", { skip: process.platform === "win32" && "fake agent binaries are sh scripts" }, async (t) => {
    const s = sandbox(t);
    const log = path.join(s.root, "claude.log");
    put(path.join(s.home, ".claude", "plugins", "installed_plugins.json"), installedPlugins(s.home, "2.2.4"));
    writeFileSync(path.join(s.pkgDir, "package.json"), JSON.stringify({ name: "context-mode", version: "2.1.5" }));
    fakeClaude(s.root, s.bin, `echo "$@" >> "${log}"
case "$1 $2" in
  "plugin list") echo "context-mode@context-mode" ;;
esac
exit 0`);
    const opts = { home: s.home, pkgDir: s.pkgDir, env: s.env, agents: ["claude-code"] };
    const doc = await runDoctor(opts);
    assert.notEqual(doc.agents[0].status, "FAIL", JSON.stringify(doc.agents[0], null, 2));
    const copy = doc.agents[0].checks.find((c) => c.name === "copy");
    assert.ok(copy?.ok && copy.warn, JSON.stringify(copy));
    assert.match(copy.detail, /2\.2\.4/);
    assert.match(copy.detail, /2\.1\.5/);
    assert.ok(copy.detail.includes("npm install -g context-mode@"), copy.detail);
    assert.equal(copy.detail.includes("claude plugin update"), false, copy.detail);
    writeFileSync(log, "");
    const res = await runSetup({ ...opts, runId: "r" });
    assert.equal(res.agents[0].status, "PASS", JSON.stringify(res.agents[0], null, 2));
    assert.equal(res.agents[0].rolledBack, undefined);
    const calls = readFileSync(log, "utf8");
    assert.equal(calls.includes("plugin update"), false, calls);
    assert.equal(calls.includes("plugin marketplace update"), false, calls);
    const scopy = res.agents[0].checks.find((c) => c.name === "copy");
    assert.ok(scopy?.ok && scopy.warn && scopy.detail.includes("npm install -g context-mode@"), JSON.stringify(scopy));
  });

  // D-NI-CODEX-DOCTOR-1 (ADR-0023): `codex plugin add context-mode@context-mode` installs the npm package as a Codex plugin.
  // The plugin ships the MCP server, hooks (.codex-plugin) and skills (codex/skills); setup writes nothing under ~/.codex.
  // Live run (codex-cli 0.156.1, temp HOME): codex plugin list showed "installed, enabled", doctor said "not set up".
  // D-1322-LIST-SIZE-1: doctor reads `codex plugin list --json` (codex-rs/cli/src/plugin_cmd.rs JsonPluginListOutput).
  const SKIP_SH_EARLY = { skip: process.platform === "win32" && "fake agent binaries are sh scripts" };
  const codexEntry = (pluginId, enabled) => ({ pluginId, name: pluginId.split("@")[0], marketplaceName: pluginId.split("@")[1], version: "2.0.0",
    installed: true, enabled, source: { source: "local", path: "/x" }, installPolicy: "AVAILABLE", authPolicy: "ON_INSTALL" });
  const codexListJson = (installed) => JSON.stringify({ installed, available: [] }, null, 2);
  const CODEX_PLUGIN_FAKE = (status) => `case "$1 $2" in
  "plugin list") printf '%s\\n' '${codexListJson([codexEntry("context-mode@context-mode", status === "installed, enabled")])}' ;;
  "mcp list") echo "context-mode  node  ./server.mjs --agent codex  enabled" ;;
esac
exit 0`;

  test("[D-NI-CODEX-DOCTOR-1] doctor: a native codex plugin install passes with no ~/.codex setup files", { skip: process.platform === "win32" && "fake agent binaries are sh scripts" }, async (t) => {
    const s = sandbox(t);
    cpSync(path.join(import.meta.dirname, "..", "skills"), path.join(s.pkgDir, "codex", "skills"), { recursive: true });
    fakeBin(s.root, "codex", CODEX_PLUGIN_FAKE("installed, enabled"));
    const doc = await runDoctor({ home: s.home, pkgDir: s.pkgDir, env: s.env, agents: ["codex"] });
    assert.equal(doc.agents[0].status, "PASS", JSON.stringify(doc.agents[0], null, 2));
    const names = doc.agents[0].checks.filter((c) => c.ok).map((c) => c.name);
    for (const n of ["list", "mcp", "hook-registered", "hook-runs", "skills"]) assert.ok(names.includes(n), `${n}: ${JSON.stringify(doc.agents[0].checks)}`);
    assert.equal(existsSync(path.join(s.home, ".codex", "config.toml")), false, "doctor writes nothing");
  });

  test("[D-NI-CODEX-DOCTOR-1] doctor: a disabled codex plugin is still not set up", { skip: process.platform === "win32" && "fake agent binaries are sh scripts" }, async (t) => {
    const s = sandbox(t);
    cpSync(path.join(import.meta.dirname, "..", "skills"), path.join(s.pkgDir, "codex", "skills"), { recursive: true });
    fakeBin(s.root, "codex", CODEX_PLUGIN_FAKE("installed, disabled"));
    const doc = await runDoctor({ home: s.home, pkgDir: s.pkgDir, env: s.env, agents: ["codex"] });
    assert.equal(doc.agents[0].status, "FAIL");
    assert.equal(doc.agents[0].reason, "not set up, run context-mode setup");
  });

  // D-1322-LIST-SIZE-1 (#1322, codex 0.165.0): `codex plugin list` printed about 2.16 MB (every marketplace plugin); the
  // read stopped at 1 MiB (ENOBUFS), doctor took the plugin as absent and named the old data dir: "old context-mode entry".
  function codexBigList(s) {
    const rows = [codexEntry("context-mode@context-mode", true)];
    for (let i = 0; i < 7000; i++) rows.push(codexEntry(`other-${i}@market`, true));
    const list = put(path.join(s.root, "codex-list.json"), `${codexListJson(rows)}\n`);
    assert.ok(readFileSync(list).length > 2_000_000, "the fixture is over 1 MiB, as the reporter's 2.16 MB list");
    cpSync(path.join(import.meta.dirname, "..", "skills"), path.join(s.pkgDir, "codex", "skills"), { recursive: true });
    mkdirSync(path.join(s.home, ".codex", "context-mode"), { recursive: true }); // the reporter's old data dir
    return list;
  }

  test("[D-1322-LIST-SIZE-1] doctor: a codex plugin list over 1 MiB is read whole; the enabled plugin passes", SKIP_SH_EARLY, async (t) => {
    const s = sandbox(t);
    const list = codexBigList(s);
    fakeBin(s.root, "codex", `case "$1 $2" in
  "plugin list") cat "${list}" ;;
  "mcp list") echo "context-mode  node  ./server.mjs --agent codex  enabled" ;;
esac
exit 0`);
    const doc = await runDoctor({ home: s.home, pkgDir: s.pkgDir, env: s.env, agents: ["codex"] });
    assert.equal(doc.agents[0].status, "PASS", JSON.stringify({ ...doc.agents[0], checks: doc.agents[0].checks.filter((c) => !c.ok) }, null, 2));
    assert.ok(doc.agents[0].checks.find((c) => c.name === "list")?.ok);
  });

  test("[D-1322-LIST-SIZE-1] doctor: a codex plugin list that stops after it names the plugin reports the list command, not an old entry", SKIP_SH_EARLY, async (t) => {
    const s = sandbox(t);
    codexBigList(s);
    fakeBin(s.root, "codex", `printf '{"installed":[{"pluginId":"context-mode@context-mode","installed":true,"enabled":true},'
kill -9 $$`);
    const doc = await runDoctor({ home: s.home, pkgDir: s.pkgDir, env: s.env, agents: ["codex"] });
    const a = doc.agents[0];
    assert.equal(a.status, "FAIL", JSON.stringify(a, null, 2));
    assert.equal(a.reason, "codex plugin list --json --marketplace context-mode stopped before it finished (SIGKILL); it names context-mode@context-mode, run codex plugin list --json --marketplace context-mode in a terminal");
    assert.equal(existsSync(path.join(s.home, ".codex", "config.toml")), false, "doctor writes nothing");
  });

  // #1427 (D-1427-CODEX-PLUGIN-SCOPE-1): the unscoped `codex plugin list --json` waits on every marketplace and ran past the
  // 10 s budget. nativeState got ETIMEDOUT with no stdout, returned "no answer" and doctor fell back to the setup path: a
  // clean HOME said "not set up", the reporter's HOME (old setup entries) said PASS with no plugin hook-trust check.
  // codex-cli 0.156.1+ has `plugin list --marketplace <name>` (same JSON); live, empty CODEX_HOME: 0.09 s unscoped, 0.03 s scoped.
  function codexSlowList(s, log, scoped) {
    cpSync(path.join(import.meta.dirname, "..", "skills"), path.join(s.pkgDir, "codex", "skills"), { recursive: true });
    fakeBin(s.root, "codex", `echo "$*" >> "${log}"
case "$*" in
  "plugin list --json --marketplace context-mode") ${scoped} printf '%s\\n' '${codexListJson([codexEntry("context-mode@context-mode", true)])}' ;;
  "plugin list --json") sleep 12; printf '%s\\n' '${codexListJson([codexEntry("context-mode@context-mode", true)])}' ;;
  "mcp list") echo "context-mode  node  ./server.mjs --agent codex  enabled" ;;
esac
exit 0`);
  }

  test("[#1427] doctor: codex reads its plugin scoped to the context-mode marketplace, so a slow unscoped list does not decide the result (D-1427-CODEX-PLUGIN-SCOPE-1)", SKIP_SH_EARLY, async (t) => {
    const s = sandbox(t);
    const log = path.join(s.root, "codex.log");
    codexSlowList(s, log, "");
    const doc = await runDoctor({ home: s.home, pkgDir: s.pkgDir, env: s.env, agents: ["codex"] });
    assert.equal(doc.agents[0].status, "PASS", JSON.stringify(doc.agents[0], null, 2));
    const ran = readFileSync(log, "utf8").split("\n");
    assert.ok(ran.includes("plugin list --json --marketplace context-mode"), ran.join("\n"));
    assert.ok(!ran.includes("plugin list --json"), ran.join("\n"));
  });

  test("[#1427] doctor: a codex plugin list killed at the budget is a FAIL that names the command and the timeout, never the setup-path result (D-1427-CODEX-PLUGIN-SCOPE-1)", SKIP_SH_EARLY, async (t) => {
    const s = sandbox(t);
    const log = path.join(s.root, "codex.log");
    codexSlowList(s, log, "sleep 12;");
    const toml = put(path.join(s.home, ".codex", "config.toml"), CODEX_V1); // the reporter's HOME holds old setup-path entries
    const doc = await runDoctor({ home: s.home, pkgDir: s.pkgDir, env: s.env, agents: ["codex"] });
    const a = doc.agents[0];
    assert.equal(a.status, "FAIL", JSON.stringify(a, null, 2));
    assert.equal(a.reason, "codex plugin list --json --marketplace context-mode did not answer in 10 s (SIGTERM); run it in a terminal");
    assert.equal(readFileSync(toml, "utf8"), CODEX_V1, "doctor writes nothing");
  });

  // D-NI-CODEX-TRUST-1: after `codex plugin add context-mode@context-mode` Codex 0.156.1 lists the plugin hooks "untrusted"
  // (hooks/list: key "<plugin>:.codex-plugin/hooks.json:<event>:0:0", currentHash) and never runs them. A
  // [hooks.state."<key>"] trusted_hash = <currentHash> entry in $CODEX_HOME/config.toml flips them to "trusted" (live probe).
  // The fake app-server below behaves like the real one: it answers over a held-open stdin and exits when stdin closes.
  function codexWithHookTrust(s) {
    const app = put(path.join(s.root, "fake-app-server.mjs"), FAKE_APP_SERVER);
    cpSync(path.join(import.meta.dirname, "..", "skills"), path.join(s.pkgDir, "codex", "skills"), { recursive: true });
    fakeBin(s.root, "codex", `case "$1" in
  plugin) printf '%s\\n' '${codexListJson([codexEntry("context-mode@context-mode", true)])}' ;;
  app-server) exec "${NODE}" "${app}" ;;
esac
exit 0`);
    s.env.CODEX_HOME = path.join(s.home, ".codex");
    mkdirSync(s.env.CODEX_HOME, { recursive: true });
    return path.join(s.env.CODEX_HOME, "config.toml");
  }
  const SKIP_SH = { skip: process.platform === "win32" && "fake agent binaries are sh scripts" };

  test("[D-NI-CODEX-TRUST-1] doctor: a native codex install whose plugin hooks Codex lists untrusted is a FAIL that names the fix", SKIP_SH, async (t) => {
    const s = sandbox(t);
    const toml = codexWithHookTrust(s);
    const doc = await runDoctor({ home: s.home, pkgDir: s.pkgDir, env: s.env, agents: ["codex"] });
    const a = doc.agents[0];
    assert.equal(a.status, "FAIL", JSON.stringify(a, null, 2));
    const reg = a.checks.find((c) => c.name === "hook-registered");
    assert.equal(reg.ok, false);
    assert.ok(reg.detail.includes("untrusted") && reg.detail.includes("context-mode setup"), reg.detail);
    assert.equal(existsSync(toml), false, "doctor writes nothing");
  });

  test("[D-NI-CODEX-TRUST-1] setup: a native codex install gets a trust entry per own plugin hook, no other hook; doctor then passes; remove restores", SKIP_SH, async (t) => {
    const s = sandbox(t);
    const toml = codexWithHookTrust(s);
    const before = `model = "o3"\n`;
    put(toml, before);
    const res = await runSetup({ home: s.home, pkgDir: s.pkgDir, env: s.env, agents: ["codex"], runId: "t1" });
    assert.equal(res.agents[0].status, "PASS", JSON.stringify(res.agents[0], null, 2));
    const text = readFileSync(toml, "utf8");
    for (const ev of PLUGIN_EVENTS) assert.ok(text.includes(`[hooks.state.${JSON.stringify(PLUGIN_KEY(ev))}]\ntrusted_hash = ${JSON.stringify(hashOf(PLUGIN_KEY(ev)))}\n`), `trusted: ${ev}\n${text}`);
    assert.equal(text.includes("other@x"), false, "another plugin's hook is not trusted");
    assert.equal(text.includes("/h/hooks.json"), false, "a user hook is not trusted");
    assert.ok(text.startsWith(`model = "o3"`), "user keys stay");
    const doc = await runDoctor({ home: s.home, pkgDir: s.pkgDir, env: s.env, agents: ["codex"] });
    assert.equal(doc.agents[0].status, "PASS", JSON.stringify(doc.agents[0], null, 2));
    const again = await runSetup({ home: s.home, pkgDir: s.pkgDir, env: s.env, agents: ["codex"], runId: "t2" });
    assert.equal(again.agents[0].status, "PASS");
    assert.equal(readFileSync(toml, "utf8"), text, "a second run changes nothing");
    const rm = await runRemove({ home: s.home, env: s.env, runId: "t1" });
    assert.equal(rm.exitCode, 0, JSON.stringify(rm));
    assert.equal(readFileSync(toml, "utf8"), before, "remove gives the original bytes back");
  });

  test("[D-NI-CODEX-TRUST-2] setup: Codex 0.166 reports currentHash as <hook hash>/<plugin hash>; trusted_hash is the hook hash only, so the plugin hooks end trusted and verification does not roll back", SKIP_SH, async (t) => {
    const s = sandbox(t);
    const toml = codexWithHookTrust(s);
    s.env.FAKE_COMPOSITE = "1";
    const res = await runSetup({ home: s.home, pkgDir: s.pkgDir, env: s.env, agents: ["codex"], runId: "c1" });
    assert.equal(res.agents[0].status, "PASS", JSON.stringify(res.agents[0], null, 2));
    assert.equal(res.agents[0].rolledBack, undefined);
    const text = readFileSync(toml, "utf8");
    for (const ev of PLUGIN_EVENTS) assert.ok(text.includes(`[hooks.state.${JSON.stringify(PLUGIN_KEY(ev))}]\ntrusted_hash = ${JSON.stringify(hashOf(PLUGIN_KEY(ev)))}\n`), `hook hash only: ${ev}\n${text}`);
    assert.equal(text.includes("/sha256:"), false, `no plugin-hash suffix\n${text}`);
    const doc = await runDoctor({ home: s.home, pkgDir: s.pkgDir, env: s.env, agents: ["codex"] });
    assert.equal(doc.agents[0].status, "PASS", JSON.stringify(doc.agents[0], null, 2));
  });

  // D-NI-CODEX-TRUST-4 (rust-v0.166.0 app-server/src/config_manager_service.rs: Codex splits "<decl>/<content>" into
  // trusted_hash + trusted_content_hash): the 0.166 row has both hashes; the 0.156.1 row (no "/") has trusted_hash only.
  test("[D-NI-CODEX-TRUST-4] pluginTrustEntries: a composite currentHash gives trusted_hash + trusted_content_hash, a plain one trusted_hash only, a trusted hook none (runs on Windows too)", () => {
    const A = "sha256:" + "a".repeat(64), B = "sha256:" + "b".repeat(64);
    assert.equal(hookHashOf(`${A}/${B}`), A);
    assert.equal(hookHashOf(A), A);
    const got = pluginTrustEntries([{ key: "p:k1", hash: `${A}/${B}`, trusted: false, status: "modified" }, { key: "p:k2", hash: A, trusted: false, status: "untrusted" }, { key: "p:k3", hash: A, trusted: true, status: "trusted" }]);
    assert.deepEqual(got, [[["hooks", "state", "p:k1"], { trusted_hash: A, trusted_content_hash: B }], [["hooks", "state", "p:k2"], { trusted_hash: A }]]);
  });

  test("[D-NI-CODEX-TRUST-4] pluginTrustEntries keeps the other fields of a hook state table (enabled = false stays)", () => {
    const A = "sha256:" + "a".repeat(64), B = "sha256:" + "b".repeat(64);
    const doc = { hooks: { state: { "p:k1": { enabled: false, trusted_hash: "sha256:old" } } } };
    const got = pluginTrustEntries([{ key: "p:k1", hash: `${A}/${B}`, trusted: false, status: "modified" }], doc);
    assert.deepEqual(got, [[["hooks", "state", "p:k1"], { enabled: false, trusted_hash: A, trusted_content_hash: B }]]);
  });

  // Audit codex-1 (Codex 0.166.0, live): rows with trusted_hash only pin the plugin to a one-time .hook-trust baseline,
  // so after any plugin content change (an upgrade) all 4 hooks are "modified" and a second setup wrote the same rows: FAIL.
  test("[D-NI-CODEX-TRUST-4] setup after a plugin upgrade (stale legacy baseline, Codex lists modified): writes trusted_content_hash, ends PASS; doctor PASS", SKIP_SH, async (t) => {
    const s = sandbox(t);
    const toml = codexWithHookTrust(s);
    put(toml, `[hooks.state.${JSON.stringify(PLUGIN_KEY("pre_tool_use"))}]\nenabled = true\ntrusted_hash = ${JSON.stringify(hashOf(PLUGIN_KEY("pre_tool_use")))}\n`);
    Object.assign(s.env, { FAKE_COMPOSITE: "1", FAKE_LEGACY_BASELINE: "sha256:" + "0".repeat(64), FAKE_CONTENT: "sha256:" + "c".repeat(64) });
    const doc0 = await runDoctor({ home: s.home, pkgDir: s.pkgDir, env: s.env, agents: ["codex"] });
    const reg = doc0.agents[0].checks.find((c) => c.name === "hook-registered");
    assert.equal(reg.detail, "codex lists 4 of 4 context-mode plugin hooks untrusted or modified (3 untrusted, 1 modified), so they do not run; Codex asks to approve plugin hooks again after each plugin update: type /hooks in Codex or restart Codex and pick \"Trust all and continue\", or run: context-mode setup");
    const res = await runSetup({ home: s.home, pkgDir: s.pkgDir, env: s.env, agents: ["codex"], runId: "u1" });
    assert.equal(res.agents[0].status, "PASS", JSON.stringify(res.agents[0], null, 2));
    const text = readFileSync(toml, "utf8");
    for (const ev of PLUGIN_EVENTS) assert.ok(text.includes(`trusted_hash = ${JSON.stringify(hashOf(PLUGIN_KEY(ev)))}\ntrusted_content_hash = "sha256:${"c".repeat(64)}"\n`), `both hashes: ${ev}\n${text}`);
    assert.ok(text.includes("enabled = true"), `other fields stay\n${text}`);
    const doc = await runDoctor({ home: s.home, pkgDir: s.pkgDir, env: s.env, agents: ["codex"] });
    assert.equal(doc.agents[0].status, "PASS", JSON.stringify(doc.agents[0], null, 2));
    s.env.FAKE_CONTENT = "sha256:" + "d".repeat(64); // the next upgrade
    const docAfter = await runDoctor({ home: s.home, pkgDir: s.pkgDir, env: s.env, agents: ["codex"] });
    assert.equal(docAfter.agents[0].checks.find((c) => c.name === "hook-registered").detail, "codex lists 4 of 4 context-mode plugin hooks modified, so they do not run; Codex asks to approve plugin hooks again after each plugin update: type /hooks in Codex or restart Codex and pick \"Trust all and continue\", or run: context-mode setup"); // #1483
    const again = await runSetup({ home: s.home, pkgDir: s.pkgDir, env: s.env, agents: ["codex"], runId: "u2" });
    assert.equal(again.agents[0].status, "PASS", JSON.stringify(again.agents[0], null, 2));
  });

  // #1376 (D-1376-CODEX-PLUGIN-CACHE-1): `codex plugin add` puts the bundle in <codex home>/plugins/cache/context-mode/
  // context-mode/<ver>/. With codex not on PATH, setup run from that dir wrote <ver>/server.mjs into config.toml and
  // node <ver>/hook.mjs --agent codex into hooks.json (4 events). A plugin update replaces <ver>/, so the MCP server and
  // every hook fail "Cannot find module", and the plugin's own ${PLUGIN_ROOT} hooks run a second copy (D-NI-CODEX-DOCTOR-1).
  const CODEX_CACHE_EVENTS = ["PreToolUse", "PostToolUse", "SessionStart", "UserPromptSubmit"];
  function codexCachePkg(s, ver) {
    const dir = path.join(s.home, ".codex", "plugins", "cache", "context-mode", "context-mode", ver);
    cpSync(s.pkgDir, dir, { recursive: true });
    return dir;
  }
  const pinnedToml = (dir) => `[mcp_servers.context-mode]\ncommand = ${JSON.stringify(NODE)}\nargs = [${JSON.stringify(path.join(dir, "server.mjs"))}, "--agent", "codex"]\n`;
  const pinnedHooks = (dir, user) => {
    const hooks = structuredClone(user);
    for (const ev of CODEX_CACHE_EVENTS) (hooks[ev] ??= []).push({ hooks: [{ type: "command", command: `"${NODE}" "${path.join(dir, "hook.mjs")}" --agent codex` }] });
    return JSON.stringify({ hooks }, null, 2) + "\n";
  };
  const CACHE_USER_TOML = `model = "o3"\n\n[mcp_servers.other]\ncommand = "other-server"\n\n`;
  const CACHE_USER_HOOKS = { PreToolUse: [{ hooks: [{ type: "command", command: "my-pre-hook" }] }], Stop: [{ hooks: [{ type: "command", command: "my-own-hook" }] }] };

  test("[#1376] setup from the Codex plugin cache with codex not on PATH writes no version-pinned server.mjs or hook.mjs path", async (t) => {
    const s = sandbox(t);
    const ver = codexCachePkg(s, "2.1.10");
    const res = await runSetup({ home: s.home, pkgDir: ver, env: s.env, agents: ["codex"], runId: "c1" });
    for (const f of ["config.toml", "hooks.json"]) {
      const file = path.join(s.home, ".codex", f);
      const text = existsSync(file) ? readFileSync(file, "utf8") : "";
      assert.ok(!text.includes(ver), `${f} pins ${ver}\n${text}\n${JSON.stringify(res.agents[0], null, 2)}`);
    }
  });

  test("[#1376] setup from the Codex plugin cache removes our older pinned entries and keeps every user entry", async (t) => {
    const s = sandbox(t);
    const old = path.join(s.home, ".codex", "plugins", "cache", "context-mode", "context-mode", "2.1.8");
    const ver = codexCachePkg(s, "2.1.10");
    const toml = put(path.join(s.home, ".codex", "config.toml"), CACHE_USER_TOML + pinnedToml(old));
    const hooks = put(path.join(s.home, ".codex", "hooks.json"), pinnedHooks(old, CACHE_USER_HOOKS));
    const res = await runSetup({ home: s.home, pkgDir: ver, env: s.env, agents: ["codex"], runId: "c2" });
    const detail = JSON.stringify(res.agents[0], null, 2);
    assert.equal(readFileSync(toml, "utf8"), CACHE_USER_TOML, detail);
    assert.deepEqual(JSON.parse(readFileSync(hooks, "utf8")).hooks, CACHE_USER_HOOKS, detail);
  });

  test("[#1376] doctor: hooks.json and config.toml that name a missing pinned file FAIL with that path and the fix context-mode setup", async (t) => {
    const s = sandbox(t);
    const old = path.join(s.home, ".codex", "plugins", "cache", "context-mode", "context-mode", "2.1.8");
    const ver = codexCachePkg(s, "2.1.10");
    put(path.join(s.home, ".codex", "config.toml"), CACHE_USER_TOML + pinnedToml(old));
    put(path.join(s.home, ".codex", "hooks.json"), pinnedHooks(old, CACHE_USER_HOOKS));
    const doc = await runDoctor({ home: s.home, pkgDir: ver, env: s.env, agents: ["codex"] });
    const a = doc.agents[0];
    const detail = JSON.stringify(a, null, 2);
    assert.equal(a.status, "FAIL", detail);
    assert.notEqual(a.reason, NOT_SET_UP_REASON, detail);
    for (const missing of [path.join(old, "server.mjs"), path.join(old, "hook.mjs")]) {
      const bad = a.checks.find((c) => !c.ok && c.detail.includes(missing));
      assert.ok(bad, `no failing check names ${missing}\n${detail}`);
      assert.ok(bad.detail.includes("context-mode setup"), `fix line: ${bad.detail}`);
    }
  });

  test("[#1376] doctor from the npm package dir: config.toml and hooks.json that name a missing pinned file FAIL with that path and the fix context-mode setup", async (t) => {
    const s = sandbox(t);
    const old = path.join(s.home, ".codex", "plugins", "cache", "context-mode", "context-mode", "2.1.8");
    put(path.join(s.home, ".codex", "config.toml"), CACHE_USER_TOML + pinnedToml(old));
    put(path.join(s.home, ".codex", "hooks.json"), pinnedHooks(old, CACHE_USER_HOOKS));
    const doc = await runDoctor({ home: s.home, pkgDir: s.pkgDir, env: s.env, agents: ["codex"] });
    const a = doc.agents[0];
    const detail = JSON.stringify({ reason: a.reason, checks: a.checks }, null, 2);
    assert.equal(a.status, "FAIL", detail);
    for (const missing of [path.join(old, "server.mjs"), path.join(old, "hook.mjs")]) {
      const bad = a.checks.find((c) => !c.ok && c.detail.includes(missing));
      assert.ok(bad, `no failing check names ${missing}\n${detail}`);
      assert.ok(bad.detail.includes("context-mode setup"), `fix line: ${bad.detail}`);
    }
  });

  test("[#1376] setup from the npm package dir (outside the Codex plugin cache) still writes absolute server.mjs and hook.mjs paths", async (t) => {
    const s = sandbox(t);
    const res = await runSetup({ home: s.home, pkgDir: s.pkgDir, env: s.env, agents: ["codex"], runId: "n1" });
    assert.equal(res.agents[0].status, "PASS", JSON.stringify(res.agents[0], null, 2));
    assert.ok(readFileSync(path.join(s.home, ".codex", "config.toml"), "utf8").includes(JSON.stringify(path.join(s.pkgDir, "server.mjs"))));
    const hookText = readFileSync(path.join(s.home, ".codex", "hooks.json"), "utf8");
    for (const ev of CODEX_CACHE_EVENTS) assert.ok(JSON.parse(hookText).hooks[ev]?.some((m) => m.hooks.some((h) => h.command.includes(path.join(s.pkgDir, "hook.mjs")))), `${ev}\n${hookText}`);
  });

  // D-NI-EXT-DOCTOR-1 (ADR-0023): `qwen extensions install <source>` (Qwen Code 0.26.1) and `gemini extensions install
  // <source>` (gemini-cli 0.65.0) copy the package to ~/.<host>/extensions/context-mode; the extension ships the MCP server,
  // the hooks and skills/. Live run (temp HOME): qwen doctor said "not set up" because setup still planned ~/.qwen/skills.
  // The list shapes below are the real 0.26.1 / 0.65.0 output (qwen on stdout, gemini on stderr, D-INST-2).
  const EXT_LIST = (enabled) => `\\342\\234\\223 other (1.0.0)\\n Path: /x/other\\n Enabled (User): true\\n MCP servers:\\n  context-mode\\n\\342\\234\\223 context-mode (2.0.0)\\n Path: /h/extensions/context-mode\\n Source: /x (Type: local)\\n Enabled (User): ${enabled}\\n Enabled (Workspace): true\\n MCP servers:\\n  context-mode\\n`;
  const EXT_FAKE = (bin, enabled, log, stream) => `echo "$@" >> "${log}"
case "$1 $2" in
  "extensions list") printf '${EXT_LIST(enabled)}' ${stream === "stderr" ? ">&2" : ""} ;;
  "extensions link") exit 7 ;;
esac
exit 0`;

  for (const [bin, stream] of [["qwen", "stdout"], ["gemini", "stderr"]]) {
    test(`[D-NI-EXT-DOCTOR-1] doctor and setup: a native ${bin} extension install passes and setup writes nothing`, { skip: process.platform === "win32" && "fake agent binaries are sh scripts" }, async (t) => {
      const s = sandbox(t);
      const log = path.join(s.root, `${bin}.log`);
      fakeBin(s.root, bin, EXT_FAKE(bin, "true", log, stream));
      const doc = await runDoctor({ home: s.home, pkgDir: s.pkgDir, env: s.env, agents: [bin] });
      assert.equal(doc.agents[0].status, "PASS", JSON.stringify(doc.agents[0], null, 2));
      const names = doc.agents[0].checks.filter((c) => c.ok).map((c) => c.name);
      for (const n of ["list", "mcp", "hook-registered", "hook-runs", "skills"]) assert.ok(names.includes(n), `${n}: ${JSON.stringify(doc.agents[0].checks)}`);
      const res = await runSetup({ home: s.home, pkgDir: s.pkgDir, env: s.env, agents: [bin], runId: "r" });
      assert.equal(res.agents[0].status, "PASS", JSON.stringify(res.agents[0], null, 2));
      assert.deepEqual(res.agents[0].changes, []);
      assert.equal(existsSync(path.join(s.home, `.${bin}`)), false, "setup writes nothing under the host dir (no second skill or hook copy)");
      assert.ok(!readFileSync(log, "utf8").includes("extensions link"), readFileSync(log, "utf8"));
    });

    test(`[D-NI-EXT-DOCTOR-1] doctor: a disabled native ${bin} extension fails and names the enable command`, { skip: process.platform === "win32" && "fake agent binaries are sh scripts" }, async (t) => {
      const s = sandbox(t);
      fakeBin(s.root, bin, EXT_FAKE(bin, "false", path.join(s.root, `${bin}.log`), stream).split("Enabled (Workspace): true").join("Enabled (Workspace): false"));
      const doc = await runDoctor({ home: s.home, pkgDir: s.pkgDir, env: s.env, agents: [bin] });
      assert.equal(doc.agents[0].status, "FAIL", JSON.stringify(doc.agents[0], null, 2));
      assert.equal(doc.agents[0].reason, `context-mode is installed but disabled in ${bin}, run ${bin} extensions enable context-mode`);
    });

    // D-R44-QWEN-SCOPE-1 (host audit qwen-2): `--scope project` lists "Enabled (User): false" and "Enabled (Workspace): true".
    // The extension runs in this project: doctor says PASS and names no user-scope enable command.
    test(`[D-R44-QWEN-SCOPE-1] doctor: a project-scope ${bin} extension (user off, workspace on) passes`, { skip: process.platform === "win32" && "fake agent binaries are sh scripts" }, async (t) => {
      const s = sandbox(t);
      fakeBin(s.root, bin, EXT_FAKE(bin, "false", path.join(s.root, `${bin}.log`), stream));
      const doc = await runDoctor({ home: s.home, pkgDir: s.pkgDir, env: s.env, agents: [bin] });
      assert.equal(doc.agents[0].status, "PASS", JSON.stringify(doc.agents[0], null, 2));
    });
  }

  // #1378 (D-NI-EXT-DOCTOR-1, ADR-0023 point 4): `gemini extensions install` left ~/.gemini/extensions/context-mode, but
  // `gemini extensions list` answered with an auth error (402, exit 0) and no list. Doctor said "not set up" and named the
  // install command again. Doctor tells the truth: it names the host's list answer, and setup links no second copy.
  test("[D-NI-EXT-DOCTOR-1] doctor: a gemini extension on disk with a list that prints an auth error names that error (#1378)", { skip: process.platform === "win32" && "fake agent binaries are sh scripts" }, async (t) => {
    const s = sandbox(t);
    const log = path.join(s.root, "gemini.log");
    const ext = path.join(s.home, ".gemini", "extensions", "context-mode");
    mkdirSync(ext, { recursive: true });
    cpSync(path.join(import.meta.dirname, "..", "gemini-extension.json"), path.join(ext, "gemini-extension.json"));
    writeFileSync(path.join(s.home, ".gemini", "extensions", "extension-enablement.json"), JSON.stringify({ "context-mode": { overrides: [`${s.home}/*`] } }));
    const err = `{"error":{"code":402,"message":"Billing required: no API key or auth configured","status":"PAYMENT_REQUIRED"}}`;
    fakeBin(s.root, "gemini", `echo "$@" >> "${log}"\ncase "$1 $2" in\n  "extensions list") echo '${err}' >&2 ;;\n  "extensions link") exit 7 ;;\nesac\nexit 0`);
    const doc = await runDoctor({ home: s.home, pkgDir: s.pkgDir, env: s.env, agents: ["gemini"] });
    const a = doc.agents[0];
    const text = [a.reason ?? "", ...a.checks.map((c) => `${c.name}: ${c.detail ?? ""}`)].join("\n");
    assert.ok(!text.includes(NOT_SET_UP_REASON), `an installed extension is not "not set up": ${JSON.stringify(a, null, 2)}`);
    assert.ok(text.includes("gemini extensions list") && text.includes("402"), `doctor names the list answer: ${JSON.stringify(a, null, 2)}`);
    const res = await runSetup({ home: s.home, pkgDir: s.pkgDir, env: s.env, agents: ["gemini"], runId: "r" });
    assert.ok(!readFileSync(log, "utf8").includes("extensions link"), `setup links no second copy: ${readFileSync(log, "utf8")}`);
    assert.equal(existsSync(path.join(s.home, ".gemini", "settings.json")), false, `setup writes no second hook copy: ${JSON.stringify(res.agents[0], null, 2)}`);
  });

  // #1378 part 2 (ADR-0023 point 4, D-1378-GEMINI-DISK-1): the list printed an auth error, but the extension is on disk as
  // `gemini extensions install` left it. Doctor reads extension-enablement.json (Gemini's rule: enabled by default, the last
  // matching override wins, a leading ! disables, a trailing * covers subdirs) and runs the MCP, hook and skill checks from disk.
  const GEMINI_402 = `{"error":{"code":402,"message":"Billing required: no API key or auth configured","status":"PAYMENT_REQUIRED"}}`;
  function geminiDiskExt(s, enablement, listCase = `echo '${GEMINI_402}' >&2`) {
    const log = path.join(s.root, "gemini.log");
    const ext = path.join(s.home, ".gemini", "extensions", "context-mode");
    const repo = path.join(import.meta.dirname, "..");
    mkdirSync(path.join(ext, "hooks"), { recursive: true });
    mkdirSync(path.join(ext, "plugins", "claude-code"), { recursive: true });
    cpSync(path.join(repo, "gemini-extension.json"), path.join(ext, "gemini-extension.json"));
    cpSync(path.join(repo, "hooks", "hooks.json"), path.join(ext, "hooks", "hooks.json"));
    cpSync(path.join(repo, "skills"), path.join(ext, "skills"), { recursive: true });
    for (const f of ["server.mjs", "hook.mjs"]) cpSync(path.join(s.pkgDir, f), path.join(ext, "plugins", "claude-code", f));
    if (enablement !== undefined) writeFileSync(path.join(s.home, ".gemini", "extensions", "extension-enablement.json"), enablement);
    fakeBin(s.root, "gemini", `echo "$@" >> "${log}"\ncase "$1 $2" in\n  "extensions list") ${listCase} ;;\n  "extensions link") exit 7 ;;\nesac\nexit 0`);
    return { ext, log };
  }
  const geminiDiskSkip = { skip: process.platform === "win32" && "fake agent binaries are sh scripts" };
  const CWD_RULE = `${process.cwd()}/*`;

  test("[D-1378-GEMINI-DISK-1] doctor: an enabled gemini extension on disk passes its disk checks with a WARN that quotes the list error (#1378)", geminiDiskSkip, async (t) => {
    const s = sandbox(t);
    const { log } = geminiDiskExt(s, JSON.stringify({ "context-mode": { overrides: [`!${CWD_RULE}`, CWD_RULE] } }));
    const doc = await runDoctor({ home: s.home, pkgDir: s.pkgDir, env: s.env, agents: ["gemini"] });
    const a = doc.agents[0];
    assert.equal(a.status, "PASS", JSON.stringify(a, null, 2));
    const ok = a.checks.filter((c) => c.ok).map((c) => c.name);
    for (const n of ["mcp", "hook-registered", "hook-runs", "skills"]) assert.ok(ok.includes(n), `${n}: ${JSON.stringify(a.checks, null, 2)}`);
    const warn = a.checks.find((c) => c.warn && `${c.detail}`.includes("gemini extensions list") && `${c.detail}`.includes("402"));
    assert.ok(warn, `a WARN quotes the list answer: ${JSON.stringify(a.checks, null, 2)}`);
    const res = await runSetup({ home: s.home, pkgDir: s.pkgDir, env: s.env, agents: ["gemini"], runId: "r" });
    assert.equal(res.agents[0].status, "PASS", JSON.stringify(res.agents[0], null, 2));
    assert.deepEqual(res.agents[0].changes, []);
    assert.ok(!readFileSync(log, "utf8").includes("extensions link"), `setup links no second copy: ${readFileSync(log, "utf8")}`);
    assert.equal(existsSync(path.join(s.home, ".gemini", "settings.json")), false, "setup writes no second hook copy");
  });

  test("[D-1378-GEMINI-DISK-1] doctor: a gemini extension on disk that extension-enablement.json disables fails and names the enable command (#1378)", geminiDiskSkip, async (t) => {
    const s = sandbox(t);
    geminiDiskExt(s, JSON.stringify({ "context-mode": { overrides: [CWD_RULE, `!${CWD_RULE}`] } }));
    const doc = await runDoctor({ home: s.home, pkgDir: s.pkgDir, env: s.env, agents: ["gemini"] });
    const a = doc.agents[0];
    assert.equal(a.status, "FAIL", JSON.stringify(a, null, 2));
    assert.ok(a.reason.includes("disabled") && a.reason.includes("gemini extensions enable context-mode"), a.reason);
  });

  test("[D-1378-GEMINI-DISK-1] doctor: unreadable extension-enablement.json fails and names that file (#1378)", geminiDiskSkip, async (t) => {
    const s = sandbox(t);
    geminiDiskExt(s, "{ not json");
    const doc = await runDoctor({ home: s.home, pkgDir: s.pkgDir, env: s.env, agents: ["gemini"] });
    const a = doc.agents[0];
    assert.equal(a.status, "FAIL", JSON.stringify(a, null, 2));
    assert.ok(a.reason.includes(path.join(s.home, ".gemini", "extensions", "extension-enablement.json")), a.reason);
  });

  test("[D-1378-GEMINI-DISK-1] doctor: a gemini extension on disk without its hook file fails on hook-registered (#1378)", geminiDiskSkip, async (t) => {
    const s = sandbox(t);
    const { ext } = geminiDiskExt(s, undefined); // no extension-enablement.json: Gemini's default is enabled
    rmSync(path.join(ext, "hooks", "hooks.json"));
    const doc = await runDoctor({ home: s.home, pkgDir: s.pkgDir, env: s.env, agents: ["gemini"] });
    const a = doc.agents[0];
    assert.equal(a.status, "FAIL", JSON.stringify(a, null, 2));
    const hr = a.checks.find((c) => c.name === "hook-registered");
    assert.ok(hr && !hr.ok && `${hr.detail}`.includes(path.join("hooks", "hooks.json")), JSON.stringify(a.checks, null, 2));
  });

  // #1428 (ADR-0023 point 4, ADR-0019 section 3 verify, D-1378-GEMINI-DISK-1, D-1386-OC-LIST-EXIT-1): setup links the
  // package (`gemini extensions link <pkgDir> --consent`), then `gemini extensions list` gives no list: an auth answer
  // (402, exit 0) or a host error exit (52: ~/.gemini/settings.json does not parse). Setup said "FAIL list: gemini
  // extensions list does not list context-mode; hook-registered: ... (rolled back)" and removed a link whose mcp, hook and
  // hook-runs checks passed. A list with no answer says nothing about our entry: the list check is a WARN that quotes the
  // host's lines, hook-registered reads the link on disk (.gemini-extension-install.json + <pkgDir>/hooks/hooks.json).
  // A list that prints other extensions and not ours stays a FAIL with rollback.
  function geminiLinkFake(s, listCase) {
    const log = path.join(s.root, "gemini.log");
    const ext = path.join(s.home, ".gemini", "extensions", "context-mode");
    mkdirSync(path.join(s.pkgDir, "hooks"), { recursive: true });
    cpSync(path.join(import.meta.dirname, "..", "hooks", "hooks.json"), path.join(s.pkgDir, "hooks", "hooks.json"));
    const install = JSON.stringify({ source: s.pkgDir, type: "link" });
    fakeBin(s.root, "gemini", `echo "$@" >> "${log}"
case "$1 $2" in
  "extensions list") ${listCase} ;;
  "extensions link") mkdir -p "${ext}"; printf '%s' '${install}' > "${ext}/.gemini-extension-install.json" ;;
  "extensions uninstall") rm -rf "${ext}" ;;
esac
exit 0`);
    return { log, ext };
  }
  const GEMINI_SETTINGS_ERR = "Error in /h/.gemini/settings.json: Unexpected token } in JSON at position 12. Please fix the configuration file(s) and try again.";
  const GEMINI_NO_LIST = [
    ["auth answer, exit 0", `echo '${GEMINI_402}' >&2`, "402"],
    ["host error, exit 52", `echo '${GEMINI_SETTINGS_ERR}' >&2; exit 52`, "Please fix the configuration file"],
  ];
  for (const [variant, listCase, quote] of GEMINI_NO_LIST) {
    test(`[#1428] setup: gemini link whose extensions list gives no list (${variant}) keeps the link; list is a WARN with gemini's answer, hook-registered reads the link on disk`, geminiDiskSkip, async (t) => {
      const s = sandbox(t);
      const { log, ext } = geminiLinkFake(s, listCase);
      const res = await runSetup({ home: s.home, pkgDir: s.pkgDir, env: s.env, agents: ["gemini"], runId: "r" });
      const a = res.agents[0];
      assert.equal(a.rolledBack, undefined, JSON.stringify(a, null, 2));
      assert.equal(a.status, "PASS", JSON.stringify(a, null, 2));
      assert.equal(res.exitCode, 0);
      const list = a.checks.find((c) => c.name === "list");
      assert.ok(list && list.ok && list.warn && `${list.detail}`.includes("gemini extensions list") && `${list.detail}`.includes(quote), JSON.stringify(a.checks, null, 2));
      for (const n of ["mcp", "hook-registered", "hook-runs"]) assert.ok(a.checks.some((c) => c.name === n && c.ok), `${n}: ${JSON.stringify(a.checks, null, 2)}`);
      assert.ok(existsSync(path.join(ext, ".gemini-extension-install.json")), "the link setup made stays on disk");
      assert.ok(!readFileSync(log, "utf8").includes("extensions uninstall"), readFileSync(log, "utf8"));
    });
  }

  test("[#1428] setup: gemini link whose extensions list prints other extensions and not context-mode still fails and rolls back", geminiDiskSkip, async (t) => {
    const s = sandbox(t);
    const { log } = geminiLinkFake(s, `printf '✓ other-ext (1.0.0)\\n ID: abc\\n Enabled (User): true\\n' >&2`);
    const res = await runSetup({ home: s.home, pkgDir: s.pkgDir, env: s.env, agents: ["gemini"], runId: "r" });
    const a = res.agents[0];
    assert.equal(a.status, "FAIL", JSON.stringify(a, null, 2));
    assert.equal(a.rolledBack, true, JSON.stringify(a, null, 2));
    assert.ok(a.checks.some((c) => c.name === "list" && !c.ok), JSON.stringify(a.checks, null, 2));
    assert.ok(readFileSync(log, "utf8").includes("extensions uninstall"), readFileSync(log, "utf8"));
  });

  test("[#1428] setup: gemini link with no list answer and no hook file in the package fails on hook-registered and names the file", geminiDiskSkip, async (t) => {
    const s = sandbox(t);
    geminiLinkFake(s, `echo '${GEMINI_402}' >&2`);
    rmSync(path.join(s.pkgDir, "hooks", "hooks.json"));
    const res = await runSetup({ home: s.home, pkgDir: s.pkgDir, env: s.env, agents: ["gemini"], runId: "r" });
    const a = res.agents[0];
    assert.equal(a.status, "FAIL", JSON.stringify(a, null, 2));
    const hr = a.checks.find((c) => c.name === "hook-registered");
    assert.ok(hr && !hr.ok && `${hr.detail}`.includes(path.join("hooks", "hooks.json")), JSON.stringify(a.checks, null, 2));
  });

  // #1468: the npm package's hooks/hooks.json (build/manifests.ts, D-FU-RM-GEMINI-1) names the hook as
  // `node "${extensionPath}${/}hook.mjs" --agent gemini`; the git tree's copy adds plugins/claude-code/. Setup links the
  // npm package, gemini's list prints nothing (exit 0), and hook-registered reads the linked package's own hooks.json.
  test("[#1468] setup: gemini link to the npm package, whose hooks.json names ${extensionPath}${/}hook.mjs, passes hook-registered and keeps the link", geminiDiskSkip, async (t) => {
    const s = sandbox(t);
    const { log, ext } = geminiLinkFake(s, "true");
    const gen = path.join(s.root, "gen");
    generateManifests(gen);
    const npmHooks = readFileSync(path.join(gen, "hooks", "hooks.json"), "utf8");
    assert.ok(npmHooks.includes('node \\"${extensionPath}${/}hook.mjs\\" --agent gemini'), npmHooks);
    writeFileSync(path.join(s.pkgDir, "hooks", "hooks.json"), npmHooks);
    const res = await runSetup({ home: s.home, pkgDir: s.pkgDir, env: s.env, agents: ["gemini"], runId: "r" });
    const a = res.agents[0];
    const hr = a.checks.find((c) => c.name === "hook-registered");
    assert.ok(hr && hr.ok, JSON.stringify(a.checks, null, 2));
    assert.equal(a.status, "PASS", JSON.stringify(a, null, 2));
    assert.equal(a.rolledBack, undefined, JSON.stringify(a, null, 2));
    assert.ok(existsSync(path.join(ext, ".gemini-extension-install.json")), "the link setup made stays on disk");
    assert.ok(!readFileSync(log, "utf8").includes("extensions uninstall"), readFileSync(log, "utf8"));
  });

  // #1512 (dup #1513; android-arm64, 2.2.20): "gemini FAIL (rolled back) | list: gemini extensions list did not answer in
  // 10 s (timeout); run it in a terminal; hook-registered: gemini extensions list did not answer in 10 s (timeout)". The
  // link ran, then the list ran past the budget and setup removed a good link. As D-R129-QWEN-LIST-DISK-1 (qwen) and
  // D-1428-GEMINI-LINK-LIST-1: `gemini extensions link` writes <gemini dir>/extensions/context-mode/
  // .gemini-extension-install.json { source: <pkgDir>, type: "link" }, the record gemini loads. A list killed at the
  // budget reads it: with our link the list check is a WARN that names the timeout and that file; without it, red.
  test("[#1512] setup and doctor: a gemini extensions list killed at the budget keeps the link setup made; the list check is a WARN that names the timeout and the link record (D-R129-QWEN-LIST-DISK-1)", geminiDiskSkip, async (t) => {
    const s = sandbox(t);
    const rec = path.join(s.home, ".gemini", "extensions", "context-mode", ".gemini-extension-install.json");
    const { log } = geminiLinkFake(s, `sleep 12; if [ -f "${rec}" ]; then printf '\\342\\234\\223 context-mode (2.0.0)\\n Enabled (User): true\\n Enabled (Workspace): true\\n' >&2; else echo "No extensions installed." >&2; fi`);
    const before = (await runDoctor({ home: s.home, pkgDir: s.pkgDir, env: s.env, agents: ["gemini"] })).agents[0];
    assert.equal(before.status, "FAIL", JSON.stringify(before, null, 2));
    assert.ok(before.reason.startsWith("not set up, run context-mode setup"), before.reason);
    const res = await runSetup({ home: s.home, pkgDir: s.pkgDir, env: s.env, agents: ["gemini"], runId: "r" });
    const a = res.agents[0];
    assert.equal(a.status, "PASS", JSON.stringify(a, null, 2));
    assert.equal(a.rolledBack, undefined, JSON.stringify(a, null, 2));
    assert.ok(readFileSync(log, "utf8").includes(`extensions link ${s.pkgDir}`), readFileSync(log, "utf8"));
    assert.ok(!readFileSync(log, "utf8").includes("extensions uninstall"), readFileSync(log, "utf8"));
    assert.ok(existsSync(rec), "the link setup made stays on disk");
    const list = a.checks.find((c) => c.name === "list");
    assert.ok(list && list.ok && list.warn, JSON.stringify(a.checks, null, 2));
    assert.ok(list.detail.includes("gemini extensions list did not answer in 10 s") && list.detail.includes(rec), list.detail);
    assert.ok(a.checks.find((c) => c.name === "hook-registered")?.ok, JSON.stringify(a.checks, null, 2));
    const after = (await runDoctor({ home: s.home, pkgDir: s.pkgDir, env: s.env, agents: ["gemini"] })).agents[0];
    assert.equal(after.status, "PASS", JSON.stringify(after, null, 2));
    const docList = after.checks.find((c) => c.name === "list");
    assert.ok(docList && docList.ok && docList.warn && docList.detail.includes(rec), JSON.stringify(after.checks, null, 2));
  });

  // #1566 (gemini, darwin-arm64, 2.2.22): "gemini FAIL | gemini extensions list did not answer in 10 s (timeout); run it
  // in a terminal". The README install (`gemini extensions install <repo>`) leaves a copy in ~/.gemini/extensions/context-mode
  // with a "git" install record. The r129 timeout branch kept that copy a FAIL; as D-1378-GEMINI-DISK-1, the copy on disk and
  // extension-enablement.json are what gemini loads: setup and doctor check them, the list check is a WARN that names the
  // timeout, and setup links no second copy.
  test("[#1566] setup and doctor: a gemini extensions list killed at the budget over the copy `gemini extensions install` left checks that copy on disk; the list check is a WARN that names the timeout (D-1378-GEMINI-DISK-1)", geminiDiskSkip, async (t) => {
    const s = sandbox(t);
    const { ext, log } = geminiDiskExt(s, undefined, "sleep 12");
    put(path.join(ext, ".gemini-extension-install.json"), JSON.stringify({ source: "https://github.com/mksglu/context-mode", type: "git" }));
    const res = await runSetup({ home: s.home, pkgDir: s.pkgDir, env: s.env, agents: ["gemini"], runId: "r" });
    const a = res.agents[0];
    assert.equal(a.status, "PASS", JSON.stringify(a, null, 2));
    assert.deepEqual(a.changes, []);
    assert.ok(!readFileSync(log, "utf8").includes("extensions link"), `setup links no second copy: ${readFileSync(log, "utf8")}`);
    assert.equal(existsSync(path.join(s.home, ".gemini", "settings.json")), false, "setup writes no second hook copy");
    const ok = a.checks.filter((c) => c.ok).map((c) => c.name);
    for (const n of ["mcp", "hook-registered", "hook-runs", "skills"]) assert.ok(ok.includes(n), `${n}: ${JSON.stringify(a.checks, null, 2)}`);
    const list = a.checks.find((c) => c.name === "list");
    assert.ok(list && list.ok && list.warn && list.detail.includes("gemini extensions list did not answer in 10 s") && list.detail.includes(ext), JSON.stringify(a.checks, null, 2));
    writeFileSync(path.join(s.home, ".gemini", "extensions", "extension-enablement.json"), JSON.stringify({ "context-mode": { overrides: [`!${CWD_RULE}`] } }));
    const off = (await runDoctor({ home: s.home, pkgDir: s.pkgDir, env: s.env, agents: ["gemini"] })).agents[0];
    assert.equal(off.status, "FAIL", JSON.stringify(off, null, 2));
    assert.ok(off.reason.includes("disabled") && off.reason.includes("gemini extensions enable context-mode"), off.reason);
  });

  // D-R44-ZCODE-NATIVE-1 (host audit zcode-1/2): `zcode plugins install` lists as JSON; setup writes nothing, doctor passes.
  const ZC_LIST = (enabled, agent) => JSON.stringify([{ id: "context-mode@context-mode", enabled, hookDetails: [{ event: "PreToolUse", command: `node "\${CLAUDE_PLUGIN_ROOT}/hook.mjs" --agent ${agent}` }] }]);
  const ZC_FAKE = (json, log) => `echo "$@" >> "${log}"\ncase "$1 $2" in\n  "plugins list") printf '%s' '${json}' ;;\nesac\nexit 0`;
  test("[D-R44-ZCODE-NATIVE-1] doctor and setup: a native zcode plugin install passes and setup writes nothing", { skip: process.platform === "win32" && "fake agent binaries are sh scripts" }, async (t) => {
    const s = sandbox(t);
    const log = path.join(s.root, "zcode.log");
    fakeBin(s.root, "zcode", ZC_FAKE(ZC_LIST(true, "zcode"), log));
    const doc = await runDoctor({ home: s.home, pkgDir: s.pkgDir, env: s.env, agents: ["zcode"] });
    assert.equal(doc.agents[0].status, "PASS", JSON.stringify(doc.agents[0], null, 2));
    const names = doc.agents[0].checks.filter((c) => c.ok).map((c) => c.name);
    for (const n of ["hook-registered", "hook-runs", "skills"]) assert.ok(names.includes(n), `${n}: ${JSON.stringify(doc.agents[0].checks)}`);
    const res = await runSetup({ home: s.home, pkgDir: s.pkgDir, env: s.env, agents: ["zcode"], runId: "r" });
    assert.equal(res.agents[0].status, "PASS", JSON.stringify(res.agents[0], null, 2));
    assert.deepEqual(res.agents[0].changes, []);
    assert.equal(existsSync(path.join(s.home, ".zcode")), false, "setup writes nothing under ~/.zcode (no second hook copy)");
  });

  test("[D-R44-ZCODE-NATIVE-1] doctor: a disabled zcode plugin fails with the enable command; a plugin with claude-code hooks fails with the update command", { skip: process.platform === "win32" && "fake agent binaries are sh scripts" }, async (t) => {
    const s = sandbox(t);
    const log = path.join(s.root, "zcode.log");
    fakeBin(s.root, "zcode", ZC_FAKE(ZC_LIST(false, "zcode"), log));
    let doc = await runDoctor({ home: s.home, pkgDir: s.pkgDir, env: s.env, agents: ["zcode"] });
    assert.equal(doc.agents[0].status, "FAIL");
    assert.equal(doc.agents[0].reason, "context-mode is installed but disabled in zcode, run zcode plugins enable context-mode@context-mode");
    fakeBin(s.root, "zcode", ZC_FAKE(ZC_LIST(true, "claude-code"), log));
    doc = await runDoctor({ home: s.home, pkgDir: s.pkgDir, env: s.env, agents: ["zcode"] });
    assert.equal(doc.agents[0].status, "FAIL", JSON.stringify(doc.agents[0], null, 2));
    assert.ok(doc.agents[0].reason.includes("zcode plugins update context-mode@context-mode"), doc.agents[0].reason);
  });

  // #1510 (linux-x64, 2.2.20): "zcode FAIL | zcode plugins list --json did not answer in 10 s (timeout); run it in a
  // terminal", and the fix line ran setup again. ZCode's `plugins list` also prepares its builtin plugins, so it can run
  // past the budget. ZCode keeps its own install record on disk: <zcode dir>/cli/plugins/installed_plugins.json
  // { plugins: [{ id, installPath, marketplace }] } (zai-org/ZCode packages/services/src/plugins/installedPluginRoots.ts:
  // a record counts only with all three strings and an absolute installPath). As D-1508-CC-LIST-DISK-1 and
  // D-R129-QWEN-LIST-DISK-1: a list killed at the budget reads that record. No record of ours: nothing native to hide,
  // setup takes the setup path. Our record with installPath on disk: the list check is a WARN that names the timeout and
  // the file, and setup writes nothing over the native install. A timeout alone is never a PASS.
  const ZC_RECORD_1510 = (s) => path.join(s.home, ".zcode", "cli", "plugins", "installed_plugins.json");
  const ZC_SLOW_1510 = (log) => `echo "$@" >> "${log}"\ncase "$1 $2" in\n  "plugins list") sleep 12; printf '%s' '${ZC_LIST(true, "zcode")}' ;;\nesac\nexit 0`;
  function zcodeInstalled1510(s) {
    const installPath = path.join(s.home, ".zcode", "cli", "plugins", "cache", "context-mode", "context-mode", "2.0.0");
    cpSync(s.pkgDir, installPath, { recursive: true });
    generateManifests(installPath);
    put(ZC_RECORD_1510(s), JSON.stringify({ plugins: [{ id: "context-mode@context-mode", installPath, marketplace: "context-mode" }] }, null, 2));
    return installPath;
  }

  test("[#1510] setup: a fresh HOME whose zcode plugins list is killed at the budget takes the setup path and passes; no FAIL whose fix is setup again", SKIP_SH_1413, async (t) => {
    const s = sandbox(t);
    const log = path.join(s.root, "zcode.log");
    fakeBin(s.root, "zcode", ZC_SLOW_1510(log));
    const res = await runSetup({ home: s.home, pkgDir: s.pkgDir, env: s.env, agents: ["zcode"], runId: "r" });
    const a = res.agents[0];
    assert.equal(a.status, "PASS", JSON.stringify(a, null, 2));
    assert.equal(res.exitCode, 0);
    assert.ok(existsSync(path.join(s.home, ".zcode", "cli", "config.json")), "setup wrote the zcode config");
  });

  test("[#1510] doctor and setup: a zcode plugins list killed at the budget over ZCode's own install record: list WARN names the timeout and installed_plugins.json, setup writes nothing; a record whose installPath is gone stays red", SKIP_SH_1413, async (t) => {
    const s = sandbox(t);
    const log = path.join(s.root, "zcode.log");
    fakeBin(s.root, "zcode", ZC_SLOW_1510(log));
    const installPath = zcodeInstalled1510(s);
    const opts = { home: s.home, pkgDir: s.pkgDir, env: s.env, agents: ["zcode"] };
    const doc = (await runDoctor(opts)).agents[0];
    assert.equal(doc.status, "PASS", JSON.stringify(doc, null, 2));
    const list = doc.checks.find((c) => c.name === "list");
    assert.ok(list && list.ok && list.warn, JSON.stringify(doc.checks, null, 2));
    assert.ok(list.detail.includes("zcode plugins list --json did not answer in 10 s") && list.detail.includes(ZC_RECORD_1510(s)), list.detail);
    const res = await runSetup({ ...opts, runId: "r" });
    assert.equal(res.agents[0].status, "PASS", JSON.stringify(res.agents[0], null, 2));
    assert.deepEqual(res.agents[0].changes, []);
    assert.equal(existsSync(path.join(s.home, ".zcode", "cli", "config.json")), false, "no second hook copy over the native install");
    rmSync(installPath, { recursive: true, force: true });
    const gone = (await runDoctor(opts)).agents[0];
    assert.equal(gone.status, "FAIL", JSON.stringify(gone, null, 2));
  });

  // D-R44-OVERHEAD-WARN-1 (host audit zcode-3): a hook slower than the 15 ms budget is a warning, not a failed install.
  test("[D-R44-OVERHEAD-WARN-1] doctor: hook overhead over the budget is a warning (ok stays true) and the agent still passes", async (t) => {
    const s = sandbox(t);
    const res = await runSetup({ home: s.home, pkgDir: s.pkgDir, env: s.env, agents: ["kiro"], runId: "r" });
    assert.equal(res.agents[0].status, "PASS", JSON.stringify(res.agents[0], null, 2));
    delete s.env.CM_HOOK_OVERHEAD_BUDGET_MS; // sandbox default is 60000 ms; unset means the real 15 ms budget
    const doc = await runDoctor({ home: s.home, pkgDir: s.pkgDir, env: s.env, agents: ["kiro"] });
    const hook = doc.agents[0].checks.find((c) => c.name === "hook");
    assert.ok(hook, JSON.stringify(doc.agents[0]));
    assert.equal(hook.ok, true, JSON.stringify(hook));
    assert.equal(hook.warn === true, hook.overheadP95Ms > OVERHEAD_P95_MS, JSON.stringify(hook)); // over the 15 ms budget: warn, never ok:false
  });

  // D-NI-QWEN-GATE-1: live (qwen 0.26.4, fake provider, e2e/live qwen-fire): with the extension linked and enabled, qwen still
  // ran no hook when settings.json had "disableAllHooks": true (user, project or system file) or when the extension was disabled
  // for the workspace ("Enabled (Workspace): false"); the model saw the full 192 KB. Doctor and setup must FAIL with a one-line fix.
  const WS_LIST = (ws) => EXT_LIST("true").split("Enabled (Workspace): true").join(`Enabled (Workspace): ${ws}`);
  const QWEN_FAKE = (ws) => `case "$1 $2" in\n  "extensions list") printf '${WS_LIST(ws)}' ;;\n  "extensions link") exit 7 ;;\nesac\nexit 0`;

  for (const [where, rel, envKey] of [["user", [".qwen", "settings.json"]], ["system", ["sys", "settings.json"], "QWEN_CODE_SYSTEM_SETTINGS_PATH"]]) {
    for (const [id, setup] of [["doctor", false], ["setup", true]]) {
      test(`[D-NI-QWEN-GATE-1] ${id}: disableAllHooks in the ${where} qwen settings fails and names the file and the fix`, { skip: process.platform === "win32" && "fake agent binaries are sh scripts" }, async (t) => {
        const s = sandbox(t);
        fakeBin(s.root, "qwen", QWEN_FAKE("true"));
        const file = put(path.join(envKey ? s.root : s.home, ...rel), '{\n  // hooks off\n  "disableAllHooks": true\n}\n');
        const env = envKey ? { ...s.env, [envKey]: file } : s.env;
        const o = { home: s.home, pkgDir: s.pkgDir, env, agents: ["qwen"], runId: "r" };
        const res = setup ? await runSetup(o) : await runDoctor(o);
        assert.equal(res.agents[0].status, "FAIL", JSON.stringify(res.agents[0], null, 2));
        const bad = res.agents[0].checks.find((c) => c.name === "hook-registered");
        assert.equal(bad.ok, false);
        assert.equal(bad.detail, `qwen runs no hook: "disableAllHooks" is true in ${file}; set it to false`);
        assert.equal(readFileSync(file, "utf8").includes('"disableAllHooks": true'), true, "the user's settings file is never edited");
      });
    }
  }

  test("[D-NI-QWEN-GATE-1] doctor: a qwen extension disabled for the workspace fails and names the enable command", { skip: process.platform === "win32" && "fake agent binaries are sh scripts" }, async (t) => {
    const s = sandbox(t);
    fakeBin(s.root, "qwen", QWEN_FAKE("false"));
    const doc = await runDoctor({ home: s.home, pkgDir: s.pkgDir, env: s.env, agents: ["qwen"] });
    assert.equal(doc.agents[0].status, "FAIL", JSON.stringify(doc.agents[0], null, 2));
    assert.equal(doc.agents[0].checks.find((c) => c.name === "hook-registered").detail, "qwen runs no hook: context-mode is disabled for this workspace; run qwen extensions enable context-mode");
  });

  test("[D-NI-QWEN-GATE-1] doctor: disableAllHooks false, or absent, in user, project and system files passes", { skip: process.platform === "win32" && "fake agent binaries are sh scripts" }, async (t) => {
    const s = sandbox(t);
    fakeBin(s.root, "qwen", QWEN_FAKE("true"));
    put(path.join(s.home, ".qwen", "settings.json"), '{"disableAllHooks": false}');
    const doc = await runDoctor({ home: s.home, pkgDir: s.pkgDir, env: s.env, agents: ["qwen"] });
    assert.equal(doc.agents[0].status, "PASS", JSON.stringify(doc.agents[0], null, 2));
  });

  test("[D-NI-QWEN-GATE-1] qwenHooksOff: project settings in the working directory, QWEN_HOME, and a file that does not parse", (t) => {
    const s = sandbox(t);
    const proj = path.join(s.root, "proj");
    const pf = put(path.join(proj, ".qwen", "settings.json"), '{"disableAllHooks": true}');
    assert.equal(qwenHooksOff(s.env, s.home, proj), `qwen runs no hook: "disableAllHooks" is true in ${pf}; set it to false`);
    const qh = put(path.join(s.root, "qh", "settings.json"), '{"disableAllHooks": true}');
    assert.equal(qwenHooksOff({ ...s.env, QWEN_HOME: path.join(s.root, "qh") }, s.home, s.root), `qwen runs no hook: "disableAllHooks" is true in ${qh}; set it to false`);
    put(path.join(s.home, ".qwen", "settings.json"), "{ not json");
    assert.equal(qwenHooksOff(s.env, s.home, s.root), undefined, "a file qwen itself cannot read is not our finding");
  });

  // #1546: the real Qwen Code 0.30.2 (temp HOME, one turn against a fake provider that asks for `cat big.log`, 192 KB): with
  // "disableAllHooks": true in the user settings, the first `context-mode setup --agents qwen` said PASS (it links through
  // setupRow -> verifyRow, which ran no qwen gate), doctor then said FAIL with "Fix: context-mode setup --agents qwen", and
  // that setup said FAIL again: the model saw the full output. Qwen 0.30.0 and later turn the key off with their own command,
  // `qwen hooks enable --all [--scope user|workspace]`; 0.29.x has no `hooks` command. Qwen 0.30.2 mergeSettings merges
  // system defaults, user, the workspace (trusted), then system, so the last scope that sets the key wins: user true with
  // project false ran our hook (the model saw the 234-byte ctx_execute redirect).
  // The npm layout: bin/qwen links to @qwen-code/qwen-code/cli-entry.js beside its package.json.
  function qwenAt(s, version) {
    const pkg = path.join(s.root, "npm", "lib", "node_modules", "@qwen-code", "qwen-code");
    const link = path.join(s.root, "bin", "qwen");
    const entry = path.join(pkg, "cli-entry.js");
    put(path.join(pkg, "package.json"), JSON.stringify({ name: "@qwen-code/qwen-code", version, bin: { qwen: "cli-entry.js" } }));
    put(entry, readFileSync(link, "utf8"));
    chmodSync(entry, 0o755);
    rmSync(link);
    symlinkSync(entry, link);
    return s;
  }
  const OFF = '{\n  "disableAllHooks": true\n}\n';
  const setToFalse = (file) => [`qwen runs no hook: "disableAllHooks" is true in ${file}; set it to false`, `set "disableAllHooks" to false in ${file}`];

  for (const where of ["user", "system"]) {
    test(`[#1546] setup: a first qwen setup with disableAllHooks true in the ${where} settings links, then FAILs with doctor's detail and fix, takes the link back and keeps the file`, { skip: process.platform === "win32" && "fake agent binaries are sh scripts" }, async (t) => {
      const s = sandbox(t);
      const log = path.join(s.root, "qwen.log");
      const record = fakeQwenR129(s, log, { slow: "none" });
      const file = put(where === "user" ? path.join(s.home, ".qwen", "settings.json") : path.join(s.root, "sys", "settings.json"), OFF);
      const env = where === "user" ? s.env : { ...s.env, QWEN_CODE_SYSTEM_SETTINGS_PATH: file };
      const res = await runSetup({ home: s.home, pkgDir: s.pkgDir, env, agents: ["qwen"], runId: "first" });
      const a = res.agents[0];
      assert.equal(a.status, "FAIL", JSON.stringify(a, null, 2));
      const [detail, fix] = setToFalse(file);
      assert.equal(a.checks.find((c) => c.name === "hook-registered")?.detail, detail, JSON.stringify(a.checks));
      assert.equal(a.fix, fix, "the fix is the setting, not a setup that gives the same FAIL");
      assert.ok(readFileSync(log, "utf8").includes(`extensions link ${s.pkgDir}`), "the first setup links");
      assert.equal(existsSync(record), false, "the rollback takes the link back");
      assert.equal(readFileSync(file, "utf8"), OFF, "the user's settings file is never edited");
    });
  }

  test("[#1546] doctor and a first setup: Qwen 0.30.0 and later name qwen hooks enable --all for the scope; the system file and Qwen 0.29.10 name the setting in that file", { skip: process.platform === "win32" && "fake agent binaries are sh scripts" }, async (t) => {
    const ON = (scope) => [`run qwen hooks enable --all${scope}`, `qwen hooks enable --all${scope}`];
    for (const [version, where, tail] of [
      ["0.30.0", "user", ON("")], ["0.30.2", "user", ON("")], ["0.30.2", "project", ON(" --scope workspace")],
      ["0.30.2", "system", undefined], ["0.29.10", "user", undefined], ["0.29.10", "project", undefined],
    ]) {
      for (const id of ["doctor", "setup"]) {
        const s = sandbox(t);
        if (id === "doctor") fakeBin(s.root, "qwen", QWEN_FAKE("true")); else fakeQwenR129(s, path.join(s.root, "qwen.log"), { slow: "none" });
        qwenAt(s, version);
        const proj = path.join(s.root, "proj");
        mkdirSync(proj, { recursive: true });
        const file = put({ user: path.join(s.home, ".qwen", "settings.json"), project: path.join(proj, ".qwen", "settings.json"), system: path.join(s.root, "sys", "settings.json") }[where], OFF);
        const env = where === "system" ? { ...s.env, QWEN_CODE_SYSTEM_SETTINGS_PATH: file } : s.env;
        const o = { home: s.home, pkgDir: s.pkgDir, env, cwd: proj, agents: ["qwen"], runId: "v" };
        const a = (id === "setup" ? await runSetup(o) : await runDoctor(o)).agents[0];
        const at = `${id} ${version} ${where}`;
        assert.equal(a.status, "FAIL", `${at}: ${JSON.stringify(a, null, 2)}`);
        const [detail, fix] = tail ? [`qwen runs no hook: "disableAllHooks" is true in ${file}; ${tail[0]}`, tail[1]] : setToFalse(file);
        assert.equal(a.checks.find((c) => c.name === "hook-registered")?.detail, detail, `${at}: ${JSON.stringify(a.checks)}`);
        assert.equal(a.fix, fix, at);
        assert.equal(readFileSync(file, "utf8"), OFF, `${at}: the user's settings file is never edited`);
      }
    }
  });

  test("[#1546] qwenHooksOff: the last qwen scope that sets disableAllHooks wins (system defaults, user, project, system), as Qwen Code 0.30.2 mergeSettings", (t) => {
    const s = sandbox(t);
    const proj = path.join(s.root, "proj");
    const files = { defaults: path.join(s.root, "sys", "system-defaults.json"), user: path.join(s.home, ".qwen", "settings.json"),
      project: path.join(proj, ".qwen", "settings.json"), system: path.join(s.root, "sys", "settings.json") };
    const env = { ...s.env, QWEN_CODE_SYSTEM_SETTINGS_PATH: files.system };
    for (const [set, wins] of [
      [{ user: true, project: false }, undefined], // live 0.30.2: the hook ran
      [{ user: false, project: true }, "project"],
      [{ user: true, system: false }, undefined],
      [{ project: false, system: true }, "system"],
      [{ defaults: true }, "defaults"],
      [{ defaults: true, user: false }, undefined],
      [{ defaults: false, user: true }, "user"],
    ]) {
      for (const f of Object.values(files)) rmSync(f, { force: true });
      for (const [k, v] of Object.entries(set)) put(files[k], JSON.stringify({ disableAllHooks: v }));
      assert.equal(qwenHooksOff(env, s.home, proj), wins && setToFalse(files[wins])[0], JSON.stringify(set));
    }
  });

  // GEM-WIN-1, CP-WIN-4 (D-WIN-BOM-2): the BOM + CRLF fixture for the two JSON hook files that are not codex's:
  // gemini's ~/.gemini/settings.json (mode drop) and copilot-cli's ~/.copilot/hooks/context-mode.json (mode rewrite).
  // Windows PowerShell 5 `Set-Content -Encoding UTF8` and Notepad write exactly these bytes.
  for (const [id, rel, v1, check] of [
    ["gemini", [".gemini", "settings.json"], { theme: "dark", hooks: { BeforeTool: [{ hooks: [{ type: "command", command: "context-mode hook gemini BeforeTool" }] }], AfterTool: [{ hooks: [{ type: "command", command: "my-own-hook" }] }] } },
      (doc) => { assert.equal(doc.theme, "dark"); assert.equal(JSON.stringify(doc.hooks).includes("context-mode hook gemini"), false); assert.ok(JSON.stringify(doc.hooks).includes("my-own-hook")); }],
    ["copilot-cli", [".copilot", "hooks", "context-mode.json"], { version: 1, hooks: { sessionEnd: [{ type: "command", bash: "my-own-hook" }] } },
      (doc) => { assert.ok(JSON.stringify(doc.hooks).includes("hook.mjs")); assert.ok(JSON.stringify(doc.hooks).includes("my-own-hook")); }],
  ]) {
    test(`setup: ${id} hook file with a BOM and CRLF parses, is edited, keeps its layout; remove gives the original bytes back (GEM-WIN-1, CP-WIN-4)`, { skip: process.platform === "win32" && "fake agent binaries are sh scripts" }, async (t) => {
      const s = sandbox(t);
      const bin = id === "gemini" ? "gemini" : "copilot";
      const state = path.join(s.root, "agent.state");
      fakeBin(s.root, bin, id === "gemini"
        ? `case "$1 $2" in\n  "extensions list") if [ -f "${state}" ]; then echo "context-mode (2.0.0)" >&2; fi ;;\n  "extensions link") touch "${state}" ;;\n  "extensions uninstall") rm -f "${state}" ;;\nesac\nexit 0`
        : `case "$1 $2" in\n  "mcp list") if [ -f "${state}" ]; then echo "context-mode"; fi ;;\n  "mcp add") touch "${state}" ;;\n  "mcp remove") rm -f "${state}" ;;\nesac\nexit 0`);
      const raw = "﻿" + JSON.stringify(v1, null, 2).split("\n").join("\r\n") + "\r\n";
      const file = put(path.join(s.home, ...rel), raw);
      const res = await runSetup({ home: s.home, pkgDir: s.pkgDir, env: s.env, agents: [id], runId: "r1" });
      assert.equal(res.agents[0].status, "PASS", JSON.stringify(res.agents[0], null, 2));
      const out = readFileSync(file, "utf8");
      assert.equal(out.charCodeAt(0), 0xfeff, "BOM kept");
      assert.equal(out.split("\r\n").join("").includes("\n"), false, "every line end is CRLF");
      check(JSON.parse(out.slice(1)));
      const rm = await runRemove({ home: s.home, env: s.env, runId: "r1" });
      assert.equal(rm.exitCode, 0, JSON.stringify(rm, null, 2));
      assert.equal(readFileSync(file, "utf8"), raw);
    });
  }

  // Q-WIN-2: the "drop" hook files (claude-code, gemini, qwen settings.json) written by PowerShell 5 or Notepad carry a
  // BOM and CRLF. The v1 hook entry is removed, the user's entries, the BOM and the CRLF stay. Runs on every OS: the bytes
  // are built in the test; only the fake qwen binary is an sh script, so the file is also planned through --dry-run.
  test("setup: a qwen settings.json with a BOM and CRLF loses its v1 hook entry and keeps both (Q-WIN-2)", { skip: process.platform === "win32" && "fake agent binaries are sh scripts" }, async (t) => {
    const s = sandbox(t);
    const state = path.join(s.root, "qwen.state");
    fakeBin(s.root, "qwen", `case "$1 $2" in
  "extensions list") if [ -f "${state}" ]; then echo "context-mode (2.0.0)"; fi ;;
  "extensions link") read a; touch "${state}" ;;
esac
exit 0`);
    const raw = "﻿" + JSON.stringify({ theme: "dark", hooks: { PreToolUse: [{ hooks: [{ type: "command", command: "context-mode hook qwen PreToolUse" }] }], Stop: [{ hooks: [{ type: "command", command: "my-own-hook" }] }] } }, null, 2).split("\n").join("\r\n") + "\r\n";
    const file = put(path.join(s.home, ".qwen", "settings.json"), raw);
    const res = await runSetup({ home: s.home, pkgDir: s.pkgDir, env: s.env, agents: ["qwen"], runId: "r1" });
    assert.equal(res.exitCode, 0, JSON.stringify(res, null, 2));
    const out = readFileSync(file, "utf8");
    assert.equal(out.charCodeAt(0), 0xfeff, "BOM kept");
    assert.equal(out.split("\r\n").join("").includes("\n"), false, "every line end is CRLF");
    const doc = JSON.parse(out.slice(1));
    assert.equal(doc.theme, "dark");
    assert.deepEqual(doc.hooks.PreToolUse, [], "v1 entry removed");
    assert.equal(doc.hooks.Stop[0].hooks[0].command, "my-own-hook");
    const rm = await runRemove({ home: s.home, env: s.env, runId: "r1" });
    assert.equal(rm.exitCode, 0);
    assert.equal(readFileSync(file, "utf8"), raw, "rollback restores the bytes");
  });

  // CP-WIN-5 (D-HOOKFLAT-1): copilot-cli's context-mode.json is flat: hooks.<event>[] = {type,command,...}, with no inner
  // hooks array. A v1 hook command in a flat entry must be rewritten like one in a nested group. Runs on every OS.
  test("setup: copilot-cli flat hook file loses its v1 hook command and keeps the user entry (CP-WIN-5)", { skip: process.platform === "win32" && "fake agent binaries are sh scripts" }, async (t) => {
    const s = sandbox(t);
    const state = path.join(s.root, "copilot.state");
    fakeBin(s.root, "copilot", `case "$1 $2" in\n  "mcp list") if [ -f "${state}" ]; then echo "context-mode"; fi ;;\n  "mcp add") touch "${state}" ;;\n  "mcp remove") rm -f "${state}" ;;\nesac\nexit 0`);
    const v1 = { version: 1, hooks: {
      sessionStart: [{ type: "command", command: "context-mode hook copilot-cli sessionStart" }, { type: "command", command: "my-own-hook" }],
      sessionEnd: [{ type: "command", command: "my-own-end" }],
    } };
    const raw = JSON.stringify(v1, null, 2) + "\n";
    const file = put(path.join(s.home, ".copilot", "hooks", "context-mode.json"), raw);
    const res = await runSetup({ home: s.home, pkgDir: s.pkgDir, env: s.env, agents: ["copilot-cli"], runId: "r1" });
    assert.equal(res.agents[0].status, "PASS", JSON.stringify(res.agents[0], null, 2));
    const text = readFileSync(file, "utf8");
    assert.equal(text.includes("context-mode hook copilot-cli"), false, "v1 command gone: " + text);
    const doc = JSON.parse(text);
    const start = doc.hooks.sessionStart.map((e) => e.command);
    assert.ok(start.includes("my-own-hook"), "user entry stays");
    assert.equal(start.filter((c) => c.includes("hook.mjs")).length, 1, "one v2 command, no duplicate: " + JSON.stringify(start));
    assert.equal(doc.hooks.sessionEnd.some((e) => e.command === "my-own-end"), true);
    const rm = await runRemove({ home: s.home, env: s.env, runId: "r1" });
    assert.equal(rm.exitCode, 0, JSON.stringify(rm, null, 2));
    assert.equal(readFileSync(file, "utf8"), raw, "remove gives the original bytes back");
  });

  // D-WIN-EXITCRASH-1: gemini-cli 0.66.0 on Windows links the extension, prints "linked successfully", then dies on exit with
  // 0xC0000409 (3221226505, STACK_BUFFER_OVERRUN). The work is done; the host's own list command is the judge.
  test("installExitOk: only the Windows exit-time crash code is forgiven, and only when the host lists the plugin (D-WIN-EXITCRASH-1)", () => {
    assert.equal(installExitOk(0, false, "win32"), true);
    assert.equal(installExitOk(1, true, "win32"), false, "an ordinary failure stays a failure");
    assert.equal(installExitOk(3221226505, false, "win32"), false, "crash and not listed: failed");
    assert.equal(installExitOk(3221226505, true, "win32"), true, "crash and listed: installed");
    assert.equal(installExitOk(3221226505, true, "linux"), false, "the code means nothing off Windows");
    assert.equal(installExitOk(null, true, "win32"), false);
  });
});

describe("ADR-0019 no-regex rule for src/setup", { concurrency: CONC }, () => {
  // No regex in the setup runtime (rule: no regex as a mechanism). The TypeScript parser finds the nodes.
  // CP-WIN-6: spawn-bin.ts quotes with a char loop; the leftovers in print.ts and engine.ts went the same way.

  const FILES = [...readdirSync("src/setup").filter((f) => f.endsWith(".ts")).map((f) => `src/setup/${f}`), "src/core/sandbox/path-entries.ts"];

  function regexNodes(path) {
    const sf = ts.createSourceFile(path, readFileSync(path, "utf8"), ts.ScriptTarget.Latest, true);
    const found = [];
    const visit = (node) => {
      if (node.kind === ts.SyntaxKind.RegularExpressionLiteral) found.push(node.getText(sf));
      if ((ts.isNewExpression(node) || ts.isCallExpression(node)) && ts.isIdentifier(node.expression) && node.expression.text === "RegExp") found.push(node.getText(sf));
      ts.forEachChild(node, visit);
    };
    visit(sf);
    return found;
  }

  for (const path of FILES) {
    test("no regex literal or RegExp call in " + path, () => {
      assert.deepEqual(regexNodes(path), []);
    });
  }

  test("shellWord: safe words stay bare, everything else is single-quoted (same output as before)", () => {
    for (const w of ["abc", "a/b-c.d", "x=1", "a@b+c", "50%", "C:/x", "a,b", "A_9"]) assert.equal(shellWord(w), w);
    assert.equal(shellWord(""), "''");
    assert.equal(shellWord("a b"), "'a b'");
    assert.equal(shellWord("it's"), `'it'"'"'s'`);
    assert.equal(shellWord("C:\\x"), "'C:\\x'");
    assert.equal(shellWord("a$b"), "'a$b'");
    assert.equal(shellWord("é"), "'é'");
  });
});

  // serial: runSetup and runDoctor share in-process state
describe("ADR-0019 and ADR-0023: JSONC host files (VS Code mcp.json, opencode.json)", () => {
  // VS-WIN-5 (D-WIN-JSONC-1). VS Code reads its user-profile mcp.json and OpenCode reads opencode.json as JSONC (comments,
  // trailing commas), so setup and doctor must accept such a file and keep the user's comments byte for byte.


  const REPO = path.resolve(import.meta.dirname, "..");

  function sandbox(t) {
    const root = mkdtempSync(path.join(tmpdir(), "cm-jsonc-"));
    t.after(() => rmSync(root, { recursive: true, force: true }));
    const home = path.join(root, "home");
    const pkgDir = path.join(root, "pkg");
    mkdirSync(home, { recursive: true });
    mkdirSync(pkgDir, { recursive: true });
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
    for (const sub of ["skills", "pi/skills", "claude-code/skills"]) for (const k of ["ctx-doctor", "ctx-stats", "ctx-upgrade"]) cpSync(path.join(REPO, "skills", k), path.join(pkgDir, sub, k), { recursive: true });
    return { home, pkgDir, env: { PATH: "/usr/bin:/bin", HOME: home, USERPROFILE: home, CM_HOOK_OVERHEAD_BUDGET_MS: "60000" } };
  }

  const COMMENTED = `{
  // my servers
  "servers": {
    /* keep this one */
    "other": { "command": "other-server", },
  },
}
`;

  test("VS-WIN-5: vscode mcp.json with comments and trailing commas is set up, comments kept, doctor passes", async (t) => {
    const s = sandbox(t);
    const file = path.join(vscodeUserDirOf(s.env, s.home), "mcp.json"); // D-WIN-VSCODE-MCP-1
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, COMMENTED);
    const res = await runSetup({ home: s.home, pkgDir: s.pkgDir, env: s.env, agents: ["vscode"], runId: "j" });
    assert.equal(res.exitCode, 0, JSON.stringify(res.agents));
    const text = readFileSync(file, "utf8");
    assert.ok(text.includes("// my servers") && text.includes("/* keep this one */"), "the user's comments stay");
    assert.ok(text.includes('"context-mode"'), "the own entry is written");
    const doc = await runDoctor({ home: s.home, pkgDir: s.pkgDir, env: s.env, agents: ["vscode"] });
    assert.equal(doc.exitCode, 0, JSON.stringify(doc.agents));
  });

  test("VS-WIN-5: a commented opencode.json (MCP entry and plugin list) is read as JSONC and keeps its comments", async (t) => {
    const s = sandbox(t);
    const file = path.join(s.home, ".config", "opencode", "opencode.json");
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, `{\n  // mine\n  "theme": "dark",\n}\n`);
    const res = await runSetup({ home: s.home, pkgDir: s.pkgDir, env: s.env, agents: ["opencode"], runId: "o" });
    assert.equal(res.exitCode, 0, JSON.stringify(res.agents));
    const text = readFileSync(file, "utf8");
    assert.ok(text.includes("// mine") && text.includes('"context-mode"') && text.includes('"plugin"'), text);
    const doc = await runDoctor({ home: s.home, pkgDir: s.pkgDir, env: s.env, agents: ["opencode"] });
    assert.ok(!JSON.stringify(doc.agents).includes("does not parse"), JSON.stringify(doc.agents));
  });

  // D-R133-OC-JSONC-1 (#1497): OpenCode reads opencode.jsonc too, and of the two files in its config dir it loads
  // opencode.jsonc last (2.x source order) and takes its plugin list alone (1.19.5 `debug config --pure`). Setup writes
  // into the opencode.jsonc that is there (#849, readHostConfig), keeps its comments and adds no opencode.json.
  const OC_JSONC = '// my settings\n{\n  "$schema": "https://opencode.ai/config.json",\n  "plugin": ["@tarquinen/opencode-dcp@latest"], // keep me\n}\n';
  const ownPlugins = (doc, pkgDir) => (doc.plugin ?? []).filter((e) => e === pkgDir);

  test("#1497: setup writes the MCP entry and the plugin entry into an existing opencode.jsonc, keeps its comments, adds no opencode.json", async (t) => {
    const s = sandbox(t);
    const dir = path.join(s.home, ".config", "opencode");
    const jsonc = path.join(dir, "opencode.jsonc");
    mkdirSync(dir, { recursive: true });
    writeFileSync(jsonc, OC_JSONC);
    const res = await runSetup({ home: s.home, pkgDir: s.pkgDir, env: s.env, agents: ["opencode"], runId: "j1497" });
    assert.equal(res.exitCode, 0, JSON.stringify(res.agents));
    assert.equal(existsSync(path.join(dir, "opencode.json")), false, "no opencode.json next to the opencode.jsonc");
    const text = readFileSync(jsonc, "utf8");
    assert.ok(text.includes("// my settings") && text.includes("// keep me"), text);
    const doc = parseHostConfig("opencode", jsonc, text, "jsonc");
    assert.deepEqual(doc.plugin, ["@tarquinen/opencode-dcp@latest", s.pkgDir], text);
    assert.equal(doc.mcp?.["context-mode"]?.type, "local", text);
  });

  test("#1497: setup --repair moves the own entries from opencode.json into opencode.jsonc and keeps the user keys of both files", async (t) => {
    const s = sandbox(t);
    const dir = path.join(s.home, ".config", "opencode");
    const json = path.join(dir, "opencode.json");
    const jsonc = path.join(dir, "opencode.jsonc");
    mkdirSync(dir, { recursive: true });
    writeFileSync(jsonc, OC_JSONC);
    // The file setup 2.2.17 wrote beside the opencode.jsonc, plus a key the user added later.
    writeFileSync(json, JSON.stringify({ theme: "dark", mcp: { "context-mode": { type: "local", command: [SETUP_NODE, path.join(s.pkgDir, "server.mjs"), "--agent", "opencode"], enabled: true } }, plugin: [s.pkgDir] }, null, 2) + "\n");
    const res = await runSetup({ home: s.home, pkgDir: s.pkgDir, env: s.env, agents: ["opencode"], runId: "r1497" });
    assert.equal(res.exitCode, 0, JSON.stringify(res.agents));
    const text = readFileSync(jsonc, "utf8");
    assert.ok(text.includes("// my settings") && text.includes("// keep me"), text);
    const doc = parseHostConfig("opencode", jsonc, text, "jsonc");
    assert.deepEqual(doc.plugin, ["@tarquinen/opencode-dcp@latest", s.pkgDir], text);
    assert.equal(doc.mcp?.["context-mode"]?.type, "local", text);
    const old = JSON.parse(readFileSync(json, "utf8"));
    assert.equal(old.theme, "dark", "the user key in opencode.json stays");
    assert.equal(old.mcp?.["context-mode"], undefined, JSON.stringify(old));
    assert.deepEqual(ownPlugins(old, s.pkgDir), [], JSON.stringify(old));
  });
});

// D-CI-D3-PACE-1: the gate failed on unchanged code when Windows gave it a slow runner (4 of 44 node 24 jobs, two before
// #1424): over those jobs its reading followed the start time of bare Node (correlation 0.92). The fixture holds the start
// times of bare Node, the fixed reference script and the hook on 8 of those runners, slow and fast, 200 rounds each.
describe("ADR-0019 D3: the hook overhead gate reads the hook, not the runner (D-CI-D3-PACE-1)", () => {
  const { runners } = JSON.parse(readFileSync(new URL("../e2e/fixtures/hook-overhead-windows.json", import.meta.url), "utf8"));
  const [BOUND_MS, LEG] = [18, "win32 24"];
  const mid = (xs) => [...xs].sort((a, b) => a - b)[xs.length >> 1];
  /** What the gate reads on each runner for a hook whose start times are `change(ms, call, runner)`. */
  const readings = (change) => runners.map((r) => overheadOf({ bare: r.bare, ref: r.ref, hook: r.cc.map((ms, i) => change(ms, i, r)) }, LEG));
  const list = (xs) => xs.map((x) => x.toFixed(1)).join(" ");

  test("the same hook passes on every recorded runner, and its reading spreads by less than 2.5 ms", () => {
    const now = readings((ms) => ms);
    assert.ok(now.every((x) => x <= BOUND_MS), list(now));
    assert.ok(Math.max(...now) - Math.min(...now) < 2.5, list(now));
  });

  test("a hook with 25% more work of its own fails on every recorded runner", () => {
    const slower = readings((ms, _, r) => ms + 0.25 * (mid(r.cc) - mid(r.bare)));
    assert.ok(slower.every((x) => x > BOUND_MS), list(slower));
  });

  test("a hook that waits 5 ms at its start fails on every recorded runner", () => {
    const waits = readings((ms) => ms + 5);
    assert.ok(waits.every((x) => x > BOUND_MS), list(waits));
  });

  test("a hook that is 25 ms slower on one call in ten fails on every recorded runner", () => {
    const tail = readings((ms, i) => ms + (i % 10 === 3 ? 25 : 0));
    assert.ok(tail.every((x) => x > BOUND_MS), list(tail));
  });

  test("a leg with no measured pace is read as before: the lowest batch p95, in whole ms", () => {
    const [r] = runners;
    const batches = Array.from({ length: 5 }, (_, b) => Math.round(p95(r.cc.slice(b * BATCH, (b + 1) * BATCH))) - Math.round(p95(r.bare.slice(b * BATCH, (b + 1) * BATCH))));
    assert.equal(overheadOf({ bare: r.bare, ref: r.ref, hook: r.cc }, "linux 24"), Math.min(...batches));
  });

  // PACE_MS holds for this text only: a change to it needs new start times from Windows.
  test("the reference script is the one the pace was measured with", () => {
    assert.equal(createHash("sha256").update(referenceScript()).digest("hex"), "fc1f961905bc3de5dc6f8c387c4a80055314f68848b2b466171a4f6529e57900");
  });

  test("a load burst over one batch of rounds does not decide", () => {
    for (let from = 0; from < runners[0].cc.length; from += BATCH) {
      const burst = (xs) => xs.map((ms, i) => ms + (i >= from && i < from + BATCH ? 60 : 0)); // a round starts all three in turn
      const now = runners.map((r) => overheadOf({ bare: burst(r.bare), ref: burst(r.ref), hook: burst(r.cc) }, LEG));
      assert.ok(now.every((x) => x <= BOUND_MS), `burst on rounds ${from}-${from + BATCH - 1}: ${list(now)}`);
    }
  });
});
