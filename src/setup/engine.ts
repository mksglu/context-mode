// src/setup/engine.ts
// ADR-0019 section 3 steps: preflight, detect, plan, apply, verify, rollback per agent, summary. No UI here.
// Owner decisions D3 (hook overhead budget) and D4 (v1 forms replaced by the absolute form).
import { GEMINI_HOOKS_FROM, geminiLoadsExtensionHooks, geminiSettingsGate } from "./gemini-gate.ts";
import { zcodeConfigGate } from "./zcode-gate.ts";
import { piInstalledIn, piSettingsGate, piUserSettings } from "./pi-gate.ts";
import { vscodeSettingsGate } from "./vscode-gate.ts";
import { qwenHooksGate, qwenLinkGone, qwenUserDir } from "./qwen-gate.ts";
import { CODEX_TRUST_PATH, CODEX_UNTRUSTED_FIX, codexTrustEntries, listPluginHooks, pluginTrustEntries, untrustedPluginHooksDetail } from "./codex-trust.ts";
import type { PluginHook } from "./codex-trust.ts";
import { listCopilotHooks } from "./copilot-hooks.ts";
import { spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { closeSync, existsSync, linkSync, mkdirSync, mkdtempSync, openSync, readFileSync, readSync, readdirSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { claudeDirOf, codexDirOf, codexPluginHomeOf, copilotDirOf, dataRootOf, geminiDirOf, kiroDirOf, opencodeCacheDirOf, opencodeDirOf, piAgentDirOf } from "../core/project/config-dir.ts";
import { AGENT_HOME_DIR, HOST_PLUGINS_DIR_NAME, INSTALLED_PLUGINS_FILE, D2_NODE_DETAIL, D2_NODE_FIX, D2_SQLITE_DETAIL, D2_SQLITE_FIX, DB_FILE_NAME, MCP_ENV_FIELD, MCP_ENV_VARS_FIELD, MCP_TOOLS_FIELD, SETUP_MANIFEST_FILE, NATIVE_INSTALL, OPENCODE_CONFIG_FILES, OPENCODE_PLUGIN_KEY, OPENCODE_PLUGINS_KEY, OPENCODE_PLUGIN_PATH, PI_NPM_UPDATE_ARGS, PROJECTS_DIR_NAME, SERVER_KEY, HOST_SEP_TOKEN, HOST_MCP_REMOVE, OWN_MCP_ENTRY, REMOVE_KEPT_LINE, TOOL_ORDER, UPGRADE_KEEP_ASIDE_REASONS, UPGRADE_REPORT_ONLY_REASONS, V1_REASON } from "../core/contracts/constants.ts";
import { CtxError, formatError } from "../core/contracts/errors.ts";
import { nodeTooOld } from "../core/hooks/fallback.ts";
import { ADAPTERS, getAdapter } from "../adapters/table.ts";
import type { AgentId, HostConfigFormat, V1Finding } from "../core/contracts/types.ts";
import { detectV1, opencodeBareLoadsV1 } from "../core/ops/detect-v1.ts";
import { copilotMarketRoot, liveClaudeInstall } from "../core/ops/plugin-root.ts";
import { channelOf, compareVersions } from "../core/ops/doctor-env.ts";
import { checkHostConfig, isNativeOpencodeEntry, opencodeMcpOwn, OPENCODE_PACKAGE_DIR_HINT, opencodeDirPlugin, opencodeDirPlugins, opencodePluginDirs, opencodeProjectDir } from "../core/ops/doctor-config.ts";
import { atomicWriteFile, renameWithRetry, unlinkWithRetry } from "../core/ops/atomic-file.ts";
import { editHostConfigText, hostConfigValueAt, parseHostConfig, parseReason, type HostGate } from "../core/ops/host-config.ts";
import { OMP_DISABLED_SERVERS_KEY, ompImportFiles, ompImportsUs } from "../core/ops/omp-import.ts";
import { hostLayout, hostText, withLayout } from "../core/ops/host-text.ts";
import { AGENT_FLAG, BACKUP_DIR, COMMAND_SKILLS, HOOK_BUNDLE, SERVER_BUNDLE, LOCK_FILE, SKILL_FILE, assertWritable, buildRegistry, configEdits, hookCommandString, renderSkill } from "./registry.ts";
import type { CheckRow, HookFile, HookInstall, NativePlugin, SetupContext } from "./registry.ts";
import { envValue, pathEntries, spawnForm, spawnShim, whichBin, winCmdLine } from "./spawn-bin.ts";
export { spawnForm, spawnShim, whichBin, winCmdLine };
import { SAMPLE_FILE, hookExitLine, hookSample, sampleText, sampleVerdict } from "./hook-sample.ts";

export const OVERHEAD_P95_MS = 15; // D3: hook wall minus bare node wall, p95, same host and run
/** CI-only knob: shared runners add jitter the D3 budget was not measured on. Unset means the 15 ms budget. */
function overheadBudgetMs(env: SetupContext["env"]): number {
  const n = Number(env.CM_HOOK_OVERHEAD_BUDGET_MS);
  return Number.isFinite(n) && n >= OVERHEAD_P95_MS ? n : OVERHEAD_P95_MS;
}
const HOOK_SAMPLES = 9;
const HOOK_ROUNDS = 5; // noise only adds time: a real overhead over budget fails every round
const P95 = 0.95;
const VERIFY_TIMEOUT_MS = 10_000;
const INSTALL_TIMEOUT_MS = 120_000; // D-SETUP-SLOW-1: a first run of an agent CLI can unpack its own package before `mcp add` answers
const MANIFEST = SETUP_MANIFEST_FILE;
const MANIFEST_DONE = "manifest.removed.json";
const FILES = "files";
const V1_HOOK_MARK = "context-mode hook";

export type AgentStatus = "PASS" | "FAIL" | "SKIPPED";
export interface Change { file?: string; path?: string; before?: unknown; after?: unknown; command?: string[]; }
export interface Check {
  name: string; ok: boolean; warn?: boolean; detail?: string; overheadP95Ms?: number; wallP95Ms?: number; bareP95Ms?: number;
  /** #1615 D-1615-GATE-FIX-1: a host setting failed this check; the user's fix, since setup only reads that setting. */
  fix?: string;
}
export interface AgentResult {
  id: AgentId; status: AgentStatus; reason?: string; v1: V1Finding[]; changes: Change[]; checks: Check[]; rolledBack?: boolean;
  /** OPEN-ITEMS H8, #1335: the host CLI file setup and doctor ran for this agent (absolute PATH file that passed the check). */
  bin?: string;
  /** D-R54-OC-PLUGINS-DIR-1: the fix line when it is not the setup command. */
  fix?: string;
}
export interface SetupResult { exitCode: number; agents: AgentResult[]; backupDir?: string; error?: string; }
export interface SetupOptions extends SetupContext {
  agents?: AgentId[]; runId?: string; dryRun?: boolean;
  /** #1328 D-NODE-OLD-1: the Node that runs setup and the server it writes (default process.version). */
  nodeVersion?: string;
  /** D7 Ctrl-C: on abort the agent in progress is rolled back and the lock released, synchronously. */
  signal?: AbortSignal;
  /** Live checklist: called before and after each agent. */
  onAgent?: (id: AgentId, phase: "start" | "done", res?: AgentResult) => void;
}

/** D-OC2-REMOVE-1: one key setup set in a host config file, as the key editor reported it (path = the key path joined by "."). */
interface KeyEdit { path: string; before?: unknown; after?: unknown; }
/** `wrote`: sha256 of the bytes setup wrote. `format` and `keys`: set when the key editor made the edit, so --remove can
 *  undo setup's own keys in a file someone changed after setup (D-OC2-REMOVE-1). */
interface Entry { agent: AgentId; file?: string; existed?: boolean; backup?: string; wrote?: string; format?: HostConfigFormat; keys?: KeyEdit[]; undo?: { bin: string; args: string[] }; ran?: { bin: string; args: string[] }; }
interface Manifest { runId: string; path: string; entries: Entry[]; }
/** #1655 D-1655-REMOVE-KEPT-1: an own key --remove kept because it changed after setup, with the line that names it. */
export interface KeptKey { agent: AgentId; file: string; key: string; line: string; }
function keptKey(agent: AgentId, file: string, key: string): KeptKey {
  const own = OWN_MCP_ENTRY[agent];
  const remove = own !== undefined && own.key.join(".") === key ? HOST_MCP_REMOVE[agent] : undefined;
  return { agent, file, key, line: REMOVE_KEPT_LINE(key, file, remove?.join(" ")) };
}

// ---------- small helpers ----------

const which = whichBin;

/** OPEN-ITEMS H8, ADR-0012 traps, D-FU-RF-2: a wrapper (the claude-worktree shim) can sit first on PATH. The real
 *  Claude Code is a native file (Mach-O, ELF, PE magic) or a file of the package named @anthropic-ai/claude-code; npm on
 *  Windows keeps the native claude.exe under node_modules beside its claude.cmd shim. */
const REAL_HOST: Readonly<Record<string, { pkg: string; extra: readonly (readonly string[])[] }>> = Object.freeze({
  claude: { pkg: "@anthropic-ai/claude-code", extra: [["claude.exe"], ["node_modules", "@anthropic-ai", "claude-code", "bin", "claude.exe"]] },
});
const BINARY_MAGICS = Object.freeze(["cffaedfe", "cefaedfe", "7f454c46", "4d5a"]);

/** Up to max bytes from the start of file. */
function fileHead(file: string, max: number): Buffer {
  const head = Buffer.alloc(max);
  const fd = openSync(file, "r");
  try { return head.subarray(0, readSync(fd, head, 0, max, 0)); } finally { closeSync(fd); }
}
/** Up to max bytes from the end of file. */
function fileTail(file: string, max: number): Buffer {
  const tail = Buffer.alloc(max);
  const fd = openSync(file, "r");
  try { return tail.subarray(0, readSync(fd, tail, 0, max, Math.max(0, statSync(file).size - max))); } finally { closeSync(fd); }
}
function hasNativeMagic(head: Buffer): boolean {
  const hex = head.subarray(0, 4).toString("hex");
  return BINARY_MAGICS.some((m) => hex.startsWith(m));
}

/** #1486 D-1486-CLAUDE-LAUNCHER-1: a distro launcher (Omarchy /usr/bin/claude: shebang, `export` lines, then one
 *  `exec /usr/lib/claude-code/claude "$@"`) only sets env and runs the native file with the same args, so it is the real
 *  Claude Code. Any other line, a target that is not native, a relative target or changed args keeps it a shim. */
const LAUNCHER_MAX_BYTES = 4096;
const SHEBANG = "#!";
const EXPORT_WORD = "export ";
const EXEC_WORD = "exec";
const ALL_ARGS = '"$@"';
const SHELL_RUNS = ["$(", "`", ";", "&", "|", "<", ">"];
/** head: the first LAUNCHER_MAX_BYTES + 1 bytes of the file (a longer file is no launcher). */
function isNativeLauncher(head: Buffer): boolean {
  if (head.length > LAUNCHER_MAX_BYTES) return false;
  const lines = head.toString("utf8").split("\n").map((l) => l.trim());
  if (!lines[0]?.startsWith(SHEBANG)) return false;
  const body = lines.slice(1).filter((l) => l !== "" && !l.startsWith("#"));
  const last = body.pop()?.split(" ").filter(Boolean) ?? [];
  if (!body.every((l) => l.startsWith(EXPORT_WORD) && !SHELL_RUNS.some((s) => l.includes(s)))) return false;
  if (last.length !== 3 || last[0] !== EXEC_WORD || last[2] !== ALL_ARGS || !path.posix.isAbsolute(last[1])) return false;
  try { return statSync(last[1]).isFile() && hasNativeMagic(fileHead(realpathSync(last[1]), 4)); } catch { return false; }
}

/** #1675 D-1675-GEMINI-PYTHON-1: hosts whose command name a PyPI package installs too. These hosts are npm packages, so a
 *  Python launcher with that name is another program: hostBin passes over it, and setup never runs it. */
const PYTHON_NAMESAKE: ReadonlySet<string> = new Set(["gemini"]);
const PYTHON = "python";
const PIP_LONG_SHEBANG = "'''exec'"; // pip's form when the interpreter path is too long for "#!": sh runs this line
const ZIP_END = "PK\u0005\u0006";
const ZIPAPP_MAIN = "__main__.py";
const ZIP_TAIL_BYTES = 1024;
/** A "#!" line that names python, pip's long-path form of it, or pip's Windows .exe (it ends in a zip with __main__.py). */
function isPythonLauncher(file: string): boolean {
  const head = fileHead(file, LAUNCHER_MAX_BYTES);
  if (hasNativeMagic(head)) {
    const tail = fileTail(file, ZIP_TAIL_BYTES).toString("latin1");
    return tail.includes(ZIP_END) && tail.includes(ZIPAPP_MAIN);
  }
  const [first = "", second = ""] = head.toString("utf8").split("\n", 2);
  if (!first.startsWith(SHEBANG)) return false;
  const line = second.startsWith(PIP_LONG_SHEBANG) ? second : first;
  return line.split(" ").some((w) => path.posix.basename(w).startsWith(PYTHON));
}

/** The nearest package.json at or above dir, parsed, or undefined when there is none or it does not parse. */
function owningPackageJson(dir: string): { name?: unknown; version?: unknown } | undefined {
  for (let d = dir; ; d = path.dirname(d)) {
    const f = path.join(d, "package.json");
    if (existsSync(f)) { try { return JSON.parse(hostText(readFileSync(f, "utf8"))) ?? undefined; } catch { return undefined; } }
    if (path.dirname(d) === d) return undefined;
  }
}
/** Name of the nearest package.json at or above dir, or undefined when there is none. */
function owningPackage(dir: string): string | undefined {
  const pkg = owningPackageJson(dir);
  return pkg === undefined ? undefined : String(pkg.name);
}

/** The host CLI file setup runs. An agent with no REAL_HOST row: the first PATH hit. claude: the first PATH candidate
 *  that is the real Claude Code; every other candidate seen before it is listed in `shims` and never run.
 *  #1335: the check reads the resolved file (magic bytes, owning package.json through npm/Homebrew symlinks), but the
 *  returned file is the PATH candidate itself, so a multi-call launcher (mise: shims/claude -> ../bin/mise) still sees
 *  argv[0] "claude". `foreign`: the PYTHON_NAMESAKE files passed over, set when there are some. */
export function hostBin(bin: string, env: SetupContext["env"], platform: NodeJS.Platform = process.platform): { file: string | undefined; shims: string[]; foreign?: string[] } {
  const real = REAL_HOST[bin];
  const get = (k: string): string | undefined => envValue(env, k, "win32");
  const inDir = (dir: string): string | undefined => which(bin, { PATH: dir, ...(get("PATHEXT") ? { PATHEXT: get("PATHEXT") } : {}) }, platform);
  if (!real) {
    const file = which(bin, env, platform);
    if (file === undefined || !PYTHON_NAMESAKE.has(bin) || !isPythonLauncher(file)) return { file, shims: [] };
    const hits = pathEntries(get("PATH") ?? "", platform).map(inDir).filter((f) => f !== undefined);
    const at = hits.findIndex((f) => !isPythonLauncher(f));
    return { file: hits[at], shims: [], foreign: at < 0 ? hits : hits.slice(0, at) };
  }
  const shims: string[] = [];
  for (const dir of pathEntries(get("PATH") ?? "", platform)) {
    const own = inDir(dir);
    for (const f of [own, ...real.extra.map((p) => path.join(dir, ...p))]) {
      if (!f || !existsSync(f) || !statSync(f).isFile()) continue;
      const file = realpathSync(f);
      const head = fileHead(file, LAUNCHER_MAX_BYTES + 1); // one read for the magic and the launcher check
      if (hasNativeMagic(head) || owningPackage(path.dirname(file)) === real.pkg || (platform !== "win32" && isNativeLauncher(head))) return { file: f, shims };
      shims.push(f);
    }
  }
  return { file: undefined, shims };
}

const WIN_EXIT_CRASH = 3221226505; // 0xC0000409 STACK_BUFFER_OVERRUN

/** D-WIN-EXITCRASH-1: gemini-cli 0.66.0 on Windows finishes `extensions link`, prints "linked successfully", then crashes
 *  on exit with 0xC0000409. An install exit is accepted when it is 0, or when it is that Windows crash code and the host's
 *  own list command now shows the plugin. Any other code is a failure. */
export function installExitOk(status: number | null, listed: boolean, platform: NodeJS.Platform = process.platform): boolean {
  if (status === 0) return true;
  return platform === "win32" && status === WIN_EXIT_CRASH && listed;
}

/** Runs an agent CLI found on PATH; a Windows .cmd/.bat shim goes through cmd.exe (spawnForm). */
function runBin(bin: string, args: string[], env: SetupContext["env"], input?: string, timeout = VERIFY_TIMEOUT_MS): ReturnType<typeof spawnSync> {
  // D-1322-LIST-SIZE-1: no output cap; a host list can be megabytes (codex 0.165.0 printed 2.16 MB, the 1 MiB default cut it).
  return spawnShim(hostBin(bin, env).file ?? bin, args, env, { encoding: "utf8", input, timeout, maxBuffer: Infinity }) as ReturnType<typeof spawnSync>;
}

/** #1570 D-1570-OC-OUT-FILE-1: the host's stdout goes to a file, not a pipe. OpenCode 1.19.6 (Bun) ends before a large
 *  write to a stdout pipe has drained, so a 400 KB resolved config came cut with status 0 (6 of 12 runs); a file write
 *  is whole when the process ends (0 of 12). */
function runBinToFile(bin: string, args: string[], env: SetupContext["env"]): ReturnType<typeof spawnSync> {
  const dir = mkdtempSync(path.join(tmpdir(), "cm-host-out-"));
  const out = path.join(dir, "stdout");
  try {
    const fd = openSync(out, "w");
    let r: ReturnType<typeof spawnSync>;
    try {
      r = spawnShim(hostBin(bin, env).file ?? bin, args, env, { encoding: "utf8", timeout: VERIFY_TIMEOUT_MS, maxBuffer: Infinity, stdio: ["pipe", fd, "pipe"] }) as ReturnType<typeof spawnSync>;
    } finally { closeSync(fd); }
    return { ...r, stdout: readFileSync(out, "utf8") };
  } finally { rmSync(dir, { recursive: true, force: true }); }
}

/** CC-WIN-3: host file text as plain LF without a BOM (PowerShell 5 writes both); apply gives the layout back. */
function readOr(file: string): string | undefined { return existsSync(file) ? hostText(readFileSync(file, "utf8")) : undefined; }
/** The bytes as they are: backups, and files that are rendered whole (skills). */
function readRaw(file: string): string | undefined { return existsSync(file) ? readFileSync(file, "utf8") : undefined; }

const atomicWrite = atomicWriteFile; // D-WIN-ATOMIC-1: retries a Windows "file in use" rename, removes its tmp file on failure

function pidAlive(pid: number): boolean {
  try { process.kill(pid, 0); return true; } catch (e) { return (e as NodeJS.ErrnoException).code === "EPERM"; }
}

function p95(xs: number[]): number {
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.ceil(s.length * P95) - 1)];
}

// The agent id is not repeated here: the CLI lines already start with it (`FAIL <id>: <reason>. Fix: ...`).
// #1468: the parser's own line, column and reason go in the line, so the user finds the spot without a TOML/JSON tool.
function parseFail(_row: CheckRow, file: string, cause?: unknown): string {
  const detail = cause instanceof CtxError ? cause.vars.detail : cause instanceof SyntaxError ? parseReason(cause) : undefined; // #1527
  return `${file} does not parse${detail === undefined ? "" : ` (${detail})`}; left as is. Fix the file, then re-run setup`;
}

// ---------- plan ----------

/** `changes`: the rows the result shows. `keys`: the key edits --remove undoes, when they are not those rows (a hook file
 *  shows one row per v1 hook command and records the one `hooks` key edit, D-R144-GW-KEEP-1). */
interface FileEdit { file: string; before: string | undefined; after: string; changes: Change[]; keys?: Change[]; plain?: boolean; format?: HostConfigFormat; }
interface Plan { edits: FileEdit[]; cli: string[][]; refresh: string[][]; }

type Json = Record<string, unknown>;
const isObj = (v: unknown): v is Json => typeof v === "object" && v !== null && !Array.isArray(v);

/** Chain one more key editor edit of the same file on an earlier edit in this plan. A key the plan already set keeps its
 *  first `before`, so --remove undoes both edits at once. */
function chainEdit(prior: FileEdit, text: string, changes: Change[]): void {
  prior.after = text;
  prior.changes.push(...changes);
  for (const c of prior.keys ? changes : []) {
    const k = prior.keys!.find((x) => x.path === c.path);
    if (k) k.after = c.after;
    else prior.keys!.push({ ...c });
  }
}

