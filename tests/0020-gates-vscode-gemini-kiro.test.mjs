// ADR-0020: hook gates for VS Code, Gemini CLI and Kiro.
// Area: 0020-gates-vscode-gemini-kiro (docs/architecture/TEST-LAYOUT.md).
// Merged by ADR-0024 from 3 files (see docs/architecture/TEST-LAYOUT.md). One describe block per old file; test names are unchanged.
// vscode-gate and gemini-gate are serial because their tests call process.chdir; kiro-gate runs concurrently.

import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { TOOL_ORDER } from "../src/core/contracts/constants.ts";
import { vscodeUserDirOf } from "../src/core/project/config-dir.ts";
import { runDoctor as doctorCall, runSetup as setupCall } from "../src/setup/index.ts";
import { inFlight } from "./_lib/timing.mjs";
import { vscodeSettingsGate } from "../src/setup/vscode-gate.ts";

// Every setup and doctor call of this file, counted while in flight (see the last block).
const verifies = inFlight();
const runSetup = verifies.wrap(setupCall);
const runDoctor = verifies.wrap(doctorCall);

describe("ADR-0020 VS Code gate (D-NI-VSCODE-GATE-1)", () => {
  // serial: tests call process.chdir.
  // D-NI-VSCODE-GATE-1: conditions under which VS Code (microsoft/vscode main, 1.144.0 bundle) has our hook file
  // ~/.copilot/hooks/context-mode-vscode.json but loads no hook (promptsServiceImpl.ts getHooks: `useChatHooks &&
  // isWorkspaceTrusted && areAgentHooksAllowed`; PromptsConfig.getLocationsValue + getPromptSourceFolders):
  //   - chat.useHooks is false (user settings.json, or the workspace .vscode/settings.json);
  //   - chat.hookFilesLocations is set and leaves out "~/.copilot/hooks" (a configured object replaces the defaults);
  //   - managed-settings.json (GitHubCopilot) has allowManagedHooksOnly or strictPluginOnlyCustomization true.
  // Doctor and setup only read these files; they never write a user's setting.


  function fakePkg(root) {
    const dir = path.join(root, "pkg");
    mkdirSync(dir, { recursive: true });
    writeFileSync(path.join(dir, "server.mjs"), `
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
    writeFileSync(path.join(dir, "hook.mjs"), `let s = ""; process.stdin.on("data", (d) => { s += d; }); process.stdin.on("end", () => { const p = JSON.parse(s); if (!JSON.stringify(p).includes("context-mode-doctor-hook-runs")) return; const t = "deny: run ctx_execute; ctx_search( finds the rest"; process.stderr.write(t + "\\n"); process.stdout.write(JSON.stringify({ decision: "deny", reason: t })); });\n`);
    writeFileSync(path.join(dir, "package.json"), JSON.stringify({ name: "context-mode", version: "2.0.0" }));
    const skills = path.join(import.meta.dirname, "..", "skills");
    for (const rel of ["skills", path.join("pi", "skills"), path.join("claude-code", "skills")]) cpSync(skills, path.join(dir, rel), { recursive: true });
    return dir;
  }

  function sandbox(t) {
    const root = mkdtempSync(path.join(tmpdir(), "cm-vsgate-"));
    t.after(() => rmSync(root, { recursive: true, force: true }));
    const home = path.join(root, "home");
    mkdirSync(home, { recursive: true });
    const pkgDir = fakePkg(root);
    const env = { PATH: "/usr/bin:/bin", HOME: home, USERPROFILE: home, CM_HOOK_OVERHEAD_BUDGET_MS: "60000" };
    const user = path.join(vscodeUserDirOf(env, home), "settings.json");
    return { root, home, pkgDir, env, user };
  }

  function put(file, value) {
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, typeof value === "string" ? value : JSON.stringify(value, null, 2));
    return file;
  }

  async function setup(s) {
    const res = await runSetup({ home: s.home, pkgDir: s.pkgDir, env: s.env, agents: ["vscode"], runId: "r1" });
    return res.agents[0];
  }
  async function doctor(s) {
    const doc = await runDoctor({ home: s.home, pkgDir: s.pkgDir, env: s.env, agents: ["vscode"] });
    return doc.agents[0];
  }
  const regDetail = (a) => a.checks.find((c) => c.name === "hook-registered")?.detail ?? "";
  const HOOKS_DIR = "~/.copilot/hooks";

  test("[D-NI-VSCODE-GATE-1] baseline: no gating setting -> setup and doctor PASS", async (t) => {
    const s = sandbox(t);
    assert.equal((await setup(s)).status, "PASS");
    assert.equal((await doctor(s)).status, "PASS");
  });

  test("[D-NI-VSCODE-GATE-1] baseline: chat.useHooks true, locations that keep ~/.copilot/hooks -> PASS", async (t) => {
    for (const settings of [{ "chat.useHooks": true }, { "chat.hookFilesLocations": { [HOOKS_DIR]: true, ".github/hooks": false } }, { "chat.hookFilesLocations": { ".github/hooks": true, [HOOKS_DIR]: true } }]) {
      const s = sandbox(t);
      put(s.user, settings);
      const a = await setup(s);
      assert.equal(a.status, "PASS", `${JSON.stringify(settings)} ${JSON.stringify(a, null, 2)}`);
    }
  });

  test("[D-NI-VSCODE-GATE-1] doctor: chat.useHooks false in the user settings is a FAIL that names the file and the fix", async (t) => {
    const s = sandbox(t);
    assert.equal((await setup(s)).status, "PASS");
    put(s.user, '{\n  // keep\n  "chat.useHooks": false,\n}\n');
    const a = await doctor(s);
    assert.equal(a.status, "FAIL", JSON.stringify(a, null, 2));
    assert.ok(regDetail(a).includes(s.user) && regDetail(a).includes("chat.useHooks"), regDetail(a));
    assert.ok(regDetail(a).includes("true"), regDetail(a));
  });

  test("[D-NI-VSCODE-GATE-1] setup: chat.useHooks false makes setup FAIL (hooks would never run)", async (t) => {
    const s = sandbox(t);
    put(s.user, { "chat.useHooks": false });
    const a = await setup(s);
    assert.equal(a.status, "FAIL", JSON.stringify(a, null, 2));
    assert.ok(String(a.reason).includes("chat.useHooks"), a.reason);
  });

  test("[#1615] D-1615-GATE-FIX-1: chat.useHooks false: doctor and setup print the setting to change as the Fix, not setup", async (t) => {
    const want = (s) => `set chat.useHooks to true in ${s.user}`;
    const s = sandbox(t);
    assert.equal((await setup(s)).status, "PASS");
    put(s.user, { "chat.useHooks": false });
    const d = await doctor(s);
    assert.equal(d.status, "FAIL", JSON.stringify(d, null, 2));
    assert.equal(d.fix, want(s));
    const s2 = sandbox(t);
    put(s2.user, { "chat.useHooks": false });
    const a = await setup(s2);
    assert.equal(a.status, "FAIL", JSON.stringify(a, null, 2));
    assert.equal(a.fix, want(s2));
  });

  test("[D-NI-VSCODE-GATE-1] doctor: chat.useHooks false in the workspace .vscode/settings.json wins over the user value", async (t) => {
    const s = sandbox(t);
    put(s.user, { "chat.useHooks": true });
    const ws = path.join(s.root, "project");
    put(path.join(ws, ".vscode", "settings.json"), { "chat.useHooks": false });
    const before = process.cwd();
    process.chdir(ws);
    try {
      assert.equal(vscodeSettingsGate(s.env, s.home, ws, path.join(s.root, "none.json"))?.detail.includes(path.join(".vscode", "settings.json")), true);
      // the reverse: a workspace true wins over a user false
      put(s.user, { "chat.useHooks": false });
      put(path.join(ws, ".vscode", "settings.json"), { "chat.useHooks": true });
      assert.equal(vscodeSettingsGate(s.env, s.home, ws, path.join(s.root, "none.json")), undefined);
    } finally { process.chdir(before); }
  });

  for (const locations of [{}, { ".github/hooks": true }, { [HOOKS_DIR]: false }, { [HOOKS_DIR]: false, ".github/hooks": true }]) {
    test(`[D-NI-VSCODE-GATE-1] doctor: chat.hookFilesLocations ${JSON.stringify(locations)} leaves out ~/.copilot/hooks -> FAIL`, async (t) => {
      const s = sandbox(t);
      assert.equal((await setup(s)).status, "PASS");
      put(s.user, { "chat.hookFilesLocations": locations });
      const a = await doctor(s);
      assert.equal(a.status, "FAIL", JSON.stringify(a, null, 2));
      assert.ok(regDetail(a).includes(s.user) && regDetail(a).includes("chat.hookFilesLocations") && regDetail(a).includes(HOOKS_DIR), regDetail(a));
    });
  }

  test("[D-NI-VSCODE-GATE-1] gate: managed-settings.json allowManagedHooksOnly or strictPluginOnlyCustomization true -> one line naming the file", async (t) => {
    for (const key of ["allowManagedHooksOnly", "strictPluginOnlyCustomization"]) {
      const s = sandbox(t);
      const managed = put(path.join(s.root, "managed-settings.json"), { [key]: true });
      const gate = vscodeSettingsGate(s.env, s.home, s.root, managed);
      const line = gate?.detail;
      assert.ok(line && line.includes(managed) && line.includes(key), String(line));
      assert.equal(gate.fix, `an administrator must change ${key} in ${managed}`); // #1615
    }
    const s = sandbox(t);
    const off = put(path.join(s.root, "managed-settings.json"), { allowManagedHooksOnly: false, strictPluginOnlyCustomization: false });
    assert.equal(vscodeSettingsGate(s.env, s.home, s.root, off), undefined);
  });

  test("[D-NI-VSCODE-GATE-1] gate: an unreadable or missing settings file is the host's to report, the gate stays silent", async (t) => {
    const s = sandbox(t);
    put(s.user, "{ not json");
    assert.equal(vscodeSettingsGate(s.env, s.home, s.root, path.join(s.root, "none.json")), undefined);
  });
});

describe("ADR-0020 Gemini gate (D-NI-GEMINI-GATE-1)", () => {
  // serial: tests call process.chdir.
  // D-NI-GEMINI-GATE-1: gemini-cli 0.66.0 runs an extension hook only when (a) the extension is enabled for the user AND the
  // workspace scope (`Enabled (Workspace):` in `gemini extensions list`), (b) merged settings hooksConfig.enabled is not false
  // (system > workspace > user), (c) the hook command is not in hooksConfig.disabled (union of all scopes), (d) no admin
  // setting turns extensions off. Live (temp HOME, fake local model): each of these made the real binary skip our hook, and
  // `gemini extensions list` still showed the extension enabled for the user. Doctor and setup must FAIL with a one-line fix.


  const SKIP_SH = { skip: process.platform === "win32" && "fake agent binaries are sh scripts" };
  const HOOK_CMD = (dir) => `node "${path.join(dir, "hook.mjs")}" --agent gemini`;

  function fakePkg(root) {
    const dir = path.join(root, "pkg");
    mkdirSync(dir, { recursive: true });
    writeFileSync(path.join(dir, "server.mjs"), `
import { createInterface } from "node:readline";
const tools = ${JSON.stringify([...TOOL_ORDER])};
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
    const skills = path.join(import.meta.dirname, "..", "skills");
    for (const rel of ["skills", path.join("pi", "skills"), path.join("claude-code", "skills")]) cpSync(skills, path.join(dir, rel), { recursive: true });
    return dir;
  }

  // The real 0.66.0 `gemini extensions list` text (stderr), with the two scope lines.
  const LIST = (user, workspace) => `✓ context-mode (2.0.0)\n ID: x\n Path: /x\n Source: /x (Type: link)\n Enabled (User): ${user}\n Enabled (Workspace): ${workspace}\n MCP servers:\n  context-mode\n`;

  function sandbox(t, { user = true, workspace = true } = {}) {
    const root = mkdtempSync(path.join(tmpdir(), "cm-gemgate-"));
    t.after(() => rmSync(root, { recursive: true, force: true }));
    const home = path.join(root, "home");
    const bin = path.join(root, "bin");
    mkdirSync(home, { recursive: true });
    mkdirSync(bin, { recursive: true });
    const listFile = path.join(root, "list.txt");
    writeFileSync(listFile, LIST(user, workspace));
    const file = path.join(bin, "gemini");
    writeFileSync(file, `#!/bin/sh\ncase "$1 $2" in\n  "extensions list") cat "${listFile}" >&2 ;;\n  "extensions link") exit 7 ;;\nesac\nexit 0\n`);
    chmodSync(file, 0o755);
    const pkgDir = fakePkg(root);
    const env = { PATH: [bin, "/usr/bin", "/bin"].join(path.delimiter), HOME: home, USERPROFILE: home, CM_HOOK_OVERHEAD_BUDGET_MS: "60000",
      GEMINI_CLI_SYSTEM_SETTINGS_PATH: path.join(root, "system", "settings.json") };
    return { root, home, pkgDir, env, user: path.join(home, ".gemini", "settings.json"), system: env.GEMINI_CLI_SYSTEM_SETTINGS_PATH };
  }

  function put(file, value) {
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, typeof value === "string" ? value : JSON.stringify(value, null, 2));
    return file;
  }

  async function doctor(s) {
    const doc = await runDoctor({ home: s.home, pkgDir: s.pkgDir, env: s.env, agents: ["gemini"] });
    return doc.agents[0];
  }
  const regDetail = (a) => a.checks.find((c) => c.name === "hook-registered")?.detail ?? "";

  test("[D-NI-GEMINI-GATE-1] baseline: enabled in both scopes, plain settings, an unrelated disabled hook -> PASS", SKIP_SH, async (t) => {
    const s = sandbox(t);
    put(s.user, { theme: "dark", hooksConfig: { enabled: true, disabled: ["my-own-hook"] } });
    const a = await doctor(s);
    assert.equal(a.status, "PASS", JSON.stringify(a, null, 2));
  });

  test("[D-NI-GEMINI-GATE-1] doctor: extension disabled for the workspace scope is a FAIL that names the scope flag", SKIP_SH, async (t) => {
    const s = sandbox(t, { workspace: false });
    const a = await doctor(s);
    assert.equal(a.status, "FAIL", JSON.stringify(a, null, 2));
    assert.ok(regDetail(a).includes("gemini extensions enable context-mode --scope workspace"), regDetail(a));
  });

  test("[D-NI-GEMINI-GATE-1] doctor: hooksConfig.enabled=false in the user settings is a FAIL that names the file and key", SKIP_SH, async (t) => {
    const s = sandbox(t);
    put(s.user, { hooksConfig: { enabled: false } });
    const a = await doctor(s);
    assert.equal(a.status, "FAIL", JSON.stringify(a, null, 2));
    assert.ok(regDetail(a).includes(s.user) && regDetail(a).includes("hooksConfig.enabled"), regDetail(a));
  });

  test("[D-NI-GEMINI-GATE-1] doctor: the system settings win over the user settings (hooksConfig.enabled=false there is a FAIL)", SKIP_SH, async (t) => {
    const s = sandbox(t);
    put(s.user, { hooksConfig: { enabled: true } });
    put(s.system, { hooksConfig: { enabled: false } });
    const a = await doctor(s);
    assert.equal(a.status, "FAIL", JSON.stringify(a, null, 2));
    assert.ok(regDetail(a).includes(s.system), regDetail(a));
  });

  test("[D-NI-GEMINI-GATE-1] doctor: our hook command in hooksConfig.disabled is a FAIL that names the entry", SKIP_SH, async (t) => {
    const s = sandbox(t);
    put(s.user, { hooksConfig: { disabled: ["my-own-hook", HOOK_CMD(s.pkgDir)] } });
    const a = await doctor(s);
    assert.equal(a.status, "FAIL", JSON.stringify(a, null, 2));
    assert.ok(regDetail(a).includes("hooksConfig.disabled") && regDetail(a).includes("hook.mjs"), regDetail(a));
  });

  test("[D-NI-GEMINI-GATE-1] doctor: an admin setting that turns extensions off is a FAIL", SKIP_SH, async (t) => {
    const s = sandbox(t);
    put(s.system, { admin: { extensions: { enabled: false } } });
    const a = await doctor(s);
    assert.equal(a.status, "FAIL", JSON.stringify(a, null, 2));
    assert.ok(regDetail(a).includes("admin"), regDetail(a));
  });

  // #1594 D-1594-GEMINI-ADMIN-WINNER-1: gemini-cli 0.74.1 mergeSettings(system, systemDefaults, user, workspace) is
  // customDeepMerge(schemaDefaults, systemDefaults, user, workspace, system): the last scope that sets a key wins, and
  // ExtensionManager.loadExtensions reads the merged admin.extensions.enabled. A false the system file overrides loads the
  // extension; the gate judges that merged value and names the file that wins.
  test("[#1594] D-1594-GEMINI-ADMIN-WINNER-1 doctor: admin.extensions.enabled false in system-defaults.json and true in the system settings PASSes; a winning false FAILs and names its file", SKIP_SH, async (t) => {
    const s = sandbox(t);
    const defaults = put(path.join(path.dirname(s.system), "system-defaults.json"), { admin: { extensions: { enabled: false } } });
    put(s.system, { admin: { extensions: { enabled: true } } });
    const a = await doctor(s);
    assert.equal(a.status, "PASS", JSON.stringify(a, null, 2));
    put(s.system, {});
    put(s.user, { admin: { extensions: { enabled: true } } });
    assert.equal((await doctor(s)).status, "PASS", "the user scope sits above the defaults");
    put(s.user, {});
    const b = await doctor(s);
    assert.equal(b.status, "FAIL", JSON.stringify(b, null, 2));
    assert.ok(regDetail(b).includes(`${defaults}: admin.extensions.enabled is false`), regDetail(b));
    put(s.user, { admin: { extensions: { enabled: false } } });
    put(s.system, { admin: { extensions: { enabled: false } } });
    assert.ok(regDetail(await doctor(s)).includes(`${s.system}: admin.extensions.enabled is false`), "the system file wins");
  });

  test("[D-NI-GEMINI-GATE-1] doctor: hooksConfig.enabled=false in the workspace settings of the current folder is a FAIL", SKIP_SH, async (t) => {
    const s = sandbox(t);
    const ws = path.join(s.root, "project");
    put(path.join(ws, ".gemini", "settings.json"), { hooksConfig: { enabled: false } });
    const before = process.cwd();
    process.chdir(ws);
    try {
      const a = await doctor(s);
      assert.equal(a.status, "FAIL", JSON.stringify(a, null, 2));
      assert.ok(regDetail(a).includes("hooksConfig.enabled"), regDetail(a));
    } finally { process.chdir(before); }
  });

  // D-R44-GEMINI-NATIVE-CMD-1 (host audit gemini-1): gemini on PATH lists no context-mode extension. Doctor FAILs and
  // names the host's own install command, as context-mode setup does not install a gemini extension.
  test("[D-R44-GEMINI-NATIVE-CMD-1] doctor: no context-mode extension in the list -> FAIL that names gemini extensions install", SKIP_SH, async (t) => {
    const s = sandbox(t);
    writeFileSync(path.join(s.root, "list.txt"), "No extensions installed.\n");
    const a = await doctor(s);
    assert.equal(a.status, "FAIL", JSON.stringify(a, null, 2));
    assert.equal(a.reason, "not set up, run context-mode setup, or run: gemini extensions install https://github.com/mksglu/context-mode");
  });

  // D-R38-GEMINI-HOME-1 (host audit gemini-3): gemini-cli homedir() reads $GEMINI_CLI_HOME before os.homedir(), so the user
  // settings the host reads are $GEMINI_CLI_HOME/.gemini/settings.json; a file under $HOME is not read.
  test("[D-R38-GEMINI-HOME-1] doctor: hooksConfig.enabled=false under $GEMINI_CLI_HOME is a FAIL that names that file", SKIP_SH, async (t) => {
    const s = sandbox(t);
    const gh = path.join(s.root, "gemini-home");
    const file = put(path.join(gh, ".gemini", "settings.json"), { hooksConfig: { enabled: false } });
    const a = await doctor({ ...s, env: { ...s.env, GEMINI_CLI_HOME: gh } });
    assert.equal(a.status, "FAIL", JSON.stringify(a, null, 2));
    assert.ok(regDetail(a).includes(file) && regDetail(a).includes("hooksConfig.enabled"), regDetail(a));
  });

  test("[D-R38-GEMINI-HOME-1] doctor: with $GEMINI_CLI_HOME set, a gated file under $HOME is one the host never reads -> PASS", SKIP_SH, async (t) => {
    const s = sandbox(t);
    put(s.user, { hooksConfig: { enabled: false } });
    const gh = path.join(s.root, "gemini-home");
    put(path.join(gh, ".gemini", "settings.json"), { theme: "dark" });
    const a = await doctor({ ...s, env: { ...s.env, GEMINI_CLI_HOME: gh } });
    assert.equal(a.status, "PASS", JSON.stringify(a, null, 2));
  });

  // D-R38-GEMINI-DEFAULTS-1 (host audit gemini-7): the host merges system-defaults.json under the user scope
  // ($GEMINI_CLI_SYSTEM_DEFAULTS_PATH, else next to the system settings file).
  test("[D-R38-GEMINI-DEFAULTS-1] doctor: hooksConfig.enabled=false in system-defaults.json is a FAIL; a user true wins over it", SKIP_SH, async (t) => {
    const s = sandbox(t);
    const defaults = put(path.join(path.dirname(s.system), "system-defaults.json"), { hooksConfig: { enabled: false } });
    const a = await doctor(s);
    assert.equal(a.status, "FAIL", JSON.stringify(a, null, 2));
    assert.ok(regDetail(a).includes(defaults), regDetail(a));
    const moved = put(path.join(s.root, "elsewhere", "defaults.json"), { hooksConfig: { enabled: false } });
    const b = await doctor({ ...s, env: { ...s.env, GEMINI_CLI_SYSTEM_DEFAULTS_PATH: moved } });
    assert.ok(regDetail(b).includes(moved), regDetail(b));
    put(s.user, { hooksConfig: { enabled: true } });
    assert.equal((await doctor(s)).status, "PASS", "the user scope sits above the defaults");
  });

  test("[D-NI-GEMINI-GATE-1] setup: a gated gemini install is a FAIL with the same fix, and setup writes no settings file", SKIP_SH, async (t) => {
    const s = sandbox(t);
    const text = JSON.stringify({ hooksConfig: { enabled: false } });
    put(s.user, text);
    const res = await runSetup({ home: s.home, pkgDir: s.pkgDir, env: s.env, agents: ["gemini"], runId: "g1" });
    const a = res.agents[0];
    assert.equal(a.status, "FAIL", JSON.stringify(a, null, 2));
    assert.ok((a.reason ?? "").includes("hooksConfig.enabled"), a.reason);
    assert.deepEqual(a.changes, []);
    assert.equal(readFileSync(s.user, "utf8"), text, "a user key is never rewritten");
    assert.equal(existsSync(s.system), false);
  });

  // #1539 D-1539-GEMINI-HOOK-KEYS-1: which Gemini CLI runs extension hooks, read from the real packages from npm (temp HOME,
  // one `gemini -p hi` turn, doctor hook-seen as ground truth) and their source:
  //   - 0.20.x: no loadExtensionHooks in extension-manager.js, so no setting makes it run our hook; it needs an update;
  //   - 0.21-0.23: `settings.tools?.enableHooks ?? false`;
  //   - 0.24-0.25: `(tools.enableHooks ?? true) && (hooks.enabled ?? false)`;
  //   - 0.26-0.27: `(tools.enableHooks ?? true) && (hooksConfig.enabled ?? true)`;
  //   - 0.28.0 and later: hooksConfig.enabled only (the D-NI-GEMINI-GATE-1 rule; tools.enableHooks is not read).
  // Before this, doctor and setup said PASS on every one of these versions. The host here has the npm (or Homebrew) layout:
  // bin/gemini links to @google/gemini-cli/dist/index.js beside its package.json.
  function atVersion(s, version, { brew = false } = {}) {
    const pkg = brew
      ? path.join(s.root, "Cellar", "gemini-cli", version, "libexec", "lib", "node_modules", "@google", "gemini-cli")
      : path.join(s.root, "npm", "lib", "node_modules", "@google", "gemini-cli");
    const link = path.join(s.root, "bin", "gemini");
    const entry = path.join(pkg, "dist", "index.js");
    put(path.join(pkg, "package.json"), { name: "@google/gemini-cli", version, bin: { gemini: "dist/index.js" } });
    put(entry, readFileSync(link, "utf8"));
    chmodSync(entry, 0o755);
    rmSync(link);
    symlinkSync(entry, link);
    return s;
  }

  test("[#1539] doctor: Gemini 0.20.0 loads no extension hooks -> FAIL that names the version and the npm update", SKIP_SH, async (t) => {
    const s = atVersion(sandbox(t), "0.20.0");
    for (const settings of [{}, { tools: { enableHooks: true } }, { hooksConfig: { enabled: true } }]) {
      put(s.user, settings);
      const a = await doctor(s);
      assert.equal(a.status, "FAIL", JSON.stringify(settings) + " " + JSON.stringify(a, null, 2));
      assert.ok(regDetail(a).includes("0.20.0") && regDetail(a).includes("npm install -g @google/gemini-cli@latest"), regDetail(a));
    }
  });

  test("[#1539] doctor: Gemini 0.20.0 from Homebrew -> FAIL that names brew upgrade gemini-cli", SKIP_SH, async (t) => {
    const s = atVersion(sandbox(t), "0.20.0", { brew: true });
    const a = await doctor(s);
    assert.equal(a.status, "FAIL", JSON.stringify(a, null, 2));
    assert.ok(regDetail(a).includes("0.20.0") && regDetail(a).includes("brew upgrade gemini-cli"), regDetail(a));
  });

  test("[#1539] doctor: Gemini 0.21.3 and 0.23.0 run hooks only with tools.enableHooks true -> FAIL that names that key and file", SKIP_SH, async (t) => {
    for (const version of ["0.21.3", "0.23.0"]) {
      const s = atVersion(sandbox(t), version);
      for (const settings of [{}, { hooksConfig: { enabled: true } }, { tools: { enableHooks: false } }]) {
        put(s.user, settings);
        const a = await doctor(s);
        assert.equal(a.status, "FAIL", version + " " + JSON.stringify(settings) + " " + JSON.stringify(a, null, 2));
        assert.ok(regDetail(a).includes("tools.enableHooks") && regDetail(a).includes(s.user), regDetail(a));
      }
      put(s.user, { tools: { enableHooks: true } });
      assert.equal((await doctor(s)).status, "PASS", `${version}: tools.enableHooks true runs our hook`);
    }
  });

  test("[#1539] doctor: Gemini 0.24.0 and 0.25.2 run hooks only with hooks.enabled true -> FAIL that names that key and file", SKIP_SH, async (t) => {
    for (const version of ["0.24.0", "0.25.2"]) {
      const s = atVersion(sandbox(t), version);
      for (const settings of [{}, { tools: { enableHooks: true } }, { hooksConfig: { enabled: true } }]) {
        put(s.user, settings);
        const a = await doctor(s);
        assert.equal(a.status, "FAIL", version + " " + JSON.stringify(settings) + " " + JSON.stringify(a, null, 2));
        assert.ok(regDetail(a).includes("hooks.enabled") && regDetail(a).includes(s.user), regDetail(a));
      }
      put(s.user, { hooks: { enabled: true }, tools: { enableHooks: false } });
      const off = await doctor(s);
      assert.equal(off.status, "FAIL", JSON.stringify(off, null, 2));
      assert.ok(regDetail(off).includes("tools.enableHooks") && regDetail(off).includes(s.user), regDetail(off));
      put(s.user, { hooks: { enabled: true } });
      assert.equal((await doctor(s)).status, "PASS", `${version}: hooks.enabled true runs our hook`);
    }
  });

  test("[#1539] doctor: Gemini 0.26.0 and 0.27.4 with tools.enableHooks false -> FAIL that names that key and file; default PASS", SKIP_SH, async (t) => {
    for (const version of ["0.26.0", "0.27.4"]) {
      const s = atVersion(sandbox(t), version);
      put(s.user, {});
      assert.equal((await doctor(s)).status, "PASS", `${version}: hooks are on by default`);
      put(s.user, { tools: { enableHooks: false } });
      const a = await doctor(s);
      assert.equal(a.status, "FAIL", version + " " + JSON.stringify(a, null, 2));
      assert.ok(regDetail(a).includes("tools.enableHooks") && regDetail(a).includes(s.user), regDetail(a));
      put(s.user, { hooksConfig: { enabled: false } });
      const b = await doctor(s);
      assert.equal(b.status, "FAIL", version + " " + JSON.stringify(b, null, 2));
      assert.ok(regDetail(b).includes("hooksConfig.enabled"), regDetail(b));
    }
  });

  test("[#1539] doctor: Gemini 0.28.0 and 0.73.0 read hooksConfig.enabled only (tools.enableHooks false still runs our hook)", SKIP_SH, async (t) => {
    for (const version of ["0.28.0", "0.73.0"]) {
      const s = atVersion(sandbox(t), version);
      put(s.user, { tools: { enableHooks: false } });
      assert.equal((await doctor(s)).status, "PASS", `${version}: tools.enableHooks is not read`);
      put(s.user, { hooksConfig: { enabled: false } });
      const a = await doctor(s);
      assert.equal(a.status, "FAIL", version + " " + JSON.stringify(a, null, 2));
      assert.ok(regDetail(a).includes("hooksConfig.enabled") && regDetail(a).includes(s.user), regDetail(a));
    }
  });

  test("[#1539] setup: Gemini 0.20.0 and 0.21.3 give FAIL with the same fix as doctor, and setup writes no settings file", SKIP_SH, async (t) => {
    for (const [version, fix] of [["0.20.0", "npm install -g @google/gemini-cli@latest"], ["0.21.3", "tools.enableHooks"]]) {
      const s = atVersion(sandbox(t), version);
      const res = await runSetup({ home: s.home, pkgDir: s.pkgDir, env: s.env, agents: ["gemini"], runId: `g-${version}` });
      const a = res.agents[0];
      assert.equal(a.status, "FAIL", version + " " + JSON.stringify(a, null, 2));
      assert.ok((a.reason ?? "").includes(fix), a.reason);
      assert.deepEqual(a.changes, []);
      assert.equal(existsSync(s.user), false, "setup never writes a user's setting");
      assert.equal(existsSync(s.system), false);
    }
  });

  test("[#1539] setup: a first setup on Gemini 0.20.0 and 0.21.3 links, then FAILs with the same fix and takes the link back", SKIP_SH, async (t) => {
    for (const [version, fix] of [["0.20.0", "npm install -g @google/gemini-cli@latest"], ["0.21.3", "tools.enableHooks"]]) {
      const s = sandbox(t);
      const state = path.join(s.root, "linked");
      const log = path.join(s.root, "calls.log");
      writeFileSync(path.join(s.root, "bin", "gemini"), `#!/bin/sh\necho "$1 $2" >> "${log}"\ncase "$1 $2" in\n  "extensions list") if [ -f "${state}" ]; then cat "${path.join(s.root, "list.txt")}" >&2; else echo "No extensions installed." >&2; fi ;;\n  "extensions link") touch "${state}" ;;\n  "extensions uninstall") rm -f "${state}" ;;\nesac\nexit 0\n`);
      atVersion(s, version);
      const res = await runSetup({ home: s.home, pkgDir: s.pkgDir, env: s.env, agents: ["gemini"], runId: `first-${version}` });
      const a = res.agents[0];
      assert.equal(a.status, "FAIL", version + " " + JSON.stringify(a, null, 2));
      assert.ok((a.reason ?? "").includes(fix), a.reason);
      assert.ok(readFileSync(log, "utf8").includes("extensions link"), "the first setup links");
      assert.equal(existsSync(state), false, "the rollback takes the link back");
      assert.equal(existsSync(s.user), false, "setup never writes a user's setting");
    }
  });
});

