// impl/07 §5 D3, D4, D5b; ADR-0010 (checks), ADR-0011 (v1 cleanup); DEVIATIONS D-M5-arch-3, D-M5-O1-3/4,
// D-M5-O2-1..5, D-M5-U1-6, D-M5-D2-1..4. Read-only: every check reads files and returns one DoctorRow.
// D3 diffs parsed data (never text): the MCP entry, the own hook entries (command + matcher composed from the
// row), and the hook timeout. D4 folds detectV1's findings into one row. D5b flags Claude Code hooks that VS
// Code's chat.useClaudeHooks re-runs in the same repo.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, isAbsolute, join, resolve } from "node:path";
import {
  AGENT_ARG, D3_NO_SETUP_FIX, D3_OPENCODE_JSONC_DETAIL, NATIVE_INSTALL, V1_REASON, D3_ROOT_DETAIL, D3_ROOT_FIX, MCP_ARGS_FIELD, MCP_COMMAND_FIELD, PLUGIN_CACHE_DIR_NAME, SERVER_ENTRY_FILE, SERVER_KEY, CODEX_FEATURES_HOOKS_KEY, CONFIG_TOML_FILE, D3_DETAIL, D3_PARTS, D4_REASON_JOIN,
  D5B_DETAIL, D5B_FIX, D5B_OPENCODE_DETAIL, D5B_OPENCODE_FIX, DOCTOR_FIX_UPGRADE, DOCTOR_LABEL, DOCTOR_PASS_DETAIL, HOOK_ARGS_FIELD, HOOK_COMMAND_FIELD, HOOK_COMMAND_SEP,
  HOOK_ENTRY_FILE, HOOK_SCRIPT_SEPS, HOOK_GROUP_HOOKS_FIELD, HOOKS_JSON_FILE, HOOK_HOST_FILE, HOOK_MATCHER_FIELD, HOST_CONFIG_DIR_NAME, HOST_NODE_COMMAND, EXE_SUFFIX,
  HOOKS_KEY, MCP_ANY_MATCH, POST_TOOL_USE, KIRO_ACTION_FIELD, KIRO_TOOL_MATCHERS, KIRO_TRIGGER_FIELD, MATCHER_ALT, MATCHER_ANY, MATCHER_CLOSE, MATCHER_OPEN,
  OPENCODE_BASE_CONFIG_FILE, OPENCODE_CONFIG_FILES, OPENCODE_GIT_SPEC, OPENCODE_NPM_SPEC_PREFIX, OPENCODE_MCP_COMMAND_FIELD, OPENCODE_PACKAGE_FIELD, OPENCODE_PLUGIN_KEY, OPENCODE_PLUGIN_PATH, OPENCODE_PLUGINS_KEY, OWN_MCP_ENTRY, OWN_TOOL_PREFIX, REGEX_ESCAPE,
  REGEX_SPECIAL_CHARS, SETTINGS_FILE, SHELL_QUOTE, TOOL_HOOK_EVENTS, V1_PATH_SEPS, VSCODE_CLAUDE_HOOKS_SETTING,
  VSCODE_DIR_NAME, VSCODE_SETTINGS_FILE, OMP_CONTENT_INFO, OMP_ENABLE_COMMAND, OMP_MARKET_INSTALL, OMP_FLOOR_INFO, OMP_IMPORT_INFO, OMP_MIN_VERSION, OMP_PRINT_MODE_INFO,
  OMP_SCRIPTS_INFO, PI_PACKAGE_JSON_FILE, REPLACE_TRIGGER_ENV, REPLACE_TRIGGER_RETIRED_INFO, GITHUB_DIR_NAME, COPILOT_PLUGIN_SUBDIR, COPILOT_PLUGIN_MANIFEST, CODEX_LOCAL_PLUGIN_VERSION,
} from "../contracts/constants.ts";
import type { AdapterRow, AgentId, DoctorRow } from "../contracts/types.ts";
import { hasReplace } from "../../adapters/table.ts";
import { claudeDirOf, codexDirOf, copilotDirOf, homeDirOf, kiroDirOf, ompPluginsDirOf, opencodeCacheDirOf, opencodeDirOf, ownMcpFileOf, piAgentDirOf } from "../project/config-dir.ts";
import { hostText } from "./host-text.ts";
import { detectV1, opencodeBareLoadsV1, type V1Scope } from "./detect-v1.ts";
import { hostConfigValueAt, isNodeCommand, mergeOwnEntries, opencodeConfigFile, opencodePluginFile, parseHostConfig, readHostConfig } from "./host-config.ts";
import { copilotMarketRoot, loadedPluginRoot, marketplaceChoice } from "./plugin-root.ts";
import { ownBundleDir } from "./bundle-dir.ts";
import { piInstalledIn } from "../../setup/pi-gate.ts";
import { compareVersions } from "./doctor-env.ts";
import { OMP_DISABLED_SERVERS_KEY, ompImportFiles, ompImportsUs } from "./omp-import.ts";

type D3Part = (typeof D3_PARTS)[number];
const [PART_MCP, PART_HOOKS, PART_TIMEOUT] = D3_PARTS;

/** One own hook entry as data, whatever the host's shape. */
interface OwnHook { command: string; matcher: unknown; timeout: unknown; }

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);

function pass(id: "D3" | "D4" | "D5b"): DoctorRow {
  return { id, label: DOCTOR_LABEL[id], status: "PASS", detail: DOCTOR_PASS_DETAIL };
}

function fail(id: "D3" | "D4" | "D5b", detail: string, fixCommand: string): DoctorRow {
  return { id, label: DOCTOR_LABEL[id], status: "FAIL", detail, fixCommand };
}

/** Parsed host config at `file`; a missing file is {} (D-M5-O1-3). Throws CONFIG_PARSE_FAILED on bad syntax. */
function readParsed(agent: AgentId, file: string): { value: unknown; text: string; format: "json" | "jsonc" | "toml" } {
  const cur = readHostConfig(agent, file);
  return { value: parseHostConfig(agent, cur.path, cur.text, cur.format), text: cur.text, format: cur.format };
}