const JSONC_HOOK_FILES: ReadonlySet<string> = new Set(["gemini", "qwen"]);
/** Rewrite (D4) or drop v1 hook commands in a hooks/settings JSON file; other entries stay as they are.
 *  D-R144-GW-KEEP-1: only the `hooks` value is written (key editor span edit), so every other key keeps its bytes and
 *  --remove can undo `hooks` alone in a file someone changed after setup (the Gateway env keys in ~/.claude/settings.json). */
function planHookFile(row: CheckRow, hf: HookFile): FileEdit | undefined {
  const before = readOr(hf.file);
  if (before === undefined) return undefined;
  // #1607 D-1607-JSONC-HOOKFILE-1: Gemini and Qwen read settings.json as JSONC (their gates here do the same).
  const format: HostConfigFormat = JSONC_HOOK_FILES.has(row.id) ? "jsonc" : "json";
  let doc: unknown;
  try { doc = parseHostConfig(row.id, hf.file, before, format); } catch (e) { throw new Error(parseFail(row, hf.file, e)); }
  if (!isObj(doc) || !isObj(doc.hooks)) return undefined;
  const changes: Change[] = [];
  const want = hookCommandString(row);
  for (const [event, groups] of Object.entries(doc.hooks)) {
    if (!Array.isArray(groups)) continue;
    for (let g = groups.length - 1; g >= 0; g--) {
      const group = groups[g];
      // Flat shape (copilot-cli): the event array holds {type,command,...} entries, no inner hooks array (CP-WIN-5).
      if (isObj(group) && typeof group.command === "string" && !Array.isArray(group.hooks)) {
        if (!group.command.includes(V1_HOOK_MARK)) continue;
        const at = `hooks.${event}[${g}].command`;
        if (hf.mode === "rewrite") { changes.push({ file: hf.file, path: at, before: group.command, after: want }); group.command = want; }
        else { changes.push({ file: hf.file, path: at, before: group.command, after: null }); groups.splice(g, 1); }
        continue;
      }
      const list = isObj(group) ? group.hooks : undefined;
      if (!Array.isArray(list)) continue;
      let dropped = 0;
      for (let h = list.length - 1; h >= 0; h--) {
        const cmd = isObj(list[h]) ? (list[h] as Json).command : undefined;
        if (typeof cmd !== "string" || !cmd.includes(V1_HOOK_MARK)) continue;
        const at = `hooks.${event}[${g}].hooks[${h}].command`;
        if (hf.mode === "rewrite") { (list[h] as Json).command = want; changes.push({ file: hf.file, path: at, before: cmd, after: want }); }
        else { list.splice(h, 1); dropped++; changes.push({ file: hf.file, path: at, before: cmd, after: null }); }
      }
      // #1679 D-1679-EMPTY-GROUP-1: only a group this pass emptied goes; one that was empty before is not setup's.
      if (dropped > 0 && list.length === 0) groups.splice(g, 1);
    }
  }
  if (!changes.length) return undefined;
  let res;
  try { res = editHostConfigText(row.id, hf.file, before, format, [[["hooks"], doc.hooks]]); }
  catch (e) { if (e instanceof CtxError) throw new Error(parseFail(row, hf.file, e)); throw e; }
  return { file: hf.file, before, after: res.text, changes, keys: res.edits.map((e) => ({ file: hf.file, ...e })), format };
}

// Z-WIN-4 (D-WIN-HOOKMERGE-1): an own hook command is found by a stable marker, not by the full command string. The
// marker is `hook.mjs` (after a path separator or a quote) then `--agent <id>` and the end of the string. A node upgrade,
// C:\\ vs c:\\, an 8.3 short name or an nvm-windows switch changes the paths before the marker; the marker stays.
// String search only (rule: no regex as a mechanism). A leading `& ` (the PowerShell field) is before the marker.
// #1468 (D-GEMINI-SEP-TOKEN-1): the npm-layout Gemini extension names `${extensionPath}${/}hook.mjs`; the host's
// `${/}` separator token counts as a path separator too, as in doctor-config (HOOK_SCRIPT_SEPS).
const MARK_LEFT = ["/", "\\", '"'];
export function isOwnHookCommand(cmd: unknown, agent: string): boolean {
  if (typeof cmd !== "string") return false;
  const at = cmd.lastIndexOf(HOOK_BUNDLE);
  if (at <= 0) return false;
  if (!MARK_LEFT.includes(cmd[at - 1]) && !cmd.startsWith(HOST_SEP_TOKEN, at - HOST_SEP_TOKEN.length)) return false;
  let tail = cmd.slice(at + HOOK_BUNDLE.length);
  if (tail.startsWith('"')) tail = tail.slice(1);
  return tail.trim() === `${AGENT_FLAG} ${agent}`;
}
const holdsOwn = (v: unknown, agent: string): boolean =>
  typeof v === "string" ? isOwnHookCommand(v, agent)
    : Array.isArray(v) ? v.some((x) => holdsOwn(x, agent))
    : isObj(v) ? Object.values(v).some((x) => holdsOwn(x, agent)) : false;

// ADR-0020 merge: objects merge key by key; in an array, an own item (it holds an own hook command, at any package
// path) that differs from the wanted one is replaced, user items stay; scalars take the wanted value.
const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);
function mergeOwn(cur: unknown, want: unknown, agent: string): unknown {
  if (isObj(want)) {
    const base: Json = isObj(cur) ? { ...cur } : {};
    for (const [k, v] of Object.entries(want)) base[k] = mergeOwn(base[k], v, agent);
    return base;
  }
  if (Array.isArray(want)) {
    const base = Array.isArray(cur) ? cur.filter((x) => !holdsOwn(x, agent) || want.some((w) => same(w, x))) : [];
    for (const w of want) if (!base.some((x) => same(x, w))) base.push(w);
    return base;
  }
  return want;
}

/** The format of a host file: the MCP config row's format when the file is that config (opencode.json), else JSON. */
const fileFormat = (row: CheckRow, file: string): HostConfigFormat => (row.config?.file === file ? row.config.format : "json");

/** One edit of `file` (a JSON host file), chained on any earlier edit of the same file in this plan. */
function planJsonKeys(row: CheckRow, edits: FileEdit[], file: string, format: HostConfigFormat, want: (doc: Json) => [readonly string[], unknown][]): void {
  const prior = edits.find((e) => e.file === file);
  const text = prior ? prior.after : readOr(file);
  let doc: unknown = {};
  // D-WIN-JSONC-1: the host's own format (OpenCode reads opencode.json as JSONC), read by the one shared host-config parser.
  if (text !== undefined && text.trim() !== "") { try { doc = parseHostConfig(row.id, file, text, format); } catch (e) { throw new Error(parseFail(row, file, e)); } }
  if (!isObj(doc)) throw new Error(parseFail(row, file));
  let res;
  try { res = editHostConfigText(row.id, file, text ?? "", format, want(doc)); }
  catch (e) { if (e instanceof CtxError) throw new Error(parseFail(row, file, e)); throw e; }
  if (!res.edits.length) return;
  const changes = res.edits.map((e) => ({ file, ...e }));
  if (prior) chainEdit(prior, res.text, changes);
  else edits.push({ file, before: text, after: res.text, changes, format });
}

/** D-HA-CODEX-TRUST-1: one [hooks.state."<key>"] table per own handler in the planned hooks.json, chained on any
 *  earlier edit of config.toml in this plan (the MCP server entry). */
function planCodexTrust(row: CheckRow, edits: FileEdit[], hooksFile: string, file: string, command: string, env: SetupContext["env"]): void {
  const hooksText = edits.find((e) => e.file === hooksFile)?.after ?? readOr(hooksFile);
  if (hooksText === undefined) return;
  const want = codexTrustEntries(hooksFile, JSON.parse(hooksText), command, env);
  if (!want.length) return;
  const prior = edits.find((e) => e.file === file);
  const text = prior ? prior.after : readOr(file);
  let res;
  try { res = editHostConfigText(row.id, file, text ?? "", "toml", want); }
  catch (e) { if (e instanceof CtxError) throw new Error(parseFail(row, file, e)); throw e; }
  if (!res.edits.length) return;
  const changes = res.edits.map((e) => ({ file, ...e }));
  if (prior) chainEdit(prior, res.text, changes);
  else edits.push({ file, before: text, after: res.text, changes, format: "toml" });
}

/** D-HF-OPENCODE-GATE-1: OpenCode 1.19.5 loads every entry of the plugin list and skips a missing file without an
 *  error. The native install writes "context-mode@<tag>" or, on 1.19.6, the bare name (D-1494-OC119-BARE-NATIVE-1):
 *  with it our path entry would load the plugin twice (every hook fires twice), so the path entry is dropped; a stale
 *  path entry of ours (the file is gone, .../context-mode/opencode/plugin.js) never loads, so it is dropped too.
 *  Entries of the user are kept. */
function isNativeSpec(e: unknown, bareV1: boolean): boolean { return isNativeOpencodeEntry(e, OPENCODE_PLUGIN_KEY, bareV1); }
function isStaleOwnPlugin(e: unknown, entry: string): boolean {
  if (typeof e !== "string" || e === entry || !path.isAbsolute(e)) return false;
  // D-OC2-ENTRY-1: the file form <pkg>/opencode/plugin.js of an earlier setup loads twice next to the dir entry and
  // OpenCode 2 refuses it, so it goes whether or not the file is still there.
  if (e === path.join(entry, ...OPENCODE_PLUGIN_PATH)) return true;
  if (existsSync(e)) return false;
  const seg = e.split("\\").join("/").split("/");
  const n = seg.length;
  if (n >= 3 && seg[n - 1] === "plugin.js" && seg[n - 2] === "opencode" && seg[n - 3] === "context-mode") return true;
  return n >= 2 && seg[n - 1] === "context-mode" && seg[n - 2] === "node_modules"; // a package dir entry of ours that is gone
}
function wantedPluginList(list: unknown[], entry: string, nativeElsewhere: boolean, bareV1: boolean): unknown[] {
  const native = nativeElsewhere || list.some((e) => isNativeSpec(e, bareV1));
  const kept = list.filter((e) => !(native && e === entry) && !isStaleOwnPlugin(e, entry));
  return native || kept.includes(entry) ? kept : [...kept, entry];
}
/** True when an OpenCode config names our package under "plugins" (2.x) or "plugin" (1.19). */
function nativeListed(doc: unknown, bareV1: boolean): boolean {
  return isObj(doc) && [OPENCODE_PLUGINS_KEY, OPENCODE_PLUGIN_KEY].some((k) => {
    const v = doc[k];
    return Array.isArray(v) && v.some((e) => isNativeOpencodeEntry(e, k, bareV1));
  });
}
/** D-OC2-NATIVE-CMD-1: `opencode plugin add context-mode` on OpenCode 2 writes the spec to a "plugins" key (1.19 writes "plugin").
 *  D-R54-OC2-BARE-NATIVE-1 (#1344): 2.2.6 writes the bare name there, and OpenCode merges every config file of its
 *  config dir (D-R49-DOCTOR-1339-2), so a native entry in opencode.jsonc counts for the opencode.json list too. */
function nativePluginsKey(doc: unknown, file: string, bareV1: boolean): boolean {
  const native = (d: unknown) => nativeListed(d, bareV1);
  if (native(doc)) return true;
  // D-R54-OC-PLUGINS-DIR-1 (#1349): a plugin file of ours in <config dir>/plugins loads the hooks with no list entry.
  // A file whose package OpenCode cannot find loads nothing. Review round 2: only the config dir counts here, because
  // setup edits only the global file; a <project>/.opencode/plugins file loads in that one project (pluginListIssue).
  if (opencodeDirPlugin([path.dirname(file)]) !== undefined) return true;
  return OPENCODE_CONFIG_FILES.map((n) => path.join(path.dirname(file), n)).filter((f) => f !== file).some((f) => {
    const text = readOr(f);
    if (text === undefined || text.trim() === "") return false;
    try { return native(parseHostConfig("opencode", f, text, "jsonc")); } catch { return false; }
  });
}
/** D-R54-OC-PLUGINS-DIR-1 (review round 2): a <project>/.opencode/plugins file of ours that OpenCode loads. */
function projectPluginFile(h: Extract<HookInstall, { kind: "plugin-list" }>): string | undefined {
  return opencodeDirPlugin([opencodeProjectDir(h.worktree)]);
}

/** D-1672-OC-PROJECT-ENTRY-1 (#1672): the project's own opencode.json(c) that lists our native entry. OpenCode merges it, so
 *  the plugin loads in this project; setup never edits it. A file that does not parse lists nothing. */
function projectNativeFile(h: HookInstall): string | undefined {
  if (h.kind !== "plugin-list") return undefined;
  const bareV1 = opencodeBareLoadsV1(h.cache);
  return OPENCODE_CONFIG_FILES.map((n) => path.join(h.worktree, n)).find((f) => {
    const text = readOr(f);
    if (text === undefined || text.trim() === "") return false;
    try { return nativeListed(parseHostConfig("opencode", f, text, "jsonc"), bareV1); } catch { return false; }
  });
}

/** The fix line for an agent FAIL when setup is not the fix: our global entry next to a project plugins file of ours
 *  is fixed by removing that file (setup never edits a project file). undefined = the setup command. */
export function fixLineOf(row: CheckRow): string | undefined {
  const h = row.hookInstall;
  if (h.kind !== "plugin-list") return undefined;
  const proj = projectPluginFile(h);
  return proj !== undefined && pluginListIssue(h)?.startsWith(proj) ? `remove ${proj}` : undefined;
}

/** The one-line reason hook-registered fails on a plugin-list channel, from the file as it is now. */
function pluginListIssue(h: Extract<HookInstall, { kind: "plugin-list" }>): string | undefined {
  const text = readOr(h.file);
  if (text === undefined) return undefined;
  let doc: unknown;
  try { doc = parseHostConfig("opencode", h.file, text, fileFormat({ id: "opencode" } as CheckRow, h.file)); } catch { return undefined; }
  const cur = isObj(doc) ? doc[h.key[0]] : undefined;
  const list = Array.isArray(cur) ? cur : [];
  const listed = list.includes(h.entry);
  if (listed && nativePluginsKey(doc, h.file, opencodeBareLoadsV1(h.cache))) return `${h.file}: context-mode loads twice (native entry and ${h.entry}), every hook fires twice; run: context-mode setup`;
  // D-R54-OC-PLUGINS-DIR-1 (review round 2): the global entry loads the hooks in every project, a project plugins file
  // only in its own project, so the fix is to remove the project file (setup never edits a project file).
  const proj = listed ? projectPluginFile(h) : undefined;
  if (proj !== undefined) return `${proj}: context-mode loads twice in this project (this file and ${h.entry} in ${h.file}), every hook fires twice; remove ${proj}, the ${h.file} entry loads the hooks in every project`;
  const stale = list.find((e) => isStaleOwnPlugin(e, h.entry));
  if (stale !== undefined) return `${h.file}: plugin file missing, so OpenCode never loads the hooks (${String(stale)}); run: context-mode setup`;
  return undefined;
}

/** D-NI-KIRO-GATE-1: kiro counts an own hook with "enabled": false as registered but never runs it. The one-line reason, or undefined. */
function kiroDisabledIssue(h: Extract<HookInstall, { kind: "file" }>): string | undefined {
  const text = readOr(h.file);
  if (text === undefined) return undefined;
  let doc: unknown;
  try { doc = parseHostConfig("kiro", h.file, text, "json"); } catch { return undefined; }
  const hooks = isObj(doc) && Array.isArray(doc.hooks) ? doc.hooks : [];
  const off = hooks.filter((e) => isObj(e) && e.enabled === false && isObj(e.action) && isOwnHookCommand(e.action.command, "kiro")).map((e) => String((e as Json).name));
  return off.length ? `${h.file}: kiro skips the disabled context-mode hook${off.length > 1 ? "s" : ""} (${off.join(", ")}); set "enabled" to true or run: context-mode setup` : undefined;
}

/** ADR-0020 hook channel: write or merge the host hook file, or add the in-process plugin list entry. */
function planHookInstall(row: CheckRow, edits: FileEdit[], env: SetupContext["env"]): void {
  const h = row.hookInstall;
  if (h.kind === "file") {
    planJsonKeys(row, edits, h.file, fileFormat(row, h.file), (doc) => Object.keys(h.shape).map((k) => [[k], mergeOwn(doc[k], h.shape[k], row.id)]));
    if (h.trust) planCodexTrust(row, edits, h.file, h.trust, h.command, env);
  } else if (h.kind === "plugin-list") {
    planJsonKeys(row, edits, h.file, fileFormat(row, h.file), (doc) => {
      const cur = doc[h.key[0]];
      const list = Array.isArray(cur) ? cur : [];
      const bareV1 = opencodeBareLoadsV1(h.cache);
      const want = wantedPluginList(list, h.entry, nativePluginsKey(doc, h.file, bareV1), bareV1);
      if (cur === undefined && want.length === 0) return [];
      return [[h.key, want.length === list.length && want.every((e, i) => e === list[i]) ? list : want]];
    });
  }
}

/** D-R133-OC-JSONC-1 (#1497): setup up to 2.2.17 wrote its entries to opencode.json beside the user's opencode.jsonc, and
 *  OpenCode 1.19.5 takes the plugin list of opencode.jsonc alone. Setup now writes opencode.jsonc (the readHostConfig pick),
 *  so it moves its own MCP entry and plugin entry out of that opencode.json; every user key and entry there stays. */
function planOpencodeJson(row: CheckRow, edits: FileEdit[]): void {
  const h = row.hookInstall;
  if (row.id !== "opencode" || h.kind !== "plugin-list" || path.basename(h.file) !== OPENCODE_CONFIG_FILES[0]) return;
  const json = path.join(path.dirname(h.file), OPENCODE_CONFIG_FILES[1]);
  if (readOr(json) === undefined) return;
  planJsonKeys(row, edits, json, "jsonc", (doc) => {
    const out: [readonly string[], unknown][] = [];
    const mcp = doc.mcp;
    if (isObj(mcp) && opencodeMcpOwn(mcp[SERVER_KEY])) out.push([Object.keys(mcp).length === 1 ? ["mcp"] : ["mcp", SERVER_KEY], undefined]);
    const list = doc[h.key[0]];
    if (Array.isArray(list)) {
      const kept = list.filter((e) => e !== h.entry && !isStaleOwnPlugin(e, h.entry));
      if (kept.length !== list.length) out.push([h.key, kept.length ? kept : undefined]);
    }
    return out;
  });
}

/** ADR-0020 skill channel: <dir>/<name>/SKILL.md rendered with the agent's tool name prefix. */
function planSkills(row: CheckRow, edits: FileEdit[]): void {
  const s = row.skillInstall;
  if (s.kind !== "dir") return;
  for (const f of s.files) {
    if (!existsSync(f.src)) throw new Error(`preflight: ${f.src} is missing`);
    const after = renderSkill(readFileSync(f.src, "utf8"), s.prefixes);
    const before = readRaw(f.file);
    if (before !== after) edits.push({ plain: true, file: f.file, before, after, changes: [{ file: f.file, path: f.name, before: before === undefined ? null : "old", after: "SKILL.md" }] });
  }
}

/** ADR-0026 decision 11 (D-OMP-SETUP-1): when OMP imports a context-mode server from ~/.claude.json, OMP's own
 *  denylist `disabledServers` in <OMP agent dir>/mcp.json gets our name (merge, every other key stays). Import off: no write. */
function planOmpImport(row: CheckRow, edits: FileEdit[], ctx: SetupContext): void {
  const files = ompImportFiles(ctx.env, ctx.home);
  if (!ompImportsUs(files, ctx.env)) return;
  planJsonKeys(row, edits, files.mcp, "json", (doc) => {
    const cur = Array.isArray(doc[OMP_DISABLED_SERVERS_KEY]) ? doc[OMP_DISABLED_SERVERS_KEY] as unknown[] : [];
    return cur.includes(SERVER_KEY) ? [] : [[[OMP_DISABLED_SERVERS_KEY], [...cur, SERVER_KEY]]];
  });
}

function planRow(row: CheckRow, listed: boolean, stale: boolean, env: SetupContext["env"], disabled = false): Plan {
  const edits: FileEdit[] = [];
  if (row.config) {
    const c = row.config;
    const before = readOr(c.file);
    let res;
    try { res = editHostConfigText(row.id, c.file, before ?? "", c.format, ownConfigEdits(row, c, before ?? "")); }
    catch (e) { if (e instanceof CtxError) throw new Error(parseFail(row, c.file, e)); throw e; }
    if (res.edits.length) edits.push({ file: c.file, before, after: res.text, changes: res.edits.map((e) => ({ file: c.file, ...e })), format: c.format });
  }
  for (const hf of row.hookFiles) { const e = planHookFile(row, hf); if (e) edits.push(e); }
  planHookInstall(row, edits, env);
  planOpencodeJson(row, edits);
  planSkills(row, edits);
  const cli = row.config || !row.cli || listed ? [] : row.cli.install;
  // D-US-1: a listed plugin whose copy is older than the package gets the host's own update command, not a reinstall.
  const refresh = listed && stale && row.copy ? [row.copy.marketplace, row.copy.refresh] : []; // #1338: `plugin update` reads the marketplace listing, so that is refreshed first
  // D-CC-HOOKS-RUN-1: a listed but disabled plugin runs no hooks; the host's own enable command turns it on.
  if (listed && disabled && row.copy) refresh.push(row.copy.enable);
  return { edits, cli, refresh };
}