// Independent blocks (own temp dirs, no process-wide state) that run one after another, and so do their tests
// (D-CI-TIMING-GATES-1): a setup or doctor call waits on its MCP server with the 10 s verify timeout of src/setup/engine.ts
// on this process's event loop, and the sync hook rounds of a call that ran beside it held that loop past the timeout on
// a loaded runner. The CLI runs one agent after another too.
describe("ADR-0020 gates (blocks in order)", { concurrency: 1 }, () => {
  describe("ADR-0020 Kiro gate", { concurrency: 1 }, () => {
    // D-NI-KIRO-GATE-1: kiro-cli 2.35.2 (V3 engine, real binary, temp HOME) logs `hooks.reload.loaded {read, registered}` and counts a
    // hook with "enabled": false as registered. The docs (kiro.dev/docs/cli/v3/hooks-migration, hooks[].enabled: "Set false to skip
    // the hook without deleting it") say it does not run. A disabled own entry looks installed but never fires: doctor must FAIL
    // with a one-line fix, and setup must rewrite only our own entry back to enabled.


    function fakePkg(root) {
      const dir = path.join(root, "pkg");
      mkdirSync(dir, { recursive: true });
      writeFileSync(path.join(dir, "server.mjs"), `
import { createInterface } from "node:readline";
const tools = ${JSON.stringify([...TOOL_ORDER])};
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
      writeFileSync(path.join(dir, "hook.mjs"), `let s = ""; process.stdin.on("data", (d) => { s += d; }); process.stdin.on("end", () => { const p = JSON.parse(s); if (!JSON.stringify(p).includes("context-mode-doctor-hook-runs")) return; const t = "deny: run ctx_execute; ctx_search( finds the rest"; process.stderr.write(t + "\\n"); process.exit(2); });\n`);
      writeFileSync(path.join(dir, "package.json"), JSON.stringify({ name: "context-mode", version: "2.0.0" }));
      const skills = path.join(import.meta.dirname, "..", "skills");
      for (const rel of ["skills", path.join("pi", "skills"), path.join("claude-code", "skills")]) cpSync(skills, path.join(dir, rel), { recursive: true });
      return dir;
    }

    function sandbox(t) {
      const root = mkdtempSync(path.join(tmpdir(), "cm-kirogate-"));
      t.after(() => rmSync(root, { recursive: true, force: true }));
      const home = path.join(root, "home");
      mkdirSync(home, { recursive: true });
      const env = { PATH: ["/usr/bin", "/bin"].join(path.delimiter), HOME: home, USERPROFILE: home, CM_HOOK_OVERHEAD_BUDGET_MS: "60000" };
      return { home, pkgDir: fakePkg(root), env, file: path.join(home, ".kiro", "hooks", "context-mode.json") };
    }

    const doctor = async (s) => (await runDoctor({ home: s.home, pkgDir: s.pkgDir, env: s.env, agents: ["kiro"] })).agents[0];
    const regDetail = (a) => a.checks.find((c) => c.name === "hook-registered")?.detail ?? "";
    const setup = (s, runId) => runSetup({ home: s.home, pkgDir: s.pkgDir, env: s.env, agents: ["kiro"], runId });

    function disable(s, name) {
      const doc = JSON.parse(readFileSync(s.file, "utf8"));
      const h = doc.hooks.find((e) => e.name === name);
      assert.ok(h, `own entry ${name} present`);
      h.enabled = false;
      writeFileSync(s.file, JSON.stringify(doc, null, 2));
    }

    test("[D-NI-KIRO-GATE-1] baseline: a fresh kiro install has every own hook enabled -> doctor PASS", async (t) => {
      const s = sandbox(t);
      assert.equal((await setup(s, "k0")).agents[0].status, "PASS");
      const a = await doctor(s);
      assert.equal(a.status, "PASS", JSON.stringify(a, null, 2));
    });

    test("[D-NI-KIRO-GATE-1] doctor: an own hook with enabled:false is a FAIL that names the hook and the fix", async (t) => {
      const s = sandbox(t);
      await setup(s, "k1");
      disable(s, "context-mode-PreToolUse-shell");
      const a = await doctor(s);
      assert.equal(a.status, "FAIL", JSON.stringify(a, null, 2));
      assert.ok(regDetail(a).includes("enabled") && regDetail(a).includes("context-mode-PreToolUse-shell"), regDetail(a));
    });

    test("[D-NI-KIRO-GATE-1] doctor: a user hook with enabled:false in the same file is not our business -> still PASS", async (t) => {
      const s = sandbox(t);
      await setup(s, "k2");
      const doc = JSON.parse(readFileSync(s.file, "utf8"));
      doc.hooks.push({ name: "my-lint", trigger: "PreToolUse", matcher: "read", action: { type: "command", command: "npm run lint" }, enabled: false });
      writeFileSync(s.file, JSON.stringify(doc, null, 2));
      const a = await doctor(s);
      assert.equal(a.status, "PASS", JSON.stringify(a, null, 2));
    });

    test("[D-NI-KIRO-GATE-1] setup: a second run turns our disabled entry back on and keeps the user entry", async (t) => {
      const s = sandbox(t);
      await setup(s, "k3");
      disable(s, "context-mode-SessionStart");
      const doc = JSON.parse(readFileSync(s.file, "utf8"));
      const mine = { name: "my-lint", trigger: "PreToolUse", matcher: "read", action: { type: "command", command: "npm run lint" }, enabled: false };
      doc.hooks.push(mine);
      writeFileSync(s.file, JSON.stringify(doc, null, 2));
      const res = await setup(s, "k4");
      assert.equal(res.agents[0].status, "PASS", JSON.stringify(res.agents[0], null, 2));
      const after = JSON.parse(readFileSync(s.file, "utf8")).hooks;
      assert.equal(after.find((e) => e.name === "context-mode-SessionStart").enabled, true);
      assert.deepEqual(after.find((e) => e.name === "my-lint"), mine);
    });
  });
});

// D-NI-KIRO-GATE-1 CI red (macOS node 26: the baseline test, "mcp: no MCP answer before timeout", test wall 14.7 s; green
// p50 6.4 s). A setup or doctor call waits on its MCP server with a 10 s timer on this process's event loop
// (src/setup/engine.ts mcpCheck, VERIFY_TIMEOUT_MS), and runs its hook rounds as a sync spawnSync chain. Repro (kiro
// setup, fake server, temp HOME): alone PASS in 1.5 s; with an 11 s sync hold on the same loop FAIL "no MCP answer
// before timeout" in 11.8 s. The CLI runs one agent after another; two calls in flight in one test process share the
// loop, so the hook rounds of one run out the MCP timer of the other on a loaded runner. Runs after every block above.
describe("ADR-0020 gates: one setup verify at a time", () => {
  test("no two setup or doctor calls of this file are in flight at once, so no hook round holds another call's MCP timer", () => {
    assert.equal(verifies.most, 1, `${verifies.most} setup or doctor calls were in flight at once`);
  });
});