/** The matcher text the row composes: same rule as build/manifests.ts buildMatcher (D-M5-arch-3). Never compiled here. */
export function composeMatcher(row: AdapterRow, event?: string): string {
  let prefix = "";
  for (const ch of row.toolNamePrefix) prefix += REGEX_SPECIAL_CHARS.includes(ch) ? REGEX_ESCAPE + ch : ch;
  const names = Object.values(row.nativeTools).flat();
  const alts = [...names, prefix + OWN_TOOL_PREFIX + MATCHER_ANY];
  if (event === POST_TOOL_USE && hasReplace(row)) alts.push(MCP_ANY_MATCH); // D-M2-MCP-1
  return MATCHER_OPEN + alts.join(MATCHER_ALT) + MATCHER_CLOSE;
}

// <node> <dir>/hook.mjs --agent <id>. <node> is bare `node` (claude-code) or the quoted absolute execPath setup
// writes, e.g. "C:\\Program Files\\nodejs\\node.exe" (D-VT-DOCTOR-CMD-1). The dir may be quoted too.
const lastSegment = (p: string): string => {
  let at = -1;
  for (const sep of V1_PATH_SEPS) at = Math.max(at, p.lastIndexOf(sep));
  return p.slice(at + 1);
};

/** Split the leading token: quoted ("...", no escapes, as setup writes it) or bare up to the first space. */
function splitHead(command: string): { head: string; rest: string } | null {
  if (command.startsWith(SHELL_QUOTE)) {
    const close = command.indexOf(SHELL_QUOTE, 1);
    if (close < 0 || command.slice(close + 1, close + 1 + HOOK_COMMAND_SEP.length) !== HOOK_COMMAND_SEP) return null;
    return { head: command.slice(1, close), rest: command.slice(close + 1 + HOOK_COMMAND_SEP.length) };
  }
  const end = command.indexOf(HOOK_COMMAND_SEP);
  return end < 0 ? null : { head: command.slice(0, end), rest: command.slice(end + HOOK_COMMAND_SEP.length) };
}

function isOwnCommand(command: unknown, agent: AgentId, args?: unknown): command is string {
  if (typeof command !== "string") return false;
  // D-1555-EXEC-FORM-1 (#1555): exec form, "command": "<node>" + "args": ["<dir>/hook.mjs", "--agent", "<id>"]; Claude Code
  // spawns it with no shell. The one-string form is rebuilt with both parts quoted (as setup writes it), so a space in a
  // path splits nothing.
  if (Array.isArray(args)) {
    if (args.length !== 3 || !args.every((a) => typeof a === "string") || args[1] !== AGENT_ARG || args[2] !== agent) return false;
    return isOwnCommand(SHELL_QUOTE + command + SHELL_QUOTE + HOOK_COMMAND_SEP + SHELL_QUOTE + args[0] + SHELL_QUOTE + HOOK_COMMAND_SEP + AGENT_ARG + HOOK_COMMAND_SEP + agent, agent);
  }
  const split = splitHead(command);
  if (split === null) return false;
  const exe = lastSegment(split.head).toLowerCase();
  if (exe !== HOST_NODE_COMMAND && exe !== HOST_NODE_COMMAND + EXE_SUFFIX) return false;
  const tail = HOOK_COMMAND_SEP + AGENT_ARG + HOOK_COMMAND_SEP + agent;
  if (!split.rest.endsWith(tail) || split.rest.length <= tail.length) return false;
  let script = split.rest.slice(0, split.rest.length - tail.length);
  if (script.startsWith(SHELL_QUOTE) && script.endsWith(SHELL_QUOTE) && script.length > 1) script = script.slice(1, -1);
  return script === HOOK_ENTRY_FILE || HOOK_SCRIPT_SEPS.some((sep) => script.endsWith(sep + HOOK_ENTRY_FILE));
}

/** Own hook entries for one native event, per the host shape (impl/10 §1.5). */
function ownHooks(block: unknown, shape: string, timeoutKey: string, native: string, agent: AgentId): OwnHook[] {
  const out: OwnHook[] = [];
  if (shape === "kiro") {
    for (const e of list(block)) {
      if (!isObject(e) || e[KIRO_TRIGGER_FIELD] !== native) continue;
      const action = e[KIRO_ACTION_FIELD];
      const command = isObject(action) ? action[HOOK_COMMAND_FIELD] : undefined;
      if (isOwnCommand(command, agent)) out.push({ command, matcher: e[HOOK_MATCHER_FIELD], timeout: e[timeoutKey] });
    }
    return out;
  }
  const entries = isObject(block) ? list(block[native]) : [];
  for (const e of entries) {
    if (!isObject(e)) continue;
    if (shape === "nested" || shape === "zcode") { // zcode: matcher groups (D-HF-ZCODE-SHAPE-1)
      for (const h of list(e[HOOK_GROUP_HOOKS_FIELD])) {
        if (isObject(h) && isOwnCommand(h[HOOK_COMMAND_FIELD], agent, h[HOOK_ARGS_FIELD])) {
          out.push({ command: h[HOOK_COMMAND_FIELD] as string, matcher: e[HOOK_MATCHER_FIELD], timeout: h[timeoutKey] });
        }
      }
    } else if (isOwnCommand(e[HOOK_COMMAND_FIELD], agent)) {
      out.push({ command: e[HOOK_COMMAND_FIELD] as string, matcher: e[HOOK_MATCHER_FIELD], timeout: e[timeoutKey] });
    }
  }
  return out;
}

const validTimeout = (v: unknown): boolean => typeof v === "number" && Number.isFinite(v) && v > 0;

// The host config file that holds the MCP entry (or the in-process plugin/package list), D-M5-O1-4.
function mcpFile(row: AdapterRow, home: string, env: NodeJS.ProcessEnv): string | null {
  const spec = OWN_MCP_ENTRY[row.id];
  if (row.id === "codex") return join(codexDirOf(env, home), CONFIG_TOML_FILE); // D-N6-CODEX-HOME-2
  if (spec !== undefined) return ownMcpFileOf(row.id, spec.file, env, home);
  if (row.id === "opencode") return join(opencodeDirOf(env, home), OPENCODE_BASE_CONFIG_FILE); // D-WIN-OPENCODE-DIR-1
  if (row.id === "pi") {
    return join(piAgentDirOf(env, home), SETTINGS_FILE);
  }
  return null; // marketplace/extension/plugin: the MCP entry ships in the plugin manifest under the plugin root
}