// ---------- verify ----------

function listCheck(row: CheckRow, ctx: SetupContext): Check | undefined {
  const ls = listState(row, ctx);
  return ls.noList ? undefined : ls.check;
}

const STATUS_KEY = "Status:";
const DISABLED_WORD = "disabled";
type PluginStatus = "enabled" | "disabled" | undefined;
/** D-CC-HOOKS-RUN-1, `claude plugin list` (2.1.274): a block per plugin, its header names the id, an indented
 *  "Status: <mark> enabled|disabled" line follows. Undefined: the host did not list the plugin. */
function statusOf(row: CheckRow, text: string): PluginStatus {
  const c = row.copy;
  if (!c) return undefined;
  let mine = false;
  for (const raw of text.split("\n")) {
    const t = raw.trim();
    if (raw.length && !raw.startsWith("  ")) { mine = false; continue; }
    if (t.split(" ").includes(c.plugin)) { mine = true; continue; }
    if (mine && t.startsWith(STATUS_KEY)) return t.split(" ").includes(DISABLED_WORD) ? "disabled" : "enabled";
  }
  return undefined;
}

/** D-OC2-DOCTOR-1: OpenCode 2 (npm @opencode/cli) has no --pure and talks to a background service unless --standalone
 *  is given; OpenCode 1.x keeps --pure (D-HF-OPENCODE-LIST-1). The host version picks the form. */
function opencodeVersion(bin: string, env: SetupContext["env"]): { major: number } | { error: string; out: string } {
  const r = runBin(bin, ["--version"], env);
  const text = `${r.stdout}${r.stderr}`;
  const digits = text.split("").filter((c) => (c >= "0" && c <= "9") || c === ".").join("");
  // D-OC1-LIST-2 (#1362): no digits is no version. Number("") is 0, which used to pick the 1.x form for any host.
  if (!digits.split(".")[0]) return { error: `${bin} --version printed no version: ${text.trim().split("\n")[0] ?? ""}`, out: text };
  return { major: Number(digits.split(".")[0]) };
}
function opencodeMajor(bin: string, env: SetupContext["env"]): number {
  const v = opencodeVersion(bin, env);
  return "major" in v ? v.major : Number.NaN;
}

/** The list check on OpenCode reads the config the CLI itself loaded, after its own parse: same file choice, same
 *  Windows path, same JSONC rules as the host, and no MCP server is started.
 *  D-OC2-LIST-1 (#1308): OpenCode 2.2.5 `mcp list --standalone` prints before its private server has connected the
 *  MCP servers ("No MCP servers configured" for a correct entry). `debug config --standalone` prints one document per
 *  file it read, the entry at info.mcp.servers.<name>.
 *  D-OC1-LIST-2 (#1362): OpenCode 1.x `mcp list --pure` connects every MCP server of the user, so one server that never
 *  answers holds it past the budget (32.6 s on 1.19.5). `debug config --pure` prints the merged config, the entry at
 *  mcp.<name>; --pure keeps the D-HF-OPENCODE-LIST-1 rule (no plugin install is waited on). */
const OC_CONFIG_ARGS = { 1: ["debug", "config", "--pure"], 2: ["debug", "config", "--standalone"] } as const;
function opencodeListCheck(bin: string, major: number, env: SetupContext["env"]): Check {
  const args = major >= 2 ? OC_CONFIG_ARGS[2] : OC_CONFIG_ARGS[1];
  const r = runBinToFile(bin, [...args], env); // #1570 D-1570-OC-OUT-FILE-1
  const what = `${bin} ${args.join(" ")}`;
  const first = (s: unknown) => `${s}`.trim().split("\n")[0] ?? "";
  let out: unknown;
  try { out = JSON.parse(`${r.stdout}`); } catch { out = undefined; }
  // #1386 D-1386-OC-LIST-EXIT-1: the host command itself did not run (OpenCode 2.2.6 on Termux exits 1 with "ERROR" and
  // the reason on the next line). It says nothing about our entry, so the install checks on the files decide; the list
  // check is a WARN that quotes the host's own lines (D-1378-GEMINI-DISK-1). A list that runs without our entry stays red.
  if (r.status !== 0) {
    const host = `${r.stderr}`.split("\n").map((l) => l.trim()).filter(Boolean).slice(0, 3).join(" ");
    return { name: "list", ok: true, warn: true, detail: `${what} exited ${r.status}: ${host}; doctor checked the entry and hooks on disk` };
  }
  if (major >= 2) {
    if (!Array.isArray(out)) return { name: "list", ok: false, detail: `${what} printed no config list: ${first(r.stdout)}` };
    const listed = out.some((d) => isObj(d) && isObj(d.info) && isObj(d.info.mcp) && isObj(d.info.mcp.servers) && isObj(d.info.mcp.servers[SERVER_KEY]));
    const read = out.filter(isObj).map((d) => d.path).filter((p): p is string => typeof p === "string");
    return { name: "list", ok: listed, detail: listed ? undefined : `${what} does not load mcp.servers.${SERVER_KEY}; it read: ${read.join(", ") || "no config"}` };
  }
  if (!isObj(out)) return { name: "list", ok: false, detail: `${what} printed no config: ${first(r.stdout)}` };
  const mcp = isObj(out.mcp) ? out.mcp : {};
  const listed = isObj(mcp[SERVER_KEY]);
  return { name: "list", ok: listed, detail: listed ? undefined : `${what} does not load mcp.${SERVER_KEY}; it loads mcp: ${Object.keys(mcp).join(", ") || "none"}` };
}

/** D-SETUP-HOST-BROKEN-1 (#1308): a host CLI that cannot start names its own fix. Setup reports SKIPPED with that fix
 *  line first and writes nothing: there is nothing to roll back and nothing of ours to fix.
 *  D-SETUP-COPILOT-SHIM-1 (#1360): VS Code's `copilot` launcher (copilot_shim) is on PATH with no Copilot CLI behind it;
 *  with no terminal it prints "GitHub Copilot CLI was not found. ..." and exits 127. All its variants share that prefix. */
export const HOST_BROKEN_PREFIX = "host broken: run ";
type HostBrokenEntry = { text: string; prefix: string; fix: string; cause?: string; alt?: { word: string; fix: string } };
const HOST_BROKEN: Partial<Record<string, readonly HostBrokenEntry[]>> = {
  copilot: [
    { text: "no platform package found", prefix: HOST_BROKEN_PREFIX, fix: "npm install -g @github/copilot" },
    { text: "GitHub Copilot CLI was not found", prefix: "copilot not installed: run ", fix: "npm install -g @github/copilot" },
    // #1514 D-1514-COPILOT-NO-MCP-1: Copilot CLI 0.0.353 has no `mcp` subcommand; `copilot mcp list` exits 1 with "error:
    // Invalid command format." Setup installs through `copilot mcp add` (ADR-0023), so the host's own update comes first.
    { text: "Invalid command format", prefix: "copilot needs an update for copilot mcp add: run ", fix: "npm install -g @github/copilot" },
  ],
  // #1467 D-1467-OMP-BUN-1: OMP 19.4.9 checks its Bun runtime before any command (plugin list, --version, plugin install):
  // "error: Bun runtime must be >= 1.4.4 (found v1.3.12). Please upgrade: bun upgrade", exit 1, nothing written.
  // #1678 D-1678-OMP-DIR-GONE-1: the omp launcher of a source checkout runs `bun --cwd=<checkout>`; with that folder gone Bun
  // prints "ENOENT: ... Could not change directory to "<checkout>"" and exits 1 before OMP runs.
  omp: [
    { text: "Bun runtime must be", prefix: "omp needs a newer Bun: run ", fix: "bun upgrade" },
    { text: "Could not change directory to", prefix: "omp starts in a folder that is gone: put it back, or run ", fix: "npm install -g @oh-my-pi/pi-coding-agent@latest" },
  ],
  // #1475 D-1475-HOST-NO-START-1: Node stops each launcher before the host runs. @openai/codex bin/codex.js throws
  // "Missing optional dependency @openai/codex-<platform>. Reinstall Codex: <pm> install -g @openai/codex@latest" when its
  // platform package is gone; npm's gemini shim runs a @google/gemini-cli bundle/gemini.js that is gone (MODULE_NOT_FOUND).
  // #1496 #1492 D-1496-HOST-NO-ENTRY-1: npm's codex/qwen shim runs node on an entry file that is gone (CJS "Cannot find
  // module"); #1488: a gemini bundle imports a package that is gone (ESM "Cannot find package"). Node prints both before
  // the host runs.
  // #1522 D-1522-HOST-NO-BINARY-1: older @openai/codex launchers (0.130.0) spawn vendor/<triple>/codex/codex with no check
  // first; with that binary gone Node prints "Error: spawn <path> ENOENT" (EACCES alike) and the launcher exits 1.
  codex: [
    { text: "Missing optional dependency @openai/codex", prefix: HOST_BROKEN_PREFIX, fix: "npm install -g @openai/codex@latest" },
    { text: "Cannot find module", prefix: HOST_BROKEN_PREFIX, fix: "npm install -g @openai/codex@latest" },
    { text: "Error: spawn ", prefix: HOST_BROKEN_PREFIX, fix: "npm install -g @openai/codex@latest" },
    // #1551 D-1551-CODEX-CONFIG-1: codex 0.178.0 reads its config.toml before any command but --version; a setting it
    // refuses stops every command with "Error: failed to load bootstrap configuration", then "Caused by:" and the setting.
    { text: "failed to load bootstrap configuration", prefix: "codex cannot load its config.toml: ", fix: "fix the setting codex names", cause: "Caused by:" },
  ],
  gemini: [
    { text: "Cannot find module", prefix: HOST_BROKEN_PREFIX, fix: "npm install -g @google/gemini-cli@latest" },
    { text: "Cannot find package", prefix: HOST_BROKEN_PREFIX, fix: "npm install -g @google/gemini-cli@latest" },
  ],
  // #1622 D-1622-HOST-BROKEN-CLAUDE-PI-1: @anthropic-ai/claude-code 2.x ships bin/claude.exe as a placeholder that its
  // postinstall replaces with the native binary; with the script skipped the placeholder prints "Error: claude native
  // binary not installed." and its own reinstall line, exit 126. The fix is that line as Claude Code prints it (npm 12
  // skips install scripts without --allow-scripts), so it stays npm's form.
  claude: [
    { text: "claude native binary not installed", prefix: HOST_BROKEN_PREFIX, fix: "npm i -g @anthropic-ai/claude-code --allow-scripts=@anthropic-ai/claude-code" },
  ],
  // #1622: pi 1.x runs node on dist/bundle/cli.js, so a gone entry file (CJS) or a bundle import that is gone (ESM) stops
  // Node before pi runs, as for codex, qwen and gemini.
  pi: [
    { text: "Cannot find module", prefix: HOST_BROKEN_PREFIX, fix: "npm install -g @earendil-works/pi-coding-agent@latest" },
    { text: "Cannot find package", prefix: HOST_BROKEN_PREFIX, fix: "npm install -g @earendil-works/pi-coding-agent@latest" },
  ],
  // #1557 D-1557-WIN-EXE-1: Windows' own text for an exe it cannot run (ERROR_EXE_MACHINE_TYPE_MISMATCH) names the exe path;
  // the package dir in it picks the reinstall: opencode-ai is OpenCode 1.19, @opencode/cli is OpenCode 2.
  opencode: [
    { text: "is not compatible with the version of Windows", prefix: HOST_BROKEN_PREFIX, fix: "npm install -g opencode-ai@latest",
      alt: { word: "@opencode", fix: "npm install -g @opencode/cli@latest" } },
  ],
  // #1535 D-1535-QWEN-CATALOG-1: qwen 1.0 checks its model settings before a command runs (ModelNotAvailableError): "Main
  // model ... not found in its catalog. ... Run /auth to sign in again, or /model to choose another model.", exit 1.
  qwen: [
    { text: "Cannot find module", prefix: HOST_BROKEN_PREFIX, fix: "npm install -g @qwen-code/qwen-code@latest" },
    { text: "not found in its catalog", prefix: "qwen needs a model from its catalog: run ", fix: "qwen, then /model" },
    // #1565 D-1565-QWEN-DISABLED-1: the same check refuses a selected model with enabled: false (qwen 1.0.0-preview.1
    // modelProviderManager.ts selectBase): "Model '<key>' is disabled.", exit 1.
    { text: "' is disabled.", prefix: "qwen's model is disabled: run ", fix: "qwen, then /model" },
  ],
};
const NPM_GLOBAL_ADD = "npm install -g ";
const BUN_GLOBAL_ADD = "bun add -g ";
const BUN_HOME_DIR = ".bun";
/** #1488: a host that Bun installed (its launcher under ~/.bun) gets Bun's own global install line, not npm's. */
function nativeFix(fix: string, file: string | undefined): string {
  const bun = file !== undefined && path.resolve(file).split(path.sep).includes(BUN_HOME_DIR);
  return bun && fix.startsWith(NPM_GLOBAL_ADD) ? BUN_GLOBAL_ADD + fix.slice(NPM_GLOBAL_ADD.length) : fix;
}
/** #1609 D-1609-BUN-SHIM-1: Bun's Windows bin shim (~/.bun/bin/<name>.exe, bun_shim_impl) reads <name>.bunx next to it.
 *  With that file gone or torn it prints "error: could not find|open|read bin metadata ..." or "bin metadata is corrupt"
 *  and no host command runs. The host's own npm reinstall line, in Bun's form, is the fix. */
const BUN_SHIM_TEXT = "bin metadata";
function bunShimEntry(bin: string, out: string): HostBrokenEntry | undefined {
  if (!out.includes(BUN_SHIM_TEXT)) return undefined;
  const npm = HOST_BROKEN[bin]?.find((e) => e.fix.startsWith(NPM_GLOBAL_ADD));
  return npm && { text: BUN_SHIM_TEXT, prefix: HOST_BROKEN_PREFIX, fix: BUN_GLOBAL_ADD + npm.fix.slice(NPM_GLOBAL_ADD.length) };
}
function hostBroken(bin: string, out: string, env: SetupContext["env"]): string | undefined {
  const b = HOST_BROKEN[bin]?.find((e) => out.includes(e.text)) ?? bunShimEntry(bin, out);
  if (!b) return undefined;
  const lines = out.trim().split("\n");
  // cause: the host's own reason is the first non-empty line after this marker line, not the line with the text
  const at = b.cause === undefined ? -1 : lines.findIndex((l) => l.includes(b.cause as string));
  const after = at === -1 ? undefined : lines.slice(at + 1).find((l) => l.trim() !== "");
  const line = (after ?? lines.find((l) => l.includes(b.text)) ?? lines[0]).trim();
  const fix = b.alt !== undefined && line.includes(b.alt.word) ? b.alt.fix : b.fix;
  return `${b.prefix}${nativeFix(fix, hostBin(bin, env).file)} (${line})`;
}

/** D-1653-HOST-EXIT-127-1 (#1653): exit 127 is the shell's "command not found". The command on PATH answered, but no
 *  host is behind it: a terminal's agent shim ("Configured agent is unavailable. ...", ~/.cmuxterm/cmux-cli-shims/<id>/pi)
 *  or a launcher whose target is gone. As the VS Code copilot launcher (D-SETUP-COPILOT-SHIM-1): SKIPPED, the host's line. */
const EXIT_NOT_FOUND = 127;
function hostMissing(bin: string, status: number | null, out: string, env: SetupContext["env"]): string | undefined {
  if (status !== EXIT_NOT_FOUND) return undefined;
  const line = out.split("\n").map((l) => l.trim()).find((l) => l !== "") ?? "no output";
  return `${bin} not installed: ${hostBin(bin, env).file ?? bin} exited ${EXIT_NOT_FOUND} (${line})`;
}

/** #1537 D-1537-GEMINI-OLD-1: Gemini CLI 0.1.9 has no `extensions` command, 0.4.0 adds `extensions link`, 0.20.0 adds its
 *  --consent (yargs builder of commands/extensions/link.js), and extension hooks load from 0.21.0. Setup keeps --consent:
 *  a link without it is MCP only. A host whose own `<cmd> --help` shows no `<cmd> <` usage line, or no Options entry for a
 *  flag setup passes, needs its update first; the fix follows its installer (Homebrew Cellar, Bun, else npm). */
const HOST_UPDATE: Partial<Record<string, { words: number; fix: string; brew: string }>> = {
  gemini: { words: 2, fix: "npm install -g @google/gemini-cli@latest", brew: "brew upgrade gemini-cli" },
};
const BREW_CELLAR_DIR = "Cellar";
/** The option names of a yargs help text: each line that starts with "-", up to its first double space ("-d, --debug"). */
function helpOptions(help: string): Set<string> {
  const names = new Set<string>();
  for (const line of help.split("\n")) {
    const t = line.trim();
    if (!t.startsWith("-")) continue;
    for (const n of t.split("  ")[0].split(",")) names.add(n.trim().split(" ")[0]);
  }
  return names;
}
/** One SKIPPED line when the host's own help for `args` lacks the command or a flag in it; undefined when it has both or
 *  gives no help text. Read only after the host gave a non-zero exit, so a working host runs no extra command. */
function hostNeedsUpdate(bin: string, args: readonly string[] | undefined, env: SetupContext["env"]): string | undefined {
  const u = HOST_UPDATE[bin];
  if (!u || !args) return undefined;
  const cmd = args.slice(0, u.words).join(" ");
  const h = runBin(bin, [...args.slice(0, u.words), "--help"], env);
  if (h.status !== 0) return undefined;
  const help = `${h.stdout}${h.stderr}`;
  const has = help.split("\n").some((l) => l.includes(`${bin} ${cmd} <`));
  const options = helpOptions(help);
  if (!options.has("--help")) return undefined; // no yargs help text: nothing to read the command from
  const missing = args.filter((a) => a.startsWith("--") && !(has && options.has(a)));
  if (has && !missing.length) return undefined;
  const file = hostBin(bin, env).file;
  const v = runBin(bin, ["--version"], env);
  const version = v.status === 0 ? `${v.stdout}`.trim().split("\n")[0] : "";
  const used = [bin, cmd, ...args.filter((a) => a.startsWith("--"))].join(" ");
  return `${bin} needs an update for ${used}: run ${hostUpdateFix(u, file)} (${[`${bin} ${version}`.trim(), file].filter(Boolean).join(" at ")})`;
}
/** The host's own update line, by its installer: Homebrew Cellar, Bun, else npm. */
function hostUpdateFix(u: { fix: string; brew: string }, file: string | undefined): string {
  const brew = file !== undefined && realpathSync(file).split(path.sep).includes(BREW_CELLAR_DIR);
  return brew ? u.brew : nativeFix(u.fix, file);
}

const GEMINI_PKG = "@google/gemini-cli";
const QWEN_PKG = "@qwen-code/qwen-code";
/** #1539 D-1539-GEMINI-HOOK-KEYS-1, #1546: the version in the package.json named `name` that owns the resolved host file
 *  (npm and Homebrew both link bin/gemini and bin/qwen into that package). No process runs; undefined when the file has no
 *  such owner. */
function hostPkgVersion(file: string | undefined, name: string): string | undefined {
  if (file === undefined) return undefined;
  let pkg;
  try { pkg = owningPackageJson(path.dirname(realpathSync(file))); } catch { return undefined; }
  return pkg?.name === name && typeof pkg.version === "string" ? pkg.version : undefined;
}

/** D-1413-CODEX-LIST-1 (#1413), codex-rs/cli/src/mcp_cmd.rs run_get: `codex mcp get <name> --json` prints the server
 *  object ({ name, enabled, transport, ... }), or exits 1 with "Error: No MCP server named '<name>' found." on stderr. */
/** #1467 D-1467-INSTALL-EXIT-1: the install failure names what the host said (stderr, else its first stdout line, else
 *  "no output"), then the host file setup ran and its --version line, so a report shows which host gave the exit. */
function installExitLine(bin: string, file: string | undefined, args: string[], r: ReturnType<typeof spawnSync>, env: SetupContext["env"]): string {
  const said = `${r.stderr}`.trim() || `${r.stdout}`.trim().split("\n")[0] || "no output";
  const v = runBin(bin, ["--version"], env);
  const version = v.status === 0 ? `${v.stdout}`.trim().split("\n")[0] : "";
  return `${bin} ${args.join(" ")} exited ${r.status}: ${said} (${[file ?? bin, version].filter(Boolean).join(" ")})`;
}

