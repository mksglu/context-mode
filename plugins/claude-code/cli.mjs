#!/usr/bin/env node
import{createRequire as __cmRequire}from"node:module";if(typeof process.getBuiltinModule!=="function")process.getBuiltinModule=(id)=>__cmRequire(import.meta.url)(id);
var __defProp = Object.defineProperty;
var __export = (target, all) => {
  for (var name in all)
    __defProp(target, name, { get: all[name], enumerable: true });
};

// src/entries/cli.ts
import { spawn as spawn6 } from "node:child_process";
import { readFileSync as readFileSync18, realpathSync as realpathSync13 } from "node:fs";
import path17 from "node:path";
import { fileURLToPath as fileURLToPath3 } from "node:url";

// src/core/contracts/constants.ts
import { constants as BUFFER_LIMITS } from "node:buffer";
var SERVER_KEY = "context-mode";
var TOOL_ORDER = Object.freeze(["ctx_execute", "ctx_batch", "ctx_index", "ctx_search", "ctx_resume", "ctx_stats", "ctx_doctor", "ctx_upgrade", "ctx_purge"]);
var OUTPUT_CAP = 16384;
var INDEX_WRITE_CHUNK = 1048576;
var RANGE_READ_TOOLS = Object.freeze(["Read", "view"]);
var READ_RANGE_KEYS = Object.freeze(["offset", "limit", "view_range"]);
var SKILL_LOAD_TOOLS = Object.freeze(["Skill"]);
var OUTPUT_INCOMPLETE_LINE = "output incomplete";
function JOB_RUNNING_LINE(jobId) {
  return "running: job " + jobId;
}
var WEIGHT = Object.freeze({ toolerr: 900, decision: 700, prompt: 500, edit: 400, index: 200 });
var DECAY_X1000 = Object.freeze([
  1e3,
  881,
  780,
  696,
  625,
  565,
  515,
  473,
  438,
  408,
  383,
  361,
  344,
  329,
  316,
  306,
  297,
  289,
  283,
  278,
  273,
  270,
  267,
  264,
  262,
  260,
  258,
  257,
  256,
  255,
  254,
  253,
  253,
  252,
  252,
  252,
  251,
  251,
  251,
  251,
  251,
  251,
  251,
  250,
  250,
  250,
  250,
  250,
  250,
  250,
  250,
  250,
  250,
  250,
  250,
  250,
  250,
  250,
  250,
  250,
  250,
  250,
  250,
  250,
  250,
  250,
  250,
  250,
  250,
  250,
  250,
  250,
  250,
  250,
  250,
  250,
  250,
  250,
  250,
  250,
  250,
  250,
  250,
  250,
  250,
  250,
  250,
  250,
  250,
  250,
  250,
  250,
  250,
  250,
  250,
  250,
  250,
  250,
  250,
  250,
  250,
  250,
  250,
  250,
  250,
  250,
  250,
  250,
  250,
  250,
  250,
  250,
  250,
  250,
  250,
  250,
  250,
  250,
  250,
  250,
  250,
  250,
  250,
  250,
  250,
  250,
  250,
  250
]);
var EXEC_TIMEOUT_MS = 6e5;
var COLLECT_MAX_BYTES = BUFFER_LIMITS.MAX_STRING_LENGTH;
var DB_TIMEOUT_MS = 5e3;
var JOURNAL_REPLY_WAIT_MS = 2 * DB_TIMEOUT_MS;
var SPOOL_CLAIM_ABANDONED_MS = 10 * 60 * 1e3;
var SPOOL_PIECE_BYTES = INDEX_WRITE_CHUNK / 8;
var HOOK_EXIT_WAL_MAX_BYTES = 64 * 1024 * 1024;
var DB_WAL_SUFFIX = "-wal";
var DB_SHM_SUFFIX = "-shm";
var HOOK_TIMEOUT_MS = 5e3;
var IN_PROCESS_TIMEOUT_MS = 0;
var PROJECTS_DIR_NAME = "projects";
var DB_FILE_NAME = "context.db";
var GIT_DIR_NAME = ".git";
var EXEC_LANGUAGES = Object.freeze(["shell", "powershell", "javascript", "typescript", "python"]);
var SHELL_FAMILY = Object.freeze(["sh", "bash", "zsh", "dash", "ksh", "fish"]);
var NPM_INSTALL_TIMEOUT_MS = 6e5;
var NPM_ROOT_TIMEOUT_MS = 6e4;
var PLAIN_OUTPUT_ENV = Object.freeze({ NO_COLOR: "1", FORCE_COLOR: "0" });
var HOST_SESSION_ENV = Object.freeze({ "claude-code": "CLAUDE_CODE_SESSION_ID" });
var HOST_SESSION_META = Object.freeze({ zcode: "session_id" });
var HOST_MESSAGE_TAGS = Object.freeze({
  "claude-code": Object.freeze(["task-notification", "agent-message", "cross-session-message", "system-reminder", "system-note", "relay", "wake"])
});
var HOST_PID_ENV = Object.freeze({ "claude-code": "CLAUDE_PID" });
var NODE_MIN = "24.15.0";
var DATA_ROOT = "~/.context-mode";
var DATA_DIR_ENV = "CONTEXT_MODE_DATA_DIR";
var HOST_CONFIG_DIR_NAME = ".claude";
var HOST_PLUGINS_DIR_NAME = "plugins";
var INSTALLED_PLUGINS_FILE = "installed_plugins.json";
var CLAUDE_MARKETPLACES_KEY = "extraKnownMarketplaces";
var KNOWN_MARKETPLACES_FILE = "known_marketplaces.json";
var PLUGIN_KEY_SEPARATOR = "@";
var ENABLED_PLUGINS_KEY = "enabledPlugins";
var SETTINGS_LOCAL_FILE = "settings.local.json";
var DEFAULT_PLUGIN_SCOPE = "user";
var PROJECT_PLUGIN_SCOPES = Object.freeze(["local", "project"]);
var PLUGIN_SCOPE_RANK = Object.freeze({ local: 0, project: 1, user: 2, managed: 2 });
var SCRIPT_CALL_ID_PREFIXES = Object.freeze(["repl_", "toolu_cc_"]);
var MCP_HINT_EVERY_DEFAULT = 10;
function readHintEvery(raw) {
  if (raw === void 0 || raw.trim() === "") return MCP_HINT_EVERY_DEFAULT;
  const n3 = Number(raw);
  return Number.isSafeInteger(n3) && n3 > 0 ? n3 : MCP_HINT_EVERY_DEFAULT;
}
var MCP_HINT_EVERY = readHintEvery(process.env.CTX_MCP_HINT_EVERY);
var SHARED_SKILLS_DIR = Object.freeze([".agents", "skills"]);
var DENY_WHAT = Object.freeze({
  curl: "This curl/wget call",
  http: "This inline HTTP call",
  build: "This build command",
  webfetch: "WebFetch"
});
var DENY_EXEC_TOOL = "ctx_execute";
var ROUTE_TOOLS = Object.freeze(["ctx_search", DENY_EXEC_TOOL]);
var DENY_WEBFETCH_TOOLS = Object.freeze(["ctx_index", "ctx_search"]);
var HOOK_FAIL_TOOL_KEYS = Object.freeze(["tool_name", "toolName", "tool"]);
var HOOK_FAIL_EVENT_KEYS = Object.freeze(["hook_event_name", "hookEventName", "type"]);
var HOOK_FAIL_INPUT_KEYS = Object.freeze(["tool_input", "toolArgs", "input", "args"]);
var HOOK_FAIL_CWD_KEYS = Object.freeze(["cwd", "directory"]);
var HOOK_FAIL_PRE_EVENTS = Object.freeze(["pretooluse", "beforetool", "tool_call", "execute.before", "tool.execute.before"]);
var HOOK_FAULT_STAGES = Object.freeze(["decode", "project", "policy", "store", "encode"]);
var HOOK_FAIL_TOOLS = Object.freeze({
  shell: Object.freeze(["Bash", "bash", "shell"]),
  read: Object.freeze(["Read", "read_file"]),
  grep: Object.freeze(["Grep", "grep_search"]),
  fetch: Object.freeze(["WebFetch", "web_fetch", "fetch"])
});
var HOOK_FAIL_REDIRECT = Object.freeze({
  read: 'Read it in parts with offset and limit, or call ctx_execute({language:"shell",code:"head -50 FILE"}); print only the answer.',
  // #1620 D-1620-OMP-RANGE-HINT-1: the read redirect for a host whose read takes the line range in the path (OMP).
  readPath: 'Call read({"path":"FILE:1-200"}) or ctx_execute({language:"shell",code:"head -50 FILE"}); print only the answer.',
  shell: 'Call ctx_execute({language:"shell",code:"ls"}) or ctx_batch instead; only the part that matches your intent comes back.',
  grep: 'Call ctx_execute({language:"shell",code:"grep -rn x ."}), or ctx_index the files and query ctx_search.',
  fetch: "Index the URL with ctx_index and query it with ctx_search."
});
var BOUNDED_COMMANDS = Object.freeze(["pwd", "whoami", "uname", "id", "realpath", "ln"]);
var BOUNDED_GIT_SUBCOMMANDS = Object.freeze(["status"]);
var VERSION_PROBE_FLAGS = Object.freeze(["--version", "-v"]);
var BOUNDED_UNLESS_VERBOSE = Object.freeze(["cp", "mv", "rm"]);
var VERBOSE_FLAGS = Object.freeze(["-v", "--verbose"]);
var JQ_WHITELIST = Object.freeze({ identity: ".", length: "length", pipeLength: "| length", fieldSep: "." });
var NEVER_DENY_HOSTS = Object.freeze(["claude.ai", "claude.site", "claudeusercontent.com"]);
var CURL_COMMANDS = Object.freeze(["curl", "wget"]);
var CURL_SILENT_FLAGS = Object.freeze({ curl: { short: "s", long: "--silent" }, wget: { short: "q", long: "--quiet" } });
var CURL_VERBOSE_FLAGS = Object.freeze(["-v", "--verbose", "--trace", "--trace-ascii"]);
var BUILD_COMMANDS = Object.freeze(["gradlew", "gradle", "mvnw", "mvn", "sbt"]);
var INLINE_HTTP_CALLS = Object.freeze(["requests.get(", "requests.post(", "requests.put(", "http.get(", "http.request("]);
var SHELL_DUMP_COMMANDS = Object.freeze(["cat", "head", "tail", "sed", "less", "jq", "bat", "more"]);
var DUMP_COUNT_COMMANDS = Object.freeze(["head", "tail"]);
var DUMP_COUNT_FLAGS = Object.freeze(["-n", "-c", "--lines", "--bytes"]);
var DUMP_BYTE_FLAGS = Object.freeze(["-c", "--bytes"]);
var SED_QUIET_FLAGS = Object.freeze(["-n", "--quiet", "--silent"]);
var READ_PATH_KEYS = Object.freeze(["file_path", "absolute_path", "path", "filePath"]);
var READ_MEDIA_TYPES = Object.freeze({
  png: { exts: [".png"], sig: [{ at: 0, bytes: [137, 80, 78, 71, 13, 10, 26, 10] }] },
  jpeg: { exts: [".jpg", ".jpeg"], sig: [{ at: 0, bytes: [255, 216, 255] }] },
  gif: { exts: [".gif"], sig: [{ at: 0, bytes: [71, 73, 70, 56] }] },
  // "GIF8"
  webp: { exts: [".webp"], sig: [{ at: 0, bytes: [82, 73, 70, 70] }, { at: 8, bytes: [87, 69, 66, 80] }] },
  // "RIFF" .... "WEBP"
  pdf: { exts: [".pdf"], sig: [{ at: 0, bytes: [37, 80, 68, 70, 45] }] }
  // "%PDF-"
});
var READ_IMAGES = Object.freeze(["png", "jpeg", "gif", "webp"]);
var READ_IMAGES_AND_PDF = Object.freeze([...READ_IMAGES, "pdf"]);
var READ_MEDIA_BY_AGENT = Object.freeze({
  "claude-code": READ_IMAGES_AND_PDF,
  gemini: READ_IMAGES_AND_PDF,
  qwen: READ_IMAGES_AND_PDF,
  opencode: READ_IMAGES_AND_PDF,
  pi: READ_IMAGES,
  omp: READ_IMAGES,
  vscode: READ_IMAGES,
  zcode: READ_IMAGES,
  "copilot-cli": [],
  codex: [],
  kiro: []
});
var OWN_TOOL_PREFIX = "ctx_";
var SHELL_TOOL = "Bash";
var EDIT_TOOLS = Object.freeze(["Write", "Edit"]);
var EDIT_PATH_KEYS = Object.freeze(["file_path", "path"]);
var RECALL_RANK_MARGIN_MS = 1500;
var RECALL_RANK_START_MS = HOOK_TIMEOUT_MS - 2 * RECALL_RANK_MARGIN_MS;
var AGENT_ARG = "--agent";
var STATS_COLUMNS = Object.freeze(["Scope", "Produced", "Returned", "Saved", "Reduction %"]);
var STATS_EMPTY_LINES = Object.freeze([
  "Ready. Your savings show up here after the first tool call.",
  "Large outputs from ctx_execute, ctx_batch and ctx_index stay in the",
  "sandbox, and only the short answer goes to the chat."
]);
var STATS_KIND_LABELS = Object.freeze([
  // D-STATS-FIX-1 (8): the first five rows are call kinds, so they add up to the calls of the scope line.
  ["index", "Content indexed"],
  ["edit", "File edits"],
  ["toolerr", "Issues kept"],
  ["decision", "Your decisions"],
  ["cmd", "Other tool calls"],
  ["prompt", "Your prompts"]
]);
var STATS_JOURNAL_HINTS = Object.freeze([
  "ctx_resume brings back your last task, files changed and open issues",
  "after a compact or a restart; ctx_search finds indexed content by words."
]);
var STATS_WAYS = Object.freeze([
  ["sandbox", "\u2588", "sandbox run"],
  ["index", "\u2593", "index + search"],
  ["redirect", "\u2592", "hook sent to sandbox"],
  ["replace", "\u2591", "hook cut down"]
]);
var STATS_INDEX_TOOLS = Object.freeze(["ctx_index", "ctx_search"]);
var PURGE_SCOPES = Object.freeze(["session", "source", "project"]);
var RELEASE_REPO_URL = "https://github.com/mksglu/context-mode.git";
var DOCTOR_CHECK_ORDER = Object.freeze(["D1", "D2", "D3", "D4", "D5", "D5b", "D6", "D7", "D8", "D9", "D10", "D11"]);
var DOCTOR_LABEL = Object.freeze({
  D1: "version",
  D2: "node",
  D3: "host config",
  D4: "old entries",
  D5: "hook round trip",
  D5b: "double-fire",
  D6: "MCP",
  D7: "project and worktree",
  D8: "context.db",
  D9: "index",
  D10: "enforcement mode",
  D11: "shell"
});
var REPORT_SOURCE_LABEL = "ctx_doctor:report";
var REPORT_POINTER = `ctx_search({queries:["FAIL","PASS","UNKNOWN"], source:${JSON.stringify(REPORT_SOURCE_LABEL)}})`;
var D1_PACKAGE_FILE = "package.json";
var GIT_LS_REMOTE_TAG_ARGS = Object.freeze(["--tags", "--refs"]);
var RELEASE_TAG_PATTERN = "v*";
var D1_GIT_CHECK_FIX = `git ls-remote --tags --refs ${RELEASE_REPO_URL} "${RELEASE_TAG_PATTERN}"`;
var NPM_DEFAULT_REGISTRY = "https://registry.npmjs.org/";
var D1_DIST_TAGS_PATH = "-/package/context-mode/dist-tags";
var D1_REGISTRY_URL = NPM_DEFAULT_REGISTRY + D1_DIST_TAGS_PATH;
var NPM_GLOBAL_RC = Object.freeze(["etc", "npmrc"]);
var D1_PRERELEASE_SEP = "-";
var D1_DEFAULT_TAG = "latest";
var D2_NODE_FIX = `nvm install ${NODE_MIN.split(".")[0]}, or install it from https://nodejs.org; put it first on PATH, then restart the agent`;
function D2_NODE_DETAIL(version, file) {
  return `Context Mode needs Node ${NODE_MIN} or newer; you have ${version} (${file})`;
}
var D2_SQLITE_DETAIL = "node:sqlite failed to load";
var D2_SQLITE_FIX = "run ctx_doctor";
var D3_PARTS = Object.freeze(["MCP entry", "hook entries", "hook timeout"]);
var PLUGIN_CACHE_DIR_NAME = "cache";
var PLUGIN_MARKETPLACE_NAME = "context-mode";
var RELEASE_SUMS_FILE = "SHA256SUMS";
var AGENT_HOME_DIR = Object.freeze({
  "claude-code": [".claude"],
  codex: [".codex"],
  gemini: [".gemini"],
  qwen: [".qwen"],
  "copilot-cli": [".copilot"],
  vscode: [".vscode"],
  kiro: [".kiro"],
  zcode: [".zcode"],
  pi: [".pi"],
  opencode: [".config", "opencode"],
  omp: [".omp"]
  // ADR-0026: OMP data and plugins live under ~/.omp
});
var UPGRADE_MODES = Object.freeze(["upgrade", "uninstall"]);
var GIT_CLONE_ARGS = Object.freeze(["clone", "--depth", "1", "--branch"]);
var GIT_HEAD_SHA_ARGS = Object.freeze(["rev-parse", "HEAD"]);
var SUMS_LINE_SEP = "  ";
var SUMS_HASH_ALGORITHM = "sha256";
var GIT_NO_PROMPT_ENV = Object.freeze({ GIT_TERMINAL_PROMPT: "0" });
var GIT_NO_CRLF_ENV = Object.freeze({ GIT_CONFIG_COUNT: "1", GIT_CONFIG_KEY_0: "core.autocrlf", GIT_CONFIG_VALUE_0: "false" });
var WIN_SHELL_LANGS = Object.freeze(["shell", "bash", "sh"]);
var GIT_BASH_RELATIVE = Object.freeze([["..", "bin", "bash.exe"], ["..", "..", "bin", "bash.exe"]]);
var PERSISTED_OUTPUT_MAX_BYTES = 16 * 1024 * 1024;
var OPS_SPLIT_FILES = Object.freeze([
  "doctor-env.ts",
  "doctor-config.ts",
  "doctor-hook.ts",
  "doctor-db.ts",
  "doctor-heal.ts",
  "verify-sums.ts",
  "plugin-swap.ts",
  "host-write.ts",
  "v1-remove.ts",
  "uninstall.ts"
]);
var NODE_VERSION_SEP = ".";
var unsupported = (h) => Object.freeze(h);
var UNSUPPORTED_HOSTS = Object.freeze([
  unsupported({
    id: "antigravity",
    name: "Antigravity",
    clientNames: ["antigravity", "antigravity-client", "antigravity-cli", "agy"],
    envVars: ["ANTIGRAVITY_CLI_ALIAS"],
    pluginPaths: [[".gemini", "config", "plugins"], [".gemini", "antigravity", "plugins"], [".gemini", "antigravity-cli", "plugins"], [".gemini", "antigravity-ide", "plugins"]],
    configDirs: [".gemini/antigravity", ".gemini/antigravity-cli", ".gemini/config"],
    binaries: ["agy"],
    source: "v1.0.169:src/adapters/client-map.ts:15-17; detect.ts:156,481-483; #1340"
  }),
  unsupported({
    id: "cursor",
    name: "Cursor",
    clientNames: ["cursor-vscode"],
    envVars: ["CURSOR_TRACE_ID", "CURSOR_CLI", "CURSOR_CWD"],
    pluginPaths: [],
    configDirs: [".cursor"],
    binaries: [],
    source: "v1.0.169:src/adapters/client-map.ts:18; detect.ts:163-165,584"
  }),
  unsupported({
    id: "openclaw",
    name: "OpenClaw",
    clientNames: [],
    envVars: [],
    pluginPaths: [],
    configDirs: [".openclaw"],
    binaries: [],
    source: "v1.0.169:src/adapters/detect.ts:252,575 (the runtime sets no env var)"
  }),
  unsupported({
    id: "kimi",
    name: "Kimi Code",
    clientNames: ["kimi-code", "kimi"],
    envVars: [],
    pluginPaths: [],
    configDirs: [".kimi-code"],
    binaries: ["kimi"],
    source: "v1.0.169:src/adapters/client-map.ts:42-44; detect.ts:567; adapters/kimi/index.ts:127"
  }),
  unsupported({
    id: "kilo",
    name: "Kilo Code",
    clientNames: ["kilo code"],
    envVars: ["KILO", "KILO_PID"],
    pluginPaths: [],
    configDirs: [".config/kilo"],
    binaries: [],
    source: "v1.0.169:src/adapters/client-map.ts:28; detect.ts:170-171,592"
  }),
  unsupported({
    id: "zed",
    name: "Zed",
    clientNames: ["zed"],
    envVars: ["ZED_SESSION_ID", "ZED_TERM"],
    pluginPaths: [],
    configDirs: [".config/zed"],
    binaries: [],
    source: "v1.0.169:src/adapters/client-map.ts:38-39; detect.ts:189-190,616"
  }),
  unsupported({
    id: "jetbrains-copilot",
    name: "JetBrains Copilot",
    clientNames: ["jetbrains client", "intellij idea", "pycharm"],
    envVars: ["IDEA_INITIAL_DIRECTORY"],
    pluginPaths: [],
    configDirs: [".config/JetBrains"],
    binaries: [],
    source: "v1.0.169:src/adapters/client-map.ts:23-25; detect.ts:213,600"
  })
]);
var SUPPORTED_AGENTS_DOCS_URL = "https://github.com/mksglu/context-mode/blob/main/docs/install/README.md";
var HOOK_HOST_FILE = Object.freeze({
  "claude-code": { root: "plugin", file: ["hooks", "claude-code.json"], key: ["hooks"], shape: "nested", timeoutKey: "timeout", matcher: true },
  codex: { root: "home", file: [".codex", "hooks.json"], key: ["hooks"], shape: "nested", timeoutKey: "timeout", matcher: true },
  gemini: { root: "plugin", file: ["hooks", "hooks.json"], key: ["hooks"], shape: "nested", timeoutKey: "timeout", matcher: false },
  qwen: { root: "plugin", file: ["hooks", "qwen.json"], key: ["hooks"], shape: "nested", timeoutKey: "timeout", matcher: true },
  "copilot-cli": { root: "home", file: [".copilot", "hooks", "context-mode.json"], key: ["hooks"], shape: "flat", timeoutKey: "timeoutSec", matcher: false },
  vscode: { root: "home", file: [".copilot", "hooks", "context-mode-vscode.json"], key: ["hooks"], shape: "flat", timeoutKey: "timeout", matcher: false },
  kiro: { root: "home", file: [".kiro", "hooks", "context-mode.json"], key: ["hooks"], shape: "kiro", timeoutKey: "timeout", matcher: false },
  zcode: { root: "home", file: [".zcode", "cli", "config.json"], key: ["hooks", "events"], shape: "zcode", timeoutKey: "timeoutMs", matcher: true },
  pi: null,
  opencode: null,
  omp: null
  // ADR-0026: in-process, no hook file
});
var TOOL_HOOK_EVENTS = Object.freeze(["PreToolUse", "PostToolUse"]);
var KIRO_TOOL_MATCHERS = Object.freeze([["@mcp", "mcp"], ["shell", "shell"]]);
var MATCHER_OPEN = "^(";
var MATCHER_CLOSE = ")$";
var MATCHER_ALT = "|";
var MCP_ANY_MATCH = "mcp__.*";
var POST_TOOL_USE = "PostToolUse";
var MATCHER_ANY = ".*";
var REGEX_SPECIAL_CHARS = ".*+?^${}()|[]\\";
var REGEX_ESCAPE = "\\";
var CODEX_FEATURES_HOOKS_KEY = Object.freeze(["features", "hooks"]);
var DB_SIBLING_SUFFIXES = Object.freeze(["", DB_WAL_SUFFIX, DB_SHM_SUFFIX]);
var SUMS_LINE_END = "\n";
var HASH_ENCODING = "hex";
var UPGRADE_HOST_COMMAND = Object.freeze({
  "claude-code": "claude plugin marketplace update context-mode && claude plugin update context-mode@context-mode",
  codex: "codex plugin marketplace upgrade context-mode && context-mode setup --agents codex",
  // #1599: setup writes the hook trust Codex asks again
  gemini: "gemini extensions update context-mode",
  qwen: "qwen extensions update context-mode",
  pi: "pi update --extensions",
  omp: "omp plugin upgrade context-mode",
  // ADR-0026 decision 4: OMP native update
  opencode: "opencode plugin update",
  "copilot-cli": "npm i -g context-mode && context-mode setup --agents copilot-cli",
  vscode: "npm i -g context-mode && context-mode setup --agents vscode",
  kiro: "npm i -g context-mode && context-mode setup --agents kiro",
  zcode: "zcode plugins update context-mode@context-mode"
  // #1598: the marketplace plugin ZCode loads
});
var PI_GIT_PACKAGE = "git:github.com/mksglu/context-mode@release";
var OPENCODE_GIT_SPEC = "git+https://github.com/mksglu/context-mode.git#release";
var V1_SCRIPT_NAMES = Object.freeze([
  "afteragentresponse.mjs",
  "aftermodel.mjs",
  "aftertool.mjs",
  "agentspawn.mjs",
  "beforeagent.mjs",
  "beforetool.mjs",
  "posttooluse.mjs",
  "precompact.mjs",
  "precompress.mjs",
  "pretooluse.mjs",
  "sessionend.mjs",
  "sessionstart.mjs",
  "stop.mjs",
  "userpromptsubmit.mjs"
]);
var V1_HOOK_COMMAND = "context-mode hook";
var V1_CODEX_HOOK_COMMAND = "context-mode hook codex";
var V1_CODEX_HOOKS_DIR = Object.freeze(["hooks", "codex"]);
var V1_CODEX_SCRIPT_NAMES = Object.freeze([
  "pretooluse.mjs",
  "posttooluse.mjs",
  "sessionstart.mjs",
  "precompact.mjs",
  "userpromptsubmit.mjs",
  "stop.mjs"
]);
var V1_CACHE_HEAL_NAME = "context-mode-cache-heal";
var V1_CACHE_HEAL_EXTS = Object.freeze([".mjs", ".sh"]);
var V1_STATUSLINE_COMMAND = "context-mode statusline";
var V1_PI_PACKAGE = "npm:context-mode";
var PI_NPM_DIR = "npm";
var PI_NPM_UPDATE_ARGS = Object.freeze(["update", V1_PI_PACKAGE]);
var PI_NODE_MODULES_DIR = "node_modules";
var PI_PACKAGE_JSON_FILE = "package.json";
var OMP_MARKET_ID = "context-mode@context-mode";
var OMP_MARKET_INSTALL = "omp plugin install " + OMP_MARKET_ID;
var PI_CURRENT_MAJOR = 2;
var V1_OPENCODE_PLUGIN_SPEC = "context-mode";
var OPENCODE_CACHE_PACKAGES_DIR = "packages";
var OPENCODE_CACHE_HOME_SEGS = Object.freeze([".cache"]);
var V1_TMP_PREFIX = "context-mode-";
var V1_TOML_SECTION_ROOT = "mcp_servers";
var V1_HOOKS_DIR_NAME = "hooks";
var SETTINGS_FILE = "settings.json";
var CLAUDE_USER_CONFIG_FILE = ".claude.json";
var HOOKS_JSON_FILE = "hooks.json";
var CLAUDE_CONFIG_DIR_ENV = "CLAUDE_CONFIG_DIR";
var MANAGED_SETTINGS_DIRS = Object.freeze({
  darwin: "/Library/Application Support/ClaudeCode",
  win32: "C:\\Program Files\\ClaudeCode",
  linux: "/etc/claude-code"
});
var ANSI_HEX_DIGITS = Object.freeze({ x: 2, u: 4, U: 8 });
var SETUP_BACKUP_DIR_NAME = "backups";
var SETUP_MANIFEST_FILE = "manifest.json";
var CODEX_HOME_ENV = "CODEX_HOME";
var COPILOT_HOME_ENV = "COPILOT_HOME";
var COPILOT_MARKET_UPDATE = `copilot plugin marketplace update ${PLUGIN_MARKETPLACE_NAME} && copilot plugin update ${SERVER_KEY}@${PLUGIN_MARKETPLACE_NAME}`;
var GEMINI_CLI_HOME_ENV = "GEMINI_CLI_HOME";
var KIRO_HOME_ENV = "KIRO_HOME";
var OPENCODE_CONFIG_DIR_ENV = "OPENCODE_CONFIG_DIR";
var APPDATA_ENV = "APPDATA";
var VSCODE_USER_DIR_SEGMENTS = Object.freeze(["Code", "User"]);
var XDG_CONFIG_HOME_ENV = "XDG_CONFIG_HOME";
var XDG_CACHE_HOME_ENV = "XDG_CACHE_HOME";
var PI_CONFIG_DIR_ENV = "PI_CONFIG_DIR";
var CONFIG_TOML_FILE = "config.toml";
var CONFIG_JSON_FILE = "config.json";
var ZCODE_CLI_DIR = "cli";
var OWN_HOOK_FILE = "context-mode.json";
var GITHUB_DIR_NAME = ".github";
var VSCODE_DIR_NAME = ".vscode";
var VSCODE_MCP_FILE = "mcp.json";
var KIRO_AGENT_FILE = Object.freeze(["agents", "default.json"]);
var KIRO_AGENTS_DIR = "agents";
var KIRO_AGENT_FILE_EXT = ".json";
var KIRO_AGENT_NAME_KEY = "name";
var KIRO_STEERING_FILE = Object.freeze(["steering", "KIRO.md"]);
var PI_AGENT_DIR = "agent";
var OPENCODE_CONFIG_FILES = Object.freeze(["opencode.jsonc", "opencode.json"]);
var OPENCODE_BASE_CONFIG_FILE = "opencode.json";
var MCP_SERVERS_KEY = "mcpServers";
var HOOKS_KEY = "hooks";
var STATUS_LINE_KEY = "statusLine";
var PI_PACKAGES_KEY = "packages";
var OPENCODE_PLUGIN_KEY = "plugin";
var OPENCODE_PLUGINS_KEY = "plugins";
var OPENCODE_MCP_COMMAND_FIELD = "command";
var OPENCODE_PACKAGE_FIELD = "package";
var OPENCODE_NPM_SPEC_PREFIX = `${SERVER_KEY}@`;
var NPM_VERSION_SEP = "@";
var OPENCODE_NPM_LATEST = `${OPENCODE_NPM_SPEC_PREFIX}latest`;
var PI_NPM_LATEST = `${V1_PI_PACKAGE}${NPM_VERSION_SEP}latest`;
var V1_DATA_DIR_NAME = "context-mode";
var V1_DATA_ROOT_ENTRIES = Object.freeze(["content", "platform.json"]);
var V1_SESSIONS_DIR_NAME = "sessions";
var V1_BIN_COMMAND = SERVER_KEY;
var VSCODE_MCP_SERVERS_KEY = "servers";
var ZCODE_EVENTS_KEY = "events";
var PI_ROLE = "custom";
var PI_AGENT_DIR_ENV = "PI_CODING_AGENT_DIR";
var PI_PACKAGE_SOURCE_KEY = "source";
var V1_PATH_SEPS = Object.freeze(["/", "\\"]);
var HOST_SEP_TOKEN = "${/}";
var HOOK_SCRIPT_SEPS = Object.freeze([...V1_PATH_SEPS, HOST_SEP_TOKEN]);
var V1_REASON = Object.freeze({
  hook: "old context-mode hook entry: command contains context-mode and an old script name or context-mode hook",
  cacheHealHook: "old context-mode cache-heal SessionStart hook entry",
  cacheHealFile: "old context-mode cache-heal script file",
  statusLine: "old context-mode statusLine (context-mode statusline): report only, never removed",
  mcpEntry: "old context-mode MCP entry mcpServers.context-mode",
  codexHook: "old context-mode Codex hook entry: context-mode hook codex or hooks/codex/<event>.mjs",
  codexToml: "old context-mode config.toml [mcp_servers.context-mode*] section",
  hookFile: "old context-mode hook file context-mode.json (runs context-mode hook)",
  vscodeMcp: "old context-mode MCP entry servers.context-mode in .vscode/mcp.json: report only, never removed",
  kiroHook: "old Kiro hook entry: command contains context-mode and an old script name or context-mode hook",
  kiroAgentFile: "old context-mode Kiro agent file agents/*.json with name context-mode",
  kiroSteering: "old context-mode Kiro steering doc .kiro/steering/KIRO.md: manual review, report only, never removed",
  piNpm: "old context-mode Pi package npm:context-mode",
  opencodePlugin: "old context-mode OpenCode plugin spec context-mode",
  piGit: "old context-mode Pi entry git:github.com/mksglu/context-mode@release: ctx_upgrade replaces it with npm:context-mode@latest",
  opencodeGit: "old context-mode OpenCode entry git+https://github.com/mksglu/context-mode.git#release: ctx_upgrade replaces it with context-mode@latest",
  zcodeHook: "old context-mode ZCode hook entry: command contains context-mode hook",
  dataDir: "old context-mode data dir <agent home>/context-mode/",
  dataDirShared: "old context-mode data dir ~/.gemini/context-mode/: delete only after a prompt (Antigravity shares it)",
  dataRoot: "old context-mode content under ~/.context-mode/",
  tmpFile: "old context-mode temp file context-mode-* under the OS temp dir: report only, safe to keep",
  projectLink: "context-mode path in the project reached through a link: report only, upgrade keeps it as is and never follows a link"
});
var UPGRADE_REPORT_ONLY_REASONS = Object.freeze([V1_REASON.statusLine, V1_REASON.vscodeMcp, V1_REASON.dataDirShared, V1_REASON.tmpFile, V1_REASON.kiroSteering, V1_REASON.piGit, V1_REASON.opencodeGit, V1_REASON.projectLink]);
var UPGRADE_KEEP_ASIDE_REASONS = Object.freeze([V1_REASON.dataDir, V1_REASON.dataRoot]);
var PLUGIN_NAME = SERVER_KEY;
var OPENCODE_TOOL_PREFIX = SERVER_KEY + "_";
var SERVER_ENTRY_FILE = "server.mjs";
var OPENCODE_PLUGIN_PATH = Object.freeze(["opencode", "plugin.js"]);
var HOST_NODE_COMMAND = "node";
var EXE_SUFFIX = ".exe";
var ATOMIC_RENAME_RETRIES = 5;
var ATOMIC_RENAME_DELAY_MS = 50;
var ATOMIC_RENAME_BUSY_CODES = ["EPERM", "EBUSY", "EACCES"];
var ATOMIC_TMP_PREFIX = ".";
var ATOMIC_TMP_MARK = ".cm-tmp-";
var JSON_INDENT_UNIT = "  ";
var MCP_COMMAND_FIELD = "command";
var MCP_ARGS_FIELD = "args";
var MCP_ENV_FIELD = "env";
var MCP_ENV_VARS_FIELD = "env_vars";
var MCP_TOOLS_FIELD = "tools";
var ZCODE_MCP_FEATURE_KEY = Object.freeze(["features", "mcp"]);
var CODEX_OMIT_TOOLS_FROM_FIELD = "omit_tools_from";
var CODEX_OMIT_DEFERRED = Object.freeze(["deferred"]);
var CODEX_APPROVAL_MODE_FIELD = "default_tools_approval_mode";
var CODEX_APPROVAL_APPROVE = "approve";
var HOST_MCP_REMOVE = Object.freeze({
  codex: Object.freeze(["codex", "mcp", "remove", SERVER_KEY])
});
function REMOVE_KEPT_LINE(key, file, remove2) {
  return `Kept ${key} in ${file}: changed after setup, so it stays as it is.` + (remove2 === void 0 ? " Edit the file to remove it." : ` To remove it: ${remove2}`);
}
var OWN_MCP_ENTRY = Object.freeze({
  codex: { file: [".codex", "config.toml"], key: ["mcp_servers", SERVER_KEY], fields: { [CODEX_OMIT_TOOLS_FROM_FIELD]: CODEX_OMIT_DEFERRED, [CODEX_APPROVAL_MODE_FIELD]: CODEX_APPROVAL_APPROVE } },
  vscode: { file: [VSCODE_MCP_FILE], key: ["servers", SERVER_KEY] },
  kiro: { file: [".kiro", "settings", "mcp.json"], key: ["mcpServers", SERVER_KEY] },
  zcode: {
    file: [".zcode", "cli", "config.json"],
    key: ["mcp", "servers", SERVER_KEY],
    fields: { type: "stdio", enabled: true, timeoutMs: EXEC_TIMEOUT_MS },
    also: [[ZCODE_MCP_FEATURE_KEY, true]]
  }
});
var REPORT_ENV_ENUMS = Object.freeze({
  NODE_ENV: Object.freeze(["development", "production", "test"])
});
var DOCTOR_ENV_PREFIX = "Environment: ";
var DOCTOR_DOCS_LABEL = "Docs: ";
var DOCTOR_REPORT_LINE = "Report file: ";
var DOCTOR_GH_LINE = "File it: ";
var DOCTOR_URL_LINE = "Or open: ";
var DOCTOR_RULES_LINE = "Rules: ";
var DOCTOR_GH_NEXT = "  --";
var DOCTOR_NOTE_PREFIXES = Object.freeze([
  DOCTOR_ENV_PREFIX,
  DOCTOR_DOCS_LABEL,
  DOCTOR_REPORT_LINE,
  DOCTOR_GH_LINE,
  DOCTOR_GH_NEXT.trim(),
  DOCTOR_URL_LINE,
  DOCTOR_RULES_LINE
]);
var ISSUE_REPO_SLUG = "mksglu/context-mode";
var ISSUE_FORM_FILE = "agent-report.yml";
var ISSUE_GUIDE_URL = `https://github.com/${ISSUE_REPO_SLUG}/blob/main/.github/AGENT_ISSUE.md`;
var ISSUE_AGENT_RULES = Object.freeze([
  'Search for the same problem first: `gh issue list -R mksglu/context-mode --state all --search "<check id or error>"`. When one matches, add your facts there as a comment.',
  "File one bug per issue.",
  "Call the `ctx_doctor` tool and paste its full output unchanged in the `ctx-report` field.",
  "Give the versions: context-mode, the agent, the OS and arch, and Node.",
  "Write numbered repro steps that start from a fresh project (`mktemp -d`) and the agent's own install command.",
  "Give the exact command and its exact output in a fenced code block.",
  "Say what you expected and what happened instead.",
  "Name the source file and line when you found the cause.",
  "Replace every secret with `<masked>` and the home folder with `~` before you send."
]);
var ISSUE_URL_MAX = 8e3;
var ISSUE_FORM_HEADINGS = Object.freeze([
  "Summary",
  "ctx-report",
  "What happened",
  "Hook errors",
  "Journal rows",
  "Agent config",
  "Expected",
  "Steps",
  "Environment"
]);
var DOCTOR_ENV_NAMES = Object.freeze([
  "CODEX_HOME",
  "CLAUDE_CONFIG_DIR",
  "CLAUDE_PLUGIN_ROOT",
  "COPILOT_HOME",
  "KIRO_HOME",
  "OPENCODE_CONFIG_DIR",
  "PI_CODING_AGENT_DIR",
  "XDG_CONFIG_HOME",
  "SHELL"
]);
var DOCTOR_PATH_TOOLS = Object.freeze(["node", "git", "sh"]);
var DOCTOR_SECRET_WORDS = Object.freeze(["token", "secret", "password", "apikey", "api_key", "authorization", "bearer"]);
var NATIVE_INSTALL = Object.freeze({
  "claude-code": ["claude plugin marketplace add mksglu/context-mode", "claude plugin install context-mode@context-mode"],
  codex: ["codex plugin marketplace add mksglu/context-mode", "codex plugin add context-mode@context-mode"],
  gemini: ["gemini extensions install https://github.com/mksglu/context-mode"],
  qwen: ["qwen extensions install https://github.com/mksglu/context-mode:context-mode"],
  opencode: ["opencode plugin add context-mode"],
  pi: ["pi install npm:context-mode"],
  omp: ["omp plugin install context-mode"],
  // ADR-0026 decision 4: OMP native install
  "copilot-cli": ["npm i -g context-mode", "context-mode setup --agents copilot-cli"],
  vscode: ["npm i -g context-mode", "context-mode setup --agents vscode"],
  kiro: ["npm i -g context-mode", "context-mode setup --agents kiro"],
  zcode: ["zcode plugins marketplace add mksglu/context-mode", "zcode plugins install context-mode@context-mode"]
});
var ISSUE_FORM_URL = `https://github.com/${ISSUE_REPO_SLUG}/issues/new?template=${ISSUE_FORM_FILE}`;

// src/adapters/claude-code.ts
var TOOL_NAME_PREFIX = "mcp__plugin_context-mode_context-mode__";
var SHELL_TOOL_NAMES = Object.freeze(["Bash", "PowerShell"]);
var POWERSHELL_TOOL = "PowerShell";
var SHELL_CANONICAL = "Bash";
var CLAUDE_SHAPE_EVENTS = ["SessionStart", "UserPromptSubmit", "PreToolUse", "PostToolUse"];
var FAILURE_EVENT = "PostToolUseFailure";
var MCP_PREFIX = "mcp__";
var MCP_SEP = "__";
var CLAUDE_SOURCES = { startup: "startup", resume: "resume", clear: "clear", compact: "compact" };
function canonicalName(name, ownPrefix) {
  if (name.startsWith(ownPrefix)) return name.slice(ownPrefix.length);
  if (!name.startsWith(MCP_PREFIX)) return name;
  const rest = name.slice(MCP_PREFIX.length);
  const sep4 = rest.indexOf(MCP_SEP);
  if (sep4 < 0) return name;
  return "mcp:" + rest.slice(0, sep4) + ":" + rest.slice(sep4 + MCP_SEP.length);
}
function outputOf(resp) {
  if (resp === void 0) return "";
  if (typeof resp === "string") return resp;
  if (Array.isArray(resp)) return blocksOf(resp).text;
  if (typeof resp === "object" && resp !== null) {
    const r2 = resp;
    if (typeof r2.stdout === "string" || typeof r2.stderr === "string") {
      const out2 = typeof r2.stdout === "string" ? r2.stdout : "";
      const err2 = typeof r2.stderr === "string" ? r2.stderr : "";
      return err2 === "" ? out2 : out2 === "" ? err2 : out2 + "\n" + err2;
    }
  }
  if (typeof resp === "object" && resp !== null && !Array.isArray(resp)) {
    const slot = textSlot(resp);
    if (slot !== null) return slot.text;
    const { originalFile, ...seen } = resp;
    if (typeof originalFile === "string") return JSON.stringify(seen);
  }
  return JSON.stringify(resp);
}
function editConfirmation(r2) {
  if (typeof r2.filePath !== "string" || !("originalFile" in r2) || !("structuredPatch" in r2)) return null;
  if (r2.type === "create") return "File created successfully at: " + r2.filePath;
  return "The file " + r2.filePath + " has been updated successfully.";
}
function textSlot(r2) {
  const file = r2.file;
  if (r2.type === "text" && typeof file === "object" && file !== null && typeof file.content === "string") {
    return { text: file.content, put: (o, output) => ({ ...o, file: readFile(o.file, output) }) };
  }
  if (isGrepContent(r2)) return { text: r2.content, put: (o, output) => ({ ...o, content: output }) };
  if (Array.isArray(r2.filenames) && r2.filenames.every((f2) => typeof f2 === "string")) {
    return { text: r2.filenames.join("\n"), put: (o, output) => ({ ...o, filenames: output.split("\n") }) };
  }
  if (typeof r2.result === "string") return { text: r2.result, put: (o, output) => ({ ...o, result: output }) };
  return null;
}
function readFile(file, output) {
  const start = typeof file.startLine === "number" ? file.startLine : 1;
  const lines = String(file.content).split("\n");
  const read = typeof file.numLines === "number" ? file.numLines : lines.length;
  const out2 = output.split("\n");
  const run = firstRun(lines, out2);
  if (run === null) return { ...file, content: output, startLine: start + read, numLines: out2.length };
  const kept = out2.slice(0, run.length);
  if (run.length < out2.length) kept.push(out2[out2.length - 1]);
  return { ...file, content: kept.join("\n"), startLine: start + run.at, numLines: kept.length };
}
function firstRun(lines, out2) {
  let best = null;
  for (let i2 = 0; i2 < lines.length; i2++) {
    if (lines[i2] !== out2[0]) continue;
    let n3 = 1;
    while (n3 < out2.length && i2 + n3 < lines.length && lines[i2 + n3] === out2[n3]) n3++;
    if (best === null || n3 > best.length) best = { at: i2, length: n3 };
    if (n3 === out2.length) break;
  }
  return best;
}
function isShellShape(resp) {
  const r2 = resp;
  return typeof r2.stdout === "string" || typeof r2.stderr === "string";
}
function isGrepContent(resp) {
  const r2 = resp;
  return (r2.mode === "content" || r2.mode === "count") && typeof r2.content === "string";
}
function blocksOf(resp) {
  const parts = [];
  let keep = false;
  for (const b2 of resp) {
    const blk = typeof b2 === "object" && b2 !== null ? b2 : {};
    if (blk.type === "text" && typeof blk.text === "string") parts.push(blk.text);
    else keep = true;
  }
  return { text: parts.join("\n"), keep };
}
function readResult(resp) {
  const text2 = outputOf(resp);
  const isError = typeof resp === "object" && resp !== null && resp.is_error === true;
  const info = { isError, bytes: Buffer.byteLength(text2), text: text2 };
  if (typeof resp === "object" && resp !== null && !Array.isArray(resp)) {
    const confirm2 = editConfirmation(resp);
    if (confirm2 !== null) info.bytes = Buffer.byteLength(confirm2);
  }
  if (typeof resp === "object" && resp !== null && !Array.isArray(resp) && isShellShape(resp)) info.shape = resp;
  if (typeof resp === "object" && resp !== null && !Array.isArray(resp) && !isShellShape(resp)) {
    if (textSlot(resp) !== null) info.shape = resp;
    else info.keep = true;
  }
  if (Array.isArray(resp)) {
    info.blocks = true;
    if (blocksOf(resp).keep) info.keep = true;
  }
  if (typeof resp === "object" && resp !== null) {
    const r2 = resp;
    if (typeof r2.persistedOutputPath === "string" && r2.persistedOutputPath !== "" && typeof r2.persistedOutputSize === "number" && r2.persistedOutputSize > info.bytes) {
      info.persistedPath = r2.persistedOutputPath;
    }
  }
  return info;
}
function decodeClaudeShape(raw, agent, ownPrefix, sources2) {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) throw new Error(agent + ": hook payload is not a JSON object");
  const p2 = raw;
  const event = CLAUDE_SHAPE_EVENTS.find((e) => e === p2.hook_event_name);
  if (event === void 0) throw new Error(agent + ": unknown hook event " + String(p2.hook_event_name));
  const ev = { event, agent, sessionId: String(p2.session_id ?? ""), cwd: String(p2.cwd ?? "") };
  if (typeof p2.agent_id === "string") {
    ev.agentId = p2.agent_id;
    if (typeof p2.agent_type === "string") ev.agentType = p2.agent_type;
  }
  if (event === "SessionStart" && typeof p2.source === "string" && sources2[p2.source] !== void 0) ev.source = sources2[p2.source];
  if (event === "UserPromptSubmit" && typeof p2.prompt === "string") ev.prompt = p2.prompt;
  if (event === "PreToolUse" || event === "PostToolUse") {
    const name = String(p2.tool_name ?? "");
    const input = typeof p2.tool_input === "object" && p2.tool_input !== null ? p2.tool_input : {};
    const tool = { name, canonicalName: canonicalName(name, ownPrefix), input };
    if (typeof p2.tool_use_id === "string" && p2.tool_use_id !== "") tool.callId = p2.tool_use_id;
    ev.tool = tool;
  }
  if (event === "PostToolUse") ev.result = readResult(p2.tool_response);
  return ev;
}
function replaceShape(ev, output) {
  const shape = ev.result?.shape;
  if (ev.tool?.canonicalName === "Bash") {
    const { persistedOutputPath: _p, persistedOutputSize: _s, ...host } = shape ?? {};
    return { interrupted: false, ...host, stdout: output, stderr: "" };
  }
  const slot = shape === void 0 ? null : textSlot(shape);
  if (shape !== void 0 && slot !== null) return slot.put(shape, output);
  if (ev.result?.blocks === true) return [{ type: "text", text: output }];
  return output;
}
function encodeClaudeShape(ev, d2, hasReplace2) {
  const out2 = (fields) => ({
    stdout: JSON.stringify({ hookSpecificOutput: { hookEventName: ev.event, ...fields } }),
    exitCode: 0
  });
  switch (d2.kind) {
    case "allow":
      return { stdout: "", exitCode: 0 };
    case "hint":
      return out2({ additionalContext: d2.text });
    case "deny":
      return out2({ permissionDecision: "deny", permissionDecisionReason: d2.rewritten === void 0 ? d2.reason : d2.rewritten + "\n" + d2.reason });
    case "ask":
      return out2({ permissionDecision: "ask", permissionDecisionReason: d2.reason });
    case "replace":
      return hasReplace2 && ev.event === "PostToolUse" ? out2({ updatedToolOutput: replaceShape(ev, d2.output) }) : { stdout: "", exitCode: 0 };
  }
}
var REQUIRED_FIELDS = {
  PreToolUse: ["tool_name"],
  PostToolUse: ["tool_name", "tool_response"]
};
function fnv1a(s) {
  let h = 2166136261;
  for (let i2 = 0; i2 < s.length; i2++) {
    h ^= s.charCodeAt(i2);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(16).padStart(8, "0");
}
function requireFields(raw) {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return;
  const p2 = raw;
  if (p2.hook_event_name === void 0) throw new Error("claude-code: missing required field hook_event_name");
  for (const f2 of REQUIRED_FIELDS[p2.hook_event_name] ?? []) {
    if (p2[f2] === void 0) throw new Error("claude-code: missing required field " + f2);
  }
}
function decode(raw) {
  requireFields(raw);
  const failure = typeof raw === "object" && raw !== null && !Array.isArray(raw) && raw.hook_event_name === FAILURE_EVENT;
  const payload = failure ? { ...raw, hook_event_name: "PostToolUse" } : raw;
  const ev = decodeClaudeShape(payload, "claude-code", TOOL_NAME_PREFIX, CLAUDE_SOURCES);
  if (failure) {
    const error = raw.error;
    const text2 = typeof error === "string" ? error : error === void 0 ? "" : JSON.stringify(error);
    ev.result = { isError: true, bytes: Buffer.byteLength(text2), text: text2, keep: true };
  }
  if (ev.tool !== void 0 && ev.tool.name === POWERSHELL_TOOL) ev.tool.canonicalName = SHELL_CANONICAL;
  if (ev.cwd === "") ev.cwd = process.env.CLAUDE_PROJECT_DIR || process.cwd();
  if (ev.event === "PostToolUse" && ev.tool !== void 0 && ev.tool.callId === void 0) {
    const cmd = typeof ev.tool.input.command === "string" ? ev.tool.input.command : JSON.stringify(ev.tool.input);
    ev.tool.callId = "h" + fnv1a(ev.tool.name + "\0" + cmd + "\0" + String(ev.turn ?? 0));
  }
  return ev;
}
function encode(ev, d2, _extra) {
  return encodeClaudeShape(ev, d2, true);
}

// src/adapters/codex.ts
var TOOL_NAME_PREFIX2 = "mcp__context_mode__";
var CODEX_SOURCES = { startup: "startup", resume: "resume", clear: "clear", compact: "compact", fork: "resume" };
var STOP_EVENT = "Stop";
var EMPTY = { stdout: "", exitCode: 0 };
function decode2(raw) {
  if (typeof raw === "object" && raw !== null && !Array.isArray(raw) && raw.hook_event_name === STOP_EVENT) {
    const p2 = raw;
    return { event: STOP_EVENT, agent: "codex", sessionId: String(p2.session_id ?? ""), cwd: String(p2.cwd ?? "") };
  }
  return decodeClaudeShape(raw, "codex", TOOL_NAME_PREFIX2, CODEX_SOURCES);
}
function encode2(ev, d2, _extra) {
  if (ev.event === STOP_EVENT) return EMPTY;
  return encodeClaudeShape(ev, d2, false);
}

// src/adapters/gemini.ts
var TOOL_NAME_PREFIX3 = "mcp_context-mode_";
var GEMINI_EVENTS = {
  SessionStart: "SessionStart",
  BeforeAgent: "UserPromptSubmit",
  BeforeTool: "PreToolUse",
  AfterTool: "PostToolUse",
  PreCompress: "PreCompact"
};
var GEMINI_SOURCES = { startup: "startup", resume: "resume", clear: "clear" };
var HINT_EVENTS = ["SessionStart", "UserPromptSubmit", "PostToolUse"];
var DENY_EVENTS = ["UserPromptSubmit", "PreToolUse"];
var EMPTY2 = { stdout: "", exitCode: 0 };
var GEMINI_REPLACE_LEAD = "the tool ran and succeeded; context-mode indexed its full output, and this is the part that answers the call:\n";
function own(p2, key) {
  return Object.hasOwn(p2, key) ? p2[key] : void 0;
}
var NATIVE_TO_CANONICAL = {
  run_shell_command: "Bash",
  read_file: "Read",
  grep_search: "Grep",
  web_fetch: "WebFetch"
};
function canonicalName2(name, mcp) {
  if (name.startsWith(TOOL_NAME_PREFIX3)) return name.slice(TOOL_NAME_PREFIX3.length);
  if (Object.hasOwn(NATIVE_TO_CANONICAL, name)) return NATIVE_TO_CANONICAL[name];
  if (typeof mcp !== "object" || mcp === null) return name;
  const m2 = mcp;
  const server = own(m2, "server_name");
  const tool = own(m2, "tool_name");
  if (typeof server !== "string" || typeof tool !== "string") return name;
  return "mcp:" + server + ":" + tool;
}
function partsText(llm) {
  if (!Array.isArray(llm) || llm.length === 0) return void 0;
  const out2 = [];
  for (const part of llm) {
    if (typeof part === "string") {
      out2.push(part);
      continue;
    }
    if (typeof part !== "object" || part === null) return void 0;
    const t2 = own(part, "text");
    if (typeof t2 !== "string") return void 0;
    out2.push(t2);
  }
  return out2.join("");
}
function readResult2(resp) {
  const obj = typeof resp === "object" && resp !== null ? resp : void 0;
  const llm = obj === void 0 ? void 0 : own(obj, "llmContent");
  const text2 = resp === void 0 ? "" : typeof resp === "string" ? resp : typeof llm === "string" ? llm : partsText(llm) ?? JSON.stringify(resp);
  const err2 = obj === void 0 ? void 0 : own(obj, "error");
  const info = { isError: err2 !== void 0 && err2 !== null, bytes: Buffer.byteLength(text2), text: text2 };
  if (hasMediaPart(llm)) info.keep = true;
  return info;
}
function hasMediaPart(llm) {
  const parts = Array.isArray(llm) ? llm : [llm];
  return parts.some((p2) => typeof p2 === "object" && p2 !== null && (Object.hasOwn(p2, "inlineData") || Object.hasOwn(p2, "fileData")));
}
var URL_STARTS = ["https://", "http://"];
var URL_TRAIL = `.,;:!?)]}>'"`;
var SPACE = " 	\n\r\f\v";
function words(text2) {
  const out2 = [];
  let cur = "";
  for (const ch of text2) {
    if (SPACE.includes(ch)) {
      if (cur !== "") out2.push(cur);
      cur = "";
    } else cur += ch;
  }
  if (cur !== "") out2.push(cur);
  return out2;
}
function firstUrl(prompt) {
  if (typeof prompt !== "string") return void 0;
  for (const word of words(prompt)) {
    const lower = word.toLowerCase();
    const at = URL_STARTS.map((s) => lower.indexOf(s)).filter((i2) => i2 >= 0).sort((a2, b2) => a2 - b2)[0];
    if (at === void 0) continue;
    let url = word.slice(at);
    while (url.length > 0 && URL_TRAIL.includes(url[url.length - 1])) url = url.slice(0, -1);
    return url;
  }
  return void 0;
}
function nativeInput(name, input) {
  if (name === "web_fetch" && own(input, "url") === void 0) {
    const url = firstUrl(own(input, "prompt"));
    return url === void 0 ? input : { ...input, url };
  }
  if (name === "read_many_files" && own(input, "file_path") === void 0) {
    const inc = own(input, "include");
    const list3 = Array.isArray(inc) ? inc.filter((v) => typeof v === "string") : [];
    return list3.length === 0 ? input : { ...input, file_path: list3.join(" ") };
  }
  return input;
}
function decode3(raw) {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) throw new Error("gemini: hook payload is not a JSON object");
  const p2 = raw;
  const native = own(p2, "hook_event_name");
  const event = typeof native === "string" && Object.hasOwn(GEMINI_EVENTS, native) ? GEMINI_EVENTS[native] : void 0;
  if (event === void 0) throw new Error("gemini: unknown hook event " + String(native));
  const ev = { event, agent: "gemini", sessionId: String(own(p2, "session_id") ?? ""), cwd: String(own(p2, "cwd") ?? "") };
  const source = own(p2, "source");
  if (event === "SessionStart" && typeof source === "string" && Object.hasOwn(GEMINI_SOURCES, source)) ev.source = GEMINI_SOURCES[source];
  const prompt = own(p2, "prompt");
  if (event === "UserPromptSubmit" && typeof prompt === "string") ev.prompt = prompt;
  if (event === "PreToolUse" || event === "PostToolUse") {
    const name = String(own(p2, "tool_name") ?? "");
    const input = own(p2, "tool_input");
    ev.tool = {
      name,
      canonicalName: canonicalName2(name, own(p2, "mcp_context")),
      input: nativeInput(name, typeof input === "object" && input !== null && !Array.isArray(input) ? input : {})
    };
  }
  if (event === "PostToolUse") ev.result = readResult2(own(p2, "tool_response"));
  return ev;
}
function encode3(ev, d2, _extra) {
  switch (d2.kind) {
    case "ask":
    // D-1465-CC-ASK-1: ask rules come from Claude Code settings only; this host runs the call
    case "allow":
      return EMPTY2;
    case "hint":
      if (!HINT_EVENTS.includes(ev.event)) return EMPTY2;
      return { stdout: JSON.stringify({ hookSpecificOutput: { additionalContext: d2.text } }), exitCode: 0 };
    case "deny":
      if (!DENY_EVENTS.includes(ev.event)) return EMPTY2;
      return { stdout: JSON.stringify({ decision: "deny", reason: d2.rewritten === void 0 ? d2.reason : d2.rewritten + "\n" + d2.reason }), exitCode: 0 };
    case "replace":
      if (ev.event !== "PostToolUse") return EMPTY2;
      return { stdout: JSON.stringify({ decision: "deny", reason: GEMINI_REPLACE_LEAD + d2.output }), exitCode: 0 };
  }
}

// src/adapters/qwen.ts
var TOOL_NAME_PREFIX4 = "mcp__context-mode__";
var QWEN_SOURCES = { startup: "startup", resume: "resume", clear: "clear", compact: "compact" };
var NATIVE_TO_CANONICAL2 = {
  run_shell_command: "Bash",
  Shell: "Bash",
  read_file: "Read",
  grep_search: "Grep",
  web_fetch: "WebFetch"
};
var FAILURE_EVENT2 = "PostToolUseFailure";
function decode4(raw) {
  const failure = typeof raw === "object" && raw !== null && !Array.isArray(raw) && raw.hook_event_name === FAILURE_EVENT2;
  const payload = failure ? { ...raw, hook_event_name: "PostToolUse" } : raw;
  const ev = decodeClaudeShape(payload, "qwen", TOOL_NAME_PREFIX4, QWEN_SOURCES);
  if (ev.tool !== void 0 && Object.hasOwn(NATIVE_TO_CANONICAL2, ev.tool.name)) ev.tool.canonicalName = NATIVE_TO_CANONICAL2[ev.tool.name];
  if (failure) {
    const error = raw.error;
    const text2 = typeof error === "string" ? error : error === void 0 ? "" : JSON.stringify(error);
    ev.result = { isError: true, bytes: Buffer.byteLength(text2), text: text2 };
  }
  return ev;
}
function encode4(ev, d2, _extra) {
  return encodeClaudeShape(ev, d2, false);
}

// src/adapters/copilot-cli.ts
var TOOL_NAME_PREFIX5 = "context-mode-";
var NATIVE_EVENTS = {
  sessionStart: { event: "SessionStart", casing: "camel", failure: false },
  userPromptSubmitted: { event: "UserPromptSubmit", casing: "camel", failure: false },
  preToolUse: { event: "PreToolUse", casing: "camel", failure: false },
  postToolUse: { event: "PostToolUse", casing: "camel", failure: false },
  postToolUseFailure: { event: "PostToolUse", casing: "camel", failure: true },
  // D-1583-COPILOT-PRECOMPACT-1 (#1583): preCompact {sessionId, cwd, transcriptPath, trigger, customInstructions} is the
  // host's one compaction event (docs.github.com/en/copilot/reference/hooks-configuration); it sets the pending flag.
  preCompact: { event: "PreCompact", casing: "camel", failure: false },
  SessionStart: { event: "SessionStart", casing: "snake", failure: false },
  UserPromptSubmit: { event: "UserPromptSubmit", casing: "snake", failure: false },
  PreToolUse: { event: "PreToolUse", casing: "snake", failure: false },
  PostToolUse: { event: "PostToolUse", casing: "snake", failure: false },
  PostToolUseFailure: { event: "PostToolUse", casing: "snake", failure: true },
  PreCompact: { event: "PreCompact", casing: "snake", failure: false }
};
var COPILOT_SOURCES = { startup: "startup", resume: "resume", new: "startup" };
var KEYS = {
  camel: { event: "hookEventName", session: "sessionId", tool: "toolName", args: "toolArgs", result: "toolResult" },
  snake: { event: "hook_event_name", session: "session_id", tool: "tool_name", args: "tool_input", result: "tool_result" }
};
var RESULT_SUCCESS = "success";
function isRecord(v) {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}
var SHELL_TOOL_NAMES2 = Object.freeze(["bash", "powershell"]);
var NATIVE_TO_CANONICAL3 = Object.fromEntries(SHELL_TOOL_NAMES2.map((n3) => [n3, "Bash"]));
function canonicalName3(name) {
  if (name.startsWith(TOOL_NAME_PREFIX5)) return name.slice(TOOL_NAME_PREFIX5.length);
  if (Object.hasOwn(NATIVE_TO_CANONICAL3, name)) return NATIVE_TO_CANONICAL3[name];
  return name;
}
var isNum = (v) => typeof v === "number" && Number.isFinite(v);
function viewRange(name, input) {
  const r2 = input.view_range;
  if (name !== "view" || !Array.isArray(r2) || !isNum(r2[0])) return input;
  const out2 = { ...input, offset: r2[0] };
  if (isNum(r2[1]) && r2[1] >= r2[0]) out2.limit = r2[1] - r2[0] + 1;
  return out2;
}
function readArgs(v) {
  if (isRecord(v)) return v;
  if (typeof v !== "string") return {};
  try {
    const parsed = JSON.parse(v);
    return isRecord(parsed) ? parsed : {};
  } catch {
    return {};
  }
}
var RESULT_KEYS = {
  camel: { type: "resultType", text: "textResultForLlm" },
  snake: { type: "result_type", text: "text_result_for_llm" }
};
function readResult3(v, casing, failure, error) {
  const k = RESULT_KEYS[casing];
  const r2 = isRecord(v) ? v : {};
  const text2 = typeof r2[k.text] === "string" ? r2[k.text] : failure && typeof error === "string" ? error : "";
  const isError = failure || typeof r2[k.type] === "string" && r2[k.type] !== RESULT_SUCCESS;
  return { isError, bytes: Buffer.byteLength(text2), text: text2 };
}
var EVENT_BY_KEY = [
  [["toolResult"], "postToolUse"],
  [["toolName", "error"], "postToolUseFailure"],
  [["toolName"], "preToolUse"],
  [["prompt"], "userPromptSubmitted"],
  [["source"], "sessionStart"],
  [["trigger"], "preCompact"]
];
function eventByKey(raw, rows) {
  return rows.find(([keys]) => keys.every((key) => Object.hasOwn(raw, key)))?.[1];
}
function eventName(raw) {
  if (typeof raw.hookEventName === "string") return raw.hookEventName;
  if (raw.hook_event_name !== void 0) return raw.hook_event_name;
  return eventByKey(raw, EVENT_BY_KEY);
}
function decode5(raw) {
  if (!isRecord(raw)) throw new Error("copilot-cli: hook payload is not a JSON object");
  const name = eventName(raw);
  const native = typeof name === "string" ? NATIVE_EVENTS[name] : void 0;
  if (native === void 0) throw new Error("copilot-cli: unknown hook event " + String(name));
  const k = KEYS[native.casing];
  const event = native.event;
  const ev = { event, agent: "copilot-cli", sessionId: String(raw[k.session] ?? ""), cwd: String(raw.cwd ?? "") };
  if (event === "SessionStart" && typeof raw.source === "string" && COPILOT_SOURCES[raw.source] !== void 0) ev.source = COPILOT_SOURCES[raw.source];
  if (event === "UserPromptSubmit" && typeof raw.prompt === "string") ev.prompt = raw.prompt;
  if (event === "PreToolUse" || event === "PostToolUse") {
    const toolName = String(raw[k.tool] ?? "");
    const tool = { name: toolName, canonicalName: canonicalName3(toolName), input: viewRange(toolName, readArgs(raw[k.args])) };
    ev.tool = tool;
  }
  if (event === "PostToolUse") ev.result = readResult3(raw[k.result], native.casing, native.failure, raw.error);
  return ev;
}
var EMPTY3 = { stdout: "", exitCode: 0 };
function encode5(ev, d2, _extra) {
  switch (d2.kind) {
    case "ask":
    // D-1465-CC-ASK-1: ask rules come from Claude Code settings only; this host runs the call
    case "allow":
      return EMPTY3;
    case "hint":
      return ev.event === "PostToolUse" ? EMPTY3 : { stdout: JSON.stringify({ additionalContext: d2.text }), exitCode: 0 };
    case "deny":
      if (ev.event !== "PreToolUse") return EMPTY3;
      return {
        stdout: JSON.stringify({ permissionDecision: "deny", permissionDecisionReason: d2.rewritten === void 0 ? d2.reason : d2.rewritten + "\n" + d2.reason }),
        exitCode: 0
      };
    case "replace":
      if (ev.event !== "PostToolUse") return EMPTY3;
      return { stdout: JSON.stringify({ modifiedResult: { resultType: RESULT_SUCCESS, textResultForLlm: d2.output } }), exitCode: 0 };
  }
}

// src/adapters/vscode.ts
var TOOL_NAME_PREFIX6 = "mcp_context-mode_";
var VSCODE_EVENTS = ["SessionStart", "UserPromptSubmit", "PreToolUse", "PostToolUse", "PreCompact"];
var MCP_PREFIX2 = "mcp_";
var MCP_SEP2 = "_";
var SESSION_START_NEW = "new";
var SHELL_TOOL_NAMES3 = Object.freeze(["run_in_terminal", "runTerminalCommand", "bash", "powershell"]);
var READ_TOOL_NAMES = Object.freeze(["read_file", "view"]);
var WEBFETCH_TOOL_NAMES = Object.freeze(["fetch_webpage", "web_fetch"]);
var NATIVE_TO_CANONICAL4 = Object.fromEntries([
  ...SHELL_TOOL_NAMES3.map((n3) => [n3, "Bash"]),
  ...READ_TOOL_NAMES.map((n3) => [n3, "Read"]),
  ...WEBFETCH_TOOL_NAMES.map((n3) => [n3, "WebFetch"])
]);
function canonicalName4(name) {
  if (name.startsWith(TOOL_NAME_PREFIX6)) return name.slice(TOOL_NAME_PREFIX6.length);
  if (Object.hasOwn(NATIVE_TO_CANONICAL4, name)) return NATIVE_TO_CANONICAL4[name];
  if (!name.startsWith(MCP_PREFIX2)) return name;
  const rest = name.slice(MCP_PREFIX2.length);
  const sep4 = rest.indexOf(MCP_SEP2);
  if (sep4 <= 0 || sep4 === rest.length - 1) return name;
  return "mcp:" + rest.slice(0, sep4) + ":" + rest.slice(sep4 + MCP_SEP2.length);
}
var isNum2 = (v) => typeof v === "number" && Number.isFinite(v);
function policyInput(name, canonical, input) {
  if (canonical === "Read" && READ_TOOL_NAMES.includes(name)) {
    const out2 = { ...input };
    if (name === "read_file") {
      if (typeof input.filePath === "string") out2.file_path = input.filePath;
      if (isNum2(input.startLine)) out2.offset = input.startLine;
      if (isNum2(input.startLine) && isNum2(input.endLine) && input.endLine >= input.startLine) out2.limit = input.endLine - input.startLine + 1;
    } else if (Array.isArray(input.view_range) && isNum2(input.view_range[0])) {
      out2.offset = input.view_range[0];
      const end = input.view_range[1];
      if (isNum2(end) && end >= input.view_range[0]) out2.limit = end - input.view_range[0] + 1;
    }
    return out2;
  }
  if (canonical === "WebFetch" && name === "fetch_webpage" && Array.isArray(input.urls) && typeof input.urls[0] === "string") {
    return { ...input, url: input.urls[0] };
  }
  return input;
}
function readResult4(resp) {
  const text2 = resp === void 0 ? "" : typeof resp === "string" ? resp : JSON.stringify(resp);
  const isError = typeof resp === "object" && resp !== null && resp.is_error === true;
  return { isError, bytes: Buffer.byteLength(text2), text: text2 };
}
var CAMEL_FAILURE = "postToolUseFailure";
var CAMEL_EVENTS = {
  sessionStart: "SessionStart",
  userPromptSubmitted: "UserPromptSubmit",
  preToolUse: "PreToolUse",
  postToolUse: "PostToolUse",
  [CAMEL_FAILURE]: "PostToolUse",
  preCompact: "PreCompact"
};
var EVENT_BY_KEY2 = [
  [["toolResult"], "postToolUse"],
  [["toolName", "error"], CAMEL_FAILURE],
  [["toolName"], "preToolUse"],
  [["prompt"], "userPromptSubmitted"],
  [["source"], "sessionStart"],
  [["trigger"], "preCompact"]
];
var SESSION_SOURCES = { new: "startup", startup: "startup", resume: "resume" };
var RESULT_SUCCESS2 = "success";
function isRecord2(v) {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}
function readArgs2(v) {
  if (isRecord2(v)) return v;
  if (typeof v !== "string") return {};
  try {
    const parsed = JSON.parse(v);
    return isRecord2(parsed) ? parsed : {};
  } catch {
    return {};
  }
}
function readCamelResult(v, failure, error) {
  const r2 = isRecord2(v) ? v : {};
  const text2 = typeof r2.textResultForLlm === "string" ? r2.textResultForLlm : failure && typeof error === "string" ? error : "";
  return { isError: failure || typeof r2.resultType === "string" && r2.resultType !== RESULT_SUCCESS2, bytes: Buffer.byteLength(text2), text: text2 };
}
function decodeCamel(p2, name) {
  const event = typeof name === "string" ? CAMEL_EVENTS[name] ?? VSCODE_EVENTS.find((e) => e === name) : void 0;
  if (event === void 0) throw new Error("vscode: unknown hook event " + String(name));
  const ev = { event, agent: "vscode", sessionId: String(p2.sessionId ?? ""), cwd: String(p2.cwd ?? "") };
  if (event === "SessionStart" && typeof p2.source === "string" && SESSION_SOURCES[p2.source] !== void 0) ev.source = SESSION_SOURCES[p2.source];
  if (event === "UserPromptSubmit" && typeof p2.prompt === "string") ev.prompt = p2.prompt;
  if (event === "PreToolUse" || event === "PostToolUse") {
    const toolName = String(p2.toolName ?? "");
    const canonical = canonicalName4(toolName);
    ev.tool = { name: toolName, canonicalName: canonical, input: policyInput(toolName, canonical, readArgs2(p2.toolArgs)) };
  }
  if (event === "PostToolUse") ev.result = readCamelResult(p2.toolResult, name === CAMEL_FAILURE, p2.error);
  return ev;
}
function decode6(raw) {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) throw new Error("vscode: hook payload is not a JSON object");
  const p2 = raw;
  if (p2.hookEventName !== void 0) return decodeCamel(p2, p2.hookEventName);
  if (p2.hook_event_name === void 0) {
    const byKey = EVENT_BY_KEY2.find(([keys]) => keys.every((key) => Object.hasOwn(p2, key)))?.[1];
    if (byKey === void 0) throw new Error("vscode: missing required field hook_event_name");
    return decodeCamel(p2, byKey);
  }
  const event = VSCODE_EVENTS.find((e) => e === p2.hook_event_name);
  if (event === void 0) throw new Error("vscode: unknown hook event " + String(p2.hook_event_name));
  const ev = { event, agent: "vscode", sessionId: String(p2.session_id ?? ""), cwd: String(p2.cwd ?? "") };
  if (event === "SessionStart" && p2.source === SESSION_START_NEW) ev.source = "startup";
  if (event === "UserPromptSubmit" && typeof p2.prompt === "string") ev.prompt = p2.prompt;
  if (event === "PreToolUse" || event === "PostToolUse") {
    const name = String(p2.tool_name ?? "");
    const input = isRecord2(p2.tool_input) ? p2.tool_input : {};
    const canonical = canonicalName4(name);
    ev.tool = { name, canonicalName: canonical, input: policyInput(name, canonical, input) };
  }
  if (event === "PostToolUse") ev.result = readResult4(p2.tool_response);
  return ev;
}
function encode6(ev, d2, _extra) {
  return encodeClaudeShape(ev, d2, false);
}

// src/adapters/kiro.ts
var TOOL_NAME_PREFIX7 = "mcp_context_mode_";
var LEGACY_TOOL_NAME_PREFIX = "mcp_context-mode_";
var KIRO_EVENTS = {
  SessionStart: "SessionStart",
  agentSpawn: "SessionStart",
  UserPromptSubmit: "UserPromptSubmit",
  PromptSubmit: "UserPromptSubmit",
  userPromptSubmit: "UserPromptSubmit",
  PreToolUse: "PreToolUse",
  preToolUse: "PreToolUse",
  PostToolUse: "PostToolUse",
  postToolUse: "PostToolUse"
};
var PROMPT_FIELD = "prompt";
var PROMPT_ENV = "USER_PROMPT";
var MCP_PREFIX3 = "mcp_";
var SHELL_TOOL_NAMES4 = Object.freeze(["execute_bash", "execute_pwsh", "shell"]);
var NATIVE_TO_CANONICAL5 = Object.fromEntries(SHELL_TOOL_NAMES4.map((n3) => [n3, "Bash"]));
var MCP_SEP3 = "_";
var KIRO_SOURCES = { startup: "startup", resume: "resume", clear: "clear", compact: "compact" };
function canonicalName5(name) {
  if (name.startsWith(TOOL_NAME_PREFIX7)) return name.slice(TOOL_NAME_PREFIX7.length);
  if (name.startsWith(LEGACY_TOOL_NAME_PREFIX)) return name.slice(LEGACY_TOOL_NAME_PREFIX.length);
  if (Object.hasOwn(NATIVE_TO_CANONICAL5, name)) return NATIVE_TO_CANONICAL5[name];
  if (!name.startsWith(MCP_PREFIX3)) return name;
  const rest = name.slice(MCP_PREFIX3.length);
  const sep4 = rest.indexOf(MCP_SEP3);
  if (sep4 <= 0 || sep4 === rest.length - 1) return name;
  return "mcp:" + rest.slice(0, sep4) + ":" + rest.slice(sep4 + MCP_SEP3.length);
}
function readResult5(resp) {
  const text2 = resp === void 0 ? "" : typeof resp === "string" ? resp : JSON.stringify(resp);
  return { isError: false, bytes: Buffer.byteLength(text2), text: text2 };
}
function decode7(raw) {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) throw new Error("kiro: hook payload is not a JSON object");
  const p2 = raw;
  const native = typeof p2.hook_event_name === "string" ? p2.hook_event_name : "";
  const event = Object.prototype.hasOwnProperty.call(KIRO_EVENTS, native) ? KIRO_EVENTS[native] : void 0;
  if (event === void 0) throw new Error("kiro: unknown hook event " + String(p2.hook_event_name));
  const ev = { event, agent: "kiro", sessionId: String(p2.session_id ?? ""), cwd: String(p2.cwd ?? "") };
  if (event === "SessionStart" && typeof p2.source === "string" && KIRO_SOURCES[p2.source] !== void 0) ev.source = KIRO_SOURCES[p2.source];
  if (event === "UserPromptSubmit") {
    const field2 = p2[PROMPT_FIELD];
    const prompt = typeof field2 === "string" ? field2 : process.env[PROMPT_ENV];
    if (prompt !== void 0) ev.prompt = prompt;
  }
  if (event === "PreToolUse" || event === "PostToolUse") {
    const name = String(p2.tool_name ?? "");
    const input = typeof p2.tool_input === "object" && p2.tool_input !== null && !Array.isArray(p2.tool_input) ? p2.tool_input : {};
    ev.tool = { name, canonicalName: canonicalName5(name), input };
  }
  if (event === "PostToolUse") ev.result = readResult5(p2.tool_response);
  return ev;
}
function encode7(ev, d2, _extra) {
  if (ev.event === "UserPromptSubmit") return { stdout: d2.kind === "hint" ? d2.text : "", exitCode: 0 };
  switch (d2.kind) {
    case "ask":
    // D-1465-CC-ASK-1: ask rules come from Claude Code settings only; this host runs the call
    case "allow":
      return { stdout: "", exitCode: 0 };
    case "hint":
      return { stdout: d2.text, exitCode: 0 };
    case "deny":
      return { stdout: "", stderr: d2.rewritten === void 0 ? d2.reason : d2.rewritten + "\n" + d2.reason, exitCode: 2 };
    case "replace":
      return { stdout: "", exitCode: 0 };
  }
}

// src/adapters/zcode.ts
var TOOL_NAME_PREFIX8 = "mcp__context-mode__";
var PLUGIN_TOOL_NAME_PREFIX = "mcp__plugin_context-mode_context-mode__";
var ZCODE_SOURCES = { startup: "startup", resume: "resume", clear: "clear", compact: "compact" };
var TWINS = {
  hook_event_name: "hookEventName",
  session_id: "sessionId",
  tool_name: "toolName",
  tool_input: "toolInput",
  tool_response: "toolResponse",
  tool_use_id: "toolUseId",
  transcript_path: "transcriptPath",
  agent_type: "agentType",
  agent_id: "agentId"
};
var FAILURE_EVENT3 = "PostToolUseFailure";
function decode8(raw) {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) throw new Error("zcode: hook payload is not a JSON object");
  const p2 = { ...raw };
  for (const [snake2, camel] of Object.entries(TWINS)) if (p2[snake2] === void 0) p2[snake2] = p2[camel];
  const failure = p2.hook_event_name === FAILURE_EVENT3;
  if (failure) p2.hook_event_name = "PostToolUse";
  const toolName = typeof p2.tool_name === "string" ? p2.tool_name : "";
  const prefix = toolName.startsWith(PLUGIN_TOOL_NAME_PREFIX) ? PLUGIN_TOOL_NAME_PREFIX : TOOL_NAME_PREFIX8;
  const ev = decodeClaudeShape(p2, "zcode", prefix, ZCODE_SOURCES);
  if (failure) {
    const text2 = typeof p2.error === "string" ? p2.error : p2.error === void 0 ? "" : JSON.stringify(p2.error);
    ev.result = { isError: true, bytes: Buffer.byteLength(text2), text: text2 };
  }
  return ev;
}
function encode8(ev, d2, _extra) {
  return encodeClaudeShape(ev, d2, false);
}

// src/adapters/pi.ts
var TOOL_NAME_PREFIX9 = "";
var PI_EVENTS = {
  session_start: { event: "SessionStart", source: "startup" },
  session_compact: { event: "SessionStart", source: "compact" },
  input: { event: "UserPromptSubmit" },
  tool_call: { event: "PreToolUse" },
  tool_result: { event: "PostToolUse" }
};
var NATIVE_TO_CANONICAL6 = { bash: "Bash", read: "Read", edit: "Edit", write: "Write", skill: "Skill" };
function record(v) {
  return typeof v === "object" && v !== null && !Array.isArray(v) ? v : {};
}
function readResult6(p2) {
  const text2 = p2.content === void 0 ? "" : typeof p2.content === "string" ? p2.content : JSON.stringify(p2.content);
  const info = { isError: p2.isError === true, bytes: Buffer.byteLength(text2), text: text2 };
  if (typeof p2.exitCode === "number") info.exitCode = p2.exitCode;
  if (p2.keep === true) info.keep = true;
  return info;
}
function decodeOmp(raw) {
  const ev = { ...decode9(raw), agent: "omp" };
  if (ev.result !== void 0 && ev.tool?.canonicalName === SHELL_TOOL) {
    const status = ompBashStatus(raw.details);
    if (status !== void 0) ev.result.status = status;
  }
  return ev;
}
function ompBashStatus(details) {
  const d2 = record(details);
  const job = record(d2.async);
  if (job.state === "running" && typeof job.jobId === "string" && job.jobId !== "") {
    return { line: JOB_RUNNING_LINE(job.jobId), seen: ["ackgrounded as " + job.jobId, "ackgrounded as job " + job.jobId] };
  }
  return d2.outputIncomplete === true ? { line: OUTPUT_INCOMPLETE_LINE, seen: [OUTPUT_INCOMPLETE_LINE] } : void 0;
}
function decode9(raw) {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) throw new Error("pi: hook payload is not an object");
  const p2 = raw;
  const native = typeof p2.type === "string" ? p2.type : "";
  const row = Object.prototype.hasOwnProperty.call(PI_EVENTS, native) ? PI_EVENTS[native] : void 0;
  if (row === void 0) throw new Error("pi: unknown hook event " + String(p2.type));
  const ev = { event: row.event, agent: "pi", sessionId: String(p2.sessionId ?? ""), cwd: String(p2.cwd ?? "") };
  if (row.source !== void 0) ev.source = row.source;
  if (row.event === "UserPromptSubmit" && typeof p2.message === "string") ev.prompt = p2.message;
  if (row.event === "PreToolUse" || row.event === "PostToolUse") {
    const name = String(p2.toolName ?? "");
    ev.tool = { name, canonicalName: Object.hasOwn(NATIVE_TO_CANONICAL6, name) ? NATIVE_TO_CANONICAL6[name] : name, input: record(p2.input) };
    if (typeof p2.toolCallId === "string") ev.tool.callId = p2.toolCallId;
    if (typeof p2.parentToolCallId === "string" && p2.parentToolCallId !== "") ev.tool.parentCallId = p2.parentToolCallId;
  }
  if (row.event === "PostToolUse") ev.result = readResult6(p2);
  if (p2.ctxTools === false) ev.ctxTools = false;
  if (typeof p2.turn === "number") ev.turn = p2.turn;
  return ev;
}
function stdoutFor(ev, d2) {
  switch (d2?.kind) {
    case "hint":
      return { stdout: ev.event === "SessionStart" ? d2.text : "", exitCode: 0 };
    case "deny":
      if (ev.event !== "PreToolUse") return { stdout: "", exitCode: 0 };
      return { stdout: d2.rewritten === void 0 ? d2.reason : d2.rewritten + "\n" + d2.reason, exitCode: 2 };
    case "replace":
      return { stdout: ev.event === "PostToolUse" ? d2.output : "", exitCode: 0 };
  }
  return { stdout: "", exitCode: 0 };
}
function encode9(ev, d2, _extra) {
  const out2 = stdoutFor(ev, d2);
  if (d2?.kind === "allow" || d2?.kind === "ask") return out2;
  return { stdout: out2.stdout, exitCode: out2.exitCode, role: PI_ROLE, content: out2.stdout, timestamp: Date.now() };
}
function checkPermission(out2) {
  return out2.exitCode === 2 ? { block: true, reason: out2.stdout } : void 0;
}

// src/adapters/opencode.ts
var TOOL_NAME_PREFIX10 = "";
var OWN_WIRE_PREFIX = SERVER_KEY + "_";
var OPENCODE_EVENTS = {
  context: "SessionStart",
  prompt: "UserPromptSubmit",
  "execute.before": "PreToolUse",
  "execute.after": "PostToolUse",
  compaction: "PreCompact",
  "step-finish": "Usage"
};
var SHELL_TOOL_NAME = "bash";
var READ_TOOL_NAME = "read";
var SHELL_TOOL_NAMES5 = Object.freeze([SHELL_TOOL_NAME, "shell"]);
var SKILL_TOOL_NAME = "skill";
var NATIVE_TO_CANONICAL7 = { webfetch: "WebFetch", [READ_TOOL_NAME]: "Read", [SKILL_TOOL_NAME]: "Skill", ...Object.fromEntries(SHELL_TOOL_NAMES5.map((n3) => [n3, "Bash"])) };
function toCanonicalTool(name) {
  if (name.startsWith(OWN_WIRE_PREFIX)) return name.slice(OWN_WIRE_PREFIX.length);
  return Object.prototype.hasOwnProperty.call(NATIVE_TO_CANONICAL7, name) ? NATIVE_TO_CANONICAL7[name] : name;
}
function record2(v) {
  return typeof v === "object" && v !== null && !Array.isArray(v) ? v : {};
}
function readResult7(p2) {
  const text2 = p2.output === void 0 ? "" : typeof p2.output === "string" ? p2.output : JSON.stringify(p2.output);
  const info = { isError: p2.isError === true, bytes: Buffer.byteLength(text2), text: text2 };
  if (typeof p2.exitCode === "number") info.exitCode = p2.exitCode;
  return info;
}
function decode10(raw) {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) throw new Error("opencode: hook payload is not an object");
  const p2 = raw;
  const native = typeof p2.type === "string" ? p2.type : "";
  const event = Object.prototype.hasOwnProperty.call(OPENCODE_EVENTS, native) ? OPENCODE_EVENTS[native] : void 0;
  if (event === void 0) throw new Error("opencode: unknown hook event " + String(p2.type));
  const ev = { event, agent: "opencode", sessionId: String(p2.sessionID ?? ""), cwd: String(p2.directory ?? "") };
  if (typeof p2.agentID === "string" && p2.agentID !== "") {
    ev.agentId = p2.agentID;
    ev.agentType = p2.agentID;
  }
  if (Array.isArray(p2.agentTools)) ev.agentTools = p2.agentTools.filter((t2) => typeof t2 === "string");
  if (event === "UserPromptSubmit" && typeof p2.message === "string") ev.prompt = p2.message;
  if (event === "PreToolUse" || event === "PostToolUse") {
    const name = String(p2.tool ?? "");
    ev.tool = { name, canonicalName: toCanonicalTool(name), input: record2(p2.args) };
    if (typeof p2.callID === "string") ev.tool.callId = p2.callID;
  }
  if (event === "PostToolUse") ev.result = readResult7(p2);
  if (typeof p2.turn === "number") ev.turn = p2.turn;
  return ev;
}
function encode10(ev, d2, _extra) {
  switch (d2.kind) {
    case "ask":
    // D-1465-CC-ASK-1: ask rules come from Claude Code settings only; this host runs the call
    case "allow":
      return { stdout: "", exitCode: 0 };
    case "hint":
      return { stdout: ev.event === "SessionStart" ? d2.text : "", exitCode: 0 };
    case "deny":
      if (ev.event !== "PreToolUse") return { stdout: "", exitCode: 0 };
      return { stdout: d2.rewritten === void 0 ? d2.reason : d2.rewritten + "\n" + d2.reason, exitCode: 2 };
    case "replace":
      return { stdout: ev.event === "PostToolUse" ? d2.output : "", exitCode: 0 };
  }
}

// src/adapters/table.ts
var CLAUDE_EVENTS = { SessionStart: "SessionStart", UserPromptSubmit: "UserPromptSubmit", PreToolUse: "PreToolUse", PostToolUse: "PostToolUse" };
var CLAUDE_TOOLS = { shell: ["Bash"], read: ["Read"], grep: ["Grep"], webfetch: ["WebFetch"], edit: ["Write", "Edit", "NotebookEdit"] };
var CLAUDE_CODE_TOOLS = { ...CLAUDE_TOOLS, shell: [...SHELL_TOOL_NAMES] };
var ADAPTERS = Object.freeze([
  {
    id: "claude-code",
    installMode: "marketplace",
    projectSource: "env:CLAUDE_PROJECT_DIR",
    toolNamePrefix: TOOL_NAME_PREFIX,
    nativeTools: CLAUDE_CODE_TOOLS,
    execReadOnlyHint: false,
    eventMap: CLAUDE_EVENTS,
    compactDelivery: "sessionstart",
    compactSummary: "none",
    hookTimeoutMs: HOOK_TIMEOUT_MS,
    denyChannel: "deny-reason",
    hookChannel: { kind: "package", path: "hooks/claude-code.json" },
    skillChannel: { kind: "package", path: "skills" },
    // ADR-0020, D-R33-CC-SKILLS-1: Claude Code always loads <plugin>/skills, shared with gemini and qwen
    decode,
    encode
  },
  {
    id: "codex",
    installMode: "config-mcp",
    projectSource: "arg:--agent+cwd",
    toolNamePrefix: TOOL_NAME_PREFIX2,
    nativeTools: { shell: ["Bash"], edit: ["apply_patch"] },
    execReadOnlyHint: true,
    eventMap: CLAUDE_EVENTS,
    compactDelivery: "sessionstart",
    compactSummary: "none",
    hookTimeoutMs: HOOK_TIMEOUT_MS,
    denyChannel: "deny-reason",
    hookChannel: { kind: "home-file", path: ".codex/hooks.json" },
    skillChannel: { kind: "home-dir", path: ".codex/skills" },
    // ADR-0020
    decode: decode2,
    encode: encode2
  },
  {
    id: "gemini",
    installMode: "extension",
    projectSource: "spawn-cwd",
    toolNamePrefix: TOOL_NAME_PREFIX3,
    // D-HA-GEMINI-NAMES-1: gemini-cli 0.65.0 *_TOOL_NAME constants.
    nativeTools: { shell: ["run_shell_command"], read: ["read_file"], grep: ["grep_search"], webfetch: ["web_fetch"] },
    execReadOnlyHint: false,
    // D-FU-GCH-1: no SessionStart. Claude Code also loads hooks/hooks.json (Gemini's file) and would run a SessionStart
    // entry through /bin/sh, which fails on ${extensionPath}. Gemini's SessionStart only sent the resume hint (compact never
    // arrives there), and GP6 forbids that hint on BeforeAgent, so Gemini goes without it.
    eventMap: { UserPromptSubmit: "BeforeAgent", PreToolUse: "BeforeTool", PostToolUse: "AfterTool", PreCompact: "PreCompress" },
    compactDelivery: "pending-flag",
    compactSummary: "none",
    hookTimeoutMs: HOOK_TIMEOUT_MS,
    denyChannel: "deny-reason",
    hookChannel: { kind: "package", path: "hooks/hooks.json" },
    skillChannel: { kind: "package", path: "skills" },
    // ADR-0020
    decode: decode3,
    encode: encode3
  },
  {
    id: "qwen",
    installMode: "extension",
    projectSource: "spawn-cwd",
    toolNamePrefix: TOOL_NAME_PREFIX4,
    nativeTools: { shell: ["run_shell_command", "Shell"], read: ["read_file"], grep: ["grep_search"], webfetch: ["web_fetch"] },
    execReadOnlyHint: false,
    eventMap: CLAUDE_EVENTS,
    compactDelivery: "sessionstart",
    compactSummary: "none",
    hookTimeoutMs: HOOK_TIMEOUT_MS,
    denyChannel: "deny-reason",
    hookChannel: { kind: "package", path: "hooks/qwen.json" },
    skillChannel: { kind: "package", path: "skills" },
    // ADR-0020, D-HQ-SKILLS-3: qwen loads <extension>/skills, shared with gemini
    decode: decode4,
    encode: encode4
  },
  {
    id: "copilot-cli",
    installMode: "plugin",
    projectSource: "arg:--agent+cwd",
    toolNamePrefix: TOOL_NAME_PREFIX5,
    nativeTools: { shell: [...SHELL_TOOL_NAMES2] },
    execReadOnlyHint: false,
    // D-PWSH-DUMP-1
    // D-1583-COPILOT-PRECOMPACT-1 (#1583): preCompact sets the pending flag, as on vscode (D-M3-A4-1).
    eventMap: { SessionStart: "sessionStart", UserPromptSubmit: "userPromptSubmitted", PreToolUse: "preToolUse", PostToolUse: "postToolUse", PreCompact: "preCompact" },
    compactDelivery: "pending-flag",
    compactSummary: "none",
    hookTimeoutMs: HOOK_TIMEOUT_MS,
    denyChannel: "deny-reason",
    hookChannel: { kind: "home-file", path: ".copilot/hooks/context-mode.json" },
    skillChannel: { kind: "home-dir", path: ".copilot/skills" },
    // ADR-0020
    decode: decode5,
    encode: encode5
  },
  {
    id: "vscode",
    installMode: "mcp-entry",
    projectSource: "arg:workspaceFolder",
    toolNamePrefix: TOOL_NAME_PREFIX6,
    // PreCompact sets the pending flag (ADR-0009 §6, DEVIATIONS D-M3-A4-1).
    nativeTools: { shell: [...SHELL_TOOL_NAMES3], read: [...READ_TOOL_NAMES], webfetch: [...WEBFETCH_TOOL_NAMES] },
    // D-HF-VSCODE-PROJECT-1, D-N7-VSCODE-TOOLS-1
    execReadOnlyHint: false,
    eventMap: { ...CLAUDE_EVENTS, PreCompact: "PreCompact" },
    compactDelivery: "pending-flag",
    compactSummary: "none",
    hookTimeoutMs: HOOK_TIMEOUT_MS,
    denyChannel: "deny-reason",
    hookChannel: { kind: "home-file", path: ".copilot/hooks/context-mode-vscode.json" },
    skillChannel: { kind: "home-dir", path: ".agents/skills" },
    // ADR-0020, D-HQ-COPILOT-NAMES-3: Copilot CLI owns ~/.copilot/skills
    decode: decode6,
    encode: encode6
  },
  {
    id: "kiro",
    installMode: "mcp-entry",
    projectSource: "arg:--agent+cwd",
    toolNamePrefix: TOOL_NAME_PREFIX7,
    nativeTools: { shell: [...SHELL_TOOL_NAMES4] },
    execReadOnlyHint: false,
    // D-HF-KIRO-SHELL-1, D-N7-KIRO-1
    eventMap: { SessionStart: "SessionStart", UserPromptSubmit: "UserPromptSubmit", PreToolUse: "PreToolUse", PostToolUse: "PostToolUse" },
    compactDelivery: "none",
    compactSummary: "none",
    hookTimeoutMs: HOOK_TIMEOUT_MS,
    denyChannel: "hint-only",
    hookChannel: { kind: "home-file", path: ".kiro/hooks/context-mode.json" },
    skillChannel: { kind: "home-dir", path: ".kiro/skills" },
    // ADR-0020
    decode: decode7,
    encode: encode7
  },
  {
    // toolNamePrefix is the documented ZCode name mcp__<server>__<tool> (D-N7-ZCODE-NAMES-1); nativeTools are Claude names.
    id: "zcode",
    installMode: "hooks+mcp",
    projectSource: "spawn-cwd",
    toolNamePrefix: TOOL_NAME_PREFIX8,
    nativeTools: CLAUDE_TOOLS,
    execReadOnlyHint: false,
    eventMap: CLAUDE_EVENTS,
    compactDelivery: "sessionstart",
    compactSummary: "none",
    hookTimeoutMs: HOOK_TIMEOUT_MS,
    denyChannel: "deny-reason",
    hookChannel: { kind: "home-file", path: ".zcode/cli/config.json" },
    skillChannel: { kind: "home-dir", path: ".zcode/skills" },
    // ADR-0020
    decode: decode8,
    encode: encode8
  },
  {
    id: "pi",
    installMode: "in-process",
    projectSource: "pi:ctx.cwd",
    toolNamePrefix: TOOL_NAME_PREFIX9,
    nativeTools: { shell: ["bash", "powershell"], read: ["read"] },
    execReadOnlyHint: false,
    // D-R38-PI-PWSH-1: Pi on Windows names its shell tool "powershell"
    eventMap: { SessionStart: "session_start", UserPromptSubmit: "input", PreToolUse: "tool_call", PostToolUse: "tool_result" },
    compactDelivery: "pi-flag",
    compactSummary: "none",
    hookTimeoutMs: IN_PROCESS_TIMEOUT_MS,
    denyChannel: "deny-reason",
    hookChannel: { kind: "in-process", path: "pi/index.js" },
    skillChannel: { kind: "package", path: "pi/skills" },
    // ADR-0020
    decode: decode9,
    encode: encode9,
    checkPermission
  },
  {
    id: "opencode",
    installMode: "in-process",
    projectSource: "spawn-cwd",
    toolNamePrefix: TOOL_NAME_PREFIX10,
    nativeTools: { shell: [SHELL_TOOL_NAME], read: [READ_TOOL_NAME] },
    execReadOnlyHint: false,
    // D-HF-OPENCODE-SHELL-1, D-R44-OC-READ-1
    // Usage: step-finish cost row (DEVIATIONS D-M5-arch-2).
    eventMap: { SessionStart: "context", UserPromptSubmit: "prompt", PreToolUse: "execute.before", PostToolUse: "execute.after", PreCompact: "compaction", Usage: "step-finish" },
    compactDelivery: "opencode-cache",
    compactSummary: "none",
    hookTimeoutMs: IN_PROCESS_TIMEOUT_MS,
    denyChannel: "deny-reason",
    hookChannel: { kind: "in-process", path: "opencode/plugin.js" },
    skillChannel: { kind: "home-dir", path: ".config/opencode/skills" },
    // ADR-0020
    decode: decode10,
    encode: encode10,
    toCanonicalTool
  },
  {
    // ADR-0026 (D-OMP-ROW-1): OMP runs the Pi extension API in-process, so the row reuses the Pi decode, encode and
    // permission check; tool names stay bare. Only the entry path and the skills folder are its own.
    id: "omp",
    installMode: "in-process",
    projectSource: "pi:ctx.cwd",
    toolNamePrefix: TOOL_NAME_PREFIX9,
    nativeTools: { shell: ["bash", "powershell"], read: ["read"] },
    execReadOnlyHint: false,
    eventMap: { SessionStart: "session_start", UserPromptSubmit: "input", PreToolUse: "tool_call", PostToolUse: "tool_result" },
    compactDelivery: "pi-flag",
    compactSummary: "none",
    hookTimeoutMs: IN_PROCESS_TIMEOUT_MS,
    denyChannel: "deny-reason",
    hookChannel: { kind: "in-process", path: "omp/index.js" },
    skillChannel: { kind: "package", path: "skills" },
    // D-OMP-SKILLS-1
    decode: decodeOmp,
    encode: encode9,
    checkPermission
    // D-OMP-FIRE-1: agent omp in rows
  }
]);
var BY_ID = new Map(ADAPTERS.map((r2) => [r2.id, r2]));
var REPLACE_ROWS = /* @__PURE__ */ new Set(["claude-code", "gemini", "copilot-cli", "pi", "opencode", "omp"]);
function hasReplace(row) {
  return REPLACE_ROWS.has(row.id);
}
function getAdapter(id) {
  return BY_ID.get(id);
}

// src/core/contracts/agents.ts
var AGENT_IDS = ["claude-code", "codex", "gemini", "qwen", "copilot-cli", "vscode", "kiro", "zcode", "pi", "opencode", "omp"];

// src/core/ops/unsupported-host.ts
var SUPPORTED_AGENTS_LINE = `Supported agents: ${AGENT_IDS.join(", ")} (${SUPPORTED_AGENTS_DOCS_URL}).`;
function UNSUPPORTED_HOST_LINE(name) {
  return `${name} is not a supported host today. The MCP server runs here; hooks are not checked. ${SUPPORTED_AGENTS_LINE}`;
}
function UNSUPPORTED_SETUP_LINE(name) {
  return `${name} is not a supported host today. Setup writes nothing for it. ${SUPPORTED_AGENTS_LINE}`;
}
function segmentsOf(dir) {
  let parts = [dir];
  for (const sep4 of V1_PATH_SEPS) parts = parts.flatMap((p2) => p2.split(sep4));
  return parts;
}
function hasRun(parts, run) {
  for (let i2 = 0; i2 + run.length <= parts.length; i2++) if (run.every((seg, k) => parts[i2 + k] === seg)) return true;
  return false;
}
function unsupportedHostOf(sig) {
  if (sig.clientName !== void 0 && sig.clientName !== "") {
    const n3 = sig.clientName.toLowerCase();
    const hit = UNSUPPORTED_HOSTS.find((h) => h.clientNames.includes(n3));
    if (hit !== void 0) return hit;
  }
  for (const dir of [sig.bundleDir, sig.worktree]) {
    if (dir === void 0) continue;
    const parts = segmentsOf(dir);
    const hit = UNSUPPORTED_HOSTS.find((h) => h.pluginPaths.some((p2) => hasRun(parts, p2)));
    if (hit !== void 0) return hit;
  }
  if (sig.clientName !== void 0 && sig.clientName !== "") return void 0;
  const env = sig.env;
  if (env === void 0) return void 0;
  return UNSUPPORTED_HOSTS.find((h) => h.envVars.some((v) => env[v] !== void 0 && env[v] !== ""));
}
function unsupportedHostByName(name) {
  const n3 = name.toLowerCase();
  return UNSUPPORTED_HOSTS.find((h) => h.id === n3 || h.clientNames.includes(n3) || h.binaries.includes(n3));
}

// src/cli/args.ts
var COMMANDS = ["setup", "doctor", "upgrade"];
var ALL_COMMANDS = ["setup", "doctor", "upgrade", "server", "mcp", "hook", "help"];
var AGENT_IDS2 = ADAPTERS.map((a2) => a2.id);
var COMMON = ["--help", "-h", "--json", "--yes", "-y", "--no-input", "--debug", "--quiet", "-q", "--verbose", "--no-color", "--agents"];
var FLAGS = {
  setup: [...COMMON, "--dry-run", "--list", "--remove", "--repair", "--print"],
  doctor: COMMON,
  upgrade: [...COMMON, "--dry-run", "--tag"]
};
var VALUE_FLAGS = /* @__PURE__ */ new Set(["--agents", "--tag", "--print"]);
var TAG_RE = /^[a-z0-9][a-z0-9.+-]*$/i;
var UsageError = class extends Error {
};
function badAgent(name) {
  const h = unsupportedHostByName(name);
  if (h !== void 0) return new UsageError(UNSUPPORTED_SETUP_LINE(h.name));
  return new UsageError(`unknown agent "${name}".${suggest(name, AGENT_IDS2)} ${SUPPORTED_AGENTS_LINE} Run context-mode setup --list.`);
}
function distance(a2, b2) {
  const row = Array.from({ length: b2.length + 1 }, (_2, i2) => i2);
  for (let i2 = 1; i2 <= a2.length; i2++) {
    let prev = row[0]++;
    for (let j2 = 1; j2 <= b2.length; j2++) {
      const cur = row[j2];
      row[j2] = Math.min(row[j2] + 1, row[j2 - 1] + 1, prev + (a2[i2 - 1] === b2[j2 - 1] ? 0 : 1));
      prev = cur;
    }
  }
  return row[b2.length];
}
function suggest(word, candidates) {
  let best = "";
  let bestD = Infinity;
  for (const c3 of candidates) {
    const d2 = distance(word, c3);
    if (d2 < bestD) {
      best = c3;
      bestD = d2;
    }
  }
  return bestD <= Math.max(2, Math.floor(word.length / 3)) ? ` Did you mean "${best}"?` : "";
}
function parseFlags(cmd, argv) {
  const f2 = { help: false, json: false, yes: false, noInput: false, dryRun: false, debug: false, quiet: false, verbose: false, noColor: false, list: false, remove: false, repair: false };
  for (let i2 = 0; i2 < argv.length; i2++) {
    const raw = argv[i2];
    const eq = raw.startsWith("--") ? raw.indexOf("=") : -1;
    const name = eq > 0 ? raw.slice(0, eq) : raw;
    if (!FLAGS[cmd].includes(name)) {
      const kind = name.startsWith("-") ? "option" : "argument";
      throw new UsageError(`unknown ${kind} "${name}" for context-mode ${cmd}.${name.startsWith("-") ? suggest(name, FLAGS[cmd]) : ""}`);
    }
    let value;
    if (VALUE_FLAGS.has(name)) {
      value = eq > 0 ? raw.slice(eq + 1) : argv[++i2];
      if (value === void 0 || value === "" || value.startsWith("-")) throw new UsageError(`${name} needs a value.`);
    } else if (eq > 0) throw new UsageError(`${name} takes no value.`);
    switch (name) {
      case "--help":
      case "-h":
        f2.help = true;
        break;
      case "--json":
        f2.json = true;
        break;
      case "--yes":
      case "-y":
        f2.yes = true;
        break;
      case "--no-input":
        f2.noInput = true;
        break;
      case "--dry-run":
        f2.dryRun = true;
        break;
      case "--debug":
        f2.debug = true;
        break;
      case "--quiet":
      case "-q":
        f2.quiet = true;
        break;
      case "--verbose":
        f2.verbose = true;
        break;
      case "--no-color":
        f2.noColor = true;
        break;
      case "--list":
        f2.list = true;
        break;
      case "--remove":
        f2.remove = true;
        break;
      case "--repair":
        f2.repair = true;
        break;
      case "--tag":
        if (!TAG_RE.test(value)) throw new UsageError(`--tag "${value}" is not an npm dist-tag or version.`);
        f2.tag = value;
        break;
      case "--print":
        if (!AGENT_IDS2.includes(value)) throw badAgent(value);
        f2.print = value;
        break;
      case "--agents": {
        const ids = value.split(",").map((s) => s.trim()).filter(Boolean);
        if (ids.length === 0) throw new UsageError(`--agents names no agent. ${SUPPORTED_AGENTS_LINE}`);
        for (const id of ids) {
          if (!AGENT_IDS2.includes(id)) throw badAgent(id);
        }
        f2.agents = [...new Set(ids)];
        break;
      }
    }
  }
  if (f2.list && f2.remove) throw new UsageError("--list and --remove cannot be used together.");
  if (f2.print) {
    const mixed = [["--remove", f2.remove], ["--list", f2.list], ["--dry-run", f2.dryRun], ["--repair", f2.repair], ["--agents", !!f2.agents]].find(([, on]) => on);
    if (mixed) throw new UsageError(`--print cannot be used with ${mixed[0]}.`);
  }
  return f2;
}
var EXIT_CODES = `Exit codes:
  0    success
  1    a check or step failed
  2    usage error (unknown command, option or agent; an answer is needed but there is no TTY)
  130  stopped with Ctrl-C (the agent in progress is rolled back)
`;
var HELP_MAIN = `Usage: context-mode <command> [options]

Commands:
  setup                       Find your agents, show the plan, apply it, verify each agent
  doctor                      Check every agent; changes nothing
  upgrade                     Install the newest context-mode from npm, then repair each agent
  server [--agent <id>]       Run the MCP server on stdio (alias: mcp)
  hook --agent <id>           Run one hook call: JSON on stdin, answer on stdout
  hook <platform> <event>     Old form of hook; still works, run context-mode setup to update it

Options:
  -h, --help                  Show this help (context-mode <command> --help for a command)
  -v, --version               Show the version

${EXIT_CODES}
Examples:
  context-mode setup
  context-mode doctor --agents codex
  context-mode server --agent codex
`;
var COMMON_HELP = `  --agents <ids>     Only these agents, comma-separated (ids: context-mode setup --list)
  -y, --yes          Do not ask; apply
  --no-input         Never prompt; exit 2 if an answer is needed
  --json             Write only JSON to stdout
  -q, --quiet        Results only; no progress lines
  --verbose          Show every check
  --debug            Print the full debug report on failure
  --no-color         No colour (also NO_COLOR, TERM=dumb, or no TTY)
  -h, --help         Show this help
`;
var HELP = {
  setup: `Usage: context-mode setup [options]

Find your agents, show the plan, apply it, then verify each agent (MCP handshake, one hook call).
A failed agent is rolled back byte for byte. Instruction files (CLAUDE.md, AGENTS.md, ...) are never touched.

Options:
  --list             Print every supported agent and its support level; change nothing
  --dry-run          Show the plan; change nothing
  --remove           Undo every setup run: put each touched file back
  --repair           Apply again and verify (upgrade runs this)
  --print <id>       Print the manual step for one agent, paths filled in; change nothing
${COMMON_HELP}
${EXIT_CODES}
Examples:
  context-mode setup
  context-mode setup --yes --agents codex,claude-code
  context-mode setup --dry-run --json
  context-mode setup --print codex
`,
  doctor: `Usage: context-mode doctor [options]

Check each agent: config entry, old context-mode entries, MCP handshake, one hook call. Changes nothing.
On a TTY, a failed agent gets one question: fix now (runs context-mode setup for that agent).

Options:
${COMMON_HELP}
${EXIT_CODES}
Examples:
  context-mode doctor
  context-mode doctor --agents codex --json
  context-mode doctor --no-input
`,
  upgrade: `Usage: context-mode upgrade [options]

Run npm i -g context-mode@<tag>, then the new version runs context-mode setup --repair.

Options:
  --tag <tag>        npm dist-tag or version to install (default: the dist-tag of this version)
  --dry-run          Print the commands; run nothing
${COMMON_HELP}
${EXIT_CODES}
Examples:
  context-mode upgrade
  context-mode upgrade --tag next --yes
  context-mode upgrade --dry-run
`
};

// src/cli/commands.ts
import { spawnSync as spawnSync6 } from "node:child_process";
import { createHash as createHash4 } from "node:crypto";
import { existsSync as existsSync20, mkdirSync as mkdirSync6, writeFileSync as writeFileSync4 } from "node:fs";
import os from "node:os";
import path16 from "node:path";

// node_modules/@clack/prompts/dist/index.mjs
var dist_exports = {};
__export(dist_exports, {
  CANCEL_SYMBOL: () => CANCEL_SYMBOL,
  MULTISELECT_INSTRUCTIONS: () => MULTISELECT_INSTRUCTIONS,
  SELECT_INSTRUCTIONS: () => SELECT_INSTRUCTIONS,
  S_BAR: () => S_BAR,
  S_BAR_END: () => S_BAR_END,
  S_BAR_END_RIGHT: () => S_BAR_END_RIGHT,
  S_BAR_H: () => S_BAR_H,
  S_BAR_START: () => S_BAR_START,
  S_BAR_START_RIGHT: () => S_BAR_START_RIGHT,
  S_CHECKBOX_ACTIVE: () => S_CHECKBOX_ACTIVE,
  S_CHECKBOX_INACTIVE: () => S_CHECKBOX_INACTIVE,
  S_CHECKBOX_SELECTED: () => S_CHECKBOX_SELECTED,
  S_CONNECT_LEFT: () => S_CONNECT_LEFT,
  S_CORNER_BOTTOM_LEFT: () => S_CORNER_BOTTOM_LEFT,
  S_CORNER_BOTTOM_RIGHT: () => S_CORNER_BOTTOM_RIGHT,
  S_CORNER_TOP_LEFT: () => S_CORNER_TOP_LEFT,
  S_CORNER_TOP_RIGHT: () => S_CORNER_TOP_RIGHT,
  S_ERROR: () => S_ERROR,
  S_INFO: () => S_INFO,
  S_PASSWORD_MASK: () => S_PASSWORD_MASK,
  S_RADIO_ACTIVE: () => S_RADIO_ACTIVE,
  S_RADIO_INACTIVE: () => S_RADIO_INACTIVE,
  S_STEP_ACTIVE: () => S_STEP_ACTIVE,
  S_STEP_CANCEL: () => S_STEP_CANCEL,
  S_STEP_ERROR: () => S_STEP_ERROR,
  S_STEP_SUBMIT: () => S_STEP_SUBMIT,
  S_SUCCESS: () => S_SUCCESS,
  S_WARN: () => S_WARN,
  autocomplete: () => autocomplete,
  autocompleteMultiselect: () => autocompleteMultiselect,
  box: () => box,
  cancel: () => cancel,
  confirm: () => confirm,
  date: () => date,
  formatInstructionFooter: () => formatInstructionFooter,
  group: () => group,
  groupMultiselect: () => groupMultiselect,
  intro: () => intro,
  isCI: () => isCI,
  isCancel: () => isCancel,
  isTTY: () => isTTY,
  limitOptions: () => limitOptions,
  log: () => log,
  multiline: () => multiline,
  multiselect: () => multiselect,
  note: () => note,
  outro: () => outro,
  password: () => password,
  path: () => path,
  progress: () => progress,
  select: () => select,
  selectKey: () => selectKey,
  settings: () => settings,
  spinner: () => spinner,
  stream: () => stream,
  symbol: () => symbol,
  symbolBar: () => symbolBar,
  taskLog: () => taskLog,
  tasks: () => tasks,
  text: () => text,
  unicode: () => unicode,
  unicodeOr: () => unicodeOr,
  updateSettings: () => updateSettings
});

// node_modules/@clack/core/dist/index.mjs
import { styleText } from "node:util";
import { stdout, stdin } from "node:process";
import * as f$2 from "node:readline";
import f__default from "node:readline";

// node_modules/fast-string-truncated-width/dist/utils.js
var getCodePointsLength = /* @__PURE__ */ (() => {
  const SURROGATE_PAIR_RE = /[\uD800-\uDBFF][\uDC00-\uDFFF]/g;
  return (input) => {
    let surrogatePairsNr = 0;
    SURROGATE_PAIR_RE.lastIndex = 0;
    while (SURROGATE_PAIR_RE.test(input)) {
      surrogatePairsNr += 1;
    }
    return input.length - surrogatePairsNr;
  };
})();
var isFullWidth = (x2) => {
  return x2 === 12288 || x2 >= 65281 && x2 <= 65376 || x2 >= 65504 && x2 <= 65510;
};
var isWideNotCJKTNotEmoji = (x2) => {
  return x2 === 8987 || x2 === 9001 || x2 >= 12272 && x2 <= 12287 || x2 >= 12289 && x2 <= 12350 || x2 >= 12441 && x2 <= 12543 || x2 >= 12549 && x2 <= 12591 || x2 >= 12593 && x2 <= 12686 || x2 >= 12688 && x2 <= 12771 || x2 >= 12783 && x2 <= 12830 || x2 >= 12832 && x2 <= 12871 || x2 >= 12880 && x2 <= 19903 || x2 >= 65040 && x2 <= 65049 || x2 >= 65072 && x2 <= 65106 || x2 >= 65108 && x2 <= 65126 || x2 >= 65128 && x2 <= 65131 || x2 >= 127488 && x2 <= 127490 || x2 >= 127504 && x2 <= 127547 || x2 >= 127552 && x2 <= 127560 || x2 >= 131072 && x2 <= 196605 || x2 >= 196608 && x2 <= 262141;
};

// node_modules/fast-string-truncated-width/dist/index.js
var ANSI_RE = /[\u001b\u009b][[()#;?]*(?:[0-9]{1,4}(?:;[0-9]{0,4})*)?[0-9A-ORZcf-nqry=><]|\u001b\]8;[^;]*;.*?(?:\u0007|\u001b\u005c)/y;
var CONTROL_RE = /[\x00-\x08\x0A-\x1F\x7F-\x9F]{1,1000}/y;
var CJKT_WIDE_RE = /(?:(?![\uFF61-\uFF9F\uFF00-\uFFEF])[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\p{Script=Tangut}]){1,1000}/yu;
var TAB_RE = /\t{1,1000}/y;
var EMOJI_RE = new RegExp("[\\u{1F1E6}-\\u{1F1FF}]{2}|\\u{1F3F4}[\\u{E0061}-\\u{E007A}]{2}[\\u{E0030}-\\u{E0039}\\u{E0061}-\\u{E007A}]{1,3}\\u{E007F}|(?:\\p{Emoji}\\uFE0F\\u20E3?|\\p{Emoji_Modifier_Base}\\p{Emoji_Modifier}?|\\p{Emoji_Presentation})(?:\\u200D(?:\\p{Emoji_Modifier_Base}\\p{Emoji_Modifier}?|\\p{Emoji_Presentation}|\\p{Emoji}\\uFE0F\\u20E3?))*", "yu");
var LATIN_RE = /(?:[\x20-\x7E\xA0-\xFF](?!\uFE0F)){1,1000}/y;
var MODIFIER_RE = new RegExp("\\p{M}+", "gu");
var NO_TRUNCATION = { limit: Infinity, ellipsis: "" };
var getStringTruncatedWidth = (input, truncationOptions = {}, widthOptions = {}) => {
  const LIMIT = truncationOptions.limit ?? Infinity;
  const ELLIPSIS = truncationOptions.ellipsis ?? "";
  const ELLIPSIS_WIDTH = truncationOptions?.ellipsisWidth ?? (ELLIPSIS ? getStringTruncatedWidth(ELLIPSIS, NO_TRUNCATION, widthOptions).width : 0);
  const ANSI_WIDTH = 0;
  const CONTROL_WIDTH = widthOptions.controlWidth ?? 0;
  const TAB_WIDTH = widthOptions.tabWidth ?? 8;
  const EMOJI_WIDTH = widthOptions.emojiWidth ?? 2;
  const FULL_WIDTH_WIDTH = 2;
  const REGULAR_WIDTH = widthOptions.regularWidth ?? 1;
  const WIDE_WIDTH = widthOptions.wideWidth ?? FULL_WIDTH_WIDTH;
  const PARSE_BLOCKS = [
    [LATIN_RE, REGULAR_WIDTH],
    [ANSI_RE, ANSI_WIDTH],
    [CONTROL_RE, CONTROL_WIDTH],
    [TAB_RE, TAB_WIDTH],
    [EMOJI_RE, EMOJI_WIDTH],
    [CJKT_WIDE_RE, WIDE_WIDTH]
  ];
  let indexPrev = 0;
  let index = 0;
  let length = input.length;
  let lengthExtra = 0;
  let truncationEnabled = false;
  let truncationIndex = length;
  let truncationLimit = Math.max(0, LIMIT - ELLIPSIS_WIDTH);
  let unmatchedStart = 0;
  let unmatchedEnd = 0;
  let width = 0;
  let widthExtra = 0;
  outer: while (true) {
    if (unmatchedEnd > unmatchedStart || index >= length && index > indexPrev) {
      const unmatched = input.slice(unmatchedStart, unmatchedEnd) || input.slice(indexPrev, index);
      lengthExtra = 0;
      for (const char of unmatched.replaceAll(MODIFIER_RE, "")) {
        const codePoint = char.codePointAt(0) || 0;
        if (isFullWidth(codePoint)) {
          widthExtra = FULL_WIDTH_WIDTH;
        } else if (isWideNotCJKTNotEmoji(codePoint)) {
          widthExtra = WIDE_WIDTH;
        } else {
          widthExtra = REGULAR_WIDTH;
        }
        if (width + widthExtra > truncationLimit) {
          truncationIndex = Math.min(truncationIndex, Math.max(unmatchedStart, indexPrev) + lengthExtra);
        }
        if (width + widthExtra > LIMIT) {
          truncationEnabled = true;
          break outer;
        }
        lengthExtra += char.length;
        width += widthExtra;
      }
      unmatchedStart = unmatchedEnd = 0;
    }
    if (index >= length) {
      break outer;
    }
    for (let i2 = 0, l2 = PARSE_BLOCKS.length; i2 < l2; i2++) {
      const [BLOCK_RE, BLOCK_WIDTH] = PARSE_BLOCKS[i2];
      BLOCK_RE.lastIndex = index;
      if (BLOCK_RE.test(input)) {
        lengthExtra = BLOCK_RE === CJKT_WIDE_RE ? getCodePointsLength(input.slice(index, BLOCK_RE.lastIndex)) : BLOCK_RE === EMOJI_RE ? 1 : BLOCK_RE.lastIndex - index;
        widthExtra = lengthExtra * BLOCK_WIDTH;
        if (width + widthExtra > truncationLimit) {
          truncationIndex = Math.min(truncationIndex, index + Math.floor((truncationLimit - width) / BLOCK_WIDTH));
        }
        if (width + widthExtra > LIMIT) {
          truncationEnabled = true;
          break outer;
        }
        width += widthExtra;
        unmatchedStart = indexPrev;
        unmatchedEnd = index;
        index = indexPrev = BLOCK_RE.lastIndex;
        continue outer;
      }
    }
    index += 1;
  }
  return {
    width: truncationEnabled ? truncationLimit : width,
    index: truncationEnabled ? truncationIndex : length,
    truncated: truncationEnabled,
    ellipsed: truncationEnabled && LIMIT >= ELLIPSIS_WIDTH
  };
};
var dist_default = getStringTruncatedWidth;

// node_modules/fast-string-width/dist/index.js
var NO_TRUNCATION2 = {
  limit: Infinity,
  ellipsis: "",
  ellipsisWidth: 0
};
var fastStringWidth = (input, options = {}) => {
  return dist_default(input, NO_TRUNCATION2, options).width;
};
var dist_default2 = fastStringWidth;

// node_modules/fast-wrap-ansi/lib/main.js
var ESC = "\x1B";
var CSI = "\x9B";
var END_CODE = 39;
var ANSI_ESCAPE_BELL = "\x07";
var ANSI_CSI = "[";
var ANSI_OSC = "]";
var ANSI_SGR_TERMINATOR = "m";
var ANSI_ESCAPE_LINK = `${ANSI_OSC}8;;`;
var GROUP_REGEX = new RegExp(`(?:\\${ANSI_CSI}(?<code>\\d+)m|\\${ANSI_ESCAPE_LINK}(?<uri>[^${ANSI_ESCAPE_BELL}]*)${ANSI_ESCAPE_BELL})`, "y");
var ESC_REGEX = new RegExp(`[${ESC}${CSI}
]`, "g");
var getClosingCode = (openingCode) => {
  if (openingCode >= 30 && openingCode <= 37)
    return 39;
  if (openingCode >= 90 && openingCode <= 97)
    return 39;
  if (openingCode >= 40 && openingCode <= 47)
    return 49;
  if (openingCode >= 100 && openingCode <= 107)
    return 49;
  if (openingCode === 1 || openingCode === 2)
    return 22;
  if (openingCode === 3)
    return 23;
  if (openingCode === 4)
    return 24;
  if (openingCode === 7)
    return 27;
  if (openingCode === 8)
    return 28;
  if (openingCode === 9)
    return 29;
  if (openingCode === 0)
    return 0;
  return void 0;
};
var wrapAnsiCode = (code) => `${ESC}${ANSI_CSI}${code}${ANSI_SGR_TERMINATOR}`;
var wrapAnsiHyperlink = (url) => `${ESC}${ANSI_ESCAPE_LINK}${url}${ANSI_ESCAPE_BELL}`;
var hasSegmenter = typeof Intl !== "undefined" && typeof Intl.Segmenter === "function";
var segmenter = hasSegmenter ? new Intl.Segmenter() : void 0;
var NON_ASCII_REGEX = new RegExp("\\P{ASCII}", "u");
var wrapWord = (rows, word, columns) => {
  const characters = (segmenter && NON_ASCII_REGEX.test(word) ? Array.from(segmenter.segment(word), (segment) => segment.segment) : word)[Symbol.iterator]();
  let isInsideEscape = false;
  let isInsideLinkEscape = false;
  let lastRow = rows.at(-1);
  let visible = lastRow === void 0 ? 0 : dist_default2(lastRow);
  let currentCharacter = characters.next();
  let nextCharacter = characters.next();
  let rawCharacterIndex = 0;
  while (!currentCharacter.done) {
    const character = currentCharacter.value;
    const characterLength = dist_default2(character);
    if (visible + characterLength <= columns) {
      rows[rows.length - 1] += character;
    } else {
      rows.push(character);
      visible = 0;
    }
    if (character === ESC || character === CSI) {
      isInsideEscape = true;
      isInsideLinkEscape = word.startsWith(ANSI_ESCAPE_LINK, rawCharacterIndex + 1);
    }
    if (isInsideEscape) {
      if (isInsideLinkEscape) {
        if (character === ANSI_ESCAPE_BELL) {
          isInsideEscape = false;
          isInsideLinkEscape = false;
        }
      } else if (character[0] === ANSI_SGR_TERMINATOR) {
        isInsideEscape = false;
      }
    } else {
      visible += characterLength;
      if (visible === columns && !nextCharacter.done) {
        rows.push("");
        visible = 0;
      }
    }
    currentCharacter = nextCharacter;
    nextCharacter = characters.next();
    rawCharacterIndex += character.length;
  }
  lastRow = rows.at(-1);
  if (!visible && lastRow !== void 0 && lastRow.length && rows.length > 1) {
    rows[rows.length - 2] += rows.pop();
  }
};
var NON_PRINTABLE_ASCII_REGEX = /[^\x20-\x7E]/;
var stringVisibleTrimSpacesRight = (string) => {
  if (!NON_PRINTABLE_ASCII_REGEX.test(string)) {
    let end = string.length;
    while (end && string.charCodeAt(end - 1) === 32) {
      end--;
    }
    return end === string.length ? string : string.slice(0, end);
  }
  const words2 = string.split(" ");
  let last2 = words2.length;
  while (last2) {
    if (dist_default2(words2[last2 - 1])) {
      break;
    }
    last2--;
  }
  if (last2 === words2.length) {
    return string;
  }
  return words2.slice(0, last2).join(" ") + words2.slice(last2).join("");
};
var exec = (string, columns, options = {}) => {
  if (options.trim !== false && string.trim() === "") {
    return "";
  }
  let returnValue = "";
  let escapeCode;
  let escapeUrl;
  const words2 = string.split(" ");
  let rows = [""];
  let rowLength = 0;
  for (let index = 0; index < words2.length; index++) {
    const word = words2[index];
    if (options.trim !== false) {
      const row = rows.at(-1) ?? "";
      const trimmed = row.trimStart();
      if (row.length !== trimmed.length) {
        rows[rows.length - 1] = trimmed;
        rowLength = dist_default2(trimmed);
      }
    }
    if (index !== 0) {
      if (rowLength >= columns && (options.wordWrap === false || options.trim === false)) {
        rows.push("");
        rowLength = 0;
      }
      if (rowLength || options.trim === false) {
        rows[rows.length - 1] += " ";
        rowLength++;
      }
    }
    const wordLength = dist_default2(word);
    if (options.hard && wordLength > columns) {
      const remainingColumns = columns - rowLength;
      const breaksStartingThisLine = 1 + Math.floor((wordLength - remainingColumns - 1) / columns);
      const breaksStartingNextLine = Math.floor((wordLength - 1) / columns);
      if (breaksStartingNextLine < breaksStartingThisLine) {
        rows.push("");
      }
      wrapWord(rows, word, columns);
      rowLength = dist_default2(rows.at(-1) ?? "");
      continue;
    }
    if (rowLength + wordLength > columns && rowLength && wordLength) {
      if (options.wordWrap === false && rowLength < columns) {
        wrapWord(rows, word, columns);
        rowLength = dist_default2(rows.at(-1) ?? "");
        continue;
      }
      rows.push("");
      rowLength = 0;
    }
    if (rowLength + wordLength > columns && options.wordWrap === false) {
      wrapWord(rows, word, columns);
      rowLength = dist_default2(rows.at(-1) ?? "");
      continue;
    }
    rows[rows.length - 1] += word;
    rowLength += wordLength;
  }
  if (options.trim !== false) {
    rows = rows.map((row) => stringVisibleTrimSpacesRight(row));
  }
  const preString = rows.join("\n");
  const length = preString.length;
  const close = () => {
    if (escapeUrl) {
      returnValue += wrapAnsiHyperlink("");
    }
    const closingCode = escapeCode ? getClosingCode(escapeCode) : void 0;
    if (escapeCode && closingCode) {
      returnValue += wrapAnsiCode(closingCode);
    }
  };
  const reopen = () => {
    if (escapeCode && getClosingCode(escapeCode)) {
      returnValue += wrapAnsiCode(escapeCode);
    }
    if (escapeUrl) {
      returnValue += wrapAnsiHyperlink(escapeUrl);
    }
  };
  let i2 = 0;
  while (i2 < length) {
    ESC_REGEX.lastIndex = i2;
    const special = ESC_REGEX.exec(preString);
    if (special === null) {
      returnValue += preString.slice(i2);
      break;
    }
    const index = special.index;
    if (index > i2) {
      returnValue += preString.slice(i2, index);
      if (preString[index] === "\n") {
        close();
      }
    }
    const character = preString[index];
    returnValue += character;
    if (character === "\n") {
      if (preString[index + 1] === "\n") {
        close();
      } else {
        reopen();
      }
      i2 = index + 1;
      continue;
    }
    let end = index;
    GROUP_REGEX.lastIndex = index + 1;
    const groupsResult = GROUP_REGEX.exec(preString);
    if (groupsResult) {
      const groups = groupsResult.groups;
      if (groups?.code !== void 0) {
        const code = Number.parseFloat(groups.code);
        escapeCode = code === END_CODE ? void 0 : code;
      } else if (groups?.uri !== void 0) {
        escapeUrl = groups.uri.length === 0 ? void 0 : groups.uri;
      }
      returnValue += groupsResult[0];
      end += groupsResult[0].length;
    }
    if (preString[end + 1] === "\n") {
      close();
    }
    i2 = end + 1;
  }
  return returnValue;
};
var CRLF_OR_LF = /\r?\n/;
function wrapAnsi(string, columns, options) {
  return String(string).normalize().split(CRLF_OR_LF).map((line) => exec(line, columns, options)).join("\n");
}

// node_modules/sisteransi/dist/index.js
var ESC2 = "\x1B";
var CSI2 = `${ESC2}[`;
var cursor = {
  to(x2, y) {
    if (y === void 0)
      return `${CSI2}${x2 + 1}G`;
    return `${CSI2}${y + 1};${x2 + 1}H`;
  },
  move(x2, y) {
    let ret = "";
    if (x2 < 0)
      ret += `${CSI2}${-x2}D`;
    else if (x2 > 0)
      ret += `${CSI2}${x2}C`;
    if (y < 0)
      ret += `${CSI2}${-y}A`;
    else if (y > 0)
      ret += `${CSI2}${y}B`;
    return ret;
  },
  up: (count = 1) => count === 0 ? "" : `${CSI2}${count}A`,
  down: (count = 1) => count === 0 ? "" : `${CSI2}${count}B`,
  forward: (count = 1) => count === 0 ? "" : `${CSI2}${count}C`,
  backward: (count = 1) => count === 0 ? "" : `${CSI2}${count}D`,
  nextLine: (count = 1) => `${CSI2}E`.repeat(count),
  prevLine: (count = 1) => `${CSI2}F`.repeat(count),
  left: `${CSI2}G`,
  hide: `${CSI2}?25l`,
  show: `${CSI2}?25h`,
  save: `${ESC2}7`,
  restore: `${ESC2}8`
};
var erase = {
  screen: `${CSI2}2J`,
  up: (count = 1) => `${CSI2}1J`.repeat(count),
  down: (count = 1) => `${CSI2}J`.repeat(count),
  line: `${CSI2}2K`,
  lineEnd: `${CSI2}K`,
  lineStart: `${CSI2}1K`,
  lines(count) {
    let clear2 = "";
    for (let i2 = 0; i2 < count; i2++)
      clear2 += this.line + (i2 < count - 1 ? cursor.up() : "");
    if (count)
      clear2 += cursor.left;
    return clear2;
  }
};
var clear = {
  screen: `${ESC2}c`
};

// node_modules/@clack/core/dist/index.mjs
import { ReadStream } from "node:tty";
function findCursor(o, s, l2) {
  if (!l2.some((r2) => !r2.disabled))
    return o;
  const t2 = o + s, n3 = Math.max(l2.length - 1, 0), e = t2 < 0 ? n3 : t2 > n3 ? 0 : t2;
  return l2[e]?.disabled ? findCursor(e, s < 0 ? -1 : 1, l2) : e;
}
function findTextCursor(o, s, l2, i2) {
  const t2 = i2.split(`
`);
  let n3 = 0, e = o;
  for (const r2 of t2) {
    if (e <= r2.length)
      break;
    e -= r2.length + 1, n3++;
  }
  for (n3 = Math.max(0, Math.min(t2.length - 1, n3 + l2)), e = Math.min(e, t2[n3].length) + s; e < 0 && n3 > 0; )
    n3--, e += t2[n3].length + 1;
  for (; e > t2[n3].length && n3 < t2.length - 1; )
    e -= t2[n3].length + 1, n3++;
  e = Math.max(0, Math.min(t2[n3].length, e));
  let h = 0;
  for (let r2 = 0; r2 < n3; r2++)
    h += t2[r2].length + 1;
  return h + e;
}
function diffLines(e, t2) {
  if (e === t2) return;
  const i2 = e.split(`
`), s = t2.split(`
`), r2 = Math.max(i2.length, s.length), f2 = [];
  for (let n3 = 0; n3 < r2; n3++)
    i2[n3] !== s[n3] && f2.push(n3);
  return {
    lines: f2,
    numLinesBefore: i2.length,
    numLinesAfter: s.length,
    numLines: r2
  };
}
function isInsideSurrogate(e, t2) {
  return (e.codePointAt(t2 - 1) ?? 0) > 65535;
}
var a$1 = ["up", "down", "left", "right", "space", "enter", "cancel"];
var t = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December"
];
var settings = {
  actions: new Set(a$1),
  aliases: /* @__PURE__ */ new Map([
    // vim support
    ["k", "up"],
    ["j", "down"],
    ["h", "left"],
    ["l", "right"],
    ["", "cancel"],
    // opinionated defaults!
    ["escape", "cancel"]
  ]),
  messages: {
    cancel: "Canceled",
    error: "Something went wrong"
  },
  withGuide: true,
  accessible: void 0,
  date: {
    monthNames: [...t],
    messages: {
      required: "Please enter a valid date",
      invalidMonth: "There are only 12 months in a year",
      invalidDay: (n3, e) => `There are only ${n3} days in ${e}`,
      afterMin: (n3) => `Date must be on or after ${n3.toISOString().slice(0, 10)}`,
      beforeMax: (n3) => `Date must be on or before ${n3.toISOString().slice(0, 10)}`
    }
  }
};
function updateSettings(n3) {
  if (n3.aliases !== void 0) {
    const e = n3.aliases;
    for (const s in e) {
      if (!Object.hasOwn(e, s)) continue;
      const i2 = e[s];
      i2 === void 0 || !settings.actions.has(i2) || settings.aliases.has(s) || settings.aliases.set(s, i2);
    }
  }
  if (n3.messages !== void 0) {
    const e = n3.messages;
    e.cancel !== void 0 && (settings.messages.cancel = e.cancel), e.error !== void 0 && (settings.messages.error = e.error);
  }
  if (n3.withGuide !== void 0 && (settings.withGuide = n3.withGuide !== false), n3.accessible !== void 0 && (settings.accessible = n3.accessible === true), n3.date !== void 0) {
    const e = n3.date;
    e.monthNames !== void 0 && (settings.date.monthNames = [...e.monthNames]), e.messages !== void 0 && (e.messages.required !== void 0 && (settings.date.messages.required = e.messages.required), e.messages.invalidMonth !== void 0 && (settings.date.messages.invalidMonth = e.messages.invalidMonth), e.messages.invalidDay !== void 0 && (settings.date.messages.invalidDay = e.messages.invalidDay), e.messages.afterMin !== void 0 && (settings.date.messages.afterMin = e.messages.afterMin), e.messages.beforeMax !== void 0 && (settings.date.messages.beforeMax = e.messages.beforeMax));
  }
}
function isAccessible(n3) {
  if (n3 !== void 0) return n3;
  if (settings.accessible !== void 0) return settings.accessible;
  const e = process.env.ACCESSIBLE;
  return e !== void 0 && e !== "" && e !== "0" && e !== "false";
}
function isActionKey(n3, e) {
  if (typeof n3 == "string")
    return settings.aliases.get(n3) === e;
  for (const s of n3)
    if (s !== void 0 && isActionKey(s, e))
      return true;
  return false;
}
var R = globalThis.process.platform.startsWith("win");
var CANCEL_SYMBOL = Symbol("clack:cancel");
function isCancel(e) {
  return e === CANCEL_SYMBOL;
}
function setRawMode(e, r2) {
  const o = e;
  o.isTTY && o.setRawMode(r2);
}
function block({
  input: e = stdin,
  output: r2 = stdout,
  overwrite: o = true,
  hideCursor: n3 = true
} = {}) {
  const s = f$2.createInterface({
    input: e,
    output: r2,
    prompt: "",
    tabSize: 1
  });
  f$2.emitKeypressEvents(e, s), e instanceof ReadStream && e.isTTY && e.setRawMode(true);
  const t2 = (l2, { name: i2, sequence: p2 }) => {
    const w2 = String(l2);
    if (isActionKey([w2, i2, p2], "cancel")) {
      n3 && r2.write(cursor.show), process.exit(0);
      return;
    }
    if (!o) return;
    const c3 = i2 === "return" ? 0 : -1, a2 = i2 === "return" ? -1 : 0;
    f$2.moveCursor(r2, c3, a2, () => {
      f$2.clearLine(r2, 1, () => {
        e.once("keypress", t2);
      });
    });
  };
  return n3 && r2.write(cursor.hide), e.once("keypress", t2), () => {
    e.off("keypress", t2), n3 && r2.write(cursor.show), e instanceof ReadStream && e.isTTY && !R && e.setRawMode(false), s.terminal = false, s.close();
  };
}
var getColumns = (e) => "columns" in e && typeof e.columns == "number" ? e.columns : 80;
var getRows = (e) => "rows" in e && typeof e.rows == "number" ? e.rows : 20;
function wrapTextWithPrefix(e, r2, o, n3 = o, s = o, t2) {
  const l2 = getColumns(e ?? stdout), i2 = dist_default2(o);
  return wrapAnsi(r2, l2 - i2, {
    hard: true,
    trim: false
  }).split(`
`).map((c3, a2, g2) => {
    const m2 = t2 ? t2(c3, a2) : c3;
    return a2 === 0 ? `${n3}${m2}` : a2 === g2.length - 1 ? `${s}${m2}` : `${o}${m2}`;
  }).join(`
`);
}
function runValidation(e, a2) {
  if ("~standard" in e) {
    const n3 = e["~standard"].validate(a2);
    return n3 instanceof Promise ? n3.then((r2) => r2.issues?.at(0)?.message) : n3.issues?.at(0)?.message;
  }
  return e(a2);
}
var E = class {
  input;
  output;
  _abortSignal;
  rl;
  opts;
  _render;
  _track = false;
  _prevFrame = "";
  _subscribers = /* @__PURE__ */ new Map();
  _cursor = 0;
  state = "initial";
  error = "";
  value;
  userInput = "";
  /**
   * Whether accessible (static, screen-reader friendly) output is enabled for
   * this prompt, resolved from the `accessible` option, the global setting,
   * and the `ACCESSIBLE` env var.
   */
  get accessible() {
    return isAccessible(this.opts.accessible);
  }
  constructor(t2, e = true) {
    const { input: i2 = stdin, output: s = stdout, render: r2, signal: n3, ...o } = t2;
    this.opts = o, this.onKeypress = this.onKeypress.bind(this), this.onInputEnd = this.onInputEnd.bind(this), this.close = this.close.bind(this), this.render = this.render.bind(this), this._render = r2.bind(this), this._track = e, this._abortSignal = n3, this.input = i2, this.output = s;
  }
  /**
   * Unsubscribe all listeners
   */
  unsubscribe() {
    this._subscribers.clear();
  }
  /**
   * Set a subscriber with opts
   * @param event - The event name
   */
  setSubscriber(t2, e) {
    const i2 = this._subscribers.get(t2) ?? [];
    i2.push(e), this._subscribers.set(t2, i2);
  }
  /**
   * Subscribe to an event
   * @param event - The event name
   * @param cb - The callback
   */
  on(t2, e) {
    this.setSubscriber(t2, { cb: e });
  }
  /**
   * Subscribe to an event once
   * @param event - The event name
   * @param cb - The callback
   */
  once(t2, e) {
    this.setSubscriber(t2, { cb: e, once: true });
  }
  /**
   * Emit an event with data
   * @param event - The event name
   * @param data - The data to pass to the callback
   */
  emit(t2, ...e) {
    const i2 = this._subscribers.get(t2) ?? [], s = [];
    for (const r2 of i2)
      r2.cb(...e), r2.once && s.push(() => i2.splice(i2.indexOf(r2), 1));
    for (const r2 of s)
      r2();
  }
  prompt() {
    return new Promise((t2) => {
      if (this._abortSignal) {
        if (this._abortSignal.aborted)
          return this.state = "cancel", this.close(), t2(CANCEL_SYMBOL);
        this._abortSignal.addEventListener("abort", this.#t, { once: true });
      }
      this.rl = f__default.createInterface({
        input: this.input,
        tabSize: 2,
        prompt: "",
        escapeCodeTimeout: 50,
        terminal: true
      }), this.rl.prompt(), this.opts.initialUserInput !== void 0 && this._setUserInput(this.opts.initialUserInput, true), this.input.on("keypress", this.onKeypress), setRawMode(this.input, true), this.output.on("resize", this.render), this.render(), this.once("submit", () => {
        this.output.write(cursor.show), this.output.off("resize", this.render), setRawMode(this.input, false), t2(this.value);
      }), this.once("cancel", () => {
        this.output.write(cursor.show), this.output.off("resize", this.render), setRawMode(this.input, false), t2(CANCEL_SYMBOL);
      }), this.input.readableEnded ? this.onInputEnd() : this.input.once("end", this.onInputEnd);
    });
  }
  onInputEnd() {
    this.state === "submit" || this.state === "cancel" || (this.state = "cancel", this.emit("finalize"), this.render(), this.close());
  }
  _isActionKey(t2, e) {
    return t2 === "	";
  }
  _shouldSubmit(t2, e) {
    return true;
  }
  _setValue(t2) {
    this.value = t2, this.emit("value", this.value);
  }
  _setUserInput(t2, e) {
    this.userInput = t2 ?? "", this.emit("userInput", this.userInput), e && this._track && this.rl && (this.rl.write(this.userInput), this._cursor = this.rl.cursor);
  }
  _clearUserInput() {
    this.rl?.write(null, { ctrl: true, name: "u" }), this._setUserInput("");
  }
  async onKeypress(t2, e) {
    if (this.state !== "validating") {
      if (this._track && e.name !== "return" && (e.name && this._isActionKey(t2, e) && this.rl?.write(null, { ctrl: true, name: "h" }), this._cursor = this.rl?.cursor ?? 0, this._setUserInput(this.rl?.line)), this.state === "error" && (this.state = "active"), e?.name && (!this._track && settings.aliases.has(e.name) && this.emit("cursor", settings.aliases.get(e.name)), settings.actions.has(e.name) && this.emit("cursor", e.name)), t2 && (t2.toLowerCase() === "y" || t2.toLowerCase() === "n") && this.emit("confirm", t2.toLowerCase() === "y"), this.emit("key", t2, e), e?.name === "return" && this._shouldSubmit(t2, e)) {
        if (this.opts.validate) {
          let i2;
          try {
            const s = runValidation(this.opts.validate, this.value);
            s instanceof Promise ? (this.state = "validating", this.render(), i2 = await s) : i2 = s;
          } catch (s) {
            i2 = s instanceof Error ? s : String(s) || "Validation failed";
          }
          i2 && (this.error = i2 instanceof Error ? i2.message : i2, this.state = "error", this.rl?.write(this.userInput));
        }
        this.state !== "error" && (this.state = "submit");
      }
      isActionKey([t2, e?.name, e?.sequence], "cancel") && (this.state = "cancel"), (this.state === "submit" || this.state === "cancel") && this.emit("finalize"), this.render(), (this.state === "submit" || this.state === "cancel") && this.close();
    }
  }
  #t = () => {
    this.state = "cancel", this.emit("finalize"), this.render(), this.close();
  };
  close() {
    this._abortSignal?.removeEventListener("abort", this.#t), this.input.unpipe(), this.input.removeListener("keypress", this.onKeypress), this.input.removeListener("end", this.onInputEnd), this.output.write(`
`), setRawMode(this.input, false), this.rl?.close(), this.rl = void 0, this.emit(`${this.state}`, this.value), this.unsubscribe();
  }
  restoreCursor() {
    const t2 = wrapAnsi(this._prevFrame, getColumns(this.output), { hard: true, trim: false }).split(`
`).length - 1;
    this.output.write(cursor.move(-999, t2 * -1));
  }
  render() {
    const t2 = wrapAnsi(this._render(this) ?? "", getColumns(this.output), {
      hard: true,
      trim: false
    });
    if (t2 !== this._prevFrame) {
      if (this.state === "initial")
        this.output.write(cursor.hide);
      else {
        const e = diffLines(this._prevFrame, t2), i2 = getRows(this.output);
        if (this.restoreCursor(), e) {
          const s = Math.max(0, e.numLinesAfter - i2), r2 = Math.max(0, e.numLinesBefore - i2);
          let n3 = e.lines.find((o) => o >= s);
          if (n3 === void 0) {
            this._prevFrame = t2;
            return;
          }
          if (e.lines.length === 1) {
            this.output.write(cursor.move(0, n3 - r2)), this.output.write(erase.lines(1));
            const o = t2.split(`
`);
            this.output.write(o[n3]), this._prevFrame = t2, this.output.write(cursor.move(0, o.length - n3 - 1));
            return;
          } else if (e.lines.length > 1) {
            if (s < r2)
              n3 = s;
            else {
              const p2 = n3 - r2;
              p2 > 0 && this.output.write(cursor.move(0, p2));
            }
            this.output.write(erase.down());
            const m2 = t2.split(`
`).slice(n3);
            this.output.write(m2.join(`
`)), this._prevFrame = t2;
            return;
          }
        }
        this.output.write(erase.down());
      }
      this.output.write(t2), this.state === "initial" && (this.state = "active"), this._prevFrame = t2;
    }
  }
};
function m(l2, e) {
  if (l2 === void 0 || e.length === 0)
    return 0;
  const i2 = e.findIndex((s) => s.value === l2);
  return i2 !== -1 ? i2 : 0;
}
function g(l2, e) {
  return (e.label ?? String(e.value)).toLowerCase().includes(l2.toLowerCase());
}
function V(l2, e) {
  if (e)
    return l2 ? e : e[0];
}
var T$1 = class T extends E {
  filteredOptions;
  multiple;
  isNavigating = false;
  selectedValues = [];
  focusedValue;
  #e = 0;
  #s = "";
  #t;
  #i;
  #n;
  #l;
  get cursor() {
    return this.#e;
  }
  get userInputWithCursor() {
    if (!this.userInput)
      return styleText(["inverse", "hidden"], "_");
    if (this._cursor >= this.userInput.length)
      return `${this.userInput}\u2588`;
    const e = this._cursor + (isInsideSurrogate(this.userInput, this._cursor + 1) ? 2 : 1), t2 = this.userInput.slice(0, this._cursor), i2 = this.userInput.slice(this._cursor, e), s = this.userInput.slice(e);
    return `${t2}${styleText("inverse", i2)}${s}`;
  }
  get options() {
    return typeof this.#i == "function" ? this.#i() : this.#i;
  }
  constructor(e) {
    super(e), this.#i = e.options, this.#n = e.placeholder, this.#l = e.completeOnTab === true;
    const t2 = this.options;
    this.filteredOptions = [...t2], this.multiple = e.multiple === true, this.#t = typeof e.options == "function" ? e.filter : e.filter ?? g;
    let i2;
    if (e.initialValue && Array.isArray(e.initialValue) && (this.multiple ? i2 = e.initialValue : i2 = e.initialValue.slice(0, 1)), i2)
      for (const n3 of i2) {
        const u4 = t2.findIndex((o) => o.value === n3);
        u4 !== -1 && (this.multiple || !t2[u4]?.disabled) && (this.toggleSelected(n3), this.#e = u4);
      }
    this.#e = findCursor(this.#e, 0, this.filteredOptions);
    const s = this.filteredOptions[this.#e];
    this.focusedValue = s?.disabled ? void 0 : s?.value, !this.multiple && this.selectedValues.length === 0 && this.focusedValue !== void 0 && (this.selectedValues = [this.focusedValue]), this.on("key", (n3, u4) => this.#u(n3, u4)), this.on("userInput", (n3) => this.#o(n3));
  }
  _isActionKey(e, t2) {
    return e === "	" || this.multiple && this.isNavigating && t2.name === "space" && e !== void 0 && e !== "";
  }
  #u(e, t2) {
    const i2 = t2.name === "up", s = t2.name === "down", n3 = t2.name === "return", u4 = this.userInput === "" || this.userInput === "	", o = this.#n, h = this.options, c3 = o !== void 0 && o !== "" && h.some(
      (r2) => !r2.disabled && (this.#t ? this.#t(o, r2) : true)
    );
    if (t2.name === "tab" && u4 && c3) {
      this.userInput === "	" && this._clearUserInput(), this._setUserInput(o, true), this.isNavigating = false;
      return;
    }
    if (t2.name === "tab" && this.#l && !this.multiple && this.focusedValue !== void 0) {
      const r2 = String(this.focusedValue);
      this._clearUserInput(), this._setUserInput(r2, true), this.isNavigating = false;
      return;
    }
    i2 || s ? (this.#e = findCursor(this.#e, i2 ? -1 : 1, this.filteredOptions), this.focusedValue = this.filteredOptions[this.#e]?.value, this.multiple || (this.selectedValues = [this.focusedValue]), this.isNavigating = true) : n3 ? this.value = V(this.multiple, this.selectedValues) : this.multiple ? this.focusedValue !== void 0 && (t2.name === "tab" || this.isNavigating && t2.name === "space") ? this.toggleSelected(this.focusedValue) : this.isNavigating = false : (this.focusedValue && (this.selectedValues = [this.focusedValue]), this.isNavigating = false);
  }
  deselectAll() {
    this.selectedValues = [];
  }
  toggleSelected(e) {
    this.filteredOptions.length !== 0 && (this.multiple ? this.selectedValues.includes(e) ? this.selectedValues = this.selectedValues.filter((t2) => t2 !== e) : this.selectedValues = [...this.selectedValues, e] : this.selectedValues = [e]);
  }
  #o(e) {
    if (e !== this.#s) {
      this.#s = e;
      const t2 = this.options;
      e && this.#t ? this.filteredOptions = t2.filter((n3) => this.#t?.(e, n3)) : this.filteredOptions = [...t2];
      const i2 = m(this.focusedValue, this.filteredOptions);
      this.#e = findCursor(i2, 0, this.filteredOptions);
      const s = this.filteredOptions[this.#e];
      s && !s.disabled ? this.focusedValue = s.value : this.focusedValue = void 0, this.multiple || (this.focusedValue !== void 0 ? this.toggleSelected(this.focusedValue) : this.deselectAll());
    }
  }
};
var r = class extends E {
  get cursor() {
    return this.value ? 0 : 1;
  }
  get _value() {
    return this.cursor === 0;
  }
  constructor(t2) {
    super(t2, false), this.value = !!t2.initialValue, this.on("userInput", () => {
      this.value = this._value;
    }), this.on("confirm", (i2) => {
      this.output.write(cursor.move(0, -1)), this.value = i2, this.state = "submit", this.close();
    }), this.on("cursor", () => {
      this.value = !this.value;
    });
  }
};
var _ = {
  Y: { type: "year", len: 4 },
  M: { type: "month", len: 2 },
  D: { type: "day", len: 2 }
};
function M(r2) {
  return [...r2].map((t2) => _[t2]);
}
function P(r2) {
  const i2 = new Intl.DateTimeFormat(r2, {
    year: "numeric",
    month: "2-digit",
    day: "2-digit"
  }).formatToParts(new Date(2e3, 0, 15)), s = [];
  let n3 = "/";
  for (const e of i2)
    e.type === "literal" ? n3 = e.value.trim() || e.value : (e.type === "year" || e.type === "month" || e.type === "day") && s.push({ type: e.type, len: e.type === "year" ? 4 : 2 });
  return { segments: s, separator: n3 };
}
function p(r2) {
  return Number.parseInt((r2 || "0").replace(/_/g, "0"), 10) || 0;
}
function f$1(r2) {
  return {
    year: p(r2.year),
    month: p(r2.month),
    day: p(r2.day)
  };
}
function c$1(r2, t2) {
  return new Date(r2 || 2001, t2 || 1, 0).getDate();
}
function b(r2) {
  const { year: t2, month: i2, day: s } = f$1(r2);
  if (!t2 || t2 < 0 || t2 > 9999 || !i2 || i2 < 1 || i2 > 12 || !s || s < 1) return;
  const n3 = new Date(Date.UTC(t2, i2 - 1, s));
  if (!(n3.getUTCFullYear() !== t2 || n3.getUTCMonth() !== i2 - 1 || n3.getUTCDate() !== s))
    return { year: t2, month: i2, day: s };
}
function C(r2) {
  const t2 = b(r2);
  return t2 ? new Date(Date.UTC(t2.year, t2.month - 1, t2.day)) : void 0;
}
function T2(r2, t2, i2, s) {
  const n3 = i2 ? {
    year: i2.getUTCFullYear(),
    month: i2.getUTCMonth() + 1,
    day: i2.getUTCDate()
  } : null, e = s ? {
    year: s.getUTCFullYear(),
    month: s.getUTCMonth() + 1,
    day: s.getUTCDate()
  } : null;
  return r2 === "year" ? { min: n3?.year ?? 1, max: e?.year ?? 9999 } : r2 === "month" ? {
    min: n3 && t2.year === n3.year ? n3.month : 1,
    max: e && t2.year === e.year ? e.month : 12
  } : {
    min: n3 && t2.year === n3.year && t2.month === n3.month ? n3.day : 1,
    max: e && t2.year === e.year && t2.month === e.month ? e.day : c$1(t2.year, t2.month)
  };
}
var U = class extends E {
  #i;
  #o;
  #t;
  #h;
  #u;
  #e = { segmentIndex: 0, positionInSegment: 0 };
  #n = true;
  #s = null;
  inlineError = "";
  get segmentCursor() {
    return { ...this.#e };
  }
  get segmentValues() {
    return { ...this.#t };
  }
  get segments() {
    return this.#i;
  }
  get separator() {
    return this.#o;
  }
  get formattedValue() {
    return this.#l(this.#t);
  }
  #l(t2) {
    return this.#i.map((i2) => t2[i2.type]).join(this.#o);
  }
  #r() {
    this._setUserInput(this.#l(this.#t)), this._setValue(C(this.#t) ?? void 0);
  }
  constructor(t2) {
    const i2 = t2.format ? { segments: M(t2.format), separator: t2.separator ?? "/" } : P(t2.locale), s = t2.separator ?? i2.separator, n3 = t2.format ? M(t2.format) : i2.segments, e = t2.initialValue ?? t2.defaultValue, h = e ? {
      year: String(e.getUTCFullYear()).padStart(4, "0"),
      month: String(e.getUTCMonth() + 1).padStart(2, "0"),
      day: String(e.getUTCDate()).padStart(2, "0")
    } : { year: "____", month: "__", day: "__" }, o = n3.map((a2) => h[a2.type]).join(s);
    super({ ...t2, initialUserInput: o }, false), this.#i = n3, this.#o = s, this.#t = h, this.#h = t2.minDate, this.#u = t2.maxDate, this.#r(), this.on("cursor", (a2) => this.#f(a2)), this.on("key", (a2, u4) => this.#y(a2, u4)), this.on("finalize", () => this.#p(t2));
  }
  #a() {
    const t2 = Math.max(0, Math.min(this.#e.segmentIndex, this.#i.length - 1)), i2 = this.#i[t2];
    if (i2)
      return this.#e.positionInSegment = Math.max(
        0,
        Math.min(this.#e.positionInSegment, i2.len - 1)
      ), { segment: i2, index: t2 };
  }
  #m(t2) {
    this.inlineError = "", this.#s = null;
    const i2 = this.#a();
    i2 && (this.#e.segmentIndex = Math.max(
      0,
      Math.min(this.#i.length - 1, i2.index + t2)
    ), this.#e.positionInSegment = 0, this.#n = true);
  }
  #d(t2) {
    const i2 = this.#a();
    if (!i2) return;
    const { segment: s } = i2, n3 = this.#t[s.type], e = !n3 || n3.replace(/_/g, "") === "", h = Number.parseInt((n3 || "0").replace(/_/g, "0"), 10) || 0, o = T2(
      s.type,
      f$1(this.#t),
      this.#h,
      this.#u
    );
    let a2;
    e ? a2 = t2 === 1 ? o.min : o.max : a2 = Math.max(Math.min(o.max, h + t2), o.min), this.#t = {
      ...this.#t,
      [s.type]: a2.toString().padStart(s.len, "0")
    }, this.#n = true, this.#s = null, this.#r();
  }
  #f(t2) {
    if (t2)
      switch (t2) {
        case "right":
          return this.#m(1);
        case "left":
          return this.#m(-1);
        case "up":
          return this.#d(1);
        case "down":
          return this.#d(-1);
      }
  }
  #y(t2, i2) {
    if (i2?.name === "backspace" || i2?.sequence === "\x7F" || i2?.sequence === "\b" || t2 === "\x7F" || t2 === "\b") {
      this.inlineError = "";
      const n3 = this.#a();
      if (!n3) return;
      if (!this.#t[n3.segment.type].replace(/_/g, "")) {
        this.#m(-1);
        return;
      }
      this.#t[n3.segment.type] = "_".repeat(n3.segment.len), this.#n = true, this.#e.positionInSegment = 0, this.#r();
      return;
    }
    if (i2?.name === "tab") {
      this.inlineError = "";
      const n3 = this.#a();
      if (!n3) return;
      const e = i2.shift ? -1 : 1, h = n3.index + e;
      h >= 0 && h < this.#i.length && (this.#e.segmentIndex = h, this.#e.positionInSegment = 0, this.#n = true);
      return;
    }
    if (t2 && /^[0-9]$/.test(t2)) {
      const n3 = this.#a();
      if (!n3) return;
      const { segment: e } = n3, h = !this.#t[e.type].replace(/_/g, "");
      if (this.#n && this.#s !== null && !h) {
        const m2 = this.#s + t2, d2 = { ...this.#t, [e.type]: m2 }, g2 = this.#g(d2, e);
        if (g2) {
          this.inlineError = g2, this.#s = null, this.#n = false;
          return;
        }
        this.inlineError = "", this.#t[e.type] = m2, this.#s = null, this.#n = false, this.#r(), n3.index < this.#i.length - 1 && (this.#e.segmentIndex = n3.index + 1, this.#e.positionInSegment = 0, this.#n = true);
        return;
      }
      this.#n && !h && (this.#t[e.type] = "_".repeat(e.len), this.#e.positionInSegment = 0), this.#n = false, this.#s = null;
      const o = this.#t[e.type], a2 = o.indexOf("_"), u4 = a2 >= 0 ? a2 : Math.min(this.#e.positionInSegment, e.len - 1);
      if (u4 < 0 || u4 >= e.len) return;
      let l2 = o.slice(0, u4) + t2 + o.slice(u4 + 1), D = false;
      if (u4 === 0 && o === "__" && (e.type === "month" || e.type === "day")) {
        const m2 = Number.parseInt(t2, 10);
        l2 = `0${t2}`, D = m2 <= (e.type === "month" ? 1 : 3);
      }
      if (e.type === "year") {
        const m2 = o.replace(/_/g, "");
        if (m2.length >= e.len) return;
        l2 = (m2 + t2).padStart(e.len, "_");
      }
      if (!l2.includes("_")) {
        const m2 = { ...this.#t, [e.type]: l2 }, d2 = this.#g(m2, e);
        if (d2) {
          this.inlineError = d2;
          return;
        }
      }
      this.inlineError = "", this.#t[e.type] = l2;
      const y = l2.includes("_") ? void 0 : b(this.#t);
      if (y) {
        const { year: m2, month: d2 } = y, g2 = c$1(m2, d2);
        this.#t = {
          year: String(Math.max(0, Math.min(9999, m2))).padStart(4, "0"),
          month: String(Math.max(1, Math.min(12, d2))).padStart(2, "0"),
          day: String(Math.max(1, Math.min(g2, y.day))).padStart(2, "0")
        };
      }
      this.#r();
      const S2 = l2.indexOf("_");
      D ? (this.#n = true, this.#s = t2) : S2 >= 0 ? this.#e.positionInSegment = S2 : a2 >= 0 && n3.index < this.#i.length - 1 ? (this.#e.segmentIndex = n3.index + 1, this.#e.positionInSegment = 0, this.#n = true) : this.#e.positionInSegment = Math.min(u4 + 1, e.len - 1);
    }
  }
  #g(t2, i2) {
    const { month: s, day: n3 } = f$1(t2);
    if (i2.type === "month" && (s < 0 || s > 12))
      return settings.date.messages.invalidMonth;
    if (i2.type === "day" && (n3 < 0 || n3 > 31))
      return settings.date.messages.invalidDay(31, "any month");
  }
  #p(t2) {
    const { year: i2, month: s, day: n3 } = f$1(this.#t);
    if (i2 && s && n3) {
      const e = c$1(i2, s);
      this.#t = {
        ...this.#t,
        day: String(Math.min(n3, e)).padStart(2, "0")
      };
    }
    this.value = C(this.#t) ?? t2.defaultValue ?? void 0;
  }
};
var u$1 = class u extends E {
  options;
  cursor = 0;
  #e;
  getGroupItems(t2) {
    return this.options.filter((i2) => i2.group === t2);
  }
  isGroupSelected(t2) {
    const i2 = this.getGroupItems(t2), e = this.value;
    return e === void 0 ? false : i2.every((s) => e.includes(s.value));
  }
  toggleValue() {
    const t2 = this.options[this.cursor];
    if (t2 !== void 0)
      if (this.value === void 0 && (this.value = []), t2.group === true) {
        const i2 = t2.value, e = this.getGroupItems(i2);
        this.isGroupSelected(i2) ? this.value = this.value.filter(
          (s) => e.findIndex((r2) => r2.value === s) === -1
        ) : this.value = [...this.value, ...e.map((s) => s.value)], this.value = Array.from(new Set(this.value));
      } else {
        const i2 = this.value.includes(t2.value);
        this.value = i2 ? this.value.filter((e) => e !== t2.value) : [...this.value, t2.value];
      }
  }
  constructor(t2) {
    super(t2, false);
    const { options: i2 } = t2;
    this.#e = t2.selectableGroups !== false, this.options = Object.entries(i2).flatMap(([e, s]) => [
      { value: e, group: true, label: e },
      ...s.map((r2) => ({ ...r2, group: e }))
    ]), this.value = [...t2.initialValues ?? []], this.cursor = Math.max(
      this.options.findIndex(({ value: e }) => e === t2.cursorAt),
      this.#e ? 0 : 1
    ), this.on("key", (e, s) => {
      s.name === void 0 && e === "\u3000" && this.toggleValue();
    }), this.on("cursor", (e) => {
      switch (e) {
        case "left":
        case "up": {
          this.cursor = this.cursor === 0 ? this.options.length - 1 : this.cursor - 1;
          const s = this.options[this.cursor]?.group === true;
          !this.#e && s && (this.cursor = this.cursor === 0 ? this.options.length - 1 : this.cursor - 1);
          break;
        }
        case "down":
        case "right": {
          this.cursor = this.cursor === this.options.length - 1 ? 0 : this.cursor + 1;
          const s = this.options[this.cursor]?.group === true;
          !this.#e && s && (this.cursor = this.cursor === this.options.length - 1 ? 0 : this.cursor + 1);
          break;
        }
        case "space":
          this.toggleValue();
          break;
      }
    });
  }
};
var l$1 = /* @__PURE__ */ new Set(["up", "down", "left", "right"]);
function a(u4) {
  const t2 = u4.charCodeAt(0);
  return t2 === 127 || t2 < 32 && u4 !== "	" && u4 !== `
`;
}
var f = class extends E {
  #t = false;
  #s;
  focused = "editor";
  get userInputWithCursor() {
    if (this.state === "submit")
      return this.userInput;
    const t2 = this.userInput;
    if (this.cursor >= t2.length)
      return `${t2}\u2588`;
    const s = this.cursor + (isInsideSurrogate(t2, this.cursor + 1) ? 2 : 1), r2 = t2.slice(0, this.cursor), i2 = t2.slice(this.cursor, s), e = t2.slice(s);
    return i2 === `
` ? `${r2}\u2588
${e}` : `${r2}${styleText("inverse", i2)}${e}`;
  }
  get cursor() {
    return this._cursor;
  }
  #r(t2) {
    if (this.userInput.length === 0) {
      this._setUserInput(t2);
      return;
    }
    this._setUserInput(
      this.userInput.slice(0, this.cursor) + t2 + this.userInput.slice(this.cursor)
    );
  }
  #i(t2) {
    const s = this.value ?? "";
    switch (t2) {
      case "up":
        this._cursor = findTextCursor(this._cursor, 0, -1, s);
        return;
      case "down":
        this._cursor = findTextCursor(this._cursor, 0, 1, s);
        return;
      case "left":
        this._cursor = findTextCursor(this._cursor, -1, 0, s);
        return;
      case "right":
        this._cursor = findTextCursor(this._cursor, 1, 0, s);
        return;
    }
  }
  _shouldSubmit(t2, s) {
    if (this.#s)
      return this.focused === "submit" ? true : (this.#r(`
`), this._cursor++, false);
    const r2 = this.#t;
    return this.#t = true, r2 && this.cursor === this.userInput.length ? (this.userInput[this.cursor - 1] === `
` && (this._setUserInput(
      this.userInput.slice(0, this.cursor - 1) + this.userInput.slice(this.cursor)
    ), this._cursor--), true) : (this.#r(`
`), this._cursor++, false);
  }
  constructor(t2) {
    const s = t2.initialUserInput ?? t2.initialValue;
    super(
      {
        ...t2,
        initialUserInput: s
      },
      false
    ), s !== void 0 && (this._cursor = s.length), this.#s = t2.showSubmit ?? false, this.on("key", (r2, i2) => {
      if (i2?.name && l$1.has(i2.name)) {
        this.#t = false, this.#i(i2.name), isInsideSurrogate(this.userInput, this._cursor) && (this._cursor += i2.name === "right" ? 1 : -1);
        return;
      }
      if (r2 === "	" && this.#s) {
        this.focused = this.focused === "editor" ? "submit" : "editor";
        return;
      }
      if (i2?.name !== "return") {
        if (this.#t = false, i2?.name === "backspace" && this.cursor > 0) {
          const e = this.cursor - (isInsideSurrogate(this.userInput, this.cursor - 1) ? 2 : 1);
          this._setUserInput(this.userInput.slice(0, e) + this.userInput.slice(this.cursor)), this._cursor = e;
          return;
        }
        if (i2?.name === "delete" && this.cursor < this.userInput.length) {
          const e = this.cursor + (isInsideSurrogate(this.userInput, this.cursor + 1) ? 2 : 1);
          this._setUserInput(this.userInput.slice(0, this.cursor) + this.userInput.slice(e));
          return;
        }
        r2 && !a(r2) && (this.#s && this.focused === "submit" && (this.focused = "editor"), this.#r(r2 ?? ""), this._cursor += r2.length);
      }
    }), this.on("userInput", (r2) => {
      this._setValue(r2);
    }), this.on("finalize", () => {
      this.value || (this.value = t2.defaultValue), this.value === void 0 && (this.value = "");
    });
  }
};
var n$1 = class n extends E {
  options;
  cursor = 0;
  get _value() {
    return this.options[this.cursor]?.value;
  }
  get _enabledOptions() {
    return this.options.filter((e) => e.disabled !== true);
  }
  toggleAll() {
    const e = this._enabledOptions.map((i2) => i2.value), t2 = this.value ?? [], s = t2.filter((i2) => !e.includes(i2)), l2 = e.every((i2) => t2.includes(i2));
    this.value = l2 ? s : [...s, ...e];
  }
  toggleInvert() {
    const e = this.value;
    if (!e)
      return;
    const t2 = this._enabledOptions.map((i2) => i2.value), s = e.filter((i2) => !t2.includes(i2)), l2 = t2.filter((i2) => !e.includes(i2));
    this.value = [...s, ...l2];
  }
  toggleValue() {
    this.value === void 0 && (this.value = []);
    const e = this.value.includes(this._value);
    this.value = e ? this.value.filter((t2) => t2 !== this._value) : [...this.value, this._value];
  }
  constructor(e) {
    super(e, false), this.options = e.options, this.value = [...e.initialValues ?? []];
    const t2 = Math.max(
      this.options.findIndex(({ value: s }) => s === e.cursorAt),
      0
    );
    this.cursor = this.options[t2]?.disabled ? findCursor(t2, 1, this.options) : t2, this.on("key", (s, l2) => {
      l2.name === "a" && this.toggleAll(), l2.name === "i" && this.toggleInvert(), l2.name === void 0 && s === "\u3000" && this.toggleValue();
    }), this.on("cursor", (s) => {
      switch (s) {
        case "left":
        case "up":
          this.cursor = findCursor(this.cursor, -1, this.options);
          break;
        case "down":
        case "right":
          this.cursor = findCursor(this.cursor, 1, this.options);
          break;
        case "space":
          this.toggleValue();
          break;
      }
    });
  }
};
var u2 = class extends E {
  _mask = "\u2022";
  get cursor() {
    return this._cursor;
  }
  get masked() {
    return this.userInput.replaceAll(/./g, this._mask);
  }
  get userInputWithCursor() {
    if (this.state === "submit" || this.state === "cancel")
      return this.masked;
    const t2 = this.userInput;
    if (this.cursor >= t2.length)
      return `${this.masked}${styleText(["inverse", "hidden"], "_")}`;
    const s = this.masked, r2 = s.slice(0, this.cursor), i2 = s.slice(this.cursor, this.cursor + 1), o = s.slice(this.cursor + 1);
    return `${r2}${styleText("inverse", i2)}${o}`;
  }
  clear() {
    this._clearUserInput();
  }
  constructor({ mask: t2, ...s }) {
    super(s), this._mask = t2 ?? "\u2022", this.on("userInput", (r2) => {
      this._setValue(r2);
    }), this.on("finalize", () => {
      this.value === void 0 && (this.value = "");
    });
  }
};
var n2 = class extends E {
  options;
  cursor = 0;
  get _selectedValue() {
    return this.options[this.cursor];
  }
  changeValue() {
    const e = this._selectedValue;
    this.value = e === void 0 ? void 0 : e.value;
  }
  constructor(e) {
    super(e, false), this.options = e.options;
    const o = this.options.findIndex(({ value: s }) => s === e.initialValue), t2 = o === -1 ? 0 : o;
    this.cursor = this.options[t2]?.disabled ? findCursor(t2, 1, this.options) : t2, this.changeValue(), this.on("cursor", (s) => {
      switch (s) {
        case "left":
        case "up":
          this.cursor = findCursor(this.cursor, -1, this.options);
          break;
        case "down":
        case "right":
          this.cursor = findCursor(this.cursor, 1, this.options);
          break;
      }
      this.changeValue();
    });
  }
};
var c = class extends E {
  options;
  cursor = 0;
  constructor(t2) {
    super(t2, false), this.options = t2.options;
    const s = t2.caseSensitive === true, i2 = this.options.map(({ value: [e] }) => s ? e : e?.toLowerCase()), n3 = Math.max(i2.indexOf(t2.initialValue), 0);
    this.cursor = this.options[n3]?.disabled ? 0 : n3, this.on("key", (e) => {
      if (!e)
        return;
      const o = s ? e : e.toLowerCase();
      if (!i2.includes(o))
        return;
      const r2 = this.options.find(({ value: [a2], disabled: u4 }) => u4 ? false : s ? a2 === o : a2?.toLowerCase() === o);
      r2 && (this.value = r2.value, this.state = "submit", this.emit("submit"));
    });
  }
};
var l = class extends E {
  get userInputWithCursor() {
    if (this.state === "submit")
      return this.userInput;
    const t2 = this.userInput;
    if (this.cursor >= t2.length)
      return `${this.userInput}\u2588`;
    const r2 = this.cursor + (isInsideSurrogate(t2, this.cursor + 1) ? 2 : 1), s = t2.slice(0, this.cursor), e = t2.slice(this.cursor, r2), i2 = t2.slice(r2);
    return `${s}${styleText("inverse", e)}${i2}`;
  }
  get cursor() {
    return this._cursor;
  }
  constructor(t2) {
    super({
      ...t2,
      initialUserInput: t2.initialUserInput ?? t2.initialValue
    }), this.on("userInput", (r2) => {
      this._setValue(r2);
    }), this.on("finalize", () => {
      this.value || (this.value = t2.defaultValue), this.value === void 0 && (this.value = "");
    });
  }
};

// node_modules/@clack/prompts/dist/index.mjs
import { styleText as styleText2, stripVTControlCharacters } from "node:util";
import process$1 from "node:process";
import { existsSync, lstatSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
function isUnicodeSupported() {
  if (process$1.platform !== "win32") {
    return process$1.env.TERM !== "linux";
  }
  return Boolean(process$1.env.CI) || Boolean(process$1.env.WT_SESSION) || Boolean(process$1.env.TERMINUS_SUBLIME) || process$1.env.ConEmuTask === "{cmd::Cmder}" || process$1.env.TERM_PROGRAM === "Terminus-Sublime" || process$1.env.TERM_PROGRAM === "vscode" || process$1.env.TERM === "xterm-256color" || process$1.env.TERM === "alacritty" || process$1.env.TERMINAL_EMULATOR === "JetBrains-JediTerm";
}
var unicode = isUnicodeSupported();
var isCI = () => process.env.CI === "true";
var isTTY = (o) => o.isTTY === true;
var unicodeOr = (o, e) => unicode ? o : e;
var S_STEP_ACTIVE = unicodeOr("\u25C6", "*");
var S_STEP_CANCEL = unicodeOr("\u25A0", "x");
var S_STEP_ERROR = unicodeOr("\u25B2", "x");
var S_STEP_SUBMIT = unicodeOr("\u25C7", "o");
var S_BAR_START = unicodeOr("\u250C", "T");
var S_BAR = unicodeOr("\u2502", "|");
var S_BAR_END = unicodeOr("\u2514", "\u2014");
var S_BAR_START_RIGHT = unicodeOr("\u2510", "T");
var S_BAR_END_RIGHT = unicodeOr("\u2518", "\u2014");
var S_RADIO_ACTIVE = unicodeOr("\u25CF", ">");
var S_RADIO_INACTIVE = unicodeOr("\u25CB", " ");
var S_CHECKBOX_ACTIVE = unicodeOr("\u25FB", "[\u2022]");
var S_CHECKBOX_SELECTED = unicodeOr("\u25FC", "[+]");
var S_CHECKBOX_INACTIVE = unicodeOr("\u25FB", "[ ]");
var S_PASSWORD_MASK = unicodeOr("\u25AA", "\u2022");
var S_BAR_H = unicodeOr("\u2500", "-");
var S_CORNER_TOP_RIGHT = unicodeOr("\u256E", "+");
var S_CONNECT_LEFT = unicodeOr("\u251C", "+");
var S_CORNER_BOTTOM_RIGHT = unicodeOr("\u256F", "+");
var S_CORNER_BOTTOM_LEFT = unicodeOr("\u2570", "+");
var S_CORNER_TOP_LEFT = unicodeOr("\u256D", "+");
var S_INFO = unicodeOr("\u25CF", "\u2022");
var S_SUCCESS = unicodeOr("\u25C6", "*");
var S_WARN = unicodeOr("\u25B2", "!");
var S_ERROR = unicodeOr("\u25A0", "x");
var symbol = (o) => {
  switch (o) {
    case "initial":
    case "active":
      return styleText2("cyan", S_STEP_ACTIVE);
    case "cancel":
      return styleText2("red", S_STEP_CANCEL);
    case "error":
      return styleText2("yellow", S_STEP_ERROR);
    case "submit":
      return styleText2("green", S_STEP_SUBMIT);
    case "validating":
      return styleText2("dim", S_STEP_ACTIVE);
  }
};
var symbolBar = (o) => {
  switch (o) {
    case "initial":
    case "active":
      return styleText2("cyan", S_BAR);
    case "cancel":
      return styleText2("red", S_BAR);
    case "error":
      return styleText2("yellow", S_BAR);
    case "submit":
      return styleText2("green", S_BAR);
  }
};
function formatInstructionFooter(o, e, n3) {
  const s = e ? `${styleText2("cyan", S_BAR)}  ` : "", r2 = wrapTextWithPrefix(n3, o.join(" \u2022 "), s).split(`
`);
  return e && r2.push(styleText2("cyan", S_BAR_END)), r2;
}
var E$1 = (l2, e, w2, p2, b2, C3 = false) => {
  let r2 = e, O = 0;
  if (C3)
    for (let i2 = p2 - 1; i2 >= w2; i2--) {
      const m2 = l2[i2];
      if (m2 && (r2 -= m2.length), O++, r2 <= b2) break;
    }
  else
    for (let i2 = w2; i2 < p2; i2++) {
      const m2 = l2[i2];
      if (m2 && (r2 -= m2.length), O++, r2 <= b2) break;
    }
  return { lineCount: r2, removals: O };
};
var limitOptions = ({
  cursor: l2,
  options: e,
  style: w2,
  output: p2 = process.stdout,
  maxItems: b2 = Number.POSITIVE_INFINITY,
  columnPadding: C3 = 0,
  rowPadding: r2 = 4
}) => {
  const i2 = getColumns(p2) - C3, m2 = getRows(p2), M2 = styleText2("dim", "..."), v = Math.max(m2 - r2, 0), a2 = Math.max(Math.min(b2, v), 5);
  let f2 = 0;
  l2 >= a2 - 3 && (f2 = Math.max(
    Math.min(l2 - a2 + 3, e.length - a2),
    0
  ));
  let d2 = a2 < e.length && f2 > 0, c3 = a2 < e.length && f2 + a2 < e.length;
  const I = Math.min(
    f2 + a2,
    e.length
  ), s = [];
  let g2 = 0;
  d2 && g2++, c3 && g2++;
  const T3 = f2 + (d2 ? 1 : 0), W2 = I - (c3 ? 1 : 0);
  for (let t2 = T3; t2 < W2; t2++) {
    const n3 = e[t2], o = n3 !== void 0 ? w2(n3, t2 === l2) : "", h = wrapAnsi(o, i2, {
      hard: true,
      trim: false
    }).split(`
`);
    s.push(h), g2 += h.length;
  }
  if (g2 > v) {
    let t2 = 0, n3 = 0, o = g2;
    const h = l2 - T3;
    let u4 = v;
    const L = () => E$1(s, o, 0, h, u4), y = () => E$1(
      s,
      o,
      h + 1,
      s.length,
      u4,
      true
    );
    d2 ? ({ lineCount: o, removals: t2 } = L(), o > u4 && (c3 || (u4 -= 1), { lineCount: o, removals: n3 } = y())) : (c3 || (u4 -= 1), { lineCount: o, removals: n3 } = y(), o > u4 && (u4 -= 1, { lineCount: o, removals: t2 } = L())), t2 > 0 && (d2 = true, s.splice(0, t2)), n3 > 0 && (c3 = true, s.splice(s.length - n3, n3));
  }
  const x2 = [];
  d2 && x2.push(M2);
  for (const t2 of s)
    for (const n3 of t2)
      x2.push(n3);
  return c3 && x2.push(M2), x2;
};
function E2(t2) {
  return t2.label ?? String(t2.value ?? "");
}
function P2(t2, c3) {
  if (!t2)
    return true;
  const n3 = (c3.label ?? String(c3.value ?? "")).toLowerCase(), i2 = (c3.hint ?? "").toLowerCase(), r2 = String(c3.value).toLowerCase(), o = t2.toLowerCase();
  return n3.includes(o) || i2.includes(o) || r2.includes(o);
}
function j(t2, c3) {
  const n3 = [];
  for (const i2 of c3)
    t2.includes(i2.value) && n3.push(i2);
  return n3;
}
var autocomplete = (t2) => new T$1({
  options: t2.options,
  initialValue: t2.initialValue !== void 0 ? [t2.initialValue] : void 0,
  initialUserInput: t2.initialUserInput,
  placeholder: t2.placeholder,
  completeOnTab: t2.completeOnTab,
  filter: t2.filter ?? ((n3, i2) => P2(n3, i2)),
  signal: t2.signal,
  input: t2.input,
  output: t2.output,
  validate: t2.validate,
  render() {
    const n3 = t2.withGuide ?? settings.withGuide, i2 = n3 ? [`${styleText2("gray", S_BAR)}`, `${symbol(this.state)}  ${t2.message}`] : [`${symbol(this.state)}  ${t2.message}`], r2 = this.userInput, o = this.options, m2 = t2.placeholder, p2 = r2 === "" && m2 !== void 0, $ = (l2, s) => {
      const a2 = E2(l2), u4 = l2.hint && l2.value === this.focusedValue ? styleText2("dim", ` (${l2.hint})`) : "";
      switch (s) {
        case "active":
          return `${styleText2("green", S_RADIO_ACTIVE)} ${a2}${u4}`;
        case "inactive":
          return `${styleText2("dim", S_RADIO_INACTIVE)} ${styleText2("dim", a2)}`;
        case "disabled":
          return `${styleText2("gray", S_RADIO_INACTIVE)} ${styleText2(["strikethrough", "gray"], a2)}`;
      }
    };
    switch (this.state) {
      case "submit": {
        const l2 = j(this.selectedValues, o), s = l2.length > 0 ? `  ${styleText2("dim", l2.map(E2).join(", "))}` : "", a2 = n3 ? styleText2("gray", S_BAR) : "";
        return `${i2.join(`
`)}
${a2}${s}`;
      }
      case "cancel": {
        const l2 = r2 ? `  ${styleText2(["strikethrough", "dim"], r2)}` : "", s = n3 ? styleText2("gray", S_BAR) : "";
        return `${i2.join(`
`)}
${s}${l2}`;
      }
      default: {
        const l2 = this.state === "error" ? "yellow" : "cyan", s = n3 ? `${styleText2(l2, S_BAR)}  ` : "", a2 = n3 ? styleText2(l2, S_BAR_END) : "";
        let u4 = "";
        if (this.isNavigating || p2) {
          const d2 = p2 ? m2 : r2;
          u4 = d2 !== "" ? ` ${styleText2("dim", d2)}` : "";
        } else
          u4 = ` ${this.userInputWithCursor}`;
        const V2 = this.filteredOptions.length !== o.length ? styleText2(
          "dim",
          ` (${this.filteredOptions.length} match${this.filteredOptions.length === 1 ? "" : "es"})`
        ) : "", b2 = this.filteredOptions.length === 0 && r2 ? [`${s}${styleText2("yellow", "No matches found")}`] : [], y = this.state === "error" ? [`${s}${styleText2("yellow", this.error)}`] : [];
        n3 && i2.push(`${s.trimEnd()}`), i2.push(
          `${s}${styleText2("dim", "Search:")}${u4}${V2}`,
          ...b2,
          ...y
        );
        const S2 = [
          `${styleText2("dim", "\u2191/\u2193")} to select`,
          ...t2.completeOnTab ? [`${styleText2("dim", "Tab:")} complete`] : [],
          `${styleText2("dim", "Enter:")} confirm`,
          `${styleText2("dim", "Type:")} to search`
        ], g2 = [`${s}${S2.join(" \u2022 ")}`, a2], O = this.filteredOptions.length === 0 ? [] : limitOptions({
          cursor: this.cursor,
          options: this.filteredOptions,
          columnPadding: n3 ? 3 : 0,
          // for `|  ` when guide is shown
          rowPadding: i2.length + g2.length,
          style: (d2, f2) => $(
            d2,
            d2.disabled ? "disabled" : f2 ? "active" : "inactive"
          ),
          maxItems: t2.maxItems,
          output: t2.output
        });
        return [
          ...i2,
          ...O.map((d2) => `${s}${d2}`),
          ...g2
        ].join(`
`);
      }
    }
  }
}).prompt();
var autocompleteMultiselect = (t2) => {
  const c3 = (i2, r2, o, m2) => {
    const p2 = o.includes(i2.value), $ = i2.label ?? String(i2.value ?? ""), l2 = i2.hint && m2 !== void 0 && i2.value === m2 ? styleText2("dim", ` (${i2.hint})`) : "", s = p2 ? styleText2("green", S_CHECKBOX_SELECTED) : styleText2("dim", S_CHECKBOX_INACTIVE);
    return i2.disabled ? `${styleText2("gray", S_CHECKBOX_INACTIVE)} ${styleText2(["strikethrough", "gray"], $)}` : r2 ? `${s} ${$}${l2}` : `${s} ${styleText2("dim", $)}`;
  }, n3 = new T$1({
    options: t2.options,
    multiple: true,
    placeholder: t2.placeholder,
    filter: t2.filter ?? ((i2, r2) => P2(i2, r2)),
    validate: () => {
      if (t2.required && n3.selectedValues.length === 0)
        return "Please select at least one item";
    },
    initialValue: t2.initialValues,
    signal: t2.signal,
    input: t2.input,
    output: t2.output,
    render() {
      const i2 = t2.withGuide ?? settings.withGuide, r2 = `${i2 ? `${styleText2("gray", S_BAR)}
` : ""}${symbol(this.state)}  ${t2.message}
`, o = this.userInput, m2 = t2.placeholder, p2 = o === "" && m2 !== void 0, $ = this.isNavigating || p2 ? styleText2("dim", p2 ? m2 : o) : this.userInputWithCursor, l2 = this.options, s = this.filteredOptions.length !== l2.length ? styleText2(
        "dim",
        ` (${this.filteredOptions.length} match${this.filteredOptions.length === 1 ? "" : "es"})`
      ) : "";
      switch (this.state) {
        case "submit":
          return `${r2}${i2 ? `${styleText2("gray", S_BAR)}  ` : ""}${styleText2(
            "dim",
            `${this.selectedValues.length} items selected`
          )}`;
        case "cancel":
          return `${r2}${i2 ? `${styleText2("gray", S_BAR)}  ` : ""}${styleText2(
            ["strikethrough", "dim"],
            o
          )}`;
        default: {
          const a2 = this.state === "error" ? "yellow" : "cyan", u4 = i2 ? `${styleText2(a2, S_BAR)}  ` : "", V2 = i2 ? styleText2(a2, S_BAR_END) : "", b2 = [
            `${styleText2("dim", "\u2191/\u2193")} to navigate`,
            `${styleText2("dim", this.isNavigating ? "Space/Tab:" : "Tab:")} select`,
            `${styleText2("dim", "Enter:")} confirm`,
            `${styleText2("dim", "Type:")} to search`
          ], y = this.filteredOptions.length === 0 && o ? [`${u4}${styleText2("yellow", "No matches found")}`] : [], S2 = this.state === "error" ? [`${u4}${styleText2("yellow", this.error)}`] : [], g2 = [
            ...`${r2}${i2 ? styleText2(a2, S_BAR) : ""}`.split(`
`),
            `${u4}${styleText2("dim", "Search:")} ${$}${s}`,
            ...y,
            ...S2
          ], O = [`${u4}${b2.join(" \u2022 ")}`, V2], d2 = limitOptions({
            cursor: this.cursor,
            options: this.filteredOptions,
            style: (f2, L) => c3(f2, L, this.selectedValues, this.focusedValue),
            maxItems: t2.maxItems,
            output: t2.output,
            rowPadding: g2.length + O.length
          });
          return [
            ...g2,
            ...d2.map((f2) => `${u4}${f2}`),
            ...O
          ].join(`
`);
        }
      }
    }
  });
  return n3.prompt();
};
var K = [
  S_CORNER_TOP_LEFT,
  S_CORNER_TOP_RIGHT,
  S_CORNER_BOTTOM_LEFT,
  S_CORNER_BOTTOM_RIGHT
];
var Q = [S_BAR_START, S_BAR_START_RIGHT, S_BAR_END, S_BAR_END_RIGHT];
function A$1(n3, e, t2, o) {
  let i2 = t2, f2 = t2;
  return o === "center" ? i2 = Math.floor((e - n3) / 2) : o === "right" && (i2 = e - n3 - t2), f2 = e - i2 - n3, [i2, f2];
}
var U2 = (n3) => n3;
var box = (n3 = "", e = "", t2) => {
  const o = t2?.output ?? process.stdout, i2 = getColumns(o), R2 = 1 * 2, u4 = t2?.titlePadding ?? 1, h = t2?.contentPadding ?? 2, w2 = t2?.width === void 0 || t2.width === "auto" ? 1 : Math.min(1, t2.width), m2 = t2?.withGuide ?? settings.withGuide ? `${styleText2("gray", S_BAR)} ` : "", b2 = t2?.formatBorder ?? U2, a2 = (t2?.rounded ? K : Q).map(b2), _2 = b2(S_BAR_H), p2 = b2(S_BAR), x2 = dist_default2(m2), B = dist_default2(e), y = i2 - x2;
  let r2 = Math.floor(i2 * w2) - x2;
  if (t2?.width === "auto") {
    const c3 = n3.split(`
`);
    let s = B + u4 * 2;
    for (const G of c3) {
      const P3 = dist_default2(G) + h * 2;
      P3 > s && (s = P3);
    }
    const g2 = s + R2;
    g2 < r2 && (r2 = g2);
  }
  r2 % 2 !== 0 && (r2 < y ? r2++ : r2--);
  const d2 = r2 - R2, T3 = d2 - u4 * 2, S2 = B > T3 ? `${e.slice(0, T3 - 3)}...` : e, [O, W2] = A$1(
    dist_default2(S2),
    d2,
    u4,
    t2?.titleAlign
  ), L = wrapAnsi(n3, d2 - h * 2, {
    hard: true,
    trim: false
  });
  o.write(
    `${m2}${a2[0]}${_2.repeat(O)}${S2}${_2.repeat(W2)}${a2[1]}
`
  );
  const E3 = L.split(`
`);
  for (const c3 of E3) {
    const [s, g2] = A$1(
      dist_default2(c3),
      d2,
      h,
      t2?.contentAlign
    );
    o.write(
      `${m2}${p2}${" ".repeat(s)}${c3}${" ".repeat(g2)}${p2}
`
    );
  }
  o.write(`${m2}${a2[2]}${_2.repeat(d2)}${a2[3]}
`);
};
var confirm = (e) => {
  const a2 = e.active ?? "Yes", s = e.inactive ?? "No";
  return new r({
    active: a2,
    inactive: s,
    signal: e.signal,
    input: e.input,
    output: e.output,
    initialValue: e.initialValue ?? true,
    render() {
      const i2 = e.withGuide ?? settings.withGuide, l2 = `${symbol(this.state)}  `, u4 = i2 ? `${symbolBar(this.state)}  ` : "", f2 = wrapTextWithPrefix(
        e.output,
        e.message,
        u4,
        l2
      ), o = `${i2 ? `${styleText2("gray", S_BAR)}
` : ""}${f2}
`, c3 = this.value ? a2 : s;
      switch (this.state) {
        case "submit": {
          const r2 = i2 ? `${styleText2("gray", S_BAR)}  ` : "";
          return `${o}${r2}${styleText2("dim", c3)}`;
        }
        case "cancel": {
          const r2 = i2 ? `${styleText2("gray", S_BAR)}  ` : "";
          return `${o}${r2}${styleText2(["strikethrough", "dim"], c3)}${i2 ? `
${styleText2("gray", S_BAR)}` : ""}`;
        }
        default: {
          const r2 = i2 ? `${styleText2("cyan", S_BAR)}  ` : "", d2 = i2 ? styleText2("cyan", S_BAR_END) : "";
          return `${o}${r2}${this.value ? `${styleText2("green", S_RADIO_ACTIVE)} ${a2}` : `${styleText2("dim", S_RADIO_INACTIVE)} ${styleText2("dim", a2)}`}${e.vertical ? i2 ? `
${styleText2("cyan", S_BAR)}  ` : `
` : ` ${styleText2("dim", "/")} `}${this.value ? `${styleText2("dim", S_RADIO_INACTIVE)} ${styleText2("dim", s)}` : `${styleText2("green", S_RADIO_ACTIVE)} ${s}`}
${d2}
`;
        }
      }
    }
  }).prompt();
};
var date = (e) => {
  const r2 = e.validate;
  return new U({
    ...e,
    validate(t2) {
      if (t2 === void 0)
        return e.defaultValue !== void 0 ? void 0 : r2 ? runValidation(r2, t2) : settings.date.messages.required;
      const i2 = (s) => s.toISOString().slice(0, 10);
      if (e.minDate && i2(t2) < i2(e.minDate))
        return settings.date.messages.afterMin(e.minDate);
      if (e.maxDate && i2(t2) > i2(e.maxDate))
        return settings.date.messages.beforeMax(e.maxDate);
      if (r2) return runValidation(r2, t2);
    },
    render() {
      const t2 = (e?.withGuide ?? settings.withGuide) !== false, i2 = wrapTextWithPrefix(
        e.output,
        e.message,
        t2 ? `${symbolBar(this.state)}  ` : "",
        `${symbol(this.state)}  `
      ), s = `${t2 ? `${styleText2("gray", S_BAR)}
` : ""}${i2}
`, l2 = this.state !== "initial" ? this.state : "active", d2 = x(this, l2), c3 = this.value instanceof Date ? this.formattedValue : "";
      switch (this.state) {
        case "error": {
          const a2 = this.error ? `  ${styleText2("yellow", this.error)}` : "", o = t2 ? `${styleText2("yellow", S_BAR)}  ` : "", f2 = t2 ? styleText2("yellow", S_BAR_END) : "";
          return `${s.trim()}
${o}${d2}
${f2}${a2}
`;
        }
        case "submit": {
          const a2 = c3 ? `  ${styleText2("dim", c3)}` : "", o = t2 ? styleText2("gray", S_BAR) : "";
          return `${s}${o}${a2}`;
        }
        case "cancel": {
          const a2 = c3 ? `  ${styleText2(["strikethrough", "dim"], c3)}` : "", o = t2 ? styleText2("gray", S_BAR) : "";
          return `${s}${o}${a2}${c3.trim() ? `
${o}` : ""}`;
        }
        default: {
          const a2 = t2 ? `${styleText2("cyan", S_BAR)}  ` : "", o = t2 ? styleText2("cyan", S_BAR_END) : "", f2 = t2 ? `${styleText2("cyan", S_BAR)}  ` : "", g2 = this.inlineError ? `
${f2}${styleText2("yellow", this.inlineError)}` : "";
          return `${s}${a2}${d2}${g2}
${o}
`;
        }
      }
    }
  }).prompt();
};
function x(e, r2) {
  const t2 = e.segmentValues, i2 = e.segmentCursor;
  if (r2 === "submit" || r2 === "cancel")
    return e.formattedValue;
  const s = styleText2("gray", e.separator);
  return e.segments.map((l2, d2) => {
    const c3 = d2 === i2.segmentIndex && !["submit", "cancel"].includes(r2), a2 = w[l2.type];
    return S(t2[l2.type], { isActive: c3, label: a2 });
  }).join(s);
}
function S(e, r2) {
  const t2 = !e || e.replace(/_/g, "") === "";
  return r2.isActive ? styleText2("inverse", t2 ? r2.label : e.replace(/_/g, " ")) : t2 ? styleText2("dim", r2.label) : e.replace(/_/g, styleText2("dim", " "));
}
var w = {
  year: "yyyy",
  month: "mm",
  day: "dd"
};
var group = async (o, r2) => {
  const t2 = {}, p2 = Object.keys(o);
  for (const e of p2) {
    const i2 = o[e], n3 = await i2({ results: t2 })?.catch((a2) => {
      throw a2;
    });
    if (typeof r2?.onCancel == "function" && isCancel(n3)) {
      t2[e] = "canceled", r2.onCancel({ results: t2 });
      continue;
    }
    t2[e] = n3;
  }
  return t2;
};
var MULTISELECT_INSTRUCTIONS = [
  `${styleText2("dim", "\u2191/\u2193")} to navigate`,
  `${styleText2("dim", "Space:")} select`,
  `${styleText2("dim", "Enter:")} confirm`
];
var d = (i2, a2) => i2.split(`
`).map((m2) => a2(m2)).join(`
`);
var multiselect = (i2) => {
  const a2 = (t2, u4) => {
    const s = t2.label ?? String(t2.value);
    return u4 === "disabled" || u4 === "disabled-selected" ? `${styleText2("gray", u4 === "disabled" ? S_CHECKBOX_INACTIVE : S_CHECKBOX_SELECTED)} ${d(s, ($) => styleText2(["strikethrough", "gray"], $))}${t2.hint ? ` ${styleText2("dim", `(${t2.hint ?? "disabled"})`)}` : ""}` : u4 === "active" ? `${styleText2("cyan", S_CHECKBOX_ACTIVE)} ${s}${t2.hint ? ` ${styleText2("dim", `(${t2.hint})`)}` : ""}` : u4 === "selected" ? `${styleText2("green", S_CHECKBOX_SELECTED)} ${d(s, (o) => styleText2("dim", o))}${t2.hint ? ` ${styleText2("dim", `(${t2.hint})`)}` : ""}` : u4 === "cancelled" ? `${d(s, (o) => styleText2(["strikethrough", "dim"], o))}` : u4 === "active-selected" ? `${styleText2("green", S_CHECKBOX_SELECTED)} ${s}${t2.hint ? ` ${styleText2("dim", `(${t2.hint})`)}` : ""}` : u4 === "submitted" ? `${d(s, (o) => styleText2("dim", o))}` : `${styleText2("dim", S_CHECKBOX_INACTIVE)} ${d(s, (o) => styleText2("dim", o))}`;
  }, m2 = i2.required ?? true, v = i2.showInstructions ?? true;
  return new n$1({
    options: i2.options,
    signal: i2.signal,
    input: i2.input,
    output: i2.output,
    initialValues: i2.initialValues,
    required: m2,
    cursorAt: i2.cursorAt,
    validate(t2) {
      if (m2 && (t2 === void 0 || t2.length === 0))
        return `Please select at least one option.
${styleText2(
          "reset",
          styleText2(
            "dim",
            `Press ${styleText2(["gray", "bgWhite", "inverse"], " space ")} to select, ${styleText2(
              "gray",
              styleText2("bgWhite", styleText2("inverse", " enter "))
            )} to submit`
          )
        )}`;
    },
    render() {
      const t2 = i2.withGuide ?? settings.withGuide, u4 = wrapTextWithPrefix(
        i2.output,
        i2.message,
        t2 ? `${symbolBar(this.state)}  ` : "",
        `${symbol(this.state)}  `
      ), s = `${t2 ? `${styleText2("gray", S_BAR)}
` : ""}${u4}
`, o = this.value ?? [], $ = (n3, l2) => {
        const r2 = o.includes(n3.value);
        return n3.disabled ? a2(n3, r2 ? "disabled-selected" : "disabled") : l2 && r2 ? a2(n3, "active-selected") : r2 ? a2(n3, "selected") : a2(n3, l2 ? "active" : "inactive");
      };
      switch (this.state) {
        case "submit": {
          const n3 = this.options.filter(({ value: r2 }) => o.includes(r2)).map((r2) => a2(r2, "submitted")).join(styleText2("dim", ", ")) || styleText2("dim", "none"), l2 = wrapTextWithPrefix(
            i2.output,
            n3,
            t2 ? `${styleText2("gray", S_BAR)}  ` : ""
          );
          return `${s}${l2}`;
        }
        case "cancel": {
          const n3 = this.options.filter(({ value: r2 }) => o.includes(r2)).map((r2) => a2(r2, "cancelled")).join(styleText2("dim", ", "));
          if (n3.trim() === "")
            return `${s}${styleText2("gray", S_BAR)}`;
          const l2 = wrapTextWithPrefix(
            i2.output,
            n3,
            t2 ? `${styleText2("gray", S_BAR)}  ` : ""
          );
          return `${s}${l2}${t2 ? `
${styleText2("gray", S_BAR)}` : ""}`;
        }
        case "error": {
          const n3 = t2 ? `${styleText2("yellow", S_BAR)}  ` : "", l$12 = this.error.split(`
`).map(
            (h, S2) => S2 === 0 ? `${t2 ? `${styleText2("yellow", S_BAR_END)}  ` : ""}${styleText2("yellow", h)}` : `   ${h}`
          ).join(`
`), r2 = s.split(`
`).length, p2 = l$12.split(`
`).length + 1;
          return `${s}${n3}${limitOptions({
            output: i2.output,
            options: this.options,
            cursor: this.cursor,
            maxItems: i2.maxItems,
            columnPadding: dist_default2(n3),
            rowPadding: r2 + p2,
            style: $
          }).join(`
${n3}`)}
${l$12}
`;
        }
        default: {
          const n3 = t2 ? `${styleText2("cyan", S_BAR)}  ` : "", l$12 = s.split(`
`).length, r2 = v ? formatInstructionFooter(MULTISELECT_INSTRUCTIONS, t2, i2.output) : t2 ? [styleText2("cyan", S_BAR_END)] : [], p2 = r2.join(`
`), h = r2.length + 1;
          return `${s}${n3}${limitOptions({
            output: i2.output,
            options: this.options,
            cursor: this.cursor,
            maxItems: i2.maxItems,
            columnPadding: dist_default2(n3),
            rowPadding: l$12 + h,
            style: $
          }).join(`
${n3}`)}
${p2}
`;
        }
      }
    }
  }).prompt();
};
var groupMultiselect = (o) => {
  const { selectableGroups: h = true, groupSpacing: y = 0 } = o, g2 = (n3, c3, a2 = []) => {
    const l2 = n3.label ?? String(n3.value), $ = typeof n3.group == "string", i2 = $ && (a2[a2.indexOf(n3) + 1] ?? { group: true }), s = $ && i2 && i2.group === true;
    let t2 = "", u4 = "";
    $ && (h ? (t2 = s ? `${S_BAR_END} ` : `${S_BAR} `, u4 = s ? "  " : `${S_BAR} `) : t2 = "  ");
    let r2 = "";
    if (y > 0 && !$ && (r2 = `
`.repeat(y)), c3 === "active")
      return wrapTextWithPrefix(
        o.output,
        `${l2}${n3.hint ? ` ${styleText2("dim", `(${n3.hint})`)}` : ""}`,
        `${r2}${styleText2("dim", t2)} `,
        `${r2}${styleText2("dim", t2)}${styleText2("cyan", S_CHECKBOX_ACTIVE)} `,
        `${r2}${styleText2("dim", u4)} `
      );
    if (c3 === "group-active")
      return wrapTextWithPrefix(
        o.output,
        l2,
        `${r2}${t2} `,
        `${r2}${t2}${styleText2("cyan", S_CHECKBOX_ACTIVE)} `,
        `${r2}${u4} `,
        (m2) => styleText2("dim", m2)
      );
    if (c3 === "group-active-selected")
      return wrapTextWithPrefix(
        o.output,
        l2,
        `${r2}${t2} `,
        `${r2}${t2}${styleText2("green", S_CHECKBOX_SELECTED)} `,
        `${r2}${u4} `,
        (m2) => styleText2("dim", m2)
      );
    if (c3 === "selected") {
      const m2 = $ || h ? styleText2("green", S_CHECKBOX_SELECTED) : "";
      return wrapTextWithPrefix(
        o.output,
        `${l2}${n3.hint ? ` (${n3.hint})` : ""}`,
        `${r2}${styleText2("dim", t2)} `,
        `${r2}${styleText2("dim", t2)}${m2} `,
        `${r2}${styleText2("dim", u4)} `,
        (V2) => styleText2("dim", V2)
      );
    }
    if (c3 === "cancelled")
      return `${styleText2(["strikethrough", "dim"], l2)}`;
    if (c3 === "active-selected")
      return wrapTextWithPrefix(
        o.output,
        `${l2}${n3.hint ? ` ${styleText2("dim", `(${n3.hint})`)}` : ""}`,
        `${r2}${styleText2("dim", t2)} `,
        `${r2}${styleText2("dim", t2)}${styleText2("green", S_CHECKBOX_SELECTED)} `,
        `${r2}${styleText2("dim", u4)} `
      );
    if (c3 === "submitted")
      return `${styleText2("dim", l2)}`;
    const f2 = $ || h ? styleText2("dim", S_CHECKBOX_INACTIVE) : "";
    return wrapTextWithPrefix(
      o.output,
      l2,
      `${r2}${styleText2("dim", t2)} `,
      `${r2}${styleText2("dim", t2)}${f2} `,
      `${r2}${styleText2("dim", u4)} `,
      (m2) => styleText2("dim", m2)
    );
  }, x2 = o.required ?? true, I = o.showInstructions ?? true;
  return new u$1({
    options: o.options,
    signal: o.signal,
    input: o.input,
    output: o.output,
    initialValues: o.initialValues,
    required: x2,
    cursorAt: o.cursorAt,
    selectableGroups: h,
    validate(n3) {
      if (x2 && (n3 === void 0 || n3.length === 0))
        return `Please select at least one option.
${styleText2(
          "reset",
          styleText2(
            "dim",
            `Press ${styleText2(["gray", "bgWhite", "inverse"], " space ")} to select, ${styleText2(
              "gray",
              styleText2(["bgWhite", "inverse"], " enter ")
            )} to submit`
          )
        )}`;
    },
    render() {
      const n3 = o.withGuide ?? settings.withGuide, c3 = wrapTextWithPrefix(
        o.output,
        o.message,
        n3 ? `${symbolBar(this.state)}  ` : "",
        `${symbol(this.state)}  `
      ), a2 = `${n3 ? `${styleText2("gray", S_BAR)}
` : ""}${c3}
`, l$12 = this.value ?? [], $ = (i2, s) => {
        const t2 = this.options, u4 = l$12.includes(i2.value) || i2.group === true && this.isGroupSelected(`${i2.value}`);
        return !s && typeof i2.group == "string" && this.options[this.cursor]?.value === i2.group ? g2(i2, u4 ? "group-active-selected" : "group-active", t2) : s && u4 ? g2(i2, "active-selected", t2) : u4 ? g2(i2, "selected", t2) : g2(i2, s ? "active" : "inactive", t2);
      };
      switch (this.state) {
        case "submit": {
          const i2 = this.options.filter(({ value: t2 }) => l$12.includes(t2)).map((t2) => g2(t2, "submitted")), s = i2.length === 0 ? "" : `  ${i2.join(styleText2("dim", ", "))}`;
          return `${a2}${n3 ? styleText2("gray", S_BAR) : ""}${s}`;
        }
        case "cancel": {
          const i2 = this.options.filter(({ value: s }) => l$12.includes(s)).map((s) => g2(s, "cancelled")).join(styleText2("dim", ", "));
          return `${a2}${n3 ? `${styleText2("gray", S_BAR)}  ` : ""}${i2.trim() ? `${i2}${n3 ? `
${styleText2("gray", S_BAR)}` : ""}` : ""}`;
        }
        case "error": {
          const i2 = n3 ? `${styleText2("yellow", S_BAR)}  ` : "", s = this.error.split(`
`).map(
            (f2, m2) => m2 === 0 ? `${n3 ? `${styleText2("yellow", S_BAR_END)}  ` : ""}${styleText2("yellow", f2)}` : `   ${f2}`
          ).join(`
`), t2 = a2.split(`
`).length, u4 = s.split(`
`).length + 1, r2 = limitOptions({
            output: o.output,
            options: this.options,
            cursor: this.cursor,
            maxItems: o.maxItems,
            columnPadding: dist_default2(i2),
            rowPadding: t2 + u4,
            style: $
          }).join(`
${i2}`);
          return `${a2}${i2}${r2}
${s}
`;
        }
        default: {
          const i2 = n3 ? `${styleText2("cyan", S_BAR)}  ` : "", s = a2.split(`
`).length, t2 = I ? formatInstructionFooter(MULTISELECT_INSTRUCTIONS, n3, o.output) : n3 ? [styleText2("cyan", S_BAR_END)] : [], u4 = t2.join(`
`), r2 = t2.length + 1, f2 = limitOptions({
            output: o.output,
            options: this.options,
            cursor: this.cursor,
            maxItems: o.maxItems,
            columnPadding: dist_default2(i2),
            rowPadding: s + r2,
            style: $
          }).join(`
${i2}`);
          return `${a2}${i2}${f2}
${u4}
`;
        }
      }
    }
  }).prompt();
};
var log = {
  message: (s = [], {
    symbol: e = styleText2("gray", S_BAR),
    secondarySymbol: r2 = styleText2("gray", S_BAR),
    output: m2 = process.stdout,
    spacing: l2 = 1,
    withGuide: c3
  } = {}) => {
    const t2 = [], o = c3 ?? settings.withGuide, f2 = o ? r2 : "", O = o ? `${e}  ` : "", u4 = o ? `${r2}  ` : "";
    for (let i2 = 0; i2 < l2; i2++)
      t2.push(f2);
    const g2 = Array.isArray(s) ? s : s.split(`
`);
    if (g2.length > 0) {
      const [i2, ...y] = g2;
      i2.length > 0 ? t2.push(`${O}${i2}`) : t2.push(o ? e : "");
      for (const p2 of y)
        p2.length > 0 ? t2.push(`${u4}${p2}`) : t2.push(o ? r2 : "");
    }
    m2.write(`${t2.join(`
`)}
`);
  },
  info: (s, e) => {
    log.message(s, { ...e, symbol: styleText2("blue", S_INFO) });
  },
  success: (s, e) => {
    log.message(s, { ...e, symbol: styleText2("green", S_SUCCESS) });
  },
  step: (s, e) => {
    log.message(s, { ...e, symbol: styleText2("green", S_STEP_SUBMIT) });
  },
  warn: (s, e) => {
    log.message(s, { ...e, symbol: styleText2("yellow", S_WARN) });
  },
  /** alias for `log.warn()`. */
  warning: (s, e) => {
    log.warn(s, e);
  },
  error: (s, e) => {
    log.message(s, { ...e, symbol: styleText2("red", S_ERROR) });
  }
};
var cancel = (o, t2) => {
  const e = t2?.output ?? process.stdout, i2 = t2?.withGuide ?? settings.withGuide ? `${styleText2("gray", S_BAR_END)}  ` : "";
  e.write(`${i2}${styleText2("red", o ?? settings.messages.cancel)}

`);
};
var intro = (o = "", t2) => {
  const e = t2?.output ?? process.stdout, i2 = t2?.withGuide ?? settings.withGuide ? `${styleText2("gray", S_BAR_START)}  ` : "";
  e.write(`${i2}${o}
`);
};
var outro = (o = "", t2) => {
  const e = t2?.output ?? process.stdout, i2 = t2?.withGuide ?? settings.withGuide ? `${styleText2("gray", S_BAR)}
${styleText2("gray", S_BAR_END)}  ` : "";
  e.write(`${i2}${o}

`);
};
var multiline = (e) => new f({
  validate: e.validate,
  placeholder: e.placeholder,
  defaultValue: e.defaultValue,
  initialValue: e.initialValue,
  showSubmit: e.showSubmit,
  output: e.output,
  signal: e.signal,
  input: e.input,
  render() {
    const i2 = e?.withGuide ?? settings.withGuide, h = wrapTextWithPrefix(
      e.output,
      e.message,
      i2 ? `${symbolBar(this.state)}  ` : "",
      `${symbol(this.state)}  `
    ), a2 = `${i2 ? `${styleText2("gray", S_BAR)}
` : ""}${h}
`, f2 = e.placeholder && e.placeholder.length > 0 ? (
      // biome-ignore lint/style/noNonNullAssertion: guarded by placeholder.length > 0
      styleText2("inverse", e.placeholder[0]) + styleText2("dim", e.placeholder.slice(1))
    ) : styleText2(["inverse", "hidden"], "_"), c3 = this.userInput ? this.userInputWithCursor : f2, s = this.value ?? "", d2 = e.showSubmit ? `
  ${styleText2(this.focused === "submit" ? "cyan" : "dim", "[ submit ]")}` : "";
    switch (this.state) {
      case "error": {
        const n3 = `${styleText2("yellow", S_BAR)}  `, r2 = i2 ? wrapTextWithPrefix(e.output, c3, n3, void 0) : c3, u4 = styleText2("yellow", S_BAR_END);
        return `${a2}${r2}
${u4}  ${styleText2("yellow", this.error)}${d2}
`;
      }
      case "submit": {
        const n3 = `${styleText2("gray", S_BAR)}  `, r2 = i2 ? wrapTextWithPrefix(
          e.output,
          s,
          n3,
          void 0,
          void 0,
          (u4) => styleText2("dim", u4)
        ) : s ? styleText2("dim", s) : "";
        return `${a2}${r2}`;
      }
      case "cancel": {
        const n3 = `${styleText2("gray", S_BAR)}  `, r2 = i2 ? wrapTextWithPrefix(
          e.output,
          s,
          n3,
          void 0,
          void 0,
          (u4) => styleText2(["strikethrough", "dim"], u4)
        ) : s ? styleText2(["strikethrough", "dim"], s) : "";
        return `${a2}${r2}`;
      }
      default: {
        const n3 = i2 ? `${styleText2("cyan", S_BAR)}  ` : "", r2 = i2 ? styleText2("cyan", S_BAR_END) : "", u4 = i2 ? wrapTextWithPrefix(e.output, c3, n3) : c3;
        return `${a2}${u4}
${r2}${d2}
`;
      }
    }
  }
}).prompt();
var W = (o) => o;
var C2 = (o, e, s) => {
  const a2 = {
    hard: true,
    trim: false
  }, i2 = wrapAnsi(o, e, a2).split(`
`), c3 = i2.reduce((n3, t2) => Math.max(dist_default2(t2), n3), 0), u4 = i2.map(s).reduce((n3, t2) => Math.max(dist_default2(t2), n3), 0), g2 = e - (u4 - c3);
  return wrapAnsi(o, g2, a2);
};
var note = (o = "", e = "", s) => {
  const a2 = s?.output ?? process$1.stdout, i2 = s?.withGuide ?? settings.withGuide, c3 = s?.format ?? W, g2 = ["", ...C2(o, getColumns(a2) - 6, c3).split(`
`).map(c3), ""], n3 = dist_default2(e), t2 = Math.max(
    g2.reduce((m2, F) => {
      const O = dist_default2(F);
      return O > m2 ? O : m2;
    }, 0),
    n3
  ) + 2, h = g2.map(
    (m2) => `${styleText2("gray", S_BAR)}  ${m2}${" ".repeat(t2 - dist_default2(m2))}${styleText2("gray", S_BAR)}`
  ).join(`
`), T3 = i2 ? `${styleText2("gray", S_BAR)}
` : "", l$12 = i2 ? S_CONNECT_LEFT : S_CORNER_BOTTOM_LEFT;
  a2.write(
    `${T3}${styleText2("green", S_STEP_SUBMIT)}  ${styleText2("reset", e)} ${styleText2(
      "gray",
      S_BAR_H.repeat(Math.max(t2 - n3 - 1, 1)) + S_CORNER_TOP_RIGHT
    )}
${h}
${styleText2("gray", l$12 + S_BAR_H.repeat(t2 + 2) + S_CORNER_BOTTOM_RIGHT)}
`
  );
};
var password = (e) => new u2({
  validate: e.validate,
  mask: e.mask ?? S_PASSWORD_MASK,
  signal: e.signal,
  input: e.input,
  output: e.output,
  render() {
    const r2 = e.withGuide ?? settings.withGuide, m2 = wrapTextWithPrefix(
      e.output,
      e.message,
      r2 ? `${symbolBar(this.state)}  ` : "",
      `${symbol(this.state)}  `
    ), o = `${r2 ? `${styleText2("gray", S_BAR)}
` : ""}${m2}
`, d2 = this.userInputWithCursor, a2 = this.masked;
    switch (this.state) {
      case "error": {
        const s = r2 ? `${styleText2("yellow", S_BAR)}  ` : "", n3 = r2 ? `${styleText2("yellow", S_BAR_END)}  ` : "", l2 = a2 ?? "";
        return e.clearOnError && this.clear(), `${o.trim()}
${s}${l2}
${n3}${styleText2("yellow", this.error)}
`;
      }
      case "submit": {
        const s = r2 ? `${styleText2("gray", S_BAR)}  ` : "", n3 = a2 ? styleText2("dim", a2) : "";
        return `${o}${s}${n3}`;
      }
      case "cancel": {
        const s = r2 ? `${styleText2("gray", S_BAR)}  ` : "", n3 = a2 ? styleText2(["strikethrough", "dim"], a2) : "";
        return `${o}${s}${n3}${a2 && r2 ? `
${styleText2("gray", S_BAR)}` : ""}`;
      }
      default: {
        const s = r2 ? `${styleText2("cyan", S_BAR)}  ` : "", n3 = r2 ? styleText2("cyan", S_BAR_END) : "";
        return `${o}${s}${d2}
${n3}
`;
      }
    }
  }
}).prompt();
var path = (e) => {
  const a2 = e.validate;
  return autocomplete({
    ...e,
    initialUserInput: e.initialValue ?? e.root ?? process.cwd(),
    maxItems: 5,
    completeOnTab: true,
    validate(t2) {
      if (!Array.isArray(t2)) {
        if (!t2)
          return "Please select a path";
        if (a2)
          return runValidation(a2, t2);
      }
    },
    options() {
      const t2 = this.userInput;
      if (t2 === "")
        return [];
      try {
        let i2;
        const o = t2.endsWith("/") || t2.endsWith("\\");
        existsSync(t2) ? lstatSync(t2).isDirectory() && (!e.directory || o) ? i2 = t2 : i2 = dirname(t2) : i2 = dirname(t2);
        const m2 = t2.length > 1 && o ? t2.slice(0, -1) : t2;
        return readdirSync(i2).map((r2) => {
          const n3 = join(i2, r2), l2 = lstatSync(n3);
          return {
            name: r2,
            path: n3,
            isDirectory: l2.isDirectory()
          };
        }).filter(
          ({ path: r2, isDirectory: n3 }) => r2.startsWith(m2) && (n3 || !e.directory)
        ).map((r2) => ({
          value: r2.path
        }));
      } catch {
        return [];
      }
    }
  });
};
var Y = 3e4;
var Z = (c3) => styleText2("magenta", c3);
var spinner = ({
  indicator: c3 = "dots",
  onCancel: b2,
  output: n3 = process.stdout,
  cancelMessage: u4,
  errorMessage: C3,
  frames: M2 = unicode ? ["\u25D2", "\u25D0", "\u25D3", "\u25D1"] : ["\u2022", "o", "O", "0"],
  delay: H = unicode ? 80 : 120,
  signal: g2,
  ...$
} = {}) => {
  const E3 = isCI(), h = isAccessible($.accessible);
  let x2, I, p2 = false, l2 = false, s = "", T3, y = "", v = performance.now();
  const B = $?.styleFrame ?? Z, w2 = (e) => {
    const r2 = e > 1 ? C3 ?? settings.messages.error : u4 ?? settings.messages.cancel;
    l2 = e === 1, p2 && (m2(r2, e), l2 && typeof b2 == "function" && b2());
  }, S2 = () => w2(2), a2 = () => w2(1), N = () => {
    process.on("uncaughtExceptionMonitor", S2), process.on("unhandledRejection", S2), process.on("SIGINT", a2), process.on("SIGTERM", a2), process.on("exit", w2), g2 && g2.addEventListener("abort", a2);
  }, P3 = () => {
    process.removeListener("uncaughtExceptionMonitor", S2), process.removeListener("unhandledRejection", S2), process.removeListener("SIGINT", a2), process.removeListener("SIGTERM", a2), process.removeListener("exit", w2), g2 && g2.removeEventListener("abort", a2);
  }, R2 = () => {
    if (T3 === void 0) return;
    E3 && n3.write(`
`);
    const r2 = wrapAnsi(y, getColumns(n3), {
      hard: true,
      trim: false
    }).split(`
`);
    r2.length > 1 && n3.write(cursor.up(r2.length - 1)), n3.write(cursor.to(0)), n3.write(erase.down());
  }, L = (e) => e.replace(/\.+$/, ""), _2 = (e) => {
    const r2 = (performance.now() - e) / 1e3, i2 = Math.floor(r2 / 60), t2 = Math.floor(r2 % 60);
    return i2 > 0 ? `[${i2}m ${t2}s]` : `[${t2}s]`;
  }, D = $.withGuide ?? settings.withGuide, j2 = (e = "") => {
    if (p2 = true, l2 = false, s = L(e), v = performance.now(), N(), h) {
      s !== "" && n3.write(`${s}
`), I = setInterval(() => {
        n3.write(s === "" ? `still working
` : `still working: ${s}
`);
      }, Y);
      return;
    }
    x2 = block({ output: n3 }), D && n3.write(`${styleText2("gray", S_BAR)}
`);
    let r2 = 0, i2 = 0;
    I = setInterval(() => {
      if (E3 && s === T3)
        return;
      R2(), T3 = s;
      const t2 = B(M2[r2]);
      let o;
      if (E3)
        o = `${t2}  ${s}...`;
      else if (c3 === "timer")
        o = `${t2}  ${s} ${_2(v)}`;
      else {
        const J = ".".repeat(Math.floor(i2)).slice(0, 3);
        o = `${t2}  ${s}${J}`;
      }
      const A2 = wrapAnsi(o, getColumns(n3), {
        hard: true,
        trim: false
      });
      y = A2, n3.write(A2), r2 = r2 + 1 < M2.length ? r2 + 1 : 0, i2 = i2 < 4 ? i2 + 0.125 : 0;
    }, H);
  }, m2 = (e = "", r2 = 0, i2 = false) => {
    if (p2) {
      if (p2 = false, l2 = r2 === 1, clearInterval(I), h || R2(), s = e ?? s, !i2)
        if (h) {
          const t2 = r2 === 1 ? u4 ?? settings.messages.cancel : r2 === 2 ? C3 ?? settings.messages.error : "Done", o = s || t2;
          c3 === "timer" ? n3.write(`${o} ${_2(v)}
`) : n3.write(`${o}
`);
        } else {
          const t2 = r2 === 0 ? styleText2("green", S_STEP_SUBMIT) : r2 === 1 ? styleText2("red", S_STEP_CANCEL) : styleText2("red", S_STEP_ERROR);
          c3 === "timer" ? n3.write(`${t2}  ${s} ${_2(v)}
`) : n3.write(`${t2}  ${s}
`);
        }
      P3(), x2?.();
    }
  };
  return {
    start: j2,
    stop: (e = "") => m2(e, 0),
    message: (e = "") => {
      s = L(e ?? s);
    },
    cancel: (e = "") => m2(e, 1),
    error: (e = "") => m2(e, 2),
    clear: () => m2("", 0, true),
    get isCancelled() {
      return l2;
    }
  };
};
var u3 = {
  light: unicodeOr("\u2500", "-"),
  heavy: unicodeOr("\u2501", "="),
  block: unicodeOr("\u2588", "#")
};
function progress({
  style: o = "heavy",
  max: d2 = 100,
  size: v = 40,
  ...x2
} = {}) {
  const r2 = spinner(x2);
  let a2 = 0, n3 = "";
  const c3 = Math.max(1, d2), l2 = Math.max(1, v), S2 = (t2) => {
    switch (t2) {
      case "initial":
      case "active":
        return (e) => styleText2("magenta", e);
      case "error":
      case "cancel":
        return (e) => styleText2("red", e);
      case "submit":
        return (e) => styleText2("green", e);
      default:
        return (e) => styleText2("magenta", e);
    }
  }, p2 = (t2, e) => {
    const m2 = Math.floor(a2 / c3 * l2);
    return `${S2(t2)(u3[o].repeat(m2))}${styleText2("dim", u3[o].repeat(l2 - m2))} ${e}`;
  }, h = (t2 = "") => {
    n3 = t2, r2.start(p2("initial", t2));
  }, g2 = (t2 = 1, e) => {
    a2 = Math.min(c3, t2 + a2), r2.message(p2("active", e ?? n3)), n3 = e ?? n3;
  };
  return {
    start: h,
    stop: r2.stop,
    cancel: r2.cancel,
    error: r2.error,
    clear: r2.clear,
    advance: g2,
    get isCancelled() {
      return r2.isCancelled;
    },
    message: (t2) => g2(0, t2)
  };
}
var SELECT_INSTRUCTIONS = [
  `${styleText2("dim", "\u2191/\u2193")} to navigate`,
  `${styleText2("dim", "Enter:")} confirm`
];
var c2 = (t2, o) => t2.includes(`
`) ? t2.split(`
`).map((d2) => o(d2)).join(`
`) : o(t2);
var select = (t2) => {
  const o = (n3, m2) => {
    if (n3 === void 0)
      return "";
    const s = n3.label ?? String(n3.value);
    switch (m2) {
      case "disabled":
        return `${styleText2("gray", S_RADIO_INACTIVE)} ${c2(s, (i2) => styleText2("gray", i2))}${n3.hint ? ` ${styleText2("dim", `(${n3.hint ?? "disabled"})`)}` : ""}`;
      case "selected":
        return `${c2(s, (i2) => styleText2("dim", i2))}`;
      case "active":
        return `${styleText2("green", S_RADIO_ACTIVE)} ${s}${n3.hint ? ` ${styleText2("dim", `(${n3.hint})`)}` : ""}`;
      case "cancelled":
        return `${c2(s, (i2) => styleText2(["strikethrough", "dim"], i2))}`;
      default:
        return `${styleText2("dim", S_RADIO_INACTIVE)} ${c2(s, (i2) => styleText2("dim", i2))}`;
    }
  }, d2 = t2.showInstructions ?? true;
  return new n2({
    options: t2.options,
    signal: t2.signal,
    input: t2.input,
    output: t2.output,
    initialValue: t2.initialValue,
    render() {
      const n3 = t2.withGuide ?? settings.withGuide, m2 = `${symbol(this.state)}  `, s = `${symbolBar(this.state)}  `, i2 = wrapTextWithPrefix(
        t2.output,
        t2.message,
        s,
        m2
      ), l$12 = `${n3 ? `${styleText2("gray", S_BAR)}
` : ""}${i2}
`;
      switch (this.state) {
        case "submit": {
          const r2 = n3 ? `${styleText2("gray", S_BAR)}  ` : "", a2 = wrapTextWithPrefix(
            t2.output,
            o(this.options[this.cursor], "selected"),
            r2
          );
          return `${l$12}${a2}`;
        }
        case "cancel": {
          const r2 = n3 ? `${styleText2("gray", S_BAR)}  ` : "", a2 = wrapTextWithPrefix(
            t2.output,
            o(this.options[this.cursor], "cancelled"),
            r2
          );
          return `${l$12}${a2}${n3 ? `
${styleText2("gray", S_BAR)}` : ""}`;
        }
        default: {
          const r2 = n3 ? `${styleText2("cyan", S_BAR)}  ` : "", a2 = l$12.split(`
`).length, $ = d2 ? formatInstructionFooter(SELECT_INSTRUCTIONS, n3, t2.output) : n3 ? [styleText2("cyan", S_BAR_END)] : [], f2 = $.join(`
`), b2 = $.length + 1;
          return `${l$12}${r2}${limitOptions({
            output: t2.output,
            cursor: this.cursor,
            options: this.options,
            maxItems: t2.maxItems,
            columnPadding: dist_default2(r2),
            rowPadding: a2 + b2,
            style: (g2, x2) => o(g2, g2.disabled ? "disabled" : x2 ? "active" : "inactive")
          }).join(`
${r2}`)}
${f2}
`;
        }
      }
    }
  }).prompt();
};
var selectKey = (i2) => {
  const d2 = (e, a2 = "inactive") => {
    if (e === void 0)
      return "";
    const n3 = e.label ?? String(e.value);
    return a2 === "disabled" ? `${styleText2("dim", ` ${e.value} `)} ${styleText2("gray", n3)}${e.hint ? ` ${styleText2("dim", `(${e.hint})`)}` : ""}` : a2 === "selected" ? `${styleText2("dim", n3)}` : a2 === "cancelled" ? `${styleText2(["strikethrough", "dim"], n3)}` : a2 === "active" ? `${styleText2(["bgCyan", "gray"], ` ${e.value} `)} ${n3}${e.hint ? ` ${styleText2("dim", `(${e.hint})`)}` : ""}` : `${styleText2(["gray", "bgWhite", "inverse"], ` ${e.value} `)} ${n3}${e.hint ? ` ${styleText2("dim", `(${e.hint})`)}` : ""}`;
  };
  return new c({
    options: i2.options,
    signal: i2.signal,
    input: i2.input,
    output: i2.output,
    initialValue: i2.initialValue,
    caseSensitive: i2.caseSensitive,
    render() {
      const e = i2.withGuide ?? settings.withGuide, a2 = wrapTextWithPrefix(
        i2.output,
        i2.message,
        e ? `${symbolBar(this.state)}  ` : "",
        `${symbol(this.state)}  `
      ), n3 = `${e ? `${styleText2("gray", S_BAR)}
` : ""}${a2}
`;
      switch (this.state) {
        case "submit": {
          const s = e ? `${styleText2("gray", S_BAR)}  ` : "", r2 = this.options.find((c3) => c3.value === this.value) ?? i2.options[0], $ = wrapTextWithPrefix(
            i2.output,
            d2(r2, "selected"),
            s
          );
          return `${n3}${$}`;
        }
        case "cancel": {
          const s = e ? `${styleText2("gray", S_BAR)}  ` : "", r2 = wrapTextWithPrefix(
            i2.output,
            d2(this.options[0], "cancelled"),
            s
          );
          return `${n3}${r2}${e ? `
${styleText2("gray", S_BAR)}` : ""}`;
        }
        default: {
          const s = e ? `${styleText2("cyan", S_BAR)}  ` : "", r2 = e ? styleText2("cyan", S_BAR_END) : "", $ = this.options.map(
            (c3, o) => wrapTextWithPrefix(
              i2.output,
              d2(
                c3,
                c3.disabled ? "disabled" : o === this.cursor ? "active" : "inactive"
              ),
              s
            )
          ).join(`
`);
          return `${n3}${$}
${r2}
`;
        }
      }
    }
  }).prompt();
};
var i = `${styleText2("gray", S_BAR)}  `;
var stream = {
  /** Write chunks with an optional `symbol` at the start of the message. */
  message: async (e, { symbol: l2 = styleText2("gray", S_BAR) } = {}) => {
    process.stdout.write(`${styleText2("gray", S_BAR)}
${l2}  `);
    let s = 3;
    for await (let r2 of e) {
      r2 = r2.replace(/\n/g, `
${i}`), r2.includes(`
`) && (s = 3 + stripVTControlCharacters(r2.slice(r2.lastIndexOf(`
`))).length);
      const o = stripVTControlCharacters(r2).length;
      s + o < process.stdout.columns ? (s += o, process.stdout.write(r2)) : (process.stdout.write(`
${i}${r2.trimStart()}`), s = 3 + stripVTControlCharacters(r2.trimStart()).length);
    }
    process.stdout.write(`
`);
  },
  /** Stream a message with the informational symbol. */
  info: (e) => stream.message(e, { symbol: styleText2("blue", S_INFO) }),
  /** Stream a message with the success symbol. */
  success: (e) => stream.message(e, { symbol: styleText2("green", S_SUCCESS) }),
  /** Stream a message with the step symbol. */
  step: (e) => stream.message(e, { symbol: styleText2("green", S_STEP_SUBMIT) }),
  /** Stream a message with the warning symbol. */
  warn: (e) => stream.message(e, { symbol: styleText2("yellow", S_WARN) }),
  /** Alias for `stream.warn()`. */
  warning: (e) => stream.warn(e),
  /** Stream a message with the error symbol. */
  error: (e) => stream.message(e, { symbol: styleText2("red", S_ERROR) })
};
var tasks = async (o, e) => {
  for (const t2 of o) {
    if (t2.enabled === false) continue;
    const s = spinner(e);
    s.start(t2.title);
    const n3 = await t2.task(s.message);
    s.stop(n3 || t2.title);
  }
};
var A = (l2) => l2.replace(/\x1b\[(?:\d+;)*\d*[ABCDEFGHfJKSTsu]|\x1b\[(s|u)/g, "");
var taskLog = (l2) => {
  const r2 = l2.output ?? process.stdout, O = getColumns(r2), i2 = styleText2("gray", S_BAR), p2 = l2.spacing ?? 1, k = 3, m2 = l2.retainLog === true, d2 = !isCI() && isTTY(r2);
  r2.write(`${i2}
`), r2.write(`${styleText2("green", S_STEP_SUBMIT)}  ${l2.title}
`);
  for (let e = 0; e < p2; e++)
    r2.write(`${i2}
`);
  const n3 = [
    {
      value: "",
      full: ""
    }
  ];
  let v = false;
  const f2 = (e) => {
    if (n3.length === 0)
      return;
    let s = 0;
    e && (s += p2 + 2);
    for (const t2 of n3) {
      const { value: o, result: a2 } = t2;
      let g2 = a2?.message ?? o;
      if (g2.length === 0)
        continue;
      a2 === void 0 && t2.header !== void 0 && t2.header !== "" && (g2 += `
${t2.header}`);
      const E3 = g2.split(`
`).reduce((b2, w2) => w2 === "" ? b2 + 1 : b2 + Math.ceil((w2.length + k) / O), 0);
      s += E3;
    }
    s > 0 && (s += 1, r2.write(erase.lines(s)));
  }, h = (e, s, t2) => {
    const o = t2 ? `${e.full}
${e.value}` : e.value;
    e.header !== void 0 && e.header !== "" && log.message(
      e.header.split(`
`).map((a2) => styleText2("bold", a2)),
      {
        output: r2,
        secondarySymbol: i2,
        symbol: i2,
        spacing: 0
      }
    ), log.message(
      o.split(`
`).map((a2) => styleText2("dim", a2)),
      {
        output: r2,
        secondarySymbol: i2,
        symbol: i2,
        spacing: s ?? p2
      }
    );
  }, T3 = () => {
    for (const e of n3) {
      const { header: s, value: t2, full: o } = e;
      (s === void 0 || s.length === 0) && t2.length === 0 || h(e, void 0, m2 === true && o.length > 0);
    }
  }, L = (e, s, t2) => {
    if (f2(false), (t2?.raw !== true || !v) && e.value !== "" && (e.value += `
`), e.value += A(s), v = t2?.raw === true, l2.limit !== void 0) {
      const o = e.value.split(`
`), a2 = o.length - l2.limit;
      if (a2 > 0) {
        const g2 = o.splice(0, a2);
        m2 && (e.full += (e.full === "" ? "" : `
`) + g2.join(`
`));
      }
      e.value = o.join(`
`);
    }
    d2 && y();
  }, y = () => {
    for (const e of n3)
      e.result ? e.result.status === "error" ? log.error(e.result.message, { output: r2, secondarySymbol: i2, spacing: 0 }) : log.success(e.result.message, { output: r2, secondarySymbol: i2, spacing: 0 }) : e.value !== "" && h(e, 0);
  }, B = (e, s) => {
    f2(false), e.result = s, d2 && y();
  };
  return {
    message(e, s) {
      L(n3[0], e, s);
    },
    group(e) {
      const s = {
        header: e,
        value: "",
        full: ""
      };
      return n3.push(s), {
        message(t2, o) {
          L(s, t2, o);
        },
        error(t2) {
          B(s, {
            status: "error",
            message: t2
          });
        },
        success(t2) {
          B(s, {
            status: "success",
            message: t2
          });
        }
      };
    },
    error(e, s) {
      f2(true), log.error(e, { output: r2, secondarySymbol: i2, spacing: 1 }), s?.showLog !== false && T3(), n3.splice(1, n3.length - 1), n3[0].value = "", n3[0].full = "";
    },
    success(e, s) {
      f2(true), log.success(e, { output: r2, secondarySymbol: i2, spacing: 1 }), s?.showLog === true && T3(), n3.splice(1, n3.length - 1), n3[0].value = "", n3[0].full = "";
    }
  };
};
var text = (t2) => new l({
  validate: t2.validate,
  placeholder: t2.placeholder,
  defaultValue: t2.defaultValue,
  initialValue: t2.initialValue,
  output: t2.output,
  signal: t2.signal,
  input: t2.input,
  render() {
    const r2 = t2?.withGuide ?? settings.withGuide, d2 = wrapTextWithPrefix(
      t2.output,
      t2.message,
      r2 ? `${symbolBar(this.state)}  ` : "",
      `${symbol(this.state)}  `
    ), l2 = `${r2 ? `${styleText2("gray", S_BAR)}
` : ""}${d2}
`, $ = t2.placeholder && t2.placeholder.length > 0 ? (
      // biome-ignore lint/style/noNonNullAssertion: guarded by placeholder.length > 0
      styleText2("inverse", t2.placeholder[0]) + styleText2("dim", t2.placeholder.slice(1))
    ) : styleText2(["inverse", "hidden"], "_"), o = this.userInput ? this.userInputWithCursor : $, s = this.value ?? "";
    switch (this.state) {
      case "validating": {
        const n3 = r2 ? `${styleText2("cyan", S_BAR)}  ` : "", i2 = r2 ? styleText2("cyan", S_BAR_END) : "", c3 = styleText2("dim", o), m2 = styleText2("dim", "Validating...");
        return `${l2}${n3}${c3}
${i2}  ${m2}
`;
      }
      case "error": {
        const n3 = this.error ? `  ${styleText2("yellow", this.error)}` : "", i2 = r2 ? `${styleText2("yellow", S_BAR)}  ` : "", c3 = r2 ? styleText2("yellow", S_BAR_END) : "";
        return `${l2.trim()}
${i2}${o}
${c3}${n3}
`;
      }
      case "submit": {
        const n3 = s ? `${r2 ? "  " : ""}${styleText2("dim", s)}` : "", i2 = r2 ? styleText2("gray", S_BAR) : "";
        return `${l2}${i2}${n3}`;
      }
      case "cancel": {
        const n3 = s ? `  ${styleText2(["strikethrough", "dim"], s)}` : "", i2 = r2 ? styleText2("gray", S_BAR) : "";
        return `${l2}${i2}${n3}${s.trim() ? `
${i2}` : ""}`;
      }
      default: {
        const n3 = r2 ? `${styleText2("cyan", S_BAR)}  ` : "", i2 = r2 ? styleText2("cyan", S_BAR_END) : "";
        return `${l2}${n3}${o}
${i2}
`;
      }
    }
  }
}).prompt();

// src/core/project/config-dir.ts
import { basename, dirname as dirname2, isAbsolute, join as join2, posix, resolve, win32 } from "node:path";

// src/core/contracts/errors.ts
var ERROR_TEXT = Object.freeze({
  NODE_TOO_OLD: "Context Mode needs Node 24.15.0 or newer; you have <v> (<file>). Fix: nvm install 24, or install it from https://nodejs.org; put it first on PATH, then restart the agent.",
  // #1328 D-NODE-OLD-1, #1530 D-1530-NODE-FILE-1
  NO_SQLITE: "node:sqlite failed to load. Fix: run ctx_doctor.",
  DB_GONE: "context.db is gone and its WAL file is still in place. Fix: run ctx_doctor once; it keeps the WAL file in a dated folder and starts a new index.",
  // D-ORPHAN-WAL-1
  NO_PROJECT: "Project source <kind> is missing. Fix: run ctx_doctor.",
  UNKNOWN_FIELD: 'Unknown field "<f>". Fix: use "queries".',
  TIMEOUT: "Timed out after <ms> ms. Fix: pass ctx_execute a larger timeoutMs, or background: true if you need no output.",
  // #1669 D-1669-EXEC-CEILING-1
  OUTPUT_TOO_LARGE: "Output passed <bytes> bytes, more than one call can index; the command was stopped. Fix: write the output to a file and read it in parts.",
  // #1611 D-1611-COLLECT-BOUND-1
  NO_GIT_BASH: "Git Bash not found. Fix: install Git for Windows.",
  // D-VT-WINBASH-1
  NO_RUNTIME: "No <lang> runtime on PATH. Fix: install it or pick another language.",
  FETCH_FAILED: "Fetch failed: <code>. Fix: check the URL or proxy.",
  SSRF: "Blocked private address <host>. Fix: use a public URL.",
  OUTSIDE_ROOT: "Path <p> is outside the project and the folders added to this session. Fix: use a path inside <root>, or add its folder to the session (Claude Code /add-dir, Codex --add-dir).",
  // #1398 D-1398-HOST-ROOTS-1
  INVALID_ARGS: "Invalid argument <field>. Fix: <action>.",
  ONE_OF_INPUT: "Pass exactly one of <names>. Fix: drop the extra field.",
  SPAWN_FAILED: "Failed to start the process: <detail>. Fix: check the command and PATH.",
  KILLED_BY_SIGNAL: "Killed by signal <sig>: the process started and the signal ended it. Fix: check what sent <sig> (the command itself, a memory limit or a timeout tool); the command and PATH are fine.",
  // #1605 D-1605-BATCH-SIGNAL-1
  DB_CORRUPT: "context.db failed integrity_check. Fix: run ctx_doctor.",
  SCHEMA_STALE: "context.db schema is version <found>, expected <want>. Fix: run ctx_doctor.",
  STORE_MIGRATING: "context.db moves from schema version <found> to <want> after this reply. Fix: call the tool again in a moment.",
  // #1597 D-1597-REBUILD-DEFER-1
  NO_GIT_DIR: "No git repository at <path>. Fix: run context-mode inside a git repository.",
  NO_HOME: "Env var <name> is not set. Fix: set <name> to your home directory.",
  PLUGIN_ROOT_MISSING: "Plugin root for <agent> not found at <path>. Fix: run ctx_upgrade.",
  // impl/07 §1 Errors
  BUNDLE_HASH_MISMATCH: "Fetched bundle hash does not match SHA256SUMS. Fix: run ctx_upgrade again.",
  // impl/07 §6 Errors
  CONFIG_PARSE_FAILED: "<agent> config at <path> did not parse as <format>. Fix: fix the syntax error and re-run ctx_upgrade."
  // impl/07 §2 Errors
});
var SCHEMA_NEWER_TEXT = "context.db schema is version <found>, newer than the <want> this context-mode reads; your data stays as it is. Fix: update this context-mode with its agent's own update command (ctx_doctor D1 names it), then restart the agent.";
function templateOf(code, vars) {
  if (code === "SCHEMA_STALE" && Number(vars.found) > Number(vars.want)) return SCHEMA_NEWER_TEXT;
  return ERROR_TEXT[code];
}
function formatError(code, vars) {
  const template = templateOf(code, vars);
  let out2 = "";
  let i2 = 0;
  while (i2 < template.length) {
    if (template[i2] !== "<") {
      out2 += template[i2];
      i2 += 1;
      continue;
    }
    let j2 = i2 + 1;
    while (j2 < template.length && template[j2] !== "<" && template[j2] !== ">") j2 += 1;
    if (j2 >= template.length) {
      out2 += template.slice(i2);
      break;
    }
    if (template[j2] === "<") {
      out2 += "<";
      i2 += 1;
      continue;
    }
    const name = template.slice(i2 + 1, j2);
    const value = vars[name];
    if (value === void 0) throw new Error("formatError: missing var " + name + " for " + code);
    out2 += String(value);
    i2 = j2 + 1;
  }
  return out2;
}
var CtxError = class extends Error {
  code;
  vars;
  constructor(code, vars) {
    super(formatError(code, vars ?? {}));
    this.code = code;
    this.vars = vars ?? {};
  }
  toLine() {
    return this.message;
  }
};

// src/core/project/config-dir.ts
var { existsSync: existsSync2, mkdirSync, readFileSync, readdirSync: readdirSync2, realpathSync } = process.getBuiltinModule("node:fs");
function homeDirOf(env, platform = process.platform) {
  const set2 = (v) => v !== void 0 && v !== "";
  if (platform === "win32") {
    if (set2(env.USERPROFILE)) return env.USERPROFILE;
    if (set2(env.HOMEDRIVE) && set2(env.HOMEPATH)) return env.HOMEDRIVE + env.HOMEPATH;
    return set2(env.HOME) ? env.HOME : null;
  }
  if (set2(env.HOME)) return env.HOME;
  return set2(env.USERPROFILE) ? env.USERPROFILE : null;
}
function codexDirOf(env, home) {
  const dir = env[CODEX_HOME_ENV];
  return dir !== void 0 && dir !== "" ? dir : join2(home, ...AGENT_HOME_DIR.codex);
}
function codexPluginHomeOf(bundleDir) {
  let dir = resolve(bundleDir);
  while (dirname2(dir) !== dir) {
    const up = dirname2(dir);
    if (basename(dir) === PLUGIN_CACHE_DIR_NAME && basename(up) === HOST_PLUGINS_DIR_NAME) return dirname2(up);
    dir = up;
  }
  return null;
}
function copilotDirOf(env, home) {
  const dir = env[COPILOT_HOME_ENV];
  return dir !== void 0 && dir !== "" ? dir : join2(home, ...AGENT_HOME_DIR["copilot-cli"]);
}
function geminiDirOf(env, home) {
  const dir = env[GEMINI_CLI_HOME_ENV];
  return join2(dir !== void 0 && dir !== "" ? dir : home, ...AGENT_HOME_DIR.gemini);
}
function kiroDirOf(env, home, platform = process.platform) {
  const p2 = platform === "win32" ? win32 : posix;
  const fallback = p2.join(home, ...AGENT_HOME_DIR.kiro);
  const dir = env[KIRO_HOME_ENV]?.trim();
  if (dir === void 0 || dir === "" || !p2.isAbsolute(dir)) return fallback;
  if (platform === "win32" && p2.parse(dir).root.length < 2) return fallback;
  const abs = p2.resolve(dir);
  const real2 = platform === process.platform ? realOrSelf : (x2) => x2;
  const target = real2(abs);
  if (p2.parse(target).root === target) return fallback;
  const up = p2.relative(target, real2(p2.resolve(home)));
  if (!p2.isAbsolute(up) && up.split(p2.sep)[0] !== "..") return fallback;
  return abs;
}
function realOrSelf(path18) {
  const tail = [];
  for (let at = path18; ; ) {
    try {
      return join2(realpathSync.native(at), ...tail.reverse());
    } catch {
      const up = dirname2(at);
      if (up === at) return path18;
      tail.push(basename(at));
      at = up;
    }
  }
}
function claudeDirOf(env, home) {
  const dir = env[CLAUDE_CONFIG_DIR_ENV];
  return dir !== void 0 && dir !== "" ? dir : join2(home, ...AGENT_HOME_DIR["claude-code"]);
}
function claudeProfileEnv(env, platform = process.platform) {
  const dir = env[CLAUDE_CONFIG_DIR_ENV];
  if (dir === void 0 || dir === "" || platform === "win32") return "";
  return `${CLAUDE_CONFIG_DIR_ENV}='${dir.split("'").join(`'"'"'`)}' `;
}
function opencodeDirOf(env, home) {
  const own2 = env[OPENCODE_CONFIG_DIR_ENV];
  if (own2 !== void 0 && own2 !== "") return own2;
  const xdg = env[XDG_CONFIG_HOME_ENV];
  if (xdg !== void 0 && xdg !== "") return join2(xdg, AGENT_HOME_DIR.opencode[AGENT_HOME_DIR.opencode.length - 1]);
  return join2(home, ...AGENT_HOME_DIR.opencode);
}
function opencodeCacheDirOf(env, home) {
  const name = AGENT_HOME_DIR.opencode[AGENT_HOME_DIR.opencode.length - 1];
  const xdg = env[XDG_CACHE_HOME_ENV];
  return xdg !== void 0 && xdg !== "" ? join2(xdg, name) : join2(home, ...OPENCODE_CACHE_HOME_SEGS, name);
}
function piAgentDirOf(env, home) {
  const dir = env[PI_AGENT_DIR_ENV];
  return dir !== void 0 && dir !== "" ? dir : join2(home, ...AGENT_HOME_DIR.pi, PI_AGENT_DIR);
}
function ompConfigRootOf(env, home) {
  const dir = env[PI_CONFIG_DIR_ENV];
  return dir !== void 0 && dir !== "" ? join2(home, dir) : join2(home, ...AGENT_HOME_DIR.omp);
}
function ompAgentDirOf(env, home) {
  return join2(ompConfigRootOf(env, home), PI_AGENT_DIR);
}
function vscodeUserDirOf(env, home, platform = process.platform) {
  const set2 = (v) => v !== void 0 && v !== "";
  const p2 = platform === "win32" ? win32 : posix;
  if (platform === "win32") return p2.join(set2(env[APPDATA_ENV]) ? env[APPDATA_ENV] : p2.join(home, "AppData", "Roaming"), ...VSCODE_USER_DIR_SEGMENTS);
  if (platform === "darwin") return p2.join(home, "Library", "Application Support", ...VSCODE_USER_DIR_SEGMENTS);
  return p2.join(set2(env[XDG_CONFIG_HOME_ENV]) ? env[XDG_CONFIG_HOME_ENV] : p2.join(home, ".config"), ...VSCODE_USER_DIR_SEGMENTS);
}
function ownMcpFileOf(agent, file, env, home) {
  if (agent === "kiro") return join2(kiroDirOf(env, home), ...file.slice(1));
  return agent === "vscode" ? join2(vscodeUserDirOf(env, home), ...file) : join2(home, ...file);
}
var HOME_MARK = "~";
function dataRootOf(env, home) {
  const dir = env[DATA_DIR_ENV];
  if (dir === void 0 || dir === "") return join2(home, DATA_ROOT.slice(1));
  if (isAbsolute(dir)) return resolve(dir);
  const base = home !== "" ? home : homeDirOf(env);
  if (base === null) return resolve(dir);
  const rest = dir === HOME_MARK ? "" : dir.startsWith(HOME_MARK + "/") || dir.startsWith(HOME_MARK + "\\") ? dir.slice(HOME_MARK.length + 1) : dir;
  return resolve(base, rest);
}

// src/core/ops/doctor-issue.ts
import { spawnSync as spawnSync2 } from "node:child_process";
import { closeSync as closeSync2, existsSync as existsSync12, fstatSync, mkdirSync as mkdirSync4, openSync as openSync2, readFileSync as readFileSync9, readSync as readSync2, realpathSync as realpathSync7, writeFileSync as writeFileSync2 } from "node:fs";
import { delimiter, dirname as dirname8, join as join13 } from "node:path";

// src/core/hooks/fallback.ts
import { join as join5, resolve as resolve4 } from "node:path";

// src/core/policy/read-media.ts
import { extname } from "node:path";
var { closeSync, openSync, readSync } = process.getBuiltinModule("node:fs");

// src/core/policy/own-file.ts
import { extname as extname2, join as join4, resolve as resolve3, sep as sep2 } from "node:path";

// src/core/project/contain.ts
import { isAbsolute as isAbsolute2, join as join3, relative, resolve as resolve2, sep } from "node:path";
var { lstatSync: lstatSync2, realpathSync: realpathSync2 } = process.getBuiltinModule("node:fs");
function components(p2) {
  return p2.split(sep).filter((c3) => c3 !== "");
}
function reachedThroughLink(root, p2) {
  const rel = relative(root, p2);
  const steps = components(rel);
  if (rel === "" || steps[0] === ".." || rel === p2) return false;
  let at = root;
  for (const step of steps) {
    at = join3(at, step);
    try {
      if (lstatSync2(at).isSymbolicLink()) return true;
    } catch {
      return false;
    }
  }
  return false;
}

// src/core/policy/own-file.ts
var { readdirSync: readdirSync3, realpathSync: realpathSync3 } = process.getBuiltinModule("node:fs");

// src/core/hooks/fallback.ts
var fs = process.getBuiltinModule("node:fs");
function nodeTooOld(version) {
  const a2 = (version.startsWith("v") ? version.slice(1) : version).split(".");
  const b2 = NODE_MIN.split(".");
  for (let i2 = 0; i2 < b2.length; i2++) {
    const x2 = Number(a2[i2] ?? 0) || 0;
    const y = Number(b2[i2]);
    if (x2 !== y) return x2 < y;
  }
  return false;
}

// src/core/sandbox/path-entries.ts
function pathEntries(value, platform = process.platform, delimiter2 = platform === "win32" ? ";" : ":") {
  const win = platform === "win32";
  return value.split(delimiter2).map((e) => win && e.length >= 2 && e.startsWith('"') && e.endsWith('"') ? e.slice(1, -1) : e).filter(Boolean);
}
function envValue(env, name, platform = process.platform) {
  const exact = env[name];
  if (exact !== void 0 || platform !== "win32") return exact;
  const upper = name.toUpperCase();
  const key = Object.keys(env).find((k) => k.toUpperCase() === upper);
  return key === void 0 ? void 0 : env[key];
}

// src/core/sandbox/runtimes.ts
import { accessSync, constants as fsConstants, statSync } from "node:fs";
import path3 from "node:path";

// src/core/sandbox/app-alias.ts
import { spawnSync } from "node:child_process";
import { lstatSync as lstatSync3 } from "node:fs";
import path2 from "node:path";

// src/core/sandbox/runtimes.ts
var WIN_STARTABLE_EXT = Object.freeze([".exe", ".com"]);

// src/core/sandbox/spawn.ts
import { spawn as spawn2 } from "node:child_process";
import path4 from "node:path";

// src/core/sandbox/kill.ts
import { spawn } from "node:child_process";

// src/core/sandbox/spawn.ts
var NOT_STARTED = Object.freeze({ stdout: Buffer.alloc(0), stderr: Buffer.alloc(0), exitCode: null, killed: null });

// src/core/store/schema.ts
var PRAGMAS = `
PRAGMA busy_timeout = ${DB_TIMEOUT_MS};
PRAGMA journal_mode = WAL;
`;
var FTS_TOKENIZE = "tokenize = 'porter unicode61 remove_diacritics 2'";
var FTS_TOKENIZE_V1 = "tokenize = 'unicode61 remove_diacritics 2'";
var DDL = `
CREATE TABLE IF NOT EXISTS events (
  seq            INTEGER PRIMARY KEY AUTOINCREMENT,
  session_id     TEXT NOT NULL,
  worktree       TEXT NOT NULL,
  agent          TEXT NOT NULL,
  kind           TEXT NOT NULL CHECK (kind IN ('prompt','edit','cmd','toolerr','index','cost','decision')),
  tool           TEXT,
  key            TEXT,
  path           TEXT,
  ok             INTEGER,
  exit_code      INTEGER,
  bytes          INTEGER,
  body           TEXT,
  turn           INTEGER NOT NULL,
  sandbox_bytes  INTEGER NOT NULL DEFAULT 0,
  returned_bytes INTEGER NOT NULL DEFAULT 0,
  created_at     INTEGER NOT NULL,
  accessed_at    INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_events_session_kind_seq ON events(session_id, kind, seq);
CREATE INDEX IF NOT EXISTS idx_events_session_kind_key_seq ON events(session_id, kind, key, seq);

CREATE TABLE IF NOT EXISTS sources (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  session_id  TEXT NOT NULL,
  worktree    TEXT NOT NULL,
  agent       TEXT NOT NULL,
  kind        TEXT NOT NULL CHECK (kind IN ('path','content','url')),
  label       TEXT NOT NULL,
  bytes_total INTEGER NOT NULL,
  chunk_count INTEGER NOT NULL,
  created_ts  INTEGER NOT NULL,
  created_at  TEXT NOT NULL,
  accessed_ts INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_sources_accessed ON sources(accessed_ts);

CREATE VIRTUAL TABLE IF NOT EXISTS chunks USING fts5(
  source_id UNINDEXED,
  session_id UNINDEXED,
  worktree UNINDEXED,
  agent UNINDEXED,
  ord UNINDEXED,
  body,
  ${FTS_TOKENIZE_V1}
);

CREATE TABLE IF NOT EXISTS meta (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
`;
var DDL_V3 = `
CREATE VIRTUAL TABLE chunks_v3 USING fts5(
  source_id UNINDEXED,
  session_id UNINDEXED,
  worktree UNINDEXED,
  agent UNINDEXED,
  ord UNINDEXED,
  body,
  title,
  ${FTS_TOKENIZE}
);
INSERT INTO chunks_v3(rowid, source_id, session_id, worktree, agent, ord, body, title)
  SELECT rowid, source_id, session_id, worktree, agent, ord, body, '' FROM chunks;
DROP TABLE chunks;
ALTER TABLE chunks_v3 RENAME TO chunks;
`;
var DDL_V5 = `
CREATE VIRTUAL TABLE line_units USING fts5(
  body,
  source_id UNINDEXED,
  session_id UNINDEXED,
  ord UNINDEXED,
  ${FTS_TOKENIZE}
);
`;

// src/core/store/db.ts
var { existsSync: existsSync3, linkSync, mkdirSync: mkdirSync2, renameSync, rmSync, statSync: statSync2 } = process.getBuiltinModule("node:fs");

// src/core/ops/doctor-config.ts
import { existsSync as existsSync11, readdirSync as readdirSync6, readFileSync as readFileSync8 } from "node:fs";
import { dirname as dirname7, isAbsolute as isAbsolute5, join as join12, resolve as resolve5 } from "node:path";

// src/core/ops/host-text.ts
var BOM_CODE = 65279;
var CR_CODE = 13;
var CRLF = "\r\n";
var LF = "\n";
function hostLayout(raw) {
  let crlf = 0;
  let lf = 0;
  for (let i2 = raw.indexOf(LF); i2 >= 0; i2 = raw.indexOf(LF, i2 + 1)) {
    if (i2 > 0 && raw.charCodeAt(i2 - 1) === CR_CODE) crlf += 1;
    else lf += 1;
  }
  return { bom: raw.length > 0 && raw.charCodeAt(0) === BOM_CODE, crlf: crlf > 0 && crlf >= lf };
}
function hostText(raw) {
  const bare = raw.length > 0 && raw.charCodeAt(0) === BOM_CODE ? raw.slice(1) : raw;
  return bare.indexOf(CRLF) < 0 ? bare : bare.split(CRLF).join(LF);
}
function withLayout(text2, layout) {
  const eol = layout.crlf ? text2.split(LF).join(CRLF) : text2;
  return layout.bom ? String.fromCharCode(BOM_CODE) + eol : eol;
}

// src/core/ops/detect-v1.ts
import { existsSync as existsSync6, opendirSync, readdirSync as readdirSync4, readFileSync as readFileSync3 } from "node:fs";
import { tmpdir } from "node:os";
import { join as join8 } from "node:path";

// src/core/ops/host-config.ts
import { existsSync as existsSync5, readFileSync as readFileSync2 } from "node:fs";
import { dirname as dirname4, join as join7 } from "node:path";

// node_modules/eslint-visitor-keys/lib/visitor-keys.js
var KEYS2 = {
  ArrayExpression: ["elements"],
  ArrayPattern: ["elements"],
  ArrowFunctionExpression: ["params", "body"],
  AssignmentExpression: ["left", "right"],
  AssignmentPattern: ["left", "right"],
  AwaitExpression: ["argument"],
  BinaryExpression: ["left", "right"],
  BlockStatement: ["body"],
  BreakStatement: ["label"],
  CallExpression: ["callee", "arguments"],
  CatchClause: ["param", "body"],
  ChainExpression: ["expression"],
  ClassBody: ["body"],
  ClassDeclaration: ["id", "superClass", "body"],
  ClassExpression: ["id", "superClass", "body"],
  ConditionalExpression: ["test", "consequent", "alternate"],
  ContinueStatement: ["label"],
  DebuggerStatement: [],
  DoWhileStatement: ["body", "test"],
  EmptyStatement: [],
  ExperimentalRestProperty: ["argument"],
  ExperimentalSpreadProperty: ["argument"],
  ExportAllDeclaration: ["exported", "source", "attributes"],
  ExportDefaultDeclaration: ["declaration"],
  ExportNamedDeclaration: [
    "declaration",
    "specifiers",
    "source",
    "attributes"
  ],
  ExportSpecifier: ["local", "exported"],
  ExpressionStatement: ["expression"],
  ForInStatement: ["left", "right", "body"],
  ForOfStatement: ["left", "right", "body"],
  ForStatement: ["init", "test", "update", "body"],
  FunctionDeclaration: ["id", "params", "body"],
  FunctionExpression: ["id", "params", "body"],
  Identifier: [],
  IfStatement: ["test", "consequent", "alternate"],
  ImportAttribute: ["key", "value"],
  ImportDeclaration: ["specifiers", "source", "attributes"],
  ImportDefaultSpecifier: ["local"],
  ImportExpression: ["source", "options"],
  ImportNamespaceSpecifier: ["local"],
  ImportSpecifier: ["imported", "local"],
  JSXAttribute: ["name", "value"],
  JSXClosingElement: ["name"],
  JSXClosingFragment: [],
  JSXElement: ["openingElement", "children", "closingElement"],
  JSXEmptyExpression: [],
  JSXExpressionContainer: ["expression"],
  JSXFragment: ["openingFragment", "children", "closingFragment"],
  JSXIdentifier: [],
  JSXMemberExpression: ["object", "property"],
  JSXNamespacedName: ["namespace", "name"],
  JSXOpeningElement: ["name", "attributes"],
  JSXOpeningFragment: [],
  JSXSpreadAttribute: ["argument"],
  JSXSpreadChild: ["expression"],
  JSXText: [],
  LabeledStatement: ["label", "body"],
  Literal: [],
  LogicalExpression: ["left", "right"],
  MemberExpression: ["object", "property"],
  MetaProperty: ["meta", "property"],
  MethodDefinition: ["key", "value"],
  NewExpression: ["callee", "arguments"],
  ObjectExpression: ["properties"],
  ObjectPattern: ["properties"],
  PrivateIdentifier: [],
  Program: ["body"],
  Property: ["key", "value"],
  PropertyDefinition: ["key", "value"],
  RestElement: ["argument"],
  ReturnStatement: ["argument"],
  SequenceExpression: ["expressions"],
  SpreadElement: ["argument"],
  StaticBlock: ["body"],
  Super: [],
  SwitchCase: ["test", "consequent"],
  SwitchStatement: ["discriminant", "cases"],
  TaggedTemplateExpression: ["tag", "quasi"],
  TemplateElement: [],
  TemplateLiteral: ["quasis", "expressions"],
  ThisExpression: [],
  ThrowStatement: ["argument"],
  TryStatement: ["block", "handler", "finalizer"],
  UnaryExpression: ["argument"],
  UpdateExpression: ["argument"],
  VariableDeclaration: ["declarations"],
  VariableDeclarator: ["id", "init"],
  WhileStatement: ["test", "body"],
  WithStatement: ["object", "body"],
  YieldExpression: ["argument"]
};
var NODE_TYPES = Object.keys(KEYS2);
for (const type of NODE_TYPES) {
  Object.freeze(KEYS2[type]);
}
Object.freeze(KEYS2);
var visitor_keys_default = KEYS2;

// node_modules/eslint-visitor-keys/lib/index.js
function unionWith(additionalKeys) {
  const retv = (
    /** @type {{ [type: string]: ReadonlyArray<string> }} */
    Object.assign({}, visitor_keys_default)
  );
  for (const type of Object.keys(additionalKeys)) {
    if (Object.hasOwn(retv, type)) {
      const keys = new Set(additionalKeys[type]);
      for (const key of retv[type]) {
        keys.add(key);
      }
      retv[type] = Object.freeze(Array.from(keys));
    } else {
      retv[type] = Object.freeze(Array.from(additionalKeys[type]));
    }
  }
  return Object.freeze(retv);
}

// node_modules/toml-eslint-parser/lib/index.mjs
function last(arr) {
  return arr[arr.length - 1] ?? null;
}
function toKeyName(node) {
  return node.type === "TOMLBare" ? node.name : node.value;
}
var TOMLVerImpl = class {
  constructor(major, minor) {
    this.major = major;
    this.minor = minor;
  }
  lt(major, minor) {
    return this.major < major || this.major === major && this.minor < minor;
  }
  gte(major, minor) {
    return this.major > major || this.major === major && this.minor >= minor;
  }
};
var TOML_VERSION_1_0 = new TOMLVerImpl(1, 0);
var TOML_VERSION_1_1 = new TOMLVerImpl(1, 1);
var DEFAULT_TOML_VERSION = TOML_VERSION_1_1;
var SUPPORTED_TOML_VERSIONS = {
  "1.0": TOML_VERSION_1_0,
  "1.0.0": TOML_VERSION_1_0,
  "1.1": TOML_VERSION_1_1,
  "1.1.0": TOML_VERSION_1_1,
  latest: TOML_VERSION_1_1,
  next: TOML_VERSION_1_1
};
function getTOMLVer(v) {
  return v && SUPPORTED_TOML_VERSIONS[v] || DEFAULT_TOML_VERSION;
}
var MESSAGES = {
  "unterminated-string": "Unterminated string constant",
  "unterminated-table-key": "Unterminated table-key",
  "unterminated-array": "Unterminated array",
  "unterminated-inline-table": "Unterminated inline table",
  "missing-key": "Empty bare keys are not allowed",
  "missing-newline": "Must be a newline",
  "missing-equals-sign": "Expected equal (=) token",
  "missing-value": "Unspecified values are invalid",
  "missing-comma": "Expected comma (,) token",
  "dupe-keys": "Defining a key multiple times is invalid",
  "unexpected-char": "Unexpected character",
  "unexpected-token": "Unexpected token",
  "invalid-control-character": "Control characters (codes < 0x1f and 0x7f) are not allowed",
  "invalid-comment-character": "Invalid code point {{cp}} within comments",
  "invalid-key-value-newline": "The key, equals sign, and value must be on the same line",
  "invalid-inline-table-newline": "No newlines are allowed between the curly braces unless they are valid within a value",
  "invalid-underscore": "Underscores are allowed between digits",
  "invalid-space": "Unexpected spaces",
  "invalid-three-quotes": "Three or more quotes are not permitted",
  "invalid-date": "Unexpected invalid date",
  "invalid-time": "Unexpected invalid time",
  "invalid-leading-zero": "Leading zeros are not allowed",
  "invalid-trailing-comma-in-inline-table": "Trailing comma is not permitted in an inline table",
  "invalid-char-in-escape-sequence": "Invalid character in escape sequence",
  "invalid-consecutive-dots-in-key": "Consecutive dots are not permitted in keys",
  "invalid-code-point": "Invalid code point {{cp}}",
  "invalid-trailing-dot-in-key": "Keys cannot end with a dot",
  "invalid-leading-dot-in-key": "Keys cannot start with a dot"
};
function getMessage(code, data) {
  if (data) return MESSAGES[code].replace(/\{\{(.*?)\}\}/gu, (_2, name$2) => {
    if (name$2 in data) return data[name$2];
    return `{{${name$2}}}`;
  });
  return MESSAGES[code];
}
var ParseError = class extends SyntaxError {
  /**
  * Initialize this ParseError instance.
  *
  */
  constructor(code, offset, line, column, data) {
    super(getMessage(code, data));
    this.index = offset;
    this.lineNumber = line;
    this.column = column;
  }
};
var CodePoint = {
  EOF: -1,
  NULL: 0,
  SOH: 1,
  BACKSPACE: 8,
  TABULATION: 9,
  LINE_FEED: 10,
  FORM_FEED: 12,
  CARRIAGE_RETURN: 13,
  ESCAPE: 27,
  SO: 14,
  US: 31,
  SPACE: 32,
  QUOTATION_MARK: 34,
  HASH: 35,
  SINGLE_QUOTE: 39,
  PLUS_SIGN: 43,
  COMMA: 44,
  DASH: 45,
  DOT: 46,
  DIGIT_0: 48,
  DIGIT_1: 49,
  DIGIT_2: 50,
  DIGIT_3: 51,
  DIGIT_7: 55,
  DIGIT_9: 57,
  COLON: 58,
  EQUALS_SIGN: 61,
  LATIN_CAPITAL_A: 65,
  LATIN_CAPITAL_E: 69,
  LATIN_CAPITAL_F: 70,
  LATIN_CAPITAL_T: 84,
  LATIN_CAPITAL_U: 85,
  LATIN_CAPITAL_Z: 90,
  LEFT_BRACKET: 91,
  BACKSLASH: 92,
  RIGHT_BRACKET: 93,
  UNDERSCORE: 95,
  LATIN_SMALL_A: 97,
  LATIN_SMALL_B: 98,
  LATIN_SMALL_E: 101,
  LATIN_SMALL_F: 102,
  LATIN_SMALL_I: 105,
  LATIN_SMALL_L: 108,
  LATIN_SMALL_N: 110,
  LATIN_SMALL_O: 111,
  LATIN_SMALL_R: 114,
  LATIN_SMALL_S: 115,
  LATIN_SMALL_T: 116,
  LATIN_SMALL_U: 117,
  LATIN_SMALL_X: 120,
  LATIN_SMALL_Z: 122,
  LEFT_BRACE: 123,
  RIGHT_BRACE: 125,
  TILDE: 126,
  DELETE: 127,
  PAD: 128,
  SUPERSCRIPT_TWO: 178,
  SUPERSCRIPT_THREE: 179,
  SUPERSCRIPT_ONE: 185,
  VULGAR_FRACTION_ONE_QUARTER: 188,
  VULGAR_FRACTION_THREE_QUARTERS: 190,
  LATIN_CAPITAL_LETTER_A_WITH_GRAVE: 192,
  LATIN_CAPITAL_LETTER_O_WITH_DIAERESIS: 214,
  LATIN_CAPITAL_LETTER_O_WITH_STROKE: 216,
  LATIN_SMALL_LETTER_O_WITH_DIAERESIS: 246,
  LATIN_SMALL_LETTER_O_WITH_STROKE: 248,
  GREEK_SMALL_REVERSED_DOTTED_LUNATE_SIGMA_SYMBOL: 891,
  GREEK_CAPITAL_LETTER_YOT: 895,
  CP_1FFF: 8191,
  ZERO_WIDTH_NON_JOINER: 8204,
  ZERO_WIDTH_JOINER: 8205,
  UNDERTIE: 8255,
  CHARACTER_TIE: 8256,
  SUPERSCRIPT_ZERO: 8304,
  CP_218F: 8591,
  CIRCLED_DIGIT_ONE: 9312,
  NEGATIVE_CIRCLED_DIGIT_ZERO: 9471,
  GLAGOLITIC_CAPITAL_LETTER_AZU: 11264,
  CP_2FEF: 12271,
  IDEOGRAPHIC_COMMA: 12289,
  CP_D7FF: 55295,
  CP_E000: 57344,
  CJK_COMPATIBILITY_IDEOGRAPH_F900: 63744,
  ARABIC_LIGATURE_SALAAMUHU_ALAYNAA: 64975,
  ARABIC_LIGATURE_SALLA_USED_AS_KORANIC_STOP_SIGN_ISOLATED_FORM: 65008,
  REPLACEMENT_CHARACTER: 65533,
  LINEAR_B_SYLLABLE_B008_A: 65536,
  CP_EFFFF: 983039,
  CP_10FFFF: 1114111
};
function isControl(cp) {
  return cp >= CodePoint.NULL && cp <= CodePoint.US;
}
function isWhitespace(cp) {
  return cp === CodePoint.TABULATION || cp === CodePoint.SPACE;
}
function isEOL(cp) {
  return cp === CodePoint.LINE_FEED || cp === CodePoint.CARRIAGE_RETURN;
}
function isUpperLetter(cp) {
  return cp >= CodePoint.LATIN_CAPITAL_A && cp <= CodePoint.LATIN_CAPITAL_Z;
}
function isLowerLetter(cp) {
  return cp >= CodePoint.LATIN_SMALL_A && cp <= CodePoint.LATIN_SMALL_Z;
}
function isLetter(cp) {
  return isLowerLetter(cp) || isUpperLetter(cp);
}
function isDigit(cp) {
  return cp >= CodePoint.DIGIT_0 && cp <= CodePoint.DIGIT_9;
}
function isHexDig(cp) {
  return isDigit(cp) || cp >= CodePoint.LATIN_SMALL_A && cp <= CodePoint.LATIN_SMALL_F || cp >= CodePoint.LATIN_CAPITAL_A && cp <= CodePoint.LATIN_CAPITAL_F;
}
function isOctalDig(cp) {
  return cp >= CodePoint.DIGIT_0 && cp <= CodePoint.DIGIT_7;
}
function isUnicodeScalarValue(cp) {
  return cp >= 0 && cp <= 55295 || cp >= 57344 && cp <= 1114111;
}
function sortedLastIndex(array, value) {
  let low = 0;
  let high = array.length;
  while (low < high) {
    const mid = low + high >>> 1;
    const val = array[mid];
    if (val === value) return mid + 1;
    if (val < value) low = mid + 1;
    else high = mid;
  }
  return low;
}
var Locations = class {
  constructor() {
    this.offsets = [];
  }
  addOffset(offset) {
    for (let i2 = this.offsets.length - 1; i2 >= 0; i2--) {
      const element = this.offsets[i2];
      if (element === offset) return;
      if (element < offset) break;
    }
    this.offsets.push(offset);
  }
  /**
  * Calculate the location of the given index.
  * @param index The index to calculate their location.
  * @returns The location of the index.
  */
  getLocFromIndex(offset) {
    const line = sortedLastIndex(this.offsets, offset) + 1;
    return {
      line,
      column: offset - (line === 1 ? 0 : this.offsets[line - 2])
    };
  }
};
var CodePointIterator = class {
  /**
  * Initialize this char iterator.
  */
  constructor(text2) {
    this.locs = new Locations();
    this.lastCodePoint = CodePoint.NULL;
    this.start = -1;
    this.end = 0;
    this.text = text2;
  }
  next() {
    if (this.lastCodePoint === CodePoint.EOF) return CodePoint.EOF;
    return this.lastCodePoint = this.moveAt(this.end);
  }
  getLocFromIndex(index) {
    return this.locs.getLocFromIndex(index);
  }
  eat(cp) {
    if (this.text.codePointAt(this.end) === cp) {
      this.next();
      return true;
    }
    return false;
  }
  moveAt(offset) {
    this.start = this.end = offset;
    const cp = this.text.codePointAt(this.start) ?? CodePoint.EOF;
    if (cp === CodePoint.EOF) {
      this.end = this.start;
      return cp;
    }
    this.end += cp >= 65536 ? 2 : 1;
    if (cp === CodePoint.LINE_FEED) this.locs.addOffset(this.end);
    else if (cp === CodePoint.CARRIAGE_RETURN) {
      if (this.text.codePointAt(this.end) === CodePoint.LINE_FEED) {
        this.end++;
        this.locs.addOffset(this.end);
      }
      return CodePoint.LINE_FEED;
    }
    return cp;
  }
};
var HAS_BIGINT = typeof BigInt !== "undefined";
var RADIX_PREFIXES = {
  16: "0x",
  10: "",
  8: "0o",
  2: "0b"
};
var ESCAPES_1_0 = {
  [CodePoint.QUOTATION_MARK]: CodePoint.QUOTATION_MARK,
  [CodePoint.BACKSLASH]: CodePoint.BACKSLASH,
  [CodePoint.LATIN_SMALL_B]: CodePoint.BACKSPACE,
  [CodePoint.LATIN_SMALL_F]: CodePoint.FORM_FEED,
  [CodePoint.LATIN_SMALL_N]: CodePoint.LINE_FEED,
  [CodePoint.LATIN_SMALL_R]: CodePoint.CARRIAGE_RETURN,
  [CodePoint.LATIN_SMALL_T]: CodePoint.TABULATION
};
var ESCAPES_LATEST = {
  ...ESCAPES_1_0,
  [CodePoint.LATIN_SMALL_E]: CodePoint.ESCAPE
};
var Tokenizer = class {
  /**
  * Initialize this tokenizer.
  */
  constructor(text2, parserOptions) {
    this.backCode = false;
    this.lastCodePoint = CodePoint.NULL;
    this.state = "DATA";
    this.token = null;
    this.tokenStart = -1;
    this.valuesEnabled = false;
    this.text = text2;
    this.parserOptions = parserOptions || {};
    this.codePointIterator = new CodePointIterator(text2);
    this.tomlVersion = getTOMLVer(this.parserOptions.tomlVersion);
    this.ESCAPES = this.tomlVersion.gte(1, 1) ? ESCAPES_LATEST : ESCAPES_1_0;
  }
  get start() {
    return this.codePointIterator.start;
  }
  get end() {
    return this.codePointIterator.end;
  }
  getLocFromIndex(index) {
    return this.codePointIterator.getLocFromIndex(index);
  }
  /**
  * Report an invalid character error.
  */
  reportParseError(code, data) {
    const offset = this.codePointIterator.start;
    const loc = this.codePointIterator.getLocFromIndex(offset);
    throw new ParseError(code, offset, loc.line, loc.column, data);
  }
  /**
  * Get the next token.
  */
  nextToken() {
    let token = this.token;
    if (token != null) {
      this.token = null;
      return token;
    }
    let cp = this.lastCodePoint;
    while (cp !== CodePoint.EOF && !this.token) {
      cp = this.nextCode();
      const nextState = this[this.state](cp);
      if (!nextState) throw new Error(`Unknown error: pre state=${this.state}`);
      this.state = nextState;
    }
    token = this.token;
    this.token = null;
    return token;
  }
  /**
  * Get the next code point.
  */
  nextCode() {
    if (this.lastCodePoint === CodePoint.EOF) return CodePoint.EOF;
    if (this.backCode) {
      this.backCode = false;
      return this.lastCodePoint;
    }
    return this.lastCodePoint = this.codePointIterator.next();
  }
  /**
  * Eat the next code point.
  */
  eatCode(cp) {
    if (this.lastCodePoint === CodePoint.EOF) return false;
    if (this.backCode) {
      if (this.lastCodePoint === cp) {
        this.backCode = false;
        return true;
      }
      return false;
    }
    return this.codePointIterator.eat(cp);
  }
  /**
  * Moves the character position to the given position.
  */
  moveAt(loc) {
    if (this.backCode) this.backCode = false;
    this.lastCodePoint = this.codePointIterator.moveAt(loc);
  }
  /**
  * Back the current code point as the given state.
  */
  back(state) {
    this.backCode = true;
    return state;
  }
  punctuatorToken() {
    this.startToken();
    this.endToken("Punctuator", "end");
  }
  startToken() {
    this.tokenStart = this.codePointIterator.start;
  }
  /**
  * Commit the current token.
  */
  endToken(type, pos, option1, option2) {
    const { tokenStart } = this;
    const end = this.codePointIterator[pos];
    const range = [tokenStart, end];
    const loc = {
      start: this.codePointIterator.getLocFromIndex(tokenStart),
      end: this.codePointIterator.getLocFromIndex(end)
    };
    if (type === "Block") this.token = {
      type,
      value: this.text.slice(tokenStart + 1, end),
      range,
      loc
    };
    else {
      let token;
      const value = this.text.slice(tokenStart, end);
      if (type === "BasicString" || type === "LiteralString" || type === "MultiLineBasicString" || type === "MultiLineLiteralString") token = {
        type,
        value,
        string: option1,
        range,
        loc
      };
      else if (type === "Integer") {
        const text2 = option1;
        token = {
          type,
          value,
          number: parseInt(text2, option2),
          bigint: HAS_BIGINT ? BigInt(RADIX_PREFIXES[option2] + text2) : null,
          range,
          loc
        };
      } else if (type === "Float") token = {
        type,
        value,
        number: option1,
        range,
        loc
      };
      else if (type === "Boolean") token = {
        type,
        value,
        boolean: option1,
        range,
        loc
      };
      else if (type === "LocalDate" || type === "LocalTime" || type === "LocalDateTime" || type === "OffsetDateTime") token = {
        type,
        value,
        date: option1,
        range,
        loc
      };
      else token = {
        type,
        value,
        range,
        loc
      };
      this.token = token;
    }
  }
  DATA(cp) {
    while (isWhitespace(cp) || isEOL(cp)) cp = this.nextCode();
    if (cp === CodePoint.HASH) {
      this.startToken();
      return "COMMENT";
    }
    if (cp === CodePoint.QUOTATION_MARK) {
      this.startToken();
      return "BASIC_STRING";
    }
    if (cp === CodePoint.SINGLE_QUOTE) {
      this.startToken();
      return "LITERAL_STRING";
    }
    if (cp === CodePoint.DOT || cp === CodePoint.EQUALS_SIGN || cp === CodePoint.LEFT_BRACKET || cp === CodePoint.RIGHT_BRACKET || cp === CodePoint.LEFT_BRACE || cp === CodePoint.RIGHT_BRACE || cp === CodePoint.COMMA) {
      this.punctuatorToken();
      return "DATA";
    }
    if (this.valuesEnabled) {
      if (cp === CodePoint.DASH || cp === CodePoint.PLUS_SIGN) {
        this.startToken();
        return "SIGN";
      }
      if (cp === CodePoint.LATIN_SMALL_N || cp === CodePoint.LATIN_SMALL_I) {
        this.startToken();
        return this.back("NAN_OR_INF");
      }
      if (isDigit(cp)) {
        this.startToken();
        return this.back("NUMBER");
      }
      if (cp === CodePoint.LATIN_SMALL_T || cp === CodePoint.LATIN_SMALL_F) {
        this.startToken();
        return this.back("BOOLEAN");
      }
    } else if (isUnquotedKeyChar(cp, this.tomlVersion)) {
      this.startToken();
      return "BARE";
    }
    if (cp === CodePoint.EOF) return "DATA";
    return this.reportParseError("unexpected-char");
  }
  COMMENT(cp) {
    const processCommentChar = this.tomlVersion.gte(1, 1) ? (c3) => {
      if (!isNonEOL(c3)) this.reportParseError("invalid-comment-character", { cp: JSON.stringify(String.fromCodePoint(c3)).slice(1, -1) });
    } : (c3) => {
      if (isControlOtherThanTab(c3)) this.reportParseErrorControlChar();
    };
    while (!isEOL(cp) && cp !== CodePoint.EOF) {
      processCommentChar(cp);
      cp = this.nextCode();
    }
    this.endToken("Block", "start");
    return "DATA";
  }
  BARE(cp) {
    while (isUnquotedKeyChar(cp, this.tomlVersion)) cp = this.nextCode();
    this.endToken("Bare", "start");
    return this.back("DATA");
  }
  BASIC_STRING(cp) {
    if (cp === CodePoint.QUOTATION_MARK) {
      cp = this.nextCode();
      if (cp === CodePoint.QUOTATION_MARK) return "MULTI_LINE_BASIC_STRING";
      this.endToken("BasicString", "start", "");
      return this.back("DATA");
    }
    const out2 = [];
    while (cp !== CodePoint.QUOTATION_MARK && cp !== CodePoint.EOF && cp !== CodePoint.LINE_FEED) {
      if (isControlOtherThanTab(cp)) return this.reportParseErrorControlChar();
      if (cp === CodePoint.BACKSLASH) {
        cp = this.nextCode();
        const ecp = this.ESCAPES[cp];
        if (ecp) {
          out2.push(ecp);
          cp = this.nextCode();
          continue;
        } else if (cp === CodePoint.LATIN_SMALL_U) {
          const code = this.parseUnicode(4);
          out2.push(code);
          cp = this.nextCode();
          continue;
        } else if (cp === CodePoint.LATIN_CAPITAL_U) {
          const code = this.parseUnicode(8);
          out2.push(code);
          cp = this.nextCode();
          continue;
        } else if (cp === CodePoint.LATIN_SMALL_X && this.tomlVersion.gte(1, 1)) {
          const code = this.parseUnicode(2);
          out2.push(code);
          cp = this.nextCode();
          continue;
        }
        return this.reportParseError("invalid-char-in-escape-sequence");
      }
      out2.push(cp);
      cp = this.nextCode();
    }
    if (cp !== CodePoint.QUOTATION_MARK) return this.reportParseError("unterminated-string");
    this.endToken("BasicString", "end", String.fromCodePoint(...out2));
    return "DATA";
  }
  MULTI_LINE_BASIC_STRING(cp) {
    const out2 = [];
    if (cp === CodePoint.LINE_FEED) cp = this.nextCode();
    while (cp !== CodePoint.EOF) {
      if (cp !== CodePoint.LINE_FEED && isControlOtherThanTab(cp)) return this.reportParseErrorControlChar();
      if (cp === CodePoint.QUOTATION_MARK) {
        const startPos = this.codePointIterator.start;
        if (this.eatCode(CodePoint.QUOTATION_MARK) && this.eatCode(CodePoint.QUOTATION_MARK)) {
          if (this.eatCode(CodePoint.QUOTATION_MARK)) {
            out2.push(CodePoint.QUOTATION_MARK);
            if (this.eatCode(CodePoint.QUOTATION_MARK)) {
              out2.push(CodePoint.QUOTATION_MARK);
              if (this.eatCode(CodePoint.QUOTATION_MARK)) {
                this.moveAt(startPos);
                return this.reportParseError("invalid-three-quotes");
              }
            }
          }
          this.endToken("MultiLineBasicString", "end", String.fromCodePoint(...out2));
          return "DATA";
        }
        this.moveAt(startPos);
      }
      if (cp === CodePoint.BACKSLASH) {
        cp = this.nextCode();
        const ecp = this.ESCAPES[cp];
        if (ecp) {
          out2.push(ecp);
          cp = this.nextCode();
          continue;
        } else if (cp === CodePoint.LATIN_SMALL_U) {
          const code = this.parseUnicode(4);
          out2.push(code);
          cp = this.nextCode();
          continue;
        } else if (cp === CodePoint.LATIN_CAPITAL_U) {
          const code = this.parseUnicode(8);
          out2.push(code);
          cp = this.nextCode();
          continue;
        } else if (cp === CodePoint.LATIN_SMALL_X && this.tomlVersion.gte(1, 1)) {
          const code = this.parseUnicode(2);
          out2.push(code);
          cp = this.nextCode();
          continue;
        } else if (cp === CodePoint.LINE_FEED) {
          cp = this.nextCode();
          while (isWhitespace(cp) || cp === CodePoint.LINE_FEED) cp = this.nextCode();
          continue;
        } else if (isWhitespace(cp)) {
          let valid = true;
          const startPos = this.codePointIterator.start;
          let nextCp;
          while ((nextCp = this.nextCode()) !== CodePoint.EOF) {
            if (nextCp === CodePoint.LINE_FEED) break;
            if (!isWhitespace(nextCp)) {
              this.moveAt(startPos);
              valid = false;
              break;
            }
          }
          if (valid) {
            cp = this.nextCode();
            while (isWhitespace(cp) || cp === CodePoint.LINE_FEED) cp = this.nextCode();
            continue;
          }
        }
        return this.reportParseError("invalid-char-in-escape-sequence");
      }
      out2.push(cp);
      cp = this.nextCode();
    }
    return this.reportParseError("unterminated-string");
  }
  LITERAL_STRING(cp) {
    if (cp === CodePoint.SINGLE_QUOTE) {
      cp = this.nextCode();
      if (cp === CodePoint.SINGLE_QUOTE) return "MULTI_LINE_LITERAL_STRING";
      this.endToken("LiteralString", "start", "");
      return this.back("DATA");
    }
    const out2 = [];
    while (cp !== CodePoint.SINGLE_QUOTE && cp !== CodePoint.EOF && cp !== CodePoint.LINE_FEED) {
      if (isControlOtherThanTab(cp)) return this.reportParseErrorControlChar();
      out2.push(cp);
      cp = this.nextCode();
    }
    if (cp !== CodePoint.SINGLE_QUOTE) return this.reportParseError("unterminated-string");
    this.endToken("LiteralString", "end", String.fromCodePoint(...out2));
    return "DATA";
  }
  MULTI_LINE_LITERAL_STRING(cp) {
    const out2 = [];
    if (cp === CodePoint.LINE_FEED) cp = this.nextCode();
    while (cp !== CodePoint.EOF) {
      if (cp !== CodePoint.LINE_FEED && isControlOtherThanTab(cp)) return this.reportParseErrorControlChar();
      if (cp === CodePoint.SINGLE_QUOTE) {
        const startPos = this.codePointIterator.start;
        if (this.eatCode(CodePoint.SINGLE_QUOTE) && this.eatCode(CodePoint.SINGLE_QUOTE)) {
          if (this.eatCode(CodePoint.SINGLE_QUOTE)) {
            out2.push(CodePoint.SINGLE_QUOTE);
            if (this.eatCode(CodePoint.SINGLE_QUOTE)) {
              out2.push(CodePoint.SINGLE_QUOTE);
              if (this.eatCode(CodePoint.SINGLE_QUOTE)) {
                this.moveAt(startPos);
                return this.reportParseError("invalid-three-quotes");
              }
            }
          }
          this.endToken("MultiLineLiteralString", "end", String.fromCodePoint(...out2));
          return "DATA";
        }
        this.moveAt(startPos);
      }
      out2.push(cp);
      cp = this.nextCode();
    }
    return this.reportParseError("unterminated-string");
  }
  SIGN(cp) {
    if (cp === CodePoint.LATIN_SMALL_N || cp === CodePoint.LATIN_SMALL_I) return this.back("NAN_OR_INF");
    if (isDigit(cp)) return this.back("NUMBER");
    return this.reportParseError("unexpected-char");
  }
  NAN_OR_INF(cp) {
    if (cp === CodePoint.LATIN_SMALL_N) {
      const startPos = this.codePointIterator.start;
      if (this.eatCode(CodePoint.LATIN_SMALL_A) && this.eatCode(CodePoint.LATIN_SMALL_N)) {
        this.endToken("Float", "end", NaN);
        return "DATA";
      }
      this.moveAt(startPos);
    } else if (cp === CodePoint.LATIN_SMALL_I) {
      const startPos = this.codePointIterator.start;
      if (this.eatCode(CodePoint.LATIN_SMALL_N) && this.eatCode(CodePoint.LATIN_SMALL_F)) {
        this.endToken("Float", "end", this.text[this.tokenStart] === "-" ? -Infinity : Infinity);
        return "DATA";
      }
      this.moveAt(startPos);
    }
    return this.reportParseError("unexpected-char");
  }
  NUMBER(cp) {
    const start = this.text[this.tokenStart];
    const sign2 = start === "+" ? CodePoint.PLUS_SIGN : start === "-" ? CodePoint.DASH : CodePoint.NULL;
    if (cp === CodePoint.DIGIT_0) {
      if (sign2 === CodePoint.NULL) {
        const startPos = this.codePointIterator.start;
        const nextCp$1 = this.nextCode();
        if (isDigit(nextCp$1)) {
          const nextNextCp = this.nextCode();
          if (nextNextCp === CodePoint.COLON) {
            this.data = {
              hasDate: false,
              year: 0,
              month: 0,
              day: 0,
              hour: Number(String.fromCodePoint(CodePoint.DIGIT_0, nextCp$1)),
              minute: 0,
              second: 0
            };
            return "TIME_MINUTE";
          }
          if (isDigit(nextNextCp)) {
            const nextNextNextCp = this.nextCode();
            if (isDigit(nextNextNextCp) && this.eatCode(CodePoint.DASH)) {
              this.data = {
                hasDate: true,
                year: Number(String.fromCodePoint(CodePoint.DIGIT_0, nextCp$1, nextNextCp, nextNextNextCp)),
                month: 0,
                day: 0,
                hour: 0,
                minute: 0,
                second: 0
              };
              return "DATE_MONTH";
            }
          }
          this.moveAt(startPos);
          return this.reportParseError("invalid-leading-zero");
        }
        this.moveAt(startPos);
      }
      cp = this.nextCode();
      if (cp === CodePoint.LATIN_SMALL_X || cp === CodePoint.LATIN_SMALL_O || cp === CodePoint.LATIN_SMALL_B) {
        if (sign2 !== CodePoint.NULL) return this.reportParseError("unexpected-char");
        return cp === CodePoint.LATIN_SMALL_X ? "HEX" : cp === CodePoint.LATIN_SMALL_O ? "OCTAL" : "BINARY";
      }
      if (cp === CodePoint.LATIN_SMALL_E || cp === CodePoint.LATIN_CAPITAL_E) {
        this.data = {
          minus: sign2 === CodePoint.DASH,
          left: [CodePoint.DIGIT_0]
        };
        return "EXPONENT_RIGHT";
      }
      if (cp === CodePoint.DOT) {
        this.data = {
          minus: sign2 === CodePoint.DASH,
          absInt: [CodePoint.DIGIT_0]
        };
        return "FRACTIONAL_RIGHT";
      }
      this.endToken("Integer", "start", "0", 10);
      return this.back("DATA");
    }
    const { out: out2, nextCp, hasUnderscore } = this.parseDigits(cp, isDigit);
    if (nextCp === CodePoint.DASH && sign2 === CodePoint.NULL && !hasUnderscore && out2.length === 4) {
      this.data = {
        hasDate: true,
        year: Number(String.fromCodePoint(...out2)),
        month: 0,
        day: 0,
        hour: 0,
        minute: 0,
        second: 0
      };
      return "DATE_MONTH";
    }
    if (nextCp === CodePoint.COLON && sign2 === CodePoint.NULL && !hasUnderscore && out2.length === 2) {
      this.data = {
        hasDate: false,
        year: 0,
        month: 0,
        day: 0,
        hour: Number(String.fromCodePoint(...out2)),
        minute: 0,
        second: 0
      };
      return "TIME_MINUTE";
    }
    if (nextCp === CodePoint.LATIN_SMALL_E || nextCp === CodePoint.LATIN_CAPITAL_E) {
      this.data = {
        minus: sign2 === CodePoint.DASH,
        left: out2
      };
      return "EXPONENT_RIGHT";
    }
    if (nextCp === CodePoint.DOT) {
      this.data = {
        minus: sign2 === CodePoint.DASH,
        absInt: out2
      };
      return "FRACTIONAL_RIGHT";
    }
    this.endToken("Integer", "start", sign2 === CodePoint.DASH ? String.fromCodePoint(CodePoint.DASH, ...out2) : String.fromCodePoint(...out2), 10);
    return this.back("DATA");
  }
  HEX(cp) {
    const { out: out2 } = this.parseDigits(cp, isHexDig);
    this.endToken("Integer", "start", String.fromCodePoint(...out2), 16);
    return this.back("DATA");
  }
  OCTAL(cp) {
    const { out: out2 } = this.parseDigits(cp, isOctalDig);
    this.endToken("Integer", "start", String.fromCodePoint(...out2), 8);
    return this.back("DATA");
  }
  BINARY(cp) {
    const { out: out2 } = this.parseDigits(cp, (c3) => c3 === CodePoint.DIGIT_0 || c3 === CodePoint.DIGIT_1);
    this.endToken("Integer", "start", String.fromCodePoint(...out2), 2);
    return this.back("DATA");
  }
  FRACTIONAL_RIGHT(cp) {
    const { minus, absInt } = this.data;
    const { out: out2, nextCp } = this.parseDigits(cp, isDigit);
    const absNum = [
      ...absInt,
      CodePoint.DOT,
      ...out2
    ];
    if (nextCp === CodePoint.LATIN_SMALL_E || nextCp === CodePoint.LATIN_CAPITAL_E) {
      this.data = {
        minus,
        left: absNum
      };
      return "EXPONENT_RIGHT";
    }
    const value = Number(minus ? String.fromCodePoint(CodePoint.DASH, ...absNum) : String.fromCodePoint(...absNum));
    this.endToken("Float", "start", value);
    return this.back("DATA");
  }
  EXPONENT_RIGHT(cp) {
    const { left, minus: leftMinus } = this.data;
    let minus = false;
    if (cp === CodePoint.DASH || cp === CodePoint.PLUS_SIGN) {
      minus = cp === CodePoint.DASH;
      cp = this.nextCode();
    }
    const { out: out2 } = this.parseDigits(cp, isDigit);
    const right = out2;
    if (minus) right.unshift(CodePoint.DASH);
    const value = Number(leftMinus ? String.fromCodePoint(CodePoint.DASH, ...left, CodePoint.LATIN_SMALL_E, ...right) : String.fromCodePoint(...left, CodePoint.LATIN_SMALL_E, ...right));
    this.endToken("Float", "start", value);
    return this.back("DATA");
  }
  BOOLEAN(cp) {
    if (cp === CodePoint.LATIN_SMALL_T) {
      const startPos = this.codePointIterator.start;
      if (this.eatCode(CodePoint.LATIN_SMALL_R) && this.eatCode(CodePoint.LATIN_SMALL_U) && this.eatCode(CodePoint.LATIN_SMALL_E)) {
        this.endToken("Boolean", "end", true);
        return "DATA";
      }
      this.moveAt(startPos);
    } else if (cp === CodePoint.LATIN_SMALL_F) {
      const startPos = this.codePointIterator.start;
      if (this.eatCode(CodePoint.LATIN_SMALL_A) && this.eatCode(CodePoint.LATIN_SMALL_L) && this.eatCode(CodePoint.LATIN_SMALL_S) && this.eatCode(CodePoint.LATIN_SMALL_E)) {
        this.endToken("Boolean", "end", false);
        return "DATA";
      }
      this.moveAt(startPos);
    }
    return this.reportParseError("unexpected-char");
  }
  DATE_MONTH(cp) {
    const start = this.codePointIterator.start;
    if (!isDigit(cp)) return this.reportParseError("unexpected-char");
    cp = this.nextCode();
    if (!isDigit(cp)) return this.reportParseError("unexpected-char");
    cp = this.nextCode();
    if (cp !== CodePoint.DASH) return this.reportParseError("unexpected-char");
    const end = this.codePointIterator.start;
    const data = this.data;
    data.month = Number(this.text.slice(start, end));
    return "DATE_DAY";
  }
  DATE_DAY(cp) {
    const start = this.codePointIterator.start;
    if (!isDigit(cp)) return this.reportParseError("unexpected-char");
    cp = this.nextCode();
    if (!isDigit(cp)) return this.reportParseError("unexpected-char");
    const end = this.codePointIterator.end;
    const data = this.data;
    data.day = Number(this.text.slice(start, end));
    if (!isValidDate(data.year, data.month, data.day)) return this.reportParseError("invalid-date");
    cp = this.nextCode();
    if (cp === CodePoint.LATIN_CAPITAL_T || cp === CodePoint.LATIN_SMALL_T) return "TIME_HOUR";
    if (cp === CodePoint.SPACE) {
      const startPos = this.codePointIterator.start;
      if (isDigit(this.nextCode()) && isDigit(this.nextCode())) {
        this.moveAt(startPos);
        return "TIME_HOUR";
      }
      this.moveAt(startPos);
    }
    const dateValue = getDateFromDateTimeData(data, "");
    this.endToken("LocalDate", "start", dateValue);
    return this.back("DATA");
  }
  TIME_HOUR(cp) {
    const start = this.codePointIterator.start;
    if (!isDigit(cp)) return this.reportParseError("unexpected-char");
    cp = this.nextCode();
    if (!isDigit(cp)) return this.reportParseError("unexpected-char");
    cp = this.nextCode();
    if (cp !== CodePoint.COLON) return this.reportParseError("unexpected-char");
    const end = this.codePointIterator.start;
    const data = this.data;
    data.hour = Number(this.text.slice(start, end));
    return "TIME_MINUTE";
  }
  TIME_MINUTE(cp) {
    const start = this.codePointIterator.start;
    if (!isDigit(cp)) return this.reportParseError("unexpected-char");
    cp = this.nextCode();
    if (!isDigit(cp)) return this.reportParseError("unexpected-char");
    const end = this.codePointIterator.end;
    const data = this.data;
    data.minute = Number(this.text.slice(start, end));
    cp = this.nextCode();
    if (cp === CodePoint.COLON) return "TIME_SECOND";
    if (this.tomlVersion.lt(1, 1)) return this.reportParseError("unexpected-char");
    if (!isValidTime(data.hour, data.minute, data.second)) return this.reportParseError("invalid-time");
    return this.processTimeEnd(cp, data);
  }
  TIME_SECOND(cp) {
    const start = this.codePointIterator.start;
    if (!isDigit(cp)) return this.reportParseError("unexpected-char");
    cp = this.nextCode();
    if (!isDigit(cp)) return this.reportParseError("unexpected-char");
    const end = this.codePointIterator.end;
    const data = this.data;
    data.second = Number(this.text.slice(start, end));
    if (!isValidTime(data.hour, data.minute, data.second)) return this.reportParseError("invalid-time");
    cp = this.nextCode();
    if (cp === CodePoint.DOT) return "TIME_SEC_FRAC";
    return this.processTimeEnd(cp, data);
  }
  TIME_SEC_FRAC(cp) {
    if (!isDigit(cp)) return this.reportParseError("unexpected-char");
    const start = this.codePointIterator.start;
    while (isDigit(cp)) cp = this.nextCode();
    const end = this.codePointIterator.start;
    const data = this.data;
    data.frac = this.text.slice(start, end);
    return this.processTimeEnd(cp, data);
  }
  processTimeEnd(cp, data) {
    if (data.hasDate) {
      if (cp === CodePoint.DASH || cp === CodePoint.PLUS_SIGN) {
        data.offsetSign = cp;
        return "TIME_OFFSET";
      }
      if (cp === CodePoint.LATIN_CAPITAL_Z || cp === CodePoint.LATIN_SMALL_Z) {
        const dateValue$2 = getDateFromDateTimeData(data, "Z");
        this.endToken("OffsetDateTime", "end", dateValue$2);
        return "DATA";
      }
      const dateValue$1 = getDateFromDateTimeData(data, "");
      this.endToken("LocalDateTime", "start", dateValue$1);
      return this.back("DATA");
    }
    const dateValue = getDateFromDateTimeData(data, "");
    this.endToken("LocalTime", "start", dateValue);
    return this.back("DATA");
  }
  TIME_OFFSET(cp) {
    if (!isDigit(cp)) return this.reportParseError("unexpected-char");
    const hourStart = this.codePointIterator.start;
    cp = this.nextCode();
    if (!isDigit(cp)) return this.reportParseError("unexpected-char");
    cp = this.nextCode();
    if (cp !== CodePoint.COLON) return this.reportParseError("unexpected-char");
    const hourEnd = this.codePointIterator.start;
    cp = this.nextCode();
    const minuteStart = this.codePointIterator.start;
    if (!isDigit(cp)) return this.reportParseError("unexpected-char");
    cp = this.nextCode();
    if (!isDigit(cp)) return this.reportParseError("unexpected-char");
    const minuteEnd = this.codePointIterator.end;
    const hour = Number(this.text.slice(hourStart, hourEnd));
    const minute = Number(this.text.slice(minuteStart, minuteEnd));
    if (!isValidTime(hour, minute, 0)) return this.reportParseError("invalid-time");
    const data = this.data;
    const dateValue = getDateFromDateTimeData(data, `${String.fromCodePoint(data.offsetSign)}${padStart(hour, 2)}:${padStart(minute, 2)}`);
    this.endToken("OffsetDateTime", "end", dateValue);
    return "DATA";
  }
  parseDigits(cp, checkDigit) {
    if (cp === CodePoint.UNDERSCORE) return this.reportParseError("invalid-underscore");
    if (!checkDigit(cp)) return this.reportParseError("unexpected-char");
    const out2 = [];
    let before = CodePoint.NULL;
    let hasUnderscore = false;
    while (checkDigit(cp) || cp === CodePoint.UNDERSCORE) {
      if (cp === CodePoint.UNDERSCORE) {
        hasUnderscore = true;
        if (before === CodePoint.UNDERSCORE) return this.reportParseError("invalid-underscore");
      } else out2.push(cp);
      before = cp;
      cp = this.nextCode();
    }
    if (before === CodePoint.UNDERSCORE) return this.reportParseError("invalid-underscore");
    return {
      out: out2,
      nextCp: cp,
      hasUnderscore
    };
  }
  parseUnicode(count) {
    const startLoc = this.codePointIterator.start;
    const start = this.codePointIterator.end;
    let charCount = 0;
    let cp;
    while ((cp = this.nextCode()) !== CodePoint.EOF) {
      if (!isHexDig(cp)) {
        this.moveAt(startLoc);
        return this.reportParseError("invalid-char-in-escape-sequence");
      }
      charCount++;
      if (charCount >= count) break;
    }
    const end = this.codePointIterator.end;
    const code = this.text.slice(start, end);
    const codePoint = parseInt(code, 16);
    if (!isUnicodeScalarValue(codePoint)) return this.reportParseError("invalid-code-point", { cp: code });
    return codePoint;
  }
  reportParseErrorControlChar() {
    return this.reportParseError("invalid-control-character");
  }
};
function isUnquotedKeyChar(cp, tomlVersion) {
  if (isLetter(cp) || isDigit(cp) || cp === CodePoint.UNDERSCORE || cp === CodePoint.DASH) return true;
  if (tomlVersion.lt(1, 1)) return false;
  return false;
}
function isControlOtherThanTab(cp) {
  return isControl(cp) && cp !== CodePoint.TABULATION || cp === CodePoint.DELETE;
}
function isNonEOL(cp) {
  return cp === CodePoint.TABULATION || CodePoint.SPACE <= cp && cp <= CodePoint.TILDE || isNonAscii(cp);
}
function isNonAscii(cp) {
  return CodePoint.PAD <= cp && cp <= CodePoint.CP_D7FF || CodePoint.CP_E000 <= cp && cp <= CodePoint.CP_10FFFF;
}
function isValidDate(y, m2, d2) {
  if (y >= 0 && m2 <= 12 && m2 >= 1 && d2 >= 1) return d2 <= (m2 === 2 ? y & 3 || !(y % 25) && y & 15 ? 28 : 29 : 30 + (m2 + (m2 >> 3) & 1));
  return false;
}
function isValidTime(h, m2, s) {
  if (h >= 24 || h < 0 || m2 > 59 || m2 < 0 || s > 60 || s < 0) return false;
  return true;
}
function getDateFromDateTimeData(data, timeZone) {
  const year = padStart(data.year, 4);
  const month = data.month ? padStart(data.month, 2) : "01";
  const day = data.day ? padStart(data.day, 2) : "01";
  const hour = padStart(data.hour, 2);
  const minute = padStart(data.minute, 2);
  const second = padStart(data.second, 2);
  const textDate = `${year}-${month}-${day}`;
  const frac = data.frac ? `.${data.frac}` : "";
  const dateValue = /* @__PURE__ */ new Date(`${textDate}T${hour}:${minute}:${second}${frac}${timeZone}`);
  if (!isNaN(dateValue.getTime()) || data.second !== 60) return dateValue;
  return /* @__PURE__ */ new Date(`${textDate}T${hour}:${minute}:59${frac}${timeZone}`);
}
function padStart(num, maxLength) {
  return String(num).padStart(maxLength, "0");
}
var VALUE_KIND_VALUE = Symbol("VALUE_KIND_VALUE");
var VALUE_KIND_INTERMEDIATE = Symbol("VALUE_KIND_INTERMEDIATE");
var KeysResolver = class {
  constructor(ctx) {
    this.rootKeys = /* @__PURE__ */ new Map();
    this.tables = [];
    this.ctx = ctx;
  }
  applyResolveKeyForTable(node) {
    let keys = this.rootKeys;
    const peekKeyIndex = node.key.keys.length - 1;
    for (let index = 0; index < peekKeyIndex; index++) {
      const keyNode = node.key.keys[index];
      const keyName = toKeyName(keyNode);
      node.resolvedKey.push(keyName);
      let keyStore = keys.get(keyName);
      if (!keyStore) {
        keyStore = {
          node: keyNode,
          keys: /* @__PURE__ */ new Map()
        };
        keys.set(keyName, keyStore);
      } else if (keyStore.table === "array") {
        const peekIndex = keyStore.peekIndex;
        node.resolvedKey.push(peekIndex);
        keyStore = keyStore.keys.get(peekIndex);
      }
      keys = keyStore.keys;
    }
    const lastKeyNode = node.key.keys[peekKeyIndex];
    const lastKeyName = toKeyName(lastKeyNode);
    node.resolvedKey.push(lastKeyName);
    const lastKeyStore = keys.get(lastKeyName);
    if (!lastKeyStore) if (node.kind === "array") {
      node.resolvedKey.push(0);
      const newKeyStore = {
        node: lastKeyNode,
        keys: /* @__PURE__ */ new Map()
      };
      keys.set(lastKeyName, {
        table: node.kind,
        node: lastKeyNode,
        keys: /* @__PURE__ */ new Map([[0, newKeyStore]]),
        peekIndex: 0
      });
      this.tables.push({
        node,
        keys: newKeyStore.keys
      });
    } else {
      const newKeyStore = {
        table: node.kind,
        node: lastKeyNode,
        keys: /* @__PURE__ */ new Map()
      };
      keys.set(lastKeyName, newKeyStore);
      this.tables.push({
        node,
        keys: newKeyStore.keys
      });
    }
    else if (!lastKeyStore.table) if (node.kind === "array") this.ctx.reportParseError("dupe-keys", lastKeyNode);
    else {
      const transformKey = {
        table: node.kind,
        node: lastKeyNode,
        keys: lastKeyStore.keys
      };
      keys.set(lastKeyName, transformKey);
      this.tables.push({
        node,
        keys: transformKey.keys
      });
    }
    else if (lastKeyStore.table === "array") if (node.kind === "array") {
      const newKeyStore = {
        node: lastKeyNode,
        keys: /* @__PURE__ */ new Map()
      };
      const newIndex = lastKeyStore.peekIndex + 1;
      node.resolvedKey.push(newIndex);
      lastKeyStore.keys.set(newIndex, newKeyStore);
      lastKeyStore.peekIndex = newIndex;
      this.tables.push({
        node,
        keys: newKeyStore.keys
      });
    } else this.ctx.reportParseError("dupe-keys", lastKeyNode);
    else this.ctx.reportParseError("dupe-keys", lastKeyNode);
  }
  verifyDuplicateKeys(node) {
    for (const body of node.body) if (body.type === "TOMLKeyValue") verifyDuplicateKeysForKeyValue(this.ctx, this.rootKeys, body);
    for (const { node: tableNode, keys } of this.tables) for (const body of tableNode.body) verifyDuplicateKeysForKeyValue(this.ctx, keys, body);
  }
};
function verifyDuplicateKeysForKeyValue(ctx, defineKeys, node) {
  let keys = defineKeys;
  const lastKey = last(node.key.keys);
  for (const keyNode of node.key.keys) {
    const key = toKeyName(keyNode);
    let defineKey = keys.get(key);
    if (defineKey) {
      if (defineKey.value === VALUE_KIND_VALUE) ctx.reportParseError("dupe-keys", getAfterNode(keyNode, defineKey.node));
      else if (lastKey === keyNode) ctx.reportParseError("dupe-keys", getAfterNode(keyNode, defineKey.node));
      else if (defineKey.table) ctx.reportParseError("dupe-keys", getAfterNode(keyNode, defineKey.node));
      defineKey.value = VALUE_KIND_INTERMEDIATE;
    } else {
      if (lastKey === keyNode) defineKey = {
        value: VALUE_KIND_VALUE,
        node: keyNode,
        keys: /* @__PURE__ */ new Map()
      };
      else defineKey = {
        value: VALUE_KIND_INTERMEDIATE,
        node: keyNode,
        keys: /* @__PURE__ */ new Map()
      };
      keys.set(key, defineKey);
    }
    keys = defineKey.keys;
  }
  if (node.value.type === "TOMLInlineTable") verifyDuplicateKeysForInlineTable(ctx, keys, node.value);
  else if (node.value.type === "TOMLArray") verifyDuplicateKeysForArray(ctx, keys, node.value);
}
function verifyDuplicateKeysForInlineTable(ctx, defineKeys, node) {
  for (const body of node.body) verifyDuplicateKeysForKeyValue(ctx, defineKeys, body);
}
function verifyDuplicateKeysForArray(ctx, defineKeys, node) {
  const keys = defineKeys;
  for (let index = 0; index < node.elements.length; index++) {
    const element = node.elements[index];
    let defineKey = keys.get(index);
    if (defineKey) ctx.reportParseError("dupe-keys", getAfterNode(element, defineKey.node));
    else {
      defineKey = {
        value: VALUE_KIND_VALUE,
        node: element,
        keys: /* @__PURE__ */ new Map()
      };
      defineKeys.set(index, defineKey);
      if (element.type === "TOMLInlineTable") verifyDuplicateKeysForInlineTable(ctx, defineKey.keys, element);
      else if (element.type === "TOMLArray") verifyDuplicateKeysForArray(ctx, defineKey.keys, element);
    }
  }
}
function getAfterNode(a2, b2) {
  return a2.range[0] <= b2.range[0] ? b2 : a2;
}
var Context = class {
  constructor(data) {
    this.tokens = [];
    this.comments = [];
    this.back = null;
    this.stateStack = [];
    this.needNewLine = false;
    this.needSameLine = false;
    this.currToken = null;
    this.prevToken = null;
    this.valueContainerStack = [];
    this.tokenizer = new Tokenizer(data.text, data.parserOptions);
    this.topLevelTable = data.topLevelTable;
    this.table = data.topLevelTable;
    this.keysResolver = new KeysResolver(this);
  }
  /**
  * Get the next token.
  */
  nextToken(option) {
    this.prevToken = this.currToken;
    if (this.back) {
      this.currToken = this.back;
      this.back = null;
    } else this.currToken = this._nextTokenFromTokenizer(option);
    if ((this.needNewLine || this.needSameLine || option?.needSameLine) && this.prevToken && this.currToken) if (this.prevToken.loc.end.line === this.currToken.loc.start.line) {
      if (this.needNewLine) return this.reportParseError("missing-newline", this.currToken);
    } else {
      const needSameLine = this.needSameLine || option?.needSameLine;
      if (needSameLine) return this.reportParseError(needSameLine, this.currToken);
    }
    this.needNewLine = false;
    this.needSameLine = false;
    return this.currToken;
  }
  _nextTokenFromTokenizer(option) {
    const valuesEnabled = this.tokenizer.valuesEnabled;
    if (option?.valuesEnabled) this.tokenizer.valuesEnabled = option.valuesEnabled;
    let token = this.tokenizer.nextToken();
    while (token && token.type === "Block") {
      this.comments.push(token);
      token = this.tokenizer.nextToken();
    }
    if (token) this.tokens.push(token);
    this.tokenizer.valuesEnabled = valuesEnabled;
    return token;
  }
  backToken() {
    if (this.back) throw new Error("Illegal state");
    this.back = this.currToken;
    this.currToken = this.prevToken;
  }
  addValueContainer(valueContainer) {
    this.valueContainerStack.push(valueContainer);
    this.tokenizer.valuesEnabled = true;
  }
  consumeValueContainer() {
    const valueContainer = this.valueContainerStack.pop();
    this.tokenizer.valuesEnabled = this.valueContainerStack.length > 0;
    return valueContainer;
  }
  applyResolveKeyForTable(node) {
    this.keysResolver.applyResolveKeyForTable(node);
  }
  verifyDuplicateKeys() {
    this.keysResolver.verifyDuplicateKeys(this.topLevelTable);
  }
  /**
  * Report an invalid token error.
  */
  reportParseError(code, token) {
    let offset, line, column;
    if (token) {
      offset = token.range[0];
      line = token.loc.start.line;
      column = token.loc.start.column;
    } else {
      offset = this.tokenizer.start;
      const startPos = this.tokenizer.getLocFromIndex(offset);
      line = startPos.line;
      column = startPos.column;
    }
    throw new ParseError(code, offset, line, column);
  }
};
var STATE_FOR_ERROR = { VALUE: "missing-value" };
var STRING_VALUE_STYLE_MAP = {
  BasicString: "basic",
  MultiLineBasicString: "basic",
  LiteralString: "literal",
  MultiLineLiteralString: "literal"
};
var STRING_KEY_STYLE_MAP = {
  BasicString: "basic",
  LiteralString: "literal"
};
var DATETIME_VALUE_KIND_MAP = {
  OffsetDateTime: "offset-date-time",
  LocalDateTime: "local-date-time",
  LocalDate: "local-date",
  LocalTime: "local-time"
};
var TOMLParser = class {
  /**
  * Initialize this parser.
  */
  constructor(text2, parserOptions) {
    this.text = text2;
    this.parserOptions = parserOptions || {};
    this.tomlVersion = getTOMLVer(this.parserOptions.tomlVersion);
  }
  /**
  * Parse TOML
  */
  parse() {
    const ast = {
      type: "Program",
      body: [],
      sourceType: "module",
      tokens: [],
      comments: [],
      parent: null,
      range: [0, 0],
      loc: {
        start: {
          line: 1,
          column: 0
        },
        end: {
          line: 1,
          column: 0
        }
      }
    };
    const node = {
      type: "TOMLTopLevelTable",
      body: [],
      parent: ast,
      range: cloneRange(ast.range),
      loc: cloneLoc(ast.loc)
    };
    ast.body = [node];
    const ctx = new Context({
      text: this.text,
      parserOptions: this.parserOptions,
      topLevelTable: node
    });
    let token = ctx.nextToken();
    if (token) {
      node.range[0] = token.range[0];
      node.loc.start = clonePos(token.loc.start);
      while (token) {
        const state$1 = ctx.stateStack.pop() || "TABLE";
        ctx.stateStack.push(...this[state$1](token, ctx));
        token = ctx.nextToken();
      }
      const state = ctx.stateStack.pop() || "TABLE";
      if (state in STATE_FOR_ERROR) return ctx.reportParseError(STATE_FOR_ERROR[state], null);
      if (ctx.table.type === "TOMLTable") applyEndLoc(ctx.table, last(ctx.table.body));
      applyEndLoc(node, last(node.body));
    }
    ctx.verifyDuplicateKeys();
    ast.tokens = ctx.tokens;
    ast.comments = ctx.comments;
    const endOffset = ctx.tokenizer.end;
    const endPos = ctx.tokenizer.getLocFromIndex(endOffset);
    ast.range[1] = endOffset;
    ast.loc.end = {
      line: endPos.line,
      column: endPos.column
    };
    return ast;
  }
  TABLE(token, ctx) {
    if (isBare(token) || isString(token)) return this.processKeyValue(token, ctx.table, ctx);
    if (isLeftBracket(token)) return this.processTable(token, ctx.topLevelTable, ctx);
    return ctx.reportParseError("unexpected-token", token);
  }
  VALUE(token, ctx) {
    if (isString(token) || isMultiLineString(token)) return this.processStringValue(token, ctx);
    if (isNumber(token)) return this.processNumberValue(token, ctx);
    if (isBoolean(token)) return this.processBooleanValue(token, ctx);
    if (isDateTime(token)) return this.processDateTimeValue(token, ctx);
    if (isLeftBracket(token)) return this.processArray(token, ctx);
    if (isLeftBrace(token)) return this.processInlineTable(token, ctx);
    return ctx.reportParseError("unexpected-token", token);
  }
  processTable(token, topLevelTableNode, ctx) {
    const tableNode = {
      type: "TOMLTable",
      kind: "standard",
      key: null,
      resolvedKey: [],
      body: [],
      parent: topLevelTableNode,
      range: cloneRange(token.range),
      loc: cloneLoc(token.loc)
    };
    if (ctx.table.type === "TOMLTable") applyEndLoc(ctx.table, last(ctx.table.body));
    topLevelTableNode.body.push(tableNode);
    ctx.table = tableNode;
    let targetToken = ctx.nextToken({ needSameLine: "invalid-key-value-newline" });
    if (isLeftBracket(targetToken)) {
      if (token.range[1] < targetToken.range[0]) return ctx.reportParseError("invalid-space", targetToken);
      tableNode.kind = "array";
      targetToken = ctx.nextToken({ needSameLine: "invalid-key-value-newline" });
    }
    if (isRightBracket(targetToken)) return ctx.reportParseError("missing-key", targetToken);
    if (!targetToken) return ctx.reportParseError("unterminated-table-key", null);
    targetToken = this.processKeyNode(targetToken, tableNode, ctx).nextToken;
    if (!isRightBracket(targetToken)) return ctx.reportParseError("unterminated-table-key", targetToken);
    if (tableNode.kind === "array") {
      const rightBracket = targetToken;
      targetToken = ctx.nextToken({ needSameLine: "invalid-key-value-newline" });
      if (!isRightBracket(targetToken)) return ctx.reportParseError("unterminated-table-key", targetToken);
      if (rightBracket.range[1] < targetToken.range[0]) return ctx.reportParseError("invalid-space", targetToken);
    }
    applyEndLoc(tableNode, targetToken);
    ctx.applyResolveKeyForTable(tableNode);
    ctx.needNewLine = true;
    return [];
  }
  processKeyValue(token, tableNode, ctx) {
    const keyValueNode = {
      type: "TOMLKeyValue",
      key: null,
      value: null,
      parent: tableNode,
      range: cloneRange(token.range),
      loc: cloneLoc(token.loc)
    };
    tableNode.body.push(keyValueNode);
    const { nextToken: targetToken } = this.processKeyNode(token, keyValueNode, ctx);
    if (!isEq(targetToken)) return ctx.reportParseError("missing-equals-sign", targetToken);
    ctx.addValueContainer({
      parent: keyValueNode,
      set: (valNode) => {
        keyValueNode.value = valNode;
        applyEndLoc(keyValueNode, valNode);
        ctx.needNewLine = true;
        return [];
      }
    });
    ctx.needSameLine = "invalid-key-value-newline";
    return ["VALUE"];
  }
  processKeyNode(token, parent, ctx) {
    if (isDot(token)) ctx.reportParseError("invalid-leading-dot-in-key", token);
    const keyNode = {
      type: "TOMLKey",
      keys: [],
      parent,
      range: cloneRange(token.range),
      loc: cloneLoc(token.loc)
    };
    parent.key = keyNode;
    let targetToken = token;
    let dotToken = null;
    do {
      if (isBare(targetToken)) this.processBareKey(targetToken, keyNode);
      else if (isString(targetToken)) this.processStringKey(targetToken, keyNode);
      else break;
      dotToken = null;
      targetToken = ctx.nextToken({ needSameLine: "invalid-key-value-newline" });
      if (!isDot(targetToken)) break;
      dotToken = targetToken;
      targetToken = ctx.nextToken({ needSameLine: "invalid-key-value-newline" });
    } while (targetToken);
    if (dotToken) ctx.reportParseError(isDot(targetToken) ? "invalid-consecutive-dots-in-key" : "invalid-trailing-dot-in-key", dotToken);
    applyEndLoc(keyNode, last(keyNode.keys));
    return {
      keyNode,
      nextToken: targetToken
    };
  }
  processBareKey(token, keyNode) {
    const node = {
      type: "TOMLBare",
      name: token.value,
      parent: keyNode,
      range: cloneRange(token.range),
      loc: cloneLoc(token.loc)
    };
    keyNode.keys.push(node);
  }
  processStringKey(token, keyNode) {
    const node = {
      type: "TOMLQuoted",
      kind: "string",
      value: token.string,
      style: STRING_KEY_STYLE_MAP[token.type],
      multiline: false,
      parent: keyNode,
      range: cloneRange(token.range),
      loc: cloneLoc(token.loc)
    };
    keyNode.keys.push(node);
  }
  processStringValue(token, ctx) {
    const valueContainer = ctx.consumeValueContainer();
    const node = {
      type: "TOMLValue",
      kind: "string",
      value: token.string,
      style: STRING_VALUE_STYLE_MAP[token.type],
      multiline: isMultiLineString(token),
      parent: valueContainer.parent,
      range: cloneRange(token.range),
      loc: cloneLoc(token.loc)
    };
    return valueContainer.set(node);
  }
  processNumberValue(token, ctx) {
    const valueContainer = ctx.consumeValueContainer();
    const text2 = this.text;
    const [startRange, endRange] = token.range;
    let numberString = null;
    const getNumberText = () => {
      return numberString ?? (numberString = text2.slice(startRange, endRange).replace(/_/g, ""));
    };
    let node;
    if (token.type === "Integer") node = {
      type: "TOMLValue",
      kind: "integer",
      value: token.number,
      bigint: token.bigint,
      get number() {
        return getNumberText();
      },
      parent: valueContainer.parent,
      range: cloneRange(token.range),
      loc: cloneLoc(token.loc)
    };
    else node = {
      type: "TOMLValue",
      kind: "float",
      value: token.number,
      get number() {
        return getNumberText();
      },
      parent: valueContainer.parent,
      range: cloneRange(token.range),
      loc: cloneLoc(token.loc)
    };
    return valueContainer.set(node);
  }
  processBooleanValue(token, ctx) {
    const valueContainer = ctx.consumeValueContainer();
    const node = {
      type: "TOMLValue",
      kind: "boolean",
      value: token.boolean,
      parent: valueContainer.parent,
      range: cloneRange(token.range),
      loc: cloneLoc(token.loc)
    };
    return valueContainer.set(node);
  }
  processDateTimeValue(token, ctx) {
    const valueContainer = ctx.consumeValueContainer();
    const node = {
      type: "TOMLValue",
      kind: DATETIME_VALUE_KIND_MAP[token.type],
      value: token.date,
      datetime: token.value,
      parent: valueContainer.parent,
      range: cloneRange(token.range),
      loc: cloneLoc(token.loc)
    };
    return valueContainer.set(node);
  }
  processArray(token, ctx) {
    const valueContainer = ctx.consumeValueContainer();
    const node = {
      type: "TOMLArray",
      elements: [],
      parent: valueContainer.parent,
      range: cloneRange(token.range),
      loc: cloneLoc(token.loc)
    };
    const nextToken = ctx.nextToken({ valuesEnabled: true });
    if (isRightBracket(nextToken)) {
      applyEndLoc(node, nextToken);
      return valueContainer.set(node);
    }
    ctx.backToken();
    return this.processArrayValue(node, valueContainer, ctx);
  }
  processArrayValue(node, valueContainer, ctx) {
    ctx.addValueContainer({
      parent: node,
      set: (valNode) => {
        node.elements.push(valNode);
        let nextToken = ctx.nextToken({ valuesEnabled: true });
        const hasComma = isComma(nextToken);
        if (hasComma) nextToken = ctx.nextToken({ valuesEnabled: true });
        if (isRightBracket(nextToken)) {
          applyEndLoc(node, nextToken);
          return valueContainer.set(node);
        }
        if (hasComma) {
          ctx.backToken();
          return this.processArrayValue(node, valueContainer, ctx);
        }
        return ctx.reportParseError(nextToken ? "missing-comma" : "unterminated-array", nextToken);
      }
    });
    return ["VALUE"];
  }
  processInlineTable(token, ctx) {
    const valueContainer = ctx.consumeValueContainer();
    const node = {
      type: "TOMLInlineTable",
      body: [],
      parent: valueContainer.parent,
      range: cloneRange(token.range),
      loc: cloneLoc(token.loc)
    };
    const needSameLine = this.tomlVersion.gte(1, 1) ? void 0 : "invalid-inline-table-newline";
    const nextToken = ctx.nextToken({ needSameLine });
    if (nextToken) {
      if (isBare(nextToken) || isString(nextToken)) return this.processInlineTableKeyValue(nextToken, node, valueContainer, ctx);
      if (isRightBrace(nextToken)) {
        applyEndLoc(node, nextToken);
        return valueContainer.set(node);
      }
    }
    return ctx.reportParseError("unexpected-token", nextToken);
  }
  processInlineTableKeyValue(token, inlineTableNode, valueContainer, ctx) {
    const keyValueNode = {
      type: "TOMLKeyValue",
      key: null,
      value: null,
      parent: inlineTableNode,
      range: cloneRange(token.range),
      loc: cloneLoc(token.loc)
    };
    inlineTableNode.body.push(keyValueNode);
    const { nextToken: targetToken } = this.processKeyNode(token, keyValueNode, ctx);
    if (!isEq(targetToken)) return ctx.reportParseError("missing-equals-sign", targetToken);
    const needSameLine = this.tomlVersion.gte(1, 1) ? void 0 : "invalid-inline-table-newline";
    ctx.addValueContainer({
      parent: keyValueNode,
      set: (valNode) => {
        keyValueNode.value = valNode;
        applyEndLoc(keyValueNode, valNode);
        let nextToken = ctx.nextToken({ needSameLine });
        if (isComma(nextToken)) {
          nextToken = ctx.nextToken({ needSameLine });
          if (nextToken && (isBare(nextToken) || isString(nextToken))) return this.processInlineTableKeyValue(nextToken, inlineTableNode, valueContainer, ctx);
          if (isRightBrace(nextToken)) {
            if (this.tomlVersion.lt(1, 1)) return ctx.reportParseError("invalid-trailing-comma-in-inline-table", nextToken);
          } else return ctx.reportParseError(nextToken ? "unexpected-token" : "unterminated-inline-table", nextToken);
        }
        if (isRightBrace(nextToken)) {
          applyEndLoc(inlineTableNode, nextToken);
          return valueContainer.set(inlineTableNode);
        }
        return ctx.reportParseError(nextToken ? "missing-comma" : "unterminated-inline-table", nextToken);
      }
    });
    ctx.needSameLine = "invalid-key-value-newline";
    return ["VALUE"];
  }
};
function isDot(token) {
  return isPunctuator(token) && token.value === ".";
}
function isEq(token) {
  return isPunctuator(token) && token.value === "=";
}
function isLeftBracket(token) {
  return isPunctuator(token) && token.value === "[";
}
function isRightBracket(token) {
  return isPunctuator(token) && token.value === "]";
}
function isLeftBrace(token) {
  return isPunctuator(token) && token.value === "{";
}
function isRightBrace(token) {
  return isPunctuator(token) && token.value === "}";
}
function isComma(token) {
  return isPunctuator(token) && token.value === ",";
}
function isPunctuator(token) {
  return Boolean(token && token.type === "Punctuator");
}
function isBare(token) {
  return token.type === "Bare";
}
function isString(token) {
  return token.type === "BasicString" || token.type === "LiteralString";
}
function isMultiLineString(token) {
  return token.type === "MultiLineBasicString" || token.type === "MultiLineLiteralString";
}
function isNumber(token) {
  return token.type === "Integer" || token.type === "Float";
}
function isBoolean(token) {
  return token.type === "Boolean";
}
function isDateTime(token) {
  return token.type === "OffsetDateTime" || token.type === "LocalDateTime" || token.type === "LocalDate" || token.type === "LocalTime";
}
function applyEndLoc(node, child) {
  if (child) {
    node.range[1] = child.range[1];
    node.loc.end = clonePos(child.loc.end);
  }
}
function cloneRange(range) {
  return [range[0], range[1]];
}
function cloneLoc(loc) {
  return {
    start: clonePos(loc.start),
    end: clonePos(loc.end)
  };
}
function clonePos(pos) {
  return {
    line: pos.line,
    column: pos.column
  };
}
var tomlKeys = {
  Program: ["body"],
  TOMLTopLevelTable: ["body"],
  TOMLTable: ["key", "body"],
  TOMLKeyValue: ["key", "value"],
  TOMLKey: ["keys"],
  TOMLArray: ["elements"],
  TOMLInlineTable: ["body"],
  TOMLBare: [],
  TOMLQuoted: [],
  TOMLValue: []
};
var KEYS3 = unionWith(tomlKeys);
function parseForESLint(code, options) {
  return {
    ast: new TOMLParser(code, options).parse(),
    visitorKeys: KEYS3,
    services: { isTOML: true }
  };
}
var getStaticTOMLValue = generateConvertTOMLValue((node) => node.value);
function generateConvertTOMLValue(convertValue) {
  function resolveValue(node, baseTable) {
    return resolver[node.type](node, baseTable);
  }
  const resolver = {
    Program(node, baseTable = {}) {
      return resolveValue(node.body[0], baseTable);
    },
    TOMLTopLevelTable(node, baseTable = {}) {
      for (const body of node.body) resolveValue(body, baseTable);
      return baseTable;
    },
    TOMLKeyValue(node, baseTable = {}) {
      const value = resolveValue(node.value);
      set(baseTable, resolveValue(node.key), value);
      return baseTable;
    },
    TOMLTable(node, baseTable = {}) {
      const table2 = getTable(baseTable, resolveValue(node.key), node.kind === "array");
      for (const body of node.body) resolveValue(body, table2);
      return baseTable;
    },
    TOMLArray(node) {
      return node.elements.map((e) => resolveValue(e));
    },
    TOMLInlineTable(node) {
      const table2 = {};
      for (const body of node.body) resolveValue(body, table2);
      return table2;
    },
    TOMLKey(node) {
      return node.keys.map((key) => resolveValue(key));
    },
    TOMLBare(node) {
      return node.name;
    },
    TOMLQuoted(node) {
      return node.value;
    },
    TOMLValue(node) {
      return convertValue(node);
    }
  };
  return (node) => resolveValue(node);
}
function getTable(baseTable, keys, array) {
  let target = baseTable;
  for (let index = 0; index < keys.length - 1; index++) {
    const key = keys[index];
    target = getNextTargetFromKey(target, key);
  }
  const lastKey = last(keys);
  const lastTarget = target[lastKey];
  if (lastTarget == null) {
    const tableValue$1 = {};
    target[lastKey] = array ? [tableValue$1] : tableValue$1;
    return tableValue$1;
  }
  if (isValue(lastTarget)) {
    const tableValue$1 = {};
    target[lastKey] = array ? [tableValue$1] : tableValue$1;
    return tableValue$1;
  }
  if (!array) {
    if (Array.isArray(lastTarget)) {
      const tableValue$1 = {};
      target[lastKey] = tableValue$1;
      return tableValue$1;
    }
    return lastTarget;
  }
  if (Array.isArray(lastTarget)) {
    const tableValue$1 = {};
    lastTarget.push(tableValue$1);
    return tableValue$1;
  }
  const tableValue = {};
  target[lastKey] = [tableValue];
  return tableValue;
  function getNextTargetFromKey(currTarget, key) {
    const nextTarget = currTarget[key];
    if (nextTarget == null) {
      const val = {};
      currTarget[key] = val;
      return val;
    }
    if (isValue(nextTarget)) {
      const val = {};
      currTarget[key] = val;
      return val;
    }
    let resultTarget = nextTarget;
    while (Array.isArray(resultTarget)) {
      const lastIndex = resultTarget.length - 1;
      const nextElement = resultTarget[lastIndex];
      if (isValue(nextElement)) {
        const val = {};
        resultTarget[lastIndex] = val;
        return val;
      }
      resultTarget = nextElement;
    }
    return resultTarget;
  }
}
function set(baseTable, keys, value) {
  let target = baseTable;
  for (let index = 0; index < keys.length - 1; index++) {
    const key = keys[index];
    const nextTarget = target[key];
    if (nextTarget == null) {
      const val = {};
      target[key] = val;
      target = val;
    } else if (isValue(nextTarget) || Array.isArray(nextTarget)) {
      const val = {};
      target[key] = val;
      target = val;
    } else target = nextTarget;
  }
  target[last(keys)] = value;
}
function isValue(value) {
  return typeof value !== "object" || value instanceof Date;
}
function parseTOML(code, options) {
  return parseForESLint(code, options).ast;
}

// src/core/ops/atomic-file.ts
import { accessSync as accessSync2, chmodSync, constants as fsConstants2, lstatSync as lstatSync4, mkdirSync as mkdirSync3, readlinkSync, renameSync as renameSync2, statSync as statSync3, unlinkSync, writeFileSync } from "node:fs";
import path5 from "node:path";
function sleepSync(ms) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}
function errCode(e) {
  return e.code;
}
function renameWithRetry(from, to, opts = {}) {
  const rename = opts.rename ?? renameSync2;
  const sleep = opts.sleep ?? sleepSync;
  const win = (opts.platform ?? process.platform) === "win32";
  for (let attempt = 0; ; attempt += 1) {
    try {
      rename(from, to);
      return;
    } catch (e) {
      const busy = win && ATOMIC_RENAME_BUSY_CODES.includes(errCode(e) ?? "");
      if (!busy || attempt >= ATOMIC_RENAME_RETRIES) throw e;
      sleep(ATOMIC_RENAME_DELAY_MS);
    }
  }
}
function unlinkWithRetry(file, opts = {}) {
  const unlink = opts.unlink ?? unlinkSync;
  const sleep = opts.sleep ?? sleepSync;
  const win = (opts.platform ?? process.platform) === "win32";
  for (let attempt = 0; ; attempt += 1) {
    try {
      unlink(file);
      return;
    } catch (e) {
      if (errCode(e) === "ENOENT") return;
      const busy = win && ATOMIC_RENAME_BUSY_CODES.includes(errCode(e) ?? "");
      if (!busy || attempt >= ATOMIC_RENAME_RETRIES) throw replaceFailure(file, e, opts);
      sleep(ATOMIC_RENAME_DELAY_MS);
    }
  }
}
function replaceFailure(file, e, opts = {}) {
  const code = errCode(e) ?? "";
  const cause = e.message;
  const win = (opts.platform ?? process.platform) === "win32";
  const access = !win && code === EACCES ? (opts.dirAccess ?? dirAccessOf)(path5.dirname(landingFile(file))) : void 0;
  if (access === void 0 && ATOMIC_RENAME_BUSY_CODES.includes(code)) {
    return new Error(`Could not replace ${file}: ${cause}. Fix: close the program using ${file}, then re-run`, { cause: e });
  }
  const dir = path5.dirname(landingFile(file));
  const fix = access === void 0 || access.writable ? "check the path and its permissions" : access.owned ? `${dir} is not writable; run: chmod u+w ${dir}` : `${dir} is owned by another user; run: sudo chown -R "$(id -un)" ${dir}`;
  return new Error(`Could not write ${file}: ${cause}. Fix: ${fix}, then re-run`, { cause: e });
}
var EACCES = "EACCES";
function dirAccessOf(dir) {
  try {
    const owned = process.getuid === void 0 || statSync3(dir).uid === process.getuid();
    try {
      accessSync2(dir, fsConstants2.W_OK);
      return { owned, writable: true };
    } catch {
      return { owned, writable: false };
    }
  } catch {
    return { owned: true, writable: true };
  }
}
function removeTmpFile(tmp, opts = {}) {
  try {
    unlinkWithRetry(tmp, opts);
  } catch {
  }
}
var LINK_HOPS_MAX = 40;
function landingFile(file) {
  let cur = file;
  for (let hop = 0; hop < LINK_HOPS_MAX; hop += 1) {
    let link;
    try {
      if (!lstatSync4(cur).isSymbolicLink()) return cur;
      link = readlinkSync(cur);
    } catch {
      return cur;
    }
    cur = path5.resolve(path5.dirname(cur), link);
  }
  return cur;
}
function atomicWriteFile(file, text2, opts = {}) {
  const target = landingFile(file);
  mkdirSync3(path5.dirname(target), { recursive: true });
  const tmp = path5.join(path5.dirname(target), `${ATOMIC_TMP_PREFIX}${path5.basename(target)}${ATOMIC_TMP_MARK}${process.pid}`);
  let mode;
  try {
    mode = statSync3(target).mode & 4095;
  } catch {
  }
  try {
    (opts.write ?? writeFileSync)(tmp, text2);
    if (mode !== void 0) chmodSync(tmp, mode);
    renameWithRetry(tmp, target, opts);
  } catch (e) {
    removeTmpFile(tmp, opts);
    throw replaceFailure(file, e, opts);
  }
}

// src/core/ops/bundle-dir.ts
import { existsSync as existsSync4 } from "node:fs";
import { dirname as dirname3, join as join6 } from "node:path";
import { fileURLToPath } from "node:url";
function bundleDirOf(argv1, moduleFile) {
  const own2 = dirname3(argv1);
  if (existsSync4(join6(own2, SERVER_ENTRY_FILE))) return own2;
  let dir = dirname3(moduleFile);
  for (; ; ) {
    if (existsSync4(join6(dir, SERVER_ENTRY_FILE))) return dir;
    const up = dirname3(dir);
    if (up === dir) return own2;
    dir = up;
  }
}
var memo;
function ownBundleDir() {
  const argv1 = process.argv[1] ?? "";
  if (memo?.argv1 !== argv1) memo = { argv1, dir: bundleDirOf(argv1, fileURLToPath(import.meta.url)) };
  return memo.dir;
}

// src/core/ops/host-config.ts
function opencodeConfigFile(path18) {
  const jsonc = join7(dirname4(path18), OPENCODE_CONFIG_FILES[0]);
  return existsSync5(jsonc) ? jsonc : path18;
}
function stripJsonComments(text2) {
  let out2 = "";
  let i2 = 0;
  while (i2 < text2.length) {
    const c3 = text2[i2];
    if (c3 === '"') {
      let j2 = i2 + 1;
      while (j2 < text2.length && text2[j2] !== '"') j2 += text2[j2] === "\\" ? 2 : 1;
      out2 += text2.slice(i2, j2 + 1);
      i2 = j2 + 1;
    } else if (c3 === "/" && text2[i2 + 1] === "/") {
      while (i2 < text2.length && text2[i2] !== "\n") {
        out2 += " ";
        i2 += 1;
      }
    } else if (c3 === "/" && text2[i2 + 1] === "*") {
      const end = text2.indexOf("*/", i2 + 2);
      const stop = end < 0 ? text2.length : end + 2;
      for (; i2 < stop; i2 += 1) out2 += text2[i2] === "\n" ? "\n" : " ";
    } else {
      out2 += c3;
      i2 += 1;
    }
  }
  return out2;
}
var Scanner = class {
  i = 0;
  s;
  constructor(s) {
    this.s = s;
  }
  ws() {
    while (this.i < this.s.length && " 	\r\n".includes(this.s[this.i])) this.i += 1;
  }
  fail() {
    throw new SyntaxError("offset " + this.i);
  }
  str() {
    const start = this.i;
    this.i += 1;
    while (this.i < this.s.length && this.s[this.i] !== '"') this.i += this.s[this.i] === "\\" ? 2 : 1;
    if (this.i >= this.s.length) this.fail();
    this.i += 1;
    return JSON.parse(this.s.slice(start, this.i));
  }
  value() {
    this.ws();
    const start = this.i;
    const c3 = this.s[this.i];
    if (c3 === "{") {
      this.i += 1;
      const members = [];
      for (; ; ) {
        this.ws();
        if (this.s[this.i] === "}") break;
        if (this.s[this.i] !== '"') this.fail();
        const keyStart = this.i;
        const key = this.str();
        this.ws();
        if (this.s[this.i] !== ":") this.fail();
        this.i += 1;
        members.push({ key, keyStart, node: this.value() });
        this.ws();
        if (this.s[this.i] === ",") {
          this.i += 1;
          continue;
        }
        if (this.s[this.i] !== "}") this.fail();
      }
      this.i += 1;
      return { kind: "object", start, end: this.i, members };
    }
    if (c3 === "[") {
      this.i += 1;
      const items = [];
      for (; ; ) {
        this.ws();
        if (this.s[this.i] === "]") break;
        items.push(this.value());
        this.ws();
        if (this.s[this.i] === ",") {
          this.i += 1;
          continue;
        }
        if (this.s[this.i] !== "]") this.fail();
      }
      this.i += 1;
      return { kind: "array", start, end: this.i, items };
    }
    if (c3 === '"') {
      this.str();
      return { kind: "scalar", start, end: this.i };
    }
    while (this.i < this.s.length && !" 	\r\n,}]".includes(this.s[this.i])) this.i += 1;
    if (this.i === start) this.fail();
    return { kind: "scalar", start, end: this.i };
  }
};
function blankTrailingCommas(s) {
  let out2 = "";
  for (let i2 = 0; i2 < s.length; i2 += 1) {
    const c3 = s[i2];
    if (c3 === '"') {
      let j2 = i2 + 1;
      while (j2 < s.length && s[j2] !== '"') j2 += s[j2] === "\\" ? 2 : 1;
      out2 += s.slice(i2, j2 + 1);
      i2 = j2;
      continue;
    }
    if (c3 === ",") {
      let j2 = i2 + 1;
      while (j2 < s.length && " 	\r\n".includes(s[j2])) j2 += 1;
      if (s[j2] === "}" || s[j2] === "]") {
        out2 += " ";
        continue;
      }
    }
    out2 += c3;
  }
  return out2;
}
function scanJson(text2, format) {
  const clean = format === "jsonc" ? blankTrailingCommas(stripJsonComments(text2)) : text2;
  if (clean.trim() === "") return { clean, root: null, value: {} };
  const value = JSON.parse(clean);
  const sc = new Scanner(clean);
  const root = sc.value();
  sc.ws();
  if (sc.i !== clean.length) sc.fail();
  return { clean, root, value };
}
function keyNames(key) {
  return key.keys.map((k) => k.type === "TOMLBare" ? k.name : k.value);
}
function lineStartOf(text2, at) {
  return at === 0 ? 0 : text2.lastIndexOf("\n", at - 1) + 1;
}
function lineEndOf(text2, at) {
  const nl = text2.indexOf("\n", at);
  return nl < 0 ? text2.length : nl + 1;
}
function tomlValue(text2) {
  return getStaticTOMLValue(parseTOML(text2));
}
function scanToml(text2) {
  const program = parseTOML(text2);
  const tables = [];
  const keys = [];
  const addKey = (base, kv) => {
    keys.push({ base, full: [...base, ...keyNames(kv.key)], start: kv.range[0], end: kv.range[1], inline: kv.value.type === "TOMLInlineTable" });
  };
  for (const node of program.body[0].body) {
    if (node.type === "TOMLKeyValue") {
      addKey([], node);
      continue;
    }
    if (!node.resolvedKey.every((seg) => typeof seg === "string")) continue;
    const path18 = node.resolvedKey;
    for (const kv of node.body) addKey(path18, kv);
    if (node.kind !== "standard") continue;
    const start = lineStartOf(text2, node.range[0]);
    const headEnd = lineEndOf(text2, node.key.range[1]);
    const last2 = node.body[node.body.length - 1];
    tables.push({
      path: path18,
      header: text2.slice(start, text2[headEnd - 1] === "\n" ? headEnd - 1 : headEnd),
      start,
      end: last2 === void 0 ? headEnd : lineEndOf(text2, last2.range[1])
    });
  }
  return { value: getStaticTOMLValue(program), tables, keys };
}
function tomlTableSpans(text2) {
  return scanToml(text2).tables;
}
function parseReason(e) {
  const at = e.message.indexOf('"');
  if (at === -1) return e.message;
  let head = e.message.slice(0, at).trimEnd();
  if (head.endsWith("...")) head = head.slice(0, -3).trimEnd();
  return head.endsWith(",") ? head.slice(0, -1) : head;
}
function parseHostConfig(agent, path18, text2, format) {
  try {
    return format === "toml" ? scanToml(text2).value : scanJson(text2, format).value;
  } catch (e) {
    const detail = e instanceof ParseError ? `line ${e.lineNumber}, column ${e.column + 1}: ${e.message}` : e instanceof SyntaxError ? parseReason(e) : void 0;
    throw new CtxError("CONFIG_PARSE_FAILED", detail === void 0 ? { agent, path: path18, format } : { agent, path: path18, format, detail });
  }
}
function hostConfigValueAt(value, path18) {
  let cur = value;
  for (const seg of path18) {
    if (!isPlainObject(cur)) return void 0;
    cur = cur[seg];
  }
  return cur;
}
function isPlainObject(v) {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}
function sameValue(a2, b2) {
  if (a2 === b2) return true;
  if (Array.isArray(a2) && Array.isArray(b2)) return a2.length === b2.length && a2.every((x2, k) => sameValue(x2, b2[k]));
  if (isPlainObject(a2) && isPlainObject(b2)) {
    const ka = Object.keys(a2);
    return ka.length === Object.keys(b2).length && ka.every((k) => sameValue(a2[k], b2[k]));
  }
  return false;
}
function lineIndent(text2, at) {
  let s = at;
  while (s > 0 && text2[s - 1] !== "\n") s -= 1;
  let e = s;
  while (text2[e] === " " || text2[e] === "	") e += 1;
  return text2.slice(s, e);
}
function indentUnit(root, clean) {
  if (root === null || root.kind !== "object" || root.members.length === 0) return JSON_INDENT_UNIT;
  const own2 = lineIndent(clean, root.members[0].keyStart);
  return own2 === "" ? JSON_INDENT_UNIT : own2;
}
function render(value, unit, base) {
  return JSON.stringify(value, null, unit).split("\n").join("\n" + base);
}
function nest(path18, value) {
  let out2 = value;
  for (let k = path18.length - 1; k >= 0; k -= 1) out2 = { [path18[k]]: out2 };
  return out2;
}
function dropJsonMember(text2, clean, obj, m2) {
  const k = obj.members.indexOf(m2);
  if (obj.members.length === 1) return text2.slice(0, obj.start + 1) + text2.slice(obj.end - 1);
  if (k === obj.members.length - 1) return text2.slice(0, obj.members[k - 1].node.end) + text2.slice(m2.node.end);
  let start = m2.keyStart;
  let end = m2.node.end;
  while (clean[end] !== ",") end += 1;
  end += 1;
  const ls = lineStartOf(text2, start);
  const le = lineEndOf(clean, end);
  if (clean.slice(ls, start).trim() === "" && clean.slice(end, le).trim() === "") {
    start = ls;
    end = le;
  } else while (clean[end] === " " || clean[end] === "	") end += 1;
  return text2.slice(0, start) + text2.slice(end);
}
function setJsonText(text2, format, path18, value) {
  const doc = scanJson(text2, format);
  const unit = indentUnit(doc.root, doc.clean);
  if (doc.root === null) return value === void 0 ? text2 : render(nest(path18, value), unit, "") + "\n";
  let node = doc.root;
  let depth = 0;
  let owner;
  let hitMember;
  while (depth < path18.length && node.kind === "object") {
    const hit = node.members.find((m2) => m2.key === path18[depth]);
    if (hit === void 0) break;
    owner = node;
    hitMember = hit;
    node = hit.node;
    depth += 1;
  }
  if (value === void 0) return depth === path18.length && owner !== void 0 && hitMember !== void 0 ? dropJsonMember(text2, doc.clean, owner, hitMember) : text2;
  if (depth === path18.length) {
    return text2.slice(0, node.start) + render(value, unit, lineIndent(doc.clean, node.start)) + text2.slice(node.end);
  }
  if (node.kind !== "object") throw new SyntaxError("not an object at " + path18.slice(0, depth).join("."));
  const rest = nest(path18.slice(depth + 1), value);
  const last2 = node.members[node.members.length - 1];
  if (last2 === void 0) {
    const base2 = lineIndent(doc.clean, node.start);
    const member2 = "\n" + base2 + unit + JSON.stringify(path18[depth]) + ": " + render(rest, unit, base2 + unit) + "\n" + base2;
    return text2.slice(0, node.start + 1) + member2 + text2.slice(node.end - 1);
  }
  const base = lineIndent(doc.clean, last2.keyStart);
  let at = last2.node.end;
  while (" 	\r\n".includes(doc.clean[at])) at += 1;
  const trailing = doc.clean[at] === ",";
  const insertAt = trailing ? at + 1 : last2.node.end;
  const member = (trailing ? "" : ",") + "\n" + base + JSON.stringify(path18[depth]) + ": " + render(rest, unit, base);
  return text2.slice(0, insertAt) + member + text2.slice(insertAt);
}
function tomlScalar(v) {
  if (Array.isArray(v)) return "[" + v.map(tomlScalar).join(", ") + "]";
  if (isPlainObject(v)) return "{ " + Object.entries(v).map(([k, x2]) => tomlHeaderKey(k) + " = " + tomlScalar(x2)).join(", ") + " }";
  if (typeof v === "string") return JSON.stringify(v);
  if (typeof v === "number" || typeof v === "boolean") return String(v);
  throw new SyntaxError("unsupported TOML value");
}
function tomlHeaderKey(seg) {
  if (seg === "") return '""';
  for (const ch of seg) {
    const bare = ch >= "a" && ch <= "z" || ch >= "A" && ch <= "Z" || ch >= "0" && ch <= "9" || ch === "_" || ch === "-";
    if (!bare) return JSON.stringify(seg);
  }
  return seg;
}
function tomlBlock(path18, value) {
  let out2 = "[" + path18.map(tomlHeaderKey).join(".") + "]\n";
  const subs = [];
  for (const [k, v] of Object.entries(value)) {
    if (isPlainObject(v)) subs.push(tomlBlock([...path18, k], v));
    else out2 += tomlHeaderKey(k) + " = " + tomlScalar(v) + "\n";
  }
  return [out2, ...subs].join("\n");
}
function under(path18, prefix) {
  return path18.length >= prefix.length && prefix.every((seg, k) => path18[k] === seg);
}
function keyLineRange(text2, k) {
  const ls = lineStartOf(text2, k.start);
  const le = lineEndOf(text2, k.end);
  const rest = text2.slice(k.end, le).trim();
  const alone = text2.slice(ls, k.start).trim() === "" && (rest === "" || rest.startsWith("#"));
  return alone ? [ls, le] : [k.start, k.end];
}
function withValueAt(root, rel, value) {
  if (rel.length === 0) return value;
  const base = isPlainObject(root) ? { ...root } : {};
  const next = withValueAt(base[rel[0]], rel.slice(1), value);
  if (next === void 0) delete base[rel[0]];
  else base[rel[0]] = next;
  return base;
}
function replaceToml(text2, doc, path18, value) {
  const block2 = value === void 0 ? "" : tomlBlock(path18, value);
  const owned = doc.tables.filter((t2) => under(t2.path, path18));
  const cuts = doc.keys.filter((k) => under(k.full, path18) && !under(k.base, path18)).map((k) => [...keyLineRange(text2, k), ""]);
  owned.forEach((t2, n3) => cuts.push([t2.start, t2.end, n3 === 0 ? block2 : ""]));
  cuts.sort((a2, b2) => b2[0] - a2[0]);
  let out2 = text2;
  for (const [s, e, put] of cuts) out2 = out2.slice(0, s) + put + out2.slice(e);
  if (owned.length > 0 || block2 === "") return out2;
  const sep4 = out2 === "" ? "" : out2.endsWith("\n\n") ? "" : out2.endsWith("\n") ? "\n" : "\n\n";
  return out2 + sep4 + block2;
}
var tableLike = (v) => v === void 0 || isPlainObject(v);
function setTomlText(text2, path18, value) {
  if (value !== void 0 && !isPlainObject(value)) throw new SyntaxError("TOML edits replace a whole table");
  const doc = scanToml(text2);
  const cur = hostConfigValueAt(doc.value, path18);
  if (sameValue(cur, value)) return text2;
  const inline = doc.keys.find((k) => k.inline && k.full.length < path18.length && under(path18, k.full));
  if (inline !== void 0) {
    const whole = withValueAt(hostConfigValueAt(doc.value, inline.full), path18.slice(inline.full.length), value);
    return replaceToml(text2, doc, inline.full, whole);
  }
  if (isPlainObject(cur) && isPlainObject(value)) {
    const names = [.../* @__PURE__ */ new Set([...Object.keys(cur), ...Object.keys(value)])].filter((k) => !sameValue(cur[k], value[k]));
    if (names.every((k) => tableLike(cur[k]) && tableLike(value[k]))) {
      let out2 = text2;
      for (const k of names) out2 = setTomlText(out2, [...path18, k], value[k]);
      return out2;
    }
  }
  return replaceToml(text2, doc, path18, value);
}
function setText(agent, path18, text2, format, key, value) {
  try {
    if (format !== "toml") return setJsonText(text2, format, key, value);
    const out2 = setTomlText(text2, key, value);
    const landed = hostConfigValueAt(tomlValue(out2), key);
    const emptyTable = isPlainObject(value) && Object.keys(value).length === 0;
    if (!sameValue(landed, value) && !(emptyTable && landed === void 0)) throw new SyntaxError("edit did not land");
    return out2;
  } catch {
    throw new CtxError("CONFIG_PARSE_FAILED", { agent, path: path18, format });
  }
}
function isNodeCommand(command) {
  if (typeof command !== "string") return false;
  let at = -1;
  for (const sep4 of V1_PATH_SEPS) at = Math.max(at, command.lastIndexOf(sep4));
  const exe = command.slice(at + 1).toLowerCase();
  return exe === HOST_NODE_COMMAND || exe === HOST_NODE_COMMAND + EXE_SUFFIX;
}
function ownMcpValue(agent, node, server) {
  const mcp = OWN_MCP_ENTRY[agent];
  if (mcp === void 0) return void 0;
  return { ...mcp.fields, [MCP_COMMAND_FIELD]: node, [MCP_ARGS_FIELD]: [server, AGENT_ARG, agent] };
}
function opencodePluginFile() {
  return ownBundleDir();
}
function applyEdits(agent, path18, text2, format, wanted) {
  const parsed = parseHostConfig(agent, path18, text2, format);
  let out2 = text2;
  const edits = [];
  for (const [key, after] of wanted) {
    const before = hostConfigValueAt(parsed, key);
    if (sameValue(before, after)) continue;
    out2 = setText(agent, path18, out2, format, key, after);
    edits.push({ path: key.join("."), before, after });
  }
  return { text: out2, format, edits };
}
function editHostConfigText(agent, path18, text2, format, wanted) {
  return applyEdits(agent, path18, text2, format, wanted);
}

// src/core/ops/detect-v1.ts
var isObj = (v) => typeof v === "object" && v !== null && !Array.isArray(v);
var keyPath = (...parts) => parts.join(".");
var finding = (file, path18, reason) => ({ file, path: path18, reason });
function stripJsonc(text2) {
  let out2 = "";
  let inStr = false;
  let esc = false;
  for (let i2 = 0; i2 < text2.length; i2++) {
    const c3 = text2[i2];
    if (inStr) {
      out2 += c3;
      if (esc) esc = false;
      else if (c3 === "\\") esc = true;
      else if (c3 === '"') inStr = false;
      continue;
    }
    if (c3 === '"') {
      inStr = true;
      out2 += c3;
      continue;
    }
    if (c3 === "/" && text2[i2 + 1] === "/") {
      while (i2 < text2.length && text2[i2] !== "\n") i2++;
      out2 += "\n";
      continue;
    }
    if (c3 === "/" && text2[i2 + 1] === "*") {
      const end = text2.indexOf("*/", i2 + 2);
      i2 = end === -1 ? text2.length : end + 1;
      continue;
    }
    if (c3 === ",") {
      let j2 = i2 + 1;
      while (j2 < text2.length && " 	\r\n".includes(text2[j2])) j2++;
      if (text2[j2] === "}" || text2[j2] === "]") continue;
    }
    out2 += c3;
  }
  return out2;
}
function readJson(file) {
  try {
    return JSON.parse(stripJsonc(hostText(readFileSync3(file, "utf8"))));
  } catch {
    return void 0;
  }
}
function readText(file) {
  try {
    return hostText(readFileSync3(file, "utf8"));
  } catch {
    return "";
  }
}
function readTomlTables(file) {
  try {
    return tomlTableSpans(readText(file));
  } catch {
    return [];
  }
}
function readTomlValue(file) {
  try {
    return parseHostConfig("codex", file, readText(file), "toml");
  } catch {
    return {};
  }
}
function isV2McpTable(v) {
  if (!isObj(v) || !isNodeCommand(v[MCP_COMMAND_FIELD])) return false;
  const first = Array.isArray(v[MCP_ARGS_FIELD]) ? v[MCP_ARGS_FIELD][0] : void 0;
  if (typeof first !== "string") return false;
  let at = -1;
  for (const sep4 of V1_PATH_SEPS) at = Math.max(at, first.lastIndexOf(sep4));
  return first.slice(at + 1) === SERVER_ENTRY_FILE;
}
var listOf = (v) => Array.isArray(v) ? v : [];
var commandOf = (v) => isObj(v) && typeof v.command === "string" ? v.command : null;
function nestedCommands(doc) {
  const out2 = [];
  if (!isObj(doc) || !isObj(doc[HOOKS_KEY])) return out2;
  for (const [event, groups] of Object.entries(doc[HOOKS_KEY])) {
    listOf(groups).forEach((group2, i2) => {
      if (!isObj(group2)) return;
      listOf(group2[HOOKS_KEY]).forEach((inner, j2) => {
        const command = commandOf(inner);
        if (command !== null) out2.push({ path: keyPath(HOOKS_KEY, event, i2, HOOKS_KEY, j2), command });
      });
    });
  }
  return out2;
}
function flatCommands(events2, prefix) {
  const out2 = [];
  if (!isObj(events2)) return out2;
  for (const [event, entries] of Object.entries(events2)) {
    listOf(entries).forEach((entry2, i2) => {
      const command = commandOf(entry2);
      if (command !== null) out2.push({ path: keyPath(...prefix, event, i2), command });
    });
  }
  return out2;
}
var isV1Hook = (cmd) => cmd.includes(SERVER_KEY) && (V1_SCRIPT_NAMES.some((name) => cmd.includes(name)) || cmd.includes(V1_HOOK_COMMAND));
var isCodexScript = (cmd) => V1_PATH_SEPS.some((sep4) => V1_CODEX_SCRIPT_NAMES.some((name) => cmd.includes(V1_CODEX_HOOKS_DIR.join(sep4) + sep4 + name)));
function dataDir(dir, reason, out2) {
  if (existsSync6(dir)) out2.push(finding(dir, "", reason));
}
function mcpEntry(file, doc, out2) {
  if (isObj(doc) && isObj(doc[MCP_SERVERS_KEY]) && Object.hasOwn(doc[MCP_SERVERS_KEY], SERVER_KEY)) {
    out2.push(finding(file, keyPath(MCP_SERVERS_KEY, SERVER_KEY), V1_REASON.mcpEntry));
  }
}
function claudeShapeSettings(agentHome, out2) {
  const file = join8(agentHome, SETTINGS_FILE);
  const doc = readJson(file);
  for (const c3 of nestedCommands(doc)) {
    if (c3.command.includes(V1_CACHE_HEAL_NAME)) out2.push(finding(file, c3.path, V1_REASON.cacheHealHook));
    else if (isV1Hook(c3.command)) out2.push(finding(file, c3.path, V1_REASON.hook));
  }
  const status = isObj(doc) ? commandOf(doc[STATUS_LINE_KEY]) : null;
  if (status !== null && status.includes(V1_STATUSLINE_COMMAND)) {
    out2.push(finding(file, STATUS_LINE_KEY, V1_REASON.statusLine));
  }
  mcpEntry(file, doc, out2);
}
function v1HookFile(file, out2) {
  const doc = readJson(file);
  const cmds = isObj(doc) ? flatCommands(doc[HOOKS_KEY], [HOOKS_KEY]) : [];
  if (cmds.some((c3) => c3.command.includes(V1_HOOK_COMMAND))) out2.push(finding(file, "", V1_REASON.hookFile));
}
function scanClaudeCode(home, agentHome, out2) {
  claudeShapeSettings(agentHome, out2);
  for (const ext of V1_CACHE_HEAL_EXTS) {
    const file = join8(agentHome, V1_HOOKS_DIR_NAME, V1_CACHE_HEAL_NAME + ext);
    if (existsSync6(file)) out2.push(finding(file, "", V1_REASON.cacheHealFile));
  }
  const userFile = join8(home, CLAUDE_USER_CONFIG_FILE);
  mcpEntry(userFile, readJson(userFile), out2);
  dataDir(join8(agentHome, V1_DATA_DIR_NAME), V1_REASON.dataDir, out2);
}
function scanCodex(agentHome, out2) {
  const hooksFile = join8(agentHome, HOOKS_JSON_FILE);
  for (const c3 of nestedCommands(readJson(hooksFile))) {
    if (c3.command.includes(V1_CODEX_HOOK_COMMAND) || isCodexScript(c3.command)) {
      out2.push(finding(hooksFile, c3.path, V1_REASON.codexHook));
    }
  }
  const tomlFile = join8(agentHome, CONFIG_TOML_FILE);
  const config = readTomlValue(tomlFile);
  for (const span of readTomlTables(tomlFile)) {
    if (span.path[0] !== V1_TOML_SECTION_ROOT || span.path[1] !== SERVER_KEY) continue;
    if (isV2McpTable(hostConfigValueAt(config, span.path.slice(0, 2)))) continue;
    out2.push(finding(tomlFile, span.header.trim(), V1_REASON.codexToml));
  }
  dataDir(join8(agentHome, V1_DATA_DIR_NAME), V1_REASON.dataDir, out2);
}
function scanGemini(agentHome, out2) {
  const file = join8(agentHome, SETTINGS_FILE);
  for (const c3 of nestedCommands(readJson(file))) {
    if (c3.command.includes(SERVER_KEY)) out2.push(finding(file, c3.path, V1_REASON.hook));
  }
  dataDir(join8(agentHome, V1_DATA_DIR_NAME), V1_REASON.dataDirShared, out2);
}
function scanVscode(agentHome, project, out2) {
  if (project !== void 0) {
    v1HookFile(join8(project, GITHUB_DIR_NAME, V1_HOOKS_DIR_NAME, OWN_HOOK_FILE), out2);
    const mcpFile = join8(project, VSCODE_DIR_NAME, VSCODE_MCP_FILE);
    const doc = readJson(mcpFile);
    const servers = isObj(doc) && isObj(doc[VSCODE_MCP_SERVERS_KEY]) ? doc[VSCODE_MCP_SERVERS_KEY] : {};
    const entry2 = Object.hasOwn(servers, SERVER_KEY) ? servers[SERVER_KEY] : void 0;
    if (isObj(entry2) && (entry2.command === V1_BIN_COMMAND || listOf(entry2.args).some((a2) => a2 === V1_BIN_COMMAND))) {
      out2.push(finding(mcpFile, keyPath(VSCODE_MCP_SERVERS_KEY, SERVER_KEY), V1_REASON.vscodeMcp));
    }
    const sessions = join8(project, GITHUB_DIR_NAME, V1_DATA_DIR_NAME, V1_SESSIONS_DIR_NAME);
    dataDir(sessions, reachedThroughLink(project, sessions) ? V1_REASON.projectLink : V1_REASON.dataDir, out2);
  }
  dataDir(join8(agentHome, V1_DATA_DIR_NAME, V1_SESSIONS_DIR_NAME), V1_REASON.dataDir, out2);
}
function jsonFiles(dir) {
  try {
    return readdirSync4(dir).filter((name) => name.endsWith(KIRO_AGENT_FILE_EXT)).sort();
  } catch {
    return [];
  }
}
function scanKiro(agentHome, project, out2) {
  const agentsDir = join8(agentHome, KIRO_AGENTS_DIR);
  const defaultFile = join8(agentHome, ...KIRO_AGENT_FILE);
  for (const name of jsonFiles(agentsDir)) {
    const file = join8(agentsDir, name);
    const doc = readJson(file);
    if (isObj(doc) && doc[KIRO_AGENT_NAME_KEY] === SERVER_KEY) {
      out2.push(finding(file, "", V1_REASON.kiroAgentFile));
      continue;
    }
    if (file !== defaultFile) continue;
    for (const c3 of isObj(doc) ? flatCommands(doc[HOOKS_KEY], [HOOKS_KEY]) : []) {
      if (isV1Hook(c3.command)) out2.push(finding(file, c3.path, V1_REASON.kiroHook));
    }
  }
  const steeringDocs = [join8(agentHome, ...KIRO_STEERING_FILE)];
  if (project !== void 0) steeringDocs.push(join8(project, ...AGENT_HOME_DIR.kiro, ...KIRO_STEERING_FILE));
  for (const file of steeringDocs) {
    if (existsSync6(file)) out2.push(finding(file, "", V1_REASON.kiroSteering));
  }
  dataDir(join8(agentHome, V1_DATA_DIR_NAME), V1_REASON.dataDir, out2);
}
function piNpmIsCurrent(piAgentDir) {
  const doc = readJson(join8(piAgentDir, PI_NPM_DIR, PI_NODE_MODULES_DIR, SERVER_KEY, PI_PACKAGE_JSON_FILE));
  const version = isObj(doc) && typeof doc.version === "string" ? doc.version : "";
  return Number.parseInt(version, 10) >= PI_CURRENT_MAJOR;
}
function scanPi(piAgentDir, agentHome, out2) {
  const file = join8(piAgentDir, SETTINGS_FILE);
  const doc = readJson(file);
  listOf(isObj(doc) ? doc[PI_PACKAGES_KEY] : void 0).forEach((pkg, i2) => {
    const spec = isObj(pkg) ? pkg[PI_PACKAGE_SOURCE_KEY] : pkg;
    if (spec === V1_PI_PACKAGE && !piNpmIsCurrent(piAgentDir)) out2.push(finding(file, keyPath(PI_PACKAGES_KEY, i2), V1_REASON.piNpm));
    if (spec === PI_GIT_PACKAGE) out2.push(finding(file, keyPath(PI_PACKAGES_KEY, i2), V1_REASON.piGit));
  });
  dataDir(join8(agentHome, V1_DATA_DIR_NAME), V1_REASON.dataDir, out2);
}
function opencodeBareLoadsV1(cacheDir) {
  const doc = readJson(join8(cacheDir, OPENCODE_CACHE_PACKAGES_DIR, OPENCODE_NPM_LATEST, PI_NODE_MODULES_DIR, SERVER_KEY, PI_PACKAGE_JSON_FILE));
  const major = Number.parseInt(isObj(doc) && typeof doc.version === "string" ? doc.version : "", 10);
  return major < PI_CURRENT_MAJOR;
}
function scanOpencode(agentHome, cacheDir, out2) {
  for (const name of OPENCODE_CONFIG_FILES) {
    const file = join8(agentHome, name);
    const doc = readJson(file);
    if (!isObj(doc) || !Array.isArray(doc[OPENCODE_PLUGIN_KEY])) continue;
    let bareV1;
    doc[OPENCODE_PLUGIN_KEY].forEach((spec, i2) => {
      if (spec === V1_OPENCODE_PLUGIN_SPEC && (bareV1 ??= opencodeBareLoadsV1(cacheDir))) out2.push(finding(file, keyPath(OPENCODE_PLUGIN_KEY, i2), V1_REASON.opencodePlugin));
      if (spec === OPENCODE_GIT_SPEC) out2.push(finding(file, keyPath(OPENCODE_PLUGIN_KEY, i2), V1_REASON.opencodeGit));
    });
    return;
  }
}
function scanZcode(agentHome, out2) {
  const configFile = join8(agentHome, ZCODE_CLI_DIR, CONFIG_JSON_FILE);
  const config = readJson(configFile);
  const events2 = isObj(config) && isObj(config[HOOKS_KEY]) ? config[HOOKS_KEY][ZCODE_EVENTS_KEY] : void 0;
  for (const c3 of flatCommands(events2, [HOOKS_KEY, ZCODE_EVENTS_KEY])) {
    if (c3.command.includes(V1_HOOK_COMMAND)) out2.push(finding(configFile, c3.path, V1_REASON.zcodeHook));
  }
  const hooksFile = join8(agentHome, ZCODE_CLI_DIR, HOOKS_JSON_FILE);
  for (const c3 of nestedCommands(readJson(hooksFile))) {
    if (c3.command.includes(V1_HOOK_COMMAND)) out2.push(finding(hooksFile, c3.path, V1_REASON.zcodeHook));
  }
}
function firstTmpMatch(dir) {
  let handle;
  try {
    handle = opendirSync(dir);
  } catch {
    return null;
  }
  try {
    for (let e = handle.readSync(); e !== null; e = handle.readSync()) {
      if (e.name.startsWith(V1_TMP_PREFIX)) return e.name;
    }
    return null;
  } catch {
    return null;
  } finally {
    handle.closeSync();
  }
}
function scanAll(home, tmp, out2) {
  const root = join8(home, DATA_ROOT.slice(1));
  for (const name of V1_DATA_ROOT_ENTRIES) dataDir(join8(root, name), V1_REASON.dataRoot, out2);
  if (firstTmpMatch(tmp) !== null) out2.push(finding(tmp, V1_TMP_PREFIX + "*", V1_REASON.tmpFile));
}
function detectV1(agent, home, scope = {}) {
  const out2 = [];
  const project = scope.project;
  const agentHome = agent === "claude-code" && scope.claudeDir !== void 0 ? scope.claudeDir : agent === "codex" && scope.codexDir !== void 0 ? scope.codexDir : agent === "gemini" && scope.geminiDir !== void 0 ? scope.geminiDir : agent === "copilot-cli" && scope.copilotDir !== void 0 ? scope.copilotDir : agent === "kiro" && scope.kiroDir !== void 0 ? scope.kiroDir : agent === "opencode" && scope.opencodeDir !== void 0 ? scope.opencodeDir : join8(home, ...AGENT_HOME_DIR[agent]);
  switch (agent) {
    case "claude-code":
      scanClaudeCode(home, agentHome, out2);
      break;
    case "codex":
      scanCodex(agentHome, out2);
      break;
    case "gemini":
      scanGemini(agentHome, out2);
      break;
    case "qwen":
      claudeShapeSettings(agentHome, out2);
      dataDir(join8(agentHome, V1_DATA_DIR_NAME), V1_REASON.dataDir, out2);
      break;
    case "copilot-cli":
      v1HookFile(join8(agentHome, V1_HOOKS_DIR_NAME, OWN_HOOK_FILE), out2);
      dataDir(join8(agentHome, V1_DATA_DIR_NAME), V1_REASON.dataDir, out2);
      break;
    case "vscode":
      scanVscode(agentHome, project, out2);
      break;
    case "kiro":
      scanKiro(agentHome, project, out2);
      break;
    case "pi":
      scanPi(scope.piAgentDir !== void 0 && scope.piAgentDir !== "" ? scope.piAgentDir : join8(agentHome, PI_AGENT_DIR), agentHome, out2);
      break;
    // D-WIN-PIDIR-1: empty is unset
    case "opencode":
      scanOpencode(agentHome, scope.opencodeCacheDir ?? opencodeCacheDirOf({}, home), out2);
      break;
    case "zcode":
      scanZcode(agentHome, out2);
      break;
  }
  scanAll(home, scope.tmp ?? tmpdir(), out2);
  return out2;
}

// src/core/ops/plugin-root.ts
import { existsSync as existsSync7, readdirSync as readdirSync5, readFileSync as readFileSync4, realpathSync as realpathSync4 } from "node:fs";
import { dirname as dirname5, isAbsolute as isAbsolute3, join as join9, sep as sep3 } from "node:path";
import { fileURLToPath as fileURLToPath2 } from "node:url";
var parseOrNull = (text2) => {
  try {
    return JSON.parse(hostText(text2));
  } catch {
    return null;
  }
};
var isRecord3 = (v) => typeof v === "object" && v !== null && !Array.isArray(v);
function recordedInstalls(text2) {
  const parsed = parseOrNull(text2);
  const plugins = isRecord3(parsed) ? parsed.plugins : void 0;
  if (!isRecord3(plugins)) return [];
  const out2 = [];
  for (const key of Object.keys(plugins)) {
    const at = key.indexOf(PLUGIN_KEY_SEPARATOR);
    if ((at < 0 ? key : key.slice(0, at)) !== PLUGIN_NAME) continue;
    const entries = plugins[key];
    if (!Array.isArray(entries)) continue;
    for (const e of entries) {
      if (!isRecord3(e) || typeof e.installPath !== "string" || e.installPath === "") continue;
      const scope = typeof e.scope === "string" ? e.scope : DEFAULT_PLUGIN_SCOPE;
      const projectPath = typeof e.projectPath === "string" ? e.projectPath : void 0;
      out2.push({ key, scope, projectPath, installPath: e.installPath });
    }
  }
  return out2;
}
var readOrNull = (file) => {
  try {
    return readFileSync4(file, "utf8");
  } catch {
    return null;
  }
};
function enabledPlugins(claudeDir, project) {
  const files = [join9(claudeDir, SETTINGS_FILE)];
  if (project !== void 0) files.push(join9(project, HOST_CONFIG_DIR_NAME, SETTINGS_FILE), join9(project, HOST_CONFIG_DIR_NAME, SETTINGS_LOCAL_FILE));
  const out2 = {};
  for (const file of files) {
    const text2 = readOrNull(file);
    const doc = text2 === null ? null : parseOrNull(text2);
    const on = isRecord3(doc) ? doc[ENABLED_PLUGINS_KEY] : void 0;
    if (isRecord3(on)) Object.assign(out2, on);
  }
  return out2;
}
function liveClaudeInstall(claudeDir, project) {
  const record3 = readOrNull(join9(claudeDir, HOST_PLUGINS_DIR_NAME, INSTALLED_PLUGINS_FILE));
  const live = record3 === null ? void 0 : recordedInstalls(record3).find((r2) => !PROJECT_PLUGIN_SCOPES.includes(r2.scope) && existsSync7(r2.installPath));
  return live && { key: live.key, installPath: live.installPath, enabled: enabledPlugins(claudeDir, project)[live.key] === true };
}

// src/setup/pi-gate.ts
import { existsSync as existsSync8, readFileSync as readFileSync5, realpathSync as realpathSync5 } from "node:fs";
import path6 from "node:path";
var OWN_FILE = "pi/index.js";
var EXTENSIONS_KEY = "extensions";
var PROJECT_DIR = ".pi";
var TRUST_FILE = "trust.json";
var ALWAYS = "always";
var SOURCE_PREFIXES = ["npm:", "git:"];
function load(file) {
  if (!existsSync8(file)) return void 0;
  try {
    return { file, doc: parseHostConfig("pi", file, hostText(readFileSync5(file, "utf8")), "json") };
  } catch {
    return void 0;
  }
}
var real = (p2) => {
  try {
    return realpathSync5(p2);
  } catch {
    return path6.resolve(p2);
  }
};
function sourceName(source) {
  let s = source;
  for (const p2 of SOURCE_PREFIXES) if (s.startsWith(p2)) s = s.slice(p2.length);
  const last2 = s.split("/").pop() ?? "";
  const at = last2.indexOf("@", 1);
  const name = at > 0 ? last2.slice(0, at) : last2;
  return name.endsWith(".git") ? name.slice(0, -4) : name;
}
function isOwn(source, pkgDir, base) {
  if (typeof source !== "string") return false;
  return real(path6.resolve(base, source)) === real(pkgDir) || sourceName(source) === SERVER_KEY;
}
function ownEntries(src, pkgDir) {
  const list3 = hostConfigValueAt(src.doc, [PI_PACKAGES_KEY]);
  if (!Array.isArray(list3)) return [];
  const out2 = [];
  for (const e of list3) {
    const obj = typeof e === "object" && e !== null && !Array.isArray(e) ? e : void 0;
    if (!isOwn(obj ? obj[PI_PACKAGE_SOURCE_KEY] : e, pkgDir, path6.dirname(src.file))) continue;
    const ext = obj?.[EXTENSIONS_KEY];
    out2.push({ source: src, patterns: Array.isArray(ext) ? ext.filter((x2) => typeof x2 === "string") : void 0 });
  }
  return out2;
}
function matchesAny(patterns, pkgDir) {
  const abs = path6.join(pkgDir, OWN_FILE).split(path6.sep).join("/");
  return patterns.some((p2) => {
    const g2 = p2.startsWith("./") ? p2.slice(2) : p2;
    return [OWN_FILE, path6.posix.basename(OWN_FILE), abs].some((c3) => path6.posix.matchesGlob(c3, g2));
  });
}
var exactAny = (patterns, pkgDir) => {
  const abs = path6.join(pkgDir, OWN_FILE).split(path6.sep).join("/");
  return patterns.some((p2) => {
    const g2 = p2.startsWith("./") ? p2.slice(2) : p2;
    return g2 === OWN_FILE || g2 === abs;
  });
};
function loads(patterns, pkgDir) {
  if (patterns.length === 0) return false;
  const by = (c3) => patterns.filter((p2) => p2.startsWith(c3)).map((p2) => p2.slice(1));
  const includes = patterns.filter((p2) => !"+-!".includes(p2[0] ?? ""));
  let on = includes.length === 0 || matchesAny(includes, pkgDir);
  if (matchesAny(by("!"), pkgDir)) on = false;
  if (exactAny(by("+"), pkgDir)) on = true;
  if (exactAny(by("-"), pkgDir)) on = false;
  return on;
}
function projectTrusted(agentDir, userDoc, cwd) {
  const trust = load(path6.join(agentDir, TRUST_FILE));
  const entries = /* @__PURE__ */ new Map();
  if (trust && typeof trust.doc === "object" && trust.doc !== null) for (const [k, v] of Object.entries(trust.doc)) entries.set(real(k), v);
  let dir = real(cwd);
  for (; ; ) {
    const v = entries.get(dir);
    if (v === true || v === false) return v;
    const up = path6.dirname(dir);
    if (up === dir) break;
    dir = up;
  }
  return hostConfigValueAt(userDoc, ["defaultProjectTrust"]) === ALWAYS;
}
var piUserSettings = (env, home) => path6.join(piAgentDirOf(env, home), SETTINGS_FILE);
function piInstalledIn(env, home, pkgDir, cwd) {
  const agentDir = piAgentDirOf(env, home);
  const user = load(path6.join(agentDir, SETTINGS_FILE));
  const project = load(path6.join(cwd, PROJECT_DIR, SETTINGS_FILE));
  if (project && projectTrusted(agentDir, user?.doc, cwd) && ownEntries(project, pkgDir).length > 0) return project.file;
  return user && ownEntries(user, pkgDir).length > 0 ? user.file : void 0;
}
function piSettingsGate(env, home, pkgDir, cwd) {
  const agentDir = piAgentDirOf(env, home);
  const user = load(path6.join(agentDir, SETTINGS_FILE));
  const project = load(path6.join(cwd, PROJECT_DIR, SETTINGS_FILE));
  const projectOwn = project && projectTrusted(agentDir, user?.doc, cwd) ? ownEntries(project, pkgDir) : [];
  const effective = projectOwn.length ? projectOwn : user ? ownEntries(user, pkgDir) : [];
  if (effective.some((e2) => e2.patterns === void 0 || loads(e2.patterns, pkgDir))) return void 0;
  const e = effective[0];
  if (!e) return void 0;
  return {
    detail: `${e.source.file}: the packages[] entry for context-mode has extensions ${JSON.stringify(e.patterns)}, which leaves out ${OWN_FILE}, so pi loads no hook; remove the "extensions" filter from that entry`,
    fix: `remove the "extensions" filter from the context-mode entry in ${e.source.file}`
  };
}

// src/core/ops/doctor-env.ts
import { existsSync as existsSync9, readFileSync as readFileSync6, realpathSync as realpathSync6 } from "node:fs";
import { dirname as dirname6, isAbsolute as isAbsolute4, join as join10, relative as relative2 } from "node:path";
function bundleVersion(bundleDir) {
  try {
    const v = JSON.parse(readFileSync6(join10(bundleDir, D1_PACKAGE_FILE), "utf8")).version;
    return typeof v === "string" && v !== "" ? v : void 0;
  } catch {
    return void 0;
  }
}
function channelOf(version) {
  const at = version.indexOf(D1_PRERELEASE_SEP);
  if (at < 0) return D1_DEFAULT_TAG;
  const pre = version.slice(at + 1);
  const dot = pre.indexOf(".");
  const tag = dot < 0 ? pre : pre.slice(0, dot);
  return tag === "" ? D1_DEFAULT_TAG : tag;
}
function digits(s) {
  if (s === "") return false;
  for (const ch of s) if (ch < "0" || ch > "9") return false;
  return true;
}
function parseVersion(v) {
  const at = v.indexOf(D1_PRERELEASE_SEP);
  const core = (at < 0 ? v : v.slice(0, at)).split(NODE_VERSION_SEP);
  if (core.length !== 3 || !core.every(digits)) return null;
  const nums = [Number(core[0]), Number(core[1]), Number(core[2])];
  if (at < 0) return { core: nums, pre: [] };
  const pre = v.slice(at + 1).split(NODE_VERSION_SEP);
  if (pre[0] === "" || digits(pre[0]) || pre.length > 2) return null;
  if (pre.length === 1) return { core: nums, pre: [pre[0]] };
  return digits(pre[1]) ? { core: nums, pre: [pre[0], Number(pre[1])] } : null;
}
function sign(n3) {
  return n3 < 0 ? -1 : n3 > 0 ? 1 : 0;
}
function compareVersions(a2, b2) {
  const x2 = parseVersion(a2);
  const y = parseVersion(b2);
  if (x2 === null || y === null) return null;
  for (let k = 0; k < 3; k++) if (x2.core[k] !== y.core[k]) return sign(x2.core[k] - y.core[k]);
  if (x2.pre.length === 0 || y.pre.length === 0) return sign(y.pre.length - x2.pre.length);
  if (x2.pre[0] !== y.pre[0]) return x2.pre[0] < y.pre[0] ? -1 : 1;
  return sign((x2.pre[1] ?? -1) - (y.pre[1] ?? -1));
}

// src/core/ops/omp-import.ts
import { join as join11 } from "node:path";
var { existsSync: existsSync10, readFileSync: readFileSync7 } = process.getBuiltinModule("node:fs");
var OMP_DISABLED_SERVERS_KEY = "disabledServers";
var OMP_MCP_FILE = "mcp.json";
var OMP_CONFIG_FILE = "config.yml";
var ENABLED_PROVIDERS = "enabledProviders";
var DISABLED_PROVIDERS = "disabledProviders";
var CLAUDE_PROVIDER = "claude";
var ALL_PROVIDERS = ["*", "all"];
function ompImportFiles(env, home) {
  const agentDir = ompAgentDirOf(env, home);
  return { config: join11(agentDir, OMP_CONFIG_FILE), mcp: join11(agentDir, OMP_MCP_FILE), claude: join11(home, CLAUDE_USER_CONFIG_FILE) };
}
function readText2(file) {
  try {
    return existsSync10(file) ? hostText(readFileSync7(file, "utf8")) : void 0;
  } catch {
    return void 0;
  }
}
var unquote = (s) => {
  const t2 = s.trim();
  const q = t2[0];
  return (q === '"' || q === "'") && t2.endsWith(q) && t2.length > 1 ? t2.slice(1, -1) : t2;
};
var withoutComment = (s) => {
  const at = s.indexOf(" #");
  return at === -1 ? s : s.slice(0, at);
};
function yamlTopList(text2, key) {
  const lines = text2.split("\n").map((l2) => l2.endsWith("\r") ? l2.slice(0, -1) : l2);
  const head = `${key}:`;
  const at = lines.findIndex((l2) => l2.startsWith(head));
  if (at === -1) return [];
  const rest = withoutComment(lines[at].slice(head.length)).trim();
  if (rest.startsWith("[")) {
    const end = rest.indexOf("]");
    return (end === -1 ? rest.slice(1) : rest.slice(1, end)).split(",").map(unquote).filter((x2) => x2 !== "");
  }
  if (rest !== "") return [];
  const out2 = [];
  for (const line of lines.slice(at + 1)) {
    const t2 = line.trim();
    if (t2 === "" || t2.startsWith("#")) continue;
    if (line === line.trimStart() && !t2.startsWith("-")) break;
    if (!t2.startsWith("-")) break;
    out2.push(unquote(withoutComment(t2.slice(1))));
  }
  return out2;
}
function ompImportsUs(files, env) {
  const config = readText2(files.config) ?? "";
  if (yamlTopList(config, DISABLED_PROVIDERS).includes(CLAUDE_PROVIDER)) return false;
  const enabled = yamlTopList(config, ENABLED_PROVIDERS);
  const dirSet = env[CLAUDE_CONFIG_DIR_ENV] !== void 0 && env[CLAUDE_CONFIG_DIR_ENV] !== "";
  if (!dirSet && !enabled.some((p2) => p2 === CLAUDE_PROVIDER || ALL_PROVIDERS.includes(p2))) return false;
  const claude = readText2(files.claude);
  if (claude === void 0) return false;
  try {
    const servers = JSON.parse(claude)[MCP_SERVERS_KEY];
    return typeof servers === "object" && servers !== null && Object.hasOwn(servers, SERVER_KEY);
  } catch {
    return false;
  }
}

// src/core/ops/doctor-config.ts
var [PART_MCP, PART_HOOKS, PART_TIMEOUT] = D3_PARTS;
var isObject = (v) => typeof v === "object" && v !== null && !Array.isArray(v);
var list = (v) => Array.isArray(v) ? v : [];
function composeMatcher(row, event) {
  let prefix = "";
  for (const ch of row.toolNamePrefix) prefix += REGEX_SPECIAL_CHARS.includes(ch) ? REGEX_ESCAPE + ch : ch;
  const names = Object.values(row.nativeTools).flat();
  const alts = [...names, prefix + OWN_TOOL_PREFIX + MATCHER_ANY];
  if (event === POST_TOOL_USE && hasReplace(row)) alts.push(MCP_ANY_MATCH);
  return MATCHER_OPEN + alts.join(MATCHER_ALT) + MATCHER_CLOSE;
}
var lastSegment = (p2) => {
  let at = -1;
  for (const sep4 of V1_PATH_SEPS) at = Math.max(at, p2.lastIndexOf(sep4));
  return p2.slice(at + 1);
};
var CODEX_PLUGIN_KEY = `${SERVER_KEY}@${SERVER_KEY}`;
function opencodeEntrySpec(entry2) {
  return isObject(entry2) ? entry2[OPENCODE_PACKAGE_FIELD] : Array.isArray(entry2) ? entry2[0] : entry2;
}
function isNativeOpencodeEntry(entry2, key, bareV1) {
  const spec = opencodeEntrySpec(entry2);
  if (typeof spec !== "string") return false;
  return spec.startsWith(OPENCODE_NPM_SPEC_PREFIX) || spec === SERVER_KEY && (key === OPENCODE_PLUGINS_KEY || !bareV1);
}
function stringLiterals(src) {
  const out2 = [];
  let i2 = 0;
  while (i2 < src.length) {
    const c3 = src[i2];
    if (c3 === "/" && src[i2 + 1] === "/") {
      const n3 = src.indexOf("\n", i2);
      i2 = n3 < 0 ? src.length : n3;
      continue;
    }
    if (c3 === "/" && src[i2 + 1] === "*") {
      const n3 = src.indexOf("*/", i2 + 2);
      i2 = n3 < 0 ? src.length : n3 + 2;
      continue;
    }
    if (c3 === '"' || c3 === "'" || c3 === "`") {
      let j2 = i2 + 1;
      let s = "";
      while (j2 < src.length && src[j2] !== c3) {
        if (src[j2] === "\\") {
          s += src[j2 + 1] ?? "";
          j2 += 2;
          continue;
        }
        s += src[j2];
        j2++;
      }
      out2.push(s);
      i2 = j2 + 1;
      continue;
    }
    i2++;
  }
  return out2;
}
var OPENCODE_PLUGINS_DIR = "plugins";
var OPENCODE_PROJECT_DIR = ".opencode";
var OPENCODE_PLUGIN_EXTS = [".js", ".mjs", ".ts"];
var OPENCODE_PLUGIN_INDEX = "index";
var OPENCODE_DIR_FILE_MAX = 64 * 1024;
var OWN_PLUGIN_MODULES = [SERVER_KEY, `${SERVER_KEY}/server`];
var FILE_URL_PREFIX = "file://";
var NODE_MODULES_DIR = "node_modules";
var PACKAGE_JSON_FILE = "package.json";
var OPENCODE_PACKAGE_DIR_HINT = `${NODE_MODULES_DIR}/${SERVER_KEY}`;
function opencodePluginDirs(configDir, worktree) {
  return [configDir, opencodeProjectDir(worktree)];
}
function opencodeProjectDir(worktree) {
  return join12(worktree, OPENCODE_PROJECT_DIR);
}
function packageResolves(fromDir) {
  for (let d2 = fromDir; ; d2 = dirname7(d2)) {
    if (existsSync11(join12(d2, NODE_MODULES_DIR, SERVER_KEY, PACKAGE_JSON_FILE))) return true;
    if (dirname7(d2) === d2) return false;
  }
}
function opencodeDirPlugins(dirs) {
  const bundle = opencodePluginFile();
  const ownFile = join12(bundle, ...OPENCODE_PLUGIN_PATH).split("\\").join("/");
  const isModule = (p2) => OWN_PLUGIN_MODULES.includes(p2);
  const isPath = (p2) => {
    if (p2 === ownFile || p2 === `${FILE_URL_PREFIX}${ownFile}`) return true;
    const seg = p2.split("/");
    const n3 = seg.length;
    return n3 >= 3 && seg[n3 - 1] === "plugin.js" && seg[n3 - 2] === "opencode" && seg[n3 - 3] === SERVER_KEY;
  };
  const out2 = [];
  for (const dir of dirs) {
    const pdir = join12(dir, OPENCODE_PLUGINS_DIR);
    let names;
    try {
      names = readdirSync6(pdir);
    } catch {
      continue;
    }
    for (const name of names) {
      const loose = OPENCODE_PLUGIN_EXTS.some((x2) => name.endsWith(x2)) ? [join12(pdir, name)] : [];
      const files = [...loose, ...OPENCODE_PLUGIN_EXTS.map((x2) => join12(pdir, name, `${OPENCODE_PLUGIN_INDEX}${x2}`))];
      for (const f2 of files) {
        let text2;
        try {
          const b2 = readFileSync8(f2);
          if (b2.length > OPENCODE_DIR_FILE_MAX) continue;
          text2 = b2.toString("utf8");
        } catch {
          continue;
        }
        const lits = stringLiterals(text2).map((s) => s.split("\\").join("/")).filter((p2) => isModule(p2) || isPath(p2));
        if (!lits.length) continue;
        const loads2 = lits.some((p2) => {
          if (isModule(p2)) return packageResolves(dirname7(f2));
          const bare = p2.startsWith(FILE_URL_PREFIX) ? p2.slice(FILE_URL_PREFIX.length) : p2;
          return existsSync11(isAbsolute5(bare) ? bare : resolve5(dirname7(f2), bare));
        });
        out2.push({ file: f2, loads: loads2 });
      }
    }
  }
  return out2;
}
function opencodeDirPlugin(dirs) {
  return opencodeDirPlugins(dirs).find((p2) => p2.loads)?.file;
}
function opencodeMcpOwn(entry2) {
  if (!isObject(entry2)) return false;
  const cmd = Array.isArray(entry2[OPENCODE_MCP_COMMAND_FIELD]) ? entry2[OPENCODE_MCP_COMMAND_FIELD] : [entry2[MCP_COMMAND_FIELD], ...list(entry2[MCP_ARGS_FIELD])];
  const [node, script, flag, agent] = cmd;
  return isNodeCommand(node) && typeof script === "string" && lastSegment(script) === SERVER_ENTRY_FILE && flag === AGENT_ARG && agent === "opencode";
}

// src/core/ops/doctor-issue.ts
function formUrl(title, summary) {
  const base = `${ISSUE_FORM_URL}&title=${encodeURIComponent(title)}`;
  const full = `${base}&summary=${encodeURIComponent(summary)}`;
  return full.length < ISSUE_URL_MAX ? full : base;
}

// src/core/ops/verify-sums.ts
import { createHash } from "node:crypto";
import { lstatSync as lstatSync5, readdirSync as readdirSync7, readFileSync as readFileSync10 } from "node:fs";
import { join as join14 } from "node:path";
function mismatch() {
  return new CtxError("BUNDLE_HASH_MISMATCH");
}
function parseSums(text2) {
  const lines = text2.split(SUMS_LINE_END);
  if (lines[lines.length - 1] === "") lines.pop();
  const sums = /* @__PURE__ */ new Map();
  for (const line of lines) {
    const at = line.indexOf(SUMS_LINE_SEP);
    if (at < 0) throw mismatch();
    const rel = line.slice(at + SUMS_LINE_SEP.length);
    if (rel === "" || sums.has(rel)) throw mismatch();
    sums.set(rel, line.slice(0, at));
  }
  return sums;
}
function walk(dir, prefix, out2) {
  for (const entry2 of readdirSync7(dir, { withFileTypes: true })) {
    const rel = prefix === "" ? entry2.name : prefix + "/" + entry2.name;
    if (prefix === "" && (entry2.name === GIT_DIR_NAME || entry2.name === RELEASE_SUMS_FILE)) continue;
    const abs = join14(dir, entry2.name);
    if (entry2.isDirectory()) walk(abs, rel, out2);
    else if (entry2.isFile()) out2.set(rel, abs);
    else throw mismatch();
  }
}
function verifySums(dir) {
  const sumsPath = join14(dir, RELEASE_SUMS_FILE);
  const sumsStat = lstatSync5(sumsPath, { throwIfNoEntry: false });
  if (sumsStat === void 0 || !sumsStat.isFile()) throw mismatch();
  const sums = parseSums(readFileSync10(sumsPath, "utf8"));
  const files = /* @__PURE__ */ new Map();
  walk(dir, "", files);
  if (files.size !== sums.size) throw mismatch();
  for (const [rel, abs] of files) {
    const want = sums.get(rel);
    if (want === void 0) throw mismatch();
    const got = createHash(SUMS_HASH_ALGORITHM).update(readFileSync10(abs)).digest(HASH_ENCODING);
    if (got !== want) throw mismatch();
  }
}

// src/setup/registry.ts
import { existsSync as existsSync13, readFileSync as readFileSync11, realpathSync as realpathSync8 } from "node:fs";
import path7 from "node:path";

// src/setup/hook-shapes.ts
var MS_PER_SECOND = 1e3;
var TOOL_EVENTS = ["PreToolUse", "PostToolUse"];
var seconds = (row) => row.hookTimeoutMs / MS_PER_SECOND;
var entry = (cmd) => ({ type: "command", command: cmd });
var events = (row) => Object.entries(row.eventMap);
var isToolEvent = (canonical) => TOOL_EVENTS.includes(canonical);
function nestedShape(row, cmd, timeout, withMatcher) {
  const hooks = {};
  for (const [canonical, native] of events(row)) {
    const group2 = { hooks: [{ ...entry(cmd), timeout }] };
    if (withMatcher && isToolEvent(canonical)) group2.matcher = composeMatcher(row, native);
    hooks[native] = [group2];
  }
  return { hooks };
}
var POWERSHELL_CALL = "& ";
function flatShape(row, cmd, timeoutKey) {
  const hooks = {};
  for (const [, native] of events(row)) hooks[native] = [{ ...entry(cmd), powershell: POWERSHELL_CALL + cmd, [timeoutKey]: seconds(row) }];
  return { version: 1, hooks };
}
function kiroShape(row, cmd) {
  const hooks = events(row).flatMap(([canonical, native]) => {
    const e = { name: SERVER_KEY + "-" + native, trigger: native, action: entry(cmd), timeout: seconds(row), enabled: true };
    if (!isToolEvent(canonical)) return [e];
    return KIRO_TOOL_MATCHERS.map(([matcher, tag]) => ({ ...e, name: SERVER_KEY + "-" + native + "-" + tag, matcher }));
  });
  return { version: "v1", hooks };
}
function zcodeShape(row, cmd) {
  const byEvent = {};
  for (const [canonical, native] of events(row)) {
    const group2 = { hooks: [{ ...entry(cmd), timeoutMs: row.hookTimeoutMs }] };
    if (isToolEvent(canonical)) group2.matcher = composeMatcher(row, native);
    byEvent[native] = [group2];
  }
  return { hooks: { enabled: true, events: byEvent } };
}
var HOOK_SHAPES = {
  "claude-code": (row, cmd) => nestedShape(row, cmd, seconds(row), true),
  codex: (row, cmd) => nestedShape(row, cmd, seconds(row), true),
  gemini: (row, cmd) => nestedShape(row, cmd, row.hookTimeoutMs, false),
  qwen: (row, cmd) => nestedShape(row, cmd, seconds(row), true),
  "copilot-cli": (row, cmd) => flatShape(row, cmd, "timeoutSec"),
  vscode: (row, cmd) => flatShape(row, cmd, "timeout"),
  kiro: kiroShape,
  zcode: zcodeShape,
  pi: null,
  opencode: null,
  omp: null
  // ADR-0026: in-process like pi
};

// src/setup/registry.ts
var SERVER_BUNDLE = "server.mjs";
var HOOK_BUNDLE = "hook.mjs";
var AGENT_FLAG = "--agent";
var LOCK_FILE = "setup.lock";
var BACKUP_DIR = SETUP_BACKUP_DIR_NAME;
var PLUGIN_ID = `${SERVER_KEY}@${SERVER_KEY}`;
var SKILLS_DIR_NAME = "skills";
var INSTRUCTION_FILES = Object.freeze([
  "CLAUDE.md",
  "AGENTS.md",
  "AGENTS.override.md",
  "GEMINI.md",
  "QWEN.md",
  "copilot-instructions.md",
  "KIRO.md"
]);
function configEdits(c3) {
  return [[c3.key, c3.value], ...c3.also ?? []];
}
var COMMAND_SKILLS = Object.freeze(["ctx-doctor", "ctx-stats", "ctx-upgrade"]);
var SKILL_FILE = "SKILL.md";
var CODEX_CONFIG_FILE = "config.toml";
var CODEX_HOME_ENV2 = "CODEX_HOME";
var CODEX_DIR = ".codex";
var COPILOT_DIR = ".copilot";
var KIRO_DIR = AGENT_HOME_DIR.kiro[0];
var OPENCODE_HOME_SEGS = AGENT_HOME_DIR.opencode;
function agentPath(ctx, id, rel) {
  const segs = typeof rel === "string" ? rel.split("/") : [...rel];
  const codexHome = ctx.env[CODEX_HOME_ENV2];
  if (id === "codex" && segs[0] === CODEX_DIR && codexHome !== void 0 && codexHome !== "") return path7.join(codexHome, ...segs.slice(1));
  if (id === "copilot-cli" && segs[0] === COPILOT_DIR) return path7.join(copilotDirOf(ctx.env, ctx.home), ...segs.slice(1));
  if (id === "kiro" && segs[0] === KIRO_DIR) return path7.join(kiroDirOf(ctx.env, ctx.home), ...segs.slice(1));
  if (id === "opencode" && segs[0] === OPENCODE_HOME_SEGS[0] && segs[1] === OPENCODE_HOME_SEGS[1]) return path7.join(opencodeDirOf(ctx.env, ctx.home), ...segs.slice(2));
  return path7.join(ctx.home, ...segs);
}
function renderSkill(text2, prefix) {
  const prefixes = typeof prefix === "string" ? [prefix] : prefix;
  if (prefixes.length === 1 && prefixes[0] === "") return text2;
  let out2 = text2;
  for (const tool of TOOL_ORDER) out2 = out2.split(tool).join(prefixes.map((p2) => p2 + tool).join(SKILL_NAME_JOIN));
  return out2;
}
var SKILL_NAME_JOIN = " or ";
function skillDirPrefixes(dirPath) {
  const out2 = [];
  for (const r2 of ADAPTERS) {
    if (r2.skillChannel.kind === "home-dir" && r2.skillChannel.path === dirPath && !out2.includes(r2.toolNamePrefix)) out2.push(r2.toolNamePrefix);
  }
  return out2;
}
var EXTENSION_LIST = ["extensions", "list"];
function extensionPlugin(bin, id) {
  return {
    bin,
    args: EXTENSION_LIST,
    plugin: SERVER_KEY,
    hooksVia: getAdapter(id).hookChannel.path,
    skillsVia: SKILLS_DIR_NAME,
    format: "extension",
    enable: ["extensions", "enable", SERVER_KEY]
  };
}
var NATIVE_PLUGIN = {
  // D-1427-CODEX-PLUGIN-SCOPE-1: scoped to our marketplace, the list does not wait on every other marketplace (codex 0.156.1+).
  codex: { bin: "codex", args: ["plugin", "list", "--json", "--marketplace", PLUGIN_MARKETPLACE_NAME], plugin: PLUGIN_ID, hooksVia: ".codex-plugin", skillsVia: path7.join("codex", SKILLS_DIR_NAME), format: "codex-json", hookTrust: true },
  qwen: extensionPlugin("qwen", "qwen"),
  gemini: extensionPlugin("gemini", "gemini"),
  // D-R44-ZCODE-NATIVE-1 (host audit zcode-1/2): `zcode plugins install context-mode@context-mode` lists as JSON; ZCode loads
  // <plugin>/.zcode-plugin/plugin.json (MCP server, hooks run with --agent zcode) and the package skills/.
  zcode: {
    bin: "zcode",
    args: ["plugins", "list", "--json"],
    plugin: PLUGIN_ID,
    hooksVia: ".zcode-plugin",
    skillsVia: SKILLS_DIR_NAME,
    format: "json",
    enable: ["plugins", "enable", PLUGIN_ID]
  }
};
var CELLAR_SEGMENT = "/Cellar/";
var NODE_BIN = ["bin", "node"];
var REAL_FS = { exists: existsSync13, real: (p2) => realpathSync8.native(p2) };
function stableNodePath(execPath, fs2 = REAL_FS) {
  const at = execPath.indexOf(CELLAR_SEGMENT);
  if (at < 0) return execPath;
  const prefix = execPath.slice(0, at);
  const formula = execPath.slice(at + CELLAR_SEGMENT.length).split("/")[0] ?? "";
  const target = fs2.real(execPath);
  for (const link of [[prefix, "opt", formula, ...NODE_BIN].join("/"), [prefix, ...NODE_BIN].join("/")]) {
    try {
      if (fs2.exists(link) && fs2.real(link) === target) return link;
    } catch {
    }
  }
  return execPath;
}
var BARE_NODE_ON_WINDOWS = ["codex", "qwen", "copilot-cli", "vscode"];
var SETUP_NODE = stableNodePath(process.execPath);
function serverCmd(ctx, id) {
  return [SETUP_NODE, path7.join(ctx.pkgDir, SERVER_BUNDLE), AGENT_FLAG, id];
}
function hookCommandString(row) {
  const [node, file, flag, id] = row.hookCommand ?? [];
  return `${node === HOST_NODE_COMMAND ? node : `"${node}"`} "${file}" ${flag} ${id}`;
}
function golden(row, home) {
  const shell = row.nativeTools.shell?.[0];
  return {
    hook_event_name: row.eventMap.PreToolUse ?? "PreToolUse",
    session_id: "context-mode-setup-verify",
    cwd: home,
    tool_name: shell ?? "ctx_execute",
    tool_input: { command: "true" }
  };
}
function configFor(ctx, id) {
  const [node, server, flag, agent] = serverCmd(ctx, id);
  const own2 = OWN_MCP_ENTRY[id];
  if (own2) {
    const file = id === "vscode" ? ownMcpFileOf(id, own2.file, ctx.env, ctx.home) : agentPath(ctx, id, own2.file);
    const format = file.endsWith(".toml") ? "toml" : id === "vscode" ? "jsonc" : "json";
    const also = own2.also?.map(([k, v]) => [k, v]);
    const codexHome = id === "codex" ? ctx.env[CODEX_HOME_ENV2] : void 0;
    const base = ownMcpValue(id, node, server);
    const value = codexHome !== void 0 && codexHome !== "" ? { ...base, [MCP_ENV_FIELD]: { [CODEX_HOME_ENV2]: codexHome } } : base;
    return { file, format, key: own2.key, value, ...also ? { also } : {} };
  }
  if (id === "opencode") {
    return {
      file: opencodeFile(ctx),
      format: "jsonc",
      key: ["mcp", SERVER_KEY],
      value: { type: "local", command: [node, server, flag, agent], enabled: true }
    };
  }
  return void 0;
}
var opencodeJson = (ctx) => path7.join(opencodeDirOf(ctx.env, ctx.home), OPENCODE_BASE_CONFIG_FILE);
var opencodeFile = (ctx) => opencodeConfigFile(opencodeJson(ctx));
function cliFor(ctx, id) {
  const s = serverCmd(ctx, id);
  switch (id) {
    case "claude-code":
      return {
        bin: "claude",
        install: [["plugin", "marketplace", "add", ctx.pkgDir], ["plugin", "install", PLUGIN_ID]],
        remove: [["plugin", "uninstall", PLUGIN_ID]],
        undoOf: (args) => args[1] === "marketplace" ? claudeMarketplaceUndo(ctx) : void 0
      };
    // D-INST-1: `extensions install <dir>` waits on a trust prompt even with --consent; `link` does not (ADR-0019 section 3).
    // Qwen has no consent flag, so its risk prompt gets `y` on stdin.
    case "gemini":
      return { bin: "gemini", install: [["extensions", "link", ctx.pkgDir, "--consent"]], remove: [["extensions", "uninstall", SERVER_KEY]] };
    case "qwen":
      return { bin: "qwen", install: [["extensions", "link", ctx.pkgDir]], remove: [["extensions", "uninstall", SERVER_KEY]], input: "y\n" };
    case "copilot-cli":
      return { bin: "copilot", install: [["mcp", "add", SERVER_KEY, "--", ...s]], remove: [["mcp", "remove", SERVER_KEY]] };
    case "pi":
      return { bin: "pi", install: [["install", ctx.pkgDir]], remove: [["remove", ctx.pkgDir]] };
    // ADR-0026 decision 4: OMP installs from its own plugin store by name (T23, T24).
    case "omp":
      return { bin: "omp", install: [["plugin", "install", SERVER_KEY]], remove: [["plugin", "uninstall", SERVER_KEY]] };
    default:
      return void 0;
  }
}
function claudeMarketplaceUndo(ctx) {
  const dir = claudeDirOf(ctx.env, ctx.home);
  const read = (file) => {
    if (!existsSync13(file)) return void 0;
    try {
      const v = JSON.parse(readFileSync11(file, "utf8"));
      return v !== null && typeof v === "object" ? v : null;
    } catch {
      return null;
    }
  };
  const settings2 = read(path7.join(dir, SETTINGS_FILE));
  const known = read(path7.join(dir, HOST_PLUGINS_DIR_NAME, KNOWN_MARKETPLACES_FILE));
  if (settings2 === null || known === null) return void 0;
  const extra = settings2?.[CLAUDE_MARKETPLACES_KEY];
  const had = extra?.[PLUGIN_MARKETPLACE_NAME] ?? known?.[PLUGIN_MARKETPLACE_NAME];
  if (had === void 0) return ["plugin", "marketplace", "remove", PLUGIN_MARKETPLACE_NAME];
  const src = had?.source ?? {};
  if (src.ref !== void 0 || src.source === "github" && src.path !== void 0) return void 0;
  const arg = src.source === "directory" || src.source === "file" ? src.path : src.source === "github" ? src.repo : src.source === "git" || src.source === "url" ? src.url : void 0;
  if (typeof arg !== "string" || arg === "") return void 0;
  const real2 = (p2) => {
    try {
      return realpathSync8(p2);
    } catch {
      return p2;
    }
  };
  if (arg === ctx.pkgDir || real2(arg) === real2(ctx.pkgDir)) return void 0;
  return ["plugin", "marketplace", "add", arg];
}
function copyFor(ctx, id) {
  if (id !== "claude-code") return void 0;
  const file = path7.join(claudeDirOf(ctx.env, ctx.home), HOST_PLUGINS_DIR_NAME, INSTALLED_PLUGINS_FILE);
  return {
    host: "Claude Code",
    bin: "claude",
    plugin: PLUGIN_ID,
    file,
    refresh: ["plugin", "update", PLUGIN_ID],
    enable: ["plugin", "enable", PLUGIN_ID],
    marketplace: ["plugin", "marketplace", "update", PLUGIN_MARKETPLACE_NAME],
    profile: claudeProfileEnv(ctx.env, ctx.platform ?? process.platform)
  };
}
var LIST = {
  "claude-code": { bin: "claude", args: ["plugin", "list"] },
  // D-1413-CODEX-LIST-1 (#1413): `mcp list` runs OAuth discovery (network, 5 s cap per server) and keyring reads for every
  // server; `mcp get <name> --json` loads the same servers, plugin servers too, and looks up the exact name (no auth).
  codex: { bin: "codex", args: ["mcp", "get", SERVER_KEY, "--json"], reader: "codex-mcp-get" },
  gemini: { bin: "gemini", args: ["extensions", "list"] },
  qwen: { bin: "qwen", args: ["extensions", "list"] },
  "copilot-cli": { bin: "copilot", args: ["mcp", "list"] },
  pi: { bin: "pi", args: ["list"] },
  omp: { bin: "omp", args: ["plugin", "list"] },
  // ADR-0026
  // D-HF-OPENCODE-LIST-1: --pure skips external plugins, so a fresh HOME does not wait on the @opencode-ai/plugin install.
  opencode: { bin: "opencode", args: ["mcp", "list", "--pure"] }
};
function hookFilesFor(ctx, id) {
  const home = ctx.home;
  switch (id) {
    case "codex":
      return [{ file: agentPath(ctx, id, [CODEX_DIR, "hooks.json"]), mode: "rewrite" }];
    case "copilot-cli":
      return [{ file: agentPath(ctx, id, [COPILOT_DIR, "hooks", "context-mode.json"]), mode: "rewrite" }];
    case "claude-code":
      return [{ file: path7.join(claudeDirOf(ctx.env, home), "settings.json"), mode: "drop" }];
    case "gemini":
      return [{ file: path7.join(geminiDirOf(ctx.env, home), "settings.json"), mode: "drop" }];
    // D-R38-GEMINI-HOME-1
    case "qwen":
      return [{ file: path7.join(home, ".qwen", "settings.json"), mode: "drop" }];
    default:
      return [];
  }
}
function hookInstallFor(ctx, row, command) {
  const ch = row.hookChannel;
  if (ch.kind === "home-file") {
    const shape = HOOK_SHAPES[row.id];
    if (!shape) throw new Error(`setup: ${row.id} has a home-file hook channel and no hook shape`);
    const file = agentPath(ctx, row.id, ch.path);
    if (row.id === "codex") return { kind: "file", file, shape: shape(row, command), command, trust: path7.join(path7.dirname(file), CODEX_CONFIG_FILE) };
    return { kind: "file", file, shape: shape(row, command), command };
  }
  if (row.id === "opencode") {
    return {
      kind: "plugin-list",
      file: opencodeFile(ctx),
      key: ["plugin"],
      worktree: ctx.cwd ?? process.cwd(),
      // D-R54-OC-PLUGINS-DIR-1: <project>/.opencode/plugins
      cache: opencodeCacheDirOf(ctx.env, ctx.home),
      // D-1494-OC119-BARE-NATIVE-1: what the bare 1.19 entry loads
      entry: ctx.pkgDir
    };
  }
  return { kind: "package", via: ch.path };
}
function bareSkillDir() {
  const row = ADAPTERS.find((r2) => r2.skillChannel.kind === "package" && r2.toolNamePrefix === "");
  if (row === void 0) throw new Error("setup: no package skill channel holds the bare tool names");
  return row.skillChannel.path;
}
function skillInstallFor(ctx, row) {
  const ch = row.skillChannel;
  if (ch.kind === "package") return { kind: "package", via: ch.path };
  const dir = agentPath(ctx, row.id, ch.path);
  const src = path7.join(ctx.pkgDir, bareSkillDir());
  return { kind: "dir", dir, prefixes: skillDirPrefixes(ch.path), files: COMMAND_SKILLS.map((name) => ({
    name,
    src: path7.join(src, name, SKILL_FILE),
    file: path7.join(dir, name, SKILL_FILE)
  })) };
}
function buildRegistry(ctx) {
  return ADAPTERS.map((row) => {
    const id = row.id;
    const config = configFor(ctx, id);
    const hookFiles = hookFilesFor(ctx, id);
    const runCommand2 = [SETUP_NODE, path7.join(ctx.pkgDir, HOOK_BUNDLE), AGENT_FLAG, id];
    const bareNode = BARE_NODE_ON_WINDOWS.includes(id) && (ctx.platform ?? process.platform) === "win32";
    const hookCommand = bareNode ? [HOST_NODE_COMMAND, ...runCommand2.slice(1)] : runCommand2;
    const command = `${bareNode ? HOST_NODE_COMMAND : `"${hookCommand[0]}"`} "${hookCommand[1]}" ${AGENT_FLAG} ${id}`;
    const hookInstall = hookInstallFor(ctx, getAdapter(id), command);
    const skillInstall = skillInstallFor(ctx, row);
    const copilotSettings = id === "copilot-cli" ? agentPath(ctx, id, [COPILOT_DIR, "settings.json"]) : void 0;
    const writes = [
      ...copilotSettings ? [copilotSettings] : [],
      ...config ? [config.file] : [],
      ...hookFiles.map((h) => h.file),
      ...hookInstall.kind === "package" ? [] : [hookInstall.file],
      ...hookInstall.kind === "file" && hookInstall.trust ? [hookInstall.trust] : [],
      ...skillInstall.kind === "dir" ? skillInstall.files.map((f2) => f2.file) : [],
      ...id === "omp" ? [ompImportFiles(ctx.env, ctx.home).mcp] : [],
      // ADR-0026 decision 11: disabledServers, only when OMP imports us
      ...id === "opencode" ? [opencodeJson(ctx)] : []
      // D-R133-OC-JSONC-1: own entries move from it into opencode.jsonc
    ];
    const out2 = {
      id,
      installMode: row.installMode,
      serverCommand: serverCmd(ctx, id),
      config,
      cli: cliFor(ctx, id),
      listCommand: LIST[id],
      hookFiles,
      hookInstall,
      skillInstall,
      hookRunCommand: runCommand2,
      allowedWrites: [...new Set(writes.map((f2) => path7.resolve(f2)))],
      goldenPayload: golden(row, ctx.home)
    };
    if (copilotSettings) out2.copilotSettings = copilotSettings;
    if (row.installMode !== "in-process") out2.hookCommand = hookCommand;
    const copy = copyFor(ctx, id);
    if (copy) out2.copy = copy;
    const native = NATIVE_PLUGIN[id];
    if (native) out2.nativePlugin = native;
    return out2;
  });
}
function assertWritable(row, file) {
  const abs = path7.resolve(file);
  if (INSTRUCTION_FILES.includes(path7.basename(abs)) || !row.allowedWrites.includes(abs)) {
    throw new Error(`setup: write to ${abs} is not allowed for ${row.id}`);
  }
}

// src/setup/gemini-gate.ts
import { existsSync as existsSync14, readFileSync as readFileSync12 } from "node:fs";
import path8 from "node:path";
var GEMINI_DIR = ".gemini";
var SETTINGS_FILE2 = "settings.json";
var SYSTEM_PATH_ENV = "GEMINI_CLI_SYSTEM_SETTINGS_PATH";
var SYSTEM_DEFAULTS_ENV = "GEMINI_CLI_SYSTEM_DEFAULTS_PATH";
var SYSTEM_DEFAULTS_FILE = "system-defaults.json";
var OWN_AGENT = "gemini";
function systemSettingsPath(env) {
  const set2 = env[SYSTEM_PATH_ENV];
  if (set2) return set2;
  if (process.platform === "darwin") return "/Library/Application Support/GeminiCli/settings.json";
  if (process.platform === "win32") return "C:\\ProgramData\\gemini-cli\\settings.json";
  return "/etc/gemini-cli/settings.json";
}
function systemDefaultsPath(env) {
  const set2 = env[SYSTEM_DEFAULTS_ENV];
  return set2 ? set2 : path8.join(path8.dirname(systemSettingsPath(env)), SYSTEM_DEFAULTS_FILE);
}
function load2(file) {
  if (!existsSync14(file)) return void 0;
  try {
    return { file, doc: parseHostConfig(OWN_AGENT, file, hostText(readFileSync12(file, "utf8")), "jsonc") };
  } catch {
    return void 0;
  }
}
function userSettingsPath(env, home) {
  return path8.join(geminiDirOf(env, home), SETTINGS_FILE2);
}
function sources(env, home, cwd) {
  return [systemDefaultsPath(env), userSettingsPath(env, home), path8.join(cwd, GEMINI_DIR, SETTINGS_FILE2), systemSettingsPath(env)].map(load2).filter((s) => s !== void 0);
}
function winner(srcs, key) {
  let won;
  for (const s of srcs) {
    const value = hostConfigValueAt(s.doc, key);
    if (typeof value === "boolean") won = { file: s.file, value };
  }
  return won;
}
var GEMINI_HOOKS_FROM = "0.21.0";
function minorOf(version) {
  const [major, minor] = version.split(".").map((p2) => Number.parseInt(p2, 10));
  return Number.isInteger(major) && Number.isInteger(minor) ? [major, minor] : void 0;
}
function hookKeys(version) {
  const v = version === void 0 ? void 0 : minorOf(version);
  if (v === void 0 || v[0] > 0 || v[1] >= 28) return "hooksConfig";
  if (v[1] >= 26) return "both";
  if (v[1] >= 24) return "hooks";
  if (v[1] >= 21) return "tools";
  return void 0;
}
function geminiLoadsExtensionHooks(version) {
  return hookKeys(version) !== void 0;
}
function ownHookEntry(entry2) {
  return typeof entry2 === "string" && entry2.includes(HOOK_BUNDLE) && entry2.includes(`${AGENT_FLAG} ${OWN_AGENT}`);
}
function geminiSettingsGate(env, home, cwd, version) {
  const srcs = sources(env, home, cwd);
  const admin = winner(srcs, ["admin", "extensions", "enabled"]);
  if (admin?.value === false) {
    return {
      detail: `${admin.file}: admin.extensions.enabled is false, so gemini loads no extension and runs no context-mode hook; an administrator must change it`,
      fix: `an administrator must change admin.extensions.enabled in ${admin.file}`
    };
  }
  const keys = hookKeys(version);
  const tools = winner(srcs, ["tools", "enableHooks"]);
  if (keys === "tools" && tools?.value !== true) {
    const file = tools?.file ?? userSettingsPath(env, home);
    return { detail: `${file}: gemini ${version} runs hooks when tools.enableHooks is true; set it to true`, fix: `set tools.enableHooks to true in ${file}` };
  }
  if ((keys === "hooks" || keys === "both") && tools?.value === false) {
    return { detail: `${tools.file}: gemini ${version} runs hooks when tools.enableHooks is true; set it to true`, fix: `set tools.enableHooks to true in ${tools.file}` };
  }
  const hooks = keys === "hooks" ? winner(srcs, ["hooks", "enabled"]) : void 0;
  if (keys === "hooks" && hooks?.value !== true) {
    const file = hooks?.file ?? userSettingsPath(env, home);
    return { detail: `${file}: gemini ${version} runs hooks when hooks.enabled is true; set it to true`, fix: `set hooks.enabled to true in ${file}` };
  }
  const hooksConfig = keys === "both" || keys === "hooksConfig" ? winner(srcs, ["hooksConfig", "enabled"]) : void 0;
  if (hooksConfig?.value === false) {
    return { detail: `${hooksConfig.file}: hooksConfig.enabled is false, so gemini runs no hook; set it to true`, fix: `set hooksConfig.enabled to true in ${hooksConfig.file}` };
  }
  for (const s of srcs) {
    const off = hostConfigValueAt(s.doc, ["hooksConfig", "disabled"]);
    const own2 = Array.isArray(off) ? off.find(ownHookEntry) : void 0;
    if (own2 !== void 0) {
      return {
        detail: `${s.file}: hooksConfig.disabled lists the context-mode hook (${own2}), so gemini skips it; remove that entry`,
        fix: `remove the context-mode hook from hooksConfig.disabled in ${s.file}`
      };
    }
  }
  return void 0;
}

// src/setup/zcode-gate.ts
import { existsSync as existsSync15, readFileSync as readFileSync13 } from "node:fs";
import path9 from "node:path";
var OWN_AGENT2 = "zcode";
var EVENTS = ["SessionStart", "UserPromptSubmit", "PreToolUse", "PermissionRequest", "PostToolUse", "PostToolUseFailure", "Stop"];
var HOOK_TYPES = ["process", "command"];
var isObj2 = (v) => typeof v === "object" && v !== null && !Array.isArray(v);
var isPositive = (v) => typeof v === "number" && Number.isFinite(v) && v > 0;
var isText = (v) => typeof v === "string" && v.length > 0;
var isTexts = (v) => Array.isArray(v) && v.every((x2) => typeof x2 === "string");
function field(o, at, name, ok, why) {
  const v = o[name];
  return v === void 0 || ok(v) ? void 0 : { key: `${at}.${name}`, why };
}
function section(doc, name) {
  const v = doc[name];
  if (v === void 0) return {};
  return isObj2(v) ? { o: v } : { bad: { key: name, why: "must be an object" } };
}
var oneOf = (allowed) => (v) => allowed.includes(v);
var isBool = (v) => typeof v === "boolean";
function firstBad(...checks) {
  return checks.find((c3) => c3 !== void 0);
}
function simple(doc, name, rules) {
  const s = section(doc, name);
  if (s.bad) return s.bad;
  if (!s.o) return void 0;
  return firstBad(...rules.map(([k, ok, why]) => field(s.o, name, k, ok, why)));
}
function hookBad(h, at) {
  if (!isObj2(h)) return { key: at, why: "must be an object" };
  if (!HOOK_TYPES.includes(h.type)) return { key: `${at}.type`, why: "must be process or command" };
  return firstBad(
    isText(h.command) ? void 0 : { key: `${at}.command`, why: "must be a non-empty string" },
    field(h, at, "enabled", isBool, "must be a boolean"),
    field(h, at, "timeoutMs", isPositive, "must be a positive number"),
    field(h, at, "timeout", isPositive, "must be a positive number"),
    field(h, at, "async", isBool, "must be a boolean"),
    field(h, at, "args", isTexts, "must be an array of strings"),
    field(h, at, "statusMessage", isText, "must be a non-empty string")
  );
}
var GROUP_KEYS = ["matcher", "hooks"];
function groupBad(g2, at) {
  if (!isObj2(g2)) return { key: at, why: "must be an object" };
  const extra = Object.keys(g2).find((k) => !GROUP_KEYS.includes(k));
  if (extra !== void 0) return { key: at, why: `has the unknown key ${extra}` };
  if (!Array.isArray(g2.hooks) || g2.hooks.length === 0) return { key: at, why: "needs a non-empty hooks array" };
  const m2 = field(g2, at, "matcher", isText, "must be a non-empty string");
  if (m2) return m2;
  for (let i2 = 0; i2 < g2.hooks.length; i2++) {
    const b2 = hookBad(g2.hooks[i2], `${at}.hooks[${i2}]`);
    if (b2) return b2;
  }
  return void 0;
}
var HOOK_ROOT_KEYS = ["enabled", "timeoutMs", "maxOutputBytes", "events"];
function hooksBad(doc) {
  const s = section(doc, "hooks");
  if (s.bad) return s.bad;
  const h = s.o;
  if (!h) return void 0;
  const extra = Object.keys(h).find((k) => !HOOK_ROOT_KEYS.includes(k));
  if (extra !== void 0) return { key: `hooks.${extra}`, why: "is not a hooks key" };
  const root = firstBad(field(h, "hooks", "enabled", isBool, "must be a boolean"), field(h, "hooks", "timeoutMs", isPositive, "must be a positive number"), field(h, "hooks", "maxOutputBytes", isPositive, "must be a positive number"));
  if (root || h.events === void 0) return root;
  if (!isObj2(h.events)) return { key: "hooks.events", why: "must be an object" };
  for (const [ev, groups] of Object.entries(h.events)) {
    if (!EVENTS.includes(ev)) return { key: `hooks.events.${ev}`, why: "is not a zcode hook event" };
    if (!Array.isArray(groups)) return { key: `hooks.events.${ev}`, why: "must be an array of matcher groups" };
    for (let i2 = 0; i2 < groups.length; i2++) {
      const b2 = groupBad(groups[i2], `hooks.events.${ev}[${i2}]`);
      if (b2) return b2;
    }
  }
  return void 0;
}
function zcodeSchemaBad(doc) {
  if (!isObj2(doc)) return { key: "(root)", why: "must be a JSON object" };
  return firstBad(
    simple(doc, "modelStream", [["idleTimeoutMs", isPositive, "must be a positive number"]]),
    simple(doc, "permission", [["mode", oneOf(["plan", "build", "edit", "yolo", "guarded", "auto"]), "must be plan, build, edit, yolo, guarded or auto"], ["allowedTools", isTexts, "must be an array of strings"], ["disallowedTools", isTexts, "must be an array of strings"], ["autoApproveHighRisk", isBool, "must be a boolean"], ["allowMediumRiskInAuto", isBool, "must be a boolean"]]),
    simple(doc, "features", ["compact", "rewind", "subagent", "memory", "skill", "mcp"].map((k) => [k, isBool, "must be a boolean"])),
    simple(doc, "memory", [["use", isBool, "must be a boolean"]]),
    simple(doc, "logging", [["level", oneOf(["debug", "info", "warn", "error"]), "must be debug, info, warn or error"], ["format", oneOf(["text", "json"]), "must be text or json"]]),
    simple(doc, "ui", [["locale", oneOf(["auto", "en-US", "zh-CN"]), "must be auto, en-US or zh-CN"], ["theme", oneOf(["auto", "dark", "light"]), "must be auto, dark or light"]]),
    simple(doc, "toolConcurrency", [["maxConcurrency", isPositive, "must be a positive number"]]),
    hooksBad(doc)
  );
}
function zcodeConfigGate(home) {
  const file = path9.join(home, ".zcode", "cli", "config.json");
  if (!existsSync15(file)) return void 0;
  let doc;
  try {
    doc = parseHostConfig(OWN_AGENT2, file, hostText(readFileSync13(file, "utf8")), "json");
  } catch {
    return void 0;
  }
  const bad = zcodeSchemaBad(doc);
  if (!bad) return void 0;
  return {
    detail: `${file}: ${bad.key} ${bad.why}, so zcode drops the whole config.json and runs no context-mode hook; fix or remove that key`,
    fix: `fix or remove ${bad.key} in ${file}`
  };
}

// src/setup/vscode-gate.ts
import { existsSync as existsSync16, readFileSync as readFileSync14 } from "node:fs";
import path10 from "node:path";
var SETTINGS_FILE3 = "settings.json";
var WORKSPACE_DIR = ".vscode";
var USE_HOOKS_KEY = "chat.useHooks";
var LOCATIONS_KEY = "chat.hookFilesLocations";
var OWN_LOCATION = "~/.copilot/hooks";
var MANAGED_KEYS = ["allowManagedHooksOnly", "strictPluginOnlyCustomization"];
function load3(file) {
  if (!existsSync16(file)) return void 0;
  try {
    return { file, doc: parseHostConfig("vscode", file, hostText(readFileSync14(file, "utf8")), "jsonc") };
  } catch {
    return void 0;
  }
}
function managedSettingsPath(env) {
  if (process.platform === "darwin") return "/Library/Application Support/GitHubCopilot/managed-settings.json";
  if (process.platform === "win32") return path10.join(env.ProgramFiles || "C:\\Program Files", "GitHubCopilot", "managed-settings.json");
  return "/etc/github-copilot/managed-settings.json";
}
function vscodeSettingsGate(env, home, cwd, managedFile = managedSettingsPath(env)) {
  const managed = load3(managedFile);
  if (managed) {
    for (const key of MANAGED_KEYS) {
      if (hostConfigValueAt(managed.doc, [key]) === true) {
        return {
          detail: `${managed.file}: ${key} is true, so VS Code runs no user hook file; an administrator must change it`,
          fix: `an administrator must change ${key} in ${managed.file}`
        };
      }
    }
  }
  const srcs = [path10.join(vscodeUserDirOf(env, home), SETTINGS_FILE3), path10.join(cwd, WORKSPACE_DIR, SETTINGS_FILE3)].map(load3).filter((s) => s !== void 0);
  let hooks;
  let locations;
  for (const s of srcs) {
    if (typeof hostConfigValueAt(s.doc, [USE_HOOKS_KEY]) === "boolean") hooks = s;
    const v = hostConfigValueAt(s.doc, [LOCATIONS_KEY]);
    if (typeof v === "object" && v !== null && !Array.isArray(v)) locations = s;
  }
  if (hooks && hostConfigValueAt(hooks.doc, [USE_HOOKS_KEY]) === false) {
    return { detail: `${hooks.file}: ${USE_HOOKS_KEY} is false, so VS Code runs no hook; set it to true`, fix: `set ${USE_HOOKS_KEY} to true in ${hooks.file}` };
  }
  if (locations) {
    const v = hostConfigValueAt(locations.doc, [LOCATIONS_KEY]);
    if (v[OWN_LOCATION] !== true) {
      return {
        detail: `${locations.file}: ${LOCATIONS_KEY} leaves out "${OWN_LOCATION}", so VS Code does not read the context-mode hook file; add "${OWN_LOCATION}": true`,
        fix: `add "${OWN_LOCATION}": true to ${LOCATIONS_KEY} in ${locations.file}`
      };
    }
  }
  return void 0;
}

// src/setup/qwen-gate.ts
import { existsSync as existsSync18, readFileSync as readFileSync16 } from "node:fs";
import path13 from "node:path";

// src/setup/print.ts
import { readFileSync as readFileSync15 } from "node:fs";

// src/setup/codex-trust.ts
import { createHash as createHash2 } from "node:crypto";
import { existsSync as existsSync17, realpathSync as realpathSync9 } from "node:fs";
import path12 from "node:path";
import { spawn as spawn3, spawnSync as spawnSync4 } from "node:child_process";

// src/setup/spawn-bin.ts
import { spawnSync as spawnSync3 } from "node:child_process";
import { accessSync as accessSync3, constants as fsc, statSync as statSync4 } from "node:fs";
import path11 from "node:path";
var WIN_EXT = ".COM;.EXE;.BAT;.CMD";
var WIN_SHIM_EXTS = Object.freeze([".cmd", ".bat"]);
var DEFAULT_COMSPEC = "cmd.exe";
function envGet(env, k) {
  return envValue(env, k, "win32");
}
function whichBin(bin, env, platform = process.platform) {
  const get = (k) => envGet(env, k);
  const win = platform === "win32";
  const exts = win ? (get("PATHEXT") || WIN_EXT).split(";").filter(Boolean) : [""];
  const names = win && path11.extname(bin) ? [bin] : exts.map((e) => bin + e.toLowerCase());
  for (const dir of pathEntries(get("PATH") ?? "", platform)) {
    for (const n3 of names) {
      const f2 = path11.join(dir, n3);
      try {
        accessSync3(f2, fsc.X_OK);
        if (statSync4(f2).isFile()) return f2;
      } catch {
      }
    }
  }
  return void 0;
}
var CMD_QUOTE_CHARS = '"&|<>^()!';
var CMD_PERCENT = "%";
var CMD_SUBSTRING_MARK = ":";
var CMD_DYNAMIC_VARS = Object.freeze(["CD", "DATE", "TIME", "RANDOM", "ERRORLEVEL", "CMDEXTVERSION", "CMDCMDLINE", "HIGHESTNUMANODENUMBER"]);
function needsCmdQuotes(a2) {
  if (a2 === "") return true;
  for (const c3 of a2) if (c3.trim() === "" || CMD_QUOTE_CHARS.includes(c3)) return true;
  return false;
}
function expandablePercent(text2, env) {
  const names = new Set(CMD_DYNAMIC_VARS);
  for (const k of Object.keys(env)) names.add(k.toUpperCase());
  for (let i2 = text2.indexOf(CMD_PERCENT); i2 >= 0; i2 = text2.indexOf(CMD_PERCENT, i2 + 1)) {
    for (let j2 = text2.indexOf(CMD_PERCENT, i2 + 1); j2 >= 0; j2 = text2.indexOf(CMD_PERCENT, j2 + 1)) {
      const inner = text2.slice(i2 + 1, j2);
      const cut = inner.indexOf(CMD_SUBSTRING_MARK);
      const name = cut < 0 ? inner : inner.slice(0, cut);
      if (name !== "" && names.has(name.toUpperCase())) return `${CMD_PERCENT}${inner}${CMD_PERCENT}`;
    }
  }
  return void 0;
}
function winCmdLine(file, args, env = {}) {
  for (const a2 of [file, ...args]) {
    const hit = expandablePercent(a2, env);
    if (hit !== void 0) throw new Error(`cannot run ${file} through cmd.exe: cmd.exe expands ${hit} inside quotes, so the value ${JSON.stringify(a2)} would change. Use a path and arguments without it`);
  }
  const q = (a2) => needsCmdQuotes(a2) ? `"${a2.split('"').join('""')}"` : a2;
  return `"${[file, ...args].map(q).join(" ")}"`;
}
function spawnForm(file, args, env, platform = process.platform) {
  if (platform === "win32" && WIN_SHIM_EXTS.includes(path11.extname(file).toLowerCase())) {
    return { command: envGet(env, "COMSPEC") || DEFAULT_COMSPEC, args: ["/d", "/v:off", "/s", "/c", winCmdLine(file, args, env)], windowsVerbatimArguments: true };
  }
  return { command: file, args, windowsVerbatimArguments: false };
}
function spawnShim(file, args, env, opts, platform = process.platform) {
  let f2;
  try {
    f2 = spawnForm(file, args, env, platform);
  } catch (e) {
    const error = e instanceof Error ? e : new Error(String(e));
    return { pid: 0, output: [null, "", error.message], stdout: "", stderr: error.message, status: null, signal: null, error };
  }
  return spawnSync3(f2.command, f2.args, { ...opts, env, windowsVerbatimArguments: f2.windowsVerbatimArguments, windowsHide: true });
}

// src/setup/codex-trust.ts
var isObj3 = (v) => typeof v === "object" && v !== null && !Array.isArray(v);
var TRUST_KEY = ["hooks", "state"];
var CODEX_TRUST_PATH = TRUST_KEY.join(".") + ".";
var HASH_FIELD = "trusted_hash";
var CONTENT_HASH_FIELD = "trusted_content_hash";
var HASH_PREFIX = "sha256:";
function sortKeys(v) {
  if (Array.isArray(v)) return v.map(sortKeys);
  if (!isObj3(v)) return v;
  return Object.fromEntries(Object.keys(v).sort().map((k) => [k, sortKeys(v[k])]));
}
function snake(name) {
  let out2 = "";
  for (const ch of name) {
    const upper = ch >= "A" && ch <= "Z";
    out2 += upper ? (out2 === "" ? "" : "_") + ch.toLowerCase() : ch;
  }
  return out2;
}
function realFile(file) {
  let dir = path12.resolve(file);
  const rest = [];
  while (!existsSync17(dir) && path12.dirname(dir) !== dir) {
    rest.unshift(path12.basename(dir));
    dir = path12.dirname(dir);
  }
  return path12.join(realpathSync9(dir), ...rest);
}
var ASK_TIMEOUT_MS = 1e4;
var ASK_TRIES = 3;
var WIN_VERBATIM_PREFIX = "\\\\?\\";
function codexHomeFromReply(out2) {
  for (const line of out2.split("\n")) {
    let m2;
    try {
      m2 = JSON.parse(line);
    } catch {
      continue;
    }
    if (isObj3(m2) && isObj3(m2.result) && typeof m2.result.codexHome === "string" && m2.result.codexHome !== "") return m2.result.codexHome;
  }
  return void 0;
}
function askCodexHome(env) {
  const bin = whichBin("codex", env);
  if (!bin) return void 0;
  const input = JSON.stringify({ id: 1, method: "initialize", params: { clientInfo: { name: "context-mode-setup", version: "2.0.0" } } }) + "\n";
  for (let i2 = 0; i2 < ASK_TRIES; i2++) {
    const r2 = spawnShim(bin, ["app-server"], env, { input, encoding: "utf8", timeout: ASK_TIMEOUT_MS });
    const home = typeof r2.stdout === "string" ? codexHomeFromReply(r2.stdout) : void 0;
    if (home !== void 0) return home;
  }
  return void 0;
}
function sameDir(a2, b2, platform = process.platform) {
  if (platform !== "win32") return path12.posix.normalize(a2) === path12.posix.normalize(b2);
  const norm = (p2) => {
    const bare = p2.startsWith(WIN_VERBATIM_PREFIX) ? p2.slice(WIN_VERBATIM_PREFIX.length) : p2;
    const n3 = path12.win32.normalize(bare).toLowerCase();
    return n3.length > 3 && n3.endsWith("\\") ? n3.slice(0, -1) : n3;
  };
  return norm(a2) === norm(b2);
}
function codexKeyDir(o, platform = process.platform) {
  return o.asked !== void 0 && sameDir(o.dir, o.asked, platform) ? o.asked : o.real(o.dir);
}
function codexTrustEntries(hooksFile, doc, command, env) {
  const out2 = [];
  if (!isObj3(doc) || !isObj3(doc.hooks)) return out2;
  const abs = path12.resolve(hooksFile);
  const dir = codexKeyDir({ dir: path12.dirname(abs), asked: env ? askCodexHome(env) : void 0, real: env && !env.CODEX_HOME ? (p2) => path12.resolve(p2) : realFile });
  const real2 = (dir.startsWith(WIN_VERBATIM_PREFIX) ? path12.win32 : path12).join(dir, path12.basename(abs));
  for (const [event, groups] of Object.entries(doc.hooks)) {
    if (!Array.isArray(groups)) continue;
    groups.forEach((g2, gi) => {
      if (!isObj3(g2) || !Array.isArray(g2.hooks)) return;
      g2.hooks.forEach((h, hi) => {
        if (!isObj3(h) || h.command !== command) return;
        const id = { event_name: snake(event), hooks: [{ ...h, async: false }] };
        if (g2.matcher !== void 0) id.matcher = g2.matcher;
        const hash = HASH_PREFIX + createHash2("sha256").update(JSON.stringify(sortKeys(id))).digest("hex");
        out2.push([[...TRUST_KEY, `${real2}:${snake(event)}:${gi}:${hi}`], { [HASH_FIELD]: hash }]);
      });
    });
  }
  return out2;
}
var LIST_TIMEOUT_MS = 15e3;
var EXIT_GRACE_MS = 5e3;
var PLUGIN_SOURCE = "plugin";
var TRUSTED = "trusted";
var UNTRUSTED = "untrusted";
function pluginHooksFromReply(m2, pluginId) {
  const out2 = [];
  if (!isObj3(m2) || !isObj3(m2.result) || !Array.isArray(m2.result.data)) return out2;
  for (const d2 of m2.result.data) {
    if (!isObj3(d2) || !Array.isArray(d2.hooks)) continue;
    for (const h of d2.hooks) {
      if (!isObj3(h) || h.source !== PLUGIN_SOURCE || h.pluginId !== pluginId) continue;
      if (typeof h.key !== "string" || typeof h.currentHash !== "string") continue;
      if (out2.some((x2) => x2.key === h.key)) continue;
      const status = typeof h.trustStatus === "string" ? h.trustStatus : UNTRUSTED;
      out2.push({ key: h.key, hash: h.currentHash, trusted: status === TRUSTED, status });
    }
  }
  return out2;
}
async function listPluginHooks(env, pluginId, cwd) {
  const r2 = await askPluginHooks(env, pluginId, cwd);
  return r2.kind === "list" ? r2.hooks : void 0;
}
function askPluginHooks(env, pluginId, cwd) {
  const bin = whichBin("codex", env);
  if (!bin) return Promise.resolve({ kind: "absent" });
  return new Promise((resolve6) => {
    let asked;
    const done_ = (hooks) => hooks === void 0 ? { kind: "silent" } : { kind: "list", hooks, codexHome: asked };
    let f2;
    try {
      f2 = spawnForm(bin, ["app-server"], env);
    } catch {
      resolve6({ kind: "silent" });
      return;
    }
    const child = spawn3(f2.command, f2.args, { env, cwd, stdio: ["pipe", "pipe", "ignore"], windowsVerbatimArguments: f2.windowsVerbatimArguments, windowsHide: true });
    let buf = "";
    let done = false;
    let exited = false;
    let result;
    const settle = () => {
      clearTimeout(grace);
      resolve6(done_(result));
    };
    let grace;
    const finish2 = (v) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      result = v;
      child.stdin.destroy();
      if (exited) {
        settle();
        return;
      }
      grace = setTimeout(settle, EXIT_GRACE_MS);
      stopTree(child.pid, () => child.kill());
    };
    const timer = setTimeout(() => finish2(void 0), LIST_TIMEOUT_MS);
    const send = (o) => {
      try {
        child.stdin.write(JSON.stringify(o) + "\n");
      } catch {
        finish2(void 0);
      }
    };
    child.on("error", () => finish2(void 0));
    child.on("close", () => {
      exited = true;
      if (done) settle();
      else finish2(void 0);
    });
    child.stdin.on("error", () => finish2(void 0));
    child.stdout.setEncoding("utf8");
    child.stdout.on("data", (d2) => {
      buf += d2;
      const lines = buf.split("\n");
      buf = lines.pop() ?? "";
      for (const line of lines) {
        let m2;
        try {
          m2 = JSON.parse(line);
        } catch {
          continue;
        }
        if (!isObj3(m2)) continue;
        if (m2.id === 1) {
          asked = codexHomeFromReply(line);
          send({ method: "initialized" });
          send({ id: 2, method: "hooks/list", params: { cwds: [cwd] } });
        } else if (m2.id === 2) finish2(pluginHooksFromReply(m2, pluginId));
      }
    });
    send({ id: 1, method: "initialize", params: { clientInfo: { name: "context-mode-setup", version: "2.0.0" } } });
  });
}
function stopTree(pid, kill) {
  if (process.platform === "win32" && pid !== void 0) {
    try {
      spawnSync4("taskkill", ["/pid", String(pid), "/T", "/F"], { windowsHide: true, stdio: "ignore", timeout: 5e3 });
    } catch {
    }
  }
  kill();
}
var HASH_PART_SEP = "/";
function hookHashOf(currentHash) {
  const cut = currentHash.indexOf(HASH_PART_SEP);
  return cut < 0 ? currentHash : currentHash.slice(0, cut);
}
function contentHashOf(currentHash) {
  const cut = currentHash.indexOf(HASH_PART_SEP);
  return cut < 0 ? void 0 : currentHash.slice(cut + 1);
}
function pluginTrustEntries(hooks, doc) {
  const states = isObj3(doc) && isObj3(doc.hooks) && isObj3(doc.hooks.state) ? doc.hooks.state : {};
  return hooks.filter((h) => !h.trusted).map((h) => {
    const old = isObj3(states[h.key]) ? states[h.key] : {};
    const content = contentHashOf(h.hash);
    const row = { ...old, [HASH_FIELD]: hookHashOf(h.hash) };
    if (content !== void 0) row[CONTENT_HASH_FIELD] = content;
    return [[...TRUST_KEY, h.key], row];
  });
}
var CODEX_PLUGIN_ID = `${SERVER_KEY}@${SERVER_KEY}`;
var CODEX_UNTRUSTED_FIX = "run: context-mode setup";
var CODEX_MODIFIED_STEP = 'Codex asks to approve plugin hooks again after each plugin update: type /hooks in Codex or restart Codex and pick "Trust all and continue", or ';
function untrustedPluginHooksDetail(hooks) {
  const bad = hooks.filter((h) => !h.trusted);
  if (!bad.length) return void 0;
  const counts = /* @__PURE__ */ new Map();
  for (const h of bad) counts.set(h.status, (counts.get(h.status) ?? 0) + 1);
  const words2 = [...counts].sort((a2, b2) => b2[1] - a2[1] || (a2[0] < b2[0] ? -1 : 1));
  const state = words2.length === 1 ? words2[0][0] : `${words2.map(([w2]) => w2).join(" or ")} (${words2.map(([w2, n3]) => `${n3} ${w2}`).join(", ")})`;
  return `codex lists ${bad.length} of ${hooks.length} context-mode plugin hooks ${state}, so they do not run; ${counts.has("modified") ? CODEX_MODIFIED_STEP : ""}${CODEX_UNTRUSTED_FIX}`;
}

// src/setup/print.ts
var SHELL_SAFE_PUNCT = "@%+=:,./-_";
function isShellSafe(s) {
  if (s === "") return false;
  for (const c3 of s) {
    const alnum = c3 >= "a" && c3 <= "z" || c3 >= "A" && c3 <= "Z" || c3 >= "0" && c3 <= "9";
    if (!alnum && !SHELL_SAFE_PUNCT.includes(c3)) return false;
  }
  return true;
}
function shellWord(s) {
  return isShellSafe(s) ? s : `'${s.replaceAll("'", `'"'"'`)}'`;
}
function printPlan(row, env) {
  const steps = [];
  const h = row.hookInstall;
  if (row.config) {
    const c3 = row.config;
    const trust = h.kind === "file" && h.trust === c3.file ? codexTrustEntries(h.file, h.shape, h.command, env) : [];
    const block2 = editHostConfigText(row.id, c3.file, "", c3.format, [...configEdits(c3), ...trust]).text;
    steps.push({ kind: "config", file: c3.file, format: c3.format, key: c3.key, block: block2 });
  } else if (row.cli) {
    for (const args of row.cli.install) steps.push({ kind: "run", argv: [row.cli.bin, ...args], ...row.cli.input ? { input: row.cli.input } : {} });
  }
  if (h.kind === "file") steps.push({ kind: "hook", file: h.file, block: JSON.stringify(h.shape, null, 2) + "\n" });
  else if (h.kind === "plugin-list") steps.push({ kind: "hook", file: h.file, block: JSON.stringify({ [h.key[0]]: [h.entry] }, null, 2) + "\n" });
  const sk = row.skillInstall;
  if (sk.kind === "dir") {
    for (const f2 of sk.files) steps.push({ kind: "skill", file: f2.file, block: renderSkill(readFileSync15(f2.src, "utf8"), sk.prefixes) });
  }
  return { agent: row.id, steps, verify: `context-mode doctor --agents ${row.id}` };
}
function extraText(p2) {
  let out2 = "";
  for (const s of p2.steps) {
    if (s.kind === "hook") out2 += `
Hooks: add the hook block from \`context-mode setup --print ${p2.agent} --json\` to ${s.file}
(keep your own entries).
`;
    if (s.kind === "skill") out2 += `
Skill: put this in ${s.file}:

${s.block}`;
  }
  return out2;
}
function printText(p2) {
  const tail = `${extraText(p2)}
Then restart the agent and check it: ${p2.verify}
`;
  const cfg = p2.steps.find((s) => s.kind === "config");
  if (cfg && cfg.kind === "config") {
    return `Manual setup for ${p2.agent}. Put this in ${cfg.file}
(If the folder or file is missing, create it. If the file exists, add the context-mode entry
and keep the rest. These paths are for this machine.)

${cfg.block}${tail}`;
  }
  const runs = p2.steps.filter((s) => s.kind === "run");
  if (!runs.length) return `${p2.agent} has no manual step. Run: context-mode setup --agents ${p2.agent}
`;
  const ask = runs.find((s) => s.input)?.input?.trim();
  const extra = ask ? `${runs[0].argv[0]} asks to confirm: answer ${ask}.
` : "";
  return `Manual setup for ${p2.agent}. Run:

${runs.map((s) => s.argv.map(shellWord).join(" ")).join("\n")}
${extra}${tail}`;
}

// src/setup/qwen-gate.ts
var KEY = "disableAllHooks";
var SETTINGS = "settings.json";
var SYSTEM_ENV = "QWEN_CODE_SYSTEM_SETTINGS_PATH";
var DEFAULTS_ENV = "QWEN_CODE_SYSTEM_DEFAULTS_PATH";
var DEFAULTS_FILE = "system-defaults.json";
var HOME_ENV = "QWEN_HOME";
var DARWIN_SYSTEM = "/Library/Application Support/QwenCode/settings.json";
var WIN_SYSTEM = "C:\\ProgramData\\qwen-code\\settings.json";
var LINUX_SYSTEM = "/etc/qwen-code/settings.json";
function settingsFiles(env, home, cwd, platform) {
  const sys = env[SYSTEM_ENV] || (platform === "darwin" ? DARWIN_SYSTEM : platform === "win32" ? WIN_SYSTEM : LINUX_SYSTEM);
  return [
    ["defaults", env[DEFAULTS_ENV] || path13.join(path13.dirname(sys), DEFAULTS_FILE)],
    ["user", path13.join(qwenUserDir(env, home), SETTINGS)],
    ["project", path13.join(cwd, ".qwen", SETTINGS)],
    ["system", sys]
  ];
}
var qwenUserDir = (env, home) => env[HOME_ENV] || path13.join(home, ".qwen");
var MANIFEST = "qwen-extension.json";
function qwenLinkGone(env, home, name, pkgDir) {
  const file = path13.join(qwenUserDir(env, home), "extensions", name, ".qwen-extension-install.json");
  let doc;
  try {
    doc = JSON.parse(readFileSync16(file, "utf8"));
  } catch {
    return void 0;
  }
  const source = typeof doc === "object" && doc !== null && doc.type === "link" ? doc.source : void 0;
  if (typeof source !== "string" || existsSync18(path13.join(source, MANIFEST))) return void 0;
  const fix = `mkdir -p ${shellWord(source)} && cp ${shellWord(path13.join(pkgDir, MANIFEST))} ${shellWord(path13.join(source, MANIFEST))} && qwen extensions uninstall ${name} && context-mode setup`;
  return { file, source, fix };
}
var NATIVE_FIX = { user: "qwen hooks enable --all", project: "qwen hooks enable --all --scope workspace" };
function hasHooksCommand(version) {
  const [major, minor] = (version ?? "").split(".").map((p2) => Number.parseInt(p2, 10));
  return Number.isInteger(major) && Number.isInteger(minor) && (major > 0 || minor >= 30);
}
function qwenHooksGate(env, home, cwd, version, platform = process.platform) {
  let won;
  for (const [scope, file] of settingsFiles(env, home, cwd, platform)) {
    if (!existsSync18(file)) continue;
    let value;
    try {
      value = hostConfigValueAt(parseHostConfig("qwen", file, hostText(readFileSync16(file, "utf8")), "jsonc"), [KEY]);
    } catch {
      continue;
    }
    if (typeof value === "boolean") won = { scope, file, value };
  }
  if (!won?.value) return void 0;
  const native = hasHooksCommand(version) ? NATIVE_FIX[won.scope] : void 0;
  const fix = native ?? `set "${KEY}" to false in ${won.file}`;
  return { detail: `qwen runs no hook: "${KEY}" is true in ${won.file}; ${native ? `run ${native}` : "set it to false"}`, fix };
}

// src/setup/copilot-hooks.ts
import { spawn as spawn4 } from "node:child_process";
import { realpathSync as realpathSync10 } from "node:fs";
import path14 from "node:path";
var isObj4 = (v) => typeof v === "object" && v !== null && !Array.isArray(v);
var ASK_TIMEOUT_MS2 = 15e3;
var HEADER_END = "\r\n\r\n";
var LENGTH_HEADER = "content-length";
var USER_ORIGIN = "user";
function canon(p2) {
  let r2 = path14.resolve(p2);
  try {
    r2 = realpathSync10(r2);
  } catch {
  }
  return process.platform === "win32" ? r2.toLowerCase() : r2;
}
function copilotHooksFromReply(m2, file) {
  const out2 = [];
  if (!isObj4(m2) || !isObj4(m2.result) || !Array.isArray(m2.result.hooks)) return out2;
  const want = canon(file);
  const base = path14.dirname(path14.dirname(path14.resolve(file)));
  for (const h of m2.result.hooks) {
    if (!isObj4(h) || h.origin !== USER_ORIGIN || typeof h.source !== "string" || typeof h.hookType !== "string" || typeof h.enabled !== "boolean") continue;
    if (canon(path14.isAbsolute(h.source) ? h.source : path14.join(base, h.source)) !== want) continue;
    out2.push({ event: h.hookType, source: h.source, enabled: h.enabled, ...typeof h.disableKey === "string" ? { disableKey: h.disableKey } : {} });
  }
  return out2;
}
function frame(buf) {
  const end = buf.indexOf(HEADER_END);
  if (end < 0) return void 0;
  let len = -1;
  for (const line of buf.subarray(0, end).toString("latin1").split("\r\n")) {
    const at = line.indexOf(":");
    if (at > 0 && line.slice(0, at).trim().toLowerCase() === LENGTH_HEADER) len = Number(line.slice(at + 1).trim());
  }
  if (!Number.isInteger(len) || len < 0) return void 0;
  const start = end + HEADER_END.length;
  if (buf.length < start + len) return void 0;
  return { body: buf.subarray(start, start + len).toString("utf8"), rest: buf.subarray(start + len) };
}
function listCopilotHooks(env, file, cwd) {
  const bin = whichBin("copilot", env);
  if (!bin) return Promise.resolve(void 0);
  return new Promise((resolve6) => {
    let f2;
    try {
      f2 = spawnForm(bin, ["--server", "--stdio", "--no-auto-update"], env);
    } catch {
      resolve6(void 0);
      return;
    }
    const child = spawn4(f2.command, f2.args, { env, cwd, stdio: ["pipe", "pipe", "ignore"], windowsVerbatimArguments: f2.windowsVerbatimArguments, windowsHide: true });
    let buf = Buffer.alloc(0);
    let done = false;
    const finish2 = (v) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      child.stdin.destroy();
      child.kill();
      resolve6(v);
    };
    const timer = setTimeout(() => finish2(void 0), ASK_TIMEOUT_MS2);
    child.on("error", () => finish2(void 0));
    child.on("close", () => finish2(void 0));
    child.stdin.on("error", () => finish2(void 0));
    child.stdout.on("data", (d2) => {
      buf = Buffer.concat([buf, d2]);
      const m2 = frame(buf);
      if (!m2) return;
      buf = Buffer.from(m2.rest);
      let reply;
      try {
        reply = JSON.parse(m2.body);
      } catch {
        finish2(void 0);
        return;
      }
      if (!isObj4(reply) || !isObj4(reply.result) || !Array.isArray(reply.result.hooks)) {
        finish2(void 0);
        return;
      }
      finish2(copilotHooksFromReply(reply, file));
    });
    const body = JSON.stringify({ jsonrpc: "2.0", id: 1, method: "hooks.discover", params: {} });
    try {
      child.stdin.write(`Content-Length: ${Buffer.byteLength(body)}${HEADER_END}${body}`);
    } catch {
      finish2(void 0);
    }
  });
}

// src/setup/engine.ts
import { spawn as spawn5, spawnSync as spawnSync5 } from "node:child_process";
import { createHash as createHash3 } from "node:crypto";
import { closeSync as closeSync3, existsSync as existsSync19, linkSync as linkSync2, mkdirSync as mkdirSync5, mkdtempSync, openSync as openSync3, readFileSync as readFileSync17, readSync as readSync3, readdirSync as readdirSync8, realpathSync as realpathSync11, rmSync as rmSync2, statSync as statSync5, writeFileSync as writeFileSync3 } from "node:fs";
import { tmpdir as tmpdir2 } from "node:os";
import path15 from "node:path";

// src/setup/hook-sample.ts
var SAMPLE_FILE = "big.log";
var SAMPLE_COMMAND = "cat " + SAMPLE_FILE;
var SAMPLE_SESSION = "context-mode-doctor-hook-runs";
var SAMPLE_BYTES = OUTPUT_CAP * 4;
var REDIRECT = "ctx_execute";
var SEARCH_LINE = "ctx_search(";
var DENY_WORD = "deny";
var NO_PROJECT_LINE = "hooks: no project:";
var DENY_EXIT = 2;
var DENY_ON_STDERR = ["kiro"];
function hookExitLine(a2, timeoutMs) {
  const said = a2.stderr.trim();
  const tail = said ? `: ${said}` : "";
  if (a2.error?.code === "ETIMEDOUT") return `hook did not finish in ${timeoutMs / 1e3} s and was stopped with ${a2.signal ?? "SIGTERM"}${tail}`;
  if (a2.error) return `hook did not start: ${a2.error.message}`;
  if (a2.signal) return `hook ended on signal ${a2.signal}${tail}`;
  return `hook exited ${a2.status}${tail}`;
}
function sampleText() {
  const lines = [];
  let bytes = 0;
  for (let i2 = 0; bytes < SAMPLE_BYTES; i2++) {
    const l2 = "context-mode doctor sample line " + i2;
    lines.push(l2);
    bytes += l2.length + 1;
  }
  return lines.join("\n") + "\n";
}
function hookSample(id, cwd, text2) {
  const row = getAdapter(id);
  const effect = hasReplace(row) ? "replace" : "deny";
  const event = effect === "replace" ? row.eventMap.PostToolUse : row.eventMap.PreToolUse;
  const tool = row.nativeTools.shell[0];
  const command = { command: SAMPLE_COMMAND };
  switch (id) {
    case "claude-code":
      return { effect, payload: { hook_event_name: event, session_id: SAMPLE_SESSION, cwd, tool_name: tool, tool_input: command, tool_response: { stdout: text2, stderr: "" } } };
    case "gemini":
      return { effect, payload: { hook_event_name: event, session_id: SAMPLE_SESSION, cwd, tool_name: tool, tool_input: command, tool_response: { llmContent: text2 } } };
    case "copilot-cli":
      return { effect, payload: { sessionId: SAMPLE_SESSION, timestamp: Date.now(), cwd, toolName: tool, toolArgs: JSON.stringify(command), toolResult: { resultType: "success", textResultForLlm: text2 } } };
    case "pi":
    case "omp":
      return { effect, payload: { type: event, sessionId: SAMPLE_SESSION, cwd, toolName: tool, input: command, content: text2, isError: false } };
    case "opencode":
      return { effect, payload: { type: event, sessionID: SAMPLE_SESSION, directory: cwd, tool, args: command, ...effect === "replace" ? { output: text2 } : {} } };
    case "codex":
    case "qwen":
    case "vscode":
    case "kiro":
    case "zcode":
      return { effect, payload: { hook_event_name: event, session_id: SAMPLE_SESSION, cwd, tool_name: tool, tool_input: command } };
  }
}
function sampleVerdict(id, effect, text2, a2, timeoutMs) {
  const noProject = a2.stderr.split("\n").find((l2) => l2.startsWith(NO_PROJECT_LINE));
  if (noProject !== void 0) return "NO_PROJECT: the hook did not resolve the project (" + noProject.trim() + ")";
  if (a2.status !== 0 && a2.status !== DENY_EXIT) return hookExitLine(a2, timeoutMs);
  if (effect === "replace") {
    if (a2.status === 0 && a2.stdout.includes(SEARCH_LINE) && Buffer.byteLength(a2.stdout) < Buffer.byteLength(text2)) return null;
  } else {
    const seen = DENY_ON_STDERR.includes(id) ? a2.stderr : a2.stdout;
    if (seen.includes(REDIRECT) && (a2.status === DENY_EXIT || a2.stdout.includes(DENY_WORD))) return null;
  }
  return `no saving decision for a large shell read (want ${effect}): exit ${a2.status}, answer ${JSON.stringify(a2.stdout.trim().slice(0, 200))}`;
}

// src/setup/engine.ts
var OVERHEAD_P95_MS = 15;
function overheadBudgetMs(env) {
  const n3 = Number(env.CM_HOOK_OVERHEAD_BUDGET_MS);
  return Number.isFinite(n3) && n3 >= OVERHEAD_P95_MS ? n3 : OVERHEAD_P95_MS;
}
var HOOK_SAMPLES = 9;
var HOOK_ROUNDS = 5;
var P95 = 0.95;
var VERIFY_TIMEOUT_MS = 1e4;
var INSTALL_TIMEOUT_MS = 12e4;
var MANIFEST2 = SETUP_MANIFEST_FILE;
var MANIFEST_DONE = "manifest.removed.json";
var FILES = "files";
var V1_HOOK_MARK = "context-mode hook";
function keptKey(agent, file, key) {
  const own2 = OWN_MCP_ENTRY[agent];
  const remove2 = own2 !== void 0 && own2.key.join(".") === key ? HOST_MCP_REMOVE[agent] : void 0;
  return { agent, file, key, line: REMOVE_KEPT_LINE(key, file, remove2?.join(" ")) };
}
var which = whichBin;
var REAL_HOST = Object.freeze({
  claude: { pkg: "@anthropic-ai/claude-code", extra: [["claude.exe"], ["node_modules", "@anthropic-ai", "claude-code", "bin", "claude.exe"]] }
});
var BINARY_MAGICS = Object.freeze(["cffaedfe", "cefaedfe", "7f454c46", "4d5a"]);
function fileHead(file, max) {
  const head = Buffer.alloc(max);
  const fd = openSync3(file, "r");
  try {
    return head.subarray(0, readSync3(fd, head, 0, max, 0));
  } finally {
    closeSync3(fd);
  }
}
function hasNativeMagic(head) {
  const hex = head.subarray(0, 4).toString("hex");
  return BINARY_MAGICS.some((m2) => hex.startsWith(m2));
}
var LAUNCHER_MAX_BYTES = 4096;
var SHEBANG = "#!";
var EXPORT_WORD = "export ";
var EXEC_WORD = "exec";
var ALL_ARGS = '"$@"';
var SHELL_RUNS = ["$(", "`", ";", "&", "|", "<", ">"];
function isNativeLauncher(head) {
  if (head.length > LAUNCHER_MAX_BYTES) return false;
  const lines = head.toString("utf8").split("\n").map((l2) => l2.trim());
  if (!lines[0]?.startsWith(SHEBANG)) return false;
  const body = lines.slice(1).filter((l2) => l2 !== "" && !l2.startsWith("#"));
  const last2 = body.pop()?.split(" ").filter(Boolean) ?? [];
  if (!body.every((l2) => l2.startsWith(EXPORT_WORD) && !SHELL_RUNS.some((s) => l2.includes(s)))) return false;
  if (last2.length !== 3 || last2[0] !== EXEC_WORD || last2[2] !== ALL_ARGS || !path15.posix.isAbsolute(last2[1])) return false;
  try {
    return statSync5(last2[1]).isFile() && hasNativeMagic(fileHead(realpathSync11(last2[1]), 4));
  } catch {
    return false;
  }
}
function owningPackageJson(dir) {
  for (let d2 = dir; ; d2 = path15.dirname(d2)) {
    const f2 = path15.join(d2, "package.json");
    if (existsSync19(f2)) {
      try {
        return JSON.parse(hostText(readFileSync17(f2, "utf8"))) ?? void 0;
      } catch {
        return void 0;
      }
    }
    if (path15.dirname(d2) === d2) return void 0;
  }
}
function owningPackage(dir) {
  const pkg = owningPackageJson(dir);
  return pkg === void 0 ? void 0 : String(pkg.name);
}
function hostBin(bin, env, platform = process.platform) {
  const real2 = REAL_HOST[bin];
  if (!real2) return { file: which(bin, env, platform), shims: [] };
  const get = (k) => envValue(env, k, "win32");
  const shims = [];
  for (const dir of pathEntries(get("PATH") ?? "", platform)) {
    const own2 = which(bin, { PATH: dir, ...get("PATHEXT") ? { PATHEXT: get("PATHEXT") } : {} }, platform);
    for (const f2 of [own2, ...real2.extra.map((p2) => path15.join(dir, ...p2))]) {
      if (!f2 || !existsSync19(f2) || !statSync5(f2).isFile()) continue;
      const file = realpathSync11(f2);
      const head = fileHead(file, LAUNCHER_MAX_BYTES + 1);
      if (hasNativeMagic(head) || owningPackage(path15.dirname(file)) === real2.pkg || platform !== "win32" && isNativeLauncher(head)) return { file: f2, shims };
      shims.push(f2);
    }
  }
  return { file: void 0, shims };
}
var WIN_EXIT_CRASH = 3221226505;
function installExitOk(status, listed, platform = process.platform) {
  if (status === 0) return true;
  return platform === "win32" && status === WIN_EXIT_CRASH && listed;
}
function runBin(bin, args, env, input, timeout = VERIFY_TIMEOUT_MS) {
  return spawnShim(hostBin(bin, env).file ?? bin, args, env, { encoding: "utf8", input, timeout, maxBuffer: Infinity });
}
function runBinToFile(bin, args, env) {
  const dir = mkdtempSync(path15.join(tmpdir2(), "cm-host-out-"));
  const out2 = path15.join(dir, "stdout");
  try {
    const fd = openSync3(out2, "w");
    let r2;
    try {
      r2 = spawnShim(hostBin(bin, env).file ?? bin, args, env, { encoding: "utf8", timeout: VERIFY_TIMEOUT_MS, maxBuffer: Infinity, stdio: ["pipe", fd, "pipe"] });
    } finally {
      closeSync3(fd);
    }
    return { ...r2, stdout: readFileSync17(out2, "utf8") };
  } finally {
    rmSync2(dir, { recursive: true, force: true });
  }
}
function readOr(file) {
  return existsSync19(file) ? hostText(readFileSync17(file, "utf8")) : void 0;
}
function readRaw(file) {
  return existsSync19(file) ? readFileSync17(file, "utf8") : void 0;
}
var atomicWrite = atomicWriteFile;
function pidAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return e.code === "EPERM";
  }
}
function p95(xs) {
  const s = [...xs].sort((a2, b2) => a2 - b2);
  return s[Math.min(s.length - 1, Math.ceil(s.length * P95) - 1)];
}
function parseFail(_row, file, cause) {
  const detail = cause instanceof CtxError ? cause.vars.detail : cause instanceof SyntaxError ? parseReason(cause) : void 0;
  return `${file} does not parse${detail === void 0 ? "" : ` (${detail})`}; left as is. Fix the file, then re-run setup`;
}
var isObj5 = (v) => typeof v === "object" && v !== null && !Array.isArray(v);
function chainEdit(prior, text2, changes) {
  prior.after = text2;
  prior.changes.push(...changes);
  for (const c3 of prior.keys ? changes : []) {
    const k = prior.keys.find((x2) => x2.path === c3.path);
    if (k) k.after = c3.after;
    else prior.keys.push({ ...c3 });
  }
}
var JSONC_HOOK_FILES = /* @__PURE__ */ new Set(["gemini", "qwen"]);
function planHookFile(row, hf) {
  const before = readOr(hf.file);
  if (before === void 0) return void 0;
  const format = JSONC_HOOK_FILES.has(row.id) ? "jsonc" : "json";
  let doc;
  try {
    doc = parseHostConfig(row.id, hf.file, before, format);
  } catch (e) {
    throw new Error(parseFail(row, hf.file, e));
  }
  if (!isObj5(doc) || !isObj5(doc.hooks)) return void 0;
  const changes = [];
  const want = hookCommandString(row);
  for (const [event, groups] of Object.entries(doc.hooks)) {
    if (!Array.isArray(groups)) continue;
    for (let g2 = groups.length - 1; g2 >= 0; g2--) {
      const group2 = groups[g2];
      if (isObj5(group2) && typeof group2.command === "string" && !Array.isArray(group2.hooks)) {
        if (!group2.command.includes(V1_HOOK_MARK)) continue;
        const at = `hooks.${event}[${g2}].command`;
        if (hf.mode === "rewrite") {
          changes.push({ file: hf.file, path: at, before: group2.command, after: want });
          group2.command = want;
        } else {
          changes.push({ file: hf.file, path: at, before: group2.command, after: null });
          groups.splice(g2, 1);
        }
        continue;
      }
      const list3 = isObj5(group2) ? group2.hooks : void 0;
      if (!Array.isArray(list3)) continue;
      for (let h = list3.length - 1; h >= 0; h--) {
        const cmd = isObj5(list3[h]) ? list3[h].command : void 0;
        if (typeof cmd !== "string" || !cmd.includes(V1_HOOK_MARK)) continue;
        const at = `hooks.${event}[${g2}].hooks[${h}].command`;
        if (hf.mode === "rewrite") {
          list3[h].command = want;
          changes.push({ file: hf.file, path: at, before: cmd, after: want });
        } else {
          list3.splice(h, 1);
          changes.push({ file: hf.file, path: at, before: cmd, after: null });
        }
      }
      if (list3.length === 0) groups.splice(g2, 1);
    }
  }
  if (!changes.length) return void 0;
  let res;
  try {
    res = editHostConfigText(row.id, hf.file, before, format, [[["hooks"], doc.hooks]]);
  } catch (e) {
    if (e instanceof CtxError) throw new Error(parseFail(row, hf.file, e));
    throw e;
  }
  return { file: hf.file, before, after: res.text, changes, keys: res.edits.map((e) => ({ file: hf.file, ...e })), format };
}
var MARK_LEFT = ["/", "\\", '"'];
function isOwnHookCommand(cmd, agent) {
  if (typeof cmd !== "string") return false;
  const at = cmd.lastIndexOf(HOOK_BUNDLE);
  if (at <= 0) return false;
  if (!MARK_LEFT.includes(cmd[at - 1]) && !cmd.startsWith(HOST_SEP_TOKEN, at - HOST_SEP_TOKEN.length)) return false;
  let tail = cmd.slice(at + HOOK_BUNDLE.length);
  if (tail.startsWith('"')) tail = tail.slice(1);
  return tail.trim() === `${AGENT_FLAG} ${agent}`;
}
var holdsOwn = (v, agent) => typeof v === "string" ? isOwnHookCommand(v, agent) : Array.isArray(v) ? v.some((x2) => holdsOwn(x2, agent)) : isObj5(v) ? Object.values(v).some((x2) => holdsOwn(x2, agent)) : false;
var same = (a2, b2) => JSON.stringify(a2) === JSON.stringify(b2);
function mergeOwn(cur, want, agent) {
  if (isObj5(want)) {
    const base = isObj5(cur) ? { ...cur } : {};
    for (const [k, v] of Object.entries(want)) base[k] = mergeOwn(base[k], v, agent);
    return base;
  }
  if (Array.isArray(want)) {
    const base = Array.isArray(cur) ? cur.filter((x2) => !holdsOwn(x2, agent) || want.some((w2) => same(w2, x2))) : [];
    for (const w2 of want) if (!base.some((x2) => same(x2, w2))) base.push(w2);
    return base;
  }
  return want;
}
var fileFormat = (row, file) => row.config?.file === file ? row.config.format : "json";
function planJsonKeys(row, edits, file, format, want) {
  const prior = edits.find((e) => e.file === file);
  const text2 = prior ? prior.after : readOr(file);
  let doc = {};
  if (text2 !== void 0 && text2.trim() !== "") {
    try {
      doc = parseHostConfig(row.id, file, text2, format);
    } catch (e) {
      throw new Error(parseFail(row, file, e));
    }
  }
  if (!isObj5(doc)) throw new Error(parseFail(row, file));
  let res;
  try {
    res = editHostConfigText(row.id, file, text2 ?? "", format, want(doc));
  } catch (e) {
    if (e instanceof CtxError) throw new Error(parseFail(row, file, e));
    throw e;
  }
  if (!res.edits.length) return;
  const changes = res.edits.map((e) => ({ file, ...e }));
  if (prior) chainEdit(prior, res.text, changes);
  else edits.push({ file, before: text2, after: res.text, changes, format });
}
function planCodexTrust(row, edits, hooksFile, file, command, env) {
  const hooksText = edits.find((e) => e.file === hooksFile)?.after ?? readOr(hooksFile);
  if (hooksText === void 0) return;
  const want = codexTrustEntries(hooksFile, JSON.parse(hooksText), command, env);
  if (!want.length) return;
  const prior = edits.find((e) => e.file === file);
  const text2 = prior ? prior.after : readOr(file);
  let res;
  try {
    res = editHostConfigText(row.id, file, text2 ?? "", "toml", want);
  } catch (e) {
    if (e instanceof CtxError) throw new Error(parseFail(row, file, e));
    throw e;
  }
  if (!res.edits.length) return;
  const changes = res.edits.map((e) => ({ file, ...e }));
  if (prior) chainEdit(prior, res.text, changes);
  else edits.push({ file, before: text2, after: res.text, changes, format: "toml" });
}
function isNativeSpec(e, bareV1) {
  return isNativeOpencodeEntry(e, OPENCODE_PLUGIN_KEY, bareV1);
}
function isStaleOwnPlugin(e, entry2) {
  if (typeof e !== "string" || e === entry2 || !path15.isAbsolute(e)) return false;
  if (e === path15.join(entry2, ...OPENCODE_PLUGIN_PATH)) return true;
  if (existsSync19(e)) return false;
  const seg = e.split("\\").join("/").split("/");
  const n3 = seg.length;
  if (n3 >= 3 && seg[n3 - 1] === "plugin.js" && seg[n3 - 2] === "opencode" && seg[n3 - 3] === "context-mode") return true;
  return n3 >= 2 && seg[n3 - 1] === "context-mode" && seg[n3 - 2] === "node_modules";
}
function wantedPluginList(list3, entry2, nativeElsewhere, bareV1) {
  const native = nativeElsewhere || list3.some((e) => isNativeSpec(e, bareV1));
  const kept = list3.filter((e) => !(native && e === entry2) && !isStaleOwnPlugin(e, entry2));
  return native || kept.includes(entry2) ? kept : [...kept, entry2];
}
function nativePluginsKey(doc, file, bareV1) {
  const native = (d2) => isObj5(d2) && [OPENCODE_PLUGINS_KEY, OPENCODE_PLUGIN_KEY].some((k) => {
    const v = d2[k];
    return Array.isArray(v) && v.some((e) => isNativeOpencodeEntry(e, k, bareV1));
  });
  if (native(doc)) return true;
  if (opencodeDirPlugin([path15.dirname(file)]) !== void 0) return true;
  return OPENCODE_CONFIG_FILES.map((n3) => path15.join(path15.dirname(file), n3)).filter((f2) => f2 !== file).some((f2) => {
    const text2 = readOr(f2);
    if (text2 === void 0 || text2.trim() === "") return false;
    try {
      return native(parseHostConfig("opencode", f2, text2, "jsonc"));
    } catch {
      return false;
    }
  });
}
function projectPluginFile(h) {
  return opencodeDirPlugin([opencodeProjectDir(h.worktree)]);
}
function fixLineOf(row) {
  const h = row.hookInstall;
  if (h.kind !== "plugin-list") return void 0;
  const proj = projectPluginFile(h);
  return proj !== void 0 && pluginListIssue(h)?.startsWith(proj) ? `remove ${proj}` : void 0;
}
function pluginListIssue(h) {
  const text2 = readOr(h.file);
  if (text2 === void 0) return void 0;
  let doc;
  try {
    doc = parseHostConfig("opencode", h.file, text2, fileFormat({ id: "opencode" }, h.file));
  } catch {
    return void 0;
  }
  const cur = isObj5(doc) ? doc[h.key[0]] : void 0;
  const list3 = Array.isArray(cur) ? cur : [];
  const listed = list3.includes(h.entry);
  if (listed && nativePluginsKey(doc, h.file, opencodeBareLoadsV1(h.cache))) return `${h.file}: context-mode loads twice (native entry and ${h.entry}), every hook fires twice; run: context-mode setup`;
  const proj = listed ? projectPluginFile(h) : void 0;
  if (proj !== void 0) return `${proj}: context-mode loads twice in this project (this file and ${h.entry} in ${h.file}), every hook fires twice; remove ${proj}, the ${h.file} entry loads the hooks in every project`;
  const stale = list3.find((e) => isStaleOwnPlugin(e, h.entry));
  if (stale !== void 0) return `${h.file}: plugin file missing, so OpenCode never loads the hooks (${String(stale)}); run: context-mode setup`;
  return void 0;
}
function kiroDisabledIssue(h) {
  const text2 = readOr(h.file);
  if (text2 === void 0) return void 0;
  let doc;
  try {
    doc = parseHostConfig("kiro", h.file, text2, "json");
  } catch {
    return void 0;
  }
  const hooks = isObj5(doc) && Array.isArray(doc.hooks) ? doc.hooks : [];
  const off = hooks.filter((e) => isObj5(e) && e.enabled === false && isObj5(e.action) && isOwnHookCommand(e.action.command, "kiro")).map((e) => String(e.name));
  return off.length ? `${h.file}: kiro skips the disabled context-mode hook${off.length > 1 ? "s" : ""} (${off.join(", ")}); set "enabled" to true or run: context-mode setup` : void 0;
}
function planHookInstall(row, edits, env) {
  const h = row.hookInstall;
  if (h.kind === "file") {
    planJsonKeys(row, edits, h.file, fileFormat(row, h.file), (doc) => Object.keys(h.shape).map((k) => [[k], mergeOwn(doc[k], h.shape[k], row.id)]));
    if (h.trust) planCodexTrust(row, edits, h.file, h.trust, h.command, env);
  } else if (h.kind === "plugin-list") {
    planJsonKeys(row, edits, h.file, fileFormat(row, h.file), (doc) => {
      const cur = doc[h.key[0]];
      const list3 = Array.isArray(cur) ? cur : [];
      const bareV1 = opencodeBareLoadsV1(h.cache);
      const want = wantedPluginList(list3, h.entry, nativePluginsKey(doc, h.file, bareV1), bareV1);
      if (cur === void 0 && want.length === 0) return [];
      return [[h.key, want.length === list3.length && want.every((e, i2) => e === list3[i2]) ? list3 : want]];
    });
  }
}
function planOpencodeJson(row, edits) {
  const h = row.hookInstall;
  if (row.id !== "opencode" || h.kind !== "plugin-list" || path15.basename(h.file) !== OPENCODE_CONFIG_FILES[0]) return;
  const json = path15.join(path15.dirname(h.file), OPENCODE_CONFIG_FILES[1]);
  if (readOr(json) === void 0) return;
  planJsonKeys(row, edits, json, "jsonc", (doc) => {
    const out2 = [];
    const mcp = doc.mcp;
    if (isObj5(mcp) && opencodeMcpOwn(mcp[SERVER_KEY])) out2.push([Object.keys(mcp).length === 1 ? ["mcp"] : ["mcp", SERVER_KEY], void 0]);
    const list3 = doc[h.key[0]];
    if (Array.isArray(list3)) {
      const kept = list3.filter((e) => e !== h.entry && !isStaleOwnPlugin(e, h.entry));
      if (kept.length !== list3.length) out2.push([h.key, kept.length ? kept : void 0]);
    }
    return out2;
  });
}
function planSkills(row, edits) {
  const s = row.skillInstall;
  if (s.kind !== "dir") return;
  for (const f2 of s.files) {
    if (!existsSync19(f2.src)) throw new Error(`preflight: ${f2.src} is missing`);
    const after = renderSkill(readFileSync17(f2.src, "utf8"), s.prefixes);
    const before = readRaw(f2.file);
    if (before !== after) edits.push({ plain: true, file: f2.file, before, after, changes: [{ file: f2.file, path: f2.name, before: before === void 0 ? null : "old", after: "SKILL.md" }] });
  }
}
function planOmpImport(row, edits, ctx) {
  const files = ompImportFiles(ctx.env, ctx.home);
  if (!ompImportsUs(files, ctx.env)) return;
  planJsonKeys(row, edits, files.mcp, "json", (doc) => {
    const cur = Array.isArray(doc[OMP_DISABLED_SERVERS_KEY]) ? doc[OMP_DISABLED_SERVERS_KEY] : [];
    return cur.includes(SERVER_KEY) ? [] : [[[OMP_DISABLED_SERVERS_KEY], [...cur, SERVER_KEY]]];
  });
}
function planRow(row, listed, stale, env, disabled = false) {
  const edits = [];
  if (row.config) {
    const c3 = row.config;
    const before = readOr(c3.file);
    let res;
    try {
      res = editHostConfigText(row.id, c3.file, before ?? "", c3.format, ownConfigEdits(row, c3, before ?? ""));
    } catch (e) {
      if (e instanceof CtxError) throw new Error(parseFail(row, c3.file, e));
      throw e;
    }
    if (res.edits.length) edits.push({ file: c3.file, before, after: res.text, changes: res.edits.map((e) => ({ file: c3.file, ...e })), format: c3.format });
  }
  for (const hf of row.hookFiles) {
    const e = planHookFile(row, hf);
    if (e) edits.push(e);
  }
  planHookInstall(row, edits, env);
  planOpencodeJson(row, edits);
  planSkills(row, edits);
  const cli = row.config || !row.cli || listed ? [] : row.cli.install;
  const refresh = listed && stale && row.copy ? [row.copy.marketplace, row.copy.refresh] : [];
  if (listed && disabled && row.copy) refresh.push(row.copy.enable);
  return { edits, cli, refresh };
}
function listCheck(row, ctx) {
  const ls = listState(row, ctx);
  return ls.noList ? void 0 : ls.check;
}
var STATUS_KEY = "Status:";
var DISABLED_WORD = "disabled";
function statusOf(row, text2) {
  const c3 = row.copy;
  if (!c3) return void 0;
  let mine = false;
  for (const raw of text2.split("\n")) {
    const t2 = raw.trim();
    if (raw.length && !raw.startsWith("  ")) {
      mine = false;
      continue;
    }
    if (t2.split(" ").includes(c3.plugin)) {
      mine = true;
      continue;
    }
    if (mine && t2.startsWith(STATUS_KEY)) return t2.split(" ").includes(DISABLED_WORD) ? "disabled" : "enabled";
  }
  return void 0;
}
function opencodeVersion(bin, env) {
  const r2 = runBin(bin, ["--version"], env);
  const text2 = `${r2.stdout}${r2.stderr}`;
  const digits2 = text2.split("").filter((c3) => c3 >= "0" && c3 <= "9" || c3 === ".").join("");
  if (!digits2.split(".")[0]) return { error: `${bin} --version printed no version: ${text2.trim().split("\n")[0] ?? ""}`, out: text2 };
  return { major: Number(digits2.split(".")[0]) };
}
function opencodeMajor(bin, env) {
  const v = opencodeVersion(bin, env);
  return "major" in v ? v.major : Number.NaN;
}
var OC_CONFIG_ARGS = { 1: ["debug", "config", "--pure"], 2: ["debug", "config", "--standalone"] };
function opencodeListCheck(bin, major, env) {
  const args = major >= 2 ? OC_CONFIG_ARGS[2] : OC_CONFIG_ARGS[1];
  const r2 = runBinToFile(bin, [...args], env);
  const what = `${bin} ${args.join(" ")}`;
  const first = (s) => `${s}`.trim().split("\n")[0] ?? "";
  let out2;
  try {
    out2 = JSON.parse(`${r2.stdout}`);
  } catch {
    out2 = void 0;
  }
  if (r2.status !== 0) {
    const host = `${r2.stderr}`.split("\n").map((l2) => l2.trim()).filter(Boolean).slice(0, 3).join(" ");
    return { name: "list", ok: true, warn: true, detail: `${what} exited ${r2.status}: ${host}; doctor checked the entry and hooks on disk` };
  }
  if (major >= 2) {
    if (!Array.isArray(out2)) return { name: "list", ok: false, detail: `${what} printed no config list: ${first(r2.stdout)}` };
    const listed2 = out2.some((d2) => isObj5(d2) && isObj5(d2.info) && isObj5(d2.info.mcp) && isObj5(d2.info.mcp.servers) && isObj5(d2.info.mcp.servers[SERVER_KEY]));
    const read = out2.filter(isObj5).map((d2) => d2.path).filter((p2) => typeof p2 === "string");
    return { name: "list", ok: listed2, detail: listed2 ? void 0 : `${what} does not load mcp.servers.${SERVER_KEY}; it read: ${read.join(", ") || "no config"}` };
  }
  if (!isObj5(out2)) return { name: "list", ok: false, detail: `${what} printed no config: ${first(r2.stdout)}` };
  const mcp = isObj5(out2.mcp) ? out2.mcp : {};
  const listed = isObj5(mcp[SERVER_KEY]);
  return { name: "list", ok: listed, detail: listed ? void 0 : `${what} does not load mcp.${SERVER_KEY}; it loads mcp: ${Object.keys(mcp).join(", ") || "none"}` };
}
var HOST_BROKEN_PREFIX = "host broken: run ";
var HOST_BROKEN = {
  copilot: [
    { text: "no platform package found", prefix: HOST_BROKEN_PREFIX, fix: "npm install -g @github/copilot" },
    { text: "GitHub Copilot CLI was not found", prefix: "copilot not installed: run ", fix: "npm install -g @github/copilot" },
    // #1514 D-1514-COPILOT-NO-MCP-1: Copilot CLI 0.0.353 has no `mcp` subcommand; `copilot mcp list` exits 1 with "error:
    // Invalid command format." Setup installs through `copilot mcp add` (ADR-0023), so the host's own update comes first.
    { text: "Invalid command format", prefix: "copilot needs an update for copilot mcp add: run ", fix: "npm install -g @github/copilot" }
  ],
  // #1467 D-1467-OMP-BUN-1: OMP 19.4.9 checks its Bun runtime before any command (plugin list, --version, plugin install):
  // "error: Bun runtime must be >= 1.4.4 (found v1.3.12). Please upgrade: bun upgrade", exit 1, nothing written.
  omp: [{ text: "Bun runtime must be", prefix: "omp needs a newer Bun: run ", fix: "bun upgrade" }],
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
    { text: "failed to load bootstrap configuration", prefix: "codex cannot load its config.toml: ", fix: "fix the setting codex names", cause: "Caused by:" }
  ],
  gemini: [
    { text: "Cannot find module", prefix: HOST_BROKEN_PREFIX, fix: "npm install -g @google/gemini-cli@latest" },
    { text: "Cannot find package", prefix: HOST_BROKEN_PREFIX, fix: "npm install -g @google/gemini-cli@latest" }
  ],
  // #1622 D-1622-HOST-BROKEN-CLAUDE-PI-1: @anthropic-ai/claude-code 2.x ships bin/claude.exe as a placeholder that its
  // postinstall replaces with the native binary; with the script skipped the placeholder prints "Error: claude native
  // binary not installed." and its own reinstall line, exit 126. The fix is that line as Claude Code prints it (npm 12
  // skips install scripts without --allow-scripts), so it stays npm's form.
  claude: [
    { text: "claude native binary not installed", prefix: HOST_BROKEN_PREFIX, fix: "npm i -g @anthropic-ai/claude-code --allow-scripts=@anthropic-ai/claude-code" }
  ],
  // #1622: pi 1.x runs node on dist/bundle/cli.js, so a gone entry file (CJS) or a bundle import that is gone (ESM) stops
  // Node before pi runs, as for codex, qwen and gemini.
  pi: [
    { text: "Cannot find module", prefix: HOST_BROKEN_PREFIX, fix: "npm install -g @earendil-works/pi-coding-agent@latest" },
    { text: "Cannot find package", prefix: HOST_BROKEN_PREFIX, fix: "npm install -g @earendil-works/pi-coding-agent@latest" }
  ],
  // #1557 D-1557-WIN-EXE-1: Windows' own text for an exe it cannot run (ERROR_EXE_MACHINE_TYPE_MISMATCH) names the exe path;
  // the package dir in it picks the reinstall: opencode-ai is OpenCode 1.19, @opencode/cli is OpenCode 2.
  opencode: [
    {
      text: "is not compatible with the version of Windows",
      prefix: HOST_BROKEN_PREFIX,
      fix: "npm install -g opencode-ai@latest",
      alt: { word: "@opencode", fix: "npm install -g @opencode/cli@latest" }
    }
  ],
  // #1535 D-1535-QWEN-CATALOG-1: qwen 1.0 checks its model settings before a command runs (ModelNotAvailableError): "Main
  // model ... not found in its catalog. ... Run /auth to sign in again, or /model to choose another model.", exit 1.
  qwen: [
    { text: "Cannot find module", prefix: HOST_BROKEN_PREFIX, fix: "npm install -g @qwen-code/qwen-code@latest" },
    { text: "not found in its catalog", prefix: "qwen needs a model from its catalog: run ", fix: "qwen, then /model" },
    // #1565 D-1565-QWEN-DISABLED-1: the same check refuses a selected model with enabled: false (qwen 1.0.0-preview.1
    // modelProviderManager.ts selectBase): "Model '<key>' is disabled.", exit 1.
    { text: "' is disabled.", prefix: "qwen's model is disabled: run ", fix: "qwen, then /model" }
  ]
};
var NPM_GLOBAL_ADD = "npm install -g ";
var BUN_GLOBAL_ADD = "bun add -g ";
var BUN_HOME_DIR = ".bun";
function nativeFix(fix, file) {
  const bun = file !== void 0 && path15.resolve(file).split(path15.sep).includes(BUN_HOME_DIR);
  return bun && fix.startsWith(NPM_GLOBAL_ADD) ? BUN_GLOBAL_ADD + fix.slice(NPM_GLOBAL_ADD.length) : fix;
}
var BUN_SHIM_TEXT = "bin metadata";
function bunShimEntry(bin, out2) {
  if (!out2.includes(BUN_SHIM_TEXT)) return void 0;
  const npm = HOST_BROKEN[bin]?.find((e) => e.fix.startsWith(NPM_GLOBAL_ADD));
  return npm && { text: BUN_SHIM_TEXT, prefix: HOST_BROKEN_PREFIX, fix: BUN_GLOBAL_ADD + npm.fix.slice(NPM_GLOBAL_ADD.length) };
}
function hostBroken(bin, out2, env) {
  const b2 = HOST_BROKEN[bin]?.find((e) => out2.includes(e.text)) ?? bunShimEntry(bin, out2);
  if (!b2) return void 0;
  const lines = out2.trim().split("\n");
  const at = b2.cause === void 0 ? -1 : lines.findIndex((l2) => l2.includes(b2.cause));
  const after = at === -1 ? void 0 : lines.slice(at + 1).find((l2) => l2.trim() !== "");
  const line = (after ?? lines.find((l2) => l2.includes(b2.text)) ?? lines[0]).trim();
  const fix = b2.alt !== void 0 && line.includes(b2.alt.word) ? b2.alt.fix : b2.fix;
  return `${b2.prefix}${nativeFix(fix, hostBin(bin, env).file)} (${line})`;
}
var EXIT_NOT_FOUND = 127;
function hostMissing(bin, status, out2, env) {
  if (status !== EXIT_NOT_FOUND) return void 0;
  const line = out2.split("\n").map((l2) => l2.trim()).find((l2) => l2 !== "") ?? "no output";
  return `${bin} not installed: ${hostBin(bin, env).file ?? bin} exited ${EXIT_NOT_FOUND} (${line})`;
}
var HOST_UPDATE = {
  gemini: { words: 2, fix: "npm install -g @google/gemini-cli@latest", brew: "brew upgrade gemini-cli" }
};
var BREW_CELLAR_DIR = "Cellar";
function helpOptions(help) {
  const names = /* @__PURE__ */ new Set();
  for (const line of help.split("\n")) {
    const t2 = line.trim();
    if (!t2.startsWith("-")) continue;
    for (const n3 of t2.split("  ")[0].split(",")) names.add(n3.trim().split(" ")[0]);
  }
  return names;
}
function hostNeedsUpdate(bin, args, env) {
  const u4 = HOST_UPDATE[bin];
  if (!u4 || !args) return void 0;
  const cmd = args.slice(0, u4.words).join(" ");
  const h = runBin(bin, [...args.slice(0, u4.words), "--help"], env);
  if (h.status !== 0) return void 0;
  const help = `${h.stdout}${h.stderr}`;
  const has = help.split("\n").some((l2) => l2.includes(`${bin} ${cmd} <`));
  const options = helpOptions(help);
  if (!options.has("--help")) return void 0;
  const missing = args.filter((a2) => a2.startsWith("--") && !(has && options.has(a2)));
  if (has && !missing.length) return void 0;
  const file = hostBin(bin, env).file;
  const v = runBin(bin, ["--version"], env);
  const version = v.status === 0 ? `${v.stdout}`.trim().split("\n")[0] : "";
  const used = [bin, cmd, ...args.filter((a2) => a2.startsWith("--"))].join(" ");
  return `${bin} needs an update for ${used}: run ${hostUpdateFix(u4, file)} (${[`${bin} ${version}`.trim(), file].filter(Boolean).join(" at ")})`;
}
function hostUpdateFix(u4, file) {
  const brew = file !== void 0 && realpathSync11(file).split(path15.sep).includes(BREW_CELLAR_DIR);
  return brew ? u4.brew : nativeFix(u4.fix, file);
}
var GEMINI_PKG = "@google/gemini-cli";
var QWEN_PKG = "@qwen-code/qwen-code";
function hostPkgVersion(file, name) {
  if (file === void 0) return void 0;
  let pkg;
  try {
    pkg = owningPackageJson(path15.dirname(realpathSync11(file)));
  } catch {
    return void 0;
  }
  return pkg?.name === name && typeof pkg.version === "string" ? pkg.version : void 0;
}
function installExitLine(bin, file, args, r2, env) {
  const said = `${r2.stderr}`.trim() || `${r2.stdout}`.trim().split("\n")[0] || "no output";
  const v = runBin(bin, ["--version"], env);
  const version = v.status === 0 ? `${v.stdout}`.trim().split("\n")[0] : "";
  return `${bin} ${args.join(" ")} exited ${r2.status}: ${said} (${[file ?? bin, version].filter(Boolean).join(" ")})`;
}
function qwenGone(row, ctx) {
  const g2 = row.id === "qwen" ? qwenLinkGone(ctx.env, ctx.home, SERVER_KEY, ctx.pkgDir) : void 0;
  return g2 && { reason: `qwen keeps a link to ${g2.source} (${g2.file}); qwen needs ${path15.join(g2.source, "qwen-extension.json")} there to remove it`, fix: g2.fix };
}
function codexGetCheck(what, r2) {
  let doc;
  try {
    doc = JSON.parse(`${r2.stdout}`);
  } catch {
    doc = void 0;
  }
  if (r2.status === 0 && isObj5(doc) && doc.name === SERVER_KEY) return { name: "list", ok: true };
  const host = `${r2.stderr}`.split("\n").map((l2) => l2.trim()).filter(Boolean).slice(0, 3).join(" ") || `${r2.stdout}`.trim().split("\n")[0] || `exit ${r2.status}`;
  return { name: "list", ok: false, detail: `${what} does not find ${SERVER_KEY}: ${host}` };
}
var GEMINI_NO_EXTENSIONS = "No extensions installed.";
function extensionListAnswered(out2) {
  return out2.split("\n").some((raw) => {
    const l2 = raw.trimEnd();
    return l2 === GEMINI_NO_EXTENSIONS || l2.length > 0 && !l2.startsWith(" ") && l2.includes(" (") && l2.endsWith(")");
  });
}
function extensionRecord(id, env, home) {
  const at = (root, meta, manifest) => {
    const dir = path15.join(root, "extensions", SERVER_KEY);
    return { dir, file: path15.join(dir, meta), manifest };
  };
  if (id === "gemini") return at(geminiDirOf(env, home), ".gemini-extension-install.json");
  return id === "qwen" ? at(qwenUserDir(env, home), ".qwen-extension-install.json", "qwen-extension.json") : void 0;
}
function linksHere(rec, pkgDir) {
  let doc;
  try {
    doc = JSON.parse(readOr(rec.file) ?? "");
  } catch {
    return false;
  }
  return isObj5(doc) && doc.type === "link" && typeof doc.source === "string" && path15.resolve(doc.source) === path15.resolve(pkgDir) && (rec.manifest === void 0 || existsSync19(path15.join(pkgDir, rec.manifest)));
}
function linkedExtension(row, ctx) {
  const rec = extensionRecord(row.id, ctx.env, ctx.home);
  if (!rec || !linksHere(rec, ctx.pkgDir)) return { name: "hook-registered", ok: false, detail: `${rec?.file ?? row.id} does not link ${ctx.pkgDir}; run: ${NATIVE_INSTALL[row.id]?.[0]}` };
  const n3 = row.nativePlugin;
  return n3 ? diskHookCheck(row, n3, ctx.pkgDir) : { name: "hook-registered", ok: true };
}
function listState(row, ctx) {
  const env = ctx.env;
  const l2 = row.listCommand;
  if (!l2 || !hostBin(l2.bin, env).file) return { status: void 0 };
  if (row.id === "opencode") {
    const v = opencodeVersion(l2.bin, env);
    if ("major" in v) return { check: opencodeListCheck(l2.bin, v.major, env), status: void 0 };
    const broken2 = hostBroken(l2.bin, v.out, env);
    return broken2 ? { check: { name: "list", ok: false, detail: broken2 }, status: void 0, broken: broken2 } : { check: { name: "list", ok: false, detail: v.error }, status: void 0 };
  }
  const r2 = runBin(l2.bin, l2.args, env);
  const what = `${l2.bin} ${l2.args.join(" ")}`;
  if (r2.error?.code === "ETIMEDOUT") {
    const late = `${what} did not answer in ${VERIFY_TIMEOUT_MS / 1e3} s (${r2.signal ?? "timeout"})`;
    if (row.id === "pi") {
      const file = piInstalledIn(env, ctx.home, ctx.pkgDir, process.cwd());
      return { check: file ? { name: "list", ok: true, warn: true, detail: `${late}; context-mode checked the packages[] entry in ${file} on disk` } : { name: "list", ok: false, detail: `${late}, and ${piUserSettings(env, ctx.home)} does not list context-mode; run it in a terminal` }, status: void 0 };
    }
    const rec = extensionRecord(row.id, env, ctx.home);
    if (rec) {
      return linksHere(rec, ctx.pkgDir) ? { check: { name: "list", ok: true, warn: true, detail: `${late}; context-mode checked the link in ${rec.file} on disk` }, status: void 0, noList: true } : { check: { name: "list", ok: false, detail: `${late}, and ${rec.file} does not link ${ctx.pkgDir}; run it in a terminal` }, status: void 0 };
    }
    const c3 = row.copy;
    if (c3) {
      const live = liveClaudeInstall(claudeDirOf(env, ctx.home), process.cwd());
      return live ? { check: { name: "list", ok: true, warn: true, detail: `${late}; context-mode checked the ${live.key} entry in ${c3.file} on disk` }, status: live.enabled ? "enabled" : "disabled" } : { check: { name: "list", ok: false, detail: `${late}, and ${c3.file} has no ${c3.plugin} entry whose installPath is on disk; run it in a terminal` }, status: void 0 };
    }
    return { check: { name: "list", ok: false, detail: `${late}; run it in a terminal` }, status: void 0 };
  }
  const out2 = `${r2.stdout}${r2.stderr}`;
  const broken = r2.status === 0 ? void 0 : hostBroken(l2.bin, out2, env) ?? hostMissing(l2.bin, r2.status, out2, env);
  if (broken) return { check: { name: "list", ok: false, detail: broken }, status: void 0, broken };
  const old = r2.status === 0 ? void 0 : hostNeedsUpdate(l2.bin, row.cli?.install[0], env);
  if (old) return { check: { name: "list", ok: false, detail: old }, status: void 0, broken: old };
  if (l2.reader === "codex-mcp-get") return { check: codexGetCheck(what, r2), status: void 0 };
  if (row.id === "gemini" && (r2.status !== 0 || !extensionListAnswered(out2) && !out2.includes(SERVER_KEY))) {
    const host = `${r2.stderr}${r2.stdout}`.split("\n").map((l3) => l3.trim()).filter(Boolean).slice(0, 3).join(" ").slice(0, 300);
    return { check: { name: "list", ok: true, warn: true, detail: `${what} gave no extension list (exit ${r2.status}): ${host || "no output"}; context-mode checked the linked extension on disk` }, status: void 0, noList: true };
  }
  const ok = r2.status === 0 && out2.includes("context-mode");
  const check = { name: "list", ok, detail: ok ? void 0 : `${what} does not list context-mode` };
  return { check, status: r2.status === 0 ? statusOf(row, `${r2.stdout}`) : void 0 };
}
var DISABLE_ALL_HOOKS = "disableAllHooks";
var SETTINGS_FILES = ["settings.json", "settings.local.json"];
function disabledBySettings(row) {
  const c3 = row.copy;
  if (!c3) return void 0;
  const dirs = [path15.dirname(path15.dirname(c3.file)), path15.join(process.cwd(), ".claude")];
  for (const dir of dirs) {
    for (const name of SETTINGS_FILES) {
      const file = path15.join(dir, name);
      const text2 = readOr(file);
      if (text2 === void 0) continue;
      let doc;
      try {
        doc = JSON.parse(text2);
      } catch {
        continue;
      }
      if (isObj5(doc) && doc[DISABLE_ALL_HOOKS] === true) return file;
    }
  }
  return void 0;
}
function hookEnabledCheck(row, status) {
  const c3 = row.copy;
  if (!c3) return void 0;
  if (status === "disabled") return { name: "hook-enabled", ok: false, detail: `${c3.plugin} is installed but disabled in ${c3.bin}, so its hooks do not run; run: ${c3.bin} ${c3.enable.join(" ")}` };
  const file = disabledBySettings(row);
  if (file) return { name: "hook-enabled", ok: false, detail: `${file} sets ${DISABLE_ALL_HOOKS}, so ${c3.host} runs no hooks; remove "${DISABLE_ALL_HOOKS}" from it` };
  return { name: "hook-enabled", ok: true };
}
function packageVersion(pkgDir) {
  try {
    const v = JSON.parse(hostText(readFileSync17(path15.join(pkgDir, "package.json"), "utf8"))).version;
    return typeof v === "string" ? v : void 0;
  } catch {
    return void 0;
  }
}
function copyFix(c3) {
  return `${c3.profile}${c3.bin} ${c3.marketplace.join(" ")} && ${c3.profile}${c3.bin} ${c3.refresh.join(" ")}`;
}
function staleCopy(row, pkgDir) {
  const c3 = row.copy;
  const pkg = packageVersion(pkgDir);
  const text2 = c3 ? readOr(c3.file) : void 0;
  if (!c3 || pkg === void 0 || text2 === void 0) return void 0;
  let entries;
  try {
    const doc = JSON.parse(text2);
    entries = isObj5(doc) && isObj5(doc.plugins) ? doc.plugins[c3.plugin] : void 0;
  } catch {
    return { name: "copy", ok: false, detail: `${c3.file} is not valid JSON; run ${copyFix(c3)}` };
  }
  if (!Array.isArray(entries)) return void 0;
  const versions = entries.filter(isObj5).map((e) => e.version).filter((v) => typeof v === "string");
  if (!versions.length) return void 0;
  const differ = versions.filter((v) => v !== pkg);
  if (!differ.length) return { name: "copy", ok: true };
  const behind = differ.find((v) => compareVersions(v, pkg) !== 1);
  return behind === void 0 ? { old: differ[0], pkg, ahead: true } : { old: behind, pkg, ahead: false };
}
function aheadWarn(c3, r2) {
  return { name: "copy", ok: true, warn: true, detail: `${c3.host} runs context-mode ${r2.old}, the installed package is ${r2.pkg}; update the package: npm install -g context-mode@${channelOf(r2.old)}` };
}
function copyCheck(row, pkgDir) {
  const r2 = staleCopy(row, pkgDir);
  if (r2 === void 0 || "name" in r2) return r2;
  const c3 = row.copy;
  if (r2.ahead) return aheadWarn(c3, r2);
  return { name: "copy", ok: false, detail: `${c3.host} runs context-mode ${r2.old}, the installed package is ${r2.pkg}; run ${copyFix(c3)}` };
}
function copyWarn(row, pkgDir, refreshNotes) {
  const r2 = staleCopy(row, pkgDir);
  if (r2 === void 0 || "name" in r2) return void 0;
  const c3 = row.copy;
  if (r2.ahead) return aheadWarn(c3, r2);
  const why = refreshNotes.length ? ` (${refreshNotes.join("; ")})` : "";
  return { name: "copy", ok: true, warn: true, detail: `${c3.host} still runs context-mode ${r2.old}, the installed package is ${r2.pkg}${why}; run ${copyFix(c3)}` };
}
function degradedDetail(node, env) {
  const r2 = spawnSync5(node, ["-p", "process.version"], { env, encoding: "utf8", timeout: VERIFY_TIMEOUT_MS, windowsHide: true });
  const v = `${r2.stdout ?? ""}`.trim();
  if (v && nodeTooOld(v)) return `Node too old: ${D2_NODE_DETAIL(v, node)}. Fix: ${D2_NODE_FIX}`;
  return `only ctx_doctor is served: ${D2_SQLITE_DETAIL} under ${node}${v ? ` ${v}` : ""}. Fix: ${D2_SQLITE_FIX}`;
}
function mcpCheck(cmd, env) {
  return new Promise((resolve6) => {
    const child = spawn5(cmd[0], cmd.slice(1), { env, stdio: ["pipe", "pipe", "ignore"], detached: process.platform !== "win32", windowsHide: true });
    const reap = () => {
      child.kill();
    };
    process.once("exit", reap);
    let buf = "";
    let init = false;
    const done = (ok, detail) => {
      clearTimeout(timer);
      process.off("exit", reap);
      child.kill();
      resolve6({ name: "mcp", ok, detail });
    };
    const timer = setTimeout(() => done(false, "no MCP answer before timeout"), VERIFY_TIMEOUT_MS);
    child.on("error", (e) => done(false, e.message));
    child.on("exit", (code) => done(false, `server exited (${code}) before tools/list`));
    child.stdin.on("error", (e) => done(false, `server closed its input: ${e.message}`));
    child.stdout.on("data", (d2) => {
      buf += d2.toString();
      let nl;
      while ((nl = buf.indexOf("\n")) >= 0) {
        const line = buf.slice(0, nl);
        buf = buf.slice(nl + 1);
        let m2;
        try {
          m2 = JSON.parse(line);
        } catch {
          continue;
        }
        if (m2.id === 1 && !init) {
          init = true;
          child.stdin.write(JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }) + "\n");
          child.stdin.write(JSON.stringify({ jsonrpc: "2.0", id: 2, method: "tools/list", params: {} }) + "\n");
        } else if (m2.id === 2) {
          const tools = isObj5(m2.result) && Array.isArray(m2.result.tools) ? m2.result.tools.map((t2) => t2.name) : [];
          const want = [...TOOL_ORDER].sort();
          const got = [...tools].sort();
          const ok = JSON.stringify(got) === JSON.stringify(want);
          done(ok, ok ? void 0 : got.length === 1 && got[0] === "ctx_doctor" ? degradedDetail(cmd[0], env) : `tools/list returned ${got.join(",")}, expected ${want.join(",")}`);
        }
      }
    });
    child.stdin.write(JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: {
      protocolVersion: "2025-06-18",
      capabilities: {},
      clientInfo: { name: "context-mode-setup", version: "2.0.0" }
    } }) + "\n");
  });
}
function hookRound(row, env) {
  const cmd = row.hookRunCommand;
  const input = JSON.stringify(row.goldenPayload);
  const wall = [];
  const bare = [];
  for (let i2 = 0; i2 < HOOK_SAMPLES; i2++) {
    let t2 = performance.now();
    const r2 = spawnSync5(cmd[0], cmd.slice(1), { env, input, encoding: "utf8", timeout: VERIFY_TIMEOUT_MS, windowsHide: true });
    wall.push(performance.now() - t2);
    if (r2.status !== 0) return { name: "hook", ok: false, detail: hookExitLine({ status: r2.status, signal: r2.signal, error: r2.error, stdout: "", stderr: `${r2.stderr ?? ""}` }, VERIFY_TIMEOUT_MS) };
    const out2 = `${r2.stdout}`.trim();
    if (out2) {
      let j2;
      try {
        j2 = JSON.parse(out2);
      } catch {
      }
      if (!isObj5(j2)) return { name: "hook", ok: false, detail: `hook answer is not a JSON object: ${out2.slice(0, 200)}` };
    }
    t2 = performance.now();
    spawnSync5(cmd[0], ["-e", ""], { env, timeout: VERIFY_TIMEOUT_MS, windowsHide: true });
    bare.push(performance.now() - t2);
  }
  const wallP95Ms = Math.round(p95(wall));
  const bareP95Ms = Math.round(p95(bare));
  const overheadP95Ms = Math.max(0, wallP95Ms - bareP95Ms);
  const budget = overheadBudgetMs(env);
  const over = overheadP95Ms > budget;
  return { name: "hook", ok: true, ...over ? { warn: true } : {}, overheadP95Ms, wallP95Ms, bareP95Ms, detail: over ? `hook overhead p95 ${overheadP95Ms} ms > ${budget} ms (slow host; not a failure)` : void 0 };
}
function hookCheck(row, env) {
  let best;
  for (let i2 = 0; i2 < HOOK_ROUNDS; i2++) {
    const c3 = hookRound(row, env);
    if (c3.overheadP95Ms === void 0) return c3;
    if (!best || c3.overheadP95Ms < best.overheadP95Ms) best = c3;
    if (!c3.warn) break;
  }
  return best;
}
var OPENCODE_SERVERS_KEY = Object.freeze(["mcp", "servers", SERVER_KEY]);
var OPENCODE_SERVERS_WORD = `"${OPENCODE_SERVERS_KEY[1]}"`;
function ownConfigEdits(row, c3, text2) {
  const edits = configEdits(c3);
  if (row.id === "opencode" && isObj5(c3.value) && text2.includes(OPENCODE_SERVERS_WORD)) {
    let v2;
    try {
      v2 = hostConfigValueAt(parseHostConfig(row.id, c3.file, text2, c3.format), OPENCODE_SERVERS_KEY);
    } catch {
      return edits;
    }
    return isObj5(v2) && v2.type === c3.value.type ? [[OPENCODE_SERVERS_KEY, { ...v2, command: c3.value.command }], ...edits.slice(1)] : edits;
  }
  if (row.id !== "codex" || !isObj5(c3.value)) return edits;
  let cur;
  try {
    cur = hostConfigValueAt(parseHostConfig(row.id, c3.file, text2, c3.format), c3.key);
  } catch {
    return edits;
  }
  if (!isObj5(cur)) return edits;
  const value = { ...c3.value };
  const userEnv = cur[MCP_ENV_FIELD];
  const ownEnv = value[MCP_ENV_FIELD];
  if (isObj5(userEnv) || isObj5(ownEnv)) value[MCP_ENV_FIELD] = { ...isObj5(userEnv) ? userEnv : {}, ...isObj5(ownEnv) ? ownEnv : {} };
  if (Array.isArray(cur[MCP_ENV_VARS_FIELD])) value[MCP_ENV_VARS_FIELD] = cur[MCP_ENV_VARS_FIELD];
  if (isObj5(cur[MCP_TOOLS_FIELD])) value[MCP_TOOLS_FIELD] = cur[MCP_TOOLS_FIELD];
  return [[c3.key, value], ...edits.slice(1)];
}
function parseCheck(row) {
  const c3 = row.config;
  if (!c3) return { name: "parse", ok: true };
  try {
    const text2 = readOr(c3.file) ?? "";
    const r2 = editHostConfigText(row.id, c3.file, text2, c3.format, ownConfigEdits(row, c3, text2));
    return { name: "parse", ok: r2.edits.length === 0, detail: r2.edits.length ? "entry differs after write" : void 0 };
  } catch (e) {
    return { name: "parse", ok: false, detail: e.message };
  }
}
function hookRegisteredCheck(row, env, list3) {
  const h = row.hookInstall;
  if (h.kind === "package") {
    const l2 = row.listCommand;
    if (!l2) return { name: "hook-registered", ok: false, detail: `no list command for ${row.id}` };
    if (!list3) return { name: "hook-registered", ok: false, detail: `${l2.bin} is not on PATH, so the hooks cannot be checked` };
    return { name: "hook-registered", ok: list3.ok, detail: list3.ok ? void 0 : `${list3.detail ?? `${l2.bin} ${l2.args.join(" ")} does not list context-mode`} (hooks ship in ${h.via})` };
  }
  const edits = [];
  try {
    planHookInstall(row, edits, env);
  } catch (e) {
    return { name: "hook-registered", ok: false, detail: e.message };
  }
  const kept = !edits.length && h.kind === "plugin-list" ? pluginListIssue(h) : void 0;
  if (!edits.length) return kept === void 0 ? { name: "hook-registered", ok: true } : { name: "hook-registered", ok: false, detail: kept };
  const trust = h.kind === "file" ? h.trust : void 0;
  if (trust && edits.every((e) => e.file === trust && e.changes.every((c3) => isTrust(row, c3)))) return { name: "hook-registered", ok: false, detail: `${h.file}: the context-mode hooks are not trusted in ${trust}; re-run setup` };
  const issue = h.kind === "plugin-list" ? pluginListIssue(h) : h.kind === "file" && row.id === "kiro" ? kiroDisabledIssue(h) : void 0;
  const oc2 = issue === void 0 && row.id === "opencode" && h.kind === "plugin-list" && hostBin("opencode", env).file !== void 0 && opencodeMajor("opencode", env) >= 2;
  return { name: "hook-registered", ok: false, detail: issue ?? `${h.file} lacks the context-mode hook entry${oc2 ? "; run: opencode plugin add context-mode" : ""}` };
}
function hookRunsCheck(row, env) {
  const root = mkdtempSync(path15.join(tmpdir2(), "cm-doctor-runs-"));
  try {
    const home = path15.join(root, "home");
    const proj = path15.join(root, "proj");
    mkdirSync5(home);
    mkdirSync5(proj);
    const text2 = sampleText();
    writeFileSync3(path15.join(proj, SAMPLE_FILE), text2);
    const { effect, payload } = hookSample(row.id, proj, text2);
    const sampleEnv = { ...env, HOME: home, USERPROFILE: home };
    delete sampleEnv.CLAUDE_PROJECT_DIR;
    const cmd = row.hookRunCommand;
    const r2 = spawnSync5(cmd[0], cmd.slice(1), { env: sampleEnv, cwd: proj, input: JSON.stringify(payload), encoding: "utf8", timeout: VERIFY_TIMEOUT_MS, windowsHide: true });
    const bad = sampleVerdict(row.id, effect, text2, { status: r2.status, signal: r2.signal, error: r2.error, stdout: `${r2.stdout ?? ""}`, stderr: `${r2.stderr ?? ""}` }, VERIFY_TIMEOUT_MS);
    return bad === null ? { name: "hook-runs", ok: true } : { name: "hook-runs", ok: false, detail: bad };
  } finally {
    rmSync2(root, { recursive: true, force: true });
  }
}
var SEEN_SQL = "SELECT 1 FROM events WHERE agent = ? LIMIT 1";
var NOT_SEEN_LINE = "not seen yet, run one tool call";
function hookSeenCheck(row, dataRoot) {
  const base = path15.join(dataRoot, PROJECTS_DIR_NAME);
  const dirs = existsSync19(base) ? readdirSync8(base) : [];
  let sqlite;
  try {
    sqlite = process.getBuiltinModule("node:sqlite");
  } catch {
    sqlite = void 0;
  }
  for (const d2 of dirs) {
    const file = path15.join(base, d2, DB_FILE_NAME);
    if (!sqlite || !existsSync19(file)) continue;
    let db;
    try {
      db = new sqlite.DatabaseSync(file, { readOnly: true });
      if (db.prepare(SEEN_SQL).get(row.id)) return { name: "hook-seen", ok: true };
    } catch {
    } finally {
      db?.close();
    }
  }
  return { name: "hook-seen", ok: true, warn: true, detail: NOT_SEEN_LINE };
}
var SKILL_TOOL_STEM = "ctx_";
function skillsCheck(row, pkgDir) {
  const s = row.skillInstall;
  if (s.kind === "package") {
    const files = COMMAND_SKILLS.map((n3) => path15.join(pkgDir, s.via, n3, SKILL_FILE));
    const miss = files.filter((f2) => !existsSync19(f2));
    if (miss.length) return { name: "skills", ok: false, detail: `missing ${miss.join(", ")}` };
    const own2 = getAdapter(row.id).toolNamePrefix + SKILL_TOOL_STEM;
    const foreign = [...new Set(ADAPTERS.map((r2) => r2.toolNamePrefix + SKILL_TOOL_STEM))].filter((n3) => n3 !== SKILL_TOOL_STEM && n3 !== own2);
    const bad2 = files.filter((f2) => {
      const t2 = readFileSync17(f2, "utf8");
      return !t2.includes(own2) && foreign.some((n3) => t2.includes(n3));
    });
    return { name: "skills", ok: bad2.length === 0, detail: bad2.length ? `${bad2.join(", ")} without the ${own2}* tool name` : void 0 };
  }
  const bad = s.files.filter((f2) => readRaw(f2.file) !== (existsSync19(f2.src) ? renderSkill(readFileSync17(f2.src, "utf8"), s.prefixes) : void 0));
  return { name: "skills", ok: bad.length === 0, detail: bad.length ? `${bad.map((f2) => f2.file).join(", ")} missing or without the ${s.prefixes.join(" / ") || "plain"} tool prefix` : void 0 };
}
var CODEX_CONFIG_FILE2 = "config.toml";
var EXT_ENABLED_USER = "Enabled (User):";
var EXT_ENABLED_WORKSPACE = "Enabled (Workspace):";
var EXT_TRUE = "true";
function zcodeInstall(home, plugin) {
  const file = path15.join(home, ...AGENT_HOME_DIR.zcode, "cli", HOST_PLUGINS_DIR_NAME, INSTALLED_PLUGINS_FILE);
  let doc;
  try {
    doc = JSON.parse(readOr(file) ?? "");
  } catch {
    return void 0;
  }
  const mine = isObj5(doc) && Array.isArray(doc.plugins) ? doc.plugins.find((p2) => isObj5(p2) && p2.id === plugin && typeof p2.installPath === "string" && path15.isAbsolute(p2.installPath) && typeof p2.marketplace === "string") : void 0;
  return isObj5(mine) ? { file, live: existsSync19(mine.installPath) } : void 0;
}
function codexJsonState(n3, text2) {
  let doc;
  try {
    doc = JSON.parse(text2);
  } catch {
    return void 0;
  }
  const list3 = isObj5(doc) && Array.isArray(doc.installed) ? doc.installed : [];
  const mine = list3.find((p2) => isObj5(p2) && p2.pluginId === n3.plugin);
  if (!isObj5(mine)) return void 0;
  return mine.enabled === true ? "enabled" : "disabled";
}
function extensionState(n3, text2) {
  let mine = false;
  let state;
  let workspaceOff = false;
  let workspaceOn = false;
  for (const raw of text2.split("\n")) {
    const line = raw.trimEnd();
    if (line.length && !line.startsWith(" ")) {
      mine = line.split(" ")[1] === n3.plugin;
      continue;
    }
    const t2 = line.trim();
    if (!mine) continue;
    if (t2.startsWith(EXT_ENABLED_USER)) state = t2.slice(EXT_ENABLED_USER.length).trim() === EXT_TRUE ? "enabled" : "disabled";
    if (t2.startsWith(EXT_ENABLED_WORKSPACE)) {
      workspaceOff = t2.slice(EXT_ENABLED_WORKSPACE.length).trim() !== EXT_TRUE;
      workspaceOn = !workspaceOff;
    }
  }
  if (state === "disabled" && workspaceOn) state = "enabled";
  return { state, workspaceOff };
}
function jsonState(n3, text2) {
  const none = { state: void 0, workspaceOff: false };
  let doc;
  try {
    doc = JSON.parse(text2);
  } catch {
    return none;
  }
  const mine = Array.isArray(doc) ? doc.find((p2) => isObj5(p2) && p2.id === n3.plugin) : void 0;
  if (!isObj5(mine)) return none;
  if (mine.enabled !== true) return { state: "disabled", workspaceOff: false };
  const hooks = Array.isArray(mine.hookDetails) ? mine.hookDetails : [];
  const own2 = `${AGENT_FLAG} ${n3.bin}`;
  const update = `${n3.bin} plugins update ${n3.plugin}`;
  const hookGate = hooks.some((h) => isObj5(h) && typeof h.command === "string" && h.command.includes(own2)) ? void 0 : { detail: `the installed ${n3.plugin} runs no ${own2} hook; run: ${update}`, fix: update };
  return { state: "enabled", workspaceOff: false, hookGate };
}
function unlistedExtension(n3, env, home, out2, status) {
  if (n3.bin !== "gemini") return void 0;
  const dir = path15.join(geminiDirOf(env, home), "extensions", n3.plugin);
  if (!existsSync19(path15.join(dir, "gemini-extension.json"))) return void 0;
  const cmd = [n3.bin, ...n3.args].join(" ");
  const first = out2.split("\n").map((l2) => l2.trim()).find((l2) => l2.length)?.slice(0, 300) ?? `exit ${status}`;
  return { dir, note: `context-mode is installed in ${dir}, and ${cmd} answered "${first}" in place of the extension list; run ${cmd} in a terminal and fix that answer (gemini auth)` };
}
var EXT_ENABLEMENT_FILE = "extension-enablement.json";
function slashDir(p2) {
  let r2 = p2.split("\\").join("/");
  if (!r2.startsWith("/")) r2 = `/${r2}`;
  return r2.endsWith("/") ? r2 : `${r2}/`;
}
function geminiEnablement(n3, env, home, cwd) {
  const file = path15.join(geminiDirOf(env, home), "extensions", EXT_ENABLEMENT_FILE);
  const text2 = readOr(file);
  if (text2 === void 0) return { file, on: true };
  let doc;
  try {
    doc = JSON.parse(text2);
  } catch {
    return { file, on: false, bad: true };
  }
  const mine = isObj5(doc) ? doc[n3.plugin] : void 0;
  const rules = isObj5(mine) && Array.isArray(mine.overrides) ? mine.overrides : [];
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
function diskHookCheck(row, n3, dir) {
  const name = "hook-registered";
  const file = path15.join(dir, n3.hooksVia);
  const text2 = readOr(file);
  if (text2 === void 0) return { name, ok: false, detail: `${file} is missing; run: ${NATIVE_INSTALL[row.id]?.[0]}` };
  let doc;
  try {
    doc = JSON.parse(text2);
  } catch {
    return { name, ok: false, detail: `${file} is not valid JSON; run: ${NATIVE_INSTALL[row.id]?.[0]}` };
  }
  return holdsOwn(doc, row.id) ? { name, ok: true } : { name, ok: false, detail: `${file} holds no ${AGENT_FLAG} ${row.id} hook; run: ${NATIVE_INSTALL[row.id]?.[0]}` };
}
var EXT_BUNDLE_DIR = ["plugins", "claude-code"];
function diskRow(row, n3, dir) {
  const bundle = (f2) => path15.join(dir, ...EXT_BUNDLE_DIR, f2);
  return {
    ...nativeRow(row, n3),
    listCommand: void 0,
    serverCommand: [row.serverCommand[0], bundle(SERVER_BUNDLE), AGENT_FLAG, row.id],
    hookRunCommand: [row.hookRunCommand[0], bundle(HOOK_BUNDLE), AGENT_FLAG, row.id],
    ...row.hookCommand ? { hookCommand: [row.hookRunCommand[0], bundle(HOOK_BUNDLE), AGENT_FLAG, row.id] } : {}
  };
}
function nativeState(row, env, home, pkgDir) {
  const none = { state: void 0, workspaceOff: false };
  const n3 = row.nativePlugin;
  if (!n3 || !hostBin(n3.bin, env).file) return none;
  const r2 = runBin(n3.bin, n3.args, env);
  const why = r2.error?.code ?? r2.signal;
  if (why && `${r2.stdout}`.includes(n3.plugin)) {
    const cmd = [n3.bin, ...n3.args].join(" ");
    return { ...none, stopped: `${cmd} stopped before it finished (${why}); it names ${n3.plugin}, run ${cmd} in a terminal` };
  }
  if (r2.error?.code === "ETIMEDOUT") {
    const rec = n3.format === "extension" ? extensionRecord(row.id, env, home) : void 0;
    if (rec && (!existsSync19(rec.dir) || linksHere(rec, pkgDir))) return none;
    const late = `${[n3.bin, ...n3.args].join(" ")} did not answer in ${VERIFY_TIMEOUT_MS / 1e3} s (${r2.signal ?? "timeout"})`;
    if (n3.format === "json") {
      const z = zcodeInstall(home, n3.plugin);
      if (z === void 0) return none;
      if (z.live) return { state: "enabled", workspaceOff: false, listed: { name: "list", ok: true, warn: true, detail: `${late}; context-mode checked the ${n3.plugin} entry in ${z.file} on disk` } };
    }
    if (rec && n3.bin === "gemini" && existsSync19(path15.join(rec.dir, "gemini-extension.json"))) {
      return geminiOnDisk(n3, env, home, { dir: rec.dir, note: `${late}; context-mode is installed in ${rec.dir}` });
    }
    return { ...none, stopped: `${late}; run it in a terminal` };
  }
  if (n3.format === "extension") {
    const out2 = `${r2.stdout}${r2.stderr}`;
    const st = r2.status === 0 ? extensionState(n3, out2) : none;
    if (st.state !== void 0) return st;
    const unlisted = unlistedExtension(n3, env, home, out2, r2.status);
    return unlisted ? geminiOnDisk(n3, env, home, unlisted) : st;
  }
  if (r2.status !== 0) return none;
  if (n3.format === "json") return jsonState(n3, `${r2.stdout}`);
  return { state: codexJsonState(n3, `${r2.stdout}`), workspaceOff: false };
}
function geminiOnDisk(n3, env, home, disk) {
  const en = geminiEnablement(n3, env, home, process.cwd());
  if (en.bad) return { state: void 0, workspaceOff: false, stopped: `${en.file} is not valid JSON, so gemini cannot read which projects enable context-mode; fix that file. ${disk.note}` };
  return { state: en.on ? "enabled" : "disabled", workspaceOff: false, disk: { ...disk, enablement: en.file } };
}
function nativeRow(row, n3) {
  return {
    ...row,
    config: void 0,
    cli: void 0,
    copy: void 0,
    hookFiles: [],
    listCommand: { bin: n3.bin, args: n3.args },
    hookInstall: { kind: "package", via: n3.hooksVia },
    skillInstall: { kind: "package", via: n3.skillsVia }
  };
}
async function nativeResult(row, ctx, apply2) {
  const n3 = row.nativePlugin;
  const { state, workspaceOff, hookGate, stopped, disk, listed } = nativeState(row, ctx.env, ctx.home, ctx.pkgDir);
  const bin = n3 ? hostBin(n3.bin, ctx.env).file : void 0;
  if (stopped) return { id: row.id, status: "FAIL", v1: [], changes: [], checks: [], bin, reason: stopped };
  if (n3?.format === "codex-json" && !bin && codexPluginHomeOf(ctx.pkgDir) !== null) return codexCacheResult(row, ctx, apply2);
  if (!n3 || state === void 0) return void 0;
  if (state === "disabled") {
    if (!n3.enable) return void 0;
    if (disk) return {
      id: row.id,
      status: "FAIL",
      v1: [],
      changes: [],
      checks: [],
      bin,
      reason: `context-mode is installed in ${disk.dir} but disabled for ${process.cwd()} in ${disk.enablement}, run ${n3.bin} ${n3.enable.join(" ")}`
    };
    return {
      id: row.id,
      status: "FAIL",
      v1: [],
      changes: [],
      checks: [],
      bin,
      reason: `context-mode is installed but disabled in ${n3.bin}, run ${n3.bin} ${n3.enable.join(" ")}`
    };
  }
  const res = { id: row.id, status: "PASS", v1: [], changes: [], checks: [], bin };
  let hooks = n3.hookTrust ? await listPluginHooks(ctx.env, n3.plugin, ctx.home) : void 0;
  if (apply2 && hooks?.some((h) => !h.trusted)) {
    try {
      const done = trustPluginHooks(row, ctx, apply2, hooks);
      res.changes.push(...done);
      if (done.length && !apply2.dryRun) hooks = await listPluginHooks(ctx.env, n3.plugin, ctx.home);
    } catch (e) {
      apply2.run.rollback(row.id, ctx.env);
      return { ...res, status: "FAIL", reason: e.message, rolledBack: true };
    }
  }
  if (disk) {
    res.checks = (await verifyRow(diskRow(row, n3, disk.dir), { ...ctx, pkgDir: disk.dir })).map((c3) => c3.name === "hook-registered" ? diskHookCheck(row, n3, disk.dir) : c3);
    res.checks.push({ name: "list", ok: true, warn: true, detail: `${disk.note}; doctor checked the extension files on disk` });
  } else res.checks = await verifyRow(nativeRow(row, n3), ctx, listed && (() => ({ check: listed, status: void 0 })));
  if (n3.hookTrust) res.checks = withHookTrust(res.checks, hooks, !!apply2?.dryRun);
  const gate = n3.format === "extension" ? extensionGate(n3, ctx, workspaceOff) : void 0;
  res.checks = withHookGate(res.checks, gate);
  if (n3.format === "json") res.checks = withHookGate(res.checks, hookGate);
  const bad = res.checks.filter((c3) => !c3.ok);
  if (bad.length) {
    res.status = "FAIL";
    res.reason = bad.map((c3) => `${c3.name}: ${c3.detail}`).join("; ");
    const fix = gateFixOf(bad);
    if (fix) res.fix = fix;
    if (apply2 && !apply2.dryRun && res.changes.length) {
      apply2.run.rollback(row.id, ctx.env);
      res.rolledBack = true;
    }
  }
  return res;
}
function codexCacheEdits(row, found) {
  const edits = [];
  const c3 = row.config;
  const text2 = c3 ? readOr(c3.file) : void 0;
  if (c3 && text2 !== void 0) {
    let cur;
    try {
      cur = hostConfigValueAt(parseHostConfig(row.id, c3.file, text2, c3.format), c3.key);
    } catch (e) {
      throw new Error(parseFail(row, c3.file, e));
    }
    if (cur !== void 0) {
      const res = editHostConfigText(row.id, c3.file, text2, c3.format, [[c3.key, void 0]]);
      const run = isObj5(cur) ? [cur.command, ...Array.isArray(cur.args) ? cur.args : []].filter((x2) => typeof x2 === "string").join(" ") : "";
      found.push(`${c3.file}: [${c3.key.join(".")}] runs ${run}`);
      if (res.edits.length) edits.push({ file: c3.file, before: text2, after: res.text, changes: res.edits.map((e) => ({ file: c3.file, ...e })), format: c3.format });
    }
  }
  const h = row.hookInstall;
  if (h.kind === "file") planJsonKeys(row, edits, h.file, "json", (doc) => {
    if (!isObj5(doc.hooks)) return [];
    const own2 = (x2) => {
      const hit = isObj5(x2) && isOwnHookCommand(x2.command, row.id);
      if (hit) found.push(`${h.file}: ${String(x2.command)}`);
      return hit;
    };
    const hooks = {};
    for (const [ev, groups] of Object.entries(doc.hooks)) {
      if (!Array.isArray(groups)) {
        hooks[ev] = groups;
        continue;
      }
      const kept = groups.flatMap((g2) => {
        if (own2(g2)) return [];
        if (!isObj5(g2) || !Array.isArray(g2.hooks) || !g2.hooks.length) return [g2];
        const inner = g2.hooks.filter((x2) => !own2(x2));
        return inner.length ? [{ ...g2, hooks: inner }] : [];
      });
      if (kept.length || !groups.length) hooks[ev] = kept;
    }
    return [[["hooks"], hooks]];
  });
  return edits;
}
async function codexCacheResult(row, ctx, apply2) {
  const res = { id: row.id, status: "PASS", v1: [], changes: [], checks: [] };
  const found = [];
  let edits;
  try {
    edits = codexCacheEdits(row, found);
  } catch (e) {
    return { ...res, status: "FAIL", reason: e.message };
  }
  res.changes = edits.flatMap((e) => e.changes);
  const plugin = `the codex plugin in ${codexPluginHomeOf(ctx.pkgDir)} runs the MCP server and the hooks`;
  if (!apply2 && found.length) {
    res.checks = found.map((f2) => ({ name: "pinned-entry", ok: false, detail: `${f2}; ${plugin}, this entry runs a second copy and its path goes away on a plugin update; run: context-mode setup` }));
    return { ...res, status: "FAIL", reason: res.checks.map((c3) => `${c3.name}: ${c3.detail}`).join("; ") };
  }
  if (apply2 && !apply2.dryRun) {
    try {
      for (const e of edits) {
        assertWritable(row, e.file);
        const raw = readRaw(e.file);
        apply2.run.write(row.id, e.file, raw, raw === void 0 ? e.after : withLayout(e.after, hostLayout(raw)), e);
      }
    } catch (e) {
      apply2.run.rollback(row.id, ctx.env);
      return { ...res, status: "FAIL", reason: e.message, rolledBack: true };
    }
  }
  res.checks = [{ name: "hook-registered", ok: true, warn: true, detail: `${plugin}; codex is not on PATH, so check them with: codex plugin list` }];
  return res;
}
function trustPluginHooks(row, ctx, apply2, hooks) {
  const file = path15.join(codexDirOf(ctx.env, ctx.home), CODEX_CONFIG_FILE2);
  const text2 = readOr(file);
  let edit;
  try {
    edit = editHostConfigText(row.id, file, text2 ?? "", "toml", pluginTrustEntries(hooks, text2 ? parseHostConfig(row.id, file, text2, "toml") : void 0));
  } catch (e) {
    if (e instanceof CtxError) throw new Error(parseFail(row, file, e));
    throw e;
  }
  if (!edit.edits.length) return [];
  if (!apply2.dryRun) {
    assertWritable(row, file);
    const raw = readRaw(file);
    apply2.run.write(row.id, file, raw, raw === void 0 ? edit.text : withLayout(edit.text, hostLayout(raw)), { format: "toml", changes: edit.edits });
  }
  return edit.edits.map((e) => ({ file, ...e }));
}
function extensionGate(n3, ctx, workspaceOff) {
  if (n3.bin === "qwen") {
    const enable = n3.enable && `${n3.bin} ${n3.enable.join(" ")}`;
    if (workspaceOff && enable) return { detail: `qwen runs no hook: context-mode is disabled for this workspace; run ${enable}`, fix: enable };
    return qwenHooksGate(ctx.env, ctx.home, ctx.cwd ?? process.cwd(), hostPkgVersion(hostBin(n3.bin, ctx.env).file, QWEN_PKG));
  }
  return geminiGate(n3, ctx, workspaceOff);
}
function geminiGate(n3, ctx, workspaceOff) {
  if (n3.bin !== "gemini") return void 0;
  const file = hostBin(n3.bin, ctx.env).file;
  const version = hostPkgVersion(file, GEMINI_PKG);
  const update = HOST_UPDATE[n3.bin];
  if (version !== void 0 && update && !geminiLoadsExtensionHooks(version)) {
    const fix = hostUpdateFix(update, file);
    return { detail: `gemini ${version} runs extension hooks from ${GEMINI_HOOKS_FROM} on: run ${fix} (gemini ${version} at ${file})`, fix };
  }
  if (workspaceOff && n3.enable) {
    const fix = `${n3.bin} ${n3.enable.join(" ")} --scope workspace`;
    return { detail: `gemini lists context-mode disabled for this workspace, so it runs no hook; run ${fix}`, fix };
  }
  return geminiSettingsGate(ctx.env, ctx.home, process.cwd(), version);
}
function withHookGate(checks, gate) {
  if (gate === void 0) return checks;
  const { detail, fix } = gate;
  return checks.map((c3) => c3.name === "hook-registered" ? { name: c3.name, ok: false, detail, ...fix ? { fix } : {} } : c3);
}
function gateFixOf(bad) {
  return bad.length === 1 ? bad[0].fix : void 0;
}
var UNTRUSTED_FIX = CODEX_UNTRUSTED_FIX;
function withHookTrust(checks, hooks, dryRun) {
  if (hooks === void 0) return [...checks, { name: "hook-trust", ok: true, warn: true, detail: "codex did not report hook trust (codex app-server hooks/list)" }];
  const detail = untrustedPluginHooksDetail(hooks);
  if (detail === void 0 || dryRun) return checks;
  return checks.map((c3) => c3.name === "hook-registered" ? { name: c3.name, ok: false, detail } : c3);
}
async function copilotEnabledCheck(row, ctx) {
  const name = "hook-enabled";
  const h = row.hookInstall;
  const settings2 = row.copilotSettings;
  if (h.kind !== "file" || !settings2) return { name, ok: true };
  const hooks = await listCopilotHooks(ctx.env, h.file, ctx.home);
  if (hooks === void 0) return { name, ok: true, warn: true, detail: "copilot did not report hook state (copilot --server --stdio hooks.discover)" };
  if (!hooks.length) return { name, ok: false, detail: `copilot lists no context-mode hook from ${h.file}; ${UNTRUSTED_FIX}` };
  const bad = hooks.filter((x2) => !x2.enabled);
  if (!bad.length) return { name, ok: true };
  let doc;
  try {
    const t2 = readOr(settings2);
    doc = t2 === void 0 ? {} : parseHostConfig(row.id, settings2, t2, "jsonc");
  } catch {
    doc = {};
  }
  if (isObjSetup(doc) && doc.disableAllHooks === true) return { name, ok: false, detail: `${settings2} sets disableAllHooks, so copilot runs no hook; set it to false` };
  if (bad.every((x2) => x2.disableKey !== void 0)) return { name, ok: false, detail: `${bad.length} of ${hooks.length} context-mode hooks disabled in ${settings2} disabledHooks, so they do not run; ${UNTRUSTED_FIX}` };
  return { name, ok: false, detail: `copilot lists ${bad.length} of ${hooks.length} context-mode hooks disabled by a policy, so they do not run` };
}
async function enableCopilotHooks(row, ctx, run) {
  const h = row.hookInstall;
  const settings2 = row.copilotSettings;
  if (h.kind !== "file" || !settings2) return [];
  const listed = await listCopilotHooks(ctx.env, h.file, ctx.home);
  const keys = (listed ?? []).flatMap((x2) => !x2.enabled && x2.disableKey !== void 0 ? [x2.disableKey] : []);
  if (!keys.length) return [];
  const text2 = readOr(settings2);
  let doc = {};
  if (text2 !== void 0 && text2.trim() !== "") {
    try {
      doc = parseHostConfig(row.id, settings2, text2, "jsonc");
    } catch (e) {
      throw new Error(parseFail(row, settings2, e));
    }
  }
  if (!isObjSetup(doc)) throw new Error(parseFail(row, settings2));
  const cur = Array.isArray(doc.disabledHooks) ? doc.disabledHooks : [];
  const next = cur.filter((k) => !keys.includes(k));
  if (next.length === cur.length) return [];
  let edit;
  try {
    edit = editHostConfigText(row.id, settings2, text2 ?? "", "jsonc", [[["disabledHooks"], next]]);
  } catch (e) {
    if (e instanceof CtxError) throw new Error(parseFail(row, settings2, e));
    throw e;
  }
  assertWritable(row, settings2);
  makeCopilotDirs([settings2], ctx);
  const raw = readRaw(settings2);
  run.write(row.id, settings2, raw, raw === void 0 ? edit.text : withLayout(edit.text, hostLayout(raw)), { format: "jsonc", changes: edit.edits });
  return edit.edits.map((e) => ({ file: settings2, ...e }));
}
var isObjSetup = (v) => typeof v === "object" && v !== null && !Array.isArray(v);
function listOnce(row, ctx) {
  let ls;
  return () => ls ??= listState(row, ctx);
}
async function verifyRow(row, ctx, list3 = () => listState(row, ctx)) {
  const env = ctx.env;
  const checks = [parseCheck(row)];
  const ls = list3();
  const l2 = ls.check;
  if (l2) checks.push(l2);
  const cp = copyCheck(row, ctx.pkgDir);
  if (cp) checks.push(cp);
  checks.push(await mcpCheck(row.serverCommand, env));
  if (row.hookCommand) checks.push(hookCheck(row, env));
  checks.push(ls.noList ? linkedExtension(row, ctx) : hookRegisteredCheck(row, env, l2));
  const en = hookEnabledCheck(row, ls.status);
  if (en) checks.push(en);
  if (row.copilotSettings) checks.push(await copilotEnabledCheck(row, ctx));
  checks.push(hookRunsCheck(row, env), hookSeenCheck(row, dataRootOf(env, ctx.home)), skillsCheck(row, ctx.pkgDir));
  if (row.id === "pi") return withHookGate(checks, piSettingsGate(env, ctx.home, ctx.pkgDir, process.cwd()));
  if (row.id === "vscode") return withHookGate(checks, vscodeSettingsGate(env, ctx.home, process.cwd()));
  return row.id === "zcode" ? withHookGate(checks, zcodeConfigGate(ctx.home)) : checks;
}
var Run = class {
  manifest;
  root;
  runId;
  constructor(root, runId) {
    this.root = root;
    this.runId = runId;
  }
  get dir() {
    return path15.join(this.root, BACKUP_DIR, this.runId);
  }
  save() {
    if (this.manifest) atomicWrite(path15.join(this.dir, MANIFEST2), JSON.stringify(this.manifest, null, 2));
  }
  record(e, bytes) {
    if (!this.manifest) this.manifest = { runId: this.runId, path: this.dir, entries: [] };
    if (bytes !== void 0) {
      const rel = path15.join(FILES, String(this.manifest.entries.length));
      atomicWrite(path15.join(this.dir, rel), bytes);
      e.backup = rel;
    }
    this.manifest.entries.push(e);
    this.save();
  }
  /** Back up `raw`, then write `text`. For a key editor edit (`format` set) the entry also keeps a digest of `text` and the
   *  keys it set: --remove then tells a file nobody changed since setup from one the host or the user edited (D-OC2-REMOVE-1). */
  write(agent, file, raw, text2, edit) {
    const keys = edit.format === void 0 ? void 0 : (edit.keys ?? edit.changes).map((c3) => ({ path: String(c3.path), before: c3.before, after: c3.after }));
    this.record({ agent, file, existed: raw !== void 0, ...keys ? { wrote: digest(text2), format: edit.format, keys } : {} }, raw);
    atomicWrite(file, text2);
  }
  /** Returns the host undo commands that did not finish (#1476 D-1476-PI-UNDO-1). */
  rollback(agent, env) {
    if (!this.manifest) return [];
    const left = undo(this.dir, this.manifest.entries.filter((e) => e.agent === agent), env);
    this.manifest.entries = this.manifest.entries.filter((e) => e.agent !== agent);
    this.save();
    return left;
  }
};
function undo(dir, entries, env, kept = []) {
  const left = [];
  for (const e of [...entries].reverse()) {
    if (e.undo) {
      const r2 = runBin(e.undo.bin, e.undo.args, env, void 0, INSTALL_TIMEOUT_MS);
      if (r2.error || r2.status !== 0) left.push([e.undo.bin, ...e.undo.args].join(" "));
      continue;
    }
    if (!e.file) continue;
    const base = e.existed && e.backup ? readFileSync17(path15.join(dir, e.backup), "utf8") : void 0;
    const now = e.keys !== void 0 ? readRaw(e.file) : void 0;
    if (now !== void 0 && digest(now) !== e.wrote) {
      undoKeys(e, now, base, kept);
      continue;
    }
    if (base !== void 0) atomicWrite(e.file, base);
    else unlinkWithRetry(e.file);
  }
  return left;
}
var digest = (text2) => createHash3("sha256").update(text2).digest("hex");
function undoKeys(e, now, base, kept) {
  const file = e.file, format = e.format, text2 = hostText(now);
  const stays = [];
  let res;
  try {
    const doc = parseHostConfig(e.agent, file, text2, format);
    const was = base === void 0 ? {} : parseHostConfig(e.agent, file, hostText(base), format);
    res = editHostConfigText(e.agent, file, text2, format, keyUndos(doc, was, e.keys, stays));
    if (base === void 0 && isEmptyDoc(parseHostConfig(e.agent, file, res.text, format))) {
      unlinkWithRetry(file);
      return;
    }
  } catch {
    stays.splice(0, stays.length, ...e.keys.map((k) => k.path));
    return void kept.push(...stays.map((key) => keptKey(e.agent, file, key)));
  }
  kept.push(...stays.map((key) => keptKey(e.agent, file, key)));
  if (!res.edits.length) return;
  const extra = format === "toml" ? endNewlines(res.text) - Math.max(1, endNewlines(hostText(base ?? ""))) : 0;
  atomicWrite(file, withLayout(extra > 0 ? res.text.slice(0, -extra) : res.text, hostLayout(now)));
}
function endNewlines(text2) {
  let n3 = 0;
  while (n3 < text2.length && text2[text2.length - 1 - n3] === "\n") n3 += 1;
  return n3;
}
var isEmptyDoc = (v) => isObj5(v) && Object.keys(v).length === 0;
function undoValue(cur, k, stays = []) {
  if (same(cur, k.after)) return k.before;
  if (isObj5(cur) && isObj5(k.after) && isObj5(k.before)) {
    const out2 = { ...cur };
    for (const [m2, after] of Object.entries(k.after)) {
      if (same(k.before[m2], after) || !(m2 in out2)) continue;
      const next = undoValue(out2[m2], { path: k.path + "." + m2, before: k.before[m2], after }, stays);
      if (next === void 0) delete out2[m2];
      else out2[m2] = next;
    }
    return out2;
  }
  if (!Array.isArray(cur) || !Array.isArray(k.after)) {
    if (!same(cur, k.before)) stays.push(k.path);
    return cur;
  }
  const had = Array.isArray(k.before) ? k.before : [];
  const added = k.after.filter((x2) => !had.some((b2) => same(b2, x2)));
  const keep = cur.filter((x2) => !added.some((a2) => same(a2, x2)));
  return keep.length === 0 && k.before === void 0 ? void 0 : keep;
}
function keyUndos(doc, was, keys, stays = []) {
  const out2 = [];
  const after = structuredClone(doc);
  const walk2 = (node, at) => {
    if (!isObj5(node)) return;
    for (const [k, v] of Object.entries(node)) {
      const key = [...at, k], joined = key.join(".");
      const own2 = keys.find((x2) => x2.path === joined);
      if (own2 === void 0) {
        if (keys.some((x2) => x2.path.startsWith(joined + "."))) walk2(v, key);
        continue;
      }
      const next = undoValue(v, own2, stays);
      if (same(next, v)) continue;
      out2.push([key, next]);
      setAt(after, key, next);
    }
  };
  walk2(doc, []);
  for (const [key, next] of [...out2]) {
    if (next !== void 0) continue;
    for (let n3 = key.length - 1; n3 > 0; n3--) {
      const parent = key.slice(0, n3);
      if (!isEmptyDoc(valueAt(after, parent)) || valueAt(was, parent) !== void 0) break;
      out2.push([parent, void 0]);
      setAt(after, parent, void 0);
    }
  }
  return out2;
}
function valueAt(doc, key) {
  let cur = doc;
  for (const k of key) {
    if (!isObj5(cur)) return void 0;
    cur = cur[k];
  }
  return cur;
}
function setAt(doc, key, value) {
  const parent = valueAt(doc, key.slice(0, -1));
  if (!isObj5(parent)) return;
  if (value === void 0) delete parent[key[key.length - 1]];
  else parent[key[key.length - 1]] = value;
}
function copilotDirs(ctx) {
  const own2 = copilotDirOf(ctx.env, ctx.home);
  const home = path15.join(ctx.home, ".copilot");
  return own2 === home ? [own2] : [own2, home];
}
function makeCopilotDirs(files, ctx) {
  for (const dir of copilotDirs(ctx)) {
    if (!existsSync19(dir) && files.some((f2) => f2.startsWith(dir + path15.sep))) mkdirSync5(dir, { recursive: true, mode: 448 });
  }
}
function openCopilotDir(row, ctx) {
  if (row.id !== "copilot-cli" || process.platform === "win32") return void 0;
  const dir = copilotDirOf(ctx.env, ctx.home);
  let mode;
  try {
    mode = statSync5(dir).mode;
  } catch {
    return void 0;
  }
  return (mode & 18) !== 0 ? dir : void 0;
}
var LOCK_STALE_MS = 45 * 6e4;
var LOCK_HELD = "setup lock held";
var LOCK_WRITE_MS = 1e4;
var LOCK_ASIDE_SUFFIX = ".stale";
function lockText(runId) {
  return JSON.stringify({ pid: process.pid, runId, startedAt: Date.now() });
}
function takeLock(root, runId, again) {
  const file = path15.join(root, LOCK_FILE);
  mkdirSync5(root, { recursive: true });
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      writeFileSync3(file, lockText(runId), { flag: "wx" });
      return void 0;
    } catch (e) {
      if (e.code !== "EEXIST") throw e;
      let text2;
      try {
        text2 = readFileSync17(file, "utf8");
      } catch {
        continue;
      }
      let pid = 0;
      let holder = "?";
      let startedAt = 0;
      let parsed = false;
      try {
        const l2 = JSON.parse(text2);
        pid = Number(l2.pid);
        holder = String(l2.runId ?? "?");
        startedAt = typeof l2.startedAt === "number" ? l2.startedAt : statSync5(file).mtimeMs;
        parsed = true;
      } catch {
        try {
          startedAt = statSync5(file).mtimeMs;
        } catch {
          continue;
        }
      }
      const age = Date.now() - startedAt;
      const held = parsed ? pid && age < LOCK_STALE_MS && pidAlive(pid) : age < LOCK_WRITE_MS;
      if (held) {
        return `${LOCK_HELD}: ${file} belongs to pid ${pid || "?"} (run ${holder}, started ${Math.max(0, Math.round(age / 1e3))} s ago). Fix: wait for that run to end, then run ${again}`;
      }
      dropStale(file, text2);
    }
  }
  return `setup lock ${file} could not be taken`;
}
function dropStale(file, seen) {
  const aside = file + "." + String(process.pid) + LOCK_ASIDE_SUFFIX;
  try {
    renameWithRetry(file, aside);
  } catch {
    return;
  }
  let now;
  try {
    now = readFileSync17(aside, "utf8");
  } catch {
  }
  if (now !== seen) {
    try {
      linkSync2(aside, file);
    } catch {
      if (!existsSync19(file)) renameWithRetry(aside, file);
    }
  }
  rmSync2(aside, { force: true });
}
function dropLock(root, runId) {
  const file = path15.join(root, LOCK_FILE);
  try {
    const l2 = JSON.parse(readFileSync17(file, "utf8"));
    if (l2.pid === process.pid && l2.runId === runId) rmSync2(file, { force: true });
  } catch {
  }
}
function agentHomeDir(id, ctx) {
  if (id === "claude-code") return claudeDirOf(ctx.env, ctx.home);
  if (id === "copilot-cli") return copilotDirOf(ctx.env, ctx.home);
  if (id === "kiro") return kiroDirOf(ctx.env, ctx.home);
  if (id === "opencode") return opencodeDirOf(ctx.env, ctx.home);
  if (id === "gemini") return geminiDirOf(ctx.env, ctx.home);
  return path15.join(ctx.home, ...AGENT_HOME_DIR[id]);
}
function detectAgents(reg, ctx) {
  return reg.filter((r2) => existsSync19(agentHomeDir(r2.id, ctx)) || r2.listCommand && which(r2.listCommand.bin, ctx.env)).map((r2) => r2.id);
}
async function runSetup(opts) {
  const ctx = { home: opts.home, pkgDir: opts.pkgDir, env: opts.env, cwd: opts.cwd };
  const runId = opts.runId ?? (/* @__PURE__ */ new Date()).toISOString().split(":").join("-").split(".").join("-");
  const reg = buildRegistry(ctx);
  const nodeVersion = opts.nodeVersion ?? process.version;
  if (nodeTooOld(nodeVersion)) return { exitCode: 1, agents: [], error: formatError("NODE_TOO_OLD", { v: nodeVersion, file: process.execPath }) };
  for (const f2 of ["server.mjs", "hook.mjs"]) {
    if (!existsSync19(path15.join(ctx.pkgDir, f2))) return { exitCode: 1, agents: [], error: `preflight: ${path15.join(ctx.pkgDir, f2)} is missing` };
  }
  const ids = opts.agents ?? detectAgents(reg, ctx);
  const root = dataRootOf(ctx.env, ctx.home);
  if (!opts.dryRun) {
    const held = takeLock(root, runId, "context-mode setup again");
    if (held) return { exitCode: 1, agents: [], error: held };
  }
  const run = new Run(root, runId);
  const agents = [];
  let current;
  const onAbort = () => {
    if (current !== void 0 && !opts.dryRun) run.rollback(current, ctx.env);
    if (!opts.dryRun) dropLock(root, runId);
  };
  opts.signal?.addEventListener("abort", onAbort, { once: true });
  try {
    for (const id of ids) {
      const row = reg.find((r2) => r2.id === id);
      if (!row) {
        agents.push({ id, status: "FAIL", reason: `unknown agent ${id}`, v1: [], changes: [], checks: [] });
        continue;
      }
      current = id;
      opts.onAgent?.(id, "start");
      const res = await nativeResult(row, ctx, { run, dryRun: !!opts.dryRun }) ?? await setupRow(row, ctx, run, !!opts.dryRun);
      current = void 0;
      agents.push(res);
      opts.onAgent?.(id, "done", res);
    }
  } finally {
    opts.signal?.removeEventListener("abort", onAbort);
    if (!opts.dryRun) dropLock(root, runId);
  }
  return { exitCode: agents.some((a2) => a2.status === "FAIL") ? 1 : 0, agents, backupDir: run.manifest ? run.dir : void 0 };
}
async function setupRow(row, ctx, run, dryRun, list3 = () => listState(row, ctx)) {
  const res = { id: row.id, status: "PASS", v1: [], changes: [], checks: [] };
  const needsBin = !row.config && row.cli;
  if (needsBin) {
    const hb = hostBin(row.cli.bin, ctx.env);
    if (!hb.file && hb.shims.length) return { ...res, status: "FAIL", reason: `no real ${row.cli.bin} binary on PATH; found only shim script(s): ${hb.shims.join(", ")}` };
    if (!hb.file) return { ...res, status: "SKIPPED", reason: `${row.cli.bin} not on PATH` };
    res.bin = hb.file;
  }
  if (!row.config && !row.cli) return { ...res, status: "SKIPPED", reason: `${row.id}: no setup path in the registry` };
  const open = openCopilotDir(row, ctx);
  if (open) return { ...res, status: "FAIL", reason: `${open} is writable by group or others; Copilot CLI keeps its storage dir private`, fix: `chmod go-w ${open}` };
  let plan;
  const readsList = needsBin || dryRun && (row.listCommand?.reader === "codex-mcp-get" || row.id === "opencode");
  let down;
  let gateFix;
  const verifyList = () => {
    const s = listState(row, ctx);
    down = s.broken;
    return s;
  };
  try {
    const ls = readsList ? list3() : { status: void 0, check: void 0, broken: void 0 };
    if (ls.broken) return { ...res, status: "SKIPPED", reason: ls.broken };
    const listed = !!needsBin && ls.check?.ok === true && (!ls.noList || linkedExtension(row, ctx).ok);
    plan = planRow(row, listed, copyCheck(row, ctx.pkgDir)?.ok === false, ctx.env, listed && ls.status === "disabled");
    if (row.id === "omp") planOmpImport(row, plan.edits, ctx);
  } catch (e) {
    return { ...res, status: "FAIL", reason: e.message };
  }
  const configEdited = (file) => plan.edits.some((e) => e.file === file && e.changes.some((c3) => !isTrust(row, c3)));
  const v1Now = () => detectV1(row.id, ctx.home, { claudeDir: claudeDirOf(ctx.env, ctx.home), codexDir: codexDirOf(ctx.env, ctx.home), geminiDir: geminiDirOf(ctx.env, ctx.home), copilotDir: copilotDirOf(ctx.env, ctx.home), kiroDir: kiroDirOf(ctx.env, ctx.home), opencodeDir: opencodeDirOf(ctx.env, ctx.home), opencodeCacheDir: opencodeCacheDirOf(ctx.env, ctx.home), piAgentDir: piAgentDirOf(ctx.env, ctx.home) }).filter((f2) => !(row.config && f2.file === row.config.file && !configEdited(f2.file)));
  res.v1 = v1Now();
  const piUpdate = piNpmUpdate(row, res.v1);
  res.changes = [...plan.edits.flatMap((e) => e.changes), ...[...plan.cli, ...plan.refresh, ...piUpdate].map((args) => ({ command: [row.cli.bin, ...args] }))];
  if (dryRun) return res;
  for (const args of piUpdate) {
    const r2 = runBin(row.cli.bin, args, ctx.env, void 0, INSTALL_TIMEOUT_MS);
    if (r2.status !== 0) return { ...res, status: "FAIL", reason: installExitLine(row.cli.bin, res.bin, args, r2, ctx.env), fix: [row.cli.bin, ...args].join(" ") };
    run.record({ agent: row.id, ran: { bin: row.cli.bin, args } });
    res.v1 = v1Now();
  }
  try {
    makeCopilotDirs(plan.edits.map((e) => e.file), ctx);
    for (const e of plan.edits) {
      assertWritable(row, e.file);
      const raw = readRaw(e.file);
      run.write(row.id, e.file, raw, e.plain || raw === void 0 ? e.after : withLayout(e.after, hostLayout(raw)), e);
    }
    for (const args of plan.cli) {
      const back = row.cli.undoOf?.(args);
      const r2 = runBin(row.cli.bin, args, ctx.env, row.cli.input ?? "", INSTALL_TIMEOUT_MS);
      if (!installExitOk(r2.status, r2.status === WIN_EXIT_CRASH && listCheck(row, ctx)?.ok === true)) {
        down = hostNeedsUpdate(row.cli.bin, args, ctx.env) ?? hostMissing(row.cli.bin, r2.status, `${r2.stderr}${r2.stdout}`, ctx.env);
        throw new Error(installExitLine(row.cli.bin, res.bin, args, r2, ctx.env));
      }
      if (back) run.record({ agent: row.id, undo: { bin: row.cli.bin, args: back } });
    }
    if (plan.cli.length) for (const args of row.cli.remove) run.record({ agent: row.id, undo: { bin: row.cli.bin, args } });
    const refreshNotes = [];
    for (const args of plan.refresh) {
      const r2 = runBin(row.cli.bin, args, ctx.env, void 0, INSTALL_TIMEOUT_MS);
      const failed = `${row.cli.bin} ${args.join(" ")} exited ${r2.status}: ${`${r2.stderr}`.trim()}`;
      if (r2.status !== 0 && !isCopyRefresh(row, args)) throw new Error(failed);
      if (r2.status !== 0) {
        refreshNotes.push(failed);
        continue;
      }
      run.record({ agent: row.id, ran: { bin: row.cli.bin, args } });
    }
    res.changes.push(...await enableCopilotHooks(row, ctx, run));
    res.checks = await verifyRow(row, ctx, verifyList);
    const gate = row.nativePlugin?.format === "extension" ? extensionGate(row.nativePlugin, ctx, false) : void 0;
    res.checks = withHookGate(res.checks, gate);
    if (plan.refresh.length) {
      const w2 = copyWarn(row, ctx.pkgDir, refreshNotes);
      if (w2) res.checks = res.checks.map((c3) => c3.name === "copy" ? w2 : c3);
    }
    const bad = res.checks.filter((c3) => !c3.ok);
    const keep = bad.length === 1 && bad[0].name === "hook-registered" ? fixLineOf(row) : void 0;
    if (keep) return { ...res, status: "FAIL", reason: `${bad[0].name}: ${bad[0].detail}`, fix: keep };
    gateFix = gateFixOf(bad);
    if (bad.length) throw new Error(bad.map((c3) => `${c3.name}: ${c3.detail}`).join("; "));
  } catch (e) {
    const fix = fixLineOf(row) ?? gateFix;
    const left = run.rollback(row.id, ctx.env);
    const broken = down ?? (row.cli ? hostBroken(row.cli.bin, e.message, ctx.env) : void 0);
    if (broken) return { ...res, status: "SKIPPED", reason: broken };
    const reason = left.length ? `${e.message}; to finish the rollback, run: ${left.join("; ")}` : e.message;
    const gone = qwenGone(row, ctx);
    if (gone) return { ...res, status: "FAIL", reason: `${reason}; ${gone.reason}`, rolledBack: true, fix: gone.fix };
    return { ...res, status: "FAIL", reason, rolledBack: true, ...fix ? { fix } : {} };
  }
  return res;
}
var V1_FORM_REASON = "old context-mode entry, run: context-mode setup";
var NOT_SET_UP_REASON = "not set up, run context-mode setup";
async function runDoctor(opts) {
  const ctx = { home: opts.home, pkgDir: opts.pkgDir, env: opts.env, cwd: opts.cwd };
  const reg = buildRegistry(ctx);
  for (const f2 of ["server.mjs", "hook.mjs"]) {
    if (!existsSync19(path15.join(ctx.pkgDir, f2))) return { exitCode: 1, agents: [], error: `preflight: ${path15.join(ctx.pkgDir, f2)} is missing` };
  }
  const ids = opts.agents ?? detectAgents(reg, ctx);
  const run = new Run(dataRootOf(ctx.env, ctx.home), "doctor");
  const agents = [];
  for (const id of ids) {
    const row = reg.find((r2) => r2.id === id);
    if (!row) {
      agents.push({ id, status: "FAIL", reason: `unknown agent ${id}`, v1: [], changes: [], checks: [] });
      continue;
    }
    opts.onAgent?.(id, "start");
    const native = await nativeResult(row, ctx);
    if (native) {
      agents.push(native);
      opts.onAgent?.(id, "done", native);
      continue;
    }
    const list3 = listOnce(row, ctx);
    const res = await setupRow(row, ctx, run, true, list3);
    const gone = row.id === "codex" ? missingPinnedChecks(row) : [];
    if (gone.length) {
      res.status = "FAIL";
      res.checks = [...gone, ...res.checks];
      res.reason = gone.map((c3) => `${c3.name}: ${c3.detail}`).join("; ");
    }
    if (res.status === "PASS") {
      const forms = res.v1.filter((f2) => !UPGRADE_REPORT_ONLY_REASONS.includes(f2.reason) && !UPGRADE_KEEP_ASIDE_REASONS.includes(f2.reason));
      const piFix = forms.length && forms.every((f2) => f2.reason === V1_REASON.piNpm) ? piNpmUpdate(row, forms)[0] : void 0;
      if (piFix) {
        res.status = "FAIL";
        res.reason = V1_REASON.piNpm;
        res.fix = [row.cli.bin, ...piFix].join(" ");
      } else if (forms.length) {
        res.status = "FAIL";
        res.reason = V1_FORM_REASON;
      } else if (res.changes.length && !onlyTrust(row, res.changes) && !hasPluginIssue(row)) {
        const gone2 = qwenGone(row, ctx);
        res.status = "FAIL";
        res.reason = gone2?.reason ?? notSetUpReason(row, res, ctx.env);
        if (gone2) res.fix = gone2.fix;
      } else {
        res.checks = await verifyRow(row, ctx, list3);
        const bad = res.checks.filter((c3) => !c3.ok);
        if (bad.length) {
          res.status = "FAIL";
          res.reason = bad.map((c3) => `${c3.name}: ${c3.detail}`).join("; ");
          const fix = fixLineOf(row) ?? gateFixOf(bad);
          if (fix) res.fix = fix;
        }
      }
    }
    agents.push(res);
    opts.onAgent?.(id, "done", res);
  }
  return { exitCode: agents.some((a2) => a2.status === "FAIL") ? 1 : 0, agents };
}
function missingPinnedChecks(row) {
  const paths = [];
  const c3 = row.config;
  const text2 = c3 ? readOr(c3.file) : void 0;
  if (c3 && text2 !== void 0) {
    let cur;
    try {
      cur = hostConfigValueAt(parseHostConfig(row.id, c3.file, text2, c3.format), c3.key);
    } catch {
      cur = void 0;
    }
    if (isObj5(cur) && Array.isArray(cur.args)) {
      for (const a2 of cur.args) if (typeof a2 === "string" && path15.basename(a2) === "server.mjs") paths.push(a2);
    }
  }
  const h = row.hookInstall;
  const hooksText = h.kind === "file" ? readOr(h.file) : void 0;
  if (hooksText !== void 0) {
    let doc;
    try {
      doc = JSON.parse(hooksText);
    } catch {
      doc = void 0;
    }
    const walk2 = (v) => {
      if (typeof v === "string") {
        if (isOwnHookCommand(v, row.id)) paths.push(hookPathOf(v));
      } else if (Array.isArray(v)) v.forEach(walk2);
      else if (isObj5(v)) Object.values(v).forEach(walk2);
    };
    if (isObj5(doc)) walk2(doc.hooks);
  }
  return [...new Set(paths)].filter((f2) => path15.isAbsolute(f2) && !existsSync19(f2)).map((f2) => ({ name: "missing-file", ok: false, detail: `${f2} does not exist (a Codex plugin update replaces its version dir); run: context-mode setup` }));
}
function hookPathOf(cmd) {
  const at = cmd.lastIndexOf(HOOK_BUNDLE);
  const end = at + HOOK_BUNDLE.length;
  const start = cmd[end] === '"' ? cmd.lastIndexOf('"', at) + 1 : cmd.lastIndexOf(" ", at) + 1;
  return cmd.slice(start, end);
}
function notSetUpReason(row, res, env) {
  const h = row.hookInstall;
  const missing = row.id === "opencode" && h.kind === "plugin-list" && res.changes.some((c3) => c3.path === h.key[0]);
  const oc2 = missing && hostBin("opencode", env).file !== void 0 && opencodeMajor("opencode", env) >= 2;
  const dead = missing ? opencodeDirPlugins(opencodePluginDirs(path15.dirname(h.file), h.worktree)).find((p2) => !p2.loads) : void 0;
  const hint = dead ? `; ${dead.file} loads context-mode once ${OPENCODE_PACKAGE_DIR_HINT} is next to it or above it` : "";
  if (oc2) return `${NOT_SET_UP_REASON}, or run: opencode plugin add context-mode${hint}`;
  if (hint) return NOT_SET_UP_REASON + hint;
  if (row.id === "gemini" && hostBin("gemini", env).file !== void 0) return `${NOT_SET_UP_REASON}, or run: ${NATIVE_INSTALL.gemini[0]}`;
  return NOT_SET_UP_REASON;
}
function hasPluginIssue(row) {
  const h = row.hookInstall;
  if (h.kind === "file") return row.id === "kiro" && kiroDisabledIssue(h) !== void 0;
  return h.kind === "plugin-list" && pluginListIssue(h) !== void 0;
}
function piNpmUpdate(row, v1) {
  return row.id === "pi" && row.cli && v1.some((f2) => f2.reason === V1_REASON.piNpm) ? [[...PI_NPM_UPDATE_ARGS]] : [];
}
function onlyTrust(row, changes) {
  return changes.every((c3) => isTrust(row, c3) || isRefresh(row, c3));
}
function isRefresh(row, c3) {
  const r2 = row.copy;
  if (r2 === void 0 || c3.command === void 0) return false;
  const cmd = c3.command.join(" ");
  return isCopyRefresh(row, c3.command.slice(1)) || cmd === [r2.bin, ...r2.enable].join(" ");
}
function isCopyRefresh(row, args) {
  const r2 = row.copy;
  const a2 = args.join(" ");
  return r2 !== void 0 && (a2 === r2.refresh.join(" ") || a2 === r2.marketplace.join(" "));
}
function isTrust(row, c3) {
  const h = row.hookInstall;
  return h.kind === "file" && h.trust !== void 0 && c3.file === h.trust && typeof c3.path === "string" && c3.path.startsWith(CODEX_TRUST_PATH);
}
function runRemove(opts) {
  const env = opts.env ?? process.env;
  const root = dataRootOf(env, opts.home);
  const base = path15.join(root, BACKUP_DIR);
  const kept = [];
  if (!existsSync19(base)) return { exitCode: 0, restored: 0, kept };
  const held = takeLock(root, "remove", "context-mode setup --remove --yes again");
  if (held) return { exitCode: 1, restored: 0, kept, error: held };
  let restored = 0;
  try {
    const runs = readdirSync8(base).map((r2) => path15.join(base, r2)).filter((d2) => existsSync19(path15.join(d2, MANIFEST2))).sort().reverse();
    for (const dir of runs) {
      const m2 = JSON.parse(readFileSync17(path15.join(dir, MANIFEST2), "utf8"));
      undo(dir, m2.entries, env, kept);
      restored += m2.entries.length;
      renameWithRetry(path15.join(dir, MANIFEST2), path15.join(dir, MANIFEST_DONE));
    }
  } finally {
    dropLock(root, "remove");
  }
  return { exitCode: 0, restored, kept };
}

// src/cli/commands.ts
var EXIT_OK = 0;
var EXIT_FAIL = 1;
var EXIT_USAGE = 2;
var EXIT_SIGINT = 130;
var ISSUE_REPO = "mksglu/context-mode";
var REPORT_DIR = "reports";
var URL_BODY_MAX = 6e3;
var NO_TTY = "an answer is needed and there is no TTY (or --no-input is set). Run again with --yes to apply, or with --dry-run to only see the plan.";
var out = (s) => {
  process.stdout.write(s.endsWith("\n") ? s : s + "\n");
};
var err = (s) => {
  process.stderr.write(s.endsWith("\n") ? s : s + "\n");
};
function progress2(ui, s) {
  if (ui.f.quiet) return;
  if (ui.clack) ui.clack.log.step(s);
  else err(s);
}
var fixFor = (id) => `context-mode setup --agents ${id}`;
function passDetail(a2) {
  if (a2.status !== "PASS" || !a2.checks.length) return "";
  const warns = a2.checks.filter((c3) => c3.warn).map((c3) => `; WARN ${c3.name}: ${c3.detail}`).join("");
  return `checked: ${a2.checks.map((c3) => c3.name).join(", ")}${warns}`;
}
function table(agents) {
  const rows = agents.map((a2) => `${a2.id.padEnd(13)} ${a2.status.padEnd(7)} ${a2.reason ?? passDetail(a2)}${a2.bin ? `; bin: ${a2.bin}` : ""}${a2.rolledBack ? " (rolled back)" : ""}`.trimEnd());
  return [`${"AGENT".padEnd(13)} STATUS  DETAIL`, ...rows].join("\n");
}
function failLines(agents) {
  return agents.filter((a2) => a2.status === "FAIL").map((a2) => `FAIL ${a2.id}: ${a2.reason ?? "failed"}. Fix: ${a2.fix ?? fixFor(a2.id)}`);
}
function verboseLines(agents) {
  return agents.flatMap((a2) => a2.checks.map((c3) => `  ${a2.id} ${c3.warn ? "WARN" : c3.ok ? "ok  " : "FAIL"} ${c3.name}${c3.detail ? `: ${c3.detail}` : ""}`));
}
function planText(res) {
  const lines = [];
  for (const a2 of res.agents) {
    lines.push(`${a2.id}${a2.status === "PASS" ? "" : `  ${a2.status}: ${a2.reason ?? ""}`}`);
    if (a2.status === "PASS" && !a2.changes.length) lines.push("  no change needed");
    for (const c3 of a2.changes) {
      if (c3.command) lines.push(`  run  ${c3.command.join(" ")}`);
      else lines.push(`  edit ${c3.file ?? ""}${c3.path ? `  ${c3.path}` : ""}`);
    }
    for (const v of a2.v1) lines.push(`  old  ${v.file}${v.path ? `  ${v.path}` : ""}: ${v.reason}`);
  }
  return lines.length ? lines.join("\n") : "No agents found. Run context-mode setup --list.";
}
function spinner2(ui) {
  const live = !ui.f.quiet && !ui.f.json && !!process.stderr.isTTY;
  const frames = ["|", "/", "-", "\\"];
  let t2;
  let width = 0;
  return {
    start(msg) {
      if (!live) return;
      let i2 = 0;
      t2 = setInterval(() => {
        const line = `${frames[i2++ % frames.length]} ${msg}`;
        width = Math.max(width, line.length);
        process.stderr.write(`\r${line}`);
      }, 120);
    },
    stop() {
      if (t2) clearInterval(t2);
      if (t2 && width) process.stderr.write(`\r${" ".repeat(width)}\r`);
      t2 = void 0;
      width = 0;
    }
  };
}
function redact(text2, ctx) {
  let s = text2;
  for (const [from, to] of [[ctx.pkgDir, "<pkg>"], [ctx.home, "~"], [os.tmpdir(), "<tmp>"]]) {
    if (from && from.length > 1) s = s.split(from).join(to);
  }
  return s;
}
function fingerprint(command, agents, ctx) {
  const key = agents.filter((a2) => a2.status === "FAIL").map((a2) => `${a2.id}:${redact(a2.reason ?? "", ctx).replace(/[0-9]+/g, "N")}`).sort().join("\n");
  return createHash4("sha256").update(`${command}
${key}`).digest("hex").slice(0, 12);
}
function buildIssueReport(command, res, ui) {
  const fp = fingerprint(command, res.agents, ui.ctx);
  const failed = res.agents.filter((a2) => a2.status === "FAIL").map((a2) => a2.id);
  const title = `${command} FAIL: ${failed.join(", ") || "run"} (${fp})`;
  const lines = [
    `# context-mode ${command} report`,
    "",
    "<!-- For AI agents filing this issue: keep this report whole, add the exact command you ran and what you expected. -->",
    "",
    `fingerprint: ${fp}`,
    `version: ${ui.env.version}`,
    `node: ${process.version}`,
    `platform: ${process.platform}-${process.arch}`,
    `command: context-mode ${ui.env.argv.join(" ")}`,
    `tty: ${process.stdin.isTTY ? "yes" : "no"}`,
    ...res.error ? [`error: ${res.error}`] : [],
    "",
    "## Agents",
    "",
    "| Agent | Status | Detail |",
    "|---|---|---|",
    ...res.agents.map((a2) => `| ${a2.id} | ${a2.status}${a2.rolledBack ? " (rolled back)" : ""} | ${a2.reason ?? ""} |`),
    "",
    "## Checks",
    "",
    ...res.agents.flatMap((a2) => a2.checks.map((c3) => `- ${a2.id} ${c3.warn ? "WARN" : c3.ok ? "ok" : "FAIL"} ${c3.name}${c3.detail ? `: ${c3.detail}` : ""}`)),
    "",
    "## Old entries",
    "",
    ...res.agents.flatMap((a2) => a2.v1.map((v) => `- ${a2.id} ${v.file} ${v.path}: ${v.reason}`)),
    ""
  ];
  return { text: redact(lines.join("\n"), ui.ctx), title };
}
function ghReady(env) {
  const r2 = spawnSync6("gh", ["auth", "status"], { env, stdio: "ignore", timeout: 1e4, windowsHide: true });
  return r2.status === 0;
}
function issueUrl(title, summary) {
  return formUrl(title, summary.length > URL_BODY_MAX ? summary.slice(0, URL_BODY_MAX) : summary);
}
async function report(ui, command, res, write) {
  const { text: text2, title } = buildIssueReport(command, res, ui);
  let file = "";
  if (write) {
    const dir = path16.join(dataRootOf(ui.ctx.env, ui.ctx.home), REPORT_DIR);
    mkdirSync6(dir, { recursive: true });
    file = path16.join(dir, `${command}-${(/* @__PURE__ */ new Date()).toISOString().replace(/[:.]/g, "-")}.md`);
    writeFileSync4(file, text2);
  }
  const gh = `gh issue create --repo ${ISSUE_REPO} --title ${JSON.stringify(title)} --label bug --body-file ${JSON.stringify(file || "<report>")}`;
  const p2 = ui.clack;
  if (!p2) {
    if (ui.f.debug) err(text2);
    if (file) err(`Debug report (redacted): ${file}`);
    err(`To report it: ${gh}`);
    return;
  }
  p2.note(text2, "Debug report (redacted)");
  const yes = await p2.confirm({ message: `Open an issue on github.com/${ISSUE_REPO} with this report?`, initialValue: false });
  if (p2.isCancel(yes) || !yes) {
    p2.log.info(`Not sent.${file ? ` Report: ${file}` : ""}`);
    return;
  }
  if (file && ghReady(ui.ctx.env)) {
    const r2 = spawnSync6("gh", ["issue", "create", "--repo", ISSUE_REPO, "--title", title, "--label", "bug", "--body-file", file], { env: ui.ctx.env, encoding: "utf8", timeout: 6e4, windowsHide: true });
    if (r2.status === 0) {
      p2.log.success(`Issue opened: ${`${r2.stdout}`.trim()}`);
      return;
    }
    p2.log.warn(`gh issue create failed: ${`${r2.stderr}`.trim()}`);
  }
  p2.log.info(`Open this URL to file the issue (paste the report file into the form):
${issueUrl(title, title)}`);
}
async function apply(ui, agents, dryRun) {
  const ac = new AbortController();
  const onSig = () => {
    ac.abort();
    err("\nStopped with Ctrl-C; the agent in progress was rolled back.");
    process.exit(EXIT_SIGINT);
  };
  if (!dryRun) process.on("SIGINT", onSig);
  const spin = spinner2(ui);
  try {
    return await runSetup({
      ...ui.ctx,
      agents,
      dryRun,
      signal: ac.signal,
      onAgent: (id, phase, r2) => {
        if (dryRun) return;
        if (phase === "start") {
          progress2(ui, `${id}: apply and verify ...`);
          spin.start(`${id}: verifying`);
          return;
        }
        spin.stop();
        const line = `${id}: ${r2?.status}${r2?.reason ? ` (${r2.reason})` : ""}`;
        if (ui.f.quiet) return;
        if (!ui.clack) err(line);
        else if (r2?.status === "FAIL") ui.clack.log.error(line);
        else if (r2?.status === "PASS") ui.clack.log.success(line);
        else ui.clack.log.warn(line);
      }
    });
  } finally {
    spin.stop();
    process.off("SIGINT", onSig);
  }
}
async function finish(ui, command, res, writeReport) {
  if (ui.f.json) out(JSON.stringify({ command, ...res }));
  else if (ui.clack) ui.clack.note(table(res.agents), "Summary");
  else out(table(res.agents));
  if (ui.f.verbose && !ui.f.json) for (const l2 of verboseLines(res.agents)) err(l2);
  const lockHeld = res.error?.startsWith(LOCK_HELD) === true;
  if (lockHeld) err(`${command}: ${res.error}`);
  else if (res.error) err(`FAIL ${command}: ${res.error}. Fix: context-mode ${command}${command === "setup" ? " --repair" : ""}`);
  for (const l2 of failLines(res.agents)) err(l2);
  if (res.exitCode !== EXIT_OK && !lockHeld) await report(ui, command, res, writeReport);
  return res.exitCode;
}
function list2(ui) {
  const reg = buildRegistry(ui.ctx);
  const detected = new Set(detectAgents(reg, ui.ctx));
  const rows = ADAPTERS.map((a2) => ({
    id: a2.id,
    hooks: a2.hookChannel.kind,
    // ADR-0020: every agent has a hook channel
    installMode: a2.installMode,
    detected: detected.has(a2.id)
  }));
  if (ui.f.json) {
    out(JSON.stringify({ agents: rows }));
    return EXIT_OK;
  }
  out(`${"AGENT".padEnd(13)} ${"HOOKS".padEnd(11)} ${"FOUND".padEnd(9)} INSTALL`);
  for (const r2 of rows) out(`${r2.id.padEnd(13)} ${r2.hooks.padEnd(11)} ${(r2.detected ? "detected" : "-").padEnd(9)} ${r2.installMode}`);
  return EXIT_OK;
}
async function remove(ui) {
  if (!ui.f.dryRun && !ui.f.yes) {
    if (!ui.clack) {
      err(`context-mode: ${NO_TTY}`);
      return EXIT_USAGE;
    }
    const ok = await ui.clack.confirm({ message: "Undo every setup run and put each touched file back?", initialValue: false });
    if (ui.clack.isCancel(ok)) {
      ui.clack.cancel("Cancelled; nothing changed.");
      return EXIT_SIGINT;
    }
    if (!ok) {
      ui.clack.outro("Nothing changed.");
      return EXIT_OK;
    }
  }
  if (ui.f.dryRun) {
    out(`Would restore every file recorded under ${path16.join(dataRootOf(ui.ctx.env, ui.ctx.home), "backups")}`);
    return EXIT_OK;
  }
  const r2 = runRemove({ home: ui.ctx.home, env: ui.ctx.env });
  if (ui.f.json) out(JSON.stringify(r2));
  else {
    out(`Restored ${r2.restored} file(s).`);
    for (const k of r2.kept) out(k.line);
  }
  if (r2.error) err(r2.error.startsWith(LOCK_HELD) ? `remove: ${r2.error}` : `FAIL remove: ${r2.error}. Fix: context-mode setup --remove --yes`);
  return r2.exitCode;
}
function printManual(ui, id) {
  const row = buildRegistry(ui.ctx).find((r2) => r2.id === id);
  const p2 = printPlan(row, ui.ctx.env);
  if (ui.f.json) out(JSON.stringify({ command: "setup", print: p2 }));
  else out(printText(p2));
  return EXIT_OK;
}
async function setup(ui) {
  const { f: f2 } = ui;
  if (f2.print) return printManual(ui, f2.print);
  if (f2.list) return list2(ui);
  if (f2.remove) return remove(ui);
  if (nodeTooOld(process.version)) {
    err(`context-mode: ${formatError("NODE_TOO_OLD", { v: process.version, file: process.execPath })}`);
    return EXIT_FAIL;
  }
  if (f2.dryRun) {
    const plan = await apply(ui, f2.agents, true);
    if (f2.json) out(JSON.stringify({ command: "setup", dryRun: true, ...plan }));
    else out(planText(plan));
    if (plan.error) err(`FAIL setup: ${plan.error}`);
    return plan.exitCode;
  }
  const p2 = ui.clack;
  if (!f2.yes && !p2) {
    const plan = await apply(ui, f2.agents, true);
    if (f2.json) out(JSON.stringify({ command: "setup", dryRun: true, ...plan }));
    else out(planText(plan));
    err(`context-mode: ${NO_TTY}`);
    return EXIT_USAGE;
  }
  let ids = f2.agents;
  if (p2) {
    p2.intro(`context-mode ${ui.env.version} setup`);
    if (!ids) {
      const detected = detectAgents(buildRegistry(ui.ctx), ui.ctx);
      const sel = await p2.multiselect({
        message: "Select agents to set up (space toggles, enter confirms)",
        options: ADAPTERS.map((a2) => ({ value: a2.id, label: a2.id, hint: detected.includes(a2.id) ? "detected" : "not found" })),
        initialValues: detected,
        required: true
      });
      if (p2.isCancel(sel)) {
        p2.cancel("Cancelled; nothing changed.");
        return EXIT_SIGINT;
      }
      ids = sel;
    }
    const plan = await apply(ui, ids, true);
    p2.note(planText(plan), "Plan");
    if (!f2.yes) {
      const ok = await p2.confirm({ message: "Apply this plan?" });
      if (p2.isCancel(ok)) {
        p2.cancel("Cancelled; nothing changed.");
        return EXIT_SIGINT;
      }
      if (!ok) {
        p2.outro("Nothing changed.");
        return EXIT_OK;
      }
    }
  }
  const res = await apply(ui, ids, false);
  const code = await finish(ui, "setup", res, true);
  p2?.outro(code === EXIT_OK ? "Done. Restart your agents to load context-mode." : "Some agents failed; each one was rolled back.");
  return code;
}
async function doctor(ui) {
  if (nodeTooOld(process.version)) {
    err(`context-mode: ${formatError("NODE_TOO_OLD", { v: process.version, file: process.execPath })}`);
    return EXIT_FAIL;
  }
  const spin = spinner2(ui);
  const res = await runDoctor({
    ...ui.ctx,
    agents: ui.f.agents,
    onAgent: (id, phase) => {
      if (phase === "start") {
        spin.stop();
        spin.start(`${id}: checking`);
      } else spin.stop();
    }
  });
  spin.stop();
  const other = res.agents.length === 0 ? unsupportedHostOf({ env: process.env }) : void 0;
  if (other !== void 0 && !ui.f.json) out(UNSUPPORTED_HOST_LINE(other.name));
  if (!res.agents.length && !res.error && !ui.f.json) {
    out("No agents found. Run context-mode setup --list.");
    return EXIT_OK;
  }
  const code = await finish({ ...ui, clack: void 0 }, "doctor", other === void 0 ? res : { ...res, unsupportedHost: other.id }, false);
  const p2 = ui.clack;
  if (!p2 || code === EXIT_OK) return code;
  let worst = code;
  for (const a2 of res.agents.filter((x2) => x2.status === "FAIL" && x2.fix === void 0)) {
    const ok = await p2.confirm({ message: `Fix ${a2.id} now? (runs ${fixFor(a2.id)})`, initialValue: true });
    if (p2.isCancel(ok)) return EXIT_SIGINT;
    if (!ok) continue;
    const fixed = await apply(ui, [a2.id], false);
    worst = await finish(ui, "setup", fixed, true);
  }
  return worst;
}
function channelOf2(version) {
  const dash = version.indexOf("-");
  if (dash < 0) return "latest";
  const pre = version.slice(dash + 1).split(".")[0];
  return pre === "" ? "latest" : pre;
}
function npmStep(npm, args, env, timeoutMs) {
  const r2 = spawnSync6(npm, [...args], { env, encoding: "utf8", shell: process.platform === "win32", windowsHide: true, timeout: timeoutMs });
  const timedOut = r2.error?.code === "ETIMEDOUT";
  const why = timedOut ? `did not finish in ${timeoutMs / 1e3} s` : (`${r2.stderr ?? ""}`.trim().split("\n").pop() ?? "") || (r2.error?.message ?? "");
  return { status: r2.status, stdout: `${r2.stdout ?? ""}`, timedOut, why };
}
async function upgrade(ui) {
  const { f: f2 } = ui;
  const npm = process.platform === "win32" ? "npm.cmd" : "npm";
  const spec = `context-mode@${f2.tag ?? channelOf2(ui.env.version)}`;
  const install = `npm i -g ${spec}`;
  const agentArgs = f2.agents ? ["--agents", f2.agents.join(",")] : [];
  const repairArgs = ["setup", "--repair", "--yes", ...agentArgs, ...f2.json ? ["--json"] : [], ...f2.quiet ? ["--quiet"] : []];
  if (nodeTooOld(process.version)) {
    err(`context-mode: ${formatError("NODE_TOO_OLD", { v: process.version, file: process.execPath })}`);
    return EXIT_FAIL;
  }
  if (f2.dryRun) {
    out(install);
    out(`context-mode ${repairArgs.join(" ")}`);
    return EXIT_OK;
  }
  if (!f2.yes) {
    const p2 = ui.clack;
    if (!p2) {
      err(`context-mode: ${NO_TTY}`);
      return EXIT_USAGE;
    }
    const ok = await p2.confirm({ message: `Run ${install}, then context-mode setup --repair?` });
    if (p2.isCancel(ok)) return EXIT_SIGINT;
    if (!ok) return EXIT_OK;
  }
  progress2(ui, `running ${install}`);
  const r2 = npmStep(npm, ["i", "-g", spec], ui.ctx.env, NPM_INSTALL_TIMEOUT_MS);
  if (r2.timedOut) {
    err(`FAIL upgrade: ${install} ${r2.why}. Fix: ${install}`);
    return EXIT_FAIL;
  }
  if (r2.status !== 0) {
    err(`FAIL upgrade: ${install} exited ${r2.status ?? "?"}${r2.why ? `: ${r2.why}` : ""}. Fix: ${install}`);
    return EXIT_FAIL;
  }
  const rootStep = npmStep(npm, ["root", "-g"], ui.ctx.env, NPM_ROOT_TIMEOUT_MS);
  if (rootStep.timedOut) {
    err(`FAIL upgrade: npm root -g ${rootStep.why} after ${install}. Fix: ${install}`);
    return EXIT_FAIL;
  }
  const root = rootStep.stdout.trim();
  const cli = path16.join(root, "context-mode", "cli.mjs");
  if (!root || !existsSync20(cli)) {
    err(`FAIL upgrade: ${cli} not found after ${install}. Fix: ${install}`);
    return EXIT_FAIL;
  }
  const dir = path16.dirname(cli);
  try {
    verifySums(dir);
  } catch {
    err(`FAIL upgrade: ${dir} does not match its SHA256SUMS after ${install}. Fix: ${install}`);
    return EXIT_FAIL;
  }
  const had = ui.env.version;
  const back = `npm i -g context-mode@${had}`;
  const got = bundleVersion(dir) ?? "?";
  if (f2.tag === void 0 && compareVersions(got, had) === -1) {
    err(`FAIL upgrade: ${install} installed ${got}, older than the ${had} that ran. Fix: ${back}`);
    return EXIT_FAIL;
  }
  progress2(ui, `context-mode ${had} -> ${got}`);
  progress2(ui, `running context-mode ${repairArgs.join(" ")}`);
  const c3 = spawnSync6(process.execPath, [cli, ...repairArgs], { env: ui.ctx.env, stdio: "inherit", windowsHide: true });
  const code = c3.status ?? (c3.signal === "SIGINT" ? EXIT_SIGINT : EXIT_FAIL);
  if (code !== EXIT_OK && code !== EXIT_SIGINT) err(`To go back to ${had}: ${back}`);
  return code;
}
async function runCommand(cmd, args, env) {
  let f2;
  try {
    f2 = parseFlags(cmd, args);
  } catch (e) {
    if (!(e instanceof UsageError)) throw e;
    err(`context-mode: ${e.message}
Run context-mode ${cmd} --help.`);
    return EXIT_USAGE;
  }
  if (f2.help) {
    out(HELP[cmd].trimEnd());
    return EXIT_OK;
  }
  const ctx = { home: homeDirOf(process.env) ?? os.homedir(), pkgDir: env.pkgDir, env: process.env };
  const tty = !!process.stdin.isTTY && !!process.stdout.isTTY;
  const interactive = tty && !f2.yes && !f2.noInput && !f2.json && !f2.list && !f2.print;
  if (interactive && !process.stdout.columns) Object.defineProperty(process.stdout, "columns", { value: 80, configurable: true });
  const ui = { f: f2, ctx, env, clack: interactive ? dist_exports : void 0 };
  try {
    if (cmd === "setup") return await setup(ui);
    if (cmd === "doctor") return await doctor(ui);
    return await upgrade(ui);
  } catch (e) {
    err(`FAIL ${cmd}: ${e.message}. Fix: context-mode ${cmd} --debug, then report it (gh issue create --repo ${ISSUE_REPO})`);
    if (f2.debug) err(e.stack ?? "");
    return EXIT_FAIL;
  }
}

// src/entries/is-entry.ts
import { realpathSync as realpathSync12 } from "node:fs";
function isEntry(main2, argv1, self) {
  if (main2 !== void 0) return main2;
  if (argv1 === void 0 || argv1 === "") return false;
  try {
    return realpathSync12(argv1) === realpathSync12(self);
  } catch {
    return false;
  }
}

// src/entries/cli.ts
var EXIT_OK2 = 0;
var EXIT_FAIL2 = 1;
var EXIT_USAGE2 = 2;
var EXIT_SIGINT2 = 130;
var SERVER_FILE = "server.mjs";
var HOOK_FILE = "hook.mjs";
var PACKAGE_FILE = "package.json";
var V1_PLATFORM_AGENT = Object.freeze({
  "claude-code": "claude-code",
  codex: "codex",
  "copilot-cli": "copilot-cli",
  "gemini-cli": "gemini",
  kiro: "kiro",
  "qwen-code": "qwen",
  "vscode-copilot": "vscode"
});
var HELP2 = HELP_MAIN;
function route(argv, version, stdinTTY = true) {
  const [cmd, ...rest] = argv;
  if (cmd === "help" && rest[0] !== void 0) {
    if (COMMANDS.includes(rest[0])) return { kind: "cmd", cmd: rest[0], args: ["--help"] };
    if (!ALL_COMMANDS.includes(rest[0])) {
      return { kind: "exit", code: EXIT_USAGE2, stderr: `${SERVER_KEY}: no help for ${JSON.stringify(rest[0])}.${suggest(rest[0], ALL_COMMANDS)} Run context-mode --help.
` };
    }
  }
  if (cmd === void 0 && !stdinTTY) return { kind: "run", file: SERVER_FILE, args: [] };
  if (cmd === void 0 || cmd === "-h" || cmd === "--help" || cmd === "help") return { kind: "exit", code: EXIT_OK2, stdout: HELP2 };
  if (cmd === "-v" || cmd === "--version") return { kind: "exit", code: EXIT_OK2, stdout: version + "\n" };
  if (cmd === "server" || cmd === "mcp") return { kind: "run", file: SERVER_FILE, args: rest };
  if (cmd === "hook") {
    if (rest.includes(AGENT_ARG)) return { kind: "run", file: HOOK_FILE, args: rest };
    const [platform = ""] = rest;
    const agent = Object.hasOwn(V1_PLATFORM_AGENT, platform) ? V1_PLATFORM_AGENT[platform] : void 0;
    if (agent === void 0) {
      return { kind: "exit", code: EXIT_OK2, stderr: `${SERVER_KEY}: unknown hook platform ${JSON.stringify(platform)}. Fix: run context-mode setup.
` };
    }
    return { kind: "run", file: HOOK_FILE, args: [AGENT_ARG, agent] };
  }
  if (COMMANDS.includes(cmd)) return { kind: "cmd", cmd, args: rest };
  return { kind: "exit", code: EXIT_USAGE2, stderr: `${SERVER_KEY}: unknown command ${JSON.stringify(cmd)}.${suggest(cmd, ALL_COMMANDS)} Run context-mode --help.
` };
}
function main() {
  const dir = path17.dirname(realpathSync13(fileURLToPath3(import.meta.url)));
  let version = "";
  try {
    version = String(JSON.parse(readFileSync18(path17.join(dir, PACKAGE_FILE), "utf8")).version);
  } catch (err2) {
    process.stderr.write(`${SERVER_KEY}: cannot read ${PACKAGE_FILE}: ${err2.message}
`);
    process.exitCode = EXIT_FAIL2;
    return;
  }
  const r2 = route(process.argv.slice(2), version, process.stdin.isTTY === true);
  if (r2.kind === "cmd") {
    runCommand(r2.cmd, r2.args, { pkgDir: dir, version, argv: process.argv.slice(2) }).then((code) => {
      process.exitCode = code;
    }).catch((e) => {
      process.stderr.write(`${SERVER_KEY}: ${e.stack ?? e.message}
`);
      process.exitCode = EXIT_FAIL2;
    });
    return;
  }
  if (r2.kind === "exit") {
    if (r2.stdout !== void 0) process.stdout.write(r2.stdout);
    if (r2.stderr !== void 0) process.stderr.write(r2.stderr);
    process.exitCode = r2.code;
    return;
  }
  const child = spawn6(process.execPath, [path17.join(dir, r2.file), ...r2.args], { stdio: "inherit", windowsHide: true });
  process.on("SIGINT", () => {
  });
  child.on("error", (err2) => {
    process.stderr.write(`${SERVER_KEY}: ${err2.message}
`);
    process.exitCode = EXIT_FAIL2;
  });
  child.on("exit", (code, signal) => {
    process.exitCode = signal === "SIGINT" ? EXIT_SIGINT2 : code ?? EXIT_FAIL2;
  });
}
if (isEntry(import.meta.main, process.argv[1], fileURLToPath3(import.meta.url))) main();
export {
  HELP2 as HELP,
  V1_PLATFORM_AGENT,
  route
};