// D-C166-NATIVE-CWD-1: `codex plugin add context-mode@context-mode` writes no mcp_servers entry and no hooks.json. Codex
// keeps the plugin's own .codex-plugin/{mcp,hooks}.json in <CODEX_HOME>/plugins/cache/<marketplace>/context-mode/<version>
// and the switch in config.toml [plugins."context-mode@context-mode"]. D3 reads those when the switch is on.
const CODEX_PLUGIN_KEY = `${SERVER_KEY}@${SERVER_KEY}`;
const CODEX_PLUGIN_SUBDIR = ".codex-plugin";
const CODEX_PLUGIN_MCP_FILE = "mcp.json";
const CODEX_PLUGIN_HOOKS_FILE = "hooks.json";
const MCP_SERVERS_FIELD = "mcpServers";
const COPILOT_MCP_CONFIG_FILE = "mcp-config.json"; // Copilot CLI's user MCP file under its config dir (`copilot mcp add`)

/** The .codex-plugin dir of the newest cached version of our plugin, when config.toml switches the plugin on. */
function codexNativeDir(env: NodeJS.ProcessEnv, home: string): string | null {
  const codexDir = codexDirOf(env, home);
  let enabled: unknown;
  try {
    enabled = hostConfigValueAt(readParsed("codex", join(codexDir, CONFIG_TOML_FILE)).value, ["plugins", CODEX_PLUGIN_KEY, "enabled"]);
  } catch {
    return null;
  }
  if (enabled !== true) return null;
  const cache = join(codexDir, "plugins", PLUGIN_CACHE_DIR_NAME);
  if (!existsSync(cache)) return null;
  const found: string[] = [];
  for (const market of readdirSync(cache)) {
    const plugin = join(cache, market, SERVER_KEY);
    if (!existsSync(plugin)) continue;
    const version = codexActiveVersion(readdirSync(plugin, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name));
    const dir = version === undefined ? undefined : join(plugin, version, CODEX_PLUGIN_SUBDIR);
    if (dir !== undefined && existsSync(join(dir, CODEX_PLUGIN_MCP_FILE))) found.push(dir);
  }
  return found.length === 0 ? null : found[found.length - 1];
}

/** #1679 D-1679-CODEX-ACTIVE-1: the version dir Codex loads of the ones its cache keeps (a local upgrade leaves the old
 *  dirs; codex-rs core-plugin-common installed.rs active_plugin_version): "local" when present, else the highest by
 *  semver, with string order for a name that does not parse, as compare_plugin_versions. */
function codexActiveVersion(names: readonly string[]): string | undefined {
  if (names.includes(CODEX_LOCAL_PLUGIN_VERSION)) return CODEX_LOCAL_PLUGIN_VERSION;
  let best: string | undefined;
  for (const v of names) {
    if (best === undefined || (compareVersions(v, best) ?? (v > best ? 1 : -1)) === 1) best = v;
  }
  return best;
}

/** #1664 D-1664-COPILOT-MARKET-D3-1: the .github/plugin dir of the Marketplace copy Copilot CLI has enabled (plugin.json
 *  holds mcpServers, hooks.json the hooks; D-1646-COPILOT-MARKET-1). Same rule as codexNativeDir: when on, D3 reads these. */
function copilotNativeDir(env: NodeJS.ProcessEnv, home: string): string | null {
  const root = copilotMarketRoot(env, home);
  return root === undefined ? null : join(root, GITHUB_DIR_NAME, COPILOT_PLUGIN_SUBDIR);
}

/** The plugin dir whose own MCP and hook files the host loads (Codex, Copilot CLI), else null. */
function nativeDirOf(row: AdapterRow, env: NodeJS.ProcessEnv, home: string): string | null {
  return row.id === "codex" ? codexNativeDir(env, home) : row.id === "copilot-cli" ? copilotNativeDir(env, home) : null;
}
const nativeMcpFile = (row: AdapterRow): string => row.id === "codex" ? CODEX_PLUGIN_MCP_FILE : COPILOT_PLUGIN_MANIFEST;

/** The plugin's MCP entry: node, the bundle, --agent codex. cwd "." is the plugin dir; the server finds the workspace in _meta.
 *  D-1509-COPILOT-D3-1: Copilot CLI's own mcp-config.json has the same mcpServers shape; setup's `copilot mcp add` writes
 *  the absolute node it runs, so `node` there is any node command. */
function nativeMcpWrong(file: string, row: AdapterRow, isNode: (command: unknown) => boolean = (c) => c === HOST_NODE_COMMAND): boolean {
  try {
    const entry = hostConfigValueAt(readParsed(row.id, file).value, [MCP_SERVERS_FIELD, SERVER_KEY]);
    if (!isObject(entry)) return true;
    const args = list(entry[MCP_ARGS_FIELD]);
    const script = args[0];
    return !isNode(entry.command) || typeof script !== "string" || !script.endsWith(SERVER_ENTRY_FILE)
      || args[1] !== AGENT_ARG || args[2] !== row.id || args.length !== 3;
  } catch {
    return true;
  }
}

// D-OC2-D3-PLUGINS-1 (#1307): OpenCode loads context-mode from a list entry: "plugin" (1.x) or "plugins" (2.x), as the
// npm spec ("context-mode@2.0.1", "context-mode@latest"), the release git spec, the package dir setup writes, or an
// object with "package", or a tuple [spec, options]. `opencode plugin add context-mode` (2.x, "plugins") and
// `opencode plugin context-mode --global` (1.19, "plugin") write the bare name; under 1.x "plugin" it is the v1 entry
// that D4 reports only while OpenCode's cache holds context-mode 1.x (D-1494-OC119-BARE-NATIVE-1).
function opencodeEntrySpec(entry: unknown): unknown {
  // D-R49-DOCTOR-1339-2: the tuple form [spec, options] (the 1.x "plugin" schema; 2.x still reads it) names the spec first.
  return isObject(entry) ? entry[OPENCODE_PACKAGE_FIELD] : Array.isArray(entry) ? entry[0] : entry;
}
/** D-R54-OC2-BARE-NATIVE-1 (#1344), D-1494-OC119-BARE-NATIVE-1 (#1494): the entry the host's own install writes, which
 *  OpenCode loads from npm: the npm spec "context-mode@<tag>" under either key, or the bare name (2.x "plugins",
 *  1.19 "plugin"). `bareV1` (opencodeBareLoadsV1): OpenCode's cache holds context-mode 1.x, so the bare name under
 *  "plugin" loads v1 and stays the entry D4 reports. Setup and doctor share this one rule. */