/** D-1467-QWEN-LINK-GONE-1: the qwen link to a source dir with no qwen-extension.json, as a reason and the steps that clear it. */
function qwenGone(row: CheckRow, ctx: SetupContext): { reason: string; fix: string } | undefined {
  const g = row.id === "qwen" ? qwenLinkGone(ctx.env, ctx.home, SERVER_KEY, ctx.pkgDir) : undefined;
  return g && { reason: `qwen keeps a link to ${g.source} (${g.file}); qwen needs ${path.join(g.source, "qwen-extension.json")} there to remove it`, fix: g.fix };
}

function codexGetCheck(what: string, r: ReturnType<typeof spawnSync>): Check {
  let doc: unknown;
  try { doc = JSON.parse(`${r.stdout}`); } catch { doc = undefined; }
  if (r.status === 0 && isObj(doc) && doc.name === SERVER_KEY) return { name: "list", ok: true };
  const host = `${r.stderr}`.split("\n").map((l) => l.trim()).filter(Boolean).slice(0, 3).join(" ") || `${r.stdout}`.trim().split("\n")[0] || `exit ${r.status}`;
  return { name: "list", ok: false, detail: `${what} does not find ${SERVER_KEY}: ${host}` };
}

/** noList: #1428 D-1428-GEMINI-LINK-LIST-1, the host list command gave no extension list (an error answer or exit). */
type ListState = { check?: Check; status: PluginStatus; broken?: string; noList?: true };

/** gemini-cli `extensions list`: "No extensions installed." or a block per extension whose header starts in column 0 as
 *  "<mark> <name> (<version>)". Any other answer (a 402 auth JSON with exit 0, a settings error) is no list. */
const GEMINI_NO_EXTENSIONS = "No extensions installed.";
function extensionListAnswered(out: string): boolean {
  return out.split("\n").some((raw) => {
    const l = raw.trimEnd();
    return l === GEMINI_NO_EXTENSIONS || (l.length > 0 && !l.startsWith(" ") && l.includes(" (") && l.endsWith(")"));
  });
}

/** #1428 D-1428-GEMINI-LINK-LIST-1, r129: `gemini|qwen extensions link <pkgDir>` writes <host dir>/extensions/<name>/
 *  .<host>-extension-install.json { source: <pkgDir>, type: "link" }. manifest: D-1467-QWEN-LINK-GONE-1, qwen loads a link
 *  only while its source holds qwen-extension.json. */
interface ExtensionRecord { dir: string; file: string; manifest?: string }
function extensionRecord(id: string, env: SetupContext["env"], home: string): ExtensionRecord | undefined {
  const at = (root: string, meta: string, manifest?: string): ExtensionRecord => {
    const dir = path.join(root, "extensions", SERVER_KEY);
    return { dir, file: path.join(dir, meta), manifest };
  };
  if (id === "gemini") return at(geminiDirOf(env, home), ".gemini-extension-install.json");
  return id === "qwen" ? at(qwenUserDir(env, home), ".qwen-extension-install.json", "qwen-extension.json") : undefined;
}
/** The record links the extension to this package dir (and the dir holds the host manifest where the host needs it). */
function linksHere(rec: ExtensionRecord, pkgDir: string): boolean {
  let doc: unknown;
  try { doc = JSON.parse(readOr(rec.file) ?? ""); } catch { return false; }
  return isObj(doc) && doc.type === "link" && typeof doc.source === "string" && path.resolve(doc.source) === path.resolve(pkgDir)
    && (rec.manifest === undefined || existsSync(path.join(pkgDir, rec.manifest)));
}
/** With no list answer, the link record and the package hook file show what the host loads. */
function linkedExtension(row: CheckRow, ctx: SetupContext): Check {
  const rec = extensionRecord(row.id, ctx.env, ctx.home);
  if (!rec || !linksHere(rec, ctx.pkgDir)) return { name: "hook-registered", ok: false, detail: `${rec?.file ?? row.id} does not link ${ctx.pkgDir}; run: ${NATIVE_INSTALL[row.id]?.[0]}` };
  const n = row.nativePlugin;
  return n ? diskHookCheck(row, n, ctx.pkgDir) : { name: "hook-registered", ok: true };
}
/** One run of the host list command (claude plugin list takes ~1.8 s): the list check and the plugin status share it. */
function listState(row: CheckRow, ctx: SetupContext): ListState {
  const env = ctx.env;
  const l = row.listCommand;
  if (!l || !hostBin(l.bin, env).file) return { status: undefined };
  if (row.id === "opencode") {
    const v = opencodeVersion(l.bin, env);
    if ("major" in v) return { check: opencodeListCheck(l.bin, v.major, env), status: undefined };
    // #1557 D-1557-WIN-EXE-1: no version and the host's own cause line (an exe Windows cannot run): the host is broken.
    const broken = hostBroken(l.bin, v.out, env);
    return broken ? { check: { name: "list", ok: false, detail: broken }, status: undefined, broken } : { check: { name: "list", ok: false, detail: v.error }, status: undefined };
  }
  const r = runBin(l.bin, l.args, env);
  const what = `${l.bin} ${l.args.join(" ")}`;
  // D-1413-CODEX-LIST-1: a list killed at the budget says nothing about our entry; the detail names the timeout.
  if ((r.error as NodeJS.ErrnoException | undefined)?.code === "ETIMEDOUT") {
    const late = `${what} did not answer in ${VERIFY_TIMEOUT_MS / 1000} s (${r.signal ?? "timeout"})`;
    // #1476 D-1476-PI-LIST-DISK-1 (as D-1428-GEMINI-LINK-LIST-1): pi resolves every user package before it lists (a network
    // install on a first run), so the list can miss the budget. The packages[] entry `pi install` wrote (D-R38-PI-D3-1) is
    // what pi loads: with it the list check is a WARN that names the timeout and the file; without it the check stays red.
    if (row.id === "pi") {
      const file = piInstalledIn(env, ctx.home, ctx.pkgDir, process.cwd());
      return { check: file
        ? { name: "list", ok: true, warn: true, detail: `${late}; context-mode checked the packages[] entry in ${file} on disk` }
        : { name: "list", ok: false, detail: `${late}, and ${piUserSettings(env, ctx.home)} does not list context-mode; run it in a terminal` }, status: undefined };
    }
    // r129 (as #1476): a loaded runner kept qwen's list (about 1 s) past the budget. The link record `qwen extensions link`
    // wrote is what qwen loads: with it the list check is a WARN that names the timeout and the file, and hook-registered
    // reads the package hook file (noList, D-1428-GEMINI-LINK-LIST-1); without it the check stays red.
    // #1512 D-1512-GEMINI-LIST-DISK-1: `gemini extensions link` writes the same record, so gemini takes the same read.
    const rec = extensionRecord(row.id, env, ctx.home);
    if (rec) {
      return linksHere(rec, ctx.pkgDir)
        ? { check: { name: "list", ok: true, warn: true, detail: `${late}; context-mode checked the link in ${rec.file} on disk` }, status: undefined, noList: true }
        : { check: { name: "list", ok: false, detail: `${late}, and ${rec.file} does not link ${ctx.pkgDir}; run it in a terminal` }, status: undefined };
    }
    // #1508 D-1508-CC-LIST-DISK-1 (as #1476): Claude Code's list ran past the budget on a slow host. The user entry
    // `claude plugin install` wrote to installed_plugins.json, with its installPath on disk, is what Claude Code loads, and
    // enabledPlugins in settings.json is its status: with it the list check is a WARN that names the timeout and the file;
    // without it the check stays red, so setup installs and doctor says "not set up".
    const c = row.copy;
    if (c) {
      const live = liveClaudeInstall(claudeDirOf(env, ctx.home), process.cwd());
      return live
        ? { check: { name: "list", ok: true, warn: true, detail: `${late}; context-mode checked the ${live.key} entry in ${c.file} on disk` }, status: live.enabled ? "enabled" : "disabled" }
        : { check: { name: "list", ok: false, detail: `${late}, and ${c.file} has no ${c.plugin} entry whose installPath is on disk; run it in a terminal` }, status: undefined };
    }
    return { check: { name: "list", ok: false, detail: `${late}; run it in a terminal` }, status: undefined };
  }
  // Gemini 0.65.0 writes the list to stderr (D-INST-2), so both streams count.
  const out = `${r.stdout}${r.stderr}`;
  // #1475 D-1475-HOST-NO-START-1: a host that cannot start found nothing; its own cause line and fix are the answer.
  const broken = r.status === 0 ? undefined : hostBroken(l.bin, out, env) ?? hostMissing(l.bin, r.status, out, env);
  if (broken) return { check: { name: "list", ok: false, detail: broken }, status: undefined, broken };
  // #1537 D-1537-GEMINI-OLD-1: a list that exits non-zero on a host with no install command names the host's update.
  const old = r.status === 0 ? undefined : hostNeedsUpdate(l.bin, row.cli?.install[0], env);
  if (old) return { check: { name: "list", ok: false, detail: old }, status: undefined, broken: old };
  if (l.reader === "codex-mcp-get") return { check: codexGetCheck(what, r), status: undefined };
  // #1428 D-1428-GEMINI-LINK-LIST-1 (as D-1386-OC-LIST-EXIT-1): no list says nothing about our entry. The list check is a
  // WARN that quotes gemini's own lines; hook-registered reads the link on disk. A list without our entry stays red.
  // An exit-0 answer that names context-mode stays a list hit, as before #1428.
  if (row.id === "gemini" && (r.status !== 0 || (!extensionListAnswered(out) && !out.includes(SERVER_KEY)))) {
    const host = `${r.stderr}${r.stdout}`.split("\n").map((l) => l.trim()).filter(Boolean).slice(0, 3).join(" ").slice(0, 300);
    return { check: { name: "list", ok: true, warn: true, detail: `${what} gave no extension list (exit ${r.status}): ${host || "no output"}; context-mode checked the linked extension on disk` }, status: undefined, noList: true };
  }
  const ok = r.status === 0 && out.includes("context-mode");
  const check: Check = { name: "list", ok, detail: ok ? undefined : `${what} does not list context-mode` };
  return { check, status: r.status === 0 ? statusOf(row, `${r.stdout}`) : undefined };
}


const DISABLE_ALL_HOOKS = "disableAllHooks";
const SETTINGS_FILES = ["settings.json", "settings.local.json"];
/** D-CC-HOOKS-RUN-1 (live, 2.1.274): `disableAllHooks: true` in the user settings or in <project>/.claude/ stops every
 *  hook, plugin hooks included. Returns the file that sets it (a file that is not JSON is the host's own error). */
function disabledBySettings(row: CheckRow): string | undefined {
  const c = row.copy;
  if (!c) return undefined;
  const dirs = [path.dirname(path.dirname(c.file)), path.join(process.cwd(), ".claude")];
  for (const dir of dirs) {
    for (const name of SETTINGS_FILES) {
      const file = path.join(dir, name);
      const text = readOr(file);
      if (text === undefined) continue;
      let doc: unknown;
      try { doc = JSON.parse(text); } catch { continue; }
      if (isObj(doc) && doc[DISABLE_ALL_HOOKS] === true) return file;
    }
  }
  return undefined;
}

/** D-CC-HOOKS-RUN-1: Claude Code runs plugin hooks only while the plugin is enabled and hooks are not switched off. */
function hookEnabledCheck(row: CheckRow, status: PluginStatus): Check | undefined {
  const c = row.copy;
  if (!c) return undefined;
  if (status === "disabled") return { name: "hook-enabled", ok: false, detail: `${c.plugin} is installed but disabled in ${c.bin}, so its hooks do not run; run: ${c.bin} ${c.enable.join(" ")}` };
  const file = disabledBySettings(row);
  if (file) return { name: "hook-enabled", ok: false, detail: `${file} sets ${DISABLE_ALL_HOOKS}, so ${c.host} runs no hooks; remove "${DISABLE_ALL_HOOKS}" from it` };
  return { name: "hook-enabled", ok: true };
}

function packageVersion(pkgDir: string): string | undefined {
  try {
    const v: unknown = JSON.parse(hostText(readFileSync(path.join(pkgDir, "package.json"), "utf8"))).version;
    return typeof v === "string" ? v : undefined;
  } catch { return undefined; }
}

/** #1338: the two host commands that renew the copy, with the env words of the profile setup found (CLAUDE_CONFIG_DIR). */
function copyFix(c: NonNullable<CheckRow["copy"]>): string {
  return `${c.profile}${c.bin} ${c.marketplace.join(" ")} && ${c.profile}${c.bin} ${c.refresh.join(" ")}`;
}

/** The recorded copy version that differs from the package, when there is one. #1434: `ahead` when every differing
 *  copy is newer than the package (compareVersions): then the package is the old side and npm's own update fixes it. */
function staleCopy(row: CheckRow, pkgDir: string): { old: string; pkg: string; ahead: boolean } | undefined | Check {
  const c = row.copy;
  const pkg = packageVersion(pkgDir);
  const text = c ? readOr(c.file) : undefined;
  if (!c || pkg === undefined || text === undefined) return undefined;
  let entries: unknown;
  try {
    const doc: unknown = JSON.parse(text);
    entries = isObj(doc) && isObj(doc.plugins) ? doc.plugins[c.plugin] : undefined;
  } catch { return { name: "copy", ok: false, detail: `${c.file} is not valid JSON; run ${copyFix(c)}` }; }
  if (!Array.isArray(entries)) return undefined;
  const versions = entries.filter(isObj).map((e) => e.version).filter((v): v is string => typeof v === "string");
  if (!versions.length) return undefined;
  const differ = versions.filter((v) => v !== pkg);
  if (!differ.length) return { name: "copy", ok: true };
  const behind = differ.find((v) => compareVersions(v, pkg) !== 1);
  return behind === undefined ? { old: differ[0], pkg, ahead: true } : { old: behind, pkg, ahead: false };
}

/** #1434: the host runs a newer copy than the installed package. The plugin works; npm's update brings the package level. */
function aheadWarn(c: NonNullable<CheckRow["copy"]>, r: { old: string; pkg: string }): Check {
  return { name: "copy", ok: true, warn: true, detail: `${c.host} runs context-mode ${r.old}, the installed package is ${r.pkg}; update the package: npm install -g context-mode@${channelOf(r.old)}` };
}

/** D-US-1: a host that runs a copy of the package must run the installed version. No record, no check: list covers it. */
function copyCheck(row: CheckRow, pkgDir: string): Check | undefined {
  const r = staleCopy(row, pkgDir);
  if (r === undefined || "name" in r) return r;
  const c = row.copy as NonNullable<CheckRow["copy"]>;
  if (r.ahead) return aheadWarn(c, r);
  return { name: "copy", ok: false, detail: `${c.host} runs context-mode ${r.old}, the installed package is ${r.pkg}; run ${copyFix(c)}` };
}

/** #1338: setup ran the host's own update and the copy is still old. The good install stays: a WARN with the exact commands. */
function copyWarn(row: CheckRow, pkgDir: string, refreshNotes: string[]): Check | undefined {
  const r = staleCopy(row, pkgDir);
  if (r === undefined || "name" in r) return undefined;
  const c = row.copy as NonNullable<CheckRow["copy"]>;
  if (r.ahead) return aheadWarn(c, r);
  const why = refreshNotes.length ? ` (${refreshNotes.join("; ")})` : "";
  return { name: "copy", ok: true, warn: true, detail: `${c.host} still runs context-mode ${r.old}, the installed package is ${r.pkg}${why}; run ${copyFix(c)}` };
}

// #1328 D-NODE-OLD-1: a server that lists only ctx_doctor runs in degraded mode (server.ts isDegraded): its Node is
// below NODE_MIN, or node:sqlite failed to load. Ask that same node binary for its version to name the cause.
function degradedDetail(node: string, env: SetupContext["env"]): string {
  const r = spawnSync(node, ["-p", "process.version"], { env, encoding: "utf8", timeout: VERIFY_TIMEOUT_MS, windowsHide: true });
  const v = `${r.stdout ?? ""}`.trim();
  if (v && nodeTooOld(v)) return `Node too old: ${D2_NODE_DETAIL(v, node)}. Fix: ${D2_NODE_FIX}`;
  return `only ctx_doctor is served: ${D2_SQLITE_DETAIL} under ${node}${v ? ` ${v}` : ""}. Fix: ${D2_SQLITE_FIX}`;
}

function mcpCheck(cmd: string[], env: SetupContext["env"]): Promise<Check> {
  return new Promise((resolve) => {
    // Own process group on POSIX: a terminal Ctrl-C then reaches only the CLI, whose SIGINT handler rolls back and
    // exits 130. Otherwise the server dies first and this check reports a FAIL before the handler runs.
    const child = spawn(cmd[0], cmd.slice(1), { env, stdio: ["pipe", "pipe", "ignore"], detached: process.platform !== "win32", windowsHide: true });
    const reap = (): void => { child.kill(); };
    process.once("exit", reap);
    let buf = "";
    let init = false;
    const done = (ok: boolean, detail?: string): void => { clearTimeout(timer); process.off("exit", reap); child.kill(); resolve({ name: "mcp", ok, detail }); };
    const timer = setTimeout(() => done(false, "no MCP answer before timeout"), VERIFY_TIMEOUT_MS);
    child.on("error", (e) => done(false, e.message));
    child.on("exit", (code) => done(false, `server exited (${code}) before tools/list`));
    // D-CLI-EPIPE-1: a server that dies or closes its input makes the next stdin write fail with EPIPE. With no
    // listener Node throws it as an uncaught error: the CLI exits 1 before it writes the report.
    child.stdin.on("error", (e) => done(false, `server closed its input: ${e.message}`));
    child.stdout.on("data", (d: Buffer) => {
      buf += d.toString();
      let nl;
      while ((nl = buf.indexOf("\n")) >= 0) {
        const line = buf.slice(0, nl); buf = buf.slice(nl + 1);
        let m: Json; try { m = JSON.parse(line); } catch { continue; }
        if (m.id === 1 && !init) {
          init = true;
          child.stdin.write(JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }) + "\n");
          child.stdin.write(JSON.stringify({ jsonrpc: "2.0", id: 2, method: "tools/list", params: {} }) + "\n");
        } else if (m.id === 2) {
          const tools = isObj(m.result) && Array.isArray(m.result.tools) ? m.result.tools.map((t: Json) => t.name) : [];
          const want = [...TOOL_ORDER].sort();
          const got = [...tools].sort();
          const ok = JSON.stringify(got) === JSON.stringify(want);
          done(ok, ok ? undefined : got.length === 1 && got[0] === "ctx_doctor" ? degradedDetail(cmd[0], env) : `tools/list returned ${got.join(",")}, expected ${want.join(",")}`);
        }
      }
    });
    child.stdin.write(JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: {
      protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "context-mode-setup", version: "2.0.0" } } }) + "\n");
  });
}

function hookRound(row: CheckRow, env: SetupContext["env"]): Check {
  const cmd = row.hookRunCommand; // absolute node: the written line may use bare node (D-C166-WIN-FIRE-2)
  const input = JSON.stringify(row.goldenPayload);
  const wall: number[] = [];
  const bare: number[] = [];
  for (let i = 0; i < HOOK_SAMPLES; i++) { // interleaved so host load hits both series alike (D3)
    let t = performance.now();
    const r = spawnSync(cmd[0], cmd.slice(1), { env, input, encoding: "utf8", timeout: VERIFY_TIMEOUT_MS, windowsHide: true });
    wall.push(performance.now() - t);
    if (r.status !== 0) return { name: "hook", ok: false, detail: hookExitLine({ status: r.status, signal: r.signal, error: r.error, stdout: "", stderr: `${r.stderr ?? ""}` }, VERIFY_TIMEOUT_MS) };
    const out = `${r.stdout}`.trim(); // the golden payload is a harmless shell call: no answer, or one JSON object
    if (out) { let j: unknown; try { j = JSON.parse(out); } catch { /* below */ } if (!isObj(j)) return { name: "hook", ok: false, detail: `hook answer is not a JSON object: ${out.slice(0, 200)}` }; }
    t = performance.now();
    spawnSync(cmd[0], ["-e", ""], { env, timeout: VERIFY_TIMEOUT_MS, windowsHide: true });
    bare.push(performance.now() - t);
  }
  const wallP95Ms = Math.round(p95(wall));
  const bareP95Ms = Math.round(p95(bare));
  const overheadP95Ms = Math.max(0, wallP95Ms - bareP95Ms);
  const budget = overheadBudgetMs(env);
  // D-R44-OVERHEAD-WARN-1 (host audit zcode-3): the 15 ms budget is a timing gate (e2e/checks/setup-hook-overhead.mjs). On the
  // user's machine a slow disk or a busy CPU is no broken install, so setup and doctor report it as a warning and keep the install.
  const over = overheadP95Ms > budget;
  return { name: "hook", ok: true, ...(over ? { warn: true } : {}), overheadP95Ms, wallP95Ms, bareP95Ms, detail: over ? `hook overhead p95 ${overheadP95Ms} ms > ${budget} ms (slow host; not a failure)` : undefined };
}