export function isNativeOpencodeEntry(entry: unknown, key: string, bareV1: boolean): boolean {
  const spec = opencodeEntrySpec(entry);
  if (typeof spec !== "string") return false;
  return spec.startsWith(OPENCODE_NPM_SPEC_PREFIX) || (spec === SERVER_KEY && (key === OPENCODE_PLUGINS_KEY || !bareV1));
}
function isOwnOpencodeEntry(entry: unknown, key: string, own: readonly string[], bareV1: boolean): boolean {
  const spec = opencodeEntrySpec(entry);
  if (typeof spec !== "string") return false;
  return spec === OPENCODE_GIT_SPEC || own.includes(spec) || isNativeOpencodeEntry(entry, key, bareV1);
}

/** D-R54-OC-PLUGINS-DIR-1 (#1349): the string literals of a JS/TS source, read with a quote-aware scan (comments are
 *  skipped, escapes kept as written). No regex: the plugin file is code, and only its quoted module names matter. */
function stringLiterals(src: string): string[] {
  const out: string[] = [];
  let i = 0;
  while (i < src.length) {
    const c = src[i];
    if (c === "/" && src[i + 1] === "/") { const n = src.indexOf("\n", i); i = n < 0 ? src.length : n; continue; }
    if (c === "/" && src[i + 1] === "*") { const n = src.indexOf("*/", i + 2); i = n < 0 ? src.length : n + 2; continue; }
    if (c === "\"" || c === "'" || c === "`") {
      let j = i + 1;
      let s = "";
      while (j < src.length && src[j] !== c) { if (src[j] === "\\") { s += src[j + 1] ?? ""; j += 2; continue; } s += src[j]; j++; }
      out.push(s);
      i = j + 1;
      continue;
    }
    i++;
  }
  return out;
}

const OPENCODE_PLUGINS_DIR = "plugins"; // <config dir>/plugins and <project>/.opencode/plugins (OpenCode 2.2.6 loads each file)
const OPENCODE_PROJECT_DIR = ".opencode"; // the project config dir OpenCode reads plugins from
const OPENCODE_PLUGIN_EXTS = [".js", ".mjs", ".ts"];
const OPENCODE_PLUGIN_INDEX = "index";
const OPENCODE_DIR_FILE_MAX = 64 * 1024; // a re-export is one line; a large file is not a stub of ours
const OWN_PLUGIN_MODULES = [SERVER_KEY, `${SERVER_KEY}/server`];

const FILE_URL_PREFIX = "file://";
const NODE_MODULES_DIR = "node_modules";
const PACKAGE_JSON_FILE = "package.json";
export const OPENCODE_PACKAGE_DIR_HINT = `${NODE_MODULES_DIR}/${SERVER_KEY}`; // named in the fix line when a dir file cannot resolve it

/** The plugins dir roots OpenCode reads: the config dir and <project>/.opencode (D-R54-OC-PLUGINS-DIR-1). D3 and setup share it. */
export function opencodePluginDirs(configDir: string, worktree: string): string[] {
  return [configDir, opencodeProjectDir(worktree)];
}

/** <project>/.opencode: OpenCode loads its plugins dir only in that project (review round 2). */
export function opencodeProjectDir(worktree: string): string {
  return join(worktree, OPENCODE_PROJECT_DIR);
}

/** Node (and Bun) resolve a bare module name from node_modules next to the importing file or in a dir above it. */
function packageResolves(fromDir: string): boolean {
  for (let d = fromDir; ; d = dirname(d)) {
    if (existsSync(join(d, NODE_MODULES_DIR, SERVER_KEY, PACKAGE_JSON_FILE))) return true;
    if (dirname(d) === d) return false;
  }
}

export interface OpencodeDirPlugin { file: string; loads: boolean; }

/** D-R54-OC-PLUGINS-DIR-1 (#1349): each plugin file in an OpenCode plugins dir whose module names include the package
 *  ("context-mode", "context-mode/server") or a path to our bundle's opencode/plugin.js. loads = OpenCode can resolve
 *  that module: the package is in node_modules next to the file or above it, or the path names a file that exists.
 *  A file with no resolvable module makes OpenCode log "failed to load plugin ... Cannot find package" (review round 1). */
export function opencodeDirPlugins(dirs: readonly string[]): OpencodeDirPlugin[] {
  const bundle = opencodePluginFile();
  const ownFile = join(bundle, ...OPENCODE_PLUGIN_PATH).split("\\").join("/");
  const isModule = (p: string) => OWN_PLUGIN_MODULES.includes(p);
  const isPath = (p: string) => {
    if (p === ownFile || p === `${FILE_URL_PREFIX}${ownFile}`) return true;
    const seg = p.split("/");
    const n = seg.length;
    return n >= 3 && seg[n - 1] === "plugin.js" && seg[n - 2] === "opencode" && seg[n - 3] === SERVER_KEY;
  };
  const out: OpencodeDirPlugin[] = [];
  for (const dir of dirs) {
    const pdir = join(dir, OPENCODE_PLUGINS_DIR);
    let names: string[];
    try { names = readdirSync(pdir); } catch { continue; }
    for (const name of names) {
      const loose = OPENCODE_PLUGIN_EXTS.some((x) => name.endsWith(x)) ? [join(pdir, name)] : [];
      const files = [...loose, ...OPENCODE_PLUGIN_EXTS.map((x) => join(pdir, name, `${OPENCODE_PLUGIN_INDEX}${x}`))];
      for (const f of files) {
        let text: string;
        try { const b = readFileSync(f); if (b.length > OPENCODE_DIR_FILE_MAX) continue; text = b.toString("utf8"); } catch { continue; }
        const lits = stringLiterals(text).map((s) => s.split("\\").join("/")).filter((p) => isModule(p) || isPath(p));
        if (!lits.length) continue;
        const loads = lits.some((p) => {
          if (isModule(p)) return packageResolves(dirname(f));
          const bare = p.startsWith(FILE_URL_PREFIX) ? p.slice(FILE_URL_PREFIX.length) : p;
          return existsSync(isAbsolute(bare) ? bare : resolve(dirname(f), bare));
        });
        out.push({ file: f, loads });
      }
    }
  }
  return out;
}

/** The first plugins dir file of ours that OpenCode loads, or undefined. */
export function opencodeDirPlugin(dirs: readonly string[]): string | undefined {
  return opencodeDirPlugins(dirs).find((p) => p.loads)?.file;
}

/** D-R44-OC-D3-1 (#1310): a local MCP entry runs our server: command is a node (or a command array that starts with one),
 *  the script is a server.mjs, and the args name this agent. OpenCode 2 reads it as mcp.servers.<name>, 1.x as mcp.<name>. */