/** D3 gate: best of HOOK_ROUNDS rounds; a hook that exits non-zero fails at once. */
function hookCheck(row: CheckRow, env: SetupContext["env"]): Check {
  let best: Check | undefined;
  for (let i = 0; i < HOOK_ROUNDS; i++) {
    const c = hookRound(row, env);
    if (c.overheadP95Ms === undefined) return c;
    if (!best || c.overheadP95Ms < (best.overheadP95Ms as number)) best = c;
    if (!c.warn) break;
  }
  return best as Check;
}

const OPENCODE_SERVERS_KEY: readonly string[] = Object.freeze(["mcp", "servers", SERVER_KEY]);
const OPENCODE_SERVERS_WORD = `"${OPENCODE_SERVERS_KEY[1]}"`;
/** #1327 D-1327-CODEX-ENV-1: the config edits for a row, with the env table and env_vars list the user keeps on the codex
 *  MCP entry (other vars, Codex forwards these to the server) merged in; setup sets only its own CODEX_HOME key.
 *  #1359 D-1359-CODEX-TOOLS-1: the user's tools table (per-tool approval_mode) is kept as it is. */
function ownConfigEdits(row: CheckRow, c: NonNullable<CheckRow["config"]>, text: string): [readonly string[], unknown][] {
  const edits = configEdits(c);
  if (row.id === "opencode" && isObj(c.value) && text.includes(OPENCODE_SERVERS_WORD)) { // no V2 map named: no second parse
    // #1515 D-1515-OC2-MCP-SERVERS-1: OpenCode 2 loads mcp.servers.<name> too. A local entry of ours there is the one setup
    // checks and keeps: only its command is set, the user's other options stay, and no second entry goes to mcp.<name>.
    let v2: unknown;
    try { v2 = hostConfigValueAt(parseHostConfig(row.id, c.file, text, c.format), OPENCODE_SERVERS_KEY); } catch { return edits; }
    return isObj(v2) && v2.type === c.value.type ? [[OPENCODE_SERVERS_KEY, { ...v2, command: c.value.command }], ...edits.slice(1)] : edits;
  }
  if (row.id !== "codex" || !isObj(c.value)) return edits;
  let cur: unknown;
  try { cur = hostConfigValueAt(parseHostConfig(row.id, c.file, text, c.format), c.key); } catch { return edits; }
  if (!isObj(cur)) return edits;
  const value: Json = { ...c.value };
  const userEnv = cur[MCP_ENV_FIELD];
  const ownEnv = value[MCP_ENV_FIELD];
  if (isObj(userEnv) || isObj(ownEnv)) value[MCP_ENV_FIELD] = { ...(isObj(userEnv) ? userEnv : {}), ...(isObj(ownEnv) ? ownEnv : {}) };
  if (Array.isArray(cur[MCP_ENV_VARS_FIELD])) value[MCP_ENV_VARS_FIELD] = cur[MCP_ENV_VARS_FIELD];
  if (isObj(cur[MCP_TOOLS_FIELD])) value[MCP_TOOLS_FIELD] = cur[MCP_TOOLS_FIELD];
  return [[c.key, value], ...edits.slice(1)];
}

function parseCheck(row: CheckRow): Check {
  const c = row.config;
  if (!c) return { name: "parse", ok: true };
  try {
    const text = readOr(c.file) ?? "";
    const r = editHostConfigText(row.id, c.file, text, c.format, ownConfigEdits(row, c, text));
    return { name: "parse", ok: r.edits.length === 0, detail: r.edits.length ? "entry differs after write" : undefined };
  } catch (e) { return { name: "parse", ok: false, detail: (e as Error).message }; }
}

/** ADR-0020 hook-registered: the host channel holds our entry. A file or plugin-list channel is planned again (no
 *  edit left means the entry is there); a package channel is registered when the host list command shows it. */
function hookRegisteredCheck(row: CheckRow, env: SetupContext["env"], list: Check | undefined): Check {
  const h = row.hookInstall;
  if (h.kind === "package") {
    const l = row.listCommand;
    if (!l) return { name: "hook-registered", ok: false, detail: `no list command for ${row.id}` };
    if (!list) return { name: "hook-registered", ok: false, detail: `${l.bin} is not on PATH, so the hooks cannot be checked` };
    return { name: "hook-registered", ok: list.ok, detail: list.ok ? undefined : `${list.detail ?? `${l.bin} ${l.args.join(" ")} does not list context-mode`} (hooks ship in ${h.via})` };
  }
  const edits: FileEdit[] = [];
  try { planHookInstall(row, edits, env); } catch (e) { return { name: "hook-registered", ok: false, detail: (e as Error).message }; }
  // D-R54-OC-PLUGINS-DIR-1 (review round 2): a project plugins file next to the global entry needs no edit of ours and still loads twice.
  const kept = !edits.length && h.kind === "plugin-list" ? pluginListIssue(h) : undefined;
  if (!edits.length) return kept === undefined ? { name: "hook-registered", ok: true } : { name: "hook-registered", ok: false, detail: kept };
  const trust = h.kind === "file" ? h.trust : undefined;
  if (trust && edits.every((e) => e.file === trust && e.changes.every((c) => isTrust(row, c)))) return { name: "hook-registered", ok: false, detail: `${h.file}: the context-mode hooks are not trusted in ${trust}; re-run setup` };
  const issue = h.kind === "plugin-list" ? pluginListIssue(h) : h.kind === "file" && row.id === "kiro" ? kiroDisabledIssue(h) : undefined;
  // D-OC2-NATIVE-CMD-1: on OpenCode 2 the native command is `opencode plugin add context-mode` (the 1.19 form is an error there).
  const oc2 = issue === undefined && row.id === "opencode" && h.kind === "plugin-list" && hostBin("opencode", env).file !== undefined && opencodeMajor("opencode", env) >= 2;
  return { name: "hook-registered", ok: false, detail: issue ?? `${h.file} lacks the context-mode hook entry${oc2 ? "; run: opencode plugin add context-mode" : ""}` };
}

/**
 * ADR-0020 hook-runs, OPEN-ITEMS H5 (D-HF-DOCTOR-RUNS-1): one large shell read, in the host's own wire shape, through
 * the hook bundle for this agent (in-process agents too). PASS only on the host's saving effect with the project
 * resolved. The sample runs in its own temp HOME and project, so doctor never writes into the user's store.
 */