export function opencodeMcpOwn(entry: unknown): boolean {
  if (!isObject(entry)) return false;
  const cmd = Array.isArray(entry[OPENCODE_MCP_COMMAND_FIELD]) ? entry[OPENCODE_MCP_COMMAND_FIELD] as unknown[] : [entry[MCP_COMMAND_FIELD], ...list(entry[MCP_ARGS_FIELD])];
  const [node, script, flag, agent] = cmd;
  return isNodeCommand(node) && typeof script === "string" && lastSegment(script) === SERVER_ENTRY_FILE && flag === AGENT_ARG && agent === "opencode";
}

/** D-R49-DOCTOR-1339-2: OpenCode loads and merges every config file it finds (opencode.jsonc and opencode.json in the
 *  config dir, and in the project). Each file that exists is read on its own; a missing file holds nothing. */
function opencodeFileValue(file: string, seen?: Map<string, unknown>): unknown {
  if (seen?.has(file)) return seen.get(file); // D-R133-OC-JSONC-1: one D3 run reads each file once
  const value = existsSync(file) ? parseHostConfig("opencode", file, hostText(readFileSync(file, "utf8")), "jsonc") : {};
  seen?.set(file, value);
  return value;
}

function opencodeValueListed(value: unknown, bareV1: boolean): boolean {
  const bundle = opencodePluginFile();
  const own = [bundle, join(bundle, ...OPENCODE_PLUGIN_PATH)]; // D-R44-OC-D3-1: the package dir, or the plugin file inside it
  if ([OPENCODE_PLUGIN_KEY, OPENCODE_PLUGINS_KEY].some((key) => list(isObject(value) ? value[key] : undefined).some((e) => isOwnOpencodeEntry(e, key, own, bareV1)))) return true;
  const mcp = isObject(value) && isObject(value.mcp) ? value.mcp : {};
  return opencodeMcpOwn(mcp[SERVER_KEY]) || (isObject(mcp.servers) && opencodeMcpOwn(mcp.servers[SERVER_KEY]));
}

/** True when any OpenCode config file (config dir, then project) lists context-mode under "plugin" or "plugins", or runs its server as a local MCP entry. */
function opencodeListed(file: string, worktree: string, bareV1: boolean, seen?: Map<string, unknown>): boolean {
  const dirs = [dirname(file), worktree];
  if (dirs.some((dir) => OPENCODE_CONFIG_FILES.some((name) => opencodeValueListed(opencodeFileValue(join(dir, name), seen), bareV1)))) return true;
  // D-R54-OC-PLUGINS-DIR-1 (#1349): OpenCode also loads a plugin file from the plugins dir, no config entry needed.
  return opencodeDirPlugin(opencodePluginDirs(dirname(file), worktree)) !== undefined;
}

/** D-R133-OC-JSONC-1 (#1497, real OpenCode 1.19.5 `debug config --pure`): when opencode.jsonc sets a "plugin" list, OpenCode
 *  takes that list alone, so our entry in the opencode.json beside it never loads. The detail line, or undefined. */
function opencodeJsoncHidesPlugin(dir: string, cacheDir: string, seen: Map<string, unknown>): string | undefined {
  const jsonc = join(dir, OPENCODE_CONFIG_FILES[0]);
  const json = join(dir, OPENCODE_CONFIG_FILES[1]);
  const withPlugin = (file: string): Record<string, unknown> | undefined => {
    let v: unknown;
    try { v = opencodeFileValue(file, seen); } catch { return undefined; } // a file we cannot parse turns nothing on (D-M5-O2-5)
    return isObject(v) && Array.isArray(v[OPENCODE_PLUGIN_KEY]) ? v : undefined;
  };
  const top = withPlugin(jsonc); // read in this order, so the common cases stop after one file
  const base = top === undefined ? undefined : withPlugin(json);
  if (top === undefined || base === undefined) return undefined;
  const bundle = opencodePluginFile();
  const own = [bundle, join(bundle, ...OPENCODE_PLUGIN_PATH)];
  const bareV1 = opencodeBareLoadsV1(cacheDir);
  const lists = (v: Record<string, unknown>, key: string): boolean => list(v[key]).some((e) => isOwnOpencodeEntry(e, key, own, bareV1));
  if (lists(top, OPENCODE_PLUGIN_KEY) || lists(top, OPENCODE_PLUGINS_KEY)) return undefined;
  return lists(base, OPENCODE_PLUGIN_KEY) ? D3_OPENCODE_JSONC_DETAIL(jsonc, json) : undefined;
}

function mcpWrong(row: AdapterRow, home: string, env: NodeJS.ProcessEnv, worktree: string, seen?: Map<string, unknown>, native = nativeDirOf(row, env, home)): boolean {
  if (native !== null) return nativeMcpWrong(join(native, nativeMcpFile(row)), row);
  // D-1509-COPILOT-D3-1 (#1509): setup installs through Copilot CLI's own `copilot mcp add` (ADR-0023), which writes
  // <COPILOT_HOME or ~/.copilot>/mcp-config.json; D3 reads the entry Copilot CLI loads there.
  if (row.id === "copilot-cli") return nativeMcpWrong(join(copilotDirOf(env, home), COPILOT_MCP_CONFIG_FILE), row, isNodeCommand);
  const file = mcpFile(row, home, env);
  try {
    if (file === null) {
      loadedPluginRoot(row, env, worktree);
      return false;
    }
    if (row.id === "opencode") return !opencodeListed(file, worktree, opencodeBareLoadsV1(opencodeCacheDirOf(env, home)), seen);
    const cur = readHostConfig(row.id, file);
    // D-DOC-RT-1: accept the entry setup writes (absolute node, OpenCode plugin file), not only the ctx_upgrade form.
    return mergeOwnEntries(row.id, cur.text, cur.format, row, { nodePath: true, listEntries: [opencodePluginFile()], otherServer: true }).edits.length > 0;
  } catch {
    return true; // root missing or the config did not parse: the entry is not what ctx_upgrade writes
  }
}