export function hookRunsCheck(row: CheckRow, env: SetupContext["env"]): Check {
  const root = mkdtempSync(path.join(tmpdir(), "cm-doctor-runs-"));
  try {
    const home = path.join(root, "home");
    const proj = path.join(root, "proj");
    mkdirSync(home);
    mkdirSync(proj);
    const text = sampleText();
    writeFileSync(path.join(proj, SAMPLE_FILE), text);
    const { effect, payload } = hookSample(row.id, proj, text);
    const sampleEnv: NodeJS.ProcessEnv = { ...env, HOME: home, USERPROFILE: home };
    delete sampleEnv.CLAUDE_PROJECT_DIR; // the sample project is the payload cwd, never the caller's project
    const cmd = row.hookRunCommand;
    const r = spawnSync(cmd[0], cmd.slice(1), { env: sampleEnv, cwd: proj, input: JSON.stringify(payload), encoding: "utf8", timeout: VERIFY_TIMEOUT_MS, windowsHide: true });
    const bad = sampleVerdict(row.id, effect, text, { status: r.status, signal: r.signal, error: r.error, stdout: `${r.stdout ?? ""}`, stderr: `${r.stderr ?? ""}` }, VERIFY_TIMEOUT_MS);
    return bad === null ? { name: "hook-runs", ok: true } : { name: "hook-runs", ok: false, detail: bad };
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}
const SEEN_SQL = "SELECT 1 FROM events WHERE agent = ? LIMIT 1";
export const NOT_SEEN_LINE = "not seen yet, run one tool call";
/** ADR-0020 hook-seen: a journal row from this agent exists in any project db. None yet is a WARN, not a FAIL. */
function hookSeenCheck(row: CheckRow, dataRoot: string): Check {
  const base = path.join(dataRoot, PROJECTS_DIR_NAME);
  const dirs = existsSync(base) ? readdirSync(base) : [];
  let sqlite: typeof import("node:sqlite") | undefined;
  try { sqlite = process.getBuiltinModule("node:sqlite") as typeof import("node:sqlite"); } catch { sqlite = undefined; }
  for (const d of dirs) {
    const file = path.join(base, d, DB_FILE_NAME);
    if (!sqlite || !existsSync(file)) continue;
    let db: import("node:sqlite").DatabaseSync | undefined;
    try {
      db = new sqlite.DatabaseSync(file, { readOnly: true });
      if (db.prepare(SEEN_SQL).get(row.id)) return { name: "hook-seen", ok: true };
    } catch { /* a busy or old db does not count as seen */ } finally { db?.close(); }
  }
  return { name: "hook-seen", ok: true, warn: true, detail: NOT_SEEN_LINE };
}

const SKILL_TOOL_STEM = "ctx_";

/** ADR-0020 skills: every skill file is present with this agent's tool name prefix (package: shipped skills/). */
function skillsCheck(row: CheckRow, pkgDir: string): Check {
  const s = row.skillInstall;
  if (s.kind === "package") {
    const files = COMMAND_SKILLS.map((n) => path.join(pkgDir, s.via, n, SKILL_FILE));
    const miss = files.filter((f) => !existsSync(f));
    if (miss.length) return { name: "skills", ok: false, detail: `missing ${miss.join(", ")}` };
    // D-R33-CC-SKILLS-1: a shipped skill that names another host's tool must name this host's own tool too (claude-code got
    // Gemini's names and doctor said PASS).
    const own = getAdapter(row.id).toolNamePrefix + SKILL_TOOL_STEM;
    const foreign = [...new Set(ADAPTERS.map((r) => r.toolNamePrefix + SKILL_TOOL_STEM))].filter((n) => n !== SKILL_TOOL_STEM && n !== own);
    const bad = files.filter((f) => { const t = readFileSync(f, "utf8"); return !t.includes(own) && foreign.some((n) => t.includes(n)); });
    return { name: "skills", ok: bad.length === 0, detail: bad.length ? `${bad.join(", ")} without the ${own}* tool name` : undefined };
  }
  const bad = s.files.filter((f) => readRaw(f.file) !== (existsSync(f.src) ? renderSkill(readFileSync(f.src, "utf8"), s.prefixes) : undefined));
  return { name: "skills", ok: bad.length === 0, detail: bad.length ? `${bad.map((f) => f.file).join(", ")} missing or without the ${s.prefixes.join(" / ") || "plain"} tool prefix` : undefined };
}

// ---------- native plugin (D-NI-CODEX-DOCTOR-1) ----------

const CODEX_CONFIG_FILE = "config.toml";

const EXT_ENABLED_USER = "Enabled (User):";
const EXT_ENABLED_WORKSPACE = "Enabled (Workspace):";
const EXT_TRUE = "true";
type NativeState = "enabled" | "disabled" | undefined;
/** The extension list also shows the workspace scope: off there, gemini runs none of its hooks (D-NI-GEMINI-GATE-1). */
/** stopped: the list command ended early (signal or spawn error) after it named the plugin (D-1322-LIST-SIZE-1), or a gemini
 *  extension on disk is missing from a list that answered with an error (D-1378-GEMINI-LIST-ERR-1). */
/** disk: #1378 D-1378-GEMINI-DISK-1, the list did not answer but the extension is on disk; doctor checks it there. */
/** listed: the list check read from the host's own record when its list missed the budget (D-1510-ZCODE-LIST-DISK-1). */
interface NativeStatus { state: NativeState; workspaceOff: boolean; hookGate?: HostGate; stopped?: string; disk?: DiskExtension; listed?: Check }

/** #1510 D-1510-ZCODE-LIST-DISK-1: ZCode's install record <home>/.zcode/cli/plugins/installed_plugins.json { plugins: [{ id,
 *  installPath, marketplace }] } (zai-org/ZCode installedPluginRoots.ts: an entry counts with all three strings and an absolute
 *  installPath). Our entry, and whether its installPath is on disk; undefined: no entry of ours. */
function zcodeInstall(home: string, plugin: string): { file: string; live: boolean } | undefined {
  const file = path.join(home, ...AGENT_HOME_DIR.zcode, "cli", HOST_PLUGINS_DIR_NAME, INSTALLED_PLUGINS_FILE);
  let doc: unknown;
  try { doc = JSON.parse(readOr(file) ?? ""); } catch { return undefined; }
  const mine = isObj(doc) && Array.isArray(doc.plugins) ? doc.plugins.find((p) => isObj(p) && p.id === plugin
    && typeof p.installPath === "string" && path.isAbsolute(p.installPath) && typeof p.marketplace === "string") : undefined;
  return isObj(mine) ? { file, live: existsSync(mine.installPath as string) } : undefined;
}
interface DiskExtension { dir: string; note: string; enablement: string }

/** D-1322-LIST-SIZE-1, codex plugin list --json (codex-rs/cli/src/plugin_cmd.rs JsonPluginListOutput): { installed: [{ pluginId,
 *  enabled }], available: [] }. Without --available only installed plugins are listed, so the output stays small. */
function codexJsonState(n: NativePlugin, text: string): NativeState {
  let doc: unknown;
  try { doc = JSON.parse(text); } catch { return undefined; }
  const list = isObj(doc) && Array.isArray(doc.installed) ? doc.installed : [];
  const mine = list.find((p) => isObj(p) && p.pluginId === n.plugin);
  if (!isObj(mine)) return undefined;
  return mine.enabled === true ? "enabled" : "disabled";
}

/** qwen 0.26.1 / gemini 0.65.0 extensions list: a block per extension. A header line starts in column 0 ("<mark> <name>
 *  (<version>)"); its indented lines follow. Only the header names the extension: an indented "context-mode" is an MCP
 *  server another extension ships. */
function extensionState(n: NativePlugin, text: string): NativeStatus {
  let mine = false;
  let state: NativeState;
  let workspaceOff = false;
  let workspaceOn = false;
  for (const raw of text.split("\n")) {
    const line = raw.trimEnd();
    if (line.length && !line.startsWith(" ")) { mine = line.split(" ")[1] === n.plugin; continue; }
    const t = line.trim();
    if (!mine) continue;
    if (t.startsWith(EXT_ENABLED_USER)) state = t.slice(EXT_ENABLED_USER.length).trim() === EXT_TRUE ? "enabled" : "disabled";
    if (t.startsWith(EXT_ENABLED_WORKSPACE)) { workspaceOff = t.slice(EXT_ENABLED_WORKSPACE.length).trim() !== EXT_TRUE; workspaceOn = !workspaceOff; }
  }
  // D-R44-QWEN-SCOPE-1 (host audit qwen-2): `--scope project` leaves "Enabled (User): false" and "Enabled (Workspace): true";
  // the extension runs in this project, so it is enabled here and the user-scope enable command is no fix.
  if (state === "disabled" && workspaceOn) state = "enabled";
  return { state, workspaceOff };
}

/** zcode plugins list --json: an array of plugin objects. The row with our id gives enabled; hookDetails name the hook commands. */
function jsonState(n: NativePlugin, text: string): NativeStatus {
  const none: NativeStatus = { state: undefined, workspaceOff: false };
  let doc: unknown;
  try { doc = JSON.parse(text); } catch { return none; }
  const mine = Array.isArray(doc) ? doc.find((p) => isObj(p) && p.id === n.plugin) : undefined;
  if (!isObj(mine)) return none;
  if (mine.enabled !== true) return { state: "disabled", workspaceOff: false };
  // The agent flag of the plugin hooks: a plugin built before .zcode-plugin ran its hooks as --agent claude-code, and ZCode
  // dropped their replies. The fix is the host's own update command.
  const hooks = Array.isArray(mine.hookDetails) ? mine.hookDetails : [];
  const own = `${AGENT_FLAG} ${n.bin}`;
  const update = `${n.bin} plugins update ${n.plugin}`;
  const hookGate = hooks.some((h) => isObj(h) && typeof h.command === "string" && h.command.includes(own)) ? undefined
    : { detail: `the installed ${n.plugin} runs no ${own} hook; run: ${update}`, fix: update };
  return { state: "enabled", workspaceOff: false, hookGate };
}

/** #1378 D-1378-GEMINI-LIST-ERR-1: `gemini extensions install` left <gemini dir>/extensions/<plugin>/gemini-extension.json, but
 *  the list did not name it (an auth error such as 402, exit 0). The install is the host's; doctor quotes the list answer. */
function unlistedExtension(n: NativePlugin, env: SetupContext["env"], home: string, out: string, status: number | null): { dir: string; note: string } | undefined {
  if (n.bin !== "gemini") return undefined;
  const dir = path.join(geminiDirOf(env, home), "extensions", n.plugin);
  if (!existsSync(path.join(dir, "gemini-extension.json"))) return undefined;
  const cmd = [n.bin, ...n.args].join(" ");
  const first = out.split("\n").map((l) => l.trim()).find((l) => l.length)?.slice(0, 300) ?? `exit ${status}`;
  return { dir, note: `context-mode is installed in ${dir}, and ${cmd} answered "${first}" in place of the extension list; run ${cmd} in a terminal and fix that answer (gemini auth)` };
}

const EXT_ENABLEMENT_FILE = "extension-enablement.json";
/** gemini-cli ensureLeadingAndTrailingSlash: the path form its enablement rules match against. */
function slashDir(p: string): string {
  let r = p.split("\\").join("/");
  if (!r.startsWith("/")) r = `/${r}`;
  return r.endsWith("/") ? r : `${r}/`;
}
/** #1378 D-1378-GEMINI-DISK-1, gemini-cli ExtensionEnablementManager.isEnabled: enabled by default; each override that
 *  matches the cwd sets the state, so the last match wins; a leading ! disables; a trailing * covers subdirs (a path
 *  prefix), else the path must be the same. bad: the file is not JSON (gemini reports that file as an error). */
function geminiEnablement(n: NativePlugin, env: SetupContext["env"], home: string, cwd: string): { file: string; on: boolean; bad?: true } {
  const file = path.join(geminiDirOf(env, home), "extensions", EXT_ENABLEMENT_FILE);
  const text = readOr(file);
  if (text === undefined) return { file, on: true };
  let doc: unknown;
  try { doc = JSON.parse(text); } catch { return { file, on: false, bad: true }; }
  const mine = isObj(doc) ? doc[n.plugin] : undefined;
  const rules = isObj(mine) && Array.isArray(mine.overrides) ? mine.overrides : [];
  const here = slashDir(cwd);
  let on = true;
  for (const rule of rules) {
    if (typeof rule !== "string") continue;
    const off = rule.startsWith("!");
    let base = off ? rule.slice(1) : rule;
    const subdirs = base.endsWith("*");
    if (subdirs) base = base.slice(0, -1);
    base = slashDir(base);
    if (subdirs ? here.startsWith(base) : here === base) on = !off;
  }
  return { file, on };
}

/** #1378 D-1378-GEMINI-DISK-1: hook-registered from the extension on disk: its hooks/hooks.json holds the gemini hook. */
function diskHookCheck(row: CheckRow, n: NativePlugin, dir: string): Check {
  const name = "hook-registered";
  const file = path.join(dir, n.hooksVia);
  const text = readOr(file);
  if (text === undefined) return { name, ok: false, detail: `${file} is missing; run: ${NATIVE_INSTALL[row.id]?.[0]}` };
  let doc: unknown;
  try { doc = JSON.parse(text); } catch { return { name, ok: false, detail: `${file} is not valid JSON; run: ${NATIVE_INSTALL[row.id]?.[0]}` }; }
  return holdsOwn(doc, row.id) ? { name, ok: true } : { name, ok: false, detail: `${file} holds no ${AGENT_FLAG} ${row.id} hook; run: ${NATIVE_INSTALL[row.id]?.[0]}` };
}

/** #1378 D-1378-GEMINI-DISK-1: the row as the extension on disk runs it (server and hook bundles under plugins/claude-code). */
const EXT_BUNDLE_DIR = ["plugins", "claude-code"];
function diskRow(row: CheckRow, n: NativePlugin, dir: string): CheckRow {
  const bundle = (f: string): string => path.join(dir, ...EXT_BUNDLE_DIR, f);
  return { ...nativeRow(row, n), listCommand: undefined,
    serverCommand: [row.serverCommand[0], bundle(SERVER_BUNDLE), AGENT_FLAG, row.id],
    hookRunCommand: [row.hookRunCommand[0], bundle(HOOK_BUNDLE), AGENT_FLAG, row.id],
    ...(row.hookCommand ? { hookCommand: [row.hookRunCommand[0], bundle(HOOK_BUNDLE), AGENT_FLAG, row.id] } : {}) };
}

/** The host's own install as its list command shows it (undefined: not listed in that form, setup owns the agent). */
function nativeState(row: CheckRow, env: SetupContext["env"], home: string, pkgDir: string): NativeStatus {
  const none: NativeStatus = { state: undefined, workspaceOff: false };
  const n = row.nativePlugin;
  if (!n || !hostBin(n.bin, env).file) return none;
  const r = runBin(n.bin, n.args, env);
  // D-1322-LIST-SIZE-1: a list that stopped after it named the plugin is the host's install; the old setup path is no fix.
  const why = (r.error as NodeJS.ErrnoException | undefined)?.code ?? r.signal;
  if (why && `${r.stdout}`.includes(n.plugin)) {
    const cmd = [n.bin, ...n.args].join(" ");
    return { ...none, stopped: `${cmd} stopped before it finished (${why}); it names ${n.plugin}, run ${cmd} in a terminal` };
  }
  // D-1427-CODEX-PLUGIN-SCOPE-1: a list killed at the budget said nothing; the setup-path fallback would hide the timeout.
  if ((r.error as NodeJS.ErrnoException | undefined)?.code === "ETIMEDOUT") {
    // r129: an extension host keeps each extension in <host dir>/extensions/<name>. With no such dir, or our own link there,
    // there is no native install to hide: the setup path links or verifies it, and its list check names the timeout.
    const rec = n.format === "extension" ? extensionRecord(row.id, env, home) : undefined;
    if (rec && (!existsSync(rec.dir) || linksHere(rec, pkgDir))) return none;
    const late = `${[n.bin, ...n.args].join(" ")} did not answer in ${VERIFY_TIMEOUT_MS / 1000} s (${r.signal ?? "timeout"})`;
    // #1510 D-1510-ZCODE-LIST-DISK-1 (as D-1508-CC-LIST-DISK-1): `zcode plugins list` also prepares ZCode's builtin plugins,
    // so it can miss the budget. ZCode's own install record is what it loads: no entry of ours, nothing native to hide (the
    // setup path); our entry with its installPath on disk, the list check is a WARN that names the timeout and the file.
    if (n.format === "json") {
      const z = zcodeInstall(home, n.plugin);
      if (z === undefined) return none;
      if (z.live) return { state: "enabled", workspaceOff: false, listed: { name: "list", ok: true, warn: true, detail: `${late}; context-mode checked the ${n.plugin} entry in ${z.file} on disk` } };
    }
    // #1566 D-1566-GEMINI-COPY-LIST-1 (as D-1378-GEMINI-DISK-1): the copy `gemini extensions install` left is what gemini
    // loads; its files and extension-enablement.json are checked on disk, the list check is a WARN that names the timeout.
    if (rec && n.bin === "gemini" && existsSync(path.join(rec.dir, "gemini-extension.json"))) {
      return geminiOnDisk(n, env, home, { dir: rec.dir, note: `${late}; context-mode is installed in ${rec.dir}` });
    }
    return { ...none, stopped: `${late}; run it in a terminal` };
  }
  if (n.format === "extension") {
    // Gemini 0.65.0 writes the extension list to stderr (D-INST-2).
    const out = `${r.stdout}${r.stderr}`;
    const st = r.status === 0 ? extensionState(n, out) : none;
    if (st.state !== undefined) return st;
    const unlisted = unlistedExtension(n, env, home, out, r.status);
    return unlisted ? geminiOnDisk(n, env, home, unlisted) : st;
  }
  if (r.status !== 0) return none;
  if (n.format === "json") return jsonState(n, `${r.stdout}`);
  return { state: codexJsonState(n, `${r.stdout}`), workspaceOff: false };
}

/** D-1378-GEMINI-DISK-1: with no extension list, the gemini copy on disk and extension-enablement.json give the state. */
function geminiOnDisk(n: NativePlugin, env: SetupContext["env"], home: string, disk: { dir: string; note: string }): NativeStatus {
  const en = geminiEnablement(n, env, home, process.cwd());
  if (en.bad) return { state: undefined, workspaceOff: false, stopped: `${en.file} is not valid JSON, so gemini cannot read which projects enable context-mode; fix that file. ${disk.note}` };
  return { state: en.on ? "enabled" : "disabled", workspaceOff: false, disk: { ...disk, enablement: en.file } };
}

/** The row as the host's own plugin install sets it up. */
function nativeRow(row: CheckRow, n: NativePlugin): CheckRow {
  return { ...row, config: undefined, cli: undefined, copy: undefined, hookFiles: [], listCommand: { bin: n.bin, args: n.args },
    hookInstall: { kind: "package", via: n.hooksVia }, skillInstall: { kind: "package", via: n.skillsVia } };
}

/** A native plugin install: verify it as is, write nothing (a second hook copy under HOME would run twice). A listed but
 *  disabled extension is a FAIL that names the host's enable command: setup cannot link over it (D-NI-EXT-DOCTOR-1). */
async function nativeResult(row: CheckRow, ctx: SetupContext, apply?: { run: Run; dryRun: boolean }): Promise<AgentResult | undefined> {
  const n = row.nativePlugin;
  const { state, workspaceOff, hookGate, stopped, disk, listed } = nativeState(row, ctx.env, ctx.home, ctx.pkgDir);
  const bin = n ? hostBin(n.bin, ctx.env).file : undefined;
  if (stopped) return { id: row.id, status: "FAIL", v1: [], changes: [], checks: [], bin, reason: stopped };
  if (n?.format === "codex-json" && !bin && codexPluginHomeOf(ctx.pkgDir) !== null) return codexCacheResult(row, ctx, apply);
  if (!n || state === undefined) return undefined;
  if (state === "disabled") {
    if (!n.enable) return undefined;
    if (disk) return { id: row.id, status: "FAIL", v1: [], changes: [], checks: [], bin,
      reason: `context-mode is installed in ${disk.dir} but disabled for ${process.cwd()} in ${disk.enablement}, run ${n.bin} ${n.enable.join(" ")}` };
    return { id: row.id, status: "FAIL", v1: [], changes: [], checks: [], bin,
      reason: `context-mode is installed but disabled in ${n.bin}, run ${n.bin} ${n.enable.join(" ")}` };
  }
  const res: AgentResult = { id: row.id, status: "PASS", v1: [], changes: [], checks: [], bin };
  let hooks = n.hookTrust ? await listPluginHooks(ctx.env, n.plugin, ctx.home) : undefined;
  if (apply && hooks?.some((h) => !h.trusted)) {
    try {
      const done = trustPluginHooks(row, ctx, apply, hooks);
      res.changes.push(...done);
      if (done.length && !apply.dryRun) hooks = await listPluginHooks(ctx.env, n.plugin, ctx.home);
    } catch (e) {
      apply.run.rollback(row.id, ctx.env);
      return { ...res, status: "FAIL", reason: (e as Error).message, rolledBack: true };
    }
  }
  if (disk) {
    res.checks = (await verifyRow(diskRow(row, n, disk.dir), { ...ctx, pkgDir: disk.dir }))
      .map((c) => c.name === "hook-registered" ? diskHookCheck(row, n, disk.dir) : c);
    res.checks.push({ name: "list", ok: true, warn: true, detail: `${disk.note}; doctor checked the extension files on disk` });
  } else res.checks = await verifyRow(nativeRow(row, n), ctx, listed && (() => ({ check: listed, status: undefined })));
  if (n.hookTrust) res.checks = withHookTrust(res.checks, hooks, !!apply?.dryRun);
  const gate = n.format === "extension" ? extensionGate(n, ctx, workspaceOff) : undefined;
  res.checks = withHookGate(res.checks, gate);
  if (n.format === "json") res.checks = withHookGate(res.checks, hookGate);
  const bad = res.checks.filter((c) => !c.ok);
  if (bad.length) {
    res.status = "FAIL"; res.reason = bad.map((c) => `${c.name}: ${c.detail}`).join("; ");
    const fix = gateFixOf(bad);
    if (fix) res.fix = fix;
    if (apply && !apply.dryRun && res.changes.length) { apply.run.rollback(row.id, ctx.env); res.rolledBack = true; }
  }
  return res;
}

/** #1376 D-1376-CODEX-PLUGIN-CACHE-1: the edits that drop our own entries from config.toml and hooks.json. `found` gets one
 *  line per own entry. User entries stay as they are. */
function codexCacheEdits(row: CheckRow, found: string[]): FileEdit[] {
  const edits: FileEdit[] = [];
  const c = row.config;
  const text = c ? readOr(c.file) : undefined;
  if (c && text !== undefined) {
    let cur: unknown;
    try { cur = hostConfigValueAt(parseHostConfig(row.id, c.file, text, c.format), c.key); } catch (e) { throw new Error(parseFail(row, c.file, e)); }
    if (cur !== undefined) {
      const res = editHostConfigText(row.id, c.file, text, c.format, [[c.key, undefined]]);
      const run = isObj(cur) ? [cur.command, ...(Array.isArray(cur.args) ? cur.args : [])].filter((x) => typeof x === "string").join(" ") : "";
      found.push(`${c.file}: [${c.key.join(".")}] runs ${run}`);
      if (res.edits.length) edits.push({ file: c.file, before: text, after: res.text, changes: res.edits.map((e) => ({ file: c.file, ...e })), format: c.format });
    }
  }
  const h = row.hookInstall;
  if (h.kind === "file") planJsonKeys(row, edits, h.file, "json", (doc) => {
    if (!isObj(doc.hooks)) return [];
    const own = (x: unknown): boolean => {
      const hit = isObj(x) && isOwnHookCommand(x.command, row.id);
      if (hit) found.push(`${h.file}: ${String((x as Json).command)}`);
      return hit;
    };
    const hooks: Json = {};
    for (const [ev, groups] of Object.entries(doc.hooks)) {
      if (!Array.isArray(groups)) { hooks[ev] = groups; continue; }
      const kept = groups.flatMap((g) => {
        if (own(g)) return [];
        if (!isObj(g) || !Array.isArray(g.hooks) || !g.hooks.length) return [g];
        const inner = g.hooks.filter((x) => !own(x));
        return inner.length ? [{ ...g, hooks: inner }] : [];
      });
      if (kept.length || !groups.length) hooks[ev] = kept;
    }
    return [[["hooks"], hooks]];
  });
  return edits;
}

/** #1376 D-1376-CODEX-PLUGIN-CACHE-1: setup runs from <codex home>/plugins/cache/.../<version> and codex is not on PATH. The
 *  codex plugin ships the MCP server and the hooks (${PLUGIN_ROOT}); a Codex plugin update replaces <version>/, so a path
 *  into it goes missing. Setup writes no entry here and drops the pinned ones an earlier setup wrote. */
async function codexCacheResult(row: CheckRow, ctx: SetupContext, apply?: { run: Run; dryRun: boolean }): Promise<AgentResult> {
  const res: AgentResult = { id: row.id, status: "PASS", v1: [], changes: [], checks: [] };
  const found: string[] = [];
  let edits: FileEdit[];
  try { edits = codexCacheEdits(row, found); } catch (e) { return { ...res, status: "FAIL", reason: (e as Error).message }; }
  res.changes = edits.flatMap((e) => e.changes);
  const plugin = `the codex plugin in ${codexPluginHomeOf(ctx.pkgDir)} runs the MCP server and the hooks`;
  if (!apply && found.length) {
    res.checks = found.map((f) => ({ name: "pinned-entry", ok: false, detail: `${f}; ${plugin}, this entry runs a second copy and its path goes away on a plugin update; run: context-mode setup` }));
    return { ...res, status: "FAIL", reason: res.checks.map((c) => `${c.name}: ${c.detail}`).join("; ") };
  }
  if (apply && !apply.dryRun) {
    try {
      for (const e of edits) {
        assertWritable(row, e.file);
        const raw = readRaw(e.file);
        apply.run.write(row.id, e.file, raw, raw === undefined ? e.after : withLayout(e.after, hostLayout(raw)), e);
      }
    } catch (e) {
      apply.run.rollback(row.id, ctx.env);
      return { ...res, status: "FAIL", reason: (e as Error).message, rolledBack: true };
    }
  }
  res.checks = [{ name: "hook-registered", ok: true, warn: true, detail: `${plugin}; codex is not on PATH, so check them with: codex plugin list` }];
  return res;
}

/** D-NI-CODEX-TRUST-1: trust the hooks of our own plugin, as Codex keyed and hashed them (hooks/list), in config.toml.
 *  Only entries of the plugin id are written; user hooks and other plugins are never touched. */
function trustPluginHooks(row: CheckRow, ctx: SetupContext, apply: { run: Run; dryRun: boolean }, hooks: PluginHook[]): Change[] {
  const file = path.join(codexDirOf(ctx.env, ctx.home), CODEX_CONFIG_FILE);
  const text = readOr(file);
  let edit;
  try { edit = editHostConfigText(row.id, file, text ?? "", "toml", pluginTrustEntries(hooks, text ? parseHostConfig(row.id, file, text, "toml") : undefined)); }
  catch (e) { if (e instanceof CtxError) throw new Error(parseFail(row, file, e)); throw e; }
  if (!edit.edits.length) return [];
  if (!apply.dryRun) {
    assertWritable(row, file);
    const raw = readRaw(file);
    apply.run.write(row.id, file, raw, raw === undefined ? edit.text : withLayout(edit.text, hostLayout(raw)), { format: "toml", changes: edit.edits });
  }
  return edit.edits.map((e) => ({ file, ...e }));
}

/** Why gemini or qwen would not run an installed, enabled extension's hooks, and the fix when it is not setup (undefined:
 *  nothing gates them). */
function extensionGate(n: NativePlugin, ctx: SetupContext, workspaceOff: boolean): { detail: string; fix?: string } | undefined {
  if (n.bin === "qwen") { // D-NI-QWEN-GATE-1
    const enable = n.enable && `${n.bin} ${n.enable.join(" ")}`;
    if (workspaceOff && enable) return { detail: `qwen runs no hook: context-mode is disabled for this workspace; run ${enable}`, fix: enable };
    // #1546 D-1546-QWEN-FIRST-GATE-1: the scope that wins Qwen's merge, and Qwen's own command for it by its version
    return qwenHooksGate(ctx.env, ctx.home, ctx.cwd ?? process.cwd(), hostPkgVersion(hostBin(n.bin, ctx.env).file, QWEN_PKG));
  }
  return geminiGate(n, ctx, workspaceOff);
}

/** D-NI-GEMINI-GATE-1: why gemini would not run an installed, enabled extension's hooks (undefined: nothing gates them). */
function geminiGate(n: NativePlugin, ctx: SetupContext, workspaceOff: boolean): HostGate | undefined {
  if (n.bin !== "gemini") return undefined;
  const file = hostBin(n.bin, ctx.env).file;
  const version = hostPkgVersion(file, GEMINI_PKG);
  const update = HOST_UPDATE[n.bin];
  if (version !== undefined && update && !geminiLoadsExtensionHooks(version)) {
    const fix = hostUpdateFix(update, file);
    return { detail: `gemini ${version} runs extension hooks from ${GEMINI_HOOKS_FROM} on: run ${fix} (gemini ${version} at ${file})`, fix };
  }
  if (workspaceOff && n.enable) {
    const fix = `${n.bin} ${n.enable.join(" ")} --scope workspace`;
    return { detail: `gemini lists context-mode disabled for this workspace, so it runs no hook; run ${fix}`, fix };
  }
  return geminiSettingsGate(ctx.env, ctx.home, process.cwd(), version);
}

/** hook-registered says FAIL when a host setting stops the installed hooks; the check carries the gate's fix (#1615). */
function withHookGate(checks: Check[], gate: { detail: string; fix?: string } | undefined): Check[] {
  if (gate === undefined) return checks;
  const { detail, fix } = gate;
  return checks.map((c) => c.name === "hook-registered" ? { name: c.name, ok: false, detail, ...(fix ? { fix } : {}) } : c);
}

/** #1615 D-1615-GATE-FIX-1: when the one bad check is a host setting, its fix is the Fix line, not the setup command
 *  (setup only reads that setting, so it would FAIL the same way and name itself again). */
function gateFixOf(bad: readonly Check[]): string | undefined {
  return bad.length === 1 ? bad[0].fix : undefined;
}

const UNTRUSTED_FIX = CODEX_UNTRUSTED_FIX;
/** hook-registered says FAIL when Codex lists our plugin hooks untrusted (they never run); a hook-trust WARN when Codex gave no answer. */
function withHookTrust(checks: Check[], hooks: PluginHook[] | undefined, dryRun: boolean): Check[] {
  if (hooks === undefined) return [...checks, { name: "hook-trust", ok: true, warn: true, detail: "codex did not report hook trust (codex app-server hooks/list)" }];
  const detail = untrustedPluginHooksDetail(hooks);
  if (detail === undefined || dryRun) return checks;
  return checks.map((c) => c.name === "hook-registered" ? { name: c.name, ok: false, detail } : c);
}

function copilotHooksOff(settings: string): string | undefined {
  let doc: unknown;
  try { const t = readOr(settings); doc = t === undefined ? {} : parseHostConfig("copilot-cli", settings, t, "jsonc"); } catch { doc = {}; }
  return isObjSetup(doc) && doc.disableAllHooks === true ? `${settings} sets disableAllHooks, so copilot runs no hook; set it to false` : undefined;
}

/** D-1664-COPILOT-MARKET-DOCTOR-1 (#1664): the check rows of a Marketplace copy that Copilot loads (the enabled record in its
 *  config.json, judged as ctx_doctor D3 judges it), or undefined. Setup entries next to it would run every hook twice. */
function copilotMarketChecks(row: CheckRow, ctx: SetupContext): Check[] | undefined {
  if (row.id !== "copilot-cli") return undefined;
  const env = { ...ctx.env, HOME: ctx.home, USERPROFILE: ctx.home };
  const copy = copilotMarketRoot(env, ctx.home);
  if (copy === undefined || checkHostConfig(getAdapter("copilot-cli"), env, ctx.cwd ?? ctx.home).status !== "PASS") return undefined;
  const off = row.copilotSettings === undefined ? undefined : copilotHooksOff(row.copilotSettings);
  return [off === undefined ? { name: "hook-registered", ok: true, detail: `Copilot loads its Marketplace copy ${copy}` } : { name: "hook-enabled", ok: false, detail: off }];
}

/** D-HF-COPILOT-ENABLED-1: Copilot CLI lists our hooks (hooks.discover) with `enabled`; a hook whose key is in settings.json
 *  `disabledHooks`, or any hook under `disableAllHooks`, never runs. A host that gives no answer is a WARN. */
async function copilotEnabledCheck(row: CheckRow, ctx: SetupContext): Promise<Check> {
  const name = "hook-enabled";
  const h = row.hookInstall;
  const settings = row.copilotSettings;
  if (h.kind !== "file" || !settings) return { name, ok: true };
  const hooks = await listCopilotHooks(ctx.env, h.file, ctx.home);
  if (hooks === undefined) return { name, ok: true, warn: true, detail: "copilot did not report hook state (copilot --server --stdio hooks.discover)" };
  if (!hooks.length) return { name, ok: false, detail: `copilot lists no context-mode hook from ${h.file}; ${UNTRUSTED_FIX}` };
  const bad = hooks.filter((x) => !x.enabled);
  if (!bad.length) return { name, ok: true };
  const off = copilotHooksOff(settings);
  if (off !== undefined) return { name, ok: false, detail: off };
  if (bad.every((x) => x.disableKey !== undefined)) return { name, ok: false, detail: `${bad.length} of ${hooks.length} context-mode hooks disabled in ${settings} disabledHooks, so they do not run; ${UNTRUSTED_FIX}` };
  return { name, ok: false, detail: `copilot lists ${bad.length} of ${hooks.length} context-mode hooks disabled by a policy, so they do not run` };
}

/** D-HF-COPILOT-ENABLED-1: drop the keys of our own hook file from settings.json `disabledHooks`; every other key and setting stays. */
async function enableCopilotHooks(row: CheckRow, ctx: SetupContext, run: Run): Promise<Change[]> {
  const h = row.hookInstall;
  const settings = row.copilotSettings;
  if (h.kind !== "file" || !settings) return [];
  const listed = await listCopilotHooks(ctx.env, h.file, ctx.home);
  const keys = (listed ?? []).flatMap((x) => !x.enabled && x.disableKey !== undefined ? [x.disableKey] : []);
  if (!keys.length) return [];
  const text = readOr(settings);
  let doc: unknown = {};
  if (text !== undefined && text.trim() !== "") { try { doc = parseHostConfig(row.id, settings, text, "jsonc"); } catch (e) { throw new Error(parseFail(row, settings, e)); } }
  if (!isObjSetup(doc)) throw new Error(parseFail(row, settings));
  const cur = Array.isArray(doc.disabledHooks) ? doc.disabledHooks : [];
  const next = cur.filter((k) => !keys.includes(k as string));
  if (next.length === cur.length) return [];
  let edit;
  try { edit = editHostConfigText(row.id, settings, text ?? "", "jsonc", [[["disabledHooks"], next]]); }
  catch (e) { if (e instanceof CtxError) throw new Error(parseFail(row, settings, e)); throw e; }
  assertWritable(row, settings);
  makeCopilotDirs([settings], ctx);
  const raw = readRaw(settings);
  run.write(row.id, settings, raw, raw === undefined ? edit.text : withLayout(edit.text, hostLayout(raw)), { format: "jsonc", changes: edit.edits });
  return edit.edits.map((e) => ({ file: settings, ...e }));
}
const isObjSetup = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/** D-OMP-DOCTOR-PERF-1: one doctor call reads the host list at most once; plan and verify share it. Never kept past the call. */
function listOnce(row: CheckRow, ctx: SetupContext): () => ListState {
  let ls: ListState | undefined;
  return () => (ls ??= listState(row, ctx));
}

async function verifyRow(row: CheckRow, ctx: SetupContext, list: () => ListState = () => listState(row, ctx)): Promise<Check[]> {
  const env = ctx.env;
  const checks: Check[] = [parseCheck(row)];
  const ls = list();
  const l = ls.check;
  if (l) checks.push(l);
  const cp = copyCheck(row, ctx.pkgDir);
  if (cp) checks.push(cp);
  checks.push(await mcpCheck(row.serverCommand, env));
  if (row.hookCommand) checks.push(hookCheck(row, env));
  checks.push(ls.noList ? linkedExtension(row, ctx) : hookRegisteredCheck(row, env, l));
  const en = hookEnabledCheck(row, ls.status);
  if (en) checks.push(en);
  if (row.copilotSettings) checks.push(await copilotEnabledCheck(row, ctx));
  checks.push(hookRunsCheck(row, env), hookSeenCheck(row, dataRootOf(env, ctx.home)), skillsCheck(row, ctx.pkgDir));
  // D-NI-PI-GATE-1: a packages[] extensions filter keeps pi from loading the listed package's hooks.
  if (row.id === "pi") return withHookGate(checks, piSettingsGate(env, ctx.home, ctx.pkgDir, process.cwd()));
  // D-NI-VSCODE-GATE-1: chat.useHooks false, a hookFilesLocations that drops ~/.copilot/hooks, or a managed policy keeps VS Code from running the hook file.
  if (row.id === "vscode") return withHookGate(checks, vscodeSettingsGate(env, ctx.home, process.cwd()));
  // D-NI-ZCODE-GATE-1: one key zcode's schema rejects makes it drop the whole config.json, hooks included.
  return row.id === "zcode" ? withHookGate(checks, zcodeConfigGate(ctx.home)) : checks;
}

// ---------- apply, backup, rollback ----------

class Run {
  manifest?: Manifest;
  readonly root: string;
  readonly runId: string;
  constructor(root: string, runId: string) { this.root = root; this.runId = runId; }
  get dir(): string { return path.join(this.root, BACKUP_DIR, this.runId); }
  private save(): void { if (this.manifest) atomicWrite(path.join(this.dir, MANIFEST), JSON.stringify(this.manifest, null, 2)); }
  record(e: Entry, bytes?: string): void {
    if (!this.manifest) this.manifest = { runId: this.runId, path: this.dir, entries: [] };
    if (bytes !== undefined) {
      const rel = path.join(FILES, String(this.manifest.entries.length));
      atomicWrite(path.join(this.dir, rel), bytes);
      e.backup = rel;
    }
    this.manifest.entries.push(e);
    this.save();
  }
  /** Back up `raw`, then write `text`. For a key editor edit (`format` set) the entry also keeps a digest of `text` and the
   *  keys it set: --remove then tells a file nobody changed since setup from one the host or the user edited (D-OC2-REMOVE-1). */
  write(agent: AgentId, file: string, raw: string | undefined, text: string, edit: { format?: HostConfigFormat; changes: readonly Change[]; keys?: readonly Change[] }): void {
    const keys = edit.format === undefined ? undefined : (edit.keys ?? edit.changes).map((c): KeyEdit => ({ path: String(c.path), before: c.before, after: c.after }));
    this.record({ agent, file, existed: raw !== undefined, ...(keys ? { wrote: digest(text), format: edit.format, keys } : {}) }, raw);
    atomicWrite(file, text);
  }
  /** Returns the host undo commands that did not finish (#1476 D-1476-PI-UNDO-1). */
  rollback(agent: AgentId, env: SetupContext["env"]): string[] {
    if (!this.manifest) return [];
    const left = undo(this.dir, this.manifest.entries.filter((e) => e.agent === agent), env);
    this.manifest.entries = this.manifest.entries.filter((e) => e.agent !== agent);
    this.save();
    return left;
  }
}

/** #1476 D-1476-PI-UNDO-1: a host undo command (`pi remove`) resolves packages as its install does, so it gets the install
 *  budget; one that still does not finish is returned, so the result names it. */
function undo(dir: string, entries: Entry[], env: SetupContext["env"], kept: KeptKey[] = []): string[] {
  const left: string[] = [];
  for (const e of [...entries].reverse()) {
    if (e.undo) {
      const r = runBin(e.undo.bin, e.undo.args, env, undefined, INSTALL_TIMEOUT_MS);
      if (r.error || r.status !== 0) left.push([e.undo.bin, ...e.undo.args].join(" "));
      continue;
    }
    if (!e.file) continue;
    const base = e.existed && e.backup ? readFileSync(path.join(dir, e.backup), "utf8") : undefined;
    const now = e.keys !== undefined ? readRaw(e.file) : undefined;
    if (now !== undefined && digest(now) !== e.wrote) { undoKeys(e, now, base, kept); continue; } // D-OC2-REMOVE-1
    if (base !== undefined) atomicWrite(e.file, base);
    else unlinkWithRetry(e.file); // D-WIN-ATOMIC-4
  }
  return left;
}

const digest = (text: string): string => createHash("sha256").update(text).digest("hex");

/** D-OC2-REMOVE-1 (ADR-0019: setup owns only its own keys). The file changed after setup: the host's own remove
 *  (`opencode plugin remove` leaves "plugins": []) or a user edit. --remove then undoes only the keys setup set, and only
 *  where they still hold setup's value; a list loses only the items setup added. Every other key, and a key someone
 *  changed since, stays as it is now. A parent object setup made goes too when it is empty; a file setup made goes when
 *  it is empty. A file that no longer parses stays as the user has it. */
function undoKeys(e: Entry, now: string, base: string | undefined, kept: KeptKey[]): void {
  const file = e.file!, format = e.format!, text = hostText(now);
  const stays: string[] = [];
  let res;
  try {
    const doc = parseHostConfig(e.agent, file, text, format);
    const was = base === undefined ? {} : parseHostConfig(e.agent, file, hostText(base), format);
    res = editHostConfigText(e.agent, file, text, format, keyUndos(doc, was, e.keys!, stays));
    if (base === undefined && isEmptyDoc(parseHostConfig(e.agent, file, res.text, format))) { unlinkWithRetry(file); return; }
  } catch {
    stays.splice(0, stays.length, ...e.keys!.map((k) => k.path)); // a file that no longer parses keeps every own key
    return void kept.push(...stays.map((key) => keptKey(e.agent, file, key)));
  }
  kept.push(...stays.map((key) => keptKey(e.agent, file, key)));
  if (!res.edits.length) return;
  // Setup appends each TOML table after a blank line (replaceToml); the drop keeps those lines, so the end of the file
  // goes back to the newlines it had before setup.
  const extra = format === "toml" ? endNewlines(res.text) - Math.max(1, endNewlines(hostText(base ?? ""))) : 0;
  atomicWrite(file, withLayout(extra > 0 ? res.text.slice(0, -extra) : res.text, hostLayout(now)));
}

function endNewlines(text: string): number {
  let n = 0;
  while (n < text.length && text[text.length - 1 - n] === "\n") n += 1;
  return n;
}

const isEmptyDoc = (v: unknown): boolean => isObj(v) && Object.keys(v).length === 0;

/** The value a key setup set goes back to: setup's value gives the value before setup; in a list someone changed, only
 *  the items setup added go (a list setup made goes when nothing else is in it); in an object that was there before setup
 *  (a hooks map), each member setup changed goes back the same way; any other value stays. */
function undoValue(cur: unknown, k: KeyEdit, stays: string[] = []): unknown {
  if (same(cur, k.after)) return k.before;
  if (isObj(cur) && isObj(k.after) && isObj(k.before)) {
    const out: Json = { ...cur };
    for (const [m, after] of Object.entries(k.after)) {
      if (same(k.before[m], after) || !(m in out)) continue;
      const next = undoValue(out[m], { path: k.path + "." + m, before: k.before[m], after }, stays);
      if (next === undefined) delete out[m];
      else out[m] = next;
    }
    return out;
  }
  if (!Array.isArray(cur) || !Array.isArray(k.after)) {
    if (!same(cur, k.before)) stays.push(k.path); // #1655 D-1655-REMOVE-KEPT-1: changed since setup, kept and named
    return cur;
  }
  const had = Array.isArray(k.before) ? k.before : [];
  const added = k.after.filter((x) => !had.some((b) => same(b, x)));
  const keep = cur.filter((x) => !added.some((a) => same(a, x)));
  return keep.length === 0 && k.before === undefined ? undefined : keep;
}

/** The key edits that undo `keys` in `doc` (a parsed host config), with the empty parents setup made (absent in `was`). */
function keyUndos(doc: unknown, was: unknown, keys: readonly KeyEdit[], stays: string[] = []): [string[], unknown][] {
  const out: [string[], unknown][] = [];
  const after = structuredClone(doc) as Json;
  const walk = (node: unknown, at: string[]): void => {
    if (!isObj(node)) return;
    for (const [k, v] of Object.entries(node)) {
      const key = [...at, k], joined = key.join(".");
      const own = keys.find((x) => x.path === joined);
      if (own === undefined) { if (keys.some((x) => x.path.startsWith(joined + "."))) walk(v, key); continue; }
      const next = undoValue(v, own, stays);
      if (same(next, v)) continue;
      out.push([key, next]);
      setAt(after, key, next);
    }
  };
  walk(doc, []);
  for (const [key, next] of [...out]) {
    if (next !== undefined) continue;
    for (let n = key.length - 1; n > 0; n--) {
      const parent = key.slice(0, n);
      if (!isEmptyDoc(valueAt(after, parent)) || valueAt(was, parent) !== undefined) break;
      out.push([parent, undefined]);
      setAt(after, parent, undefined);
    }
  }
  return out;
}

function valueAt(doc: unknown, key: readonly string[]): unknown {
  let cur = doc;
  for (const k of key) { if (!isObj(cur)) return undefined; cur = cur[k]; }
  return cur;
}
function setAt(doc: Json, key: readonly string[], value: unknown): void {
  const parent = valueAt(doc, key.slice(0, -1));
  if (!isObj(parent)) return;
  if (value === undefined) delete parent[key[key.length - 1]];
  else parent[key[key.length - 1]] = value;
}

/** D-COPILOT-PRIVATE-DIR-1 (#1432): Copilot CLI makes its storage dir (COPILOT_HOME, else ~/.copilot) with mode 700 and refuses
 *  one that group or others can write. The VS Code hook file sits under ~/.copilot too (ADR-0020), so setup makes a missing
 *  storage dir the same private way, under any umask. */
function copilotDirs(ctx: SetupContext): string[] {
  const own = copilotDirOf(ctx.env, ctx.home);
  const home = path.join(ctx.home, ".copilot");
  return own === home ? [own] : [own, home];
}
function makeCopilotDirs(files: string[], ctx: SetupContext): void {
  for (const dir of copilotDirs(ctx)) {
    if (!existsSync(dir) && files.some((f) => f.startsWith(dir + path.sep))) mkdirSync(dir, { recursive: true, mode: 0o700 });
  }
}
/** The Copilot CLI storage dir when group or others can write it (mode bits; POSIX only), else undefined. */
function openCopilotDir(row: CheckRow, ctx: SetupContext): string | undefined {
  if (row.id !== "copilot-cli" || process.platform === "win32") return undefined;
  const dir = copilotDirOf(ctx.env, ctx.home);
  let mode: number;
  try { mode = statSync(dir).mode; } catch { return undefined; }
  return (mode & 0o022) !== 0 ? dir : undefined;
}

/** #1429 D-1429-LOCK-1: a setup run ends well before this (every agent at INSTALL_TIMEOUT_MS plus its verify). A lock
 *  older than it is left over (pid reused after kill -9 or a closed terminal, pid 1), so the next run takes it over,
 *  as ADR-0019 says: "the next run sees the lock, finishes or rolls back". */
const LOCK_STALE_MS = 45 * 60_000; // 11 agents x (120 s install + 10 s verify rounds) stays under it

/** The lock is held: the error names the holder (pid, runId, age) and the step that fixes it. */
export const LOCK_HELD = "setup lock held";
/** D-SETUP-LOCK-1: a run makes its lock file, then writes it; a lock that does not parse and is younger than this is
 *  being written by its run, so it is held. Older, its run died between the two steps. */
const LOCK_WRITE_MS = 10_000;
const LOCK_ASIDE_SUFFIX = ".stale";

function lockText(runId: string): string {
  return JSON.stringify({ pid: process.pid, runId, startedAt: Date.now() });
}

function takeLock(root: string, runId: string, again: string): string | undefined {
  const file = path.join(root, LOCK_FILE);
  mkdirSync(root, { recursive: true });
  for (let attempt = 0; attempt < 3; attempt++) {
    try { writeFileSync(file, lockText(runId), { flag: "wx" }); return undefined; }
    catch (e) {
      if ((e as NodeJS.ErrnoException).code !== "EEXIST") throw e;
      let text: string;
      try { text = readFileSync(file, "utf8"); } catch { continue; } // gone since: the next attempt makes it
      let pid = 0; let holder = "?"; let startedAt = 0; let parsed = false;
      try {
        const l = JSON.parse(text) as { pid?: unknown; runId?: unknown; startedAt?: unknown };
        pid = Number(l.pid); holder = String(l.runId ?? "?");
        startedAt = typeof l.startedAt === "number" ? l.startedAt : statSync(file).mtimeMs; // a 2.2.4 lock has no startedAt
        parsed = true;
      } catch {
        try { startedAt = statSync(file).mtimeMs; } catch { continue; }
      }
      const age = Date.now() - startedAt;
      const held = parsed ? pid && age < LOCK_STALE_MS && pidAlive(pid) : age < LOCK_WRITE_MS;
      if (held) {
        return `${LOCK_HELD}: ${file} belongs to pid ${pid || "?"} (run ${holder}, started ${Math.max(0, Math.round(age / 1000))} s ago). Fix: wait for that run to end, then run ${again}`;
      }
      dropStale(file, text); // stale lock: a dead run, or older than any setup run
    }
  }
  return `setup lock ${file} could not be taken`;
}

/** D-SETUP-LOCK-1: the stale lock goes only while it is still the one this run read. It is moved to a name of this
 *  run's own and compared there; a new lock another run made in between goes back under the lock name. */
function dropStale(file: string, seen: string): void {
  const aside = file + "." + String(process.pid) + LOCK_ASIDE_SUFFIX;
  try { renameWithRetry(file, aside); } catch { return; } // gone already: the next attempt sees what is there now
  let now: string | undefined;
  try { now = readFileSync(aside, "utf8"); } catch { /* read as not the same */ }
  if (now !== seen) {
    try { linkSync(aside, file); } catch { if (!existsSync(file)) renameWithRetry(aside, file); } // no hard links: a rename
  }
  rmSync(aside, { force: true });
}

/** D-SETUP-LOCK-1: a run removes the lock only while it is its own; another run that took it over keeps it. */
function dropLock(root: string, runId: string): void {
  const file = path.join(root, LOCK_FILE);
  try {
    const l = JSON.parse(readFileSync(file, "utf8")) as { pid?: unknown; runId?: unknown };
    if (l.pid === process.pid && l.runId === runId) rmSync(file, { force: true });
  } catch { /* no lock, or not this run's */ }
}

// ---------- detect ----------

/** The dir whose presence marks a host as installed: the agent's own config-dir override when it has one. */
function agentHomeDir(id: AgentId, ctx: SetupContext): string {
  if (id === "claude-code") return claudeDirOf(ctx.env, ctx.home);
  if (id === "copilot-cli") return copilotDirOf(ctx.env, ctx.home); // D-WIN-COPILOT-HOME-1
  if (id === "kiro") return kiroDirOf(ctx.env, ctx.home); // D-WIN-KIRO-HOME-1
  if (id === "opencode") return opencodeDirOf(ctx.env, ctx.home); // D-WIN-OPENCODE-DIR-1
  if (id === "gemini") return geminiDirOf(ctx.env, ctx.home); // D-R38-GEMINI-HOME-1
  return path.join(ctx.home, ...AGENT_HOME_DIR[id]);
}

export function detectAgents(reg: CheckRow[], ctx: SetupContext): AgentId[] {
  return reg.filter((r) => existsSync(agentHomeDir(r.id, ctx))
    || (r.listCommand && which(r.listCommand.bin, ctx.env))).map((r) => r.id);
}

// ---------- entry points ----------

export async function runSetup(opts: SetupOptions): Promise<SetupResult> {
  const ctx: SetupContext = { home: opts.home, pkgDir: opts.pkgDir, env: opts.env, cwd: opts.cwd };
  const runId = opts.runId ?? new Date().toISOString().split(":").join("-").split(".").join("-");
  const reg = buildRegistry(ctx);
  // preflight. #1328 D-NODE-OLD-1: Node first. Below NODE_MIN the server serves only ctx_doctor, so every agent
  // would fail verify and roll back; one line names the cause and the fix instead.
  const nodeVersion = opts.nodeVersion ?? process.version;
  if (nodeTooOld(nodeVersion)) return { exitCode: 1, agents: [], error: formatError("NODE_TOO_OLD", { v: nodeVersion, file: process.execPath }) };
  for (const f of ["server.mjs", "hook.mjs"]) {
    if (!existsSync(path.join(ctx.pkgDir, f))) return { exitCode: 1, agents: [], error: `preflight: ${path.join(ctx.pkgDir, f)} is missing` };
  }
  const ids = opts.agents ?? detectAgents(reg, ctx);
  const root = dataRootOf(ctx.env, ctx.home); // #1318 D-DATA-DIR-ENV-1
  if (!opts.dryRun) {
    const held = takeLock(root, runId, "context-mode setup again");
    if (held) return { exitCode: 1, agents: [], error: held };
  }
  const run = new Run(root, runId);
  const agents: AgentResult[] = [];
  let current: AgentId | undefined;
  const onAbort = (): void => {
    if (current !== undefined && !opts.dryRun) run.rollback(current, ctx.env);
    if (!opts.dryRun) dropLock(root, runId);
  };
  opts.signal?.addEventListener("abort", onAbort, { once: true });
  try {
    for (const id of ids) {
      const row = reg.find((r) => r.id === id);
      if (!row) { agents.push({ id, status: "FAIL", reason: `unknown agent ${id}`, v1: [], changes: [], checks: [] }); continue; }
      current = id;
      opts.onAgent?.(id, "start");
      const res = (await nativeResult(row, ctx, { run, dryRun: !!opts.dryRun })) ?? await setupRow(row, ctx, run, !!opts.dryRun);
      current = undefined;
      agents.push(res);
      opts.onAgent?.(id, "done", res);
    }
  } finally {
    opts.signal?.removeEventListener("abort", onAbort);
    if (!opts.dryRun) dropLock(root, runId);
  }
  return { exitCode: agents.some((a) => a.status === "FAIL") ? 1 : 0, agents, backupDir: run.manifest ? run.dir : undefined };
}

async function setupRow(row: CheckRow, ctx: SetupContext, run: Run, dryRun: boolean, list: () => ListState = () => listState(row, ctx)): Promise<AgentResult> {
  const res: AgentResult = { id: row.id, status: "PASS", v1: [], changes: [], checks: [] };
  const needsBin = !row.config && row.cli;
  if (needsBin) {
    const hb = hostBin(row.cli!.bin, ctx.env);
    if (!hb.file && hb.shims.length) return { ...res, status: "FAIL", reason: `no real ${row.cli!.bin} binary on PATH; found only shim script(s): ${hb.shims.join(", ")}` };
    if (!hb.file) return { ...res, status: "SKIPPED", reason: `${row.cli!.bin} not on PATH${hb.foreign ? `; ${hb.foreign.join(", ")} is a Python program, not Google's Gemini CLI` : ""}` };
    res.bin = hb.file;
  }
  if (!row.config && !row.cli) return { ...res, status: "SKIPPED", reason: `${row.id}: no setup path in the registry` };
  const open = openCopilotDir(row, ctx); // D-COPILOT-PRIVATE-DIR-1: the host refuses this dir, so its mode is the one fix
  if (open) return { ...res, status: "FAIL", reason: `${open} is writable by group or others; Copilot CLI keeps its storage dir private`, fix: `chmod go-w ${open}` };
  let plan: Plan;
  // #1475 D-1475-HOST-NO-START-1: codex has a config row, so setup reads its list only in verify, after the write (no extra
  // run); a dry run and doctor (one shared list run) read it first, so a host that cannot start is SKIPPED there too.
  // #1557 D-1557-WIN-EXE-1: opencode too; its list starts with `opencode --version`, which names an exe Windows cannot run.
  const readsList = needsBin || (dryRun && (row.listCommand?.reader === "codex-mcp-get" || row.id === "opencode"));
  let down: string | undefined;
  let gateFix: string | undefined; // #1546: the host's own fix when its setting is the one bad check
  const verifyList = (): ListState => { const s = listState(row, ctx); down = s.broken; return s; };
  try {
    const ls = readsList ? list() : { status: undefined, check: undefined, broken: undefined };
    if (ls.broken) return { ...res, status: "SKIPPED", reason: ls.broken };
    const listed = !!needsBin && ls.check?.ok === true && (!ls.noList || linkedExtension(row, ctx).ok);
    plan = planRow(row, listed, copyCheck(row, ctx.pkgDir)?.ok === false, ctx.env, listed && ls.status === "disabled");
    if (row.id === "omp") planOmpImport(row, plan.edits, ctx);
  } catch (e) { return { ...res, status: "FAIL", reason: (e as Error).message }; }
  // The config entry is current when the plan changes nothing in that file but codex trust entries.
  const configEdited = (file: string): boolean => plan.edits.some((e) => e.file === file && e.changes.some((c) => !isTrust(row, c)));
  const v1Now = (): V1Finding[] => detectV1(row.id, ctx.home, { claudeDir: claudeDirOf(ctx.env, ctx.home), codexDir: codexDirOf(ctx.env, ctx.home), geminiDir: geminiDirOf(ctx.env, ctx.home), copilotDir: copilotDirOf(ctx.env, ctx.home), kiroDir: kiroDirOf(ctx.env, ctx.home), opencodeDir: opencodeDirOf(ctx.env, ctx.home), opencodeCacheDir: opencodeCacheDirOf(ctx.env, ctx.home), piAgentDir: piAgentDirOf(ctx.env, ctx.home) }).filter((f) => !(row.config && f.file === row.config.file && !configEdited(f.file)));
  res.v1 = v1Now();
  const piUpdate = piNpmUpdate(row, res.v1);
  res.changes = [...plan.edits.flatMap((e) => e.changes), ...[...plan.cli, ...plan.refresh, ...piUpdate].map((args) => ({ command: [row.cli!.bin, ...args] }))];
  if (dryRun) return res;
  for (const args of piUpdate) { // #1506: pi's own update, before any write; like a refresh it is recorded, never undone
    const r = runBin(row.cli!.bin, args, ctx.env, undefined, INSTALL_TIMEOUT_MS);
    if (r.status !== 0) return { ...res, status: "FAIL", reason: installExitLine(row.cli!.bin, res.bin, args, r, ctx.env), fix: [row.cli!.bin, ...args].join(" ") };
    run.record({ agent: row.id, ran: { bin: row.cli!.bin, args } });
    res.v1 = v1Now();
  }
  try {
    makeCopilotDirs(plan.edits.map((e) => e.file), ctx);
    for (const e of plan.edits) {
      assertWritable(row, e.file);
      const raw = readRaw(e.file); // the backup holds the bytes as they were, BOM and CRLF included
      run.write(row.id, e.file, raw, e.plain || raw === undefined ? e.after : withLayout(e.after, hostLayout(raw)), e);
    }
    for (const args of plan.cli) {
      const back = row.cli!.undoOf?.(args); // #1519 D-1519-CC-MARKET-UNDO-1: read before the command changes what it reads
      const r = runBin(row.cli!.bin, args, ctx.env, row.cli!.input ?? "", INSTALL_TIMEOUT_MS);
      if (!installExitOk(r.status, r.status === WIN_EXIT_CRASH && listCheck(row, ctx)?.ok === true)) {
        down = hostNeedsUpdate(row.cli!.bin, args, ctx.env) // #1537 D-1537-GEMINI-OLD-1
          ?? hostMissing(row.cli!.bin, r.status, `${r.stderr}${r.stdout}`, ctx.env); // D-1653-HOST-EXIT-127-1
        throw new Error(installExitLine(row.cli!.bin, res.bin, args, r, ctx.env));
      }
      if (back) run.record({ agent: row.id, undo: { bin: row.cli!.bin, args: back } });
    }
    if (plan.cli.length) for (const args of row.cli!.remove) run.record({ agent: row.id, undo: { bin: row.cli!.bin, args } });
    const refreshNotes: string[] = [];
    for (const args of plan.refresh) { // a refresh is not an install: recorded, never undone
      const r = runBin(row.cli!.bin, args, ctx.env, undefined, INSTALL_TIMEOUT_MS);
      const failed = `${row.cli!.bin} ${args.join(" ")} exited ${r.status}: ${`${r.stderr}`.trim()}`;
      // #1338: a copy refresh that cannot run leaves the good install in place; the copy check below ends in a WARN.
      if (r.status !== 0 && !isCopyRefresh(row, args)) throw new Error(failed);
      if (r.status !== 0) { refreshNotes.push(failed); continue; }
      run.record({ agent: row.id, ran: { bin: row.cli!.bin, args } });
    }
    res.changes.push(...await enableCopilotHooks(row, ctx, run));
    res.checks = await verifyRow(row, ctx, verifyList);
    // #1539, #1546: a first link goes through this path, not nativeResult, so the gemini and qwen gates run here too.
    const gate = row.nativePlugin?.format === "extension" ? extensionGate(row.nativePlugin, ctx, false) : undefined;
    res.checks = withHookGate(res.checks, gate);
    if (plan.refresh.length) { // the re-check: a copy that is still old after the host's update
      const w = copyWarn(row, ctx.pkgDir, refreshNotes);
      if (w) res.checks = res.checks.map((c) => (c.name === "copy" ? w : c));
    }
    const bad = res.checks.filter((c) => !c.ok);
    // D-R54-OC-PLUGINS-DIR-1 (review round 3): the one bad check is a project plugins file next to our global entry.
    // What setup wrote is right (it loads the hooks in every other project); the fix is to remove that file, which
    // setup never edits. A rollback would leave no MCP entry and a Fix: line that says setup again (a loop).
    const keep = bad.length === 1 && bad[0].name === "hook-registered" ? fixLineOf(row) : undefined;
    if (keep) return { ...res, status: "FAIL", reason: `${bad[0].name}: ${bad[0].detail}`, fix: keep };
    gateFix = gateFixOf(bad);
    if (bad.length) throw new Error(bad.map((c) => `${c.name}: ${c.detail}`).join("; "));
  } catch (e) {
    const fix = fixLineOf(row) ?? gateFix; // before the rollback: it reads the files as setup left them
    const left = run.rollback(row.id, ctx.env);
    // D-SETUP-HOST-BROKEN-1: the host broke on the install step itself (the list passed): the same SKIPPED line.
    const broken = down ?? (row.cli ? hostBroken(row.cli.bin, (e as Error).message, ctx.env) : undefined);
    if (broken) return { ...res, status: "SKIPPED", reason: broken };
    const reason = left.length ? `${(e as Error).message}; to finish the rollback, run: ${left.join("; ")}` : (e as Error).message;
    const gone = qwenGone(row, ctx); // D-1467-QWEN-LINK-GONE-1: the link qwen refused points into a dir that is gone
    if (gone) return { ...res, status: "FAIL", reason: `${reason}; ${gone.reason}`, rolledBack: true, fix: gone.fix };
    return { ...res, status: "FAIL", reason, rolledBack: true, ...(fix ? { fix } : {}) };
  }
  return res;
}

/** doctor (read-only): plan each agent without writing; pending changes or v1 entries are a FAIL that names the
 *  setup command; an agent with nothing to change runs the same verify checks as setup. */
export const V1_FORM_REASON = "old context-mode entry, run: context-mode setup";
export const NOT_SET_UP_REASON = "not set up, run context-mode setup";
export async function runDoctor(opts: SetupOptions): Promise<SetupResult> {
  const ctx: SetupContext = { home: opts.home, pkgDir: opts.pkgDir, env: opts.env, cwd: opts.cwd };
  const reg = buildRegistry(ctx);
  for (const f of ["server.mjs", "hook.mjs"]) {
    if (!existsSync(path.join(ctx.pkgDir, f))) return { exitCode: 1, agents: [], error: `preflight: ${path.join(ctx.pkgDir, f)} is missing` };
  }
  const ids = opts.agents ?? detectAgents(reg, ctx);
  const run = new Run(dataRootOf(ctx.env, ctx.home), "doctor"); // dry run: never records or writes
  const agents: AgentResult[] = [];
  for (const id of ids) {
    const row = reg.find((r) => r.id === id);
    if (!row) { agents.push({ id, status: "FAIL", reason: `unknown agent ${id}`, v1: [], changes: [], checks: [] }); continue; }
    opts.onAgent?.(id, "start");
    const native = await nativeResult(row, ctx);
    if (native) { agents.push(native); opts.onAgent?.(id, "done", native); continue; }
    const list = listOnce(row, ctx); // doctor writes nothing, so the list setupRow read is still true for verify
    const res = await setupRow(row, ctx, run, true, list);
    // #1376 D-1376-CODEX-PLUGIN-CACHE-1: an entry of ours that names a server.mjs or hook.mjs that is gone (a Codex plugin
    // update replaced the version dir it pointed into) fails with that path and the fix line.
    const gone = row.id === "codex" ? missingPinnedChecks(row) : [];
    if (gone.length) { res.status = "FAIL"; res.checks = [...gone, ...res.checks]; res.reason = gone.map((c) => `${c.name}: ${c.detail}`).join("; "); }
    if (res.status === "PASS") {
      // Report-only findings (shared temp file, user data dir) are never changed by setup, so they cannot be fixed by it.
      // #1383 D-1383-DOCTOR-V1-DATA-1: a v1 data dir is user data setup keeps (ADR-0017 R6; ctx_upgrade moves it aside,
      // D-SEC-V1-ASIDE-1), so doctor lists it in res.v1 as a note; only old forms (hooks, MCP entries) fail and name setup.
      const forms = res.v1.filter((f) => !UPGRADE_REPORT_ONLY_REASONS.includes(f.reason) && !UPGRADE_KEEP_ASIDE_REASONS.includes(f.reason));
      // #1506 D-1506-PI-NPM-UPDATE-1: when the one old form is pi's 1.x npm package, pi's own update is the fix line.
      const piFix = forms.length && forms.every((f) => f.reason === V1_REASON.piNpm) ? piNpmUpdate(row, forms)[0] : undefined;
      if (piFix) { res.status = "FAIL"; res.reason = V1_REASON.piNpm; res.fix = [row.cli!.bin, ...piFix].join(" "); }
      else if (forms.length) { res.status = "FAIL"; res.reason = V1_FORM_REASON; }
      else if (res.changes.length && !onlyTrust(row, res.changes) && !hasPluginIssue(row)) {
        const here = projectNativeFile(row.hookInstall);
        const market = copilotMarketChecks(row, ctx);
        if (market !== undefined) {
          res.checks = market;
          const bad = market.find((c) => !c.ok);
          if (bad) { res.status = "FAIL"; res.reason = `${bad.name}: ${bad.detail}`; }
        } else if (here !== undefined) res.checks = [{ name: "hook-registered", ok: true, warn: true, detail: `context-mode loads in this project only, from ${here}` }];
        else {
          const gone = qwenGone(row, ctx); // D-1467-QWEN-LINK-GONE-1: setup again would hit the same refused link
          res.status = "FAIL"; res.reason = gone?.reason ?? notSetUpReason(row, res, ctx.env);
          if (gone) res.fix = gone.fix;
        }
      }
      else {
        res.checks = await verifyRow(row, ctx, list);
        const bad = res.checks.filter((c) => !c.ok);
        if (bad.length) { res.status = "FAIL"; res.reason = bad.map((c) => `${c.name}: ${c.detail}`).join("; "); const fix = fixLineOf(row) ?? gateFixOf(bad); if (fix) res.fix = fix; }
      }
    }
    agents.push(res);
    opts.onAgent?.(id, "done", res);
  }
  return { exitCode: agents.some((a) => a.status === "FAIL") ? 1 : 0, agents };
}

/** #1376 D-1376-CODEX-PLUGIN-CACHE-1: the server.mjs path in our MCP entry and the hook.mjs path in each own hook
 *  command, when that file does not exist. String search only (no regex as a mechanism). */
function missingPinnedChecks(row: CheckRow): Check[] {
  const paths: string[] = [];
  const c = row.config;
  const text = c ? readOr(c.file) : undefined;
  if (c && text !== undefined) {
    let cur: unknown;
    try { cur = hostConfigValueAt(parseHostConfig(row.id, c.file, text, c.format), c.key); } catch { cur = undefined; }
    if (isObj(cur) && Array.isArray(cur.args)) for (const a of cur.args) if (typeof a === "string" && path.basename(a) === "server.mjs") paths.push(a);
  }
  const h = row.hookInstall;
  const hooksText = h.kind === "file" ? readOr(h.file) : undefined;
  if (hooksText !== undefined) {
    let doc: unknown;
    try { doc = JSON.parse(hooksText); } catch { doc = undefined; }
    const walk = (v: unknown): void => {
      if (typeof v === "string") { if (isOwnHookCommand(v, row.id)) paths.push(hookPathOf(v)); }
      else if (Array.isArray(v)) v.forEach(walk);
      else if (isObj(v)) Object.values(v).forEach(walk);
    };
    if (isObj(doc)) walk(doc.hooks);
  }
  return [...new Set(paths)].filter((f) => path.isAbsolute(f) && !existsSync(f))
    .map((f) => ({ name: "missing-file", ok: false, detail: `${f} does not exist (a Codex plugin update replaces its version dir); run: context-mode setup` }));
}

/** The hook.mjs path in an own hook command: from the quote or space before it up to HOOK_BUNDLE. */
function hookPathOf(cmd: string): string {
  const at = cmd.lastIndexOf(HOOK_BUNDLE);
  const end = at + HOOK_BUNDLE.length;
  const start = cmd[end] === '"' ? cmd.lastIndexOf('"', at) + 1 : cmd.lastIndexOf(" ", at) + 1;
  return cmd.slice(start, end);
}

/** D-OC2-NATIVE-CMD-1: doctor on OpenCode 2 with no plugin entry names the host's own command next to the setup fix. */
function notSetUpReason(row: CheckRow, res: AgentResult, env: SetupContext["env"]): string {
  const h = row.hookInstall;
  const missing = row.id === "opencode" && h.kind === "plugin-list" && res.changes.some((c) => c.path === h.key[0]);
  const oc2 = missing && hostBin("opencode", env).file !== undefined && opencodeMajor("opencode", env) >= 2;
  // D-R54-OC-PLUGINS-DIR-1 (review round 1): a plugins dir file of ours that OpenCode cannot load is named with what it needs.
  const dead = missing ? opencodeDirPlugins(opencodePluginDirs(path.dirname(h.file), h.worktree)).find((p) => !p.loads) : undefined;
  const hint = dead ? `; ${dead.file} loads context-mode once ${OPENCODE_PACKAGE_DIR_HINT} is next to it or above it` : "";
  if (oc2) return `${NOT_SET_UP_REASON}, or run: opencode plugin add context-mode${hint}`;
  if (hint) return NOT_SET_UP_REASON + hint;
  // D-R44-GEMINI-NATIVE-CMD-1 (host audit gemini-1): gemini is on PATH and lists no context-mode extension, so the fix
  // line names the host's own install command too.
  if (row.id === "gemini" && hostBin("gemini", env).file !== undefined) return `${NOT_SET_UP_REASON}, or run: ${NATIVE_INSTALL.gemini[0]}`;
  return NOT_SET_UP_REASON;
}

/** D-HF-OPENCODE-GATE-1: a plugin list that loads twice or names a missing file of ours is a hook-registered FAIL with its own fix line. */
function hasPluginIssue(row: CheckRow): boolean {
  const h = row.hookInstall;
  if (h.kind === "file") return row.id === "kiro" && kiroDisabledIssue(h) !== undefined; // D-NI-KIRO-GATE-1
  return h.kind === "plugin-list" && pluginListIssue(h) !== undefined;
}

/** #1506 D-1506-PI-NPM-UPDATE-1: a v1 npm:context-mode entry (pi's npm dir below 2.x, D-R38-PI-D4-1) gets pi's own
 *  `pi update npm:context-mode`: one package, the user's entry stays (ADR-0019 D4, ADR-0023 row pi). */
function piNpmUpdate(row: CheckRow, v1: readonly V1Finding[]): string[][] {
  return row.id === "pi" && row.cli && v1.some((f) => f.reason === V1_REASON.piNpm) ? [[...PI_NPM_UPDATE_ARGS]] : [];
}

/** D-HA-CODEX-TRUST-1: the only planned change is a trust entry, so the hooks are there and hook-registered names it. */
function onlyTrust(row: CheckRow, changes: Change[]): boolean { return changes.every((c) => isTrust(row, c) || isRefresh(row, c)); }
/** D-US-1: a pending copy refresh is not "not set up": doctor runs verify, whose copy check names the stale version. */
function isRefresh(row: CheckRow, c: Change): boolean {
  const r = row.copy;
  if (r === undefined || c.command === undefined) return false;
  const cmd = c.command.join(" ");
  return isCopyRefresh(row, c.command.slice(1)) || cmd === [r.bin, ...r.enable].join(" "); // D-CC-HOOKS-RUN-1
}
/** #1338: the marketplace update and the plugin update that renew a stale copy. */
function isCopyRefresh(row: CheckRow, args: string[]): boolean {
  const r = row.copy;
  const a = args.join(" ");
  return r !== undefined && (a === r.refresh.join(" ") || a === r.marketplace.join(" "));
}
function isTrust(row: CheckRow, c: Change): boolean {
  const h = row.hookInstall;
  return h.kind === "file" && h.trust !== undefined && c.file === h.trust && typeof c.path === "string" && c.path.startsWith(CODEX_TRUST_PATH);
}

/** setup --remove: undo every recorded run, newest first. A touched file nobody changed since setup gets its pre-setup bytes
 *  back; in one the host or the user changed, only setup's own keys are undone (D-OC2-REMOVE-1). */
export function runRemove(opts: { home: string; env?: SetupContext["env"] }): { exitCode: number; restored: number; kept: KeptKey[]; error?: string } {
  const env = opts.env ?? process.env;
  const root = dataRootOf(env, opts.home); // #1318 D-DATA-DIR-ENV-1
  const base = path.join(root, BACKUP_DIR);
  const kept: KeptKey[] = [];
  if (!existsSync(base)) return { exitCode: 0, restored: 0, kept };
  const held = takeLock(root, "remove", "context-mode setup --remove --yes again");
  if (held) return { exitCode: 1, restored: 0, kept, error: held };
  let restored = 0;
  const pending: string[] = [];
  try {
    const runs = readdirSync(base).map((r) => path.join(base, r)).filter((d) => existsSync(path.join(d, MANIFEST)))
      .sort().reverse();
    for (const dir of runs) {
      const m = JSON.parse(readFileSync(path.join(dir, MANIFEST), "utf8")) as Manifest;
      // #1679 D-1679-REMOVE-LEFT-1: a host undo that did not finish (D-1476-PI-UNDO-1) keeps its entry, and only it, in
      // the run's manifest, so the next --remove runs it again; the result names it and exits 1.
      const left = undo(dir, m.entries, env, kept);
      const open = m.entries.filter((e) => e.undo !== undefined && left.includes([e.undo.bin, ...e.undo.args].join(" ")));
      restored += m.entries.length - open.length;
      if (open.length > 0) {
        atomicWrite(path.join(dir, MANIFEST), JSON.stringify({ ...m, entries: open }, null, 2));
        pending.push(...left);
        continue;
      }
      renameWithRetry(path.join(dir, MANIFEST), path.join(dir, MANIFEST_DONE));
    }
  } finally { dropLock(root, "remove"); }
  if (pending.length > 0) return { exitCode: 1, restored, kept, error: `to finish --remove, run: ${pending.join("; ")}` };
  return { exitCode: 0, restored, kept };
}