/** Parts of the hook block that differ from the row: entries/matcher, or timeout (D-M5-D2-2). */
/** The host file that holds our hook entries (impl/10 §1.5); throws when the plugin root is unknown. */
function hookFile(row: AdapterRow, spec: NonNullable<(typeof HOOK_HOST_FILE)[AgentId]>, home: string, env: NodeJS.ProcessEnv, worktree: string, native = nativeDirOf(row, env, home)): string {
  // #1624 D-1624-LINKED-EXT-1: a linked extension's hook file is in the link source, where the host loads it.
  const root = spec.root === "plugin" ? loadedPluginRoot(row, env, worktree) : spec.root === "home" ? home : worktree;
  const file = native !== null ? join(native, CODEX_PLUGIN_HOOKS_FILE) // D-C166-NATIVE-CWD-1, #1664: the plugin's own hook file
      : row.id === "codex" ? join(codexDirOf(env, home), HOOKS_JSON_FILE) // D-N6-CODEX-HOME-2
      : row.id === "copilot-cli" ? join(copilotDirOf(env, home), ...spec.file.slice(1)) // D-WIN-COPILOT-HOME-1: file = [".copilot", ...]
      : row.id === "kiro" ? join(kiroDirOf(env, home), ...spec.file.slice(1)) // D-WIN-KIRO-HOME-1: file = [".kiro", ...]
      : join(root, ...spec.file);
  return file;
}

function hookParts(row: AdapterRow, home: string, env: NodeJS.ProcessEnv, worktree: string, native: string | null): D3Part[] {
  const spec = HOOK_HOST_FILE[row.id];
  if (spec === null) return []; // in-process agent: hooks are code, not a file (impl/10 §1.5)
  let block: unknown;
  try {
    const file = hookFile(row, spec, home, env, worktree, native);
    block = hostConfigValueAt(readParsed(row.id, file).value, spec.key);
    if (row.id === "codex") {
      const config = readParsed(row.id, join(codexDirOf(env, home), CONFIG_TOML_FILE)).value;
      if (hostConfigValueAt(config, CODEX_FEATURES_HOOKS_KEY) === false) return [PART_HOOKS]; // no key = true (#1152)
    }
  } catch {
    return [PART_HOOKS];
  }
  let hooksBad = false;
  let timeoutBad = false;
  for (const [canonical, native] of Object.entries(row.eventMap)) {
    if (native === undefined) continue;
    const own = ownHooks(block, spec.shape, spec.timeoutKey, native, row.id);
    if (spec.shape === "kiro" && TOOL_HOOK_EVENTS.includes(canonical)) { // one entry per matcher (D-HF-KIRO-SHELL-1)
      const got = own.map((h) => h.matcher).sort();
      const want = KIRO_TOOL_MATCHERS.map(([m]) => m).sort();
      if (JSON.stringify(got) !== JSON.stringify(want)) hooksBad = true;
      for (const h of own) if (!validTimeout(h.timeout)) timeoutBad = true;
      continue;
    }
    if (own.length !== 1) { hooksBad = true; continue; }
    if (spec.matcher && TOOL_HOOK_EVENTS.includes(canonical) && own[0].matcher !== composeMatcher(row, canonical)) hooksBad = true;
    if (!validTimeout(own[0].timeout)) timeoutBad = true;
  }
  return [...(hooksBad ? [PART_HOOKS] : []), ...(timeoutBad ? [PART_TIMEOUT] : [])];
}

/** D3 — host config. FAIL names which of the 3 parts is wrong; fix setup for the MCP entry, else "run ctx_upgrade". Pi also names the
 *  settings file it read (PI_CODING_AGENT_DIR, else ~/.pi/agent), never a legacy path (#1168 #1266, D-M7-G2-1). */
export function checkHostConfig(row: AdapterRow, env: NodeJS.ProcessEnv, worktree: string): DoctorRow {
  const home = homeDirOf(env);
  if (home === null) return fail("D3", D3_DETAIL(D3_PARTS), DOCTOR_FIX_UPGRADE);
  if (row.installMode === "marketplace") { // D-DOC-D3-SCOPE-1: no install to judge is its own finding, not wrong entries
    const choice = marketplaceChoice(env, worktree);
    if ("installs" in choice) return fail("D3", D3_ROOT_DETAIL(choice.installs.map((r) => r.installPath)), D3_ROOT_FIX(choice.installs));
  }
  if (row.id === "pi") return checkPiInstall(env, home, worktree);
  if (row.id === "omp") return checkOmpInstall(env, home);
  const seen = new Map<string, unknown>();
  if (row.id === "opencode") {
    const hidden = opencodeJsoncHidesPlugin(opencodeDirOf(env, home), opencodeCacheDirOf(env, home), seen);
    if (hidden !== undefined) return fail("D3", D3_DETAIL([PART_HOOKS]) + D4_REASON_JOIN + hidden, D3_NO_SETUP_FIX(row.id));
  }
  const partsOf = (native: string | null): D3Part[] => [...(mcpWrong(row, home, env, worktree, seen, native) ? [PART_MCP] : []), ...hookParts(row, home, env, worktree, native)];
  // #1664: on Copilot CLI the setup route's files come first, at their old cost; only when they are not right is the
  // enabled Marketplace copy read. Codex reads its enabled plugin first (D-C166-NATIVE-CWD-1). One native read each.
  let parts = partsOf(row.id === "copilot-cli" ? null : nativeDirOf(row, env, home));
  if (parts.length > 0 && row.id === "copilot-cli") {
    const market = copilotNativeDir(env, home);
    if (market !== null) parts = partsOf(market);
  }
  if (parts.length === 0) return pass("D3");
  const detail = D3_DETAIL(parts);
  // D-D3-SETUP-FIX-1: a wrong or absent MCP entry is fixed by setup (it writes the entry and the hooks), the same command
  // as the closing "Run in a terminal" line. Hook entries or timeout alone keep ctx_upgrade.
  const fix = parts.includes(PART_MCP) ? D3_NO_SETUP_FIX(row.id) : DOCTOR_FIX_UPGRADE;
  return fail("D3", detail, fix);
}

// D-R38-PI-D3-1 (host audit pi-1, #1312): Pi has no MCP entry and no hook file; the install is a packages[] entry in
// any form `pi install` writes. PASS names the file read; FAIL names the user file and Pi's own install command.
function checkPiInstall(env: NodeJS.ProcessEnv, home: string, worktree: string): DoctorRow {
  const found = piInstalledIn(env, home, ownBundleDir(), worktree);
  if (found !== undefined) return { ...pass("D3"), detail: found };
  return fail("D3", D3_DETAIL([PART_MCP]) + D4_REASON_JOIN + join(piAgentDirOf(env, home), SETTINGS_FILE), NATIVE_INSTALL.pi[0]);
}

// ADR-0026 decision 7 (D-OMP-DOCTOR-1): OMP records its plugins in <store>/omp-plugins.lock.json and installs them as
// dependencies of <store>/package.json; context-mode must be in both and enabled. Fix lines are OMP's own verbs.
// #1415 D-OMP-STORE-PATH-1: <store> is where OMP itself keeps it (ompPluginsDirOf: $XDG_DATA_HOME/omp, the PI_CONFIG_DIR root, else ~/.omp).
const OMP_LOCK_FILE = "omp-plugins.lock.json";
function readJson(file: string): Record<string, unknown> | undefined {
  try {
    const doc: unknown = JSON.parse(readFileSync(file, "utf8"));
    return typeof doc === "object" && doc !== null ? doc as Record<string, unknown> : undefined;
  } catch { return undefined; }
}
function ownEntry(doc: Record<string, unknown> | undefined, key: string): unknown {
  const map = doc?.[key];
  return typeof map === "object" && map !== null ? (map as Record<string, unknown>)[SERVER_KEY] : undefined;
}
// #1574 D-1574-OMP-MARKET-1: the Marketplace install's record (OMP 19.8.6 live layout): installed_plugins.json
// { plugins: { "context-mode@<catalog>": [{ installPath }] } }, and node_modules/context-mode -> installPath.
const OMP_INSTALLED_FILE = "installed_plugins.json";
const OMP_EXTENSIONS_KEY = "omp";
function ompMarketPath(dir: string): string | undefined {
  const plugins = readJson(join(dir, OMP_INSTALLED_FILE))?.plugins;
  if (typeof plugins !== "object" || plugins === null) return undefined;
  for (const [id, recs] of Object.entries(plugins as Record<string, unknown>)) {
    if (!id.startsWith(SERVER_KEY + "@") || !Array.isArray(recs)) continue;
    for (const rec of recs as unknown[]) {
      const at = typeof rec === "object" && rec !== null ? (rec as { installPath?: unknown }).installPath : undefined;
      if (typeof at === "string" && at !== "") return at;
    }
  }
  return undefined;
}
/** The extension files OMP loads for our package: omp.extensions of <dir>/node_modules/context-mode/package.json. */
function ompExtensionFiles(dir: string): string[] {
  const root = join(dir, "node_modules", SERVER_KEY);
  const list = (readJson(join(root, PI_PACKAGE_JSON_FILE))?.[OMP_EXTENSIONS_KEY] as { extensions?: unknown } | undefined)?.extensions;
  return Array.isArray(list) ? list.filter((x): x is string => typeof x === "string").map((x) => resolve(root, x)) : [];
}
function checkOmpInstall(env: NodeJS.ProcessEnv, home: string): DoctorRow {
  const dir = ompPluginsDirOf(env, home);
  const lock = join(dir, OMP_LOCK_FILE);
  const pkg = join(dir, PI_PACKAGE_JSON_FILE);
  const entry = ownEntry(readJson(lock), "plugins");
  const missing = (file: string): DoctorRow => fail("D3", D3_DETAIL([PART_MCP]) + D4_REASON_JOIN + file, NATIVE_INSTALL.omp[0]);
  if (typeof entry !== "object" || entry === null) return missing(lock);
  // The npm route lists us in OMP's package.json; the Marketplace route has the installed_plugins.json record instead.
  const npm = ownEntry(readJson(pkg), "dependencies") !== undefined;
  const market = npm ? undefined : ompMarketPath(dir);
  if (!npm && market === undefined) return missing(pkg);
  if ((entry as { enabled?: unknown }).enabled !== true) return fail("D3", D3_DETAIL([PART_MCP]) + D4_REASON_JOIN + lock, OMP_ENABLE_COMMAND);
  if (market !== undefined) {
    // A stale Marketplace install: the cached plugin dir or the extension entry it names is gone.
    const files = ompExtensionFiles(dir);
    const lost = !existsSync(market) ? market : files.length === 0 ? join(dir, "node_modules", SERVER_KEY, PI_PACKAGE_JSON_FILE) : files.find((f) => !existsSync(f));
    if (lost !== undefined) return fail("D3", D3_DETAIL([PART_MCP]) + D4_REASON_JOIN + lost, OMP_MARKET_INSTALL);
  }
  return { ...pass("D3"), detail: lock };
}

/** ADR-0026 support matrix rows 9, 11, 25, 28 and 23 (D-OMP-DOCTOR-1): info lines under the OMP report. `version` is the
 *  OMP version when the host names it; an unknown version gets no floor line (doctor states only what it read). */
export function ompInfoLines(env: NodeJS.ProcessEnv, version: string | undefined): string[] {
  const out: string[] = [];
  if (version !== undefined && compareVersions(version, OMP_MIN_VERSION) === -1) out.push(OMP_FLOOR_INFO(version));
  out.push(OMP_CONTENT_INFO, OMP_PRINT_MODE_INFO, OMP_SCRIPTS_INFO);
  const home = homeDirOf(env);
  if (home === null) return out;
  const files = ompImportFiles(env, home);
  if (!ompImportsUs(files, env)) return out;
  const listed = readJson(files.mcp)?.[OMP_DISABLED_SERVERS_KEY];
  if (!(Array.isArray(listed) && listed.includes(SERVER_KEY))) out.push(OMP_IMPORT_INFO(files.claude, files.mcp));
  return out;
}

/** D-REPLACE-TRIGGER-CONST-1: one info line when the retired CTX_REPLACE_TRIGGER_BYTES is still set, else none. It reads
 *  the env block of the Claude Code user and project settings.json (read only, never written), then the process env.
 *  The value changes nothing; doctor names it only so the user can remove it. */
export function replaceTriggerInfoLines(agent: AgentId, env: NodeJS.ProcessEnv, project: string | undefined): string[] {
  const files: string[] = [];
  const home = homeDirOf(env);
  if (agent === "claude-code") {
    if (home !== null) files.push(join(claudeDirOf(env, home), SETTINGS_FILE));
    if (project !== undefined && project !== "") files.push(join(project, HOST_CONFIG_DIR_NAME, SETTINGS_FILE));
  }
  const where = [...new Set(files)].filter((f) => {
    const block = readJson(f)?.env;
    return typeof block === "object" && block !== null && REPLACE_TRIGGER_ENV in block;
  });
  if (where.length > 0) return [REPLACE_TRIGGER_RETIRED_INFO(where.join(" and "))];
  return env[REPLACE_TRIGGER_ENV] === undefined ? [] : [REPLACE_TRIGGER_RETIRED_INFO("the process env")];
}

/** D4 — old entries: every finding's reason in one row, joined "; ". */
export function checkV1Leftovers(agent: AgentId, home: string, scope: V1Scope = {}): DoctorRow {
  const findings = detectV1(agent, home, scope);
  if (findings.length === 0) return pass("D4");
  const detail = findings.map((f) => f.reason).join(D4_REASON_JOIN);
  // D-DOCTOR-ISSUE-1: a report-only finding (old temp file) asks for no step, so the row is PASS with the finding as detail.
  if (findings.every((f) => f.reason === V1_REASON.tmpFile)) return { ...pass("D4"), detail };
  // D-D4-WARN-1 (#1304): a 1.x leftover does not stop 2.x from working, so the row is WARN with the fix, never FAIL.
  return { ...fail("D4", detail, DOCTOR_FIX_UPGRADE), status: "WARN" };
}

// A file we cannot read or parse turns nothing on (same rule as detect-v1, D-M5-O2-5). VS Code settings are JSONC.
function parsedOrNull(agent: AgentId, file: string, jsonc: boolean): unknown {
  try {
    const cur = readHostConfig(agent, file);
    return parseHostConfig(agent, cur.path, cur.text, jsonc ? "jsonc" : cur.format);
  } catch {
    return null;
  }
}

/** D5b — double-fire: repo .claude/settings.json hooks block and .vscode/settings.json chat.useClaudeHooks both on;
 *  for OpenCode, a native plugin entry and our package dir in the lists OpenCode merges (D-1494-OC119-BARE-NATIVE-1). */
export function checkDoubleFire(agent: AgentId, worktree: string, host?: { env: NodeJS.ProcessEnv; bundleDir: string }): DoctorRow {
  if (agent === "opencode") return host === undefined ? pass("D5b") : opencodeDoubleFire(worktree, host.env, host.bundleDir);
  if (agent !== "claude-code" && agent !== "vscode") return pass("D5b");
  const claude = parsedOrNull(agent, join(worktree, HOST_CONFIG_DIR_NAME, SETTINGS_FILE), false);
  const hooks = isObject(claude) ? claude[HOOKS_KEY] : undefined;
  const hooksOn = isObject(hooks) && Object.keys(hooks).length > 0;
  const vscode = parsedOrNull(agent, join(worktree, VSCODE_DIR_NAME, VSCODE_SETTINGS_FILE), true);
  const useClaudeHooks = isObject(vscode) && vscode[VSCODE_CLAUDE_HOOKS_SETTING] === true;
  return hooksOn && useClaudeHooks ? fail("D5b", D5B_DETAIL, D5B_FIX) : pass("D5b");
}

/** D-1494-OC119-BARE-NATIVE-1 (#1494, real opencode-ai 1.19.6): OpenCode loads every entry of the plugin lists it merges
 *  (config dir and project files, D-R49-DOCTOR-1339-2). A native entry plus our package dir loaded the plugin twice:
 *  2 prompt rows and 2 cmd rows per tool call. One of the two alone loads it once. */
function opencodeDoubleFire(worktree: string, env: NodeJS.ProcessEnv, bundleDir: string): DoctorRow {
  const home = homeDirOf(env);
  if (home === null) return pass("D5b");
  const own = [bundleDir, opencodePluginFile()].flatMap((d) => [d, join(d, ...OPENCODE_PLUGIN_PATH)]);
  let cached: boolean | undefined;
  const bareV1 = (spec: string, key: string): boolean => spec === SERVER_KEY && key === OPENCODE_PLUGIN_KEY
    && (cached ??= opencodeBareLoadsV1(opencodeCacheDirOf(env, home))); // read OpenCode's cache once, and only for a bare entry
  let native = false;
  let ownAt: { file: string; entry: string } | undefined;
  for (const dir of [opencodeDirOf(env, home), worktree]) {
    for (const name of OPENCODE_CONFIG_FILES) {
      const file = join(dir, name);
      let value: unknown;
      try { value = opencodeFileValue(file); } catch { continue; } // a file we cannot parse turns nothing on (D-M5-O2-5)
      for (const key of [OPENCODE_PLUGIN_KEY, OPENCODE_PLUGINS_KEY]) {
        for (const e of list(isObject(value) ? value[key] : undefined)) {
          const spec = opencodeEntrySpec(e);
          if (typeof spec !== "string") continue;
          if (own.includes(spec)) ownAt ??= { file, entry: spec };
          else if (isNativeOpencodeEntry(e, key, bareV1(spec, key))) native = true;
        }
      }
    }
  }
  return native && ownAt !== undefined ? fail("D5b", D5B_OPENCODE_DETAIL(ownAt.file, ownAt.entry), D5B_OPENCODE_FIX) : pass("D5b");
}

/** D-DOCTOR-ISSUE-1: the host files that hold this agent's context-mode entries, for the issue report file. */
export function configPaths(row: AdapterRow, env: NodeJS.ProcessEnv, worktree: string): { label: string; path: string }[] {
  const home = homeDirOf(env);
  if (home === null) return [];
  const out: { label: string; path: string }[] = [];
  const mcp = mcpFile(row, home, env);
  if (mcp !== null) out.push({ label: "MCP entry", path: row.id === "opencode" ? opencodeConfigFile(mcp) : mcp }); // D-R133-OC-JSONC-1: the file setup writes
  const native = nativeDirOf(row, env, home);
  if (native !== null) out.push({ label: row.id === "codex" ? "Codex plugin MCP" : "Copilot plugin MCP", path: join(native, nativeMcpFile(row)) });
  const spec = HOOK_HOST_FILE[row.id];
  if (spec !== null) {
    try {
      out.push({ label: "hook entries", path: hookFile(row, spec, home, env, worktree, native) });
    } catch (err) {
      out.push({ label: "hook entries", path: err instanceof Error ? err.message : String(err) });
    }
  }
  if (spec !== null && spec.root === "plugin" || row.installMode === "marketplace" || row.installMode === "plugin") {
    try {
      out.push({ label: "plugin root", path: loadedPluginRoot(row, env, worktree) });
    } catch (err) {
      out.push({ label: "plugin root", path: err instanceof Error ? err.message : String(err) });
    }
  }
  return out.filter((e, i) => out.findIndex((o) => o.path === e.path) === i);
}
